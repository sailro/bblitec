#include "pal_ui_rml.cpp"
#include <array>
#include <cassert>
#include <cstdio>
#include <cstdlib>

namespace bbl::pal {
std::string asset_path(std::string_view) {
    throw std::runtime_error("Unexpected fixture asset read");
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

namespace {
void require(bool condition, const char* what) {
    if (!condition)
        throw std::runtime_error(what);
}

// Chromium 152's coverage (0-255) of a light 13.333px Arial select's arrow,
// 12x8 pixels around its center, and of a closed 12px Segoe UI disclosure
// marker from its summary's padding-box origin, rows 5 to 12.
constexpr std::array<int, 96> chromium_chevron{
    0,   0,  0,  0,   0,   0,   0,   0,   0,  0,  0,  0,   0,   0,   127, 32,  0,   0,   0,   0,
    32,  96, 0,  0,   0,   127, 255, 223, 32, 0,  0,  32,  191, 255, 96,  0,   0,   32,  223, 255,
    223, 32, 32, 191, 255, 223, 0,   0,   0,  0,  32, 223, 255, 223, 191, 255, 223, 0,   0,   0,
    0,   0,  0,  32,  223, 255, 255, 223, 0,  0,  0,  0,   0,   0,   0,   0,   32,  223, 223, 0,
    0,   0,  0,  0,   0,   0,   0,   0,   0,  32, 0,  0,   0,   0,   0,   0,
};
constexpr std::array<int, 72> chromium_disclosure{
    153, 25,  0,   0,   0,   0,   0,  0, 0, 255, 245, 117, 0,   0,   0,   0,  0, 0,
    255, 255, 255, 209, 81,  0,   0,  0, 0, 255, 255, 255, 255, 255, 174, 46, 0, 0,
    255, 255, 255, 255, 255, 194, 66, 0, 0, 255, 255, 255, 230, 102, 0,   0,  0, 0,
    255, 255, 138, 10,  0,   0,   0,  0, 0, 174, 45,  0,   0,   0,   0,   0,  0, 0,
};

/** Mean absolute coverage difference of a texture's alpha against Chromium's. */
template <std::size_t N>
double coverage_error(const bbl::pal::UiRenderTexture& texture, const std::array<int, N>& expected,
                      int width, int first_row) {
    double sum = 0;
    for (std::size_t index = 0; index < N; ++index) {
        const int x = static_cast<int>(index) % width,
                  y = static_cast<int>(index) / width + first_row;
        const auto alpha =
            (*texture.rgba)[(static_cast<std::size_t>(y) * texture.width + x) * 4 + 3];
        sum += std::abs(static_cast<int>(alpha) - expected[index]);
    }
    return sum / N / 255.0;
}
} // namespace

int main() try {
    using namespace bbl;
    using namespace bbl::pal;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Form metrics fixture", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto add = [&](std::string_view tag, std::string style) {
            const auto handle = ui_create_element(engine, tag);
            if (!style.empty())
                ui_set_attribute(engine, handle, "style", std::move(style));
            ui_append_to_root(engine, handle);
            return handle;
        };
        const auto option = [&](UiElementHandle select, std::string label) {
            const auto handle = ui_create_element(engine, "option");
            ui_set_text(engine, handle, std::move(label));
            ui_append_child(engine, select, handle);
        };
        const auto intrinsic = add("select", "display:block;");
        option(intrinsic, "Lower memory \xC2\xB7 1M splats");
        option(intrinsic, "High detail \xC2\xB7 4M splats");
        const auto wide = add("select", "display:block;width:300px;");
        option(wide, "Lower memory");
        const auto kerned = add("select", "display:block;padding:5px;border:1px solid black;");
        option(kerned, "Half (1/4 AO pixels)");
        const auto details = add("details", "font:12px 'Segoe UI';");
        const auto summary = ui_create_element(engine, "summary");
        ui_set_text(engine, summary, "Camera pose");
        ui_append_child(engine, details, summary);
        const auto padded_details = add("details", "font:12px 'Segoe UI';");
        const auto padded_summary = ui_create_element(engine, "summary");
        ui_set_attribute(engine, padded_summary, "style", "padding:6px 8px;");
        ui_set_text(engine, padded_summary, "Padded");
        ui_append_child(engine, padded_details, padded_summary);
        const auto pre_two = add("pre", "white-space:pre-wrap;margin:0;font:12px monospace;");
        ui_set_text(engine, pre_two, "a\nb");
        const auto pre_blank = add("pre", "white-space:pre-wrap;margin:0;font:12px monospace;");
        ui_set_text(engine, pre_blank, "a\n\nb");
        const auto pre_trailing = add("pre", "white-space:pre-wrap;margin:0;font:12px monospace;");
        ui_set_text(engine, pre_trailing, "a\n");
        // A select in a grid area stretches like Chromium's non-replaced
        // menulist; a canvas, replaced content, keeps its size at the start.
        const auto grid =
            add("div", "display:grid;grid-template-columns:85px 1fr 58px;gap:8px;width:310px;");
        const auto grid_child = [&](std::string_view tag, std::string style) {
            const auto handle = ui_create_element(engine, tag);
            ui_set_attribute(engine, handle, "style", std::move(style));
            ui_append_child(engine, grid, handle);
            return handle;
        };
        static_cast<void>(grid_child("span", ""));
        const auto stretched = grid_child("select", "grid-column:2 / 4;min-width:0;");
        option(stretched, "Lower memory");
        const auto canvas = grid_child("canvas", "grid-column:2 / 4;");
        ui_canvas_set_width(engine, canvas, 20);
        ui_canvas_set_height(engine, canvas, 10);

        // Chromium 156: an inline menulist exports its centered text baseline,
        // not the bottom margin edge of an image-like replaced element.
        std::array<UiElementHandle, 4> inline_selects{}, labels{};
        const std::array<const char*, 4> select_styles{
            "",
            "padding:5px;border:1px solid black;",
            "padding:5px;border:1px solid black;height:60px;margin:3px 0 7px;",
            "font-size:20px;line-height:40px;font-family:Segoe UI;padding:3px 0 7px;border:1px solid black;",
        };
        for (std::size_t index = 0; index < select_styles.size(); ++index) {
            const auto row = add("div", "display:flex;align-items:center;font:13px system-ui;");
            const auto label = ui_create_element(engine, "label");
            ui_set_text(engine, label, "Text");
            ui_append_child(engine, row, label);
            const auto select = ui_create_element(engine, "select");
            ui_set_attribute(engine, select, "style", select_styles[index]);
            option(select, "High");
            ui_append_child(engine, label, select);
            inline_selects[index] = select;
            labels[index] = label;
        }

        const std::string editor_style =
            "display:block;font-family:Consolas;font-weight:800;font-size:17px;"
            "line-height:17px;padding:0;border:none;";
        const auto input = add("input", editor_style);
        ui_set_attribute(engine, input, "type", "text");
        const auto area = add("textarea", editor_style);
        ui_set_attribute(engine, area, "rows", "1");
        UiRmlRuntime runtime(engine, window, 640, 480);
        update_ui_rml_runtime(runtime, 640, 480);
        static_cast<void>(record_ui_rml_frame(runtime, 640, 480));
        const auto element = [&](UiElementHandle handle) {
            return runtime.projected_elements.at(handle.value).element;
        };
        // Short single-line editors use normal spacing without changing the
        // authored line-height or textarea rows.
        require(element(input)->GetLineHeight() == 17.f, "computed line height");
        require(element(input)->GetBox().GetSize().y == 20.f, "short input line height");
        require(element(area)->GetBox().GetSize().y == 17.f, "textarea row height");
        ui_set_style_property(engine, input, "font-size", "24px");
        update_ui_rml_runtime(runtime, 640, 480);
        require(element(input)->GetBox().GetSize().y == 28.f, "input font change");
        ui_set_style_property(engine, input, "line-height", "32px");
        update_ui_rml_runtime(runtime, 640, 480);
        require(element(input)->GetBox().GetSize().y == 32.f, "tall input line height");
        ui_set_style_property(engine, input, "height", "12px");
        update_ui_rml_runtime(runtime, 640, 480);
        require(element(input)->GetBox().GetSize().y == 12.f, "authored input height");
        // Chromium sizes this select to 180x19: border, a 4px inset, the
        // longest label rounded up, then 16px for the arrow.
        const auto size = element(intrinsic)->GetBox().GetSize(Rml::BoxArea::Border);
        require(size.x == 180.f && size.y == 19.f, "select intrinsic size");
        // The arrow is centered 9px from the right edge, on the rounded-down middle.
        auto* select = element(wide);
        auto* arrow = select->GetChild(0);
        const auto box = select->GetBox().GetSize(Rml::BoxArea::Border);
        const auto center = arrow->GetAbsoluteOffset(Rml::BoxArea::Border) +
                            arrow->GetBox().GetSize(Rml::BoxArea::Border) * .5f -
                            select->GetAbsoluteOffset(Rml::BoxArea::Border);
        require(center.x == box.x - 9.f && center.y == 9.f, "select arrow center");
        // The label starts after the 4px internal inset.
        const auto label = select->GetChild(1)->GetAbsoluteOffset(Rml::BoxArea::Border) -
                           select->GetAbsoluteOffset(Rml::BoxArea::Border);
        require(label.x == 5.f, "select label inset");
        const auto texture = [&](std::uint32_t width,
                                 std::uint32_t height) -> const UiRenderTexture& {
            for (const auto& candidate : runtime.render_interface.frame.textures)
                if (candidate.width == width && candidate.height == height && candidate.rgba)
                    return candidate;
            throw std::runtime_error("Missing control mark texture");
        };
        const double chevron = coverage_error(texture(12, 8), chromium_chevron, 12, 0);
        const double disclosure = coverage_error(texture(9, 9), chromium_disclosure, 9, 0);
        if (chevron > 0.06 || disclosure > 0.03) {
            std::fprintf(stderr, "chevron %.4f disclosure %.4f\n", chevron, disclosure);
            throw std::runtime_error("control mark coverage differs from Chromium");
        }
        // Chromium places the summary text 0.66em + 0.4em after the marker's edge,
        // inside the content box so authored summary padding pads around both.
        const auto summary_text_x = [](Rml::Element* el) {
            for (int index = 0; index < el->GetNumChildren(); ++index)
                if (auto* child = el->GetChild(index); child->GetTagName() == "#text")
                    return child->GetRelativeOffset(Rml::BoxArea::Border).x;
            throw std::runtime_error("Missing summary text child");
        };
        require(summary_text_x(element(summary)) == 12.703125f, "summary text inset");
        require(summary_text_x(element(padded_summary)) == 20.703125f, "padded summary text inset");
        for (const auto& [zoom, inset] :
             {std::pair{"1.25", 14.6875f}, {"0.875", 11.71875f}, {"1", 12.703125f}}) {
            ui_set_style_property(engine, details, "zoom", zoom);
            update_ui_rml_runtime(runtime, 640, 480);
            require(summary_text_x(element(summary)) == inset, "zoomed summary text inset");
        }
        // Editors use the same layout units as other line boxes, without
        // rounding their computed line-height or the total of multiple rows.
        ui_remove_style_property(engine, input, "height");
        ui_set_attribute(engine, area, "rows", "3");
        for (const auto handle : {input, area}) {
            ui_set_style_property(engine, handle, "font-size", "11px");
            ui_set_style_property(engine, handle, "line-height", "1.2");
        }
        update_ui_rml_runtime(runtime, 640, 480);
        require(std::abs(element(input)->GetLineHeight() - 13.2f) < .001f, "computed multiplier");
        require(element(input)->GetBox().GetSize().y == 13.1875f, "fractional input line");
        require(element(area)->GetBox().GetSize().y == 39.5625f, "fractional textarea rows");
        for (const auto handle : {input, area})
            ui_set_style_property(engine, handle, "line-height", "13.2px");
        update_ui_rml_runtime(runtime, 640, 480);
        require(element(input)->GetBox().GetSize().y == 13.203125f, "fractional input length");
        require(element(area)->GetBox().GetSize().y == 39.609375f, "fractional textarea length");
        const float one_line = element(pre_trailing)->GetBox().GetSize(Rml::BoxArea::Content).y;
        const float two_lines = element(pre_two)->GetBox().GetSize(Rml::BoxArea::Content).y;
        const float three_lines = element(pre_blank)->GetBox().GetSize(Rml::BoxArea::Content).y;
        require(one_line > 0.f && std::abs(two_lines - 2.f * one_line) < 1e-3f &&
                    std::abs(three_lines - 3.f * one_line) < 1e-3f,
                "pre-wrap preserves blank lines");
        require(element(stretched)->GetBox().GetSize(Rml::BoxArea::Border).x == 217.f,
                "a select stretches across its grid area");
        require(element(canvas)->GetBox().GetSize(Rml::BoxArea::Border).x == 20.f,
                "replaced content starts in its grid area");
        const std::array<float, 4> baselines{5.f, 10.f, 32.5f, 14.f};
        const std::array<float, 4> heights{19.f, 29.f, 70.f, 41.f};
        for (std::size_t index = 0; index < inline_selects.size(); ++index) {
            const float baseline = element(inline_selects[index])->GetBaseline();
            const float height = element(labels[index])->GetBox().GetSize().y;
            if (std::abs(baseline - baselines[index]) > .01f ||
                std::abs(height - heights[index]) > .01f) {
                std::fprintf(stderr, "inline select %zu: baseline %.3f, label height %.3f\n", index,
                             baseline, height);
                throw std::runtime_error("inline menulist baseline differs from Chromium");
            }
        }
        // Chromium's menulist font-kerning:auto is unkerned; an authored
        // normal value opts in and can change the intrinsic width.
        for (const auto& [kerning, width] :
             {std::pair{"auto", 148.f}, {"normal", 147.f}, {"none", 148.f}, {"auto", 148.f}}) {
            ui_set_style_property(engine, kerned, "font-kerning", kerning);
            update_ui_rml_runtime(runtime, 640, 480);
            static_cast<void>(record_ui_rml_frame(runtime, 640, 480));
            require(element(kerned)->GetBox().GetSize(Rml::BoxArea::Border).x == width,
                    "menulist automatic kerning and intrinsic width");
        }

        // The text field's preferred width contributes to an indefinite
        // grid track even when its authored width is a percentage.
        const auto host = add(
            "div",
            "position:absolute;left:0;top:0;display:grid;grid-template-columns:30px minmax(0,1fr) 25px;gap:7px;");
        ui_append_child(engine, host, ui_create_element(engine, "span"));
        const auto field = ui_create_element(engine, "input");
        ui_set_attribute(engine, field, "type", "text");
        ui_set_attribute(
            engine, field, "style",
            editor_style +
                "width:100%;min-width:0;box-sizing:border-box;padding:0 2px;letter-spacing:.01em;color:#173225;");
        ui_append_child(engine, host, field);
        ui_append_child(engine, host, ui_create_element(engine, "span"));
        update_ui_rml_runtime(runtime, 640, 480);
#if defined(_WIN32)
        require(element(host)->GetBox().GetSize().x == 271.f, "intrinsic text track");
        ui_set_attribute(engine, field, "size", "7");
        update_ui_rml_runtime(runtime, 640, 480);
        require(element(field)->GetBox().GetSize(Rml::BoxArea::Border).x == 81.f, "column count");
        ui_remove_attribute(engine, field, "size");
        ui_set_style_property(engine, field, "font-family", "Arial");
        ui_set_style_property(engine, field, "font-weight", "400");
        update_ui_rml_runtime(runtime, 640, 480);
        require(element(field)->GetBox().GetSize(Rml::BoxArea::Border).x == 220.f,
                "proportional text track");
#endif
        ui_set_style_property(engine, field, "font-size", "12px");
        ui_set_style_property(engine, field, "line-height", "1.1");
        ui_set_style_property(engine, field, "zoom", "1.3");
        update_ui_rml_runtime(runtime, 640, 480);
        require(element(field)->GetBox().GetSize().y == 17.140625f,
                "zoomed multiplier above font size");
#if defined(_WIN32)
        // The same first glyph follows the baseline of every face on the
        // line. A taller fallback glyph does not resize the field.
        ui_set_style_property(engine, field, "font-family",
                              "Consolas, Microsoft YaHei UI, Malgun Gothic");
        ui_set_style_property(engine, field, "font-weight", "800");
        ui_set_style_property(engine, field, "font-size", "17px");
        ui_set_style_property(engine, field, "line-height", "normal");
        ui_set_style_property(engine, field, "zoom", "1");
        const auto first_ink = [&](const char* text) {
            ui_set_form_value(engine, field, text);
            update_ui_rml_runtime(runtime, 640, 480);
            const auto& paint = record_ui_rml_frame(runtime, 640, 480);
            float top = 480.f;
            for (const auto& draw : paint.draws) {
                if (!draw.texture_id)
                    continue;
                for (std::uint32_t i = 0; i < draw.index_count; ++i) {
                    const auto& v = paint.vertices.at(paint.indices.at(draw.first_index + i));
                    if (v.red == 0x17 && v.green == 0x32 && v.blue == 0x25 && v.x < 40.f)
                        top = std::min(top, v.y);
                }
            }
            require(top < 480.f && element(field)->GetBox().GetSize().y == 20.f,
                    "mixed glyph field");
            return top;
        };
        const float initial = first_ink("Hp a");
        require(first_ink("Hp 夏") == initial + 1.f && first_ink("Hp 한") == initial + 2.f &&
                    first_ink("Hp a") == initial,
                "fallback baseline and restoration");
#endif
        ui_set_form_value(engine, field, "Text");
        ui_focus(engine, field, true);
        ui_select_text(engine, field);
        update_ui_rml_runtime(runtime, 640, 480);
        const auto& selection = record_ui_rml_frame(runtime, 640, 480);
        require(std::ranges::any_of(selection.vertices,
                                    [](const auto& vertex) {
                                        return vertex.red == 51 && vertex.green == 103 &&
                                               vertex.blue == 209 && vertex.alpha == 255;
                                    }),
                "text selection background");
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "Form metrics: %s\n", error.what());
    return 1;
}
