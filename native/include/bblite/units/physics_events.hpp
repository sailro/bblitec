#pragma once

/**
 * The records a physics step reports. The generated `physics.hpp` includes
 * them after `PhysicsBody`, which they hold by value.
 */

#include <bblite/js_data.hpp>
#include <bblite/pal_physics.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/physics_api.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <optional>
#include <unordered_map>
#include <vector>

namespace bbl::upstream {

/** src/physics/havok.ts `PhysicsAggregate`. */
struct PhysicsAggregate {
    PhysicsBody body{};
    PhysicsShape shape{};
};

struct PhysicsCollisionInfo {
    PhysicsCollisionType type = PhysicsCollisionType::FINISHED;
    Vec3d point{};
    Vec3d normal{};
    double impulse = 0.0;
    PhysicsBody collider{};
    double collider_index = 0.0;
    PhysicsBody collided_against{};
    double collided_against_index = 0.0;
    double distance = 0.0;
};

struct PhysicsRaycastResult {
    bool has_hit = false;
    Vec3d hit_point{};
    Vec3d hit_normal{};
    double hit_distance = 0.0;
    double triangle_index = -1.0;
    js::Nullable<PhysicsBody> body{};
    double body_index = -1.0;
};

/** The body a native id names, with its instance's index. */
struct PhysicsBodyInstance {
    PhysicsBody body;
    pal::PhysicsBodyHandle handle;
    double index{};
};

struct PhysicsEventState {
    bool draining = false;
    std::optional<std::vector<PhysicsBody>> removed;
    std::unordered_map<std::uint32_t, PhysicsBodyInstance> bodies_by_native_id;
};

} // namespace bbl::upstream

namespace bbl::js {

template <> struct ValueHash<upstream::PhysicsBody> {
    [[nodiscard]] std::size_t operator()(const upstream::PhysicsBody& body) const noexcept {
        return std::hash<std::uint32_t>{}(body.handle.value);
    }
};

} // namespace bbl::js

namespace bbl::upstream {

struct ThinPhysicsState {
    ThinScaledShapes scaled_shapes;
    PhysicsBody body;
    std::vector<pal::PhysicsBodyHandle> handles;
    pal::PhysicsTransform transform{{0.0, 0.0, 0.0}, {0.0, 0.0, 0.0, 1.0}};
    std::array<double, 4> rotation{0.0, 0.0, 0.0, 1.0};
    std::vector<double> scales;
    std::vector<double> scratch;
    std::vector<double> inverse;
    /** The world matrix `inverse` and `carrier_identity` were derived from. */
    std::optional<std::array<float, 16>> carrier;
    bool carrier_identity = false;
    bool warned = false;
    /** The pin's `PoseRejection`; zero when there is none. */
    double rejected_prestep = 0.0;
    std::vector<std::uint8_t> pending_actions;
};

} // namespace bbl::upstream
