#pragma once

/** The box a thin-instance cull reads. */

#include <array>

namespace bbl::upstream {

/** The box a cull bounds a mesh with. */
struct ThinCullBox {
    std::array<float, 3> minimum{}, maximum{};
};

} // namespace bbl::upstream
