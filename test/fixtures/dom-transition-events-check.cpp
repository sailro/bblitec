#define main generated_main
#include "../../artifacts/dom-transition-events/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include <cassert>
#include <cstdio>

namespace {
double fixture_milliseconds = 0;
}

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return fixture_milliseconds; }
Engine& window_document_engine() {
    static Engine document;
    return document;
}
} // namespace bbl::pal
// The host drives the page while its realm lives.
void drive_page();
#define FIXTURE_APPLICATION_READY drive_page
#include "realm-application-fixture.hpp"

SDL_Window* fixture_window = nullptr;

void drive_page() {
    using namespace bbl;
    auto& engine = pal::window_document_engine();
    const auto log = ui_get_element_by_id(engine, "log");
    const auto root = ui_get_element_by_id(engine, "root");
    const auto child = ui_get_element_by_id(engine, "child");
    pal::UiRmlRuntime runtime(engine, fixture_window, 640, 480);
    const auto update = [&](double milliseconds) {
        fixture_milliseconds = milliseconds;
        pal::update_ui_rml_runtime(runtime, 640, 480);
    };
    const auto fade = [&](bool hidden) {
        ui_toggle_class(engine, root, "is-hidden", hidden);
        ui_toggle_class(engine, child, "is-hidden", hidden);
    };
    const auto expect = [&](std::string_view order) {
        if (const std::string& text = ui_element(engine, log).text; text != order)
            throw std::runtime_error("Listeners ran as " + text);
    };
    update(0);
    fade(true);
    update(0);
    // The child's shorter transition ends first: the Document capture
    // listener, then the root's listener as it bubbles.
    update(100);
    update(110);
    expect("Dc");
    // The root's own end removes its listener.
    update(300);
    update(310);
    // Its listener read the computed styles of the update that ended it.
    expect("DcT[block,0,visible,auto;0]");
    fade(false);
    update(400);
    update(800);
    update(810);
    expect("DcT[block,0,visible,auto;0]D");
    // Each swatch's end bubbles to the origin, whose listener writes through the swatch and
    // tells the origin's own end apart by identity.
    const auto origin = ui_get_element_by_id(engine, "origin");
    ui_toggle_class(engine, origin, "open", true);
    for (double time = 810; time <= 1210; time += 50)
        update(time);
    for (const char* id : {"a", "b"}) {
        const auto swatch = ui_get_element_by_id(engine, id);
        assert(ui_get_style_property(engine, swatch, "transition-delay") == "0ms");
        assert(ui_has_class(engine, swatch, "settled"));
        assert(ui_get_attribute(engine, swatch, "data-settled") == "opacity");
    }
    assert(!ui_has_class(engine, origin, "settled"));
}

int main() try {
    assert(SDL_Init(SDL_INIT_VIDEO));
    fixture_window = SDL_CreateWindow("DOM transition fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(fixture_window);
    assert(generated_main() == 0);
    SDL_DestroyWindow(fixture_window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
