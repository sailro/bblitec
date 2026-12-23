#pragma once

#include <bblite/pal_canvas_pixels.hpp>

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

BBLITE_CANVAS_INLINE void retain_canvas_fill_rect(UiElementRecord::CanvasState& canvas, double x,
                                                  double y, double width, double height,
                                                  bool opaque) {
    const auto& transform = canvas.drawing.transform;
    if (!canvas_axis_aligned(transform)) {
        // A rotated or skewed rectangle is a convex quad.
        UiElementRecord::CanvasDrawCommand draw;
        draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Fill;
        draw.points = {canvas_transformed(transform, x, y),
                       canvas_transformed(transform, x + width, y),
                       canvas_transformed(transform, x + width, y + height),
                       canvas_transformed(transform, x, y + height)};
        for (const auto& point : draw.points)
            if (!std::isfinite(point.x) || !std::isfinite(point.y))
                return;
        if (width == 0.0 || height == 0.0)
            return;
        draw.color = canvas.drawing.fill_style;
        draw.line_width = 0.0;
        draw.closed = true;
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

/** A backing-space rectangle. */
struct CanvasBounds {
    double left = 0.0;
    double top = 0.0;
    double right = 0.0;
    double bottom = 0.0;
};

/** Where a retained draw paints, in backing coordinates; text's extent is unknown. */
inline std::optional<CanvasBounds>
canvas_draw_bounds(const UiElementRecord::CanvasDrawCommand& draw) {
    using Kind = UiElementRecord::CanvasDrawCommand::Kind;
    if (draw.kind == Kind::Text)
        return std::nullopt;
    if (draw.kind == Kind::FillRect)
        return CanvasBounds{draw.destination_x, draw.destination_y,
                            draw.destination_x + draw.destination_width,
                            draw.destination_y + draw.destination_height};
    if (draw.points.empty())
        return CanvasBounds{};
    CanvasBounds bounds{draw.points[0].x, draw.points[0].y, draw.points[0].x, draw.points[0].y};
    for (const auto& point : draw.points) {
        bounds.left = std::min(bounds.left, point.x);
        bounds.top = std::min(bounds.top, point.y);
        bounds.right = std::max(bounds.right, point.x);
        bounds.bottom = std::max(bounds.bottom, point.y);
    }
    // A stroke's quads and round joins reach half its width past the path.
    const double reach = draw.kind == Kind::Stroke ? draw.line_width * 0.5 : 0.0;
    return CanvasBounds{bounds.left - reach, bounds.top - reach, bounds.right + reach,
                        bounds.bottom + reach};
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
        if (!canvas.pixels.empty()) {
            std::fill(canvas.pixels.begin(), canvas.pixels.end(), std::uint8_t{0});
            ++canvas.pixel_revision;
        }
        return;
    }
    const double x0 = x * transform.a + transform.e;
    const double x1 = (x + width) * transform.a + transform.e;
    const double y0 = y * transform.d + transform.f;
    const double y1 = (y + height) * transform.d + transform.f;
    const CanvasBounds clear{std::max(0.0, std::min(x0, x1)), std::max(0.0, std::min(y0, y1)),
                             std::min(canvas.width, std::max(x0, x1)),
                             std::min(canvas.height, std::max(y0, y1))};
    if (clear.right <= clear.left || clear.bottom <= clear.top || !painted)
        return;
    if (clear.left <= tolerance && clear.top <= tolerance &&
        clear.right >= canvas.width - tolerance && clear.bottom >= canvas.height - tolerance) {
        canvas.draws.clear();
        if (!canvas.pixels.empty()) {
            std::fill(canvas.pixels.begin(), canvas.pixels.end(), std::uint8_t{0});
            ++canvas.pixel_revision;
        }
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
        ++canvas.pixel_revision;
    }
}

BBLITE_CANVAS_INLINE std::optional<CanvasRgba> parse_canvas_rgba(std::string_view source) {
    if (source == "transparent")
        return CanvasRgba{};
    double red = 0.0;
    double green = 0.0;
    double blue = 0.0;
    double alpha = 1.0;
    if (source.size() == 4 && source[0] == '#') {
        auto nibble = [](char digit) {
            if (digit >= '0' && digit <= '9')
                return digit - '0';
            if (digit >= 'a' && digit <= 'f')
                return digit - 'a' + 10;
            if (digit >= 'A' && digit <= 'F')
                return digit - 'A' + 10;
            return -1;
        };
        red = nibble(source[1]) * 17;
        green = nibble(source[2]) * 17;
        blue = nibble(source[3]) * 17;
        if (red < 0 || green < 0 || blue < 0)
            return {};
    } else if (source.size() == 7 && source[0] == '#') {
        const auto hex = [&source](std::size_t start, double& channel) {
            unsigned value = 0;
            const char* end = source.data() + start + 2;
            const auto parsed = std::from_chars(source.data() + start, end, value, 16);
            channel = value;
            return parsed.ec == std::errc{} && parsed.ptr == end;
        };
        if (!hex(1, red) || !hex(3, green) || !hex(5, blue))
            return {};
    } else {
        if (!source.starts_with("rgba("))
            return {};
        std::string_view rest = source.substr(5);
        const auto number = [&rest](double& channel) {
            while (!rest.empty() && std::isspace(static_cast<unsigned char>(rest.front())))
                rest.remove_prefix(1);
            const std::size_t end = js::decimal_literal_end(rest, 0);
            if (end == 0)
                return false;
            // Avoid floating-point std::from_chars (missing in Android NDK libc++) and
            // boost::charconv::from_chars (not included in js_data.hpp on Apple).
            const std::string token(rest.substr(0, end));
            channel = std::strtod(token.c_str(), nullptr);
            if (!std::isfinite(channel))
                return false;
            rest.remove_prefix(end);
            return true;
        };
        const auto comma = [&rest] {
            if (rest.empty() || rest.front() != ',')
                return false;
            rest.remove_prefix(1);
            return true;
        };
        if (!number(red) || !comma() || !number(green) || !comma() || !number(blue) || !comma() ||
            !number(alpha))
            return {};
    }
    alpha = std::clamp(alpha, 0.0, 1.0);
    const auto channel = [alpha](double component) {
        return static_cast<std::uint8_t>(std::clamp(std::lround(component * alpha), 0l, 255l));
    };
    return CanvasRgba{channel(red), channel(green), channel(blue),
                      static_cast<std::uint8_t>(std::lround(alpha * 255.0))};
}

BBLITE_CANVAS_INLINE void reset_canvas(UiElementRecord::CanvasState& canvas, double width,
                                       double height) {
    const std::uint64_t next_pixel_revision = canvas.pixel_revision + 1;
    canvas = {};
    canvas.width = std::max(0.0, std::floor(width));
    canvas.height = std::max(0.0, std::floor(height));
    canvas.pixel_revision = next_pixel_revision;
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
    for (int y = 0; y < height; ++y) {
        const auto target_y = dy + y;
        if (target_y < 0 || target_y >= target_height)
            continue;
        for (int x = 0; x < width; ++x) {
            const auto target_x = dx + x;
            if (target_x < 0 || target_x >= target_width)
                continue;
            const std::size_t source_offset = (static_cast<std::size_t>(y) * width + x) * 4;
            const std::size_t target_offset =
                (static_cast<std::size_t>(target_y) * target_width + target_x) * 4;
            const std::uint8_t alpha = source[source_offset + 3];
            canvas.pixels[target_offset] = static_cast<std::uint8_t>(
                static_cast<unsigned>(source[source_offset]) * alpha / 255);
            canvas.pixels[target_offset + 1] = static_cast<std::uint8_t>(
                static_cast<unsigned>(source[source_offset + 1]) * alpha / 255);
            canvas.pixels[target_offset + 2] = static_cast<std::uint8_t>(
                static_cast<unsigned>(source[source_offset + 2]) * alpha / 255);
            canvas.pixels[target_offset + 3] = alpha;
        }
    }
    ++canvas.pixel_revision;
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

BBLITE_CANVAS_INLINE bool retain_canvas_image(UiElementRecord::CanvasState& canvas,
                                              const CanvasImageSource& image, double sx, double sy,
                                              double sw, double sh, double dx, double dy, double dw,
                                              double dh) {
    for (const double value : {sx, sy, sw, sh, dx, dy, dw, dh})
        if (!std::isfinite(value))
            return false;
    if (sw == 0.0 || sh == 0.0 || dw == 0.0 || dh == 0.0 || image.width <= 0.0 ||
        image.height <= 0.0)
        return false;
    // Both rectangles normalize, as in Chromium.
    normalize_extent(sx, sw);
    normalize_extent(sy, sh);
    normalize_extent(dx, dw);
    normalize_extent(dy, dh);
    // The source rectangle clips to the image, the destination in proportion.
    const double left = std::max(sx, 0.0);
    const double top = std::max(sy, 0.0);
    const double right = std::min(sx + sw, image.width);
    const double bottom = std::min(sy + sh, image.height);
    if (right <= left || bottom <= top)
        return false;
    const double x_scale = dw / sw;
    const double y_scale = dh / sh;
    dx += (left - sx) * x_scale;
    dy += (top - sy) * y_scale;
    dw = (right - left) * x_scale;
    dh = (bottom - top) * y_scale;
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Blit;
    draw.source = image.canvas;
    draw.bitmap = image.bitmap;
    draw.source_x = left;
    draw.source_y = top;
    draw.source_width = right - left;
    draw.source_height = bottom - top;
    // The destination rectangle under the current transform.
    const auto& transform = canvas.drawing.transform;
    draw.points = {canvas_transformed(transform, dx, dy),
                   canvas_transformed(transform, dx + dw, dy),
                   canvas_transformed(transform, dx + dw, dy + dh),
                   canvas_transformed(transform, dx, dy + dh)};
    draw.nearest_sampling = !canvas.drawing.image_smoothing_enabled;
    // Filter a whole bitmap once at the backing-store resolution. Readback and the
    // compositor then sample the same pixels, independent of later state changes.
    if (draw.bitmap && !draw.nearest_sampling && canvas.drawing.image_smoothing_quality != "low" &&
        left == 0 && top == 0 && right == draw.bitmap->width && bottom == draw.bitmap->height) {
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
    canvas.draws.push_back(std::move(draw));
    return true;
}

BBLITE_CANVAS_INLINE CanvasImageData compose_canvas_image_data(
    const UiElementRecord::CanvasState& canvas, const CanvasSourceState& canvas_source, double sx,
    double sy, double sw, double sh) {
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
    const auto columns = static_cast<std::size_t>(width);
    const auto rows = static_cast<std::size_t>(height);
    const auto backing_width = static_cast<long long>(std::floor(canvas.width));
    const auto backing_height = static_cast<long long>(std::floor(canvas.height));
    // Only the requested rectangle within the backing composes: [left, right) x [top, bottom).
    const long long left = std::max(x, 0LL);
    const long long top = std::max(y, 0LL);
    const long long right = std::min(x + width, backing_width);
    const long long bottom = std::min(y + height, backing_height);
    // The pixels from `start` up to `end` along one axis, clamped to [low, high).
    const auto axis_pixels = [](double start, double end, long long low, long long high) {
        return std::pair{static_cast<long long>(std::max(start, static_cast<double>(low))),
                         static_cast<long long>(std::min(end, static_cast<double>(high)))};
    };
    // Premultiplied 8-bit RGBA, matching canvas bitmap quantization after every draw.
    std::vector<std::uint8_t> pixels(columns * rows * 4, 0);
    const auto at = [&](long long px, long long py) -> std::uint8_t* {
        return &pixels[(static_cast<std::size_t>(py - y) * columns +
                        static_cast<std::size_t>(px - x)) *
                       4];
    };
    const auto blend = [&](long long px, long long py, const std::array<float, 4>& source) {
        std::uint8_t* pixel = at(px, py);
        const float keep = 1.0f - source[3];
        for (std::size_t channel = 0; channel < 4; ++channel)
            pixel[channel] = static_cast<std::uint8_t>(std::round(
                std::clamp(source[channel] + (pixel[channel] / 255.0f) * keep, 0.0f, 1.0f) *
                255.0f));
    };
    bool canvas_empty = true;
    if (!canvas.pixels.empty() && left < right && top < bottom && backing_width > 0) {
        for (long long py = top; py < bottom; ++py) {
            const std::size_t row_offset =
                (static_cast<std::size_t>(py) * static_cast<std::size_t>(backing_width) +
                 static_cast<std::size_t>(left)) *
                4;
            if (row_offset >= canvas.pixels.size())
                continue;
            const std::size_t available_pixels = (canvas.pixels.size() - row_offset) / 4;
            const std::size_t copy_pixels =
                std::min(static_cast<std::size_t>(right - left), available_pixels);
            if (copy_pixels > 0) {
                std::memcpy(at(left, py), canvas.pixels.data() + row_offset, copy_pixels * 4);
                canvas_empty = false;
            }
        }
    }
    using Kind = UiElementRecord::CanvasDrawCommand::Kind;
    for (const auto& draw : canvas.draws) {
        if (draw.kind == Kind::FillRect) {
            const auto color = canvas_rgba(draw.color);
            const std::array<float, 4> premultiplied{color.red / 255.0f, color.green / 255.0f,
                                                     color.blue / 255.0f, color.alpha / 255.0f};
            const auto xs = canvas_coverage_bands(draw.destination_x,
                                                  draw.destination_x + draw.destination_width);
            const auto ys = canvas_coverage_bands(draw.destination_y,
                                                  draw.destination_y + draw.destination_height);
            for (const auto& band_y : ys)
                for (const auto& band_x : xs) {
                    const auto coverage = static_cast<float>(band_x.coverage * band_y.coverage);
                    if (coverage <= 0.0f)
                        continue;
                    std::array<float, 4> source{};
                    for (std::size_t channel = 0; channel < 4; ++channel)
                        source[channel] = premultiplied[channel] * coverage;
                    const auto [first_row, end_row] =
                        axis_pixels(band_y.start, band_y.end, top, bottom);
                    const auto [first_column, end_column] =
                        axis_pixels(band_x.start, band_x.end, left, right);
                    for (auto py = first_row; py < end_row; ++py)
                        for (auto px = first_column; px < end_column; ++px)
                            blend(px, py, source);
                    if (first_row < end_row && first_column < end_column)
                        canvas_empty = false;
                }
            continue;
        }
        if (draw.kind != Kind::Blit || draw.points.size() != 4)
            throw std::runtime_error(
                "Reading back a Canvas2D path, stroke or text draw is not represented.");
        // The source's premultiplied pixels: an image bitmap, or a pixel-only canvas.
        int source_width = 0;
        int source_height = 0;
        const std::vector<std::uint8_t>* texels = nullptr;
        if (draw.bitmap) {
            source_width = draw.bitmap->width;
            source_height = draw.bitmap->height;
            texels = &draw.bitmap->pixels;
        } else {
            const auto& source = canvas_source(draw.source);
            if (!source.draws.empty())
                throw std::runtime_error(
                    "Reading back a blit of a canvas with retained draws is not represented.");
            source_width = static_cast<int>(std::floor(source.width));
            source_height = static_cast<int>(std::floor(source.height));
            texels = &source.pixels;
        }
        if (source_width <= 0 || source_height <= 0 ||
            texels->size() < static_cast<std::size_t>(source_width) * source_height * 4)
            continue;
        // The destination quad maps the unit square: origin, u edge, v edge.
        const auto origin = draw.points[0];
        const double ux = draw.points[1].x - origin.x;
        const double uy = draw.points[1].y - origin.y;
        const double vx = draw.points[3].x - origin.x;
        const double vy = draw.points[3].y - origin.y;
        const double determinant = ux * vy - uy * vx;
        if (std::abs(determinant) < 1e-12)
            continue;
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
                        texels->data() +
                        (static_cast<std::size_t>(sy0 + (py - oy)) *
                             static_cast<std::size_t>(source_width) +
                         static_cast<std::size_t>(sx0 + (first_col - ox))) *
                            4;
                    std::uint8_t* dst_row = at(first_col, py);
                    if (canvas_empty) {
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
                canvas_empty = false;
            }
            continue;
        }
        const auto texel = [&](int tx, int ty) {
            tx = std::clamp(tx, 0, source_width - 1);
            ty = std::clamp(ty, 0, source_height - 1);
            const std::size_t offset =
                (static_cast<std::size_t>(ty) * source_width + static_cast<std::size_t>(tx)) * 4;
            return std::array<float, 4>{(*texels)[offset] / 255.0f, (*texels)[offset + 1] / 255.0f,
                                        (*texels)[offset + 2] / 255.0f,
                                        (*texels)[offset + 3] / 255.0f};
        };
        const auto bounds = canvas_draw_bounds(draw);
        if (!bounds)
            continue;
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
                    canvas_empty = false;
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
                canvas_empty = false;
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
