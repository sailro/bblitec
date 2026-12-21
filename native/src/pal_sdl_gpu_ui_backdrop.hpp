#pragma once
#include "pal_ui_backdrop.hpp"
#include "pal_ui_filter.hpp"

#include <bblite/pal_ui.hpp>
#include <SDL3/SDL_gpu.h>
#include <array>
#include <stdexcept>
#include <vector>

namespace bbl::pal {

// SDL swapchain images are write-only. Backdrops and captures need an owned
// composition target, copied to the swapchain after the final UI draw.
struct UiSdlReadableSurface {
    SDL_GPUTexture* texture = nullptr;
    std::uint32_t width = 0, height = 0;

    void release(SDL_GPUDevice* device) {
        if (texture)
            SDL_ReleaseGPUTexture(device, texture);
        *this = {};
    }

    SDL_GPUTexture* target(SDL_GPUDevice* device, SDL_GPUTexture* swapchain,
                           SDL_GPUTextureFormat format, std::uint32_t w, std::uint32_t h,
                           bool readable) {
        if (!readable)
            return swapchain;
        if (!texture || width != w || height != h) {
            release(device);
            texture = create_frame_texture(device, format, SDL_GPU_SAMPLECOUNT_1, w, h,
                                           SDL_GPU_TEXTUREUSAGE_SAMPLER |
                                               SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
            width = w;
            height = h;
        }
        return texture;
    }

    static void present(SDL_GPUCommandBuffer* command, SDL_GPUTexture* target,
                        SDL_GPUTexture* swapchain, std::uint32_t w, std::uint32_t h) {
        if (target == swapchain)
            return;
        SDL_GPUBlitInfo blit{};
        blit.source = {target, 0, 0, 0, 0, w, h};
        blit.destination = {swapchain, 0, 0, 0, 0, w, h};
        blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
        blit.filter = SDL_GPU_FILTER_NEAREST;
        SDL_BlitGPUTexture(command, &blit);
    }
};

struct UiBackdropSdlResources {
    struct Pair {
        SDL_GPUTexture* first = nullptr;
        SDL_GPUTexture* second = nullptr;
        std::uint32_t blur_width = 0, blur_height = 0;
    };
    SDL_GPUGraphicsPipeline* pipeline = nullptr;
    SDL_GPUGraphicsPipeline* sample_pipeline = nullptr;
    std::vector<Pair> pairs;
    std::vector<std::array<float, 4>> uploaded_sample_uvs;

