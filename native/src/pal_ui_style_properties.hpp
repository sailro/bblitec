#pragma once

#include <RmlUi/Core/Element.h>
#include <RmlUi/Core/PropertyDefinition.h>
#include <RmlUi/Core/StyleSheetSpecification.h>
#include <RmlUi/Core/ElementUtilities.h>

namespace bbl::pal {

inline constexpr char ui_layer_prefix[] = "bbl-layer://";
inline constexpr char ui_nearest_prefix[] = "bbl-nearest://";

inline bool ui_nearest_image_sampling(Rml::Element& element) {
    // The last two image-rendering keywords below select nearest sampling.
    const auto* rendering = element.GetProperty("image-rendering");
    return rendering && rendering->Get<int>() >= 2;
}

inline bool ui_transform_layer(Rml::Element& element) {
    return Rml::ElementUtilities::IsTransformLayer(element);
}

inline void register_ui_style_properties() {
    Rml::StyleSheetSpecification::RegisterProperty("will-change", "auto", false, true)
        .AddParser("string");
    Rml::StyleSheetSpecification::RegisterProperty("appearance", "auto", false)
        .AddParser("keyword", "auto, none");
    Rml::StyleSheetSpecification::RegisterProperty("image-rendering", "auto", true)
        .AddParser("keyword", "auto, smooth, crisp-edges, pixelated");
    Rml::StyleSheetSpecification::RegisterShorthand("-webkit-appearance", "appearance",
                                                    Rml::ShorthandType::Replicate);
    Rml::StyleSheetSpecification::RegisterProperty("scroll-snap-type", "none", false)
        .AddParser("string");
    Rml::StyleSheetSpecification::RegisterProperty("scroll-snap-align", "none", false)
        .AddParser("keyword", "none, start, center, end");
    for (const char* side : {"top", "right", "bottom", "left"})
        Rml::StyleSheetSpecification::RegisterProperty(Rml::String("scroll-padding-") + side, "0px",
                                                       false)
            .AddParser("length_percent");
    Rml::StyleSheetSpecification::RegisterShorthand(
        "scroll-padding",
        "scroll-padding-top, scroll-padding-right, scroll-padding-bottom, scroll-padding-left",
        Rml::ShorthandType::Box);
    // The retained box formatter uses horizontal left-to-right layout. Logical
    // spacing shares its physical properties, including cascade and removal.
    for (const Rml::String family : {"padding", "margin", "scroll-padding"}) {
        const auto shorthand = [&](const char* suffix, const Rml::String& properties) {
            Rml::StyleSheetSpecification::RegisterShorthand(family + suffix, properties,
                                                            Rml::ShorthandType::Replicate);
        };
        shorthand("-inline", family + "-left, " + family + "-right");
        shorthand("-block", family + "-top, " + family + "-bottom");
        shorthand("-inline-start", family + "-left");
        shorthand("-inline-end", family + "-right");
        shorthand("-block-start", family + "-top");
        shorthand("-block-end", family + "-bottom");
    }
}

} // namespace bbl::pal
