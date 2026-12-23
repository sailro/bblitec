#define main generated_main
#include "../../artifacts/ui-markup-operands-runtime/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include <array>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <sstream>
#include <string>
#include <string_view>

namespace bbl {
std::string asset_path(const std::string& path) {
    return "artifacts/ui-markup-operands-runtime/public/" + path;
}
} // namespace bbl
namespace bbl::pal {
std::vector<std::uint8_t> read_binary_file(const std::string& path) {
    std::ifstream file(path, std::ios::binary);
    if (!file)
        throw std::runtime_error("Missing fixture file: " + path);
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
void update_window_document(bool) {}
} // namespace bbl::pal

namespace {

std::string serialize(Rml::Element& element) {
    std::string result;
    for (int index = 0; index < element.GetNumChildren(); ++index) {
        auto& child = *element.GetChild(index);
        if (auto* text = dynamic_cast<Rml::ElementText*>(&child)) {
            result += text->GetText();
            continue;
        }
        const std::string tag = child.GetTagName();
        std::string classes;
        std::istringstream names(child.GetAttribute<std::string>("class", ""));
        for (std::string name; names >> name;)
            classes += (classes.empty() ? "" : " ") + name;
        result += "<" + tag + (classes.empty() ? "" : " class=\"" + classes + "\"");
        if (child.HasAttribute("src"))
            result += " src=\"" + child.GetAttribute<std::string>("src", "") + "\"";
        result += ">" + serialize(child) + "</" + tag + ">";
    }
    return result;
}

constexpr std::array<std::pair<std::string_view, std::string_view>, 3> expected_trees{{
    {"a", "<div class=\"icon\"><img src=\"/assets/ui/green.png\"></img></div>"
          "<div class=\"name\">green</div>"
          "<div class=\"note\">1 < 2 & 3 true</div>"
          "<div class=\"lock lock--loud\">Locked: 1 < 2 & 3 true</div>"},
    {"b", "<div class=\"icon\"><img src=\"/assets/ui/red.png\"></img></div>"
          "<div class=\"name\">red</div>"
          "<div class=\"note\">plain</div>"
          "<div class=\"lock\">Locked: plain</div>"},
    {"c", "<div class=\"icon\"><img src=\"/assets/ui/red.png\"></img></div>"
          "<div class=\"name\">red</div>"
          "<div class=\"note\">open</div>"},
}};

} // namespace

int main() try {
    using namespace bbl;
    if (!SDL_Init(SDL_INIT_VIDEO))
        throw std::runtime_error("SDL initialization");
    SDL_Window* window =
        SDL_CreateWindow("UI markup operands fixture", 640, 480, SDL_WINDOW_HIDDEN);
    if (!window)
        throw std::runtime_error("Window creation");
    int failures = 0;
    {
        auto& engine = pal::window_document_engine();
        if (generated_main() != 0)
            throw std::runtime_error("program");
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        for (const auto& [id, expected] : expected_trees) {
            auto* card = runtime.document->GetElementById(std::string(id));
            if (!card)
                throw std::runtime_error("missing card " + std::string(id));
            const auto native = serialize(*card);
            if (native != expected) {
                ++failures;
                std::fprintf(stderr, "%s: native %s\n   expected %s\n", std::string(id).c_str(),
                             native.c_str(), std::string(expected).c_str());
            }
        }
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return failures == 0 ? 0 : 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
