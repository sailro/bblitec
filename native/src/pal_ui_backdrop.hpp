#pragma once

#include <bblite/pal_ui.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <span>
#include <vector>

namespace bbl::pal {

template <class Pair, class Snapshot, class Blur>
void sync_ui_backdrop_targets(Pair& pair, const UiBackdrop& backdrop, bool has_snapshot,
                              bool has_blur, Snapshot&& snapshot, Blur&& blur) {
    if (!has_snapshot || pair.source_width != backdrop.width ||
        pair.source_height != backdrop.height) {
        snapshot(backdrop.width, backdrop.height);
        pair.source_width = backdrop.width;
        pair.source_height = backdrop.height;
    }
    if (!has_blur || pair.blur_width != backdrop.blur_width ||
        pair.blur_height != backdrop.blur_height) {
        blur(backdrop.blur_width, backdrop.blur_height);
        pair.blur_width = backdrop.blur_width;
        pair.blur_height = backdrop.blur_height;
    }
}

enum class UiBackdropSurface : std::size_t { target, snapshot, first, second };
struct UiBackdropDraw {
    UiBackdropSurface output, input;
    std::uint32_t first, count;
};
inline std::array<UiBackdropDraw, 4> ui_backdrop_draw_plan(const UiBackdrop& backdrop) {
    using Surface = UiBackdropSurface;
    return {
        {{Surface::first, Surface::snapshot, backdrop.sample_index, UiBackdrop::sample_index_count},
         {Surface::second, Surface::first, backdrop.horizontal_index(),
          backdrop.kernel_index_count},
         {Surface::first, Surface::second, backdrop.vertical_index(), backdrop.kernel_index_count},
         {Surface::target, Surface::first, backdrop.composite_index(),
          backdrop.composite_index_count}}};
}

using UiClipPoint = std::array<float, 2>;
using UiClipTriangle = std::array<UiClipPoint, 3>;

inline float ui_clip_side(UiClipPoint a, UiClipPoint b, UiClipPoint p) {
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

/** Clip one convex polygon against an oriented half-plane. */
inline void clip_ui_polygon(const std::vector<UiClipPoint>& polygon, UiClipPoint a, UiClipPoint b,
                            float sign, std::vector<UiClipPoint>& result) {
    result.clear();
    if (polygon.empty())
        return;
    auto previous = polygon.back();
    float previous_side = sign * ui_clip_side(a, b, previous);
    for (const auto point : polygon) {
        const float side = sign * ui_clip_side(a, b, point);
        if ((side >= 0) != (previous_side >= 0)) {
            const float amount = previous_side / (previous_side - side);
            result.push_back({previous[0] + amount * (point[0] - previous[0]),
                              previous[1] + amount * (point[1] - previous[1])});
        }
        if (side >= 0)
            result.push_back(point);
        previous = point;
        previous_side = side;
    }
}

inline void triangulate_ui_polygon(std::vector<UiClipTriangle>& result,
                                   const std::vector<UiClipPoint>& polygon) {
    for (std::size_t i = 2; i < polygon.size(); ++i) {
        const auto a = polygon[0], b = polygon[i - 1], c = polygon[i];
        const float longest =
            std::max({std::hypot(a[0] - b[0], a[1] - b[1]), std::hypot(a[0] - c[0], a[1] - c[1]),
                      std::hypot(b[0] - c[0], b[1] - c[1])});
        // Subtracting adjacent mask triangles can leave a roundoff sliver on
        // their shared edge. It has no pixel coverage but may hit an exact
        // sample location unless rejected by a distance-based tolerance.
        if (std::abs(ui_clip_side(a, b, c)) > longest * .0001f)
            result.push_back({a, b, c});
    }
}

struct UiClipScratch {
    std::vector<UiClipPoint> polygon, clipped;

    UiClipScratch() {
        polygon.reserve(8);
        clipped.reserve(8);
    }
};

struct UiClipBox {
    float min_x = INFINITY, min_y = INFINITY, max_x = -INFINITY, max_y = -INFINITY;

    [[nodiscard]] bool empty() const noexcept { return max_x < min_x || max_y < min_y; }
    [[nodiscard]] bool non_degenerate() const noexcept { return max_x > min_x && max_y > min_y; }
    [[nodiscard]] float area() const noexcept {
        return non_degenerate() ? (max_x - min_x) * (max_y - min_y) : 0.0f;
    }
    [[nodiscard]] bool overlaps(const UiClipBox& other) const noexcept {
        // Touching bounds still pass through the existing clipping tolerances.
        return !(max_x < other.min_x || other.max_x < min_x || max_y < other.min_y ||
                 other.max_y < min_y);
    }
    [[nodiscard]] bool contains(const UiClipBox& other) const noexcept {
        return non_degenerate() && !other.empty() && min_x <= other.min_x && other.max_x <= max_x &&
               min_y <= other.min_y && other.max_y <= max_y;
    }
    [[nodiscard]] UiClipBox intersect(const UiClipBox& other) const noexcept {
        if (empty() || other.empty())
            return {};
        const float ix0 = std::max(min_x, other.min_x);
        const float iy0 = std::max(min_y, other.min_y);
        const float ix1 = std::min(max_x, other.max_x);
        const float iy1 = std::min(max_y, other.max_y);
        if (ix1 <= ix0 || iy1 <= iy0)
            return {};
        return {ix0, iy0, ix1, iy1};
    }
    void include(const UiClipBox& other) noexcept {
        min_x = std::min(min_x, other.min_x);
        min_y = std::min(min_y, other.min_y);
        max_x = std::max(max_x, other.max_x);
        max_y = std::max(max_y, other.max_y);
    }
};

inline UiClipBox ui_clip_triangle_box(const UiClipTriangle& t) noexcept {
    return {std::min(std::min(t[0][0], t[1][0]), t[2][0]),
            std::min(std::min(t[0][1], t[1][1]), t[2][1]),
            std::max(std::max(t[0][0], t[1][0]), t[2][0]),
            std::max(std::max(t[0][1], t[1][1]), t[2][1])};
}

/**
 * Exact interior rectangles proven to be 100% covered by a triangulated clip mask.
 * Two rectangles let a rounded-rect mask cover both its horizontal and vertical bars,
 * allowing any draw that does not touch the four rounded corners to bypass triangle clipping.
 */
struct UiClipMaskInfo {
    std::array<UiClipBox, 2> inner_rects{};
    bool is_exact_rect = false;

    [[nodiscard]] bool contains(const UiClipBox& box) const noexcept {
        return inner_rects[0].contains(box) || inner_rects[1].contains(box);
    }
};

inline bool ui_clip_pair_is_axis_aligned_rect(const UiClipTriangle& a, const UiClipTriangle& b,
                                              UiClipBox& out_box) noexcept {
    UiClipBox box = ui_clip_triangle_box(a);
    box.include(ui_clip_triangle_box(b));
    if (!box.non_degenerate())
        return false;
    const auto corner_mask = [&](const UiClipTriangle& t) noexcept -> int {
        int mask = 0;
        for (const auto& p : t) {
            const bool right = p[0] == box.max_x;
            const bool left = p[0] == box.min_x;
            const bool bottom = p[1] == box.max_y;
            const bool top = p[1] == box.min_y;
            if ((!left && !right) || (!top && !bottom))
                return 0;
            const int bit = (right ? 1 : 0) | (bottom ? 2 : 0);
            mask |= (1 << bit);
        }
        return mask;
    };
    const int ma = corner_mask(a);
    const int mb = corner_mask(b);
    // Each triangle must hit 3 distinct corners, and their missing corners must be opposite
    // (0 vs 3 or 1 vs 2) so they share a diagonal and tile the exact rectangle without overlap.
    const int missing_a = (~ma) & 0xF;
    const int missing_b = (~mb) & 0xF;
    if ((missing_a != 1 && missing_a != 2 && missing_a != 4 && missing_a != 8) ||
        (missing_b != 1 && missing_b != 2 && missing_b != 4 && missing_b != 8))
        return false;
    const int idx_a = missing_a == 1 ? 0 : missing_a == 2 ? 1 : missing_a == 4 ? 2 : 3;
    const int idx_b = missing_b == 1 ? 0 : missing_b == 2 ? 1 : missing_b == 4 ? 2 : 3;
    if ((idx_a ^ idx_b) != 3)
        return false;
    out_box = box;
    return true;
}

inline UiClipMaskInfo ui_clip_mask_info(std::span<const UiClipTriangle> mask,
                                        const UiClipBox& bounds) {
    UiClipMaskInfo info;
    if (mask.size() < 2 || !bounds.non_degenerate())
        return info;
    std::vector<UiClipBox> rects;
    rects.reserve(mask.size() / 2);
    for (std::size_t i = 0; i + 1 < mask.size();) {
        UiClipBox rect;
        if (ui_clip_pair_is_axis_aligned_rect(mask[i], mask[i + 1], rect)) {
            rects.push_back(rect);
            i += 2;
        } else {
            ++i;
        }
    }
    if (rects.empty())
        return info;
    // Build merged candidates along Y (same X span) and along X (same Y span) independently so
    // a rounded rectangle's center + top/bottom and center + left/right both form maximal bars.
    auto merge_pass = [](std::vector<UiClipBox> list, bool merge_y_first) {
        for (int pass = 0; pass < 2; ++pass) {
            const bool along_y = (pass == 0) == merge_y_first;
            bool progress = true;
            while (progress) {
                progress = false;
                for (std::size_t i = 0; i < list.size(); ++i) {
                    for (std::size_t j = i + 1; j < list.size();) {
                        bool merged = false;
                        if (along_y && list[i].min_x == list[j].min_x &&
                            list[i].max_x == list[j].max_x && list[i].min_y <= list[j].max_y &&
                            list[j].min_y <= list[i].max_y) {
                            list[i].min_y = std::min(list[i].min_y, list[j].min_y);
                            list[i].max_y = std::max(list[i].max_y, list[j].max_y);
                            merged = true;
                        } else if (!along_y && list[i].min_y == list[j].min_y &&
                                   list[i].max_y == list[j].max_y &&
                                   list[i].min_x <= list[j].max_x &&
                                   list[j].min_x <= list[i].max_x) {
                            list[i].min_x = std::min(list[i].min_x, list[j].min_x);
                            list[i].max_x = std::max(list[i].max_x, list[j].max_x);
                            merged = true;
                        }
                        if (merged) {
                            list.erase(list.begin() + static_cast<std::ptrdiff_t>(j));
                            progress = true;
                        } else {
                            ++j;
                        }
                    }
                }
            }
        }
        UiClipBox best;
        float best_area = 0.0f;
        for (const auto& r : list) {
            if (const float a = r.area(); a > best_area) {
                best_area = a;
                best = r;
            }
        }
        return best;
    };
    const UiClipBox best_v = merge_pass(rects, true);
    const UiClipBox best_h = merge_pass(rects, false);
    if (best_v.area() >= best_h.area()) {
        info.inner_rects[0] = best_v;
        if (best_h.non_degenerate() && !best_v.contains(best_h))
            info.inner_rects[1] = best_h;
    } else {
        info.inner_rects[0] = best_h;
        if (best_v.non_degenerate() && !best_h.contains(best_v))
            info.inner_rects[1] = best_v;
    }
    info.is_exact_rect = info.inner_rects[0].min_x == bounds.min_x &&
                         info.inner_rects[0].min_y == bounds.min_y &&
                         info.inner_rects[0].max_x == bounds.max_x &&
                         info.inner_rects[0].max_y == bounds.max_y;
    return info;
}

inline std::vector<UiClipTriangle> ui_clip_rect_triangles(const UiClipBox& box) {
    if (!box.non_degenerate())
        return {};
    const UiClipPoint tl{box.min_x, box.min_y};
    const UiClipPoint tr{box.max_x, box.min_y};
    const UiClipPoint br{box.max_x, box.max_y};
    const UiClipPoint bl{box.min_x, box.max_y};
    return {{{tl, tr, br}}, {{tl, br, bl}}};
}

inline UiClipMaskInfo ui_clip_intersect_info(const UiClipMaskInfo& a,
                                             const UiClipMaskInfo& b) noexcept {
    std::array<UiClipBox, 4> candidates{};
    std::size_t count = 0;
    for (const auto& ra : a.inner_rects) {
        if (!ra.non_degenerate())
            continue;
        for (const auto& rb : b.inner_rects) {
            if (!rb.non_degenerate())
                continue;
            const UiClipBox inter = ra.intersect(rb);
            if (inter.non_degenerate())
                candidates[count++] = inter;
        }
    }
    std::sort(candidates.begin(), candidates.begin() + static_cast<std::ptrdiff_t>(count),
              [](const UiClipBox& x, const UiClipBox& y) { return x.area() > y.area(); });
    UiClipMaskInfo out;
    if (count > 0)
        out.inner_rects[0] = candidates[0];
    for (std::size_t i = 1; i < count; ++i) {
        if (!out.inner_rects[0].contains(candidates[i])) {
            out.inner_rects[1] = candidates[i];
            break;
        }
    }
    return out;
}

inline UiClipBox ui_clip_mask_boxes(std::span<const UiClipTriangle> mask,
                                    std::vector<UiClipBox>& boxes) {
    boxes.clear();
    boxes.reserve(mask.size());
    UiClipBox bounds;
    for (const auto& t : mask) {
        const UiClipBox box = ui_clip_triangle_box(t);
        boxes.push_back(box);
        bounds.include(box);
    }
    return bounds;
}

inline bool ui_clip_triangles_overlap(const UiClipTriangle& a, const UiClipTriangle& b) {
    return ui_clip_triangle_box(a).overlaps(ui_clip_triangle_box(b));
}

inline void append_ui_triangle_intersection(std::vector<UiClipTriangle>& result,
                                            const UiClipTriangle& a, const UiClipTriangle& b,
                                            UiClipScratch& scratch) {
    const float orientation = ui_clip_side(b[0], b[1], b[2]);
    if (std::abs(orientation) < 1e-6f)
        return;
    const float sign = orientation > 0 ? 1.f : -1.f;
    scratch.polygon.assign(a.begin(), a.end());
    for (std::size_t edge = 0; edge < 3 && !scratch.polygon.empty(); ++edge) {
        clip_ui_polygon(scratch.polygon, b[edge], b[(edge + 1) % 3], sign, scratch.clipped);
        scratch.polygon.swap(scratch.clipped);
    }
    triangulate_ui_polygon(result, scratch.polygon);
}

inline void append_ui_mask_intersection(std::vector<UiClipTriangle>& result,
                                        std::span<const UiClipTriangle> left,
                                        std::span<const UiClipTriangle> right,
                                        UiClipScratch& scratch) {
    for (const auto& a : left)
        for (const auto& b : right) {
            if (!ui_clip_triangles_overlap(a, b))
                continue;
            append_ui_triangle_intersection(result, a, b, scratch);
        }
}

/** Intersect triangulated masks without assuming a particular DOM box shape. */
inline std::vector<UiClipTriangle> intersect_ui_masks(const std::vector<UiClipTriangle>& left,
                                                      const std::vector<UiClipTriangle>& right) {
    std::vector<UiClipTriangle> result;
    UiClipScratch scratch;
    append_ui_mask_intersection(result, left, right, scratch);
    return result;
}

/** Subtract each mask triangle, retaining disjoint outside pieces at each edge. */
inline std::vector<UiClipTriangle> subtract_ui_masks(std::vector<UiClipTriangle> left,
                                                     const std::vector<UiClipTriangle>& right) {
    UiClipScratch scratch;
    std::vector<UiClipTriangle> remaining;
    bool filtered = false;
    for (const auto& b : right) {
        const float orientation = ui_clip_side(b[0], b[1], b[2]);
        if (std::abs(orientation) < 1e-6f)
            continue;
        const float sign = orientation > 0 ? 1.f : -1.f;
        remaining.clear();
        remaining.reserve(left.size());
        for (const auto& a : left) {
            bool whole = true;
            for (std::size_t edge = 0; edge < 3; ++edge) {
                const auto p = b[edge], q = b[(edge + 1) % 3];
                if (whole) {
                    // A separating edge preserves an uncut triangle. Once an edge cuts it,
                    // keep the exact order of the outside pieces, even for disjoint masks.
                    const float x = sign * ui_clip_side(p, q, a[0]);
                    const float y = sign * ui_clip_side(p, q, a[1]);
                    const float z = sign * ui_clip_side(p, q, a[2]);
                    if (x > 0 && y > 0 && z > 0)
                        continue;
                    // Only previous passes have already applied the sliver tolerance.
                    if (filtered && x < 0 && y < 0 && z < 0) {
                        remaining.push_back(a);
                        break;
                    }
                    scratch.polygon.assign(a.begin(), a.end());
                    whole = false;
                }
                clip_ui_polygon(scratch.polygon, p, q, -sign, scratch.clipped);
                triangulate_ui_polygon(remaining, scratch.clipped);
                clip_ui_polygon(scratch.polygon, p, q, sign, scratch.clipped);
                scratch.polygon.swap(scratch.clipped);
                if (scratch.polygon.empty())
                    break;
            }
        }
        left.swap(remaining);
        filtered = true;
    }
    return left;
}

inline void append_interpolated_ui_pieces(std::vector<UiRenderVertex>& vertices,
                                          const std::array<UiRenderVertex, 3>& source,
                                          const UiClipTriangle& triangle, float area,
                                          std::span<const UiClipTriangle> pieces) {
    for (const auto& piece : pieces)
        for (const auto point : piece) {
            const float a = ui_clip_side(triangle[1], triangle[2], point) / area;
            const float b = ui_clip_side(triangle[2], triangle[0], point) / area;
            const float c = 1 - a - b;
            const auto number = [&](auto field) {
                return a * (source[0].*field) + b * (source[1].*field) + c * (source[2].*field);
            };
            const auto color = [&](auto field) {
                return static_cast<std::uint8_t>(std::clamp(std::lround(number(field)), 0l, 255l));
            };
            vertices.push_back({point[0], point[1], color(&UiRenderVertex::red),
                                color(&UiRenderVertex::green), color(&UiRenderVertex::blue),
                                color(&UiRenderVertex::alpha), number(&UiRenderVertex::u),
                                number(&UiRenderVertex::v)});
        }
}

/**
 * Clip one recorded triangle to `mask`, appending each piece's vertices with
 * the triangle's attributes interpolated at its corners.
 */
inline void append_clipped_ui_triangle(std::vector<UiRenderVertex>& vertices,
                                       const std::array<UiRenderVertex, 3>& source,
                                       const std::vector<UiClipTriangle>& mask,
                                       std::vector<UiClipTriangle>& pieces,
                                       UiClipScratch& scratch) {
    const UiClipTriangle triangle{
        {{source[0].x, source[0].y}, {source[1].x, source[1].y}, {source[2].x, source[2].y}}};
    const float area = ui_clip_side(triangle[0], triangle[1], triangle[2]);
    if (std::abs(area) < 1e-6f)
        return;
    pieces.clear();
    append_ui_mask_intersection(pieces, std::span(&triangle, 1), mask, scratch);
    append_interpolated_ui_pieces(vertices, source, triangle, area, pieces);
}

inline std::array<UiRenderVertex, 3> recorded_ui_triangle(const UiRenderFrame& frame,
                                                          std::size_t first) {
    return {frame.vertices.at(frame.indices[first]), frame.vertices.at(frame.indices[first + 1]),
            frame.vertices.at(frame.indices[first + 2])};
}

/** Preserve attributes when a recorded draw is clipped to the same mask as composites. */
inline void clip_ui_geometry_indexed(UiRenderFrame& frame, std::uint32_t first_vertex,
                                     std::uint32_t first_index,
                                     std::span<const UiClipTriangle> mask,
                                     std::span<const UiClipBox> mask_boxes,
                                     const UiClipBox& mask_bounds, const UiClipBox& draw_box,
                                     std::vector<UiRenderVertex>& vertices,
                                     std::vector<UiClipTriangle>& pieces,
                                     std::vector<std::size_t>& candidates,
                                     UiClipScratch& scratch,
                                     const UiClipMaskInfo* mask_info = nullptr) {
    candidates.clear();
    if (mask.empty() || mask_bounds.empty() || !draw_box.overlaps(mask_bounds)) {
        frame.vertices.resize(first_vertex);
        frame.indices.resize(first_index);
        return;
    }
    if (mask_info && mask_info->contains(draw_box))
        return;
    for (std::size_t idx = 0; idx < mask_boxes.size(); ++idx) {
        if (draw_box.overlaps(mask_boxes[idx]))
            candidates.push_back(idx);
    }
    if (candidates.empty()) {
        frame.vertices.resize(first_vertex);
        frame.indices.resize(first_index);
        return;
    }
    vertices.clear();
    for (std::size_t i = first_index; i + 2 < frame.indices.size(); i += 3) {
        const auto source = recorded_ui_triangle(frame, i);
        const UiClipTriangle triangle{
            {{source[0].x, source[0].y}, {source[1].x, source[1].y}, {source[2].x, source[2].y}}};
        const float area = ui_clip_side(triangle[0], triangle[1], triangle[2]);
        if (std::abs(area) < 1e-6f)
            continue;
        const UiClipBox tri_box = ui_clip_triangle_box(triangle);
        if (mask_info && mask_info->contains(tri_box)) {
            vertices.push_back(source[0]);
            vertices.push_back(source[1]);
            vertices.push_back(source[2]);
            continue;
        }
        pieces.clear();
        for (const std::size_t idx : candidates) {
            if (!tri_box.overlaps(mask_boxes[idx]))
                continue;
            append_ui_triangle_intersection(pieces, triangle, mask[idx], scratch);
        }
        append_interpolated_ui_pieces(vertices, source, triangle, area, pieces);
    }
    frame.vertices.resize(first_vertex);
    frame.indices.resize(first_index);
    for (const auto& vertex : vertices) {
        frame.indices.push_back(static_cast<std::uint32_t>(frame.vertices.size()));
        frame.vertices.push_back(vertex);
    }
}

inline void clip_ui_geometry(UiRenderFrame& frame, std::uint32_t first_vertex,
                             std::uint32_t first_index, const std::vector<UiClipTriangle>& mask) {
    std::vector<UiClipBox> mask_boxes;
    const UiClipBox mask_bounds = ui_clip_mask_boxes(mask, mask_boxes);
    UiClipBox draw_box;
    for (std::size_t i = first_index; i < frame.indices.size(); ++i) {
        const auto& v = frame.vertices.at(frame.indices[i]);
        draw_box.include({v.x, v.y, v.x, v.y});
    }
    std::vector<UiRenderVertex> vertices;
    std::vector<UiClipTriangle> pieces;
    std::vector<std::size_t> candidates;
    UiClipScratch scratch;
    clip_ui_geometry_indexed(frame, first_vertex, first_index, mask, mask_boxes, mask_bounds,
                             draw_box, vertices, pieces, candidates, scratch);
}

/** An axis-aligned rectangle of frame pixels. */
struct UiClipRect {
    float left = 0, top = 0, right = 0, bottom = 0;

    [[nodiscard]] bool overlaps(float min_x, float min_y, float max_x, float max_y) const {
        return min_x < right && left < max_x && min_y < bottom && top < max_y;
    }
};

/**
 * Clip the draw recorded from `first_index` out of `rects`, given `outside`,
 * the frame minus those rectangles. A triangle whose bounds miss every
 * rectangle keeps its vertices and indices; the others are clipped to
 * `outside`, their pieces appended with interpolated attributes.
 */
inline void occlude_ui_geometry(UiRenderFrame& frame, std::uint32_t first_index,
                                std::span<const UiClipRect> rects,
                                const std::vector<UiClipTriangle>& outside) {
    std::vector<std::uint32_t> indices;
    indices.reserve(frame.indices.size() - first_index);
    std::vector<UiRenderVertex> vertices;
    std::vector<UiClipTriangle> pieces;
    UiClipScratch scratch;
    for (std::size_t i = first_index; i + 2 < frame.indices.size(); i += 3) {
        const auto source = recorded_ui_triangle(frame, i);
        const auto [min_x, max_x] = std::minmax({source[0].x, source[1].x, source[2].x});
        const auto [min_y, max_y] = std::minmax({source[0].y, source[1].y, source[2].y});
        if (std::none_of(rects.begin(), rects.end(), [&](const UiClipRect& rect) {
                return rect.overlaps(min_x, min_y, max_x, max_y);
            })) {
            indices.insert(indices.end(), frame.indices.begin() + static_cast<std::ptrdiff_t>(i),
                           frame.indices.begin() + static_cast<std::ptrdiff_t>(i + 3));
            continue;
        }
        const auto appended = vertices.size();
        append_clipped_ui_triangle(vertices, source, outside, pieces, scratch);
        for (std::size_t index = appended; index < vertices.size(); ++index)
            indices.push_back(static_cast<std::uint32_t>(frame.vertices.size() + index));
    }
    frame.vertices.insert(frame.vertices.end(), vertices.begin(), vertices.end());
    frame.indices.resize(first_index);
    frame.indices.insert(frame.indices.end(), indices.begin(), indices.end());
}

inline std::vector<UiClipTriangle> ui_rect_mask(float left, float top, float right, float bottom) {
    return {{{{left, top}, {right, top}, {right, bottom}}},
            {{{left, top}, {right, bottom}, {left, bottom}}}};
}

struct UiBlurKernel {
    float sigma = 0;
    float reduction = 1;
    int radius = 0;
    std::array<int, 19> taps{};
};

inline UiBlurKernel make_ui_blur_kernel(float sigma) {
    UiBlurKernel kernel;
    kernel.sigma = sigma;
    kernel.reduction = std::max(1.0f, std::floor(sigma / 3.0f));
    const float reduced_sigma = sigma / kernel.reduction;
    kernel.radius = std::max(1, static_cast<int>(std::ceil(3.0f * reduced_sigma)));
    std::array<double, 19> weights{};
    double sum = 0;
    for (int i = 0; i <= kernel.radius; ++i) {
        weights[i] = std::exp(-double(i * i) / (2.0 * reduced_sigma * reduced_sigma));
        sum += weights[i] * (i == 0 ? 1 : 2);
    }
    int side_weight = 0;
    for (int i = 1; i <= kernel.radius; ++i) {
        kernel.taps[i] = static_cast<int>(std::lround(255.0 * weights[i] / sum));
        side_weight += kernel.taps[i];
    }
    kernel.taps[0] = 255 - 2 * side_weight;
    return kernel;
}

/**
 * Gaussian convolution through stock textured UI geometry: overlapping tap
 * quads add into an FP16 target. Q8 tap weights sum to exactly one, preserving
 * constant colors and avoiding a separate shader dialect in either backend.
 * Like RmlUi's GL3 renderer, reduce the working resolution for large sigma.
 */
inline void append_ui_backdrop_geometry(UiRenderFrame& frame, UiBackdrop& backdrop,
                                        const UiBlurKernel& kernel,
                                        const std::vector<UiClipTriangle>& mask) {
    backdrop.blur_width =
        std::max(1u, static_cast<std::uint32_t>(std::ceil(backdrop.width / kernel.reduction)));
    backdrop.blur_height =
        std::max(1u, static_cast<std::uint32_t>(std::ceil(backdrop.height / kernel.reduction)));
    const auto quad = [&](float u0, float v0, float u1, float v1, std::uint8_t weight) {
        const auto first = frame.vertices.size();
        append_ui_quad(frame, 0, 0, static_cast<float>(frame.width),
                       static_cast<float>(frame.height), weight);
        const std::array<std::array<float, 2>, 4> uv{{{u0, v0}, {u1, v0}, {u1, v1}, {u0, v1}}};
        for (std::size_t i = 0; i < 4; ++i) {
            auto& vertex = frame.vertices[first + i];
            vertex.alpha = weight;
            vertex.u = uv[i][0];
            vertex.v = uv[i][1];
        }
    };
    backdrop.sample_index = static_cast<std::uint32_t>(frame.indices.size());
    quad(0, 0, 1, 1, 255);
    for (int axis = 0; axis < 2; ++axis) {
        const auto first = static_cast<std::uint32_t>(frame.indices.size());
        for (int i = -kernel.radius; i <= kernel.radius; ++i) {
            const int weight = kernel.taps[std::abs(i)];
            if (weight <= 0)
                continue;
            const float u = axis == 0 ? float(i) / backdrop.blur_width : 0;
            const float v = axis == 1 ? float(i) / backdrop.blur_height : 0;
            quad(u, v, 1 + u, 1 + v, static_cast<std::uint8_t>(weight));
        }
        if (axis == 0) {
            backdrop.kernel_index_count = static_cast<std::uint32_t>(frame.indices.size()) - first;
        }
    }
    const auto composite_index = static_cast<std::uint32_t>(frame.indices.size());
    for (const auto& triangle : mask)
        for (const auto& point : triangle) {
            frame.indices.push_back(static_cast<std::uint32_t>(frame.vertices.size()));
            frame.vertices.push_back(UiRenderVertex{point[0], point[1], 255, 255, 255, 255,
                                                    (point[0] - backdrop.left) / backdrop.width,
                                                    (point[1] - backdrop.top) / backdrop.height});
        }
    backdrop.composite_index_count =
        static_cast<std::uint32_t>(frame.indices.size()) - composite_index;
}

} // namespace bbl::pal
