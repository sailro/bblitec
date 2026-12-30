#pragma once

#include <cstdint>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace bbl {
std::string asset_path(const std::string& source) { return source; }
namespace pal {
std::vector<std::uint8_t> read_binary_file(const std::string& path) {
    throw std::runtime_error("No file " + path);
}
} // namespace pal
} // namespace bbl

namespace browser_log {
/** Compares a program's log with the one it wrote in Chromium, line by line. */
inline bool same(const char* expected_path, const std::string& log) {
    std::ifstream file(expected_path, std::ios::binary);
    std::istringstream expected({std::istreambuf_iterator<char>(file), {}});
    std::istringstream actual(log);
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
    return different == 0;
}
} // namespace browser_log
