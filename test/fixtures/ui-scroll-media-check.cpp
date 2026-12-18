#include "pal_ui_rml.cpp"

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double fixture_time_ms = 0;
double performance_milliseconds() { return fixture_time_ms; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool pass, const char* message) {
        if (!pass)
            throw std::runtime_error(message);
    };
    const auto expectNear = [&](float actual, float expected, const char* message) {
        if (std::abs(actual - expected) > 0.1f) {
            std::fprintf(stderr, "%s: %.3f != %.3f\n", message, actual, expected);
            check(false, message);
        }
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    auto* window = SDL_CreateWindow("Scroll and media fixture", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        Engine engine;
        const auto add = [&](const char* style, UiElementHandle parent = UiElementHandle{}) {
            auto value = ui_create_element(engine, "div");
            ui_set_attribute(engine, value, "style", style);
            if (parent.value == invalid_handle)
                ui_append_to_root(engine, value);
            else
                ui_append_child(engine, parent, value);
            return value;
        };
        const auto panel = add(
            "position:absolute;left:20px;top:20px;width:120px;height:100px;display:flex;align-content:start;");
        ui_set_attribute(engine, panel, "class", "panel");
        add("width:70px;height:20px;flex-shrink:0;", panel);
        const auto second = add("width:70px;height:20px;flex-shrink:0;", panel);
        const auto outer = add(
            "position:absolute;left:200px;top:20px;width:100px;height:100px;overflow:auto;pointer-events:auto;");
        const auto inner = add("width:80px;height:60px;overflow:auto;", outer);
        const auto leaf = add("width:20px;height:20px;overscroll-behavior:none;", inner);
        add("width:300px;height:300px;", outer);
        const auto gutter = add(
            "position:absolute;left:400px;top:20px;width:100px;height:80px;overflow-y:auto;scrollbar-gutter:stable;scrollbar-width:thin;");
        const auto gutter_content = add("height:20px;", gutter);
        const auto sheet = ui_create_element(engine, "style");
        ui_append_to_root(engine, sheet);
        ui_add_class_style(engine, sheet, "panel", "flex-wrap:nowrap;background-color:green;");
        ui_add_style_rule(
            engine, sheet,
            {.primary = "panel",
             .style = "flex-wrap:wrap;margin-left:14px;text-align:right;background-color:red;",
             .viewport = {.max_width = 480}});
        const auto band = add("position:absolute;left:20px;top:200px;height:10px;");
        ui_set_attribute(engine, band, "class", "band");
        ui_add_class_style(engine, sheet, "band", "width:10px;");
        ui_add_style_rule(engine, sheet,
                          {.primary = "band",
                           .style = "width:30px;",
                           .viewport = {.min_width = 500, .max_height = 500, .min_height = 300}});
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto update = [&](int width = 640, int height = 480) {
            pal::fixture_time_ms += 100;
            pal::update_ui_rml_runtime(runtime, width, height);
        };
        update();
        const auto raw = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value).element;
        };
        expectNear(raw(second)->GetAbsoluteOffset().y, 20, "wide viewport stays on one flex line");
        update(400);
        expectNear(raw(second)->GetAbsoluteOffset().y, 40,
                   "media flex-wrap creates the second line");
        expectNear(raw(panel)->GetAbsoluteOffset().x, 34, "media physical margin applies");
        check(raw(panel)->GetComputedValues().text_align() == Rml::Style::TextAlign::Right,
              "media text alignment applies");
        check(raw(panel)->GetProperty(Rml::PropertyId::BackgroundColor)->Get<Rml::Colourb>().red ==
                  255,
              "media paint applies");
        // Each width and height bound is inclusive and all of them must hold.
        const auto band_width = [&](int width, int height) {
            update(width, height);
            return raw(band)->GetBox().GetSize().x;
        };
        expectNear(band_width(640, 480), 30, "viewport inside every bound");
        expectNear(band_width(500, 500), 30, "bounds are inclusive");
        expectNear(band_width(499, 480), 10, "min-width excludes a narrower viewport");
        expectNear(band_width(640, 501), 10, "max-height excludes a taller viewport");
        expectNear(band_width(640, 299), 10, "min-height excludes a shorter viewport");
        update();
        expectNear(raw(panel)->GetAbsoluteOffset().x, 20, "wide viewport removes media margin");
        expectNear(raw(second)->GetAbsoluteOffset().y, 20, "wide viewport removes media wrapping");
        update(400);
        ui_remove(engine, sheet);
        update(400);
        expectNear(raw(panel)->GetAbsoluteOffset().x, 20,
                   "sheet removal restores layout inside the query");

        auto* raw_outer = raw(outer);
        auto* raw_inner = raw(inner);
        auto* raw_leaf = raw(leaf);
        Rml::Vector2f allowed;
        check(raw_leaf->GetClosestScrollableContainer({0, 1}, &allowed) == raw_outer,
              "visible leaf containment is ignored and auto passes a zero-extent scroller");
        ui_set_style_property(engine, inner, "overscroll-behavior-y", "contain");
        update();
        check(raw_leaf->GetClosestScrollableContainer({0, 1}, &allowed) == raw_inner &&
                  allowed.y == 0,
              "vertical containment consumes the empty scroller boundary");
        check(raw_leaf->GetClosestScrollableContainer({1, 1}, &allowed) == raw_outer &&
                  allowed == Rml::Vector2f(1, 0),
              "vertical containment preserves horizontal movement");
        runtime.context->SetDefaultScrollBehavior(Rml::ScrollBehavior::Instant, 1);
        runtime.context->ProcessMouseMove(205, 25, 0);
        runtime.context->ProcessMouseWheel(Rml::Vector2f{0, 1}, 0);
        expectNear(raw_outer->GetScrollTop(), 0, "contained wheel does not move the ancestor");
        runtime.context->ProcessMouseWheel(Rml::Vector2f{1, 1}, 0);
        check(raw_outer->GetScrollLeft() > 0, "other wheel axis scrolls");
        expectNear(raw_outer->GetScrollTop(), 0, "diagonal wheel retains vertical containment");
        raw_outer->SetScrollLeft(0);
        runtime.context->ProcessMouseMove(205, 25, 0);
        runtime.context->ProcessMouseButtonDown(2, 0);
        runtime.context->ProcessMouseMove(245, 65, 0);
        update();
        check(raw_outer->GetScrollLeft() > 0, "middle-button scrolling retains the allowed axis");
        expectNear(raw_outer->GetScrollTop(), 0,
                   "middle-button scrolling preserves axis containment");
        runtime.context->ProcessMouseButtonDown(2, 0);
        runtime.context->ProcessMouseButtonUp(2, 0);
        raw_outer->SetScrollLeft(0);
        runtime.context->ProcessTouchStart(Rml::TouchList{{1, {205, 25}}}, 0);
        pal::fixture_time_ms += 100;
        runtime.context->ProcessTouchMove(Rml::TouchList{{1, {195, 15}}}, 0);
        check(raw_outer->GetScrollLeft() > 0, "native touch scrolling retains the allowed axis");
        expectNear(raw_outer->GetScrollTop(), 0,
                   "native touch scrolling preserves axis containment");
        runtime.context->ProcessTouchEnd(Rml::TouchList{{1, {195, 15}}}, 0);
        update();
        expectNear(raw_outer->GetScrollTop(), 0, "touch inertia preserves axis containment");
        runtime.context->ProcessMouseWheel(Rml::Vector2f{0, 0}, 0);
        raw_outer->SetScrollLeft(0);
        ui_set_style_property(engine, inner, "overscroll-behavior", "none auto");
        update();
        check(raw_inner->GetComputedValues().overscroll_behavior_x() ==
                  Rml::Style::OverscrollBehavior::None,
              "shorthand first axis");
        check(raw_inner->GetComputedValues().overscroll_behavior_y() ==
                  Rml::Style::OverscrollBehavior::Auto,
              "shorthand second axis replaces earlier longhand");
        runtime.context->ProcessMouseMove(205, 25, 0);
        int outer_scroll_events = 0;
        double outer_scroll_top_at_event = 0.0;
        ui_on_event(engine, outer, "scroll", [&](const PlatformMouseEvent&) {
            ++outer_scroll_events;
            outer_scroll_top_at_event = ui_scroll_offset(engine, outer, false);
        });
        runtime.context->ProcessMouseWheel(Rml::Vector2f{0, 1}, 0);
        check(raw_outer->GetScrollTop() > 0, "auto restores ancestor wheel scrolling");
        update();
        check(outer_scroll_events > 0, "wheel scroll dispatches scroll event");
        expectNear(outer_scroll_top_at_event, raw_outer->GetScrollTop(),
                   "scroll listener observes updated scrollTop");
        // The SDL route uses the same CSS pixels as WheelEvent, including fractional and
        // horizontal movement. The pointer starts over the outer scroller.
        raw_outer->SetScrollTop(0);
        raw_outer->SetScrollLeft(0);
        update();
        SDL_Event wheel{};
        wheel.type = SDL_EVENT_MOUSE_WHEEL;
        wheel.wheel.mouse_x = 205;
        wheel.wheel.mouse_y = 95;
        wheel.wheel.y = -1;
        wheel.wheel.x = 0.5f;
        pal::handle_ui_rml_event(runtime, wheel);
        update();
        expectNear(raw_outer->GetScrollTop(), 100, "one wheel step in CSS pixels");
        expectNear(raw_outer->GetScrollLeft(), 50, "fractional horizontal wheel step");
        wheel.wheel.direction = SDL_MOUSEWHEEL_FLIPPED;
        pal::handle_ui_rml_event(runtime, wheel);
        update();
        expectNear(raw_outer->GetScrollTop(), 0, "flipped wheel reverses vertical movement");
        expectNear(raw_outer->GetScrollLeft(), 0, "flipped wheel reverses horizontal movement");
        ui_remove_style_property(engine, inner, "overscroll-behavior");
        update();
        check(raw_inner->GetComputedValues().overscroll_behavior_x() ==
                  Rml::Style::OverscrollBehavior::Auto,
              "shorthand removal restores both axes");

        // The target, its transformed clip and the outer scrollport use different coordinates.
        const auto viewport =
            add("position:absolute;left:40px;top:270px;width:120px;height:80px;overflow:hidden;");
        const auto clip =
            add("position:absolute;left:-200px;top:10px;width:100px;height:50px;overflow:hidden;"
                "transform-origin:0 0;transform:translateX(220px) scale(0.5);",
                viewport);
        const auto target =
            add("position:absolute;left:180px;top:0;width:140px;height:60px;pointer-events:auto;"
                "transform:translateX(-200px);",
                clip);
        add("position:absolute;left:180px;top:0;width:20px;height:20px;", viewport);
        update();
        const auto hits = [&](float x, float y) {
            return runtime.context->GetElementAtPoint({x, y}) == raw(target);
        };
        check(hits(65, 285), "visible child inside transformed and outer clips");
        check(!hits(55, 285) && !hits(112, 285), "transformed clip excludes both sides");
        raw(viewport)->SetScrollLeft(40);
        update();
        check(!hits(35, 285) && hits(45, 285), "outer clip after scrolling transformed child");
        ui_set_style_property(engine, clip, "border-radius", "16px");
        update();
        check(!hits(69, 281) && hits(65, 285), "rounded clip after projection");
        ui_set_style_property(engine, clip, "border-radius", "0");
        ui_set_style_property(engine, clip, "transform", "translateX(220px) scale(1.25)");
        update();
        check(hits(144, 285) && !hits(145, 285), "scaled clip excludes its exact far edge");
        raw(viewport)->SetScrollLeft(0);
        ui_set_style_property(engine, clip, "overflow", "visible");
        ui_set_style_property(engine, clip, "transform", "translateX(220px) scale(0.5)");
        ui_set_style_property(engine, target, "transform", "translateX(-200px) scale(0.75)");
        update();
        check(!hits(57, 285) && hits(58, 285), "pixel overlaps fractional near edge");
        ui_remove(engine, viewport);
        update();

        // Enabling an internal scrollbar must not override its owner's inherited visibility.
        const auto behind = add("position:absolute;left:300px;top:270px;width:120px;height:120px;"
                                "pointer-events:auto;");
        const auto overlay = add("position:absolute;left:300px;top:270px;visibility:hidden;");
        const auto scroller =
            add("width:120px;height:120px;overflow:auto;pointer-events:auto;", overlay);
        add("width:300px;height:300px;", scroller);
        const auto check_scroll_hits = [&](bool visible) {
            update();
            for (const auto point :
                 {Rml::Vector2f{412, 300}, Rml::Vector2f{330, 382}, Rml::Vector2f{412, 382}}) {
                auto* hit = runtime.context->GetElementAtPoint(point);
                if (!visible) {
                    check(hit == raw(behind), "hidden scrollbar intercepted input");
                    continue;
                }
                while (hit && hit->GetParentNode() != raw(scroller))
                    hit = hit->GetParentNode();
                check(hit && hit->GetTagName().starts_with("scrollbar"),
                      "visible scroll control lost input");
            }
        };
        check_scroll_hits(false);
        ui_set_style_property(engine, overlay, "visibility", "visible");
        check_scroll_hits(true);
        ui_set_style_property(engine, scroller, "scrollbar-gutter", "stable");
        check_scroll_hits(true);
        ui_set_style_property(engine, overlay, "visibility", "hidden");
        check_scroll_hits(false);
        ui_remove(engine, overlay);
        ui_remove(engine, behind);

        // A thin scrollbar still has line buttons. Paging advances seven
        // eighths of the scrollport, and the thumb runs between the buttons.
        for (const bool vertical : {false, true}) {
            const auto view = add(
                vertical
                    ? "position:absolute;left:0;top:0;width:48px;height:160px;overflow-y:scroll;scrollbar-width:thin;pointer-events:auto;z-index:10;"
                    : "position:absolute;left:0;top:0;width:160px;height:48px;overflow-x:scroll;scrollbar-width:thin;pointer-events:auto;z-index:10;");
            add(vertical ? "width:20px;height:320px;" : "width:320px;height:20px;", view);
            update();
            const auto move = [&](int pos) {
                runtime.context->ProcessMouseMove(vertical ? 43 : pos, vertical ? pos : 43, 0);
                update();
            };
            const auto position = [&]() {
                return vertical ? raw(view)->GetScrollTop() : raw(view)->GetScrollLeft();
            };
            const auto press = [&](int pos, float expected) {
                move(pos);
                runtime.context->ProcessMouseButtonDown(0, 0);
                update();
                expectNear(position(), expected, "scroll button or track distance");
                runtime.context->ProcessMouseButtonUp(0, 0);
                update();
                expectNear(position(), expected, "scroll release must not repeat the press");
            };
            press(155, 40);
            press(5, 0);
            move(16);
            runtime.context->ProcessMouseButtonDown(0, 0);
            move(26);
            runtime.context->ProcessMouseButtonUp(0, 0);
            expectNear(position(), 24, "thumb displacement on the thin track");
            press(5, 0);
            press(112, 140);
            ui_remove(engine, view);
            update();
        }

        const auto cards = add("position:absolute;left:480px;top:120px;width:140px;height:340px;"
                               "overflow:auto;padding-top:2px;scroll-padding-top:2px;"
                               "scroll-snap-type:y proximity;pointer-events:auto;");
        add("height:30px;scroll-snap-align:start;", cards);
        const auto group = add("width:110px;", cards);
        for (int i = 0; i < 16; ++i)
            add("height:90px;scroll-snap-align:start;", group);
        update();
        wheel.wheel.direction = SDL_MOUSEWHEEL_NORMAL;
        wheel.wheel.mouse_x = 510;
        wheel.wheel.mouse_y = 150;
        wheel.wheel.x = 0;
        const auto roll = [&](float steps, float target) {
            wheel.wheel.y = -steps;
            pal::handle_ui_rml_event(runtime, wheel);
            update();
            expectNear(raw(cards)->GetScrollTop(), target,
                       "nested proximity snap with scroll padding");
        };
        roll(1, 120);
        roll(1, 210);
        roll(3, 480);
        roll(-1, 390);
        roll(-3, 120);
        roll(-1, 30);
        ui_set_style_property(engine, cards, "scroll-snap-type", "none");
        update();
        roll(1, 130);

        auto* raw_gutter = raw(gutter);
        const auto scrollbar = [&] {
            return raw_gutter->GetElementScroll()->GetScrollbar(Rml::ElementScroll::VERTICAL);
        };
        expectNear(raw_gutter->GetClientWidth(), 90,
                   "stable gutter reserves the thin scrollbar width without overflow");
        expectNear(raw(gutter_content)->GetBox().GetSize().x, 90,
                   "block children use the reserved content width");
        check(scrollbar() && !scrollbar()->IsVisible(),
              "empty stable gutter has no scrollbar painting or hit target");
        ui_set_style_property(engine, gutter, "zoom", "1.3");
        update();
        expectNear(raw_gutter->GetClientWidth(), 120, "CSS zoom preserves a thin stable gutter");
        expectNear(raw(gutter_content)->GetBox().GetSize().x, 120,
                   "the reserved track consumes ten pixels after zoom");
        ui_remove_style_property(engine, gutter, "zoom");
        update();
        ui_set_style_property(engine, gutter_content, "height", "200px");
        update();
        expectNear(raw_gutter->GetClientWidth(), 90, "overflow preserves stable content width");
        check(scrollbar()->IsVisible(), "overflow paints the reserved scrollbar");
        ui_set_style_property(engine, gutter_content, "height", "20px");
        update();
        expectNear(raw_gutter->GetClientWidth(), 90, "shrinking content retains the gutter");
        check(!scrollbar()->IsVisible(), "shrinking content hides the scrollbar");
        ui_set_style_property(engine, gutter, "overflow-y", "hidden");
        update();
        expectNear(raw_gutter->GetClientWidth(), 90, "hidden overflow retains a stable gutter");
        check(!scrollbar()->IsVisible(), "hidden overflow does not paint a scrollbar");
        ui_set_style_property(engine, gutter, "scrollbar-gutter", "auto");
        update();
        expectNear(raw_gutter->GetClientWidth(), 100, "auto releases the empty gutter");
        ui_set_style_property(engine, gutter, "display", "flex");
        ui_set_style_property(engine, gutter, "scrollbar-gutter", "stable");
        update();
        expectNear(raw_gutter->GetClientWidth(), 90, "flex layout reserves the same gutter");
        ui_set_style_property(engine, gutter, "scrollbar-width", "none");
        update();
        expectNear(raw_gutter->GetClientWidth(), 100, "hidden scrollbars reserve no gutter width");
        ui_set_style_property(engine, gutter, "scrollbar-width", "auto");
        ui_set_style_property(engine, gutter, "overflow", "visible");
        update();
        expectNear(raw_gutter->GetClientWidth(), 100,
                   "visible overflow ignores gutter reservation");
        // Positioned descendants extend the padding box on both axes unless
        // a nearer scroll container clips them. A viewport-fixed child never does.
        for (const char* display : {"block", "flex", "grid"}) {
            const auto view = add(
                "position:absolute;left:300px;top:200px;width:120px;height:76px;overflow:hidden;");
            ui_set_style_property(engine, view, "display", display);
            const auto wrapper =
                add("position:relative;width:70px;height:36px;margin:6px 0 0 7px;", view);
            const auto child =
                add("position:absolute;left:160px;top:400px;width:24px;height:26px;", wrapper);
            const auto range = [&](float width, float height) {
                update();
                expectNear(raw(view)->GetScrollWidth(), width, "positioned width");
                expectNear(raw(view)->GetScrollHeight(), height, "positioned height");
            };
            range(191, 432);
            ui_set_style_property(engine, wrapper, "overflow", "hidden");
            range(120, 76);
            ui_set_style_property(engine, wrapper, "overflow", "visible");
            ui_set_style_property(engine, child, "position", "fixed");
            range(120, 76);
            ui_set_style_property(engine, child, "position", "absolute");
            // A visible wrapper propagates both axes even if the child is
            // wholly before its left edge. A direct, unreachable box does not.
            ui_set_style_property(engine, child, "left", "-31px");
            range(120, 432);
            ui_append_child(engine, view, child);
            range(120, 76);
            ui_set_style_property(engine, child, "left", "-23px");
            range(120, 426);
            ui_set_style_property(engine, child, "height", "0px");
            range(120, 76);
            ui_remove(engine, view);
        }
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "Scroll/media failure: %s\n", error.what());
    return 1;
}
