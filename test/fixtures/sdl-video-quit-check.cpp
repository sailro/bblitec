#include <SDL3/SDL.h>
#include <cstdio>
#include <cstdlib>

static void check(bool condition, const char* failure) {
    if (condition)
        return;
    std::fprintf(stderr, "%s\n", failure);
    std::exit(1);
}

// The first detection of the keyboards and mice runs on a thread of SDL's
// own: a program that quits meanwhile leaves no device behind.
int main() {
    for (int run = 0; run < 8; ++run) {
        check(SDL_Init(SDL_INIT_VIDEO), "SDL_Init");
        SDL_Quit();
        check(!SDL_HasKeyboard(), "SDL listed a keyboard after it quit");
        check(!SDL_HasMouse(), "SDL listed a mouse after it quit");
    }
    std::puts("8 runs quit during the first device detection");
}
