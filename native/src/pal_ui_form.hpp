#pragma once
#include <bblite/pal_system_fonts.hpp>
#include "pal_file_io.hpp"
#include "pal_ui_control_scheme.hpp"
#include "pal_ui_coverage.hpp"
#include "pal_ui_search_cancel.hpp"
#include <RmlUi/Core/Elements/ElementFormControl.h>
#include <RmlUi/Core/Elements/ElementFormControlSelect.h>
#include <RmlUi/Core/ElementText.h>
#include <RmlUi/Core/ElementUtilities.h>
#include <RmlUi/Core/Factory.h>
#include <RmlUi/Core/Context.h>
#include <RmlUi/Core/Core.h>
#include <RmlUi/Core/FontEngineInterface.h>
#include <RmlUi/Core/FontMetrics.h>
#include <RmlUi/Core/Decorator.h>
#include <RmlUi/Core/Geometry.h>
#include <RmlUi/Core/RenderManager.h>
#include <ft2build.h>
#include FT_FREETYPE_H
#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <optional>
#include <tuple>
#include <vector>

namespace bbl::pal {
// RmlUi otherwise treats HTML buttons as generic elements. Reuse its form
// control behavior for disabled focus, input activation and pseudo-classes,
// and vertically center block/inline-block content when the button is taller
// than its formatted children (e.g. stretched in a flex row, matching Chromium).
class UiButtonElement : public Rml::ElementFormControl {
public:
    explicit UiButtonElement(const Rml::String& tag) : ElementFormControl(tag) {}
    Rml::String GetValue() const override { return GetAttribute<Rml::String>("value", ""); }
    void SetValue(const Rml::String& value) override { SetAttribute("value", value); }

protected:
    void OnLayout() override {
        ElementFormControl::OnLayout();
        const auto display = GetDisplay();
        if (display != Rml::Style::Display::InlineBlock && display != Rml::Style::Display::Block)
            return;
        const auto content_top = GetBox().GetPosition(Rml::BoxArea::Content).y;
        const auto content_height = GetBox().GetSize(Rml::BoxArea::Content).y;
        float min_top = 0.f, max_bottom = 0.f;
        bool has_flow = false;
        const auto include = [&](float top, float bottom) {
            if (!has_flow) {
                min_top = top;
                max_bottom = bottom;
                has_flow = true;
            } else {
                min_top = std::min(min_top, top);
                max_bottom = std::max(max_bottom, bottom);
            }
        };
        for (int index = 0; index < GetNumChildren(); ++index) {
            auto* child = GetChild(index);
            const auto pos = child->GetPosition();
            if (pos == Rml::Style::Position::Absolute || pos == Rml::Style::Position::Fixed)
                continue;
            if (child->GetOffsetParent() != this)
                continue;
            const auto offset = child->GetRelativeOffset(Rml::BoxArea::Border);
            if (auto* text = rmlui_dynamic_cast<Rml::ElementText*>(child)) {
                const auto face = text->GetFontFaceHandle();
                const float line_height = text->GetLineHeight();
                float baseline_offset = line_height;
                if (face) {
                    const auto& metrics = Rml::GetFontEngineInterface()->GetFontMetrics(face);
                    baseline_offset =
                        (line_height - metrics.ascent - metrics.descent) * .5f + metrics.ascent;
                }
                for (const auto& line : text->GetLines()) {
                    const float top = offset.y + line.position.y - baseline_offset;
                    include(top, top + line_height);
                }
            } else {
                const auto& box = child->GetBox();
                include(offset.y - box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Top),
                        offset.y + box.GetSize(Rml::BoxArea::Border).y +
                            box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Bottom));
            }
        }
        if (!has_flow)
            return;
        const float used = max_bottom - min_top;
        if (content_height <= used + .5f)
            return;
        const float shift = std::floor((content_top + (content_height - used) * .5f) - min_top);
        if (shift <= 0.f)
            return;
        for (int index = 0; index < GetNumChildren(); ++index) {
            auto* child = GetChild(index);
            const auto pos = child->GetPosition();
            if (pos == Rml::Style::Position::Absolute || pos == Rml::Style::Position::Fixed)
                continue;
            if (child->GetOffsetParent() != this)
                continue;
            child->SetOffset(
                child->GetRelativeOffset(Rml::BoxArea::Border) + Rml::Vector2f{0.f, shift}, this);
        }
    }
};

