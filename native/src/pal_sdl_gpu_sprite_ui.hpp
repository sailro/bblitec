#pragma once

// The SDL_GPU realization of the backend-neutral RmlUi recorder, shared by
// every consumer: the scene renderer, the standalone SpriteRenderer frame
// driver and the Window presenter. The recorder's geometry is premultiplied.
// A single-sample consumer blends each draw directly into its target; a
// multisampled consumer names a layer sample count, and each run then renders
// at that count in the target's format, resolving into the transparent layer
// that composites once over the target (`for_each_ui_run`).

#include <bblite/pal_ui.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <type_traits>
#include <unordered_map>
#include <vector>

#include <SDL3/SDL.h>
#include <SDL3/SDL_gpu.h>

#include "RmlUi_SDL_GPU/ShadersCompiledSPV.h"
// The backend-neutral scissor clamp all RmlUi consumers share.
#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_ui.hpp"
#include "pal_sdl_gpu_shared.hpp"
#include "pal_sdl_gpu_ui_backdrop.hpp"
#include "pal_sdl_gpu_ui_filter.hpp"
#include "pal_ui_texture_cache.hpp"

namespace bbl::pal {

/**
 * A multisampled consumer's targets in the target's format, recreated when the frame resizes
 * and each allocated once a run needs it: the multisampled one every multisampled run draws
 * into, which a direct run resolves straight into the destination, and the transparent layer a
 * layered run resolves into and composites from.
 */
struct SpriteUiSdlLayer {
    SDL_GPUTexture* texture = nullptr;
    SDL_GPUTexture* multisample = nullptr;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
    SDL_GPUSampleCount samples = SDL_GPU_SAMPLECOUNT_1;
    bool used = false;

