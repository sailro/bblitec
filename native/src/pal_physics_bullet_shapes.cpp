/**
 * Bullet physics PAL: primitive, convex-hull, mesh, heightfield, and container
 * shapes, plus shape materials, filter masks, triggers, and mass properties.
 */

#include <bblite/features/has_physics_character.hpp>
#include <bblite/features/has_physics_heightfield.hpp>
#include <bblite/features/has_physics_trigger.hpp>
#include <bblite/features/physics_viewer.hpp>
#include "pal_physics_bullet_internal.hpp"

#include <cstdio>
#include <mutex>
#include <string>
#include <type_traits>
#include <utility>

#include <BulletCollision/CollisionShapes/btBvhTriangleMeshShape.h>
#include <BulletCollision/CollisionShapes/btConvexPolyhedron.h>
#include <BulletCollision/CollisionShapes/btConvexTriangleMeshShape.h>
#include <BulletCollision/CollisionShapes/btTriangleMesh.h>
#include <LinearMath/btConvexHullComputer.h>

namespace bbl::pal {

/**
 * What a convex hull derives from its input points alone: its centre and
 * principal frame, its inertia and volume, and which inputs are its vertices.
 * Scenes build many hull shapes from one mesh -- one per thin-instance batch
 * -- so identical inputs, compared bit for bit, share one derivation. Each
 * shape holds its derivation; the table remembers only derivations some live
 * shape still holds.
 */
struct HullDerivation {
    btTransform principal = btTransform::getIdentity();
    btVector3 inertia{0, 0, 0};
    btScalar volume = 0;
    std::vector<int> vertices;
};

namespace {

PhysicsShapeHandle push_shape(std::unique_ptr<btCollisionShape> shape, btTransform node_from_body,
                              PhysicsMassProperties mass_properties = {},
                              bool has_exact_mass_properties = false) {
    auto owned = std::make_shared<PhysicsShapeState>();
    PhysicsShapeState& entry = *owned;
    entry.shape = std::move(shape);
    entry.node_from_body = node_from_body;
    entry.mass_properties = mass_properties;
    entry.has_exact_mass_properties = has_exact_mass_properties;
    return PhysicsShapeHandle{owned->identity, std::move(owned)};
}

btTransform translated_frame(btVector3 center) {
    btTransform frame = btTransform::getIdentity();
    frame.setOrigin(center);
    return frame;
}

/**
 * A capsule or cylinder is given by two points and a radius upstream;
 * Bullet's are axis-aligned around a half-height. The segment's midpoint
 * becomes the shape centre and its length the height, which reproduces the
 * pin's geometry for the axis-aligned segments the reached slice passes.
 * A segment off the Y axis would need a rotated child shape and refuses
 * rather than silently standing upright.
 */
struct Segment {
    btVector3 center;
    btScalar half_height = 0;
};

Segment segment_from(std::array<double, 3> point_a, std::array<double, 3> point_b) {
    const btVector3 a = to_bt(point_a);
    const btVector3 b = to_bt(point_b);
    const btVector3 delta = b - a;
    if (std::abs(delta.x()) > 1e-6f || std::abs(delta.z()) > 1e-6f) {
        throw std::runtime_error("A capsule or cylinder physics shape whose segment is not "
                                 "Y-aligned is not lowered by this prototype.");
    }
    return Segment{(a + b) * btScalar(0.5), std::abs(delta.y()) * btScalar(0.5)};
}

template <typename... Inputs>
PhysicsShapeHandle record_debug_inputs(PhysicsShapeHandle handle, const char* type,
                                       const Inputs&... inputs) {
#if BBLITE_PHYSICS_VIEWER
    auto& descriptor = handle.ownership->debug_descriptor;
    descriptor.type = type;
    if constexpr (sizeof...(Inputs) > 0) {
        const auto append = [&](const auto& self, const auto& value) -> void {
            if constexpr (std::is_arithmetic_v<std::decay_t<decltype(value)>>) {
                const float lane = static_cast<float>(value);
                if (!std::isfinite(lane))
                    throw std::runtime_error("Physics debug constructor inputs must be finite.");
                descriptor.parameters.push_back(lane);
            } else {
                for (const auto& item : value)
                    self(self, item);
            }
        };
        (append(append, inputs), ...);
    }
#else
    static_cast<void>(type);
    (static_cast<void>(inputs), ...);
#endif
    return handle;
}

/** Live derivations keyed by their input points' bytes. */
class HullDerivations {
    std::mutex mutex_;
    std::unordered_map<std::string, std::weak_ptr<const HullDerivation>> table_;
    // Expired entries are swept when the table has doubled since the last sweep.
    std::size_t swept_size_ = 0;

public:
    static std::string key(const std::vector<std::array<double, 3>>& positions) {
        return std::string(reinterpret_cast<const char*>(positions.data()),
                           positions.size() * sizeof(positions.front()));
    }
    std::shared_ptr<const HullDerivation> find(const std::string& key) {
        std::lock_guard lock(mutex_);
        const auto found = table_.find(key);
        return found == table_.end() ? nullptr : found->second.lock();
    }
    void remember(std::string key, const std::shared_ptr<const HullDerivation>& derivation) {
        std::lock_guard lock(mutex_);
        if (table_.size() >= 2 * swept_size_) {
            std::erase_if(table_, [](const auto& entry) { return entry.second.expired(); });
            swept_size_ = std::max<std::size_t>(table_.size(), 1);
        }
        table_.insert_or_assign(std::move(key), derivation);
    }
};

HullDerivations& hull_derivations() {
    static HullDerivations derivations;
    return derivations;
}

/** The hull of `positions` as given, in the node frame, with its polyhedron. */
std::unique_ptr<btConvexHullShape>
source_hull(const std::vector<std::array<double, 3>>& positions) {
    auto hull = std::make_unique<btConvexHullShape>();
    // Havok's hull stays within its input support planes. Bullet adds its
    // default margin outside those vertices unless it is explicitly removed.
    hull->setMargin(0);
    for (const std::array<double, 3>& position : positions) {
        hull->addPoint(to_bt(position), false);
    }
    hull->recalcLocalAabb();
    if (!hull->initializePolyhedralFeatures()) {
        throw std::runtime_error("A convex-hull physics shape has no closed polyhedron.");
    }
    const btConvexPolyhedron* polyhedron = hull->getConvexPolyhedron();
    if (polyhedron == nullptr || polyhedron->m_faces.size() == 0) {
        throw std::runtime_error("A convex-hull physics shape has no mass-properties faces.");
    }
    return hull;
}

/** The derivation of a source hull, or null when the hull has no volume frame. */
std::shared_ptr<const HullDerivation> derive_hull(const btConvexHullShape& hull) {
    const btConvexPolyhedron* polyhedron = hull.getConvexPolyhedron();

    // `HP_Shape_BuildMassProperties` returns the hull's centre and
    // principal axes. Bullet's fast btConvexHullShape leaves both at the
    // object origin, so build one temporary exact triangle hull to obtain
    // the same physical frame, then retain the fast shape in that frame.
    btTriangleMesh mass_mesh;
    for (int face_index = 0; face_index < polyhedron->m_faces.size(); ++face_index) {
        const btFace& face = polyhedron->m_faces[face_index];
        if (face.m_indices.size() < 3)
            continue;
        const btVector3& first = polyhedron->m_vertices[face.m_indices[0]];
        for (int i = 1; i + 1 < face.m_indices.size(); ++i) {
            const btVector3& second = polyhedron->m_vertices[face.m_indices[i]];
            const btVector3& third = polyhedron->m_vertices[face.m_indices[i + 1]];
            const btVector3 face_normal(face.m_plane[0], face.m_plane[1], face.m_plane[2]);
            if ((second - first).cross(third - first).dot(face_normal) >= 0) {
                mass_mesh.addTriangle(first, second, third);
            } else {
                mass_mesh.addTriangle(first, third, second);
            }
        }
    }
    auto derivation = std::make_shared<HullDerivation>();
    btConvexTriangleMeshShape mass_shape(&mass_mesh, true);
    mass_shape.calculatePrincipalAxisTransform(derivation->principal, derivation->inertia,
                                               derivation->volume);
    if (!std::isfinite(static_cast<double>(derivation->volume)) ||
        derivation->volume <= SIMD_EPSILON)
        return nullptr;
    btConvexHullComputer cooked;
    cooked.compute(&hull.getUnscaledPoints()[0].getX(), sizeof(btVector3), hull.getNumPoints(), 0,
                   0);
    // Retain original coordinates and order; Bullet's output vertices are quantized.
    const btAlignedObjectArray<int>& original = cooked.original_vertex_index;
    derivation->vertices.assign(&original[0], &original[0] + original.size());
    std::sort(derivation->vertices.begin(), derivation->vertices.end());
    return derivation;
}

// A container's scale belongs to this placement, not the shared child.
// Transform support directions by the transpose and support points by the
// forward affine map, including the primitive/hull's own body frame. Keeping
// the child's margin inside that map also scales curved surfaces correctly.
class ContainerConvexInstance final : public btConvexInternalAabbCachingShape {
    const btConvexShape& child_;
    btTransform node_from_body_;
    btVector3 scale_;

public:
    ContainerConvexInstance(const btConvexShape& child, const btTransform& node_from_body,
                            const btVector3& scale)
        : child_(child), node_from_body_(node_from_body), scale_(scale) {
        m_shapeType = CUSTOM_CONVEX_SHAPE_TYPE;
        m_collisionMargin = 0;
        recalcLocalAabb();
    }
    btVector3 localGetSupportingVertexWithoutMargin(const btVector3& direction) const override {
        const btVector3 child_direction =
            node_from_body_.getBasis().transpose() * (scale_ * direction);
        return scale_ * (node_from_body_ * child_.localGetSupportingVertex(child_direction));
    }
    void batchedUnitVectorGetSupportingVertexWithoutMargin(const btVector3* directions,
                                                           btVector3* supports,
                                                           int count) const override {
        for (int i = 0; i < count; ++i)
            supports[i] = localGetSupportingVertexWithoutMargin(directions[i]);
    }
    void calculateLocalInertia(btScalar mass, btVector3& inertia) const override {
        btVector3 minimum, maximum;
        getAabb(btTransform::getIdentity(), minimum, maximum);
        const btVector3 squared = (maximum - minimum) * (maximum - minimum);
        inertia = mass / btScalar(12) *
                  btVector3(squared.y() + squared.z(), squared.x() + squared.z(),
                            squared.x() + squared.y());
    }
    const char* getName() const override { return "ContainerConvexInstance"; }
};

bool contains_shape(const PhysicsShapeState& root, const PhysicsShapeState* sought) {
    if (&root == sought)
        return true;
    return std::any_of(root.children.begin(), root.children.end(),
                       [sought](const auto& child) { return contains_shape(*child, sought); });
}

/**
 * The one concave shape kind this file builds. `isConcave()` is the rule
 * Bullet states but the wrong question to ask here: Bullet's own empty
 * placeholder shape sits inside the concave range too, and every body wears
 * that between `HP_Body_Create` and `HP_Body_SetShape`.
 */
bool is_triangle_mesh_shape(const btCollisionShape& shape) {
    return shape.getShapeType() == TRIANGLE_MESH_SHAPE_PROXYTYPE;
}

} // namespace

PhysicsShapeHandle physics_shape_create_sphere(std::array<double, 3> center, double radius) {
    return record_debug_inputs(
        push_shape(std::make_unique<btSphereShape>(static_cast<btScalar>(radius)),
                   translated_frame(to_bt(center))),
        "SPHERE", center, radius);
}

PhysicsShapeHandle physics_shape_create_box(std::array<double, 3> center,
                                            std::array<double, 4> rotation,
                                            std::array<double, 3> extents) {
    if (std::any_of(extents.begin(), extents.end(), [](double value) {
            return value < 0 || !std::isfinite(value) ||
                   !std::isfinite(static_cast<btScalar>(value));
        }))
        throw std::invalid_argument("Physics box extents must be finite and nonnegative.");
    if (std::abs(rotation[0]) > 1e-9 || std::abs(rotation[1]) > 1e-9 ||
        std::abs(rotation[2]) > 1e-9 || std::abs(std::abs(rotation[3]) - 1.0) > 1e-9) {
        throw std::runtime_error("A rotated box physics shape is not lowered by this "
                                 "prototype.");
    }
    // A `createGround` mesh is zero-thickness in Y, so its box asks for a
    // half-extent of 0 on that axis — a plane in Havok's tolerance model
    // and a zero-volume box in Bullet's, which cannot resolve a contact.
    // The axis is grown to Bullet's margin and the centre sunk by the same
    // amount, so the box's +axis face stays exactly where the mesh puts it
    // and a body rests at its geometric height. Measured: with the sink a
    // unit sphere rests at 1.000, without it at 1.040.
    //
    // The sink direction assumes the +axis face is the contact surface,
    // which is true of a ground and not of a thin ceiling; a scene needing
    // the other one has no way to say so yet
    // (`docs/fidelity.md#physics-contract`).
    btVector3 half(static_cast<btScalar>(extents[0] * 0.5), static_cast<btScalar>(extents[1] * 0.5),
                   static_cast<btScalar>(extents[2] * 0.5));
    btVector3 offset = to_bt(center);
    for (int axis = 0; axis < 3; ++axis) {
        if (half[axis] == 0) {
            offset[axis] -= convex_margin;
            half[axis] = convex_margin;
        }
    }
    const auto handle = record_debug_inputs(
        push_shape(std::make_unique<btBoxShape>(half), translated_frame(offset)), "BOX", center,
        rotation, extents);
    shape_at(handle).authored_box_volume = extents[0] * extents[1] * extents[2];
    return handle;
}

PhysicsShapeHandle physics_shape_create_capsule(std::array<double, 3> point_a,
                                                std::array<double, 3> point_b, double radius) {
    const Segment segment = segment_from(point_a, point_b);
    auto handle = record_debug_inputs(
        push_shape(std::make_unique<btCapsuleShape>(static_cast<btScalar>(radius),
                                                    segment.half_height * btScalar(2)),
                   translated_frame(segment.center)),
        "CAPSULE", point_a, point_b, radius);
#if BBLITE_HAS_PHYSICS_CHARACTER
    shape_at(handle).capsule_first_endpoint = to_bt(point_a);
#endif
    return handle;
}

PhysicsShapeHandle physics_shape_create_cylinder(std::array<double, 3> point_a,
                                                 std::array<double, 3> point_b, double radius) {
    const Segment segment = segment_from(point_a, point_b);
    return record_debug_inputs(push_shape(std::make_unique<btCylinderShape>(btVector3(
                                              static_cast<btScalar>(radius), segment.half_height,
                                              static_cast<btScalar>(radius))),
                                          translated_frame(segment.center)),
                               "CYLINDER", point_a, point_b, radius);
}

PhysicsShapeHandle
physics_shape_create_convex_hull(const std::vector<std::array<double, 3>>& positions) {
    std::string key = HullDerivations::key(positions);
    std::shared_ptr<const HullDerivation> derivation = hull_derivations().find(key);
    if (!derivation) {
        std::unique_ptr<btConvexHullShape> source = source_hull(positions);
        derivation = derive_hull(*source);
        if (!derivation) {
            // Havok accepts the reached sliver cells by inflating them through
            // its convex radius. Bullet's raw hull can collide with the same
            // points, but an exact volume frame is undefined; retain the origin
            // frame and let its ordinary AABB inertia handle this rare arm.
            return record_debug_inputs(push_shape(std::move(source), btTransform::getIdentity()),
                                       "CONVEX_HULL", positions);
        }
        hull_derivations().remember(std::move(key), derivation);
    }

    auto hull = std::make_unique<btConvexHullShape>();
    hull->setMargin(0);
    const btTransform body_from_node = derivation->principal.inverse();
    for (const int index : derivation->vertices)
        hull->addPoint(body_from_node * to_bt(positions[static_cast<std::size_t>(index)]), false);
    hull->recalcLocalAabb();
    if (physics_cpu_profile_enabled()) {
        std::fprintf(stderr, "[cpu][physics-hull] input_points=%zu collision_points=%d\n",
                     positions.size(), hull->getNumPoints());
    }
    const btVector3 center = derivation->principal.getOrigin();
    const btQuaternion orientation = derivation->principal.getRotation();
    auto handle =
        push_shape(std::move(hull), derivation->principal,
                   PhysicsMassProperties{
                       {center.x(), center.y(), center.z()},
                       static_cast<double>(derivation->volume),
                       {derivation->inertia.x(), derivation->inertia.y(), derivation->inertia.z()},
                       {orientation.x(), orientation.y(), orientation.z(), orientation.w()}},
                   true);
    handle.ownership->hull_derivation = std::move(derivation);
    return record_debug_inputs(std::move(handle), "CONVEX_HULL", positions);
}

PhysicsShapeHandle physics_shape_create_mesh(const std::vector<std::array<double, 3>>& positions,
                                             const std::vector<std::uint32_t>& indices) {
    // The pin hands Havok two heap buffers and lets it index one with the
    // other. Bullet reads the same pair through `btTriangleIndexVertexArray`,
    // so the soup is held exactly once -- the vertices in the solver's
    // scalar and the index triples as the ints Bullet addresses them by --
    // and every shape over it, the BVH and a dynamic user's GImpact view,
    // points into that one copy.
    const std::size_t triangle_count = indices.size() / 3;
    if (triangle_count == 0) {
        throw std::runtime_error("Cannot create physics mesh shape without triangle indices.");
    }
    std::vector<int> triangle_indices;
    triangle_indices.reserve(triangle_count * 3);
    for (std::size_t i = 0; i < triangle_count * 3; ++i) {
        const std::uint32_t index = indices[i];
        if (index >= positions.size()) {
            throw std::runtime_error("A physics mesh shape has a triangle index outside its "
                                     "vertex list.");
        }
        triangle_indices.push_back(static_cast<int>(index));
    }
    std::vector<btScalar> triangle_vertices;
    triangle_vertices.reserve(positions.size() * 3);
    for (const std::array<double, 3>& position : positions) {
        for (const double component : position) {
            triangle_vertices.push_back(static_cast<btScalar>(component));
        }
    }
    // A moved vector keeps its buffer, so the interface built over these
    // two stays valid once the state owns them below.
    auto triangles = std::make_unique<btTriangleIndexVertexArray>(
        static_cast<int>(triangle_count), triangle_indices.data(),
        static_cast<int>(3 * sizeof(int)), static_cast<int>(positions.size()),
        triangle_vertices.data(), static_cast<int>(3 * sizeof(btScalar)));
    // `buildBvh` is what makes the soup queryable: every ray test and every
    // contact against it walks that tree, and the shape owns it.
    auto shape = std::make_unique<btBvhTriangleMeshShape>(triangles.get(), true);
    auto handle = record_debug_inputs(push_shape(std::move(shape), btTransform::getIdentity()),
                                      "MESH", positions);
    PhysicsShapeState& entry = *handle.ownership;
    entry.triangle_vertices = std::move(triangle_vertices);
    entry.triangle_indices = std::move(triangle_indices);
    entry.triangle_mesh = std::move(triangles);
#if BBLITE_PHYSICS_VIEWER
    handle.ownership->debug_descriptor.indices = indices;
#endif
    return handle;
}

void physics_shape_release(PhysicsShapeHandle shape) {
    auto& entry = shape_at(shape);
    entry.released = true;
    entry.release_if_unused();
}

PhysicsShapeHandle physics_shape_create_container() {
    return record_debug_inputs(
        push_shape(std::make_unique<btCompoundShape>(), btTransform::getIdentity()), "CONTAINER");
}

#if BBLITE_HAS_PHYSICS_HEIGHTFIELD
PhysicsShapeHandle physics_shape_create_heightfield(std::uint32_t samples_x,
                                                    std::uint32_t samples_z,
                                                    std::array<double, 3> scale,
                                                    const std::vector<float>& heights) {
    if (samples_x < 2 || samples_x != samples_z || samples_x > 65535u ||
        heights.size() != static_cast<std::size_t>(samples_x) * samples_z) {
        throw std::runtime_error(
            "Physics heightfields require a square sample grid of dimension 2 through 65535.");
    }
    for (const double component : scale)
        if (!std::isfinite(component) || component <= 0 ||
            !std::isfinite(static_cast<float>(component))) {
            throw std::runtime_error("Physics heightfield scales must be finite and positive.");
        }
    for (const float height : heights)
        if (!std::isfinite(height))
            throw std::runtime_error("Physics heightfield heights must be finite.");
    std::vector<std::array<double, 3>> positions;
    positions.reserve(heights.size());
    const float half = static_cast<float>(samples_x - 1u) * 0.5f;
    const float sx = static_cast<float>(scale[0]), sy = static_cast<float>(scale[1]),
                sz = static_cast<float>(scale[2]);
    for (std::uint32_t z = 0; z < samples_z; ++z)
        for (std::uint32_t x = 0; x < samples_x; ++x) {
            positions.push_back({(static_cast<float>(x) - half) * sx,
                                 heights[static_cast<std::size_t>(x) * samples_x + z] * sy,
                                 (static_cast<float>(z) - half) * sz});
        }
    std::vector<std::uint32_t> indices;
    indices.reserve(static_cast<std::size_t>(samples_x - 1u) * (samples_z - 1u) * 6u);
    for (std::uint32_t z = 0; z + 1u < samples_z; ++z)
        for (std::uint32_t x = 0; x + 1u < samples_x; ++x) {
            const auto a = z * samples_x + x, b = a + 1u, c = a + samples_x, d = c + 1u;
            indices.insert(indices.end(), {c, b, a, d, b, c});
        }
    auto shape = physics_shape_create_mesh(positions, indices);
    shape.ownership->heightfield = true;
#if BBLITE_PHYSICS_VIEWER
    shape.ownership->debug_descriptor = {};
#endif
    return record_debug_inputs(shape, "HEIGHTFIELD", samples_x, samples_z, scale, heights);
}
#endif

void physics_shape_add_child(PhysicsShapeHandle container, PhysicsShapeHandle child,
                             const PhysicsTransform& transform, std::array<double, 3> scale) {
    PhysicsShapeState& parent = shape_at(container);
    PhysicsShapeState& member = shape_at(child);
    if (!parent.shape->isCompound()) {
        throw std::runtime_error("Physics shape children require a container shape.");
    }
    if (contains_shape(member, &parent)) {
        throw std::runtime_error("Physics container shapes cannot contain a cycle.");
    }
    if (!parent.users.empty() || parent.container_parents) {
        throw std::runtime_error(
            "Physics container construction must finish before body or container attachment.");
    }
    btTransform placement(to_bt(transform.rotation), to_bt(transform.position));
    btCollisionShape* instance = member.shape.get();
    if (scale == std::array<double, 3>{1, 1, 1}) {
        placement *= member.node_from_body;
    } else {
        if (!member.shape->isConvex() || std::any_of(scale.begin(), scale.end(), [](double value) {
                return !std::isfinite(value) || value == 0;
            })) {
            throw std::runtime_error(
                "Scaled physics container children require a convex shape and finite nonzero scale.");
        }
        auto scaled = std::make_unique<ContainerConvexInstance>(
            *static_cast<btConvexShape*>(member.shape.get()), member.node_from_body, to_bt(scale));
        instance = scaled.get();
        parent.child_instances.push_back(std::move(scaled));
    }
    parent.children.push_back(child.ownership);
    ++member.container_parents;
    static_cast<btCompoundShape*>(parent.shape.get())->addChildShape(placement, instance);
#if BBLITE_PHYSICS_VIEWER
    record_debug_inputs(container, "CONTAINER", transform.position, transform.rotation, scale);
    parent.debug_descriptor.children.push_back(member.debug_descriptor);
#endif
}

void physics_shape_set_material(PhysicsShapeHandle shape, const PhysicsShapeMaterial& material) {
    PhysicsShapeState& entry = shape_at(shape);
    // Havok returns RESULT_NOTIMPLEMENTED for a container material write.
    // The source ignores that result; the children keep their own materials.
    if (entry.shape->isCompound())
        return;
    if (!native_accepts(
            std::array{material.static_friction, material.dynamic_friction, material.restitution}))
        return;
    // Bullet carries one friction per body, where the pin's material array
    // separates static from dynamic. No reached call passes a differing
    // pair -- `setPhysicsShapeMaterial` writes the same value into both --
    // so a pair that does differ refuses rather than silently taking one.
    if (material.static_friction != material.dynamic_friction) {
        throw std::runtime_error("A physics material with differing static and dynamic "
                                 "friction is not lowered by this prototype.");
    }
    entry.material = ShapeMaterial{
        static_cast<btScalar>(material.dynamic_friction),
        static_cast<btScalar>(material.restitution),
        material.friction_combine,
        material.restitution_combine,
    };
}

void physics_shape_set_filter_membership_mask(PhysicsShapeHandle shape,
                                              std::uint32_t membership_mask) {
    PhysicsShapeState& shape_entry = shape_at(shape);
    shape_entry.membership_mask = membership_mask;
    for (auto* body : shape_entry.users)
        mark_body_dirty(*body);
}

void physics_shape_set_filter_collide_mask(PhysicsShapeHandle shape, std::uint32_t collide_mask) {
    PhysicsShapeState& shape_entry = shape_at(shape);
    shape_entry.collide_mask = collide_mask;
    for (auto* body : shape_entry.users)
        mark_body_dirty(*body);
}

#if BBLITE_HAS_PHYSICS_TRIGGER
void physics_shape_set_trigger(PhysicsShapeHandle shape, bool is_trigger) {
    PhysicsShapeState& shape_entry = shape_at(shape);
    if (shape_entry.is_trigger == is_trigger)
        return;
    shape_entry.is_trigger = is_trigger;
    for (auto* body : shape_entry.users) {
        if (PhysicsWorldState* world = body->owner_world) {
            if (is_trigger)
                ++world->trigger_body_count;
            else
                --world->trigger_body_count;
        }
        apply_trigger_flag(*body, is_trigger);
    }
}
#endif

double physics_shape_default_mass(PhysicsShapeHandle shape) {
    const auto& entry = shape_at(shape);
    const auto& geometry = *entry.shape;
    double volume = 0;
    if (geometry.getShapeType() == CAPSULE_SHAPE_PROXYTYPE) {
        const auto& capsule = static_cast<const btCapsuleShape&>(geometry);
        const double radius = capsule.getRadius();
        volume = SIMD_PI * radius * radius * (2 * capsule.getHalfHeight() + 4.0 / 3.0 * radius);
    } else if (geometry.getShapeType() == SPHERE_SHAPE_PROXYTYPE) {
        const double radius = static_cast<const btSphereShape&>(geometry).getRadius();
        volume = 4.0 / 3.0 * SIMD_PI * radius * radius * radius;
    } else if (geometry.getShapeType() == BOX_SHAPE_PROXYTYPE) {
        if (!entry.authored_box_volume || *entry.authored_box_volume <= 0)
            throw std::runtime_error(
                "Default physics mass requires a positive authored box volume.");
        volume = *entry.authored_box_volume;
    } else if (geometry.getShapeType() == CYLINDER_SHAPE_PROXYTYPE) {
        const auto& cylinder = static_cast<const btCylinderShape&>(geometry);
        const double radius = cylinder.getRadius();
        volume = SIMD_PI * radius * radius * 2 *
                 cylinder.getHalfExtentsWithMargin()[cylinder.getUpAxis()];
    } else if (entry.has_exact_mass_properties) {
        volume = entry.mass_properties.mass;
    } else {
        throw std::runtime_error(
            "Default physics mass requires a primitive or a closed convex volume.");
    }
    // HP_Shape_BuildMassProperties uses 1000 kg/m3 when no density is set.
    return static_cast<float>(volume * 1000);
}

PhysicsMassProperties physics_shape_build_mass_properties(PhysicsShapeHandle shape, double mass) {
    const PhysicsShapeState& shape_entry = shape_at(shape);
    PhysicsMassProperties properties = shape_entry.mass_properties;
    btVector3 inertia(0, 0, 0);
    if (shape_entry.has_exact_mass_properties) {
        // Bullet's principal-axis calculation returns inertia per unit mass.
        // Havok applies the mass scalar internally; Bullet expects absolute inertia.
        inertia = btVector3(static_cast<btScalar>(properties.inertia[0]),
                            static_cast<btScalar>(properties.inertia[1]),
                            static_cast<btScalar>(properties.inertia[2])) *
                  static_cast<btScalar>(mass);
    } else {
        if (shape_entry.moving_mesh) {
            shape_entry.moving_mesh->calculateLocalInertia(static_cast<btScalar>(mass), inertia);
        } else if (!is_triangle_mesh_shape(*shape_entry.shape)) {
            shape_entry.shape->calculateLocalInertia(static_cast<btScalar>(mass), inertia);
        }
        const btVector3 center = shape_entry.node_from_body.getOrigin();
        const btQuaternion orientation = shape_entry.node_from_body.getRotation();
        properties.center_of_mass = {center.x(), center.y(), center.z()};
        properties.inertia_orientation = {orientation.x(), orientation.y(), orientation.z(),
                                          orientation.w()};
    }
    properties.mass = mass;
    properties.inertia = {inertia.x(), inertia.y(), inertia.z()};
    // Thin instances ask once per body for the same shape and mass: the
    // profile line is written when either changes, not per body.
    thread_local std::pair<std::uint32_t, double> last_profiled{0, 0.0};
    if (physics_cpu_profile_enabled() &&
        std::exchange(last_profiled, std::pair{shape.value, mass}) !=
            std::pair{shape.value, mass}) {
        std::fprintf(stderr,
                     "[cpu][physics-mass] shape=%u mass=%.6f "
                     "center=%.6f,%.6f,%.6f inertia=%.6f,%.6f,%.6f "
                     "orientation=%.6f,%.6f,%.6f,%.6f\n",
                     shape.value, properties.mass, properties.center_of_mass[0],
                     properties.center_of_mass[1], properties.center_of_mass[2],
                     static_cast<double>(inertia.x()), static_cast<double>(inertia.y()),
                     static_cast<double>(inertia.z()), properties.inertia_orientation[0],
                     properties.inertia_orientation[1], properties.inertia_orientation[2],
                     properties.inertia_orientation[3]);
    }
    return properties;
}

} // namespace bbl::pal
