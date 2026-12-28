#pragma once

// The Gaussian-splat pass on Dawn (WebGPU).
//
// The mirror of `pal_sdl_gpu_splat.hpp` over `pal_gpu_splats.hpp`: a cloud is
// its own renderable (`attachGaussianSplattingMesh` pushes one on the scene's
// list at `order: 200, isTransparent: true`), drawn into passes the scene
// renderer opens.

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_depth_state.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/splat_geometry.hpp>

#include <array>
#include <cstdint>
#include <span>
#include <utility>
#include <vector>

#include "pal_dawn_shared.hpp"
#include "pal_gpu_pipeline.hpp"
#include "pal_gpu_splats.hpp"

namespace bbl::pal {

/** The float payloads, then one RGBA32UINT texture per spherical-harmonic payload. */
inline constexpr std::size_t splat_texture_count =
    splat_float_payload_count + static_cast<std::size_t>(BBLITE_SPLAT_SH_TEXTURES);

/** Group 1's own entries: the UBO, the sampler, then those textures. */
inline constexpr std::size_t dawn_splat_first_texture_binding = 2u;
inline constexpr std::size_t dawn_splat_binding_count =
    dawn_splat_first_texture_binding + splat_texture_count;

using DawnSplatTarget = SplatTarget<WGPUTextureFormat, std::uint32_t>;

/** What every cloud's pass shares: the module's bind-group layouts and its pipelines. */
struct DawnSplatPrograms {
    /** Group 0, declared empty so the layout's indexes line up. */
    DawnBindGroupLayout frame_layout;
    DawnBindGroupLayout layout;
    SplatPipelines<DawnSplatTarget, DawnRenderPipeline> pipelines;
};

/** One uniform block and the group that binds it. */
struct DawnSplatBlock {
    DawnBuffer buffer;
    DawnBindGroup group;
};

/** One cloud's GPU state. */
struct DawnSplatPassResources : SplatPassState {
    /** The draw's block, with the sampler and the data textures. */
    DawnSplatBlock draw;
    /**
     * A pick's own blocks, built by the first one (`createGsPickMeshResources`):
     * it writes the matrices of its turn without touching what the frame draws.
     */
    DawnSplatBlock pick;
    DawnSplatBlock pick_color;

    WGPUBuffer quad = nullptr;
    WGPUBuffer indices = nullptr;
    WGPUBuffer order = nullptr;

