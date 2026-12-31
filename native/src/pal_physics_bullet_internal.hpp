#pragma once

/**
 * Shared Bullet PAL state and helpers across the split `pal_physics_bullet*.cpp`
 * translation units (core world/step, constraints, queries, shapes, bodies).
 */

#include <bblite/features/has_physics_character.hpp>
#include <bblite/features/has_physics_constraints.hpp>
#include <bblite/features/has_physics_heightfield.hpp>
#include <bblite/features/has_physics_trigger.hpp>
#include <bblite/features/physics_viewer.hpp>

#include "bblite/pal_physics.hpp"
#include "pal_handle_identity.hpp"
#include "pal_physics_profile.hpp"
#include "pal_physics_scheduler.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <btBulletDynamicsCommon.h>
#include <BulletCollision/CollisionDispatch/btCollisionDispatcherMt.h>
#include <BulletDynamics/ConstraintSolver/btSequentialImpulseConstraintSolverMt.h>
#include <BulletDynamics/Dynamics/btDiscreteDynamicsWorldMt.h>
#include <BulletCollision/CollisionShapes/btTriangleIndexVertexArray.h>
#include <BulletCollision/Gimpact/btGImpactShape.h>
#if BBLITE_PHYSICS_VIEWER
#include <bblite/pal_physics_debug.hpp>
#endif

