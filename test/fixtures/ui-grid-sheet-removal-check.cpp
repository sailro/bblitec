#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_grid_sheet_removal) {
    using namespace ui_suite;
    using namespace bbl;
    run_program(ui_grid_sheet_removal_program::main, [&] {
        const HiddenWindow window(320, 240);
        auto& engine = pal::window_document_engine();
        pal::UiRmlRuntime runtime(engine, window, 320, 240);
        const auto root = ui_get_element_by_id(engine, "tiles");
        const auto first = ui_get_element_by_id(engine, "first");
        const auto second = ui_get_element_by_id(engine, "second");
        auto* first_raw = runtime.projected_elements.at(first.value).element;
        auto* second_raw = runtime.projected_elements.at(second.value).element;
        assert(first_raw->GetClientWidth() == 24.f);
        assert(second_raw->GetAbsoluteOffset().x - first_raw->GetAbsoluteOffset().x == 27.f);
        auto* root_raw = runtime.projected_elements.at(root.value).element;
        assert(root_raw->GetDisplay() == Rml::Style::Display::Grid);
        assert(first_raw->GetParentNode() == root_raw && second_raw->GetParentNode() == root_raw);
        ui_click(engine, first);
        pal::update_ui_rml_runtime(runtime, 320, 240);
        assert(runtime.projected_elements.at(first.value).element == first_raw);
        assert(runtime.projected_elements.at(second.value).element == second_raw);
        assert(root_raw->GetDisplay() == Rml::Style::Display::Block);
        assert(first_raw->GetParentNode() == root_raw && second_raw->GetParentNode() == root_raw);
    });
}
