// A depth-pyramid task calls the program's `source()` once per executed frame;
// the depth of any geometry task it may name is made to be sampled before.
#include <bblite/runtime.hpp>

#include <cassert>
#include <memory>
#include <optional>

int main() {
    using namespace bbl;
    Engine engine;
    const auto scene = std::make_shared<Scene>();
    scene->engine = &engine;
    engine.rendering_contexts.push_back("scene", scene);
    const DepthPyramidHandle pyramid =
        create_depth_pyramid(engine, 1u, 1u, depth_pyramid_reduce("min"));
    assert(handle_at(engine.depth_pyramids, pyramid).reduce == DepthPyramidReduce::min);

    int calls = 0;
    std::optional<RenderTextureRef> chosen;
    const TaskHandle task =
        create_depth_pyramid_task(engine, *scene,
                                  DepthPyramidTaskOptions{"hiz",
                                                          pyramid,
                                                          [&]() -> std::optional<RenderTextureRef> {
                                                              ++calls;
                                                              return chosen;
                                                          },
                                                          {}});
    scene->tasks.push_back(task);
    const auto source = [&] { return handle_at(engine.frame_tasks, task).depth_pyramid.source; };
    assert(calls == 0 && !source());

    read_depth_pyramid_sources(engine);
    assert(calls == 1 && !source());
    for (const std::uint32_t target : {4u, 9u}) {
        chosen = RenderTextureRef{};
        chosen->target = RenderTargetHandle{target};
        read_depth_pyramid_sources(engine);
        assert(source() && source()->target.value == target);
    }
    chosen.reset();
    read_depth_pyramid_sources(engine);
    assert(calls == 4 && !source());

    handle_at(engine.frame_tasks, task).execution_enabled = false;
    read_depth_pyramid_sources(engine);
    assert(calls == 4);

    // The scene's targets are made before the first `source()`.
    const auto geometry = [&](std::uint32_t samples) {
        FrameTaskRecord record;
        record.kind = FrameTaskKind::geometry;
        record.geometry.samples = samples;
        return append_frame_task(engine, std::move(record)).value;
    };
    const std::size_t single = geometry(1);
    const std::size_t multisampled = geometry(4);
    assert(!source());
    assert(pal::geometry_depth_is_sampled(engine, single));
    assert(pal::geometry_depth_is_borrowed(engine, single));
    assert(!pal::geometry_depth_is_sampled(engine, multisampled));
    engine.frame_tasks[task.value].kind = FrameTaskKind::copy;
    assert(!pal::geometry_depth_is_sampled(engine, single));
}
