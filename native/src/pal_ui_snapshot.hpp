#pragma once

#include "pal_ui_filter.hpp"
#include <cstring>
#include <optional>
#include <span>
#include <string>
#include <unordered_map>
namespace bbl::pal {

using UiSnapshotPixel = std::array<float, 4>;

/** Leaves the pixels a vector grows by uninitialized: a snapshot clears or writes them itself. */
struct UiSnapshotAllocator : std::allocator<UiSnapshotPixel> {
    template <class Other> struct rebind {
        using other = UiSnapshotAllocator;
    };
    void construct(UiSnapshotPixel* pixel) noexcept {
        ::new (static_cast<void*>(pixel)) UiSnapshotPixel;
    }
};
using UiSnapshotPixels = std::vector<UiSnapshotPixel, UiSnapshotAllocator>;

struct UiSnapshotScratch {
    using Pixel = UiSnapshotPixel;
    std::vector<UiSnapshotPixels> buffers;

    UiSnapshotPixels acquire(std::size_t count, bool zero = true) {
        std::size_t best = buffers.size();
        for (std::size_t i = 0; i < buffers.size(); ++i) {
            if (buffers[i].capacity() >= count) {
                if (best == buffers.size() || buffers[i].capacity() < buffers[best].capacity())
                    best = i;
            }
        }
        if (best == buffers.size() && !buffers.empty()) {
            best = 0;
            for (std::size_t i = 1; i < buffers.size(); ++i) {
                if (buffers[i].capacity() > buffers[best].capacity())
                    best = i;
            }
        }
        UiSnapshotPixels buf;
        if (best != buffers.size()) {
            buf = std::move(buffers[best]);
            buffers[best] = std::move(buffers.back());
            buffers.pop_back();
        }
        buf.resize(count);
        if (zero && count > 0)
            std::memset(buf.data(), 0, count * sizeof(Pixel));
        return buf;
    }

    void release(UiSnapshotPixels&& buf) {
        if (buf.capacity() == 0 || buffers.size() >= 8)
            return;
        std::size_t retained_bytes = buf.capacity() * sizeof(Pixel);
        for (const auto& existing : buffers)
            retained_bytes += existing.capacity() * sizeof(Pixel);
        if (retained_bytes > 32u * 1024u * 1024u)
            return;
        buffers.push_back(std::move(buf));
    }
};

/** RmlUi caches generated decorations as CPU-owned textures. Replay only the
 * captured layer, using the same ordered filter plan as the GPU consumers. */
struct UiSnapshotSurface {
    using Pixel = UiSnapshotPixel;
    int left = 0, top = 0;
    std::uint32_t width = 0, height = 0;
    std::uint32_t samples = 1;
    /** The first sample of each pixel, and of the others too until the pixel is split. */
    UiSnapshotPixels pixels;
    /** The other samples of each split pixel. */
    UiSnapshotPixels edges;
    std::vector<std::uint8_t> split;

    UiSnapshotSurface() = default;
    UiSnapshotSurface(int x, int y, std::uint32_t w, std::uint32_t h, std::uint32_t sample_count,
                      UiSnapshotScratch& scratch, bool zero = true)
        : left(x), top(y), width(w), height(h), samples(sample_count),
          pixels(scratch.acquire(static_cast<std::size_t>(w) * h, zero)) {
        if (samples > 1) {
            edges = scratch.acquire(pixels.size() * (samples - 1), false);
            split.resize(pixels.size());
        }
    }

    void release(UiSnapshotScratch& scratch) {
        scratch.release(std::move(pixels));
        scratch.release(std::move(edges));
    }

    /** `dst` under `src`, whose premultiplied color `multiply` scales by what it covers. */
    static void composite_pixel(Pixel& dst, const Pixel& src, bool multiply) {
        const float inv_a = 1.f - src[3];
        if (multiply) {
            for (int i = 0; i < 3; ++i)
                dst[i] = src[i] * (dst[i] + (1.f - dst[3])) + dst[i] * inv_a;
            dst[3] = src[3] + dst[3] * inv_a;
            return;
        }
        for (int i = 0; i < 4; ++i)
            dst[i] = src[i] + dst[i] * inv_a;
    }

    std::size_t index_at(int x, int y) const noexcept {
        return static_cast<std::size_t>(y - top) * width + static_cast<std::size_t>(x - left);
    }

    /** `write(sample, pixel)` for the samples of a pixel `mask` covers, all of them at once
     * while they are equal. */
    template <class Write>
    void write_samples(std::size_t index, std::uint32_t mask, Write&& write) {
        if (mask == 0)
            return;
        if (samples == 1 || (!split[index] && mask == (1u << samples) - 1u)) {
            write(pixels[index]);
            return;
        }
        Pixel* rest = edges.data() + index * (samples - 1);
        if (!split[index]) {
            split[index] = 1;
            std::fill_n(rest, samples - 1, pixels[index]);
        }
        if (mask & 1u)
            write(pixels[index]);
        for (std::uint32_t sample = 1; sample < samples; ++sample)
            if (mask & (1u << sample))
                write(rest[sample - 1]);
    }

    /** The mean of a pixel's samples. */
    Pixel resolved(std::size_t index) const {
        if (samples == 1 || !split[index])
            return pixels[index];
        const Pixel* rest = edges.data() + index * (samples - 1);
        const float inverse = 1.f / static_cast<float>(samples);
        Pixel sum = pixels[index];
        for (std::size_t channel = 0; channel < 4; ++channel) {
            for (std::uint32_t sample = 1; sample < samples; ++sample)
                sum[channel] += rest[sample - 1][channel];
            sum[channel] *= inverse;
        }
        return sum;
    }

