/**
 * Bullet physics PAL: rigid-body lifecycle, motion types, shape attachment,
 * transforms, mass frames, impulses, velocities, and debug geometry.
 */

#include <bblite/features/has_physics_heightfield.hpp>
#include <bblite/features/has_physics_trigger.hpp>
#include <bblite/features/physics_viewer.hpp>
#include "pal_physics_bullet_internal.hpp"

#include <cstdio>

namespace bbl::pal {

namespace {

/**
 * The one writer of a body's collision shape.
 *
 * `PhysicsBodyState::motion_disc` and `contact_breaking_threshold` are
 * constants of whatever geometry the body wears, so the invariant is
 * maintained here -- at the four places the geometry changes -- rather than
 * re-derived by the per-pair, per-sub-step readers in `pal_physics_bullet.cpp`.
 */
void set_body_collision_shape(PhysicsBodyState& entry, btCollisionShape* shape) {
    entry.body->setCollisionShape(shape);
    entry.motion_disc = shape->getAngularMotionDisc();
    entry.contact_breaking_threshold =
        shape->getContactBreakingThreshold(gContactBreakingThreshold);
}

btCollisionShape* body_shape(PhysicsBodyState& entry) {
    PhysicsShapeState& shape = *entry.shape;
    if (!shape.triangle_mesh || entry.body->isStaticOrKinematicObject()) {
        return shape.shape.get();
    }
    if (!shape.moving_mesh) {
        shape.moving_mesh = std::make_unique<btGImpactMeshShape>(shape.triangle_mesh.get());
        shape.moving_mesh->updateBound();
    }
    return shape.moving_mesh.get();
}

void refresh_body_shape(PhysicsBodyState& entry) {
    if (!entry.shape)
        return;
    btCollisionShape* shape = body_shape(entry);
    if (entry.mass_frame_shape) {
        entry.mass_frame_shape->removeChildShapeByIndex(0);
        entry.mass_frame_shape->addChildShape(
            entry.node_from_body.inverse() * entry.shape->node_from_body, shape);
        shape = entry.mass_frame_shape.get();
    }
    set_body_collision_shape(entry, shape);
}

/**
 * Drop any per-body mass-frame compound and wear the shared shape itself.
 * Both callers reach this the moment the body's centre of mass becomes the
 * shape's own again: a new shape carries its own centre, and mass
 * properties that author none ask for the shape's.
 */
void wear_shared_shape(PhysicsBodyState& entry) {
    set_body_collision_shape(entry, body_shape(entry));
    entry.mass_frame_shape.reset();
}

void update_body_transform(PhysicsBodyState& entry, const PhysicsTransform& transform) {
    entry.requested = transform;
    entry.contact_quiet_seconds = 0.0;
    write_world_transform(entry, transform);
    // An immovable body is left as Bullet keeps it (asleep): forcing it
    // active would keep every pair it touches in collision detection.
    if (!entry.body->isStaticObject())
        entry.body->activate(true);
}

/**
 * Give a body the centre-of-mass frame its mass properties ask for.
 *
 * Havok carries the centre of mass as a body-local point and leaves the
 * shape where the node puts it. Bullet has no such point: the rigid body's
 * transform IS its centre-of-mass frame and a collision shape is centred on
 * that origin. So `node_from_body` — that frame in node-local space, which
 * is what `physics_shape_build_mass_properties` reads a shape's own centre
 * back out of — is the thing that moves here, and the geometry has to move
 * the opposite way by the same transform to stay where the scene drew it.
 * That opposite transform is a per-body compound child, because the shape
 * record is shared by every body wearing it.
 *
 * A body whose properties still carry the shape's own centre and
 * orientation takes the plain-shape path and changes nothing. Every body
 * that never authors a centre is one: the aggregate and `setPhysicsBodyMass`
 * both hand back exactly what the shape derived.
 */
void apply_body_mass_frame(PhysicsBodyState& entry, const PhysicsMassProperties& properties) {
    if (!entry.shape)
        return;
    const btTransform& shape_frame = entry.shape->node_from_body;
    const btVector3 shape_center = shape_frame.getOrigin();
    const btQuaternion shape_rotation = shape_frame.getRotation();
    // Whether the properties still carry the shape's own frame, asked in the
    // representation both sides already hold. Rebuilding a `btTransform`
    // from the arrays and testing THAT against the shape's would compare a
    // `btMatrix3x3 -> btQuaternion -> btMatrix3x3` round trip in the build's
    // scalar type against the basis it came from, which only an identity
    // basis reliably survives -- so a convex hull, whose frame is its
    // rotated principal-axis frame, would take the compound path below for
    // a centre no scene ever authored.
    const bool centred =
        properties.center_of_mass ==
            std::array<double, 3>{shape_center.x(), shape_center.y(), shape_center.z()} &&
        properties.inertia_orientation ==
            std::array<double, 4>{shape_rotation.x(), shape_rotation.y(), shape_rotation.z(),
                                  shape_rotation.w()};
    const btTransform node_from_body = centred ? shape_frame
                                               : btTransform(to_bt(properties.inertia_orientation),
                                                             to_bt(properties.center_of_mass));
    const bool unchanged = node_from_body.getOrigin() == entry.node_from_body.getOrigin() &&
                           node_from_body.getBasis() == entry.node_from_body.getBasis() &&
                           centred == !entry.mass_frame_shape;
    if (unchanged)
        return;
    // The node pose is the scene's and does not move; only the frame
    // composed under it does, so it is read before the frame changes and
    // written back after.
    const PhysicsTransform node = read_node_transform(entry);
    entry.node_from_body = node_from_body;
    if (centred) {
        wear_shared_shape(entry);
    } else {
        auto offset = std::make_unique<btCompoundShape>();
        offset->addChildShape(node_from_body.inverse() * shape_frame, body_shape(entry));
        set_body_collision_shape(entry, offset.get());
        entry.mass_frame_shape = std::move(offset);
    }
    write_world_transform(entry, node);
}

} // namespace

#if BBLITE_PHYSICS_VIEWER
PhysicsDebugGeometry physics_body_debug_geometry(PhysicsBodyHandle handle) {
    const auto& body = body_at(handle);
    if (!body.shape)
        return {};
    return materialized_physics_debug_geometry(body.shape->debug_descriptor);
}
#endif

PhysicsBodyHandle physics_body_create() {
    auto owned = std::make_shared<PhysicsBodyState>();
    PhysicsBodyState& entry = *owned;
    entry.motion_state = std::make_unique<btDefaultMotionState>();
    // `HP_Body_Create` makes a body with no shape yet; Bullet requires one
    // at construction, so an empty shape stands in until
    // `HP_Body_SetShape` replaces it.
    static btEmptyShape placeholder;
    btRigidBody::btRigidBodyConstructionInfo info(btScalar(0), entry.motion_state.get(),
                                                  &placeholder);
    entry.body = std::make_unique<btRigidBody>(info);
    // The placeholder is the first geometry the body wears, so it seeds the
    // two constants the same writer maintains for every later one.
    set_body_collision_shape(entry, &placeholder);
    // A fresh Havok body reports damping 0/0.1. Bullet defaults both channels
    // to zero, which leaves small convex shards spinning long after the
    // reference has allowed their contact island to sleep. The coefficient
    // is converted, since the two libraries apply it differently.
    entry.body->setDamping(havok_damping(default_linear_damping),
                           havok_damping(default_angular_damping));
    // The manifold callback reads the material through the user pointer,
    // and CF_CUSTOM_MATERIAL_CALLBACK is what makes Bullet call it.
    entry.body->setCollisionFlags(entry.body->getCollisionFlags() |
                                  btCollisionObject::CF_CUSTOM_MATERIAL_CALLBACK);
    owned->body->setUserIndex(static_cast<int>(owned->identity));
    owned->body->setUserPointer(owned.get());
    return PhysicsBodyHandle{owned->identity, std::move(owned)};
}

void physics_body_release(PhysicsBodyHandle body) {
    auto& entry = body_at(body);
    if (entry.owner_world != nullptr)
        throw std::runtime_error("A physics body must leave its world before release.");
    entry.body.reset();
    entry.mass_frame_shape.reset();
    entry.motion_state.reset();
    if (entry.shape)
        std::erase(entry.shape->users, &entry);
    if (entry.shape)
        entry.shape->release_if_unused();
    entry.shape.reset();
}

void physics_body_set_motion_type(PhysicsBodyHandle body, PhysicsMotionType motion_type) {
    PhysicsBodyState& entry = body_at(body);
#if BBLITE_HAS_PHYSICS_HEIGHTFIELD
    if (entry.shape && entry.shape->heightfield && motion_type != PhysicsMotionType::immovable) {
        throw std::runtime_error("Physics heightfields require a static body.");
    }
#endif
    int flags = entry.body->getCollisionFlags();
    flags &= ~(btCollisionObject::CF_STATIC_OBJECT | btCollisionObject::CF_KINEMATIC_OBJECT);
    // A node-driven body never sleeps, a state Bullet leaves only when forced to.
    if (entry.body->getActivationState() == DISABLE_DEACTIVATION)
        entry.body->forceActivationState(ACTIVE_TAG);
    switch (motion_type) {
    case PhysicsMotionType::immovable:
        flags |= btCollisionObject::CF_STATIC_OBJECT;
        break;
    case PhysicsMotionType::node_driven:
        // Driven by the node transform, never by the solver.
        flags |= btCollisionObject::CF_KINEMATIC_OBJECT;
        entry.body->setActivationState(DISABLE_DEACTIVATION);
        break;
    case PhysicsMotionType::simulated:
        break;
    }
    entry.body->setCollisionFlags(flags);
    refresh_body_shape(entry);
    mark_body_dirty(entry);
}

void physics_body_set_shape(PhysicsBodyHandle body, PhysicsShapeHandle shape) {
    PhysicsBodyState& entry = body_at(body);
    PhysicsShapeState& shape_entry = shape_at(shape);
#if BBLITE_HAS_PHYSICS_HEIGHTFIELD
    if (shape_entry.heightfield && !entry.body->isStaticObject())
        throw std::runtime_error("Physics heightfields require a static body.");
#endif
    const bool shape_changed = entry.shape != shape.ownership;
    const auto previous_shape = entry.shape;
    if (shape_changed) {
        shape_entry.users.push_back(&entry);
#if BBLITE_HAS_PHYSICS_TRIGGER
        if (PhysicsWorldState* world = entry.owner_world) {
            if (entry.shape && entry.shape->is_trigger)
                --world->trigger_body_count;
            if (shape_entry.is_trigger)
                ++world->trigger_body_count;
        }
#endif
        if (entry.shape)
            std::erase(entry.shape->users, &entry);
        entry.shape = shape.ownership;
    }
    entry.node_from_body = shape_entry.node_from_body;
    // A shape carries its own centre of mass, so attaching one drops the
    // frame an earlier `setPhysicsBodyMassProperties` authored — the same
    // reset Havok performs, and the reason the pin's own order writes the
    // shape before the mass. Re-attaching the shape the body already wears
    // is the second half of that reset, so both arms are the one call.
    if (shape_changed || entry.mass_frame_shape)
        wear_shared_shape(entry);
#if BBLITE_HAS_PHYSICS_TRIGGER
    apply_trigger_flag(entry, shape_entry.is_trigger);
#endif
    // The pin writes the node transform before the shape, so the shape's
    // own centre offset was not known then. Re-apply it now.
    write_world_transform(entry, entry.requested);
    mark_body_dirty(entry);
    if (shape_changed && previous_shape)
        previous_shape->release_if_unused();
}

PhysicsShapeHandle physics_body_get_shape(PhysicsBodyHandle body) {
    const auto& shape = body_at(body).shape;
    return shape ? PhysicsShapeHandle{shape->identity, shape} : PhysicsShapeHandle{};
}

void physics_body_set_active(PhysicsBodyHandle body, bool active) {
    auto& entry = body_at(body);
    if (active)
        entry.body->activate(true);
    else {
        entry.body->clearForces();
        entry.body->forceActivationState(ISLAND_SLEEPING);
    }
}

PhysicsTransform physics_body_get_transform(PhysicsBodyHandle body) {
    return read_node_transform(body_at(body));
}

bool physics_body_set_transform(PhysicsBodyHandle body, const PhysicsTransform& transform) {
    auto& entry = body_at(body);
    if (!native_accepts(transform))
        return false;
    update_body_transform(entry, transform);
    // HP_Body_SetQTransform teleports: the next kinematic step must not
    // derive a velocity from the position preceding this write.
    entry.body->setInterpolationWorldTransform(entry.body->getWorldTransform());
    return true;
}

bool physics_body_set_target_transform(PhysicsBodyHandle body, const PhysicsTransform& transform) {
    // ACTION preserves Bullet's swept-pose path. Its immediate pose write
    // and substep velocity differ from Havok's deferred target integration;
    // the measured boundary is recorded in docs/fidelity.md.
    auto& entry = body_at(body);
    if (!native_accepts_target(transform))
        return false;
    update_body_transform(entry, transform);
    return true;
}

void physics_body_set_mass_properties(PhysicsBodyHandle body,
                                      const PhysicsMassProperties& properties) {
    if (!native_accepts(properties.center_of_mass) ||
        !native_accepts(std::array{properties.mass}) || !native_accepts(properties.inertia) ||
        !native_accepts(properties.inertia_orientation))
        return;
    PhysicsBodyState& entry = body_at(body);
    apply_body_mass_frame(entry, properties);
    entry.body->setMassProps(static_cast<btScalar>(properties.mass),
                             btVector3(static_cast<btScalar>(properties.inertia[0]),
                                       static_cast<btScalar>(properties.inertia[1]),
                                       static_cast<btScalar>(properties.inertia[2])));
    entry.body->updateInertiaTensor();
    entry.contact_quiet_seconds = 0.0;
    mark_body_dirty(entry);
}

PhysicsMassProperties physics_body_get_mass_properties(PhysicsBodyHandle body) {
    const auto& entry = body_at(body);
    const auto& center = entry.node_from_body.getOrigin();
    const auto rotation = entry.node_from_body.getRotation();
    const auto inverse_inertia = entry.body->getInvInertiaDiagLocal();
    const auto inverse_mass = entry.body->getInvMass();
    const auto reciprocal = [](btScalar value) {
        return value > 0 ? 1.0 / static_cast<double>(value) : 0.0;
    };
    return {{center.x(), center.y(), center.z()},
            reciprocal(inverse_mass),
            {reciprocal(inverse_inertia.x()), reciprocal(inverse_inertia.y()),
             reciprocal(inverse_inertia.z())},
            {rotation.x(), rotation.y(), rotation.z(), rotation.w()}};
}

void physics_body_apply_impulse(PhysicsBodyHandle body, std::array<double, 3> location,
                                std::array<double, 3> impulse) {
    if (!native_accepts(location) || !native_accepts(impulse))
        return;
    PhysicsBodyState& entry = body_at(body);
    const btVector3 relative = to_bt(location) - entry.body->getCenterOfMassPosition();
    entry.body->applyImpulse(to_bt(impulse), relative);
    entry.contact_quiet_seconds = 0.0;
    clamp_body_velocity(entry);
    if (!entry.body->isStaticObject())
        entry.body->activate(true);
    if (physics_cpu_profile_enabled()) {
        std::fprintf(stderr,
                     "[cpu][physics-impulse] body=%u location=%.6f,%.6f,%.6f "
                     "relative=%.6f,%.6f,%.6f impulse=%.6f,%.6f,%.6f "
                     "linear=%.6f angular=%.6f\n",
                     body.value, location[0], location[1], location[2],
                     static_cast<double>(relative.x()), static_cast<double>(relative.y()),
                     static_cast<double>(relative.z()), impulse[0], impulse[1], impulse[2],
                     static_cast<double>(entry.body->getLinearVelocity().length()),
                     static_cast<double>(entry.body->getAngularVelocity().length()));
    }
}

std::array<double, 3> physics_body_get_linear_velocity(PhysicsBodyHandle body) {
    const btVector3 velocity = body_at(body).body->getLinearVelocity();
    return {velocity.x(), velocity.y(), velocity.z()};
}

std::array<double, 3> physics_body_get_angular_velocity(PhysicsBodyHandle body) {
    const btVector3 velocity = body_at(body).body->getAngularVelocity();
    return {velocity.x(), velocity.y(), velocity.z()};
}

void physics_body_set_linear_velocity(PhysicsBodyHandle body, std::array<double, 3> velocity) {
    if (!native_accepts(velocity))
        return;
    PhysicsBodyState& entry = body_at(body);
    entry.body->setLinearVelocity(to_bt(velocity));
    // The same ceiling an impulse write is subject to: Havok applies its
    // world limit at the write rather than at the step.
    clamp_body_velocity(entry);
}

void physics_body_set_angular_velocity(PhysicsBodyHandle body, std::array<double, 3> velocity) {
    if (!native_accepts(velocity))
        return;
    PhysicsBodyState& entry = body_at(body);
    entry.body->setAngularVelocity(to_bt(velocity));
    clamp_body_velocity(entry);
}

void physics_body_set_collision_events_enabled(PhysicsBodyHandle body, bool enabled) {
    body_at(body).collision_events_enabled = enabled;
}

} // namespace bbl::pal
