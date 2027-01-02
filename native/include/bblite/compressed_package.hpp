#pragma once
// The compressed-texture package the generator writes
// (src/compressed-texture-package.ts): a magic, a header, a mip table, then
// each mip's blocks.

#include <bblite/little_endian.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <charconv>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <utility>

namespace bbl {

/** Where the package keeps each field, in bytes; the mip fields are offsets into a table entry. */
struct CompressedPackageLayout {
    std::size_t header_bytes;
    std::size_t gl_format;
    std::size_t width;
    std::size_t height;
    std::size_t mip_count;
    std::size_t mip_bytes;
    std::size_t mip_offset;
    std::size_t mip_length;
    std::size_t mip_width;
    std::size_t mip_height;
};

/**
 * The texture of a package, its mips viewing `bytes`, which `owner` keeps:
 * `format_for_gl` gives the row a GL internal format names, or null, and
 * `copy_layout` fills a mip's upload layout from it.
 */
template <class FormatForGl, class CopyLayout>
CompressedTexture
read_compressed_package(std::shared_ptr<const void> owner, std::span<const std::uint8_t> bytes,
                        std::span<const std::uint8_t> magic, const CompressedPackageLayout& layout,
                        FormatForGl&& format_for_gl, CopyLayout&& copy_layout) {
    if (bytes.size() < layout.header_bytes ||
        !std::equal(magic.begin(), magic.end(), bytes.begin()))
        throw std::runtime_error("Compressed texture: invalid packaged header");
    const LittleEndianWords words{bytes, "KTX: read past end of file"};
    const std::uint32_t gl_format = words.u32(layout.gl_format);
    const auto* format = format_for_gl(gl_format);
    if (!format) {
        std::array<char, 8> digits{};
        const auto end =
            std::to_chars(digits.data(), digits.data() + digits.size(), gl_format, 16).ptr;
        throw std::runtime_error("Compressed texture: unknown format 0x" +
                                 std::string(digits.data(), end));
    }
    CompressedTexture texture;
    texture.storage = std::move(owner);
    texture.format = format->gpu_format;
    texture.width = words.u32(layout.width);
    texture.height = words.u32(layout.height);
    const std::uint32_t levels = words.u32(layout.mip_count);
    if (!levels || levels > (bytes.size() - layout.header_bytes) / layout.mip_bytes)
        throw std::runtime_error("Compressed texture: invalid mip table");
    const std::size_t table_end =
        layout.header_bytes + static_cast<std::size_t>(levels) * layout.mip_bytes;
    texture.mips.reserve(levels);
    for (std::size_t entry = layout.header_bytes; entry < table_end; entry += layout.mip_bytes) {
        const std::uint32_t offset = words.u32(entry + layout.mip_offset);
        const std::uint32_t length = words.u32(entry + layout.mip_length);
        if (offset < table_end || offset > bytes.size() || length > bytes.size() - offset)
            throw std::runtime_error("Compressed texture: mip data exceeds payload");
        CompressedMipLevel& mip =
            texture.mips.emplace_back(CompressedMipLevel{words.u32(entry + layout.mip_width),
                                                         words.u32(entry + layout.mip_height),
                                                         bytes.subspan(offset, length),
                                                         {}});
        copy_layout(mip, format);
    }
    return texture;
}

} // namespace bbl
