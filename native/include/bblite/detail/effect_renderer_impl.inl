/** An effect's wrapper, renderer and task. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/effect_variants.hpp>

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl {

// createEffectWrapper: a pure-state handle. createBindingSlots allocates one
// slot per declared binding, which generation already resolved into the
// variant table, so creating the record is filling the texture slots the
// descriptor named.
EffectWrapperHandle create_effect_wrapper(
    Engine& engine,
    std::uint32_t variant) {
    const upstream::EffectVariantEntry& entry =
        upstream::effect_variants.at(variant);
    EffectWrapperRecord wrapper;
    wrapper.variant = variant;
    for (std::size_t index = 0; index < entry.binding_count; ++index) {
        const upstream::EffectVariantBinding& binding =
            upstream::effect_variant_bindings.at(entry.first_binding + index);
        if (binding.kind != upstream::EffectBindingKind::texture) continue;
        EffectTextureSlot slot;
        slot.name = std::string(binding.name);
        slot.binding = binding.binding;
        slot.depth_texture = binding.depth_texture;
        slot.view_dimension = binding.view_dimension;
        wrapper.textures.push_back(std::move(slot));
    }
    engine.effect_wrappers.push_back(std::move(wrapper));
    return EffectWrapperHandle{
        static_cast<std::uint32_t>(engine.effect_wrappers.size() - 1)};
}

EffectRendererHandle create_effect_renderer(
    Engine& engine,
    EffectWrapperHandle effect,
    EffectRendererOptions options) {
    EffectRendererRecord renderer;
    renderer.effect = effect;
    renderer.clear = options.clear;
    renderer.clear_color = options.clear_color;
    engine.effect_renderers.push_back(renderer);
    return EffectRendererHandle{
        static_cast<std::uint32_t>(engine.effect_renderers.size() - 1)};
}

TaskHandle create_effect_render_task(
    Engine& engine,
    EffectTaskOptions options) {
    if (options.target.value >= engine.render_targets.size()) {
        throw std::runtime_error("Effect render task target is invalid.");
    }
    FrameTaskRecord task;
    task.kind = FrameTaskKind::effect;
    task.effect = std::move(options);
    return append_frame_task(engine, std::move(task));
}

} // namespace bbl
