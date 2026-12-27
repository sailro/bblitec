#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_background_keywords) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    auto& engine = pal::window_document_engine();
    assert(ui_background_keywords_program::main() == 0);
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    const auto raw = [&](const char* id) {
        return runtime.projected_elements.at(ui_get_element_by_id(engine, id).value).element;
    };
    const auto clip = [&](const char* id) {
        return raw(id)->GetProperty(Rml::PropertyId::BackgroundClip)->Get<int>();
    };
    assert(clip("parent") != 0);
    for (const auto* id : {"inherit", "written"}) {
        assert(raw(id)->GetComputedValues().background_color() == Rml::Colourb(0x12, 0x34, 0x56));
        assert(clip(id) == clip("parent"));
    }
    for (const auto* id : {"initial", "unset", "revert"}) {
        assert(raw(id)->GetComputedValues().background_color().alpha == 0);
        assert(clip(id) == 0);
    }
    ui_set_style_property(engine, ui_get_element_by_id(engine, "parent"), "background-color",
                          "#abcdef");
    pal::update_ui_rml_runtime(runtime, 640, 480);
    for (const auto* id : {"inherit", "written"})
        assert(raw(id)->GetComputedValues().background_color() == Rml::Colourb(0xab, 0xcd, 0xef));
}
