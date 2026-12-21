#pragma once

// The SDL_GPU realization of the backend-neutral RmlUi recorder, shared by
// every consumer: the scene renderer, the standalone SpriteRenderer frame
// driver and the Window presenter. The recorder's geometry is premultiplied.
// A single-sample consumer blends each draw directly into its target; a
// multisampled consumer names a layer sample count, and each run then renders
// at that count in the target's format, resolving into the transparent layer
// that composites once over the target (`for_each_ui_run`).

#include <bblite/pal_ui.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <limits>
#include <optional>
#include <span>
#include <type_traits>
#include <unordered_map>
#include <vector>

#include <SDL3/SDL.h>
#include <SDL3/SDL_gpu.h>

#include "RmlUi_SDL_GPU/ShadersCompiledSPV.h"
// The backend-neutral scissor clamp all RmlUi consumers share.
#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_ui.hpp"
#include "pal_sdl_gpu_shared.hpp"
#include "pal_sdl_gpu_ui_backdrop.hpp"
#include "pal_sdl_gpu_ui_filter.hpp"
#include "pal_ui_texture_cache.hpp"

namespace bbl::pal {

/**
 * A multisampled consumer's targets in the target's format, recreated when the frame resizes
 * and each allocated once a run needs it: the multisampled one every multisampled run draws
 * into, which a direct run resolves straight into the destination, and the transparent layer a
 * layered run resolves into and composites from.
 */
struct SpriteUiSdlLayer {
    SDL_GPUTexture* texture = nullptr;
    SDL_GPUTexture* multisample = nullptr;
    std::uint32_t backing_width = 0;
    std::uint32_t backing_height = 0;
    SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
    SDL_GPUSampleCount samples = SDL_GPU_SAMPLECOUNT_1;

    void release(SDL_GPUDevice* device, SdlUiTexturePool* pool = nullptr) noexcept {
        if (multisample) {
            if (pool)
                pool->recycle(multisample, backing_width, backing_height, format, samples,
                              SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
            else
                SDL_ReleaseGPUTexture(device, multisample);
        }
        if (texture) {
            if (pool)
                pool->recycle(texture, backing_width, backing_height, format, SDL_GPU_SAMPLECOUNT_1,
                              SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER);
            else
                SDL_ReleaseGPUTexture(device, texture);
        }
        *this = {};
    }
};

/**
 * Shelf-packed RGBA8 GPU atlas for small immutable UI source textures (glyph strips, icons,
 * small coverage quads). Uploads each tile with a 2px edge-replicated border (covering
 * clamp-to-edge filtering and MSAA pixel-center extrapolation up to 1.5 texels), eliminating
 * per-strip SDL_CreateGPUTexture stalls.
 */
struct SdlUiSourceAtlas {
    static constexpr std::uint32_t page_size = 2048;
    static constexpr std::uint32_t border_px = 2;
    static constexpr std::uint32_t max_tile_width = 512;
    static constexpr std::uint32_t max_tile_height = 256;
    static constexpr std::size_t max_pages = 4;
    static constexpr std::uint32_t invalid_page = ~std::uint32_t{0};
    static_assert(max_tile_width + 2 * border_px <= page_size);
    static_assert(max_tile_height + 2 * border_px <= page_size);

    struct Page {
        SDL_GPUTexture* texture = nullptr;
        std::uint32_t cursor_x = 0;
        std::uint32_t cursor_y = 0;
        std::uint32_t shelf_h = 0;
        std::uint32_t live_count = 0;
    };

    struct Placement {
        std::uint32_t page_index = invalid_page;
        float u_scale = 1.0f;
        float v_scale = 1.0f;
        float u_bias = 0.0f;
        float v_bias = 0.0f;

        bool active() const noexcept { return page_index != invalid_page; }
    };

    struct Allocation {
        SDL_GPUTexture* texture = nullptr;
        Placement placement{};
        bool page_created = false;
    };

    std::vector<Page> pages;
    std::vector<std::uint8_t> pad_scratch;

    std::optional<Allocation> allocate(SDL_GPUDevice* device, GpuBufferUploadBatch& uploads,
                                       std::uint32_t w, std::uint32_t h,
                                       const std::vector<std::uint8_t>& rgba) {
        if (w == 0 || h == 0 || w > max_tile_width || h > max_tile_height)
            return std::nullopt;
        if (rgba.size() != static_cast<std::size_t>(w) * h * 4u)
            return std::nullopt;
        const std::uint32_t pw = w + 2u * border_px;
        const std::uint32_t ph = h + 2u * border_px;
        std::uint32_t chosen_page = invalid_page;
        std::uint32_t place_x = 0;
        std::uint32_t place_y = 0;
        bool page_created = false;
        const auto try_place = [&](Page& page, std::uint32_t& ox, std::uint32_t& oy) -> bool {
            if (page.cursor_x + pw <= page_size &&
                page.cursor_y + std::max(page.shelf_h, ph) <= page_size) {
                ox = page.cursor_x;
                oy = page.cursor_y;
                page.cursor_x += pw;
                page.shelf_h = std::max(page.shelf_h, ph);
                return true;
            }
            if (page.cursor_y + page.shelf_h + ph <= page_size) {
                page.cursor_y += page.shelf_h;
                page.cursor_x = pw;
                page.shelf_h = ph;
                ox = 0;
                oy = page.cursor_y;
                return true;
            }
            return false;
        };
        for (std::size_t i = 0; i < pages.size(); ++i) {
            if (try_place(pages[i], place_x, place_y)) {
                chosen_page = static_cast<std::uint32_t>(i);
                break;
            }
        }
        if (chosen_page == invalid_page) {
            if (pages.size() >= max_pages)
                return std::nullopt;
            SDL_GPUTexture* tex = create_frame_texture(
                device, SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, SDL_GPU_SAMPLECOUNT_1, page_size,
                page_size, SDL_GPU_TEXTUREUSAGE_SAMPLER);
            pages.push_back(Page{tex, 0, 0, 0, 0});
            chosen_page = static_cast<std::uint32_t>(pages.size() - 1);
            page_created = true;
            try_place(pages[chosen_page], place_x, place_y);
        }
        const std::size_t src_stride = static_cast<std::size_t>(w) * 4u;
        const std::size_t dst_stride = static_cast<std::size_t>(pw) * 4u;
        pad_scratch.resize(dst_stride * ph);
        const auto copy_padded_row = [&](std::uint32_t dst_y, std::uint32_t src_y) {
            std::uint8_t* dst = pad_scratch.data() + dst_y * dst_stride;
            const std::uint8_t* src = rgba.data() + src_y * src_stride;
            for (std::uint32_t b = 0; b < border_px; ++b)
                std::memcpy(dst + b * 4u, src, 4u);
            std::memcpy(dst + border_px * 4u, src, src_stride);
            for (std::uint32_t b = 0; b < border_px; ++b)
                std::memcpy(dst + (border_px + w + b) * 4u, src + src_stride - 4u, 4u);
        };
        for (std::uint32_t b = 0; b < border_px; ++b)
            copy_padded_row(b, 0);
        for (std::uint32_t y = 0; y < h; ++y)
            copy_padded_row(y + border_px, y);
        for (std::uint32_t b = 0; b < border_px; ++b)
            copy_padded_row(border_px + h + b, h - 1u);
        Page& page = pages[chosen_page];
        uploads.upload_texture_region(page.texture, place_x, place_y, pw, ph, pad_scratch);
        ++page.live_count;
        const float inv = 1.0f / static_cast<float>(page_size);
        return Allocation{page.texture,
                          Placement{chosen_page, static_cast<float>(w) * inv,
                                    static_cast<float>(h) * inv,
                                    static_cast<float>(place_x + border_px) * inv,
                                    static_cast<float>(place_y + border_px) * inv},
                          page_created};
    }

    void release_tile(std::uint32_t page_index) noexcept {
        if (page_index >= pages.size())
            return;
        Page& page = pages[page_index];
        if (page.live_count > 0)
            --page.live_count;
        if (page.live_count == 0) {
            page.cursor_x = 0;
            page.cursor_y = 0;
            page.shelf_h = 0;
        }
    }

    void release_all(SDL_GPUDevice* device) noexcept {
        for (const Page& page : pages)
            if (page.texture)
                SDL_ReleaseGPUTexture(device, page.texture);
        pages.clear();
        pad_scratch.clear();
    }
};

struct SpriteUiSdlTexture {
    SDL_GPUTexture* texture = nullptr;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    SdlUiSourceAtlas::Placement atlas{};

    bool is_atlased() const noexcept { return atlas.active(); }
};

/** At most `max_rects` pairwise disjoint pixel rects; an overflow joins the cheapest pair. */
struct UiOverlayDirtyRects {
    static constexpr std::size_t max_rects = 4;
    std::array<UiScissorRect, max_rects> rects{};
    std::size_t count = 0;

    void clear() noexcept { count = 0; }

    [[nodiscard]] bool overlaps(const detail::UiPixelBox& box) const noexcept {
        if (box.empty())
            return false;
        for (std::size_t i = 0; i < count; ++i) {
            const UiScissorRect& r = rects[i];
            if (box.left < r.left + r.width && r.left < box.right && box.top < r.top + r.height &&
                r.top < box.bottom)
                return true;
        }
        return false;
    }

    [[nodiscard]] std::int64_t total_area() const noexcept {
        std::int64_t sum = 0;
        for (std::size_t i = 0; i < count; ++i)
            sum += area(rects[i]);
        return sum;
    }

    static bool overlaps_or_touches(const UiScissorRect& a, const UiScissorRect& b) noexcept {
        return a.left <= b.left + b.width && b.left <= a.left + a.width &&
               a.top <= b.top + b.height && b.top <= a.top + a.height;
    }

    static UiScissorRect union_rect(const UiScissorRect& a, const UiScissorRect& b) noexcept {
        const int left = std::min(a.left, b.left);
        const int top = std::min(a.top, b.top);
        const int right = std::max(a.left + a.width, b.left + b.width);
        const int bottom = std::max(a.top + a.height, b.top + b.height);
        return UiScissorRect{left, top, right - left, bottom - top};
    }

    static std::int64_t area(const UiScissorRect& r) noexcept {
        return static_cast<std::int64_t>(r.width) * static_cast<std::int64_t>(r.height);
    }

    void add(UiScissorRect r) noexcept {
        if (r.width <= 0 || r.height <= 0)
            return;
        bool merged = true;
        while (merged) {
            merged = false;
            for (std::size_t i = 0; i < count; ++i) {
                if (overlaps_or_touches(rects[i], r)) {
                    r = union_rect(rects[i], r);
                    rects[i] = rects[count - 1];
                    --count;
                    merged = true;
                    break;
                }
            }
        }
        if (count < max_rects) {
            rects[count++] = r;
            return;
        }
        std::array<UiScissorRect, max_rects + 1> candidates{};
        for (std::size_t i = 0; i < max_rects; ++i)
            candidates[i] = rects[i];
        candidates[max_rects] = r;
        std::size_t best_a = 0;
        std::size_t best_b = 1;
        std::int64_t best_cost = std::numeric_limits<std::int64_t>::max();
        for (std::size_t i = 0; i < max_rects + 1; ++i) {
            for (std::size_t j = i + 1; j < max_rects + 1; ++j) {
                const UiScissorRect u = union_rect(candidates[i], candidates[j]);
                const std::int64_t cost = area(u) - area(candidates[i]) - area(candidates[j]);
                if (cost < best_cost) {
                    best_cost = cost;
                    best_a = i;
                    best_b = j;
                }
            }
        }
        const UiScissorRect combined = union_rect(candidates[best_a], candidates[best_b]);
        count = 0;
        for (std::size_t i = 0; i < max_rects + 1; ++i) {
            if (i != best_a && i != best_b)
                rects[count++] = candidates[i];
        }
        add(combined);
    }
};

struct SpriteUiOverlaySnapshot {
    struct DrawMeta {
        std::uint64_t hash = 0;
        detail::UiPixelBox box{};
        bool has_box = false;
    };
    bool valid = false;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t layer_count = 0;
    std::size_t prefix_end = 0;
    bool skip_backdrops = false;
    std::vector<UiRenderVertex> vertices;
    std::vector<std::uint32_t> indices;
    std::vector<UiRenderDraw> draws;
    std::vector<DrawMeta> draw_meta;
    std::vector<UiLayerComposite> composites;
    std::vector<std::uint64_t> composite_hashes;
    std::vector<detail::UiPixelBox> composite_boxes;
    std::vector<UiRenderOperation> operations;
    std::vector<UiBoundedLayer> bounded_layers;

