// The pinned arc-rotate and free controls over SDL's input: each frame leaves
// both cameras where the pinned modules, driven by the same gestures in Node,
// left theirs (`arc-rotate-controls-steps.hpp`).
#include <bblite/runtime.hpp>

#include "gesture-steps.hpp"
#include "pal_camera_controls.hpp"

#include <algorithm>
#include <array>
#include <cassert>
#include <iostream>
#include <vector>

#include "arc-rotate-controls-steps.hpp"

int main() {
    bbl::Engine engine;
    bbl::pal::update_engine_canvas_metrics(engine, gesture_canvas_width, gesture_canvas_height, 1,
                                           1);
    const auto arc_handle = bbl::create_arc_rotate_camera(engine, 0.5, 1, 5, {1, 2, 3});
    const auto free_handle = bbl::create_free_camera(engine, {2, 3, 4}, {0, 0, 1});
    const bbl::Scene scene;
    const auto detach_arc = bbl::attach_control(engine, arc_handle, scene);
    const auto detach_free = bbl::attach_free_control(engine, free_handle, scene);
    const auto& arc = bbl::handle_at(engine.cameras, arc_handle);
    const auto& free = bbl::handle_at(engine.cameras, free_handle);

    auto live = scene;
    std::size_t frame = 0;
    double worst = 0;
    for (const auto& step : steps) {
        if (step.kind != "frame") {
            bbl::pal::dispatch_camera_controls(engine, gesture_event(step));
            continue;
        }
        bbl::run_scene_before_render(live, step.x);
        const std::array<double, 11> pose{
            arc.alpha,       arc.beta,        arc.radius,      arc.target.x,
            arc.target.y,    arc.target.z,    free.free_yaw,   free.free_pitch,
            free.position.x, free.position.y, free.position.z,
        };
        worst = std::max(worst, gesture_pose_distance(frame, pose, poses.at(frame)));
        ++frame;
    }
    assert(frame == poses.size());

    detach_arc();
    detach_free();
    assert(scene.state->before_render.empty());
    std::cout << "arc-rotate-controls-check: ok, " << frame << " frames within " << worst << '\n';
}
