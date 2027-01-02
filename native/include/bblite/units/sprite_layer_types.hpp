#pragma once

/** A sprite instance's attributes. */

#include <cstdint>

namespace bbl {

struct GridAtlasTextureView {
    double width;
    double height;
};

} // namespace bbl

namespace bbl::upstream {

/**
 * sprite-pipeline.ts: the pure-2D per-instance vertex attributes at the
 * pin's own byte offsets, and the stride sprite-2d.ts derives from
 * PURE_2D_INSTANCE_FLOATS_PER_SPRITE. Both render backends translate
 * these rows into their API's vertex-attribute descriptors, so the
 * numbers exist once, here.
 */
struct SpriteInstanceAttribute {
    std::uint32_t shader_location;
    std::uint32_t byte_offset;
    std::uint32_t float_count;
};

} // namespace bbl::upstream
