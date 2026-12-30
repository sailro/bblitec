// The program waits on its folder, which presentations do not wait for.
#define WINDOW_HOST_FRAMES "100000"
#define WINDOW_HOST_PROGRAM "../../artifacts/browser-files/program.hpp"
#include "window-host-fixture.hpp"
#include "pal_file.cpp"
#include "pal_file_system.cpp"
#include "browser-log-check.hpp"

void window_host::presented(int presentation) {
    if (presentation == 1)
        click(10, 10);
}

int main() {
    window_host::environment["BBLITE_FILE_DIALOG_FOLDER_PATH"] = "artifacts/browser-files/saves";
    assert(generated_main() == 0);
    return browser_log::same("artifacts/browser-files/expected.txt", window_host::final_log) ? 0
                                                                                             : 1;
}
