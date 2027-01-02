/** The render, geometry and copy tasks. */

#include <bblite/runtime.hpp>
#include <bblite/units/frame_graph_geometry.hpp>

#include <algorithm>
#include <cstddef>
#include <stdexcept>
#include <utility>

namespace bbl {
using namespace frame_graph_geometry_detail;

TaskHandle create_render_task(
    Engine& engine,
    Scene& scene,
    RenderTaskOptions options) {
    if (options.target.value >= engine.render_targets.size()) {
        throw std::runtime_error("Render task target is invalid.");
    }
    FrameTaskRecord task;
    task.kind = FrameTaskKind::render;
    task.render = std::move(options);
    task.source_scene = scene.state;
    return append_frame_task(engine, std::move(task));
}

TaskHandle create_geometry_renderer_task(
    Engine& engine,
    Scene&,
    GeometryTaskOptions options) {
    if (options.attachments.empty() || options.attachments.size() > 8) {
        throw std::runtime_error(
            "Geometry task requires between one and eight attachments.");
    }
    for (std::size_t index = 0; index < options.attachments.size(); ++index) {
        if (std::find_if(
                options.attachments.begin(),
                options.attachments.begin() +
                    static_cast<std::ptrdiff_t>(index),
                [&](const GeometryTextureDescription& description) {
                    return description.type == options.attachments[index].type;
                }) != options.attachments.begin() +
                    static_cast<std::ptrdiff_t>(index)) {
            throw std::runtime_error(
                "Geometry task attachment types must be unique.");
        }
    }
    if (
        options.target.value != invalid_handle &&
        options.target.value >= engine.render_targets.size()) {
        throw std::runtime_error("Geometry task target is invalid.");
    }
    FrameTaskRecord task;
    task.kind = FrameTaskKind::geometry;
    task.geometry = std::move(options);
    return append_frame_task(engine, std::move(task));
}

TaskHandle create_copy_to_texture_task(
    Engine& engine,
    Scene&,
    CopyTaskOptions options) {
    if (
        options.target.value == invalid_handle &&
        options.resolve_target.value == invalid_handle) {
        throw std::runtime_error(
            "Copy task requires a target or resolve target.");
    }
    FrameTaskRecord task;
    task.kind = FrameTaskKind::copy;
    task.copy = std::move(options);
    return append_frame_task(engine, std::move(task));
}

RenderTextureRef geometry_task_texture(
    TaskHandle task,
    GeometryTextureType type) {
    RenderTextureRef result;
    result.source = RenderTextureSource::geometry;
    result.task = task;
    result.geometry_type = type;
    return result;
}

RenderTextureRef geometry_task_depth_texture(TaskHandle task) {
    RenderTextureRef result;
    result.source = RenderTextureSource::geometry_depth;
    result.task = task;
    return result;
}

RenderTextureRef geometry_task_output_texture(TaskHandle task) {
    RenderTextureRef result;
    result.source = RenderTextureSource::geometry_output;
    result.task = task;
    return result;
}

void add_task(Scene& scene, TaskHandle task) {
    if (!scene.engine) {
        throw std::runtime_error("Scene is not associated with an engine.");
    }
    task_record(*scene.engine, task);
    scene.tasks.push_back(task);
}

void add_task_at_start(Scene& scene, TaskHandle task) {
    if (!scene.engine) {
        throw std::runtime_error("Scene is not associated with an engine.");
    }
    task_record(*scene.engine, task);
    scene.tasks.insert(scene.tasks.begin(), task);
}

} // namespace bbl
