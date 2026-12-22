// SDL_GPU scene targets: depth, color, transmission and frame-graph
// textures and the geometry id readback. Dawn's twin is
// pal_dawn_scene_targets.cpp.
#include "pal_gpu_common.hpp"
#include "pal_gpu_canvas_targets.hpp"
#include "pal_gpu_shadows.hpp"
#include "pal_gpu_surface.hpp"
#include "pal_gpu_targets.hpp"
#include "pal_gpu_pipeline.hpp"
#include "pal_pass_camera.hpp"
#include <bblite/features/csm_static_cache.hpp>
#include <bblite/features/geometry_velocity.hpp>
#include <bblite/features/has_effect_task.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_post_process.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>
#include <bblite/features/offscreen_surfaces.hpp>
#include <bblite/features/live_task_add.hpp>
#include <bblite/features/render_target_disposal.hpp>
#include <bblite/features/render_task_transmission.hpp>
#include <bblite/features/depth_resolve_task.hpp>

#include "pal_sdl_gpu_scene.hpp"

namespace bbl::pal {
inline namespace sdl_scene {

#if BBLITE_HAS_PBR_RENDERER
void release_sized_texture(GpuState& state, SDL_GPUTexture*& texture, std::uint32_t& width,
                           std::uint32_t& height) {
    if (texture) {
        SDL_ReleaseGPUTexture(state.device, texture);
        texture = nullptr;
    }
    width = 0;
    height = 0;
}

void create_depth(GpuState& state, std::uint32_t width, std::uint32_t height) {
    if (state.depth && state.depth_width == width && state.depth_height == height)
        return;
    release_sized_texture(state, state.depth, state.depth_width, state.depth_height);
    SDL_GPUTextureUsageFlags usage = SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET;
#if BBLITE_RENDERER_VOLUMETRIC_FOG
    usage |= state.sample_count == SDL_GPU_SAMPLECOUNT_1
                 ? SDL_GPU_TEXTUREUSAGE_SAMPLER
                 : SDL_GPU_TEXTUREUSAGE_GRAPHICS_STORAGE_READ;
#endif
    state.depth = create_frame_texture(
        state.device, state.depth_format, state.sample_count, width, height, usage, 1, false, 1,
        SdlOptimizedClear{std::nullopt, upstream::pinned_depth_clear});
    state.depth_width = width;
    state.depth_height = height;
}

void create_msaa_color(GpuState& state, SDL_GPUTextureFormat format, std::uint32_t width,
                       std::uint32_t height, const SdlOptimizedClear& optimized_clear) {
    if (state.sample_count == SDL_GPU_SAMPLECOUNT_1)
        return;
    if (state.msaa_color && state.msaa_color_width == width && state.msaa_color_height == height) {
        return;
    }
    release_sized_texture(state, state.msaa_color, state.msaa_color_width, state.msaa_color_height);
    // GRAPHICS_STORAGE_READ is what lets the final pass process each
    // sample instead of the resolved pixel. Stock SDL rejects a
    // multisample texture carrying any read usage; libsdl-org/SDL#15838
    // relaxes that to COMPUTE_STORAGE_WRITE only and gives D3D12 a
    // TEXTURE2DMS shader-resource view.
    state.msaa_color = create_frame_texture(state.device, format, state.sample_count, width, height,
                                            SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
                                                SDL_GPU_TEXTUREUSAGE_GRAPHICS_STORAGE_READ,
                                            1, false, 1, optimized_clear);
    state.msaa_color_width = width;
    state.msaa_color_height = height;
}

void create_color(GpuState& state, SDL_GPUTextureFormat format, std::uint32_t width,
                  std::uint32_t height, bool canvas, const SdlOptimizedClear& optimized_clear) {
    if (state.color && state.color_width == width && state.color_height == height)
        return;
    release_sized_texture(state, state.color, state.color_width, state.color_height);
    state.color =
        create_frame_texture(state.device, format, SDL_GPU_SAMPLECOUNT_1, width, height,
                             SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER, 1,
                             canvas, 1, optimized_clear);
    state.color_width = width;
    state.color_height = height;
}
#endif

#if BBLITE_HAS_PBR_RENDERER && (BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG)
void create_processed_color(GpuState& state, SDL_GPUTextureFormat format, std::uint32_t width,
                            std::uint32_t height) {
    if (state.processed_color && state.processed_color_width == width &&
        state.processed_color_height == height) {
        return;
    }
    release_sized_texture(state, state.processed_color, state.processed_color_width,
                          state.processed_color_height);
    state.processed_color = create_frame_texture(
        state.device, format, SDL_GPU_SAMPLECOUNT_1, width, height,
        SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER, 1, true);
    state.processed_color_width = width;
    state.processed_color_height = height;
}
#endif

#if BBLITE_HAS_PBR_RENDERER && BBLITE_RENDERER_TRANSMISSION
void create_transmission_color(GpuState& state) {
    // The pin's refraction grab: the shared fixed-extent, shortened-chain
    // contract (shared GPU helpers), whatever the surface size
    // (frame-graph/transmission.ts).
    const std::uint32_t width = transmission_grab_size;
    const std::uint32_t height = transmission_grab_size;
    if (state.transmission_color && state.transmission_width == width &&
        state.transmission_height == height) {
        return;
    }
    release_sized_texture(state, state.transmission_color, state.transmission_width,
                          state.transmission_height);
    SDL_GPUTextureCreateInfo info{};
    info.type = SDL_GPU_TEXTURETYPE_2D;
    info.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    info.usage = SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER;
    info.width = width;
    info.height = height;
    info.layer_count_or_depth = 1;
    info.num_levels = transmission_grab_mip_count();
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    state.transmission_color = SDL_CreateGPUTexture(state.device, &info);
    if (!state.transmission_color) {
        gpu_error("SDL_CreateGPUTexture transmission color");
    }
    state.transmission_width = width;
    state.transmission_height = height;
}
#endif

#if BBLITE_HAS_PBR_RENDERER
OwnedSdlPipeline build_metal_depth_copy_pipeline(SDL_GPUDevice* device) {
    constexpr const char* source = R"msl(
#include <metal_stdlib>
using namespace metal;
vertex float4 copy_vs(uint i [[vertex_id]]) {
    return float4(float2(i == 1 ? 3.0 : -1.0, i == 2 ? 3.0 : -1.0), 0, 1);
}
fragment float copy_fs(float4 p [[position]], depth2d<float> t [[texture(0)]]) {
    return t.read(uint2(p.xy));
}
)msl";
    SDL_GPUShaderCreateInfo shader{};
    shader.code = reinterpret_cast<const Uint8*>(source);
    shader.code_size = std::strlen(source);
    shader.format = SDL_GPU_SHADERFORMAT_MSL;
    shader.entrypoint = "copy_vs";
    shader.stage = SDL_GPU_SHADERSTAGE_VERTEX;
    OwnedSdlShader vertex{SDL_CreateGPUShader(device, &shader), {device}};
    if (!vertex)
        gpu_error("SDL_CreateGPUShader depth copy vertex");
    shader.entrypoint = "copy_fs";
    shader.stage = SDL_GPU_SHADERSTAGE_FRAGMENT;
    shader.num_samplers = 1;
    OwnedSdlShader fragment{SDL_CreateGPUShader(device, &shader), {device}};
    if (!fragment)
        gpu_error("SDL_CreateGPUShader depth copy fragment");
    SDL_GPUColorTargetDescription color{};
    color.format = SDL_GPU_TEXTUREFORMAT_R32_FLOAT;
    SDL_GPUGraphicsPipelineCreateInfo pipeline{};
    pipeline.vertex_shader = vertex.get();
    pipeline.fragment_shader = fragment.get();
    pipeline.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    pipeline.target_info.num_color_targets = 1;
    pipeline.target_info.color_target_descriptions = &color;
    OwnedSdlPipeline built{create_sdl_gpu_graphics_pipeline(device, vertex, &pipeline), {device}};
    if (!built)
        gpu_error("SDL_CreateGPUGraphicsPipeline depth copy");
    return built;
}

void encode_metal_depth_copy(GpuState& state, SDL_GPUCommandBuffer* command, SDL_GPUTexture* depth,
                             SDL_GPUTexture* depth_copy) {
    if (!state.depth_copy_pipeline)
        state.depth_copy_pipeline = build_metal_depth_copy_pipeline(state.device);
    SDL_GPUColorTargetInfo color{};
    color.texture = depth_copy;
    color.load_op = SDL_GPU_LOADOP_DONT_CARE;
    color.store_op = SDL_GPU_STOREOP_STORE;
    SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
    if (!pass)
        gpu_error("SDL_BeginGPURenderPass depth copy");
    SDL_BindGPUGraphicsPipeline(pass, state.depth_copy_pipeline.get());
    const SDL_GPUTextureSamplerBinding binding{depth, state.depth_sampler};
    SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
    count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
}

void release_render_target(SDL_GPUDevice* device, GpuRenderTarget& target) {
    if (target.retained) {
        target = {};
        return;
    }
    if (target.sampled_color && target.sampled_color != target.color) {
        SDL_ReleaseGPUTexture(device, target.sampled_color);
    }
    if (target.color)
        SDL_ReleaseGPUTexture(device, target.color);
    if (target.depth)
        SDL_ReleaseGPUTexture(device, target.depth);
    if (target.depth_copy)
        SDL_ReleaseGPUTexture(device, target.depth_copy);
    target = {};
}

std::shared_ptr<GpuRenderTarget> retain_render_target(SDL_GPUDevice* device,
                                                      GpuRenderTarget& target) {
    if (!target.retained) {
        target.retained = std::shared_ptr<GpuRenderTarget>(
            new GpuRenderTarget(target), [device](GpuRenderTarget* image) {
                release_render_target(device, *image);
                delete image;
            });
    }
    return target.retained;
}

void release_frame_graph_textures(GpuState& state, const Engine* preserve) {
    for (std::size_t index = 0; index < state.render_targets.size(); ++index) {
        if (preserve && index < preserve->render_targets.size() &&
            preserve->render_targets[index].lifecycle && !preserve->render_targets[index].retired &&
            state.render_targets[index].record_generation ==
                preserve->render_targets[index].generation)
            continue;
        release_render_target(state.device, state.render_targets[index]);
    }
    for (GpuGeometryTask& task : state.geometry_tasks) {
        for (std::size_t index = 0; index < task.colors.size(); ++index) {
            if (index < task.sampled_colors.size() && task.sampled_colors[index] &&
                task.sampled_colors[index] != task.colors[index]) {
                SDL_ReleaseGPUTexture(state.device, task.sampled_colors[index]);
            }
            if (task.colors[index]) {
                SDL_ReleaseGPUTexture(state.device, task.colors[index]);
            }
        }
        if (task.depth)
            SDL_ReleaseGPUTexture(state.device, task.depth);
        if (task.params)
            SDL_ReleaseGPUBuffer(state.device, task.params);
#if BBLITE_GEOMETRY_VELOCITY
        release_geometry_velocity(state, task);
#endif
        task.colors.clear();
        task.sampled_colors.clear();
        task.depth = nullptr;
        task.params = nullptr;
    }
#if BBLITE_HAS_POST_PROCESS
    for (std::vector<GpuPostProcessTask>& passes : state.post_process_tasks) {
        for (GpuPostProcessTask& task : passes) {
            task = {};
        }
    }
    state.post_process_tasks.clear();
    // `state.post_process_programs` keys `(module_index, format, samples, alpha_mode)`,
    // so compiled pipelines survive frame-graph resizes and are cleared on device release.
    if (state.post_process_present) {
        SDL_ReleaseGPUTexture(state.device, state.post_process_present);
        state.post_process_present = nullptr;
    }
#endif
#if BBLITE_HAS_EFFECT_TASK
    // An effect pass outlives no build either: its pipeline was built
    // against the target's format and sample count, and a rebuilt graph may
    // change both.
    for (EffectPass& pass : state.effect_tasks) {
        release_effect_pass(state.device, pass);
    }
    state.effect_tasks.clear();
#endif
    state.frame_graph_width = 0;
    state.frame_graph_height = 0;
}

SDL_GPUTextureFormat depth_texture_format(const GpuState& state, const RenderTargetRecord& record) {
    if (record.shadow_map)
        return SDL_GPU_TEXTUREFORMAT_D32_FLOAT;
    switch (record.depth_format) {
    // Stencil is not used by reached scene pipelines; retain the backend's supported depth format.
    case DepthTextureFormat::depth24_plus_stencil8:
    case DepthTextureFormat::depth24_plus:
        return state.depth_format;
    case DepthTextureFormat::depth16_unorm:
        return SDL_GPU_TEXTUREFORMAT_D16_UNORM;
    case DepthTextureFormat::depth32_float:
        return SDL_GPU_TEXTUREFORMAT_D32_FLOAT;
    }
    throw std::runtime_error("Unrepresented depth texture format.");
}

void create_frame_graph_textures(GpuState& state, const Engine& engine,
                                 SDL_GPUTextureFormat surface_format, std::uint32_t width,
                                 std::uint32_t height) {
#if BBLITE_RENDER_TARGET_DISPOSAL || BBLITE_LIVE_TASK_ADD
    require_executable_frame_tasks(engine);
#endif
    if (state.render_targets_version == engine.render_targets_version &&
        state.render_targets.size() == engine.render_targets.size() &&
        state.frame_graph_width == width && state.frame_graph_height == height &&
        !surface_targets_changed(engine, state.render_targets, width, height)) {
        synchronize_render_target_lifecycles(engine);
        return;
    }
    const auto target_plans =
        plan_render_targets(engine, width, height, surface_format,
                            [](TextureFormatClass format) { return texture_format(format); });
    release_frame_graph_textures(state, &engine);
#if BBLITE_SHADOW_RECEIVERS
    // Every shadow map was just released with the other targets, so the
    // render gate's "already rendered" sentinels no longer describe a
    // texture that exists: each generator's next frame must render.
    state.shadow_refresh.invalidate_rendered_maps();
#endif
#if BBLITE_CSM_STATIC_CACHE
    for (const ShadowGeneratorRecord& generator : engine.shadow_generators) {
        if (generator.csm_cache)
            upstream::csm_static_cache_invalidate_layers(*generator.csm_cache);
    }
#endif
    state.render_targets.resize(engine.render_targets.size());
    const auto canvas_resolves = canvas_resolve_targets(engine);
    for (std::size_t index = 0; index < target_plans.size(); ++index) {
        const RenderTargetRecord record = engine.render_targets[index];
        if (record.retired)
            continue;
        const auto& planned = target_plans[index];
        auto& current = state.render_targets[index];
        std::shared_ptr<GpuRenderTarget> replacement;
        const auto release = [device = state.device
#if BBLITE_OFFSCREEN_SURFACES
                              ,
                              owner = engine.offscreen_run
#endif
        ](GpuRenderTarget* target) {
#if BBLITE_OFFSCREEN_SURFACES
            (void)owner;
#endif
            release_render_target(device, *target);
            delete target;
        };
        if (record.lifecycle) {
            if (current.allocation && current.record_generation == record.generation &&
                current.width == planned.width && current.height == planned.height &&
                current.color_format == planned.color_format) {
                record.lifecycle->synchronize();
                continue;
            }
            record.lifecycle->prepare_resize();
            replacement = std::shared_ptr<GpuRenderTarget>(new GpuRenderTarget{}, release);
        }
        GpuRenderTarget& target = replacement ? *replacement : current;
        target.record_generation = record.generation;
        target.width = planned.width;
        target.height = planned.height;
        target.color_format = planned.color_format;
        target.depth_format =
            record.has_depth ? depth_texture_format(state, record) : SDL_GPU_TEXTUREFORMAT_INVALID;
        if (record.swapchain)
            continue;
        target.allocation = ++state.render_target_allocations;
        // An eager target's `.texture` names this allocation (`render_texture_gpu_texture`).
        engine.render_targets[index].attachment_allocation = target.allocation;
        const auto samples = task_sample_count(state, record.samples);
        const auto color_format = planned.color_format;
        const auto optimized_clear_color = [&]() -> std::optional<SDL_FColor> {
            if (record.shadow_map)
                return SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            for (const FrameTaskRecord& task : engine.frame_tasks) {
                if (!frame_task_executes(task))
                    continue;
#if BBLITE_HAS_EFFECT_TASK
                if (task.kind == FrameTaskKind::effect && task.effect.clear &&
                    task.effect.target.value == index) {
                    const Color4& c = task.effect.clear_color;
                    return SDL_FColor{c.r, c.g, c.b, c.a};
                }
#endif
#if BBLITE_HAS_POST_PROCESS
                if (task.kind == FrameTaskKind::post_process) {
                    for (const PostProcessPassOptions& pass : task.post_process.passes) {
                        if (pass.clear && pass.output_target.value == index)
                            return SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
                    }
                }
#endif
                if (task.kind == FrameTaskKind::render && task.render.clear &&
                    task.render.target.value == index && task.source_scene) {
                    return resolved_render_task_clear_color(task, task.source_scene.get());
                }
                if (task.kind == FrameTaskKind::geometry && task.geometry.clear_target &&
                    task.geometry.target.value == index) {
                    const Color4& c = task.geometry.target_clear_color;
                    return SDL_FColor{c.r, c.g, c.b, c.a};
                }
            }
            return std::nullopt;
        };
        if (record.has_color) {
            const std::uint32_t color_mips =
                (record.mipmapped && samples == SDL_GPU_SAMPLECOUNT_1)
                    ? render_target_mip_level_count(target.width, target.height)
                    : 1u;
            target.color_mips = color_mips;
            auto color_usage = SDL_GPU_TEXTUREUSAGE_COLOR_TARGET;
            if (samples == SDL_GPU_SAMPLECOUNT_1) {
                color_usage |= SDL_GPU_TEXTUREUSAGE_SAMPLER;
            } else if (record.color_binding) {
                // Its samples are Load()-ed through a storage binding.
                color_usage |= SDL_GPU_TEXTUREUSAGE_GRAPHICS_STORAGE_READ;
            }
            const SdlOptimizedClear color_clear{optimized_clear_color(), std::nullopt};
            target.color = create_frame_texture(state.device, color_format, samples, target.width,
                                                target.height, color_usage, 1,
                                                canvas_resolves[index], color_mips, color_clear);
            target.sampled_color =
                samples == SDL_GPU_SAMPLECOUNT_1
                    ? target.color
                    : create_frame_texture(state.device, color_format, SDL_GPU_SAMPLECOUNT_1,
                                           target.width, target.height,
                                           SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
                                               SDL_GPU_TEXTUREUSAGE_SAMPLER,
                                           1, false, 1, color_clear);
        }
        if (record.has_depth) {
            // A shadow map states its own format: the pinned generator
            // creates `depth32float` where every other attachment takes the
            // device's own preferred sampled-depth format.
            const SdlOptimizedClear depth_clear{std::nullopt, record.shadow_map
                                                                  ? pass_depth_clear(true)
                                                                  : upstream::pinned_depth_clear};
            target.depth = create_frame_texture(
                state.device, target.depth_format, samples, target.width, target.height,
                SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET |
                    (record.sampled_depth || record.depth_binding
                         ? (samples == SDL_GPU_SAMPLECOUNT_1
                                ? SDL_GPU_TEXTUREUSAGE_SAMPLER
                                : SDL_GPU_TEXTUREUSAGE_GRAPHICS_STORAGE_READ)
                         : 0),
                // One layer per cascade for a cascaded shadow map, one for
                // every other attachment. `create_render_target` normalises
                // it, so the record's own invariant is at least one.
                record.depth_layers, false, 1, depth_clear);
            if (record.sampled_depth && !record.shadow_map && !record.has_color &&
                std::strcmp(SDL_GetGPUDeviceDriver(state.device), "metal") == 0) {
                if (record.depth_layers != 1 || samples != SDL_GPU_SAMPLECOUNT_1) {
                    throw std::runtime_error(
                        "Sampled color-less Metal depth requires one layer and one sample.");
                }
                target.depth_copy = create_frame_texture(
                    state.device, SDL_GPU_TEXTUREFORMAT_R32_FLOAT, SDL_GPU_SAMPLECOUNT_1,
                    target.width, target.height,
                    SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER);
            }
        }
        if (replacement) {
            auto previous = std::shared_ptr<GpuRenderTarget>(
                new GpuRenderTarget(std::exchange(current, std::exchange(*replacement, {}))),
                release);
            if (previous->allocation) {
                record.lifecycle->replaced([previous, device = state.device] {
                    release_render_target(device, *previous);
                });
            }
        }
    }

    if (state.geometry_tasks.size() < engine.frame_tasks.size()) {
        state.geometry_tasks.resize(engine.frame_tasks.size());
    }
#if BBLITE_HAS_POST_PROCESS
    if (state.post_process_tasks.size() < engine.frame_tasks.size()) {
        state.post_process_tasks.resize(engine.frame_tasks.size());
    }
    // Each post-process task keeps one entry per pass it records, sized here
    // rather than grown from the record path: a composite's chain is known
    // before a frame starts and its entries own vectors worth not moving.
    for (std::size_t index = 0; index < engine.frame_tasks.size(); ++index) {
        const FrameTaskRecord& task = engine.frame_tasks[index];
        // A screen-space task's history copy and composite are ordinary
        // passes in the same list, recorded by the same pass path.
        if (task.kind != FrameTaskKind::post_process && task.kind != FrameTaskKind::screen_space) {
            continue;
        }
        if (state.post_process_tasks[index].size() < task.post_process.passes.size()) {
            state.post_process_tasks[index].resize(task.post_process.passes.size());
        }
    }
#endif
    for (std::size_t index = 0; index < engine.frame_tasks.size(); ++index) {
        const FrameTaskRecord& record = engine.frame_tasks[index];
        if (record.kind != FrameTaskKind::geometry)
            continue;
        GpuGeometryTask& task = state.geometry_tasks[index];
        record_pinned_velocity(task.velocity);
        task.depth_borrowed = geometry_depth_is_borrowed(engine, index);
        const SDL_GPUSampleCount samples = task_sample_count(state, record.geometry.samples);
        task.colors.reserve(record.geometry.attachments.size());
        task.sampled_colors.reserve(record.geometry.attachments.size());
        for (const GeometryTextureDescription& description : record.geometry.attachments) {
            const SDL_GPUTextureFormat format = geometry_texture_format(description);
            const SdlOptimizedClear geom_clear{geometry_clear_color(description.type),
                                               std::nullopt};
            SDL_GPUTexture* color = create_frame_texture(
                state.device, format, samples, width, height,
                SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
                    (samples == SDL_GPU_SAMPLECOUNT_1 ? SDL_GPU_TEXTUREUSAGE_SAMPLER : 0),
                1, false, 1, geom_clear);
            task.colors.push_back(color);
            task.sampled_colors.push_back(
                samples == SDL_GPU_SAMPLECOUNT_1
                    ? color
                    : create_frame_texture(
                          state.device, format, SDL_GPU_SAMPLECOUNT_1, width, height,
                          SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER, 1,
                          false, 1, geom_clear));
        }
        task.depth = create_frame_texture(
            state.device, state.depth_format, samples, width, height,
            SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET |
                (geometry_depth_is_sampled(engine, index) ? SDL_GPU_TEXTUREUSAGE_SAMPLER : 0),
            1, false, 1, SdlOptimizedClear{std::nullopt, upstream::pinned_depth_clear});
    }
    state.frame_graph_width = width;
    state.render_targets_version = engine.render_targets_version;
    state.frame_graph_height = height;
}

void save_geometry_id_buffer_png(GpuState& state, std::uint32_t width, std::uint32_t height,
                                 const std::array<float, 16>& view_projection,
                                 std::span<const upstream::RenderItem> render_plan,
                                 const Scene& scene, const Engine& engine, const std::string& path,
                                 bool cluster_ids) {
    SDL_GPUTextureCreateInfo color_info{};
    color_info.type = SDL_GPU_TEXTURETYPE_2D;
    color_info.format = SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM;
    color_info.usage = SDL_GPU_TEXTUREUSAGE_COLOR_TARGET;
    color_info.width = width;
    color_info.height = height;
    color_info.layer_count_or_depth = 1;
    color_info.num_levels = 1;
    color_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture color_owner{SDL_CreateGPUTexture(state.device, &color_info), {state.device}};
    auto* color = color_owner.get();
    if (!color)
        gpu_error("SDL_CreateGPUTexture ID buffer");

    SDL_GPUTextureCreateInfo depth_info{};
    depth_info.type = SDL_GPU_TEXTURETYPE_2D;
    depth_info.format = state.depth_format;
    depth_info.usage = SDL_GPU_TEXTUREUSAGE_DEPTH_STENCIL_TARGET;
    depth_info.width = width;
    depth_info.height = height;
    depth_info.layer_count_or_depth = 1;
    depth_info.num_levels = 1;
    depth_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture depth_owner{SDL_CreateGPUTexture(state.device, &depth_info), {state.device}};
    auto* depth = depth_owner.get();
    if (!depth) {
        color_owner.reset();
        gpu_error("SDL_CreateGPUTexture ID depth");
    }

#if BBLITE_GPU_DEFORMATION
    const std::size_t diagnostic_mesh_count = std::min(state.meshes.size(), render_plan.size());
    const std::array<float, 16> identity_bone{
        1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f,
        0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f,
    };
    OwnedSdlBuffer identity_bone_buffer{
        upload_buffer(state.device, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ, identity_bone.data(),
                      sizeof(identity_bone)),
        {state.device},
    };
    std::vector<OwnedSdlBuffer> owned_bone_buffers;
    std::vector<SDL_GPUBuffer*> diagnostic_bone_buffers(diagnostic_mesh_count,
                                                        identity_bone_buffer.get());
    for (std::size_t mesh_index = 0; mesh_index < diagnostic_mesh_count; ++mesh_index) {
        const MeshRecord& record = handle_at(engine.meshes, render_plan[mesh_index].mesh);
        if (!record.bone_matrices.empty()) {
            OwnedSdlBuffer uploaded{
                upload_buffer(state.device, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                              record.bone_matrices.data(),
                              record.bone_matrices.size() * sizeof(record.bone_matrices[0])),
                {state.device},
            };
            diagnostic_bone_buffers[mesh_index] = uploaded.get();
            owned_bone_buffers.push_back(std::move(uploaded));
        }
    }
#endif

    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(state.device)};
    if (!command) {
        depth_owner.reset();
        color_owner.reset();
        gpu_error("SDL_AcquireGPUCommandBuffer ID buffer");
    }
    SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, view_projection.data(),
                                             sizeof(view_projection));

    SDL_GPUColorTargetInfo target{};
    target.texture = color;
    target.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
    target.load_op = SDL_GPU_LOADOP_CLEAR;
    target.store_op = SDL_GPU_STOREOP_STORE;
    SDL_GPUDepthStencilTargetInfo depth_target{};
    depth_target.texture = depth;
    depth_target.clear_depth = upstream::pinned_depth_clear;
    depth_target.load_op = SDL_GPU_LOADOP_CLEAR;
    depth_target.store_op = SDL_GPU_STOREOP_DONT_CARE;
    depth_target.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
    depth_target.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
    SdlRenderPass pass{SDL_BeginGPURenderPass(command, &target, 1, &depth_target)};
    const auto& pipelines = cluster_ids ? state.cluster_pipelines : state.id_pipelines;
    SDL_GPUGraphicsPipeline* bound_pipeline = nullptr;
    for (int sided_mode = 0; sided_mode < 2; ++sided_mode) {
        std::uint32_t cluster_id_base = 1;
        for (std::size_t mesh_index = 0;
             mesh_index < state.meshes.size() && mesh_index < render_plan.size(); ++mesh_index) {
            const GpuMesh& mesh = state.meshes[mesh_index];
            const ClusterRange cluster = advance_cluster_range(mesh.index_count, cluster_id_base);
            const std::uint32_t current_cluster_base = cluster.id_start;
            const upstream::RenderItem& item = render_plan[mesh_index];
            const MaterialRecord* material = handle_find(engine.materials, item.material);
            const DiagnosticPipeline culling = diagnostic_pipeline(item);
            if ((culling == DiagnosticPipeline::double_sided) != (sided_mode == 1))
                continue;
            if (pipelines[static_cast<std::size_t>(culling)] != bound_pipeline) {
                bound_pipeline = pipelines[static_cast<std::size_t>(culling)];
                SDL_BindGPUGraphicsPipeline(pass, bound_pipeline);
            }

            const std::array<float, 4> alpha_options = diagnostic_alpha_options(item, material);
            if (cluster_ids) {
                const DiagnosticClusterUniforms uniforms =
                    diagnostic_cluster_uniforms(current_cluster_base, alpha_options);
                SdlGpuWriteDevice{}.write_fragment_uniform(command, 0, &uniforms, sizeof(uniforms));
            } else {
                const DiagnosticIdUniforms uniforms = diagnostic_id_uniforms(
                    static_cast<std::uint32_t>(mesh_index + 1), alpha_options);
                SdlGpuWriteDevice{}.write_fragment_uniform(command, 0, &uniforms, sizeof(uniforms));
            }

            push_mesh_stage_blocks(command, scene, engine, handle_at(engine.meshes, item.mesh));
            const SDL_GPUBufferBinding index_binding{mesh.indices, 0};
            const SDL_GPUTextureSamplerBinding texture_binding{
                mesh.base_color,
                state.sampler,
            };
#if BBLITE_GPU_INSTANCE_COLORS
            SDL_GPUBuffer* colors = mesh.instance_colors;
#else
            SDL_GPUBuffer* colors = nullptr;
#endif
            bind_composed_mesh_vertex_buffers(pass, mesh.vertices, mesh.instances, colors);
#if BBLITE_GPU_DEFORMATION
#if BBLITE_GPU_MORPH_STORAGE
            const std::array<SDL_GPUBuffer*, 3> storage{
                diagnostic_bone_buffers[mesh_index],
                mesh.morph_deltas,
                mesh.morph_weights,
            };
#else
            const std::array<SDL_GPUBuffer*, 1> storage{
                diagnostic_bone_buffers[mesh_index],
            };
#endif
            SDL_BindGPUVertexStorageBuffers(pass, 0, storage.data(),
                                            static_cast<Uint32>(storage.size()));
#endif
            SDL_BindGPUIndexBuffer(pass, &index_binding, mesh.index_element_size);
            SDL_BindGPUFragmentSamplers(pass, 0, &texture_binding, 1);
            encode_sdl_gpu_indexed_draw(pass, mesh.index_count,
                                        mesh.indirect_args ? 0u : mesh.instance_count(),
                                        mesh.indirect_args);
        }
    }
    pass.end();
    save_texture_png(state.device, command, color, SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, width,
                     height, path);
    depth_owner.reset();
    color_owner.reset();
}
#endif

