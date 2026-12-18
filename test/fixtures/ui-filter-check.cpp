#include "pal_ui_rml.cpp"
#include <cassert>

namespace {
double fixture_time = 0;
} // namespace

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return fixture_time; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    using namespace bbl::pal;
    const auto contrast = color_ui_filter("contrast", 0);
    assert(contrast.matrix[0] == 0 && contrast.offset[0] == .5f && contrast.matrix[15] == 1);
    const auto gray = color_ui_filter("grayscale", 1);
    assert(std::abs(gray.matrix[0] - .2126f) < .00001f && gray.matrix[0] == gray.matrix[4]);
    assert(color_ui_filter("opacity", 2).matrix[15] == 1);
    const std::string stylesheet =
        ".sample[data-note=';filter:blur(9px);}']{width:40px;/* } ; */filter:"
        "blur(calc(var(--Size, 2px) * 2)) /* ); } */;height:30px;}"
        ".other{filter:var(--Filter, ');}') drop-shadow(2px 3px);left:8px;}";
    const auto projected = project_css_outside_filters(stylesheet, rml_css_density_units);
    assert(projected == ".sample[data-note=';filter:blur(9px);}']{width:40dp;/* } ; */filter:"
                        "blur(calc(var(--Size, 2px) * 2)) /* ); } */;height:30dp;}"
                        ".other{filter:var(--Filter, ');}') drop-shadow(2px 3px);left:8dp;}");
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("UI filter fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto panel = ui_create_element(engine, "div");
        const auto child = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, panel, "style",
            "position:absolute;left:80px;top:80px;width:160px;height:120px;background-color:#804020;filter:brightness(50%) contrast(150%);");
        ui_set_attribute(
            engine, child, "style",
            "width:60px;height:50px;background-color:#ffffff;filter:drop-shadow(8px 4px 3px rgba(0,0,255,.5)) drop-shadow(-4px 8px 0 red);");
        ui_append_child(engine, panel, child);
        ui_append_to_root(engine, panel);
        UiRmlRuntime runtime(engine, window, 640, 480);
        const auto& frame = record_ui_rml_frame(runtime, 640, 480);
        assert(frame.layer_count == 2 && frame.composites.size() == 2 &&
               frame.operations.size() == 4);
        const auto& inner = frame.composites[0];
        const auto& outer = frame.composites[1];
        assert(inner.source == 2 && inner.destination == 1 && outer.source == 1 &&
               outer.destination == 0);
        assert(inner.filters.size() == 2 && inner.filters[0].kind == UiFilterKind::DropShadow);
        assert(inner.filters[0].offset_x == 8 && inner.filters[0].offset_y == 4 &&
               inner.filters[0].sigma == 3);
        assert(inner.filters[0].color[2] > .49f &&
               inner.filters[0].color[2] == inner.filters[0].color[3]);
        assert(outer.filters.size() == 2 && outer.filters[0].matrix[0] == .5f &&
               outer.filters[1].matrix[0] == 1.5f);
        for (const auto& composite : frame.composites) {
            const auto plan = ui_filter_plan(composite);
            for (const auto& draw : plan.draws) {
                assert(draw.output != draw.input && draw.output != draw.secondary);
                assert(draw.width > 0 && draw.height > 0);
            }
        }
        {
            // Filter Effects 1: both lengths are standard deviations, unlike box-shadow.
            UiLayerComposite shadow_comp{};
            shadow_comp.width = 100;
            shadow_comp.height = 100;
            UiFilter shadow_f{};
            shadow_f.kind = UiFilterKind::DropShadow;
            shadow_f.sigma = 3.0f;
            shadow_comp.filters.push_back(shadow_f);

            UiLayerComposite blur_comp{};
            blur_comp.width = 100;
            blur_comp.height = 100;
            UiFilter blur_f{};
            blur_f.kind = UiFilterKind::Blur;
            blur_f.sigma = 3.0f;
            blur_comp.filters.push_back(blur_f);

            const auto shadow_plan = ui_filter_plan(shadow_comp);
            const auto blur_plan = ui_filter_plan(blur_comp);
            auto find_blur_pass = [](const UiFilterPlan& p) {
                for (const auto& d : p.draws)
                    if (d.uniforms.parameters[0] == 2)
                        return d;
                assert(false && "expected horizontal blur pass");
                return UiFilterDraw{};
            };
            const auto sp = find_blur_pass(shadow_plan);
            const auto bp = find_blur_pass(blur_plan);
            assert(sp.width == bp.width && sp.height == bp.height);
            assert(sp.uniforms.parameters[1] == bp.uniforms.parameters[1]);
            assert(sp.uniforms.weights == bp.uniforms.weights);
        }
        std::vector<std::uint32_t> order;
        for_each_ui_segment(
            frame,
            [&](std::size_t first, std::size_t last, std::uint32_t layer) {
                assert(first < last);
                order.push_back(layer);
            },
            [&](const UiRenderOperation& operation) {
                if (operation.kind == UiRenderOperation::Kind::Composite)
                    order.push_back(10 + operation.index);
            });
        assert((order == std::vector<std::uint32_t>{1, 2, 10, 11}));
        // The compiled filter survives ancestor transform changes. Its offsets
        // and standard deviations must follow the painted layer, not translations.
        for (const float scale : {.5f, .75f, 1.f}) {
            ui_set_style_property(engine, panel, "transform",
                                  "scale(" + std::to_string(scale) + ")");
            update_ui_rml_runtime(runtime, 640, 480);
            const auto& scaled = record_ui_rml_frame(runtime, 640, 480);
            assert(scaled.composites.size() == 2);
            const auto& shadows = scaled.composites[0].filters;
            assert(shadows.size() == 2);
            assert(shadows[0].offset_x == 8 * scale && shadows[0].offset_y == 4 * scale);
            assert(shadows[0].sigma == 3 * scale && shadows[1].offset_x == -4 * scale &&
                   shadows[1].offset_y == 8 * scale);
        }
        ui_set_style_property(engine, panel, "transform", "translate(7px, 11px) scale(.5)");
        ui_set_style_property(engine, child, "transform", "scale(.5)");
        ui_set_style_property(engine, child, "backdrop-filter", "blur(6px)");
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& reduced = record_ui_rml_frame(runtime, 640, 480);
        assert(reduced.composites.size() == 4);
        const auto& blur = reduced.composites[0].filters;
        assert(blur.size() == 1 && blur[0].sigma == 1.5f);
        const auto& chain = reduced.composites[2].filters;
        assert(chain.size() == 2 && chain[0].sigma == .75f);
        assert(chain[1].offset_x == -1 && chain[1].offset_y == 2);
        ui_set_style_property(engine, child, "transform", "none");
        ui_set_style_property(engine, panel, "transform", "none");
        ui_set_style_property(engine, child, "backdrop-filter", "blur(2px)");
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& nested = record_ui_rml_frame(runtime, 640, 480);
        assert(nested.composites.size() == 4 && nested.backdrops.empty());
        assert(nested.composites[0].source == 1 && nested.composites[0].destination == 3);
        assert(nested.composites[1].source == 3 && nested.composites[1].destination == 2);
        ui_set_style_property(engine, panel, "filter", "none");
        ui_set_style_property(engine, child, "filter", "none");
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& backdrop = record_ui_rml_frame(runtime, 640, 480);
        assert(backdrop.composites.empty() && backdrop.backdrops.size() == 1 &&
               backdrop.operations.size() == 2);
        ui_set_style_property(engine, child, "filter", "url(mask.svg)");
        bool refused = false;
        try {
            update_ui_rml_runtime(runtime, 640, 480);
        } catch (const std::runtime_error& error) {
            refused = std::string(error.what()).find("Unsupported retained UI filter value") !=
                      std::string::npos;
        }
        assert(refused);
    }
    {
        Engine engine;
        const auto parent = ui_create_element(engine, "div");
        const auto child = ui_create_element(engine, "div");
        ui_set_attribute(engine, parent, "style", "--Tone:.4;color:#2080c0;");
        ui_set_attribute(engine, child, "style", "width:40px;height:30px;background:#ffffff;");
        ui_set_attribute(engine, child, "class", "variable-filter");
        const auto sheet = ui_create_element(engine, "style");
        ui_append_to_root(engine, sheet);
        ui_add_class_style(
            engine, sheet, "variable-filter",
            "filter:brightness(clamp(.1,calc(var(--Missing, 1) - var(--Tone, 0) * .5),max(.9,1))) "
            "drop-shadow(2px 4px calc(var(--Tone) * 5px) currentColor) "
            "drop-shadow(-2px 0) drop-shadow(0 0 0 rgba(255,0,0,calc(var(--Tone) * .5)));"
            "margin-left:7px;");
        ui_append_child(engine, parent, child);
        ui_append_to_root(engine, parent);
        UiRmlRuntime runtime(engine, window, 640, 480);
        const auto inspect = [&](float brightness, float sigma, float blue, float alpha) {
            const auto& frame = record_ui_rml_frame(runtime, 640, 480);
            assert(frame.composites.size() == 1);
            const auto& filters = frame.composites[0].filters;
            assert(filters.size() == 4);
            assert(std::abs(filters[0].matrix[0] - brightness) < .0001f);
            assert(std::abs(filters[1].sigma - sigma) < .0001f);
            assert(std::abs(filters[1].color[2] - blue) < .005f);
            assert(filters[1].color == filters[2].color);
            assert(std::abs(filters[3].color[3] - alpha) < .005f);
        };
        inspect(.8f, 2, 192.f / 255, .2f);
        ui_set_style_property(engine, parent, "--Tone", ".8");
        ui_set_style_property(engine, parent, "color", "#40c080");
        update_ui_rml_runtime(runtime, 640, 480);
        inspect(.6f, 4, 128.f / 255, .4f);
        ui_set_style_property(engine, child, "filter", "brightness(calc(1 - var(--Tone) * .25))");
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& changed = record_ui_rml_frame(runtime, 640, 480);
        assert(changed.composites.size() == 1 && changed.composites[0].filters.size() == 1);
        assert(std::abs(changed.composites[0].filters[0].matrix[0] - .8f) < .0001f);
        ui_remove_style_property(engine, child, "filter");
        update_ui_rml_runtime(runtime, 640, 480);
        inspect(.6f, 4, 128.f / 255, .4f);
        ui_set_style_property(engine, child, "filter",
                              "drop-shadow(0 0 rgba(255,0,0,calc(var(--Tone) * 2)))");
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& opaque = record_ui_rml_frame(runtime, 640, 480);
        assert(opaque.composites[0].filters[0].color[3] == 1);
        ui_set_style_property(engine, parent, "--Radius", "3px");
        ui_set_style_property(engine, child, "filter", "blur(calc(var(--Radius) * 2))");
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& radius = record_ui_rml_frame(runtime, 640, 480);
        assert(radius.composites[0].filters[0].sigma == 6);
    }
    {
        // A transition interpolates filter lists function by function (Filter Effects 1 §11.1):
        // one a list lacks starts from, or returns to, its initial value for interpolation.
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_append_to_root(engine, sheet);
        ui_add_class_style(engine, sheet, "eased",
                           "width:40px;height:30px;background:white;"
                           "transition:filter 100ms linear;");
        ui_add_class_style(engine, sheet, "lifted", "filter:brightness(1.5);");
        const auto child = ui_create_element(engine, "div");
        ui_set_attribute(engine, child, "class", "eased");
        ui_append_to_root(engine, child);
        UiRmlRuntime runtime(engine, window, 640, 480);
        const auto at = [&](double milliseconds) {
            fixture_time = milliseconds;
            update_ui_rml_runtime(runtime, 640, 480);
            const auto& frame = record_ui_rml_frame(runtime, 640, 480);
            return frame.composites.empty() ? std::vector<UiFilter>{} : frame.composites[0].filters;
        };
        const auto color = [](const UiFilter& filter, const char* name, float amount) {
            const auto expected = color_ui_filter(name, amount);
            for (std::size_t i = 0; i < expected.matrix.size(); ++i)
                if (std::abs(filter.matrix[i] - expected.matrix[i]) > .0001f ||
                    (i < 4 && std::abs(filter.offset[i] - expected.offset[i]) > .0001f))
                    return false;
            return filter.kind == UiFilterKind::Color;
        };
        at(1000);
        // A hover-like rule adds a function the base lacks, then removes it.
        ui_set_attribute(engine, child, "class", "eased lifted");
        at(1000);
        auto filters = at(1025);
        assert(filters.size() == 1 && color(filters[0], "brightness", 1.125f));
        filters = at(1100);
        assert(filters.size() == 1 && color(filters[0], "brightness", 1.5f));
        ui_set_attribute(engine, child, "class", "eased");
        at(1100);
        filters = at(1175);
        assert(filters.size() == 1 && color(filters[0], "brightness", 1.125f));
        assert(at(1200).empty());
        // A shorter list is padded with the longer one's initial values.
        ui_set_style_property(engine, child, "filter", "grayscale(.4) sepia(80%)");
        at(1200);
        filters = at(1250);
        assert(filters.size() == 2 && color(filters[0], "grayscale", .2f) &&
               color(filters[1], "sepia", .4f));
        at(1300);
        ui_set_style_property(engine, child, "filter", "grayscale(.2)");
        at(1300);
        filters = at(1350);
        assert(filters.size() == 2 && color(filters[0], "grayscale", .3f) &&
               color(filters[1], "sepia", .4f));
        // Lists of different functions swap discretely, half-way.
        at(1400);
        ui_set_style_property(engine, child, "filter", "contrast(2)");
        at(1400);
        filters = at(1425);
        assert(filters.size() == 1 && color(filters[0], "grayscale", .2f));
        filters = at(1475);
        assert(filters.size() == 1 && color(filters[0], "contrast", 2));
        at(1500);
        ui_set_style_property(engine, child, "filter", "none");
        at(1500);
        filters = at(1550);
        assert(filters.size() == 1 && color(filters[0], "contrast", 1.5f));
        // Angles and lengths interpolate in the pinned instancers' units.
        at(1600);
        ui_set_style_property(engine, child, "filter", "hue-rotate(90deg) blur(4px)");
        at(1600);
        filters = at(1650);
        assert(filters.size() == 2 &&
               color(filters[0], "hue-rotate", std::numbers::pi_v<float> / 4) &&
               filters[1].kind == UiFilterKind::Blur && std::abs(filters[1].sigma - 2) < .0001f);
        at(1700);
        ui_set_style_property(engine, child, "filter", "none");
        at(1700);
        at(1750);
        assert(at(1800).empty());
        // A shadow a list lacks starts from the pinned default: transparent, zero lengths.
        ui_set_style_property(engine, child, "filter", "drop-shadow(2px 4px 3px red)");
        at(1800);
        filters = at(1825);
        assert(filters.size() == 1 && filters[0].kind == UiFilterKind::DropShadow);
        assert(std::abs(filters[0].offset_x - .5f) < .001f &&
               std::abs(filters[0].offset_y - 1.f) < .001f &&
               std::abs(filters[0].sigma - .75f) < .001f);
        assert(std::abs(filters[0].color[3] - .25f) < .005f &&
               filters[0].color[0] == filters[0].color[3]);
        filters = at(1900);
        assert(filters.size() == 1 && filters[0].offset_x == 2 && filters[0].offset_y == 4 &&
               filters[0].sigma == 3 && filters[0].color[0] == 1);
        // An easing that overshoots below zero clamps amounts to their range.
        ui_set_style_property(engine, child, "filter", "none");
        at(1900);
        at(2000);
        ui_set_attribute(engine, child, "class", "eased springy");
        ui_add_class_style(engine, sheet, "springy",
                           "transition:filter 100ms cubic-bezier(.5,-1,.5,1);");
        at(2000);
        ui_set_style_property(engine, child, "filter", "grayscale(.4) blur(4px)");
        at(2000);
        filters = at(2010);
        assert(filters.size() == 2 && color(filters[0], "grayscale", 0) && filters[1].sigma == 0);
        at(2100);
        ui_set_style_property(engine, child, "filter", "none");
        at(2100);
        at(2200);
        ui_set_style_property(engine, child, "filter", "drop-shadow(3px 4px 6px blue)");
        at(2200);
        filters = at(2210);
        assert(filters.size() == 1 && filters[0].sigma == 0 && filters[0].offset_x < 0);
    }
    {
        // An extra shadow fades in and out without changing the persistent shadow. Its
        // omitted color follows the element, not the other element sharing the same keys.
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_append_to_root(engine, sheet);
        ui_set_style_keyframes(
            engine, sheet,
            "@keyframes shade{0%,100%{filter:drop-shadow(1px 2px 3px black);}"
            "50%{filter:drop-shadow(1px 2px 3px black) drop-shadow(-8px 0 4px);}}");
        ui_add_class_style(
            engine, sheet, "shade",
            "width:40px;height:30px;background:white;animation:shade 400ms linear infinite;");
        fixture_time = 2300;
        for (const char* color : {"red", "blue"}) {
            const auto panel = ui_create_element(engine, "div");
            ui_set_attribute(engine, panel, "class", "shade");
            ui_set_style_property(engine, panel, "color", color);
            ui_append_to_root(engine, panel);
        }
        UiRmlRuntime runtime(engine, window, 640, 480);
        update_ui_rml_runtime(runtime, 640, 480);
        for (int step = 1; step <= 9; ++step) {
            fixture_time = 2300 + step * 50;
            update_ui_rml_runtime(runtime, 640, 480);
            const auto& frame = record_ui_rml_frame(runtime, 640, 480);
            assert(frame.composites.size() == 2);
            const float amount = 1.f - std::abs(step % 8 - 4) / 4.f;
            for (std::size_t i = 0; i < frame.composites.size(); ++i) {
                const auto& shadows = frame.composites[i].filters;
                assert(!shadows.empty() && shadows[0].sigma == 3 && shadows[0].color[3] == 1);
                if (amount == 0 && shadows.size() == 1)
                    continue;
                assert(shadows.size() == 2);
                const auto& shadow = shadows[1];
                assert(std::abs(shadow.sigma - amount * 4) < .001f);
                assert(std::abs(shadow.offset_x + amount * 8) < .001f);
                assert(std::abs(shadow.color[3] - amount) < .005f);
                assert(shadow.color[i * 2] == shadow.color[3] && shadow.color[2 - i * 2] == 0);
            }
        }
    }
    {
        // Resolving an unchanged variable filter on a class change must not start
        // a transition that masks the keyframes on the same property.
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_append_to_root(engine, sheet);
        ui_add_class_style(engine, sheet, "base",
                           "width:40px;height:30px;background:white;--level:1;"
                           "filter:brightness(var(--level));transition:filter 500ms ease;");
        ui_set_style_keyframes(engine, sheet,
                               "@keyframes pulse{0%,100%{bbl-transform:translateX(0px);}"
                               "25%,50%{bbl-transform:translateX(4px);filter:hue-rotate(-60deg) "
                               "saturate(2) brightness(1.2);}}");
        ui_add_class_style(engine, sheet, "pulse", "animation:pulse 400ms linear;");
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "class", "base");
        ui_append_to_root(engine, panel);
        UiRmlRuntime runtime(engine, window, 640, 480);
        const auto sample = [&](double time) {
            fixture_time = time;
            update_ui_rml_runtime(runtime, 640, 480);
            const auto& frame = record_ui_rml_frame(runtime, 640, 480);
            return frame.composites.empty() ? std::vector<UiFilter>{} : frame.composites[0].filters;
        };
        sample(3000);
        ui_set_class(engine, panel, "pulse", true);
        sample(3000);
        sample(3050);
        sample(3100);
        const auto peak = sample(3150);
        assert(peak.size() == 3);
        assert(std::abs(peak[2].matrix[0] - 1.2f) < .001f);
        for (int time = 3200; time <= 3400; time += 50)
            sample(time);
        const auto settled = sample(3450);
        assert(settled.size() == 1 && settled[0].matrix[0] == 1);
        // A different argument of the same filter still starts a transition.
        ui_set_class(engine, panel, "pulse", false);
        sample(3500);
        ui_set_style_property(engine, panel, "filter", "brightness(2)");
        sample(3500);
        const auto changing = sample(3550);
        assert(changing.size() == 1 && changing[0].matrix[0] > 1 && changing[0].matrix[0] < 2);
    }
    for (const auto& [filter, variable, error_text] :
         std::vector<std::tuple<std::string, std::string, std::string>>{
             {"blur(var(--Unsafe))", "2em", "filter unit"},
             {"drop-shadow(var(--Unsafe) 0)", "-2em", "filter unit"},
             {"brightness(var(--Unsafe))", "2px", "filter arguments"},
             {"blur(var(--Unsafe))", "2", "filter arguments"},
             {"brightness(calc(var(--Unsafe) + 1))", "2px", "CSS math"},
         }) {
        Engine engine;
        const auto child = ui_create_element(engine, "div");
        ui_set_attribute(engine, child, "style", "width:40px;height:30px;background:white;");
        ui_append_to_root(engine, child);
        UiRmlRuntime runtime(engine, window, 640, 480);
        ui_set_style_property(engine, child, "filter", filter);
        ui_set_style_property(engine, child, "--Unsafe", variable);
        bool refused = false;
        try {
            update_ui_rml_runtime(runtime, 640, 480);
            static_cast<void>(record_ui_rml_frame(runtime, 640, 480));
        } catch (const std::runtime_error& error) {
            refused = std::string(error.what()).find(error_text) != std::string::npos;
        }
        assert(refused);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
