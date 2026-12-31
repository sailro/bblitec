#pragma once

/** The sprite storage and its atlas. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <cstddef>
#include <cstdint>
#include <limits>
#include <vector>

namespace bbl {

struct PackedAtlasTexture {
    js::TypedArray<std::uint8_t> pixels;
    double width;
    double height;
    TextureFilter min_filter;
    TextureFilter mag_filter;
};

} // namespace bbl

namespace bbl::sprite_2d_detail {
namespace {

[[maybe_unused]] std::size_t checked_sprite_floats(double value) {
    const std::size_t count = gpu_size(value);
    if (count > std::vector<float>{}.max_size() ||
        count > std::numeric_limits<std::uint32_t>::max() / sizeof(float))
        throw std::length_error("Sprite buffer exceeds native storage limits.");
    return count;
}

} // namespace
} // namespace bbl::sprite_2d_detail
