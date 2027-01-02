// The pinned geospatial controls over the platform's own input: SDL events
// reach the canvas and window listeners as DOM events, and each frame leaves
// the camera where the pinned module, driven by the same gestures in Node,
// left it (`geospatial-controls-steps.hpp`).
#include <bblite/pal_dom_events.hpp>
#include <bblite/upstream/camera_geospatial.hpp>
#include <bblite/upstream/geospatial_controls.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include "gesture-steps.hpp"
#include "pal_platform_events.hpp"

#include <algorithm>
#include <array>
#include <cassert>
#include <iostream>
#include <vector>

#include "geospatial-controls-steps.hpp"

int main() {
    bbl::Engine engine;
    bbl::pal::update_engine_canvas_metrics(engine, gesture_canvas_width, gesture_canvas_height, 1,
                                           1);
    const auto camera = bbl::create_geospatial_camera(engine, 100);
    auto& record = bbl::handle_at(engine.cameras, camera);
    record.fov = 0.8;
    record.near_plane = 1;
    record.far_plane = 1600;
    bbl::set_geospatial_orientation(engine, camera, 15u, 0.6, 0.85, 170, {60, 60, 50});
    bbl::Scene scene;
    const auto attach = [&](bbl::js::Nullable<bbl::GeospatialControlOptions> options) {
        return bbl::attach_geospatial_controls(
            engine, camera, bbl::dom_target_value(engine, bbl::DomEventTarget::canvas()), scene,
            std::move(options));
    };
    auto detach = attach(std::nullopt);

    std::size_t frame = 0;
    double worst = 0;
    for (const auto& step : steps) {
        if (step.kind == "options") {
            detach();
            assert(scene.before_render.empty());
            bbl::GeospatialControlOptions options;
            options.zoom_to_cursor = false;
            options.check_collisions = true;
            options.double_tap_animation_duration_ms = 32.0;
            options.double_tap_easing_function =
                bbl::js::Callback<double(double)>([](double g) { return g; });
            detach = attach(options);
            continue;
        }
        if (step.kind != "frame") {
            const auto batch = bbl::pal::prepare_dom_platform_input(engine, gesture_event(step));
            assert(batch);
            bbl::dispatch_dom_batch(engine, batch);
            continue;
        }
        const double version = record.world_matrix_version;
        bbl::run_scene_before_render(scene, step.x);
        const std::array<double, 9> pose{record.yaw,        record.pitch,      record.radius,
                                         record.center.x,   record.center.y,   record.center.z,
                                         record.position.x, record.position.y, record.position.z};
        const auto& expected = poses.at(frame);
        worst = std::max(worst, gesture_pose_distance(frame, pose, expected));
        // A moved camera is a new world matrix, which the cached matrices read.
        assert(frame == 0 || expected == poses.at(frame - 1) ||
               record.world_matrix_version > version);
        ++frame;
    }
    assert(frame == poses.size());

    detach();
    assert(scene.before_render.empty());
    const auto resting = record.yaw;
    for (const auto& step : steps)
        if (step.kind != "frame" && step.kind != "options")
            if (const auto batch =
                    bbl::pal::prepare_dom_platform_input(engine, gesture_event(step)))
                bbl::dispatch_dom_batch(engine, batch);
    bbl::run_scene_before_render(scene, 16);
    assert(record.yaw == resting);
    std::cout << "geospatial-controls-check: ok, " << frame << " frames within " << worst << '\n';
}
