#pragma once

#include "pal_ui_filter.hpp"
#include <unordered_map>

namespace bbl::pal {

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
                      std::uint32_t sample_count = 1)
        : left(x), top(y), width(w), height(h), samples(sample_count),
          pixels(static_cast<std::size_t>(w) * h * sample_count) {}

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
            std::array vertices{verts[idxs[index]], verts[idxs[index + 1]], verts[idxs[index + 2]]};
            const auto point = [](const UiRenderVertex& vertex) -> UiClipPoint {
                return {vertex.x, vertex.y};
            };
            float area = ui_clip_side(point(vertices[0]), point(vertices[1]), point(vertices[2]));
            if (std::abs(area) < 1e-6f)
                continue;
            if (area < 0) {
                std::swap(vertices[1], vertices[2]);
                area = -area;
            }
            const auto& a = vertices[0];
            const auto& b = vertices[1];
            const auto& c = vertices[2];
            const int x0 = std::max(cx0, static_cast<int>(std::floor(std::min({a.x, b.x, c.x}))));
            const int y0 = std::max(cy0, static_cast<int>(std::floor(std::min({a.y, b.y, c.y}))));
            const int x1 = std::min(cx1, static_cast<int>(std::ceil(std::max({a.x, b.x, c.x}))));
            const int y1 = std::min(cy1, static_cast<int>(std::ceil(std::max({a.y, b.y, c.y}))));
            if (x0 >= x1 || y0 >= y1)
                continue;
            const bool flat_color = constant_white_shade && a.red == b.red && b.red == c.red &&
                                    a.green == b.green && b.green == c.green && a.blue == b.blue &&
                                    b.blue == c.blue && a.alpha == b.alpha && b.alpha == c.alpha;
            const Pixel flat_src{a.red / 255.f, a.green / 255.f, a.blue / 255.f, a.alpha / 255.f};
            const float flat_inv_a = 1.f - flat_src[3];
            const float inv_area = 1.f / area;
            // Edge function E(from, to, p) = (to.x - from.x)*(p.y - from.y) - (to.y - from.y)*(p.x - from.x)
            const float da_dx = -(c.y - b.y), da_dy = (c.x - b.x);
            const float db_dx = -(a.y - c.y), db_dy = (a.x - c.x);
            const float dc_dx = -(b.y - a.y), dc_dy = (b.x - a.x);
            const bool top_left_a = (c.y < b.y || (c.y == b.y && c.x > b.x));
            const bool top_left_b = (a.y < c.y || (a.y == c.y && a.x > c.x));
            const bool top_left_c = (b.y < a.y || (b.y == a.y && b.x > a.x));
            const auto test_edge = [](float edge, bool top_left) noexcept {
                return edge > 0.f || (edge == 0.f && top_left);
            };
            // Precompute edge-function corner min offset over the pixel [0, 1] x [0, 1] so interior
            // pixels (the vast majority of box-shadow rects) skip all 4 subpixel edge tests.
            const float min_da = std::min(0.f, da_dx) + std::min(0.f, da_dy);
            const float min_db = std::min(0.f, db_dx) + std::min(0.f, db_dy);
            const float min_dc = std::min(0.f, dc_dx) + std::min(0.f, dc_dy);
            const float max_da = std::max(0.f, da_dx) + std::max(0.f, da_dy);
            const float max_db = std::max(0.f, db_dx) + std::max(0.f, db_dy);
            const float max_dc = std::max(0.f, dc_dx) + std::max(0.f, dc_dy);
            constexpr std::array<UiClipPoint, 4> positions{
                {{.375f, .125f}, {.875f, .375f}, {.125f, .625f}, {.625f, .875f}}};
            std::array<float, 4> off_a{}, off_b{}, off_c{};
            for (std::uint32_t s = 0; s < samples; ++s) {
                const auto o = samples == 1 ? UiClipPoint{.5f, .5f} : positions[s];
                off_a[s] = da_dx * o[0] + da_dy * o[1];
                off_b[s] = db_dx * o[0] + db_dy * o[1];
                off_c[s] = dc_dx * o[0] + dc_dy * o[1];
            }
            const UiClipPoint start_p{static_cast<float>(x0), static_cast<float>(y0)};
            float row_wa = ui_clip_side(point(b), point(c), start_p);
            float row_wb = ui_clip_side(point(c), point(a), start_p);
            float row_wc = ui_clip_side(point(a), point(b), start_p);
            for (int y = y0; y < y1; ++y) {
                float px_wa = row_wa, px_wb = row_wb, px_wc = row_wc;
                Pixel* row_dst =
                    pixels.data() + static_cast<std::size_t>(y - top) * width * samples;
                for (int x = x0; x < x1; ++x) {
                    if (px_wa + max_da < 0.f || px_wb + max_db < 0.f || px_wc + max_dc < 0.f) {
                        px_wa += da_dx;
                        px_wb += db_dx;
                        px_wc += dc_dx;
                        continue;
                    }
                    Pixel* cell = row_dst + static_cast<std::size_t>(x - left) * samples;
                    if (flat_color && px_wa + min_da > 0.f && px_wb + min_db > 0.f &&
                        px_wc + min_dc > 0.f) {
                        for (std::uint32_t s = 0; s < samples; ++s) {
                            auto& dst = cell[s];
                            dst[0] = flat_src[0] + dst[0] * flat_inv_a;
                            dst[1] = flat_src[1] + dst[1] * flat_inv_a;
                            dst[2] = flat_src[2] + dst[2] * flat_inv_a;
                            dst[3] = flat_src[3] + dst[3] * flat_inv_a;
                        }
                    } else if (flat_color) {
                        for (std::uint32_t s = 0; s < samples; ++s) {
                            if (!test_edge(px_wa + off_a[s], top_left_a) ||
                                !test_edge(px_wb + off_b[s], top_left_b) ||
                                !test_edge(px_wc + off_c[s], top_left_c))
                                continue;
                            auto& dst = cell[s];
                            dst[0] = flat_src[0] + dst[0] * flat_inv_a;
                            dst[1] = flat_src[1] + dst[1] * flat_inv_a;
                            dst[2] = flat_src[2] + dst[2] * flat_inv_a;
                            dst[3] = flat_src[3] + dst[3] * flat_inv_a;
                        }
                    } else {
                        for (std::uint32_t s = 0; s < samples; ++s) {
                            const float wa = px_wa + off_a[s];
                            const float wb = px_wb + off_b[s];
                            const float wc = px_wc + off_c[s];
                            if (!test_edge(wa, top_left_a) || !test_edge(wb, top_left_b) ||
                                !test_edge(wc, top_left_c))
                                continue;
                            const float u = (wa * a.u + wb * b.u + wc * c.u) * inv_area;
                            const float v = (wa * a.v + wb * b.v + wc * c.v) * inv_area;
                            auto source = shade(u, v);
                            const float cr =
                                (wa * a.red + wb * b.red + wc * c.red) * inv_area / 255.f;
                            const float cg =
                                (wa * a.green + wb * b.green + wc * c.green) * inv_area / 255.f;
                            const float cb =
                                (wa * a.blue + wb * b.blue + wc * c.blue) * inv_area / 255.f;
                            const float ca =
                                (wa * a.alpha + wb * b.alpha + wc * c.alpha) * inv_area / 255.f;
                            source[0] *= cr;
                            source[1] *= cg;
                            source[2] *= cb;
                            source[3] *= ca;
                            composite_pixel(cell[s], source, multiply);
                        }
                    }
                    px_wa += da_dx;
                    px_wb += db_dx;
                    px_wc += dc_dx;
                }
                row_wa += da_dy;
                row_wb += db_dy;
                row_wc += dc_dy;
            }
        }
    }
};