    void release(SDL_GPUDevice* device, SdlUiTexturePool* pool = nullptr) noexcept {
        if (multisample) {
            if (pool)
                pool->recycle(device, multisample, width, height, format, samples,
                              SDL_GPU_TEXTUREUSAGE_COLOR_TARGET);
            else
                SDL_ReleaseGPUTexture(device, multisample);
        }
        if (texture) {
            if (pool)
                pool->recycle(device, texture, width, height, format, SDL_GPU_SAMPLECOUNT_1,
                              SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER);
            else
                SDL_ReleaseGPUTexture(device, texture);
        }
        *this = {};
    }
};

struct SpriteUiSdlTexture {
    SDL_GPUTexture* texture = nullptr;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
};

struct SpriteUiSdlResources {
    UiBackdropSdlResources backdrop;
    UiFilterSdlResources filters;
    // The draws' pipelines in the target's format, at the layer's sample count.
    SDL_GPUGraphicsPipeline* color_pipeline = nullptr;
    SDL_GPUGraphicsPipeline* texture_pipeline = nullptr;
    // A layered consumer's single-sample texture pipeline in the target's
    // format; a direct consumer's `texture_pipeline` already is that one.
    SDL_GPUGraphicsPipeline* composite_pipeline = nullptr;
    UiMultiplyPipelines<SDL_GPUGraphicsPipeline*> multiply_pipelines{};
    SDL_GPUSampler* sampler = nullptr;
    SDL_GPUSampler* nearest_sampler = nullptr;
    SDL_GPUBuffer* vertices = nullptr;
    SDL_GPUBuffer* indices = nullptr;
    SpriteUiSdlLayer layer;
    std::vector<SpriteUiSdlLayer> group_layers;
    UiFilterSdlResources::Texture overlay;
    bool overlay_valid = false;
    UiTargetProfile profile{"sdl_gpu"};
    std::unordered_map<std::uint64_t, UiCachedTexture<SpriteUiSdlTexture>> textures;
    std::unique_ptr<GpuBufferUploadBatch> uploads;
    std::uint32_t vertex_capacity = 0;
    std::uint32_t index_capacity = 0;
    bool geometry_uploaded = false;
};

/** The single-sample texture pipeline in the target's format. */
inline SDL_GPUGraphicsPipeline* sprite_ui_sdl_gpu_target_pipeline(const SpriteUiSdlResources& ui) {
    return ui.composite_pipeline ? ui.composite_pipeline : ui.texture_pipeline;
}

struct SpriteUiSdlCpuSample {
    double resources_ms = 0, geometry_upload_ms = 0, texture_upload_ms = 0;
    double upload_batch_ms = 0, record_ms = 0;
    std::size_t geometry_buffers_created = 0, pipelines_created = 0;
    std::size_t textures_created = 0, textures_released = 0, texture_bytes = 0;
    std::size_t vertex_bytes = 0, index_bytes = 0, draws = 0, segments = 0;
};

enum class SpriteUiSdlShader {
    color_fragment,
    texture_fragment,
    vertex,
};

inline OwnedSdlShader create_sprite_ui_sdl_gpu_shader(SDL_GPUDevice* device,
                                                      SpriteUiSdlShader shader_kind) {
    const unsigned char* spirv = nullptr;
    std::size_t spirv_size = 0;
    const unsigned char* dxil = nullptr;
    std::size_t dxil_size = 0;
    const unsigned char* msl = nullptr;
    std::size_t msl_size = 0;
    SDL_GPUShaderStage stage = SDL_GPU_SHADERSTAGE_FRAGMENT;
    Uint32 samplers = 0;
    Uint32 uniforms = 0;
    switch (shader_kind) {
    case SpriteUiSdlShader::color_fragment:
        spirv = shader_frag_color_spirv;
        spirv_size = sizeof(shader_frag_color_spirv);
        dxil = shader_frag_color_dxil;
        dxil_size = sizeof(shader_frag_color_dxil);
        msl = shader_frag_color_msl;
        msl_size = sizeof(shader_frag_color_msl);
        break;
    case SpriteUiSdlShader::texture_fragment:
        spirv = shader_frag_texture_spirv;
        spirv_size = sizeof(shader_frag_texture_spirv);
        dxil = shader_frag_texture_dxil;
        dxil_size = sizeof(shader_frag_texture_dxil);
        msl = shader_frag_texture_msl;
        msl_size = sizeof(shader_frag_texture_msl);
        samplers = 1;
        break;
    case SpriteUiSdlShader::vertex:
        spirv = shader_vert_spirv;
        spirv_size = sizeof(shader_vert_spirv);
        dxil = shader_vert_dxil;
        dxil_size = sizeof(shader_vert_dxil);
        msl = shader_vert_msl;
        msl_size = sizeof(shader_vert_msl);
        stage = SDL_GPU_SHADERSTAGE_VERTEX;
        uniforms = 2;
        break;
    }

    SDL_GPUShaderFormat format = SDL_GPU_SHADERFORMAT_INVALID;
    const void* data = nullptr;
    std::size_t size = 0;
    const char* entrypoint = nullptr;
    const SDL_GPUShaderFormat supported = SDL_GetGPUShaderFormats(device);
    if (supported & SDL_GPU_SHADERFORMAT_SPIRV) {
        format = SDL_GPU_SHADERFORMAT_SPIRV;
        data = spirv;
        size = spirv_size;
        entrypoint = "main";
    } else if (supported & SDL_GPU_SHADERFORMAT_DXIL) {
        format = SDL_GPU_SHADERFORMAT_DXIL;
        data = dxil;
        size = dxil_size;
        entrypoint = "main";
    } else if (supported & SDL_GPU_SHADERFORMAT_MSL) {
        format = SDL_GPU_SHADERFORMAT_MSL;
        data = msl;
        size = msl_size;
        entrypoint = "main0";
    } else {
        gpu_error("No supported SDL_GPU UI shader format");
    }
    SDL_GPUShaderCreateInfo info{};
    info.code = static_cast<const Uint8*>(data);
    info.code_size = size;
    info.entrypoint = entrypoint;
    info.format = format;
    info.stage = stage;
    info.num_samplers = samplers;
    info.num_uniform_buffers = uniforms;
    SDL_GPUShader* shader = SDL_CreateGPUShader(device, &info);
    if (!shader)
        gpu_error("SDL_CreateGPUShader UI");
    return {shader, {device}};
}

inline SDL_GPUGraphicsPipeline*
create_sprite_ui_sdl_gpu_pipeline(SDL_GPUDevice* device, const OwnedSdlShader& vertex,
                                  SDL_GPUShader* fragment, SDL_GPUTextureFormat format,
                                  SDL_GPUSampleCount samples,
                                  const BlendFactors& factors = ui_source_over) {
    SDL_GPUColorTargetDescription target{};
    target.format = format;
    target.blend_state = blend_state_from(factors);

    const std::array<SDL_GPUVertexAttribute, 3> attributes{
        SDL_GPUVertexAttribute{0, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2,
                               static_cast<Uint32>(offsetof(UiRenderVertex, x))},
        SDL_GPUVertexAttribute{1, 0, SDL_GPU_VERTEXELEMENTFORMAT_UBYTE4_NORM,
                               static_cast<Uint32>(offsetof(UiRenderVertex, red))},
        SDL_GPUVertexAttribute{2, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2,
                               static_cast<Uint32>(offsetof(UiRenderVertex, u))},
    };
    const SDL_GPUVertexBufferDescription vertex_buffer{0, sizeof(UiRenderVertex),
                                                       SDL_GPU_VERTEXINPUTRATE_VERTEX, 0};
    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vertex.get();
    info.fragment_shader = fragment;
    info.vertex_input_state = SDL_GPUVertexInputState{&vertex_buffer, 1, attributes.data(),
                                                      static_cast<Uint32>(attributes.size())};
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.multisample_state.sample_count = samples;
    info.target_info.color_target_descriptions = &target;
    info.target_info.num_color_targets = 1;
    SDL_GPUGraphicsPipeline* pipeline = create_sdl_gpu_graphics_pipeline(device, vertex, &info);
    if (!pipeline)
        gpu_error("SDL_CreateGPUGraphicsPipeline UI");
    return pipeline;
}

/**
 * The page UI's layer sample count on `device` for a target in `format`
 * (`FrameOptions::page_ui_sample_count`): a count the device cannot render that format at
 * refuses rather than drawing aliased edges.
 */
inline std::optional<SDL_GPUSampleCount>
sprite_ui_sdl_gpu_layer_samples(SDL_GPUDevice* device, SDL_GPUTextureFormat format,
                                std::optional<std::uint32_t> samples) {
    if (!samples)
        return std::nullopt;
    const SDL_GPUSampleCount count = gpu_sample_count_from(*samples);
    if (!SDL_GPUTextureSupportsSampleCount(device, format, count))
        throw std::runtime_error("This SDL_GPU device cannot antialias the page UI: its target "
                                 "format has no " +
                                 std::to_string(*samples) + "x sampling.");
    return count;
}

inline void create_sprite_ui_sdl_gpu_resources(SDL_GPUDevice* device, SDL_GPUTextureFormat format,
                                               SpriteUiSdlResources& ui,
                                               std::optional<SDL_GPUSampleCount> layer_samples) {
    if (ui.color_pipeline)
        return;
    const OwnedSdlShader vertex =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::vertex);
    const OwnedSdlShader color =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::color_fragment);
    const OwnedSdlShader texture =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::texture_fragment);
    const SDL_GPUSampleCount draw_samples = layer_samples.value_or(SDL_GPU_SAMPLECOUNT_1);
    ui.color_pipeline =
        create_sprite_ui_sdl_gpu_pipeline(device, vertex, color.get(), format, draw_samples);
    ui.texture_pipeline =
        create_sprite_ui_sdl_gpu_pipeline(device, vertex, texture.get(), format, draw_samples);
    if (layer_samples) {
        ui.composite_pipeline = create_sprite_ui_sdl_gpu_pipeline(device, vertex, texture.get(),
                                                                  format, SDL_GPU_SAMPLECOUNT_1);
    }

    SDL_GPUSamplerCreateInfo sampler{};
    sampler.min_filter = SDL_GPU_FILTER_LINEAR;
    sampler.mag_filter = SDL_GPU_FILTER_LINEAR;
    sampler.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_NEAREST;
    sampler.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    sampler.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    sampler.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    ui.sampler = SDL_CreateGPUSampler(device, &sampler);
    if (!ui.sampler)
        gpu_error("SDL_CreateGPUSampler UI");
    sampler.min_filter = SDL_GPU_FILTER_NEAREST;
    sampler.mag_filter = SDL_GPU_FILTER_NEAREST;
    ui.nearest_sampler = SDL_CreateGPUSampler(device, &sampler);
    if (!ui.nearest_sampler)
        gpu_error("SDL_CreateGPUSampler UI nearest");
}

