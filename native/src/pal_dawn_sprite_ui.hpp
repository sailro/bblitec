#pragma once

// The Dawn realization of the backend-neutral RmlUi recorder, shared by every
// consumer: the scene renderer, the standalone SpriteRenderer frame driver and
// the Window presenter. The recorder's geometry is premultiplied. A
// single-sample consumer blends each draw directly into its target; a
// multisampled consumer names a layer sample count, and each run then renders
// at that count in the surface format, resolving into the transparent layer
// that composites once over the target (`for_each_ui_run`).

#include <bblite/pal_ui.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <type_traits>
#include <unordered_map>
#include <utility>

// The backend-neutral scissor clamp all RmlUi consumers share.
#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_ui.hpp"
#include "pal_gpu_ui_overlay.hpp"
#include "pal_dawn_shared.hpp"
#include "pal_dawn_ui_backdrop.hpp"
#include "pal_dawn_ui_filter.hpp"
#include "pal_ui_texture_cache.hpp"

namespace bbl::pal {

using SpriteUiDawnTexture = UiDawnTexture;

/**
 * A multisampled consumer's targets in the surface format, recreated when the frame resizes
 * and each allocated once a run needs it: the multisampled one every multisampled run draws
 * into, which a direct run resolves straight into the destination, and the transparent layer a
 * layered run resolves into and composites from.
 */
struct SpriteUiDawnLayer {
    WGPUTexture texture = nullptr;
    WGPUTextureView view = nullptr;
    WGPUTexture multisample = nullptr;
    WGPUTextureView multisample_view = nullptr;
    WGPUBindGroup group = nullptr;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    bool used = false;