    void clear() noexcept {
        valid = false;
        width = 0;
        height = 0;
        layer_count = 0;
        prefix_end = 0;
        skip_backdrops = false;
        vertices.clear();
        indices.clear();
        draws.clear();
        draw_meta.clear();
        composites.clear();
        composite_hashes.clear();
        composite_boxes.clear();
        operations.clear();
        bounded_layers.clear();
    }
};

namespace detail {

inline std::uint64_t ui_overlay_hash_mix(std::uint64_t h, std::uint64_t v) noexcept {
    h ^= v + 0x9e3779b97f4a7c15ull + (h << 6) + (h >> 2);
    return h;
}

inline std::uint64_t ui_overlay_hash_vertex(std::uint64_t h, const UiRenderVertex& v) noexcept {
    static_assert(sizeof(UiRenderVertex) == 20);
    static_assert(std::is_trivially_copyable_v<UiRenderVertex>);
    std::array<std::uint32_t, 5> words{};
    std::memcpy(words.data(), &v, sizeof(UiRenderVertex));
    for (const std::uint32_t w : words)
        h = ui_overlay_hash_mix(h, w);
    return h;
}

inline SpriteUiOverlaySnapshot::DrawMeta
ui_overlay_draw_meta(const UiRenderFrame& frame, const UiRenderDraw& draw) noexcept {
    SpriteUiOverlaySnapshot::DrawMeta meta{};
    std::uint64_t h = 0xcbf29ce484222325ull;
    // Omit draw.layer so non-zero layer draws match across layer-id shifts when another layer is
    // added or removed.
    h = ui_overlay_hash_mix(h, draw.texture_id);
    h = ui_overlay_hash_mix(
        h, (static_cast<std::uint64_t>(static_cast<std::uint32_t>(draw.scissor_x)) << 32) |
               static_cast<std::uint32_t>(draw.scissor_y));
    h = ui_overlay_hash_mix(
        h, (static_cast<std::uint64_t>(draw.scissor_width) << 32) | draw.scissor_height);
    h = ui_overlay_hash_mix(
        h, (static_cast<std::uint64_t>(draw.index_count) << 1) | (draw.nearest_sampling ? 1u : 0u));
    if (draw.first_index <= frame.indices.size() &&
        draw.index_count <= frame.indices.size() - draw.first_index) {
        for (std::uint32_t k = 0; k < draw.index_count; ++k) {
            const std::uint32_t vi = frame.indices[draw.first_index + k];
            if (vi >= frame.vertices.size()) {
                meta.has_box = false;
                meta.hash = h;
                return meta;
            }
            h = ui_overlay_hash_vertex(h, frame.vertices[vi]);
        }
        if (draw.layer == 0) {
            if (const auto box = ui_draw_clipped_box(frame, draw)) {
                meta.box = *box;
                meta.has_box = true;
            }
        }
    }
    meta.hash = h;
    return meta;
}

inline bool ui_overlay_draws_equal(const std::vector<UiRenderVertex>& av,
                                   const std::vector<std::uint32_t>& ai, const UiRenderDraw& a,
                                   const std::vector<UiRenderVertex>& bv,
                                   const std::vector<std::uint32_t>& bi, const UiRenderDraw& b,
                                   bool match_layer = true) noexcept {
    if ((match_layer && a.layer != b.layer) || a.texture_id != b.texture_id ||
        a.scissor_x != b.scissor_x || a.scissor_y != b.scissor_y ||
        a.scissor_width != b.scissor_width || a.scissor_height != b.scissor_height ||
        a.nearest_sampling != b.nearest_sampling || a.index_count != b.index_count)
        return false;
    if (a.first_index > ai.size() || a.index_count > ai.size() - a.first_index ||
        b.first_index > bi.size() || b.index_count > bi.size() - b.first_index)
        return false;
    for (std::uint32_t k = 0; k < a.index_count; ++k) {
        const std::uint32_t via = ai[a.first_index + k];
        const std::uint32_t vib = bi[b.first_index + k];
        if (via >= av.size() || vib >= bv.size())
            return false;
        if (std::memcmp(&av[via], &bv[vib], sizeof(UiRenderVertex)) != 0)
            return false;
    }
    return true;
}

inline std::uint64_t ui_overlay_hash_float(std::uint64_t h, float value) noexcept {
    std::uint32_t bits = 0;
    std::memcpy(&bits, &value, sizeof(bits));
    return ui_overlay_hash_mix(h, bits);
}

inline std::pair<std::uint64_t, UiPixelBox>
ui_overlay_composite_meta(const UiRenderFrame& frame, const UiLayerComposite& c) noexcept {
    std::uint64_t h = 0x84222325cbf29ce4ull;
    // Hash destination==0 vs non-zero rather than raw layer IDs so layer-id shifts stay stable.
    h = ui_overlay_hash_mix(h, c.destination == 0 ? 0u : 1u);
    h = ui_overlay_hash_mix(
        h, (static_cast<std::uint64_t>(static_cast<std::uint32_t>(c.left)) << 32) |
               static_cast<std::uint32_t>(c.top));
    h = ui_overlay_hash_mix(h, (static_cast<std::uint64_t>(c.width) << 32) | c.height);
    h = ui_overlay_hash_mix(
        h, (static_cast<std::uint64_t>(c.index_count) << 4) | static_cast<std::uint64_t>(c.blend));
    h = ui_overlay_hash_mix(h, c.filters.size());
    for (const UiFilter& f : c.filters) {
        h = ui_overlay_hash_mix(h, static_cast<std::uint64_t>(f.kind));
        h = ui_overlay_hash_float(h, f.sigma);
        h = ui_overlay_hash_float(h, f.offset_x);
        h = ui_overlay_hash_float(h, f.offset_y);
        for (const float v : f.matrix)
            h = ui_overlay_hash_float(h, v);
        for (const float v : f.offset)
            h = ui_overlay_hash_float(h, v);
        for (const float v : f.color)
            h = ui_overlay_hash_float(h, v);
    }
    if (c.first_index <= frame.indices.size() &&
        c.index_count <= frame.indices.size() - c.first_index) {
        for (std::uint32_t k = 0; k < c.index_count; ++k) {
            const std::uint32_t vi = frame.indices[c.first_index + k];
            if (vi < frame.vertices.size())
                h = ui_overlay_hash_vertex(h, frame.vertices[vi]);
        }
    }
    const int fw = static_cast<int>(frame.width);
    const int fh = static_cast<int>(frame.height);
    int left = std::clamp(c.left, 0, fw);
    int top = std::clamp(c.top, 0, fh);
    int right = std::clamp(c.left + static_cast<int>(c.width), 0, fw);
    int bottom = std::clamp(c.top + static_cast<int>(c.height), 0, fh);
    if (c.index_count > 0) {
        if (const auto vbox = ui_indexed_vertex_box(frame, c.first_index, c.index_count)) {
            if (!vbox->empty()) {
                if (right <= left || bottom <= top) {
                    left = vbox->left;
                    top = vbox->top;
                    right = vbox->right;
                    bottom = vbox->bottom;
                } else {
                    left = std::min(left, vbox->left);
                    top = std::min(top, vbox->top);
                    right = std::max(right, vbox->right);
                    bottom = std::max(bottom, vbox->bottom);
                }
            }
        }
    }
    if (right > left && bottom > top) {
        left = std::max(0, left - 1);
        top = std::max(0, top - 1);
        right = std::min(fw, right + 1);
        bottom = std::min(fh, bottom + 1);
    }
    return {h, UiPixelBox{left, top, right, bottom}};
}

inline bool ui_overlay_composites_equal(const std::vector<UiRenderVertex>& av,
                                        const std::vector<std::uint32_t>& ai,
                                        const UiLayerComposite& a,
                                        const std::vector<UiRenderVertex>& bv,
                                        const std::vector<std::uint32_t>& bi,
                                        const UiLayerComposite& b,
                                        bool match_layers = true) noexcept {
    if (match_layers ? (a.source != b.source || a.destination != b.destination)
                     : ((a.destination == 0) != (b.destination == 0)))
        return false;
    if (a.left != b.left || a.top != b.top || a.width != b.width || a.height != b.height ||
        a.blend != b.blend || a.index_count != b.index_count || a.filters != b.filters)
        return false;
    if (a.first_index > ai.size() || a.index_count > ai.size() - a.first_index ||
        b.first_index > bi.size() || b.index_count > bi.size() - b.first_index)
        return false;
    for (std::uint32_t k = 0; k < a.index_count; ++k) {
        const std::uint32_t via = ai[a.first_index + k];
        const std::uint32_t vib = bi[b.first_index + k];
        if (via >= av.size() || vib >= bv.size())
            return false;
        if (std::memcmp(&av[via], &bv[vib], sizeof(UiRenderVertex)) != 0)
            return false;
    }
    return true;
}

/**
 * What a changed frame repaints of the retained overlay: nothing, the disjoint `dirty_rects`,
 * or all of it.
 */
struct UiOverlayPartialPlan {
    enum class Status { fallback_full, unchanged, partial };
    Status status = Status::fallback_full;
    UiOverlayDirtyRects dirty_rects;
};

struct UiOverlayLayerSummary {
    struct NestedRef {
        std::uint32_t composite_index = 0;
        std::uint32_t draws_before = 0;
    };
    struct LayerInfo {
        PixelViewport rect{};
        std::vector<std::uint32_t> draws;
        std::vector<NestedRef> nested_composites;
        std::uint32_t reset_count = 0;
        bool has_nested = false;
    };
    struct Item {
        bool is_composite = false;
        std::uint32_t index = 0;
    };
    std::vector<LayerInfo> layers;
    std::vector<std::uint64_t> full_comp_hashes;
    std::vector<std::uint32_t> comp_source_draw_count;
    std::vector<std::uint32_t> comp_source_nested_count;
    std::vector<Item> layer0_items;
    bool valid = false;
};

inline UiOverlayLayerSummary build_ui_overlay_layer_summary(
    std::uint32_t width, std::uint32_t height, std::uint32_t layer_count, std::size_t prefix_end,
    const std::vector<UiRenderDraw>& draws,
    const std::vector<SpriteUiOverlaySnapshot::DrawMeta>& draw_meta,
    const std::vector<UiLayerComposite>& composites, const std::vector<std::uint64_t>& comp_hashes,
    const std::vector<UiRenderOperation>& operations,
    const std::vector<UiBoundedLayer>& bounded_layers) {
    UiOverlayLayerSummary sum{};
    if (draw_meta.size() != draws.size() || comp_hashes.size() != composites.size() ||
        prefix_end > draws.size())
        return sum;
    sum.layers.resize(static_cast<std::size_t>(layer_count) + 1u);
    const PixelViewport full_rect{0, 0, static_cast<std::int32_t>(width),
                                  static_cast<std::int32_t>(height)};
    for (auto& layer : sum.layers)
        layer.rect = full_rect;
    for (const UiBoundedLayer& b : bounded_layers) {
        if (b.id < sum.layers.size())
            sum.layers[b.id].rect = b.rect;
    }
    sum.full_comp_hashes.assign(composites.size(), 0);
    sum.comp_source_draw_count.assign(composites.size(), 0);
    sum.comp_source_nested_count.assign(composites.size(), 0);

    std::size_t cursor = prefix_end;
    const auto consume_draws = [&](std::size_t end) -> bool {
        if (end < cursor || end > draws.size())
            return false;
        for (std::size_t di = cursor; di < end; ++di) {
            const std::uint32_t lid = draws[di].layer;
            if (lid == 0) {
                sum.layer0_items.push_back({false, static_cast<std::uint32_t>(di)});
            } else if (lid < sum.layers.size()) {
                sum.layers[lid].draws.push_back(static_cast<std::uint32_t>(di));
            } else {
                return false;
            }
        }
        cursor = end;
        return true;
    };
    for (const UiRenderOperation& op : operations) {
        const std::size_t op_end =
            std::max(prefix_end, static_cast<std::size_t>(op.before_draw));
        if (!consume_draws(op_end))
            return sum;
        if (op.kind == UiRenderOperation::Kind::ResetLayer) {
            if (op.index > 0 && op.index < sum.layers.size()) {
                if (++sum.layers[op.index].reset_count > 1u)
                    return sum;
            }
        } else if (op.kind == UiRenderOperation::Kind::Composite) {
            if (op.index >= composites.size())
                return sum;
            const UiLayerComposite& comp = composites[op.index];
            if (comp.reads_layer(0))
                return sum;
            if (comp.source == 0 || comp.source >= sum.layers.size() ||
                comp.destination >= sum.layers.size())
                return sum;
            const auto& src_layer = sum.layers[comp.source];
            const auto draw_count = static_cast<std::uint32_t>(src_layer.draws.size());
            const auto nested_count =
                static_cast<std::uint32_t>(src_layer.nested_composites.size());
            sum.comp_source_draw_count[op.index] = draw_count;
            sum.comp_source_nested_count[op.index] = nested_count;

            std::uint64_t h = comp_hashes[op.index];
            h = ui_overlay_hash_mix(
                h, (static_cast<std::uint64_t>(static_cast<std::uint32_t>(src_layer.rect.x))
                    << 32) |
                       static_cast<std::uint32_t>(src_layer.rect.y));
            h = ui_overlay_hash_mix(
                h, (static_cast<std::uint64_t>(static_cast<std::uint32_t>(src_layer.rect.width))
                    << 32) |
                       static_cast<std::uint32_t>(src_layer.rect.height));
            h = ui_overlay_hash_mix(h, draw_count);
            for (std::uint32_t k = 0; k < draw_count; ++k)
                h = ui_overlay_hash_mix(h, draw_meta[src_layer.draws[k]].hash);
            h = ui_overlay_hash_mix(h, nested_count);
            for (std::uint32_t m = 0; m < nested_count; ++m) {
                const auto& ref = src_layer.nested_composites[m];
                h = ui_overlay_hash_mix(h, ref.draws_before);
                h = ui_overlay_hash_mix(h, sum.full_comp_hashes[ref.composite_index]);
            }
            sum.full_comp_hashes[op.index] = h;

            if (comp.destination == 0) {
                sum.layer0_items.push_back({true, op.index});
            } else {
                auto& dst_layer = sum.layers[comp.destination];
                dst_layer.has_nested = true;
                dst_layer.nested_composites.push_back(
                    {op.index, static_cast<std::uint32_t>(dst_layer.draws.size())});
            }
        }
    }
    if (!consume_draws(draws.size()))
        return sum;
    sum.valid = true;
    return sum;
}

inline UiOverlayPartialPlan compute_ui_overlay_partial_plan(
    const SpriteUiOverlaySnapshot& prev, const UiRenderFrame& frame, std::size_t prefix_end,
    bool skip_backdrops, const std::vector<SpriteUiOverlaySnapshot::DrawMeta>& curr_draw_meta,
    const std::vector<std::uint64_t>& curr_comp_hashes,
    const std::vector<UiPixelBox>& curr_comp_boxes) {
    UiOverlayPartialPlan plan{};
    if (!prev.valid || prev.width != frame.width || prev.height != frame.height ||
        prev.prefix_end != prefix_end || prev.skip_backdrops != skip_backdrops ||
        (!frame.backdrops.empty() && !skip_backdrops) ||
        frame.composite_first_index + 6u > frame.indices.size()) {
        return plan;
    }

    const UiOverlayLayerSummary prev_sum = build_ui_overlay_layer_summary(
        prev.width, prev.height, prev.layer_count, prev.prefix_end, prev.draws, prev.draw_meta,
        prev.composites, prev.composite_hashes, prev.operations, prev.bounded_layers);
    const UiOverlayLayerSummary curr_sum = build_ui_overlay_layer_summary(
        frame.width, frame.height, frame.layer_count, prefix_end, frame.draws, curr_draw_meta,
        frame.composites, curr_comp_hashes, frame.operations, frame.bounded_layers);
    if (!prev_sum.valid || !curr_sum.valid)
        return plan;

    const auto draw_eq = [&](std::size_t pi, std::size_t ci, bool match_layer) noexcept {
        return prev.draw_meta[pi].hash == curr_draw_meta[ci].hash &&
               ui_overlay_draws_equal(prev.vertices, prev.indices, prev.draws[pi], frame.vertices,
                                      frame.indices, frame.draws[ci], match_layer);
    };
    const auto comp_eq = [&](const auto& self, std::uint32_t pci, std::uint32_t cci) -> bool {
        if (prev_sum.full_comp_hashes[pci] != curr_sum.full_comp_hashes[cci])
            return false;
        if (!ui_overlay_composites_equal(prev.vertices, prev.indices, prev.composites[pci],
                                         frame.vertices, frame.indices, frame.composites[cci],
                                         false))
            return false;
        const auto& p_layer = prev_sum.layers[prev.composites[pci].source];
        const auto& c_layer = curr_sum.layers[frame.composites[cci].source];
        if (p_layer.rect != c_layer.rect)
            return false;
        const std::uint32_t p_dc = prev_sum.comp_source_draw_count[pci];
        const std::uint32_t c_dc = curr_sum.comp_source_draw_count[cci];
        if (p_dc != c_dc)
            return false;
        for (std::uint32_t k = 0; k < p_dc; ++k) {
            if (!draw_eq(p_layer.draws[k], c_layer.draws[k], false))
                return false;
        }
        const std::uint32_t p_nc = prev_sum.comp_source_nested_count[pci];
        const std::uint32_t c_nc = curr_sum.comp_source_nested_count[cci];
        if (p_nc != c_nc)
            return false;
        for (std::uint32_t m = 0; m < p_nc; ++m) {
            if (p_layer.nested_composites[m].draws_before !=
                c_layer.nested_composites[m].draws_before)
                return false;
            if (!self(self, p_layer.nested_composites[m].composite_index,
                      c_layer.nested_composites[m].composite_index))
                return false;
        }
        return true;
    };

    const auto& prev_items = prev_sum.layer0_items;
    const auto& curr_items = curr_sum.layer0_items;
    const auto item_eq = [&](std::size_t pi, std::size_t ci) -> bool {
        if (prev_items[pi].is_composite != curr_items[ci].is_composite)
            return false;
        if (!prev_items[pi].is_composite)
            return draw_eq(prev_items[pi].index, curr_items[ci].index, true);
        return comp_eq(comp_eq, prev_items[pi].index, curr_items[ci].index);
    };

    // Each changed item dirties its own box, a pixel wider on every side, so changes far apart
    // stay separate rects instead of one box spanning the frame between them.
    const int fw = static_cast<int>(frame.width);
    const int fh = static_cast<int>(frame.height);
    UiOverlayDirtyRects dirty;
    const auto include_dirty = [&](const UiPixelBox& box) noexcept {
        if (box.empty())
            return;
        const int left = std::max(0, box.left - 1);
        const int top = std::max(0, box.top - 1);
        dirty.add(UiScissorRect{left, top, std::min(fw, box.right + 1) - left,
                                std::min(fh, box.bottom + 1) - top});
    };
    const auto mark_prev_changed = [&](std::size_t pi) noexcept -> bool {
        const auto& item = prev_items[pi];
        if (!item.is_composite) {
            if (!prev.draw_meta[item.index].has_box)
                return false;
            include_dirty(prev.draw_meta[item.index].box);
            return true;
        }
        const UiLayerComposite& comp = prev.composites[item.index];
        if (prev_sum.layers[comp.source].has_nested)
            return false;
        if (comp.index_count > 0) {
            if (item.index >= prev.composite_boxes.size())
                return false;
            include_dirty(prev.composite_boxes[item.index]);
        }
        return true;
    };
    const auto mark_curr_changed = [&](std::size_t ci) noexcept -> bool {
        const auto& item = curr_items[ci];
        if (!item.is_composite) {
            if (!curr_draw_meta[item.index].has_box)
                return false;
            include_dirty(curr_draw_meta[item.index].box);
            return true;
        }
        const UiLayerComposite& comp = frame.composites[item.index];
        if (curr_sum.layers[comp.source].has_nested)
            return false;
        if (comp.index_count > 0) {
            if (item.index >= curr_comp_boxes.size())
                return false;
            include_dirty(curr_comp_boxes[item.index]);
        }
        return true;
    };

    std::size_t ps = 0;
    std::size_t cs = 0;
    std::size_t pe = prev_items.size();
    std::size_t ce = curr_items.size();
    while (ps < pe && cs < ce && item_eq(ps, cs)) {
        ++ps;
        ++cs;
    }
    while (pe > ps && ce > cs && item_eq(pe - 1, ce - 1)) {
        --pe;
        --ce;
    }

    if (ps < pe || cs < ce) {
        constexpr std::size_t max_lookahead = 64;
        std::size_t i = ps;
        std::size_t j = cs;
        while (i < pe && j < ce) {
            if (item_eq(i, j)) {
                ++i;
                ++j;
                continue;
            }
            const std::size_t j_limit = std::min(ce, j + max_lookahead);
            std::size_t match_j = ce;
            for (std::size_t probe = j + 1; probe < j_limit; ++probe) {
                if (item_eq(i, probe)) {
                    match_j = probe;
                    break;
                }
            }
            const std::size_t i_limit = std::min(pe, i + max_lookahead);
            std::size_t match_i = pe;
            for (std::size_t probe = i + 1; probe < i_limit; ++probe) {
                if (item_eq(probe, j)) {
                    match_i = probe;
                    break;
                }
            }
            if (match_j < ce && (match_i == pe || (match_j - j) <= (match_i - i))) {
                for (std::size_t k = j; k < match_j; ++k) {
                    if (!mark_curr_changed(k))
                        return plan;
                }
                j = match_j;
            } else if (match_i < pe) {
                for (std::size_t k = i; k < match_i; ++k) {
                    if (!mark_prev_changed(k))
                        return plan;
                }
                i = match_i;
            } else {
                if (!mark_prev_changed(i) || !mark_curr_changed(j))
                    return plan;
                ++i;
                ++j;
            }
        }
        for (; i < pe; ++i) {
            if (!mark_prev_changed(i))
                return plan;
        }
        for (; j < ce; ++j) {
            if (!mark_curr_changed(j))
                return plan;
        }
    }

    if (dirty.count == 0) {
        plan.status = UiOverlayPartialPlan::Status::unchanged;
        return plan;
    }
    const std::int64_t viewport_area =
        static_cast<std::int64_t>(frame.width) * static_cast<std::int64_t>(frame.height);
    if (viewport_area == 0 || dirty.total_area() * 4 >= viewport_area)
        return plan;

    plan.status = UiOverlayPartialPlan::Status::partial;
    plan.dirty_rects = dirty;
    return plan;
}

} // namespace detail

struct SpriteUiSdlResources {
    UiBackdropSdlResources backdrop;
    UiFilterSdlResources filters;
    SdlUiSourceAtlas source_atlas;
    // The draws' pipelines in the target's format, at the layer's sample count.
    SDL_GPUGraphicsPipeline* color_pipeline = nullptr;
    SDL_GPUGraphicsPipeline* texture_pipeline = nullptr;
    // A layered consumer's single-sample texture & color pipelines in the target's
    // format; a direct consumer's `texture_pipeline`/`color_pipeline` already are those.
    SDL_GPUGraphicsPipeline* composite_pipeline = nullptr;
    SDL_GPUGraphicsPipeline* color_composite_pipeline = nullptr;
    SDL_GPUGraphicsPipeline* opaque_target_pipeline = nullptr;
    SDL_GPUGraphicsPipeline* clear_color_pipeline = nullptr;
    UiMultiplyPipelines<SDL_GPUGraphicsPipeline*> multiply_pipelines{};
    SDL_GPUSampler* sampler = nullptr;
    SDL_GPUSampler* nearest_sampler = nullptr;
    SDL_GPUBuffer* vertices = nullptr;
    SDL_GPUBuffer* indices = nullptr;
    SDL_GPUBuffer* clear_vertices = nullptr;
    SDL_GPUBuffer* clear_indices = nullptr;
    SpriteUiSdlLayer layer;
    UiFilterSdlResources::Texture overlay;
    UiOverlayDirtyRects overlay_dirty_rects;
    SpriteUiOverlaySnapshot prev_overlay;
    std::size_t overlay_prefix_end = 0;
    bool overlay_valid = false;
    bool overlay_skip_backdrops = false;
    UiTargetProfile profile{"sdl_gpu"};
    std::unordered_map<std::uint64_t, UiCachedTexture<SpriteUiSdlTexture>> textures;
    std::unique_ptr<GpuBufferUploadBatch> uploads;
    std::vector<UiRenderVertex> remapped_vertices;
    std::vector<std::uint8_t> vertex_remapped;
    std::vector<std::uint32_t> layer_remaining_uses;
    std::uint32_t vertex_capacity = 0;
    std::uint32_t index_capacity = 0;
    bool geometry_uploaded = false;
};

/** The single-sample texture pipeline in the target's format. */
inline SDL_GPUGraphicsPipeline* sprite_ui_sdl_gpu_target_pipeline(const SpriteUiSdlResources& ui) {
    return ui.composite_pipeline ? ui.composite_pipeline : ui.texture_pipeline;
}

inline SDL_GPUGraphicsPipeline*
sprite_ui_sdl_gpu_color_target_pipeline(const SpriteUiSdlResources& ui) {
    return ui.color_composite_pipeline ? ui.color_composite_pipeline : ui.color_pipeline;
}

struct SpriteUiSdlGpuProfileHooks {
    void* context = nullptr;
    bool (*begin_span)(void* context, SDL_GPUCommandBuffer* command, const char* name,
                       std::uint32_t* out_end_index) = nullptr;
    void (*end_span)(void* context, SDL_GPUCommandBuffer* command,
                     std::uint32_t end_index) = nullptr;
};

namespace detail {

struct ScopedUiGpuSpan {
    const SpriteUiSdlGpuProfileHooks* hooks = nullptr;
    SDL_GPUCommandBuffer* command = nullptr;
    std::uint32_t end_index = 0;
    bool active = false;

