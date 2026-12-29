#include "pal_ui_rml.cpp"
#include <bblite/ir_runtime.hpp>
#include <cassert>
#undef assert
#define assert(condition)                                                                          \
    do {                                                                                           \
        if (!(condition))                                                                          \
            throw std::runtime_error(#condition);                                                  \
    } while (false)

namespace bbl {
std::string asset_path(const std::string&) {
    return "corpus/babylon-lite/lab/public/playroom/ui/kick.png";
}
} // namespace bbl
namespace bbl::pal {
std::string asset_path(std::string_view) {
    return "corpus/babylon-lite/lab/public/playroom/ui/kick.png";
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {

    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    {
        struct Log final : Rml::SystemInterface {
            Rml::String error;
            bool LogMessage(Rml::Log::Type type, const Rml::String& message) override {
                if (type == Rml::Log::LT_ERROR)
                    error += message;
                return true;
            }
        } log;
        Rml::SetSystemInterface(&log);
        assert(Rml::Initialise());
        pal::register_ui_style_properties();
        pal::register_ui_background_properties();
        Rml::Shutdown();
        if (!log.error.empty())
            throw std::runtime_error(log.error);
    }
    auto* window = SDL_CreateWindow("UI backgrounds", 640, 480, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto parent = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, parent, "style",
            "position:absolute;left:20px;top:20px;width:100px;height:80px;bbl-background-image:\"fixture.png\";bbl-background-size:0px 0px;bbl-background-repeat:no-repeat;bbl-background-position:center center;background-color:#123456;");
        ui_append_to_root(engine, parent);
        const auto child = ui_create_element(engine, "button");
        ui_set_attribute(
            engine, child, "style",
            "position:absolute;left:0px;top:0px;width:100px;height:80px;border-width:0px;padding:0px;bbl-background-image:inherit;bbl-background-size:contain;bbl-background-repeat:inherit;bbl-background-position:inherit;background-color:inherit;scale:0.5;transform:translate(10px, 20px);");
        ui_append_child(engine, parent, child);
        const auto unstyled = ui_create_element(engine, "span");
        ui_append_child(engine, parent, unstyled);
        const auto normal = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, normal, "style",
            "width:20px;height:20px;transform:translateX(5px);decorator:linear-gradient(red, blue);background-color:#abcdef;");
        ui_append_to_root(engine, normal);
        const auto warning = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, warning, "style",
            "position:absolute;left:50%;top:50%;padding:10px;background-color:black;--bbl-absolute-inline:1;");
        ui_set_attribute(engine, warning, "hidden", "");
        ui_append_to_root(engine, warning);
        // Each CSS-wide keyword on every PAL longhand, as sheets and a run-time shorthand write it.
        const auto keywords = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, keywords, "style",
            "position:absolute;left:200px;top:20px;width:100px;height:80px;background-clip:padding-box;bbl-background-image:\"fixture.png\";bbl-background-size:contain;bbl-background-repeat:no-repeat;bbl-background-position:center center;background-color:#123456;");
        ui_append_to_root(engine, keywords);
        const auto keyword_child = [&](std::string_view keyword) {
            std::string style = "position:absolute;left:0px;top:0px;width:50px;height:40px;";
            for (const std::string_view longhand :
                 {"background-clip", "bbl-background-image", "bbl-background-size",
                  "bbl-background-position", "bbl-background-repeat", "bbl-background-origin",
                  "bbl-background-attachment", "background-color"})
                style += std::string(longhand) + ":" + std::string(keyword) + ";";
            const auto child = ui_create_element(engine, "div");
            ui_set_attribute(engine, child, "style", style);
            ui_append_child(engine, keywords, child);
            return child;
        };
        const auto inherits = keyword_child("inherit");
        const auto initial = keyword_child("initial");
        const auto unset = keyword_child("UNSET");
        const auto reverted = keyword_child("revert");
        const auto written = ui_create_element(engine, "div");
        ui_append_child(engine, keywords, written);
        // The declarations src/compiler/ui-projection.ts emitUiBackgroundShorthand emits.
        const auto write_background = [&](const std::string& shorthand) {
            for (const auto& [longhand, initial_value] :
                 {std::pair{"background-clip", "border-box"},
                  std::pair{"bbl-background-image", "none"},
                  std::pair{"bbl-background-size", "auto"},
                  std::pair{"bbl-background-position", "0% 0%"},
                  std::pair{"bbl-background-repeat", "repeat"},
                  std::pair{"bbl-background-origin", "padding-box"},
                  std::pair{"bbl-background-attachment", "scroll"}})
                ui_set_style_property(engine, written, longhand,
                                      ui_background_longhand(shorthand, initial_value));
            ui_set_background(engine, written, shorthand);
        };
        assert(ui_background_longhand(" Inherit ", "none") == " Inherit ");
        assert(ui_background_longhand("#123456", "none") == "none");
        write_background("inherit");

        pal::UiRmlRuntime runtime(engine, window, 640, 480);

        const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
        auto* rawParent = runtime.projected_elements.at(parent.value).element;
        auto* rawChild = runtime.projected_elements.at(child.value).element;
        auto* rawNormal = runtime.projected_elements.at(normal.value).element;
        auto* rawUnstyled = runtime.projected_elements.at(unstyled.value).element;
        auto* rawWarning = runtime.projected_elements.at(warning.value).element;
        update();
        assert(rawWarning->GetProperty("display")->ToString() == "none");
        assert(rawParent->GetProperty("decorator")->ToString() == "none");
        assert(!rawUnstyled->GetLocalProperty("decorator"));
        assert(rawUnstyled->GetComputedValues().background_color().alpha == 0);
        assert(rawChild->GetProperty("decorator")->ToString().find("fixture.png") !=
               std::string::npos);
        assert(rawChild->GetComputedValues().background_color() == Rml::Colourb(0x12, 0x34, 0x56));
        const auto transform = rawChild->GetProperty<Rml::TransformPtr>("transform");
        // The first style pass must compose scale before the transform list without
        // writing either value back into the other property's declaration.
        const auto center =
            rawChild->GetAbsoluteOffset(Rml::BoxArea::Border) + Rml::Vector2f(50, 40);
        const auto check_scale = [&](float scale) {
            const auto* matrix = rawChild->EnsureTransformMatrix();
            assert(matrix);
            const auto point = *matrix * Rml::Vector4f(center.x, center.y, 0, 1);
            assert(point.x == center.x + scale * 10 && point.y == center.y + scale * 20);
            assert((*matrix)[0][0] == scale && (*matrix)[1][1] == scale);
        };
        check_scale(0.5f);
        rawChild->SetProperty("scale", "0.25");
        runtime.context->Update();
        check_scale(0.25f);
        rawChild->SetProperty("scale", "0.5");
        update();
        assert(transform && transform->GetNumPrimitives() == 1);
        assert(transform->GetPrimitive(0).type == Rml::TransformPrimitive::TRANSLATE2D);
        const auto normalTransform = rawNormal->GetProperty<Rml::TransformPtr>("transform");
        const auto normalDecorator = rawNormal->GetProperty("decorator")->ToString();
        assert(normalTransform && normalTransform->GetNumPrimitives() == 1);
        assert(normalDecorator.find("linear-gradient") != std::string::npos);
        const auto raw = [&](UiElementHandle element) {
            return runtime.projected_elements.at(element.value).element;
        };
        const auto clip = [](Rml::Element* element) {
            return element->GetProperty(Rml::PropertyId::BackgroundClip)->Get<int>();
        };
        const int padding_box = clip(raw(keywords));
        assert(padding_box != 0);
        for (auto* element : {raw(inherits), raw(written)}) {
            assert(element->GetComputedValues().background_color() ==
                   Rml::Colourb(0x12, 0x34, 0x56));
            assert(element->GetProperty("decorator")->ToString().find("fixture.png") !=
                   std::string::npos);
            assert(clip(element) == padding_box);
            assert(pal::ui_background_position(*element) == "50% 50%");
        }
        for (auto* element : {raw(initial), raw(unset), raw(reverted)}) {
            assert(element->GetComputedValues().background_color().alpha == 0);
            assert(!element->GetLocalProperty("decorator"));
            assert(clip(element) == 0);
            assert(pal::ui_background_position(*element) == "0% 0%");
        }
        const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
        assert(std::any_of(frame.draws.begin(), frame.draws.end(),
                           [](const auto& draw) { return draw.texture_id != 0; }));
        // The same source can be smooth on one box and pixelated on another.
        const auto nearest_backgrounds = [&](const char* sampling) {
            ui_set_style_property(engine, parent, "image-rendering", sampling);
            update();
            const auto& painted = pal::record_ui_rml_frame(runtime, 640, 480);
            return std::count_if(painted.draws.begin(), painted.draws.end(),
                                 [](const auto& draw) { return draw.nearest_sampling; });
        };
        assert(nearest_backgrounds("pixelated") == 1);
        assert(nearest_backgrounds("auto") == 0);
        // A colour after a keyword resets the clip.
        write_background("#abcdef");
        update();
        assert(raw(written)->GetComputedValues().background_color() ==
               Rml::Colourb(0xab, 0xcd, 0xef));
        assert(!raw(written)->GetLocalProperty("decorator"));
        assert(clip(raw(written)) == 0);
        // Runtime `background: url("data:image/png;base64,...") center / cover no-repeat`
        // + binary-safe Latin-1 `btoa`/`atob` round-trip (including bytes >= 0x80).
        const std::string jpeg_sig = js::string_from_char_codes({0xFF, 0xD8, 0xFF, 0xE0});
        assert(ir::base64_encode(jpeg_sig) == "/9j/4A==");
        assert(ir::base64_decode("/9j/4A==") == jpeg_sig);
        const std::string png_b64 =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
        const auto png_bytes = js::base64_to_bytes(png_b64);
        std::vector<double> png_codes(png_bytes.begin(), png_bytes.end());
        assert(ir::base64_encode(js::string_from_char_codes(png_codes)) == png_b64);
        ui_set_style_property(engine, written, "width", "24px");
        ui_set_style_property(engine, written, "height", "24px");
        write_background("url(\"data:image/png;base64," + png_b64 + "\") center / cover no-repeat");
        update();
        assert(raw(written)->GetComputedValues().background_color().alpha == 0);
        const auto data_decorator = raw(written)->GetProperty("decorator")->ToString();
        assert(data_decorator.find("data:image/png;base64,") != std::string::npos);
        assert(data_decorator.find("cover 50% 50%") != std::string::npos);
        const auto& data_frame = pal::record_ui_rml_frame(runtime, 640, 480);
        assert(std::any_of(data_frame.textures.begin(), data_frame.textures.end(),
                           [](const auto& tex) { return tex.width == 1 && tex.height == 1; }));
        ui_set_style_property(engine, parent, "background-color", "#abcdef");
        ui_set_style_property(engine, parent, "bbl-zero-clip", "1");
        update();
        assert(rawChild->GetComputedValues().background_color() == Rml::Colourb(0xab, 0xcd, 0xef));
        assert(rawParent->GetBox().GetSize().x == 100.f && rawParent->GetBox().GetSize().y == 80.f);
        assert(rawChild->IsVisible() && rawChild->Focus());
        assert(rawParent->GetComputedValues().group_opacity() == 0);
        assert(rawChild->GetComputedValues().group_opacity() == 0);
        assert(runtime.context->GetElementAtPoint({75, 65}) != rawChild);
        ui_set_style_property(engine, parent, "bbl-zero-clip", "0");
        ui_set_style_property(engine, child, "scale", "1");
        ui_set_style_property(engine, child, "transform", "none");
        ui_set_style_property(engine, child, "bbl-background-image", "none");
        update();
        assert(rawParent->GetComputedValues().group_opacity() == 1);
        assert(rawChild->GetComputedValues().group_opacity() == 1);
        assert(!rawChild->GetProperty<Rml::TransformPtr>("transform"));
        assert(rawNormal->GetProperty<Rml::TransformPtr>("transform") == normalTransform);
        assert(rawNormal->GetProperty("decorator")->ToString() == normalDecorator);
        assert(rawNormal->GetComputedValues().background_color() == Rml::Colourb(0xab, 0xcd, 0xef));
        ui_remove_attribute(engine, warning, "hidden");
        update();
        assert(rawWarning->GetProperty("display")->ToString() == "inline-block");
        ui_set_style_property(engine, warning, "display", "block");
        ui_set_attribute(engine, warning, "hidden", "");
        update();
        assert(rawWarning->GetProperty("display")->ToString() == "block");
        static_cast<void>(ui_remove_style_property(engine, warning, "display"));
        update();
        assert(rawWarning->GetProperty("display")->ToString() == "none");

        // A structural edit in another root must not hide an inline style change
        // from the post-layout decorator pass.
        const auto image = ui_create_element(engine, "div");
        const auto scaled = ui_create_element(engine, "div");
        ui_append_to_root(engine, image);
        ui_append_to_root(engine, scaled);
        update();
        ui_set_attribute(engine, image, "style", "bbl-background-image:linear-gradient(red,blue);");
        ui_set_style_property(engine, scaled, "scale", "0.75");
        ui_append_child(engine, parent, ui_create_element(engine, "span"));
        update();
        assert(raw(image)->GetProperty("decorator")->ToString().find("linear-gradient") !=
               std::string::npos);
        assert(raw(scaled)->GetComputedValues().has_local_transform());
        assert(!raw(scaled)->GetProperty<Rml::TransformPtr>("transform"));
        ui_remove_attribute(engine, image, "style");
        ui_set_style_property(engine, scaled, "scale", "1");
        ui_set_attribute(engine, parent, "class", "changed");
        update();
        assert(!raw(image)->GetLocalProperty("decorator"));
        assert(!raw(scaled)->GetComputedValues().has_local_transform());
        assert(!raw(scaled)->GetProperty<Rml::TransformPtr>("transform"));

        // CSS URL masks must not go through RmlUi's native mask-image decorator parser.
        const auto sheet = ui_create_element(engine, "style");
        ui_append_to_root(engine, sheet);
        ui_add_class_style(engine, sheet, "masked",
                           "background-color:#123456;bbl-mask-image:url(\"left-cover.png\");");
        const auto masked = ui_create_element(engine, "div");
        ui_set_attribute(engine, masked, "class", "masked");
        ui_set_attribute(engine, masked, "style",
                         "position:absolute;left:300px;top:200px;width:32px;height:32px;");
        ui_append_to_root(engine, masked);
        const auto check_mask = [&](bool active, int red = 0x12) {
            update();
            auto* box = raw(masked);
            assert(!box->GetComputedValues().has_mask_image());
            assert(box->GetComputedValues().background_color() == Rml::Colourb(red, 0x34, 0x56));
            const auto& paint = pal::record_ui_rml_frame(runtime, 640, 480);
            const auto tinted = std::ranges::any_of(paint.textures, [red](const auto& texture) {
                if (!texture.rgba)
                    return false;
                const auto& bytes = *texture.rgba;
                for (std::size_t i = 0; i < bytes.size(); i += 4) {
                    if (bytes[i] == red && bytes[i + 1] == 0x34 && bytes[i + 2] == 0x56 &&
                        bytes[i + 3] == 255)
                        return true;
                }
                return false;
            });
            assert(tinted == active);
            const auto solid = std::ranges::any_of(paint.draws, [&](const auto& draw) {
                if (draw.texture_id || !draw.index_count)
                    return false;
                const auto& v = paint.vertices.at(paint.indices.at(draw.first_index));
                return v.x >= 300 && v.x <= 332 && v.y >= 200 && v.y <= 232 && v.red == red &&
                       v.green == 0x34 && v.blue == 0x56 && v.alpha == 255;
            });
            assert(solid != active);
        };
        check_mask(true);
        assert(!runtime.background_styles.sync_subtrees({raw(masked)}));
        // A mask over every alpha: Chromium rounds the colour it lets through.
        ui_add_class_style(
            engine, sheet, "ramp",
            "background-color:#67c9ff;bbl-mask-image:url(\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAAABCAYAAAAxWXB3AAAAtUlEQVR4AQ3BAQEAAAjDINY/9BXa5oUQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCCGEEEIIIYQQQgghhBBCCB30ywP+jQLBqgAAAABJRU5ErkJggg==\");");
        const auto ramp = ui_create_element(engine, "div");
        ui_set_attribute(engine, ramp, "class", "ramp");
        ui_set_attribute(engine, ramp, "style",
                         "position:absolute;left:300px;top:240px;width:256px;height:1px;");
        ui_append_to_root(engine, ramp);
        update();
        const auto& ramp_paint = pal::record_ui_rml_frame(runtime, 640, 480);
        const auto ramp_texture = std::ranges::find_if(ramp_paint.textures, [](const auto& entry) {
            return entry.rgba && entry.width == 256 && entry.height == 1;
        });
        assert(ramp_texture != ramp_paint.textures.end());
        for (int alpha = 0; alpha < 256; ++alpha) {
            const auto* pixel = ramp_texture->rgba->data() + alpha * 4;
            const std::array<int, 4> expected{0x67, 0xc9, 0xff, 0xff};
            for (int channel = 0; channel < 4; ++channel)
                assert(pixel[channel] == std::lround(expected[channel] * alpha / 255.0));
        }
        ui_remove(engine, ramp);
        ui_add_class_style(engine, sheet, "priority", "background-color:#883456 !important;");
        ui_set_class(engine, masked, "priority", true);
        check_mask(true, 0x88);
        ui_set_class(engine, masked, "priority", false);
        check_mask(true);
        ui_add_class_style(engine, sheet, "alternate", "background-color:#673456;");
        ui_set_class(engine, masked, "alternate", true);
        check_mask(true, 0x67);
        ui_set_class(engine, masked, "alternate", false);
        check_mask(true);
        ui_add_class_style(engine, sheet, "variable", "background-color:var(--tone);");
        ui_set_style_property(engine, masked, "--tone", "#553456");
        ui_set_class(engine, masked, "variable", true);
        check_mask(true, 0x55);
        ui_set_style_property(engine, masked, "--tone", "#443456");
        check_mask(true, 0x44);
        assert(!runtime.background_styles.sync_subtrees({raw(masked)}));
        ui_set_class(engine, masked, "variable", false);
        check_mask(true);
        assert(raw(masked)->GetProperty("decorator")->ToString().find("contain 50% 50%") !=
               std::string::npos);
        ui_set_style_property(engine, masked, "bbl-mask-image", "none");
        check_mask(false);
        const std::string url = "url(\"data:image/png;base64," + png_b64 + "\")";
        ui_set_style_property(engine, masked, "bbl-mask-image", url);
        check_mask(true);
        assert(ui_remove_style_property(engine, masked, "bbl-mask-image") == url);
        check_mask(true);
        ui_set_style_property(engine, masked, "background-color", "#773456");
        check_mask(true, 0x77);
        assert(!runtime.background_styles.sync_subtrees({raw(masked)}));
        assert(ui_remove_style_property(engine, masked, "background-color") == "#773456");
        check_mask(true);
        ui_remove_attribute(engine, masked, "class");
        ui_set_style_property(engine, masked, "background-color", "#123456");
        check_mask(false);
        for (const char* name : {"mask", "-webkit-mask"}) {
            ui_set_style_property(engine, masked, name, url + " center / contain no-repeat");
            check_mask(true);
            ui_set_style_property(engine, masked, name, "none");
            check_mask(false);
        }
    }
    {
        // Centering a contained 5x4 image in 4x4 leaves the spare row above it.
        Engine engine;
        const auto tile = ui_create_element(engine, "div");
        ui_set_attribute(engine, tile, "style",
                         "position:absolute;left:20px;top:20px;width:4px;height:4px;");
        ui_set_background(
            engine, tile,
            "url(\"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUAAAAECAYAAABGM/VAAAAAGUlEQVR4AWP8DwQMaICJAQtgYsACmBiwAABGbQQETs+8zgAAAABJRU5ErkJggg==\") center / contain no-repeat");
        ui_append_to_root(engine, tile);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        pal::update_ui_rml_runtime(runtime, 640, 480);
        const auto& paint = pal::record_ui_rml_frame(runtime, 640, 480);
        const auto image = std::ranges::find_if(
            paint.draws, [](const auto& draw) { return draw.texture_id != 0; });
        assert(image != paint.draws.end());
        const auto& corner = paint.vertices.at(paint.indices.at(image->first_index));
        assert(corner.x == 20 && corner.y == 21);
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
