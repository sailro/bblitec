#pragma once

/** The container a GLB file parses to. */

#include <bblite/ts_runtime.hpp>

#include <cstddef>

namespace bbl::upstream {

/** A GLB file's document and the range of its binary chunk. */
struct ParsedGlbContainer {
    ts::JsonValue json;
    std::size_t bin_offset = 0;
    std::size_t bin_length = 0;
};

} // namespace bbl::upstream
