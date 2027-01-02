#pragma once

#include <bblite/pal_canvas_path.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <numbers>
#include <span>

namespace bbl::pal {

BBLITE_CANVAS_INLINE std::optional<UiElementRecord::CanvasTransform>
canvas_inverse(const UiElementRecord::CanvasTransform& m) {
    const double determinant = m.a * m.d - m.b * m.c;
    if (determinant == 0.0 || !std::isfinite(1.0 / determinant))
        return std::nullopt;
    const double a = m.d / determinant;
    const double b = -m.b / determinant;
    const double c = -m.c / determinant;
    const double d = m.a / determinant;
    return UiElementRecord::CanvasTransform{
        a, b, c, d, -(a * m.e + c * m.f), -(b * m.e + d * m.f)};
}

BBLITE_CANVAS_INLINE UiElementRecord::CanvasSubpath&
canvas_open_subpath(UiElementRecord::CanvasState& canvas) {
    auto& path = canvas.path;
    if (path.empty()) {
        path.emplace_back();
    } else if (path.back().closed) {
        // The next one starts where the closed one does.
        const auto start = path.back().points.front();
        path.push_back({{start}, false});
    }
    return path.back();
}

BBLITE_CANVAS_INLINE void append_canvas_arc(std::vector<UiElementRecord::CanvasPoint>& points,
                                            UiElementRecord::CanvasPoint centre, double radius,
                                            double start, double sweep,
                                            const UiElementRecord::CanvasTransform& transform) {
    // The chords stay within this distance of the arc, in backing pixels.
    constexpr double tolerance = 0.05;
    const double drawn_radius = radius * std::max(std::hypot(transform.a, transform.b),
                                                  std::hypot(transform.c, transform.d));
    const double step =
        drawn_radius > tolerance ? 2.0 * std::acos(1.0 - tolerance / drawn_radius)
                                 : std::numbers::pi;
    const int segments =
        std::max(1, static_cast<int>(std::ceil(std::abs(sweep) /
                                               std::clamp(step, 1e-3, std::numbers::pi / 4))));
    for (int index = 1; index <= segments; ++index) {
        const double angle = start + sweep * index / segments;
        points.push_back(
            {centre.x + std::cos(angle) * radius, centre.y + std::sin(angle) * radius});
    }
}

BBLITE_CANVAS_INLINE UiElementRecord::CanvasDrawCommand
canvas_fill_draw(std::span<const UiElementRecord::CanvasSubpath> path, std::string color) {
    UiElementRecord::CanvasDrawCommand draw;
    draw.color = std::move(color);
    for (const auto& subpath : path) {
        if (subpath.points.size() < 3)
            continue;
        draw.points.insert(draw.points.end(), subpath.points.begin(), subpath.points.end());
        draw.contour_ends.push_back(draw.points.size());
    }
    return draw;
}

namespace canvas_path_detail {

using Point = UiElementRecord::CanvasPoint;

inline Point operator+(Point a, Point b) { return {a.x + b.x, a.y + b.y}; }
inline Point operator-(Point a, Point b) { return {a.x - b.x, a.y - b.y}; }
inline Point operator*(Point a, double factor) { return {a.x * factor, a.y * factor}; }
inline double cross(Point a, Point b) { return a.x * b.y - a.y * b.x; }

/** Collects a stroke's convex pieces, given in user space, as contours that wind alike. */
class Stroker {
public:
    Stroker(const UiElementRecord::CanvasDrawingState& state,
            UiElementRecord::CanvasDrawCommand& draw)
        : state_(state), draw_(draw), half_width_(state.line_width * 0.5) {}

    void trace(std::vector<Point> points, bool closed) {
        const std::size_t count = points.size();
        const std::size_t segments = closed ? count : count - 1;
        std::vector<Point> directions(segments);
        for (std::size_t index = 0; index < segments; ++index) {
            const Point along = points[(index + 1) % count] - points[index];
            directions[index] = along * (1.0 / std::hypot(along.x, along.y));
        }
        const bool square = !closed && state_.line_cap == "square";
        for (std::size_t index = 0; index < segments; ++index) {
            const Point side = normal(directions[index]);
            const Point reach = directions[index] * half_width_;
            Point from = points[index];
            Point to = points[(index + 1) % count];
            if (square && index == 0)
                from = from - reach;
            if (square && index + 1 == segments)
                to = to + reach;
            piece(std::array{from + side, to + side, to - side, from - side});
        }
        for (std::size_t index = closed ? 0 : 1; index < segments; ++index)
            join(points[index], directions[(index + segments - 1) % segments], directions[index]);
        if (!closed && state_.line_cap == "round") {
            half_disc(points.front(), normal(directions.front()));
            half_disc(points.back(), normal(directions.back()) * -1.0);
        }
    }

private:
    [[nodiscard]] Point normal(Point direction) const {
        return Point{-direction.y, direction.x} * half_width_;
    }

