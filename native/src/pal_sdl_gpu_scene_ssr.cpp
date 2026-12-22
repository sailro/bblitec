// SDL_GPU depth pyramid, prefiltered cube texture, screen-space reflection,
// SSR PBR composite, and tent mipmap passes. Dawn's twin is
// pal_dawn_scene_ssr.cpp; backend-neutral UBO packing lives in pal_gpu_ssr.hpp.
#include <bblite/features/has_depth_pyramid.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_prefilter_cube.hpp>
#include <bblite/features/has_ssr.hpp>

#if BBLITE_HAS_PBR_RENDERER &&                                                                     \
    (BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR)

#include "pal_gpu_ssr.hpp"
#include "pal_sdl_gpu_compute_pipeline.hpp"
#include "pal_sdl_gpu_pinned_program.hpp"
#include "pal_sdl_gpu_scene.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {
inline namespace sdl_scene {

namespace {

struct SdlSsrProgram {
    PinnedStageSlots fragment_slots{};
    OwnedSdlPipeline pipeline{};
};

struct SdlCubeEntry {
    OwnedSdlTexture texture{};
    std::uint32_t size = 0;
    std::uint32_t mip_count = 1;
};

struct SdlDepthPyramidEntry {
    OwnedSdlTexture texture{};
    std::vector<OwnedSdlTexture> scratch_mips{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t level_width = 0;
    std::uint32_t level_height = 0;
    std::uint32_t mip_count = 0;
    DepthPyramidReduce reduce = DepthPyramidReduce::max;
    SDL_GPUTexture* source_depth = nullptr;
};

struct SdlSsrResolveBuffers {
    OwnedSdlTexture raw{};
    OwnedSdlTexture lobe{};
    OwnedSdlTexture spread{};
    std::vector<OwnedSdlTexture> raw_scratch{};
    std::vector<OwnedSdlTexture> spread_scratch{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t mip_count = 0;
};

struct SdlSsrTaskEntry {
    std::optional<SdlSsrResolveBuffers> resolve{};
    OwnedSdlTexture reduced{};
    std::uint32_t reduced_width = 0;
    std::uint32_t reduced_height = 0;
    bool disabled_cleared = false;
};

SdlSsrProgram build_ssr_program(SDL_GPUDevice* device, const std::string& vertex_stem,
                                const std::string& fragment_stem,
                                std::span<const SDL_GPUTextureFormat> formats, const char* label) {
    SdlSsrProgram program;
    const PinnedStageSlots vertex_slots = read_pinned_stage_slots(vertex_stem);
    program.fragment_slots = read_pinned_stage_slots(fragment_stem);
    auto vertex = load_shader(device, vertex_stem, SDL_GPU_SHADERSTAGE_VERTEX, vertex_slots);
    auto fragment =
        load_shader(device, fragment_stem, SDL_GPU_SHADERSTAGE_FRAGMENT, program.fragment_slots);
    program.pipeline = create_sdl_fullscreen_pipeline(device, vertex, fragment, formats, label);
    return program;
}

OwnedSdlSampler make_sampler(SDL_GPUDevice* device, SDL_GPUFilter filter,
                             SDL_GPUSamplerMipmapMode mipmap_mode, const char* label,
                             float max_lod = 32.0f) {
    SDL_GPUSamplerCreateInfo info{};
    info.min_filter = filter;
    info.mag_filter = filter;
    info.mipmap_mode = mipmap_mode;
    info.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    info.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    info.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
    info.max_lod = max_lod;
    OwnedSdlSampler sampler{SDL_CreateGPUSampler(device, &info), {device}};
    if (!sampler)
        gpu_error(label);
    return sampler;
}

OwnedSdlTexture make_2d_texture(SDL_GPUDevice* device, SDL_GPUTextureFormat format,
                                SDL_GPUTextureUsageFlags usage, std::uint32_t width,
                                std::uint32_t height, std::uint32_t levels, const char* label) {
    SDL_GPUTextureCreateInfo info{};
    info.type = SDL_GPU_TEXTURETYPE_2D;
    info.format = format;
    info.usage = usage;
    info.width = (std::max)(1u, width);
    info.height = (std::max)(1u, height);
    info.layer_count_or_depth = 1;
    info.num_levels = (std::max)(1u, levels);
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture tex{SDL_CreateGPUTexture(device, &info), {device}};
    if (!tex)
        gpu_error(label);
    return tex;
}

#if defined(__ANDROID__)
// PowerVR Vulkan's DCEMakeControlStreamResident crashes inside vkEndCommandBuffer
// when a render pass targets a 1x1 attachment; rendering with a 1x1 viewport into
// a 2x2 texture and copying texel (0,0) into the 1x1 mip avoids the driver crash
// while producing bit-identical output (remove if PowerVR fixes 1x1 render passes).
constexpr bool avoid_1x1_mip(std::uint32_t width, std::uint32_t height, std::uint32_t mip) {
    return (width >> mip) <= 1u && (height >> mip) <= 1u;
}
#else
constexpr bool avoid_1x1_mip(std::uint32_t, std::uint32_t, std::uint32_t) { return false; }
#endif

} // namespace

struct GpuSsrState {
    SDL_GPUDevice* device = nullptr;
    OwnedSdlSampler nearest_sampler{};
    OwnedSdlSampler bilinear_sampler{};
    OwnedSdlSampler bilinear_mip0_sampler{};
    OwnedSdlSampler trilinear_sampler{};

#if BBLITE_HAS_DEPTH_PYRAMID
    std::optional<SdlSsrProgram> dp_copy{};
    std::optional<SdlSsrProgram> dp_reduce_min{};
    std::optional<SdlSsrProgram> dp_reduce_max{};
    std::optional<SdlSsrProgram> dp_reduce_nf_depth{};
    std::optional<SdlSsrProgram> dp_reduce_nf{};
    std::vector<SdlDepthPyramidEntry> pyramids{};
#endif

#if BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
    std::shared_ptr<SdlComputePipeline> prefilter_pipeline{};
    std::vector<std::optional<SdlCubeEntry>> cubes{};
    OwnedSdlTexture empty_cube{};
#endif

#if BBLITE_HAS_SSR
    struct SdlGenMipEntry {
        std::vector<OwnedSdlTexture> scratch{};
        std::uint32_t width = 0;
        std::uint32_t height = 0;
        SDL_GPUTextureFormat format = SDL_GPU_TEXTUREFORMAT_INVALID;
    };
    std::optional<SdlSsrProgram> ssr_trace{};
    std::optional<SdlSsrProgram> ssr_resolve{};
    std::optional<SdlSsrProgram> ssr_filter{};
    std::optional<SdlSsrProgram> ssr_upsample{};
    std::optional<SdlSsrProgram> ssr_composite{};
    std::unordered_map<int, SdlSsrProgram> tent_single_by_format{};
    std::optional<SdlSsrProgram> tent_pair{};
    std::vector<SdlSsrTaskEntry> tasks{};
    std::vector<SdlGenMipEntry> gen_mip_entries{};
#endif
    std::unordered_map<int, std::array<OwnedSdlTexture, 2>> scratch_2x2{};

    SDL_GPUTexture* ensure_2x2_scratch(SDL_GPUTextureFormat format, std::size_t slot) {
        auto& pair = scratch_2x2[static_cast<int>(format)];
        if (!pair[slot]) {
            pair[slot] = make_2d_texture(
                device, format, SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER,
                2u, 2u, 1u, "SDL_CreateGPUTexture 2x2 mip scratch");
        }
        return pair[slot].get();
    }

    explicit GpuSsrState(SDL_GPUDevice* dev) : device(dev) {
        nearest_sampler =
            make_sampler(dev, SDL_GPU_FILTER_NEAREST, SDL_GPU_SAMPLERMIPMAPMODE_NEAREST,
                         "SDL_CreateGPUSampler SSR nearest");
        bilinear_sampler =
            make_sampler(dev, SDL_GPU_FILTER_LINEAR, SDL_GPU_SAMPLERMIPMAPMODE_NEAREST,
                         "SDL_CreateGPUSampler SSR bilinear");
        bilinear_mip0_sampler =
            make_sampler(dev, SDL_GPU_FILTER_LINEAR, SDL_GPU_SAMPLERMIPMAPMODE_NEAREST,
                         "SDL_CreateGPUSampler SSR bilinear mip0", 0.0f);
        trilinear_sampler =
            make_sampler(dev, SDL_GPU_FILTER_LINEAR, SDL_GPU_SAMPLERMIPMAPMODE_LINEAR,
                         "SDL_CreateGPUSampler SSR trilinear");
    }
};

namespace {

GpuSsrState& ensure_ssr_state(GpuState& state) {
    if (!state.ssr)
        state.ssr = std::make_shared<GpuSsrState>(state.device);
    return *state.ssr;
}

#if BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
SDL_GPUTexture* ensure_empty_cube(GpuSsrState& ssr) {
    if (ssr.empty_cube)
        return ssr.empty_cube.get();
    SDL_GPUTextureCreateInfo info{};
    info.type = SDL_GPU_TEXTURETYPE_CUBE;
    info.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    info.width = 1;
    info.height = 1;
    info.layer_count_or_depth = 6;
    info.num_levels = 1;
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    ssr.empty_cube = OwnedSdlTexture{SDL_CreateGPUTexture(ssr.device, &info), {ssr.device}};
    if (!ssr.empty_cube)
        gpu_error("SDL_CreateGPUTexture SSR empty cube");
    return ssr.empty_cube.get();
}

const SdlCubeEntry& ensure_cube_texture(GpuSsrState& ssr, const Engine& engine,
                                        CubeTextureHandle handle) {
    const CubeTextureRecord& record = handle_at(engine.cube_textures, handle);
    if (ssr.cubes.size() <= handle.value)
        ssr.cubes.resize(handle.value + 1u);
    if (ssr.cubes[handle.value])
        return *ssr.cubes[handle.value];

    if (!record.prefiltered) {
        std::uint32_t size = 1u;
        const std::array<TextureData, 6> faces = load_cube_texture_faces(record.face_paths, size);
        SdlCubeEntry entry;
        entry.texture = OwnedSdlTexture{upload_cube_texture(ssr.device, &faces), {ssr.device}};
        entry.size = size;
        entry.mip_count = ssr_mip_level_count(size, size);
        ssr.cubes[handle.value] = std::move(entry);
        return *ssr.cubes[handle.value];
    }

#if BBLITE_HAS_PREFILTER_CUBE
    const SdlCubeEntry& source = ensure_cube_texture(ssr, engine, record.source_cube);
    const std::uint32_t size = source.size;
    const std::uint32_t mips = ssr_mip_level_count(size, size);
    if (!ssr.prefilter_pipeline) {
        ssr.prefilter_pipeline =
            load_sdl_gpu_compute_pipeline(ssr.device, "prefilter-cube-face.comp", "prefilterMain");
    }
    SDL_GPUTextureCreateInfo cube_info{};
    cube_info.type = SDL_GPU_TEXTURETYPE_CUBE;
    cube_info.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    cube_info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    cube_info.width = size;
    cube_info.height = size;
    cube_info.layer_count_or_depth = 6;
    cube_info.num_levels = mips;
    cube_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture dest{SDL_CreateGPUTexture(ssr.device, &cube_info), {ssr.device}};
    if (!dest)
        gpu_error("SDL_CreateGPUTexture prefiltered cube");

    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(ssr.device)};
    if (!command)
        gpu_error("SDL_AcquireGPUCommandBuffer prefilter cube");

    // SDL_GPU storage texture bindings address a single 2D slice (no whole-array
    // UAV), so dispatch one 2D face per pass using the single-face projection of
    // PREFILTER_WGSL and copy each face into its cube mip slice.
    std::vector<OwnedSdlTexture> scratch_levels;
    scratch_levels.reserve(mips);
    for (std::uint32_t mip = 0; mip < mips; ++mip) {
        const std::uint32_t mip_size = (std::max)(1u, size >> mip);
        OwnedSdlTexture scratch = make_2d_texture(
            ssr.device, SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT,
            SDL_GPU_TEXTUREUSAGE_COMPUTE_STORAGE_WRITE | SDL_GPU_TEXTUREUSAGE_SAMPLER, mip_size,
            mip_size, 1u, "SDL_CreateGPUTexture prefilter face scratch");

        for (std::uint32_t face = 0; face < 6u; ++face) {
            const auto params = pack_prefilter_cube_params(mip_size, size, source.mip_count, mip,
                                                           record.gamma_space, face);
            SDL_PushGPUComputeUniformData(command, 0, params.data(),
                                          static_cast<Uint32>(params.size() * sizeof(float)));
            SDL_GPUStorageTextureReadWriteBinding rw{};
            rw.texture = scratch.get();
            rw.mip_level = 0;
            rw.layer = 0;
            rw.cycle = true;
            SDL_GPUComputePass* pass = SDL_BeginGPUComputePass(command, &rw, 1, nullptr, 0);
            if (!pass)
                gpu_error("SDL_BeginGPUComputePass prefilter cube");
            SDL_BindGPUComputePipeline(pass, ssr.prefilter_pipeline->handle);
            const SDL_GPUTextureSamplerBinding src_binding{source.texture.get(),
                                                           ssr.trilinear_sampler.get()};
            SDL_BindGPUComputeSamplers(pass, 0, &src_binding, 1);
            SDL_DispatchGPUCompute(pass, (mip_size + 7u) / 8u, (mip_size + 7u) / 8u, 1u);
            SDL_EndGPUComputePass(pass);

            SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
            if (!copy)
                gpu_error("SDL_BeginGPUCopyPass prefilter cube face copy");
            const SDL_GPUTextureLocation src_loc{scratch.get(), 0, 0, 0, 0, 0};
            const SDL_GPUTextureLocation dst_loc{dest.get(), mip, face, 0, 0, 0};
            SDL_CopyGPUTextureToTexture(copy, &src_loc, &dst_loc, mip_size, mip_size, 1, false);
            copy.end();
        }
        scratch_levels.push_back(std::move(scratch));
    }
    if (!command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer prefilter cube");

    SdlCubeEntry entry;
    entry.texture = std::move(dest);
    entry.size = size;
    entry.mip_count = mips;
    ssr.cubes[handle.value] = std::move(entry);
    return *ssr.cubes[handle.value];
#else
    throw std::runtime_error("Cube texture prefiltering requires texture:prefilter-cube.");
#endif
}
#endif

} // namespace

void prepare_ssr_pipeline_jobs(GpuState& state, const Engine& engine,
                               std::vector<std::function<void()>>& jobs,
                               [[maybe_unused]] bool include_disabled) {
#if BBLITE_HAS_DEPTH_PYRAMID
    bool need_dp_copy = false;
    bool need_dp_min = false;
    bool need_dp_max = false;
    bool need_dp_nf = false;
#endif
#if BBLITE_HAS_PREFILTER_CUBE
    bool need_prefilter = false;
    for (const CubeTextureRecord& cube : engine.cube_textures) {
        if (cube.prefiltered) {
            need_prefilter = true;
            break;
        }
    }
#endif
#if BBLITE_HAS_SSR
    bool need_ssr_trace = false;
    bool need_ssr_blur = false;
    bool need_ssr_upsample = false;
    bool need_ssr_composite = false;
    std::vector<SDL_GPUTextureFormat> need_tent_formats;
#endif

#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_SSR
    for (const FrameTaskRecord& task : engine.frame_tasks) {
        if (task.disposed || task.slot_retired || (!include_disabled && !frame_task_executes(task)))
            continue;
#if BBLITE_HAS_DEPTH_PYRAMID
        if (task.kind == FrameTaskKind::depth_pyramid &&
            task.depth_pyramid.pyramid.value < engine.depth_pyramids.size()) {
            const DepthPyramidRecord& record =
                handle_at(engine.depth_pyramids, task.depth_pyramid.pyramid);
            if (record.reduce == DepthPyramidReduce::nearest_farthest) {
                need_dp_nf = true;
            } else {
                need_dp_copy = true;
                if (record.reduce == DepthPyramidReduce::min)
                    need_dp_min = true;
                else
                    need_dp_max = true;
            }
            continue;
        }
#endif
#if BBLITE_HAS_SSR
        if (task.kind == FrameTaskKind::ssr && (include_disabled || task.ssr.enabled)) {
            const bool blur = task.ssr.roughness_blur > 0.0 && task.ssr.max_roughness > 0.0;
            if (blur)
                need_ssr_blur = true;
            else
                need_ssr_trace = true;
            if (task.ssr.reduced_enabled)
                need_ssr_upsample = true;
            continue;
        }
        if (task.kind == FrameTaskKind::ssr_composite) {
            need_ssr_composite = true;
            continue;
        }
        if (task.kind == FrameTaskKind::generate_mipmaps &&
            task.generate_mipmaps.target.value < engine.render_targets.size() &&
            task.generate_mipmaps.target.value < state.render_targets.size() &&
            !engine.render_targets[task.generate_mipmaps.target.value].retired) {
            const GpuRenderTarget& target =
                pal::resolve_gpu_target(engine, state.render_targets, task.generate_mipmaps.target,
                                        pal::task_target_user(task));
            if (target.color_mips > 1u && target.color_format != SDL_GPU_TEXTUREFORMAT_INVALID &&
                std::find(need_tent_formats.begin(), need_tent_formats.end(),
                          target.color_format) == need_tent_formats.end()) {
                need_tent_formats.push_back(target.color_format);
            }
            continue;
        }
#endif
    }
#endif

    const bool any =
#if BBLITE_HAS_DEPTH_PYRAMID
        need_dp_copy || need_dp_min || need_dp_max || need_dp_nf ||
#endif
#if BBLITE_HAS_PREFILTER_CUBE
        need_prefilter ||
#endif
#if BBLITE_HAS_SSR
        need_ssr_trace || need_ssr_blur || need_ssr_upsample || need_ssr_composite ||
        !need_tent_formats.empty() ||
#endif
        false;
    if (!any)
        return;

    GpuSsrState& ssr = ensure_ssr_state(state);
#if BBLITE_HAS_DEPTH_PYRAMID
    if (need_dp_copy && !ssr.dp_copy) {
        jobs.emplace_back([&ssr] {
            const SDL_GPUTextureFormat fmt = SDL_GPU_TEXTUREFORMAT_R32_FLOAT;
            ssr.dp_copy = build_ssr_program(ssr.device, "depth-pyramid-copy.vert",
                                            "depth-pyramid-copy.frag", std::span(&fmt, 1),
                                            "SDL_CreateGPUGraphicsPipeline depth pyramid copy");
        });
    }
    if (need_dp_min && !ssr.dp_reduce_min) {
        jobs.emplace_back([&ssr] {
            const SDL_GPUTextureFormat fmt = SDL_GPU_TEXTUREFORMAT_R32_FLOAT;
            ssr.dp_reduce_min = build_ssr_program(
                ssr.device, "depth-pyramid-reduce-min.vert", "depth-pyramid-reduce-min.frag",
                std::span(&fmt, 1), "SDL_CreateGPUGraphicsPipeline depth pyramid min");
        });
    }
    if (need_dp_max && !ssr.dp_reduce_max) {
        jobs.emplace_back([&ssr] {
            const SDL_GPUTextureFormat fmt = SDL_GPU_TEXTUREFORMAT_R32_FLOAT;
            ssr.dp_reduce_max = build_ssr_program(
                ssr.device, "depth-pyramid-reduce-max.vert", "depth-pyramid-reduce-max.frag",
                std::span(&fmt, 1), "SDL_CreateGPUGraphicsPipeline depth pyramid max");
        });
    }
    if (need_dp_nf) {
        if (!ssr.dp_reduce_nf_depth) {
            jobs.emplace_back([&ssr] {
                const SDL_GPUTextureFormat fmt = SDL_GPU_TEXTUREFORMAT_R32G32_FLOAT;
                ssr.dp_reduce_nf_depth =
                    build_ssr_program(ssr.device, "depth-pyramid-reduce-nf-depth.vert",
                                      "depth-pyramid-reduce-nf-depth.frag", std::span(&fmt, 1),
                                      "SDL_CreateGPUGraphicsPipeline depth pyramid nf depth");
            });
        }
        if (!ssr.dp_reduce_nf) {
            jobs.emplace_back([&ssr] {
                const SDL_GPUTextureFormat fmt = SDL_GPU_TEXTUREFORMAT_R32G32_FLOAT;
                ssr.dp_reduce_nf = build_ssr_program(
                    ssr.device, "depth-pyramid-reduce-nf.vert", "depth-pyramid-reduce-nf.frag",
                    std::span(&fmt, 1), "SDL_CreateGPUGraphicsPipeline depth pyramid nf");
            });
        }
    }
#endif
#if BBLITE_HAS_PREFILTER_CUBE
    if (need_prefilter && !ssr.prefilter_pipeline) {
        jobs.emplace_back([&ssr] {
            ssr.prefilter_pipeline = load_sdl_gpu_compute_pipeline(
                ssr.device, "prefilter-cube-face.comp", "prefilterMain");
        });
    }
#endif
#if BBLITE_HAS_SSR
    if (need_ssr_trace && !ssr.ssr_trace) {
        jobs.emplace_back([&ssr] {
            const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
            ssr.ssr_trace = build_ssr_program(ssr.device, "ssr-trace.vert", "ssr-trace.frag",
                                              std::span(&rgba16f, 1),
                                              "SDL_CreateGPUGraphicsPipeline SSR trace");
        });
    }
    if (need_ssr_blur) {
        if (!ssr.ssr_resolve) {
            jobs.emplace_back([&ssr] {
                const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
                const std::array<SDL_GPUTextureFormat, 3> fmts{rgba16f, rgba16f, rgba16f};
                ssr.ssr_resolve =
                    build_ssr_program(ssr.device, "ssr-trace.vert", "ssr-resolve.frag", fmts,
                                      "SDL_CreateGPUGraphicsPipeline SSR resolve");
            });
        }
        if (!ssr.tent_pair) {
            jobs.emplace_back([&ssr] {
                const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
                const std::array<SDL_GPUTextureFormat, 2> fmts{rgba16f, rgba16f};
                ssr.tent_pair =
                    build_ssr_program(ssr.device, "tent-mipmap.vert", "tent-mipmap-pair.frag", fmts,
                                      "SDL_CreateGPUGraphicsPipeline tent mipmap pair");
            });
        }
        if (!ssr.ssr_filter) {
            jobs.emplace_back([&ssr] {
                const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
                ssr.ssr_filter = build_ssr_program(ssr.device, "ssr-filter.vert", "ssr-filter.frag",
                                                   std::span(&rgba16f, 1),
                                                   "SDL_CreateGPUGraphicsPipeline SSR filter");
            });
        }
    }
    if (need_ssr_upsample && !ssr.ssr_upsample) {
        jobs.emplace_back([&ssr] {
            const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
            ssr.ssr_upsample = build_ssr_program(ssr.device, "ssr-upsample.vert",
                                                 "ssr-upsample.frag", std::span(&rgba16f, 1),
                                                 "SDL_CreateGPUGraphicsPipeline SSR upsample");
        });
    }
    if (need_ssr_composite && !ssr.ssr_composite) {
        jobs.emplace_back([&ssr] {
            const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
            ssr.ssr_composite = build_ssr_program(ssr.device, "ssr-composite.vert",
                                                  "ssr-composite.frag", std::span(&rgba16f, 1),
                                                  "SDL_CreateGPUGraphicsPipeline SSR composite");
        });
    }
    for (const SDL_GPUTextureFormat fmt : need_tent_formats) {
        const auto [it, inserted] =
            ssr.tent_single_by_format.emplace(static_cast<int>(fmt), SdlSsrProgram{});
        if (!inserted && it->second.pipeline)
            continue;
        SdlSsrProgram* slot = &it->second;
        jobs.emplace_back([&ssr, slot, fmt] {
            *slot =
                build_ssr_program(ssr.device, "tent-mipmap.vert", "tent-mipmap.frag",
                                  std::span(&fmt, 1), "SDL_CreateGPUGraphicsPipeline tent mipmap");
        });
    }
#endif
}

void prewarm_ssr_resources([[maybe_unused]] GpuState& state, [[maybe_unused]] const Engine& engine,
                           [[maybe_unused]] std::uint32_t fg_width,
                           [[maybe_unused]] std::uint32_t fg_height) {
#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_SSR
    for (std::uint32_t task_idx = 0; task_idx < engine.frame_tasks.size(); ++task_idx) {
        const FrameTaskRecord& task = engine.frame_tasks[task_idx];
        if (task.disposed || task.slot_retired || !frame_task_executes(task))
            continue;
#if BBLITE_HAS_DEPTH_PYRAMID
        if (task.kind == FrameTaskKind::depth_pyramid &&
            task.depth_pyramid.pyramid.value < engine.depth_pyramids.size()) {
            std::uint32_t src_w = fg_width;
            std::uint32_t src_h = fg_height;
            if (task.depth_pyramid.source.source == RenderTextureSource::render_target) {
                const RenderTargetHandle th = task.depth_pyramid.source.target;
                if (th.value >= engine.render_targets.size() ||
                    th.value >= state.render_targets.size() ||
                    engine.render_targets[th.value].retired)
                    continue;
                const GpuRenderTarget& rt = pal::resolve_gpu_target(
                    engine, state.render_targets, th, pal::task_target_user(task));
                src_w = rt.width;
                src_h = rt.height;
            }
            if (src_w == 0u || src_h == 0u)
                continue;
            const DepthPyramidRecord& record =
                handle_at(engine.depth_pyramids, task.depth_pyramid.pyramid);
            GpuSsrState& ssr = ensure_ssr_state(state);
            if (ssr.pyramids.size() <= task.depth_pyramid.pyramid.value)
                ssr.pyramids.resize(task.depth_pyramid.pyramid.value + 1u);
            SdlDepthPyramidEntry& entry = ssr.pyramids[task.depth_pyramid.pyramid.value];
            const std::uint32_t level_w = depth_pyramid_level_size(src_w, record.reduce);
            const std::uint32_t level_h = depth_pyramid_level_size(src_h, record.reduce);
            const std::uint32_t mips = ssr_mip_level_count(level_w, level_h);
            const bool pair = record.reduce == DepthPyramidReduce::nearest_farthest;
            const SDL_GPUTextureFormat fmt =
                pair ? SDL_GPU_TEXTUREFORMAT_R32G32_FLOAT : SDL_GPU_TEXTUREFORMAT_R32_FLOAT;
            if (!entry.texture || entry.level_width != level_w || entry.level_height != level_h ||
                entry.reduce != record.reduce) {
                entry.texture = make_2d_texture(
                    ssr.device, fmt,
                    SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET, level_w,
                    level_h, mips, "SDL_CreateGPUTexture depth pyramid");
                entry.scratch_mips.clear();
                entry.scratch_mips.reserve(mips > 0 ? mips - 1u : 0u);
                for (std::uint32_t mip = 1; mip < mips; ++mip) {
                    entry.scratch_mips.push_back(make_2d_texture(
                        ssr.device, fmt,
                        SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER,
                        (std::max)(1u, level_w >> mip), (std::max)(1u, level_h >> mip), 1u,
                        "SDL_CreateGPUTexture depth pyramid scratch"));
                }
                entry.level_width = level_w;
                entry.level_height = level_h;
                entry.mip_count = mips;
                entry.reduce = record.reduce;
            }
            continue;
        }
#endif
#if BBLITE_HAS_SSR
        if (task.kind == FrameTaskKind::ssr && task.ssr.enabled) {
            const SsrTaskOptions& opts = task.ssr;
            std::uint32_t sw = fg_width;
            std::uint32_t sh = fg_height;
            if (opts.source_texture.source == RenderTextureSource::render_target) {
                const RenderTargetHandle th = opts.source_texture.target;
                if (th.value >= engine.render_targets.size() ||
                    th.value >= state.render_targets.size() ||
                    engine.render_targets[th.value].retired)
                    continue;
                const GpuRenderTarget& rt = pal::resolve_gpu_target(
                    engine, state.render_targets, th, pal::task_target_user(task));
                sw = rt.width;
                sh = rt.height;
            }
            if (sw == 0u || sh == 0u)
                continue;
            GpuSsrState& ssr = ensure_ssr_state(state);
            if (ssr.tasks.size() <= task_idx)
                ssr.tasks.resize(static_cast<std::size_t>(task_idx) + 1u);
            SdlSsrTaskEntry& entry = ssr.tasks[task_idx];
            const auto [traced_w, traced_h] = ssr_traced_extent(opts, sw, sh);
            const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
            const SDL_GPUTextureUsageFlags rw_usage =
                SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET;
            if (opts.reduced_enabled && (!entry.reduced || entry.reduced_width != traced_w ||
                                         entry.reduced_height != traced_h)) {
                entry.reduced = make_2d_texture(ssr.device, rgba16f, rw_usage, traced_w, traced_h,
                                                1u, "SDL_CreateGPUTexture SSR reduced");
                entry.reduced_width = traced_w;
                entry.reduced_height = traced_h;
            }
            const bool blur = opts.roughness_blur > 0.0 && opts.max_roughness > 0.0;
            if (blur && (!entry.resolve || entry.resolve->width != traced_w ||
                         entry.resolve->height != traced_h)) {
                const std::uint32_t mips = ssr_mip_level_count(traced_w, traced_h);
                SdlSsrResolveBuffers res;
                res.width = traced_w;
                res.height = traced_h;
                res.mip_count = mips;
                res.raw = make_2d_texture(ssr.device, rgba16f, rw_usage, traced_w, traced_h, mips,
                                          "SDL_CreateGPUTexture SSR raw");
                res.lobe = make_2d_texture(ssr.device, rgba16f, rw_usage, traced_w, traced_h, 1u,
                                           "SDL_CreateGPUTexture SSR lobe");
                res.spread = make_2d_texture(ssr.device, rgba16f, rw_usage, traced_w, traced_h,
                                             mips, "SDL_CreateGPUTexture SSR spread");
                for (std::uint32_t mip = 1; mip < mips; ++mip) {
                    const std::uint32_t mw = (std::max)(1u, traced_w >> mip);
                    const std::uint32_t mh = (std::max)(1u, traced_h >> mip);
                    res.raw_scratch.push_back(
                        make_2d_texture(ssr.device, rgba16f, rw_usage, mw, mh, 1u,
                                        "SDL_CreateGPUTexture SSR raw scratch"));
                    res.spread_scratch.push_back(
                        make_2d_texture(ssr.device, rgba16f, rw_usage, mw, mh, 1u,
                                        "SDL_CreateGPUTexture SSR spread scratch"));
                }
                entry.resolve = std::move(res);
            }
            if (opts.environment_cube.value != invalid_handle &&
                opts.environment_cube.value < engine.cube_textures.size()) {
                static_cast<void>(ensure_cube_texture(ssr, engine, opts.environment_cube));
            } else if (!(opts.use_scene_environment && state.environment)) {
                static_cast<void>(ensure_empty_cube(ssr));
            }
            continue;
        }
        if (task.kind == FrameTaskKind::generate_mipmaps &&
            task.generate_mipmaps.target.value < engine.render_targets.size() &&
            task.generate_mipmaps.target.value < state.render_targets.size() &&
            !engine.render_targets[task.generate_mipmaps.target.value].retired) {
            const GpuRenderTarget& target =
                pal::resolve_gpu_target(engine, state.render_targets, task.generate_mipmaps.target,
                                        pal::task_target_user(task));
            if (!target.color || target.width == 0u || target.height == 0u ||
                target.color_mips <= 1u)
                continue;
            GpuSsrState& ssr = ensure_ssr_state(state);
            if (ssr.gen_mip_entries.size() <= task_idx)
                ssr.gen_mip_entries.resize(static_cast<std::size_t>(task_idx) + 1u);
            auto& gm = ssr.gen_mip_entries[task_idx];
            const SDL_GPUTextureFormat fmt = target.color_format;
            const std::uint32_t mips = target.color_mips;
            if (gm.width != target.width || gm.height != target.height || gm.format != fmt ||
                gm.scratch.size() != mips - 1u) {
                gm.scratch.clear();
                gm.scratch.reserve(mips - 1u);
                for (std::uint32_t mip = 1; mip < mips; ++mip) {
                    const std::uint32_t mw = (std::max)(1u, target.width >> mip);
                    const std::uint32_t mh = (std::max)(1u, target.height >> mip);
                    gm.scratch.push_back(make_2d_texture(
                        ssr.device, fmt,
                        SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER, mw, mh,
                        1u, "SDL_CreateGPUTexture gen mipmap scratch"));
                }
                gm.width = target.width;
                gm.height = target.height;
                gm.format = fmt;
            }
            continue;
        }
#endif
    }
#endif
}

#if BBLITE_HAS_DEPTH_PYRAMID
void record_depth_pyramid_task(GpuState& state, Engine& engine, TaskHandle handle,
                               SDL_GPUCommandBuffer* command, SDL_GPUTexture* depth_texture,
                               std::uint32_t width, std::uint32_t height,
                               GpuTaskTimingSequence& timing_sequence) {
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    if (!frame_task_executes(task) || !depth_texture) {
        timing_sequence.passless();
        return;
    }
    const auto timed = sdl_timed_pass(command, timing_sequence.pass());
    DepthPyramidRecord& record = handle_at(engine.depth_pyramids, task.depth_pyramid.pyramid);
    GpuSsrState& ssr = ensure_ssr_state(state);
    if (ssr.pyramids.size() <= task.depth_pyramid.pyramid.value)
        ssr.pyramids.resize(task.depth_pyramid.pyramid.value + 1u);
    SdlDepthPyramidEntry& entry = ssr.pyramids[task.depth_pyramid.pyramid.value];

    const std::uint32_t src_w = (std::max)(1u, width);
    const std::uint32_t src_h = (std::max)(1u, height);
    const std::uint32_t level_w = depth_pyramid_level_size(src_w, record.reduce);
    const std::uint32_t level_h = depth_pyramid_level_size(src_h, record.reduce);
    const std::uint32_t mips = ssr_mip_level_count(level_w, level_h);
    const bool pair = record.reduce == DepthPyramidReduce::nearest_farthest;
    const SDL_GPUTextureFormat fmt =
        pair ? SDL_GPU_TEXTUREFORMAT_R32G32_FLOAT : SDL_GPU_TEXTUREFORMAT_R32_FLOAT;

    if (!entry.texture || entry.level_width != level_w || entry.level_height != level_h ||
        entry.reduce != record.reduce) {
        entry.texture = make_2d_texture(
            ssr.device, fmt, SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET,
            level_w, level_h, mips, "SDL_CreateGPUTexture depth pyramid");
        entry.scratch_mips.clear();
        entry.scratch_mips.reserve(mips > 0 ? mips - 1u : 0u);
        for (std::uint32_t mip = 1; mip < mips; ++mip) {
            entry.scratch_mips.push_back(make_2d_texture(
                ssr.device, fmt, SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER,
                (std::max)(1u, level_w >> mip), (std::max)(1u, level_h >> mip), 1u,
                "SDL_CreateGPUTexture depth pyramid scratch"));
        }
        entry.level_width = level_w;
        entry.level_height = level_h;
        entry.mip_count = mips;
        entry.reduce = record.reduce;
    }
    entry.width = src_w;
    entry.height = src_h;
    entry.source_depth = depth_texture;
    record.width = src_w;
    record.height = src_h;

    const auto& first_program = [&]() -> const SdlSsrProgram& {
        if (pair) {
            if (!ssr.dp_reduce_nf_depth)
                ssr.dp_reduce_nf_depth =
                    build_ssr_program(ssr.device, "depth-pyramid-reduce-nf-depth.vert",
                                      "depth-pyramid-reduce-nf-depth.frag", std::span(&fmt, 1),
                                      "SDL_CreateGPUGraphicsPipeline depth pyramid nf depth");
            return *ssr.dp_reduce_nf_depth;
        }
        if (!ssr.dp_copy)
            ssr.dp_copy = build_ssr_program(ssr.device, "depth-pyramid-copy.vert",
                                            "depth-pyramid-copy.frag", std::span(&fmt, 1),
                                            "SDL_CreateGPUGraphicsPipeline depth pyramid copy");
        return *ssr.dp_copy;
    }();
    const auto& reduce_program = [&]() -> const SdlSsrProgram& {
        if (pair) {
            if (!ssr.dp_reduce_nf)
                ssr.dp_reduce_nf = build_ssr_program(
                    ssr.device, "depth-pyramid-reduce-nf.vert", "depth-pyramid-reduce-nf.frag",
                    std::span(&fmt, 1), "SDL_CreateGPUGraphicsPipeline depth pyramid nf");
            return *ssr.dp_reduce_nf;
        }
        if (record.reduce == DepthPyramidReduce::min) {
            if (!ssr.dp_reduce_min)
                ssr.dp_reduce_min = build_ssr_program(
                    ssr.device, "depth-pyramid-reduce-min.vert", "depth-pyramid-reduce-min.frag",
                    std::span(&fmt, 1), "SDL_CreateGPUGraphicsPipeline depth pyramid min");
            return *ssr.dp_reduce_min;
        }
        if (!ssr.dp_reduce_max)
            ssr.dp_reduce_max = build_ssr_program(
                ssr.device, "depth-pyramid-reduce-max.vert", "depth-pyramid-reduce-max.frag",
                std::span(&fmt, 1), "SDL_CreateGPUGraphicsPipeline depth pyramid max");
        return *ssr.dp_reduce_max;
    }();

    // Pass 0: reduce/copy from source depth texture into mip 0.
    {
        SDL_GPUColorTargetInfo color{};
        color.texture = entry.texture.get();
        color.mip_level = 0;
        color.load_op = SDL_GPU_LOADOP_DONT_CARE;
        color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
        color.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass depth pyramid mip 0");
        SDL_BindGPUGraphicsPipeline(pass, first_program.pipeline.get());
        const SDL_GPUTextureSamplerBinding binding{depth_texture, ssr.nearest_sampler.get()};
        SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
        count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
        pass.end();
    }

    // Passes 1..mips-1: render mip 1 reading directly from target mip 0 and
    // mip k >= 2 reading from scratch[k - 2] into scratch[k - 1] (zero
    // mid-chain copies), then upload scratch[1..mips-1] in one batched copy pass.
    for (std::uint32_t mip = 1; mip < mips; ++mip) {
        const bool via_2x2 = avoid_1x1_mip(level_w, level_h, mip);
        SDL_GPUTexture* scratch_out = via_2x2 ? ssr.ensure_2x2_scratch(fmt, 0) : nullptr;
        SDL_GPUColorTargetInfo color{};
        color.texture = via_2x2 ? scratch_out : entry.scratch_mips[mip - 1u].get();
        color.mip_level = 0;
        color.load_op = via_2x2 ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_DONT_CARE;
        color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
        color.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass depth pyramid reduce");
        if (via_2x2) {
            const SDL_GPUViewport viewport{0.0f, 0.0f, 1.0f, 1.0f, 0.0f, 1.0f};
            SDL_SetGPUViewport(pass, &viewport);
        }
        SDL_BindGPUGraphicsPipeline(pass, reduce_program.pipeline.get());
        SDL_GPUTexture* const src_tex =
            mip == 1u ? entry.texture.get() : entry.scratch_mips[mip - 2u].get();
        const SDL_GPUTextureSamplerBinding binding{src_tex, ssr.nearest_sampler.get()};
        SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
        count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
        pass.end();
    }
    if (mips > 1u) {
        SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
        if (!copy)
            gpu_error("SDL_BeginGPUCopyPass depth pyramid mip upload");
        for (std::uint32_t mip = 1; mip < mips; ++mip) {
            const std::uint32_t mw = (std::max)(1u, level_w >> mip);
            const std::uint32_t mh = (std::max)(1u, level_h >> mip);
            const bool via_2x2 = avoid_1x1_mip(level_w, level_h, mip);
            SDL_GPUTexture* const src_tex =
                via_2x2 ? ssr.ensure_2x2_scratch(fmt, 0) : entry.scratch_mips[mip - 1u].get();
            const SDL_GPUTextureLocation src_loc{src_tex, 0, 0, 0, 0, 0};
            const SDL_GPUTextureLocation dst_loc{entry.texture.get(), mip, 0, 0, 0, 0};
            SDL_CopyGPUTextureToTexture(copy, &src_loc, &dst_loc, mw, mh, 1, false);
        }
        copy.end();
    }
}
#endif

#if BBLITE_HAS_SSR
namespace {

template <class Resolver>
void bind_named_fragment_samplers(SDL_GPURenderPass* pass, const PinnedStageSlots& slots,
                                  Resolver&& resolve) {
    const std::size_t count = slots.textures.size();
    if (count == 0)
        return;
    constexpr std::size_t kStackCapacity = 16;
    if (count <= kStackCapacity) {
        std::array<SDL_GPUTextureSamplerBinding, kStackCapacity> bindings{};
        for (std::size_t i = 0; i < count; ++i)
            bindings[i] = resolve(slots.textures[i]);
        SDL_BindGPUFragmentSamplers(pass, 0, bindings.data(), static_cast<Uint32>(count));
        return;
    }
    std::vector<SDL_GPUTextureSamplerBinding> bindings;
    bindings.reserve(count);
    for (const std::string& name : slots.textures)
        bindings.push_back(resolve(name));
    SDL_BindGPUFragmentSamplers(pass, 0, bindings.data(), static_cast<Uint32>(count));
}

} // namespace

void record_ssr_task(GpuState& state, Engine& engine, TaskHandle handle,
                     SDL_GPUCommandBuffer* command, SDL_GPUTexture* source_tex,
                     std::uint32_t source_width, std::uint32_t source_height,
                     std::uint32_t source_mips, SDL_GPUTexture* normal_tex,
                     SDL_GPUTexture* reflectivity_tex, GpuTaskTimingSequence& timing_sequence) {
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    const SsrTaskOptions& opts = task.ssr;
    GpuSsrState& ssr = ensure_ssr_state(state);
    if (ssr.tasks.size() <= handle.value)
        ssr.tasks.resize(handle.value + 1u);
    SdlSsrTaskEntry& entry = ssr.tasks[handle.value];

    const GpuRenderTarget& output = pal::resolve_gpu_target(
        engine, state.render_targets, opts.output_target, pal::task_target_user(task));
    if (!opts.enabled) {
        if (!entry.disabled_cleared) {
            const auto timed = sdl_timed_pass(command, timing_sequence.pass());
            SDL_GPUColorTargetInfo clear_color{};
            clear_color.texture = output.color;
            clear_color.load_op = SDL_GPU_LOADOP_CLEAR;
            clear_color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            clear_color.store_op = SDL_GPU_STOREOP_STORE;
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &clear_color, 1, nullptr)};
            pass.end();
            entry.disabled_cleared = true;
        } else {
            timing_sequence.passless();
        }
        return;
    }
    entry.disabled_cleared = false;
    const auto timed = sdl_timed_pass(command, timing_sequence.pass());

    if (opts.depth_pyramid.value >= ssr.pyramids.size() ||
        !ssr.pyramids[opts.depth_pyramid.value].texture ||
        !ssr.pyramids[opts.depth_pyramid.value].source_depth) {
        throw std::runtime_error("SSR depth pyramid has not been built before SSR task.");
    }
    const SdlDepthPyramidEntry& pyramid = ssr.pyramids[opts.depth_pyramid.value];

    const std::uint32_t width = (std::max)(1u, source_width);
    const std::uint32_t height = (std::max)(1u, source_height);
    const auto [traced_w, traced_h] = ssr_traced_extent(opts, width, height);

    const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    if (opts.reduced_enabled) {
        if (!entry.reduced || entry.reduced_width != traced_w || entry.reduced_height != traced_h) {
            entry.reduced =
                make_2d_texture(ssr.device, rgba16f,
                                SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET,
                                traced_w, traced_h, 1u, "SDL_CreateGPUTexture SSR reduced");
            entry.reduced_width = traced_w;
            entry.reduced_height = traced_h;
        }
    } else {
        entry.reduced.reset();
        entry.reduced_width = entry.reduced_height = 0;
    }

    SDL_GPUTexture* env_tex = nullptr;
    float env_scale = 0.0f;
    float env_offset = 0.0f;
    bool has_env = false;
    if (opts.environment_cube.value != invalid_handle) {
        const SdlCubeEntry& cube = ensure_cube_texture(ssr, engine, opts.environment_cube);
        env_tex = cube.texture.get();
        env_scale = kPrefilterLodGenerationScale;
        env_offset = 0.0f;
        has_env = true;
    } else if (opts.use_scene_environment && state.environment) {
        env_tex = state.environment;
        env_scale = static_cast<float>(
            task.source_scene ? task.source_scene->environment.lod_generation_scale : 0.8f);
        env_offset = 0.0f;
        has_env = true;
    } else {
        env_tex = ensure_empty_cube(ssr);
    }

    const bool mipmapped = source_mips > 1u;
    const auto uniforms = pack_ssr_uniforms(engine, opts, width, height, traced_w, traced_h,
                                            mipmapped, source_mips, env_scale, env_offset, has_env);

    const bool blur = opts.roughness_blur > 0.0 && opts.max_roughness > 0.0;
    SDL_GPUTexture* trace_target = opts.reduced_enabled ? entry.reduced.get() : output.color;

    auto resolve_trace_binding = [&](std::string_view name) -> SDL_GPUTextureSamplerBinding {
        if (name == "ssrHiZ")
            return {pyramid.texture.get(), ssr.nearest_sampler.get()};
        if (name == "ssrNormals")
            return {normal_tex, ssr.nearest_sampler.get()};
        if (name == "ssrReflectivity")
            return {reflectivity_tex, ssr.nearest_sampler.get()};
        if (name == "ssrColor")
            return {source_tex,
                    mipmapped ? ssr.trilinear_sampler.get() : ssr.nearest_sampler.get()};
        if (name == "ssrEnvironment")
            return {env_tex, ssr.trilinear_sampler.get()};
        if (name == "ssrDepth")
            return {pyramid.source_depth, ssr.nearest_sampler.get()};
        throw std::runtime_error("Unexpected SSR trace texture slot: " + std::string(name));
    };

    if (!blur) {
        entry.resolve.reset();
        if (!ssr.ssr_trace) {
            ssr.ssr_trace = build_ssr_program(ssr.device, "ssr-trace.vert", "ssr-trace.frag",
                                              std::span(&rgba16f, 1),
                                              "SDL_CreateGPUGraphicsPipeline SSR trace");
        }
        SDL_PushGPUFragmentUniformData(command, 0, uniforms.data(),
                                       static_cast<Uint32>(uniforms.size() * sizeof(float)));
        SDL_GPUColorTargetInfo color{};
        color.texture = trace_target;
        color.load_op = SDL_GPU_LOADOP_DONT_CARE;
        color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
        color.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass SSR trace");
        SDL_BindGPUGraphicsPipeline(pass, ssr.ssr_trace->pipeline.get());
        bind_named_fragment_samplers(pass, ssr.ssr_trace->fragment_slots, resolve_trace_binding);
        count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
        pass.end();
    } else {
        const std::uint32_t mips = ssr_mip_level_count(traced_w, traced_h);
        if (!entry.resolve || entry.resolve->width != traced_w ||
            entry.resolve->height != traced_h) {
            SdlSsrResolveBuffers res;
            res.width = traced_w;
            res.height = traced_h;
            res.mip_count = mips;
            const SDL_GPUTextureUsageFlags rw_usage =
                SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET;
            res.raw = make_2d_texture(ssr.device, rgba16f, rw_usage, traced_w, traced_h, mips,
                                      "SDL_CreateGPUTexture SSR raw");
            res.lobe = make_2d_texture(ssr.device, rgba16f, rw_usage, traced_w, traced_h, 1u,
                                       "SDL_CreateGPUTexture SSR lobe");
            res.spread = make_2d_texture(ssr.device, rgba16f, rw_usage, traced_w, traced_h, mips,
                                         "SDL_CreateGPUTexture SSR spread");
            for (std::uint32_t mip = 1; mip < mips; ++mip) {
                const std::uint32_t mw = (std::max)(1u, traced_w >> mip);
                const std::uint32_t mh = (std::max)(1u, traced_h >> mip);
                res.raw_scratch.push_back(make_2d_texture(ssr.device, rgba16f, rw_usage, mw, mh, 1u,
                                                          "SDL_CreateGPUTexture SSR raw scratch"));
                res.spread_scratch.push_back(
                    make_2d_texture(ssr.device, rgba16f, rw_usage, mw, mh, 1u,
                                    "SDL_CreateGPUTexture SSR spread scratch"));
            }
            entry.resolve = std::move(res);
        }
        if (!ssr.ssr_resolve) {
            const std::array<SDL_GPUTextureFormat, 3> fmts{rgba16f, rgba16f, rgba16f};
            ssr.ssr_resolve = build_ssr_program(ssr.device, "ssr-trace.vert", "ssr-resolve.frag",
                                                fmts, "SDL_CreateGPUGraphicsPipeline SSR resolve");
        }
        if (!ssr.tent_pair) {
            const std::array<SDL_GPUTextureFormat, 2> fmts{rgba16f, rgba16f};
            ssr.tent_pair =
                build_ssr_program(ssr.device, "tent-mipmap.vert", "tent-mipmap-pair.frag", fmts,
                                  "SDL_CreateGPUGraphicsPipeline tent mipmap pair");
        }
        const SdlSsrProgram& tent_pair_program = *ssr.tent_pair;
        if (!ssr.ssr_filter) {
            ssr.ssr_filter = build_ssr_program(ssr.device, "ssr-filter.vert", "ssr-filter.frag",
                                               std::span(&rgba16f, 1),
                                               "SDL_CreateGPUGraphicsPipeline SSR filter");
        }

        // Pass 1: 3-MRT resolve (raw, lobe cleared to (-1,0,0,0), spread).
        {
            SDL_PushGPUFragmentUniformData(command, 0, uniforms.data(),
                                           static_cast<Uint32>(uniforms.size() * sizeof(float)));
            std::array<SDL_GPUColorTargetInfo, 3> colors{};
            colors[0].texture = entry.resolve->raw.get();
            colors[0].mip_level = 0;
            colors[0].load_op = SDL_GPU_LOADOP_DONT_CARE;
            colors[0].clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            colors[0].store_op = SDL_GPU_STOREOP_STORE;
            colors[1].texture = entry.resolve->lobe.get();
            colors[1].mip_level = 0;
            colors[1].load_op = SDL_GPU_LOADOP_DONT_CARE;
            colors[1].clear_color = SDL_FColor{-1.0f, 0.0f, 0.0f, 0.0f};
            colors[1].store_op = SDL_GPU_STOREOP_STORE;
            colors[2].texture = entry.resolve->spread.get();
            colors[2].mip_level = 0;
            colors[2].load_op = SDL_GPU_LOADOP_DONT_CARE;
            colors[2].clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            colors[2].store_op = SDL_GPU_STOREOP_STORE;
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, colors.data(), 3, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass SSR resolve");
            SDL_BindGPUGraphicsPipeline(pass, ssr.ssr_resolve->pipeline.get());
            bind_named_fragment_samplers(pass, ssr.ssr_resolve->fragment_slots,
                                         resolve_trace_binding);
            count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
            pass.end();
        }

        // Pass 2: paired tent mipmap chain for raw + spread. Render mip 1
        // reading directly from target mip 0 (clamped to max_lod = 0) and mip
        // k >= 2 reading from scratch[k - 2] into scratch[k - 1], then upload
        // all generated mips in one batched copy pass.
        for (std::uint32_t mip = 1; mip < entry.resolve->mip_count; ++mip) {
            const bool via_2x2 = avoid_1x1_mip(traced_w, traced_h, mip);
            SDL_GPUTexture* scratch_raw = via_2x2 ? ssr.ensure_2x2_scratch(rgba16f, 0) : nullptr;
            SDL_GPUTexture* scratch_spread = via_2x2 ? ssr.ensure_2x2_scratch(rgba16f, 1) : nullptr;
            std::array<SDL_GPUColorTargetInfo, 2> colors{};
            colors[0].texture = via_2x2 ? scratch_raw : entry.resolve->raw_scratch[mip - 1u].get();
            colors[0].mip_level = 0;
            colors[0].load_op = via_2x2 ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_DONT_CARE;
            colors[0].clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            colors[0].store_op = SDL_GPU_STOREOP_STORE;
            colors[1].texture =
                via_2x2 ? scratch_spread : entry.resolve->spread_scratch[mip - 1u].get();
            colors[1].mip_level = 0;
            colors[1].load_op = via_2x2 ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_DONT_CARE;
            colors[1].clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            colors[1].store_op = SDL_GPU_STOREOP_STORE;
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, colors.data(), 2, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass SSR tent pair");
            if (via_2x2) {
                const SDL_GPUViewport viewport{0.0f, 0.0f, 1.0f, 1.0f, 0.0f, 1.0f};
                SDL_SetGPUViewport(pass, &viewport);
            }
            SDL_BindGPUGraphicsPipeline(pass, tent_pair_program.pipeline.get());
            SDL_GPUTexture* const src_raw =
                mip == 1u ? entry.resolve->raw.get() : entry.resolve->raw_scratch[mip - 2u].get();
            SDL_GPUTexture* const src_spread = mip == 1u
                                                   ? entry.resolve->spread.get()
                                                   : entry.resolve->spread_scratch[mip - 2u].get();
            SDL_GPUSampler* const src_sampler =
                mip == 1u ? ssr.bilinear_mip0_sampler.get() : ssr.bilinear_sampler.get();
            bind_named_fragment_samplers(
                pass, tent_pair_program.fragment_slots,
                [&](std::string_view name) -> SDL_GPUTextureSamplerBinding {
                    if (name == "t")
                        return {src_raw, src_sampler};
                    if (name == "t2")
                        return {src_spread, src_sampler};
                    throw std::runtime_error("Unexpected tent pair slot: " + std::string(name));
                });
            count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
            pass.end();
        }
        if (entry.resolve->mip_count > 1u) {
            SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
            if (!copy)
                gpu_error("SDL_BeginGPUCopyPass SSR tent pair upload");
            for (std::uint32_t mip = 1; mip < entry.resolve->mip_count; ++mip) {
                const std::uint32_t mw = (std::max)(1u, traced_w >> mip);
                const std::uint32_t mh = (std::max)(1u, traced_h >> mip);
                const bool via_2x2 = avoid_1x1_mip(traced_w, traced_h, mip);
                SDL_GPUTexture* const src_raw = via_2x2
                                                    ? ssr.ensure_2x2_scratch(rgba16f, 0)
                                                    : entry.resolve->raw_scratch[mip - 1u].get();
                SDL_GPUTexture* const src_spread =
                    via_2x2 ? ssr.ensure_2x2_scratch(rgba16f, 1)
                            : entry.resolve->spread_scratch[mip - 1u].get();
                const SDL_GPUTextureLocation raw_src{src_raw, 0, 0, 0, 0, 0};
                const SDL_GPUTextureLocation raw_dst{entry.resolve->raw.get(), mip, 0, 0, 0, 0};
                SDL_CopyGPUTextureToTexture(copy, &raw_src, &raw_dst, mw, mh, 1, false);
                const SDL_GPUTextureLocation spread_src{src_spread, 0, 0, 0, 0, 0};
                const SDL_GPUTextureLocation spread_dst{
                    entry.resolve->spread.get(), mip, 0, 0, 0, 0};
                SDL_CopyGPUTextureToTexture(copy, &spread_src, &spread_dst, mw, mh, 1, false);
            }
            copy.end();
        }

        // Pass 3: roughness filter into trace_target.
        {
            SDL_PushGPUFragmentUniformData(command, 0, uniforms.data(),
                                           static_cast<Uint32>(uniforms.size() * sizeof(float)));
            SDL_GPUColorTargetInfo color{};
            color.texture = trace_target;
            color.load_op = SDL_GPU_LOADOP_DONT_CARE;
            color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            color.store_op = SDL_GPU_STOREOP_STORE;
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass SSR filter");
            SDL_BindGPUGraphicsPipeline(pass, ssr.ssr_filter->pipeline.get());
            bind_named_fragment_samplers(
                pass, ssr.ssr_filter->fragment_slots,
                [&](std::string_view name) -> SDL_GPUTextureSamplerBinding {
                    if (name == "ssrDepth")
                        return {pyramid.source_depth, ssr.nearest_sampler.get()};
                    if (name == "ssrNormals")
                        return {normal_tex, ssr.nearest_sampler.get()};
                    if (name == "ssrRaw")
                        return {entry.resolve->raw.get(), ssr.trilinear_sampler.get()};
                    if (name == "ssrLobe")
                        return {entry.resolve->lobe.get(), ssr.nearest_sampler.get()};
                    if (name == "ssrReflectivity")
                        return {reflectivity_tex, ssr.nearest_sampler.get()};
                    if (name == "ssrEnvironment")
                        return {env_tex, ssr.trilinear_sampler.get()};
                    if (name == "ssrSpread")
                        return {entry.resolve->spread.get(), ssr.trilinear_sampler.get()};
                    throw std::runtime_error("Unexpected SSR filter slot: " + std::string(name));
                });
            count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
            pass.end();
        }
    }

    if (opts.reduced_enabled) {
        if (!ssr.ssr_upsample) {
            ssr.ssr_upsample = build_ssr_program(ssr.device, "ssr-upsample.vert",
                                                 "ssr-upsample.frag", std::span(&rgba16f, 1),
                                                 "SDL_CreateGPUGraphicsPipeline SSR upsample");
        }
        SDL_PushGPUFragmentUniformData(command, 0, uniforms.data(),
                                       static_cast<Uint32>(uniforms.size() * sizeof(float)));
        SDL_GPUColorTargetInfo color{};
        color.texture = output.color;
        color.load_op = SDL_GPU_LOADOP_DONT_CARE;
        color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
        color.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass SSR upsample");
        SDL_BindGPUGraphicsPipeline(pass, ssr.ssr_upsample->pipeline.get());
        bind_named_fragment_samplers(
            pass, ssr.ssr_upsample->fragment_slots,
            [&](std::string_view name) -> SDL_GPUTextureSamplerBinding {
                if (name == "ssrDepth")
                    return {pyramid.source_depth, ssr.nearest_sampler.get()};
                if (name == "ssrNormals")
                    return {normal_tex, ssr.nearest_sampler.get()};
                if (name == "ssrReflectivity")
                    return {reflectivity_tex, ssr.nearest_sampler.get()};
                if (name == "ssrReduced")
                    return {entry.reduced.get(), ssr.nearest_sampler.get()};
                if (name == "ssrEnvironment")
                    return {env_tex, ssr.trilinear_sampler.get()};
                throw std::runtime_error("Unexpected SSR upsample slot: " + std::string(name));
            });
        count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
        pass.end();
    }
}

void record_ssr_composite_task(GpuState& state, Engine& engine, TaskHandle handle,
                               SDL_GPUCommandBuffer* command, SDL_GPUTexture* color_tex,
                               std::uint32_t width, std::uint32_t height,
                               SDL_GPUTexture* specular_tex, SDL_GPUTexture* normal_tex,
                               SDL_GPUTexture* reflectivity_tex, SDL_GPUTexture* reflection_tex,
                               GpuTaskTimingSequence& timing_sequence) {
    const auto timed = sdl_timed_pass(command, timing_sequence.pass());
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    const SsrCompositeTaskOptions& opts = task.ssr_composite;
    const FrameTaskRecord& ssr_task = handle_at(engine.frame_tasks, opts.reflections_task);
    GpuSsrState& ssr = ensure_ssr_state(state);
    const SDL_GPUTextureFormat rgba16f = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    if (!ssr.ssr_composite) {
        ssr.ssr_composite = build_ssr_program(ssr.device, "ssr-composite.vert",
                                              "ssr-composite.frag", std::span(&rgba16f, 1),
                                              "SDL_CreateGPUGraphicsPipeline SSR composite");
    }
    const bool has_env = ssr_task.ssr.environment_cube.value != invalid_handle ||
                         (ssr_task.ssr.use_scene_environment && state.environment != nullptr);
    const auto uniforms =
        pack_ssr_composite_uniforms(engine, opts, ssr_task.ssr, width, height, has_env);
    SDL_PushGPUFragmentUniformData(command, 0, uniforms.data(),
                                   static_cast<Uint32>(uniforms.size() * sizeof(float)));
    const GpuRenderTarget& output = pal::resolve_gpu_target(
        engine, state.render_targets, opts.output_target, pal::task_target_user(task));
    SDL_GPUColorTargetInfo color{};
    color.texture = output.color;
    color.load_op = SDL_GPU_LOADOP_DONT_CARE;
    color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
    color.store_op = SDL_GPU_STOREOP_STORE;
    SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
    if (!pass)
        gpu_error("SDL_BeginGPURenderPass SSR composite");
    SDL_BindGPUGraphicsPipeline(pass, ssr.ssr_composite->pipeline.get());
    bind_named_fragment_samplers(pass, ssr.ssr_composite->fragment_slots,
                                 [&](std::string_view name) -> SDL_GPUTextureSamplerBinding {
                                     if (name == "compositeColor")
                                         return {color_tex, ssr.nearest_sampler.get()};
                                     if (name == "compositeSpecular")
                                         return {specular_tex, ssr.nearest_sampler.get()};
                                     if (name == "compositeNormals")
                                         return {normal_tex, ssr.nearest_sampler.get()};
                                     if (name == "compositeReflectivity")
                                         return {reflectivity_tex, ssr.nearest_sampler.get()};
                                     if (name == "compositeReflections")
                                         return {reflection_tex, ssr.nearest_sampler.get()};
                                     throw std::runtime_error("Unexpected SSR composite slot: " +
                                                              std::string(name));
                                 });
    count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
    pass.end();
}

void record_generate_mipmaps_task(GpuState& state, Engine& engine, TaskHandle handle,
                                  SDL_GPUCommandBuffer* command,
                                  GpuTaskTimingSequence& timing_sequence) {
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    const GpuRenderTarget& target = pal::resolve_gpu_target(
        engine, state.render_targets, task.generate_mipmaps.target, pal::task_target_user(task));
    if (!target.color || target.width == 0 || target.height == 0) {
        timing_sequence.passless();
        return;
    }
    const std::uint32_t mips = target.color_mips;
    if (mips <= 1u) {
        timing_sequence.passless();
        return;
    }
    const auto timed = sdl_timed_pass(command, timing_sequence.pass());
    GpuSsrState& ssr = ensure_ssr_state(state);
    const SDL_GPUTextureFormat fmt = target.color_format;
    auto tent_it = ssr.tent_single_by_format.find(static_cast<int>(fmt));
    if (tent_it == ssr.tent_single_by_format.end()) {
        tent_it = ssr.tent_single_by_format
                      .emplace(static_cast<int>(fmt),
                               build_ssr_program(ssr.device, "tent-mipmap.vert", "tent-mipmap.frag",
                                                 std::span(&fmt, 1),
                                                 "SDL_CreateGPUGraphicsPipeline tent mipmap"))
                      .first;
    }
    SDL_GPUGraphicsPipeline* const tent_single_pipeline = tent_it->second.pipeline.get();
    if (ssr.gen_mip_entries.size() <= handle.value)
        ssr.gen_mip_entries.resize(handle.value + 1u);
    auto& gm = ssr.gen_mip_entries[handle.value];
    if (gm.width != target.width || gm.height != target.height || gm.format != fmt ||
        gm.scratch.size() != mips - 1u) {
        gm.scratch.clear();
        gm.scratch.reserve(mips - 1u);
        for (std::uint32_t mip = 1; mip < mips; ++mip) {
            const std::uint32_t mw = (std::max)(1u, target.width >> mip);
            const std::uint32_t mh = (std::max)(1u, target.height >> mip);
            gm.scratch.push_back(make_2d_texture(
                ssr.device, fmt, SDL_GPU_TEXTUREUSAGE_COLOR_TARGET | SDL_GPU_TEXTUREUSAGE_SAMPLER,
                mw, mh, 1u, "SDL_CreateGPUTexture gen mipmap scratch"));
        }
        gm.width = target.width;
        gm.height = target.height;
        gm.format = fmt;
    }
    for (std::uint32_t mip = 1; mip < mips; ++mip) {
        const bool via_2x2 = avoid_1x1_mip(target.width, target.height, mip);
        SDL_GPUTexture* scratch_out = via_2x2 ? ssr.ensure_2x2_scratch(fmt, 0) : nullptr;
        SDL_GPUColorTargetInfo color{};
        color.texture = via_2x2 ? scratch_out : gm.scratch[mip - 1u].get();
        color.mip_level = 0;
        color.load_op = via_2x2 ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_DONT_CARE;
        color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
        color.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass generate mipmaps");
        if (via_2x2) {
            const SDL_GPUViewport viewport{0.0f, 0.0f, 1.0f, 1.0f, 0.0f, 1.0f};
            SDL_SetGPUViewport(pass, &viewport);
        }
        SDL_BindGPUGraphicsPipeline(pass, tent_single_pipeline);
        SDL_GPUTexture* const src_tex = mip == 1u ? target.color : gm.scratch[mip - 2u].get();
        SDL_GPUSampler* const src_sampler =
            mip == 1u ? ssr.bilinear_mip0_sampler.get() : ssr.bilinear_sampler.get();
        const SDL_GPUTextureSamplerBinding binding{src_tex, src_sampler};
        SDL_BindGPUFragmentSamplers(pass, 0, &binding, 1);
        count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
        pass.end();
    }
    {
        SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
        if (!copy)
            gpu_error("SDL_BeginGPUCopyPass generate mipmaps upload");
        for (std::uint32_t mip = 1; mip < mips; ++mip) {
            const std::uint32_t mw = (std::max)(1u, target.width >> mip);
            const std::uint32_t mh = (std::max)(1u, target.height >> mip);
            const bool via_2x2 = avoid_1x1_mip(target.width, target.height, mip);
            SDL_GPUTexture* const src_tex =
                via_2x2 ? ssr.ensure_2x2_scratch(fmt, 0) : gm.scratch[mip - 1u].get();
            const SDL_GPUTextureLocation src_loc{src_tex, 0, 0, 0, 0, 0};
            const SDL_GPUTextureLocation dst_loc{target.color, mip, 0, 0, 0, 0};
            SDL_CopyGPUTextureToTexture(copy, &src_loc, &dst_loc, mw, mh, 1, false);
        }
        copy.end();
    }
}
#endif

} // namespace sdl_scene
} // namespace bbl::pal

#endif
