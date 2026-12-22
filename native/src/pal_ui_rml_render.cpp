#include <bblite/features/has_browser_file.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/ui_inline_svg.hpp>
#include <bblite/features/workers.hpp>
#if BBLITE_WORKERS
#include <bblite/pal_native_workers.hpp>
#endif
#include <bblite/pal_packaged_responses.hpp>
#include "pal_ui_packaged_mirror.hpp"
#include "pal_ui_rml_internal.hpp"
#if BBLITE_UI_INLINE_SVG
#include "pal_ui_svg_coverage.hpp"
#endif
#include <charconv>

namespace bbl {
namespace pal {

/**
 * Runs `job(index)` for each index below `count`, on this thread and on the native workers
 * free meanwhile, and returns once every claimed index ran. A helper no worker started is
 * withdrawn, not awaited behind the workers' queue. The first failure leaves the unclaimed
 * indices unrun and is rethrown here.
 */
template <typename Job> static void run_ui_native_batch(std::size_t count, const Job& job) {
#if BBLITE_WORKERS
    // This thread takes one share of the indices.
    const std::size_t helper_count =
        count < 2 || detail::on_native_worker
            ? std::size_t{0}
            : std::min(count - 1, NativeWorkers::instance().capacity());
    if (helper_count != 0) {
        struct Batch {
            Batch(const Job& work, std::size_t total) : job(work), count(total) {}
            const Job& job;
            const std::size_t count;
            std::atomic<std::size_t> next{0};
            std::mutex mutex;
            std::exception_ptr failure;

            void drain() noexcept {
                for (;;) {
                    const std::size_t index = next.fetch_add(1, std::memory_order_relaxed);
                    if (index >= count)
                        return;
                    try {
                        job(index);
                    } catch (...) {
                        next.store(count, std::memory_order_relaxed);
                        const std::lock_guard lock(mutex);
                        if (!failure)
                            failure = std::current_exception();
                    }
                }
            }
        };
        Batch batch(job, count);
        {
            // Submit lightweight NativeWorkItem helpers directly instead of std::promise-backed
            // NativeWork<void>: withdrawn helpers never synthesize a broken_promise future_error
            // (avoiding both per-helper heap/exception churn and clang-cl's copyFn=0 ThrowInfo
            // double-free on std::future_error).
            class BatchHelper final : public detail::NativeWorkItem {
            public:
                explicit BatchHelper(Batch& target) noexcept : batch_(target) {}
                void release() noexcept override {}
                void finish() noexcept {
                    if (withdraw())
                        return;
                    std::unique_lock lock(mutex_);
                    ended_.wait(lock, [&] { return done_; });
                }

            private:
                void execute() override {
                    batch_.drain();
                    {
                        const std::lock_guard lock(mutex_);
                        done_ = true;
                    }
                    ended_.notify_all();
                }

                Batch& batch_;
                std::mutex mutex_;
                std::condition_variable ended_;
                bool done_ = false;
            };
            struct HelperGuard {
                std::vector<std::shared_ptr<BatchHelper>> helpers;
                ~HelperGuard() {
                    for (const auto& helper : helpers)
                        helper->finish();
                }
            } guard;
            guard.helpers.reserve(helper_count);
            for (std::size_t helper = 0; helper < helper_count; ++helper) {
                auto item = std::make_shared<BatchHelper>(batch);
                guard.helpers.push_back(item);
                NativeWorkers::instance().submit(std::move(item));
            }
            batch.drain();
        }
        if (batch.failure)
            std::rethrow_exception(batch.failure);
        return;
    }
#endif
    for (std::size_t index = 0; index < count; ++index)
        job(index);
}

UiRenderRecorder::~UiRenderRecorder() {
    for (const auto& [key, cached] : retained_canvas_textures) {
        static_cast<void>(key);
        ReleaseTexture(cached.handle);
    }
    for (const auto& [key, cached] : canvas_bitmap_textures) {
        static_cast<void>(key);
        ReleaseTexture(cached.handle);
    }
    gradient_texture_lru.clear();
    cached_gradient_lru_bytes = 0;
    for (const auto& [key, entry] : cached_gradient_textures) {
        static_cast<void>(key);
        if (entry.texture)
            ReleaseTexture(entry.texture);
    }
    cached_gradient_textures.clear();
}

/**
 * Starts a `width` x `height` frame whose page lays out in `page` (`page_canvas`): every
 * position the page records moves by its origin, and the page paints nothing outside it.
 */
void UiRenderRecorder::begin_frame(std::uint32_t width, std::uint32_t height,
                                   const PixelViewport& page) {
    if (has_recorded_frame) {
        // Drop shared_ptr ownership before swapping so retired textures can be pruned immediately.
        frame.textures.clear();
        std::swap(frame, previous_frame);
    }
    last_frame_unchanged = false;
    frame.width = width;
    frame.height = height;
    page_bounds = Rml::Rectanglei::FromPositionSize({page.x, page.y}, {page.width, page.height});
    page_origin =
        page_bounds.Position() == Rml::Vector2i{}
            ? std::nullopt
            : std::optional(Rml::Matrix4f::Translate(static_cast<float>(page_bounds.Left()),
                                                     static_cast<float>(page_bounds.Top()), 0));
    frame.vertices.clear();
    frame.indices.clear();
    frame.textures.clear();
    frame.draws.clear();
    frame.backdrops.clear();
    layers.clear();
    frame.composites.clear();
    frame.operations.clear();
    frame.bounded_layers.clear();
    frame.layer_count = 0;
    clip_mask_state.reset();
    clip_mask_cache.clear();
    clip_mask_enabled = false;
    frame.composite_first_index = 0;
    scissor_enabled = false;
    scissor = frame_bounds();
    transform = page_origin.value_or(Rml::Matrix4f::Identity());
    canvas_occluders.clear();
    occluder_rects.clear();
    occlusion_outside.clear();
}

/** Whether the page viewport leaves part of the frame, a browser's letterbox, unpainted. */
bool UiRenderRecorder::letterboxed() const {
    return page_bounds != Rml::Rectanglei::FromSize(
                              {static_cast<int>(frame.width), static_cast<int>(frame.height)});
}

/** Paints what the window shows outside the page viewport, the letterbox, in `color`. */
void UiRenderRecorder::paint_letterbox(Rml::ColourbPremultiplied color) {
    const auto first_index = static_cast<std::uint32_t>(frame.indices.size());
    const auto band = [&](int left, int top, int right, int bottom) {
        if (right > left && bottom > top)
            append_ui_quad(frame, static_cast<float>(left), static_cast<float>(top),
                           static_cast<float>(right), static_cast<float>(bottom), color.red,
                           color.green, color.blue, color.alpha);
    };
    const int width = static_cast<int>(frame.width), height = static_cast<int>(frame.height);
    band(0, 0, width, page_bounds.Top());
    band(0, page_bounds.Bottom(), width, height);
    band(0, page_bounds.Top(), page_bounds.Left(), page_bounds.Bottom());
    band(page_bounds.Right(), page_bounds.Top(), width, page_bounds.Bottom());
    if (frame.indices.size() == first_index)
        return;
    frame.draws.push_back(
        UiRenderDraw{first_index, static_cast<std::uint32_t>(frame.indices.size()) - first_index, 0,
                     0, 0, frame.width, frame.height, false, 0});
}

namespace {
template <typename T>
bool equal_trivially_copyable_vec(const std::vector<T>& a, const std::vector<T>& b) {
    static_assert(std::is_trivially_copyable_v<T>);
    return a.size() == b.size() &&
           (a.empty() || std::memcmp(a.data(), b.data(), a.size() * sizeof(T)) == 0);
}
} // namespace

void UiRenderRecorder::finish_frame() {
    current_texture_keys.clear();
    current_texture_keys.reserve(frame.textures.size());
    for (const UiRenderTexture& tex : frame.textures) {
        current_texture_keys.push_back({
            tex.id,
            tex.width,
            tex.height,
#if BBLITE_WORKERS
            tex.external_canvas,
#else
            invalid_handle,
#endif
        });
    }
    last_frame_unchanged =
        has_recorded_frame && frame.width == previous_frame.width &&
        frame.height == previous_frame.height && frame.layer_count == previous_frame.layer_count &&
        frame.composite_first_index == previous_frame.composite_first_index &&
        current_texture_keys == previous_texture_keys &&
        equal_trivially_copyable_vec(frame.indices, previous_frame.indices) &&
        equal_trivially_copyable_vec(frame.vertices, previous_frame.vertices) &&
        frame.draws == previous_frame.draws && frame.backdrops == previous_frame.backdrops &&
        frame.composites == previous_frame.composites &&
        frame.operations == previous_frame.operations &&
        frame.bounded_layers == previous_frame.bounded_layers;
    std::swap(previous_texture_keys, current_texture_keys);
    has_recorded_frame = true;
}

/** The engine canvases this frame paints, each occluding until it paints. */
void UiRenderRecorder::occlude_until_painted(std::vector<CanvasOccluder> occluders) {
    canvas_occluders = std::move(occluders);
    refresh_occlusion();
}

void UiRenderRecorder::canvas_painted(UiElementHandle canvas) {
    const auto painted = std::erase_if(canvas_occluders, [&](const CanvasOccluder& occluder) {
        return occluder.canvas == canvas.value;
    });
    if (painted == 0)
        return;
    // Occluders refuse the ancestors that open layers, so the canvas
    // paints into the frame itself.
    if (!layers.empty())
        throw std::runtime_error("An engine canvas painted inside a UI layer is not "
                                 "represented.");
    refresh_occlusion();
}

/**
 * Appends the full-frame composite quad both scene renderers draw to
 * blend their resolved transparent UI layer over the frame. Recorded
 * here, once, so both GPU backends upload the frame's aggregate geometry
 * verbatim instead of copying it to append the quad themselves. No
 * `UiRenderDraw` references these vertices, so consumers that blend the
 * draws straight into their target carry them inert.
 */
void UiRenderRecorder::append_composite_quad() {
    frame.composite_first_index = static_cast<std::uint32_t>(frame.indices.size());
    append_ui_quad(frame, 0, 0, static_cast<float>(frame.width), static_cast<float>(frame.height),
                   255);
}

Rml::CompiledGeometryHandle UiRenderRecorder::CompileGeometry(Rml::Span<const Rml::Vertex> vertices,
                                                              Rml::Span<const int> indices) {
    const UiCpuProfile::Timer timer(cpu, cpu.sample.compile_ms);
    if (cpu.enabled) {
        ++cpu.sample.compiled;
        cpu.sample.compiled_bytes +=
            vertices.size() * sizeof(Rml::Vertex) + indices.size() * sizeof(int);
    }
    auto geometry = std::make_unique<Geometry>();
    geometry->serial = ++next_geometry_serial;
    geometry->vertices.assign(vertices.begin(), vertices.end());
    geometry->indices.assign(indices.begin(), indices.end());
    return reinterpret_cast<Rml::CompiledGeometryHandle>(geometry.release());
}

void UiRenderRecorder::RenderToClipMask(Rml::ClipMaskOperation operation,
                                        Rml::CompiledGeometryHandle handle,
                                        Rml::Vector2f translation) {
    const UiCpuProfile::Timer timer(cpu, cpu.sample.mask_ms);
    if (cpu.enabled)
        ++cpu.sample.masks;
    const auto& geometry = *reinterpret_cast<const Geometry*>(handle);
    ClipMaskCacheKey key;
    key.operation = operation;
    key.geometry_serial = geometry.serial;
    key.input_mask_id =
        (operation == Rml::ClipMaskOperation::Intersect && clip_mask_state)
            ? clip_mask_state->mask_id
            : 0;
    key.tx_bits = std::bit_cast<std::uint32_t>(translation.x);
    key.ty_bits = std::bit_cast<std::uint32_t>(translation.y);
    std::memcpy(key.transform_bits.data(), transform.data(), sizeof(key.transform_bits));
    if (const auto cached = clip_mask_cache.find(key); cached != clip_mask_cache.end()) {
        clip_mask_state = cached->second;
        return;
    }
    std::vector<UiClipTriangle> triangles;
    triangles.reserve(geometry.indices.size() / 3);
    for (std::size_t i = 0; i + 2 < geometry.indices.size(); i += 3) {
        UiClipTriangle triangle{};
        for (std::size_t j = 0; j < 3; ++j) {
            const auto position = geometry.vertices[geometry.indices[i + j]].position + translation;
            auto transformed = transform * Rml::Vector4f{position.x, position.y, 0, 1};
            if (std::abs(transformed.w) > 1e-7f) {
                transformed.x /= transformed.w;
                transformed.y /= transformed.w;
            }
            triangle[j] = {transformed.x, transformed.y};
        }
        triangles.push_back(triangle);
    }
    auto make_state = [&](std::vector<UiClipTriangle> tris,
                          std::optional<UiClipMaskInfo> inherited_info = std::nullopt) {
        auto state = std::make_shared<ClipMaskData>();
        state->mask_id = ++next_mask_id;
        state->triangles = std::move(tris);
        state->bounds = ui_clip_mask_boxes(state->triangles, state->boxes);
        state->info = ui_clip_mask_info(state->triangles, state->bounds);
        if (inherited_info && inherited_info->inner_rects[0].area() > state->info.inner_rects[0].area())
            state->info.inner_rects = inherited_info->inner_rects;
        return state;
    };
    std::shared_ptr<const ClipMaskData> next_state;
    if (operation == Rml::ClipMaskOperation::Set) {
        next_state = make_state(std::move(triangles));
    } else if (operation == Rml::ClipMaskOperation::Intersect) {
        if (!clip_mask_state || clip_mask_state->triangles.empty()) {
            next_state = clip_mask_state ? clip_mask_state : make_state({});
        } else {
            std::vector<UiClipBox> rhs_boxes;
            const UiClipBox rhs_bounds = ui_clip_mask_boxes(triangles, rhs_boxes);
            UiClipMaskInfo rhs_info = ui_clip_mask_info(triangles, rhs_bounds);
            const auto& lhs = *clip_mask_state;
            if (!lhs.bounds.overlaps(rhs_bounds)) {
                next_state = make_state({});
            } else if (rhs_info.is_exact_rect && rhs_bounds.contains(lhs.bounds)) {
                next_state = clip_mask_state;
            } else if (lhs.info.is_exact_rect && lhs.bounds.contains(rhs_bounds)) {
                auto state = std::make_shared<ClipMaskData>();
                state->mask_id = ++next_mask_id;
                state->triangles = std::move(triangles);
                state->boxes = std::move(rhs_boxes);
                state->bounds = rhs_bounds;
                state->info = std::move(rhs_info);
                next_state = std::move(state);
            } else if (lhs.info.is_exact_rect && rhs_info.is_exact_rect) {
                next_state = make_state(ui_clip_rect_triangles(lhs.bounds.intersect(rhs_bounds)));
            } else if (!lhs.info.convex_hull.empty() && !rhs_info.convex_hull.empty()) {
                auto inter_hull = intersect_convex_polygons(
                    lhs.info.convex_hull, rhs_info.convex_hull, clip_scratch);
                if (inter_hull.empty()) {
                    next_state = make_state({});
                } else {
                    auto state = std::make_shared<ClipMaskData>();
                    state->mask_id = ++next_mask_id;
                    triangulate_ui_polygon(state->triangles, inter_hull);
                    state->bounds = ui_clip_mask_boxes(state->triangles, state->boxes);
                    state->info = ui_clip_mask_info_from_hull(std::move(inter_hull), state->bounds);
                    next_state = std::move(state);
                }
            } else {
                const UiClipMaskInfo inter_info = ui_clip_intersect_info(lhs.info, rhs_info);
                next_state = make_state(intersect_ui_masks(lhs.triangles, triangles), inter_info);
            }
        }
    } else if (operation == Rml::ClipMaskOperation::SetInverse) {
        if (auto inv_hull = ui_extract_convex_fan_hull(triangles); !inv_hull.empty()) {
            const UiClipBox inv_bounds = ui_convex_hull_box(inv_hull);
            const UiClipBox frame_box{float(page_bounds.Left()), float(page_bounds.Top()),
                                      float(page_bounds.Right()), float(page_bounds.Bottom())};
            auto state = make_state(
                subtract_convex_polygon_from_rect(frame_box, inv_hull, inv_bounds, clip_scratch));
            state->inverted_hull = std::move(inv_hull);
            state->inverted_hull_bounds = inv_bounds;
            next_state = std::move(state);
        } else {
            next_state = make_state(subtract_ui_masks(ui_frame_mask(), triangles));
        }
    } else {
        throw std::runtime_error("Unknown retained UI mask operation.");
    }
    clip_mask_state = next_state;
    if (clip_mask_cache.size() < 512)
        clip_mask_cache.emplace(key, std::move(next_state));
}

Rml::CompiledFilterHandle UiRenderRecorder::CompileFilter(const Rml::String& name,
                                                          const Rml::Dictionary& parameters) {
    UiFilter filter;
    if (name == "blur" || name == "drop-shadow") {
        filter.kind = name == "blur" ? UiFilterKind::Blur : UiFilterKind::DropShadow;
        filter.sigma = Rml::Get(parameters, "sigma", 0.0f);
        const auto offset = Rml::Get(parameters, "offset", Rml::Vector2f{});
        filter.offset_x = offset.x;
        filter.offset_y = offset.y;
        const auto color = Rml::Get(parameters, "color", Rml::Colourb{}).ToPremultiplied();
        filter.color = {color.red / 255.0f, color.green / 255.0f, color.blue / 255.0f,
                        color.alpha / 255.0f};
        if (!std::isfinite(filter.sigma) || filter.sigma < 0 || !std::isfinite(offset.x) ||
            !std::isfinite(offset.y))
            throw std::runtime_error("Invalid retained UI spatial filter.");
    } else
        filter = color_ui_filter(name, Rml::Get(parameters, "value", 1.0f));
    return reinterpret_cast<Rml::CompiledFilterHandle>(new UiFilter(filter));
}

void UiRenderRecorder::ReleaseFilter(Rml::CompiledFilterHandle handle) {
    delete reinterpret_cast<UiFilter*>(handle);
}

Rml::LayerHandle UiRenderRecorder::PushLayer() {
    const auto id = frame.layer_count + 1;
    layers.push_back({id, {}, UiFrameCheckpoint(frame)});
    frame.layer_count = std::max(frame.layer_count, id);
    frame.operations.push_back(
        {UiRenderOperation::Kind::ResetLayer, static_cast<std::uint32_t>(frame.draws.size()), id});
    return static_cast<Rml::LayerHandle>(id);
}

void UiRenderRecorder::PopLayer() {
    if (layers.empty())
        throw std::runtime_error("Unbalanced retained UI layer stack.");
    if (layers.back().backdrop)
        throw std::runtime_error("Unfinished retained UI backdrop.");
    layers.pop_back();
}

static UiBlendMode ui_blend_mode(Rml::BlendMode blend) {
    switch (blend) {
    case Rml::BlendMode::Blend:
        return UiBlendMode::Normal;
    case Rml::BlendMode::Multiply:
        return UiBlendMode::Multiply;
    case Rml::BlendMode::Difference:
        return UiBlendMode::Difference;
    default:
        throw std::runtime_error("Unsupported retained UI layer composition.");
    }
}

void UiRenderRecorder::CompositeLayers(Rml::LayerHandle source, Rml::LayerHandle destination,
                                       Rml::BlendMode blend,
                                       Rml::Span<const Rml::CompiledFilterHandle> handles) {
    const auto mode = ui_blend_mode(blend);
    const bool normal = mode == UiBlendMode::Normal;
    if (source == destination || source > frame.layer_count || destination > frame.layer_count)
        throw std::runtime_error("Unsupported retained UI layer composition.");
    std::vector<UiFilter> filters;
    // Layer pixels are already in device space. A retained filter can be
    // painted under different ancestor transforms, so scale only this draw.
    const float reduction = Rml::ElementUtilities::GetPaintReduction(transform);
    for (const auto handle : handles) {
        auto& filter = filters.emplace_back(*reinterpret_cast<const UiFilter*>(handle));
        if (filter.kind != UiFilterKind::Color) {
            filter.sigma *= reduction;
            filter.offset_x *= reduction;
            filter.offset_y *= reduction;
        }
    }
    // Retain the established one-layer backdrop blur path byte-for-byte.
    // A filtered element or a nested backdrop uses the general compositor.
    if (normal && layers.size() == 1 && source == 0 && destination == layers.back().id &&
        layers.back().checkpoint.draws == frame.draws.size() && !filters.empty() &&
        std::all_of(filters.begin(), filters.end(),
                    [](const auto& filter) { return filter.kind == UiFilterKind::Blur; })) {
        float sigma = 0;
        for (const auto& filter : filters)
            sigma = std::hypot(sigma, filter.sigma);
        layers.back().backdrop = BackdropLayer{active_scissor(), sigma};
        return;
    }
    const auto viewport = frame_bounds();
    auto output = active_scissor().Intersect(viewport);
    auto mask = ui_rect_mask(float(output.Left()), float(output.Top()), float(output.Right()),
                             float(output.Bottom()));
    if (clip_mask_enabled) {
        if (!clip_mask_state || clip_mask_state->triangles.empty()) {
            mask.clear();
        } else if (!mask.empty()) {
            const UiClipBox mask_bounds{float(output.Left()), float(output.Top()),
                                        float(output.Right()), float(output.Bottom())};
            if (!clip_mask_state->info.contains(mask_bounds)) {
                if (!clip_mask_state->info.convex_hull.empty()) {
                    const std::array<UiClipPoint, 4> rect_poly{
                        {{mask_bounds.min_x, mask_bounds.min_y},
                         {mask_bounds.max_x, mask_bounds.min_y},
                         {mask_bounds.max_x, mask_bounds.max_y},
                         {mask_bounds.min_x, mask_bounds.max_y}}};
                    const auto clipped = intersect_convex_polygons(
                        rect_poly, clip_mask_state->info.convex_hull, clip_scratch);
                    mask.clear();
                    triangulate_ui_polygon(mask, clipped);
                } else if (!clip_mask_state->inverted_hull.empty()) {
                    mask = subtract_convex_polygon_from_rect(
                        mask_bounds, clip_mask_state->inverted_hull,
                        clip_mask_state->inverted_hull_bounds, clip_scratch);
                } else {
                    mask = intersect_ui_masks(mask, clip_mask_state->triangles);
                }
            }
        }
    }
    // A layer keeps its filter spread; its composite clips what lies beneath a canvas.
    const bool canvas_clipped =
        destination == 0 && occluded(float(output.Left()), float(output.Top()),
                                     float(output.Right()), float(output.Bottom()));
    if (canvas_clipped)
        mask = intersect_ui_masks(mask, occlusion_outside);
    // A pure alpha group with only geometry can avoid a layer unless its painted
    // triangles overlap. Nested effects and backdrop reads keep their ordered layers.
    // Never discard a deferred root backdrop just because it has no source draws.
    if (!layers.empty() && !layers.back().backdrop && source == layers.back().id &&
        destination == (layers.size() > 1 ? layers[layers.size() - 2].id : 0)) {
        const auto& start = layers.back().checkpoint;
        const auto alpha = ui_group_alpha(filters);
        const bool direct_draws = frame.operations.size() == start.operations + 1;
        const bool reads_group =
            std::any_of(frame.composites.begin() + static_cast<std::ptrdiff_t>(start.composites),
                        frame.composites.end(), [&](const UiLayerComposite& composite) {
                            return composite.reads_layer(static_cast<std::uint32_t>(source));
                        });
        if ((alpha || filters.empty()) && !reads_group) {
            // Clip non-spatial groups on their multisampled draws. Clipping again
            // on the resolved quad would discard fractional edge coverage.
            const bool clip_draws = direct_draws && (clip_mask_enabled || canvas_clipped);
            if (clip_draws)
                clip_ui_group(frame, start.draws, start.vertices, start.indices, mask);
            UiReachedRect reached;
            for (std::size_t i = start.draws; i < frame.draws.size(); ++i)
                if (frame.draws[i].layer == source)
                    if (const auto clip =
                            clamped_ui_scissor(frame.draws[i], frame.width, frame.height))
                        reached.add(frame, frame.draws[i], *clip);
            for (std::size_t i = start.composites; i < frame.composites.size(); ++i) {
                const auto& composite = frame.composites[i];
                if (composite.destination != source)
                    continue;
                const UiRenderDraw draw{composite.first_index, composite.index_count, 0, 0, 0,
                                        frame.width,           frame.height};
                if (const auto clip = clamped_ui_scissor(draw, frame.width, frame.height))
                    reached.add(frame, draw, *clip);
            }
            const auto bounds = reached.rect();
            if (direct_draws && !bounds) {
                // No draw survived the group clip. Drop its texture references
                // and geometry too, just as when extracting a layer snapshot.
                start.restore(frame);
                return;
            }
            const bool contained = bounds && bounds->left >= output.Left() &&
                                   bounds->top >= output.Top() &&
                                   bounds->left + bounds->width <= output.Right() &&
                                   bounds->top + bounds->height <= output.Bottom();
            if (alpha && normal && contained && direct_draws &&
                !ui_paint_overlaps(frame, start.draws)) {
                for (std::size_t i = start.vertices; i < frame.vertices.size(); ++i) {
                    auto& vertex = frame.vertices[i];
                    for (auto* channel : {&vertex.red, &vertex.green, &vertex.blue, &vertex.alpha})
                        *channel = static_cast<std::uint8_t>(std::lround(*channel * *alpha));
                }
                for (std::size_t i = start.draws; i < frame.draws.size(); ++i)
                    frame.draws[i].layer = static_cast<std::uint32_t>(destination);
                frame.operations.resize(start.operations);
                return;
            }
            if (bounds) {
                output = output.Intersect(Rml::Rectanglei::FromPositionSize(
                    {bounds->left, bounds->top}, {bounds->width, bounds->height}));
                auto rect = ui_rect_mask(float(output.Left()), float(output.Top()),
                                         float(output.Right()), float(output.Bottom()));
                mask = clip_draws ? std::move(rect) : intersect_ui_masks(mask, rect);
                if (output.Width() > 0 && output.Height() > 0)
                    frame.bounded_layers.push_back(
                        {static_cast<std::uint32_t>(source),
                         {output.Left(), output.Top(), output.Width(), output.Height()}});
            }
        }
    }
    const auto before_draw = static_cast<std::uint32_t>(frame.draws.size());
    if (normal && layers.size() == 1 && layers.back().backdrop && source == layers.back().id &&
        destination == 0 && filters.empty()) {
        const auto layer = *layers.back().backdrop;
        layers.back().backdrop.reset();
        if (layer.sigma < .1f)
            return;
        const auto region = layer.region.Intersect(viewport);
        if (region.Width() <= 0 || region.Height() <= 0 || output.Width() <= 0 ||
            output.Height() <= 0)
            return;
        UiBackdrop backdrop{};
        backdrop.left = region.Left();
        backdrop.top = region.Top();
        backdrop.width = static_cast<std::uint32_t>(region.Width());
        backdrop.height = static_cast<std::uint32_t>(region.Height());
        const auto index = frame.backdrops.size();
        if (blur_kernels.size() <= index)
            blur_kernels.resize(index + 1);
        auto& kernel = blur_kernels[index];
        if (kernel.sigma != layer.sigma)
            kernel = make_ui_blur_kernel(layer.sigma);
        backdrop.blur_radius = kernel.radius;
        for (std::size_t i = 0; i < kernel.taps.size() && i < backdrop.blur_weights.size(); ++i)
            backdrop.blur_weights[i] = static_cast<float>(kernel.taps[i]) / 255.0f;
        append_ui_backdrop_geometry(frame, backdrop, kernel, mask);
        frame.operations.push_back(
            {UiRenderOperation::Kind::Backdrop, before_draw, static_cast<std::uint32_t>(index)});
        frame.backdrops.push_back(backdrop);
        return;
    }
    if (output.Width() <= 0 || output.Height() <= 0)
        return;
    UiLayerComposite composite{};
    composite.source = static_cast<std::uint32_t>(source);
    composite.destination = static_cast<std::uint32_t>(destination);
    composite.left = output.Left();
    composite.top = output.Top();
    composite.width = static_cast<std::uint32_t>(output.Width());
    composite.height = static_cast<std::uint32_t>(output.Height());
    composite.filters = std::move(filters);
    composite.blend = mode;
    composite.first_index = static_cast<std::uint32_t>(frame.indices.size());
    for (const auto& triangle : mask)
        for (const auto& point : triangle) {
            frame.indices.push_back(static_cast<std::uint32_t>(frame.vertices.size()));
            frame.vertices.push_back({point[0], point[1], 255, 255, 255, 255,
                                      (point[0] - composite.left) / composite.width,
                                      (point[1] - composite.top) / composite.height});
        }
    composite.index_count =
        static_cast<std::uint32_t>(frame.indices.size()) - composite.first_index;
    frame.operations.push_back({UiRenderOperation::Kind::Composite, before_draw,
                                static_cast<std::uint32_t>(frame.composites.size())});
    frame.composites.push_back(std::move(composite));
}

const UiRenderTexture& UiRenderRecorder::Texture::for_quad(const Geometry& geometry,
                                                           Rml::Vector2f painted_size,
                                                           std::uint64_t& next_id) {
    // Only whole raster images before clipping. Never filter a
    // sprite sub-rectangle, nine-slice, glyph atlas or generated canvas texture here.
    const auto& vertices = geometry.vertices;
    if (!raster_image || vertices.size() != 4 || vertices[0].tex_coord != Rml::Vector2f(0, 0) ||
        vertices[2].tex_coord != Rml::Vector2f(1, 1))
        return *this;
    const auto size =
        transform_layer ? painted_size : (vertices[2].position - vertices[0].position).Round();
    if (!(size.x >= 1 && size.y >= 1 && size.x <= width && size.y <= height &&
          (size.x < width || size.y < height)))
        return *this;
    auto w = static_cast<std::uint32_t>(size.x), h = static_cast<std::uint32_t>(size.y);
    int reductions = 0;
    if (transform_layer) {
        // The layer keeps a power-of-two reduction across animated scales.
        // Leave the final fractional sampling to the transformed quad.
        w = width;
        h = height;
        while (w % 2 == 0 && h % 2 == 0 && w >= 2 * size.x && h >= 2 * size.y) {
            w /= 2;
            h /= 2;
            ++reductions;
        }
        if (!reductions)
            return *this;
    } else if (nearest &&
               // At even integer steps sample the preceding texel on an exact tie.
               (size != painted_size || width % w || height % h ||
                ((width / w) % 2 && (height / h) % 2)))
        return *this;
    for (const auto& entry : filtered_sizes)
        if (entry.width == w && entry.height == h)
            return entry;

    const image_sampling::Level source{static_cast<int>(width), static_cast<int>(height), *rgba};
    std::vector<std::uint8_t> pixels;
    if (transform_layer && !nearest) {
        source.mip(reductions, pixels);
    } else {
        const auto sample = nearest ? image_sampling::sample_nearest : resample_rgba;
        pixels = sample(source, static_cast<int>(w), static_cast<int>(h));
    }
    // Bound variants for animated sizes; the frame retains its own references.
    if (filtered_sizes.size() == 4)
        filtered_sizes.erase(filtered_sizes.begin());
    return filtered_sizes.emplace_back(
        next_id++, w, h, std::make_shared<const std::vector<std::uint8_t>>(std::move(pixels)));
}

static bool axis_aligned_ui_transform(const Rml::Matrix4f& transform) {
    return transform[0][1] == 0 && transform[1][0] == 0 && transform.GetRow(3)[0] == 0 &&
           transform.GetRow(3)[1] == 0 && transform[3][3] == 1;
}

#if BBLITE_UI_INLINE_SVG
static float svg_layer_scale(const Rml::Matrix4f& transform) {
    const float scale = transform[0][0];
    if (scale > 0 && scale == transform[1][1] && axis_aligned_ui_transform(transform))
        return scale;
    return 1;
}
#endif

void UiRenderRecorder::RenderGeometry(Rml::CompiledGeometryHandle handle, Rml::Vector2f translation,
                                      Rml::TextureHandle texture_handle) {
    if (!handle)
        return;
    const Geometry& geometry = *reinterpret_cast<const Geometry*>(handle);
    if (geometry.vertices.empty() || geometry.indices.empty())
        return;
#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
    if (texture_handle) {
        Texture& texture = *reinterpret_cast<Texture*>(texture_handle);
        if (texture.decode) {
            const UiCpuProfile::Timer decode_timer(cpu, cpu.sample.texture_ms);
            texture.realize();
        }
        if (texture.undecodable)
            return;
    }
#endif
    const UiCpuProfile::Timer timer(cpu, cpu.sample.draw_ms);
    if (cpu.enabled) {
        ++cpu.sample.draws;
        cpu.sample.triangles += geometry.indices.size() / 3;
    }

    const std::uint32_t base_vertex = static_cast<std::uint32_t>(frame.vertices.size());
    const std::uint32_t first_index = static_cast<std::uint32_t>(frame.indices.size());
    frame.vertices.reserve(frame.vertices.size() + geometry.vertices.size());
    frame.indices.reserve(frame.indices.size() + geometry.indices.size());

    float min_x = std::numeric_limits<float>::infinity(), min_y = min_x;
    float max_x = -min_x, max_y = -min_x;
    for (const Rml::Vertex& source : geometry.vertices) {
        Rml::Vector4f position{source.position.x + translation.x, source.position.y + translation.y,
                               0.0f, 1.0f};
        position = transform * position;
        if (std::abs(position.w) > 1e-7f) {
            position.x /= position.w;
            position.y /= position.w;
        }
        min_x = std::min(min_x, position.x);
        max_x = std::max(max_x, position.x);
        min_y = std::min(min_y, position.y);
        max_y = std::max(max_y, position.y);
        frame.vertices.push_back(UiRenderVertex{
            position.x, position.y, source.colour.red, source.colour.green, source.colour.blue,
            source.colour.alpha, source.tex_coord.x, source.tex_coord.y});
    }
#if BBLITE_UI_INLINE_SVG
    bool sample_layer = false;
    if (svg_layer == SvgLayer::Enlarged && texture_handle && geometry.vertices.size() == 4) {
        // The coverage of the edge pixels is already in the device-scale bitmap.
        // Leave the UVs alone and cover each texel once, including under MSAA.
        const auto& image = *reinterpret_cast<const Texture*>(texture_handle);
        min_x = std::floor(min_x);
        min_y = std::floor(min_y);
        max_x = min_x + image.width;
        max_y = min_y + image.height;
        for (auto& vertex : std::span(frame.vertices).subspan(base_vertex)) {
            vertex.x = vertex.u == 0 ? min_x : max_x;
            vertex.y = vertex.v == 0 ? min_y : max_y;
        }
    } else if (svg_layer == SvgLayer::Sampled && texture_handle && geometry.vertices.size() == 4 &&
               svg_layer_scale(transform) < 1) {
        // A reduced layer sees transparent texels past the SVG. Cover whole
        // device pixels so MSAA doesn't apply another edge mask. Map the
        // original quad into the padded texture before clipping interpolates UVs.
        const auto& image = *reinterpret_cast<const Texture*>(texture_handle);
        const float dx = max_x - min_x, dy = max_y - min_y;
        if (dx > 0 && dy > 0 && image.width <= maximum_native_extent - 2 &&
            image.height <= maximum_native_extent - 2) {
            sample_layer = true;
            for (auto& vertex : std::span(frame.vertices).subspan(base_vertex)) {
                vertex.x = vertex.u == 0 ? std::floor(vertex.x) : std::ceil(vertex.x);
                vertex.y = vertex.v == 0 ? std::floor(vertex.y) : std::ceil(vertex.y);
                vertex.u = (1 + (vertex.x - min_x) * image.width / dx) / (image.width + 2);
                vertex.v = (1 + (vertex.y - min_y) * image.height / dy) / (image.height + 2);
            }
            min_x = std::floor(min_x);
            min_y = std::floor(min_y);
            max_x = std::ceil(max_x);
            max_y = std::ceil(max_y);
        }
    }
#endif
    for (const int index : geometry.indices) {
        if (index < 0)
            continue;
        frame.indices.push_back(base_vertex + static_cast<std::uint32_t>(index));
    }

    if (clip_mask_enabled) {
        const double started = cpu.now();
        const UiClipBox draw_box{min_x, min_y, max_x, max_y};
        static const std::vector<UiClipTriangle> empty_triangles;
        static const std::vector<UiClipBox> empty_boxes;
        static const UiClipBox empty_bounds;
        if (clip_mask_state) {
            clip_ui_geometry_indexed(frame, base_vertex, first_index, clip_mask_state->triangles,
                                     clip_mask_state->boxes, clip_mask_state->bounds, draw_box,
                                     clip_vertices_scratch, clip_pieces_scratch,
                                     clip_candidates_scratch, clip_scratch, &clip_mask_state->info);
        } else {
            clip_ui_geometry_indexed(frame, base_vertex, first_index, empty_triangles, empty_boxes,
                                     empty_bounds, draw_box, clip_vertices_scratch,
                                     clip_pieces_scratch, clip_candidates_scratch, clip_scratch);
        }
        if (cpu.enabled) {
            ++cpu.sample.clips;
            cpu.sample.clip_pairs += static_cast<std::uint64_t>(geometry.indices.size() / 3) *
                                     clip_candidates_scratch.size();
            cpu.sample.clipping += cpu.now() - started;
        }
    }
    // Geometry painted into the frame before an engine canvas lies
    // beneath the canvas's opaque content. Inside a layer it keeps its
    // filter spread until its composite is clipped.
    if (layers.empty() && occluded(min_x, min_y, max_x, max_y)) {
        const double started = cpu.now();
        occlude_ui_geometry(frame, first_index, occluder_rects, occlusion_outside);
        if (cpu.enabled)
            cpu.sample.clipping += cpu.now() - started;
    }

    // Both GPU backends upload every texture retained in the frame. Do
    // not sample or retain an image when clipping removed every triangle.
    if (frame.indices.size() == first_index) {
        frame.vertices.resize(base_vertex);
        return;
    }
    std::uint64_t texture_id = 0;
    bool draw_nearest = nearest_sampling;
    if (texture_handle) {
        Texture& texture = *reinterpret_cast<Texture*>(texture_handle);
        if (texture.nearest)
            draw_nearest = true;
        const bool fractional = min_x != std::round(min_x) || min_y != std::round(min_y);
        // A rotated or skewed image without its own layer is sampled directly.
        // Resizing it in local space first would filter the same texels twice.
        const bool direct = draw_nearest
                                ? !texture.nearest || (fractional && !texture.transform_layer)
                                : !texture.transform_layer && !axis_aligned_ui_transform(transform);
        const UiRenderTexture& sampled =
#if BBLITE_UI_INLINE_SVG
            sample_layer ? texture.svg_layer(next_texture_id) :
#endif
            direct ? texture
                   : texture.for_quad(geometry, {max_x - min_x, max_y - min_y}, next_texture_id);
        texture_id = sampled.id;
        if (std::none_of(
                frame.textures.begin(), frame.textures.end(),
                [texture_id](const UiRenderTexture& entry) { return entry.id == texture_id; }))
            frame.textures.push_back(sampled);
    }

    const Rml::Rectanglei region = active_scissor();
    frame.draws.push_back(UiRenderDraw{
        first_index, static_cast<std::uint32_t>(frame.indices.size()) - first_index, texture_id,
        region.Left(), region.Top(), static_cast<std::uint32_t>(std::max(0, region.Width())),
        static_cast<std::uint32_t>(std::max(0, region.Height())), draw_nearest,
        layers.empty() ? 0 : layers.back().id});
}

void UiRenderRecorder::RenderGeometryWithSampling(Rml::CompiledGeometryHandle handle,
                                                  Rml::Vector2f translation,
                                                  Rml::TextureHandle texture_handle, bool nearest) {
    const bool previous = nearest_sampling;
    nearest_sampling = nearest;
    RenderGeometry(handle, translation, texture_handle);
    nearest_sampling = previous;
}

Rml::TextureHandle UiRenderRecorder::canvas_bitmap_texture(
    const std::shared_ptr<const UiElementRecord::CanvasBitmap>& bitmap) {
    if (bitmap->width <= 0 || bitmap->height <= 0)
        return {};
    if (const auto found = canvas_bitmap_textures.find(bitmap.get());
        found != canvas_bitmap_textures.end() && found->second.bitmap.lock() == bitmap)
        return found->second.handle;
    std::erase_if(canvas_bitmap_textures, [this](const auto& entry) {
        if (!entry.second.bitmap.expired())
            return false;
        ReleaseTexture(entry.second.handle);
        return true;
    });
    const Rml::TextureHandle texture =
        GenerateTexture(bitmap->pixels, Rml::Vector2i{bitmap->width, bitmap->height});
    if (texture)
        canvas_bitmap_textures.insert_or_assign(bitmap.get(), CanvasBitmapTexture{bitmap, texture});
    return texture;
}

Rml::TextureHandle
UiRenderRecorder::retained_canvas_texture(UiElementHandle handle,
                                          const UiElementRecord::CanvasState& canvas) {
    const std::uint32_t width = static_cast<std::uint32_t>(std::max(0.0, std::floor(canvas.width)));
    const std::uint32_t height =
        static_cast<std::uint32_t>(std::max(0.0, std::floor(canvas.height)));
    if (width == 0 || height == 0 ||
        canvas.pixels.size() != static_cast<std::size_t>(width) * height * 4) {
        return {};
    }
    auto found = retained_canvas_textures.find(handle.value);
    if (found != retained_canvas_textures.end() &&
        found->second.revision == canvas.pixel_revision && found->second.width == width &&
        found->second.height == height) {
        return found->second.handle;
    }
    if (found != retained_canvas_textures.end()) {
        ReleaseTexture(found->second.handle);
        retained_canvas_textures.erase(found);
    }
    const Rml::TextureHandle texture = GenerateTexture(
        canvas.pixels, Rml::Vector2i{static_cast<int>(width), static_cast<int>(height)});
    if (texture) {
        retained_canvas_textures.emplace(
            handle.value, RetainedCanvasTexture{texture, canvas.pixel_revision, width, height});
    }
    return texture;
}

void UiRenderRecorder::ReleaseGeometry(Rml::CompiledGeometryHandle handle) {
    const UiCpuProfile::Timer timer(cpu, cpu.sample.release_geometry_ms);
    if (cpu.enabled)
        ++cpu.sample.released_geometry;
    delete reinterpret_cast<Geometry*>(handle);
}

#if BBLITE_WORKERS || BBLITE_HAS_IMAGE_DECODER || BBLITE_UI_INLINE_SVG
struct ParsedUiTextureKey {
    bool transform_layer = false;
    bool nearest_texture = false;
    std::string_view key;
    std::optional<std::array<int, 4>> mask_tint;
    Rml::String resolved_source;
    bool invalid_mask = false;
};

static ParsedUiTextureKey parse_ui_texture_key(std::string_view source) {
    ParsedUiTextureKey out;
    std::string_view key = source;
    constexpr std::string_view layer_prefix = ui_layer_prefix;
    out.transform_layer = key.starts_with(layer_prefix);
    if (out.transform_layer)
        key.remove_prefix(layer_prefix.size());
    constexpr std::string_view nearest_prefix = ui_nearest_prefix;
    const auto nearest_pos = key.find(nearest_prefix);
    out.nearest_texture = nearest_pos != std::string_view::npos;
    if (out.nearest_texture)
        key.remove_prefix(nearest_pos + nearest_prefix.size());
    out.key = key;
    out.resolved_source = Rml::String(key);
    constexpr std::string_view mask_prefix = "bbl-mask://";
    if (const std::size_t mask_pos = out.resolved_source.find(mask_prefix);
        mask_pos != Rml::String::npos) {
        out.resolved_source = out.resolved_source.substr(mask_pos);
        const std::size_t slash = out.resolved_source.find('/', mask_prefix.size());
        if (slash == Rml::String::npos) {
            out.invalid_mask = true;
            return out;
        }
        const std::string rgba_text =
            out.resolved_source.substr(mask_prefix.size(), slash - mask_prefix.size());
        std::array<int, 4> parsed{255, 255, 255, 255};
        std::size_t pos = 0;
        for (int channel = 0; channel < 4; ++channel) {
            const std::size_t comma = rgba_text.find(',', pos);
            const std::string_view part =
                comma == std::string::npos ? std::string_view(rgba_text).substr(pos)
                                           : std::string_view(rgba_text).substr(pos, comma - pos);
            int val = 255;
            if (!part.empty()) {
                auto [ptr, ec] = std::from_chars(part.data(), part.data() + part.size(), val);
                if (ec == std::errc{} && ptr == part.data() + part.size())
                    parsed[static_cast<std::size_t>(channel)] = std::clamp(val, 0, 255);
            }
            if (comma == std::string::npos)
                break;
            pos = comma + 1;
        }
        out.mask_tint = parsed;
        out.resolved_source = out.resolved_source.substr(slash + 1);
    }
    return out;
}
#endif

#if BBLITE_HAS_IMAGE_DECODER || BBLITE_UI_INLINE_SVG
// Only the source coverage contributes to an alpha mask. Both decoders supply RGBA here.
static void tint_mask(std::span<Rml::byte> pixels, const std::array<int, 4>& tint) {
    for (std::size_t offset = 0; offset < pixels.size(); offset += 4) {
        const int alpha = (static_cast<int>(pixels[offset + 3]) * tint[3]) / 255;
        for (std::size_t channel = 0; channel < 3; ++channel)
            pixels[offset + channel] = static_cast<Rml::byte>(tint[channel] * alpha / 255);
        pixels[offset + 3] = static_cast<Rml::byte>(alpha);
    }
}

static bool read_ui_texture_encoded(const Rml::String& resolved_source, const Rml::String& source,
                                    std::vector<Rml::byte>& encoded, Rml::String& extension) {
    encoded.clear();
    extension.clear();
    const std::string_view source_view(resolved_source);
    std::size_t data_pos = std::string_view::npos;
    if (ascii_istarts_with(source_view, "data:")) {
        data_pos = 0;
    } else {
        for (std::size_t i = 0; i + 5 <= source_view.size(); ++i) {
            if ((source_view[i] == 'd' || source_view[i] == 'D') &&
                ascii_istarts_with(source_view.substr(i), "data:")) {
                data_pos = i;
                break;
            }
        }
    }
    if (data_pos != std::string_view::npos) {
        const std::size_t comma = source_view.find(',', data_pos + 5);
        if (comma == std::string_view::npos)
            return false;
        const std::string meta =
            js::string_lower(std::string(source_view.substr(data_pos + 5, comma - (data_pos + 5))));
        if (!meta.ends_with(";base64"))
            return false;
        const std::string_view mime(meta.data(), meta.size() - 7);
        if (mime == "image/png")
            extension = "png";
        else if (mime == "image/jpeg" || mime == "image/jpg")
            extension = "jpg";
        else if (mime == "image/webp")
            extension = "webp";
        else if (mime == "image/gif")
            extension = "gif";
        else if (mime == "image/svg+xml")
            extension = "svg";
        else
            return false;
        try {
            encoded = js::base64_to_bytes(source_view.substr(comma + 1));
        } catch (const js::NamedError&) {
            return false;
        }
        return !encoded.empty();
    }
    Rml::FileInterface* files = Rml::GetFileInterface();
    const std::string path = packaged_url_path(resolved_source);
    Rml::FileHandle file{};
    if (auto packaged = pal::resolve_ui_packaged_path(resolved_source, path)) {
        file = files->Open(*packaged);
    }
    if (!file) {
        file = files->Open(path);
    }
    if (!file && !path.empty() && path.front() != '/' && path.front() != '\\' &&
        path.find("..") == Rml::String::npos && path.find(":") == Rml::String::npos) {
        file = files->Open(asset_path(path));
    }
    if (!file) {
        if (::bbl::pal::runtime_trace_enabled()) {
            std::cerr << "[ui-tex-miss] source=" << source << " resolved=" << resolved_source
                      << " path=" << path << "\n";
        }
        return false;
    }
    files->Seek(file, 0, SEEK_END);
    const std::size_t size = files->Tell(file);
    files->Seek(file, 0, SEEK_SET);
    encoded.resize(size);
    files->Read(encoded.data(), size, file);
    files->Close(file);

    const std::size_t extension_offset = resolved_source.rfind('.');
    extension = extension_offset == Rml::String::npos
                    ? Rml::String{}
                    : resolved_source.substr(extension_offset + 1);
    return true;
}
#endif

#if BBLITE_HAS_IMAGE_DECODER
static bool decode_ui_raster_pixels(std::span<const Rml::byte> encoded,
                                    const Rml::String& extension,
                                    const std::optional<std::array<int, 4>>& mask_tint,
                                    Rml::Vector2i& dimensions, std::vector<std::uint8_t>& pixels) {
    pixels.clear();
    bool decoded_ok = false;
    try {
        DecodedImage decoded = decode_image(encoded);
        if (decoded.width > 0 && decoded.height > 0 && !decoded.rgba.empty()) {
            dimensions = {decoded.width, decoded.height};
            pixels = std::move(decoded.rgba);
            decoded_ok = true;
        }
    } catch (const std::exception&) {
        decoded_ok = false;
    }
    if (!decoded_ok) {
        SDL_Surface* surface = nullptr;
        {
            std::lock_guard lock(image_decoder_mutex());
            surface = IMG_LoadTyped_IO(
                SDL_IOFromConstMem(encoded.data(), static_cast<int>(encoded.size())), true,
                extension.c_str());
        }
        if (!surface)
            return false;
        if (surface->format != SDL_PIXELFORMAT_RGBA32) {
            SDL_Surface* converted = SDL_ConvertSurface(surface, SDL_PIXELFORMAT_RGBA32);
            SDL_DestroySurface(surface);
            surface = converted;
            if (!surface)
                return false;
        }
        dimensions = {surface->w, surface->h};
        pixels.resize(static_cast<std::size_t>(surface->w) * surface->h * 4);
        const auto* source_pixels = static_cast<const Rml::byte*>(surface->pixels);
        for (int y = 0; y < surface->h; ++y) {
            std::memcpy(pixels.data() + static_cast<std::size_t>(y) * surface->w * 4,
                        source_pixels + static_cast<std::size_t>(y) * surface->pitch,
                        static_cast<std::size_t>(surface->w) * 4);
        }
        SDL_DestroySurface(surface);
    }

    // Decoded raster pixels carry straight alpha. RmlUi vertices and every backend
    // consumer use premultiplied-alpha composition.
    if (mask_tint) {
        tint_mask(pixels, *mask_tint);
    } else {
        for (std::size_t offset = 0; offset + 3 < pixels.size(); offset += 4) {
            const int alpha = pixels[offset + 3];
            if (alpha == 255)
                continue;
            if (alpha == 0) {
                pixels[offset] = 0;
                pixels[offset + 1] = 0;
                pixels[offset + 2] = 0;
                continue;
            }
            pixels[offset] = static_cast<Rml::byte>(pixels[offset] * alpha / 255);
            pixels[offset + 1] = static_cast<Rml::byte>(pixels[offset + 1] * alpha / 255);
            pixels[offset + 2] = static_cast<Rml::byte>(pixels[offset + 2] * alpha / 255);
        }
    }
    return true;
}
#endif

#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
/**
 * A raster UI image's decode on the native workers, shared by their queue and the image's
 * texture. `LoadTexture` starts it for a file whose header declares its size
 * (`try_parse_image_dimensions`), so the document lays out from that size without waiting
 * for the pixels; the texture's first draw takes them (`Texture::realize`).
 */
class UiTextureDecode final : public detail::NativeWorkItem {
public:
    UiTextureDecode(std::vector<Rml::byte> encoded, Rml::String extension,
                    std::optional<std::array<int, 4>> mask_tint)
        : encoded_(std::move(encoded)), extension_(std::move(extension)), mask_tint_(mask_tint) {}

