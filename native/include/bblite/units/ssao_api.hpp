#pragma once

/** An SSAO task's calls. */

#include <bblite/runtime.hpp>

#include <cstdint>

namespace bbl::upstream {

/** `resetSsaoTemporal`, lowered from its own body. */
void reset_ssao_temporal(SsaoTemporalSettings& settings);

/** The half-resolution adapter's activation for a source extent; whether Half is active. */
bool ssao_prepare_resolution(SsaoTaskOptions& task, std::uint32_t width, std::uint32_t height);

/** The task's `prepare` without an adapter: whether it replaces its working owner (`task._gpu`). */
bool ssao_owner_replaced(const SsaoOwnerShape& gpu, std::uint64_t device, double width,
                         double height);

/** The inactive half adapter's `prepare`: whether it replaces the working owner it was handed. */
bool ssao_inactive_owner_replaced(const SsaoOwnerShape& gpu, std::uint64_t device, double width,
                                  double height);

/** The active half adapter's `prepare`: whether it creates its pipeline (`state`) anew. */
bool ssao_pipeline_replaced(const SsaoPipelineShape& state, std::uint64_t device, double width,
                            double height, const SsaoTaskOptions& task, bool normal, bool velocity);

/** `ssaoMotionMaskCellCount`: the 4-word cells of the motion-mask pyramid over an extent. */
double ssao_motion_mask_cell_count(double width, double height);

/** The level count of the pin's AO mip chains over a working extent (`createSsaoGpu`'s `mips`). */
double ssao_mip_level_count(double width, double height);

/** The active half adapter's refusal of a velocity input built at another extent than the source. */
void ssao_require_half_velocity(bool velocity, std::uint32_t velocity_width,
                                std::uint32_t velocity_height, std::uint32_t width,
                                std::uint32_t height);

/** Whether motion pruning's `_prepareGpu` installs its transport extension for the task's settings. */
bool ssao_installs_transport(const SsaoTaskOptions& task);

/** One frame of the task's `execute`, with the backend's answers for its GPU state. */
SsaoFrameDecision ssao_frame(Engine& engine, SsaoTaskOptions& task, const SsaoFrameInputs& inputs);

/** The task's `record` (`buildFrameGraphTask`): its settings' validation and working resolution. */
void ssao_task_record(SsaoTaskOptions& task);

} // namespace bbl::upstream
