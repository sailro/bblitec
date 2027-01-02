#include "pal_ui_packaged_mirror.hpp"
#include "pal_ui_rml.cpp"
#include "ui-text-content.hpp"
#include <RmlUi/Core/ElementScroll.h>
#include <cassert>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::vector<std::uint8_t> read_binary_file(const std::string&) {
    throw std::runtime_error("Unexpected fixture binary read");
}
OwnedBinaryBytes read_binary_file_owned(const std::string&) {
    throw std::runtime_error("Unexpected fixture binary read");
}
void set_http_document_origin(std::string_view) {}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() {
    using namespace bbl;
    SDL_SetAssertionHandler(
        [](const SDL_AssertData* data, void*) {
            std::cerr << "SDL assertion: " << data->condition << " at " << data->filename << ':'
                      << data->linenum << '\n';
            return SDL_ASSERTION_ABORT;
        },
        nullptr);
    assert(SDL_Init(SDL_INIT_VIDEO));
    SDL_Window* window = SDL_CreateWindow("UI markup fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto detached = ui_create_element(engine, "div");
        const auto root = ui_create_element(engine, "div");
        const auto child = ui_create_element(engine, "span");
        ui_set_attribute(engine, detached, "id", "target");
        ui_set_attribute(engine, child, "id", "target");
        assert(!ui_find_element_by_id(engine, "target"));
        ui_append_child(engine, root, child);
        ui_append_to_root(engine, root);
        assert(ui_find_element_by_id(engine, "target")->value == child.value);
        ui_append_to_root(engine, detached);
        assert(ui_find_element_by_id(engine, "target")->value == child.value);
        ui_append_to_root(engine, root);
        assert(ui_find_element_by_id(engine, "target")->value == detached.value);
        ui_remove(engine, detached);
        assert(ui_find_element_by_id(engine, "target")->value == child.value);
        ui_remove(engine, root);
        assert(!ui_find_element_by_id(engine, "target") && !ui_find_element_by_id(engine, ""));
        const auto markup = ui_create_element(engine, "div");
        ui_set_inner_rml(engine, markup, "<span>a&rsquo;b&mdash;c</span>");
        ui_append_to_root(engine, markup);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* projected = runtime.projected_elements.at(markup.value).element;
        assert(projected);
        assert(text_content(*projected) == "a\xE2\x80\x99"
                                           "b\xE2\x80\x94"
                                           "c");
        ui_set_inner_rml(engine, markup,
                         "<span>&ldquo;new&rdquo;&nbsp;&copy;&hellip;&Eacute;&LT;</span>");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(runtime.projected_elements.at(markup.value).element == projected);
        assert(text_content(*projected) ==
               "\xE2\x80\x9Cnew\xE2\x80\x9D\xC2\xA0\xC2\xA9\xE2\x80\xA6\xC3\x89<");
        ui_set_text(engine, markup, "literal &rsquo; <span> &mdash;");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text_content(*projected) == "literal &rsquo; <span> &mdash;");
        const std::string emoji_text = "literal &rsquo; <span> &mdash; \xF0\x9F\x8E\xAE";
        ui_set_text(engine, markup, emoji_text);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text_content(*projected) == emoji_text);
    }
    {
        // Appended text nodes keep literal HTML characters, preserve sibling projection
        // identity across flex/block display switches, merge adjacent text in flex boxes,
        // and collapse whitespace-only text items in flex containers.
        Engine engine;
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "id", "panel");
        ui_set_text(engine, panel, "prefix");
        const auto child = ui_create_element(engine, "span");
        ui_set_text(engine, child, "child");
        ui_append_text(engine, panel, "first");
        ui_append_child(engine, panel, child);
        ui_append_text(engine, panel, "last");
        ui_append_to_root(engine, panel);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* raw = runtime.projected_elements.at(panel.value).element;
        auto* child_raw = runtime.projected_elements.at(child.value).element;
        assert(text_content(*raw) == "prefixfirstchildlast");
        ui_append_child(engine, panel, ui_create_text_node(engine, " &lt;<b>tail</b>"));
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text_content(*raw) == "prefixfirstchildlast &lt;<b>tail</b>");
        assert(runtime.projected_elements.at(child.value).element == child_raw);
        ui_set_text(engine, child, "updated");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text_content(*raw) == "prefixfirstupdatedlast &lt;<b>tail</b>");
        ui_set_style_property(engine, panel, "display", "flex");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text_content(*raw) == "prefixfirstupdatedlast &lt;<b>tail</b>");
        assert(runtime.projected_elements.at(child.value).element == child_raw);
        ui_set_style_property(engine, panel, "display", "block");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(runtime.projected_elements.at(child.value).element == child_raw);
        ui_set_text(engine, panel, "replacement");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(text_content(*raw) == "replacement" && ui_element(engine, panel).children.empty());
        const auto flex = ui_create_element(engine, "div");
        ui_set_attribute(engine, flex, "style", "display:flex;width:200px;height:40px;");
        const auto label = ui_create_text_node(engine, "visible");
        ui_append_child(engine, flex, label);
        ui_append_to_root(engine, flex);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        auto* label_raw = runtime.projected_elements.at(label.value).element;
        assert(label_raw->GetBox().GetSize().x > 0.f);
        assert(label_raw->GetBox().GetSize().y > 0.f);
        ui_append_text(engine, flex, " adjacent");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(ui_element(engine, flex).children.size() == 1);
        assert(text_content(*runtime.projected_elements.at(flex.value).element) ==
               "visible adjacent");
        ui_set_text(engine, label, " \t");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        assert(runtime.projected_elements.at(label.value).element->GetComputedValues().display() ==
               Rml::Style::Display::None);
    }
    {
        Engine engine;
        const auto sheet = ui_create_element(engine, "style");
        ui_add_class_style(engine, sheet, "history", "scrollbar-width:thin;");
        ui_add_style_rule(engine, sheet,
                          {.primary = "history",
                           .style = "width:12px;height:10px;",
                           .scrollbar = UiScrollbarPart::Scrollbar});
        ui_add_style_rule(engine, sheet,
                          {.primary = "history",
                           .style = "background-color:#abcdef;",
                           .scrollbar = UiScrollbarPart::Thumb});
        ui_add_style_rule(engine, sheet,
                          {.primary = "history",
                           .style = "background-color:#fedcba;",
                           .hover = true,
                           .scrollbar = UiScrollbarPart::Thumb});
        ui_append_to_root(engine, sheet);
        const auto root = ui_create_element(engine, "div");
        ui_set_attribute(engine, root, "style", "scrollbar-color:rgb(33, 66, 99) transparent;");
        const auto panel = ui_create_element(engine, "div");
        ui_set_attribute(engine, panel, "class", "history");
        ui_set_attribute(engine, panel, "style", "width:160px;height:100px;overflow:auto;");
        ui_set_inner_rml(engine, panel,
                         "<div style='width:300px;height:260px;'>"
                         "<div id='nested' style='width:60px;height:60px;overflow:auto;'>"
                         "<div style='width:180px;height:180px;'></div></div></div>");
        ui_append_child(engine, root, panel);
        ui_append_to_root(engine, root);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* owner = runtime.projected_elements.at(panel.value).element;
        auto* nested = runtime.document->GetElementById("nested");
        const auto scrollbar = [](Rml::Element* element, Rml::ElementScroll::Orientation axis) {
            return element->GetElementScroll()->GetScrollbar(axis);
        };
        const auto thumb = [&](Rml::Element* element) {
            auto* bar = scrollbar(element, Rml::ElementScroll::VERTICAL);
            for (int i = 0; i < bar->GetNumChildren(true); ++i) {
                if (bar->GetChild(i)->GetTagName() == "sliderbar")
                    return bar->GetChild(i);
            }
            return static_cast<Rml::Element*>(nullptr);
        };
        const auto expect_size = [](Rml::Element* element, float vertical, float horizontal) {
            assert(std::abs(
                       element->GetElementScroll()->GetScrollbarSize(Rml::ElementScroll::VERTICAL) -
                       vertical) < .01f);
            assert(std::abs(element->GetElementScroll()->GetScrollbarSize(
                                Rml::ElementScroll::HORIZONTAL) -
                            horizontal) < .01f);
        };
        // The default and thin scrollbars follow display density but not page zoom.
        const auto density = [&](float ratio) {
            runtime.context->SetDensityIndependentPixelRatio(ratio);
            runtime.context->Update();
        };
        expect_size(owner, 10, 10);
        ui_set_style_property(engine, root, "zoom", "1.3");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 10, 10);
        expect_size(nested, 15, 15);
        assert(thumb(owner)->GetBox().GetSize().x == 6.f);
        assert(std::abs(owner->GetClientWidth() - 198.f) < .01f);
        density(1.5f);
        expect_size(owner, 15, 15);
        expect_size(nested, 22.5f, 22.5f);
        density(1.f);
        ui_remove_style_property(engine, root, "zoom");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(nested, 15, 15); // Width does not inherit; colors do.
        assert(thumb(owner)->GetComputedValues().background_color() == Rml::Colourb(33, 66, 99));
        assert(thumb(nested)->GetComputedValues().background_color() == Rml::Colourb(33, 66, 99));
        assert(std::abs(owner->GetClientWidth() - 150) < .01f);
        ui_set_style_property(engine, panel, "scrollbar-width", "none");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 0, 0);
        owner->SetScrollTop(50);
        assert(owner->GetScrollTop() == 50);
        assert(std::abs(owner->GetClientWidth() - 160) < .01f);
        ui_set_style_property(engine, panel, "scrollbar-width", "auto");
        ui_set_style_property(engine, panel, "scrollbar-color", "auto");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 12, 10);
        // Author scrollbar dimensions scale with zoom, then take whole CSS pixels.
        ui_set_style_property(engine, root, "zoom", "1.5");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 18, 15);
        expect_size(nested, 15, 15);
        ui_set_style_property(engine, root, "zoom", "1.3");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 15, 13);
        // The authored 10px and thin theme's 10px have identical declarations
        // but different zoom behavior. Changing origin invalidates the track.
        ui_set_style_property(engine, panel, "scrollbar-width", "thin");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 10, 10);
        ui_set_style_property(engine, panel, "scrollbar-width", "auto");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 15, 13);
        assert(scrollbar(owner, Rml::ElementScroll::VERTICAL)->GetBox().GetSize().x == 15.f);
        assert(scrollbar(owner, Rml::ElementScroll::HORIZONTAL)->GetBox().GetSize().y == 13.f);
        expect_size(nested, 15, 15);
        density(1.5f);
        expect_size(owner, 22.5f, 19.5f);
        expect_size(nested, 22.5f, 22.5f);
        density(1.f);
        ui_remove_style_property(engine, root, "zoom");
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(nested, 15, 15); // Vendor rules cannot leak into a descendant.
        assert(thumb(owner)->GetComputedValues().background_color() ==
               Rml::Colourb(0xab, 0xcd, 0xef));
        thumb(owner)->SetPseudoClass("hover", true);
        runtime.context->Update();
        assert(thumb(owner)->GetComputedValues().background_color() ==
               Rml::Colourb(0xfe, 0xdc, 0xba));
        ui_remove(engine, sheet);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        expect_size(owner, 15, 15);
    }
    {
        Engine engine;
        const auto box = ui_create_element(engine, "div");
        ui_set_attribute(engine, box, "style",
                         "position:absolute;left:250px;top:10px;width:40px;height:40px;"
                         "border:6px solid transparent;padding:4px;background-color:#f01234;");
        ui_append_to_root(engine, box);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* element = runtime.projected_elements.at(box.value).element;
        for (const auto& [clip, area] : std::array{std::pair{"border-box", Rml::BoxArea::Border},
                                                   std::pair{"padding-box", Rml::BoxArea::Padding},
                                                   std::pair{"content-box", Rml::BoxArea::Content},
                                                   std::pair{"border-box", Rml::BoxArea::Border}}) {
            ui_set_style_property(engine, box, "background-clip", clip);
            pal::update_ui_rml_runtime(runtime, 640, 480);
            const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
            float min_x = 1e6f, max_x = -1e6f;
            for (const auto& vertex : frame.vertices) {
                if (vertex.red == 0xf0 && vertex.green == 0x12 && vertex.blue == 0x34 &&
                    vertex.alpha == 255) {
                    min_x = std::min(min_x, vertex.x);
                    max_x = std::max(max_x, vertex.x);
                }
            }
            const auto offset = element->GetAbsoluteOffset(area);
            const auto size = element->GetBox().GetSize(area);
            assert(std::abs(min_x - offset.x) < .01f);
            assert(std::abs(max_x - offset.x - size.x) < .01f);
        }
    }
    {
        static const bbl::pal::PackagedFetchEntry entries[] = {
            {"assets/ui/icon.png", "http://localhost:5173/assets/ui/icon.png",
             "assets/deadbeef-icon.png"},
        };
        bbl::pal::register_packaged_responses(
            "http://localhost:5173/",
            [](const std::string& output) { return "packaged/" + output; }, entries);
        bbl::pal::sync_ui_packaged_responses();
        const auto resolved =
            bbl::pal::resolve_ui_packaged_path("/assets/ui/icon.png", "assets/ui/icon.png");
        assert(resolved && *resolved == "packaged/assets/deadbeef-icon.png");
        const auto resolved_abs = bbl::pal::resolve_ui_packaged_path(
            "http://localhost:5173/assets/ui/icon.png", "assets/ui/icon.png");
        assert(resolved_abs && *resolved_abs == "packaged/assets/deadbeef-icon.png");
        assert(
            !bbl::pal::resolve_ui_packaged_path("/assets/ui/missing.png", "assets/ui/missing.png"));
        const auto parsed_abs =
            bbl::pal::ui_parse_svg_image_href("http://localhost:5173/assets/ui/icon.png?v=1");
        assert(parsed_abs && !parsed_abs->base64 && parsed_abs->path == "assets/ui/icon.png");
        const auto parsed_data = bbl::pal::ui_parse_svg_image_href("data:image/png;base64,AA==");
        assert(parsed_data && parsed_data->base64 == "AA==");
        assert(!bbl::pal::ui_parse_svg_image_href("javascript:alert(1)"));
        assert(!bbl::pal::ui_parse_svg_image_href("/assets/ui/icon.svg"));
        assert(bbl::pal::ui_parse_svg_image_href("DATA:image/PNG;name=a;BASE64,AA=="));
        assert(!bbl::pal::ui_parse_svg_image_href("data:image/gif;base64,AA=="));
        assert(!bbl::pal::ui_parse_svg_image_href("data:image/png,AA=="));
#if BBLITE_UI_SVG_IMAGES
        for (const std::string head : {"data:image/png;base64", "Data:image/PNG;name=a;Base64"})
            assert(bbl::inline_svg_images("<image data-bbl-href=\"" + head + ",AA==\"/>") ==
                   "<image href=\"data:image/png;base64,AA==\"/>");
#endif
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
}
