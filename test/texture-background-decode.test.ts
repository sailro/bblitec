/**
 * A file texture's native load (native/include/bblite/pal_texture_texels.hpp):
 * the size its image's header declares (`try_parse_image_dimensions`), and
 * the decode a native worker runs for its first readers (`LoadedTexels`).
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runFixtureExecutable,
    runNativeFixtureCompiler,
} from "./native-fixture.js";

// The codec stands in: `decode_image` counts the thread it runs on, holds a
// native worker at a gate, and decodes what an image's last byte names.
const check = String.raw`#include <bblite/runtime.hpp>
#include <bblite/pal_native_workers.hpp>
#include <bblite/pal_texture_texels.hpp>

#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <future>
#include <initializer_list>
#include <mutex>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace check {

using Bytes = std::vector<std::uint8_t>;

void require(bool held, const char* what) {
    if (held)
        return;
    std::fprintf(stderr, "failed: %s\n", what);
    std::fflush(stderr);
    // No unwinding: a worker may be held at the gate.
    std::_Exit(1);
}

/** Holds the decodes native workers run while it is closed. */
class Gate {
public:
    void close() {
        const std::lock_guard lock(mutex_);
        open_ = false;
    }
    void open() {
        {
            const std::lock_guard lock(mutex_);
            open_ = true;
        }
        changed_.notify_all();
    }
    void pass() {
        std::unique_lock lock(mutex_);
        ++entered_;
        changed_.notify_all();
        changed_.wait(lock, [&] { return open_; });
    }
    int entered() {
        const std::lock_guard lock(mutex_);
        return entered_;
    }
    void await_entered(int count) {
        std::unique_lock lock(mutex_);
        changed_.wait(lock, [&] { return entered_ >= count; });
    }

private:
    std::mutex mutex_;
    std::condition_variable changed_;
    bool open_ = true;
    int entered_ = 0;
};

Gate gate;
std::atomic<int> worker_decodes{0};
std::atomic<int> caller_decodes{0};

constexpr std::uint8_t kind_plain = 0;
constexpr std::uint8_t kind_corrupt = 1;
constexpr std::uint8_t kind_resized = 2;

Bytes bytes(std::initializer_list<int> values) {
    Bytes result;
    for (const int value : values)
        result.push_back(static_cast<std::uint8_t>(value));
    return result;
}

Bytes join(std::initializer_list<Bytes> parts) {
    Bytes result;
    for (const Bytes& part : parts)
        result.insert(result.end(), part.begin(), part.end());
    return result;
}

void big_endian(Bytes& image, std::uint32_t value) {
    for (int shift = 24; shift >= 0; shift -= 8)
        image.push_back(static_cast<std::uint8_t>(value >> shift));
}

Bytes png_header(std::uint32_t length, std::uint32_t width, std::uint32_t height) {
    Bytes image = bytes({0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A});
    big_endian(image, length);
    for (const char letter : std::string_view("IHDR"))
        image.push_back(static_cast<std::uint8_t>(letter));
    big_endian(image, width);
    big_endian(image, height);
    return image;
}

/** A PNG's signature and IHDR, then the byte naming what its decode does. */
Bytes png(std::uint32_t width, std::uint32_t height, std::uint8_t kind = kind_plain) {
    Bytes image = png_header(13, width, height);
    image.push_back(kind);
    return image;
}

struct ExifEntry {
    int tag, type, count, value;
};

/**
 * An Exif APP1 segment whose first directory holds `entries`, each value a SHORT, its bytes
 * least or most significant first.
 */
Bytes exif_segment(bool little_endian, std::initializer_list<ExifEntry> entries) {
    Bytes tiff(2, static_cast<std::uint8_t>(little_endian ? 'I' : 'M'));
    const auto put = [&](int value, int count) {
        for (int index = 0; index < count; ++index)
            tiff.push_back(static_cast<std::uint8_t>(
                value >> (8 * (little_endian ? index : count - 1 - index))));
    };
    // byte order(2) 42(2) first directory's offset(4), then its entry count(2)
    put(42, 2);
    put(8, 4);
    put(static_cast<int>(entries.size()), 2);
    for (const ExifEntry& entry : entries) {
        put(entry.tag, 2);
        put(entry.type, 2);
        put(entry.count, 4);
        put(entry.value, 2);
        put(0, 2);
    }
    put(0, 4);
    const int length = static_cast<int>(tiff.size()) + 8;
    Bytes segment =
        bytes({0xFF, 0xE1, length >> 8, length & 0xFF, 'E', 'x', 'i', 'f', 0x00, 0x00});
    segment.insert(segment.end(), tiff.begin(), tiff.end());
    return segment;
}

