#pragma once

#include <bblite/runtime.hpp>

/** Ends an element as the realm does once the program holds no reference to it. */
inline void let_go_of(bbl::Engine& engine, bbl::UiElementHandle element) {
    engine.released_ui_elements->push_back({element.value, element.generation});
    bbl::reclaim_ui_elements(engine);
    bbl::offer_retired_ui_slots(engine);
}
