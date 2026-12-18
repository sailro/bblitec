#pragma once

#include <bblite/pal_image.hpp>
#include <bblite/pal_image_sampling.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <functional>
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

/** A user-space point in backing coordinates. */
inline UiElementRecord::CanvasPoint canvas_transformed(const UiElementRecord::CanvasTransform& m,
                                                       double x, double y) {
    return {m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f};
}

/** Whether the transform keeps rectangles axis-aligned (no rotation or skew). */
inline bool canvas_axis_aligned(const UiElementRecord::CanvasTransform& m) {
    return m.b == 0.0 && m.c == 0.0;
}

/** One length's scale under the transform: the mean of its axes' scales. */
inline double canvas_length_scale(const UiElementRecord::CanvasTransform& m) {
    return (std::hypot(m.a, m.b) + std::hypot(m.c, m.d)) * 0.5;
}

/**
 * Retain a rectangle in backing coordinates. Drawing does not alter the path;
 * only an opaque overwrite covering the entire backing store hides all history.
 */
BBLITE_CANVAS_INLINE void retain_canvas_fill_rect(UiElementRecord::CanvasState& canvas, double x,
                                                  double y, double width, double height,
                                                  bool opaque);

/**
 * clearRect erases to transparent black. The retained draw list holds no pixels to erase, so
 * a clear drops the draws it covers whole, keeps the ones it misses and cuts filled rectangles
 * exactly; one that would cut a path, an image or text refuses. putImageData pixels clear by
 * pixel centre.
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
 * A canvas style's colour, premultiplied: `#rgb`, `#rrggbb` or `rgba(r,g,b,a)` (each channel a
 * number after optional whitespace, the commas next to it).
 */
BBLITE_CANVAS_INLINE std::optional<CanvasRgba> parse_canvas_rgba(std::string_view source);

inline CanvasRgba canvas_rgba(std::string_view source) {
    return parse_canvas_rgba(source).value_or(CanvasRgba{});
}

/** An empty `width` x `height` bitmap in the default drawing state, as setting a size leaves it. */
BBLITE_CANVAS_INLINE void reset_canvas(UiElementRecord::CanvasState& canvas, double width,
                                       double height);

inline void set_canvas_image_smoothing_quality(UiElementRecord::CanvasState& canvas,
                                               std::string value) {
    if (value == "low" || value == "medium" || value == "high")
        canvas.drawing.image_smoothing_quality = std::move(value);
}

/** Write straight RGBA pixels to the backing store without using the drawing transform. */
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

/** A drawImage source: a canvas, or an image's pixels captured now. */
struct CanvasImageSource {
    UiElementHandle canvas{};
    std::shared_ptr<const UiElementRecord::CanvasBitmap> bitmap;
    double width = 0.0;
    double height = 0.0;
};

/**
 * `drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh)` retained as a blit under the current
 * transform; false when it draws nothing (a non-finite or empty rectangle, or a source rectangle
 * off the image).
 */
BBLITE_CANVAS_INLINE bool retain_canvas_image(UiElementRecord::CanvasState& canvas,
                                              const CanvasImageSource& image, double sx, double sy,
                                              double sw, double sh, double dx, double dy, double dw,
                                              double dh);

/** `drawImage(image, dx, dy, dw, dh)`: the whole image into that rectangle. */
inline bool retain_canvas_image(UiElementRecord::CanvasState& canvas,
                                const CanvasImageSource& image, double dx, double dy, double dw,
                                double dh) {
    return retain_canvas_image(canvas, image, 0.0, 0.0, image.width, image.height, dx, dy, dw, dh);
}

/** `drawImage(image, dx, dy)`: the whole image at its size. */
inline bool retain_canvas_image(UiElementRecord::CanvasState& canvas,
                                const CanvasImageSource& image, double dx, double dy) {
    return retain_canvas_image(canvas, image, dx, dy, image.width, image.height);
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

/** The state of the canvas a blit's `source` handle names. */
using CanvasSourceState = std::function<const UiElementRecord::CanvasState&(UiElementHandle)>;

/** The source of a canvas no canvas is drawn into: it has none to give. */
inline const UiElementRecord::CanvasState& no_canvas_source(UiElementHandle) {
    throw std::logic_error("A canvas without canvas sources reached one.");
}

/**
 * `getImageData(sx, sy, sw, sh)` rasterized from what the canvas holds: putImageData pixels,
 * filled rectangles and image blits. A path, stroke or text draw throws.
 */
BBLITE_CANVAS_INLINE CanvasImageData compose_canvas_image_data(
    const UiElementRecord::CanvasState& canvas, const CanvasSourceState& canvas_source, double sx,
    double sy, double sw, double sh);

} // namespace bbl::pal

#if !BBLITE_SEPARATE_CANVAS_PIXELS
#include <bblite/detail/pal_canvas_pixels_impl.inl>
#endif
