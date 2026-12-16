#include "pal_ui_rml.cpp"
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Balanced columns", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto host = ui_create_element(engine, "div");
        ui_append_to_root(engine, host);
        const auto row = ui_create_element(engine, "section");
        ui_set_attribute(engine, row, "style",
                         "width:322px;columns:2;column-gap:22px;column-rule:2px solid red;");
        ui_append_child(engine, host, row);
        std::vector<UiElementHandle> items;
        for (const int height : {90, 10, 10, 10}) {
            const auto child = ui_create_element(engine, "article");
            ui_set_attribute(engine, child, "style",
                             "break-inside:avoid;width:100%;pointer-events:auto;height:" +
                                 std::to_string(height) + "px;");
            ui_append_child(engine, row, child);
            items.push_back(child);
        }
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto raw = [&](auto h) { return runtime.projected_elements.at(h.value).element; };
        const auto paint = [&]() -> const pal::UiRenderFrame& {
            pal::update_ui_rml_runtime(runtime, 640, 480);
            return pal::record_ui_rml_frame(runtime, 640, 480);
        };
        const auto expect = [](float actual, float expected) {
            if (std::abs(actual - expected) > .02f) {
                std::fprintf(stderr, "Column layout: %.3f expected %.3f\n", actual, expected);
                throw std::runtime_error("Unexpected column geometry");
            }
        };
        const auto position = [&](int index, float x, float y) {
            const auto at = raw(items[index])->GetAbsoluteOffset(Rml::BoxArea::Border);
            expect(at.x, x);
            expect(at.y, y);
        };
        const auto& frame = paint();
        expect(raw(row)->GetOffsetHeight(), 90);
        expect(raw(items[0])->GetOffsetWidth(), 150);
        position(0, 0, 0);
        position(1, 172, 0);
        position(3, 172, 20);
        assert(runtime.context->GetElementAtPoint({180, 5}) == raw(items[1]));
        assert(runtime.context->GetElementAtPoint({10, 50}) == raw(items[0]));
        const auto rule = [&](float left, float right, float height) {
            bool top = false, bottom = false;
            for (const auto& v : frame.vertices) {
                if (v.red != 255 || v.green || v.blue || v.alpha != 255)
                    continue;
                top |= v.x == left && v.y == 0;
                bottom |= v.x == right && std::abs(v.y - height) < .02f;
            }
            return top && bottom;
        };
        assert(rule(160, 162, 90));
        for (const auto child : items) {
            ui_set_style_property(engine, child, "height", "40px");
            ui_set_style_property(engine, child, "margin-bottom", "14px");
        }
        paint();
        expect(raw(row)->GetOffsetHeight(), 108);
        position(1, 0, 54);
        position(2, 172, 0);
        position(3, 172, 54);
        assert(rule(160, 162, 108));
        ui_set_style_property(engine, row, "column-rule-width", "1px");
        paint();
        assert(rule(161, 162, 108));
        ui_set_style_property(engine, row, "column-gap", "10px");
        ui_set_boolean_attribute(engine, items[1], "hidden", true);
        paint();
        expect(raw(row)->GetOffsetHeight(), 94);
        position(2, 0, 54);
        position(3, 166, 0);
        ui_set_style_property(engine, row, "columns", "auto");
        paint();
        position(3, 0, 108);
        expect(raw(items[0])->GetOffsetWidth(), 322);
        assert(!rule(161, 162, 94));
        ui_set_style_property(engine, row, "columns", "2");
        ui_set_style_property(engine, items[0], "break-inside", "auto");
        try {
            paint();
            assert(false);
        } catch (const std::runtime_error& error) {
            assert(std::string_view(error.what()).find("break-inside") != std::string_view::npos);
        }
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "Column fixture: %s\n", error.what());
    return 1;
}