    Pixel read(int x, int y) const {
        if (x < left || y < top || x - left >= static_cast<int>(width) ||
            y - top >= static_cast<int>(height))
            return {};
        return resolved(index_at(x, y));
    }

    template <class Read>
    static Pixel sample(std::uint32_t w, std::uint32_t h, float u, float v, bool nearest,
                        Read&& read) {
        const float x = u * w - .5f, y = v * h - .5f;
        const int x0 = static_cast<int>(std::floor(x)), y0 = static_cast<int>(std::floor(y));
        const auto clamped = [&](int px, int py) {
            return read(std::clamp(px, 0, static_cast<int>(w) - 1),
                        std::clamp(py, 0, static_cast<int>(h) - 1));
        };
        if (nearest)
            return clamped(static_cast<int>(std::floor(x + .5f)),
                           static_cast<int>(std::floor(y + .5f)));
        const auto a = clamped(x0, y0), b = clamped(x0 + 1, y0), c = clamped(x0, y0 + 1),
                   d = clamped(x0 + 1, y0 + 1);
        const float fx = x - x0, fy = y - y0;
        Pixel result{};
        for (std::size_t i = 0; i < 4; ++i)
            result[i] =
                (a[i] * (1 - fx) + b[i] * fx) * (1 - fy) + (c[i] * (1 - fx) + d[i] * fx) * fy;
        return result;
    }

    Pixel sample(float u, float v) const {
        if (!width || !height || u < 0 || u > 1 || v < 0 || v > 1)
            return {};
        return sample(width, height, u, v, false,
                      [&](int x, int y) { return read(left + x, top + y); });
    }

    struct TriangleRasterSetup {
        UiRenderVertex a{}, b{}, c{};
        int x0 = 0, y0 = 0, x1 = 0, y1 = 0;
        float inv_area = 0.f;
        float da_dx = 0.f, da_dy = 0.f, db_dx = 0.f, db_dy = 0.f, dc_dx = 0.f, dc_dy = 0.f;
        float min_da = 0.f, min_db = 0.f, min_dc = 0.f;
        float max_da = 0.f, max_db = 0.f, max_dc = 0.f;
        bool top_left_a = false, top_left_b = false, top_left_c = false;
        std::array<float, 4> off_a{}, off_b{}, off_c{};
        float row_wa = 0.f, row_wb = 0.f, row_wc = 0.f;

        static bool test_edge(float edge, bool top_left) noexcept {
            return edge > 0.f || (edge == 0.f && top_left);
        }

        bool init(UiRenderVertex v0, UiRenderVertex v1, UiRenderVertex v2, int cx0, int cy0,
                  int cx1, int cy1, std::uint32_t sample_count) noexcept {
            const auto point = [](const UiRenderVertex& vertex) noexcept -> UiClipPoint {
                return {vertex.x, vertex.y};
            };
            float area = ui_clip_side(point(v0), point(v1), point(v2));
            if (std::abs(area) < 1e-6f)
                return false;
            if (area < 0.f) {
                std::swap(v1, v2);
                area = -area;
            }
            a = v0;
            b = v1;
            c = v2;
            x0 = std::max(cx0, static_cast<int>(std::floor(std::min({a.x, b.x, c.x}))));
            y0 = std::max(cy0, static_cast<int>(std::floor(std::min({a.y, b.y, c.y}))));
            x1 = std::min(cx1, static_cast<int>(std::ceil(std::max({a.x, b.x, c.x}))));
            y1 = std::min(cy1, static_cast<int>(std::ceil(std::max({a.y, b.y, c.y}))));
            if (x0 >= x1 || y0 >= y1)
                return false;
            inv_area = 1.f / area;
            // Edge function E(from, to, p) = (to.x - from.x)*(p.y - from.y) - (to.y - from.y)*(p.x - from.x)
            da_dx = -(c.y - b.y);
            da_dy = (c.x - b.x);
            db_dx = -(a.y - c.y);
            db_dy = (a.x - c.x);
            dc_dx = -(b.y - a.y);
            dc_dy = (b.x - a.x);
            top_left_a = (c.y < b.y || (c.y == b.y && c.x > b.x));
            top_left_b = (a.y < c.y || (a.y == c.y && a.x > c.x));
            top_left_c = (b.y < a.y || (b.y == a.y && b.x > a.x));
            min_da = std::min(0.f, da_dx) + std::min(0.f, da_dy);
            min_db = std::min(0.f, db_dx) + std::min(0.f, db_dy);
            min_dc = std::min(0.f, dc_dx) + std::min(0.f, dc_dy);
            max_da = std::max(0.f, da_dx) + std::max(0.f, da_dy);
            max_db = std::max(0.f, db_dx) + std::max(0.f, db_dy);
            max_dc = std::max(0.f, dc_dx) + std::max(0.f, dc_dy);
            constexpr std::array<UiClipPoint, 4> positions{
                {{.375f, .125f}, {.875f, .375f}, {.125f, .625f}, {.625f, .875f}}};
            for (std::uint32_t s = 0; s < sample_count; ++s) {
                const auto o = sample_count == 1 ? UiClipPoint{.5f, .5f} : positions[s];
                off_a[s] = da_dx * o[0] + da_dy * o[1];
                off_b[s] = db_dx * o[0] + db_dy * o[1];
                off_c[s] = dc_dx * o[0] + dc_dy * o[1];
            }
            const UiClipPoint start_p{static_cast<float>(x0), static_cast<float>(y0)};
            row_wa = ui_clip_side(point(b), point(c), start_p);
            row_wb = ui_clip_side(point(c), point(a), start_p);
            row_wc = ui_clip_side(point(a), point(b), start_p);
            return true;
        }

