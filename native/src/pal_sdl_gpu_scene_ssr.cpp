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
#include "pal_sdl_gpu_fullscreen.hpp"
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
    SsrDisabledClear disabled_clear{};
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

/** One fullscreen program of the state: where it lives and what it builds from. */
struct SsrProgramRecipe {
    std::optional<SdlSsrProgram> GpuSsrState::* slot;
    const char* vertex;
    const char* fragment;
    SDL_GPUTextureFormat format;
    std::size_t targets;
    const char* label;
};

#if BBLITE_HAS_DEPTH_PYRAMID
constexpr SsrProgramRecipe depth_pyramid_copy_program{
    &GpuSsrState::dp_copy,
    "depth-pyramid-copy.vert",
    "depth-pyramid-copy.frag",
    SDL_GPU_TEXTUREFORMAT_R32_FLOAT,
    1u,
    "SDL_CreateGPUGraphicsPipeline depth pyramid copy"};
constexpr SsrProgramRecipe depth_pyramid_min_program{
    &GpuSsrState::dp_reduce_min,
    "depth-pyramid-reduce-min.vert",
    "depth-pyramid-reduce-min.frag",
    SDL_GPU_TEXTUREFORMAT_R32_FLOAT,
    1u,
    "SDL_CreateGPUGraphicsPipeline depth pyramid min"};
constexpr SsrProgramRecipe depth_pyramid_max_program{
    &GpuSsrState::dp_reduce_max,
    "depth-pyramid-reduce-max.vert",
    "depth-pyramid-reduce-max.frag",
    SDL_GPU_TEXTUREFORMAT_R32_FLOAT,
    1u,
    "SDL_CreateGPUGraphicsPipeline depth pyramid max"};
constexpr SsrProgramRecipe depth_pyramid_nf_depth_program{
    &GpuSsrState::dp_reduce_nf_depth,
    "depth-pyramid-reduce-nf-depth.vert",
    "depth-pyramid-reduce-nf-depth.frag",
    SDL_GPU_TEXTUREFORMAT_R32G32_FLOAT,
    1u,
    "SDL_CreateGPUGraphicsPipeline depth pyramid nf depth"};
constexpr SsrProgramRecipe depth_pyramid_nf_program{
    &GpuSsrState::dp_reduce_nf,
    "depth-pyramid-reduce-nf.vert",
    "depth-pyramid-reduce-nf.frag",
    SDL_GPU_TEXTUREFORMAT_R32G32_FLOAT,
    1u,
    "SDL_CreateGPUGraphicsPipeline depth pyramid nf"};
#endif
#if BBLITE_HAS_SSR
constexpr SDL_GPUTextureFormat ssr_target_format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
constexpr SsrProgramRecipe ssr_trace_program{&GpuSsrState::ssr_trace,
                                             "ssr-trace.vert",
                                             "ssr-trace.frag",
                                             ssr_target_format,
                                             1u,
                                             "SDL_CreateGPUGraphicsPipeline SSR trace"};
constexpr SsrProgramRecipe ssr_resolve_program{&GpuSsrState::ssr_resolve,
                                               "ssr-trace.vert",
                                               "ssr-resolve.frag",
                                               ssr_target_format,
                                               3u,
                                               "SDL_CreateGPUGraphicsPipeline SSR resolve"};
constexpr SsrProgramRecipe tent_pair_program{&GpuSsrState::tent_pair,
                                             "tent-mipmap.vert",
                                             "tent-mipmap-pair.frag",
                                             ssr_target_format,
                                             2u,
                                             "SDL_CreateGPUGraphicsPipeline tent mipmap pair"};
constexpr SsrProgramRecipe ssr_filter_program{&GpuSsrState::ssr_filter,
                                              "ssr-filter.vert",
                                              "ssr-filter.frag",
                                              ssr_target_format,
                                              1u,
                                              "SDL_CreateGPUGraphicsPipeline SSR filter"};
