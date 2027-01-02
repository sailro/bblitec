// The program waits on timers, which presentations do not wait for.
#define WINDOW_HOST_FRAMES "100000"
#define WINDOW_HOST_PROGRAM "../../artifacts/browser-parity/program.hpp"
#include "window-host-fixture.hpp"
#include "browser-log-check.hpp"

void window_host::presented(int) {}

int main() {
    assert(generated_main() == 0);
    return browser_log::same("artifacts/browser-parity/expected.txt", window_host::final_log) ? 0
                                                                                              : 1;
}
