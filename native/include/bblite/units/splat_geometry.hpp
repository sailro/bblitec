#pragma once

/** A splat mesh's geometry and textures. */

#include <bblite/runtime.hpp>

#include <cstdint>
#include <span>
#include <vector>

namespace bbl::upstream {

/** The texel grid the four splat data textures share. */
struct SplatTextureSize {
    double width;
    double height;
};

/** `buildSplatGeometry`'s result: four RGBA32F texture payloads plus the centres
 *  the sort reads and the bounds the camera frames. */
struct SplatGeometry {
    double vertexCount = 0.0;
    double textureWidth = 0.0;
    double textureHeight = 0.0;
    double boundMin[3]{};
    double boundMax[3]{};
    std::vector<float> positions;
    std::vector<float> centersRGBA;
    std::vector<float> covARGBA;
    std::vector<float> covBRGBA;
    std::vector<float> colorsRGBA;
};

SplatGeometry build_splat_geometry(std::span<const std::uint8_t> rows);

} // namespace bbl::upstream

namespace bbl {

/**
 * Moves one geometry build onto a cloud's record.
 *
 * Two callers fill exactly these fields -- the loader once, and the
 * transform bake again from rewritten rows -- so the assignment has one
 * home rather than two that must agree. It writes only port records, which
 * is why it is not in `upstream`.
 */
void apply_splat_geometry(SplatMeshRecord& record, upstream::SplatGeometry& geometry);

} // namespace bbl
