#pragma once

/** The GPU parameters of an SSAO task. */

#include <bblite/runtime.hpp>

#include <array>
#include <optional>
#include <string>
#include <utility>

namespace bbl::frame_graph_ssao_detail {
namespace {

/** `SsaoGpuParameters`: the frame's parameters, explicit data as the pin keeps them. */
struct SsaoGpuParameters {
    double depth_multiply = 0.0;
    double depth_add = 0.0;
    double tan_x = 0.0;
    double tan_y = 0.0;
    double offset_x = 0.0;
    double offset_y = 0.0;
    bool orthographic = false;
    double radius = 0.0;
    double intensity = 0.0;
    bool has_view = false;
    std::array<float, 16> view{};
    std::optional<double> phase{};
    std::string quality;
};

} // namespace
} // namespace bbl::frame_graph_ssao_detail

namespace bbl::upstream {

inline TaskHandle create_ssao_task(Engine& engine, SsaoTaskOptions options) {
    options.state.quality = options.quality;
    FrameTaskRecord task;
    task.kind = FrameTaskKind::ssao;
    task.ssao = std::move(options);
    return append_frame_task(engine, std::move(task));
}

} // namespace bbl::upstream
