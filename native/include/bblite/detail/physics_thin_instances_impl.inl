/** The opt-ins of the thin-instance bodies. */

#include <bblite/units/physics.hpp>

namespace bbl::upstream {

void enable_havok_thin_instance_physics(PhysicsWorldHandle handle, bool enable_teleport) {
    auto& world = physics_world_record(handle);
    if (!world.thin_enabled) {
        world.thin_enabled = true;
        world.thin_teleport = enable_teleport;
    }
}

void enable_havok_thin_instance_advanced_physics(PhysicsWorldHandle handle) { physics_world_record(handle).thin_advanced = true; }

} // namespace bbl::upstream