// HTML's first <summary> child of <details> carries an inline disclosure marker
// inside its content box so authored summary padding pads around both marker
// and text without clobbering the marker inset.
class UiSummaryElement final : public Rml::Element {
    Rml::Element* marker = nullptr;

    bool is_primary_summary() const {
        auto* parent = GetParentNode();
        if (!parent || parent->GetTagName() != "details")
            return false;
        for (int index = 0; index < parent->GetNumChildren(); ++index) {
            auto* child = parent->GetChild(index);
            if (child->GetTagName() == "summary")
                return child == this;
        }
        return false;
    }

public:
    explicit UiSummaryElement(const Rml::String& tag) : Rml::Element(tag) {}

protected:
    void OnUpdate() override {
        Rml::Element::OnUpdate();
        if (is_primary_summary()) {
            if (!marker) {
                auto created = Rml::Factory::InstanceElement(this, "*", "bbl-summary-marker",
                                                             Rml::XMLAttributes{});
                if (created) {
                    created->SetPseudoElement(Rml::Element::PseudoElement::Internal);
                    created->SetProperty("display", "inline-block");
                    created->SetProperty("width", "1.06em");
                    created->SetProperty("height", "0");
                    created->SetProperty("vertical-align", "baseline");
                    created->SetProperty("pointer-events", "none");
                    created->SetProperty("focus", "none");
                    marker = GetNumChildren() > 0 ? InsertBefore(std::move(created), GetChild(0))
                                                  : AppendChild(std::move(created));
                }
            } else if (GetNumChildren() > 0 && GetChild(0) != marker) {
                auto owned = RemoveChild(marker);
                marker = InsertBefore(std::move(owned), GetChild(0));
            }
        } else if (marker) {
            auto* doomed = marker;
            marker = nullptr;
            RemoveChild(doomed);
        }
    }
    void OnChildRemove(Rml::Element* child) override {
        if (child == marker)
            marker = nullptr;
        Rml::Element::OnChildRemove(child);
    }
};

// Chromium 152's menulist box, measured in the capture browser: inside the CSS
// padding, an internal inset of 4px before the longest option label (its width
// rounded up), 16px after it holding the arrow, and 1px above and below the
// font's normal line height, whatever its line-height. RmlUi's default
// replacement box is an arbitrary 128px and cannot size an auto grid track.
inline constexpr float ui_select_inset_start = 4.f, ui_select_inset_end = 16.f,
                       ui_select_inset_block = 1.f;
// The arrow is centered 9px left of the border box's right edge, on its
// rounded-down vertical middle.
inline constexpr float ui_select_arrow_from_right = 9.f;

class UiSelectElement final : public Rml::ElementFormControlSelect {
    float baseline = 0.f;

    Rml::Style::FontKerning menu_kerning() const {
        const auto kerning = GetComputedValues().font_kerning();
        return kerning == Rml::Style::FontKerning::Auto ? Rml::Style::FontKerning::None : kerning;
    }

