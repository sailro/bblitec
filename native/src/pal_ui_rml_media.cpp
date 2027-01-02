#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/workers.hpp>
#include <bblite/js_search_params.hpp>
#include <bblite/pal_native_job.hpp>
#include <bblite/pal_packaged_responses.hpp>
#include "pal_ui_rml_internal.hpp"
#include <bblite/detail/pal_canvas_path_impl.inl>
#include <bblite/detail/pal_canvas_pixels_impl.inl>
#include <bblite/detail/pal_image_sampling_impl.inl>

#include <future>

namespace bbl {

#if BBLITE_WORKERS
namespace {
/**
 * HTML's image request completion: a task fires `load` at a decoded image, else `error`; an
 * aborted request (its src changed again) fires neither, nor does one whose realm is gone when
 * the task runs. A request that has an event to fire keeps its element until then.
 */
void queue_image_event(Engine& engine, UiElementRef element,
                       std::shared_ptr<UiImageRequest> request) {
    pal::EventLoop::current().post(
        [weak = WeakEngine(engine), element = std::move(element), request = std::move(request)] {
            Engine* const live = weak.try_get();
            if (live && !request->invalidated) {
                if (const auto* record = handle_find(live->ui_elements, element);
                    record && !record->retired && record->image_request == request)
                    fire_element_event(*live, element, request->decoded ? "load" : "error");
            }
        });
}

/** `decode()`'s outcome for a request that completed, or that its image's src aborted. */
void settle_image_decode_promise(const UiImageRequest& request,
                                 const js::Promise<js::PromiseVoid>& result) {
    if (request.invalidated || !request.decoded)
        result.reject(std::make_exception_ptr(
            std::runtime_error("EncodingError: image data could not be decoded")));
    else
        result.resolve(js::PromiseVoid{});
}

#if BBLITE_HAS_IMAGE_DECODER
/** A packaged image's asset path from its src; a path outside the package refuses. */
std::string packaged_image_path(std::string path) {
    path = packaged_url_path(std::move(path));
    while (!path.empty() && path.front() == '/')
        path.erase(path.begin());
    if (path.find(':') != std::string::npos || path.find('\\') != std::string::npos ||
        path == ".." || path.starts_with("../") || path.ends_with("/..") ||
        path.find("/../") != std::string::npos)
        throw std::runtime_error("Image source is outside packaged assets.");
    return path;
}

/** Where an image source's encoded bytes are: a data: URL's own, else the file holding them. */
struct ImageSourceBytes {
    std::vector<std::uint8_t> inline_bytes;
    std::string path;
    /** The bytes, read from the file when one holds them; on any thread. */
    std::vector<std::uint8_t> read() {
        return path.empty() ? std::move(inline_bytes) : pal::read_binary_file(path);
    }
};

/**
 * Locates the encoded image bytes of a data: URL, registered packaged response, or packaged
 * asset path, on the realm's thread: the packaged responses are the realm's.
 */
ImageSourceBytes locate_image_source(const std::string& source) {
    if (const auto body = js::data_url_body(source)) {
        const auto data = js::parse_base64_data_url(*body);
        if (!data)
            throw std::runtime_error("A data: image URL that is not base64 is unsupported.");
        return {js::base64_to_bytes(data->base64), {}};
    }
    if (auto packaged = pal::packaged_response(source); packaged && !packaged->path.empty())
        return {{}, std::move(packaged->path)};
    const std::string stripped = packaged_url_path(source);
    if (stripped != source) {
        if (auto packaged = pal::packaged_response(stripped); packaged && !packaged->path.empty())
            return {{}, std::move(packaged->path)};
    }
    return {{}, asset_path(packaged_image_path(source))};
}

std::vector<std::uint8_t> read_image_source_bytes(const std::string& source) {
    return locate_image_source(source).read();
}

/**
 * Completes a request with its worker's decode (`UiImageRequest::pending_size`), waiting for
 * one that still runs, and settles its `decode()` promises with it: a src write after the
 * completion does not abort them.
 */
void settle_image_decode(Engine& engine, UiImageRequest& request) {
    if (request.complete || request.invalidated)
        return;
    try {
        const auto [width, height] = request.pending_size.get();
        remember_image_dimensions(engine, request.source, width, height);
        request.width = width;
        request.height = height;
        request.decoded = true;
    } catch (const std::exception&) {
        // A broken image completes with zero natural dimensions.
        request.width = 0;
        request.height = 0;
    }
    request.complete = true;
    for (const auto& result : std::exchange(request.pending_decodes, {}))
        settle_image_decode_promise(request, result);
}

/**
 * Reads and decodes a request's image on a native worker, which publishes the decoded size or
 * the decode's failure. The realm completes the request with it when the job completes, or
 * when a read of the image's state finds it pending (`settled_image_request`). Jobs complete
 * in start order, so images whose src was written in an order fire `load` or `error` in it.
 */
void start_image_decode(Engine& engine, UiElementRef element,
                        std::shared_ptr<UiImageRequest> request, bool notifies,
                        ImageSourceBytes located) {
    std::packaged_task<std::pair<int, int>()> decode([located = std::move(located)]() mutable {
        const auto image = pal::decode_image(located.read());
        return std::pair<int, int>{image.width, image.height};
    });
    request->pending_size = decode.get_future().share();
    pal::start_native_job([decode = std::move(decode)]() mutable { decode(); },
                          [weak = WeakEngine(engine), element = std::move(element), request,
                           notifies](pal::NativeWork<void>& job) {
                              job.get();
                              // The realm may be gone since the decode started.
                              Engine* const live = weak.try_get();
                              if (live)
                                  settle_image_decode(*live, *request);
                              // The promises left are those of a request that never completes:
                              // its src aborted it, or its realm is gone.
                              for (const auto& result : std::exchange(request->pending_decodes, {}))
                                  settle_image_decode_promise(*request, result);
                              // No decode is pending any more: a later `decode()` settles at once.
                              request->pending_size = {};
                              if (!live || !notifies)
                                  return;
                              if (const auto* record = handle_find(live->ui_elements, element);
                                  record && !record->retired && record->image_request == request)
                                  queue_image_event(*live, element, request);
                          });
}
#endif
} // namespace

/** The img element's current request; a src write starts one that `notifies` load or error. */
std::shared_ptr<UiImageRequest> image_request(Engine& engine, UiElementHandle element,
                                              bool notifies) {
    auto& record = ui_element(engine, element);
    if (record.tag != "img")
        throw std::runtime_error("Image readiness requires an img element.");
    if (record.image_request)
        return record.image_request;
    auto request = std::make_shared<UiImageRequest>();
    request->source = ui_get_attribute(engine, element, "src");
    record.image_request = request;
    if (request->source.empty()) {
        // An empty source is a broken request at once.
        request->complete = true;
        if (notifies)
            queue_image_event(engine, ui_element_ref(engine, element), request);
    } else
        pal::EventLoop::current().queue_microtask([&engine,
                                                   element = ui_element_ref(engine, element),
                                                   request, notifies] {
            if (request->invalidated)
                return;
            try {
#if BBLITE_HAS_IMAGE_DECODER
#if BBLITE_HAS_BROWSER_FILE
                if (js::is_object_url(request->source)) {
                    // A loaded image survives revocation. A new request must still resolve
                    // the URL in its own realm, never through an earlier image's pixels.
                    const auto bytes =
                        js::object_url_bytes(engine, js::object_url_handle(request->source));
                    request->bitmap = pal::canvas_bitmap(pal::decode_image(*bytes));
                    request->width = request->bitmap->width;
                    request->height = request->bitmap->height;
                    mark_ui_changed(engine);
                } else
#endif
                    if (const auto size = cached_image_dimensions(engine, request->source)) {
                    request->width = size->first;
                    request->height = size->second;
                } else {
                    auto located = locate_image_source(request->source);
                    // A realm on a native worker decodes itself: native work never waits on
                    // other native work.
                    if (!pal::detail::on_native_worker) {
                        start_image_decode(engine, element, request, notifies, std::move(located));
                        return;
                    }
                    const auto image = pal::decode_image(located.read());
                    remember_image_dimensions(engine, request->source, image.width, image.height);
                    request->width = image.width;
                    request->height = image.height;
                }
                request->decoded = true;
#endif
            } catch (const pal::WorkerTerminated&) {
                throw;
            } catch (const std::exception&) {
                // A broken image completes with zero natural dimensions.
                request->width = 0;
                request->height = 0;
            }
            request->complete = true;
            if (notifies)
                queue_image_event(engine, element, request);
        });
    return request;
}

namespace {
/**
 * The img element's request for a read of the image's state: a decode a native worker still
 * runs completes it first, so the read sees a started request as complete.
 */
std::shared_ptr<UiImageRequest> settled_image_request(Engine& engine, UiElementHandle element) {
    auto request = image_request(engine, element);
#if BBLITE_HAS_IMAGE_DECODER
    if (!request->complete && request->pending_size.valid())
        settle_image_decode(engine, *request);
#endif
    return request;
}
} // namespace

bool ui_image_complete(Engine& engine, UiElementHandle element) {
    return settled_image_request(engine, element)->complete;
}
double ui_image_natural_width(Engine& engine, UiElementHandle element) {
    const auto request = settled_image_request(engine, element);
    return request->width;
}
double ui_image_natural_height(Engine& engine, UiElementHandle element) {
    const auto request = settled_image_request(engine, element);
    return request->height;
}
namespace {
double image_extent(Engine& engine, UiElementHandle element, const char* axis) {
    // A rendered image reports its layout box, which this read does not flush.
    if (ui_is_connected(engine, element))
        throw std::runtime_error(
            "The rendered size of a connected img element is not represented.");
    if (const auto value = html_non_negative_attribute(ui_element(engine, element), axis))
        return *value;
    const auto request = settled_image_request(engine, element);
    return std::string_view(axis) == "width" ? request->width : request->height;
}
} // namespace
double ui_image_width(Engine& engine, UiElementHandle element) {
    return image_extent(engine, element, "width");
}
double ui_image_height(Engine& engine, UiElementHandle element) {
    return image_extent(engine, element, "height");
}
js::Promise<js::PromiseVoid> ui_decode_image(Engine& engine, UiElementHandle element) {
    const auto request = image_request(engine, element);
    js::Promise<js::PromiseVoid> result;
    pal::EventLoop::current().queue_microtask([request, result] {
#if BBLITE_HAS_IMAGE_DECODER
        // The promise of an image a native worker still decodes settles as its request does.
        if (!request->complete && !request->invalidated && request->pending_size.valid()) {
            request->pending_decodes.push_back(result);
            return;
        }
#endif
        settle_image_decode_promise(*request, result);
    });
    return result;
}
#endif

namespace {
UiMediaState& media_state(Engine& engine, UiElementHandle element) {
    auto& record = ui_element(engine, element);
    if (record.tag != "video" || record.svg_namespace)
        throw std::runtime_error("Media playback state requires a video element.");
    if (!record.media)
        record.media = std::make_shared<UiMediaState>();
    return *record.media;
}
} // namespace

#if BBLITE_WORKERS
/**
 * HTML's resource selection algorithm with no decoder. Without a src attribute the network
 * state stays empty and nothing fires; `preload="none"` (without autoplay) suspends it until
 * play() asks for the source. Otherwise a task runs the dedicated media source failure steps:
 * `error` becomes MEDIA_ERR_SRC_NOT_SUPPORTED, a non-bubbling `error` event fires at the
 * element, and pending play() promises reject with NotSupportedError. The poster stays.
 */
void select_media_resource(Engine& engine, UiElementHandle element, bool playing) {
    auto& state = media_state(engine, element);
    const auto& record = ui_element(engine, element);
    if (state.selecting || state.failed || !record.attributes.contains("src"))
        return;
    if (!playing &&
        ui_get_enumerated_attribute(engine, element, "preload", {"none", "metadata", "auto"},
                                    "metadata", "auto") == "none" &&
        !record.attributes.contains("autoplay"))
        return;
    state.selecting = true;
    pal::EventLoop::current().post(
        [&engine, element = ui_element_ref(engine, element), load = state.load] {
            const auto media = ui_element(engine, element).media;
            if (!media || media->load != load)
                return;
            media->selecting = false;
            media->failed = true;
            fire_element_event(engine, element, "error");
            pal::reject_media_plays(std::exchange(media->pending_plays, {}),
                                    pal::media_no_supported_sources);
        });
}
#endif

bool ui_video_muted(Engine& engine, UiElementHandle element) {
    return media_state(engine, element).muted;
}
void ui_video_set_muted(Engine& engine, UiElementHandle element, bool muted) {
    media_state(engine, element).muted = muted;
}
bool ui_video_paused(Engine& engine, UiElementHandle element) {
    return media_state(engine, element).paused;
}

void ui_video_pause(Engine& engine, UiElementHandle element) {
    auto& state = media_state(engine, element);
#if BBLITE_WORKERS
    select_media_resource(engine, element, false);
#endif
    if (state.paused)
        return;
    state.paused = true;
#if BBLITE_WORKERS
    pal::reject_media_plays(std::exchange(state.pending_plays, {}), pal::media_play_paused);
#endif
}

#if BBLITE_WORKERS
js::Promise<js::PromiseVoid> ui_video_play(Engine& engine, UiElementHandle element) {
    auto& state = media_state(engine, element);
    if (state.failed)
        return js::Promise<js::PromiseVoid>::rejected(pal::media_no_supported_sources.error());
    js::Promise<js::PromiseVoid> promise;
    state.pending_plays.push_back(promise);
    state.paused = false;
    select_media_resource(engine, element, true);
    return promise;
}

void ui_video_load(Engine& engine, UiElementHandle element) {
    auto& state = media_state(engine, element);
    ++state.load;
    state.selecting = false;
    state.failed = false;
    if (!state.paused) {
        state.paused = true;
        pal::reject_media_plays(std::exchange(state.pending_plays, {}), pal::media_play_reloaded);
    }
    select_media_resource(engine, element, false);
}
#endif

double ui_dimension_attribute(Engine& engine, UiElementHandle element, std::string_view name) {
    return html_non_negative_attribute(ui_element(engine, element), name).value_or(0);
}

void ui_set_dimension_attribute(Engine& engine, UiElementHandle element, std::string name,
                                double value) {
    // WebIDL unsigned long, then HTML's reflection: a value past 2^31 - 1 stores the default 0.
    const std::uint32_t converted = js::to_uint32(value);
    const auto stored = converted <= 2147483647u ? converted : 0u;
    ui_set_attribute(engine, element, std::move(name), std::to_string(stored));
}

namespace {

UiElementRecord::CanvasPoint canvas_point(const UiElementRecord::CanvasState& canvas, double x,
                                          double y) {
    return pal::canvas_transformed(canvas.drawing.transform, x, y);
}

void mark_canvas_changed(Engine& engine, UiElementRecord::CanvasState& canvas) {
    canvas.draw_revision = ++engine.ui_canvas_revision;
}

} // namespace

UiElementRef ui_primary_canvas(Engine& engine, std::string_view id) {
    if (engine.primary_canvas.value < engine.ui_elements.size()) {
        return engine.primary_canvas;
    }
    const auto canvas = ui_create_element(engine, "canvas");
    engine.primary_canvas = canvas;
    ui_set_attribute(engine, canvas, "id", std::string(id));
    ui_set_style_property(engine, canvas, "position", "absolute");
    ui_set_style_property(engine, canvas, "left", "0px");
    ui_set_style_property(engine, canvas, "top", "0px");
    ui_set_style_property(engine, canvas, "width", "100%");
    ui_set_style_property(engine, canvas, "height", "100%");
    pal::reset_canvas(ui_canvas(engine, canvas), engine.options.width, engine.options.height);
    const double width = engine.options.width;
    const double height = engine.options.height;
    ui_element(engine, canvas).client_rect = {0, 0, width, height, width, height};
    ui_append_to_root(engine, canvas);
    return canvas;
}

void ui_canvas_set_width(Engine& engine, UiElementHandle element, double width) {
    auto& canvas = ui_canvas(engine, element);
    pal::reset_canvas(canvas, width, canvas.height);
    mark_canvas_changed(engine, canvas);
}

void ui_canvas_set_height(Engine& engine, UiElementHandle element, double height) {
    auto& canvas = ui_canvas(engine, element);
    pal::reset_canvas(canvas, canvas.width, height);
    mark_canvas_changed(engine, canvas);
}

namespace {
/**
 * A GPU context's canvas (`external_gpu_canvas`) has the backing store its
 * rendering resizes, as the browser's one `width` and `height`; another
 * canvas its 2D state's.
 */
std::pair<double, double> ui_canvas_size(Engine& engine, UiElementHandle element) {
    if (engine.ui_gpu_canvas_size && ui_element(engine, element).external_gpu_canvas)
        return engine.ui_gpu_canvas_size(engine, element);
    const auto& canvas = ui_canvas(engine, element);
    return {canvas.width, canvas.height};
}
} // namespace

double ui_canvas_width(Engine& engine, UiElementHandle element) {
    return ui_canvas_size(engine, element).first;
}

double ui_canvas_height(Engine& engine, UiElementHandle element) {
    return ui_canvas_size(engine, element).second;
}

void ui_canvas_set_fill_style(Engine& engine, UiElementHandle element, std::string value) {
    pal::set_canvas_fill_style(ui_canvas(engine, element), std::move(value));
}

void ui_canvas_set_stroke_style(Engine& engine, UiElementHandle element, std::string value) {
    pal::set_canvas_color(ui_canvas(engine, element).drawing.stroke_style, std::move(value));
}

void ui_canvas_set_line_width(Engine& engine, UiElementHandle element, double value) {
    if (std::isfinite(value) && value > 0.0)
        ui_canvas(engine, element).drawing.line_width = value;
}

namespace {
/** A context property that is an enumeration keeps its value when a write names no keyword. */
void set_canvas_keyword(std::string& property, std::string value,
                        std::initializer_list<std::string_view> keywords) {
    if (std::find(keywords.begin(), keywords.end(), value) != keywords.end())
        property = std::move(value);
}
} // namespace

void ui_canvas_set_line_join(Engine& engine, UiElementHandle element, std::string value) {
    set_canvas_keyword(ui_canvas(engine, element).drawing.line_join, std::move(value),
                       {"miter", "round", "bevel"});
}

void ui_canvas_set_line_cap(Engine& engine, UiElementHandle element, std::string value) {
    set_canvas_keyword(ui_canvas(engine, element).drawing.line_cap, std::move(value),
                       {"butt", "round", "square"});
}

void ui_canvas_save(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    canvas.saved.push_back(canvas.drawing);
}

void ui_canvas_restore(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    if (canvas.saved.empty())
        return;
    canvas.drawing = std::move(canvas.saved.back());
    canvas.saved.pop_back();
}

void ui_canvas_transform(Engine& engine, UiElementHandle element, double a, double b, double c,
                         double d, double e, double f) {
    // Non-finite arguments leave the matrix unchanged.
    for (const double value : {a, b, c, d, e, f})
        if (!std::isfinite(value))
            return;
    auto& m = ui_canvas(engine, element).drawing.transform;
    m = {m.a * a + m.c * b, m.b * a + m.d * b,       m.a * c + m.c * d,
         m.b * c + m.d * d, m.a * e + m.c * f + m.e, m.b * e + m.d * f + m.f};
}

void ui_canvas_set_transform(Engine& engine, UiElementHandle element, double a, double b, double c,
                             double d, double e, double f) {
    for (const double value : {a, b, c, d, e, f})
        if (!std::isfinite(value))
            return;
    ui_canvas(engine, element).drawing.transform = {a, b, c, d, e, f};
}

void ui_canvas_reset_transform(Engine& engine, UiElementHandle element) {
    ui_canvas(engine, element).drawing.transform = {};
}

void ui_canvas_scale(Engine& engine, UiElementHandle element, double x, double y) {
    ui_canvas_transform(engine, element, x, 0.0, 0.0, y, 0.0, 0.0);
}

void ui_canvas_translate(Engine& engine, UiElementHandle element, double x, double y) {
    ui_canvas_transform(engine, element, 1.0, 0.0, 0.0, 1.0, x, y);
}

void ui_canvas_rotate(Engine& engine, UiElementHandle element, double angle) {
    if (!std::isfinite(angle))
        return;
    const double cosine = std::cos(angle);
    const double sine = std::sin(angle);
    ui_canvas_transform(engine, element, cosine, sine, -sine, cosine, 0.0, 0.0);
}

void ui_canvas_clear_rect(Engine& engine, UiElementHandle element, double x, double y, double width,
                          double height) {
    auto& canvas = ui_canvas(engine, element);
    pal::retain_canvas_clear_rect(canvas, x, y, width, height);
    mark_canvas_changed(engine, canvas);
}

namespace {

/** `shadowColor` while a draw casts a shadow. */
auto cast_shadow_color(const UiElementRecord::CanvasState& canvas) {
    const auto color = pal::canvas_color(canvas.drawing.shadow_color);
    return color.alpha == 0 || canvas.drawing.shadow_blur == 0.0 ? std::nullopt
                                                                 : std::optional{color};
}

/**
 * Retains the shadow a shape casts, beneath the draw that follows: its alpha blurred by half
 * `shadowBlur`, whatever the transform, in `shadowColor`.
 */
void retain_canvas_shadow(UiElementRecord::CanvasState& canvas,
                          const UiElementRecord::CanvasDrawCommand& shape) {
    const auto color = cast_shadow_color(canvas);
    if (!color || shape.points.empty())
        return;
    const auto bounds = *pal::canvas_draw_bounds(shape);
    const auto sigma = static_cast<float>(canvas.drawing.shadow_blur * 0.5);
    const double reach = std::ceil(3.0 * sigma) + 1.0;
    // What is within reach of the canvas, with room for its blur.
    const double left = std::floor(std::max(bounds.left, -reach) - reach);
    const double top = std::floor(std::max(bounds.top, -reach) - reach);
    const double right = std::ceil(std::min(bounds.right, canvas.width + reach) + reach);
    const double bottom = std::ceil(std::min(bounds.bottom, canvas.height + reach) + reach);
    if (right - left <= 2.0 * reach || bottom - top <= 2.0 * reach)
        return;
    auto raster = pal::raster_canvas_draw(shape, {left, top, right, bottom});
    const auto columns = static_cast<int>(raster.columns);
    const auto rows = static_cast<int>(raster.rows);
    std::vector<float> alpha(static_cast<std::size_t>(columns) * rows);
    for (std::size_t index = 0; index < alpha.size(); ++index)
        alpha[index] = raster.pixels[index * 4 + 3] / 255.0f;
    std::vector<float> scratch;
    pal::shadow_alpha(alpha, scratch, columns, rows, sigma, true);
    pal::shadow_alpha(alpha, scratch, columns, rows, sigma, false);
    for (std::size_t index = 0; index < alpha.size(); ++index) {
        const std::array channels{color->red, color->green, color->blue, color->alpha};
        for (std::size_t channel = 0; channel < 4; ++channel)
            raster.pixels[index * 4 + channel] =
                pal::round_u8_clamped(alpha[index] * channels[channel]);
    }
    canvas.draws.push_back(
        pal::canvas_bitmap_draw(std::make_shared<const UiElementRecord::CanvasBitmap>(
                                    columns, rows, std::move(raster.pixels)),
                                left, top));
}

/** Retains a fill or a stroke over its shadow; one without area or colour draws nothing. */
void retain_canvas_shape(Engine& engine, UiElementRecord::CanvasState& canvas,
                         UiElementRecord::CanvasDrawCommand draw) {
    if (draw.points.empty() || pal::canvas_color(draw.color).alpha == 0)
        return;
    retain_canvas_shadow(canvas, draw);
    canvas.draws.push_back(std::move(draw));
    mark_canvas_changed(engine, canvas);
}

/** Refuses a negative radius as the method `name` does. */
void check_canvas_radius(const char* name, double radius) {
    if (radius < 0.0)
        throw js::make_dom_exception(std::string("Failed to execute '") + name +
                                         "' on 'CanvasRenderingContext2D': The radius provided (" +
                                         js::number_to_string(radius) + ") is negative.",
                                     "IndexSizeError");
}

/** Whether a path method's arguments are all finite; it ignores a call where one is not. */
bool finite_canvas_arguments(std::initializer_list<double> values) {
    return std::all_of(values.begin(), values.end(),
                       [](double value) { return std::isfinite(value); });
}

} // namespace

void ui_canvas_fill_rect(Engine& engine, UiElementHandle element, double x, double y, double width,
                         double height) {
    auto& canvas = ui_canvas(engine, element);
    const auto color = pal::canvas_color(canvas.drawing.fill_style);
    if (color.alpha == 0)
        return;
    if (!pal::canvas_axis_aligned(canvas.drawing.transform)) {
        retain_canvas_shape(engine, canvas,
                            pal::canvas_rect_draw(canvas.drawing, x, y, width, height));
        return;
    }
    if (cast_shadow_color(canvas))
        retain_canvas_shadow(canvas, pal::canvas_rect_draw(canvas.drawing, x, y, width, height));
    pal::retain_canvas_fill_rect(canvas, x, y, width, height, color.alpha == 255);
    mark_canvas_changed(engine, canvas);
}

void ui_canvas_begin_path(Engine& engine, UiElementHandle element) {
    ui_canvas(engine, element).path.clear();
}

void ui_canvas_move_to(Engine& engine, UiElementHandle element, double x, double y) {
    if (!finite_canvas_arguments({x, y}))
        return;
    auto& canvas = ui_canvas(engine, element);
    canvas.path.push_back({{canvas_point(canvas, x, y)}, false});
}

void ui_canvas_line_to(Engine& engine, UiElementHandle element, double x, double y) {
    if (!finite_canvas_arguments({x, y}))
        return;
    auto& canvas = ui_canvas(engine, element);
    pal::canvas_open_subpath(canvas).points.push_back(canvas_point(canvas, x, y));
}

void ui_canvas_close_path(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    if (!canvas.path.empty())
        canvas.path.back().closed = true;
}

void ui_canvas_arc_to(Engine& engine, UiElementHandle element, double x1, double y1, double x2,
                      double y2, double radius) {
    if (!finite_canvas_arguments({x1, y1, x2, y2, radius}))
        return;
    check_canvas_radius("arcTo", radius);
    auto& canvas = ui_canvas(engine, element);
    const auto& transform = canvas.drawing.transform;
    const auto inverse = pal::canvas_inverse(transform);
    if (!inverse)
        return;
    auto& points = pal::canvas_open_subpath(canvas).points;
    const auto corner = canvas_point(canvas, x1, y1);
    if (points.empty()) {
        points.push_back(corner);
        return;
    }
    // The circle that touches both lines, in user space.
    const auto from = pal::canvas_transformed(*inverse, points.back().x, points.back().y);
    const double before_x = from.x - x1, before_y = from.y - y1;
    const double after_x = x2 - x1, after_y = y2 - y1;
    const double before = std::hypot(before_x, before_y);
    const double after = std::hypot(after_x, after_y);
    const double turn = before_x * after_y - before_y * after_x;
    // Without a corner to round, a line to it.
    if (radius == 0.0 || std::abs(turn) <= 1e-9 * before * after) {
        points.push_back(corner);
        return;
    }
    const double cosine = (before_x * after_x + before_y * after_y) / (before * after);
    const double tangent = radius * std::sqrt((1.0 + cosine) / (1.0 - cosine));
    const double start_x = x1 + before_x / before * tangent;
    const double start_y = y1 + before_y / before * tangent;
    const double side = turn > 0.0 ? 1.0 : -1.0;
    const double normal_x = -before_y / before * side, normal_y = before_x / before * side;
    const UiElementRecord::CanvasPoint centre{start_x + normal_x * radius,
                                              start_y + normal_y * radius};
    std::vector<UiElementRecord::CanvasPoint> arc{{start_x, start_y}};
    pal::append_canvas_arc(arc, centre, radius, std::atan2(-normal_y, -normal_x),
                           -side * (std::numbers::pi - std::acos(cosine)), transform);
    for (const auto& point : arc)
        points.push_back(canvas_point(canvas, point.x, point.y));
}

void ui_canvas_arc(Engine& engine, UiElementHandle element, double x, double y, double radius,
                   double start, double end, bool anticlockwise) {
    if (!finite_canvas_arguments({x, y, radius, start, end}))
        return;
    check_canvas_radius("arc", radius);
    auto& canvas = ui_canvas(engine, element);
    // Chromium's sweep: a turn or more in the arc's direction is a whole circle, and so is a
    // whole number of turns against it.
    constexpr double turn = 2.0 * std::numbers::pi;
    const double direction = anticlockwise ? -1.0 : 1.0;
    double sweep = (end - start) * direction;
    if (sweep >= turn)
        sweep = turn;
    else if (sweep < 0.0)
        sweep = turn - std::fmod(-sweep, turn);
    std::vector<UiElementRecord::CanvasPoint> arc{
        {x + std::cos(start) * radius, y + std::sin(start) * radius}};
    if (radius > 0.0 && sweep > 0.0)
        pal::append_canvas_arc(arc, {x, y}, radius, start, sweep * direction,
                               canvas.drawing.transform);
    auto& points = pal::canvas_open_subpath(canvas).points;
    for (const auto& point : arc)
        points.push_back(canvas_point(canvas, point.x, point.y));
}

void ui_canvas_fill(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    retain_canvas_shape(engine, canvas,
                        pal::canvas_fill_draw(canvas.path, canvas.drawing.fill_style));
}

void ui_canvas_stroke(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    retain_canvas_shape(engine, canvas, pal::canvas_stroke_draw(canvas.path, canvas.drawing));
}

void ui_canvas_stroke_rect(Engine& engine, UiElementHandle element, double x, double y,
                           double width, double height) {
    if (!finite_canvas_arguments({x, y, width, height}))
        return;
    // Its own closed sub-path: the current default path is untouched.
    auto& canvas = ui_canvas(engine, element);
    const UiElementRecord::CanvasSubpath rectangle{
        {canvas_point(canvas, x, y), canvas_point(canvas, x + width, y),
         canvas_point(canvas, x + width, y + height), canvas_point(canvas, x, y + height)},
        true};
    retain_canvas_shape(engine, canvas, pal::canvas_stroke_draw({&rectangle, 1}, canvas.drawing));
}

void ui_canvas_set_image_smoothing(Engine& engine, UiElementHandle element, bool enabled) {
    ui_canvas(engine, element).drawing.image_smoothing_enabled = enabled;
}

void ui_canvas_set_image_smoothing_quality(Engine& engine, UiElementHandle element,
                                           std::string value) {
    pal::set_canvas_image_smoothing_quality(ui_canvas(engine, element), std::move(value));
}

void ui_canvas_put_image_data(Engine& engine, UiElementHandle element,
                              std::span<const std::uint8_t> source, double source_width,
                              double source_height, double destination_x, double destination_y) {
    auto& canvas = ui_canvas(engine, element);
    pal::put_canvas_image_data(canvas, source, source_width, source_height, destination_x,
                               destination_y);
    mark_canvas_changed(engine, canvas);
}

namespace {

#if BBLITE_WORKERS
/** A packaged image's premultiplied pixels, decoded once while an image or a draw keeps them. */
std::shared_ptr<const UiElementRecord::CanvasBitmap>
canvas_image_bitmap(Engine& engine, const std::string& source) {
#if BBLITE_HAS_IMAGE_DECODER
    return ui_image_bitmap(engine, source, [&] { return read_image_source_bytes(source); });
#else
    static_cast<void>(engine);
    static_cast<void>(source);
    throw std::runtime_error("Canvas2D image draws require the image decoder.");
#endif
}
#endif

/**
 * The source's pixels now; null while an image is still loading and for a canvas that holds
 * nothing. A broken image and a canvas without pixels throw InvalidStateError.
 */
pal::CanvasImageSource canvas_image_source(Engine& engine, UiElementHandle source) {
    auto& record = ui_element(engine, source);
    const auto invalid = [](std::string_view reason) {
        std::rethrow_exception(js::dom_exception_error(
            "Failed to execute 'drawImage' on 'CanvasRenderingContext2D': " + std::string(reason),
            "InvalidStateError"));
    };
    if (record.external_gpu_canvas)
        throw std::runtime_error("Canvas2D drawImage from a GPU canvas is not represented.");
    if (record.canvas) {
        if (record.canvas->width <= 0.0 || record.canvas->height <= 0.0)
            invalid("The image argument is a canvas element with a width or height of 0.");
        return pal::canvas_snapshot(*record.canvas);
    }
    if (record.tag != "img")
        throw std::runtime_error("Canvas2D drawImage requires an image or canvas source.");
#if BBLITE_WORKERS
    const auto request = settled_image_request(engine, source);
    if (!request->complete)
        return nullptr;
    if (!request->decoded)
        invalid("The image is broken.");
    if (!request->bitmap)
        request->bitmap = canvas_image_bitmap(engine, request->source);
    return request->bitmap;
#else
    throw std::runtime_error("Canvas2D image draws require an asynchronous realm.");
#endif
}

/** `drawImage(source, ...)` with 2, 4 or 8 numbers, as `pal::canvas_image_draw` takes them. */
template <typename... Numbers>
void retain_canvas_image(Engine& engine, UiElementHandle destination, UiElementHandle source,
                         Numbers... numbers) {
    const auto image = canvas_image_source(engine, source);
    if (!image)
        return;
    auto& canvas = ui_canvas(engine, destination);
    auto draw = pal::canvas_image_draw(canvas.drawing, image, numbers...);
    if (!draw)
        return;
    retain_canvas_shadow(canvas, *draw);
    canvas.draws.push_back(std::move(*draw));
    mark_canvas_changed(engine, canvas);
}

} // namespace

void ui_canvas_draw_image(Engine& engine, UiElementHandle destination, UiElementHandle source,
                          double x, double y) {
    retain_canvas_image(engine, destination, source, x, y);
}

void ui_canvas_draw_image(Engine& engine, UiElementHandle destination, UiElementHandle source,
                          double x, double y, double width, double height) {
    retain_canvas_image(engine, destination, source, x, y, width, height);
}

void ui_canvas_draw_image(Engine& engine, UiElementHandle destination, UiElementHandle source,
                          double sx, double sy, double sw, double sh, double dx, double dy,
                          double dw, double dh) {
    retain_canvas_image(engine, destination, source, sx, sy, sw, sh, dx, dy, dw, dh);
}

UiCanvasImageData ui_canvas_get_image_data(Engine& engine, UiElementHandle element, double sx,
                                           double sy, double sw, double sh) {
    return pal::compose_canvas_image_data(ui_canvas(engine, element), sx, sy, sw, sh);
}

std::string ui_canvas_to_data_url(Engine& engine, UiElementHandle element,
                                  std::optional<std::string> type, std::optional<double> quality) {
    const auto& canvas = ui_canvas(engine, element);
    const int width = std::max(0, static_cast<int>(std::floor(canvas.width)));
    const int height = std::max(0, static_cast<int>(std::floor(canvas.height)));
    if (width == 0 || height == 0)
        return pal::encode_image_data_url({}, width, height, "", quality);
    // The pixels getImageData composes; a text draw throws there.
    const UiCanvasImageData image = ui_canvas_get_image_data(engine, element, 0, 0, width, height);
    return pal::encode_image_data_url(std::span(image.data.data(), image.data.size()), width,
                                      height, type.value_or("image/png"), quality);
}

namespace {

/**
 * A canvas `font` as its longhands: `[style || weight] size[/line-height] families`. Nothing
 * for one that is not a CSS font shorthand, which the context ignores; one the retained text
 * does not represent throws.
 */
std::optional<UiElementRecord::CanvasFont> parse_canvas_font(std::string_view source) {
    const auto refuse = [&](std::string_view what) {
        throw std::runtime_error("The Canvas2D font '" + std::string(source) + "' has " +
                                 std::string(what) + ", which is not represented.");
    };
    std::string_view rest = trim_css_token(source);
    const auto token = [&rest] {
        const std::string_view word = rest.substr(0, rest.find_first_of(" \t\r\n\f/"));
        rest = trim_css_token(rest.substr(word.size()));
        return word;
    };
    const auto one_of = [](std::string_view word, std::initializer_list<const char*> names) {
        return std::any_of(names.begin(), names.end(),
                           [&](const char* name) { return ascii_iequals(word, name); });
    };
    if (one_of(rest, {"caption", "icon", "menu", "message-box", "small-caption", "status-bar"}))
        refuse("a system font");
    UiElementRecord::CanvasFont font;
    bool has_style = false, has_weight = false;
    std::string_view size;
    // `normal` stands for any of the longhands before the size.
    for (int words = 0;; ++words) {
        size = token();
        if (size.empty() || words > 4)
            return std::nullopt;
        if (ascii_iequals(size, "normal"))
            continue;
        const std::size_t end = js::decimal_literal_end(size, 0);
        const bool number = end != 0 && end == size.size();
        const double value = number ? std::strtod(std::string(size).c_str(), nullptr) : 0.0;
        if (one_of(size, {"italic", "oblique"})) {
            if (std::exchange(has_style, true))
                return std::nullopt;
            if (ascii_iequals(size, "oblique"))
                refuse("an oblique style");
            font.italic = true;
        } else if (one_of(size, {"bold", "bolder", "lighter"}) || (number && value != 0.0)) {
            if (std::exchange(has_weight, true) || (number && (value < 1.0 || value > 1000.0)))
                return std::nullopt;
            if (one_of(size, {"bolder", "lighter"}))
                refuse("a relative weight");
            font.weight = number ? static_cast<int>(std::lround(value)) : 700;
        } else if (ascii_iequals(size, "small-caps")) {
            refuse("small capitals");
        } else if (one_of(size,
                          {"ultra-condensed", "extra-condensed", "condensed", "semi-condensed",
                           "semi-expanded", "expanded", "extra-expanded", "ultra-expanded"})) {
            refuse("a font stretch");
        } else {
            break;
        }
    }
    const std::size_t end = js::decimal_literal_end(size, 0);
    if (end == 0) {
        if (one_of(size, {"xx-small", "x-small", "small", "medium", "large", "x-large", "xx-large",
                          "xxx-large", "smaller", "larger"}) ||
            size.find('(') != std::string_view::npos)
            refuse("a size without a number");
        return std::nullopt;
    }
    const double number = std::strtod(std::string(size.substr(0, end)).c_str(), nullptr);
    const std::string_view unit = size.substr(end);
    constexpr std::array<std::pair<const char*, double>, 7> units{{{"px", 1.0},
                                                                   {"pt", 96.0 / 72.0},
                                                                   {"pc", 16.0},
                                                                   {"in", 96.0},
                                                                   {"cm", 96.0 / 2.54},
                                                                   {"mm", 96.0 / 25.4},
                                                                   {"q", 96.0 / 101.6}}};
    const auto known = std::find_if(units.begin(), units.end(), [&](const auto& each) {
        return ascii_iequals(unit, each.first);
    });
    if (number < 0.0 || (unit.empty() && number != 0.0))
        return std::nullopt;
    if (!unit.empty() && known == units.end())
        refuse("a relative size");
    font.size = unit.empty() ? 0.0 : number * known->second;
    if (rest.starts_with('/')) {
        // The line height is checked no further: a canvas font has none.
        rest = trim_css_token(rest.substr(1));
        if (token().empty())
            return std::nullopt;
    }
    // Every family has a name.
    char quote = 0;
    bool named = false;
    for (const char character : rest) {
        if (quote) {
            if (character == quote)
                quote = 0;
        } else if (character == '"' || character == '\'') {
            quote = character;
            named = true;
        } else if (character == ',') {
            if (!std::exchange(named, false))
                return std::nullopt;
        } else if (!std::isspace(static_cast<unsigned char>(character))) {
            named = true;
        }
    }
    if (!named)
        return std::nullopt;
    font.families = std::string(rest);
    // The end of the value closes an open string.
    if (quote)
        font.families += quote;
    return font;
}

} // namespace

void ui_canvas_set_font(Engine& engine, UiElementHandle element, std::string value) {
    if (auto font = parse_canvas_font(value))
        ui_canvas(engine, element).drawing.font = std::move(*font);
}

void ui_canvas_set_text_baseline(Engine& engine, UiElementHandle element, std::string value) {
    set_canvas_keyword(ui_canvas(engine, element).drawing.text_baseline, std::move(value),
                       {"top", "hanging", "middle", "alphabetic", "ideographic", "bottom"});
}

void ui_canvas_set_shadow_color(Engine& engine, UiElementHandle element, std::string value) {
    pal::set_canvas_color(ui_canvas(engine, element).drawing.shadow_color, std::move(value));
}

void ui_canvas_set_shadow_blur(Engine& engine, UiElementHandle element, double value) {
    if (std::isfinite(value) && value >= 0.0)
        ui_canvas(engine, element).drawing.shadow_blur = value;
}

void ui_canvas_fill_text(Engine& engine, UiElementHandle element, std::string text, double x,
                         double y) {
    auto& canvas = ui_canvas(engine, element);
    const auto& state = canvas.drawing;
    if (!pal::canvas_axis_aligned(state.transform))
        throw std::runtime_error("Rotated or skewed Canvas2D text is not represented.");
    const double scale = pal::canvas_length_scale(state.transform);
    if (text.empty() || state.font.size * scale == 0.0)
        return;
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Text;
    draw.color = state.fill_style;
    const auto point = canvas_point(canvas, x, y);
    draw.destination_x = point.x;
    draw.destination_y = point.y;
    draw.font = state.font;
    draw.font.size *= scale;
    draw.text_baseline = state.text_baseline;
    draw.text = std::move(text);
    draw.shadow_color = state.shadow_color;
    draw.shadow_blur = state.shadow_blur;
    draw.ink = std::make_shared<UiElementRecord::CanvasTextInk>();
    canvas.draws.push_back(std::move(draw));
    mark_canvas_changed(engine, canvas);
}

namespace pal {

Rml::ColourbPremultiplied canvas_color(std::string_view source) {
    const CanvasRgba color = canvas_rgba(source);
    return {color.red, color.green, color.blue, color.alpha};
}

namespace {
struct CanvasMesh {
    Rml::Vector<Rml::Vertex> vertices;
    Rml::Vector<int> indices;
};

/** A convex polygon in backing coordinates, as a fan. */
void append_canvas_fan(CanvasMesh& mesh, std::span<const UiElementRecord::CanvasPoint> points,
                       double scale_x, double scale_y, Rml::ColourbPremultiplied color) {
    const int first = static_cast<int>(mesh.vertices.size());
    for (const auto& point : points)
        mesh.vertices.push_back(
            {{static_cast<float>(point.x * scale_x), static_cast<float>(point.y * scale_y)},
             color,
             {}});
    for (int index = 2; index < static_cast<int>(points.size()); ++index)
        mesh.indices.insert(mesh.indices.end(), {first, first + index - 1, first + index});
}

/** Whether a draw's points are all on the canvas, which paints nothing outside it. */
bool canvas_contains(const pal::CanvasBounds& surface,
                     const UiElementRecord::CanvasDrawCommand& draw) {
    const auto bounds = *pal::canvas_draw_bounds(draw);
    return bounds.left >= surface.left && bounds.top >= surface.top &&
           bounds.right <= surface.right && bounds.bottom <= surface.bottom;
}

CanvasMesh canvas_mesh(const UiElementRecord::CanvasDrawCommand& draw, const CanvasBounds& surface,
                       double scale_x, double scale_y) {
    CanvasMesh mesh;
    const auto color = canvas_color(draw.color);
    if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::FillRect) {
        // Canvas antialiases in its backing store before CSS scaling. Pixel-
        // aligned quads with area-weighted premultiplied colors preserve that
        // coverage even in a single-sample UI compositor on either backend.
        const auto xs =
            canvas_coverage_bands(draw.destination_x, draw.destination_x + draw.destination_width);
        const auto ys =
            canvas_coverage_bands(draw.destination_y, draw.destination_y + draw.destination_height);
        for (const auto& y : ys)
            for (const auto& x : xs) {
                const double coverage = x.coverage * y.coverage;
                if (coverage <= 0.0)
                    continue;
                const auto channel = [coverage](Rml::byte value) {
                    return static_cast<Rml::byte>(std::lround(value * coverage));
                };
                append_canvas_fan(
                    mesh,
                    std::array<UiElementRecord::CanvasPoint, 4>{
                        {{x.start, y.start}, {x.end, y.start}, {x.end, y.end}, {x.start, y.end}}},
                    scale_x, scale_y,
                    {channel(color.red), channel(color.green), channel(color.blue),
                     channel(color.alpha)});
            }
        return mesh;
    }
    // Opaque contours can overlap: painting each gives their union.
    if (draw.convex_contours && (color.alpha == 255 || draw.contour_ends.size() == 1) &&
        canvas_contains(surface, draw)) {
        std::size_t start = 0;
        for (const std::size_t end : draw.contour_ends) {
            append_canvas_fan(mesh, std::span(draw.points).subspan(start, end - start), scale_x,
                              scale_y, color);
            start = end;
        }
        return mesh;
    }
    for (const auto& each : canvas_fill_trapezoids(draw, surface))
        append_canvas_fan(
            mesh,
            std::array<UiElementRecord::CanvasPoint, 4>{{{each.left_top, each.top},
                                                         {each.right_top, each.top},
                                                         {each.right_bottom, each.bottom},
                                                         {each.left_bottom, each.bottom}}},
            scale_x, scale_y, color);
    return mesh;
}

CanvasMesh canvas_blit_mesh(const UiElementRecord::CanvasDrawCommand& draw,
                            const CanvasBounds& surface, double scale_x, double scale_y) {
    CanvasMesh mesh;
    const auto origin = draw.points[0];
    const double ux = draw.points[1].x - origin.x, uy = draw.points[1].y - origin.y;
    const double vx = draw.points[3].x - origin.x, vy = draw.points[3].y - origin.y;
    const double determinant = ux * vy - uy * vx;
    if (determinant == 0.0 || draw.bitmap->width <= 0 || draw.bitmap->height <= 0)
        return mesh;
    auto points = draw.points;
    if (!canvas_contains(surface, draw)) {
        std::vector<UiClipPoint> polygon, clipped;
        for (const auto& point : points)
            polygon.push_back({static_cast<float>(point.x), static_cast<float>(point.y)});
        const auto right = static_cast<float>(surface.right);
        const auto bottom = static_cast<float>(surface.bottom);
        const std::array<UiClipPoint, 4> corners{
            {{0.f, 0.f}, {right, 0.f}, {right, bottom}, {0.f, bottom}}};
        for (std::size_t edge = 0; edge < corners.size(); ++edge) {
            clip_ui_polygon(polygon, corners[edge], corners[(edge + 1) % 4], 1.f, clipped);
            std::swap(polygon, clipped);
        }
        points.clear();
        for (const auto& point : polygon)
            points.push_back({point[0], point[1]});
    }
    append_canvas_fan(mesh, points, scale_x, scale_y, {255, 255, 255, 255});
    for (std::size_t index = 0; index < points.size(); ++index) {
        const double x = points[index].x - origin.x, y = points[index].y - origin.y;
        const double u = (x * vy - y * vx) / determinant;
        const double v = (ux * y - uy * x) / determinant;
        mesh.vertices[index].tex_coord = {
            static_cast<float>((draw.source_x + u * draw.source_width) / draw.bitmap->width),
            static_cast<float>((draw.source_y + v * draw.source_height) / draw.bitmap->height)};
    }
    return mesh;
}
} // namespace

std::vector<UiRenderRecorder::CanvasOccluder>
UiRmlRuntime::engine_canvas_occluders(std::uint32_t width, std::uint32_t height) {
    std::vector<UiRenderRecorder::CanvasOccluder> occluders;
#if !BBLITE_WORKERS
    const auto add = [&](const std::optional<UiElementHandle>& canvas) {
        if (!canvas || canvas->value >= projected_elements.size() ||
            std::any_of(occluders.begin(), occluders.end(),
                        [&](const auto& occluder) { return occluder.canvas == canvas->value; }))
            return;
        Rml::Element* element = projected_elements[canvas->value].element;
        const UiElementRecord& record = handle_at(engine.ui_elements, *canvas);
        if (!element || !element->IsVisible(true) || record.content_box.width <= 0 ||
            record.content_box.height <= 0)
            return;
        refuse_unpresented_canvas(*element, record.content_box);
        const PixelViewport rect =
            presented_canvas_rect(record, engine.ui_page_viewport, width, height);
        occluders.push_back(
            {canvas->value, UiClipRect{float(rect.x), float(rect.y), float(rect.x + rect.width),
                                       float(rect.y + rect.height)}});
    };
    add(engine.surface_canvas);
    for (const auto& scene : engine.scenes())
        if (scene)
            add(scene->surface_canvas);
#else
    static_cast<void>(width);
    static_cast<void>(height);
#endif
    return occluders;
}

/**
 * Refuses an engine canvas the opaque presented rectangle beneath the
 * page does not represent: rounded, or under a transform, opacity, a
 * filter, a mask, a clip-path or an ancestor's overflow clip. (Painting the canvas
 * in paint order would represent them.)
 */
void UiRmlRuntime::refuse_unpresented_canvas(Rml::Element& canvas, const UiContentBox& box) {
    const auto refuse = [](std::string_view what) {
        throw std::runtime_error("An engine canvas " + std::string(what) +
                                 " is not represented: its GPU content is presented as an "
                                 "opaque rectangle beneath the page.");
    };
    for (const Rml::Style::BorderRadius& radius : canvas.GetComputedValues().border_radius())
        if (radius.value.x > 0 || radius.value.y > 0)
            refuse("with rounded corners");
    constexpr double tolerance = 0.5;
    for (Rml::Element* element = &canvas; element; element = element->GetParentNode()) {
        const Rml::Style::ComputedValues& values = element->GetComputedValues();
        if (values.has_local_transform() || values.has_local_perspective())
            refuse("under a transform");
        if (values.group_opacity() < 1)
            refuse("under opacity");
        if (values.mix_blend_mode() != Rml::Style::MixBlendMode::Normal)
            refuse("under blend effects");
        if (values.has_filter() || values.has_backdrop_filter() || values.has_mask_image())
            refuse("under a filter or mask");
        if (const Rml::Property* clip_path = element->GetLocalProperty("clip-path");
            clip_path && js::string_lower(clip_path->Get<Rml::String>()) != "none")
            refuse("under a clip-path");
        if (element == &canvas || (values.overflow_x() == Rml::Style::Overflow::Visible &&
                                   values.overflow_y() == Rml::Style::Overflow::Visible))
            continue;
        const Rml::Vector2f clip = element->GetAbsoluteOffset(Rml::BoxArea::Padding);
        const Rml::Vector2f size = element->GetBox().GetSize(Rml::BoxArea::Padding);
        if (box.left < clip.x - tolerance || box.top < clip.y - tolerance ||
            box.left + box.width > clip.x + size.x + tolerance ||
            box.top + box.height > clip.y + size.y + tolerance)
            refuse("clipped by an overflow ancestor");
    }
}

void UiRmlRuntime::render_canvas(UiElementHandle handle, Rml::Element& element) {
    const UiElementRecord& record = engine.ui_elements.at(handle.value);
    if (!record.canvas)
        return;
    if (element.GetProperty("object-fit")->Get<int>() != 0)
        throw std::runtime_error("Retained canvas object-fit currently supports fill only.");
    // Snap the painted backing store as a unit, like an image. Fractional layout
    // must not shift each blit's texel centres under the device pixel grid.
    const Rml::Vector2f offset = element.GetAbsoluteOffset(Rml::BoxArea::Content).Round();
    const double layout_width = element.GetClientWidth();
    const double layout_height = element.GetClientHeight();
    ProjectedUiElement& projected = projected_elements.at(handle.value);
    const UiElementRecord::CanvasState& canvas = *record.canvas;
    if (canvas.width <= 0.0 || canvas.height <= 0.0 || layout_width <= 0.0 ||
        layout_height <= 0.0 || (canvas.draws.empty() && canvas.pixels.empty())) {
        release_projected_canvas_cache(projected);
        return;
    }
    const double scale_x = layout_width / canvas.width;
    const double scale_y = layout_height / canvas.height;
    auto& cache = projected.canvas_cache;
    const auto cache_draw = [&](const UiElementRecord::CanvasDrawCommand& draw) {
        if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Text) {
            cache_canvas_text(draw, canvas, scale_x, scale_y, cache.draws);
            return;
        }
        const CanvasBounds surface{0.0, 0.0, canvas.width, canvas.height};
        const CanvasMesh mesh = draw.bitmap ? canvas_blit_mesh(draw, surface, scale_x, scale_y)
                                            : canvas_mesh(draw, surface, scale_x, scale_y);
        if (mesh.indices.empty())
            return;
        UiCachedCanvasDraw cached;
        cached.geometry = render_interface.CompileGeometry(mesh.vertices, mesh.indices);
        cached.bitmap = draw.bitmap;
        cached.nearest_sampling = draw.nearest_sampling;
        if (cached.geometry)
            cache.draws.push_back(std::move(cached));
    };
    const bool hit = cache.valid && cache.draw_revision == canvas.draw_revision &&
                     cache.canvas_width == canvas.width && cache.canvas_height == canvas.height &&
                     cache.scale_x == scale_x && cache.scale_y == scale_y && cache.texts_current();
    // A text can add glyphs to a face an earlier one read; the next pass finds them all.
    for (bool current = hit; !current; current = cache.texts_current()) {
        release_projected_canvas_cache(projected);
        cache.draws.reserve(canvas.draws.size());
        if (auto backing = canvas_backing_bitmap(canvas))
            cache_draw(canvas_bitmap_draw(std::move(backing), 0.0, 0.0));
        for (const auto& draw : canvas.draws)
            cache_draw(draw);
        cache.draw_revision = canvas.draw_revision;
        cache.canvas_width = canvas.width;
        cache.canvas_height = canvas.height;
        cache.scale_x = scale_x;
        cache.scale_y = scale_y;
        cache.valid = true;
    }
    for (auto& cached : cache.draws) {
        if (cached.text_face)
            cached.render_text(context->GetRenderManager(), offset);
        else
            render_interface.RenderGeometryWithSampling(
                cached.geometry, offset,
                cached.bitmap ? render_interface.canvas_bitmap_texture(cached.bitmap)
                              : Rml::TextureHandle{},
                cached.nearest_sampling);
    }
}

