// A Window display plays BBLITE_INPUT_REPLAY: every input entry reaches the realm's document
// listeners as a device's events do, one entry per presentation; so does a tape read from the standard input.
#include <SDL3/SDL.h>
#include <atomic>
#include <cassert>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <deque>
#include <iterator>
#include <mutex>
#include <sstream>

namespace {
std::atomic<int> presentations = 0;
bool live_tape = false;
bool frame_budget = true;
/** A standard input whose reader has taken every line once it meets the end. */
struct LiveInput final : std::stringbuf {
    using std::stringbuf::stringbuf;
    std::atomic<bool> read = false;
    int_type underflow() override {
        const auto next = std::stringbuf::underflow();
        if (traits_type::eq_int_type(next, traits_type::eof()))
            read = true;
        return next;
    }
};
LiveInput* live_input = nullptr;
SDL_Window* hidden_window(const char* title, int width, int height, SDL_WindowFlags flags) {
    return SDL_CreateWindow(title, width, height, flags | SDL_WINDOW_HIDDEN);
}
// The presentation that played each key and button transition of the tape, until its listener
// takes it: the display goes on presenting while a busy realm has yet to run the listener.
std::mutex played_mutex;
std::deque<int> played;
bool play_event(SDL_Event* event) {
    if (event->type == SDL_EVENT_KEY_DOWN || event->type == SDL_EVENT_KEY_UP ||
        event->type == SDL_EVENT_MOUSE_BUTTON_DOWN || event->type == SDL_EVENT_MOUSE_BUTTON_UP) {
        const std::lock_guard lock(played_mutex);
        played.push_back(presentations.load());
    }
    return SDL_PushEvent(event);
}
} // namespace

#define SDL_CreateWindow hidden_window
#define SDL_PushEvent play_event
#include "pal_ui_rml.cpp"
#include "window-frame-clock-fixture.hpp"
#define WindowFrameClock FixtureWindowFrameClock
#include "pal_window_realm.cpp"
#undef WindowFrameClock
#include "pal_media_query.cpp"
#include "window-frame-unit-fixture.hpp"

namespace bbl {
void set_canvas_dataset(Engine&, std::string, std::string) {
    throw std::runtime_error("Unexpected fixture dataset replay");
}
} // namespace bbl
namespace bbl::pal {
std::string asset_path(std::string_view) { throw std::runtime_error("Unexpected fixture asset"); }
std::string environment_variable(const char* name) {
    const std::string_view key(name);
    if (key == "BBLITE_TEST_PASS")
        return "1";
    if (key == "BBLITE_MAX_FRAMES" && frame_budget)
        return "200";
    if (key == "BBLITE_INPUT_REPLAY" && live_tape)
        return "stdin";
    if (key == "BBLITE_INPUT_REPLAY")
        return "-,-,KeyA,+Space,-,-Space,Ctrl+KeyZ,UiKey@B,MouseLeft,+MouseRight,MouseMoveRight,"
               "-MouseRight,+ControlLeft,MouseLeft,KeyC,-ControlLeft,MouseLeft,Enter";
    return {};
}
double performance_milliseconds() { return 0; }
double monotonic_milliseconds() {
    return std::chrono::duration<double, std::milli>(EventLoop::Clock::now().time_since_epoch())
        .count();
}
const char* bblite_build_stamp() { return "fixture-build-stamp"; }
void report_build_stamp() {}

struct CountingPresenter final : WindowPresenter {
    OffscreenDevice graphics;
    OffscreenDevice& device() override { return graphics; }
    // The fixture's presentations take microseconds: they start once the tape is all there.
    bool can_present() override { return !live_input || live_input->read; }
    bool present(std::span<const WindowCanvasFrame>, const UiRenderFrame&,
                 const std::string&) override {
        ++presentations;
        return true;
    }
};
std::shared_ptr<WindowPresenter> create_window_sdl_gpu_presenter(SDL_Window*) {
    return std::make_shared<CountingPresenter>();
}
} // namespace bbl::pal

namespace {
std::vector<std::string> received;
std::optional<int> first_presentation;
int closed_at = 0;
// The tape entry an event is of, counted in presentations from the first key's.
std::string entry() {
    const std::lock_guard lock(played_mutex);
    assert(!played.empty());
    const int at = played.front();
    played.pop_front();
    if (!first_presentation)
        first_presentation = at;
    return std::to_string(2 + at - *first_presentation) + ' ';
}
void expect_received(const std::vector<std::string>& expected) {
    if (received != expected)
        for (const auto& line : received)
            std::cerr << "received " << line << '\n';
    assert(received == expected);
}
} // namespace

