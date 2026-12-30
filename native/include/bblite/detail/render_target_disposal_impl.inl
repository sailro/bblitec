/** A render target's disposal. */

#include <bblite/runtime.hpp>

namespace bbl {

// src/engine/render-target.ts#disposeRenderTarget
void dispose_render_target(Engine& engine, RenderTargetHandle handle) {
    // `!rt || (rt._eager && !rt._disposeAttachments)`: no target, or the
    // swapchain's, which only native targets are eager without the hook.
    const RenderTargetRecord* target = handle_find(engine.render_targets, handle);
    if (!target) return;
    if (target->lifecycle)
        dispose_render_target_texture(engine, RenderTargetTexture{handle, {}, {}});
    else
        release_render_target_record(engine, handle);
}

} // namespace bbl