#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDER_TASK_TRANSMISSION ||                             \
    BBLITE_DEPTH_RESOLVE_TASK || BBLITE_RENDERER_VOLUMETRIC_FOG
SDL_GPUGraphicsPipeline* create_fullscreen_pipeline(SDL_GPUDevice* device,
                                                    const PinnedStage& vertex,
                                                    const PinnedStage& fragment,
                                                    SDL_GPUTextureFormat format, const char* label,
                                                    bool depth) {
    SDL_GPUColorTargetDescription target{};
    target.format = format;
    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.fragment_shader = fragment.shader.get();
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.multisample_state.sample_count = SDL_GPU_SAMPLECOUNT_1;
    if (depth) {
        info.depth_stencil_state.enable_depth_test = true;
        info.depth_stencil_state.enable_depth_write = true;
        info.depth_stencil_state.compare_op = SDL_GPU_COMPAREOP_ALWAYS;
        info.target_info.has_depth_stencil_target = true;
        info.target_info.depth_stencil_format = format;
    } else {
        info.target_info.color_target_descriptions = &target;
        info.target_info.num_color_targets = 1;
    }
    SDL_GPUGraphicsPipeline* pipeline =
        create_sdl_gpu_graphics_pipeline(device, vertex.shader, &info);
    if (!pipeline)
        gpu_error(label);
    return pipeline;
}
#endif

