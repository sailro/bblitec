#pragma once

/** The scene's PBR groups, their pending builds and the materials they publish. */

#include <bblite/runtime.hpp>

#include <algorithm>
#include <cstdint>
#include <memory>
#include <optional>
#include <utility>
#include <vector>

namespace bbl {

inline void append_material_outputs(Scene& scene, const SourceMaterialOutputs& outputs) {
    scene.state->material_outputs.insert(scene.state->material_outputs.end(), outputs.begin(),
                                         outputs.end());
    for (const auto& output : outputs)
        scene.material_family_mask |=
            bbl::material_family_bit(bbl::handle_at(scene.engine->materials, output->material));
}

// Host continuation queue: unlike setTimeout, jobs added by jobs drain at this checkpoint.
inline void drain_material_continuations(Engine& engine) {
    while (!engine.material_continuations.empty()) {
        auto jobs = std::move(engine.material_continuations);
        engine.material_continuations.clear();
        for (auto& job : jobs)
            job();
    }
}

inline bool pbr_mesh_list_contains(const std::vector<MeshHandle>& meshes, MeshHandle mesh) {
    return std::any_of(meshes.begin(), meshes.end(),
                       [mesh](MeshHandle value) { return value == mesh; });
}

inline const MaterialRecord* pbr_mesh_material(const Scene& scene, MeshHandle mesh) {
    const auto material = bbl::handle_at(scene.engine->meshes, mesh).material;
    return material.value < scene.engine->materials.size()
               ? &bbl::handle_at(scene.engine->materials, material)
               : nullptr;
}

inline std::uint64_t source_material_group_key(const MaterialRecord& material) {
    return material.source_pbr_group_builder ? 1 : material.source_group_builder;
}

inline std::shared_ptr<SourceMaterialGroupState>
material_group_map_get(const SourceMaterialGroups& groups, std::uint64_t builder) {
    const auto found = groups.get(builder);
    return found ? *found : nullptr;
}

inline std::shared_ptr<SourceMaterialGroupState> scene_material_group(const Scene& scene,
                                                                      std::uint64_t builder) {
    return scene.state->source_material_groups
               ? material_group_map_get(*scene.state->source_material_groups, builder)
               : nullptr;
}

inline void store_scene_material_group(Scene& scene, std::uint64_t builder,
                                       const std::shared_ptr<SourceMaterialGroupState>& group) {
    if (!scene.state->source_material_groups)
        scene.state->source_material_groups = std::make_shared<SourceMaterialGroups>();
    scene.state->source_material_groups->set(builder, group);
    if (builder == 1)
        scene.state->pbr_material_group = group;
}

// The mesh's `_gpu.tangentBuffer` port; a mesh with no geometry has none.
inline bool pbr_mesh_has_tangents(const Scene& scene, MeshHandle mesh) {
    const auto geometry = bbl::handle_at(scene.engine->meshes, mesh).geometry;
    return geometry != invalid_handle && scene.engine->geometries.at(geometry).has_tangents;
}

struct PbrPendingGroupBuild {
    MeshHandle mesh;
    std::optional<MaterialHandle> material;
};

struct SourceRuntimeGroupBuild {
    MeshHandle mesh;
    std::uint64_t builder;
    bool full;
};

inline bool runtime_full_rebuild_pending(const std::vector<SourceRuntimeGroupBuild>& pending) {
    return std::any_of(pending.begin(), pending.end(),
                       [](const SourceRuntimeGroupBuild& build) { return build.full; });
}

inline double source_group_mesh_index(const std::vector<MeshHandle>& meshes, MeshHandle mesh) {
    const auto found = std::find_if(meshes.begin(), meshes.end(),
                                    [mesh](MeshHandle candidate) { return candidate == mesh; });
    return found == meshes.end() ? -1.0 : static_cast<double>(found - meshes.begin());
}

} // namespace bbl