namespace bbl::pal {

/**
 * Bullet's own convex margin, not a value chosen here. A degenerate box axis
 * is grown to it in `physics_shape_create_box`; nothing else in this file
 * touches a shape's margin, because Bullet's per-shape margin is not one
 * convention — a `btSphereShape`'s margin IS its radius, so a single value
 * applied across shape kinds moves surfaces rather than aligning them.
 */
inline constexpr btScalar convex_margin = CONVEX_DISTANCE_MARGIN;

/**
 * Havok's `HP_World_Step(dt)` integrates in fixed 1/240 s sub-steps, as many
 * as the step holds, and Bullet's semi-implicit Euler step is the same
 * integrator, so it walks the same grid here. The measurement behind this
 * and the contact model below is docs/fidelity.md#physics-contract.
 */
inline constexpr double havok_substep_seconds = 1.0 / 240.0;

/**
 * Havok damps by `v *= 1 - d·δ` per sub-step where Bullet damps by
 * `v *= (1 - d)^δ`; this is the Bullet coefficient with the same per-sub-step
 * factor. At Havok's default angular 0.1 the two differ by 5% per second.
 */
inline btScalar havok_damping(btScalar havok) {
    return btScalar(1) -
           static_cast<btScalar>(std::pow(1.0 - static_cast<double>(havok) * havok_substep_seconds,
                                          1.0 / havok_substep_seconds));
}

/**
 * `HP_World_GetSpeedLimit` on the reached Havok world reports these default
 * body-speed limits. Havok applies them as part of an impulse write (the
 * boombox shard is exactly 100 rad/s before its first step), whereas Bullet
 * has no finite rigid-body speed limit of its own. Keep the substitution at
 * the PAL boundary instead of changing the demo's impulse.
 */
inline constexpr btScalar default_max_linear_speed = btScalar(200);
inline constexpr btScalar default_max_angular_speed = btScalar(100);
inline constexpr btScalar default_linear_damping = btScalar(0);
inline constexpr btScalar default_angular_damping = btScalar(0.1);

/**
 * Havok's resting-contact solver converges the reached shard trace to exact
 * zero: its last two movers are at 0.301/1.982 (linear/angular) after 150
 * steps, 0.019/0.215 after 180, and zero by 240. Bullet otherwise leaves a
 * small contact-jitter tail for roughly twice as long. Stabilize only bodies
 * which stay below that late-motion envelope while touching another body;
 * free bodies retain their velocity and any later contact or impulse wakes a
 * stabilized body through Bullet's ordinary island activation.
 */
inline constexpr btScalar contact_rest_linear_speed = btScalar(0.3);
inline constexpr btScalar contact_rest_angular_speed = btScalar(2.0);
inline constexpr double contact_rest_seconds = 0.25;

/** The friction and restitution a shape carries until a material is set. */
struct ShapeMaterial {
    btScalar friction = btScalar(0.5);
    btScalar restitution = 0;
    PhysicsMaterialCombine friction_combine = PhysicsMaterialCombine::geometric_mean;
    PhysicsMaterialCombine restitution_combine = PhysicsMaterialCombine::geometric_mean;
};

struct HullDerivation;

struct PhysicsShapeState {
    const std::uint32_t identity = next_handle_identity<PhysicsShapeState, 0x7fffffffu>();
#if BBLITE_PHYSICS_VIEWER
    PhysicsDebugShapeDescriptor debug_descriptor;
#endif
    std::vector<PhysicsBodyState*> users;
    std::vector<std::shared_ptr<PhysicsShapeState>> children;
    std::size_t container_parents = 0;
    bool released = false;
    /**
     * The triangle soup a `btBvhTriangleMeshShape` indexes: the pin's own
     * vertex list and index triples, held once and addressed in place
     * through `triangle_mesh`, the interface Bullet's shapes keep a raw
     * pointer into. Owned here and declared BEFORE the shapes: members
     * destroy in reverse declaration order, which puts the shapes' death
     * first. Empty for every other shape kind.
     */
    std::vector<btScalar> triangle_vertices;
    std::vector<int> triangle_indices;
    std::unique_ptr<btTriangleIndexVertexArray> triangle_mesh;
    std::vector<std::unique_ptr<btCollisionShape>> child_instances;
    std::unique_ptr<btCollisionShape> shape;
    // Dynamic users retain a GImpact view of the same triangles. Static
    // users keep their BVH and its existing query/contact behavior.
    std::unique_ptr<btGImpactMeshShape> moving_mesh;
#if BBLITE_HAS_PHYSICS_HEIGHTFIELD
    bool heightfield = false;
#endif
    /**
     * Transform from Bullet's centre-of-mass/principal-axis body frame into
     * the node-local frame the pin exposes. A primitive contributes its
     * authored centre; a convex hull contributes its computed centre and
     * inertia orientation.
     */
    btTransform node_from_body{btTransform::getIdentity()};
#if BBLITE_HAS_PHYSICS_CHARACTER
    /** The capsule endpoint the pin's support map prefers on a tie. */
    std::optional<btVector3> capsule_first_endpoint;
#endif
    std::optional<double> authored_box_volume;
    /** A convex hull's derivation, shared with every hull built from the same points. */
    std::shared_ptr<const HullDerivation> hull_derivation;
    PhysicsMassProperties mass_properties{};
    bool has_exact_mass_properties = false;
    ShapeMaterial material{};
    std::uint32_t membership_mask = 0xffffffffu;
    std::uint32_t collide_mask = 0xffffffffu;
#if BBLITE_HAS_PHYSICS_TRIGGER
    /**
     * `HP_Shape_SetTrigger`. Havok flags the SHAPE; Bullet's equivalent --
     * `CF_NO_CONTACT_RESPONSE` -- is a property of the collision object, so
     * the flag is recorded here and applied to whichever bodies wear the
     * shape.
     */
    bool is_trigger = false;
#endif
    void clear_storage() {
        moving_mesh.reset();
        shape.reset();
        child_instances.clear();
        for (const auto& child : children) {
            --child->container_parents;
            child->release_if_unused();
        }
        children.clear();
        triangle_mesh.reset();
        triangle_vertices.clear();
        triangle_indices.clear();
    }
    void release_if_unused() {
        if (released && users.empty() && container_parents == 0)
            clear_storage();
    }
    ~PhysicsShapeState() { clear_storage(); }
};

/** A body's linear and angular velocity at one instant. */
struct BodyVelocity {
    btVector3 linear{0, 0, 0};
    btVector3 angular{0, 0, 0};
};

struct PhysicsBodyState {
    const std::uint32_t identity = next_handle_identity<PhysicsBodyState, 0x7fffffffu>();
    // Members destroy in reverse declaration order: the rigid body must die
    // before the motion state pointer it references.
    std::unique_ptr<btDefaultMotionState> motion_state;
    /**
     * The geometry this body wears when its centre of mass is not the
     * shape's own. Bullet centres a collision shape on the body origin and
     * integrates that origin as the centre of mass, so an authored centre
     * moves the geometry the other way — which needs a per-body child
     * transform the shared shape record cannot carry. Null for every body
     * that keeps the shape's centre, and declared before `body` for the
     * same reason `motion_state` is.
     */
    std::unique_ptr<btCompoundShape> mass_frame_shape;
    /**
     * Two constants of the geometry this body is wearing right now -- the
     * compound above when there is one, the shared shape otherwise: its
     * angular motion disc, and its share of a manifold's default breaking
     * threshold. Bullet recomputes each through a virtual bounding-sphere
     * evaluation on every read and both are read per pair per sub-step, so
     * they are written by `set_body_collision_shape` -- the one writer of
     * the body's collision shape -- rather than derived at each read.
     */
    btScalar motion_disc = 0;
    btScalar contact_breaking_threshold = 0;
    std::unique_ptr<btRigidBody> body;
    btTransform node_from_body{btTransform::getIdentity()};
    /**
     * The world this body is a member of, or null. Only the world writes it
     * (`PhysicsWorldState::admit`, and `leave` for `evict` and `close`), and it clears it on
     * every member before it closes or dies, so a set pointer is a live,
     * open world. The contact callback reads it per contact point on every
     * physics worker, where a reference count would make them all contend.
     */
    PhysicsWorldState* owner_world = nullptr;
    bool start_asleep = false;
    bool in_world = false;
    /**
     * Set whenever a write invalidates what `addRigidBody` recorded, and
     * flushed by the next step. See `flush_pending_readds`.
     */
    bool needs_readd = false;
    bool contacting = false;
    double contact_quiet_seconds = 0.0;
    /**
     * The node transform the pin last wrote. `createPhysicsBody` writes it
     * before `setPhysicsBodyShape` runs, so the shape's own centre offset is
     * not known yet; re-applying this when the shape arrives is what puts
     * the body where the pin asked for it.
     */
    PhysicsTransform requested{};
    std::shared_ptr<PhysicsShapeState> shape;
    bool collision_events_enabled = false;
    /**
     * The velocity at the start of the current `HP_World_Step` -- Havok's
     * approach speed `v_a` -- and at the start of the current sub-step, which
     * the landing test reads back once Bullet's solver has run.
     */
    BodyVelocity step_start{};
    BodyVelocity substep_start{};
    ~PhysicsBodyState() {
        body.reset();
        mass_frame_shape.reset();
        if (shape) {
            std::erase(shape->users, this);
            shape->release_if_unused();
        }
    }
};

/**
 * One scheduled Havok rebound between two bodies, along Bullet's normal on
 * B (it points from B towards A): A is pushed along it and B against it,
 * and a static side simply ignores its impulse.
 */
struct HavokBounce {
    btRigidBody* body_a = nullptr;
    btRigidBody* body_b = nullptr;
    btVector3 local_point_a{0, 0, 0};
    btVector3 local_point_b{0, 0, 0};
    btVector3 normal{0, 1, 0};
    btScalar separating_speed = 0;
    btScalar gravity_into = 0;
};

btScalar speculative_breaking_threshold(const btCollisionObject* a, const btCollisionObject* b,
                                        btScalar substep_seconds);

/**
 * One value per physics thread (`btGetCurrentThreadIndex`), each on its own
 * cache line, for the workers of one parallel pass to write concurrently.
 */
template <typename T> class PerThread {
    struct Slot {
        alignas(64) T value;
    };
    std::vector<Slot> slots_ = std::vector<Slot>(BT_MAX_THREAD_COUNT);

public:
    T& local() { return slots_.at(btGetCurrentThreadIndex()).value; }
    const T& local() const { return slots_.at(btGetCurrentThreadIndex()).value; }
    template <typename Visit> void for_each(const Visit& visit) {
        for (Slot& slot : slots_)
            visit(slot.value);
    }
};

/**
 * The dispatcher that hands every new manifold its speculative threshold;
 * the manifolds already alive are refreshed before each sub-step.
 */
class SpeculativeDispatcher final : public btCollisionDispatcherMt {
    /**
     * Pairs whose deep overlap began during the current dispatch, one list
     * per physics thread. A pair is dispatched on one thread, so its own
     * thread's list is the only one its later points need to consult, and
     * `recovering_overlaps` stays read-only while workers read it.
     */
    PerThread<std::vector<std::uint64_t>> recovery_started_;

public:
    using btCollisionDispatcherMt::btCollisionDispatcherMt;
    btScalar substep_seconds = static_cast<btScalar>(havok_substep_seconds);
    std::unique_ptr<CollisionPairProfile> pair_profile;
    /**
     * Pairs recovering from a deep overlap (`combine_material_contact`), and
     * whether a penetrating point was seen on them this step.
     */
    std::unordered_map<std::uint64_t, bool> recovering_overlaps;

