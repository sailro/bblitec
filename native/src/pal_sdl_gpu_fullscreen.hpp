#pragma once
// The full-screen SDL_GPU pipeline: every pass that covers its target with
// one triangle builds it here. Dawn's twin is pal_dawn_fullscreen.hpp.

#include "pal_sdl_gpu_error.hpp"
#include "pal_sdl_gpu_resources.hpp"

#include <optional>
#include <span>
#include <vector>

namespace bbl::pal {

/** What a full-screen pipeline sets besides its stages and colour formats. */
struct SdlFullscreenState {
    SDL_GPUSampleCount samples = SDL_GPU_SAMPLECOUNT_1;
    /** Of every colour target; unblended without one. */
    std::optional<SDL_GPUColorTargetBlendState> blend{};
    /** A depth target the fragment stage writes under `always`. */
    std::optional<SDL_GPUTextureFormat> depth{};
};

/** A full-screen pass's pipeline over two compiled stages: a triangle list without culling. */
inline OwnedSdlPipeline
create_sdl_fullscreen_pipeline(SDL_GPUDevice* device, const OwnedSdlShader& vertex,
                               const OwnedSdlShader& fragment,
                               std::span<const SDL_GPUTextureFormat> formats, const char* what,
                               const SdlFullscreenState& state = {}) {
    std::vector<SDL_GPUColorTargetDescription> targets;
    targets.reserve(formats.size());
    for (const SDL_GPUTextureFormat format : formats) {
        SDL_GPUColorTargetDescription target{};
        target.format = format;
        if (state.blend)
            target.blend_state = *state.blend;
        targets.push_back(target);
    }
    SDL_GPUGraphicsPipelineCreateInfo pipeline{};
    pipeline.vertex_shader = vertex.get();
    pipeline.fragment_shader = fragment.get();
    pipeline.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    pipeline.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    pipeline.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    pipeline.multisample_state.sample_count = state.samples;
    pipeline.target_info.color_target_descriptions = targets.data();
    pipeline.target_info.num_color_targets = static_cast<Uint32>(targets.size());
    if (state.depth) {
        pipeline.depth_stencil_state.enable_depth_test = true;
        pipeline.depth_stencil_state.enable_depth_write = true;
        pipeline.depth_stencil_state.compare_op = SDL_GPU_COMPAREOP_ALWAYS;
        pipeline.target_info.has_depth_stencil_target = true;
        pipeline.target_info.depth_stencil_format = *state.depth;
    }
    OwnedSdlPipeline created{create_sdl_gpu_graphics_pipeline(device, vertex, &pipeline), {device}};
    if (!created)
        gpu_error(what);
    return created;
}

} // namespace bbl::pal
