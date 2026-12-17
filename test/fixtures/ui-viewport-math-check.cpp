#include "pal_ui_rml.cpp"
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) { throw std::runtime_error("Unexpected asset read"); }
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto expect_near = [](float actual, float expected) {
        if (std::abs(actual - expected) > .1f) {
            std::fprintf(stderr, "Viewport layout %.3f expected %.3f\n", actual, expected);
            throw std::runtime_error("Viewport layout mismatch");
        }
    };
    assert(pal::rml_css_length_math("width:min(310px,calc(100vw - 36px));height:calc(100vh - 36px)",
                                    1280, 720) == "width:310.000000px;height:684.000000px");
    assert(pal::rml_css_length_math("width:clamp(20px,calc(25vw * 2),500px)", 800, 600) ==
           "width:400.000000px");
    // A percentage of a layout length folds to RmlUi's canonical form, with lengths added and
    // min()/max()/clamp() bounds of the same form.
    assert(pal::rml_css_length_math("width:calc(100% - 20px)", 800, 600) ==
           "width:bbl-calc(100.000000 -20.000000)");
    assert(pal::rml_css_length_math("max-width:min(260px,100%)", 800, 600) ==
           "max-width:bbl-calc(100.000000 0.000000 upper 0.000000 260.000000)");
    assert(pal::rml_css_length_math("top:calc(2 * (25% + 1.5px) + 1vw)", 800, 600) ==
           "top:bbl-calc(50.000000 11.000000)");
    assert(pal::rml_css_length_math("width:clamp(10px,50%,calc(100% - 4px))", 800, 600) ==
           "width:bbl-calc(50.000000 0.000000 lower 0.000000 10.000000 upper 100.000000 "
           "-4.000000)");
    assert(pal::rml_css_length_math("left:calc(-1 * min(50%, 20px))", 800, 600) ==
           "left:bbl-calc(-50.000000 -0.000000 lower -0.000000 -20.000000)");
    // Bare viewport extremes resolve here (RmlUi has no vmin/vmax); vw/vh stay native.
    assert(pal::rml_css_length_math("box-shadow:0 0 0 160vmax red", 1280, 720) ==
           "box-shadow:0 0 0 2048.000000px red");
    assert(pal::rml_css_length_math("width:10VMIN;margin:-2svmin 10vw", 1280, 720) ==
           "width:72.000000px;margin:-14.400000px 10vw");
    assert(pal::rml_css_length_math("animation-name:a1vmin;--n2vmax:0", 1280, 720) ==
           "animation-name:a1vmin;--n2vmax:0");
    // A custom property's percentage is one of the length its substitution lands in.
    assert(pal::rml_css_length_math("--inset:calc(100% - 4px)", 800, 600) ==
           "--inset:calc(100% - 4px)");
    // Percentage math in transform-origin stays intact for sync_transform_origins() to resolve.
    assert(pal::rml_css_length_math("transform-origin:calc(100% - 30px) 0", 800, 600) ==
           "transform-origin:calc(100% - 30px) 0");
    for (const char* style :
         {"letter-spacing:calc(100% - 30px)", "width:min(10px,50%,calc(100% - 4px))",
          "width:max(1px,min(50%,20px))", "width:calc(50% * 50%)"}) {
        bool refused = false;
        try {
            static_cast<void>(pal::rml_css_length_math(style, 800, 600));
        } catch (const std::runtime_error&) {
            refused = true;
        }
        assert(refused);
    }
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Viewport math", 1280, 720, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "class", "panel");
        const auto sheet = ui_create_element(engine, "style");
        ui_add_class_style(
            engine, sheet, "panel",
            "position:absolute;top:18px;right:18px;width:min(310px,calc(100vw - 36px));max-height:calc(100vh - 36px);padding:14px;border:1px solid #ffffff;overflow-y:auto;pointer-events:auto;");
        ui_append_to_root(engine, sheet);
        const auto content = ui_create_element(engine, "div");
        ui_set_attribute(engine, content, "style", "height:2000px;");
        ui_append_child(engine, panel, content);
        ui_append_to_root(engine, panel);
        // Percentages of the containing block inside CSS math, resolved at layout.
        const auto box = ui_create_element(engine, "div");
        ui_set_attribute(engine, box, "style",
                         "position:absolute;left:0;top:0;width:400px;height:100px;");
        const auto fill = ui_create_element(engine, "div");
        ui_set_attribute(engine, fill, "style", "height:10px;width:calc(100% - 20px);");
        const auto capped = ui_create_element(engine, "div");
        ui_set_attribute(engine, capped, "class", "capped");
        ui_add_class_style(engine, sheet, "capped", "height:10px;width:min(260px,100%);");
        const auto centred = ui_create_element(engine, "div");
        ui_set_attribute(engine, centred, "style",
                         "position:absolute;top:0;width:64px;height:10px;left:calc(50% - 32px);");
        for (const auto child : {fill, capped, centred})
            ui_append_child(engine, box, child);
        ui_append_to_root(engine, box);
        pal::UiRmlRuntime runtime(engine, window, 1280, 720);
        const auto width_of = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value)
                .element->GetBox()
                .GetSize(Rml::BoxArea::Border)
                .x;
        };
        const auto left_of = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value)
                .element->GetAbsoluteOffset(Rml::BoxArea::Border)
                .x;
        };
        expect_near(width_of(fill), 380);
        expect_near(width_of(capped), 260);
        expect_near(left_of(centred) - left_of(box), 168);
        ui_set_style_property(engine, box, "width", "200px");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        expect_near(width_of(fill), 180);
        expect_near(width_of(capped), 200);
        expect_near(left_of(centred) - left_of(box), 68);
        auto* raw = runtime.projected_elements.at(panel.value).element;
        auto* child = runtime.projected_elements.at(content.value).element;
        expect_near(raw->GetBox().GetSize(Rml::BoxArea::Border).x, 340);
        expect_near(raw->GetBox().GetSize(Rml::BoxArea::Border).y, 714);
        expect_near(raw->GetAbsoluteOffset(Rml::BoxArea::Border).x, 922);
        const auto* scrollbar = raw->GetElementScroll()->GetScrollbar(Rml::ElementScroll::VERTICAL);
        assert(scrollbar && scrollbar->IsVisible());
        expect_near(child->GetBox().GetSize().x, 295);
        runtime.context->SetDefaultScrollBehavior(Rml::ScrollBehavior::Instant, 1);
        runtime.context->ProcessMouseMove(950, 100, 0);
        runtime.context->ProcessMouseWheel({0, 1}, 0);
        assert(raw->GetScrollTop() > 0);
        pal::update_ui_rml_runtime(runtime, 320, 240);
        expect_near(raw->GetBox().GetSize(Rml::BoxArea::Border).x, 314);
        expect_near(raw->GetBox().GetSize(Rml::BoxArea::Border).y, 234);
        expect_near(raw->GetAbsoluteOffset(Rml::BoxArea::Border).x, -12);
        ui_set_style_property(engine, panel, "width", "min(600px,calc(50vw - 16px))");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        expect_near(raw->GetBox().GetSize(Rml::BoxArea::Border).x, 174);
        pal::update_ui_rml_runtime(runtime, 800, 600);
        expect_near(raw->GetBox().GetSize(Rml::BoxArea::Border).x, 414);
        ui_remove_style_property(engine, panel, "width");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        expect_near(raw->GetBox().GetSize(Rml::BoxArea::Border).x, 340);
        assert(runtime.projected_elements.at(panel.value).element == raw);
        // CSS transform on a container propagates to descendant getBoundingClientRect() boxes.
        const auto rail = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, rail, "style",
            "position:fixed;right:20px;top:50%;width:24px;height:200px;transform:translateY(-50%);");
        const auto track = ui_create_element(engine, "div");
        ui_set_attribute(engine, track, "style", "width:10px;height:200px;");
        ui_append_child(engine, rail, track);
        ui_append_to_root(engine, rail);
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        const auto track_rect = ui_get_client_rect(engine, track);
        expect_near(static_cast<float>(track_rect.top), 260.f);
        expect_near(static_cast<float>(track_rect.height), 200.f);

        // Insets resolve to layout units before opposing edges size the box and before
        // transforms. The sign matters: a negative fraction truncates toward zero.
        const auto anchor = ui_create_element(engine, "div");
        ui_set_attribute(engine, anchor, "style",
                         "position:absolute;left:200px;top:120px;width:117px;height:85px;"
                         "transform-origin:0 0;transform:scale(.5);");
        const auto inset = ui_create_element(engine, "div");
        ui_append_child(engine, anchor, inset);
        ui_append_to_root(engine, anchor);
        ui_set_attribute(engine, inset, "style",
                         "position:absolute;left:-37.2px;right:4.2px;top:3.8px;bottom:7.8px;");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        const auto fitted = ui_get_client_rect(engine, inset);
        assert(fitted.left == 181.40625 && fitted.top == 121.8984375);
        assert(fitted.bounding_width == 75 && fitted.bounding_height == 36.703125);
        ui_set_attribute(engine, inset, "style",
                         "position:relative;right:33.3%;bottom:-1.2px;width:24px;height:10px;");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        const auto shifted = ui_get_client_rect(engine, inset);
        assert(shifted.left == 180.5234375 && shifted.top == 120.59375);
        // An old relative inset must not be added to a new out-of-flow position.
        for (const char* position : {"absolute", "fixed"}) {
            ui_set_attribute(engine, inset, "style",
                             std::string("position:") + position +
                                 ";left:4px;top:8px;width:24px;height:10px;");
            pal::update_ui_rml_runtime(runtime, 1280, 720);
            const auto placed = ui_get_client_rect(engine, inset);
            assert(placed.left == 202 && placed.top == 124);
            ui_set_attribute(engine, inset, "style",
                             "position:relative;right:33.3%;bottom:-1.2px;width:24px;height:10px;");
            pal::update_ui_rml_runtime(runtime, 1280, 720);
            const auto restored = ui_get_client_rect(engine, inset);
            assert(restored.left == shifted.left && restored.top == shifted.top);
        }
        // A transformed client rectangle is rounded in each local coordinate
        // space. Combining the ancestor translation first shifts the right edge.
        ui_set_attribute(
            engine, anchor, "style",
            "position:absolute;left:89.375px;top:89.375px;"
            "width:101.375px;height:101.375px;transform-origin:0 0;transform:scale(.66)");
        ui_set_attribute(engine, inset, "style",
                         "position:absolute;left:-40.875px;top:-40.875px;"
                         "width:223.984375px;height:223.984375px");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        const auto local = ui_get_client_rect(engine, inset);
        assert(local.left == 62.397499084472656 && local.bounding_width == 147.8297119140625);
        assert(local.top == local.left && local.bounding_height == local.bounding_width);
        assert(local.offset_width == 223.984375);
        ui_set_style_property(engine, anchor, "transform-origin", "50% 50%");
        ui_set_attribute(engine, inset, "style",
                         "position:absolute;left:-129.546875px;top:-129.546875px;"
                         "width:3.953125px;height:3.953125px");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        const auto centered = ui_get_client_rect(engine, inset);
        assert(centered.left == 21.107810974121094 &&
               centered.bounding_width == 2.6090621948242188);
        assert(centered.top == centered.left &&
               centered.bounding_height == centered.bounding_width);
        ui_remove(engine, anchor);

        // Identical inline declarations share projection, but not across viewport changes.
        ui_set_attribute(engine, track, "style", "width:calc(10vw - 2px);height:200px;");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        expect_near(static_cast<float>(ui_get_client_rect(engine, track).offset_width), 126.f);
        pal::update_ui_rml_runtime(runtime, 800, 600);
        expect_near(static_cast<float>(ui_get_client_rect(engine, track).offset_width), 78.f);
        ui_set_attribute(engine, track, "style", "width:10px;height:200px;");

        // A transformed ancestor changes the visual border box, not the layout dimensions.
        ui_set_style_property(engine, rail, "transform", "scale(0.5)");
        ui_set_style_property(engine, track, "border", "2px solid red");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        const auto scaled = ui_get_client_rect(engine, track);
        expect_near(static_cast<float>(scaled.offset_width), 14.f);
        expect_near(static_cast<float>(scaled.offset_height), 204.f);
        expect_near(static_cast<float>(scaled.width), 10.f);
        expect_near(static_cast<float>(scaled.height), 200.f);
        expect_near(static_cast<float>(scaled.bounding_width), 7.f);
        expect_near(static_cast<float>(scaled.bounding_height), 102.f);
        ui_set_style_property(engine, rail, "transform", "rotate(90deg)");
        pal::update_ui_rml_runtime(runtime, 1280, 720);
        const auto rotated = ui_get_client_rect(engine, track);
        expect_near(static_cast<float>(rotated.bounding_width), 204.f);
        expect_near(static_cast<float>(rotated.bounding_height), 14.f);
    }
    {
        // A child can precede its transformed ancestor in the measurement walk.
        // Siblings share the current transform, never the previous layout's.
        Engine engine;
        const auto first = ui_create_element(engine, "div");
        const auto parent = ui_create_element(engine, "div");
        const auto last = ui_create_element(engine, "div");
        ui_set_attribute(engine, parent, "style",
                         "position:absolute;left:100px;top:200px;width:160px;height:80px;"
                         "transform-origin:0 0;transform:scale(.5)");
        for (auto child : {first, last}) {
            ui_set_attribute(engine, child, "style",
                             "position:absolute;top:10px;width:32px;height:16px;");
            ui_append_child(engine, parent, child);
        }
        ui_set_style_property(engine, first, "left", "20px");
        ui_set_style_property(engine, last, "left", "80px");
        ui_append_to_root(engine, parent);
        pal::UiRmlRuntime runtime(engine, window, 1280, 720);
        const auto check = [&](double scale) {
            pal::update_ui_rml_runtime(runtime, 1280, 720);
            const auto a = ui_get_client_rect(engine, first);
            const auto b = ui_get_client_rect(engine, last);
            assert(a.left == 100 + 20 * scale && b.left == 100 + 80 * scale);
            assert(a.top == 200 + 10 * scale && b.top == a.top);
            assert(a.bounding_width == 32 * scale && b.bounding_width == a.bounding_width);
        };
        check(.5);
        ui_set_style_property(engine, parent, "transform", "scale(.75)");
        check(.75);
        ui_set_style_property(engine, parent, "transform", "none");
        check(1);
        ui_set_style_property(engine, parent, "transform", "scale(.5)");
        check(.5);
    }
    {
        Engine engine;
        const auto wrapper = ui_create_element(engine, "div");
        ui_set_attribute(engine, wrapper, "style",
                         "position:absolute;left:40px;top:15px;width:200px;height:120px;");
        ui_append_to_root(engine, wrapper);
        const auto pin = ui_create_element(engine, "div");
        ui_set_attribute(engine, pin, "style",
                         "position:fixed;right:11px;bottom:14px;width:17px;height:16px;");
        ui_append_child(engine, wrapper, pin);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto check = [&](int width, int height, float left, float top) {
            pal::update_ui_rml_runtime(runtime, width, height);
            const auto rect = ui_get_client_rect(engine, pin);
            expect_near(static_cast<float>(rect.left), left);
            expect_near(static_cast<float>(rect.top), top);
        };
        // A positioned wrapper alone is not the fixed child's containing block.
        check(640, 480, 612, 450);
        check(800, 600, 772, 570);
        ui_set_style_property(engine, wrapper, "transform", "translateX(0px)");
        check(800, 600, 212, 105);
        static_cast<void>(ui_remove_style_property(engine, wrapper, "transform"));
        check(800, 600, 772, 570);

        ui_set_style_property(engine, wrapper, "overflow", "auto");
        const auto filler = ui_create_element(engine, "div");
        ui_set_attribute(engine, filler, "style", "height:600px;");
        ui_append_child(engine, wrapper, filler);
        ui_set_attribute(
            engine, pin, "style",
            "position:fixed;left:11px;top:14px;width:17px;height:16px;pointer-events:auto;background:red;");
        const auto scroll = [&](float offset, float x, float y, bool hit) {
            pal::update_ui_rml_runtime(runtime, 800, 600);
            auto* parent = runtime.projected_elements.at(wrapper.value).element;
            auto* child = runtime.projected_elements.at(pin.value).element;
            parent->SetScrollTop(offset);
            expect_near(parent->GetScrollTop(), offset);
            const auto position = child->GetAbsoluteOffset(Rml::BoxArea::Border);
            expect_near(position.x, x);
            expect_near(position.y, y);
            assert((runtime.context->GetElementAtPoint(position + Rml::Vector2f{4, 4}) == child) ==
                   hit);
        };
        scroll(20, 11, 14, true);
        ui_set_style_property(engine, wrapper, "transform", "translateX(0px)");
        scroll(0, 51, 29, true);
        scroll(20, 51, 9, false);
        static_cast<void>(ui_remove_style_property(engine, wrapper, "transform"));
        scroll(20, 11, 14, true);
        ui_set_style_property(engine, wrapper, "will-change", "opacity, transform");
        scroll(0, 51, 29, true);
        ui_set_style_property(engine, wrapper, "will-change", "position");
        scroll(0, 11, 14, true);
        ui_set_style_property(engine, wrapper, "will-change", "filter");
        scroll(0, 51, 29, true);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "Viewport math fixture: %s\n", error.what());
    return 1;
}
