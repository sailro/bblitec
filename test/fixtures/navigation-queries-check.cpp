// The generated navigation queries over a mesh of the pin's own build, each
// result printed for the test to compare with the pinned module's.
#include "pal_navigation_recast.cpp"
#include "navigation_queries.hpp"
#include "navigation_scenario.hpp"
#include <cstdio>

namespace {
void print(const char* name, std::initializer_list<bbl::Vec3d> points) {
    std::printf("%s", name);
    for (const auto& point : points)
        std::printf(" %.17g %.17g %.17g", point.x, point.y, point.z);
    std::printf("\n");
}
} // namespace

int main() try {
    using namespace bbl;
    const auto plugin = pal::navigation_create_plugin();
    bool refused = false;
    try {
        static_cast<void>(upstream::nav_raycast(plugin, {}, {}));
    } catch (const std::exception&) {
        refused = true;
    }
    if (!refused)
        throw std::runtime_error("a query without a navmesh was answered");
    pal::navigation_create_solo_nav_mesh(plugin, scenario_geometry,
                                         upstream::solo_nav_mesh_build(scenario_geometry, {}),
                                         upstream::navigation_query_max_nodes);
    const auto ray = [&](Vec3d start, Vec3d end) {
        const auto result = upstream::nav_raycast(plugin, start, end);
        if (result.hit)
            print("ray", {result.hit_point});
        else
            print("ray", {});
    };
    for (const auto& [start, end] : scenario_segments) {
        print("closest", {upstream::nav_closest_point(plugin, start)});
        ray(start, end);
        std::printf("path");
        for (const auto& point : upstream::nav_compute_path(plugin, start, end))
            std::printf(" %.17g %.17g %.17g", point.x, point.y, point.z);
        std::printf("\n");
    }
    ray(scenario_off_mesh, scenario_segments.front().second);
    const auto crowd = pal::navigation_create_crowd(plugin, 4, 0.5f);
    const int agent =
        pal::navigation_add_agent(crowd, -8, 0, -8, {0.5f, 2, 8, 3, 4, 8, 1, 7, 0, 0});
    upstream::agent_goto(crowd, 3, {8, 0, 8});
    std::vector<Vec3d> targets;
    for (const auto& segment : scenario_segments)
        targets.push_back(segment.second);
    targets.push_back(scenario_off_mesh);
    for (const auto& target : targets) {
        upstream::agent_goto(crowd, agent, target);
        for (int step = 0; step < 30; ++step)
            pal::navigation_update_crowd(crowd, 1.0f / 60.0f);
        const auto position = pal::navigation_agent_position(crowd, agent).value();
        print("agent", {{position.x, position.y, position.z}});
    }
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
