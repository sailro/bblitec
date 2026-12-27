// The platform announces one gamepad connecting, then leaving, twice: the page's listeners see
// the first pair, with getGamepads reporting the pad between, and remove themselves.
#include "program.hpp"
#include <bblite/pal_dom_gamepads.hpp>

namespace {
bool connected = false;
constexpr bbl::GamepadHandle pad{7, 0};
int reads = 0;
} // namespace

namespace bbl {
Engine create_engine(EngineOptions) { return {}; }
js::Array<js::Nullable<GamepadHandle>> platform_gamepads(Engine&) {
    ++reads;
    js::Array<js::Nullable<GamepadHandle>> pads;
    if (connected)
        pads.push_back(pad);
    return pads;
}
double gamepad_index(Engine&, GamepadHandle gamepad) { return gamepad.index; }
bool gamepad_connected(Engine&, GamepadHandle) { return connected; }
std::string gamepad_mapping(Engine&, GamepadHandle) { return "standard"; }
js::Array<double> gamepad_axes(Engine&, GamepadHandle) { return {0.25, -1.0}; }
js::Array<GamepadButtonHandle> gamepad_buttons(Engine&, GamepadHandle gamepad) {
    return {GamepadButtonHandle{gamepad, 3}};
}
bool gamepad_button_pressed(Engine&, GamepadButtonHandle button) { return button.index == 3; }
double gamepad_button_value(Engine&, GamepadButtonHandle) { return 0.5; }
void start_engine(Engine& engine) {
    for (const bool now : {true, false, true, false}) {
        connected = now;
        if (const auto batch = dom_gamepad_input(engine, {GamepadConnection{pad, now}}))
            dispatch_dom_batch(engine, batch);
    }
    if (reads != 1)
        throw std::runtime_error("The gamepad listeners did not run once each.");
}
} // namespace bbl