    void release() noexcept {
        if (group)
            wgpuBindGroupRelease(group);
        if (multisample_view)
            wgpuTextureViewRelease(multisample_view);
        if (multisample)
            wgpuTextureRelease(multisample);
        if (view)
            wgpuTextureViewRelease(view);
        if (texture)
            wgpuTextureRelease(texture);
        *this = {};
    }
};

struct SpriteUiDawnResources {
    UiBackdropDawnResources backdrop;
    UiFilterDawnResources filters;
    WGPUBindGroupLayout screen_layout = nullptr;
    WGPUBindGroupLayout texture_layout = nullptr;
    WGPUPipelineLayout texture_pipeline_layout = nullptr;
    // The draws' pipelines in the surface format, at the layer's sample count.
    WGPURenderPipeline color_pipeline = nullptr;
    WGPURenderPipeline texture_pipeline = nullptr;
    // A layered consumer's single-sample texture pipeline in the target's
    // format; a direct consumer's `texture_pipeline` already is that one.
    WGPURenderPipeline composite_pipeline = nullptr;
    UiMultiplyPipelines<WGPURenderPipeline> multiply_pipelines{};
    WGPUSampler sampler = nullptr;
    WGPUSampler nearest_sampler = nullptr;
    WGPUBuffer screen = nullptr;
    WGPUBindGroup screen_group = nullptr;
    WGPUBuffer vertices = nullptr;
    WGPUBuffer indices = nullptr;
    SpriteUiDawnLayer layer;
    std::vector<SpriteUiDawnLayer> group_layers;
    UiTargetProfile profile{"dawn"};
    std::unordered_map<std::uint64_t, UiCachedTexture<SpriteUiDawnTexture>> textures;
    std::uint64_t vertex_capacity = 0;
    std::uint64_t index_capacity = 0;
    UiUploadedGeometry geometry;
};

/** The single-sample texture pipeline in the target's format. */
inline WGPURenderPipeline sprite_ui_dawn_target_pipeline(const SpriteUiDawnResources& ui) {
    return ui.composite_pipeline ? ui.composite_pipeline : ui.texture_pipeline;
}

/**
 * The deployed draw module (`shader-builtins-ui.ts`): the textured
 * fragment's stem carries the module, and each pipeline enters it at its
 * own entry point. Its stages' `.slots` sidecars lay the two groups out.
 */
inline constexpr std::array<DawnLayoutStage, 3> sprite_ui_dawn_stages{{
    {"ui.vert", WGPUShaderStage_Vertex},
    {"ui-color.frag", WGPUShaderStage_Fragment},
    {"ui-texture.frag", WGPUShaderStage_Fragment},
}};

inline WGPUShaderModule create_sprite_ui_dawn_module(WGPUDevice device) {
    return load_wgsl_module(device, "ui-texture.frag");
}

inline WGPURenderPipeline
create_sprite_ui_dawn_pipeline(WGPUDevice device, WGPUShaderModule module,
                               const char* fragment_entry, WGPUTextureFormat format,
                               std::uint32_t samples, WGPUPipelineLayout layout,
                               const BlendFactors& factors = ui_source_over) {
    auto attributes = vertex_attribute_array<3>();
    attributes[0] = WGPU_VERTEX_ATTRIBUTE_INIT;
    attributes[0].format = WGPUVertexFormat_Float32x2;
    attributes[0].offset = offsetof(UiRenderVertex, x);
    attributes[0].shaderLocation = 0;
    attributes[1] = WGPU_VERTEX_ATTRIBUTE_INIT;
    attributes[1].format = WGPUVertexFormat_Unorm8x4;
    attributes[1].offset = offsetof(UiRenderVertex, red);
    attributes[1].shaderLocation = 1;
    attributes[2] = WGPU_VERTEX_ATTRIBUTE_INIT;
    attributes[2].format = WGPUVertexFormat_Float32x2;
    attributes[2].offset = offsetof(UiRenderVertex, u);
    attributes[2].shaderLocation = 2;
    WGPUVertexBufferLayout vertex_layout{};
    vertex_layout.arrayStride = sizeof(UiRenderVertex);
    vertex_layout.stepMode = WGPUVertexStepMode_Vertex;
    vertex_layout.attributeCount = attributes.size();
    vertex_layout.attributes = attributes.data();

    const auto blend = blend_state_from(factors);
    WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
    target.format = format;
    target.blend = &blend;
    WGPUFragmentState fragment = WGPU_FRAGMENT_STATE_INIT;
    fragment.module = module;
    fragment.entryPoint = string_view(fragment_entry);
    fragment.targetCount = 1;
    fragment.targets = &target;
    WGPURenderPipelineDescriptor descriptor = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    descriptor.layout = layout;
    descriptor.vertex.module = module;
    descriptor.vertex.entryPoint = string_view("vs");
    descriptor.vertex.bufferCount = 1;
    descriptor.vertex.buffers = &vertex_layout;
    descriptor.fragment = &fragment;
    descriptor.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    descriptor.primitive.cullMode = WGPUCullMode_None;
    descriptor.multisample.count = samples;
    descriptor.multisample.mask = ~0u;
    DawnRenderPipeline pipeline{wgpuDeviceCreateRenderPipeline(device, &descriptor)};
    if (!pipeline)
        dawn_error("wgpuDeviceCreateRenderPipeline UI");
    return pipeline.release();
}

inline WGPUBuffer create_sprite_ui_dawn_buffer(WGPUDevice device, WGPUBufferUsage usage,
                                               std::uint64_t size) {
    WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
    descriptor.usage = usage | WGPUBufferUsage_CopyDst;
    descriptor.size = (size + 3) & ~3ull;
    DawnBuffer buffer{wgpuDeviceCreateBuffer(device, &descriptor)};
    if (!buffer)
        dawn_error("wgpuDeviceCreateBuffer UI");
    return buffer.release();
}

inline WGPUBindGroup create_sprite_ui_dawn_texture_group(DawnDevice& state,
                                                         SpriteUiDawnResources& ui,
                                                         WGPUTextureView view,
                                                         WGPUSampler sampler) {
    std::array<WGPUBindGroupEntry, 2> entries{};
    entries[0] = WGPU_BIND_GROUP_ENTRY_INIT;
    entries[0].binding = 0;
    entries[0].textureView = view;
    entries[1] = WGPU_BIND_GROUP_ENTRY_INIT;
    entries[1].binding = 1;
    entries[1].sampler = sampler;
    WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    descriptor.layout = ui.texture_layout;
    descriptor.entryCount = entries.size();
    descriptor.entries = entries.data();
    DawnBindGroup group{wgpuDeviceCreateBindGroup(state.device, &descriptor)};
    if (!group)
        dawn_error("wgpuDeviceCreateBindGroup UI texture");
    return group.release();
}

inline void create_sprite_ui_dawn_resources(DawnDevice& state, SpriteUiDawnResources& ui,
                                            std::optional<std::uint32_t> layer_samples) {
    if (ui.color_pipeline)
        return;
    // The screen block (group 0) and the texture pair (group 1), as the
    // draw module declares them.
    ui.screen_layout = create_dawn_reflected_layout(state.device, sprite_ui_dawn_stages, 0);
    ui.texture_layout = create_dawn_reflected_layout(state.device, sprite_ui_dawn_stages, 1);

    const std::array<WGPUBindGroupLayout, 2> texture_layouts{ui.screen_layout, ui.texture_layout};
    WGPUPipelineLayoutDescriptor texture_pipeline_descriptor = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    texture_pipeline_descriptor.bindGroupLayoutCount = texture_layouts.size();
    texture_pipeline_descriptor.bindGroupLayouts = texture_layouts.data();
    ui.texture_pipeline_layout =
        wgpuDeviceCreatePipelineLayout(state.device, &texture_pipeline_descriptor);
    if (!ui.texture_pipeline_layout)
        dawn_error("UI texture pipeline layout");

    WGPUShaderModule module = create_sprite_ui_dawn_module(state.device);
    WGPUPipelineLayoutDescriptor color_layout_descriptor = WGPU_PIPELINE_LAYOUT_DESCRIPTOR_INIT;
    color_layout_descriptor.bindGroupLayoutCount = 1;
    color_layout_descriptor.bindGroupLayouts = &ui.screen_layout;
    DawnPipelineLayout color_layout{
        wgpuDeviceCreatePipelineLayout(state.device, &color_layout_descriptor)};
    if (!color_layout)
        dawn_error("UI color pipeline layout");
    const std::uint32_t draw_samples = layer_samples.value_or(1u);
    ui.color_pipeline = create_sprite_ui_dawn_pipeline(
        state.device, module, "fs_color", state.surface_format, draw_samples, color_layout);
    ui.texture_pipeline =
        create_sprite_ui_dawn_pipeline(state.device, module, "fs_texture", state.surface_format,
                                       draw_samples, ui.texture_pipeline_layout);
    if (layer_samples) {
        ui.composite_pipeline =
            create_sprite_ui_dawn_pipeline(state.device, module, "fs_texture", state.surface_format,
                                           1, ui.texture_pipeline_layout);
    }
    color_layout.reset();
    wgpuShaderModuleRelease(module);

    WGPUSamplerDescriptor sampler = WGPU_SAMPLER_DESCRIPTOR_INIT;
    sampler.minFilter = WGPUFilterMode_Linear;
    sampler.magFilter = WGPUFilterMode_Linear;
    sampler.mipmapFilter = WGPUMipmapFilterMode_Nearest;
    sampler.addressModeU = WGPUAddressMode_ClampToEdge;
    sampler.addressModeV = WGPUAddressMode_ClampToEdge;
    sampler.addressModeW = WGPUAddressMode_ClampToEdge;
    ui.sampler = wgpuDeviceCreateSampler(state.device, &sampler);
    if (!ui.sampler)
        dawn_error("wgpuDeviceCreateSampler UI");
    sampler.minFilter = WGPUFilterMode_Nearest;
    sampler.magFilter = WGPUFilterMode_Nearest;
    ui.nearest_sampler = wgpuDeviceCreateSampler(state.device, &sampler);
    if (!ui.nearest_sampler)
        dawn_error("wgpuDeviceCreateSampler UI nearest");

    ui.screen = create_sprite_ui_dawn_buffer(state.device, WGPUBufferUsage_Uniform, 16);
    WGPUBindGroupEntry screen_binding = WGPU_BIND_GROUP_ENTRY_INIT;
    screen_binding.binding = 0;
    screen_binding.buffer = ui.screen;
    screen_binding.size = 16;
    WGPUBindGroupDescriptor screen_group = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
    screen_group.layout = ui.screen_layout;
    screen_group.entryCount = 1;
    screen_group.entries = &screen_binding;
    ui.screen_group = wgpuDeviceCreateBindGroup(state.device, &screen_group);
    if (!ui.screen_group)
        dawn_error("wgpuDeviceCreateBindGroup UI screen");
}

inline void ensure_sprite_ui_dawn_backdrop_pipeline(DawnDevice& state, SpriteUiDawnResources& ui) {
    if (ui.backdrop.pipeline)
        return;
    WGPUShaderModule module = create_sprite_ui_dawn_module(state.device);
    ui.backdrop.pipeline = create_sprite_ui_dawn_pipeline(
        state.device, module, "fs_texture", WGPUTextureFormat_RGBA16Float, 1,
        ui.texture_pipeline_layout, BlendFactors{});
    wgpuShaderModuleRelease(module);
}

/**
 * Fits the layer to the frame and allocates what a run of `composition` draws through: a
 * multisampled run the multisampled texture, a layered run also the transparent layer. Both are
 * in the surface format, BGRA8 or RGBA8 (`select_dawn_surface_configuration`), which WebGPU
 * renders at 4x.
 */
inline void ensure_sprite_ui_dawn_layer(DawnDevice& state, SpriteUiDawnResources& ui,
                                        SpriteUiDawnLayer& layer, std::uint32_t samples,
                                        UiRunComposition composition, std::uint32_t width,
                                        std::uint32_t height) {
    if (layer.width != width || layer.height != height) {
        layer.release();
        layer.width = width;
        layer.height = height;
    }
    layer.used = true;
    const auto make_texture = [&](std::uint32_t texture_samples, WGPUTextureUsage usage,
                                  const char* target) {
        WGPUTextureDescriptor descriptor = WGPU_TEXTURE_DESCRIPTOR_INIT;
        descriptor.dimension = WGPUTextureDimension_2D;
        descriptor.format = state.surface_format;
        descriptor.usage = usage;
        descriptor.size = WGPUExtent3D{width, height, 1};
        descriptor.sampleCount = texture_samples;
        WGPUTexture texture = wgpuDeviceCreateTexture(state.device, &descriptor);
        if (!texture)
            dawn_error("wgpuDeviceCreateTexture UI layer");
        ui.profile.allocated(target, width, height, texture_samples, 4);
        return texture;
    };
    if (samples > 1 && !layer.multisample) {
        layer.multisample = make_texture(samples, WGPUTextureUsage_RenderAttachment, "multisample");
        layer.multisample_view = create_dawn_texture_view(layer.multisample, nullptr);
    }
    if (composition == UiRunComposition::layered && !layer.texture) {
        layer.texture = make_texture(
            1, WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding, "layer");
        layer.view = create_dawn_texture_view(layer.texture, nullptr);
        layer.group = create_sprite_ui_dawn_texture_group(state, ui, layer.view, ui.sampler);
    }
}

/** Fits `buffer` to `required` bytes; true when it was replaced, and holds nothing yet. */
inline bool ensure_sprite_ui_dawn_buffer(WGPUDevice device, WGPUBuffer& buffer,
                                         std::uint64_t& capacity, std::uint64_t required,
                                         WGPUBufferUsage usage) {
    if (buffer && capacity >= required)
        return false;
    // The caller's slot is empty while its replacement is created, which can throw.
    if (buffer)
        wgpuBufferRelease(std::exchange(buffer, nullptr));
    capacity = std::max<std::uint64_t>(4096, capacity);
    while (capacity < required)
        capacity *= 2;
    buffer = create_sprite_ui_dawn_buffer(device, usage, capacity);
    return true;
}

/**
 * Records one UI frame over `target`.
 *
 * `layer_samples` selects the composition: absent, each draw blends directly
 * into the target; present, each run renders at that sample count and
 * composes as `for_each_ui_run` names. An owner passes the same value every
 * frame, because the pipelines keep it. `destination_clear` names the colour
 * a destination holds before the UI: its first run then resolves straight
 * into it. Engine canvas draws (external textures) are the draws the textures
 * cache does not own.
 */
template <typename ExternalTexture = std::nullptr_t>
inline void render_sprite_ui_dawn_frame(DawnDevice& state, WGPUCommandEncoder encoder,
                                        WGPUTexture target_texture, WGPUTextureView target,
                                        SpriteUiDawnResources& ui, const UiRenderFrame& frame,
                                        ExternalTexture external_texture = nullptr,
                                        std::optional<std::uint32_t> layer_samples = std::nullopt,
                                        std::optional<WGPUColor> destination_clear = std::nullopt) {
    prune_ui_texture_cache(ui.textures, [](SpriteUiDawnTexture& texture) { texture.release(); });
    if ((frame.draws.empty() && frame.operations.empty()) || frame.width == 0 ||
        frame.height == 0) {
        ui.filters.begin_frame();
        ui.filters.finish_frame(0);
        for (auto& group : ui.group_layers)
            group.release();
        ui.group_layers.clear();
        return;
    }
    create_sprite_ui_dawn_resources(state, ui, layer_samples);
    if (!frame.backdrops.empty())
        ensure_sprite_ui_dawn_backdrop_pipeline(state, ui);

    // The recorder appended the full-frame composite quad after the RmlUi
    // draws (`frame.composite_first_index` names it), so the aggregate
    // geometry uploads verbatim -- no per-frame copy on this side.
    const std::uint64_t vertex_bytes = frame.vertices.size() * sizeof(UiRenderVertex);
    const std::uint64_t index_bytes = frame.indices.size() * sizeof(std::uint32_t);
    const bool vertices_replaced =
        ensure_sprite_ui_dawn_buffer(state.device, ui.vertices, ui.vertex_capacity, vertex_bytes,
                                     WGPUBufferUsage_Vertex);
    const bool indices_replaced = ensure_sprite_ui_dawn_buffer(
        state.device, ui.indices, ui.index_capacity, index_bytes, WGPUBufferUsage_Index);
    if (ui.geometry.advance(frame, vertices_replaced || indices_replaced)) {
        DawnGpuDevice{state.queue}.write_buffer(ui.vertices, 0, frame.vertices.data(),
                                                vertex_bytes);
        DawnGpuDevice{state.queue}.write_buffer(ui.indices, 0, frame.indices.data(), index_bytes);
    }
    const std::array<float, 4> screen{static_cast<float>(frame.width),
                                      static_cast<float>(frame.height), 0, 0};
    DawnGpuDevice{state.queue}.write_buffer(ui.screen, 0, screen.data(), sizeof(screen));

    for (const UiRenderTexture& source : frame.textures) {
        if (ui.textures.contains(source.id) || !source.rgba)
            continue;
        SpriteUiDawnTexture texture;
        texture.texture =
            upload_dawn_rgba_texture(state.device, state.queue, source.rgba->data(),
                                     source.rgba->size(), source.width, source.height);
        texture.view = create_dawn_texture_view(texture.texture, nullptr);
        texture.group = create_sprite_ui_dawn_texture_group(state, ui, texture.view, ui.sampler);
        texture.nearest_group =
            create_sprite_ui_dawn_texture_group(state, ui, texture.view, ui.nearest_sampler);
        ui.textures.emplace(source.id, UiCachedTexture<SpriteUiDawnTexture>{texture, source.rgba});
    }

    const WGPURenderPipeline target_pipeline = sprite_ui_dawn_target_pipeline(ui);
    const UiDawnTexture root_target{target_texture, target, nullptr, nullptr};
    ui.filters.begin_frame();
    for (auto& group : ui.group_layers)
        group.used = false;
    if (ui.group_layers.size() < frame.layer_count)
        ui.group_layers.resize(frame.layer_count);
    UiRunPolicy policy;
    for_each_ui_segment(
        frame,
        [&](std::size_t draw_begin, std::size_t draw_end, std::uint32_t layer) {
            const auto draw_target =
                ui.filters.target(state.device, encoder, root_target, state.surface_format,
                                  ui.texture_layout, ui.sampler, frame, layer);
            const auto layer_target = ui_layer_target(frame, layer);
            const auto& rect = layer_target.rect;
            const auto width = static_cast<std::uint32_t>(rect.width);
            const auto height = static_cast<std::uint32_t>(rect.height);
            const auto screen = ui.filters.screen_for(state.device, state.queue, ui.screen_layout,
                                                      ui.screen_group, frame, layer);
            auto& run_layer = width != frame.width || height != frame.height
                                  ? ui.group_layers[layer - 1]
                                  : ui.layer;
            policy.segment(
                frame, draw_begin, draw_end, layer_samples.has_value(), draw_target.view == target,
                destination_clear.has_value(), !std::is_same_v<ExternalTexture, std::nullptr_t>,
                ui.textures,
                [&](std::size_t run, std::size_t run_end, UiRunComposition composition) {
                    const bool layered = composition == UiRunComposition::layered;
                    const WGPURenderPipeline texture_pipeline =
                        composition == UiRunComposition::blend ? target_pipeline
                                                               : ui.texture_pipeline;
                    WGPURenderPassColorAttachment attachment =
                        WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                    if (composition != UiRunComposition::blend)
                        ensure_sprite_ui_dawn_layer(state, ui, run_layer, *layer_samples,
                                                    composition, width, height);
                    const auto targets =
                        ui_run_targets(composition, draw_target.view, run_layer.view,
                                       run_layer.multisample_view, destination_clear);
                    attachment.view = targets.draw;
                    attachment.resolveTarget = targets.resolve;
                    attachment.loadOp = targets.clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
                    attachment.storeOp = targets.resolve ? WGPUStoreOp_Discard : WGPUStoreOp_Store;
                    attachment.clearValue = targets.clear.value_or(WGPUColor{});
                    WGPURenderPassDescriptor descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                    descriptor.colorAttachmentCount = 1;
                    descriptor.colorAttachments = &attachment;
                    DawnRenderPass pass{wgpuCommandEncoderBeginRenderPass(encoder, &descriptor)};
                    wgpuRenderPassEncoderSetBindGroup(pass, 0, screen, 0, nullptr);
                    wgpuRenderPassEncoderSetVertexBuffer(pass, 0, ui.vertices, 0, WGPU_WHOLE_SIZE);
                    wgpuRenderPassEncoderSetIndexBuffer(pass, ui.indices, WGPUIndexFormat_Uint32, 0,
                                                        WGPU_WHOLE_SIZE);
                    UiReachedRect reached;
                    for (std::size_t draw_index = run; draw_index < run_end; ++draw_index) {
                        const UiRenderDraw& draw = frame.draws[draw_index];
                        const std::optional<UiScissorRect> scissor =
                            clamped_ui_scissor(draw, width, height);
                        if (!scissor)
                            continue;
                        if (layered)
                            reached.add(frame, draw, *scissor);
                        wgpuRenderPassEncoderSetScissorRect(
                            pass, static_cast<std::uint32_t>(scissor->left),
                            static_cast<std::uint32_t>(scissor->top),
                            static_cast<std::uint32_t>(scissor->width),
                            static_cast<std::uint32_t>(scissor->height));
                        if (draw.texture_id) {
                            const auto owned = ui.textures.find(draw.texture_id);
                            const SpriteUiDawnTexture* texture =
                                owned == ui.textures.end() ? nullptr : &owned->second.resource;
                            if constexpr (!std::is_same_v<ExternalTexture, std::nullptr_t>) {
                                if (!texture)
                                    texture = external_texture(draw.texture_id);
                            }
                            if (!texture)
                                continue;
                            wgpuRenderPassEncoderSetPipeline(pass, texture_pipeline);
                            wgpuRenderPassEncoderSetBindGroup(
                                pass, 1,
                                draw.nearest_sampling ? texture->nearest_group : texture->group, 0,
                                nullptr);
                        } else {
                            wgpuRenderPassEncoderSetPipeline(pass, ui.color_pipeline);
                        }
                        count_gpu_draw(wgpuRenderPassEncoderDrawIndexed, pass, draw.index_count, 1,
                                       draw.first_index, 0, 0);
                    }
                    wgpuRenderPassEncoderEnd(pass);
                    pass.reset();
                    const std::optional<UiScissorRect> composited = reached.rect();
                    if (!layered || !composited)
                        return;

                    WGPURenderPassColorAttachment composite_attachment =
                        WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                    composite_attachment.view = draw_target.view;
                    composite_attachment.loadOp = WGPULoadOp_Load;
                    composite_attachment.storeOp = WGPUStoreOp_Store;
                    WGPURenderPassDescriptor composite_descriptor =
                        WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                    composite_descriptor.colorAttachmentCount = 1;
                    composite_descriptor.colorAttachments = &composite_attachment;
                    DawnRenderPass composite_pass{
                        wgpuCommandEncoderBeginRenderPass(encoder, &composite_descriptor)};
                    wgpuRenderPassEncoderSetPipeline(composite_pass, target_pipeline);
                    wgpuRenderPassEncoderSetBindGroup(composite_pass, 0, screen, 0, nullptr);
                    wgpuRenderPassEncoderSetBindGroup(composite_pass, 1, run_layer.group, 0,
                                                      nullptr);
                    wgpuRenderPassEncoderSetVertexBuffer(composite_pass, 0, ui.vertices, 0,
                                                         WGPU_WHOLE_SIZE);
                    wgpuRenderPassEncoderSetIndexBuffer(composite_pass, ui.indices,
                                                        WGPUIndexFormat_Uint32, 0, WGPU_WHOLE_SIZE);
                    // The composite covers only what the run's draws reached.
                    wgpuRenderPassEncoderSetScissorRect(
                        composite_pass, static_cast<std::uint32_t>(composited->left),
                        static_cast<std::uint32_t>(composited->top),
                        static_cast<std::uint32_t>(composited->width),
                        static_cast<std::uint32_t>(composited->height));
                    count_gpu_draw(wgpuRenderPassEncoderDrawIndexed, composite_pass, 6, 1,
                                   layer_target.composite_first_index, 0, 0);
                    wgpuRenderPassEncoderEnd(composite_pass);
                    composite_pass.reset();
                });
        },
        [&](const UiRenderOperation& operation) {
            policy.operation(frame, operation);
            if (operation.kind == UiRenderOperation::Kind::ResetLayer) {
                ui.filters.reset_layer(operation.index);
            } else if (operation.kind == UiRenderOperation::Kind::Backdrop) {
                render_ui_backdrop_dawn(state.device, encoder, target_texture, target,
                                        state.surface_format, ui.vertices, ui.indices, ui.sampler,
                                        ui.screen_group, ui.texture_layout, target_pipeline,
                                        ui.backdrop, frame, operation.index);
            } else {
                const auto& composite = frame.composites[operation.index];
                if (composite.blend == UiBlendMode::Multiply && !ui.multiply_pipelines.back()) {
                    const DawnShaderModule module{create_sprite_ui_dawn_module(state.device)};
                    for (std::size_t i = 0; i < ui.multiply_pipelines.size(); ++i) {
                        ui.multiply_pipelines[i] = create_sprite_ui_dawn_pipeline(
                            state.device, module, "fs_texture", state.surface_format, 1,
                            ui.texture_pipeline_layout, ui_multiply_blends[i]);
                    }
                }
                render_ui_composite_dawn(
                    state.device, state.queue, encoder, root_target, state.surface_format,
                    ui.vertices, ui.indices, ui.sampler, ui.screen_group, ui.screen_layout,
                    ui.texture_layout,
                    ui_composite_passes(composite, target_pipeline, ui.multiply_pipelines),
                    ui.filters, frame, operation.index);
            }
        });
    ui.filters.finish_frame(frame.composites.size());
    ui.profile.composed(policy.counts);
    for (auto& group : ui.group_layers)
        if (!group.used)
            group.release();
    ui.group_layers.resize(frame.layer_count);
}

inline void release_sprite_ui_dawn_resources(SpriteUiDawnResources& ui) {
    ui.backdrop.release();
    ui.filters.release();
    for (auto& [id, source] : ui.textures) {
        static_cast<void>(id);
        source.resource.release();
    }
    ui.layer.release();
    for (auto& group : ui.group_layers)
        group.release();
    if (ui.indices)
        wgpuBufferRelease(ui.indices);
    if (ui.vertices)
        wgpuBufferRelease(ui.vertices);
    if (ui.screen_group)
        wgpuBindGroupRelease(ui.screen_group);
    if (ui.screen)
        wgpuBufferRelease(ui.screen);
    if (ui.sampler)
        wgpuSamplerRelease(ui.sampler);
    if (ui.nearest_sampler)
        wgpuSamplerRelease(ui.nearest_sampler);
    for (auto pipeline : ui.multiply_pipelines)
        if (pipeline)
            wgpuRenderPipelineRelease(pipeline);
    if (ui.composite_pipeline)
        wgpuRenderPipelineRelease(ui.composite_pipeline);
    if (ui.texture_pipeline)
        wgpuRenderPipelineRelease(ui.texture_pipeline);
    if (ui.color_pipeline)
        wgpuRenderPipelineRelease(ui.color_pipeline);
    if (ui.texture_pipeline_layout)
        wgpuPipelineLayoutRelease(ui.texture_pipeline_layout);
    if (ui.texture_layout)
        wgpuBindGroupLayoutRelease(ui.texture_layout);
    if (ui.screen_layout)
        wgpuBindGroupLayoutRelease(ui.screen_layout);
    ui = {};
}

} // namespace bbl::pal