    static void append_text(Rml::Element& element, Rml::String& output) {
        if (const auto* text = rmlui_dynamic_cast<Rml::ElementText*>(&element))
            output += text->GetText();
        for (int index = 0; index < element.GetNumChildren(); ++index)
            append_text(*element.GetChild(index), output);
    }

public:
    explicit UiSelectElement(const Rml::String& tag) : ElementFormControlSelect(tag) {}
    float GetBaseline() const override { return baseline; }
    bool GetIntrinsicDimensions(Rml::Vector2f& dimensions, float& ratio) override {
        const auto face = GetFontFaceHandle();
        const auto& computed = GetComputedValues();
        // Chromium's menulist disables automatic kerning, while authored
        // font-kerning:normal still applies to its measurement and label.
        const Rml::TextShapingContext shaping{computed.language(), computed.direction(),
                                              menu_kerning(), computed.letter_spacing()};
        float label_width = 0;
        for (int index = 0; index < GetNumOptions(); ++index) {
            Rml::String text;
            append_text(*GetOption(index), text);
            if (face)
                label_width = std::max(label_width, Rml::GetFontEngineInterface()->GetStringWidth(
                                                        face, text, shaping, Rml::Character::Null));
        }
        const float density = Rml::ElementUtilities::GetDensityIndependentPixelRatio(this);
        const float line = face ? Rml::GetFontEngineInterface()->GetFontMetrics(face).line_spacing
                                : GetLineHeight();
        dimensions = {std::ceil(label_width / density) * density +
                          (ui_select_inset_start + ui_select_inset_end) * density,
                      line + 2.f * ui_select_inset_block * density};
        ratio = -1.f;
        return true;
    }

protected:
    void OnLayout() override {
        ElementFormControlSelect::OnLayout();
        if (auto* value = GetChild(1))
            value->SetProperty(Rml::PropertyId::FontKerning,
                               Rml::Property(static_cast<int>(menu_kerning()), Rml::Unit::KEYWORD));
        baseline = ElementFormControlSelect::GetBaseline();
        if (const auto face = GetFontFaceHandle()) {
            // RmlUi measures from the bottom margin edge. Chromium's menulist
            // centers its font's baseline in the content box, independently
            // of an authored line-height.
            const auto& metrics = Rml::GetFontEngineInterface()->GetFontMetrics(face);
            const auto& box = GetBox();
            baseline = box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Bottom) +
                       box.GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Bottom) +
                       box.GetEdge(Rml::BoxArea::Padding, Rml::BoxEdge::Bottom) +
                       (box.GetSize().y - metrics.line_spacing) * .5f + metrics.descent;
        }
        if (auto* arrow = GetChild(0)) {
            const float density = Rml::ElementUtilities::GetDensityIndependentPixelRatio(this);
            const auto size = GetBox().GetSize(Rml::BoxArea::Border);
            const auto arrow_size = arrow->GetBox().GetSize(Rml::BoxArea::Border);
            const Rml::Vector2f center{size.x - ui_select_arrow_from_right * density,
                                       std::floor(size.y / density * .5f) * density};
            arrow->SetOffset(center - arrow_size * .5f, this);
        }
    }
    void OnRender() override {
        ElementFormControlSelect::OnRender();
        // RmlUi formats selectvalue against the entire border box. Keep its
        // text inside the content area's internal inset, before the arrow.
        if (auto* value = GetChild(1)) {
            const float density = Rml::ElementUtilities::GetDensityIndependentPixelRatio(this);
            const auto content = GetBox().GetSize(Rml::BoxArea::Content);
            const float available =
                std::max(0.f, content.x - (ui_select_inset_start + ui_select_inset_end) * density);
            if (value->GetBox().GetSize(Rml::BoxArea::Content).x != available)
                Rml::ElementUtilities::FormatElement(value, {available, content.y});
            value->SetOffset(GetBox().GetPosition(Rml::BoxArea::Content) +
                                 Rml::Vector2f{ui_select_inset_start * density,
                                               (content.y - value->GetBox().GetSize().y) * .5f},
                             this);
        }
    }
};

/**
 * Chromium draws an open select's list in the top layer, above every stacking
 * context of the page and outside every clip. RmlUi keeps the list
 * (`selectbox`, `clip: none`) in its select's stacking contexts, where a later
 * sibling context -- a panel after the select's own -- paints and hit-tests
 * over it. While the focused select's box is open, the box and each stacking
 * context above it rise over their siblings; a page still reads its authored
 * z-index (`authored_z_index`).
 */
