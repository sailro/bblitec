// Backend-neutral light-cookie state of one scene: which cookies are active, the
// texture-array layer each one samples and the uniform block they upload. The packing,
// the range table and the validation are generated from the pin (`upstream/light_cookie.hpp`).
#pragma once

#include <bblite/runtime.hpp>
#include <bblite/upstream/light_cookie.hpp>
#include "pal_gpu_variants.hpp"

#include <algorithm>
#include <array>
#include <bit>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <optional>
#include <stdexcept>
#include <utility>
#include <variant>
#include <vector>

namespace bbl::pal {

inline constexpr std::uint32_t light_cookie_mip_levels =
    static_cast<std::uint32_t>(std::bit_width(upstream::light_cookie_resolution));

/** The lights-block slot of `light`, or nothing when the block holds no entry of it. */
[[nodiscard]] inline std::optional<std::uint32_t>
packed_light_index(const Engine& engine, const Scene& scene, LightHandle light) {
    std::optional<std::uint32_t> index;
    const LightRecord* const wanted = handle_find(engine.lights, light);
    for_each_packed_light(scene, engine, upstream::pinned_max_lights,
                          [&](const LightRecord& entry, std::size_t slot) {
                              if (!index && &entry == wanted)
                                  index = static_cast<std::uint32_t>(slot);
                          });
    return index;
}

[[nodiscard]] inline bool stored_texture_invert_y(const StoredTexture& texture) noexcept {
    if (const auto* file = std::get_if<FileTexture>(&texture))
        return file->data.uv_invert_y;
    if (const auto* pixels = std::get_if<PixelsTexture>(&texture))
        return pixels->uv_invert_y;
    if (const auto* solid = std::get_if<SolidTexture>(&texture))
        return solid->uv_invert_y;
    if (const auto* render = std::get_if<RenderTexture>(&texture))
        return render->uv_invert_y;
    return false;
}

[[nodiscard]] inline bool stored_texture_same_source(const StoredTexture& a,
                                                     const StoredTexture& b) noexcept {
    if (a.index() != b.index())
        return false;
    if (const auto* lhs = std::get_if<FileTexture>(&a)) {
        const auto* rhs = std::get_if<FileTexture>(&b);
        return rhs != nullptr && lhs->data.bytes.data() == rhs->data.bytes.data() &&
               lhs->data.bytes.size() == rhs->data.bytes.size() &&
               lhs->data.srgb == rhs->data.srgb && lhs->data.uv_invert_y == rhs->data.uv_invert_y;
    }
    if (const auto* lhs = std::get_if<PixelsTexture>(&a)) {
        const auto* rhs = std::get_if<PixelsTexture>(&b);
        return rhs != nullptr && lhs->width == rhs->width && lhs->height == rhs->height &&
               lhs->srgb == rhs->srgb && lhs->uv_invert_y == rhs->uv_invert_y &&
               lhs->rgba.bytes().data() == rhs->rgba.bytes().data() &&
               lhs->rgba.bytes().size() == rhs->rgba.bytes().size();
    }
    if (const auto* lhs = std::get_if<SolidTexture>(&a)) {
        const auto* rhs = std::get_if<SolidTexture>(&b);
        return rhs != nullptr && lhs->color.r == rhs->color.r && lhs->color.g == rhs->color.g &&
               lhs->color.b == rhs->color.b && lhs->color.a == rhs->color.a &&
               lhs->uv_invert_y == rhs->uv_invert_y;
    }
    if (const auto* lhs = std::get_if<RenderTexture>(&a)) {
        const auto* rhs = std::get_if<RenderTexture>(&b);
        return rhs != nullptr && lhs->source == rhs->source && lhs->uv_invert_y == rhs->uv_invert_y;
    }
    return false;
}

/** What a cookie's source texture samples from now: its backing's identity and encoding. */
struct LightCookieBacking {
    std::uint64_t allocation = 0;
    bool srgb = false;
};

/** What a scene's cookies are at: the pin's `_data` and `_structure`. */
struct LightCookieVersions {
    std::uint64_t data = 0;
    std::uint64_t structure = 0;
    bool operator==(const LightCookieVersions&) const = default;
};

/** The pin's `CookieLayer`: one source region held by one layer of the array. */
struct LightCookieLayer {
    StoredTexture texture{};
    std::uint64_t allocation = 0;
    std::array<double, 4> uv_rect{};
    bool gamma = false;
    bool invert_y = false;
    bool used = false;
    bool copied = false;
    /** Its entry of `LightCookieSources`, kept for the copies a larger array asks for. */
    std::shared_ptr<const void> source{};
};

struct LightCookieUpdateResult {
    bool ubo_changed = false;
    bool needs_realloc = false;
    std::vector<std::uint32_t> layers_to_copy{};
};

/** The pin's per-scene state (`scene._lightCookies`) without its GPU objects. */
struct LightCookieCpuState {
    std::array<std::uint8_t, upstream::light_cookie_ubo_bytes> ubo_bytes{};
    std::vector<std::optional<LightCookieLayer>> layers{};
    /** Layers of the allocated array; zero while it is the 1x1 placeholder. */
    std::uint32_t capacity = 0;
    /** The pin's `_data`: incremented when the uploaded block changes. */
    std::uint64_t data_version = 0;
    /** The pin's `_structure`: enables, disables, layout changes and layer copies. */
    std::uint64_t structure_version = 0;

