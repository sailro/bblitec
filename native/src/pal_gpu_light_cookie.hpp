// Backend-neutral light-cookie uniform packing, light-UBO indexing, and layer
// deduplication — mirrored directly from Babylon Lite's `src/light/light-cookie.ts`.
#pragma once

#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <stdexcept>
#include <variant>
#include <vector>

namespace bbl::pal {

inline constexpr std::uint32_t kLightCookieMax = 64u;
inline constexpr std::uint32_t kLightCookieMaxLights = 64u;
inline constexpr std::uint32_t kLightCookieResolution = 512u;
inline constexpr std::uint32_t kLightCookieMipLevels = 10u; // floor(log2(512)) + 1
inline constexpr std::uint32_t kLightCookieFloats = 20u;
inline constexpr std::size_t kLightCookieUboBytes = 5376u; // 64 * 4 + 64 * 20 * 4

/** Light-UBO index rule shared with scene-lights UBO packing (`_lightCookieUboIndex`). */
[[nodiscard]] inline int light_cookie_ubo_index(const Engine& engine, const Scene& scene,
                                                LightHandle light) noexcept {
    int index = 0;
    for (const LightHandle entry : scene.lights) {
        if (index >= static_cast<int>(kLightCookieMaxLights))
            break;
        if (entry.value >= engine.lights.size())
            continue;
        if (engine.lights[entry.value].kind == LightKind::rect_area)
            continue;
        if (entry == light)
            return index;
        ++index;
    }
    return -1;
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

struct LightCookieLayerSpec {
    StoredTexture texture{};
    std::array<double, 4> uv_rect{0.0, 0.0, 1.0, 1.0};
    bool gamma = false;
    bool invert_y = false;
    bool copied = false;

    [[nodiscard]] bool matches(const StoredTexture& tex, const std::array<double, 4>& rect, bool g,
                               bool inv) const noexcept {
        return gamma == g && invert_y == inv && uv_rect[0] == rect[0] && uv_rect[1] == rect[1] &&
               uv_rect[2] == rect[2] && uv_rect[3] == rect[3] &&
               stored_texture_same_source(texture, tex);
    }
};

/** Pack one world-space rectangle into `out[0..20)` (`_packLightCookie`). */
inline void pack_light_cookie(float* out, const Vec3d& position, const Vec3d& right,
                              const Vec3d& up, const Color3& color, std::uint32_t layer) {
    const double ux = right.x * 0.5;
    const double uy = right.y * 0.5;
    const double uz = right.z * 0.5;
    const double vx = up.x * 0.5;
    const double vy = up.y * 0.5;
    const double vz = up.z * 0.5;
    const double uu = ux * ux + uy * uy + uz * uz;
    const double vv = vx * vx + vy * vy + vz * vz;
    const double nx = uy * vz - uz * vy;
    const double ny = uz * vx - ux * vz;
    const double nz = ux * vy - uy * vx;
    const double nn = std::sqrt(nx * nx + ny * ny + nz * nz);
    if (!(uu > 1e-12) || !(vv > 1e-12) || !std::isfinite(uu + vv) || !(nn > 0.0)) {
        throw std::runtime_error("Light cookie right and up must be finite and nonzero.");
    }
    out[0] = static_cast<float>(position.x);
    out[1] = static_cast<float>(position.y);
    out[2] = static_cast<float>(position.z);
    out[3] = static_cast<float>(layer);
    out[4] = static_cast<float>(ux / uu);
    out[5] = static_cast<float>(uy / uu);
    out[6] = static_cast<float>(uz / uu);
    out[7] = static_cast<float>(256.0 * (std::max)(1.0 / std::sqrt(uu), 1.0 / std::sqrt(vv)));
    out[8] = static_cast<float>(vx / vv);
    out[9] = static_cast<float>(vy / vv);
    out[10] = static_cast<float>(vz / vv);
    out[11] = 0.0f;
    out[12] = static_cast<float>(nx / nn);
    out[13] = static_cast<float>(ny / nn);
    out[14] = static_cast<float>(nz / nn);
    out[15] = 0.0f;
    out[16] = color.r;
    out[17] = color.g;
    out[18] = color.b;
    out[19] = 0.0f;
}

struct LightCookieUpdateResult {
    bool ubo_changed = false;
    bool needs_realloc = false;
    std::uint32_t required_capacity = 1;
    std::vector<std::uint32_t> layers_to_copy{};
};

struct LightCookieCpuState {
    std::array<std::uint8_t, kLightCookieUboBytes> ubo_bytes{};
    std::vector<std::optional<LightCookieLayerSpec>> layers{};
    std::uint32_t allocated_capacity = 0;
    std::uint32_t allocated_resolution = 0;
    std::uint64_t data_version = 0;
    std::uint64_t structure_version = 0;
    bool ubo_uploaded = false;

    void reset_gpu_copies() {
        for (auto& layer : layers) {
            if (layer)
                layer->copied = false;
        }
        allocated_capacity = 0;
        allocated_resolution = 0;
        ubo_uploaded = false;
    }

    template <class IsSrgbFn>
    LightCookieUpdateResult update(const Engine& engine, const Scene& scene,
                                   IsSrgbFn&& is_srgb_backing) {
        LightCookieUpdateResult result{};

        struct ActiveEntry {
            const LightCookieRecord* cookie = nullptr;
            std::uint32_t light_index = 0;
            std::uint32_t layer = 0;
        };

        std::vector<bool> layer_used(layers.size(), false);
        std::vector<ActiveEntry> active;
        if (scene.state) {
            active.reserve(scene.state->light_cookies.size());
            for (const LightCookieHandle handle : scene.state->light_cookies) {
                if (handle.value >= engine.light_cookies.size())
                    continue;
                const LightCookieRecord& cookie = engine.light_cookies[handle.value];
                if (!cookie.active)
                    continue;
                const int light_idx = light_cookie_ubo_index(engine, scene, cookie.light);
                if (light_idx < 0 || light_idx >= static_cast<int>(kLightCookieMaxLights))
                    continue;
                if (active.size() >= kLightCookieMax)
                    break;
                const bool inv_y = stored_texture_invert_y(cookie.texture);
                const bool gamma = cookie.gamma_space && !is_srgb_backing(cookie.texture);
                int matched = -1;
                for (std::size_t idx = 0; idx < layers.size(); ++idx) {
                    const auto& layer = layers[idx];
                    if (layer.has_value() &&
                        layer->matches(cookie.texture, cookie.uv_rect, gamma, inv_y)) {
                        matched = static_cast<int>(idx);
                        layer_used[idx] = true;
                        break;
                    }
                }
                if (matched < 0) {
                    std::size_t free_slot = 0;
                    while (free_slot < layers.size() && layer_used[free_slot])
                        ++free_slot;
                    if (free_slot == layers.size()) {
                        layers.emplace_back();
                        layer_used.push_back(true);
                    } else {
                        layer_used[free_slot] = true;
                    }
                    LightCookieLayerSpec spec{};
                    spec.texture = cookie.texture;
                    spec.uv_rect = cookie.uv_rect;
                    spec.gamma = gamma;
                    spec.invert_y = inv_y;
                    spec.copied = false;
                    layers[free_slot] = std::move(spec);
                    matched = static_cast<int>(free_slot);
                }
                active.push_back(ActiveEntry{&cookie, static_cast<std::uint32_t>(light_idx),
                                             static_cast<std::uint32_t>(matched)});
            }
        }
        for (std::size_t idx = 0; idx < layers.size(); ++idx) {
            if (layers[idx] && !layer_used[idx])
                layers[idx].reset();
        }
        while (!layers.empty() && !layers.back().has_value())
            layers.pop_back();

        const std::uint32_t active_layers = static_cast<std::uint32_t>(layers.size());
        const std::uint32_t wanted_res = active_layers > 0 ? kLightCookieResolution : 1u;
        std::uint32_t wanted_cap = 1u;
        while (wanted_cap < active_layers)
            wanted_cap <<= 1u;
        if (active_layers > allocated_capacity ||
            (active_layers > 0 && allocated_resolution != kLightCookieResolution) ||
            allocated_capacity == 0) {
            result.needs_realloc = true;
            result.required_capacity = wanted_cap;
            allocated_capacity = wanted_cap;
            allocated_resolution = wanted_res;
            for (auto& layer : layers) {
                if (layer)
                    layer->copied = false;
            }
            ++structure_version;
        }
        for (std::uint32_t idx = 0; idx < layers.size(); ++idx) {
            const auto& layer = layers[idx];
            if (layer.has_value() && !layer->copied) {
                result.layers_to_copy.push_back(idx);
            }
        }
        if (!result.layers_to_copy.empty()) {
            ++structure_version;
        }

        // Group active cookies by light index (`_sortLightCookies`) and pack UBO.
        std::array<std::uint32_t, kLightCookieMaxLights> ranges{};
        for (const auto& entry : active) {
            ranges[entry.light_index] += 65536u;
        }
        std::uint32_t first = 0u;
        for (std::uint32_t l = 0; l < kLightCookieMaxLights; ++l) {
            const std::uint32_t count = ranges[l] >> 16u;
            if (count > 0u) {
                ranges[l] = (count << 16u) | first;
                first += count;
            }
        }
        std::vector<ActiveEntry> sorted(active.size());
        for (const auto& entry : active) {
            const std::uint32_t range = ranges[entry.light_index];
            sorted[range & 65535u] = entry;
            ranges[entry.light_index] = range + 1u;
        }
        for (std::uint32_t l = 0; l < kLightCookieMaxLights; ++l) {
            const std::uint32_t range = ranges[l];
            const std::uint32_t count = range >> 16u;
            ranges[l] = range - count;
        }

        std::array<std::uint8_t, kLightCookieUboBytes> next_bytes{};
        std::memcpy(next_bytes.data(), ranges.data(), ranges.size() * sizeof(std::uint32_t));
        std::array<float, kLightCookieMax * kLightCookieFloats> packed{};
        for (std::size_t idx = 0; idx < sorted.size(); ++idx) {
            const LightCookieRecord& c = *sorted[idx].cookie;
            pack_light_cookie(&packed[idx * kLightCookieFloats], c.position, c.right, c.up, c.color,
                              sorted[idx].layer);
        }
        std::memcpy(next_bytes.data() + 256u, packed.data(), packed.size() * sizeof(float));

        if (!ubo_uploaded || next_bytes != ubo_bytes) {
            ubo_bytes = next_bytes;
            ubo_uploaded = true;
            result.ubo_changed = true;
            ++data_version;
        }
        return result;
    }
};

} // namespace bbl::pal