    std::array<WGPUTexture, splat_texture_count> textures{};
    std::array<WGPUTextureView, splat_texture_count> views{};
    WGPUSampler sampler = nullptr;
};
inline void release_dawn_splat_pass_resources(WGPUDevice, DawnSplatPassResources&) noexcept;
using DawnSplatPass = OwnedGpuRecord<DawnSplatPassResources, std::remove_pointer_t<WGPUDevice>,
                                     release_dawn_splat_pass_resources>;

/** Queue the pin's complete 16-byte texels into an existing data texture. */
inline void write_dawn_splat_texture(WGPUQueue queue, WGPUTexture texture, const void* texels,
                                     std::size_t byte_size, std::uint32_t width,
                                     std::uint32_t height) {
    write_dawn_texture_level(queue, texture, texels, byte_size,
                             DawnTextureLevelWrite{0, 0, width * 4u * 4u, width, height});
}

/**
 * One data texture, allocated and uploaded at creation.
 *
 * Sixteen bytes per texel either way -- four floats for a payload the stage
 * samples, four packed unsigned words for one it `textureLoad`s -- so the
 * row pitch is the same and only the format differs.
 */
inline WGPUTexture upload_dawn_splat_texture(WGPUDevice device, WGPUQueue queue, const void* texels,
                                             std::size_t byte_size, WGPUTextureFormat format,
                                             std::uint32_t width, std::uint32_t height) {
    return upload_dawn_2d_texture(device, queue, DawnTextureShape{format, width, height}, texels,
                                  byte_size, width * 4u * 4u, "splat data");
}

/** The pin's one splat module, deployed whole under both stage stems. */
inline constexpr std::array<DawnLayoutStage, 2> dawn_splat_stages{{
    {"splat.vert", WGPUShaderStage_Vertex},
    {"splat.frag", WGPUShaderStage_Fragment},
}};

/**
 * Group 1 as the pinned module declares it: the UBO, the point sampler,
 * the four data textures, and -- for a cloud carrying harmonics -- one
 * `uint` texture per SH payload from binding 6, which the module declares
 * as it `textureLoad`s them.
 *
 * The four data textures are rgba32float, a format that does not filter,
 * read through `textureSampleLevel(..., 0.0)` -- a point fetch. The module
 * cannot say so; the pin's own layout does, declaring them
 * `unfilterable-float` and the sampler `non-filtering`, and so does this
 * binding model.
 */
inline WGPUBindGroupLayout create_dawn_splat_layout(WGPUDevice device) {
    std::uint64_t unfilterable = dawn_binding_bit(1);
    for (std::size_t slot = 0; slot < splat_float_payload_count; ++slot)
        unfilterable |=
            dawn_binding_bit(static_cast<std::uint32_t>(dawn_splat_first_texture_binding + slot));
    return create_dawn_reflected_layout(device, dawn_splat_stages, 1,
                                        {.unfilterable = unfilterable});
}

/**
 * The pipeline, with the pin's own state.
 *
 * `ALPHA_COMBINE` blending, no depth write, no culling: a splat is a
 * camera-facing footprint whose coverage is the fragment's own density, so
 * it neither occludes nor is culled by winding.
 *
 * Group 0 follows the billboard pass's convention (`pal_dawn_billboard.hpp`):
 * the module reads nothing there, so the layout is declared empty to line the
 * group indexes up and no group is ever bound to it. The pinned pipeline
 * layout names the scene layout in that slot
 * (`[getSceneBindGroupLayout(engine), meshBindGroupLayout]`), but this
 * backend has no task-owned scene group to inherit — `encode_variant_draw`
 * rebinds group 0 per draw — and a splat-only scene compiles no material
 * family and so builds no scene layout at all.
 */
inline DawnRenderPipeline create_dawn_splat_pipeline(WGPUDevice device,
                                                     const DawnSplatPrograms& programs,
                                                     const DawnSplatTarget& signature) {
    // The pin's one module, deployed whole: both stages enter where the
    // module declares its vertex and fragment entry points.
    DawnShaderModule module{load_wgsl_module(device, "splat.frag")};

    const std::array<WGPUBindGroupLayout, 2> groups{programs.frame_layout.get(),
                                                    programs.layout.get()};
    WGPUPipelineLayoutDescriptor layout_descriptor = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    layout_descriptor.bindGroupLayoutCount = groups.size();
    layout_descriptor.bindGroupLayouts = groups.data();
    DawnPipelineLayout pipeline_layout{wgpuDeviceCreatePipelineLayout(device, &layout_descriptor)};
    if (!pipeline_layout)
        dawn_error("splat pipeline layout");

    // Two streams, as the pinned descriptor declares them: the unit quad per
    // vertex, and the sorted splat index per instance.
    WGPUVertexAttribute corner = WGPU_VERTEX_ATTRIBUTE_INIT;
    corner.shaderLocation = 0;
    corner.offset = 0;
    corner.format = WGPUVertexFormat_Float32x2;
    WGPUVertexBufferLayout quad_layout{};
    quad_layout.arrayStride = 8;
    quad_layout.stepMode = WGPUVertexStepMode_Vertex;
    quad_layout.attributeCount = 1;
    quad_layout.attributes = &corner;

    WGPUVertexAttribute index = WGPU_VERTEX_ATTRIBUTE_INIT;
    index.shaderLocation = 1;
    index.offset = 0;
    index.format = WGPUVertexFormat_Float32;
    WGPUVertexBufferLayout order_layout{};
    order_layout.arrayStride = 4;
    order_layout.stepMode = WGPUVertexStepMode_Instance;
    order_layout.attributeCount = 1;
    order_layout.attributes = &index;

    const std::array<WGPUVertexBufferLayout, 2> buffers{quad_layout, order_layout};

    // ALPHA_COMBINE is exactly the shared `transparent_blend` tuple; only
    // this API's enum residue is local.
    const WGPUBlendState blend = blend_state_from(transparent_blend);

    WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
    target.format = signature.color;
    target.blend = &blend;
    target.writeMask = WGPUColorWriteMask_All;

    WGPUFragmentState fragment_state = WGPU_FRAGMENT_STATE_INIT;
    fragment_state.module = module;
    fragment_state.targetCount = 1;
    fragment_state.targets = &target;

    WGPUDepthStencilState depth = WGPU_DEPTH_STENCIL_STATE_INIT;
    depth.format = signature.depth;
    depth.depthCompare = dawn_depth_compare(signature.depth_compare);
    depth.depthWriteEnabled = WGPUOptionalBool_False;

    WGPURenderPipelineDescriptor descriptor = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    descriptor.layout = pipeline_layout;
    descriptor.vertex.module = module;
    descriptor.vertex.bufferCount = buffers.size();
    descriptor.vertex.buffers = buffers.data();
    descriptor.fragment = &fragment_state;
    descriptor.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    descriptor.primitive.cullMode = WGPUCullMode_None;
    descriptor.depthStencil = &depth;
    descriptor.multisample.count = signature.samples;

    DawnRenderPipeline pipeline{wgpuDeviceCreateRenderPipeline(device, &descriptor)};
    if (!pipeline)
        dawn_error("splat render pipeline");
    return pipeline;
}

/** A uniform buffer of `size` bytes, zeroed as WebGPU creates it. */
inline DawnBuffer create_dawn_splat_uniforms(WGPUDevice device, std::uint64_t size) {
    WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
    descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    descriptor.size = size;
    DawnBuffer buffer{wgpuDeviceCreateBuffer(device, &descriptor)};
    if (!buffer)
        dawn_error("splat uniform buffer");
    return buffer;
}

/** A cloud block over `layout`: its uniforms, the sampler and the data textures. */
inline DawnSplatBlock create_dawn_splat_block(WGPUDevice device, WGPUBindGroupLayout layout,
                                              const DawnSplatPassResources& pass) {
    DawnSplatBlock block{create_dawn_splat_uniforms(device, sizeof(upstream::SplatUniforms)), {}};
    std::array<WGPUBindGroupEntry, dawn_splat_binding_count> entries{};
    for (std::size_t index = 0; index < entries.size(); ++index) {
        entries[index] = WGPU_BIND_GROUP_ENTRY_INIT;
        entries[index].binding = static_cast<std::uint32_t>(index);
    }
    entries[0].buffer = block.buffer;
    entries[0].size = sizeof(upstream::SplatUniforms);
    entries[1].sampler = pass.sampler;
    for (std::size_t slot = 0; slot < pass.views.size(); ++slot)
        entries[slot + dawn_splat_first_texture_binding].textureView = pass.views[slot];
    WGPUBindGroupDescriptor group = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    group.layout = layout;
    group.entryCount = entries.size();
    group.entries = entries.data();
    block.group = DawnBindGroup{wgpuDeviceCreateBindGroup(device, &group)};
    if (!block.group)
        dawn_error("splat bind group");
    return block;
}

/** The resources one cloud owns. Creating them consumes its harmonics' staging bytes. */
inline DawnSplatPass create_dawn_splat_pass(WGPUDevice device, WGPUQueue queue,
                                            DawnSplatPrograms& programs, Engine& engine,
                                            SplatMeshHandle handle) {
    SplatMeshRecord& record = handle_at(engine.splat_meshes, handle);
    DawnSplatPass pass{device};
    static_cast<SplatPassState&>(pass) = create_splat_pass_state(record, handle);
    if (!programs.layout) {
        programs.layout = DawnBindGroupLayout{create_dawn_splat_layout(device)};
        // Group 0, which the module does not declare: laid out empty.
        programs.frame_layout =
            DawnBindGroupLayout{create_dawn_reflected_layout(device, dawn_splat_stages, 0)};
    }

    // The payload order {centers, cov_a, cov_b, colors} is the pin's,
    // published by the generated splat unit both backends consume.
    const auto payloads = upstream::splat_texture_payloads(record);
    const auto view_of = [&](std::size_t slot) {
        WGPUTextureViewDescriptor view = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
        pass.views[slot] = create_dawn_texture_view(pass.textures[slot], &view);
        if (!pass.views[slot])
            dawn_error("splat data texture view");
    };
    for (std::size_t slot = 0; slot < payloads.size(); ++slot) {
        pass.textures[slot] = upload_dawn_splat_texture(
            device, queue, payloads[slot]->data(), payloads[slot]->size() * sizeof(float),
            WGPUTextureFormat_RGBA32Float, record.texture_width, record.texture_height);
        view_of(slot);
    }
#if BBLITE_SPLAT_SH
    // The harmonics, at the same texel grid: `attachGaussianSplattingMeshSH`
    // writes one rgba32uint texture per sixteen coefficient bytes and binds
    // them straight after the four above.
    if (record.sh_textures.size() != upstream::splat_sh_texture_count) {
        dawn_error("splat record carries the wrong SH payload count");
    }
    for (std::size_t index = 0; index < record.sh_textures.size(); ++index) {
        const std::size_t slot = payloads.size() + index;
        pass.textures[slot] = upload_dawn_splat_texture(
            device, queue, record.sh_textures[index].data(), record.sh_textures[index].size(),
            WGPUTextureFormat_RGBA32Uint, record.texture_width, record.texture_height);
        view_of(slot);
    }
    // Released once the GPU owns the bytes: this is their only reader, and
    // scene 124's three payloads are 17.9 MB. Swapped with an empty vector,
    // because assigning one keeps the capacity.
    std::vector<std::vector<std::uint8_t>>{}.swap(record.sh_textures);
#endif

    // The pin's nearest/clamp data sampler, emitted as data beside the
    // quad; the layout above declares the pair non-filtering.
    pass.sampler = create_texture_sampler(device, upstream::splat_data_sampler);

    // The pin's own quad and indices, emitted as data from
    // gaussian-splatting-mesh.ts: the [-2, 2] half-extent is the domain
    // of the fragment's `exp(-dot(k, k))` kernel, so it travels from the
    // pin rather than being re-typed here.
    const auto buffer = [&](WGPUBufferUsage usage, const void* data, std::uint64_t bytes) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.usage = usage | WGPUBufferUsage_CopyDst;
        descriptor.size = (bytes + 3ull) & ~3ull;
        DawnBuffer created{wgpuDeviceCreateBuffer(device, &descriptor)};
        if (!created)
            dawn_error("splat buffer");
        if (data)
            DawnGpuDevice{queue}.write_buffer(created, 0, data, bytes);
        return created.release();
    };
    pass.quad = buffer(WGPUBufferUsage_Vertex, upstream::splat_quad_vertices.data(),
                       upstream::splat_quad_vertices.size() * sizeof(float));
    pass.indices = buffer(WGPUBufferUsage_Index, upstream::splat_quad_indices.data(),
                          upstream::splat_quad_indices.size() * sizeof(std::uint16_t));
    pass.order = buffer(WGPUBufferUsage_Vertex, pass.order_floats.data(),
                        pass.order_floats.size() * sizeof(float));
    pass.draw = create_dawn_splat_block(device, programs.layout, pass);
    return pass;
}

