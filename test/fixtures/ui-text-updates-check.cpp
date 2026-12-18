#include "pal_ui_rml.cpp"
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

void check_hidden_hud(SDL_Window* window) {
    using namespace bbl;
    using namespace bbl::pal;
    Engine engine;
    const auto root = ui_create_element(engine, "main");
    ui_set_attribute(
        engine, root, "style",
        "position:fixed;inset:0;pointer-events:none;z-index:10;font-family:Verdana,sans-serif;"
        "color:white;");
    ui_append_to_root(engine, root);
    const auto hud = ui_create_element(engine, "div");
    ui_set_attribute(engine, hud, "style",
                     "position:absolute;top:0;right:0;left:0;text-align:center;"
                     "font-effect:glow(0px 8px 3px 3px rgb(17,17,17));");
    ui_set_boolean_attribute(engine, hud, "hidden", true);
    ui_append_child(engine, root, hud);
    const auto counter = ui_create_element(engine, "div");
    ui_set_attribute(engine, counter, "style", "height:30px;font-size:20px;line-height:30px;");
    ui_set_text(engine, counter, "throw 1 / 3");
    ui_append_child(engine, hud, counter);
    const auto score = ui_create_element(engine, "div");
    ui_set_attribute(engine, score, "style",
                     "height:30px;color:#aa0099;font-size:24px;font-weight:bold;line-height:30px;"
                     "font-effect:glow(0px 3px 0px 0px rgb(187,187,187));");
    ui_set_text(engine, score, "0 points");
    ui_append_child(engine, hud, score);
    UiRmlRuntime runtime(engine, window, 640, 480);
    const auto record = [&]() -> const UiRenderFrame& {
        update_ui_rml_runtime(runtime, 640, 480);
        return record_ui_rml_frame(runtime, 640, 480);
    };
    assert(record().draws.empty());
    ui_set_boolean_attribute(engine, hud, "hidden", false);
    const auto& frame = record();
    for (const auto handle : {counter, score}) {
        auto* raw = runtime.projected_elements.at(handle.value).element;
        auto* text = dynamic_cast<Rml::ElementText*>(raw->GetChild(0));
        assert(text && text->GetFontFaceHandle());
        assert(text->GetText() == (handle == counter ? "throw 1 / 3" : "0 points"));
    }
    const auto visible_glyphs = [&](std::uint8_t red, std::uint8_t green, std::uint8_t blue,
                                    float top, float bottom) {
        std::size_t count = 0;
        for (const auto& draw : frame.draws) {
            if (!draw.texture_id || !draw.scissor_width || !draw.scissor_height)
                continue;
            const auto texture =
                std::find_if(frame.textures.begin(), frame.textures.end(),
                             [&](const auto& value) { return value.id == draw.texture_id; });
            assert(texture != frame.textures.end() && texture->rgba);
            if (std::none_of(texture->rgba->begin(), texture->rgba->end(),
                             [](auto value) { return value != 0; }))
                continue;
            for (std::size_t i = draw.first_index; i < draw.first_index + draw.index_count; ++i) {
                const auto& vertex = frame.vertices.at(frame.indices.at(i));
                if (vertex.red == red && vertex.green == green && vertex.blue == blue &&
                    vertex.alpha > 0 && vertex.x > 200 && vertex.x < 440 && vertex.y >= top &&
                    vertex.y <= bottom)
                    ++count;
            }
        }
        return count;
    };
    assert(visible_glyphs(255, 255, 255, 0, 30) >= 12);
    assert(visible_glyphs(170, 0, 153, 30, 60) >= 12);

    ui_set_text(engine, counter, "throw 2 / 3");
    ui_set_text(engine, score, "120 points");
    ui_set_style_property(engine, root, "font-family", "'Not,a real font', 'Verdana', sans-serif");
    static_cast<void>(record());
    assert(visible_glyphs(255, 255, 255, 0, 30) >= 12);
    assert(visible_glyphs(170, 0, 153, 30, 60) >= 12);
    ui_set_boolean_attribute(engine, hud, "hidden", true);
    assert(record().draws.empty());
    ui_set_boolean_attribute(engine, hud, "hidden", false);
    static_cast<void>(record());
    assert(visible_glyphs(255, 255, 255, 0, 30) >= 12);
    assert(visible_glyphs(170, 0, 153, 30, 60) >= 12);
}

