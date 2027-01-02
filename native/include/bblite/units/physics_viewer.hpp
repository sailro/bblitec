#pragma once

/** The physics viewer: the debug meshes it shows of a world's bodies, and their update hook. */

#include <bblite/js_callback.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/physics.hpp>

#include <algorithm>
#include <cstdint>
#include <memory>
#include <optional>
#include <utility>
#include <vector>

namespace bbl::upstream {

struct PhysicsViewer {
    Scene scene;
    PhysicsWorldHandle world;
    std::uint32_t material_variant;
    std::vector<PhysicsBody> bodies;
    std::vector<MeshHandle> meshes;
    js::Callback<void(double)> update;
    bool registered = false;
    PhysicsViewer(Scene source_scene, PhysicsWorldHandle source_world, std::uint32_t variant)
        : scene(std::move(source_scene)), world(source_world), material_variant(variant) {}
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(scene);
        visitor(update);
    }
};

using PhysicsViewerHandle = std::shared_ptr<PhysicsViewer>;

PhysicsViewerHandle create_physics_viewer(Scene scene, PhysicsWorldHandle world,
                                          std::uint32_t material_variant);
std::optional<MeshHandle> show_physics_body(const PhysicsViewerHandle& viewer, PhysicsBody body,
                                            std::uint32_t mesh_profile);
bool hide_physics_body(const PhysicsViewerHandle& viewer, PhysicsBody body);
void dispose_physics_viewer(const PhysicsViewerHandle& viewer);

inline void unregister_physics_viewer_update(PhysicsViewer& viewer) {
    if (!viewer.registered)
        return;
    auto& hooks = viewer.scene.before_render;
    const auto found = std::find(hooks.begin(), hooks.end(), viewer.update);
    if (found != hooks.end())
        hooks.erase(found, found + 1);
    viewer.registered = false;
}

inline void register_physics_viewer_update(PhysicsViewer& viewer) {
    if (viewer.registered)
        return;
    viewer.scene.before_render.push_back(viewer.update);
    viewer.registered = true;
}

} // namespace bbl::upstream