        /** The samples the triangle covers of the pixel whose corner has these edge functions. */
        std::uint32_t coverage(std::uint32_t sample_count, float wa, float wb,
                               float wc) const noexcept {
            if (wa + min_da > 0.f && wb + min_db > 0.f && wc + min_dc > 0.f)
                return (1u << sample_count) - 1u;
            std::uint32_t mask = 0;
            for (std::uint32_t s = 0; s < sample_count; ++s)
                if (test_edge(wa + off_a[s], top_left_a) && test_edge(wb + off_b[s], top_left_b) &&
                    test_edge(wc + off_c[s], top_left_c))
                    mask |= 1u << s;
            return mask;
        }

        /**
         * `cell(x, y, wa, wb, wc)` for each pixel of the triangle's box that one of its samples
         * may cover, row by row; `wa`, `wb` and `wc` are the edge functions at the pixel's
         * corner. Each is monotone along a row, so these pixels are consecutive.
         */
        template <class Cell> void for_each_covered_cell(Cell&& cell) const {
            float next_row_wa = row_wa, next_row_wb = row_wb, next_row_wc = row_wc;
            for (int y = y0; y < y1; ++y) {
                float px_wa = next_row_wa, px_wb = next_row_wb, px_wc = next_row_wc;
                bool entered = false;
                for (int x = x0; x < x1; ++x) {
                    const bool out_a = px_wa + max_da < 0.f, out_b = px_wb + max_db < 0.f,
                               out_c = px_wc + max_dc < 0.f;
                    if (!(out_a || out_b || out_c)) {
                        entered = true;
                        cell(x, y, px_wa, px_wb, px_wc);
                    } else if (entered || (out_a && da_dx <= 0.f) || (out_b && db_dx <= 0.f) ||
                               (out_c && dc_dx <= 0.f)) {
                        break;
                    }
                    px_wa += da_dx;
                    px_wb += db_dx;
                    px_wc += dc_dx;
                }
                next_row_wa += da_dy;
                next_row_wb += db_dy;
                next_row_wc += dc_dy;
            }
        }
    };

    /**
     * Rasterize a 1:1 pixel-aligned white composite (such as a blurred outer or inset box-shadow)
     * directly from a resolved single-sample source surface, matching GPU center-evaluated MSAA
     * and skipping transparent texels without per-subpixel bilinear sampling.
     */
    void draw_aligned_composite(const UiRenderFrame& frame, std::uint32_t first,
                                std::uint32_t count, const UiSnapshotSurface& source, int src_left,
                                int src_top, bool multiply) {
        const auto* verts = frame.vertices.data();
        const auto* idxs = frame.indices.data();
        const int cx0 = std::max(left, src_left);
        const int cy0 = std::max(top, src_top);
        const int cx1 =
            std::min(left + static_cast<int>(width), src_left + static_cast<int>(source.width));
        const int cy1 =
            std::min(top + static_cast<int>(height), src_top + static_cast<int>(source.height));
        if (cx0 >= cx1 || cy0 >= cy1)
            return;
        for (std::size_t index = first; index + 2 < static_cast<std::size_t>(first) + count;
             index += 3) {
            TriangleRasterSetup tri;
            if (!tri.init(verts[idxs[index]], verts[idxs[index + 1]], verts[idxs[index + 2]], cx0,
                          cy0, cx1, cy1, samples))
                continue;
            tri.for_each_covered_cell([&](int x, int y, float px_wa, float px_wb, float px_wc) {
                const Pixel& src =
                    source.pixels.data()[static_cast<std::size_t>(y - src_top) * source.width +
                                         static_cast<std::size_t>(x - src_left)];
                if (!(src[3] > 0.f || src[0] != 0.f || src[1] != 0.f || src[2] != 0.f))
                    return;
                write_samples(index_at(x, y), tri.coverage(samples, px_wa, px_wb, px_wc),
                              [&](Pixel& dst) { composite_pixel(dst, src, multiply); });
            });
        }
    }

