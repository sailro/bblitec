/** A frame task's disposal. */

#include <bblite/runtime.hpp>

namespace bbl {

void dispose_frame_task(Engine& engine, TaskHandle handle) {
    FrameTaskRecord& task = bbl::handle_at(engine.frame_tasks, handle);
    if (task.kind == FrameTaskKind::effect) return dispose_effect_render_task(engine, handle);
    if (task.kind == FrameTaskKind::render) return dispose_render_task(engine, handle);
    if (task.disposed) return;
    task.disposed = true;
    if (task.copy.owns_target) dispose_render_target(engine, task.copy.target);
    // A pass its caller gave no target draws into its own.
    for (const PostProcessPassOptions& pass : task.post_process.passes)
        if (pass.target.value == invalid_handle) dispose_render_target(engine, pass.output_target);
    for (const RenderTargetHandle target : task.post_process.intermediates)
        dispose_render_target(engine, target);
    for (const RenderTargetHandle target : task.screen_space.intermediates)
        dispose_render_target(engine, target);
    dispose_render_target(engine, task.screen_space.stable);
    dispose_render_target(engine, task.screen_space.history);
    dispose_render_target(engine, task.msaa_resolve.output_target);
    dispose_render_target(engine, task.msaa_resolve.depth_target);
    dispose_render_target(engine, task.ssr.output_target);
    dispose_render_target(engine, task.ssr_composite.output_target);
}

} // namespace bbl
