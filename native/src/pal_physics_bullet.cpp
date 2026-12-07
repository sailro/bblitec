/**
 * The rigid-body solver: Bullet behind the pin's own `HP_*` surface.
 *
 * Nothing in this file is Babylon behaviour. `upstream/physics.hpp` owns the
 * step gate, the four phases of a frame, the aggregate's ordering and the
 * bounding-box shape sizing, all lowered from `src/physics/havok.ts`; what
 * lives here is the translation from that surface to one library's API —
 * the same division `pal_sdl_gpu.cpp` keeps against the render plan.
 *
 * Bullet was chosen on licensing: it is Zlib, which this project can ship.
 * It is also the closest available relative of the reference, since
 * Babylon's legacy `AmmoJSPlugin` is Bullet compiled to WebAssembly — but
 * "closest available" is not "the same". `docs/fidelity.md#physics-contract`
 * carries what the substitution costs and how it is measured; the three
 * places this file has to do something Havok does not are commented where
 * they happen rather than restated here.
 *
 * Split across `pal_physics_bullet.cpp` (world, stepping, contact/bounce
 * model), `pal_physics_bullet_constraints.cpp`, `pal_physics_bullet_queries.cpp`,
 * `pal_physics_bullet_shapes.cpp`, and `pal_physics_bullet_bodies.cpp`.
 */

#include <bblite/features/has_physics_constraints.hpp>
#include <bblite/features/has_physics_floating_origin.hpp>
#include <bblite/features/has_physics_trigger.hpp>
#include <bblite/features/physics_viewer.hpp>
#include "pal_physics_bullet_internal.hpp"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <type_traits>

#include <BulletCollision/Gimpact/btGImpactCollisionAlgorithm.h>
#if BBLITE_HAS_PHYSICS_CONSTRAINTS
#include "pal_physics_distance.hpp"
#endif

