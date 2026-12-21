#include <bblite/pal_compression.hpp>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <new>
#include <stdexcept>

#define ZLIB_CONST
#include <zlib.h>

#if defined(BBLITE_HAS_LIBDEFLATE) && BBLITE_HAS_LIBDEFLATE
#include <libdeflate.h>
#endif

namespace bbl::pal {
namespace {

/** One output chunk per filled buffer, as Chromium's transformers enqueue them (64 KiB). */
constexpr std::size_t output_buffer = 64u * 1024u;
/** Threshold at which Inflater inflates into a single pre-sized buffer in 4 MiB steps. */
constexpr std::size_t large_inflate_threshold = 64u * 1024u;
constexpr std::size_t large_inflate_chunk = 4u * 1024u * 1024u;
constexpr std::size_t max_inflate_reserve = 256u * 1024u * 1024u;
#if defined(BBLITE_HAS_LIBDEFLATE) && BBLITE_HAS_LIBDEFLATE
constexpr std::size_t libdeflate_inflate_threshold = 1024u;
constexpr std::size_t max_libdeflate_buffer = std::size_t{1024u} * 1024u * 1024u;
#endif
/** Headroom past gzip ISIZE so zlib can consume the 8-byte trailer without growing the vector. */
constexpr std::size_t inflate_trailer_headroom = 64u;
/** Chromium's CompressionStream deflate level. */
constexpr int compression_level = 6;
constexpr int window_bits = 15;

/** The zlib window bits of a CompressionFormat: zlib wrapper, raw, or gzip wrapper. */
int format_window_bits(const std::string& format, const char* constructor) {
    if (format == "deflate")
        return window_bits;
    if (format == "deflate-raw")
        return -window_bits;
    if (format == "gzip")
        return window_bits + 16;
    throw js::NamedError("TypeError", std::string("Failed to construct '") + constructor +
                                          "': Unsupported compression format: '" + format + "'");
}

js::NamedError type_error(std::string message) {
    return js::NamedError("TypeError", std::move(message));
}

/**
 * Run `step` over `input` in slices zlib's 32-bit counts hold, collecting each filled output
 * buffer as a chunk. `step` returns false to stop before the input is consumed.
 */
template <typename Step>
void run_zlib(z_stream& stream, std::span<const std::uint8_t> input,
              std::deque<std::vector<std::uint8_t>>& output, Step step) {
    constexpr std::size_t slice = (std::numeric_limits<uInt>::max)();
    auto scratch = std::make_unique_for_overwrite<std::uint8_t[]>(output_buffer);
    std::size_t offset = 0;
    do {
        const auto length = (std::min)(slice, input.size() - offset);
        stream.next_in = input.data() + offset;
        stream.avail_in = static_cast<uInt>(length);
        const bool last = offset + length == input.size();
        offset += length;
        for (;;) {
            stream.next_out = scratch.get();
            stream.avail_out = static_cast<uInt>(output_buffer);
            const bool more = step(last);
            const std::size_t produced = output_buffer - stream.avail_out;
            const bool filled = stream.avail_out == 0;
            if (produced > 0)
                output.emplace_back(scratch.get(), scratch.get() + produced);
            if (!more)
                return;
            if (!filled)
                break;
        }
    } while (offset < input.size());
}

class Deflater final : public ByteTransformer {
public:
    explicit Deflater(int bits) {
        const auto status =
            deflateInit2(&stream_, compression_level, Z_DEFLATED, bits, 8, Z_DEFAULT_STRATEGY);
        if (status == Z_MEM_ERROR)
            throw std::bad_alloc();
        if (status != Z_OK)
            throw std::runtime_error("zlib deflate initialization failed.");
    }
    Deflater(const Deflater&) = delete;
    Deflater& operator=(const Deflater&) = delete;
    ~Deflater() override { deflateEnd(&stream_); }

    void transform(std::span<const std::uint8_t> input,
                   std::deque<std::vector<std::uint8_t>>& output) override {
        deflate_input(input, Z_NO_FLUSH, output);
    }
    void flush(std::deque<std::vector<std::uint8_t>>& output) override {
        deflate_input({}, Z_FINISH, output);
    }

private:
    void deflate_input(std::span<const std::uint8_t> input, int mode,
                       std::deque<std::vector<std::uint8_t>>& output) {
        run_zlib(stream_, input, output, [&](bool last) {
            const auto status = deflate(&stream_, last ? mode : Z_NO_FLUSH);
            if (status != Z_OK && status != Z_STREAM_END && status != Z_BUF_ERROR)
                throw std::runtime_error("zlib deflate failed.");
            return true;
        });
    }
    z_stream stream_{};
};

/** Chromium's InflateTransformer: one stream, with its TypeError messages. */
class Inflater final : public ByteTransformer {
public:
    explicit Inflater(int bits) : bits_(bits) {
        const auto status = inflateInit2(&stream_, bits);
        if (status == Z_MEM_ERROR)
            throw std::bad_alloc();
        if (status != Z_OK)
            throw std::runtime_error("zlib inflate initialization failed.");
    }
    Inflater(const Inflater&) = delete;
    Inflater& operator=(const Inflater&) = delete;
    ~Inflater() override { inflateEnd(&stream_); }

