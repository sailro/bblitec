#pragma once

/** The task and engine a frame-graph context names. */

#include <bblite/runtime.hpp>

#include <stdexcept>

namespace bbl::frame_graph_context_detail {
namespace {

[[maybe_unused]] void require_context_engine(const FrameGraphContext& context) {
    if (!context.engine) {
        throw std::runtime_error("FrameGraphContext is not associated with an engine.");
    }
}

[[maybe_unused]] void require_context_task(const FrameGraphContext& context, TaskHandle task) {
    require_context_engine(context);
    if (task.value >= context.engine->frame_tasks.size()) {
        throw std::runtime_error("Invalid frame-graph task handle.");
    }
}

} // namespace
} // namespace bbl::frame_graph_context_detail
