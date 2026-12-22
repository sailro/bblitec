#pragma once
#include "pal_ui_backdrop.hpp"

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
        SDL_GPUTexture* snapshot = nullptr;
        SDL_GPUTexture* first = nullptr;
        SDL_GPUTexture* second = nullptr;
        std::uint32_t source_width = 0, source_height = 0;
        std::uint32_t blur_width = 0, blur_height = 0;
    };
    SDL_GPUGraphicsPipeline* pipeline = nullptr;
    std::vector<Pair> pairs;

    void release(SDL_GPUDevice* device) {
        for (auto& pair : pairs) {
            if (pair.snapshot)
                SDL_ReleaseGPUTexture(device, pair.snapshot);
            if (pair.first)
                SDL_ReleaseGPUTexture(device, pair.first);
            if (pair.second)
                SDL_ReleaseGPUTexture(device, pair.second);
        }
        if (pipeline)
            SDL_ReleaseGPUGraphicsPipeline(device, pipeline);
        *this = {};
    }
};

inline SDL_GPUTexture* prepare_ui_backdrop_sdl_gpu(
    SDL_GPUDevice* device, SDL_GPUCommandBuffer* command, SDL_GPUTexture* source_texture,
    SDL_GPUTextureFormat target_format, SDL_GPUBuffer* vertices, SDL_GPUBuffer* indices,
    SDL_GPUSampler* sampler, UiBackdropSdlResources& resources, const UiRenderFrame& frame,
    std::size_t backdrop_index, std::int32_t source_offset_x = 0, std::int32_t source_offset_y = 0,
    bool use_blit_snapshot = false) {
    const auto& backdrop = frame.backdrops[backdrop_index];
    if (resources.pairs.size() <= backdrop_index)
        resources.pairs.resize(backdrop_index + 1);
    auto& pair = resources.pairs[backdrop_index];
    sync_ui_backdrop_targets(
        pair, backdrop, pair.snapshot != nullptr, pair.first != nullptr,
        [&](std::uint32_t width, std::uint32_t height) {
            if (pair.snapshot)
                SDL_ReleaseGPUTexture(device, pair.snapshot);
            pair.snapshot = create_frame_texture(
                device, target_format, SDL_GPU_SAMPLECOUNT_1, width, height,
                SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
        },
        [&](std::uint32_t width, std::uint32_t height) {
            if (pair.first)
                SDL_ReleaseGPUTexture(device, pair.first);
            if (pair.second)
                SDL_ReleaseGPUTexture(device, pair.second);
            pair.first = create_frame_texture(
                device, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT, SDL_GPU_SAMPLECOUNT_1, width,
                height, SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
            pair.second = create_frame_texture(
                device, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT, SDL_GPU_SAMPLECOUNT_1, width,
                height, SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
        });
    const Uint32 src_x = static_cast<Uint32>(backdrop.left - source_offset_x);
    const Uint32 src_y = static_cast<Uint32>(backdrop.top - source_offset_y);
    if (use_blit_snapshot) {
        SDL_GPUBlitInfo blit{};
        blit.source = {source_texture, 0, 0, src_x, src_y, backdrop.width, backdrop.height};
        blit.destination = {pair.snapshot, 0, 0, 0, 0, backdrop.width, backdrop.height};
        blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
        blit.filter = SDL_GPU_FILTER_NEAREST;
        SDL_BlitGPUTexture(command, &blit);
    } else {
        SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
        const SDL_GPUTextureLocation source{source_texture, 0, 0, src_x, src_y, 0};
        const SDL_GPUTextureLocation destination{pair.snapshot, 0, 0, 0, 0, 0};
        SDL_CopyGPUTextureToTexture(copy, &source, &destination, backdrop.width, backdrop.height, 1,
                                    false);
        copy.end();
    }

    const std::array<float, 16> projection{
        2.0f / frame.width, 0, 0, 0, 0, -2.0f / frame.height, 0, 0, 0, 0, 0.0001f, 0, -1, 1, 0, 1};
    const std::array<float, 2> translation{0, 0};
    SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(), sizeof(projection));
    SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(), sizeof(translation));
    const SDL_GPUBufferBinding vertex_binding{vertices, 0}, index_binding{indices, 0};
    const std::array<SDL_GPUTexture*, 4> textures{nullptr, pair.snapshot, pair.first, pair.second};
    for (const auto& step : ui_backdrop_draw_plan(backdrop)) {
        if (step.output == UiBackdropSurface::target || step.count == 0)
            continue;
        SDL_GPUColorTargetInfo attachment{};
        attachment.texture = textures[static_cast<std::size_t>(step.output)];
        attachment.load_op = SDL_GPU_LOADOP_CLEAR;
        attachment.store_op = SDL_GPU_STOREOP_STORE;
        attachment.clear_color = {0, 0, 0, 0};
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &attachment, 1, nullptr)};
        if (!pass)
            throw std::runtime_error(SDL_GetError());
        SDL_BindGPUGraphicsPipeline(pass, resources.pipeline);
        SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
        SDL_BindGPUIndexBuffer(pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_32BIT);
        const SDL_GPUTextureSamplerBinding texture_binding{
            textures[static_cast<std::size_t>(step.input)], sampler};
        SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
        SDL_DrawGPUIndexedPrimitives(pass, step.count, 1, step.first, 0, 0);
        pass.end();
    }
    return pair.first;
}

inline void render_ui_backdrop_sdl_gpu(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command,
                                       SDL_GPUTexture* target, SDL_GPUTextureFormat target_format,
                                       SDL_GPUBuffer* vertices, SDL_GPUBuffer* indices,
                                       SDL_GPUSampler* sampler,
                                       SDL_GPUGraphicsPipeline* composite_pipeline,
                                       UiBackdropSdlResources& resources,
                                       const UiRenderFrame& frame, std::size_t backdrop_index) {
    SDL_GPUTexture* const blurred =
        prepare_ui_backdrop_sdl_gpu(device, command, target, target_format, vertices, indices,
                                    sampler, resources, frame, backdrop_index);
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
