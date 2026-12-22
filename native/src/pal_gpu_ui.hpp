// The rules both backends' UI compositors share: how a recorded draw's
// scissor meets the frame, and how a segment's draws split into runs.
#pragma once
#include <bblite/features/has_ui.hpp>

#include <bblite/pal.hpp>
#include "pal_gpu_frame.hpp"
#if BBLITE_HAS_UI
#include <bblite/pal_ui.hpp>
#endif

#include <algorithm>
#include <array>
#include <span>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <limits>
#include <optional>
#include <vector>

namespace bbl::pal {

#if BBLITE_HAS_UI
inline constexpr BlendFactors ui_source_over{
    BlendFactor::one,
    BlendFactor::one_minus_src_alpha,
    BlendFactor::one,
    BlendFactor::one_minus_src_alpha,
};

// Premultiplied multiply: S*D + D*(1-As) + S*(1-Ad). Keep Ad intact in
// the first pass, then add the uncovered source and update alpha exactly once.
inline constexpr std::array ui_multiply_blends{
    BlendFactors{BlendFactor::dst, BlendFactor::one_minus_src_alpha, BlendFactor::zero,
                 BlendFactor::one},
    BlendFactors{BlendFactor::one_minus_dst_alpha, BlendFactor::one, BlendFactor::one,
                 BlendFactor::one_minus_src_alpha},
};

template <class Pipeline>
using UiMultiplyPipelines = std::array<Pipeline, ui_multiply_blends.size()>;

template <class Pipeline>
inline std::span<const Pipeline>
ui_composite_passes(const UiLayerComposite& composite, const Pipeline& normal,
                    const UiMultiplyPipelines<Pipeline>& multiply) {
    if (composite.blend == UiBlendMode::Multiply)
        return multiply;
    return {&normal, 1};
}

/** A recorded UI draw's scissor, clamped to the frame it was recorded in. */
struct UiScissorRect {
    int left = 0;
    int top = 0;
    int width = 0;
    int height = 0;
};

/**
 * One recorded UI draw's scissor rectangle, clamped to the frame extent, or
 * nothing for a draw the clamp empties (or that carries no indices). Shared
 * so the two backend compositors cannot drift on how a recorded rectangle
 * meets the surface.
 */
inline std::optional<UiScissorRect> clamped_ui_scissor(const UiRenderDraw& draw,
                                                       std::uint32_t frame_width,
                                                       std::uint32_t frame_height) {
    const int left = std::clamp(draw.scissor_x, 0, static_cast<int>(frame_width));
    const int top = std::clamp(draw.scissor_y, 0, static_cast<int>(frame_height));
    const int right = std::clamp(draw.scissor_x + static_cast<int>(draw.scissor_width), 0,
                                 static_cast<int>(frame_width));
    const int bottom = std::clamp(draw.scissor_y + static_cast<int>(draw.scissor_height), 0,
                                  static_cast<int>(frame_height));
    if (right <= left || bottom <= top || draw.index_count == 0) {
        return std::nullopt;
    }
    return UiScissorRect{left, top, right - left, bottom - top};
}

/**
 * The pixels a layer segment's draws reach: each draw's vertex bounds within its scissor,
 * joined. The segment's composite covers only these.
 */
class UiReachedRect {
public:
    void add(const UiRenderFrame& frame, const UiRenderDraw& draw, const UiScissorRect& scissor) {
        float x0 = std::numeric_limits<float>::max(), y0 = x0;
        float x1 = std::numeric_limits<float>::lowest(), y1 = x1;
        for (std::uint32_t index = draw.first_index; index < draw.first_index + draw.index_count;
             ++index) {
            const UiRenderVertex& vertex = frame.vertices[frame.indices[index]];
            x0 = std::min(x0, vertex.x);
            y0 = std::min(y0, vertex.y);
            x1 = std::max(x1, vertex.x);
            y1 = std::max(y1, vertex.y);
        }
        const int l = std::max(scissor.left, static_cast<int>(std::floor(x0)));
        const int t = std::max(scissor.top, static_cast<int>(std::floor(y0)));
        const int r = std::min(scissor.left + scissor.width, static_cast<int>(std::ceil(x1)));
        const int b = std::min(scissor.top + scissor.height, static_cast<int>(std::ceil(y1)));
        if (r <= l || b <= t)
            return;
        left_ = std::min(left_, l);
        top_ = std::min(top_, t);
        right_ = std::max(right_, r);
        bottom_ = std::max(bottom_, b);
    }
    [[nodiscard]] std::optional<UiScissorRect> rect() const {
        if (right_ <= left_ || bottom_ <= top_)
            return std::nullopt;
        return UiScissorRect{left_, top_, right_ - left_, bottom_ - top_};
    }

private:
    int left_ = std::numeric_limits<int>::max(), top_ = left_;
    int right_ = std::numeric_limits<int>::min(), bottom_ = right_;
};

/** How one run of a segment's draws meets its target. */
enum class UiRunComposition {
    /** Each draw blends straight into the target: a single-sample consumer's, or canvases. */
    blend,
    /** Multisampled over the destination's clear colour, resolved straight into the destination. */
    direct,
    /** Multisampled into the transparent layer, resolved, and composited over the target. */
    layered,
};

/** The runs of one frame per composition. */
struct UiRunCounts {
    std::uint32_t blend = 0, direct = 0, layered = 0;
    bool operator==(const UiRunCounts&) const = default;
};

/**
 * Splits a segment's draws [begin, end) into runs and names how each composes. A multisampled
 * consumer's engine canvas draws (`canvas(index)`) are resolved frames: they blend between the
 * multisampled runs around them. Its first run resolves straight into the destination while
 * `replaceable` (the segment draws into a destination that holds only its clear colour); every
 * other multisampled run goes through the layer.
 */
template <typename Canvas, typename Run>
void for_each_ui_run(std::size_t begin, std::size_t end, bool multisampled, bool replaceable,
                     Canvas&& canvas, UiRunCounts& counts, Run&& run) {
    const auto canvas_draw = [&](std::size_t index) { return multisampled && canvas(index); };
    for (std::size_t first = begin; first < end;) {
        const bool canvases = canvas_draw(first);
        std::size_t last = first + 1;
        while (last < end && canvas_draw(last) == canvases)
            ++last;
        const UiRunComposition composition = !multisampled || canvases ? UiRunComposition::blend
                                             : replaceable             ? UiRunComposition::direct
                                                                       : UiRunComposition::layered;
        ++(composition == UiRunComposition::blend    ? counts.blend
           : composition == UiRunComposition::direct ? counts.direct
                                                     : counts.layered);
        replaceable = false;
        run(first, last, composition);
        first = last;
    }
}

/** The destination history and canvas classification shared by every UI consumer. */
class UiRunPolicy {
public:
    UiRunCounts counts;

