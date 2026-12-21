#pragma once
// The texels of texture records: the decode a `loadTexture2D` load runs, the
// hand-off that shares it with the first readers, and its release. The codec
// and the pinned upload transforms are pal_image.hpp's.

#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/workers.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_image.hpp>
#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
#include <bblite/pal_native_workers.hpp>
#endif
#include <bblite/runtime.hpp>

#include <algorithm>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <initializer_list>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl::pal {

/** A texture's encoded `bytes`, decoded with its upload transforms. */
inline DecodedImage decode_texture_image(const TextureData& data) {
#if BBLITE_HAS_IMAGE_DECODER
    DecodedImage image =
        decode_image(std::span<const std::uint8_t>{data.bytes.data(), data.bytes.size()});
    orient_image(image, data.invert_y, data.premultiply_alpha);
    return image;
#else
    return decode_image(std::span<const std::uint8_t>{data.bytes.data(), data.bytes.size()});
#endif
}

/** Texels a reader keeps, with their size. */
struct SharedImage {
    int width = 0;
    int height = 0;
    SharedTexels rgba;
};

#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
namespace detail {

/**
 * A texture load's decode on the native workers, with its upload transforms:
 * the workers' queue and the load's `LoadedTexels` share it. Its owner
 * withdraws it while no worker started it, and awaits or drops it once one
 * did. Unlike `NativeWork`, any thread may own it, a native worker too: a
 * started decode waits on no other native work.
 */
class TexelDecode final : public NativeWorkItem {
public:
    /** The decode of `bytes`, an encoded image of the size its header declares. */
    TexelDecode(std::vector<std::uint8_t> bytes, int width, int height, bool invert_y,
                bool premultiply_alpha)
        : bytes_(std::move(bytes)), width_(width), height_(height), invert_y_(invert_y),
          premultiply_alpha_(premultiply_alpha) {}

    void release() noexcept override { std::vector<std::uint8_t>().swap(bytes_); }

    /** Blocks until the worker that started the decode ends it. */
    void wait() {
        std::unique_lock lock(mutex_);
        ended_.wait(lock, [&] { return done_; });
    }

    /** After `wait`: the decoded texels, given once, or the decode's failure rethrown. */
    std::vector<std::uint8_t> texels() {
        const std::lock_guard lock(mutex_);
        if (failure_)
            std::rethrow_exception(failure_);
        return std::move(rgba_);
    }

    /** Discards the started decode's outcome, now or as it ends. */
    void drop() {
        const std::lock_guard lock(mutex_);
        dropped_ = true;
        std::vector<std::uint8_t>().swap(rgba_);
        failure_ = nullptr;
    }

private:
    void execute() override {
        std::vector<std::uint8_t> rgba;
        std::exception_ptr failure;
        try {
            DecodedImage image = decode_image(bytes_);
            // The record already carries the header's size.
            if (image.width != width_ || image.height != height_)
                throw std::runtime_error("An image decoded to a size other than its header's.");
            orient_image(image, invert_y_, premultiply_alpha_);
            rgba = std::move(image.rgba);
        } catch (...) {
            failure = std::current_exception();
        }
        release();
        {
            const std::lock_guard lock(mutex_);
            if (!dropped_) {
                rgba_ = std::move(rgba);
                failure_ = std::move(failure);
            }
            done_ = true;
        }
        ended_.notify_all();
    }

    std::vector<std::uint8_t> bytes_;
    const int width_;
    const int height_;
    const bool invert_y_;
    const bool premultiply_alpha_;
    std::mutex mutex_;
    std::condition_variable ended_;
    std::vector<std::uint8_t> rgba_;
    std::exception_ptr failure_;
    bool done_ = false;
    bool dropped_ = false;
};

} // namespace detail
#endif

