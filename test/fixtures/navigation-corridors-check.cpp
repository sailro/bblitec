// The corridor to one goal from each start of the scenario, over a mesh of
// the pin's own build, printed for the test to compare with the pinned WASM's.
#include "pal_navigation_recast.cpp"
#include "navigation_queries.hpp"
#include "navigation_scenario.hpp"
#include <cstdio>

int main() try {
    using namespace bbl;
    const auto plugin = pal::navigation_create_plugin();
    pal::navigation_create_solo_nav_mesh(plugin, scenario_geometry,
                                         upstream::solo_nav_mesh_build(scenario_geometry, {}),
                                         upstream::navigation_query_max_nodes);
    const auto nearest = [&](const std::array<double, 3>& position) {
        pal::NavQueryScratch scratch;
        scratch.position = position;
        scratch.extents = scenario_extents;
        static_cast<void>(pal::navigation_raw_nearest_poly(plugin, scratch));
        return scratch.poly_ref;
    };
    const double goal = nearest(scenario_goal);
    for (const auto& start : scenario_starts) {
        std::vector<std::uint32_t> polys;
        static_cast<void>(pal::navigation_raw_find_path(plugin, nearest(start), goal, start,
                                                        scenario_goal, 256, polys));
        for (std::size_t index = 0; index < polys.size(); ++index)
            std::printf("%s%u", index == 0 ? "" : " ", polys[index]);
        std::printf("\n");
    }
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
