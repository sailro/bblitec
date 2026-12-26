#include "pal_ui_rml.cpp"
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("UI style writes fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto panel = ui_create_element(engine, "div");
        // Semicolons inside strings and functions are not declaration boundaries.
        ui_set_attribute(engine, panel, "style",
                         "--Tag:'ab;cd';--tag:var(--other, 'a;b');width:1px;WIDTH:2px !important;");
        assert(ui_get_style_property(engine, panel, "--Tag") == "'ab;cd'");
        assert(ui_get_style_property(engine, panel, "--tag") == "var(--other, 'a;b')");
        assert(ui_get_style_property(engine, panel, "width") == "2px");
        const std::string authored =
            "display:block;width:100px;padding:1px 2px 3px 4px;overflow-wrap:anywhere;";
        ui_set_attribute(engine, panel, "style", authored);
        ui_set_style_property(engine, panel, "padding-left", "10px");
        ui_set_style_property(engine, panel, "padding", "20px");
        ui_set_style_property(engine, panel, "padding-right", "30px");
        const auto child = ui_create_element(engine, "div");
        ui_set_attribute(engine, child, "style", "overflow-wrap:normal;filter:brightness(0.5);");
        ui_append_child(engine, panel, child);
        ui_append_to_root(engine, panel);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* raw = runtime.projected_elements.at(panel.value).element;
        auto* child_raw = runtime.projected_elements.at(child.value).element;
        const auto update = [&]() { pal::update_ui_rml_runtime(runtime, 640, 480); };
        const auto padding = [&](float top, float right, float bottom, float left) {
            update();
            for (const auto& [id, expected] : {std::pair{Rml::PropertyId::PaddingTop, top},
                                               {Rml::PropertyId::PaddingRight, right},
                                               {Rml::PropertyId::PaddingBottom, bottom},
                                               {Rml::PropertyId::PaddingLeft, left}})
                assert(std::abs(raw->GetProperty(id)->Get<float>() - expected) < .01f);
        };
        padding(20, 30, 20, 20);
        ui_set_style_property(engine, panel, "padding-left", "15px");
        padding(20, 30, 20, 15);
        // Reassigning the same shorthand still replaces later longhands.
        ui_set_style_property(engine, panel, "padding", "20px");
        padding(20, 20, 20, 20);
        ui_set_style_property(engine, panel, "padding-left", "");
        padding(20, 20, 20, 0);
        assert(ui_get_style_property(engine, panel, "padding-left").empty());
        ui_set_style_property(engine, panel, "padding", "5px");
        padding(5, 5, 5, 5);
        ui_set_style_property(engine, panel, "padding", "");
        padding(0, 0, 0, 0);
        assert(raw->GetProperty(Rml::PropertyId::Width)->Get<float>() == 100.f);
        // Restoring identical cssText restores properties removed by live writes.
        ui_set_attribute(engine, panel, "style", authored);
        padding(1, 2, 3, 4);
        ui_set_style_property(engine, panel, "width", "250px");
        update();
        assert(raw->GetProperty(Rml::PropertyId::Width)->Get<float>() == 250.f);
        ui_set_attribute(engine, panel, "style", authored);
        update();
        assert(raw->GetProperty(Rml::PropertyId::Width)->Get<float>() == 100.f);
        ui_set_style_property(engine, panel, "width", "");
        update();
        assert(!raw->GetLocalStyleProperties().contains(Rml::PropertyId::Width));
        ui_set_style_property(engine, child, "overflow-wrap", "");
        ui_set_style_property(engine, child, "filter", "");
        update();
        assert(!child_raw->GetLocalStyleProperties().contains(Rml::PropertyId::OverflowWrap));
        assert(child_raw->GetProperty(Rml::PropertyId::OverflowWrap)->Get<int>() == 2);
        assert(!child_raw->GetLocalStyleProperties().contains(Rml::PropertyId::Filter));
        // Repeated writes retain bounded state instead of a growing event history.
        for (int i = 0; i < 50; ++i) {
            ui_set_style_property(engine, panel, "padding", "4px");
            ui_set_style_property(engine, panel, "padding-left", "2px");
        }
        padding(4, 4, 4, 2);
        assert(ui_element(engine, panel).style_property_order.size() == 3);

        // Non-<style> DOM mutations do not bump ui_style_revision; <style> mutations do.
        const auto rev_before = engine.ui_style_revision;
        const auto extra = ui_create_element(engine, "div");
        ui_append_child(engine, panel, extra);
        ui_set_text(engine, extra, "hello");
        assert(engine.ui_style_revision == rev_before);
        const auto sheet = ui_create_element(engine, "style");
        ui_add_style_rule(engine, sheet,
                          UiStyleRule{
                              .selector = UiStyleSelectorKind::ClassDescendantTag,
                              .primary = "chips",
                              .tag = "span",
                              .style = "display:flex;align-items:center;gap:4px;padding:4px;"
                                       "background:rgba(255,255,255,0.5);",
                          });
        ui_add_class_style(engine, sheet, "subgrid-tier",
                           "display:grid;grid-template-columns:repeat(2, calc(100px * 1));"
                           "gap:12px 10px;");
        ui_add_class_style(engine, sheet, "subgrid-chain",
                           "display:grid;grid-template-rows:subgrid;grid-row:span 2;"
                           "row-gap:12px;");
        ui_add_class_style(engine, sheet, "subgrid-card", "grid-row:2;align-self:stretch;");
        ui_add_class_style(engine, sheet, "baseline-grid",
                           "display:grid;grid-template-columns:80px 1fr;align-items:baseline;");
        ui_add_class_style(engine, sheet, "font-value", "font:800 11.5px / 1.2 var(--face);");
        ui_add_class_style(engine, sheet, "mix-dot",
                           "width:16px;height:16px;"
                           "background:radial-gradient(circle at 34% 28%, "
                           "color-mix(in oklch, #e07a5f, #fff 55%) 0 14%, #e07a5f 30% 66%, "
                           "color-mix(in oklch, #e07a5f, #000 42%) 100%);");
        ui_add_class_style(
            engine, sheet, "mix-bar",
            "width:80px;height:16px;"
            "background:linear-gradient(90deg, color-mix(in srgb, #e07a5f 16%, transparent), "
            "transparent);");
        ui_add_class_style(
            engine, sheet, "svg-edge",
            "fill:none;stroke:rgba(104,129,76,0.84);stroke-width:2;"
            "stroke-dasharray:4 2;filter:drop-shadow(0 1px rgba(255,255,255,0.72));");
        ui_append_to_root(engine, sheet);
        assert(engine.ui_style_revision > rev_before);

        // Flex <span> with a #text child: internal text wrapper must NOT match `.chips span`.
        const auto chips = ui_create_element(engine, "div");
        ui_set_attribute(engine, chips, "class", "chips");
        const auto chip = ui_create_element(engine, "span");
        const auto chip_txt = ui_create_text_node(engine, "Label");
        ui_append_child(engine, chip, chip_txt);
        ui_append_child(engine, chips, chip);
        ui_append_to_root(engine, chips);

        // CSS Grid Level 2 subgrid + calc() track sizing: row-2 cards share equal height.
        const auto tier = ui_create_element(engine, "div");
        ui_set_attribute(engine, tier, "class", "subgrid-tier");
        const auto chain_a = ui_create_element(engine, "div");
        ui_set_attribute(engine, chain_a, "class", "subgrid-chain");
        const auto card_a = ui_create_element(engine, "div");
        ui_set_attribute(engine, card_a, "class", "subgrid-card");
        ui_set_attribute(engine, card_a, "style", "min-height:40px;");
        ui_append_child(engine, chain_a, card_a);
        const auto chain_b = ui_create_element(engine, "div");
        ui_set_attribute(engine, chain_b, "class", "subgrid-chain");
        const auto req_b = ui_create_element(engine, "div");
        ui_set_attribute(engine, req_b, "style", "height:24px;");
        const auto card_b = ui_create_element(engine, "div");
        ui_set_attribute(engine, card_b, "class", "subgrid-card");
        ui_set_attribute(engine, card_b, "style", "min-height:90px;");
        ui_append_child(engine, chain_b, req_b);
        ui_append_child(engine, chain_b, card_b);
        ui_append_child(engine, tier, chain_a);
        ui_append_child(engine, tier, chain_b);
        ui_append_to_root(engine, tier);

        // CSS Grid baseline alignment + color-mix() gradients + retained SVG drop-shadow.
        const auto bgrid = ui_create_element(engine, "div");
        ui_set_attribute(engine, bgrid, "class", "baseline-grid");
        const auto b1 = ui_create_element(engine, "div");
        ui_set_style_property(engine, b1, "height", "12px");
        const auto b2 = ui_create_element(engine, "div");
        ui_set_style_property(engine, b2, "height", "20px");
        ui_append_child(engine, bgrid, b1);
        ui_append_child(engine, bgrid, b2);
        ui_append_to_root(engine, bgrid);

        const auto dot = ui_create_element(engine, "div");
        ui_set_attribute(engine, dot, "class", "mix-dot");
        ui_append_to_root(engine, dot);
        const auto bar = ui_create_element(engine, "div");
        ui_set_attribute(engine, bar, "class", "mix-bar");
        ui_append_to_root(engine, bar);

        const auto svg = ui_create_svg_element(engine, "svg");
        ui_set_attribute(engine, svg, "viewBox", "0 0 20 20");
        ui_set_attribute(engine, svg, "style", "width:20px;height:20px;");
        const auto edge = ui_create_svg_element(engine, "path");
        ui_set_attribute(engine, edge, "class", "svg-edge");
        ui_set_attribute(engine, edge, "d", "M 2 2 L 18 18");
        ui_append_child(engine, svg, edge);
        ui_append_to_root(engine, svg);

        update();

        const auto top = [&](UiElementHandle h) {
            return runtime.projected_elements.at(h.value).element->GetAbsoluteOffset().y;
        };
        // Empty grid items synthesize their baselines at their bottom edges.
        assert(top(b1) - top(b2) == 8.f);
        ui_set_attribute(engine, b1, "style",
                         "font-size:10.5px;font-weight:700;line-height:1.2;font-family:Consolas;");
        ui_set_attribute(engine, b2, "style",
                         "font-size:11.5px;font-weight:800;line-height:1.2;font-family:Consolas;");
        ui_set_text(engine, b1, "Key");
        ui_set_text(engine, b2, "Value");
        update();
#if defined(_WIN32)
        assert(top(b1) - top(b2) == 1.f);
        assert(runtime.projected_elements.at(bgrid.value).element->GetBox().GetSize().y ==
               13.796875f);
#endif
        // The shorthand resets inherited style, weight, kerning and leading. The
        // variable family must not defer just part of a stylesheet declaration.
        ui_set_attribute(engine, bgrid, "style",
                         "--face:Consolas;font-style:italic;font-weight:bold;font-kerning:none;"
                         "line-height:2;");
        ui_set_attribute(engine, b1, "style", "font:700 10.5px/1.2 Consolas;");
        ui_set_attribute(engine, b2, "style", "");
        ui_set_attribute(engine, b2, "class", "font-value");
        update();
        auto* key = runtime.projected_elements.at(b1.value).element;
        auto* value = runtime.projected_elements.at(b2.value).element;
        const auto& font = key->GetComputedValues();
        assert(font.font_style() == Rml::Style::FontStyle::Normal);
        assert(font.font_kerning() == Rml::Style::FontKerning::Auto);
        assert(font.font_weight() == Rml::Style::FontWeight::Bold);
        assert(font.font_size() == 10.5f && std::abs(key->GetLineHeight() - 12.6f) < .001f);
        assert(value->GetComputedValues().font_size() == 11.5f);
        assert(std::abs(value->GetLineHeight() - 13.8f) < .001f);
#if defined(_WIN32)
        assert(top(b1) - top(b2) == 1.f);
#endif
        ui_set_style_property(engine, b1, "font", "700 italic 12px / 150% 'Segoe UI', sans-serif");
        update();
        assert(font.font_style() == Rml::Style::FontStyle::Italic);
        assert(font.font_size() == 12 && key->GetLineHeight() == 18);
        ui_set_style_property(engine, b1, "font", "12px Consolas");
        update();
        assert(font.font_style() == Rml::Style::FontStyle::Normal);
        assert(font.font_weight() == Rml::Style::FontWeight::Normal);
        assert(font.line_height().inherit_type == Rml::Style::LineHeight::Normal);

        auto* chip_txt_raw = runtime.projected_elements.at(chip_txt.value).element;
        assert(chip_txt_raw != nullptr);
        assert(chip_txt_raw->GetComputedValues().display() != Rml::Style::Display::Flex);

        auto* card_a_raw = runtime.projected_elements.at(card_a.value).element;
        auto* card_b_raw = runtime.projected_elements.at(card_b.value).element;
        assert(card_a_raw != nullptr && card_b_raw != nullptr);
        assert(std::abs(card_a_raw->GetBox().GetSize(Rml::BoxArea::Border).y - 90.f) < 1.f);
        assert(std::abs(card_b_raw->GetBox().GetSize(Rml::BoxArea::Border).y - 90.f) < 1.f);
        assert(std::abs(card_a_raw->GetAbsoluteOffset(Rml::BoxArea::Border).y -
                        card_b_raw->GetAbsoluteOffset(Rml::BoxArea::Border).y) < 1.f);
        assert(std::abs(card_a_raw->GetBox().GetSize(Rml::BoxArea::Border).x - 100.f) < 1.f);

        // A sheet appended after a layout lays out again what its rules reach: the boxes
        // around the element it matches and the ones after them.
        const auto outer = ui_create_element(engine, "div");
        const auto leaf = ui_create_element(engine, "div");
        const auto after = ui_create_element(engine, "div");
        ui_set_attribute(engine, leaf, "class", "leaf");
        ui_append_child(engine, outer, leaf);
        ui_append_to_root(engine, outer);
        ui_append_to_root(engine, after);
        update();
        const float card_top = top(card_a);
        assert(top(after) == top(outer));
        const auto appended = ui_create_element(engine, "style");
        ui_add_class_style(engine, appended, "leaf", "height:31px;");
        ui_append_to_root(engine, appended);
        update();
        assert(runtime.projected_elements.at(outer.value).element->GetClientHeight() == 31.f);
        assert(top(after) - top(outer) == 31.f);
        assert(top(card_a) == card_top);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
}
