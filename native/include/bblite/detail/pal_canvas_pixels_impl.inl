#pragma once

#include <bblite/detail/css_color_names.inl>
#include <bblite/pal_canvas_pixels.hpp>

#include <algorithm>
#include <cctype>
#include <charconv>
#include <cstdlib>
#include <cstring>
#include <system_error>

namespace bbl::pal {

BBLITE_CANVAS_INLINE std::array<CanvasCoverageBand, 3> canvas_coverage_bands(double start,
                                                                             double end) {
    std::array<CanvasCoverageBand, 3> result{};
    if (!std::isfinite(start) || !std::isfinite(end) || end <= start)
        return result;
    const double first_pixel = std::floor(start);
    if (end <= first_pixel + 1.0) {
        result[0] = {first_pixel, first_pixel + 1.0, end - start};
        return result;
    }
    std::size_t count = 0;
    if (start > first_pixel) {
        result[count++] = {first_pixel, first_pixel + 1.0, first_pixel + 1.0 - start};
        start = first_pixel + 1.0;
    }
    const double last_pixel = std::floor(end);
    if (last_pixel > start)
        result[count++] = {start, last_pixel, 1.0};
    if (end > last_pixel)
        result[count] = {last_pixel, last_pixel + 1.0, end - last_pixel};
    return result;
}

BBLITE_CANVAS_INLINE UiElementRecord::CanvasDrawCommand
canvas_rect_draw(const UiElementRecord::CanvasDrawingState& state, double x, double y, double width,
                 double height) {
    UiElementRecord::CanvasDrawCommand draw;
    draw.color = state.fill_style;
    if (width == 0.0 || height == 0.0)
        return draw;
    draw.points = {canvas_transformed(state.transform, x, y),
                   canvas_transformed(state.transform, x + width, y),
                   canvas_transformed(state.transform, x + width, y + height),
                   canvas_transformed(state.transform, x, y + height)};
    if (std::any_of(draw.points.begin(), draw.points.end(), [](const auto& point) {
            return !std::isfinite(point.x) || !std::isfinite(point.y);
        }))
        draw.points.clear();
    else
        draw.contour_ends = {4};
    draw.convex_contours = true;
    return draw;
}

BBLITE_CANVAS_INLINE void retain_canvas_fill_rect(UiElementRecord::CanvasState& canvas, double x,
                                                  double y, double width, double height,
                                                  bool opaque) {
    const auto& transform = canvas.drawing.transform;
    if (!canvas_axis_aligned(transform)) {
        auto draw = canvas_rect_draw(canvas.drawing, x, y, width, height);
        if (!draw.points.empty())
            canvas.draws.push_back(std::move(draw));
        return;
    }
    const double x0 = x * transform.a + transform.e;
    const double y0 = y * transform.d + transform.f;
    const double x1 = (x + width) * transform.a + transform.e;
    const double y1 = (y + height) * transform.d + transform.f;
    if (!std::isfinite(x0) || !std::isfinite(y0) || !std::isfinite(x1) || !std::isfinite(y1))
        return;
    const double left = std::max(0.0, std::min(x0, x1));
    const double top = std::max(0.0, std::min(y0, y1));
    const double right = std::min(canvas.width, std::max(x0, x1));
    const double bottom = std::min(canvas.height, std::max(y0, y1));
    if (right <= left || bottom <= top)
        return;
    if (opaque && left == 0.0 && top == 0.0 && right == canvas.width && bottom == canvas.height) {
        canvas.draws.clear();
    }
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::FillRect;
    draw.color = canvas.drawing.fill_style;
    draw.destination_x = left;
    draw.destination_y = top;
    draw.destination_width = right - left;
    draw.destination_height = bottom - top;
    canvas.draws.push_back(std::move(draw));
}

/** Clears a backing-space rectangle, as `retain_canvas_clear_rect` says. */
inline void clear_canvas_area(UiElementRecord::CanvasState& canvas, CanvasBounds clear) {
    constexpr double tolerance = 1e-6;
    clear = {std::max(0.0, clear.left), std::max(0.0, clear.top),
             std::min(canvas.width, clear.right), std::min(canvas.height, clear.bottom)};
    if (clear.right <= clear.left || clear.bottom <= clear.top ||
        (canvas.draws.empty() && canvas.pixels.empty()))
        return;
    if (clear.left <= tolerance && clear.top <= tolerance &&
        clear.right >= canvas.width - tolerance && clear.bottom >= canvas.height - tolerance) {
        canvas.draws.clear();
        std::fill(canvas.pixels.begin(), canvas.pixels.end(), std::uint8_t{0});
        return;
    }
    std::vector<UiElementRecord::CanvasDrawCommand> kept;
    kept.reserve(canvas.draws.size());
    for (auto& draw : canvas.draws) {
        const auto bounds = canvas_draw_bounds(draw);
        if (!bounds)
            throw std::runtime_error("A partial Canvas2D clearRect over text is not represented.");
        // Only the visible part of a draw matters.
        const CanvasBounds visible{std::max(bounds->left, 0.0), std::max(bounds->top, 0.0),
                                   std::min(bounds->right, canvas.width),
                                   std::min(bounds->bottom, canvas.height)};
        if (visible.right <= visible.left || visible.bottom <= visible.top)
            continue;
        if (visible.left >= clear.left && visible.right <= clear.right &&
            visible.top >= clear.top && visible.bottom <= clear.bottom)
            continue;
        if (visible.right <= clear.left || visible.left >= clear.right ||
            visible.bottom <= clear.top || visible.top >= clear.bottom) {
            kept.push_back(std::move(draw));
            continue;
        }
        if (draw.kind != UiElementRecord::CanvasDrawCommand::Kind::FillRect)
            throw std::runtime_error(
                "A Canvas2D clearRect that cuts a path or image draw is not represented.");
        // A filled rectangle minus the clear: up to four exact pieces.
        const auto piece = [&kept, &draw](double left, double top, double right, double bottom) {
            if (right <= left || bottom <= top)
                return;
            auto part = draw;
            part.destination_x = left;
            part.destination_y = top;
            part.destination_width = right - left;
            part.destination_height = bottom - top;
            kept.push_back(std::move(part));
        };
        const double middle_top = std::max(visible.top, clear.top);
        const double middle_bottom = std::min(visible.bottom, clear.bottom);
        piece(visible.left, visible.top, visible.right, clear.top);
        piece(visible.left, middle_top, clear.left, middle_bottom);
        piece(clear.right, middle_top, visible.right, middle_bottom);
        piece(visible.left, clear.bottom, visible.right, visible.bottom);
    }
    canvas.draws = std::move(kept);
    const auto columns = static_cast<std::size_t>(std::floor(canvas.width));
    if (!canvas.pixels.empty() && columns > 0) {
        const std::size_t rows = canvas.pixels.size() / (columns * 4);
        // The pixels whose centres i + 0.5 lie in [start, end): i from ceil(start - 0.5) up to
        // ceil(end - 0.5).
        const auto covered = [](double start, double end, std::size_t count) {
            const auto edge = [count](double value) {
                return static_cast<std::size_t>(
                    std::clamp(std::ceil(value - 0.5), 0.0, static_cast<double>(count)));
            };
            return std::pair{edge(start), edge(end)};
        };
        const auto [first_column, end_column] = covered(clear.left, clear.right, columns);
        const auto [first_row, end_row] = covered(clear.top, clear.bottom, rows);
        if (first_column < end_column)
            for (std::size_t row = first_row; row < end_row; ++row)
                std::fill_n(canvas.pixels.begin() +
                                static_cast<std::ptrdiff_t>((row * columns + first_column) * 4),
                            (end_column - first_column) * 4, std::uint8_t{0});
    }
}

BBLITE_CANVAS_INLINE void retain_canvas_clear_rect(UiElementRecord::CanvasState& canvas, double x,
                                                   double y, double width, double height) {
    for (const double value : {x, y, width, height})
        if (!std::isfinite(value))
            return;
    const auto& transform = canvas.drawing.transform;
    constexpr double tolerance = 1e-6;
    const bool painted = !canvas.draws.empty() || !canvas.pixels.empty();
    if (!canvas_axis_aligned(transform)) {
        if (!painted)
            return;
        // Only a rotated clear that contains the whole surface is represented.
        const std::array quad{canvas_transformed(transform, x, y),
                              canvas_transformed(transform, x + width, y),
                              canvas_transformed(transform, x + width, y + height),
                              canvas_transformed(transform, x, y + height)};
        const auto inside = [&quad](double px, double py) {
            int sign = 0;
            for (std::size_t index = 0; index < quad.size(); ++index) {
                const auto& a = quad[index];
                const auto& b = quad[(index + 1) % quad.size()];
                const double side = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
                if (std::abs(side) <= tolerance)
                    continue;
                const int current = side > 0 ? 1 : -1;
                if (sign != 0 && current != sign)
                    return false;
                sign = current;
            }
            return true;
        };
        if (!inside(0, 0) || !inside(canvas.width, 0) || !inside(canvas.width, canvas.height) ||
            !inside(0, canvas.height))
            throw std::runtime_error(
                "A rotated Canvas2D clearRect that leaves part of the surface is not represented.");
        canvas.draws.clear();
        std::fill(canvas.pixels.begin(), canvas.pixels.end(), std::uint8_t{0});
        return;
    }
    const auto from = canvas_transformed(transform, x, y);
    const auto to = canvas_transformed(transform, x + width, y + height);
    clear_canvas_area(canvas, {std::min(from.x, to.x), std::min(from.y, to.y),
                               std::max(from.x, to.x), std::max(from.y, to.y)});
}
namespace canvas_color_detail {

/** A colour function's arguments: numbers, percentages or angles between commas, spaces and `/`. */
struct Argument {
    double value = 0.0;
    bool percent = false;
};

/** `source` between its parentheses as three components and an optional alpha; empty when it is not that. */
inline std::optional<std::array<Argument, 4>> arguments(std::string_view source) {
    std::array<Argument, 4> result{};
    result[3].value = 1.0;
    std::size_t count = 0;
    const auto space = [&source] {
        while (!source.empty() && std::isspace(static_cast<unsigned char>(source.front())))
            source.remove_prefix(1);
    };
    for (space(); !source.empty(); space()) {
        if (count > 0 && (source.front() == ',' || (count == 3 && source.front() == '/'))) {
            source.remove_prefix(1);
            space();
        } else if (count == 3) {
            return {};
        }
        const std::size_t end = js::decimal_literal_end(source, 0);
        if (count == result.size() || end == 0)
            return {};
        // Avoid floating-point std::from_chars (missing in Android NDK libc++) and
        // boost::charconv::from_chars (not included in js_data.hpp on Apple).
        const std::string token(source.substr(0, end));
        Argument& argument = result[count++];
        argument.value = std::strtod(token.c_str(), nullptr);
        if (!std::isfinite(argument.value))
            return {};
        source.remove_prefix(end);
        if (source.starts_with('%')) {
            argument.percent = true;
            source.remove_prefix(1);
        } else if (count == 1 && source.starts_with("deg")) {
            source.remove_prefix(3);
        }
    }
    if (count < 3)
        return {};
    return result;
}

/** CSS Color 4 `hslToRgb`: a hue in degrees, a saturation and a lightness in [0, 1], as 0 to 255. */
inline std::array<double, 3> hsl_channels(double hue, double saturation, double lightness) {
    hue = std::fmod(hue, 360.0);
    if (hue < 0.0)
        hue += 360.0;
    const auto channel = [&](double offset) {
        const double k = std::fmod(offset + hue / 30.0, 12.0);
        const double a = saturation * std::min(lightness, 1.0 - lightness);
        return std::round(255.0 *
                          (lightness - a * std::max(-1.0, std::min({k - 3.0, 9.0 - k, 1.0}))));
    };
    return {channel(0.0), channel(8.0), channel(4.0)};
}

} // namespace canvas_color_detail

BBLITE_CANVAS_INLINE std::optional<CanvasRgba> parse_canvas_rgba(std::string_view source) {
    std::string lower(source);
    for (char& letter : lower)
        letter = static_cast<char>(std::tolower(static_cast<unsigned char>(letter)));
    source = lower;
    std::array<double, 3> rgb{};
    double alpha = 1.0;
    if (source == "transparent")
        return CanvasRgba{};
    if (source.starts_with('#')) {
        source.remove_prefix(1);
        const std::size_t digits = source.size() == 3 || source.size() == 4   ? 1
                                   : source.size() == 6 || source.size() == 8 ? 2
                                                                              : 0;
        if (digits == 0)
            return {};
        for (std::size_t index = 0; index * digits < source.size(); ++index) {
            unsigned value = 0;
            const char* const start = source.data() + index * digits;
            const auto parsed = std::from_chars(start, start + digits, value, 16);
            if (parsed.ec != std::errc{} || parsed.ptr != start + digits)
                return {};
            const double channel = digits == 1 ? value * 17 : value;
            if (index == 3)
                alpha = channel / 255.0;
            else
                rgb[index] = channel;
        }
    } else if (const std::size_t open = source.find('('); open != std::string_view::npos) {
        const std::string_view name = source.substr(0, open);
        const bool hsl = name == "hsl" || name == "hsla";
        if ((!hsl && name != "rgb" && name != "rgba") || !source.ends_with(')'))
            return {};
        const auto given =
            canvas_color_detail::arguments(source.substr(open + 1, source.size() - open - 2));
        if (!given)
            return {};
        const auto& [first, second, third, opacity] = *given;
        if (hsl) {
            if (first.percent || !second.percent || !third.percent)
                return {};
            rgb = canvas_color_detail::hsl_channels(first.value,
                                                    std::clamp(second.value / 100.0, 0.0, 1.0),
                                                    std::clamp(third.value / 100.0, 0.0, 1.0));
        } else {
            for (std::size_t index = 0; index < rgb.size(); ++index) {
                const auto& component = (*given)[index];
                rgb[index] = component.percent ? component.value * 2.55 : component.value;
            }
        }
        alpha = opacity.percent ? opacity.value / 100.0 : opacity.value;
    } else {
        const auto named = std::ranges::lower_bound(css_named_colors, source, {},
                                                    &CssNamedColor::name);
        if (named == css_named_colors.end() || named->name != source)
            return {};
        for (std::size_t index = 0; index < rgb.size(); ++index)
            rgb[index] = (named->rgb >> (16 - 8 * index)) & 0xffu;
    }
    alpha = std::clamp(alpha, 0.0, 1.0);
    const auto channel = [alpha](double component) {
        return static_cast<std::uint8_t>(std::clamp(std::lround(component * alpha), 0l, 255l));
    };
    return CanvasRgba{channel(rgb[0]), channel(rgb[1]), channel(rgb[2]),
                      static_cast<std::uint8_t>(std::lround(alpha * 255.0))};
}

BBLITE_CANVAS_INLINE CanvasRgba canvas_rgba(std::string_view source) {
    if (const auto color = parse_canvas_rgba(source))
        return *color;
    throw std::runtime_error("The Canvas2D colour '" + std::string(source) +
                             "' is not represented.");
}

BBLITE_CANVAS_INLINE void reset_canvas(UiElementRecord::CanvasState& canvas, double width,
                                       double height) {
    canvas = {};
    canvas.width = std::max(0.0, std::floor(width));
    canvas.height = std::max(0.0, std::floor(height));
}

BBLITE_CANVAS_INLINE void put_canvas_image_data(UiElementRecord::CanvasState& canvas,
                                                std::span<const std::uint8_t> source,
                                                double source_width, double source_height,
                                                double destination_x, double destination_y) {
    const int width = std::max(0, static_cast<int>(std::floor(source_width)));
    const int height = std::max(0, static_cast<int>(std::floor(source_height)));
    const int target_width = std::max(0, static_cast<int>(std::floor(canvas.width)));
    const int target_height = std::max(0, static_cast<int>(std::floor(canvas.height)));
    const std::size_t required = static_cast<std::size_t>(width) * height * 4;
    if (source.size() < required) {
        throw std::runtime_error("Canvas ImageData RGBA storage is smaller than its dimensions.");
    }
    const std::size_t target_size = static_cast<std::size_t>(target_width) * target_height * 4;
    if (canvas.pixels.size() != target_size) {
        canvas.pixels.assign(target_size, 0);
    }
    const long long dx = js::to_int32(destination_x);
    const long long dy = js::to_int32(destination_y);
    if (!canvas.draws.empty())
        clear_canvas_area(canvas,
                          {static_cast<double>(dx), static_cast<double>(dy),
                           static_cast<double>(dx + width), static_cast<double>(dy + height)});
    // The columns and rows of the source that land on the canvas.
    const long long left = std::max(0ll, -dx);
    const long long right = std::min<long long>(width, target_width - dx);
    const long long top = std::max(0ll, -dy);
    const long long bottom = std::min<long long>(height, target_height - dy);
    if (left >= right)
        return;
    const auto row_bytes = static_cast<std::size_t>(right - left) * 4;
    for (long long y = top; y < bottom; ++y) {
        const auto row = source.subspan(static_cast<std::size_t>(y * width + left) * 4, row_bytes);
        const auto offset = static_cast<std::size_t>((dy + y) * target_width + dx + left) * 4;
        const auto target = std::span(canvas.pixels).subspan(offset, row_bytes);
        std::ranges::copy(row, target.begin());
        premultiply_image_alpha(target);
    }
}

BBLITE_CANVAS_INLINE std::shared_ptr<const UiElementRecord::CanvasBitmap>
canvas_bitmap(DecodedImage image) {
    premultiply_image_alpha(image);
    auto bitmap = std::make_shared<UiElementRecord::CanvasBitmap>();
    bitmap->width = image.width;
    bitmap->height = image.height;
    bitmap->pixels = std::move(image.rgba);
    return bitmap;
}

BBLITE_CANVAS_INLINE std::optional<UiElementRecord::CanvasDrawCommand>
canvas_image_draw(const UiElementRecord::CanvasDrawingState& state, const CanvasImageSource& image,
                  double sx, double sy, double sw, double sh, double dx, double dy, double dw,
                  double dh) {
    for (const double value : {sx, sy, sw, sh, dx, dy, dw, dh})
        if (!std::isfinite(value))
            return std::nullopt;
    if (sw == 0.0 || sh == 0.0 || dw == 0.0 || dh == 0.0 || image->width <= 0 || image->height <= 0)
        return std::nullopt;
    // Both rectangles normalize, as in Chromium.
    normalize_extent(sx, sw);
    normalize_extent(sy, sh);
    normalize_extent(dx, dw);
    normalize_extent(dy, dh);
    // The source rectangle clips to the image, the destination in proportion.
    const double left = std::max(sx, 0.0);
    const double top = std::max(sy, 0.0);
    const double right = std::min(sx + sw, static_cast<double>(image->width));
    const double bottom = std::min(sy + sh, static_cast<double>(image->height));
    if (right <= left || bottom <= top)
        return std::nullopt;
    const double x_scale = dw / sw;
    const double y_scale = dh / sh;
    dx += (left - sx) * x_scale;
    dy += (top - sy) * y_scale;
    dw = (right - left) * x_scale;
    dh = (bottom - top) * y_scale;
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Blit;
    draw.bitmap = image;
    draw.source_x = left;
    draw.source_y = top;
    draw.source_width = right - left;
    draw.source_height = bottom - top;
    // The destination rectangle under the current transform.
    const auto& transform = state.transform;
    draw.points = {canvas_transformed(transform, dx, dy),
                   canvas_transformed(transform, dx + dw, dy),
                   canvas_transformed(transform, dx + dw, dy + dh),
                   canvas_transformed(transform, dx, dy + dh)};
    draw.nearest_sampling = !state.image_smoothing_enabled;
    // Filter a whole bitmap once at the backing-store resolution. Readback and the
    // compositor then sample the same pixels, independent of later state changes.
    if (!draw.nearest_sampling && state.image_smoothing_quality != "low" && left == 0 && top == 0 &&
        right == draw.bitmap->width && bottom == draw.bitmap->height) {
        const auto& origin = draw.points[0];
        const auto length = [&](const auto& end) {
            return std::round(std::hypot(end.x - origin.x, end.y - origin.y));
        };
        const double width = length(draw.points[1]), height = length(draw.points[3]);
        if (width >= 1 && height >= 1 && width <= right && height <= bottom &&
            (width < right || height < bottom)) {
            const int w = static_cast<int>(width), h = static_cast<int>(height);
            auto pixels =
                resample_rgba({draw.bitmap->width, draw.bitmap->height, draw.bitmap->pixels}, w, h);
            draw.bitmap = std::make_shared<UiElementRecord::CanvasBitmap>(w, h, std::move(pixels));
            draw.source_width = width;
            draw.source_height = height;
        }
    }
    return draw;
}

/** Composites one premultiplied colour over a raster's pixel, quantized as after every draw. */
inline void blend_canvas_pixel(std::uint8_t* pixel, const std::array<float, 4>& source) {
    const float keep = 1.0f - source[3];
    for (std::size_t channel = 0; channel < 4; ++channel)
        pixel[channel] = static_cast<std::uint8_t>(std::round(
            std::clamp(source[channel] + (pixel[channel] / 255.0f) * keep, 0.0f, 1.0f) * 255.0f));
}

BBLITE_CANVAS_INLINE void paint_canvas_draw(CanvasRaster& raster,
                                            const UiElementRecord::CanvasDrawCommand& draw) {
    using Kind = UiElementRecord::CanvasDrawCommand::Kind;
    if (raster.columns <= 0 || raster.rows <= 0)
        return;
    if (draw.kind == Kind::Text)
        throw std::runtime_error("Reading back a Canvas2D text draw is not represented.");
    const long long left = raster.x;
    const long long top = raster.y;
    const long long right = raster.x + raster.columns;
    const long long bottom = raster.y + raster.rows;
    // The pixels from `start` up to `end` along one axis, clamped to [low, high).
    const auto axis_pixels = [](double start, double end, long long low, long long high) {
        const auto within = [low, high](double value) {
            return static_cast<long long>(
                std::clamp(value, static_cast<double>(low), static_cast<double>(high)));
        };
        return std::pair{within(start), within(end)};
    };
    const auto at = [&](long long px, long long py) -> std::uint8_t* {
        return &raster.pixels[static_cast<std::size_t>(((py - top) * raster.columns + (px - left)) *
                                                       4)];
    };
    const auto blend = [&](long long px, long long py, const std::array<float, 4>& source) {
        blend_canvas_pixel(at(px, py), source);
    };
    if (draw.kind != Kind::Blit) {
        const auto color = canvas_rgba(draw.color);
        const auto covered = [&](float coverage) {
            return std::array<float, 4>{
                color.red / 255.0f * coverage, color.green / 255.0f * coverage,
                color.blue / 255.0f * coverage, color.alpha / 255.0f * coverage};
        };
        if (draw.kind == Kind::Fill) {
            const auto bounds = canvas_draw_bounds(draw);
            if (!bounds)
                return;
            const auto [first_row, end_row] =
                axis_pixels(std::floor(bounds->top), std::ceil(bounds->bottom), top, bottom);
            const auto [first_column, end_column] =
                axis_pixels(std::floor(bounds->left), std::ceil(bounds->right), left, right);
            if (first_row >= end_row || first_column >= end_column)
                return;
            const auto columns = static_cast<std::size_t>(end_column - first_column);
            const auto coverage =
                canvas_fill_coverage(draw, first_column, first_row, columns,
                                     static_cast<std::size_t>(end_row - first_row));
            for (auto py = first_row; py < end_row; ++py)
                for (auto px = first_column; px < end_column; ++px)
                    if (const float amount =
                            coverage[static_cast<std::size_t>(py - first_row) * columns +
                                     static_cast<std::size_t>(px - first_column)];
                        amount > 0.0f)
                        blend(px, py, covered(amount));
            raster.blank = false;
            return;
        }
        const auto xs =
            canvas_coverage_bands(draw.destination_x, draw.destination_x + draw.destination_width);
        const auto ys =
            canvas_coverage_bands(draw.destination_y, draw.destination_y + draw.destination_height);
        for (const auto& band_y : ys)
            for (const auto& band_x : xs) {
                const auto coverage = static_cast<float>(band_x.coverage * band_y.coverage);
                if (coverage <= 0.0f)
                    continue;
                const auto source = covered(coverage);
                const auto [first_row, end_row] =
                    axis_pixels(band_y.start, band_y.end, top, bottom);
                const auto [first_column, end_column] =
                    axis_pixels(band_x.start, band_x.end, left, right);
                for (auto py = first_row; py < end_row; ++py)
                    for (auto px = first_column; px < end_column; ++px)
                        blend(px, py, source);
                if (first_row < end_row && first_column < end_column)
                    raster.blank = false;
            }
        return;
    }
    // The source's premultiplied pixels.
    const int source_width = draw.bitmap->width;
    const int source_height = draw.bitmap->height;
    const auto& texels = draw.bitmap->pixels;
    if (draw.points.size() != 4 || source_width <= 0 || source_height <= 0 ||
        texels.size() < static_cast<std::size_t>(source_width) * source_height * 4)
        return;
    // The destination quad maps the unit square: origin, u edge, v edge.
    const auto origin = draw.points[0];
    const double ux = draw.points[1].x - origin.x;
    const double uy = draw.points[1].y - origin.y;
    const double vx = draw.points[3].x - origin.x;
    const double vy = draw.points[3].y - origin.y;
    const double determinant = ux * vy - uy * vx;
    if (std::abs(determinant) < 1e-12)
        return;
    // Fast path for axis-aligned 1:1 unscaled integer blits within source bounds:
    // direct row pointers with integer premultiplied source-over (or memcpy onto blank dst).
    const bool fast_blit =
        uy == 0.0 && vx == 0.0 && ux > 0.0 && vy > 0.0 && ux == draw.source_width &&
        vy == draw.source_height && draw.points[2].x == origin.x + ux &&
        draw.points[2].y == origin.y + vy && std::isfinite(origin.x) &&
        std::isfinite(origin.y) && std::isfinite(draw.source_x) &&
        std::isfinite(draw.source_y) && std::floor(origin.x) == origin.x &&
        std::floor(origin.y) == origin.y && std::floor(draw.source_x) == draw.source_x &&
        std::floor(draw.source_y) == draw.source_y && std::floor(ux) == ux &&
        std::floor(vy) == vy && origin.x >= -1e9 && origin.x <= 1e9 && origin.y >= -1e9 &&
        origin.y <= 1e9 && draw.source_x >= 0.0 && draw.source_y >= 0.0 &&
        draw.source_x + ux <= static_cast<double>(source_width) &&
        draw.source_y + vy <= static_cast<double>(source_height);
    if (fast_blit) {
        const auto ox = static_cast<long long>(origin.x);
        const auto oy = static_cast<long long>(origin.y);
        const auto sx0 = static_cast<long long>(draw.source_x);
        const auto sy0 = static_cast<long long>(draw.source_y);
        const auto blit_w = static_cast<long long>(ux);
        const auto blit_h = static_cast<long long>(vy);
        const long long first_col = std::max(ox, left);
        const long long end_col = std::min(ox + blit_w, right);
        const long long first_row = std::max(oy, top);
        const long long end_row = std::min(oy + blit_h, bottom);
        if (first_col < end_col && first_row < end_row) {
            const std::size_t count = static_cast<std::size_t>(end_col - first_col);
            for (long long py = first_row; py < end_row; ++py) {
                const std::uint8_t* src_row =
                    texels.data() +
                    (static_cast<std::size_t>(sy0 + (py - oy)) *
                         static_cast<std::size_t>(source_width) +
                     static_cast<std::size_t>(sx0 + (first_col - ox))) *
                        4;
                std::uint8_t* dst_row = at(first_col, py);
                if (raster.blank) {
                    std::memcpy(dst_row, src_row, count * 4);
                } else {
                    for (std::size_t i = 0; i < count; ++i) {
                        const std::uint8_t* s = src_row + i * 4;
                        std::uint8_t* d = dst_row + i * 4;
                        const std::uint8_t sa = s[3];
                        if (sa == 255) {
                            std::memcpy(d, s, 4);
                        } else if (sa != 0 || s[0] != 0 || s[1] != 0 || s[2] != 0) {
                            const std::uint32_t inv_a = 255u - sa;
                            for (std::size_t c = 0; c < 4; ++c) {
                                const std::uint32_t blended =
                                    static_cast<std::uint32_t>(s[c]) +
                                    (static_cast<std::uint32_t>(d[c]) * inv_a + 127u) / 255u;
                                d[c] = static_cast<std::uint8_t>(blended > 255u ? 255u
                                                                                : blended);
                            }
                        }
                    }
                }
            }
            raster.blank = false;
        }
        return;
    }
    const auto texel = [&](int tx, int ty) {
        tx = std::clamp(tx, 0, source_width - 1);
        ty = std::clamp(ty, 0, source_height - 1);
        const std::size_t offset =
            (static_cast<std::size_t>(ty) * source_width + static_cast<std::size_t>(tx)) * 4;
        return std::array<float, 4>{texels[offset] / 255.0f, texels[offset + 1] / 255.0f,
                                    texels[offset + 2] / 255.0f,
                                    texels[offset + 3] / 255.0f};
    };
    const auto bounds = canvas_draw_bounds(draw);
    if (!bounds)
        return;
    // Pixels whose centres the quad covers, as the UI compositor rasterizes it.
    const auto [first_row, end_row] =
        axis_pixels(std::floor(bounds->top), std::ceil(bounds->bottom), top, bottom);
    const auto [first_column, end_column] =
        axis_pixels(std::floor(bounds->left), std::ceil(bounds->right), left, right);
    for (auto py = first_row; py < end_row; ++py)
        for (auto px = first_column; px < end_column; ++px) {
            const double dx = px + 0.5 - origin.x;
            const double dy = py + 0.5 - origin.y;
            const double u = (dx * vy - dy * vx) / determinant;
            const double v = (ux * dy - uy * dx) / determinant;
            if (u < 0.0 || u >= 1.0 || v < 0.0 || v >= 1.0)
                continue;
            const double s = draw.source_x + u * draw.source_width;
            const double t = draw.source_y + v * draw.source_height;
            if (draw.nearest_sampling) {
                blend(px, py,
                      texel(static_cast<int>(std::floor(s)), static_cast<int>(std::floor(t))));
                raster.blank = false;
                continue;
            }
            // Bilinear between texel centres, clamped at the texture edge.
            const double fs = s - 0.5;
            const double ft = t - 0.5;
            const auto s0 = static_cast<int>(std::floor(fs));
            const auto t0 = static_cast<int>(std::floor(ft));
            const auto ws = static_cast<float>(fs - s0);
            const auto wt = static_cast<float>(ft - t0);
            const auto a = texel(s0, t0);
            const auto b = texel(s0 + 1, t0);
            const auto c = texel(s0, t0 + 1);
            const auto d = texel(s0 + 1, t0 + 1);
            std::array<float, 4> sample{};
            for (std::size_t channel = 0; channel < 4; ++channel)
                sample[channel] = (a[channel] * (1 - ws) + b[channel] * ws) * (1 - wt) +
                                  (c[channel] * (1 - ws) + d[channel] * ws) * wt;
            blend(px, py, sample);
            raster.blank = false;
        }
}

BBLITE_CANVAS_INLINE std::shared_ptr<const UiElementRecord::CanvasBitmap>
canvas_backing_bitmap(const UiElementRecord::CanvasState& canvas) {
    if (canvas.pixels.empty())
        return nullptr;
    return std::make_shared<const UiElementRecord::CanvasBitmap>(static_cast<int>(canvas.width),
                                                                 static_cast<int>(canvas.height),
                                                                 canvas.pixels);
}

/** What the canvas shows in an area within its backing store. */
inline CanvasRaster raster_canvas(const UiElementRecord::CanvasState& canvas, long long x,
                                  long long y, long long columns, long long rows) {
    CanvasRaster raster{x, y, columns, rows, {}, true};
    raster.pixels.resize(static_cast<std::size_t>(columns * rows * 4));
    const auto backing_columns = static_cast<long long>(canvas.width);
    const auto row_bytes = static_cast<std::size_t>(columns * 4);
    for (long long row = 0; !canvas.pixels.empty() && row < rows; ++row) {
        std::memcpy(raster.pixels.data() + static_cast<std::size_t>(row) * row_bytes,
                    canvas.pixels.data() +
                        static_cast<std::size_t>(((y + row) * backing_columns + x) * 4),
                    row_bytes);
        raster.blank = false;
    }
    for (const auto& draw : canvas.draws)
        paint_canvas_draw(raster, draw);
    return raster;
}

BBLITE_CANVAS_INLINE std::shared_ptr<const UiElementRecord::CanvasBitmap>
canvas_snapshot(UiElementRecord::CanvasState& canvas) {
    if (canvas.draws.empty() && canvas.pixels.empty())
        return nullptr;
    if (!canvas.snapshot || canvas.snapshot_revision != canvas.draw_revision) {
        const auto columns = static_cast<int>(canvas.width);
        const auto rows = static_cast<int>(canvas.height);
        canvas.snapshot = std::make_shared<const UiElementRecord::CanvasBitmap>(
            columns, rows, raster_canvas(canvas, 0, 0, columns, rows).pixels);
        canvas.snapshot_revision = canvas.draw_revision;
    }
    return canvas.snapshot;
}

BBLITE_CANVAS_INLINE CanvasImageData
compose_canvas_image_data(const UiElementRecord::CanvasState& canvas, double sx, double sy,
                          double sw, double sh) {
    // The arguments are WebIDL longs: a non-finite one throws, the rest truncate.
    for (const double value : {sx, sy, sw, sh})
        if (!std::isfinite(value))
            throw js::NamedError("TypeError", "Failed to execute 'getImageData' on "
                                              "'CanvasRenderingContext2D': The provided value is "
                                              "non-finite.");
    auto x = static_cast<long long>(std::trunc(sx));
    auto y = static_cast<long long>(std::trunc(sy));
    auto width = static_cast<long long>(std::trunc(sw));
    auto height = static_cast<long long>(std::trunc(sh));
    if (width == 0 || height == 0)
        throw js::make_dom_exception(std::string("Failed to execute 'getImageData' on "
                                                 "'CanvasRenderingContext2D': The source ") +
                                         (width == 0 ? "width" : "height") + " is 0.",
                                     "IndexSizeError");
    normalize_extent(x, width);
    normalize_extent(y, height);
    const long long left = std::max(x, 0LL);
    const long long top = std::max(y, 0LL);
    const long long right = std::min(x + width, static_cast<long long>(canvas.width));
    const long long bottom = std::min(y + height, static_cast<long long>(canvas.height));
    std::vector<std::uint8_t> pixels;
    if (left == x && top == y && right == x + width && bottom == y + height) {
        pixels = raster_canvas(canvas, x, y, width, height).pixels;
    } else {
        // Outside the backing store the rectangle is transparent.
        pixels.resize(static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * 4);
        if (left < right && top < bottom) {
            const auto raster = raster_canvas(canvas, left, top, right - left, bottom - top);
            for (long long row = top; row < bottom; ++row)
                std::memcpy(pixels.data() +
                                static_cast<std::size_t>(((row - y) * width + left - x) * 4),
                            raster.pixels.data() +
                                static_cast<std::size_t>((row - top) * raster.columns * 4),
                            static_cast<std::size_t>(raster.columns * 4));
        }
    }
    // ImageData holds unpremultiplied bytes; convert in-place.
    for (std::size_t offset = 0; offset < pixels.size(); offset += 4) {
        const std::uint8_t alpha = pixels[offset + 3];
        if (alpha == 0) {
            pixels[offset] = 0;
            pixels[offset + 1] = 0;
            pixels[offset + 2] = 0;
            continue;
        }
        if (alpha == 255)
            continue;
        const float alpha_f = alpha / 255.0f;
        for (std::size_t channel = 0; channel < 3; ++channel)
            pixels[offset + channel] =
                straight_channel(pixels[offset + channel] / 255.0f, alpha_f);
    }
    return {static_cast<double>(width), static_cast<double>(height),
            js::U8Array(js::ArrayBuffer(std::move(pixels)))};
}

} // namespace bbl::pal
