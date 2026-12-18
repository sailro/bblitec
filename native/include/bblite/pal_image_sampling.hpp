#pragma once

#include <bblite/features/has_ui.hpp>

#include <cstdint>
#include <span>
#include <vector>

// UI builds link the media unit. Header-only programs and standalone
// OffscreenCanvas users have no such dependency.
#define BBLITE_SEPARATE_CANVAS_PIXELS (BBLITE_SEPARATE_RUNTIME_UNITS && BBLITE_HAS_UI)
#if BBLITE_SEPARATE_CANVAS_PIXELS
#define BBLITE_CANVAS_INLINE
#else
#define BBLITE_CANVAS_INLINE inline
#endif

namespace bbl::pal {

namespace image_sampling {
struct Level {
    int width = 0;
    int height = 0;
    std::span<const std::uint8_t> pixels;

    BBLITE_CANVAS_INLINE int at(int x, int y, int channel) const;
    BBLITE_CANVAS_INLINE Level half(std::vector<std::uint8_t>& output) const;
    BBLITE_CANVAS_INLINE Level mip(int levels, std::vector<std::uint8_t>& output) const;
    BBLITE_CANVAS_INLINE float sample(float u, float v, int channel) const;
};

/** A trilinear sampler borrowing its source and owning any reduced levels. */
class Sampler {
public:
    BBLITE_CANVAS_INLINE Sampler(Level source, float scale);
    Sampler(const Sampler&) = delete;
    Sampler& operator=(const Sampler&) = delete;
    BBLITE_CANVAS_INLINE float sample(float u, float v, int channel) const;

private:
    std::vector<std::uint8_t> pixels, coarse_pixels;
    Level fine, coarse;
    float blend;
};

BBLITE_CANVAS_INLINE std::vector<std::uint8_t> sample_nearest(Level source, int width, int height);
BBLITE_CANVAS_INLINE std::vector<std::uint8_t> filtered(Level source, int width, int height,
                                                        float scale);
} // namespace image_sampling

BBLITE_CANVAS_INLINE std::vector<std::uint8_t> resample_rgba(image_sampling::Level source,
                                                             int width, int height);

} // namespace bbl::pal

#if !BBLITE_SEPARATE_CANVAS_PIXELS
#include <bblite/detail/pal_image_sampling_impl.inl>
#endif
