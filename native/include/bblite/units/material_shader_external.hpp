#pragma once

/** The external-texture resolvers. */

namespace bbl::material_shader_external_detail {

// The pin installs its external-texture resolvers, once per realm, on the
// first binding API call; setShaderExternalTexture is the reached one.
inline bool external_texture_resolvers_installed = false;

} // namespace bbl::material_shader_external_detail
