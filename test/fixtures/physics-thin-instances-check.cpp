#include "allocation-tracker.hpp"
#include "pal_physics_bullet.cpp"
#include "physics.cpp"
#include "pinned_errors.hpp"
#include "pinned_thin.hpp"
#include <bblite/upstream/character_controller.hpp>
#include <cassert>

namespace {
using Matrix = std::array<float, 16>;
/** The meshes' world matrices, which rendering derives in a scene. */
std::vector<Matrix> mesh_worlds;

Matrix translation(float x, float y, float z) {
    return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1};
}
} // namespace
namespace bbl::upstream {
std::array<float, 16> mesh_local_matrix(const MeshRecord&) { std::abort(); }
std::array<float, 16> mesh_world_matrix(const Engine& engine, const MeshRecord& mesh) {
    return mesh_worlds.at(static_cast<std::size_t>(&mesh - engine.meshes.data()));
}
std::array<float, 16> transform_node_world(const Engine&, TransformNodeHandle) { std::abort(); }
} // namespace bbl::upstream
namespace bbl {
void flush_thin_instances(Engine& engine, MeshHandle mesh) {
    ++engine.meshes.at(mesh.value).thin_instances->version;
}
TransformNodeHandle create_transform_node(Engine&, std::string, Vec3d, Vec4, Vec3) { std::abort(); }
void set_transform_node_position(Engine&, TransformNodeHandle, Vec3d) { std::abort(); }
} // namespace bbl

namespace {
namespace p = bbl::pal;
namespace u = bbl::upstream;
using bbl::Vec3d;
using Lanes = std::array<double, 3>;

bool near(double actual, double expected, double tolerance = 1e-5) {
    return std::abs(actual - expected) < tolerance;
}
bool near(const Lanes& actual, const Lanes& expected) {
    return near(actual[0], expected[0]) && near(actual[1], expected[1]) &&
           near(actual[2], expected[2]);
}
Lanes position(const p::PhysicsBodyHandle& body) {
    return p::physics_body_get_transform(body).position;
}
double speed(const p::PhysicsBodyHandle& body) {
    const auto velocity = p::physics_body_get_linear_velocity(body);
    return std::hypot(velocity[0], velocity[1], velocity[2]);
}
template <typename Action> std::string thrown(Action action) {
    try {
        action();
    } catch (const std::runtime_error& error) {
        return error.what();
    }
    return "nothing thrown";
}

/** A world whose mesh 0 carries three unit instances at x 0, 10 and 20, and whose mesh 1 is plain.
 */
struct Fixture {
    static constexpr bbl::MeshHandle carrier_mesh{0}, plain_mesh{1};
    bbl::Engine engine;
    bbl::Scene scene;
    u::PhysicsWorldHandle handle;
    bbl::js::F32Array matrices = bbl::js::F32Array(48);

