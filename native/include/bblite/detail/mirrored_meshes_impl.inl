/** The mirrored-mesh watcher. */

#include <bblite/runtime.hpp>
#include <bblite/units/scene_core.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <memory>
#include <utility>

namespace bbl::upstream {

bool refresh_mirrored_meshes(Scene& scene, Engine& engine) {
    bool flipped = false;
    for (const MeshHandle handle : scene.meshes) {
        if (handle.value >= engine.meshes.size()) continue;
        MeshRecord& mesh = bbl::handle_at(engine.meshes, handle);
        // The pin compares the live determinant to its authored sign. A
        // loader reconciled its indices and front face against the world it
        // loaded, and recorded the baseline that world's handedness XORs
        // back to that state, so an imported mesh keeps its winding and a
        // procedural one still flips.
        const bool transform_mirrored =
            pinned_mat4_determinant3(mesh_world_matrix(engine, mesh)) < 0.0;
        const bool clockwise_front_face =
            mesh.authored_clockwise_front_face != transform_mirrored;
        if (
            mesh.mirrored_seen &&
            mesh.clockwise_front_face == clockwise_front_face) {
            continue;
        }
        // The winding itself is not the watcher's: the pin's mesh-feature
        // hook sets it from the live determinant every time a renderable
        // composes, so a mesh mirrored BEFORE its renderable was built
        // carries it from the first frame. What the watcher adds is the
        // rebuild, and only a mesh it has already seen can have flipped.
        const bool seen = mesh.mirrored_seen;
        mesh.clockwise_front_face = clockwise_front_face;
        mesh.mirrored_seen = true;
        if (seen) flipped = true;
    }
    return flipped;
}

} // namespace bbl::upstream

namespace bbl {
using namespace scene_detail;

void enable_mirrored_meshes(Scene& scene) {
    require_scene_engine(scene);
    scene.mirrored_meshes = true;
    // installMirroredMeshSupport seeds every mesh present now -- the signs
    // their renderables are about to be built with, since registerScene
    // follows this call -- and then APPENDS its watcher to the scene's own
    // before-render list, so it observes the transforms this frame's
    // callbacks produced. Both halves are the pin's, and pushing the
    // watcher here rather than calling it from a frame loop is what keeps
    // the frame position the pin's rather than a comment's.
    Engine& engine = *scene.engine;
    static_cast<void>(
        upstream::refresh_mirrored_meshes(scene, engine));
    std::weak_ptr<SceneState> watched_state = scene.state;
    scene.before_render.push_back([watched_state](double) {
        std::shared_ptr<SceneState> retained = watched_state.lock();
        if (!retained) return;
        Scene watched = Scene::from_state(std::move(retained));
        Engine& owner = *watched.engine;
        if (upstream::refresh_mirrored_meshes(watched, owner)) {
            // frontFace is baked into the pipeline object, so a flip goes
            // through a rebuild. The pin raises enqueueMaterialSwap for
            // it; here the render plan is where a pipeline is
            // chosen, and its membership version is what rebuilds it.
            ++watched.render_topology_version;
        }
    });
}

} // namespace bbl
