#pragma once

#include <bblite/pal_image_sampling.hpp>

#include <algorithm>
#include <array>
#include <cmath>

namespace bbl::pal {

/** Chromium GPU raster's sharpened mipmaps: trilinear filtering with a -0.5 LOD bias.
 * Keep premultiplied RGBA in 8-bit channels throughout, including intermediate levels. */
namespace image_sampling {

BBLITE_CANVAS_INLINE int Level::at(int x, int y, int channel) const {
    x = std::clamp(x, 0, width - 1);
    y = std::clamp(y, 0, height - 1);
    return pixels[(static_cast<std::size_t>(y) * width + x) * 4 + channel];
}

/** Box filter on even dimensions, 1-2-1 on odd ones. */
BBLITE_CANVAS_INLINE Level Level::half(std::vector<std::uint8_t>& output) const {
    const int w = std::max(1, width / 2), h = std::max(1, height / 2);
    output.resize(static_cast<std::size_t>(w) * h * 4);
    const auto weights = [](int side) {
        return side % 2 ? std::array{1, 2, 1} : std::array{2, 2, 0};
    };
    const auto wx = weights(width), wy = weights(height);
    for (int y = 0; y < h; ++y)
        for (int x = 0; x < w; ++x)
            for (int channel = 0; channel < 4; ++channel) {
                int sum = 0;
                for (int dy = 0; dy < 2 + height % 2; ++dy)
                    for (int dx = 0; dx < 2 + width % 2; ++dx)
                        sum += at(2 * x + dx, 2 * y + dy, channel) * wx[dx] * wy[dy];
                output[(static_cast<std::size_t>(y) * w + x) * 4 + channel] =
                    static_cast<std::uint8_t>((sum + 8) / 16);
            }
    return {w, h, output};
}

BBLITE_CANVAS_INLINE Level Level::mip(int levels, std::vector<std::uint8_t>& output) const {
    Level source = *this;
    for (int level = 0; level < levels; ++level) {
        std::vector<std::uint8_t> next;
        source = source.half(next);
        output.swap(next);
    }
    return source;
}

BBLITE_CANVAS_INLINE float Level::sample(float u, float v, int channel) const {
    const float x = u * width - .5f, y = v * height - .5f;
    const int x0 = static_cast<int>(std::floor(x)), y0 = static_cast<int>(std::floor(y));
    const float fx = x - x0, fy = y - y0;
    const float top = at(x0, y0, channel) * (1 - fx) + at(x0 + 1, y0, channel) * fx;
    const float bottom = at(x0, y0 + 1, channel) * (1 - fx) + at(x0 + 1, y0 + 1, channel) * fx;
    return top * (1 - fy) + bottom * fy;
}

/** Point sampling at pixel centres. At an exact tie Chromium takes the preceding texel. */
BBLITE_CANVAS_INLINE std::vector<std::uint8_t> sample_nearest(Level source, int width, int height) {
    const auto index = [](int coordinate, int from, int to) {
        return static_cast<std::size_t>(((2LL * coordinate + 1) * from - 1) / (2LL * to));
    };
    std::vector<std::uint8_t> pixels(static_cast<std::size_t>(width) * height * 4);
    for (int y = 0; y < height; ++y) {
        const auto row = index(y, source.height, height) * source.width;
        for (int x = 0; x < width; ++x) {
            const auto texel = row + index(x, source.width, width);
            std::copy_n(source.pixels.data() + texel * 4, 4,
                        pixels.data() + (static_cast<std::size_t>(y) * width + x) * 4);
        }
    }
    return pixels;
}

BBLITE_CANVAS_INLINE Sampler::Sampler(Level source, float scale) {
    const float lod = std::max(0.f, std::log2(scale) - .5f);
    fine = source.mip(static_cast<int>(lod), pixels);
    blend = lod - std::floor(lod);
    coarse = blend > 0 ? fine.half(coarse_pixels) : fine;
}

BBLITE_CANVAS_INLINE float Sampler::sample(float u, float v, int channel) const {
    float value = fine.sample(u, v, channel);
    if (blend > 0)
        value += (coarse.sample(u, v, channel) - value) * blend;
    return value;
}

BBLITE_CANVAS_INLINE std::vector<std::uint8_t> filtered(Level source, int width, int height,
                                                        float scale) {
    const Sampler sampler(source, scale);
    std::vector<std::uint8_t> bytes(static_cast<std::size_t>(width) * height * 4);
    for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) {
            const float u = (x + .5f) / width, v = (y + .5f) / height;
            for (int channel = 0; channel < 4; ++channel) {
                const float value = sampler.sample(u, v, channel);
                bytes[(static_cast<std::size_t>(y) * width + x) * 4 + channel] =
                    static_cast<std::uint8_t>(std::round(value));
            }
        }
    return bytes;
}

} // namespace image_sampling

BBLITE_CANVAS_INLINE std::vector<std::uint8_t> resample_rgba(image_sampling::Level source,
                                                             int width, int height) {
    const float scale = std::max(static_cast<float>(source.width) / width,
                                 static_cast<float>(source.height) / height);
    return image_sampling::filtered(source, width, height, scale);
}

} // namespace bbl::pal
