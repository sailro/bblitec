// Shared backend-agnostic orchestration for standalone FrameGraphContext
// drivers (`pal_dawn_frame_graph.cpp`, `pal_sdl_gpu_frame_graph.cpp`):
// context validation, target rebuild planning, post-process/effect source
// checks, post-process extent resolution (`resolve_post_process_extent`),
// and ordered task dispatch.
#pragma once

#include <bblite/features/has_effect_task.hpp>
#include <bblite/features/has_post_process.hpp>
#include <bblite/features/live_task_add.hpp>
#include <bblite/features/render_target_disposal.hpp>

#include <bblite/pal_gpu_task_timing.hpp>
#include <bblite/runtime.hpp>
#if BBLITE_HAS_POST_PROCESS
#include <bblite/upstream/frame_graph_post_process.hpp>
#include <bblite/upstream/post_process_shaders.hpp>
#endif

#include <cstddef>
#include <cstdint>
#include <stdexcept>

#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_targets.hpp"

namespace bbl::pal {

/** Validate and return the primary standalone FrameGraphContext. */
inline FrameGraphContext* require_standalone_frame_graph_context(const Engine& engine) {
    if (engine.frame_graph_contexts().empty() || !engine.frame_graph_contexts().front()) {
        throw std::runtime_error("Frame-graph renderer requires a registered context.");
    }
    return engine.frame_graph_contexts().front();
}

/**
 * Rebuild standalone render-target allocations and per-task slot vectors when
 * target versions, target counts, or the surface extent changed.
 */
template <class State, class Format, class ConvertFormat, class ReleaseGraph, class InitTarget,
          class AllocateTarget, class ResizeTasks>
inline void rebuild_standalone_frame_graph(State& state, const Engine& engine, std::uint32_t width,
                                           std::uint32_t height, Format surface_format,
                                           ConvertFormat&& convert_format,
                                           ReleaseGraph&& release_graph, InitTarget&& init_target,
                                           AllocateTarget&& allocate_target,
                                           ResizeTasks&& resize_tasks) {
    bool revived = false;
#if BBLITE_RENDER_TARGET_DISPOSAL || BBLITE_LIVE_TASK_ADD
    revived = prepare_executed_frame_tasks(engine);
#endif
    if (!revived && state.render_targets_version == engine.render_targets_version &&
        state.targets.size() == engine.render_targets.size() && state.width == width &&
        state.height == height) {
        return;
    }
    const auto target_plans =
        plan_render_targets(engine, width, height, surface_format, convert_format);
    release_graph();
    state.width = width;
    state.height = height;
    state.render_targets_version = engine.render_targets_version;
    state.targets.resize(engine.render_targets.size());
    for (std::size_t index = 0; index < engine.render_targets.size(); ++index) {
        const RenderTargetRecord& record = engine.render_targets[index];
        if (!render_target_allocated(record)) {
            continue;
        }
        auto& target = state.targets[index];
        init_target(target);
        const auto& planned = target_plans[index];
        target.width = planned.width;
        target.height = planned.height;
        target.format = planned.color_format;
        if (record.swapchain) {
            continue;
        }
        if (!record.has_color) {
            throw std::runtime_error("Standalone frame graphs currently require color targets.");
        }
        allocate_target(record, target);
    }
    resize_tasks();
}

#if BBLITE_HAS_EFFECT_TASK
/** Validate an effect task's sampled texture reference in a standalone graph. */
inline RenderTargetHandle require_standalone_effect_source(const Engine& engine,
                                                           const RenderTextureRef& source,
                                                           TargetUser user) {
    if (source.depth_only) {
        throw std::runtime_error("Standalone frame graphs do not allocate sampled depth targets.");
    }
    if (resolve_render_target(engine, source.target, user).swapchain) {
        throw std::runtime_error("An effect cannot sample the swapchain target.");
    }
    return source.target;
}
#endif

#if BBLITE_HAS_POST_PROCESS
/** Validate a post-process pass's sampled texture reference in a standalone graph. */
inline RenderTargetHandle require_standalone_post_process_source(const Engine& engine,
                                                                 const RenderTextureRef& source,
                                                                 TargetUser user) {
    if (source.source != RenderTextureSource::render_target) {
        throw std::runtime_error("A standalone frame graph cannot sample a scene geometry task.");
    }
    const RenderTargetRecord& record = resolve_render_target(engine, source.target, user);
    if (record.swapchain) {
        throw std::runtime_error("A post-process pass cannot sample the swapchain target.");
    }
    return source.target;
}

/** Resolved task/pass/target metadata and extents for one standalone post-process pass. */
struct StandalonePostProcessPassContext {
    FrameTaskRecord& task;
    TargetUser user;
    PostProcessPassOptions& pass;
    const upstream::PostProcessShaderInfo& info;
    const RenderTargetRecord& output_record;
    PostProcessExtent extent;
};

template <class Targets>
inline StandalonePostProcessPassContext
resolve_standalone_post_process_pass(Engine& engine, TaskHandle task_handle, std::size_t pass_index,
                                     const Targets& targets, std::uint32_t width,
                                     std::uint32_t height) {
    FrameTaskRecord& task = handle_at(engine.frame_tasks, task_handle);
    const TargetUser user = task_target_user(task);
    PostProcessPassOptions& pass = task.post_process.passes.at(pass_index);
    const upstream::PostProcessShaderInfo& info =
        upstream::post_process_shader_infos.at(pass.shader_index);
    const RenderTargetRecord& output_record =
        resolve_render_target(engine, pass.output_target, user);
    const PostProcessExtent extent =
        resolve_post_process_extent(output_record, targets, pass, width, height);
    return {task, user, pass, info, output_record, extent};
}
#endif

/**
 * Walk a standalone FrameGraphContext's tasks in execution order, managing
 * GPU task-timing scopes and dispatching effect / post-process passes.
 */
template <class Targets, class OnEffect, class OnPostProcess>
inline void encode_standalone_frame_graph_tasks(Engine& engine, const FrameGraphContext& context,
                                                [[maybe_unused]] const Targets& targets,
                                                [[maybe_unused]] std::uint32_t width,
                                                [[maybe_unused]] std::uint32_t height,
                                                [[maybe_unused]] OnEffect&& on_effect,
                                                [[maybe_unused]] OnPostProcess&& on_post_process) {
    GpuTaskTimingSequence timing_sequence(engine);
    for (const TaskHandle handle : context.tasks) {
        FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
        if (!frame_task_executes(task)) {
            continue;
        }
        const auto timing_scope = timing_sequence.scoped_task(engine, handle);
#if BBLITE_HAS_EFFECT_TASK
        if (task.kind == FrameTaskKind::effect) {
            prepare_effect_task(engine, task);
            const TargetUser user = task_target_user(task);
            const RenderTargetRecord& record =
                resolve_render_target(engine, task.effect.target, user);
            const auto& output = targets.at(task.effect.target.value);
            const std::uint32_t target_width = record.swapchain ? width : output.width;
            const std::uint32_t target_height = record.swapchain ? height : output.height;
            on_effect(handle, task, user, record, output, target_width, target_height,
                      timing_sequence);
        } else
#endif
#if BBLITE_HAS_POST_PROCESS
            if (task.kind == FrameTaskKind::post_process) {
            for (std::size_t index = 0; index < task.post_process.passes.size(); ++index) {
                on_post_process(handle, index, timing_sequence);
            }
        } else
#endif
        {
            throw std::runtime_error(
                "Standalone frame graphs support effect and post-process tasks.");
        }
    }
}

} // namespace bbl::pal