/**
 * The texels a texture's load decoded, handed to the readers that come
 * before the next frame boundary.
 *
 * The pin decodes an image as it loads it, and its upload drops the bitmap.
 * A native load decodes there too, with the upload transforms applied, and
 * every copy of the record shares this hand-off: an atlas shares the texels,
 * the first upload takes them (moving them when no atlas shares them), and
 * the frame boundary after the load settles drops them (`release`). Readers
 * after that reuse the texels an atlas still keeps, or decode `bytes` again,
 * so a record retains only the encoded file. Any thread may read.
 *
 * A load whose decode runs on a native worker (`decode_file_texture`) hands
 * over that decode instead: its first reader awaits it once a worker started
 * it and decodes `bytes` itself before that, a failed decode rethrows to
 * every reader, and `release` drops it without waiting.
 */
class LoadedTexels {
public:
    explicit LoadedTexels(DecodedImage texels)
        : width_(texels.width), height_(texels.height),
          held_(std::make_shared<std::vector<std::uint8_t>>(std::move(texels.rgba))) {}

#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
    /** The texels a native worker decodes from `bytes`, an image of its header's size. */
    LoadedTexels(std::vector<std::uint8_t> bytes, int width, int height, bool invert_y,
                 bool premultiply_alpha)
        : width_(width), height_(height),
          decode_(std::make_shared<detail::TexelDecode>(std::move(bytes), width, height, invert_y,
                                                        premultiply_alpha)) {
        NativeWorkers::instance().submit(decode_);
    }

    /** No decode outlives its texels: an unstarted one is withdrawn, a started one awaited. */
    ~LoadedTexels() {
        run_teardown("LoadedTexels", [&] {
            for (const auto& decode : {decode_, dropped_})
                if (decode && !decode->withdraw())
                    decode->wait();
        });
    }
#endif

    /** An upload's texels: the load's, or those an atlas keeps; nothing once both are gone. */
    std::optional<DecodedImage> take() {
        std::unique_lock lock(mutex_);
        settle(lock);
        const auto held = std::exchange(held_, nullptr);
        if (held && held.use_count() == 1)
            return DecodedImage{width_, height_, std::move(*held)};
        if (const SharedTexels texels = held ? SharedTexels(held) : kept_.lock())
            return DecodedImage{width_, height_, *texels};
        return std::nullopt;
    }

    /**
     * An atlas's texels: the load's, or those another atlas keeps, else a new
     * decode of `data` that later readers reuse while this atlas keeps it.
     */
    SharedImage share(const TextureData& data) {
        std::unique_lock lock(mutex_);
        settle(lock);
        SharedTexels texels = held_ ? SharedTexels(held_) : kept_.lock();
        if (!texels)
            texels = share_texels(decode_texture_image(data).rgba);
        kept_ = texels;
        return {width_, height_, std::move(texels)};
    }

    /** Drop the load's texels; those an atlas keeps stay reusable. */
    void release() {
        const std::lock_guard lock(mutex_);
        held_.reset();
        drop_decode();
    }

private:
#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
    /**
     * Under `lock`: ends the load's decode for a reader. One no worker
     * started is withdrawn, so the reader decodes `bytes` rather than wait
     * behind the workers' queue; a started one is awaited with `mutex_`
     * free, then held.
     */
    void settle(std::unique_lock<std::mutex>& lock) {
        if (!decode_)
            return;
        if (decode_->withdraw()) {
            decode_.reset();
            return;
        }
        const auto decode = decode_;
        lock.unlock();
        decode->wait();
        lock.lock();
        // Another reader holds the texels by now, or `release` dropped them.
        if (decode_ != decode)
            return;
        auto texels = decode->texels();
        decode_.reset();
        held_ = std::make_shared<std::vector<std::uint8_t>>(std::move(texels));
    }

    /** Under `mutex_`: gives up the load's decode without waiting for it. */
    void drop_decode() {
        auto decode = std::exchange(decode_, nullptr);
        if (!decode || decode->withdraw())
            return;
        decode->drop();
        dropped_ = std::move(decode);
    }
#else
    void settle(std::unique_lock<std::mutex>&) {}
    void drop_decode() {}
#endif

