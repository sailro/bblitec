/**
 * Bullet physics PAL: raycasts, single-hit shape proximity/cast queries, and
 * character-controller multi-hit collectors.
 */

#include <bblite/features/has_physics_character.hpp>
#include <bblite/features/has_physics_heightfield.hpp>
#include <bblite/features/has_physics_queries.hpp>
#include <bblite/features/has_physics_trigger.hpp>
#include <bblite/pal_environment.hpp>
#include "pal_physics_bullet_internal.hpp"

#include <cstdio>
#include <cstdlib>

#if BBLITE_HAS_PHYSICS_QUERIES || BBLITE_HAS_PHYSICS_CHARACTER
#include <BulletCollision/NarrowPhaseCollision/btGjkEpaPenetrationDepthSolver.h>
#include <BulletCollision/NarrowPhaseCollision/btGjkPairDetector.h>
#include <BulletCollision/NarrowPhaseCollision/btPointCollector.h>
#endif
#if BBLITE_HAS_PHYSICS_CHARACTER
#include <BulletCollision/CollisionShapes/btTriangleShape.h>
#include <LinearMath/btAabbUtil2.h>
#endif

namespace bbl::pal {

namespace {

/** Whether a shape is the pin's MESH: a triangle soup no heightfield built. */
bool is_mesh_shape(const PhysicsShapeState& shape) {
#if BBLITE_HAS_PHYSICS_HEIGHTFIELD
    if (shape.heightfield)
        return false;
#endif
    return shape.triangle_mesh != nullptr;
}

} // namespace

PhysicsRaycastResult physics_world_raycast(PhysicsWorldHandle world, std::array<double, 3> from,
                                           std::array<double, 3> to, std::uint32_t membership,
                                           std::uint32_t collide_with, bool should_hit_triggers) {
    const btVector3 ray_from = to_bt(from);
    const btVector3 ray_to = to_bt(to);
    // The closest hit and the triangle it struck: a triangle mesh (its BVH
    // or GImpact view, under a mass-frame compound too) reports its part (0
    // or more) and source triangle; a compound's other children report part
    // -1. Havok's key numbers its compressed mesh's primitives instead, two
    // coplanar triangles sharing an edge being one: the two agree while no
    // triangles merge.
    struct ClosestTriangleRayCallback : btCollisionWorld::ClosestRayResultCallback {
        std::int32_t triangle_index = -1;

        ClosestTriangleRayCallback(const btVector3& start, const btVector3& end)
            : ClosestRayResultCallback(start, end) {}

        btScalar addSingleResult(btCollisionWorld::LocalRayResult& result,
                                 bool normal_in_world_space) override {
            const btCollisionWorld::LocalShapeInfo* shape = result.m_localShapeInfo;
            triangle_index = shape && shape->m_shapePart >= 0
                                 ? static_cast<std::int32_t>(shape->m_triangleIndex)
                                 : -1;
            return ClosestRayResultCallback::addSingleResult(result, normal_in_world_space);
        }
    };
#if BBLITE_HAS_PHYSICS_TRIGGER
    struct FilteredRayCallback final : ClosestTriangleRayCallback {
        bool include_triggers;

        FilteredRayCallback(const btVector3& start, const btVector3& end, bool include)
            : ClosestTriangleRayCallback(start, end), include_triggers(include) {}

        bool needsCollision(btBroadphaseProxy* proxy) const override {
            return ClosestTriangleRayCallback::needsCollision(proxy) &&
                   (include_triggers || !is_trigger_object(static_cast<const btCollisionObject*>(
                                            proxy->m_clientObject)));
        }
    } callback(ray_from, ray_to, should_hit_triggers);
#else
    // No shape wears the trigger flag, so the option has nothing to exclude.
    static_cast<void>(should_hit_triggers);
    ClosestTriangleRayCallback callback(ray_from, ray_to);
#endif
    callback.m_collisionFilterGroup = static_cast<int>(membership);
    callback.m_collisionFilterMask = static_cast<int>(collide_with);
    world_at(world).world->rayTest(ray_from, ray_to, callback);
    static const bool trace = !read_environment_variable("BBLITE_TRACE_PHYSICS_RAYS").empty();
    if (trace) {
        const PhysicsBodyState* body =
            callback.hasHit() ? body_entry_of(callback.m_collisionObject) : nullptr;
        std::fprintf(
            stderr,
            "[physics-ray] from=[%.17g,%.17g,%.17g] to=[%.17g,%.17g,%.17g] hit=%d body=%u point=[%.17g,%.17g,%.17g]\n",
            from[0], from[1], from[2], to[0], to[1], to[2], callback.hasHit() ? 1 : 0,
            body ? body->identity : 0,
            callback.hasHit() ? static_cast<double>(callback.m_hitPointWorld.x()) : 0.0,
            callback.hasHit() ? static_cast<double>(callback.m_hitPointWorld.y()) : 0.0,
            callback.hasHit() ? static_cast<double>(callback.m_hitPointWorld.z()) : 0.0);
    }
    if (!callback.hasHit()) {
        return {};
    }
    const btVector3& point = callback.m_hitPointWorld;
    const btVector3& normal = callback.m_hitNormalWorld;
    const PhysicsBodyState* hit_body = body_entry_of(callback.m_collisionObject);
    return PhysicsRaycastResult{
        true,
        {point.x(), point.y(), point.z()},
        {normal.x(), normal.y(), normal.z()},
        hit_body ? hit_body->identity : 0,
        // The pin reports a MESH shape's triangle and -1 for any other shape.
        hit_body && hit_body->shape && is_mesh_shape(*hit_body->shape) ? callback.triangle_index
                                                                       : -1,
    };
}

#if BBLITE_HAS_PHYSICS_QUERIES || BBLITE_HAS_PHYSICS_CHARACTER
namespace {

btTransform query_transform(const PhysicsTransform& transform) {
    return btTransform(to_bt(transform.rotation), to_bt(transform.position));
}

const btConvexShape& convex_query_shape(const PhysicsShapeState& shape) {
    if (!shape.shape->isConvex()) {
        throw std::runtime_error("Physics shape queries require a convex query shape.");
    }
    return static_cast<const btConvexShape&>(*shape.shape);
}

// Measured Havok cylinder queries use a rounded rim capped at 0.015, reduced for small
// shapes. Keep this query geometry independent of the existing contact solver.
// The cross-solver query fixture observes both rim and side contacts.
class QueryShape {
public:
    explicit QueryShape(const PhysicsShapeState& source) : QueryShape(convex_query_shape(source)) {}
    explicit QueryShape(const btConvexShape& source) : source_(source) {
        if (source_.getShapeType() == CYLINDER_SHAPE_PROXYTYPE) {
            const auto& cylinder = static_cast<const btCylinderShape&>(source_);
            const btVector3 half = cylinder.getHalfExtentsWithMargin();
            cylinder_.emplace(half);
            cylinder_->setMargin(btMin(btScalar(.015), half[half.minAxis()] * btScalar(.1)));
        } else if (source_.getShapeType() == BOX_SHAPE_PROXYTYPE) {
            const auto half = static_cast<const btBoxShape&>(source_).getHalfExtentsWithMargin();
            box_.emplace(half);
            box_->setMargin(btMin(btScalar(.015), half[half.minAxis()]));
        }
    }
    const btConvexShape& get() const { return cylinder_ ? *cylinder_ : box_ ? *box_ : source_; }

private:
    const btConvexShape& source_;
    std::optional<btCylinderShape> cylinder_;
    std::optional<btBoxShape> box_;
};

bool query_accepts(const PhysicsShapeState& query, const PhysicsBodyState& body,
                   [[maybe_unused]] bool include_triggers, std::uint32_t ignored = 0) {
    return body.in_world && body.shape && body.identity != ignored &&
#if BBLITE_HAS_PHYSICS_TRIGGER
           (include_triggers || !body.shape->is_trigger) &&
#endif
           (query.membership_mask & body.shape->collide_mask) != 0 &&
           (body.shape->membership_mask & query.collide_mask) != 0;
}

btPointCollector closest_convex_points(const btConvexShape& a, const btTransform& a_transform,
                                       const btConvexShape& b, const btTransform& b_transform,
                                       double max_distance) {
    btVoronoiSimplexSolver simplex;
    btGjkEpaPenetrationDepthSolver penetration;
    const QueryShape target(b);
    btGjkPairDetector detector(&a, &target.get(), &simplex, &penetration);
    btDiscreteCollisionDetectorInterface::ClosestPointInput input;
    input.m_transformA = a_transform;
    input.m_transformB = b_transform;
    // GJK tests the margin-free cores against this cutoff before expanding
    // them. A capsule's radius is its margin, so it must be included here.
    const double core_distance = max_distance + a.getMargin() + target.get().getMargin();
    input.m_maximumDistanceSquared = static_cast<btScalar>(core_distance * core_distance);
    btPointCollector result;
    detector.getClosestPoints(input, result, nullptr);
    return result;
}

PhysicsShapeQueryResult shape_query_hit(const btPointCollector& point,
                                        const btTransform& query_node, double value) {
    const btVector3 normal = point.m_normalOnBInWorld;
    const btVector3 input_point =
        query_node.inverse() * (point.m_pointInWorld + normal * point.m_distance);
    const btVector3 input_normal = query_node.getBasis().transpose() * -normal;
    return PhysicsShapeQueryResult{
        true,
        value,
        {input_point.x(), input_point.y(), input_point.z()},
        {point.m_pointInWorld.x(), point.m_pointInWorld.y(), point.m_pointInWorld.z()},
        {input_normal.x(), input_normal.y(), input_normal.z()},
        {normal.x(), normal.y(), normal.z()}};
}

// Parallel side features have an interval of equally close point pairs. Havok
// chooses the capsule's first segment endpoint; Bullet's simplex averages it.
// Select the lower end of their axial overlap without changing distance/normal.
void select_parallel_capsule_feature(btPointCollector& point, const btConvexShape& query,
                                     const btTransform& query_transform,
                                     const btCollisionShape& target,
                                     const btTransform& target_transform) {
    if (query.getShapeType() != CYLINDER_SHAPE_PROXYTYPE ||
        target.getShapeType() != CAPSULE_SHAPE_PROXYTYPE)
        return;
    const auto& cylinder = static_cast<const btCylinderShape&>(query);
    const auto& capsule = static_cast<const btCapsuleShape&>(target);
    const btVector3 capsule_axis = target_transform.getBasis().getColumn(capsule.getUpAxis());
    const btVector3 cylinder_axis = query_transform.getBasis().getColumn(cylinder.getUpAxis());
    if (btFabs(capsule_axis.dot(cylinder_axis)) < btScalar(1) - SIMD_EPSILON ||
        btFabs(capsule_axis.dot(point.m_normalOnBInWorld)) > SIMD_EPSILON)
        return;
    const btScalar capsule_center = capsule_axis.dot(target_transform.getOrigin());
    const btScalar cylinder_center = capsule_axis.dot(query_transform.getOrigin());
    const btScalar cylinder_half = cylinder.getHalfExtentsWithMargin()[cylinder.getUpAxis()];
    const btScalar lower =
        btMax(capsule_center - capsule.getHalfHeight(), cylinder_center - cylinder_half);
    const btScalar upper =
        btMin(capsule_center + capsule.getHalfHeight(), cylinder_center + cylinder_half);
    if (lower <= upper) {
        point.m_pointInWorld += capsule_axis * (lower - capsule_axis.dot(point.m_pointInWorld));
    }
}
} // namespace
#endif

#if BBLITE_HAS_PHYSICS_QUERIES
PhysicsShapeQueryResult physics_world_shape_proximity(PhysicsWorldHandle world,
                                                      PhysicsShapeHandle shape,
                                                      const PhysicsTransform& transform,
                                                      double max_distance,
                                                      bool should_hit_triggers) {
    auto& owner = world_at(world);
    const auto& query = shape_at(shape);
    const QueryShape query_shape(query);
    const btConvexShape& convex = query_shape.get();
    const btTransform node = query_transform(transform);
    const btTransform shape_transform = node * query.node_from_body;
    PhysicsShapeQueryResult result;
    double closest = max_distance;
    for (const auto& candidate : owner.members) {
        if (!query_accepts(query, *candidate, should_hit_triggers))
            continue;
        const auto* target = candidate->body->getCollisionShape();
        if (!target->isConvex()) {
            throw std::runtime_error(
                "Physics proximity against concave or compound bodies is not supported.");
        }
        btPointCollector hit = closest_convex_points(
            convex, shape_transform, static_cast<const btConvexShape&>(*target),
            candidate->body->getWorldTransform(), std::max(0.0, closest));
        if (hit.m_hasResult && static_cast<double>(hit.m_distance) <= closest) {
            select_parallel_capsule_feature(hit, convex, shape_transform, *target,
                                            candidate->body->getWorldTransform());
            closest = static_cast<double>(hit.m_distance);
            result = shape_query_hit(hit, node, closest);
            result.body_identity = candidate->identity;
        }
    }
    return result;
}

PhysicsShapeQueryResult physics_world_shape_cast(PhysicsWorldHandle world, PhysicsShapeHandle shape,
                                                 std::array<double, 4> rotation,
                                                 std::array<double, 3> from,
                                                 std::array<double, 3> to, bool should_hit_triggers,
                                                 PhysicsBodyHandle ignored_body) {
    auto& owner = world_at(world);
    const auto& query = shape_at(shape);
    const QueryShape query_shape(query);
    const btConvexShape& convex = query_shape.get();
    const btTransform from_node = query_transform(PhysicsTransform{from, rotation});
    const btTransform to_node = query_transform(PhysicsTransform{to, rotation});
    struct QueryCallback final : btCollisionWorld::ClosestConvexResultCallback {
        const PhysicsShapeState& query;
        bool include_triggers;
        std::uint32_t ignored;
        QueryCallback(const btVector3& start, const btVector3& end,
                      const PhysicsShapeState& shape_state, bool include, std::uint32_t ignore)
            : ClosestConvexResultCallback(start, end), query(shape_state),
              include_triggers(include), ignored(ignore) {}
        bool needsCollision(btBroadphaseProxy* proxy) const override {
            const auto* body =
                body_entry_of(static_cast<const btCollisionObject*>(proxy->m_clientObject));
            return body && query_accepts(query, *body, include_triggers, ignored);
        }
    } callback(from_node.getOrigin(), to_node.getOrigin(), query, should_hit_triggers,
               ignored_body.value);
    owner.world->convexSweepTest(&convex, from_node * query.node_from_body,
                                 to_node * query.node_from_body, callback);
    if (!callback.hasHit())
        return {};
    btTransform hit_node = from_node;
    hit_node.setOrigin(
        from_node.getOrigin().lerp(to_node.getOrigin(), callback.m_closestHitFraction));
    btPointCollector point;
    point.m_hasResult = true;
    point.m_distance = 0;
    point.m_pointInWorld = callback.m_hitPointWorld;
    point.m_normalOnBInWorld = callback.m_hitNormalWorld;
    select_parallel_capsule_feature(point, convex, hit_node * query.node_from_body,
                                    *callback.m_hitCollisionObject->getCollisionShape(),
                                    callback.m_hitCollisionObject->getWorldTransform());
    auto result =
        shape_query_hit(point, hit_node, static_cast<double>(callback.m_closestHitFraction));
    if (const auto* body = body_entry_of(callback.m_hitCollisionObject))
        result.body_identity = body->identity;
    return result;
}
#endif

#if BBLITE_HAS_PHYSICS_CHARACTER
namespace {

// The pin's capsule support map selects its first endpoint when both ends
// are equally close to a box face. Restrict that endpoint to the face's axial
// overlap; all other features retain the solver's closest point.
void select_capsule_box_feature(btPointCollector& point, const PhysicsShapeState& query,
                                const btTransform& query_node, const btCollisionShape& target,
                                const btTransform& target_transform) {
    if (!query.capsule_first_endpoint || target.getShapeType() != BOX_SHAPE_PROXYTYPE)
        return;
    const auto& capsule = static_cast<const btCapsuleShape&>(*query.shape);
    const auto& box = static_cast<const btBoxShape&>(target);
    const btVector3 axis = query_node.getBasis().getColumn(capsule.getUpAxis());
    if (btFabs(axis.dot(point.m_normalOnBInWorld)) > btScalar(1e-5))
        return;
    const btVector3 box_axis = target_transform.getBasis().transpose() * axis;
    const btVector3 box_normal = target_transform.getBasis().transpose() * point.m_normalOnBInWorld;
    if (box_normal.absolute()[box_normal.absolute().maxAxis()] < btScalar(1) - btScalar(1e-5))
        return;
    const int dimension = box_axis.absolute().maxAxis();
    if (btFabs(box_axis[dimension]) < btScalar(1) - btScalar(1e-5))
        return;
    const btScalar query_center = axis.dot((query_node * query.node_from_body).getOrigin());
    const btScalar target_center = axis.dot(target_transform.getOrigin());
    const auto half = box.getHalfExtentsWithMargin();
    const btScalar extent = half[dimension] - btMin(btScalar(.015), half[half.minAxis()]);
    const btScalar lower = btMax(query_center - capsule.getHalfHeight(), target_center - extent);
    const btScalar upper = btMin(query_center + capsule.getHalfHeight(), target_center + extent);
    if (lower <= upper) {
        const btScalar endpoint = axis.dot(query_node * *query.capsule_first_endpoint);
        const btScalar selected = btClamped(endpoint, lower, upper);
        point.m_pointInWorld += axis * (selected - axis.dot(point.m_pointInWorld));
    }
}

void limit_collector(std::vector<PhysicsShapeQueryResult>& hits, std::size_t capacity) {
    if (capacity == 0)
        throw std::runtime_error("A physics query collector requires positive capacity.");
    std::stable_sort(hits.begin(), hits.end(), [](const auto& a, const auto& b) {
        return a.distance_or_fraction < b.distance_or_fraction;
    });
    // A shared triangle edge can produce the same physical contact twice.
    // Preserve distinct points and normals on the same mesh body.
    for (std::size_t i = 0; i < hits.size(); ++i) {
        auto end =
            std::remove_if(hits.begin() + static_cast<std::ptrdiff_t>(i + 1), hits.end(),
                           [&](const auto& candidate) {
                               return candidate.body_identity == hits[i].body_identity &&
                                      std::abs(candidate.distance_or_fraction -
                                               hits[i].distance_or_fraction) < 1e-6 &&
                                      (to_bt(candidate.point) - to_bt(hits[i].point)).length2() <
                                          btScalar(1e-12) &&
                                      (to_bt(candidate.normal) - to_bt(hits[i].normal)).length2() <
                                          btScalar(1e-12);
                           });
        hits.erase(end, hits.end());
    }
    if (hits.size() > capacity)
        hits.resize(capacity);
}

void collect_proximity_features(const PhysicsShapeState& source, const btConvexShape& query,
                                const btTransform& query_shape, const btTransform& query_node,
                                const btCollisionShape& target, const btTransform& target_transform,
                                double max_distance, std::uint32_t body_identity,
                                std::vector<PhysicsShapeQueryResult>& hits) {
    if (target.isConvex()) {
        auto point =
            closest_convex_points(query, query_shape, static_cast<const btConvexShape&>(target),
                                  target_transform, max_distance);
        if (point.m_hasResult && static_cast<double>(point.m_distance) <= max_distance) {
            select_parallel_capsule_feature(point, query, query_shape, target, target_transform);
            select_capsule_box_feature(point, source, query_node, target, target_transform);
            auto hit = shape_query_hit(point, query_node, point.m_distance);
            hit.body_identity = body_identity;
            hits.push_back(hit);
        }
        return;
    }
    if (target.isCompound()) {
        const auto& compound = static_cast<const btCompoundShape&>(target);
        for (int i = 0; i < compound.getNumChildShapes(); ++i) {
            collect_proximity_features(source, query, query_shape, query_node,
                                       *compound.getChildShape(i),
                                       target_transform * compound.getChildTransform(i),
                                       max_distance, body_identity, hits);
        }
        return;
    }
    if (!target.isConcave())
        throw std::runtime_error(
            "Physics proximity target has no convex or triangle representation.");
    struct Triangles final : btTriangleCallback {
        const PhysicsShapeState& source;
        const btConvexShape& query;
        const btTransform& query_shape;
        const btTransform& query_node;
        const btTransform& target_transform;
        double max_distance;
        std::uint32_t body_identity;
        btScalar margin;
        std::vector<PhysicsShapeQueryResult>& hits;
        Triangles(const PhysicsShapeState& s, const btConvexShape& q, const btTransform& qs,
                  const btTransform& qn, const btTransform& target, double distance,
                  std::uint32_t identity, btScalar target_margin,
                  std::vector<PhysicsShapeQueryResult>& output)
            : source(s), query(q), query_shape(qs), query_node(qn), target_transform(target),
              max_distance(distance), body_identity(identity), margin(target_margin), hits(output) {
        }
        void processTriangle(btVector3* vertices, int, int) override {
            btTriangleShape triangle(vertices[0], vertices[1], vertices[2]);
            triangle.setMargin(margin);
            collect_proximity_features(source, query, query_shape, query_node, triangle,
                                       target_transform, max_distance, body_identity, hits);
        }
    } triangles(source, query, query_shape, query_node, target_transform, max_distance,
                body_identity, target.getMargin(), hits);
    btVector3 low, high;
    query.getAabb(target_transform.inverse() * query_shape, low, high);
    const btVector3 expansion(static_cast<btScalar>(max_distance),
                              static_cast<btScalar>(max_distance),
                              static_cast<btScalar>(max_distance));
    static_cast<const btConcaveShape&>(target).processAllTriangles(&triangles, low - expansion,
                                                                   high + expansion);
}

} // namespace

std::vector<PhysicsShapeQueryResult>
physics_world_collect_shape_proximity(PhysicsWorldHandle world, PhysicsShapeHandle shape,
                                      const PhysicsTransform& transform, double max_distance,
                                      bool should_hit_triggers, PhysicsBodyHandle ignored_body,
                                      std::size_t capacity) {
    if (!std::isfinite(max_distance) || max_distance < 0)
        throw std::runtime_error("Physics proximity distance must be finite and non-negative.");
    auto& owner = world_at(world);
    const auto& query = shape_at(shape);
    const QueryShape query_shape(query);
    const btTransform node = query_transform(transform);
    std::vector<PhysicsShapeQueryResult> hits;
    for (const auto& body : owner.members) {
        if (query_accepts(query, *body, should_hit_triggers, ignored_body.value)) {
            collect_proximity_features(query, query_shape.get(), node * query.node_from_body, node,
                                       *body->body->getCollisionShape(),
                                       body->body->getWorldTransform(), max_distance,
                                       body->identity, hits);
        }
    }
    limit_collector(hits, capacity);
    return hits;
}

std::vector<PhysicsShapeQueryResult>
physics_world_collect_shape_cast(PhysicsWorldHandle world, PhysicsShapeHandle shape,
                                 std::array<double, 4> rotation, std::array<double, 3> from,
                                 std::array<double, 3> to, bool should_hit_triggers,
                                 PhysicsBodyHandle ignored_body, std::size_t capacity) {
    auto& owner = world_at(world);
    const auto& query = shape_at(shape);
    const QueryShape query_shape(query);
    const btTransform from_node = query_transform(PhysicsTransform{from, rotation});
    const btTransform to_node = query_transform(PhysicsTransform{to, rotation});
    struct Collector final : btCollisionWorld::ConvexResultCallback {
        const PhysicsShapeState& query;
        const btConvexShape& convex;
        const btTransform& from_node;
        const btTransform& to_node;
        bool include_triggers;
        std::uint32_t ignored;
        std::vector<PhysicsShapeQueryResult> hits;
        Collector(const PhysicsShapeState& q, const btConvexShape& shape, const btTransform& from,
                  const btTransform& to, bool triggers, std::uint32_t ignore)
            : query(q), convex(shape), from_node(from), to_node(to), include_triggers(triggers),
              ignored(ignore) {}
        bool needsCollision(btBroadphaseProxy* proxy) const override {
            const auto* body =
                body_entry_of(static_cast<const btCollisionObject*>(proxy->m_clientObject));
            return body && query_accepts(query, *body, include_triggers, ignored);
        }
        btScalar addSingleResult(btCollisionWorld::LocalConvexResult& result,
                                 bool normal_in_world) override {
            const auto* body = body_entry_of(result.m_hitCollisionObject);
            if (!body)
                return btScalar(1);
            btTransform hit_node = from_node;
            hit_node.setOrigin(
                from_node.getOrigin().lerp(to_node.getOrigin(), result.m_hitFraction));
            btPointCollector point;
            point.m_hasResult = true;
            point.m_distance = 0;
            point.m_pointInWorld = result.m_hitPointLocal;
            point.m_normalOnBInWorld =
                normal_in_world ? result.m_hitNormalLocal
                                : result.m_hitCollisionObject->getWorldTransform().getBasis() *
                                      result.m_hitNormalLocal;
            select_parallel_capsule_feature(point, convex, hit_node * query.node_from_body,
                                            *result.m_hitCollisionObject->getCollisionShape(),
                                            result.m_hitCollisionObject->getWorldTransform());
            select_capsule_box_feature(point, query, hit_node,
                                       *result.m_hitCollisionObject->getCollisionShape(),
                                       result.m_hitCollisionObject->getWorldTransform());
            auto hit = shape_query_hit(point, hit_node, result.m_hitFraction);
            hit.body_identity = body->identity;
            hits.push_back(hit);
            return btScalar(1);
        }
    } collector(query, query_shape.get(), from_node, to_node, should_hit_triggers,
                ignored_body.value);
    const auto from_shape = from_node * query.node_from_body;
    const auto to_shape = to_node * query.node_from_body;
    btVector3 sweep_low, sweep_high, end_low, end_high;
    query_shape.get().getAabb(from_shape, sweep_low, sweep_high);
    query_shape.get().getAabb(to_shape, end_low, end_high);
    sweep_low.setMin(end_low);
    sweep_high.setMax(end_high);
    for (const auto& body : owner.members) {
        if (!query_accepts(query, *body, should_hit_triggers, ignored_body.value))
            continue;
        const auto* target = body->body->getCollisionShape();
        btVector3 target_low, target_high;
        target->getAabb(body->body->getWorldTransform(), target_low, target_high);
        if (!TestAabbAgainstAabb2(sweep_low, sweep_high, target_low, target_high))
            continue;
        if (target->isConvex()) {
            const QueryShape target_query(static_cast<const btConvexShape&>(*target));
            btCollisionWorld::objectQuerySingle(&query_shape.get(), from_shape, to_shape,
                                                body->body.get(), &target_query.get(),
                                                body->body->getWorldTransform(), collector, 0);
        } else {
            btCollisionWorld::objectQuerySingle(&query_shape.get(), from_shape, to_shape,
                                                body->body.get(), target,
                                                body->body->getWorldTransform(), collector, 0);
        }
    }
    limit_collector(collector.hits, capacity);
    return std::move(collector.hits);
}
#endif

} // namespace bbl::pal
