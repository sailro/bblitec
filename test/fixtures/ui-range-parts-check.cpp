#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_range_parts) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    Engine engine;
    const auto sheet = ui_create_element(engine, "style");
    ui_append_to_root(engine, sheet);
    const auto rule = [&](std::string owner, UiRangePart part, std::string style,
                          bool hover = false) {
        ui_add_style_rule(engine, sheet,
                          {.primary = std::move(owner),
                           .style = std::move(style),
                           .hover = hover,
                           .range = part});
    };
    rule(
        "level", UiRangePart::Thumb,
        "appearance:none;width:18px;height:18px;margin-top:-4px;background-color:red;border-radius:4px;");
    rule("level", UiRangePart::Thumb, "background-color:green;", true);
    rule("track", UiRangePart::Track, "height:10px;background-color:#888888;border-radius:5px;");
    const auto add = [&](const char* classes, int top) {
        auto control = ui_create_element(engine, "input");
        ui_set_attribute(engine, control, "type", "range");
        ui_set_attribute(engine, control, "class", classes);
        ui_set_attribute(engine, control, "value", "50");
        ui_set_attribute(
            engine, control, "style",
            "position:absolute;left:20px;top:" + std::to_string(top) +
                "px;width:120px;height:10px;margin:0;appearance:none;background-color:#888888;");
        ui_append_to_root(engine, control);
        return control;
    };
    const auto first = add("level", 20), second = add("level track", 60), plain = add("plain", 100);
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
    update();
    const auto raw = [&](UiElementHandle handle) {
        return runtime.projected_elements.at(handle.value).element;
    };
    const auto part = [&](UiElementHandle handle, const char* tag) {
        auto* parent = raw(handle);
        for (int index = 0; index < parent->GetNumChildren(true); ++index)
            if (parent->GetChild(index)->GetTagName() == tag)
                return parent->GetChild(index);
        throw std::runtime_error("Missing control part");
    };
    auto* thumb = part(first, "sliderbar");
    expect_near(thumb->GetBox().GetSize(Rml::BoxArea::Border).x, 18,
                "author thumb width overrides user-agent defaults");
    expect_near(thumb->GetAbsoluteOffset().x, 71, "midpoint uses the authored thumb width");
    expect_near(thumb->GetAbsoluteOffset().y, 14, "auto track takes the thumb margin-box height");
    expect_near(part(second, "sliderbar")->GetAbsoluteOffset().y, 56,
                "explicit track preserves its own centered height");
    expect_near(part(plain, "sliderbar")->GetBox().GetSize().x, 16,
                "unmatched thumb retains default width");
    check(thumb->GetProperty(Rml::PropertyId::BackgroundColor)->Get<Rml::Colourb>().red == 255,
          "authored thumb paints");
    const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
    std::size_t painted_themes = 0;
    for (const auto& texture : frame.textures)
        if (texture.width == 120 && texture.height == 10 && texture.rgba) {
            bool painted = false;
            for (std::size_t index = 3; index < texture.rgba->size(); index += 4)
                painted = painted || texture.rgba->at(index) != 0;
            painted_themes += painted;
        }
    check(painted_themes == 1, "only the unmatched native thumb emits theme pixels");
    runtime.context->ProcessMouseMove(78, 22, 0);
    update();
    check(thumb->GetProperty(Rml::PropertyId::BackgroundColor)->Get<Rml::Colourb>().green == 128,
          "thumb hover participates in live cascade");
    check(raw(first)->Focus(), "custom range can focus");
    auto* control = rmlui_dynamic_cast<Rml::ElementFormControl*>(raw(first));
    check(control != nullptr, "range control");
    runtime.context->ProcessKeyDown(Rml::Input::KI_RIGHT, 0);
    runtime.context->ProcessKeyUp(Rml::Input::KI_RIGHT, 0);
    update();
    check(std::stof(control->GetValue()) == 51, "custom range keyboard increments");
    ui_set_attribute(engine, first, "value", "100");
    update();
    expect_near(thumb->GetAbsoluteOffset().x, 122, "maximum value uses the current thumb bounds");
    rule("level", UiRangePart::Thumb, "width:24px;height:20px;margin-top:0;");
    update();
    expect_near(thumb->GetBox().GetSize().x, 24, "stylesheet change reformats the thumb");
    expect_near(thumb->GetAbsoluteOffset().x, 116, "resized maximum endpoint");
    ui_set_attribute(engine, first, "disabled", "");
    update();
    runtime.context->ProcessKeyDown(Rml::Input::KI_LEFT, 0);
    runtime.context->ProcessKeyUp(Rml::Input::KI_LEFT, 0);
    update();
    check(std::stof(control->GetValue()) == 100, "disabled custom range preserves value");
    ui_remove(engine, sheet);
    update();
    expect_near(thumb->GetBox().GetSize().x, 16, "sheet removal restores default thumb dimensions");
    check(thumb->GetProperty<int>("appearance") == 0,
          "sheet removal restores native thumb appearance");
}
