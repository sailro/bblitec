// Shared backend-agnostic orchestration for standalone 2D sprite/canvas/text
// drivers (`pal_dawn_sprite.cpp`, `pal_sdl_gpu_sprite.cpp`): host validation,
// sprite render-texture lifecycle sync, renderer-pass sync, per-frame pass
// synchronization, and target-run batching.
#pragma once

#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/has_ui.hpp>

#include <bblite/runtime.hpp>

#include <cstddef>
#include <stdexcept>

#include "pal_gpu_sprites.hpp"

namespace bbl::pal {

/**
 * Validate that a standalone 2D host has a sprite renderer, text renderer, or
 * primary Canvas2D surface, returning whether it runs in canvas-only mode.
 */
inline bool validate_standalone_sprite_host(const Engine& engine) {
    const bool canvas_only = !bbl::has_sprite_renderers(engine) && !bbl::has_text_renderers(engine);
    if (canvas_only
#if BBLITE_HAS_UI
        && engine.primary_canvas.value >= engine.ui_elements.size()
#endif
    ) {
        throw std::runtime_error(
            "The 2D frame host requires a sprite renderer or primary Canvas2D surface.");
    }
    return canvas_only;
}

#if BBLITE_HAS_SPRITE_RENDERER
/**
 * Synchronize backend GPU textures with `engine.sprite_render_textures`,
 * enforcing the one-walk disposed-in-use refusal before releasing any target.
 */
template <class Resize, class HasTexture, class ReleaseTexture, class CreateTexture>
inline void sync_standalone_sprite_render_textures(const Engine& engine, Resize&& resize,
                                                   HasTexture&& has_texture,
                                                   ReleaseTexture&& release_texture,
                                                   CreateTexture&& create_texture) {
    resize(engine.sprite_render_textures.size());
    // The one refusal walk covers every disposed record, so it runs once per
    // sync -- at the first disposed record, before any release -- rather than
    // once per record per frame.
    bool disposed_refused = false;
    for (std::size_t index = 0; index < engine.sprite_render_textures.size(); ++index) {
        const SpriteRenderTextureRecord& record = engine.sprite_render_textures[index];
        if (record.disposed) {
            if (!disposed_refused) {
                refuse_disposed_sprite_render_texture_in_use(engine);
                disposed_refused = true;
            }
            release_texture(index);
            continue;
        }
        if (has_texture(index)) {
            continue;
        }
        create_texture(index, record);
    }
}

/** Rebuild standalone sprite passes whenever the registered renderer list changes. */
template <class Passes, class ReleasePass, class CreatePass>
inline void sync_standalone_sprite_renderer_passes(const Engine& engine, Passes& passes,
                                                   ReleasePass&& release_pass,
                                                   CreatePass&& create_pass) {
    if (sprite_passes_match_registered(engine, passes)) {
        return;
    }
    for (auto& pass : passes) {
        release_pass(pass);
    }
    passes.clear();
    for (const SpriteRendererHandle& handle : engine.sprite_renderer_contexts()) {
        passes.push_back(create_pass(handle));
    }
}

/** Run each standalone sprite pass's update hooks followed by backend layer sync & upload. */
template <class Passes, class SyncAndUpload>
inline void synchronize_standalone_sprite_passes(Engine& engine, Passes& passes, double delta_ms,
                                                 SyncAndUpload&& sync_and_upload) {
    for (auto& pass : passes) {
        // `spriteRendererUpdate` runs the renderer's own hooks first, so one
        // that moves a sprite or a layer is seen by this frame's mirror
        // rebuild and upload rather than the next one's.
        begin_sprite_renderer_update(engine, pass.renderer, delta_ms);
        sync_and_upload(pass);
    }
}

/** Group consecutive sprite passes that target the same output into one render pass. */
template <class Passes, class RecordRun>
inline void for_each_standalone_sprite_target_run(const Engine& engine, const Passes& passes,
                                                  RecordRun&& record_run) {
    for (std::size_t first_index = 0; first_index < passes.size();) {
        const SpriteRendererRecord& first_renderer =
            engine.sprite_renderers[passes[first_index].renderer.value];
        const std::size_t end_index = sprite_pass_target_run_end(engine, passes, first_index);
        const Color4 clear_value = sprite_renderer_clear_value(first_renderer);
        record_run(first_renderer, clear_value, first_index, end_index);
        first_index = end_index;
    }
}
#endif

} // namespace bbl::pal