namespace bbl::pal {

/*
 * Havok's contact model, reproduced in three parts:
 *
 * 1. A contact is speculative: a manifold's breaking threshold covers the
 *    pair's approach over one sub-step (`speculative_breaking_threshold`),
 *    so Bullet's own positive-distance solver rule
 *    (`velocityError = restitution - rel_vel - distance / dt`) lands a body
 *    exactly on the surface. Such a point gets no restitution
 *    (`combine_material_contact`), or that rule would spend the rebound on
 *    closing the gap.
 * 2. The rebound happens in the NEXT step and holds through every sub-step
 *    of it (`apply_active_bounces`).
 * 3. The rebound speed is the fitted `e·sqrt((v_a - g·dt)² - 2·g·d_k)`
 *    (`schedule_landing_bounces`).
 *
 * Friction, position correction and stacking stay Bullet's.
 */

namespace {

void index_pending_bounces(PhysicsWorldState& world) {
    world.pending_bounce_pairs.clear();
    world.scheduled_bounce_bodies.clear();
    for (const auto& bounce : world.scheduled_bounces) {
        world.pending_bounce_pairs.insert(pair_key(bounce.body_a, bounce.body_b));
        world.scheduled_bounce_bodies.insert(bounce.body_a);
        world.scheduled_bounce_bodies.insert(bounce.body_b);
    }
    for (const auto& bounce : world.active_bounces)
        world.pending_bounce_pairs.insert(pair_key(bounce.body_a, bounce.body_b));
}

bool pair_has_pending_bounce(const PhysicsWorldState& world_entry, std::uint64_t key) {
    return world_entry.pending_bounce_pairs.contains(key);
}

/** Whether a landing of this step has scheduled a rebound for the body. */
bool pending_bounce_involves(const PhysicsWorldState& world_entry, const btRigidBody* body) {
    return world_entry.scheduled_bounce_bodies.contains(body);
}

btVector3 gravity_of(const btRigidBody* body) {
    return body != nullptr && !body->isStaticOrKinematicObject() ? body->getGravity()
                                                                 : btVector3(0, 0, 0);
}

/**
 * The angular motion disc of the geometry an object actually wears.
 *
 * A body with an authored centre of mass wears its own compound around the
 * shared shape, and that compound's disc is the wider one -- the geometry
 * sits away from the origin the body spins about -- so the constant comes
 * from the body rather than from the shape record. Both bounds here run per
 * pair per sub-step, which is why each does exactly one body lookup and
 * reads the constant `set_body_collision_shape` recorded rather than
 * Bullet's virtual evaluation. An object no body owns -- nothing the worlds
 * here build -- keeps the virtual read.
 */
btScalar object_motion_disc(const btCollisionObject* object) {
    const PhysicsBodyState* entry = body_entry_of(object);
    if (entry == nullptr) {
        return object->getCollisionShape()->getAngularMotionDisc();
    }
    return entry->motion_disc;
}

/** The same, for a pair's share of the default breaking threshold. */
btScalar object_breaking_threshold(const btCollisionObject* object) {
    const PhysicsBodyState* entry = body_entry_of(object);
    if (entry == nullptr) {
        return object->getCollisionShape()->getContactBreakingThreshold(gContactBreakingThreshold);
    }
    return entry->contact_breaking_threshold;
}

/** A bound on how fast any point of the object moves. */
btScalar object_speed_bound(const btCollisionObject* object) {
    const btRigidBody* body = btRigidBody::upcast(object);
    if (body == nullptr || body->isStaticObject())
        return 0;
    return body->getLinearVelocity().length() +
           body->getAngularVelocity().length() * object_motion_disc(object);
}

/** The breaking threshold Bullet itself gives a manifold of the pair. */
btScalar default_breaking_threshold(const btCollisionObject* a, const btCollisionObject* b) {
    return std::min(object_breaking_threshold(a), object_breaking_threshold(b));
}

void clamp_vector_length(btVector3& value, btScalar maximum) {
    const btScalar squared_length = value.length2();
    const btScalar squared_maximum = maximum * maximum;
    if (squared_length > squared_maximum) {
        value *= maximum / btSqrt(squared_length);
    }
}

void clamp_body_velocity(btRigidBody& body, btScalar max_linear, btScalar max_angular) {
    btVector3 linear = body.getLinearVelocity();
    btVector3 angular = body.getAngularVelocity();
    clamp_vector_length(linear, max_linear);
    clamp_vector_length(angular, max_angular);
    body.setLinearVelocity(linear);
    body.setAngularVelocity(angular);
}

/**
 * The ceiling in force for one body: its world's, or the reached Havok
 * defaults while it belongs to none. A body is created before
 * `HP_World_AddBody` places it, and an impulse can reach it there.
 */
PhysicsSpeedLimit body_speed_limit(const PhysicsBodyState& entry) {
    if (const PhysicsWorldState* world_entry = entry.owner_world) {
        return PhysicsSpeedLimit{static_cast<double>(world_entry->max_linear_speed),
                                 static_cast<double>(world_entry->max_angular_speed)};
    }
    return PhysicsSpeedLimit{static_cast<double>(default_max_linear_speed),
                             static_cast<double>(default_max_angular_speed)};
}

void clamp_world_velocities(PhysicsWorldState& entry) {
    btDiscreteDynamicsWorld& world = *entry.world;
    for (int i = 0; i < world.getNumCollisionObjects(); ++i) {
        btRigidBody* body = btRigidBody::upcast(world.getCollisionObjectArray()[i]);
        if (body != nullptr && !body->isStaticOrKinematicObject()) {
            clamp_body_velocity(*body, entry.max_linear_speed, entry.max_angular_speed);
        }
    }
}

int stabilize_contacting_bodies(PhysicsWorldState& world_entry, double seconds) {
    for (const auto& member : world_entry.members) {
        member->contacting = false;
    }
    const auto mark_contacting = [&](const btCollisionObject* object) {
        if (PhysicsBodyState* entry = body_entry_of(object))
            entry->contacting = true;
    };
    const int manifold_count = world_entry.dispatcher->getNumManifolds();
    for (int manifold_index = 0; manifold_index < manifold_count; ++manifold_index) {
        const btPersistentManifold* manifold =
            world_entry.dispatcher->getManifoldByIndexInternal(manifold_index);
#if BBLITE_HAS_PHYSICS_TRIGGER
        // Passing through a trigger volume is not resting on anything, so
        // it must not count toward the contact-rest timer that puts a body
        // to sleep.
        if (is_trigger_object(static_cast<const btCollisionObject*>(manifold->getBody0())) ||
            is_trigger_object(static_cast<const btCollisionObject*>(manifold->getBody1()))) {
            continue;
        }
#endif
        // Touching means within the threshold Bullet itself gives the
        // pair, which is what this timer's envelope was measured under
        // before thresholds became speculative.
        const auto* object_a = static_cast<const btCollisionObject*>(manifold->getBody0());
        const auto* object_b = static_cast<const btCollisionObject*>(manifold->getBody1());
        const btScalar touching = default_breaking_threshold(object_a, object_b);
        bool has_contact = false;
        for (int point_index = 0; point_index < manifold->getNumContacts(); ++point_index) {
            if (manifold->getContactPoint(point_index).getDistance() <= touching) {
                has_contact = true;
                break;
            }
        }
        if (has_contact) {
            mark_contacting(object_a);
            mark_contacting(object_b);
        }
    }

    int stabilized = 0;
    for (const auto& member : world_entry.members) {
        PhysicsBodyState& entry = *member;
        btRigidBody* body = entry.body.get();
        if (!entry.in_world || body == nullptr || body->isStaticOrKinematicObject() ||
            !entry.contacting ||
            // A body between a landing and its rebound is in flight however
            // slowly: sleeping it there would freeze it above the surface
            // (scene 42's sphere rested 0.0003 high). Its timer restarts
            // once the hop has landed.
            pending_bounce_involves(world_entry, body)) {
            entry.contact_quiet_seconds = 0.0;
            continue;
        }
        if (!body->isActive()) {
            entry.contact_quiet_seconds = 0.0;
            continue;
        }
        const bool quiet = body->getLinearVelocity().length2() <=
                               contact_rest_linear_speed * contact_rest_linear_speed &&
                           body->getAngularVelocity().length2() <=
                               contact_rest_angular_speed * contact_rest_angular_speed;
        if (!quiet) {
            entry.contact_quiet_seconds = 0.0;
            continue;
        }
        entry.contact_quiet_seconds += seconds;
        if (entry.contact_quiet_seconds + 1e-9 < contact_rest_seconds) {
            continue;
        }
        body->setLinearVelocity(btVector3(0, 0, 0));
        body->setAngularVelocity(btVector3(0, 0, 0));
        body->clearForces();
        body->setActivationState(ISLAND_SLEEPING);
        entry.contact_quiet_seconds = 0.0;
        ++stabilized;
    }
    return stabilized;
}

#if BBLITE_HAS_PHYSICS_TRIGGER
/**
 * `HP_World_GetTriggerEvents`' stream.
 *
 * Havok reports the two EDGES of an overlap; Bullet reports the overlap
 * itself, so this diffs consecutive states the way `collect_collision_events`
 * does. The pair is a trigger pair when exactly one side is flagged: two
 * triggers overlapping report nothing upstream either, since a trigger has
 * no body to intersect against.
 */
void collect_trigger_events(PhysicsWorldState& world_entry) {
    if (world_entry.trigger_body_count == 0) {
        world_entry.trigger_events.assign(world_entry.previous_triggers.size(),
                                          PhysicsTriggerEvent{PhysicsTriggerEventType::exited});
        world_entry.previous_triggers.clear();
        world_entry.current_triggers.clear();
        return;
    }
    std::unordered_set<std::uint64_t>& current = world_entry.current_triggers;
    current.clear();
    const int manifold_count = world_entry.dispatcher->getNumManifolds();
    for (int manifold_index = 0; manifold_index < manifold_count; ++manifold_index) {
        const btPersistentManifold* manifold =
            world_entry.dispatcher->getManifoldByIndexInternal(manifold_index);
        const auto* object_a = static_cast<const btCollisionObject*>(manifold->getBody0());
        const auto* object_b = static_cast<const btCollisionObject*>(manifold->getBody1());
        if (is_trigger_object(object_a) == is_trigger_object(object_b)) {
            continue;
        }
        const int index_a = object_a->getUserIndex();
        const int index_b = object_b->getUserIndex();
        if (index_a <= 0 || index_b <= 0) {
            continue;
        }
        bool overlapping = false;
        for (int point_index = 0; point_index < manifold->getNumContacts(); ++point_index) {
            if (manifold->getContactPoint(point_index).getDistance() <= 0.0) {
                overlapping = true;
                break;
            }
        }
        if (!overlapping) {
            continue;
        }
        current.insert(pair_key(object_a, object_b));
    }

    world_entry.trigger_events.clear();
    for (const std::uint64_t key : current) {
        if (!world_entry.previous_triggers.contains(key)) {
            world_entry.trigger_events.push_back(
                PhysicsTriggerEvent{PhysicsTriggerEventType::entered});
        }
    }
    for (const std::uint64_t key : world_entry.previous_triggers) {
        if (!current.contains(key)) {
            world_entry.trigger_events.push_back(
                PhysicsTriggerEvent{PhysicsTriggerEventType::exited});
        }
    }
    world_entry.previous_triggers.swap(current);
}
#endif

void collect_collision_events(PhysicsWorldState& world_entry) {
    std::unordered_map<std::uint64_t, ContactSnapshot> current;
    const int manifold_count = world_entry.dispatcher->getNumManifolds();
    for (int manifold_index = 0; manifold_index < manifold_count; ++manifold_index) {
        const btPersistentManifold* manifold =
            world_entry.dispatcher->getManifoldByIndexInternal(manifold_index);
        const auto* object_a = static_cast<const btCollisionObject*>(manifold->getBody0());
        const auto* object_b = static_cast<const btCollisionObject*>(manifold->getBody1());
#if BBLITE_HAS_PHYSICS_TRIGGER
        // A trigger volume reports through the trigger stream and produces
        // no collision upstream, so it is not a collision here either.
        if (is_trigger_object(object_a) || is_trigger_object(object_b)) {
            continue;
        }
#endif
        const auto* body_a = body_entry_of(object_a);
        const auto* body_b = body_entry_of(object_b);
        if (!body_a || !body_b ||
            (!body_a->collision_events_enabled && !body_b->collision_events_enabled))
            continue;
        const std::uint64_t key = pair_key(object_a, object_b);
        for (int point_index = 0; point_index < manifold->getNumContacts(); ++point_index) {
            const btManifoldPoint& point = manifold->getContactPoint(point_index);
            if (point.getDistance() > 0.0) {
                continue;
            }
            const btVector3 position = point.getPositionWorldOnB();
            const btVector3 other_position = point.getPositionWorldOnA();
            const btVector3 normal = point.m_normalWorldOnB;
            ContactSnapshot& snapshot = current[key];
            snapshot.point = {position.x(), position.y(), position.z()};
            snapshot.normal = {normal.x(), normal.y(), normal.z()};
            // Bullet's normal points outward from B, the first event body.
            snapshot.collider_identity = body_b->identity;
            snapshot.collided_against_identity = body_a->identity;
            snapshot.point_other = {other_position.x(), other_position.y(), other_position.z()};
            snapshot.impulse =
                std::max(snapshot.impulse, static_cast<double>(point.getAppliedImpulse()));
        }
    }

    world_entry.collision_events.clear();
    world_entry.collision_events.reserve(current.size() + world_entry.previous_contacts.size());
    for (const auto& [key, snapshot] : current) {
        world_entry.collision_events.push_back(PhysicsCollisionEvent{
            world_entry.previous_contacts.contains(key) ? PhysicsCollisionEventType::continued
                                                        : PhysicsCollisionEventType::started,
            snapshot.point,
            snapshot.normal,
            snapshot.impulse,
            snapshot.collider_identity,
            snapshot.collided_against_identity,
            snapshot.point_other,
        });
    }
    for (const auto& [key, snapshot] : world_entry.previous_contacts) {
        if (!current.contains(key)) {
            world_entry.collision_events.push_back(PhysicsCollisionEvent{
                PhysicsCollisionEventType::finished,
                snapshot.point,
                snapshot.normal,
                0.0,
                snapshot.collider_identity,
                snapshot.collided_against_identity,
                snapshot.point_other,
            });
        }
    }
    world_entry.previous_contacts = std::move(current);
}

void flush_pending_readds(PhysicsWorldState& world_entry) {
    for (const auto& member : world_entry.members) {
        PhysicsBodyState& entry = *member;
        if (!entry.needs_readd) {
            continue;
        }
        entry.needs_readd = false;
        if (entry.in_world) {
            world_entry.world->removeRigidBody(entry.body.get());
        }
        const PhysicsShapeState* shape = entry.shape.get();
        const bool has_custom_filter =
            shape && (shape->membership_mask != 0xffffffffu || shape->collide_mask != 0xffffffffu);
        if (has_custom_filter) {
            world_entry.world->addRigidBody(entry.body.get(),
                                            static_cast<int>(shape->membership_mask),
                                            static_cast<int>(shape->collide_mask));
        } else {
            // Bullet's default overload assigns StaticFilter to immovable
            // bodies and excludes StaticFilter from their mask. Passing the
            // equivalent all-bits application defaults through the explicit
            // overload discards that motion-type filter, making every pair
            // of touching static shards run collision detection forever.
            // Keep explicit groups only for scenes which actually authored
            // a filter (Racer); the default path is both the intended Bullet
            // behavior and what lets Break Meshes keep intact shards static.
            world_entry.world->addRigidBody(entry.body.get());
        }
        entry.in_world = true;
        if (entry.start_asleep) {
            // `HP_World_AddBody(world, body, startsAsleep)`: the body joins
            // the world deactivated and stays put until something wakes it.
            // Bullet has no add-time flag, and a fresh body is ACTIVE_TAG,
            // so the state is written here -- at the deferred insertion,
            // which is after the transform, shape and mass writes that each
            // call `activate`. The intent is consumed rather than kept, so
            // a later re-add (a shape or mass change) cannot put a running
            // body back to sleep.
            entry.start_asleep = false;
            entry.body->setActivationState(ISLAND_SLEEPING);
        } else if (!entry.body->isStaticObject()) {
            // Forcing an immovable body active would keep it so for good --
            // Bullet only ever puts non-static bodies back to sleep -- and
            // every pair it touches in collision detection every sub-step.
            entry.body->activate(true);
        }
    }
}

/** The restitution the two shapes' materials combine to, on the pin's rule. */
btScalar combined_restitution(const btCollisionObject* a, const btCollisionObject* b) {
    const auto* left = material_of(a);
    const auto* right = material_of(b);
    if (left == nullptr || right == nullptr)
        return 0;
    return combine(std::max(left->restitution_combine, right->restitution_combine),
                   left->restitution, right->restitution);
}

/**
 * Bullet's default combine is the product of the pair on both channels;
 * which rule applies per channel is the pinned material's to state, so it
 * travels across the surface and is applied on the manifold here.
 */
bool combine_material_contact(btManifoldPoint& point, const btCollisionObjectWrapper* a,
                              int /*partIdA*/, int /*indexA*/, const btCollisionObjectWrapper* b,
                              int /*partIdB*/, int /*indexB*/) {
    // Deep overlap that exceeds the pair's incoming motion is positional
    // error. The measured Havok recovery is about 5% per 60 Hz frame,
    // capped at 1 m/s. Incoming impact contacts retain the rebound solver.
    if (point.getDistance() < 0) {
        const auto* body_a = body_entry_of(a->getCollisionObject());
        const auto* body_b = body_entry_of(b->getCollisionObject());
        PhysicsWorldState* owner = body_a ? body_a->owner_world : nullptr;
        if (body_a && body_b && owner) {
            const auto relative =
                body_a->body->getVelocityInLocalPoint(point.getPositionWorldOnA() -
                                                      body_a->body->getCenterOfMassPosition()) -
                body_b->body->getVelocityInLocalPoint(point.getPositionWorldOnB() -
                                                      body_b->body->getCenterOfMassPosition());
            SpeculativeDispatcher& dispatcher = *owner->dispatcher;
            const auto delta = dispatcher.substep_seconds;
            const auto approach = std::max(btScalar(0), -relative.dot(point.m_normalWorldOnB));
            const auto pair = pair_key(a->getCollisionObject(), b->getCollisionObject());
            const bool initial_overlap = point.getDistance() < btScalar(-0.015) &&
                                         -point.getDistance() > 2 * approach * delta;
            const bool recovering = dispatcher.recovering(pair);
            if (initial_overlap && !recovering)
                dispatcher.start_recovery(pair);
            if (initial_overlap || recovering) {
                point.m_contactPointFlags |= BT_CONTACT_FLAG_HAS_CONTACT_ERP;
                point.m_contactERP = std::min(btScalar(0.0125), delta / -point.getDistance());
            }
        }
    }
    const auto* left = material_of(a->getCollisionObject());
    const auto* right = material_of(b->getCollisionObject());
    if (left != nullptr && right != nullptr) {
        point.m_combinedFriction =
            combine(std::max(left->friction_combine, right->friction_combine), left->friction,
                    right->friction);
        // A speculative point carries no restitution: Bullet's own
        // `restitution - rel_vel - distance / dt` would spend the rebound on
        // closing the gap. Nor does the landed point that follows it while
        // the pair's Havok rebound is pending -- `schedule_landing_bounces`
        // applies that rebound in the next step, and Bullet's would bounce
        // off the landing speed first. A point born penetrating on a pair
        // with no rebound pending keeps Bullet's restitution
        // (docs/fidelity.md#physics-contract measures both).
        const auto rebound_pending = [&] {
            const PhysicsBodyState* entry = body_entry_of(a->getCollisionObject());
            const PhysicsWorldState* owner = entry ? entry->owner_world : nullptr;
            return owner && pair_has_pending_bounce(
                                *owner, pair_key(a->getCollisionObject(), b->getCollisionObject()));
        };
        point.m_combinedRestitution =
            point.getDistance() > 0 || rebound_pending()
                ? btScalar(0)
                : combined_restitution(a->getCollisionObject(), b->getCollisionObject());
    }
    return true;
}

void cache_velocities(const PhysicsWorldState& world, BodyVelocity PhysicsBodyState::* slot) {
    for_each_index(static_cast<int>(world.members.size()), [&](int index) {
        PhysicsBodyState& entry = *world.members[static_cast<std::size_t>(index)];
        if (entry.body == nullptr)
            return;
        (entry.*slot).linear = entry.body->getLinearVelocity();
        (entry.*slot).angular = entry.body->getAngularVelocity();
    });
}

void refresh_speculative_thresholds(PhysicsWorldState& world_entry, btScalar substep_seconds) {
    SpeculativeDispatcher& dispatcher = *world_entry.dispatcher;
    dispatcher.substep_seconds = substep_seconds;
    for_each_index(dispatcher.getNumManifolds(), [&](int index) {
        btPersistentManifold* manifold = dispatcher.getManifoldByIndexInternal(index);
        const auto* a = static_cast<const btCollisionObject*>(manifold->getBody0());
        const auto* b = static_cast<const btCollisionObject*>(manifold->getBody1());
        // A pair Bullet will not dispatch this sub-step keeps its threshold.
        if (!a->isActive() && !b->isActive())
            return;
        manifold->setContactBreakingThreshold(
            speculative_breaking_threshold(a, b, substep_seconds));
    });
}

/**
 * Part 2 of the contact model: before each sub-step of the step after a
 * landing, lift the pair's separating velocity back to the rebound, allowing
 * for the gravity Bullet is about to integrate over this sub-step so the
 * velocity after it is the rebound itself.
 */
void apply_active_bounces(PhysicsWorldState& world_entry, btScalar substep_seconds) {
    for (const HavokBounce& bounce : world_entry.active_bounces) {
        btRigidBody* a = bounce.body_a;
        btRigidBody* b = bounce.body_b;
        const btVector3 point_a = a->getCenterOfMassTransform() * bounce.local_point_a;
        const btVector3 point_b = b->getCenterOfMassTransform() * bounce.local_point_b;
        const btVector3 arm_a = point_a - a->getCenterOfMassPosition();
        const btVector3 arm_b = point_b - b->getCenterOfMassPosition();
        // A static or kinematic side has no inverse mass: it contributes
        // nothing here and Bullet ignores the impulse handed to it below.
        const btScalar denominator = a->computeImpulseDenominator(point_a, bounce.normal) +
                                     b->computeImpulseDenominator(point_b, bounce.normal);
        const btScalar separating = bounce.normal.dot(a->getVelocityInLocalPoint(arm_a) -
                                                      b->getVelocityInLocalPoint(arm_b));
        const btScalar target = bounce.separating_speed + bounce.gravity_into * substep_seconds;
        if (separating >= target || denominator <= 0)
            continue;
        const btScalar impulse = (target - separating) / denominator;
        a->applyImpulse(bounce.normal * impulse, arm_a);
        b->applyImpulse(-bounce.normal * impulse, arm_b);
        a->activate();
        b->activate();
    }
}

btVector3 velocity_at(const BodyVelocity& velocity, const btVector3& arm) {
    return velocity.linear + velocity.angular.cross(arm);
}

/**
 * Parts 1 and 3 of the contact model, read off one manifold Bullet just
 * refreshed: a point that reports a positive gap the pre-solve approach
 * would have crossed this sub-step is a landing Bullet's speculative
 * constraint has just performed, and it asks for a rebound in the next step.
 */
std::optional<HavokBounce> find_landing(const PhysicsWorldState& world_entry,
                                        const btPersistentManifold& manifold,
                                        btScalar substep_seconds, double step_seconds) {
    if (manifold.getNumContacts() == 0)
        return std::nullopt;
    const auto* object_a = static_cast<const btCollisionObject*>(manifold.getBody0());
    const auto* object_b = static_cast<const btCollisionObject*>(manifold.getBody1());
#if BBLITE_HAS_PHYSICS_TRIGGER
    if (is_trigger_object(object_a) || is_trigger_object(object_b))
        return std::nullopt;
#endif
    const PhysicsBodyState* entry_a = body_entry_of(object_a);
    const PhysicsBodyState* entry_b = body_entry_of(object_b);
    if (entry_a == nullptr || entry_b == nullptr)
        return std::nullopt;
    btRigidBody* body_a = entry_a->body.get();
    btRigidBody* body_b = entry_b->body.get();
    if ((body_a->isStaticOrKinematicObject() && body_b->isStaticOrKinematicObject()) ||
        pair_has_pending_bounce(world_entry, pair_key(object_a, object_b)))
        return std::nullopt;

    int landing_points = 0;
    btVector3 landing_point_a(0, 0, 0);
    btVector3 landing_point_b(0, 0, 0);
    btVector3 landing_normal(0, 0, 0);
    btScalar landing_gap = 0;
    for (int point_index = 0; point_index < manifold.getNumContacts(); ++point_index) {
        const btManifoldPoint& point = manifold.getContactPoint(point_index);
        const btScalar gap = point.getDistance();
        if (gap <= 0)
            continue;
        const btVector3& normal = point.m_normalWorldOnB;
        const btVector3 arm_a = point.getPositionWorldOnA() - body_a->getCenterOfMassPosition();
        const btVector3 arm_b = point.getPositionWorldOnB() - body_b->getCenterOfMassPosition();
        // The approach the solver saw: the pre-sub-step velocity plus this
        // sub-step's gravity, which Bullet integrates before it solves.
        const btVector3 pre_a =
            velocity_at({entry_a->substep_start.linear + gravity_of(body_a) * substep_seconds,
                         entry_a->substep_start.angular},
                        arm_a);
        const btVector3 pre_b =
            velocity_at({entry_b->substep_start.linear + gravity_of(body_b) * substep_seconds,
                         entry_b->substep_start.angular},
                        arm_b);
        const btScalar approach = -normal.dot(pre_a - pre_b);
        if (approach * substep_seconds <= gap)
            continue;
        ++landing_points;
        landing_point_a += point.getPositionWorldOnA();
        landing_point_b += point.getPositionWorldOnB();
        landing_normal += normal;
        landing_gap += gap;
    }
    if (landing_points == 0)
        return std::nullopt;
    const btScalar inverse_count = btScalar(1) / landing_points;
    landing_point_a *= inverse_count;
    landing_point_b *= inverse_count;
    landing_gap *= inverse_count;
    if (landing_normal.length2() <= 0)
        return std::nullopt;
    landing_normal.normalize();

    // Part 3: the rebound from the approach at the start of the step.
    const btVector3 start_a =
        velocity_at(entry_a->step_start, landing_point_a - body_a->getCenterOfMassPosition());
    const btVector3 start_b =
        velocity_at(entry_b->step_start, landing_point_b - body_b->getCenterOfMassPosition());
    const btScalar approach_speed = -landing_normal.dot(start_a - start_b);
    const btScalar gravity_into =
        std::max(btScalar(0), -landing_normal.dot(gravity_of(body_a) - gravity_of(body_b)));
    const btScalar restitution = combined_restitution(object_a, object_b);
    const btScalar step = static_cast<btScalar>(step_seconds);
    const btScalar before_bounce = approach_speed - gravity_into * step;
    if (restitution <= 0 || before_bounce <= 0)
        return std::nullopt;
    const btScalar separating_speed =
        restitution * btSqrt(std::max(btScalar(0), before_bounce * before_bounce -
                                                       btScalar(2) * gravity_into * landing_gap));
    if (separating_speed <= 0)
        return std::nullopt;

    HavokBounce bounce{};
    bounce.body_a = body_a;
    bounce.body_b = body_b;
    bounce.normal = landing_normal;
    bounce.local_point_a = body_a->getCenterOfMassTransform().inverse() * landing_point_a;
    bounce.local_point_b = body_b->getCenterOfMassTransform().inverse() * landing_point_b;
    bounce.separating_speed = separating_speed;
    bounce.gravity_into = gravity_into;
    return bounce;
}

/**
 * Every manifold's landing, searched on the physics workers and scheduled in
 * manifold order, once per pair: the rebound impulses of the next step apply
 * in this order, and a pair with several manifolds keeps its first landing.
 */
void schedule_landing_bounces(PhysicsWorldState& world_entry, btScalar substep_seconds,
                              double step_seconds) {
    using Landing = std::pair<int, HavokBounce>;
    // Scratch that keeps its capacity: every world steps on the one physics
    // scheduler thread, so one set serves them all. Each thread's list holds
    // the landings of the manifolds it searched, by manifold index.
    static PerThread<std::vector<Landing>> found;
    static std::vector<Landing> ordered;
    const SpeculativeDispatcher& dispatcher = *world_entry.dispatcher;
    for_each_index(dispatcher.getNumManifolds(), [&](int index) {
        if (auto landing = find_landing(world_entry, *dispatcher.getManifoldByIndexInternal(index),
                                        substep_seconds, step_seconds))
            found.local().emplace_back(index, *landing);
    });
    found.for_each([](std::vector<Landing>& landings) {
        ordered.insert(ordered.end(), landings.begin(), landings.end());
        landings.clear();
    });
    std::sort(ordered.begin(), ordered.end(),
              [](const Landing& a, const Landing& b) { return a.first < b.first; });
    for (const Landing& entry : ordered) {
        const HavokBounce& landing = entry.second;
        if (!world_entry.pending_bounce_pairs.insert(pair_key(landing.body_a, landing.body_b))
                 .second)
            continue;
        world_entry.scheduled_bounces.push_back(landing);
        world_entry.scheduled_bounce_bodies.insert(landing.body_a);
        world_entry.scheduled_bounce_bodies.insert(landing.body_b);
    }
    ordered.clear();
}

void validate_container_children(const PhysicsShapeState& root, const PhysicsShapeState& node) {
    const auto& material = leaf_material(root);
    for (const auto& child : node.children) {
        if (child->triangle_mesh) {
            throw std::runtime_error(
                "Triangle meshes nested in physics containers are not lowered.");
        }
#if BBLITE_HAS_PHYSICS_TRIGGER
        const bool trigger_mismatch = child->is_trigger != root.is_trigger;
#else
        const bool trigger_mismatch = false;
#endif
        const auto& child_material = leaf_material(*child);
        if (child_material.friction != material.friction ||
            child_material.restitution != material.restitution ||
            child_material.friction_combine != material.friction_combine ||
            child_material.restitution_combine != material.restitution_combine ||
            child->membership_mask != root.membership_mask ||
            child->collide_mask != root.collide_mask || trigger_mismatch) {
            throw std::runtime_error(
                "Physics container children require matching material, masks and trigger state.");
        }
        validate_container_children(root, *child);
    }
}

} // namespace

/**
 * Part 1 of the contact model: how far ahead of the surfaces a manifold
 * keeps its points. Bullet detects contacts at the start of a sub-step and
 * its solver integrates the sub-step's gravity before it constrains, so the
 * approach a landing can happen under is the two bodies' speed plus that
 * gravity, over the sub-step; never narrower than Bullet's own threshold for
 * the pair.
 */
btScalar speculative_breaking_threshold(const btCollisionObject* a, const btCollisionObject* b,
                                        btScalar substep_seconds) {
    const btScalar gravity =
        gravity_of(btRigidBody::upcast(a)).length() + gravity_of(btRigidBody::upcast(b)).length();
    const btScalar approach =
        (object_speed_bound(a) + object_speed_bound(b) + gravity * substep_seconds) *
        substep_seconds;
    return std::max(default_breaking_threshold(a, b), approach);
}

PhysicsWorldState& world_at(const PhysicsWorldHandle& handle) {
    if (!handle.ownership || handle.value != handle.ownership->identity || !handle.ownership->world)
        throw std::runtime_error("Physics world handle is not live.");
    return *handle.ownership;
}

PhysicsBodyState& body_at(const PhysicsBodyHandle& handle) {
    if (!handle.ownership || handle.value != handle.ownership->identity || !handle.ownership->body)
        throw std::runtime_error("Physics body handle is not live.");
    return *handle.ownership;
}

PhysicsShapeState& shape_at(const PhysicsShapeHandle& handle) {
    if (!handle.ownership || handle.value != handle.ownership->identity ||
        handle.ownership->released || !handle.ownership->shape)
        throw std::runtime_error("Physics shape handle is not live.");
    return *handle.ownership;
}

/**
 * Clamp a body to the ceiling in force for it, resolved from its world.
 * The three write-time entry points that can raise a speed all want this
 * exact pair, and the limit is a wire type in doubles that Bullet takes as
 * `btScalar` -- so the conversion lives here rather than at each call.
 */
void clamp_body_velocity(const PhysicsBodyState& entry) {
    if (entry.body == nullptr) {
        return;
    }
    const PhysicsSpeedLimit limit = body_speed_limit(entry);
    clamp_body_velocity(*entry.body, static_cast<btScalar>(limit.max_linear),
                        static_cast<btScalar>(limit.max_angular));
}

/** One place that composes a node transform with its shape's centre. */
void write_world_transform(PhysicsBodyState& entry, const PhysicsTransform& transform) {
    btTransform world(to_bt(transform.rotation), to_bt(transform.position));
    world *= entry.node_from_body;
    entry.body->setWorldTransform(world);
    entry.body->getMotionState()->setWorldTransform(world);
}

/** The other direction of that compose: the node pose a body holds now. */
PhysicsTransform read_node_transform(const PhysicsBodyState& entry) {
    btTransform transform;
    entry.body->getMotionState()->getWorldTransform(transform);
    // Bullet integrates its COM/principal-axis frame. The pin exposes the
    // node frame, so remove the body-owned transform on the way back out.
    const btTransform node = transform * entry.node_from_body.inverse();
    const btVector3 origin = node.getOrigin();
    const btQuaternion rotation = node.getRotation();
    return PhysicsTransform{
        {origin.x(), origin.y(), origin.z()},
        {rotation.x(), rotation.y(), rotation.z(), rotation.w()},
    };
}

// --- World -----------------------------------------------------------

/**
 * Bullet's default `addRigidBody` overload never pairs two immovable
 * bodies: it gives them `StaticFilter` and masks it out of their mask. A
 * scene that authors its own masks takes the explicit overload, which drops
 * that rule, so it is restated here on top of the authored masks for every
 * pair -- otherwise every pair of touching static shapes runs collision
 * detection on every sub-step.
 */
struct MotionTypeOverlapFilter final : btOverlapFilterCallback {
    bool needBroadphaseCollision(btBroadphaseProxy* proxy_a,
                                 btBroadphaseProxy* proxy_b) const override {
        if ((proxy_a->m_collisionFilterGroup & proxy_b->m_collisionFilterMask) == 0 ||
            (proxy_b->m_collisionFilterGroup & proxy_a->m_collisionFilterMask) == 0) {
            return false;
        }
        const auto* a = static_cast<const btCollisionObject*>(proxy_a->m_clientObject);
        const auto* b = static_cast<const btCollisionObject*>(proxy_b->m_clientObject);
        return !(a->isStaticOrKinematicObject() && b->isStaticOrKinematicObject());
    }
};

MotionTypeOverlapFilter& motion_type_overlap_filter() {
    static MotionTypeOverlapFilter filter;
    return filter;
}

// Bullet is a stock vcpkg port: a baseline bump can change what the two
// classes below copy from it or rely on.
static_assert(BT_BULLET_VERSION == 325,
              "Mirrored Bullet 3.25 internals: ParallelBodyPassWorld::updateAabbs copies "
              "btCollisionWorld::updateAabbs/updateSingleAabb and its synchronizeMotionStates "
              "copies btDiscreteDynamicsWorld::synchronizeMotionStates; OverlapRecoverySolver's "
              "convertContacts and solveGroupCacheFriendlySplitImpulseIterations copy "
              "btSequentialImpulseConstraintSolverMt's, and its fixed-body copies rely on "
              "btSolverBody::internalApplyImpulse skipping a body without m_originalBody. "
              "Re-diff them against the new Bullet sources before changing this version.");

/**
 * Bullet's world with its two per-body sub-step passes on the physics
 * workers. Each body's bounds and each motion state are computed on their
 * own, so the split cannot change them; the broadphase, which files the
 * bounds, still takes them one at a time in the world's object order.
 */
template <typename World> class ParallelBodyPassWorld : public World {
    std::vector<std::pair<btVector3, btVector3>> bounds_;

    bool bounds_updated(const btCollisionObject& object) const {
        return this->m_forceUpdateAllAabbs || object.isActive();
    }

public:
    using World::World;

    /** `btCollisionWorld::updateAabbs`, with each body's bounds computed in parallel. */
    void updateAabbs() override {
        const int count = this->m_collisionObjects.size();
        bounds_.resize(static_cast<std::size_t>(count));
        const btVector3 threshold(gContactBreakingThreshold, gContactBreakingThreshold,
                                  gContactBreakingThreshold);
        const bool continuous = this->getDispatchInfo().m_useContinuous;
        for_each_index(count, [&](int index) {
            const btCollisionObject& object = *this->m_collisionObjects[index];
            if (!bounds_updated(object))
                return;
            auto& [minimum, maximum] = bounds_[static_cast<std::size_t>(index)];
            object.getCollisionShape()->getAabb(object.getWorldTransform(), minimum, maximum);
            minimum -= threshold;
            maximum += threshold;
            if (continuous && object.getInternalType() == btCollisionObject::CO_RIGID_BODY &&
                !object.isStaticOrKinematicObject()) {
                btVector3 swept_minimum, swept_maximum;
                object.getCollisionShape()->getAabb(object.getInterpolationWorldTransform(),
                                                    swept_minimum, swept_maximum);
                minimum.setMin(swept_minimum - threshold);
                maximum.setMax(swept_maximum + threshold);
            }
        });
        for (int index = 0; index < count; ++index) {
            btCollisionObject* object = this->m_collisionObjects[index];
            if (!bounds_updated(*object))
                continue;
            const auto& [minimum, maximum] = bounds_[static_cast<std::size_t>(index)];
            if (object->isStaticObject() || (maximum - minimum).length2() < btScalar(1e12))
                this->getBroadphase()->setAabb(object->getBroadphaseHandle(), minimum, maximum,
                                               this->getDispatcher());
            else
                // Bullet's own overflow path: it disables the body and reports it.
                this->updateSingleAabb(object);
        }
    }

    void synchronizeMotionStates() override {
        if (this->m_synchronizeAllMotionStates) {
            World::synchronizeMotionStates();
            return;
        }
        auto& bodies = this->m_nonStaticRigidBodies;
        for_each_index(bodies.size(), [&](int index) {
            btRigidBody* body = bodies[index];
            if (body->isActive())
                this->synchronizeSingleMotionState(body);
        });
    }
};

template <typename Solver> class OverlapRecoverySolver final : public Solver {
    std::vector<const btManifoldPoint*> recovery_contacts_;
    std::shared_ptr<PhysicsSolverPhaseTimes> profile_;

    static bool needs_recovery(const btPersistentManifold& manifold) {
        for (int index = 0; index < manifold.getNumContacts(); ++index)
            if ((manifold.getContactPoint(index).m_contactPointFlags &
                 BT_CONTACT_FLAG_HAS_CONTACT_ERP) != 0)
                return true;
        return false;
    }

    void convertContacts(btPersistentManifold** manifolds, int count,
                         const btContactSolverInfo& settings) override {
        const PhysicsPhaseTimer timer(profile_ ? &profile_->contacts : nullptr);
        auto recovery_settings = settings;
        recovery_settings.m_splitImpulsePenetrationThreshold = 0;
        if constexpr (std::is_same_v<Solver, btSequentialImpulseConstraintSolverMt>) {
            if (this->m_useBatching && count > 0) {
                if (this->m_fixedBodyId < 0) {
                    this->m_fixedBodyId = this->m_tmpSolverBodyPool.size();
                    this->initSolverBody(&this->m_tmpSolverBodyPool.expand(), nullptr,
                                         settings.m_timeStep);
                }
                recovery_contacts_.clear();
                for (int index = 0; index < count; ++index) {
                    const auto& manifold = *manifolds[index];
                    if (needs_recovery(manifold))
                        for (int point = 0; point < manifold.getNumContacts(); ++point)
                            recovery_contacts_.push_back(&manifold.getContactPoint(point));
                }
                const auto order = std::less<const btManifoldPoint*>{};
                std::sort(recovery_contacts_.begin(), recovery_contacts_.end(), order);
                this->allocAllContactConstraints(manifolds, count, settings);
                this->setupBatchedContactConstraints();
                // Every contact with an immovable body names Bullet's one fixed
                // solver body, and each of its rows stores that body's zero
                // velocity change back, so the concurrent batches of a phase
                // would all write one cache line. Each batch of a phase names
                // its own copy instead; every copy is the same zero body.
                const auto& phases = this->m_batchedContactConstraints.m_phases;
                int fixed_copies = 0;
                for (int index = 0; index < phases.size(); ++index)
                    fixed_copies = std::max(fixed_copies, phases[index].end - phases[index].begin);
                const int first_fixed_copy = this->m_tmpSolverBodyPool.size();
                for (int copy = 0; copy < fixed_copies; ++copy)
                    this->initSolverBody(&this->m_tmpSolverBodyPool.expand(), nullptr,
                                         settings.m_timeStep);
                const auto& batches = this->m_batchedContactConstraints;
                const auto setup_batch = [&](int batch_index) {
                    const auto& batch = batches.m_batches[batch_index];
                    const int fixed = this->m_fixedBodyId;
                    const int copy = first_fixed_copy + batch_index % fixed_copies;
                    for (int row = batch.begin; row < batch.end; ++row) {
                        const int index = batches.m_constraintIndices[row];
                        auto& contact = this->m_tmpSolverContactConstraintPool[index];
                        if (contact.m_solverBodyIdA == fixed)
                            contact.m_solverBodyIdA = copy;
                        if (contact.m_solverBodyIdB == fixed)
                            contact.m_solverBodyIdB = copy;
                        const auto* point =
                            static_cast<const btManifoldPoint*>(contact.m_originalContactPoint);
                        const bool recovering = std::binary_search(
                            recovery_contacts_.begin(), recovery_contacts_.end(), point, order);
                        this->internalSetupContactConstraints(index, recovering ? recovery_settings
                                                                                : settings);
                    }
                };
                if (profile_) {
                    profile_->rows +=
                        static_cast<std::size_t>(this->m_tmpSolverContactConstraintPool.size());
                    profile_->batches += static_cast<std::size_t>(batches.m_batches.size());
                    profile_->phases += static_cast<std::size_t>(batches.m_phases.size());
                }
                // Warm-start impulses write solver bodies: only Bullet's disjoint
                // batches may initialize contacts concurrently.
                for (int index = 0; index < batches.m_phases.size(); ++index) {
                    const auto& phase = batches.m_phases[batches.m_phaseOrder[index]];
                    for_each_index(phase.begin, phase.end, 1, setup_batch);
                }
                return;
            }
        }
        for (int index = 0; index < count; ++index)
            btSequentialImpulseConstraintSolver::convertContacts(
                manifolds + index, 1,
                needs_recovery(*manifolds[index]) ? recovery_settings : settings);
    }

    void solveGroupCacheFriendlySplitImpulseIterations(
        btCollisionObject** bodies, int body_count, btPersistentManifold** manifolds,
        int manifold_count, btTypedConstraint** constraints, int constraint_count,
        const btContactSolverInfo& settings, btIDebugDraw* debug) override {
        const PhysicsPhaseTimer timer(profile_ ? &profile_->split : nullptr);
        if constexpr (std::is_same_v<Solver, btSequentialImpulseConstraintSolverMt>) {
            if (this->m_useBatching) {
                if (!settings.m_splitImpulse)
                    return;
                struct SplitWork final : btIParallelSumBody {
                    OverlapRecoverySolver& solver;
                    const btBatchedConstraints& batches;
                    SplitWork(OverlapRecoverySolver& owner, const btBatchedConstraints& source)
                        : solver(owner), batches(source) {}
                    btScalar sumLoop(int begin, int end) const override {
                        btScalar residual = 0;
                        for (int index = begin; index < end; ++index) {
                            const auto& batch = batches.m_batches[index];
                            residual +=
                                solver.resolveMultipleContactSplitPenetrationImpulseConstraints(
                                    batches.m_constraintIndices, batch.begin, batch.end);
                        }
                        return residual;
                    }
                } work(*this, this->m_batchedContactConstraints);
                // Use Bullet's batches without 3.25's shadowed residual, which
                // prematurely ends its split-impulse loop after one iteration.
                for (int iteration = 0; iteration < settings.m_numIterations; ++iteration) {
                    btScalar residual = 0;
                    const auto& batches = this->m_batchedContactConstraints;
                    for (int index = 0; index < batches.m_phases.size(); ++index) {
                        const int phase_index = batches.m_phaseOrder[index];
                        const auto& phase = batches.m_phases[phase_index];
                        residual += btParallelSum(phase.begin, phase.end,
                                                  batches.m_phaseGrainSize[phase_index], work);
                    }
                    if (residual <= settings.m_leastSquaresResidualThreshold)
                        break;
                }
                return;
            }
        }
        btSequentialImpulseConstraintSolver::solveGroupCacheFriendlySplitImpulseIterations(
            bodies, body_count, manifolds, manifold_count, constraints, constraint_count, settings,
            debug);
    }

    btScalar solveGroupCacheFriendlySetup(btCollisionObject** bodies, int body_count,
                                          btPersistentManifold** manifolds, int manifold_count,
                                          btTypedConstraint** constraints, int constraint_count,
                                          const btContactSolverInfo& settings,
                                          btIDebugDraw* debug) override {
        const PhysicsPhaseTimer timer(profile_ ? &profile_->setup : nullptr);
        if (profile_)
            ++profile_->calls;
        return Solver::solveGroupCacheFriendlySetup(bodies, body_count, manifolds, manifold_count,
                                                    constraints, constraint_count, settings, debug);
    }
    btScalar solveGroupCacheFriendlyIterations(btCollisionObject** bodies, int body_count,
                                               btPersistentManifold** manifolds, int manifold_count,
                                               btTypedConstraint** constraints,
                                               int constraint_count,
                                               const btContactSolverInfo& settings,
                                               btIDebugDraw* debug) override {
        const PhysicsPhaseTimer timer(profile_ ? &profile_->iterations : nullptr);
        return Solver::solveGroupCacheFriendlyIterations(bodies, body_count, manifolds,
                                                         manifold_count, constraints,
                                                         constraint_count, settings, debug);
    }
    btScalar solveGroupCacheFriendlyFinish(btCollisionObject** bodies, int count,
                                           const btContactSolverInfo& settings) override {
        const PhysicsPhaseTimer timer(profile_ ? &profile_->finish : nullptr);
        return Solver::solveGroupCacheFriendlyFinish(bodies, count, settings);
    }

public:
    explicit OverlapRecoverySolver(std::shared_ptr<PhysicsSolverPhaseTimes> profile = {})
        : profile_(std::move(profile)) {}
};

PhysicsWorldHandle physics_world_create() {
    // `gContactAddedCallback` is one process-global function pointer and the
    // assignment is idempotent.
    return physics_scheduler().run([] {
        gContactAddedCallback = combine_material_contact;

        auto owned = std::make_shared<PhysicsWorldState>();
        PhysicsWorldState& entry = *owned;
        const auto solver_profile = [&]() -> std::shared_ptr<PhysicsSolverPhaseTimes> {
            if (!physics_cpu_profile_enabled())
                return {};
            return entry.solver_profiles.emplace_back(std::make_shared<PhysicsSolverPhaseTimes>());
        };
        entry.configuration = std::make_unique<btDefaultCollisionConfiguration>();
        entry.dispatcher = std::make_unique<SpeculativeDispatcher>(entry.configuration.get());
        btGImpactCollisionAlgorithm::registerAlgorithm(entry.dispatcher.get());
        entry.broadphase = std::make_unique<btDbvtBroadphase>();
        if (physics_scheduler().thread_count() == 1)
            entry.solver =
                std::make_unique<OverlapRecoverySolver<btSequentialImpulseConstraintSolver>>(
                    solver_profile());
        else {
            entry.solver =
                std::make_unique<OverlapRecoverySolver<btSequentialImpulseConstraintSolverMt>>(
                    solver_profile());
            std::vector<std::unique_ptr<btConstraintSolver>> solvers;
            std::vector<btConstraintSolver*> pointers;
            for (int i = 0; i < physics_scheduler().thread_count(); ++i) {
                solvers.push_back(
                    std::make_unique<OverlapRecoverySolver<btSequentialImpulseConstraintSolver>>(
                        solver_profile()));
                pointers.push_back(solvers.back().get());
            }
            entry.solver_pool = std::make_unique<btConstraintSolverPoolMt>(
                pointers.data(), static_cast<int>(pointers.size()));
            for (auto& solver : solvers)
                static_cast<void>(solver.release());
        }
        const auto adopt = [&](auto world) {
            if constexpr (requires { world->times; })
                entry.profile_times = &world->times;
            entry.world = std::move(world);
        };
        if (physics_cpu_profile_enabled()) {
            std::fprintf(stderr, "[cpu][physics-scheduler] threads=%d\n",
                         physics_scheduler().thread_count());
            if (entry.solver_pool)
                adopt(std::make_unique<
                      ProfiledDynamicsWorld<ParallelBodyPassWorld<btDiscreteDynamicsWorldMt>>>(
                    entry.dispatcher.get(), entry.broadphase.get(), entry.solver_pool.get(),
                    entry.solver.get(), entry.configuration.get()));
            else
                adopt(std::make_unique<
                      ProfiledDynamicsWorld<ParallelBodyPassWorld<btDiscreteDynamicsWorld>>>(
                    entry.dispatcher.get(), entry.broadphase.get(), entry.solver.get(),
                    entry.configuration.get()));
            if (const char* pairs = std::getenv("BBLITE_PHYSICS_PAIR_PROFILE");
                pairs && pairs[0] == '1' && pairs[1] == '\0') {
                entry.dispatcher->pair_profile = std::make_unique<CollisionPairProfile>();
                entry.dispatcher->setNearCallback([](btBroadphasePair& pair,
                                                     btCollisionDispatcher& dispatcher,
                                                     const btDispatcherInfo& info) {
                    static_cast<SpeculativeDispatcher&>(dispatcher)
                        .pair_profile->process(pair, dispatcher, info);
                });
            }
        } else if (entry.solver_pool) {
            adopt(std::make_unique<ParallelBodyPassWorld<btDiscreteDynamicsWorldMt>>(
                entry.dispatcher.get(), entry.broadphase.get(), entry.solver_pool.get(),
                entry.solver.get(), entry.configuration.get()));
        } else {
            adopt(std::make_unique<ParallelBodyPassWorld<btDiscreteDynamicsWorld>>(
                entry.dispatcher.get(), entry.broadphase.get(), entry.solver.get(),
                entry.configuration.get()));
        }
        if (entry.solver_pool)
            entry.world->getSolverInfo().m_solverMode |=
                SOLVER_INTERLEAVE_CONTACT_AND_FRICTION_CONSTRAINTS;
        entry.world->getPairCache()->setOverlapFilterCallback(&motion_type_overlap_filter());
        return PhysicsWorldHandle{owned->identity, std::move(owned)};
    });
}

void physics_world_set_gravity(PhysicsWorldHandle world, std::array<double, 3> gravity) {
    world_at(world).world->setGravity(to_bt(gravity));
}

#if BBLITE_HAS_PHYSICS_FLOATING_ORIGIN
PhysicsSpeedLimit physics_world_get_speed_limit(PhysicsWorldHandle world) {
    const PhysicsWorldState& entry = world_at(world);
    return PhysicsSpeedLimit{static_cast<double>(entry.max_linear_speed),
                             static_cast<double>(entry.max_angular_speed)};
}

void physics_world_set_speed_limit(PhysicsWorldHandle world, double max_linear,
                                   double max_angular) {
    PhysicsWorldState& entry = world_at(world);
    entry.max_linear_speed = static_cast<btScalar>(max_linear);
    entry.max_angular_speed = static_cast<btScalar>(max_angular);
}
#endif

void PhysicsWorldState::admit(const std::shared_ptr<PhysicsBodyState>& body) {
    const auto position = std::lower_bound(
        members.begin(), members.end(), body->identity,
        [](const auto& member, std::uint32_t identity) { return member->identity < identity; });
    members.insert(position, body);
#if BBLITE_HAS_PHYSICS_TRIGGER
    if (body->shape && body->shape->is_trigger)
        ++trigger_body_count;
#endif
    body->owner_world = this;
}

void PhysicsWorldState::evict(PhysicsBodyState& member) {
    leave(member);
    // A removed body can die immediately. Retire every cached raw bounce
    // pointer before dropping the world's owning reference.
    const auto involves = [&](const HavokBounce& bounce) {
        return bounce.body_a == member.body.get() || bounce.body_b == member.body.get();
    };
    std::erase_if(scheduled_bounces, involves);
    std::erase_if(active_bounces, involves);
    index_pending_bounces(*this);
#if BBLITE_HAS_PHYSICS_TRIGGER
    if (member.shape && member.shape->is_trigger)
        --trigger_body_count;
#endif
    std::erase_if(members, [&](const auto& owned) { return owned.get() == &member; });
#if BBLITE_HAS_PHYSICS_CONSTRAINTS
    sync_constraint_membership(*this);
#endif
}

void physics_world_add_body(PhysicsWorldHandle world, PhysicsBodyHandle body, bool start_asleep) {
    auto& entry = body_at(body);
    auto& target = world_at(world);
    if (entry.owner_world != &target) {
        if (entry.owner_world)
            entry.owner_world->evict(entry);
        target.admit(body.ownership);
    }
    entry.start_asleep = start_asleep;
    mark_body_dirty(entry);
}

void physics_world_remove_body(PhysicsWorldHandle world, PhysicsBodyHandle body) {
    auto& entry = body_at(body);
    if (entry.owner_world != nullptr && entry.owner_world == world.ownership.get())
        world_at(world).evict(entry);
}

void physics_world_release(PhysicsWorldHandle world) {
    if (!world.ownership || world.ownership->identity != world.value) {
        throw std::runtime_error("Invalid physics world handle.");
    }
    world.ownership->close();
}

bool physics_cpu_profile_enabled() {
    static const bool enabled = [] {
        const char* value = std::getenv("BBLITE_CPU_PROFILE");
        return value && value[0] == '1' && value[1] == '\0';
    }();
    return enabled;
}

void physics_world_step(PhysicsWorldHandle world, double seconds) {
#if BBLITE_PHYSICS_VIEWER
    require_runtime_execution("a physics step");
#endif
    physics_scheduler().run([&] {
        PhysicsWorldState& entry = world_at(world);
        const bool cpu_profile = physics_cpu_profile_enabled();
        using ProfileClock = std::chrono::steady_clock;
        if (entry.profile_times)
            *entry.profile_times = {};
        for (auto& profile : entry.solver_profiles)
            *profile = {};
        if (entry.dispatcher->pair_profile)
            entry.dispatcher->pair_profile->reset();
        const auto profile_start = cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};
        int pending_readds = 0;
        if (cpu_profile) {
            for (const auto& member : entry.members) {
                if (member->needs_readd) {
                    ++pending_readds;
                }
            }
        }
        for (const auto& member : entry.members) {
            if (member->shape && !member->shape->children.empty()) {
                validate_container_children(*member->shape, *member->shape);
            }
        }
        flush_pending_readds(entry);
#if BBLITE_HAS_PHYSICS_CONSTRAINTS
        sync_constraint_membership(entry);
#endif
        // An impulse is clamped at its write below. This pass also covers any
        // velocity written by another reached body operation before this step.
        clamp_world_velocities(entry);
        const auto flush_end = cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};

        // The pin runs ONE `HP_World_Step` per frame and says so: "The clamp is
        // intentionally *not* a substepping loop: Lite runs a single fixed step
        // per frame." What Havok does inside that call is Havok's, and it is
        // measured above: fixed 1/240 s sub-steps, as many as the step holds.
        // Bullet takes the same sub-steps here, each an ordinary full step of
        // its own (`maxSubSteps` 0 disables its accumulator and interpolation),
        // so the two integrators walk the same grid.
        const int substeps =
            std::max(1, static_cast<int>(std::lround(seconds / havok_substep_seconds)));
        const btScalar substep_seconds = static_cast<btScalar>(seconds / substeps);
#if BBLITE_HAS_PHYSICS_CONSTRAINTS
        const btScalar step_ratio =
            btMin(btScalar(1), substep_seconds / static_cast<btScalar>(havok_substep_seconds));
        for (auto& joint : entry.hinges) {
            if (joint.attached && joint.kind == PhysicsWorldState::Hinge::Kind::radial)
                static_cast<RadialDistanceConstraint&>(*joint.joint)
                    .begin_frame(step_ratio * step_ratio);
        }
#endif
        cache_velocities(entry, &PhysicsBodyState::step_start);
        // The landings of the previous step rebound during this one; the active
        // list is emptied below once they have, so the swap leaves the schedule
        // empty for this step's landings.
        entry.active_bounces.swap(entry.scheduled_bounces);
        entry.scheduled_bounce_bodies.clear();
        double prepare_ms = 0, bullet_ms = 0, bounce_ms = 0;
        for (int i = 0; i < substeps; ++i) {
            const auto prepare_start =
                cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};
            refresh_speculative_thresholds(entry, substep_seconds);
            apply_active_bounces(entry, substep_seconds);
            cache_velocities(entry, &PhysicsBodyState::substep_start);
            const auto bullet_start =
                cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};
            entry.world->stepSimulation(substep_seconds, 0, substep_seconds);
            const auto bounce_start =
                cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};
            schedule_landing_bounces(entry, substep_seconds, seconds);
            if (cpu_profile) {
                prepare_ms +=
                    std::chrono::duration<double, std::milli>(bullet_start - prepare_start).count();
                bullet_ms +=
                    std::chrono::duration<double, std::milli>(bounce_start - bullet_start).count();
                bounce_ms +=
                    std::chrono::duration<double, std::milli>(ProfileClock::now() - bounce_start)
                        .count();
            }
        }
        const auto post_start = cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};
        for (const auto& bounce : entry.active_bounces) {
            entry.pending_bounce_pairs.erase(pair_key(bounce.body_a, bounce.body_b));
        }
        entry.active_bounces.clear();
        if (auto& recovering = entry.dispatcher->recovering_overlaps; !recovering.empty()) {
            for (auto& [pair, present] : recovering) {
                static_cast<void>(pair);
                present = false;
            }
            for (int i = 0; i < entry.dispatcher->getNumManifolds(); ++i) {
                auto* manifold = entry.dispatcher->getManifoldByIndexInternal(i);
                const auto found = recovering.find(
                    pair_key(static_cast<const btCollisionObject*>(manifold->getBody0()),
                             static_cast<const btCollisionObject*>(manifold->getBody1())));
                if (found == recovering.end())
                    continue;
                for (int p = 0; p < manifold->getNumContacts(); ++p) {
                    if (manifold->getContactPoint(p).getDistance() < 0) {
                        found->second = true;
                        break;
                    }
                }
                if (!found->second) {
                    for (int p = 0; p < manifold->getNumContacts(); ++p)
                        manifold->getContactPoint(p).m_contactPointFlags &=
                            ~BT_CONTACT_FLAG_HAS_CONTACT_ERP;
                }
            }
            std::erase_if(recovering, [](const auto& pair) { return !pair.second; });
        }
        // Contacts can add velocity inside Bullet's solver. Havok's body limits
        // remain invariant after a step, so make that invariant observable here
        // too before transforms and counters are read.
        clamp_world_velocities(entry);
        collect_collision_events(entry);
