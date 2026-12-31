#pragma once

/** The Detour queries the navigation plugin asks. */

#include <bblite/mesh_cpu_streams.hpp>
#include <bblite/pal_navigation.hpp>
#include <bblite/runtime.hpp>

#include <array>
#include <cstdint>
#include <vector>

namespace bbl::upstream {

/** One `NavMeshQuery` call: its raw outputs, and whether Detour reported success. */
struct NavQueryResult : bbl::pal::NavQueryScratch {
    bool success = false;
};

/** A double the port carries, at the float width the seam takes. */
inline bbl::pal::NavVec3 nav_vec3(Vec3d value) {
    return bbl::pal::NavVec3{static_cast<float>(value.x), static_cast<float>(value.y),
                             static_cast<float>(value.z)};
}

struct NavPathResult {
    std::vector<std::uint32_t> polys;
    bool success = false;
};

struct NavStraightPathResult {
    std::vector<float> points;
    double count = 0;
    bool success = false;
};

namespace {

[[maybe_unused]] std::array<double, 3> query_lanes(Vec3d value) {
    return {value.x, value.y, value.z};
}

[[maybe_unused]] Vec3d query_point(const NavQueryResult& result) {
    return Vec3d{result.point.x, result.point.y, result.point.z};
}

[[maybe_unused]] NavQueryResult query_nearest_poly(bbl::pal::NavigationHandle plugin,
                                                   Vec3d position, Vec3d half_extents) {
    NavQueryResult result;
    result.position = query_lanes(position);
    result.extents = query_lanes(half_extents);
    result.success =
        bbl::pal::navigation_status_succeed(bbl::pal::navigation_raw_nearest_poly(plugin, result));
    return result;
}

[[maybe_unused]] NavQueryResult query_closest_point(bbl::pal::NavigationHandle plugin,
                                                    Vec3d position, Vec3d half_extents) {
    NavQueryResult result;
    result.position = query_lanes(position);
    result.extents = query_lanes(half_extents);
    result.success =
        bbl::pal::navigation_status_succeed(bbl::pal::navigation_raw_closest_point(plugin, result));
    return result;
}

[[maybe_unused]] NavQueryResult query_closest_point_on_poly(bbl::pal::NavigationHandle plugin,
                                                            double poly_ref, Vec3d position) {
    NavQueryResult result;
    result.poly_ref = poly_ref;
    result.position = query_lanes(position);
    result.success = bbl::pal::navigation_status_succeed(
        bbl::pal::navigation_raw_closest_point_on_poly(plugin, result));
    return result;
}

[[maybe_unused]] NavQueryResult query_raycast(bbl::pal::NavigationHandle plugin, double start_ref,
                                              Vec3d start, Vec3d end) {
    NavQueryResult result;
    result.poly_ref = start_ref;
    result.position = query_lanes(start);
    result.end = query_lanes(end);
    result.success =
        bbl::pal::navigation_status_succeed(bbl::pal::navigation_raw_raycast(plugin, result));
    return result;
}

[[maybe_unused]] NavPathResult query_find_path(bbl::pal::NavigationHandle plugin, double start_ref,
                                               double end_ref, Vec3d start, Vec3d end,
                                               double max_polys) {
    NavPathResult result;
    result.success = bbl::pal::navigation_status_succeed(bbl::pal::navigation_raw_find_path(
        plugin, start_ref, end_ref, query_lanes(start), query_lanes(end), max_polys, result.polys));
    return result;
}

[[maybe_unused]] NavStraightPathResult
query_find_straight_path(bbl::pal::NavigationHandle plugin, Vec3d start, Vec3d end,
                         const std::vector<std::uint32_t>& polys, double max_points,
                         double options) {
    NavStraightPathResult result;
    result.success = bbl::pal::navigation_status_succeed(
        bbl::pal::navigation_raw_straight_path(plugin, query_lanes(start), query_lanes(end), polys,
                                               max_points, options, result.points, result.count));
    return result;
}

} // namespace

struct NavComputedPath {
    std::vector<Vec3d> path;
    bool success = false;
};

namespace {

[[maybe_unused]] MeshCpuStreamsView navigation_mesh_cpu_streams(const Engine& engine,
                                                                MeshHandle handle) {
    const auto& mesh = bbl::handle_at(engine.meshes, handle);
    const auto* geometry =
        mesh.geometry < engine.geometries.size() ? &engine.geometries[mesh.geometry] : nullptr;
    return MeshCpuStreamsView(mesh, geometry);
}

} // namespace

} // namespace bbl::upstream