void UiCachedCanvasDraw::render_text(Rml::RenderManager& manager, Rml::Vector2f offset) const {
    if (!clip)
        return text_geometry.Render(offset, text_texture);
    const Rml::RenderState state = manager.GetState();
    Rml::ClipMaskGeometryList masks;
    const auto add = [&](Rml::ClipMaskOperation operation, Rml::Geometry& geometry) {
        if (geometry)
            masks.push_back({operation, &geometry, offset, &state.transform});
    };
    add(Rml::ClipMaskOperation::SetInverse, clip->cleared);
    add(masks.empty() ? Rml::ClipMaskOperation::Set : Rml::ClipMaskOperation::Intersect,
        clip->surface);
    for (auto mask : state.clip_mask_list) {
        if (mask.operation == Rml::ClipMaskOperation::Set)
            mask.operation = Rml::ClipMaskOperation::Intersect;
        masks.push_back(mask);
    }
    manager.SetClipMask(std::move(masks));
    text_geometry.Render(offset, text_texture);
    manager.SetState(state);
}

namespace {
using CanvasGlyphs = std::vector<std::pair<Rml::Geometry, Rml::Texture>>;

/** The blurred image of `glyphs` over `size` pixels from `origin`. */
Rml::CallbackTexture blurred_canvas_glyphs(Rml::RenderManager& render_manager,
                                           const std::shared_ptr<const CanvasGlyphs>& glyphs,
                                           Rml::Vector2f origin, Rml::Vector2i size, float sigma) {
    return render_manager.MakeCallbackTexture(
        [glyphs, origin, size, sigma](const Rml::CallbackTextureInterface& output) {
            auto& manager = output.GetRenderManager();
            const Rml::RenderState state = manager.GetState();
            manager.ResetState();
            manager.SetScissorRegion(Rml::Rectanglei::FromSize(size));
            const auto region = manager.GetScissorRegion();
            const bool visible = region.Width() > 0 && region.Height() > 0;
            if (visible) {
                manager.PushLayer();
                manager.PushLayer();
                for (const auto& [geometry, texture] : *glyphs)
                    geometry.Render(-origin, texture);
                auto blur = manager.CompileFilter("blur", {{"sigma", Rml::Variant(sigma)}});
                Rml::FilterHandleList filters;
                blur.AddHandleTo(filters);
                manager.CompositeLayers(manager.GetTopLayer(), manager.GetNextLayer(),
                                        Rml::BlendMode::Blend, filters);
                manager.PopLayer();
                output.SaveLayerAsTexture();
                manager.PopLayer();
            }
            manager.SetState(state);
            return visible;
        });
}
} // namespace

