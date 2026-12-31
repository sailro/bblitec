/** A mesh's morph targets and retained streams. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_morph_weights.hpp>

#include <algorithm>
#include <cstddef>
#include <stdexcept>
#include <vector>

namespace bbl {

void attach_morph_target(
    Engine& engine,
    MeshHandle mesh,
    const std::vector<float>& positions,
    const std::vector<float>& normals,
    double vertex_count,
    float weight) {
    attach_morph_targets_data(
        engine,
        mesh,
        std::vector<MorphTargetEntry>{{positions, normals}},
        vertex_count,
        std::vector<float>{weight});
}

void set_morph_target_weights(
    Engine& engine,
    MeshHandle mesh,
    const std::vector<float>& weights) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error(
            "Invalid direct morph target mesh.");
    }
    MeshRecord& record = bbl::handle_at(engine.meshes, mesh);
    if (!record.gpu_deformation && !record.morph_targets_attached) {
        throw std::runtime_error(
            "Morph target weights require an attached morph target.");
    }
    const std::size_t target_count =
        record.geometry < engine.geometries.size() &&
                !engine.geometries[record.geometry].morph_positions.empty()
            ? engine.geometries[record.geometry].morph_positions.size()
            : std::max<std::size_t>(weights.size(), 1u);
    upstream::store_morph_target_weights(record, target_count, weights);
}

} // namespace bbl
