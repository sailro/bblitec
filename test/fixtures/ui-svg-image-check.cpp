#define main generated_main
#include "../../artifacts/ui-svg-image/program.hpp"
#undef main
#include "pal_ui_rml.cpp"
#include <cassert>
#include "ui-headless-fixture.hpp"
#include "webgpu-subset/fixture-files.hpp"

namespace bbl {
std::string asset_path(const std::string& path) { return "artifacts/ui-svg-image/" + path; }
} // namespace bbl

namespace {
void check(bool condition, const char* message) {
    if (!condition) {
        std::fprintf(stderr, "%s\n", message);
        throw std::runtime_error(message);
    }
}

struct Paint {
    float red = 0, green = 0, blue = 0, alpha = 0;
};

/** The premultiplied colour the frame composites at a window pixel's centre (nearest texels). */
Paint paint_at(const bbl::pal::UiRenderFrame& frame, int px, int py) {
    const float x = float(px) + .5f, y = float(py) + .5f;
    Paint paint;
    for (const auto& draw : frame.draws) {
        const bbl::pal::UiRenderTexture* texture = nullptr;
        for (const auto& candidate : frame.textures)
            if (draw.texture_id != 0 && candidate.id == draw.texture_id)
                texture = &candidate;
        for (std::uint32_t i = draw.first_index; i + 2 < draw.first_index + draw.index_count + 1;
             i += 3) {
            const auto& a = frame.vertices[frame.indices[i]];
            const auto& b = frame.vertices[frame.indices[i + 1]];
            const auto& c = frame.vertices[frame.indices[i + 2]];
            const float area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            if (std::abs(area) < 1e-6f)
                continue;
            const float wb = ((x - a.x) * (c.y - a.y) - (y - a.y) * (c.x - a.x)) / area;
            const float wc = ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / area;
            const float wa = 1 - wb - wc;
            if (wa < 0 || wb < 0 || wc < 0)
                continue;
            std::array<float, 4> texel{1, 1, 1, 1};
            if (texture && texture->rgba && texture->width && texture->height) {
                const float u = wa * a.u + wb * b.u + wc * c.u, v = wa * a.v + wb * b.v + wc * c.v;
                const auto column = std::clamp<std::int64_t>(
                    std::int64_t(u * float(texture->width)), 0, texture->width - 1);
                const auto row = std::clamp<std::int64_t>(std::int64_t(v * float(texture->height)),
                                                          0, texture->height - 1);
                const auto offset = std::size_t(row * texture->width + column) * 4;
                for (std::size_t channel = 0; channel < 4; ++channel)
                    texel[channel] = texture->rgba->at(offset + channel) / 255.f;
            }
            const float source_alpha = a.alpha / 255.f * texel[3], keep = 1 - source_alpha;
            paint.red = a.red / 255.f * texel[0] + paint.red * keep;
            paint.green = a.green / 255.f * texel[1] + paint.green * keep;
            paint.blue = a.blue / 255.f * texel[2] + paint.blue * keep;
            paint.alpha = source_alpha + paint.alpha * keep;
        }
    }
    return paint;
}

bool solid(const Paint& paint, float red, float green, float blue) {
    return std::abs(paint.red - red) < .02f && std::abs(paint.green - green) < .02f &&
           std::abs(paint.blue - blue) < .02f && std::abs(paint.alpha - 1) < .02f;
}
} // namespace