    bool recovering(std::uint64_t pair) const {
        // A pair's points arrive consecutively on its one thread, so a pair
        // that started recovering in this dispatch is nearly always the last
        // one its thread's list took.
        const auto& started = recovery_started_.local();
        return (!started.empty() && started.back() == pair) || recovering_overlaps.contains(pair) ||
               std::find(started.begin(), started.end(), pair) != started.end();
    }
    void start_recovery(std::uint64_t pair) { recovery_started_.local().push_back(pair); }

    btPersistentManifold* getNewManifold(const btCollisionObject* a,
                                         const btCollisionObject* b) override {
        btPersistentManifold* manifold = btCollisionDispatcherMt::getNewManifold(a, b);
        manifold->setContactBreakingThreshold(
            speculative_breaking_threshold(a, b, substep_seconds));
        return manifold;
    }

    void dispatchAllCollisionPairs(btOverlappingPairCache* pairs, const btDispatcherInfo& info,
                                   btDispatcher* dispatcher) override {
        if (physics_scheduler().thread_count() == 1)
            btCollisionDispatcher::dispatchAllCollisionPairs(pairs, info, dispatcher);
        else
            btCollisionDispatcherMt::dispatchAllCollisionPairs(pairs, info, dispatcher);
        recovery_started_.for_each([&](std::vector<std::uint64_t>& started) {
            for (const std::uint64_t pair : started)
                recovering_overlaps.try_emplace(pair, true);
            started.clear();
        });
    }
};

struct PhysicsWorldState {
    const std::uint32_t identity = next_handle_identity<PhysicsWorldState, 0x7fffffffu>();
    std::unique_ptr<btDefaultCollisionConfiguration> configuration;
    std::unique_ptr<SpeculativeDispatcher> dispatcher;
    std::unique_ptr<btBroadphaseInterface> broadphase;
    std::unique_ptr<btSequentialImpulseConstraintSolver> solver;
    std::unique_ptr<btConstraintSolverPoolMt> solver_pool;
    std::unique_ptr<btDiscreteDynamicsWorld> world;
    PhysicsWorldPhaseTimes* profile_times = nullptr;
    std::vector<std::shared_ptr<PhysicsSolverPhaseTimes>> solver_profiles;
    // Includes pending additions. Sorted handle order preserves the solver's
    // insertion order when bodies migrate between floating-origin regions.
    std::vector<std::shared_ptr<PhysicsBodyState>> members;
#if BBLITE_HAS_PHYSICS_CONSTRAINTS
    struct Hinge {
        std::shared_ptr<PhysicsBodyState> parent;
        std::shared_ptr<PhysicsBodyState> child;
        std::unique_ptr<btTypedConstraint> joint;
        btTransform parent_anchor;
        btTransform child_anchor;
        btTransform parent_mass_frame;
        btTransform child_mass_frame;
        bool collisions = false;
        bool attached = false;
        enum class Kind { hinge, six_dof, radial };
        Kind kind = Kind::hinge;
        std::uint32_t identity = 0;
    };
    std::vector<Hinge> hinges;
#endif
    std::uint64_t stabilized_total = 0;
    /** The step's touching pairs, each as the event it reported. */
    std::unordered_map<std::uint64_t, PhysicsCollisionEvent> previous_contacts;
    std::vector<PhysicsCollisionEvent> collision_events;
#if BBLITE_HAS_PHYSICS_TRIGGER
    std::size_t trigger_body_count = 0;
    /**
     * The trigger pairs that overlapped at the end of the previous step.
     * Havok reports an ENTERED and an EXITED edge; Bullet reports the
     * overlap state, so the edges come from the difference between two
     * consecutive states -- the same shape `previous_contacts` above gives
     * the collision stream.
     */
    std::unordered_set<std::uint64_t> previous_triggers;
    /**
     * Scratch for the current step's pairs, kept here rather than built
     * per call: a default-constructed `unordered_set` allocates its
     * sentinel on the Microsoft STL, so a fresh one every step is one
     * malloc and one free per world per step even with no trigger in the
     * scene. Swapped with `previous_triggers` and cleared, both tables'
     * buckets survive the frame.
     */
    std::unordered_set<std::uint64_t> current_triggers;

