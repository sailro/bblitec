/**
 * What a changed UI frame repaints of a retained overlay, and when its
 * geometry is uploaded again (`pal_gpu_ui_overlay.hpp`).
 */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";
import {
    optionalNativeFixtureTools,
    runGeneratedProgram,
} from "./native-fixture.js";

const nativeTools = optionalNativeFixtureTools(false);

test(
    "a UI frame repaints only what changed since the retained overlay",
    { skip: !nativeTools },
    () => {
        assert.ok(nativeTools);
        const output = runGeneratedProgram(
            nativeTools,
            "ui-overlay-plan",
            `#include "${resolve("native/src/pal_gpu_ui_overlay.hpp").replaceAll("\\", "/")}"
#include <cstdio>
using namespace bbl;
using namespace bbl::pal;
struct Box { float left, top, right, bottom; std::uint8_t color = 10; };
UiRenderFrame frame_of(std::vector<Box> boxes, std::uint32_t size = 200, bool grouped = false) {
    UiRenderFrame frame{};
    frame.width = frame.height = size;
    frame.layer_count = grouped ? 1u : 0u;
    for (const Box& box : boxes) {
        UiRenderDraw draw{};
        draw.first_index = static_cast<std::uint32_t>(frame.indices.size());
        draw.index_count = 6;
        draw.scissor_width = draw.scissor_height = size;
        draw.layer = grouped ? 1u : 0u;
        append_ui_quad(frame, box.left, box.top, box.right, box.bottom, box.color);
        frame.draws.push_back(draw);
    }
    if (grouped) {
        UiLayerComposite composite{};
        composite.source = 1;
        composite.width = composite.height = 40;
        composite.index_count = 6;
        composite.first_index = static_cast<std::uint32_t>(frame.indices.size());
        append_ui_quad(frame, 0, 0, 40, 40, 255);
        frame.composites.push_back(composite);
        frame.operations.push_back({UiRenderOperation::Kind::Composite,
                                    static_cast<std::uint32_t>(frame.draws.size()), 0});
    }
    frame.composite_first_index = static_cast<std::uint32_t>(frame.indices.size());
    append_ui_quad(frame, 0, 0, static_cast<float>(size), static_cast<float>(size), 255);
    return frame;
}
void plan(const char* name, const UiRenderFrame& before, const UiRenderFrame& after) {
    SpriteUiOverlaySnapshot held;
    held.retain(before, 0, false, pal::detail::ui_overlay_frame_meta(before, 0), std::nullopt);
    const auto result = pal::detail::compute_ui_overlay_partial_plan(held, after, 0, false,
                                                                pal::detail::ui_overlay_frame_meta(after, 0));
    using Status = pal::detail::UiOverlayPartialPlan::Status;
    std::printf("%s: %s", name, result.status == Status::unchanged ? "unchanged"
                                : result.status == Status::partial ? "partial" : "full");
    for (std::size_t i = 0; i < result.dirty_rects.count; ++i) {
        const UiScissorRect& rect = result.dirty_rects.rects[i];
        std::printf(" [%d %d %d %d]", rect.left, rect.top, rect.width, rect.height);
    }
    std::printf("\\n");
}
int main() {
    const Box first{10, 10, 20, 20}, second{150, 150, 160, 160}, third{100, 10, 110, 20};
    const UiRenderFrame base = frame_of({first, second});
    plan("same", base, frame_of({first, second}));
    plan("moved", base, frame_of({Box{12, 10, 22, 20}, second}));
    plan("two far apart", base, frame_of({Box{10, 10, 20, 20, 90}, Box{150, 150, 160, 160, 90}}));
    plan("added", base, frame_of({first, third, second}));
    plan("removed", base, frame_of({second}));
    plan("at the edge", frame_of({Box{0, 0, 10, 10}}), frame_of({Box{0, 0, 10, 10, 90}}));
    plan("most of the frame", base, frame_of({Box{10, 10, 190, 190}, second}));
    plan("resized", base, frame_of({first, second}, 300));
    const UiRenderFrame group = frame_of({first}, 200, true);
    plan("same group", group, frame_of({first}, 200, true));
    plan("draw in the group", group, frame_of({Box{10, 10, 20, 20, 90}}, 200, true));

    UiOverlayDirtyRects rects;
    for (const int left : {0, 20, 60, 120, 190})
        rects.add({left, 0, 4, 4});
    std::printf("five rects: %zu, %lld pixels\\n", rects.count, static_cast<long long>(rects.total_area()));

    UiUploadedGeometry geometry;
    const auto uploads = [&](const char* name, const UiRenderFrame& frame, bool replaced) {
        std::printf("%s: %d\\n", name, geometry.advance(frame, replaced) ? 1 : 0);
    };
    uploads("first upload", base, true);
    uploads("same geometry", frame_of({first, second}), false);
    uploads("buffer replaced", base, true);
    uploads("recoloured", frame_of({Box{10, 10, 20, 20, 90}, second}), false);
    uploads("fewer", frame_of({second}), false);
}
`,
            { flags: ["/DBBLITE_HAS_UI=1"] },
        );
        assert.deepEqual(output.trim().split(/\r?\n/), [
            "same: unchanged",
            // Each box is a pixel wider than what it covers.
            "moved: partial [9 9 14 12]",
            "two far apart: partial [9 9 12 12] [149 149 12 12]",
            "added: partial [99 9 12 12]",
            "removed: partial [9 9 12 12]",
            "at the edge: partial [0 0 11 11]",
            "most of the frame: full",
            "resized: full",
            "same group: unchanged",
            "draw in the group: partial [0 0 42 42]",
            // The two nearest rects join.
            "five rects: 4, 144 pixels",
            "first upload: 1",
            "same geometry: 0",
            "buffer replaced: 1",
            "recoloured: 1",
            "fewer: 1",
        ]);
    },
);
