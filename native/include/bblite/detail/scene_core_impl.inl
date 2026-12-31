/** The scene's lists, its registration and the rotation setters. */

#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/scene_core.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <array>
#include <exception>
#include <memory>
#include <utility>

namespace bbl {
using namespace scene_detail;

std::array<float, 16> asset_root_world_matrix(Engine& engine, AssetHandle asset) {
    const auto& root = asset_record(engine, asset.value);
    return upstream::trs_matrix(upstream::TrsLanes64{
        .rotation = root.root_rotation,
        .scaling = root.root_scaling,
        .position = root.root_position,
        .has_rotation_quaternion = true,
        .rotation_quaternion = root.root_rotation_quaternion});
}

// scene-node.ts onWmDirty, which every TRS lane write runs: the write hands
// a raw local matrix back to the TRS lanes.
void node_trs_written(Engine& engine, MeshHandle mesh) {
    bbl::handle_at(engine.meshes, mesh).local_matrix.reset();
    mark_mesh_dirty(engine, mesh);
}

// Over a transform node, unless it is locked, as a loaded glTF `matrix`
// node is until setParent releases it: the write then changes nothing the
// node composes.
void node_trs_written(Engine& engine, TransformNodeHandle node) {
    TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, node);
    if (record.local_matrix_locked) return;
    record.local_matrix.reset();
    mark_transform_node_dirty(engine, node);
}

void set_scene_fog(
    Scene& scene,
    float mode,
    float density,
    float start,
    float end,
    Color3 color) {
    require_scene_engine(scene);
    scene.state->fog_identity = next_scene_uniform_object_identity();
    scene.fog_mode = mode;
    scene.fog_density = density;
    scene.fog_start = start;
    scene.fog_end = end;
    scene.fog_color = color;
}

void set_scene_clip_plane(Scene& scene, Vec4 plane) {
    require_scene_engine(scene);
    scene.clip_plane = plane;
}

void dispose_surface(Surface& surface) {
    if (surface.disposed) {
        *surface.disposed = true;
    }
}

// The Euler proxy's setter and the observable quaternion's: the lane written
// becomes the record's rotation, which `rotation_quaternion_of` and
// `rotation_of` read as either form.
void set_mesh_rotation(
    Engine& engine,
    MeshHandle mesh,
    Vec3 rotation) {
    MeshRecord& record = bbl::handle_at(engine.meshes, mesh);
    record.rotation = rotation;
    record.has_rotation_quaternion = false;
    node_trs_written(engine, mesh);
}

void set_mesh_rotation_quaternion(
    Engine& engine,
    MeshHandle mesh,
    Vec4 quaternion) {
    MeshRecord& record = bbl::handle_at(engine.meshes, mesh);
    record.rotation_quaternion = quaternion;
    record.has_rotation_quaternion = true;
    node_trs_written(engine, mesh);
}

void on_before_render(
    Scene& scene,
    js::Callback<void(double)> callback) {
    scene.before_render.insert(
        scene.before_render.begin(),
        std::move(callback));
}

void on_scene_dispose(
    Scene& scene,
    js::Callback<void()> callback) {
    scene.disposables.push_back(std::move(callback));
}

void drain_scene_deferred_builders(Scene& scene) {
    while (!scene.deferred_builders.empty()) {
        auto builders = std::move(scene.deferred_builders);
        scene.deferred_builders.clear();
        // Array.map stops on a synchronous throw. Async wrappers instead
        // reject, allowing every callback in this batch to run first.
        std::exception_ptr failure;
        for (const auto& builder : builders) {
            try {
                builder();
            } catch (...) {
                if (builder.failure_mode == SceneDeferredFailure::synchronous_throw) throw;
                if (!failure) failure = std::current_exception();
            }
        }
        if (failure) std::rethrow_exception(failure);
    }
}

void unregister_scene(Scene& scene) {
    require_scene_engine(scene);
    scene.engine->rendering_contexts.erase_if<std::shared_ptr<Scene>>(
        [&scene](const std::shared_ptr<Scene>& registered) {
            return registered && registered->shares_identity(scene);
        });
}

} // namespace bbl
