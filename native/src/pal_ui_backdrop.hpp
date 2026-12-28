#pragma once

#include <bblite/pal_ui.hpp>
#include <algorithm>
#include <array>
#include <cmath>
#include <span>
#include <utility>
#include <vector>

namespace bbl::pal {

template <class Pair, class Blur>
void sync_ui_backdrop_blur_targets(Pair& pair, const UiBackdrop& backdrop, bool has_blur,
                                   Blur&& blur) {
    if (!has_blur || pair.blur_width != backdrop.blur_width ||
        pair.blur_height != backdrop.blur_height) {
        blur(backdrop.blur_width, backdrop.blur_height);
        pair.blur_width = backdrop.blur_width;
        pair.blur_height = backdrop.blur_height;
    }
}

template <class Pair, class Snapshot, class Blur>
void sync_ui_backdrop_targets(Pair& pair, const UiBackdrop& backdrop, bool has_snapshot,
                              bool has_blur, Snapshot&& snapshot, Blur&& blur) {
    if (!has_snapshot || pair.source_width != backdrop.width ||
        pair.source_height != backdrop.height) {
        snapshot(backdrop.width, backdrop.height);
        pair.source_width = backdrop.width;
        pair.source_height = backdrop.height;
    }
    sync_ui_backdrop_blur_targets(pair, backdrop, has_blur, std::forward<Blur>(blur));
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
        const double dx0 = static_cast<double>(a[0]) - b[0];
        const double dy0 = static_cast<double>(a[1]) - b[1];
        const double dx1 = static_cast<double>(a[0]) - c[0];
        const double dy1 = static_cast<double>(a[1]) - c[1];
        const double dx2 = static_cast<double>(b[0]) - c[0];
        const double dy2 = static_cast<double>(b[1]) - c[1];
        const double longest_sq =
            std::max({dx0 * dx0 + dy0 * dy0, dx1 * dx1 + dy1 * dy1, dx2 * dx2 + dy2 * dy2});
        // Subtracting adjacent mask triangles can leave a roundoff sliver on
        // their shared edge. It has no pixel coverage but may hit an exact
        // sample location unless rejected by a distance-based tolerance.
        const double area = static_cast<double>(ui_clip_side(a, b, c));
        if (area * area > longest_sq * 1e-8)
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
 * Exact interior rectangles proven to be 100% covered by a triangulated clip mask, plus an
 * optional positively-oriented simple convex perimeter when the mask is a single convex fan
 * (e.g., RmlUi rounded-rect background/clip fans and rectangles).
 */
struct UiClipMaskInfo {
    std::array<UiClipBox, 2> inner_rects{};
    std::vector<UiClipPoint> convex_hull;
    bool is_exact_rect = false;

    [[nodiscard]] bool contains(const UiClipBox& box) const noexcept {
        return inner_rects[0].contains(box) || inner_rects[1].contains(box);
    }
};

inline bool ui_point_in_convex_hull(std::span<const UiClipPoint> hull, UiClipPoint p) noexcept {
    const std::size_t n = hull.size();
    if (n < 3 || !std::isfinite(p[0]) || !std::isfinite(p[1]))
        return false;
    for (std::size_t i = 0; i < n; ++i) {
        if (!(ui_clip_side(hull[i], hull[(i + 1) % n], p) >= 0.0f))
            return false;
    }
    return true;
}

inline UiClipBox ui_convex_hull_box(std::span<const UiClipPoint> hull) noexcept {
    UiClipBox box;
    for (const auto& p : hull)
        box.include({p[0], p[1], p[0], p[1]});
    return box;
}

inline UiClipMaskInfo ui_clip_mask_info_from_bars(UiClipBox best_v, UiClipBox best_h,
                                                  const UiClipBox& bounds) noexcept {
    UiClipMaskInfo info;
    if (best_v.area() >= best_h.area()) {
        info.inner_rects[0] = best_v;
        if (best_h.non_degenerate() && !best_v.contains(best_h))
            info.inner_rects[1] = best_h;
    } else {
        info.inner_rects[0] = best_h;
        if (best_v.non_degenerate() && !best_h.contains(best_v))
            info.inner_rects[1] = best_v;
    }
    info.is_exact_rect =
        info.inner_rects[0].min_x == bounds.min_x && info.inner_rects[0].min_y == bounds.min_y &&
        info.inner_rects[0].max_x == bounds.max_x && info.inner_rects[0].max_y == bounds.max_y;
    return info;
}

inline std::vector<UiClipPoint> ui_extract_convex_fan_hull(std::span<const UiClipTriangle> mask) {
    if (mask.empty())
        return {};
    std::vector<UiClipPoint> ring;
    ring.reserve(mask.size() + 2);
    const auto near_point = [](UiClipPoint a, UiClipPoint b) noexcept {
        return std::abs(a[0] - b[0]) <= 1e-5f && std::abs(a[1] - b[1]) <= 1e-5f;
    };
    bool all_finite = true;
    const auto push_unique = [&](UiClipPoint p) {
        if (!std::isfinite(p[0]) || !std::isfinite(p[1])) {
            all_finite = false;
            return;
        }
        if (ring.empty() || !near_point(ring.back(), p))
            ring.push_back(p);
    };
    if (mask.size() == 1) {
        push_unique(mask[0][0]);
        push_unique(mask[0][1]);
        push_unique(mask[0][2]);
    } else {
        const UiClipPoint v0 = mask[0][0];
        bool forward = true;
        bool reverse = true;
        for (std::size_t i = 1; i < mask.size(); ++i) {
            if (mask[i][0] != v0) {
                forward = false;
                reverse = false;
                break;
            }
            if (mask[i][1] != mask[i - 1][2])
                forward = false;
            if (mask[i][2] != mask[i - 1][1])
                reverse = false;
            if (!forward && !reverse)
                break;
        }
        if (!forward && !reverse)
            return {};
        push_unique(v0);
        if (forward) {
            push_unique(mask[0][1]);
            for (const auto& t : mask)
                push_unique(t[2]);
        } else {
            // RmlUi GeometryBackgroundBorder::FillBackground emits (v0, v_{i+2}, v_{i+1}).
            push_unique(mask[0][2]);
            for (const auto& t : mask)
                push_unique(t[1]);
        }
    }
    if (!all_finite)
        return {};
    while (ring.size() > 1 && near_point(ring.back(), ring.front()))
        ring.pop_back();
    if (ring.size() < 3)
        return {};

    float max_abs_area = 0.0f;
    float sign = 0.0f;
    for (std::size_t i = 1; i + 1 < ring.size(); ++i) {
        const float area = ui_clip_side(ring[0], ring[i], ring[i + 1]);
        if (std::abs(area) > max_abs_area) {
            max_abs_area = std::abs(area);
            sign = area > 0.0f ? 1.0f : -1.0f;
        }
    }
    if (!(max_abs_area >= 1e-6f))
        return {};
    if (sign < 0.0f)
        std::reverse(ring.begin(), ring.end());

    // Verify simple positively-oriented convexity (no reflex turns, no 180-deg reversals,
    // and exact winding number 1 via half-plane transitions).
    const std::size_t n = ring.size();
    bool has_strict_turn = false;
    int half_transitions = 0;
    auto edge_half = [](float dx, float dy) noexcept -> int {
        return (dy > 0.0f || (dy == 0.0f && dx < 0.0f)) ? 1 : 0;
    };
    const float prev0_dx = ring[0][0] - ring[n - 1][0];
    const float prev0_dy = ring[0][1] - ring[n - 1][1];
    if (prev0_dx == 0.0f && prev0_dy == 0.0f)
        return {};
    int prev_half = edge_half(prev0_dx, prev0_dy);
    for (std::size_t i = 0; i < n; ++i) {
        const UiClipPoint p_prev = ring[(i + n - 1) % n];
        const UiClipPoint p_curr = ring[i];
        const UiClipPoint p_next = ring[(i + 1) % n];
        const float dx0 = p_curr[0] - p_prev[0];
        const float dy0 = p_curr[1] - p_prev[1];
        const float dx1 = p_next[0] - p_curr[0];
        const float dy1 = p_next[1] - p_curr[1];
        if (dx1 == 0.0f && dy1 == 0.0f)
            return {};
        const float cross = dx0 * dy1 - dy0 * dx1;
        if (!(cross >= 0.0f))
            return {};
        if (cross > 0.0f) {
            has_strict_turn = true;
        } else if (!(dx0 * dx1 + dy0 * dy1 > 0.0f)) {
            return {};
        }
        const int curr_half = edge_half(dx1, dy1);
        if (curr_half != prev_half)
            ++half_transitions;
        prev_half = curr_half;
    }
    if (!has_strict_turn || half_transitions != 2)
        return {};
    return ring;
}

inline UiClipMaskInfo ui_clip_mask_info_from_hull(std::vector<UiClipPoint> hull,
                                                  const UiClipBox& bounds) {
    UiClipMaskInfo info;
    if (hull.size() < 3 || !bounds.non_degenerate())
        return info;
    const auto rect_inside = [&](const UiClipBox& r) noexcept {
        return r.non_degenerate() && ui_point_in_convex_hull(hull, {r.min_x, r.min_y}) &&
               ui_point_in_convex_hull(hull, {r.max_x, r.min_y}) &&
               ui_point_in_convex_hull(hull, {r.max_x, r.max_y}) &&
               ui_point_in_convex_hull(hull, {r.min_x, r.max_y});
    };
    constexpr float edge_eps = 1e-3f;
    float top_x0 = INFINITY, top_x1 = -INFINITY, top_y = bounds.min_y;
    float bot_x0 = INFINITY, bot_x1 = -INFINITY, bot_y = bounds.max_y;
    float left_y0 = INFINITY, left_y1 = -INFINITY, left_x = bounds.min_x;
    float right_y0 = INFINITY, right_y1 = -INFINITY, right_x = bounds.max_x;
    for (const auto& p : hull) {
        if (p[1] <= bounds.min_y + edge_eps) {
            top_x0 = std::min(top_x0, p[0]);
            top_x1 = std::max(top_x1, p[0]);
            top_y = std::max(top_y, p[1]);
        }
        if (p[1] >= bounds.max_y - edge_eps) {
            bot_x0 = std::min(bot_x0, p[0]);
            bot_x1 = std::max(bot_x1, p[0]);
            bot_y = std::min(bot_y, p[1]);
        }
        if (p[0] <= bounds.min_x + edge_eps) {
            left_y0 = std::min(left_y0, p[1]);
            left_y1 = std::max(left_y1, p[1]);
            left_x = std::max(left_x, p[0]);
        }
        if (p[0] >= bounds.max_x - edge_eps) {
            right_y0 = std::min(right_y0, p[1]);
            right_y1 = std::max(right_y1, p[1]);
            right_x = std::min(right_x, p[0]);
        }
    }
    UiClipBox best_v{std::max(top_x0, bot_x0), top_y, std::min(top_x1, bot_x1), bot_y};
    if (!rect_inside(best_v))
        best_v = {};
    UiClipBox best_h{left_x, std::max(left_y0, right_y0), right_x, std::min(left_y1, right_y1)};
    if (!rect_inside(best_h))
        best_h = {};
    info = ui_clip_mask_info_from_bars(best_v, best_h, bounds);
    info.convex_hull = std::move(hull);
    return info;
}

inline std::vector<UiClipPoint> intersect_convex_polygons(std::span<const UiClipPoint> a,
                                                          std::span<const UiClipPoint> b,
                                                          UiClipScratch& scratch) {
    if (a.size() < 3 || b.size() < 3)
        return {};
    scratch.polygon.assign(a.begin(), a.end());
    const std::size_t nb = b.size();
    for (std::size_t i = 0; i < nb && !scratch.polygon.empty(); ++i) {
        clip_ui_polygon(scratch.polygon, b[i], b[(i + 1) % nb], 1.0f, scratch.clipped);
        scratch.polygon.swap(scratch.clipped);
    }
    std::vector<UiClipPoint> result;
    result.reserve(scratch.polygon.size());
    for (const auto& p : scratch.polygon) {
        if (result.empty() || std::abs(result.back()[0] - p[0]) > 1e-5f ||
            std::abs(result.back()[1] - p[1]) > 1e-5f)
            result.push_back(p);
    }
    while (result.size() > 1 && std::abs(result.back()[0] - result.front()[0]) <= 1e-5f &&
           std::abs(result.back()[1] - result.front()[1]) <= 1e-5f)
        result.pop_back();
    if (result.size() < 3)
        return {};
    double doubled_area = 0.0;
    for (std::size_t i = 1; i + 1 < result.size(); ++i)
        doubled_area += static_cast<double>(ui_clip_side(result[0], result[i], result[i + 1]));
    if (doubled_area < 1e-6)
        return {};
    return result;
}

inline std::vector<UiClipTriangle> ui_clip_rect_triangles(const UiClipBox& box);

/**
 * Exact O(K) subtraction of a positively-oriented simple convex polygon from an axis-aligned
 * rectangle: splits outer \ bbox(hull) into up to 4 clean rectangles (8 triangles), then clips
 * only the overlapping bbox(hull) against the K perimeter edges of hull.
 */
inline std::vector<UiClipTriangle>
subtract_convex_polygon_from_rect(const UiClipBox& outer, std::span<const UiClipPoint> hull,
                                  const UiClipBox& hull_bounds, UiClipScratch& scratch) {
    if (!outer.non_degenerate())
        return {};
    if (hull.size() < 3 || !outer.overlaps(hull_bounds))
        return ui_clip_rect_triangles(outer);
    const UiClipBox inner = outer.intersect(hull_bounds);
    if (!inner.non_degenerate())
        return ui_clip_rect_triangles(outer);
    std::vector<UiClipTriangle> result;
    result.reserve(8 + hull.size());
    const auto push_rect = [&](float x0, float y0, float x1, float y1) {
        if (x1 <= x0 || y1 <= y0)
            return;
        const UiClipPoint tl{x0, y0}, tr{x1, y0}, br{x1, y1}, bl{x0, y1};
        result.push_back({tl, tr, br});
        result.push_back({tl, br, bl});
    };
    push_rect(outer.min_x, outer.min_y, outer.max_x, inner.min_y);
    push_rect(outer.min_x, inner.max_y, outer.max_x, outer.max_y);
    push_rect(outer.min_x, inner.min_y, inner.min_x, inner.max_y);
    push_rect(inner.max_x, inner.min_y, outer.max_x, inner.max_y);

    scratch.polygon.clear();
    scratch.polygon.push_back({inner.min_x, inner.min_y});
    scratch.polygon.push_back({inner.max_x, inner.min_y});
    scratch.polygon.push_back({inner.max_x, inner.max_y});
    scratch.polygon.push_back({inner.min_x, inner.max_y});
    const std::size_t n = hull.size();
    for (std::size_t i = 0; i < n && !scratch.polygon.empty(); ++i) {
        const UiClipPoint p = hull[i];
        const UiClipPoint q = hull[(i + 1) % n];
        bool any_outside = false;
        for (const auto& pt : scratch.polygon) {
            if (ui_clip_side(p, q, pt) < 0.0f) {
                any_outside = true;
                break;
            }
        }
        if (!any_outside)
            continue;
        clip_ui_polygon(scratch.polygon, p, q, -1.0f, scratch.clipped);
        triangulate_ui_polygon(result, scratch.clipped);
        clip_ui_polygon(scratch.polygon, p, q, 1.0f, scratch.clipped);
        scratch.polygon.swap(scratch.clipped);
    }
    return result;
}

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
    if (mask.empty() || !bounds.non_degenerate())
        return info;
    if (auto hull = ui_extract_convex_fan_hull(mask); !hull.empty())
        return ui_clip_mask_info_from_hull(std::move(hull), bounds);
    if (mask.size() < 2)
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
    return ui_clip_mask_info_from_bars(best_v, best_h, bounds);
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

/**
 * Exact inline round-half-away-from-zero clamped to [0, 255], matching
 * `static_cast<std::uint8_t>(std::clamp(std::lround(v), 0l, 255l))` for finite inputs
 * in range, while saturating non-positive/NaN values to 0 and values >= 255 to 255.
 */
inline std::uint8_t round_u8_clamped(float value) noexcept {
    if (!(value > 0.0f))
        return 0u;
    if (value >= 255.0f)
        return 255u;
    const int truncated = static_cast<int>(value);
    return static_cast<std::uint8_t>(truncated +
                                     (value - static_cast<float>(truncated) >= 0.5f ? 1 : 0));
}

inline std::uint8_t round_u8_clamped(double value) noexcept {
    if (!(value > 0.0))
        return 0u;
    if (value >= 255.0)
        return 255u;
    const int truncated = static_cast<int>(value);
    return static_cast<std::uint8_t>(truncated +
                                     (value - static_cast<double>(truncated) >= 0.5 ? 1 : 0));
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
            const auto color = [&](auto field) { return round_u8_clamped(number(field)); };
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
inline void
clip_ui_geometry_indexed(UiRenderFrame& frame, std::uint32_t first_vertex,
                         std::uint32_t first_index, std::span<const UiClipTriangle> mask,
                         std::span<const UiClipBox> mask_boxes, const UiClipBox& mask_bounds,
                         const UiClipBox& draw_box, std::vector<UiRenderVertex>& vertices,
                         std::vector<UiClipTriangle>& pieces, std::vector<std::size_t>& candidates,
                         UiClipScratch& scratch, const UiClipMaskInfo* mask_info = nullptr) {
    candidates.clear();
    if (mask.empty() || mask_bounds.empty() || !draw_box.overlaps(mask_bounds)) {
        frame.vertices.resize(first_vertex);
        frame.indices.resize(first_index);
        return;
    }
    if (mask_info && mask_info->contains(draw_box))
        return;
    if (mask_info && !mask_info->convex_hull.empty()) {
        const auto& hull = mask_info->convex_hull;
        const std::size_t edge_count = hull.size();
        vertices.clear();
        for (std::size_t i = first_index; i + 2 < frame.indices.size(); i += 3) {
            const auto source = recorded_ui_triangle(frame, i);
            const UiClipTriangle triangle{{{source[0].x, source[0].y},
                                           {source[1].x, source[1].y},
                                           {source[2].x, source[2].y}}};
            const float area = ui_clip_side(triangle[0], triangle[1], triangle[2]);
            if (std::abs(area) < 1e-6f)
                continue;
            const UiClipBox tri_box = ui_clip_triangle_box(triangle);
            if (!tri_box.overlaps(mask_bounds))
                continue;
            if (mask_info->contains(tri_box)) {
                vertices.push_back(source[0]);
                vertices.push_back(source[1]);
                vertices.push_back(source[2]);
                continue;
            }
            scratch.polygon.assign(triangle.begin(), triangle.end());
            for (std::size_t e = 0; e < edge_count && !scratch.polygon.empty(); ++e) {
                const UiClipPoint p = hull[e];
                const UiClipPoint q = hull[(e + 1) % edge_count];
                const float nx = -(q[1] - p[1]);
                const float ny = q[0] - p[0];
                const UiClipPoint min_pt{nx >= 0.0f ? tri_box.min_x : tri_box.max_x,
                                         ny >= 0.0f ? tri_box.min_y : tri_box.max_y};
                if (ui_clip_side(p, q, min_pt) >= 0.0f)
                    continue;
                const UiClipPoint max_pt{nx >= 0.0f ? tri_box.max_x : tri_box.min_x,
                                         ny >= 0.0f ? tri_box.max_y : tri_box.min_y};
                if (ui_clip_side(p, q, max_pt) < 0.0f) {
                    scratch.polygon.clear();
                    break;
                }
                clip_ui_polygon(scratch.polygon, p, q, 1.0f, scratch.clipped);
                scratch.polygon.swap(scratch.clipped);
            }
            if (scratch.polygon.empty())
                continue;
            pieces.clear();
            triangulate_ui_polygon(pieces, scratch.polygon);
            append_interpolated_ui_pieces(vertices, source, triangle, area, pieces);
        }
    } else {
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
            const UiClipTriangle triangle{{{source[0].x, source[0].y},
                                           {source[1].x, source[1].y},
                                           {source[2].x, source[2].y}}};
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

/** Blurs a layer’s alpha along one axis; samples outside the layer are transparent. */
inline void shadow_alpha(std::vector<float>& alpha, std::vector<float>& output, int width,
                         int height, float sigma, bool horizontal) {
    if (sigma < .1f || width <= 0 || height <= 0)
        return;
    const auto kernel = make_ui_blur_kernel(sigma);
    if (kernel.taps[0] == 255)
        return;
    output.resize(alpha.size());
    const int length = horizontal ? width : height;
    const int step = int(kernel.reduction);
    constexpr std::size_t max_taps = std::tuple_size_v<decltype(kernel.taps)>;
    const int max_tap = std::min(kernel.radius, static_cast<int>(max_taps) - 1);
    const int max_k = step > 0 ? std::min(max_tap, (length - 1) / step) : max_tap;
    const float w0 = float(kernel.taps[0]) * (1.f / 255.f);
    std::array<float, max_taps> weights{};
    std::array<int, max_taps> offsets{};
    for (int k = 1; k <= max_k; ++k) {
        weights[k] = float(kernel.taps[k]) * (1.f / 255.f);
        offsets[k] = k * step;
    }
    const int max_offset = max_k > 0 ? offsets[max_k] : 0;
    const float* src = alpha.data();
    float* dst = output.data();
    if (horizontal) {
        const int safe_end = std::max(max_offset, width - max_offset);
        for (int y = 0; y < height; ++y) {
            const float* row = src + std::size_t(y) * width;
            float* out_row = dst + std::size_t(y) * width;
            const int left_end = std::min(max_offset, width);
            for (int x = 0; x < left_end; ++x) {
                float sum = row[x] * w0;
                for (int k = 1; k <= max_k; ++k) {
                    const int off = offsets[k];
                    float pair = 0.f;
                    if (x >= off)
                        pair += row[x - off];
                    if (x + off < width)
                        pair += row[x + off];
                    sum += pair * weights[k];
                }
                out_row[x] = sum;
            }
            for (int x = left_end; x < safe_end; ++x) {
                float sum = row[x] * w0;
                for (int k = 1; k <= max_k; ++k) {
                    const int off = offsets[k];
                    sum += (row[x - off] + row[x + off]) * weights[k];
                }
                out_row[x] = sum;
            }
            for (int x = std::max(left_end, safe_end); x < width; ++x) {
                float sum = row[x] * w0;
                for (int k = 1; k <= max_k; ++k) {
                    const int off = offsets[k];
                    float pair = 0.f;
                    if (x >= off)
                        pair += row[x - off];
                    if (x + off < width)
                        pair += row[x + off];
                    sum += pair * weights[k];
                }
                out_row[x] = sum;
            }
        }
    } else {
        for (int y = 0; y < height; ++y) {
            const float* row = src + std::size_t(y) * width;
            float* out_row = dst + std::size_t(y) * width;
            for (int x = 0; x < width; ++x)
                out_row[x] = row[x] * w0;
            for (int k = 1; k <= max_k; ++k) {
                const int off = offsets[k];
                const float wk = weights[k];
                if (y >= off) {
                    const float* up = src + std::size_t(y - off) * width;
                    for (int x = 0; x < width; ++x)
                        out_row[x] += up[x] * wk;
                }
                if (y + off < height) {
                    const float* dn = src + std::size_t(y + off) * width;
                    for (int x = 0; x < width; ++x)
                        out_row[x] += dn[x] * wk;
                }
            }
        }
    }
    alpha.swap(output);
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
