#define WINDOW_HOST_PROGRAM "../../artifacts/window-centered-flex/program.hpp"
#include "window-host-fixture.hpp"

void window_host::presented(int) {}

int main() {
    assert(generated_main() == 0);
    if (window_host::final_log != "22:12:38:38:inline-flex") {
        std::fprintf(stderr, "Centered flex metrics: %s\n", window_host::final_log.c_str());
        return 1;
    }
}