inline void ensure_sprite_ui_sdl_gpu_backdrop_pipeline(SDL_GPUDevice* device,
                                                       SpriteUiSdlResources& ui) {
    if (ui.backdrop.pipeline)
        return;
    const OwnedSdlShader vertex =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::vertex);
    const OwnedSdlShader texture =
        create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::texture_fragment);
    ui.backdrop.pipeline = create_sprite_ui_sdl_gpu_pipeline(
        device, vertex, texture.get(), SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
        SDL_GPU_SAMPLECOUNT_1, BlendFactors{});
}

/**
 * Fits the layer to the frame and allocates what a run of `composition` draws through: a
 * multisampled run the multisampled texture, a layered run also the transparent layer.
 */
inline void ensure_sprite_ui_sdl_gpu_layer(SDL_GPUDevice* device, SpriteUiSdlResources& ui,
                                           SpriteUiSdlLayer& layer, SDL_GPUTextureFormat format,
                                           SDL_GPUSampleCount samples, UiRunComposition composition,
                                           std::uint32_t width, std::uint32_t height) {
    if (layer.width != width || layer.height != height || layer.format != format ||
        layer.samples != samples) {
        layer.release(device, &ui.filters.pool);
        layer.width = width;
        layer.height = height;
        layer.format = format;
        layer.samples = samples;
    }
    layer.used = true;
    const auto make_texture = [&](SDL_GPUSampleCount texture_samples, const char* target) {
        const SDL_GPUTextureUsageFlags usage =
            SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
            (texture_samples == SDL_GPU_SAMPLECOUNT_1 ? SDL_GPU_TEXTUREUSAGE_SAMPLER : 0);
        bool reused = false;
        SDL_GPUTexture* result =
            ui.filters.pool.acquire(device, width, height, format, texture_samples, usage, &reused);
        if (!reused)
            ui.profile.allocated(target, width, height, gpu_sample_count_value(texture_samples),
                                 SDL_GPUTextureFormatTexelBlockSize(format));
        return result;
    };
    if (samples != SDL_GPU_SAMPLECOUNT_1 && !layer.multisample)
        layer.multisample = make_texture(samples, "multisample");
    if (composition == UiRunComposition::layered && !layer.texture)
        layer.texture = make_texture(SDL_GPU_SAMPLECOUNT_1, "layer");
}