    template <class Shade>
    void draw(const UiRenderFrame& frame, std::uint32_t first, std::uint32_t count, int clip_left,
              int clip_top, std::uint32_t clip_width, std::uint32_t clip_height, Shade&& shade,
              bool constant_white_shade = false, bool multiply = false) {
        const auto* verts = frame.vertices.data();
        const auto* idxs = frame.indices.data();
        const int max_x = left + static_cast<int>(width);
        const int max_y = top + static_cast<int>(height);
        const int cx1 = std::min(max_x, clip_left + static_cast<int>(clip_width));
        const int cy1 = std::min(max_y, clip_top + static_cast<int>(clip_height));
        const int cx0 = std::max(left, clip_left);
        const int cy0 = std::max(top, clip_top);
        if (cx0 >= cx1 || cy0 >= cy1)
            return;
        for (std::size_t index = first; index + 2 < static_cast<std::size_t>(first) + count;
             index += 3) {
            TriangleRasterSetup tri;
            if (!tri.init(verts[idxs[index]], verts[idxs[index + 1]], verts[idxs[index + 2]], cx0,
                          cy0, cx1, cy1, samples))
                continue;
            const auto& a = tri.a;
            const auto& b = tri.b;
            const auto& c = tri.c;
            const bool flat_color = constant_white_shade && a.red == b.red && b.red == c.red &&
                                    a.green == b.green && b.green == c.green && a.blue == b.blue &&
                                    b.blue == c.blue && a.alpha == b.alpha && b.alpha == c.alpha;
            const Pixel flat_src{a.red / 255.f, a.green / 255.f, a.blue / 255.f, a.alpha / 255.f};
            tri.for_each_covered_cell([&](int x, int y, float px_wa, float px_wb, float px_wc) {
                const std::uint32_t mask = tri.coverage(samples, px_wa, px_wb, px_wc);
                if (flat_color) {
                    write_samples(index_at(x, y), mask,
                                  [&](Pixel& dst) { composite_pixel(dst, flat_src, false); });
                    return;
                }
                for (std::uint32_t s = 0; s < samples; ++s) {
                    if (!(mask & (1u << s)))
                        continue;
                    const float wa = px_wa + tri.off_a[s];
                    const float wb = px_wb + tri.off_b[s];
                    const float wc = px_wc + tri.off_c[s];
                    const float u = (wa * a.u + wb * b.u + wc * c.u) * tri.inv_area;
                    const float v = (wa * a.v + wb * b.v + wc * c.v) * tri.inv_area;
                    auto source = shade(u, v);
                    const float cr = (wa * a.red + wb * b.red + wc * c.red) * tri.inv_area / 255.f;
                    const float cg =
                        (wa * a.green + wb * b.green + wc * c.green) * tri.inv_area / 255.f;
                    const float cb =
                        (wa * a.blue + wb * b.blue + wc * c.blue) * tri.inv_area / 255.f;
                    const float ca =
                        (wa * a.alpha + wb * b.alpha + wc * c.alpha) * tri.inv_area / 255.f;
                    source[0] *= cr;
                    source[1] *= cg;
                    source[2] *= cb;
                    source[3] *= ca;
                    write_samples(index_at(x, y), 1u << s,
                                  [&](Pixel& dst) { composite_pixel(dst, source, multiply); });
                }
            });
        }
    }
};

inline UiSnapshotSurface resolve_ui_snapshot(const UiSnapshotSurface& source,
                                             const UiLayerComposite& composite,
                                             UiSnapshotScratch& scratch) {
    const int width = static_cast<int>(composite.width);
    const int height = static_cast<int>(composite.height);
    // The part of the composite the source covers.
    const int x0 = std::clamp(source.left - composite.left, 0, width);
    const int y0 = std::clamp(source.top - composite.top, 0, height);
    const int x1 =
        std::clamp(source.left + static_cast<int>(source.width) - composite.left, x0, width);
    const int y1 =
        std::clamp(source.top + static_cast<int>(source.height) - composite.top, y0, height);
    const bool covered = x0 == 0 && y0 == 0 && x1 == width && y1 == height;
    UiSnapshotSurface snapshot(0, 0, composite.width, composite.height, 1, scratch, !covered);
    if (x0 == x1)
        return snapshot;
    for (int y = y0; y < y1; ++y) {
        auto* row = snapshot.pixels.data() + static_cast<std::size_t>(y) * composite.width;
        const std::size_t first = source.index_at(composite.left + x0, composite.top + y);
        std::copy_n(source.pixels.data() + first, x1 - x0, row + x0);
        if (source.samples == 1)
            continue;
        for (int x = x0; x < x1; ++x)
            if (const std::size_t index = first + static_cast<std::size_t>(x - x0);
                source.split[index])
                row[x] = source.resolved(index);
    }
    return snapshot;
}

/**
 * One pass of a separable blur: `lines` lines `line_step` apart, of `count` pixels `step` apart.
 * Equal neighbor lines, and equal neighbor windows of a line, are blurred once: most of a
 * shadow is flat or repeats along an axis.
 */
inline void blur_ui_snapshot(const UiSnapshotPixel* input, UiSnapshotPixel* output,
                             std::size_t lines, std::size_t line_step, int count, std::size_t step,
                             const std::array<float, 20>& weights, int radius) {
    const auto equal = [](const UiSnapshotPixel& a, const UiSnapshotPixel& b) {
        return std::memcmp(&a, &b, sizeof(a)) == 0;
    };
    for (std::size_t line = 0; line < lines; ++line) {
        const auto* in = input + line * line_step;
        auto* out = output + line * line_step;
        const auto at = [&](int position) { return static_cast<std::size_t>(position) * step; };
        int matching = 0;
        while (line > 0 && matching < count &&
               equal(in[at(matching)], *(in + at(matching) - line_step)))
            ++matching;
        if (line > 0 && matching == count) {
            for (int position = 0; position < count; ++position)
                out[at(position)] = *(out + at(position) - line_step);
            continue;
        }
        // How many pixels up to `last` equal the one before them.
        int last = 0, run = 0;
        for (int position = 0; position < count; ++position) {
            while (last < std::min(position + radius, count - 1)) {
                ++last;
                run = equal(in[at(last)], in[at(last - 1)]) ? run + 1 : 0;
            }
            UiSnapshotPixel sum{};
            const auto add = [&](const UiSnapshotPixel& pixel, float weight) {
                for (std::size_t channel = 0; channel < 4; ++channel)
                    sum[channel] += pixel[channel] * weight;
            };
            if (position < radius || position + radius >= count) {
                for (int tap = std::max(-radius, -position);
                     tap <= std::min(radius, count - 1 - position); ++tap)
                    add(in[at(position + tap)], weights[static_cast<std::size_t>(std::abs(tap))]);
            } else if (position > radius && run > 2 * radius) {
                sum = out[at(position - 1)];
            } else {
                add(in[at(position)], weights[0]);
                for (int tap = 1; tap <= radius; ++tap) {
                    const auto& before = in[at(position - tap)];
                    const auto& after = in[at(position + tap)];
                    UiSnapshotPixel pair;
                    for (std::size_t channel = 0; channel < 4; ++channel)
                        pair[channel] = before[channel] + after[channel];
                    add(pair, weights[static_cast<std::size_t>(tap)]);
                }
            }
            out[at(position)] = sum;
        }
    }
}

/** The input at each pixel center of the output, as `UiSnapshotSurface::sample` reads it. */
inline void resize_ui_snapshot(const UiSnapshotSurface& input, UiSnapshotSurface& output) {
    struct Tap {
        std::size_t before, after;
        float fraction;
    };
    const auto tap_at = [](std::uint32_t position, std::uint32_t count, std::uint32_t size) {
        const float center = (position + .5f) / count * size - .5f;
        const int before = static_cast<int>(std::floor(center));
        const int end = static_cast<int>(size) - 1;
        return Tap{static_cast<std::size_t>(std::clamp(before, 0, end)),
                   static_cast<std::size_t>(std::clamp(before + 1, 0, end)), center - before};
    };
    std::vector<Tap> columns(output.width);
    for (std::uint32_t x = 0; x < output.width; ++x)
        columns[x] = tap_at(x, output.width, input.width);
    for (std::uint32_t y = 0; y < output.height; ++y) {
        const Tap row = tap_at(y, output.height, input.height);
        const auto* above = input.pixels.data() + row.before * input.width;
        const auto* below = input.pixels.data() + row.after * input.width;
        auto* out = output.pixels.data() + static_cast<std::size_t>(y) * output.width;
        for (std::uint32_t x = 0; x < output.width; ++x) {
            const Tap& column = columns[x];
            const auto &a = above[column.before], &b = above[column.after],
                       &c = below[column.before], &d = below[column.after];
            const float fx = column.fraction, fy = row.fraction;
            UiSnapshotPixel pixel;
            for (std::size_t i = 0; i < 4; ++i)
                pixel[i] =
                    (a[i] * (1 - fx) + b[i] * fx) * (1 - fy) + (c[i] * (1 - fx) + d[i] * fx) * fy;
            out[x] = pixel;
        }
    }
}

inline UiSnapshotSurface filter_ui_snapshot(const UiSnapshotSurface& source,
                                            const UiSnapshotSurface& destination,
                                            const UiLayerComposite& composite,
                                            UiSnapshotScratch& scratch) {
    using Surface = UiFilterSurface;
    std::array<UiSnapshotSurface, static_cast<std::size_t>(Surface::Count)> surfaces;
    surfaces[static_cast<std::size_t>(Surface::Snapshot)] =
        resolve_ui_snapshot(source, composite, scratch);
    if (composite.blend == UiBlendMode::Difference)
        surfaces[static_cast<std::size_t>(Surface::Backdrop)] =
            resolve_ui_snapshot(destination, composite, scratch);
    const auto plan = ui_filter_plan(composite);
    for (const auto& pass : plan.draws) {
        const auto& input = surfaces[static_cast<std::size_t>(pass.input)];
        const auto& secondary = surfaces[static_cast<std::size_t>(pass.secondary)];
        const auto& uniforms = pass.uniforms;
        const int mode = static_cast<int>(uniforms.parameters[0]);
        const bool same_size =
            input.width == pass.width && input.height == pass.height && input.samples == 1;
        UiSnapshotSurface output(0, 0, pass.width, pass.height, 1, scratch, false);
        if (mode == 0 && same_size) {
            std::copy(input.pixels.begin(), input.pixels.end(), output.pixels.begin());
        } else if (mode == 0) {
            resize_ui_snapshot(input, output);
        } else if (mode == 2 && same_size) {
            blur_ui_snapshot(input.pixels.data(), output.pixels.data(), output.height, output.width,
                             static_cast<int>(output.width), 1, uniforms.weights,
                             static_cast<int>(uniforms.parameters[1]));
        } else if (mode == 3 && same_size) {
            blur_ui_snapshot(input.pixels.data(), output.pixels.data(), output.width, 1,
                             static_cast<int>(output.height), output.width, uniforms.weights,
                             static_cast<int>(uniforms.parameters[1]));
        } else if (mode == 5 && same_size && secondary.width == output.width &&
                   secondary.height == output.height && secondary.samples == 1) {
            const std::size_t n = output.pixels.size();
            for (std::size_t i = 0; i < n; ++i) {
                const auto& c = input.pixels[i];
                const auto& s = secondary.pixels[i];
                const float inv_a = 1.f - c[3];
                output.pixels[i] = {c[0] + s[0] * inv_a, c[1] + s[1] * inv_a, c[2] + s[2] * inv_a,
                                    c[3] + s[3] * inv_a};
            }
        } else {
            for (std::uint32_t y = 0; y < output.height; ++y) {
                const float v = (y + .5f) / output.height;
                auto* out_row = output.pixels.data() + static_cast<std::size_t>(y) * output.width;
                for (std::uint32_t x = 0; x < output.width; ++x) {
                    const float u = (x + .5f) / output.width;
                    UiSnapshotSurface::Pixel color{};
                    if (mode == 1) {
                        color = input.sample(u, v);
                        auto straight = color;
                        const float inv_a = 1.f / std::max(color[3], .0000001f);
                        for (std::size_t channel = 0; channel < 3; ++channel)
                            straight[channel] *= inv_a;
                        for (std::size_t row = 0; row < 4; ++row) {
                            float value = uniforms.offset[row];
                            for (std::size_t column = 0; column < 4; ++column)
                                value += uniforms.rows[row * 4 + column] * straight[column];
                            color[row] = std::clamp(value, 0.f, 1.f);
                        }
                        for (std::size_t channel = 0; channel < 3; ++channel)
                            color[channel] *= color[3];
                    } else if (mode == 2 || mode == 3) {
                        const int radius = static_cast<int>(uniforms.parameters[1]);
                        for (int tap = -radius; tap <= radius; ++tap) {
                            const auto sample =
                                input.sample(u + (mode == 2 ? float(tap) / input.width : 0),
                                             v + (mode == 3 ? float(tap) / input.height : 0));
                            const float wt = uniforms.weights[std::abs(tap)];
                            for (std::size_t channel = 0; channel < 4; ++channel)
                                color[channel] += sample[channel] * wt;
                        }
                    } else if (mode == 4) {
                        const float alpha =
                            input.sample(u - uniforms.parameters[2] / input.width,
                                         v - uniforms.parameters[3] / input.height)[3];
                        for (std::size_t channel = 0; channel < 4; ++channel)
                            color[channel] = uniforms.color[channel] * alpha;
                    } else if (mode == 6) {
                        const auto index = static_cast<std::size_t>(y) * output.width + x;
                        color = input.pixels[index];
                        const auto& dst = secondary.pixels[index];
                        for (std::size_t i = 0; i < 3; ++i)
                            color[i] = color[i] * (1.f - dst[3]) +
                                       std::abs(color[i] * dst[3] - dst[i] * color[3]);
                    } else if (mode == 5) {
                        color = input.sample(u, v);
                        const auto shadow = secondary.sample(u, v);
                        const float inv_a = 1.f - color[3];
                        for (std::size_t channel = 0; channel < 4; ++channel)
                            color[channel] += shadow[channel] * inv_a;
                    } else {
                        color = input.sample(u, v);
                    }
                    out_row[x] = color;
                }
            }
        }
        surfaces[static_cast<std::size_t>(pass.output)].release(scratch);
        surfaces[static_cast<std::size_t>(pass.output)] = std::move(output);
    }
    UiSnapshotSurface result = std::move(surfaces[static_cast<std::size_t>(plan.result)]);
    for (auto& surface : surfaces)
        surface.release(scratch);
    return result;
}

struct UiFrameCheckpoint {
    std::size_t vertices = 0, indices = 0, textures = 0, draws = 0, backdrops = 0, composites = 0,
                operations = 0, bounded_layers = 0;
    std::uint32_t layer_count = 0;
    UiFrameCheckpoint() = default;
    explicit UiFrameCheckpoint(const UiRenderFrame& frame)
        : vertices(frame.vertices.size()), indices(frame.indices.size()),
          textures(frame.textures.size()), draws(frame.draws.size()),
          backdrops(frame.backdrops.size()), composites(frame.composites.size()),
          operations(frame.operations.size()), bounded_layers(frame.bounded_layers.size()),
          layer_count(frame.layer_count) {}
    void restore(UiRenderFrame& frame) const {
        frame.layer_count = layer_count;
        frame.vertices.resize(vertices);
        frame.indices.resize(indices);
        frame.textures.resize(textures);
        frame.draws.resize(draws);
        frame.backdrops.resize(backdrops);
        frame.composites.resize(composites);
        frame.operations.resize(operations);
        frame.bounded_layers.resize(bounded_layers);
    }
};

struct UiCompositeAlignment {
    bool aligned_1to1 = false;
    bool fast_blit = false;
};

[[nodiscard]] inline UiCompositeAlignment classify_ui_composite(const UiRenderFrame& frame,
                                                                const UiLayerComposite& composite) {
    if (composite.width == 0 || composite.height == 0)
        return {};
    bool fast_blit = composite.index_count == 6;
    const float x0 = static_cast<float>(composite.left);
    const float y0 = static_cast<float>(composite.top);
    const float w = static_cast<float>(composite.width);
    const float h = static_cast<float>(composite.height);
    const float x1 = x0 + w;
    const float y1 = y0 + h;
    for (std::uint32_t i = 0; i < composite.index_count; ++i) {
        const auto& v = frame.vertices[frame.indices[composite.first_index + i]];
        if (v.red != 255 || v.green != 255 || v.blue != 255 || v.alpha != 255 ||
            std::abs(v.u * w - (v.x - x0)) > 1e-3f || std::abs(v.v * h - (v.y - y0)) > 1e-3f) {
            return {};
        }
        if (fast_blit && ((v.x != x0 && v.x != x1) || (v.y != y0 && v.y != y1)))
            fast_blit = false;
    }
    return {true, fast_blit};
}

/** What was recorded since `start` read as a frame of its own whose layer 0 is `layer`. */
class UiLayerSlice {
public:
    UiLayerSlice(const UiRenderFrame& frame, const UiFrameCheckpoint& start, std::uint32_t layer)
        : frame_(frame), start_(start), layer_(layer) {}

