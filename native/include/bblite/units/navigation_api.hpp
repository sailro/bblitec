#pragma once

/** The navigation plugin's calls. */

#include <bblite/js_data.hpp>
#include <bblite/pal_navigation.hpp>
#include <bblite/features/has_nav_tile_cache.hpp>
#include <bblite/runtime.hpp>

#include <vector>

namespace bbl::upstream {

#if BBLITE_HAS_NAV_TILE_CACHE
bbl::pal::NavObstacleHandle add_box_obstacle(bbl::pal::NavigationHandle plugin, Vec3d position,
                                             Vec3d half_extents, double angle);

bbl::pal::NavObstacleHandle add_cylinder_obstacle(bbl::pal::NavigationHandle plugin, Vec3d position,
                                                  double radius, double height);

void remove_obstacle(bbl::pal::NavigationHandle plugin, bbl::pal::NavObstacleHandle obstacle);

void update_nav_mesh_obstacles(bbl::pal::NavigationHandle plugin);
#endif

bbl::pal::NavigationHandle create_navigation_plugin();

bbl::pal::NavDebugGeometry create_debug_nav_mesh_geometry(bbl::pal::NavigationHandle plugin);

void update_nav_crowd(bbl::pal::NavCrowdHandle crowd, double delta_seconds);

bbl::pal::NavCrowdHandle create_nav_crowd(bbl::pal::NavigationHandle plugin, double max_agents,
                                          double max_agent_radius);

double add_agent(bbl::pal::NavCrowdHandle crowd, Vec3d position,
                 const bbl::pal::NavAgentParams& params);

Vec3d get_agent_position(bbl::pal::NavCrowdHandle crowd, double index);

void create_nav_mesh(Engine& engine, bbl::pal::NavigationHandle plugin,
                     const std::vector<MeshHandle>& meshes,
                     const bbl::pal::NavMeshBuildParams& params);

struct NavRaycastResult {
    bool hit = false;
    Vec3d hit_point{};
};

NavRaycastResult nav_raycast(bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end);

Vec3d nav_closest_point(bbl::pal::NavigationHandle plugin, Vec3d position);

std::vector<Vec3d> nav_compute_path(bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end);

void agent_goto(bbl::pal::NavCrowdHandle crowd, double index, Vec3d destination);

struct NavMeshSource {
    bbl::js::NumericArrayView positions;
    bbl::js::NumericArrayView indices;
};

bbl::pal::NavMeshGeometry merge_nav_mesh_sources(const std::vector<NavMeshSource>& sources,
                                                 bool doNotReverseIndices);

void create_nav_mesh_from_sources(bbl::pal::NavigationHandle plugin,
                                  const std::vector<NavMeshSource>& sources,
                                  const bbl::pal::NavMeshBuildParams& params,
                                  bool doNotReverseIndices);

bool nav_closest_point_within_into(bbl::pal::NavigationHandle plugin, Vec3d position,
                                   Vec3d halfExtents, Vec3d& out);

bool nav_ray_blocked_fast(bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end);

void dispose_navigation_plugin(bbl::pal::NavigationHandle plugin);

} // namespace bbl::upstream
