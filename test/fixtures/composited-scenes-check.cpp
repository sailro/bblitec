// The scenes a frame draws and the order it records them in
// (pal_composited_scenes.hpp), over scenes whose tasks write the surface, load
// it, or draw only into a target of their own.
#include "no-image-decoder.hpp"
#include "pal_composited_scenes.hpp"

#include <cassert>
#include <cstdio>
#include <vector>

using namespace bbl;

namespace {
struct Program {
    Engine engine;
    std::vector<std::shared_ptr<Scene>> scenes;
    RenderTargetHandle picture;

    Program() {
        engine.swapchain_target = target(true);
        picture = target(false);
    }

    RenderTargetHandle target(bool swapchain) {
        RenderTargetRecord record;
        record.swapchain = swapchain;
        engine.render_targets.push_back(record);
        return {static_cast<std::uint32_t>(engine.render_targets.size() - 1)};
    }

    /** A registered scene; `direct` keeps its own pass, which clears the surface. */
    std::shared_ptr<Scene> scene(bool direct) {
        const auto scene = std::make_shared<Scene>(create_scene_context(engine));
        scene->state->default_render_task = direct;
        engine.rendering_contexts.push_back("scene", scene);
        scenes.push_back(scene);
        return scene;
    }

    void render(const std::shared_ptr<Scene>& scene, RenderTargetHandle into, bool clear) {
        FrameTaskRecord task;
        task.kind = FrameTaskKind::render;
        task.render.target = into;
        task.render.clear = clear;
        add(scene, task);
    }

    void copy(const std::shared_ptr<Scene>& scene, RenderTargetHandle into, bool viewport) {
        FrameTaskRecord task;
        task.kind = FrameTaskKind::copy;
        task.copy.target = into;
        task.copy.has_viewport = viewport;
        add(scene, task);
    }

    void add(const std::shared_ptr<Scene>& scene, const FrameTaskRecord& task) {
        engine.frame_tasks.push_back(task);
        scene->state->tasks.push_back({static_cast<std::uint32_t>(engine.frame_tasks.size() - 1)});
    }

    /** The visited scenes by registration index, the root first. */
    std::vector<std::size_t> visited() const {
        std::vector<std::size_t> indices;
        for (const auto& scene : pal::composited_scenes(engine))
            for (std::size_t index = 0; index < scenes.size(); ++index)
                if (scenes[index] == scene)
                    indices.push_back(index);
        return indices;
    }

    /** The same scenes as a frame records them. */
    std::vector<std::size_t> recorded() const {
        const auto drawn = pal::composited_scenes(engine);
        const pal::CompositedOrder order{engine, drawn};
        const auto indices = visited();
        std::vector<std::size_t> result;
        for (std::size_t position = 0; position < order.size(); ++position)
            result.push_back(indices[order.layer(position)]);
        assert(order.layer(order.root()) == 0);
        return result;
    }
};

using Indices = std::vector<std::size_t>;
} // namespace

int main() {
    {
        // A clearing scene hides the one before it.
        Program program;
        program.scene(true);
        program.scene(true);
        assert(program.visited() == Indices{1});
        assert(pal::composited_root(program.engine) == program.scenes[1]);
    }
    {
        // A hidden scene that also renders into a target runs ahead of the root.
        Program program;
        program.render(program.scene(false), program.picture, true);
        program.scene(true);
        program.copy(program.scene(false), program.engine.swapchain_target, true);
        assert((program.visited() == Indices{1, 0, 2}));
        assert((program.recorded() == Indices{0, 1, 2}));
    }
    {
        // One between two kept scenes runs where it is registered.
        Program program;
        program.scene(true);
        program.render(program.scene(false), program.picture, true);
        program.render(program.scene(false), program.engine.swapchain_target, false);
        assert((program.visited() == Indices{0, 1, 2}));
        assert((program.recorded() == Indices{0, 1, 2}));
    }
    {
        // A copy into the whole surface clears it; the copies the graph adds
        // for the default task are no drawing of the scene's own.
        Program program;
        const auto first = program.scene(true);
        FrameTaskRecord resolve;
        resolve.kind = FrameTaskKind::copy;
        resolve.copy.target = program.picture;
        program.engine.frame_tasks.push_back(resolve);
        SceneInternalPass pass;
        pass.task = {static_cast<std::uint32_t>(program.engine.frame_tasks.size() - 1)};
        first->state->internal_passes.push_back(pass);
        program.copy(program.scene(false), program.engine.swapchain_target, false);
        assert(program.visited() == Indices{1});
    }
    std::puts("composited-scenes-check: ok");
    return 0;
}
