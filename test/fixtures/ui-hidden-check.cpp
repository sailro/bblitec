#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_hidden) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    Engine engine;
    const auto panel = ui_create_element(engine, "div");
    ui_set_attribute(engine, panel, "style", "width:100px;height:40px;");
    ui_set_boolean_attribute(engine, panel, "hidden", true);
    const auto child = ui_create_element(engine, "div");
    ui_set_attribute(engine, child, "style", "height:10px;");
    ui_append_child(engine, panel, child);
    ui_append_to_root(engine, panel);
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    auto* raw = runtime.projected_elements.at(panel.value).element;
    const auto display = [&](Rml::Style::Display expected) {
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(runtime.projected_elements.at(panel.value).element == raw);
        assert(raw->GetComputedValues().display() == expected);
        // A hidden parent leaves what it holds without a box, whatever its last layout was.
        const bool shown = expected != Rml::Style::Display::None;
        assert(ui_get_client_rect(engine, child).height == (shown ? 10.0 : 0.0));
    };
    display(Rml::Style::Display::None);
    assert(ui_has_attribute(engine, panel, "hidden"));
    ui_set_boolean_attribute(engine, panel, "hidden", false);
    display(Rml::Style::Display::Block);
    assert(!ui_has_attribute(engine, panel, "hidden"));
    assert(raw->GetBox().GetSize().y == 40.f);
    // Any attribute value other than until-found still means hidden.
    ui_set_attribute(engine, panel, "hidden", "false");
    display(Rml::Style::Display::None);
    ui_set_style_property(engine, panel, "display", "flex");
    display(Rml::Style::Display::Flex);
    assert(ui_has_attribute(engine, panel, "hidden"));
    ui_set_boolean_attribute(engine, panel, "hidden", false);
    display(Rml::Style::Display::Flex);
    ui_set_boolean_attribute(engine, panel, "hidden", true);
    ui_set_style_property(engine, panel, "display", "");
    display(Rml::Style::Display::None);
    bool refused = false;
    try {
        ui_set_attribute(engine, panel, "hidden", "UnTiL-FoUnD");
    } catch (const std::runtime_error&) {
        refused = true;
    }
    assert(refused && ui_get_attribute(engine, panel, "hidden").empty());
}
