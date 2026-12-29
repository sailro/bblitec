#pragma once

/** The lanes a node's transform is composed from. */

#include <bblite/runtime.hpp>

#include <array>
#include <cstddef>

namespace bbl::upstream {

// The lanes src/scene/world-matrix-state.ts composeTrsLocalMatrix reads off
// a SceneNode, for a transform that is not a record's own: an imported
// clone root's outer position and rotation, a .babylon node's TRS.
struct TrsLanes {
    Vec3 rotation{};
    Vec3 scaling{1.0f, 1.0f, 1.0f};
    Vec3d position{};
    bool has_rotation_quaternion = false;
    Vec4 rotation_quaternion{0.0f, 0.0f, 0.0f, 1.0f};
};

// Observable imported-root values remain JavaScript numbers until matrix storage.
struct TrsLanes64 {
    Vec3d rotation{};
    Vec3d scaling{1, 1, 1};
    Vec3d position{};
    bool has_rotation_quaternion = false;
    Vec4d rotation_quaternion{0, 0, 0, 1};
};

// The allocateMat4() Float32Array store: the composition narrowed once,
// which is what every GPU consumer reads.
inline std::array<float, 16> narrow_mat4(const std::array<double, 16>& local) {
    std::array<float, 16> world{};
    for (std::size_t cell = 0; cell < 16; ++cell) {
        world[cell] = static_cast<float>(local[cell]);
    }
    return world;
}

inline bool outer_transform_is_identity(const MeshRecord& mesh) {
    const auto& position = mesh.outer_position;
    const auto& scale = mesh.outer_scaling;
    const auto& rotation = mesh.outer_rotation;
    const auto& quaternion = mesh.outer_rotation_quaternion;
    return position.x == 0 && position.y == 0 && position.z == 0 && scale.x == 1 && scale.y == 1 &&
           scale.z == 1 &&
           (mesh.outer_has_rotation_quaternion
                ? quaternion.x == 0 && quaternion.y == 0 && quaternion.z == 0 && quaternion.w == 1
                : rotation.x == 0 && rotation.y == 0 && rotation.z == 0);
}

} // namespace bbl::upstream