void UiRmlRuntime::cache_canvas_text(const UiElementRecord::CanvasDrawCommand& draw,
                                     const UiElementRecord::CanvasState& canvas, double scale_x,
                                     double scale_y, std::vector<UiCachedCanvasDraw>& cache) {
    const Rml::ColourbPremultiplied color = canvas_color(draw.color);
    if (color.alpha == 0)
        return;
    Rml::FontEngineInterface* const fonts = Rml::GetFontEngineInterface();
    const double layout_scale = (std::abs(scale_x) + std::abs(scale_y)) * 0.5;
    const float font_size = static_cast<float>(draw.font.size * layout_scale);
    const Rml::FontFaceHandle face = fonts->GetFontFaceHandle(
        project_substituted_css(draw.font.families, "font-family"),
        draw.font.italic ? Rml::Style::FontStyle::Italic : Rml::Style::FontStyle::Normal,
        static_cast<Rml::Style::FontWeight>(draw.font.weight), font_size);
    if (!face)
        throw std::runtime_error("Canvas2D text of " + js::number_to_string(font_size) +
                                 " pixels has no font face.");

    const Rml::FontMetrics& metrics = fonts->GetFontMetrics(face);
    float baseline = static_cast<float>(draw.destination_y * scale_y);
    if (draw.text_baseline == "top") {
        baseline += metrics.ascent;
    } else if (draw.text_baseline == "hanging") {
        // Chromium's hanging baseline of a font without one of its own.
        baseline += metrics.ascent * 0.8f;
    } else if (draw.text_baseline == "middle") {
        baseline += (metrics.ascent - metrics.descent) * 0.5f;
    } else if (draw.text_baseline == "bottom" || draw.text_baseline == "ideographic") {
        baseline -= metrics.descent;
    }
    const Rml::String language;
    const Rml::TextShapingContext shaping{language};
    Rml::RenderManager& render_manager = context->GetRenderManager();

    const int version = fonts->GetVersion(face);
    const Rml::Vector2f position{static_cast<float>(draw.destination_x * scale_x), baseline};
    CanvasBounds ink{
        std::numeric_limits<double>::infinity(), std::numeric_limits<double>::infinity(),
        -std::numeric_limits<double>::infinity(), -std::numeric_limits<double>::infinity()};
    const auto shape = [&](Rml::ColourbPremultiplied paint) {
        Rml::TexturedMeshList meshes;
        fonts->GenerateString(render_manager, face, {}, draw.text, position, paint, 1.0f, shaping,
                              meshes);
        CanvasGlyphs glyphs;
        for (Rml::TexturedMesh& textured : meshes) {
            for (const auto& vertex : textured.mesh.vertices) {
                ink.left = std::min<double>(ink.left, vertex.position.x);
                ink.top = std::min<double>(ink.top, vertex.position.y);
                ink.right = std::max<double>(ink.right, vertex.position.x);
                ink.bottom = std::max<double>(ink.bottom, vertex.position.y);
            }
            glyphs.emplace_back(render_manager.MakeGeometry(std::move(textured.mesh)),
                                textured.texture);
        }
        return glyphs;
    };
    auto glyphs = shape(color);
    if (ink.left > ink.right)
        return;
    const auto first = cache.size();
    const auto add = [&](Rml::Geometry geometry, Rml::Texture texture) -> UiCachedCanvasDraw& {
        auto& cached = cache.emplace_back();
        cached.text_geometry = std::move(geometry);
        cached.text_texture = texture;
        cached.text_face = face;
        cached.text_face_version = version;
        return cached;
    };
    const CanvasBounds surface{0.0, 0.0, canvas.width * scale_x, canvas.height * scale_y};
    // The shadow is the text's alpha blurred by half `shadowBlur`, whatever the transform.
    const auto sigma = static_cast<float>(draw.shadow_blur * 0.5 * layout_scale);
    if (const auto cast = canvas_color(draw.shadow_color); cast.alpha > 0 && sigma > 0.0f) {
        const double reach = std::ceil(3.0 * sigma) + 1.0;
        const Rml::Vector2f origin{
            static_cast<float>(std::floor(std::max(ink.left, surface.left - reach) - reach)),
            static_cast<float>(std::floor(std::max(ink.top, surface.top - reach) - reach))};
        const Rml::Vector2f end{
            static_cast<float>(std::ceil(std::min(ink.right, surface.right + reach) + reach)),
            static_cast<float>(std::ceil(std::min(ink.bottom, surface.bottom + reach) + reach))};
        const auto size = Rml::Math::Min(Rml::Vector2i(end - origin), render_manager.GetViewport());
        if (size.x > 0 && size.y > 0) {
            const auto faded = [&](Rml::byte channel) {
                return static_cast<Rml::byte>((channel * color.alpha + 127) / 255);
            };
            auto shadow = blurred_canvas_glyphs(
                render_manager,
                std::make_shared<const CanvasGlyphs>(shape(
                    {faded(cast.red), faded(cast.green), faded(cast.blue), faded(cast.alpha)})),
                origin, size, sigma);
            Rml::Mesh quad;
            Rml::MeshUtilities::GenerateQuad(quad, origin, Rml::Vector2f(size),
                                             Rml::ColourbPremultiplied(255), {0, 0}, {1, 1});
            const Rml::Texture texture = shadow;
            add(render_manager.MakeGeometry(std::move(quad)), texture).shadow = std::move(shadow);
            ink = {origin.x, origin.y, end.x, end.y};
        }
    }
    for (auto& [geometry, texture] : glyphs)
        add(std::move(geometry), texture);
    const bool overflows = ink.left < surface.left || ink.top < surface.top ||
                           ink.right > surface.right || ink.bottom > surface.bottom;
    if (overflows || !draw.cleared.empty()) {
        CanvasMesh cleared, whole;
        for (const auto& quad : draw.cleared)
            append_canvas_fan(cleared, quad, scale_x, scale_y, {});
        if (overflows)
            append_canvas_fan(
                whole,
                std::array<UiElementRecord::CanvasPoint, 4>{{{0.0, 0.0},
                                                             {canvas.width, 0.0},
                                                             {canvas.width, canvas.height},
                                                             {0.0, canvas.height}}},
                scale_x, scale_y, {});
        const auto geometry = [&](CanvasMesh& mesh) {
            return mesh.indices.empty() ? Rml::Geometry{}
                                        : render_manager.MakeGeometry(Rml::Mesh{
                                              std::move(mesh.vertices), std::move(mesh.indices)});
        };
        const auto clip = std::make_shared<UiCanvasTextClip>(
            UiCanvasTextClip{geometry(cleared), geometry(whole)});
        for (auto entry = first; entry < cache.size(); ++entry)
            cache[entry].clip = clip;
    }
    if (draw.ink && !draw.ink->known.load(std::memory_order_relaxed)) {
        draw.ink->left = ink.left / scale_x;
        draw.ink->top = ink.top / scale_y;
        draw.ink->right = ink.right / scale_x;
        draw.ink->bottom = ink.bottom / scale_y;
        draw.ink->known.store(true, std::memory_order_release);
    }
}

