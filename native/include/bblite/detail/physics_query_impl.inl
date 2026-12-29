/** The shape queries: their assembly and result slots, over the PAL's collectors. */

#include <bblite/units/physics.hpp>

#include <array>

namespace bbl::upstream {
namespace {

PhysicsShapeQueryResult shape_query_result(const pal::PhysicsShapeQueryResult& hit) {
    const auto vector = [](const std::array<double, 3>& slot) {
        return Vec3d{slot[0], slot[1], slot[2]};
    };
    return PhysicsShapeQueryResult{hit.has_hit, hit.distance_or_fraction,
        vector(hit.input_point), vector(hit.point), vector(hit.input_normal), vector(hit.normal)};
}

} // namespace

PhysicsShapeQueryResult shape_proximity(
    PhysicsWorldHandle world, PhysicsShape shape, Vec3d position,
    std::array<double, 4> rotation, double max_distance, bool should_hit_triggers) {
    return shape_query_result(pal::physics_world_shape_proximity(
        physics_world_record(world).handle, shape.handle,
        pal::PhysicsTransform{{position.x, position.y, position.z}, rotation},
        max_distance, should_hit_triggers));
}

PhysicsShapeQueryResult shape_cast(
    PhysicsWorldHandle world, PhysicsShape shape, std::array<double, 4> rotation,
    Vec3d from, Vec3d to, bool should_hit_triggers, pal::PhysicsBodyHandle ignored_body) {
    return shape_query_result(pal::physics_world_shape_cast(
        physics_world_record(world).handle, shape.handle, rotation,
        {from.x, from.y, from.z}, {to.x, to.y, to.z}, should_hit_triggers, ignored_body));
}

} // namespace bbl::upstream
