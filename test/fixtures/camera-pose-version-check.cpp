// Every write that moves a camera versions its world, which is what the
// shadow, temporal and cluster caches key on.
#include <bblite/runtime.hpp>
#include <bblite/upstream/camera_geospatial.hpp>
#include <bblite/upstream/pinned_matrix.hpp>

#include "camera_change_key.hpp"
#include <bblite/units/gltf_loader.hpp>

#include <cassert>
#include <utility>

int main() {
    using namespace bbl;
    using namespace bbl::gltf_detail;
    Engine engine;
    engine.cameras.emplace_back();
    CameraRecord& camera = engine.cameras[0];
    double key = upstream::scene_camera_change_key(camera);
    const auto moved = [&] {
        const double previous = std::exchange(key, upstream::scene_camera_change_key(camera));
        return key != previous;
    };

    // The glTF animation poses the node an imported camera hangs under.
    Matrix node{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    set_gltf_camera_parent_world(camera, node);
    assert(moved());
    set_gltf_camera_parent_world(camera, node);
    assert(!moved());
    node[12] = 3;
    set_gltf_camera_parent_world(camera, node);
    assert(moved());

    // A property animation writes through the camera's setters.
    camera.kind = CameraKind::arc_rotate;
    PropertyAnimationTarget target;
    target.kind = PropertyAnimationTargetKind::camera;
    target.index = 0;
    const auto manager = create_animation_manager(engine);
    const auto clip = create_property_animation_clip("alpha",
                                                     {{PropertyAnimationPath::camera_alpha,
                                                       PropertyAnimationComponent::whole_lane,
                                                       PropertyAnimationInterpolation::linear,
                                                       false,
                                                       {{0, {0}}, {1, {8}}}}},
                                                     60);
    create_property_animation_group(manager, engine, {target}, clip, {0, 1, 1, false});
    update_animation_manager(manager, engine, 250);
    assert(camera.alpha == 2);
    assert(moved());

    // The geospatial camera recomputes its pose as one write.
    upstream::geospatial_apply_orientation(camera, 0.1, 0.2, 10, Vec3d{5, 0, 0});
    assert(moved());
}
