#define main generated_main
#include "../../artifacts/ui-authored-markup/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include "pal_platform_events.hpp"
#include "ui-headless-fixture.hpp"
#include <cassert>

int main() try {
    using namespace bbl;
    const auto check = [](bool ok, const std::string& message) {
        if (!ok)
            throw std::runtime_error(message);
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL init");
    SDL_Window* window = SDL_CreateWindow("Authored markup fixture", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "window");
    {
        auto& engine = pal::window_document_engine();
        check(generated_main() == 0, "generated_main");
        const auto panel = ui_get_element_by_id(engine, "panel");
        // The markup became retained elements and text nodes, not projected RML.
        const auto& record = ui_element(engine, panel);
        check(record.inner_rml.empty(), "inner_rml empty");
        std::string tags;
        for (const auto& child : record.children)
            tags += ui_element(engine, child).tag + ";";
        const auto find_by_class = [&](std::string_view cls) {
            for (const auto& child : record.children) {
                const auto& rec = ui_element(engine, child);
                if (const auto it = rec.attributes.find("class");
                    it != rec.attributes.end() && it->second == cls)
                    return child;
            }
            throw std::runtime_error("missing child class " + std::string(cls) + " in " + tags);
        };
        const auto title = find_by_class("title");
        check(ui_element(engine, title).text == "Look & feel",
              "title text: " + ui_element(engine, title).text);
        const auto drop = find_by_class("drop");
        check(ui_text_content(engine, drop) == "Drop .cube files",
              "drop text: " + ui_text_content(engine, drop));
        const auto status = find_by_class("status");
        // Default value, selection and checkedness, the list's replaced content, and writes.
        check(ui_element(engine, status).text == "DLW",
              "status text: " + ui_element(engine, status).text);
        const auto strength = ui_get_element_by_id(engine, "strength");
        const auto keep = ui_get_element_by_id(engine, "keep");
        check(ui_active_element(engine) == strength, "initial active element");
        static_cast<void>(ui_get_client_rect(engine, keep));
        static_cast<void>(ui_get_client_rect(engine, panel));
        static_cast<void>(ui_get_client_rect(engine, title));

        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        // Whitespace between blocks renders nothing, as in browsers.
        check(ui_element(engine, title).client_rect.top ==
                  ui_element(engine, panel).client_rect.top,
              "whitespace between blocks renders nothing");
        const auto send = [&](SDL_Event event) {
            const auto batch = pal::prepare_dom_platform_input(engine, event);
            check(batch != nullptr, "prepare_dom_platform_input");
            dispatch_dom_batch(engine, batch);
            check(batch->ready(), "batch ready");
            if (!batch->default_prevented)
                static_cast<void>(pal::handle_ui_rml_event(runtime, event));
            pal::update_ui_rml_runtime(runtime, 640, 480);
        };
        // The focused markup range takes keyboard edits and dispatches its input listener.
        SDL_Event key{};
        key.type = SDL_EVENT_KEY_DOWN;
        key.key.windowID = SDL_GetWindowID(window);
        key.key.scancode = SDL_SCANCODE_END;
        key.key.key = SDLK_END;
        key.key.down = true;
        send(key);
        key.type = SDL_EVENT_KEY_UP;
        key.key.down = false;
        send(key);
        check(std::stod(ui_get_form_value(engine, strength)) == 1,
              "range END value: " + ui_get_form_value(engine, strength));
        check(ui_element(engine, status).text.starts_with("DLWI"),
              "range input listener: " + ui_element(engine, status).text);
        // The markup button's click listener runs and writes its disabled state.
        const auto rect = ui_get_client_rect(engine, keep);
        const float x = static_cast<float>(rect.left + 20), y = static_cast<float>(rect.top + 10);
        SDL_Event motion{};
        motion.type = SDL_EVENT_MOUSE_MOTION;
        motion.motion.windowID = SDL_GetWindowID(window);
        motion.motion.x = x;
        motion.motion.y = y;
        send(motion);
        SDL_Event down{};
        down.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
        down.button.windowID = SDL_GetWindowID(window);
        down.button.button = SDL_BUTTON_LEFT;
        down.button.down = true;
        down.button.x = x;
        down.button.y = y;
        send(down);
        SDL_Event up = down;
        up.type = SDL_EVENT_MOUSE_BUTTON_UP;
        up.button.down = false;
        send(up);
        check(ui_element(engine, status).text.ends_with("K"),
              "button click listener: " + ui_element(engine, status).text);
        check(ui_has_attribute(engine, keep, "disabled"), "button disabled");
        // A markup label activates the control its `for` names.
        const auto note = ui_get_element_by_id(engine, "note");
        const auto label_rect =
            ui_get_client_rect(engine, ui_get_element_by_id(engine, "note-label"));
        SDL_Event press = down;
        press.button.x = static_cast<float>(label_rect.left + 20);
        press.button.y = static_cast<float>(label_rect.top + 10);
        motion.motion.x = press.button.x;
        motion.motion.y = press.button.y;
        send(motion);
        send(press);
        SDL_Event release = press;
        release.type = SDL_EVENT_MOUSE_BUTTON_UP;
        release.button.down = false;
        send(release);
        check(ui_active_element(engine) == note, "label for focuses note");
        // Its maxlength is the control's limit, projected to the RmlUi text area.
        check(ui_get_max_length(engine, note) == 5,
              "maxlength: " + std::to_string(ui_get_max_length(engine, note)));
        // A template's runtime text is an attribute value's text.
        check(ui_get_attribute(engine, note, "placeholder") == "Up to 5 letters",
              "placeholder: " + ui_get_attribute(engine, note, "placeholder"));
        check(runtime.projected_elements.at(note.value)
                      .element->GetAttribute<Rml::String>("maxlength", "") == "5",
              "projected maxlength");
        SDL_Event text{};
        text.type = SDL_EVENT_TEXT_INPUT;
        text.text.windowID = SDL_GetWindowID(window);
        text.text.text = "abcdefg";
        static_cast<void>(pal::handle_ui_rml_event(runtime, text));
        pal::update_ui_rml_runtime(runtime, 640, 480);
        check(ui_get_form_value(engine, note) == "abcde",
              "maxlength keeps " + ui_get_form_value(engine, note));
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "ui-authored-markup: %s\n", error.what());
    return 1;
}
