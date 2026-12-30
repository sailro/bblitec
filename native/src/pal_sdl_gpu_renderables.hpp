// The backgrounds, billboards, depth-hosted sprite layers, text and clouds of
// a scene pass on SDL_GPU: a scene's own pass and every render task mirroring
// its scene update and draw them through the same two entry points.
#pragma once

#include <bblite/features/has_billboards.hpp>
#include <bblite/features/has_splats.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/has_text_renderable.hpp>

#include "pal_scene_renderables.hpp"
#include "pal_sdl_gpu_scene.hpp"

#include <algorithm>
#include <cstring>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <vector>

namespace bbl::pal {

using SdlRenderablePass = RenderablePass<SdlPassTarget>;
using SdlMirroredRenderables = MirroredRenderables<SdlPassTarget>;

/** The target of a scene's own pass: the frame's attachments. */
inline SdlPassTarget frame_pass_target(const GpuState& state) {
    return {state.frame_color_format, state.depth_format, state.sample_count};
}

/**
 * The attachments a colour task draws into: its own target's, over the depth
 * its configuration names. A geometry task's depth is in the frame's format.
 */
inline ShaderTaskTarget task_shader_target(const GpuState& state, const FrameTaskRecord& task,
                                           const GpuRenderTarget& target,
                                           const RenderTargetRecord& record) {
    SDL_GPUTextureFormat depth = state.depth_format;
    if (task.render.depth.source != RenderTextureSource::geometry_depth) {
        const GpuRenderTarget& pass_depth =
            handle_at(state.render_targets, render_task_depth_target(task.render));
        depth = pass_depth.depth ? pass_depth.depth_format : SDL_GPU_TEXTUREFORMAT_INVALID;
    }
    return {target.color_format, depth, target_sample_count(state, record), record.depth_compare};
}

inline SdlPassTarget task_pass_target(const ShaderTaskTarget& target) {
    return {target.color, target.depth, target.samples,
            target.depth_compare.value_or(upstream::pinned_depth_compare)};
}

/** The target a mirroring task's renderables bind to. */
inline SdlPassTarget task_pass_target(const GpuState& state, const Engine& engine,
                                      const FrameTaskRecord& task) {
    const TargetUser user = task_target_user(task);
    return task_pass_target(task_shader_target(
        state, task, resolve_gpu_target(engine, state.render_targets, task.render.target, user),
        resolve_render_target(engine, task.render.target, user)));
}

#if BBLITE_HAS_TEXT_RENDERABLE
inline TextTargetSignature text_target_signature(const SdlPassTarget& target) {
    TextTargetSignature signature;
    signature.color_format = sdl_webgpu_format_name(target.color);
    if (target.depth != SDL_GPU_TEXTUREFORMAT_INVALID)
        signature.depth_format = sdl_webgpu_format_name(target.depth);
    signature.depth_compare = std::string(depth_compare_name(target.depth_compare));
    signature.sample_count = static_cast<double>(gpu_sample_count_value(target.samples));
    return signature;
}
#endif

#if BBLITE_HAS_BILLBOARDS
/** A scene's billboard systems, following the ones it draws. */
inline std::vector<BillboardPass>& scene_billboards(GpuState& state, const Engine& engine,
                                                    const Scene& scene) {
    return state.billboards.scene(scene).follow(scene, [&](std::vector<BillboardPass>& passes) {
        sync_billboard_passes(state.device, engine, scene, passes);
    });
}
#endif

/**
 * render-task-base.ts `prepareRenderTaskPass` over a scene's renderables: binds
 * them for `pass`'s target, then runs their updates. What an update writes
 * belongs to the renderable, so the last pass to update it leaves its buffers
 * for every pass of the frame.
 */
inline void
update_pass_renderables(GpuState& state, Engine& engine, const SdlRenderablePass& pass,
                        const RenderableUpdate& update,
                        [[maybe_unused]] const std::vector<SDL_GPUTexture*>& sprite_render_textures,
                        GpuBufferUploadBatch& uploads) {
#if BBLITE_HAS_SPRITE_RENDERER
    SceneSprites& sprites =
        state.scene_sprites.scene(pass.scene).follow(pass.scene, [&](SceneSprites& records) {
            sync_scene_sprite_pass(state.device, engine, pass.scene, records.pass, records.has_pass,
                                   sprite_render_textures);
        });
    if (sprites.has_pass)
        upload_scene_sprite_pass(state.device, engine, sprites.pass, pass.target,
                                 static_cast<std::uint32_t>(update.width),
                                 static_cast<std::uint32_t>(update.height), update.delta_ms,
                                 uploads);
#endif
#if BBLITE_HAS_TEXT_RENDERABLE
    if (!pass.scene.state->text_renderables.empty())
        update_text_pass(state.text->passes.pass(pass.scene, pass.task), pass.scene,
                         bbl::text_surface(engine), text_target_signature(pass.target), update);
#endif
#if BBLITE_HAS_BILLBOARDS
    for (BillboardPass& billboard : scene_billboards(state, engine, pass.scene)) {
        bind_billboard_pass(state.device, engine, billboard, pass.target,
                            state.billboard_pipeline_cache);
        upload_billboard_pass(state.device, engine, billboard, update.camera.camera,
                              update.camera.matrices.view, update.delta_ms, uploads);
    }
#endif
    (void)state;
    (void)engine;
    (void)pass;
    (void)update;
    (void)uploads;
}

/** The scene block a queued pass binds, from the uniforms its task retains. */
inline upstream::SceneUniforms retained_scene_block(const PersistentSceneUniforms& uniforms) {
    upstream::SceneUniforms block{};
    if (uniforms.drawn.size() * sizeof(float) != sizeof(block))
        throw std::runtime_error("Temporal scene uniforms do not match their pinned block layout.");
    std::memcpy(&block, uniforms.drawn.data(), sizeof(block));
    return block;
}

/**
 * One pass's draws of the renderables bound for it, by the bucket each takes:
 * the skyboxes first, the depth-writing ones after the opaque meshes,
 * transparent billboards in the transparent bucket's order, then text,
 * depth-tested sprite layers, clouds and the ground.
 */
class SdlRenderableDraws {
public:
    SdlRenderableDraws(GpuState& state, Engine& engine, const SdlRenderablePass& pass)
        : state_(state), engine_(engine), target_(pass.target) {
#if BBLITE_PINNED_BACKGROUNDS
        backgrounds_ = &state.environments.of(pass.scene).backgrounds;
#endif
#if BBLITE_HAS_SPLATS
        splats_ = state.splats.scene(pass.scene).bound();
#endif
#if BBLITE_HAS_BILLBOARDS
        billboards_ = &state.billboards.scene(pass.scene).records;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        if (const SceneSprites& sprites = state.scene_sprites.scene(pass.scene).records;
            sprites.has_pass)
            sprites_ = &sprites.pass;
#endif
#if BBLITE_HAS_TEXT_RENDERABLE
        text_ = state.text.get();
        text_pass_ = &state.text->passes.pass(pass.scene, pass.task);
#endif
    }

#if BBLITE_HAS_BILLBOARDS
    /** The block the pass's billboards bind at group 0 (`write_billboard_scene_block`). */
    void scene_block(const upstream::SceneUniforms& block) { scene_block_ = block; }