    /** A withdrawn decode keeps its file: its owner decodes it (`take`). */
    void release() noexcept override {}

    /**
     * On the owner, once: whether the file decoded, with its premultiplied pixels and their
     * size. A decode no worker started runs here rather than wait behind the workers' queue;
     * a started one is awaited.
     */
    bool take(Rml::Vector2i& dimensions, std::vector<std::uint8_t>& pixels) {
        if (withdraw())
            decode();
        else
            wait();
        if (failure_)
            std::rethrow_exception(failure_);
        dimensions = dimensions_;
        pixels = std::move(pixels_);
        return decoded_;
    }

    /** On the owner, once, in place of `take`: ends the decode without its pixels. */
    void abandon() {
        if (!withdraw())
            wait();
    }

private:
    void execute() override {
        decode();
        {
            const std::lock_guard lock(mutex_);
            done_ = true;
        }
        ended_.notify_all();
    }

    /** On the one thread the decode's phase gave it to: a worker, or the owner that withdrew it. */
    void decode() noexcept {
        try {
            decoded_ =
                decode_ui_raster_pixels(encoded_, extension_, mask_tint_, dimensions_, pixels_);
        } catch (...) {
            failure_ = std::current_exception();
        }
        std::vector<Rml::byte>().swap(encoded_);
    }

