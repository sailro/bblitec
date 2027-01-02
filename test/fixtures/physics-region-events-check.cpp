#include "pal_physics_bullet.cpp"
#include "physics.cpp"
#include "physics-no-geometry.hpp"
#include <cassert>

namespace p = bbl::pal;
namespace u = bbl::upstream;

int main() {
    bbl::Engine engine;
    engine.meshes.resize(2);
    bbl::Scene scene;
    scene.engine = &engine;
    const auto handle = u::create_havok_world(scene, {0, 0, 0});
    auto& world = *handle.ownership.lock();
    const auto first = u::create_physics_body(handle, u::physics_node(bbl::MeshHandle{0}),
                                              u::PhysicsMotionType::DYNAMIC, false);
    const auto second = u::create_physics_body(handle, u::physics_node(bbl::MeshHandle{1}),
                                               u::PhysicsMotionType::STATIC, false);
    int collisions = 0, triggers = 0;
    u::on_physics_collision(handle, [&](const u::PhysicsCollisionInfo&) { ++collisions; });
    const auto detach =
        u::on_physics_trigger(handle, [&](const u::PhysicsTriggerInfo&) { ++triggers; });
    int detached = 0;
    const auto other =
        u::on_physics_trigger(handle, [&](const u::PhysicsTriggerInfo&) { ++detached; });
    other();
    other(); // The pin's disposer looks its drain up, so a second call removes nothing.
    p::PhysicsCollisionEvent contact{};
    contact.collider_identity = first.handle.value;
    contact.collided_against_identity = second.handle.value;
    world.handle.ownership->collision_events.push_back(contact);
    world.handle.ownership->trigger_events.emplace_back();
    u::physics_dispatch_after_step(world, 1.0 / 60);
    assert(collisions == 1 && triggers == 1);
    // The streams are per region world: an observer registered before the
    // world gets its regions reads neither.
    u::enable_havok_floating_origin(handle, 100);
    u::physics_dispatch_after_step(world, 1.0 / 60);
    assert(collisions == 1 && triggers == 1 && detached == 0);
    assert(world.after_step.size() == 2);
    detach();
    assert(world.after_step.size() == 1);
}