int main() {
    using namespace bbl;
    using namespace bbl::pal;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Text update fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto parent = ui_create_element(engine, "div");
        ui_set_attribute(engine, parent, "style", "font-size:16px;display:block;");
        ui_append_to_root(engine, parent);
        const auto leaf = [&](const char* style) {
            const auto handle = ui_create_element(engine, "span");
            ui_set_attribute(engine, handle, "style", style);
            ui_set_text(engine, handle, "Short");
            ui_append_child(engine, parent, handle);
            return handle;
        };
        const auto plain = leaf("display:inline-block;");
        const auto flex = leaf("display:flex;");
        const auto grid = leaf("display:grid;grid-template-columns:1fr;");
        const auto outlined = leaf("display:inline-block;--bbl-outline:1px solid red;");
        UiRmlRuntime runtime(engine, window, 640, 480);
        const auto update = [&] { update_ui_rml_runtime(runtime, 640, 480); };
        const auto raw = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value).element;
        };
        const auto text = [&](UiElementHandle handle) {
            auto* element = raw(handle)->GetChild(0);
            if (runtime.projected_elements.at(handle.value).text_wrapped)
                element = element->GetChild(0);
            auto* result = dynamic_cast<Rml::ElementText*>(element);
            assert(result);
            return result;
        };
        update();
        auto* plain_text = text(plain);
        auto* flex_text = text(flex);
        auto* grid_text = text(grid);
        auto* flex_wrapper = raw(flex)->GetChild(0);
        auto* grid_wrapper = raw(grid)->GetChild(0);
        const auto initial_width = raw(plain)->GetBox().GetSize().x;
        ui_set_text(engine, plain, "A much longer plain label");
        ui_set_text(engine, flex, "Changed flex label");
        ui_set_text(engine, grid, "Changed grid label");
        update();
        assert(text(plain) == plain_text && text(flex) == flex_text && text(grid) == grid_text);
        assert(raw(flex)->GetChild(0) == flex_wrapper && raw(grid)->GetChild(0) == grid_wrapper);
        assert(plain_text->GetText() == "A much longer plain label");
        assert(raw(plain)->GetBox().GetSize().x > initial_width * 2);
        const auto& ring = runtime.projected_elements.at(outlined.value).outline_ring;
        assert(ring && ring->element && ring->element->GetParentNode() == raw(outlined));
        static_cast<void>(record_ui_rml_frame(runtime, 640, 480));
        ui_set_style_property(engine, plain, "font-family", "system-ui");
        ui_set_style_property(engine, plain, "font-weight", "600");
        update();
        const auto single_face = text(plain)->GetFontFaceHandle();
        const auto single_width = raw(plain)->GetBox().GetSize().x;
        ui_set_style_property(engine, plain, "font-family", "system-ui, system-ui");
        update();
        assert(text(plain)->GetFontFaceHandle() == single_face);
        ui_set_style_property(engine, parent, "font-family", "monospace");
        ui_set_attribute(engine, plain, "style",
                         "display:inline-block;font-weight:600;"
                         "font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;");
        update();
        // A distinct fallback list may need its own handle, but must keep the
        // primary face (and its metrics) despite the inherited family change.
        const auto list_face = text(plain)->GetFontFaceHandle();
        auto* fonts = Rml::GetFontEngineInterface();
        assert(&fonts->GetFontMetrics(list_face) == &fonts->GetFontMetrics(single_face));
        assert(raw(plain)->GetBox().GetSize().x == single_width);

        // An inherited font change in the same batch must still project style.
        const auto previous_width = raw(plain)->GetBox().GetSize().x;
        ui_set_text(engine, plain, "A much longer plain label!");
        ui_set_attribute(engine, parent, "style", "font-size:32px;display:block;");
        assert(!engine.ui_only_text_changed_since(runtime.projected_revision,
                                                  runtime.projected_text_revision));
        update();
        assert(raw(plain)->GetComputedValues().font_size() == 32);
        assert(raw(plain)->GetBox().GetSize().x > previous_width * 1.8f);

        // Empty and whitespace transitions may change :empty and wrapper display.
        ui_set_text(engine, plain, "");
        assert(!engine.ui_only_text_changed_since(runtime.projected_revision,
                                                  runtime.projected_text_revision));
        update();
        assert(raw(plain)->Matches(":empty"));
        ui_set_text(engine, plain, "Restored");
        ui_set_text(engine, flex, " ");
        update();
        assert(!raw(plain)->Matches(":empty"));
        assert(raw(flex)->GetChild(0)->GetComputedValues().display() == Rml::Style::Display::None);
        ui_set_text(engine, flex, "Visible");
        update();
        assert(raw(flex)->GetChild(0)->GetComputedValues().display() != Rml::Style::Display::None);

        // Emoji presentation needs the existing markup projection.
        const std::string emoji = "Heart \xe2\x9d\xa4\xef\xb8\x8f";
        assert(ui_text_needs_emoji_normalization(emoji));
        ui_set_text(engine, plain, emoji);
        assert(!engine.ui_only_text_changed_since(runtime.projected_revision,
                                                  runtime.projected_text_revision));
        update();
        assert(raw(plain)->GetChild(0)->GetTagName() == "span");
        static_cast<void>(record_ui_rml_frame(runtime, 640, 480));
    }
    {
        Engine engine;
        const auto label = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, label, "style",
            "position:absolute;left:40px;top:40px;display:flex;pointer-events:auto;font:20px Arial;");
        const auto text = ui_create_text_node(engine, "Sample");
        ui_append_child(engine, label, text);
        ui_append_to_root(engine, label);
        UiRmlRuntime runtime(engine, window, 640, 480);
        const auto check = [&] {
            update_ui_rml_runtime(runtime, 640, 480);
            auto* box = runtime.projected_elements.at(text.value).element;
            const auto size = box->GetBox().GetSize();
            const auto point = box->GetAbsoluteOffset(Rml::BoxArea::Content) + size * 0.5f;
            assert(size.x > 0 && size.y > 0);
            auto* hit = runtime.context->GetElementAtPoint(point);
            assert(runtime.event_path(hit).front() == DomEventTarget::node(label.value));
        };
        check();
        const auto sibling = ui_create_element(engine, "div");
        ui_append_to_root(engine, sibling);
        check();
        ui_set_style_property(engine, label, "display", "grid");
        ui_set_text(engine, text, "Second");
        check();
        ui_set_style_property(engine, label, "display", "flex");
        check();
    }
    {
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_add_class_style(engine, sheet, "row", "display:flex;align-items:center;gap:4px;");
        ui_add_class_style(engine, sheet, "grid", "display:grid;grid-template-columns:1fr;");
        ui_append_to_root(engine, sheet);
        // A specialized instancer must still wrap text during the initial projection.
        const auto summary = ui_create_element(engine, "summary");
        ui_set_attribute(engine, summary, "class", "row");
        const auto caption = ui_create_text_node(engine, "caption");
        ui_append_child(engine, summary, caption);
        ui_append_to_root(engine, summary);
        UiRmlRuntime runtime(engine, window, 640, 480);
        assert(runtime.projected_elements.at(caption.value).text_wrapped);
        for (const char* tag : {"span", "button"}) {
            const auto group = ui_create_element(engine, tag);
            ui_set_attribute(engine, group, "class", "row");
            const auto label = ui_create_text_node(engine, "abc");
            const auto image = ui_create_element(engine, "i");
            ui_set_attribute(engine, image, "style", "width:6px;height:7px;");
            ui_append_child(engine, group, image);
            ui_append_child(engine, group, label);
            // A host can start empty and acquire text after projection.
            const auto late = ui_create_element(engine, tag);
            ui_append_to_root(engine, late);
            update_ui_rml_runtime(runtime, 640, 480);
            ui_append_to_root(engine, group);
            ui_set_text(engine, late, "new");
            ui_set_attribute(engine, late, "class", "row");
            const auto leaf = ui_create_element(engine, tag);
            ui_set_attribute(engine, leaf, "class", "grid");
            ui_set_text(engine, leaf, "xyz");
            ui_append_to_root(engine, leaf);
            // The first style pass must create anonymous items before measuring the row.
            runtime.sync_tree();
            runtime.context->Update();
            const auto& text = runtime.projected_elements.at(label.value);
            assert(runtime.projected_elements.at(late.value).text_wrapped);
            assert(text.text_wrapped);
            assert(text.element->GetBox().GetSize().x > 0);
            assert(runtime.projected_elements.at(leaf.value).text_wrapped);
            const auto check = [&](const char* cls, bool wrap) {
                ui_set_attribute(engine, group, "class", cls);
                ui_set_attribute(engine, leaf, "class", cls);
                update_ui_rml_runtime(runtime, 640, 480);
                assert(text.text_wrapped == wrap);
                assert(runtime.projected_elements.at(leaf.value).text_wrapped == wrap);
                assert(runtime.projected_elements.at(group.value).element->GetChild(0) ==
                       runtime.projected_elements.at(image.value).element);
            };
            check("", false);
            check("row", true);
            check("grid", true);
            ui_remove(engine, leaf);
            ui_remove(engine, group);
            ui_remove(engine, late);
            update_ui_rml_runtime(runtime, 640, 480);
            ui_set_attribute(engine, group, "class", "");
            ui_set_text(engine, label, "again");
            ui_append_to_root(engine, group);
            update_ui_rml_runtime(runtime, 640, 480);
            assert(!runtime.projected_elements.at(label.value).text_wrapped);
            ui_set_attribute(engine, group, "class", "row");
            runtime.sync_tree();
            runtime.context->Update();
            assert(runtime.projected_elements.at(label.value).text_wrapped);
        }
    }
    {
        Engine engine;
        const auto parent = ui_create_element(engine, "div");
        ui_set_attribute(engine, parent, "style", "font-effect:shadow(0px 2px black);");
        ui_append_to_root(engine, parent);
        const auto child = [&](const char* tag, UiElementHandle owner) {
            const auto handle = ui_create_element(engine, tag);
            ui_append_child(engine, owner, handle);
            return handle;
        };
        const auto label = child("label", parent);
        const auto button = child("button", parent);
        const auto caption = child("span", button);
        ui_set_text(engine, caption, "Apply");
        const auto input = child("input", parent);
        const auto select = child("select", parent);
        const auto area = child("textarea", parent);
        UiRmlRuntime runtime(engine, window, 640, 480);
        const auto shadow = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value)
                .element->GetComputedValues()
                .has_font_effect();
        };
        update_ui_rml_runtime(runtime, 640, 480);
        assert(shadow(parent) && shadow(label));
        assert(!shadow(button) && !shadow(caption) && !shadow(input) && !shadow(select) &&
               !shadow(area));
        for (const auto* value :
             {"inherit", "initial", "unset", "revert", "shadow(1px 0px red)", "none"}) {
            ui_set_style_property(engine, button, "font-effect", value);
            update_ui_rml_runtime(runtime, 640, 480);
            const auto keyword = std::string_view(value);
            const bool expected =
                keyword == "inherit" || keyword == "unset" || keyword.starts_with("shadow(");
            assert(shadow(button) == expected && shadow(caption) == expected);
        }
    }
    check_hidden_hud(window);
    SDL_DestroyWindow(window);
    SDL_Quit();
}
