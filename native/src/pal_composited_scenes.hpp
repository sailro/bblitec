// The registered scenes a frame draws: those whose pixels its surfaces keep,
// and those that render into something else.
#pragma once
#include <bblite/runtime.hpp>

#include <algorithm>
#include <cstddef>
#include <iterator>
#include <memory>
#include <optional>
#include <span>
#include <vector>

#include "pal_frame_task_targets.hpp"

namespace bbl::pal {

/** Whether `task` clears the surface it writes; empty when it writes none. */
[[nodiscard]] inline std::optional<bool> task_clears_surface(const Engine& engine,
                                                             const FrameTaskRecord& task) {
    const auto surface = [&](RenderTargetHandle target) {
        return is_swapchain_target(engine, target);
    };
    switch (task.kind) {
    case FrameTaskKind::render:
        // The default task's image reaches the surface through the graph's own copies.
        if (task.render.scene_stages || surface(task.render.target))
            return task.render.clear;
        break;
    case FrameTaskKind::copy:
        if (surface(task.copy.target))
            return !task.copy.has_viewport;
        break;
    case FrameTaskKind::effect:
        if (surface(task.effect.target))
            return task.effect.clear;
        break;
    case FrameTaskKind::post_process:
        for (const PostProcessPassOptions& pass : task.post_process.passes)
            if (surface(pass.output_target))
                return pass.clear;
        break;
    default:
        break;
    }
    bool written = false;
    visit_task_targets(
        task, [](RenderTargetHandle) {},
        [&](RenderTargetHandle target) { written = written || surface(target); });
    return written ? std::optional(true) : std::nullopt;
}

/**
 * Whether `scene` replaces what its surface holds: the first pass of its frame
 * graph that writes the surface clears it, as its direct pass does.
 */
[[nodiscard]] inline bool scene_clears_surface(const Engine& engine, const Scene& scene) {
    std::optional<bool> clears;
    (void)any_frame_pass(*scene.state, [&](TaskHandle handle) {
        clears = task_clears_surface(engine, handle_at(engine.frame_tasks, handle));
        return clears.has_value();
    });
    return clears.value_or(scene.state->default_render_task);
}

/**
 * Whether a task the program added to `scene` renders or computes something
 * other than its surface; the graph's own copies of the default task's image
 * serve the surface alone.
 */
[[nodiscard]] inline bool scene_draws_offscreen(const Engine& engine, const Scene& scene) {
    const std::vector<TaskHandle>& tasks = scene.state->tasks;
    return std::any_of(tasks.begin(), tasks.end(), [&](TaskHandle handle) {
        const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
        switch (task.kind) {
        case FrameTaskKind::render:
            if (task.render.scene_stages)
                return false;
            break;
        case FrameTaskKind::compute:
        case FrameTaskKind::ssao:
        case FrameTaskKind::depth_pyramid:
        case FrameTaskKind::msaa_resolve:
            return true;
        default:
            break;
        }
        bool offscreen = false;
        visit_task_targets(
            task, [](RenderTargetHandle) {},
            [&](RenderTargetHandle target) {
                offscreen = offscreen || (target.value != invalid_handle &&
                                          !is_swapchain_target(engine, target));
            });
        return offscreen;
    });
}

/**
 * Visit the registered scenes a frame draws until `visit` answers false:
 * without the suspended overlays, and without those that draw only what a
 * later scene of their surface clears. A scene `createOverlayScene` made never
 * clears. The first visited is the frame's root, the first scene whose pixels
 * a surface keeps; the others follow in rendering-context order, those that
 * only draw offscreen ahead of the root included (`CompositedOrder`).
 */
template <class Visit> void visit_composited_scenes(const Engine& engine, Visit visit) {
    const auto scenes = engine.scenes();
    // The scene whose surface `clearing` is for: the last scene that clears it,
    // which hides those before it there, found once for a surface's scenes.
    const Scene* surface_scene = nullptr;
    bool rooted = false;
    auto clearing = scenes.end();
    for (auto at = scenes.begin(); at != scenes.end(); ++at) {
        const std::shared_ptr<Scene>& scene = *at;
        if (!scene || (scene->state->overlay_base && overlay_scene_suspended(engine, *scene)))
            continue;
        if (!surface_scene || !scene_on_surface(*scene, surface_scene->surface_canvas)) {
            surface_scene = scene.get();
            clearing = scenes.end();
            for (auto later = std::next(at); later != scenes.end(); ++later)
                if (const std::shared_ptr<Scene>& candidate = *later;
                    candidate && !candidate->state->overlay_base &&
                    scene_on_surface(*candidate, scene->surface_canvas) &&
                    scene_clears_surface(engine, *candidate))
                    clearing = later;
        } else if (at == clearing) {
            clearing = scenes.end();
        }
        const bool hidden = clearing != scenes.end();
        if (!rooted) {
            if (hidden)
                continue;
            rooted = true;
            if (!visit(scene))
                return;
            // Every scene ahead of the root is hidden.
            for (auto ahead = scenes.begin(); ahead != at; ++ahead)
                if (*ahead &&
                    !((*ahead)->state->overlay_base && overlay_scene_suspended(engine, **ahead)) &&
                    scene_draws_offscreen(engine, **ahead) && !visit(*ahead))
                    return;
        } else if ((!hidden || scene_draws_offscreen(engine, *scene)) && !visit(scene)) {
            return;
        }
    }
}

/** The first scene `visit_composited_scenes` visits, the frame's root; null when none. */
[[nodiscard]] inline std::shared_ptr<Scene> composited_root(const Engine& engine) {
    std::shared_ptr<Scene> root;
    visit_composited_scenes(engine, [&root](const std::shared_ptr<Scene>& scene) {
        root = scene;
        return false;
    });
    return root;
}

/** Every scene `visit_composited_scenes` visits, as a run's plan holds them. */
[[nodiscard]] inline std::vector<std::shared_ptr<Scene>> composited_scenes(const Engine& engine) {
    std::vector<std::shared_ptr<Scene>> shown;
    visit_composited_scenes(engine, [&shown](const std::shared_ptr<Scene>& scene) {
        shown.push_back(scene);
        return true;
    });
    return shown;
}

/**
 * The order a frame records its composited scenes in, which is the one they
 * were registered in: position `root()` is layer 0 of `scenes`, and the
 * positions before it are the scenes that only draw offscreen ahead of it.
 */
class CompositedOrder {
public:
    CompositedOrder(const Engine& engine, std::span<const std::shared_ptr<Scene>> scenes)
        : scenes_(scenes) {
        if (scenes.size() < 2)
            return;
        for (const std::shared_ptr<Scene>& registered : engine.scenes()) {
            if (registered == scenes.front() || root_ + 1 == scenes.size())
                return;
            if (registered == scenes[root_ + 1])
                ++root_;
        }
    }

    [[nodiscard]] std::size_t root() const { return root_; }
    [[nodiscard]] std::size_t size() const { return scenes_.size(); }

    /** The index in the frame's scenes of the one recorded at `position`. */
    [[nodiscard]] std::size_t layer(std::size_t position) const {
        if (position == root_)
            return 0;
        return position < root_ ? position + 1 : position;
    }

    /** Whether a scene of the positions `[first, last)` runs a frame graph. */
    [[nodiscard]] bool runs_frame_graphs(std::size_t first, std::size_t last) const {
        for (std::size_t position = first; position < last; ++position)
            if (scenes_[layer(position)]->has_frame_passes())
                return true;
        return false;
    }

private:
    std::span<const std::shared_ptr<Scene>> scenes_;
    std::size_t root_ = 0;
};

} // namespace bbl::pal
