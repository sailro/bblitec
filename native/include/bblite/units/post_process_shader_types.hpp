#pragma once

/** A post-process shader's record. */

#include <cstdint>

namespace bbl::upstream {

struct PostProcessShaderInfo {
    /** The block's size, rounded by the pin's own align16. */
    std::uint32_t uniform_byte_length = 0;
    /** The binding the pin's own getUniformBinding gives it. */
    std::uint32_t uniform_binding = 0;
    /**
     * The deployed module this pass loads, shared with every other pass whose
     * composed text came out identical.
     */
    std::uint32_t module_index = 0;
};

} // namespace bbl::upstream
