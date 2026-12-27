#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_selector) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    static int measured_rectangles = 0;
    auto& engine = pal::window_document_engine();
    engine.ui_measure_element = [](Engine& owner, UiElementHandle element) {
        ++measured_rectangles;
        const double width = ui_get_attribute(owner, element, "data-mode") == "a,b" ? 90.0 : 120.0;
        return UiClientRect{-12.5, 7.25, width - 8, 32, width, 40};
    };
    assert(ui_selector_program::main() == 0);
    assert(measured_rectangles == 2);
    engine.ui_measure_element = nullptr;
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    const auto entry = ui_get_element_by_id(engine, "entry"),
               panel = ui_get_element_by_id(engine, "panel");
    const auto lead = ui_get_element_by_id(engine, "lead"),
               label = ui_get_element_by_id(engine, "label");
    const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
    const auto matches = [&](UiElementHandle handle, std::string_view selector) {
        bool found = false;
        runtime.for_each_matching_style_rule(handle, [&](const UiStyleRule& rule, std::size_t) {
            found = found || pal::ui_style_rule_selector(rule) == selector;
        });
        auto* raw = runtime.projected_elements.at(handle.value).element;
        assert(found == raw->Matches(std::string(selector)));
        return found;
    };
    const auto background = [&](std::uint8_t r, std::uint8_t g, std::uint8_t b) {
        const auto actual = runtime.projected_elements.at(entry.value)
                                .element->GetProperty(Rml::PropertyId::BackgroundColor)
                                ->Get<Rml::Colourb>();
        assert(actual.red == r && actual.green == g && actual.blue == b);
    };
    update();
    ui_set_attribute(engine, entry, "title", "a,b)'");
    update();
    pal::UiStyleSelectors quoted;
    quoted.set({".entry:is([title=\"a,b)'\"], .absent)"});
    assert(!quoted.matches(nullptr, 0));
    assert(quoted.matches(runtime.projected_elements.at(entry.value).element, 0));
    assert(matches(entry, "button"));
    assert(matches(entry, ".panel.selected.extra > .entry[disabled]"));
    assert(matches(entry, ".lead + .entry"));
    assert(matches(entry, ".lead ~ .entry"));
    assert(matches(entry, ".entry[data-mode=\"a,b\"]"));
    assert(matches(label, ".panel .entry span"));
    assert(matches(lead, ".panel > button:nth-child(1)"));
    assert(matches(entry, ".panel > button:nth-last-child(1)"));
    assert(matches(lead, ".panel > button:nth-child(2n+1)"));
    assert(matches(lead, ".panel > button:nth-last-of-type(2)"));
    assert(matches(entry, ".entry:not(.muted, #blocked)"));
    assert(!matches(entry, ".entry:not(:disabled)"));
    assert(matches(label, ".entry > span:only-child"));
    assert(!matches(entry, ".entry:empty"));
    assert(matches(entry, ":is(.missing, .panel) > .entry"));
    assert(matches(lead, ".panel:has(> .entry[disabled]) .lead"));
    assert(matches(lead, ".lead:has(+ .entry)"));
    assert(matches(panel, ".panel:has(> .entry > span)"));
    assert(matches(panel, ".panel:not(:has(> .entry:not([disabled])))"));
    assert(runtime.projected_elements.at(entry.value)
               .element->GetProperty(Rml::PropertyId::MinHeight)
               ->Get<float>() == 41);
    const auto lead_background = [&] {
        return runtime.projected_elements.at(lead.value)
            .element->GetProperty(Rml::PropertyId::BackgroundColor)
            ->Get<Rml::Colourb>();
    };
    assert(lead_background().red == 0x12 && lead_background().green == 0x34 &&
           lead_background().blue == 0x56);
    background(0x44, 0x55, 0x66);
    // Reordering invalidates both sibling relationships in the same update.
    ui_append_child(engine, panel, lead);
    update();
    assert(!matches(entry, ".lead + .entry"));
    assert(!matches(entry, ".lead ~ .entry"));
    assert(!matches(lead, ".lead:has(+ .entry)"));
    assert(matches(entry, ".panel > button:nth-child(1)"));
    assert(matches(entry, ".panel > button:nth-child(2n+1)"));
    assert(!matches(lead, ".panel > button:nth-child(2n+1)"));
    ui_remove_attribute(engine, entry, "disabled");
    update();
    assert(matches(entry, ".entry:not(:disabled)"));
    assert(!matches(lead, ".panel:has(> .entry[disabled]) .lead"));
    assert(!matches(panel, ".panel:not(:has(> .entry:not([disabled])))"));
    assert(lead_background().red == 0x11 && lead_background().green == 0x22 &&
           lead_background().blue == 0x33);
    background(0x11, 0x22, 0x33);
    runtime.context->ProcessMouseMove(30, 30, 0);
    update();
    assert(matches(entry, ".panel:hover .entry"));
    assert(matches(entry, ".panel :hover"));
    assert(!matches(panel, ".panel :hover"));
    background(0x77, 0x88, 0x99);
    runtime.context->ProcessMouseMove(400, 300, 0);
    ui_focus(engine, entry, true);
    update();
    assert(matches(label, ".entry:focus-visible span"));
    assert(matches(lead, ".panel:focus-within .lead"));
    const auto lead_color = runtime.projected_elements.at(lead.value)
                                .element->GetProperty(Rml::PropertyId::Color)
                                ->Get<Rml::Colourb>();
    assert(lead_color.red == 0xab && lead_color.green == 0xcd && lead_color.blue == 0xef);
    const auto color = runtime.projected_elements.at(label.value)
                           .element->GetProperty(Rml::PropertyId::Color)
                           ->Get<Rml::Colourb>();
    assert(color.red == 0xaa && color.green == 0xbb && color.blue == 0xcc);
    background(0x11, 0x22, 0x33);
    const auto outside = ui_create_element(engine, "button");
    ui_append_child(engine, ui_document_root(engine, UiDocumentPart::Body), outside);
    ui_focus(engine, outside, true);
    update();
    assert(!matches(lead, ".panel:focus-within .lead"));
    ui_remove(engine, label);
    update();
    assert(matches(entry, ".entry:empty"));
    assert(!matches(panel, ".panel:has(> .entry > span)"));
}
