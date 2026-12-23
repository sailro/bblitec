#pragma once

#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/ui_svg_images.hpp>
#include "pal_ui_svg.hpp"
#include "pal_ui_backdrop.hpp"
#include <bblite/pal_canvas_pixels.hpp>
#include <bblite/pal_offscreen.hpp>
#include <lunasvg/lunasvg.h>

namespace bbl::pal::svg_coverage {

/** Blend a covered solid pixel into LunaSVG's premultiplied BGRA surface. */
template <typename Coverage>
void raster(lunasvg::Bitmap& bitmap, const lunasvg::Box& box, const CanvasRgba& paint,
            Coverage coverage) {
    const auto clamp = [](float pos, int extent) {
        return static_cast<int>(std::clamp(pos, 0.f, static_cast<float>(extent)));
    };
    const int end_x = clamp(std::ceil(box.x + box.w), bitmap.width());
    const int end_y = clamp(std::ceil(box.y + box.h), bitmap.height());
    const std::uint8_t bgra[] = {paint.blue, paint.green, paint.red, paint.alpha};
    for (int y = clamp(box.y, bitmap.height()); y < end_y; ++y) {
        auto* row = bitmap.data() + static_cast<std::size_t>(y) * bitmap.stride();
        for (int x = clamp(box.x, bitmap.width()); x < end_x; ++x) {
            const double amount = coverage(x, y);
            const double keep = 1.0 - amount * paint.alpha / 255.0;
            auto* pixel = row + x * 4;
            for (int i = 0; i < 4; ++i)
                pixel[i] = round_u8_clamped(amount * bgra[i] + keep * pixel[i]);
        }
    }
}

inline lunasvg::Bitmap cleared_bitmap(int width, int height) {
    lunasvg::Bitmap bitmap(width, height);
    if (!bitmap.isNull())
        bitmap.clear(0);
    return bitmap;
}

inline double rect_coverage(double x, double y) {
    return std::clamp(std::min({x, y, .5 + (x + y - 1) / std::sqrt(2.)}), 0., 1.);
}

/** Clip overflow in the partial device pixels along an enlarged viewport.
 * An edge exactly on the viewport already has coverage from rasterization. */
inline void clip_viewport(lunasvg::Bitmap& bitmap, const lunasvg::Box& ink,
                          const lunasvg::Box& viewport) {
    const int w = bitmap.width(), h = bitmap.height();
    const float right = viewport.x + viewport.w, bottom = viewport.y + viewport.h;
    const bool clip_left = viewport.x > 0 && ink.x < viewport.x;
    const bool clip_top = viewport.y > 0 && ink.y < viewport.y;
    const bool clip_right = right < w && ink.x + ink.w > right;
    const bool clip_bottom = bottom < h && ink.y + ink.h > bottom;
    const auto apply = [&](int x, int y) {
        const double u = clip_left && x == 0        ? 1. - viewport.x
                         : clip_right && x == w - 1 ? right - x
                                                    : 1.;
        const double v = clip_top && y == 0          ? 1. - viewport.y
                         : clip_bottom && y == h - 1 ? bottom - y
                                                     : 1.;
        auto* pixel = bitmap.data() + static_cast<std::size_t>(y) * bitmap.stride() + x * 4;
        const double coverage = rect_coverage(u, v);
        for (int i = 0; i < 4; i++)
            pixel[i] = round_u8_clamped(coverage * pixel[i]);
    };
    if (clip_top)
        for (int x = 0; x < w; ++x)
            apply(x, 0);
    if (clip_bottom)
        for (int x = 0; x < w; ++x)
            apply(x, h - 1);
    if (clip_left || clip_right)
        for (int y = int(clip_top); y < h - int(clip_bottom); ++y) {
            if (clip_left)
                apply(0, y);
            if (clip_right)
                apply(w - 1, y);
        }
}

inline bool draw(lunasvg::Bitmap& bitmap, const lunasvg::Element& shape,
                 const lunasvg::Matrix& scale, const CanvasRgba& color, bool enlarged) {
    const auto matrix = scale * shape.getGlobalMatrix();
    const bool axis_aligned = matrix.b == 0 && matrix.c == 0;
    auto box = shape.getBoundingBox();
    box.transform(matrix);
    if (!(box.w > 0 && box.h > 0 && std::isfinite(box.x + box.y + box.w + box.h)))
        return false;
    // Enlarged, square-cornered rect fills use a device-pixel ramp along
    // both edges and their diagonal bisector. Keep rounded rects in LunaSVG.
    if (enlarged && axis_aligned && box.w >= 1 && box.h >= 1 && !shape.hasAttribute("d") &&
        !shape.hasAttribute("r") && shape.hasAttribute("width") && shape.hasAttribute("height") &&
        !shape.hasAttribute("rx") && !shape.hasAttribute("ry")) {
        raster(bitmap, box, color, [&](int x, int y) {
            const double u = std::min<double>(x + 1. - box.x, box.x + box.w - x);
            const double v = std::min<double>(y + 1. - box.y, box.y + box.h - y);
            return rect_coverage(u, v);
        });
        return true;
    }
    if (shape.hasAttribute("r") && box.w <= 1 && box.h <= 1 && axis_aligned) {
        // A subpixel dot has a one-pixel radial coverage ramp, attenuated by
        // its projected diameter. Integrating its area instead makes it fade quadratically.
        const float cx = box.x + box.w * .5f, cy = box.y + box.h * .5f;
        const double diameter = (box.w + box.h) * .5;
        raster(bitmap, {cx - 1, cy - 1, 2, 2}, color, [&](int x, int y) {
            return diameter * std::max(0., 1. - std::hypot(x + .5 - cx, y + .5 - cy));
        });
        return true;
    }

    // Small transformed compound polygons use four rotated-grid samples per pixel.
    // Keep curves, winding variants and expensive fills in the scanline renderer.
    if (!shape.hasAttribute("d") || axis_aligned)
        return false;
    const auto& data = shape.getAttribute("d");
    if (data.find_first_of("AaCcSsQqTt") != std::string::npos)
        return false;
    auto outline = ui_svg_path_polylines(data);
    if (!outline || outline->size() < 2)
        return false;
    std::size_t edges = 0;
    for (auto& line : *outline) {
        edges += line.size();
        for (auto& p : line)
            p = {matrix.a * p.x + matrix.c * p.y + matrix.e,
                 matrix.b * p.x + matrix.d * p.y + matrix.f};
    }
    constexpr UiSvgPoint samples[] = {{.375, .125}, {.875, .375}, {.125, .625}, {.625, .875}};
    constexpr double max_edge_tests = 65536;
    if ((box.w + 1.) * (box.h + 1.) * static_cast<double>(edges) * std::size(samples) >
        max_edge_tests)
        return false;
    raster(bitmap, box, color, [&](int x, int y) {
        int count = 0;
        for (const auto p : samples)
            count += svg_hit_detail::inside(*outline, {x + p.x, y + p.y});
        return count * .25;
    });
    return true;
}

/** LunaSVG already applied the viewBox at the intrinsic size. Map that viewport to
 * the layout size without stretching the image or mutating the shared document. */
inline lunasvg::Matrix viewport_matrix(lunasvg::Document& document, double width, double height,
                                       float density) {
    const auto root = document.documentElement();
    const auto view = ui_svg_view_box(root.getAttribute("viewBox"));
    if (!view)
        return {density, 0, 0, density, 0, 0};
    const auto& aspect = root.getAttribute("preserveAspectRatio");
    const auto source = ui_svg_viewport(view, document.width(), document.height(), 1, aspect);
    const auto target = ui_svg_viewport(view, width, height, 1, aspect);
    const double sx = target.scale_x / source.scale_x, sy = target.scale_y / source.scale_y;
    return {static_cast<float>(sx),
            0,
            0,
            static_cast<float>(sy),
            static_cast<float>(target.x - source.x * sx),
            static_cast<float>(target.y - source.y * sy)};
}

/** Preserve document order. Only simple, independently composited fills can
 * be drawn layer by layer. Leave other documents entirely to LunaSVG. */
inline lunasvg::Bitmap render(lunasvg::Document& document, int width, int height,
                              const lunasvg::Matrix& scale, bool enlarged = false) {
    auto bitmap = cleared_bitmap(width, height);
    if (bitmap.isNull())
        return {};
    // LunaSVG does not expose tag names on Element. Reject unsupported
    // content with one selector, then keep the shape list in paint order.
    if ((!enlarged &&
         document.querySelectorAll("circle,path[transform],g[transform] path").empty()) ||
        !document
             .querySelectorAll(
                 "*:not(svg):not(g):not(circle):not(path):not(rect),svg svg,"
                 "[stroke]:not([stroke=none]),[fill-rule],[opacity],[fill-opacity],[clip-path],"
                 "[mask],[filter],[style],[visibility]")
             .empty() ||
        !document.querySelectorAll(enlarged ? "[display]:not([display=block])" : "[display]")
             .empty()) {
        document.render(bitmap, scale);
        return bitmap;
    }

    for (const auto& shape : document.querySelectorAll("circle,path,rect")) {
        auto owner = shape;
        while (!owner.isNull() && !owner.hasAttribute("fill"))
            owner = owner.parentElement();
        const auto color = parse_canvas_rgba(owner.isNull() ? "#000" : owner.getAttribute("fill"));
        if (!color || !draw(bitmap, shape, scale, *color, enlarged))
            shape.render(bitmap, scale * shape.parentElement().getGlobalMatrix());
    }
    return bitmap;
}

// Blur the previous filter result’s alpha, treating samples outside the layer as transparent.
inline void shadow_alpha(std::vector<float>& alpha, std::vector<float>& output, int width,
                         int height, float sigma, bool horizontal) {
    if (sigma < .1f || width <= 0 || height <= 0)
        return;
    const auto kernel = make_ui_blur_kernel(sigma);
    if (kernel.taps[0] == 255)
        return;
    output.resize(alpha.size());
    const int length = horizontal ? width : height;
    const int step = int(kernel.reduction);
    constexpr std::size_t max_taps = std::tuple_size_v<decltype(kernel.taps)>;
    const int max_tap = std::min(kernel.radius, static_cast<int>(max_taps) - 1);
    const int max_k = step > 0 ? std::min(max_tap, (length - 1) / step) : max_tap;
    const float w0 = float(kernel.taps[0]) * (1.f / 255.f);
    std::array<float, max_taps> weights{};
    std::array<int, max_taps> offsets{};
    for (int k = 1; k <= max_k; ++k) {
        weights[k] = float(kernel.taps[k]) * (1.f / 255.f);
        offsets[k] = k * step;
    }
    const int max_offset = max_k > 0 ? offsets[max_k] : 0;
    const float* src = alpha.data();
    float* dst = output.data();
    if (horizontal) {
        const int safe_end = std::max(max_offset, width - max_offset);
        for (int y = 0; y < height; ++y) {
            const float* row = src + std::size_t(y) * width;
            float* out_row = dst + std::size_t(y) * width;
            const int left_end = std::min(max_offset, width);
            for (int x = 0; x < left_end; ++x) {
                float sum = row[x] * w0;
                for (int k = 1; k <= max_k; ++k) {
                    const int off = offsets[k];
                    float pair = 0.f;
                    if (x >= off)
                        pair += row[x - off];
                    if (x + off < width)
                        pair += row[x + off];
                    sum += pair * weights[k];
                }
                out_row[x] = sum;
            }
            for (int x = left_end; x < safe_end; ++x) {
                float sum = row[x] * w0;
                for (int k = 1; k <= max_k; ++k) {
                    const int off = offsets[k];
                    sum += (row[x - off] + row[x + off]) * weights[k];
                }
                out_row[x] = sum;
            }
            for (int x = std::max(left_end, safe_end); x < width; ++x) {
                float sum = row[x] * w0;
                for (int k = 1; k <= max_k; ++k) {
                    const int off = offsets[k];
                    float pair = 0.f;
                    if (x >= off)
                        pair += row[x - off];
                    if (x + off < width)
                        pair += row[x + off];
                    sum += pair * weights[k];
                }
                out_row[x] = sum;
            }
        }
    } else {
        for (int y = 0; y < height; ++y) {
            const float* row = src + std::size_t(y) * width;
            float* out_row = dst + std::size_t(y) * width;
            for (int x = 0; x < width; ++x)
                out_row[x] = row[x] * w0;
            for (int k = 1; k <= max_k; ++k) {
                const int off = offsets[k];
                const float wk = weights[k];
                if (y >= off) {
                    const float* up = src + std::size_t(y - off) * width;
                    for (int x = 0; x < width; ++x)
                        out_row[x] += up[x] * wk;
                }
                if (y + off < height) {
                    const float* dn = src + std::size_t(y + off) * width;
                    for (int x = 0; x < width; ++x)
                        out_row[x] += dn[x] * wk;
                }
            }
        }
    }
    alpha.swap(output);
}

struct RasterShadow {
    float dx, dy, sigma_x, sigma_y;
    std::array<std::uint8_t, 4> bgra;
};

inline void apply_shadow(lunasvg::Bitmap& shape, const RasterShadow& effect) {
    const int w = shape.width(), h = shape.height();
    const double dx = effect.dx, dy = effect.dy;
    if (std::abs(dx) >= w || std::abs(dy) >= h)
        return;
    std::vector<float> alpha(std::size_t(w) * h);
    std::vector<float> scratch;
    for (int y = 0; y < h; ++y) {
        const auto* row = shape.data() + std::size_t(y) * shape.stride();
        for (int x = 0; x < w; ++x)
            alpha[std::size_t(y) * w + x] = row[x * 4 + 3] * (1.f / 255.f);
    }
    shadow_alpha(alpha, scratch, w, h, effect.sigma_x, true);
    shadow_alpha(alpha, scratch, w, h, effect.sigma_y, false);
    const auto sample = [&](int x, int y) {
        return x >= 0 && x < w && y >= 0 && y < h ? alpha[std::size_t(y) * w + x] : 0.f;
    };
    const int x0 = int(std::floor(-dx)), y0 = int(std::floor(-dy));
    const double fx = -dx - x0, fy = -dy - y0;
    const auto& bgra = effect.bgra;
    for (int y = 0; y < h; ++y) {
        auto* pixel = shape.data() + std::size_t(y) * shape.stride();
        for (int x = 0; x < w; ++x, pixel += 4) {
            const int u = x + x0, v = y + y0;
            const double coverage = std::lerp(
                std::lerp(double(sample(u, v)), double(sample(u + 1, v)), fx),
                std::lerp(double(sample(u, v + 1)), double(sample(u + 1, v + 1)), fx), fy);
            const double amount = coverage * (1. - pixel[3] / 255.);
            for (int c = 0; c < 4; ++c)
                pixel[c] = round_u8_clamped(pixel[c] + amount * bgra[c]);
        }
    }
}

#if BBLITE_UI_SVG_IMAGES && BBLITE_HAS_IMAGE_DECODER
/** Sample the premultiplied image at its actual fractional SVG placement. */
inline void draw_image(lunasvg::Bitmap& target, const lunasvg::Element& image,
                       const lunasvg::Matrix& transform,
                       const UiElementRecord::CanvasBitmap& bitmap) {
    const auto box = image.getBoundingBox();
    if (!(box.w > 0 && box.h > 0) || transform.a * transform.d == transform.b * transform.c)
        return;
    const auto view =
        ui_svg_viewport(std::array{0., 0., double(bitmap.width), double(bitmap.height)}, box.w,
                        box.h, 1, image.getAttribute("preserveAspectRatio"));
    const auto m = transform.inverse();
    const float x_scale = static_cast<float>(std::hypot(m.a, m.c) / view.scale_x);
    const float y_scale = static_cast<float>(std::hypot(m.b, m.d) / view.scale_y);
    if (!(x_scale > 0 && y_scale > 0 && std::isfinite(x_scale) && std::isfinite(y_scale)))
        throw std::runtime_error("Non-finite SVG image scale.");
    image_sampling::Level source{bitmap.width, bitmap.height, bitmap.pixels};
    std::vector<std::uint8_t> decoded;
    const float width = bitmap.width / x_scale, height = bitmap.height / y_scale;
    // Reduce to the smallest rounded-up half size still covering both axes.
    // Residual downscaling uses the same mip filter as other UI images.
    while ((source.width + 1) / 2 >= width && (source.height + 1) / 2 >= height &&
           source.width > 1 && source.height > 1) {
        const int w = (source.width + 1) / 2, h = (source.height + 1) / 2;
        decoded = image_sampling::filtered(source, w, h, 1.f);
        source = {w, h, decoded};
    }
    const float reduction = std::max(source.width / width, source.height / height);
    if (!std::isfinite(reduction))
        throw std::runtime_error("SVG image scale exceeds the sampling range.");
    const image_sampling::Sampler sampler(source, reduction);
    // Meet letterboxes the image. Slice clips its overhang to the viewport.
    const auto coverage = [](double pos, double extent, double start, double span, double step) {
        const double left = std::max(0., start), right = std::min(extent, start + span);
        if (step == 0)
            return double(pos >= left && pos < right);
        return std::clamp(
            (std::min(pos + step * .5, right) - std::max(pos - step * .5, left)) / step, 0., 1.);
    };
    for (int y = 0; y < target.height(); ++y) {
        auto* out = target.data() + std::size_t(y) * target.stride();
        for (int x = 0; x < target.width(); ++x, out += 4) {
            const double px = m.a * (x + .5) + m.c * (y + .5) + m.e - box.x;
            const double py = m.b * (x + .5) + m.d * (y + .5) + m.f - box.y;
            const double alpha = coverage(px, box.w, view.x, view.scale_x * bitmap.width,
                                          std::abs(m.a) + std::abs(m.c)) *
                                 coverage(py, box.h, view.y, view.scale_y * bitmap.height,
                                          std::abs(m.b) + std::abs(m.d));
            if (!(alpha > 0))
                continue;
            const auto src = view.to_user({px, py});
            const float u = float(std::clamp(src.x / bitmap.width, 0., 1.)),
                        v = float(std::clamp(src.y / bitmap.height, 0., 1.));
            for (int c = 0; c < 4; ++c) {
                const int channel = c == 3 ? 3 : 2 - c;
                out[c] = round_u8_clamped(alpha * sampler.sample(u, v, channel));
            }
        }
    }
}
#endif
inline lunasvg::Bitmap filtered(lunasvg::Document& document, int width, int height,
                                const lunasvg::Matrix& scale, const UiSvgFilters& filters) {
    const auto root = document.documentElement();
    const auto groups = root.children();
    if (groups.size() != filters.size())
        throw std::runtime_error("SVG filter layers do not match the retained paint order.");
    const auto matrix = scale * root.getGlobalMatrix();
    auto bitmap = cleared_bitmap(width, height);
    if (bitmap.isNull())
        return {};
    for (std::size_t i = 0; i < groups.size(); ++i) {
        auto group = groups[i].toElement();
        const auto items = group.children();
        if (items.empty())
            continue;
        const auto first = items.front().toElement();
        const bool image = filters[i].image || first.hasAttribute("href");
        if (!image && filters[i].shadows.empty()) {
            group.render(bitmap, matrix);
            continue;
        }
        const auto transform = matrix * first.getLocalMatrix();
        // Filter the source before clipping to the viewport. A small shape in a
        // large SVG only needs its own ink and the accumulated filter margins.
        auto bounds = group.getBoundingBox();
        bounds.transform(matrix);
        if (!std::isfinite(bounds.x + bounds.y + bounds.w + bounds.h))
            throw std::runtime_error("Non-finite SVG filter bounds.");
        if (bounds.w <= 0 || bounds.h <= 0 || filters[i].opacity == 0)
            continue;
        std::vector<RasterShadow> shadows;
        float pad_x = 0, pad_y = 0;
        for (const auto& effect : filters[i].shadows) {
            if (!effect.bgra[3])
                continue;
            const auto& shadow = shadows.emplace_back(
                RasterShadow{transform.a * effect.dx + transform.c * effect.dy,
                             transform.b * effect.dx + transform.d * effect.dy,
                             std::hypot(transform.a, transform.c) * effect.sigma,
                             std::hypot(transform.b, transform.d) * effect.sigma, effect.bgra});
            pad_x += std::ceil(std::abs(shadow.dx) + 3 * shadow.sigma_x);
            pad_y += std::ceil(std::abs(shadow.dy) + 3 * shadow.sigma_y);
        }
        if (!(pad_x <= maximum_native_extent && pad_y <= maximum_native_extent))
            throw std::runtime_error("SVG shadow exceeds the native surface limit.");
        const auto axis = [](float pos, float extent, float pad, int limit) {
            const auto edge = [&](float p) {
                return static_cast<int>(std::clamp(p, -pad, float(limit) + pad));
            };
            return std::pair{edge(std::floor(pos) - pad), edge(std::ceil(pos + extent) + pad)};
        };
        const auto [left, right] = axis(bounds.x, bounds.w, pad_x, width);
        const auto [top, bottom] = axis(bounds.y, bounds.h, pad_y, height);
        if (left >= width || top >= height || right <= 0 || bottom <= 0)
            continue;
        const int w = right - left, h = bottom - top;
        if (w > int(maximum_native_extent) || h > int(maximum_native_extent))
            throw std::runtime_error("SVG filter layer exceeds the native surface limit.");
        const auto local = lunasvg::Matrix(1, 0, 0, 1, float(-left), float(-top)) * matrix;
        auto layer = cleared_bitmap(w, h);
        if (layer.isNull())
            return {};
#if BBLITE_UI_SVG_IMAGES && BBLITE_HAS_IMAGE_DECODER
        if (filters[i].image) {
            draw_image(layer, first, local * first.getLocalMatrix(), *filters[i].image);
        } else
#endif
        {
            // LunaSVG point-samples bitmaps. Integrate the premultiplied source before
            // filtering. Use finer coverage for small images and bound scratch storage.
            int levels = 0;
            while (image && levels < 4 && (std::max(w, h) << levels) < 128)
                ++levels;
            if (levels) {
                const int side = 1 << levels;
                auto fine = cleared_bitmap(w * side, h * side);
                if (fine.isNull())
                    return {};
                group.render(fine, lunasvg::Matrix(float(side), 0, 0, float(side), 0, 0) * local);
                const image_sampling::Level input{
                    fine.width(),
                    fine.height(),
                    {fine.data(), std::size_t(fine.stride()) * fine.height()}};
                std::vector<std::uint8_t> pixels;
                input.mip(levels, pixels);
                std::copy(pixels.begin(), pixels.end(), layer.data());
            } else
                group.render(layer, local);
        }
        for (const auto& shadow : shadows)
            apply_shadow(layer, shadow);
        const float opacity = filters[i].opacity;
        const int start = std::max(0, left);
        for (int y = std::max(0, top); y < std::min(height, bottom); ++y) {
            const auto* src =
                layer.data() + std::size_t(y - top) * layer.stride() + (start - left) * 4;
            auto* dst = bitmap.data() + std::size_t(y) * bitmap.stride() + start * 4;
            for (int x = start; x < std::min(width, right); ++x, src += 4, dst += 4) {
                const float keep = 1.f - opacity * src[3] / 255.f;
                for (int c = 0; c < 4; ++c)
                    dst[c] = round_u8_clamped(opacity * src[c] + keep * dst[c]);
            }
        }
    }
    return bitmap;
}
} // namespace bbl::pal::svg_coverage
