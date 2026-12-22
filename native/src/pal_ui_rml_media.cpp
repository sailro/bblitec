#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/workers.hpp>
#include <bblite/js_search_params.hpp>
#include <bblite/pal_native_job.hpp>
#include <bblite/pal_packaged_responses.hpp>
#include "pal_ui_rml_internal.hpp"
#include <bblite/detail/pal_canvas_pixels_impl.inl>
#include <bblite/detail/pal_image_sampling_impl.inl>

#include <future>

namespace bbl {

#if BBLITE_WORKERS
namespace {
/**
 * HTML's image request completion: a task fires `load` at a decoded image, else `error`; an
 * aborted request (its src changed again) fires neither, nor does one whose element or realm
 * is gone when the task runs.
 */
void queue_image_event(Engine& engine, UiElementHandle element,
                       std::shared_ptr<UiImageRequest> request) {
    pal::EventLoop::current().post(
        [weak = WeakEngine(engine), element, request = std::move(request)] {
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
    if (source.starts_with("data:")) {
        const auto comma = source.find(',');
        if (comma == std::string::npos)
            throw std::runtime_error("Invalid data: image URL.");
        const std::string_view header(source.data(), comma);
        if (header.find(";base64") != std::string_view::npos)
            return {js::base64_to_bytes(std::string_view(source).substr(comma + 1)), {}};
        throw std::runtime_error("Non-base64 data: image URL is unsupported.");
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
 * An image request whose bytes a native worker reads and decodes. The worker publishes the
 * decoded size, or the decode's failure; the realm completes the request with it when the job
 * completes, or when a read of the image's state finds it pending (`settled_image_request`).
 */
struct PendingImageDecode {
    std::shared_ptr<UiImageRequest> request;
    std::shared_future<std::pair<int, int>> size;
    /** `decode()` promises that settle as the request completes. */
    std::vector<js::Promise<js::PromiseVoid>> decodes;
};

/** The realm's pending image decodes; the completion of its job owns each. */
std::vector<std::weak_ptr<PendingImageDecode>>& pending_image_decodes() {
    thread_local std::vector<std::weak_ptr<PendingImageDecode>> pending;
    return pending;
}

std::shared_ptr<PendingImageDecode> pending_image_decode(const UiImageRequest& request) {
    for (const auto& entry : pending_image_decodes())
        if (auto pending = entry.lock(); pending && pending->request.get() == &request)
            return pending;
    return nullptr;
}

/**
 * Completes a request with its worker's decode, waiting for one that still runs, and settles
 * its `decode()` promises with it: a src write after the completion does not abort them.
 */
void settle_image_decode(Engine& engine, PendingImageDecode& pending) {
    UiImageRequest& request = *pending.request;
    if (request.complete || request.invalidated)
        return;
    try {
        const auto [width, height] = pending.size.get();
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
    for (const auto& result : std::exchange(pending.decodes, {}))
        settle_image_decode_promise(request, result);
}

/**
 * Reads and decodes a request's image on a native worker. Jobs complete in start order, so
 * images whose src was written in an order fire `load` or `error` in it.
 */
void start_image_decode(Engine& engine, UiElementHandle element,
                        std::shared_ptr<UiImageRequest> request, bool notifies,
                        ImageSourceBytes located) {
    std::packaged_task<std::pair<int, int>()> decode([located = std::move(located)]() mutable {
        const auto image = pal::decode_image(located.read());
        return std::pair<int, int>{image.width, image.height};
    });
    auto pending = std::make_shared<PendingImageDecode>();
    pending->request = std::move(request);
    pending->size = decode.get_future().share();
    auto& all = pending_image_decodes();
    std::erase_if(all, [](const auto& entry) { return entry.expired(); });
    all.push_back(pending);
    pal::start_native_job(
        [decode = std::move(decode)]() mutable { decode(); },
        [weak = WeakEngine(engine), element, pending, notifies](pal::NativeWork<void>& job) {
            job.get();
            // The realm may be gone since the decode started.
            Engine* const live = weak.try_get();
            if (live)
                settle_image_decode(*live, *pending);
            // The promises left are those of a request that never completes:
            // its src aborted it, or its realm is gone.
            for (const auto& result : std::exchange(pending->decodes, {}))
                settle_image_decode_promise(*pending->request, result);
            if (!live || !notifies)
                return;
            // The element may be gone too, and its slot another's.
            if (const auto* record = handle_find(live->ui_elements, element);
                record && !record->retired && record->image_request == pending->request)
                queue_image_event(*live, element, pending->request);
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
            queue_image_event(engine, element, request);
    } else
        pal::EventLoop::current().queue_microtask([&engine, element, request, notifies] {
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
                        start_image_decode(engine, element, request, notifies,
                                           std::move(located));
                        return;
                    }
                    const auto image = pal::decode_image(located.read());
                    remember_image_dimensions(engine, request->source, image.width,
                                              image.height);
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
    if (!request->complete)
        if (const auto pending = pending_image_decode(*request))
            settle_image_decode(engine, *pending);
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
        if (!request->complete && !request->invalidated)
            if (const auto pending = pending_image_decode(*request)) {
                pending->decodes.push_back(result);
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
    pal::EventLoop::current().post([&engine, element, load = state.load] {
        if (element.value >= engine.ui_elements.size())
            return;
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

double cross(UiElementRecord::CanvasPoint a, UiElementRecord::CanvasPoint b) {
    return a.x * b.y - a.y * b.x;
}

void mark_canvas_changed(Engine& engine, UiElementRecord::CanvasState& canvas) {
    canvas.draw_revision = ++engine.ui_canvas_revision;
}

} // namespace

UiElementHandle ui_primary_canvas(Engine& engine, std::string_view id) {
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
    ui_canvas(engine, element).drawing.fill_style = std::move(value);
}

void ui_canvas_set_stroke_style(Engine& engine, UiElementHandle element, std::string value) {
    ui_canvas(engine, element).drawing.stroke_style = std::move(value);
}

void ui_canvas_set_line_width(Engine& engine, UiElementHandle element, double value) {
    ui_canvas(engine, element).drawing.line_width = std::max(0.0, value);
}

void ui_canvas_set_line_join(Engine& engine, UiElementHandle element, std::string value) {
    ui_canvas(engine, element).drawing.line_join = std::move(value);
}

void ui_canvas_set_line_cap(Engine& engine, UiElementHandle element, std::string value) {
    ui_canvas(engine, element).drawing.line_cap = std::move(value);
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

void ui_canvas_fill_rect(Engine& engine, UiElementHandle element, double x, double y, double width,
                         double height) {
    auto& canvas = ui_canvas(engine, element);
    const auto color = pal::canvas_color(canvas.drawing.fill_style);
    if (color.alpha == 0)
        return;
    pal::retain_canvas_fill_rect(canvas, x, y, width, height, color.alpha == 255);
    mark_canvas_changed(engine, canvas);
}

void ui_canvas_begin_path(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    canvas.path.clear();
    canvas.path_closed = false;
}

void ui_canvas_move_to(Engine& engine, UiElementHandle element, double x, double y) {
    auto& canvas = ui_canvas(engine, element);
    // The current slice has one sub-path per beginPath.
    canvas.path.clear();
    canvas.path.push_back(canvas_point(canvas, x, y));
    canvas.path_closed = false;
}

void ui_canvas_line_to(Engine& engine, UiElementHandle element, double x, double y) {
    auto& canvas = ui_canvas(engine, element);
    canvas.path.push_back(canvas_point(canvas, x, y));
}

void ui_canvas_close_path(Engine& engine, UiElementHandle element) {
    ui_canvas(engine, element).path_closed = true;
}

void ui_canvas_arc_to(Engine& engine, UiElementHandle element, double x1, double y1, double x2,
                      double y2, double radius) {
    auto& canvas = ui_canvas(engine, element);
    const auto p1 = canvas_point(canvas, x1, y1);
    const auto p2 = canvas_point(canvas, x2, y2);
    const double scaled_radius = radius * pal::canvas_length_scale(canvas.drawing.transform);
    if (canvas.path.empty() || scaled_radius <= 0.0) {
        canvas.path.push_back(p1);
        return;
    }
    const auto p0 = canvas.path.back();
    auto unit = [](UiElementRecord::CanvasPoint value) {
        const double length = std::hypot(value.x, value.y);
        return length > 1e-9 ? UiElementRecord::CanvasPoint{value.x / length, value.y / length}
                             : UiElementRecord::CanvasPoint{};
    };
    const auto u1 = unit({p0.x - p1.x, p0.y - p1.y});
    const auto u2 = unit({p2.x - p1.x, p2.y - p1.y});
    const double dot = std::clamp(u1.x * u2.x + u1.y * u2.y, -1.0, 1.0);
    const double angle = std::acos(dot);
    if (angle < 1e-6 || std::abs(angle - std::numbers::pi) < 1e-6) {
        canvas.path.push_back(p1);
        return;
    }
    const double tangent = scaled_radius / std::tan(angle * 0.5);
    const UiElementRecord::CanvasPoint start{p1.x + u1.x * tangent, p1.y + u1.y * tangent};
    const UiElementRecord::CanvasPoint end{p1.x + u2.x * tangent, p1.y + u2.y * tangent};
    const auto bisector = unit({u1.x + u2.x, u1.y + u2.y});
    const double centre_distance = scaled_radius / std::sin(angle * 0.5);
    const UiElementRecord::CanvasPoint centre{p1.x + bisector.x * centre_distance,
                                              p1.y + bisector.y * centre_distance};
    canvas.path.push_back(start);
    double a0 = std::atan2(start.y - centre.y, start.x - centre.x);
    double a1 = std::atan2(end.y - centre.y, end.x - centre.x);
    double delta = a1 - a0;
    if (cross(u1, u2) < 0.0) {
        while (delta < 0.0)
            delta += 2.0 * std::numbers::pi;
    } else {
        while (delta > 0.0)
            delta -= 2.0 * std::numbers::pi;
    }
    constexpr int segments = 6;
    for (int index = 1; index <= segments; ++index) {
        const double angle_at = a0 + delta * index / segments;
        canvas.path.push_back({centre.x + std::cos(angle_at) * scaled_radius,
                               centre.y + std::sin(angle_at) * scaled_radius});
    }
}

void ui_canvas_arc(Engine& engine, UiElementHandle element, double x, double y, double radius,
                   double start, double end, bool anticlockwise) {
    auto& canvas = ui_canvas(engine, element);
    double delta = end - start;
    if (!anticlockwise) {
        while (delta < 0.0)
            delta += 2.0 * std::numbers::pi;
        if (delta > 2.0 * std::numbers::pi)
            delta = 2.0 * std::numbers::pi;
    } else {
        while (delta > 0.0)
            delta -= 2.0 * std::numbers::pi;
        if (delta < -2.0 * std::numbers::pi)
            delta = -2.0 * std::numbers::pi;
    }
    const int segments =
        std::max(4, static_cast<int>(std::ceil(std::abs(delta) * 24.0 / (2.0 * std::numbers::pi))));
    for (int index = 0; index <= segments; ++index) {
        const double angle = start + delta * index / segments;
        canvas.path.push_back(
            canvas_point(canvas, x + std::cos(angle) * radius, y + std::sin(angle) * radius));
    }
}

void ui_canvas_fill(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    if (canvas.path.size() < 3)
        return;
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Fill;
    draw.points = canvas.path;
    draw.color = canvas.drawing.fill_style;
    draw.line_width = 0.0;
    draw.closed = true;
    canvas.draws.push_back(std::move(draw));
    mark_canvas_changed(engine, canvas);
}

namespace {

void stroke_canvas_path(Engine& engine, UiElementRecord::CanvasState& canvas,
                        std::vector<UiElementRecord::CanvasPoint> points, bool closed) {
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Stroke;
    draw.points = std::move(points);
    draw.color = canvas.drawing.stroke_style;
    draw.line_width =
        canvas.drawing.line_width * pal::canvas_length_scale(canvas.drawing.transform);
    draw.closed = closed;
    draw.round_join = canvas.drawing.line_join == "round";
    draw.round_cap = canvas.drawing.line_cap == "round";
    canvas.draws.push_back(std::move(draw));
    mark_canvas_changed(engine, canvas);
}

} // namespace

void ui_canvas_stroke(Engine& engine, UiElementHandle element) {
    auto& canvas = ui_canvas(engine, element);
    if (canvas.path.size() < 2)
        return;
    stroke_canvas_path(engine, canvas, canvas.path, canvas.path_closed);
}

void ui_canvas_stroke_rect(Engine& engine, UiElementHandle element, double x, double y,
                           double width, double height) {
    // Its own closed sub-path: the current default path is untouched.
    auto& canvas = ui_canvas(engine, element);
    if (width == 0.0 && height == 0.0)
        return;
    stroke_canvas_path(engine, canvas,
                       {canvas_point(canvas, x, y), canvas_point(canvas, x + width, y),
                        canvas_point(canvas, x + width, y + height),
                        canvas_point(canvas, x, y + height)},
                       true);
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

/** Nothing while an image is still loading; a broken image throws InvalidStateError. */
std::optional<pal::CanvasImageSource> canvas_image_source(Engine& engine, UiElementHandle source) {
    const auto& record = ui_element(engine, source);
    if (record.canvas)
        return pal::CanvasImageSource{source, nullptr, record.canvas->width, record.canvas->height};
    if (record.tag != "img")
        throw std::runtime_error("Canvas2D drawImage requires an image or canvas source.");
#if BBLITE_WORKERS
    const auto request = settled_image_request(engine, source);
    if (!request->complete)
        return std::nullopt;
    if (!request->decoded)
        std::rethrow_exception(js::dom_exception_error(
            "Failed to execute 'drawImage' on 'CanvasRenderingContext2D': The image is broken.",
            "InvalidStateError"));
    if (!request->bitmap)
        request->bitmap = canvas_image_bitmap(engine, request->source);
    const double width = request->bitmap->width;
    const double height = request->bitmap->height;
    return pal::CanvasImageSource{{}, request->bitmap, width, height};
#else
    throw std::runtime_error("Canvas2D image draws require an asynchronous realm.");
#endif
}

/** `drawImage(source, ...)` with 2, 4 or 8 numbers, as `pal::retain_canvas_image` takes them. */
template <typename... Numbers>
void retain_canvas_image(Engine& engine, UiElementHandle destination, UiElementHandle source,
                         Numbers... numbers) {
    const auto image = canvas_image_source(engine, source);
    if (!image)
        return;
    auto& canvas = ui_canvas(engine, destination);
    if (pal::retain_canvas_image(canvas, *image, numbers...))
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
    return pal::compose_canvas_image_data(
        ui_canvas(engine, element),
        [&engine](UiElementHandle source) -> const UiElementRecord::CanvasState& {
            return ui_canvas(engine, source);
        },
        sx, sy, sw, sh);
}

std::string ui_canvas_to_data_url(Engine& engine, UiElementHandle element,
                                  std::optional<std::string> type, std::optional<double> quality) {
    const auto& canvas = ui_canvas(engine, element);
    const int width = std::max(0, static_cast<int>(std::floor(canvas.width)));
    const int height = std::max(0, static_cast<int>(std::floor(canvas.height)));
    if (width == 0 || height == 0)
        return pal::encode_image_data_url({}, width, height, "", quality);
    // The pixels getImageData composes; a path, stroke or text draw throws there.
    const UiCanvasImageData image = ui_canvas_get_image_data(engine, element, 0, 0, width, height);
    return pal::encode_image_data_url(std::span(image.data.data(), image.data.size()), width,
                                      height, type.value_or("image/png"), quality);
}

void ui_canvas_set_font(Engine& engine, UiElementHandle element, std::string value) {
    ui_canvas(engine, element).drawing.font = std::move(value);
}

void ui_canvas_set_text_baseline(Engine& engine, UiElementHandle element, std::string value) {
    ui_canvas(engine, element).drawing.text_baseline = std::move(value);
}

void ui_canvas_set_shadow_color(Engine& engine, UiElementHandle element, std::string value) {
    ui_canvas(engine, element).drawing.shadow_color = std::move(value);
}

void ui_canvas_set_shadow_blur(Engine& engine, UiElementHandle element, double value) {
    ui_canvas(engine, element).drawing.shadow_blur = std::max(0.0, value);
}

void ui_canvas_fill_text(Engine& engine, UiElementHandle element, std::string text, double x,
                         double y) {
    auto& canvas = ui_canvas(engine, element);
    const auto& state = canvas.drawing;
    if (!pal::canvas_axis_aligned(state.transform))
        throw std::runtime_error("Rotated or skewed Canvas2D text is not represented.");
    char* end = nullptr;
    const double parsed = std::strtod(state.font.c_str(), &end);
    const double font_size = end != state.font.c_str() && parsed > 0.0 ? parsed : 10.0;
    const double scale = pal::canvas_length_scale(state.transform);
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Text;
    draw.color = state.fill_style;
    const auto point = canvas_point(canvas, x, y);
    draw.destination_x = point.x;
    draw.destination_y = point.y;
    draw.font_size = font_size * scale;
    draw.font_family = state.font;
    draw.text_baseline = state.text_baseline;
    draw.text = std::move(text);
    draw.shadow_color = state.shadow_color;
    draw.shadow_blur = state.shadow_blur * scale;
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

int append_canvas_vertex(CanvasMesh& mesh, double x, double y, Rml::ColourbPremultiplied color,
                         float texture_x = 0.0f, float texture_y = 0.0f) {
    const int index = static_cast<int>(mesh.vertices.size());
    mesh.vertices.push_back(
        {{static_cast<float>(x), static_cast<float>(y)}, color, {texture_x, texture_y}});
    return index;
}

void append_canvas_disk(CanvasMesh& mesh, UiElementRecord::CanvasPoint centre, double radius,
                        Rml::ColourbPremultiplied color) {
    constexpr int segment_count = 12;
    const int centre_index = append_canvas_vertex(mesh, centre.x, centre.y, color);
    int previous = append_canvas_vertex(mesh, centre.x + radius, centre.y, color);
    for (int segment = 1; segment <= segment_count; ++segment) {
        const double angle = 2.0 * std::numbers::pi * segment / segment_count;
        const int current = append_canvas_vertex(mesh, centre.x + std::cos(angle) * radius,
                                                 centre.y + std::sin(angle) * radius, color);
        mesh.indices.insert(mesh.indices.end(), {centre_index, previous, current});
        previous = current;
    }
}

void append_canvas_rectangle(CanvasMesh& mesh, double left, double top, double right, double bottom,
                             Rml::ColourbPremultiplied color);

CanvasMesh canvas_mesh(const UiElementRecord::CanvasDrawCommand& draw, double scale_x,
                       double scale_y) {
    CanvasMesh mesh;
    if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Blit ||
        draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Text) {
        return mesh;
    }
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
                append_canvas_rectangle(mesh, x.start * scale_x, y.start * scale_y, x.end * scale_x,
                                        y.end * scale_y,
                                        {channel(color.red), channel(color.green),
                                         channel(color.blue), channel(color.alpha)});
            }
        return mesh;
    }
    if (draw.points.empty())
        return mesh;
    std::vector<UiElementRecord::CanvasPoint> points;
    points.reserve(draw.points.size());
    for (const auto point : draw.points) {
        points.push_back({point.x * scale_x, point.y * scale_y});
    }
    if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Fill) {
        if (points.size() < 3)
            return mesh;
        const int first = append_canvas_vertex(mesh, points[0].x, points[0].y, color);
        for (std::size_t index = 1; index + 1 < points.size(); ++index) {
            const int left = append_canvas_vertex(mesh, points[index].x, points[index].y, color);
            const int right =
                append_canvas_vertex(mesh, points[index + 1].x, points[index + 1].y, color);
            mesh.indices.insert(mesh.indices.end(), {first, left, right});
        }
        return mesh;
    }

    const double half_width = draw.line_width * (std::abs(scale_x) + std::abs(scale_y)) * 0.25;
    const std::size_t segment_count = draw.closed ? points.size() : points.size() - 1;
    for (std::size_t segment = 0; segment < segment_count; ++segment) {
        const auto a = points[segment];
        const auto b = points[(segment + 1) % points.size()];
        const double length = std::hypot(b.x - a.x, b.y - a.y);
        if (length <= 1e-9)
            continue;
        const double nx = -(b.y - a.y) * half_width / length;
        const double ny = (b.x - a.x) * half_width / length;
        const int base = static_cast<int>(mesh.vertices.size());
        append_canvas_vertex(mesh, a.x + nx, a.y + ny, color);
        append_canvas_vertex(mesh, a.x - nx, a.y - ny, color);
        append_canvas_vertex(mesh, b.x - nx, b.y - ny, color);
        append_canvas_vertex(mesh, b.x + nx, b.y + ny, color);
        mesh.indices.insert(mesh.indices.end(),
                            {base, base + 1, base + 2, base, base + 2, base + 3});
    }
    if (draw.round_join) {
        const std::size_t first = draw.closed ? 0 : 1;
        const std::size_t last = draw.closed ? points.size() : points.size() - 1;
        for (std::size_t index = first; index < last; ++index) {
            append_canvas_disk(mesh, points[index], half_width, color);
        }
    }
    if (draw.round_cap && !draw.closed) {
        append_canvas_disk(mesh, points.front(), half_width, color);
        append_canvas_disk(mesh, points.back(), half_width, color);
    }
    return mesh;
}

CanvasMesh canvas_blit_mesh(const UiElementRecord::CanvasDrawCommand& draw, double source_width,
                            double source_height, double scale_x, double scale_y) {
    CanvasMesh mesh;
    if (draw.points.size() != 4 || source_width <= 0.0 || source_height <= 0.0)
        return mesh;
    const auto u0 = static_cast<float>(draw.source_x / source_width);
    const auto v0 = static_cast<float>(draw.source_y / source_height);
    const auto u1 = static_cast<float>((draw.source_x + draw.source_width) / source_width);
    const auto v1 = static_cast<float>((draw.source_y + draw.source_height) / source_height);
    const std::array<std::array<float, 2>, 4> corners{{{u0, v0}, {u1, v0}, {u1, v1}, {u0, v1}}};
    const Rml::ColourbPremultiplied white{255, 255, 255, 255};
    for (std::size_t corner = 0; corner < 4; ++corner)
        append_canvas_vertex(mesh, draw.points[corner].x * scale_x, draw.points[corner].y * scale_y,
                             white, corners[corner][0], corners[corner][1]);
    mesh.indices = {0, 1, 2, 0, 2, 3};
    return mesh;
}

std::array<std::uint8_t, 7> canvas_glyph(char character) {
    switch (character) {
    case '0':
        return {14, 17, 19, 21, 25, 17, 14};
    case '1':
        return {4, 12, 4, 4, 4, 4, 14};
    case '2':
        return {14, 17, 1, 2, 4, 8, 31};
    case '3':
        return {30, 1, 1, 14, 1, 1, 30};
    case '4':
        return {2, 6, 10, 18, 31, 2, 2};
    case '5':
        return {31, 16, 16, 30, 1, 1, 30};
    case '6':
        return {14, 16, 16, 30, 17, 17, 14};
    case '7':
        return {31, 1, 2, 4, 8, 8, 8};
    case '8':
        return {14, 17, 17, 14, 17, 17, 14};
    case '9':
        return {14, 17, 17, 15, 1, 1, 14};
    case 'I':
        return {31, 4, 4, 4, 4, 4, 31};
    case 'K':
        return {17, 18, 20, 24, 20, 18, 17};
    case 'L':
        return {16, 16, 16, 16, 16, 16, 31};
    case 'S':
        return {15, 16, 16, 14, 1, 1, 30};
    case '/':
        return {1, 1, 2, 4, 8, 16, 16};
    case ' ':
        return {};
    default:
        return {14, 17, 1, 2, 4, 0, 4};
    }
}

void append_canvas_rectangle(CanvasMesh& mesh, double left, double top, double right, double bottom,
                             Rml::ColourbPremultiplied color) {
    const int base = static_cast<int>(mesh.vertices.size());
    append_canvas_vertex(mesh, left, top, color);
    append_canvas_vertex(mesh, right, top, color);
    append_canvas_vertex(mesh, right, bottom, color);
    append_canvas_vertex(mesh, left, bottom, color);
    mesh.indices.insert(mesh.indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
}

CanvasMesh canvas_text_mesh(const UiElementRecord::CanvasDrawCommand& draw, double scale_x,
                            double scale_y) {
    CanvasMesh mesh;
    const double cell = std::max(0.5, draw.font_size / 7.0);
    const auto append_text = [&draw, &mesh, cell, scale_x, scale_y](Rml::ColourbPremultiplied color,
                                                                    double padding) {
        double cursor = draw.destination_x;
        for (const char character : draw.text) {
            const auto rows = canvas_glyph(character >= 'a' && character <= 'z'
                                               ? static_cast<char>(character - 'a' + 'A')
                                               : character);
            for (std::size_t row = 0; row < rows.size(); ++row) {
                for (int column = 0; column < 5; ++column) {
                    if ((rows[row] & (1u << (4 - column))) == 0)
                        continue;
                    const double left = cursor + column * cell;
                    const double top = draw.destination_y + row * cell;
                    append_canvas_rectangle(
                        mesh, (left - padding) * scale_x, (top - padding) * scale_y,
                        (left + cell + padding) * scale_x, (top + cell + padding) * scale_y, color);
                }
            }
            cursor += cell * 6.0;
        }
    };
    const auto shadow = canvas_color(draw.shadow_color);
    if (shadow.alpha > 0 && draw.shadow_blur > 0.0) {
        append_text(shadow, std::min(cell * 0.45, draw.shadow_blur * 0.2));
    }
    append_text(canvas_color(draw.color), 0.0);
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
    ProjectedUiElement* projected =
        handle.value < projected_elements.size() ? &projected_elements[handle.value] : nullptr;
    if (record.canvas->width <= 0.0 || record.canvas->height <= 0.0 || layout_width <= 0.0 ||
        layout_height <= 0.0 || record.canvas->draws.empty()) {
        if (projected && projected->canvas_cache.valid)
            release_projected_canvas_cache(*projected);
        return;
    }
    const double scale_x = layout_width / record.canvas->width;
    const double scale_y = layout_height / record.canvas->height;
    // Dynamic retained-canvas-to-canvas blits depend on source canvas extents, so bypass caching
    // only for canvases containing them.
    bool cacheable = projected != nullptr;
    if (cacheable) {
        for (const auto& draw : record.canvas->draws) {
            if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Blit && !draw.bitmap) {
                cacheable = false;
                break;
            }
        }
    }
    const auto resolve_blit_texture = [&](const UiElementRecord::CanvasDrawCommand& draw) {
        if (draw.bitmap)
            return render_interface.canvas_bitmap_texture(draw.bitmap);
        if (draw.source.value >= engine.ui_elements.size())
            return Rml::TextureHandle{};
        const UiElementRecord& source = handle_at(engine.ui_elements, draw.source);
        if (!source.canvas)
            return Rml::TextureHandle{};
        return render_interface.retained_canvas_texture(draw.source, *source.canvas);
    };
    if (cacheable) {
        auto& cache = projected->canvas_cache;
        const bool hit = cache.valid && cache.draw_revision == record.canvas->draw_revision &&
                         cache.canvas_width == record.canvas->width &&
                         cache.canvas_height == record.canvas->height &&
                         cache.scale_x == scale_x && cache.scale_y == scale_y;
        if (!hit) {
            release_projected_canvas_cache(*projected);
            cache.draws.reserve(record.canvas->draws.size());
            for (std::size_t draw_index = 0; draw_index < record.canvas->draws.size();
                 ++draw_index) {
                const auto& draw = record.canvas->draws[draw_index];
                CanvasMesh mesh;
                bool is_blit = false;
                if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Blit) {
                    mesh = canvas_blit_mesh(draw, draw.bitmap->width, draw.bitmap->height, scale_x,
                                            scale_y);
                    is_blit = true;
                } else if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Text) {
                    if (render_canvas_text(draw, {}, scale_x, scale_y, &cache.draws, draw_index))
                        continue;
                    mesh = canvas_text_mesh(draw, scale_x, scale_y);
                } else {
                    mesh = canvas_mesh(draw, scale_x, scale_y);
                }
                if (mesh.vertices.empty() || mesh.indices.empty())
                    continue;
                const Rml::CompiledGeometryHandle geometry =
                    render_interface.CompileGeometry(mesh.vertices, mesh.indices);
                if (!geometry)
                    continue;
                UiCachedCanvasDraw cached;
                cached.geometry = geometry;
                cached.source_draw_index = draw_index;
                cached.is_blit = is_blit;
                cached.nearest_sampling = draw.nearest_sampling;
                cache.draws.push_back(std::move(cached));
            }
            cache.draw_revision = record.canvas->draw_revision;
            cache.canvas_width = record.canvas->width;
            cache.canvas_height = record.canvas->height;
            cache.scale_x = scale_x;
            cache.scale_y = scale_y;
            cache.valid = true;
        }
        for (auto& cached : cache.draws) {
            if (cached.is_text) {
                cached.text_geometry.Render(offset, cached.text_texture);
                continue;
            }
            Rml::TextureHandle texture{};
            if (cached.is_blit) {
                texture = resolve_blit_texture(record.canvas->draws[cached.source_draw_index]);
                if (!texture)
                    continue;
            }
            render_interface.RenderGeometryWithSampling(cached.geometry, offset, texture,
                                                        cached.nearest_sampling);
        }
        return;
    }
    if (projected && projected->canvas_cache.valid)
        release_projected_canvas_cache(*projected);
    for (const auto& draw : record.canvas->draws) {
        CanvasMesh mesh;
        Rml::TextureHandle texture{};
        if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Blit) {
            if (draw.bitmap) {
                mesh = canvas_blit_mesh(draw, draw.bitmap->width, draw.bitmap->height, scale_x,
                                        scale_y);
            } else {
                if (draw.source.value >= engine.ui_elements.size())
                    continue;
                const UiElementRecord& source = handle_at(engine.ui_elements, draw.source);
                if (!source.canvas)
                    continue;
                mesh = canvas_blit_mesh(draw, source.canvas->width, source.canvas->height, scale_x,
                                        scale_y);
            }
            texture = resolve_blit_texture(draw);
            if (!texture)
                continue;
        } else if (draw.kind == UiElementRecord::CanvasDrawCommand::Kind::Text) {
            if (render_canvas_text(draw, offset, scale_x, scale_y)) {
                continue;
            }
            mesh = canvas_text_mesh(draw, scale_x, scale_y);
        } else {
            mesh = canvas_mesh(draw, scale_x, scale_y);
        }
        if (mesh.vertices.empty() || mesh.indices.empty())
            continue;
        const Rml::CompiledGeometryHandle geometry =
            render_interface.CompileGeometry(mesh.vertices, mesh.indices);
        if (!geometry)
            continue;
        render_interface.RenderGeometryWithSampling(geometry, offset, texture,
                                                    draw.nearest_sampling);
        render_interface.ReleaseGeometry(geometry);
    }
}

bool UiRmlRuntime::render_canvas_text(const UiElementRecord::CanvasDrawCommand& draw,
                                      Rml::Vector2f canvas_offset, double scale_x, double scale_y,
                                      std::vector<UiCachedCanvasDraw>* cache_out,
                                      std::size_t source_draw_index) {
    Rml::FontEngineInterface* fonts = Rml::GetFontEngineInterface();
    if (!fonts || !context || draw.text.empty())
        return false;

    const double layout_scale = (std::abs(scale_x) + std::abs(scale_y)) * 0.5;
    const float font_size = static_cast<float>(draw.font_size * layout_scale);
    const bool monospace = draw.font_family.find("monospace") != std::string::npos;
    const std::string& family = monospace ? css_monospace_family : css_font_family;
    const Rml::FontFaceHandle face = fonts->GetFontFaceHandle(
        family, Rml::Style::FontStyle::Normal, Rml::Style::FontWeight::Normal, font_size);
    if (!face)
        return false;

    const Rml::FontMetrics& metrics = fonts->GetFontMetrics(face);
    float baseline = canvas_offset.y + static_cast<float>(draw.destination_y * scale_y);
    if (draw.text_baseline == "top") {
        baseline += metrics.ascent;
    } else if (draw.text_baseline == "middle") {
        baseline += (metrics.ascent - metrics.descent) * 0.5f;
    } else if (draw.text_baseline == "bottom" || draw.text_baseline == "ideographic") {
        baseline -= metrics.descent;
    }
    const float left = canvas_offset.x + static_cast<float>(draw.destination_x * scale_x);
    const Rml::String language;
    const Rml::TextShapingContext shaping{language};
    Rml::RenderManager& render_manager = context->GetRenderManager();

    const auto render_text = [&](Rml::Vector2f position, Rml::ColourbPremultiplied color) {
        Rml::TexturedMeshList meshes;
        fonts->GenerateString(render_manager, face, {}, draw.text, position, color, 1.0f, shaping,
                              meshes);
        for (Rml::TexturedMesh& textured_mesh : meshes) {
            Rml::Geometry geometry = render_manager.MakeGeometry(std::move(textured_mesh.mesh));
            if (cache_out) {
                UiCachedCanvasDraw cached;
                cached.text_geometry = std::move(geometry);
                cached.text_texture = std::move(textured_mesh.texture);
                cached.source_draw_index = source_draw_index;
                cached.is_text = true;
                cache_out->push_back(std::move(cached));
            } else {
                geometry.Render({}, textured_mesh.texture);
            }
        }
    };

    const Rml::Vector2f position{left, baseline};
    const Rml::ColourbPremultiplied shadow = canvas_color(draw.shadow_color);
    if (shadow.alpha > 0 && draw.shadow_blur > 0.0) {
        const float radius = std::max(
            1.0f, static_cast<float>(std::min(draw.shadow_blur * layout_scale * 0.35, 2.0)));
        render_text(position + Rml::Vector2f{-radius, 0.0f}, shadow);
        render_text(position + Rml::Vector2f{radius, 0.0f}, shadow);
        render_text(position + Rml::Vector2f{0.0f, -radius}, shadow);
        render_text(position + Rml::Vector2f{0.0f, radius}, shadow);
    }
    render_text(position, canvas_color(draw.color));
    return true;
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
