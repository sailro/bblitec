#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_space_colors) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    auto& engine = pal::window_document_engine();
    check(ui_space_colors_program::main() == 0, "program");
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    const auto element = [&](const char* id) {
        return runtime.projected_elements.at(ui_get_element_by_id(engine, id).value).element;
    };
    const auto colour = [](Rml::Colourb value, int red, int green, int blue, int alpha) {
        if (value.red != red || value.green != green || value.blue != blue || value.alpha != alpha)
            std::fprintf(stderr, "colour %d %d %d %d, expected %d %d %d %d\n", value.red,
                         value.green, value.blue, value.alpha, red, green, blue, alpha);
        return value.red == red && value.green == green && value.blue == blue &&
               value.alpha == alpha;
    };
    const auto& sheet = element("sheet")->GetComputedValues();
    check(colour(sheet.background_color(), 21, 22, 38, 224), "sheet background alpha percentage");
    check(colour(sheet.color(), 255, 128, 0, 255), "sheet channel percentages");
    check(colour(element("inline")->GetComputedValues().background_color(), 10, 20, 30, 128),
          "inline write with a numeric alpha");
    const auto& comma = element("comma")->GetComputedValues();
    check(colour(comma.background_color(), 1, 2, 3, 128), "comma form, percentage alpha");
    check(colour(comma.color(), 255, 0, 128, 255), "comma form channels clamp");
}