/** The writes of `update_splat_pass`, queued before the frame's passes encode. */
struct DawnSplatWriter {
    WGPUQueue queue;

    void write_texture(DawnSplatPass& pass, std::size_t slot, const std::vector<float>& texels,
                       std::uint32_t width, std::uint32_t height) const {
        write_dawn_splat_texture(queue, pass.textures[slot], texels.data(),
                                 texels.size() * sizeof(float), width, height);
    }
    void write_order(DawnSplatPass& pass) const {
        DawnGpuDevice{queue}.write_buffer(pass.order, 0, pass.order_floats.data(),
                                          pass.order_floats.size() * sizeof(float));
    }
    void write_uniforms(DawnSplatPass& pass, const upstream::SplatUniforms& uniforms) const {
        DawnGpuDevice{queue}.write_buffer(pass.draw.buffer, 0, &uniforms, sizeof(uniforms));
    }
    /** A pick's blocks: the matrices of its turn and the cloud's encoded id. */
    void write_pick(DawnSplatPass& pass, const upstream::SplatUniforms& uniforms,
                    const std::array<float, 4>& color) const {
        DawnGpuDevice{queue}.write_buffer(pass.pick.buffer, 0, &uniforms, sizeof(uniforms));
        DawnGpuDevice{queue}.write_buffer(pass.pick_color.buffer, 0, color.data(), sizeof(color));
    }
};

