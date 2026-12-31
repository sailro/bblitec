#pragma once

/** The frame a reflection pass reads. */

#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <span>

namespace bbl::upstream {

/** What one frame resolved of an SSR task's inputs; the composite reads its size and environment. */
struct SsrFrame {
    const CameraRecord& camera;
    std::uint32_t width = 0, height = 0;
    std::uint32_t traced_width = 0, traced_height = 0;
    std::uint32_t color_mips = 1;
    double environment_scale = 0, environment_offset = 0;
    bool has_environment = false;
};

inline void pack_ssr_matrix(std::span<float> data, const std::array<float, 16>& matrix,
                            double offset) {
    std::copy(matrix.begin(), matrix.end(), data.begin() + static_cast<std::ptrdiff_t>(offset));
}

} // namespace bbl::upstream