    void release(SDL_GPUDevice* device) {
        for (auto& pair : pairs) {
            if (pair.first)
                SDL_ReleaseGPUTexture(device, pair.first);
            if (pair.second)
                SDL_ReleaseGPUTexture(device, pair.second);
        }
        if (pipeline)
            SDL_ReleaseGPUGraphicsPipeline(device, pipeline);
        if (sample_pipeline)
            SDL_ReleaseGPUGraphicsPipeline(device, sample_pipeline);
        *this = {};
    }
};

inline SDL_GPUTexture*
prepare_ui_backdrop_sdl_gpu(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command,
                            SDL_GPUTexture* source_texture, SDL_GPUBuffer* vertices,
                            SDL_GPUBuffer* indices, SDL_GPUSampler* sampler,
                            UiBackdropSdlResources& resources, const UiRenderFrame& frame,
                            std::size_t backdrop_index,
                            SDL_GPUGraphicsPipeline* filter_pipeline = nullptr) {
    const auto& backdrop = frame.backdrops[backdrop_index];
    if (resources.pairs.size() <= backdrop_index)
        resources.pairs.resize(backdrop_index + 1);
    auto& pair = resources.pairs[backdrop_index];
    sync_ui_backdrop_blur_targets(pair, backdrop, pair.first != nullptr,
                                  [&](std::uint32_t width, std::uint32_t height) {
                                      if (pair.first)
                                          SDL_ReleaseGPUTexture(device, pair.first);
                                      if (pair.second)
                                          SDL_ReleaseGPUTexture(device, pair.second);
                                      pair.first = create_frame_texture(
                                          device, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
                                          SDL_GPU_SAMPLECOUNT_1, width, height,
                                          SDL_GPU_TEXTUREUSAGE_SAMPLER |
                                              SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
                                      pair.second = create_frame_texture(
                                          device, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
                                          SDL_GPU_SAMPLECOUNT_1, width, height,
                                          SDL_GPU_TEXTUREUSAGE_SAMPLER |
                                              SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
                                  });

    const std::array<float, 16> projection{
        2.0f / frame.width, 0, 0, 0, 0, -2.0f / frame.height, 0, 0, 0, 0, 0.0001f, 0, -1, 1, 0, 1};
    const std::array<float, 2> translation{0, 0};
    SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(), sizeof(projection));
    SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(), sizeof(translation));
    const SDL_GPUBufferBinding vertex_binding{vertices, 0}, index_binding{indices, 0};
    const std::array<SDL_GPUTexture*, 4> textures{nullptr, source_texture, pair.first, pair.second};
    const bool use_filter_blur =
        filter_pipeline != nullptr && backdrop.blur_radius > 0 &&
        backdrop.blur_radius < static_cast<std::int32_t>(backdrop.blur_weights.size());
    const SDL_GPUViewport blur_viewport{0.0f, 0.0f, static_cast<float>(backdrop.blur_width),
                                        static_cast<float>(backdrop.blur_height), 0.0f, 1.0f};
    for (const auto& step : ui_backdrop_draw_plan(backdrop)) {
        if (step.output == UiBackdropSurface::target || step.count == 0)
            continue;
        SDL_GPUColorTargetInfo attachment{};
        attachment.texture = textures[static_cast<std::size_t>(step.output)];
        attachment.load_op = SDL_GPU_LOADOP_DONT_CARE;
        attachment.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &attachment, 1, nullptr)};
        if (!pass)
            throw std::runtime_error(SDL_GetError());
        SDL_GPUTexture* const input_tex = textures[static_cast<std::size_t>(step.input)];
        if (step.input != UiBackdropSurface::snapshot && use_filter_blur) {
            // Single fullscreen-triangle separable Gaussian pass via `ui-filter.frag` with edge
            // clamping enabled (`parameters.z = 1`). Bind both declared fragment SRV slots to keep
            // D3D12 Debug Layer validation clean.
            SDL_SetGPUViewport(pass, &blur_viewport);
            SDL_BindGPUGraphicsPipeline(pass, filter_pipeline);
            const std::array<SDL_GPUTextureSamplerBinding, 2> bindings{
                {{input_tex, sampler}, {input_tex, sampler}}};
            SDL_BindGPUFragmentSamplers(pass, 0, bindings.data(),
                                        static_cast<Uint32>(bindings.size()));
            UiFilterUniforms uniforms{};
            const bool horizontal = step.input == UiBackdropSurface::first;
            uniforms.parameters = {horizontal ? 2.0f : 3.0f,
                                   static_cast<float>(backdrop.blur_radius), 1.0f, 0.0f};
            uniforms.weights = backdrop.blur_weights;
            uniforms.uv_scale = {1.0f, 1.0f, 1.0f, 1.0f};
            SdlGpuWriteDevice{}.write_fragment_uniform(command, 0, &uniforms, sizeof(uniforms));
            SDL_DrawGPUPrimitives(pass, 3, 1, 0, 0);
        } else {
            SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
            SDL_BindGPUIndexBuffer(pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_32BIT);
            const SDL_GPUTextureSamplerBinding texture_binding{input_tex, sampler};
            SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
            // Step 0 samples the backdrop rect directly from source_texture (UV-remapped);
            // fallback steps 1-2 overwrite every pixel with their first full-target tap
            // (non-blended) so LOADOP_DONT_CARE skips clearing the FP16 target, then accumulate
            // remaining blur taps additively.
            const std::uint32_t first_count =
                step.input == UiBackdropSurface::snapshot
                    ? step.count
                    : std::min<std::uint32_t>(step.count, UiBackdrop::sample_index_count);
            SDL_BindGPUGraphicsPipeline(pass, resources.sample_pipeline);
            SDL_DrawGPUIndexedPrimitives(pass, first_count, 1, step.first, 0, 0);
            if (step.count > first_count) {
                SDL_BindGPUGraphicsPipeline(pass, resources.pipeline);
                SDL_DrawGPUIndexedPrimitives(pass, step.count - first_count, 1,
                                             step.first + first_count, 0, 0);
            }
        }
        pass.end();
    }
    return pair.first;
}

inline void render_ui_backdrop_sdl_gpu(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command,
                                       SDL_GPUTexture* target, SDL_GPUBuffer* vertices,
                                       SDL_GPUBuffer* indices, SDL_GPUSampler* sampler,
                                       SDL_GPUGraphicsPipeline* composite_pipeline,
                                       UiBackdropSdlResources& resources,
                                       const UiRenderFrame& frame, std::size_t backdrop_index,
                                       SDL_GPUGraphicsPipeline* filter_pipeline = nullptr) {
    SDL_GPUTexture* const blurred =
        prepare_ui_backdrop_sdl_gpu(device, command, target, vertices, indices, sampler, resources,
                                    frame, backdrop_index, filter_pipeline);
    const auto& backdrop = frame.backdrops[backdrop_index];
    const SDL_GPUBufferBinding vertex_binding{vertices, 0}, index_binding{indices, 0};
    SDL_GPUColorTargetInfo attachment{};
    attachment.texture = target;
    attachment.load_op = SDL_GPU_LOADOP_LOAD;
    attachment.store_op = SDL_GPU_STOREOP_STORE;
    SdlRenderPass pass{SDL_BeginGPURenderPass(command, &attachment, 1, nullptr)};
    if (!pass)
        throw std::runtime_error(SDL_GetError());
    SDL_BindGPUGraphicsPipeline(pass, composite_pipeline);
    SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
    SDL_BindGPUIndexBuffer(pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_32BIT);
    const SDL_GPUTextureSamplerBinding texture_binding{blurred, sampler};
    SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
    SDL_DrawGPUIndexedPrimitives(pass, backdrop.composite_index_count, 1,
                                 backdrop.composite_index(), 0, 0);
    pass.end();
}

} // namespace bbl::pal
