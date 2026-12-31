#pragma once

/** The world of a camera under a parent. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <array>
#include <type_traits>

namespace bbl::upstream {

// src/scene/world-matrix-state.ts getWorldMatrix: with a parent the world
// is multiplyMat4IntoBuffer(out, 0, parent.worldMatrix, 0, local, 0) — parent
// on the left, the camera's own look-at local on the right. The record's
// parent_world is the imported camera's fixup-node world, written by the
// glTF loader.
template <typename Scalar>
std::array<Scalar, 16> camera_parented_world(const CameraRecord& camera,
                                             const std::array<Scalar, 16>& local) {
    std::array<Scalar, 16> world{};
    if constexpr (std::is_same_v<Scalar, double>)
        mat4_multiply_into_f64(world, 0, camera.parent_world, 0, local, 0);
    else
        mat4_multiply_into(world, 0, camera.parent_world, 0, local, 0);
    return world;
}

} // namespace bbl::upstream
