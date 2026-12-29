/** The world matrix a program provides for a mesh. */

#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <functional>
#include <utility>

namespace bbl {

void set_mesh_world_matrix_provider(
    Engine& engine,
    MeshHandle mesh,
    const void* identity,
    std::function<std::array<float, 16>()> world,
    std::function<double()> version) {
    MeshRecord& record = bbl::handle_at(engine.meshes, mesh);
    // The pin's setter returns on an unchanged parent before anything else.
    if (record.provider_world && record.provider_identity == identity) return;
    unregister_from_parents(engine, record, mesh);
    record.parent = MeshHandle{};
    record.transform_parent = TransformNodeHandle{};
    record.parent_world.reset();
    record.provider_world = std::move(world);
    record.provider_version = std::move(version);
    record.provider_identity = identity;
    record.provider_object.reset();
    record.provider_seen_version.reset();
    record.provider_world_snapshot.reset();
    mark_mesh_dirty(engine, mesh);
    if (std::find(engine.provider_meshes.begin(), engine.provider_meshes.end(), mesh) ==
        engine.provider_meshes.end()) {
        engine.provider_meshes.push_back(mesh);
    }
}

} // namespace bbl