    [[nodiscard]] const std::vector<BillboardPass>& billboards() const { return *billboards_; }

    void billboard(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* pass,
                   std::size_t index) const {
        record_billboard_pass(command, pass, engine_, (*billboards_)[index], target_, scene_block_);
    }
#endif

#if BBLITE_PINNED_BACKGROUNDS
    [[nodiscard]] bool has_backgrounds() const { return !backgrounds_->empty(); }

    /** The pass's scene block (`write_pass_scene_block`), which each background binds. */
    void background_block(const upstream::SceneUniforms& block) { background_block_ = block; }
#endif

    /** The skyboxes, which open the pass. Each entry point says whether it drew. */
    bool skybox(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* pass) const {
        return backgrounds(command, pass, /*ground=*/false);
    }

    /** The depth-writing sprite layers and billboards, which every later draw tests against. */
    bool opaque([[maybe_unused]] SDL_GPUCommandBuffer* command,
                [[maybe_unused]] SDL_GPURenderPass* pass) const {
        bool drawn = false;
#if BBLITE_HAS_SPRITE_RENDERER
        if (sprites_) {
            record_scene_sprite_pass(command, pass, engine_, *sprites_, target_,
                                     Sprite2DDepthMode::test_write);
            drawn = true;
        }
#endif
#if BBLITE_HAS_BILLBOARDS
        for (std::size_t index = 0; index < billboards_->size(); ++index)
            if (handle_at(engine_.billboard_systems, (*billboards_)[index].system).depth_mode ==
                BillboardDepthMode::cutout) {
                billboard(command, pass, index);
                drawn = true;
            }
#endif
        return drawn;
    }

