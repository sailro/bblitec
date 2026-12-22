// SDL_GPU driver for a standalone FrameGraphContext. The context owns only
// ordered render-target tasks, so this translation unit deliberately has no
// scene renderer, camera, mesh, material, or image-loader dependency.
#include <bblite/upstream/pinned_surface.hpp>
#include <bblite/features/has_effect_task.hpp>
#include <bblite/features/has_frame_graph_renderer.hpp>
#include <bblite/features/has_post_process.hpp>

#include <bblite/pal.hpp>
#include "pal_gpu_samples.hpp"
#include "pal_gpu_backend.hpp"
#include <bblite/runtime.hpp>
#if BBLITE_HAS_POST_PROCESS
#include <bblite/upstream/frame_graph_post_process.hpp>
#include <bblite/upstream/post_process_shaders.hpp>
#endif

#include <algorithm>
#include <array>
#include <cstdint>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

#include "pal_platform_events.hpp"
#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_frame_graph.hpp"
#include "pal_gpu_targets.hpp"
#include "pal_sdl_gpu_post_process.hpp"
#include "pal_render_capture.hpp"
#include "pal_frame_session.hpp"
#include "pal_sdl_gpu_presentation.hpp"
#if BBLITE_HAS_EFFECT_TASK
#include "pal_sdl_gpu_effect.hpp"
#endif
#include "pal_sdl_gpu_shared.hpp"
#include <bblite/pal_gpu_task_timing.hpp>
#include "pal_sdl_gpu_timestamp.hpp"

