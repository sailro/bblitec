#pragma once

/** The local composition and product a glTF pose is built with, over the pin's own matrices. */

#include <bblite/units/gltf_animation.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>

namespace bbl::gltf_detail {
namespace {

[[maybe_unused]] void gltf_animation_compose(GltfAnimationFloats& out, double offset, double tx,
                                             double ty, double tz, double rx, double ry, double rz,
                                             double rw, double sx, double sy, double sz) {
    const auto matrix = upstream::compose_trs({tx, ty, tz}, {rx, ry, rz, rw}, {sx, sy, sz});
    std::copy(matrix.begin(), matrix.end(), out.begin() + static_cast<std::size_t>(offset));
}

[[maybe_unused]] void gltf_animation_multiply(GltfAnimationFloats& out, double offset,
                                              const GltfAnimationFloats& left, double left_offset,
                                              const GltfAnimationFloats& right,
                                              double right_offset) {
    Matrix matrix{};
    upstream::mat4_multiply_into(matrix, 0, left, static_cast<std::int64_t>(left_offset), right,
                                 static_cast<std::int64_t>(right_offset));
    std::copy(matrix.begin(), matrix.end(), out.begin() + static_cast<std::size_t>(offset));
}

} // namespace
} // namespace bbl::gltf_detail
