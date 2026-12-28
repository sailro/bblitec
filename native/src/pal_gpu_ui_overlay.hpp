#pragma once

// What a changed UI frame repaints of the overlay a backend retains of the last
// one, and whether its geometry has to be uploaded at all.

#include <bblite/byte_hash.hpp>
#include <bblite/pal_ui.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <optional>
#include <type_traits>
#include <utility>
#include <vector>

#include "pal_gpu_ui.hpp"

namespace bbl::pal {

/** The geometry a backend's UI buffers hold; a frame that draws the same skips its upload. */
struct UiUploadedGeometry {
    std::vector<UiRenderVertex> vertices;
    std::vector<std::uint32_t> indices;

    /** Whether `frame`'s geometry has to be uploaded, which it is then held as. */
    [[nodiscard]] bool advance(const UiRenderFrame& frame, bool buffers_replaced) {
        static_assert(std::is_trivially_copyable_v<UiRenderVertex>);
        const bool held =
            !buffers_replaced && vertices.size() == frame.vertices.size() &&
            indices == frame.indices &&
            (vertices.empty() || std::memcmp(vertices.data(), frame.vertices.data(),
                                             vertices.size() * sizeof(UiRenderVertex)) == 0);
        if (held)
            return false;
        vertices = frame.vertices;
        indices = frame.indices;
        return true;
    }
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

namespace detail {

/** A frame's draws and composites by layer (`build_ui_overlay_layer_summary`). */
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

} // namespace detail

/** The hashes and pixel boxes of a frame's draws and composites. */
struct UiOverlayFrameMeta {
    struct Draw {
        std::uint64_t hash = 0;
        detail::UiPixelBox box{};
        bool has_box = false;
    };
    std::vector<Draw> draws;
    std::vector<std::uint64_t> composite_hashes;
    std::vector<detail::UiPixelBox> composite_boxes;
};

/** The frame a retained overlay holds, for the next one to compare against. */
struct SpriteUiOverlaySnapshot {
    bool valid = false;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t layer_count = 0;
    std::size_t prefix_end = 0;
    bool skip_backdrops = false;
    std::vector<UiRenderVertex> vertices;
    std::vector<std::uint32_t> indices;
    std::vector<UiRenderDraw> draws;
    UiOverlayFrameMeta meta;
    std::vector<UiLayerComposite> composites;
    std::vector<UiRenderOperation> operations;
    std::vector<UiBoundedLayer> bounded_layers;
    /** The summary of the members above, once a partial plan built it. */
    std::optional<detail::UiOverlayLayerSummary> layer_summary;

    void clear() { *this = {}; }

