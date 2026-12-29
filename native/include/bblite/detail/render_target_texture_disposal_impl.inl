/** A render-target texture's disposal. */

#include <bblite/runtime.hpp>

namespace bbl {

// src/texture/rtt.ts#disposeRenderTargetTexture
void dispose_render_target_texture(Engine& engine, RenderTargetTexture result) {
    dispose_render_target(engine, result.rt);
}

} // namespace bbl