    ScopedUiGpuSpan(const SpriteUiSdlGpuProfileHooks* h, SDL_GPUCommandBuffer* cmd,
                    const char* name)
        : hooks(h), command(cmd) {
        if (hooks && hooks->begin_span)
            active = hooks->begin_span(hooks->context, command, name, &end_index);
    }
    ~ScopedUiGpuSpan() {
        if (active && hooks && hooks->end_span && std::uncaught_exceptions() == 0)
            hooks->end_span(hooks->context, command, end_index);
    }
    ScopedUiGpuSpan(const ScopedUiGpuSpan&) = delete;
    ScopedUiGpuSpan& operator=(const ScopedUiGpuSpan&) = delete;
};

} // namespace detail

struct SpriteUiSdlCpuSample {
    double resources_ms = 0, geometry_upload_ms = 0, texture_upload_ms = 0;
    double upload_batch_ms = 0, record_ms = 0;
    std::size_t geometry_buffers_created = 0, pipelines_created = 0;
    std::size_t textures_created = 0, textures_released = 0, texture_bytes = 0;
    std::size_t vertex_bytes = 0, index_bytes = 0, draws = 0, segments = 0;
    std::size_t pool_hits = 0, pool_misses = 0, pool_evictions = 0, pool_bytes = 0;
};

enum class SpriteUiSdlShader {
    color_fragment,
    texture_fragment,
    vertex,
};

inline OwnedSdlShader create_sprite_ui_sdl_gpu_shader(SDL_GPUDevice* device,
                                                      SpriteUiSdlShader shader_kind) {
    const unsigned char* spirv = nullptr;
    std::size_t spirv_size = 0;
    const unsigned char* dxil = nullptr;
    std::size_t dxil_size = 0;
    const unsigned char* msl = nullptr;
    std::size_t msl_size = 0;
    SDL_GPUShaderStage stage = SDL_GPU_SHADERSTAGE_FRAGMENT;
    Uint32 samplers = 0;
    Uint32 uniforms = 0;
    switch (shader_kind) {
    case SpriteUiSdlShader::color_fragment:
        spirv = shader_frag_color_spirv;
        spirv_size = sizeof(shader_frag_color_spirv);
        dxil = shader_frag_color_dxil;
        dxil_size = sizeof(shader_frag_color_dxil);
        msl = shader_frag_color_msl;
        msl_size = sizeof(shader_frag_color_msl);
        break;
    case SpriteUiSdlShader::texture_fragment:
        spirv = shader_frag_texture_spirv;
        spirv_size = sizeof(shader_frag_texture_spirv);
        dxil = shader_frag_texture_dxil;
        dxil_size = sizeof(shader_frag_texture_dxil);
        msl = shader_frag_texture_msl;
        msl_size = sizeof(shader_frag_texture_msl);
        samplers = 1;
        break;
    case SpriteUiSdlShader::vertex:
        spirv = shader_vert_spirv;
        spirv_size = sizeof(shader_vert_spirv);
        dxil = shader_vert_dxil;
        dxil_size = sizeof(shader_vert_dxil);
        msl = shader_vert_msl;
        msl_size = sizeof(shader_vert_msl);
        stage = SDL_GPU_SHADERSTAGE_VERTEX;
        uniforms = 2;
        break;
    }

    SDL_GPUShaderFormat format = SDL_GPU_SHADERFORMAT_INVALID;
    const void* data = nullptr;
    std::size_t size = 0;
    const char* entrypoint = nullptr;
    const SDL_GPUShaderFormat supported = SDL_GetGPUShaderFormats(device);
    if (supported & SDL_GPU_SHADERFORMAT_SPIRV) {
        format = SDL_GPU_SHADERFORMAT_SPIRV;
        data = spirv;
        size = spirv_size;
        entrypoint = "main";
    } else if (supported & SDL_GPU_SHADERFORMAT_DXIL) {
        format = SDL_GPU_SHADERFORMAT_DXIL;
        data = dxil;
        size = dxil_size;
        entrypoint = "main";
    } else if (supported & SDL_GPU_SHADERFORMAT_MSL) {
        format = SDL_GPU_SHADERFORMAT_MSL;
        data = msl;
        size = msl_size;
        entrypoint = "main0";
    } else {
        gpu_error("No supported SDL_GPU UI shader format");
    }
    SDL_GPUShaderCreateInfo info{};
    info.code = static_cast<const Uint8*>(data);
    info.code_size = size;
    info.entrypoint = entrypoint;
    info.format = format;
    info.stage = stage;
    info.num_samplers = samplers;
    info.num_uniform_buffers = uniforms;
    SDL_GPUShader* shader = SDL_CreateGPUShader(device, &info);
    if (!shader)
        gpu_error("SDL_CreateGPUShader UI");
    return {shader, {device}};
}

inline SDL_GPUGraphicsPipeline*
create_sprite_ui_sdl_gpu_pipeline(SDL_GPUDevice* device, const OwnedSdlShader& vertex,
                                  SDL_GPUShader* fragment, SDL_GPUTextureFormat format,
                                  SDL_GPUSampleCount samples,
                                  const BlendFactors& factors = ui_source_over,
                                  bool enable_blend = true) {
    SDL_GPUColorTargetDescription target{};
    target.format = format;
    target.blend_state = enable_blend ? blend_state_from(factors) : SDL_GPUColorTargetBlendState{};

    const std::array<SDL_GPUVertexAttribute, 3> attributes{
        SDL_GPUVertexAttribute{0, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2,
                               static_cast<Uint32>(offsetof(UiRenderVertex, x))},
        SDL_GPUVertexAttribute{1, 0, SDL_GPU_VERTEXELEMENTFORMAT_UBYTE4_NORM,
                               static_cast<Uint32>(offsetof(UiRenderVertex, red))},
        SDL_GPUVertexAttribute{2, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2,
                               static_cast<Uint32>(offsetof(UiRenderVertex, u))},
    };
    const SDL_GPUVertexBufferDescription vertex_buffer{0, sizeof(UiRenderVertex),
                                                       SDL_GPU_VERTEXINPUTRATE_VERTEX, 0};
    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vertex.get();
    info.fragment_shader = fragment;
    info.vertex_input_state = SDL_GPUVertexInputState{&vertex_buffer, 1, attributes.data(),
                                                      static_cast<Uint32>(attributes.size())};
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.multisample_state.sample_count = samples;
    info.target_info.color_target_descriptions = &target;
    info.target_info.num_color_targets = 1;
    SDL_GPUGraphicsPipeline* pipeline = create_sdl_gpu_graphics_pipeline(device, vertex, &info);
    if (!pipeline)
        gpu_error("SDL_CreateGPUGraphicsPipeline UI");
    return pipeline;
}

/**
 * The page UI's layer sample count on `device` for a target in `format`
 * (`FrameOptions::page_ui_sample_count`): a count the device cannot render that format at
 * refuses rather than drawing aliased edges.
 */
inline std::optional<SDL_GPUSampleCount>
sprite_ui_sdl_gpu_layer_samples(SDL_GPUDevice* device, SDL_GPUTextureFormat format,
                                std::optional<std::uint32_t> samples) {
    if (!samples)
        return std::nullopt;
    const SDL_GPUSampleCount count = gpu_sample_count_from(*samples);
    if (!SDL_GPUTextureSupportsSampleCount(device, format, count))
        throw std::runtime_error("This SDL_GPU device cannot antialias the page UI: its target "
                                 "format has no " +
                                 std::to_string(*samples) + "x sampling.");
    return count;
}

inline void create_sprite_ui_sdl_gpu_resources(SDL_GPUDevice* device, SDL_GPUTextureFormat format,
                                               SpriteUiSdlResources& ui,
                                               std::optional<SDL_GPUSampleCount> layer_samples) {
    if (ui.color_pipeline)
        return;
    const OwnedSdlShader vertex =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::vertex);
    const OwnedSdlShader color =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::color_fragment);
    const OwnedSdlShader texture =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::texture_fragment);
    const SDL_GPUSampleCount draw_samples = layer_samples.value_or(SDL_GPU_SAMPLECOUNT_1);
    ui.color_pipeline =
        create_sprite_ui_sdl_gpu_pipeline(device, vertex, color.get(), format, draw_samples);
    ui.texture_pipeline =
        create_sprite_ui_sdl_gpu_pipeline(device, vertex, texture.get(), format, draw_samples);
    ui.opaque_target_pipeline = create_sprite_ui_sdl_gpu_pipeline(
        device, vertex, texture.get(), format, SDL_GPU_SAMPLECOUNT_1, ui_source_over, false);
    ui.clear_color_pipeline = create_sprite_ui_sdl_gpu_pipeline(
        device, vertex, color.get(), format, SDL_GPU_SAMPLECOUNT_1, ui_source_over, false);
    if (layer_samples) {
        ui.composite_pipeline = create_sprite_ui_sdl_gpu_pipeline(device, vertex, texture.get(),
                                                                  format, SDL_GPU_SAMPLECOUNT_1);
        ui.color_composite_pipeline = create_sprite_ui_sdl_gpu_pipeline(
            device, vertex, color.get(), format, SDL_GPU_SAMPLECOUNT_1);
    }

    SDL_GPUSamplerCreateInfo sampler{};
    sampler.min_filter = SDL_GPU_FILTER_LINEAR;
    sampler.mag_filter = SDL_GPU_FILTER_LINEAR;
    sampler.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_NEAREST;
    sampler.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    sampler.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    sampler.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    ui.sampler = SDL_CreateGPUSampler(device, &sampler);
    if (!ui.sampler)
        gpu_error("SDL_CreateGPUSampler UI");
    sampler.min_filter = SDL_GPU_FILTER_NEAREST;
    sampler.mag_filter = SDL_GPU_FILTER_NEAREST;
    ui.nearest_sampler = SDL_CreateGPUSampler(device, &sampler);
    if (!ui.nearest_sampler)
        gpu_error("SDL_CreateGPUSampler UI nearest");
}

