#pragma once

// The Gaussian-splat pass on SDL_GPU.
//
// The mirror of `pal_dawn_splat.hpp` over `pal_gpu_splats.hpp`. Only the
// resource plumbing differs, in the two ways this backend always differs:
//
//   * The uniform block is PUSHED per stage rather than bound as a buffer, at
//     the register the compaction pass left it in. `splat.vert.slots` is the
//     authority (`b0 u`, `s0 e`, `t0` upward), never the pin's own group numbers.
//   * The data textures -- the float payloads, plus one uint texture per SH
//     payload for a cloud carrying harmonics -- bind to the VERTEX stage,
//     where the pin samples them; the fragment stage reads only varyings.

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_depth_state.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/splat_geometry.hpp>

#include <array>
#include <cstdint>
#include <span>
#include <utility>
#include <vector>

#include "pal_gpu_pipeline.hpp"
#include "pal_gpu_splats.hpp"
#include "pal_sdl_gpu_shared.hpp"

namespace bbl::pal {

using SdlSplatTarget = SplatTarget<SDL_GPUTextureFormat, SDL_GPUSampleCount>;

/** The splat module's pipeline for one target, with the registers its stages keep. */
struct SdlSplatPipeline {
    OwnedSdlPipeline pipeline;
    /** The register `splat.vert.slots` left the uniform block in. */
    int uniform_slot = -1;
    /**
     * The same, for the fragment stage: a `GsShaderFragment` plugin may
     * read the pin's own UBO -- its layout declares binding 0 for both
     * stages -- and the stock fragment reads nothing at all, so the
     * sidecar is what says whether the block survived compilation.
     */
    int fragment_uniform_slot = -1;
};
using SdlSplatPipelines = SplatPipelines<SdlSplatTarget, SdlSplatPipeline>;

/** One cloud's GPU state. */
struct SplatPassResources : SplatPassState {
    SDL_GPUBuffer* quad = nullptr;
    SDL_GPUBuffer* indices = nullptr;
    SDL_GPUBuffer* order = nullptr;
    std::array<SDL_GPUTextureSamplerBinding, splat_float_payload_count> textures{};
    std::array<SDL_GPUTexture*, BBLITE_SPLAT_SH_TEXTURES> storage_textures{};
    SDL_GPUSampler* sampler = nullptr;
    /** The block the last update wrote, which each draw pushes; zeros before it. */
    upstream::SplatUniforms uniforms{};
};
inline void release_splat_pass_resources(SDL_GPUDevice*, SplatPassResources&) noexcept;
using SplatPass = OwnedGpuRecord<SplatPassResources, std::remove_pointer_t<SDL_GPUDevice*>,
                                 release_splat_pass_resources>;

inline SdlSplatPipeline create_splat_pipeline(SDL_GPUDevice* device, const SdlSplatTarget& target) {
    SdlSplatPipeline result;
    PinnedStage vertex_stage = load_pinned_stage(device, "splat.vert", SDL_GPU_SHADERSTAGE_VERTEX);
    const PinnedStageSlots& slots = vertex_stage.slots;
    if (slots.textures.size() != splat_float_payload_count ||
        slots.storage_textures.size() != BBLITE_SPLAT_SH_TEXTURES) {
        gpu_error("splat.vert texture counts differ from the source payloads");
    }
    result.uniform_slot = stage_uniform_slot(slots, "u");
    if (result.uniform_slot < 0) {
        gpu_error("splat.vert kept no uniform block for the splat UBO");
    }
    auto& vertex_shader = vertex_stage.shader;
    // The fragment stage samples nothing: every data texture is read
    // in the vertex stage. Whether it declares the uniform block depends on
    // the scene -- the stock density is `exp(-dot(vq, vq)) * vc.a` over the
    // varyings alone, while a depth plugin reads the projection out of the
    // block -- so the sidecar decides, exactly as it does for a custom
    // sprite fragment.
    PinnedStage fragment_stage =
        load_pinned_stage(device, "splat.frag", SDL_GPU_SHADERSTAGE_FRAGMENT);
    const PinnedStageSlots& fragment_slots = fragment_stage.slots;
    result.fragment_uniform_slot = stage_uniform_slot(fragment_slots, "u");
    if (!fragment_slots.textures.empty() || !fragment_slots.storage_textures.empty()) {
        gpu_error("splat.frag kept a texture binding; the splat fragment stage "
                  "binds none");
    }
    auto& fragment_shader = fragment_stage.shader;

    SDL_GPUVertexAttribute attributes[2]{};
    attributes[0] = SDL_GPUVertexAttribute{0, 0, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2, 0};
    attributes[1] = SDL_GPUVertexAttribute{1, 1, SDL_GPU_VERTEXELEMENTFORMAT_FLOAT, 0};
    SDL_GPUVertexBufferDescription buffers[2]{};
    buffers[0].slot = 0;
    buffers[0].pitch = 8;
    buffers[0].input_rate = SDL_GPU_VERTEXINPUTRATE_VERTEX;
    buffers[1].slot = 1;
    buffers[1].pitch = 4;
    buffers[1].input_rate = SDL_GPU_VERTEXINPUTRATE_INSTANCE;
    buffers[1].instance_step_rate = 0;

    // BJS GS material uses ALPHA_COMBINE, which is exactly the shared
    // `transparent_blend` tuple; only this API's enum residue is local.
    SDL_GPUColorTargetDescription color{};
    color.format = target.color;
    color.blend_state = blend_state_from(transparent_blend);

    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vertex_shader.get();
    info.fragment_shader = fragment_shader.get();
    info.vertex_input_state.vertex_buffer_descriptions = buffers;
    info.vertex_input_state.num_vertex_buffers = 2;
    info.vertex_input_state.vertex_attributes = attributes;
    info.vertex_input_state.num_vertex_attributes = 2;
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    // A splat's quad is expanded around the projected covariance axes, so it
    // has no consistent winding to cull against.
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.depth_stencil_state.compare_op = gpu_depth_compare(target.depth_compare);
    info.depth_stencil_state.enable_depth_test = true;
    // Depth writes off: the sorted draw order is the composite.
    info.depth_stencil_state.enable_depth_write = false;
    info.multisample_state.sample_count = target.samples;
    info.target_info.color_target_descriptions = &color;
    info.target_info.num_color_targets = 1;
    info.target_info.depth_stencil_format = target.depth;
    info.target_info.has_depth_stencil_target = true;
    result.pipeline =
        OwnedSdlPipeline{create_sdl_gpu_graphics_pipeline(device, vertex_shader, &info), {device}};
    if (!result.pipeline)
        gpu_error("SDL_CreateGPUGraphicsPipeline splat");
    vertex_shader.reset();
    fragment_shader.reset();
    return result;
}

/** The resources one cloud owns. Creating them consumes its harmonics' staging bytes. */
inline SplatPass create_splat_pass(SDL_GPUDevice* device, Engine& engine, SplatMeshHandle handle) {
    SplatMeshRecord& record = handle_at(engine.splat_meshes, handle);
    SplatPass pass{device};
    static_cast<SplatPassState&>(pass) = create_splat_pass_state(record, handle);

    // The pin's own quad and indices, emitted as data from
    // gaussian-splatting-mesh.ts: the [-2, 2] half-extent is the domain
    // of the fragment's `exp(-dot(k, k))` kernel, so it travels from the
    // pin rather than being re-typed here.
    pass.quad =
        upload_buffer(device, SDL_GPU_BUFFERUSAGE_VERTEX, upstream::splat_quad_vertices.data(),
                      upstream::splat_quad_vertices.size() * sizeof(float));
    pass.indices =
        upload_buffer(device, SDL_GPU_BUFFERUSAGE_INDEX, upstream::splat_quad_indices.data(),
                      upstream::splat_quad_indices.size() * sizeof(std::uint16_t));

    pass.order = upload_buffer(device, SDL_GPU_BUFFERUSAGE_VERTEX, pass.order_floats.data(),
                               pass.order_floats.size() * sizeof(float));

    // The pin's nearest/clamp data sampler, emitted as data beside the
    // quad: a point fetch at level 0, so nothing here filters.
    pass.sampler = create_texture_sampler(device, upstream::splat_data_sampler);

    // The payload order {centers, cov_a, cov_b, colors} is the pin's,
    // published by the generated splat unit both backends consume.
    const auto payloads = upstream::splat_texture_payloads(record);
    for (std::size_t slot = 0; slot < payloads.size(); ++slot) {
        pass.textures[slot].texture = upload_2d_texture(
            device, payloads[slot]->data(), payloads[slot]->size() * sizeof(float),
            record.texture_width, record.texture_height, SDL_GPU_TEXTUREFORMAT_R32G32B32A32_FLOAT,
            "splat data");
        pass.textures[slot].sampler = pass.sampler;
    }
#if BBLITE_SPLAT_SH
    // The harmonics retain their integer texels and use SDL's storage-read
    // bindings: Texture2D<uint4>.Load has no sampler.
    if (record.sh_textures.size() != upstream::splat_sh_texture_count) {
        gpu_error("splat record carries the wrong SH payload count");
    }
    for (std::size_t slot = 0; slot < record.sh_textures.size(); ++slot) {
        pass.storage_textures[slot] = upload_2d_texture(
            device, record.sh_textures[slot].data(), record.sh_textures[slot].size(),
            record.texture_width, record.texture_height, SDL_GPU_TEXTUREFORMAT_R32G32B32A32_UINT,
            "splat harmonics", 1, SDL_GPU_TEXTUREUSAGE_GRAPHICS_STORAGE_READ);
    }
    // Released once the GPU owns the bytes: this is their only reader, and
    // scene 124's three payloads are 17.9 MB. Swapped with an empty vector,
    // because assigning one keeps the capacity.
    std::vector<std::vector<std::uint8_t>>{}.swap(record.sh_textures);
#endif

    return pass;
}

/** The writes of `update_splat_pass`, staged into the frame's upload batch. */
struct SdlSplatWriter {
    GpuBufferUploadBatch& uploads;