    void transform(std::span<const std::uint8_t> input,
                   std::deque<std::vector<std::uint8_t>>& output) override {
        inflate_input(input, Z_NO_FLUSH, output);
    }
    void flush(std::deque<std::vector<std::uint8_t>>& output) override {
        if (!ended_)
            inflate_input({}, Z_FINISH, output);
        if (!ended_)
            throw type_error("Compressed input was truncated.");
    }

private:
    bool step_inflate(bool last, int mode) {
        const auto status = inflate(&stream_, last ? mode : Z_NO_FLUSH);
        if (status == Z_DATA_ERROR)
            throw type_error(std::string("The compressed data was not valid: ") +
                             (stream_.msg ? stream_.msg : "invalid data") + ".");
        if (status != Z_OK && status != Z_STREAM_END && status != Z_BUF_ERROR)
            throw type_error("The compressed data was not valid.");
        if (status != Z_STREAM_END)
            return true;
        ended_ = true;
        if (stream_.avail_in != 0 || !last)
            throw type_error("Junk found after end of compressed data.");
        return false;
    }

    [[nodiscard]] std::size_t
    reserve_hint(std::span<const std::uint8_t> input,
                 std::size_t min_reserve = large_inflate_threshold,
                 std::size_t headroom = inflate_trailer_headroom) const noexcept {
        const std::size_t doubled = input.size() >= max_inflate_reserve / 2u
                                        ? max_inflate_reserve
                                        : input.size() * 2u;
        const std::size_t fallback =
            std::clamp<std::size_t>(doubled, min_reserve, max_inflate_reserve);
        // RFC 1952 gzip header (ID1=0x1f, ID2=0x8b, CM=8) with trailing 4-byte LE ISIZE.
        if (bits_ == window_bits + 16 && !started_ && input.size() >= 18u &&
            input[0] == 0x1fu && input[1] == 0x8bu && input[2] == 0x08u) {
            const std::size_t n = input.size();
            const std::size_t isize =
                static_cast<std::size_t>(input[n - 4u]) |
                (static_cast<std::size_t>(input[n - 3u]) << 8u) |
                (static_cast<std::size_t>(input[n - 2u]) << 16u) |
                (static_cast<std::size_t>(input[n - 1u]) << 24u);
            if (isize >= input.size() / 2u) {
                const std::size_t target = isize <= max_inflate_reserve - headroom
                                               ? isize + headroom
                                               : max_inflate_reserve;
                return std::clamp<std::size_t>(target, min_reserve, max_inflate_reserve);
            }
        }
        return fallback;
    }

#if defined(BBLITE_HAS_LIBDEFLATE) && BBLITE_HAS_LIBDEFLATE
    struct LibdeflateDecompressorDeleter {
        void operator()(libdeflate_decompressor* decompressor) const noexcept {
            libdeflate_free_decompressor(decompressor);
        }
    };

    [[nodiscard]] static libdeflate_decompressor* thread_decompressor() noexcept {
        thread_local std::unique_ptr<libdeflate_decompressor, LibdeflateDecompressorDeleter>
            decompressor(libdeflate_alloc_decompressor());
        return decompressor.get();
    }

