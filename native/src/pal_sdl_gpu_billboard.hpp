#pragma once

// World-space billboards, as an SDL_GPU pass that composes into the scene's
// own render pass.
//
// A 2D sprite layer owns its whole pass; a billboard system does not. It
// draws after the scene's transparent meshes, against the scene's depth
// buffer and camera, which is what makes a billboard occlude and be occluded
// by geometry. That is why this takes an existing `SDL_GPURenderPass*` rather
// than beginning one, and why the pipeline it builds carries the transparent
// depth contract: test on, write off.
//
// The instance layout, the quad, the UBO and the sort all come from
// `billboard_system.hpp`, which the billboard lowerer generates out of the
// pinned pipeline module. Nothing here decides a number.

#include <bblite/features/texture_pixel_writes.hpp>
#include "pal_gpu_backend.hpp"
#include <bblite/runtime.hpp>
#include <bblite/upstream/billboard_system.hpp>
// The fx block a custom-shader system binds is the shared custom-shader
// module's, which the sprite family's header carries for both.
#include <bblite/upstream/sprite_layer.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <memory>
#include <numeric>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

// billboard_draw_plan / billboard_needs_upload: the program ladder and
// the upload gate, decided once for both backends.
#include "pal_gpu_textures.hpp"
#include "pal_gpu_surface.hpp"
#include "pal_gpu_sprites.hpp"
#include "pal_gpu_pipeline.hpp"
#include "pal_sdl_gpu_shared.hpp"
// sprite_blend_factor: one translation of the pinned blend enum, shared
// with the 2D layer's pass.
#include "pal_sdl_gpu_sprite.hpp"

namespace bbl::pal {

/** Pipeline cache key for a billboard program and its fixed-function target state. */
struct BillboardPipelineKey {
    std::string program_stem;
    bool cutout_writes_depth = false;
    bool alpha_to_coverage = false;
    std::uint32_t particle_passes = 0;
    SpriteBlendDescriptor blend{};
    SpriteBlendDescriptor add_pass_blend{};
    SDL_GPUTextureFormat target_format = SDL_GPU_TEXTUREFORMAT_INVALID;
    SDL_GPUTextureFormat depth_format = SDL_GPU_TEXTUREFORMAT_INVALID;
    SDL_GPUSampleCount sample_count = SDL_GPU_SAMPLECOUNT_1;
    std::optional<DepthCompare> depth_compare{};

    static bool same_blend(const SpriteBlendDescriptor& a,
                           const SpriteBlendDescriptor& b) noexcept {
        return a.enabled == b.enabled && a.depth_mode == b.depth_mode &&
               a.color.src == b.color.src && a.color.dst == b.color.dst &&
               a.alpha.src == b.alpha.src && a.alpha.dst == b.alpha.dst &&
               a.premultiplied_opacity == b.premultiplied_opacity &&
               a.particle_passes == b.particle_passes;
    }

