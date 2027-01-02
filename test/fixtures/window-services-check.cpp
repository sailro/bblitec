#include "pal_ui_rml.cpp"
#include "pal_platform_events.hpp"
#include "window-frame-clock-fixture.hpp"
#include <cassert>
#include <string>
#include <utility>
#include <vector>

// The real Window host runs the generated program in a hidden window. The
// platform's message boxes and fullscreen requests are recorded: each message
// box answers by its text and drives the display (a key press, a replayed
// click, a refused fullscreen request, the system leaving fullscreen). The host shows them itself, before the
// program and as its button asks.
namespace {
struct ShownBox {
    std::string title;
    std::string message;
    int buttons = 0;
    SDL_MessageBoxFlags flags = 0;
    bool return_default_ok = false;
    bool escape_default_cancel = false;
};
// Display-thread state.
std::vector<ShownBox> shown;
std::vector<bool> fullscreen_requests;
bool fail_next_fullscreen = false;
bool environment_phase = false;
int environment_reads = 0;
bool done = false;

void push_replayed_click(float x, float y) {
    SDL_Event event{};
    event.type = SDL_EVENT_MOUSE_MOTION;
    event.motion.which = bbl::pal::replay_ui_mouse_id;
    event.motion.x = x;
    event.motion.y = y;
    assert(SDL_PushEvent(&event));
    event = {};
    event.type = SDL_EVENT_MOUSE_BUTTON_DOWN;
    event.button.which = bbl::pal::replay_ui_mouse_id;
    event.button.button = SDL_BUTTON_LEFT;
    event.button.down = true;
    event.button.x = x;
    event.button.y = y;
    assert(SDL_PushEvent(&event));
    event.type = SDL_EVENT_MOUSE_BUTTON_UP;
    event.button.down = false;
    assert(SDL_PushEvent(&event));
}

void push_key(SDL_Keycode key, SDL_Scancode code) {
    SDL_Event event{};
    event.type = SDL_EVENT_KEY_DOWN;
    event.key.which = ~0u;
    event.key.key = key;
    event.key.scancode = code;
    event.key.down = true;
    assert(SDL_PushEvent(&event));
    event.type = SDL_EVENT_KEY_UP;
    event.key.down = false;
    assert(SDL_PushEvent(&event));
}
} // namespace

static bool fixture_show_message_box(const SDL_MessageBoxData* data, int* button) {
    ShownBox box{data->title ? data->title : "<null>", data->message, data->numbuttons,
                 data->flags};
    for (int index = 0; index < data->numbuttons; ++index) {
        const auto& entry = data->buttons[index];
        if (entry.buttonID == 1 && (entry.flags & SDL_MESSAGEBOX_BUTTON_RETURNKEY_DEFAULT))
            box.return_default_ok = true;
        if ((entry.buttonID == 0 || data->numbuttons == 1) &&
            (entry.flags & SDL_MESSAGEBOX_BUTTON_ESCAPEKEY_DEFAULT))
            box.escape_default_cancel = true;
    }
    shown.push_back(box);
    const std::string message = data->message;
    if (message == "switch: environment")
        environment_phase = true;
    else if (message == "escape")
        for (int press = 0; press < 3; ++press)
            push_key(SDLK_ESCAPE, SDL_SCANCODE_ESCAPE);
    else if (message == "f11" || message == "f11 prevented")
        push_key(SDLK_F11, SDL_SCANCODE_F11);
    else if (message == "system-leave") {
        // SDL reports no change of a hidden window.
        assert(SDL_SetWindowFullscreen(data->window, false));
        SDL_Event event{};
        event.type = SDL_EVENT_WINDOW_LEAVE_FULLSCREEN;
        event.window.windowID = SDL_GetWindowID(data->window);
        assert(SDL_PushEvent(&event));
    } else if (message == "click")
        push_replayed_click(60, 35);
    else if (message == "fail-next")
        fail_next_fullscreen = true;
    else if (message == "done")
        done = true;
    // A closed box (the empty message) answers -1, as SDL does.
    *button = message.rfind("no:", 0) == 0 ? 0 : message.empty() ? -1 : 1;
    return true;
}

static bool fixture_set_window_fullscreen(SDL_Window* window, bool fullscreen) {
    fullscreen_requests.push_back(fullscreen);
    if (std::exchange(fail_next_fullscreen, false))
        return SDL_SetError("Fixture display refuses fullscreen");
    return SDL_SetWindowFullscreen(window, fullscreen);
}

