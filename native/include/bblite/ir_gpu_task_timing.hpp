#pragma once

// The pin's GPU task timing snapshot as the IR program's plain object.

#include <bblite/ir_runtime.hpp>
#include <bblite/pal_gpu_task_timing.hpp>

#include <memory>
#include <utility>

namespace bbl::ir {

/**
 * Project one `pal::GpuTaskTimingSnapshot` as the pin's `makeTimingSnapshot`
 * plain object (`project_gpu_task_timing_snapshot`).
 */
[[nodiscard]] inline Value
gpu_task_timing_snapshot_value(std::shared_ptr<pal::GpuTaskTimingSnapshot> snapshot) {
    return pal::project_gpu_task_timing_snapshot<Value>(
        std::move(snapshot), [](const pal::GpuTaskTimingSnapshot& timing) {
            static const Shape& task = Shape::literal({"index", "name", "durationMs"});
            static const Shape& shape =
                Shape::literal({"status", "supported", "enabled", "frameIndex", "tasks",
                                "totalDurationMs", "droppedTaskCount", "error"});
            Array<Value> tasks;
            for (const pal::GpuTaskTimingEntry& entry : timing.tasks)
                tasks.push_back(make_object(
                    task, {Value(entry.index), Value(entry.name), Value(entry.duration_ms)}));
            return make_object(shape, {Value(timing.status), Value(timing.supported),
                                       Value(timing.enabled), Value(timing.frame_index),
                                       Value(std::move(tasks)), Value(timing.total_duration_ms),
                                       Value(timing.dropped_task_count),
                                       timing.error ? Value(*timing.error) : Value()});
        });
}

/**
 * `getRenderTaskGpuTimings(engine)`: the pin's `makeTimingSnapshot` object,
 * `{ status, supported, enabled, frameIndex, tasks, totalDurationMs,
 * droppedTaskCount, error }`, each task `{ index, name, durationMs }`. One
 * object per snapshot, as the pin hands its published snapshot at every
 * read (`project_gpu_task_timing_snapshot`).
 */
[[nodiscard]] inline Value render_task_gpu_timings(std::shared_ptr<pal::GpuTaskTimingState> state) {
    return gpu_task_timing_snapshot_value(get_render_task_gpu_timings(std::move(state)));
}

/**
 * `setRenderTaskGpuTimingEnabled(engine, enabled)`: a promise resolving to the
 * pin's timing snapshot object.
 */
[[nodiscard]] inline Value
set_render_task_gpu_timing_enabled_value(std::shared_ptr<pal::GpuTaskTimingState> state,
                                         bool enabled) {
    return promise_value(set_render_task_gpu_timing_enabled(std::move(state), enabled),
                         [](const std::shared_ptr<pal::GpuTaskTimingSnapshot>& snapshot) {
                             return gpu_task_timing_snapshot_value(snapshot);
                         });
}

/**
 * `measureRenderTaskOverdrawCost(engine, task, options?)`: native render tasks
 * do not expose WebGPU timestamp-query replay passes, so the probe rejects as
 * the pin's unsupported-timestamp guard does.
 */
[[nodiscard]] inline Value measure_render_task_overdraw_cost(Engine& engine, TaskHandle task,
                                                             const Value& options = Value()) {
    static_cast<void>(engine);
    static_cast<void>(task);
    static_cast<void>(options);
    return promise_object(js::Promise<Value>::rejected(
        detail::rejection(make_error("Error", "overdraw probe requires timestamp-query support"))));
}

} // namespace bbl::ir
