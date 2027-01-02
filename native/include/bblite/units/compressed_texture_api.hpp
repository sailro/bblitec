#pragma once

/** The compressed formats and their reads. */

#include <bblite/runtime.hpp>

#include <cstdint>
#include <memory>
#include <span>
#include <string_view>
#include <vector>

namespace bbl::upstream {

/**
 * One row of the pinned GL-internal-format table
 * (src/texture/compressed-formats.ts), block-compression rows only.
 */
struct CompressedFormatInfo {
    std::uint32_t gl_internal_format;
    std::string_view gpu_format;
    std::uint32_t block_width;
    std::uint32_t block_height;
    std::uint32_t block_bytes;
};

/** getCompressedFormat: the row a KTX1 glInternalFormat names, or null. */
const CompressedFormatInfo* compressed_format_for_gl(std::uint32_t gl_internal_format);

/** Views of the mip list recorded by the pinned parser at generation. */
CompressedTexture read_compressed_texture(std::vector<std::uint8_t> container);

/** Views of the mip list over an externally owned byte slice (zero-copy). */
CompressedTexture read_compressed_texture(std::shared_ptr<const void> owner,
                                          std::span<const std::uint8_t> bytes);

} // namespace bbl::upstream
