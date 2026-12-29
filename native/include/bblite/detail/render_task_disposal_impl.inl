/** A render task's own disposal. */

#include <bblite/runtime.hpp>

#include <stdexcept>

namespace bbl {

// src/frame-graph/render-task-base.ts#_createAutomaticRenderTask dispose (src/frame-graph/render-task-mesh-refresh.ts#enableRenderTaskMeshRefresh)
void dispose_render_task(Engine& engine, TaskHandle handle) {
    FrameTaskRecord& task = bbl::handle_at(engine.frame_tasks, handle);
    if (task.kind != FrameTaskKind::render) throw std::runtime_error("RenderTask.dispose requires a render task.");
    if (task.disposed) return;
    task.disposed = true;
    task.render_meshes.clear();
    ++engine.draw_list_epoch;
    // `_ownsTargets`.
    if (!task.render.shared_target) {
        dispose_render_target(engine, task.render.target);
        dispose_render_target(engine, task.render.resolve_target);
    }
    // `drawBindingLifecycle`, which `enablePbrSsao` installs, retires the
    // task's draw bindings and the texture leases they hold; a backend's
    // groups belong to its mesh draw states and lease nothing.
    // Geometry depth is eager; a task-owned depth target (an overlay's) is not.
    if (task.render.depth.target.value != invalid_handle)
        dispose_render_target(engine, task.render.depth.target);
    // No native target signature installs the
    // `_batchState` collector. A backend keeps the task's pass block
    // (`_sceneUBO`) until teardown, since task handles are never reused,
    // and refuses to execute the disposed task.
}

} // namespace bbl
