#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_image_source) {
    using namespace bbl;
    if (ui_image_source_program::main() != 0)
        throw std::runtime_error("The generated program failed");
    auto& engine = pal::window_document_engine();
    const auto source = [&](const char* id) {
        return ui_get_attribute(engine, ui_get_element_by_id(engine, id), "src");
    };
    // The same orientation test selects opposite host data attributes.
    const auto first = source("art"), second = source("other");
    if (!((first == "tile.png" && second == "tall.png") ||
          (first == "tall.png" && second == "tile.png")))
        throw std::runtime_error("image sources were not selected at run time: " + first + ", " +
                                 second);
}
