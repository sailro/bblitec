#include "pal_ui_rml.cpp"
#include <cassert>

namespace {
double fixture_time = 1000;
} // namespace

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return fixture_time; }
} // namespace bbl::pal

namespace {
using namespace bbl;

void check(bool condition, const char* message) {
    if (!condition) {
        std::fprintf(stderr, "%s at %g ms\n", message, fixture_time);
        throw std::runtime_error(message);
    }
}

bool close_to(float actual, float expected, const char* what) {
    if (std::abs(actual - expected) <= .6f)
        return true;
    std::fprintf(stderr, "%s %.3f expected %.3f\n", what, actual, expected);
    return false;
}

// CSS cubic-bezier() in Bernstein form, solved by bisection.
double bezier(double x1, double y1, double x2, double y2, double x) {
    double low = 0, high = 1, s = 0.5;
    for (int i = 0; i < 100; ++i) {
        s = (low + high) / 2;
        const double sx = 3 * x1 * s * (1 - s) * (1 - s) + 3 * x2 * s * s * (1 - s) + s * s * s;
        (sx < x ? low : high) = s;
    }
    return 3 * y1 * s * (1 - s) * (1 - s) + 3 * y2 * s * s * (1 - s) + s * s * s;
}

struct EndCounter final : Rml::EventListener {
    int ended = 0;
    void ProcessEvent(Rml::Event&) override { ++ended; }
};

/** Whether any untextured draw of the recorded frame covers a window pixel's centre. */
bool covered(const pal::UiRenderFrame& frame, int px, int py) {
    const float x = float(px) + .5f, y = float(py) + .5f;
    for (const auto& draw : frame.draws)
        for (std::uint32_t i = draw.first_index; i + 2 < draw.first_index + draw.index_count + 1;
             i += 3) {
            const auto& a = frame.vertices[frame.indices[i]];
            const auto& b = frame.vertices[frame.indices[i + 1]];
            const auto& c = frame.vertices[frame.indices[i + 2]];
            const auto side = [&](const pal::UiRenderVertex& p, const pal::UiRenderVertex& q) {
                return (q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x);
            };
            const float ab = side(a, b), bc = side(b, c), ca = side(c, a);
            if ((ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0))
                return true;
        }
    return false;
}
} // namespace