inline void ensure_sprite_ui_sdl_gpu_buffer(SDL_GPUDevice* device, SDL_GPUBuffer*& buffer,
                                            std::uint32_t& capacity, std::uint32_t required,
                                            SDL_GPUBufferUsageFlags usage) {
    if (buffer && capacity >= required)
        return;
    if (buffer)
        SDL_ReleaseGPUBuffer(device, buffer);
    capacity = std::max<std::uint32_t>(4096, capacity);
    while (capacity < required)
        capacity *= 2;
    const SDL_GPUBufferCreateInfo info{usage, capacity, {}};
    buffer = SDL_CreateGPUBuffer(device, &info);
    if (!buffer)
        gpu_error("SDL_CreateGPUBuffer UI");
}

/**
 * Records one UI frame over `target`.
 *
 * `layer_samples` selects the composition: absent, each draw blends directly
 * into the target; present, each run renders at that sample count and
 * composes as `for_each_ui_run` names. An owner passes the same value and
 * target format every frame, because the pipelines keep them.
 * `destination_clear` names the colour a destination holds before the UI: its
 * first run then resolves straight into it. Engine canvas draws (external
 * textures) are the draws the textures cache does not own.
 */
template <typename ExternalTexture = std::nullptr_t>
inline void render_sprite_ui_sdl_gpu_frame(
    SDL_GPUDevice* device, SDL_GPUCommandBuffer* command, SDL_GPUTexture* target,
    SDL_GPUTextureFormat target_format, SpriteUiSdlResources& ui, const UiRenderFrame& frame,
    ExternalTexture external_texture = nullptr, SpriteUiSdlCpuSample* cpu_sample = nullptr,
    std::optional<SDL_GPUSampleCount> layer_samples = std::nullopt,
    std::optional<SDL_FColor> destination_clear = std::nullopt, bool geometry_dirty = true) {
    const double started = cpu_sample ? monotonic_milliseconds() : 0;
    const auto released = prune_ui_texture_cache(
        ui.textures, [device, &pool = ui.filters.pool](SpriteUiSdlTexture& entry) {
            if (entry.width > 0 && entry.height > 0) {
                pool.recycle(device, entry.texture, entry.width, entry.height,
                             SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, SDL_GPU_SAMPLECOUNT_1,
                             SDL_GPU_TEXTUREUSAGE_SAMPLER);
            } else {
                SDL_ReleaseGPUTexture(device, entry.texture);
            }
        });
    if (cpu_sample)
        cpu_sample->textures_released += released;
    if ((frame.draws.empty() && frame.operations.empty()) || frame.width == 0 ||
        frame.height == 0) {
        ui.overlay_valid = false;
        ui.overlay.release(device, &ui.filters.pool);
        ui.filters.begin_frame();
        for (auto& group : ui.group_layers)
            group.release(device, &ui.filters.pool);
        ui.group_layers.clear();
        ui.filters.finish_frame(device, 0);
        if (cpu_sample)
            cpu_sample->resources_ms = monotonic_milliseconds() - started;
        return;
    }
    if (cpu_sample) {
        cpu_sample->pipelines_created += ui.color_pipeline ? 0 : (layer_samples ? 3 : 2);
        cpu_sample->pipelines_created += !frame.backdrops.empty() && !ui.backdrop.pipeline ? 1 : 0;
    }
    create_sprite_ui_sdl_gpu_resources(device, target_format, ui, layer_samples);
    if (!frame.backdrops.empty())
        ensure_sprite_ui_sdl_gpu_backdrop_pipeline(device, ui);

    // The recorder appended the full-frame composite quad after the RmlUi
    // draws (`frame.composite_first_index` names it), so the aggregate
    // geometry and newly visible images can share one transfer and copy pass.
    const std::uint32_t vertex_bytes =
        static_cast<std::uint32_t>(frame.vertices.size() * sizeof(UiRenderVertex));
    const std::uint32_t index_bytes =
        static_cast<std::uint32_t>(frame.indices.size() * sizeof(std::uint32_t));
    const bool recreate_vertices = !ui.vertices || ui.vertex_capacity < vertex_bytes;
    const bool recreate_indices = !ui.indices || ui.index_capacity < index_bytes;
    if (cpu_sample) {
        cpu_sample->vertex_bytes = vertex_bytes;
        cpu_sample->index_bytes = index_bytes;
        cpu_sample->geometry_buffers_created += recreate_vertices;
        cpu_sample->geometry_buffers_created += recreate_indices;
    }
    ensure_sprite_ui_sdl_gpu_buffer(device, ui.vertices, ui.vertex_capacity, vertex_bytes,
                                    SDL_GPU_BUFFERUSAGE_VERTEX);
    ensure_sprite_ui_sdl_gpu_buffer(device, ui.indices, ui.index_capacity, index_bytes,
                                    SDL_GPU_BUFFERUSAGE_INDEX);

    const double resources_finished = cpu_sample ? monotonic_milliseconds() : 0;
    if (!ui.uploads)
        ui.uploads = std::make_unique<GpuBufferUploadBatch>(device);
    GpuBufferUploadBatch& uploads = *ui.uploads;
    const bool upload_geometry =
        geometry_dirty || !ui.geometry_uploaded || recreate_vertices || recreate_indices;
    if (upload_geometry) {
        uploads.update(ui.vertices, frame.vertices.data(), vertex_bytes);
        uploads.update(ui.indices, frame.indices.data(), index_bytes);
        ui.geometry_uploaded = true;
    }
    const double geometry_uploaded = cpu_sample ? monotonic_milliseconds() : 0;
    bool textures_created_this_frame = false;
    for (const UiRenderTexture& source_texture : frame.textures) {
        if (ui.textures.contains(source_texture.id) || !source_texture.rgba) {
            continue;
        }
        textures_created_this_frame = true;
        bool reused = false;
        SDL_GPUTexture* texture = ui.filters.pool.acquire(
            device, source_texture.width, source_texture.height,
            SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, SDL_GPU_SAMPLECOUNT_1,
            SDL_GPU_TEXTUREUSAGE_SAMPLER, &reused);
        if (!texture)
            gpu_error("SDL_CreateGPUTexture UI source");
        OwnedSdlTexture texture_owner{texture, {device}};
        uploads.upload_texture_region(texture, 0, 0, source_texture.width, source_texture.height,
                                      *source_texture.rgba);
        ui.textures.emplace(
            source_texture.id,
            UiCachedTexture<SpriteUiSdlTexture>{
                SpriteUiSdlTexture{texture, source_texture.width, source_texture.height},
                source_texture.rgba});
        static_cast<void>(texture_owner.release());
        if (cpu_sample) {
            if (!reused)
                ++cpu_sample->textures_created;
            cpu_sample->texture_bytes += source_texture.rgba->size();
        }
    }
    const double textures_uploaded = cpu_sample ? monotonic_milliseconds() : 0;
    uploads.record(command);
    const double upload_finished = cpu_sample ? monotonic_milliseconds() : 0;

    SDL_GPUGraphicsPipeline* const target_pipeline = sprite_ui_sdl_gpu_target_pipeline(ui);
    const SDL_GPUBufferBinding vertex_binding{ui.vertices, 0};
    const SDL_GPUBufferBinding index_binding{ui.indices, 0};
    const std::array<float, 2> translation{0, 0};

    // Under MSAA, retain the premultiplied post-canvas UI overlay when external canvas
    // draws precede all UI draws on layer 0 and nothing reads layer 0 beneath.
    std::optional<std::size_t> overlay_prefix;
    if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
        if (layer_samples.has_value())
            overlay_prefix = ui_overlay_prefix_end(frame, ui.textures);
    }

    const auto record_frame_segments = [&](SDL_GPUTexture* segment_root,
                                           std::optional<SDL_FColor> segment_clear,
                                           std::size_t segment_start, bool has_external) {
        ui.filters.begin_frame();
        for (auto& group : ui.group_layers)
            group.used = false;
        if (ui.group_layers.size() < frame.layer_count)
            ui.group_layers.resize(frame.layer_count);
        UiRunPolicy policy;
        for_each_ui_segment(
            frame,
            [&](std::size_t draw_begin, std::size_t draw_end, std::uint32_t layer) {
                if (draw_begin < segment_start)
                    draw_begin = segment_start;
                if (draw_begin >= draw_end)
                    return;
                if (cpu_sample)
                    ++cpu_sample->segments;
                auto* draw_target =
                    ui.filters.target(device, command, segment_root, target_format, frame, layer);
                const auto layer_target = ui_layer_target(frame, layer);
                const auto& rect = layer_target.rect;
                const auto width = static_cast<std::uint32_t>(rect.width);
                const auto height = static_cast<std::uint32_t>(rect.height);
                const auto projection = ui_ortho_projection(width, height);
                auto& run_layer = width != frame.width || height != frame.height
                                      ? ui.group_layers[layer - 1]
                                      : ui.layer;
                policy.segment(
                    frame, draw_begin, draw_end, layer_samples.has_value(),
                    draw_target == segment_root, segment_clear.has_value(), has_external,
                    ui.textures,
                    [&](std::size_t run, std::size_t run_end, UiRunComposition composition) {
                        const bool layered = composition == UiRunComposition::layered;
                        SDL_GPUGraphicsPipeline* const texture_pipeline =
                            composition == UiRunComposition::blend ? target_pipeline
                                                                   : ui.texture_pipeline;
                        SDL_GPUColorTargetInfo color_target{};
                        if (composition != UiRunComposition::blend)
                            ensure_sprite_ui_sdl_gpu_layer(device, ui, run_layer, target_format,
                                                           *layer_samples, composition, width,
                                                           height);
                        const auto targets =
                            ui_run_targets(composition, draw_target, run_layer.texture,
                                           run_layer.multisample, segment_clear);
                        color_target.texture = targets.draw;
                        color_target.resolve_texture = targets.resolve;
                        color_target.load_op =
                            targets.clear ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
                        color_target.store_op =
                            targets.resolve ? SDL_GPU_STOREOP_RESOLVE : SDL_GPU_STOREOP_STORE;
                        color_target.clear_color = targets.clear.value_or(SDL_FColor{});
                        SdlRenderPass pass{
                            SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
                        if (!pass)
                            gpu_error("SDL_BeginGPURenderPass UI");
                        SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
                        SDL_BindGPUIndexBuffer(pass, &index_binding,
                                               SDL_GPU_INDEXELEMENTSIZE_32BIT);
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(),
                                                                 sizeof(projection));
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                                 sizeof(translation));
                        UiReachedRect reached;
                        SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
                        SDL_GPUTexture* bound_texture = nullptr;
                        SDL_GPUSampler* bound_sampler = nullptr;
                        bool has_bound_scissor = false;
                        SDL_Rect bound_scissor{};
                        std::uint64_t cached_texture_id = 0;
                        SDL_GPUTexture* cached_texture = nullptr;
                        for (std::size_t draw_index = run; draw_index < run_end; ++draw_index) {
                            const UiRenderDraw& draw = frame.draws[draw_index];
                            const std::optional<UiScissorRect> scissor =
                                clamped_ui_scissor(draw, width, height);
                            if (!scissor)
                                continue;
                            const SDL_Rect clip{scissor->left, scissor->top, scissor->width,
                                                scissor->height};
                            if (layered)
                                reached.add(frame, draw, *scissor);
                            SDL_GPUTexture* texture = nullptr;
                            if (draw.texture_id) {
                                if (draw.texture_id == cached_texture_id) {
                                    texture = cached_texture;
                                } else {
                                    const auto owned = ui.textures.find(draw.texture_id);
                                    texture = owned == ui.textures.end()
                                                  ? nullptr
                                                  : owned->second.resource.texture;
                                    if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
                                        if (!texture)
                                            texture = external_texture(draw.texture_id);
                                    }
                                    cached_texture_id = draw.texture_id;
                                    cached_texture = texture;
                                }
                                if (!texture)
                                    continue;
                            }
                            if (!has_bound_scissor || clip.x != bound_scissor.x ||
                                clip.y != bound_scissor.y || clip.w != bound_scissor.w ||
                                clip.h != bound_scissor.h) {
                                SDL_SetGPUScissor(pass, &clip);
                                bound_scissor = clip;
                                has_bound_scissor = true;
                            }
                            SDL_GPUGraphicsPipeline* const next_pipeline =
                                texture ? texture_pipeline : ui.color_pipeline;
                            if (bound_pipeline != next_pipeline) {
                                SDL_BindGPUGraphicsPipeline(pass, next_pipeline);
                                bound_pipeline = next_pipeline;
                            }
                            if (texture) {
                                SDL_GPUSampler* const sampler =
                                    draw.nearest_sampling ? ui.nearest_sampler : ui.sampler;
                                if (bound_texture != texture || bound_sampler != sampler) {
                                    const SDL_GPUTextureSamplerBinding texture_binding{texture,
                                                                                       sampler};
                                    SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
                                    bound_texture = texture;
                                    bound_sampler = sampler;
                                }
                            }
                            count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass, draw.index_count, 1,
                                           draw.first_index, 0, 0);
                            if (cpu_sample)
                                ++cpu_sample->draws;
                        }
                        pass.end();
                        const std::optional<UiScissorRect> composited = reached.rect();
                        if (!layered || !composited)
                            return;

                        SDL_GPUColorTargetInfo composite_target{};
                        composite_target.texture = draw_target;
                        composite_target.load_op = SDL_GPU_LOADOP_LOAD;
                        composite_target.store_op = SDL_GPU_STOREOP_STORE;
                        SdlRenderPass composite_pass{
                            SDL_BeginGPURenderPass(command, &composite_target, 1, nullptr)};
                        if (!composite_pass)
                            gpu_error("SDL_BeginGPURenderPass UI composite");
                        SDL_BindGPUGraphicsPipeline(composite_pass, target_pipeline);
                        SDL_BindGPUVertexBuffers(composite_pass, 0, &vertex_binding, 1);
                        SDL_BindGPUIndexBuffer(composite_pass, &index_binding,
                                               SDL_GPU_INDEXELEMENTSIZE_32BIT);
                        // The composite covers only what the run's draws reached.
                        const SDL_Rect composite_clip{composited->left, composited->top,
                                                      composited->width, composited->height};
                        SDL_SetGPUScissor(composite_pass, &composite_clip);
                        const SDL_GPUTextureSamplerBinding layer_binding{run_layer.texture,
                                                                         ui.sampler};
                        SDL_BindGPUFragmentSamplers(composite_pass, 0, &layer_binding, 1);
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(),
                                                                 sizeof(projection));
                        SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                                 sizeof(translation));
                        count_gpu_draw(SDL_DrawGPUIndexedPrimitives, composite_pass, 6, 1,
                                       layer_target.composite_first_index, 0, 0);
                        composite_pass.end();
                    });
            },
            [&](const UiRenderOperation& operation) {
                policy.operation(frame, operation);
                if (operation.kind == UiRenderOperation::Kind::ResetLayer) {
                    ui.filters.reset_layer(operation.index);
                } else if (operation.kind == UiRenderOperation::Kind::Backdrop) {
                    render_ui_backdrop_sdl_gpu(device, command, segment_root, target_format,
                                               ui.vertices, ui.indices, ui.sampler, target_pipeline,
                                               ui.backdrop, frame, operation.index);
                } else {
                    const auto& composite = frame.composites[operation.index];
                    if (composite.blend == UiBlendMode::Multiply &&
                        !ui.multiply_pipelines.back()) {
                        const auto vertex =
                            create_sprite_ui_sdl_gpu_shader(device, SpriteUiSdlShader::vertex);
                        const auto texture = create_sprite_ui_sdl_gpu_shader(
                            device, SpriteUiSdlShader::texture_fragment);
                        for (std::size_t i = 0; i < ui.multiply_pipelines.size(); ++i) {
                            ui.multiply_pipelines[i] = create_sprite_ui_sdl_gpu_pipeline(
                                device, vertex, texture.get(), target_format, SDL_GPU_SAMPLECOUNT_1,
                                ui_multiply_blends[i]);
                            if (cpu_sample)
                                ++cpu_sample->pipelines_created;
                        }
                    }
                    render_ui_composite_sdl_gpu(
                        device, command, segment_root, target_format, ui.vertices, ui.indices,
                        ui.sampler,
                        ui_composite_passes(composite, target_pipeline, ui.multiply_pipelines),
                        ui.filters, frame, operation.index);
                }
            });
        for (auto& group : ui.group_layers)
            if (!group.used)
                group.release(device, &ui.filters.pool);
        ui.group_layers.resize(frame.layer_count);
        ui.filters.finish_frame(device, frame.composites.size());
        ui.profile.composed(policy.counts);
    };

    if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
        if (overlay_prefix) {
            const bool resized = !ui.overlay.value || ui.overlay.width != frame.width ||
                                 ui.overlay.height != frame.height ||
                                 ui.overlay.format != target_format;
            SDL_GPUTexture* overlay_target =
                ui.overlay.ensure(device, frame.width, frame.height, target_format,
                                  &ui.filters.pool);
            if (resized || upload_geometry || textures_created_this_frame || !ui.overlay_valid) {
                ui.overlay_valid = false;
                SDL_GPUColorTargetInfo clear_target{};
                clear_target.texture = overlay_target;
                clear_target.load_op = SDL_GPU_LOADOP_CLEAR;
                clear_target.store_op = SDL_GPU_STOREOP_STORE;
                clear_target.clear_color = {0, 0, 0, 0};
                SdlRenderPass clear_pass{SDL_BeginGPURenderPass(command, &clear_target, 1, nullptr)};
                if (!clear_pass)
                    gpu_error("SDL_BeginGPURenderPass UI overlay clear");
                clear_pass.end();
                record_frame_segments(overlay_target, SDL_FColor{0, 0, 0, 0}, *overlay_prefix,
                                      false);
                ui.overlay_valid = true;
            } else {
                ui.filters.pool.advance_frame(device);
            }
            const auto projection = ui_ortho_projection(frame.width, frame.height);
            SDL_GPUColorTargetInfo color_target{};
            color_target.texture = target;
            color_target.load_op = SDL_GPU_LOADOP_LOAD;
            color_target.store_op = SDL_GPU_STOREOP_STORE;
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass UI overlay composite");
            SDL_BindGPUGraphicsPipeline(pass, target_pipeline);
            SDL_BindGPUVertexBuffers(pass, 0, &vertex_binding, 1);
            SDL_BindGPUIndexBuffer(pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_32BIT);
            SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, projection.data(),
                                                     sizeof(projection));
            SdlGpuWriteDevice{}.write_vertex_uniform(command, 1, translation.data(),
                                                     sizeof(translation));
            for (std::size_t draw_index = 0; draw_index < *overlay_prefix; ++draw_index) {
                const UiRenderDraw& draw = frame.draws[draw_index];
                const std::optional<UiScissorRect> scissor =
                    clamped_ui_scissor(draw, frame.width, frame.height);
                if (!scissor)
                    continue;
                SDL_GPUTexture* texture = external_texture(draw.texture_id);
                if (!texture)
                    continue;
                const SDL_Rect clip{scissor->left, scissor->top, scissor->width, scissor->height};
                SDL_SetGPUScissor(pass, &clip);
                SDL_GPUSampler* const sampler =
                    draw.nearest_sampling ? ui.nearest_sampler : ui.sampler;
                const SDL_GPUTextureSamplerBinding texture_binding{texture, sampler};
                SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
                count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass, draw.index_count, 1,
                               draw.first_index, 0, 0);
                if (cpu_sample)
                    ++cpu_sample->draws;
            }
            const SDL_Rect full_clip{0, 0, static_cast<int>(frame.width),
                                     static_cast<int>(frame.height)};
            SDL_SetGPUScissor(pass, &full_clip);
            const SDL_GPUTextureSamplerBinding overlay_binding{overlay_target, ui.sampler};
            SDL_BindGPUFragmentSamplers(pass, 0, &overlay_binding, 1);
            count_gpu_draw(SDL_DrawGPUIndexedPrimitives, pass, 6, 1, frame.composite_first_index, 0,
                           0);
            if (cpu_sample)
                ++cpu_sample->draws;
            pass.end();
        } else {
            ui.overlay_valid = false;
            ui.overlay.release(device, &ui.filters.pool);
            record_frame_segments(target, destination_clear, 0, true);
        }
    } else {
        ui.overlay_valid = false;
        ui.overlay.release(device, &ui.filters.pool);
        record_frame_segments(target, destination_clear, 0, false);
    }
    if (cpu_sample) {
        cpu_sample->resources_ms = resources_finished - started;
        cpu_sample->geometry_upload_ms = geometry_uploaded - resources_finished;
        cpu_sample->texture_upload_ms = textures_uploaded - geometry_uploaded;
        cpu_sample->upload_batch_ms = upload_finished - textures_uploaded;
        cpu_sample->record_ms = monotonic_milliseconds() - upload_finished;
    }
}

