#pragma once

#include "pal_ui_control_marks.hpp"

namespace bbl::pal {

/**
 * Chromium's radio button over the control palette: a ring one CSS pixel wide around the
 * background, and checked a disk of 0.6 of its size.
 */
class UiRadioDecorator final : public UiElementDataDecorator<UiRadioDecorator> {
    friend UiElementDataDecorator<UiRadioDecorator>;
    struct Paint {
        UiRgba ring, background, dot;
        friend bool operator==(const Paint&, const Paint&) = default;
    };
    struct Data {
        UiPixelQuad quad;
        std::optional<std::tuple<int, int, float, Paint>> painted;
    };
    const UiControlSchemeProperties& properties;

    static std::vector<Rml::byte> pixels(int width, int height, float density, const Paint& paint) {
        const float size = static_cast<float>(std::min(width, height)) / density;
        const Rml::Vector2f center{width * .5f / density, height * .5f / density};
        // Each disk's fraction of the pixels, from the ring's outer edge to the dot.
        const auto disk = [&](float radius) {
            return ui_coverage_pixels(width, height, density, {255, 255, 255, 255},
                                      [&](float x, float y) {
                                          x -= center.x;
                                          y -= center.y;
                                          return x * x + y * y <= radius * radius;
                                      });
        };
        auto result = disk(size * .5f);
        const auto inner = disk(size * .5f - 1.f), dot = disk(size * .3f);
        for (std::size_t pixel = 0; pixel < result.size(); pixel += 4) {
            const float parts[] = {static_cast<float>(result[pixel] - inner[pixel]),
                                   static_cast<float>(inner[pixel] - dot[pixel]),
                                   static_cast<float>(dot[pixel])};
            float color[4]{};
            for (int part = 0; const auto& rgba : {paint.ring, paint.background, paint.dot}) {
                const float alpha = parts[part++] / 255.f * static_cast<float>(rgba.a) / 255.f;
                color[0] += alpha * rgba.r;
                color[1] += alpha * rgba.g;
                color[2] += alpha * rgba.b;
                color[3] += alpha * 255.f;
            }
            for (std::size_t channel = 0; channel < 4; ++channel)
                result[pixel + channel] = static_cast<Rml::byte>(std::lround(color[channel]));
        }
        return result;
    }

public:
    explicit UiRadioDecorator(const UiControlSchemeProperties& properties)
        : properties(properties) {}
    void RenderElement(Rml::Element* element, Rml::DecoratorDataHandle handle) const override {
        if (element->GetProperty<int>("appearance") != 0)
            return;
        const auto size = element->GetBox().GetSize(Rml::BoxArea::Border);
        const int width = static_cast<int>(std::lround(size.x)),
                  height = static_cast<int>(std::lround(size.y));
        if (width <= 0 || height <= 0)
            return;
        const auto state = ui_control_state(*element);
        const bool disabled = state == UiControlState::Disabled,
                   checked = element->IsPseudoClassSet("checked");
        const auto colors = ui_control_colors(*element, properties, disabled);
        const auto& palette = *colors.palette;
        Paint paint{palette.border[static_cast<std::size_t>(state)], palette.checkmark, {}};
        // The palette's border is a slider's, translucent in the light scheme.
        paint.ring.a = 255;
        if (checked)
            paint.ring = colors.accent_color(state);
        if (disabled && &palette == &ui_light_control_palette) {
            paint.ring = {185, 185, 185, 169};
            paint.background = {245, 245, 245, 174};
        }
        paint.dot = !checked                         ? paint.background
                    : disabled && paint.ring.a < 255 ? UiRgba{196, 196, 196, 199}
                                                     : paint.ring;
        auto& data = *reinterpret_cast<Data*>(handle);
        const float density = element->GetContext()->GetDensityIndependentPixelRatio();
        const auto key = std::tuple{width, height, density, paint};
        if (data.painted != key) {
            data.quad.build(element->GetContext()->GetRenderManager(),
                            pixels(width, height, density, paint), width, height);
            data.painted = key;
        }
        data.quad.render(element->GetAbsoluteOffset(Rml::BoxArea::Border));
    }
};

} // namespace bbl::pal