    std::vector<PhysicsTriggerEvent> trigger_events;
#endif
    /**
     * Rebounds scheduled by this step's landings, applied through every
     * sub-step of the next one.
     */
    std::vector<HavokBounce> scheduled_bounces;
    std::vector<HavokBounce> active_bounces;
    std::unordered_set<std::uint64_t> pending_bounce_pairs;
    std::unordered_set<const btRigidBody*> scheduled_bounce_bodies;
    /**
     * `HP_World_GetSpeedLimit` / `HP_World_SetSpeedLimit`. Havok keeps the
     * ceiling on the world, and the floating-origin module reads one
     * world's onto another, so it lives here rather than as a file-scope
     * constant. Seeded with the reached Havok world's own defaults above.
     */
    btScalar max_linear_speed = default_max_linear_speed;
    btScalar max_angular_speed = default_max_angular_speed;
    ~PhysicsWorldState() { close(); }
    /** Make `body`, which belongs to no world, a member; Bullet takes it at the next step. */
    void admit(const std::shared_ptr<PhysicsBodyState>& body);
    /** Take a member out of this world and out of Bullet's. */
    void evict(PhysicsBodyState& member);
    /** Take `member` out of Bullet's world and clear its membership: `evict` and `close` share it. */
    void leave(PhysicsBodyState& member) {
        if (member.in_world && world)
            world->removeRigidBody(member.body.get());
        member.in_world = false;
        member.needs_readd = false;
        member.owner_world = nullptr;
    }
    void close() {
#if BBLITE_HAS_PHYSICS_CONSTRAINTS
        for (auto& hinge : hinges) {
            if (hinge.attached && world)
                world->removeConstraint(hinge.joint.get());
        }
        hinges.clear();
#endif
        for (const auto& member : members)
            leave(*member);
        std::vector<std::shared_ptr<PhysicsBodyState>>().swap(members);
        world.reset();
        profile_times = nullptr;
        solver_pool.reset();
        solver.reset();
        broadphase.reset();
        dispatcher.reset();
        configuration.reset();
        previous_contacts.clear();
        collision_events.clear();
#if BBLITE_HAS_PHYSICS_TRIGGER
        trigger_body_count = 0;
        previous_triggers.clear();
        current_triggers.clear();
        trigger_events.clear();
#endif
        scheduled_bounces.clear();
        active_bounces.clear();
        pending_bounce_pairs.clear();
        scheduled_bounce_bodies.clear();
    }
};

/** The tracked body behind a collision object; every object in a world is one. */
inline PhysicsBodyState* body_entry_of(const btCollisionObject* object) {
    const btRigidBody* body = btRigidBody::upcast(object);
    if (!body)
        return nullptr;
    auto* entry = static_cast<PhysicsBodyState*>(body->getUserPointer());
    return entry && entry->body.get() == body ? entry : nullptr;
}

inline const PhysicsShapeState* shape_entry_of(const btCollisionObject* object) {
    const auto* entry = body_entry_of(object);
    return entry ? entry->shape.get() : nullptr;
}

inline const ShapeMaterial& leaf_material(const PhysicsShapeState& shape) {
    return shape.children.empty() ? shape.material : leaf_material(*shape.children.front());
}

inline const ShapeMaterial* material_of(const btCollisionObject* object) {
    const auto* shape = shape_entry_of(object);
    return shape ? &leaf_material(*shape) : nullptr;
}

/** The one spelling of a pair's key, shared by every per-pair table. */
inline std::uint64_t pair_key(const btCollisionObject* a, const btCollisionObject* b) {
    const auto index_a = static_cast<std::uint32_t>(std::max(0, a->getUserIndex()));
    const auto index_b = static_cast<std::uint32_t>(std::max(0, b->getUserIndex()));
    return (static_cast<std::uint64_t>(std::min(index_a, index_b)) << 32) |
           std::max(index_a, index_b);
}

inline btVector3 to_bt(std::array<double, 3> v) {
    return btVector3(static_cast<btScalar>(v[0]), static_cast<btScalar>(v[1]),
                     static_cast<btScalar>(v[2]));
}

/** The same narrowing for the `(x, y, z, w)` the PAL carries rotations in. */
inline btQuaternion to_bt(std::array<double, 4> v) {
    return btQuaternion(static_cast<btScalar>(v[0]), static_cast<btScalar>(v[1]),
                        static_cast<btScalar>(v[2]), static_cast<btScalar>(v[3]));
}

/**
 * Whether Havok accepts these lanes. It stores float32 and answers
 * `RESULT_INVALIDARGS` to a value that is not finite there, leaving what the
 * call would have written as it was.
 */
template <std::size_t Lanes> bool native_accepts(const std::array<double, Lanes>& lanes) {
    return std::ranges::all_of(lanes,
                               [](double lane) { return std::isfinite(static_cast<float>(lane)); });
}

/** Whether `HP_Body_SetQTransform` accepts a pose: its rotation is a unit quaternion too. */
inline bool native_accepts(const PhysicsTransform& pose) {
    double length_squared = 0.0;
    for (const double lane : pose.rotation)
        length_squared += lane * lane;
    return native_accepts(pose.position) && std::abs(length_squared - 1.0) <= 1e-3;
}

/**
 * Whether `HP_Body_SetTargetQTransform` accepts a pose: the matrix its float32
 * quaternion makes, without normalizing it, has unit columns of which the
 * first two and the last two span the third, each to 1e-5.
 */
inline bool native_accepts_target(const PhysicsTransform& pose) {
    if (!native_accepts(pose.position) || !native_accepts(pose.rotation))
        return false;
    std::array<double, 4> q{};
    std::ranges::transform(pose.rotation, q.begin(),
                           [](double lane) { return static_cast<float>(lane); });
    const auto [x, y, z, w] = q;
    using Column = std::array<double, 3>;
    const std::array<Column, 3> columns{{
        {1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y + z * w), 2.0 * (x * z - y * w)},
        {2.0 * (x * y - z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z + x * w)},
        {2.0 * (x * z + y * w), 2.0 * (y * z - x * w), 1.0 - 2.0 * (x * x + y * y)},
    }};
    constexpr double tolerance = 1e-5;
    const auto unit = [](const Column& c) {
        return std::abs(std::hypot(c[0], c[1], c[2]) - 1.0) <= tolerance;
    };
    const auto spans = [](const Column& a, const Column& b, const Column& c) {
        return std::abs(a[1] * b[2] - a[2] * b[1] - c[0]) <= tolerance &&
               std::abs(a[2] * b[0] - a[0] * b[2] - c[1]) <= tolerance &&
               std::abs(a[0] * b[1] - a[1] * b[0] - c[2]) <= tolerance;
    };
    return std::ranges::all_of(columns, unit) && spans(columns[0], columns[1], columns[2]) &&
           spans(columns[1], columns[2], columns[0]);
}

