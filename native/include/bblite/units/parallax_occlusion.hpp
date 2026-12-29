#pragma once

/** The height texture's format. */

#include <bblite/runtime.hpp>

#include <stdexcept>
#include <string>

namespace bbl::upstream {

// The height texture's `texture.format`: `loadTexture2D` and
// `createTexture2DFromPixels` upload RGBA8, sRGB-encoded where asked.
inline std::string parallax_texture_format(const TextureData& texture) {
    if (texture.render_source || texture.gpu_source || texture.float_texels ||
        !texture.compressed.mips.empty())
        throw std::runtime_error("Parallax occlusion reads its height texture's format, which "
                                 "this port records for an uploaded RGBA8 image alone.");
    return texture.srgb ? "rgba8unorm-srgb" : "rgba8unorm";
}

} // namespace bbl::upstream
