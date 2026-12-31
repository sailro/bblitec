#pragma once

/** A splat mesh's baked transform. */

#include <bblite/runtime.hpp>

#include <array>
#include <cstdint>
#include <vector>

namespace bbl::upstream {

/**
 * Rewrites every splat row so the cloud renders identically under an
 * identity transform.
 *
 * The caller supplies the pin's fresh buffer copy, then hands that copy to
 * `update_splat_data` after this numeric body has rewritten its rows.
 */
void bake_splat_transform(std::vector<std::uint8_t>& rows, const std::array<float, 16>& transform);

/** The TRS `bakeCurrentTransformIntoVertices` leaves behind. */
void reset_splat_transform(SplatMeshRecord& mesh);

} // namespace bbl::upstream
