#include "pal_ui_rml.cpp"
#include <set>

namespace bbl::pal {
std::string asset_path(std::string_view) { throw std::runtime_error("Unexpected asset read"); }
std::string environment_variable(const char*) { return {}; }
double performance_milliseconds() { return 0; }
} // namespace bbl::pal

int main() try {
    using namespace bbl;
    const auto check = [](bool ok, const char* message) {
        if (!ok)
            throw std::runtime_error(message);
    };
    check(SDL_Init(SDL_INIT_VIDEO), "SDL initialization");
    auto* window = SDL_CreateWindow("Gradient layers", 640, 480, SDL_WINDOW_HIDDEN);
    check(window != nullptr, "Window creation");
    {
        Engine engine;
        const auto owner = ui_create_element(engine, "div");
        ui_set_attribute(
            engine, owner, "style",
            "position:absolute;left:20px;top:30px;width:80px;height:60px;"
            "bbl-background-image:linear-gradient(red,red) padding-box / 4px 32px / 50% 50%,"
            "linear-gradient(blue,blue) padding-box / 40px 6px / 100% 100%;");
        ui_append_to_root(engine, owner);
        pal::UiRmlRuntime runtime(engine, window, 640, 480);
        auto* raw = runtime.projected_elements.at(owner.value).element;
        const auto update = [&] { pal::update_ui_rml_runtime(runtime, 640, 480); };
        const auto bounds = [&](const pal::UiRenderFrame& frame, std::size_t index, float x,
                                float y, float width, float height) {
            const auto& draw = frame.draws.at(index);
            float left = 10000, top = 10000, right = -10000, bottom = -10000;
            for (std::uint32_t i = 0; i < draw.index_count; ++i) {
                const auto& vertex = frame.vertices.at(frame.indices.at(draw.first_index + i));
                left = std::min(left, vertex.x);
                top = std::min(top, vertex.y);
                right = std::max(right, vertex.x);
                bottom = std::max(bottom, vertex.y);
            }
            if (std::abs(left - x) > .01f || std::abs(top - y) > .01f ||
                std::abs(right - left - width) > .01f || std::abs(bottom - top - height) > .01f)
                throw std::runtime_error("Layer rectangle differs: " + std::to_string(left) + "," +
                                         std::to_string(top) + "," + std::to_string(right - left) +
                                         "," + std::to_string(bottom - top));
        };
        update();
        const auto& frame = pal::record_ui_rml_frame(runtime, 640, 480);
        check(frame.draws.size() == 2, "Two independently painted layers");
        bounds(frame, 0, 60, 84, 40, 6);
        bounds(frame, 1, 58, 44, 4, 32);
        check(raw->GetNumChildren(true) == 0 && raw->Matches(":empty"),
              "Backgrounds create no DOM children");
        ui_set_style_property(engine, owner, "opacity", "0.9");
        update();
        const auto& translucent = pal::record_ui_rml_frame(runtime, 640, 480);
        for (const auto& draw : translucent.draws)
            for (std::uint32_t i = 0; i < draw.index_count; ++i) {
                const auto& vertex =
                    translucent.vertices.at(translucent.indices.at(draw.first_index + i));
                if (vertex.alpha != 230)
                    throw std::runtime_error("Gradient opacity differs: " +
                                             std::to_string(vertex.alpha));
            }
        ui_set_style_property(engine, owner, "opacity", "1");
        const auto child = ui_create_element(engine, "span");
        ui_set_attribute(engine, child, "style",
                         "display:block;width:3px;height:3px;background-color:white;");
        ui_append_child(engine, owner, child);
        update();
        const auto& with_child = pal::record_ui_rml_frame(runtime, 640, 480);
        check(with_child.draws.size() == 3, "Authored content remains above backgrounds");
        bounds(with_child, 2, 20, 30, 3, 3);
        check(raw->GetNumChildren(true) == 1 && raw->Matches(":has(> span:only-child)"),
              "Authored selector identity");
        ui_set_style_property(engine, owner, "width", "160px");
        update();
        bounds(pal::record_ui_rml_frame(runtime, 640, 480), 1, 98, 44, 4, 32);
        ui_set_attribute(
            engine, owner, "style",
            "position:absolute;left:20px;top:30px;width:160px;height:60px;"
            "bbl-background-image:linear-gradient(to right,red,blue) padding-box / 50% 25% / 50% 50%;");
        update();
        const auto& changed = pal::record_ui_rml_frame(runtime, 640, 480);
        bounds(changed, 0, 60, 52.5f, 80, 15);
        const auto texture =
            std::find_if(changed.textures.begin(), changed.textures.end(), [&](const auto& entry) {
                return entry.id == changed.draws.front().texture_id;
            });
        check(texture != changed.textures.end(), "Gradient texture exists");
        check(texture->rgba->at(0) > texture->rgba->at(2), "Gradient starts red at its own origin");
        const auto last = (texture->width - 1) * 4;
        check(texture->rgba->at(last) < texture->rgba->at(last + 2),
              "Gradient ends blue at its own extent");
        // CSS math over a percentage sizes and places a layer against its paint box.
        ui_set_attribute(
            engine, owner, "style",
            "position:absolute;left:20px;top:30px;width:160px;height:60px;"
            "bbl-background-image:linear-gradient(red,blue) padding-box / calc(100% - 6px) "
            "calc(100% - 12px) / 6px 6px;");
        update();
        bounds(pal::record_ui_rml_frame(runtime, 640, 480), 0, 26, 36, 154, 48);
        ui_set_attribute(engine, owner, "style",
                         "position:absolute;left:20px;top:30px;width:160px;height:60px;"
                         "bbl-background-image:linear-gradient(red,blue) padding-box / 40px 10px / "
                         "calc(100% - 4px) 0px;");
        update();
        bounds(pal::record_ui_rml_frame(runtime, 640, 480), 0, 136, 30, 40, 10);
        // A repeating layer tiles its paint box from its placed position (columns from 10 - 40 =
        // -30 to 130, rows 0 to 40): 5 x 3 tiles, the edge ones cut by the paint box.
        ui_set_attribute(
            engine, owner, "style",
            "position:absolute;left:20px;top:30px;width:160px;height:60px;"
            "bbl-background-image:linear-gradient(red,blue) padding-box repeat / 40px 20px / "
            "10px 0px;");
        update();
        {
            const auto& tiled = pal::record_ui_rml_frame(runtime, 640, 480);
            std::size_t tiles = 0;
            for (const auto& draw : tiled.draws) {
                if (!draw.texture_id)
                    continue;
                ++tiles;
                for (std::uint32_t i = 0; i < draw.index_count; ++i) {
                    const auto& vertex = tiled.vertices.at(tiled.indices.at(draw.first_index + i));
                    check(vertex.x > 19.9f && vertex.x < 180.1f && vertex.y > 29.9f &&
                              vertex.y < 90.1f,
                          "Repeated tiles stay inside the paint box");
                }
            }
            check(tiles == 15, "A repeating layer draws one tile per covered cell");
        }
        // Along one axis, the columns tile (-30 to 130) and the one row stays at its placed y, its
        // part past the paint box cut: 5 tiles; repeat-y draws 4 rows (-10 to 50) in the placed column.
        for (const auto& [repeat, expected] :
             {std::pair{"repeat-x", std::size_t{5}}, std::pair{"repeat-y", std::size_t{4}}}) {
            ui_set_attribute(engine, owner, "style",
                             std::string("position:absolute;left:20px;top:30px;width:160px;"
                                         "height:60px;bbl-background-image:linear-gradient(red,"
                                         "blue) padding-box ") +
                                 repeat + " / 40px 20px / 10px 50px;");
            update();
            const auto& tiled = pal::record_ui_rml_frame(runtime, 640, 480);
            std::size_t tiles = 0;
            for (const auto& draw : tiled.draws)
                if (draw.texture_id) {
                    ++tiles;
                    for (std::uint32_t i = 0; i < draw.index_count; ++i) {
                        const auto& vertex =
                            tiled.vertices.at(tiled.indices.at(draw.first_index + i));
                        check(vertex.x > 19.9f && vertex.x < 180.1f && vertex.y > 29.9f &&
                                  vertex.y < 90.1f,
                              "One-axis tiles stay inside the paint box");
                    }
                }
            check(tiles == expected, "A one-axis repeating layer tiles along its axis");
        }
        // Placed in the padding box and clipped to the rounded border box (CSS background-origin
        // and background-clip): the layer reaches under the border and loses its corners.
        ui_set_attribute(
            engine, owner, "style",
            "position:absolute;left:20px;top:30px;width:160px;height:60px;"
            "border:6px solid transparent;border-radius:20px;"
            "bbl-background-image:linear-gradient(red,blue) border-box / calc(100% + 4px) "
            "calc(100% + 4px) / -2px -2px / padding-box;");
        update();
        const auto& rounded = pal::record_ui_rml_frame(runtime, 640, 480);
        const auto layer = static_cast<std::size_t>(
            std::find_if(rounded.draws.begin(), rounded.draws.end(),
                         [](const auto& draw) { return draw.texture_id != 0; }) -
            rounded.draws.begin());
        check(layer < rounded.draws.size(), "The layer draws");
        bounds(rounded, layer, 24, 34, 164, 64);
        const auto& draw = rounded.draws[layer];
        for (std::uint32_t i = 0; i < draw.index_count; ++i) {
            const auto& vertex = rounded.vertices.at(rounded.indices.at(draw.first_index + i));
            check(std::hypot(vertex.x - 24, vertex.y - 34) > 2,
                  "The rounded clip removes the layer's corner");
        }
        ui_set_attribute(
            engine, owner, "style",
            "width:160px;height:60px;bbl-background-image:linear-gradient(red,blue) padding-box / 0dp 10dp / 50% 50%;");
        update();
        check(pal::record_ui_rml_frame(runtime, 640, 480).draws.size() == 1,
              "Zero-sized image paints nothing");
        ui_set_attribute(engine, owner, "style",
                         "width:160px;height:60px;bbl-background-image:none;");
        update();
        check(pal::record_ui_rml_frame(runtime, 640, 480).draws.size() == 1 &&
                  raw->GetNumChildren(true) == 1,
              "Layer removal preserves content");
        // The background shorthand written at run time: gradient layers are the cascaded
        // image, a colour after the shorthand's image reset removes them.
        ui_set_attribute(engine, owner, "style", "width:160px;height:60px;");
        ui_set_background(engine, owner,
                          "radial-gradient(circle at 38% 32%, rgba(255,255,255,0.55), "
                          "rgba(255,255,255,0) 60%), linear-gradient(#b6a884, #b6a884)");
        update();
        check(pal::record_ui_rml_frame(runtime, 640, 480).draws.size() == 3,
              "Written gradient layers paint");
        ui_set_style_property(engine, owner, "bbl-background-image", "none");
        ui_set_background(engine, owner, "#cdaa6b");
        update();
        const auto& colored = pal::record_ui_rml_frame(runtime, 640, 480);
        check(colored.draws.size() == 2 && colored.draws.front().texture_id == 0,
              "A written colour replaces the layers");
        ui_set_background(engine, owner, " None ");
        update();
        check(pal::record_ui_rml_frame(runtime, 640, 480).draws.size() == 1,
              "A written none paints no background");
        // Equal gradients share live pixels, keep bounded idle gradients in LRU, and evict
        // textures exceeding the 32 MiB idle cache limit.
        const auto peer = ui_create_element(engine, "div");
        ui_append_to_root(engine, peer);
        update();
        const char* large = "position:absolute;left:8px;top:10px;width:340px;height:200px;"
                            "bbl-background-image:linear-gradient(red,blue);";
        ui_set_attribute(engine, owner, "style", large);
        ui_set_attribute(engine, peer, "style", large);
        const auto images = [&] {
            update();
            std::vector<std::uint64_t> ids;
            for (const auto& draw : pal::record_ui_rml_frame(runtime, 640, 480).draws)
                if (draw.texture_id)
                    ids.push_back(draw.texture_id);
            return ids;
        };
        const auto pair = images();
        check(pair.size() == 2, "Two gradient draws required");
        check(pair.front() == pair.back(), "Live gradient textures differ");
        // Axis-aligned linear gradients rasterize as 1D textures (1xH for vertical).
        {
            const auto& frame_1d = pal::record_ui_rml_frame(runtime, 640, 480);
            const auto tex_1d =
                std::find_if(frame_1d.textures.begin(), frame_1d.textures.end(),
                             [&](const auto& entry) { return entry.id == pair.front(); });
            check(tex_1d != frame_1d.textures.end() && tex_1d->width == 1 && tex_1d->height == 200,
                  "Vertical linear gradient must rasterize as 1xH");
        }
        ui_set_background(engine, peer, "linear-gradient(blue,red)");
        const auto changed_pair = images();
        check(changed_pair.size() == 2 && changed_pair.front() == pair.front() &&
                  changed_pair.back() != pair.front(),
              "A distinct gradient changed its peer");
        ui_remove(engine, peer);
        const auto single = images();
        check(single.size() == 1 && single.front() == pair.front(), "The live gradient was lost");
        ui_set_style_property(engine, owner, "bbl-background-image", "none");
        check(images().empty(), "Released gradients still paint");
        ui_set_background(engine, owner, "linear-gradient(red,blue)");
        const auto restored = images();
        check(restored.size() == 1 && restored.front() == pair.front(),
              "Bounded idle gradient texture should be reused from LRU cache");
        // A 2D angled gradient larger than max_cached_gradient_bytes (32 MiB) is not retained idle.
        ui_set_attribute(engine, owner, "style",
                         "position:absolute;left:0px;top:0px;width:3000px;height:2800px;"
                         "bbl-background-image:linear-gradient(45deg,red,blue);");
        const auto oversized = images();
        check(oversized.size() == 1, "Oversized 2D gradient draw required");
        ui_set_style_property(engine, owner, "bbl-background-image", "none");
        check(images().empty(), "Released oversized gradient still paints");
        ui_set_background(engine, owner, "linear-gradient(45deg,red,blue)");
        const auto oversized_restored = images();
        check(oversized_restored.size() == 1 && oversized_restored.front() != oversized.front(),
              "Idle oversized texture retained");
        // The default image repeats from the padding edge out under a translucent border.
        ui_set_attribute(engine, owner, "style",
                         "position:absolute;left:20px;top:30px;width:80px;height:60px;"
                         "border:4px solid rgba(0,0,0,0.5);"
                         "bbl-background-image:linear-gradient(red,blue);");
        update();
        const auto check_border = [&](bool repeats, std::size_t layers = 1) {
            const auto& painted = pal::record_ui_rml_frame(runtime, 640, 480);
            bool reaches_border = false, border_above = false;
            std::set<std::uint64_t> textures;
            std::size_t intact = 0;
            for (const auto& draw : painted.draws) {
                if (draw.texture_id) {
                    check(!border_above, "Gradient painted over the border");
                    textures.insert(draw.texture_id);
                }
                bool interior = draw.texture_id != 0;
                for (std::size_t i = draw.first_index; i < draw.first_index + draw.index_count;
                     ++i) {
                    const auto& v = painted.vertices.at(painted.indices.at(i));
                    if (draw.texture_id) {
                        reaches_border |= v.y < 33.99f;
                        interior &= v.x >= 24 && v.x <= 104 && v.y >= 34 && v.y <= 94;
                    } else if (v.y < 33.99f && v.alpha) {
                        check(!textures.empty(), "Border painted below the gradient");
                        border_above = true;
                    }
                }
                if (interior && draw.index_count == 6)
                    ++intact;
            }
            check(reaches_border == repeats && border_above, "Gradient border coverage");
            check(intact == layers, "Interior gradient tile was split by a redundant clip");
            check(textures.size() == layers, "Each gradient layer shares its tiles");
        };
        check_border(true);
        ui_set_style_property(engine, owner, "background-clip", "padding-box");
        update();
        check_border(false);
        ui_set_style_property(engine, owner, "background-clip", "border-box");
        ui_set_style_property(engine, owner, "bbl-background-repeat", "no-repeat");
        update();
        check_border(false);
        ui_set_style_property(engine, owner, "bbl-background-repeat", "repeat");
        ui_set_background(engine, owner, "linear-gradient(red,blue),linear-gradient(blue,red)");
        update();
        check_border(true, 2);
        // A padding-box clip is the plain layer's own paint box; a content-box clip refuses.
        ui_set_attribute(
            engine, owner, "style",
            "position:absolute;left:20px;top:30px;width:160px;height:60px;padding:10px;"
            "bbl-background-image:linear-gradient(red,blue);background-clip:padding-box;");
        update();
        const auto& padded = pal::record_ui_rml_frame(runtime, 640, 480);
        const auto clipped = static_cast<std::size_t>(
            std::find_if(padded.draws.begin(), padded.draws.end(),
                         [](const auto& draw) { return draw.texture_id != 0; }) -
            padded.draws.begin());
        check(clipped < padded.draws.size(), "The clipped layer draws");
        bounds(padded, clipped, 20, 30, 180, 80);
        bool refused = false;
        try {
            ui_set_background(engine, owner,
                              "linear-gradient(red,blue) center / 4px 4px no-repeat");
        } catch (const std::runtime_error&) {
            refused = true;
        }
        check(refused, "A written layer box refuses");
        ui_set_style_property(engine, owner, "background-clip", "content-box");
        refused = false;
        try {
            update();
        } catch (const std::runtime_error&) {
            refused = true;
        }
        check(refused, "A content-box clip of a plain layer refuses");
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "%s\n", error.what());
    return 1;
}
