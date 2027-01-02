#pragma once

/** The physics plugin's calls, and the values they take beside the pinned records. */

#include <bblite/js_data.hpp>
#include <bblite/pal_physics.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>

#include <array>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

namespace bbl::upstream {

// The generated header defines these, from the pin's own members and the features a program reaches.
enum class PhysicsShapeType : std::int32_t;
enum class PhysicsMotionType : std::int32_t;
enum class PhysicsPrestepType : std::int32_t;
struct PhysicsAggregate;
struct PhysicsAggregateOptions;
struct PhysicsBody;
struct PhysicsBodyInstance;
struct PhysicsCollisionInfo;
struct PhysicsRaycastResult;
struct PhysicsShapeParameters;
struct PhysicsWorld;

/**
 * The pin's `PhysicsMassProperties`, reached slice.
 *
 * Each member overrides one term of what the shape derives, so an absent
 * lane keeps the derived one -- the pin's own `if (properties.x)` arms.
 *
 * Inertia overrides are per unit mass in the pin and converted to the
 * PAL's absolute tensor. An absent mass uses the solver's default density.
 */
struct PhysicsMassPropertyOverrides {
    js::Nullable<Vec3d> center_of_mass{};
    js::Nullable<double> mass{};
    js::Nullable<Vec3d> inertia{};
};

/**
 * The pin's `PhysicsShape`. Its `_type` is dropped: it is read
 * only by the mesh-shape arms, which refuse at generation.
 */
struct PhysicsShape {
    pal::PhysicsShapeHandle handle{};
    bool operator==(const PhysicsShape& other) const {
        return handle.ownership == other.handle.ownership;
    }
};

/**
 * The node a body follows, which is the pin's `SceneNode` -- a mesh or a
 * plain transform node.
 *
 * Upstream has one node type and reads `node.position` /
 * `node.rotationQuaternion` off it. This port keeps meshes and transform
 * nodes in separate arenas, so a body records which arena its handle
 * addresses; `sync_node_to_body` and `sync_body_to_node` then read and
 * write the same two properties on either. A trigger volume is the reached
 * case: scene 101 hangs one off a bare `createTransformNode`.
 */
using PhysicsNodeRef = std::variant<MeshHandle, TransformNodeHandle>;

[[nodiscard]] std::array<float, 16> physics_node_world(const Engine& engine, PhysicsNodeRef node);

[[nodiscard]] inline PhysicsNodeRef physics_node(MeshHandle mesh) { return mesh; }

[[nodiscard]] inline PhysicsNodeRef physics_node(TransformNodeHandle node) { return node; }

/**
 * The body's name for the mesh it follows. The pin keeps syncing a body
 * with a mesh `removeFromScene` disposed, both ways, so the body names it
 * (`name_mesh`) and the mesh keeps its record while the body exists. A
 * transform node's handle already carries its node's lease.
 */
[[nodiscard]] inline MeshName physics_node_name(Engine& engine, const PhysicsNodeRef& node) {
    const auto* mesh = std::get_if<MeshHandle>(&node);
    return mesh ? name_mesh(engine, *mesh) : MeshName{};
}

/**
 * A world is engine-owned state addressed by a typed handle, like every
 * other record here. The scene binds what `createHavokWorld` returned with
 * `auto`, so a reference would be copied at the binding and the bodies a
 * later `createPhysicsAggregate` appends would land on the copy while the
 * step closure kept stepping the original -- a world that simulates and
 * never moves a mesh.
 */
struct PhysicsWorldHandle {
    std::uint32_t value = 0;
    std::weak_ptr<PhysicsWorld> ownership;
    bool operator==(const PhysicsWorldHandle& other) const { return value == other.value; }
};

struct PhysicsNativeBody {
    PhysicsWorldHandle world;
    pal::PhysicsBodyHandle handle;
    bool instance = false;
    explicit operator bool() const { return handle.value != 0; }
    bool operator==(const PhysicsNativeBody& other) const {
        return world == other.world && handle.value == other.handle.value &&
               instance == other.instance;
    }
};

using PhysicsNativeTransform = js::Product<js::Array<double>, js::Array<double>>;

js::Product<double, PhysicsNativeTransform> physics_native_get_transform(PhysicsNativeBody body);

js::Product<double, js::Array<double>> physics_native_get_linear_velocity(PhysicsNativeBody body);

double physics_native_set_transform(PhysicsNativeBody body,
                                    const PhysicsNativeTransform& transform);

double physics_native_set_linear_velocity(PhysicsNativeBody body,
                                          const js::Array<double>& velocity);

double physics_native_set_angular_velocity(PhysicsNativeBody body,
                                           const js::Array<double>& velocity);

double physics_native_set_active(PhysicsNativeBody body, bool active);

void release_physics_shape(PhysicsWorldHandle world, PhysicsShape shape);

double physics_native_apply_impulse(PhysicsNativeBody body, const js::Array<double>& location,
                                    const js::Array<double>& impulse);

enum class PhysicsCollisionType {
    STARTED,
    CONTINUED,
    FINISHED,
};

[[nodiscard]] const char* physics_collision_type_name(PhysicsCollisionType type);

/** One `_afterStep` hook, taking the step in seconds; its identity is what a disposer removes. */
using PhysicsAfterStep = std::shared_ptr<std::function<void(double)>>;

using ThinScaledShapes = std::map<std::array<double, 3>, pal::PhysicsShapeHandle>;

PhysicsNativeBody physics_native_body(PhysicsBody body);
PhysicsWorldHandle physics_body_world(PhysicsBody body);
SceneNodeHandle physics_body_node(PhysicsBody body);
std::optional<double> physics_thin_count(PhysicsWorldHandle world, PhysicsBody body);
std::optional<PhysicsNativeBody> physics_thin_instance(PhysicsWorldHandle world, PhysicsBody body,
                                                       double index);
void set_physics_body_velocity(PhysicsWorldHandle world, PhysicsBody body, Vec3d velocity,
                               bool angular);
void set_physics_body_transform(PhysicsWorldHandle world, PhysicsBody body, Vec3d position,
                                Vec4d rotation);
std::optional<PhysicsBodyInstance> resolve_physics_thin_instance(PhysicsWorldHandle world,
                                                                 double native_id);
std::optional<Vec3d> physics_thin_center(PhysicsWorldHandle world, PhysicsBody body,
                                         pal::PhysicsBodyHandle native_body,
                                         const std::array<double, 3>& local_center);
std::optional<std::vector<float>> physics_thin_world_matrix(PhysicsWorldHandle world,
                                                            PhysicsBody body,
                                                            pal::PhysicsBodyHandle native_body);
double get_physics_body_instance_count(PhysicsBody body);
void on_physics_after_step(PhysicsWorldHandle world, std::function<void(double)> callback);
PhysicsShape create_physics_mesh_shape(PhysicsWorldHandle world, PhysicsShapeType type,
                                       PhysicsNodeRef mesh, bool include_child_meshes);
[[nodiscard]] PhysicsShape create_physics_primitive_shape(PhysicsWorldHandle world,
                                                          PhysicsShapeType type,
                                                          const PhysicsShapeParameters& parameters);
[[nodiscard]] PhysicsBody create_physics_body(PhysicsWorldHandle world, PhysicsNodeRef node,
                                              PhysicsMotionType motion_type, bool starts_asleep);
void set_physics_body_shape(PhysicsWorldHandle world, PhysicsBody body, PhysicsShape shape);
PhysicsAggregate create_physics_aggregate(PhysicsWorldHandle world, MeshHandle mesh,
                                          PhysicsShapeType type,
                                          const PhysicsAggregateOptions& options);
void set_physics_body_motion_type(PhysicsWorldHandle world, PhysicsBody body,
                                  PhysicsMotionType motion_type);
void set_physics_body_mass(PhysicsWorldHandle world, PhysicsBody body, double mass);
void set_physics_body_mass_properties(PhysicsWorldHandle world, PhysicsBody body,
                                      const PhysicsMassPropertyOverrides& properties);
[[nodiscard]] PhysicsWorld& physics_world_state(const PhysicsWorldHandle& world);
[[nodiscard]] PhysicsBody& owning_body_record(const PhysicsBody& body);
[[nodiscard]] std::string physics_body_node_name(PhysicsBody body);
void remove_physics_body(PhysicsWorldHandle world, PhysicsBody body);
void set_physics_body_pre_step(PhysicsBody body, bool enabled);
void set_physics_body_prestep_type(PhysicsBody body, PhysicsPrestepType type);
void apply_physics_impulse(PhysicsWorldHandle world, PhysicsBody body, Vec3d impulse,
                           std::optional<Vec3d> point);
[[nodiscard]] Vec3d get_physics_body_linear_velocity(PhysicsWorldHandle world, PhysicsBody body);
[[nodiscard]] Vec3d get_physics_body_angular_velocity(PhysicsWorldHandle world, PhysicsBody body);
void apply_physics_body_force(PhysicsWorldHandle world, PhysicsBody body, Vec3d force,
                              Vec3d location);
void set_physics_body_collision_events_enabled(PhysicsWorldHandle world, PhysicsBody body,
                                               bool enabled);
void on_physics_collision(PhysicsWorldHandle world,
                          std::function<void(const PhysicsCollisionInfo&)> callback);

[[nodiscard]] PhysicsWorldHandle create_havok_world(Scene& scene, Vec3d gravity);

void set_physics_timestep_ms(PhysicsWorldHandle world, double fixed_delta_ms);

[[nodiscard]] double physics_world_step_seconds(PhysicsWorldHandle world);

void set_physics_shape_material(PhysicsWorldHandle world, PhysicsShape shape, double friction,
                                double restitution, js::Nullable<double> static_friction);

void set_physics_shape_filter_membership_mask(PhysicsWorldHandle world, PhysicsShape shape,
                                              std::uint32_t membership_mask);

void set_physics_shape_filter_collide_mask(PhysicsWorldHandle world, PhysicsShape shape,
                                           std::uint32_t collide_mask);

[[nodiscard]] PhysicsRaycastResult physics_raycast(PhysicsWorldHandle world, Vec3d from, Vec3d to,
                                                   std::uint32_t membership,
                                                   std::uint32_t collide_with,
                                                   bool should_hit_triggers);

void enable_havok_thin_instance_physics(PhysicsWorldHandle world, bool enable_teleport = true);

void enable_havok_thin_instance_advanced_physics(PhysicsWorldHandle world);

void enable_havok_floating_origin(PhysicsWorldHandle world, double floating_origin_world_radius);

void set_physics_gravity(PhysicsWorldHandle world, Vec3d gravity,
                         js::Nullable<Vec3d> world_position);

PhysicsShape create_physics_heightfield_from_ground(PhysicsWorldHandle world, MeshHandle mesh);

PhysicsShape create_physics_container_shape(PhysicsWorldHandle world);

void add_physics_shape_child(PhysicsWorldHandle world, PhysicsShape container, PhysicsShape child,
                             js::Nullable<Vec3d> translation = {},
                             js::Nullable<Vec4d> rotation = {}, js::Nullable<Vec3d> scale = {});

void add_physics_shape_child_from_parent(PhysicsWorldHandle world, PhysicsShape container,
                                         PhysicsNodeRef parent, PhysicsShape child,
                                         PhysicsNodeRef node);

enum class PhysicsTriggerType {
    ENTERED,
    EXITED,
};

/**
 * The pin's `PhysicsTriggerInfo`.
 * One member, because the pin's own interface has one. Its
 * `PhysicsTriggerBodyInfo` extension resolves the two participating
 * bodies from the back end's event, and `onPhysicsTriggerBodies` -- the
 * only thing that reads them -- is not reached.
 */
struct PhysicsTriggerInfo {
    PhysicsTriggerType type = PhysicsTriggerType::ENTERED;
};

[[nodiscard]] const char* physics_trigger_type_name(PhysicsTriggerType type);

void set_physics_shape_is_trigger(PhysicsWorldHandle world, PhysicsShape shape, bool is_trigger);

/** Answers the disposer that stops the reports. */
js::Callback<void()> on_physics_trigger(PhysicsWorldHandle world,
                                        std::function<void(const PhysicsTriggerInfo&)> callback);

struct PhysicsShapeQueryResult {
    bool has_hit = false;
    double distance_or_fraction = 0.0;
    Vec3d input_point{};
    Vec3d point{};
    Vec3d input_normal{};
    Vec3d normal{};
};

[[nodiscard]] PhysicsShapeQueryResult
shape_proximity(PhysicsWorldHandle world, PhysicsShape shape, Vec3d position,
                std::array<double, 4> rotation, double max_distance, bool should_hit_triggers);

[[nodiscard]] PhysicsShapeQueryResult shape_cast(PhysicsWorldHandle world, PhysicsShape shape,
                                                 std::array<double, 4> rotation, Vec3d from,
                                                 Vec3d to, bool should_hit_triggers,
                                                 pal::PhysicsBodyHandle ignored_body);

struct PhysicsConstraint {
    pal::PhysicsConstraintHandle handle;
    std::shared_ptr<bool> disposed = std::make_shared<bool>(false);
    bool operator==(const PhysicsConstraint& other) const { return disposed == other.disposed; }
};

struct PhysicsConstraintOptions {
    js::Nullable<Vec3d> pivot_a{}, pivot_b{}, axis_a{}, axis_b{}, perp_axis_a{}, perp_axis_b{};
    js::Nullable<double> max_distance{};
    bool collision = false;
};

struct PhysicsConstraintLimit {
    double axis, minimum, maximum;
};

pal::PhysicsConstraintAxes
physics_constraint_axes(double type, const PhysicsConstraintOptions& options,
                        const std::vector<PhysicsConstraintLimit>& limits);

void release_physics_constraint(PhysicsWorldHandle world, PhysicsConstraint constraint);

PhysicsConstraint create_physics_constraint(PhysicsWorldHandle world, PhysicsBody body_a,
                                            PhysicsBody body_b, double type,
                                            const PhysicsConstraintOptions& options = {},
                                            const std::vector<PhysicsConstraintLimit>& limits = {});

} // namespace bbl::upstream
