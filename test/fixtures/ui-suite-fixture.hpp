// Many retained-UI fixtures in one executable, which runs the one its first
// argument names (`runRmlUiFixtures`, test/native-fixture.ts): each has the
// process, the document and the clock to itself. A `ui-<name>-check.cpp` includes this header
// and defines its check with `UI_FIXTURE(ui_<name>)`; a failed assert or an
// uncaught error fails it. The runner puts the program of a fixture that has one
// ahead of it, as `ui_<name>_program::main`.
#pragma once
#include "pal_ui_rml.cpp"
#include "webgpu-subset/fixture-files.hpp"
#include <cassert>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <functional>

namespace ui_suite {
/** `performance.now()`, which a fixture moves. */
inline double time = 0;
/** The folder of the running fixture's own files. */
inline std::filesystem::path assets;

struct Fixture {
    std::string_view name;
    void (*run)();
};
inline std::vector<Fixture>& fixtures() {
    static std::vector<Fixture> all;
    return all;
}
struct Registration {
    Registration(std::string_view name, void (*run)()) { fixtures().push_back({name, run}); }
};

/** The hidden window a fixture's runtime renders for, with SDL's video while it lives. */
class HiddenWindow {
public:
    HiddenWindow(int width, int height) {
        if (!SDL_Init(SDL_INIT_VIDEO))
            throw std::runtime_error(std::string("SDL initialization: ") + SDL_GetError());
        window_ = SDL_CreateWindow("UI fixture", width, height, SDL_WINDOW_HIDDEN);
        if (!window_)
            throw std::runtime_error(std::string("Window creation: ") + SDL_GetError());
    }
    ~HiddenWindow() {
        SDL_DestroyWindow(window_);
        SDL_Quit();
    }
    HiddenWindow(const HiddenWindow&) = delete;
    HiddenWindow& operator=(const HiddenWindow&) = delete;
    operator SDL_Window*() const { return window_; }

private:
    SDL_Window* window_ = nullptr;
};

/** What `run_program` runs on the realm the program leaves. */
inline std::function<void()> closed;
inline void run_closed() {
    if (closed)
        closed();
}
/** Runs a program, then `body` before its realm ends: its listeners still have their bindings. */
inline void run_program(int (*program)(), std::function<void()> body) {
    closed = std::move(body);
    if (program() != 0)
        throw std::runtime_error("The program failed.");
}

inline void check(bool condition, const char* message) {
    if (!condition)
        throw std::runtime_error(message);
}

/** Runs `body` on the event loop its posted events need, which it closes behind it. */
template <typename Body> void on_event_loop(Body&& body) {
    bbl::pal::EventLoop loop;
    std::exception_ptr failure;
    loop.on_error([&](std::exception_ptr error) {
        failure = error;
        loop.close();
    });
    loop.run([&] {
        body();
        loop.queue_microtask([&] { loop.close(); });
    });
    if (failure)
        std::rethrow_exception(failure);
}

inline void expect_near(float actual, float expected, const char* message) {
    if (std::abs(actual - expected) > .1f) {
        std::fprintf(stderr, "%s: %.3f, expected %.3f\n", message, actual, expected);
        throw std::runtime_error(message);
    }
}
} // namespace ui_suite

namespace bbl {
std::string asset_path(const std::string& path) { return (ui_suite::assets / path).string(); }
} // namespace bbl
namespace bbl::pal {
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return ui_suite::time; }
Engine& window_document_engine() {
    static Engine document;
    return document;
}
void update_window_document(bool) {}
UiClientRect window_viewport_size() { return {0, 0, 640, 480, 640, 480}; }
} // namespace bbl::pal

#define FIXTURE_APPLICATION_TIMEOUT_MS 5000
#define FIXTURE_APPLICATION_CLOSED ui_suite::run_closed
#include "realm-application-fixture.hpp"

#define UI_FIXTURE(name)                                                                           \
    static void name();                                                                            \
    static const ui_suite::Registration name##_registration{#name, name};                          \
    static void name()

int main(int argc, char** argv) try {
    if (argc != 3)
        throw std::runtime_error("Give a fixture's name and its folder.");
    for (const auto& fixture : ui_suite::fixtures())
        if (fixture.name == argv[1]) {
            ui_suite::assets = argv[2];
            fixture.run();
            return 0;
        }
    throw std::runtime_error(std::string("No fixture is named ") + argv[1]);
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
