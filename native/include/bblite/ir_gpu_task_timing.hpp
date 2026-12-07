#pragma once

// The pin's GPU task timing snapshot as the IR program's plain object.

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_gpu_task_timing.hpp>

#include <memory>
#include <utility>

namespace bbl::ir {

/**
 * `getRenderTaskGpuTimings(engine)`: the pin's `makeTimingSnapshot` object,
 * `{ status, supported, enabled, frameIndex, tasks, totalDurationMs,
 * droppedTaskCount, error }`, each task `{ index, name, durationMs }`. One
 * object per snapshot, as the pin hands its published snapshot at every
 * read (`project_gpu_task_timing_snapshot`).
 */
[[nodiscard]] inline Value render_task_gpu_timings(std::shared_ptr<pal::GpuTaskTimingState> state) {
    return pal::project_gpu_task_timing_snapshot<Value>(
        get_render_task_gpu_timings(std::move(state)),
        [](const pal::GpuTaskTimingSnapshot& timing) {
            static const Shape& task = Shape::literal({"index", "name", "durationMs"});
            static const Shape& snapshot =
                Shape::literal({"status", "supported", "enabled", "frameIndex", "tasks",
                                "totalDurationMs", "droppedTaskCount", "error"});
            Array<Value> tasks;
            for (const pal::GpuTaskTimingEntry& entry : timing.tasks)
                tasks.push_back(make_object(
                    task, {Value(entry.index), Value(entry.name), Value(entry.duration_ms)}));
            return make_object(snapshot, {Value(timing.status), Value(timing.supported),
                                          Value(timing.enabled), Value(timing.frame_index),
                                          Value(std::move(tasks)), Value(timing.total_duration_ms),
                                          Value(timing.dropped_task_count),
                                          timing.error ? Value(*timing.error) : Value()});
        });
}

} // namespace bbl::ir
