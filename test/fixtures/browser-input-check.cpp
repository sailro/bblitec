// The program waits on its host's gestures, which presentations pace.
#define WINDOW_HOST_FRAMES "100000"
#define WINDOW_HOST_PROGRAM "../../artifacts/browser-input/program.hpp"
#include "window-host-fixture.hpp"
#include "browser-log-check.hpp"

#include <string>
#include <vector>

/** The input tape's entries of a gesture file, whose lines are `playGestures`'s. */
static std::vector<std::string> gesture_entries(const char* path) {
    std::ifstream file(path);
    std::vector<std::string> entries;
    const auto point = [&file] {
        std::string x, y;
        file >> x >> y;
        return "@" + x + ":" + y;
    };
    for (std::string gesture, code; file >> gesture;) {
        if (gesture == "click") {
            entries.push_back("UiClick" + point());
        } else if (gesture == "drag") {
            entries.push_back("+UiMouseLeft" + point());
            const auto end = point();
            entries.push_back("UiMove" + end);
            entries.push_back("-UiMouseLeft" + end);
        } else {
            file >> code;
            entries.push_back((gesture == "down" ? "+" : gesture == "up" ? "-" : "") + code);
        }
    }
    return entries;
}

/** One entry per few presentations: the realm publishes what the last one changed. */
void window_host::presented(int presentation) {
    static const auto entries = gesture_entries("test/fixtures/browser-input/gestures.txt");
    static bbl::pal::PlatformInputReplay tape;
    static bbl::Engine player;
    const auto next = static_cast<std::size_t>(presentation / 6);
    if (presentation % 6 != 0 || next > entries.size())
        return;
    tape.append(entries[next - 1]);
    tape.dispatch(presentation, SDL_GetWindows(nullptr)[0], player);
}

int main() {
    assert(generated_main() == 0);
    return browser_log::same("artifacts/browser-input/expected.txt", window_host::final_log) ? 0
                                                                                             : 1;
}
