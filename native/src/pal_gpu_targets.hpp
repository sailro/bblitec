// Render targets and the frame-graph passes' shared rules: depth
// borrowing, the effect wrapper's bindings, the transmission grab, scaled
// and planned target extents, post-process extents and geometry outputs.
#pragma once
#include "pal_gpu_surface.hpp"
#include "pal_gpu_target_lifetimes.hpp"
#include <bblite/features/has_effect_task.hpp>
#include <bblite/features/has_post_process.hpp>
#include <bblite/features/has_screen_space.hpp>
#include <bblite/features/effect_wrapper_disposal.hpp>
#include <bblite/features/effect_task_scissor.hpp>
#include <bblite/features/render_task_transmission.hpp>
#include <bblite/features/depth_resolve_task.hpp>
#include <bblite/features/csm_static_cache.hpp>

#include <bblite/runtime.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <span>
#include <stdexcept>
#include <string_view>
#include <vector>
#include <bblite/upstream/pinned_texture.hpp>
#if BBLITE_CSM_STATIC_CACHE
#include <bblite/upstream/csm_static_cache.hpp>
#endif
#if BBLITE_RENDER_TASK_TRANSMISSION
#include <bblite/upstream/pinned_task_transmission.hpp>
#endif
#if BBLITE_DEPTH_RESOLVE_TASK
#include <string>
#include <bblite/upstream/pinned_depth_resolve.hpp>
#endif
#if BBLITE_HAS_SCREEN_SPACE
#include <bblite/upstream/frame_graph_screen_space.hpp>
#include <bblite/upstream/screen_space_shaders.hpp>
#endif

