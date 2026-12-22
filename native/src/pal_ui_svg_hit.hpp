#pragma once

#include <bblite/pal_ui.hpp>
#include "pal_ui_svg_path.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <functional>
#include <numbers>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace bbl::pal {

/** A glyph's cell on its baseline: from its origin along its unit direction by its advance. */
struct UiSvgGlyphCell {
    UiSvgPoint origin;
    UiSvgPoint direction{1, 0};
    double advance = 0;
    double ascent = 0;
    double descent = 0;
};

/** User-space extents shared by hit rejection and layout, including textPath groups. */
struct UiSvgBounds {
    double left = INFINITY, top = INFINITY, right = -INFINITY, bottom = -INFINITY;
    bool operator==(const UiSvgBounds&) const = default;

    void include(const UiSvgBounds& box) {
        left = std::min(left, box.left);
        top = std::min(top, box.top);
        right = std::max(right, box.right);
        bottom = std::max(bottom, box.bottom);
    }
};

/**
 * A drawn SVG element's hit geometry in user units (SVG 1.1 §16.6): its selected fill
 * area and stroke band, or a text's glyph cells.
 * An event over it targets `target` (a textPath for the glyphs it lays out).
 */
struct UiSvgHitShape {
    UiElementHandle target;
    // Whether its pointer-events let it take the pointer; every shape keeps its bounds.
    bool pointer = false;
    UiSvgPolylines outline;
    bool fill = false;
    enum class RectJoin { None, Miter, Bevel } rect_join = RectJoin::None;
    double stroke_width = 0;
    std::vector<UiSvgGlyphCell> cells;
    // Its ui_svg_hit_bounds, kept when the markup is built: hit tests reject outside them first.
    std::optional<UiSvgBounds> bounds;
};

namespace svg_hit_detail {

inline double side(UiSvgPoint a, UiSvgPoint b, UiSvgPoint point) {
    return (b.x - a.x) * (point.y - a.y) - (point.x - a.x) * (b.y - a.y);
}

/** Nonzero winding over every subpath, each implicitly closed (SVG's default fill-rule). */
inline bool inside(const UiSvgPolylines& outline, UiSvgPoint point) {
    int winding = 0;
    for (const auto& line : outline)
        for (std::size_t index = 0; index < line.size(); ++index) {
            const UiSvgPoint a = line[index], b = line[(index + 1) % line.size()];
            if (a.y <= point.y) {
                if (b.y > point.y && side(a, b, point) > 0)
                    ++winding;
            } else if (b.y <= point.y && side(a, b, point) < 0)
                --winding;
        }
    return winding != 0;
}

inline double distance_squared(UiSvgPoint a, UiSvgPoint b, UiSvgPoint point) {
    const double dx = b.x - a.x, dy = b.y - a.y;
    const double length = dx * dx + dy * dy;
    const double t =
        length > 0 ? std::clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / length, 0.0, 1.0)
                   : 0.0;
    const double x = point.x - (a.x + dx * t), y = point.y - (a.y + dy * t);
    return x * x + y * y;
}

/** An ellipse's outline, fine enough that a stroke band stays within a thousandth of its radius. */
inline std::vector<UiSvgPoint> ellipse(double cx, double cy, double rx, double ry, double from = 0,
                                       double to = 2 * std::numbers::pi, int segments = 64) {
    std::vector<UiSvgPoint> points;
    for (int step = 0; step <= segments; ++step) {
        const double angle = from + (to - from) * step / segments;
        points.push_back({cx + rx * std::cos(angle), cy + ry * std::sin(angle)});
    }
    return points;
}

/** The numbers of a list (`x,y x,y` or `x y x y`) as path data reads them, nullopt for other text. */
inline std::optional<std::vector<double>> numbers(std::string_view text) {
    svg_path_detail::Reader reader(text);
    std::vector<double> values;
    while (!reader.done()) {
        const auto value = reader.number();
        if (!value)
            return std::nullopt;
        values.push_back(*value);
    }
    return values;
}

} // namespace svg_hit_detail

/** A root's viewBox (min-x, min-y, width, height); nullopt without a usable one. */
inline std::optional<std::array<double, 4>> ui_svg_view_box(std::string_view text) {
    const auto values = svg_hit_detail::numbers(text);
    if (!values || values->size() != 4 || (*values)[2] <= 0 || (*values)[3] <= 0)
        return std::nullopt;
    return std::array<double, 4>{(*values)[0], (*values)[1], (*values)[2], (*values)[3]};
}