    /**
     * The bit-exact identity of the pixels of the slice's region, wherever the region lies, or
     * nothing when it samples a texture or a backdrop, or reads what was recorded before.
     */
    [[nodiscard]] std::optional<std::string> key(int left, int top, std::uint32_t width,
                                                 std::uint32_t height) const {
        const auto draws = since(frame_.draws, start_.draws);
        if (std::any_of(draws.begin(), draws.end(),
                        [](const UiRenderDraw& draw) { return draw.texture_id != 0; }))
            return std::nullopt;
        const auto vertices = since(frame_.vertices, start_.vertices);
        const auto indices = since(frame_.indices, start_.indices);
        const auto composites = since(frame_.composites, start_.composites);
        const auto operations = since(frame_.operations, start_.operations);
        std::string key;
        key.reserve(64 + vertices.size() * 20 + indices.size() * 4 + draws.size() * 32 +
                    composites.size() * 128 + operations.size() * 12);
        const auto append = [&](const auto&... values) {
            (key.append(reinterpret_cast<const char*>(&values), sizeof(values)), ...);
        };
        append(width, height, vertices.size(), indices.size(), draws.size(), composites.size(),
               operations.size());
        for (UiRenderDraw draw : draws) {
            if (!rebase(draw))
                return std::nullopt;
            append(draw.first_index, draw.index_count, draw.scissor_x - left, draw.scissor_y - top,
                   draw.scissor_width, draw.scissor_height, draw.nearest_sampling, draw.layer);
        }
        for (UiRenderOperation operation : operations) {
            if (!rebase(operation))
                return std::nullopt;
            append(operation.kind, operation.before_draw, operation.index);
        }
        for (const UiLayerComposite& composite : composites) {
            std::uint32_t source = composite.source, destination = composite.destination,
                          first_index = composite.first_index;
            if (!rebase(source, destination, first_index))
                return std::nullopt;
            append(source, destination, first_index, composite.index_count, composite.left - left,
                   composite.top - top, composite.width, composite.height, composite.blend,
                   composite.filters.size());
            for (const UiFilter& filter : composite.filters)
                append(filter.kind, filter.matrix, filter.offset, filter.color, filter.sigma,
                       filter.offset_x, filter.offset_y);
        }
        for (const auto& vertex : vertices)
            append(vertex.x - static_cast<float>(left), vertex.y - static_cast<float>(top),
                   vertex.red, vertex.green, vertex.blue, vertex.alpha, vertex.u, vertex.v);
        for (std::uint32_t index : indices) {
            if (!rebase(index, start_.vertices))
                return std::nullopt;
            append(index);
        }
        return key;
    }

