#pragma once

#include <bblite/runtime.hpp>
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <memory>
#include <span>
#include <vector>

namespace bbl::pal {

inline std::uint64_t texture_bytes_hash(std::span<const std::uint8_t> bytes) noexcept {
    // Fast bounded-work hash over head, strided interior, and tail, always paired with exact
    // byte comparison in `same_texture_image` so collisions never alias distinct textures.
    std::uint64_t hash = 0xcbf29ce484222325ULL ^ static_cast<std::uint64_t>(bytes.size());
    const auto mix_span = [&hash](const std::uint8_t* ptr, std::size_t len) noexcept {
        while (len >= sizeof(std::uint64_t)) {
            std::uint64_t word = 0;
            std::memcpy(&word, ptr, sizeof(word));
            hash ^= word;
            hash *= 0x100000001b3ULL;
            hash ^= hash >> 32;
            ptr += sizeof(std::uint64_t);
            len -= sizeof(std::uint64_t);
        }
        if (len > 0) {
            std::uint64_t tail = 0;
            std::memcpy(&tail, ptr, len);
            hash ^= tail;
            hash *= 0x100000001b3ULL;
            hash ^= hash >> 32;
        }
    };
    constexpr std::size_t edge_bytes = 256u;
    constexpr std::size_t sample_words = 64u;
    if (bytes.size() <= edge_bytes * 2u + sample_words * sizeof(std::uint64_t)) {
        mix_span(bytes.data(), bytes.size());
    } else {
        mix_span(bytes.data(), edge_bytes);
        const std::size_t interior = bytes.size() - edge_bytes * 2u - sizeof(std::uint64_t);
        const std::size_t step = interior / sample_words;
        for (std::size_t i = 0; i < sample_words; ++i) {
            mix_span(bytes.data() + edge_bytes + i * step, sizeof(std::uint64_t));
        }
        mix_span(bytes.data() + bytes.size() - edge_bytes, edge_bytes);
    }
    hash *= 0xff51afd7ed558ccdULL;
    hash ^= hash >> 33;
    return hash;
}

inline bool same_texture_image(const TextureData& left, const TextureData& right) {
    // A pixels texture's image is its shared texels, whichever bytes each
    // binding holds of them.
    if (left.pixels || right.pixels)
        return left.pixels == right.pixels;
    if (left.float_texels || right.float_texels)
        return left.float_texels == right.float_texels;
    if (left.bytes.size() != right.bytes.size() || left.rgba_width != right.rgba_width ||
        left.rgba_height != right.rgba_height || left.invert_y != right.invert_y ||
        left.premultiply_alpha != right.premultiply_alpha ||
        left.compressed_alternatives != right.compressed_alternatives)
        return false;
    const auto& a = left.compressed;
    const auto& b = right.compressed;
    if (a.storage != b.storage || a.format != b.format || a.width != b.width ||
        a.height != b.height || a.mips.size() != b.mips.size())
        return false;
    for (std::size_t i = 0; i < a.mips.size(); ++i) {
        if (a.mips[i].width != b.mips[i].width || a.mips[i].height != b.mips[i].height ||
            a.mips[i].copy != b.mips[i].copy || a.mips[i].bytes.data() != b.mips[i].bytes.data() ||
            a.mips[i].bytes.size() != b.mips[i].bytes.size())
            return false;
    }
    if (left.bytes.data() != right.bytes.data() && !left.bytes.empty() &&
        std::memcmp(left.bytes.data(), right.bytes.data(), left.bytes.size()) != 0)
        return false;
    return true;
}

/** Content-based hash consistent with `same_texture_image` for texture upload deduplication. */
inline std::uint64_t texture_image_hash(const TextureData& data, bool srgb,
                                        std::array<std::uint8_t, 4> fallback) noexcept {
    std::uint64_t h = (static_cast<std::uint64_t>(fallback[0])) |
                      (static_cast<std::uint64_t>(fallback[1]) << 8) |
                      (static_cast<std::uint64_t>(fallback[2]) << 16) |
                      (static_cast<std::uint64_t>(fallback[3]) << 24);
    const auto mix = [&h](std::uint64_t v) noexcept {
        h ^= v + 0x9e3779b97f4a7c15ULL + (h << 6) + (h >> 2);
    };
    mix(srgb ? 1u : 0u);
    if (data.pixels) {
        mix(1u);
        mix(static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(data.pixels.get())));
        return h;
    }
    if (data.float_texels) {
        mix(2u);
        mix(static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(data.float_texels.get())));
        return h;
    }
    mix(3u);
    mix(static_cast<std::uint64_t>(data.bytes.size()));
    if (!data.bytes.empty())
        mix(texture_bytes_hash({data.bytes.data(), data.bytes.size()}));
    mix(data.rgba_width);
    mix(data.rgba_height);
    mix((data.invert_y ? 1u : 0u) | (data.premultiply_alpha ? 2u : 0u));
    mix(static_cast<std::uint64_t>(
        reinterpret_cast<std::uintptr_t>(data.compressed_alternatives.get())));
    mix(static_cast<std::uint64_t>(
        reinterpret_cast<std::uintptr_t>(data.compressed.storage.get())));
    mix(data.compressed.width);
    mix(data.compressed.height);
    mix(static_cast<std::uint64_t>(data.compressed.mips.size()));
    if (!data.compressed.mips.empty()) {
        mix(static_cast<std::uint64_t>(
            reinterpret_cast<std::uintptr_t>(data.compressed.mips[0].bytes.data())));
        mix(static_cast<std::uint64_t>(data.compressed.mips[0].bytes.size()));
    }
    return h;
}