    /** Blocks until the worker that started the decode ends it. */
    void wait() {
        std::unique_lock lock(mutex_);
        ended_.wait(lock, [&] { return done_; });
    }

    std::vector<Rml::byte> encoded_;
    const Rml::String extension_;
    const std::optional<std::array<int, 4>> mask_tint_;
    std::mutex mutex_;
    std::condition_variable ended_;
    Rml::Vector2i dimensions_{};
    std::vector<std::uint8_t> pixels_;
    std::exception_ptr failure_;
    bool decoded_ = false;
    bool done_ = false;
};

UiRenderRecorder::Texture::~Texture() {
    if (decode)
        run_teardown("UI texture decode", [&] { decode->abandon(); });
}

void UiRenderRecorder::Texture::realize() {
    const auto pending = std::exchange(decode, nullptr);
    if (!pending)
        return;
    Rml::Vector2i dimensions;
    std::vector<std::uint8_t> pixels;
    if (!pending->take(dimensions, pixels)) {
        undecodable = true;
        constexpr std::size_t shown = 120;
        Rml::Log::Message(Rml::Log::LT_ERROR,
                          "The UI image %.*s declares %ux%u pixels and does not decode: it "
                          "paints nothing.",
                          static_cast<int>(std::min(source_key.size(), shown)),
                          source_key.c_str(), width, height);
        return;
    }
    // The document laid out from the header's size.
    if (dimensions.x != static_cast<int>(width) || dimensions.y != static_cast<int>(height))
        throw std::runtime_error("A UI image decoded to a size other than its header's.");
    rgba = std::make_shared<const std::vector<std::uint8_t>>(std::move(pixels));
}
#endif

void UiRenderRecorder::predecode_textures(std::span<const Rml::String> sources,
                                          UiSystemInterface& system_interface) {
#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
    if (sources.size() < 2 || detail::on_native_worker)
        return;
    if (!predecoded_textures.empty()) {
        std::erase_if(predecoded_textures,
                      [this](const auto& entry) { return has_live_texture(entry.first); });
        std::size_t predecoded_bytes = 0;
        for (const auto& entry : predecoded_textures) {
            if (entry.second.rgba)
                predecoded_bytes += entry.second.rgba->size();
        }
        constexpr std::size_t max_predecoded_bytes = 64u * 1024u * 1024u;
        if (predecoded_bytes > max_predecoded_bytes)
            predecoded_textures.clear();
    }
    struct Candidate {
        Rml::String translated;
        ParsedUiTextureKey parsed;
    };
    std::vector<Candidate> candidates;
    candidates.reserve(sources.size());
    std::unordered_set<std::string> seen;
    seen.reserve(sources.size());
    for (const Rml::String& raw_source : sources) {
        if (raw_source.empty())
            continue;
        Rml::String translated;
        system_interface.JoinPath(translated, "", raw_source);
        if (translated.empty() || has_live_texture(translated) ||
            predecoded_textures.contains(translated) || !seen.insert(translated).second)
            continue;
        ParsedUiTextureKey parsed = parse_ui_texture_key(translated);
        if (parsed.invalid_mask || parsed.key.starts_with(ui_canvas_prefix))
            continue;
#if BBLITE_HAS_BROWSER_FILE
        if (js::is_object_url(parsed.resolved_source))
            continue;
#endif
        candidates.push_back({std::move(translated), std::move(parsed)});
    }
    if (candidates.size() < 2)
        return;

    struct DecodeJob {
        Rml::String translated;
        std::vector<Rml::byte> encoded;
        Rml::String extension;
        std::optional<std::array<int, 4>> mask_tint;
        bool nearest = false;
        bool transform_layer = false;
        Rml::Vector2i dimensions{};
        std::shared_ptr<const std::vector<std::uint8_t>> rgba;
        bool ok = false;
    };
    std::vector<DecodeJob> jobs;
    jobs.reserve(candidates.size());
    for (Candidate& candidate : candidates) {
        std::vector<Rml::byte> encoded;
        Rml::String extension;
        if (!read_ui_texture_encoded(candidate.parsed.resolved_source, candidate.translated,
                                     encoded, extension))
            continue;
        if (js::string_lower(extension) == "svg")
            continue;
        DecodeJob job;
        job.translated = std::move(candidate.translated);
        job.encoded = std::move(encoded);
        job.extension = std::move(extension);
        job.mask_tint = candidate.parsed.mask_tint;
        job.nearest = candidate.parsed.nearest_texture;
        job.transform_layer = candidate.parsed.transform_layer;
        jobs.push_back(std::move(job));
    }
    if (jobs.size() < 2)
        return;

    run_ui_native_batch(jobs.size(), [&jobs](std::size_t index) {
        DecodeJob& job = jobs[index];
        std::vector<std::uint8_t> pixels;
        if (decode_ui_raster_pixels(job.encoded, job.extension, job.mask_tint, job.dimensions,
                                    pixels)) {
            job.rgba = std::make_shared<const std::vector<std::uint8_t>>(std::move(pixels));
            job.ok = true;
        }
    });

    for (DecodeJob& job : jobs) {
        if (!job.ok || !job.rgba)
            continue;
        predecoded_textures.insert_or_assign(
            std::move(job.translated),
            PredecodedTexture{job.dimensions, std::move(job.rgba), job.nearest, true,
                              job.transform_layer});
    }
#else
    static_cast<void>(sources);
    static_cast<void>(system_interface);
#endif
}

Rml::TextureHandle UiRenderRecorder::LoadTexture(Rml::Vector2i& texture_dimensions,
                                                 const Rml::String& source) {
    const auto track_live = [&](Rml::TextureHandle handle) {
        if (handle) {
            auto& texture = *reinterpret_cast<Texture*>(handle);
            texture.source_key = source;
            ++live_texture_sources[source];
        }
        return handle;
    };
    if (const auto hit = predecoded_textures.find(source); hit != predecoded_textures.end()) {
        const UiCpuProfile::Timer timer(cpu, cpu.sample.texture_ms);
        PredecodedTexture predecoded = std::move(hit->second);
        predecoded_textures.erase(hit);
        texture_dimensions = predecoded.dimensions;
        const auto handle = make_texture_handle(std::move(predecoded.rgba), texture_dimensions);
        if (handle) {
            auto& texture = *reinterpret_cast<Texture*>(handle);
            texture.nearest = predecoded.nearest;
            texture.raster_image = predecoded.raster_image;
            texture.transform_layer = predecoded.transform_layer;
        }
        return track_live(handle);
    }
#if BBLITE_WORKERS || BBLITE_HAS_IMAGE_DECODER || BBLITE_UI_INLINE_SVG
    // Sampling prefixes decorate the texture key, including live canvas images.
    const ParsedUiTextureKey parsed_key = parse_ui_texture_key(source);
#endif
#if BBLITE_WORKERS
    if (parsed_key.key.starts_with(ui_canvas_prefix)) {
        const auto suffix = parsed_key.key.substr(ui_canvas_prefix.size());
        std::uint32_t index = 0;
        const auto parsed = std::from_chars(suffix.data(), suffix.data() + suffix.size(), index);
        if (parsed.ec != std::errc{} || parsed.ptr != suffix.data() + suffix.size() ||
            index == invalid_handle) {
            throw std::runtime_error("Invalid native canvas texture identifier.");
        }
        auto texture = std::make_unique<Texture>();
        texture->id = next_texture_id++;
        texture->width = texture->height = 1;
        texture->external_canvas = index;
        texture->nearest = parsed_key.nearest_texture;
        texture_dimensions = {1, 1};
        return track_live(reinterpret_cast<Rml::TextureHandle>(texture.release()));
    }
#endif
#if BBLITE_HAS_IMAGE_DECODER || BBLITE_UI_INLINE_SVG
    if (parsed_key.invalid_mask)
        return {};
    const auto& mask_tint = parsed_key.mask_tint;
    const Rml::String& resolved_source = parsed_key.resolved_source;
#if BBLITE_HAS_IMAGE_DECODER
    const auto raster_texture_owned = [&](std::vector<std::uint8_t>&& pixels) {
        if (texture_dimensions.x <= 0 || texture_dimensions.y <= 0 || pixels.empty())
            return Rml::TextureHandle{};
        const UiCpuProfile::Timer timer(cpu, cpu.sample.texture_ms);
        auto rgba = std::make_shared<const std::vector<std::uint8_t>>(std::move(pixels));
        const auto handle = make_texture_handle(std::move(rgba), texture_dimensions);
        if (handle) {
            auto& texture = *reinterpret_cast<Texture*>(handle);
            texture.nearest = parsed_key.nearest_texture;
            texture.raster_image = true;
            texture.transform_layer = parsed_key.transform_layer;
        }
        return track_live(handle);
    };
#endif
#if BBLITE_HAS_BROWSER_FILE && BBLITE_HAS_IMAGE_DECODER
    if (js::is_object_url(resolved_source)) {
        const auto it = blob_images.find(resolved_source);
        if (it == blob_images.end())
            return {};
        const auto bitmap = it->second.lock();
        if (!bitmap)
            return {};
        texture_dimensions = {bitmap->width, bitmap->height};
        std::vector<std::uint8_t> copy(bitmap->pixels.begin(), bitmap->pixels.end());
        return raster_texture_owned(std::move(copy));
    }
#endif
    std::vector<Rml::byte> encoded;
    Rml::String extension;
    if (!read_ui_texture_encoded(resolved_source, source, encoded, extension))
        return {};
#if BBLITE_UI_INLINE_SVG
    if (js::string_lower(extension) == "svg") {
        const Rml::TextureHandle handle = svg_texture(texture_dimensions, encoded, mask_tint);
        if (handle && parsed_key.nearest_texture)
            reinterpret_cast<Texture*>(handle)->nearest = true;
        return track_live(handle);
    }
#endif
#if BBLITE_HAS_IMAGE_DECODER
#if BBLITE_WORKERS
    // An image whose header declares its size decodes on a native worker meanwhile: layout
    // needs the size only, and the first draw takes the pixels.
    if (!detail::on_native_worker) {
        if (const auto size = try_parse_image_dimensions(encoded)) {
            texture_dimensions = {size->first, size->second};
            auto texture = std::make_unique<Texture>();
            texture->id = next_texture_id++;
            texture->width = static_cast<std::uint32_t>(size->first);
            texture->height = static_cast<std::uint32_t>(size->second);
            texture->nearest = parsed_key.nearest_texture;
            texture->raster_image = true;
            texture->transform_layer = parsed_key.transform_layer;
            auto decode = std::make_shared<UiTextureDecode>(std::move(encoded),
                                                            std::move(extension), mask_tint);
            NativeWorkers::instance().submit(decode);
            texture->decode = std::move(decode);
            if (cpu.enabled) {
                ++cpu.sample.textures;
                cpu.sample.texture_bytes +=
                    static_cast<std::uint64_t>(texture->width) * texture->height * 4;
            }
            return track_live(reinterpret_cast<Rml::TextureHandle>(texture.release()));
        }
    }
#endif
    std::vector<std::uint8_t> pixels;
    if (!decode_ui_raster_pixels(encoded, extension, mask_tint, texture_dimensions, pixels))
        return {};
    return raster_texture_owned(std::move(pixels));
#else
    throw std::runtime_error("This scene was built without raster image decoding: " + source);
#endif
#else
    (void)texture_dimensions;
    (void)source;
    throw std::runtime_error("This scene was built without image decoding.");
#endif
}

#if BBLITE_UI_INLINE_SVG
UiSvgRasterPhase UiRenderRecorder::svg_raster_phase(Rml::Element& element) const {
    const float scale = svg_layer_scale(transform);
    if (scale <= 1)
        return {};
    // Match SVGCache's quad dimensions and Geometry::Render's translation.
    const auto size = element.GetBox().GetSize(Rml::BoxArea::Content).Round() * scale;
    if (!(size.x > 0 && size.y > 0 && size.x <= maximum_native_extent - 1 &&
          size.y <= maximum_native_extent - 1))
        return {};
    const auto offset =
        Rml::ElementUtilities::GetPaintOffset(element, Rml::BoxArea::Content).Round();
    const auto origin = transform * Rml::Vector4f(offset.x, offset.y, 0, 1);
    if (!std::isfinite(origin.x) || !std::isfinite(origin.y))
        return {};
    return {scale, {origin.x - std::floor(origin.x), origin.y - std::floor(origin.y)}};
}

void UiSvgRootElement::OnRender() {
    const auto render = [&](UiSvgRasterPhase phase) {
        if (phase != raster_phase) {
            raster_phase = phase;
            // Invalidate the cached raster as for a viewport resize, not the layout box.
            Rml::ElementSVG::OnResize();
        }
        Rml::ElementSVG::OnRender();
    };
    // A transform hint on an ancestor composites its children from local
    // texels. The SVG's own viewport and hit-test transform stay unchanged.
    if (active_ui_runtime && active_ui_runtime->context == GetContext() && GetTransformMatrix() &&
        !HasAttribute("src") && !GetComputedValues().has_local_transform() &&
        !ui_transform_layer(*this)) {
        for (auto* parent = GetParentNode(); parent; parent = parent->GetParentNode()) {
            if (ui_transform_layer(*parent)) {
                auto& recorder = active_ui_runtime->render_interface;
                // Filter surfaces and explicit crops already own their raster bounds.
                const auto phase = filters || HasAttribute("crop-to-content")
                                       ? UiSvgRasterPhase{}
                                       : recorder.svg_raster_phase(*this);
                using Mode = UiRenderRecorder::SvgLayer;
                UiValueScope scope(recorder.svg_layer,
                                   phase.scale > 1 ? Mode::Enlarged : Mode::Sampled);
                render(phase);
                return;
            }
            // An intervening transform rasterizes the child in another space.
            if (parent->GetComputedValues().has_local_transform())
                break;
        }
    }
    render({});
}

const UiRenderTexture& UiRenderRecorder::Texture::svg_layer(std::uint64_t& next_id) {
    const auto w = width + 2, h = height + 2;
    if (filtered_sizes.empty()) {
        auto pixels = std::make_shared<std::vector<std::uint8_t>>(std::size_t(w) * h * 4);
        for (std::size_t y = 0; y < height; ++y)
            std::copy_n(rgba->data() + y * width * 4, width * 4,
                        pixels->data() + ((y + 1) * w + 1) * 4);
        filtered_sizes.emplace_back(next_id++, w, h, std::move(pixels));
    }
    return filtered_sizes.front();
}

UiSvgRootElement::Rasterizer UiSvgRootElement::GetRasterizer(Rml::Vector2f viewport) const {
    // The texture callback outlives the element. Keep its exact layout dimensions,
    // not the integer dimensions of the backing bitmap, for viewBox alignment.
    std::weak_ptr<UiSvgRasterCache> cache_ref;
    std::shared_ptr<const std::string> cache_source;
    constexpr std::size_t max_svg_cache_source_bytes = 64u * 1024u;
    const bool filters_cacheable =
        !filters || std::none_of(filters->begin(), filters->end(),
                                 [](const UiSvgFilterLayer& layer) { return static_cast<bool>(layer.image); });
    if (filters_cacheable && !HasAttribute("src") && raster_source && !raster_source->empty() &&
        raster_source->size() <= max_svg_cache_source_bytes && active_ui_runtime &&
        active_ui_runtime->context == GetContext()) {
        cache_ref = active_ui_runtime->render_interface.svg_raster_cache;
        // Include root SVG attributes (viewBox, preserveAspectRatio, width/height, presentation)
        // that ElementSVG::EnsureSourceLoaded serializes into the <svg> wrapper, excluding
        // DOM identity/layout/data attributes that do not affect LunaSVG rasterization.
        std::vector<std::pair<std::string_view, std::string>> attrs;
        const auto& raw_attrs = GetAttributes();
        attrs.reserve(raw_attrs.size());
        for (const auto& [name, variant] : raw_attrs) {
            if (name == "rmlui-svgdata-id" || name == "src" || name == "id" || name == "class" ||
                name == "style" || name == "hidden" || name == "tabindex" || name == "role" ||
                name == "pointer-events" || name.starts_with("data-") || name.starts_with("aria-"))
                continue;
            attrs.emplace_back(name, variant.Get<Rml::String>());
        }
        std::sort(attrs.begin(), attrs.end(),
                  [](const auto& a, const auto& b) { return a.first < b.first; });
        std::string full_source;
        full_source.reserve(raster_source->size() + attrs.size() * 24u + 32u);
        for (const auto& [name, value] : attrs) {
            full_source.append(name);
            full_source.push_back('=');
            full_source.append(value);
            full_source.push_back('\0');
        }
        full_source.push_back(filters ? '\2' : '\1');
        if (filters) {
            const auto append_u32 = [&](std::uint32_t v) {
                const char bytes[4] = {
                    static_cast<char>(v & 0xffu),
                    static_cast<char>((v >> 8u) & 0xffu),
                    static_cast<char>((v >> 16u) & 0xffu),
                    static_cast<char>((v >> 24u) & 0xffu),
                };
                full_source.append(bytes, 4);
            };
            const auto append_f32 = [&](float v) {
                append_u32(std::bit_cast<std::uint32_t>(v == 0.0f ? 0.0f : v));
            };
            append_u32(static_cast<std::uint32_t>(filters->size()));
            for (const UiSvgFilterLayer& layer : *filters) {
                append_f32(layer.opacity);
                append_u32(static_cast<std::uint32_t>(layer.shadows.size()));
                for (const UiSvgDropShadow& shadow : layer.shadows) {
                    append_f32(shadow.dx);
                    append_f32(shadow.dy);
                    append_f32(shadow.sigma);
                    full_source.append(reinterpret_cast<const char*>(shadow.bgra.data()), 4);
                }
            }
            full_source.push_back('\1');
        }
        full_source.append(*raster_source);
        cache_source = std::make_shared<const std::string>(std::move(full_source));
    }
    return [effects = filters, viewport, phase = raster_phase, source = std::move(cache_source),
            cache_ref = std::move(cache_ref)](lunasvg::Document& document, int width, int height,
                                              float density) {
        if (!(document.width() > 0 && document.height() > 0))
            return lunasvg::Bitmap{};
        const auto float_bits = [](float v) noexcept -> std::uint32_t {
            return std::bit_cast<std::uint32_t>(v == 0.0f ? 0.0f : v);
        };
        const auto copy_rows = [](std::uint8_t* dst, std::size_t dst_stride,
                                  const std::uint8_t* src, std::size_t src_stride,
                                  std::size_t row_bytes, int rows) noexcept {
            if (dst_stride == row_bytes && src_stride == row_bytes) {
                std::memcpy(dst, src, row_bytes * static_cast<std::size_t>(rows));
            } else {
                for (int y = 0; y < rows; ++y) {
                    std::memcpy(dst + static_cast<std::size_t>(y) * dst_stride,
                                src + static_cast<std::size_t>(y) * src_stride, row_bytes);
                }
            }
        };
        constexpr std::size_t max_svg_raster_entry_bytes = 4u * 1024u * 1024u;
        const bool size_cacheable =
            width > 0 && height > 0 &&
            static_cast<std::uint64_t>(width) * static_cast<std::uint64_t>(height) * 4ull <=
                max_svg_raster_entry_bytes;
        std::shared_ptr<UiSvgRasterCache> cache = size_cacheable ? cache_ref.lock() : nullptr;
        UiSvgRasterCacheKey cache_key;
        const auto svg_timer_start =
            active_ui_runtime && active_ui_runtime->render_interface.cpu.enabled
                ? active_ui_runtime->render_interface.cpu.now()
                : 0.0;
        const auto record_svg_time = [&](bool hit) {
            if (active_ui_runtime && active_ui_runtime->render_interface.cpu.enabled) {
                auto& cpu = active_ui_runtime->render_interface.cpu;
                cpu.sample.svg_raster_ms += cpu.now() - svg_timer_start;
                if (hit)
                    ++cpu.sample.svg_hits;
                else
                    ++cpu.sample.svg_misses;
            }
        };
        if (cache && source) {
            const bool uses_phase = phase.scale > 1;
            cache_key = UiSvgRasterCacheKey{
                *source,
                width,
                height,
                float_bits(density),
                float_bits(viewport.x),
                float_bits(viewport.y),
                uses_phase ? float_bits(phase.scale) : 0u,
                uses_phase ? float_bits(phase.offset.x) : 0u,
                uses_phase ? float_bits(phase.offset.y) : 0u,
            };
            if (const auto* hit = cache->find(cache_key)) {
                lunasvg::Bitmap copy(hit->width, hit->height);
                if (!copy.isNull()) {
                    const std::size_t row_bytes = static_cast<std::size_t>(hit->width) * 4;
                    copy_rows(copy.data(), static_cast<std::size_t>(copy.stride()),
                              hit->bgra.data(), row_bytes, row_bytes, hit->height);
                    record_svg_time(true);
                    return copy;
                }
            }
        }
        const auto scale = svg_coverage::viewport_matrix(document, viewport.x, viewport.y, density);
        lunasvg::Bitmap bitmap;
        if (phase.scale > 1) {
            const auto bitmap_scale =
                lunasvg::Matrix(phase.scale, 0, 0, phase.scale, phase.offset.x, phase.offset.y) *
                scale;
            const auto extent = [&](int size, float offset) {
                return static_cast<int>(std::ceil(offset + phase.scale * size));
            };
            bitmap = svg_coverage::render(document, extent(width, phase.offset.x),
                                          extent(height, phase.offset.y), bitmap_scale, true);
            if (!bitmap.isNull()) {
                auto bounds = document.boundingBox();
                bounds.transform(bitmap_scale);
                svg_coverage::clip_viewport(
                    bitmap, bounds,
                    {phase.offset.x, phase.offset.y, phase.scale * width, phase.scale * height});
            }
        } else {
            bitmap = effects ? svg_coverage::filtered(document, width, height, scale, *effects)
                             : svg_coverage::render(document, width, height, scale);
        }
        if (cache && source && !bitmap.isNull() && bitmap.width() > 0 && bitmap.height() > 0) {
            const std::size_t row_bytes = static_cast<std::size_t>(bitmap.width()) * 4;
            const std::size_t pixel_bytes = row_bytes * static_cast<std::size_t>(bitmap.height());
            const std::size_t total_bytes = pixel_bytes + cache_key.source.size();
            if (pixel_bytes <= max_svg_raster_entry_bytes) {
                UiCachedSvgBitmap entry{bitmap.width(), bitmap.height(),
                                        std::vector<std::uint8_t>(pixel_bytes)};
                copy_rows(entry.bgra.data(), row_bytes, bitmap.data(),
                          static_cast<std::size_t>(bitmap.stride()), row_bytes, bitmap.height());
                cache->put(std::move(cache_key), std::move(entry), total_bytes);
            }
        }
        record_svg_time(false);
        return bitmap;
    };
}

/**
 * An SVG image LunaSVG rasterizes at `raster_density`. RmlUi scales a texture's dimensions
 * by that ratio, so they stay the image's intrinsic size while its pixels are the device's.
 */
Rml::TextureHandle
UiRenderRecorder::svg_texture(Rml::Vector2i& texture_dimensions,
                              const std::vector<Rml::byte>& encoded,
                              const std::optional<std::array<int, 4>>& mask_tint) {
    const auto document = lunasvg::Document::loadFromData(
        reinterpret_cast<const char*>(encoded.data()), encoded.size());
    if (!document || !(document->width() > 0) || !(document->height() > 0))
        return {};
    const auto pixels_of = [](float length) {
        return std::max(1, static_cast<int>(std::lround(length)));
    };
    const float scale = std::max(1.0f, raster_density);
    const Rml::Vector2i raster{pixels_of(document->width() * scale),
                               pixels_of(document->height() * scale)};
    const lunasvg::Bitmap bitmap = document->renderToBitmap(raster.x, raster.y);
    if (bitmap.isNull())
        return {};
    // LunaSVG's premultiplied ARGB32 words are B, G, R, A bytes in memory.
    std::vector<Rml::byte> pixels(static_cast<std::size_t>(raster.x) * raster.y * 4);
    for (int y = 0; y < raster.y; ++y) {
        const std::uint8_t* row = bitmap.data() + static_cast<std::size_t>(y) * bitmap.stride();
        Rml::byte* out = pixels.data() + static_cast<std::size_t>(y) * raster.x * 4;
        for (int x = 0; x < raster.x; ++x, row += 4, out += 4) {
            out[0] = row[2];
            out[1] = row[1];
            out[2] = row[0];
            out[3] = row[3];
        }
    }
    if (mask_tint)
        tint_mask(pixels, *mask_tint);
    const Rml::TextureHandle handle = GenerateTexture(pixels, raster);
    texture_dimensions = {pixels_of(document->width()), pixels_of(document->height())};
    return handle;
}
#endif

Rml::TextureHandle
UiRenderRecorder::make_texture_handle(std::shared_ptr<const std::vector<std::uint8_t>> rgba,
                                      Rml::Vector2i dimensions) {
    if (cpu.enabled) {
        ++cpu.sample.textures;
        cpu.sample.texture_bytes += rgba->size();
    }
    auto texture = std::make_unique<Texture>();
    texture->id = next_texture_id++;
    texture->width = static_cast<std::uint32_t>(dimensions.x);
    texture->height = static_cast<std::uint32_t>(dimensions.y);
    texture->rgba = std::move(rgba);
    return reinterpret_cast<Rml::TextureHandle>(texture.release());
}

Rml::TextureHandle UiRenderRecorder::GenerateTexture(Rml::Span<const Rml::byte> source,
                                                     Rml::Vector2i source_dimensions) {
    if (source_dimensions.x <= 0 || source_dimensions.y <= 0 || source.empty()) {
        return {};
    }
    const UiCpuProfile::Timer timer(cpu, cpu.sample.texture_ms);
    auto rgba = std::make_shared<const std::vector<std::uint8_t>>(source.begin(), source.end());
    return make_texture_handle(std::move(rgba), source_dimensions);
}

Rml::TextureHandle UiRenderRecorder::SaveLayerAsTexture() {
    const UiCpuProfile::Timer timer(cpu, cpu.sample.snapshot_ms);
    if (cpu.enabled)
        ++cpu.sample.snapshots;
    if (layers.empty())
        throw std::runtime_error("Saving a retained UI texture requires an owned layer.");
    const auto region = active_scissor().Intersect(frame_bounds());
    if (region.Width() <= 0 || region.Height() <= 0)
        return {};
    const auto& layer = layers.back();
    const auto& cp = layer.checkpoint;
    const auto width = static_cast<std::uint32_t>(region.Width());
    const auto height = static_cast<std::uint32_t>(region.Height());
    const std::uint32_t base_layer = layer.id;

    // Build a bit-exact rebased key over the post-checkpoint recorded slice (refusing textured
    // draws or external backdrops). RmlUi generates box-shadow layers at origin (0,0).
    bool cacheable = static_cast<std::uint64_t>(width) * height <= 1024u * 1024u;
    std::string cache_key;
    if (cacheable) {
        const auto append_raw = [&](const auto& value) {
            cache_key.append(reinterpret_cast<const char*>(&value), sizeof(value));
        };
        const std::size_t v_count = frame.vertices.size() - cp.vertices;
        const std::size_t i_count = frame.indices.size() - cp.indices;
        const std::size_t d_count = frame.draws.size() - cp.draws;
        const std::size_t c_count = frame.composites.size() - cp.composites;
        const std::size_t o_count = frame.operations.size() - cp.operations;
        const int origin_x = region.Left();
        const int origin_y = region.Top();
        const float origin_xf = static_cast<float>(origin_x);
        const float origin_yf = static_cast<float>(origin_y);
        cache_key.reserve(64 + v_count * 20 + i_count * 4 + d_count * 32 + c_count * 128 +
                          o_count * 12);
        append_raw(width);
        append_raw(height);
        append_raw(v_count);
        append_raw(i_count);
        append_raw(d_count);
        append_raw(c_count);
        append_raw(o_count);
        for (std::size_t i = cp.draws; i < frame.draws.size() && cacheable; ++i) {
            const auto& d = frame.draws[i];
            if (d.texture_id != 0 || d.layer < base_layer || d.first_index < cp.indices) {
                cacheable = false;
                break;
            }
            const auto rel_first = static_cast<std::uint32_t>(d.first_index - cp.indices);
            const auto rel_layer = d.layer - base_layer;
            const int rel_scissor_x = d.scissor_x - origin_x;
            const int rel_scissor_y = d.scissor_y - origin_y;
            append_raw(rel_first);
            append_raw(d.index_count);
            append_raw(rel_scissor_x);
            append_raw(rel_scissor_y);
            append_raw(d.scissor_width);
            append_raw(d.scissor_height);
            append_raw(d.nearest_sampling);
            append_raw(rel_layer);
        }
        for (std::size_t i = cp.operations; i < frame.operations.size() && cacheable; ++i) {
            const auto& op = frame.operations[i];
            if (op.before_draw < cp.draws || op.kind == UiRenderOperation::Kind::Backdrop) {
                cacheable = false;
                break;
            }
            const auto rel_before = static_cast<std::uint32_t>(op.before_draw - cp.draws);
            std::uint32_t rel_index = 0;
            if (op.kind == UiRenderOperation::Kind::ResetLayer) {
                if (op.index < base_layer) {
                    cacheable = false;
                    break;
                }
                rel_index = op.index - base_layer;
            } else {
                if (op.index < cp.composites) {
                    cacheable = false;
                    break;
                }
                rel_index = static_cast<std::uint32_t>(op.index - cp.composites);
            }
            append_raw(op.kind);
            append_raw(rel_before);
            append_raw(rel_index);
        }
        for (std::size_t i = cp.composites; i < frame.composites.size() && cacheable; ++i) {
            const auto& c = frame.composites[i];
            if (c.source < base_layer || c.destination < base_layer ||
                c.first_index < cp.indices) {
                cacheable = false;
                break;
            }
            const auto rel_src = c.source - base_layer;
            const auto rel_dst = c.destination - base_layer;
            const auto rel_first = static_cast<std::uint32_t>(c.first_index - cp.indices);
            const int rel_left = c.left - origin_x;
            const int rel_top = c.top - origin_y;
            append_raw(rel_src);
            append_raw(rel_dst);
            append_raw(rel_first);
            append_raw(c.index_count);
            append_raw(rel_left);
            append_raw(rel_top);
            append_raw(c.width);
            append_raw(c.height);
            append_raw(c.blend);
            const std::size_t f_count = c.filters.size();
            append_raw(f_count);
            for (const UiFilter& f : c.filters) {
                append_raw(f.kind);
                append_raw(f.matrix);
                append_raw(f.offset);
                append_raw(f.color);
                append_raw(f.sigma);
                append_raw(f.offset_x);
                append_raw(f.offset_y);
            }
        }
        for (std::size_t i = cp.vertices; i < frame.vertices.size() && cacheable; ++i) {
            const auto& v = frame.vertices[i];
            const float rel_x = v.x - origin_xf;
            const float rel_y = v.y - origin_yf;
            append_raw(rel_x);
            append_raw(rel_y);
            append_raw(v.red);
            append_raw(v.green);
            append_raw(v.blue);
            append_raw(v.alpha);
            append_raw(v.u);
            append_raw(v.v);
        }
        for (std::size_t i = cp.indices; i < frame.indices.size() && cacheable; ++i) {
            const std::uint32_t idx = frame.indices[i];
            if (idx < cp.vertices) {
                cacheable = false;
                break;
            }
            const auto rel_idx = static_cast<std::uint32_t>(idx - cp.vertices);
            append_raw(rel_idx);
        }
    }

    std::shared_ptr<const std::vector<std::uint8_t>> rgba;
    if (cacheable) {
        if (const auto* hit = saved_layer_cache.find(cache_key))
            rgba = *hit;
    }
    if (!rgba) {
        auto pixels = snapshot_ui_layer(frame, cp, layer.id, region.Left(), region.Top(), width,
                                        height, &snapshot_scratch);
        rgba = std::make_shared<const std::vector<std::uint8_t>>(std::move(pixels));
        if (cacheable) {
            const std::size_t entry_bytes = rgba->size();
            saved_layer_cache.put(std::move(cache_key), rgba, entry_bytes);
        }
    }
    // The saved texture now owns these draws. Do not submit them again or
    // retain references to scratch textures in the completed GPU frame.
    layer.checkpoint.restore(frame);
    return make_texture_handle(std::move(rgba),
                               Rml::Vector2i{static_cast<int>(width), static_cast<int>(height)});
}

void UiRenderRecorder::ReleaseTexture(Rml::TextureHandle handle) {
    const UiCpuProfile::Timer timer(cpu, cpu.sample.release_texture_ms);
    if (cpu.enabled)
        ++cpu.sample.released_textures;
    auto* texture = reinterpret_cast<Texture*>(handle);
    if (texture && !texture->source_key.empty()) {
        if (const auto it = live_texture_sources.find(texture->source_key);
            it != live_texture_sources.end()) {
            if (it->second <= 1)
                live_texture_sources.erase(it);
            else
                --it->second;
        }
    }
    delete texture;
}

Rml::CompiledShaderHandle UiRenderRecorder::CompileShader(const Rml::String& name,
                                                          const Rml::Dictionary& parameters) {
    auto shader = std::make_unique<GradientShader>();
    shader->repeating = Rml::Get(parameters, "repeating", false);

    if (name == "linear-gradient") {
        shader->function = GradientFunction::linear;
        shader->p = Rml::Get(parameters, "p0", Rml::Vector2f{0.0f});
        shader->v = Rml::Get(parameters, "p1", Rml::Vector2f{0.0f}) - shader->p;
    } else if (name == "radial-gradient") {
        shader->function = GradientFunction::radial;
        shader->p = Rml::Get(parameters, "center", Rml::Vector2f{0.0f});
        const Rml::Vector2f radius = Rml::Get(parameters, "radius", Rml::Vector2f{1.0f});
        shader->v = {std::abs(radius.x) > 1e-7f ? 1.0f / radius.x : 0.0f,
                     std::abs(radius.y) > 1e-7f ? 1.0f / radius.y : 0.0f};
    } else if (name == "conic-gradient") {
        shader->function = GradientFunction::conic;
        shader->p = Rml::Get(parameters, "center", Rml::Vector2f{0.0f});
        const float angle = Rml::Get(parameters, "angle", 0.0f);
        shader->v = {std::cos(angle), std::sin(angle)};
    } else {
        return {};
    }

    const auto stops = parameters.find("color_stop_list");
    if (stops == parameters.end() || stops->second.GetType() != Rml::Variant::COLORSTOPLIST) {
        return {};
    }
    const Rml::ColorStopList& stop_list = stops->second.GetReference<Rml::ColorStopList>();
    shader->stops.reserve(stop_list.size());
    for (const Rml::ColorStop& stop : stop_list) {
        if (stop.position.unit != Rml::Unit::NUMBER)
            return {};
        shader->stops.push_back({stop.position.number, stop.color});
    }
    if (shader->stops.empty())
        return {};
    return reinterpret_cast<Rml::CompiledShaderHandle>(shader.release());
}

void UiRenderRecorder::RenderShader(Rml::CompiledShaderHandle shader_handle,
                                    Rml::CompiledGeometryHandle geometry_handle,
                                    Rml::Vector2f translation, Rml::TextureHandle) {
    if (!shader_handle || !geometry_handle)
        return;
    auto& shader = *reinterpret_cast<GradientShader*>(shader_handle);
    const Geometry& source = *reinterpret_cast<const Geometry*>(geometry_handle);
    if (source.vertices.empty() || source.indices.empty())
        return;

    Rml::Vector2f minimum = source.vertices.front().tex_coord;
    Rml::Vector2f maximum = minimum;
    for (const Rml::Vertex& vertex : source.vertices) {
        minimum.x = std::min(minimum.x, vertex.tex_coord.x);
        minimum.y = std::min(minimum.y, vertex.tex_coord.y);
        maximum.x = std::max(maximum.x, vertex.tex_coord.x);
        maximum.y = std::max(maximum.y, vertex.tex_coord.y);
    }
    const Rml::Vector2f extent = maximum - minimum;
    const std::uint32_t width =
        static_cast<std::uint32_t>(std::clamp(std::ceil(std::abs(extent.x)), 1.0f, 4096.0f));
    const std::uint32_t height =
        static_cast<std::uint32_t>(std::clamp(std::ceil(std::abs(extent.y)), 1.0f, 4096.0f));
    const float linear_len2 = shader.function == GradientFunction::linear
                                  ? shader.v.x * shader.v.x + shader.v.y * shader.v.y
                                  : 0.0f;
    const bool vertical_linear =
        shader.function == GradientFunction::linear &&
        (linear_len2 <= 1e-7f || std::abs(shader.v.x) * extent.x <= 1e-5f * linear_len2);
    const bool horizontal_linear = !vertical_linear &&
                                   shader.function == GradientFunction::linear &&
                                   std::abs(shader.v.y) * extent.y <= 1e-5f * linear_len2;
    // Axis-aligned linear gradients are constant along the perpendicular axis;
    // UI samplers use clamp-to-edge on both axes, so a 1xH or Wx1 texture is
    // bit-identical to WxH while avoiding millions of redundant pixel writes.
    const std::uint32_t tex_width = vertical_linear ? 1u : width;
    const std::uint32_t tex_height = horizontal_linear ? 1u : height;

    if (!shader.texture || shader.minimum != minimum || shader.extent != extent ||
        shader.dimensions.x != int(tex_width) || shader.dimensions.y != int(tex_height)) {
        release_gradient_texture(shader);
        // A live gradient can share its immutable pixels at any size. The size limit
        // controls retention after the last shader releases the texture.
        std::string cache_key;
        const auto append_bytes = [&cache_key](const auto& val) {
            cache_key.append(reinterpret_cast<const char*>(&val), sizeof(val));
        };
        const int fn = static_cast<int>(shader.function);
        append_bytes(fn);
        append_bytes(shader.repeating);
        append_bytes(shader.p);
        append_bytes(shader.v);
        append_bytes(minimum);
        append_bytes(extent);
        append_bytes(tex_width);
        append_bytes(tex_height);
        for (const GradientStop& stop : shader.stops) {
            append_bytes(stop.position);
            append_bytes(stop.color);
        }
        auto& cached = cached_gradient_textures[cache_key];
        if (cached.texture) {
            if (cached.ref_count == 0) {
                gradient_texture_lru.erase(cached.lru_it);
                cached_gradient_lru_bytes -= cached.bytes;
            }
            ++cached.ref_count;
        } else {
            const UiCpuProfile::Timer timer(cpu, cpu.sample.gradient_ms);
            if (cpu.enabled)
                ++cpu.sample.gradients;
            std::vector<Rml::byte> pixels(static_cast<std::size_t>(tex_width) * tex_height * 4);
            const auto write_rgba = [](Rml::byte* dst, Rml::ColourbPremultiplied c) noexcept {
                dst[0] = c.red;
                dst[1] = c.green;
                dst[2] = c.blue;
                dst[3] = c.alpha;
            };
            const auto coord_x_at = [&](std::uint32_t x) noexcept {
                return minimum.x +
                       (static_cast<float>(x) + 0.5f) * extent.x / static_cast<float>(width);
            };
            const auto coord_y_at = [&](std::uint32_t y) noexcept {
                return minimum.y +
                       (static_cast<float>(y) + 0.5f) * extent.y / static_cast<float>(height);
            };
            if (vertical_linear) {
                const float mid_x = minimum.x + 0.5f * extent.x;
                for (std::uint32_t y = 0; y < height; ++y) {
                    const Rml::ColourbPremultiplied color =
                        sample_gradient(shader, Rml::Vector2f{mid_x, coord_y_at(y)});
                    write_rgba(pixels.data() + static_cast<std::size_t>(y) * 4, color);
                }
            } else if (horizontal_linear) {
                const float mid_y = minimum.y + 0.5f * extent.y;
                for (std::uint32_t x = 0; x < width; ++x) {
                    const Rml::ColourbPremultiplied color =
                        sample_gradient(shader, Rml::Vector2f{coord_x_at(x), mid_y});
                    write_rgba(pixels.data() + static_cast<std::size_t>(x) * 4, color);
                }
            } else {
                std::vector<float> coords_x(width);
                for (std::uint32_t x = 0; x < width; ++x)
                    coords_x[x] = coord_x_at(x);
                // Each pixel depends on its own coordinate only, so bands of rows bake
                // apart. A band is large enough to be worth handing to another thread.
                constexpr std::size_t band_pixels = 32768;
                const std::uint32_t band_rows = static_cast<std::uint32_t>(
                    std::max<std::size_t>(1, band_pixels / width));
                const std::uint32_t band_count = (height + band_rows - 1) / band_rows;
                Rml::byte* const texels = pixels.data();
                run_ui_native_batch(band_count, [&](std::size_t band) {
                    const std::uint32_t first = static_cast<std::uint32_t>(band) * band_rows;
                    const std::uint32_t last = std::min(height, first + band_rows);
                    for (std::uint32_t y = first; y < last; ++y) {
                        const float coord_y = coord_y_at(y);
                        Rml::byte* row = texels + static_cast<std::size_t>(y) * width * 4;
                        for (std::uint32_t x = 0; x < width; ++x) {
                            const Rml::ColourbPremultiplied color =
                                sample_gradient(shader, Rml::Vector2f{coords_x[x], coord_y});
                            write_rgba(row + static_cast<std::size_t>(x) * 4, color);
                        }
                    }
                });
            }
            cached.bytes = pixels.size();
            {
                const UiCpuProfile::Timer texture_timer(cpu, cpu.sample.texture_ms);
                cached.texture = make_texture_handle(
                    std::make_shared<const std::vector<std::uint8_t>>(std::move(pixels)),
                    Rml::Vector2i{static_cast<int>(tex_width), static_cast<int>(tex_height)});
            }
            cached.ref_count = 1;
        }
        shader.texture = cached.texture;
        shader.cache_key = std::move(cache_key);
        shader.minimum = minimum;
        shader.extent = extent;
        shader.dimensions = {static_cast<int>(tex_width), static_cast<int>(tex_height)};
    }

    Geometry geometry = source;
    for (Rml::Vertex& vertex : geometry.vertices) {
        vertex.tex_coord = {
            std::abs(extent.x) > 1e-7f ? (vertex.tex_coord.x - minimum.x) / extent.x : 0.5f,
            std::abs(extent.y) > 1e-7f ? (vertex.tex_coord.y - minimum.y) / extent.y : 0.5f};
    }
    RenderGeometry(reinterpret_cast<Rml::CompiledGeometryHandle>(&geometry), translation,
                   shader.texture);
}

void UiRenderRecorder::release_gradient_texture(GradientShader& shader) {
    if (!shader.texture)
        return;
    const auto found = cached_gradient_textures.find(shader.cache_key);
    if (found == cached_gradient_textures.end() || found->second.ref_count == 0)
        throw std::logic_error("Releasing an unowned UI gradient texture.");
    if (--found->second.ref_count == 0) {
        if (found->second.bytes > max_cached_gradient_bytes) {
            ReleaseTexture(found->second.texture);
            cached_gradient_textures.erase(found);
        } else {
            gradient_texture_lru.push_front(found->first);
            found->second.lru_it = gradient_texture_lru.begin();
            cached_gradient_lru_bytes += found->second.bytes;
            while (!gradient_texture_lru.empty() &&
                   (gradient_texture_lru.size() > max_cached_gradient_entries ||
                    cached_gradient_lru_bytes > max_cached_gradient_bytes)) {
                const std::string evict_key = std::move(gradient_texture_lru.back());
                gradient_texture_lru.pop_back();
                const auto victim = cached_gradient_textures.find(evict_key);
                if (victim != cached_gradient_textures.end()) {
                    cached_gradient_lru_bytes -= victim->second.bytes;
                    if (victim->second.texture)
                        ReleaseTexture(victim->second.texture);
                    cached_gradient_textures.erase(victim);
                }
            }
        }
    }
    shader.cache_key.clear();
    shader.texture = {};
}

void UiRenderRecorder::ReleaseShader(Rml::CompiledShaderHandle shader_handle) {
    auto* shader = reinterpret_cast<GradientShader*>(shader_handle);
    if (!shader)
        return;
    release_gradient_texture(*shader);
    delete shader;
}

void UiRenderRecorder::SetScissorRegion(Rml::Rectanglei region) {
    scissor = region.Translate(page_bounds.Position()).IntersectIfValid(page_bounds);
}

void UiRenderRecorder::SetTransform(const Rml::Matrix4f* new_transform) {
    if (!new_transform)
        transform = page_origin.value_or(Rml::Matrix4f::Identity());
    else
        transform = page_origin ? *page_origin * *new_transform : *new_transform;
}

Rml::ColourbPremultiplied UiRenderRecorder::sample_gradient(const GradientShader& shader,
                                                            Rml::Vector2f coordinate) {
    float amount = 0.0f;
    const Rml::Vector2f offset = coordinate - shader.p;
    switch (shader.function) {
    case GradientFunction::linear: {
        const float squared_length = shader.v.x * shader.v.x + shader.v.y * shader.v.y;
        if (squared_length > 1e-7f) {
            amount = (shader.v.x * offset.x + shader.v.y * offset.y) / squared_length;
        }
        break;
    }
    case GradientFunction::radial:
        amount = std::sqrt(shader.v.x * offset.x * shader.v.x * offset.x +
                           shader.v.y * offset.y * shader.v.y * offset.y);
        break;
    case GradientFunction::conic: {
        const float x = shader.v.x * offset.x + shader.v.y * offset.y;
        const float y = -shader.v.y * offset.x + shader.v.x * offset.y;
        amount = 0.5f + std::atan2(-x, y) / (2.0f * std::numbers::pi_v<float>);
        break;
    }
    }

    if (shader.repeating) {
        const float begin = shader.stops.front().position;
        const float period = shader.stops.back().position - begin;
        if (std::abs(period) > 1e-7f) {
            amount = begin + std::fmod(std::fmod(amount - begin, period) + period, period);
        }
    }

    Rml::ColourbPremultiplied color = shader.stops.front().color;
    for (std::size_t index = 1; index < shader.stops.size(); ++index) {
        const float begin = shader.stops[index - 1].position;
        const float end = shader.stops[index].position;
        float factor = amount >= end ? 1.0f : 0.0f;
        if (std::abs(end - begin) > 1e-7f) {
            factor = std::clamp((amount - begin) / (end - begin), 0.0f, 1.0f);
        }
        // A factor of 0 keeps the color and a factor of 1 takes the stop's, as the rounded
        // interpolation of bytes returns them; a NaN factor is neither.
        if (factor >= 1.0f)
            color = shader.stops[index].color;
        else if (!(factor <= 0.0f))
            color = Rml::Math::RoundedLerp(factor, color, shader.stops[index].color);
    }
    return color;
}

void UiRenderRecorder::refresh_occlusion() {
    occluder_rects.clear();
    std::vector<UiClipTriangle> covered;
    for (const CanvasOccluder& occluder : canvas_occluders) {
        occluder_rects.push_back(occluder.rect);
        const auto rectangle = ui_rect_mask(occluder.rect.left, occluder.rect.top,
                                            occluder.rect.right, occluder.rect.bottom);
        covered.insert(covered.end(), rectangle.begin(), rectangle.end());
    }
    occlusion_outside = occluder_rects.empty() ? std::vector<UiClipTriangle>{}
                                               : subtract_ui_masks(ui_frame_mask(), covered);
}

/** The page viewport as a clip mask. */
std::vector<UiClipTriangle> UiRenderRecorder::ui_frame_mask() const {
    return ui_rect_mask(float(page_bounds.Left()), float(page_bounds.Top()),
                        float(page_bounds.Right()), float(page_bounds.Bottom()));
}

/** Whether a rectangle overlaps an engine canvas that has not painted yet. */
bool UiRenderRecorder::occluded(float min_x, float min_y, float max_x, float max_y) const {
    return std::any_of(occluder_rects.begin(), occluder_rects.end(), [&](const UiClipRect& rect) {
        return rect.overlaps(min_x, min_y, max_x, max_y);
    });
}

const UiRenderFrame& record_ui_rml_frame(UiRmlRuntime& runtime, std::uint32_t width,
                                         std::uint32_t height) {
    runtime.flush_deferred_paint();
    auto& cpu = runtime.render_interface.cpu;
    const double started = cpu.now();
    runtime.render_interface.begin_frame(
        width, height, page_canvas(runtime.engine.ui_page_viewport, width, height).rect);
    if (runtime.render_interface.letterboxed())
        runtime.render_interface.paint_letterbox(runtime.canvas_background());
    runtime.render_interface.occlude_until_painted(runtime.engine_canvas_occluders(width, height));
    runtime.canvas_render_ms = 0;
    {
        struct ClearPredecodedAfterRender {
            UiRenderRecorder& recorder;
            ~ClearPredecodedAfterRender() { recorder.clear_predecoded_textures(); }
        } clear_predecoded{runtime.render_interface};
        runtime.context->Render();
    }
    const double canvases_finished = started + runtime.canvas_render_ms;
    const double render_finished = cpu.now();
    if (const char* trace_mode = std::getenv("BBLITE_UI_STYLE_TRACE");
        !runtime.style_trace_written && trace_mode && *trace_mode) {
        const std::string_view mode(trace_mode);
        const bool trace_all = mode == "all";
        const char* selector = trace_all ? "*"
                               : (mode.starts_with('.') || mode.starts_with('#'))
                                   ? trace_mode
                                   : "button,h1,p,a,div,label,span,input,textarea,bbl-grid-track";
        Rml::ElementList elements;
        runtime.document->QuerySelectorAll(elements, selector);
        if (!elements.empty()) {
            runtime.style_trace_written = true;
            for (auto* element : elements) {
                const auto& style = element->GetComputedValues();
                const auto position = element->GetAbsoluteOffset(Rml::BoxArea::Border);
                const auto size = element->GetBox().GetSize(Rml::BoxArea::Border);
                // Write one record per call so frame clock traces cannot split a line.
                std::fprintf(stderr,
                             "[bblite ui] %s#%s.%s hidden=%d display=%d vis=%d op=%g font=%s "
                             "weight=%d size=%g box=%.9g,%.9g,%.9g,%.9g\n",
                             element->GetTagName().c_str(), element->GetId().c_str(),
                             element->GetClassNames().c_str(), element->HasAttribute("hidden"),
                             static_cast<int>(style.display()),
                             static_cast<int>(style.visibility()), style.group_opacity(),
                             style.font_family().c_str(), static_cast<int>(style.font_weight()),
                             style.font_size(), position.x, position.y, size.x, size.y);
            }
        }
    }
    // The browser's ring around a focused canvas yields to any author outline,
    // `outline: none` included; sync_outlines draws a non-none one.
    const auto author_outline = [&runtime](UiElementHandle canvas) {
        return canvas.value < runtime.projected_elements.size() &&
               !runtime.projected_elements[canvas.value].outline.empty();
    };
    if (runtime.engine.canvas_focused) {
        const auto& surface = runtime.engine.surface_canvas;
        if (!surface || !author_outline(*surface)) {
            const auto page = runtime.render_interface.frame_bounds();
            append_canvas_focus_outline(runtime.render_interface.frame,
                                        UiClientRect{static_cast<double>(page.Left()),
                                                     static_cast<double>(page.Top()),
                                                     static_cast<double>(page.Width()),
                                                     static_cast<double>(page.Height())});
        }
    } else if (runtime.engine.ui_focus_visible) {
        const auto focused = runtime.engine.ui_focused_element;
        if (focused.value < runtime.engine.ui_elements.size() &&
            runtime.engine.ui_elements[focused.value].tag == "canvas" &&
            focused.value < runtime.projected_elements.size() && !author_outline(focused)) {
            const auto& surface = runtime.engine.surface_canvas;
            if (surface && focused == *surface) {
                const auto page = runtime.render_interface.frame_bounds();
                append_canvas_focus_outline(runtime.render_interface.frame,
                                            UiClientRect{static_cast<double>(page.Left()),
                                                         static_cast<double>(page.Top()),
                                                         static_cast<double>(page.Width()),
                                                         static_cast<double>(page.Height())});
            } else if (auto* element = runtime.projected_elements[focused.value].element) {
                const auto offset = element->GetAbsoluteOffset(Rml::BoxArea::Content);
                const auto origin = runtime.render_interface.frame_bounds().Position();
                append_canvas_focus_outline(
                    runtime.render_interface.frame,
                    UiClientRect{origin.x + offset.x, origin.y + offset.y,
                                 static_cast<double>(element->GetClientWidth()),
                                 static_cast<double>(element->GetClientHeight())});
            }
        }
    }
    localize_ui_layers(runtime.render_interface.frame);
    runtime.render_interface.append_composite_quad();
    if (cpu.enabled) {
        const auto& sample = cpu.sample;
#if defined(_WIN32)
        if (runtime.platform_fonts) {
            const auto font = runtime.platform_fonts->take_cpu_sample();
            if (sample.changed || cpu.frame % 30 == 0)
                std::fprintf(
                    stderr,
                    "[cpu][font] frame=%llu width_calls=%llu width_ms=%.3f "
                    "mapping_calls=%llu mapping_ms=%.3f shape_calls=%llu shape_ms=%.3f "
                    "generate_calls=%llu generate_ms=%.3f glyph_misses=%llu glyph_ms=%.3f "
                    "width_fallback=%llu generate_fallback=%llu "
                    "shape_cache_hits=%llu shape_cache_evictions=%llu shape_oversized=%llu\n",
                    static_cast<unsigned long long>(cpu.frame),
                    static_cast<unsigned long long>(font.widths), font.width_ms,
                    static_cast<unsigned long long>(font.mapping), font.mapping_ms,
                    static_cast<unsigned long long>(font.shapes), font.shape_ms,
                    static_cast<unsigned long long>(font.generated), font.generate_ms,
                    static_cast<unsigned long long>(font.glyphs), font.glyph_ms,
                    static_cast<unsigned long long>(font.width_fallback),
                    static_cast<unsigned long long>(font.generate_fallback),
                    static_cast<unsigned long long>(font.cache_hits),
                    static_cast<unsigned long long>(font.cache_evictions),
                    static_cast<unsigned long long>(font.cache_oversized));
        }
#endif
        if (sample.changed || cpu.frame % 30 == 0) {
            std::fprintf(stderr,
                         "[cpu][rml] frame=%llu revision=%llu updates=%u changed=%u "
                         "text_batches=%u text_nodes=%u full=%u reproject=%u text_path=%s "
                         "fallback_node=%u projection_ms=%.3f context_ms=%.3f decorations_ms=%.3f "
                         "intrinsic_ms=%.3f rectangles_ms=%.3f outlines_ms=%.3f "
                         "canvas_ms=%.3f render_ms=%.3f compiled=%u draws=%u triangles=%llu "
                         "clips=%u clip_pairs=%llu clip_ms=%.3f\n",
                         static_cast<unsigned long long>(cpu.frame),
                         static_cast<unsigned long long>(runtime.engine.ui_revision),
                         sample.updates, sample.changed, sample.text_batches, sample.text_nodes,
                         sample.full, sample.reproject, sample.text_path, sample.fallback_node,
                         sample.projection, sample.context, sample.decorations, sample.intrinsic,
                         sample.rectangles, sample.outlines, canvases_finished - started,
                         render_finished - canvases_finished, sample.compiled, sample.draws,
                         static_cast<unsigned long long>(sample.triangles), sample.clips,
                         static_cast<unsigned long long>(sample.clip_pairs), sample.clipping);
            std::fprintf(stderr,
                         "[cpu][rml-resources] frame=%llu compile_ms=%.3f compiled_bytes=%llu "
                         "released_geometry=%u release_geometry_ms=%.3f textures=%u "
                         "texture_bytes=%llu texture_ms=%.3f released_textures=%u "
                         "release_texture_ms=%.3f masks=%u mask_ms=%.3f snapshots=%u "
                         "snapshot_ms=%.3f gradients=%u gradient_ms=%.3f draw_ms=%.3f "
                         "svg_hits=%u svg_misses=%u svg_ms=%.3f\n",
                         static_cast<unsigned long long>(cpu.frame), sample.compile_ms,
                         static_cast<unsigned long long>(sample.compiled_bytes),
                         sample.released_geometry, sample.release_geometry_ms, sample.textures,
                         static_cast<unsigned long long>(sample.texture_bytes), sample.texture_ms,
                         sample.released_textures, sample.release_texture_ms, sample.masks,
                         sample.mask_ms, sample.snapshots, sample.snapshot_ms, sample.gradients,
                         sample.gradient_ms, sample.draw_ms, sample.svg_hits, sample.svg_misses,
                         sample.svg_raster_ms);
            if (sample.decorations >= 2.0) {
                std::fprintf(stderr,
                             "[cpu][rml-decor] frame=%llu targeted=%u full_upd=%u layout_only=%u "
                             "post_ctrl=%u gen_ch=%u wrap_ch=%u bg_ch=%u hover_ms=%.3f "
                             "gen_ms=%.3f wrap_ctrl_ms=%.3f bg_ms=%.3f layout_ms=%.3f "
                             "post_ctrl_ms=%.3f\n",
                             static_cast<unsigned long long>(cpu.frame), sample.targeted_n,
                             sample.full_update_n, sample.layout_only_n, sample.post_ctrl_update_n,
                             sample.gen_changed_n, sample.wrap_changed_n, sample.bg_changed_n,
                             sample.decor_hover, sample.decor_gen, sample.decor_wrap_ctrl,
                             sample.decor_bg, sample.decor_layout, sample.decor_post_ctrl);
            }
        }
        cpu.sample = {};
        ++cpu.frame;
    }
    runtime.render_interface.finish_frame();
    return runtime.render_interface.frame;
}

} // namespace pal
} // namespace bbl