    /** The frame, for a slice that has a key. */
    [[nodiscard]] UiRenderFrame copy() const {
        const auto assign = [](auto& into, const auto& from) {
            into.assign(from.begin(), from.end());
        };
        UiRenderFrame slice;
        slice.width = frame_.width;
        slice.height = frame_.height;
        slice.layer_count = frame_.layer_count - layer_;
        assign(slice.vertices, since(frame_.vertices, start_.vertices));
        assign(slice.indices, since(frame_.indices, start_.indices));
        assign(slice.draws, since(frame_.draws, start_.draws));
        assign(slice.composites, since(frame_.composites, start_.composites));
        assign(slice.operations, since(frame_.operations, start_.operations));
        for (auto& index : slice.indices)
            rebase(index, start_.vertices);
        for (auto& draw : slice.draws)
            rebase(draw);
        for (auto& composite : slice.composites)
            rebase(composite.source, composite.destination, composite.first_index);
        for (auto& operation : slice.operations)
            rebase(operation);
        return slice;
    }

private:
    const UiRenderFrame& frame_;
    const UiFrameCheckpoint& start_;
    std::uint32_t layer_;

    template <class T>
    [[nodiscard]] static std::span<const T> since(const std::vector<T>& recorded,
                                                  std::size_t start) {
        return std::span(recorded).subspan(start);
    }
    /** Whether `value` was recorded since `base`, which it becomes relative to. */
    static bool rebase(std::uint32_t& value, std::size_t base) {
        if (value < base)
            return false;
        value -= static_cast<std::uint32_t>(base);
        return true;
    }
    bool rebase(UiRenderDraw& draw) const {
        return rebase(draw.layer, layer_) && rebase(draw.first_index, start_.indices);
    }
    bool rebase(std::uint32_t& source, std::uint32_t& destination,
                std::uint32_t& first_index) const {
        return rebase(source, layer_) && rebase(destination, layer_) &&
               rebase(first_index, start_.indices);
    }
    bool rebase(UiRenderOperation& operation) const {
        return operation.kind != UiRenderOperation::Kind::Backdrop &&
               rebase(operation.before_draw, start_.draws) &&
               rebase(operation.index, operation.kind == UiRenderOperation::Kind::ResetLayer
                                           ? layer_
                                           : start_.composites);
    }
};

inline std::vector<std::uint8_t> snapshot_ui_layer(const UiRenderFrame& frame,
                                                   const UiFrameCheckpoint& start,
                                                   std::uint32_t layer, int left, int top,
                                                   std::uint32_t width, std::uint32_t height,
                                                   UiSnapshotScratch& scratch) {
    std::unordered_map<std::uint32_t, UiSnapshotSurface> layers;
    const auto texture = [&](std::uint64_t id) -> const UiRenderTexture* {
        if (!id)
            return nullptr;
        const auto found = std::find_if(frame.textures.begin(), frame.textures.end(),
                                        [&](const auto& entry) { return entry.id == id; });
        if (found == frame.textures.end() || !found->rgba || !found->width || !found->height ||
            found->rgba->size() != static_cast<std::size_t>(found->width) * found->height * 4)
            throw std::runtime_error("Saved retained UI layers require an owned RGBA texture.");
        return &*found;
    };
    // Layers that only receive 1x filtered composites need no 4x MSAA storage.
    std::uint64_t raw_draw_layers = 0;
    for (std::size_t i = start.draws; i < frame.draws.size(); ++i) {
        const std::uint32_t target = frame.draws[i].layer;
        if (target < 64u)
            raw_draw_layers |= (std::uint64_t{1} << target);
    }
    for (std::size_t i = start.composites; i < frame.composites.size(); ++i) {
        const auto& c = frame.composites[i];
        if (!classify_ui_composite(frame, c).fast_blit && c.destination < 64u)
            raw_draw_layers |= (std::uint64_t{1} << c.destination);
    }
    const auto layer_samples = [&](std::uint32_t id) noexcept -> std::uint32_t {
        return (id < 64u && ((raw_draw_layers >> id) & 1ull) == 0u) ? 1u : 4u;
    };
    for_each_ui_segment(
        frame,
        [&](std::size_t first, std::size_t end, std::uint32_t target) {
            for (std::size_t index = std::max(first, start.draws); index < end; ++index) {
                const auto& draw = frame.draws[index];
                const auto* image = texture(draw.texture_id);
                layers.at(target).draw(
                    frame, draw.first_index, draw.index_count, draw.scissor_x, draw.scissor_y,
                    draw.scissor_width, draw.scissor_height,
                    [&](float u, float v) -> UiSnapshotSurface::Pixel {
                        if (!image)
                            return {1, 1, 1, 1};
                        return UiSnapshotSurface::sample(
                            image->width, image->height, u, v, draw.nearest_sampling,
                            [&](int x, int y) {
                                UiSnapshotSurface::Pixel result{};
                                const auto offset =
                                    (static_cast<std::size_t>(y) * image->width + x) * 4;
                                const auto* bytes = image->rgba->data() + offset;
                                result[0] = bytes[0] / 255.f;
                                result[1] = bytes[1] / 255.f;
                                result[2] = bytes[2] / 255.f;
                                result[3] = bytes[3] / 255.f;
                                return result;
                            });
                    },
                    image == nullptr);
            }
        },
        [&](const UiRenderOperation& operation) {
            if (&operation < frame.operations.data() + start.operations)
                return;
            if (operation.kind == UiRenderOperation::Kind::ResetLayer) {
                auto& surface = layers[operation.index];
                surface.release(scratch);
                surface = UiSnapshotSurface(left, top, width, height,
                                            layer_samples(operation.index), scratch);
            } else if (operation.kind == UiRenderOperation::Kind::Composite) {
                const auto& composite = frame.composites.at(operation.index);
                auto& dst_surface = layers.at(composite.destination);
                auto filtered = filter_ui_snapshot(layers.at(composite.source), dst_surface,
                                                   composite, scratch);
                const bool filtered_1to1 = filtered.samples == 1 &&
                                           filtered.width == composite.width &&
                                           filtered.height == composite.height;
                const UiCompositeAlignment alignment = filtered_1to1
                                                           ? classify_ui_composite(frame, composite)
                                                           : UiCompositeAlignment{};
                const bool aligned_1to1 = alignment.aligned_1to1;
                const bool fast_blit = alignment.fast_blit;
                if (fast_blit) {
                    const int ox0 = std::max(dst_surface.left, composite.left);
                    const int oy0 = std::max(dst_surface.top, composite.top);
                    const int ox1 = std::min(dst_surface.left + static_cast<int>(dst_surface.width),
                                             composite.left + static_cast<int>(composite.width));
                    const int oy1 = std::min(dst_surface.top + static_cast<int>(dst_surface.height),
                                             composite.top + static_cast<int>(composite.height));
                    const std::uint32_t every_sample = (1u << dst_surface.samples) - 1u;
                    for (int y = oy0; y < oy1; ++y) {
                        const auto* row =
                            filtered.pixels.data() +
                            static_cast<std::size_t>(y - composite.top) * filtered.width;
                        for (int x = ox0; x < ox1; ++x) {
                            const auto& source = row[x - composite.left];
                            if (source[3] <= 0.f && source[0] == 0.f && source[1] == 0.f &&
                                source[2] == 0.f)
                                continue;
                            dst_surface.write_samples(
                                dst_surface.index_at(x, y), every_sample,
                                [&](UiSnapshotSurface::Pixel& pixel) {
                                    UiSnapshotSurface::composite_pixel(
                                        pixel, source, composite.blend == UiBlendMode::Multiply);
                                });
                        }
                    }
                } else if (aligned_1to1) {
                    dst_surface.draw_aligned_composite(
                        frame, composite.first_index, composite.index_count, filtered,
                        composite.left, composite.top, composite.blend == UiBlendMode::Multiply);
                } else {
                    dst_surface.draw(
                        frame, composite.first_index, composite.index_count, composite.left,
                        composite.top, composite.width, composite.height,
                        [&](float u, float v) { return filtered.sample(u, v); }, false,
                        composite.blend == UiBlendMode::Multiply);
                }
                filtered.release(scratch);
            } else
                throw std::runtime_error(
                    "Saved retained UI layers cannot sample an external backdrop.");
        });
    std::vector<std::uint8_t> result(static_cast<std::size_t>(width) * height * 4);
    const auto& surface = layers.at(layer);
    const auto whole = [&](std::size_t index) {
        return surface.samples == 1 || !surface.split[index];
    };
    for (std::size_t index = 0; index < surface.pixels.size(); ++index) {
        // Most pixels repeat the one before them.
        if (index > 0 && whole(index) && whole(index - 1) &&
            std::memcmp(&surface.pixels[index], &surface.pixels[index - 1],
                        sizeof(UiSnapshotPixel)) == 0) {
            std::copy_n(result.data() + (index - 1) * 4, 4, result.data() + index * 4);
            continue;
        }
        const auto pixel = surface.resolved(index);
        for (std::size_t channel = 0; channel < 4; ++channel)
            result[index * 4 + channel] = round_u8_clamped(pixel[channel] * 255.f);
    }
    for (auto& [id, layer_surface] : layers) {
        static_cast<void>(id);
        layer_surface.release(scratch);
    }
    return result;
}

} // namespace bbl::pal
