#pragma once

#include "pal_ui_svg_hit.hpp"
#include <bblite/pal_canvas_pixels.hpp>
#include <lunasvg/lunasvg.h>

namespace bbl::pal::svg_coverage {

/** Blend a covered solid pixel into LunaSVG's premultiplied BGRA surface. */
template <typename Coverage>
void raster(lunasvg::Bitmap& bitmap, const lunasvg::Box& box, const CanvasRgba& paint,
            Coverage coverage) {
    const auto clamp = [](float pos, int extent) {
        return static_cast<int>(std::clamp(pos, 0.f, static_cast<float>(extent)));
    };
    const int end_x = clamp(std::ceil(box.x + box.w), bitmap.width());
    const int end_y = clamp(std::ceil(box.y + box.h), bitmap.height());
    const std::uint8_t bgra[] = {paint.blue, paint.green, paint.red, paint.alpha};
    for (int y = clamp(box.y, bitmap.height()); y < end_y; ++y) {
        auto* row = bitmap.data() + static_cast<std::size_t>(y) * bitmap.stride();
        for (int x = clamp(box.x, bitmap.width()); x < end_x; ++x) {
            const double amount = coverage(x, y);
            const double keep = 1.0 - amount * paint.alpha / 255.0;
            auto* pixel = row + x * 4;
            for (int i = 0; i < 4; ++i)
                pixel[i] =
                    static_cast<std::uint8_t>(std::lround(amount * bgra[i] + keep * pixel[i]));
        }
    }
}

inline bool draw(lunasvg::Bitmap& bitmap, const lunasvg::Element& shape,
                 const lunasvg::Matrix& scale, const CanvasRgba& color) {
    const auto matrix = scale * shape.getGlobalMatrix();
    auto box = shape.getBoundingBox();
    box.transform(matrix);
    if (!(box.w > 0 && box.h > 0 && std::isfinite(box.x + box.y + box.w + box.h)))
        return false;
    if (shape.hasAttribute("r") && box.w <= 1 && box.h <= 1 && matrix.b == 0 && matrix.c == 0) {
        // A subpixel dot has a one-pixel radial coverage ramp, attenuated by
        // its projected diameter. Integrating its area instead makes it fade quadratically.
        const float cx = box.x + box.w * .5f, cy = box.y + box.h * .5f;
        const double diameter = (box.w + box.h) * .5;
        raster(bitmap, {cx - 1, cy - 1, 2, 2}, color, [&](int x, int y) {
            return diameter * std::max(0., 1. - std::hypot(x + .5 - cx, y + .5 - cy));
        });
        return true;
    }

    // Small transformed compound polygons use four rotated-grid samples per pixel.
    // Keep curves, winding variants and expensive fills in the scanline renderer.
    if (!shape.hasAttribute("d") || (matrix.b == 0 && matrix.c == 0))
        return false;
    const auto& data = shape.getAttribute("d");
    if (data.find_first_of("AaCcSsQqTt") != std::string::npos)
        return false;
    auto outline = ui_svg_path_polylines(data);
    if (!outline || outline->size() < 2)
        return false;
    std::size_t edges = 0;
    for (auto& line : *outline) {
        edges += line.size();
        for (auto& p : line)
            p = {matrix.a * p.x + matrix.c * p.y + matrix.e,
                 matrix.b * p.x + matrix.d * p.y + matrix.f};
    }
    constexpr UiSvgPoint samples[] = {{.375, .125}, {.875, .375}, {.125, .625}, {.625, .875}};
    constexpr double max_edge_tests = 65536;
    if ((box.w + 1.) * (box.h + 1.) * static_cast<double>(edges) * std::size(samples) >
        max_edge_tests)
        return false;
    raster(bitmap, box, color, [&](int x, int y) {
        int count = 0;
        for (const auto p : samples)
            count += svg_hit_detail::inside(*outline, {x + p.x, y + p.y});
        return count * .25;
    });
    return true;
}

/** LunaSVG already applied the viewBox at the intrinsic size. Map that viewport to
 * the layout size without stretching the image or mutating the shared document. */
inline lunasvg::Matrix viewport_matrix(lunasvg::Document& document, int width, int height,
                                       float density) {
    const auto root = document.documentElement();
    const auto view = ui_svg_view_box(root.getAttribute("viewBox"));
    if (!view)
        return {density, 0, 0, density, 0, 0};
    const auto& aspect = root.getAttribute("preserveAspectRatio");
    const auto source = ui_svg_viewport(view, document.width(), document.height(), 1, aspect);
    const auto target = ui_svg_viewport(view, width, height, 1, aspect);
    const double sx = target.scale_x / source.scale_x, sy = target.scale_y / source.scale_y;
    return {static_cast<float>(sx),
            0,
            0,
            static_cast<float>(sy),
            static_cast<float>(target.x - source.x * sx),
            static_cast<float>(target.y - source.y * sy)};
}

/** Preserve document order. Only simple, independently composited fills can
 * be drawn layer by layer. Leave other documents entirely to LunaSVG. */
inline lunasvg::Bitmap render(lunasvg::Document& document, int width, int height, float density) {
    if (!(document.width() > 0 && document.height() > 0))
        return {};
    const auto scale = viewport_matrix(document, width, height, density);
    lunasvg::Bitmap bitmap(width, height);
    if (bitmap.isNull())
        return {};
    bitmap.clear(0);
    if (document.querySelectorAll("circle,path[transform],g[transform] path").empty() ||
        document.querySelectorAll("svg").size() != 1 ||
        document.querySelectorAll("*").size() !=
            document.querySelectorAll("svg,g,circle,path,rect").size() ||
        !document
             .querySelectorAll(
                 "[stroke]:not([stroke=none]),[fill-rule],[opacity],[fill-opacity],[clip-path],[mask],[filter],[style],[display],[visibility]")
             .empty()) {
        document.render(bitmap, scale);
        return bitmap;
    }

    for (const auto& shape : document.querySelectorAll("circle,path,rect")) {
        auto owner = shape;
        while (!owner.isNull() && !owner.hasAttribute("fill"))
            owner = owner.parentElement();
        const auto color = parse_canvas_rgba(owner.isNull() ? "#000" : owner.getAttribute("fill"));
        if (!color || !draw(bitmap, shape, scale, *color))
            shape.render(bitmap, scale * shape.parentElement().getGlobalMatrix());
    }
    return bitmap;
}

} // namespace bbl::pal::svg_coverage
