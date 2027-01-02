#pragma once
// Little-endian words of a packaged or loaded byte buffer.

#include <bit>
#include <cstddef>
#include <cstdint>
#include <span>
#include <stdexcept>
#include <vector>

namespace bbl {

/** `count` bytes at `at`, least significant first; the caller checked the range. */
[[nodiscard]] inline std::uint32_t read_little_endian(std::span<const std::uint8_t> bytes,
                                                      std::size_t at, std::size_t count) {
    std::uint32_t value = 0;
    for (std::size_t index = count; index-- > 0;)
        value = (value << 8) | static_cast<std::uint32_t>(bytes[at + index]);
    return value;
}

/** The four-byte words of `bytes`; one past the end throws `truncated`. */
struct LittleEndianWords {
    std::span<const std::uint8_t> bytes;
    const char* truncated = nullptr;

    [[nodiscard]] std::uint32_t u32(std::size_t offset) const {
        if (offset + 4 > bytes.size())
            throw std::runtime_error(truncated);
        return read_little_endian(bytes, offset, 4);
    }
    [[nodiscard]] float f32(std::size_t offset) const { return std::bit_cast<float>(u32(offset)); }
};

inline void append_u32_le(std::vector<std::uint8_t>& out, std::uint32_t value) {
    for (unsigned shift = 0; shift < 32; shift += 8)
        out.push_back(static_cast<std::uint8_t>((value >> shift) & 0xFFu));
}

} // namespace bbl
