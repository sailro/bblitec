#include "pal_ui_rml.cpp"
#include "ui-headless-fixture.hpp"
#include <cassert>

int main() {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("UI flex fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, panel, "style",
            "display:flex;width:220px;height:120px;flex-flow:wrap row;align-content:start;align-items:start;column-gap:10px;row-gap:8px;");
        std::vector<UiElementHandle> children;
        for (int i = 0; i < 3; ++i) {
            const auto child = ui_create_element(engine, "div");
            ui_set_attribute(engine, child, "style", "flex:0 0 100px;height:20px;");
            ui_append_child(engine, panel, child);
            children.push_back(child);
        }
        ui_append_to_root(engine, panel);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto update = [&]() { pal::update_ui_rml_runtime(runtime, 640, 480); };
        const auto element = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value).element;
        };
        const auto box = [&](size_t index, float x, float y, float width, float height) {
            update();
            auto* child = element(children.at(index));
            const auto offset = child->GetAbsoluteOffset(Rml::BoxArea::Border) -
                                element(panel)->GetAbsoluteOffset(Rml::BoxArea::Content);
            const auto size = child->GetBox().GetSize(Rml::BoxArea::Border);
            if (std::abs(offset.x - x) >= .1f || std::abs(offset.y - y) >= .1f ||
                std::abs(size.x - width) >= .1f || std::abs(size.y - height) >= .1f)
                std::fprintf(
                    stderr,
                    "Flex child %zu: actual %.2f %.2f %.2f %.2f; expected %.2f %.2f %.2f %.2f\n",
                    index, offset.x, offset.y, size.x, size.y, x, y, width, height);
            assert(std::abs(offset.x - x) < .1f && std::abs(offset.y - y) < .1f);
            assert(std::abs(size.x - width) < .1f && std::abs(size.y - height) < .1f);
        };
        box(0, 0, 0, 100, 20);
        box(1, 110, 0, 100, 20);
        box(2, 0, 28, 100, 20);
        ui_set_style_property(engine, panel, "width", "330px");
        box(2, 220, 0, 100, 20);
        ui_set_style_property(engine, panel, "width", "220px");
        ui_set_style_property(engine, panel, "flex-flow", "wrap-reverse row");
        box(2, 0, 0, 100, 20);
        box(0, 0, 28, 100, 20);
        ui_set_style_property(engine, panel, "align-content", "end");
        box(2, 0, 72, 100, 20);
        box(0, 0, 100, 100, 20);
        ui_set_style_property(engine, panel, "flex-flow", "row");
        update();
        assert(element(panel)->GetComputedValues().flex_wrap() == Rml::Style::FlexWrap::Nowrap);
        ui_set_style_property(engine, panel, "flex-flow", "wrap");
        update();
        assert(element(panel)->GetComputedValues().flex_direction() ==
               Rml::Style::FlexDirection::Row);

        // A new declaration list resets the inline layout in authored order.
        ui_set_attribute(
            engine, panel, "style",
            "display:flex;width:220px;height:100px;align-items:start;column-gap:10px;");
        ui_set_style_property(engine, panel, "flex-flow", "row-reverse nowrap");
        ui_set_style_property(engine, panel, "justify-content", "start");
        ui_set_style_property(engine, children[2], "display", "none");
        box(0, 110, 0, 100, 20);
        box(1, 0, 0, 100, 20);
        ui_set_style_property(engine, panel, "justify-content", "end");
        box(0, 120, 0, 100, 20);
        ui_set_style_property(engine, panel, "flex-flow", "row wrap-reverse");
        ui_set_style_property(engine, panel, "align-content", "end");
        ui_set_style_property(engine, children[0], "height", "40px");
        ui_set_style_property(engine, children[1], "align-self", "start");
        box(1, 120, 60, 100, 20);
        ui_set_style_property(engine, children[1], "align-self", "end");
        box(1, 120, 80, 100, 20);

        ui_set_style_property(engine, children[0], "flex", "1");
        update();
        const auto* basis = element(children[0])->GetProperty(Rml::PropertyId::FlexBasis);
        assert(basis->unit == Rml::Unit::PERCENT && basis->Get<float>() == 0.f);
        ui_set_style_property(engine, children[0], "flex", "none");
        update();
        assert(element(children[0])->GetComputedValues().flex_grow() == 0.f);
        assert(element(children[0])->GetComputedValues().flex_shrink() == 0.f);
        ui_set_style_property(engine, children[0], "flex", "initial");
        update();
        assert(element(children[0])->GetComputedValues().flex_shrink() == 1.f);

        // order lays items out and paints them in order-modified document order.
        ui_remove(engine, panel);
        const auto row = ui_create_element(engine, "div");
        ui_set_attribute(engine, row, "style",
                         "display:flex;width:330px;height:40px;align-items:start;column-gap:10px;");
        children.clear();
        for (const char* color : {"#ff0000", "#00ff00", "#0000ff"}) {
            const auto child = ui_create_element(engine, "div");
            ui_set_attribute(engine, child, "style",
                             std::string("flex:0 0 100px;height:20px;background-color:") + color);
            ui_append_child(engine, row, child);
            children.push_back(child);
        }
        ui_append_to_root(engine, row);
        const auto placed = [&](size_t index, float x) {
            update();
            const auto offset =
                element(children.at(index))->GetAbsoluteOffset(Rml::BoxArea::Border) -
                element(row)->GetAbsoluteOffset(Rml::BoxArea::Content);
            if (std::abs(offset.x - x) >= .1f)
                std::fprintf(stderr, "Ordered child %zu: actual %.2f; expected %.2f\n", index,
                             offset.x, x);
            assert(std::abs(offset.x - x) < .1f);
        };
        // Each child paints its own channel: red, green, blue.
        const auto painted = [&](std::initializer_list<int> order) {
            update();
            const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
            assert(frame.draws.size() == order.size());
            auto expected = order.begin();
            for (const auto& draw : frame.draws) {
                const auto& vertex = frame.vertices.at(frame.indices.at(draw.first_index));
                const int channels[] = {vertex.red, vertex.green, vertex.blue};
                for (int channel = 0; channel < 3; ++channel)
                    assert(channels[channel] == (channel == *expected ? 255 : 0));
                ++expected;
            }
        };
        ui_set_style_property(engine, children[2], "order", "-1");
        placed(2, 0);
        placed(0, 110);
        placed(1, 220);
        painted({2, 0, 1});
        // Equal orders keep document order; a positive order moves an item last.
        ui_set_style_property(engine, children[0], "order", "1");
        placed(2, 0);
        placed(1, 110);
        placed(0, 220);
        ui_set_style_property(engine, children[2], "order", "");
        ui_set_style_property(engine, children[0], "order", "");
        placed(0, 0);
        placed(2, 220);
        painted({0, 1, 2});

        // Failed substitution resets order in both layout and painting.
        ui_set_style_property(engine, children[2], "order", "var(--rank)");
        ui_set_style_property(engine, row, "--rank", "-1");
        placed(2, 0);
        painted({2, 0, 1});
        ui_remove_style_property(engine, row, "--rank");
        placed(2, 220);
        painted({0, 1, 2});

        // Shrink-to-fit flex containers measure their items' cyclic inline percentages as auto,
        // zero or none, then resolve them against the measured width.
        ui_remove(engine, row);
        const auto make = [&](const char* style) {
            const auto handle = ui_create_element(engine, "div");
            ui_set_attribute(engine, handle, "style", style);
            return handle;
        };
        // Negative main-axis space is aligned, not discarded or assigned to auto margins.
        const auto tight = make("position:absolute;display:flex;width:10px;height:10px;gap:1px;");
        const auto lead = make("flex:none;width:7px;height:7px;");
        const auto tail = make("flex:none;width:7px;height:7px;");
        ui_append_child(engine, tight, lead);
        ui_append_child(engine, tight, tail);
        ui_append_to_root(engine, tight);
        const auto overflow = [&](const char* axis, const char* justify, float first, float last) {
            ui_set_style_property(engine, tight, "flex-direction", axis);
            ui_set_style_property(engine, tight, "justify-content", justify);
            update();
            const auto offset = [&](UiElementHandle item) {
                const auto delta = element(item)->GetAbsoluteOffset(Rml::BoxArea::Border) -
                                   element(tight)->GetAbsoluteOffset(Rml::BoxArea::Content);
                return axis[0] == 'r' ? delta.x : delta.y;
            };
            assert(offset(lead) == first && offset(tail) == last);
        };
        overflow("row", "center", -2.5f, 5.5f);
        overflow("row", "flex-end", -5, 3);
        overflow("row-reverse", "end", 3, -5);
        overflow("row-reverse", "space-between", 3, -5);
        overflow("row-reverse", "space-around", 8, 0);
        overflow("column-reverse", "space-evenly", 8, 0);
        overflow("column", "right", 0, 8);
        ui_set_style_property(engine, lead, "margin-top", "auto");
        overflow("column", "center", -2.5f, 5.5f);
        // A negative odd layout unit is divided toward zero, also in reverse flow.
        ui_set_style_property(engine, tight, "height", "10.02px");
        overflow("column", "center", -2.484375f, 5.515625f);
        overflow("column-reverse", "center", 5.515625f, -2.484375f);
        ui_remove(engine, tight);

        // Each center discards half a layout unit independently. Combining them
        // before division would put the leading edge on the next painted pixel.
        const auto center_parent =
            make("position:absolute;display:flex;width:100px;justify-content:center;");
        ui_set_attribute(engine, tight, "style",
                         "display:flex;flex:none;width:120px;max-width:87.46px;gap:1px;"
                         "justify-content:center;");
        ui_append_child(engine, center_parent, tight);
        ui_append_to_root(engine, center_parent);
        overflow("row", "center", 36.21875f, 44.21875f);
        assert(element(tight)->GetBox().GetSize().x == 87.453125f);
        assert(element(lead)->GetAbsoluteOffset(Rml::BoxArea::Border).x -
                   element(center_parent)->GetAbsoluteOffset(Rml::BoxArea::Content).x ==
               42.484375f);
        overflow("row-reverse", "center", 44.21875f, 36.21875f);
        // The same layout-unit division applies to a centered grid area in both axes.
        ui_set_attribute(
            engine, center_parent, "style",
            "position:absolute;display:grid;place-items:center;width:100px;height:100px;");
        ui_set_style_property(engine, tight, "height", "7.02px");
        update();
        const auto centered = element(tight)->GetAbsoluteOffset(Rml::BoxArea::Border) -
                              element(center_parent)->GetAbsoluteOffset(Rml::BoxArea::Content);
        assert(centered == Rml::Vector2f(6.265625f, 46.484375f));
        ui_remove(engine, center_parent);

        // Padding, signed margins and gaps take effect in layout units before
        // repeated placement. The last item exposes accumulated rounding.
        const auto strip = make("position:absolute;display:flex;width:400px;padding:6px;gap:10px;");
        for (int i = 0; i < 4; ++i)
            ui_append_child(engine, strip, make("width:24px;height:20px;margin:1.23px;"));
        ui_append_to_root(engine, strip);
        const auto last_offset = [&]() {
            update();
            auto* parent = element(strip);
            return parent->GetChild(3)->GetAbsoluteOffset(Rml::BoxArea::Border) -
                   parent->GetAbsoluteOffset(Rml::BoxArea::Border);
        };
        assert(last_offset() == Rml::Vector2f(116.53125f, 7.21875f));
        ui_set_style_property(engine, strip, "zoom", "1.3");
        ui_set_style_property(engine, strip, "gap", "2.29px");
        ui_set_style_property(engine, strip, "padding", "3.27px");
        assert(last_offset() == Rml::Vector2f(117.875f, 5.84375f));
        for (auto item : ui_element(engine, strip).children)
            ui_set_style_property(engine, item, "margin", "-1.23px");
        assert(last_offset() == Rml::Vector2f(95.5625f, 2.65625f));
        ui_remove(engine, strip);

        const auto column =
            make("position:fixed;top:10px;right:18px;display:flex;flex-direction:column;"
                 "align-items:center;padding:14px 20px;box-sizing:border-box;");
        const auto column_inner =
            make("width:100%;display:flex;flex-direction:column;align-items:center;");
        const auto column_title = make("padding:7px 26px;min-width:0;");
        ui_append_child(engine, column_title, make("width:150px;height:10px;"));
        const auto column_fields = make("width:100%;display:grid;");
        const auto column_field =
            make("display:grid;grid-template-columns:82px minmax(0,1fr);gap:10px;");
        ui_append_child(engine, column_field, make("width:40px;height:10px;"));
        ui_append_child(engine, column_field, make("width:177px;height:10px;"));
        ui_append_child(engine, column_fields, column_field);
        ui_append_child(engine, column_inner, column_title);
        ui_append_child(engine, column_inner, column_fields);
        ui_append_child(engine, column, column_inner);
        ui_append_to_root(engine, column);
        const auto shrink_row =
            make("position:fixed;top:200px;right:18px;display:flex;align-items:start;");
        const auto half = make("width:50%;padding:0 5%;");
        ui_append_child(engine, half, make("width:100px;height:10px;"));
        const auto rest = make("");
        ui_append_child(engine, rest, make("width:60px;height:10px;"));
        ui_append_child(engine, shrink_row, half);
        ui_append_child(engine, shrink_row, rest);
        ui_append_to_root(engine, shrink_row);
        update();
        const auto measured = [&](UiElementHandle handle, float expected, const char* label) {
            const float width = element(handle)->GetBox().GetSize(Rml::BoxArea::Border).x;
            if (std::abs(width - expected) >= .1f) {
                std::fprintf(stderr, "%s: actual %.2f; expected %.2f\n", label, width, expected);
                std::exit(1);
            }
        };
        measured(column, 309, "column panel takes its content width");
        measured(column_inner, 269, "a full percentage width resolves against the measured panel");
        measured(column_title, 202, "a centered item keeps its content width");
        measured(shrink_row, 160, "row panel measures a percentage item by its content");
        measured(half, 96, "a half percentage width and its padding resolve against the row");
        const auto rest_x = element(rest)->GetAbsoluteOffset(Rml::BoxArea::Border).x -
                            element(shrink_row)->GetAbsoluteOffset(Rml::BoxArea::Content).x;
        if (std::abs(rest_x - 96) >= .1f) {
            std::fprintf(stderr, "row rest offset: actual %.2f; expected 96\n", rest_x);
            std::exit(1);
        }

        // An item's percentage min/max widths resolve against its flex container, not against the
        // zero base its own shrink-to-fit measurement sees.
        const auto clamped = [&](const char* panel_style, const char* item_style, int content) {
            const auto clamped_panel =
                make((std::string("position:fixed;top:300px;right:18px;width:356px;display:flex;"
                                  "padding:14px 28px;box-sizing:border-box;") +
                      panel_style)
                         .c_str());
            const auto clamped_inner =
                make("width:100%;display:flex;flex-direction:column;align-items:center;");
            const auto item = make((std::string("padding:7px 26px;border:10px solid transparent;"
                                                "box-sizing:border-box;min-width:0;") +
                                    item_style)
                                       .c_str());
            ui_append_child(engine, item,
                            make(("width:" + std::to_string(content) + "px;height:10px;").c_str()));
            ui_append_child(engine, clamped_inner, item);
            ui_append_child(engine, clamped_panel, clamped_inner);
            ui_append_to_root(engine, clamped_panel);
            return item;
        };
        const auto fits =
            clamped("flex-direction:column;align-items:center;", "max-width:100%;", 150);
        const auto wide =
            clamped("flex-direction:column;align-items:center;", "max-width:100%;", 400);
        const auto calc = clamped("flex-direction:column;align-items:center;",
                                  "max-width:calc(100% - 52px);", 400);
        const auto minimum =
            clamped("flex-direction:column;align-items:center;", "min-width:400px;", 150);
        const auto row_panel =
            make("position:fixed;top:360px;right:18px;width:356px;display:flex;align-items:start;"
                 "padding:14px 28px;box-sizing:border-box;");
        const auto row_max = make("max-width:50%;");
        ui_append_child(engine, row_max, make("width:400px;height:10px;"));
        ui_append_child(engine, row_panel, row_max);
        ui_append_to_root(engine, row_panel);
        update();
        measured(fits, 222, "a percentage maximum leaves fitting content alone");
        measured(wide, 300, "a percentage maximum caps wide content at its container");
        measured(calc, 248, "a percentage maximum in calc() resolves against its container");
        measured(minimum, 400, "a minimum width wins over the available width");
        measured(row_max, 150, "a row item's percentage maximum resolves against its row");

        // A shrink-to-fit row sums its items' max-content contributions: each max-content width,
        // bounded by the flex base size where the item cannot grow or shrink, then by min/max.
        struct Contribution {
            const char* label;
            const char* row;
            std::vector<std::pair<const char*, int>> items;
            float width;
        };
        const std::vector<Contribution> contributions{
            {"growable zero bases", "", {{"flex:1;", 100}, {"flex:1;", 60}}, 160},
            {"a fixed percentage basis", "", {{"flex:0 0 50%;", 100}, {"", 60}}, 160},
            {"zero bases and a gap",
             "column-gap:10px;",
             {{"flex:1 1 0px;", 100}, {"flex:1 1 0px;", 60}},
             170},
            {"an inflexible basis floors and caps", "", {{"flex:0 0 200px;", 100}}, 200},
            {"a definite width caps an inflexible item", "", {{"width:50px;", 100}}, 50},
            {"a maximum width clamps", "", {{"max-width:50px;", 100}}, 50},
            {"edges add to the contribution",
             "",
             {{"margin:0 7px;padding:0 3px;flex:1;", 100}},
             120},
        };
        std::vector<UiElementHandle> rows;
        for (const auto& contribution : contributions) {
            const auto measured_row =
                make((std::string(
                          "position:fixed;top:300px;right:18px;display:flex;align-items:start;") +
                      contribution.row)
                         .c_str());
            for (const auto& [style, content] : contribution.items) {
                const auto item = make(style);
                ui_append_child(
                    engine, item,
                    make(("width:" + std::to_string(content) + "px;height:10px;").c_str()));
                ui_append_child(engine, measured_row, item);
            }
            ui_append_to_root(engine, measured_row);
            rows.push_back(measured_row);
        }
        update();
        for (size_t index = 0; index < rows.size(); ++index)
            measured(rows[index], contributions[index].width, contributions[index].label);
        // Chromium: a nested row may paint past the column's edge without
        // widening its shrink-to-fit ancestor. The paragraph must wrap.
        const auto anchor = make("position:absolute;width:0;height:0;");
        const auto tray =
            make("position:absolute;display:flex;flex-direction:column;padding:10px;");
        const auto card = make("display:flex;flex-direction:column;min-width:160px;padding:8px;");
        const auto stack = make("display:flex;flex-direction:column;min-width:0;");
        const auto highlight = make("display:flex;margin:0 -7px;padding:4px 7px;");
        ui_append_child(engine, highlight, make("height:20px;min-width:0;flex:1;"));
        ui_append_child(engine, stack, highlight);
        const auto paragraph = make("font-size:14px;white-space:normal;");
        ui_set_text(engine, paragraph,
                    "Some text here which is definitely long enough to wrap on multiple lines");
        ui_append_child(engine, stack, paragraph);
        ui_append_child(engine, card, stack);
        ui_append_child(engine, tray, card);
        ui_append_child(engine, anchor, tray);
        ui_append_to_root(engine, anchor);
        update();
        measured(tray, 196, "negative margins do not inflate min-content");
        measured(card, 176, "padding around the minimum width");
        measured(stack, 160, "the stack keeps its allocated width");
        measured(highlight, 174, "the highlighted row still overhangs");

        // A flex item's intrinsic and final lines can have different constraints.
        // Each insertion, text change and resize must use the current ones.
        const auto line_height = [&](UiElementHandle item) {
            update();
            return element(item)->GetBox().GetSize(Rml::BoxArea::Content).y;
        };
        for (int i = 0; i < 3; ++i) {
            const auto item =
                make("width:65.5px;font-size:12px;font-family:Segoe UI;line-height:16px;"
                     "white-space:pre-wrap;flex:none;");
            ui_set_text(engine, item, "word word word word\nnext");
            ui_append_child(engine, stack, item);
            const float narrow = line_height(item);
            assert(narrow >= 48);
            ui_set_style_property(engine, item, "width", "159.5px");
            assert(line_height(item) == 32);
            ui_set_text(engine, item, "word");
            assert(line_height(item) == 16);
            ui_set_style_property(engine, item, "line-height", "19px");
            assert(line_height(item) == 19);
            ui_remove(engine, item);
        }
        ui_remove(engine, anchor);

        // Without automatic minimums the items share the measured width.
        const auto zero_minimums =
            make("position:fixed;top:400px;right:18px;display:flex;align-items:start;");
        std::vector<UiElementHandle> shared;
        for (const int content : {100, 60}) {
            shared.push_back(make("flex:1 1 0px;min-width:0;"));
            ui_append_child(engine, shared.back(),
                            make(("width:" + std::to_string(content) + "px;height:10px;").c_str()));
            ui_append_child(engine, zero_minimums, shared.back());
        }
        ui_append_to_root(engine, zero_minimums);
        update();
        measured(zero_minimums, 160, "zero minimums still measure their content");
        measured(shared[0], 80, "zero minimums share the measured width");
        measured(shared[1], 80, "zero minimums share the measured width equally");
        // A row item whose min-width is auto never shrinks below its min-content width, capped by a
        // definite width and its maximum (CSS Flexbox 4.5); min-width: 0 or clipped overflow lifts it.
        struct Minimum {
            const char* label;
            std::vector<std::pair<const char*, int>> items;
            std::vector<float> widths;
        };
        const std::vector<Minimum> minimums{
            {"zero bases grow from their minimums", {{"flex:1;", 100}, {"flex:1;", 60}}, {100, 60}},
            {"shrinking stops at the minimums",
             {{"flex:0 1 auto;", 100}, {"flex:0 1 auto;", 60}},
             {100, 60}},
            {"zero minimums shrink in proportion",
             {{"flex:0 1 auto;min-width:0;", 100}, {"flex:0 1 auto;min-width:0;", 60}},
             {75, 45}},
            {"clipped overflow has no minimum",
             {{"flex:0 1 auto;overflow:hidden;", 100}, {"flex:0 1 auto;", 60}},
             {60, 60}},
            {"a maximum width caps the minimum",
             {{"flex:0 1 auto;max-width:40px;", 100}, {"flex:0 1 auto;", 60}},
             {40, 60}},
        };
        std::vector<std::vector<UiElementHandle>> minimum_items;
        for (const auto& minimum : minimums) {
            const auto minimum_row = make(
                "position:absolute;left:10px;top:420px;width:120px;display:flex;align-items:start;");
            minimum_items.emplace_back();
            for (const auto& [style, content] : minimum.items) {
                minimum_items.back().push_back(make(style));
                ui_append_child(
                    engine, minimum_items.back().back(),
                    make(("width:" + std::to_string(content) + "px;height:10px;").c_str()));
                ui_append_child(engine, minimum_row, minimum_items.back().back());
            }
            ui_append_to_root(engine, minimum_row);
        }
        update();
        for (size_t row_index = 0; row_index < minimums.size(); ++row_index)
            for (size_t index = 0; index < minimums[row_index].widths.size(); ++index)
                measured(minimum_items[row_index][index], minimums[row_index].widths[index],
                         minimums[row_index].label);
        // A shrink-to-fit row's contributions are bounded by the minimums too.
        const auto zero_basis_row =
            make("position:fixed;top:460px;right:18px;display:flex;align-items:start;");
        const auto zero_basis = make("flex:0 0 0px;");
        ui_append_child(engine, zero_basis, make("width:100px;height:10px;"));
        ui_append_child(engine, zero_basis_row, zero_basis);
        ui_append_to_root(engine, zero_basis_row);
        update();
        measured(zero_basis_row, 100, "an inflexible zero basis contributes its minimum");
        measured(zero_basis, 100, "an inflexible zero basis keeps its minimum");

        // Two centered rows each split the spare space in layout units. Keeping
        // both half-units would move the innermost child across a pixel boundary.
        const auto outer = make("position:absolute;top:0;display:flex;align-items:center;"
                                "width:180px;height:40px;");
        const auto inner = make("display:flex;align-items:center;");
        const auto spacer = make("width:32px;height:23.265625px;");
        const auto caption = make("width:50px;height:13px;");
        ui_append_child(engine, inner, spacer);
        ui_append_child(engine, inner, caption);
        ui_append_child(engine, outer, inner);
        ui_append_to_root(engine, outer);
        const auto top = [&](UiElementHandle item) {
            return element(item)->GetAbsoluteOffset(Rml::BoxArea::Border).y;
        };
        update();
        assert(top(inner) == 8.359375f && top(caption) == 13.484375f);
        ui_set_style_property(engine, spacer, "height", "23.28125px");
        update();
        assert(top(inner) == 8.359375f && top(caption) == 13.5f);
        ui_set_style_property(engine, spacer, "height", "40.015625px");
        update();
        assert(top(inner) == 0.f && top(caption) == 13.5f);
        ui_remove(engine, outer);

        // Chromium 156: actual first-line baselines align mixed fonts and
        // can enlarge the flex line beyond either item's own height.
        struct BaselineCase {
            const char* row;
            const char* first;
            const char* second;
            const char* text;
            float height, first_y, second_y;
        };
        const BaselineCase baseline_cases[]{
            {"", "", "", "2.0 px", 17.390625f, 0, 2},
            {"", "", "white-space:pre;", "2.0 px\nnext", 32.78125f, 0, 2},
            {"", "margin:3px 0 2px;padding:2px 0 4px;", "margin:1px 0 5px;", "2.0 px", 27.796875f,
             3, 7},
            {"flex-wrap:wrap-reverse;", "", "", "2.0 px", 17.390625f, 0, 2},
        };
        for (const auto& sample : baseline_cases) {
            const auto baseline_row = make(
                (std::string(
                     "position:absolute;left:0;top:0;width:300px;display:flex;"
                     "align-items:baseline;font-size:12px;line-height:1.4;font-family:Segoe UI;") +
                 sample.row)
                    .c_str());
            const auto first = make(sample.first);
            const auto second =
                make((std::string("font-size:11px;line-height:1.4;font-family:Consolas;") +
                      sample.second)
                         .c_str());
            ui_set_text(engine, first, "Screen-space error");
            ui_set_text(engine, second, sample.text);
            ui_append_child(engine, baseline_row, first);
            ui_append_child(engine, baseline_row, second);
            ui_append_to_root(engine, baseline_row);
            update();
            const auto height = element(baseline_row)->GetBox().GetSize().y;
            const auto first_y = element(first)->GetAbsoluteOffset(Rml::BoxArea::Border).y;
            const auto second_y = element(second)->GetAbsoluteOffset(Rml::BoxArea::Border).y;
            if (std::abs(height - sample.height) > .03f ||
                std::abs(first_y - sample.first_y) > .03f ||
                std::abs(second_y - sample.second_y) > .03f) {
                std::fprintf(stderr, "flex baseline: height %.3f, offsets %.3f %.3f\n", height,
                             first_y, second_y);
                throw std::runtime_error("flex first-line baseline differs from Chromium");
            }
            ui_remove(engine, baseline_row);
        }
    }
    {
        Engine engine;
        const auto row = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, row, "style",
            "position:relative;display:flex;align-items:center;justify-content:flex-end;"
            "width:132px;height:63px;padding:8px 11px 6px 12px;border:2px solid black;");
        const auto sibling = ui_create_element(engine, "div");
        ui_set_attribute(engine, sibling, "style", "width:33px;height:21px;");
        ui_append_child(engine, row, sibling);
        const auto marker = ui_create_element(engine, "div");
        ui_set_attribute(engine, marker, "style",
                         "position:absolute;width:17px;height:16px;margin:1px 5px 3px 4px;");
        ui_append_child(engine, row, marker);
        ui_append_to_root(engine, row);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        const auto check = [&](float x, float y) {
            pal::update_ui_rml_runtime(runtime, 640, 480);
            auto* element = runtime.projected_elements.at(marker.value).element;
            assert(element->GetAbsoluteOffset(Rml::BoxArea::Border) == Rml::Vector2f(x, y));
        };
        // The static position aligns the margin box as the only flex item. Each
        // definite inset supersedes that position on its own axis only.
        check(124, 32.5f);
        ui_set_style_property(engine, marker, "left", "8px");
        check(14, 32.5f);
        ui_set_style_property(engine, marker, "top", "12px");
        check(14, 15);
        static_cast<void>(ui_remove_style_property(engine, marker, "top"));
        check(14, 32.5f);
        static_cast<void>(ui_remove_style_property(engine, marker, "left"));
        check(124, 32.5f);
        ui_set_style_property(engine, row, "flex-direction", "column-reverse");
        check(71, 11);
        ui_set_style_property(engine, marker, "align-self", "flex-end");
        check(124, 11);
    }
    {
        // The parent probes auto heights before placement. Only the settled
        // boxes of these ordinary nested flex items should reach OnLayout.
        class Probe final : public Rml::Element {
        public:
            using Rml::Element::Element;
            void OnLayout() override { ++layouts; }
            int layouts = 0;
        };
        Engine engine;
        Rml::ElementInstancerGeneric<Probe> instancer;
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        Rml::Factory::RegisterElementInstancer("probe", &instancer);
        auto* document = runtime.context->CreateDocument();
        // Fix the document width so it does not also request a max-content layout.
        document->SetProperty("width", "640px");
        document->SetInnerRML(
            "<div style='display:flex;flex-direction:column;width:160px;height:180px'>"
            "<probe id='row' style='display:flex;align-items:start;flex:none'>"
            "<probe id='column' style='display:flex;flex-direction:column;width:90px;flex:none'>"
            "<probe id='content' style='display:block;flex:none'>"
            "<div id='item' style='display:block;height:20px;'/></probe>"
            "<div style='height:12px;flex:none'/>"
            "</probe></probe></div>");
        document->Show();
        runtime.context->Update();
        auto* row = static_cast<Probe*>(document->GetElementById("row"));
        auto* column = static_cast<Probe*>(document->GetElementById("column"));
        auto* content = static_cast<Probe*>(document->GetElementById("content"));
        auto* item = document->GetElementById("item");
        assert(row && column && content && item);
        for (const int height : {25, 30, 20}) {
            row->layouts = column->layouts = content->layouts = 0;
            item->SetProperty("height", std::to_string(height) + "px");
            runtime.context->Update();
            assert(row->GetClientHeight() == height + 12);
            assert(column->GetClientHeight() == height + 12);
            assert(row->layouts == 1 && column->layouts == 1);
            // The block's natural height needs one probe and one final layout,
            // not a new probe for each containing height of the column.
            assert(content->layouts == 2);
        }
        // A definite final height can change a descendant percentage. The
        // provisional measurement must not replace the final arrangement.
        column->SetProperty("height", "100px");
        content->SetProperty("height", "50%");
        item->SetProperty("height", "100%");
        runtime.context->Update();
        assert(row->GetClientHeight() == 100 && item->GetClientHeight() == 50);
        column->SetProperty("height", "80px");
        runtime.context->Update();
        assert(row->GetClientHeight() == 80 && item->GetClientHeight() == 40);
        document->Close();
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
}
