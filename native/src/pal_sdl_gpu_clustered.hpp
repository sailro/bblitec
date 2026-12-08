#pragma once
#include "pal_clustered_shared.hpp"

// The clustered light field's SDL_GPU resources.
//
// The container is a generated record and its binning is generated code; what
// this file owns is the three data textures and the params storage transport.
// Integer payloads use SDL's storage-read lane. The float texture retains
// a sampler binding; its textureLoad never consults the nearest/clamp sampler.
//
// Every extent here comes off the container: `size_clustered_light_state` sized
// the payloads through the pin's own `textureElementCount`, and each upload
// covers the region the pin's own `writeDataTexture` stated. Neither backend
// derives one, so the two cannot disagree.

#include "pal_gpu_backend.hpp"
#include <bblite/features/renderer_volumetric_fog.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/clustered_light.hpp>

#include <SDL3/SDL_gpu.h>

#include <array>
#include <cstdint>

#include "pal_sdl_gpu_shared.hpp"

namespace bbl::pal {

/** The data textures, their sampler, params storage, and what was uploaded. */
struct ClusteredLightGpuResources {
    SDL_GPUTexture* lights = nullptr;
    SDL_GPUTexture* cells = nullptr;
    SDL_GPUTexture* indices = nullptr;
    SDL_GPUSampler* sampler = nullptr;
    SDL_GPUBuffer* params = nullptr;
    ClusteredUploads uploaded;
    bool created = false;
};
inline void release_clustered_lights_resources(SDL_GPUDevice*,
                                               ClusteredLightGpuResources&) noexcept;
using ClusteredLightGpu =
    OwnedGpuRecord<ClusteredLightGpuResources, std::remove_pointer_t<SDL_GPUDevice*>,
                   release_clustered_lights_resources>;

/**
 * Create the three textures, once, at the extents the container was sized to.
 *
 * The formats are the pin's own: the light payload is four floats per texel,
 * the slice range four unsigned ints, and the tile mask one.
 */
inline void create_clustered_textures(SDL_GPUDevice* device,
                                      const ClusteredLightContainer& container,
                                      ClusteredLightGpu& gpu) {
    if (gpu.created)
        return;
    gpu = ClusteredLightGpu{device};
    const auto make = [&](std::uint32_t rows, SDL_GPUTextureFormat format,
                          SDL_GPUTextureUsageFlags usage, const char* label) {
        SDL_GPUTextureCreateInfo info{};
        info.type = SDL_GPU_TEXTURETYPE_2D;
        info.format = format;
        info.usage = usage;
        info.width = container.data_texture_width;
        info.height = rows;
        info.layer_count_or_depth = 1;
        info.num_levels = 1;
        SDL_GPUTexture* texture = SDL_CreateGPUTexture(device, &info);
        if (!texture)
            gpu_error(label);
        return texture;
    };
#if BBLITE_RENDERER_VOLUMETRIC_FOG
    constexpr SDL_GPUTextureUsageFlags clustered_compute_read =
        SDL_GPU_TEXTUREUSAGE_COMPUTE_STORAGE_READ;
#else
    constexpr SDL_GPUTextureUsageFlags clustered_compute_read = 0;
#endif
    gpu.lights =
        make(container.light_rows, SDL_GPU_TEXTUREFORMAT_R32G32B32A32_FLOAT,
             SDL_GPU_TEXTUREUSAGE_SAMPLER | clustered_compute_read, "clustered light data texture");
    gpu.cells = make(container.slice_rows, SDL_GPU_TEXTUREFORMAT_R32G32B32A32_UINT,
                     SDL_GPU_TEXTUREUSAGE_GRAPHICS_STORAGE_READ | clustered_compute_read,
                     "clustered slice texture");
    gpu.indices = make(container.mask_rows, SDL_GPU_TEXTUREFORMAT_R32_UINT,
                       SDL_GPU_TEXTUREUSAGE_GRAPHICS_STORAGE_READ | clustered_compute_read,
                       "clustered tile mask texture");
    SDL_GPUSamplerCreateInfo sampler{};
    sampler.min_filter = SDL_GPU_FILTER_NEAREST;
    sampler.mag_filter = SDL_GPU_FILTER_NEAREST;
    sampler.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_NEAREST;
    sampler.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    sampler.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    sampler.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    gpu.sampler = SDL_CreateGPUSampler(device, &sampler);
    if (!gpu.sampler)
        gpu_error("clustered sampler");
    gpu.created = true;
}

/**
 * Run the pin's refresh for this frame's camera and target, and upload what
 * it wrote.
 *
 * The refresh returns before touching anything while its own dirty key
 * holds, so a still frame uploads nothing. The params block also has a storage
 * transport for composed stages that exceed SDL's four uniform slots.
 */
inline void upload_clustered_lights(SDL_GPUDevice* device, Engine& engine,
                                    ClusteredLightContainer& container, CameraHandle camera,
                                    double target_width, double target_height,
                                    ClusteredLightGpu& gpu) {
    create_clustered_textures(device, container, gpu);
    sync_clustered_payloads(
        engine, container, gpu.uploaded, camera, target_width, target_height,
        [&](const void* bytes, std::size_t size) {
            if (!gpu.params)
                gpu.params = upload_buffer(device,
                                           SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ |
                                               SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ,
                                           bytes, size);
            else
                update_buffer(device, gpu.params, bytes, size);
        },
        [&](ClusteredTexture slot, const void* bytes, std::size_t size,
            const ClusteredTextureWrite& write) {
            const auto texture = slot == ClusteredTexture::lights  ? gpu.lights
                                 : slot == ClusteredTexture::cells ? gpu.cells
                                                                   : gpu.indices;
            // SDL reads the region's rows tightly packed, which is the
            // pitch the pin's own `bytesPerRow` states.
            upload_2d_texture_into(device, texture, bytes, size, write.width, write.height,
                                   "clustered payload upload");
        });
}

/** Release what this state created. */
inline void release_clustered_lights_resources([[maybe_unused]] SDL_GPUDevice* device,
                                               ClusteredLightGpuResources& gpu) noexcept {
    if (gpu.lights)
        SDL_ReleaseGPUTexture(device, gpu.lights);
    if (gpu.cells)
        SDL_ReleaseGPUTexture(device, gpu.cells);
    if (gpu.indices)
        SDL_ReleaseGPUTexture(device, gpu.indices);
    if (gpu.sampler)
        SDL_ReleaseGPUSampler(device, gpu.sampler);
    if (gpu.params)
        SDL_ReleaseGPUBuffer(device, gpu.params);
    gpu = ClusteredLightGpuResources{};
}

inline void release_clustered_lights(SDL_GPUDevice*, ClusteredLightGpu& gpu) { gpu.reset(); }

} // namespace bbl::pal
