#pragma once

/** The records and nodes the physics step reads and writes. */

#include <bblite/pal_physics.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/physics_api.hpp>
#include <bblite/upstream/physics.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <variant>
#include <vector>

namespace bbl::upstream {
namespace {

[[maybe_unused]] PhysicsWorld& physics_world_record(const PhysicsWorldHandle& handle) {
    const auto world = handle.ownership.lock();
    if (!world || world->handle.value != handle.value) {
        throw std::runtime_error("Physics world has no live engine owner.");
    }
    return *world;
}

[[maybe_unused]] PhysicsBody& physics_body_record(PhysicsWorld& world, const PhysicsBody& body) {
    const auto found = std::find_if(world.bodies.begin(), world.bodies.end(),
                                    [value = body.handle.value](const PhysicsBody& candidate) {
                                        return candidate.handle.value == value;
                                    });
    if (found == world.bodies.end()) {
        throw std::runtime_error("Physics body is not part of this world.");
    }
    return *found;
}

template <class Operation>
void physics_mutate_node(PhysicsWorldHandle world, PhysicsBody body, Operation operation) {
    auto& engine = *physics_world_record(world).engine;
    std::visit(
        [&](const auto& node) {
            if constexpr (std::is_same_v<std::decay_t<decltype(node)>, MeshHandle>) {
                operation(bbl::handle_at(engine.meshes, node));
                node_trs_written(engine, node);
            } else {
                operation(bbl::handle_at(engine.transform_nodes, node));
                node_trs_written(engine, node);
            }
        },
        body.node);
}

[[maybe_unused]] std::optional<PhysicsBodyInstance>
physics_event_lookup(const PhysicsEventState& events, double native_id) {
    const auto found = events.bodies_by_native_id.find(static_cast<std::uint32_t>(native_id));
    return found == events.bodies_by_native_id.end()
               ? std::nullopt
               : std::optional<PhysicsBodyInstance>{found->second};
}

/** The joint `HP_Constraint_Create` returns, as the pin's setters fill it before it is enabled. */
struct ConstraintJoint {
    pal::PhysicsBodyHandle parent, child;
    pal::PhysicsConstraintAnchor parent_anchor, child_anchor;
    pal::PhysicsConstraintAxes axes;
    bool collisions = false;
    pal::PhysicsConstraintHandle handle;
};

struct HeightfieldInputs {
    double numX, numZ, sizeX, sizeZ;
    std::vector<float> data;
};

/**
 * `node.position` and `node.rotationQuaternion`, on whichever arena the
 * body's node lives in. Both records carry the same two properties, so the
 * pin's one node type is one accessor here as well.
 */
struct PhysicsNodePose {
    Vec3d position{};
    Vec4 rotation{0.0f, 0.0f, 0.0f, 1.0f};
};

[[nodiscard]] inline PhysicsNodePose physics_node_pose(const Engine& engine, PhysicsNodeRef node) {
    if (const auto* transform_node = std::get_if<TransformNodeHandle>(&node)) {
        const TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, *transform_node);
        return PhysicsNodePose{record.position, upstream::rotation_quaternion_lane_of(record)};
    }
    const MeshRecord& mesh = bbl::handle_at(engine.meshes, std::get<MeshHandle>(node));
    return PhysicsNodePose{mesh.position, upstream::rotation_quaternion_lane_of(mesh)};
}

[[nodiscard]] inline const std::string& physics_node_label(const Engine& engine,
                                                           const PhysicsNodeRef& node) {
    if (const auto* transform_node = std::get_if<TransformNodeHandle>(&node)) {
        return bbl::handle_at(engine.transform_nodes, *transform_node).name;
    }
    return bbl::handle_at(engine.meshes, std::get<MeshHandle>(node)).name;
}

/**
 * The pin's `node.position.set(...)` / `node.rotationQuaternion.set(...)`
 * pair, on whichever arena the body's node lives in.
 *
 * One write reports the node changed once for both properties.
 */
[[maybe_unused]] void write_node_pose(Engine& engine, PhysicsNodeRef node, Vec3d position,
                                      Vec4 rotation) {
    if (const auto* transform_node = std::get_if<TransformNodeHandle>(&node)) {
        TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, *transform_node);
        record.position = position;
        record.rotation_quaternion = rotation;
        record.has_rotation_quaternion = true;
        node_trs_written(engine, *transform_node);
        return;
    }
    const MeshHandle handle = std::get<MeshHandle>(node);
    MeshRecord& mesh = bbl::handle_at(engine.meshes, handle);
    mesh.position = position;
    mesh.rotation_quaternion = rotation;
    mesh.has_rotation_quaternion = true;
    node_trs_written(engine, handle);
}

template <std::size_t N>
std::array<double, N> physics_native_lanes(const js::Array<double>& values) {
    if (values.size() != N)
        throw std::runtime_error("Physics PAL vector has an invalid lane count.");
    std::array<double, N> result{};
    std::copy(values.begin(), values.end(), result.begin());
    return result;
}

[[maybe_unused]] std::array<float, 16> physics_matrix_product(const std::array<float, 16>& a,
                                                              const std::array<float, 16>& b) {
    std::array<float, 16> result{};
    mat4_multiply_into(result, 0, a, 0, b, 0);
    return result;
}

} // namespace
} // namespace bbl::upstream