    /** Holds `frame`, drawn from `overlay_prefix_end` on, over its hashes and boxes. */
    void retain(const UiRenderFrame& frame, std::size_t overlay_prefix_end, bool backdrops_skipped,
                UiOverlayFrameMeta&& frame_meta,
                std::optional<detail::UiOverlayLayerSummary>&& summary) {
        valid = true;
        width = frame.width;
        height = frame.height;
        layer_count = frame.layer_count;
        prefix_end = overlay_prefix_end;
        skip_backdrops = backdrops_skipped;
        vertices = frame.vertices;
        indices = frame.indices;
        draws = frame.draws;
        meta = std::move(frame_meta);
        composites = frame.composites;
        operations = frame.operations;
        bounded_layers = frame.bounded_layers;
        layer_summary = std::move(summary);
    }
};

namespace detail {

inline std::uint64_t ui_overlay_hash_vertex(std::uint64_t h, const UiRenderVertex& v) noexcept {
    static_assert(sizeof(UiRenderVertex) == 20);
    static_assert(std::is_trivially_copyable_v<UiRenderVertex>);
    std::array<std::uint32_t, 5> words{};
    std::memcpy(words.data(), &v, sizeof(UiRenderVertex));
    for (const std::uint32_t w : words)
        hash_combine(h, w);
    return h;
}

inline UiOverlayFrameMeta::Draw ui_overlay_draw_meta(const UiRenderFrame& frame,
                                                     const UiRenderDraw& draw) noexcept {
    UiOverlayFrameMeta::Draw meta{};
    std::uint64_t h = fnv1a_64_basis;
    // Omit draw.layer so non-zero layer draws match across layer-id shifts when another layer is
    // added or removed.
    hash_combine(h, draw.texture_id);
    hash_combine(h, (static_cast<std::uint64_t>(static_cast<std::uint32_t>(draw.scissor_x)) << 32) |
                        static_cast<std::uint32_t>(draw.scissor_y));
    hash_combine(h, (static_cast<std::uint64_t>(draw.scissor_width) << 32) | draw.scissor_height);
    hash_combine(h, (static_cast<std::uint64_t>(draw.index_count) << 1) |
                        (draw.nearest_sampling ? 1u : 0u));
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

/**
 * Whether the `count` vertices `ai` indexes from `a_first` are, byte for byte, those `bi`
 * indexes from `b_first`. False when either range leaves its buffers.
 */
inline bool ui_indexed_vertices_equal(const std::vector<UiRenderVertex>& av,
                                      const std::vector<std::uint32_t>& ai, std::uint32_t a_first,
                                      const std::vector<UiRenderVertex>& bv,
                                      const std::vector<std::uint32_t>& bi, std::uint32_t b_first,
                                      std::uint32_t count) noexcept {
    if (a_first > ai.size() || count > ai.size() - a_first || b_first > bi.size() ||
        count > bi.size() - b_first)
        return false;
    for (std::uint32_t k = 0; k < count; ++k) {
        const std::uint32_t via = ai[a_first + k];
        const std::uint32_t vib = bi[b_first + k];
        if (via >= av.size() || vib >= bv.size())
            return false;
        if (std::memcmp(&av[via], &bv[vib], sizeof(UiRenderVertex)) != 0)
            return false;
    }
    return true;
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
    return ui_indexed_vertices_equal(av, ai, a.first_index, bv, bi, b.first_index, a.index_count);
}

inline std::uint64_t ui_overlay_hash_float(std::uint64_t h, float value) noexcept {
    std::uint32_t bits = 0;
    std::memcpy(&bits, &value, sizeof(bits));
    hash_combine(h, bits);
    return h;
}

inline std::pair<std::uint64_t, UiPixelBox>
ui_overlay_composite_meta(const UiRenderFrame& frame, const UiLayerComposite& c) noexcept {
    std::uint64_t h = fnv1a_64_basis;
    // Hash destination==0 vs non-zero rather than raw layer IDs so layer-id shifts stay stable.
    hash_combine(h, c.destination == 0 ? 0u : 1u);
    hash_combine(h, (static_cast<std::uint64_t>(static_cast<std::uint32_t>(c.left)) << 32) |
                        static_cast<std::uint32_t>(c.top));
    hash_combine(h, (static_cast<std::uint64_t>(c.width) << 32) | c.height);
    hash_combine(h, (static_cast<std::uint64_t>(c.index_count) << 4) |
                        static_cast<std::uint64_t>(c.blend));
    hash_combine(h, c.filters.size());
    for (const UiFilter& f : c.filters) {
        hash_combine(h, static_cast<std::uint64_t>(f.kind));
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
    return ui_indexed_vertices_equal(av, ai, a.first_index, bv, bi, b.first_index, a.index_count);
}

/** `frame`'s hashes and boxes, its draws' from `prefix_end` on. */
inline UiOverlayFrameMeta ui_overlay_frame_meta(const UiRenderFrame& frame,
                                                std::size_t prefix_end) {
    UiOverlayFrameMeta meta;
    meta.draws.resize(frame.draws.size());
    for (std::size_t index = prefix_end; index < frame.draws.size(); ++index)
        meta.draws[index] = ui_overlay_draw_meta(frame, frame.draws[index]);
    meta.composite_hashes.reserve(frame.composites.size());
    meta.composite_boxes.reserve(frame.composites.size());
    for (const UiLayerComposite& composite : frame.composites) {
        const auto [hash, box] = ui_overlay_composite_meta(frame, composite);
        meta.composite_hashes.push_back(hash);
        meta.composite_boxes.push_back(box);
    }
    return meta;
}

/**
 * What a changed frame repaints of the retained overlay: nothing, the disjoint `dirty_rects`,
 * or all of it. `layer_summary` is the frame's, when the plan built it, for the snapshot the
 * frame becomes.
 */
struct UiOverlayPartialPlan {
    enum class Status { fallback_full, unchanged, partial };
    Status status = Status::fallback_full;
    UiOverlayDirtyRects dirty_rects;
    std::optional<UiOverlayLayerSummary> layer_summary;
};

inline UiOverlayLayerSummary
build_ui_overlay_layer_summary(std::uint32_t width, std::uint32_t height, std::uint32_t layer_count,
                               std::size_t prefix_end, const std::vector<UiRenderDraw>& draws,
                               const UiOverlayFrameMeta& meta,
                               const std::vector<UiLayerComposite>& composites,
                               const std::vector<UiRenderOperation>& operations,
                               const std::vector<UiBoundedLayer>& bounded_layers) {
    UiOverlayLayerSummary sum{};
    if (meta.draws.size() != draws.size() || meta.composite_hashes.size() != composites.size() ||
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
        const std::size_t op_end = std::max(prefix_end, static_cast<std::size_t>(op.before_draw));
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

            std::uint64_t h = meta.composite_hashes[op.index];
            hash_combine(
                h,
                (static_cast<std::uint64_t>(static_cast<std::uint32_t>(src_layer.rect.x)) << 32) |
                    static_cast<std::uint32_t>(src_layer.rect.y));
            hash_combine(
                h, (static_cast<std::uint64_t>(static_cast<std::uint32_t>(src_layer.rect.width))
                    << 32) |
                       static_cast<std::uint32_t>(src_layer.rect.height));
            hash_combine(h, draw_count);
            for (std::uint32_t k = 0; k < draw_count; ++k)
                hash_combine(h, meta.draws[src_layer.draws[k]].hash);
            hash_combine(h, nested_count);
            for (std::uint32_t m = 0; m < nested_count; ++m) {
                const auto& ref = src_layer.nested_composites[m];
                hash_combine(h, ref.draws_before);
                hash_combine(h, sum.full_comp_hashes[ref.composite_index]);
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

inline UiOverlayPartialPlan compute_ui_overlay_partial_plan(SpriteUiOverlaySnapshot& prev,
                                                            const UiRenderFrame& frame,
                                                            std::size_t prefix_end,
                                                            bool skip_backdrops,
                                                            const UiOverlayFrameMeta& meta) {
    UiOverlayPartialPlan plan{};
    if (!prev.valid || prev.width != frame.width || prev.height != frame.height ||
        prev.prefix_end != prefix_end || prev.skip_backdrops != skip_backdrops ||
        (!frame.backdrops.empty() && !skip_backdrops) ||
        frame.composite_first_index + 6u > frame.indices.size()) {
        return plan;
    }

    if (!prev.layer_summary) {
        prev.layer_summary = build_ui_overlay_layer_summary(
            prev.width, prev.height, prev.layer_count, prev.prefix_end, prev.draws, prev.meta,
            prev.composites, prev.operations, prev.bounded_layers);
    }
    const UiOverlayLayerSummary& prev_sum = *prev.layer_summary;
    plan.layer_summary = build_ui_overlay_layer_summary(
        frame.width, frame.height, frame.layer_count, prefix_end, frame.draws, meta,
        frame.composites, frame.operations, frame.bounded_layers);
    const UiOverlayLayerSummary& curr_sum = *plan.layer_summary;
    if (!prev_sum.valid || !curr_sum.valid)
        return plan;

    const auto draw_eq = [&](std::size_t prev_i, std::size_t ci, bool match_layer) noexcept {
        return prev.meta.draws[prev_i].hash == meta.draws[ci].hash &&
               ui_overlay_draws_equal(prev.vertices, prev.indices, prev.draws[prev_i],
                                      frame.vertices, frame.indices, frame.draws[ci], match_layer);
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
    const auto item_eq = [&](std::size_t prev_i, std::size_t ci) -> bool {
        if (prev_items[prev_i].is_composite != curr_items[ci].is_composite)
            return false;
        if (!prev_items[prev_i].is_composite)
            return draw_eq(prev_items[prev_i].index, curr_items[ci].index, true);
        return comp_eq(comp_eq, prev_items[prev_i].index, curr_items[ci].index);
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
    const auto mark_prev_changed = [&](std::size_t prev_i) noexcept -> bool {
        const auto& item = prev_items[prev_i];
        if (!item.is_composite) {
            if (!prev.meta.draws[item.index].has_box)
                return false;
            include_dirty(prev.meta.draws[item.index].box);
            return true;
        }
        const UiLayerComposite& comp = prev.composites[item.index];
        if (prev_sum.layers[comp.source].has_nested)
            return false;
        if (comp.index_count > 0) {
            if (item.index >= prev.meta.composite_boxes.size())
                return false;
            include_dirty(prev.meta.composite_boxes[item.index]);
        }
        return true;
    };
    const auto mark_curr_changed = [&](std::size_t ci) noexcept -> bool {
        const auto& item = curr_items[ci];
        if (!item.is_composite) {
            if (!meta.draws[item.index].has_box)
                return false;
            include_dirty(meta.draws[item.index].box);
            return true;
        }
        const UiLayerComposite& comp = frame.composites[item.index];
        if (curr_sum.layers[comp.source].has_nested)
            return false;
        if (comp.index_count > 0) {
            if (item.index >= meta.composite_boxes.size())
                return false;
            include_dirty(meta.composite_boxes[item.index]);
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

} // namespace bbl::pal
