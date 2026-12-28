#include "ui-let-go.hpp"
#include "pal_ui_rml.cpp"
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("UI focus fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "style", "position:absolute;left:20px;top:20px;");
        const auto label = ui_create_element(engine, "label");
        // A native press must resolve the live generation, not the slot's first owner.
        const auto retired = ui_create_element(engine, "button");
        let_go_of(engine, retired);
        const auto input = ui_create_element(engine, "input");
        assert(input.value == retired.value && input.generation != retired.generation);
        ui_set_attribute(engine, input, "type", "range");
        ui_set_attribute(engine, input, "min", "0");
        ui_set_attribute(engine, input, "max", "4");
        ui_set_attribute(engine, input, "step", "0.05");
        ui_set_form_value(engine, input, "1");
        ui_set_attribute(engine, input, "style", "width:240px;height:20px;margin:0;");
        ui_append_child(engine, label, input);
        ui_append_child(engine, panel, label);
        const auto button = ui_create_element(engine, "button");
        ui_set_text(engine, button, "Pause");
        ui_append_child(engine, panel, button);
        ui_append_to_root(engine, panel);
        int input_focuses = 0, ancestor_focuses = 0, changes = 0, clicks = 0;
        int input_blurs = 0, bubbled_blurs = 0;
        ui_on_event(engine, input, "focus", [&](const PlatformMouseEvent&) { ++input_focuses; });
        for (const auto& ancestor : {panel, label})
            ui_on_event(engine, ancestor, "focus",
                        [&](const PlatformMouseEvent&) { ++ancestor_focuses; });
        ui_on_event(engine, input, "input", [&](const PlatformMouseEvent&) { ++changes; });
        on_dom_pointer(engine, DomEventTarget::document(), "click", 1,
                       [&](const PlatformMouseEvent&) { ++clicks; });
        on_dom_pointer(engine, DomEventTarget::node(input), "blur", 2,
                       [&](const PlatformMouseEvent& event) {
                           ++input_blurs;
                           assert(!event.dom->bubbles && !event.dom->cancelable);
                           assert(event.dom->related_target == DomEventTarget::node(button));
                           assert(ui_active_element(engine).value == invalid_handle);
                       });
        on_dom_pointer(engine, DomEventTarget::document(), "blur", 3,
                       [&](const PlatformMouseEvent&) { ++bubbled_blurs; });
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto send = [&](SDL_Event event) {
            static_cast<void>(pal::handle_ui_rml_event(runtime, event));
            pal::update_ui_rml_runtime(runtime, 640, 480);
        };
        SDL_Event motion{};
        motion.type = SDL_EVENT_MOUSE_MOTION;
        motion.motion.x = 100;
        motion.motion.y = 30;
        send(motion);
        SDL_Event press{};
        press.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        press.button.button = SDL_BUTTON_LEFT;
        press.button.x = 100;
        press.button.y = 30;
        send(press);
        press.type = SDL_EVENT_MOUSE_BUTTON_UP;
        send(press);
        assert(ui_active_element(engine) == input);
        assert(input_focuses == 1 && ancestor_focuses == 0 && clicks == 0);
        const auto key = [&](SDL_Keycode code, SDL_KeyboardID keyboard = ~0u) {
            SDL_Event event{};
            event.type = SDL_EVENT_KEY_DOWN;
            event.key.which = keyboard;
            event.key.key = code;
            send(event);
            event.type = SDL_EVENT_KEY_UP;
            send(event);
        };
        key(SDLK_HOME);
        assert(std::stod(ui_get_form_value(engine, input)) == 0);
        key(SDLK_END);
        assert(std::stod(ui_get_form_value(engine, input)) == 4);
        key(SDLK_HOME);
        for (int index = 0; index < 20; ++index)
            key(SDLK_RIGHT);
        assert(std::abs(std::stod(ui_get_form_value(engine, input)) - 1) < 0.000001);
        assert(changes >= 21 && ui_active_element(engine) == input);
        // HTML range sliders accept Up/Down alongside Left/Right, including non-replay events.
        const auto live_key = [&](SDL_Keycode code) { key(code, 0); };
        live_key(SDLK_UP);
        assert(std::abs(std::stod(ui_get_form_value(engine, input)) - 1.05) < 0.000001);
        live_key(SDLK_DOWN);
        assert(std::abs(std::stod(ui_get_form_value(engine, input)) - 1.0) < 0.000001);
        live_key(SDLK_LEFT);
        assert(std::abs(std::stod(ui_get_form_value(engine, input)) - 0.95) < 0.000001);
        live_key(SDLK_RIGHT);
        assert(std::abs(std::stod(ui_get_form_value(engine, input)) - 1.0) < 0.000001);
        // A page is a tenth of the span, with at least one step. Each actual
        // edit dispatches one input and one change; clamped keys dispatch neither.
        int committed = 0;
        ui_on_event(engine, input, "change", [&](const PlatformMouseEvent&) { ++committed; });
        const auto page = [&](SDL_Keycode code, double expected, bool edited = true) {
            changes = committed = 0;
            live_key(code);
            assert(std::abs(std::stod(ui_get_form_value(engine, input)) - expected) < 0.000001);
            assert(changes == int(edited) && committed == int(edited));
        };
        page(SDLK_PAGEUP, 1.4);
        assert(ui_get_form_value(engine, input) == "1.4");
        page(SDLK_PAGEDOWN, 1);
        const auto range = [&](const char* min, const char* max, const char* step,
                               const char* value) {
            ui_set_attribute(engine, input, "min", min);
            ui_set_attribute(engine, input, "max", max);
            ui_set_attribute(engine, input, "step", step);
            pal::update_ui_rml_runtime(runtime, 640, 480);
            ui_set_form_value(engine, input, value);
            pal::update_ui_rml_runtime(runtime, 640, 480);
        };
        // Half steps choose the higher value even when moving down.
        range("0.1", "0.7", "0.04", "0.38");
        page(SDLK_PAGEUP, 0.46);
        page(SDLK_PAGEDOWN, 0.42);
        page(SDLK_END, 0.7);
        page(SDLK_PAGEUP, 0.7, false);
        range("0", "99", "20", "40");
        page(SDLK_PAGEUP, 60);
        page(SDLK_END, 80);
        assert(ui_get_form_value(engine, input) == "80");
        page(SDLK_RIGHT, 80, false);
        range("0", "1", "any", "0.25");
        page(SDLK_PAGEUP, 0.35);
        page(SDLK_LEFT, 0.34);
        // A source focus request still takes precedence during projection.
        ui_focus(engine, button);
        assert(input_blurs == 1 && bubbled_blurs == 0);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(runtime.context->GetFocusElement() ==
               runtime.projected_elements.at(button.value).element);
        assert(ui_active_element(engine) == button && ancestor_focuses == 0);
        off_dom_pointer(engine, DomEventTarget::node(input), "blur", 2);
        ui_focus(engine, input);
        ui_focus(engine, button);
        assert(input_blurs == 1);
        on_dom_pointer(engine, DomEventTarget::node(button), "blur", 4,
                       [&](const PlatformMouseEvent&) { ui_focus(engine, input); });
        assert(!ui_clear_focus(engine));
        assert(ui_active_element(engine) == input);

        // A press on an ancestor already in the field's focus chain has no
        // new RmlUi focus event. The field still loses DOM focus exactly once.
        const auto group = ui_create_element(engine, "div");
        ui_set_attribute(engine, group, "style",
                         "position:absolute;left:20px;top:120px;width:300px;height:60px;"
                         "pointer-events:auto;");
        const auto field = ui_create_element(engine, "input");
        ui_set_attribute(engine, field, "type", "text");
        ui_set_attribute(engine, field, "style", "width:100px;height:24px;");
        ui_append_child(engine, group, field);
        ui_append_to_root(engine, group);
        bool cancel = true;
        int blurs = 0, focusouts = 0;
        ui_on_event(engine, group, "mousedown", [&](const PlatformMouseEvent& event) {
            if (cancel)
                event.prevent_default();
        });
        ui_on_event(engine, field, "blur", [&](const PlatformMouseEvent&) { ++blurs; });
        on_dom_pointer(engine, DomEventTarget::node(group), "focusout", 5,
                       [&](const PlatformMouseEvent& event) {
                           ++focusouts;
                           assert(event.dom->bubbles);
                           assert(!event.dom->related_target);
                       });
        const auto click_group = [&] {
            press.button.x = 280;
            press.button.y = 140;
            press.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
            send(press);
            press.type = SDL_EVENT_MOUSE_BUTTON_UP;
            send(press);
        };
        // Every button's press moves focus, not the primary one alone.
        for (const auto button : {SDL_BUTTON_LEFT, SDL_BUTTON_RIGHT, SDL_BUTTON_MIDDLE}) {
            press.button.button = static_cast<Uint8>(button);
            ui_focus(engine, field, true);
            pal::update_ui_rml_runtime(runtime, 640, 480);
            cancel = true;
            blurs = focusouts = 0;
            click_group();
            assert(ui_active_element(engine) == field && blurs == 0 && focusouts == 0);
            cancel = false;
            click_group();
            assert(ui_active_element(engine).value == invalid_handle);
            assert(blurs == 1 && focusouts == 1);
            assert(!runtime.projected_elements.at(field.value).element->IsPseudoClassSet("focus"));
        }
        press.button.button = SDL_BUTTON_LEFT;
        ui_set_tab_index(engine, group, -1);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        click_group();
        assert(ui_active_element(engine) == group);
        off_dom_pointer(engine, DomEventTarget::node(group), "focusout", 5);

        assert(!engine.ui_focus_visible);
        ui_focus(engine, group, true);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        click_group();
        assert(ui_active_element(engine) == group && engine.ui_focus_visible);

        // A pointer-focused text field shows a ring without putting subsequent
        // programmatic focus into keyboard mode.
        press.button.x = 50;
        press.button.y = 130;
        press.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        send(press);
        press.type = SDL_EVENT_MOUSE_BUTTON_UP;
        send(press);
        assert(ui_active_element(engine) == field && engine.ui_focus_visible);
        assert(
            runtime.projected_elements.at(field.value).element->IsPseudoClassSet("focus-visible"));

        // A programmatically focused button is activatable even outside the Tab order.
        const auto choice = ui_create_element(engine, "button");
        ui_set_tab_index(engine, choice, -1);
        ui_set_text(engine, choice, "Choice");
        int activations = 0;
        on_dom_pointer(engine, DomEventTarget::node(choice), "click", 1,
                       [&](const PlatformMouseEvent&) { ++activations; });
        ui_append_child(engine, group, choice);
        ui_focus(engine, choice);
        assert(!engine.ui_focus_visible);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(runtime.context->GetFocusElement() ==
               runtime.projected_elements.at(choice.value).element);
        key(SDLK_RETURN);
        assert(activations == 1);
        live_key(SDLK_KP_ENTER);
        assert(activations == 2);
        key(SDLK_SPACE);
        assert(activations == 3);
        ui_set_boolean_attribute(engine, choice, "disabled", true);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        key(SDLK_RETURN);
        assert(activations == 3);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
}
