#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_stylesheet_arguments) {
    using namespace ui_suite;
    using namespace bbl;
    run_program(ui_stylesheet_arguments_program::main, [&] {
        const HiddenWindow window(320, 240);
        auto& engine = pal::window_document_engine();
        pal::UiRmlRuntime runtime(engine, window, 320, 240);
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto element = [&](const char* id) {
            return runtime.projected_elements.at(ui_get_element_by_id(engine, id).value).element;
        };
        const auto painted = [&](const char* id, float width, Rml::Colourb background) {
            auto* box = element(id);
            const float actual = box->GetBox().GetSize().x;
            const auto colour = box->GetComputedValues().background_color();
            if (actual != width || colour != background)
                std::fprintf(stderr, "%s: width %g, background %d,%d,%d,%d\n", id, actual,
                             colour.red, colour.green, colour.blue, colour.alpha);
            return actual == width && colour == background;
        };
        check(painted("alert", 40, {255, 0, 0, 255}), "first module sheet");
        check(painted("calm", 30, {0, 0, 255, 255}), "second module sheet");
        check(painted("badge", 20, {255, 255, 0, 255}), "joined declarations");
        ui_click(engine, ui_get_element_by_id(engine, "refresh"));
        pal::update_ui_rml_runtime(runtime, 320, 240);
        check(painted("alert", 60, {0, 128, 0, 255}), "a refresh replaces its sheet");
        check(painted("calm", 30, {0, 0, 255, 255}), "a refresh keeps other sheets");
    });
}
