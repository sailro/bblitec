/** The 2D sprite layers and their renderer. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <utility>
#include <vector>

namespace bbl {

// setSprite2DShaderParams: the fx UBO the pipeline binds reads these four
// floats each frame. A layer without a custom shader has no fx block to
// read them, which is the pin's own "no visual effect unless" -- so the
// write stands on its own and the renderer decides whether it is bound.
void set_sprite_2d_shader_params(
    Engine& engine,
    Sprite2DLayerHandle layer_handle,
    Vec4 params) {
    bbl::handle_at(engine.sprite_layers, layer_handle).shader_params = params;
}

SpriteRenderTextureHandle create_sprite_render_texture(
    Engine& engine,
    double width,
    double height) {
    SpriteRenderTextureRecord texture;
    texture.width = js::to_uint32(width);
    texture.height = js::to_uint32(height);
    engine.sprite_render_textures.push_back(texture);
    return SpriteRenderTextureHandle{
        static_cast<std::uint32_t>(
            engine.sprite_render_textures.size() - 1u)};
}

void dispose_sprite_render_texture(
    Engine& engine,
    SpriteRenderTextureHandle texture) {
    bbl::handle_at(engine.sprite_render_textures, texture).disposed = true;
}

void set_sprite_renderer_target(
    Engine& engine,
    SpriteRendererHandle renderer,
    SpriteRenderTextureHandle target,
    bool has_target) {
    SpriteRendererRecord& record =
        bbl::handle_at(engine.sprite_renderers, renderer);
    record.has_target = has_target;
    record.target = target;
}

// render/alpha-to-coverage.ts: immutable pipeline state, read when the
// scene-hosted pipeline is created.
void set_sprite_2d_alpha_to_coverage(
    Engine& engine,
    Sprite2DLayerHandle layer_handle,
    bool enabled) {
    Sprite2DLayerRecord& layer =
        bbl::handle_at(engine.sprite_layers, layer_handle);
    if (layer.alpha_to_coverage == enabled) return;
    layer.alpha_to_coverage = enabled;
    layer.pipeline_version += 1u;
}

// sprite-renderer.ts#removeSpriteRendererLayer: reports whether the layer
// was a member. Upstream also drops that layer's GPU state here; each
// backend does the same by rebuilding its pass off `layers_version`.
bool remove_sprite_renderer_layer(
    Engine& engine,
    SpriteRendererHandle renderer,
    Sprite2DLayerHandle layer) {
    SpriteRendererRecord& record =
        bbl::handle_at(engine.sprite_renderers, renderer);
    std::vector<Sprite2DLayerHandle>& layers = record.layers;
    const auto found = std::find_if(
        layers.begin(),
        layers.end(),
        [&](const Sprite2DLayerHandle& candidate) {
            return candidate.value == layer.value;
        });
    if (found == layers.end()) return false;
    layers.erase(found);
    record.layers_version += 1u;
    return true;
}

// sprite-renderer.ts#unregisterSpriteRenderer: drop the renderer from the
// engine's rendering contexts, which is what stops the frame loop walking
// it. Its own entry point in the pin, so its own function here.
void unregister_sprite_renderer(
    Engine& engine,
    SpriteRendererHandle renderer) {
    const auto index = engine.rendering_contexts.index_of(renderer);
    if (index != -1.0) engine.rendering_contexts.erase_at(static_cast<std::size_t>(index));
}

// sprite-renderer.ts#disposeSpriteRenderer: idempotent, and the observable
// half is the unregistration -- a disposed renderer stops being walked by
// the frame loop. The pin's remaining work is releasing GPU objects, which
// each backend does when it sees the emptied layer list.
void dispose_sprite_renderer(
    Engine& engine,
    SpriteRendererHandle renderer) {
    SpriteRendererRecord& record =
        bbl::handle_at(engine.sprite_renderers, renderer);
    if (record.disposed) return;
    unregister_sprite_renderer(engine, renderer);
    record.disposed = true;
    record.clear_value_reader = {};
    record.layers.clear();
    record.layers_version += 1u;
}

// sprite-renderer.ts: `_beforeUpdate` is an ordinary array a caller
// pushes onto, and `spriteRendererUpdate` runs it with the frame's delta
// before it reads the renderer's layers. Both pure-2D node-particle
// bridges push their per-frame step here too.
void sprite_renderer_before_update(
    Engine& engine,
    SpriteRendererHandle renderer,
    std::function<void(double)> callback) {
    bbl::handle_at(engine.sprite_renderers, renderer).before_update.push_back(
        std::move(callback));
}

} // namespace bbl
