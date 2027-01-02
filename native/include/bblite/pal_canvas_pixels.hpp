#pragma once

#include <bblite/pal_canvas_path.hpp>
#include <bblite/pal_image.hpp>
#include <bblite/pal_image_sampling.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::pal {

/** A run of backing pixels with the same covered fraction along one axis. */
struct CanvasCoverageBand {
    double start = 0.0;
    double end = 0.0;
    double coverage = 0.0;
};

/** At most two fractional edge pixels surround a fully covered interior. */
BBLITE_CANVAS_INLINE std::array<CanvasCoverageBand, 3> canvas_coverage_bands(double start,
                                                                             double end);

/** Whether the transform keeps rectangles axis-aligned (no rotation or skew). */
inline bool canvas_axis_aligned(const UiElementRecord::CanvasTransform& m) {
    return m.b == 0.0 && m.c == 0.0;
}

/** One length's scale under the transform: the mean of its axes' scales. */
inline double canvas_length_scale(const UiElementRecord::CanvasTransform& m) {
    return (std::hypot(m.a, m.b) + std::hypot(m.c, m.d)) * 0.5;
}

/** A user-space rectangle as the fill of its corners in backing coordinates. */
BBLITE_CANVAS_INLINE UiElementRecord::CanvasDrawCommand
canvas_rect_draw(const UiElementRecord::CanvasDrawingState& state, double x, double y, double width,
                 double height);

/**
 * Retain a rectangle in backing coordinates. Drawing does not alter the path;
 * only an opaque overwrite covering the entire backing store hides all history.
 */
BBLITE_CANVAS_INLINE void retain_canvas_fill_rect(UiElementRecord::CanvasState& canvas, double x,
                                                  double y, double width, double height,
                                                  bool opaque);

/**
 * clearRect erases to transparent black the pixels whose centers it covers, without antialiasing.
 * The retained draws it covers whole go and the ones it misses stay; of the ones it cuts, a filled
 * rectangle leaves its pieces, a path or an image its remaining pixels, and a text what `cleared`
 * spares.
 */
BBLITE_CANVAS_INLINE void retain_canvas_clear_rect(UiElementRecord::CanvasState& canvas, double x,
                                                   double y, double width, double height);

/** A canvas colour's premultiplied 8-bit channels. */
struct CanvasRgba {
    std::uint8_t red = 0;
    std::uint8_t green = 0;
    std::uint8_t blue = 0;
    std::uint8_t alpha = 0;
};

/**
 * A CSS colour, premultiplied: hexadecimal, `rgb()`/`rgba()`, `hsl()`/`hsla()`, `hwb()`, a name
 * or `transparent`; empty for another text.
 */
BBLITE_CANVAS_INLINE std::optional<CanvasRgba> parse_canvas_rgba(std::string_view source);

/** Writes a colour property: a text that is no CSS colour leaves it as it was. */
BBLITE_CANVAS_INLINE void set_canvas_color(std::string& property, std::string value);
inline void set_canvas_fill_style(UiElementRecord::CanvasState& canvas, std::string value) {
    set_canvas_color(canvas.drawing.fill_style, std::move(value));
}

/** The colour a drawing uses: a CSS colour `parse_canvas_rgba` does not read refuses. */
BBLITE_CANVAS_INLINE CanvasRgba canvas_rgba(std::string_view source);

/** An empty `width` x `height` bitmap in the default drawing state, as setting a size leaves it. */
BBLITE_CANVAS_INLINE void reset_canvas(UiElementRecord::CanvasState& canvas, double width,
                                       double height);

inline void set_canvas_image_smoothing_quality(UiElementRecord::CanvasState& canvas,
                                               std::string value) {
    if (value == "low" || value == "medium" || value == "high")
        canvas.drawing.image_smoothing_quality = std::move(value);
}

/**
 * Write straight RGBA pixels to the backing store without using the drawing transform. The
 * draws they replace go as `retain_canvas_clear_rect` clears them.
 */
BBLITE_CANVAS_INLINE void put_canvas_image_data(UiElementRecord::CanvasState& canvas,
                                                std::span<const std::uint8_t> source,
                                                double source_width, double source_height,
                                                double destination_x, double destination_y);

/** An image's straight-alpha RGBA rows as a draw keeps them: premultiplied, rounded as Skia does. */
BBLITE_CANVAS_INLINE std::shared_ptr<const UiElementRecord::CanvasBitmap>
canvas_bitmap(DecodedImage image);

/**
 * A rectangle's axis with a negative `extent` spanned the other way, as canvas
 * and ImageBitmap rectangles normalize: it does not mirror.
 */
template <typename Number> void normalize_extent(Number& start, Number& extent) {
    if (extent < 0) {
        start += extent;
        extent = -extent;
    }
}

/** A drawImage source: an image's or a canvas's premultiplied pixels at the call. */
using CanvasImageSource = std::shared_ptr<const UiElementRecord::CanvasBitmap>;

/**
 * `drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh)` as a blit under the state's transform;
 * empty when it draws nothing (a non-finite or empty rectangle, or a source rectangle off the
 * image).
 */
BBLITE_CANVAS_INLINE std::optional<UiElementRecord::CanvasDrawCommand>
canvas_image_draw(const UiElementRecord::CanvasDrawingState& state, const CanvasImageSource& image,
                  double sx, double sy, double sw, double sh, double dx, double dy, double dw,
                  double dh);

