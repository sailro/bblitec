#define main generated_main
#include "../../artifacts/ui-language/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include "ui-headless-fixture.hpp"
#include <cassert>

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Language selectors", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    assert(generated_main() == 0);
    {
        auto& engine = pal::window_document_engine();
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto html = ui_document_root(engine, UiDocumentPart::Html);
        const auto group = ui_get_element_by_id(engine, "group");
        const auto sample = ui_get_element_by_id(engine, "sample");
        const auto matches = [&](const char* range) {
            return ui_matches_element(
                engine, sample,
                {{{UiSelectorRelation::Self, {{UiSelectorTestKind::Lang, "", range}}}}});
        };
        const auto check = [&](const char* language, int width, int height, Rml::Colourb color) {
            pal::update_ui_rml_runtime(runtime, 640, 480);
            auto* node = runtime.projected_elements.at(sample.value).element;
            assert(node->GetClientWidth() == width && node->GetClientHeight() == height);
            assert(node->GetComputedValues().language() == language);
            assert(node->GetComputedValues().color() == color);
            assert(matches("fr") == (width == 40));
            assert(matches("fr-ca") == (height == 30));
            assert((matches("es") || matches("pt")) == (width == 60));
        };
        const Rml::Colourb french{101, 67, 33}, initial{18, 52, 86};
        check("fR-CA", 40, 30, french);
        for (const auto* language : {"es", "pt-BR"}) {
            ui_set_attribute(engine, group, "lang", language);
            check(language, 60, 18, french);
        }
        // An empty attribute blocks inheritance. A prefix needs a subtag boundary.
        for (const auto* language : {"", "fre"}) {
            ui_set_attribute(engine, group, "lang", language);
            check(language, 20, 18, french);
        }
        ui_set_attribute(engine, group, "lang", "fr-FR");
        check("fr-FR", 40, 18, french);
        ui_remove_attribute(engine, group, "lang");
        check("fR-CA", 40, 30, french);
        ui_set_attribute(engine, html, "lang", "en");
        check("en", 20, 18, initial);
        ui_remove_attribute(engine, html, "lang");
        check("", 20, 18, initial);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
}
