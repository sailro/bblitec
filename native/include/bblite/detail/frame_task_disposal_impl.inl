/** The targets a frame task's disposal releases. */

#include <bblite/runtime.hpp>

namespace bbl {

void dispose_frame_task_targets(Engine& engine, FrameTaskRecord& task) {
    if (task.disposed) return;
    task.disposed = true;
    if (task.copy.owns_target) dispose_render_target(engine, task.copy.target);
    // A pass its caller gave no target draws into its own.
    for (const PostProcessPassOptions& pass : task.post_process.passes)
        if (pass.target.value == invalid_handle) dispose_owned_render_target(engine, pass.output_target);
    // The later ones are sized from the earlier.
    for (const auto* targets : {&task.post_process.intermediates, &task.screen_space.intermediates})
        for (auto target = targets->rbegin(); target != targets->rend(); ++target)
            dispose_owned_render_target(engine, *target);
    for (const RenderTargetHandle target :
         {task.screen_space.stable, task.screen_space.history, task.msaa_resolve.output_target,
          task.msaa_resolve.depth_target, task.ssr.output_target, task.ssr_composite.output_target})
        dispose_owned_render_target(engine, target);
}

} // namespace bbl