    void write_texture(SplatPass& pass, std::size_t slot, const std::vector<float>& texels,
                       std::uint32_t width, std::uint32_t height) const {
        uploads.update_texture_2d(pass.textures[slot].texture, texels.data(),
                                  texels.size() * sizeof(float), width, height, true);
    }
    void write_order(SplatPass& pass) const {
        uploads.update(pass.order, pass.order_floats.data(),
                       pass.order_floats.size() * sizeof(float));
    }
    /** Pushed by each draw. */
    void write_uniforms(SplatPass& pass, const upstream::SplatUniforms& uniforms) const {
        pass.uniforms = uniforms;
    }
};

/** The cloud's two vertex streams, its data textures and its instanced quad. */
inline void draw_splat_quads(SDL_GPURenderPass* render_pass, const SplatPass& pass) {
    SDL_GPUBufferBinding vertex_bindings[2]{};
    vertex_bindings[0].buffer = pass.quad;
    vertex_bindings[1].buffer = pass.order;
    SDL_BindGPUVertexBuffers(render_pass, 0, vertex_bindings, 2);

    SDL_GPUBufferBinding index_binding{};
    index_binding.buffer = pass.indices;
    SDL_BindGPUIndexBuffer(render_pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_16BIT);

    // Bound to the VERTEX stage: the pin samples every data texture
    // there and the fragment stage reads none of them.
    SDL_BindGPUVertexSamplers(render_pass, 0, pass.textures.data(),
                              static_cast<Uint32>(pass.textures.size()));
    if (!pass.storage_textures.empty()) {
        SDL_BindGPUVertexStorageTextures(render_pass, 0, pass.storage_textures.data(),
                                         static_cast<Uint32>(pass.storage_textures.size()));
    }

    count_gpu_draw(SDL_DrawGPUIndexedPrimitives, render_pass,
                   static_cast<Uint32>(upstream::splat_quad_indices.size()), pass.vertex_count, 0,
                   0, 0);
}

/** Draws the clouds into a pass over `target` the caller began. */
inline void record_splat_passes(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command,
                                SDL_GPURenderPass* render_pass, SdlSplatPipelines& pipelines,
                                const SdlSplatTarget& target, std::span<const SplatPass> passes) {
    if (passes.empty())
        return;
    if (target.depth == SDL_GPU_TEXTUREFORMAT_INVALID)
        gpu_error("a Gaussian splat cloud's render pass has no depth attachment");
    const SdlSplatPipeline& pipeline = pipelines.get(
        target, [&](const SdlSplatTarget& key) { return create_splat_pipeline(device, key); });
    for (const SplatPass& pass : passes) {
        if (pass.vertex_count == 0)
            continue;
        SDL_BindGPUGraphicsPipeline(render_pass, pipeline.pipeline.get());
        SdlGpuWriteDevice{}.write_vertex_uniform(command,
                                                 static_cast<Uint32>(pipeline.uniform_slot),
                                                 &pass.uniforms, sizeof(pass.uniforms));
        push_stage_uniform(command, pipeline.fragment_uniform_slot, &pass.uniforms,
                           sizeof(pass.uniforms));
        draw_splat_quads(render_pass, pass);
    }
}

inline void release_splat_pass_resources([[maybe_unused]] SDL_GPUDevice* device,
                                         SplatPassResources& pass) noexcept {
    for (SDL_GPUTexture* texture : pass.storage_textures) {
        if (texture)
            SDL_ReleaseGPUTexture(device, texture);
    }
    for (SDL_GPUTextureSamplerBinding& binding : pass.textures) {
        if (binding.texture)
            SDL_ReleaseGPUTexture(device, binding.texture);
        binding.texture = nullptr;
        binding.sampler = nullptr;
    }
    if (pass.sampler)
        SDL_ReleaseGPUSampler(device, pass.sampler);
    if (pass.order)
        SDL_ReleaseGPUBuffer(device, pass.order);
    if (pass.indices)
        SDL_ReleaseGPUBuffer(device, pass.indices);
    if (pass.quad)
        SDL_ReleaseGPUBuffer(device, pass.quad);
    pass.sampler = nullptr;
    pass.order = nullptr;
    pass.indices = nullptr;
    pass.quad = nullptr;
    pass = SplatPassResources{};
}

} // namespace bbl::pal
