// What each composited scene samples of its own environment, and the
// backgrounds it draws, shared by both scene backends.
#pragma once

#include <bblite/runtime.hpp>
#include <bblite/upstream/render_capabilities.hpp>

#include <deque>
#include <stdexcept>
#include <utility>
#include <vector>

#include "pal_gpu_pipeline.hpp"

namespace bbl::pal {

/**
 * The environment record of every scene a run composites, the root's first.
 * A changed scene set restarts the renderer, so setup makes them all.
 */
template <class Environment> class SceneEnvironments {
public:
    Environment& add(const Scene& scene) {
        return entries_.emplace_back(scene.state.get(), Environment{}).second;
    }
    [[nodiscard]] Environment& of(const Scene& scene) { return *find(entries_, *scene.state); }
    [[nodiscard]] const Environment& of(const Scene& scene) const { return of(*scene.state); }
    [[nodiscard]] const Environment& of(const SceneState& scene) const {
        return *find(entries_, scene);
    }

private:
    template <class Entries> static auto find(Entries& entries, const SceneState& scene) {
        for (auto& entry : entries)
            if (entry.first == &scene)
                return &entry.second;
        throw std::runtime_error("A pass draws a scene outside the composited ones.");
    }

    std::deque<std::pair<const SceneState*, Environment>> entries_;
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
