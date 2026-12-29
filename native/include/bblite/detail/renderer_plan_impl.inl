/** The render plan's feature set, node worlds and light selection. */

#include <bblite/render_plan_types.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/renderer_plan.hpp>
#include <bblite/units/renderer_plan_types.hpp>
#include <bblite/upstream/light_kinds.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <optional>

namespace bbl::upstream {
using namespace renderer_plan_detail;

RenderPipelineKind render_pipeline_kind(const RenderItem& item) {
    return RenderPipelineKind{
        render_pipeline_arm(item),
        render_pipeline_clockwise(item.material_kind, item.reverse_winding),
    };
}

RenderFeatures build_render_features(
    const Scene& scene,
    const Engine& engine) {
    RenderFeatures result;
    result.shader_shadow_variants.resize(shader_variant_count());
    for (const MeshHandle handle : scene.meshes) {
        if (handle.value < engine.meshes.size()) {
            include_material_features(
                result,
                engine,
                bbl::handle_at(engine.meshes, handle).material);
        }
    }
    for (const FrameTaskRecord& task : engine.frame_tasks) {
        for (const RenderTaskMesh& entry : task.render_meshes) {
            include_material_features(
                result, engine, render_task_mesh_material(engine, entry),
                task.render.shadow_generator.value != invalid_handle);
        }
    }
    return result;
}

// Internal matrix consumers read the same cached storage as the public getter.
std::array<float, 16> transform_node_world(
    const Engine& engine,
    TransformNodeHandle node) {
    if (node.value >= engine.transform_nodes.size()) {
        return std::array<float, 16>{
            1.0f, 0.0f, 0.0f, 0.0f,
            0.0f, 1.0f, 0.0f, 0.0f,
            0.0f, 0.0f, 1.0f, 0.0f,
            0.0f, 0.0f, 0.0f, 1.0f};
    }
    const auto view = transform_node_world_view(engine, node);
    std::array<float, 16> result{};
    std::copy_n(view.begin(), 16, result.begin());
    return result;
}

// scene-node.ts visible, written by scene code and materialized per mesh by
// the KHR_node_visibility loader and the animation pointer, exactly as the
// pinned setSubtreeVisible materializes it per node. Instance count belongs
// to draw encoding; zero-count bindings still synchronize before visibility.
bool mesh_draws(const MeshRecord& mesh) {
    return mesh.visible;
}

bool render_item_material_draws(const RenderItem& item, const Engine& engine) {
    return !item.material_guard || item.material_guard(bbl::handle_at(engine.meshes, item.mesh).material, item.material, item.material_override);
}

bool render_item_draws_now(const RenderItem& item, const Engine& engine) {
    if (!item.material_guard || item.material_override) return true;
    // Ordinary opaque commands replay the source bundle. Direct and transparent
    // bindings evaluate their captured-material guard on every source draw.
    const auto& mesh = bbl::handle_at(engine.meshes, item.mesh);
    return (item.bucket != RenderBucket::alpha_blend && !item.transmissive &&
        !(mesh.thin_instances && mesh.thin_instances->gpu_culling_enabled)) || render_item_material_draws(item, engine);
}

// src/render/mesh-light-selection.ts lightAffectsMesh.
bool light_affects_mesh(
    const LightRecord& light,
    const MeshRecord& mesh) {
    if (!light.included_mesh_ids.empty())
        return !mesh.id.empty() && light.included_mesh_ids.contains(mesh.id);
    return mesh.id.empty() || !light.excluded_mesh_ids.contains(mesh.id);
}

// src/render/mesh-light-selection.ts writeMeshLightSelection's walk.
MeshLightSelection mesh_light_selection(
    const Engine& engine,
    const Scene& scene,
    MeshHandle mesh) {
    MeshLightSelection selection;
    const MeshRecord& record = bbl::handle_at(engine.meshes, mesh);
    for (const LightHandle handle : scene.lights) {
        const LightRecord* light = handle_find(engine.lights, handle);
        if (!light || !light_affects_mesh(*light, record)) continue;
        ++selection.count;
        selection.single_type = pinned_light_type(light->kind);
    }
    return selection;
}

// src/picking/gpu-picker.ts: mesh.pickable !== false, where an
// unwritten flag is pickable -- which the record's flag projects.
bool pick_candidate(const MeshRecord& mesh) {
    return mesh.pickable;
}

void begin_scene_mesh_profile(Engine& engine, std::uint32_t profile) {
    store_next_mesh_with_profile(engine, profile);
}

std::array<float, 16> mesh_local_matrix(const MeshRecord& mesh) {
    return mesh_node_local(mesh);
}

// The same world at the composition's own double width: the record's TRS in
// double under its loaded parent world, the imported root's outer transform
// on the left through the pinned writer's F64 arm. A mesh under a mesh or a
// transform node reads the stored f32 chain. Shadow fitting and
// floating-origin packing share it, and both subtract an eye from the result
// before narrowing.
std::array<double, 16> mesh_world_matrix_f64(
    const Engine& engine,
    const MeshRecord& mesh) {
    std::array<double, 16> world{};
    if (
        mesh.parent.value < engine.meshes.size() ||
        mesh.transform_parent.value < engine.transform_nodes.size() ||
        mesh.provider_world) {
        const std::array<float, 16> parented = mesh_world_matrix(engine, mesh);
        std::copy(parented.begin(), parented.end(), world.begin());
        return world;
    }
    const std::array<double, 16> local = mesh_node_local_f64(mesh);
    if (!mesh.parent_world) return outer_transform_product(mesh, local);
    std::array<double, 16> root{};
    std::copy(mesh.parent_world->begin(), mesh.parent_world->end(), root.begin());
    root = outer_transform_product(mesh, root);
    mat4_multiply_into_f64(world, 0, root, 0, local, 0);
    return world;
}

} // namespace bbl::upstream
