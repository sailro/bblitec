#include "pal_ui_rml.cpp"
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) { throw std::runtime_error("Unexpected asset read"); }
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Fractional text layout", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "style",
                         "position:absolute;min-width:180px;--bbl-intrinsic-min-width:180px;");
        ui_append_to_root(engine, panel);
        const auto make_button = [&](const char* width) {
            const auto handle = ui_create_element(engine, "button");
            ui_set_attribute(
                engine, handle, "style",
                std::string(
                    "font-family:system-ui;font-size:11.52px;padding:0;border:0;white-space:nowrap;width:") +
                    width + ";");
            ui_set_text(engine, handle, "WWWWWWWWWWWWWWWWWWWW");
            return handle;
        };
        const auto percent = make_button("100%");
        ui_append_child(engine, panel, percent);
        // A rule's width under the element's own auto width: the intrinsic pass keeps the auto.
        const auto sheet = ui_create_element(engine, "style");
        ui_add_class_style(engine, sheet, "sized", "width:300px;");
        ui_append_child(engine, ui_document_root(engine, UiDocumentPart::Head), sheet);
        const auto shrunk = ui_create_element(engine, "div");
        ui_set_attribute(engine, shrunk, "class", "sized");
        ui_set_attribute(engine, shrunk, "style",
                         "position:absolute;top:200px;width:auto;min-width:20px;"
                         "--bbl-intrinsic-min-width:20px;");
        ui_append_to_root(engine, shrunk);
        const auto shrunk_child = make_button("100%");
        ui_append_child(engine, shrunk, shrunk_child);
        const auto automatic = make_button("auto");
        ui_set_style_property(engine, automatic, "position", "absolute");
        ui_set_style_property(engine, automatic, "top", "100px");
        ui_append_to_root(engine, automatic);
        const auto lines = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, lines, "style",
            "position:absolute;top:300px;white-space:pre;font-size:12px;line-height:13.8px;");
        ui_set_text(engine, lines, "one\ntwo\nthree");
        ui_append_to_root(engine, lines);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        // Chromium rounds each line to the nearest 1/64 CSS pixel, not the total.
        auto* text = runtime.projected_elements.at(lines.value).element;
        assert(std::abs(text->GetLineHeight() - 13.8f) < .001f);
        assert(text->GetBox().GetSize().y == 3 * 13.796875f);
        ui_set_style_property(engine, lines, "line-height", "13.81px");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text->GetBox().GetSize().y == 3 * 13.8125f);
        // A unitless multiplier and a percentage can compute to the same CSS
        // length but differ by one layout unit per line.
        ui_set_style_property(engine, lines, "line-height", "1.1");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text->GetBox().GetSize().y == 3 * 13.1875f);
        ui_set_style_property(engine, lines, "line-height", "110%");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text->GetBox().GetSize().y == 3 * 13.203125f);
        const auto width = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value)
                .element->GetBox()
                .GetSize(Rml::BoxArea::Border)
                .x;
        };
        for (const char* size : {"11.52px", "12.8px", "15.2px"}) {
            ui_set_style_property(engine, percent, "font-size", size);
            ui_set_style_property(engine, automatic, "font-size", size);
            pal::update_ui_rml_runtime(runtime, 640, 480);
            // Leave less than one pixel around the independently measured text.
            // The old integer-size compensation incorrectly expands this box.
            const float minimum = std::ceil(width(automatic));
            const auto minimum_css = std::to_string(minimum) + "px";
            ui_set_attribute(engine, panel, "style",
                             "position:absolute;min-width:" + minimum_css +
                                 ";--bbl-intrinsic-min-width:" + minimum_css + ";");
            pal::update_ui_rml_runtime(runtime, 640, 480);
            assert(runtime.projected_elements.at(panel.value).intrinsic_width.applied);
            // The percentage child contributes its actual max-content width.
            // Fractional sizing needs no additional scale compensation.
            assert(std::abs(width(panel) - minimum) < .01f);
            assert(std::abs(width(percent) - width(panel)) < 1.f);
            assert(runtime.projected_elements.at(shrunk.value).intrinsic_width.applied);
            assert(width(shrunk) < 300.f && std::abs(width(shrunk) - width(shrunk_child)) < 1.f);
        }
        // Only a computed auto width needs the percentage-child pass. CSS-wide
        // resets restore it even after an explicit intrinsic or definite width.
        for (const char* value : {"max-content", "fit-content", "240px"}) {
            ui_set_style_property(engine, shrunk, "width", value);
            pal::update_ui_rml_runtime(runtime, 640, 480);
            assert(!runtime.projected_elements.at(shrunk.value).intrinsic_width.applied);
            ui_set_style_property(engine, shrunk, "width", "initial");
            pal::update_ui_rml_runtime(runtime, 640, 480);
            assert(runtime.projected_elements.at(shrunk.value).intrinsic_width.applied);
            assert(width(shrunk) < 300.f && std::abs(width(shrunk) - width(shrunk_child)) < 1.f);
        }
    }
    {
        Engine engine;
        const auto label = ui_create_element(engine, "div");
        ui_set_attribute(engine, label, "style",
                         "position:fixed;left:0;top:20px;box-sizing:border-box;width:max-content;"
                         "max-width:420px;white-space:normal;overflow-wrap:break-word;"
                         "padding:2px 6px;border:9px solid transparent;"
                         "font-family:monospace;font-size:12px;line-height:16px;");
        ui_append_to_root(engine, label);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto size = [&] {
            pal::update_ui_rml_runtime(runtime, 640, 480);
            return runtime.projected_elements.at(label.value)
                .element->GetBox()
                .GetSize(Rml::BoxArea::Border);
        };
        const auto text = "Letters make a long line with enough room to wrap";
        ui_set_text(engine, label, text);
        const auto full = size();
        assert(full.x > 235 && full.x <= 420 && full.y == 38);
        // Reuse a short label's position before placing the next one. Its maximum
        // content width must be measurable even when the box extends off screen.
        ui_set_text(engine, label, "Brief");
        ui_set_style_property(engine, label, "left", "405px");
        assert(size().x < 235);
        ui_set_text(engine, label, text);
        assert(size() == full);
        ui_set_style_property(engine, label, "max-width", "210px");
        assert(size().x == 210 && size().y > full.y);
        ui_set_style_property(engine, label, "max-width", "420px");
        for (const auto* width : {"fit-content", "auto"}) {
            ui_set_style_property(engine, label, "width", width);
            for (const auto* side : {"left", "right"}) {
                ui_set_style_property(engine, label, side, "405px");
                const auto narrow = size();
                assert(narrow.x == 235 && narrow.y > full.y);
                ui_set_style_property(engine, label, side, "60px");
                assert(size() == full);
                ui_set_style_property(engine, label, side, "405px");
                assert(size() == narrow);
                ui_set_style_property(engine, label, side, "auto");
                assert(size() == full);
            }
        }
    }
    {
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_add_class_style(engine, sheet, "row",
                           "position:absolute;left:15px;right:36px;margin:0 auto;width:max-content;"
                           "display:flex;flex-wrap:wrap;column-gap:13px;padding:0 6px;");
        ui_append_child(engine, ui_document_root(engine, UiDocumentPart::Head), sheet);
        const auto row = ui_create_element(engine, "div");
        ui_set_attribute(engine, row, "class", "row");
        ui_append_to_root(engine, row);
        for (const char* width : {"124px", "175px"}) {
            const auto item = ui_create_element(engine, "div");
            ui_set_attribute(engine, item, "style",
                             std::string("height:20px;flex-shrink:0;width:") + width);
            ui_append_child(engine, row, item);
        }
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto check = [&](float x, float width, float height) {
            pal::update_ui_rml_runtime(runtime, 640, 480);
            auto* element = runtime.projected_elements.at(row.value).element;
            assert(element->GetAbsoluteOffset(Rml::BoxArea::Border).x == x);
            assert(element->GetBox().GetSize(Rml::BoxArea::Border) == Rml::Vector2f(width, height));
        };
        // Auto margins share the space left after intrinsic sizing and the width cap.
        check(147.5f, 324, 20);
        ui_set_style_property(engine, row, "max-width", "260px");
        check(173.5f, 272, 40);
        ui_set_style_property(engine, row, "right", "auto");
        check(15, 272, 40);
        ui_set_style_property(engine, row, "width", "220px");
        check(15, 232, 40);
        ui_set_style_property(engine, row, "right", "36px");
        check(193.5f, 232, 40);
        // When the row overflows, the start margin must not become negative.
        ui_set_style_property(engine, row, "left", "400px");
        check(400, 232, 40);
    }
    {
        Engine engine;
        // A button centers its formatted lines, including text below an inline wrapper.
        // Chromium truncates half the spare height to 1/64 px before painting.
        const auto button = ui_create_element(engine, "button");
        ui_set_attribute(engine, button, "style",
                         "position:absolute;top:10px;width:120px;padding:3px 4px 4px;border:0;"
                         "font-size:11px;line-height:1.15;white-space:pre;");
        const auto span = ui_create_element(engine, "span");
        ui_set_text(engine, span, "Label");
        ui_append_child(engine, button, span);
        const auto badge = ui_create_element(engine, "span");
        ui_set_attribute(engine, badge, "style", "position:absolute;width:3px;height:7px;");
        ui_append_child(engine, button, badge);
        ui_append_to_root(engine, button);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto element = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value).element;
        };
        const auto top = [](Rml::Element* node) {
            return node->GetAbsoluteOffset(Rml::BoxArea::Border).y;
        };
        const float initial = top(element(span)->GetChild(0));
        const float badge_top = top(element(badge));
        ui_set_style_property(engine, button, "height", "22px");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(top(element(span)->GetChild(0)) == initial + 1.171875f);
        assert(top(element(badge)) == badge_top + 1.171875f);
        // An out-of-flow marker still follows the centered static position with no label.
        ui_set_style_property(engine, span, "display", "none");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(top(element(badge)) == 20.5f);
        ui_set_style_property(engine, span, "display", "inline");
        ui_set_style_property(engine, badge, "top", "2.5px");
        ui_set_style_property(engine, button, "height", "18px");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(top(element(span)->GetChild(0)) == initial);
        assert(top(element(badge)) == 12.5f);
        // Clipping does not turn a button's line baseline into its bottom edge.
        ui_set_style_property(engine, button, "height", "30px");
        ui_set_style_property(engine, button, "position", "static");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        const float baseline = element(button)->GetBaseline();
        assert(baseline > 0);
        ui_set_style_property(engine, button, "overflow", "hidden");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(element(button)->GetBaseline() == baseline);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
}