constexpr SsrProgramRecipe ssr_upsample_program{&GpuSsrState::ssr_upsample,
                                                "ssr-upsample.vert",
                                                "ssr-upsample.frag",
                                                ssr_target_format,
                                                1u,
                                                "SDL_CreateGPUGraphicsPipeline SSR upsample"};
constexpr SsrProgramRecipe ssr_composite_program{&GpuSsrState::ssr_composite,
                                                 "ssr-composite.vert",
                                                 "ssr-composite.frag",
                                                 ssr_target_format,
                                                 1u,
                                                 "SDL_CreateGPUGraphicsPipeline SSR composite"};
#endif

#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_SSR
const SdlSsrProgram& ensure_ssr_program(GpuSsrState& ssr, const SsrProgramRecipe& recipe) {
    std::optional<SdlSsrProgram>& program = ssr.*recipe.slot;
    if (!program) {
        const std::vector<SDL_GPUTextureFormat> formats(recipe.targets, recipe.format);
        program =
            build_ssr_program(ssr.device, recipe.vertex, recipe.fragment, formats, recipe.label);
    }
    return *program;
}

constexpr SDL_GPUTextureUsageFlags sampled_target_usage =
    SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET;

/** One single-level target per mip after the first: a chain renders there, then copies back. */
std::vector<OwnedSdlTexture> make_mip_scratch(SDL_GPUDevice* device, SDL_GPUTextureFormat format,
                                              std::uint32_t width, std::uint32_t height,
                                              std::uint32_t mips, const char* label) {
    std::vector<OwnedSdlTexture> scratch;
    scratch.reserve(mips > 0u ? mips - 1u : 0u);
    for (std::uint32_t mip = 1; mip < mips; ++mip)
        scratch.push_back(make_2d_texture(device, format, sampled_target_usage, width >> mip,
                                          height >> mip, 1u, label));
    return scratch;
}

/** `entries[index]`, growing the list to hold it. */
template <class Entry> Entry& entry_at(std::vector<Entry>& entries, std::size_t index) {
    if (entries.size() <= index)
        entries.resize(index + 1u);
    return entries[index];
}
#endif

#if BBLITE_HAS_DEPTH_PYRAMID
SDL_GPUTextureFormat depth_pyramid_format(DepthPyramidReduce reduce) {
    return reduce == DepthPyramidReduce::nearest_farthest ? SDL_GPU_TEXTUREFORMAT_R32G32_FLOAT
                                                          : SDL_GPU_TEXTUREFORMAT_R32_FLOAT;
}

/** The pyramid of a `width` x `height` depth, with the textures its reduction needs. */
SdlDepthPyramidEntry& ensure_depth_pyramid(GpuSsrState& ssr, DepthPyramidHandle handle,
                                           DepthPyramidReduce reduce, std::uint32_t width,
                                           std::uint32_t height) {
    SdlDepthPyramidEntry& entry = entry_at(ssr.pyramids, handle.value);
    const std::uint32_t level_w = depth_pyramid_level_size(width, reduce);
    const std::uint32_t level_h = depth_pyramid_level_size(height, reduce);
    if (entry.texture && entry.level_width == level_w && entry.level_height == level_h &&
        entry.reduce == reduce)
        return entry;
    const std::uint32_t mips = ssr_mip_level_count(level_w, level_h);
    const SDL_GPUTextureFormat format = depth_pyramid_format(reduce);
    entry.texture = make_2d_texture(ssr.device, format, sampled_target_usage, level_w, level_h,
                                    mips, "SDL_CreateGPUTexture depth pyramid");
    entry.scratch_mips = make_mip_scratch(ssr.device, format, level_w, level_h, mips,
                                          "SDL_CreateGPUTexture depth pyramid scratch");
    entry.level_width = level_w;
    entry.level_height = level_h;
    entry.mip_count = mips;
    entry.reduce = reduce;
    return entry;
}
#endif

#if BBLITE_HAS_SSR
/**
 * The targets an SSR task traces through: the reduced one, and the roughness
 * resolve's, which it answers; null for a task that does not blur.
 */