inline void ensure_sprite_ui_sdl_gpu_backdrop_pipeline(SDL_GPUDevice* device,
                                                       SpriteUiSdlResources& ui) {
    if (ui.backdrop.pipeline && ui.backdrop.sample_pipeline)
        return;
    const OwnedSdlShader vertex =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::vertex);
    const OwnedSdlShader texture =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::texture_fragment);
    if (!ui.backdrop.pipeline) {
        ui.backdrop.pipeline = create_sprite_ui_sdl_gpu_pipeline(
            device, vertex, texture.get(), SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
            SDL_GPU_SAMPLECOUNT_1, BlendFactors{});
    }
    if (!ui.backdrop.sample_pipeline) {
        ui.backdrop.sample_pipeline = create_sprite_ui_sdl_gpu_pipeline(
            device, vertex, texture.get(), SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
            SDL_GPU_SAMPLECOUNT_1, ui_source_over, false);
    }
}

/**
 * Fits the layer to the frame and allocates what a run of `composition` draws through: a
 * multisampled run the multisampled texture, a layered run also the transparent layer.
 */
inline void ensure_sprite_ui_sdl_gpu_layer(SDL_GPUDevice* device, SpriteUiSdlResources& ui,
                                           SpriteUiSdlLayer& layer, SDL_GPUTextureFormat format,
                                           SDL_GPUSampleCount samples, UiRunComposition composition,
                                           std::uint32_t width, std::uint32_t height,
                                           bool bucket = false) {
    const std::uint32_t bw = ui_backing_extent(width, bucket);
    const std::uint32_t bh = ui_backing_extent(height, bucket);
    if (layer.backing_width != bw || layer.backing_height != bh || layer.format != format ||
        layer.samples != samples) {
        layer.release(device, &ui.filters.pool);
        layer.backing_width = bw;
        layer.backing_height = bh;
        layer.format = format;
        layer.samples = samples;
    }
    const auto make_texture = [&](SDL_GPUSampleCount texture_samples, const char* target) {
        const SDL_GPUTextureUsageFlags usage =
            SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
            (texture_samples == SDL_GPU_SAMPLECOUNT_1 ? SDL_GPU_TEXTUREUSAGE_SAMPLER : 0);
        bool reused = false;
        SDL_GPUTexture* result =
            ui.filters.pool.acquire(device, bw, bh, format, texture_samples, usage, &reused);
        if (!reused)
            ui.profile.allocated(target, bw, bh, gpu_sample_count_value(texture_samples),
                                 SDL_GPUTextureFormatTexelBlockSize(format));
        return result;
    };
    if (samples != SDL_GPU_SAMPLECOUNT_1 && !layer.multisample)
        layer.multisample = make_texture(samples, "multisample");
    if (composition == UiRunComposition::layered && !layer.texture)
        layer.texture = make_texture(SDL_GPU_SAMPLECOUNT_1, "layer");
}

inline void ensure_sprite_ui_sdl_gpu_buffer(SDL_GPUDevice* device, SDL_GPUBuffer*& buffer,
                                            std::uint32_t& capacity, std::uint32_t required,
                                            SDL_GPUBufferUsageFlags usage) {
    if (buffer && capacity >= required)
        return;
    if (buffer)
        SDL_ReleaseGPUBuffer(device, buffer);
    capacity = std::max<std::uint32_t>(4096, capacity);
    while (capacity < required)
        capacity *= 2;
    const SDL_GPUBufferCreateInfo info{usage, capacity, {}};
    buffer = SDL_CreateGPUBuffer(device, &info);
    if (!buffer)
        gpu_error("SDL_CreateGPUBuffer UI");
}

/**
 * Records one UI frame over `target`.
 *
 * `layer_samples` selects the composition: absent, each draw blends directly
 * into the target; present, each run renders at that sample count and
 * composes as `for_each_ui_run` names. An owner passes the same value and
 * target format every frame, because the pipelines keep them.
 * `destination_clear` names the colour a destination holds before the UI: its
 * first run then resolves straight into it. Engine canvas draws (external
 * textures) are the draws the textures cache does not own.
 */
