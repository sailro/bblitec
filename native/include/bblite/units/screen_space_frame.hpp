#pragma once

/** A screen-space task's size and frame. */

#include <bblite/runtime.hpp>

#include <cstdint>

namespace bbl::upstream {

/** The pin's `computeScreenSpaceScaledSize`: an owned target's extent. */
struct ScreenSpaceScaledSize {
    std::uint32_t width = 0;
    std::uint32_t height = 0;
};

ScreenSpaceScaledSize screen_space_scaled_size(double width, double height, double scale);

/**
 * One frame of one task, lowered from the pin's own `execute`: samples the
 * live settings, advances the temporal state and fills every uniform block.
 * The backend encodes what it decided.
 */
ScreenSpaceFrameDecision screen_space_frame(Engine& engine, TaskHandle handle,
                                            const ScreenSpaceFrameInputs& inputs);

} // namespace bbl::upstream