int main() try {
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    auto* window = SDL_CreateWindow("Inline transitions fixture", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "window");
    {
        Engine engine;
        const auto make = [&](const char* style, const char* classes) {
            auto h = ui_create_element(engine, "div");
            ui_set_attribute(engine, h, "style", style);
            ui_set_attribute(engine, h, "class", classes);
            ui_append_to_root(engine, h);
            return h;
        };
        const auto sheet = ui_create_element(engine, "style");
        ui_append_to_root(engine, sheet);
        ui_add_class_style(engine, sheet, "knob",
                           "position:absolute;top:0;left:0;width:10px;height:10px;"
                           "background-color:#ff0000;transition:left 100ms linear;");
        ui_add_class_style(engine, sheet, "fill",
                           "position:absolute;top:40px;left:0;width:100px;height:10px;"
                           "background-color:#00ff00;transition:clip-path 100ms linear;");
        ui_add_class_style(engine, sheet, "fade",
                           "position:absolute;top:80px;left:0;width:10px;height:10px;"
                           "transition:opacity 100ms ease-in 50ms;");
        ui_add_class_style(engine, sheet, "grow",
                           "position:absolute;top:120px;left:0;height:10px;"
                           "transition:width 100ms linear;");
        ui_add_class_style(engine, sheet, "pinned",
                           "position:absolute;top:160px;width:10px;height:10px;left:0;"
                           "transition:left 100ms linear;");
        ui_add_class_style(engine, sheet, "moved", "left:60px;");
        ui_add_class_style(engine, sheet, "span",
                           "position:absolute;top:200px;left:0;height:10px;"
                           "transition:width 100ms linear;");
        const auto knob = make("", "knob");
        const auto fill = make("clip-path:inset(0 50% 0 0);", "fill");
        const auto fade = make("", "fade");
        const auto grow = make("width:50px;", "grow");
        const auto pinned = make("left:30px;", "pinned");
        const auto span = make("width:50%;", "span");
        // A later rule's transition-duration replaces the list's; a later shorthand resets it.
        ui_add_class_style(engine, sheet, "slow",
                           "position:absolute;top:240px;left:0;width:10px;height:10px;"
                           "transition:opacity 1000ms linear;");
        ui_add_class_style(engine, sheet, "brief", "transition-duration:100ms;");
        ui_add_class_style(engine, sheet, "late", "transition:opacity 1000ms linear;");
        const auto brief = make("", "slow brief");
        const auto reset = make("", "slow brief late");
        ui_set_style_keyframes(engine, sheet, "@keyframes appear{from{opacity:0}to{opacity:1}}");
        ui_add_class_style(engine, sheet, "appear",
                           "animation:appear 100ms linear backwards;animation-delay:var(--lag);");
        ui_add_class_style(engine, sheet, "raised", "top:8px;");
        const auto tile = make("position:absolute;width:20px;height:20px;", "appear");
        ui_set_style_property(engine, tile, "--lag", "50ms");

        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto raw = [&](auto h) { return runtime.projected_elements.at(h.value).element; };
        const auto at = [&](double milliseconds) {
            fixture_time = milliseconds;
            pal::update_ui_rml_runtime(runtime, 640, 480);
        };
        const auto left = [&](auto h) { return raw(h)->GetAbsoluteOffset(Rml::BoxArea::Border).x; };
        EndCounter knob_ends, pinned_ends;
        raw(knob)->AddEventListener(Rml::EventId::Transitionend, &knob_ends);
        raw(pinned)->AddEventListener(Rml::EventId::Transitionend, &pinned_ends);
        at(1000);

        // style.left = ... animates from the current value and keeps the declaration.
        ui_set_style_property(engine, knob, "left", "100px");
        at(1000);
        check(close_to(left(knob), 0, "knob start"),
              "an inline write starts from the current value");
        at(1050);
        check(close_to(left(knob), 50, "knob midpoint"), "the inline transition is linear");
        at(1100);
        check(close_to(raw(tile)->GetComputedValues().group_opacity() * 100, 50, "tile midpoint"),
              "the variable delay offsets the animation");
        at(1200);
        check(close_to(left(knob), 100, "knob end"), "the transition ends at the declaration");
        check(knob_ends.ended == 1, "transitionend fires once");
        // A new selector match (e.g. hover) must not replay a staggered entrance.
        check(raw(tile)->GetComputedValues().group_opacity() == 1, "the tile has appeared");
        ui_toggle_class(engine, tile, "raised", true);
        at(1210);
        check(raw(tile)->GetComputedValues().group_opacity() == 1,
              "an unchanged variable delay must not replay the entrance");
        ui_toggle_class(engine, tile, "raised", false);
        at(1220);
        check(raw(tile)->GetComputedValues().group_opacity() == 1,
              "the tile stays visible on exit");
        ui_toggle_class(engine, tile, "appear", false);
        at(1230);
        ui_set_style_property(engine, tile, "--lag", "20ms");
        ui_toggle_class(engine, tile, "appear", true);
        at(1230);
        at(1300);
        check(close_to(raw(tile)->GetComputedValues().group_opacity() * 100, 50, "tile reopened"),
              "reapplying the animation uses its new delay");
        check(close_to(left(knob), 100, "knob kept") && knob_ends.ended == 1,
              "the declaration holds after the transition");

        // A write while running restarts from the running value; the replaced one never ends.
        ui_set_style_property(engine, knob, "left", "0px");
        at(1300);
        at(1325);
        check(close_to(left(knob), 75, "knob reversing"), "the new transition runs");
        ui_set_style_property(engine, knob, "left", "100px");
        at(1325);
        check(close_to(left(knob), 75, "knob reversed"),
              "a reversal starts from the running value");
        at(1500);
        check(close_to(left(knob), 100, "knob back") && knob_ends.ended == 2,
              "only the completed transition ends");

        // Removing the declaration transitions to the rule value.
        static_cast<void>(ui_remove_style_property(engine, knob, "left"));
        at(1500);
        at(1550);
        check(close_to(left(knob), 50, "knob removal"), "removal transitions to the rule value");
        at(1700);
        check(close_to(left(knob), 0, "knob rule") && knob_ends.ended == 3,
              "removal ends at the rule value");

        // A clip-path write animates between insets, like the slider fill.
        ui_set_style_property(engine, fill, "clip-path", "inset(0 0 0 0)");
        at(1700);
        at(1750);
        {
            const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
            check(covered(frame, 70, 45) && !covered(frame, 80, 45),
                  "the clip-path is half-way at a 25% right inset");
        }
        at(1900);
        check(covered(pal::record_ui_rml_frame(runtime, 640, 480), 98, 45),
              "the clip-path ends uncovered");

        // Delay and easing come from the after-change transition list.
        ui_set_style_property(engine, fade, "opacity", "0");
        at(1900);
        at(1925);
        check(close_to(raw(fade)->GetComputedValues().group_opacity() * 100, 100, "fade delayed"),
              "the delay holds the start value");
        at(2000);
        const double eased = 1 - bezier(0.42, 0, 1, 1, 0.5);
        check(close_to(raw(fade)->GetComputedValues().group_opacity() * 100, float(eased * 100),
                       "fade eased"),
              "ease-in after the delay");
        at(2100);
        check(close_to(raw(fade)->GetComputedValues().group_opacity() * 100, 0, "fade end"),
              "the opacity ends at the declaration");

        // cssText replaces declarations through the style attribute.
        ui_set_attribute(engine, grow, "style", "width:100px;");
        at(2100);
        at(2150);
        check(close_to(raw(grow)->GetBox().GetSize().x, 75, "grow midpoint"),
              "a cssText write transitions");
        at(2300);
        check(close_to(raw(grow)->GetBox().GetSize().x, 100, "grow end"),
              "the cssText declaration holds");

        // A rule change under an inline declaration does not move the element.
        ui_toggle_class(engine, pinned, "moved", true);
        at(2300);
        at(2350);
        check(close_to(left(pinned), 30, "pinned") && pinned_ends.ended == 0,
              "an inline declaration wins over a changed rule without a transition");
        at(2500);
        check(close_to(left(pinned), 30, "pinned end"), "the inline declaration still holds");

        // CSS math over a percentage mixes its terms: 50% to calc(100% - 40px) of the 640px
        // viewport passes 75% - 20px; one bounded by min() swaps at the midpoint.
        const auto span_width = [&] { return raw(span)->GetBox().GetSize().x; };
        ui_set_style_property(engine, span, "width", "calc(100% - 40px)");
        at(2500);
        at(2550);
        check(close_to(span_width(), 460, "span midpoint"), "percentage math transitions linearly");
        at(2700);
        check(close_to(span_width(), 600, "span end"), "the math declaration holds");
        ui_set_style_property(engine, span, "width", "min(200px,100%)");
        at(2700);
        at(2749);
        check(close_to(span_width(), 600, "bounded before midpoint"),
              "bounded math keeps the start value before the midpoint");
        at(2751);
        check(close_to(span_width(), 200, "bounded after midpoint"),
              "bounded math swaps at the midpoint");

        ui_set_style_property(engine, brief, "opacity", "0");
        ui_set_style_property(engine, reset, "opacity", "0");
        at(2800);
        at(2850);
        check(close_to(raw(brief)->GetComputedValues().group_opacity() * 100, 50, "brief midpoint"),
              "transition-duration replaces the shorthand's duration");
        check(close_to(raw(reset)->GetComputedValues().group_opacity() * 100, 95, "reset midpoint"),
              "a later shorthand resets transition-duration");
        at(2900);
        check(close_to(raw(brief)->GetComputedValues().group_opacity() * 100, 0, "brief end"),
              "the brief transition ends");

        // Toggle switch pseudo-element transition: left: calc(100% - 23px) <-> left: 3px
        // with overshooting cubic-bezier(.2, .9, .3, 1.6), plus a simultaneous out-of-flow
        // margin-left rule change while another element dirties layout on the same frame.
        ui_add_class_style(engine, sheet, "sw",
                           "position:relative;width:48px;height:26px;flex:0 0 auto;");
        ui_add_style_rule(
            engine, sheet,
            UiStyleRule{
                .selector = UiStyleSelectorKind::Sequence,
                .primary = ".sw input",
                .style = "position:absolute;top:0;right:0;bottom:0;left:0;width:100%;"
                         "height:100%;margin:0;opacity:0;z-index:2;",
                .sequence = {
                    {UiSelectorRelation::Self, {{UiSelectorTestKind::Class, "sw", ""}}},
                    {UiSelectorRelation::Descendant, {{UiSelectorTestKind::Tag, "input", ""}}},
                }});
        ui_add_class_style(engine, sheet, "sw-knob",
                           "position:absolute;top:0;right:0;bottom:0;left:0;box-sizing:border-box;"
                           "transition:background 180ms ease;");
        ui_add_style_rule(
            engine, sheet,
            UiStyleRule{
                .selector = UiStyleSelectorKind::Sequence,
                .primary = ".sw-knob",
                .style = "position:absolute;top:3px;left:3px;width:20px;height:20px;"
                         "transition:left 220ms cubic-bezier(.2, .9, .3, 1.6);",
                .sequence =
                    {
                        {UiSelectorRelation::Self, {{UiSelectorTestKind::Class, "sw-knob", ""}}},
                    },
                .generated = UiGeneratedPart::After,
                .content = UiGeneratedContent{true, {{UiContentPartKind::Text, ""}}}});
        ui_add_style_rule(
            engine, sheet,
            UiStyleRule{
                .selector = UiStyleSelectorKind::Sequence,
                .primary = ".sw input:checked + .sw-knob",
                .style = "left:calc(100% - 23px);",
                .sequence =
                    {
                        {UiSelectorRelation::Self, {{UiSelectorTestKind::Class, "sw", ""}}},
                        {UiSelectorRelation::Descendant,
                         {{UiSelectorTestKind::Tag, "input", ""},
                          {UiSelectorTestKind::Checked, "", ""}}},
                        {UiSelectorRelation::Next, {{UiSelectorTestKind::Class, "sw-knob", ""}}},
                    },
                .generated = UiGeneratedPart::After});
        ui_add_class_style(engine, sheet, "abs-margin-off",
                           "position:absolute;top:340px;left:100px;width:20px;height:20px;"
                           "margin-left:0px;");
        ui_add_class_style(engine, sheet, "abs-margin-on", "margin-left:-23px;");
        const auto sw = ui_create_element(engine, "span");
        ui_set_attribute(engine, sw, "class", "sw");
        ui_set_attribute(engine, sw, "style", "position:absolute;top:300px;left:100px;");
        const auto sw_input = ui_create_element(engine, "input");
        ui_set_attribute(engine, sw_input, "type", "checkbox");
        ui_set_checked(engine, sw_input, true);
        const auto sw_knob = ui_create_element(engine, "span");
        ui_set_attribute(engine, sw_knob, "class", "sw-knob");
        ui_append_child(engine, sw, sw_input);
        ui_append_child(engine, sw, sw_knob);
        ui_append_to_root(engine, sw);
        const auto abs_margin = make("", "abs-margin-off abs-margin-on");
        const auto dirty_peer =
            make("position:absolute;top:380px;left:10px;width:20px;height:10px;", "");
        at(3000);
        auto* raw_knob = raw(sw_knob);
        Rml::Element* raw_after = nullptr;
        for (int i = 0; i < raw_knob->GetNumChildren(); ++i) {
            if (raw_knob->GetChild(i)->GetPseudoElement() == Rml::Element::PseudoElement::After)
                raw_after = raw_knob->GetChild(i);
        }
        check(raw_after != nullptr, "switch ::after generated element exists");
        const auto after_rel_x = [&] {
            return raw_after->GetAbsoluteOffset(Rml::BoxArea::Border).x -
                   raw_knob->GetAbsoluteOffset(Rml::BoxArea::Border).x;
        };
        check(close_to(after_rel_x(), 25.f, "switch initial ON left"),
              "switch ::after starts at calc(100% - 23px) == 25px");
        check(close_to(left(abs_margin), 77.f, "abs-margin initial"),
              "out-of-flow element applies initial negative margin-left");
        // Toggle OFF while dirty_peer also dirties layout in the same frame.
        ui_set_style_property(engine, dirty_peer, "width", "40px");
        ui_toggle_class(engine, abs_margin, "abs-margin-on", false);
        ui_set_checked(engine, sw_input, false);
        at(3000);
        check(
            close_to(left(abs_margin), 100.f, "abs-margin cleared"),
            "cached out-of-flow element relayouts when margin-left changes alongside a dirty peer");
        for (int step = 1; step <= 25; ++step)
            at(3000 + step * 16);
        check(close_to(after_rel_x(), 3.f, "switch OFF final left"),
              "switch ::after settles at left:3px after ON->OFF transition");
        // Toggle back ON
        ui_set_checked(engine, sw_input, true);
        at(3500);
        for (int step = 1; step <= 25; ++step)
            at(3500 + step * 16);
        check(close_to(after_rel_x(), 25.f, "switch ON final left"),
              "switch ON final left settles at 25px after OFF->ON transition");

        // Fixed centered flex card with overflow-y:auto, opacity 0->1 + bbl-transform transition,
        // and multi-line var()/calc() filter matching authored stylesheet emission.
        ui_add_class_style(engine, sheet, "card-host", "--vw: 12.8px; --vh: 7.2px; --night: 0;");
        ui_add_class_style(
            engine, sheet, "help-card",
            "position:absolute;left:50%;top:50%;z-index:24;display:flex;flex-direction:column;"
            "gap:16px;box-sizing:border-box;max-width:calc(92 * var(--vw));"
            "max-height:calc(92 * var(--vh));overflow-y:auto;padding:26px 36px 22px;"
            "border-radius:5px;color:#5d4630;background-clip:border-box;bbl-background-image:none;"
            "bbl-background-size:auto;bbl-background-position:0% 0%;bbl-background-repeat:repeat;"
            "bbl-background-origin:padding-box;bbl-background-attachment:scroll;"
            "background-color:transparent;"
            "bbl-background-image:linear-gradient(180deg, rgba(255, 252, 245, 0.97), rgba(255, 238, 206, 0.97));"
            "border-image:none;border:1px solid rgba(176, 138, 88, 0.36);"
            "box-shadow:0 14px 38px rgba(60, 45, 30, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.9), inset 0 -2px 5px rgba(180, 140, 90, 0.16);"
            "cursor:pointer;pointer-events:none;opacity:0;"
            "bbl-transform:translate(-50%, -50%) scale(0.96);"
            "transition:opacity 320ms ease, bbl-transform 320ms ease;"
            "filter:brightness(calc(1 - var(--night) * 0.26))\n"
            "    sepia(calc(var(--night) * 0.28))\n"
            "    saturate(calc(1 - var(--night) * 0.08))\n"
            "    drop-shadow(0 0 calc(var(--night) * 12px) rgba(255, 172, 88, calc(var(--night) * 0.2)));;"
            "--bbl-authored-display:1;");
        ui_add_style_rule(
            engine, sheet,
            UiStyleRule{
                .selector = UiStyleSelectorKind::CompoundClass,
                .primary = "help-card",
                .secondary = "is-on",
                .style =
                    "opacity:1;bbl-transform:translate(-50%, -50%) scale(1);pointer-events:auto;"});
        const auto card_host = make("", "card-host");
        const auto help_card = ui_create_element(engine, "div");
        ui_set_attribute(engine, help_card, "class", "help-card");
        const auto help_title = ui_create_element(engine, "div");
        ui_set_text(engine, help_title, "CAMERA CONTROLS");
        const auto help_body = ui_create_element(engine, "div");
        ui_set_attribute(engine, help_body, "style", "display:grid;gap:10px;");
        const auto help_row = ui_create_element(engine, "div");
        ui_set_attribute(engine, help_row, "style", "display:flex;align-items:center;gap:14px;");
        const auto help_lbl = ui_create_element(engine, "span");
        ui_set_text(engine, help_lbl, "Left-button drag to rotate");
        ui_append_child(engine, help_row, help_lbl);
        ui_append_child(engine, help_body, help_row);
        ui_append_child(engine, help_card, help_title);
        ui_append_child(engine, help_card, help_body);
        ui_append_child(engine, card_host, help_card);
        at(4000);
        const auto& frame_before = pal::record_ui_rml_frame(runtime, 640, 480);
        const std::size_t draws_before = frame_before.draws.size();
        ui_set_class(engine, help_card, "is-on", true);
        at(4016);
        for (int step = 1; step <= 30; ++step)
            at(4016 + step * 16);
        const auto& frame_after = pal::record_ui_rml_frame(runtime, 640, 480);
        auto* card_el = raw(help_card);
        const auto card_sz = card_el->GetBox().GetSize(Rml::BoxArea::Border);
        const float card_op = card_el->GetComputedValues().group_opacity();
        const auto card_rect = ui_get_client_rect(engine, help_card);
        check(card_sz.x > 100.f && card_sz.y > 40.f, "help card has non-zero laid-out box");
        check(card_op > 0.95f, "help card opacity transitions to 1");
        check(card_rect.left > 0.f && card_rect.top > 0.f && card_rect.width > 100.f,
              "help card client rect is centered on screen");
        check(frame_after.draws.size() > draws_before, "help card emits draws when is-on is added");
    }
    {
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_set_style_keyframes(
            engine, sheet,
            "@keyframes grow{from{bbl-transform:scale(.25)}to{bbl-transform:scale(1)}}");
        ui_add_class_style(engine, sheet, "entering",
                           "animation:grow 120ms cubic-bezier(.2,.9,.3,1.5);");
        ui_append_to_root(engine, sheet);
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, panel, "style",
            "position:absolute;left:100px;top:50px;width:100px;height:60px;background-color:red;");
        ui_append_to_root(engine, panel);
        const auto child = ui_create_element(engine, "div");
        ui_set_attribute(engine, child, "style", "width:40px;height:20px;");
        ui_append_child(engine, panel, child);
        ui_get_client_rect(engine, child);
        fixture_time = 5000;
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        ui_set_class(engine, panel, "entering", true);
        const auto paint = [&](double time) -> const pal::UiRenderFrame& {
            fixture_time = time;
            pal::update_ui_rml_runtime(runtime, 640, 480);
            return pal::record_ui_rml_frame(runtime, 640, 480);
        };
        paint(5000);
        const auto& middle = paint(5060);
        auto* raw = runtime.projected_elements.at(panel.value).element;
        check(raw->HasActiveAnimations(), "the transform animation is active");
        check(covered(middle, 96, 80), "the keyframe scale overshoots");
        check(ui_get_client_rect(engine, child).bounding_width > 44,
              "a descendant tracks the animated scale");
        const auto& settled = paint(5140);
        check(!covered(settled, 96, 80) && covered(settled, 100, 80),
              "the last animation frame restores the authored transform without another event");
        check(ui_get_client_rect(engine, child).bounding_width == 40,
              "a descendant returns to its untransformed width");

        ui_set_class(engine, panel, "entering", false);
        ui_set_style_property(engine, panel, "scale", ".5");
        paint(5200);
        ui_set_class(engine, panel, "entering", true);
        paint(5210);
        paint(5270);
        check(ui_get_client_rect(engine, child).bounding_width > 22,
              "an individual scale composes with the keyframe");
        paint(5350);
        check(ui_get_client_rect(engine, child).bounding_width == 20,
              "only the individual scale remains when the animation ends");

        ui_add_style_rule(
            engine, sheet,
            {.selector = UiStyleSelectorKind::Sequence,
             .primary = ".selected + .group .item",
             .style = "--bbl-outline:1px solid red;",
             .sequence = {
                 {UiSelectorRelation::Self, {{UiSelectorTestKind::Class, "selected", ""}}},
                 {UiSelectorRelation::Next, {{UiSelectorTestKind::Class, "group", ""}}},
                 {UiSelectorRelation::Descendant, {{UiSelectorTestKind::Class, "item", ""}}},
             }});
        const auto trigger = ui_create_element(engine, "div");
        const auto group = ui_create_element(engine, "div");
        const auto item = ui_create_element(engine, "div");
        ui_set_attribute(engine, group, "class", "group");
        ui_set_attribute(engine, item, "class", "item");
        ui_append_child(engine, group, item);
        ui_append_child(engine, panel, trigger);
        ui_append_child(engine, panel, group);
        paint(5400);
        const auto origin = [&](auto h) { return runtime.projected_elements.at(h.value).element; };
        const auto outlined = [&] {
            return !runtime.projected_elements.at(item.value).outline.empty();
        };
        const auto item_ring = [&] {
            const auto& ring = runtime.projected_elements.at(item.value).outline_ring;
            return ring ? ring->element.get() : nullptr;
        };
        check(!outlined(), "the sibling selector starts inactive");
        ui_set_class(engine, trigger, "selected", true);
        paint(5410);
        check(outlined(), "a sibling selector reaches nested descendants");
        check(item_ring(), "the item has its own ring");
        check(runtime.sync_updated_count == 1,
              "only the changed trigger needs its DOM state projected again");
        const auto resolved = runtime.sync_resolved_count;
        ui_set_class(engine, trigger, "selected", false);
        paint(5420);
        check(!outlined(), "removing the class clears the sibling's nested style");
        check(!item_ring(), "removing the class removes the painted ring");
        check(origin(item)->GetComputedValues().position() == Rml::Style::Position::Static,
              "position after removal");
        check(resolved <= 4 && runtime.sync_resolved_count <= 4,
              "following subtrees resolve only once per selector change");
        ui_set_class(engine, trigger, "selected", true);
        paint(5460);
        const auto spacer = ui_create_element(engine, "div");
        auto* retained_item = origin(item);
        ui_insert_child(engine, panel, spacer, group);
        paint(5462);
        check(!outlined() && !item_ring(), "insertion breaks the adjacent sibling selector");
        ui_remove(engine, spacer);
        paint(5464);
        check(outlined() && item_ring() && origin(item) == retained_item,
              "removing a sibling restores the retained descendant's outline");
        ui_set_attribute(engine, group, "style", "--bbl-outline:2px solid red;");
        paint(5470);
        auto* child_ring = item_ring();
        check(child_ring && child_ring->GetComputedValues().border_top_width() == 1,
              "an ancestor does not overwrite the nested ring");
        check(origin(group)->GetNumChildren() == 2, "each origin owns one outline");
        ui_set_style_property(engine, group, "position", "absolute");
        ui_set_attribute(engine, group, "style", "position:absolute;--bbl-outline:0 solid red;");
        paint(5480);
        check(origin(group)->GetComputedValues().position() == Rml::Style::Position::Absolute,
              "outline removal preserves the new authored position");
        check(origin(group)->GetNumChildren() == 1 && item_ring() == child_ring,
              "zero width removes just the parent ring");
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "Inline transitions failure: %s\n", error.what());
    return 1;
}
