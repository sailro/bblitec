#pragma once
// The full-screen Dawn pipeline: every pass that covers its target with one
// triangle builds it here. SDL_GPU's twin is pal_sdl_gpu_fullscreen.hpp.

#include "pal_dawn_resources.hpp"

#include <optional>
#include <span>
#include <string_view>
#include <vector>

namespace bbl::pal {

/** A stage's module and entry point; without a name, the module's only one of that stage. */
struct DawnFullscreenStage {
    WGPUShaderModule module = nullptr;
    std::string_view entry{};

    [[nodiscard]] WGPUStringView entry_point() const {
        return entry.empty() ? WGPUStringView{nullptr, WGPU_STRLEN}
                             : WGPUStringView{entry.data(), entry.size()};
    }
};

/** What a full-screen pipeline sets besides its stages and colour formats. */
struct DawnFullscreenState {
    std::uint32_t samples = 1;
    /** Of every colour target; unblended without one. */
    std::optional<WGPUBlendState> blend{};
    /** A depth target the fragment stage writes under `always`. */
    std::optional<WGPUTextureFormat> depth{};
    /** The fragment stage's override constants. */
    std::span<const WGPUConstantEntry> constants{};
};

/**
 * A full-screen pass's pipeline: a triangle list without culling, laid out by
 * `layout` or, without one, by its modules.
 */
inline DawnRenderPipeline create_dawn_fullscreen_pipeline(
    WGPUDevice device, WGPUPipelineLayout layout, const DawnFullscreenStage& vertex,
    const DawnFullscreenStage& fragment, std::span<const WGPUTextureFormat> formats,
    const char* what, const DawnFullscreenState& state = {}) {
    std::vector<WGPUColorTargetState> targets;
    targets.reserve(formats.size());
    for (const WGPUTextureFormat format : formats) {
        WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
        target.format = format;
        target.blend = state.blend ? &*state.blend : nullptr;
        targets.push_back(target);
    }
    WGPUFragmentState fragment_state = WGPU_FRAGMENT_STATE_INIT;
    fragment_state.module = fragment.module;
    fragment_state.entryPoint = fragment.entry_point();
    fragment_state.constantCount = state.constants.size();
    fragment_state.constants = state.constants.data();
    fragment_state.targetCount = targets.size();
    fragment_state.targets = targets.data();
    WGPURenderPipelineDescriptor descriptor = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    descriptor.label = {what, WGPU_STRLEN};
    descriptor.layout = layout;
    descriptor.vertex.module = vertex.module;
    descriptor.vertex.entryPoint = vertex.entry_point();
    descriptor.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    descriptor.primitive.cullMode = WGPUCullMode_None;
    descriptor.multisample.count = state.samples;
    descriptor.fragment = &fragment_state;
    WGPUDepthStencilState depth = WGPU_DEPTH_STENCIL_STATE_INIT;
    if (state.depth) {
        depth.format = *state.depth;
        depth.depthWriteEnabled = WGPUOptionalBool_True;
        depth.depthCompare = WGPUCompareFunction_Always;
        descriptor.depthStencil = &depth;
    }
    return DawnRenderPipeline{
        require_dawn_resource(wgpuDeviceCreateRenderPipeline(device, &descriptor), what)};
}

} // namespace bbl::pal
