#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_vertical_align) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    auto& engine = pal::window_document_engine();
    check(ui_vertical_align_program::main() == 0, "program");
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    const auto top = [&](const char* id) {
        return runtime.projected_elements.at(ui_get_element_by_id(engine, id).value)
            .element->GetAbsoluteOffset(Rml::BoxArea::Border)
            .y;
    };
    const auto close_to = [](float a, float b) { return std::abs(a - b) < 0.01f; };
    const float base = top("base");
    // A length lowers (negative) or raises (positive) the box's baseline by it.
    check(close_to(top("down") - base, 4), "-4px lowers the box by 4px");
    check(close_to(base - top("up"), 4), "4px raises the box by 4px");
    // A percentage is of the box's line height, an em of its font size.
    check(close_to(base - top("half"), 10), "50% of a 20px line height raises the box by 10px");
    check(close_to(top("em"), top("down")), "-0.25em of 16px lowers the box by 4px");
}