#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDER_TASK_TRANSMISSION
void encode_grab_pass(SDL_GPUCommandBuffer* command, SDL_GPUGraphicsPipeline* pipeline,
                      SDL_GPUTexture* target, const SDL_GPUTextureSamplerBinding* sampled,
                      SDL_GPUTexture* storage) {
    SDL_GPUColorTargetInfo color{};
    color.texture = target;
    color.load_op = SDL_GPU_LOADOP_DONT_CARE;
    color.store_op = SDL_GPU_STOREOP_STORE;
    SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
    SDL_BindGPUGraphicsPipeline(pass, pipeline);
    if (storage) {
        // A Texture2DMS is Load()-ed and carries no sampler: it binds as a
        // storage texture.
        SDL_BindGPUFragmentStorageTextures(pass, 0, &storage, 1);
    } else {
        SDL_BindGPUFragmentSamplers(pass, 0, sampled, 1);
    }
    count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
}
#endif

#if BBLITE_DEPTH_RESOLVE_TASK
OwnedSdlPipeline build_depth_resolve_pipeline(SDL_GPUDevice* device,
                                              SDL_GPUTextureFormat depth_format) {
    const PinnedStage vertex =
        load_pinned_stage(device, "depth-resolve.vert", SDL_GPU_SHADERSTAGE_VERTEX);
    const PinnedStage fragment =
        load_pinned_stage(device, "depth-resolve.frag", SDL_GPU_SHADERSTAGE_FRAGMENT);
    // The pin's pipeline: no colour target, the target's depth written
    // under `always`.
    return OwnedSdlPipeline{
        create_fullscreen_pipeline(device, vertex, fragment, depth_format,
                                   "SDL_CreateGPUGraphicsPipeline depth resolve", true),
        {device}};
}

