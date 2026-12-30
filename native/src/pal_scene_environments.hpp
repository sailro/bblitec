// The environments each composited scene samples and the backgrounds it
// draws, shared by both scene backends.
#pragma once

#include <bblite/runtime.hpp>
#include <bblite/upstream/render_capabilities.hpp>

#include <deque>
#include <stdexcept>
#include <utility>
#include <vector>

#include "pal_gpu_pipeline.hpp"

namespace bbl::pal {

/** An environment's source, copied for the jobs that decode and upload it, and its record. */
template <class Environment> struct EnvironmentUpload {
    EnvironmentState source;
    Environment* record = nullptr;
};

/**
 * The environment records of every scene a run composites, the root's first.
 * A scene has one per environment its built renderables sample, led by its
 * PBR group's, which stands in without one. A changed scene set or a newly
 * sampled environment restarts the renderer, so setup makes them all.
 */
template <class Environment> class SceneEnvironments {
public:
    /** Makes every record of the scenes this renderer draws; what they sample from here restarts it. */
    [[nodiscard]] std::vector<EnvironmentUpload<Environment>>
    plan(const std::vector<std::shared_ptr<Scene>>& scenes) {
        std::vector<EnvironmentUpload<Environment>> uploads;
        for (const std::shared_ptr<Scene>& scene : scenes) {
            SceneState& state = *scene->state;
            state.surroundings_changed = false;
            const SampledEnvironment* const composed = state.pbr_composition.environment.get();
            uploads.push_back(add(state, composed));
            for (const std::weak_ptr<SampledEnvironment>& sampled : state.sampled_environments)
                if (const auto live = sampled.lock()) {
                    live->uploaded = true;
                    if (live.get() != composed)
                        uploads.push_back(add(state, live.get()));
                }
        }
        return uploads;
    }
    /** The scene's leading record, which also holds the backgrounds it draws. */
    [[nodiscard]] Environment& of(const Scene& scene) { return of(*scene.state); }
    [[nodiscard]] const Environment& of(const Scene& scene) const { return of(*scene.state); }
    [[nodiscard]] Environment& of(const SceneState& scene) { return *find(entries_, scene); }
    [[nodiscard]] const Environment& of(const SceneState& scene) const {
        return *find(entries_, scene);
    }
    /** The record of one environment the scene samples, 0 naming its leading one. */
    [[nodiscard]] const Environment& of(const SceneState& scene, std::uint64_t identity) const {
        if (identity == 0)
            return of(scene);
        for (const Entry& entry : entries_)
            if (entry.scene == &scene && entry.identity == identity)
                return entry.environment;
        throw std::runtime_error("A renderable samples an environment that was not uploaded.");
    }

private:
    struct Entry {
        const SceneState* scene;
        std::uint64_t identity;
        Environment environment;
    };

    EnvironmentUpload<Environment> add(const SceneState& scene, const SampledEnvironment* sampled) {
        Entry& entry =
            entries_.emplace_back(&scene, sampled ? sampled->identity : 0, Environment{});
        return {sampled && sampled->replaced ? *sampled->replaced : scene.environment,
                &entry.environment};
    }

    template <class Entries> static auto find(Entries& entries, const SceneState& scene) {
        for (auto& entry : entries)
            if (entry.scene == &scene)
                return &entry.environment;
        throw std::runtime_error("A pass draws a scene outside the composited ones.");
    }

    std::deque<Entry> entries_;
};

#if BBLITE_PINNED_BACKGROUNDS
/** The arms a scene draws, in draw order (`select_pinned_backgrounds`). */
template <class Arm> using SceneBackgrounds = std::vector<Arm>;

/** Calls `draw(arm)` for each of a scene's skyboxes, or its ground; whether there was one. */
template <class Arm, class Draw>
bool draw_backgrounds(SceneBackgrounds<Arm>& arms, bool ground, Draw&& draw) {
    bool drawn = false;
    for (Arm& arm : arms) {
        if (is_ground_arm(arm.arm->kind) != ground)
            continue;
        draw(arm);
        drawn = true;
    }
    return drawn;
}
#endif

} // namespace bbl::pal