/** Share image uploads across material bindings on one device.
 * Samplers and UV transforms belong to the binding, not the image upload.
 * Retaining the COW `SharedTextureBytes` keeps cached payloads alive for exact
 * content verification without dangling pointers; pixels images follow their
 * texture's writes (`upload_pixels_writes`). Only the bindings own GPU
 * resources; the cache never prolongs their life. */
template <typename Resource> class TextureUploadCache {
    struct Entry {
        TextureData source;
        bool srgb{};
        std::array<std::uint8_t, 4> fallback{};
        std::uint64_t content_hash = 0;
        std::weak_ptr<Resource> resource;
    };
    std::vector<Entry> entries_;

    std::shared_ptr<Resource> find_hashed(const TextureData& source, bool srgb,
                                          std::array<std::uint8_t, 4> fallback,
                                          std::uint64_t hash) const {
        for (const auto& entry : entries_)
            if (entry.content_hash == hash && entry.srgb == srgb && entry.fallback == fallback &&
                same_texture_image(entry.source, source))
                if (auto resource = entry.resource.lock())
                    return resource;
        return {};
    }

public:
    std::shared_ptr<Resource> find(const TextureData& source, bool srgb,
                                   std::array<std::uint8_t, 4> fallback) const {
        if (source.gpu_source || source.render_source)
            throw std::runtime_error(
                "GPU-backed texture requires a live sampled-resource binding.");
        return find_hashed(source, srgb, fallback, texture_image_hash(source, srgb, fallback));
    }

    template <typename Upload>
    std::shared_ptr<Resource> acquire(const TextureData& source, bool srgb,
                                      std::array<std::uint8_t, 4> fallback, Upload upload) {
        if (source.gpu_source || source.render_source)
            throw std::runtime_error(
                "GPU-backed texture requires a live sampled-resource binding.");
        prune();
        const std::uint64_t hash = texture_image_hash(source, srgb, fallback);
        if (auto resource = find_hashed(source, srgb, fallback, hash))
            return resource;
        auto resource = std::make_shared<Resource>(upload());
        entries_.push_back({source, srgb, fallback, hash, resource});
        return resource;
    }

    void prune() {
        std::erase_if(entries_, [](const Entry& entry) { return entry.resource.expired(); });
    }

    /**
     * Brings every live pixels image up to its texture's writes
     * (pixels-texture.ts): `write(image, texels, width, region)` uploads
     * `region` of the `width`-texel-wide RGBA8 `texels` into the image's
     * base level, the only one a pixels texture's sampler reads.
     */
    template <typename Write> void upload_pixels_writes(Write write) {
        for (auto& entry : entries_) {
            const auto& texels = entry.source.pixels;
            if (!texels || entry.source.pixels_version == texels->version)
                continue;
            if (const auto image = entry.resource.lock()) {
                const std::uint32_t width = entry.source.rgba_width;
                const std::uint32_t height = entry.source.rgba_height;
                if (width == 0 || texels->rgba.size() / 4u / width < height)
                    throw std::runtime_error("Pixels texture texels are shorter than the texture.");
                PixelsTexels::Region region = texels->written_since(entry.source.pixels_version);
                if (region.whole())
                    region = {0, 0, width, height};
                write(*image, region_texels(texels->rgba.data(), width, region), region);
            }
            entry.source.pixels_version = texels->version;
        }
    }

private:
    /** The region's rows, tightly packed: its own span of full-width rows, else a copy. */
    std::span<const std::uint8_t> region_texels(const std::uint8_t* texels, std::uint32_t width,
                                                PixelsTexels::Region region) {
        const std::size_t stride = static_cast<std::size_t>(width) * 4u;
        const std::size_t row_bytes = static_cast<std::size_t>(region.width) * 4u;
        const std::uint8_t* first =
            texels + region.y * stride + static_cast<std::size_t>(region.x) * 4u;
        if (region.width == width)
            return {first, row_bytes * region.height};
        packed_.resize(row_bytes * region.height);
        for (std::uint32_t row = 0; row < region.height; ++row)
            std::memcpy(packed_.data() + row * row_bytes, first + row * stride, row_bytes);
        return packed_;
    }

    std::vector<std::uint8_t> packed_;
};

} // namespace bbl::pal
