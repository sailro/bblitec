#pragma once

#include <bblite/pal_image_sampling.hpp>
#include <bblite/runtime.hpp>

#include <optional>
#include <span>
#include <vector>

namespace bbl::pal {

/** A rectangle in backing coordinates. */
struct CanvasBounds {
    double left = 0.0;
    double top = 0.0;
    double right = 0.0;
    double bottom = 0.0;
};

/** A user-space point in backing coordinates. */
inline UiElementRecord::CanvasPoint canvas_transformed(const UiElementRecord::CanvasTransform& m,
                                                       double x, double y) {
    return {m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f};
}

/** The transform back to user space; nothing for one that flattens it. */
BBLITE_CANVAS_INLINE std::optional<UiElementRecord::CanvasTransform>
canvas_inverse(const UiElementRecord::CanvasTransform& m);

/** A path's last sub-path to add points to, a new one after `beginPath` or `closePath`. */
BBLITE_CANVAS_INLINE UiElementRecord::CanvasSubpath&
canvas_open_subpath(UiElementRecord::CanvasState& canvas);

/**
 * Appends the points of a user-space arc after its first, close enough to the circle for a
 * canvas under `transform`. `sweep` is signed, in radians.
 */
BBLITE_CANVAS_INLINE void append_canvas_arc(std::vector<UiElementRecord::CanvasPoint>& points,
                                            UiElementRecord::CanvasPoint centre, double radius,
                                            double start, double sweep,
                                            const UiElementRecord::CanvasTransform& transform);

/** The fill of a path, each sub-path closed; it has no contour when the path has no area. */
BBLITE_CANVAS_INLINE UiElementRecord::CanvasDrawCommand
canvas_fill_draw(std::span<const UiElementRecord::CanvasSubpath> path, std::string color);

/**
 * The area a path's stroke covers under the drawing state, which traces it in user space:
 * one contour per segment, join and cap.
 */
BBLITE_CANVAS_INLINE UiElementRecord::CanvasDrawCommand
canvas_stroke_draw(std::span<const UiElementRecord::CanvasSubpath> path,
                   const UiElementRecord::CanvasDrawingState& state);

/** A trapezoid with horizontal bases: its left and right sides from `top` to `bottom`. */
struct CanvasTrapezoid {
    double top = 0.0;
    double bottom = 0.0;
    double left_top = 0.0;
    double left_bottom = 0.0;
    double right_top = 0.0;
    double right_bottom = 0.0;
};

/** The area a fill's contours cover within `bounds`, by the nonzero rule, without overlaps. */
BBLITE_CANVAS_INLINE std::vector<CanvasTrapezoid>
canvas_fill_trapezoids(const UiElementRecord::CanvasDrawCommand& draw, const CanvasBounds& bounds);

/** The covered fraction of each pixel of a `columns` x `rows` area at (`left`, `top`). */
BBLITE_CANVAS_INLINE std::vector<float>
canvas_fill_coverage(const UiElementRecord::CanvasDrawCommand& draw, long long left, long long top,
                     std::size_t columns, std::size_t rows);

} // namespace bbl::pal

#if !BBLITE_SEPARATE_CANVAS_PIXELS
#include <bblite/detail/pal_canvas_path_impl.inl>
#endif
