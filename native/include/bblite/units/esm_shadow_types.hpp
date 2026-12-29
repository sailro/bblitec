#pragma once

/** An exponential shadow map's textures and filters. */

#include <array>
#include <cstdint>

namespace bbl::upstream {

/**
 * The formats the pinned ESM factory asked for. Only these two appear
 * because only these two were recorded; a pin that used another fails at
 * generation rather than being mapped onto a neighbour here.
 */
enum class EsmTextureFormat {
    rgba16_float,
    depth32_float,
};

/** One texture the pinned ESM factory built, with its own descriptor. */
struct EsmTextureDescriptor {
    std::uint32_t width;
    std::uint32_t height;
    EsmTextureFormat format;
};

/** The filters `getBilinearSampler`'s descriptor named. */
enum class EsmFilter {
    nearest,
    linear,
};

/**
 * One generator's resources, in the pinned factory's own creation order:
 * the ESM colour map, its depth buffer, and the two blur halves. The
 * receiver samples the LAST of them, which is what `sg._depthTexture` is.
 */
struct EsmShadowResources {
    std::array<EsmTextureDescriptor, 4> textures;
    /** `blurHData` then `blurVData`: one texel step per pass. */
    std::array<std::array<float, 4>, 2> blur_directions;
    /** The one colour target `blurPipeline` declares. */
    EsmTextureFormat blur_target_format;
    /** `getBilinearSampler`'s magnify and minify filters. */
    struct {
        EsmFilter magnify;
        EsmFilter minify;
    } blur_sampler;
};

} // namespace bbl::upstream