template <typename ExternalTexture = std::nullptr_t>
inline void render_sprite_ui_sdl_gpu_frame(
    SDL_GPUDevice* device, SDL_GPUCommandBuffer* command, SDL_GPUTexture* target,
    SDL_GPUTextureFormat target_format, SpriteUiSdlResources& ui, const UiRenderFrame& frame,
    ExternalTexture external_texture = nullptr, SpriteUiSdlCpuSample* cpu_sample = nullptr,
    std::optional<SDL_GPUSampleCount> layer_samples = std::nullopt,
    std::optional<SDL_FColor> destination_clear = std::nullopt, bool geometry_dirty = true,
    bool clear_destination = false,
    [[maybe_unused]] const UiOverlayPlan* precomputed_overlay_plan = nullptr,
    [[maybe_unused]] SDL_GPUTextureFormat external_canvas_format = SDL_GPU_TEXTUREFORMAT_INVALID,
    std::uint32_t destination_width = 0, std::uint32_t destination_height = 0,
    const SpriteUiSdlGpuProfileHooks* gpu_profile = nullptr) {
    const double started = cpu_sample ? monotonic_milliseconds() : 0;
    const auto clear_target_pass = [&](SDL_GPUTexture* clear_tex, SDL_FColor color) {
        SDL_GPUColorTargetInfo clear_info{};
        clear_info.texture = clear_tex;
        clear_info.load_op = SDL_GPU_LOADOP_CLEAR;
        clear_info.store_op = SDL_GPU_STOREOP_STORE;
        clear_info.clear_color = color;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &clear_info, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass UI clear");
        pass.end();
    };
    ui.filters.pool.reset_frame_stats();
    const auto released = prune_ui_texture_cache(
        ui.textures,
        [device, &pool = ui.filters.pool, &atlas = ui.source_atlas](SpriteUiSdlTexture& entry) {
            if (entry.is_atlased()) {
                atlas.release_tile(entry.atlas.page_index);
            } else if (entry.width > 0 && entry.height > 0) {
                pool.recycle(entry.texture, entry.width, entry.height,
                             SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, SDL_GPU_SAMPLECOUNT_1,
                             SDL_GPU_TEXTUREUSAGE_SAMPLER);
            } else {
                SDL_ReleaseGPUTexture(device, entry.texture);
            }
        });
    if (cpu_sample)
        cpu_sample->textures_released += released;
    if ((frame.draws.empty() && frame.operations.empty()) || frame.width == 0 ||
        frame.height == 0) {
        if (clear_destination && destination_clear) {
            const detail::ScopedUiGpuSpan span(gpu_profile, command, "clear");
            clear_target_pass(target, *destination_clear);
        }
        ui.overlay_valid = false;
        ui.overlay_dirty_rects.clear();
        ui.prev_overlay.clear();
        ui.overlay.release(device, &ui.filters.pool);
        ui.filters.begin_frame();
        ui.filters.finish_frame(device, 0);
        if (cpu_sample)
            cpu_sample->resources_ms = monotonic_milliseconds() - started;
        return;
    }
    const bool backdrop_uses_filter =
        std::any_of(frame.backdrops.begin(), frame.backdrops.end(), [](const UiBackdrop& b) {
            return b.blur_radius > 0 &&
                   b.blur_radius < static_cast<std::int32_t>(b.blur_weights.size());
        });
    if (cpu_sample) {
        cpu_sample->pipelines_created += ui.color_pipeline ? 0 : (layer_samples ? 6 : 4);
        cpu_sample->pipelines_created += !frame.backdrops.empty() && !ui.backdrop.pipeline ? 2 : 0;
        cpu_sample->pipelines_created += backdrop_uses_filter && !ui.filters.pipeline ? 1 : 0;
    }
    create_sprite_ui_sdl_gpu_resources(device, target_format, ui, layer_samples);
    if (!frame.backdrops.empty())
        ensure_sprite_ui_sdl_gpu_backdrop_pipeline(device, ui);
    if (backdrop_uses_filter)
        ui.filters.ensure_pipeline(device);

    // The recorder appended the full-frame composite quad after the RmlUi
    // draws (`frame.composite_first_index` names it), so the aggregate
    // geometry and newly visible images can share one transfer and copy pass.
    const std::uint32_t vertex_bytes =
        static_cast<std::uint32_t>(frame.vertices.size() * sizeof(UiRenderVertex));
    const std::uint32_t index_bytes =
        static_cast<std::uint32_t>(frame.indices.size() * sizeof(std::uint32_t));
    const bool recreate_vertices = !ui.vertices || ui.vertex_capacity < vertex_bytes;
    const bool recreate_indices = !ui.indices || ui.index_capacity < index_bytes;
    if (cpu_sample) {
        cpu_sample->vertex_bytes = vertex_bytes;
        cpu_sample->index_bytes = index_bytes;
        cpu_sample->geometry_buffers_created += recreate_vertices;
        cpu_sample->geometry_buffers_created += recreate_indices;
    }
    ensure_sprite_ui_sdl_gpu_buffer(device, ui.vertices, ui.vertex_capacity, vertex_bytes,
                                    SDL_GPU_BUFFERUSAGE_VERTEX);
    ensure_sprite_ui_sdl_gpu_buffer(device, ui.indices, ui.index_capacity, index_bytes,
                                    SDL_GPU_BUFFERUSAGE_INDEX);

    const double resources_finished = cpu_sample ? monotonic_milliseconds() : 0;
    if (!ui.uploads)
        ui.uploads = std::make_unique<GpuBufferUploadBatch>(device);
    GpuBufferUploadBatch& uploads = *ui.uploads;
    if (!ui.clear_vertices) {
        const std::array<UiRenderVertex, 4> clear_verts{{
            {0.0f, 0.0f, 0, 0, 0, 0, 0.0f, 0.0f},
            {1.0f, 0.0f, 0, 0, 0, 0, 1.0f, 0.0f},
            {1.0f, 1.0f, 0, 0, 0, 0, 1.0f, 1.0f},
            {0.0f, 1.0f, 0, 0, 0, 0, 0.0f, 1.0f},
        }};
        const std::array<std::uint32_t, 6> clear_idx{{0, 1, 2, 0, 2, 3}};
        const SDL_GPUBufferCreateInfo vb_info{
            SDL_GPU_BUFFERUSAGE_VERTEX, static_cast<Uint32>(sizeof(clear_verts)), {}};
        const SDL_GPUBufferCreateInfo ib_info{
            SDL_GPU_BUFFERUSAGE_INDEX, static_cast<Uint32>(sizeof(clear_idx)), {}};
        ui.clear_vertices = SDL_CreateGPUBuffer(device, &vb_info);
        if (!ui.clear_vertices)
            gpu_error("SDL_CreateGPUBuffer UI clear vertices");
        ui.clear_indices = SDL_CreateGPUBuffer(device, &ib_info);
        if (!ui.clear_indices)
            gpu_error("SDL_CreateGPUBuffer UI clear indices");
        uploads.update(ui.clear_vertices, clear_verts.data(), sizeof(clear_verts));
        uploads.update(ui.clear_indices, clear_idx.data(), sizeof(clear_idx));
    }
    const auto allocate_standalone_texture =
        [&](std::uint32_t w, std::uint32_t h, const std::vector<std::uint8_t>& rgba) {
            bool reused = false;
            SDL_GPUTexture* texture = ui.filters.pool.acquire(
                device, w, h, SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, SDL_GPU_SAMPLECOUNT_1,
                SDL_GPU_TEXTUREUSAGE_SAMPLER, &reused);
            OwnedSdlTexture texture_owner{texture, {device}};
            uploads.upload_texture_region(texture, 0, 0, w, h, rgba);
            static_cast<void>(texture_owner.release());
            if (cpu_sample && !reused)
                ++cpu_sample->textures_created;
            return texture;
        };
    bool textures_created_this_frame = false;
    for (const UiRenderTexture& source_texture : frame.textures) {
        if (ui.textures.contains(source_texture.id) || !source_texture.rgba) {
            continue;
        }
        textures_created_this_frame = true;
        SpriteUiSdlTexture entry{};
        if (const auto alloc = ui.source_atlas.allocate(
                device, uploads, source_texture.width, source_texture.height, *source_texture.rgba)) {
            entry = {alloc->texture, source_texture.width, source_texture.height, alloc->placement};
            if (cpu_sample && alloc->page_created)
                ++cpu_sample->textures_created;
        } else {
            entry = {allocate_standalone_texture(source_texture.width, source_texture.height,
                                                 *source_texture.rgba),
                     source_texture.width, source_texture.height};
        }
        ui.textures.emplace(source_texture.id,
                            UiCachedTexture<SpriteUiSdlTexture>{entry, source_texture.rgba});
        if (cpu_sample)
            cpu_sample->texture_bytes += source_texture.rgba->size();
    }
    const double textures_uploaded = cpu_sample ? monotonic_milliseconds() : 0;
    const auto is_bucketed_group_layer = [&](std::uint32_t w, std::uint32_t h) noexcept {
        return w != frame.width || h != frame.height;
    };
    [[maybe_unused]] std::optional<UiOverlayPlan> computed_overlay_plan;
    [[maybe_unused]] const UiOverlayPlan* overlay_plan = precomputed_overlay_plan;
    if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
        if (!overlay_plan && layer_samples.has_value()) {
            if (const auto prefix = ui_overlay_prefix_end(frame, ui.textures))
                computed_overlay_plan = UiOverlayPlan{*prefix, {}, std::nullopt};
            overlay_plan = computed_overlay_plan ? &*computed_overlay_plan : nullptr;
        }
    }
    // Compute per-backdrop UV remapping for direct step-0 sampling of source_texture (no snapshot
    // copy pass): default source is the frame target; canvas-backed backdrops sample the 1:1
    // external canvas texture directly.
    std::vector<std::array<float, 4>> backdrop_sample_uvs;
    if (!frame.backdrops.empty()) {
        backdrop_sample_uvs.resize(frame.backdrops.size());
        for (std::size_t bi = 0; bi < frame.backdrops.size(); ++bi) {
            const UiBackdrop& backdrop = frame.backdrops[bi];
            std::int32_t offset_x = 0;
            std::int32_t offset_y = 0;
            std::uint32_t src_w = destination_width ? destination_width : frame.width;
            std::uint32_t src_h = destination_height ? destination_height : frame.height;
            if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
                if (overlay_plan) {
                    for (const UiCanvasBackdropSource& source : overlay_plan->backdrops) {
                        if (source.backdrop_index != bi)
                            continue;
                        if (source.source_width > 0 && source.source_height > 0) {
                            src_w = source.source_width;
                            src_h = source.source_height;
                            offset_x = source.offset_x;
                            offset_y = source.offset_y;
                        }
                        break;
                    }
                }
            }
            const float inv_w = 1.0f / static_cast<float>(std::max<std::uint32_t>(1u, src_w));
            const float inv_h = 1.0f / static_cast<float>(std::max<std::uint32_t>(1u, src_h));
            backdrop_sample_uvs[bi] = {
                static_cast<float>(backdrop.left - offset_x) * inv_w,
                static_cast<float>(backdrop.top - offset_y) * inv_h,
                static_cast<float>(backdrop.width) * inv_w,
                static_cast<float>(backdrop.height) * inv_h,
            };
        }
    }
    const bool backdrop_uvs_changed =
        !backdrop_sample_uvs.empty() && backdrop_sample_uvs != ui.backdrop.uploaded_sample_uvs;
    if (frame.backdrops.empty())
        ui.backdrop.uploaded_sample_uvs.clear();
    const bool upload_geometry = geometry_dirty || !ui.geometry_uploaded || recreate_vertices ||
                                 recreate_indices || textures_created_this_frame ||
                                 backdrop_uvs_changed;
    if (upload_geometry) {
        const UiRenderVertex* vertex_data = frame.vertices.data();
        bool remapped_initialized = false;
        const auto ensure_remapped = [&]() {
            if (remapped_initialized)
                return;
            ui.remapped_vertices.assign(frame.vertices.begin(), frame.vertices.end());
            ui.vertex_remapped.assign(frame.vertices.size(), 0);
            remapped_initialized = true;
            vertex_data = ui.remapped_vertices.data();
        };
        const auto remap_uv_range = [&](std::size_t idx_begin, std::size_t idx_end, float u_scale,
                                        float v_scale, float u_bias, float v_bias) {
            ensure_remapped();
            for (std::size_t ii = idx_begin; ii < idx_end; ++ii) {
                const std::uint32_t vi = frame.indices[ii];
                if (vi >= ui.remapped_vertices.size() || ui.vertex_remapped[vi])
                    continue;
                ui.vertex_remapped[vi] = 1;
                UiRenderVertex& v = ui.remapped_vertices[vi];
                v.u = v.u * u_scale + u_bias;
                v.v = v.v * v_scale + v_bias;
            }
        };
        if (!ui.source_atlas.pages.empty() && !frame.draws.empty()) {
            struct AtlasedDrawRef {
                std::size_t idx_begin;
                std::size_t idx_end;
                SpriteUiSdlTexture* resource;
            };
            std::vector<AtlasedDrawRef> atlased_draws;
            // Pass 1: find atlased draws and promote any texture sampled outside [0, 1].
            for (const UiRenderDraw& draw : frame.draws) {
                if (!draw.texture_id || draw.index_count == 0)
                    continue;
                const auto found = ui.textures.find(draw.texture_id);
                if (found == ui.textures.end() || !found->second.resource.is_atlased())
                    continue;
                const std::size_t idx_end = std::min<std::size_t>(
                    draw.first_index + draw.index_count, frame.indices.size());
                bool out_of_unit_uv = false;
                for (std::size_t ii = draw.first_index; ii < idx_end; ++ii) {
                    const std::uint32_t vi = frame.indices[ii];
                    if (vi >= frame.vertices.size())
                        continue;
                    const UiRenderVertex& v = frame.vertices[vi];
                    if (v.u < -1e-4f || v.u > 1.0001f || v.v < -1e-4f || v.v > 1.0001f) {
                        out_of_unit_uv = true;
                        break;
                    }
                }
                if (out_of_unit_uv) {
                    if (const auto pixels = found->second.source.lock()) {
                        auto& res = found->second.resource;
                        SDL_GPUTexture* standalone =
                            allocate_standalone_texture(res.width, res.height, *pixels);
                        ui.source_atlas.release_tile(res.atlas.page_index);
                        res = SpriteUiSdlTexture{standalone, res.width, res.height};
                    }
                } else {
                    atlased_draws.push_back({draw.first_index, idx_end, &found->second.resource});
                }
            }
            // Pass 2: remap vertices for all draws whose texture remained atlased.
            for (const AtlasedDrawRef& ref : atlased_draws) {
                if (!ref.resource->is_atlased())
                    continue;
                const auto& pl = ref.resource->atlas;
                remap_uv_range(ref.idx_begin, ref.idx_end, pl.u_scale, pl.v_scale, pl.u_bias,
                               pl.v_bias);
            }
        }
        // Remap unit UVs on composites and bucketed group-layer quads to their bucketed backing.
        const auto remap_bucketed_quad = [&](std::size_t idx_begin, std::size_t idx_count,
                                             std::uint32_t w, std::uint32_t h) {
            const std::uint32_t bw = ui_backing_bucket(w);
            const std::uint32_t bh = ui_backing_bucket(h);
            if (bw == w && bh == h)
                return;
            const std::size_t idx_end =
                std::min<std::size_t>(idx_begin + idx_count, frame.indices.size());
            remap_uv_range(idx_begin, idx_end, ui_backing_uv_scale(w, bw),
                           ui_backing_uv_scale(h, bh), 0.0f, 0.0f);
        };
        for (const UiLayerComposite& composite : frame.composites) {
            if (composite.index_count) {
                remap_bucketed_quad(composite.first_index, composite.index_count, composite.width,
                                    composite.height);
            }
        }
        for (const UiBoundedLayer& bounded : frame.bounded_layers) {
            const auto w = static_cast<std::uint32_t>(bounded.rect.width);
            const auto h = static_cast<std::uint32_t>(bounded.rect.height);
            if (is_bucketed_group_layer(w, h))
                remap_bucketed_quad(bounded.composite_first_index, 6u, w, h);
        }
        for (std::size_t bi = 0; bi < backdrop_sample_uvs.size(); ++bi) {
            const auto& [u0, v0, u_scale, v_scale] = backdrop_sample_uvs[bi];
            if (u0 != 0.0f || v0 != 0.0f || u_scale != 1.0f || v_scale != 1.0f) {
                const UiBackdrop& backdrop = frame.backdrops[bi];
                const std::size_t idx_end = std::min<std::size_t>(
                    static_cast<std::size_t>(backdrop.sample_index) +
                        UiBackdrop::sample_index_count,
                    frame.indices.size());
                remap_uv_range(backdrop.sample_index, idx_end, u_scale, v_scale, u0, v0);
            }
        }
        ui.backdrop.uploaded_sample_uvs = std::move(backdrop_sample_uvs);
        uploads.update(ui.vertices, vertex_data, vertex_bytes);
        uploads.update(ui.indices, frame.indices.data(), index_bytes);
        ui.geometry_uploaded = true;
    }
    const double geometry_uploaded = cpu_sample ? monotonic_milliseconds() : 0;
    if (uploads.pending_bytes() > 0) {
        const detail::ScopedUiGpuSpan span(gpu_profile, command, "upload");
        uploads.record(command);
    } else {
        uploads.record(command);
    }
    const double upload_finished = cpu_sample ? monotonic_milliseconds() : 0;

    SDL_GPUGraphicsPipeline* const target_pipeline = sprite_ui_sdl_gpu_target_pipeline(ui);
    const SDL_GPUBufferBinding vertex_binding{ui.vertices, 0};
    const SDL_GPUBufferBinding index_binding{ui.indices, 0};
    const std::array<float, 2> translation{0, 0};
    struct ScopedGroupLayer {
        SDL_GPUDevice* device = nullptr;
        SdlUiTexturePool* pool = nullptr;
        SpriteUiSdlLayer layer;
        ~ScopedGroupLayer() {
            if (device)
                layer.release(device, pool);
        }
    };
    const auto consume_layer_uses = [&](std::uint32_t lid, std::uint32_t count) {
        auto& layer_remaining_uses = ui.layer_remaining_uses;
        if (lid == 0 || lid >= layer_remaining_uses.size())
            return;
        if (layer_remaining_uses[lid] <= count) {
            layer_remaining_uses[lid] = 0;
            ui.filters.release_layer(device, lid);
        } else {
            layer_remaining_uses[lid] -= count;
        }
    };
    const auto ensure_multiply_pipelines = [&]() {
        if (ui.multiply_pipelines.back())
            return;
        const auto vertex = create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::vertex);
        const auto texture =
            create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::texture_fragment);
        for (std::size_t i = 0; i < ui.multiply_pipelines.size(); ++i) {
            ui.multiply_pipelines[i] = create_sprite_ui_sdl_gpu_pipeline(
                device, vertex, texture.get(), target_format, SDL_GPU_SAMPLECOUNT_1,
                ui_multiply_blends[i]);
            if (cpu_sample)
                ++cpu_sample->pipelines_created;
        }
    };

    const auto record_frame_segments = [&](SDL_GPUTexture* segment_root,
                                           std::optional<SDL_FColor> segment_clear,
                                           std::size_t segment_start, bool has_external,
                                           bool clear_root, bool skip_backdrops = false,
                                           UiOverlayDirtyRects* dirty_rects = nullptr,
                                           const SpriteUiSdlGpuProfileHooks* segment_profile =
                                               nullptr) {
        bool root_cleared = !clear_root || !segment_clear.has_value();
        const auto ensure_root_cleared = [&] {
            if (root_cleared)
                return;
            root_cleared = true;
            clear_target_pass(segment_root, *segment_clear);
        };
        ui.filters.begin_frame();
        auto& layer_remaining_uses = ui.layer_remaining_uses;
        layer_remaining_uses.assign(frame.layer_count + 1, 0);
        for (std::size_t i = segment_start; i < frame.draws.size(); ++i) {
            const std::uint32_t lid = frame.draws[i].layer;
            if (lid > 0 && lid < layer_remaining_uses.size())
                ++layer_remaining_uses[lid];
        }
        for (const UiRenderOperation& op : frame.operations) {
            if (op.kind != UiRenderOperation::Kind::Composite)
                continue;
            const auto& comp = frame.composites[op.index];
            if (comp.source > 0 && comp.source < layer_remaining_uses.size())
                ++layer_remaining_uses[comp.source];
            if (comp.destination > 0 && comp.destination < layer_remaining_uses.size())
                ++layer_remaining_uses[comp.destination];
        }
        UiRunPolicy policy;
        for_each_ui_segment(
            frame,
            [&](std::size_t draw_begin, std::size_t draw_end, std::uint32_t layer) {
                if (draw_begin < segment_start)
                    draw_begin = segment_start;
                if (draw_begin >= draw_end)
                    return;
                const detail::ScopedUiGpuSpan draw_span(segment_profile, command, "ui_draws");
                if (cpu_sample)
                    ++cpu_sample->segments;
                auto* draw_target =
                    ui.filters.target(device, command, segment_root, target_format, frame, layer);
                const auto layer_target = ui_layer_target(frame, layer);
                const auto& rect = layer_target.rect;
                const auto width = static_cast<std::uint32_t>(rect.width);
                const auto height = static_cast<std::uint32_t>(rect.height);
                const auto projection = ui_ortho_projection(width, height);
                const bool bucketed_group = is_bucketed_group_layer(width, height);
                ScopedGroupLayer scoped_group{bucketed_group ? device : nullptr, &ui.filters.pool,
                                              {}};
                auto& run_layer = bucketed_group ? scoped_group.layer : ui.layer;
                const SDL_GPUViewport layer_viewport = sdl_ui_viewport(width, height);
                const bool destination_size_matches =
                    draw_target != target ||
                    ((destination_width == 0 || destination_width == width) &&
                     (destination_height == 0 || destination_height == height));
                policy.segment(
                    frame, draw_begin, draw_end, layer_samples.has_value(),
                    draw_target == segment_root, segment_clear.has_value(), has_external,
                    ui.textures,
                    [&](std::size_t run, std::size_t run_end, UiRunComposition composition) {
                        if (composition == UiRunComposition::direct && !destination_size_matches)
                            composition = UiRunComposition::layered;
                        const bool layered = composition == UiRunComposition::layered;
                        SDL_GPUGraphicsPipeline* const texture_pipeline =
                            composition == UiRunComposition::blend ? target_pipeline
                                                                   : ui.texture_pipeline;
                        SDL_GPUColorTargetInfo color_target{};
                        if (composition != UiRunComposition::blend)
                            ensure_sprite_ui_sdl_gpu_layer(device, ui, run_layer, target_format,
                                                           *layer_samples, composition, width,
                                                           height, bucketed_group);
                        const auto targets =
                            ui_run_targets(composition, draw_target, run_layer.texture,
                                           run_layer.multisample, segment_clear);
                        std::optional<SDL_FColor> run_clear = targets.clear;
                        if (draw_target == segment_root && !root_cleared) {
                            if (composition == UiRunComposition::layered) {
                                ensure_root_cleared();
                            } else {
                                if (!run_clear)
                                    run_clear = segment_clear;
                                root_cleared = true;
                            }
                        }
                        color_target.texture = targets.draw;
                        color_target.resolve_texture = targets.resolve;
                        color_target.load_op =
                            run_clear ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
                        color_target.store_op =
                            targets.resolve ? SDL_GPU_STOREOP_RESOLVE : SDL_GPU_STOREOP_STORE;
                        color_target.clear_color = run_clear.value_or(SDL_FColor{});
                        SdlRenderPass pass{
                            SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
                        if (!pass)
                            gpu_error("SDL_BeginGPURenderPass UI");
                        SDL_SetGPUViewport(pass, &layer_viewport);
                        SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
                        SDL_BindGPUIndexBuffer(pass, &index_binding,
                                               SDL_GPU_INDEXELEMENTSIZE_32BIT);
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(),
                                                                 sizeof(projection));
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                                 sizeof(translation));
                        UiReachedRect reached;
                        SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
                        SDL_GPUTexture* bound_texture = nullptr;
                        SDL_GPUSampler* bound_sampler = nullptr;
                        bool has_bound_scissor = false;
                        SDL_Rect bound_scissor{};
                        std::uint64_t cached_texture_id = 0;
                        SDL_GPUTexture* cached_texture = nullptr;
                        for (std::size_t draw_index = run; draw_index < run_end; ++draw_index) {
                            const UiRenderDraw& draw = frame.draws[draw_index];
                            const std::optional<UiScissorRect> scissor =
                                clamped_ui_scissor(draw, width, height);
                            if (!scissor)
                                continue;
                            const SDL_Rect clip{scissor->left, scissor->top, scissor->width,
                                                scissor->height};
                            if (layered)
                                reached.add(frame, draw, *scissor);
                            SDL_GPUTexture* texture = nullptr;
                            if (draw.texture_id) {
                                if (draw.texture_id == cached_texture_id) {
                                    texture = cached_texture;
                                } else {
                                    const auto owned = ui.textures.find(draw.texture_id);
                                    texture = owned == ui.textures.end()
                                                  ? nullptr
                                                  : owned->second.resource.texture;
                                    if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
                                        if (!texture)
                                            texture = external_texture(draw.texture_id);
                                    }
                                    cached_texture_id = draw.texture_id;
                                    cached_texture = texture;
                                }
                                if (!texture)
                                    continue;
                            }
                            if (dirty_rects && draw_target == segment_root) {
                                if (const auto clipped = detail::ui_draw_clipped_box(frame, draw)) {
                                    dirty_rects->add(
                                        UiScissorRect{clipped->left, clipped->top,
                                                      clipped->right - clipped->left,
                                                      clipped->bottom - clipped->top});
                                } else {
                                    dirty_rects->add(*scissor);
                                }
                            }
                            if (!has_bound_scissor || clip.x != bound_scissor.x ||
                                clip.y != bound_scissor.y || clip.w != bound_scissor.w ||
                                clip.h != bound_scissor.h) {
                                SDL_SetGPUScissor(pass, &clip);
                                bound_scissor = clip;
                                has_bound_scissor = true;
                            }
                            SDL_GPUGraphicsPipeline* const next_pipeline =
                                texture ? texture_pipeline : ui.color_pipeline;
                            if (bound_pipeline != next_pipeline) {
                                SDL_BindGPUGraphicsPipeline(pass, next_pipeline);
                                bound_pipeline = next_pipeline;
                            }
                            if (texture) {
                                SDL_GPUSampler* const sampler =
                                    draw.nearest_sampling ? ui.nearest_sampler : ui.sampler;
                                if (bound_texture != texture || bound_sampler != sampler) {
                                    const SDL_GPUTextureSamplerBinding texture_binding{texture,
                                                                                       sampler};
                                    SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
                                    bound_texture = texture;
                                    bound_sampler = sampler;
                                }
                            }
                            count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass, draw.index_count, 1,
                                           draw.first_index, 0, 0);
                            if (cpu_sample)
                                ++cpu_sample->draws;
                        }
                        pass.end();
                        const std::optional<UiScissorRect> composited = reached.rect();
                        if (!layered || !composited)
                            return;

                        SDL_GPUColorTargetInfo composite_target{};
                        composite_target.texture = draw_target;
                        composite_target.load_op = SDL_GPU_LOADOP_LOAD;
                        composite_target.store_op = SDL_GPU_STOREOP_STORE;
                        SdlRenderPass composite_pass{
                            SDL_BeginGPURenderPass(command, &composite_target, 1, nullptr)};
                        if (!composite_pass)
                            gpu_error("SDL_BeginGPURenderPass UI composite");
                        SDL_SetGPUViewport(composite_pass, &layer_viewport);
                        SDL_BindGPUGraphicsPipeline(composite_pass, target_pipeline);
                        SDL_BindGPUVertexBuffers(composite_pass, 0, &vertex_binding, 1);
                        SDL_BindGPUIndexBuffer(composite_pass, &index_binding,
                                               SDL_GPU_INDEXELEMENTSIZE_32BIT);
                        // The composite covers only what the run's draws reached.
                        const SDL_Rect composite_clip{composited->left, composited->top,
                                                      composited->width, composited->height};
                        SDL_SetGPUScissor(composite_pass, &composite_clip);
                        const SDL_GPUTextureSamplerBinding layer_binding{run_layer.texture,
                                                                         ui.sampler};
                        SDL_BindGPUFragmentSamplers(composite_pass, 0, &layer_binding, 1);
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(),
                                                                 sizeof(projection));
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                                 sizeof(translation));
                        count_gpu_draw(SDL_DrawGPUIndexedPrimitives, composite_pass, 6, 1,
                                       layer_target.composite_first_index, 0, 0);
                        composite_pass.end();
                    });
                consume_layer_uses(layer, static_cast<std::uint32_t>(draw_end - draw_begin));
            },
            [&](const UiRenderOperation& operation) {
                policy.operation(frame, operation);
                if (operation.kind == UiRenderOperation::Kind::ResetLayer) {
                    ui.filters.reset_layer(operation.index);
                } else if (operation.kind == UiRenderOperation::Kind::Backdrop) {
                    if (!skip_backdrops) {
                        if (dirty_rects) {
                            const auto& backdrop = frame.backdrops[operation.index];
                            const int bl =
                                std::clamp(backdrop.left, 0, static_cast<int>(frame.width));
                            const int bt =
                                std::clamp(backdrop.top, 0, static_cast<int>(frame.height));
                            const int br = std::clamp(
                                backdrop.left + static_cast<int>(backdrop.width), 0,
                                static_cast<int>(frame.width));
                            const int bb = std::clamp(
                                backdrop.top + static_cast<int>(backdrop.height), 0,
                                static_cast<int>(frame.height));
                            dirty_rects->add(UiScissorRect{bl, bt, br - bl, bb - bt});
                        }
                        const detail::ScopedUiGpuSpan backdrop_span(segment_profile, command,
                                                                    "backdrop");
                        ensure_root_cleared();
                        render_ui_backdrop_sdl_gpu(device, command, segment_root, ui.vertices,
                                                   ui.indices, ui.sampler, target_pipeline,
                                                   ui.backdrop, frame, operation.index,
                                                   ui.filters.pipeline);
                    }
                } else {
                    const auto& composite = frame.composites[operation.index];
                    if (dirty_rects && composite.destination == 0 && composite.index_count > 0) {
                        if (const auto box = detail::ui_indexed_vertex_box(
                                frame, composite.first_index, composite.index_count)) {
                            dirty_rects->add(UiScissorRect{box->left, box->top,
                                                           box->right - box->left,
                                                           box->bottom - box->top});
                        } else {
                            dirty_rects->add(UiScissorRect{0, 0, static_cast<int>(frame.width),
                                                           static_cast<int>(frame.height)});
                        }
                    }
                    const detail::ScopedUiGpuSpan composite_span(segment_profile, command,
                                                                 "filter_composite");
                    if (composite.destination == 0 || composite.reads_layer(0))
                        ensure_root_cleared();
                    if (composite.blend == UiBlendMode::Multiply)
                        ensure_multiply_pipelines();
                    render_ui_composite_sdl_gpu(
                        device, command, segment_root, target_format, ui.vertices, ui.indices,
                        ui.sampler,
                        ui_composite_passes(composite, target_pipeline, ui.multiply_pipelines),
                        ui.filters, frame, operation.index);
                    consume_layer_uses(composite.source, 1);
                    consume_layer_uses(composite.destination, 1);
                }
            });
        if (!root_cleared) {
            const detail::ScopedUiGpuSpan clear_span(segment_profile, command, "clear");
            ensure_root_cleared();
        }
        ui.filters.finish_frame(device, frame.composites.size());
        ui.profile.composed(policy.counts);
    };

    if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
        // Under MSAA (or when canvas-backed backdrops avoid a full-frame readable surface),
        // retain the premultiplied post-canvas UI overlay above leading external canvas draws.
        if (overlay_plan) {
            const bool skip_backdrops = !overlay_plan->backdrops.empty();
            const bool resized = !ui.overlay.value || ui.overlay.width != frame.width ||
                                 ui.overlay.height != frame.height ||
                                 ui.overlay.format != target_format;
            SDL_GPUTexture* overlay_target =
                ui.overlay.ensure(device, frame.width, frame.height, target_format,
                                  &ui.filters.pool, false);
            if (resized || upload_geometry || !ui.overlay_valid ||
                ui.overlay_prefix_end != overlay_plan->prefix_end ||
                ui.overlay_skip_backdrops != skip_backdrops) {
                std::vector<SpriteUiOverlaySnapshot::DrawMeta> curr_draw_meta;
                curr_draw_meta.resize(frame.draws.size());
                for (std::size_t di = overlay_plan->prefix_end; di < frame.draws.size(); ++di)
                    curr_draw_meta[di] = detail::ui_overlay_draw_meta(frame, frame.draws[di]);
                std::vector<std::uint64_t> curr_comp_hashes;
                std::vector<detail::UiPixelBox> curr_comp_boxes;
                curr_comp_hashes.reserve(frame.composites.size());
                curr_comp_boxes.reserve(frame.composites.size());
                for (const UiLayerComposite& comp : frame.composites) {
                    const auto [chash, cbox] = detail::ui_overlay_composite_meta(frame, comp);
                    curr_comp_hashes.push_back(chash);
                    curr_comp_boxes.push_back(cbox);
                }

                detail::UiOverlayPartialPlan partial_plan{};
                if (!resized && upload_geometry && ui.overlay_valid &&
                    ui.overlay_prefix_end == overlay_plan->prefix_end &&
                    ui.overlay_skip_backdrops == skip_backdrops && ui.clear_color_pipeline &&
                    ui.clear_vertices && ui.clear_indices) {
                    partial_plan = detail::compute_ui_overlay_partial_plan(
                        ui.prev_overlay, frame, overlay_plan->prefix_end, skip_backdrops,
                        curr_draw_meta, curr_comp_hashes, curr_comp_boxes);
                }

                const auto save_prev_overlay = [&]() {
                    ui.prev_overlay.valid = true;
                    ui.prev_overlay.width = frame.width;
                    ui.prev_overlay.height = frame.height;
                    ui.prev_overlay.layer_count = frame.layer_count;
                    ui.prev_overlay.prefix_end = overlay_plan->prefix_end;
                    ui.prev_overlay.skip_backdrops = skip_backdrops;
                    ui.prev_overlay.vertices = frame.vertices;
                    ui.prev_overlay.indices = frame.indices;
                    ui.prev_overlay.draws = frame.draws;
                    ui.prev_overlay.draw_meta = std::move(curr_draw_meta);
                    ui.prev_overlay.composites = frame.composites;
                    ui.prev_overlay.composite_hashes = std::move(curr_comp_hashes);
                    ui.prev_overlay.composite_boxes = std::move(curr_comp_boxes);
                    ui.prev_overlay.operations = frame.operations;
                    ui.prev_overlay.bounded_layers = frame.bounded_layers;
                };

                if (partial_plan.status == detail::UiOverlayPartialPlan::Status::unchanged) {
                    ui.filters.pool.advance_frame(device);
                } else if (partial_plan.status == detail::UiOverlayPartialPlan::Status::partial) {
                    const detail::ScopedUiGpuSpan overlay_span(gpu_profile, command,
                                                               "overlay_partial");
                    const UiOverlayDirtyRects& dirty = partial_plan.dirty_rects;
                    std::array<SDL_Rect, UiOverlayDirtyRects::max_rects> dirty_clip_storage{};
                    for (std::size_t ri = 0; ri < dirty.count; ++ri) {
                        const UiScissorRect& rect = dirty.rects[ri];
                        dirty_clip_storage[ri] =
                            SDL_Rect{rect.left, rect.top, rect.width, rect.height};
                    }
                    const std::span<const SDL_Rect> dirty_clips{dirty_clip_storage.data(),
                                                                dirty.count};
                    const SDL_GPUViewport full_viewport =
                        sdl_ui_viewport(frame.width, frame.height);
                    const auto full_proj = ui_ortho_projection(frame.width, frame.height);
                    const auto unit_proj = ui_ortho_projection(1, 1);
                    const SDL_GPUBufferBinding clear_vb{ui.clear_vertices, 0};
                    const SDL_GPUBufferBinding clear_ib{ui.clear_indices, 0};
                    // Clears the dirty rects of the pass's target to transparent black.
                    const auto clear_dirty_rects = [&](SDL_GPURenderPass* clear_pass) {
                        SDL_SetGPUViewport(clear_pass, &full_viewport);
                        SDL_BindGPUGraphicsPipeline(clear_pass, ui.clear_color_pipeline);
                        SDL_BindGPUVertexBuffers(clear_pass, 0, &clear_vb, 1);
                        SDL_BindGPUIndexBuffer(clear_pass, &clear_ib,
                                               SDL_GPU_INDEXELEMENTSIZE_32BIT);
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, unit_proj.data(),
                                                                 sizeof(unit_proj));
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                                 sizeof(translation));
                        for (const SDL_Rect& clip : dirty_clips) {
                            SDL_SetGPUScissor(clear_pass, &clip);
                            count_gpu_draw(SDL_DrawGPUIndexedPrimitives, clear_pass, 6, 1, 0, 0, 0);
                            if (cpu_sample)
                                ++cpu_sample->draws;
                        }
                    };

                    // Determine which destination==0 composites intersect the dirty rects and
                    // their transitive source layers.
                    std::vector<std::uint8_t> needed_layer(
                        static_cast<std::size_t>(frame.layer_count) + 1u, 0);
                    bool any_overlapping_composite = false;
                    for (std::size_t ci = 0; ci < frame.composites.size(); ++ci) {
                        const UiLayerComposite& comp = frame.composites[ci];
                        if (comp.destination == 0 && comp.index_count > 0 &&
                            dirty.overlaps(curr_comp_boxes[ci])) {
                            any_overlapping_composite = true;
                            if (comp.source > 0 && comp.source < needed_layer.size())
                                needed_layer[comp.source] = 1;
                        }
                    }
                    if (any_overlapping_composite) {
                        for (std::size_t op_i = frame.operations.size(); op_i-- > 0;) {
                            const UiRenderOperation& op = frame.operations[op_i];
                            if (op.kind != UiRenderOperation::Kind::Composite)
                                continue;
                            const UiLayerComposite& comp = frame.composites[op.index];
                            if (comp.destination > 0 && comp.destination < needed_layer.size() &&
                                needed_layer[comp.destination] && comp.source > 0 &&
                                comp.source < needed_layer.size()) {
                                needed_layer[comp.source] = 1;
                            }
                        }
                    }

                    const auto emit_intersecting_draws =
                        [&](SDL_GPURenderPass* draw_pass,
                            const std::vector<std::size_t>& draw_indices,
                            SDL_GPUGraphicsPipeline* tex_pipe,
                            SDL_GPUGraphicsPipeline* col_pipe, UiReachedRect* reached_out) {
                            SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
                            SDL_GPUTexture* bound_texture = nullptr;
                            SDL_GPUSampler* bound_sampler = nullptr;
                            bool has_bound_scissor = false;
                            SDL_Rect bound_scissor{};
                            std::uint64_t cached_texture_id = 0;
                            SDL_GPUTexture* cached_texture = nullptr;
                            for (const std::size_t draw_index : draw_indices) {
                                const UiRenderDraw& draw = frame.draws[draw_index];
                                const std::optional<UiScissorRect> scissor =
                                    clamped_ui_scissor(draw, frame.width, frame.height);
                                if (!scissor)
                                    continue;
                                SDL_GPUTexture* texture = nullptr;
                                if (draw.texture_id) {
                                    if (draw.texture_id == cached_texture_id) {
                                        texture = cached_texture;
                                    } else {
                                        const auto owned = ui.textures.find(draw.texture_id);
                                        texture = owned == ui.textures.end()
                                                      ? nullptr
                                                      : owned->second.resource.texture;
                                        cached_texture_id = draw.texture_id;
                                        cached_texture = texture;
                                    }
                                    if (!texture)
                                        continue;
                                }
                                // The rects are disjoint: a draw reaching several repaints each
                                // of its pixels once.
                                for (const SDL_Rect& dirty_clip : dirty_clips) {
                                    const int cl = std::max(scissor->left, dirty_clip.x);
                                    const int ct = std::max(scissor->top, dirty_clip.y);
                                    const int cr = std::min(scissor->left + scissor->width,
                                                            dirty_clip.x + dirty_clip.w);
                                    const int cb = std::min(scissor->top + scissor->height,
                                                            dirty_clip.y + dirty_clip.h);
                                    if (cr <= cl || cb <= ct)
                                        continue;
                                    const UiScissorRect clipped_scissor{cl, ct, cr - cl, cb - ct};
                                    if (reached_out)
                                        reached_out->add(frame, draw, clipped_scissor);
                                    const SDL_Rect clip{cl, ct, cr - cl, cb - ct};
                                    if (!has_bound_scissor || clip.x != bound_scissor.x ||
                                        clip.y != bound_scissor.y || clip.w != bound_scissor.w ||
                                        clip.h != bound_scissor.h) {
                                        SDL_SetGPUScissor(draw_pass, &clip);
                                        bound_scissor = clip;
                                        has_bound_scissor = true;
                                    }
                                    SDL_GPUGraphicsPipeline* const next_pipeline =
                                        texture ? tex_pipe : col_pipe;
                                    if (bound_pipeline != next_pipeline) {
                                        SDL_BindGPUGraphicsPipeline(draw_pass, next_pipeline);
                                        bound_pipeline = next_pipeline;
                                    }
                                    if (texture) {
                                        SDL_GPUSampler* const sampler = draw.nearest_sampling
                                                                            ? ui.nearest_sampler
                                                                            : ui.sampler;
                                        if (bound_texture != texture || bound_sampler != sampler) {
                                            const SDL_GPUTextureSamplerBinding texture_binding{
                                                texture, sampler};
                                            SDL_BindGPUFragmentSamplers(draw_pass, 0,
                                                                        &texture_binding, 1);
                                            bound_texture = texture;
                                            bound_sampler = sampler;
                                        }
                                    }
                                    count_gpu_draw(SDL_DrawGPUIndexedPrimitives, draw_pass,
                                                   draw.index_count, 1, draw.first_index, 0, 0);
                                    if (cpu_sample)
                                        ++cpu_sample->draws;
                                }
                            }
                        };

                    ui.filters.begin_frame();
                    auto& layer_remaining_uses = ui.layer_remaining_uses;
                    layer_remaining_uses.assign(
                        static_cast<std::size_t>(frame.layer_count) + 1u, 0);
                    if (any_overlapping_composite) {
                        for (std::size_t di = overlay_plan->prefix_end; di < frame.draws.size();
                             ++di) {
                            const std::uint32_t lid = frame.draws[di].layer;
                            if (lid > 0 && lid < needed_layer.size() && needed_layer[lid])
                                ++layer_remaining_uses[lid];
                        }
                        for (const UiRenderOperation& op : frame.operations) {
                            if (op.kind != UiRenderOperation::Kind::Composite)
                                continue;
                            const UiLayerComposite& comp = frame.composites[op.index];
                            const bool exec =
                                comp.destination == 0
                                    ? (comp.index_count > 0 &&
                                       dirty.overlaps(curr_comp_boxes[op.index]))
                                    : (comp.destination < needed_layer.size() &&
                                       needed_layer[comp.destination] != 0);
                            if (!exec)
                                continue;
                            if (comp.source > 0 && comp.source < layer_remaining_uses.size())
                                ++layer_remaining_uses[comp.source];
                            if (comp.destination > 0 &&
                                comp.destination < layer_remaining_uses.size())
                                ++layer_remaining_uses[comp.destination];
                        }
                    }

                    if (!layer_samples.has_value() && !any_overlapping_composite) {
                        std::vector<std::size_t> intersecting;
                        for (std::size_t di = overlay_plan->prefix_end; di < frame.draws.size();
                             ++di) {
                            if (frame.draws[di].layer == 0 && curr_draw_meta[di].has_box &&
                                dirty.overlaps(curr_draw_meta[di].box)) {
                                intersecting.push_back(di);
                            }
                        }
                        SDL_GPUColorTargetInfo partial_target{};
                        partial_target.texture = overlay_target;
                        partial_target.load_op = SDL_GPU_LOADOP_LOAD;
                        partial_target.store_op = SDL_GPU_STOREOP_STORE;
                        SdlRenderPass partial_pass{
                            SDL_BeginGPURenderPass(command, &partial_target, 1, nullptr)};
                        if (!partial_pass)
                            gpu_error("SDL_BeginGPURenderPass UI overlay partial");
                        clear_dirty_rects(partial_pass);
                        if (cpu_sample)
                            ++cpu_sample->segments;
                        if (!intersecting.empty()) {
                            SDL_BindGPUVertexBuffers(partial_pass, 0, &vertex_binding, 1);
                            SDL_BindGPUIndexBuffer(partial_pass, &index_binding,
                                                   SDL_GPU_INDEXELEMENTSIZE_32BIT);
                            SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, full_proj.data(),
                                                                     sizeof(full_proj));
                            SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                                     sizeof(translation));
                            emit_intersecting_draws(
                                partial_pass, intersecting, target_pipeline,
                                sprite_ui_sdl_gpu_color_target_pipeline(ui), nullptr);
                        }
                        partial_pass.end();
                    } else {
                        SDL_GPUColorTargetInfo partial_clear{};
                        partial_clear.texture = overlay_target;
                        partial_clear.load_op = SDL_GPU_LOADOP_LOAD;
                        partial_clear.store_op = SDL_GPU_STOREOP_STORE;
                        SdlRenderPass clear_pass{
                            SDL_BeginGPURenderPass(command, &partial_clear, 1, nullptr)};
                        if (!clear_pass)
                            gpu_error("SDL_BeginGPURenderPass UI overlay partial clear");
                        clear_dirty_rects(clear_pass);
                        clear_pass.end();

                        std::vector<std::size_t> seg_draws;
                        bool layer_ensured = false;
                        for_each_ui_segment(
                            frame,
                            [&](std::size_t draw_begin, std::size_t draw_end, std::uint32_t layer) {
                                if (draw_begin < overlay_plan->prefix_end)
                                    draw_begin = overlay_plan->prefix_end;
                                if (draw_begin >= draw_end)
                                    return;
                                if (layer > 0) {
                                    if (layer >= needed_layer.size() || !needed_layer[layer])
                                        return;
                                    if (cpu_sample)
                                        ++cpu_sample->segments;
                                    auto* draw_target = ui.filters.target(
                                        device, command, overlay_target, target_format, frame,
                                        layer);
                                    const auto layer_target = ui_layer_target(frame, layer);
                                    const auto width =
                                        static_cast<std::uint32_t>(layer_target.rect.width);
                                    const auto height =
                                        static_cast<std::uint32_t>(layer_target.rect.height);
                                    const auto layer_proj = ui_ortho_projection(width, height);
                                    const SDL_GPUViewport layer_viewport =
                                        sdl_ui_viewport(width, height);
                                    const bool bucketed_group =
                                        is_bucketed_group_layer(width, height);
                                    ScopedGroupLayer scoped_group{bucketed_group ? device : nullptr,
                                                                  &ui.filters.pool, {}};
                                    auto& run_layer =
                                        bucketed_group ? scoped_group.layer : ui.layer;
                                    const bool layered = layer_samples.has_value();
                                    if (layered) {
                                        ensure_sprite_ui_sdl_gpu_layer(
                                            device, ui, run_layer, target_format, *layer_samples,
                                            UiRunComposition::layered, width, height,
                                            bucketed_group);
                                        if (!bucketed_group)
                                            layer_ensured = true;
                                    }
                                    SDL_GPUColorTargetInfo color_target{};
                                    color_target.texture =
                                        layered ? run_layer.multisample : draw_target;
                                    color_target.resolve_texture =
                                        layered ? run_layer.texture : nullptr;
                                    color_target.load_op =
                                        layered ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
                                    color_target.store_op = layered ? SDL_GPU_STOREOP_RESOLVE
                                                                    : SDL_GPU_STOREOP_STORE;
                                    color_target.clear_color = {0, 0, 0, 0};
                                    SdlRenderPass pass{SDL_BeginGPURenderPass(
                                        command, &color_target, 1, nullptr)};
                                    if (!pass)
                                        gpu_error("SDL_BeginGPURenderPass UI overlay partial layer");
                                    SDL_SetGPUViewport(pass, &layer_viewport);
                                    SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
                                    SDL_BindGPUIndexBuffer(pass, &index_binding,
                                                           SDL_GPU_INDEXELEMENTSIZE_32BIT);
                                    SdlGpuWriteDevice{}.write_vertex_uniform(
                                        command, 0, layer_proj.data(), sizeof(layer_proj));
                                    SdlGpuWriteDevice{}.write_vertex_uniform(
                                        command, 1, translation.data(), sizeof(translation));
                                    UiReachedRect reached;
                                    SDL_GPUGraphicsPipeline* const tex_pipe =
                                        layered ? ui.texture_pipeline : target_pipeline;
                                    SDL_GPUGraphicsPipeline* const col_pipe =
                                        layered ? ui.color_pipeline
                                                : sprite_ui_sdl_gpu_color_target_pipeline(ui);
                                    SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
                                    SDL_GPUTexture* bound_texture = nullptr;
                                    SDL_GPUSampler* bound_sampler = nullptr;
                                    bool has_bound_scissor = false;
                                    SDL_Rect bound_scissor{};
                                    std::uint64_t cached_texture_id = 0;
                                    SDL_GPUTexture* cached_texture = nullptr;
                                    for (std::size_t di = draw_begin; di < draw_end; ++di) {
                                        const UiRenderDraw& draw = frame.draws[di];
                                        const std::optional<UiScissorRect> scissor =
                                            clamped_ui_scissor(draw, width, height);
                                        if (!scissor)
                                            continue;
                                        if (layered)
                                            reached.add(frame, draw, *scissor);
                                        SDL_GPUTexture* texture = nullptr;
                                        if (draw.texture_id) {
                                            if (draw.texture_id == cached_texture_id) {
                                                texture = cached_texture;
                                            } else {
                                                const auto owned =
                                                    ui.textures.find(draw.texture_id);
                                                texture = owned == ui.textures.end()
                                                              ? nullptr
                                                              : owned->second.resource.texture;
                                                cached_texture_id = draw.texture_id;
                                                cached_texture = texture;
                                            }
                                            if (!texture)
                                                continue;
                                        }
                                        const SDL_Rect clip{scissor->left, scissor->top,
                                                            scissor->width, scissor->height};
                                        if (!has_bound_scissor || clip.x != bound_scissor.x ||
                                            clip.y != bound_scissor.y ||
                                            clip.w != bound_scissor.w ||
                                            clip.h != bound_scissor.h) {
                                            SDL_SetGPUScissor(pass, &clip);
                                            bound_scissor = clip;
                                            has_bound_scissor = true;
                                        }
                                        SDL_GPUGraphicsPipeline* const next_pipeline =
                                            texture ? tex_pipe : col_pipe;
                                        if (bound_pipeline != next_pipeline) {
                                            SDL_BindGPUGraphicsPipeline(pass, next_pipeline);
                                            bound_pipeline = next_pipeline;
                                        }
                                        if (texture) {
                                            SDL_GPUSampler* const sampler =
                                                draw.nearest_sampling ? ui.nearest_sampler
                                                                      : ui.sampler;
                                            if (bound_texture != texture ||
                                                bound_sampler != sampler) {
                                                const SDL_GPUTextureSamplerBinding
                                                    texture_binding{texture, sampler};
                                                SDL_BindGPUFragmentSamplers(
                                                    pass, 0, &texture_binding, 1);
                                                bound_texture = texture;
                                                bound_sampler = sampler;
                                            }
                                        }
                                        count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass,
                                                       draw.index_count, 1, draw.first_index, 0, 0);
                                        if (cpu_sample)
                                            ++cpu_sample->draws;
                                    }
                                    pass.end();
                                    if (layered) {
                                        if (const std::optional<UiScissorRect> composited =
                                                reached.rect()) {
                                            SDL_GPUColorTargetInfo comp_target{};
                                            comp_target.texture = draw_target;
                                            comp_target.load_op = SDL_GPU_LOADOP_LOAD;
                                            comp_target.store_op = SDL_GPU_STOREOP_STORE;
                                            SdlRenderPass comp_pass{SDL_BeginGPURenderPass(
                                                command, &comp_target, 1, nullptr)};
                                            if (!comp_pass)
                                                gpu_error(
                                                    "SDL_BeginGPURenderPass UI partial layer comp");
                                            SDL_SetGPUViewport(comp_pass, &layer_viewport);
                                            SDL_BindGPUGraphicsPipeline(comp_pass, target_pipeline);
                                            SDL_BindGPUVertexBuffers(comp_pass, 0, &vertex_binding,
                                                                     1);
                                            SDL_BindGPUIndexBuffer(
                                                comp_pass, &index_binding,
                                                SDL_GPU_INDEXELEMENTSIZE_32BIT);
                                            const SDL_Rect composite_clip{
                                                composited->left, composited->top,
                                                composited->width, composited->height};
                                            SDL_SetGPUScissor(comp_pass, &composite_clip);
                                            const SDL_GPUTextureSamplerBinding layer_binding{
                                                run_layer.texture, ui.sampler};
                                            SDL_BindGPUFragmentSamplers(comp_pass, 0,
                                                                        &layer_binding, 1);
                                            SdlGpuWriteDevice{}.write_vertex_uniform(
                                                command, 0, layer_proj.data(), sizeof(layer_proj));
                                            SdlGpuWriteDevice{}.write_vertex_uniform(
                                                command, 1, translation.data(),
                                                sizeof(translation));
                                            count_gpu_draw(SDL_DrawGPUIndexedPrimitives, comp_pass,
                                                           6, 1, layer_target.composite_first_index,
                                                           0, 0);
                                            if (cpu_sample)
                                                ++cpu_sample->draws;
                                            comp_pass.end();
                                        }
                                    }
                                    consume_layer_uses(
                                        layer, static_cast<std::uint32_t>(draw_end - draw_begin));
                                    return;
                                }
                                seg_draws.clear();
                                for (std::size_t di = draw_begin; di < draw_end; ++di) {
                                    if (curr_draw_meta[di].has_box &&
                                        dirty.overlaps(curr_draw_meta[di].box)) {
                                        seg_draws.push_back(di);
                                    }
                                }
                                if (seg_draws.empty())
                                    return;
                                if (cpu_sample)
                                    ++cpu_sample->segments;
                                if (!layer_samples.has_value()) {
                                    SDL_GPUColorTargetInfo seg_target{};
                                    seg_target.texture = overlay_target;
                                    seg_target.load_op = SDL_GPU_LOADOP_LOAD;
                                    seg_target.store_op = SDL_GPU_STOREOP_STORE;
                                    SdlRenderPass seg_pass{SDL_BeginGPURenderPass(
                                        command, &seg_target, 1, nullptr)};
                                    if (!seg_pass)
                                        gpu_error("SDL_BeginGPURenderPass UI overlay partial seg");
                                    SDL_SetGPUViewport(seg_pass, &full_viewport);
                                    SDL_BindGPUVertexBuffers(seg_pass, 0, &vertex_binding, 1);
                                    SDL_BindGPUIndexBuffer(seg_pass, &index_binding,
                                                           SDL_GPU_INDEXELEMENTSIZE_32BIT);
                                    SdlGpuWriteDevice{}.write_vertex_uniform(
                                        command, 0, full_proj.data(), sizeof(full_proj));
                                    SdlGpuWriteDevice{}.write_vertex_uniform(
                                        command, 1, translation.data(), sizeof(translation));
                                    emit_intersecting_draws(
                                        seg_pass, seg_draws, target_pipeline,
                                        sprite_ui_sdl_gpu_color_target_pipeline(ui), nullptr);
                                    seg_pass.end();
                                    return;
                                }
                                if (!layer_ensured) {
                                    ensure_sprite_ui_sdl_gpu_layer(
                                        device, ui, ui.layer, target_format, *layer_samples,
                                        UiRunComposition::layered, frame.width, frame.height,
                                        false);
                                    layer_ensured = true;
                                }
                                SDL_GPUColorTargetInfo msaa_target{};
                                msaa_target.texture = ui.layer.multisample;
                                msaa_target.resolve_texture = ui.layer.texture;
                                msaa_target.load_op = SDL_GPU_LOADOP_CLEAR;
                                msaa_target.store_op = SDL_GPU_STOREOP_RESOLVE;
                                msaa_target.clear_color = {0, 0, 0, 0};
                                SdlRenderPass msaa_pass{
                                    SDL_BeginGPURenderPass(command, &msaa_target, 1, nullptr)};
                                if (!msaa_pass)
                                    gpu_error("SDL_BeginGPURenderPass UI overlay partial msaa");
                                SDL_SetGPUViewport(msaa_pass, &full_viewport);
                                SDL_BindGPUVertexBuffers(msaa_pass, 0, &vertex_binding, 1);
                                SDL_BindGPUIndexBuffer(msaa_pass, &index_binding,
                                                       SDL_GPU_INDEXELEMENTSIZE_32BIT);
                                SdlGpuWriteDevice{}.write_vertex_uniform(
                                    command, 0, full_proj.data(), sizeof(full_proj));
                                SdlGpuWriteDevice{}.write_vertex_uniform(
                                    command, 1, translation.data(), sizeof(translation));
                                UiReachedRect reached;
                                emit_intersecting_draws(msaa_pass, seg_draws, ui.texture_pipeline,
                                                        ui.color_pipeline, &reached);
                                msaa_pass.end();

                                // `reached` joins rects that each lie inside a dirty rect, so it
                                // meets at least one of them.
                                const std::optional<UiScissorRect> composited = reached.rect();
                                if (!composited)
                                    return;
                                SDL_GPUColorTargetInfo comp_target{};
                                comp_target.texture = overlay_target;
                                comp_target.load_op = SDL_GPU_LOADOP_LOAD;
                                comp_target.store_op = SDL_GPU_STOREOP_STORE;
                                SdlRenderPass comp_pass{
                                    SDL_BeginGPURenderPass(command, &comp_target, 1, nullptr)};
                                if (!comp_pass)
                                    gpu_error("SDL_BeginGPURenderPass UI overlay partial comp");
                                SDL_SetGPUViewport(comp_pass, &full_viewport);
                                SDL_BindGPUGraphicsPipeline(comp_pass, target_pipeline);
                                SDL_BindGPUVertexBuffers(comp_pass, 0, &vertex_binding, 1);
                                SDL_BindGPUIndexBuffer(comp_pass, &index_binding,
                                                       SDL_GPU_INDEXELEMENTSIZE_32BIT);
                                const SDL_GPUTextureSamplerBinding layer_binding{ui.layer.texture,
                                                                                 ui.sampler};
                                SDL_BindGPUFragmentSamplers(comp_pass, 0, &layer_binding, 1);
                                SdlGpuWriteDevice{}.write_vertex_uniform(
                                    command, 0, full_proj.data(), sizeof(full_proj));
                                SdlGpuWriteDevice{}.write_vertex_uniform(
                                    command, 1, translation.data(), sizeof(translation));
                                for (const SDL_Rect& dirty_clip : dirty_clips) {
                                    const int cl = std::max(composited->left, dirty_clip.x);
                                    const int ct = std::max(composited->top, dirty_clip.y);
                                    const int cr = std::min(composited->left + composited->width,
                                                            dirty_clip.x + dirty_clip.w);
                                    const int cb = std::min(composited->top + composited->height,
                                                            dirty_clip.y + dirty_clip.h);
                                    if (cr <= cl || cb <= ct)
                                        continue;
                                    const SDL_Rect comp_clip{cl, ct, cr - cl, cb - ct};
                                    SDL_SetGPUScissor(comp_pass, &comp_clip);
                                    count_gpu_draw(SDL_DrawGPUIndexedPrimitives, comp_pass, 6, 1,
                                                   frame.composite_first_index, 0, 0);
                                    if (cpu_sample)
                                        ++cpu_sample->draws;
                                }
                                comp_pass.end();
                            },
                            [&](const UiRenderOperation& operation) {
                                if (operation.kind == UiRenderOperation::Kind::ResetLayer) {
                                    if (operation.index < needed_layer.size() &&
                                        needed_layer[operation.index]) {
                                        ui.filters.reset_layer(operation.index);
                                    }
                                    return;
                                }
                                if (operation.kind != UiRenderOperation::Kind::Composite)
                                    return;
                                const UiLayerComposite& comp = frame.composites[operation.index];
                                const bool to_root = comp.destination == 0;
                                const bool exec =
                                    to_root ? (comp.index_count > 0 &&
                                               dirty.overlaps(curr_comp_boxes[operation.index]))
                                            : (comp.destination < needed_layer.size() &&
                                               needed_layer[comp.destination] != 0);
                                if (!exec)
                                    return;
                                if (comp.blend == UiBlendMode::Multiply)
                                    ensure_multiply_pipelines();
                                render_ui_composite_sdl_gpu(
                                    device, command, overlay_target, target_format, ui.vertices,
                                    ui.indices, ui.sampler,
                                    ui_composite_passes(comp, target_pipeline,
                                                        ui.multiply_pipelines),
                                    ui.filters, frame, operation.index,
                                    to_root ? dirty_clips : std::span<const SDL_Rect>{});
                                consume_layer_uses(comp.source, 1);
                                if (!to_root)
                                    consume_layer_uses(comp.destination, 1);
                            });
                    }

                    // Rebuild occupied overlay rects from current frame draws and composites.
                    ui.overlay_dirty_rects.clear();
                    for (std::size_t di = overlay_plan->prefix_end; di < frame.draws.size(); ++di) {
                        const UiRenderDraw& draw = frame.draws[di];
                        if (draw.layer != 0)
                            continue;
                        const std::optional<UiScissorRect> scissor =
                            clamped_ui_scissor(draw, frame.width, frame.height);
                        if (!scissor)
                            continue;
                        if (draw.texture_id && !ui.textures.contains(draw.texture_id))
                            continue;
                        if (curr_draw_meta[di].has_box) {
                            const auto& b = curr_draw_meta[di].box;
                            ui.overlay_dirty_rects.add(
                                UiScissorRect{b.left, b.top, b.right - b.left, b.bottom - b.top});
                        } else {
                            ui.overlay_dirty_rects.add(*scissor);
                        }
                    }
                    for (const UiLayerComposite& comp : frame.composites) {
                        if (comp.destination != 0 || comp.index_count == 0)
                            continue;
                        if (const auto box = detail::ui_indexed_vertex_box(frame, comp.first_index,
                                                                           comp.index_count)) {
                            ui.overlay_dirty_rects.add(UiScissorRect{box->left, box->top,
                                                                     box->right - box->left,
                                                                     box->bottom - box->top});
                        } else {
                            ui.overlay_dirty_rects.add(
                                UiScissorRect{0, 0, static_cast<int>(frame.width),
                                              static_cast<int>(frame.height)});
                        }
                    }
                    ui.filters.finish_frame(device, frame.composites.size());
                    save_prev_overlay();
                } else {
                    const detail::ScopedUiGpuSpan overlay_span(gpu_profile, command, "overlay");
                    ui.overlay_valid = false;
                    ui.overlay_dirty_rects.clear();
                    SDL_GPUColorTargetInfo clear_target{};
                    clear_target.texture = overlay_target;
                    clear_target.load_op = SDL_GPU_LOADOP_CLEAR;
                    clear_target.store_op = SDL_GPU_STOREOP_STORE;
                    clear_target.clear_color = {0, 0, 0, 0};
                    SdlRenderPass clear_pass{
                        SDL_BeginGPURenderPass(command, &clear_target, 1, nullptr)};
                    if (!clear_pass)
                        gpu_error("SDL_BeginGPURenderPass UI overlay clear");
                    clear_pass.end();
                    record_frame_segments(overlay_target, SDL_FColor{0, 0, 0, 0},
                                          overlay_plan->prefix_end, false, false, skip_backdrops,
                                          &ui.overlay_dirty_rects, nullptr);
                    ui.overlay_prefix_end = overlay_plan->prefix_end;
                    ui.overlay_skip_backdrops = skip_backdrops;
                    ui.overlay_valid = true;
                    save_prev_overlay();
                }
            } else {
                ui.filters.pool.advance_frame(device);
            }
            std::vector<SDL_GPUTexture*> prepared_backdrops;
            prepared_backdrops.reserve(overlay_plan->backdrops.size());
            if (!overlay_plan->backdrops.empty()) {
                const detail::ScopedUiGpuSpan backdrop_span(gpu_profile, command, "backdrop");
                for (const UiCanvasBackdropSource& source : overlay_plan->backdrops) {
                    SDL_GPUTexture* const canvas_tex = external_texture(source.canvas_texture_id);
                    if (!canvas_tex) {
                        prepared_backdrops.push_back(nullptr);
                        continue;
                    }
                    prepared_backdrops.push_back(prepare_ui_backdrop_sdl_gpu(
                        device, command, canvas_tex, ui.vertices, ui.indices, ui.sampler,
                        ui.backdrop, frame, source.backdrop_index, ui.filters.pipeline));
                }
            }
            const auto projection = ui_ortho_projection(frame.width, frame.height);
            const std::optional<std::size_t> opaque_draw = overlay_plan->opaque_full_frame_draw;
            const bool prefix_overwrites_target =
                opaque_draw.has_value() && *opaque_draw < overlay_plan->prefix_end &&
                ui.opaque_target_pipeline != nullptr &&
                external_texture(frame.draws[*opaque_draw].texture_id) != nullptr;
            {
                const detail::ScopedUiGpuSpan composite_span(gpu_profile, command, "composite");
                SDL_GPUColorTargetInfo color_target{};
                color_target.texture = target;
                color_target.load_op = prefix_overwrites_target
                                           ? SDL_GPU_LOADOP_DONT_CARE
                                           : ((clear_destination && destination_clear)
                                                  ? SDL_GPU_LOADOP_CLEAR
                                                  : SDL_GPU_LOADOP_LOAD);
                color_target.store_op = SDL_GPU_STOREOP_STORE;
                color_target.clear_color = destination_clear.value_or(SDL_FColor{});
                SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
                if (!pass)
                    gpu_error("SDL_BeginGPURenderPass UI overlay composite");
                SDL_GPUGraphicsPipeline* bound_pass_pipeline =
                    prefix_overwrites_target ? ui.opaque_target_pipeline : target_pipeline;
                SDL_BindGPUGraphicsPipeline(pass, bound_pass_pipeline);
                SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
                SDL_BindGPUIndexBuffer(pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_32BIT);
                SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(),
                                                         sizeof(projection));
                SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                         sizeof(translation));
                SDL_GPUGraphicsPipeline* const color_target_pipeline =
                    sprite_ui_sdl_gpu_color_target_pipeline(ui);
                const std::size_t prefix_start = prefix_overwrites_target ? *opaque_draw : 0u;
                for (std::size_t draw_index = prefix_start; draw_index < overlay_plan->prefix_end;
                     ++draw_index) {
                    const UiRenderDraw& draw = frame.draws[draw_index];
                    const std::optional<UiScissorRect> scissor =
                        clamped_ui_scissor(draw, frame.width, frame.height);
                    if (!scissor)
                        continue;
                    SDL_GPUTexture* texture = nullptr;
                    if (draw.texture_id) {
                        texture = external_texture(draw.texture_id);
                        if (!texture)
                            continue;
                    }
                    const SDL_Rect clip{scissor->left, scissor->top, scissor->width,
                                        scissor->height};
                    SDL_SetGPUScissor(pass, &clip);
                    SDL_GPUGraphicsPipeline* const next_pipeline =
                        (prefix_overwrites_target && draw_index == *opaque_draw)
                            ? ui.opaque_target_pipeline
                            : (texture ? target_pipeline : color_target_pipeline);
                    if (bound_pass_pipeline != next_pipeline) {
                        SDL_BindGPUGraphicsPipeline(pass, next_pipeline);
                        bound_pass_pipeline = next_pipeline;
                    }
                    if (texture) {
                        SDL_GPUSampler* const sampler =
                            draw.nearest_sampling ? ui.nearest_sampler : ui.sampler;
                        const SDL_GPUTextureSamplerBinding texture_binding{texture, sampler};
                        SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
                    }
                    count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass, draw.index_count, 1,
                                   draw.first_index, 0, 0);
                    if (cpu_sample)
                        ++cpu_sample->draws;
                }
                if (bound_pass_pipeline != target_pipeline)
                    SDL_BindGPUGraphicsPipeline(pass, target_pipeline);
                const SDL_Rect full_clip{0, 0, static_cast<int>(frame.width),
                                         static_cast<int>(frame.height)};
                SDL_SetGPUScissor(pass, &full_clip);
                for (std::size_t i = 0; i < overlay_plan->backdrops.size(); ++i) {
                    SDL_GPUTexture* const blurred = prepared_backdrops[i];
                    if (!blurred)
                        continue;
                    const auto& backdrop =
                        frame.backdrops[overlay_plan->backdrops[i].backdrop_index];
                    const SDL_GPUTextureSamplerBinding backdrop_binding{blurred, ui.sampler};
                    SDL_BindGPUFragmentSamplers(pass, 0, &backdrop_binding, 1);
                    count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass,
                                   backdrop.composite_index_count, 1, backdrop.composite_index(), 0,
                                   0);
                    if (cpu_sample)
                        ++cpu_sample->draws;
                }
                if (ui.overlay_dirty_rects.count > 0) {
                    const SDL_GPUTextureSamplerBinding overlay_binding{overlay_target, ui.sampler};
                    SDL_BindGPUFragmentSamplers(pass, 0, &overlay_binding, 1);
                    const int fw = static_cast<int>(frame.width);
                    const int fh = static_cast<int>(frame.height);
                    for (std::size_t ri = 0; ri < ui.overlay_dirty_rects.count; ++ri) {
                        const UiScissorRect& rect = ui.overlay_dirty_rects.rects[ri];
                        const int cl = std::clamp(rect.left, 0, fw);
                        const int ct = std::clamp(rect.top, 0, fh);
                        const int cr = std::clamp(rect.left + rect.width, 0, fw);
                        const int cb = std::clamp(rect.top + rect.height, 0, fh);
                        if (cr <= cl || cb <= ct)
                            continue;
                        const SDL_Rect overlay_clip{cl, ct, cr - cl, cb - ct};
                        SDL_SetGPUScissor(pass, &overlay_clip);
                        count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass, 6, 1,
                                       frame.composite_first_index, 0, 0);
                        if (cpu_sample)
                            ++cpu_sample->draws;
                    }
                }
                pass.end();
            }
        } else {
            ui.overlay_valid = false;
            ui.overlay_dirty_rects.clear();
            ui.prev_overlay.clear();
            ui.overlay.release(device, &ui.filters.pool);
            record_frame_segments(target, destination_clear, 0, true, clear_destination, false,
                                  nullptr, gpu_profile);
        }
    } else {
        ui.overlay_valid = false;
        ui.overlay_dirty_rects.clear();
        ui.prev_overlay.clear();
        ui.overlay.release(device, &ui.filters.pool);
        record_frame_segments(target, destination_clear, 0, false, clear_destination, false,
                              nullptr, gpu_profile);
    }
    if (cpu_sample) {
        cpu_sample->resources_ms = resources_finished - started;
        cpu_sample->texture_upload_ms = textures_uploaded - resources_finished;
        cpu_sample->geometry_upload_ms = geometry_uploaded - textures_uploaded;
        cpu_sample->upload_batch_ms = upload_finished - geometry_uploaded;
        cpu_sample->record_ms = monotonic_milliseconds() - upload_finished;
        cpu_sample->pool_hits = ui.filters.pool.frame_hits;
        cpu_sample->pool_misses = ui.filters.pool.frame_misses;
        cpu_sample->pool_evictions = ui.filters.pool.frame_evictions;
        cpu_sample->pool_bytes = ui.filters.pool.pooled_bytes;
    }
}

