#include "pal_ui_rml.cpp"
#include <cmath>
#include <cstdio>

namespace {
double fixture_time = 1000;
}
namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return fixture_time; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool pass, const char* message) {
        if (!pass)
            throw std::runtime_error(message);
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    SDL_Window* window = SDL_CreateWindow("UI keyframe variables", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_add_class_style(engine, sheet, "spark",
                           "position:absolute;left:0;top:0;width:10px;height:10px;"
                           "animation:burst 1000ms linear forwards;");
        ui_add_class_style(engine, sheet, "flash",
                           "position:absolute;left:0;top:0;width:10px;height:10px;"
                           "animation:burst 1000ms linear;");
        ui_add_class_style(engine, sheet, "mote",
                           "position:absolute;left:0;top:0;width:10px;height:10px;--reach:30px;"
                           "animation:orbit 1000ms linear forwards;");
        ui_set_style_keyframes(
            engine, sheet,
            "@keyframes burst{0%{transform:translate(0,0)}"
            "100%{transform:translate(var(--dx),var(--dy, 8px))}}"
            "@keyframes orbit{0%{transform:translate(0,0)}"
            "100%{transform:translate(calc(var(--reach) * -1),calc(var(--drop) + 5px))}}");
        ui_append_to_root(engine, sheet);
        // An animation declared after the keyframes, as in a page with several style elements.
        const auto later = ui_create_element(engine, "style");
        ui_add_class_style(engine, later, "blink", "animation:blink 1s linear infinite;");
        ui_set_style_keyframes(engine, later, "@keyframes blink{0%{opacity:1}100%{opacity:0}}");
        ui_append_to_root(engine, later);
        const auto host = ui_create_element(engine, "div");
        ui_set_style_property(engine, host, "--drop", "20px");
        ui_append_to_root(engine, host);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
        const auto advance = [&](double milliseconds) {
            while (fixture_time < milliseconds) {
                fixture_time = std::min(fixture_time + 50, milliseconds);
                update();
            }
        };
        const auto add = [&](const char* name, const char* dx, const char* dy) {
            const auto element = ui_create_element(engine, "div");
            ui_set_attribute(engine, element, "class", name);
            if (dx)
                ui_set_style_property(engine, element, "--dx", dx);
            if (dy)
                ui_set_style_property(engine, element, "--dy", dy);
            ui_append_child(engine, host, element);
            return element;
        };
        const auto moved = [&](UiElementHandle handle, float x, float y) {
            auto* element = runtime.projected_elements.at(handle.value).element;
            const float ratio = Rml::ElementUtilities::GetDensityIndependentPixelRatio(element);
            const auto* matrix = element->EnsureTransformMatrix();
            const Rml::Vector4f at =
                matrix ? *matrix * Rml::Vector4f(0, 0, 0, 1) : Rml::Vector4f(0, 0, 0, 1);
            if (std::abs(at.x - x * ratio) < 0.1f && std::abs(at.y - y * ratio) < 0.1f)
                return true;
            std::fprintf(stderr, "moved by %g, %g, expected %g, %g at %g ms\n", at.x / ratio,
                         at.y / ratio, x, y, fixture_time);
            return false;
        };
        update();
        const auto* container = runtime.document->GetStyleSheetContainer();
        const auto sheets = runtime.cached_document_sheets;
        const auto first = add("spark", "100px", "-40px");
        const auto second = add("spark", "-60px", nullptr);
        const auto mote = add("mote", nullptr, nullptr);
        const auto flash = add("flash", "100px", "-40px");
        update();
        advance(1500);
        check(moved(first, 50, -20), "the element's inline variables reach its keyframes");
        check(moved(second, -30, 4), "another element animates to its own values");
        check(moved(mote, -15, 12.5f), "class and inherited variables, inside calc()");
        check(runtime.document->GetStyleSheetContainer() == container &&
                  runtime.cached_document_sheets == sheets,
              "elements with their own values leave the style sheet alone");

        // A changed variable moves the running animation without starting it again.
        ui_set_style_property(engine, first, "--dx", "200px");
        ui_set_style_property(engine, host, "--drop", "35px");
        update();
        check(moved(first, 100, -20), "a changed inline variable shows in the same frame");
        check(moved(mote, -15, 20), "a changed inherited variable shows in the same frame");
        check(moved(second, -30, 4), "an element whose variables hold goes on");
        advance(1750);
        check(moved(first, 150, -30), "the animation continues from where it was");
        advance(2200);
        check(moved(first, 200, -40), "the forwards fill holds the last frame");
        ui_set_style_property(engine, first, "--dx", "60px");
        update();
        check(moved(first, 60, -40), "a changed variable moves the held last frame");
        advance(2400);
        check(moved(first, 60, -40), "and stays there");
        ui_set_style_property(engine, flash, "--dx", "60px");
        update();
        advance(2600);
        check(moved(flash, 0, 0), "an animation that ended does not start again");
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "UI keyframe variables failure: %s\n", error.what());
    return 1;
}
