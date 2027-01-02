#include "../../artifacts/ui-window-measures/program.hpp"
#include "pal_ui_rml.cpp"
#include "ui-headless-fixture.hpp"

namespace bbl::pal {
// The host's own measures.
UiClientRect window_viewport_size() {
    UiClientRect size;
    size.width = 640;
    size.height = 480;
    return size;
}
} // namespace bbl::pal
