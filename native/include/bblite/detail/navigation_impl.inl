/** The navigation plugin's crowd calls, over the PAL. */

#include <bblite/features/has_nav_crowd.hpp>
#include <bblite/pal_navigation.hpp>
#include <bblite/runtime.hpp>

#include <optional>

namespace bbl::upstream {
bbl::pal::NavigationHandle create_navigation_plugin() {
    return bbl::pal::navigation_create_plugin();
}

#if BBLITE_HAS_NAV_CROWD
bbl::pal::NavCrowdHandle create_nav_crowd(
    bbl::pal::NavigationHandle plugin,
    double max_agents,
    double max_agent_radius) {
    return bbl::pal::navigation_create_crowd(
        plugin,
        static_cast<int>(max_agents),
        static_cast<float>(max_agent_radius));
}

double add_agent(
    bbl::pal::NavCrowdHandle crowd,
    Vec3d position,
    const bbl::pal::NavAgentParams& params) {
    return static_cast<double>(bbl::pal::navigation_add_agent(
        crowd,
        static_cast<float>(position.x),
        static_cast<float>(position.y),
        static_cast<float>(position.z),
        params));
}

// updateNavCrowd: one dtCrowd step at the delta the scene passes.
void update_nav_crowd(
    bbl::pal::NavCrowdHandle crowd,
    double delta_seconds) {
    bbl::pal::navigation_update_crowd(
        crowd,
        static_cast<float>(delta_seconds));
}

// getAgentPosition: the pin reads through an optional chain and answers
// {0, 0, 0} when the crowd holds no agent at that index.
Vec3d get_agent_position(
    bbl::pal::NavCrowdHandle crowd,
    double index) {
    const std::optional<bbl::pal::NavVec3> position =
        bbl::pal::navigation_agent_position(
            crowd, static_cast<int>(index));
    if (!position) {
        return Vec3d{0.0, 0.0, 0.0};
    }
    return Vec3d{position->x, position->y, position->z};
}
#endif

} // namespace bbl::upstream
