#include <bblite/pal_packaged_fetch.hpp>
#include <fstream>
#include <iterator>

namespace bbl {
std::string asset_path(const std::string& path) { return path; }
} // namespace bbl

namespace bbl::pal {
std::vector<std::uint8_t> read_binary_file(const std::string& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream)
        throw std::runtime_error("Cannot read packaged file.");
    return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}
OwnedBinaryBytes read_binary_file_owned(const std::string& path) {
    auto bytes = std::make_shared<std::vector<std::uint8_t>>(read_binary_file(path));
    auto* data = bytes->data();
    const auto size = bytes->size();
    return OwnedBinaryBytes{std::move(bytes), data, size};
}
} // namespace bbl::pal