class UiSelectTopLayer {
public:
    /**
     * Raises the focused select's open box, or restores a closed one's chain; whether either ran.
     * A pressed option holds the focus until its release selects it, so the select is the
     * focused element or its ancestor.
     */
    bool sync(Rml::Context& context) {
        Rml::ElementFormControlSelect* select = nullptr;
        for (Rml::Element* focus = context.GetFocusElement(); focus && !select;
             focus = focus->GetParentNode())
            select = rmlui_dynamic_cast<Rml::ElementFormControlSelect*>(focus);
        const bool open = select && select->IsSelectBoxVisible();
        if (open && select_.get() == select)
            return false;
        bool changed = restore();
        if (open) {
            raise(*select);
            changed = true;
        }
        return changed;
    }

    /** The authored z-index of an element this layer raised. */
    [[nodiscard]] std::optional<Rml::Style::ZIndex>
    authored_z_index(const Rml::Element& element) const {
        for (const auto& raised : chain_)
            if (raised.element.get() == &element)
                return raised.authored;
        return std::nullopt;
    }

private:
    struct Raised {
        Rml::ObserverPtr<Rml::Element> element;
        std::optional<Rml::Property> local;
        Rml::Style::ZIndex authored;
    };

    /** RmlUi's local stacking context: a z-index, filter, mask, transform, isolation or clip-path. */
    static bool stacking_context(Rml::Element& element) {
        const auto& computed = element.GetComputedValues();
        const auto* clip_path = element.GetLocalProperty(Rml::PropertyId::ClipPath);
        return computed.z_index().type != Rml::Style::ZIndex::Auto || computed.has_filter() ||
               computed.has_backdrop_filter() || computed.has_mask_image() ||
               computed.has_local_transform() || computed.has_local_perspective() ||
               computed.isolation() == Rml::Style::Isolation::Isolate ||
               (clip_path && clip_path->ToString() != "none");
    }

    void raise(Rml::ElementFormControlSelect& select) {
        Rml::Element* box = nullptr;
        for (int index = 0; index < select.GetNumChildren(true); ++index)
            if (select.GetChild(index)->GetTagName() == "selectbox")
                box = select.GetChild(index);
        if (!box)
            return;
        select_ = select.GetObserverPtr();
        // The document's own stack orders documents, which no page shares.
        for (Rml::Element* element = box; element && element != select.GetOwnerDocument();
             element = element->GetParentNode()) {
            if (element != box && !stacking_context(*element))
                continue;
            const auto* local = element->GetLocalProperty(Rml::PropertyId::ZIndex);
            chain_.push_back({element->GetObserverPtr(),
                              local ? std::optional<Rml::Property>(*local) : std::nullopt,
                              element->GetComputedValues().z_index()});
            element->SetProperty(Rml::PropertyId::ZIndex,
                                 Rml::Property(2147483647.f, Rml::Unit::NUMBER));
        }
    }

    bool restore() {
        const bool raised = !chain_.empty();
        for (const auto& entry : chain_) {
            Rml::Element* element = entry.element.get();
            if (!element)
                continue;
            if (entry.local)
                element->SetProperty(Rml::PropertyId::ZIndex, *entry.local);
            else
                element->RemoveProperty(Rml::PropertyId::ZIndex);
        }
        chain_.clear();
        select_.reset();
        return raised;
    }

    Rml::ObserverPtr<Rml::Element> select_;
    std::vector<Raised> chain_;
};

class UiControlArrowDecorator final : public Rml::Decorator {
    bool solid;
    struct Data {
        /** The solid arrow's triangle. */
        Rml::Geometry geometry;
        /** The chevron's pixels. */
        UiPixelQuad chevron;
        Rml::Vector2f size{};
        Rml::ColourbPremultiplied color{};
        float density = 0;
    };
    // The chevron's texture, in CSS pixels around its center.
    static constexpr float chevron_width = 12.f, chevron_height = 8.f;