int main() {
    using namespace bbl;
    using namespace bbl::pal;
    const auto initialize = [](WorkerRealm& realm) {
        auto& document = window_document_engine();
        const auto window = DomEventTarget::window();
        for (const char* type : {"keydown", "keyup"})
            on_dom_keyboard(document, window, type, 1,
                            [type, &realm](const PlatformKeyboardEvent& event) {
                                assert(!event.repeat);
                                received.push_back(entry() + type + ' ' + event.code + " '" +
                                                   event.key + (event.ctrl_key ? "' ctrl" : "'"));
                                if (event.code == "Enter" && std::string_view(type) == "keyup") {
                                    closed_at = presentations;
                                    realm.close();
                                }
                            });
        // The display presents on while a document closes.
        on_dom_pointer(document, window, "pagehide", 4, [](const PlatformMouseEvent&) {
            while (presentations == closed_at)
                std::this_thread::yield();
        });
        for (const char* type : {"pointerdown", "pointerup"})
            on_dom_pointer(document, window, type, 2, [type](const PlatformMouseEvent& event) {
                const auto viewport = window_viewport_size();
                assert(std::abs(event.client_x - viewport.width / 2) <= 1 &&
                       std::abs(event.client_y - viewport.height / 2) <= 1);
                received.push_back(entry() + type + ' ' +
                                   std::to_string(static_cast<int>(event.button)) + ' ' +
                                   std::to_string(static_cast<int>(event.buttons)) +
                                   (event.ctrl_key ? " ctrl" : ""));
            });
        // The display does not wait for a move's listeners, so a move carries no entry.
        on_dom_pointer(document, window, "pointermove", 3, [](const PlatformMouseEvent& event) {
            received.push_back("pointermove " + std::to_string(static_cast<int>(event.movement_x)) +
                               ' ' + std::to_string(static_cast<int>(event.buttons)));
        });
    };
    EngineOptions options;
    options.width = 320;
    options.height = 200;
    const auto run_document = [&] {
        received.clear();
        first_presentation.reset();
        played.clear();
        assert(run_window_application(initialize, options) == 0);
    };
    for (const bool display_clock : {false, true}) {
        FixtureWindowFrameClock::enabled = display_clock;
        run_document();
        expect_received({
            "2 keydown KeyA 'a'",
            "2 keyup KeyA 'a'",
            "3 keydown Space ' '",
            "5 keyup Space ' '",
            "6 keydown KeyZ 'z' ctrl",
            "6 keyup KeyZ 'z' ctrl",
            "7 keydown KeyB 'b'",
            "7 keyup KeyB 'b'",
            "8 pointerdown 0 1",
            "8 pointerup 0 0",
            "9 pointerdown 2 2",
            "pointermove 100 2",
            "11 pointerup 2 0",
            "12 keydown ControlLeft 'Control' ctrl",
            "13 pointerdown 0 1 ctrl",
            "13 pointerup 0 0 ctrl",
            "14 keydown KeyC 'c' ctrl",
            "14 keyup KeyC 'c' ctrl",
            "15 keyup ControlLeft 'Control'",
            "16 pointerdown 0 1",
            "16 pointerup 0 0",
            "17 keydown Enter 'Enter'",
            "17 keyup Enter 'Enter'",
        });
    }
    live_tape = true;
    constexpr std::string_view lines = "KeyA,KeyC\r\nPage@seen,Enter,KeyA\nKeyB\nEnter\n";
    LiveInput input(std::string(lines) + std::string(lines));
    live_input = &input;
    std::cin.rdbuf(&input);
    constexpr auto described = "artifacts/window-input-replay/page.txt";
    assert(std::freopen(described, "w", stdout));
    // A run without a frame budget presents only what changed or what the tape still holds.
    for (const bool budget : {true, false}) {
        frame_budget = budget;
        run_document();
        expect_received({
            "2 keydown KeyA 'a'",
            "2 keyup KeyA 'a'",
            "3 keydown KeyC 'c'",
            "3 keyup KeyC 'c'",
            "5 keydown Enter 'Enter'",
            "5 keyup Enter 'Enter'",
        });
        // The document that comes next goes on with the lines the closed one left; the line it was at ends with it.
        run_document();
        expect_received({
            "2 keydown KeyB 'b'",
            "2 keyup KeyB 'b'",
            "3 keydown Enter 'Enter'",
            "3 keyup Enter 'Enter'",
        });
    }
    std::ifstream file(described);
    const std::string page{std::istreambuf_iterator<char>(file), {}};
    assert(page.find("[page] seen [{\"depth\":0,\"tag\":\"body\",\"rect\":[") != std::string::npos);
}