// A canvas is a replaced element: its backing size, in CSS pixels, is its
// intrinsic size and ratio wherever CSS leaves a dimension auto.
bool UiCanvasElement::GetIntrinsicDimensions(Rml::Vector2f& dimensions, float& ratio) {
    if (!runtime_ || handle_.value >= runtime_->engine.ui_elements.size())
        return false;
    const auto& canvas = runtime_->engine.ui_elements[handle_.value].canvas;
    if (!canvas)
        return false;
    dimensions =
        Rml::Vector2f(static_cast<float>(canvas->width), static_cast<float>(canvas->height)) *
        runtime_->density_ratio;
    // A zero backing dimension removes the natural ratio, not replaced status.
    ratio = dimensions.x > 0.f && dimensions.y > 0.f ? dimensions.x / dimensions.y : -1.f;
    return true;
}

void UiCanvasElement::OnUpdate() {
    Element::OnUpdate();
    Rml::Vector2f dimensions;
    float ratio = -1.f;
    if (GetIntrinsicDimensions(dimensions, ratio) && dimensions != intrinsic_dimensions_) {
        intrinsic_dimensions_ = dimensions;
        DirtyLayout();
        runtime_->canvas_layout_changed = true;
    }
}

void UiCanvasElement::OnRender() {
    Element::OnRender();
    if (!runtime_)
        return;
    auto& cpu = runtime_->render_interface.cpu;
    const auto started = cpu.now();
    runtime_->render_interface.canvas_painted(handle_);
    runtime_->render_canvas(handle_, *this);
    runtime_->canvas_render_ms += cpu.now() - started;
}

} // namespace pal
} // namespace bbl
