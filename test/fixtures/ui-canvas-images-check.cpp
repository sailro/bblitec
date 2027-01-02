#include <SDL3/SDL.h>
// Exercise CSS half-pixels at device scale 1, independent of the test display.
static float fixture_display_scale(SDL_Window*) { return 1.f; }
#define SDL_GetWindowDisplayScale fixture_display_scale
#include "pal_ui_rml.cpp"
#undef SDL_GetWindowDisplayScale

#include "no-file-dialogs.hpp"
#include <fstream>

namespace bbl {
std::string asset_path(const std::string& path) { return "artifacts/ui-canvas-images/" + path; }
} // namespace bbl
namespace bbl::pal {
std::string asset_path(std::string_view path) { return bbl::asset_path(std::string(path)); }
std::vector<std::uint8_t> read_binary_file(const std::string& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream)
        throw std::runtime_error("Unable to read fixture image: " + path);
    return {std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>()};
}
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool result, const char* message) {
        if (!result)
            throw std::runtime_error(message);
    };
    // frame.png: 4x4, pixel (x, y) = (60x, 60y, 100, 255) but (3, 3) = (200, 100, 50, 128).
    const auto image_pixel = [](int x, int y) {
        return x == 3 && y == 3 ? std::array<int, 4>{199, 100, 50, 128}
                                : std::array<int, 4>{60 * x, 60 * y, 100, 255};
    };
    const auto expect_pixel = [&](const UiCanvasImageData& data, int x, int y,
                                  std::array<int, 4> wanted, const char* message) {
        const std::size_t offset = (static_cast<std::size_t>(y) * data.width + x) * 4;
        for (std::size_t channel = 0; channel < 4; ++channel)
            if (std::abs(data.data[offset + channel] - wanted[channel]) > 1) {
                std::fprintf(stderr, "%s: (%d, %d) channel %zu is %d, not %d\n", message, x, y,
                             channel, data.data[offset + channel], wanted[channel]);
                check(false, message);
            }
    };
    const auto throws = [](const auto& work, std::string_view name) {
        try {
            work();
        } catch (const js::NamedError& error) {
            return name.empty() || error.name == name;
        } catch (const std::runtime_error&) {
            return name.empty();
        }
        return false;
    };
    // A promise's resolve and reject functions each keep one identity.
    const auto resolving = [&](const auto& promise) {
        const auto reject = promise.resolving_function_identity(true);
        check(reject == promise.resolving_function_identity(true) &&
                  reject != promise.resolving_function_identity(false),
              "resolving function identities");
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    auto* window = SDL_CreateWindow("Canvas image fixture", 320, 240, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    pal::EventLoop loop;
    std::exception_ptr failure;
    loop.on_error([&](std::exception_ptr error) {
        failure = error;
        loop.close();
    });
    Engine engine;
    const auto canvas = ui_create_element(engine, "canvas");
    const auto image = ui_create_element(engine, "img");
    const auto broken = ui_create_element(engine, "img");
    const auto versioned = ui_create_element(engine, "img");
    const auto from_blob = ui_create_element(engine, "img");
    const auto revoked = ui_create_element(engine, "img");
    const auto from_data = ui_create_element(engine, "img");
    const auto translucent = ui_create_element(engine, "img");
    const auto url = js::create_object_url(
        engine, js::Blob::from_bytes(pal::read_binary_file(asset_path("frame.png")), "image/png"));
    const auto src = js::object_url_string(url);
    loop.run([&] {
        resolving(js::Promise<double>{});
        ui_canvas_set_width(engine, canvas, 8);
        ui_canvas_set_height(engine, canvas, 8);
        ui_set_attribute(engine, image, "src", "frame.png");
        ui_set_attribute(engine, broken, "src", "missing.png");
        ui_set_attribute(engine, from_blob, "src", src);
        ui_set_attribute(engine, versioned, "src", "/frame.png?v=2#top");
        // The scheme, the type and `;base64` ignore case; parameters may precede the last.
        const auto data_url = "DATA:image/PNG;name=frame;BASE64," +
                              js::bytes_to_base64(pal::read_binary_file(asset_path("frame.png")));
        ui_set_attribute(engine, from_data, "src", data_url);
        ui_set_attribute(engine, translucent, "src", "translucent.png");
        // An image still loading draws nothing.
        ui_canvas_draw_image(engine, canvas, image, 0, 0);
        check(ui_element(engine, canvas).canvas->draws.empty(), "a loading image draws nothing");
        pal::EventLoop::current().post([&] {
            check(ui_image_natural_width(engine, from_blob) == 4 &&
                      ui_image_natural_height(engine, from_blob) == 4,
                  "an object URL decodes as an image");
            check(ui_image_natural_width(engine, from_data) == 4,
                  "a data: URL decodes whatever its case and parameters");
            js::revoke_object_url(engine, url);
            ui_set_attribute(engine, revoked, "src", src);
            ui_canvas_draw_image(engine, canvas, from_blob, 0, 0);
            expect_pixel(ui_canvas_get_image_data(engine, canvas, 0, 0, 1, 1), 0, 0,
                         image_pixel(0, 0), "revocation keeps a loaded image drawable");
            ui_canvas_clear_rect(engine, canvas, 0, 0, 8, 8);
            // An unrendered image's size: its attribute, else its natural size.
            check(ui_image_width(engine, image) == 4 && ui_image_height(engine, image) == 4,
                  "an unrendered image's natural size");
            check(ui_image_width(engine, versioned) == 4,
                  "a query and fragment name the same file");
            ui_set_attribute(engine, broken, "width", "7");
            check(ui_image_width(engine, broken) == 7 && ui_image_height(engine, broken) == 0,
                  "a dimension attribute, else a broken image's zero");
            ui_canvas_draw_image(engine, canvas, image, 0, 0);
            auto data = ui_canvas_get_image_data(engine, canvas, 0, 0, 4, 4);
            check(data.width == 4 && data.height == 4 && data.data.size() == 64, "readback size");
            for (int y = 0; y < 4; ++y)
                for (int x = 0; x < 4; ++x)
                    expect_pixel(data, x, y, image_pixel(x, y), "an image draws its pixels");

            // A mirrored draw through save/translate/scale/restore.
            ui_canvas_save(engine, canvas);
            ui_canvas_translate(engine, canvas, 8, 0);
            ui_canvas_scale(engine, canvas, -1, 1);
            ui_canvas_draw_image(engine, canvas, image, 0, 0);
            ui_canvas_restore(engine, canvas);
            check(ui_element(engine, canvas).canvas->drawing.transform.a == 1, "restore");
            data = ui_canvas_get_image_data(engine, canvas, 4, 0, 4, 4);
            for (int y = 0; y < 4; ++y)
                for (int x = 0; x < 4; ++x)
                    expect_pixel(data, x, y, image_pixel(3 - x, y), "a mirrored draw");

            ui_canvas_draw_image(engine, canvas, image, 1, 4, 1, 1);
            data = ui_canvas_get_image_data(engine, canvas, 1, 4, 1, 1);
            expect_pixel(data, 0, 0, {90, 90, 100, 255}, "default bilinear minification");
            // The smoothing quality is an enum: other strings are ignored.
            ui_canvas_set_image_smoothing_quality(engine, canvas, "high");
            ui_canvas_set_image_smoothing_quality(engine, canvas, "best");
            check(ui_element(engine, canvas).canvas->drawing.image_smoothing_quality == "high",
                  "image smoothing quality");
            // Chromium includes the semitransparent corner even though it misses the centre taps.
            ui_canvas_draw_image(engine, canvas, image, 0, 4, 1, 1);
            ui_canvas_set_image_smoothing(engine, canvas, false);
            data = ui_canvas_get_image_data(engine, canvas, 0, 4, 1, 1);
            expect_pixel(data, 0, 0, {88, 84, 98, 247}, "high quality minification");
            // A source rectangle stretched without smoothing.
            ui_canvas_draw_image(engine, canvas, image, 1, 1, 2, 2, 0, 4, 4, 4);
            data = ui_canvas_get_image_data(engine, canvas, 0, 4, 4, 4);
            for (int y = 0; y < 4; ++y)
                for (int x = 0; x < 4; ++x)
                    expect_pixel(data, x, y, image_pixel(1 + x / 2, 1 + y / 2),
                                 "a nearest source rectangle");
            // The source rectangle clips to the image and the destination in proportion.
            ui_canvas_draw_image(engine, canvas, image, 2, 2, 4, 4, 4, 4, 4, 4);
            data = ui_canvas_get_image_data(engine, canvas, 4, 4, 4, 4);
            expect_pixel(data, 0, 0, image_pixel(2, 2), "a clipped source rectangle");
            expect_pixel(data, 1, 1, image_pixel(3, 3), "a clipped source rectangle");
            expect_pixel(data, 2, 2, {0, 0, 0, 0}, "the clipped destination stays clear");

            // The canvas renders the bitmap as a texture.
            ui_set_attribute(engine, canvas, "style", "position:absolute;left:8.5px;top:2.25px;");
            ui_append_to_root(engine, canvas);
            ui_set_attribute(engine, image, "style", "width:1px;height:1px;");
            ui_append_to_root(engine, image);
            check(throws([&] { static_cast<void>(ui_image_width(engine, image)); }, ""),
                  "a rendered image's size refuses");
            {
                pal::UiRmlRuntime runtime(engine, window, 320, 240);
                const auto& frame = pal::record_ui_rml_frame(runtime, 320, 240);
                check(std::any_of(frame.draws.begin(), frame.draws.end(),
                                  [](const auto& draw) { return draw.texture_id != 0; }),
                      "the image draw renders textured");
                // Both the drawImage and the ordinary image use filtered premultiplied pixels.
                check(std::count_if(frame.textures.begin(), frame.textures.end(),
                                    [](const auto& t) {
                                        return t.width == 1 && t.height == 1 && t.rgba &&
                                               std::abs((*t.rgba)[3] - 247) <= 1;
                                    }) == 2,
                      "smooth image and canvas textures");
                const auto nearest =
                    std::find_if(frame.draws.begin(), frame.draws.end(),
                                 [](const auto& draw) { return draw.nearest_sampling; });
                check(nearest != frame.draws.end(), "nearest draw remains unfiltered");
                const auto& corner = frame.vertices.at(frame.indices.at(nearest->first_index));
                check(corner.x == 9 && corner.y == 6,
                      "snap the canvas origin, not individual texels");
                const auto nearest_count = [&](const char* sampling) {
                    ui_set_style_property(engine, image, "image-rendering", sampling);
                    pal::update_ui_rml_runtime(runtime, 320, 240);
                    const auto& updated = pal::record_ui_rml_frame(runtime, 320, 240);
                    return std::count_if(updated.draws.begin(), updated.draws.end(),
                                         [](const auto& draw) { return draw.nearest_sampling; });
                };
                const auto smooth = nearest_count("auto");
                check(nearest_count("pixelated") == smooth + 1,
                      "pixelated images bypass filtering");
                // When a destination centre falls on a texel boundary, the browser
                // raster selects the preceding texel, not the next one.
                ui_set_style_property(engine, image, "width", "2px");
                ui_set_style_property(engine, image, "height", "2px");
                pal::update_ui_rml_runtime(runtime, 320, 240);
                const auto& reduced = pal::record_ui_rml_frame(runtime, 320, 240);
                check(std::any_of(reduced.textures.begin(), reduced.textures.end(),
                                  [](const auto& t) {
                                      return t.width == 2 && t.height == 2 && t.rgba &&
                                             (*t.rgba)[0] == 0 && (*t.rgba)[1] == 0 &&
                                             (*t.rgba)[12] == 120 && (*t.rgba)[13] == 120;
                                  }),
                      "pixelated minification resolves exact texel boundaries");
                check(nearest_count("auto") == smooth, "auto restores smooth image sampling");

                const auto tile = ui_create_element(engine, "div");
                ui_set_attribute(engine, tile, "style",
                                 "position:absolute;left:45px;top:45px;width:2px;height:2px;"
                                 "bbl-background-image:\"frame.png\";bbl-background-size:contain;"
                                 "bbl-background-repeat:no-repeat;image-rendering:pixelated;"
                                 "will-change:opacity, transform;scale:0.875;");
                ui_append_to_root(engine, tile);
                const auto tile_pixels = [&](int side, bool points) {
                    pal::update_ui_rml_runtime(runtime, 320, 240);
                    const auto& paint = pal::record_ui_rml_frame(runtime, 320, 240);
                    for (const auto& draw : paint.draws) {
                        if (draw.nearest_sampling != points || !draw.texture_id)
                            continue;
                        const auto& v = paint.vertices.at(paint.indices.at(draw.first_index));
                        if (v.x < 40 || v.y < 40)
                            continue;
                        for (const auto& t : paint.textures)
                            if (t.id == draw.texture_id && static_cast<int>(t.width) == side &&
                                t.width == t.height)
                                return t.rgba;
                    }
                    throw std::runtime_error("transform layer raster size");
                };
                const auto point = tile_pixels(2, true);
                check((*point)[12] == 120 && (*point)[13] == 120, "layer point sampling");
                ui_set_style_property(engine, tile, "scale", "0.75");
                check(tile_pixels(2, true) == point, "reuse across scale changes");
                ui_set_style_property(engine, tile, "scale", "1.25");
                static_cast<void>(tile_pixels(4, true));
                ui_set_style_property(engine, tile, "scale", "0.75");
                ui_set_style_property(engine, tile, "will-change", "opacity");
                static_cast<void>(tile_pixels(4, true));
                ui_set_style_property(engine, tile, "will-change", "transform");
                ui_set_style_property(engine, tile, "image-rendering", "auto");
                const auto smooth_pixels = tile_pixels(2, false);
                check((*smooth_pixels)[0] == 30 && (*smooth_pixels)[15] == 223,
                      "layer premultiplied filtering");
                ui_set_style_property(engine, tile, "scale", "0.5");
                const auto smallest = tile_pixels(1, false);
                check((*smallest)[3] == 247 && (*smallest)[0] == 85,
                      "multiple premultiplied reductions");
                ui_set_style_property(engine, tile, "scale", "1");
                ui_set_style_property(engine, tile, "will-change", "auto");
                static_cast<void>(tile_pixels(2, false));
                ui_set_style_property(engine, tile, "transform", "rotate(15deg)");
                static_cast<void>(tile_pixels(4, false));
                ui_set_style_property(engine, tile, "transform", "none");
                static_cast<void>(tile_pixels(2, false));
                ui_set_style_property(engine, tile, "will-change", "transform");
                ui_set_style_property(engine, tile, "width", "6px");
                ui_set_style_property(engine, tile, "height", "6px");
                static_cast<void>(tile_pixels(4, false));
                ui_set_attribute(engine, tile, "hidden", "");

                // Mount only after revocation. A fresh request must fail but this one still paints.
                ui_set_attribute(engine, from_blob, "style", "width:3px;height:3px;");
                ui_append_to_root(engine, from_blob);
                pal::update_ui_rml_runtime(runtime, 320, 240);
                const auto& mounted = pal::record_ui_rml_frame(runtime, 320, 240);
                check(std::any_of(mounted.textures.begin(), mounted.textures.end(),
                                  [](const auto& t) {
                                      return t.width == 3 && t.height == 3 && t.rgba &&
                                             (*t.rgba)[2] == 100;
                                  }),
                      "the retained image paints after object URL revocation");
                check(ui_get_attribute(engine, from_blob, "src") == src, "the DOM keeps its URL");
            }

            // An image, its draw and the same ImageData premultiply alike, rounding to nearest.
            {
                const auto premultiplied = [&](std::span<const std::uint8_t> pixels,
                                               const char* message) {
                    check(pixels.size() == 256 * 256 * 4, message);
                    for (int alpha = 0; alpha < 256; ++alpha)
                        for (int value = 0; value < 256; ++value) {
                            const auto* pixel = &pixels[(alpha * 256 + value) * 4];
                            check(pixel[0] == (value * alpha + 127) / 255 && pixel[2] == alpha &&
                                      pixel[3] == alpha,
                                  message);
                        }
                };
                const auto decoded = pal::decode_image(std::span<const std::uint8_t>(
                    pal::read_binary_file(asset_path("translucent.png"))));
                const auto large = ui_create_element(engine, "canvas");
                ui_canvas_set_width(engine, large, 256);
                ui_canvas_set_height(engine, large, 256);
                ui_canvas_put_image_data(engine, large, std::span(decoded.rgba), 256, 256, 0, 0);
                premultiplied(ui_element(engine, large).canvas->pixels, "ImageData premultiplies");
                ui_canvas_draw_image(engine, large, translucent, 0, 0);
                premultiplied(ui_element(engine, large).canvas->draws.back().bitmap->pixels,
                              "an image draw premultiplies");
                ui_append_to_root(engine, translucent);
                pal::UiRmlRuntime runtime(engine, window, 320, 240);
                const auto& frame = pal::record_ui_rml_frame(runtime, 320, 240);
                const auto texture = std::ranges::find_if(
                    frame.textures, [](const auto& t) { return t.width == 256; });
                check(texture != frame.textures.end() && texture->rgba, "the image's texture");
                premultiplied(*texture->rgba, "a painted image premultiplies");
                ui_remove(engine, translucent);
            }

            // clearRect cuts what it covers of an image; a full clear drops everything.
            const auto whole = ui_canvas_get_image_data(engine, canvas, 0, 0, 8, 8);
            ui_canvas_clear_rect(engine, canvas, 1, 1, 1, 1);
            const auto cut = ui_canvas_get_image_data(engine, canvas, 0, 0, 8, 8);
            for (std::size_t at = 0; at < 8 * 8 * 4; ++at)
                check(cut.data[at] == (at / 4 == 9 ? 0 : whole.data[at]),
                      "a clear cuts one pixel of an image");
            ui_canvas_clear_rect(engine, canvas, 0, 0, 8, 8);
            check(ui_element(engine, canvas).canvas->draws.empty(), "a full clear");
            ui_canvas_set_fill_style(engine, canvas, "#ff0000");
            ui_canvas_fill_rect(engine, canvas, 0, 0, 2, 2);
            ui_canvas_set_fill_style(engine, canvas, "rgba(0,0,255,0.5)");
            ui_canvas_fill_rect(engine, canvas, 1, 1, 2, 2);
            data = ui_canvas_get_image_data(engine, canvas, 0, 0, 3, 3);
            expect_pixel(data, 0, 0, {255, 0, 0, 255}, "an opaque fill");
            expect_pixel(data, 1, 1, {127, 0, 128, 255}, "a translucent fill over an opaque one");
            expect_pixel(data, 2, 2, {0, 0, 255, 128}, "a translucent fill over nothing");
            // Negative extents normalize; a zero one and a non-finite one throw.
            data = ui_canvas_get_image_data(engine, canvas, 2, 2, -2, -2);
            expect_pixel(data, 0, 0, {255, 0, 0, 255}, "a normalized rectangle");
            check(throws([&] { ui_canvas_get_image_data(engine, canvas, 0, 0, 0, 2); },
                         "IndexSizeError"),
                  "a zero-width readback");
            check(throws(
                      [&] {
                          ui_canvas_get_image_data(engine, canvas, 0, 0,
                                                   std::numeric_limits<double>::infinity(), 2);
                      },
                      "TypeError"),
                  "a non-finite readback");
            // A broken image throws InvalidStateError.
            check(throws([&] { ui_canvas_draw_image(engine, canvas, broken, 0, 0); },
                         "InvalidStateError"),
                  "a broken image");
            // A text draw cannot be read back.
            ui_canvas_fill_text(engine, canvas, "text", 0, 4);
            check(throws([&] { ui_canvas_get_image_data(engine, canvas, 0, 0, 1, 1); }, ""),
                  "a text readback refuses");
            loop.post([&] {
                check(ui_image_complete(engine, revoked) &&
                          ui_image_natural_width(engine, revoked) == 0,
                      "a new request cannot reuse the revoked image");
                loop.close();
            });
        });
    });
    if (failure)
        std::rethrow_exception(failure);
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "Canvas image fixture: %s\n", error.what());
    return 1;
}