    bool operator==(const BillboardPipelineKey& other) const noexcept {
        return program_stem == other.program_stem &&
               cutout_writes_depth == other.cutout_writes_depth &&
               alpha_to_coverage == other.alpha_to_coverage &&
               particle_passes == other.particle_passes && same_blend(blend, other.blend) &&
               same_blend(add_pass_blend, other.add_pass_blend) &&
               target_format == other.target_format && depth_format == other.depth_format &&
               sample_count == other.sample_count && depth_compare == other.depth_compare;
    }
};

/**
 * Compiled billboard pipeline(s) and sidecar reflection for one `BillboardPipelineKey`.
 * Pure PSO state with no texture/buffer uploads, so it can compile in parallel on workers.
 */
struct BillboardPipelineEntry {
    BillboardPipelineKey key;
    OwnedSdlPipeline pipeline;
    PinnedStageSlots vertex_slots;
    PinnedStageSlots fragment_slots;
    OwnedSdlPipeline add_pipeline;
    PinnedStageSlots add_vertex_slots;
    PinnedStageSlots add_fragment_slots;
};

[[nodiscard]] inline BillboardPipelineKey
make_billboard_pipeline_key(const BillboardDrawPlan& plan, const SpriteBlendDescriptor& blend,
                            const SpriteBlendDescriptor& add_pass_blend,
                            SDL_GPUTextureFormat target_format, SDL_GPUTextureFormat depth_format,
                            SDL_GPUSampleCount sample_count,
                            std::optional<DepthCompare> depth_compare = std::nullopt) {
    return BillboardPipelineKey{
        plan.program_stem,
        plan.cutout_writes_depth,
        plan.alpha_to_coverage,
        plan.particle_passes,
        blend,
        add_pass_blend,
        target_format,
        depth_format,
        sample_count,
        depth_compare,
    };
}

[[nodiscard]] inline BillboardPipelineKey
make_billboard_pipeline_key(const BillboardPassSource& system, SDL_GPUTextureFormat target_format,
                            SDL_GPUTextureFormat depth_format, SDL_GPUSampleCount sample_count,
                            std::optional<DepthCompare> depth_compare = std::nullopt) {
    return make_billboard_pipeline_key(system.plan, system.blend, system.add_pass_blend,
                                       target_format, depth_format, sample_count, depth_compare);
}

[[nodiscard]] inline std::shared_ptr<const BillboardPipelineEntry> find_cached_billboard_pipeline(
    const std::vector<std::shared_ptr<const BillboardPipelineEntry>>& cache,
    const BillboardPipelineKey& key) {
    for (const auto& entry : cache) {
        if (entry && entry->key == key)
            return entry;
    }
    return {};
}

/** One billboard system, as GPU resources. */
struct BillboardResources {
    std::shared_ptr<const BillboardPipelineEntry> compiled;
    SDL_GPUBuffer* index_buffer = nullptr;
    SDL_GPUBuffer* instances = nullptr;
    // The system capacity `instances` holds; a grown system reallocates it.
    std::uint32_t instance_capacity = 0;
    // Owners stay atlas-then-extras; the bound list follows the compacted
    // fragment sidecar and can omit resources the shader did not keep.
    std::vector<SDL_GPUTextureSamplerBinding> textures;
    std::vector<SDL_GPUTextureSamplerBinding> bound_textures;
    // The texel version each extra's upload holds, in extras order.
    std::vector<std::uint64_t> extra_versions;
    BillboardSystemHandle system{};
    // The reordered upload, kept so an unchanged view re-uploads nothing.
    std::vector<float> sorted;
    // What the buffer holds — its source instance version and the view it was
    // sorted for — so `billboard_needs_upload` can gate the re-upload.
    BillboardUploadStamp upload_stamp;
    // The custom shader's own clock: seconds since this system's first
    // frame, which the pin accumulates inside its fx attachment.
    // Mirrors the JavaScript `number` accumulator until the f32 UBO write.
    double elapsed_ms = 0.0;
};

inline void release_billboard_resources(SDL_GPUDevice*, BillboardResources&) noexcept;
using BillboardPass = OwnedGpuRecord<BillboardResources, std::remove_pointer_t<SDL_GPUDevice*>,
                                     release_billboard_resources>;

inline SDL_GPUVertexElementFormat billboard_attribute_format(std::uint32_t float_count) {
    switch (float_count) {
    case 1u:
        return SDL_GPU_VERTEXELEMENTFORMAT_FLOAT;
    case 2u:
        return SDL_GPU_VERTEXELEMENTFORMAT_FLOAT2;
    case 3u:
        return SDL_GPU_VERTEXELEMENTFORMAT_FLOAT3;
    case 4u:
        return SDL_GPU_VERTEXELEMENTFORMAT_FLOAT4;
    default:
        throw std::runtime_error("Billboard instance attribute has an unsupported float "
                                 "count.");
    }
}

/** The instance buffer for `capacity` sprites (billboard-pipeline.ts createBillboardInstanceBuffer). */
inline SDL_GPUBuffer* create_billboard_instances(SDL_GPUDevice* device, std::uint32_t capacity) {
    SDL_GPUBufferCreateInfo instances{};
    instances.usage = SDL_GPU_BUFFERUSAGE_VERTEX;
    instances.size = static_cast<Uint32>(static_cast<std::size_t>(capacity) *
                                         upstream::billboard_instance_stride_bytes);
    SDL_GPUBuffer* buffer = SDL_CreateGPUBuffer(device, &instances);
    if (!buffer)
        gpu_error("SDL_CreateGPUBuffer");
    return buffer;
}

/**
 * Compile only the pipeline(s) and sidecar reflection for `key`.
 * Thread-safe against `device` (no command-buffer submission or buffer/texture upload).
 */
inline std::shared_ptr<const BillboardPipelineEntry>
create_billboard_pipeline_entry(SDL_GPUDevice* device, BillboardPipelineKey key) {
    auto compiled = std::make_shared<BillboardPipelineEntry>();
    // The program's one module, both stages compiled from it and each
    // created from its own sidecar. Which blocks a stage kept is the
    // module's to say: the axis-locked basis reads the system block in the
    // vertex stage, and a custom body may read the scene block.
    const std::string& stem = key.program_stem;
    PinnedStage vertex_stage =
        load_pinned_stage(device, stem + ".vert", SDL_GPU_SHADERSTAGE_VERTEX);
    PinnedStage fragment_stage =
        load_pinned_stage(device, stem + ".frag", SDL_GPU_SHADERSTAGE_FRAGMENT);
    auto& vertex_shader = vertex_stage.shader;
    auto& fragment_shader = fragment_stage.shader;
    compiled->vertex_slots = std::move(vertex_stage.slots);
    compiled->fragment_slots = std::move(fragment_stage.slots);

    std::array<SDL_GPUVertexAttribute, upstream::billboard_instance_attributes.size()> attributes{};
    for (std::size_t index = 0; index < upstream::billboard_instance_attributes.size(); ++index) {
        const upstream::BillboardInstanceAttribute& row =
            upstream::billboard_instance_attributes[index];
        attributes[index] = SDL_GPUVertexAttribute{
            row.shader_location, 0, billboard_attribute_format(row.float_count), row.byte_offset};
    }
    SDL_GPUVertexBufferDescription instance_buffer{};
    instance_buffer.slot = 0;
    instance_buffer.pitch = upstream::billboard_instance_stride_bytes;
    instance_buffer.input_rate = SDL_GPU_VERTEXINPUTRATE_INSTANCE;
    instance_buffer.instance_step_rate = 0;

    // The descriptor the system was created with: the pinned
    // billboardBlend* the scene named, lowered as data. Every pinned mode is
    // an `add`, so only the factors vary.
    // A cutout mode carries no colour blend at all: it replaces.
    const SpriteBlendDescriptor& blend = key.blend;
    SDL_GPUColorTargetDescription target{};
    target.format = key.target_format;
    target.blend_state.enable_blend = blend.enabled;
    target.blend_state.src_color_blendfactor = sprite_blend_factor(blend.color.src);
    target.blend_state.dst_color_blendfactor = sprite_blend_factor(blend.color.dst);
    target.blend_state.color_blend_op = SDL_GPU_BLENDOP_ADD;
    target.blend_state.src_alpha_blendfactor = sprite_blend_factor(blend.alpha.src);
    target.blend_state.dst_alpha_blendfactor = sprite_blend_factor(blend.alpha.dst);
    target.blend_state.alpha_blend_op = SDL_GPU_BLENDOP_ADD;
    target.blend_state.color_write_mask = SDL_GPU_COLORCOMPONENT_R | SDL_GPU_COLORCOMPONENT_G |
                                          SDL_GPU_COLORCOMPONENT_B | SDL_GPU_COLORCOMPONENT_A;

    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vertex_shader.get();
    info.fragment_shader = fragment_shader.get();
    info.vertex_input_state.vertex_buffer_descriptions = &instance_buffer;
    info.vertex_input_state.num_vertex_buffers = 1;
    info.vertex_input_state.vertex_attributes = attributes.data();
    info.vertex_input_state.num_vertex_attributes = static_cast<Uint32>(attributes.size());
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    // The quad is expanded around a camera basis, so a billboard has no
    // consistent winding to cull against.
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    // The depth pairing comes with the plan: writes iff cutout.
    info.depth_stencil_state.compare_op =
        gpu_depth_compare(key.depth_compare.value_or(upstream::pinned_depth_compare));
    info.depth_stencil_state.enable_depth_test = true;
    info.depth_stencil_state.enable_depth_write = key.cutout_writes_depth;
    // The plan resolves a2c as the pin does, never at one sample: there the
    // Dawn twin's pipeline validation would reject it, and this API would
    // quantize coverage to a ~0.5 cutoff — different pixels per backend.
    info.multisample_state.enable_alpha_to_coverage = key.alpha_to_coverage;
    info.multisample_state.sample_count = key.sample_count;
    info.target_info.color_target_descriptions = &target;
    info.target_info.num_color_targets = 1;
    info.target_info.depth_stencil_format = key.depth_format;
    info.target_info.has_depth_stencil_target = true;
    compiled->pipeline =
        OwnedSdlPipeline{create_sdl_gpu_graphics_pipeline(device, vertex_shader, &info), {device}};
    if (!compiled->pipeline)
        gpu_error("SDL_CreateGPUGraphicsPipeline");
    vertex_shader.reset();
    fragment_shader.reset();

    if (key.particle_passes == 2) {
        // The mode-4 second pass: the STOCK program, the Add blend the
        // generated builder resolved, and everything else identical -- the
        // pin builds it as a copy of the system with its custom shader
        // cleared, over the same instance and index buffers.
        const SpriteBlendDescriptor& add = key.add_pass_blend;
        SDL_GPUColorTargetDescription add_target = target;
        add_target.blend_state.enable_blend = add.enabled;
        add_target.blend_state.src_color_blendfactor = sprite_blend_factor(add.color.src);
        add_target.blend_state.dst_color_blendfactor = sprite_blend_factor(add.color.dst);
        add_target.blend_state.src_alpha_blendfactor = sprite_blend_factor(add.alpha.src);
        add_target.blend_state.dst_alpha_blendfactor = sprite_blend_factor(add.alpha.dst);
        PinnedStage add_vertex =
            load_pinned_stage(device, "billboard.vert", SDL_GPU_SHADERSTAGE_VERTEX);
        PinnedStage add_fragment =
            load_pinned_stage(device, "billboard.frag", SDL_GPU_SHADERSTAGE_FRAGMENT);
        compiled->add_vertex_slots = std::move(add_vertex.slots);
        compiled->add_fragment_slots = std::move(add_fragment.slots);
        SDL_GPUGraphicsPipelineCreateInfo add_info = info;
        add_info.vertex_shader = add_vertex.shader.get();
        add_info.fragment_shader = add_fragment.shader.get();
        add_info.target_info.color_target_descriptions = &add_target;
        compiled->add_pipeline = OwnedSdlPipeline{
            create_sdl_gpu_graphics_pipeline(device, add_vertex.shader, &add_info), {device}};
        if (!compiled->add_pipeline) {
            gpu_error("SDL_CreateGPUGraphicsPipeline");
        }
    }
    compiled->key = std::move(key);
    return compiled;
}

/** A system's pass from its snapshot (`billboard_pass_source`) and its atlas's texels. */
inline BillboardPass create_billboard_pass(
    SDL_GPUDevice* device, const BillboardPassSource& system,
    const std::vector<std::uint8_t>& texels, SDL_GPUTextureFormat target_format,
    SDL_GPUTextureFormat depth_format, SDL_GPUSampleCount sample_count,
    std::vector<std::shared_ptr<const BillboardPipelineEntry>>* pipeline_cache = nullptr,
    std::optional<DepthCompare> depth_compare = std::nullopt) {
    BillboardPass pass{device};
    pass.system = system.system;

    pass.index_buffer =
        upload_buffer(device, SDL_GPU_BUFFERUSAGE_INDEX, upstream::billboard_index_data.data(),
                      upstream::billboard_index_data.size() * sizeof(std::uint16_t));

    // The program ladder and the pass rules, decided once for both
    // backends (`billboard_draw_plan`, pal_gpu_shared.cpp); this side
    // keeps only its API mechanics.
    BillboardPipelineKey key = make_billboard_pipeline_key(system, target_format, depth_format,
                                                           sample_count, depth_compare);
    std::shared_ptr<const BillboardPipelineEntry> compiled =
        pipeline_cache ? find_cached_billboard_pipeline(*pipeline_cache, key) : nullptr;
    if (!compiled) {
        compiled = create_billboard_pipeline_entry(device, std::move(key));
        if (pipeline_cache)
            pipeline_cache->push_back(compiled);
    }
    const PinnedStageSlots& slots = compiled->fragment_slots;
    pass.compiled = std::move(compiled);

    pass.instances = create_billboard_instances(device, system.capacity);
    pass.instance_capacity = system.capacity;

    // rgba8unorm: `loadTexture2D` leaves srgb off, so the atlas texels
    // reach the blend stage as the bytes on disk.
    pass.textures.resize(1);
    pass.textures[0].texture = upload_2d_texture(
        device, texels.data(), texels.size(), system.atlas_width, system.atlas_height,
        SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM, "billboard atlas", system.atlas_mip_levels);
    pass.textures[0].sampler = create_texture_sampler(device, system.atlas_sampler);
    append_sprite_fragment_textures(device, pass.textures, system.custom_textures,
                                    "billboard custom texture");
    for (const PixelsTexture& extra : system.custom_textures)
        pass.extra_versions.push_back(extra.rgba.version());
    pass.bound_textures = select_sprite_fragment_textures(
        slots, pass.textures, system.custom_texture_names, "billboard fragment shader");
    return pass;
}

/**
 * The one build path: a pass for every system the scene draws
 * (`follow_billboard_renderables`), built on the realm from the records, in
 * the scene's order, and the `renderable_version` they follow. Setup calls it,
 * and so does any frame whose scene has built since.
 */
inline void sync_billboard_passes(
    SDL_GPUDevice* device, const Engine& engine, const Scene& scene,
    std::vector<BillboardPass>& passes, std::uint64_t& renderable_version,
    SDL_GPUTextureFormat target_format, SDL_GPUTextureFormat depth_format,
    SDL_GPUSampleCount sample_count,
    std::vector<std::shared_ptr<const BillboardPipelineEntry>>* pipeline_cache = nullptr) {
    follow_billboard_renderables(
        passes, scene.state->billboard_renderables, [&](BillboardSystemHandle handle) {
            const BillboardPassSource source =
                billboard_pass_source(engine, handle, gpu_sample_count_value(sample_count));
            const auto depth_compare = handle_at(engine.billboard_systems, handle).depth_compare;
            const auto& texels = *handle_at(engine.sprite_atlases, source.atlas).rgba;
            const auto build = [&](auto* dev) {
                if constexpr (requires {
                                  create_billboard_pass(dev, source, texels, target_format,
                                                        depth_format, sample_count, pipeline_cache,
                                                        depth_compare);
                              }) {
                    return create_billboard_pass(dev, source, texels, target_format, depth_format,
                                                 sample_count, pipeline_cache, depth_compare);
                } else {
                    (void)depth_compare;
                    return create_billboard_pass(dev, source, texels, target_format, depth_format,
                                                 sample_count, pipeline_cache);
                }
            };
            return build(device);
        });
    renderable_version = scene.state->renderable_version;
}

/**
 * Sorts the instances back to front in view space and uploads them.
 *
 * With depth writes off the draw ORDER is the composite, so this runs every
 * frame the camera moves rather than only when the system changes.
 */
inline void upload_billboard_pass(SDL_GPUDevice* device, const Scene& scene, Engine& engine,
                                  BillboardPass& pass, const std::array<float, 16>& view,
                                  double delta_ms, GpuBufferUploadBatch& uploads) {
    const BillboardSystemRecord& system = handle_at(engine.billboard_systems, pass.system);
    // The pin advances the clock in `_update`, before and regardless of
    // whether the sorted instance data moved.
    if (system.custom_shader) {
        pass.elapsed_ms += delta_ms;
    }
    ensure_billboard_instance_capacity(system, pass, [&](std::uint32_t capacity) {
        SDL_GPUBuffer* grown = create_billboard_instances(device, capacity);
        uploads.discard(pass.instances);
        SDL_ReleaseGPUBuffer(device, pass.instances);
        pass.instances = grown;
    });
#if BBLITE_TEXTURE_PIXEL_WRITES
    // A custom texture a pixels write reached since its upload.
    for (std::size_t index = 0; index < system.custom_textures.size(); ++index) {
        const PixelsTexture& extra = system.custom_textures[index];
        if (pass.extra_versions.at(index) == extra.rgba.version())
            continue;
        uploads.update_texture_2d(pass.textures.at(index + 1u).texture, extra.rgba.data(),
                                  extra.rgba.size(), extra.width, extra.height, true);
        pass.extra_versions[index] = extra.rgba.version();
    }
#endif
    // One gating rule for both backends (`billboard_needs_upload`):
    // every upload in this renderer is version-gated and staged into the frame batch.
    const Vec3d fo_offset = frame_floating_origin_offset(scene, engine);
    if (!billboard_needs_upload(system, pass.upload_stamp, view, fo_offset)) {
        return;
    }
    // `context._camera`: the pass that draws a system renders through its
    // scene's camera.
    upstream::billboard_upload_instances(system, scene_camera(engine, scene) != nullptr, view,
                                         pass.sorted, fo_offset);
    uploads.update(pass.instances, pass.sorted.data(), pass.sorted.size() * sizeof(float));
    stamp_billboard_upload(pass.upload_stamp, system, view, fo_offset);
}

/**
 * Records the billboard draw into a pass the scene renderer already began.
 *
 * `scene_block` is the pass's scene block, which the pin binds at the
 * program's group 0; each stage takes the blocks its own sidecar kept, at
 * their slots, and a block the program declares that none of the three
 * is refuses.
 */
inline void record_billboard_pass(SDL_GPUCommandBuffer* command, SDL_GPURenderPass* render_pass,
                                  Engine& engine, const BillboardPass& pass,
                                  const upstream::SceneUniforms& scene_block) {
    const BillboardSystemRecord& system = handle_at(engine.billboard_systems, pass.system);
    if (!system.visible || system.count == 0) {
        return;
    }
    SDL_BindGPUGraphicsPipeline(render_pass, pass.compiled->pipeline.get());

    std::array<float, upstream::billboard_system_ubo_bytes / 4> system_ubo{};
    upstream::build_billboard_system_ubo(system, system_ubo);
    std::array<float, upstream::sprite_fx_ubo_bytes / 4u> fx{};
    if (system.custom_shader) {
        upstream::build_sprite_fx_ubo(static_cast<float>(pass.elapsed_ms / 1000.0),
                                      system.shader_params, fx);
    }
    const std::array<float, 8> particle_ubo{system.texture_mask.r,
                                            system.texture_mask.g,
                                            system.texture_mask.b,
                                            system.texture_mask.a,
                                            system.translation_pivot.x,
                                            -system.translation_pivot.y,
                                            0.0f,
                                            0.0f};
    const auto blocks = [&](const std::string& name, std::size_t) -> PinnedStageBlock {
        if (name == "scene")
            return {&scene_block, sizeof(scene_block)};
        if (name == "billboards")
            return {system_ubo.data(), system_ubo.size() * sizeof(float)};
        if (name == "fx" && system.custom_shader)
            return {fx.data(), fx.size() * sizeof(float)};
        if (name == "particle")
            return {particle_ubo.data(), particle_ubo.size() * sizeof(float)};
        return {};
    };
    push_stage_uniforms(command, pass.compiled->vertex_slots, false, "billboard vertex stage",
                        blocks);
    push_stage_uniforms(command, pass.compiled->fragment_slots, true, "billboard fragment stage",
                        blocks);

    SDL_GPUBufferBinding instance_binding{};
    instance_binding.buffer = pass.instances;
    instance_binding.offset = 0;
    SDL_BindGPUVertexBuffers(render_pass, 0, &instance_binding, 1);

    SDL_GPUBufferBinding index_binding{};
    index_binding.buffer = pass.index_buffer;
    index_binding.offset = 0;
    SDL_BindGPUIndexBuffer(render_pass, &index_binding, SDL_GPU_INDEXELEMENTSIZE_16BIT);

    if (!pass.bound_textures.empty()) {
        SDL_BindGPUFragmentSamplers(render_pass, 0, pass.bound_textures.data(),
                                    static_cast<Uint32>(pass.bound_textures.size()));
    }

    SDL_DrawGPUIndexedPrimitives(render_pass,
                                 static_cast<Uint32>(upstream::billboard_index_data.size()),
                                 system.count, 0, 0, 0);

    if (pass.compiled->add_pipeline) {
        // The pin's own mode-4 wrapper: the primary draw leaves the instance
        // and index buffers bound, so the second pass binds only its
        // pipeline and its own system block before drawing the same
        // instances again. It restores the primary pipeline afterwards, so a
        // caller caching the bound pipeline stays correct.
        SDL_BindGPUGraphicsPipeline(render_pass, pass.compiled->add_pipeline.get());
        SDL_BindGPUFragmentSamplers(render_pass, 0, pass.textures.data(), 1);
        // The stock program's own stages, each at the slots its sidecar
        // kept rather than the Multiply program's.
        push_stage_uniforms(command, pass.compiled->add_vertex_slots, false,
                            "billboard add-pass vertex stage", blocks);
        push_stage_uniforms(command, pass.compiled->add_fragment_slots, true,
                            "billboard add-pass fragment stage", blocks);
        SDL_DrawGPUIndexedPrimitives(render_pass,
                                     static_cast<Uint32>(upstream::billboard_index_data.size()),
                                     system.count, 0, 0, 0);
        SDL_BindGPUGraphicsPipeline(render_pass, pass.compiled->pipeline.get());
    }
}

inline void release_billboard_resources([[maybe_unused]] SDL_GPUDevice* device,
                                        BillboardResources& pass) noexcept {
    release_sprite_fragment_textures(device, pass.textures);
    if (pass.instances)
        SDL_ReleaseGPUBuffer(device, pass.instances);
    if (pass.index_buffer) {
        SDL_ReleaseGPUBuffer(device, pass.index_buffer);
    }
    pass.compiled.reset();
    pass = BillboardResources{};
}

inline void release_billboard_pass(SDL_GPUDevice*, BillboardPass& pass) { pass.reset(); }

} // namespace bbl::pal
