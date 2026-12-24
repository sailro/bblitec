#include <SDL3/SDL.h>
// Measure at deviceScaleFactor=1 independently of the host display.
static float fixture_display_scale(SDL_Window*) { return 1.f; }
#define SDL_GetWindowDisplayScale fixture_display_scale
#include "pal_ui_rml.cpp"
#undef SDL_GetWindowDisplayScale

#include <array>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <string_view>
#include <vector>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

namespace {

struct ContainCase {
    std::string_view name;
    std::string_view contain;
    std::array<std::array<double, 4>, 4> rects;
    int under_hit;
    int wide_hit;
};

constexpr std::string_view contain_host_style =
    "display:flow-root;position:relative;width:400px;height:120px;font-size:0;line-height:0;";
constexpr std::string_view contain_box_style =
    "margin:20px 0 0 30px;width:100px;height:50px;padding:5px;border:2px solid black;"
    "background:white";
constexpr std::array<std::string_view, 3> contain_child_styles{
    "position:absolute;left:7px;top:9px;width:10px;height:10px",
    "width:200px;height:10px",
    "position:relative;z-index:-1;width:20px;height:20px",
};

// Box border-box is (30, 20, 114, 64), padding origin (32, 22), content origin (37, 27).
// Layout/paint containment traps the absolute child at (32+7, 22+9) and establishes a
// stacking context so the z-index:-1 child paints above the box background (under_hit=1).
// Paint containment additionally clips the wide child past the box border edge (wide_hit=0).
constexpr std::array<ContainCase, 6> contain_cases{{
    {"none", "", {{{30, 20, 114, 64}, {7, 9, 10, 10}, {37, 27, 200, 10}, {37, 37, 20, 20}}}, 0, 1},
    {"layout",
     "layout",
     {{{30, 20, 114, 64}, {39, 31, 10, 10}, {37, 27, 200, 10}, {37, 37, 20, 20}}},
     1,
     1},
    {"paint",
     "paint",
     {{{30, 20, 114, 64}, {39, 31, 10, 10}, {37, 27, 200, 10}, {37, 37, 20, 20}}},
     1,
     0},
    {"content",
     "content",
     {{{30, 20, 114, 64}, {39, 31, 10, 10}, {37, 27, 200, 10}, {37, 37, 20, 20}}},
     1,
     0},
    {"style",
     "style",
     {{{30, 20, 114, 64}, {7, 9, 10, 10}, {37, 27, 200, 10}, {37, 37, 20, 20}}},
     0,
     1},
    {"layout-paint-style",
     "layout paint style",
     {{{30, 20, 114, 64}, {39, 31, 10, 10}, {37, 27, 200, 10}, {37, 37, 20, 20}}},
     1,
     0},
}};

} // namespace

