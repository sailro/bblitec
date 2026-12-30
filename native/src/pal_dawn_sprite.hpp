#pragma once

// The Sprite2D passes on Dawn (WebGPU): standalone SpriteRenderer contexts
// and the depth-hosted layer lane recorded inside a scene pass.
//
// The mirror of `pal_sdl_gpu_sprite.hpp` for this backend, and separate from
// it for the same reason the two renderers are separate: a `SpriteRenderer`
// is a rendering CONTEXT on the engine, so the drawing has to be recordable
// into a frame somebody else owns. Upstream's loop walks
// `engine._renderingContexts` calling `_update` then `_record`, which is how
// a `SceneContext` and a `SpriteRenderer` share one frame (scene 52).
//
//   `upload_dawn_sprite_pass`  — `_update`: dirty instance data and the
//                                per-layer UBO, which the pinned
//                                `uploadLayer` also builds here because it
//                                depends on the render-target size.
//   `record_dawn_sprite_pass`  — `_record`: bind and draw into a render pass
//                                the caller opened.
//
// Dawn only. Nothing here is shared with SDL_GPU.
//
// The generated WGSL is SDL_GPU-specialized — the layer UBO is declared once
// per stage at `@group(1)` and `@group(3)`, and the atlas pair at
// `@group(2)` — so the bind groups follow that grouping. Both stage bindings
// name the same 64-byte buffer because the payload is identical.

#include <bblite/runtime.hpp>
#include <bblite/upstream/sprite_layer.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <stdexcept>
#include <vector>

#include "pal_dawn_shared.hpp"
#include "pal_gpu_textures.hpp"
#include "pal_gpu_sprites.hpp"