    template <std::size_t Count> void piece(std::array<Point, Count> points) {
        piece(std::span<Point>{points});
    }

    void piece(std::span<Point> points) {
        for (auto& point : points)
            point = canvas_transformed(state_.transform, point.x, point.y);
        double area = 0.0;
        for (std::size_t index = 0; index < points.size(); ++index)
            area += cross(points[index], points[(index + 1) % points.size()]);
        if (area < 0.0)
            std::reverse(points.begin(), points.end());
        draw_.points.insert(draw_.points.end(), points.begin(), points.end());
        draw_.contour_ends.push_back(draw_.points.size());
    }

    /** The pie at `centre` from `centre + side`, over `sweep`. */
    void pie(Point centre, Point side, double sweep) {
        std::vector<Point> points{centre, centre + side};
        append_canvas_arc(points, centre, half_width_, std::atan2(side.y, side.x), sweep,
                          state_.transform);
        piece(std::span<Point>{points});
    }

    void half_disc(Point centre, Point side) { pie(centre, side, std::numbers::pi); }

    /** Fills the outer corner between two segments that meet at `corner`. */
    void join(Point corner, Point before, Point after) {
        const double turn = cross(before, after);
        const double cosine = before.x * after.x + before.y * after.y;
        if (std::abs(turn) < 1e-9 && cosine > 0.0)
            return;
        const double outer = turn > 0.0 ? -1.0 : 1.0;
        const Point first = normal(before) * outer;
        const Point second = normal(after) * outer;
        if (state_.line_join == "round") {
            pie(corner, first, -outer * std::atan2(std::abs(turn), cosine));
            return;
        }
        // The miter's length over the line's width is 1 / sqrt((1 + cosine) / 2).
        constexpr double miter_limit = 10.0;
        if (state_.line_join == "miter" && (1.0 + cosine) * miter_limit * miter_limit >= 2.0)
            piece(std::array{corner, corner + first,
                             corner + (first + second) * (1.0 / (1.0 + cosine)), corner + second});
        else
            piece(std::array{corner, corner + first, corner + second});
    }

    const UiElementRecord::CanvasDrawingState& state_;
    UiElementRecord::CanvasDrawCommand& draw_;
    double half_width_;
};

/** A contour's non-horizontal side, from its top down; `winding` is 1 when it was drawn down. */
struct Side {
    double top;
    double bottom;
    double x_top;
    double x_bottom;
    int winding;