inline void release_sprite_ui_sdl_gpu_resources(SDL_GPUDevice* device, SpriteUiSdlResources& ui) {
    ui.backdrop.release(device);
    ui.filters.release(device);
    for (const auto& [id, texture] : ui.textures) {
        static_cast<void>(id);
        if (!texture.resource.is_atlased())
            SDL_ReleaseGPUTexture(device, texture.resource.texture);
    }
    ui.source_atlas.release_all(device);
    ui.layer.release(device);
    ui.overlay.release(device);
    if (ui.vertices)
        SDL_ReleaseGPUBuffer(device, ui.vertices);
    if (ui.indices)
        SDL_ReleaseGPUBuffer(device, ui.indices);
    if (ui.clear_vertices)
        SDL_ReleaseGPUBuffer(device, ui.clear_vertices);
    if (ui.clear_indices)
        SDL_ReleaseGPUBuffer(device, ui.clear_indices);
    if (ui.sampler)
        SDL_ReleaseGPUSampler(device, ui.sampler);
    if (ui.nearest_sampler)
        SDL_ReleaseGPUSampler(device, ui.nearest_sampler);
    if (ui.color_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.color_pipeline);
    if (ui.texture_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.texture_pipeline);
    for (auto pipeline : ui.multiply_pipelines)
        if (pipeline)
            SDL_ReleaseGPUGraphicsPipeline(device, pipeline);
    if (ui.composite_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.composite_pipeline);
    if (ui.color_composite_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.color_composite_pipeline);
    if (ui.opaque_target_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.opaque_target_pipeline);
    if (ui.clear_color_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.clear_color_pipeline);
    ui = {};
}

} // namespace bbl::pal