/** The cloud's two vertex streams and its instanced quad. */
inline void draw_dawn_splat_quads(WGPURenderPassEncoder encoder, const DawnSplatPass& pass) {
    wgpuRenderPassEncoderSetVertexBuffer(encoder, 0, pass.quad, 0, WGPU_WHOLE_SIZE);
    wgpuRenderPassEncoderSetVertexBuffer(encoder, 1, pass.order, 0, WGPU_WHOLE_SIZE);
    wgpuRenderPassEncoderSetIndexBuffer(encoder, pass.indices, WGPUIndexFormat_Uint16, 0,
                                        WGPU_WHOLE_SIZE);
    count_gpu_draw(wgpuRenderPassEncoderDrawIndexed, encoder,
                   static_cast<std::uint32_t>(upstream::splat_quad_indices.size()),
                   pass.vertex_count, 0, 0, 0);
}

/** Draws the clouds into a pass over `target` the caller opened. */
inline void record_dawn_splat_passes(WGPUDevice device, WGPURenderPassEncoder encoder,
                                     DawnSplatPrograms& programs, const DawnSplatTarget& target,
                                     std::span<const DawnSplatPass> passes) {
    if (passes.empty())
        return;
    if (target.depth == WGPUTextureFormat_Undefined)
        dawn_error("a Gaussian splat cloud's render pass has no depth attachment");
    const DawnRenderPipeline& pipeline =
        programs.pipelines.get(target, [&](const DawnSplatTarget& key) {
            return create_dawn_splat_pipeline(device, programs, key);
        });
    for (const DawnSplatPass& pass : passes) {
        if (pass.vertex_count == 0)
            continue;
        wgpuRenderPassEncoderSetPipeline(encoder, pipeline);
        wgpuRenderPassEncoderSetBindGroup(encoder, 1, pass.draw.group, 0, nullptr);
        draw_dawn_splat_quads(encoder, pass);
    }
}

inline void release_dawn_splat_pass_resources([[maybe_unused]] WGPUDevice device,
                                              DawnSplatPassResources& pass) noexcept {
    if (pass.sampler)
        wgpuSamplerRelease(pass.sampler);
    for (WGPUTextureView& view : pass.views) {
        if (view)
            wgpuTextureViewRelease(view);
        view = nullptr;
    }
    for (WGPUTexture& texture : pass.textures) {
        if (texture)
            wgpuTextureRelease(texture);
        texture = nullptr;
    }
    for (WGPUBuffer* buffer : {&pass.quad, &pass.indices, &pass.order}) {
        if (*buffer)
            wgpuBufferRelease(*buffer);
        *buffer = nullptr;
    }
    pass.sampler = nullptr;
    pass = DawnSplatPassResources{};
}

} // namespace bbl::pal
