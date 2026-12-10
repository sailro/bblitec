#include "pal_ui_rml.cpp"

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool pass, const char* message) {
        if (!pass)
            throw std::runtime_error(message);
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    auto* window = SDL_CreateWindow("UI presentation fixture", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        Engine engine;
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, panel, "style",
            "width:100px;height:30px;border-top:2px solid #ff0000;border-right:3px solid #0000ff;border-bottom:4px solid #00ff00;border-left:5px solid #112233;font-style:italic;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transform-origin:left bottom;");
        ui_set_text(engine, panel, "A long caption for an intentionally narrow text container");
        ui_append_to_root(engine, panel);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
        update();
        auto* raw = runtime.projected_elements.at(panel.value).element;
        const auto italic_face = raw->GetFontFaceHandle();
        check(italic_face != 0, "italic text has a loaded font face");
        const auto& box = raw->GetBox();
        check(box.GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Top) == 2.f &&
                  box.GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Right) == 3.f &&
                  box.GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Bottom) == 4.f &&
                  box.GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Left) == 5.f,
              "independent border edges");
        check(raw->GetComputedValues().font_style() == Rml::Style::FontStyle::Italic &&
                  raw->GetComputedValues().text_transform() ==
                      Rml::Style::TextTransform::Uppercase &&
                  raw->GetComputedValues().text_overflow() == Rml::Style::TextOverflow::Ellipsis,
              "text presentation");
        const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
        check(std::any_of(frame.vertices.begin(), frame.vertices.end(),
                          [](const auto& v) {
                              return v.red == 255 && v.green == 0 && v.blue == 0 && v.alpha == 255;
                          }),
              "border painting");
        ui_set_style_property(engine, panel, "border-width", "1px 6px 3px 8px");
        ui_set_style_property(engine, panel, "border-top-color", "#abcdef");
        ui_set_style_property(engine, panel, "font-style", "normal");
        ui_set_style_property(engine, panel, "text-transform", "lowercase");
        ui_set_style_property(engine, panel, "text-overflow", "clip");
        update();
        check(raw->GetBox().GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Right) == 6.f &&
                  raw->GetBox().GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Left) == 8.f,
              "border width replacement");
        check(raw->GetComputedValues().font_style() == Rml::Style::FontStyle::Normal &&
                  raw->GetComputedValues().text_transform() ==
                      Rml::Style::TextTransform::Lowercase &&
                  raw->GetComputedValues().text_overflow() == Rml::Style::TextOverflow::Clip,
              "live text style replacement");
        check(raw->GetFontFaceHandle() != 0 && raw->GetFontFaceHandle() != italic_face,
              "normal and italic faces retain distinct font selection");
        ui_set_style_property(engine, panel, "border-width", "");
        update();
        // The side keeps its solid style, so its width returns to the initial medium.
        check(raw->GetBox().GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Right) == 3.f,
              "border shorthand removal clears its width longhands");

        // A replaced style attribute is the whole inline block: what it no longer declares goes.
        ui_set_attribute(engine, panel, "style", "width:100px;height:30px;--edge:1;");
        update();
        check(raw->GetBox().GetEdge(Rml::BoxArea::Border, Rml::BoxEdge::Top) == 0.f &&
                  raw->GetComputedValues().font_style() == Rml::Style::FontStyle::Normal &&
                  !raw->GetLocalProperty("border-top-style") && raw->GetLocalProperty("--edge"),
              "a replaced style attribute drops its old declarations");
        ui_set_attribute(engine, panel, "style", "height:30px;");
        update();
        check(!raw->GetLocalProperty("width") && !raw->GetLocalProperty("--edge"),
              "a replaced style attribute drops its old custom properties");
        ui_remove_attribute(engine, panel, "style");
        update();
        check(!raw->GetLocalProperty("height"), "a removed style attribute drops its declarations");

        // Non-ASCII UTF-8 text-transform (Cyrillic + Latin-1) transforms case without corrupting bytes.
        const auto unicode_panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, unicode_panel, "style", "width:400px;text-transform:uppercase;");
        // "Привет ёж é" in UTF-8
        ui_set_text(engine, unicode_panel,
                    "\xD0\x9F\xD1\x80\xD0\xB8\xD0\xB2\xD0\xB5\xD1\x82 \xD1\x91\xD0\xB6 \xC3\xA9");
        ui_append_to_root(engine, unicode_panel);
        update();
        auto* unicode_raw = runtime.projected_elements.at(unicode_panel.value).element;
        auto* unicode_text = rmlui_dynamic_cast<Rml::ElementText*>(unicode_raw->GetFirstChild());
        check(unicode_text != nullptr, "unicode text child exists");
        Rml::String generated;
        int line_length = 0;
        float line_width = 0.0f;
        unicode_text->GenerateLine(generated, line_length, line_width, 0, 400.0f, 0.0f, false,
                                   false);
        // Expected: "ПРИВЕТ ЁЖ É"
        check(generated ==
                  "\xD0\x9F\xD0\xA0\xD0\x98\xD0\x92\xD0\x95\xD0\xA2 \xD0\x81\xD0\x96 \xC3\x89",
              "UTF-8 Cyrillic and Latin-1 text-transform: uppercase");
        ui_set_style_property(engine, unicode_panel, "text-transform", "lowercase");
        update();
        generated.clear();
        unicode_text->GenerateLine(generated, line_length, line_width, 0, 400.0f, 0.0f, false,
                                   false);
        // Expected: "привет ёж é"
        check(generated ==
                  "\xD0\xBF\xD1\x80\xD0\xB8\xD0\xB2\xD0\xB5\xD1\x82 \xD1\x91\xD0\xB6 \xC3\xA9",
              "UTF-8 Cyrillic and Latin-1 text-transform: lowercase");
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "UI presentation failure: %s\n", error.what());
    return 1;
}
