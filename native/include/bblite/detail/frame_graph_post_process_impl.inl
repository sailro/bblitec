/** The post-process tasks. */

#include <bblite/runtime.hpp>

#include <stdexcept>
#include <utility>

namespace bbl {

void resolve_post_process_pass_output(
    Engine& engine,
    PostProcessPassOptions& pass) {
    if (
        pass.source.source == RenderTextureSource::render_target &&
        pass.source.target.value >= engine.render_targets.size()) {
        throw std::runtime_error("Post-process source is invalid.");
    }
    // prepareOutputTarget: the caller's target, or one made from the
    // source's own descriptor at a single sample.
    if (pass.target.value != invalid_handle) {
        if (pass.target.value >= engine.render_targets.size()) {
            throw std::runtime_error("Post-process target is invalid.");
        }
        pass.output_target = pass.target;
        return;
    }
    if (pass.source.source != RenderTextureSource::render_target) {
        throw std::runtime_error(
            "A post-process pass with no target needs a render-target "
            "source to size its own.");
    }
    const RenderTargetRecord& source =
        bbl::handle_at(engine.render_targets, pass.source.target);
    RenderTargetOptions internal;
    internal.samples = 1u;
    internal.has_color = true;
    internal.has_depth = false;
    internal.width = source.width;
    internal.height = source.height;
    internal.format = source.format;
    internal.has_format = source.has_format;
    pass.output_target = create_render_target(engine, internal);
}

TaskHandle create_post_process_task(
    Engine& engine,
    PostProcessTaskOptions options) {
    if (options.passes.empty()) {
        throw std::runtime_error("Post-process task records no pass.");
    }
    for (PostProcessPassOptions& pass : options.passes) {
        resolve_post_process_pass_output(engine, pass);
    }
    options.output_target = options.passes.at(options.output_pass).output_target;
    FrameTaskRecord task;
    task.kind = FrameTaskKind::post_process;
    task.post_process = std::move(options);
    return append_frame_task(engine, std::move(task));
}

void update_post_process_uniforms(Engine& engine, TaskHandle handle) {
    if (handle.value >= engine.frame_tasks.size()) {
        throw std::runtime_error("Invalid frame task handle.");
    }
    FrameTaskRecord& task = bbl::handle_at(engine.frame_tasks, handle);
    if (task.kind != FrameTaskKind::post_process) {
        throw std::runtime_error(
            "updateUniforms names a task that is not a post-process pass.");
    }
    // The pin's composite forwards to every sub-pass, and a plain effect is
    // the same call over a list of one.
    for (PostProcessPassOptions& pass : task.post_process.passes) {
        pass.uniforms_dirty = true;
    }
}

} // namespace bbl
