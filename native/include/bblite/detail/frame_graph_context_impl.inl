/** A frame-graph context's calls. */

#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/frame_graph_context.hpp>

#include <utility>

namespace bbl {
using namespace frame_graph_context_detail;

FrameGraphContext create_frame_graph_context(Engine& engine) {
    FrameGraphContext context;
    context.engine = &engine;
    return context;
}

void add_task(FrameGraphContext& context, TaskHandle task) {
    require_context_task(context, task);
    context.tasks.push_back(task);
}

void add_task_at_start(FrameGraphContext& context, TaskHandle task) {
    require_context_task(context, task);
    context.tasks.insert(context.tasks.begin(), task);
}

void on_frame_graph_update(
    FrameGraphContext& context,
    js::Callback<void(float)> callback) {
    context.updates.push_back(std::move(callback));
}

} // namespace bbl