    explicit Fixture(Vec3d gravity = {}) {
        engine.meshes.resize(2);
        engine.meshes[0].name = "carrier";
        mesh_worlds.assign(2, translation(0, 0, 0));
        scene.engine = &engine;
        handle = u::create_havok_world(scene, gravity);
        for (std::size_t i = 0; i < 3; ++i)
            compose(i, {static_cast<double>(i * 10), 10, 0}, {1, 1, 1});
        auto& pool =
            *(engine.meshes[0].thin_instances = std::make_shared<bbl::ThinInstancePoolData>());
        pool.count = pool.capacity = 3;
        pool.matrices = matrices;
    }
    void compose(std::size_t index, Vec3d at, Vec3d scale) {
        u::thin_compose_matrix(matrices, static_cast<double>(index * 16), at.x, at.y, at.z, 0, 0, 0,
                               1, scale.x, scale.y, scale.z);
    }
    u::PhysicsWorld& world() const { return *handle.ownership.lock(); }
    bbl::ThinInstancePoolData& pool() { return *engine.meshes[0].thin_instances; }
    u::ThinPhysicsState& state(const u::PhysicsBody& body) const {
        return *u::thin_state(world(), body.handle);
    }
    u::PhysicsBody create(bbl::MeshHandle mesh, u::PhysicsMotionType motion) const {
        return u::create_physics_body(handle, u::physics_node(mesh), motion, false);
    }
    /** The carrier's body, wearing a box of mass 2. */
    u::PhysicsBody create_thin(u::PhysicsMotionType motion) const {
        const auto body = create(carrier_mesh, motion);
        u::set_physics_body_shape(handle, body, box());
        u::set_physics_body_mass(handle, body, 2);
        return body;
    }
    static u::PhysicsShape box() {
        return {p::physics_shape_create_box({0, 0, 0}, {0, 0, 0, 1}, {2, 2, 2})};
    }
    std::size_t native_bodies() const { return world().handle.ownership->members.size(); }
    void step(double rate = 60) const { scene.before_render.front()(1000.0 / rate); }
};

p::PhysicsTransform pose_at(const std::vector<double>& poses, std::size_t index) {
    const double* lanes = poses.data() + index * 7;
    return {{lanes[0], lanes[1], lanes[2]}, {lanes[3], lanes[4], lanes[5], lanes[6]}};
}
void check_matrices(const bbl::js::F32Array& actual, const std::vector<float>& expected) {
    assert(actual.size() == expected.size());
    for (std::size_t i = 0; i < expected.size(); ++i)
        assert(near(actual[i], expected[i]));
}

/** Creation, write-back and teleport take the pin's poses through a rotated and scaled carrier. */
void check_pinned_transforms() {
    Fixture fixture;
    const std::size_t count = pinned_thin::matrices.size() / 16;
    fixture.matrices = bbl::js::F32Array(pinned_thin::matrices.size());
    for (std::size_t i = 0; i < pinned_thin::matrices.size(); ++i)
        fixture.matrices[i] = pinned_thin::matrices[i];
    fixture.pool().matrices = fixture.matrices;
    fixture.pool().count = fixture.pool().capacity = static_cast<double>(count);
    std::copy(pinned_thin::carrier.begin(), pinned_thin::carrier.end(), mesh_worlds[0].begin());
    u::enable_havok_thin_instance_physics(fixture.handle);
    const auto body = fixture.create(Fixture::carrier_mesh, u::PhysicsMotionType::DYNAMIC);
    const auto& handles = fixture.state(body).handles;
    assert(handles.size() == count);
    for (std::size_t i = 0; i < count; ++i) {
        const auto actual = p::physics_body_get_transform(handles[i]);
        const auto expected = pose_at(pinned_thin::created, i);
        assert(near(actual.position, expected.position));
        double alignment = 0; // A quaternion and its negation are one rotation.
        for (std::size_t lane = 0; lane < 4; ++lane)
            alignment += actual.rotation[lane] * expected.rotation[lane];
        assert(near(std::abs(alignment), 1));
        p::physics_body_set_transform(handles[i], pose_at(pinned_thin::moved, i));
    }
    // A write-back allocates its view of the matrices and nothing per instance.
    const auto before = allocation_count;
    assert(u::thin_sync(fixture.world(), body));
    assert(allocation_count <= before + 1);
    check_matrices(fixture.matrices, pinned_thin::synced);
    const auto target = pose_at(pinned_thin::teleport, 0);
    u::set_physics_body_transform(
        fixture.handle, body, {target.position[0], target.position[1], target.position[2]},
        {target.rotation[0], target.rotation[1], target.rotation[2], target.rotation[3]});
    for (const auto& native : handles)
        assert(near(position(native), target.position));
    check_matrices(fixture.matrices, pinned_thin::teleported);
}

/** One body per instance, reached together by the body and one at a time by queries. */
void check_creation() {
    Fixture fixture;
    const auto& handle = fixture.handle;
    auto& world = fixture.world();
    mesh_worlds[0] = translation(123, 456, 789);
    const auto ordinary = fixture.create(Fixture::plain_mesh, u::PhysicsMotionType::STATIC);
    assert(u::get_physics_body_instance_count(ordinary) == 1);
    u::enable_havok_thin_instance_physics(handle);
    u::enable_havok_thin_instance_physics(handle);
    const auto body = fixture.create_thin(u::PhysicsMotionType::DYNAMIC);
    assert(u::get_physics_body_instance_count(body) == 3);
    const auto& handles = fixture.state(body).handles;
    assert(handles.size() == 3 && fixture.native_bodies() == 4);
    for (std::size_t i = 0; i < 3; ++i) {
        assert(position(handles[i]) == (Lanes{static_cast<double>(i * 10) + 123, 466, 789}));
        assert(near(p::physics_body_get_mass_properties(handles[i]).mass, 2));
    }
    u::apply_physics_impulse(handle, body, {2, 0, 0}, {});
    for (const auto& native : handles)
        assert(near(p::physics_body_get_linear_velocity(native)[0], 1));
    u::set_physics_body_motion_type(handle, body, u::PhysicsMotionType::STATIC);
    p::physics_world_step(world.handle, 1.0 / 60);
    for (std::size_t i = 0; i < 3; ++i) {
        const double x = static_cast<double>(i * 10) + 123;
        const auto hit = u::physics_raycast(handle, {x, 466, 794}, {x, 466, 784}, ~0u, ~0u, false);
        assert(hit.has_hit && hit.body && *hit.body == body &&
               hit.body_index == static_cast<double>(i));
    }
    const auto miss = u::physics_raycast(handle, {-50, 10, 5}, {-50, 10, -5}, ~0u, ~0u, false);
    assert(!miss.has_hit && !miss.body && miss.body_index == -1);

    std::vector<std::weak_ptr<p::PhysicsBodyState>> native_lifetimes;
    for (const auto& native : handles)
        native_lifetimes.push_back(native.ownership);
    u::remove_physics_body(handle, body);
    u::remove_physics_body(handle, body);
    assert(world.thin_states.empty() && fixture.native_bodies() == 1);
    // The public body retains its primary handle. The other instances have no remaining owners.
    assert(native_lifetimes[1].expired() && native_lifetimes[2].expired());
}

/** A refused creation leaves no body behind, and the same mesh is accepted once it is valid. */
void check_refused_creation() {
    Fixture fixture;
    auto& world = fixture.world();
    u::enable_havok_thin_instance_physics(fixture.handle);
    const auto refusal = [&] {
        const auto message = thrown([&] {
            static_cast<void>(fixture.create(Fixture::carrier_mesh, u::PhysicsMotionType::DYNAMIC));
        });
        assert(world.bodies.empty() && world.thin_states.empty() && fixture.native_bodies() == 0);
        return message;
    };
    mesh_worlds[0][5] = 0; // Flat along Y: no inverse.
    assert(refusal() == pinned_errors::singular_carrier);
    mesh_worlds[0] = translation(0, 0, 0);
    fixture.matrices[28] = std::numeric_limits<float>::infinity(); // The second instance's X.
    assert(refusal() == pinned_errors::unrepresentable_pose);
    fixture.matrices[28] = 10;
    fixture.pool().count = 0;
    assert(refusal() == pinned_errors::empty_pool);
    assert(thrown([&] {
               static_cast<void>(u::create_physics_aggregate(fixture.handle, Fixture::carrier_mesh,
                                                             u::PhysicsShapeType::BOX, {}));
           }) == pinned_errors::empty_pool);
    fixture.pool().count = 3;
    const auto body = fixture.create(Fixture::carrier_mesh, u::PhysicsMotionType::DYNAMIC);
    assert(u::get_physics_body_instance_count(body) == 3);
    u::remove_physics_body(fixture.handle, body);
    u::enable_havok_floating_origin(fixture.handle, 100);
    assert(refusal() == pinned_errors::floating_origin);
}

/** TELEPORT moves each instance to its matrix; a rejected step leaves bodies and matrices alone. */
void check_teleport_prestep() {
    Fixture fixture{{0, -10, 0}};
    auto& matrices = fixture.matrices;
    mesh_worlds[0] = translation(100, 0, 0);
    u::enable_havok_thin_instance_physics(fixture.handle);
    const auto body = fixture.create_thin(u::PhysicsMotionType::DYNAMIC);
    const auto& state = fixture.state(body);
    const auto& handles = state.handles;
    const auto x = [&](std::size_t index) { return position(handles[index])[0]; };

    // Without a prestep the simulation owns the pose and overwrites an edited matrix.
    matrices[12] = 42;
    fixture.step();
    assert(near(x(0), 100) && near(matrices[12], 0) && fixture.pool().version == 1);
    assert(matrices[13] < 10 && near(matrices[13], position(handles[0])[1]));

    u::set_physics_body_prestep_type(body, u::PhysicsPrestepType::TELEPORT);
    matrices[12] = 42;
    fixture.step();
    assert(near(x(0), 142) && near(x(1), 110) && near(x(2), 120));
    assert(near(matrices[12], 42) && fixture.pool().version == 2 && !state.warned);

    const auto rejects = [&](auto invalidate) {
        const double version = fixture.pool().version;
        const double height = position(handles[1])[1];
        const float authored = matrices[13];
        matrices[12] = 7;
        invalidate();
        fixture.step();
        fixture.step();
        // Every instance keeps falling from where it was, and no pose reaches the matrices.
        assert(near(x(0), 142) && near(x(1), 110) && near(x(2), 120));
        assert(position(handles[1])[1] < height);
        assert(matrices[12] == 7 && matrices[13] == authored);
        assert(fixture.pool().version == version && state.warned);
    };
    const auto recovers = [&] {
        const double version = fixture.pool().version;
        const double authored = matrices[29];
        fixture.step();
        // The matrices, not the poses the rejected steps reached, are the resumed state.
        assert(near(x(0), mesh_worlds[0][12] + 7) && near(x(1), mesh_worlds[0][12] + 10));
        assert(position(handles[1])[1] < authored && near(position(handles[1])[1], authored, 0.1));
        assert(near(matrices[29], position(handles[1])[1]));
        assert(fixture.pool().version == version + 1 && !state.warned);
    };
    const auto carrier = mesh_worlds[0];
    rejects([] { mesh_worlds[0][0] = 0; });
    mesh_worlds[0] = translation(200, 0, 0);
    recovers();
    mesh_worlds[0] = carrier;
    matrices[12] = 42;
    fixture.step();
    // One invalid instance rejects them all.
    rejects([&] { matrices[44] = std::numeric_limits<float>::quiet_NaN(); });
    matrices[44] = 20;
    recovers();
}

/** ACTION drives every instance to the carrier's pose; a rejected step holds an animated body. */
void check_action_prestep() {
    Fixture fixture;
    mesh_worlds[0] = translation(1, 2, 3);
    u::enable_havok_thin_instance_physics(fixture.handle);
    // No shape: the instances meet at one pose, where shapes would push them apart.
    const auto body = fixture.create(Fixture::carrier_mesh, u::PhysicsMotionType::ANIMATED);
    const auto& state = fixture.state(body);
    // One solver substep: Bullet reaches an ACTION target in the first and rests in the others.
    const auto step = [&] { fixture.step(240); };
    const auto expect = [&](const Lanes& at, bool pending, bool moving) {
        for (std::size_t i = 0; i < 3; ++i) {
            assert(near(position(state.handles[i]), at));
            assert((state.pending_actions[i] == 1) == pending);
            assert((speed(state.handles[i]) > 1) == moving);
        }
    };
    step();
    assert(near(position(state.handles[1]), {11, 12, 3}));
    u::set_physics_body_prestep_type(body, u::PhysicsPrestepType::ACTION);
    step();
    expect({1, 2, 3}, true, true);
    // The carrier alone gives the target: an invalid instance matrix rejects nothing.
    fixture.matrices[28] = std::numeric_limits<float>::quiet_NaN();
    mesh_worlds[0] = translation(5, 2, 3);
    step();
    expect({5, 2, 3}, true, true);
    assert(!state.warned);
    fixture.matrices[28] = 10;

    mesh_worlds[0] = translation(9, 2, 3);
    mesh_worlds[0][0] = 0;
    step();
    expect({5, 2, 3}, false, false);
    assert(state.warned);
    step();
    expect({5, 2, 3}, false, false);
    mesh_worlds[0][0] = 1;
    step();
    expect({9, 2, 3}, true, true);
    assert(!state.warned);

    // A TELEPORT retires the pending drive, which would otherwise carry its velocity on.
    u::set_physics_body_prestep_type(body, u::PhysicsPrestepType::TELEPORT);
    step();
    for (std::size_t i = 0; i < 3; ++i) {
        assert(near(position(state.handles[i]), {static_cast<double>(i * 10) + 9, 12, 3}));
        assert(state.pending_actions[i] == 0 && near(speed(state.handles[i]), 0));
    }
    // Only a dynamic body writes its poses back.
    assert(fixture.pool().version == 0 && fixture.matrices[28] == 10);

    u::set_physics_body_prestep_type(body, u::PhysicsPrestepType::ACTION);
    step();
    expect({9, 2, 3}, true, true);
    u::set_physics_body_motion_type(fixture.handle, body, u::PhysicsMotionType::DYNAMIC);
    assert(std::ranges::count(state.pending_actions, 0) == 3);

    // The dynamic body's rejected ACTION follows the same recovery as its TELEPORT.
    u::set_physics_body_velocity(fixture.handle, body, {0, 0, 0}, false);
    mesh_worlds[0][0] = 0;
    step();
    assert(state.warned && fixture.pool().version == 0);
    mesh_worlds[0] = translation(-4, 2, 3);
    step();
    assert(!state.warned && fixture.pool().version == 1);
    for (std::size_t i = 0; i < 3; ++i) {
        assert(near(position(state.handles[i]), {-4, 2, 3}));
        assert(near(fixture.matrices[i * 16 + 12], 0) && state.pending_actions[i] == 0);
    }
}

/** A teleport moves every instance and its matrix, or none of them. */
void check_teleport() {
    Fixture fixture;
    auto& matrices = fixture.matrices;
    mesh_worlds[0] = translation(100, 0, 0);
    u::enable_havok_thin_instance_physics(fixture.handle);
    // Teleport support is what the first call chose.
    u::enable_havok_thin_instance_physics(fixture.handle, false);
    const auto body = fixture.create_thin(u::PhysicsMotionType::DYNAMIC);
    const auto& handles = fixture.state(body).handles;
    const auto teleport = [&](Vec3d to, bbl::Vec4d rotation) {
        u::set_physics_body_transform(fixture.handle, body, to, rotation);
    };
    const auto expect_unmoved = [&] {
        for (std::size_t i = 0; i < 3; ++i) {
            const double x = static_cast<double>(i * 10);
            assert(near(position(handles[i]), {x + 100, 10, 0}) && near(matrices[i * 16 + 12], x));
        }
        assert(fixture.pool().version == 0);
    };
    teleport({1e39, 0, 0}, {0, 0, 0, 1});
    expect_unmoved();
    teleport({1, 2, 3}, {0, 0, 0, 2});
    expect_unmoved();
    mesh_worlds[0][10] = 0;
    assert(thrown([&] { teleport({1, 2, 3}, {0, 0, 0, 1}); }) ==
           pinned_errors::unrepresentable_pose);
    expect_unmoved();
    mesh_worlds[0][10] = 1;
    teleport({1, 2, 3}, {0, 0, 0, 1});
    for (std::size_t i = 0; i < 3; ++i) {
        assert(near(position(handles[i]), {1, 2, 3}));
        assert(near(matrices[i * 16 + 12], -99) && near(matrices[i * 16 + 13], 2));
    }
    assert(fixture.pool().version == 1);
    const auto& node = fixture.engine.meshes[0].position;
    assert(node.x == 0 && node.y == 0 && node.z == 0);

    Fixture disabled;
    u::enable_havok_thin_instance_physics(disabled.handle, false);
    const auto fixed = disabled.create_thin(u::PhysicsMotionType::DYNAMIC);
    assert(thrown([&] {
               u::set_physics_body_transform(disabled.handle, fixed, {1, 2, 3}, {0, 0, 0, 1});
           }) == pinned_errors::teleport_disabled);
    assert(near(position(disabled.state(fixed).handles[1]), {10, 10, 0}));
}

/** The character controller addresses one instance of a thin body. */
void check_character_instances() {
    namespace c = bbl::character;
    namespace js = bbl::js;
    Fixture fixture;
    u::enable_havok_thin_instance_physics(fixture.handle);
    const auto instances = fixture.create_thin(u::PhysicsMotionType::DYNAMIC);
    const auto control = fixture.create(Fixture::plain_mesh, u::PhysicsMotionType::STATIC);
    c::PhysicsCharacterController controller(fixture.engine);
    controller._world = js::make_ref<c::PhysicsWorld>();
    controller._world->value = fixture.handle;
    controller._body = controller._world_bodies().back();
    assert(controller._body->value == control);
    controller._shape = js::make_ref<c::PhysicsShape>();
    controller._startCollector = js::make_ref<c::QueryCollector>();
    controller._castCollector = js::make_ref<c::QueryCollector>();
    const auto& handles = fixture.state(instances).handles;
    auto first = controller._thin_resolve(handles[0].value);
    auto second = controller._thin_resolve(handles[1].value);
    assert(first && second && std::get<2>(*first) == 0 && std::get<2>(*second) == 1);
    auto alias = std::get<1>(*first);
    assert(alias != controller._native_body(std::get<0>(*first)));
    assert(alias == std::get<1>(*controller._thin_resolve(handles[0].value)));
    controller._apply_impulse(alias, {0, 10, 0}, {2, 0, 0});
    assert(near(p::physics_body_get_linear_velocity(handles[0])[0], 1));
    for (std::size_t i = 1; i < handles.size(); ++i)
        assert(speed(handles[i]) == 0);
    const auto first_identity = alias.weak_identity();
    const auto second_identity = std::get<1>(*second).weak_identity();
    alias = {};
    first = std::nullopt;
    second = std::nullopt;
    controller.dispose();
    assert(first_identity.expired() && second_identity.expired());
}

/** Advanced physics scales the shape and the mass of each instance. */
void check_advanced() {
    Fixture fixture;
    const auto& handle = fixture.handle;
    const auto ordinary = fixture.create(Fixture::plain_mesh, u::PhysicsMotionType::STATIC);
    fixture.compose(0, {0, 10, 0}, {2, 3, 4});
    fixture.compose(1, {10, 10, 0}, {2, 3, 4});
    u::enable_havok_thin_instance_physics(handle);
    u::enable_havok_thin_instance_advanced_physics(handle);
    const auto advanced = fixture.create(Fixture::carrier_mesh, u::PhysicsMotionType::DYNAMIC);
    const auto shape = Fixture::box();
    u::set_physics_body_shape(handle, advanced, shape);
    const auto& state = fixture.state(advanced);
    assert(state.scaled_shapes.size() == 1);
    const auto first_shape = p::physics_body_get_shape(state.handles[0]);
    assert(first_shape.value == p::physics_body_get_shape(state.handles[1]).value);
    assert(first_shape.value != shape.handle.value);
    assert(p::physics_body_get_shape(state.handles[2]).value == shape.handle.value);
    u::set_physics_body_mass(handle, advanced, 2);
    const auto scaled_mass = p::physics_body_get_mass_properties(state.handles[0]);
    const auto unit_mass = p::physics_body_get_mass_properties(state.handles[2]);
    assert(near(scaled_mass.mass, 2) && near(unit_mass.mass, 2));
    assert(scaled_mass.inertia[0] > unit_mass.inertia[0]);
    assert(u::physics_thin_count(handle, advanced) == 3);
    assert(!u::physics_thin_count(handle, ordinary));
    assert(!u::physics_thin_instance(handle, advanced, 3));
    const auto instance = *u::physics_thin_instance(handle, advanced, 0);
    u::physics_native_apply_impulse(instance, {0, 10, 0}, {4, 0, 0});
    assert(near(p::physics_body_get_linear_velocity(state.handles[0])[0], 2));
    assert(speed(state.handles[1]) == 0);
    u::physics_native_set_linear_velocity(u::physics_native_body(advanced), {3, 2, 1});
    for (const auto& native : state.handles)
        assert(p::physics_body_get_linear_velocity(native)[0] == 3);
    u::physics_native_set_active(instance, false);
    assert(!state.handles[0].ownership->body->isActive());
    u::set_physics_body_velocity(handle, advanced, {4, 5, 6}, false);
    u::set_physics_body_velocity(handle, advanced, {1, 2, 3}, true);
    for (const auto& native : state.handles) {
        assert(p::physics_body_get_linear_velocity(native)[0] == 4);
        assert(p::physics_body_get_angular_velocity(native)[1] == 2);
    }
}

/** A plain body in a thin-instance world keeps its node, velocities and shape. */
void check_ordinary() {
    Fixture fixture;
    const auto& handle = fixture.handle;
    u::enable_havok_thin_instance_physics(handle);
    const auto ordinary = fixture.create(Fixture::plain_mesh, u::PhysicsMotionType::STATIC);
    u::set_physics_body_transform(handle, ordinary, {2, 3, 4}, {0, 0, 0, 1});
    u::set_physics_body_velocity(handle, ordinary, {4, 5, 6}, false);
    u::set_physics_body_velocity(handle, ordinary, {1, 2, 3}, true);
    const auto linear = u::get_physics_body_linear_velocity(handle, ordinary);
    const auto angular = u::get_physics_body_angular_velocity(handle, ordinary);
    assert(linear.x == 4 && linear.y == 5 && linear.z == 6);
    assert(angular.x == 1 && angular.y == 2 && angular.z == 3);
    const auto& node = fixture.engine.meshes[1].position;
    assert(node.x == 2 && node.y == 3 && node.z == 4);
    assert(position(ordinary.handle) == (Lanes{2, 3, 4}));
    const auto released = Fixture::box();
    u::release_physics_shape(handle, released);
    assert(thrown([&] { static_cast<void>(p::physics_shape_default_mass(released.handle)); }) !=
           "nothing thrown");
}
} // namespace

int main() {
    check_pinned_transforms();
    check_creation();
    check_refused_creation();
    check_teleport_prestep();
    check_action_prestep();
    check_teleport();
    check_character_instances();
    check_advanced();
    check_ordinary();
}
