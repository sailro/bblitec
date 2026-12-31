#pragma once

/** A billboard instance's attributes. */

#include <array>
#include <cstdint>

namespace bbl::upstream {

/**
 * The per-instance vertex attributes at the pin's own byte offsets, and the
 * stride billboard-sprite.ts derives from its floats-per-sprite. Both render
 * backends translate these rows into their API's descriptors, so the numbers
 * exist once, here.
 */
struct BillboardInstanceAttribute {
    std::uint32_t shader_location;
    std::uint32_t byte_offset;
    std::uint32_t float_count;
};

/** The quad, expanded in the vertex stage; six indices, one draw. */
inline constexpr std::array<std::uint16_t, 6> billboard_index_data{{0u, 1u, 2u, 0u, 2u, 3u}};

} // namespace bbl::upstream
