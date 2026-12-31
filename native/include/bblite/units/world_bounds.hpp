#pragma once

/** The Mesh members `expandWorldAabbForMesh` reads, filled from a native record. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/thin_instance.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <array>
#include <optional>
#include <stdexcept>

namespace bbl::world_bounds_detail {

// The Mesh members expandWorldAabbForMesh reads: its object-local
// Float32Array box, absent for a mesh without bounds, its world matrix, and
// for a mesh carrying the thin-instance hook its instance matrices and count.
struct WorldAabbMesh {
    std::optional<std::array<float, 3>> bound_min;
    std::optional<std::array<float, 3>> bound_max;
    std::array<float, 16> world_matrix{};
    bool thin_instance_world_bounds = false;
    js::NumericArrayView instance_matrices;
    double instance_count = 0.0;
};

// The hook's inputs off one native record: its flag, and the instance
// retained Float32Array or Float64Array, with no CPU narrowing or copy.
inline void read_thin_instance_world_bounds(WorldAabbMesh& target, const MeshRecord& mesh) {
    target.thin_instance_world_bounds = mesh.thin_instance_world_bounds;
    if (!target.thin_instance_world_bounds)
        return;
    if (!mesh.thin_instances)
        throw std::runtime_error("Thin-instance world bounds require a pool.");
    target.instance_matrices = thin_instance_matrix_values(*mesh.thin_instances);
    target.instance_count = mesh.thin_instances->count;
}

// One native record as those members: its object-local bounds and its world.
inline WorldAabbMesh world_aabb_mesh(const Engine& engine, const MeshRecord& mesh) {
    WorldAabbMesh result{};
    const MeshLocalBounds bounds = mesh_local_bounds(engine, mesh);
    if (bounds.minimum)
        result.bound_min =
            std::array<float, 3>{bounds.minimum->x, bounds.minimum->y, bounds.minimum->z};
    if (bounds.maximum)
        result.bound_max =
            std::array<float, 3>{bounds.maximum->x, bounds.maximum->y, bounds.maximum->z};
    result.world_matrix = upstream::mesh_world_matrix(engine, mesh);
    read_thin_instance_world_bounds(result, mesh);
    return result;
}

} // namespace bbl::world_bounds_detail
