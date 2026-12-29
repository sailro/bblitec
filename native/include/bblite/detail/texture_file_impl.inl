/** The file and solid textures. */

#include <bblite/pal_texture_texels.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <utility>
#include <vector>

namespace bbl {

// src/texture/texture-2d.ts loadTexture2D: the encoded image bytes load at
// startup (the compiler materialized the asset), and the sampler mirrors the
// pinned defaults (linear filters, repeat addressing, invertY true, srgb
// false; mip sampling clamps to the base level when mipMaps is false).
FileTexture load_file_texture(
    Engine& engine,
    const TextureImageSource& source,
    TextureSamplerState sampler,
    bool invert_y,
    bool srgb,
    bool premultiply_alpha) {
    const auto key = file_texture_cache_key(source.name, sampler, invert_y, srgb, premultiply_alpha);
    if (const auto found = engine.file_texture_cache.find(key); found != engine.file_texture_cache.end()) {
        return found->second;
    }
    std::vector<std::uint8_t> bytes = pal::texture_image_bytes(source);
    return pal::cache_file_texture(engine, key, pal::decode_file_texture(
        file_texture_record(engine, sampler, invert_y, srgb, premultiply_alpha), std::move(bytes)));
}

SolidTexture create_solid_texture(
    Engine& engine,
    float r,
    float g,
    float b,
    float a) {
    // The pin's own rounding, performed once. The texel is what reaches the
    // GPU; the float view is that same byte over 255, because a slot that
    // bakes the texture into a fallback and a slot that uploads it must not
    // disagree about the value.
    const auto quantize = [](float value) {
        return static_cast<std::uint8_t>(
            std::lround(std::clamp(value, 0.0f, 1.0f) * 255.0f));
    };
    SolidTexture texture;
    texture.identity = engine.next_file_texture_identity++;
    texture.texel = {quantize(r), quantize(g), quantize(b), quantize(a)};
    texture.color = Color4{
        static_cast<float>(texture.texel[0]) / 255.0f,
        static_cast<float>(texture.texel[1]) / 255.0f,
        static_cast<float>(texture.texel[2]) / 255.0f,
        static_cast<float>(texture.texel[3]) / 255.0f,
    };
    return texture;
}

} // namespace bbl
