// The backgrounds, billboards, depth-hosted sprite layers, text and clouds of
// a scene pass on Dawn: a scene's own pass and every render task mirroring its
// scene update and draw them through the same two entry points.
#pragma once

#include <bblite/features/has_billboards.hpp>
#include <bblite/features/has_splats.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/has_text_renderable.hpp>

#include "pal_dawn_scene.hpp"
#include "pal_scene_renderables.hpp"

#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <vector>

namespace bbl::pal {

using DawnRenderablePass = RenderablePass<DawnPassTarget>;
using DawnMirroredRenderables = MirroredRenderables<DawnPassTarget>;

/** The target of a scene's own pass: the frame's attachments. */
inline DawnPassTarget frame_pass_target(const DawnState& state) {
    return {state.frame_color_format, WGPUTextureFormat_Depth24PlusStencil8, state.sample_count};
}

/**
 * The attachments a colour task draws into: its own target's, over the depth
 * its configuration names, which can be a geometry task's.
 */
inline DawnPassTarget task_pass_target(const DawnState& state, const Engine& engine,
                                       const FrameTaskRecord& task) {
    const TargetUser user = task_target_user(task);
    const RenderTargetRecord& record = resolve_render_target(engine, task.render.target, user);
    WGPUTextureFormat depth = WGPUTextureFormat_Undefined;
    if (task.render.depth.source == RenderTextureSource::geometry_depth) {
        depth = handle_at(state.geometry_tasks, task.render.depth.task).depth_format;
    } else if (const DawnRenderTarget& pass_depth =
                   handle_at(state.render_targets, render_task_depth_target(task.render));
               pass_depth.depth) {
        depth = pass_depth.depth_format;
    }
    return {resolve_gpu_target(engine, state.render_targets, task.render.target, user).color_format,
            depth, target_sample_count(state, record),
            record.depth_compare.value_or(upstream::pinned_depth_compare)};
}

#if BBLITE_HAS_TEXT_RENDERABLE
inline TextTargetSignature text_target_signature(const DawnPassTarget& target) {
    TextTargetSignature signature;
    signature.color_format = dawn_webgpu_format_name(target.color);
    if (target.depth != WGPUTextureFormat_Undefined)
        signature.depth_format = dawn_webgpu_format_name(target.depth);
    signature.depth_compare = std::string(depth_compare_name(target.depth_compare));
    signature.sample_count = static_cast<double>(target.samples);
    return signature;
}
#endif

#if BBLITE_HAS_BILLBOARDS
/** The key a pass's billboard scene block is kept under: its task, or the scene's own pass. */
inline std::uint32_t billboard_pass_key(const std::optional<TaskHandle>& task) {
    return task ? task->value : billboard_scene_pass;
}

/**
 * The one billboard build path, run by setup and by any frame whose scene has
 * built since (its `renderable_version`): a pass for every system the scene
 * draws, in its order (the rule `follow_billboard_renderables` states for
 * SDL_GPU, whose builds run in place). The realm snapshots what each build
 * reads -- the members and their version, the pass sources, their atlases'
 * shared texels and the pipelines of the targets setup knows -- so the builds
 * read no realm record when they run as a native job beside the realm
 * (`native`). The atlas reports the chain it allocated, and this state fills it.
 */
inline Iteration<bool> sync_dawn_billboard_passes(DawnState& state, const Engine& engine,
                                                  const Scene& scene,
                                                  std::vector<DawnPassTarget> targets,
                                                  bool native) {
    struct Build {
        BillboardPassSource source;
        SharedTexels texels;
        std::vector<std::pair<DawnPassTarget, BillboardPipelineSource>> pipelines;
    };
    auto& scene_records = state.billboards.scene(scene);
    const std::uint64_t version = scene.state->renderable_version;
    const std::vector<BillboardSystemHandle> members = scene.state->billboard_renderables;
    const std::vector<std::size_t> matches = billboard_pass_matches(scene_records.records, members);
    std::vector<Build> builds;
    for (const BillboardSystemHandle handle :
         billboard_members_without_pass(matches, scene_records.records.size(), members)) {
        Build& build = builds.emplace_back();
        build.source = billboard_pass_source(engine, handle);
        build.texels = handle_at(engine.sprite_atlases, build.source.atlas).rgba;
        const BillboardSystemRecord& system = handle_at(engine.billboard_systems, handle);
        for (const DawnPassTarget& target : targets)
            build.pipelines.emplace_back(
                target, billboard_pipeline_source(system, target.samples, target.depth_compare));
    }
    std::vector<DawnBillboardPass> built;
    built.reserve(builds.size());
    std::vector<std::function<void()>> jobs;
    if (!builds.empty())
        jobs.emplace_back([&] {
            for (const Build& build : builds) {
                DawnBillboardPass& pass = built.emplace_back(create_dawn_billboard_pass(
                    state.device, state.queue, build.source, *build.texels));
                generate_mipmaps(state, pass.atlas, WGPUTextureFormat_RGBA8Unorm,
                                 pass.atlas_mip_levels);
                for (const auto& [target, pipeline] : build.pipelines)
                    pass.pipelines.get(target, [&](const DawnPassTarget& signature) {
                        return create_dawn_billboard_pipeline(state.device, pass, pipeline,
                                                              signature,
                                                              build.source.custom_texture_names);
                    });
            }
        });
    auto preparation = run_native_preparation(std::move(jobs), native);
    while (preparation.advance())
        co_yield false;
    adopt_billboard_passes(scene_records.records, matches, std::move(built));
    scene_records.version = version;
    co_return true;
}

/** Builds the billboards every composited scene draws by now, off the realm, for its targets. */
inline Iteration<bool>
prepare_dawn_scene_billboards(DawnState& state, const Engine& engine,
                              const std::vector<std::shared_ptr<Scene>>& scenes, bool native) {
    for (const std::shared_ptr<Scene>& scene : scenes) {
        if (!scene || scene->state->billboard_renderables.empty())
            continue;
        std::vector<DawnPassTarget> targets = renderable_targets(
            engine, *scene, frame_pass_target(state),
            [&](const FrameTaskRecord& task) { return task_pass_target(state, engine, task); },
            [&](const FrameTaskRecord& task) { return frame_task_executes(task); });
        // Only a target with depth binds a billboard.
        std::erase_if(targets, [](const DawnPassTarget& target) {
            return target.depth == WGPUTextureFormat_Undefined;
        });
        auto build = sync_dawn_billboard_passes(state, engine, *scene, std::move(targets), native);
        while (build.advance())
            co_yield false;
    }
    co_return true;
}

/** Writes `bytes` of the scene block every billboard of `pass` binds, from `offset`. */
inline void write_billboard_scenes(DawnState& state, const Engine& engine,
                                   const DawnRenderablePass& pass, std::size_t offset,
                                   const void* data, std::size_t bytes) {
    for (DawnBillboardPass& billboard : state.billboards.scene(pass.scene).records)
        write_dawn_billboard_scene(state.device, state.queue, engine, billboard, pass.target,
                                   billboard_pass_key(pass.task), offset, data, bytes);
}
#endif

/**
 * render-task-base.ts `prepareRenderTaskPass` over a scene's renderables: binds
 * them for `pass`'s target, then runs their updates. What an update writes
 * belongs to the renderable, so the last pass to update it leaves its buffers
 * for every pass of the frame. The billboards' group 0 is the pass's own,
 * which the caller writes (`write_billboard_scenes`).
 */
inline void update_pass_renderables(DawnState& state, Engine& engine,
                                    const DawnRenderablePass& pass,
                                    const RenderableUpdate& update) {
#if BBLITE_HAS_SPRITE_RENDERER
    SceneSprites& sprites =
        state.scene_sprites.scene(pass.scene).follow(pass.scene, [&](SceneSprites& records) {
            sync_dawn_scene_sprite_pass(
                state.device, state.queue, state.mips, engine, pass.scene, records.pass,
                records.has_pass, state.sprite_render_textures, state.sprite_render_texture_views);
        });
    if (sprites.has_pass)
        upload_dawn_scene_sprite_pass(state.device, state.queue, engine, sprites.pass, pass.target,
                                      static_cast<std::uint32_t>(update.width),
                                      static_cast<std::uint32_t>(update.height), update.delta_ms);
#endif
#if BBLITE_HAS_TEXT_RENDERABLE
    if (!pass.scene.state->text_renderables.empty())
        update_text_pass(state.text->passes.pass(pass.scene, pass.task), pass.scene,
                         bbl::text_surface(engine), text_target_signature(pass.target), update);
#endif
#if BBLITE_HAS_BILLBOARDS
    if (state.billboards.scene(pass.scene).behind(pass.scene)) {
        auto follow = sync_dawn_billboard_passes(state, engine, pass.scene, {}, false);
        while (follow.advance()) {
        }
    }
    for (DawnBillboardPass& billboard : state.billboards.scene(pass.scene).records) {
        bind_dawn_billboard_pass(state.device, engine, billboard, pass.target);
        upload_dawn_billboard_pass(state.device, state.queue, engine, billboard,
                                   update.camera.camera, update.camera.matrices.view,
                                   update.delta_ms);
    }
#endif
    (void)state;
    (void)engine;
    (void)pass;
    (void)update;
}

/**
 * One pass's draws of the renderables bound for it, by the bucket each takes:
 * the skyboxes first, the depth-writing ones after the opaque meshes,
 * transparent billboards in the transparent bucket's order, then text,
 * depth-tested sprite layers, clouds and the ground.
 */
class DawnRenderableDraws {
public:
    DawnRenderableDraws(DawnState& state, Engine& engine, const DawnRenderablePass& pass)
        : state_(state), engine_(engine), target_(pass.target) {
#if BBLITE_PINNED_BACKGROUNDS
        backgrounds_ = &state.environments.of(pass.scene).backgrounds;
#endif
#if BBLITE_HAS_SPLATS
        splats_ = state.splats.scene(pass.scene).bound();
#endif
#if BBLITE_HAS_BILLBOARDS
        billboards_ = &state.billboards.scene(pass.scene).records;
        pass_key_ = billboard_pass_key(pass.task);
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
    [[nodiscard]] const std::vector<DawnBillboardPass>& billboards() const { return *billboards_; }

    void billboard(WGPURenderPassEncoder pass, std::size_t index) const {
        record_dawn_billboard_pass(pass, engine_, (*billboards_)[index], target_, pass_key_);
    }
#endif

#if BBLITE_PINNED_BACKGROUNDS
    /** Group 0 over the pass's own scene block, which each background binds. */
    void background_group(WGPUBindGroup group) { background_group_ = group; }
#endif

    /** The skyboxes, which open the pass. Each entry point says whether it drew. */
    bool skybox(WGPURenderPassEncoder pass) const { return backgrounds(pass, /*ground=*/false); }

    /** The depth-writing sprite layers and billboards, which every later draw tests against. */
    bool opaque([[maybe_unused]] WGPURenderPassEncoder pass) const {
        bool drawn = false;
#if BBLITE_HAS_SPRITE_RENDERER
        if (sprites_) {
            record_dawn_scene_sprite_pass(pass, engine_, *sprites_, target_,
                                          Sprite2DDepthMode::test_write);
            drawn = true;
        }
#endif
#if BBLITE_HAS_BILLBOARDS
        for (std::size_t index = 0; index < billboards_->size(); ++index)
            if (handle_at(engine_.billboard_systems, (*billboards_)[index].system).depth_mode ==
                BillboardDepthMode::cutout) {
                billboard(pass, index);
                drawn = true;
            }
#endif
        return drawn;
    }

    /** What draws over the transparent bucket. */
    bool closing([[maybe_unused]] WGPURenderPassEncoder pass) const {
        bool drawn = false;
#if BBLITE_HAS_TEXT_RENDERABLE
        if (!text_pass_->bindings.empty()) {
            text_pass_->draw(text_->borrow_pass(pass), bbl::text_surface(engine_));
            drawn = true;
        }
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        if (sprites_) {
            record_dawn_scene_sprite_pass(pass, engine_, *sprites_, target_,
                                          Sprite2DDepthMode::test);
            drawn = true;
        }
#endif
#if BBLITE_HAS_SPLATS
        // A cloud is transparent, but carries no single depth to sort by: it
        // sorts its own splats, and draws after the bucket.
        if (!splats_.empty()) {
            record_dawn_splat_passes(state_.device, pass, state_.splat_programs, target_, splats_);
            drawn = true;
        }
#endif
        return drawn;
    }

    /** The ground, which closes the pass. */
    bool ground(WGPURenderPassEncoder pass) const { return backgrounds(pass, /*ground=*/true); }

private:
    bool backgrounds([[maybe_unused]] WGPURenderPassEncoder pass,
                     [[maybe_unused]] bool ground) const {
#if BBLITE_PINNED_BACKGROUNDS
        return draw_backgrounds(*backgrounds_, ground, [&](DawnBackgroundArm& arm) {
            draw_dawn_background_arm(state_, pass, arm, target_, background_group_);
        });
#else
        return false;
#endif
    }

    [[maybe_unused]] DawnState& state_;
    [[maybe_unused]] Engine& engine_;
    [[maybe_unused]] DawnPassTarget target_;
#if BBLITE_PINNED_BACKGROUNDS
    SceneBackgrounds<DawnBackgroundArm>* backgrounds_ = nullptr;
    WGPUBindGroup background_group_ = nullptr;
#endif
#if BBLITE_HAS_SPLATS
    std::span<const DawnSplatPass> splats_;
#endif
#if BBLITE_HAS_BILLBOARDS
    const std::vector<DawnBillboardPass>* billboards_ = nullptr;
    std::uint32_t pass_key_ = billboard_scene_pass;
#endif
#if BBLITE_HAS_SPRITE_RENDERER
    const DawnSceneSpritePass* sprites_ = nullptr;
#endif
#if BBLITE_HAS_TEXT_RENDERABLE
    DawnTextRenderer* text_ = nullptr;
    const TextScenePass* text_pass_ = nullptr;
#endif
};

} // namespace bbl::pal
