#include "ui-suite-fixture.hpp"
#include "cases.hpp"

// A canvas `font` against what Chromium keeps of it (test/ui-canvas-font.test.ts), and the
// text it draws.
UI_FIXTURE(ui_canvas_font) {
    using namespace ui_suite;
    using namespace bbl;
    using namespace bbl::pal;
    const HiddenWindow window(640, 320);
    Engine engine;
    const auto canvas = ui_create_element(engine, "canvas");
    ui_set_attribute(engine, canvas, "style",
                     "position:absolute;left:0;top:0;width:640px;height:320px;");
    ui_canvas_set_width(engine, canvas, 640);
    ui_canvas_set_height(engine, canvas, 320);
    ui_append_to_root(engine, canvas);
    std::string failures;
    for (const auto& [font, kept] : canvas_fonts) {
        ui_canvas_set_font(engine, canvas, "11px serif");
        std::string result;
        try {
            ui_canvas_set_font(engine, canvas, std::string(font));
            const auto& parsed = ui_canvas(engine, canvas).drawing.font;
            result = std::string(parsed.italic ? "italic " : "") +
                     (parsed.weight == 400 ? "" : std::to_string(parsed.weight) + " ") +
                     js::number_to_string(std::round(parsed.size * 1000) / 1000) + "px " +
                     parsed.families;
        } catch (const std::runtime_error&) {
            result = "refused";
        }
        if (result != kept)
            failures += std::string(font) + " is " + result + ", not " + std::string(kept) + "\n";
    }
    if (!failures.empty())
        throw std::runtime_error("\n" + failures);

    UiRmlRuntime runtime(engine, window, 640, 320);
    struct Ink {
        float width = 0, top = 0;
        std::size_t vertices = 0;
    };
    const auto drawn = [&](const char* font, const char* text, const char* baseline) {
        ui_canvas_clear_rect(engine, canvas, 0, 0, 640, 320);
        ui_canvas_set_font(engine, canvas, font);
        ui_canvas_set_text_baseline(engine, canvas, baseline);
        ui_canvas_fill_text(engine, canvas, text, 10, 150);
        update_ui_rml_runtime(runtime, 640, 320);
        const auto& frame = record_ui_rml_frame(runtime, 640, 320);
        Ink ink;
        float left = INFINITY, right = -INFINITY;
        ink.top = INFINITY;
        for (const auto& draw : frame.draws) {
            // The glyphs, not the page's background.
            if (draw.texture_id == 0)
                continue;
            for (std::uint32_t at = 0; at < draw.index_count; ++at) {
                const auto& vertex = frame.vertices.at(frame.indices.at(draw.first_index + at));
                left = std::min(left, vertex.x);
                right = std::max(right, vertex.x);
                ink.top = std::min(ink.top, vertex.y);
            }
            ink.vertices += draw.index_count;
        }
        ink.width = right - left;
        return ink;
    };
    const auto close = [](float actual, float expected) {
        return std::abs(actual - expected) <= expected * .1f;
    };
    // The size after a weight or a style is the text's.
    const auto regular = drawn("40px Arial", "Hello", "alphabetic");
    check(regular.width > 60 && regular.width < 110, "The text has its size.");
    check(close(drawn("400 80px Arial", "Hello", "alphabetic").width, regular.width * 2),
          "The size follows a weight.");
    check(close(drawn("italic 40px Arial", "Hello", "alphabetic").width, regular.width),
          "The size follows a style.");
    // The families are the font's: Arial's narrow i, and a monospace one as wide as its m.
    check(drawn("40px Arial", "iiiiiiii", "alphabetic").width * 2 <
              drawn("40px Arial", "mmmmmmmm", "alphabetic").width,
          "A proportional family.");
    check(close(drawn("40px 'Courier New', monospace", "iiiiiiii", "alphabetic").width,
                drawn("40px 'Courier New', monospace", "mmmmmmmm", "alphabetic").width),
          "A monospace family.");
    check(drawn("900 40px Arial", "Hello", "alphabetic").width > regular.width * 1.02f,
          "A weight's own face.");
    // Each baseline keeps the text lower than the next.
    const char* previous = nullptr;
    float top = 0;
    for (const char* baseline : {"top", "hanging", "middle", "alphabetic", "bottom"}) {
        const float next = drawn("40px Arial", "Hello", baseline).top;
        check(!previous || next < top - 1, "The baselines are in order.");
        previous = baseline;
        top = next;
    }
    // No text and no size draw nothing.
    check(drawn("40px Arial", "", "top").vertices == 0, "Empty text draws nothing.");
    check(drawn("0px Arial", "Hello", "top").vertices == 0, "Text without a size draws nothing.");
    bool refused = false;
    try {
        drawn("20000px Arial", "Hello", "top");
    } catch (const std::runtime_error&) {
        refused = true;
    }
    check(refused, "A size without a face refuses.");
}
