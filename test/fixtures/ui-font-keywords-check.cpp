#include "ui-suite-fixture.hpp"

/** A generic family is a keyword of a font list alone: elsewhere its letters are other text. */
UI_FIXTURE(ui_font_keywords) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    Engine engine;
    const auto sheet = ui_create_element(engine, "style");
    ui_append_to_root(engine, sheet);
    ui_add_class_style(engine, sheet, "monospace", "width:31px;");
    ui_add_class_style(engine, sheet, "not-sans-serif-at-all", "height:17px;");
    ui_add_class_style(engine, sheet, "quoted", "font-family:'monospace';");
    ui_add_class_style(engine, sheet, "code", "font:12px/1 ui-monospace, monospace;");
    ui_add_class_style(engine, sheet, "variable",
                       "--family:monospace;--monospace:9px;font-family:var(--family);"
                       "margin-left:var(--monospace);");
    ui_add_class_style(engine, sheet, "shorthand", "--family:monospace;font:12px var(--family);");
    const auto add = [&](const char* classes) {
        const auto element = ui_create_element(engine, "div");
        ui_set_attribute(engine, element, "class", classes);
        ui_set_text(engine, element, "text");
        ui_append_to_root(engine, element);
        return element;
    };
    const auto named = add("monospace not-sans-serif-at-all");
    const auto quoted = add("quoted");
    const auto code = add("code");
    const auto variable = add("variable");
    const auto shorthand = add("shorthand");
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    const auto element = [&](UiElementHandle handle) -> Rml::Element& {
        return *runtime.projected_elements.at(handle.value).element;
    };
    const auto family = [&](UiElementHandle handle) {
        return element(handle).GetComputedValues().font_family();
    };
    const auto size = element(named).GetBox().GetSize(Rml::BoxArea::Border);
    check(size.x == 31.f && size.y == 17.f, "a class named like a generic family matches");
    check(js::string_lower(family(quoted)) == "monospace", "a quoted name is that font's");
    // The mapped generic, which the runtime resolved at its start.
    check(family(code).find("ui-monospace") == std::string::npos, "a font shorthand's generics");
    check(js::string_lower(family(variable)) != "monospace", "a generic through a variable");
    check(std::abs(element(variable).GetBox().GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Left) -
                   9.f) < .1f,
          "a custom property named like a generic family");
    check(family(shorthand) == family(variable), "a generic through a shorthand's variable");
}