inline std::optional<std::array<double, 4>> ui_svg_view_box(const UiElementRecord& root) {
    const auto box = root.attributes.find("viewBox");
    return box == root.attributes.end() ? std::nullopt : ui_svg_view_box(box->second);
}

inline std::string_view ui_svg_aspect_ratio(const UiElementRecord& root) {
    const auto ratio = root.attributes.find("preserveAspectRatio");
    return ratio == root.attributes.end() ? std::string_view{} : std::string_view(ratio->second);
}

/** Map root user coordinates to the viewport for painting, screen matrices and pointer hits. */
struct UiSvgViewport {
    double scale_x = 1, scale_y = 1;
    double x = 0, y = 0;
    UiSvgPoint to_box(UiSvgPoint user) const {
        return {user.x * scale_x + x, user.y * scale_y + y};
    }
    UiSvgPoint to_user(UiSvgPoint box) const {
        return {(box.x - x) / scale_x, (box.y - y) / scale_y};
    }
};

inline UiSvgViewport ui_svg_viewport(const std::optional<std::array<double, 4>>& view_box,
                                     double width, double height, double unit,
                                     std::string_view aspect) {
    if (!view_box)
        return {unit, unit};
    const auto& [left, top, w, h] = *view_box;
    const double sx = width / w, sy = height / h;
    aspect = detail::trim_css_token(aspect);
    if (aspect == "none")
        return {sx, sy, -left * sx, -top * sy};
    if (aspect.empty())
        aspect = "xMidYMid";
    const auto alignment = [](std::string_view value) -> double {
        if (value == "Min")
            return 0;
        if (value == "Mid")
            return .5;
        if (value == "Max")
            return 1;
        throw std::runtime_error("Unsupported retained SVG alignment.");
    };
    if (aspect.size() < 8 || aspect[0] != 'x' || aspect[4] != 'Y' ||
        (aspect.size() > 8 && aspect.find_first_of(" \t\r\n", 8) != 8))
        throw std::runtime_error("Unsupported retained SVG preserveAspectRatio.");
    const auto mode = detail::trim_css_token(aspect.substr(8));
    if (!mode.empty() && mode != "meet" && mode != "slice")
        throw std::runtime_error("Unsupported retained SVG scaling mode.");
    const double scale = mode == "slice" ? std::max(sx, sy) : std::min(sx, sy);
    return {scale, scale, (width - w * scale) * alignment(aspect.substr(1, 3)) - left * scale,
            (height - h * scale) * alignment(aspect.substr(5, 3)) - top * scale};
}

/** Whether `point` hits the shape: its fill, its stroke band or one of its glyph cells. */
inline bool ui_svg_hits(const UiSvgHitShape& shape, UiSvgPoint point) {
    if (!shape.pointer)
        return false;
    if (shape.bounds) {
        // Outside its bounds nothing hits; the slack leaves every rounding edge to the exact test.
        const auto& [left, top, right, bottom] = *shape.bounds;
        const double width = right - left, height = bottom - top;
        const double slack = std::max(0.0, shape.stroke_width) / 2 +
                             1e-9 * (1 + std::abs(left) + std::abs(top) + width + height);
        if (point.x < left - slack || point.x > right + slack || point.y < top - slack ||
            point.y > bottom + slack)
            return false;
        // A segment distance test rounds the ends. At a sharp rectangle corner
        // the stroke instead extends to the miter or stops at the bevel.
        if (shape.rect_join != UiSvgHitShape::RectJoin::None && shape.stroke_width > 0) {
            const double dx = std::max(left - point.x, point.x - right);
            const double dy = std::max(top - point.y, point.y - bottom);
            if (dx > 0 && dy > 0) {
                const double distance =
                    shape.rect_join == UiSvgHitShape::RectJoin::Miter ? std::max(dx, dy) : dx + dy;
                return distance <= shape.stroke_width / 2;
            }
        }
    }
    if (shape.fill && svg_hit_detail::inside(shape.outline, point))
        return true;
    if (shape.stroke_width > 0) {
        const double reach = shape.stroke_width / 2;
        for (const auto& line : shape.outline)
            for (std::size_t index = 1; index < line.size(); ++index)
                if (svg_hit_detail::distance_squared(line[index - 1], line[index], point) <=
                    reach * reach)
                    return true;
    }
    for (const auto& cell : shape.cells) {
        const double dx = point.x - cell.origin.x, dy = point.y - cell.origin.y;
        const double along = dx * cell.direction.x + dy * cell.direction.y;
        const double across = -dx * cell.direction.y + dy * cell.direction.x;
        if (along >= 0 && along <= cell.advance && across >= -cell.ascent && across <= cell.descent)
            return true;
    }
    return false;
}

