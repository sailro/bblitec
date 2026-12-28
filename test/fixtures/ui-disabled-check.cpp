#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_disabled) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    Engine engine;
    const auto button = ui_create_element(engine, "button");
    ui_set_attribute(engine, button, "style",
                     "position:absolute;left:20px;top:20px;width:100px;height:40px;");
    int calls = 0;
    on_dom_pointer(engine, DomEventTarget::node(button), "click", 1,
                   [&](const PlatformMouseEvent&) { ++calls; });
    ui_set_boolean_attribute(engine, button, "disabled", true);
    ui_append_to_root(engine, button);
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    auto* raw = runtime.projected_elements.at(button.value).element;
    auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(raw);
    assert(control && control->IsDisabled());
    assert(control->IsPseudoClassSet("disabled"));
    ui_focus(engine, button);
    assert(ui_active_element(engine).value == invalid_handle);
    ui_click(engine, button);
    assert(calls == 0);
    const auto click = [&] {
        runtime.context->ProcessMouseMove(40, 40, 0);
        runtime.context->ProcessMouseButtonDown(0, 0);
        runtime.context->ProcessMouseButtonUp(0, 0);
    };
    click();
    assert(calls == 0);
    ui_set_boolean_attribute(engine, button, "disabled", false);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    assert(!control->IsDisabled() && runtime.projected_elements.at(button.value).element == raw);
    assert(!control->IsPseudoClassSet("disabled"));
    ui_focus(engine, button);
    assert(ui_active_element(engine).value == button.value);
    click();
    assert(calls == 1);
    ui_click(engine, button);
    assert(calls == 2);
    ui_set_attribute(engine, button, "disabled", "false");
    assert(ui_active_element(engine).value == invalid_handle);
    ui_click(engine, button);
    assert(calls == 2);
    for (const char* tag : {"input", "textarea"}) {
        const auto field = ui_create_element(engine, tag);
        ui_append_to_root(engine, field);
        ui_set_boolean_attribute(engine, field, "disabled", true);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        auto* field_control = rmlui_dynamic_cast<Rml::ElementFormControl*>(
            runtime.projected_elements.at(field.value).element);
        assert(field_control && field_control->IsDisabled());
        ui_set_boolean_attribute(engine, field, "disabled", false);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(!field_control->IsDisabled());
    }
}
