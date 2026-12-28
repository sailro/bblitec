#include <SDL3/SDL.h>
/** A Windows display at 200 %: window points stay physical pixels, two to a CSS pixel. */
static float doubled_display_scale(SDL_Window*) { return 2.f; }
#define SDL_GetWindowDisplayScale doubled_display_scale
#define WINDOW_HOST_PROGRAM "window-programs/display-scale.hpp"
#include "window-host-fixture.hpp"

namespace {
void click(float x, float y) {
    window_host::move(x, y);
    window_host::button(true, x, y);
    window_host::button(false, x, y);
}
void wheel(float x, float y) {
    SDL_Event event{};
    event.type = SDL_EVENT_MOUSE_WHEEL;
    event.wheel.which = bbl::pal::replay_ui_mouse_id;
    event.wheel.y = -1;
    event.wheel.mouse_x = x;
    event.wheel.mouse_y = y;
    window_host::push(event);
}
} // namespace

/** Window points: twice the CSS boxes of the program. */
void window_host::presented(int presentation) {
    if (presentation == 6) {
        click(630, 70);
        click(980, 160);
        move(700, 260);
        button(true, 840, 300);
        move(860, 320, SDL_BUTTON_LMASK);
        button(false, 860, 320);
        wheel(1000, 400);
    } else if (presentation == 12)
        click(100, 630);
}

namespace {
/** An interactive page's window opens at its size in CSS pixels. */
void window_opens_scaled() {
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Display scale", 200, 150, SDL_WINDOW_HIDDEN);
    assert(window);
    bbl::EngineOptions options;
    options.width = 200;
    options.height = 150;
    bbl::pal::scale_page_window(window, options);
    int width = 0, height = 0;
    assert(SDL_SyncWindow(window) && SDL_GetWindowSize(window, &width, &height));
    assert(width == 400 && height == 300);
    SDL_DestroyWindow(window);
    SDL_Quit();
}
} // namespace

int main() {
    window_opens_scaled();
    assert(generated_main() == 0);
    const std::string expected = "checked;range 2;move 30,30;down 100,50;move 110,60;up 110,60;"
                                 "wheel 180,100;clicked;";
    if (window_host::final_log != expected) {
        std::fprintf(stderr, "display scale trace: %s\n", window_host::final_log.c_str());
        return 1;
    }
}