const SdlSsrResolveBuffers* ensure_ssr_targets(GpuSsrState& ssr, SdlSsrTaskEntry& entry,
                                               const SsrTaskOptions& opts, std::uint32_t traced_w,
                                               std::uint32_t traced_h) {
    if (!opts.reduced_enabled) {
        entry.reduced.reset();
        entry.reduced_width = entry.reduced_height = 0;
    } else if (!entry.reduced || entry.reduced_width != traced_w ||
               entry.reduced_height != traced_h) {
        entry.reduced = make_2d_texture(ssr.device, ssr_target_format, sampled_target_usage,
                                        traced_w, traced_h, 1u, "SDL_CreateGPUTexture SSR reduced");
        entry.reduced_width = traced_w;
        entry.reduced_height = traced_h;
    }
    if (!ssr_blurs(opts)) {
        entry.resolve.reset();
        return nullptr;
    }
    if (entry.resolve && entry.resolve->width == traced_w && entry.resolve->height == traced_h)
        return &*entry.resolve;
    const std::uint32_t mips = ssr_mip_level_count(traced_w, traced_h);
    const auto target = [&](std::uint32_t levels, const char* label) {
        return make_2d_texture(ssr.device, ssr_target_format, sampled_target_usage, traced_w,
                               traced_h, levels, label);
    };
    SdlSsrResolveBuffers res;
    res.width = traced_w;
    res.height = traced_h;
    res.mip_count = mips;
    res.raw = target(mips, "SDL_CreateGPUTexture SSR raw");
    res.lobe = target(1u, "SDL_CreateGPUTexture SSR lobe");
    res.spread = target(mips, "SDL_CreateGPUTexture SSR spread");
    res.raw_scratch = make_mip_scratch(ssr.device, ssr_target_format, traced_w, traced_h, mips,
                                       "SDL_CreateGPUTexture SSR raw scratch");
    res.spread_scratch = make_mip_scratch(ssr.device, ssr_target_format, traced_w, traced_h, mips,
                                          "SDL_CreateGPUTexture SSR spread scratch");
    return &entry.resolve.emplace(std::move(res));
}

/** Tent downsampling into one `format` target. */
SdlSsrProgram build_tent_program(GpuSsrState& ssr, SDL_GPUTextureFormat format) {
    return build_ssr_program(ssr.device, "tent-mipmap.vert", "tent-mipmap.frag",
                             std::span(&format, 1), "SDL_CreateGPUGraphicsPipeline tent mipmap");
}

