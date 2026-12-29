/** A tile cache's obstacles. */

#include <bblite/pal_navigation.hpp>
#include <bblite/runtime.hpp>

#include <optional>
#include <stdexcept>

namespace bbl::upstream {

bbl::pal::NavObstacleHandle add_box_obstacle(
    bbl::pal::NavigationHandle plugin,
    Vec3d position,
    Vec3d half_extents,
    double angle) {
    // A refused add is null upstream, and every reached use of the handle
    // is a later removeObstacle, so the refusal surfaces here rather than
    // as a remove that silently names nothing.
    const std::optional<bbl::pal::NavObstacleHandle> added =
        bbl::pal::navigation_add_box_obstacle(
            plugin,
            nav_vec3(position),
            nav_vec3(half_extents),
            static_cast<float>(angle));
    if (!added) {
        throw std::runtime_error(
            "addBoxObstacle failed: the tile cache holds no room for "
            "another obstacle.");
    }
    return *added;
}

bbl::pal::NavObstacleHandle add_cylinder_obstacle(
    bbl::pal::NavigationHandle plugin,
    Vec3d position,
    double radius,
    double height) {
    const std::optional<bbl::pal::NavObstacleHandle> added =
        bbl::pal::navigation_add_cylinder_obstacle(
            plugin,
            nav_vec3(position),
            static_cast<float>(radius),
            static_cast<float>(height));
    if (!added) {
        throw std::runtime_error(
            "addCylinderObstacle failed: the tile cache holds no room for "
            "another obstacle.");
    }
    return *added;
}

void remove_obstacle(
    bbl::pal::NavigationHandle plugin,
    bbl::pal::NavObstacleHandle obstacle) {
    bbl::pal::navigation_remove_obstacle(plugin, obstacle);
}

void update_nav_mesh_obstacles(bbl::pal::NavigationHandle plugin) {
    bbl::pal::navigation_update_obstacles(plugin);
}

} // namespace bbl::upstream
