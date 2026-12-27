#include "ui-suite-fixture.hpp"

UI_FIXTURE(ui_optional_calls) {
    assert(ui_optional_calls_program::main() == 0);
    const auto& engine = bbl::pal::window_document_engine();
    const auto& roots = engine.ui_document_roots;
    assert(roots.active() && engine.ui_root_children.size() == 1 &&
           engine.ui_root_children.front() == roots.html);
    // The page's line breaks around the removed host stay in the body as one text node.
    const auto& body = engine.ui_elements.at(roots.body.value).children;
    assert(body.size() == 1);
    const auto page_text = body.front().value;
    assert(engine.ui_elements.at(page_text).tag == "#text" &&
           engine.ui_elements.at(page_text).text == "\n\n");
    std::vector<const bbl::UiElementRecord*> authored;
    for (std::size_t index = 0; index < engine.ui_elements.size(); ++index) {
        const auto id = engine.ui_elements[index].attributes.find("id");
        if (id != engine.ui_elements[index].attributes.end() && id->second == "host") {
            assert(!engine.ui_elements[index].attached_to_root);
            continue;
        }
        if (index != roots.html.value && index != roots.head.value && index != roots.body.value &&
            index != page_text)
            authored.push_back(&engine.ui_elements.at(index));
    }
    assert(authored.size() == 7);
    assert(authored[0]->attributes.at("class") == "selected");
    assert(authored[1]->children.size() == 1 && authored[2]->text == "child");
    assert(authored[3]->children.size() == 1 &&
           &engine.ui_elements.at(authored[3]->children.front().value) == authored[4]);
    assert(authored[6]->attributes.at("class") == "swatch active");
}
