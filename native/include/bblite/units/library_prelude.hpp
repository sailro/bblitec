#pragma once

/** The camera and node reads a library module makes. */

#include <bblite/js_data.hpp>
#include <bblite/js_gc.hpp>
#include <bblite/library_runtime.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/renderer_plan_types.hpp>
#include <bblite/units/world_transform_lanes.hpp>
#include <bblite/upstream/camera_math.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <array>
#include <cstddef>
#include <memory>

namespace bbl::library {

/** `engine.useFloatingOrigin`: the engine option generation folded. */
[[nodiscard]] inline bool engine_floating_origin(const StoredEngine&) {
    return BBLITE_FLOATING_ORIGIN != 0;
}

/** `getCameraPosition(camera)`: the eye in the camera's world matrix. */
[[nodiscard]] inline Vec3d camera_position(const Camera& camera) {
    const auto world = upstream::camera_world_matrix(camera.record());
    return {static_cast<double>(world[12]), static_cast<double>(world[13]),
            static_cast<double>(world[14])};
}

/** `getEffectiveAspectRatio(camera, width, height)`. */
[[nodiscard]] inline double camera_effective_aspect_ratio(const js::Nullable<Camera>& camera,
                                                          double width, double height) {
    return camera ? upstream::effective_aspect_ratio(camera->record(), width, height)
                  : width / height;
}

[[nodiscard]] inline js::F32Array camera_projection_matrix(const Camera& camera, double aspect) {
    return upstream::get_camera_projection_matrix(camera.record(), aspect);
}

[[nodiscard]] inline js::F32Array camera_view_projection_matrix(const Camera& camera,
                                                                double aspect) {
    return upstream::get_camera_view_projection_matrix(camera.record(), aspect);
}

[[nodiscard]] inline js::F32Array camera_view_matrix(const Camera& camera) {
    return upstream::get_camera_view_matrix(camera.record());
}

/**
 * `node.worldMatrix`: the TRS composition, under the native parent's world
 * when the node has one (world-matrix-state.ts `getWorldMatrix`), in the
 * allocator's Float32Array.
 */
template <class Node>
[[nodiscard]] js::F32Array node_world_matrix(const std::shared_ptr<Node>& owner) {
    const SceneNode& node = *owner;
    const auto local =
        upstream::trs_matrix(upstream::TrsLanes64{.rotation = node.rotation,
                                                  .scaling = node.scaling,
                                                  .position = node.position,
                                                  .has_rotation_quaternion = true,
                                                  .rotation_quaternion = node.rotation_quaternion});
    if (!node.parent_world)
        return js::F32Array(local.begin(), local.end());
    js::F32Array world(16);
    upstream::mat4_multiply_into_view(world, 0, node.parent_world(), 0, local, 0);
    return world;
}

/** `node.worldMatrixVersion`: moved when the composed world moved (`SceneNode::world_version`). */
template <class Node>
[[nodiscard]] double node_world_matrix_version(const std::shared_ptr<Node>& owner) {
    const SceneNode& node = *owner;
    const auto view = node_world_matrix(owner);
    std::array<float, 16> world{};
    for (std::size_t lane = 0; lane < world.size(); ++lane)
        world[lane] = view[lane];
    if (node.versioned_world != world) {
        node.versioned_world = world;
        ++node.world_version;
    }
    return node.world_version;
}

} // namespace bbl::library