#if BBLITE_HAS_PHYSICS_TRIGGER
        collect_trigger_events(entry);
#endif
        const auto stabilize_start = cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};
        const int stabilized_bodies = stabilize_contacting_bodies(entry, seconds);
        entry.stabilized_total += static_cast<std::uint64_t>(stabilized_bodies);
        const auto solver_end = cpu_profile ? ProfileClock::now() : ProfileClock::time_point{};

        if (cpu_profile) {
            static std::uint64_t profile_step = 0;
            if (profile_step % 30 == 0 || pending_readds > 0) {
                int dynamic_bodies = 0;
                int active_dynamic_bodies = 0;
                int moving_bodies = 0;
                double maximum_linear_speed = 0.0;
                double maximum_angular_speed = 0.0;
                double squared_speed_sum = 0.0;
                const btDiscreteDynamicsWorld& stepped = *entry.world;
                for (int i = 0; i < stepped.getNumCollisionObjects(); ++i) {
                    const btCollisionObject* object = stepped.getCollisionObjectArray()[i];
                    if (!object->isStaticOrKinematicObject()) {
                        ++dynamic_bodies;
                        if (object->isActive()) {
                            ++active_dynamic_bodies;
                        }
                        const auto* rigid_body = btRigidBody::upcast(object);
                        if (rigid_body != nullptr) {
                            const double linear_speed =
                                static_cast<double>(rigid_body->getLinearVelocity().length());
                            const double angular_speed =
                                static_cast<double>(rigid_body->getAngularVelocity().length());
                            maximum_linear_speed = std::max(maximum_linear_speed, linear_speed);
                            maximum_angular_speed = std::max(maximum_angular_speed, angular_speed);
                            squared_speed_sum += linear_speed * linear_speed;
                            if (linear_speed > 0.01 || angular_speed > 0.01) {
                                ++moving_bodies;
                            }
                        }
                    }
                }
                const double flush_ms =
                    std::chrono::duration<double, std::milli>(flush_end - profile_start).count();
                const double solver_ms =
                    std::chrono::duration<double, std::milli>(solver_end - flush_end).count();
                std::fprintf(
                    stderr,
                    "[cpu][physics] step=%llu bodies=%d dynamic=%d "
                    "active_dynamic=%d "
                    "moving=%d max_linear=%.3f max_angular=%.3f rms_linear=%.3f "
                    "manifolds=%d stabilized_total=%llu pending_readds=%d "
                    "flush_ms=%.3f solver_ms=%.3f prepare_ms=%.3f bullet_ms=%.3f bounce_ms=%.3f post_ms=%.3f stabilize_ms=%.3f\n",
                    static_cast<unsigned long long>(profile_step), stepped.getNumCollisionObjects(),
                    dynamic_bodies, active_dynamic_bodies, moving_bodies, maximum_linear_speed,
                    maximum_angular_speed,
                    dynamic_bodies > 0
                        ? std::sqrt(squared_speed_sum / static_cast<double>(dynamic_bodies))
                        : 0.0,
                    entry.dispatcher->getNumManifolds(),
                    static_cast<unsigned long long>(entry.stabilized_total), pending_readds,
                    flush_ms, solver_ms, prepare_ms, bullet_ms, bounce_ms,
                    std::chrono::duration<double, std::milli>(stabilize_start - post_start).count(),
                    std::chrono::duration<double, std::milli>(solver_end - stabilize_start)
                        .count());
                if (entry.profile_times) {
                    const auto& t = *entry.profile_times;
                    std::fprintf(
                        stderr,
                        "[cpu][bullet] step=%llu collision_ms=%.3f aabbs_ms=%.3f broadphase_ms=%.3f constraints_ms=%.3f islands_ms=%.3f predict_ms=%.3f integrate_ms=%.3f activate_ms=%.3f synchronize_ms=%.3f\n",
                        static_cast<unsigned long long>(profile_step), t.collision, t.aabbs,
                        t.broadphase, t.constraints, t.islands, t.predict, t.integrate, t.activate,
                        t.synchronize);
                }
                if (!entry.solver_profiles.empty()) {
                    PhysicsSolverPhaseTimes total;
                    for (const auto& sample : entry.solver_profiles) {
                        total.setup += sample->setup;
                        total.contacts += sample->contacts;
                        total.iterations += sample->iterations;
                        total.split += sample->split;
                        total.finish += sample->finish;
                        total.calls += sample->calls;
                        total.rows += sample->rows;
                        total.batches += sample->batches;
                        total.phases += sample->phases;
                    }
                    std::fprintf(
                        stderr,
                        "[cpu][solver] step=%llu setup_ms=%.3f contacts_ms=%.3f split_ms=%.3f iterations_ms=%.3f finish_ms=%.3f calls=%zu rows=%zu batches=%zu phases=%zu\n",
                        static_cast<unsigned long long>(profile_step), total.setup, total.contacts,
                        total.split, total.iterations, total.finish, total.calls, total.rows,
                        total.batches, total.phases);
                }
                if (entry.dispatcher->pair_profile)
                    entry.dispatcher->pair_profile->write(
                        static_cast<unsigned long long>(profile_step));
            }
            ++profile_step;
        }

        // The trajectory instrument. A substituted solver cannot be gated by
        // MAD against a Havok golden at a moving pose, so what grades it is the
        // pose it produces per step. Read once: this is a per-frame path, and
        // `getenv` takes a lock and scans the environment block.
        static const bool trace = std::getenv("BBLITE_PHYSICS_TRACE") != nullptr;
        if (trace) {
            static int step_index = 0;
#if BBLITE_HAS_PHYSICS_TRIGGER
            // A trigger event carries no pixels — the pin's own handler for it
            // writes a dataset flag, which erases — so the trace is the only
            // place its two edges are observable at all.
            for (const PhysicsTriggerEvent& event : entry.trigger_events) {
                std::fprintf(stderr, "[physics] step %d trigger %s\n", step_index,
                             event.type == PhysicsTriggerEventType::entered ? "ENTERED" : "EXITED");
            }
#endif
            const btDiscreteDynamicsWorld& stepped = *entry.world;
            for (int i = 0; i < stepped.getNumCollisionObjects(); ++i) {
                const btVector3 origin =
                    stepped.getCollisionObjectArray()[i]->getWorldTransform().getOrigin();
                std::fprintf(stderr, "[physics] step %d dt %.9f body %d pos %.9f %.9f %.9f\n",
                             step_index, seconds, i, static_cast<double>(origin.x()),
                             static_cast<double>(origin.y()), static_cast<double>(origin.z()));
                const auto rotation =
                    stepped.getCollisionObjectArray()[i]->getWorldTransform().getRotation();
                std::fprintf(stderr,
                             "[physics-rotation] step %d body %d quat %.9f %.9f %.9f %.9f\n",
                             step_index, i, static_cast<double>(rotation.x()),
                             static_cast<double>(rotation.y()), static_cast<double>(rotation.z()),
                             static_cast<double>(rotation.w()));
            }
            ++step_index;
        }
    });
}

const std::vector<PhysicsCollisionEvent>&
physics_world_collision_events(const PhysicsWorldHandle& world) {
    return world_at(world).collision_events;
}

#if BBLITE_HAS_PHYSICS_TRIGGER
const std::vector<PhysicsTriggerEvent>&
physics_world_trigger_events(const PhysicsWorldHandle& world) {
    return world_at(world).trigger_events;
}
#endif

} // namespace bbl::pal