void encode_depth_resolve(GpuState& state, const Engine& engine, SDL_GPUCommandBuffer* command,
                          const FrameTaskRecord& task) {
    const TargetUser user = task_target_user(task);
    const DepthResolveTaskOptions& options = task.depth_resolve;
    const RenderTargetRecord& source_record = resolve_render_target(engine, options.source, user);
    const RenderTargetRecord& target_record = resolve_render_target(engine, options.target, user);
    const GpuRenderTarget& source = handle_at(state.render_targets, options.source);
    const GpuRenderTarget& target = handle_at(state.render_targets, options.target);
    require_depth_resolve(options, source_record, target_record, {source.width, source.height},
                          {target.width, target.height},
                          target_sample_count(state, source_record) != SDL_GPU_SAMPLECOUNT_1);
    auto cached =
        std::find_if(state.depth_resolve_pipelines.begin(), state.depth_resolve_pipelines.end(),
                     [&](const auto& entry) { return entry.first == target.depth_format; });
    if (cached == state.depth_resolve_pipelines.end()) {
        state.depth_resolve_pipelines.emplace_back(
            target.depth_format, build_depth_resolve_pipeline(state.device, target.depth_format));
        cached = std::prev(state.depth_resolve_pipelines.end());
    }
    SDL_GPUDepthStencilTargetInfo depth{};
    depth.texture = target.depth;
    depth.clear_depth = upstream::depth_resolve_clear_depth;
    depth.load_op = SDL_GPU_LOADOP_DONT_CARE;
    depth.store_op = SDL_GPU_STOREOP_STORE;
    depth.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
    depth.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;
    SdlRenderPass pass{SDL_BeginGPURenderPass(command, nullptr, 0, &depth)};
    if (!pass)
        gpu_error("SDL_BeginGPURenderPass depth resolve");
    SDL_BindGPUGraphicsPipeline(pass, cached->second.get());
    // A Texture2DMS is Load()-ed and carries no sampler: it binds as a
    // storage texture.
    SDL_GPUTexture* const source_depth = source.depth;
    SDL_BindGPUFragmentStorageTextures(pass, 0, &source_depth, 1);
    count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
}
#endif