inline btScalar combine(PhysicsMaterialCombine mode, btScalar left, btScalar right) {
    switch (mode) {
    case PhysicsMaterialCombine::geometric_mean:
        return std::sqrt(left * right);
    case PhysicsMaterialCombine::minimum:
        return std::min(left, right);
    case PhysicsMaterialCombine::maximum:
        return std::max(left, right);
    case PhysicsMaterialCombine::arithmetic_mean:
        return (left + right) * btScalar(0.5);
    case PhysicsMaterialCombine::multiply:
        return left * right;
    }
    throw std::runtime_error("Unknown physics material combine mode.");
}

#if BBLITE_HAS_PHYSICS_TRIGGER
/** Whether an object wears the trigger flag `HP_Shape_SetTrigger` sets. */
inline bool is_trigger_object(const btCollisionObject* object) {
    return (object->getCollisionFlags() & btCollisionObject::CF_NO_CONTACT_RESPONSE) != 0;
}

/**
 * `HP_Shape_SetTrigger` reaching the object that wears the shape. Havok
 * keeps the flag on the shape; Bullet's `CF_NO_CONTACT_RESPONSE` is the
 * collision object's, so the two meet here.
 */
inline void apply_trigger_flag(PhysicsBodyState& entry, bool is_trigger) {
    if (entry.body == nullptr)
        return;
    const int flags = entry.body->getCollisionFlags();
    entry.body->setCollisionFlags(is_trigger ? flags | btCollisionObject::CF_NO_CONTACT_RESPONSE
                                             : flags & ~btCollisionObject::CF_NO_CONTACT_RESPONSE);
}
#endif

