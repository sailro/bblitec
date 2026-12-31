#pragma once

/** The mesh lists and material families of a scene. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/render_task_removal.hpp>

#include <algorithm>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <vector>

namespace bbl {

inline void insert_mesh_material_scene(MeshMaterialSceneOwners& owners,
                                       const std::shared_ptr<SceneState>& scene) {
    if (std::none_of(owners.begin(), owners.end(),
                     [&](const auto& owner) { return owner.lock() == scene; }))
        owners.push_back(scene);
}

inline void erase_mesh_material_scene(MeshMaterialSceneOwners& owners,
                                      const std::shared_ptr<SceneState>& scene) {
    std::erase_if(owners, [&](const auto& owner) {
        const auto live = owner.lock();
        return !live || live == scene;
    });
}

} // namespace bbl

namespace bbl::scene_detail {
namespace {

[[maybe_unused]] void require_scene_engine(const Scene& scene) {
    if (!scene.engine)
        throw std::runtime_error("Scene is not associated with an engine.");
}

[[maybe_unused]] std::uint32_t material_family_bit(const Engine& engine, MeshHandle mesh) {
    if (mesh.value >= engine.meshes.size())
        return 0;
    const MaterialHandle material = bbl::handle_at(engine.meshes, mesh).material;
    if (material.value >= engine.materials.size())
        return 0;
    const MaterialRecord& record = bbl::handle_at(engine.materials, material);
    return bbl::material_family_bit(record);
}

[[maybe_unused]] std::uint32_t scene_material_families(const Scene& scene) {
    std::uint32_t result = 0;
    if (scene.state->source_material_publication) {
        for (const auto& output : scene.state->material_outputs)
            result |=
                bbl::material_family_bit(bbl::handle_at(scene.engine->materials, output->material));
        return result;
    }
    for (const MeshHandle mesh : scene.meshes) {
        result |= material_family_bit(*scene.engine, mesh);
    }
    return result;
}

// `list.splice(list.indexOf(mesh), 1)`: the first entry only, as the pin
// removes it.
[[maybe_unused]] void erase_first_mesh(std::vector<MeshHandle>& list, MeshHandle mesh) {
    const auto found = std::find(list.begin(), list.end(), mesh);
    if (found != list.end())
        list.erase(found);
}

/** Every scene task's share of removeMeshFromScene; whether a non-render entry went. */
[[maybe_unused]] bool remove_mesh_from_scene_tasks(Engine& engine, Scene& scene, MeshHandle mesh) {
    bool task_mesh_removed = false;
    for (const TaskHandle task_handle : scene.frame_passes()) {
        FrameTaskRecord& task = bbl::handle_at(engine.frame_tasks, task_handle);
        if (task.kind != FrameTaskKind::render ||
            task.render.shadow_generator.value != invalid_handle) {
            task_mesh_removed |=
                std::erase_if(task.render_meshes, [mesh](const RenderTaskMesh& entry) {
                    return entry.mesh == mesh;
                }) != 0;
            continue;
        }
        remove_mesh_from_render_task(engine, task, mesh);
    }
    return task_mesh_removed;
}

[[maybe_unused]] AssetRecord& asset_record(Engine& engine, std::uint32_t asset) {
    if (asset >= engine.assets.size()) {
        throw std::runtime_error("Invalid asset handle.");
    }
    return engine.assets[asset];
}

} // namespace
} // namespace bbl::scene_detail
