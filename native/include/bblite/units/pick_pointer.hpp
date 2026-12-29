#pragma once

/** The pointer a pick reads. */

#include <array>

namespace bbl::upstream {

/**
 * What `pickAsyncImpl`'s preamble hands the rest of the pick: the viewport
 * extent (`w`, `h`) the sheared projection and the readback are built at,
 * the sampled point inside it, and the unsheared view projection (`vp`).
 */
struct PickPointer {
    double w = 0.0;
    double h = 0.0;
    double sample_x = 0.0;
    double sample_y = 0.0;
    std::array<float, 16> view_projection{};
};

} // namespace bbl::upstream
