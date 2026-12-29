#pragma once

/** A text's pixel position. */

#include <bblite/runtime.hpp>

#include <stdexcept>

namespace bbl {

/** A source write to one component of `layer.positionPx`. */
inline void text_write_position_px(TextLayerState& layer, int axis, double value) {
    if (axis == 0)
        layer.position_px.x = value;
    else if (axis == 1)
        layer.position_px.y = value;
    else
        throw std::out_of_range("Text layer position component");
}

} // namespace bbl