inline void release_sprite_ui_sdl_gpu_resources(SDL_GPUDevice* device, SpriteUiSdlResources& ui) {
    ui.backdrop.release(device);
    ui.filters.release(device);
    for (const auto& [id, texture] : ui.textures) {
        static_cast<void>(id);
        SDL_ReleaseGPUTexture(device, texture.resource.texture);
    }
    ui.layer.release(device);
    for (auto& group : ui.group_layers)
        group.release(device);
    ui.overlay.release(device);
    if (ui.vertices)
        SDL_ReleaseGPUBuffer(device, ui.vertices);
    if (ui.indices)
        SDL_ReleaseGPUBuffer(device, ui.indices);
    if (ui.sampler)
        SDL_ReleaseGPUSampler(device, ui.sampler);
    if (ui.nearest_sampler)
        SDL_ReleaseGPUSampler(device, ui.nearest_sampler);
    if (ui.color_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.color_pipeline);
    if (ui.texture_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.texture_pipeline);
    for (auto pipeline : ui.multiply_pipelines)
        if (pipeline)
            SDL_ReleaseGPUGraphicsPipeline(device, pipeline);
    if (ui.composite_pipeline)
        SDL_ReleaseGPUGraphicsPipeline(device, ui.composite_pipeline);
    ui = {};
}

} // namespace bbl::pal
