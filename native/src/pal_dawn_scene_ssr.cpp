// Dawn depth pyramid, prefiltered cube texture, screen-space reflection,
// SSR PBR composite, and tent mipmap passes. SDL_GPU's twin is
// pal_sdl_gpu_scene_ssr.cpp; backend-neutral UBO packing lives in pal_gpu_ssr.hpp.
#include <bblite/features/has_depth_pyramid.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_prefilter_cube.hpp>
#include <bblite/features/has_ssr.hpp>

#if BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER &&                                                  \
    (BBLITE_HAS_DEPTH_PYRAMID || BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR)

#include "pal_dawn_gpu_timestamp.hpp"
#include "pal_dawn_pinned_program.hpp"
#include "pal_dawn_scene.hpp"
#include "pal_gpu_ssr.hpp"

#include <algorithm>
#include <array>
#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::pal {
inline namespace dawn_scene {

namespace {

struct DawnSsrProgram {
    DawnShaderModule module{};
    DawnBindGroupLayout group_layout{};
    DawnPipelineLayout pipeline_layout{};
    DawnRenderPipeline pipeline{};
};

struct DawnCubeEntry {
    DawnTexture texture{};
    DawnTextureView cube_view{};
    std::uint32_t size = 0;
    std::uint32_t mip_count = 1;
};

struct DawnDepthPyramidEntry {
    DawnTexture texture{};
    DawnTextureView full_view{};
    std::vector<DawnTextureView> mip_views{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t level_width = 0;
    std::uint32_t level_height = 0;
    std::uint32_t mip_count = 0;
    DepthPyramidReduce reduce = DepthPyramidReduce::max;
    WGPUTextureView source_depth = nullptr;
};

struct DawnSsrResolveBuffers {
    DawnTexture raw{};
    DawnTextureView raw_full{};
    std::vector<DawnTextureView> raw_mips{};
    DawnTexture lobe{};
    DawnTextureView lobe_view{};
    DawnTexture spread{};
    DawnTextureView spread_full{};
    std::vector<DawnTextureView> spread_mips{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t mip_count = 0;
};

struct DawnSsrTaskEntry {
    // The task's own block, a reflection task's or a composite's: a queue
    // write lands before the whole command buffer runs, so two tasks of a
    // frame cannot share one.
    DawnBuffer uniform{};
    std::optional<DawnSsrResolveBuffers> resolve{};
    DawnTexture reduced{};
    DawnTextureView reduced_view{};
    std::uint32_t reduced_width = 0;
    std::uint32_t reduced_height = 0;
    bool disabled_cleared = false;
};

DawnSampler make_dawn_sampler(WGPUDevice device, WGPUFilterMode filter,
                              WGPUMipmapFilterMode mipmap) {
    WGPUSamplerDescriptor desc = WGPU_SAMPLER_DESCRIPTOR_INIT;
    desc.magFilter = filter;
    desc.minFilter = filter;
    desc.mipmapFilter = mipmap;
    desc.addressModeU = WGPUAddressMode_ClampToEdge;
    desc.addressModeV = WGPUAddressMode_ClampToEdge;
    desc.addressModeW = WGPUAddressMode_ClampToEdge;
    desc.lodMinClamp = 0.0f;
    desc.lodMaxClamp = 32.0f;
    return DawnSampler{
        require_dawn_resource(wgpuDeviceCreateSampler(device, &desc), "SSR sampler")};
}

DawnTexture make_dawn_2d_texture(WGPUDevice device, WGPUTextureFormat format,
                                 WGPUTextureUsage usage, std::uint32_t width, std::uint32_t height,
                                 std::uint32_t levels, const char* label) {
    WGPUTextureDescriptor desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    desc.usage = usage;
    desc.size = {(std::max)(1u, width), (std::max)(1u, height), 1u};
    desc.format = format;
    desc.mipLevelCount = (std::max)(1u, levels);
    return DawnTexture{require_dawn_resource(wgpuDeviceCreateTexture(device, &desc), label)};
}

DawnTextureView make_dawn_mip_view(WGPUTexture texture, std::uint32_t base_mip,
                                   std::uint32_t mip_count, const char* label) {
    WGPUTextureViewDescriptor desc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    desc.dimension = WGPUTextureViewDimension_2D;
    desc.baseMipLevel = base_mip;
    desc.mipLevelCount = mip_count;
    return DawnTextureView{create_dawn_texture_view(texture, &desc, label)};
}

DawnBindGroupLayout make_bgl(WGPUDevice device, std::span<const WGPUBindGroupLayoutEntry> entries,
                             const char* label) {
    WGPUBindGroupLayoutDescriptor desc = WGPU_BIND_GROUP_LAYOUT_DESCRIPTOR_INIT;
    desc.entryCount = entries.size();
    desc.entries = entries.data();
    return DawnBindGroupLayout{
        require_dawn_resource(wgpuDeviceCreateBindGroupLayout(device, &desc), label)};
}

DawnBindGroup make_bg(WGPUDevice device, WGPUBindGroupLayout layout,
                      std::span<const WGPUBindGroupEntry> entries, const char* label) {
    WGPUBindGroupDescriptor desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    desc.layout = layout;
    desc.entryCount = entries.size();
    desc.entries = entries.data();
    return DawnBindGroup{require_dawn_resource(wgpuDeviceCreateBindGroup(device, &desc), label)};
}

WGPUBindGroupLayoutEntry bgl_uniform(std::uint32_t binding, WGPUShaderStage vis) {
    WGPUBindGroupLayoutEntry e = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
    e.binding = binding;
    e.visibility = vis;
    e.buffer.type = WGPUBufferBindingType_Uniform;
    return e;
}

WGPUBindGroupLayoutEntry bgl_texture(std::uint32_t binding, WGPUShaderStage vis,
                                     WGPUTextureSampleType sample_type,
                                     WGPUTextureViewDimension dim = WGPUTextureViewDimension_2D) {
    WGPUBindGroupLayoutEntry e = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
    e.binding = binding;
    e.visibility = vis;
    e.texture.sampleType = sample_type;
    e.texture.viewDimension = dim;
    return e;
}

WGPUBindGroupLayoutEntry bgl_sampler(std::uint32_t binding, WGPUShaderStage vis,
                                     WGPUSamplerBindingType type) {
    WGPUBindGroupLayoutEntry e = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
    e.binding = binding;
    e.visibility = vis;
    e.sampler.type = type;
    return e;
}

DawnSsrProgram build_dawn_ssr_program(WGPUDevice device, const std::string& frag_stem,
                                      std::string_view vertex_entry,
                                      std::string_view fragment_entry,
                                      std::span<const WGPUBindGroupLayoutEntry> bgl_entries,
                                      std::span<const WGPUTextureFormat> formats,
                                      const char* label) {
    DawnSsrProgram program;
    program.module = DawnShaderModule{bbl::pal::load_wgsl_module(device, frag_stem)};
    program.group_layout = make_bgl(device, bgl_entries, label);
    program.pipeline_layout =
        create_dawn_pinned_pipeline_layout(device, program.group_layout, label);
    program.pipeline =
        create_dawn_fullscreen_pipeline(device, program.pipeline_layout, program.module,
                                        vertex_entry, fragment_entry, {}, formats, label);
    return program;
}

void draw_fullscreen(WGPUCommandEncoder encoder,
                     std::span<const WGPURenderPassColorAttachment> attachments,
                     WGPURenderPipeline pipeline, WGPUBindGroup group,
                     GpuTaskTimingSequence& timing_sequence) {
    WGPURenderPassDescriptor desc = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
    desc.colorAttachmentCount = attachments.size();
    desc.colorAttachments = attachments.data();
    const DawnPassTimestamps timestamps{timing_sequence.pass()};
    desc.timestampWrites = timestamps.get();
    DawnRenderPass pass{wgpuCommandEncoderBeginRenderPass(encoder, &desc)};
    wgpuRenderPassEncoderSetPipeline(pass, pipeline);
    wgpuRenderPassEncoderSetBindGroup(pass, 0, group, 0, nullptr);
    count_gpu_draw(wgpuRenderPassEncoderDraw, pass, 3, 1, 0, 0);
    wgpuRenderPassEncoderEnd(pass);
}

WGPURenderPassColorAttachment clear_attachment(WGPUTextureView view, double r = 0.0) {
    WGPURenderPassColorAttachment att = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
    att.view = view;
    att.loadOp = WGPULoadOp_Clear;
    att.storeOp = WGPUStoreOp_Store;
    att.clearValue = {r, 0.0, 0.0, 0.0};
    return att;
}

} // namespace

struct DawnSsrState {
    WGPUDevice device = nullptr;
    WGPUQueue queue = nullptr;
    DawnSampler nearest_sampler{};
    DawnSampler bilinear_sampler{};
    DawnSampler trilinear_sampler{};

#if BBLITE_HAS_DEPTH_PYRAMID
    std::optional<DawnSsrProgram> dp_copy{};
    std::optional<DawnSsrProgram> dp_reduce_min{};
    std::optional<DawnSsrProgram> dp_reduce_max{};
    std::optional<DawnSsrProgram> dp_reduce_nf_depth{};
    std::optional<DawnSsrProgram> dp_reduce_nf{};
    std::vector<DawnDepthPyramidEntry> pyramids{};
#endif

#if BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
    DawnBindGroupLayout prefilter_bgl{};
    DawnPipelineLayout prefilter_pl{};
    DawnOwnedComputePipeline prefilter_pipeline{};
    std::vector<std::optional<DawnCubeEntry>> cubes{};
    DawnTexture empty_cube{};
    DawnTextureView empty_cube_view{};
#endif

#if BBLITE_HAS_SSR
    std::optional<DawnSsrProgram> ssr_trace_mip{};
    std::optional<DawnSsrProgram> ssr_trace_nomip{};
    std::optional<DawnSsrProgram> ssr_resolve_mip{};
    std::optional<DawnSsrProgram> ssr_resolve_nomip{};
    std::optional<DawnSsrProgram> ssr_filter{};
    std::optional<DawnSsrProgram> ssr_upsample{};
    std::optional<DawnSsrProgram> ssr_composite{};
    // The one-chain downsampling program, by the chain's format.
    std::map<WGPUTextureFormat, DawnSsrProgram> tent_single_by_format{};
    std::optional<DawnSsrProgram> tent_pair{};
    std::vector<DawnSsrTaskEntry> tasks{};
#endif

    DawnSsrState(WGPUDevice dev, WGPUQueue q) : device(dev), queue(q) {
        nearest_sampler =
            make_dawn_sampler(dev, WGPUFilterMode_Nearest, WGPUMipmapFilterMode_Nearest);
        bilinear_sampler =
            make_dawn_sampler(dev, WGPUFilterMode_Linear, WGPUMipmapFilterMode_Nearest);
        trilinear_sampler =
            make_dawn_sampler(dev, WGPUFilterMode_Linear, WGPUMipmapFilterMode_Linear);
    }
};

namespace {

DawnSsrState& ensure_dawn_ssr_state(DawnState& state) {
    if (!state.ssr)
        state.ssr = std::make_shared<DawnSsrState>(state.device, state.queue);
    return *state.ssr;
}

#if BBLITE_HAS_PREFILTER_CUBE || BBLITE_HAS_SSR
WGPUTextureView ensure_empty_cube_view(DawnSsrState& ssr) {
    if (ssr.empty_cube_view)
        return ssr.empty_cube_view;
    WGPUTextureDescriptor desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    desc.usage = WGPUTextureUsage_TextureBinding;
    desc.size = {1u, 1u, 6u};
    desc.format = WGPUTextureFormat_RGBA16Float;
    desc.mipLevelCount = 1u;
    ssr.empty_cube = DawnTexture{
        require_dawn_resource(wgpuDeviceCreateTexture(ssr.device, &desc), "SSR empty cube")};
    WGPUTextureViewDescriptor vdesc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    vdesc.dimension = WGPUTextureViewDimension_Cube;
    vdesc.arrayLayerCount = 6u;
    ssr.empty_cube_view =
        DawnTextureView{create_dawn_texture_view(ssr.empty_cube, &vdesc, "SSR empty cube view")};
    return ssr.empty_cube_view;
}

const DawnCubeEntry& ensure_dawn_cube_texture(DawnState& state, DawnSsrState& ssr,
                                              const Engine& engine, CubeTextureHandle handle) {
    const CubeTextureRecord& record = handle_at(engine.cube_textures, handle);
    if (ssr.cubes.size() <= handle.value)
        ssr.cubes.resize(handle.value + 1u);
    if (ssr.cubes[handle.value])
        return *ssr.cubes[handle.value];

    if (!record.prefiltered) {
        std::uint32_t size = 1u;
        const std::array<TextureData, 6> faces = load_cube_texture_faces(record.face_paths, size);
        DawnCubeEntry entry;
        entry.texture = DawnTexture{upload_reflection_cube(state, faces)};
        WGPUTextureViewDescriptor vdesc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
        vdesc.dimension = WGPUTextureViewDimension_Cube;
        vdesc.arrayLayerCount = 6u;
        entry.cube_view =
            DawnTextureView{create_dawn_texture_view(entry.texture, &vdesc, "SSR source cube")};
        entry.size = size;
        entry.mip_count = ssr_mip_level_count(size, size);
        ssr.cubes[handle.value] = std::move(entry);
        return *ssr.cubes[handle.value];
    }

#if BBLITE_HAS_PREFILTER_CUBE
    const DawnCubeEntry& source = ensure_dawn_cube_texture(state, ssr, engine, record.source_cube);
    const std::uint32_t size = source.size;
    const std::uint32_t mips = ssr_mip_level_count(size, size);
    if (!ssr.prefilter_pipeline) {
        WGPUBindGroupLayoutEntry storage = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
        storage.binding = 2;
        storage.visibility = WGPUShaderStage_Compute;
        storage.storageTexture.access = WGPUStorageTextureAccess_WriteOnly;
        storage.storageTexture.format = WGPUTextureFormat_RGBA16Float;
        storage.storageTexture.viewDimension = WGPUTextureViewDimension_2DArray;
        const std::array<WGPUBindGroupLayoutEntry, 4> bgl_entries{
            bgl_texture(0, WGPUShaderStage_Compute, WGPUTextureSampleType_Float,
                        WGPUTextureViewDimension_Cube),
            bgl_sampler(1, WGPUShaderStage_Compute, WGPUSamplerBindingType_Filtering),
            storage,
            bgl_uniform(3, WGPUShaderStage_Compute),
        };
        ssr.prefilter_bgl = make_bgl(ssr.device, bgl_entries, "prefilter cube bgl");
        ssr.prefilter_pl =
            create_dawn_pinned_pipeline_layout(ssr.device, ssr.prefilter_bgl, "prefilter cube pl");
        DawnShaderModule module{bbl::pal::load_wgsl_module(ssr.device, "prefilter-cube.comp")};
        WGPUComputePipelineDescriptor cp = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
        cp.layout = ssr.prefilter_pl;
        cp.compute.module = module;
        cp.compute.entryPoint = string_view("prefilterMain");
        ssr.prefilter_pipeline = DawnOwnedComputePipeline{require_dawn_resource(
            wgpuDeviceCreateComputePipeline(ssr.device, &cp), "prefilter cube compute pipeline")};
    }

    WGPUTextureDescriptor dest_desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    dest_desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_StorageBinding |
                      WGPUTextureUsage_CopyDst;
    dest_desc.size = {size, size, 6u};
    dest_desc.format = WGPUTextureFormat_RGBA16Float;
    dest_desc.mipLevelCount = mips;
    DawnTexture dest{
        require_dawn_resource(wgpuDeviceCreateTexture(ssr.device, &dest_desc), "prefiltered cube")};

    DawnCommandEncoder encoder{wgpuDeviceCreateCommandEncoder(ssr.device, nullptr)};
    std::vector<DawnBuffer> param_buffers;
    param_buffers.reserve(mips);
    for (std::uint32_t mip = 0; mip < mips; ++mip) {
        const std::uint32_t mip_size = (std::max)(1u, size >> mip);
        const auto params =
            pack_prefilter_cube_params(mip_size, size, source.mip_count, mip, record.gamma_space);
        WGPUBufferDescriptor bdesc = WGPU_BUFFER_DESCRIPTOR_INIT;
        bdesc.size = params.size() * sizeof(float);
        bdesc.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        DawnBuffer ubo{
            require_dawn_resource(wgpuDeviceCreateBuffer(ssr.device, &bdesc), "prefilter ubo")};
        DawnGpuDevice{ssr.queue}.write_buffer(ubo, 0, params.data(), bdesc.size);

        WGPUTextureViewDescriptor arr_view_desc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
        arr_view_desc.dimension = WGPUTextureViewDimension_2DArray;
        arr_view_desc.baseMipLevel = mip;
        arr_view_desc.mipLevelCount = 1u;
        arr_view_desc.arrayLayerCount = 6u;
        DawnTextureView arr_view{
            create_dawn_texture_view(dest, &arr_view_desc, "prefilter storage mip")};

        const std::array<WGPUBindGroupEntry, 4> bg_entries{
            dawn_texture_view_entry(0, source.cube_view),
            dawn_sampler_entry(1, ssr.trilinear_sampler),
            dawn_texture_view_entry(2, arr_view),
            dawn_buffer_entry(3, ubo, bdesc.size),
        };
        DawnBindGroup bg = make_bg(ssr.device, ssr.prefilter_bgl, bg_entries, "prefilter bg");
        DawnComputePass pass{wgpuCommandEncoderBeginComputePass(encoder, nullptr)};
        wgpuComputePassEncoderSetPipeline(pass, ssr.prefilter_pipeline);
        wgpuComputePassEncoderSetBindGroup(pass, 0, bg, 0, nullptr);
        wgpuComputePassEncoderDispatchWorkgroups(pass, (mip_size + 7u) / 8u, (mip_size + 7u) / 8u,
                                                 6u);
        wgpuComputePassEncoderEnd(pass);
        param_buffers.push_back(std::move(ubo));
    }
    DawnCommandBuffer cmd{wgpuCommandEncoderFinish(encoder, nullptr)};
    submit_dawn_command(ssr.queue, cmd);

    DawnCubeEntry entry;
    WGPUTextureViewDescriptor cube_vdesc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    cube_vdesc.dimension = WGPUTextureViewDimension_Cube;
    cube_vdesc.arrayLayerCount = 6u;
    entry.cube_view =
        DawnTextureView{create_dawn_texture_view(dest, &cube_vdesc, "prefiltered cube view")};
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

#if BBLITE_HAS_DEPTH_PYRAMID
void record_depth_pyramid_task(DawnState& state, Engine& engine, TaskHandle handle,
                               WGPUCommandEncoder encoder, WGPUTextureView depth_view,
                               std::uint32_t width, std::uint32_t height,
                               GpuTaskTimingSequence& timing_sequence) {
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    if (!frame_task_executes(task) || !depth_view) {
        timing_sequence.passless();
        return;
    }
    DepthPyramidRecord& record = handle_at(engine.depth_pyramids, task.depth_pyramid.pyramid);
    DawnSsrState& ssr = ensure_dawn_ssr_state(state);
    if (ssr.pyramids.size() <= task.depth_pyramid.pyramid.value)
        ssr.pyramids.resize(task.depth_pyramid.pyramid.value + 1u);
    DawnDepthPyramidEntry& entry = ssr.pyramids[task.depth_pyramid.pyramid.value];

    const std::uint32_t src_w = (std::max)(1u, width);
    const std::uint32_t src_h = (std::max)(1u, height);
    const std::uint32_t level_w = depth_pyramid_level_size(src_w, record.reduce);
    const std::uint32_t level_h = depth_pyramid_level_size(src_h, record.reduce);
    const std::uint32_t mips = ssr_mip_level_count(level_w, level_h);
    const bool pair = record.reduce == DepthPyramidReduce::nearest_farthest;
    const WGPUTextureFormat fmt = pair ? WGPUTextureFormat_RG32Float : WGPUTextureFormat_R32Float;

    if (!entry.texture || entry.level_width != level_w || entry.level_height != level_h ||
        entry.reduce != record.reduce) {
        entry.texture = make_dawn_2d_texture(
            ssr.device, fmt, WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding,
            level_w, level_h, mips, "depth pyramid");
        entry.full_view = make_dawn_mip_view(entry.texture, 0u, mips, "depth pyramid full");
        entry.mip_views.clear();
        entry.mip_views.reserve(mips);
        for (std::uint32_t mip = 0; mip < mips; ++mip) {
            entry.mip_views.push_back(
                make_dawn_mip_view(entry.texture, mip, 1u, "depth pyramid mip"));
        }
        entry.level_width = level_w;
        entry.level_height = level_h;
        entry.mip_count = mips;
        entry.reduce = record.reduce;
    }
    entry.width = src_w;
    entry.height = src_h;
    entry.source_depth = depth_view;
    record.width = src_w;
    record.height = src_h;

    const std::array<WGPUBindGroupLayoutEntry, 1> depth_bgl{
        bgl_texture(0, WGPUShaderStage_Fragment, WGPUTextureSampleType_Depth)};
    const std::array<WGPUBindGroupLayoutEntry, 1> float_bgl{
        bgl_texture(0, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat)};

    const auto& first_program = [&]() -> const DawnSsrProgram& {
        if (pair) {
            if (!ssr.dp_reduce_nf_depth)
                ssr.dp_reduce_nf_depth = build_dawn_ssr_program(
                    ssr.device, "depth-pyramid-reduce-nf-depth.frag", "vs", "fs", depth_bgl,
                    std::span(&fmt, 1), "depth pyramid nf depth");
            return *ssr.dp_reduce_nf_depth;
        }
        if (!ssr.dp_copy)
            ssr.dp_copy =
                build_dawn_ssr_program(ssr.device, "depth-pyramid-copy.frag", "vs", "fs", depth_bgl,
                                       std::span(&fmt, 1), "depth pyramid copy");
        return *ssr.dp_copy;
    }();
    const auto& reduce_program = [&]() -> const DawnSsrProgram& {
        if (pair) {
            if (!ssr.dp_reduce_nf)
                ssr.dp_reduce_nf =
                    build_dawn_ssr_program(ssr.device, "depth-pyramid-reduce-nf.frag", "vs", "fs",
                                           float_bgl, std::span(&fmt, 1), "depth pyramid nf");
            return *ssr.dp_reduce_nf;
        }
        if (record.reduce == DepthPyramidReduce::min) {
            if (!ssr.dp_reduce_min)
                ssr.dp_reduce_min =
                    build_dawn_ssr_program(ssr.device, "depth-pyramid-reduce-min.frag", "vs", "fs",
                                           float_bgl, std::span(&fmt, 1), "depth pyramid min");
            return *ssr.dp_reduce_min;
        }
        if (!ssr.dp_reduce_max)
            ssr.dp_reduce_max =
                build_dawn_ssr_program(ssr.device, "depth-pyramid-reduce-max.frag", "vs", "fs",
                                       float_bgl, std::span(&fmt, 1), "depth pyramid max");
        return *ssr.dp_reduce_max;
    }();

    // Pass 0: reduce/copy from source depth view into mip 0.
    {
        const std::array<WGPUBindGroupEntry, 1> bg_entries{dawn_texture_view_entry(0, depth_view)};
        DawnBindGroup bg =
            make_bg(ssr.device, first_program.group_layout, bg_entries, "depth pyramid copy bg");
        const std::array<WGPURenderPassColorAttachment, 1> atts{
            clear_attachment(entry.mip_views[0])};
        draw_fullscreen(encoder, atts, first_program.pipeline, bg, timing_sequence);
    }

    // Passes 1..mips-1: reduce mip-1 into mip.
    for (std::uint32_t mip = 1; mip < mips; ++mip) {
        const std::array<WGPUBindGroupEntry, 1> bg_entries{
            dawn_texture_view_entry(0, entry.mip_views[mip - 1u])};
        DawnBindGroup bg =
            make_bg(ssr.device, reduce_program.group_layout, bg_entries, "depth pyramid reduce bg");
        const std::array<WGPURenderPassColorAttachment, 1> atts{
            clear_attachment(entry.mip_views[mip])};
        draw_fullscreen(encoder, atts, reduce_program.pipeline, bg, timing_sequence);
    }
}
#endif

#if BBLITE_HAS_SSR
namespace {

std::array<WGPUBindGroupLayoutEntry, 9> ssr_trace_bgl_entries(bool mipmapped) {
    return {
        bgl_uniform(0, WGPUShaderStage_Fragment),
        bgl_texture(1, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
        bgl_texture(2, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
        bgl_texture(3, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
        bgl_texture(4, WGPUShaderStage_Fragment,
                    mipmapped ? WGPUTextureSampleType_Float
                              : WGPUTextureSampleType_UnfilterableFloat),
        bgl_sampler(5, WGPUShaderStage_Fragment,
                    mipmapped ? WGPUSamplerBindingType_Filtering
                              : WGPUSamplerBindingType_NonFiltering),
        bgl_texture(6, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float,
                    WGPUTextureViewDimension_Cube),
        bgl_sampler(7, WGPUShaderStage_Fragment, WGPUSamplerBindingType_Filtering),
        bgl_texture(8, WGPUShaderStage_Fragment, WGPUTextureSampleType_Depth),
    };
}

/** The task's entry, its uniform block of `uniform_bytes` created with it. */
DawnSsrTaskEntry& ssr_task_entry(DawnSsrState& ssr, TaskHandle handle, std::size_t uniform_bytes,
                                 const char* label) {
    if (ssr.tasks.size() <= handle.value)
        ssr.tasks.resize(handle.value + 1u);
    DawnSsrTaskEntry& entry = ssr.tasks[handle.value];
    if (!entry.uniform) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.size = uniform_bytes;
        descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
        entry.uniform =
            DawnBuffer{require_dawn_resource(wgpuDeviceCreateBuffer(ssr.device, &descriptor), label)};
    }
    return entry;
}

} // namespace

void record_ssr_task(DawnState& state, Engine& engine, TaskHandle handle,
                     WGPUCommandEncoder encoder, WGPUTexture source_tex,
                     WGPUTextureView source_view, std::uint32_t source_width,
                     std::uint32_t source_height, WGPUTextureView normal_view,
                     WGPUTextureView reflectivity_view, GpuTaskTimingSequence& timing_sequence) {
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    const SsrTaskOptions& opts = task.ssr;
    DawnSsrState& ssr = ensure_dawn_ssr_state(state);
    DawnSsrTaskEntry& entry =
        ssr_task_entry(ssr, handle, 72u * sizeof(float), "SSR uniform");

    const DawnRenderTarget& output = pal::resolve_gpu_target(
        engine, state.render_targets, opts.output_target, pal::task_target_user(task));
    if (!opts.enabled) {
        if (!entry.disabled_cleared) {
            const std::array<WGPURenderPassColorAttachment, 1> atts{
                clear_attachment(output.color_view)};
            WGPURenderPassDescriptor desc = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
            desc.colorAttachmentCount = 1;
            desc.colorAttachments = atts.data();
            const DawnPassTimestamps timestamps{timing_sequence.pass()};
            desc.timestampWrites = timestamps.get();
            DawnRenderPass pass{wgpuCommandEncoderBeginRenderPass(encoder, &desc)};
            wgpuRenderPassEncoderEnd(pass);
            entry.disabled_cleared = true;
        } else {
            timing_sequence.passless();
        }
        return;
    }
    entry.disabled_cleared = false;

    if (opts.depth_pyramid.value >= ssr.pyramids.size() ||
        !ssr.pyramids[opts.depth_pyramid.value].texture ||
        !ssr.pyramids[opts.depth_pyramid.value].source_depth) {
        throw std::runtime_error("SSR depth pyramid has not been built before SSR task.");
    }
    const DawnDepthPyramidEntry& pyramid = ssr.pyramids[opts.depth_pyramid.value];

    const std::uint32_t width = (std::max)(1u, source_width);
    const std::uint32_t height = (std::max)(1u, source_height);
    const auto [traced_w, traced_h] = ssr_traced_extent(opts, width, height);

    const WGPUTextureFormat rgba16f = WGPUTextureFormat_RGBA16Float;
    if (opts.reduced_enabled) {
        if (!entry.reduced || entry.reduced_width != traced_w || entry.reduced_height != traced_h) {
            entry.reduced = make_dawn_2d_texture(ssr.device, rgba16f,
                                                 WGPUTextureUsage_RenderAttachment |
                                                     WGPUTextureUsage_TextureBinding,
                                                 traced_w, traced_h, 1u, "SSR reduced");
            entry.reduced_view = make_dawn_mip_view(entry.reduced, 0u, 1u, "SSR reduced view");
            entry.reduced_width = traced_w;
            entry.reduced_height = traced_h;
        }
    } else {
        entry.reduced_view.reset();
        entry.reduced.reset();
        entry.reduced_width = entry.reduced_height = 0;
    }

    WGPUTextureView env_view = nullptr;
    float env_scale = 0.0f;
    float env_offset = 0.0f;
    bool has_env = false;
    if (opts.environment_cube.value != invalid_handle) {
        const DawnCubeEntry& cube =
            ensure_dawn_cube_texture(state, ssr, engine, opts.environment_cube);
        env_view = cube.cube_view;
        env_scale = kPrefilterLodGenerationScale;
        env_offset = 0.0f;
        has_env = true;
    } else if (opts.use_scene_environment && state.environment_cube_view) {
        env_view = state.environment_cube_view;
        env_scale = static_cast<float>(
            task.source_scene ? task.source_scene->environment.lod_generation_scale : 0.8f);
        env_offset = 0.0f;
        has_env = true;
    } else {
        env_view = ensure_empty_cube_view(ssr);
    }

    const std::uint32_t source_mips = source_tex ? wgpuTextureGetMipLevelCount(source_tex) : 1u;
    const bool mipmapped = source_mips > 1u;
    const auto uniforms = pack_ssr_uniforms(engine, opts, width, height, traced_w, traced_h,
                                            mipmapped, source_mips, env_scale, env_offset, has_env);
    DawnGpuDevice{ssr.queue}.write_buffer(entry.uniform, 0, uniforms.data(),
                                          uniforms.size() * sizeof(float));

    const bool blur = opts.roughness_blur > 0.0 && opts.max_roughness > 0.0;
    WGPUTextureView trace_target =
        opts.reduced_enabled ? entry.reduced_view.get() : output.color_view;

    const std::array<WGPUBindGroupEntry, 9> trace_bg_entries{
        dawn_buffer_entry(0, entry.uniform, 72u * sizeof(float)),
        dawn_texture_view_entry(1, pyramid.full_view),
        dawn_texture_view_entry(2, normal_view),
        dawn_texture_view_entry(3, reflectivity_view),
        dawn_texture_view_entry(4, source_view),
        dawn_sampler_entry(5, mipmapped ? ssr.trilinear_sampler : ssr.nearest_sampler),
        dawn_texture_view_entry(6, env_view),
        dawn_sampler_entry(7, ssr.trilinear_sampler),
        dawn_texture_view_entry(8, pyramid.source_depth),
    };

    if (!blur) {
        entry.resolve.reset();
        auto& prog_slot = mipmapped ? ssr.ssr_trace_mip : ssr.ssr_trace_nomip;
        if (!prog_slot) {
            const auto bgl = ssr_trace_bgl_entries(mipmapped);
            prog_slot =
                build_dawn_ssr_program(ssr.device, "ssr-trace.frag", "ssrVertex", "ssrFragment",
                                       bgl, std::span(&rgba16f, 1), "SSR trace");
        }
        DawnBindGroup bg =
            make_bg(ssr.device, prog_slot->group_layout, trace_bg_entries, "SSR trace bg");
        const std::array<WGPURenderPassColorAttachment, 1> atts{clear_attachment(trace_target)};
        draw_fullscreen(encoder, atts, prog_slot->pipeline, bg, timing_sequence);
    } else {
        const std::uint32_t mips = ssr_mip_level_count(traced_w, traced_h);
        if (!entry.resolve || entry.resolve->width != traced_w ||
            entry.resolve->height != traced_h) {
            DawnSsrResolveBuffers res;
            res.width = traced_w;
            res.height = traced_h;
            res.mip_count = mips;
            const WGPUTextureUsage rw =
                WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding;
            res.raw =
                make_dawn_2d_texture(ssr.device, rgba16f, rw, traced_w, traced_h, mips, "SSR raw");
            res.raw_full = make_dawn_mip_view(res.raw, 0u, mips, "SSR raw full");
            res.lobe =
                make_dawn_2d_texture(ssr.device, rgba16f, rw, traced_w, traced_h, 1u, "SSR lobe");
            res.lobe_view = make_dawn_mip_view(res.lobe, 0u, 1u, "SSR lobe view");
            res.spread = make_dawn_2d_texture(ssr.device, rgba16f, rw, traced_w, traced_h, mips,
                                              "SSR spread");
            res.spread_full = make_dawn_mip_view(res.spread, 0u, mips, "SSR spread full");
            for (std::uint32_t mip = 0; mip < mips; ++mip) {
                res.raw_mips.push_back(make_dawn_mip_view(res.raw, mip, 1u, "SSR raw mip"));
                res.spread_mips.push_back(
                    make_dawn_mip_view(res.spread, mip, 1u, "SSR spread mip"));
            }
            entry.resolve = std::move(res);
        }
        auto& res_prog = mipmapped ? ssr.ssr_resolve_mip : ssr.ssr_resolve_nomip;
        if (!res_prog) {
            const auto bgl = ssr_trace_bgl_entries(mipmapped);
            const std::array<WGPUTextureFormat, 3> fmts{rgba16f, rgba16f, rgba16f};
            res_prog = build_dawn_ssr_program(ssr.device, "ssr-trace.frag", "ssrVertex",
                                              "ssrResolveFragment", bgl, fmts, "SSR resolve");
        }
        if (!ssr.tent_pair) {
            const std::array<WGPUBindGroupLayoutEntry, 3> bgl{
                bgl_texture(0, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float),
                bgl_sampler(1, WGPUShaderStage_Fragment, WGPUSamplerBindingType_Filtering),
                bgl_texture(2, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float),
            };
            const std::array<WGPUTextureFormat, 2> fmts{rgba16f, rgba16f};
            ssr.tent_pair = build_dawn_ssr_program(ssr.device, "tent-mipmap.frag", "vs", "fsPair",
                                                   bgl, fmts, "tent pair");
        }
        if (!ssr.ssr_filter) {
            const std::array<WGPUBindGroupLayoutEntry, 10> bgl{
                bgl_uniform(0, WGPUShaderStage_Fragment),
                bgl_texture(1, WGPUShaderStage_Fragment, WGPUTextureSampleType_Depth),
                bgl_texture(2, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
                bgl_texture(3, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float),
                bgl_texture(4, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
                bgl_texture(5, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
                bgl_texture(6, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float,
                            WGPUTextureViewDimension_Cube),
                bgl_sampler(7, WGPUShaderStage_Fragment, WGPUSamplerBindingType_Filtering),
                bgl_texture(8, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float),
                bgl_sampler(9, WGPUShaderStage_Fragment, WGPUSamplerBindingType_Filtering),
            };
            ssr.ssr_filter = build_dawn_ssr_program(ssr.device, "ssr-filter.frag", "ssrVertex",
                                                    "ssrFilterFragment", bgl,
                                                    std::span(&rgba16f, 1), "SSR filter");
        }

        // Pass 1: 3-MRT resolve.
        {
            DawnBindGroup bg =
                make_bg(ssr.device, res_prog->group_layout, trace_bg_entries, "SSR resolve bg");
            const std::array<WGPURenderPassColorAttachment, 3> atts{
                clear_attachment(entry.resolve->raw_mips[0], 0.0),
                clear_attachment(entry.resolve->lobe_view, -1.0),
                clear_attachment(entry.resolve->spread_mips[0], 0.0),
            };
            draw_fullscreen(encoder, atts, res_prog->pipeline, bg, timing_sequence);
        }

        // Pass 2: paired tent mipmaps for raw + spread.
        for (std::uint32_t mip = 1; mip < entry.resolve->mip_count; ++mip) {
            const std::array<WGPUBindGroupEntry, 3> bg_entries{
                dawn_texture_view_entry(0, entry.resolve->raw_mips[mip - 1u]),
                dawn_sampler_entry(1, ssr.bilinear_sampler),
                dawn_texture_view_entry(2, entry.resolve->spread_mips[mip - 1u]),
            };
            DawnBindGroup bg =
                make_bg(ssr.device, ssr.tent_pair->group_layout, bg_entries, "tent pair bg");
            const std::array<WGPURenderPassColorAttachment, 2> atts{
                clear_attachment(entry.resolve->raw_mips[mip]),
                clear_attachment(entry.resolve->spread_mips[mip]),
            };
            draw_fullscreen(encoder, atts, ssr.tent_pair->pipeline, bg, timing_sequence);
        }

        // Pass 3: roughness filter.
        {
            const std::array<WGPUBindGroupEntry, 10> bg_entries{
                dawn_buffer_entry(0, entry.uniform, 72u * sizeof(float)),
                dawn_texture_view_entry(1, pyramid.source_depth),
                dawn_texture_view_entry(2, normal_view),
                dawn_texture_view_entry(3, entry.resolve->raw_full),
                dawn_texture_view_entry(4, entry.resolve->lobe_view),
                dawn_texture_view_entry(5, reflectivity_view),
                dawn_texture_view_entry(6, env_view),
                dawn_sampler_entry(7, ssr.trilinear_sampler),
                dawn_texture_view_entry(8, entry.resolve->spread_full),
                dawn_sampler_entry(9, ssr.trilinear_sampler),
            };
            DawnBindGroup bg =
                make_bg(ssr.device, ssr.ssr_filter->group_layout, bg_entries, "SSR filter bg");
            const std::array<WGPURenderPassColorAttachment, 1> atts{clear_attachment(trace_target)};
            draw_fullscreen(encoder, atts, ssr.ssr_filter->pipeline, bg, timing_sequence);
        }
    }

    if (opts.reduced_enabled) {
        if (!ssr.ssr_upsample) {
            const std::array<WGPUBindGroupLayoutEntry, 7> bgl{
                bgl_uniform(0, WGPUShaderStage_Fragment),
                bgl_texture(1, WGPUShaderStage_Fragment, WGPUTextureSampleType_Depth),
                bgl_texture(2, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
                bgl_texture(3, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
                bgl_texture(4, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
                bgl_texture(6, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float,
                            WGPUTextureViewDimension_Cube),
                bgl_sampler(7, WGPUShaderStage_Fragment, WGPUSamplerBindingType_Filtering),
            };
            ssr.ssr_upsample = build_dawn_ssr_program(ssr.device, "ssr-upsample.frag", "ssrVertex",
                                                      "ssrUpsampleFragment", bgl,
                                                      std::span(&rgba16f, 1), "SSR upsample");
        }
        const std::array<WGPUBindGroupEntry, 7> bg_entries{
            dawn_buffer_entry(0, entry.uniform, 72u * sizeof(float)),
            dawn_texture_view_entry(1, pyramid.source_depth),
            dawn_texture_view_entry(2, normal_view),
            dawn_texture_view_entry(3, reflectivity_view),
            dawn_texture_view_entry(4, entry.reduced_view),
            dawn_texture_view_entry(6, env_view),
            dawn_sampler_entry(7, ssr.trilinear_sampler),
        };
        DawnBindGroup bg =
            make_bg(ssr.device, ssr.ssr_upsample->group_layout, bg_entries, "SSR upsample bg");
        const std::array<WGPURenderPassColorAttachment, 1> atts{
            clear_attachment(output.color_view)};
        draw_fullscreen(encoder, atts, ssr.ssr_upsample->pipeline, bg, timing_sequence);
    }
}

void record_ssr_composite_task(DawnState& state, Engine& engine, TaskHandle handle,
                               WGPUCommandEncoder encoder, WGPUTextureView color_view,
                               std::uint32_t width, std::uint32_t height,
                               WGPUTextureView specular_view, WGPUTextureView normal_view,
                               WGPUTextureView reflectivity_view, WGPUTextureView reflection_view,
                               GpuTaskTimingSequence& timing_sequence) {
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    const SsrCompositeTaskOptions& opts = task.ssr_composite;
    const FrameTaskRecord& ssr_task = handle_at(engine.frame_tasks, opts.reflections_task);
    DawnSsrState& ssr = ensure_dawn_ssr_state(state);
    const WGPUTextureFormat rgba16f = WGPUTextureFormat_RGBA16Float;
    if (!ssr.ssr_composite) {
        const std::array<WGPUBindGroupLayoutEntry, 6> bgl{
            bgl_uniform(0, WGPUShaderStage_Fragment),
            bgl_texture(1, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
            bgl_texture(2, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
            bgl_texture(3, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
            bgl_texture(4, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
            bgl_texture(5, WGPUShaderStage_Fragment, WGPUTextureSampleType_UnfilterableFloat),
        };
        ssr.ssr_composite = build_dawn_ssr_program(ssr.device, "ssr-composite.frag",
                                                   "compositeVertex", "compositeFragment", bgl,
                                                   std::span(&rgba16f, 1), "SSR composite");
    }
    const bool has_env =
        ssr_task.ssr.environment_cube.value != invalid_handle ||
        (ssr_task.ssr.use_scene_environment && state.environment_cube_view != nullptr);
    const auto uniforms =
        pack_ssr_composite_uniforms(engine, opts, ssr_task.ssr, width, height, has_env);
    const WGPUBuffer uniform =
        ssr_task_entry(ssr, handle, sizeof(uniforms), "SSR composite uniform").uniform;
    DawnGpuDevice{ssr.queue}.write_buffer(uniform, 0, uniforms.data(), sizeof(uniforms));

    const DawnRenderTarget& output = pal::resolve_gpu_target(
        engine, state.render_targets, opts.output_target, pal::task_target_user(task));
    const std::array<WGPUBindGroupEntry, 6> bg_entries{
        dawn_buffer_entry(0, uniform, sizeof(uniforms)),
        dawn_texture_view_entry(1, color_view),
        dawn_texture_view_entry(2, specular_view),
        dawn_texture_view_entry(3, normal_view),
        dawn_texture_view_entry(4, reflectivity_view),
        dawn_texture_view_entry(5, reflection_view),
    };
    DawnBindGroup bg =
        make_bg(ssr.device, ssr.ssr_composite->group_layout, bg_entries, "SSR composite bg");
    const std::array<WGPURenderPassColorAttachment, 1> atts{clear_attachment(output.color_view)};
    draw_fullscreen(encoder, atts, ssr.ssr_composite->pipeline, bg, timing_sequence);
}

void record_generate_mipmaps_task(DawnState& state, Engine& engine, TaskHandle handle,
                                  WGPUCommandEncoder encoder,
                                  GpuTaskTimingSequence& timing_sequence) {
    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
    const DawnRenderTarget& target = pal::resolve_gpu_target(
        engine, state.render_targets, task.generate_mipmaps.target, pal::task_target_user(task));
    if (!target.color) {
        timing_sequence.passless();
        return;
    }
    const std::uint32_t mips = wgpuTextureGetMipLevelCount(target.color);
    if (mips <= 1u) {
        timing_sequence.passless();
        return;
    }
    DawnSsrState& ssr = ensure_dawn_ssr_state(state);
    const WGPUTextureFormat fmt = target.color_format;
    auto tent = ssr.tent_single_by_format.find(fmt);
    if (tent == ssr.tent_single_by_format.end()) {
        const std::array<WGPUBindGroupLayoutEntry, 2> bgl{
            bgl_texture(0, WGPUShaderStage_Fragment, WGPUTextureSampleType_Float),
            bgl_sampler(1, WGPUShaderStage_Fragment, WGPUSamplerBindingType_Filtering),
        };
        tent = ssr.tent_single_by_format
                   .emplace(fmt, build_dawn_ssr_program(ssr.device, "tent-mipmap.frag", "vs", "fs",
                                                        bgl, std::span(&fmt, 1), "tent mipmap"))
                   .first;
    }
    for (std::uint32_t mip = 1; mip < mips; ++mip) {
        DawnTextureView src = make_dawn_mip_view(target.color, mip - 1u, 1u, "tent src mip");
        DawnTextureView dst = make_dawn_mip_view(target.color, mip, 1u, "tent dst mip");
        const std::array<WGPUBindGroupEntry, 2> bg_entries{
            dawn_texture_view_entry(0, src),
            dawn_sampler_entry(1, ssr.bilinear_sampler),
        };
        DawnBindGroup bg =
            make_bg(ssr.device, tent->second.group_layout, bg_entries, "tent mipmap bg");
        const std::array<WGPURenderPassColorAttachment, 1> atts{clear_attachment(dst)};
        draw_fullscreen(encoder, atts, tent->second.pipeline, bg, timing_sequence);
    }
}
#endif

} // namespace dawn_scene
} // namespace bbl::pal

#endif
