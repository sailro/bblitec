#define main generated_main
#include "../../artifacts/ui-append-order/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include "ui-text-content.hpp"
#include "ui-headless-fixture.hpp"
#include <cassert>

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("UI append order fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    assert(generated_main() == 0);
    {
        auto& engine = pal::window_document_engine();
        const auto panel = ui_get_element_by_id(engine, "panel");
        const auto ordered = ui_get_element_by_id(engine, "ordered");
        const auto other = ui_get_element_by_id(engine, "other");
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* raw = runtime.projected_elements.at(panel.value).element;
        assert(text_content(*raw) == "prefixfirstchildlast");
        assert(text_content(*runtime.document).starts_with("rootprefixfirstchildlast"));
        assert(text_content(*runtime.projected_elements.at(ordered.value).element) == "AB");
        assert(ui_element(engine, other).children.empty());
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
}
