#pragma once
#include <bblite/pal_image_sampling.hpp>
#include <bblite/pal_system_fonts.hpp>
#include "pal_file_io.hpp"
#include "pal_ui_control_marks.hpp"
#include "pal_ui_control_scheme.hpp"
#include "pal_ui_coverage.hpp"
#include "pal_ui_search_cancel.hpp"
#include <RmlUi/Core/Elements/ElementFormControl.h>
#include <RmlUi/Core/Elements/ElementFormControlSelect.h>
#include <RmlUi/Core/Elements/ElementFormControlTextArea.h>
#include <RmlUi/Core/ElementText.h>
#include <RmlUi/Core/ElementUtilities.h>
#include <RmlUi/Core/Factory.h>
#include <RmlUi/Core/Context.h>
#include <RmlUi/Core/Core.h>
#include <RmlUi/Core/FontEngineInterface.h>
#include <RmlUi/Core/FontMetrics.h>
#include <RmlUi/Core/Decorator.h>
#include <RmlUi/Core/Geometry.h>
#include <RmlUi/Core/Math.h>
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
// control behavior for disabled focus, input activation and pseudo-classes.
class UiButtonElement : public Rml::ElementFormControl {
public:
    explicit UiButtonElement(const Rml::String& tag) : ElementFormControl(tag) {}
    Rml::String GetValue() const override { return GetAttribute<Rml::String>("value", ""); }
    void SetValue(const Rml::String& value) override { SetAttribute("value", value); }
};

// HTML's first <summary> child of <details> carries an inline disclosure marker
// inside its content box so authored summary padding pads around both marker
// and text without clobbering the marker inset.
class UiSummaryElement final : public Rml::Element {
    Rml::Element* marker = nullptr;

    void size_marker() {
        // Chromium resolves the symbol and gap separately. Only the symbol
        // scales with CSS zoom; the gap uses the unzoomed font size.
        const auto& style = GetComputedValues();
        const float side = Rml::Math::ToLayoutUnit(style.font_size() * ui_disclosure_side_em);
        const float gap = Rml::Math::ToLayoutUnit(style.font_size() / style.zoom() * .4f);
        marker->SetProperty(Rml::PropertyId::Width, Rml::Property(side + gap, Rml::Unit::PX));
    }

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
    void OnPropertyChange(const Rml::PropertyIdSet& changed) override {
        Rml::Element::OnPropertyChange(changed);
        if (marker && (changed.Contains(Rml::PropertyId::FontSize) ||
                       changed.Contains(Rml::PropertyId::Zoom)))
            size_marker();
    }