#if BBLITE_RENDER_TASK_TRANSMISSION
namespace {
/** A pinned utility module's single-sample pipeline, from its deployed stage pair. */
SDL_GPUGraphicsPipeline* task_grab_pipeline(GpuState& state, const std::string& stem,
                                            SDL_GPUTextureFormat format, const char* label) {
    return create_fullscreen_pipeline(
        state.device, load_pinned_stage(state.device, stem + ".vert", SDL_GPU_SHADERSTAGE_VERTEX),
        load_pinned_stage(state.device, stem + ".frag", SDL_GPU_SHADERSTAGE_FRAGMENT), format,
        label);
}

/** transmission-depth-grab.ts: the snapshot's nearest, clamped sampler. */
SDL_GPUSampler* depth_grab_sampler(GpuState& state) {
    if (state.task_depth_grab_sampler)
        return state.task_depth_grab_sampler;
    SDL_GPUSamplerCreateInfo info{};
    info.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    info.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    info.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    state.task_depth_grab_sampler = SDL_CreateGPUSampler(state.device, &info);
    if (!state.task_depth_grab_sampler)
        gpu_error("SDL_CreateGPUSampler render-task depth grab");
    return state.task_depth_grab_sampler;
}
} // namespace

static GpuState::TaskTransmission& prepare_task_transmission(GpuState& state, const Engine& engine,
                                                             TaskHandle task,
                                                             SDL_GPUTexture** source = nullptr) {
    const FrameTaskRecord& record = handle_at(engine.frame_tasks, task);
    if (!record.transmission)
        throw std::runtime_error("A transmission texture names a task without transmission.");
    const RenderTaskTransmission& settings = *record.transmission;
    if (record.render.target.value >= state.render_targets.size())
        pal::refuse_invalid_frame_handle("A render-task transmission names no render target.");
    const RenderTargetRecord& target_record =
        pal::resolve_render_target(engine, record.render.target, pal::task_target_user(record));
    const GpuRenderTarget& target = handle_at(state.render_targets, record.render.target);
    (void)task_pass_breaks(record, {.swapchain = target_record.swapchain});
    if (state.task_transmissions.size() <= task.value)
        state.task_transmissions.resize(task.value + 1);
    GpuState::TaskTransmission& grab = state.task_transmissions[task.value];
    // createRenderTaskTransmission: a fixed square rgba16float, with the
    // chain transmissionMipLevelCount allows.
    const std::uint32_t mips = task_transmission_mip_count(settings);
    if (!grab.color || grab.mip_count != mips) {
        if (grab.color)
            SDL_ReleaseGPUTexture(state.device, grab.color);
        SDL_GPUTextureCreateInfo info{};
        info.type = SDL_GPU_TEXTURETYPE_2D;
        info.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
        info.usage = SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER;
        info.width = settings.grab_size;
        info.height = settings.grab_size;
        info.layer_count_or_depth = 1;
        info.num_levels = mips;
        info.sample_count = SDL_GPU_SAMPLECOUNT_1;
        grab.color = SDL_CreateGPUTexture(state.device, &info);
        if (!grab.color)
            gpu_error("SDL_CreateGPUTexture render-task transmission");
        grab.mip_count = mips;
    }
    const auto depth_texture = task_grab_depth_source<SDL_GPUTexture*>(
        engine, record, state, target, &GpuRenderTarget::depth, &GpuGeometryTask::depth,
        source != nullptr);
    if (source)
        *source = depth_texture;
    const bool depth = depth_texture && target.width > 0 && target.height > 0;
    if (!depth || grab.depth_width != target.width || grab.depth_height != target.height) {
        if (grab.depth)
            SDL_ReleaseGPUTexture(state.device, grab.depth);
        grab.depth = depth ? create_frame_texture(
                                 state.device, SDL_GPU_TEXTUREFORMAT_R32_FLOAT,
                                 SDL_GPU_SAMPLECOUNT_1, target.width, target.height,
                                 SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER)
                           : nullptr;
        if (depth && !grab.depth)
            gpu_error("SDL_CreateGPUTexture render-task depth grab");
        grab.depth_width = depth ? target.width : 0;
        grab.depth_height = depth ? target.height : 0;
        // The depth snapshot's `.texture` names this allocation (`render_texture_gpu_texture`).
        record.transmission_depth_allocation = depth ? ++state.render_target_allocations : 0;
    }
    return grab;
}

