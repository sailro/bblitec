#pragma once

/** The task records of a frame graph. */

#include <bblite/runtime.hpp>

#include <algorithm>
#include <stdexcept>
#include <utility>

namespace bbl::frame_graph_geometry_detail {
namespace {

[[maybe_unused]] FrameTaskRecord& task_record(Engine& engine, TaskHandle handle) {
    if (handle.value >= engine.frame_tasks.size()) {
        throw std::runtime_error("Invalid frame task handle.");
    }
    return bbl::handle_at(engine.frame_tasks, handle);
}

} // namespace
} // namespace bbl::frame_graph_geometry_detail

namespace bbl {
namespace {

// src/frame-graph/render-task-mesh-refresh.ts#enableRenderTaskMeshRefresh (src/frame-graph/render-task.ts#queueMesh)
[[maybe_unused]] void order_render_task_generation(FrameTaskRecord& task) {
    std::stable_partition(task.render_meshes.begin(), task.render_meshes.end(),
                          [](const RenderTaskMesh& entry) { return !entry.follows_material; });
}

[[maybe_unused]] void insert_render_task_mesh(FrameTaskRecord& task, RenderTaskMesh entry) {
    if (task.record_state == FrameTaskRecordState::recorded) {
        order_render_task_generation(task);
        task.render_meshes.push_back(std::move(entry));
        return;
    }
    const auto queue = entry.follows_material
                           ? std::find_if(task.render_meshes.begin(), task.render_meshes.end(),
                                          [](const RenderTaskMesh& candidate) {
                                              return !candidate.follows_material;
                                          })
                           : task.render_meshes.end();
    task.render_meshes.insert(queue, std::move(entry));
}

} // namespace
} // namespace bbl