    // Chromium 152's menulist arrow, fitted to its rasterization: a 2px stroke
    // with butt caps through (-4,-2), (0,2) and (4,-2) CSS pixels from the
    // center, antialiased by pixel coverage.
    static bool in_chevron(float x, float y) {
        x -= chevron_width * .5f;
        y -= chevron_height * .5f;
        for (const float side : {-1.f, 1.f}) {
            // Along and across the segment from (side * 4, -2) to (0, 2).
            const float dx = -side * 4.f, dy = 4.f, length = std::sqrt(dx * dx + dy * dy);
            const float along = ((x - side * 4.f) * dx + (y + 2.f) * dy) / length;
            const float across = std::abs((x - side * 4.f) * dy - (y + 2.f) * dx) / length;
            if (along >= 0.f && along <= length && across <= 1.f)
                return true;
        }
        return false;
    }

public:
    explicit UiControlArrowDecorator(bool solid) : solid(solid) {}
    Rml::DecoratorDataHandle GenerateElementData(Rml::Element*, Rml::BoxArea) const override {
        return reinterpret_cast<Rml::DecoratorDataHandle>(new Data{});
    }
    void ReleaseElementData(Rml::DecoratorDataHandle handle) const override {
        delete reinterpret_cast<Data*>(handle);
    }
    void RenderElement(Rml::Element* element, Rml::DecoratorDataHandle handle) const override {
        auto& data = *reinterpret_cast<Data*>(handle);
        const auto size = element->GetBox().GetSize(Rml::BoxArea::Content);
        const auto color = element->GetComputedValues().color().ToPremultiplied();
        const float density = Rml::ElementUtilities::GetDensityIndependentPixelRatio(element);
        if (!solid) {
            // The texture snaps to the pixel grid around the box's center.
            const int width = static_cast<int>(std::ceil(chevron_width * density)),
                      height = static_cast<int>(std::ceil(chevron_height * density));
            if (data.color != color || data.density != density || !data.chevron) {
                data.chevron.build(element->GetContext()->GetRenderManager(),
                                   ui_coverage_pixels(width, height, density, color, in_chevron),
                                   width, height);
                data.color = color;
                data.density = density;
            }
            const auto center = element->GetAbsoluteOffset(Rml::BoxArea::Content) + size * .5f;
            data.chevron.render(
                {std::round(center.x - width * .5f), std::round(center.y - height * .5f)});
            return;
        }
        if (data.size != size || data.color != color || data.density != density) {
            Rml::Mesh mesh;
            const bool horizontal = element->GetParentNode()->GetTagName() == "scrollbarhorizontal";
            const float direction = element->GetTagName() == "sliderarrowdec" ? -1.f : 1.f;
            for (auto point : {Rml::Vector2f{-4, -2.5f}, {0, 3}, {4, -2.5f}}) {
                point.y *= direction;
                if (horizontal)
                    std::swap(point.x, point.y);
                mesh.vertices.push_back({size * .5f + point * density, color, {}});
            }
            mesh.indices = {0, 1, 2};
            data.geometry = element->GetContext()->GetRenderManager().MakeGeometry(std::move(mesh));
            data.size = size;
            data.color = color;
            data.density = density;
        }
        data.geometry.Render(element->GetAbsoluteOffset(Rml::BoxArea::Content));
    }
};

class UiControlArrowDecoratorInstancer final : public Rml::DecoratorInstancer {
public:
    Rml::SharedPtr<Rml::Decorator>
    InstanceDecorator(const Rml::String& name, const Rml::PropertyDictionary&,
                      const Rml::DecoratorInstancerInterface&) override {
        return Rml::MakeShared<UiControlArrowDecorator>(name == "bbl-native-scroll-arrow");
    }
};

/**
 * Chromium 152's search field cancel button (ThemePainterDefault::PaintSearchFieldCancelButton):
 * its light or dark image, the pressed one while the button is active, drawn over the button's
 * square content box at the pixel grid. Chromium's GPU raster samples it trilinearly with a -0.5
 * level-of-detail bias (Skia's sharpened mipmaps; measured): each mip level halves its parent with a
 * box filter on an even side and a 1-2-1 filter on an odd one, in 8-bit channels.
 */
