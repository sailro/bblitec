#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_call_receivers) {
    using namespace ui_suite;
    using namespace bbl;
    check(ui_call_receivers_program::main() == 0, "program");
    auto& engine = pal::window_document_engine();
    const auto element = [&](const char* id) { return ui_get_element_by_id(engine, id); };
    check(ui_get_style_property(engine, element("a"), "--n") == "3", "setProperty on a call");
    static_cast<void>(element("b"));
    check(ui_has_class(engine, element("c"), "x"), "classList.add on a call");
    check(ui_has_class(engine, element("d"), "y"), "classList.toggle on a call");
    check(ui_get_style_property(engine, element("e"), "color") == "red", "style field on a call");
    check(ui_get_attribute(engine, element("g"), "data-state") == "on", "dataset on a call");
    check(ui_has_class(engine, element("h"), "z"), "classList on a selected call");
    check(!ui_find_element_by_id(engine, "unused"), "the unselected arm does not run");
}
