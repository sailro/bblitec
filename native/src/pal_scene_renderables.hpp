// The renderables a scene draws beside its meshes and external renderables --
// skyboxes and ground, billboard systems, depth-hosted sprite layers, text and
// clouds -- as the passes of its scene bind them, shared by both scene backends.
#pragma once

#include <bblite/features/has_billboards.hpp>
#include <bblite/features/has_splats.hpp>
#include <bblite/features/has_sprites.hpp>
#include <bblite/features/has_text_renderable.hpp>

#include <bblite/runtime.hpp>
#include <bblite/upstream/render_capabilities.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <functional>
#include <optional>
#include <stdexcept>
#include <type_traits>
#include <utility>
#include <vector>

#include "pal_gpu_scene_blocks.hpp"
#include "pal_gpu_target_lifetimes.hpp"
#include "pal_pass_camera.hpp"
#include "pal_pass_target.hpp"
#include "pal_scene_environments.hpp"
#if BBLITE_HAS_TEXT_RENDERABLE
#include "pal_text_scene.hpp"
#endif

namespace bbl::pal {

/** Whether `scene` draws renderables a pass updates: billboards, sprite layers or text. */
inline bool has_updated_renderables([[maybe_unused]] const Scene& scene) {
    bool any = false;
#if BBLITE_HAS_BILLBOARDS
    any = any || !scene.state->billboard_renderables.empty();
#endif
#if BBLITE_HAS_SPRITES
    any = any || !scene.depth_hosted_sprite_layers.empty();
#endif
#if BBLITE_HAS_TEXT_RENDERABLE
    any = any || !scene.state->text_renderables.empty();
#endif
    return any;
}

/** Whether `scene` draws one of these renderables: an updated one, a background or a cloud. */
template <class State>
bool has_pass_renderables([[maybe_unused]] State& state, const Scene& scene) {
    bool any = has_updated_renderables(scene);
#if BBLITE_PINNED_BACKGROUNDS
    any = any || !state.environments.of(scene).backgrounds.empty();
#endif
#if BBLITE_HAS_SPLATS
    any = any || !state.splats.scene(scene).bound().empty();
#endif
    return any;
}

/**
 * Whether a render task binds its scene's renderables (`autoMirror !== false`).
 * A shadow generator's task draws its caster list alone.
 */
inline bool task_mirrors_scene(const FrameTaskRecord& task) {
    return task.kind == FrameTaskKind::render && task.render.auto_mirror &&
           task.render.shadow_generator.value == invalid_handle;
}

/**
 * One scene's GPU records of one family, following the list the scene
 * published last (its `renderable_version`). Every pass of the scene draws
 * the same records: a renderable owns one set of buffers and textures, and
 * only its pipelines belong to a target.
 */
template <class Records> struct SceneRecords {
    Records records{};
    std::optional<std::uint64_t> version;

    [[nodiscard]] bool behind(const Scene& scene) const {
        return version != scene.state->renderable_version;
    }
    template <class Follow> Records& follow(const Scene& scene, Follow&& follow) {
        if (behind(scene)) {
            follow(records);
            version = scene.state->renderable_version;
        }
        return records;
    }
};

/** A scene's depth-hosted sprite layers: one pass record, once the scene has any. */
template <class Pass> struct SceneSpriteRecords {
    Pass pass{};
    bool has_pass = false;
};

/** The pass a scene's renderables bind to, update for and draw in. */
template <class Target> struct RenderablePass {
    const Scene& scene;
    /** The render task mirroring the scene, or none for the scene's own pass. */
    std::optional<TaskHandle> task;
    Target target{};
};

/**
 * Every target `scene`'s renderables bind to: `frame` for a scene drawing its
 * own pass, else `task_target(task)` of each mirroring task `applies` keeps.
 */
template <class Target, class TaskTarget, class Applies, class Visit>
void for_each_renderable_target(const Engine& engine, const Scene& scene, const Target& frame,
                                TaskTarget&& task_target, Applies&& applies, Visit&& visit) {
    if (!scene.has_frame_passes()) {
        visit(frame);
        return;
    }
    for (const TaskHandle handle : scene.frame_passes()) {
        const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
        if (task_mirrors_scene(task) && applies(task) &&
            resolve_render_target(engine, task.render.target, task_target_user(task)).has_color)
            visit(task_target(task));
    }
}

/** The distinct allocated targets of `for_each_renderable_target`. */
template <class Target, class TaskTarget, class Applies>
std::vector<Target> renderable_targets(const Engine& engine, const Scene& scene,
                                       const Target& frame, TaskTarget&& task_target,
                                       Applies&& applies) {
    std::vector<Target> targets;
    for_each_renderable_target(
        engine, scene, frame, task_target, applies, [&](const Target& target) {
            if (target.color != Target{}.color &&
                std::find(targets.begin(), targets.end(), target) == targets.end())
                targets.push_back(target);
        });
    return targets;
}

/** What a pass updates its renderables with (`DrawUpdateContext`). */
struct RenderableUpdate {
    /** The pass camera over the update extent. */
    const PassCamera& camera;
    double width = 0, height = 0;
    double delta_ms = 0;
};

/**
 * Updates the renderables of every executed task mirroring `scene`, in graph
 * order and through each task's own camera and extent: `update(pass, context)`
 * binds them for the target `task_target(task)` names and runs their updates.
 */
template <class State, class TaskTarget, class Update>
void update_task_renderables(const State& state, Engine& engine, const Scene& scene,
                             TaskTarget&& task_target, Update&& update) {
    if (!has_updated_renderables(scene))
        return;
    for (const TaskHandle handle : scene.frame_passes()) {
        const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
        if (!task_mirrors_scene(task) || !frame_task_executes(task))
            continue;
        if (!resolve_render_target(engine, task.render.target, task_target_user(task)).has_color)
            throw std::runtime_error(
                "Billboards, sprite layers and text have no pipeline without a colour format.");
        const TaskUpdateExtent extent = task_update_extent(
            task, state, handle_at(state.render_targets, render_task_depth_target(task.render)));
        const PassCamera camera = build_pass_camera(scene, engine, task_pass_camera(engine, task),
                                                    extent.width, extent.height);
        update(RenderablePass<std::decay_t<decltype(task_target(task))>>{scene, handle,
                                                                         task_target(task)},
               RenderableUpdate{camera, extent.width, extent.height, engine.current_delta_ms});
    }
}

/** The renderables a pass draws, and which of its buckets it draws now. */
template <class Target> struct MirroredRenderables {
    Target target{};
    bool opaque = true;
    bool transparent = true;
};

#if BBLITE_HAS_TEXT_RENDERABLE
/** Binds a scene's text to one pass and runs its bindings' updates through the pass camera. */
inline void update_text_pass(TextScenePass& pass, const Scene& scene,
                             const TextSurfaceHandle& surface, const TextTargetSignature& target,
                             const RenderableUpdate& update) {
    pass.follow(scene, surface, target);
    std::function<js::TypedArray<float>()> read_view_projection;
    if constexpr (upstream::public_camera_matrix_caches) {
        read_view_projection = [camera = update.camera.camera,
                                aspect = update.camera.matrices.aspect] {
            return upstream::get_camera_view_projection_matrix(*camera, aspect);
        };
    }
    pass.update_for_pass(update.camera.camera, update.camera.matrices.live_view_projection,
                         update.camera.matrices.aspect, update.width, update.height,
                         std::move(read_view_projection));
}
#endif

} // namespace bbl::pal
