#include <SDL3/SDL.h>
static float fixture_display_scale(SDL_Window*) { return 1.f; }
#define SDL_GetWindowDisplayScale fixture_display_scale
#include "pal_ui_rml.cpp"
#undef SDL_GetWindowDisplayScale
#include <cmath>
#include <cstdio>
#include <stdexcept>
#include <string>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool pass, const std::string& message) {
        if (!pass)
            throw std::runtime_error(message);
    };
    const auto close_enough = [](float a, float b) { return std::abs(a - b) < 0.02f; };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    SDL_Window* window =
        SDL_CreateWindow("UI relative offset fixture", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        Engine engine;
        const auto outer = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, outer, "style",
            "display:block;position:absolute;left:10px;top:20px;width:200px;font-size:0;line-height:0;");
        ui_append_to_root(engine, outer);

        const auto rel = ui_create_element(engine, "div");
        ui_set_attribute(engine, rel, "style", "display:block;position:relative;top:10%;left:10%;");
        ui_append_child(engine, outer, rel);

        const auto inline_root = ui_create_element(engine, "div");
        ui_set_attribute(engine, inline_root, "style",
                         "display:inline-block;width:40px;height:20px;");
        ui_append_child(engine, rel, inline_root);

        const auto inline_leaf = ui_create_element(engine, "div");
        ui_set_attribute(engine, inline_leaf, "style", "display:block;width:20px;height:10px;");
        ui_append_child(engine, inline_root, inline_leaf);

        const auto flex_root = ui_create_element(engine, "div");
        ui_set_attribute(engine, flex_root, "style", "display:flex;width:60px;height:20px;");
        ui_append_child(engine, rel, flex_root);

        const auto flex_leaf = ui_create_element(engine, "div");
        ui_set_attribute(engine, flex_leaf, "style", "width:20px;height:10px;");
        ui_append_child(engine, flex_root, flex_leaf);

        const auto spacer = ui_create_element(engine, "div");
        ui_set_attribute(engine, spacer, "style", "display:block;height:100px;");
        ui_append_child(engine, outer, spacer);

        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
        const auto abs_of = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value)
                .element->GetAbsoluteOffset(Rml::BoxArea::Border);
        };

        update();
        const auto origin = abs_of(outer);
        check(close_enough(origin.x, 10.f) && close_enough(origin.y, 20.f), "outer origin");

        // Initial outer height = 20 (inline-block line) + 20 (flex) + 100 (spacer) = 140px.
        // top: 10% => +14px, left: 10% => +20px.
        const auto rel_0 = abs_of(rel);
        const auto ib_0 = abs_of(inline_root);
        const auto ib_leaf_0 = abs_of(inline_leaf);
        const auto flex_0 = abs_of(flex_root);
        const auto flex_leaf_0 = abs_of(flex_leaf);
        check(close_enough(rel_0.x, 30.f) && close_enough(rel_0.y, 34.f),
              "initial relative offset (got " + std::to_string(rel_0.x) + "," +
                  std::to_string(rel_0.y) + ", outer h=" +
                  std::to_string(
                      runtime.projected_elements.at(outer.value).element->GetBox().GetSize().y) +
                  ")");
        check(close_enough(ib_0.x, 30.f) && close_enough(ib_0.y, 34.f),
              "initial inline-block offset");
        check(close_enough(ib_leaf_0.x, 30.f) && close_enough(ib_leaf_0.y, 34.f),
              "initial inline-block leaf");
        check(close_enough(flex_0.x, 30.f) && close_enough(flex_0.y, 54.f), "initial flex offset");
        check(close_enough(flex_leaf_0.x, 30.f) && close_enough(flex_leaf_0.y, 54.f),
              "initial flex leaf");

        // Grow sibling spacer height from 100px to 200px without invalidating the layout cache.
        // Outer height becomes 240px -> top: 10% becomes +24px (+10px delta).
        ui_set_style_property(engine, spacer, "height", "200px");
        update();
        const auto rel_1 = abs_of(rel);
        const auto ib_1 = abs_of(inline_root);
        const auto ib_leaf_1 = abs_of(inline_leaf);
        const auto flex_1 = abs_of(flex_root);
        const auto flex_leaf_1 = abs_of(flex_leaf);
        check(close_enough(rel_1.x, 30.f) && close_enough(rel_1.y, 44.f),
              "height change updates rel y");
        check(ib_1 == rel_1, "height change dirties cached inline-block descendant y (got " +
                                 std::to_string(ib_1.y) + ", expected " + std::to_string(rel_1.y) +
                                 ")");
        check(ib_leaf_1 == rel_1, "height change dirties cached inline-block leaf y (got " +
                                      std::to_string(ib_leaf_1.y) + ")");
        check(flex_1 == rel_1 + Rml::Vector2f(0.f, 20.f),
              "height change dirties cached flex descendant y (got " + std::to_string(flex_1.y) +
                  ")");
        check(flex_leaf_1 == rel_1 + Rml::Vector2f(0.f, 20.f),
              "height change dirties cached flex leaf y (got " + std::to_string(flex_leaf_1.y) +
                  ")");

        // Grow outer width from 200px to 300px: left: 10% becomes +30px (+10px delta).
        ui_set_style_property(engine, outer, "width", "300px");
        update();
        const auto rel_2 = abs_of(rel);
        const auto ib_2 = abs_of(inline_root);
        const auto ib_leaf_2 = abs_of(inline_leaf);
        const auto flex_2 = abs_of(flex_root);
        const auto flex_leaf_2 = abs_of(flex_leaf);
        check(close_enough(rel_2.x, 40.f) && close_enough(rel_2.y, 44.f),
              "width change updates rel x");
        check(ib_2 == rel_2, "width change dirties cached inline-block descendant x (got " +
                                 std::to_string(ib_2.x) + ", expected " + std::to_string(rel_2.x) +
                                 ")");
        check(ib_leaf_2 == rel_2, "width change dirties cached inline-block leaf x (got " +
                                      std::to_string(ib_leaf_2.x) + ")");
        check(flex_2 == rel_2 + Rml::Vector2f(0.f, 20.f),
              "width change dirties cached flex descendant x (got " + std::to_string(flex_2.x) +
                  ")");
        check(flex_leaf_2 == rel_2 + Rml::Vector2f(0.f, 20.f),
              "width change dirties cached flex leaf x (got " + std::to_string(flex_leaf_2.x) +
                  ")");

        // Shrink back to verify downward percentage changes also dirty cached descendants.
        ui_set_style_property(engine, spacer, "height", "60px");
        update();
        // Outer height = 100px -> top: 10% = +10px.
        const auto rel_3 = abs_of(rel);
        check(close_enough(rel_3.y, 30.f), "shrink updates rel y");
        check(abs_of(inline_root) == rel_3, "shrink dirties cached inline-block y");
        check(abs_of(flex_root) == rel_3 + Rml::Vector2f(0.f, 20.f),
              "shrink dirties cached flex y");
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "UI relative offset failure: %s\n", error.what());
    return 1;
}
