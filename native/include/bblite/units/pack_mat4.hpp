#pragma once

/** The fast path of the pin's `packMat4IntoF32`. */

#include <algorithm>
#include <array>
#include <cstddef>

namespace bbl::upstream {

// src/math/pack-mat4-into-f32.ts#packMat4IntoF32
// One matrix, source offset zero: `view.set(src, offset)`.
inline void pack_mat4_into_f32(float* view, const std::array<float, 16>& mat,
                               double offset_floats) {
    std::copy_n(mat.data(), 16, view + static_cast<std::size_t>(offset_floats));
}

} // namespace bbl::upstream
