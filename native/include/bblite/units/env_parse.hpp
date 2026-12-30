#pragma once

/** A color's channels and a texture's levels. */

#include <bblite/runtime.hpp>

#include <array>
#include <cstdint>
#include <vector>

namespace bbl::env_parse_detail {

inline std::uint32_t mip_level_count(std::uint32_t width) {
    std::uint32_t count = 1;
    while (width > 1) {
        width >>= 1;
        ++count;
    }
    return count;
}

inline float color_channel(const Color3& color, int channel) {
    return channel == 0 ? color.r : channel == 1 ? color.g : color.b;
}

inline void set_color_channel(Color3& color, int channel, float value) {
    if (channel == 0)
        color.r = value;
    else if (channel == 1)
        color.g = value;
    else
        color.b = value;
}

} // namespace bbl::env_parse_detail

namespace bbl::upstream {

/** What a .env file decodes to. */
struct ParsedEnvironment {
    std::array<Color3, 9> spherical_harmonics{};
    std::uint32_t width = 0;
    std::uint32_t mip_count = 0;
    std::vector<TextureData> faces;
};

} // namespace bbl::upstream