    [[nodiscard]] double x(double y) const {
        if (y <= top)
            return x_top;
        if (y >= bottom)
            return x_bottom;
        return x_top + (x_bottom - x_top) * ((y - top) / (bottom - top));
    }
};

/**
 * Adds the side from `a` to `b` within `bounds`. What lies left or right of them moves onto
 * their edge, where it winds around the same points inside.
 */
inline void add_side(std::vector<Side>& sides, Point a, Point b, const CanvasBounds& bounds) {
    if (a.y == b.y)
        return;
    const int winding = b.y > a.y ? 1 : -1;
    if (winding < 0)
        std::swap(a, b);
    const Side whole{a.y, b.y, a.x, b.x, winding};
    const double top = std::max(a.y, bounds.top);
    const double bottom = std::min(b.y, bounds.bottom);
    if (!(top < bottom))
        return;
    std::array<double, 4> cuts{top, bottom, bottom, bottom};
    std::size_t count = 1;
    for (const double edge : {bounds.left, bounds.right}) {
        const double y = a.y + (edge - a.x) / (b.x - a.x) * (b.y - a.y);
        if (y > top && y < bottom)
            cuts[count++] = y;
    }
    std::sort(cuts.begin(), cuts.begin() + static_cast<std::ptrdiff_t>(count));
    cuts[count] = bottom;
    const auto within = [&](double x) { return std::clamp(x, bounds.left, bounds.right); };
    for (std::size_t index = 0; index < count; ++index)
        if (cuts[index] < cuts[index + 1])
            sides.push_back({cuts[index], cuts[index + 1], within(whole.x(cuts[index])),
                             within(whole.x(cuts[index + 1])), winding});
}

/** Where two sides cross strictly inside the rows they share. */
inline std::optional<double> crossing(const Side& a, const Side& b) {
    const double top = std::max(a.top, b.top);
    const double bottom = std::min(a.bottom, b.bottom);
    if (!(top < bottom))
        return std::nullopt;
    const double above = a.x(top) - b.x(top);
    const double below = a.x(bottom) - b.x(bottom);
    if (above * below >= 0.0)
        return std::nullopt;
    return top + (bottom - top) * (above / (above - below));
}

/** The rows between which no side starts, ends or crosses another; `sides` sort by top. */
inline std::vector<double> sweep_rows(const std::vector<Side>& sides) {
    std::vector<double> rows;
    rows.reserve(sides.size() * 2);
    std::vector<std::size_t> active;
    for (std::size_t index = 0; index < sides.size(); ++index) {
        const Side& side = sides[index];
        rows.push_back(side.top);
        rows.push_back(side.bottom);
        std::erase_if(active, [&](std::size_t other) { return sides[other].bottom <= side.top; });
        for (const std::size_t other : active)
            if (const auto row = crossing(side, sides[other]))
                rows.push_back(*row);
        active.push_back(index);
    }
    std::sort(rows.begin(), rows.end());
    rows.erase(std::unique(rows.begin(), rows.end(),
                           [](double kept, double next) { return next - kept < 1e-9; }),
               rows.end());
    return rows;
}

} // namespace canvas_path_detail

BBLITE_CANVAS_INLINE UiElementRecord::CanvasDrawCommand
canvas_stroke_draw(std::span<const UiElementRecord::CanvasSubpath> path,
                   const UiElementRecord::CanvasDrawingState& state) {
    UiElementRecord::CanvasDrawCommand draw;
    draw.color = state.stroke_style;
    draw.convex_contours = true;
    const auto inverse = canvas_inverse(state.transform);
    if (!inverse)
        return draw;
    canvas_path_detail::Stroker stroker(state, draw);
    // Points this close, in backing pixels, are one: they give a segment no direction.
    const auto together = [](const auto& a, const auto& b) {
        return std::hypot(a.x - b.x, a.y - b.y) < 1e-6;
    };
    for (const auto& subpath : path) {
        auto points = subpath.points;
        points.erase(std::unique(points.begin(), points.end(), together), points.end());
        if (subpath.closed && points.size() > 1 && together(points.front(), points.back()))
            points.pop_back();
        if (points.size() < 2)
            continue;
        for (auto& point : points)
            point = canvas_transformed(*inverse, point.x, point.y);
        stroker.trace(std::move(points), subpath.closed);
    }
    return draw;
}

BBLITE_CANVAS_INLINE std::vector<CanvasTrapezoid>
canvas_fill_trapezoids(const UiElementRecord::CanvasDrawCommand& draw, const CanvasBounds& bounds) {
    using canvas_path_detail::Side;
    std::vector<Side> sides;
    std::size_t start = 0;
    for (const std::size_t end : draw.contour_ends) {
        for (std::size_t index = start; index < end; ++index)
            canvas_path_detail::add_side(sides, draw.points[index],
                                         draw.points[index + 1 < end ? index + 1 : start], bounds);
        start = end;
    }
    std::stable_sort(sides.begin(), sides.end(),
                     [](const Side& a, const Side& b) { return a.top < b.top; });
    const auto rows = canvas_path_detail::sweep_rows(sides);

    struct Crossed {
        std::size_t side;
        double x_top;
        double x_bottom;
    };
    struct Span {
        std::size_t left;
        std::size_t right;
        std::size_t trapezoid;
    };
    std::vector<CanvasTrapezoid> trapezoids;
    std::vector<Crossed> active;
    std::vector<Span> spans, next_spans;
    std::size_t next_side = 0;
    for (std::size_t row = 0; row + 1 < rows.size(); ++row) {
        const double top = rows[row];
        const double bottom = rows[row + 1];
        const double middle = (top + bottom) * 0.5;
        std::erase_if(active,
                      [&](const Crossed& each) { return sides[each.side].bottom <= middle; });
        for (; next_side < sides.size() && sides[next_side].top < middle; ++next_side)
            if (sides[next_side].bottom > middle)
                active.push_back({next_side, 0.0, 0.0});
        for (auto& each : active) {
            each.x_top = sides[each.side].x(top);
            each.x_bottom = sides[each.side].x(bottom);
        }
        // Left to right; the rows above left them nearly in order.
        for (std::size_t index = 1; index < active.size(); ++index)
            for (std::size_t at = index;
                 at > 0 && active[at].x_top + active[at].x_bottom <
                               active[at - 1].x_top + active[at - 1].x_bottom;
                 --at)
                std::swap(active[at], active[at - 1]);
        next_spans.clear();
        std::size_t previous = 0;
        const auto emit = [&](const Crossed& left, const Crossed& right) {
            // The same two sides carry on the trapezoid above.
            for (std::size_t at = previous; at < spans.size(); ++at)
                if (spans[at].left == left.side && spans[at].right == right.side) {
                    auto& above = trapezoids[spans[at].trapezoid];
                    above.bottom = bottom;
                    above.left_bottom = left.x_bottom;
                    above.right_bottom = right.x_bottom;
                    next_spans.push_back(spans[at]);
                    previous = at + 1;
                    return;
                }
            next_spans.push_back({left.side, right.side, trapezoids.size()});
            trapezoids.push_back(
                {top, bottom, left.x_top, left.x_bottom, right.x_top, right.x_bottom});
        };
        int winding = 0;
        std::size_t left = 0;
        for (std::size_t index = 0; index < active.size();) {
            // Sides on one line count together: contours that share an edge have no seam.
            int next = winding;
            std::size_t end = index;
            do {
                next += sides[active[end].side].winding;
                ++end;
            } while (end < active.size() &&
                     std::abs(active[end].x_top - active[index].x_top) < 1e-9 &&
                     std::abs(active[end].x_bottom - active[index].x_bottom) < 1e-9);
            if (winding == 0 && next != 0)
                left = index;
            else if (winding != 0 && next == 0)
                emit(active[left], active[index]);
            winding = next;
            index = end;
        }
        std::swap(spans, next_spans);
    }
    return trapezoids;
}

BBLITE_CANVAS_INLINE std::vector<float>
canvas_fill_coverage(const UiElementRecord::CanvasDrawCommand& draw, long long left, long long top,
                     std::size_t columns, std::size_t rows) {
    // Each side adds the area to its right as differences along its rows, which then sum up.
    const std::size_t stride = columns + 2;
    std::vector<float> areas(stride * rows, 0.0f);
    const auto add = [](float* row, double x0, double x1, double area) {
        if (x0 > x1)
            std::swap(x0, x1);
        const auto first = static_cast<std::size_t>(x0);
        const auto last = std::max(first + 1, static_cast<std::size_t>(std::ceil(x1)));
        // The part of the area to the right of the side in the columns up to `x`.
        const double width = x1 - x0;
        const auto covered = [&](double x) {
            if (x >= x1)
                return x - (x0 + x1) * 0.5;
            return x <= x0 ? 0.0 : (x - x0) * (x - x0) / (2.0 * width);
        };
        double before = 0.0;
        double in_column = 0.0;
        for (std::size_t column = first; column < last; ++column) {
            const double through = covered(static_cast<double>(column + 1));
            row[column] += static_cast<float>(area * (through - before - in_column));
            in_column = through - before;
            before = through;
        }
        row[last] += static_cast<float>(area * (1.0 - in_column));
    };
    const CanvasBounds bounds{static_cast<double>(left), static_cast<double>(top),
                              static_cast<double>(left) + static_cast<double>(columns),
                              static_cast<double>(top) + static_cast<double>(rows)};
    for (const auto& each : canvas_fill_trapezoids(draw, bounds)) {
        const double from = each.top - bounds.top;
        const double to = each.bottom - bounds.top;
        const auto along = [&](double y, double x_top, double x_bottom) {
            return std::clamp(x_top + (x_bottom - x_top) * ((y - from) / (to - from)) - bounds.left,
                              0.0, static_cast<double>(columns));
        };
        for (auto row = static_cast<std::size_t>(from); row < rows; ++row) {
            const double y0 = std::max(from, static_cast<double>(row));
            const double y1 = std::min(to, static_cast<double>(row + 1));
            if (y1 <= y0)
                break;
            float* const out = &areas[row * stride];
            add(out, along(y0, each.left_top, each.left_bottom),
                along(y1, each.left_top, each.left_bottom), y1 - y0);
            add(out, along(y0, each.right_top, each.right_bottom),
                along(y1, each.right_top, each.right_bottom), y0 - y1);
        }
    }
    // The coverage packs its rows without their two spare columns: no write passes a read.
    for (std::size_t row = 0; row < rows; ++row) {
        float sum = 0.0f;
        for (std::size_t column = 0; column < columns; ++column) {
            sum += areas[row * stride + column];
            areas[row * columns + column] = std::clamp(sum, 0.0f, 1.0f);
        }
    }
    areas.resize(columns * rows);
    return areas;
}

} // namespace bbl::pal