class UiSearchCancelDecorator final : public Rml::Decorator {
    const UiControlSchemeProperties& properties;
    struct Data {
        UiPixelQuad quad;
        int side = 0;
        const UiSearchCancelImage* image = nullptr;
    };

    struct Level {
        int side;
        std::vector<float> pixels;
        float at(int x, int y, int channel) const {
            x = std::clamp(x, 0, side - 1);
            y = std::clamp(y, 0, side - 1);
            return pixels[(static_cast<std::size_t>(y) * side + x) * 4 + channel];
        }
    };

    static Level half(const Level& level) {
        const int side = std::max(1, level.side / 2);
        // Taps and weights along one axis: a box on an even side, 1-2-1 on an odd one.
        const bool odd = level.side % 2 != 0;
        const std::array<float, 3> weights =
            odd ? std::array<float, 3>{.25f, .5f, .25f} : std::array<float, 3>{.5f, .5f, 0.f};
        Level result{side, std::vector<float>(static_cast<std::size_t>(side) * side * 4)};
        for (int y = 0; y < side; ++y)
            for (int x = 0; x < side; ++x)
                for (int channel = 0; channel < 4; ++channel) {
                    float sum = 0;
                    for (int dy = 0; dy < 3; ++dy)
                        for (int dx = 0; dx < 3; ++dx)
                            sum += level.at(2 * x + dx, 2 * y + dy, channel) * weights[dx] *
                                   weights[dy];
                    // Skia keeps each level in 8-bit channels.
                    result.pixels[(static_cast<std::size_t>(y) * side + x) * 4 + channel] =
                        std::round(sum);
                }
        return result;
    }

    /** Bilinear sample of `level` at pixel (x, y) of a `side`-pixel square drawn over it. */
    static float bilinear(const Level& level, int side, int x, int y, int channel) {
        const float scale = static_cast<float>(level.side) / static_cast<float>(side);
        const float u = (x + .5f) * scale - .5f, v = (y + .5f) * scale - .5f;
        const int x0 = static_cast<int>(std::floor(u)), y0 = static_cast<int>(std::floor(v));
        const float fx = u - x0, fy = v - y0;
        const float top = level.at(x0, y0, channel) * (1 - fx) + level.at(x0 + 1, y0, channel) * fx;
        const float bottom =
            level.at(x0, y0 + 1, channel) * (1 - fx) + level.at(x0 + 1, y0 + 1, channel) * fx;
        return top * (1 - fy) + bottom * fy;
    }

    static std::vector<Rml::byte> resample(const UiSearchCancelImage& image, int side) {
        const float lod = std::max(
            0.f,
            std::log2(static_cast<float>(ui_search_cancel_side) / static_cast<float>(side)) - .5f);
        Level finer{ui_search_cancel_side, std::vector<float>(image.begin(), image.end())};
        for (int level = 0; level < static_cast<int>(lod) && finer.side > 1; ++level)
            finer = half(finer);
        const float blend = finer.side > 1 ? lod - std::floor(lod) : 0.f;
        const Level coarser = blend > 0.f ? half(finer) : Level{};
        std::vector<Rml::byte> bytes(static_cast<std::size_t>(side) * side * 4);
        for (int y = 0; y < side; ++y)
            for (int x = 0; x < side; ++x)
                for (int channel = 0; channel < 4; ++channel) {
                    float value = bilinear(finer, side, x, y, channel);
                    if (blend > 0.f)
                        value += (bilinear(coarser, side, x, y, channel) - value) * blend;
                    bytes[(static_cast<std::size_t>(y) * side + x) * 4 + channel] =
                        static_cast<Rml::byte>(std::round(value));
                }
        return bytes;
    }

public:
    explicit UiSearchCancelDecorator(const UiControlSchemeProperties& properties)
        : properties(properties) {}
    Rml::DecoratorDataHandle GenerateElementData(Rml::Element*, Rml::BoxArea) const override {
        return reinterpret_cast<Rml::DecoratorDataHandle>(new Data{});
    }
    void ReleaseElementData(Rml::DecoratorDataHandle handle) const override {
        delete reinterpret_cast<Data*>(handle);
    }
    void RenderElement(Rml::Element* element, Rml::DecoratorDataHandle handle) const override {
        auto& data = *reinterpret_cast<Data*>(handle);
        const auto size = element->GetBox().GetSize(Rml::BoxArea::Content);
        const int side = static_cast<int>(std::round(std::min(size.x, size.y)));
        if (side <= 0)
            return;
        const bool dark = ui_dark_color_scheme(*element, properties),
                   pressed = element->IsPseudoClassSet("active");
        const auto& image = dark ? pressed ? ui_search_cancel_dark_pressed : ui_search_cancel_dark
                            : pressed ? ui_search_cancel_light_pressed
                                      : ui_search_cancel_light;
        if (data.side != side || data.image != &image) {
            data.quad.build(element->GetContext()->GetRenderManager(), resample(image, side), side,
                            side);
            data.side = side;
            data.image = &image;
        }
        const auto origin = element->GetAbsoluteOffset(Rml::BoxArea::Content);
        data.quad.render({std::round(origin.x), std::round(origin.y)});
    }
};

