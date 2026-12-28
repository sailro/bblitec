#include "ui-suite-fixture.hpp"

// A canvas whose drawing stays keeps the faces of its texts: other texts of the page
// that ask for many faces, or add glyphs to the same one, leave it as it was.
UI_FIXTURE(ui_canvas_text) {
    using namespace ui_suite;
    using namespace bbl;
    using namespace bbl::pal;
    const HiddenWindow window(320, 240);
    Engine engine;
    const auto canvas = [&](const char* place) {
        const auto created = ui_create_element(engine, "canvas");
        ui_set_attribute(engine, created, "style", place);
        ui_canvas_set_width(engine, created, 160);
        ui_canvas_set_height(engine, created, 80);
        ui_append_to_root(engine, created);
        return created;
    };
    const auto kept = canvas("position:absolute;left:0;top:0;width:160px;height:80px;");
    const auto other = canvas("position:absolute;left:0;top:100px;width:160px;height:80px;");
    ui_canvas_set_font(engine, kept, "17px Arial");
    ui_canvas_fill_text(engine, kept, "Kept", 10, 40);
    UiRmlRuntime runtime(engine, window, 320, 240);
    const auto kept_vertices = [&] {
        update_ui_rml_runtime(runtime, 320, 240);
        const auto& frame = record_ui_rml_frame(runtime, 320, 240);
        std::size_t count = 0;
        for (const auto& vertex : frame.vertices)
            count += vertex.y < 90;
        return count;
    };
    const auto drawn = kept_vertices();
    check(drawn > 0, "The canvas draws its text.");
    for (int size = 9; size < 60; ++size) {
        ui_canvas_clear_rect(engine, other, 0, 0, 160, 80);
        ui_canvas_set_font(engine, other, std::to_string(size) + "px Arial");
        ui_canvas_fill_text(engine, other, "Other " + std::to_string(size), 0, 60);
        check(kept_vertices() == drawn, "The text that stays is drawn as before.");
    }
}
