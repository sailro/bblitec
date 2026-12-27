#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_element_writes) {
    using namespace ui_suite;
    using namespace bbl;
    if (ui_element_writes_program::main() != 0)
        throw std::runtime_error("The generated program failed");
    auto& engine = pal::window_document_engine();
    const auto value = [&](const char* id) {
        return ui_get_form_value(engine, ui_get_element_by_id(engine, id));
    };
    // Every iteration wrote its element.
    check(value("x") == "Unavailable" && value("y") == "Unavailable", "for-of writes");
    check(ui_get_attribute(engine, ui_get_element_by_id(engine, "y"), "title") == "pose",
          "reflected title");
    check(value("a") == "0" && value("b") == "1", "forEach writes");
    check(value("i0") == "slot 0" && value("i1") == "slot 1", "indexed writes");
    check(value("m0") == "mixed" && value("m1") == "mixed", "union element writes");
    // The conditional receiver evaluated its condition once and wrote its arm.
    check(value("c0").empty() && value("c1") == "chosen" && value("picks") == "1",
          "conditional receiver write");
}
