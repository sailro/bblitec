#pragma once

#include <bblite/js_data.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <utility>
#include <vector>

namespace bbl::pal {

struct DecodedImage {
    int width = 0;
    int height = 0;
    std::vector<std::uint8_t> rgba;
};

/**
 * Serializes SDL_image codec calls process-wide: every load and save runs
 * its codec's initializer (IMG_InitPNG, IMG_InitJPG, ...), which updates
 * unsynchronized library state.
 */
inline std::mutex& image_decoder_mutex() {
    static std::mutex mutex;
    return mutex;
}

DecodedImage decode_image(std::span<const std::uint8_t> bytes);

/** The readers of `try_parse_image_dimensions`, one per image format. */
namespace image_header {

/** The largest side `try_parse_image_dimensions` reports. */
inline constexpr std::uint32_t max_header_image_side = 65536;

/** `count` bytes at `at`, most significant first; the caller checked the range. */
[[nodiscard]] inline std::uint32_t read_big_endian(std::span<const std::uint8_t> bytes,
                                                   std::size_t at, std::size_t count) {
    std::uint32_t value = 0;
    for (std::size_t index = 0; index < count; ++index)
        value = (value << 8) | static_cast<std::uint32_t>(bytes[at + index]);
    return value;
}

/** `count` bytes at `at`, least significant first; the caller checked the range. */
[[nodiscard]] inline std::uint32_t read_little_endian(std::span<const std::uint8_t> bytes,
                                                      std::size_t at, std::size_t count) {
    std::uint32_t value = 0;
    for (std::size_t index = count; index-- > 0;)
        value = (value << 8) | static_cast<std::uint32_t>(bytes[at + index]);
    return value;
}

/** Whether the `count` bytes at `at` are `tag`'s; the caller checked the range. */
[[nodiscard]] inline bool has_tag(std::span<const std::uint8_t> bytes, std::size_t at,
                                  const char* tag, std::size_t count) {
    return std::memcmp(bytes.data() + at, tag, count) == 0;
}

/** A header's size, when both sides are in range. */
[[nodiscard]] inline std::optional<std::pair<int, int>> header_image_size(std::uint32_t width,
                                                                          std::uint32_t height) {
    if (width == 0 || height == 0 || width > max_header_image_side ||
        height > max_header_image_side)
        return std::nullopt;
    return std::pair{static_cast<int>(width), static_cast<int>(height)};
}

/** A PNG's size: its signature, then an IHDR chunk of 13 bytes leading with both sides. */
[[nodiscard]] inline std::optional<std::pair<int, int>>
png_header_size(std::span<const std::uint8_t> bytes) {
    static constexpr std::uint8_t head[] = {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
                                            0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52};
    constexpr std::size_t head_bytes = sizeof(head);
    if (bytes.size() < head_bytes + 8 || std::memcmp(bytes.data(), head, head_bytes) != 0)
        return std::nullopt;
    return header_image_size(read_big_endian(bytes, head_bytes, 4),
                             read_big_endian(bytes, head_bytes + 4, 4));
}

/**
 * Whether a decode applying the orientation of an Exif segment's TIFF data
 * keeps the sides of the frame header: its first directory holds no
 * Orientation (0x0112), or one of 1 to 4 (the mirrors and the half turn).
 * False for 5 to 8, which transpose the sides, for another value, and for
 * data that is truncated, malformed or holds the entry twice or as anything
 * but one SHORT.
 */
[[nodiscard]] inline bool exif_keeps_image_sides(std::span<const std::uint8_t> tiff) {
    // byte order(2) 42(2) first directory's offset(4)
    constexpr std::size_t header_bytes = 8;
    if (tiff.size() < header_bytes)
        return false;
    const bool little_endian = tiff[0] == 0x49 && tiff[1] == 0x49; // "II"
    if (!little_endian && !(tiff[0] == 0x4D && tiff[1] == 0x4D)) // "MM"
        return false;
    const auto read = [&](std::size_t at, std::size_t count) {
        return little_endian ? read_little_endian(tiff, at, count)
                             : read_big_endian(tiff, at, count);
    };
    if (read(2, 2) != 42)
        return false;
    // entry count(2), entries of tag(2) type(2) count(4) value(4), next directory's offset(4)
    constexpr std::size_t entry_bytes = 12;
    constexpr std::size_t frame_bytes = 6;
    const std::size_t directory = read(4, 4);
    if (directory < header_bytes || directory > tiff.size() ||
        tiff.size() - directory < frame_bytes)
        return false;
    const std::size_t entries = read(directory, 2);
    if (entries > (tiff.size() - directory - frame_bytes) / entry_bytes)
        return false;
    std::optional<std::uint32_t> orientation;
    for (std::size_t index = 0; index < entries; ++index) {
        const std::size_t entry = directory + 2 + index * entry_bytes;
        if (read(entry, 2) != 0x0112)
            continue;
        // One SHORT (type 3), which the value field holds in its first two bytes.
        if (orientation || read(entry + 2, 2) != 3 || read(entry + 4, 4) != 1)
            return false;
        orientation = read(entry + 8, 2);
    }
    return !orientation || (*orientation >= 1 && *orientation <= 4);
}

/**
 * A JPEG's size: its baseline, extended or progressive frame header (SOF0,
 * SOF1, SOF2), reached over the segments before it. Nothing for a file whose
 * Exif may give its decode other sides (`exif_keeps_image_sides`, for each
 * Exif segment), nor for another frame type or a marker no frame header
 * follows.
 */
[[nodiscard]] inline std::optional<std::pair<int, int>>
jpeg_header_size(std::span<const std::uint8_t> bytes) {
    if (bytes.size() < 2 || bytes[0] != 0xFF || bytes[1] != 0xD8)
        return std::nullopt;
    for (std::size_t at = 2;;) {
        // A marker: 0xFF, any 0xFF fill bytes, its code, then its segment's length.
        if (at >= bytes.size() || bytes[at] != 0xFF)
            return std::nullopt;
        while (at < bytes.size() && bytes[at] == 0xFF)
            ++at;
        if (bytes.size() - at < 3)
            return std::nullopt;
        const std::uint8_t marker = bytes[at++];
        const std::size_t length = read_big_endian(bytes, at, 2);
        if (length < 2 || length > bytes.size() - at)
            return std::nullopt;
        const bool frame = marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xCC;
        if (frame) {
            // length(2) precision(1) height(2) width(2) components(1)
            if (marker > 0xC2 || length < 8)
                return std::nullopt;
            return header_image_size(read_big_endian(bytes, at + 5, 2),
                                     read_big_endian(bytes, at + 3, 2));
        }
        // Tables (DHT, DAC, DQT), DNL, DRI, EXP, APPn, JPGn and COM precede a
        // frame header; a scan, a restart, a hierarchy or a reserved code does not.
        const bool segment =
            marker == 0xC4 || marker == 0xCC || (marker >= 0xDB && marker != 0xDE);
        if (!segment)
            return std::nullopt;
        // An APP1 segment led by "Exif" and two zero bytes, then its TIFF data.
        constexpr std::size_t exif_head = 8;
        if (marker == 0xE1 && length >= exif_head && has_tag(bytes, at + 2, "Exif\0", 6) &&
            !exif_keeps_image_sides(bytes.subspan(at + exif_head, length - exif_head)))
            return std::nullopt;
        at += length;
    }
}

/**
 * A still WebP's size: its lossy key frame's or lossless bitstream's header,
 * or its extended header's canvas (a still image's size). Nothing for an
 * animation.
 */
[[nodiscard]] inline std::optional<std::pair<int, int>>
webp_header_size(std::span<const std::uint8_t> bytes) {
    // "RIFF" size(4) "WEBP" chunk(4) chunk size(4) payload
    constexpr std::size_t payload = 20;
    if (bytes.size() < payload || !has_tag(bytes, 0, "RIFF", 4) || !has_tag(bytes, 8, "WEBP", 4))
        return std::nullopt;
    const std::size_t size = read_little_endian(bytes, 16, 4);
    if (size > bytes.size() - payload)
        return std::nullopt;
    if (has_tag(bytes, 12, "VP8 ", 4)) {
        // frame tag(3, bit 0 clear in a key frame) start code(3) width(2) height(2), 14 bits each
        if (size < 10 || (bytes[payload] & 1u) != 0 || bytes[payload + 3] != 0x9D ||
            bytes[payload + 4] != 0x01 || bytes[payload + 5] != 0x2A)
            return std::nullopt;
        return header_image_size(read_little_endian(bytes, payload + 6, 2) & 0x3FFFu,
                                 read_little_endian(bytes, payload + 8, 2) & 0x3FFFu);
    }
    if (has_tag(bytes, 12, "VP8L", 4)) {
        // signature(1), then width - 1 (14 bits), height - 1 (14), alpha (1), version (3, zero)
        if (size < 5 || bytes[payload] != 0x2F)
            return std::nullopt;
        const std::uint32_t bits = read_little_endian(bytes, payload + 1, 4);
        if ((bits >> 29) != 0)
            return std::nullopt;
        return header_image_size((bits & 0x3FFFu) + 1, ((bits >> 14) & 0x3FFFu) + 1);
    }
    if (has_tag(bytes, 12, "VP8X", 4)) {
        // flags(1, bit 1 an animation) reserved(3) canvas width - 1 (3) canvas height - 1 (3)
        if (size != 10 || (bytes[payload] & 2u) != 0)
            return std::nullopt;
        return header_image_size(read_little_endian(bytes, payload + 4, 3) + 1,
                                 read_little_endian(bytes, payload + 7, 3) + 1);
    }
    return std::nullopt;
}

} // namespace image_header

/**
 * The size an encoded image's header declares, without decoding it: a PNG's,
 * a JPEG's or a still WebP's. Nothing for another format, and for a header
 * that is truncated, malformed or out of range: the image's decode then says
 * what its size is, or why it has none.
 */
[[nodiscard]] inline std::optional<std::pair<int, int>>
try_parse_image_dimensions(std::span<const std::uint8_t> bytes) {
    if (const auto size = image_header::png_header_size(bytes))
        return size;
    if (const auto size = image_header::jpeg_header_size(bytes))
        return size;
    return image_header::webp_header_size(bytes);
}

/** An encoded image: the MIME type it is in and its bytes. */
struct EncodedImage {
    std::string type;
    std::vector<std::uint8_t> bytes;
};

/**
 * Straight-alpha RGBA rows serialized as a canvas serializes its bitmap: `image/jpeg` (ASCII
 * case-insensitive) encodes at Chromium's quality, `quality` in [0, 1] times 100 rounded and
 * 0.92 otherwise, with each pixel composited onto opaque black; any other type is PNG.
 */
EncodedImage encode_image(std::span<const std::uint8_t> rgba, int width, int height,
                          const std::string& type, std::optional<double> quality);

/**
 * `canvas.toDataURL(type, quality)`: `encode_image`'s bytes as a base64 data: URL; a canvas
 * without pixels gives "data:,".
 */
std::string encode_image_data_url(std::span<const std::uint8_t> rgba, int width, int height,
                                  const std::string& type, std::optional<double> quality);

inline DecodedImage decode_image(const js::ArrayBuffer& buffer) {
    return decode_image(std::span<const std::uint8_t>{buffer.data(), buffer.byte_length()});
}

inline void premultiply_image_alpha(DecodedImage& image) {
    for (std::size_t index = 0; index + 3 < image.rgba.size(); index += 4) {
        const std::uint32_t alpha = image.rgba[index + 3];
        for (std::size_t channel = 0; channel < 3; ++channel) {
            image.rgba[index + channel] = static_cast<std::uint8_t>(
                (static_cast<std::uint32_t>(image.rgba[index + channel]) * alpha + 127u) / 255u);
        }
    }
}

/**
 * The pin's upload transforms of decoded texels, the one owner of their
 * rule: `premultiplyAlpha` premultiplies (`createImageBitmap`), and
 * `invertY` flips the rows (`copyExternalImageToTexture`'s `flipY`).
 */
inline void orient_image(DecodedImage& image, bool invert_y, bool premultiply_alpha) {
    if (premultiply_alpha)
        premultiply_image_alpha(image);
    if (!invert_y)
        return;
    const auto row_bytes = static_cast<std::ptrdiff_t>(image.width) * 4;
    for (int top = 0, bottom = image.height - 1; top < bottom; ++top, --bottom) {
        const auto first = image.rgba.begin() + top * row_bytes;
        std::swap_ranges(first, first + row_bytes, image.rgba.begin() + bottom * row_bytes);
    }
}

} // namespace bbl::pal