    [[nodiscard]] std::uint32_t resolution() const noexcept {
        return capacity ? static_cast<std::uint32_t>(upstream::light_cookie_resolution) : 1u;
    }

    /**
     * The pin's `update`. `backing_of` names what a source samples from now;
     * the caller then allocates the array, copies the listed layers and
     * uploads the block as the result says.
     */
    template <class BackingOf>
    LightCookieUpdateResult update(const Engine& engine, const Scene& scene,
                                   BackingOf&& backing_of) {
        struct Entry {
            LightCookieHandle handle{};
            const LightCookieRecord* cookie = nullptr;
            LightCookieBacking backing{};
            std::uint32_t light = 0;
            std::optional<std::uint32_t> layer{};

            [[nodiscard]] bool gamma() const { return cookie->gamma_space && !backing.srgb; }
        };
        LightCookieUpdateResult result{};
        structure_version += scene.state->light_cookie_structure - enabled_structure_;
        enabled_structure_ = scene.state->light_cookie_structure;

        std::vector<Entry> active;
        std::vector<Assignment> assignment;
        for (const LightCookieHandle handle : scene.state->light_cookies) {
            const LightCookieRecord& cookie = handle_at(engine.light_cookies, handle);
            upstream::validate_light_cookie(cookie);
            const std::optional<std::uint32_t> light =
                packed_light_index(engine, scene, cookie.light);
            if (!light)
                continue;
            if (*light >= upstream::light_cookie_max_lights)
                throw js::NamedError("RangeError",
                                     "Light cookies require their light among the first " +
                                         std::to_string(upstream::light_cookie_max_lights) +
                                         " scene lights.");
            active.push_back({handle, &cookie, backing_of(cookie.texture), *light, std::nullopt});
        }

        // Every live layer is claimed first; only then do new sources take free slots.
        const auto find_layer = [&](const Entry& entry) -> std::optional<std::uint32_t> {
            for (std::uint32_t index = 0; index < layers.size(); ++index) {
                const auto& layer = layers[index];
                if (layer && layer->allocation == entry.backing.allocation &&
                    layer->gamma == entry.gamma() &&
                    layer->invert_y == stored_texture_invert_y(entry.cookie->texture) &&
                    layer->uv_rect == entry.cookie->uv_rect &&
                    stored_texture_same_source(layer->texture, entry.cookie->texture))
                    return index;
            }
            return std::nullopt;
        };
        for (auto& layer : layers)
            if (layer)
                layer->used = false;
        for (Entry& entry : active) {
            entry.layer = find_layer(entry);
            if (entry.layer)
                layers[*entry.layer]->used = true;
        }
        std::uint32_t free = 0;
        for (Entry& entry : active) {
            if (!entry.layer)
                entry.layer = find_layer(entry);
            if (!entry.layer) {
                while (free < layers.size() && layers[free] && layers[free]->used)
                    ++free;
                if (free == layers.size())
                    layers.emplace_back();
                layers[free] = LightCookieLayer{entry.cookie->texture,
                                                entry.backing.allocation,
                                                entry.cookie->uv_rect,
                                                entry.gamma(),
                                                stored_texture_invert_y(entry.cookie->texture),
                                                true,
                                                false,
                                                {}};
                entry.layer = free;
            }
            assignment.push_back({entry.handle, entry.light, *entry.layer});
        }
        for (auto& layer : layers)
            if (layer && !layer->used)
                layer.reset();
        while (!layers.empty() && !layers.back())
            layers.pop_back();
        const bool layout_changed = assignment != assignment_;
        assignment_ = std::move(assignment);

        if (layers.size() > capacity) {
            capacity = std::bit_ceil(static_cast<std::uint32_t>(layers.size()));
            for (auto& layer : layers)
                if (layer)
                    layer->copied = false;
            result.needs_realloc = true;
        }
        for (std::uint32_t index = 0; index < layers.size(); ++index)
            if (layers[index] && !layers[index]->copied)
                result.layers_to_copy.push_back(index);
        if (layout_changed || !result.layers_to_copy.empty())
            ++structure_version;

        std::array<std::uint32_t, upstream::light_cookie_max_lights> ranges{};
        std::vector<Entry> sorted;
        upstream::sort_light_cookies(active, std::span<std::uint32_t>(ranges), sorted);
        std::array<float, upstream::light_cookie_max * upstream::light_cookie_floats> records{};
        for (std::size_t index = 0; index < sorted.size(); ++index) {
            const LightCookieRecord& cookie = *sorted[index].cookie;
            upstream::pack_light_cookie(std::span<float>(records),
                                        static_cast<double>(index * upstream::light_cookie_floats),
                                        upstream::light_cookie_lanes(cookie.position),
                                        upstream::light_cookie_lanes(cookie.right),
                                        upstream::light_cookie_lanes(cookie.up),
                                        upstream::light_cookie_lanes(cookie.color),
                                        static_cast<double>(*sorted[index].layer));
        }
        std::array<std::uint8_t, upstream::light_cookie_ubo_bytes> next{};
        static_assert(sizeof(ranges) + sizeof(records) == sizeof(next));
        std::memcpy(next.data(), ranges.data(), sizeof(ranges));
        std::memcpy(next.data() + sizeof(ranges), records.data(), sizeof(records));
        if (next != ubo_bytes) {
            ubo_bytes = next;
            result.ubo_changed = true;
            ++data_version;
        }
        return result;
    }

private:
    struct Assignment {
        LightCookieHandle cookie{};
        std::uint32_t light = 0;
        std::uint32_t layer = 0;
        bool operator==(const Assignment&) const = default;
    };
    std::uint64_t enabled_structure_ = 0;
    /** The active cookies in list order, as the last update left them. */
    std::vector<Assignment> assignment_{};
};

/** Whether a stored cookie source's texels are sRGB encoded in their own format. */
[[nodiscard]] inline bool light_cookie_source_srgb(const StoredTexture& source) {
    if (const auto* file = std::get_if<FileTexture>(&source))
        return file->data.compressed.mips.empty() ? file->data.srgb
                                                  : file->data.compressed.format.ends_with("-srgb");
    const auto* pixels = std::get_if<PixelsTexture>(&source);
    return pixels && pixels->srgb;
}

/** The pixels a stored cookie source uploads. */
[[nodiscard]] inline TextureData light_cookie_source_pixels(const StoredTexture& source) {
    if (const auto* file = std::get_if<FileTexture>(&source))
        return file->data;
    if (const auto* pixels = std::get_if<PixelsTexture>(&source))
        return pixels_texture_data(*pixels);
    const auto* solid = std::get_if<SolidTexture>(&source);
    if (!solid)
        throw std::runtime_error("This texture cannot be a light cookie's source.");
    TextureData data{};
    data.rgba_width = 1;
    data.rgba_height = 1;
    data.bytes = SharedTextureBytes::Storage(solid->texel.begin(), solid->texel.end());
    return data;
}

/**
 * The stored cookie sources a device holds uploaded, one per source however many
 * layers sample it. An entry lives as long as its layers' `source`.
 */
template <class Source> class LightCookieSources {
public:
    /** `texture`'s upload, made by `upload(pixels)` when no layer holds one. */
    template <class Upload>
    std::shared_ptr<const Source> get(const StoredTexture& texture, Upload&& upload) {
        std::erase_if(entries_, [](const Entry& entry) { return entry.uploaded.expired(); });
        for (const Entry& entry : entries_)
            if (stored_texture_same_source(entry.texture, texture))
                return entry.uploaded.lock();
        const auto uploaded =
            std::make_shared<const Source>(upload(light_cookie_source_pixels(texture)));
        entries_.push_back({texture, uploaded});
        return uploaded;
    }

    [[nodiscard]] std::size_t size() const noexcept { return entries_.size(); }

private:
    struct Entry {
        StoredTexture texture{};
        std::weak_ptr<const Source> uploaded{};
    };
    std::vector<Entry> entries_{};
};

/** The render target a cookie samples, for a source that is one. */
[[nodiscard]] inline std::optional<RenderTargetHandle>
light_cookie_render_target(const StoredTexture& source) {
    const auto* render = std::get_if<RenderTexture>(&source);
    return render ? std::optional(render->source->reference.target) : std::nullopt;
}

/** The blit pass's `P` block: the source region, its V flip and its gamma decode. */
[[nodiscard]] inline std::array<float, 8> light_cookie_blit_params(const LightCookieLayer& layer) {
    return {static_cast<float>(layer.uv_rect[0]),
            static_cast<float>(layer.uv_rect[1]),
            static_cast<float>(layer.uv_rect[2]),
            static_cast<float>(layer.uv_rect[3]),
            layer.invert_y ? 1.0f : 0.0f,
            layer.gamma ? 1.0f : 0.0f,
            0.0f,
            0.0f};
}

} // namespace bbl::pal
