#define WINDOW_HOST_PROGRAM "window-programs/canvas-input.hpp"
#include "window-host-fixture.hpp"

namespace {
void click(float x, float y) {
    window_host::move(x, y);
    window_host::button(true, x, y);
    window_host::button(false, x, y);
}
void key(bool down, SDL_Scancode scancode) {
    SDL_Event event{};
    event.type = down ? SDL_EVENT_KEY_DOWN : SDL_EVENT_KEY_UP;
    event.key.which = ~0u;
    event.key.scancode = scancode;
    event.key.key = SDL_GetKeyFromScancode(scancode, SDL_KMOD_NONE, false);
    event.key.down = down;
    window_host::push(event);
}
void tap(SDL_Scancode scancode) {
    key(true, scancode);
    key(false, scancode);
}
} // namespace

// The page starts no engine: its canvases only take input.
bbl::pal::SceneRun bbl::pal::run_gpu_engine(Engine&) {
    throw std::logic_error("Unexpected scene.");
}

void window_host::presented(int presentation) {
    if (presentation == 6) {
        click(20, 20);
        click(75, 75);
        // The document cancels the press and the release of W, and the press of S.
        tap(SDL_SCANCODE_W);
        tap(SDL_SCANCODE_S);
        tap(SDL_SCANCODE_D);
        click(250, 50);
        // F moves focus to the field: a canceled key is then the field's alone.
        tap(SDL_SCANCODE_F);
    } else if (field_focused.exchange(false)) {
        tap(SDL_SCANCODE_W);
        click(20, 20);
        tap(SDL_SCANCODE_Q);
    }
}

int main() {
    assert(generated_main() == 0);
    const std::string expected = "lower mouse;upper mouse;upper +KeyW;upper -KeyW;upper +KeyS;"
                                 "upper -KeyS;upper +KeyD;upper -KeyD;raised mouse;raised +KeyF;"
                                 "raised -KeyF;lower mouse;close;";
    if (window_host::final_log != expected) {
        std::fprintf(stderr, "canvas input trace: %s\n", window_host::final_log.c_str());
        return 1;
    }
}
