/** A mesh's removal from one render task. */

#include <bblite/runtime.hpp>
#include <bblite/units/frame_graph_geometry.hpp>
#include <bblite/upstream/render_task_removal.hpp>

#include <vector>

namespace bbl {
using namespace frame_graph_geometry_detail;

// src/frame-graph/render-task.ts#removeMeshFromTask
void remove_render_task_mesh(Engine& engine, TaskHandle handle, MeshHandle mesh) {
    FrameTaskRecord& task = task_record(engine, handle);
    // The queued requests a task has not recorded yet.
    if (task.kind == FrameTaskKind::render && task.record_state != FrameTaskRecordState::recorded)
        std::erase_if(task.render_meshes, [mesh](const RenderTaskMesh& entry) { return entry.mesh == mesh; });
    remove_mesh_from_render_task(engine, task, mesh);
}

} // namespace bbl
