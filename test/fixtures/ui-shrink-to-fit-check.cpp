#include "ui-suite-fixture.hpp"

// A box as wide as its own text holds it on one line, whatever its width rounds to.
UI_FIXTURE(ui_shrink_to_fit) {
    using namespace ui_suite;
    using namespace bbl;
    const HiddenWindow window(640, 480);
    Engine engine;
    std::vector<std::pair<UiElementRef, std::string>> names;
    for (const char* text : {"David Catuhe", "Faskil", "Ada of the Mill", "Wood and stone, please",
                             "To Vi and Will", "one 1 two 2 three 3"})
        for (int size = 0; size < 40; ++size) {
            const auto box = ui_create_element(engine, "span");
            ui_set_attribute(engine, box, "style",
                             "position:absolute;white-space:normal;letter-spacing:" +
                                 std::to_string(size % 3) + "." + std::to_string(size % 7) +
                                 "px;font-size:" + std::to_string(11 + size * 0.37) + "px;");
            ui_set_text(engine, box, text);
            ui_append_to_root(engine, box);
            names.emplace_back(box, text);
        }
    pal::UiRmlRuntime runtime(engine, window, 640, 480);
    pal::update_ui_rml_runtime(runtime, 640, 480);
    static_cast<void>(pal::record_ui_rml_frame(runtime, 640, 480));
    std::size_t broken = 0;
    for (const auto& [box, expected] : names) {
        auto* text = dynamic_cast<Rml::ElementText*>(
            runtime.projected_elements.at(box.value).element->GetChild(0));
        assert(text && !text->GetLines().empty());
        if (text->GetLines().size() != 1 || text->GetLines().front().text != expected)
            ++broken;
    }
    if (broken)
        std::fprintf(stderr, "%zu of %zu boxes broke their line\n", broken, names.size());
    assert(broken == 0);
}