void prepare_task_transmission_pipeline_jobs(GpuState& state, const Engine& engine,
                                             std::vector<std::function<void()>>& jobs,
                                             bool include_disabled) {
    bool need_color_single = false;
    bool need_color_msaa = false;
    bool need_depth_single = false;
    bool need_depth_msaa = false;
    for (const FrameTaskRecord& task : engine.frame_tasks) {
        if (task.disposed || task.slot_retired || task.kind != FrameTaskKind::render ||
            (!include_disabled && !frame_task_executes(task)) || !task.transmission)
            continue;
        if (task.render.target.value >= engine.render_targets.size() ||
            task.render.target.value >= state.render_targets.size() ||
            engine.render_targets[task.render.target.value].retired)
            continue;
        const pal::TargetUser user = pal::task_target_user(task);
        const bool multisampled =
            target_sample_count(state, pal::resolve_render_target(engine, task.render.target,
                                                                  user)) != SDL_GPU_SAMPLECOUNT_1;
        (multisampled ? need_color_msaa : need_color_single) = true;
        if (task.transmission->grab_depth.value_or(false))
            (multisampled ? need_depth_msaa : need_depth_single) = true;
    }
    if (need_color_single && !state.task_grab_pipeline) {
        jobs.emplace_back([&state] {
            state.task_grab_pipeline = task_grab_pipeline(
                state, "transmission-grab-single", SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
                "SDL_CreateGPUGraphicsPipeline render-task transmission grab");
        });
    }
    if (need_color_msaa && !state.task_grab_msaa_pipeline) {
        jobs.emplace_back([&state] {
            state.task_grab_msaa_pipeline = task_grab_pipeline(
                state, "transmission-grab", SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
                "SDL_CreateGPUGraphicsPipeline render-task transmission grab");
        });
    }
    if (need_depth_single && !state.task_depth_grab_pipeline) {
        jobs.emplace_back([&state] {
            state.task_depth_grab_pipeline = task_grab_pipeline(
                state, "transmission-depth-grab-single", SDL_GPU_TEXTUREFORMAT_R32_FLOAT,
                "SDL_CreateGPUGraphicsPipeline render-task depth grab");
        });
    }
    if (need_depth_msaa && !state.task_depth_grab_msaa_pipeline) {
        jobs.emplace_back([&state] {
            state.task_depth_grab_msaa_pipeline = task_grab_pipeline(
                state, "transmission-depth-grab", SDL_GPU_TEXTUREFORMAT_R32_FLOAT,
                "SDL_CreateGPUGraphicsPipeline render-task depth grab");
        });
    }
}