int main() {
    using namespace bbl;
    using namespace bbl::pal;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Containment fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    int failures = 0;
    for (const auto& test : contain_cases) {
        Engine engine;
        const auto host = ui_create_element(engine, "div");
        ui_set_attribute(engine, host, "style", std::string(contain_host_style));
        ui_append_to_root(engine, host);
        const auto box = ui_create_element(engine, "div");
        const std::string contain =
            test.contain.empty() ? std::string() : "contain:" + std::string(test.contain) + ";";
        ui_set_attribute(engine, box, "style", contain + std::string(contain_box_style));
        ui_append_child(engine, host, box);
        std::vector<UiElementHandle> parts{box};
        for (const auto style : contain_child_styles) {
            const auto child = ui_create_element(engine, "div");
            ui_set_attribute(engine, child, "style", std::string(style));
            ui_append_child(engine, box, child);
            parts.push_back(child);
        }
        UiRmlRuntime runtime(engine, window, 640, 480);
        update_ui_rml_runtime(runtime, 640, 480);
        const auto element = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value).element;
        };
        const auto origin = element(host)->GetAbsoluteOffset(Rml::BoxArea::Border);
        for (std::size_t part = 0; part < parts.size(); ++part) {
            auto* rml = element(parts[part]);
            const auto offset = rml->GetAbsoluteOffset(Rml::BoxArea::Border) - origin;
            const auto size = rml->GetBox().GetSize(Rml::BoxArea::Border);
            const std::array<double, 4> actual{offset.x, offset.y, size.x, size.y};
            bool equal = true;
            for (std::size_t lane = 0; lane < actual.size(); ++lane)
                equal = equal && std::abs(actual[lane] - test.rects[part][lane]) < 0.02;
            if (!equal) {
                ++failures;
                std::fprintf(stderr, "%s part %zu: native %g %g %g %g; expected %g %g %g %g\n",
                             test.name.data(), part, actual[0], actual[1], actual[2], actual[3],
                             test.rects[part][0], test.rects[part][1], test.rects[part][2],
                             test.rects[part][3]);
            }
        }
        const auto hits = [&](Rml::Vector2f point, UiElementHandle expected) {
            const auto target = ui_element_from_point(engine, point.x, point.y);
            return target && target->kind == DomEventTargetKind::Element &&
                           target->element == expected.value
                       ? 1
                       : 0;
        };
        // The child under the box's background is hit where the box is its stacking context.
        auto* under = element(parts[3]);
        const auto under_center = under->GetAbsoluteOffset(Rml::BoxArea::Border) +
                                  under->GetBox().GetSize(Rml::BoxArea::Border) * 0.5f;
        const int under_hit = hits(under_center, parts[3]);
        // The wide child is hit past the box's right edge unless paint containment clips it.
        auto* boxed = element(box);
        auto* wide = element(parts[2]);
        const Rml::Vector2f past{boxed->GetAbsoluteOffset(Rml::BoxArea::Border).x +
                                     boxed->GetBox().GetSize(Rml::BoxArea::Border).x + 4.f,
                                 wide->GetAbsoluteOffset(Rml::BoxArea::Border).y + 5.f};
        const int wide_hit = hits(past, parts[2]);
        if (under_hit != test.under_hit || wide_hit != test.wide_hit) {
            ++failures;
            std::fprintf(stderr, "%s: native under/wide hits %d %d; expected %d %d\n",
                         test.name.data(), under_hit, wide_hit, test.under_hit, test.wide_hit);
        }
    }
    // Stacking-context regression checks:
    // 1. clip-path establishes a stacking context so its z-index:-1 child hits above its background.
    // 2. A z-index:-1 child inside a non-stacking-context parent escapes behind a non-stacking-context grandparent.
    {
        Engine engine;
        const auto clip_parent = ui_create_element(engine, "div");
        ui_set_attribute(engine, clip_parent, "style",
                         "position:absolute;left:10px;top:10px;width:80px;height:80px;"
                         "background:white;clip-path:inset(0px);");
        ui_append_to_root(engine, clip_parent);
        const auto clip_neg = ui_create_element(engine, "div");
        ui_set_attribute(engine, clip_neg, "style",
                         "position:relative;z-index:-1;width:40px;height:40px;");
        ui_append_child(engine, clip_parent, clip_neg);

        const auto grandparent = ui_create_element(engine, "div");
        ui_set_attribute(engine, grandparent, "style",
                         "position:absolute;left:120px;top:10px;width:100px;height:100px;"
                         "background:white;");
        ui_append_to_root(engine, grandparent);
        const auto small_parent = ui_create_element(engine, "div");
        ui_set_attribute(engine, small_parent, "style", "width:20px;height:20px;");
        ui_append_child(engine, grandparent, small_parent);
        const auto large_neg = ui_create_element(engine, "div");
        ui_set_attribute(engine, large_neg, "style",
                         "position:relative;z-index:-1;width:80px;height:80px;");
        ui_append_child(engine, small_parent, large_neg);

        UiRmlRuntime runtime(engine, window, 640, 480);
        update_ui_rml_runtime(runtime, 640, 480);
        const auto clip_hit = ui_element_from_point(engine, 30.0, 30.0);
        if (!clip_hit || clip_hit->kind != DomEventTargetKind::Element ||
            clip_hit->element != clip_neg.value) {
            ++failures;
            std::fprintf(stderr, "clip-path stacking context failed to hit z-index:-1 child\n");
        }
        const auto escape_hit = ui_element_from_point(engine, 170.0, 60.0);
        if (!escape_hit || escape_hit->kind != DomEventTargetKind::Element ||
            escape_hit->element != grandparent.value) {
            ++failures;
            std::fprintf(stderr, "escaped z-index:-1 child hit above non-SC grandparent\n");
        }
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return failures == 0 ? 0 : 1;
}
