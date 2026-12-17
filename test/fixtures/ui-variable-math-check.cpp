#define main generated_main
#include "../../artifacts/ui-variable-math/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include "ui-headless-fixture.hpp"
#include <algorithm>
#include <cmath>
#include <cstdio>

int main() try {
    using namespace bbl;
    const auto check = [](bool pass, const char* message) {
        if (!pass)
            throw std::runtime_error(message);
    };
    check(pal::rml_css_length_math("width:calc(var(--n) * 10px)", 640, 480) ==
              "width:calc(var(--n) * 10px)",
          "projection leaves math over var() for substitution");
    check(pal::rml_css_length_math("calc(2 * 18ms)", 640, 480) == "0.036000s", "time math");
    check(pal::rml_css_length_math("calc(0.25turn + 10deg)", 640, 480) == "100.000000deg",
          "angle math");
    check(pal::rml_css_length_math("calc(50dvh)", 640, 480) == "240.000000px",
          "dynamic viewport units");
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    SDL_Window* window = SDL_CreateWindow("UI variable math fixture", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        auto& engine = pal::window_document_engine();
        check(generated_main() == 0, "program");
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        double fixture_time = 1000;
        const auto at = [&](double milliseconds) {
            fixture_time = milliseconds;
            pal::set_ui_rml_time(runtime, milliseconds);
            pal::update_ui_rml_runtime(runtime, 640, 480);
        };
        const auto element = [&](const char* id) {
            return runtime.projected_elements.at(ui_get_element_by_id(engine, id).value).element;
        };
        const auto width = [&](const char* id, float expected) {
            const float value = element(id)->GetBox().GetSize().x;
            if (std::abs(value - expected) > 0.5f)
                std::fprintf(stderr, "%s width %g, expected %g\n", id, value, expected);
            return std::abs(value - expected) <= 0.5f;
        };
        const auto opacity = [&](const char* id, float expected) {
            const float value = element(id)->GetComputedValues().group_opacity();
            if (std::abs(value - expected) > 0.01f)
                std::fprintf(stderr, "%s opacity %g, expected %g at %g ms\n", id, value, expected,
                             fixture_time);
            return std::abs(value - expected) <= 0.01f;
        };
        at(1000);
        check(width("bar", 30), "a length from an inline custom property");
        check(width("viewport", 256),
              "an inherited custom property that is itself math over var()");
        check(opacity("night", 0.7f), "a number");
        const auto& pull = element("pull")->GetBox();
        check(pull.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Left) == 12.f &&
                  pull.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Right) == -6.f,
              "horizontal margins of math over var()");
        // A negative padding is clamped to zero, as CSS clamps it.
        check(pull.GetEdge(Rml::BoxArea::Padding, Rml::BoxEdge::Right) == 16.f &&
                  pull.GetEdge(Rml::BoxArea::Padding, Rml::BoxEdge::Left) == 0.f,
              "padding of math over var()");
        const auto background = element("night")->GetComputedValues().color();
        check(background.red == 10 && background.green == 20 && background.blue == 30 &&
                  background.alpha == 77,
              "a colour alpha keeps the CSS range");
        ui_toggle_class(engine, ui_get_element_by_id(engine, "key"), "on", true);
        at(1000);
        at(1030);
        check(opacity("key", 0), "a time delays");
        at(1086);
        check(opacity("key", 0.5f), "the computed delay elapses");
        ui_set_style_property(engine, ui_get_element_by_id(engine, "bar"), "--n", "5");
        at(1100);
        check(width("bar", 50), "a changed custom property recomputes");
        const auto padding = [&] {
            return element("inset")->GetBox().GetEdge(Rml::BoxArea::Padding, Rml::BoxEdge::Left);
        };
        check(padding() == 7, "a variable sets the padding shorthand");
        ui_remove_style_property(engine, ui_get_element_by_id(engine, "inset"), "--gap");
        at(1150);
        check(padding() == 0, "an unresolved shorthand clears its previous padding");
        // Substitution hides the viewport units behind both a nested expression
        // and a shorthand. Neither can retain the previous viewport's pixels.
        for (int w : {639, 638, 641, 800, 640}) {
            const int h = w - 160;
            pal::update_ui_rml_runtime(runtime, w, h);
            const auto& box = element("viewport")->GetBox();
            check(width("viewport", std::min(300.f, .4f * w)), "inherited viewport width");
            check(std::abs(box.GetSize().y - h * .2f) < .1f, "inherited viewport height");
            check(std::abs(box.GetEdge(Rml::BoxArea::Margin, Rml::BoxEdge::Left) - w * .08f) < .1f,
                  "viewport margin shorthand");
        }
        // The native math is the grammar: a unit it cannot resolve refuses once substituted.
        const auto refuses = [&](const char* name, const char* value) {
            const auto probe = ui_create_element(engine, "div");
            ui_append_child(engine, ui_document_root(engine, UiDocumentPart::Body), probe);
            ui_set_style_property(engine, probe, "--x", "2");
            ui_set_style_property(engine, probe, name, value);
            bool refused = false;
            try {
                at(1200);
            } catch (const std::runtime_error& error) {
                refused = std::string_view(error.what()).starts_with("UI CSS math requires");
            }
            ui_remove(engine, probe);
            at(1200);
            if (!refused)
                std::fprintf(stderr, "%s: %s was not refused\n", name, value);
            return refused;
        };
        check(refuses("width", "calc(var(--x) * 2em)") && refuses("width", "calc(100% - var(--x))"),
              "math over var() with an unresolvable unit refuses natively");
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "UI variable math failure: %s\n", error.what());
    return 1;
}
