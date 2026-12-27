#include "pal_ui_rml.cpp"
#include "ui-headless-fixture.hpp"
#include <cassert>

int main() try {
    using namespace bbl;
    assert(SDL_Init(SDL_INIT_VIDEO));
    auto* window = SDL_CreateWindow("Blend groups", 128, 128, SDL_WINDOW_HIDDEN);
    assert(window);
    {
        Engine engine;
        const auto box = [&](std::string_view style) {
            const auto child = ui_create_element(engine, "div");
            ui_set_attribute(engine, child, "style",
                             "width:64px;height:64px;" + std::string(style));
            return child;
        };
        const auto parent = box("background-color:#4080c0;");
        const auto group = box("");
        const auto foreground = box("background-color:#c08040;");
        ui_append_to_root(engine, parent);
        ui_append_child(engine, parent, group);
        ui_append_child(engine, group, foreground);
        pal::UiRmlRuntime runtime(engine, window, 128, 128);
        // A deferred root backdrop has no geometry of its own. It still needs
        // its return composite before the layer can be popped.
        auto& recorder = runtime.render_interface;
        ui_set_style_property(engine, parent, "backdrop-filter", "blur(2px)");
        pal::update_ui_rml_runtime(runtime, 128, 128);
        const auto& blurred = pal::record_ui_rml_frame(runtime, 128, 128);
        assert(blurred.backdrops.size() == 1);
        assert(blurred.backdrops.front().kernel_index_count > 6);
        assert(blurred.backdrops.front().composite_index_count > 0);
        assert(std::count_if(blurred.operations.begin(), blurred.operations.end(),
                             [](const auto& operation) {
                                 return operation.kind == pal::UiRenderOperation::Kind::Backdrop &&
                                        operation.index == 0;
                             }) == 1);
        ui_set_style_property(engine, parent, "backdrop-filter", "none");

        using pal::UiBlendMode;
        const auto check = [&](std::array<int, 4> expected,
                               UiBlendMode blend = UiBlendMode::Multiply, int x = 32) {
            pal::update_ui_rml_runtime(runtime, 128, 128);
            recorder.begin_frame(128, 128, {0, 0, 128, 128});
            runtime.context->Render();
            auto& frame = recorder.frame;
            assert(std::count_if(frame.composites.begin(), frame.composites.end(),
                                 [](const auto& c) { return c.blend != UiBlendMode::Normal; }) ==
                   int(blend != UiBlendMode::Normal));
            for (const auto& composite : frame.composites)
                assert(composite.blend == UiBlendMode::Normal || composite.blend == blend);
            frame.operations.insert(frame.operations.begin(),
                                    {pal::UiRenderOperation::Kind::ResetLayer, 0, 0});
            pal::UiSnapshotScratch scratch;
            const auto pixels = pal::snapshot_ui_layer(frame, {}, 0, 0, 0, 128, 128, scratch);
            const auto* pixel = &pixels[(32 * 128 + x) * 4];
            for (int i = 0; i < 4; i++)
                if (std::abs(pixel[i] - expected[i]) > 1) {
                    std::fprintf(stderr, "RGBA: %d %d %d %d expected %d %d %d %d\n", pixel[0],
                                 pixel[1], pixel[2], pixel[3], expected[0], expected[1],
                                 expected[2], expected[3]);
                    throw std::runtime_error("Unexpected composite");
                }
        };
        ui_set_style_property(engine, foreground, "mix-blend-mode", "multiply");
        check({48, 64, 48, 255});
        ui_set_style_property(engine, group, "isolation", "isolate");
        check({192, 128, 64, 255});
        ui_set_style_property(engine, group, "isolation", "auto");
        ui_set_style_property(engine, foreground, "filter", "brightness(.5)");
        check({24, 32, 24, 255});
        ui_set_style_property(engine, foreground, "filter", "none");
        ui_set_style_property(engine, parent, "background-color", "transparent");
        check({192, 128, 64, 255});
        ui_set_style_property(engine, parent, "background-color", "rgba(64,128,192,.5)");
        ui_set_style_property(engine, foreground, "opacity", ".5");
        check({76, 80, 76, 192});
        ui_set_style_property(engine, foreground, "clip-path", "polygon(0 0, 100% 0, 0 100%)");
        check({76, 80, 76, 192}, UiBlendMode::Multiply, 10);
        check({32, 64, 96, 128}, UiBlendMode::Multiply, 52);
        check({54, 72, 86, 160}, UiBlendMode::Multiply, 31);
        // The diagonal is clipped on the multisampled source, not a second
        // time at the single-sample destination.
        const auto& clipped = recorder.frame.composites.back();
        assert(clipped.index_count == 6);
        for (std::size_t i = 0; i < clipped.index_count; ++i) {
            const auto& v =
                recorder.frame.vertices[recorder.frame.indices[clipped.first_index + i]];
            assert((v.x == 0 || v.x == 64) && (v.y == 0 || v.y == 64));
        }
        ui_set_style_property(engine, foreground, "mix-blend-mode", "normal");
        check({112, 96, 80, 192}, UiBlendMode::Normal, 10);
        ui_set_style_property(engine, foreground, "mix-blend-mode", "multiply");
        check({76, 80, 76, 192}, UiBlendMode::Multiply, 10);
        ui_set_style_property(engine, foreground, "mix-blend-mode", "difference");
        check({96, 64, 96, 192}, UiBlendMode::Difference, 10);
        check({32, 64, 96, 128}, UiBlendMode::Difference, 52);
        check({64, 64, 96, 160}, UiBlendMode::Difference, 31);
        assert(pal::ui_frame_reads_target(recorder.frame));
        ui_set_style_property(engine, foreground, "clip-path", "none");
        ui_set_style_property(engine, foreground, "opacity", "1");
        ui_set_style_property(engine, parent, "background-color", "#4080c0");
        check({128, 0, 128, 255}, UiBlendMode::Difference);
        ui_set_style_property(engine, foreground, "filter", "brightness(.5)");
        check({32, 64, 160, 255}, UiBlendMode::Difference);
        ui_set_style_property(engine, group, "isolation", "isolate");
        check({96, 64, 32, 255}, UiBlendMode::Difference);
        assert(!pal::ui_frame_reads_target(recorder.frame));
        ui_set_style_property(engine, foreground, "mix-blend-mode", "screen");
        try {
            pal::update_ui_rml_runtime(runtime, 128, 128);
            assert(false);
        } catch (const std::runtime_error& error) {
            assert(std::string_view(error.what()).find("mix-blend-mode") != std::string_view::npos);
        }
    }
    SDL_DestroyWindow(window);
    SDL_Quit();
} catch (const std::exception& error) {
    std::fprintf(stderr, "Blend fixture: %s\n", error.what());
    return 1;
}
