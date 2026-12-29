#pragma once

/** A light cookie's texture. */

#include <bblite/runtime.hpp>

#include <variant>

namespace bbl::upstream {

/** Whether a stored texture is one of the 2D colour kinds a cookie may sample. */
inline bool light_cookie_color_texture(const StoredTexture& texture) {
    if (const auto* render = std::get_if<RenderTexture>(&texture))
        return render->source != nullptr &&
               render->source->reference.source == RenderTextureSource::render_target;
    return std::holds_alternative<FileTexture>(texture) ||
           std::holds_alternative<PixelsTexture>(texture) ||
           std::holds_alternative<SolidTexture>(texture);
}

} // namespace bbl::upstream
