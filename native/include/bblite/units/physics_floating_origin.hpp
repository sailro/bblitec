#pragma once

/** The floating origin's regions. */

#include <bblite/runtime.hpp>
#include <bblite/units/physics.hpp>
#include <bblite/units/physics_api.hpp>
#include <bblite/upstream/physics.hpp>

#include <memory>
#include <stdexcept>

namespace bbl::upstream {
namespace {

/**
 * A region the pin reads a member off. A body created before the world
 * enabled floating origin names none, and the pin's read of `undefined`
 * throws there.
 */
[[maybe_unused]] PhysicsRegion& physics_region(const std::shared_ptr<PhysicsRegion>& region) {
    if (!region) {
        throw std::runtime_error("A floating-origin body names no region: it was created before "
                                 "enableHavokFloatingOrigin.");
    }
    return *region;
}

/**
 * The pin's `node.position.set(...)` and `node.rotationQuaternion.set(...)`,
 * on whichever arena the body's node lives in. A native record stores its
 * quaternion at float width.
 */
[[maybe_unused]] void set_physics_node_position(Engine& engine, PhysicsNodeRef node,
                                                Vec3d position) {
    PhysicsNodePose pose = physics_node_pose(engine, node);
    write_node_pose(engine, node, position, pose.rotation);
}

[[maybe_unused]] void set_physics_node_rotation(Engine& engine, PhysicsNodeRef node, double x,
                                                double y, double z, double w) {
    PhysicsNodePose pose = physics_node_pose(engine, node);
    write_node_pose(engine, node, pose.position,
                    Vec4{static_cast<float>(x), static_cast<float>(y), static_cast<float>(z),
                         static_cast<float>(w)});
}

} // namespace
} // namespace bbl::upstream
