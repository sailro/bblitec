#define main generated_main
#include "../../artifacts/ui-runtime-markup/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include "ui-text-content.hpp"
#include "ui-headless-fixture.hpp"
#include <cassert>

int run() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("Runtime markup", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    if (generated_main() != 0)
        throw std::runtime_error("Runtime markup program failed");
    {
        pal::UiRmlRuntime runtime(pal::window_document_engine(), window, 640, 480);
        // A text that holds no markup, and one whose tag and reference are parsed.
        for (const auto& [id, text, elements] :
             {std::tuple{"plain", "plain", 0}, std::tuple{"parsed", "a & b", 1}}) {
            auto* host = runtime.document->GetElementById(id);
            assert(host);
            assert(text_content(*host) == text);
            Rml::ElementList italics;
            host->GetElementsByTagName(italics, "i");
            assert(static_cast<int>(italics.size()) == elements);
        }
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
}
int main() {
    try {
        return run();
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
