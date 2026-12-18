#define WINDOW_HOST_PROGRAM "../../artifacts/window-keyboard-flags/program.hpp"
#include "window-host-fixture.hpp"

void window_host::presented(int presentation) {
    if (presentation != 4 && presentation != 8)
        return;
    SDL_Event event{};
    event.type = presentation == 4 ? SDL_EVENT_KEY_DOWN : SDL_EVENT_KEY_UP;
    event.key.which = ~0u;
    event.key.scancode = SDL_SCANCODE_TAB;
    event.key.key = SDLK_TAB;
    event.key.down = presentation == 4;
    push(event);
}

int main() {
    assert(generated_main() == 0);
    if (window_host::final_log != "true:true:true:true:kept") {
        std::fprintf(stderr, "Keyboard flags: %s\n", window_host::final_log.c_str());
        return 1;
    }
}
