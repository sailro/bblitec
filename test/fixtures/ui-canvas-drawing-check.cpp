#include "ui-suite-fixture.hpp"

#include <fstream>
#include <sstream>

// The program's canvases against what Chromium draws (test/ui-canvas-drawing.test.ts): each
// one's readback, and the page's own render of it.
UI_FIXTURE(ui_canvas_drawing) {
    using namespace ui_suite;
    using namespace bbl;
    using namespace bbl::pal;
    constexpr int side = 60;
    using Picture = std::vector<float>; // Premultiplied RGBA rows in [0, 255].
    const auto file = [](const std::string& name) {
        std::ifstream stream(assets / name, std::ios::binary);
        check(bool(stream), "A file of the browser's is missing.");
        return std::string(std::istreambuf_iterator<char>(stream), {});
    };
    const auto premultiplied = [](const auto* rgba) {
        Picture picture(side * side * 4);
        for (std::size_t at = 0; at < picture.size(); ++at)
            picture[at] = at % 4 == 3 ? rgba[at] : rgba[at] * (rgba[at / 4 * 4 + 3] / 255.f);
        return picture;
    };
    std::string failures;
    const auto compare = [&](const std::string& id, const char* what, const Picture& actual,
                             const Picture& expected) {
        // Skia draws a curve as few chords, up to a fifth of a pixel off it.
        constexpr float most = 82, mean = 1;
        float worst = 0, total = 0;
        std::size_t where = 0;
        for (std::size_t at = 0; at < actual.size(); ++at) {
            const float difference = std::abs(actual[at] - expected[at]);
            total += difference;
            if (difference > worst) {
                worst = difference;
                where = at;
            }
        }
        const float average = total / static_cast<float>(actual.size());
        if (worst <= most && average <= mean)
            return;
        std::ostringstream line;
        line << id << ' ' << what << ": differs by " << average << " on average and " << worst
             << " at (" << where / 4 % side << ", " << where / 4 / side << ") channel " << where % 4
             << ", " << actual[where] << " for " << expected[where] << '\n';
        failures += line.str();
    };

    check(ui_canvas_drawing_program::main() == 0, "The program failed.");
    Engine& engine = window_document_engine();
    const HiddenWindow window(600, 400);
    UiRmlRuntime runtime(engine, window, 600, 400);
    update_ui_rml_runtime(runtime, 600, 400);
    const auto& frame = record_ui_rml_frame(runtime, 600, 400);

    // What the page paints of a canvas: its draws in order, sampled 8 x 8 times a pixel.
    const auto painted = [&](int left, int top) {
        constexpr int samples = 8;
        constexpr int columns = side * samples;
        Picture fine(columns * columns * 4);
        for (const auto& draw : frame.draws) {
            const UiRenderTexture* texture = nullptr;
            for (const auto& entry : frame.textures)
                if (draw.texture_id != 0 && entry.id == draw.texture_id)
                    texture = &entry;
            for (std::uint32_t at = 0; at + 2 < draw.index_count; at += 3) {
                const auto corner = [&](std::uint32_t index) -> const UiRenderVertex& {
                    return frame.vertices.at(frame.indices.at(draw.first_index + at + index));
                };
                const auto &a = corner(0), &b = corner(1), &c = corner(2);
                const auto [low_x, high_x] = std::minmax({a.x, b.x, c.x});
                const auto [low_y, high_y] = std::minmax({a.y, b.y, c.y});
                // Another canvas's draw.
                if (low_x >= left + side || high_x <= left || low_y >= top + side || high_y <= top)
                    continue;
                const float area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
                if (area == 0)
                    continue;
                const auto cell = [columns](float position) {
                    return std::clamp(static_cast<int>(position * samples), 0, columns);
                };
                for (int y = cell(low_y - top); y < cell(high_y - top + 1); ++y)
                    for (int x = cell(low_x - left); x < cell(high_x - left + 1); ++x) {
                        const float px = left + (x + .5f) / samples, py = top + (y + .5f) / samples;
                        if (px < draw.scissor_x || py < draw.scissor_y ||
                            px >= draw.scissor_x + static_cast<float>(draw.scissor_width) ||
                            py >= draw.scissor_y + static_cast<float>(draw.scissor_height))
                            continue;
                        const float v =
                            ((px - a.x) * (c.y - a.y) - (py - a.y) * (c.x - a.x)) / area;
                        const float w =
                            ((b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x)) / area;
                        // Half-open, so that triangles sharing an edge share no sample.
                        const float u = 1 - v - w;
                        if (u < 0 || v < 0 || w <= 0)
                            continue;
                        std::array<float, 4> source{float(a.red), float(a.green), float(a.blue),
                                                    float(a.alpha)};
                        if (texture) {
                            const auto texel = [&](float position, std::uint32_t extent) {
                                return std::min(
                                    static_cast<std::uint32_t>(std::max(0.f, position * extent)),
                                    extent - 1);
                            };
                            const auto s = texel(u * a.u + v * b.u + w * c.u, texture->width);
                            const auto t = texel(u * a.v + v * b.v + w * c.v, texture->height);
                            for (int channel = 0; channel < 4; ++channel)
                                source[channel] *=
                                    (*texture->rgba)[(t * texture->width + s) * 4 + channel] /
                                    255.f;
                        }
                        float* pixel = &fine[(static_cast<std::size_t>(y) * columns + x) * 4];
                        for (int channel = 0; channel < 4; ++channel)
                            pixel[channel] =
                                source[channel] + pixel[channel] * (1 - source[3] / 255);
                    }
            }
        }
        Picture picture(side * side * 4);
        for (int y = 0; y < columns; ++y)
            for (int x = 0; x < columns; ++x)
                for (int channel = 0; channel < 4; ++channel)
                    picture[(y / samples * side + x / samples) * 4 + channel] +=
                        fine[(static_cast<std::size_t>(y) * columns + x) * 4 + channel] /
                        (samples * samples);
        return picture;
    };

    std::istringstream cases(file("cases.txt"));
    int index = 0;
    for (std::string id; std::getline(cases, id); ++index) {
        const auto canvas = ui_get_element_by_id(engine, id);
        const auto log = ui_get_attribute(engine, canvas, "data-log");
        if (const auto expected = file(id + ".log"); log != expected)
            failures += id + " logged " + log + " for " + expected + '\n';
        const auto browser = file(id + ".rgba");
        const auto expected = premultiplied(reinterpret_cast<const std::uint8_t*>(browser.data()));
        compare(id, "rendered", painted(index % 10 * side, index / 10 * side), expected);
        // A text's pixels are the page's alone.
        if (id.starts_with("text-"))
            continue;
        try {
            const auto read = ui_canvas_get_image_data(engine, canvas, 0, 0, side, side);
            compare(id, "read back", premultiplied(read.data.data()), expected);
        } catch (const std::exception& error) {
            failures += id + " read back: " + error.what() + '\n';
        }
    }
    if (!failures.empty())
        throw std::runtime_error("\n" + failures);
}
