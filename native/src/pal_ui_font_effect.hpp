#pragma once

#include <RmlUi/Core/CallbackTexture.h>
#include <RmlUi/Core/FontEffect.h>
#include <RmlUi/Core/MeshUtilities.h>
#include <RmlUi/Core/RenderManager.h>
#include <algorithm>
#include <cmath>
#include <memory>
#include <optional>
#include <vector>

namespace bbl::pal {

struct UiGlyphTexture {
    std::shared_ptr<Rml::CallbackTextureSource> texture;
    Rml::Vector2f uv0{0, 0}, uv1{1, 1};
};

struct UiFontEffectRaster {
    Rml::Vector2i offset{}, dimensions{};
    UiGlyphTexture image;
};

// Platform font engines supply their glyph coverage; RmlUi remains the owner
// of effect metrics and filtering for both monochrome and color glyphs.
inline std::optional<UiFontEffectRaster> ui_font_effect_metrics(const Rml::FontGlyph& glyph,
                                                                const Rml::FontEffect& effect) {
    UiFontEffectRaster result{{0, 0}, glyph.bitmap_dimensions, {}};
    if (!effect.GetGlyphMetrics(result.offset, result.dimensions, glyph))
        return std::nullopt;
    if (!effect.HasUniqueTexture())
        result.dimensions = glyph.bitmap_dimensions;
    return result;
}

inline std::optional<UiFontEffectRaster> ui_font_effect_raster(const Rml::FontGlyph& glyph,
                                                               const Rml::FontEffect& effect) {
    auto raster = ui_font_effect_metrics(glyph, effect);
    if (!raster)
        return std::nullopt;
    auto& result = *raster;
    const bool unique = effect.HasUniqueTexture();
    if (!unique && glyph.color_format == Rml::ColorFormat::A8)
        return raster;
    std::vector<Rml::byte> pixels(static_cast<std::size_t>(result.dimensions.x) *
                                  result.dimensions.y * 4);
    if (unique) {
        effect.GenerateGlyphTexture(pixels.data(), result.dimensions, result.dimensions.x * 4,
                                    glyph);
    } else {
        const std::size_t stride = glyph.color_format == Rml::ColorFormat::RGBA8 ? 4 : 1;
        for (std::size_t index = 0; index < pixels.size() / 4; ++index) {
            const auto alpha = glyph.bitmap_data[index * stride + stride - 1];
            for (std::size_t channel = 0; channel < 4; ++channel)
                pixels[index * 4 + channel] = alpha;
        }
    }
    result.image.texture = std::make_shared<Rml::CallbackTextureSource>(
        [pixels = std::move(pixels),
         dimensions = result.dimensions](const Rml::CallbackTextureInterface& output) {
            return output.GenerateTexture(pixels, dimensions);
        });
    return raster;
}

inline void ui_font_effect_mesh(Rml::RenderManager& manager, const UiFontEffectRaster& raster,
                                Rml::CallbackTextureSource& base_texture,
                                Rml::Vector2f glyph_origin, const Rml::FontEffect& effect,
                                float opacity, Rml::TexturedMeshList& meshes,
                                Rml::Vector2f uv0 = {0, 0}, Rml::Vector2f uv1 = {1, 1}) {
    meshes.emplace_back();
    const auto& image = raster.image;
    meshes.back().texture = (image.texture ? *image.texture : base_texture).GetTexture(manager);
    auto color = effect.GetColour();
    color.alpha = static_cast<Rml::byte>(std::clamp(std::lround(color.alpha * opacity), 0l, 255l));
    Rml::MeshUtilities::GenerateQuad(
        meshes.back().mesh, glyph_origin + Rml::Vector2f(raster.offset),
        Rml::Vector2f(raster.dimensions), color.ToPremultiplied(), image.texture ? image.uv0 : uv0,
        image.texture ? image.uv1 : uv1);
}

} // namespace bbl::pal