    template <typename Textures, typename Run>
    void segment(const UiRenderFrame& frame, std::size_t begin, std::size_t end, bool multisampled,
                 bool root, bool destination_clear, bool external_textures,
                 const Textures& textures, Run&& run) {
        const bool replaceable = destination_clear && root && !destination_drawn_;
        destination_drawn_ |= root;
        for_each_ui_run(
            begin, end, multisampled, replaceable,
            [&](std::size_t index) {
                const auto id = frame.draws[index].texture_id;
                return external_textures && id && !textures.contains(id);
            },
            counts, std::forward<Run>(run));
    }

    void operation(const UiRenderFrame& frame, const UiRenderOperation& operation) {
        destination_drawn_ |= operation.kind == UiRenderOperation::Kind::Backdrop ||
                              (operation.kind == UiRenderOperation::Kind::Composite &&
                               frame.composites[operation.index].destination == 0);
    }

private:
    bool destination_drawn_ = false;
};

struct UiExternalCanvasExtent {
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    bool opaque = false;
};

struct UiCanvasBackdropSource {
    std::size_t backdrop_index = 0;
    std::uint64_t canvas_texture_id = 0;
    std::int32_t offset_x = 0;
    std::int32_t offset_y = 0;
    std::uint32_t source_width = 0;
    std::uint32_t source_height = 0;
};

struct UiOverlayPlan {
    std::size_t prefix_end = 0;
    std::vector<UiCanvasBackdropSource> backdrops;
    std::optional<std::size_t> opaque_full_frame_draw;
};

namespace detail {

struct UiPixelBox {
    int left = 0;
    int top = 0;
    int right = 0;
    int bottom = 0;

