/** The compressed texture loads. */

#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/compressed_texture_api.hpp>
#include <bblite/upstream/compressed_texture.hpp>

#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl::upstream {

const CompressedFormatInfo* compressed_format_for_gl(
    std::uint32_t gl_internal_format) {
    for (const CompressedFormatInfo& row : compressed_formats) {
        if (row.gl_internal_format == gl_internal_format) return &row;
    }
    return nullptr;
}

} // namespace bbl::upstream

namespace bbl {

FileTexture load_compressed_texture(
    Engine& engine,
    const std::string& path,
    bool invert_y) {
    return compressed_texture(engine, pal::read_binary_file(path), invert_y);
}

FileTexture load_compressed_texture_variants(
    Engine& engine,
    const std::vector<std::string>& paths,
    bool invert_y) {
    if (paths.empty()) throw std::runtime_error("Compressed texture variants are empty.");
    FileTexture texture = load_compressed_texture(engine, paths.front(), invert_y);
    auto alternatives = std::make_shared<std::vector<CompressedTexture>>();
    alternatives->reserve(paths.size() - 1);
    for (std::size_t index = 1; index < paths.size(); ++index) {
        auto candidate = upstream::read_compressed_texture(pal::read_binary_file(paths[index]));
        if (candidate.width != texture.width || candidate.height != texture.height ||
            (candidate.mips.size() > 1) != (texture.data.compressed.mips.size() > 1)) {
            throw std::runtime_error("Compressed texture variants require matching dimensions and sampler rules.");
        }
        alternatives->push_back(std::move(candidate));
    }
    texture.data.compressed_alternatives = std::move(alternatives);
    return texture;
}

} // namespace bbl