/** The scratch chain a mipmap generation of `target` renders through. */
GpuSsrState::SdlGenMipEntry& ensure_mipmap_scratch(GpuSsrState& ssr, std::size_t task,
                                                   const GpuRenderTarget& target) {
    GpuSsrState::SdlGenMipEntry& entry = entry_at(ssr.gen_mip_entries, task);
    if (entry.width == target.width && entry.height == target.height &&
        entry.format == target.color_format && entry.scratch.size() == target.color_mips - 1u)
        return entry;
    entry.scratch = make_mip_scratch(ssr.device, target.color_format, target.width, target.height,
                                     target.color_mips, "SDL_CreateGPUTexture gen mipmap scratch");
    entry.width = target.width;
    entry.height = target.height;
    entry.format = target.color_format;
    return entry;
}
#endif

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
            const auto params =
                pack_prefilter_cube_params(size, source.mip_count, mip, record.gamma_space, face);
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
            if (ssr_blurs(task.ssr))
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
            render_target_allocated(engine.render_targets[task.generate_mipmaps.target.value])) {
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
#if BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_SSR
    const auto prewarm = [&](bool needed, const SsrProgramRecipe& recipe) {
        if (needed && !(ssr.*recipe.slot))
            jobs.emplace_back(
                [&ssr, &recipe] { static_cast<void>(ensure_ssr_program(ssr, recipe)); });
    };
#endif
#if BBLITE_HAS_DEPTH_PYRAMID
    prewarm(need_dp_copy, depth_pyramid_copy_program);
    prewarm(need_dp_min, depth_pyramid_min_program);
    prewarm(need_dp_max, depth_pyramid_max_program);
    prewarm(need_dp_nf, depth_pyramid_nf_depth_program);
    prewarm(need_dp_nf, depth_pyramid_nf_program);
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
    prewarm(need_ssr_trace, ssr_trace_program);
    prewarm(need_ssr_blur, ssr_resolve_program);
    prewarm(need_ssr_blur, tent_pair_program);
    prewarm(need_ssr_blur, ssr_filter_program);
    prewarm(need_ssr_upsample, ssr_upsample_program);
    prewarm(need_ssr_composite, ssr_composite_program);
    for (const SDL_GPUTextureFormat fmt : need_tent_formats) {
        const auto [it, inserted] =
            ssr.tent_single_by_format.emplace(static_cast<int>(fmt), SdlSsrProgram{});
        if (!inserted && it->second.pipeline)
            continue;
        SdlSsrProgram* slot = &it->second;
        jobs.emplace_back([&ssr, slot, fmt] { *slot = build_tent_program(ssr, fmt); });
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
        if (task.kind == FrameTaskKind::depth_pyramid && task.depth_pyramid.source &&
            task.depth_pyramid.pyramid.value < engine.depth_pyramids.size()) {
            std::uint32_t src_w = fg_width;
            std::uint32_t src_h = fg_height;
            if (task.depth_pyramid.source->source == RenderTextureSource::render_target) {
                const RenderTargetHandle th = task.depth_pyramid.source->target;
                if (th.value >= engine.render_targets.size() ||
                    th.value >= state.render_targets.size() ||
                    !render_target_allocated(engine.render_targets[th.value]))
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
            static_cast<void>(ensure_depth_pyramid(
                ensure_ssr_state(state), task.depth_pyramid.pyramid, record.reduce, src_w, src_h));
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
                    !render_target_allocated(engine.render_targets[th.value]))
                    continue;
                const GpuRenderTarget& rt = pal::resolve_gpu_target(
                    engine, state.render_targets, th, pal::task_target_user(task));
                sw = rt.width;
                sh = rt.height;
            }
            if (sw == 0u || sh == 0u)
                continue;
            GpuSsrState& ssr = ensure_ssr_state(state);
            const auto [traced_w, traced_h] = ssr_traced_extent(opts, sw, sh);
            ensure_ssr_targets(ssr, entry_at(ssr.tasks, task_idx), opts, traced_w, traced_h);
            const SsrEnvironment environment = ssr_environment(opts, state.environment != nullptr);
            if (environment == SsrEnvironment::cube)
                static_cast<void>(ensure_cube_texture(ssr, engine, opts.environment_cube));
            else if (environment == SsrEnvironment::none)
                static_cast<void>(ensure_empty_cube(ssr));
            continue;
        }
        if (task.kind == FrameTaskKind::generate_mipmaps &&
            task.generate_mipmaps.target.value < engine.render_targets.size() &&
            task.generate_mipmaps.target.value < state.render_targets.size() &&
            render_target_allocated(engine.render_targets[task.generate_mipmaps.target.value])) {
            const GpuRenderTarget& target =
                pal::resolve_gpu_target(engine, state.render_targets, task.generate_mipmaps.target,
                                        pal::task_target_user(task));
            if (!target.color || target.width == 0u || target.height == 0u ||
                target.color_mips <= 1u)
                continue;
            static_cast<void>(ensure_mipmap_scratch(ensure_ssr_state(state), task_idx, target));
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
    const std::uint32_t src_w = (std::max)(1u, width);
    const std::uint32_t src_h = (std::max)(1u, height);
    SdlDepthPyramidEntry& entry =
        ensure_depth_pyramid(ssr, task.depth_pyramid.pyramid, record.reduce, src_w, src_h);
    const std::uint32_t level_w = entry.level_width;
    const std::uint32_t level_h = entry.level_height;
    const std::uint32_t mips = entry.mip_count;
    const SDL_GPUTextureFormat fmt = depth_pyramid_format(record.reduce);
    entry.width = src_w;
    entry.height = src_h;
    entry.source_depth = depth_texture;
    record.width = src_w;
    record.height = src_h;

    const bool pair = record.reduce == DepthPyramidReduce::nearest_farthest;
    const SdlSsrProgram& first_program =
        ensure_ssr_program(ssr, pair ? depth_pyramid_nf_depth_program : depth_pyramid_copy_program);
    const SdlSsrProgram& reduce_program = ensure_ssr_program(
        ssr, pair                                       ? depth_pyramid_nf_program
             : record.reduce == DepthPyramidReduce::min ? depth_pyramid_min_program
                                                        : depth_pyramid_max_program);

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
    SdlSsrTaskEntry& entry = entry_at(ssr.tasks, handle.value);

    const GpuRenderTarget& output = pal::resolve_gpu_target(
        engine, state.render_targets, opts.output_target, pal::task_target_user(task));
    if (!opts.enabled) {
        if (entry.disabled_clear.takes(output.allocation)) {
            const auto timed = sdl_timed_pass(command, timing_sequence.pass());
            SDL_GPUColorTargetInfo clear_color{};
            clear_color.texture = output.color;
            clear_color.load_op = SDL_GPU_LOADOP_CLEAR;
            clear_color.clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            clear_color.store_op = SDL_GPU_STOREOP_STORE;
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, &clear_color, 1, nullptr)};
            pass.end();
        } else {
            timing_sequence.passless();
        }
        return;
    }
    entry.disabled_clear.cleared.reset();
    const auto timed = sdl_timed_pass(command, timing_sequence.pass());

    if (opts.depth_pyramid.value >= ssr.pyramids.size() ||
        !ssr.pyramids[opts.depth_pyramid.value].texture ||
        !ssr.pyramids[opts.depth_pyramid.value].source_depth) {
        throw std::runtime_error("SSR depth pyramid has not been built before SSR task.");
    }
    const SdlDepthPyramidEntry& pyramid = ssr.pyramids[opts.depth_pyramid.value];

    const std::uint32_t width = (std::max)(1u, source_width);
    const std::uint32_t height = (std::max)(1u, source_height);
    const SsrEnvironment environment = ssr_environment(opts, state.environment != nullptr);
    const upstream::SsrFrame frame =
        ssr_frame(engine, task, width, height, source_mips, environment);
    const std::uint32_t traced_w = frame.traced_width;
    const std::uint32_t traced_h = frame.traced_height;
    const SdlSsrResolveBuffers* const blurred =
        ensure_ssr_targets(ssr, entry, opts, traced_w, traced_h);

    SDL_GPUTexture* env_tex = nullptr;
    if (environment == SsrEnvironment::cube)
        env_tex = ensure_cube_texture(ssr, engine, opts.environment_cube).texture.get();
    else if (environment == SsrEnvironment::scene)
        env_tex = state.environment;
    else
        env_tex = ensure_empty_cube(ssr);

    const SDL_GPUTextureFormat rgba16f = ssr_target_format;
    const bool mipmapped = source_mips > 1u;
    const auto uniforms = pack_ssr_uniforms(opts, frame);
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

    if (!blurred) {
        const SdlSsrProgram& trace = ensure_ssr_program(ssr, ssr_trace_program);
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
        SDL_BindGPUGraphicsPipeline(pass, trace.pipeline.get());
        bind_named_fragment_samplers(pass, trace.fragment_slots, resolve_trace_binding);
        count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
        pass.end();
    } else {
        const SdlSsrProgram& resolve = ensure_ssr_program(ssr, ssr_resolve_program);
        const SdlSsrProgram& tent_pair = ensure_ssr_program(ssr, tent_pair_program);
        const SdlSsrProgram& filter = ensure_ssr_program(ssr, ssr_filter_program);

        // Pass 1: 3-MRT resolve (raw, lobe cleared to (-1,0,0,0), spread).
        {
            SDL_PushGPUFragmentUniformData(command, 0, uniforms.data(),
                                           static_cast<Uint32>(uniforms.size() * sizeof(float)));
            std::array<SDL_GPUColorTargetInfo, 3> colors{};
            colors[0].texture = blurred->raw.get();
            colors[0].mip_level = 0;
            colors[0].load_op = SDL_GPU_LOADOP_DONT_CARE;
            colors[0].clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            colors[0].store_op = SDL_GPU_STOREOP_STORE;
            colors[1].texture = blurred->lobe.get();
            colors[1].mip_level = 0;
            colors[1].load_op = SDL_GPU_LOADOP_DONT_CARE;
            colors[1].clear_color = SDL_FColor{-1.0f, 0.0f, 0.0f, 0.0f};
            colors[1].store_op = SDL_GPU_STOREOP_STORE;
            colors[2].texture = blurred->spread.get();
            colors[2].mip_level = 0;
            colors[2].load_op = SDL_GPU_LOADOP_DONT_CARE;
            colors[2].clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            colors[2].store_op = SDL_GPU_STOREOP_STORE;
            SdlRenderPass pass{SDL_BeginGPURenderPass(command, colors.data(), 3, nullptr)};
            if (!pass)
                gpu_error("SDL_BeginGPURenderPass SSR resolve");
            SDL_BindGPUGraphicsPipeline(pass, resolve.pipeline.get());
            bind_named_fragment_samplers(pass, resolve.fragment_slots, resolve_trace_binding);
            count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
            pass.end();
        }

        // Pass 2: paired tent mipmap chain for raw + spread. Render mip 1
        // reading directly from target mip 0 (clamped to max_lod = 0) and mip
        // k >= 2 reading from scratch[k - 2] into scratch[k - 1], then upload
        // all generated mips in one batched copy pass.
        for (std::uint32_t mip = 1; mip < blurred->mip_count; ++mip) {
            const bool via_2x2 = avoid_1x1_mip(traced_w, traced_h, mip);
            SDL_GPUTexture* scratch_raw = via_2x2 ? ssr.ensure_2x2_scratch(rgba16f, 0) : nullptr;
            SDL_GPUTexture* scratch_spread = via_2x2 ? ssr.ensure_2x2_scratch(rgba16f, 1) : nullptr;
            std::array<SDL_GPUColorTargetInfo, 2> colors{};
            colors[0].texture = via_2x2 ? scratch_raw : blurred->raw_scratch[mip - 1u].get();
            colors[0].mip_level = 0;
            colors[0].load_op = via_2x2 ? SDL_GPU_LOADOP_CLEAR : SDL_GPU_LOADOP_DONT_CARE;
            colors[0].clear_color = SDL_FColor{0.0f, 0.0f, 0.0f, 0.0f};
            colors[0].store_op = SDL_GPU_STOREOP_STORE;
            colors[1].texture = via_2x2 ? scratch_spread : blurred->spread_scratch[mip - 1u].get();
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
            SDL_BindGPUGraphicsPipeline(pass, tent_pair.pipeline.get());
            SDL_GPUTexture* const src_raw =
                mip == 1u ? blurred->raw.get() : blurred->raw_scratch[mip - 2u].get();
            SDL_GPUTexture* const src_spread =
                mip == 1u ? blurred->spread.get() : blurred->spread_scratch[mip - 2u].get();
            SDL_GPUSampler* const src_sampler =
                mip == 1u ? ssr.bilinear_mip0_sampler.get() : ssr.bilinear_sampler.get();
            bind_named_fragment_samplers(
                pass, tent_pair.fragment_slots,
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
        if (blurred->mip_count > 1u) {
            SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
            if (!copy)
                gpu_error("SDL_BeginGPUCopyPass SSR tent pair upload");
            for (std::uint32_t mip = 1; mip < blurred->mip_count; ++mip) {
                const std::uint32_t mw = (std::max)(1u, traced_w >> mip);
                const std::uint32_t mh = (std::max)(1u, traced_h >> mip);
                const bool via_2x2 = avoid_1x1_mip(traced_w, traced_h, mip);
                SDL_GPUTexture* const src_raw = via_2x2 ? ssr.ensure_2x2_scratch(rgba16f, 0)
                                                        : blurred->raw_scratch[mip - 1u].get();
                SDL_GPUTexture* const src_spread = via_2x2
                                                       ? ssr.ensure_2x2_scratch(rgba16f, 1)
                                                       : blurred->spread_scratch[mip - 1u].get();
                const SDL_GPUTextureLocation raw_src{src_raw, 0, 0, 0, 0, 0};
                const SDL_GPUTextureLocation raw_dst{blurred->raw.get(), mip, 0, 0, 0, 0};
                SDL_CopyGPUTextureToTexture(copy, &raw_src, &raw_dst, mw, mh, 1, false);
                const SDL_GPUTextureLocation spread_src{src_spread, 0, 0, 0, 0, 0};
                const SDL_GPUTextureLocation spread_dst{blurred->spread.get(), mip, 0, 0, 0, 0};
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
            SDL_BindGPUGraphicsPipeline(pass, filter.pipeline.get());
            bind_named_fragment_samplers(
                pass, filter.fragment_slots,
                [&](std::string_view name) -> SDL_GPUTextureSamplerBinding {
                    if (name == "ssrDepth")
                        return {pyramid.source_depth, ssr.nearest_sampler.get()};
                    if (name == "ssrNormals")
                        return {normal_tex, ssr.nearest_sampler.get()};
                    if (name == "ssrRaw")
                        return {blurred->raw.get(), ssr.trilinear_sampler.get()};
                    if (name == "ssrLobe")
                        return {blurred->lobe.get(), ssr.nearest_sampler.get()};
                    if (name == "ssrReflectivity")
                        return {reflectivity_tex, ssr.nearest_sampler.get()};
                    if (name == "ssrEnvironment")
                        return {env_tex, ssr.trilinear_sampler.get()};
                    if (name == "ssrSpread")
                        return {blurred->spread.get(), ssr.trilinear_sampler.get()};
                    throw std::runtime_error("Unexpected SSR filter slot: " + std::string(name));
                });
            count_gpu_draw(SDL_DrawGPUPrimitives, pass, 3, 1, 0, 0);
            pass.end();
        }
    }

    if (opts.reduced_enabled) {
        const SdlSsrProgram& upsample = ensure_ssr_program(ssr, ssr_upsample_program);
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
        SDL_BindGPUGraphicsPipeline(pass, upsample.pipeline.get());
        bind_named_fragment_samplers(
            pass, upsample.fragment_slots,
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
    const SdlSsrProgram& composite = ensure_ssr_program(ssr, ssr_composite_program);
    const auto uniforms = pack_ssr_composite_uniforms(
        opts, ssr_task.ssr,
        ssr_frame(engine, ssr_task, width, height, 1u,
                  ssr_environment(ssr_task.ssr, state.environment != nullptr)));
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
    SDL_BindGPUGraphicsPipeline(pass, composite.pipeline.get());
    bind_named_fragment_samplers(
        pass, composite.fragment_slots, [&](std::string_view name) -> SDL_GPUTextureSamplerBinding {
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
            throw std::runtime_error("Unexpected SSR composite slot: " + std::string(name));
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
        tent_it =
            ssr.tent_single_by_format.emplace(static_cast<int>(fmt), build_tent_program(ssr, fmt))
                .first;
    }
    SDL_GPUGraphicsPipeline* const tent_single_pipeline = tent_it->second.pipeline.get();
    const GpuSsrState::SdlGenMipEntry& gm = ensure_mipmap_scratch(ssr, handle.value, target);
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
