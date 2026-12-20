#pragma once

#include "pal_ui_filter.hpp"
#include <cstring>
#include <unordered_map>
#if defined(__SSE2__) || defined(_M_X64) || (defined(_M_IX86_FP) && _M_IX86_FP >= 2)
#include <emmintrin.h>
#define BBLITE_UI_SNAPSHOT_SSE2 1
#else
#define BBLITE_UI_SNAPSHOT_SSE2 0
#endif

namespace bbl::pal {

struct UiSnapshotScratch {
    using Pixel = std::array<float, 4>;
    std::vector<std::vector<Pixel>> buffers;

    std::vector<Pixel> acquire(std::size_t count, bool zero = true) {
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
        std::vector<Pixel> buf;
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

    void release(std::vector<Pixel>&& buf) {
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
    using Pixel = std::array<float, 4>;
    int left = 0, top = 0;
    std::uint32_t width = 0, height = 0;
    std::uint32_t samples = 1;
    std::vector<Pixel> pixels;

    UiSnapshotSurface() = default;
    UiSnapshotSurface(int x, int y, std::uint32_t w, std::uint32_t h,
                      std::uint32_t sample_count = 1, UiSnapshotScratch* scratch = nullptr,
                      bool zero = true)
        : left(x), top(y), width(w), height(h), samples(sample_count),
          pixels(scratch ? scratch->acquire(static_cast<std::size_t>(w) * h * sample_count, zero)
                         : std::vector<Pixel>(static_cast<std::size_t>(w) * h * sample_count)) {}

    static void composite_pixel(Pixel& dst, const Pixel& src, bool multiply) {
        const float inv_a = 1.f - src[3];
        for (int i = 0; i < 3; ++i) {
            const float factor = multiply ? dst[i] + (1.f - dst[3]) : 1.f;
            dst[i] = src[i] * factor + dst[i] * inv_a;
        }
        dst[3] = src[3] + dst[3] * inv_a;
    }

    Pixel read(int x, int y) const {
        x -= left;
        y -= top;
        if (x < 0 || y < 0 || x >= static_cast<int>(width) || y >= static_cast<int>(height))
            return {};
        const auto first = (static_cast<std::size_t>(y) * width + x) * samples;
        if (samples == 1)
            return pixels[first];
        Pixel result{};
        for (std::size_t sample = 0; sample < samples; ++sample)
            for (std::size_t channel = 0; channel < 4; ++channel)
                result[channel] += pixels[first + sample][channel] / samples;
        return result;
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
    };

    /**
     * Rasterize a 1:1 pixel-aligned white composite (such as a blurred outer or inset box-shadow)
     * directly from a resolved single-sample source surface, matching GPU center-evaluated MSAA
     * and skipping transparent texels without per-subpixel bilinear sampling.
     */
    void draw_aligned_composite(const UiRenderFrame& frame, std::uint32_t first,
                                std::uint32_t count, const UiSnapshotSurface& source,
                                int src_left, int src_top, bool multiply) {
        const auto* verts = frame.vertices.data();
        const auto* idxs = frame.indices.data();
        const int cx0 = std::max(left, src_left);
        const int cy0 = std::max(top, src_top);
        const int cx1 = std::min(left + static_cast<int>(width),
                                 src_left + static_cast<int>(source.width));
        const int cy1 = std::min(top + static_cast<int>(height),
                                 src_top + static_cast<int>(source.height));
        if (cx0 >= cx1 || cy0 >= cy1)
            return;
        for (std::size_t index = first; index + 2 < static_cast<std::size_t>(first) + count;
             index += 3) {
            TriangleRasterSetup tri;
            if (!tri.init(verts[idxs[index]], verts[idxs[index + 1]], verts[idxs[index + 2]], cx0,
                          cy0, cx1, cy1, samples))
                continue;
            float row_wa = tri.row_wa, row_wb = tri.row_wb, row_wc = tri.row_wc;
            for (int y = tri.y0; y < tri.y1; ++y) {
                float px_wa = row_wa, px_wb = row_wb, px_wc = row_wc;
                const Pixel* src_row =
                    source.pixels.data() + static_cast<std::size_t>(y - src_top) * source.width;
                Pixel* row_dst =
                    pixels.data() + static_cast<std::size_t>(y - top) * width * samples;
                for (int x = tri.x0; x < tri.x1; ++x) {
                    if (px_wa + tri.max_da < 0.f || px_wb + tri.max_db < 0.f ||
                        px_wc + tri.max_dc < 0.f) {
                        px_wa += tri.da_dx;
                        px_wb += tri.db_dx;
                        px_wc += tri.dc_dx;
                        continue;
                    }
                    const auto& src = src_row[x - src_left];
                    if (src[3] > 0.f || src[0] != 0.f || src[1] != 0.f || src[2] != 0.f) {
                        Pixel* cell = row_dst + static_cast<std::size_t>(x - left) * samples;
                        if (px_wa + tri.min_da > 0.f && px_wb + tri.min_db > 0.f &&
                            px_wc + tri.min_dc > 0.f) {
                            if (!multiply) {
                                const float inv_a = 1.f - src[3];
                                for (std::uint32_t s = 0; s < samples; ++s) {
                                    auto& dst = cell[s];
                                    dst[0] = src[0] + dst[0] * inv_a;
                                    dst[1] = src[1] + dst[1] * inv_a;
                                    dst[2] = src[2] + dst[2] * inv_a;
                                    dst[3] = src[3] + dst[3] * inv_a;
                                }
                            } else {
                                for (std::uint32_t s = 0; s < samples; ++s)
                                    composite_pixel(cell[s], src, true);
                            }
                        } else {
                            for (std::uint32_t s = 0; s < samples; ++s) {
                                if (!TriangleRasterSetup::test_edge(px_wa + tri.off_a[s],
                                                                    tri.top_left_a) ||
                                    !TriangleRasterSetup::test_edge(px_wb + tri.off_b[s],
                                                                    tri.top_left_b) ||
                                    !TriangleRasterSetup::test_edge(px_wc + tri.off_c[s],
                                                                    tri.top_left_c))
                                    continue;
                                composite_pixel(cell[s], src, multiply);
                            }
                        }
                    }
                    px_wa += tri.da_dx;
                    px_wb += tri.db_dx;
                    px_wc += tri.dc_dx;
                }
                row_wa += tri.da_dy;
                row_wb += tri.db_dy;
                row_wc += tri.dc_dy;
            }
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
            const float flat_inv_a = 1.f - flat_src[3];
            float row_wa = tri.row_wa, row_wb = tri.row_wb, row_wc = tri.row_wc;
            for (int y = tri.y0; y < tri.y1; ++y) {
                float px_wa = row_wa, px_wb = row_wb, px_wc = row_wc;
                Pixel* row_dst =
                    pixels.data() + static_cast<std::size_t>(y - top) * width * samples;
                for (int x = tri.x0; x < tri.x1; ++x) {
                    if (px_wa + tri.max_da < 0.f || px_wb + tri.max_db < 0.f ||
                        px_wc + tri.max_dc < 0.f) {
                        px_wa += tri.da_dx;
                        px_wb += tri.db_dx;
                        px_wc += tri.dc_dx;
                        continue;
                    }
                    Pixel* cell = row_dst + static_cast<std::size_t>(x - left) * samples;
                    if (flat_color && px_wa + tri.min_da > 0.f && px_wb + tri.min_db > 0.f &&
                        px_wc + tri.min_dc > 0.f) {
                        for (std::uint32_t s = 0; s < samples; ++s) {
                            auto& dst = cell[s];
                            dst[0] = flat_src[0] + dst[0] * flat_inv_a;
                            dst[1] = flat_src[1] + dst[1] * flat_inv_a;
                            dst[2] = flat_src[2] + dst[2] * flat_inv_a;
                            dst[3] = flat_src[3] + dst[3] * flat_inv_a;
                        }
                    } else if (flat_color) {
                        for (std::uint32_t s = 0; s < samples; ++s) {
                            if (!TriangleRasterSetup::test_edge(px_wa + tri.off_a[s],
                                                                tri.top_left_a) ||
                                !TriangleRasterSetup::test_edge(px_wb + tri.off_b[s],
                                                                tri.top_left_b) ||
                                !TriangleRasterSetup::test_edge(px_wc + tri.off_c[s],
                                                                tri.top_left_c))
                                continue;
                            auto& dst = cell[s];
                            dst[0] = flat_src[0] + dst[0] * flat_inv_a;
                            dst[1] = flat_src[1] + dst[1] * flat_inv_a;
                            dst[2] = flat_src[2] + dst[2] * flat_inv_a;
                            dst[3] = flat_src[3] + dst[3] * flat_inv_a;
                        }
                    } else {
                        for (std::uint32_t s = 0; s < samples; ++s) {
                            const float wa = px_wa + tri.off_a[s];
                            const float wb = px_wb + tri.off_b[s];
                            const float wc = px_wc + tri.off_c[s];
                            if (!TriangleRasterSetup::test_edge(wa, tri.top_left_a) ||
                                !TriangleRasterSetup::test_edge(wb, tri.top_left_b) ||
                                !TriangleRasterSetup::test_edge(wc, tri.top_left_c))
                                continue;
                            const float u = (wa * a.u + wb * b.u + wc * c.u) * tri.inv_area;
                            const float v = (wa * a.v + wb * b.v + wc * c.v) * tri.inv_area;
                            auto source = shade(u, v);
                            const float cr =
                                (wa * a.red + wb * b.red + wc * c.red) * tri.inv_area / 255.f;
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
                            composite_pixel(cell[s], source, multiply);
                        }
                    }
                    px_wa += tri.da_dx;
                    px_wb += tri.db_dx;
                    px_wc += tri.dc_dx;
                }
                row_wa += tri.da_dy;
                row_wb += tri.db_dy;
                row_wc += tri.dc_dy;
            }
        }
    }
};

inline UiSnapshotSurface resolve_ui_snapshot(const UiSnapshotSurface& source,
                                             const UiLayerComposite& composite,
                                             UiSnapshotScratch* scratch = nullptr) {
    const int src_left = source.left, src_top = source.top;
    const int src_w = static_cast<int>(source.width), src_h = static_cast<int>(source.height);
    const bool fully_inside = composite.left >= src_left && composite.top >= src_top &&
                              composite.left + static_cast<int>(composite.width) <= src_left + src_w &&
                              composite.top + static_cast<int>(composite.height) <= src_top + src_h;
    UiSnapshotSurface snapshot(0, 0, composite.width, composite.height, 1, scratch, !fully_inside);
    const std::uint32_t src_samples = source.samples;
    const float inv_samples = 1.f / static_cast<float>(src_samples);
#if BBLITE_UI_SNAPSHOT_SSE2
    const __m128 inv_v = _mm_set1_ps(inv_samples);
#endif
    for (std::uint32_t y = 0; y < snapshot.height; ++y) {
        const int sy = composite.top + static_cast<int>(y) - src_top;
        if (sy < 0 || sy >= src_h)
            continue;
        auto* dst_row = snapshot.pixels.data() + static_cast<std::size_t>(y) * snapshot.width;
        const auto* src_row =
            source.pixels.data() + static_cast<std::size_t>(sy) * source.width * src_samples;
        if (src_samples == 1) {
            const int sx0 = std::max(0, src_left - composite.left);
            const int sx1 = std::min(static_cast<int>(snapshot.width),
                                     src_left + src_w - composite.left);
            if (sx0 < sx1) {
                std::memcpy(dst_row + sx0, src_row + (composite.left + sx0 - src_left),
                            static_cast<std::size_t>(sx1 - sx0) *
                                sizeof(UiSnapshotSurface::Pixel));
            }
            continue;
        }
        for (std::uint32_t x = 0; x < snapshot.width; ++x) {
            const int sx = composite.left + static_cast<int>(x) - src_left;
            if (sx < 0 || sx >= src_w)
                continue;
            const auto* s = src_row + static_cast<std::size_t>(sx) * src_samples;
#if BBLITE_UI_SNAPSHOT_SSE2
            if (src_samples == 4) {
                __m128 acc = _mm_add_ps(_mm_add_ps(_mm_loadu_ps(s[0].data()),
                                                   _mm_loadu_ps(s[1].data())),
                                        _mm_add_ps(_mm_loadu_ps(s[2].data()),
                                                   _mm_loadu_ps(s[3].data())));
                _mm_storeu_ps(dst_row[x].data(), _mm_mul_ps(acc, inv_v));
                continue;
            }
#endif
            UiSnapshotSurface::Pixel acc{};
            for (std::uint32_t k = 0; k < src_samples; ++k) {
                acc[0] += s[k][0];
                acc[1] += s[k][1];
                acc[2] += s[k][2];
                acc[3] += s[k][3];
            }
            dst_row[x] = {acc[0] * inv_samples, acc[1] * inv_samples, acc[2] * inv_samples,
                          acc[3] * inv_samples};
        }
    }
    return snapshot;
}

inline UiSnapshotSurface filter_ui_snapshot(const UiSnapshotSurface& source,
                                            const UiSnapshotSurface& destination,
                                            const UiLayerComposite& composite,
                                            UiSnapshotScratch* scratch = nullptr) {
    using Surface = UiFilterSurface;
    std::array<UiSnapshotSurface, static_cast<std::size_t>(Surface::Count)> surfaces;
    surfaces[static_cast<std::size_t>(Surface::Snapshot)] =
        resolve_ui_snapshot(source, composite, scratch);
    if (composite.blend == UiBlendMode::Difference)
        surfaces[static_cast<std::size_t>(Surface::Backdrop)] =
            resolve_ui_snapshot(destination, composite, scratch);
    const auto plan = ui_filter_plan(composite);
    const auto is_nonzero_pixel_row = [](const UiSnapshotSurface::Pixel* row, int w) -> bool {
        for (int x = 0; x < w; ++x) {
            const auto& p = row[x];
            if (p[3] != 0.f || p[0] != 0.f || p[1] != 0.f || p[2] != 0.f)
                return true;
        }
        return false;
    };
    for (const auto& pass : plan.draws) {
        const auto& input = surfaces[static_cast<std::size_t>(pass.input)];
        const auto& secondary = surfaces[static_cast<std::size_t>(pass.secondary)];
        const auto& uniforms = pass.uniforms;
        const int mode = static_cast<int>(uniforms.parameters[0]);
        const bool same_size =
            input.width == pass.width && input.height == pass.height && input.samples == 1;
        const bool needs_zero = mode == 3 && same_size && pass.height > 0;
        UiSnapshotSurface output(0, 0, pass.width, pass.height, 1, scratch, needs_zero);
        if (mode == 2 && same_size && output.width > 0) {
            // 1D horizontal separable blur: integer-aligned pixel centers, zero bilinear overhead.
            const int radius = static_cast<int>(uniforms.parameters[1]);
            const int w = static_cast<int>(output.width);
            const int w_max = w - 1;
            const int inner_lo = std::min(radius, w);
            const int inner_hi = std::max(inner_lo, w - radius);
            for (std::uint32_t y = 0; y < output.height; ++y) {
                const auto* in_row = input.pixels.data() + static_cast<std::size_t>(y) * w;
                auto* out_row = output.pixels.data() + static_cast<std::size_t>(y) * w;
                if (!is_nonzero_pixel_row(in_row, w)) {
                    std::memset(out_row, 0,
                                static_cast<std::size_t>(w) * sizeof(UiSnapshotSurface::Pixel));
                    continue;
                }
                const auto blur_clamped = [&](int x) {
                    const int lo = std::max(-radius, -x);
                    const int hi = std::min(radius, w_max - x);
#if BBLITE_UI_SNAPSHOT_SSE2
                    __m128 acc = _mm_setzero_ps();
                    for (int tap = lo; tap <= hi; ++tap) {
                        const __m128 wt = _mm_set1_ps(uniforms.weights[std::abs(tap)]);
                        acc = _mm_add_ps(acc,
                                         _mm_mul_ps(_mm_loadu_ps(in_row[x + tap].data()), wt));
                    }
                    _mm_storeu_ps(out_row[x].data(), acc);
#else
                    float r = 0.f, g = 0.f, b = 0.f, a = 0.f;
                    for (int tap = lo; tap <= hi; ++tap) {
                        const float wt = uniforms.weights[std::abs(tap)];
                        const auto& p = in_row[x + tap];
                        r += p[0] * wt;
                        g += p[1] * wt;
                        b += p[2] * wt;
                        a += p[3] * wt;
                    }
                    out_row[x] = {r, g, b, a};
#endif
                };
                for (int x = 0; x < inner_lo; ++x)
                    blur_clamped(x);
                for (int x = inner_lo; x < inner_hi; ++x) {
#if BBLITE_UI_SNAPSHOT_SSE2
                    __m128 acc = _mm_mul_ps(_mm_loadu_ps(in_row[x].data()),
                                            _mm_set1_ps(uniforms.weights[0]));
                    for (int tap = 1; tap <= radius; ++tap) {
                        const __m128 sum = _mm_add_ps(_mm_loadu_ps(in_row[x - tap].data()),
                                                      _mm_loadu_ps(in_row[x + tap].data()));
                        acc = _mm_add_ps(acc, _mm_mul_ps(sum, _mm_set1_ps(uniforms.weights[tap])));
                    }
                    _mm_storeu_ps(out_row[x].data(), acc);
#else
                    const float w0 = uniforms.weights[0];
                    const auto& c = in_row[x];
                    float r = c[0] * w0, g = c[1] * w0, b = c[2] * w0, a = c[3] * w0;
                    for (int tap = 1; tap <= radius; ++tap) {
                        const float wt = uniforms.weights[tap];
                        const auto& pl = in_row[x - tap];
                        const auto& pr = in_row[x + tap];
                        r += (pl[0] + pr[0]) * wt;
                        g += (pl[1] + pr[1]) * wt;
                        b += (pl[2] + pr[2]) * wt;
                        a += (pl[3] + pr[3]) * wt;
                    }
                    out_row[x] = {r, g, b, a};
#endif
                }
                for (int x = inner_hi; x < w; ++x)
                    blur_clamped(x);
            }
        } else if (mode == 3 && same_size && output.height > 0) {
            // 1D vertical separable blur: row-major loop over x for contiguous cache access.
            const int radius = static_cast<int>(uniforms.parameters[1]);
            const int w = static_cast<int>(output.width);
            const int h = static_cast<int>(output.height);
            const int h_max = h - 1;
            std::vector<std::uint8_t> row_nonempty(static_cast<std::size_t>(h), 0);
            for (int y = 0; y < h; ++y) {
                const auto* row = input.pixels.data() + static_cast<std::size_t>(y) * w;
                row_nonempty[static_cast<std::size_t>(y)] = is_nonzero_pixel_row(row, w) ? 1 : 0;
            }
            for (int y = 0; y < h; ++y) {
                auto* out_row = output.pixels.data() + static_cast<std::size_t>(y) * w;
                const int lo = std::max(-radius, -y);
                const int hi = std::min(radius, h_max - y);
                for (int tap = lo; tap <= hi; ++tap) {
                    if (!row_nonempty[static_cast<std::size_t>(y + tap)])
                        continue;
                    const float wt = uniforms.weights[std::abs(tap)];
                    const auto* in_row =
                        input.pixels.data() + static_cast<std::size_t>(y + tap) * w;
#if BBLITE_UI_SNAPSHOT_SSE2
                    const __m128 wv = _mm_set1_ps(wt);
                    for (int x = 0; x < w; ++x) {
                        const __m128 o = _mm_loadu_ps(out_row[x].data());
                        const __m128 p = _mm_loadu_ps(in_row[x].data());
                        _mm_storeu_ps(out_row[x].data(), _mm_add_ps(o, _mm_mul_ps(p, wv)));
                    }
#else
                    for (int x = 0; x < w; ++x) {
                        const auto& p = in_row[x];
                        auto& o = out_row[x];
                        o[0] += p[0] * wt;
                        o[1] += p[1] * wt;
                        o[2] += p[2] * wt;
                        o[3] += p[3] * wt;
                    }
#endif
                }
            }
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
        if (scratch)
            scratch->release(std::move(surfaces[static_cast<std::size_t>(pass.output)].pixels));
        surfaces[static_cast<std::size_t>(pass.output)] = std::move(output);
    }
    const std::size_t result_index = static_cast<std::size_t>(plan.result);
    UiSnapshotSurface result = std::move(surfaces[result_index]);
    if (scratch) {
        for (std::size_t i = 0; i < surfaces.size(); ++i) {
            if (i != result_index)
                scratch->release(std::move(surfaces[i].pixels));
        }
    }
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

[[nodiscard]] inline UiCompositeAlignment
classify_ui_composite(const UiRenderFrame& frame, const UiLayerComposite& composite) {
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

inline std::vector<std::uint8_t> snapshot_ui_layer(const UiRenderFrame& frame,
                                                   const UiFrameCheckpoint& start,
                                                   std::uint32_t layer, int left, int top,
                                                   std::uint32_t width, std::uint32_t height,
                                                   UiSnapshotScratch* scratch = nullptr) {
    std::unordered_map<std::uint32_t, UiSnapshotSurface> layers;
    const auto release_layers = [&]() {
        if (!scratch)
            return;
        for (auto& [id, surface] : layers) {
            static_cast<void>(id);
            scratch->release(std::move(surface.pixels));
        }
    };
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
                if (scratch) {
                    if (const auto existing = layers.find(operation.index);
                        existing != layers.end())
                        scratch->release(std::move(existing->second.pixels));
                }
                layers.insert_or_assign(
                    operation.index,
                    UiSnapshotSurface(left, top, width, height, layer_samples(operation.index),
                                      scratch, true));
            } else if (operation.kind == UiRenderOperation::Kind::Composite) {
                const auto& composite = frame.composites.at(operation.index);
                auto& dst_surface = layers.at(composite.destination);
                auto filtered = filter_ui_snapshot(layers.at(composite.source), dst_surface,
                                                   composite, scratch);
                const bool filtered_1to1 = filtered.samples == 1 &&
                                           filtered.width == composite.width &&
                                           filtered.height == composite.height;
                const UiCompositeAlignment alignment =
                    filtered_1to1 ? classify_ui_composite(frame, composite)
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
                    const std::uint32_t ds = dst_surface.samples;
                    for (int y = oy0; y < oy1; ++y) {
                        const auto* f_row =
                            filtered.pixels.data() +
                            static_cast<std::size_t>(y - composite.top) * filtered.width;
                        auto* d_row =
                            dst_surface.pixels.data() +
                            static_cast<std::size_t>(y - dst_surface.top) * dst_surface.width * ds;
                        for (int x = ox0; x < ox1; ++x) {
                            const auto& s = f_row[x - composite.left];
                            if (s[3] <= 0.f && s[0] == 0.f && s[1] == 0.f && s[2] == 0.f)
                                continue;
                            auto* cell =
                                d_row + static_cast<std::size_t>(x - dst_surface.left) * ds;
                            for (std::uint32_t k = 0; k < ds; ++k)
                                UiSnapshotSurface::composite_pixel(
                                    cell[k], s, composite.blend == UiBlendMode::Multiply);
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
                if (scratch)
                    scratch->release(std::move(filtered.pixels));
            } else
                throw std::runtime_error(
                    "Saved retained UI layers cannot sample an external backdrop.");
        });
    std::vector<std::uint8_t> result(static_cast<std::size_t>(width) * height * 4);
    const auto& surface = layers.at(layer);
    const std::uint32_t ss = surface.samples;
    const float inv_ss = 255.f / static_cast<float>(ss);
    for (std::uint32_t y = 0; y < height; ++y) {
        const auto* s_row = surface.pixels.data() + static_cast<std::size_t>(y) * width * ss;
        auto* out_row = result.data() + static_cast<std::size_t>(y) * width * 4;
        if (ss == 1) {
            for (std::uint32_t x = 0; x < width; ++x) {
                const auto& p = s_row[x];
                out_row[x * 4 + 0] = round_u8_clamped(p[0] * 255.f);
                out_row[x * 4 + 1] = round_u8_clamped(p[1] * 255.f);
                out_row[x * 4 + 2] = round_u8_clamped(p[2] * 255.f);
                out_row[x * 4 + 3] = round_u8_clamped(p[3] * 255.f);
            }
            continue;
        }
        for (std::uint32_t x = 0; x < width; ++x) {
            const auto* cell = s_row + static_cast<std::size_t>(x) * ss;
            float r = 0.f, g = 0.f, b = 0.f, a = 0.f;
            for (std::uint32_t k = 0; k < ss; ++k) {
                r += cell[k][0];
                g += cell[k][1];
                b += cell[k][2];
                a += cell[k][3];
            }
            out_row[x * 4 + 0] = round_u8_clamped(r * inv_ss);
            out_row[x * 4 + 1] = round_u8_clamped(g * inv_ss);
            out_row[x * 4 + 2] = round_u8_clamped(b * inv_ss);
            out_row[x * 4 + 3] = round_u8_clamped(a * inv_ss);
        }
    }
    release_layers();
    return result;
}

} // namespace bbl::pal