void prewarm_task_transmissions(GpuState& state, const Engine& engine) {
    for (std::uint32_t index = 0; index < engine.frame_tasks.size(); ++index) {
        const FrameTaskRecord& task = engine.frame_tasks[index];
        if (task.disposed || task.slot_retired || task.kind != FrameTaskKind::render ||
            !frame_task_executes(task) || !task.transmission)
            continue;
        if (task.render.target.value >= engine.render_targets.size() ||
            task.render.target.value >= state.render_targets.size() ||
            engine.render_targets[task.render.target.value].retired)
            continue;
        // What `prepare_task_transmission` refuses, and a depth another owner or a
        // geometry task supplies at the grab, stay the first frame's.
        if (pal::resolve_render_target(engine, task.render.target, pal::task_target_user(task))
                .swapchain)
            continue;
        if (task.transmission->grab_depth.value_or(false) &&
            (transmission_uses_geometry_depth(task) ||
             render_task_depth_target(task.render) != task.render.target))
            continue;
        static_cast<void>(
            prepare_task_transmission(state, engine, TaskHandle{index, task.generation}));
    }
}

void encode_task_transmission_grab(GpuState& state, const Engine& engine,
                                   SDL_GPUCommandBuffer* command, TaskHandle task) {
    SDL_GPUTexture* depth_texture = nullptr;
    GpuState::TaskTransmission& grab =
        prepare_task_transmission(state, engine, task, &depth_texture);
    const FrameTaskRecord& record = handle_at(engine.frame_tasks, task);
    const pal::TargetUser user = pal::task_target_user(record);
    const GpuRenderTarget& target =
        pal::resolve_gpu_target(engine, state.render_targets, record.render.target, user);
    if (!target.color)
        pal::fail_render_target_has_no_texture();
    // A multisampled target grabs through the pin's MSAA arms: the averaging
    // blit over its colour samples and sample 0 of its depth, each Load()-ed
    // through a storage binding.
    const bool multisampled =
        target_sample_count(state, pal::resolve_render_target(engine, record.render.target,
                                                              user)) != SDL_GPU_SAMPLECOUNT_1;
    SDL_GPUGraphicsPipeline*& color_pipeline =
        multisampled ? state.task_grab_msaa_pipeline : state.task_grab_pipeline;
    if (!color_pipeline)
        color_pipeline = task_grab_pipeline(
            state, multisampled ? "transmission-grab" : "transmission-grab-single",
            SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
            "SDL_CreateGPUGraphicsPipeline render-task transmission grab");
    // blitToTransmission through the bilinear sampler the pin binds.
    const SDL_GPUTextureSamplerBinding color_source{target.color, state.ground_sampler};
    encode_grab_pass(command, color_pipeline, grab.color, &color_source,
                     multisampled ? target.color : nullptr);
    if (!record.transmission)
        throw std::runtime_error(
            "A render-task transmission grab names a task without transmission.");
    const auto grab_size = record.transmission->grab_size;
    generate_texture_mipmaps(state.device, command, grab.color, grab_size, grab_size,
                             grab.mip_count);
    if (grab.depth) {
        SDL_GPUGraphicsPipeline*& depth_pipeline =
            multisampled ? state.task_depth_grab_msaa_pipeline : state.task_depth_grab_pipeline;
        if (!depth_pipeline)
            depth_pipeline = task_grab_pipeline(
                state, multisampled ? "transmission-depth-grab" : "transmission-depth-grab-single",
                SDL_GPU_TEXTUREFORMAT_R32_FLOAT,
                "SDL_CreateGPUGraphicsPipeline render-task depth grab");
        const SDL_GPUTextureSamplerBinding depth_source{depth_texture, depth_grab_sampler(state)};
        encode_grab_pass(command, depth_pipeline, grab.depth, &depth_source,
                         multisampled ? depth_texture : nullptr);
    }
}

