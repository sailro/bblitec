/** The physics viewer's bodies. */

#include <bblite/runtime.hpp>
#include <bblite/units/physics_viewer.hpp>
#include <bblite/upstream/physics.hpp>

#include <algorithm>
#include <cstddef>
#include <utility>
#include <vector>

namespace bbl::upstream {

bool hide_physics_body(const PhysicsViewerHandle& viewer, PhysicsBody body) {
    const auto found = std::find_if(viewer->bodies.begin(), viewer->bodies.end(),
        [body](const PhysicsBody& shown) { return shown.handle.value == body.handle.value; });
    if (found == viewer->bodies.end()) return false;
    const auto index = static_cast<std::size_t>(found - viewer->bodies.begin());
    const MeshHandle mesh = viewer->meshes[index];
    viewer->bodies.erase(found);
    viewer->meshes.erase(viewer->meshes.begin() + static_cast<std::ptrdiff_t>(index));
    remove_from_scene(viewer->scene, mesh);
    if (viewer->bodies.empty()) unregister_physics_viewer_update(*viewer);
    return true;
}

// Every bookkeeping list empties before the meshes leave the scene; with
// onSceneChange unadmitted, batchSceneChanges is the plain mutation.
void dispose_physics_viewer(const PhysicsViewerHandle& viewer) {
    const std::vector<MeshHandle> meshes = std::exchange(viewer->meshes, {});
    viewer->bodies.clear();
    unregister_physics_viewer_update(*viewer);
    for (const MeshHandle mesh : meshes) remove_from_scene(viewer->scene, mesh);
}

} // namespace bbl::upstream