namespace bbl::pal {

/**
 * Whether another task binds this geometry task's depth.
 *
 * The pin hands that depth over as an eager wrapper target, so the borrowing
 * pass loads it — which only works if the task that wrote it stored it. The
 * answer belongs to the frame graph, so it is settled once with the task's
 * textures rather than re-scanned per frame.
 */
bool geometry_depth_is_borrowed(const Engine& engine, std::size_t task);
/**
 * Whether a task samples a geometry task's depth (`visit_task_textures`),
 * as SSAO does through a depth-only view, or may: a depth pyramid's
 * `source()` names any single-sampled one in any frame. The attachment is
 * then the pin's `depth32float` and is stored.
 */
bool geometry_depth_is_sampled(const Engine& engine, std::size_t task);

/**
 * Whether a render target hands samplers its depth attachment.
 *
 * `rtt.ts` forks on `if (!rt._colorTexture || !rt._colorView)`: a target
 * that declared a colour format hands that attachment back, and one that
 * did not hands its depth. `has_color` is the compiler's record of the
 * declared format, written once by the lowered `create_render_target_texture`
 * from the descriptor, so the fork reads it rather than inferring the answer
 * from whichever textures a backend happens to have allocated.
 *
 * Both backends ask this, and only the handles they return differ.
 */
inline bool render_target_samples_depth(const RenderTargetRecord& record) {
    return !record.has_color;
}

template <class Texture> struct DirectRenderTargetCopy {
    Texture source;
    Texture destination;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
};

/**
 * Mirrors pinned `CopyToTextureTask::tryBuildFastPath`: full-extent color
 * copy between two distinct, single-sample, non-swapchain render targets
 * with matching format and dimensions, avoiding a blit render pass.
 */
template <class GpuTargets, class IsSingleSample, class TextureOf, class Format>
inline auto direct_copy_render_target_textures(const Engine& engine, GpuTargets& render_targets,
                                               const CopyTaskOptions& copy,
                                               bool force_full_viewport, TargetUser target_user,
                                               IsSingleSample is_single_sample,
                                               TextureOf texture_of, Format invalid_format)
    -> std::optional<DirectRenderTargetCopy<decltype(texture_of(render_targets.front()))>> {
    if (copy.resolve_target.value != invalid_handle ||
        (copy.has_viewport && !force_full_viewport) ||
        copy.source.source != RenderTextureSource::render_target || copy.source.depth_only) {
        return std::nullopt;
    }
    const RenderTargetRecord& target_record =
        resolve_render_target(engine, copy.target, target_user);
    if (target_record.swapchain || render_target_samples_depth(target_record))
        return std::nullopt;
    const RenderTargetRecord& source_record =
        resolve_render_target(engine, copy.source.target, target_user);
    if (source_record.swapchain || render_target_samples_depth(source_record))
        return std::nullopt;
    if (!is_single_sample(source_record) || !is_single_sample(target_record))
        return std::nullopt;
    auto& source_gpu = resolve_gpu_target(engine, render_targets, copy.source.target, target_user);
    auto& target_gpu = resolve_gpu_target(engine, render_targets, copy.target, target_user);
    const auto src_tex = texture_of(source_gpu);
    const auto dst_tex = texture_of(target_gpu);
    if (!src_tex || !dst_tex || src_tex == dst_tex)
        return std::nullopt;
    if (source_gpu.color_format == invalid_format ||
        source_gpu.color_format != target_gpu.color_format || source_gpu.width == 0 ||
        source_gpu.height == 0 || source_gpu.width != target_gpu.width ||
        source_gpu.height != target_gpu.height) {
        return std::nullopt;
    }
    return DirectRenderTargetCopy<std::remove_cv_t<decltype(src_tex)>>{
        src_tex, dst_tex, source_gpu.width, source_gpu.height};
}

/**
 * Whether a multisampled render pass's resolve into `resolve_target` is
 * unconditionally overwritten by a subsequent active multisampled colour
 * resolve into the same non-swapchain target before any intervening task can
 * read it.
 */
template <class IsMultisampled>
inline bool
msaa_resolve_overwritten_before_read(const Engine& engine, std::span<const TaskHandle> frame_passes,
                                     std::size_t pass_index, RenderTargetHandle resolve_target,
                                     TargetUser target_user, IsMultisampled is_multisampled) {
    if (resolve_target.value == invalid_handle ||
        resolve_render_target(engine, resolve_target, target_user).swapchain)
        return false;
    for (std::size_t later = pass_index + 1; later < frame_passes.size(); ++later) {
        const FrameTaskRecord& next = handle_at(engine.frame_tasks, frame_passes[later]);
        if (!frame_task_executes(next))
            continue;
        if (next.kind == FrameTaskKind::render) {
            if (next.render.resolve_target == resolve_target &&
                next.render.shadow_generator.value == invalid_handle) {
                const RenderTargetRecord& next_target =
                    resolve_render_target(engine, next.render.target, task_target_user(next));
                if (next_target.has_color && is_multisampled(next_target))
                    return true;
            }
            return false;
        }
        if (next.kind == FrameTaskKind::copy) {
            if (next.copy.source.source == RenderTextureSource::render_target &&
                next.copy.source.target == resolve_target)
                return false;
            continue;
        }
        if (next.kind == FrameTaskKind::msaa_resolve) {
            if (next.msaa_resolve.source_texture == resolve_target)
                return false;
            continue;
        }
#if BBLITE_HAS_EFFECT_TASK
        if (next.kind == FrameTaskKind::effect) {
            if (next.effect.target == resolve_target && !next.effect.clear)
                return false;
            const EffectWrapperRecord& wrapper =
                handle_at(engine.effect_wrappers, next.effect.effect);
            for (const EffectTextureSlot& slot : wrapper.textures) {
                if (slot.render_texture &&
                    slot.render_texture->source == RenderTextureSource::render_target &&
                    slot.render_texture->target == resolve_target) {
                    return false;
                }
            }
            continue;
        }
#endif
        return false;
    }
    return false;
}

/**
 * Whether any active pass in `frame_passes` reads the unresolved MSAA
 * attachment of `target` before the next pass that clears it (scanning forward
 * from `pass_index + 1` and wrapping around `0..pass_index` for next-frame
 * liveness).
 */
inline bool msaa_color_needed_after(const Engine& engine, std::span<const TaskHandle> frame_passes,
                                    std::size_t pass_index, RenderTargetHandle target,
                                    RenderTargetHandle linear_scene_target = {},
                                    RenderTargetHandle dust_color_target = {},
                                    RenderTargetHandle linear_present_target = {}) {
    if (frame_passes.empty() || target.value == invalid_handle)
        return false;
    const std::size_t count = frame_passes.size();
    for (std::size_t offset = 1; offset <= count; ++offset) {
        const std::size_t idx = (pass_index + offset) % count;
        const FrameTaskRecord& next = handle_at(engine.frame_tasks, frame_passes[idx]);
        if (!frame_task_executes(next))
            continue;
        if (next.kind == FrameTaskKind::render) {
            if (next.render.target == target)
                return !next.render.clear;
            continue;
        }
        if (next.kind == FrameTaskKind::copy) {
            if (next.copy.source.source == RenderTextureSource::render_target &&
                next.copy.source.target == target)
                return true;
            continue;
        }
        if (next.kind == FrameTaskKind::msaa_resolve) {
            if (idx != pass_index && next.msaa_resolve.source_texture == target)
                return true;
            continue;
        }
        if (next.kind == FrameTaskKind::geometry) {
            if (next.geometry.target == target)
                return !next.geometry.clear_target;
            continue;
        }
        if (next.kind == FrameTaskKind::linear_after_opaque ||
            next.kind == FrameTaskKind::linear_transparent) {
            if (linear_scene_target == target)
                return true;
            continue;
        }
        if (next.kind == FrameTaskKind::volumetric_fog_dust) {
            if (dust_color_target == target)
                return true;
            continue;
        }
        if (next.kind == FrameTaskKind::linear_image_processing) {
            if (linear_present_target == target)
                return true;
            continue;
        }
        if (next.kind == FrameTaskKind::post_process || next.kind == FrameTaskKind::screen_space) {
            for (const auto& pass : next.post_process.passes) {
                if (pass.output_target == target)
                    return (pass.has_viewport || pass.alpha_mode != 0) && !pass.clear;
            }
            continue;
        }
#if BBLITE_HAS_EFFECT_TASK
        if (next.kind == FrameTaskKind::effect) {
            if (next.effect.target == target)
                return !next.effect.clear;
            continue;
        }
#endif
    }
    return false;
}

/**
 * Whether any active pass in `frame_passes` reads `depth_target` (on
 * `depth_layer`) before the next pass that clears it (scanning forward from
 * `pass_index + 1` and wrapping around `0..pass_index` for next-frame
 * liveness).
 */
inline bool depth_needed_after(const Engine& engine, std::span<const TaskHandle> frame_passes,
                               std::size_t pass_index, RenderTargetHandle depth_target,
                               std::uint32_t depth_layer = 0,
                               RenderTargetHandle linear_scene_depth_target = {},
                               RenderTargetHandle dust_depth_target = {}) {
    if (frame_passes.empty() || depth_target.value == invalid_handle)
        return false;
    const RenderTargetRecord& depth_rec = handle_at(engine.render_targets, depth_target);
    if (depth_rec.copy_source || (depth_rec.shadow_map && !depth_rec.has_color))
        return true;

    const auto ref_reads_target = [&](const RenderTextureRef& ref) {
        return ref.source == RenderTextureSource::render_target && ref.target == depth_target;
    };

    const std::size_t count = frame_passes.size();
    for (std::size_t offset = 1; offset <= count; ++offset) {
        const std::size_t idx = (pass_index + offset) % count;
        const FrameTaskRecord& next = handle_at(engine.frame_tasks, frame_passes[idx]);
        if (!frame_task_executes(next))
            continue;
        switch (next.kind) {
        case FrameTaskKind::render:
            if (next.render.shadow_generator.value != invalid_handle) {
                if (render_task_depth_target(next.render) == depth_target &&
                    next.render.depth_layer == depth_layer)
                    return true;
                break;
            }
            if (next.render.depth.source != RenderTextureSource::geometry_depth &&
                render_task_depth_target(next.render) == depth_target &&
                next.render.depth_layer == depth_layer) {
                return !next.render.depth_clear;
            }
            if (depth_rec.sampled_depth)
                return true;
            break;
        case FrameTaskKind::geometry:
            if (depth_rec.sampled_depth)
                return true;
            break;
        case FrameTaskKind::depth_resolve:
            if (next.depth_resolve.source == depth_target)
                return true;
            break;
        case FrameTaskKind::msaa_resolve:
            if (next.msaa_resolve.resolve_depth && next.msaa_resolve.source_texture == depth_target)
                return true;
            break;
        case FrameTaskKind::depth_pyramid:
            if (next.depth_pyramid.source && ref_reads_target(*next.depth_pyramid.source))
                return true;
            break;
        case FrameTaskKind::ssr:
            if (ref_reads_target(next.ssr.source_texture) ||
                ref_reads_target(next.ssr.normal_texture) ||
                ref_reads_target(next.ssr.reflectivity_texture))
                return true;
            for (const TaskHandle pyramid_handle : frame_passes) {
                const FrameTaskRecord& candidate = handle_at(engine.frame_tasks, pyramid_handle);
                if (candidate.kind == FrameTaskKind::depth_pyramid &&
                    candidate.depth_pyramid.pyramid == next.ssr.depth_pyramid &&
                    candidate.depth_pyramid.source &&
                    ref_reads_target(*candidate.depth_pyramid.source))
                    return true;
            }
            break;
        case FrameTaskKind::ssr_composite:
            if (ref_reads_target(next.ssr_composite.color_texture) ||
                ref_reads_target(next.ssr_composite.specular_texture))
                return true;
            break;
        case FrameTaskKind::ssao:
            if (ref_reads_target(next.ssao.depth) ||
                (next.ssao.normal && ref_reads_target(*next.ssao.normal)) ||
                (next.ssao.velocity && ref_reads_target(*next.ssao.velocity)))
                return true;
            break;
        case FrameTaskKind::screen_space:
            if (next.screen_space.depth == depth_target)
                return true;
            for (const PostProcessPassOptions& pass : next.post_process.passes) {
                if (ref_reads_target(pass.source))
                    return true;
                for (const RenderTextureRef& extra : pass.extra_textures)
                    if (ref_reads_target(extra))
                        return true;
            }
            break;
        case FrameTaskKind::post_process:
            for (const PostProcessPassOptions& pass : next.post_process.passes) {
                if (ref_reads_target(pass.source))
                    return true;
                for (const RenderTextureRef& extra : pass.extra_textures)
                    if (ref_reads_target(extra))
                        return true;
            }
            break;
        case FrameTaskKind::copy:
            if (ref_reads_target(next.copy.source))
                return true;
            break;
        case FrameTaskKind::effect:
#if BBLITE_HAS_EFFECT_TASK
        {
            const EffectWrapperRecord& wrapper =
                handle_at(engine.effect_wrappers, next.effect.effect);
            for (const EffectTextureSlot& slot : wrapper.textures) {
                if (slot.render_texture && ref_reads_target(*slot.render_texture))
                    return true;
            }
        }
#endif
        break;
        case FrameTaskKind::linear_after_opaque:
        case FrameTaskKind::linear_transparent:
            if (linear_scene_depth_target == depth_target)
                return true;
            break;
        case FrameTaskKind::volumetric_fog_dust:
            if (dust_depth_target == depth_target)
                return true;
            break;
        case FrameTaskKind::compute:
            return true;
        case FrameTaskKind::generate_mipmaps:
        case FrameTaskKind::linear_image_processing:
            break;
        }
    }
    return false;
}

/**
 * The sample count a render target's passes request: one for the swapchain,
 * otherwise the record's own, which each backend's multisample gate then
 * resolves. Setup's pipeline warm-up and the draw both read it, so the
 * pipeline prepared is the one drawn with.
 */
inline std::uint32_t render_target_requested_samples(const RenderTargetRecord& record) {
    return record.swapchain ? 1u : record.samples;
}

/** The refusal both backends owe a depth-only target with no depth. */
[[noreturn]] inline void fail_render_target_has_no_texture() {
    throw std::runtime_error("Depth-only render target has no color texture.");
}

/**
 * The refusal both backends owe a frame record naming a handle outside its
 * table: a generation defect, classified as `handle_at` classifies its own
 * refusal. Never a `GpuTransportError`, which would reach the
 * device-recovery listeners as a lost device.
 */
[[noreturn]] inline void refuse_invalid_frame_handle(const char* message) {
    throw std::out_of_range(message);
}

/**
 * The texture slot `setEffectTexture` filled for one declared binding number.
 *
 * A binding the compiled fragment kept must have been set before the first
 * render, and a binding the wrapper never declared fails rather than binding
 * a neighbour. Both backends resolve through this.
 */
const EffectTextureSlot& effect_texture_slot(const EffectWrapperRecord& wrapper,
                                             std::uint32_t binding);

/**
 * The uniform floats a scene set must fill the block the descriptor
 * declared exactly: a short write leaves a stale or zero tail behind the
 * declared size, silently and differently per backend.
 */
void require_effect_uniform_size(const EffectWrapperRecord& wrapper, std::uint32_t uniform_bytes);

using upstream::transmission_grab_size;
using upstream::transmission_sampler_max_anisotropy;

inline std::uint32_t render_target_mip_level_count(std::uint32_t width, std::uint32_t height) {
    return static_cast<std::uint32_t>(
        upstream::mip_level_count((std::max)(1u, width), (std::max)(1u, height)));
}

inline std::uint32_t transmission_grab_mip_count() {
    return static_cast<std::uint32_t>(
        upstream::transmission_mip_level_count(transmission_grab_size, transmission_grab_size));
}

/**
 * Whether one draw's material is transmissive — the predicate behind the
 * pinned mid-pass break: `executePassWithTransmission` grabs the scene
 * colour before the FIRST draw this returns true for. The once-per-frame
 * latch and the pass surgery around it stay per backend.
 */
inline bool transmissive_draw_material(const MaterialRecord* material) {
    return material != nullptr &&
           (material->transmission_factor > 0.0f || !material->transmission_texture.bytes.empty() ||
            material->shader_transmissive);
}

#if BBLITE_RENDER_TASK_TRANSMISSION
/** A render task's grab mip chain: `transmissionMipLevelCount` over its stored options. */
inline std::uint32_t task_transmission_mip_count(const RenderTaskTransmission& settings) {
    return static_cast<std::uint32_t>(upstream::task_transmission_mip_level_count(
        settings.grab_size, settings.grab_size, settings.generate_mipmaps,
        settings.mip_level_count));
}
#endif

/** What a render task's colour pass is, as the plan below refuses what it cannot split. */
struct TaskColorPassShape {
    bool swapchain = false;
    /** The temporal source arm, whose pass is encoded outside the task. */
    bool temporal = false;
    /** Compiler-owned scene stages, whose billboards interleave the transparent list. */
    bool billboard_stages = false;
    /** External renderables, which interleave the transparent list too. */
    bool external_renderables = false;
};

/**
 * A render task's colour-pass plan, the same on both backends
 * (`executePassWithTransmission`): the transparent list breaks before a
 * transmissive draw while the copy latch allows (`canUpdateTransmission`:
 * `copyCount` grabs per execution, or one before every draw when it
 * normalizes to zero). A task without a grab never breaks.
 */
class TaskPassBreaks {
public:
    TaskPassBreaks() = default;
    TaskPassBreaks(const FrameTaskRecord& task, TaskColorPassShape shape) {
#if BBLITE_RENDER_TASK_TRANSMISSION
        if (!task.transmission)
            return;
        // A swapchain cannot be sampled.
        if (shape.swapchain)
            throw std::runtime_error("Render-task transmission cannot grab the swapchain target.");
        if (shape.temporal)
            throw std::runtime_error(
                "Render-task transmission with temporal anti-aliasing is not lowered.");
        if (shape.billboard_stages)
            throw std::runtime_error(
                "Render-task transmission with billboard scene stages is not lowered.");
        if (shape.external_renderables)
            throw std::runtime_error(
                "Render-task transmission with external renderables is not lowered.");
        enabled_ = true;
        limit_ = static_cast<std::uint32_t>(
            upstream::task_transmission_copy_count(task.transmission->copy_count));
#else
        (void)task;
        (void)shape;
#endif
    }
    [[nodiscard]] bool enabled() const { return enabled_; }
    /** How many pass breaks `transparent` will trigger without mutating latch state. */
    template <class DrawList>
    [[nodiscard]] std::size_t count(const DrawList& transparent, const Engine& engine) const {
        if (!enabled_)
            return 0;
        std::size_t total = 0;
        for (const auto& draw : transparent.commands) {
            if (transmissive_draw_material(handle_find(engine.materials, draw.item.material))) {
                ++total;
                if (limit_ != 0 && total >= limit_)
                    break;
            }
        }
        return total;
    }
    /** Whether the pass breaks before this draw; a break counts as one copy. */
    bool before(const MaterialRecord* material) {
        if (!enabled_ || !transmissive_draw_material(material) ||
            (limit_ != 0 && copies_ >= limit_))
            return false;
        ++copies_;
        return true;
    }

private:
    bool enabled_ = false;
    std::uint32_t limit_ = 0;
    std::uint32_t copies_ = 0;
};

/** The plan of one execution of a render task's colour pass, refusing what it cannot split. */
[[nodiscard]] inline TaskPassBreaks task_pass_breaks(const FrameTaskRecord& task,
                                                     TaskColorPassShape shape) {
    return TaskPassBreaks(task, shape);
}

/**
 * Draws a transparent list through a pass plan: one segment per break, with
 * `split()` ending the pass, grabbing and resuming it with load before each.
 */
template <class DrawList, class Draw, class Split>
void draw_split_list(const Engine& engine, TaskPassBreaks& breaks, const DrawList& list,
                     Draw&& draw, Split&& split) {
    if (!breaks.enabled()) {
        draw(list);
        return;
    }
    for (const auto& command : list.commands) {
        if (breaks.before(handle_find(engine.materials, command.item.material)))
            split();
        draw(BorrowedDrawList{command});
    }
}

/** `EffectRenderTask.execute`'s preamble: a disposed wrapper's dirty bind group is rebuilt. */
inline void prepare_effect_task(const Engine& engine, const FrameTaskRecord& task) {
#if BBLITE_EFFECT_WRAPPER_DISPOSAL
    require_effect_bind_group(engine, task.effect.effect);
#else
    (void)engine;
    (void)task;
#endif
}

/** What an effect task's pass draws: nothing, or its triangle under an optional scissor. */
struct EffectTaskDraw {
    bool draws = true;
    std::optional<PixelViewport> scissor;
};

/**
 * `EffectRenderTask.execute`'s draw over its `target_width` x `target_height` target, after the
 * pass began (and cleared): its scissor's rectangle (`effect_task_scissor`), none that covers no
 * pixel, or the whole target without one.
 */
[[nodiscard]] inline EffectTaskDraw effect_task_draw(const FrameTaskRecord& task,
                                                     std::uint32_t target_width,
                                                     std::uint32_t target_height) {
#if BBLITE_EFFECT_TASK_SCISSOR
    if (task.effect_scissor) {
        const std::optional<PixelViewport> scissor =
            effect_task_scissor(*task.effect_scissor, target_width, target_height);
        return EffectTaskDraw{scissor.has_value(), scissor};
    }
#else
    (void)task;
    (void)target_width;
    (void)target_height;
#endif
    return {};
}

/** The task a scene's after-opaque stages follow, and the targets it drew that they draw over. */
struct SceneStageTargets {
    TaskHandle owner;
    RenderTargetHandle color;
    RenderTargetHandle depth;
};

/** Where the linear after-opaque and transparent stages draw; none without linear scene tasks. */
[[nodiscard]] inline std::optional<SceneStageTargets> linear_stage_targets(const Engine& engine,
                                                                           const Scene& scene) {
    const auto& stages = scene.state->linear_scene_tasks;
    if (!stages || stages->opaque_task.value >= engine.frame_tasks.size())
        return std::nullopt;
    const FrameTaskRecord& owner = handle_at(engine.frame_tasks, stages->opaque_task);
    return SceneStageTargets{stages->opaque_task, stages->scene_texture,
                             render_task_depth_target(owner.render)};
}

/** Where the fog's dust draws: over the linear stages, else over the default render task. */
[[nodiscard]] inline std::optional<SceneStageTargets> dust_stage_targets(const Engine& engine,
                                                                         const Scene& scene) {
    if (scene.state->linear_scene_tasks)
        return linear_stage_targets(engine, scene);
    const TaskHandle handle = scene.state->default_render_task_handle;
    if (handle.value >= engine.frame_tasks.size())
        return std::nullopt;
    const RenderTaskOptions& render = handle_at(engine.frame_tasks, handle).render;
    return SceneStageTargets{handle, render.target, render_task_depth_target(render)};
}

/** What the scene's linear colour makes of one of its default copy tasks. */
struct LinearCopy {
    /** The copy does not run: the image processing resolves and presents. */
    bool replaced = false;
    /** The target image processing presents in its place, if any. */
    RenderTargetHandle present{};
};

[[nodiscard]] inline LinearCopy linear_copy(const Engine& engine, const Scene& scene,
                                            const CopyTaskOptions& copy) {
    if (!scene.linear_scene_color_enabled())
        return {};
    if (copy.name == "default-resolve")
        return {true, {}};
    const TaskHandle handle = scene.state->default_render_task_handle;
    if (copy.name != "default-present" || handle.value == invalid_handle)
        return {};
    return {true, handle_at(engine.frame_tasks, handle).render.target};
}

/**
 * Whether a backend's frame-graph textures still are the ones the records plan for a
 * `width` x `height` surface; their lifecycles then catch up with their records.
 */
template <class State>
[[nodiscard]] bool frame_graph_textures_current(const State& state, const Engine& engine,
                                                std::uint32_t width, std::uint32_t height) {
    if (state.render_targets_version != engine.render_targets_version ||
        state.render_targets.size() != engine.render_targets.size() ||
        state.frame_graph_width != width || state.frame_graph_height != height ||
        surface_targets_changed(engine, state.render_targets, width, height))
        return false;
    synchronize_render_target_lifecycles(engine);
    return true;
}

/**
 * Every shadow map is released with the frame-graph textures, so what a generator or its
 * static cascade cache rendered no longer exists: the next frame renders each again.
 */
template <class State>
void invalidate_released_shadow_maps([[maybe_unused]] State& state,
                                     [[maybe_unused]] const Engine& engine) {
#if BBLITE_SHADOW_RECEIVERS
    state.shadow_refresh.invalidate_rendered_maps();
#endif
#if BBLITE_CSM_STATIC_CACHE
    for (const ShadowGeneratorRecord& generator : engine.shadow_generators) {
        if (generator.csm_cache)
            upstream::csm_static_cache_invalidate_layers(*generator.csm_cache);
    }
#endif
}

/**
 * One slot per frame task a backend keeps resources for. A post-process task keeps one entry
 * per pass it records, sized here rather than grown from the record path: a composite's chain
 * is known before a frame starts and its entries own vectors worth not moving.
 */
template <class State> void size_frame_graph_tasks(State& state, const Engine& engine) {
    if (state.geometry_tasks.size() < engine.frame_tasks.size())
        state.geometry_tasks.resize(engine.frame_tasks.size());
#if BBLITE_HAS_POST_PROCESS
    if (state.post_process_tasks.size() < engine.frame_tasks.size())
        state.post_process_tasks.resize(engine.frame_tasks.size());
    for (std::size_t index = 0; index < engine.frame_tasks.size(); ++index) {
        const FrameTaskRecord& task = engine.frame_tasks[index];
        // A screen-space task's history copy and composite are ordinary
        // passes in the same list, recorded by the same pass path.
        if (task.kind != FrameTaskKind::post_process && task.kind != FrameTaskKind::screen_space)
            continue;
        if (state.post_process_tasks[index].size() < task.post_process.passes.size())
            state.post_process_tasks[index].resize(task.post_process.passes.size());
    }
#endif
}

/**
 * The pixels a target scaled from another occupies, by the pin's own rule:
 * `max(1, floor(extent * ratio))`, evaluated against whatever the source
 * resolved to this build.
 */
inline std::uint32_t scaled_target_extent(std::uint32_t source, double ratio) {
    return static_cast<std::uint32_t>(
        std::max(1.0, std::floor(static_cast<double>(source) * ratio)));
}

/** Both extents of a target sized from another, see `scaled_target_extents`. */
struct ScaledExtents {
    std::uint32_t width = 0;
    std::uint32_t height = 0;
};

/**
 * A scaled target's extents under the rounding its record names: the
 * composite rule above, or the screen-space effects' own
 * `computeScreenSpaceScaledSize`, which generation lowers from the pin and
 * which takes one scale for both axes. A record asking for that rule in a
 * build that reached no screen-space effect names a generation defect, so
 * it fails rather than rounding the other way.
 */
ScaledExtents scaled_target_extents(const RenderTargetRecord& record, std::uint32_t source_width,
                                    std::uint32_t source_height);

template <class Format> struct RenderTargetPlan {
    std::uint32_t width, height;
    Format color_format;
};

/** Resolve source-relative sizes and inherited formats before allocating GPU resources. */
template <class Format, class Convert>
std::vector<RenderTargetPlan<Format>>
plan_render_targets(const Engine& engine, std::uint32_t width, std::uint32_t height,
                    Format surface_format, Convert&& convert) {
    const std::size_t count = engine.render_targets.size();
    std::vector<RenderTargetPlan<Format>> plans(count);
    std::vector<std::uint8_t> state(count, 0);
    const auto resolve = [&](auto& self, std::size_t index) -> void {
        if (state[index] == 2)
            return;
        if (state[index] == 1)
            throw std::runtime_error("A render target scale_source chain contains a cycle.");
        state[index] = 1;
        const auto& record = engine.render_targets[index];
        if (record.retired) {
            plans[index] = {0, 0, Format{}};
            state[index] = 2;
            return;
        }
        auto [target_width, target_height] = surface_target_extent(engine, record, width, height);
        Format format = surface_format;
        if (record.scale_source.value != invalid_handle) {
            const auto& source_record = handle_at(engine.render_targets, record.scale_source);
            if (source_record.retired)
                throw std::runtime_error("A render target cannot scale from a retired target.");
            self(self, record.scale_source.value);
            const auto& source = plans[record.scale_source.value];
            const auto scaled = scaled_target_extents(record, source.width, source.height);
            target_width = scaled.width;
            target_height = scaled.height;
            format = source.color_format;
        }
        if (record.swapchain)
            format = surface_format;
        else if (record.has_format)
            format = convert(record.format);
        plans[index] = {target_width, target_height, format};
        state[index] = 2;
    };
    for (std::size_t index = 0; index < count; ++index)
        resolve(resolve, index);
    return plans;
}

#if BBLITE_HAS_SCREEN_SPACE
/**
 * One screen-space decision in the pin's encoding order: the identity
 * clear, then the plan's dedicated passes (each with its row of the
 * decision's blocks) and the history copy when the effect ran, then the
 * composite whenever the task has one.
 */
template <class Clear, class Stage, class PostProcess>
void record_screen_space_decision(const ScreenSpaceFrameDecision& decision, std::size_t passes,
                                  bool composite, Clear&& clear, Stage&& stage,
                                  PostProcess&& post_process) {
    if (decision.clear_identity) {
        clear(false);
        clear(true);
    }
    if (decision.run_effect) {
        if (passes > decision.stage_uniforms.size()) {
            throw std::runtime_error("A screen-space plan encodes more passes than a decision "
                                     "carries blocks for.");
        }
        for (std::size_t pass = 0; pass < passes; ++pass)
            stage(pass, decision.stage_uniforms[pass].data());
        post_process(0u);
    }
    if (composite)
        post_process(1u);
}

/** The frame-graph target a plan's texture reference names on its task. */
inline RenderTargetHandle screen_space_target(const ScreenSpaceTaskOptions& task,
                                              upstream::ScreenSpaceTextureRef texture) {
    switch (texture.role) {
    case upstream::ScreenSpaceTextureRole::depth:
        return task.depth;
    case upstream::ScreenSpaceTextureRole::source_color:
        return task.source;
    case upstream::ScreenSpaceTextureRole::intermediate:
        return task.intermediates.at(texture.index);
    case upstream::ScreenSpaceTextureRole::history:
        return task.history;
    case upstream::ScreenSpaceTextureRole::stable:
        return task.stable;
    case upstream::ScreenSpaceTextureRole::none:
        break;
    }
    throw std::runtime_error("A screen-space pass binds a texture it names no target for.");
}

/**
 * What the generated screen-space frame function reads off a backend's
 * targets: the depth source's and the first intermediate's extents, and the
 * allocation identities its texture-identity tests compare (docs/fidelity.md).
 * Both backends keep those three fields on their target rows under the same
 * names, so one reader serves both.
 */
template <typename RenderTargets>
ScreenSpaceFrameInputs screen_space_frame_inputs(const RenderTargets& targets,
                                                 const ScreenSpaceTaskOptions& task) {
    const auto& depth = targets.at(task.depth.value);
    const auto& source = targets.at(task.source.value);
    const auto& intermediate = targets.at(task.intermediates.at(0).value);
    const auto& stable = targets.at(task.stable.value);
    const auto& history = targets.at(task.history.value);
    ScreenSpaceFrameInputs inputs;
    inputs.depth_width = depth.width;
    inputs.depth_height = depth.height;
    inputs.effect_width = intermediate.width;
    inputs.effect_height = intermediate.height;
    inputs.depth_allocation = depth.allocation;
    inputs.color_allocation = source.allocation;
    inputs.intermediate_allocation = intermediate.allocation;
    inputs.stable_allocation = stable.allocation;
    inputs.history_allocation = history.allocation;
    return inputs;
}
#endif

#if BBLITE_HAS_POST_PROCESS
/** One post-process pass's resolved output and source extents. */
struct PostProcessExtent {
    std::uint32_t output_width = 0;
    std::uint32_t output_height = 0;
    std::uint32_t source_width = 0;
    std::uint32_t source_height = 0;
};

/**
 * The extents both backends resolve one post-process pass against: the
 * output target's own size (the frame's, when the pass presents to the
 * swapchain), and the sampled target's when the pass names another render
 * target whose backend row exists -- otherwise the source inherits the
 * output extent. `RenderTargets` is each backend's per-target state
 * vector; only its rows' `width`/`height` are read.
 */
template <typename RenderTargets>
inline PostProcessExtent
resolve_post_process_extent(const RenderTargetRecord& output_record,
                            const RenderTargets& render_targets, const PostProcessPassOptions& pass,
                            std::uint32_t frame_width, std::uint32_t frame_height) {
    PostProcessExtent extent;
    extent.output_width =
        output_record.swapchain ? frame_width : handle_at(render_targets, pass.output_target).width;
    extent.output_height = output_record.swapchain
                               ? frame_height
                               : handle_at(render_targets, pass.output_target).height;
    extent.source_width = extent.output_width;
    extent.source_height = extent.output_height;
    if (pass.source.source == RenderTextureSource::render_target &&
        pass.source.target.value < render_targets.size()) {
        extent.source_width = handle_at(render_targets, pass.source.target).width;
        extent.source_height = handle_at(render_targets, pass.source.target).height;
    }
    return extent;
}
#endif

TextureFormatClass geometry_format_class(const GeometryTextureDescription& description);

/**
 * All four channels of a geometry attachment clear to this value: the
 * pinned NORMALIZED_VIEW_DEPTH lane clears to one (its far plane), every
 * other lane to zero.
 */
inline float geometry_clear_component(GeometryTextureType type) {
    return type == GeometryTextureType::normalized_view_depth ? 1.0f : 0.0f;
}

#if BBLITE_DEPTH_RESOLVE_TASK
/** The extent a backend allocated a target's attachments at. */
struct AllocatedExtent {
    std::uint32_t width = 0;
    std::uint32_t height = 0;
};

/**
 * `createDepthResolveTask`'s build over a backend's allocations: the pin's
 * refusals in its build's order. Every native target is allocated at its
 * descriptor's extent before a pass runs, which is where the pin's rebuild
 * of a missing or mis-sized target leaves it. A source the multisample gate
 * draws single-sampled has no multisampled depth for the module to read,
 * and the pinned pass attaches the target's whole default view with no
 * stencil operations, so a layered or stencilled target refuses too.
 */
inline void require_depth_resolve(const DepthResolveTaskOptions& options,
                                  const RenderTargetRecord& source,
                                  const RenderTargetRecord& target, AllocatedExtent source_extent,
                                  AllocatedExtent target_extent, bool source_multisampled) {
    // The pin's template literal quotes `config.name` as written.
    const std::string name = options.named ? options.name : "undefined";
    if (!source.has_depth)
        throw std::runtime_error(upstream::depth_resolve_source_without_depth(name));
    if (source.samples < 2)
        throw std::runtime_error(upstream::depth_resolve_single_sample_source(name));
    if (target_extent.width != source_extent.width || target_extent.height != source_extent.height)
        throw std::runtime_error(
            upstream::depth_resolve_size_mismatch(name, target_extent.width, target_extent.height,
                                                  source_extent.width, source_extent.height));
    if (!target.has_depth)
        throw std::runtime_error(upstream::depth_resolve_target_without_depth(name));
    if (!source_multisampled)
        throw std::runtime_error("A depth-resolve source the multisample gate draws "
                                 "single-sampled is not lowered.");
    if (target.depth_layers != 1 ||
        target.depth_format == DepthTextureFormat::depth24_plus_stencil8)
        throw std::runtime_error(
            "A depth-resolve target with stencil or more than one layer is not lowered.");
}
#endif

} // namespace bbl::pal