// Browser text controls retain fractional advances even when their glyph masks
// are grid fitted. RmlUi's default font engine stores integer glyph advances.
// For a fixed-pitch face the difference is one uniform spacing adjustment.
class TextFormMetrics {
public:
    TextFormMetrics() {
        if (FT_Init_FreeType(&library))
            throw std::runtime_error("Text form font metrics initialization failed.");
    }
    ~TextFormMetrics() { FT_Done_FreeType(library); }
    TextFormMetrics(const TextFormMetrics&) = delete;
    TextFormMetrics& operator=(const TextFormMetrics&) = delete;

    std::optional<float> spacing(const std::string& family, int weight, float size) {
        const auto key = std::tuple{family, weight, size};
        const auto found = cache.find(key);
        if (found != cache.end())
            return found->second;
        return cache.emplace(key, measure(family, weight, size)).first->second;
    }

private:
    std::optional<float> measure(const std::string& family, int weight, float size) {
        const auto descriptor = find_system_font(family, weight);
        if (!descriptor)
            return std::nullopt;
        const auto bytes = detail::read_binary_file_bounded(
            descriptor->path,
            (std::min)(detail::maximum_resource_file_bytes,
                       static_cast<std::uintmax_t>((std::numeric_limits<FT_Long>::max)())),
            "resolved text form font", detail::FileLinks::follow);
        FT_Face face = nullptr;
        if (FT_New_Memory_Face(library, bytes.data(), static_cast<FT_Long>(bytes.size()),
                               descriptor->face_index, &face))
            throw std::runtime_error("Text form font metrics could not open the resolved face.");
        struct Release {
            FT_Face face;
            ~Release() { FT_Done_Face(face); }
        } release{face};
        if (!FT_IS_FIXED_WIDTH(face))
            return std::nullopt;
        const auto glyph = FT_Get_Char_Index(face, ' ');
        if (FT_Load_Glyph(face, glyph, FT_LOAD_NO_SCALE))
            throw std::runtime_error("Text form design advance lookup failed.");
        const float design =
            static_cast<float>(face->glyph->metrics.horiAdvance) * size / face->units_per_EM;
        if (FT_Set_Pixel_Sizes(face, 0, static_cast<FT_UInt>(std::lround(size))) ||
            FT_Load_Glyph(face, glyph, FT_LOAD_DEFAULT))
            throw std::runtime_error("Text form hinted advance lookup failed.");
        const float hinted = static_cast<float>(face->glyph->advance.x) / 64.f;
        return design - hinted;
    }
    FT_Library library = nullptr;
    std::map<std::tuple<std::string, int, float>, std::optional<float>> cache;
};
} // namespace bbl::pal