/**
 * The pin configures a body in Havok's order: create, motion type, add to
 * world, transform, shape, material, mass. Havok reads each write live;
 * Bullet takes the collision group, the broadphase proxy and the body's
 * gravity from the state the body had when it was *added*, so a shape or a
 * mass arriving later would leave a dynamic body filed as static with an
 * empty proxy — a body that never falls.
 *
 * That is a backend mechanic, not a semantic difference, so the PAL absorbs
 * it. The re-add is deferred to the next step rather than performed per
 * write: a body is configured three times during one aggregate, and each
 * `removeRigidBody` walks the overlapping-pair cache and does a linear
 * search of the world's object list, so doing it eagerly is quadratic in
 * body count at load for no benefit.
 */
inline void mark_body_dirty(PhysicsBodyState& entry) { entry.needs_readd = true; }

/**
 * `operation(index)` for every index in `[begin, end)`, on the physics
 * workers in chunks of `grain`. Only for passes whose iterations write
 * disjoint state, so the result does not depend on how the range is split.
 */
template <typename Operation>
inline void for_each_index(int begin, int end, int grain, const Operation& operation) {
    struct Body final : btIParallelForBody {
        const Operation& operation;
        explicit Body(const Operation& each) : operation(each) {}
        void forLoop(int first, int last) const override {
            for (int index = first; index < last; ++index)
                operation(index);
        }
    } body(operation);
    btParallelFor(begin, end, grain, body);
}

/** The same over `[0, count)`, in the chunks the per-body and per-manifold passes use. */
template <typename Operation> inline void for_each_index(int count, const Operation& operation) {
    for_each_index(0, count, 128, operation);
}

PhysicsWorldState& world_at(const PhysicsWorldHandle& handle);
PhysicsBodyState& body_at(const PhysicsBodyHandle& handle);
PhysicsShapeState& shape_at(const PhysicsShapeHandle& handle);
void clamp_body_velocity(const PhysicsBodyState& entry);
void write_world_transform(PhysicsBodyState& entry, const PhysicsTransform& transform);
PhysicsTransform read_node_transform(const PhysicsBodyState& entry);
#if BBLITE_HAS_PHYSICS_CONSTRAINTS
void sync_constraint_membership(PhysicsWorldState& owner);
#endif

} // namespace bbl::pal
