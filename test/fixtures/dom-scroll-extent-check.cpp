#define main generated_main
#include "../../artifacts/dom-scroll-extent/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include <cassert>

#include "ui-headless-fixture.hpp"

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("scroll extent fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        auto& engine = pal::window_document_engine();
        assert(generated_main() == 0);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        const auto box = ui_get_client_rect(engine, ui_get_element_by_id(engine, "box")).unzoomed(),
                   fit = ui_get_client_rect(engine, ui_get_element_by_id(engine, "fit")).unzoomed();
        // The overflowing box reports its content's extent; the fitting one its own box.
        assert(box.scroll_height == 50 && box.height == 20);
        assert(box.scroll_width == 40 && box.width == 40);
        assert(fit.scroll_height == 30 && fit.height == 30);

        const auto viewport = ui_get_element_by_id(engine, "viewport");
        const auto tile = ui_get_element_by_id(engine, "tile");
        const auto check = [&](double width, double height, double left, double top) {
            pal::update_ui_rml_runtime(runtime, 640, 480);
            const auto rect = ui_get_client_rect(engine, viewport).unzoomed();
            assert(rect.scroll_width == width && rect.scroll_height == height);
            assert(ui_scroll_offset(engine, viewport, true) == left);
            assert(ui_scroll_offset(engine, viewport, false) == top);
        };
        check(184, 426, 64, 350);
        // Keep a cached absolute child, change only its insets, and clamp on shrink.
        ui_set_style_property(engine, viewport, "left", "155px");
        check(184, 426, 64, 350);
        ui_set_style_property(engine, tile, "top", "520px");
        check(184, 546, 64, 350);
        ui_set_style_property(engine, tile, "left", "8px");
        ui_set_style_property(engine, tile, "top", "3px");
        check(120, 76, 0, 0);
        // A percentage width uses the client area after scrollbar negotiation.
        ui_set_style_property(engine, viewport, "overflow", "auto");
        ui_set_style_property(engine, viewport, "scrollbar-width", "thin");
        ui_set_style_property(engine, tile, "width", "100%");
        ui_set_style_property(engine, tile, "top", "400px");
        check(118, 426, 0, 0);
        ui_set_style_property(engine, tile, "top", "3px");
        check(128, 66, 0, 0);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
}