    bool try_libdeflate_inflate(std::span<const std::uint8_t> input,
                                std::deque<std::vector<std::uint8_t>>& output) {
        libdeflate_decompressor* decompressor = thread_decompressor();
        if (!decompressor)
            return false;

        std::size_t capacity = reserve_hint(input, libdeflate_inflate_threshold, 0u);
        std::vector<std::uint8_t> out;
        for (;;) {
            // Clear before resize so growth after INSUFFICIENT_SPACE never copies stale bytes.
            out.clear();
            out.resize(capacity);
            std::size_t actual_in = 0;
            std::size_t actual_out = 0;
            libdeflate_result result = LIBDEFLATE_BAD_DATA;
            if (bits_ == window_bits + 16) {
                result = libdeflate_gzip_decompress_ex(decompressor, input.data(), input.size(),
                                                       out.data(), out.size(), &actual_in,
                                                       &actual_out);
            } else if (bits_ == window_bits) {
                result = libdeflate_zlib_decompress_ex(decompressor, input.data(), input.size(),
                                                       out.data(), out.size(), &actual_in,
                                                       &actual_out);
            } else if (bits_ == -window_bits) {
                result = libdeflate_deflate_decompress_ex(decompressor, input.data(), input.size(),
                                                          out.data(), out.size(), &actual_in,
                                                          &actual_out);
            } else {
                return false;
            }

            if (result == LIBDEFLATE_SUCCESS && actual_in == input.size()) {
                if (actual_out > 0) {
                    out.resize(actual_out);
                    output.push_back(std::move(out));
                }
                started_ = true;
                ended_ = true;
                return true;
            }
            if (result == LIBDEFLATE_INSUFFICIENT_SPACE && capacity < max_libdeflate_buffer) {
                capacity = capacity <= max_libdeflate_buffer / 2u ? capacity * 2u
                                                                  : max_libdeflate_buffer;
                continue;
            }
            // Partial streaming chunk, multi-member gzip, trailing junk, invalid data, or output
            // exceeding max_libdeflate_buffer: fall back transparently to streaming zlib.
            return false;
        }
    }
#endif

    void inflate_into_single_buffer(std::span<const std::uint8_t> input, int mode,
                                    std::deque<std::vector<std::uint8_t>>& output) {
        constexpr std::size_t slice = (std::numeric_limits<uInt>::max)();
        std::vector<std::uint8_t> combined;
        combined.reserve(reserve_hint(input));
        std::size_t written = 0;
        std::size_t offset = 0;
        do {
            const auto length = (std::min)(slice, input.size() - offset);
            stream_.next_in = input.data() + offset;
            stream_.avail_in = static_cast<uInt>(length);
            const bool last = offset + length == input.size();
            offset += length;
            for (;;) {
                if (written == combined.size()) {
                    if (written == combined.capacity()) {
                        constexpr std::size_t max_size = (std::numeric_limits<std::size_t>::max)();
                        const std::size_t current = combined.capacity();
                        const std::size_t doubled =
                            current <= max_size / 2u ? current * 2u : max_size;
                        const std::size_t min_grown =
                            written <= max_size - large_inflate_chunk
                                ? written + large_inflate_chunk
                                : max_size;
                        combined.reserve((std::max)(doubled, min_grown));
                    }
                    const std::size_t step =
                        (std::min)(combined.capacity() - written, large_inflate_chunk);
                    combined.resize(written + step);
                }
                const std::size_t avail = (std::min)(combined.size() - written, slice);
                stream_.next_out = combined.data() + written;
                stream_.avail_out = static_cast<uInt>(avail);
                const bool more = step_inflate(last, mode);
                const std::size_t produced = avail - stream_.avail_out;
                written += produced;
                const bool filled = stream_.avail_out == 0;
                if (!more) {
                    if (written > 0) {
                        combined.resize(written);
                        output.push_back(std::move(combined));
                    }
                    return;
                }
                if (!filled)
                    break;
            }
        } while (offset < input.size());
        if (written > 0) {
            combined.resize(written);
            output.push_back(std::move(combined));
        }
    }

    void inflate_input(std::span<const std::uint8_t> input, int mode,
                       std::deque<std::vector<std::uint8_t>>& output) {
        if (ended_ && !input.empty())
            throw type_error("Junk found after end of compressed data.");
        if (ended_)
            return;
#if defined(BBLITE_HAS_LIBDEFLATE) && BBLITE_HAS_LIBDEFLATE
        if (!started_ && input.size() >= libdeflate_inflate_threshold &&
            try_libdeflate_inflate(input, output))
            return;
#endif
        if (input.size() >= large_inflate_threshold) {
            inflate_into_single_buffer(input, mode, output);
            started_ = true;
            return;
        }
        if (!input.empty())
            started_ = true;
        run_zlib(stream_, input, output, [&](bool last) { return step_inflate(last, mode); });
    }
    z_stream stream_{};
    int bits_ = 0;
    bool started_ = false;
    bool ended_ = false;
};

} // namespace

ByteTransformStream compression_stream(const std::string& format) {
    return ByteTransformStream(
        std::make_unique<Deflater>(format_window_bits(format, "CompressionStream")));
}

ByteTransformStream decompression_stream(const std::string& format) {
    return ByteTransformStream(
        std::make_unique<Inflater>(format_window_bits(format, "DecompressionStream")));
}

} // namespace bbl::pal