    void OnUpdate() override {
        Rml::Element::OnUpdate();
        if (is_primary_summary()) {
            if (!marker) {
                auto created = Rml::Factory::InstanceElement(this, "*", "bbl-summary-marker",
                                                             Rml::XMLAttributes{});
                if (created) {
                    created->SetPseudoElement(Rml::Element::PseudoElement::Internal);
                    created->SetProperty("display", "inline-block");
                    created->SetProperty("height", "0");
                    created->SetProperty("vertical-align", "baseline");
                    created->SetProperty("pointer-events", "none");
                    created->SetProperty("focus", "none");
                    marker = GetNumChildren() > 0 ? InsertBefore(std::move(created), GetChild(0))
                                                  : AppendChild(std::move(created));
                    size_marker();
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

/** The side of the resize grip, in CSS pixels. */
inline constexpr float ui_resize_grip_side = 16.f;

/** A textarea and its resize grip, a part over the text in the corner of its padding box. */
class UiTextAreaElement final : public Rml::ElementFormControlTextArea {
    Rml::Element* grip = nullptr;

    void place_grip() {
        const float side =
            ui_resize_grip_side * Rml::ElementUtilities::GetDensityIndependentPixelRatio(this);
        grip->SetBox(Rml::Box(Rml::Vector2f(side)));
        const auto& box = GetBox();
        // It does not scroll with the text.
        grip->SetOffset(box.GetPosition(Rml::BoxArea::Padding) +
                            box.GetSize(Rml::BoxArea::Padding) - Rml::Vector2f(side),
                        this, true);
    }

public:
    explicit UiTextAreaElement(const Rml::String& tag) : ElementFormControlTextArea(tag) {
        grip = AppendChild(Rml::Factory::InstanceElement(this, "*", "bbl-resize-grip", {}), false);
    }

protected:
    void OnResize() override {
        place_grip();
        ElementFormControlTextArea::OnResize();
    }
    void OnLayout() override {
        place_grip();
        ElementFormControlTextArea::OnLayout();
    }
};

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

/** RmlUi's local stacking context: z-index, filter, mask, transform, isolation, blend, contain, opacity, or clip-path. */
[[nodiscard]] inline bool ui_element_creates_stacking_context(Rml::Element& element) {
    const auto& computed = element.GetComputedValues();
    if (computed.z_index().type != Rml::Style::ZIndex::Auto || computed.has_filter() ||
        computed.has_backdrop_filter() || computed.has_mask_image() ||
        computed.has_local_transform() || computed.has_local_perspective() ||
        computed.isolation() == Rml::Style::Isolation::Isolate ||
        computed.mix_blend_mode() != Rml::Style::MixBlendMode::Normal ||
        computed.contain() != Rml::Style::Contain::None || computed.group_opacity() < 1.f)
        return true;
    const auto* clip_path = element.GetLocalProperty(Rml::PropertyId::ClipPath);
    return clip_path && clip_path->ToString() != "none";
}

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
            if (element != box && !ui_element_creates_stacking_context(*element))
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

class UiControlArrowDecorator final : public UiElementDataDecorator<UiControlArrowDecorator> {
    friend UiElementDataDecorator<UiControlArrowDecorator>;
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
    void RenderElement(Rml::Element* element, Rml::DecoratorDataHandle handle) const override {
        auto& data = *reinterpret_cast<Data*>(handle);
        const auto size = element->GetBox().GetSize(Rml::BoxArea::Content);
        const auto color = element->GetComputedValues().color().ToPremultiplied();
        // Native scrollbar arrows follow display density; the select chevron
        // belongs to the zoomed form control.
        const float density = solid
                                  ? element->GetContext()->GetDensityIndependentPixelRatio()
                                  : Rml::ElementUtilities::GetDensityIndependentPixelRatio(element);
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
 * square content box at the pixel grid.
 */
class UiSearchCancelDecorator final : public UiElementDataDecorator<UiSearchCancelDecorator> {
    friend UiElementDataDecorator<UiSearchCancelDecorator>;
    const UiControlSchemeProperties& properties;
    struct Data {
        UiPixelQuad quad;
        int side = 0;
        const UiSearchCancelImage* image = nullptr;
    };

    static std::vector<Rml::byte> resample(const UiSearchCancelImage& image, int side) {
        return resample_rgba({ui_search_cancel_side, ui_search_cancel_side, image}, side, side);
    }

public:
    explicit UiSearchCancelDecorator(const UiControlSchemeProperties& properties)
        : properties(properties) {}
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

/**
 * Chromium's resize grip (ScrollableAreaPainter::DrawPlatformResizerImage): two diagonal lines of
 * black at 60 %, each with a white one a pixel below and right of it, while its field's `resize` allows a side.
 */
class UiResizeGripDecorator final : public UiElementDataDecorator<UiResizeGripDecorator> {
    friend UiElementDataDecorator<UiResizeGripDecorator>;
    const UiControlSchemeProperties& properties;
    struct Data {
        UiPixelQuad quad;
        float density = 0;
    };

    /** A line one pixel wide, from (`right`, `top`) down to the left, to `left`. */
    struct Line {
        float right, top, left;
    };

    static std::vector<Rml::byte> stroke(int side, float density, Rml::ColourbPremultiplied color,
                                         std::array<Line, 2> lines) {
        const auto any = [&lines](auto covers) {
            return std::max(covers(lines[0]), covers(lines[1]));
        };
        if (density > 1.f)
            return ui_coverage_pixels(side, side, density, color, [&](float x, float y) {
                return any([x, y](const Line& line) {
                    const float along = line.right - x + y - line.top;
                    return std::abs(x + y - line.right - line.top) <=
                               Rml::Math::SquareRoot(2.f) * .5f &&
                           along >= 0.f && along <= 2.f * (line.right - line.left);
                });
            });
        // Skia's hairline, which a stroke of one pixel is: in each column a whole pixel, and a
        // quarter of the ones above and below.
        return ui_covered_pixels(side, side, color, [&](int x, int y) {
            return any([x, y, density](const Line& line) {
                if (x < std::lround(line.left * density) || x >= std::lround(line.right * density))
                    return 0.f;
                const auto off =
                    std::abs(x + y + 1 - std::lround((line.right + line.top) * density));
                return off == 0 ? 1.f : off == 1 ? .25f : 0.f;
            });
        });
    }

    static std::vector<Rml::byte> pixels(int side, float density) {
        auto dark = stroke(side, density, {0, 0, 0, 153}, {{{14, 7, 7}, {14, 11, 11}}});
        const auto light =
            stroke(side, density, {153, 153, 153, 153}, {{{14, 8, 8}, {14, 12, 12}}});
        for (std::size_t at = 0; at < dark.size(); ++at) {
            const int below = dark[at] * (255 - light[at / 4 * 4 + 3]);
            dark[at] = static_cast<Rml::byte>(light[at] + (below + 127) / 255);
        }
        return dark;
    }

public:
    explicit UiResizeGripDecorator(const UiControlSchemeProperties& properties)
        : properties(properties) {}
    void RenderElement(Rml::Element* element, Rml::DecoratorDataHandle handle) const override {
        if (!ui_resize_axes(*element->GetParentNode(), properties))
            return;
        auto& data = *reinterpret_cast<Data*>(handle);
        const float density = Rml::ElementUtilities::GetDensityIndependentPixelRatio(element);
        if (!data.quad || data.density != density) {
            const int side = static_cast<int>(std::ceil(ui_resize_grip_side * density));
            data.quad.build(element->GetContext()->GetRenderManager(), pixels(side, density), side,
                            side);
            data.density = density;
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