namespace bbl::pal {

#if BBLITE_HAS_FRAME_GRAPH_RENDERER && BBLITE_HAS_SDL_GPU

namespace {

struct TargetResources {
    SDL_GPUTexture* color = nullptr;
    SDL_GPUTexture* sampled = nullptr;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
};

void release_target_resources(SDL_GPUDevice* device, TargetResources& target) noexcept {
    if (target.sampled && target.sampled != target.color)
        SDL_ReleaseGPUTexture(device, target.sampled);
    if (target.color)
        SDL_ReleaseGPUTexture(device, target.color);
}
using Target = OwnedGpuRecord<TargetResources, SDL_GPUDevice, &release_target_resources>;

#if BBLITE_HAS_POST_PROCESS
using PostProcessProgram = GpuPostProcessProgram;

struct PostProcessPass {
    std::size_t program = npos;
    std::vector<int> texture_sources;
    std::vector<float> uniforms;
};
#endif

struct State {
    SdlGpuDevice gpu;
    SDL_GPUSampleCount samples = SDL_GPU_SAMPLECOUNT_1;
    std::vector<Target> targets;
    std::uint64_t render_targets_version = 0;
#if BBLITE_HAS_EFFECT_TASK
    std::vector<EffectPass> effects;
#endif
#if BBLITE_HAS_POST_PROCESS
    std::vector<std::vector<PostProcessPass>> post_processes;
    std::vector<PostProcessProgram> programs;
    SDL_GPUSampler* linear_sampler = nullptr;
    SDL_GPUSampler* nearest_sampler = nullptr;
    SDL_GPUTexture* present_copy = nullptr;
#endif
    std::uint32_t width = 0;
    std::uint32_t height = 0;
};

SDL_GPUSampleCount target_samples(const State& state, std::uint32_t requested) {
    return requested == 4 ? state.samples : SDL_GPU_SAMPLECOUNT_1;
}

/** The sample count a target's passes draw at (`render_target_requested_samples`). */
SDL_GPUSampleCount target_samples(const State& state, const RenderTargetRecord& record) {
    return target_samples(state, render_target_requested_samples(record));
}

SDL_GPUTexture* create_texture(State& state, SDL_GPUTextureFormat format,
                               SDL_GPUSampleCount samples, std::uint32_t width,
                               std::uint32_t height, SDL_GPUTextureUsageFlags usage) {
    SDL_GPUTextureCreateInfo info{};
    info.type = SDL_GPU_TEXTURETYPE_2D;
    info.format = format;
    info.usage = usage;
    info.width = width;
    info.height = height;
    info.layer_count_or_depth = 1;
    info.num_levels = 1;
    info.sample_count = samples;
    SDL_GPUTexture* result = SDL_CreateGPUTexture(state.gpu.device, &info);
    if (!result)
        gpu_error("SDL_CreateGPUTexture frame graph");
    return result;
}

void release_graph(State& state) {
#if BBLITE_HAS_EFFECT_TASK
    for (EffectPass& pass : state.effects) {
        release_effect_pass(state.gpu.device, pass);
    }
    state.effects.clear();
#endif
    state.targets.clear();
#if BBLITE_HAS_POST_PROCESS
    state.programs.clear();
    state.post_processes.clear();
    if (state.present_copy) {
        SDL_ReleaseGPUTexture(state.gpu.device, state.present_copy);
        state.present_copy = nullptr;
    }
#endif
    state.width = 0;
    state.height = 0;
}

void release(State& state) {
    release_graph(state);
#if BBLITE_HAS_POST_PROCESS
    if (state.linear_sampler) {
        SDL_ReleaseGPUSampler(state.gpu.device, state.linear_sampler);
    }
    if (state.nearest_sampler) {
        SDL_ReleaseGPUSampler(state.gpu.device, state.nearest_sampler);
    }
#endif
    state.gpu.release();
}

void build_graph(State& state, const Engine& engine, std::uint32_t width, std::uint32_t height) {
    rebuild_standalone_frame_graph(
        state, engine, width, height, state.gpu.swapchain_format,
        [](TextureFormatClass format) { return texture_format(format); },
        [&] { release_graph(state); }, [&](Target& target) { target = Target{state.gpu.device}; },
        [&](const RenderTargetRecord& record, Target& target) {
            const SDL_GPUSampleCount samples = target_samples(state, record.samples);
            target.color = create_texture(
                state, target.format, samples, target.width, target.height,
                SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
                    (samples == SDL_GPU_SAMPLECOUNT_1 ? SDL_GPU_TEXTUREUSAGE_SAMPLER : 0));
            target.sampled = samples == SDL_GPU_SAMPLECOUNT_1
                                 ? target.color
                                 : create_texture(state, target.format, SDL_GPU_SAMPLECOUNT_1,
                                                  target.width, target.height,
                                                  SDL_GPU_TEXTUREUSAGE_COLOR_TARGET |
                                                      SDL_GPU_TEXTUREUSAGE_SAMPLER);
        },
        [&] {
#if BBLITE_HAS_EFFECT_TASK
            state.effects.resize(engine.frame_tasks.size());
#endif
#if BBLITE_HAS_POST_PROCESS
            state.post_processes.resize(engine.frame_tasks.size());
            for (std::size_t index = 0; index < engine.frame_tasks.size(); ++index) {
                const FrameTaskRecord& task = engine.frame_tasks[index];
                if (task.kind == FrameTaskKind::post_process) {
                    state.post_processes[index].resize(task.post_process.passes.size());
                }
            }
#endif
        });
}

SDL_GPUTexture* target_texture(State& state, const Engine& engine, RenderTargetHandle handle,
                               SDL_GPUTexture* swapchain, bool sampled, TargetUser user) {
    const RenderTargetRecord& record = resolve_render_target(engine, handle, user);
    if (record.swapchain)
        return swapchain;
    const Target& target = state.targets.at(handle.value);
    return sampled ? target.sampled : target.color;
}

#if BBLITE_HAS_POST_PROCESS
SDL_GPUTexture* source_texture(State& state, const Engine& engine, const RenderTextureRef& source,
                               SDL_GPUTexture* swapchain, TargetUser user) {
    const RenderTargetHandle target_handle =
        require_standalone_post_process_source(engine, source, user);
    return target_texture(state, engine, target_handle, swapchain, true, user);
}

// The find-or-create walk is the shared `find_or_create_program`; only
// the key equality is this driver's.
std::size_t post_process_program(State& state, std::uint32_t module, SDL_GPUTextureFormat format,
                                 SDL_GPUSampleCount samples, std::uint32_t alpha_mode) {
    return find_or_create_program(
        state.programs,
        [&](const PostProcessProgram& found) {
            return found.module_index == module && found.format == format &&
                   found.samples == samples && found.alpha_mode == alpha_mode;
        },
        [&] {
            return build_sdl_gpu_post_process_program(state.gpu.device, module, format, samples,
                                                      alpha_mode);
        });
}

void record_post_process(State& state, Engine& engine, TaskHandle task_handle,
                         std::size_t pass_index, SDL_GPUCommandBuffer* command,
                         SDL_GPUTexture* swapchain, std::uint32_t width, std::uint32_t height,
                         SDL_GPUTexture*& capture_texture) {
    const StandalonePostProcessPassContext ctx = resolve_standalone_post_process_pass(
        engine, task_handle, pass_index, state.targets, width, height);
    PostProcessPassOptions& pass = ctx.pass;
    const upstream::PostProcessShaderInfo& info = ctx.info;
    const RenderTargetRecord& output_record = ctx.output_record;
    PostProcessPass& gpu = state.post_processes.at(task_handle.value).at(pass_index);
    const Target& output = state.targets.at(pass.output_target.value);
    const bool presents = output_record.swapchain;
    if (presents && !state.present_copy) {
        state.present_copy =
            create_texture(state, state.gpu.swapchain_format, SDL_GPU_SAMPLECOUNT_1, width, height,
                           SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER);
    }
    if (gpu.program == npos) {
        upstream::require_post_process_source(engine, pass);
        gpu.program = post_process_program(state, info.module_index, output.format,
                                           target_samples(state, output_record), pass.alpha_mode);
        gpu.uniforms.assign(((info.uniform_byte_length + 15u) & ~15u) / 4u, 0.0f);
        const PostProcessProgram& program = state.programs[gpu.program];
        std::size_t extra = 0;
        for (const std::string& name : program.fragment_slots.textures) {
            if (name == "sourceTextureSampler") {
                gpu.texture_sources.push_back(-1);
            } else if (extra < pass.extra_textures.size()) {
                gpu.texture_sources.push_back(static_cast<int>(extra++));
            } else {
                throw std::runtime_error(
                    "Post-process stage declares a texture the pass does not carry: " + name);
            }
        }
    }
    const PostProcessProgram& program = state.programs[gpu.program];
    if (!gpu.uniforms.empty()) {
        std::fill(gpu.uniforms.begin(), gpu.uniforms.end(), 0.0f);
        upstream::write_post_process_uniforms(engine, pass, ctx.extent.output_width,
                                              ctx.extent.output_height, ctx.extent.source_width,
                                              ctx.extent.source_height, gpu.uniforms.data());
        const Uint32 bytes = static_cast<Uint32>(gpu.uniforms.size() * sizeof(float));
        if (!program.vertex_slots.uniforms.empty()) {
            SdlGpuWriteDevice{}.write_vertex_uniform(command, 0, gpu.uniforms.data(), bytes);
        }
        if (!program.fragment_slots.uniforms.empty()) {
            SdlGpuWriteDevice{}.write_fragment_uniform(command, 0, gpu.uniforms.data(), bytes);
        }
    }
    SDL_GPUColorTargetInfo target{};
    target.texture =
        presents ? state.present_copy
                 : target_texture(state, engine, pass.output_target, swapchain, false, ctx.user);
    target.load_op = pass.clear ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
    target.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
    target.store_op = SDL_GPU_STOREOP_STORE;
    SdlRenderPass render_pass{SDL_BeginGPURenderPass(command, &target, 1, nullptr)};
    SDL_BindGPUGraphicsPipeline(render_pass, program.pipeline.get());
    if (pass.has_viewport) {
        const PixelViewport rect = upstream::resolve_post_process_viewport(
            pass.viewport, ctx.extent.output_width, ctx.extent.output_height);
        const SDL_GPUViewport viewport{static_cast<float>(rect.x),
                                       static_cast<float>(rect.y),
                                       static_cast<float>(rect.width),
                                       static_cast<float>(rect.height),
                                       0.0f,
                                       1.0f};
        SDL_SetGPUViewport(render_pass, &viewport);
        const SDL_Rect scissor{rect.x, rect.y, rect.width, rect.height};
        SDL_SetGPUScissor(render_pass, &scissor);
    }
    if (gpu.texture_sources.size() > 8) {
        throw std::runtime_error("A post-process pass exceeds 8 textures.");
    }
    std::array<SDL_GPUTextureSamplerBinding, 8> bindings{};
    SDL_GPUSampler* sampler = pass.sampling == PostProcessSampling::nearest ? state.nearest_sampler
                                                                            : state.linear_sampler;
    for (std::size_t slot = 0; slot < gpu.texture_sources.size(); ++slot) {
        const int source = gpu.texture_sources[slot];
        bindings[slot] = SDL_GPUTextureSamplerBinding{
            source_texture(state, engine,
                           source < 0 ? pass.source
                                      : pass.extra_textures.at(static_cast<std::size_t>(source)),
                           swapchain, ctx.user),
            sampler};
    }
    if (!gpu.texture_sources.empty()) {
        SDL_BindGPUFragmentSamplers(render_pass, 0, bindings.data(),
                                    static_cast<Uint32>(gpu.texture_sources.size()));
    }
    SDL_DrawGPUPrimitives(render_pass, 3, 1, 0, 0);
    render_pass.end();
    if (presents) {
        SDL_GPUBlitInfo blit{};
        blit.source = SDL_GPUBlitRegion{state.present_copy, 0, 0, 0, 0, width, height};
        blit.destination = SDL_GPUBlitRegion{swapchain, 0, 0, 0, 0, width, height};
        blit.load_op = SDL_GPU_LOADOP_DONT_CARE;
        blit.filter = SDL_GPU_FILTER_NEAREST;
        SDL_BlitGPUTexture(command, &blit);
        capture_texture = state.present_copy;
    }
}
#endif

} // namespace

namespace {
class SdlFrameGraphRun : public RendererRun<SdlFrameGraphRun> {
    State state;
    SdlFramePresentation presentation;
    FrameGraphContext* context = nullptr;
    std::uint32_t width = 0, height = 0;
    SdlGpuCommand command{nullptr};
    SDL_GPUTexture* swapchain = nullptr;
    SDL_GPUTexture* capture_texture = nullptr;

public:
    static constexpr FrameAcquirePhase acquire_phase = FrameAcquirePhase::before_uploads;
    static constexpr const char* backend_label = "SDL_GPU";
    explicit SdlFrameGraphRun(Engine& target) : RendererRun(target) {}
    ~SdlFrameGraphRun() {
        command.reset();
        release(state);
    }
    void setup() {
        reject_unsupported_frame_options(frame_options, "SDL_GPU frame graph", true, false);
        context = require_standalone_frame_graph_context(engine);
        state.samples =
            gpu_sample_count_from(surface_sample_count(frame_options, engine.options.msaa_samples));
        const DeviceOptions device_options = frame_device_options(frame_options);
        presentation.open(offscreen, engine, frame_options.screenshot_path, device_options,
                          state.gpu);
#if BBLITE_HAS_POST_PROCESS
        SDL_GPUSamplerCreateInfo sampler{};
        sampler.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        sampler.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        sampler.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        sampler.min_filter = SDL_GPU_FILTER_LINEAR;
        sampler.mag_filter = SDL_GPU_FILTER_LINEAR;
        state.linear_sampler = SDL_CreateGPUSampler(state.gpu.device, &sampler);
        sampler.min_filter = SDL_GPU_FILTER_NEAREST;
        sampler.mag_filter = SDL_GPU_FILTER_NEAREST;
        state.nearest_sampler = SDL_CreateGPUSampler(state.gpu.device, &sampler);
        if (!state.linear_sampler || !state.nearest_sampler) {
            gpu_error("SDL_CreateGPUSampler frame graph");
        }
#endif
    }
    SDL_Window* sdl_window() const { return state.gpu.window; }
    std::string driver() const { return SDL_GetGPUDeviceDriver(state.gpu.device); }
    FramePreparation update() {
        static_cast<void>(
            advance_frame(engine, *context, frame_clock, frame_options.frame_delta_ms));
        begin_measurement();
        begin_gpu_task_timing_frame(engine);
        return FramePreparation::ready;
    }
    bool acquire() {
        command = SdlGpuCommand{SDL_AcquireGPUCommandBuffer(state.gpu.device)};
        if (!command)
            gpu_error("SDL_AcquireGPUCommandBuffer frame graph");
        swapchain = nullptr;
        width = 0;
        height = 0;
        if (!presentation.acquire(command, offscreen, state.gpu.window, engine, &swapchain, &width,
                                  &height)) {
            gpu_error("SDL_WaitAndAcquireGPUSwapchainTexture frame graph");
        }
        if (!swapchain || width == 0 || height == 0) {
            if (!command.submit())
                gpu_error("SDL_SubmitGPUCommandBuffer frame graph");
            return false;
        }
        return true;
    }
    void synchronize() { build_graph(state, engine, width, height); }
    void encode() {
        capture_texture = nullptr;
        if (const auto frame_timer = gpu_frame_timer_begin(engine))
            encode_sdl_gpu_timestamp(command, *frame_timer);
        encode_standalone_frame_graph_tasks(
            engine, *context, state.targets, width, height,
            [&]([[maybe_unused]] TaskHandle handle, [[maybe_unused]] FrameTaskRecord& task,
                [[maybe_unused]] TargetUser user, [[maybe_unused]] const RenderTargetRecord& record,
                [[maybe_unused]] const Target& output, [[maybe_unused]] std::uint32_t target_width,
                [[maybe_unused]] std::uint32_t target_height,
                [[maybe_unused]] GpuTaskTimingSequence& timing_sequence) {
#if BBLITE_HAS_EFFECT_TASK
                EffectPass& pass = state.effects.at(handle.value);
                if (!pass.pipeline_handle()) {
                    pass = create_effect_pass(
                        state.gpu.device, engine, task.effect.effect, output.format,
                        gpu_sample_count_value(target_samples(state, record)));
                }
                upload_effect_pixels(state.gpu.device, engine, pass, task.effect.effect);
                SDL_GPUColorTargetInfo target{};
                target.texture =
                    target_texture(state, engine, task.effect.target, swapchain, false, user);
                target.clear_color =
                    SDL_FColor{task.effect.clear_color.r, task.effect.clear_color.g,
                               task.effect.clear_color.b, task.effect.clear_color.a};
                target.load_op = task.effect.clear ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_LOAD;
                const SDL_GPUSampleCount samples = target_samples(state, record);
                target.store_op = samples == SDL_GPU_SAMPLECOUNT_1 ? SDL_GPU_STOREOP_STORE
                                                                   : SDL_GPU_STOREOP_RESOLVE;
                if (samples != SDL_GPU_SAMPLECOUNT_1) {
                    target.resolve_texture = output.sampled;
                }
                const auto effect_timing = sdl_timed_pass(command, timing_sequence.pass());
                SdlRenderPass render_pass{SDL_BeginGPURenderPass(command, &target, 1, nullptr)};
                record_effect_task_pass(
                    command, render_pass, engine, pass, task, target_width, target_height,
                    [&](const RenderTextureRef& source) -> SDL_GPUTexture* {
                        const RenderTargetHandle target_handle =
                            require_standalone_effect_source(engine, source, user);
                        return target_texture(state, engine, target_handle, swapchain, true, user);
                    });
                render_pass.end();
                if (record.swapchain)
                    capture_texture = swapchain;
#endif
            },
            [&]([[maybe_unused]] TaskHandle handle, [[maybe_unused]] std::size_t index,
                [[maybe_unused]] GpuTaskTimingSequence& timing_sequence) {
#if BBLITE_HAS_POST_PROCESS
                const auto post_process_timing = sdl_timed_pass(command, timing_sequence.pass());
                record_post_process(state, engine, handle, index, command, swapchain, width, height,
                                    capture_texture);
#endif
            });
    }
    void present() {
        if (const auto frame_timer = gpu_frame_timer_end(engine))
            encode_sdl_gpu_timestamp(command, *frame_timer);
        const bool capture_frame = screenshot_due();
        captures.maybe_write_standalone_render_capture("sdl_gpu", engine, width, height, frame);
        bool timestamps_resolved = false;
        if (capture_frame) {
            if (!capture_texture) {
                throw std::runtime_error(
                    "Frame graph did not produce a capturable surface target.");
            }
            save_texture_png(state.gpu.device, command, capture_texture, state.gpu.swapchain_format,
                             width, height, frame_options.screenshot_path);
            captures.screenshot_saved = true;
        } else if (!presentation.resolve_timestamps_and_submit(engine, state.gpu.device, command,
                                                               offscreen, timestamps_resolved)) {
            gpu_error("SDL_SubmitGPUCommandBuffer frame graph");
        }
        if (!timestamps_resolved) {
            finish_gpu_task_timing_frame(engine);
            resolve_gpu_frame_timer(engine);
        }
    }
    void finish_run() {
        if (!SDL_WaitForGPUIdle(state.gpu.device))
            gpu_error("SDL_WaitForGPUIdle frame graph");
        RendererRun::finish_run();
    }
};
} // namespace

SceneRun run_frame_graph_gpu_engine(Engine& engine) { return SdlFrameGraphRun::run(engine); }

#endif

} // namespace bbl::pal
