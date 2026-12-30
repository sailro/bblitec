// What each kind of frame task reads and writes, from its record alone.
#pragma once
#include <bblite/runtime.hpp>

namespace bbl::pal {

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
        if (task.transmission && task.transmission->grab_depth.value_or(false) &&
            transmission_uses_geometry_depth(task))
            sampled(task.render.depth);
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
    case FrameTaskKind::msaa_resolve:
        sampled(task.msaa_resolve.source_texture);
        visit(task.msaa_resolve.output_target);
        visit(task.msaa_resolve.depth_target);
        return;
    case FrameTaskKind::depth_pyramid:
    case FrameTaskKind::ssao:
    case FrameTaskKind::volumetric_fog_dust:
    case FrameTaskKind::linear_after_opaque:
    case FrameTaskKind::linear_transparent:
    case FrameTaskKind::linear_image_processing:
    case FrameTaskKind::compute:
        return;
    }
}

} // namespace bbl::pal
