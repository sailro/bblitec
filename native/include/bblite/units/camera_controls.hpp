#pragma once

/** The scene callbacks an attached camera control removes. */

#include <bblite/js_data.hpp>
#include <bblite/snapshot_list.hpp>

#include <cstddef>

namespace bbl {

/** `callbacks.splice(index, count)`. */
inline void camera_control_remove_callback(SnapshotList<js::Callback<void(double)>>& callbacks,
                                           double index, double count) {
    const auto offset = static_cast<std::size_t>(index);
    const auto length = static_cast<std::size_t>(count);
    callbacks.erase(callbacks.begin() + static_cast<std::ptrdiff_t>(offset),
                    callbacks.begin() + static_cast<std::ptrdiff_t>(offset + length));
}

} // namespace bbl
