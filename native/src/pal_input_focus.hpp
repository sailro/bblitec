#pragma once

#include <bblite/runtime.hpp>

namespace bbl {

inline void set_ui_focus_visible(Engine& engine, bool visible) {
    if (engine.ui_focus_visible != visible) {
        engine.ui_focus_visible = visible;
        ++engine.ui_focus_revision;
    }
}

} // namespace bbl