namespace bbl::pal {
/** One atlas upload/sampler owned once by a sprite pass. */
struct DawnSpriteAtlasBindingResources {
    SpriteAtlasHandle handle{};
    WGPUTexture texture = nullptr;
    WGPUTextureView view = nullptr;
    WGPUSampler sampler = nullptr;
    // Render-texture atlases borrow their texture and view from the frame.
    bool owns_texture = true;
};
inline void release_dawn_sprite_atlas_binding_resources(WGPUDevice,
                                                        DawnSpriteAtlasBindingResources&) noexcept;
using DawnSpriteAtlasBinding =
    OwnedGpuRecord<DawnSpriteAtlasBindingResources, std::remove_pointer_t<WGPUDevice>,
                   release_dawn_sprite_atlas_binding_resources>;

/** Per-layer GPU state, matching the pinned `LayerGpu`. */
struct DawnSpriteLayerResources {
    // A standalone layer's pipeline: the uvScroll opt-in widens a layer's
    // stride and adds an attribute, so the layout a pipeline describes is the
    // layer's, not the renderer's. A depth-hosted layer has one per target,
    // which its scene pass holds.
    DawnRenderPipeline pipeline;
    WGPUBuffer instances = nullptr;
    std::uint64_t instance_buffer_bytes = 0;
    WGPUBuffer layer_uniforms = nullptr;
    std::array<float, 16> uploaded_layer_ubo{};
    bool layer_ubo_uploaded = false;
    // Bound beside the fragment uniforms for a custom-shader layer, and
    // null for a plain one, which is the pin's own nullable fx attachment.
    WGPUBuffer fx_uniforms = nullptr;
    WGPUTexture atlas = nullptr;
    WGPUTextureView atlas_view = nullptr;
    WGPUSampler sampler = nullptr;
    // The custom shader's extra textures, in the order they bind after
    // the atlas.
    std::vector<DawnSampledTexture> extras;
    // The one group the program's module declares, and where it sits: 0
    // for a pure-2D layer, 1 behind the depth host's scene group.
    WGPUBindGroup sprite_group = nullptr;
    std::uint32_t sprite_group_index = 0;
    // The groups this layer's pipelines are laid out with: a custom shader
    // adds the fx block and extra pairs to the group, so the interface is the
    // layer's.
    std::vector<WGPUBindGroupLayout> group_layouts;
    // Which layer this belongs to; the SDL_GPU sibling carries the same key
    // and for the same reason -- the pin keys `sr._layerGpu` by the layer.
    Sprite2DLayerHandle layer{};
    std::uint64_t uploaded_version = 0;
    // The record's own pipeline clock, bumped by the generated writers that
    // change fixed-function/layout state; the SDL_GPU sibling keys rebuilds
    // off the same field so a new pipeline-affecting record field has one
    // detector to extend, not two.
    std::uint64_t pipeline_version = 0;
    bool uploaded = false;
    // The custom shader's own clock: seconds since this layer's first
    // frame, which the pin accumulates inside the layer's fx attachment.
    // JavaScript `number` accumulation stays double precision; only the
    // final SpriteFx UBO write narrows to f32.
    double elapsed_ms = 0.0;
};

inline void release_dawn_sprite_layer_resources(WGPUDevice, DawnSpriteLayerResources&) noexcept;
using DawnSpriteLayer = OwnedGpuRecord<DawnSpriteLayerResources, std::remove_pointer_t<WGPUDevice>,
                                       release_dawn_sprite_layer_resources>;

/** One registered `SpriteRenderer`, as GPU resources. */
struct DawnSpritePassResources {
    WGPUBuffer index_buffer = nullptr;
    std::vector<DawnSpriteLayer> layers;
    std::vector<DawnSpriteAtlasBinding> atlases;
    SpriteRendererHandle renderer{};
    // The renderer's layer list this pass was synchronized against; a bump
    // is what makes `sync_dawn_sprite_pass_layers` walk it again.
    std::uint64_t layers_version = 0;
    // The colour attachment's format, so a layer added later builds its
    // pipeline against the same target without the caller threading it back
    // through every frame.
    WGPUTextureFormat target_format = WGPUTextureFormat_Undefined;
};
inline void release_dawn_sprite_pass_resources(WGPUDevice, DawnSpritePassResources&) noexcept;
using DawnSpritePass = OwnedGpuRecord<DawnSpritePassResources, std::remove_pointer_t<WGPUDevice>,
                                      release_dawn_sprite_pass_resources>;

/** Sprite layers attached to the scene's depth-hosted renderable lane. */
struct DawnSceneSpritePassResources {
    WGPUBuffer index_buffer = nullptr;
    std::vector<DawnSpriteLayer> layers;
    std::vector<DawnSpriteAtlasBinding> atlases;
    std::vector<Sprite2DLayerHandle> handles;
    TargetPipelines<DawnPassTarget, SceneSpritePipelines<DawnRenderPipeline>> pipelines;
};
inline void release_dawn_scene_sprite_pass_resources(WGPUDevice,
                                                     DawnSceneSpritePassResources&) noexcept;
using DawnSceneSpritePass =
    OwnedGpuRecord<DawnSceneSpritePassResources, std::remove_pointer_t<WGPUDevice>,
                   release_dawn_scene_sprite_pass_resources>;

inline WGPUBuffer dawn_sprite_uniform_buffer(WGPUDevice device, std::uint64_t size = 64) {
    WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
    descriptor.usage = WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst;
    descriptor.size = size;
    DawnBuffer buffer{wgpuDeviceCreateBuffer(device, &descriptor)};
    if (!buffer)
        dawn_error("wgpuDeviceCreateBuffer sprite uniforms");
    return buffer.release();
}

inline DawnSpriteAtlasBinding
create_dawn_sprite_atlas_binding(WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips,
                                 const Engine& engine, SpriteAtlasHandle handle,
                                 const std::vector<WGPUTexture>& render_textures,
                                 const std::vector<WGPUTextureView>& render_texture_views) {
    const SpriteAtlasRecord& atlas = handle_at(engine.sprite_atlases, handle);
    DawnSpriteAtlasBinding binding{device};
    binding.handle = handle;
    if (atlas.has_render_texture) {
        binding.texture = handle_at(render_textures, atlas.render_texture);
        binding.view = handle_at(render_texture_views, atlas.render_texture);
        binding.owns_texture = false;
    } else {
        // The chain is the record's own `mip_maps`: off for
        // `loadSpriteAtlas`, on for the atlas a node-particle texture block
        // builds through `loadTexture2D`, whose trilinear sampler the layer
        // binds -- so a minified sprite samples the level the browser does.
        // `loadTexture2D` fills the chain at upload, with the pinned blit.
        const std::uint32_t mip_levels = atlas_mip_levels(atlas);
        binding.texture =
            upload_dawn_rgba_texture(device, queue, atlas.rgba->data(), atlas.rgba->size(),
                                     atlas.width, atlas.height, mip_levels);
        generate_mipmaps(device, queue, mips, binding.texture, WGPUTextureFormat_RGBA8Unorm,
                         mip_levels);
        binding.view = create_dawn_texture_view(binding.texture, nullptr);
    }
    binding.sampler = create_texture_sampler(device, atlas.sampler);
    return binding;
}

inline void
release_dawn_sprite_atlas_binding_resources([[maybe_unused]] WGPUDevice device,
                                            DawnSpriteAtlasBindingResources& binding) noexcept {
    if (binding.sampler)
        wgpuSamplerRelease(binding.sampler);
    if (binding.owns_texture && binding.view) {
        wgpuTextureViewRelease(binding.view);
    }
    if (binding.owns_texture && binding.texture) {
        wgpuTextureRelease(binding.texture);
    }
    binding = DawnSpriteAtlasBindingResources{};
}

inline void release_dawn_sprite_atlas_binding(DawnSpriteAtlasBinding& binding) { binding.reset(); }

inline DawnSpriteAtlasBinding&
ensure_dawn_sprite_atlas_binding(WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips,
                                 const Engine& engine, SpriteAtlasHandle handle,
                                 const std::vector<WGPUTexture>& render_textures,
                                 const std::vector<WGPUTextureView>& render_texture_views,
                                 std::vector<DawnSpriteAtlasBinding>& bindings) {
    const auto found = std::find_if(bindings.begin(), bindings.end(),
                                    [&](const DawnSpriteAtlasBinding& candidate) {
                                        return candidate.handle.value == handle.value;
                                    });
    if (found != bindings.end())
        return *found;
    bindings.push_back(create_dawn_sprite_atlas_binding(device, queue, mips, engine, handle,
                                                        render_textures, render_texture_views));
    return bindings.back();
}

inline const DawnSpriteAtlasBinding&
find_dawn_sprite_atlas_binding(const std::vector<DawnSpriteAtlasBinding>& bindings,
                               SpriteAtlasHandle handle) {
    const auto found = std::find_if(bindings.begin(), bindings.end(),
                                    [&](const DawnSpriteAtlasBinding& candidate) {
                                        return candidate.handle.value == handle.value;
                                    });
    if (found == bindings.end()) {
        throw std::runtime_error("Sprite atlas binding is missing.");
    }
    return *found;
}

inline void release_dawn_sprite_atlas_bindings(std::vector<DawnSpriteAtlasBinding>& bindings) {
    for (DawnSpriteAtlasBinding& binding : bindings) {
        release_dawn_sprite_atlas_binding(binding);
    }
    bindings.clear();
}

/** A layer's program on Dawn: the pin's module under its stem, and its two stages. */
struct DawnSpriteProgram {
    std::string vertex;
    std::string fragment;
    DawnSpriteProgram(std::uint32_t custom_shader, const SpriteLayerPipelinePlan& plan)
        : vertex(sprite_program_stem(custom_shader, plan) + ".vert"),
          fragment(sprite_program_stem(custom_shader, plan) + ".frag") {}
    std::array<DawnLayoutStage, 2> stages() const {
        return {{{vertex, WGPUShaderStage_Vertex}, {fragment, WGPUShaderStage_Fragment}}};
    }
};

/**
 * The bind-group layouts one layer's pipeline is laid out with, each from
 * what the program's two stages declare in that group (their `.slots`
 * layout lines). The pin's module declares one group -- 0 for a pure-2D
 * layer, 1 behind the depth host's scene group -- and a group before it
 * lays out empty, which keeps the pipeline layout's group indexes lined up
 * with the module's.
 */
inline std::vector<WGPUBindGroupLayout>
create_dawn_sprite_layer_layouts(WGPUDevice device, const SpriteLayerPipelinePlan& plan,
                                 std::uint32_t custom_shader) {
    const DawnSpriteProgram program(custom_shader, plan);
    const auto stages = program.stages();
    std::vector<WGPUBindGroupLayout> layouts(dawn_reflected_group_count(stages));
    for (std::uint32_t group = 0; group < layouts.size(); ++group)
        layouts[group] = create_dawn_reflected_layout(device, stages, group);
    return layouts;
}

/**
 * One layer's pipeline and the module it names.
 *
 * The uvScroll opt-in widens a layer's instance stride and adds an
 * attribute, so the layout participates in pipeline identity.
 */
inline DawnRenderPipeline create_dawn_sprite_layer_pipeline(WGPUDevice device,
                                                            const DawnSpriteLayerResources& gpu,
                                                            const Sprite2DLayerRecord& layer,
                                                            const DawnPassTarget& target) {
    const SpriteLayerPipelinePlan plan = sprite_layer_pipeline_plan(layer);
    const std::vector<WGPUBindGroupLayout>& group_layouts = gpu.group_layouts;
    const SpriteBlendDescriptor& blend = layer.blend;
    // The program's one module, deployed whole under the fragment stem;
    // both stages enter where it declares them.
    DawnShaderModule module{
        load_wgsl_module(device, DawnSpriteProgram(layer.custom_shader, plan).fragment)};

    // The generated instance layout (sprite_layer.hpp, from
    // sprite-pipeline.ts): the pure-2D attributes at their pinned byte
    // offsets, stepped per instance. Only the float count is translated
    // to this API's vertex formats.
    auto attributes = vertex_attribute_array<upstream::sprite_instance_attributes.size() + 2u>();
    const std::size_t attribute_count = upstream::sprite_instance_attributes.size() +
                                        (plan.has_depth ? 1u : 0u) + (plan.scroll ? 1u : 0u);
    for (std::size_t index = 0; index < attribute_count; ++index) {
        upstream::SpriteInstanceAttribute row{};
        if (index < upstream::sprite_instance_attributes.size()) {
            row = upstream::sprite_instance_attributes[index];
        } else if (plan.has_depth && index == upstream::sprite_instance_attributes.size()) {
            row = upstream::sprite_depth_attribute;
        } else {
            row = upstream::sprite_uvscroll_attribute;
            row.byte_offset = plan.instance_stride_bytes - 2u * sizeof(float);
        }
        WGPUVertexFormat format = WGPUVertexFormat_Float32;
        switch (row.float_count) {
        case 1u:
            format = WGPUVertexFormat_Float32;
            break;
        case 2u:
            format = WGPUVertexFormat_Float32x2;
            break;
        case 3u:
            format = WGPUVertexFormat_Float32x3;
            break;
        case 4u:
            format = WGPUVertexFormat_Float32x4;
            break;
        default:
            throw std::runtime_error("Sprite instance attribute has an unsupported float "
                                     "count.");
        }
        attributes[index] =
            WGPUVertexAttribute{nullptr, format, row.byte_offset, row.shader_location};
    }
    WGPUVertexBufferLayout instance_layout = WGPU_VERTEX_BUFFER_LAYOUT_INIT;
    instance_layout.stepMode = WGPUVertexStepMode_Instance;
    instance_layout.arrayStride = plan.instance_stride_bytes;
    instance_layout.attributeCount = static_cast<std::uint32_t>(attribute_count);
    instance_layout.attributes = attributes.data();

    WGPUBlendState blend_state{};
    blend_state.color.operation = WGPUBlendOperation_Add;
    blend_state.color.srcFactor = dawn_sprite_blend_factor(blend.color.src);
    blend_state.color.dstFactor = dawn_sprite_blend_factor(blend.color.dst);
    blend_state.alpha.operation = WGPUBlendOperation_Add;
    blend_state.alpha.srcFactor = dawn_sprite_blend_factor(blend.alpha.src);
    blend_state.alpha.dstFactor = dawn_sprite_blend_factor(blend.alpha.dst);
    WGPUColorTargetState color_target = WGPU_COLOR_TARGET_STATE_INIT;
    color_target.format = target.color;
    color_target.writeMask = WGPUColorWriteMask_All;
    if (blend.enabled) {
        color_target.blend = &blend_state;
    }
    WGPUFragmentState fragment_state = WGPU_FRAGMENT_STATE_INIT;
    fragment_state.module = module;
    fragment_state.targetCount = 1;
    fragment_state.targets = &color_target;

    WGPUPipelineLayoutDescriptor layout_descriptor = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    layout_descriptor.bindGroupLayoutCount = static_cast<std::uint32_t>(group_layouts.size());
    layout_descriptor.bindGroupLayouts = group_layouts.data();
    DawnPipelineLayout pipeline_layout{wgpuDeviceCreatePipelineLayout(device, &layout_descriptor)};

    WGPURenderPipelineDescriptor descriptor = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    descriptor.layout = pipeline_layout;
    descriptor.vertex.module = module;
    descriptor.vertex.bufferCount = 1;
    descriptor.vertex.buffers = &instance_layout;
    descriptor.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    descriptor.primitive.cullMode = WGPUCullMode_None;
    WGPUDepthStencilState depth_state = WGPU_DEPTH_STENCIL_STATE_INIT;
    depth_state.format = target.depth;
    depth_state.depthCompare = dawn_depth_compare(target.depth_compare);
    depth_state.depthWriteEnabled =
        plan.depth_write ? WGPUOptionalBool_True : WGPUOptionalBool_False;
    descriptor.depthStencil = plan.has_depth ? &depth_state : nullptr;
    descriptor.multisample.count = target.samples;
    descriptor.multisample.mask = 0xFFFFFFFFu;
    descriptor.multisample.alphaToCoverageEnabled =
        plan.has_depth && plan.depth_write && plan.alpha_to_coverage && target.samples > 1u
            ? WGPUOptionalBool_True
            : WGPUOptionalBool_False;
    descriptor.fragment = &fragment_state;
    DawnRenderPipeline pipeline{wgpuDeviceCreateRenderPipeline(device, &descriptor)};
    if (!pipeline) {
        dawn_error("wgpuDeviceCreateRenderPipeline sprite");
    }
    return pipeline;
}

/**
 * The bind-group layouts, buffers and atlas bindings of ONE layer; its
 * pipelines belong to the pass's targets.
 */
inline DawnSpriteLayer build_dawn_sprite_layer(WGPUDevice device, WGPUQueue queue, Engine& engine,
                                               Sprite2DLayerHandle handle,
                                               const DawnSpriteAtlasBinding& atlas_binding) {
    const Sprite2DLayerRecord& layer = handle_at(engine.sprite_layers, handle);
    DawnSpriteLayer gpu{device};
    gpu.layer = handle;
    gpu.pipeline_version = layer.pipeline_version;
    const SpriteLayerPipelinePlan plan = sprite_layer_pipeline_plan(layer);
    gpu.group_layouts = create_dawn_sprite_layer_layouts(device, plan, layer.custom_shader);

    WGPUBufferDescriptor instance_descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
    instance_descriptor.usage = WGPUBufferUsage_Vertex | WGPUBufferUsage_CopyDst;
    instance_descriptor.size =
        static_cast<std::uint64_t>(layer.instance_data.size()) * sizeof(float);
    gpu.instances = wgpuDeviceCreateBuffer(device, &instance_descriptor);
    if (!gpu.instances) {
        dawn_error("wgpuDeviceCreateBuffer sprite instances");
    }
    gpu.instance_buffer_bytes = instance_descriptor.size;
    gpu.layer_uniforms = dawn_sprite_uniform_buffer(device);
    gpu.atlas = atlas_binding.texture;
    gpu.atlas_view = atlas_binding.view;
    gpu.sampler = atlas_binding.sampler;

    for (const PixelsTexture& extra : layer.custom_textures) {
        gpu.extras.push_back(upload_dawn_extra_texture(device, queue, extra));
    }
    if (layer.custom_shader) {
        gpu.fx_uniforms = dawn_sprite_uniform_buffer(device, upstream::sprite_fx_ubo_bytes);
    }
    // The one group the program's module declares, each binding served by
    // the name the pin's composer declares it under.
    const DawnSpriteProgram program(layer.custom_shader, plan);
    const auto stages = program.stages();
    const std::uint32_t groups = static_cast<std::uint32_t>(gpu.group_layouts.size());
    if (groups == 0 || dawn_reflected_layout(stages, groups - 1).empty())
        dawn_error("sprite program " + program.fragment + " declares no group.");
    for (std::uint32_t group = 0; group + 1 < groups; ++group) {
        if (!dawn_reflected_layout(stages, group).empty())
            dawn_error("sprite program " + program.fragment + " declares more than one group.");
    }
    gpu.sprite_group_index = groups - 1;
    gpu.sprite_group = create_dawn_reflected_group(
        device, gpu.group_layouts[gpu.sprite_group_index], stages, gpu.sprite_group_index,
        [&](std::string_view name, WGPUBindGroupEntry& entry) {
            if (name == "L") {
                entry.buffer = gpu.layer_uniforms;
                entry.size = sizeof(gpu.uploaded_layer_ubo);
            } else if (name == "fx" && gpu.fx_uniforms) {
                entry.buffer = gpu.fx_uniforms;
                entry.size = upstream::sprite_fx_ubo_bytes;
            } else if (name == "atlasTex") {
                entry.textureView = gpu.atlas_view;
            } else if (name == "atlasSamp") {
                entry.sampler = gpu.sampler;
            } else {
                return serve_dawn_extra_texture(name, layer.custom_texture_names, gpu.extras,
                                                entry);
            }
            return true;
        });
    return gpu;
}

/** Release one layer's GPU objects. */
inline void release_dawn_sprite_layer_resources([[maybe_unused]] WGPUDevice device,
                                                DawnSpriteLayerResources& layer) noexcept {
    if (layer.sprite_group) {
        wgpuBindGroupRelease(layer.sprite_group);
    }
    release_dawn_extra_textures(layer.extras);
    if (layer.instances)
        wgpuBufferRelease(layer.instances);
    if (layer.layer_uniforms) {
        wgpuBufferRelease(layer.layer_uniforms);
    }
    if (layer.fx_uniforms)
        wgpuBufferRelease(layer.fx_uniforms);
    for (WGPUBindGroupLayout layout : layer.group_layouts) {
        if (layout)
            wgpuBindGroupLayoutRelease(layout);
    }
    layer = DawnSpriteLayerResources{};
}

inline void release_dawn_sprite_layer(DawnSpriteLayer& layer) { layer.reset(); }

/**
 * Rebuilds a layer whose permutation changed, for the group its new program
 * declares; its shader's clock goes on. False when the layer kept its own.
 */
inline bool follow_dawn_sprite_layer_program(WGPUDevice device, WGPUQueue queue, Engine& engine,
                                             const std::vector<DawnSpriteAtlasBinding>& atlases,
                                             DawnSpriteLayer& gpu) {
    const Sprite2DLayerHandle handle = gpu.layer;
    const Sprite2DLayerRecord& layer = handle_at(engine.sprite_layers, handle);
    if (gpu.pipeline_version == layer.pipeline_version)
        return false;
    const double elapsed_ms = gpu.elapsed_ms;
    release_dawn_sprite_layer(gpu);
    gpu = build_dawn_sprite_layer(device, queue, engine, handle,
                                  find_dawn_sprite_atlas_binding(atlases, layer.atlas));
    gpu.elapsed_ms = elapsed_ms;
    return true;
}

/** A standalone layer's pipeline over its renderer's target: one sample, without depth. */
inline DawnRenderPipeline create_standalone_sprite_pipeline(WGPUDevice device, const Engine& engine,
                                                            const DawnSpritePass& pass,
                                                            const DawnSpriteLayer& gpu) {
    return create_dawn_sprite_layer_pipeline(
        device, gpu, handle_at(engine.sprite_layers, gpu.layer),
        DawnPassTarget{pass.target_format, WGPUTextureFormat_Undefined, 1u});
}

/**
 * Bring the pass's per-layer records in step with the renderer's list. Why
 * an entry moves rather than being rebuilt is the SDL_GPU sibling's.
 *
 * Releasing needs no wait here either: a WebGPU object is reference-counted
 * and a submitted command buffer holds its own reference, so releasing one
 * an in-flight frame still reads drops this code's reference and nothing
 * else. (The mesh-set rebuild in `pal_dawn.cpp` waits for a different
 * reason -- it re-uploads INTO buffers in-flight work reads.)
 */
inline void
rebuild_dawn_sprite_pass_layers(WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips,
                                Engine& engine, DawnSpritePass& pass,
                                const std::vector<WGPUTexture>& render_textures,
                                const std::vector<WGPUTextureView>& render_texture_views) {
    reconcile_sprite_membership(
        engine, pass,
        [&](Sprite2DLayerHandle handle) {
            const auto& layer = handle_at(engine.sprite_layers, handle);
            const auto& atlas = ensure_dawn_sprite_atlas_binding(
                device, queue, mips, engine, layer.atlas, render_textures, render_texture_views,
                pass.atlases);
            DawnSpriteLayer gpu = build_dawn_sprite_layer(device, queue, engine, handle, atlas);
            gpu.pipeline = create_standalone_sprite_pipeline(device, engine, pass, gpu);
            return gpu;
        },
        [](DawnSpriteLayer& layer) { release_dawn_sprite_layer(layer); },
        [](const DawnSpriteAtlasBinding& atlas) { return atlas.handle; },
        [](DawnSpriteAtlasBinding& atlas) { release_dawn_sprite_atlas_binding(atlas); });
}

/**
 * The version-guarded form, for the frame loop. Creation calls the rebuild
 * directly, for the reason its SDL_GPU sibling states.
 */
inline void sync_dawn_sprite_pass_layers(WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips,
                                         Engine& engine, DawnSpritePass& pass,
                                         const std::vector<WGPUTexture>& render_textures,
                                         const std::vector<WGPUTextureView>& render_texture_views) {
    const SpriteRendererRecord& renderer = handle_at(engine.sprite_renderers, pass.renderer);
    if (renderer.layers_version != pass.layers_version) {
        rebuild_dawn_sprite_pass_layers(device, queue, mips, engine, pass, render_textures,
                                        render_texture_views);
    }
    for (DawnSpriteLayer& gpu : pass.layers)
        if (follow_dawn_sprite_layer_program(device, queue, engine, pass.atlases, gpu))
            gpu.pipeline = create_standalone_sprite_pipeline(device, engine, pass, gpu);
}

inline DawnSpritePass create_dawn_sprite_pass(
    WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips, Engine& engine,
    SpriteRendererHandle renderer_handle, const std::vector<WGPUTexture>& render_textures,
    const std::vector<WGPUTextureView>& render_texture_views, WGPUTextureFormat target_format) {
    const SpriteRendererRecord& renderer = handle_at(engine.sprite_renderers, renderer_handle);
    if (renderer.layers.empty()) {
        throw std::runtime_error("SpriteRenderer has no layers.");
    }
    DawnSpritePass pass{device};
    pass.renderer = renderer_handle;

    // The shared two-triangle quad every sprite instance draws.
    const std::array<std::uint16_t, 6> quad_indices{0u, 1u, 2u, 0u, 2u, 3u};
    {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.usage = WGPUBufferUsage_Index | WGPUBufferUsage_CopyDst;
        descriptor.size = sizeof(quad_indices);
        pass.index_buffer = wgpuDeviceCreateBuffer(device, &descriptor);
        if (!pass.index_buffer) {
            dawn_error("wgpuDeviceCreateBuffer sprite indices");
        }
        DawnGpuDevice{queue}.write_buffer(pass.index_buffer, 0, quad_indices.data(),
                                          sizeof(quad_indices));
    }

    pass.target_format = target_format;
    rebuild_dawn_sprite_pass_layers(device, queue, mips, engine, pass, render_textures,
                                    render_texture_views);
    return pass;
}

/**
 * `_update`: dirty instance data plus the per-layer UBO, which the pinned
 * `uploadLayer` also builds here because it depends on the target size.
 */
inline void upload_dawn_sprite_layer(WGPUDevice device, WGPUQueue queue, Engine& engine,
                                     Sprite2DLayerHandle handle, DawnSpriteLayer& gpu,
                                     std::uint32_t width, std::uint32_t height, double delta_ms) {
    Sprite2DLayerRecord& layer = handle_at(engine.sprite_layers, handle);
    // sprite-renderable.ts uploadLayer returns here before FX, texture,
    // instance or UBO work. A hidden custom layer pauses its clock.
    if (!layer.visible || layer.count == 0)
        return;
    const std::uint64_t needed_bytes =
        static_cast<std::uint64_t>(layer.instance_data.size()) * sizeof(float);
    if (gpu.instance_buffer_bytes < needed_bytes) {
        WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
        descriptor.usage = WGPUBufferUsage_Vertex | WGPUBufferUsage_CopyDst;
        descriptor.size = needed_bytes;
        WGPUBuffer replacement = wgpuDeviceCreateBuffer(device, &descriptor);
        if (!replacement) {
            dawn_error("wgpuDeviceCreateBuffer grown sprite instances");
        }
        wgpuBufferRelease(gpu.instances);
        gpu.instances = replacement;
        gpu.instance_buffer_bytes = needed_bytes;
        gpu.uploaded = false;
    }
    for (std::size_t extra_index = 0; extra_index < layer.custom_textures.size(); ++extra_index) {
        const PixelsTexture& extra = layer.custom_textures[extra_index];
        DawnSampledTexture& uploaded = gpu.extras[extra_index];
        if (uploaded.uploaded_version != extra.rgba.version()) {
            update_dawn_extra_texture(queue, uploaded, extra);
        }
    }
    if (!gpu.uploaded || gpu.uploaded_version != layer.version) {
        // The shared derivation (`resolve_sprite_instance_upload`) answers
        // which bytes this copy writes, Y-sorted or canonical; only the
        // write call is Dawn's.
        const SpriteInstanceUpload transfer =
            resolve_sprite_instance_upload(engine, layer, gpu.uploaded, gpu.uploaded_version);
        if (transfer.size > 0) {
            DawnGpuDevice{queue}.write_buffer(gpu.instances, transfer.destination_offset,
                                              transfer.source + transfer.source_offset,
                                              transfer.size);
            mark_sprite_dirty_range_consumed(layer);
        }
        gpu.uploaded = true;
        gpu.uploaded_version = layer.version;
    }
    std::array<float, 16> ubo{};
    upstream::build_sprite_layer_ubo(layer, static_cast<float>(width), static_cast<float>(height),
                                     ubo);
    if (!gpu.layer_ubo_uploaded || gpu.uploaded_layer_ubo != ubo) {
        DawnGpuDevice{queue}.write_buffer(gpu.layer_uniforms, 0, ubo.data(), sizeof(ubo));
        gpu.uploaded_layer_ubo = ubo;
        gpu.layer_ubo_uploaded = true;
    }
    // The pin advances the clock and rewrites the fx block here, in
    // `_update`, whether or not the instance data moved.
    if (layer.custom_shader) {
        gpu.elapsed_ms += delta_ms;
        std::array<float, upstream::sprite_fx_ubo_bytes / 4u> fx{};
        upstream::build_sprite_fx_ubo(static_cast<float>(gpu.elapsed_ms / 1000.0),
                                      layer.shader_params, fx);
        DawnGpuDevice{queue}.write_buffer(gpu.fx_uniforms, 0, fx.data(), sizeof(fx));
    }
}

inline void upload_dawn_sprite_pass(WGPUDevice device, WGPUQueue queue, Engine& engine,
                                    DawnSpritePass& pass, std::uint32_t width, std::uint32_t height,
                                    double delta_ms) {
    const SpriteRendererRecord& renderer = handle_at(engine.sprite_renderers, pass.renderer);
    for (std::size_t index = 0; index < renderer.layers.size(); ++index) {
        upload_dawn_sprite_layer(device, queue, engine, renderer.layers[index], pass.layers[index],
                                 width, height, delta_ms);
    }
}

inline void record_dawn_sprite_layer(WGPURenderPassEncoder encoder,
                                     const Sprite2DLayerRecord& layer, const DawnSpriteLayer& gpu,
                                     WGPURenderPipeline pipeline) {
    wgpuRenderPassEncoderSetPipeline(encoder, pipeline);
    wgpuRenderPassEncoderSetBindGroup(encoder, gpu.sprite_group_index, gpu.sprite_group, 0,
                                      nullptr);
    wgpuRenderPassEncoderSetVertexBuffer(encoder, 0, gpu.instances, 0,
                                         static_cast<std::uint64_t>(layer.count) *
                                             layer.instance_floats_per_sprite * sizeof(float));
    wgpuRenderPassEncoderDrawIndexed(encoder, 6, layer.count, 0, 0, 0);
}

/** `_record`: encode the draws into a render pass the caller opened. */
inline void record_dawn_sprite_pass(WGPURenderPassEncoder encoder, Engine& engine,
                                    const DawnSpritePass& pass) {
    const SpriteRendererRecord& renderer = handle_at(engine.sprite_renderers, pass.renderer);

    wgpuRenderPassEncoderSetIndexBuffer(encoder, pass.index_buffer, WGPUIndexFormat_Uint16, 0,
                                        6u * sizeof(std::uint16_t));

    // The list as `begin_sprite_renderer_update` left it this frame: the
    // pin's in-place by-`order` sort, which the GPU records follow.
    for (std::size_t index = 0; index < renderer.layers.size(); ++index) {
        const Sprite2DLayerRecord& layer = engine.sprite_layers[renderer.layers[index].value];
        if (!layer.visible || layer.count == 0) {
            continue;
        }
        const DawnSpriteLayer& gpu = pass.layers[index];
        record_dawn_sprite_layer(encoder, layer, gpu, gpu.pipeline);
    }
}

/** Adds a layer to the scene pass for each of `handles` from `first` on. */
inline void
append_dawn_scene_sprite_layers(WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips,
                                Engine& engine, DawnSceneSpritePass& pass,
                                const std::vector<Sprite2DLayerHandle>& handles, std::size_t first,
                                const std::vector<WGPUTexture>& render_textures,
                                const std::vector<WGPUTextureView>& render_texture_views) {
    pass.layers.reserve(handles.size());
    for (std::size_t index = first; index < handles.size(); ++index) {
        const Sprite2DLayerHandle handle = handles[index];
        const Sprite2DLayerRecord& layer = handle_at(engine.sprite_layers, handle);
        if (layer.depth_mode == Sprite2DDepthMode::none) {
            throw std::runtime_error("A scene-attached Sprite2D layer must have depth enabled.");
        }
        const DawnSpriteAtlasBinding& atlas_binding =
            ensure_dawn_sprite_atlas_binding(device, queue, mips, engine, layer.atlas,
                                             render_textures, render_texture_views, pass.atlases);
        pass.layers.push_back(
            build_dawn_sprite_layer(device, queue, engine, handle, atlas_binding));
        pass.handles.push_back(handle);
    }
}

inline DawnSceneSpritePass
create_dawn_scene_sprite_pass(WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips,
                              Engine& engine, const std::vector<Sprite2DLayerHandle>& handles,
                              const std::vector<WGPUTexture>& render_textures,
                              const std::vector<WGPUTextureView>& render_texture_views) {
    DawnSceneSpritePass pass{device};
    const std::array<std::uint16_t, 6> quad_indices{0u, 1u, 2u, 0u, 2u, 3u};
    WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
    descriptor.usage = WGPUBufferUsage_Index | WGPUBufferUsage_CopyDst;
    descriptor.size = sizeof(quad_indices);
    pass.index_buffer = wgpuDeviceCreateBuffer(device, &descriptor);
    if (!pass.index_buffer) {
        dawn_error("wgpuDeviceCreateBuffer scene sprite indices");
    }
    DawnGpuDevice{queue}.write_buffer(pass.index_buffer, 0, quad_indices.data(),
                                      sizeof(quad_indices));
    append_dawn_scene_sprite_layers(device, queue, mips, engine, pass, handles, 0, render_textures,
                                    render_texture_views);
    return pass;
}

/** Makes a scene's pass follow the depth-hosted layers it draws (`follow_scene_sprite_layers`). */
inline void sync_dawn_scene_sprite_pass(WGPUDevice device, WGPUQueue queue, DawnMipGenerator& mips,
                                        Engine& engine, const Scene& scene,
                                        DawnSceneSpritePass& pass, bool& has_pass,
                                        const std::vector<WGPUTexture>& render_textures,
                                        const std::vector<WGPUTextureView>& render_texture_views) {
    const std::vector<Sprite2DLayerHandle>& members = scene.depth_hosted_sprite_layers;
    follow_scene_sprite_layers(
        pass, has_pass, members,
        [&] {
            return create_dawn_scene_sprite_pass(device, queue, mips, engine, members,
                                                 render_textures, render_texture_views);
        },
        [&](std::size_t first) {
            append_dawn_scene_sprite_layers(device, queue, mips, engine, pass, members, first,
                                            render_textures, render_texture_views);
        });
}

/** The layers' `bind` for `target`: their pipelines, rebuilt once a layer's permutation moved. */
inline void bind_dawn_scene_sprite_pass(WGPUDevice device, WGPUQueue queue, Engine& engine,
                                        DawnSceneSpritePass& pass, const DawnPassTarget& target) {
    require_scene_pass_depth(target.depth != WGPUTextureFormat_Undefined,
                             "depth-hosted sprite layer");
    for (DawnSpriteLayer& gpu : pass.layers)
        if (follow_dawn_sprite_layer_program(device, queue, engine, pass.atlases, gpu))
            pass.pipelines.clear();
    pass.pipelines
        .get(target,
             [](const DawnPassTarget&) { return SceneSpritePipelines<DawnRenderPipeline>{}; })
        .cover(engine, pass.handles, [&](const Sprite2DLayerRecord& layer, std::size_t index) {
            return create_dawn_sprite_layer_pipeline(device, pass.layers[index], layer, target);
        });
}

/**
 * The layers' `update` for a pass over a `width` x `height` `target`. A layer
 * drawn by several passes keeps one block and one instance buffer, which its
 * last update leaves for all of them, as the pin's queue does.
 */
inline void upload_dawn_scene_sprite_pass(WGPUDevice device, WGPUQueue queue, Engine& engine,
                                          DawnSceneSpritePass& pass, const DawnPassTarget& target,
                                          std::uint32_t width, std::uint32_t height,
                                          double delta_ms) {
    bind_dawn_scene_sprite_pass(device, queue, engine, pass, target);
    for (std::size_t index = 0; index < pass.handles.size(); ++index) {
        upload_dawn_sprite_layer(device, queue, engine, pass.handles[index], pass.layers[index],
                                 width, height, delta_ms);
    }
}

inline void record_dawn_scene_sprite_pass(WGPURenderPassEncoder encoder, Engine& engine,
                                          const DawnSceneSpritePass& pass,
                                          const DawnPassTarget& target,
                                          Sprite2DDepthMode depth_mode) {
    const SceneSpritePipelines<DawnRenderPipeline>& pipelines = pass.pipelines.at(target);
    wgpuRenderPassEncoderSetIndexBuffer(encoder, pass.index_buffer, WGPUIndexFormat_Uint16, 0,
                                        6u * sizeof(std::uint16_t));
    // Scene renderables carry fixed order 100/200 from their depth bucket;
    // layer.order belongs only to a standalone SpriteRenderer. Preserve the
    // scene's stable insertion order inside the selected bucket.
    for (std::size_t index = 0; index < pass.handles.size(); ++index) {
        const Sprite2DLayerRecord& layer = engine.sprite_layers[pass.handles[index].value];
        if (layer.depth_mode != depth_mode || !layer.visible || layer.count == 0) {
            continue;
        }
        record_dawn_sprite_layer(encoder, layer, pass.layers[index], pipelines.at(index));
    }
}

inline void release_dawn_scene_sprite_pass_resources([[maybe_unused]] WGPUDevice device,
                                                     DawnSceneSpritePassResources& pass) noexcept {
    for (DawnSpriteLayer& layer : pass.layers)
        release_dawn_sprite_layer(layer);
    pass.layers.clear();
    release_dawn_sprite_atlas_bindings(pass.atlases);
    if (pass.index_buffer) {
        wgpuBufferRelease(pass.index_buffer);
        pass.index_buffer = nullptr;
    }
    pass = DawnSceneSpritePassResources{};
}

inline void release_dawn_sprite_pass_resources([[maybe_unused]] WGPUDevice device,
                                               DawnSpritePassResources& pass) noexcept {
    for (DawnSpriteLayer& layer : pass.layers)
        layer.reset();
    pass.layers.clear();
    release_dawn_sprite_atlas_bindings(pass.atlases);
    if (pass.index_buffer) {
        wgpuBufferRelease(pass.index_buffer);
        pass.index_buffer = nullptr;
    }
    pass = DawnSpritePassResources{};
}

inline void release_dawn_sprite_pass(DawnSpritePass& pass) { pass.reset(); }

} // namespace bbl::pal