SDL_GPUTextureSamplerBinding task_transmission_binding(GpuState& state, const Engine& engine,
                                                       const RenderTextureRef& reference) {
    const GpuState::TaskTransmission& grab =
        prepare_task_transmission(state, engine, reference.task);
    if (reference.source == RenderTextureSource::transmission_depth) {
        if (!grab.depth)
            pal::fail_render_target_has_no_texture();
        return {grab.depth, depth_grab_sampler(state)};
    }
    return {grab.color, state.transmission_sampler};
}

void release_task_transmissions(GpuState& state) {
    for (GpuState::TaskTransmission& grab : state.task_transmissions) {
        if (grab.color)
            SDL_ReleaseGPUTexture(state.device, grab.color);
        if (grab.depth)
            SDL_ReleaseGPUTexture(state.device, grab.depth);
    }
    state.task_transmissions.clear();
    for (SDL_GPUGraphicsPipeline* pipeline :
         {state.task_grab_pipeline, state.task_depth_grab_pipeline, state.task_grab_msaa_pipeline,
          state.task_depth_grab_msaa_pipeline})
        if (pipeline)
            SDL_ReleaseGPUGraphicsPipeline(state.device, pipeline);
    if (state.task_depth_grab_sampler)
        SDL_ReleaseGPUSampler(state.device, state.task_depth_grab_sampler);
    state.task_grab_pipeline = nullptr;
    state.task_depth_grab_pipeline = nullptr;
    state.task_grab_msaa_pipeline = nullptr;
    state.task_depth_grab_msaa_pipeline = nullptr;
    state.task_depth_grab_sampler = nullptr;
}
#endif

} // namespace sdl_scene
} // namespace bbl::pal
