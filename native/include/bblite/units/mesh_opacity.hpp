#pragma once

/** The render plans an opacity write rebuilds. */

#include <bblite/runtime.hpp>

namespace bbl::mesh_opacity_detail {
namespace {

// The scenes that own a mesh rebuild their render plans.
[[maybe_unused]] void rebuild_mesh_render_plans(Engine& engine, MeshHandle mesh) {
    const auto owners = engine.mesh_material_scenes.find(mesh.value);
    if (owners == engine.mesh_material_scenes.end() || !owners->second)
        return;
    for (const auto& owner : *owners->second) {
        const auto state = owner.lock();
        if (!state)
            continue;
        auto scene = Scene::from_state(state);
        if (!scene.state->source_material_publication)
            ++scene.render_topology_version;
    }
}

} // namespace
} // namespace bbl::mesh_opacity_detail
