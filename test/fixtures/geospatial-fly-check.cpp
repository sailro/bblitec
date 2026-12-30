// `flyGeospatialCameraToAsync` without the controls: each frame leaves the
// camera where the pinned module left it in Node, and each flight's promise
// settles in the frame the pinned one did (`geospatial-fly-poses.hpp`).
#include <bblite/js_promise.hpp>
#include <bblite/pal_event_loop.hpp>
#include <bblite/upstream/camera_geospatial.hpp>
#include <bblite/upstream/geospatial_controls.hpp>

#include "gesture-steps.hpp"

#include <algorithm>
#include <array>
#include <functional>
#include <iostream>
#include <vector>

#include "geospatial-fly-poses.hpp"

int main() {
    const bbl::js::RealmScope realm;
    bbl::Engine engine;
    const auto camera = bbl::create_geospatial_camera(engine, 100);
    bbl::set_geospatial_orientation(engine, camera, 15u, 0.6, 0.85, 170, {60, 60, 50});
    const auto& record = bbl::handle_at(engine.cameras, camera);
    bbl::Scene scene;
    std::vector<std::size_t> settled;
    double worst = 0;
    std::size_t frame = 0;
    const auto fly = [&](bbl::GeospatialFlyOptions options) {
        static_cast<void>(
            bbl::fly_geospatial_camera_to_async(engine, camera, scene, std::move(options))
                .then(bbl::js::Callback<void(bbl::js::PromiseVoid)>(
                    [&](bbl::js::PromiseVoid) { settled.push_back(frame); })));
    };
    bbl::pal::EventLoop loop;
    // Each frame is a task: a settled flight's reaction runs before the next.
    std::function<void()> play = [&] {
        bbl::GeospatialFlyOptions options;
        if (frame == 0) {
            options.yaw = 6.0;
            options.pitch = 0.4;
            options.radius = 300.0;
            options.duration_ms = 64.0;
            fly(options);
        } else if (frame == 2) {
            options.center = bbl::js::make_gc_shared<bbl::Vec3d>(bbl::Vec3d{-40, 80, 45});
            options.center_hop_scale = 0.5;
            options.duration_ms = 100.0;
            options.ease = bbl::js::Callback<double(double)>([](double g) { return g * g; });
            fly(options);
        } else if (frame == 12) {
            options.radius = 120.0;
            fly(options);
        }
        bbl::run_scene_before_render(scene, 16);
        const std::array<double, 9> pose{record.yaw,        record.pitch,      record.radius,
                                         record.center.x,   record.center.y,   record.center.z,
                                         record.position.x, record.position.y, record.position.z};
        worst = std::max(worst, gesture_pose_distance(frame, pose, poses.at(frame)));
        loop.post([&] {
            if (++frame < poses.size())
                play();
        });
    };
    loop.run_while_pending(play);
    std::cout << "geospatial-fly-check: ok, " << poses.size() << " frames, settled ";
    for (const auto frame : settled)
        std::cout << frame << ' ';
    std::cout << "within " << worst << '\n';
}
