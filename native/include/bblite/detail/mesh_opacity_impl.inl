/** A render task's opacity extras. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/mesh_opacity.hpp>

namespace bbl {

// src/frame-graph/render-task-transaction.ts#resolvePendingTaskMeshes
// An explicit task resolves its entries' renderables once, at its record or
// at an add after it, and draws them until it resolves them again: their
// encoder bits are those renderables'. An entry that follows its mesh
// (`enableRenderTaskMeshRefresh`, no override) rebinds with the scene's
// generation and reads them live instead.
void resolve_render_task_mesh_extras(const Engine& engine, const FrameTaskRecord& task) {
    for (const RenderTaskMesh& entry : task.render_meshes) {
        if (entry.follows_material || entry.mesh_feature_extra) continue;
        entry.mesh_feature_extra =
            upstream::pinned_mesh_feature_extra(bbl::handle_at(engine.meshes, entry.mesh));
    }
}

} // namespace bbl
