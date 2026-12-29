// The frame's task and render-target lifetime checks both backends run:
// lifecycle synchronization, the disposed-target refusal and the executed
// tasks' readiness.
#pragma once
#include <bblite/features/live_task_add.hpp>
#include <bblite/features/render_target_disposal.hpp>
#include <bblite/features/task_disposal.hpp>
#include <bblite/features/render_task_transmission.hpp>
#include <bblite/runtime.hpp>
#include <cstddef>
#include <stdexcept>
#include <string>
#include <string_view>

namespace bbl::pal {

/** Each live target's lifecycle catches up with its record (a resize or replacement). */
inline void synchronize_render_target_lifecycles(const Engine& engine) {
    const auto count = engine.render_targets.size();
    for (std::size_t index = 0; index < count; ++index) {
        // A disposed target is built no more; its lifecycle refuses a build.
        if (engine.render_targets[index].retired)
            continue;
        const auto lifecycle = engine.render_targets[index].lifecycle;
        if (lifecycle)
            lifecycle->synchronize();
    }
}

/** Who resolves a render target in a frame; a refusal names it. */
struct TargetUser {
    std::string_view kind;
    std::string_view name;
};

/** A pass or material binding no executed task names. */
inline constexpr TargetUser frame_pass_target_user{"A frame-graph pass or material", {}};

/** The executed task resolving its targets. */
inline TargetUser task_target_user(const FrameTaskRecord& task) {
    switch (task.kind) {
    case FrameTaskKind::render:
        return {"Render task", task.render.name};
    case FrameTaskKind::geometry:
        return {"Geometry task", task.geometry.name};
    case FrameTaskKind::copy:
        return {"Copy task", task.copy.name};
    case FrameTaskKind::post_process:
        return {"Post-process task", task.post_process.name};
    case FrameTaskKind::screen_space:
        return {"Screen-space task", task.screen_space.name};
    case FrameTaskKind::effect:
        return {"Effect task", task.effect.name};
    case FrameTaskKind::ssao:
        return {"SSAO task", task.ssao.name};
    case FrameTaskKind::depth_resolve:
        return {"Depth-resolve task", task.depth_resolve.name};
    case FrameTaskKind::depth_pyramid:
        return {"Depth-pyramid task", task.depth_pyramid.name};
    case FrameTaskKind::ssr:
        return {"SSR task", task.ssr.name};
    case FrameTaskKind::ssr_composite:
        return {"SSR composite task", task.ssr_composite.name};
    case FrameTaskKind::generate_mipmaps:
        return {"Generate-mipmaps task", task.generate_mipmaps.name};
    case FrameTaskKind::msaa_resolve:
        return {"MSAA-resolve task", task.msaa_resolve.name};
    case FrameTaskKind::volumetric_fog_dust:
        return {"Volumetric-fog-dust task", task.volumetric_fog_dust.name};
    case FrameTaskKind::linear_after_opaque:
    case FrameTaskKind::linear_transparent:
    case FrameTaskKind::linear_image_processing:
        return {"Linear-scene task", task.render.name};
    case FrameTaskKind::compute:
        break;
    }
    return frame_pass_target_user;
}

/**
 * Names `user` the encoder's target user while one task encodes, and
 * restores the previous one after it.
 */
class ScopedTargetUser {
public:
    ScopedTargetUser(TargetUser& slot, TargetUser user) : slot_(slot), previous_(slot) {
        slot_ = user;
    }
    ScopedTargetUser(const ScopedTargetUser&) = delete;
    ScopedTargetUser& operator=(const ScopedTargetUser&) = delete;
    ~ScopedTargetUser() { slot_ = previous_; }

private:
    TargetUser& slot_;
    TargetUser previous_;
};

#if BBLITE_RENDER_TARGET_DISPOSAL
/**
 * The refusal a frame owes a target `disposeRenderTargetTexture` released:
 * the pin keeps encoding a recorded pass or bind group over the released
 * attachments until its next build refuses the target, and drawing into or
 * sampling those attachments is not represented.
 */
[[noreturn]] inline void refuse_disposed_render_target(TargetUser user) {
    std::string named(user.kind);
    if (!user.name.empty())
        named += " '" + std::string(user.name) + "'";
    throw std::runtime_error(named + " uses a render-target texture that "
                                     "disposeRenderTargetTexture released.");
}
#endif

/**
 * The one lookup a frame resolves a render target through, on both
 * backends: a target `disposeRenderTargetTexture` released refuses, naming
 * its user.
 */
inline const RenderTargetRecord& resolve_render_target(const Engine& engine,
                                                       RenderTargetHandle handle,
                                                       [[maybe_unused]] TargetUser user) {
#if BBLITE_RENDER_TARGET_DISPOSAL
    if (handle.value < engine.render_targets.size()) {
        const RenderTargetRecord& slot = engine.render_targets[handle.value];
        if (!render_target_allocated(slot) || slot.generation != handle.generation)
            refuse_disposed_render_target(user);
    }
#endif
    return handle_at(engine.render_targets, handle);
}

/** A backend's GPU target for `handle`, resolved through `resolve_render_target`. */
template <class Targets>
auto& resolve_gpu_target(const Engine& engine, Targets& targets, RenderTargetHandle handle,
                         TargetUser user) {
    resolve_render_target(engine, handle, user);
    return handle_at(targets, handle);
}

#if BBLITE_RENDER_TASK_TRANSMISSION
/** The sampled attachment for a depth grab; render passes require matching extents and samples. */
template <class Texture, class State, class Target, class OwnedDepth, class GeometryDepth>
Texture task_grab_depth_source(const Engine& engine, const FrameTaskRecord& record,
                               const State& state, const Target& color, OwnedDepth owned_depth,
                               GeometryDepth geometry_depth, bool at_grab) {
    if (!record.transmission || !record.transmission->grab_depth.value_or(false))
        return nullptr;
    if (at_grab)
        sync_transmission_geometry_depth(engine, record);
    const auto require_match = [&](std::uint32_t width, std::uint32_t height, auto samples) {
        if (color.width != width || color.height != height ||
            target_sample_count(state, handle_at(engine.render_targets, record.render.target)) !=
                samples)
            throw std::runtime_error(
                "A depth grab requires matching color and depth extents and sample counts.");
    };
    if (transmission_uses_geometry_depth(record)) {
        if (!record.transmission_geometry_depth_ready)
            return nullptr;
        const TaskHandle producer = record.render.depth.task;
        require_match(
            state.frame_graph_width, state.frame_graph_height,
            task_sample_count(state, handle_at(engine.frame_tasks, producer).geometry.samples));
        return (handle_at(state.geometry_tasks, producer).*geometry_depth);
    }
    const auto owner = render_task_depth_target(record.render);
    if (owner == record.render.target)
        return (color.*owned_depth);
    const auto& depth =
        resolve_gpu_target(engine, state.render_targets, owner, task_target_user(record));
    require_match(depth.width, depth.height,
                  target_sample_count(state, handle_at(engine.render_targets, owner)));
    return (depth.*owned_depth);
}
#endif

/**
 * The textures a task's own record reads (`sampled`), and the depth a
 * render task attaches (`attached`), each as the reference it names.
 */
template <class Sampled, class Attached>
void visit_task_textures(const FrameTaskRecord& task, Sampled&& sampled, Attached&& attached) {
    const auto passes = [&](const PostProcessTaskOptions& options) {
        for (const PostProcessPassOptions& pass : options.passes) {
            sampled(pass.source);
            for (const RenderTextureRef& extra : pass.extra_textures)
                sampled(extra);
        }
    };
    switch (task.kind) {
    case FrameTaskKind::render:
        attached(task.render.depth);
#if BBLITE_RENDER_TASK_TRANSMISSION
        if (task.transmission && task.transmission->grab_depth.value_or(false) &&
            transmission_uses_geometry_depth(task))
            sampled(task.render.depth);
#endif
        return;
    case FrameTaskKind::copy:
        sampled(task.copy.source);
        return;
    case FrameTaskKind::post_process:
    case FrameTaskKind::screen_space:
        passes(task.post_process);
        return;
    case FrameTaskKind::ssao:
        sampled(task.ssao.depth);
        if (task.ssao.normal)
            sampled(*task.ssao.normal);
        if (task.ssao.velocity)
            sampled(*task.ssao.velocity);
        return;
    case FrameTaskKind::depth_pyramid:
        if (task.depth_pyramid.source)
            sampled(*task.depth_pyramid.source);
        return;
    case FrameTaskKind::ssr:
        sampled(task.ssr.source_texture);
        sampled(task.ssr.normal_texture);
        sampled(task.ssr.reflectivity_texture);
        return;
    case FrameTaskKind::ssr_composite:
        sampled(task.ssr_composite.color_texture);
        sampled(task.ssr_composite.specular_texture);
        return;
    case FrameTaskKind::geometry:
    case FrameTaskKind::effect:
    case FrameTaskKind::depth_resolve:
    case FrameTaskKind::generate_mipmaps:
    case FrameTaskKind::msaa_resolve:
    case FrameTaskKind::volumetric_fog_dust:
    case FrameTaskKind::linear_after_opaque:
    case FrameTaskKind::linear_transparent:
    case FrameTaskKind::linear_image_processing:
    case FrameTaskKind::compute:
        return;
    }
}

#if BBLITE_RENDER_TARGET_DISPOSAL
namespace detail {
/** The render targets an executed task's record reads (`sampled`) and writes (`written`). */
template <class Sampled, class Written>
void visit_task_targets(const FrameTaskRecord& task, Sampled&& sampled, Written&& visit) {
    const auto texture = [](auto& target) {
        return [&target](const RenderTextureRef& reference) {
            if (reference.source == RenderTextureSource::render_target)
                target(reference.target);
        };
    };
    visit_task_textures(task, texture(sampled), texture(visit));
    const auto passes = [&](const PostProcessTaskOptions& options) {
        for (const PostProcessPassOptions& pass : options.passes) {
            visit(pass.target);
            visit(pass.output_target);
        }
        visit(options.output_target);
    };
    switch (task.kind) {
    case FrameTaskKind::render:
        visit(task.render.target);
        visit(task.render.resolve_target);
        return;
    case FrameTaskKind::geometry:
        visit(task.geometry.target);
        return;
    case FrameTaskKind::copy:
        visit(task.copy.target);
        visit(task.copy.resolve_target);
        return;
    case FrameTaskKind::post_process:
        passes(task.post_process);
        return;
    case FrameTaskKind::screen_space:
        sampled(task.screen_space.source);
        sampled(task.screen_space.depth);
        visit(task.screen_space.target);
        for (const RenderTargetHandle target : task.screen_space.intermediates)
            visit(target);
        for (const RenderTargetHandle target :
             {task.screen_space.stable, task.screen_space.history, task.screen_space.output_target})
            visit(target);
        passes(task.post_process);
        return;
    case FrameTaskKind::effect:
        visit(task.effect.target);
        return;
    case FrameTaskKind::depth_resolve:
        sampled(task.depth_resolve.source);
        visit(task.depth_resolve.target);
        return;
    case FrameTaskKind::ssr:
        visit(task.ssr.output_target);
        return;
    case FrameTaskKind::ssr_composite:
        visit(task.ssr_composite.output_target);
        return;
    case FrameTaskKind::generate_mipmaps:
        visit(task.generate_mipmaps.target);
        return;
    case FrameTaskKind::depth_pyramid:
    case FrameTaskKind::ssao:
    case FrameTaskKind::msaa_resolve:
    case FrameTaskKind::volumetric_fog_dust:
    case FrameTaskKind::linear_after_opaque:
    case FrameTaskKind::linear_transparent:
    case FrameTaskKind::linear_image_processing:
    case FrameTaskKind::compute:
        return;
    }
}
} // namespace detail
#endif

#if BBLITE_RENDER_TARGET_DISPOSAL || BBLITE_LIVE_TASK_ADD
/** Every registered scene's and frame-graph context's executed tasks. */
template <class Visit> void visit_executed_frame_tasks(const Engine& engine, Visit&& visit) {
    const auto each = [&](TaskHandle handle) {
        const FrameTaskRecord* task = handle_find(engine.frame_tasks, handle);
        if (task && frame_task_executes(*task))
            visit(*task);
    };
    for (const auto& scene : engine.scenes())
        if (scene)
            for (const TaskHandle task : scene->frame_passes())
                each(task);
    for (const FrameGraphContext* graph : engine.frame_graph_contexts())
        if (graph)
            for (const TaskHandle task : graph->tasks)
                each(task);
}

/**
 * The executed tasks before a frame encodes any: each is recorded and not
 * disposed (the generated `require_executable_task`) and names only live
 * targets, a released one it writes being live again. Whether a target came
 * back, which the frame then allocates.
 */
[[nodiscard]] inline bool prepare_executed_frame_tasks(const Engine& engine) {
    bool revived = false;
#if BBLITE_RENDER_TARGET_DISPOSAL
    visit_executed_frame_tasks(engine, [&](const FrameTaskRecord& task) {
#if BBLITE_TASK_DISPOSAL
        if (task.disposed)
            return;
#endif
        detail::visit_task_targets(
            task, [](RenderTargetHandle) {},
            [&](RenderTargetHandle target) {
                const RenderTargetRecord* record = handle_find(engine.render_targets, target);
                if (!record || record->retired || !record->released)
                    return;
                record->released = false;
                revived = true;
            });
    });
#endif
    visit_executed_frame_tasks(engine, [&](const FrameTaskRecord& task) {
#if BBLITE_TASK_DISPOSAL || BBLITE_LIVE_TASK_ADD
        require_executable_task(task);
#endif
#if BBLITE_RENDER_TARGET_DISPOSAL
        // The encoding resolves each through the same lookup; this refuses
        // before the frame encodes anything.
        const auto live = [&engine, user = task_target_user(task)](RenderTargetHandle target) {
            if (target.value != invalid_handle && target.value < engine.render_targets.size())
                resolve_render_target(engine, target, user);
        };
        detail::visit_task_targets(task, live, live);
#endif
    });
    return revived;
}
#endif

} // namespace bbl::pal
