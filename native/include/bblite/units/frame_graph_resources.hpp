#pragma once

/** A target's resize state. */

#include <bblite/js_data.hpp>
#include <bblite/pal_gpu_retirement.hpp>

#include <functional>
#include <memory>
#include <vector>

namespace bbl::frame_graph_resources_detail {
namespace {

struct SurfaceResizeObserver {
    std::function<void()> callback;
    bool pending;
};

struct SurfaceResizeState {
    js::Set<std::shared_ptr<SurfaceResizeObserver>> callbacks;
    bool notification_pending = false;
    bool notifying = false;
    bool disposed = false;
    bool surface = false;
    pal::GpuRetirementBatch retired = std::make_shared<std::vector<pal::GpuRetirement>>();
    std::shared_ptr<pal::GpuRetirementState> engine;
};

} // namespace
} // namespace bbl::frame_graph_resources_detail