/** Layout bounds in user units do not depend on stroke paint or pointer-events. */
inline std::optional<UiSvgBounds> ui_svg_hit_bounds(const UiSvgHitShape& shape) {
    UiSvgBounds bounds;
    const auto add = [&](UiSvgPoint point) {
        bounds.include({point.x, point.y, point.x, point.y});
    };
    for (const auto& line : shape.outline)
        for (const auto point : line)
            add(point);
    for (const auto& cell : shape.cells) {
        const double c = cell.direction.x, s = cell.direction.y;
        for (const double along : {0.0, cell.advance})
            for (const double across : {-cell.ascent, cell.descent})
                add({cell.origin.x + along * c - across * s,
                     cell.origin.y + along * s + across * c});
    }
    if (bounds.left > bounds.right)
        return std::nullopt;
    return bounds;
}

/**
 * A basic shape's outline from its geometry attributes (SVG 1.1 §9): rectangles with their
 * corner radii, circles and ellipses, lines, polylines, polygons, and path data; nullopt for
 * points or path data outside what flattens.
 */
inline std::optional<UiSvgPolylines>
ui_svg_shape_outline(const UiElementRecord& record, std::string_view join,
                     UiSvgHitShape::RectJoin& rect_join,
                     const std::function<double(std::string_view)>& number) {
    using std::numbers::pi;
    const auto& tag = record.tag;
    // An image takes the pointer across its viewport rectangle.
    if (tag == "image") {
        const double x = number("x"), y = number("y"), width = number("width"),
                     height = number("height");
        return UiSvgPolylines{
            {{x, y}, {x + width, y}, {x + width, y + height}, {x, y + height}, {x, y}}};
    }
    if (tag == "rect") {
        const double x = number("x"), y = number("y"), width = number("width"),
                     height = number("height");
        // A missing radius takes the other's; both clamp to half the side (SVG 2 §10.2).
        double rx = record.attributes.contains("rx") ? number("rx") : number("ry");
        double ry = record.attributes.contains("ry") ? number("ry") : rx;
        rx = std::clamp(rx, 0.0, width / 2);
        ry = std::clamp(ry, 0.0, height / 2);
        if (rx == 0 || ry == 0) {
            if (join.empty() || join == "miter")
                rect_join = UiSvgHitShape::RectJoin::Miter;
            else if (join == "bevel")
                rect_join = UiSvgHitShape::RectJoin::Bevel;
            return UiSvgPolylines{
                {{x, y}, {x + width, y}, {x + width, y + height}, {x, y + height}, {x, y}}};
        }
        std::vector<UiSvgPoint> line;
        const auto corner = [&](double cx, double cy, double from) {
            const auto arc = svg_hit_detail::ellipse(cx, cy, rx, ry, from, from + pi / 2, 16);
            line.insert(line.end(), arc.begin(), arc.end());
        };
        corner(x + width - rx, y + ry, -pi / 2);
        corner(x + width - rx, y + height - ry, 0);
        corner(x + rx, y + height - ry, pi / 2);
        corner(x + rx, y + ry, pi);
        line.push_back(line.front());
        return UiSvgPolylines{line};
    }
    if (tag == "circle")
        return UiSvgPolylines{
            svg_hit_detail::ellipse(number("cx"), number("cy"), number("r"), number("r"))};
    if (tag == "ellipse")
        return UiSvgPolylines{
            svg_hit_detail::ellipse(number("cx"), number("cy"), number("rx"), number("ry"))};
    if (tag == "line")
        return UiSvgPolylines{{{number("x1"), number("y1")}, {number("x2"), number("y2")}}};
    if (tag == "polyline" || tag == "polygon") {
        const auto found = record.attributes.find("points");
        const auto values =
            svg_hit_detail::numbers(found == record.attributes.end() ? "" : found->second);
        if (!values)
            return std::nullopt;
        std::vector<UiSvgPoint> line;
        for (std::size_t index = 0; index + 1 < values->size(); index += 2)
            line.push_back({(*values)[index], (*values)[index + 1]});
        if (tag == "polygon" && !line.empty())
            line.push_back(line.front());
        return UiSvgPolylines{line};
    }
    if (tag == "path") {
        const auto found = record.attributes.find("d");
        return found == record.attributes.end() ? std::optional<UiSvgPolylines>{UiSvgPolylines{}}
                                                : ui_svg_path_polylines(found->second);
    }
    return UiSvgPolylines{};
}

} // namespace bbl::pal