    std::mutex mutex_;
    const int width_;
    const int height_;
    std::shared_ptr<std::vector<std::uint8_t>> held_;
    std::weak_ptr<const std::vector<std::uint8_t>> kept_;
#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
    /** The load's decode, until a reader holds its texels or `release` drops it. */
    std::shared_ptr<detail::TexelDecode> decode_;
    /** A started decode `release` dropped, awaited at destruction. */
    std::shared_ptr<detail::TexelDecode> dropped_;
#endif
};

/** The texels a texture uploads from its encoded image (`decode_uploadable_image`). */
inline DecodedImage texture_image_texels(const TextureData& data) {
    if (data.loaded_texels)
        if (auto texels = data.loaded_texels->take())
            return std::move(*texels);
    return decode_texture_image(data);
}

/** The texels an atlas over a texture's encoded image keeps, shared where they exist. */
inline SharedImage shared_texture_texels(const TextureData& data) {
    if (data.loaded_texels)
        return data.loaded_texels->share(data);
    DecodedImage image = decode_texture_image(data);
    // The texels leave the image in their own statement, so the aggregate
    // below reads only members that were never moved from.
    auto texels = share_texels(std::move(image.rgba));
    return {image.width, image.height, std::move(texels)};
}

/** The encoded image a `loadTexture2D` source names: its own bytes, or its packaged file's. */
inline std::vector<std::uint8_t> texture_image_bytes(const TextureImageSource& source) {
    return source.bytes ? *source.bytes : read_binary_file(source.name);
}

/**
 * A `loadTexture2D` record given its image file, decoded as the pin fetches
 * and decodes before it settles: the record keeps the file and its size, and
 * hands its texels to its first readers (`LoadedTexels`). Native data only,
 * so a native job may run it, and it decodes there. On another thread, an
 * image whose header declares its size (`try_parse_image_dimensions`) decodes
 * on a native worker meanwhile, from its own copy of the file.
 */
inline FileTexture decode_file_texture(FileTexture texture, std::vector<std::uint8_t> bytes) {
#if BBLITE_WORKERS && BBLITE_HAS_IMAGE_DECODER
    if (!detail::on_native_worker) {
        if (const auto size = try_parse_image_dimensions(bytes)) {
            texture.width = static_cast<std::uint32_t>(size->first);
            texture.height = static_cast<std::uint32_t>(size->second);
            texture.data.loaded_texels = std::make_shared<LoadedTexels>(
                bytes, size->first, size->second, texture.data.invert_y,
                texture.data.premultiply_alpha);
            texture.data.bytes = std::move(bytes);
            return texture;
        }
    }
#endif
    DecodedImage texels = decode_image(bytes);
    orient_image(texels, texture.data.invert_y, texture.data.premultiply_alpha);
    texture.width = static_cast<std::uint32_t>(texels.width);
    texture.height = static_cast<std::uint32_t>(texels.height);
    texture.data.bytes = std::move(bytes);
    texture.data.loaded_texels = std::make_shared<LoadedTexels>(std::move(texels));
    return texture;
}

/**
 * A settled load's record, memoized under its key as the pin's
 * `loadTexture2D` map does; its texels wait for readers until the next frame
 * boundary (`release_loaded_texels`).
 */
inline const FileTexture& cache_file_texture(Engine& engine, std::string key, FileTexture texture) {
    const auto [entry, inserted] =
        engine.file_texture_cache.try_emplace(std::move(key), std::move(texture));
    if (inserted && entry->second.data.loaded_texels)
        engine.unread_loaded_texels.push_back(entry->second.data.loaded_texels);
    return entry->second;
}

/** At a frame boundary: drop the texels of loads that settled before it. */
inline void release_loaded_texels(Engine& engine) {
    for (const auto& texels : engine.unread_loaded_texels)
        texels->release();
    engine.unread_loaded_texels.clear();
}

} // namespace bbl::pal
