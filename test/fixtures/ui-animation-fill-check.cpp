#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_animation_fill) {
    using namespace ui_suite;
    using namespace bbl;
    ui_suite::time = 1000;
    const HiddenWindow window(640, 480);
    auto& engine = pal::window_document_engine();
    check(ui_animation_fill_program::main() == 0, "program");
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    const auto at = [&](double milliseconds) {
        ui_suite::time = milliseconds;
        pal::update_ui_rml_runtime(runtime, 640, 480);
    };
    const auto advance = [&](double milliseconds) {
        while (ui_suite::time < milliseconds)
            at(std::min(ui_suite::time + 10, milliseconds));
    };
    const auto opacity = [&](const char* id, float expected) {
        const float value = runtime.projected_elements.at(ui_get_element_by_id(engine, id).value)
                                .element->GetComputedValues()
                                .group_opacity();
        if (std::abs(value - expected) > 0.02f)
            std::fprintf(stderr, "%s opacity %g, expected %g at %g ms\n", id, value, expected,
                         ui_suite::time);
        return std::abs(value - expected) <= 0.02f;
    };
    at(1000);
    for (const char* id : {"both", "forwards", "plain", "reverse", "alternate", "leading"})
        ui_toggle_class(engine, ui_get_element_by_id(engine, id), "go", true);
    at(1000);
    advance(1020);
    check(opacity("reverse", 0.8f), "reverse plays the first iteration backwards");
    check(opacity("alternate", 0.8f), "alternate-reverse starts backwards");
    advance(1050);
    check(opacity("both", 0), "backwards fill holds the first frame during the delay");
    check(opacity("forwards", 0.5f) && opacity("leading", 0.5f), "a fill keyword before the name");
    advance(1120);
    check(opacity("alternate", 0.2f), "alternate-reverse plays the second iteration forwards");
    advance(1150);
    check(opacity("both", 0.5f), "the delayed animation runs");
    check(opacity("forwards", 1), "forwards fill holds the last frame");
    check(opacity("plain", 0.5f) && opacity("leading", 0.5f), "no forwards fill");
    check(opacity("reverse", 0), "forwards fill after a reversed iteration");
    advance(1300);
    check(opacity("both", 1) && opacity("alternate", 1), "both and forwards fills hold");
    ui_toggle_class(engine, ui_get_element_by_id(engine, "forwards"), "go", false);
    at(1300);
    check(opacity("forwards", 0.5f), "removing the animation ends its fill");
}