static SDL_Window* hidden_window(const char* title, int width, int height, SDL_WindowFlags flags) {
    return SDL_CreateWindow(title, width, height, flags | SDL_WINDOW_HIDDEN);
}
// A display of its own size, which no default names.
static bool fixture_display_bounds(SDL_DisplayID, SDL_Rect* bounds) {
    *bounds = {0, 0, 1600, 900};
    return true;
}
static bool fixture_display_usable_bounds(SDL_DisplayID, SDL_Rect* bounds) {
    *bounds = {20, 0, 1580, 860};
    return true;
}
#define SDL_GetDisplayBounds fixture_display_bounds
#define SDL_GetDisplayUsableBounds fixture_display_usable_bounds
#define SDL_CreateWindow hidden_window
#define SDL_ShowMessageBox fixture_show_message_box
#define SDL_SetWindowFullscreen fixture_set_window_fullscreen
#define WindowFrameClock FixtureWindowFrameClock
#include "pal_window_realm.cpp"
#undef WindowFrameClock
#undef SDL_SetWindowFullscreen
#undef SDL_ShowMessageBox
#undef SDL_CreateWindow
#undef SDL_GetDisplayUsableBounds
#undef SDL_GetDisplayBounds
#include "pal_media_query.cpp"
#include "window-frame-unit-fixture.hpp"

namespace bbl::pal {
int fixture_run_window_application(WorkerEntry initialize, EngineOptions options);
}
#define run_window_application fixture_run_window_application
#define main generated_main
#include "../../artifacts/window-services/program.hpp"
#undef main
#undef run_window_application

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) {
    throw std::runtime_error("Unexpected fixture dataset replay");
}
} // namespace bbl

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char* name) {
    const std::string_view key(name);
    if (key == "BBLITE_TEST_PASS")
        return "1";
    // Bounds a run whose program failed before closing its realm.
    if (key == "BBLITE_MAX_FRAMES")
        return "5000";
    // Two message boxes answer through the noninteractive switch.
    if (key == "BBLITE_MESSAGE_BOX_RESPONSE" && environment_phase) {
        if (++environment_reads == 2)
            environment_phase = false;
        return environment_reads == 1 ? "accept" : "dismiss";
    }
    return {};
}
double performance_milliseconds() { return 0; }
double monotonic_milliseconds() {
    return std::chrono::duration<double, std::milli>(EventLoop::Clock::now().time_since_epoch())
        .count();
}
const char* bblite_build_stamp() { return "fixture-build-stamp"; }
void report_build_stamp() {}

struct ServicesPresenter final : WindowPresenter {
    OffscreenDevice graphics;
    OffscreenDevice& device() override { return graphics; }
    bool can_present() override { return true; }
    bool present(std::span<const WindowCanvasFrame>, const UiRenderFrame&,
                 const std::string&) override {
        return true;
    }
};
std::shared_ptr<WindowPresenter> create_window_sdl_gpu_presenter(SDL_Window*) {
    return std::make_shared<ServicesPresenter>();
}

WorkerEntry program = nullptr;
int fixture_run_window_application(WorkerEntry initialize, EngineOptions options) {
    program = initialize;
    return run_window_application(
        [](WorkerRealm& realm) {
            assert(!window_message_box(false, "plain"));
            assert(window_message_box(true, "yes: proceed?"));
            assert(!window_message_box(true, "no: stop?"));
            assert(!window_message_box(true, ""));
            assert(window_message_box(true, "switch: environment"));
            assert(window_message_box(true, "environment accept"));
            assert(!window_message_box(true, "environment dismiss"));
            program(realm);
            auto& engine = window_document_engine();
            const auto button = ui_get_element_by_id(engine, "button");
            on_dom_pointer(
                engine, DomEventTarget::node(button), "pointermove", 0x7ace,
                [&engine, button](const PlatformMouseEvent& event) {
                    if (event.dom->trusted)
                        return;
                    const bool answer =
                        window_message_box(true, ui_get_attribute(engine, button, "data-message"));
                    ui_set_attribute(engine, button, "data-answer", answer ? "true" : "false");
                });
        },
        std::move(options));
}
} // namespace bbl::pal

int main() try {
    assert(generated_main() == 0);
    if (!done) {
        for (const auto& box : shown)
            std::fprintf(stderr, "shown: '%s'\n", box.message.c_str());
        return 1;
    }
    const std::vector<std::pair<std::string, int>> expected{
        {"plain", 1},
        {"yes: proceed?", 2},
        {"no: stop?", 2},
        {"", 2},
        {"switch: environment", 2},
        {"click", 2},
        {"Delete rule 1 (move)?", 2},
        {"escape", 2},
        {"f11", 2},
        {"f11", 2},
        {"f11 prevented", 2},
        {"system-leave", 2},
        {"fail-next", 2},
        {"done", 2},
    };
    assert(shown.size() == expected.size());
    for (std::size_t index = 0; index < expected.size(); ++index) {
        const auto& box = shown[index];
        assert(box.message == expected[index].first);
        assert(box.buttons == expected[index].second);
        assert(box.title == "Window services fixture");
        assert(box.flags & SDL_MESSAGEBOX_INFORMATION);
        assert(box.flags & SDL_MESSAGEBOX_BUTTONS_LEFT_TO_RIGHT);
        assert(box.return_default_ok && box.escape_default_cancel);
    }
    // Enter; a repeated request and Escape keep the window; exit; F11 enters and
    // leaves, a canceled one does neither; enter, which the system leaves; enter and
    // exit unobserved; a refused enter.
    assert((fullscreen_requests ==
            std::vector<bool>{true, false, true, false, true, true, false, true}));
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
