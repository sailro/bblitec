// The program waits on timers, which presentations do not wait for.
#define WINDOW_HOST_FRAMES "100000"
#define WINDOW_HOST_PROGRAM "../../artifacts/browser-parity/program.hpp"
#include "window-host-fixture.hpp"
#include <fstream>
#include <iterator>
#include <sstream>

namespace bbl {
std::string asset_path(const std::string& source) { return source; }
namespace pal {
std::vector<std::uint8_t> read_binary_file(const std::string& path) {
    throw std::runtime_error("No file " + path);
}
} // namespace pal
} // namespace bbl

void window_host::presented(int) {}

/** Compares the program's log with the one it wrote in Chromium, line by line. */
int main() {
    assert(generated_main() == 0);
    std::ifstream file("artifacts/browser-parity/expected.txt", std::ios::binary);
    std::istringstream expected({std::istreambuf_iterator<char>(file), {}});
    std::istringstream actual(window_host::final_log);
    int different = 0;
    std::string wanted, logged;
    while (std::getline(expected, wanted)) {
        if (!std::getline(actual, logged))
            logged = "(nothing)";
        if (logged == wanted)
            continue;
        ++different;
        std::fprintf(stderr, "Chromium: %s\nnative:   %s\n", wanted.c_str(), logged.c_str());
    }
    return different == 0 ? 0 : 1;
}
