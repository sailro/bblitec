#include "pal_ui_rml.cpp"
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) { throw std::runtime_error("Unexpected asset read"); }
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Block margins", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        struct Case {
            const char* name;
            UiElementHandle parent, next;
            float height, next_y;
            UiElementHandle first{};
            float parent_y = 0, first_y = 0;
        };
        std::vector<Case> cases;
        const auto make = [&](const std::string& style, UiElementHandle parent = {}) {
            const auto element = ui_create_element(engine, "div");
            ui_set_attribute(engine, element, "style", style);
            if (parent.value == invalid_handle)
                ui_append_to_root(engine, element);
            else
                ui_append_child(engine, parent, element);
            return element;
        };
        const auto add_case = [&](const char* name, const char* parent_style,
                                  const char* child_style, float height, float next_y,
                                  const char* nested_style = nullptr) {
            const auto root = make("position:absolute;left:0;top:0;width:200px;");
            const auto parent =
                make(std::string("border-top:1px solid #000000;") + parent_style, root);
            const auto child_parent =
                nested_style
                    ? make(std::string("border-top:1px solid #000000;") + nested_style, parent)
                    : parent;
            make(std::string("height:20px;") + child_style, child_parent);
            const auto next = make("height:10px;margin-top:8px;", root);
            cases.push_back({name, parent, next, height, next_y});
        };
        add_case("block child", "", "margin-bottom:8px;", 21, 29);
        add_case("grid child", "", "display:grid;margin-bottom:8px;", 21, 29);
        add_case("nested positive margins", "margin-bottom:4px;", "margin-bottom:12px;", 22, 34,
                 "margin-bottom:8px;");
        add_case("nested mixed margins", "margin-bottom:8px;", "margin-bottom:-5px;", 22, 27,
                 "margin-bottom:10px;");
        add_case("mixed following sibling", "margin-bottom:10px;", "margin-bottom:-5px;", 21, 26);
        add_case("nested negative margins", "margin-bottom:-4px;", "margin-bottom:-12px;", 22, 18,
                 "margin-bottom:-8px;");
        add_case("bottom padding barrier", "padding-bottom:4px;", "margin-bottom:8px;", 33, 41);
        add_case("bottom border barrier", "border-bottom:2px solid #000000;", "margin-bottom:8px;",
                 31, 39);
        add_case("top padding does not block bottom", "padding-top:4px;", "margin-bottom:8px;", 25,
                 33);
        add_case("definite height barrier", "height:40px;", "margin-bottom:8px;", 41, 49);
        add_case("minimum height barrier", "min-height:40px;", "margin-bottom:8px;", 41, 49);
        add_case("scroll context barrier", "overflow:auto;", "margin-bottom:8px;", 29, 37);
        add_case("flow-root context barrier", "display:flow-root;", "margin-bottom:8px;", 29, 37);
        const auto add_top = [&](const char* name, const char* parent_style,
                                 const char* child_style, float parent_y, float first_y,
                                 float height, const char* nested_style = nullptr) {
            const auto root = make("position:absolute;left:0;top:0;width:180px;");
            make("height:20px;margin-bottom:3px;", root);
            const auto parent = make(parent_style, root);
            const auto first = make(std::string("height:20px;margin-top:10px;") + child_style,
                                    nested_style ? make(nested_style, parent) : parent);
            const auto next = make("height:10px;", root);
            cases.push_back(
                {name, parent, next, height, parent_y + height, first, parent_y, first_y});
        };
        add_top("preceding sibling", "", "", 30, 30, 20);
        add_top("first grid child", "", "display:grid;", 30, 30, 20);
        add_top("nested mixed top", "margin-top:5px;", "", 26, 26, 20, "margin-top:-4px;");
        add_top("nested negative top", "margin-top:-5px;", "margin-top:-12px;", 11, 11, 20,
                "margin-top:-8px;");
        add_top("top padding barrier", "padding-top:2px;", "", 23, 35, 32);
        add_top("top border barrier", "border-top:1px solid black;", "", 23, 34, 31);
        add_top("definite height allows top", "height:40px;", "", 30, 30, 40);
        add_top("scroll top barrier", "overflow:auto;", "", 23, 33, 30);
        add_top("flow-root top barrier", "display:flow-root;", "", 23, 33, 30);
        add_top("flex top barrier", "display:flex;", "", 23, 33, 30);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto verify = [&](const Case& item) {
            auto* parent = runtime.projected_elements.at(item.parent.value).element;
            auto* next = runtime.projected_elements.at(item.next.value).element;
            const float height = parent->GetBox().GetSize(Rml::BoxArea::Border).y;
            const float next_y = next->GetAbsoluteOffset(Rml::BoxArea::Border).y;
            if (std::abs(height - item.height) > .1f || std::abs(next_y - item.next_y) > .1f) {
                std::fprintf(stderr, "%s: height %.3f/%.3f, following %.3f/%.3f\n", item.name,
                             height, item.height, next_y, item.next_y);
                throw std::runtime_error("Block margin layout mismatch");
            }
            if (item.first.value != invalid_handle) {
                auto* first = runtime.projected_elements.at(item.first.value).element;
                if (parent->GetAbsoluteOffset(Rml::BoxArea::Border).y != item.parent_y ||
                    first->GetAbsoluteOffset(Rml::BoxArea::Border).y != item.first_y)
                    throw std::runtime_error(item.name);
            }
        };
        for (const auto& item : cases)
            verify(item);
        ui_set_style_property(engine, cases[0].parent, "padding-bottom", "4px");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        verify({"live padding", cases[0].parent, cases[0].next, 33, 41});
        ui_remove_style_property(engine, cases[0].parent, "padding-bottom");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        verify(cases[0]);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "Block margin fixture: %s\n", error.what());
    return 1;
}
