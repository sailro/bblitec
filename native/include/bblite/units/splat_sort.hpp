#pragma once

/** The splat sort's scratch and test. */

#include <bblite/runtime.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <vector>

namespace bbl::upstream {

/** Per-cloud scratch reused across sorts, sized once per upload. */
struct SplatSortScratch {
    std::vector<float> depths;
    std::vector<std::uint32_t> counts;
};

/** Sort-key bit width for a cloud. */
double splat_sort_bucket_bits(double vertex_count);

inline SplatSortScratch create_splat_sort_scratch(double vertex_count) {
    const double bits = splat_sort_bucket_bits(vertex_count);
    SplatSortScratch scratch;
    scratch.depths.assign(static_cast<std::size_t>(vertex_count), 0.0f);
    scratch.counts.assign(static_cast<std::size_t>(1) << static_cast<std::int32_t>(bits), 0u);
    return scratch;
}

/**
 * A cloud's world matrix, composed from its own TRS.
 *
 * A GaussianSplattingMesh is a SceneNode upstream and takes its world
 * matrix from composeTrsLocalMatrix like every other node, so this is the
 * shared `trs_matrix` over a record carrying the same lanes. The two
 * consumers below both re-derive it per frame rather than reading a cache,
 * which is why nothing here invalidates one.
 */
std::array<float, 16> build_splat_world(const SplatMeshRecord& mesh);

/**
 * Whether the view-depth kernel drifted far enough to re-sort, updating
 * depth_transform to the new one when it did.
 *
 * The pin's postSplatSortIfDirty minus its worker queueing; the lowerer
 * states that boundary and refuses if it moves.
 */
bool splat_sort_dirty(const std::array<float, 16>& world, const std::array<float, 16>& view,
                      std::array<float, 4>& depth_transform);

/** Writes the back-to-front splat order into order[0..vertex_count). */
void sort_splats_back_to_front(const std::vector<float>& positions, double vertex_count,
                               const std::array<float, 4>& depth_transform,
                               std::vector<std::uint32_t>& order, SplatSortScratch& scratch);

} // namespace bbl::upstream