    [[nodiscard]] bool empty() const noexcept { return right <= left || bottom <= top; }
    [[nodiscard]] bool overlaps(const UiPixelBox& other) const noexcept {
        return !empty() && !other.empty() && left < other.right && other.left < right &&
               top < other.bottom && other.top < bottom;
    }
    [[nodiscard]] bool contains(const UiPixelBox& other) const noexcept {
        return !empty() && !other.empty() && left <= other.left && top <= other.top &&
               right >= other.right && bottom >= other.bottom;
    }
};

struct UiVertexMinMax {
    float min_x = 0.0f;
    float min_y = 0.0f;
    float max_x = 0.0f;
    float max_y = 0.0f;
};

inline std::optional<UiVertexMinMax>
ui_indexed_vertex_minmax(const UiRenderFrame& frame, std::uint32_t first_index,
                         std::uint32_t index_count, bool require_opaque_white = false) noexcept {
    if (index_count == 0 || first_index > frame.indices.size() ||
        index_count > frame.indices.size() - first_index)
        return std::nullopt;
    float min_x = std::numeric_limits<float>::infinity();
    float min_y = std::numeric_limits<float>::infinity();
    float max_x = -std::numeric_limits<float>::infinity();
    float max_y = -std::numeric_limits<float>::infinity();
    for (std::uint32_t i = 0; i < index_count; ++i) {
        const std::uint32_t vi = frame.indices[first_index + i];
        if (vi >= frame.vertices.size())
            return std::nullopt;
        const UiRenderVertex& v = frame.vertices[vi];
        if (!std::isfinite(v.x) || !std::isfinite(v.y))
            return std::nullopt;
        if (require_opaque_white && (v.red != 255 || v.green != 255 || v.blue != 255 ||
                                     v.alpha != 255 || !std::isfinite(v.u) || !std::isfinite(v.v)))
            return std::nullopt;
        min_x = std::min(min_x, v.x);
        min_y = std::min(min_y, v.y);
        max_x = std::max(max_x, v.x);
        max_y = std::max(max_y, v.y);
    }
    return UiVertexMinMax{min_x, min_y, max_x, max_y};
}

/** The bounds rounded to whole pixels, when every edge already sits on one. */
inline std::optional<UiVertexMinMax> snapped_pixel_rect(const UiVertexMinMax& bounds) noexcept {
    const UiVertexMinMax snapped{std::round(bounds.min_x), std::round(bounds.min_y),
                                 std::round(bounds.max_x), std::round(bounds.max_y)};
    if (std::abs(bounds.min_x - snapped.min_x) > 1e-3f ||
        std::abs(bounds.min_y - snapped.min_y) > 1e-3f ||
        std::abs(bounds.max_x - snapped.max_x) > 1e-3f ||
        std::abs(bounds.max_y - snapped.max_y) > 1e-3f)
        return std::nullopt;
    return snapped;
}

inline std::optional<UiPixelBox> ui_indexed_vertex_box(const UiRenderFrame& frame,
                                                       std::uint32_t first_index,
                                                       std::uint32_t index_count) noexcept {
    const auto bounds = ui_indexed_vertex_minmax(frame, first_index, index_count);
    if (!bounds)
        return std::nullopt;
    const auto clamped = [](double value, std::uint32_t limit) noexcept {
        return static_cast<int>(std::clamp(value, 0.0, static_cast<double>(limit)));
    };
    return UiPixelBox{clamped(std::floor(bounds->min_x), frame.width),
                      clamped(std::floor(bounds->min_y), frame.height),
                      clamped(std::ceil(bounds->max_x), frame.width),
                      clamped(std::ceil(bounds->max_y), frame.height)};
}

inline std::optional<UiPixelBox> ui_draw_clipped_box(const UiRenderFrame& frame,
                                                     const UiRenderDraw& draw) noexcept {
    const std::optional<UiScissorRect> scissor =
        clamped_ui_scissor(draw, frame.width, frame.height);
    if (!scissor)
        return UiPixelBox{};
    const auto bounds = ui_indexed_vertex_box(frame, draw.first_index, draw.index_count);
    if (!bounds)
        return std::nullopt;
    return UiPixelBox{std::max(bounds->left, scissor->left), std::max(bounds->top, scissor->top),
                      std::min(bounds->right, scissor->left + scissor->width),
                      std::min(bounds->bottom, scissor->top + scissor->height)};
}

struct UiDirectCanvasQuad {
    UiPixelBox clipped{};
    std::int32_t offset_x = 0;
    std::int32_t offset_y = 0;
    UiExternalCanvasExtent extent{};
    bool valid_1to1 = false;
};

inline UiDirectCanvasQuad
classify_direct_canvas_draw(const UiRenderFrame& frame, const UiRenderDraw& draw,
                            std::optional<UiExternalCanvasExtent> extent) noexcept {
    UiDirectCanvasQuad out{};
    const auto clipped = ui_draw_clipped_box(frame, draw);
    if (!clipped)
        return out;
    out.clipped = *clipped;
    if (!extent || extent->width == 0 || extent->height == 0 || draw.index_count != 6)
        return out;
    const auto bounds = ui_indexed_vertex_minmax(frame, draw.first_index, draw.index_count, true);
    if (!bounds)
        return out;
    const auto snapped = snapped_pixel_rect(*bounds);
    if (!snapped)
        return out;
    const float rx0 = snapped->min_x, ry0 = snapped->min_y;
    const float rx1 = snapped->max_x, ry1 = snapped->max_y;
    const auto min_i32 = static_cast<double>(std::numeric_limits<std::int32_t>::min());
    const auto max_i32 = static_cast<double>(std::numeric_limits<std::int32_t>::max());
    if (static_cast<double>(rx0) < min_i32 || static_cast<double>(rx0) > max_i32 ||
        static_cast<double>(ry0) < min_i32 || static_cast<double>(ry0) > max_i32)
        return out;
    const auto width = static_cast<double>(rx1) - static_cast<double>(rx0);
    const auto height = static_cast<double>(ry1) - static_cast<double>(ry0);
    if (width != static_cast<double>(extent->width) ||
        height != static_cast<double>(extent->height))
        return out;
    const float inv_w = 1.0f / static_cast<float>(extent->width);
    const float inv_h = 1.0f / static_cast<float>(extent->height);
    for (std::uint32_t i = 0; i < draw.index_count; ++i) {
        const UiRenderVertex& v = frame.vertices[frame.indices[draw.first_index + i]];
        const float expected_u = (v.x - rx0) * inv_w;
        const float expected_v = (v.y - ry0) * inv_h;
        if (std::abs(v.u - expected_u) > 1e-4f || std::abs(v.v - expected_v) > 1e-4f)
            return out;
    }
    out.offset_x = static_cast<std::int32_t>(rx0);
    out.offset_y = static_cast<std::int32_t>(ry0);
    out.extent = *extent;
    out.valid_1to1 = true;
    return out;
}

inline bool is_axis_aligned_rect_draw(const UiRenderFrame& frame,
                                      const UiRenderDraw& draw) noexcept {
    if (draw.index_count != 6)
        return false;
    const auto bounds = ui_indexed_vertex_minmax(frame, draw.first_index, draw.index_count);
    if (!bounds)
        return false;
    const auto snapped = snapped_pixel_rect(*bounds);
    if (!snapped)
        return false;
    const float rx0 = snapped->min_x, ry0 = snapped->min_y;
    const float rx1 = snapped->max_x, ry1 = snapped->max_y;
    for (std::uint32_t i = 0; i < draw.index_count; ++i) {
        const UiRenderVertex& v = frame.vertices[frame.indices[draw.first_index + i]];
        const bool on_x = std::abs(v.x - rx0) <= 1e-3f || std::abs(v.x - rx1) <= 1e-3f;
        const bool on_y = std::abs(v.y - ry0) <= 1e-3f || std::abs(v.y - ry1) <= 1e-3f;
        if (!on_x || !on_y)
            return false;
    }
    return true;
}

} // namespace detail

/**
 * Plan a retained premultiplied overlay texture above leading external canvas
 * draws on layer 0 (and any preceding axis-aligned layer-0 background quads).
 * When `external_extent` supplies 1:1 external canvas extents, mutually
 * disjoint backdrops whose layer-0 region beneath them contains only an
 * unobstructed 1:1 external canvas draw can sample that canvas directly
 * without an intermediate full-frame composition surface or swapchain blit.
 */
template <typename IsExternal, typename ExternalExtent>
std::optional<UiOverlayPlan> ui_overlay_plan(const UiRenderFrame& frame, IsExternal&& is_external,
                                             ExternalExtent&& external_extent) {
    if (frame.composite_first_index >= frame.indices.size())
        return std::nullopt;
    if (std::any_of(frame.composites.begin(), frame.composites.end(), [](const auto& composite) {
            return composite.reads_layer(0) ||
                   (composite.destination == 0 && composite.blend != UiBlendMode::Normal);
        }))
        return std::nullopt;
    std::size_t first_ext = frame.draws.size();
    std::size_t last_ext = 0;
    for (std::size_t i = 0; i < frame.draws.size(); ++i) {
        if (is_external(frame.draws[i])) {
            if (first_ext == frame.draws.size())
                first_ext = i;
            last_ext = i;
        }
    }
    if (first_ext == frame.draws.size())
        return std::nullopt;
    const std::size_t prefix_end = last_ext + 1;
    if (prefix_end >= frame.draws.size())
        return std::nullopt;
    for (std::size_t i = 0; i < prefix_end; ++i) {
        const UiRenderDraw& draw = frame.draws[i];
        if (draw.layer != 0)
            return std::nullopt;
        if (!is_external(draw)) {
            if (draw.texture_id != 0 || !detail::is_axis_aligned_rect_draw(frame, draw))
                return std::nullopt;
        }
    }
    if (std::any_of(frame.operations.begin(), frame.operations.end(),
                    [&](const UiRenderOperation& op) {
                        return op.before_draw < prefix_end &&
                               op.kind != UiRenderOperation::Kind::ResetLayer;
                    }))
        return std::nullopt;
    const auto is_full_frame_opaque = [&](const detail::UiDirectCanvasQuad& quad) noexcept {
        return quad.valid_1to1 && quad.extent.opaque && quad.clipped.left == 0 &&
               quad.clipped.top == 0 && quad.clipped.right == static_cast<int>(frame.width) &&
               quad.clipped.bottom == static_cast<int>(frame.height);
    };
    if (frame.backdrops.empty()) {
        std::optional<std::size_t> opaque_draw;
        for (std::size_t i = 0; i < prefix_end; ++i) {
            const UiRenderDraw& draw = frame.draws[i];
            if (!is_external(draw))
                continue;
            const detail::UiDirectCanvasQuad quad =
                detail::classify_direct_canvas_draw(frame, draw, external_extent(draw.texture_id));
            if (is_full_frame_opaque(quad))
                opaque_draw = i;
        }
        return UiOverlayPlan{prefix_end, {}, opaque_draw};
    }

    std::optional<std::size_t> opaque_draw;
    std::vector<detail::UiDirectCanvasQuad> prefix_quads;
    prefix_quads.reserve(prefix_end);
    for (std::size_t i = 0; i < prefix_end; ++i) {
        const UiRenderDraw& draw = frame.draws[i];
        if (is_external(draw)) {
            prefix_quads.push_back(
                detail::classify_direct_canvas_draw(frame, draw, external_extent(draw.texture_id)));
            if (is_full_frame_opaque(prefix_quads.back()))
                opaque_draw = i;
        } else {
            const auto box = detail::ui_draw_clipped_box(frame, draw);
            if (!box)
                return std::nullopt;
            detail::UiDirectCanvasQuad non_ext{};
            non_ext.clipped = *box;
            prefix_quads.push_back(non_ext);
        }
    }

    UiOverlayPlan plan{prefix_end, {}, opaque_draw};
    plan.backdrops.reserve(frame.backdrops.size());
    std::vector<detail::UiPixelBox> prior_backdrop_boxes;
    prior_backdrop_boxes.reserve(frame.backdrops.size());
    for (std::size_t op_i = 0; op_i < frame.operations.size(); ++op_i) {
        const UiRenderOperation& op = frame.operations[op_i];
        if (op.kind != UiRenderOperation::Kind::Backdrop)
            continue;
        if (op.index >= frame.backdrops.size())
            return std::nullopt;
        const UiBackdrop& backdrop = frame.backdrops[op.index];
        if (backdrop.width == 0 || backdrop.height == 0 || backdrop.left < 0 || backdrop.top < 0)
            return std::nullopt;
        const detail::UiPixelBox box{backdrop.left, backdrop.top,
                                     backdrop.left + static_cast<int>(backdrop.width),
                                     backdrop.top + static_cast<int>(backdrop.height)};
        // Find the topmost leading external canvas draw that intersects `box`;
        // it must be a 1:1 opaque untinted canvas completely covering `box`.
        std::optional<std::size_t> canvas_draw_index;
        for (std::size_t c = prefix_end; c-- > 0;) {
            if (!prefix_quads[c].clipped.overlaps(box))
                continue;
            canvas_draw_index = c;
            break;
        }
        if (!canvas_draw_index)
            return std::nullopt;
        const detail::UiDirectCanvasQuad& quad = prefix_quads[*canvas_draw_index];
        if (!quad.valid_1to1 || !quad.extent.opaque || !quad.clipped.contains(box))
            return std::nullopt;
        const std::int64_t rel_x = static_cast<std::int64_t>(backdrop.left) - quad.offset_x;
        const std::int64_t rel_y = static_cast<std::int64_t>(backdrop.top) - quad.offset_y;
        if (rel_x < 0 || rel_y < 0 ||
            rel_x + static_cast<std::int64_t>(backdrop.width) > quad.extent.width ||
            rel_y + static_cast<std::int64_t>(backdrop.height) > quad.extent.height)
            return std::nullopt;
        for (const detail::UiPixelBox& prev : prior_backdrop_boxes) {
            if (prev.overlaps(box))
                return std::nullopt;
        }
        // Any non-external layer-0 draw preceding this backdrop must not overlap `box`.
        const std::size_t draw_limit = std::min<std::size_t>(op.before_draw, frame.draws.size());
        for (std::size_t d = prefix_end; d < draw_limit; ++d) {
            const UiRenderDraw& draw = frame.draws[d];
            if (draw.layer != 0)
                continue;
            const auto draw_box = detail::ui_draw_clipped_box(frame, draw);
            if (!draw_box || draw_box->overlaps(box))
                return std::nullopt;
        }
        // Any layer-0 composite preceding this backdrop must not overlap `box`.
        for (std::size_t prev_op = 0; prev_op < op_i; ++prev_op) {
            const UiRenderOperation& prior = frame.operations[prev_op];
            if (prior.kind != UiRenderOperation::Kind::Composite)
                continue;
            if (prior.index >= frame.composites.size())
                return std::nullopt;
            const UiLayerComposite& comp = frame.composites[prior.index];
            if (comp.destination != 0)
                continue;
            const auto comp_box =
                detail::ui_indexed_vertex_box(frame, comp.first_index, comp.index_count);
            if (!comp_box || comp_box->overlaps(box))
                return std::nullopt;
        }
        prior_backdrop_boxes.push_back(box);
        plan.backdrops.push_back(UiCanvasBackdropSource{
            op.index, frame.draws[*canvas_draw_index].texture_id, quad.offset_x, quad.offset_y,
            quad.extent.width, quad.extent.height});
    }
    return plan;
}

/**
 * Leading prefix of external canvas draws on layer 0 when the remaining UI
 * draws can be retained in a premultiplied overlay texture: nothing reads layer
 * 0 (no backdrops, Difference, or Multiply composites into layer 0) and no
 * external canvas draw or operation precedes the overlay.
 */
template <typename Textures>
std::optional<std::size_t> ui_overlay_prefix_end(const UiRenderFrame& frame,
                                                 const Textures& owned_textures) {
    if (ui_frame_reads_target(frame))
        return std::nullopt;
    const auto plan = ui_overlay_plan(
        frame,
        [&](const UiRenderDraw& draw) {
            return draw.texture_id && !owned_textures.contains(draw.texture_id);
        },
        [](std::uint64_t) -> std::optional<UiExternalCanvasExtent> { return std::nullopt; });
    return plan ? std::optional<std::size_t>{plan->prefix_end} : std::nullopt;
}

/** Orthographic projection mapping pixel coordinates [0, width] x [0, height] to clip space. */
inline std::array<float, 16> ui_ortho_projection(std::uint32_t width, std::uint32_t height) {
    return {2.0f / width, 0, 0, 0, 0, -2.0f / height, 0, 0, 0, 0, .0001f, 0, -1, 1, 0, 1};
}

/** Backend-independent target/resolve and clear choice for one run. */
template <typename Target, typename Color> struct UiRunTargets {
    Target draw{}, resolve{};
    std::optional<Color> clear;
};

template <typename Target, typename Color>
UiRunTargets<Target, Color> ui_run_targets(UiRunComposition composition, Target destination,
                                           Target layer, Target multisample,
                                           std::optional<Color> destination_clear) {
    if (composition == UiRunComposition::blend)
        return {destination, {}, {}};
    const bool layered = composition == UiRunComposition::layered;
    const Target resolved = layered ? layer : destination;
    return {multisample ? multisample : resolved, multisample ? resolved : Target{},
            layered ? Color{} : destination_clear};
}

/**
 * BBLITE_MEM_PROFILE=1: one line per page UI target a compositor allocates, and one per frame
 * whose runs compose differently from the frame before, so a run reports what its paths hold.
 */
class UiTargetProfile {
public:
    explicit UiTargetProfile(const char* backend) : backend_(backend) {}
    void allocated(const char* target, std::uint32_t width, std::uint32_t height,
                   std::uint32_t samples, std::uint32_t texel_bytes) const {
        if (enabled_)
            std::fprintf(stderr,
                         "[mem][ui-target] backend=%s target=%s width=%u height=%u samples=%u "
                         "bytes=%llu\n",
                         backend_, target, width, height, samples,
                         static_cast<unsigned long long>(width) * height * samples * texel_bytes);
    }
    void composed(const UiRunCounts& counts) {
        if (!enabled_ || last_ == counts)
            return;
        last_ = counts;
        std::fprintf(stderr, "[mem][ui-runs] backend=%s blend=%u direct=%u layered=%u\n", backend_,
                     counts.blend, counts.direct, counts.layered);
    }

private:
    const char* backend_;
    bool enabled_ = MemoryProfile::enabled();
    std::optional<UiRunCounts> last_;
};
#endif

} // namespace bbl::pal