    /** What draws over the transparent bucket. */
    bool closing([[maybe_unused]] SDL_GPUCommandBuffer* command,
                 [[maybe_unused]] SDL_GPURenderPass* pass) const {
        bool drawn = false;
#if BBLITE_HAS_TEXT_RENDERABLE
        if (!text_pass_->bindings.empty()) {
            text_pass_->draw(text_->borrow_pass(command, pass), bbl::text_surface(engine_));
            drawn = true;
        }
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        if (sprites_) {
            record_scene_sprite_pass(command, pass, engine_, *sprites_, target_,
                                     Sprite2DDepthMode::test);
            drawn = true;
        }
#endif
#if BBLITE_HAS_SPLATS
        // A cloud is transparent, but carries no single depth to sort by: it
        // sorts its own splats, and draws after the bucket.
        if (!splats_.empty()) {
            record_splat_passes(state_.device, command, pass, state_.splat_pipelines, target_,
                                splats_);
            drawn = true;
        }
#endif
        return drawn;
    }

    /** The ground, which closes the pass. */
    bool ground(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* pass) const {
        return backgrounds(command, pass, /*ground=*/true);
    }

private:
    bool backgrounds([[maybe_unused]] SDL_GPUCommandBuffer* command,
                     [[maybe_unused]] SDL_GPURenderPass* pass, [[maybe_unused]] bool ground) const {
#if BBLITE_PINNED_BACKGROUNDS
        return draw_backgrounds(*backgrounds_, ground, [&](GpuBackgroundArm& arm) {
            draw_background_arm(state_.device, command, pass, arm, target_, background_block_);
        });
#else
        return false;
#endif
    }

    [[maybe_unused]] GpuState& state_;
    [[maybe_unused]] Engine& engine_;
    [[maybe_unused]] SdlPassTarget target_;
#if BBLITE_PINNED_BACKGROUNDS
    SceneBackgrounds<GpuBackgroundArm>* backgrounds_ = nullptr;
    upstream::SceneUniforms background_block_{};
#endif
#if BBLITE_HAS_SPLATS
    std::span<const SplatPass> splats_;
#endif
#if BBLITE_HAS_BILLBOARDS
    const std::vector<BillboardPass>* billboards_ = nullptr;
    upstream::SceneUniforms scene_block_{};
#endif
#if BBLITE_HAS_SPRITE_RENDERER
    const SceneSpritePass* sprites_ = nullptr;
#endif
#if BBLITE_HAS_TEXT_RENDERABLE
    SdlTextRenderer* text_ = nullptr;
    const TextScenePass* text_pass_ = nullptr;
#endif
};

} // namespace bbl::pal