inline UiSnapshotSurface resolve_ui_snapshot(const UiSnapshotSurface& source,
                                             const UiLayerComposite& composite) {
    UiSnapshotSurface snapshot(0, 0, composite.width, composite.height);
    const int src_left = source.left, src_top = source.top;
    const int src_w = static_cast<int>(source.width), src_h = static_cast<int>(source.height);
    const std::uint32_t src_samples = source.samples;
    const float inv_samples = 1.f / static_cast<float>(src_samples);
    for (std::uint32_t y = 0; y < snapshot.height; ++y) {
        const int sy = composite.top + static_cast<int>(y) - src_top;
        if (sy < 0 || sy >= src_h)
            continue;
        auto* dst_row = snapshot.pixels.data() + static_cast<std::size_t>(y) * snapshot.width;
        const auto* src_row =
            source.pixels.data() + static_cast<std::size_t>(sy) * source.width * src_samples;
        for (std::uint32_t x = 0; x < snapshot.width; ++x) {
            const int sx = composite.left + static_cast<int>(x) - src_left;
            if (sx < 0 || sx >= src_w)
                continue;
            const auto* s = src_row + static_cast<std::size_t>(sx) * src_samples;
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
                                            const UiLayerComposite& composite) {
    using Surface = UiFilterSurface;
    std::array<UiSnapshotSurface, static_cast<std::size_t>(Surface::Count)> surfaces;
    surfaces[static_cast<std::size_t>(Surface::Snapshot)] = resolve_ui_snapshot(source, composite);
    if (composite.blend == UiBlendMode::Difference)
        surfaces[static_cast<std::size_t>(Surface::Backdrop)] =
            resolve_ui_snapshot(destination, composite);
    const auto plan = ui_filter_plan(composite);
    for (const auto& pass : plan.draws) {
        const auto& input = surfaces[static_cast<std::size_t>(pass.input)];
        const auto& secondary = surfaces[static_cast<std::size_t>(pass.secondary)];
        UiSnapshotSurface output(0, 0, pass.width, pass.height);
        const auto& uniforms = pass.uniforms;
        const int mode = static_cast<int>(uniforms.parameters[0]);
        const bool same_size =
            input.width == output.width && input.height == output.height && input.samples == 1;
        if (mode == 2 && same_size && output.width > 0) {
            // 1D horizontal separable blur: integer-aligned pixel centers, zero bilinear overhead.
            const int radius = static_cast<int>(uniforms.parameters[1]);
            const int w = static_cast<int>(output.width);
            const int w_max = w - 1;
            for (std::uint32_t y = 0; y < output.height; ++y) {
                const auto* in_row = input.pixels.data() + static_cast<std::size_t>(y) * w;
                auto* out_row = output.pixels.data() + static_cast<std::size_t>(y) * w;
                for (int x = 0; x < w; ++x) {
                    float r = 0.f, g = 0.f, b = 0.f, a = 0.f;
                    const int lo = std::max(-radius, -x);
                    const int hi = std::min(radius, w_max - x);
                    for (int tap = lo; tap <= hi; ++tap) {
                        const float wt = uniforms.weights[std::abs(tap)];
                        const auto& p = in_row[x + tap];
                        r += p[0] * wt;
                        g += p[1] * wt;
                        b += p[2] * wt;
                        a += p[3] * wt;
                    }
                    out_row[x] = {r, g, b, a};
                }
            }
        } else if (mode == 3 && same_size && output.height > 0) {
            // 1D vertical separable blur: row-major loop over x for contiguous cache access.
            const int radius = static_cast<int>(uniforms.parameters[1]);
            const int w = static_cast<int>(output.width);
            const int h = static_cast<int>(output.height);
            const int h_max = h - 1;
            for (int y = 0; y < h; ++y) {
                auto* out_row = output.pixels.data() + static_cast<std::size_t>(y) * w;
                const int lo = std::max(-radius, -y);
                const int hi = std::min(radius, h_max - y);
                for (int tap = lo; tap <= hi; ++tap) {
                    const float wt = uniforms.weights[std::abs(tap)];
                    const auto* in_row =
                        input.pixels.data() + static_cast<std::size_t>(y + tap) * w;
                    for (int x = 0; x < w; ++x) {
                        const auto& p = in_row[x];
                        auto& o = out_row[x];
                        o[0] += p[0] * wt;
                        o[1] += p[1] * wt;
                        o[2] += p[2] * wt;
                        o[3] += p[3] * wt;
                    }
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
        surfaces[static_cast<std::size_t>(pass.output)] = std::move(output);
    }
    return std::move(surfaces[static_cast<std::size_t>(plan.result)]);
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

inline std::vector<std::uint8_t> snapshot_ui_layer(const UiRenderFrame& frame,
                                                   const UiFrameCheckpoint& start,
                                                   std::uint32_t layer, int left, int top,
                                                   std::uint32_t width, std::uint32_t height) {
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
            if (operation.kind == UiRenderOperation::Kind::ResetLayer)
                layers.insert_or_assign(operation.index,
                                        UiSnapshotSurface(left, top, width, height, 4));
            else if (operation.kind == UiRenderOperation::Kind::Composite) {
                const auto& composite = frame.composites.at(operation.index);
                auto& dst_surface = layers.at(composite.destination);
                const auto filtered =
                    filter_ui_snapshot(layers.at(composite.source), dst_surface, composite);
                // Fast path: full-rect white axis-aligned composite of a 1:1 filtered layer
                // (used by RmlUi box-shadow generation) avoids 4x MSAA barycentric + bilinear work.
                bool fast_blit = composite.index_count == 6 && filtered.samples == 1 &&
                                 filtered.width == composite.width &&
                                 filtered.height == composite.height;
                if (fast_blit) {
                    const float x0 = static_cast<float>(composite.left);
                    const float y0 = static_cast<float>(composite.top);
                    const float x1 = x0 + static_cast<float>(composite.width);
                    const float y1 = y0 + static_cast<float>(composite.height);
                    for (std::uint32_t i = 0; i < 6; ++i) {
                        const auto& v = frame.vertices[frame.indices[composite.first_index + i]];
                        if (v.red != 255 || v.green != 255 || v.blue != 255 || v.alpha != 255 ||
                            (v.x != x0 && v.x != x1) || (v.y != y0 && v.y != y1)) {
                            fast_blit = false;
                            break;
                        }
                    }
                }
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
                } else {
                    dst_surface.draw(
                        frame, composite.first_index, composite.index_count, composite.left,
                        composite.top, composite.width, composite.height,
                        [&](float u, float v) { return filtered.sample(u, v); }, false,
                        composite.blend == UiBlendMode::Multiply);
                }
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
        for (std::uint32_t x = 0; x < width; ++x) {
            const auto* cell = s_row + static_cast<std::size_t>(x) * ss;
            float r = 0.f, g = 0.f, b = 0.f, a = 0.f;
            for (std::uint32_t k = 0; k < ss; ++k) {
                r += cell[k][0];
                g += cell[k][1];
                b += cell[k][2];
                a += cell[k][3];
            }
            out_row[x * 4 + 0] =
                static_cast<std::uint8_t>(std::clamp(std::lround(r * inv_ss), 0l, 255l));
            out_row[x * 4 + 1] =
                static_cast<std::uint8_t>(std::clamp(std::lround(g * inv_ss), 0l, 255l));
            out_row[x * 4 + 2] =
                static_cast<std::uint8_t>(std::clamp(std::lround(b * inv_ss), 0l, 255l));
            out_row[x * 4 + 3] =
                static_cast<std::uint8_t>(std::clamp(std::lround(a * inv_ss), 0l, 255l));
        }
    }
    return result;
}

} // namespace bbl::pal
