/** The physics bodies, their native state and their shapes' filters. */

#include <bblite/js_data.hpp>
#include <bblite/pal_physics.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/physics.hpp>
#include <bblite/units/physics_api.hpp>
#include <bblite/upstream/physics.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <variant>

namespace bbl::upstream {

PhysicsWorldHandle physics_body_world(PhysicsBody body) {
    const auto owner = body.owner.lock();
    if (!owner) throw std::runtime_error("Physics body owner expired.");
    return {owner->handle.value, owner};
}

SceneNodeHandle physics_body_node(PhysicsBody body) {
    return std::visit([](const auto& node) { return SceneNodeHandle{node}; }, body.node);
}

PhysicsNativeBody physics_native_body(PhysicsBody body) {
    return {physics_body_world(body), body.handle, false};
}

js::Product<double, PhysicsNativeTransform> physics_native_get_transform(PhysicsNativeBody body) {
    const auto transform = pal::physics_body_get_transform(body.handle);
    return {0.0, PhysicsNativeTransform{js::Array<double>{transform.position.begin(), transform.position.end()}, js::Array<double>{transform.rotation.begin(), transform.rotation.end()}}};
}

js::Product<double, js::Array<double>> physics_native_get_linear_velocity(PhysicsNativeBody body) {
    const auto velocity = pal::physics_body_get_linear_velocity(body.handle);
    return {0.0, js::Array<double>{velocity.begin(), velocity.end()}};
}

/**
 * The live record for a body whose world the caller was not handed.
 *
 * The two pre-step setters take `(body, ...)` and no world, because the
 * pin reaches it through `body._world`. The value a scene holds here is a
 * copy, so the owning world is the one holding a record with the same PAL
 * handle -- the same identity `physics_body_record` matches on.
 */
PhysicsBody& owning_body_record(const PhysicsBody& body) {
    if (const auto world = body.owner.lock()) {
        return physics_body_record(*world, body);
    }
    throw std::runtime_error("Physics body has no live engine owner.");
}

PhysicsWorld& physics_world_state(const PhysicsWorldHandle& handle) { return physics_world_record(handle); }

std::string physics_body_node_name(PhysicsBody body) {
    const auto& live = owning_body_record(body);
    return physics_node_label(*live.owner.lock()->engine, live.node);
}

void set_physics_shape_filter_membership_mask(
    PhysicsWorldHandle handle,
    PhysicsShape shape,
    std::uint32_t membership_mask) {
    (void)physics_world_record(handle);
    pal::physics_shape_set_filter_membership_mask(
        shape.handle, membership_mask);
}

void set_physics_shape_filter_collide_mask(
    PhysicsWorldHandle handle,
    PhysicsShape shape,
    std::uint32_t collide_mask) {
    (void)physics_world_record(handle);
    pal::physics_shape_set_filter_collide_mask(
        shape.handle, collide_mask);
}

const char* physics_collision_type_name(PhysicsCollisionType type) {
    switch (type) {
        case PhysicsCollisionType::STARTED: return "STARTED";
        case PhysicsCollisionType::CONTINUED: return "CONTINUED";
        case PhysicsCollisionType::FINISHED: return "FINISHED";
    }
    return "FINISHED";
}

std::array<float, 16> physics_node_world(const Engine& engine, PhysicsNodeRef node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node)) return mesh_world_matrix(engine, bbl::handle_at(engine.meshes, *mesh));
    return transform_node_world(engine, std::get<TransformNodeHandle>(node));
}

const char* physics_trigger_type_name(PhysicsTriggerType type) {
    switch (type) {
        case PhysicsTriggerType::ENTERED: return "ENTERED";
        case PhysicsTriggerType::EXITED: return "EXITED";
    }
    return "EXITED";
}

PhysicsShape create_physics_container_shape(PhysicsWorldHandle world) {
    static_cast<void>(physics_world_record(world));
    return PhysicsShape{pal::physics_shape_create_container()};
}

} // namespace bbl::upstream