Bytes riff(std::string_view chunk, const Bytes& payload, std::uint32_t declared) {
    Bytes image = bytes({'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'E', 'B', 'P'});
    for (const char letter : chunk)
        image.push_back(static_cast<std::uint8_t>(letter));
    for (int shift = 0; shift < 32; shift += 8)
        image.push_back(static_cast<std::uint8_t>(declared >> shift));
    image.insert(image.end(), payload.begin(), payload.end());
    return image;
}

bool sized(const Bytes& image, int width, int height) {
    const auto size = bbl::pal::try_parse_image_dimensions(image);
    return size && size->first == width && size->second == height;
}

bool unsized(const Bytes& image) { return !bbl::pal::try_parse_image_dimensions(image); }

void header_sizes() {
    require(sized(png(1, 2), 1, 2) && sized(png(65536, 3), 65536, 3), "a PNG's IHDR");
    require(unsized(png(0, 2)) && unsized(png(2, 0)) && unsized(png(65537, 1)),
            "a PNG side out of range");
    Bytes short_png = png(1, 2);
    short_png.resize(23);
    Bytes other_chunk = png(1, 2);
    other_chunk[12] = 'C';
    require(unsized(short_png) && unsized(png_header(12, 1, 2)) && unsized(other_chunk),
            "a PNG whose first chunk is no whole IHDR");

    const Bytes soi = bytes({0xFF, 0xD8});
    const Bytes app0 = bytes({0xFF, 0xE0, 0x00, 0x04, 'J', 'F'});
    const Bytes dqt = bytes({0xFF, 0xDB, 0x00, 0x03, 0x00});
    const Bytes exif = bytes({0xFF, 0xE1, 0x00, 0x08, 'E', 'x', 'i', 'f', 0x00, 0x00});
    const Bytes xmp = bytes({0xFF, 0xE1, 0x00, 0x08, 'h', 't', 't', 'p', ':', '/'});
    const Bytes scan = bytes({0xFF, 0xDA, 0x00, 0x02});
    // length(2) precision(1) height(2) width(2) components(1) component(3)
    const auto frame = [](int marker) {
        return bytes({0xFF, marker, 0x00, 0x0B, 0x08, 0x00, 0x02, 0x00, 0x03, 0x01, 0x01, 0x11, 0x00});
    };
    require(sized(join({soi, app0, dqt, frame(0xC0)}), 3, 2), "a baseline JPEG's frame");
    require(sized(join({soi, app0, bytes({0xFF}), frame(0xC2)}), 3, 2),
            "a progressive JPEG's frame after a fill byte");
    require(sized(join({soi, xmp, frame(0xC1)}), 3, 2), "a JPEG whose APP1 is not Exif");
    require(unsized(join({soi, app0, exif, frame(0xC0)})), "a JPEG whose Exif holds no TIFF data");
    // Orientation (0x0112) is one SHORT (type 3); 5 to 8 transpose the decoded sides.
    const auto exif_jpeg = [&](const Bytes& segment) {
        return join({soi, app0, segment, dqt, frame(0xC2)});
    };
    const auto oriented = [&](bool little_endian, int orientation) {
        return exif_jpeg(
            exif_segment(little_endian, {{0x010F, 3, 1, 6}, {0x0112, 3, 1, orientation}}));
    };
    for (const bool little_endian : {true, false}) {
        for (int orientation = 1; orientation <= 4; ++orientation)
            require(sized(oriented(little_endian, orientation), 3, 2),
                    "a JPEG whose Exif orientation keeps its sides");
        for (const int orientation : {0, 5, 6, 7, 8, 9, 0x0100, 0x0600})
            require(unsized(oriented(little_endian, orientation)),
                    "a JPEG whose Exif orientation transposes its sides, or is none");
        require(sized(exif_jpeg(exif_segment(little_endian, {})), 3, 2) &&
                    sized(exif_jpeg(exif_segment(little_endian, {{0x010F, 3, 1, 6}})), 3, 2),
                "a JPEG whose Exif holds no orientation");
        require(unsized(exif_jpeg(exif_segment(little_endian, {{0x0112, 4, 1, 1}}))) &&
                    unsized(exif_jpeg(exif_segment(little_endian, {{0x0112, 3, 2, 1}}))) &&
                    unsized(exif_jpeg(
                        exif_segment(little_endian, {{0x0112, 3, 1, 1}, {0x0112, 3, 1, 1}}))),
                "a JPEG whose Exif orientation is not one SHORT, once");
    }
    const Bytes upright = exif_segment(true, {{0x0112, 3, 1, 1}});
    const Bytes turned = exif_segment(false, {{0x0112, 3, 1, 6}});
    require(sized(join({soi, upright, upright, frame(0xC0)}), 3, 2) &&
                unsized(join({soi, upright, turned, frame(0xC0)})) &&
                unsized(join({soi, turned, upright, frame(0xC0)})),
            "a JPEG of several Exif segments");
    // The TIFF data starts 10 bytes into the segment: order(2) 42(2) offset(4) count(2).
    Bytes other_order = upright, other_magic = upright, far_directory = upright;
    Bytes early_directory = upright, many_entries = upright, short_directory = upright;
    other_order[10] = 'M';
    other_magic[12] = 43;
    far_directory[14] = 0x7F;
    early_directory[14] = 4;
    many_entries[18] = 2;
    // The length without the next directory's offset, which is then cut off.
    short_directory[3] = static_cast<std::uint8_t>(short_directory[3] - 4);
    short_directory.resize(short_directory.size() - 4);
    for (const Bytes& segment : {other_order, other_magic, far_directory, early_directory,
                                 many_entries, short_directory})
        require(unsized(exif_jpeg(segment)), "a JPEG whose Exif is malformed or cut short");
    require(unsized(join({soi, frame(0xC3)})) && unsized(join({soi, frame(0xC9)})),
            "a JPEG frame other than SOF0, SOF1 and SOF2");
    require(unsized(join({soi, scan, frame(0xC0)})), "a JPEG scan before its frame");
    Bytes short_frame = join({soi, app0, frame(0xC0)});
    short_frame.resize(short_frame.size() - 4);
    require(unsized(short_frame) && unsized(soi) && unsized(join({soi, app0})),
            "a JPEG cut short of its frame");
    require(unsized(join({soi, bytes({0xFF, 0xE0, 0x00, 0x01}), frame(0xC0)})),
            "a JPEG segment shorter than its length");

    // frame tag(3) start code(3) width(2, with scale bits) height(2)
    const Bytes lossy = bytes({0x10, 0x00, 0x00, 0x9D, 0x01, 0x2A, 0x03, 0x40, 0x02, 0x00});
    Bytes inter_frame = lossy;
    inter_frame[0] = 0x11;
    require(sized(riff("VP8 ", lossy, 10), 3, 2) && unsized(riff("VP8 ", inter_frame, 10)),
            "a lossy WebP's key frame");
    // signature(1), then width - 1 (14 bits), height - 1 (14), alpha (1), version (3)
    const Bytes lossless = bytes({0x2F, 0x02, 0x40, 0x00, 0x00});
    Bytes versioned = lossless;
    versioned[4] = 0x20;
    require(sized(riff("VP8L", lossless, 5), 3, 2) && unsized(riff("VP8L", versioned, 5)),
            "a lossless WebP's header");
    // flags(1) reserved(3) canvas width - 1 (3) canvas height - 1 (3)
    const Bytes extended = bytes({0x00, 0, 0, 0, 0x02, 0, 0, 0x01, 0, 0});
    Bytes animated = extended;
    animated[0] = 0x02;
    require(sized(riff("VP8X", extended, 10), 3, 2) && unsized(riff("VP8X", animated, 10)),
            "a still extended WebP's canvas");
    require(unsized(riff("VP8X", extended, 11)) && unsized(riff("ALPH", extended, 10)),
            "a WebP chunk cut short, or of another kind");
    require(unsized(Bytes{}) && unsized(bytes({1, 2, 3})), "bytes of no image");
}

} // namespace check

namespace bbl::pal {

DecodedImage decode_image(std::span<const std::uint8_t> encoded) {
    if (detail::on_native_worker) {
        ++check::worker_decodes;
        check::gate.pass();
    } else {
        ++check::caller_decodes;
    }
    if (encoded.empty())
        throw std::runtime_error("empty image");
    if (encoded.back() == check::kind_corrupt)
        throw std::runtime_error("corrupt body");
    const auto size = try_parse_image_dimensions(encoded);
    DecodedImage image;
    image.width = (size ? size->first : 3) + (encoded.back() == check::kind_resized ? 1 : 0);
    image.height = size ? size->second : 1;
    image.rgba.resize(static_cast<std::size_t>(image.width) *
                      static_cast<std::size_t>(image.height) * 4);
    for (std::size_t index = 0; index < image.rgba.size(); ++index)
        image.rgba[index] = static_cast<std::uint8_t>(index + 1);
    return image;
}

} // namespace bbl::pal

int main() {
    using namespace bbl;
    using namespace bbl::pal;
    using check::Bytes;
    using check::require;

    check::header_sizes();

    // A 1x2 image decodes to bytes 1..8, which the upload flip swaps by row.
    const Bytes flipped{5, 6, 7, 8, 1, 2, 3, 4};
    const auto load = [](std::uint8_t kind) {
        FileTexture texture;
        texture.data.invert_y = true;
        return decode_file_texture(std::move(texture), check::png(1, 2, kind));
    };

    // An image whose header declares no size decodes as its load runs, and
    // one that does not decode fails its load.
    {
        const int callers = check::caller_decodes.load();
        const FileTexture texture = decode_file_texture(FileTexture{}, check::bytes({1, 2, 3}));
        require(texture.width == 3 && texture.height == 1, "an undeclared size is the decode's");
        require(check::caller_decodes.load() == callers + 1, "an undeclared size decodes in the load");
        require(texture.data.loaded_texels->take().has_value(), "the load hands over its texels");
        bool refused = false;
        try {
            static_cast<void>(decode_file_texture(FileTexture{}, Bytes{}));
        } catch (const std::runtime_error&) {
            refused = true;
        }
        require(refused, "an image that does not decode fails its load");
    }

    // A native job decodes its load itself.
    {
        const int workers = check::worker_decodes.load();
        const FileTexture texture =
            start_native_work([&] { return load(check::kind_plain); }).get();
        require(check::worker_decodes.load() == workers + 1, "a native job decodes its load");
        require(texture.width == 1 && texture.height == 2, "a native job's load carries the size");
        const auto texels = texture.data.loaded_texels->take();
        require(texels && texels->rgba == flipped, "a native job's load hands over its texels");
    }

    // Wherever the decode runs, the record carries the header's size and the
    // file, and its readers get the oriented texels.
    {
        const FileTexture texture = load(check::kind_plain);
        require(texture.width == 1 && texture.height == 2, "the record carries the size");
        require(Bytes(texture.data.bytes.data(),
                      texture.data.bytes.data() + texture.data.bytes.size()) == check::png(1, 2),
                "the record keeps the file");
        require(texture_image_texels(texture.data).rgba == flipped, "an upload's texels");
        const SharedImage shared = shared_texture_texels(load(check::kind_plain).data);
        require(shared.width == 1 && shared.height == 2 && *shared.rgba == flipped,
                "an atlas's texels");
    }

#if !(BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER)
    // Without background decoding the load decodes, on its own thread.
    {
        const int callers = check::caller_decodes.load();
        const int workers = check::worker_decodes.load();
        const FileTexture texture = load(check::kind_plain);
        require(check::caller_decodes.load() == callers + 1 && check::worker_decodes.load() == workers,
                "the load decodes on its thread");
        require(texture.data.loaded_texels->take().has_value() &&
                    check::caller_decodes.load() == callers + 1,
                "the load hands over the texels it decoded");
    }
#else
    // A load whose decode a worker started, held at the closed gate.
    const auto load_started = [&](std::uint8_t kind) {
        const int entered = check::gate.entered();
        FileTexture texture = load(kind);
        check::gate.await_entered(entered + 1);
        return texture;
    };
    const auto failure = [](const TextureData& data) -> std::string {
        try {
            static_cast<void>(texture_image_texels(data));
        } catch (const std::runtime_error& error) {
            return error.what();
        }
        return "";
    };

    {
        // Every worker holds a started decode, so later loads stay queued.
        const std::size_t capacity = NativeWorkers::instance().capacity();
        check::gate.close();
        const int workers = check::worker_decodes.load();
        const int callers = check::caller_decodes.load();
        std::vector<FileTexture> started;
        for (std::size_t index = 0; index < capacity; ++index)
            started.push_back(load_started(check::kind_plain));

        // A queued decode is withdrawn: its reader decodes instead of waiting.
        {
            const FileTexture read = load(check::kind_plain);
            require(texture_image_texels(read.data).rgba == flipped,
                    "a reader decodes a queued load itself");
            const FileTexture released = load(check::kind_plain);
            released.data.loaded_texels->release();
            require(texture_image_texels(released.data).rgba == flipped,
                    "a reader decodes a load released while queued");
            const FileTexture atlas = load(check::kind_plain);
            require(*shared_texture_texels(atlas.data).rgba == flipped,
                    "an atlas decodes a queued load itself");
            // Destroyed unread, with the gate still closed.
            const FileTexture unread = load(check::kind_plain);
            require(unread.width == 1, "an unread queued load");
        }
        require(check::caller_decodes.load() == callers + 3, "each queued load decodes once");

        // A started decode: its release does not wait for it.
        started[0].data.loaded_texels->release();
        require(texture_image_texels(started[0].data).rgba == flipped,
                "a reader decodes a load released while it decoded");
        require(check::caller_decodes.load() == callers + 4, "a released load decodes again");

        // Its destruction, and another's reader, wait for the worker.
        auto destroyed = std::async(std::launch::async, [&] { started[0] = FileTexture{}; });
        auto awaited =
            std::async(std::launch::async, [&] { return texture_image_texels(started[1].data); });
        check::gate.open();
        destroyed.get();
        require(awaited.get().rgba == flipped, "a reader takes the texels a worker decoded");
        for (std::size_t index = 2; index < capacity; ++index)
            require(texture_image_texels(started[index].data).rgba == flipped,
                    "each started load's texels");
        require(check::caller_decodes.load() == callers + 4,
                "a reader of a started decode decodes nothing");
        require(check::worker_decodes.load() == workers + static_cast<int>(capacity),
                "a withdrawn decode never runs");
    }

    // Concurrent atlases share the texels one worker decoded.
    {
        check::gate.close();
        const FileTexture texture = load_started(check::kind_plain);
        const int callers = check::caller_decodes.load();
        auto first =
            std::async(std::launch::async, [&] { return shared_texture_texels(texture.data); });
        auto second =
            std::async(std::launch::async, [&] { return shared_texture_texels(texture.data); });
        check::gate.open();
        const SharedImage one = first.get();
        const SharedImage other = second.get();
        require(one.rgba == other.rgba && *one.rgba == flipped, "atlases share a worker's texels");
        require(texture_image_texels(texture.data).rgba == flipped &&
                    check::caller_decodes.load() == callers,
                "an upload copies the texels atlases keep");
    }

    // A decode that fails, or that disagrees with the header, fails its readers.
    {
        check::gate.close();
        const FileTexture corrupt = load_started(check::kind_corrupt);
        const FileTexture resized = load_started(check::kind_resized);
        auto failed = std::async(std::launch::async, [&] { return failure(corrupt.data); });
        auto mismatched = std::async(std::launch::async, [&] { return failure(resized.data); });
        check::gate.open();
        require(failed.get() == "corrupt body", "a failed decode rethrows to its reader");
        require(mismatched.get() == "An image decoded to a size other than its header's.",
                "a decode of another size than the header's fails its reader");
        const int callers = check::caller_decodes.load();
        require(failure(corrupt.data) == "corrupt body", "a failed decode rethrows to every reader");
        bool refused = false;
        try {
            static_cast<void>(shared_texture_texels(corrupt.data));
        } catch (const std::runtime_error&) {
            refused = true;
        }
        require(refused && check::caller_decodes.load() == callers,
                "a failed decode rethrows to an atlas");
        corrupt.data.loaded_texels->release();
        require(failure(corrupt.data) == "corrupt body" &&
                    check::caller_decodes.load() == callers + 1,
                "after its release a reader decodes, and fails, itself");
    }

    // A failing decode nobody reads ends with its texture.
    {
        check::gate.close();
        FileTexture abandoned = load_started(check::kind_corrupt);
        auto destroyed = std::async(std::launch::async, [&] { abandoned = FileTexture{}; });
        check::gate.open();
        destroyed.get();
    }
#endif
    return 0;
}
`;

for (const [workers, decoder] of [
    [1, 1],
    [0, 1],
    [1, 0],
    [0, 0],
] as const)
    test(`a file texture's load reads its size from the header and decodes on a native worker where it can (BBLITE_WORKERS=${workers}, BBLITE_HAS_IMAGE_DECODER=${decoder})`, (t) => {
        const tools = optionalNativeFixtureTools(false);
        if (!tools) {
            t.skip("Native fixture compiler unavailable.");
            return;
        }
        const directory = resolve(
            `artifacts/test-texture-background-decode/workers-${workers}-decoder-${decoder}`,
        );
        mkdirSync(directory, { recursive: true });
        const source = join(directory, "check.cpp");
        writeFileSync(source, check);
        const executable = join(directory, "check.exe");
        runNativeFixtureCompiler(tools, [
            `/DBBLITE_WORKERS=${workers}`,
            `/DBBLITE_HAS_IMAGE_DECODER=${decoder}`,
            `/Fo:${directory}/`,
            `/Fe:${executable}`,
            source,
        ]);
        assert.equal(
            runFixtureExecutable(executable, { timeoutMs: 60_000 }),
            "",
        );
    });