/** `drawImage(image, dx, dy, dw, dh)`: the whole image into that rectangle. */
inline std::optional<UiElementRecord::CanvasDrawCommand>
canvas_image_draw(const UiElementRecord::CanvasDrawingState& state, const CanvasImageSource& image,
                  double dx, double dy, double dw, double dh) {
    return canvas_image_draw(state, image, 0.0, 0.0, image->width, image->height, dx, dy, dw, dh);
}

/** `drawImage(image, dx, dy)`: the whole image at its size. */
inline std::optional<UiElementRecord::CanvasDrawCommand>
canvas_image_draw(const UiElementRecord::CanvasDrawingState& state, const CanvasImageSource& image,
                  double dx, double dy) {
    return canvas_image_draw(state, image, dx, dy, image->width, image->height);
}

/** Retains `drawImage` with 2, 4 or 8 numbers, as `canvas_image_draw` takes them. */
template <typename... Numbers>
void retain_canvas_image(UiElementRecord::CanvasState& canvas, const CanvasImageSource& image,
                         Numbers... numbers) {
    if (auto draw = canvas_image_draw(canvas.drawing, image, numbers...))
        canvas.draws.push_back(std::move(*draw));
}

inline std::uint8_t straight_channel(float channel, float alpha) {
    if (alpha <= 0.0f)
        return 0;
    return static_cast<std::uint8_t>(std::lround(std::clamp(channel / alpha, 0.0f, 1.0f) * 255.0f));
}

/** `getImageData`'s result: the rectangle's unpremultiplied RGBA rows. */
struct CanvasImageData {
    double width = 0.0;
    double height = 0.0;
    js::U8Array data;
};

/** The draw of a whole bitmap at (`x`, `y`) in backing coordinates, pixel for pixel. */
inline UiElementRecord::CanvasDrawCommand canvas_bitmap_draw(CanvasImageSource bitmap, double x,
                                                             double y) {
    UiElementRecord::CanvasDrawCommand draw;
    draw.kind = UiElementRecord::CanvasDrawCommand::Kind::Blit;
    draw.source_width = bitmap->width;
    draw.source_height = bitmap->height;
    draw.points = {{x, y},
                   {x + draw.source_width, y},
                   {x + draw.source_width, y + draw.source_height},
                   {x, y + draw.source_height}};
    draw.bitmap = std::move(bitmap);
    return draw;
}

/** Where a retained draw paints, in backing coordinates; a text's is unknown until displayed. */
inline std::optional<CanvasBounds>
canvas_draw_bounds(const UiElementRecord::CanvasDrawCommand& draw) {
    using Kind = UiElementRecord::CanvasDrawCommand::Kind;
    if (draw.kind == Kind::Text) {
        if (!draw.ink || !draw.ink->known.load(std::memory_order_acquire))
            return std::nullopt;
        return CanvasBounds{draw.ink->left, draw.ink->top, draw.ink->right, draw.ink->bottom};
    }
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
    return bounds;
}

/** A `columns` x `rows` area of premultiplied RGBA pixels at (`x`, `y`) in backing coordinates. */
struct CanvasRaster {
    long long x = 0;
    long long y = 0;
    long long columns = 0;
    long long rows = 0;
    std::vector<std::uint8_t> pixels;
    /** Nothing was painted yet. */
    bool blank = true;
};

/** Paints a retained draw over a raster, as Chromium's CPU canvas does. A text draw throws. */
BBLITE_CANVAS_INLINE void paint_canvas_draw(CanvasRaster& raster,
                                            const UiElementRecord::CanvasDrawCommand& draw);

/** A draw's own pixels in an area of whole pixels. */
inline CanvasRaster raster_canvas_draw(const UiElementRecord::CanvasDrawCommand& draw,
                                       const CanvasBounds& area) {
    CanvasRaster raster{static_cast<long long>(area.left),
                        static_cast<long long>(area.top),
                        static_cast<long long>(area.right - area.left),
                        static_cast<long long>(area.bottom - area.top),
                        {},
                        true};
    raster.pixels.resize(static_cast<std::size_t>(raster.columns * raster.rows) * 4);
    paint_canvas_draw(raster, draw);
    return raster;
}

/** The canvas's putImageData pixels as a bitmap; null when it has none. */
BBLITE_CANVAS_INLINE std::shared_ptr<const UiElementRecord::CanvasBitmap>
canvas_backing_bitmap(const UiElementRecord::CanvasState& canvas);

/**
 * What the canvas shows, as `drawImage` captures it: null for one that holds nothing. It is kept
 * for the next draws until `draw_revision` moves.
 */
BBLITE_CANVAS_INLINE std::shared_ptr<const UiElementRecord::CanvasBitmap>
canvas_snapshot(UiElementRecord::CanvasState& canvas);

/**
 * `getImageData(sx, sy, sw, sh)` rasterized from what the canvas holds: putImageData pixels,
 * fills, strokes and image blits. A text draw throws.
 */
BBLITE_CANVAS_INLINE CanvasImageData compose_canvas_image_data(
    const UiElementRecord::CanvasState& canvas, double sx, double sy, double sw, double sh);

} // namespace bbl::pal

#if !BBLITE_SEPARATE_CANVAS_PIXELS
#include <bblite/detail/pal_canvas_pixels_impl.inl>
#endif