int main() try {
    using namespace bbl;
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    SDL_Window* window = SDL_CreateWindow("SVG image", 320, 240, SDL_WINDOW_HIDDEN);
    check(window && generated_main() == 0, "program");
    {
        auto& engine = pal::window_document_engine();
        pal::UiRmlRuntime runtime(engine, window, 320, 240);
        const auto& frame = pal::record_ui_rml_frame(runtime, 320, 240);
        check(solid(paint_at(frame, 20, 10), 1, 0, 0), "the stretched image fills its rectangle");
        check(solid(paint_at(frame, 10, 5), 1, 0, 0) && solid(paint_at(frame, 29, 14), 1, 0, 0),
              "preserveAspectRatio none reaches every corner");
        check(paint_at(frame, 9, 10).alpha < .02f && paint_at(frame, 30, 10).alpha < .02f &&
                  paint_at(frame, 20, 4).alpha < .02f && paint_at(frame, 20, 15).alpha < .02f,
              "nothing paints outside the image rectangle");
        check(solid(paint_at(frame, 20, 25), 0, 1, 0), "meet centres the square raster");
        check(paint_at(frame, 12, 25).alpha < .02f && paint_at(frame, 27, 25).alpha < .02f,
              "meet letterboxes inside the rectangle");
        check(solid(paint_at(frame, 2, 34), 0, 0, 1), "shapes keep painting beside images");
        check(solid(paint_at(frame, 120, 10), 0, 1, 0) && paint_at(frame, 108, 10).alpha < .02f,
              "a retained image draws the candidate its runtime href selects");
        check(solid(paint_at(frame, 110, 34), 0, 0, 1),
              "a retained line inherits its root's stroke");
        check(solid(paint_at(frame, 172, 12), 1, 0, 0), "retained image source");
        check(solid(paint_at(frame, 182, 12), 0, 0, 1), "first shadow comes from image alpha");
        check(solid(paint_at(frame, 182, 22), 0, 1, 0), "second shadow includes the first");
        check(paint_at(frame, 192, 22).alpha < .02f, "shadow clipping");
        check(solid(paint_at(frame, 162, 3), 0, 1, 0),
              "an offscreen shape can cast a visible shadow");
        check(solid(paint_at(frame, 172, 28), 1, 0, 0), "unfiltered sibling is drawn");
        check(paint_at(frame, 182, 28).alpha < .02f, "a sibling contributes no shadow");
        check(solid(paint_at(frame, 174, 22), 1, 0, 0), "later sibling covers an earlier shadow");
        const auto image = ui_get_element_by_id(engine, "effect-source");
        ui_set_attribute(engine, image, "opacity", "0.5");
        ui_set_style_property(engine, image, "filter", "drop-shadow(2px 0 #0000ff)");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto overlap = paint_at(pal::record_ui_rml_frame(runtime, 320, 240), 173, 12);
        check(std::abs(overlap.alpha - .5f) < .01f && overlap.blue == 0,
              "opacity follows source and shadow composition");
        ui_remove_attribute(engine, image, "opacity");
        ui_set_style_property(engine, image, "filter", "drop-shadow(8px 0 1px rgba(0,0,255,0.5))");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto& blurred = pal::record_ui_rml_frame(runtime, 320, 240);
        const auto middle = paint_at(blurred, 180, 12), edge = paint_at(blurred, 184, 12);
        check(middle.alpha > .43f && middle.alpha < .51f && middle.blue == middle.alpha &&
                  edge.alpha > .08f && edge.alpha < .24f,
              "blur and fractional alpha");
        check(paint_at(blurred, 182, 22).alpha < .02f, "old second shadow removed");
        ui_set_style_property(engine, image, "filter", "none");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto& cleared = pal::record_ui_rml_frame(runtime, 320, 240);
        check(solid(paint_at(cleared, 172, 12), 1, 0, 0) && paint_at(cleared, 180, 12).alpha < .02f,
              "filter removal retains source");
        ui_remove_style_property(engine, image, "filter");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto& restored = pal::record_ui_rml_frame(runtime, 320, 240);
        check(solid(paint_at(restored, 182, 22), 0, 1, 0),
              "removing the inline declaration restores the cascade");

        // Both boxes allocate a 32x32 texture. The viewBox still centers in the
        // fractional viewport, so a change smaller than a texel moves the edge.
        const auto viewport = ui_element(engine, image).parent;
        ui_set_style_property(engine, image, "filter", "none");
        const auto edge_alpha = [&](const char* height) {
            ui_set_style_property(engine, viewport, "height", height);
            pal::update_ui_rml_runtime(runtime, 320, 240);
            return paint_at(pal::record_ui_rml_frame(runtime, 320, 240), 171, 16).alpha;
        };
        check(edge_alpha("32px") < .02f, "integral viewport edge");
        check(std::abs(edge_alpha("32.375px") - .1875f) < .04f, "fractional viewport edge");
#if BBLITE_HAS_IMAGE_DECODER
        ui_set_style_property(engine, viewport, "height", "32px");
        ui_set_attribute(engine, image, "href", "assets/stripes.png");
        ui_set_attribute(engine, image, "x", "3.375");
        ui_set_attribute(engine, image, "y", "2.75");
        ui_set_attribute(engine, image, "width", "19.375");
        ui_set_attribute(engine, image, "height", "19.375");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        const auto& reduced = pal::record_ui_rml_frame(runtime, 320, 240);
        // Chromium samples a 64px image of alternating four-pixel stripes
        // inside this fractional box; the endpoint channels include coverage.
        constexpr std::array<int, 20> reds{159, 158, 18,  250, 6,  231, 101, 77,  241, 2,
                                           246, 44,  133, 199, 11, 255, 12,  191, 142, 0};
        for (std::size_t x = 0; x < reds.size(); ++x) {
            const auto pixel = paint_at(reduced, 163 + int(x), 10);
            const int alpha = x == 0 ? 159 : x + 1 == reds.size() ? 191 : 255;
            check(std::abs(pixel.red * 255 - reds[x]) <= 3 &&
                      std::abs(pixel.green * 255 - (alpha - reds[x])) <= 3 &&
                      std::abs(pixel.alpha * 255 - alpha) <= 1,
                  "filtered SVG texel");
        }
        // Replacing a retained image with the same geometry changes the source.
        ui_set_attribute(engine, image, "href", "assets/green.png");
        pal::update_ui_rml_runtime(runtime, 320, 240);
        check(solid(paint_at(pal::record_ui_rml_frame(runtime, 320, 240), 168, 10), 0, 1, 0),
              "replacement bitmap");
#endif
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
    return 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "SVG image failure: %s\n", error.what());
    return 1;
}
