#pragma once
// Included within namespace bbl by runtime.hpp, after the effect records.

#include <bblite/features/shadows_csm.hpp>

/**
 * `setEffectTexture`'s slot, emptied of the source it held, for a source its
 * binding layout admits: a depth layout takes a depth source, and the view
 * dimension is `"3d"` exactly for a Texture3D and `"2d-array"` exactly for a
 * CSM receiver texture.
 */
inline EffectTextureSlot& rebind_effect_slot(EffectTextureSlot& slot, bool depth,
                                             EffectViewDimension dimension) {
    if (slot.depth_texture != depth)
        throw std::runtime_error("Effect texture sample type does not match its binding layout.");
    if (slot.view_dimension != dimension)
        throw std::runtime_error(
            "Effect texture view dimension does not match its binding layout.");
    slot.texture = {};
    slot.pixels_texture.reset();
    slot.render_texture.reset();
    slot.csm_texture.reset();
    slot.set = true;
    return slot;
}

inline void set_effect_texture(Engine& engine, EffectWrapperHandle effect,
                               const EffectBindingKey& key, SolidTexture texture) {
    rebind_effect_slot(find_effect_texture_slot(engine, effect, key), false,
                       EffectViewDimension::texture_2d)
        .texture = texture;
}

inline void set_effect_texture(Engine& engine, EffectWrapperHandle effect,
                               const EffectBindingKey& key, PixelsTexture texture) {
    rebind_effect_slot(find_effect_texture_slot(engine, effect, key), false,
                       texture.depth ? EffectViewDimension::texture_3d
                                     : EffectViewDimension::texture_2d)
        .pixels_texture = std::move(texture);
}

inline void set_effect_texture(Engine& engine, EffectWrapperHandle effect,
                               const EffectBindingKey& key, RenderTextureRef texture) {
    if (texture.source != RenderTextureSource::render_target)
        throw std::runtime_error("setEffectTexture requires a render-target texture.");
    rebind_effect_slot(find_effect_texture_slot(engine, effect, key), texture.depth_only,
                       EffectViewDimension::texture_2d)
        .render_texture = texture;
}

#if BBLITE_SHADOWS_CSM
/** `setEffectTexture` with a CSM receiver texture, whose native value is its generator. */
inline void set_effect_csm_texture(Engine& engine, EffectWrapperHandle effect,
                                   const EffectBindingKey& key, ShadowGeneratorHandle generator) {
    require_csm_receiver_generator(engine, generator);
    rebind_effect_slot(find_effect_texture_slot(engine, effect, key), true,
                       EffectViewDimension::texture_2d_array)
        .csm_texture = generator;
}
#endif

/** A texture that passed through plain data, by the source its facade keeps. */
inline void set_effect_texture(Engine& engine, EffectWrapperHandle effect,
                               const EffectBindingKey& key, const StoredTexture& texture) {
    if (const auto* target = stored_render_texture(texture))
        return set_effect_texture(engine, effect, key, *target);
    if (const auto* solid = stored_solid_texture(texture))
        return set_effect_texture(engine, effect, key, *solid);
#if BBLITE_SHADOWS_CSM
    if (const auto* csm = stored_csm_receiver_texture(texture))
        return set_effect_csm_texture(engine, effect, key, *csm);
#endif
    const auto* pixels = std::get_if<PixelsTexture>(&texture);
    if (!pixels)
        throw std::runtime_error("Effect file-texture bindings are not represented.");
    set_effect_texture(engine, effect, key, *pixels);
}
