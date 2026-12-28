#include <bblite/features/geometry_velocity.hpp>
#include <bblite/features/render_task_transmission.hpp>
#include <bblite/features/depth_resolve_task.hpp>
#include <bblite/features/thin_instances.hpp>
#include <bblite/features/has_depth_pyramid.hpp>
#include <bblite/features/has_ssr.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>
#include <bblite/features/light_cookies.hpp>
// The Dawn scene renderer's driver: the pass helpers, the pipelines the
// frame run builds and the frame run itself. The feature families it draws
// through are their own files (pal_dawn_scene_<family>.cpp), compiled as
// separate translation units selected by backend-sources.cmake.
#include <bblite/upstream/pinned_surface.hpp>
#include "pal_gpu_samples.hpp"
#include "pal_gpu_common.hpp"
#include "pal_gpu_frame.hpp"
#include "pal_gpu_textures.hpp"
#include "pal_gpu_surface.hpp"
#include "pal_gpu_sprites.hpp"
#include "pal_gpu_vertex.hpp"
#include "pal_gpu_materials.hpp"
#include "pal_gpu_shadows.hpp"
#include "pal_gpu_scene_blocks.hpp"
#include "pal_gpu_picking.hpp"
#include "pal_gpu_targets.hpp"
#include "pal_gpu_pipeline.hpp"
#include "pal_gpu_shader_passes.hpp"
#include "pal_gpu_scene_loop.hpp"
#include <bblite/features/compute_frame_graph.hpp>
#include <bblite/features/frame_post_submit.hpp>
#include <bblite/features/screenshot_capture.hpp>
#include <bblite/features/shadows_csm.hpp>
#include <bblite/features/device_recovery.hpp>
#include <bblite/features/has_billboards.hpp>
#include <bblite/features/has_clustered_lights.hpp>
#include <bblite/features/has_effect_task.hpp>
#include <bblite/features/has_geometry_output.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/has_picking.hpp>
#include <bblite/features/has_post_process.hpp>
#include <bblite/features/has_screen_space.hpp>
#include <bblite/features/has_ssao.hpp>
#include <bblite/features/external_renderables.hpp>
#include <bblite/features/has_splats.hpp>
#include <bblite/features/has_sprite_renderer.hpp>
#include <bblite/features/has_text.hpp>
#include <bblite/features/has_ui.hpp>
#include <bblite/features/mesh_attribute_update.hpp>
#include <bblite/features/mesh_geometry_update.hpp>
#include <bblite/features/offscreen_surfaces.hpp>
#include <bblite/features/texture_pixel_writes.hpp>
#include <bblite/features/workers.hpp>

#include "pal_dawn_scene.hpp"
#include "pal_dawn_presentation.hpp"
#if BBLITE_SCREENSHOT_CAPTURE
#include "pal_dawn_screenshot.hpp"
#endif
#if BBLITE_EXTERNAL_RENDERABLES
#include "pal_dawn_webgpu.hpp"
#endif
#include "pal_transparent_order.hpp"
#if BBLITE_COMPUTE_FRAME_GRAPH
#include <bblite/pal_compute_frame_graph.hpp>
#endif
#if BBLITE_FRAME_POST_SUBMIT
#include <bblite/pal_frame_post_submit.hpp>
#endif

namespace bbl::pal {
inline namespace dawn_scene {

#if (BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER)
#if BBLITE_THIN_INSTANCES
void bind_thin_buffers(DawnMesh& row, const GpuHandle& args) {
    const auto matrix = std::dynamic_pointer_cast<DawnStorageBuffer>(row.thin_pool->gpu_buffer);
    if (!matrix || !matrix->buffer)
        throw std::runtime_error("Thin-instance matrix buffer is unavailable on this device.");
    if (row.instances != matrix->buffer) {
#if BBLITE_HAS_PICKING
        row.release_thin_pick_group();
#endif
        if (row.instances && !row.instance_owner)
            wgpuBufferRelease(row.instances);
        row.instances = matrix->buffer;
    }
    row.instance_owner = matrix;
#if BBLITE_GPU_INSTANCE_COLORS
    const auto colors =
        std::dynamic_pointer_cast<DawnStorageBuffer>(row.thin_pool->color_gpu_buffer);
    row.instance_colors = colors ? colors->buffer.get() : nullptr;
    row.instance_color_owner = colors;
#endif
    const auto indirect = std::dynamic_pointer_cast<DawnStorageBuffer>(args);
    if (args && (!indirect || !indirect->buffer))
        throw std::runtime_error("Thin-instance indirect buffer is unavailable on this device.");
    row.indirect_args = indirect ? indirect->buffer.get() : nullptr;
}
#else
void bind_thin_buffers(DawnMesh&, const GpuHandle&) {}
#endif

void set_task_camera_viewport(WGPURenderPassEncoder pass, const CameraRecord* camera,
                              std::uint32_t target_width, std::uint32_t target_height) {
    set_pass_viewport(pass,
                      upstream::pass_camera_viewport(camera, static_cast<double>(target_width),
                                                     static_cast<double>(target_height)));
}

WGPUBuffer create_buffer(DawnState& state, WGPUBufferUsage usage, const void* data,
                         std::uint64_t size) {
    WGPUBufferDescriptor descriptor = WGPU_BUFFER_DESCRIPTOR_INIT;
    descriptor.usage = usage | WGPUBufferUsage_CopyDst;
    descriptor.size = std::max<std::uint64_t>(4, (size + 3) & ~3ull);
    DawnBuffer buffer{wgpuDeviceCreateBuffer(state.device, &descriptor)};
    if (!buffer)
        dawn_error("wgpuDeviceCreateBuffer");
    if (data) {
        DawnGpuDevice{state.queue}.write_buffer(buffer, 0, data, size);
    }
    return buffer.release();
}

void fill_base_vertex_attributes(WGPUVertexAttribute* attributes) {
    std::uint32_t next = 0;
    const auto attribute = [&](std::uint32_t location, WGPUVertexFormat format,
                               std::uint64_t offset) {
        WGPUVertexAttribute& entry = attributes[next++];
        entry = WGPU_VERTEX_ATTRIBUTE_INIT;
        entry.format = format;
        entry.offset = offset;
        entry.shaderLocation = location;
    };
    attribute(0, WGPUVertexFormat_Float32x3, offsetof(GpuVertex, position));
    attribute(1, WGPUVertexFormat_Float32x3, offsetof(GpuVertex, normal));
    attribute(2, WGPUVertexFormat_Float32x4, offsetof(GpuVertex, tangent));
    attribute(3, WGPUVertexFormat_Float32x2, offsetof(GpuVertex, uv));
    attribute(5, WGPUVertexFormat_Float32x2, offsetof(GpuVertex, uv2));
    attribute(6, WGPUVertexFormat_Float32x4, offsetof(GpuVertex, color));
#if BBLITE_GPU_DEFORMATION
    attribute(8, WGPUVertexFormat_Uint32x4, offsetof(GpuVertex, joint_indices));
    attribute(9, WGPUVertexFormat_Float32x4, offsetof(GpuVertex, weights));
    attribute(10, WGPUVertexFormat_Uint32x4, offsetof(GpuVertex, joint_indices1));
    attribute(11, WGPUVertexFormat_Float32x4, offsetof(GpuVertex, weights1));
#endif
    if (next != base_vertex_attribute_count) {
        dawn_error("The shared stage's vertex table lost a lane.");
    }
}

PipelineKindTraits pipeline_traits(upstream::RenderPipelineKind kind) {
    const RenderPipelineKindTraits traits = pipeline_kind_traits(kind);
    if (traits.family == upstream::RenderMaterialKind::node) {
        dawn_error("render pipeline arm " + std::to_string(static_cast<int>(kind.arm)) +
                   " is not implemented yet.");
    }
    PipelineKindTraits result;
    result.standard = traits.family == upstream::RenderMaterialKind::standard;
    result.transparent = traits.transparent;
    result.cull = dawn_cull_mode(traits.cull);
    result.front = dawn_front_face(traits.clockwise_front_face);
    result.shader = traits.family == upstream::RenderMaterialKind::shader;
    result.shader_a2c = pipeline_kind_wants_a2c(kind);
    // buildPrimitiveState's own table, in WebGPU's names. Every index draws
    // through the loader's uint32 buffer, so a strip's index format is that.
    switch (traits.topology) {
    case MeshTopology::triangles:
        result.topology = WGPUPrimitiveTopology_TriangleList;
        break;
    case MeshTopology::points:
        result.topology = WGPUPrimitiveTopology_PointList;
        break;
    case MeshTopology::lines:
        result.topology = WGPUPrimitiveTopology_LineList;
        break;
    case MeshTopology::line_strip:
        result.topology = WGPUPrimitiveTopology_LineStrip;
        result.strip_index_format = WGPUIndexFormat_Uint32;
        break;
    }
    return result;
}

WGPUBindGroupLayout diagnostic_group_layout(DawnState& state, std::uint32_t group) {
    return state.layouts.group(state.device, {DawnLayoutFamily::diagnostic, 0, group}, [group] {
        return dawn_reflected_layout_entries(diagnostic_stages, group);
    });
}

WGPUPipelineLayout diagnostic_pipeline_layout(DawnState& state) {
    return state.layouts.pipeline(state.device, {DawnLayoutFamily::diagnostic}, [&] {
        return std::vector{diagnostic_group_layout(state, 0), diagnostic_group_layout(state, 1),
                           diagnostic_group_layout(state, 2), diagnostic_group_layout(state, 3)};
    });
}

WGPUTextureSampleType shader_sample_type(upstream::ShaderSamplerSampleType type) {
    switch (type) {
    case upstream::ShaderSamplerSampleType::unfilterable_float:
        return WGPUTextureSampleType_UnfilterableFloat;
    case upstream::ShaderSamplerSampleType::depth:
        return WGPUTextureSampleType_Depth;
    case upstream::ShaderSamplerSampleType::float_sample:
        return WGPUTextureSampleType_Float;
    }
    dawn_error("Unknown shader sampler sample type.");
}

WGPUTextureViewDimension shader_view_dimension(upstream::ShaderSamplerViewDimension dimension) {
    switch (dimension) {
    case upstream::ShaderSamplerViewDimension::texture_2d_array:
        return WGPUTextureViewDimension_2DArray;
    case upstream::ShaderSamplerViewDimension::texture_2d:
        return WGPUTextureViewDimension_2D;
    }
    dawn_error("Unknown shader sampler view dimension.");
}

WGPUBindGroupLayout shader_group_layout(DawnState& state, std::uint32_t variant,
                                        std::size_t group) {
    return state.layouts.group(state.device, {DawnLayoutFamily::shader, variant, group}, [&] {
        const upstream::ShaderVariantInfo& info = upstream::shader_variant_info(variant);
        std::vector<WGPUBindGroupLayoutEntry> entries;
        switch (group) {
        case 1:
            if (info.vertex.present)
                entries.push_back(uniform_layout_entry(0, WGPUShaderStage_Vertex));
            break;
        case 0:
        case 2: {
            const WGPUShaderStage visibility =
                group == 0 ? WGPUShaderStage_Vertex : WGPUShaderStage_Fragment;
            // Each stage's storage follows the texture/sampler pairs.
            std::uint32_t binding = static_cast<std::uint32_t>(info.samplers.size() * 2);
            for (const upstream::ShaderStorageBufferInfo& storage : info.storage_buffers) {
                if (group == 0 ? storage.vertex : storage.fragment)
                    entries.push_back(storage_layout_entry(binding++, visibility));
            }
            for (std::size_t slot = 0; slot < info.samplers.size(); ++slot) {
                const upstream::ShaderSamplerShape shape = slot < info.sampler_shapes.size()
                                                               ? info.sampler_shapes[slot]
                                                               : upstream::ShaderSamplerShape{};
                WGPUBindGroupLayoutEntry texture = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
                texture.binding = static_cast<std::uint32_t>(slot * 2);
                texture.visibility = visibility;
                texture.texture.sampleType = shader_sample_type(shape.sample_type);
                texture.texture.viewDimension = shader_view_dimension(shape.view_dimension);
                entries.push_back(texture);
                WGPUBindGroupLayoutEntry sampler = WGPU_BIND_GROUP_LAYOUT_ENTRY_INIT;
                sampler.binding = static_cast<std::uint32_t>(slot * 2 + 1);
                sampler.visibility = visibility;
                sampler.sampler.type =
                    shape.comparison ? WGPUSamplerBindingType_Comparison
                    : shape.sample_type == upstream::ShaderSamplerSampleType::unfilterable_float
                        ? WGPUSamplerBindingType_NonFiltering
                        : WGPUSamplerBindingType_Filtering;
                entries.push_back(sampler);
            }
            break;
        }
        case 3:
            if (info.fragment.present)
                entries.push_back(uniform_layout_entry(0, WGPUShaderStage_Fragment));
            break;
        default:
            dawn_error("a ShaderMaterial layout has four groups.");
        }
        return entries;
    });
}

WGPUPipelineLayout shader_pipeline_layout_for(DawnState& state, std::uint32_t variant) {
    if (variant >= upstream::shader_variant_count())
        dawn_error("Unknown shader variant id.");
    return state.layouts.pipeline(state.device, {DawnLayoutFamily::shader, variant}, [&] {
        return std::vector{
            shader_group_layout(state, variant, 0), shader_group_layout(state, variant, 1),
            shader_group_layout(state, variant, 2), shader_group_layout(state, variant, 3)};
    });
}

DawnPipeline& pipeline_for(DawnState& state, upstream::RenderPipelineKind kind,
                           std::uint32_t shader_variant,
                           /** Zero asks for the frame's own sample count. */
                           std::uint32_t requested_samples, bool has_depth, bool shadow_pass,
                           std::optional<DawnTaskTarget> target) {
    // The main set is whatever matches the frame; a render-task target
    // that differs gets its own. Written as "matches the frame" rather
    // than "is 4x" so a single-sample run keeps one main set instead of
    // filing every pipeline under the task buckets.
    const std::uint32_t samples = requested_samples == 0 ? state.sample_count : requested_samples;
    const auto color_format =
        target ? target->color
               : (shadow_pass ? WGPUTextureFormat_Undefined : state.frame_color_format);
    const auto depth_format = target ? target->depth
                                     : (shadow_pass ? WGPUTextureFormat_Depth32Float
                                                    : WGPUTextureFormat_Depth24PlusStencil8);
    auto& pipeline_map = state.pipelines;
    const auto pipeline_key =
        std::make_tuple(kind, shader_variant, samples, color_format,
                        has_depth ? depth_format : WGPUTextureFormat_Undefined, shadow_pass,
                        target ? target->depth_compare : std::nullopt);
    const auto existing = pipeline_map.find(pipeline_key);
    if (existing != pipeline_map.end())
        return existing->second;
    const PipelineKindTraits traits = pipeline_traits(kind);
    // Every other family draws through its composed variant pipelines;
    // this one builds ShaderMaterial pipelines alone.
    if (!traits.shader) {
        dawn_error(traits.standard ? "transcribed Standard pipeline requested; the composed "
                                     "variants own every Standard draw."
                                   : "transcribed PBR pipeline requested; the composed "
                                     "variants own every PBR draw.");
    }
    const upstream::ShaderVariantInfo& shader_info = upstream::shader_variant_info(shader_variant);
    if (!shader_info.draw_reachable)
        dawn_error("Shader material draw has no composed program.");

    auto attributes = vertex_attribute_array<base_vertex_attribute_count>();
    fill_base_vertex_attributes(attributes.data());
    std::array<WGPUVertexBufferLayout, vertex_streams.size()> vertex_layouts{};
    vertex_layouts[0].stepMode = WGPUVertexStepMode_Vertex;
    vertex_layouts[0].arrayStride = sizeof(GpuVertex);
    vertex_layouts[0].attributeCount = attributes.size();
    vertex_layouts[0].attributes = attributes.data();
#if BBLITE_GPU_INSTANCING
    // Per-instance world-matrix columns at locations 16-19, exactly
    // like the SDL backend's second vertex buffer.
    auto instance_attributes = vertex_attribute_array<4>();
    for (std::uint32_t column = 0; column < 4; ++column) {
        instance_attributes[column].format = WGPUVertexFormat_Float32x4;
        instance_attributes[column].offset = column * 16;
        instance_attributes[column].shaderLocation = instance_matrix_first_location + column;
    }
    vertex_layouts[1].stepMode = WGPUVertexStepMode_Instance;
    vertex_layouts[1].arrayStride = sizeof(std::array<float, 16>);
    vertex_layouts[1].attributeCount = instance_attributes.size();
    vertex_layouts[1].attributes = instance_attributes.data();
    constexpr std::uint32_t matrix_vertex_buffer_count = 2;
#else
    constexpr std::uint32_t matrix_vertex_buffer_count = 1;
#endif
#if BBLITE_GPU_INSTANCE_COLORS
    // The per-instance RGBA stream the pin's own thin-instance module
    // appends after the matrix lanes, in its own tightly-packed buffer.
    // Only a material that declares the lane widens its layout, exactly as
    // the SDL backend widens that one pipeline: every other pipeline keeps
    // the layout it had, so no draw of theirs owes the slot a buffer.
    WGPUVertexAttribute instance_color_attribute = WGPU_VERTEX_ATTRIBUTE_INIT;
    instance_color_attribute.format = WGPUVertexFormat_Float32x4;
    instance_color_attribute.offset = 0;
    instance_color_attribute.shaderLocation = instance_color_location;
    vertex_layouts[2].stepMode = WGPUVertexStepMode_Instance;
    vertex_layouts[2].arrayStride = sizeof(std::array<float, 4>);
    vertex_layouts[2].attributeCount = 1;
    vertex_layouts[2].attributes = &instance_color_attribute;
    const std::uint32_t vertex_buffer_count =
        shader_info.instance_colors ? matrix_vertex_buffer_count + 1 : matrix_vertex_buffer_count;
#else
    constexpr std::uint32_t vertex_buffer_count = matrix_vertex_buffer_count;
#endif

    if (state.shader_vertex_modules.size() < upstream::shader_variant_count()) {
        state.shader_vertex_modules.resize(upstream::shader_variant_count(), nullptr);
        state.shader_fragment_modules.resize(upstream::shader_variant_count(), nullptr);
    }
    if (!state.shader_vertex_modules[shader_variant]) {
        const std::string base_name = shader_info.name;
        state.shader_vertex_modules[shader_variant] =
            load_wgsl_module(state, (base_name + ".vert").c_str());
    }
    const bool has_color = color_format != WGPUTextureFormat_Undefined;
    const bool wants_fragment = has_color || shader_info.depth_only_fragment;
    if (wants_fragment && !state.shader_fragment_modules[shader_variant]) {
        const std::string base_name = shader_info.name;
        state.shader_fragment_modules[shader_variant] =
            load_wgsl_module(state, (base_name + ".frag").c_str());
    }
    WGPURenderPipelineDescriptor descriptor = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    descriptor.layout = shader_pipeline_layout_for(state, shader_variant);
    descriptor.vertex.module = state.shader_vertex_modules[shader_variant];
    descriptor.vertex.entryPoint = string_view("mainVertex");
    descriptor.vertex.bufferCount = vertex_buffer_count;
    descriptor.vertex.buffers = vertex_layouts.data();

    // The material's own primitive: the pin builds a shader pipeline at
    // `material._topology ?? "triangle-list"`, and a line material is the
    // one reached material that names the second one.
    descriptor.primitive.topology = shader_info.topology == upstream::ShaderTopology::line_list
                                        ? WGPUPrimitiveTopology_LineList
                                        : WGPUPrimitiveTopology_TriangleList;
    descriptor.primitive.frontFace = traits.front;
    // The pinned shader-pipeline mapping drives variant state:
    // backFaceCulling selects the cull mode, and depthWrite=false turns
    // depth writes off (as a transparent draw does).
    descriptor.primitive.cullMode =
        shader_info.back_face_culling ? WGPUCullMode_Back : WGPUCullMode_None;

    const bool depth_write_off = traits.transparent || !shader_info.depth_write;
    WGPUDepthStencilState depth_stencil = WGPU_DEPTH_STENCIL_STATE_INIT;
    depth_stencil.format = depth_format;
    depth_stencil.depthWriteEnabled =
        depth_write_off ? WGPUOptionalBool_False : WGPUOptionalBool_True;
    depth_stencil.depthCompare = dawn_depth_compare(
        target && target->depth_compare ? *target->depth_compare
        : shadow_pass ? pass_depth_compare(true)
                      : shader_info.depth_compare.value_or(pass_depth_compare(false)));
    depth_stencil.depthBias = shader_info.depth_bias;
    depth_stencil.depthBiasSlopeScale = shader_info.depth_bias_slope_scale;
    // Depth-less render-task targets need attachment-compatible
    // pipelines; WebGPU validates what SDL_GPU tolerated.
    descriptor.depthStencil = has_depth ? &depth_stencil : nullptr;

    descriptor.multisample.count = samples;
    descriptor.multisample.mask = ~0u;
    // The one a2c rule (shared GPU helpers): coverage needs samples to
    // spread across; at one sample WebGPU rejects the pipeline outright.
    descriptor.multisample.alphaToCoverageEnabled =
        alpha_to_coverage_enabled(traits.shader_a2c, samples);

    WGPUColorTargetState color_target = WGPU_COLOR_TARGET_STATE_INIT;
    color_target.format = color_format;
    WGPUBlendState blend{};
    if (shader_info.blend) {
        blend = blend_state_from(*shader_info.blend);
        color_target.blend = &blend;
    } else if (traits.transparent || shader_info.alpha_blending) {
        blend = blend_state_from(shader_info.additive_blending ? shader_additive_blend
                                                               : transparent_blend);
        color_target.blend = &blend;
    }
    WGPUFragmentState fragment = WGPU_FRAGMENT_STATE_INIT;
    fragment.module = state.shader_fragment_modules[shader_variant];
    fragment.entryPoint = string_view("mainFragment");
    fragment.targetCount = has_color ? 1u : 0u;
    fragment.targets = has_color ? &color_target : nullptr;
    descriptor.fragment = wants_fragment ? &fragment : nullptr;

    DawnRenderPipeline pipeline{wgpuDeviceCreateRenderPipeline(state.device, &descriptor)};
    if (!pipeline)
        dawn_error("wgpuDeviceCreateRenderPipeline");
    DawnPipeline& slot = pipeline_map[pipeline_key];
    slot.pipeline = pipeline.release();
    return slot;
}

WGPURenderPipeline create_diagnostic_pipeline(DawnState& state, WGPUShaderModule fragment_module,
                                              DiagnosticPipeline culling, std::uint32_t samples,
                                              const WGPUTextureFormat* color_formats,
                                              std::uint32_t color_count) {
    auto attributes = vertex_attribute_array<base_vertex_attribute_count>();
    fill_base_vertex_attributes(attributes.data());
    std::array<WGPUVertexBufferLayout, 2> vertex_layouts{};
    vertex_layouts[0].stepMode = WGPUVertexStepMode_Vertex;
    vertex_layouts[0].arrayStride = sizeof(GpuVertex);
    vertex_layouts[0].attributeCount = attributes.size();
    vertex_layouts[0].attributes = attributes.data();
#if BBLITE_GPU_INSTANCING
    auto instance_attributes = vertex_attribute_array<4>();
    for (std::uint32_t column = 0; column < 4; ++column) {
        instance_attributes[column].format = WGPUVertexFormat_Float32x4;
        instance_attributes[column].offset = column * 16;
        instance_attributes[column].shaderLocation = 16 + column;
    }
    vertex_layouts[1].stepMode = WGPUVertexStepMode_Instance;
    vertex_layouts[1].arrayStride = sizeof(std::array<float, 16>);
    vertex_layouts[1].attributeCount = instance_attributes.size();
    vertex_layouts[1].attributes = instance_attributes.data();
    constexpr std::uint32_t vertex_buffer_count = 2;
#else
    constexpr std::uint32_t vertex_buffer_count = 1;
#endif
    if (!state.vertex_module) {
        state.vertex_module = load_wgsl_module(state, "diagnostic.vert");
    }
    WGPURenderPipelineDescriptor descriptor = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    descriptor.layout = diagnostic_pipeline_layout(state);
    descriptor.vertex.module = state.vertex_module;
    descriptor.vertex.entryPoint = string_view("mainVertex");
    descriptor.vertex.bufferCount = vertex_buffer_count;
    descriptor.vertex.buffers = vertex_layouts.data();
    descriptor.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    descriptor.primitive.frontFace = dawn_front_face(culling == DiagnosticPipeline::back_clockwise);
    descriptor.primitive.cullMode =
        culling == DiagnosticPipeline::double_sided ? WGPUCullMode_None : WGPUCullMode_Back;
    WGPUDepthStencilState depth_stencil = WGPU_DEPTH_STENCIL_STATE_INIT;
    depth_stencil.format = WGPUTextureFormat_Depth24PlusStencil8;
    depth_stencil.depthWriteEnabled = WGPUOptionalBool_True;
    depth_stencil.depthCompare = dawn_depth_compare(upstream::pinned_depth_compare);
    descriptor.depthStencil = &depth_stencil;
    descriptor.multisample.count = samples;
    descriptor.multisample.mask = ~0u;
    std::array<WGPUColorTargetState, 4> color_targets{};
    for (std::uint32_t index = 0; index < color_count; ++index) {
        color_targets[index] = WGPU_COLOR_TARGET_STATE_INIT;
        color_targets[index].format = color_formats[index];
    }
    WGPUFragmentState fragment = WGPU_FRAGMENT_STATE_INIT;
    fragment.module = fragment_module;
    fragment.entryPoint = string_view("mainFragment");
    fragment.targetCount = color_count;
    fragment.targets = color_targets.data();
    descriptor.fragment = &fragment;
    DawnRenderPipeline pipeline{wgpuDeviceCreateRenderPipeline(state.device, &descriptor)};
    if (!pipeline) {
        dawn_error("diagnostic render pipeline creation failed.");
    }
    return pipeline.release();
}
#endif

} // namespace dawn_scene
} // namespace bbl::pal

#if BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER
namespace bbl::pal {
#if BBLITE_HAS_BILLBOARDS
/**
 * The one billboard build path, run by setup and by any frame whose scene has
 * built since (its `renderable_version`): a pass for every system the scene
 * draws, in its order (the rule `follow_billboard_renderables` states for
 * SDL_GPU, whose builds run in place). The realm snapshots what each build
 * reads -- the members and their version, the pass sources and their atlases'
 * shared texels -- so the builds read no realm record when they run as a
 * native job beside the realm (`native`). The atlas reports the chain it
 * allocated, and this state fills it.
 */
static Iteration<bool> sync_dawn_billboard_passes(DawnState& state, const Engine& engine,
                                                  const Scene& scene, bool native) {
    const std::uint64_t version = scene.state->renderable_version;
    const std::vector<BillboardSystemHandle> members = scene.state->billboard_renderables;
    const std::vector<std::size_t> matches =
        billboard_pass_matches(state.billboard_passes, members);
    std::vector<BillboardPassSource> sources;
    std::vector<SharedTexels> texels;
    for (const BillboardSystemHandle handle :
         billboard_members_without_pass(matches, state.billboard_passes.size(), members)) {
        const BillboardPassSource& source =
            sources.emplace_back(billboard_pass_source(engine, handle, state.sample_count));
        texels.push_back(handle_at(engine.sprite_atlases, source.atlas).rgba);
    }
    std::vector<DawnBillboardPass> built;
    built.reserve(sources.size());
    std::vector<std::function<void()>> jobs;
    if (!sources.empty())
        jobs.emplace_back([&] {
            for (std::size_t index = 0; index < sources.size(); ++index) {
                built.push_back(create_dawn_billboard_pass(
                    state.device, state.queue, sources[index], *texels[index],
                    state.frame_color_format, WGPUTextureFormat_Depth24PlusStencil8,
                    state.sample_count));
                generate_mipmaps(state, built.back().atlas, WGPUTextureFormat_RGBA8Unorm,
                                 built.back().atlas_mip_levels);
            }
        });
    auto preparation = run_native_preparation(std::move(jobs), native);
    while (preparation.advance())
        co_yield false;
    adopt_billboard_passes(state.billboard_passes, matches, std::move(built));
    state.billboard_renderable_version = version;
    co_return true;
}
#endif

class DawnSceneRun {

    struct State : FrameSession {
        const bool cpu_profile = environment_variable("BBLITE_CPU_PROFILE") == "1";
        CpuStartupMark cpu_startup_mark{cpu_profile, "dawn"};
        const std::vector<std::shared_ptr<Scene>> active_registered_scenes =
            composited_scenes(engine);
        const std::shared_ptr<Scene> active_scene = active_registered_scenes.front();
        Scene& scene = *active_scene;
        DawnState state;
        std::uint32_t width = 0, height = 0;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        std::unique_ptr<UiRmlRuntime, decltype(&destroy_ui_rml_runtime)> ui_runtime{
            nullptr, &destroy_ui_rml_runtime};
#endif
        upstream::RenderPlan render_plan;
        std::vector<upstream::RenderPlan> overlay_plans;
        std::vector<std::uint64_t> overlay_topology_versions;
        std::uint64_t synced_render_topology_version = 0, synced_draw_list_epoch = 0;
        std::uint32_t synced_material_family_mask = 0;
        CameraPointerState pointer_state;
        SurfaceCameraPointerState surface_pointer_state;
        CameraTraceState camera_trace_state;
        // Each pass's view-projection and scene blocks, which a camera-less
        // pass keeps.
        RetainedSceneBlocks pass_blocks;
        std::vector<float> shader_block_scratch;
        /** The application realm's presentation endpoint, bound for the run; null in a window. */
        OffscreenRun* offscreen = nullptr;
        DawnFramePresentation presentation;
#if BBLITE_HAS_PICKING
#if BBLITE_HAS_BILLBOARDS
        DawnBillboardPickContributor billboard_pick;
#endif
        std::optional<PickHookGuard> pick_hook_guard;
#endif
#if BBLITE_DEVICE_RECOVERY
        std::optional<DrawCountScope> draw_count_scope;
#endif
        explicit State(Engine& target) : FrameSession(target) {}
    } data_;

    struct Frame {
        // Keep construction explicit while optional inspects this nested type.
        Frame() {}
        bool yield_when_skipped = false;
        double benchmark_start = 0, delta_ms = 0, updated = 0, uploaded = 0, written = 0,
               acquired = 0;
        bool capture_ready = false, frame_graph_presented = false;
        PixelViewport surface_extent{};
        CameraPassMatrices frame_camera{};
        ShaderPassMatrices frame_pass_matrices{};
        const Scene* pass_scene = nullptr;
        std::vector<DawnMesh>* pass_meshes = nullptr;
#if BBLITE_NODE_VARIANTS > 0
        NodeMeshBlockCache node_mesh_blocks;
#endif
        WGPUSurfaceTexture surface_texture = WGPU_SURFACE_TEXTURE_INIT;
        DawnTexture surface;
        DawnTextureView surface_view;
        DawnCommandEncoder encoder;
        WGPUTexture capture_source = nullptr;
#if BBLITE_FRAME_POST_SUBMIT
        std::optional<FramePostSubmitScope> post_submit;
#endif
    };
    std::optional<Frame> frame_;
    /** The last frame's capture source while a screenshot waits (`freeze`). */
    DawnTexture frozen_capture_;
    std::uint32_t frozen_capture_width_ = 0, frozen_capture_height_ = 0;
    /** The persistent copy of a capture source that is the frame's own surface texture. */
    DawnTexture frozen_surface_copy_;

    /**
     * Keep the frame's capture source for `freeze`: a persistent texture is
     * kept itself, since a frozen frame draws nothing over it; the surface
     * texture returns to the swapchain at presentation, so it is copied.
     */
    void retain_frozen_capture(WGPUCommandEncoder encoder, WGPUTexture source, WGPUTexture surface,
                               std::uint32_t width, std::uint32_t height) {
        frozen_capture_width_ = width;
        frozen_capture_height_ = height;
        if (source != surface) {
            wgpuTextureAddRef(source);
            frozen_capture_ = source;
            return;
        }
        auto& state = data_.state;
        const WGPUTextureFormat format = wgpuTextureGetFormat(source);
        if (!frozen_surface_copy_ || wgpuTextureGetWidth(frozen_surface_copy_.get()) != width ||
            wgpuTextureGetHeight(frozen_surface_copy_.get()) != height ||
            wgpuTextureGetFormat(frozen_surface_copy_.get()) != format)
            frozen_surface_copy_ = DawnTexture{
                create_frame_texture(state, format, 1u, width, height,
                                     WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc)};
        WGPUTexelCopyTextureInfo from{};
        from.texture = source;
        WGPUTexelCopyTextureInfo to{};
        to.texture = frozen_surface_copy_.get();
        const WGPUExtent3D extent{width, height, 1u};
        wgpuCommandEncoderCopyTextureToTexture(encoder, &from, &to, &extent);
        frozen_capture_ = frozen_surface_copy_.retain();
    }

    /** The frame `prepare` opened; every later stage records into it. */
    Frame& current_frame() {
        if (!frame_)
            throw std::logic_error("Dawn scene stage ran outside an acquired frame.");
        return *frame_;
    }

    /** The run scene's `scene_camera`. */
    CameraRecord* active_camera() { return scene_camera(data_.engine, data_.scene); }

    /** Every task's draw lists, or only those of `only`. */
    void rebuild_task_draw_lists(const std::vector<TaskHandle>* only = nullptr) {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& overlay_plans = data_.overlay_plans;

        if (state.render_tasks.size() < engine.frame_tasks.size()) {
            state.render_tasks.resize(engine.frame_tasks.size());
        }
        for (std::size_t layer = 0; layer < data_.active_registered_scenes.size(); ++layer) {
            const Scene& task_scene = *data_.active_registered_scenes[layer];
            const auto& task_plan = layer == 0 ? render_plan : overlay_plans[layer - 1];
            for (const TaskHandle handle : task_scene.frame_passes()) {
                if (handle.value >= engine.frame_tasks.size()) {
                    throw std::runtime_error("Scene frame task handle is invalid.");
                }
                if (only && std::find(only->begin(), only->end(), handle) == only->end())
                    continue;
                FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                if (task.kind != FrameTaskKind::render && task.kind != FrameTaskKind::geometry) {
                    continue;
                }
                DawnRenderTask& render_task = handle_at(state.render_tasks, handle);
                if (!render_task.view_projection) {
                    render_task.view_projection =
                        create_buffer(state, WGPUBufferUsage_Uniform, nullptr, 64);
                }
                render_task.draw_lists = record_task_draw_lists(task_plan, engine, task);
            }
        }
        retain_task_shader_textures(
            data_.active_registered_scenes, state.shared_shader_material_textures,
            [&](TaskHandle task) -> const upstream::RenderDrawLists& {
                return handle_at(state.render_tasks, task).draw_lists;
            },
            [&](MaterialHandle material) -> DawnSharedShaderMaterialTextures& {
                return ensure_shader_material_textures(state, engine, material);
            });
        state.prune_shared_shader_material_textures();
    }

    void capture_render_state() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& captures = data_.captures;
        [[maybe_unused]] auto& frame = data_.frame;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& width = data_.width;
        [[maybe_unused]] auto& height = data_.height;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] const auto& matrix = current_frame().frame_camera.view_projection;
        [[maybe_unused]] const auto& capture_ready = current_frame().capture_ready;

        if (capture_ready && !captures.render_capture_saved &&
            !frame_options.render_capture_path.empty()) {
            const CameraRecord* camera = active_camera();
            if (!camera) {
                throw std::runtime_error("The render capture records the active camera and the "
                                         "draws it projects; this scene has no active camera.");
            }
            write_render_capture(frame_options.render_capture_path, "dawn", scene, engine, *camera,
                                 render_plan, matrix, static_cast<int>(width),
                                 static_cast<int>(height), frame
#if BBLITE_HAS_TEXT
                                 ,
                                 &state.text->device->owner->capture
#elif BBLITE_NODE_GEOMETRY_VARIANTS > 0
                                 ,
                                 nullptr
#endif
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
                                 ,
                                 &state.node_capture.capture
#endif
            );
            captures.render_capture_saved = true;
        }
    }

    /** One draw's resolved variant and the per-material state its blocks fill. */
    struct DrawBlocks {
        std::size_t variant = npos;
        DawnDrawState* state = nullptr;
    };

    /**
     * The draw-state half of the frame's material dispatch, which setup
     * shares: the variant the draw's material kind resolves and the
     * per-material buffers and group its blocks are written into. Every
     * kind's group binds resources the first frame creates (bone and VAT
     * textures, shadow maps and ESM caster params, frame-graph textures), so
     * setup (`frame` false) makes the buffers only and leaves a draw whose
     * variant or material does not resolve to the frame, which refuses it by
     * name.
     */
    DrawBlocks ensure_draw_state([[maybe_unused]] const Scene& scene,
                                 const upstream::RenderDrawCommand& draw,
                                 [[maybe_unused]] DawnMesh& mesh, [[maybe_unused]] bool frame,
                                 // The pass a frame's group binds for.
                                 [[maybe_unused]] const ShaderPassMatrices* pass = nullptr) {
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] const auto& engine = data_.engine;
        const upstream::RenderMaterialKind kind = draw.item.material_kind;
        if (kind == upstream::RenderMaterialKind::shader)
            return {};
        if (kind == upstream::RenderMaterialKind::standard) {
#if BBLITE_STANDARD_VARIANTS > 0
            // The pin's own per-draw blocks; the transcribed block is retired,
            // so an unresolved draw errors naming the mesh, matching the
            // SDL_GPU backend.
            const std::size_t variant = standard_variant_for_draw(scene, engine, draw);
            if (variant == npos) {
                if (!frame)
                    return {};
                dawn_error("Standard draw for mesh " + std::to_string(draw.item.mesh.value) +
                           ", material " + std::to_string(draw.item.material.value) +
                           " resolves no composed variant: " +
                           standard_variant_request(scene, engine, draw));
            }
            const MaterialRecord* material = handle_find(engine.materials, draw.item.material);
            DawnDrawState& standard_state =
                ensure_standard_draw_buffers(state, mesh, draw.item.material.value, variant);
            // A new emission snapshot of the draw's scene stales every built
            // group, which the encode then rebuilds over the new one.
            if (refresh_area_light_group(state, standard_state, scene)) {
                release_held_groups(standard_state);
                if (standard_state.group)
                    wgpuBindGroupRelease(standard_state.group);
                standard_state.group = nullptr;
            }
            // The bind group builds at encode: a depth-sampled emissive render
            // texture's view resolves only after the frame-graph textures exist.
            // A draw whose variant moved -- a crossing of mesh opacity's 1, or a
            // task drawing the binding it resolved -- builds the new one.
            // Draws alternating variants in one frame swap the groups they
            // built.
            const std::size_t group_key =
                variant * 2 + ((material && material->has_emissive_render_texture) ? 1 : 0);
            if (standard_state.group_key != group_key &&
                !restore_held_group(standard_state, group_key, {}, false))
                hold_current_group(standard_state, false);
            standard_state.group_key = group_key;
            return {variant, &standard_state};
#else
            if (frame)
                dawn_error("Standard draw in a build with no composed variant table; the "
                           "transcribed fragment is retired.");
            return {};
#endif
        }
#if BBLITE_NODE_VARIANTS > 0
        if (kind == upstream::RenderMaterialKind::node) {
            if (!frame && !handle_find(engine.materials, draw.item.material))
                return {};
            // The group itself is built at encode: a receiving graph binds the
            // generators' maps, which the frame graph has not created yet here.
            return {draw.item.shader_variant,
                    &ensure_node_draw_buffers(state, mesh, draw.item.material.value,
                                              upstream::node_variants.at(draw.item.shader_variant),
                                              handle_at(engine.materials, draw.item.material))};
        }
#endif
#if BBLITE_PBR_VARIANTS > 0
        // The pin's own per-draw blocks. The transcribed block is retired: a
        // PBR draw that resolves no variant is an error naming the mesh,
        // matching the SDL_GPU backend.
        pal::PinnedVariantKey pinned_key;
        const std::size_t variant = pinned_variant_for_draw(scene, engine, draw, npos, &pinned_key);
        if (variant == npos) {
            if (!frame)
                return {};
            dawn_error("PBR draw for mesh " + std::to_string(draw.item.mesh.value) + ", material " +
                       std::to_string(draw.item.material.value) +
                       " resolves no pinned variant: " + pal::pinned_variant_request(pinned_key));
        }
        if (frame) {
            const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
            if (pinned_variant_skeleton(variant))
                write_pinned_bone_texture(state, mesh, record);
#if BBLITE_VAT
            // Before the bind group is built: the settings buffer it names has
            // to exist by then, and a cached group keeps the same buffer while
            // the clock is rewritten in place.
            if (pinned_variant_vat(variant))
                write_pinned_vat_texture(state, mesh, record, engine);
#endif
        }
        return {variant,
                &ensure_pinned_draw_bindings(state, mesh, draw.item.material.value, variant,
                                             handle_find(engine.materials, draw.item.material),
                                             /*build_group=*/frame, scene, pass)};
#else
        if (frame)
            dawn_error("PBR draw in a build with no composed variant table; the transcribed "
                       "fragment is retired.");
        return {};
#endif
    }

    /**
     * The block-writing half of the frame's material dispatch: the blocks the
     * draw's material kind owns, into the state `ensure_draw_state` settled.
     * The per-mesh vertex, deformation, instancing and morph state is synced
     * once per frame by the item pass.
     */
    void write_draw_blocks(const upstream::RenderDrawCommand& draw, DawnMesh& mesh,
                           [[maybe_unused]] const DrawBlocks& blocks,
                           const ShaderPassMatrices& pass_matrices,
                           WGPUBuffer pass_uniforms = nullptr) {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& shader_block_scratch = data_.shader_block_scratch;
        [[maybe_unused]] auto& pass_scene = current_frame().pass_scene;
        switch (draw.item.material_kind) {
        case upstream::RenderMaterialKind::shader: {
            if (draw.item.material.value >= engine.materials.size()) {
                // The SDL backend's named refusal: encoding the draw with
                // stale or zero uniforms is the silent alternative.
                pal::refuse_invalid_frame_handle("Shader draw has an invalid material.");
            }
            const MaterialRecord& material = handle_at(engine.materials, draw.item.material);
            const upstream::ShaderVariantInfo& shader_info =
                upstream::shader_variant_info(draw.item.shader_variant);
            const ShaderDrawMatrices shader_matrices(
                *pass_scene, engine, handle_at(engine.meshes, draw.item.mesh), pass_matrices);
            const ShaderPassMatrices shader_pass_matrices = shader_packet_published_matrices(
                draw.item.shader_packet, shader_matrices.apply(pass_matrices));
            DawnShaderBindings& bindings = mesh.shader_bindings[DawnShaderBindingKey{
                draw.item.shader_variant, draw.item.material.value,
                pass_uniforms ? pass_uniforms : state.view_projection}];
            // A block that is exactly the shared scene matrix binds the
            // frame's own buffer and needs no write; everything else -- custom
            // gathers, or several system matrices -- owns the material's
            // buffer and is filled here.
            const auto write_stage_block = [&](const upstream::ShaderVariantStageBlock& block,
                                               DawnBuffer& buffer, std::uint64_t bytes) {
                if (!block.present || block_is_shared_scene_matrix(block)) {
                    return;
                }
                ensure_uniform_buffer(state, buffer, bytes);
                shader_stage_block_floats(block, shader_pass_matrices, material,
                                          shader_block_scratch);
                DawnGpuDevice{state.queue}.write_buffer(
                    buffer.get(), 0, shader_block_scratch.data(),
                    shader_block_scratch.size() * sizeof(float));
            };
            write_stage_block(shader_info.vertex, bindings.vertex_uniforms,
                              shader_vertex_uniform_bytes(shader_info.vertex.float_size));
            write_stage_block(shader_info.fragment, bindings.fragment_uniforms,
                              shader_fragment_uniform_bytes(shader_info.fragment.float_size));
            return;
        }
#if BBLITE_STANDARD_VARIANTS > 0
        case upstream::RenderMaterialKind::standard:
#if BBLITE_STANDARD_SKELETON
            if (upstream::standard_variant_skeleton(upstream::standard_variants[blocks.variant]))
                write_pinned_bone_texture(state, mesh, handle_at(engine.meshes, draw.item.mesh));
#endif
            write_standard_draw_blocks(state, *pass_scene, engine, draw,
                                       blocks.state->mesh_uniforms, *blocks.state);
            return;
#endif
#if BBLITE_NODE_VARIANTS > 0
        case upstream::RenderMaterialKind::node:
            write_node_mesh_block(state,
                                  node_mesh_block_for(current_frame().node_mesh_blocks, *pass_scene,
                                                      engine, draw.item.mesh),
                                  *blocks.state);
            return;
#endif
        default:
#if BBLITE_PBR_VARIANTS > 0
            write_pinned_draw_blocks(state, *pass_scene, engine, draw, blocks.variant,
                                     *blocks.state);
#endif
            return;
        }
    }

    void write_material_uniforms(const upstream::RenderDrawList& list,
                                 const ShaderPassMatrices& pass_matrices,
                                 bool pass_dependent_only = false,
                                 WGPUBuffer pass_uniforms = nullptr) {
        const Scene& pass_scene = *current_frame().pass_scene;
        std::vector<DawnMesh>& pass_meshes = *current_frame().pass_meshes;
        update_material_bindings(pass_scene, data_.engine, list, pass_matrices, pass_meshes,
                                 bind_thin_buffers);
        for (const upstream::RenderDrawCommand& draw : list.commands) {
            if (pass_dependent_only &&
                draw.item.material_kind != upstream::RenderMaterialKind::shader) {
                continue;
            }
            DawnMesh& mesh = pass_meshes[draw.item_index];
            write_draw_blocks(
                draw, mesh,
                ensure_draw_state(pass_scene, draw, mesh, /*frame=*/true, &pass_matrices),
                pass_matrices, pass_uniforms);
        }
    }

    void prepare_pipeline(const Scene& scene, const upstream::RenderDrawCommand& draw,
                          const FrameTaskRecord* task,
                          std::vector<std::function<void()>>& pending) {
        auto& state = data_.state;
        const auto& engine = data_.engine;
        const auto ctx = resolve_prepared_pipeline_context(engine, draw, task);
        std::uint32_t samples = ctx.geometry
                                    ? task_sample_count(state, ctx.geometry->geometry.samples)
                                : ctx.shadow ? 1u
                                             : state.sample_count;
        bool has_depth = true;
        std::optional<DawnTaskTarget> target;
        if (task && task->kind == FrameTaskKind::render && !ctx.shadow) {
            const auto& record = handle_at(engine.render_targets, task->render.target);
            const auto& gpu = handle_at(state.render_targets, task->render.target);
            const auto& depth =
                handle_at(state.render_targets, render_task_depth_target(task->render));
            const bool borrowed = task->render.depth.source == RenderTextureSource::geometry_depth;
            samples = target_sample_count(state, record);
            has_depth = borrowed || depth.depth;
            target = DawnTaskTarget{
                record.has_color ? gpu.color_format : WGPUTextureFormat_Undefined,
                borrowed ? handle_at(state.geometry_tasks, task->render.depth.task).depth_format
                         : depth.depth_format,
                record.depth_compare};
        }
        prepare_scene_draw_pipeline(
            scene, engine, draw, ctx, pending,
            [&]([[maybe_unused]] auto&& prepare, [[maybe_unused]] std::size_t variant) {
#if BBLITE_PBR_VARIANTS > 0
                prepare([&state, variant, kind = ctx.kind, samples, has_depth,
                         geometry = ctx.geometry, shadow_pass = ctx.shadow_pass, esm = ctx.esm,
                         target, a2c = draw.item.alpha_to_coverage] {
                    static_cast<void>(pinned_variant_pipeline(state, variant, kind, samples,
                                                              has_depth, geometry, shadow_pass, esm,
                                                              target, a2c));
                });
#endif
            },
            [&]([[maybe_unused]] auto&& prepare, [[maybe_unused]] std::size_t variant) {
#if BBLITE_STANDARD_VARIANTS > 0
                const bool unfilterable =
                    !ctx.geometry && ctx.material && ctx.material->has_emissive_render_texture;
                prepare([&state, variant, kind = ctx.kind, samples, has_depth, unfilterable,
                         geometry = ctx.geometry, shadow_pass = ctx.shadow_pass, esm = ctx.esm,
                         target, a2c = draw.item.alpha_to_coverage] {
                    static_cast<void>(standard_variant_pipeline(state, variant, kind, samples,
                                                                has_depth, unfilterable, geometry,
                                                                shadow_pass, esm, target, a2c));
                });
#endif
            },
            [&]([[maybe_unused]] auto&& prepare, [[maybe_unused]] std::size_t variant,
                [[maybe_unused]] pal::NodeCasterKind caster,
                [[maybe_unused]] std::size_t geometry_variant) {
#if BBLITE_NODE_VARIANTS > 0
                prepare([&state, variant, kind = ctx.kind, samples, has_depth,
                         shadow_pass = ctx.shadow_pass, caster, esm = ctx.esm,
                         geometry = ctx.geometry, geometry_variant, target] {
                    static_cast<void>(node_variant_pipeline(state, variant, kind, samples,
                                                            has_depth, shadow_pass, caster, esm,
                                                            geometry, geometry_variant, target));
                });
#endif
            },
            [&](auto&& prepare, std::size_t variant) {
                prepare([&state, kind = ctx.kind, variant, samples, has_depth,
                         shadow_pass = ctx.shadow_pass, target] {
                    static_cast<void>(pipeline_for(state, kind, variant, samples, has_depth,
                                                   shadow_pass, target));
                });
            });
    }

public:
    static constexpr FrameAcquirePhase acquire_phase = FrameAcquirePhase::before_encoding;
    explicit DawnSceneRun(Engine& engine) : data_(engine) {}
    bool keep_running() const { return data_.keep_running(); }
    void discard_frame() {
#if BBLITE_FRAME_POST_SUBMIT
        if (frame_ && frame_->post_submit)
            frame_->post_submit->unsubmitted();
#endif
        frame_.reset();
    }
    bool yield_when_skipped() const { return frame_ && frame_->yield_when_skipped; }
    /**
     * A frozen frame (`conduct_frame`): the copy of the last frame's capture
     * source is the screenshot still waiting on it. Another capture, or a
     * screenshot with no frame drawn yet, draws the frame once more.
     */
    bool freeze() {
        return data_.freeze_frame(data_.offscreen, [this] {
            if (!frozen_capture_)
                return false;
            auto& state = data_.state;
            DawnCommandEncoder encoder{wgpuDeviceCreateCommandEncoder(state.device, nullptr)};
            DawnSurfaceCapture capture =
                begin_dawn_surface_capture(state.device, encoder, frozen_capture_.get(),
                                           frozen_capture_width_, frozen_capture_height_);
            DawnCommandBuffer command{wgpuCommandEncoderFinish(encoder, nullptr)};
            submit_dawn_command(state.queue, command);
            finish_dawn_surface_capture(state, capture, frozen_capture_width_,
                                        frozen_capture_height_,
                                        data_.frame_options.screenshot_path);
            return true;
        });
    }

    Iteration<bool> setup() {
        StartupWorkBudget startup_budget;
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& cpu_startup_mark = data_.cpu_startup_mark;
        [[maybe_unused]] auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& width = data_.width;
        [[maybe_unused]] auto& height = data_.height;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& overlay_plans = data_.overlay_plans;
        [[maybe_unused]] auto& overlay_topology_versions = data_.overlay_topology_versions;
        [[maybe_unused]] auto& synced_render_topology_version =
            data_.synced_render_topology_version;
        [[maybe_unused]] auto& synced_draw_list_epoch = data_.synced_draw_list_epoch;
        [[maybe_unused]] auto& synced_material_family_mask = data_.synced_material_family_mask;
        [[maybe_unused]] auto& benchmark_samples = data_.samples_ms;
        [[maybe_unused]] auto& screenshot_path = data_.frame_options.screenshot_path;
        [[maybe_unused]] const auto benchmark = data_.frame_options.benchmarking();
        [[maybe_unused]] auto& benchmark_frames = data_.frame_options.benchmark_frames;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.ui_runtime;
#endif
#if BBLITE_HAS_PICKING && BBLITE_HAS_BILLBOARDS
        [[maybe_unused]] auto& billboard_pick = data_.billboard_pick;
#endif
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        [[maybe_unused]] auto& presentation = data_.presentation;

        reject_unsupported_frame_options(frame_options, "Dawn",
                                         /*supports_single_sample=*/true,
                                         /*supports_copy_task=*/true);
        // Keep every planned wrapper alive through event dispatch. A UI callback
        // may replace the root or finish registering an awaited auxiliary scene;
        // either change rebuilds the backend before stale plans are used again.

        if (scene.transmission_enabled && scene.has_frame_passes() &&
            scene_has_render_frame_pass(engine, scene)) {
            dawn_error("transmission combined with frame-graph tasks is not "
                       "implemented yet.");
        }
        apply_animation_seek(frame_options, scene);

        // Every attachment and pipeline reads this, so it is settled before
        // any of them is created. The count is the generated read of the
        // pin's own surface declaration, not a re-typed 4; there is no
        // capability probe here because WebGPU guarantees 4x support on the
        // surface formats this backend renders to, where SDL_GPU must ask.
        state.sample_count = surface_sample_count(frame_options, engine.options.msaa_samples);

        DeviceOptions device_options = frame_device_options(frame_options);
        device_options.max_vertex_attributes = scene_vertex_attribute_limit();
        // Geometry MRT chains can exceed the default 32-byte color budget;
        // the entry's erased requiredLimits option is derived here from
        // the task records with the WebGPU render-target byte costs
        // (rgba8/bgra8/rgba16f cost 8, r32f 4, r16f 2).
        {
            std::uint32_t color_bytes_per_sample = 0;
            for (const FrameTaskRecord& task : engine.frame_tasks) {
                if (task.kind != FrameTaskKind::geometry)
                    continue;
                std::uint32_t total = 0;
                for (const GeometryTextureDescription& description : task.geometry.attachments) {
                    switch (geometry_texture_format(description)) {
                    case WGPUTextureFormat_R16Float:
                        total += 2;
                        break;
                    case WGPUTextureFormat_R32Float:
                        total += 4;
                        break;
                    default:
                        total += 8;
                        break;
                    }
                }
                if (task.geometry.target.value != invalid_handle) {
                    total += 8;
                }
                color_bytes_per_sample = std::max(color_bytes_per_sample, total);
            }
            if (color_bytes_per_sample > 32) {
                device_options.max_color_attachment_bytes_per_sample = color_bytes_per_sample;
            }
        }
        offscreen = OffscreenRun::current();
        presentation.open(offscreen, engine, screenshot_path, device_options, state);
        cpu_startup_mark("window-device");
        if (startup_budget.exhausted()) {
            co_yield false;
            startup_budget.resume();
        }

        width = state.surface_width;
        height = state.surface_height;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        ui_runtime.reset(create_ui_rml_runtime(engine, state.window, width, height));
        // WebGPU guarantees 4x sampling of the UI layer's surface format.
        state.ui_samples = frame_options.page_ui_sample_count();
#endif

#if BBLITE_HAS_SPRITE_RENDERER
        // Sprite rendering contexts and their render targets may be created by a
        // before-render callback. Mirror all newly appended CPU records in handle
        // order both here and immediately after each callback run.
        sync_dawn_scene_sprites(state, engine);
#endif

        // Shared frame targets: 4x MSAA color (surface format, or linear
        // rgba16float for transmission frames whose multisampled texture
        // feeds the grab and the per-sample image processing) and the
        // browser's depth24plus-stencil8 depth buffer.
        state.frame_color_format = scene.linear_scene_color_enabled()
                                       ? WGPUTextureFormat_RGBA16Float
                                       : state.surface_format;
        recreate_dawn_scene_targets(state, scene, width, height);
        if (scene.transmission_enabled && !scene.has_frame_passes()) {
            // The pinned refraction target: the shared fixed-extent,
            // shortened-chain contract (shared GPU helpers), rgba16float.
            state.transmission_mip_count = transmission_grab_mip_count();
            WGPUTextureDescriptor transmission_descriptor = WGPU_TEXTURE_DESCRIPTOR_INIT;
            transmission_descriptor.usage =
                WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_TextureBinding;
            transmission_descriptor.size = {
                transmission_grab_size,
                transmission_grab_size,
                1,
            };
            transmission_descriptor.format = WGPUTextureFormat_RGBA16Float;
            transmission_descriptor.mipLevelCount = state.transmission_mip_count;
            state.transmission_color =
                wgpuDeviceCreateTexture(state.device, &transmission_descriptor);
            if (!state.transmission_color) {
                dawn_error("wgpuDeviceCreateTexture transmission color");
            }
            state.transmission_color_view =
                create_dawn_texture_view(state.transmission_color, nullptr);
        }
#if BBLITE_HAS_SPRITE_RENDERER
        sync_dawn_scene_sprite_pass(
            state.device, state.queue, state.mips, engine, scene, state.scene_sprite_pass,
            state.has_scene_sprite_pass, state.scene_sprite_renderable_version,
            state.sprite_render_textures, state.sprite_render_texture_views,
            state.frame_color_format, WGPUTextureFormat_Depth24PlusStencil8, state.sample_count);
#endif

        state.view_projection = create_buffer(state, WGPUBufferUsage_Uniform, nullptr, 64);
        state.white_texture =
            create_solid_texture(state, {255, 255, 255, 255}, WGPUTextureFormat_RGBA8Unorm, 1);
        state.white_view = create_dawn_texture_view(state.white_texture, nullptr);
        state.black_texture =
            create_solid_texture(state, {0, 0, 0, 255}, WGPUTextureFormat_RGBA8Unorm, 1);
        state.black_view = create_dawn_texture_view(state.black_texture, nullptr);
        state.normal_flat_texture =
            create_solid_texture(state, {128, 128, 255, 255}, WGPUTextureFormat_RGBA8Unorm, 1);
        state.normal_flat_view = create_dawn_texture_view(state.normal_flat_texture, nullptr);
        const auto cube_view = [&](WGPUTexture texture) {
            WGPUTextureViewDescriptor cube_descriptor = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
            cube_descriptor.dimension = WGPUTextureViewDimension_Cube;
            cube_descriptor.arrayLayerCount = 6;
            return create_dawn_texture_view(texture, &cube_descriptor);
        };
        state.black_cube =
            create_solid_texture(state, {0, 0, 0, 255}, WGPUTextureFormat_RGBA8Unorm, 6);
        state.black_cube_view = cube_view(state.black_cube);
        const std::vector<std::uint8_t> zero_rgba16f(8, 0);
        // `upload_environment` replaces this cube only when the scene carries
        // an environment. Without one the pin composes no IBL arm
        // (pbr-compose.ts `_hasIbl` needs PBR_HAS_ENV), so no variant samples
        // it; it only fills the superset layout's slot.
        state.environment_cube =
            create_solid_texture(state, zero_rgba16f, WGPUTextureFormat_RGBA16Float, 6);
        state.environment_cube_view = cube_view(state.environment_cube);
        state.brdf_texture =
            create_solid_texture(state, zero_rgba16f, WGPUTextureFormat_RGBA16Float, 1);
        state.brdf_view = create_dawn_texture_view(state.brdf_texture, nullptr);
        {
            WGPUSamplerDescriptor sampler_descriptor = WGPU_SAMPLER_DESCRIPTOR_INIT;
            sampler_descriptor.addressModeU = WGPUAddressMode_Repeat;
            sampler_descriptor.addressModeV = WGPUAddressMode_Repeat;
            sampler_descriptor.addressModeW = WGPUAddressMode_Repeat;
            sampler_descriptor.magFilter = WGPUFilterMode_Linear;
            sampler_descriptor.minFilter = WGPUFilterMode_Linear;
            sampler_descriptor.mipmapFilter = WGPUMipmapFilterMode_Linear;
            state.default_sampler = wgpuDeviceCreateSampler(state.device, &sampler_descriptor);
            sampler_descriptor.addressModeU = WGPUAddressMode_ClampToEdge;
            sampler_descriptor.addressModeV = WGPUAddressMode_ClampToEdge;
            sampler_descriptor.addressModeW = WGPUAddressMode_ClampToEdge;
            state.clamp_sampler = wgpuDeviceCreateSampler(state.device, &sampler_descriptor);
            sampler_descriptor.lodMaxClamp = 0.0f;
            state.ground_sampler = wgpuDeviceCreateSampler(state.device, &sampler_descriptor);
            WGPUSamplerDescriptor nearest_descriptor = WGPU_SAMPLER_DESCRIPTOR_INIT;
            state.nearest_sampler = wgpuDeviceCreateSampler(state.device, &nearest_descriptor);
#if BBLITE_HAS_POST_PROCESS
            WGPUSamplerDescriptor post_process_descriptor = WGPU_SAMPLER_DESCRIPTOR_INIT;
            post_process_descriptor.magFilter = WGPUFilterMode_Linear;
            post_process_descriptor.minFilter = WGPUFilterMode_Linear;
            state.post_process_bilinear_sampler =
                wgpuDeviceCreateSampler(state.device, &post_process_descriptor);
#endif
            // The pinned scene-color sampler: repeat trilinear with the
            // shared anisotropy (getTrilinearAnisotropicSampler).
            WGPUSamplerDescriptor transmission_descriptor = WGPU_SAMPLER_DESCRIPTOR_INIT;
            transmission_descriptor.addressModeU = WGPUAddressMode_Repeat;
            transmission_descriptor.addressModeV = WGPUAddressMode_Repeat;
            transmission_descriptor.addressModeW = WGPUAddressMode_Repeat;
            transmission_descriptor.magFilter = WGPUFilterMode_Linear;
            transmission_descriptor.minFilter = WGPUFilterMode_Linear;
            transmission_descriptor.mipmapFilter = WGPUMipmapFilterMode_Linear;
            transmission_descriptor.maxAnisotropy =
                static_cast<std::uint16_t>(transmission_sampler_max_anisotropy);
            state.transmission_sampler =
                wgpuDeviceCreateSampler(state.device, &transmission_descriptor);
        }
#if BBLITE_GPU_MORPH_STORAGE
        {
            const std::array<float, 1> zero_delta{0.0f};
            state.empty_morph_deltas = create_buffer(state, WGPUBufferUsage_Storage,
                                                     zero_delta.data(), sizeof(zero_delta));
            state.empty_morph_weights =
                create_buffer(state, WGPUBufferUsage_Storage, empty_morph_weight_data.data(),
                              sizeof(empty_morph_weight_data));
        }
#endif
        // Environment and reflection-cube decoding and uploads read these
        // snapshots and write backend state only; a native job needs the
        // device's implicit synchronization. Mesh uploads bind the reflection
        // cubes, so this job finishes before them.
        const bool native_preparation =
            wgpuDeviceHasFeature(state.device, WGPUFeatureName_ImplicitDeviceSynchronization);
        {
            const EnvironmentState environment = scene.environment;
            const auto reflection_cubes = engine.reflection_cubes;
            std::vector<std::function<void()>> environment_jobs;
            environment_jobs.emplace_back([&] {
                upload_environment(state, environment);
                upload_brdf(state, environment);
#if BBLITE_RECT_AREA_LIGHTS
                // The startup scene's area resources, read and uploaded
                // here rather than on its first frame.
                prepare_area_lighting(state, scene, engine);
#endif
                state.reflection_cubes.reserve(reflection_cubes.size());
                state.reflection_cube_views.reserve(reflection_cubes.size());
                for (const auto& cube : reflection_cubes) {
                    WGPUTexture texture = upload_reflection_cube(state, cube);
                    state.reflection_cubes.push_back(texture);
                    state.reflection_cube_views.push_back(cube_view(texture));
                }
            });
            auto environment_preparation =
                run_native_preparation(std::move(environment_jobs), native_preparation);
            while (environment_preparation.advance())
                co_yield false;
        }
        cpu_startup_mark("environment");
        if (startup_budget.exhausted()) {
            co_yield false;
            startup_budget.resume();
        }

        // Each registered scene owns its draw plan and frame graph.

        synced_render_topology_version = scene.render_topology_version;
        synced_draw_list_epoch = engine.draw_list_epoch;
        // For the post-registration family guard the topology update runs,
        // exactly as the SDL backend tracks it.
        synced_material_family_mask = scene.material_family_mask;

        const auto initialize_render_tasks = [&] {
            state.release_render_tasks();
            state.render_tasks.resize(engine.frame_tasks.size());
            for (const TaskHandle handle : scene.frame_passes()) {
                const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                if (task.kind == FrameTaskKind::render) {
                    DawnRenderTask& render_task = handle_at(state.render_tasks, handle);
                    render_task.view_projection =
                        create_buffer(state, WGPUBufferUsage_Uniform, nullptr, 64);
                }
            }
            rebuild_task_draw_lists();
        };
        {
            const auto prepare_images =
                [&state](std::span<const PreparedSceneTextureSource> batch) {
                    std::vector<DawnTexture> results;
                    results.reserve(batch.size());
                    for (const PreparedSceneTextureSource& source : batch) {
                        std::uint32_t mips = 1;
                        results.emplace_back(upload_material_texture(state, source.data,
                                                                     source.srgb, source.fallback,
                                                                     mips, source.decoded.get()));
                    }
                    return results;
                };
            render_plan = upstream::build_render_plan(scene, engine);
            // Validate every item's kind and variant before uploading anything.
            validate_render_plan_items(render_plan);
            cpu_startup_mark("render-plan");
            auto uploads = upload_scene_meshes(
                engine, active_registered_scenes, render_plan, state.meshes, overlay_plans,
                state.overlay_meshes, overlay_topology_versions, state.shared_material_images,
                prepare_images,
                [&](const upstream::RenderItem& item) {
                    return upload_dawn_scene_mesh(state, engine, item);
                },
                native_preparation);
            while (uploads.advance())
                co_yield false;
#if BBLITE_PINNED_MATERIALS
            state.overlay_frames.resize(overlay_plans.size());
#endif
            cpu_startup_mark("mesh-uploads");
            initialize_render_tasks();
            cpu_startup_mark("draw-lists-ready");
        }

        if (!engine.render_targets.empty())
            create_frame_graph_textures(state, engine, width, height);
        {
            std::vector<std::function<void()>> background_jobs;
#if BBLITE_PINNED_BACKGROUNDS
            // The background arms read the environment uploaded above and write
            // only `background_arms`; the layout cache they share with the
            // pipelines synchronizes itself.
            const EnvironmentState environment = scene.environment;
            state.background_draws = pal::select_pinned_backgrounds(frame_options, environment);
            auto background_arms =
                pal::pinned_background_arm_buffers(state.background_draws, scene);
            if (!background_arms.empty())
                background_jobs.emplace_back([&] {
                    initialize_dawn_backgrounds(state, environment, std::move(background_arms));
                });
#endif
            // The blit pipeline each copy task draws its target with, keyed by
            // the target's format and sample count.
            std::vector<std::function<void()>> blit_jobs;
            for (const auto& layer_scene : active_registered_scenes) {
                for (const TaskHandle handle : layer_scene->frame_passes()) {
                    const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                    if (task.kind != FrameTaskKind::copy ||
                        task.copy.target.value == invalid_handle ||
                        frame_options.skip_copy_task(task.copy))
                        continue;
                    const RenderTargetRecord& target =
                        handle_at(engine.render_targets, task.copy.target);
                    const std::uint32_t samples = target_sample_count(state, target);
                    const WGPUTextureFormat format =
                        target.swapchain
                            ? state.surface_format
                            : handle_at(state.render_targets, task.copy.target).color_format;
                    blit_jobs.emplace_back([&state, format, samples] {
                        static_cast<void>(blit_pipeline_for(state, format, samples));
                    });
                }
            }
            auto preparation = prepare_scene_pipelines(
                engine, active_registered_scenes, render_plan, overlay_plans,
                [&](TaskHandle handle) -> const upstream::RenderDrawLists& {
                    return handle_at(state.render_tasks, handle).draw_lists;
                },
                [&](const Scene& layer_scene, const upstream::RenderDrawCommand& draw,
                    const FrameTaskRecord* task, std::vector<std::function<void()>>& jobs) {
                    prepare_pipeline(layer_scene, draw, task, jobs);
                },
                std::move(background_jobs), std::move(blit_jobs), native_preparation);
            while (preparation.advance())
                co_yield false;
        }
#if BBLITE_RENDERER_VOLUMETRIC_FOG
        if (scene.volumetric_fog) {
            prepare_volumetric_fog_surfaces_before_opaque(state, engine, scene);
        }
#endif
        // Each draw's per-material blocks and group, which the first frame
        // would otherwise create before writing their contents. They read
        // realm records, so they are made here between yields.
        {
            auto draw_states = prepare_scene_pipeline_draws(
                engine, scene, render_plan,
                [&](TaskHandle handle) -> const upstream::RenderDrawLists& {
                    return handle_at(state.render_tasks, handle).draw_lists;
                },
                [&](const upstream::RenderDrawCommand& draw, const FrameTaskRecord*) {
                    if (draw.item_index < state.meshes.size())
                        static_cast<void>(ensure_draw_state(
                            scene, draw, state.meshes[draw.item_index], /*frame=*/false));
                });
            while (draw_states.advance())
                co_yield false;
        }
        cpu_startup_mark("draw-pipelines");
#if BBLITE_HAS_BILLBOARDS
        {
            // The systems the scene draws by now build their passes here, off
            // the realm, rather than inside the first frame.
            auto billboard_preparation =
                sync_dawn_billboard_passes(state, engine, scene, native_preparation);
            while (billboard_preparation.advance())
                co_yield false;
        }
#endif
        cpu_startup_mark("shaders-pipelines");
#if BBLITE_HAS_TEXT
        state.text = std::make_unique<DawnTextRenderer>(
            state.device, state.queue, !environment_variable("BBLITE_RENDER_CAPTURE").empty());
        state.text->device->color_format = state.frame_color_format;
        state.text->device->depth_format = WGPUTextureFormat_Depth24PlusStencil8;
        const std::string text_color_format =
            state.frame_color_format == WGPUTextureFormat_BGRA8Unorm ? "bgra8unorm"
            : state.frame_color_format == WGPUTextureFormat_RGBA8Unorm
                ? "rgba8unorm"
                : throw std::runtime_error("Unrepresented default text color target.");
        bind_scene_text_surface(engine, scene, *state.text, text_color_format, state.sample_count);
#endif

        if (benchmark) {
            benchmark_samples.reserve(static_cast<std::size_t>(benchmark_frames));
        }

#if BBLITE_HAS_PICKING
        // The pick pass. Installed before the loop, because the continuation
        // that calls it arrives on the deferred queue at the first frame
        // boundary; a pick taken before this point reports a miss, exactly as
        // the pin's `pickAsync` does for a scene with no camera. The guard
        // clears the hook when this scope ends, however it ends: the hook
        // holds `state`, the scene and the render plan by reference, all of
        // which die with the scope.
        data_.pick_hook_guard.emplace(engine);
        engine.pick_hook = [&state, &engine, &root_plan = render_plan, &overlay_plans,
                            &active_registered_scenes
#if BBLITE_HAS_BILLBOARDS
                            ,
                            &billboard_pick
#endif
        ]([[maybe_unused]] GpuPickerHandle picker, double x, double y,
                           const Engine::PickOptions* options) -> PickingInfo {
            return pick_dawn_scene(state, engine, root_plan, overlay_plans,
                                   active_registered_scenes, picker, x, y, options
#if BBLITE_HAS_BILLBOARDS
                                   ,
                                   billboard_pick
#endif
            );
        };
#endif

#if BBLITE_DEVICE_RECOVERY
        data_.draw_count_scope.emplace(engine);
#endif
        co_return true;
    }

    FramePreparation prepare() {
        frame_.emplace();
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& input_replay = data_.input_replay;
        [[maybe_unused]] auto& running = data_.running;
        [[maybe_unused]] auto& frame = data_.frame;
        [[maybe_unused]] auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& width = data_.width;
        [[maybe_unused]] auto& height = data_.height;
        [[maybe_unused]] auto& pointer_state = data_.pointer_state;
        [[maybe_unused]] auto& surface_pointer_state = data_.surface_pointer_state;
        [[maybe_unused]] auto& hidden_test_pass = data_.frame_options.test_pass;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.ui_runtime;
#endif
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        [[maybe_unused]] auto& presentation = data_.presentation;

#if BBLITE_DEVICE_RECOVERY
        if (state.is_lost()) {
            force_device_loss(engine);
            return FramePreparation::stop;
        }
        engine.draw_call_count = 0;
#endif
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
        state.node_capture.capture.begin_frame(static_cast<std::uint64_t>(frame));
#endif
        ++state.material_upload_frame;
        ++engine.frame_encoder_id;
        if (!prepare_scene_frame_events(
                engine, running, hidden_test_pass, frame, state.window, input_replay, offscreen,
                [&] { return active_camera(); }, pointer_state, surface_pointer_state,
                [&]([[maybe_unused]] SDL_Event& event) {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
                    return handle_ui_rml_event(*ui_runtime, event);
#else
                    return true;
#endif
                })) {
            return FramePreparation::stop;
        }
        if (request_renderer_restart_if_scene_set_changed(engine, active_registered_scenes)) {
            return FramePreparation::restart;
        }
        sync_engine_canvas_size(state.window, engine);
        if (resize_dawn_presentation(state, engine, offscreen)) {
            width = state.surface_width;
            height = state.surface_height;
            recreate_dawn_scene_targets(state, scene, width, height);
        }
        if (state.window && !state.surface)
            return FramePreparation::skip;
        if (!presentation.lease(offscreen, state)) {
            current_frame().yield_when_skipped = true;
            return FramePreparation::skip;
        }
        // The benchmark bracket mirrors the SDL backend: frame CPU time
        // across the whole loop body -- scene callbacks and uploads, surface
        // acquire, submit and present -- under the immediate present mode
        // both backends configure. It starts here rather than at the
        // acquisition because SDL_GPU has to acquire before it may advance
        // the scene at all (a null swapchain must skip the frame entirely),
        // and a bracket that began at each backend's acquisition would then
        // cover a different span on each.

        return FramePreparation::ready;
    }

    /** The animation turn's start, when the conductor runs it ahead of the engine's function. */
    bool begin_animation_turn() {
        return pal::begin_animation_turn(data_.engine, data_.frame_clock,
                                         data_.frame_options.frame_delta_ms)
            .has_value();
    }

    FramePreparation update() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& frame_clock = data_.frame_clock;
        [[maybe_unused]] auto& cpu_profile = data_.cpu_profile;
        [[maybe_unused]] auto& active_registered_scenes = data_.active_registered_scenes;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& width = data_.width;
        [[maybe_unused]] auto& height = data_.height;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.ui_runtime;
#endif
        [[maybe_unused]] auto& benchmark_start = current_frame().benchmark_start;
        [[maybe_unused]] auto& delta_ms = current_frame().delta_ms;
        [[maybe_unused]] auto& updated = current_frame().updated;
        benchmark_start = monotonic_milliseconds();
        // The frame trace, sprite passes and animated billboard passes
        // read the frame's own delta.
        delta_ms = advance_frame(engine, scene, frame_clock, frame_options.frame_delta_ms);
        // Scene callbacks may tear down this plan and register a replacement.
        // No surface or command encoder has been acquired yet, so restart
        // before syncing GPU resources or drawing from the disposed scene.
        if (request_renderer_restart_if_scene_set_changed(engine, active_registered_scenes)) {
            return FramePreparation::restart;
        }
        begin_scene_frame_systems(
            engine, current_frame(), [] {},
            [&] {
#if BBLITE_HAS_UI && !BBLITE_WORKERS
                // Browser layout observes DOM changes made by this turn's RAF
                // callbacks before painting the frame.
                update_ui_rml_runtime(*ui_runtime, width, height);
#endif
            });
        // The phase stamps below feed only the CPU profile, so with
        // profiling off they cost nothing; `benchmark_start` above stays
        // unconditional because the benchmark bracket reads it.
        updated = cpu_profile ? monotonic_milliseconds() : 0.0;

        return FramePreparation::ready;
    }

    /**
     * The GPU writes one plan row's refresh makes (`sync_plan_mesh_rows`),
     * as queue writes. WebGPU has no push constants, so a row also rewrites
     * the per-mesh vertex-stage blocks SDL_GPU pushes per draw.
     */
    struct MeshRowWrites {
        DawnState& state;
        Engine& engine;

        /**
         * The shared material stage's world and deformation blocks, for the
         * diagnostic and depth-only draws that read them; a shader-variant
         * stage owns its own. Neither carries a version, so both writes are
         * unconditional, as SDL_GPU's per-draw pushes are -- and so they are
         * asked the predicate the draw lists ask: the plan keeps a hidden
         * mesh for the pick pass, and visibility reaches the draw lists only
         * through a version bump whose rebuild runs earlier this frame.
         */
        void write_mesh_blocks(const Scene& scene, const upstream::RenderItem& item,
                               const MeshRecord& mesh, DawnMesh& gpu) {
            if (!upstream::mesh_draws(mesh) ||
                item.material_kind == upstream::RenderMaterialKind::shader) {
                return;
            }
            write_mesh_stage_blocks(state, scene, engine, mesh, gpu);
        }

#if BBLITE_MESH_ATTRIBUTE_UPDATE || BBLITE_MESH_GEOMETRY_UPDATE
        void upload_vertices(DawnMesh& gpu, const ModelGeometry& geometry, const MeshRecord& mesh) {
            const std::vector<GpuVertex> vertices = mesh_gpu_vertices(geometry, mesh);
            DawnGpuDevice{state.queue}.write_buffer(gpu.vertices, 0, vertices.data(),
                                                    vertices.size() * sizeof(GpuVertex));
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            state.node_capture.update(gpu.vertices, vertices.data(),
                                      vertices.size() * sizeof(GpuVertex));
#endif
        }
#endif

#if BBLITE_MESH_GEOMETRY_UPDATE
        void upload_indices(DawnMesh& gpu, const ModelGeometry&,
                            const std::vector<std::uint32_t>& indices) {
            DawnGpuDevice{state.queue}.write_buffer(gpu.indices, 0, indices.data(),
                                                    indices.size() * sizeof(std::uint32_t));
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            state.node_capture.update(gpu.indices, indices.data(),
                                      indices.size() * sizeof(std::uint32_t));
#endif
        }
#endif

#if BBLITE_GPU_MORPH_STORAGE
        void upload_morph_weights(DawnMesh& gpu, const ModelGeometry& geometry,
                                  const MeshRecord& mesh) {
            sync_morph_weights(state, gpu, geometry, mesh);
        }
#endif
    };

    /** The Dawn operations `synchronize_scene` orders. */
    struct SceneSync {
        DawnSceneRun& run;
        MeshRowWrites rows;

        void update_sprites([[maybe_unused]] double delta_ms) {
#if BBLITE_HAS_SPRITE_RENDERER
            auto& data = run.data_;
            DawnState& state = rows.state;
            // `_update` for every sprite context precedes every `_record`.
            // Scene callbacks may have changed layer membership or instance
            // data, so every sprite context synchronizes and uploads now.
            sync_dawn_scene_sprites(state, rows.engine);
            const PageCanvas canvas =
                page_canvas(rows.engine.ui_page_viewport, data.width, data.height);
            for (DawnSpritePass& sprite_pass : state.sprite_passes) {
                // `spriteRendererUpdate` runs the renderer's own hooks
                // before it reads its layers, so an overlay HUD's hook is
                // seen by this frame rather than the next.
                begin_sprite_renderer_update(rows.engine, sprite_pass.renderer, delta_ms);
                sync_dawn_sprite_pass_layers(state.device, state.queue, state.mips, rows.engine,
                                             sprite_pass, state.sprite_render_textures,
                                             state.sprite_render_texture_views);
                upload_dawn_sprite_pass(state.device, state.queue, rows.engine, sprite_pass,
                                        canvas.width(), canvas.height(), delta_ms);
            }
            // A build since the last frame (its renderable version) may have
            // published depth-hosted layers; the scene pass follows them.
            if (state.scene_sprite_renderable_version != data.scene.state->renderable_version)
                sync_dawn_scene_sprite_pass(
                    state.device, state.queue, state.mips, rows.engine, data.scene,
                    state.scene_sprite_pass, state.has_scene_sprite_pass,
                    state.scene_sprite_renderable_version, state.sprite_render_textures,
                    state.sprite_render_texture_views, state.frame_color_format,
                    WGPUTextureFormat_Depth24PlusStencil8, state.sample_count);
            if (state.has_scene_sprite_pass) {
                upload_dawn_scene_sprite_pass(state.device, state.queue, rows.engine,
                                              state.scene_sprite_pass, data.width, data.height,
                                              delta_ms);
            }
#endif
        }

        // Dawn command buffers retain submitted resources, so releasing a
        // removed row drops only this state's reference.
        void release_mesh(DawnMesh& mesh) { mesh.reset(); }

        DawnMesh upload_mesh(const upstream::RenderItem& item) {
            return upload_dawn_scene_mesh(rows.state, rows.engine, item);
        }

        void prune_shared_resources() {
            rows.state.prune_shared_shader_geometries();
            rows.state.prune_shared_shader_material_textures();
            rows.state.prune_shared_composed_material_textures();
        }

        // This backend loads its modules lazily, so the shared table guard
        // is its whole answer.
        void reject_unbuilt_family_growth(std::uint32_t) const {}

        std::size_t shared_shader_geometry_count() const {
            return rows.state.shared_shader_geometries.size();
        }
        std::size_t shared_shader_material_count() const {
            return rows.state.shared_shader_material_textures.size();
        }

        void rebuild_task_draw_lists() { run.rebuild_task_draw_lists(); }

        MeshRowWrites& mesh_rows() { return rows; }

        void refresh_shader_textures() {
            refresh_shader_material_textures(rows.state, rows.engine);
        }

        void publish_storage() { sync_shader_storage_buffers(rows.state, rows.engine); }

#if BBLITE_TEXTURE_PIXEL_WRITES
        // Queue writes, which land before the frame's submit.
        void upload_pixels_texture_writes() {
            rows.state.shared_material_images.upload_pixels_writes(
                [&](DawnTexture& image, std::span<const std::uint8_t> texels,
                    PixelsTexels::Region region) {
                    WGPUTexelCopyTextureInfo destination = WGPU_TEXEL_COPY_TEXTURE_INFO_INIT;
                    destination.texture = image.get();
                    destination.origin = {region.x, region.y, 0};
                    WGPUTexelCopyBufferLayout layout{};
                    layout.bytesPerRow = region.width * 4u;
                    layout.rowsPerImage = region.height;
                    const WGPUExtent3D size{region.width, region.height, 1};
                    DawnGpuDevice{rows.state.queue}.write_texture(&destination, texels.data(),
                                                                  texels.size(), &layout, &size);
                });
        }
#endif

        void mark_uploaded() {
            run.current_frame().uploaded = run.data_.cpu_profile ? monotonic_milliseconds() : 0.0;
        }

        void settle_pass(const SceneSyncOutcome& outcome) {
            Frame& frame = run.current_frame();
            frame.surface_extent = outcome.surface_extent;
            frame.frame_camera = outcome.pass.matrices;
            frame.frame_pass_matrices = frame.frame_camera.pass();
        }

        // A skinned draw's palette is written with its material blocks.
        void stream_bone_palettes() {}

        void mark_capture(bool topology_updated) {
            auto& data = run.data_;
            run.current_frame().capture_ready =
                data.captures.frame_capture_ready(data.frame, topology_updated);
        }

        void update_clustered_lights([[maybe_unused]] const SceneSyncOutcome& outcome) {
#if BBLITE_HAS_CLUSTERED_LIGHTS
            // The cluster binning reads this frame's camera and the draws
            // read what it wrote. The pin's updater runs for every colour
            // pass over its camera and target, and its refresh returns
            // without a camera (render-task-base.ts, clustered.ts).
            const Scene& scene = run.data_.scene;
            if (ClusteredLightContainer* clustered =
                    upstream::clustered_container(rows.engine, scene.clustered_lights)) {
                upload_dawn_clustered(
                    rows.state.device, rows.state.queue, rows.engine, *clustered, scene.camera,
                    static_cast<double>(outcome.surface_extent.width),
                    static_cast<double>(outcome.surface_extent.height), rows.state.clustered);
            }
#endif
        }

        void update_text([[maybe_unused]] const SceneSyncOutcome& outcome) {
#if BBLITE_HAS_TEXT
            update_scene_text(*rows.state.text, run.data_.scene, run.data_.frame,
                              outcome.surface_extent, outcome.pass);
#endif
        }

        void upload_billboards([[maybe_unused]] const SceneSyncOutcome& outcome,
                               [[maybe_unused]] double delta_ms) {
#if BBLITE_HAS_BILLBOARDS
            DawnState& state = rows.state;
            const Scene& scene = run.data_.scene;
            // A build since the last frame (its renderable version) may have
            // changed the systems the scene draws; their passes follow before
            // any draw reads them, built in place. The sort then follows the
            // camera every frame.
            if (state.billboard_renderable_version != scene.state->renderable_version) {
                auto follow = sync_dawn_billboard_passes(state, rows.engine, scene, false);
                while (follow.advance()) {
                }
            }
            // The scene block each program binds at its group 0: the pass's
            // own, over the matrices the frame draws billboards with.
            const upstream::SceneUniforms& billboard_block = write_billboard_scene_block(
                run.data_.pass_blocks.scene(scene), scene, rows.engine, outcome.pass.camera,
                outcome.pass.matrices.view_projection, outcome.pass.matrices.view);
            for (DawnBillboardPass& billboard : state.billboard_passes) {
                upload_dawn_billboard_pass(state.device, state.queue, scene, rows.engine, billboard,
                                           billboard_block, delta_ms);
            }
#endif
        }

        void upload_splats([[maybe_unused]] const SceneSyncOutcome& outcome) {
#if BBLITE_HAS_SPLATS
            Engine& engine = rows.engine;
            DawnState& state = rows.state;
            const Scene& scene = run.data_.scene;
            const CameraPassMatrices& matrices = outcome.pass.matrices;
            const std::uint32_t width = run.data_.width, height = run.data_.height;
            // Lazily built: the clouds are known only once the scene has run.
            // Each update returns on the renderable's own test without a
            // camera -- which tests `scene.camera`, not the pass's -- and the
            // sort then follows the camera with the pin's own epsilon.
            if (state.splat_passes.empty()) {
                for (const SplatMeshHandle splat : scene.splat_meshes) {
                    state.splat_passes.push_back(create_dawn_splat_pass(
                        state.device, state.queue, state.frame_color_format,
                        WGPUTextureFormat_Depth24PlusStencil8, state.sample_count, engine, splat));
                }
            }
            const CameraRecord* const camera = scene_camera(engine, scene);
            for (DawnSplatPass& splat : state.splat_passes) {
                upload_dawn_splat_pass(state.queue, engine, splat, camera, matrices.view,
                                       matrices.projection, matrices.camera_position,
                                       static_cast<float>(width), static_cast<float>(height));
            }
#endif
        }

        void capture_render_state() {
#if !BBLITE_HAS_TAA && !BBLITE_HAS_TEXT
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
            if (!rows.state.node_capture.capture.enabled())
#endif
                run.capture_render_state();
#endif
        }

        void write_pass_blocks(const SceneSyncOutcome& outcome) { run.write_pass_blocks(outcome); }
    };

    /**
     * The frame's buffered pass blocks, before anything reads them: WebGPU
     * has no push constants, so every block a pass binds is a queue write
     * here. Each scene block is the one its pass retains
     * (`pal::write_pass_scene_block`), which a pass without a camera leaves
     * as the pin's `_writePassSceneUBO` leaves it.
     */
    void write_pass_blocks(const SceneSyncOutcome& outcome) {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& width = data_.width;
        [[maybe_unused]] auto& height = data_.height;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& overlay_plans = data_.overlay_plans;
        [[maybe_unused]] const CameraRecord* const camera = outcome.pass.camera;
        [[maybe_unused]] const auto& matrix = outcome.pass.matrices.view_projection;
        [[maybe_unused]] auto& frame_pass_matrices = current_frame().frame_pass_matrices;
        [[maybe_unused]] auto& pass_scene = current_frame().pass_scene;
        [[maybe_unused]] auto& pass_meshes = current_frame().pass_meshes;
#if BBLITE_NODE_VARIANTS > 0
        [[maybe_unused]] auto& node_mesh_blocks = current_frame().node_mesh_blocks;
#endif
        DawnGpuDevice{state.queue}.write_buffer(state.view_projection, 0, matrix.data(),
                                                sizeof(matrix));
#if BBLITE_PINNED_MATERIALS
        // The pin's per-pass blocks, before anything reads them: the scene block
        // the variants' vertex and fragment stages share, and the lights array
        // their multi-light arm indexes.
        write_pinned_frame_blocks(
            state, scene, engine,
            write_pass_scene_block(data_.pass_blocks.scene(scene), scene, engine, camera, matrix));
        // Each overlay layer's own scene and lights blocks, written into
        // its own buffers. A queue write lands before the whole command
        // buffer runs, so the base scene's blocks cannot simply be
        // rewritten between the two passes.
        for (std::size_t layer = 0;
             layer < overlay_plans.size() && layer < state.overlay_frames.size(); ++layer) {
            Scene* overlay_scene = data_.active_registered_scenes[layer + 1u].get();
            if (!overlay_scene)
                continue;
            DawnState::OverlayFrame& overlay = state.overlay_frames[layer];
            overlay_frame_group(state, overlay);
            // The layer's own scene pass, projected at its own extent's
            // aspect: two scenes splitting one target by viewport project
            // at two ratios.
            const PixelViewport overlay_surface_extent =
                scene_surface_extent(engine, *overlay_scene, width, height);
            const PassCamera overlay_pass = build_kept_pass_camera(
                *overlay_scene, engine, scene_pass_camera(engine, *overlay_scene),
                overlay_surface_extent.width, overlay_surface_extent.height,
                data_.pass_blocks.scene(*overlay_scene));
            const upstream::SceneUniforms& overlay_scene_block = write_pass_scene_block(
                data_.pass_blocks.scene(*overlay_scene), *overlay_scene, engine, overlay_pass);
            DawnGpuDevice{state.queue}.write_buffer(overlay.scene_uniforms, 0, &overlay_scene_block,
                                                    sizeof(overlay_scene_block));
            const std::vector<std::uint8_t> overlay_lights =
                pinned_lights_block(*overlay_scene, engine);
#if BBLITE_RECT_AREA_LIGHTS
            prepare_area_lighting(state, *overlay_scene, engine);
#endif
            DawnGpuDevice{state.queue}.write_buffer(overlay.lights_uniforms, 0,
                                                    overlay_lights.data(), overlay_lights.size());
        }
#if BBLITE_SHADOW_RECEIVERS
        // The shadow generators' matrices and their receiver blocks, before
        // the caster pass reads the first and the receiving draws read the
        // second.
        for (const auto& registered_scene : data_.active_registered_scenes) {
            write_shadow_generators(state, *registered_scene, engine);
        }
        if (const std::vector<TaskHandle> moved = take_moved_task_lists(state.shadow_refresh);
            !moved.empty())
            rebuild_task_draw_lists(&moved);
#endif
#endif
        // Sampled render targets must exist before material bind groups are built.
        if (!engine.render_targets.empty())
            create_frame_graph_textures(state, engine, width, height);
        // CSM receiver subscriptions can update ShaderMaterial storage after
        // the frame's publication. Publish their latest bytes before any
        // caster or colour pass builds and binds the reflected groups.
        sync_shader_storage_buffers(state, engine);
        // Material bindings publish when their pass executes; this phase owns
        // the native scene and geometry blocks shared by those passes.
        pass_scene = &scene;
        pass_meshes = &state.meshes;

        // A temporal frame writes its render tasks' blocks as their passes run;
        // geometry tasks still write their prologue blocks here so their
        // jittered view-projection and bindings are ready before SSAO runs.
        if (scenes_run_frame_graphs(data_.active_registered_scenes)) {
#if BBLITE_HAS_TAA
            const bool temporal_frame =
                frame_has_temporal_task(engine, data_.active_registered_scenes);
#endif
            for (std::size_t graph_layer = 0; graph_layer < data_.active_registered_scenes.size();
                 ++graph_layer) {
                const Scene& graph_scene = *data_.active_registered_scenes[graph_layer];
                const auto graph_extent = scene_surface_extent(engine, graph_scene, width, height);
                pass_scene = &graph_scene;
                pass_meshes =
                    graph_layer == 0 ? &state.meshes : &state.overlay_meshes[graph_layer - 1];
                [[maybe_unused]] WGPUBuffer graph_lights = nullptr;
#if BBLITE_PINNED_MATERIALS
                if (graph_layer > 0)
                    graph_lights = state.overlay_frames[graph_layer - 1].lights_uniforms;
#endif
                for (const TaskHandle handle : graph_scene.frame_passes()) {
                    FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                    if (!frame_task_executes(task))
                        continue;
                    if (task.kind == FrameTaskKind::geometry) {
                        // Without a camera the task does not execute.
                        if (upstream::geometry_task_skips(
                                geometry_pass_camera(engine, graph_scene)))
                            continue;
                        PassCamera geometry_pass = build_pass_camera(
                            graph_scene, engine, geometry_pass_camera(engine, graph_scene),
                            graph_extent.width, graph_extent.height);
#if BBLITE_HAS_TAA
                        const double geometry_aspect = upstream::effective_aspect_ratio(
                            *geometry_pass.camera, graph_extent.width, graph_extent.height);
                        apply_taa_geometry_projection(
                            engine, graph_scene, handle, task.geometry,
                            geometry_pass.matrices.view_projection, *geometry_pass.camera,
                            geometry_aspect,
                            [&](const FrameTaskRecord& color_task)
                                -> std::pair<std::uint32_t, std::uint32_t> {
                                const auto color_user = pal::task_target_user(color_task);
                                if (color_task.render.canvas_size ||
                                    pal::resolve_render_target(engine, color_task.render.target,
                                                               color_user)
                                        .swapchain) {
                                    return {static_cast<std::uint32_t>(graph_extent.width),
                                            static_cast<std::uint32_t>(graph_extent.height)};
                                }
                                const auto& color_target =
                                    pal::resolve_gpu_target(engine, state.render_targets,
                                                            color_task.render.target, color_user);
                                return {color_target.width, color_target.height};
                            });
#endif
#if BBLITE_GEOMETRY_VELOCITY
                        upstream::validate_geometry_velocity_camera(task.geometry,
                                                                    *geometry_pass.camera);
#endif
                        upstream::sort_transparent_draws(
                            handle_at(state.render_tasks, handle).draw_lists.transparent, engine,
                            geometry_pass.camera);
#if BBLITE_GEOMETRY_TASK_FAMILIES
                        // The task's own frame state, written once and before
                        // any family: its scene block, its gpUniforms buffer and
                        // the previous-view-projection it tracks are properties
                        // of the TASK, so which families the scene composed
                        // decides only whether it is written at all.
                        if (pinned_lists_have_pinned_draws(
                                handle_at(state.render_tasks, handle).draw_lists)) {
                            write_pinned_geometry_prologue(state, graph_scene, engine,
                                                           *geometry_pass.camera, task.geometry,
                                                           handle_at(state.geometry_tasks, handle),
                                                           geometry_pass.matrices.view_projection,
                                                           graph_lights);
                        }
#endif
#if BBLITE_STANDARD_VARIANTS > 0 || BBLITE_GEOMETRY_VELOCITY
                        // Each renderable's update, before any block it
                        // binds: a velocity renderable writes its previous pose.
                        update_pinned_velocity_frame(
                            handle_at(state.geometry_tasks, handle).velocity, graph_scene, engine,
                            (graph_layer == 0 ? render_plan : overlay_plans[graph_layer - 1])
                                .scene_items(),
                            geometry_pass.camera, task
#if BBLITE_GEOMETRY_VELOCITY
                            ,
                            DawnVelocitySink{state, handle_at(state.geometry_tasks, handle)}
#endif
                        );
#endif
#if BBLITE_PBR_VARIANTS > 0
                        // A task whose draws are PBR writes its blocks here:
                        // each draw's mesh and material blocks against the MRT
                        // variant the selector table keys on this task.
                        write_pinned_geometry_task(
                            state, *pass_meshes, graph_scene, engine, task,
                            handle_at(state.geometry_tasks, handle),
                            handle_at(state.render_tasks, handle).draw_lists);
#endif
#if BBLITE_STANDARD_VARIANTS > 0
                        write_standard_geometry_task(
                            state, *pass_meshes, graph_scene, engine, task,
                            handle_at(state.geometry_tasks, handle),
                            handle_at(state.render_tasks, handle).draw_lists);
#endif
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
                        // The node family's own MRT arm, third and last: the
                        // view composed for this task, its mesh block and the
                        // group carrying the task's gpUniforms.
                        write_node_geometry_task(state, *pass_meshes, node_mesh_blocks, graph_scene, engine, task,
                                                 handle_at(state.geometry_tasks, handle),
                                                 handle_at(state.render_tasks, handle).draw_lists);
#endif
                        continue;
                    }
                    if (task.kind != FrameTaskKind::render)
                        continue;
#if BBLITE_HAS_TAA
                    if (temporal_frame)
                        continue;
#endif
                    DawnRenderTask& render_task = handle_at(state.render_tasks, handle);
                    const DawnRenderTarget& target =
                        pal::resolve_gpu_target(engine, state.render_targets, task.render.target,
                                                pal::task_target_user(task));
                    CameraRecord* const task_camera = task_pass_camera(engine, task);
                    // `_writePassSceneUBO` folds the camera's own viewport into
                    // whichever extent the task was configured for -- the
                    // canvas or the target.
                    const bool canvas_extent = task.render.canvas_size;
                    CameraPassMatrices task_camera_pass = camera_pass_matrices(
                        graph_scene, engine, task_camera,
                        canvas_extent ? graph_extent.width : static_cast<double>(target.width),
                        canvas_extent ? graph_extent.height : static_cast<double>(target.height),
                        true);
                    keep_view_projection(
                        task_camera_pass, task_camera, data_.pass_blocks.task(handle), graph_scene,
                        engine,
                        canvas_extent ? graph_extent.width : static_cast<double>(target.width),
                        canvas_extent ? graph_extent.height : static_cast<double>(target.height));
                    // A shadow task renders from the light, not from a
                    // camera: the generator's own matrices replace the product
                    // below, which stays the zero matrix and is never uploaded.
                    const bool shadow_task = task.render.shadow_generator.value != invalid_handle;
                    if (shadow_task)
                        task_camera_pass.view_projection = {};
                    const std::array<float, 16>& task_matrix = task_camera_pass.view_projection;
                    // The port's own view-projection lane carries the pass's
                    // matrix, as the frame's and the SDL_GPU push do.
                    if (!shadow_task) {
                        DawnGpuDevice{state.queue}.write_buffer(render_task.view_projection, 0,
                                                                task_matrix.data(), 64);
                    }
#if BBLITE_SHADOW_RECEIVERS
                    // A shadow caster pass renders from the light. The pin gives
                    // it a camera facade whose view and view-projection caches it
                    // pins to the light-space matrices; there is no facade here,
                    // so the pass block is written from the generator directly --
                    // the BIASED view-projection, which is the one
                    // `updateShadowCameraBase` receives.
                    if (task.render.shadow_generator.value < engine.shadow_generators.size() &&
                        // A gated frame runs no caster pass, so nothing reads
                        // these blocks — and the generator's matrices they are
                        // written from are unchanged anyway. The pin's skipped
                        // `render*ShadowMap` writes nothing either.
                        state.shadow_refresh.gates[task.render.shadow_generator.value].due) {
                        const pal::ShadowCasterMatrices caster =
                            pal::shadow_caster_matrices(engine, task);
                        const std::array<float, 16>& caster_view_projection =
                            caster.view_projection;
                        const std::array<float, 16>& caster_view = caster.view;
                        if (!task_camera) {
                            throw std::runtime_error(
                                "A shadow caster pass fills its scene block's camera lanes from "
                                "the scene's active camera; a scene without one is not reached.");
                        }
                        upstream::SceneUniforms shadow_block = pinned_scene_block(
                            graph_scene, engine, *task_camera, caster_view_projection);
                        shadow_block.view = caster_view;
                        task_pinned_frame_group(state, render_task, graph_lights);
                        DawnGpuDevice{state.queue}.write_buffer(render_task.pinned_scene_uniforms,
                                                                0, &shadow_block,
                                                                sizeof(shadow_block));
                        DawnGpuDevice{state.queue}.write_buffer(render_task.view_projection, 0,
                                                                caster_view_projection.data(), 64);
                    }
#endif
#if BBLITE_HAS_BILLBOARDS
                    // The billboards a scene-stage task draws bind the task's own
                    // pass block, as the pin binds each task's scene group: the
                    // task's camera and matrices, as the SDL_GPU twin pushes.
                    const RenderTargetRecord& target_record = pal::resolve_render_target(
                        engine, task.render.target, pal::task_target_user(task));
                    if (task.render.scene_stages && target_record.has_color && !shadow_task) {
                        const upstream::SceneUniforms& billboard_block =
                            write_billboard_scene_block(data_.pass_blocks.task(handle), graph_scene,
                                                        engine, task_camera, task_matrix,
                                                        task_camera_pass.view);
                        for (DawnBillboardPass& billboard : state.billboard_passes) {
                            write_dawn_billboard_task_scene(state.device, state.queue, billboard,
                                                            handle.value, billboard_block);
                        }
                    }
#endif
#if BBLITE_PINNED_MATERIALS
                    // A task that is not a caster pass reads its OWN
                    // pass block, which is the rule the SDL_GPU backend states
                    // as `if (!shadow_task)` around its own push. The matrix
                    // is built from the task's aspect, which comes from the
                    // task's target (scene 187 renders into half the canvas
                    // width). A caster pass writes none: its `task_matrix` is
                    // the zero matrix, and a written block would hand every
                    // receiver zeros.
                    if (!shadow_task) {
                        // The task's own pass block, in the pin's own shape: the
                        // frame's writer over the task's camera and matrix, kept
                        // as it was by a camera-less task.
                        const upstream::SceneUniforms& task_scene_block =
                            write_pass_scene_block(data_.pass_blocks.task(handle), graph_scene,
                                                   engine, task_camera, task_matrix);
                        task_pinned_frame_group(state, render_task, graph_lights);
                        DawnGpuDevice{state.queue}.write_buffer(render_task.pinned_scene_uniforms,
                                                                0, &task_scene_block,
                                                                sizeof(task_scene_block));
                    }
#endif
                    upstream::sort_transparent_draws(render_task.draw_lists.transparent, engine,
                                                     task_camera);
                }
            }
            pass_scene = &scene;
            pass_meshes = &state.meshes;
        }
    }

    void synchronize() {
        State& data = data_;
        Frame& frame = current_frame();
        SceneSync hooks{*this, MeshRowWrites{data.state, data.engine}};
        SceneSyncState<DawnMesh> sync{data.engine,
                                      data.active_registered_scenes,
                                      data.frame,
                                      frame.delta_ms,
                                      data.width,
                                      data.height,
                                      data.render_plan,
                                      data.overlay_plans,
                                      data.overlay_topology_versions,
                                      data.state.meshes,
                                      data.state.overlay_meshes,
                                      data.synced_render_topology_version,
                                      data.synced_draw_list_epoch,
                                      data.synced_material_family_mask,
                                      data.camera_trace_state,
                                      data.pass_blocks};
        static_cast<void>(synchronize_scene(sync, hooks));
        frame.written = data.cpu_profile ? monotonic_milliseconds() : 0.0;
    }

    bool acquire() {
        [[maybe_unused]] auto& cpu_profile = data_.cpu_profile;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& acquired = current_frame().acquired;
        [[maybe_unused]] auto& surface_texture = current_frame().surface_texture;
        [[maybe_unused]] auto& surface = current_frame().surface;
        [[maybe_unused]] auto& surface_view = current_frame().surface_view;
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        [[maybe_unused]] auto& presentation = data_.presentation;
        if (!presentation.acquire(offscreen, state, surface_texture))
            return false;
        surface = surface_texture.texture;
        surface_view = create_dawn_texture_view(surface_texture.texture, nullptr);
        acquired = cpu_profile ? monotonic_milliseconds() : 0.0;

        return true;
    }

    void encode() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame_options = data_.frame_options;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& width = data_.width;
        [[maybe_unused]] auto& height = data_.height;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& overlay_plans = data_.overlay_plans;
        [[maybe_unused]] auto& overlay_topology_versions = data_.overlay_topology_versions;
        // The scene's own pass camera, the one the frame's matrices were
        // settled from.
        const CameraRecord* const camera = scene_pass_camera(engine, scene);
        [[maybe_unused]] auto& pass_scene = current_frame().pass_scene;
        [[maybe_unused]] auto& pass_meshes = current_frame().pass_meshes;
        [[maybe_unused]] auto& surface_texture = current_frame().surface_texture;
        [[maybe_unused]] auto& surface_view = current_frame().surface_view;
        [[maybe_unused]] auto& encoder = current_frame().encoder;
        [[maybe_unused]] auto& capture_source = current_frame().capture_source;
        [[maybe_unused]] auto& frame_graph_presented = current_frame().frame_graph_presented;
        encoder = wgpuDeviceCreateCommandEncoder(state.device, nullptr);
#if BBLITE_EXTERNAL_RENDERABLES
        state.external_passes.release_disposed(engine);
        // External renderables record their updates into the frame encoder.
        const auto external_encoder = [&]() -> GpuCommandEncoderHandle {
            return dawn_engine_webgpu_device(engine, state.instance, state.device, state.queue)
                .borrow_command_encoder(encoder);
        };
#endif
#if BBLITE_COMPUTE_FRAME_GRAPH
        DawnCommandEncoder surface_encoder;
        if (compute_frame_prefix_deferred(engine)) {
            surface_encoder = std::move(encoder);
            encoder = wgpuDeviceCreateCommandEncoder(state.device, nullptr);
        }
#endif
        // The first encoder submitted carries the opening marker.
        if (const auto frame_timer = gpu_frame_timer_begin(engine))
            encode_dawn_gpu_timestamp(encoder, *frame_timer);
        capture_source = surface_texture.texture;
        // Meaningful only under the frame-graph arm, where the default
        // above is a never-rendered surface: set by the same two arms
        // that name the SDL backend's capture source -- the
        // copy-to-swapchain blit and the post-process present -- so a
        // graph that presents through neither refuses capture below
        // instead of reading the raw surface back.
        frame_graph_presented = false;
#if BBLITE_SHADOW_RECEIVERS
        std::vector<bool> wrote_caster_blocks(engine.shadow_generators.size() * 2u, false);
#endif
        const auto draw_list_into = [&](WGPURenderPassEncoder list_pass, const auto& list,
                                        std::uint32_t samples, WGPURenderPipeline& bound_pipeline,
                                        bool pass_has_depth = true,
                                        // Which per-pass block the composed
                                        // stages read: the frame's, or a
                                        // task's own when it draws through
                                        // its own camera.
                                        WGPUBindGroup frame_group = nullptr,
                                        // A shadow caster pass renders
                                        // standard-Z into the generator's
                                        // own depth32float map, which is
                                        // the pin's one exception to this
                                        // port's depth convention.
                                        bool shadow_pass = false,
                                        // Which ESM generator's map it
                                        // writes, when it writes one.
                                        std::uint32_t esm_shadow_index = invalid_handle,
                                        // ShaderMaterial's group-1 pass
                                        // block. Tasks own one so cascades
                                        // do not all read the frame camera.
                                        WGPUBuffer shader_pass_uniforms = nullptr,
                                        std::optional<DawnTaskTarget> target = {}) {
            (void)frame_group;
            (void)shadow_pass;
            (void)esm_shadow_index;
            // Whether it issued a draw, as a library pausing the pass reads.
            bool drew = false;
            for (const upstream::RenderDrawCommand& draw : list.commands) {
                if (!upstream::render_item_draws_now(draw.item, engine))
                    continue;
                if (draw.item_index >= (*pass_meshes).size())
                    continue;
                drew = true;
                DawnMesh& mesh = (*pass_meshes)[draw.item_index];
#if BBLITE_THIN_INSTANCES
                publish_thin_binding(*draw.item.thin_binding, mesh, bind_thin_buffers);
#endif
#if BBLITE_PBR_VARIANTS > 0
                // Babylon's own composed stages for this draw. Everything
                // else -- the Standard path, the shader materials, the node
                // graphs -- takes the transcribed pipeline below. Tested by
                // KIND, not by whether a group happens to exist: a mesh
                // drawn once through a PBR material would otherwise keep
                // taking this arm after moving to another family.
                if (draw.item.material_kind == upstream::RenderMaterialKind::pbr) {
                    // The write phase resolves and binds every PBR draw or
                    // errors, so a missing state here means its pinned
                    // bindings were never built for this frame.
                    const auto pinned_entry = mesh.pinned_states.find(draw.item.material.value);
                    if (pinned_entry == mesh.pinned_states.end() || !pinned_entry->second.group) {
                        dawn_error(("PBR draw for mesh " + std::to_string(draw.item.mesh.value) +
                                    ", material " + std::to_string(draw.item.material.value) +
                                    ", pipeline arm " +
                                    std::to_string(static_cast<int>(draw.pipeline.arm)) +
                                    " reached the encode with no pinned "
                                    "bindings.")
                                       .c_str());
                    }
                    const DawnDrawState& pinned_state = pinned_entry->second;
                    const std::size_t variant = pinned_state.group_key;
                    // The thin-instance streams; a non-instanced variant
                    // binds none of them and draws once.
                    const InstanceStreams pinned_streams =
                        instance_streams_for(handle_at(engine.meshes, draw.item.mesh), mesh);
                    encode_variant_draw(
                        list_pass,
                        pinned_variant_pipeline(
                            state, variant, draw.pipeline, samples, pass_has_depth, nullptr,
                            shadow_pass, esm_shadow_index, target, draw.item.alpha_to_coverage),
                        bound_pipeline, frame_group ? frame_group : pinned_frame_group(state),
                        pinned_state.group, mesh.vertices, pinned_streams, mesh.indices,
                        mesh.index_count,
                        // The receiver's group 2, under the pin's own test:
                        // `meshShadowLights.length > 0 && bindings._shadowBGL`
                        // -- which is exactly "this variant composed the
                        // shadow fragment".
                        pal::pbr_variant_receives_shadows(variant)
                            ? shadow_group_for(state, *pass_scene, engine,
                                               DawnLayoutFamily::pbr_shadow, variant)
                            : nullptr);
                    continue;
                }
#endif
#if BBLITE_STANDARD_VARIANTS > 0
                if (draw.item.material_kind == upstream::RenderMaterialKind::standard) {
                    // Looked up inside the kind test: every other family's
                    // draws would otherwise pay this descent per frame for
                    // an answer their branch cannot use.
                    const auto standard_entry = mesh.standard_states.find(draw.item.material.value);
                    if (standard_entry == mesh.standard_states.end() ||
                        standard_entry->second.group_key == npos) {
                        dawn_error(("Standard draw for mesh " +
                                    std::to_string(draw.item.mesh.value) +
                                    " reached the encode with no resolved "
                                    "variant.")
                                       .c_str());
                    }
                    DawnDrawState& standard_state = standard_entry->second;
                    const std::size_t variant = standard_state.group_key / 2;
                    if (!standard_state.group) {
                        const MaterialRecord* standard_material =
                            handle_find(engine.materials, draw.item.material);
                        standard_state.group = build_standard_draw_group(
                            state, mesh, standard_material, variant, standard_state.mesh_uniforms,
                            standard_state.material_uniforms, standard_state.uv_uniforms,
                            standard_state.uv_transform_uniforms,
                            standard_state.mesh_opacity_uniforms, standard_state.parallax_uniforms,
                            nullptr, standard_render_views(state, engine, standard_material),
                            area_light_emission_of(standard_state));
                    }
                    const InstanceStreams standard_streams =
                        instance_streams_for(handle_at(engine.meshes, draw.item.mesh), mesh);
                    // Only a draw whose composed fragment declares the
                    // shadow group binds it, which is the pin's own test.
                    const bool receives = pal::standard_variant_receives_shadows(variant);
                    encode_variant_draw(
                        list_pass,
                        standard_variant_pipeline(
                            state, variant, draw.pipeline, samples, pass_has_depth,
                            (standard_state.group_key & 1) != 0, nullptr, shadow_pass,
                            esm_shadow_index, target, draw.item.alpha_to_coverage),
                        bound_pipeline, frame_group ? frame_group : pinned_frame_group(state),
                        standard_state.group,
                        // The Standard families carry no glTF X-mirror: the
                        // baked buffer is the pin's own convention already.
                        mesh.vertices, standard_streams, mesh.indices, mesh.index_count,
                        receives ? shadow_group_for(state, *pass_scene, engine,
                                                    DawnLayoutFamily::standard_shadow, variant)
                                 : nullptr);
                    continue;
                }
#endif
#if BBLITE_NODE_VARIANTS > 0
                if (draw.item.material_kind == upstream::RenderMaterialKind::node) {
                    const auto node_entry = mesh.node_states.find(draw.item.material.value);
                    if (node_entry == mesh.node_states.end()) {
                        dawn_error(("node draw for mesh " + std::to_string(draw.item.mesh.value) +
                                    " reached the encode with no draw state.")
                                       .c_str());
                    }
                    const MaterialRecord* node_material =
                        handle_find(engine.materials, draw.item.material);
                    // Which of the graph's compiled views: a caster view
                    // carries the bit its own factory set.
                    const pal::NodeCasterKind node_caster = pal::node_caster_kind(node_material);
                    if (node_caster != pal::NodeCasterKind::none && node_material &&
                        upstream::node_variants[draw.item.shader_variant].soft_transparent_shadow !=
                            node_material->soft_transparent_shadow) {
                        dawn_error(
                            "Mixed soft-transparent-shadow state on a shared NodeMaterial graph is "
                            "not supported.");
                    }
                    DawnDrawState& node_state = node_entry->second;
                    const std::size_t node_slot =
                        pal::node_variant_slot(draw.item.shader_variant, node_caster);
                    // Built here rather than beside the buffers: a receiving
                    // graph names the generators' maps, and those exist only
                    // once the frame graph has been created. A material that
                    // moved to another graph -- or to the other view of its
                    // own -- rebuilds rather than keeping the first one's.
                    if (node_state.group_key != node_slot) {
                        if (node_state.group) {
                            wgpuBindGroupRelease(node_state.group);
                        }
                        node_state.group = build_node_draw_group(
                            state, *pass_scene, engine, mesh, node_state, draw.item.shader_variant,
                            node_caster, node_material);
                        node_state.group_key = node_slot;
                    }
#if BBLITE_THIN_INSTANCES
                    synchronize_node_thin_draw(engine, draw.item, mesh, bind_thin_buffers);
#endif
                    encode_node_variant_draw(
                        state, draw, list_pass,
                        node_variant_pipeline(state, draw.item.shader_variant, draw.pipeline,
                                              samples, pass_has_depth, shadow_pass, node_caster,
                                              esm_shadow_index, nullptr,
                                              pal::no_node_geometry_variant, target),
                        bound_pipeline, frame_group ? frame_group : pinned_frame_group(state),
                        node_state.group,
                        // A node graph reads the geometry's local lanes;
                        // its mesh block carries the world.
                        mesh.vertices,
                        node_variant_instanced(pal::node_slot_view(node_slot))
                            ? instance_streams_for(handle_at(engine.meshes, draw.item.mesh), mesh)
                            : InstanceStreams{},
                        mesh.indices, mesh.index_count);
                    continue;
                }
#endif
                DawnPipeline& pipeline =
                    pipeline_for(state, draw.pipeline, draw.item.shader_variant, samples,
                                 pass_has_depth, shadow_pass, target);
                if (pipeline.pipeline != bound_pipeline) {
                    wgpuRenderPassEncoderSetPipeline(list_pass, pipeline.pipeline);
                    bound_pipeline = pipeline.pipeline;
                }
                // `pipeline_for` builds ShaderMaterial pipelines alone, so
                // the draw binds that family's reflected groups.
                DawnShaderBindings& bindings = shader_bindings_for(
                    state, *pass_scene, engine, mesh, draw.item.material, draw.item.shader_variant,
                    shader_pass_uniforms ? shader_pass_uniforms : state.view_projection);
                if (bindings.storage) {
                    wgpuRenderPassEncoderSetBindGroup(list_pass, 0, bindings.storage, 0, nullptr);
                }
                if (bindings.scene) {
                    wgpuRenderPassEncoderSetBindGroup(list_pass, 1, bindings.scene, 0, nullptr);
                }
                if (bindings.resources) {
                    wgpuRenderPassEncoderSetBindGroup(list_pass, 2, bindings.resources, 0, nullptr);
                }
                if (bindings.material) {
                    wgpuRenderPassEncoderSetBindGroup(list_pass, 3, bindings.material, 0, nullptr);
                }
                wgpuRenderPassEncoderSetVertexBuffer(list_pass, 0, mesh.vertices, 0,
                                                     WGPU_WHOLE_SIZE);
#if BBLITE_GPU_INSTANCING
                wgpuRenderPassEncoderSetVertexBuffer(list_pass, 1, mesh.instances, 0,
                                                     WGPU_WHOLE_SIZE);
#endif
#if BBLITE_GPU_INSTANCE_COLORS
                wgpuRenderPassEncoderSetVertexBuffer(list_pass, 2, mesh.instance_colors, 0,
                                                     WGPU_WHOLE_SIZE);
#endif
                wgpuRenderPassEncoderSetIndexBuffer(list_pass, mesh.indices, WGPUIndexFormat_Uint32,
                                                    0, WGPU_WHOLE_SIZE);
                encode_dawn_indexed_draw(list_pass, mesh.index_count,
#if BBLITE_GPU_INSTANCING
                                         mesh.indirect_args ? 0u : mesh.instance_count(),
                                         mesh.indirect_args);
#else
                                         1, nullptr);
#endif
            }
            return drew;
        };
        const bool whole_frame_graph = scene.has_frame_passes();

        if (!whole_frame_graph) {
#if BBLITE_LIGHT_COOKIES
            for (const std::shared_ptr<Scene>& cookie_scene : data_.active_registered_scenes)
                if (cookie_scene)
                    prepare_light_cookies(state, engine, *cookie_scene, encoder);
#endif
            write_material_uniforms(render_plan.draw_lists.opaque,
                                    current_frame().frame_pass_matrices);
            write_material_uniforms(render_plan.draw_lists.transparent,
                                    current_frame().frame_pass_matrices);
            const bool transmission = scene.transmission_enabled;
            const bool linear_scene = scene.linear_scene_color_enabled();
#if BBLITE_RENDERER_VOLUMETRIC_FOG
            if (scene.volumetric_fog) {
                prepare_volumetric_fog_surfaces_before_opaque(state, engine, scene);
            }
#endif
            // The scene's own pass configures no clear colour.
            const Color4 clear_color = scene_pass_clear_color(scene);
            WGPURenderPassColorAttachment color_attachment = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
            color_attachment.view = state.msaa_color_view;
            if (linear_scene) {
                // The linear frame keeps its multisampled texture for the
                // grab and the per-sample image processing; the clear
                // color inverts the image processing exactly like the
                // SDL backend and the pinned engine. The pin's inverse runs
                // in f64 and WGPUColor carries doubles, so the value reaches
                // Dawn at the width the browser hands its own clear value.
                color_attachment.storeOp = WGPUStoreOp_Store;
                color_attachment.clearValue = WGPUColor{
                    upstream::inverse_image_processed_channel(
                        clear_color.r, scene.environment.exposure, scene.environment.contrast,
                        scene.environment.tone_mapping_enabled),
                    upstream::inverse_image_processed_channel(
                        clear_color.g, scene.environment.exposure, scene.environment.contrast,
                        scene.environment.tone_mapping_enabled),
                    upstream::inverse_image_processed_channel(
                        clear_color.b, scene.environment.exposure, scene.environment.contrast,
                        scene.environment.tone_mapping_enabled),
                    clear_color.a,
                };
            } else if (state.multisampled()) {
                color_attachment.resolveTarget = surface_view;
                // A direct pass has no caller-visible multisample target.
                color_attachment.storeOp = WGPUStoreOp_Discard;
                color_attachment.clearValue = WGPUColor{
                    clear_color.r,
                    clear_color.g,
                    clear_color.b,
                    clear_color.a,
                };
            } else {
                // One sample has nothing to average, so the pass draws
                // into the surface instead of resolving into it.
                color_attachment.view = surface_view;
                color_attachment.storeOp = WGPUStoreOp_Store;
                color_attachment.clearValue = WGPUColor{
                    clear_color.r,
                    clear_color.g,
                    clear_color.b,
                    clear_color.a,
                };
            }
            color_attachment.loadOp = WGPULoadOp_Clear;
            WGPURenderPassDepthStencilAttachment depth_attachment{};
            depth_attachment.view = state.depth_view;
            depth_attachment.depthLoadOp = WGPULoadOp_Clear;
            depth_attachment.depthStoreOp = linear_scene ? WGPUStoreOp_Store : WGPUStoreOp_Discard;
            depth_attachment.depthClearValue = upstream::pinned_depth_clear;
            depth_attachment.stencilLoadOp = WGPULoadOp_Clear;
            depth_attachment.stencilStoreOp = WGPUStoreOp_Discard;
#if BBLITE_EXTERNAL_RENDERABLES
            // A library rendering through the pass (gps-pass.ts) pauses it,
            // resuming it loading what the first half stored.
            const bool split_pass = scene_pass_split(*scene.state);
            if (split_pass) {
                color_attachment.storeOp = WGPUStoreOp_Store;
                depth_attachment.depthStoreOp = WGPUStoreOp_Store;
                depth_attachment.stencilStoreOp = WGPUStoreOp_Store;
            }
#endif
            WGPURenderPassDescriptor pass_descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
            pass_descriptor.colorAttachmentCount = 1;
            pass_descriptor.colorAttachments = &color_attachment;
            pass_descriptor.depthStencilAttachment = &depth_attachment;
#if BBLITE_EXTERNAL_RENDERABLES
            // External renderables bind to this pass's target, update, and record
            // their batches' compute into the frame encoder before the pass begins.
            const GpuRenderTargetSignature scene_signature{
                dawn_webgpu_format_name(state.frame_color_format),
                std::string("depth24plus-stencil8"),
                {},
                static_cast<double>(state.sample_count)};
            scene.state->pausable_pass = state.external_passes.scene.signature(scene_signature);
            const ExternalRenderablePass* const externals = prepare_external_pass(
                state.external_passes.scene, engine, scene, scene_signature,
                data_.pass_blocks.scene(scene),
                GpuDrawUpdateContext{static_cast<double>(width), static_cast<double>(height),
                                     camera ? std::optional<CameraHandle>(scene.camera)
                                            : std::nullopt},
                external_encoder);
#endif
            DawnRenderPass pass{wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor)};
            set_pass_camera_viewport(pass, scene, engine, camera, width, height);
            WGPURenderPipeline bound_pipeline = nullptr;
            // Whether the pass drew so far, as a library pausing it reads.
            [[maybe_unused]] bool pass_drawn = false;
            // The pass ends, `between` records into the frame encoder, and
            // the pass resumes loading what it stored (the transmission
            // grab, a library's pause). A restarted pass starts at the whole
            // target again, so the camera's rectangle is set once per PASS
            // rather than once per frame.
            const auto restart_scene_pass = [&](const auto& between) {
                wgpuRenderPassEncoderEnd(pass);
                pass.reset();
                between();
                color_attachment.loadOp = WGPULoadOp_Load;
                depth_attachment.depthLoadOp = WGPULoadOp_Load;
                if (depth_attachment.stencilStoreOp == WGPUStoreOp_Store)
                    depth_attachment.stencilLoadOp = WGPULoadOp_Load;
                pass = wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor);
                set_pass_camera_viewport(pass, scene, engine, camera, width, height);
                bound_pipeline = nullptr;
            };
#if BBLITE_EXTERNAL_RENDERABLES
            // gps-pass.ts `pause`: the work recorded into the frame encoder
            // between the pass's halves.
            const std::function<WGPURenderPassEncoder(const std::function<void()>&)>
                pause_scene_pass = [&](const std::function<void()>& work) -> WGPURenderPassEncoder {
                restart_scene_pass([&] { with_current_encoder(engine, external_encoder(), work); });
                return pass;
            };
#endif
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
            // An external binding at its place in either bucket.
            const auto draw_external = [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_EXTERNAL_RENDERABLES
                if (externals->draw(DawnWebGpuDevice::lend_render_pass(
                                        externals->lent, pass, split_pass ? &pass_drawn : nullptr,
                                        split_pass ? &pause_scene_pass : nullptr),
                                    engine, index) > 0)
                    pass_drawn = true;
                bound_pipeline = nullptr;
#endif
            };
#endif
            bool transmission_copied = false;
            const auto draw_render_list = [&](const auto& list) {
                if (!transmission) {
                    if (draw_list_into(pass, list, state.sample_count, bound_pipeline))
                        pass_drawn = true;
                    return;
                }
                for (const upstream::RenderDrawCommand& draw : list.commands) {
                    if (!upstream::render_item_draws_now(draw.item, engine))
                        continue;
                    if (draw.item_index >= state.meshes.size()) {
                        continue;
                    }
                    const MaterialRecord* material =
                        handle_find(engine.materials, draw.item.material);
                    if (!transmission_copied && transmissive_draw_material(material)) {
                        // The pinned mid-pass break: grab the scene
                        // color from the preserved multisampled
                        // attachment, then resume loading color and
                        // depth for the transmissive draws.
                        restart_scene_pass([&] { encode_transmission_grab(state, encoder); });
                        transmission_copied = true;
                    }
                    if (draw_list_into(pass, BorrowedDrawList{draw}, state.sample_count,
                                       bound_pipeline))
                        pass_drawn = true;
                }
            };
#if BBLITE_PINNED_BACKGROUNDS
            // One background arm over the frame's scene group.
            const auto draw_background =
                [&](std::optional<upstream::PinnedBackgroundArmKind> kind) {
                    if (!kind)
                        return;
                    const DawnBackgroundArm& arm = state.background_arm(*kind);
                    draw_dawn_background_arm(pass, arm, pinned_frame_group(state));
                    pass_drawn = true;
                    bound_pipeline = arm.pipeline;
                };
#endif
#if BBLITE_HAS_BILLBOARDS
            // A billboard system draws in the slot its depth mode gives it: 100
            // among the opaque meshes, because a cutout system writes depth and
            // everything after has to see it, and 200 after the scene stages for
            // the transparent modes.
            const auto draw_billboards = [&](BillboardDepthMode mode) {
                for (const DawnBillboardPass& billboard : state.billboard_passes) {
                    if (handle_at(engine.billboard_systems, billboard.system).depth_mode != mode) {
                        continue;
                    }
                    record_dawn_billboard_pass(pass, engine, billboard, billboard.frame_scene);
                    pass_drawn = true;
                }
            };
#endif
            for (const upstream::RenderStage stage : render_plan.stages) {
                switch (stage) {
                case upstream::RenderStage::skybox:
                    // The sub-order comes from the shared
                    // `skybox_stage_order`.
#if BBLITE_PINNED_BACKGROUNDS
                    for (const SkyboxLayer layer : skybox_stage_order)
                        draw_background(state.background_draws.skybox(layer));
#endif
                    break;
                case upstream::RenderStage::opaque:
#if BBLITE_EXTERNAL_RENDERABLES
                    draw_opaque_bucket(render_plan.draw_lists.opaque, externals, draw_render_list,
                                       draw_external);
#else
                    draw_render_list(render_plan.draw_lists.opaque);
#endif
#if BBLITE_HAS_SPRITE_RENDERER
                    if (state.has_scene_sprite_pass) {
                        record_dawn_scene_sprite_pass(pass, engine, state.scene_sprite_pass,
                                                      Sprite2DDepthMode::test_write);
                        pass_drawn = true;
                    }
#endif
#if BBLITE_HAS_BILLBOARDS
                    draw_billboards(BillboardDepthMode::cutout);
#endif
                    break;
                case upstream::RenderStage::transparent:
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                    if (scene.volumetric_fog && camera) {
                        restart_scene_pass([&] {
                            record_volumetric_fog_phase(
                                state, engine, scene, *camera, encoder, state.msaa_color_view,
                                state.depth_only_view, width, height, state.sample_count);
                        });
                    }
#endif
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
                    {
                        TransparentOrder order(camera, current_frame().frame_camera.view);
                        order.add_meshes(render_plan.draw_lists.transparent, engine);
#if BBLITE_HAS_BILLBOARDS
                        order.add_billboards(engine, state.billboard_passes);
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                        if (externals)
                            order.add_externals(*externals, scene);
#endif
                        draw_transparent_bucket(
                            order, render_plan.draw_lists.transparent, draw_render_list,
                            [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_HAS_BILLBOARDS
                                const auto& billboard = state.billboard_passes[index];
                                record_dawn_billboard_pass(pass, engine, billboard,
                                                           billboard.frame_scene);
                                pass_drawn = true;
                                bound_pipeline = nullptr;
#endif
                            },
                            draw_external);
                    }
#else
                    draw_render_list(render_plan.draw_lists.transparent);
#endif
#if BBLITE_HAS_TEXT
                    state.text->scene.draw(state.text->borrow_pass(pass),
                                           bbl::text_surface(engine));
#endif
#if BBLITE_HAS_SPRITE_RENDERER
                    if (state.has_scene_sprite_pass) {
                        record_dawn_scene_sprite_pass(pass, engine, state.scene_sprite_pass,
                                                      Sprite2DDepthMode::test);
                    }
#endif
#if BBLITE_HAS_SPLATS
                    // `isTransparent: true` on the pinned renderable, so a
                    // cloud belongs to this bucket rather than after it.
                    // `27-render-pipeline.md` states the bucket's rule:
                    // "Transparent bindings must remain camera-space-depth
                    // sorted and are not pipeline-sorted." A cloud carries
                    // no single depth to sort by -- it sorts its own splats
                    // -- and no reached scene puts another transparent
                    // renderable beside one, so it draws at the end of the
                    // bucket and a scene that mixed the two would need the
                    // pin's own `_sortDistance` before this is right.
                    for (const DawnSplatPass& splat : state.splat_passes) {
                        record_dawn_splat_pass(pass, splat);
                    }
#endif
                    break;
                case upstream::RenderStage::ground:
#if BBLITE_PINNED_BACKGROUNDS
                    draw_background(state.background_draws.ground);
#endif
                    break;
                }
            }
            wgpuRenderPassEncoderEnd(pass);
            pass.reset();
            if (linear_scene) {
                encode_image_processing(state, encoder, surface_view, scene);
            }
        }
        // Frame-graph execution replaces the main pass entirely, mirroring the
        // SDL task loop; after a direct pass, each later scene records its own graph.
        if (whole_frame_graph || scenes_record_after_root(data_.active_registered_scenes)) {
            // The task encoding now: every target lookup below resolves
            // through `pal::resolve_render_target` naming it.
            pal::TargetUser target_user = pal::frame_pass_target_user;
            const auto render_target_texture = [&](RenderTargetHandle target_handle) {
                return dawn_render_target_texture(state, engine, target_handle, false, target_user);
            };
            /** The depth view a reference names, or null when it names none. */
            const auto task_depth_view = [&](const RenderTextureRef& reference) -> WGPUTextureView {
                if (reference.source != RenderTextureSource::geometry_depth ||
                    reference.task.value >= engine.frame_tasks.size() ||
                    reference.task.value >= state.geometry_tasks.size()) {
                    throw std::runtime_error("Render task depth must name a geometry task.");
                }
                WGPUTextureView view = handle_at(state.geometry_tasks, reference.task).depth_view;
                if (!view) {
                    throw std::runtime_error("Geometry task has no depth attachment to share.");
                }
                return view;
            };
            const auto source_texture_view =
                [&](const RenderTextureRef& reference) -> std::pair<WGPUTexture, WGPUTextureView> {
                if (reference.source == RenderTextureSource::render_target) {
                    return dawn_render_target_texture(state, engine, reference.target,
                                                      reference.depth_only, target_user);
                }
                if (reference.source == RenderTextureSource::task_output)
                    return {nullptr, DawnTaskOutputOwners::of(engine, reference.task)
                                         .view(state, engine, reference.task)};
                const FrameTaskRecord& source_task = handle_at(engine.frame_tasks, reference.task);
                if (source_task.kind != FrameTaskKind::geometry) {
                    throw std::runtime_error("Frame graph source task is not geometry.");
                }
                if (reference.source == RenderTextureSource::geometry_output) {
                    return render_target_texture(source_task.geometry.target);
                }
                const auto found =
                    std::find_if(source_task.geometry.attachments.begin(),
                                 source_task.geometry.attachments.end(),
                                 [&](const GeometryTextureDescription& description) {
                                     return description.type == reference.geometry_type;
                                 });
                if (found == source_task.geometry.attachments.end()) {
                    throw std::runtime_error("Geometry source attachment was not requested.");
                }
                const std::size_t attachment_index = static_cast<std::size_t>(
                    std::distance(source_task.geometry.attachments.begin(), found));
                DawnGeometryTask& geometry = handle_at(state.geometry_tasks, reference.task);
                return {
                    geometry.sampled_colors[attachment_index],
                    geometry.sampled_views[attachment_index],
                };
            };

#if BBLITE_HAS_TAA
            // Only a frame running a TAA task submits temporally; any other
            // encodes as a build without TAA does.
            const bool temporal = frame_has_temporal_task(engine, data_.active_registered_scenes);
            {
                for (const auto& registered : data_.active_registered_scenes) {
                    for (const TaskHandle handle : registered->frame_passes()) {
                        auto& task = handle_at(engine.frame_tasks, handle);
                        if (!task.post_process.taa)
                            continue;
                        auto& first = state.post_process_tasks.at(handle.value).at(0);
                        if (first.temporal_recorded)
                            continue;
                        upstream::record_taa_post_process(*task.post_process.taa, [&] {
                            for (std::size_t child = 0; child < task.post_process.passes.size();
                                 ++child) {
                                (void)prepare_dawn_post_process_pass(state, engine, handle, width,
                                                                     height, child,
                                                                     source_texture_view);
                            }
                        });
                        first.temporal_recorded = true;
                    }
                }
#endif
                const auto overlay_targets = overlay_color_targets(data_.active_registered_scenes);
                for (std::size_t graph_layer = 0;
                     graph_layer < data_.active_registered_scenes.size(); ++graph_layer) {
                    const Scene& graph_scene = *data_.active_registered_scenes[graph_layer];
                    auto& graph_meshes =
                        graph_layer == 0 ? state.meshes : state.overlay_meshes[graph_layer - 1];
                    pass_scene = &graph_scene;
                    pass_meshes = &graph_meshes;

                    GpuTaskTimingSequence timing_sequence(engine, &graph_scene);
#if BBLITE_LIGHT_COOKIES
                    prepare_light_cookies(state, engine, graph_scene, encoder);
#endif
                    for (const TaskHandle handle : graph_scene.frame_passes()) {
                        FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
                        if (!frame_task_executes(task))
                            continue;

                        const pal::ScopedTargetUser task_target_user(target_user,
                                                                     pal::task_target_user(task));
                        const auto timing_scope = timing_sequence.scoped_task(engine, handle);
#if BBLITE_COMPUTE_FRAME_GRAPH
                        if (task.kind == FrameTaskKind::compute) {
                            if (surface_encoder) {
                                DawnCommandBuffer shadows{
                                    wgpuCommandEncoderFinish(encoder, nullptr)};
                                submit_dawn_command(state.queue, shadows);
                                encoder = std::exchange(surface_encoder, {});
                                begin_compute_frame_prefix(engine, true);
                            }
                            continue;
                        }
#endif
#if BBLITE_HAS_TAA
                        // Geometry and SSAO run inline ahead of temporal passes;
                        // a copy writes no block, so it encodes in task order.
                        if (temporal && task.kind != FrameTaskKind::render &&
                            task.kind != FrameTaskKind::post_process &&
                            task.kind != FrameTaskKind::geometry &&
                            task.kind != FrameTaskKind::ssao && task.kind != FrameTaskKind::copy) {
                            throw std::runtime_error(
                                "Temporal submission requires an admitted frame-task execution adapter.");
                        }
#endif
                        if (task.kind == FrameTaskKind::render) {
                            const RenderTargetRecord& target_record =
                                pal::resolve_render_target(engine, task.render.target, target_user);
                            DawnRenderTarget& target = pal::resolve_gpu_target(
                                engine, state.render_targets, task.render.target, target_user);
                            DawnRenderTask& render_task = handle_at(state.render_tasks, handle);
                            const std::uint32_t samples = target_sample_count(state, target_record);
                            // The camera the task's pass renders through: its
                            // viewport narrows the pass (`executePassBody`).
                            CameraRecord* const pass_camera = task_pass_camera(engine, task);
                            // A temporal source writes its own blocks below.
                            std::optional<PassCamera> binding_camera;
#if BBLITE_HAS_TAA
                            if (!temporal)
#endif
                            {
                                const auto graph_extent =
                                    scene_surface_extent(engine, graph_scene, width, height);
                                binding_camera = build_kept_pass_camera(
                                    graph_scene, engine, pass_camera,
                                    task.render.canvas_size ? graph_extent.width
                                                            : static_cast<double>(target.width),
                                    task.render.canvas_size ? graph_extent.height
                                                            : static_cast<double>(target.height),
                                    data_.pass_blocks.task(handle));
                                if (task.render.shadow_generator.value == invalid_handle) {
                                    ShaderPassMatrices pass_matrices = binding_camera->pass();
                                    pass_matrices.task = handle;
                                    write_material_uniforms(render_task.draw_lists.opaque,
                                                            pass_matrices, false,
                                                            render_task.view_projection);
                                    write_material_uniforms(render_task.draw_lists.transparent,
                                                            pass_matrices, false,
                                                            render_task.view_projection);
                                }
                            }
#if BBLITE_HAS_TAA
                            if (temporal) {
                                (void)pal::task_pass_breaks(task, {.temporal = true});
                                // A colour pass needs its colour texture; a
                                // depth-only one encodes below as the pin's
                                // no-colour pass, over its own scene UBO.
                                if (task.source_scene != graph_scene.state ||
                                    task.render.scene_stages ||
                                    task.render.shadow_generator.value != invalid_handle ||
                                    (target_record.has_color && !target.color)) {
                                    throw std::runtime_error(
                                        "Temporal source requires an admitted Standard color or depth-only pass in its owning scene.");
                                }
#if BBLITE_EXTERNAL_RENDERABLES
                                refuse_external_renderables(graph_scene,
                                                            "a temporal anti-aliasing source pass");
#endif
                                // `validate_temporal_source` refuses a task
                                // without a camera.
                                CameraRecord* const source_camera = pass_camera;
                                validate_temporal_source(engine, task, source_camera,
                                                         render_task.draw_lists);
                                const CameraRecord& task_camera = *source_camera;
                                const auto graph_extent =
                                    scene_surface_extent(engine, graph_scene, width, height);
                                restore_temporal_source_buffer(state, task, render_task);
                                WGPUBuffer lights =
                                    graph_layer == 0
                                        ? nullptr
                                        : state.overlay_frames[graph_layer - 1].lights_uniforms;
                                task_pinned_frame_group(state, render_task, lights);
                                prepare_temporal_scene_uniforms(
                                    task, source_camera, target.width, target.height,
                                    graph_extent.width, graph_extent.height,
                                    [&](const float* data, std::size_t bytes) {
                                        DawnGpuDevice{state.queue}.write_buffer(
                                            render_task.pinned_scene_uniforms, 0, data, bytes);
                                    });
                                const bool canvas_extent = task.render.canvas_size;
                                const CameraPassMatrices task_camera_pass = camera_pass_matrices(
                                    graph_scene, engine, &task_camera,
                                    canvas_extent ? graph_extent.width
                                                  : static_cast<double>(target.width),
                                    canvas_extent ? graph_extent.height
                                                  : static_cast<double>(target.height));
                                ShaderPassMatrices matrices = task_camera_pass.pass();
                                matrices.task = handle;
                                DawnGpuDevice{state.queue}.write_buffer(
                                    render_task.view_projection, 0,
                                    task_camera_pass.view_projection.data(),
                                    sizeof(task_camera_pass.view_projection));
                                write_material_uniforms(render_task.draw_lists.opaque, matrices,
                                                        false, render_task.view_projection);
                                write_material_uniforms(render_task.draw_lists.transparent,
                                                        matrices, false,
                                                        render_task.view_projection);
                                upstream::sort_transparent_draws(render_task.draw_lists.transparent,
                                                                 engine, source_camera);
                            }
#endif
#if BBLITE_SHADOW_RECEIVERS
                            if (task.render.shadow_generator.value <
                                engine.shadow_generators.size()) {
                                // The pin's render gate: `renderEsmShadowMap` /
                                // `renderPcfShadowMap` return before the caster pass
                                // and both blur passes when nothing moved since the
                                // last render, and the map textures persist — the
                                // receiver keeps sampling last render's bit-identical
                                // content. The verdict was written onto the gate by
                                // `refresh_shadow_generators` earlier this frame.
                                const pal::ShadowTaskPass caster_plan =
                                    pal::shadow_task_pass(engine, state.shadow_refresh, task);
                                if (caster_plan.copy_layers) {
                                    const auto& cache_target = pal::resolve_gpu_target(
                                        engine, state.render_targets, caster_plan.copy_source,
                                        target_user);
                                    for (const std::uint32_t layer : *caster_plan.copy_layers) {
                                        WGPUTexelCopyTextureInfo copy_source{};
                                        copy_source.texture = cache_target.depth;
                                        copy_source.origin = {0, 0, layer};
                                        copy_source.aspect = WGPUTextureAspect_All;
                                        WGPUTexelCopyTextureInfo copy_destination{};
                                        copy_destination.texture = target.depth;
                                        copy_destination.origin = {0, 0, layer};
                                        copy_destination.aspect = WGPUTextureAspect_All;
                                        const WGPUExtent3D extent{target.width, target.height, 1u};
                                        wgpuCommandEncoderCopyTextureToTexture(
                                            encoder, &copy_source, &copy_destination, &extent);
                                    }
                                }
                                if (!caster_plan.draws)
                                    continue;
                                const auto caster = shadow_caster_matrices(engine, task);
                                ShaderPassMatrices caster_pass{caster.view_projection.data(),
                                                               &caster.view, nullptr};
                                caster_pass.shadow_camera_facade = true;
                                if (binding_camera)
                                    caster_pass.camera_position =
                                        &binding_camera->matrices.camera_position;
                                // Each caster list writes its draws' blocks once; a
                                // cached generator's static and dynamic passes draw
                                // different casters, so each list keeps its own mark.
                                const auto generator_index =
                                    task.render.shadow_generator.value * 2u +
                                    (task.render.shadow_cache_static ? 1u : 0u);
                                const bool later_cascade = wrote_caster_blocks[generator_index];
                                wrote_caster_blocks[generator_index] = true;
                                write_material_uniforms(render_task.draw_lists.opaque, caster_pass,
                                                        later_cascade, render_task.view_projection);
                                write_material_uniforms(render_task.draw_lists.transparent,
                                                        caster_pass, later_cascade,
                                                        render_task.view_projection);
                                if (!target_record.has_depth || !target.depth) {
                                    throw std::runtime_error(
                                        "Shadow render task has no depth attachment.");
                                }
                                WGPURenderPassDepthStencilAttachment shadow_attachment{};
                                // Its own cascade layer, which for every generator but
                                // a cascaded one is the single layer 0.
                                shadow_attachment.view =
                                    target.depth_layer_views[task.render.depth_layer];
                                shadow_attachment.depthLoadOp =
                                    caster_plan.load_depth ? WGPULoadOp_Load : WGPULoadOp_Clear;
                                // The pin's own shadow target clears to ITS far value,
                                // which standard-Z puts at 1 where this port's reverse-Z
                                // puts it at 0.
                                shadow_attachment.depthClearValue = pass_depth_clear(true);
                                shadow_attachment.depthStoreOp = WGPUStoreOp_Store;
                                shadow_attachment.stencilLoadOp = WGPULoadOp_Undefined;
                                shadow_attachment.stencilStoreOp = WGPUStoreOp_Undefined;
                                // An ESM caster pass STORES a colour: the exponential
                                // depth its material view writes. A PCF one has no
                                // colour attachment at all, which is the difference
                                // between the two pinned targets.
                                WGPURenderPassColorAttachment shadow_color =
                                    WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                                if (target_record.has_color) {
                                    if (!target.color_view) {
                                        throw std::runtime_error("ESM shadow task has no colour "
                                                                 "attachment.");
                                    }
                                    shadow_color.view = target.color_view;
                                    shadow_color.loadOp = WGPULoadOp_Clear;
                                    shadow_color.storeOp = WGPUStoreOp_Store;
                                    // `createRenderTask({ clrColor: {0,0,0,0} })`.
                                    shadow_color.clearValue = {0.0, 0.0, 0.0, 0.0};
                                }
                                WGPURenderPassDescriptor shadow_descriptor =
                                    WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                                shadow_descriptor.colorAttachmentCount =
                                    target_record.has_color ? 1u : 0u;
                                shadow_descriptor.colorAttachments =
                                    target_record.has_color ? &shadow_color : nullptr;
                                shadow_descriptor.depthStencilAttachment = &shadow_attachment;
                                const DawnPassTimestamps caster_timestamps{timing_sequence.pass()};
                                shadow_descriptor.timestampWrites = caster_timestamps.get();
                                DawnRenderPass shadow_pass_encoder{
                                    wgpuCommandEncoderBeginRenderPass(encoder, &shadow_descriptor)};
                                const ShadowGeneratorRecord& shadow_generator = handle_at(
                                    engine.shadow_generators, task.render.shadow_generator);
                                const std::uint32_t esm_shadow_index =
                                    shadow_generator.filter == ShadowFilter::esm_directional
                                        ? shadow_generator.esm_index
                                        : invalid_handle;
                                WGPURenderPipeline shadow_bound = nullptr;
                                draw_list_into(shadow_pass_encoder, render_task.draw_lists.opaque,
                                               1u, shadow_bound, true,
                                               render_task.pinned_frame_group, true,
                                               esm_shadow_index, render_task.view_projection);
                                draw_list_into(shadow_pass_encoder,
                                               render_task.draw_lists.transparent, 1u, shadow_bound,
                                               true, render_task.pinned_frame_group, true,
                                               esm_shadow_index, render_task.view_projection);
                                wgpuRenderPassEncoderEnd(shadow_pass_encoder);
                                shadow_pass_encoder.reset();
#if BBLITE_SHADOWS_ESM
                                // `renderEsmShadowMap` blurs the map it just drew, in
                                // two passes, before anything samples it.
                                if (esm_shadow_index != invalid_handle) {
                                    for (const bool vertical : {false, true}) {
                                        const DawnPassTimestamps blur_timestamps{
                                            timing_sequence.pass()};
                                        run_esm_blur(state, encoder, target.sampled_color_view,
                                                     esm_shadow_index, vertical,
                                                     blur_timestamps.get());
                                    }
                                }
#endif
                                continue;
                            }
#endif
                            if (!target_record.has_color) {
                                if (!target_record.has_depth || !target.depth) {
                                    throw std::runtime_error("Depth-only render task has no depth "
                                                             "attachment.");
                                }
#if BBLITE_EXTERNAL_RENDERABLES
                                // A task mirroring its scene binds the scene's renderables.
                                if (task.render.auto_mirror)
                                    refuse_external_renderables(graph_scene,
                                                                "a depth-only render task");
#endif
                                WGPURenderPassDepthStencilAttachment depth_attachment{};
                                depth_attachment.view =
                                    target.depth_layer_views[task.render.depth_layer];
                                depth_attachment.depthLoadOp =
                                    upstream::render_task_loads_depth(false, false,
                                                                      task.render.depth_clear)
                                        ? WGPULoadOp_Load
                                        : WGPULoadOp_Clear;
                                depth_attachment.depthClearValue = upstream::pinned_depth_clear;
                                depth_attachment.depthStoreOp = WGPUStoreOp_Store;
                                if (target.depth_format == WGPUTextureFormat_Depth24PlusStencil8) {
                                    depth_attachment.stencilLoadOp = depth_attachment.depthLoadOp;
                                    depth_attachment.stencilStoreOp = WGPUStoreOp_Store;
                                }
                                WGPURenderPassDescriptor pass_descriptor =
                                    WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                                pass_descriptor.colorAttachmentCount = 0;
                                pass_descriptor.depthStencilAttachment = &depth_attachment;
                                const DawnPassTimestamps depth_timestamps{timing_sequence.pass()};
                                pass_descriptor.timestampWrites = depth_timestamps.get();
                                DawnRenderPass task_pass{
                                    wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor)};
                                set_task_camera_viewport(task_pass, pass_camera, target.width,
                                                         target.height);
                                WGPURenderPipeline bound_pipeline = nullptr;
                                const DawnTaskTarget depth_target{WGPUTextureFormat_Undefined,
                                                                  target.depth_format,
                                                                  target_record.depth_compare};
                                draw_list_into(task_pass, render_task.draw_lists.opaque, samples,
                                               bound_pipeline, true, render_task.pinned_frame_group,
                                               false, invalid_handle, render_task.view_projection,
                                               depth_target);
                                draw_list_into(
                                    task_pass, render_task.draw_lists.transparent, samples,
                                    bound_pipeline, true, render_task.pinned_frame_group, false,
                                    invalid_handle, render_task.view_projection, depth_target);
                                wgpuRenderPassEncoderEnd(task_pass);
                                task_pass.reset();
                                // Only a colour-less sampled-depth target has the copy
                                // to refresh; see `create_frame_graph_textures`.
                                if (target_record.sampled_depth && target.depth_copy) {
                                    encode_depth_copy(state, encoder, target);
                                }
                                continue;
                            }
                            WGPURenderPassColorAttachment color_attachment =
                                WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                            color_attachment.view =
                                target_record.swapchain ? surface_view : target.color_view;
                            color_attachment.loadOp =
                                task.render.clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
                            color_attachment.storeOp = WGPUStoreOp_Store;
                            const Color4 task_clear_color = task_pass_clear_color(task);
                            if ((task.render.scene_stages ||
                                 task.render.volumetric_fog_after_opaque) &&
                                graph_scene.linear_scene_color_enabled()) {
                                color_attachment.clearValue = WGPUColor{
                                    upstream::inverse_image_processed_channel(
                                        task_clear_color.r, graph_scene.environment.exposure,
                                        graph_scene.environment.contrast,
                                        graph_scene.environment.tone_mapping_enabled),
                                    upstream::inverse_image_processed_channel(
                                        task_clear_color.g, graph_scene.environment.exposure,
                                        graph_scene.environment.contrast,
                                        graph_scene.environment.tone_mapping_enabled),
                                    upstream::inverse_image_processed_channel(
                                        task_clear_color.b, graph_scene.environment.exposure,
                                        graph_scene.environment.contrast,
                                        graph_scene.environment.tone_mapping_enabled),
                                    task_clear_color.a,
                                };
                            } else {
                                color_attachment.clearValue = WGPUColor{
                                    task_clear_color.r,
                                    task_clear_color.g,
                                    task_clear_color.b,
                                    task_clear_color.a,
                                };
                            }
                            // The pin resolves into `rst` at end-of-pass, and ignores it
                            // outright when the task's own target is single-sample. That
                            // is the count the target was *allocated* at, not the one it
                            // asked for: a run forced to one sample resolves nothing.
                            const RenderTargetHandle resolve = task.render.resolve_target;
                            if (resolve.value < state.render_targets.size() &&
                                target_sample_count(state, target_record) > 1) {
                                color_attachment.resolveTarget =
                                    pal::resolve_render_target(engine, resolve, target_user)
                                            .swapchain
                                        ? surface_view
                                        : handle_at(state.render_targets, resolve).color_view;
                            }
                            if (target_record.swapchain || (color_attachment.resolveTarget &&
                                                            is_swapchain_target(engine, resolve))) {
                                capture_source = surface_texture.texture;
                                frame_graph_presented = true;
                            }
                            WGPURenderPassDepthStencilAttachment depth_attachment{};
                            WGPURenderPassDescriptor pass_descriptor =
                                WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                            pass_descriptor.colorAttachmentCount = 1;
                            pass_descriptor.colorAttachments = &color_attachment;
                            // The pin's external-depth arm: a task handed another task's
                            // depth binds that view and LOADS it, because a geometry
                            // output is eager and its owner already cleared and wrote it.
                            WGPUTextureView borrowed_depth_view = nullptr;
                            if (task.render.depth.source == RenderTextureSource::geometry_depth) {
                                borrowed_depth_view = task_depth_view(task.render.depth);
                            }
                            const auto& pass_depth = handle_at(
                                state.render_targets, render_task_depth_target(task.render));
                            const auto pass_depth_format =
                                borrowed_depth_view
                                    ? handle_at(state.geometry_tasks, task.render.depth.task)
                                          .depth_format
                                    : pass_depth.depth_format;
                            if (borrowed_depth_view) {
                                depth_attachment.view = borrowed_depth_view;
                                depth_attachment.depthLoadOp = WGPULoadOp_Load;
                                depth_attachment.depthStoreOp = WGPUStoreOp_Store;
                                if (pass_depth_format == WGPUTextureFormat_Depth24PlusStencil8) {
                                    depth_attachment.stencilLoadOp = WGPULoadOp_Load;
                                    depth_attachment.stencilStoreOp = WGPUStoreOp_Store;
                                }
                                pass_descriptor.depthStencilAttachment = &depth_attachment;
                            } else if (pass_depth.depth) {
                                depth_attachment.view =
                                    pass_depth.depth_layer_views[task.render.depth_layer];
                                depth_attachment.depthLoadOp =
                                    upstream::render_task_loads_depth(false, false,
                                                                      task.render.depth_clear)
                                        ? WGPULoadOp_Load
                                        : WGPULoadOp_Clear;
                                depth_attachment.depthClearValue = upstream::pinned_depth_clear;
                                depth_attachment.depthStoreOp = WGPUStoreOp_Store;
                                if (pass_depth.depth_format ==
                                    WGPUTextureFormat_Depth24PlusStencil8) {
                                    depth_attachment.stencilLoadOp = depth_attachment.depthLoadOp;
                                    depth_attachment.stencilStoreOp = WGPUStoreOp_Store;
                                }
                                pass_descriptor.depthStencilAttachment = &depth_attachment;
                            }
#if BBLITE_EXTERNAL_RENDERABLES
                            // render-task-base.ts: a task mirroring its scene binds the
                            // scene's external renderables for its own target and updates
                            // them into the frame encoder before its pass begins; group 0
                            // reads the block the frame's pass blocks wrote for the task.
                            const ExternalRenderablePass* const task_externals =
                                !task.render.auto_mirror
                                    ? nullptr
                                    : prepare_external_pass(
                                          state.external_passes.task(handle), engine, graph_scene,
                                          GpuRenderTargetSignature{
                                              dawn_webgpu_format_name(target.color_format),
                                              pass_descriptor.depthStencilAttachment
                                                  ? js::Nullable<std::string>(
                                                        dawn_webgpu_format_name(pass_depth_format))
                                                  : js::Nullable<std::string>(),
                                              {},
                                              static_cast<double>(
                                                  target_sample_count(state, target_record))},
                                          data_.pass_blocks.task(handle),
                                          task_draw_update_context(
                                              task, state, pass_depth,
                                              task_pass_camera_handle(engine, task)),
                                          external_encoder);
#else
                        const ExternalRenderablePass* const task_externals = nullptr;
#endif
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            if ((task.render.scene_stages ||
                                 task.render.volumetric_fog_after_opaque) &&
                                graph_scene.volumetric_fog) {
                                prepare_volumetric_fog_surfaces_before_opaque(state, engine,
                                                                              graph_scene);
                            }
#endif
                            const DawnPassTimestamps color_timestamps{timing_sequence.pass()};
                            pass_descriptor.timestampWrites = color_timestamps.get();
                            DawnRenderPass task_pass{
                                wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor)};
                            set_task_camera_viewport(task_pass, pass_camera, target.width,
                                                     target.height);
                            WGPURenderPipeline bound_pipeline = nullptr;
                            // The task's colour-pass plan (`_copies` reset per execution).
                            pal::TaskPassBreaks pass_breaks = pal::task_pass_breaks(
                                task, {.swapchain = target_record.swapchain,
                                       .billboard_stages =
                                           BBLITE_HAS_BILLBOARDS && task.render.scene_stages,
                                       .external_renderables = task_externals != nullptr});
#if BBLITE_HAS_BILLBOARDS
                            const auto draw_task_billboards = [&](BillboardDepthMode mode) {
                                for (const DawnBillboardPass& billboard : state.billboard_passes) {
                                    if (handle_at(engine.billboard_systems, billboard.system)
                                            .depth_mode != mode) {
                                        continue;
                                    }
                                    record_dawn_billboard_pass(
                                        task_pass, engine, billboard,
                                        dawn_billboard_task_scene(billboard, handle.value));
                                }
                                // The billboard pass has its own pipeline; a following
                                // mesh list must not mistake the previously cached mesh
                                // pipeline for the one currently bound on the encoder.
                                bound_pipeline = nullptr;
                            };
#endif
                            const bool pass_has_depth = borrowed_depth_view || pass_depth.depth;
                            if (task.render.scene_stages) {
                                if (task.render.has_camera || samples != state.sample_count ||
                                    !pass_has_depth ||
                                    target.color_format != state.frame_color_format ||
                                    pass_depth_format != WGPUTextureFormat_Depth24PlusStencil8) {
                                    throw std::runtime_error(
                                        "Compiler-owned scene stages require the "
                                        "default camera, sample count, and depth target.");
                                }
                                // A materialized default task replaces the ordinary
                                // scene pass. Its draw lists contain meshes only, so
                                // replay the scene renderer's skybox sub-order before
                                // those lists rather than silently degrading to clear.
#if BBLITE_PINNED_BACKGROUNDS
                                for (const SkyboxLayer layer : skybox_stage_order) {
                                    const auto kind = state.background_draws.skybox(layer);
                                    if (!kind)
                                        continue;
                                    const DawnBackgroundArm& arm = state.background_arm(*kind);
                                    draw_dawn_background_arm(task_pass, arm,
                                                             render_task.pinned_frame_group);
                                    bound_pipeline = arm.pipeline;
                                }
#endif
                            }
                            const auto draw_task_list = [&](const auto& list) {
                                draw_list_into(task_pass, list, samples, bound_pipeline,
                                               pass_has_depth, render_task.pinned_frame_group,
                                               false, invalid_handle, render_task.view_projection,
                                               DawnTaskTarget{target.color_format,
                                                              pass_depth_format,
                                                              target_record.depth_compare});
                            };
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
                            // An external binding at its place in either bucket.
                            const auto draw_external = [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_EXTERNAL_RENDERABLES
                                task_externals->draw(DawnWebGpuDevice::lend_render_pass(
                                                         task_externals->lent, task_pass),
                                                     engine, index);
                                bound_pipeline = nullptr;
#endif
                            };
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                            draw_opaque_bucket(render_task.draw_lists.opaque, task_externals,
                                               draw_task_list, draw_external);
#else
                        draw_task_list(render_task.draw_lists.opaque);
#endif
#if BBLITE_HAS_BILLBOARDS
                            if (task.render.scene_stages) {
                                draw_task_billboards(BillboardDepthMode::cutout);
                            }
#endif
                            if (task.render.split_linear_opaque) {
                                wgpuRenderPassEncoderEnd(task_pass);
                                task_pass.reset();
                                continue;
                            }
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            if ((task.render.scene_stages ||
                                 task.render.volumetric_fog_after_opaque) &&
                                graph_scene.volumetric_fog && pass_camera && target.color_view &&
                                pass_depth.depth_sampled_view) {
                                wgpuRenderPassEncoderEnd(task_pass);
                                task_pass.reset();
                                record_volumetric_fog_phase(
                                    state, engine, graph_scene, *pass_camera, encoder,
                                    target.color_view, pass_depth.depth_sampled_view, target.width,
                                    target.height, samples);
                                color_attachment.loadOp = WGPULoadOp_Load;
                                if (pass_descriptor.depthStencilAttachment) {
                                    depth_attachment.depthLoadOp = WGPULoadOp_Load;
                                    if (depth_attachment.stencilLoadOp != WGPULoadOp_Undefined)
                                        depth_attachment.stencilLoadOp = WGPULoadOp_Load;
                                }
                                pass_descriptor.timestampWrites = nullptr;
                                task_pass =
                                    wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor);
                                set_task_camera_viewport(task_pass, pass_camera, target.width,
                                                         target.height);
                                bound_pipeline = nullptr;
                            }
#endif
#if BBLITE_HAS_BILLBOARDS || BBLITE_EXTERNAL_RENDERABLES
                            // Billboards and external renderables sort with the
                            // transparent meshes, as in the scene's own pass.
                            if ((BBLITE_HAS_BILLBOARDS && task.render.scene_stages) ||
                                task_externals) {
                                const auto view =
                                    pass_camera ? upstream::build_camera_view_matrix(*pass_camera)
                                                : std::array<float, 16>{};
                                TransparentOrder order(pass_camera, view);
                                order.add_meshes(render_task.draw_lists.transparent, engine);
#if BBLITE_HAS_BILLBOARDS
                                if (task.render.scene_stages)
                                    order.add_billboards(engine, state.billboard_passes);
#endif
#if BBLITE_EXTERNAL_RENDERABLES
                                if (task_externals)
                                    order.add_externals(*task_externals, graph_scene);
#endif
                                draw_transparent_bucket(
                                    order, render_task.draw_lists.transparent, draw_task_list,
                                    [&]([[maybe_unused]] std::size_t index) {
#if BBLITE_HAS_BILLBOARDS
                                        const auto& billboard = state.billboard_passes[index];
                                        record_dawn_billboard_pass(
                                            task_pass, engine, billboard,
                                            dawn_billboard_task_scene(billboard, handle.value));
                                        bound_pipeline = nullptr;
#endif
                                    },
                                    draw_external);
                            } else
#endif
                                // The plan's break: end the pass, grab, and resume
                                // loading what the first segment stored.
                                pal::draw_split_list(
                                    engine, pass_breaks, render_task.draw_lists.transparent,
                                    draw_task_list, [&] {
                                        wgpuRenderPassEncoderEnd(task_pass);
                                        task_pass.reset();
#if BBLITE_RENDER_TASK_TRANSMISSION
                                        encode_task_transmission_grab(state, engine, encoder,
                                                                      handle);
#endif
                                        color_attachment.loadOp = WGPULoadOp_Load;
                                        if (pass_descriptor.depthStencilAttachment) {
                                            depth_attachment.depthLoadOp = WGPULoadOp_Load;
                                            if (depth_attachment.stencilLoadOp !=
                                                WGPULoadOp_Undefined)
                                                depth_attachment.stencilLoadOp = WGPULoadOp_Load;
                                        }
                                        // The pass's timestamps stay on its first segment.
                                        pass_descriptor.timestampWrites = nullptr;
                                        task_pass = wgpuCommandEncoderBeginRenderPass(
                                            encoder, &pass_descriptor);
                                        set_task_camera_viewport(task_pass, pass_camera,
                                                                 target.width, target.height);
                                        bound_pipeline = nullptr;
                                    });
#if BBLITE_HAS_TEXT
                            // The scene's text, bound for this pass's
                            // attachments (`validate_text_scene`).
                            if (graph_layer == 0 && task.render.scene_stages) {
                                state.text->scene.draw(state.text->borrow_pass(task_pass),
                                                       bbl::text_surface(engine));
                            }
#endif
#if BBLITE_PINNED_BACKGROUNDS
                            // Ground is the final scene stage, after transparent
                            // meshes, exactly as in the non-frame-graph pass.
                            if (task.render.scene_stages && state.background_draws.ground) {
                                const DawnBackgroundArm& arm =
                                    state.background_arm(*state.background_draws.ground);
                                draw_dawn_background_arm(task_pass, arm,
                                                         render_task.pinned_frame_group);
                            }
#endif
                            wgpuRenderPassEncoderEnd(task_pass);
                            task_pass.reset();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::geometry) {
                            // Without a camera the task does not execute, not
                            // even its clears.
                            if (upstream::geometry_task_skips(
                                    geometry_pass_camera(engine, graph_scene))) {
                                timing_sequence.passless();
                                continue;
                            }
                            DawnGeometryTask& geometry = handle_at(state.geometry_tasks, handle);
                            DawnRenderTask& render_task = handle_at(state.render_tasks, handle);
                            const auto geometry_extent =
                                scene_surface_extent(engine, graph_scene, width, height);
                            const auto geometry_camera = build_pass_camera(
                                graph_scene, engine, geometry_pass_camera(engine, graph_scene),
                                geometry_extent.width, geometry_extent.height);
                            update_material_bindings(
                                graph_scene, engine, render_task.draw_lists.opaque,
                                geometry_camera.pass(), graph_meshes, bind_thin_buffers);
                            update_material_bindings(
                                graph_scene, engine, render_task.draw_lists.transparent,
                                geometry_camera.pass(), graph_meshes, bind_thin_buffers);
                            const std::uint32_t samples =
                                task_sample_count(state, task.geometry.samples);
                            std::vector<WGPURenderPassColorAttachment> color_attachments;
                            color_attachments.reserve(task.geometry.attachments.size() + 1);
                            for (std::size_t index = 0; index < task.geometry.attachments.size();
                                 ++index) {
                                WGPURenderPassColorAttachment attachment =
                                    WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                                attachment.view = geometry.color_views[index];
                                attachment.loadOp = WGPULoadOp_Clear;
                                attachment.clearValue =
                                    geometry_clear_color(task.geometry.attachments[index].type);
                                if (samples == 1) {
                                    attachment.storeOp = WGPUStoreOp_Store;
                                } else {
                                    attachment.storeOp = WGPUStoreOp_Discard;
                                    attachment.resolveTarget = geometry.sampled_views[index];
                                }
                                color_attachments.push_back(attachment);
                            }
                            if (task.geometry.target.value != invalid_handle) {
                                DawnRenderTarget& output_target =
                                    pal::resolve_gpu_target(engine, state.render_targets,
                                                            task.geometry.target, target_user);
                                WGPURenderPassColorAttachment attachment =
                                    WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                                attachment.view = output_target.color_view;
                                attachment.loadOp =
                                    task.geometry.clear_target ? WGPULoadOp_Clear : WGPULoadOp_Load;
                                attachment.clearValue = WGPUColor{
                                    task.geometry.target_clear_color.r,
                                    task.geometry.target_clear_color.g,
                                    task.geometry.target_clear_color.b,
                                    task.geometry.target_clear_color.a,
                                };
                                if (samples == 1) {
                                    attachment.storeOp = WGPUStoreOp_Store;
                                } else {
                                    attachment.storeOp = WGPUStoreOp_Discard;
                                    attachment.resolveTarget = output_target.sampled_color_view;
                                }
                                color_attachments.push_back(attachment);
                            }
                            WGPURenderPassDepthStencilAttachment depth_attachment{};
                            depth_attachment.view = geometry.depth_view;
                            depth_attachment.depthLoadOp = WGPULoadOp_Clear;
                            depth_attachment.depthClearValue = upstream::pinned_depth_clear;
                            depth_attachment.depthStoreOp =
                                geometry.depth_borrowed ? WGPUStoreOp_Store : WGPUStoreOp_Discard;
                            // A depth an SSAO task samples is the pin's
                            // stencil-less `depth32float`, and every pipeline
                            // drawing into it is built for that format.
                            const bool sampled_depth =
                                geometry.depth_format == WGPUTextureFormat_Depth32Float;
                            [[maybe_unused]] const std::optional<DawnTaskTarget> geometry_target =
                                sampled_depth
                                    ? std::optional<DawnTaskTarget>{DawnTaskTarget{
                                          state.frame_color_format, WGPUTextureFormat_Depth32Float}}
                                    : std::nullopt;
                            depth_attachment.stencilLoadOp =
                                sampled_depth ? WGPULoadOp_Undefined : WGPULoadOp_Clear;
                            depth_attachment.stencilStoreOp =
                                sampled_depth ? WGPUStoreOp_Undefined : WGPUStoreOp_Discard;
                            WGPURenderPassDescriptor pass_descriptor =
                                WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                            pass_descriptor.colorAttachmentCount = color_attachments.size();
                            pass_descriptor.colorAttachments = color_attachments.data();
                            pass_descriptor.depthStencilAttachment = &depth_attachment;
                            const DawnPassTimestamps geometry_timestamps{timing_sequence.pass()};
                            pass_descriptor.timestampWrites = geometry_timestamps.get();
                            DawnRenderPass task_pass{
                                wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor)};
                            // Over the task's own attachments, which the frame
                            // graph allocates at the frame's extent.
                            set_task_camera_viewport(task_pass,
                                                     geometry_pass_camera(engine, graph_scene),
                                                     width, height);
                            // Both are read only by the composed families' arms below,
                            // so a scene reaching neither leaves them untouched.
                            [[maybe_unused]] WGPURenderPipeline bound_pipeline = nullptr;
                            const auto draw_geometry_list = [&](const upstream::RenderDrawList&
                                                                    list) {
                                for (const upstream::RenderDrawCommand& draw : list.commands) {
                                    if (!upstream::render_item_draws_now(draw.item, engine))
                                        continue;
                                    if (draw.item_index >= graph_meshes.size()) {
                                        continue;
                                    }
                                    [[maybe_unused]] DawnMesh& mesh = graph_meshes[draw.item_index];
#if BBLITE_THIN_INSTANCES
                                    publish_thin_binding(*draw.item.thin_binding, mesh,
                                                         bind_thin_buffers);
#endif
#if BBLITE_PBR_VARIANTS > 0
                                    // The pin's own MRT arm for a PBR draw: the
                                    // variant the selector table keys on this
                                    // task, its bindings built in the write phase.
                                    if (draw.item.material_kind ==
                                        upstream::RenderMaterialKind::pbr) {
                                        pal::PinnedVariantKey geometry_key;
                                        const std::size_t variant = pinned_variant_for_draw(
                                            graph_scene, engine, draw,
                                            static_cast<std::size_t>(task.geometry.shader_index),
                                            &geometry_key);
                                        if (variant == npos) {
                                            dawn_error(
                                                ("PBR draw for mesh " +
                                                 std::to_string(draw.item.mesh.value) +
                                                 " resolves no pinned variant in "
                                                 "a geometry task: " +
                                                 pal::pinned_variant_request(
                                                     geometry_key, static_cast<std::size_t>(
                                                                       task.geometry.shader_index)))
                                                    .c_str());
                                        }
                                        const auto draw_state_it =
                                            mesh.pinned_geometry_states.find(variant);
                                        if (draw_state_it == mesh.pinned_geometry_states.end()) {
                                            dawn_error("pinned geometry draw reached the "
                                                       "encoder with no bindings.");
                                        }
                                        const InstanceStreams pinned_streams = instance_streams_for(
                                            handle_at(engine.meshes, draw.item.mesh), mesh);
                                        encode_variant_draw(
                                            task_pass,
                                            pinned_variant_pipeline(state, variant, draw.pipeline,
                                                                    samples, true, &task, false,
                                                                    invalid_handle, geometry_target,
                                                                    draw.item.alpha_to_coverage),
                                            bound_pipeline, geometry.pinned_frame_group,
                                            draw_state_it->second.group, mesh.vertices,
                                            pinned_streams, mesh.indices, mesh.index_count);
                                        continue;
                                    }
#endif
#if BBLITE_STANDARD_VARIANTS > 0
                                    // The composed Standard MRT arm: variant and
                                    // bindings resolved in the write phase, the
                                    // task's own gp buffer inside the group.
                                    if (draw.item.material_kind ==
                                        upstream::RenderMaterialKind::standard) {
                                        const std::size_t variant = standard_variant_for_draw(
                                            graph_scene, engine, draw,
                                            static_cast<std::size_t>(task.geometry.shader_index));
                                        if (variant == npos) {
                                            dawn_error(("Standard draw for mesh " +
                                                        std::to_string(draw.item.mesh.value) +
                                                        " resolves no composed variant "
                                                        "in a geometry task: " +
                                                        standard_variant_request(graph_scene,
                                                                                 engine, draw))
                                                           .c_str());
                                        }
                                        const auto draw_state_it =
                                            mesh.standard_geometry_states.find(variant);
                                        if (draw_state_it == mesh.standard_geometry_states.end() ||
                                            !draw_state_it->second.group) {
                                            dawn_error("standard geometry draw reached "
                                                       "the encoder with no bindings.");
                                        }
                                        const InstanceStreams standard_streams =
                                            instance_streams_for(
                                                handle_at(engine.meshes, draw.item.mesh), mesh);
                                        encode_variant_draw(
                                            task_pass,
                                            standard_variant_pipeline(
                                                state, variant, draw.pipeline, samples, true, false,
                                                &task, false, invalid_handle, geometry_target,
                                                draw.item.alpha_to_coverage),
                                            bound_pipeline, geometry.pinned_frame_group,
                                            draw_state_it->second.group, mesh.vertices,
                                            standard_streams, mesh.indices, mesh.index_count);
                                        continue;
                                    }
#endif
#if BBLITE_NODE_GEOMETRY_VARIANTS > 0
                                    // The node family's own MRT arm: the view
                                    // composed for this task, with the group the
                                    // write phase built around the task's
                                    // gpUniforms.
                                    if (draw.item.material_kind ==
                                        upstream::RenderMaterialKind::node) {
                                        const std::size_t geometry_variant =
                                            pal::require_node_geometry_variant(
                                                draw.item.shader_variant,
                                                static_cast<std::size_t>(
                                                    task.geometry.shader_index));
                                        const auto draw_state_it =
                                            mesh.node_geometry_states.find(geometry_variant);
                                        if (draw_state_it == mesh.node_geometry_states.end() ||
                                            !draw_state_it->second.group) {
                                            dawn_error("node geometry draw reached the "
                                                       "encoder with no bindings.");
                                        }
#if BBLITE_THIN_INSTANCES
                                        synchronize_node_thin_draw(engine, draw.item, mesh,
                                                                   bind_thin_buffers);
#endif
                                        encode_node_variant_draw(
                                            state, draw, task_pass,
                                            node_variant_pipeline(
                                                state, draw.item.shader_variant, draw.pipeline,
                                                samples, true, false, pal::NodeCasterKind::none,
                                                invalid_handle, &task, geometry_variant,
                                                geometry_target),
                                            bound_pipeline, geometry.pinned_frame_group,
                                            draw_state_it->second.group,
                                            // A node graph reads the baked
                                            // vertices under the identity world,
                                            // like the Standard family.
                                            mesh.vertices,
                                            node_variant_instanced(pal::node_slot_view(
                                                pal::node_geometry_slot(geometry_variant)))
                                                ? instance_streams_for(
                                                      handle_at(engine.meshes, draw.item.mesh),
                                                      mesh)
                                                : InstanceStreams{},
                                            mesh.indices, mesh.index_count);
                                        continue;
                                    }
#endif
                                    // Every mesh-family draw resolved a
                                    // composed variant above; nothing else is
                                    // eligible for a geometry task.
                                    dawn_error("geometry task draw resolved no composed "
                                               "variant.");
                                }
                            };
                            draw_geometry_list(render_task.draw_lists.opaque);
                            draw_geometry_list(render_task.draw_lists.transparent);
                            wgpuRenderPassEncoderEnd(task_pass);
                            task_pass.reset();
                            continue;
                        }
#if BBLITE_HAS_EFFECT_TASK
                        if (task.kind == FrameTaskKind::effect) {
                            pal::prepare_effect_task(engine, task);
                            // The same two halves the swapchain renderer draws through,
                            // recorded into the frame graph's encoder instead: the pin
                            // ships two entry points over one pass, not two passes.
                            if (state.effect_tasks.size() < engine.frame_tasks.size()) {
                                state.effect_tasks.resize(engine.frame_tasks.size());
                            }
                            DawnEffectPass& pass = handle_at(state.effect_tasks, handle);
                            const RenderTargetRecord& target_record =
                                pal::resolve_render_target(engine, task.effect.target, target_user);
                            DawnRenderTarget& target = pal::resolve_gpu_target(
                                engine, state.render_targets, task.effect.target, target_user);
                            if (!pass.pipeline) {
                                pass = create_dawn_effect_pass(
                                    state, engine, task.effect.effect, target.color_format,
                                    target_sample_count(state, target_record));
                            }
                            upload_dawn_effect_pass(state, engine, pass, task.effect.effect);
                            DawnEffectCsmTextureSource csm_texture;
#if BBLITE_SHADOWS_CSM && BBLITE_SHADOW_RECEIVERS
                            csm_texture = [&](ShadowGeneratorHandle generator) {
                                return csm_receiver_binding(state, engine, generator);
                            };
#endif
                            bind_dawn_effect_per_draw_textures(
                                state.device, engine, pass, task.effect.effect,
                                [&](const RenderTextureRef& reference) {
                                    return source_texture_view(reference).second;
                                },
                                csm_texture);
                            WGPURenderPassColorAttachment attachment =
                                WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                            attachment.view =
                                target_record.swapchain ? surface_view : target.color_view;
                            attachment.loadOp =
                                task.effect.clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
                            attachment.storeOp = WGPUStoreOp_Store;
                            attachment.clearValue =
                                WGPUColor{task.effect.clear_color.r, task.effect.clear_color.g,
                                          task.effect.clear_color.b, task.effect.clear_color.a};
                            WGPURenderPassDescriptor descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                            descriptor.colorAttachmentCount = 1;
                            descriptor.colorAttachments = &attachment;
                            const DawnPassTimestamps effect_timestamps{timing_sequence.pass()};
                            descriptor.timestampWrites = effect_timestamps.get();
                            DawnRenderPass effect_pass{
                                wgpuCommandEncoderBeginRenderPass(encoder, &descriptor)};
                            record_dawn_effect_task_pass(effect_pass, pass, task, target.width,
                                                         target.height);
                            wgpuRenderPassEncoderEnd(effect_pass);
                            effect_pass.reset();
                            if (target_record.swapchain) {
                                capture_source = surface_texture.texture;
                                frame_graph_presented = true;
                            }
                            continue;
                        }
#endif
#if BBLITE_HAS_POST_PROCESS
                        if (task.kind == FrameTaskKind::post_process) {
#if BBLITE_HAS_TAA
                            if (temporal) {
                                const auto execute_pass =
                                    [&](std::size_t child, bool write_uniforms,
                                        const WGPUPassTimestampWrites* timestamps = nullptr) {
                                        auto prepared = prepare_dawn_post_process_pass(
                                            state, engine, handle, width, height, child,
                                            source_texture_view, write_uniforms);
                                        encode_dawn_post_process_pass(encoder, surface_view,
                                                                      prepared, timestamps);
                                        if (prepared.presents) {
                                            frame_graph_presented = true;
                                        }
                                        return upstream::post_process_leaf_draw_count();
                                    };
                                if (task.post_process.taa) {
                                    auto& taa = *task.post_process.taa;
                                    const auto source_handle = task.post_process.source_tasks.at(0);
                                    auto& source = handle_at(engine.frame_tasks, source_handle);
                                    auto& gpu_source = state.render_tasks.at(source_handle.value);
                                    if (!source.source_scene)
                                        throw std::runtime_error(
                                            "Temporal source has no retained scene.");
                                    restore_temporal_source_buffer(state, source, gpu_source);
                                    CameraRecord* source_camera = task_pass_camera(engine, source);
                                    [[maybe_unused]] const double draws =
                                        upstream::execute_taa_post_process(
                                            taa, task.post_process.passes.at(0).params[0],
                                            source_camera,
                                            [](CameraRecord* value) {
                                                return upstream::scene_camera_change_key(*value);
                                            },
                                            [&](std::size_t child) {
                                                write_dawn_post_process_uniforms(
                                                    state, engine, handle, child, width, height,
                                                    true);
                                            },
                                            [&](std::size_t child) -> std::optional<double> {
                                                return execute_pass(child, false);
                                            },
                                            [&](TaaPostProcessState& value) {
                                                const auto& blend = task.post_process.passes.at(0);
                                                const auto extent = resolve_post_process_extent(
                                                    pal::resolve_render_target(
                                                        engine, blend.output_target, target_user),
                                                    state.render_targets, blend, width, height);
                                                advance_temporal_jitter(
                                                    value, *source.scene_uniforms,
                                                    extent.source_width, extent.source_height,
                                                    [&](std::size_t offset, const float* data,
                                                        std::size_t bytes) {
                                                        DawnGpuDevice{state.queue}.write_buffer(
                                                            gpu_source.pinned_scene_uniforms,
                                                            offset, data, bytes);
                                                    });
                                            });
                                    ++taa.execution_count;
                                } else {
                                    for (std::size_t child = 0;
                                         child < task.post_process.passes.size(); ++child) {
                                        const DawnPassTimestamps post_process_timestamps{
                                            timing_sequence.pass()};
                                        execute_pass(child, true, post_process_timestamps.get());
                                    }
                                }
                                continue;
                            }
#endif
                            // A composite records the chain its own factory built; a
                            // plain effect is the same loop over one.
                            for (std::size_t index = 0; index < task.post_process.passes.size();
                                 ++index) {
                                const DawnPassTimestamps post_process_timestamps{
                                    timing_sequence.pass()};
                                record_post_process_pass(
                                    state, engine, handle, encoder, surface_view, width, height,
                                    index, source_texture_view, post_process_timestamps.get());
                                const RenderTargetRecord& output_record =
                                    pal::resolve_render_target(
                                        engine, task.post_process.passes[index].output_target,
                                        target_user);
                                if (output_record.swapchain) {
                                    frame_graph_presented = true;
                                }
                            }
                            continue;
                        }
#endif
#if BBLITE_DEPTH_RESOLVE_TASK
                        if (task.kind == FrameTaskKind::depth_resolve) {
                            const DawnPassTimestamps resolve_timestamps{timing_sequence.pass()};
                            encode_depth_resolve(state, engine, encoder, task,
                                                 resolve_timestamps.get());
                            continue;
                        }
#endif
#if BBLITE_HAS_SCREEN_SPACE
                        if (task.kind == FrameTaskKind::screen_space) {
                            record_screen_space_task(state, engine, handle, encoder, surface_view,
                                                     width, height, source_texture_view,
                                                     frame_graph_presented);
                            continue;
                        }
#endif
#if BBLITE_HAS_SSAO
                        if (task.kind == FrameTaskKind::ssao) {
                            // Geometry attachments are built at the task's
                            // extent, which its depth source shares.
                            record_ssao_task(
                                state, engine, handle, encoder, task_depth_view(task.ssao.depth),
                                task.ssao.normal ? source_texture_view(*task.ssao.normal).second
                                                 : nullptr,
                                task.ssao.velocity ? source_texture_view(*task.ssao.velocity).second
                                                   : nullptr,
                                width, height, width, height, timing_sequence);
                            continue;
                        }
#endif
#if BBLITE_HAS_DEPTH_PYRAMID
                        if (task.kind == FrameTaskKind::depth_pyramid) {
                            WGPUTextureView depth_v = nullptr;
                            std::uint32_t dw = width;
                            std::uint32_t dh = height;
                            if (task.depth_pyramid.source.source ==
                                RenderTextureSource::render_target) {
                                const DawnRenderTarget& rt = pal::resolve_gpu_target(
                                    engine, state.render_targets, task.depth_pyramid.source.target,
                                    target_user);
                                depth_v = rt.depth_sampled_view;
                                dw = rt.width;
                                dh = rt.height;
                            } else {
                                depth_v = task_depth_view(task.depth_pyramid.source);
                            }
                            record_depth_pyramid_task(state, engine, handle, encoder, depth_v, dw,
                                                      dh, timing_sequence);
                            continue;
                        }
#endif
#if BBLITE_HAS_SSR
                        if (task.kind == FrameTaskKind::ssr) {
                            std::uint32_t sw = width;
                            std::uint32_t sh = height;
                            if (task.ssr.source_texture.source ==
                                RenderTextureSource::render_target) {
                                const DawnRenderTarget& rt = pal::resolve_gpu_target(
                                    engine, state.render_targets, task.ssr.source_texture.target,
                                    target_user);
                                sw = rt.width;
                                sh = rt.height;
                            }
                            const auto [src_tex, src_view] =
                                source_texture_view(task.ssr.source_texture);
                            record_ssr_task(
                                state, engine, handle, encoder, src_tex, src_view, sw, sh,
                                source_texture_view(task.ssr.normal_texture).second,
                                source_texture_view(task.ssr.reflectivity_texture).second,
                                timing_sequence);
                            continue;
                        }
                        if (task.kind == FrameTaskKind::ssr_composite) {
                            const FrameTaskRecord& ssr_rec =
                                handle_at(engine.frame_tasks, task.ssr_composite.reflections_task);
                            std::uint32_t cw = width;
                            std::uint32_t ch = height;
                            if (task.ssr_composite.color_texture.source ==
                                RenderTextureSource::render_target) {
                                const DawnRenderTarget& rt = pal::resolve_gpu_target(
                                    engine, state.render_targets,
                                    task.ssr_composite.color_texture.target, target_user);
                                cw = rt.width;
                                ch = rt.height;
                            }
                            const DawnRenderTarget& refl_rt =
                                pal::resolve_gpu_target(engine, state.render_targets,
                                                        ssr_rec.ssr.output_target, target_user);
                            record_ssr_composite_task(
                                state, engine, handle, encoder,
                                source_texture_view(task.ssr_composite.color_texture).second, cw,
                                ch, source_texture_view(task.ssr_composite.specular_texture).second,
                                source_texture_view(ssr_rec.ssr.normal_texture).second,
                                source_texture_view(ssr_rec.ssr.reflectivity_texture).second,
                                refl_rt.sampled_color_view, timing_sequence);
                            continue;
                        }
                        if (task.kind == FrameTaskKind::generate_mipmaps) {
                            record_generate_mipmaps_task(state, engine, handle, encoder,
                                                         timing_sequence);
                            continue;
                        }
#endif
                        const auto encode_timed_texture_copy =
                            [&](const std::optional<GpuTaskPassTimestamps>& copy_timing,
                                WGPUTexture src, WGPUTexture dst, std::uint32_t copy_width,
                                std::uint32_t copy_height) {
                                if (copy_timing && copy_timing->begin)
                                    encode_dawn_gpu_timestamp(encoder, *copy_timing->begin);
                                WGPUTexelCopyTextureInfo copy_source{};
                                copy_source.texture = src;
                                WGPUTexelCopyTextureInfo copy_destination{};
                                copy_destination.texture = dst;
                                const WGPUExtent3D extent{copy_width, copy_height, 1};
                                wgpuCommandEncoderCopyTextureToTexture(encoder, &copy_source,
                                                                       &copy_destination, &extent);
                                if (copy_timing)
                                    encode_dawn_gpu_timestamp(encoder, copy_timing->end);
                            };
                        if (task.kind == FrameTaskKind::msaa_resolve) {
                            const MsaaResolveTaskOptions& resolve = task.msaa_resolve;
                            const RenderTargetRecord& src_rec = pal::resolve_render_target(
                                engine, resolve.source_texture, target_user);
                            DawnRenderTarget& src_gpu = pal::resolve_gpu_target(
                                engine, state.render_targets, resolve.source_texture, target_user);
                            DawnRenderTarget& dst_gpu = pal::resolve_gpu_target(
                                engine, state.render_targets, resolve.output_target, target_user);
                            const auto resolve_timing = timing_sequence.pass();
                            if (target_sample_count(state, src_rec) <= 1) {
                                encode_timed_texture_copy(resolve_timing, src_gpu.color,
                                                          dst_gpu.color, src_gpu.width,
                                                          src_gpu.height);
                            } else {
                                WGPURenderPassColorAttachment attach =
                                    WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                                attach.view = src_gpu.color_view;
                                attach.resolveTarget = dst_gpu.color_view;
                                attach.loadOp = WGPULoadOp_Load;
                                attach.storeOp = WGPUStoreOp_Store;
                                WGPURenderPassDescriptor desc = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                                desc.colorAttachmentCount = 1;
                                desc.colorAttachments = &attach;
                                const DawnPassTimestamps resolve_timestamps{resolve_timing};
                                desc.timestampWrites = resolve_timestamps.get();
                                DawnRenderPass pass{
                                    wgpuCommandEncoderBeginRenderPass(encoder, &desc)};
                                wgpuRenderPassEncoderEnd(pass);
                                pass.reset();
                            }
                            if (resolve.resolve_depth &&
                                resolve.depth_target.value != invalid_handle) {
                                if (target_sample_count(state, src_rec) <= 1) {
                                    DawnRenderTarget& depth_dst =
                                        pal::resolve_gpu_target(engine, state.render_targets,
                                                                resolve.depth_target, target_user);
                                    encode_timed_texture_copy(std::nullopt, src_gpu.depth,
                                                              depth_dst.depth, src_gpu.width,
                                                              src_gpu.height);
                                }
#if BBLITE_DEPTH_RESOLVE_TASK
                                else {
                                    const FrameTaskRecord depth_task =
                                        pal::FrameOptions::depth_resolve_task_of(resolve);
                                    encode_depth_resolve(state, engine, encoder, depth_task,
                                                         nullptr);
                                }
#endif
                            }
                            continue;
                        }
                        if (task.kind == FrameTaskKind::linear_image_processing) {
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
                            const RenderTargetHandle linear_handle =
                                pal::FrameOptions::linear_image_processing_source(engine,
                                                                                  graph_scene);
                            if (linear_handle.value != invalid_handle) {
                                const RenderTargetRecord& linear_rt_rec =
                                    pal::resolve_render_target(engine, linear_handle, target_user);
                                const DawnRenderTarget& linear_source = pal::resolve_gpu_target(
                                    engine, state.render_targets, linear_handle, target_user);
                                const DawnPassTimestamps present_timestamps{timing_sequence.pass()};
                                encode_image_processing(
                                    state, encoder, surface_view, graph_scene,
                                    linear_source.color_view, present_timestamps.get(),
                                    target_sample_count(state, linear_rt_rec) > 1);
                                capture_source = surface_texture.texture;
                                frame_graph_presented = true;
                                continue;
                            }
#endif
                            timing_sequence.passless();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::linear_after_opaque) {
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            if (graph_scene.state->linear_scene_tasks &&
                                graph_scene.volumetric_fog) {
                                const auto& stages = *graph_scene.state->linear_scene_tasks;
                                const FrameTaskRecord& opaque_rec =
                                    handle_at(engine.frame_tasks, stages.opaque_task);
                                const RenderTargetRecord& rt_rec = pal::resolve_render_target(
                                    engine, stages.scene_texture, target_user);
                                const DawnRenderTarget& scene_rt =
                                    pal::resolve_gpu_target(engine, state.render_targets,
                                                            stages.scene_texture, target_user);
                                const DawnRenderTarget& depth_rt =
                                    handle_at(state.render_targets,
                                              render_task_depth_target(opaque_rec.render));
                                CameraRecord* const fog_cam = task_pass_camera(engine, opaque_rec);
                                if (fog_cam && scene_rt.color_view && depth_rt.depth_sampled_view) {
                                    record_volumetric_fog_phase(
                                        state, engine, graph_scene, *fog_cam, encoder,
                                        scene_rt.color_view, depth_rt.depth_sampled_view,
                                        scene_rt.width, scene_rt.height,
                                        target_sample_count(state, rt_rec));
                                }
                            }
#endif
                            timing_sequence.passless();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::volumetric_fog_dust) {
#if BBLITE_RENDERER_VOLUMETRIC_FOG
                            const TaskHandle owner_handle =
                                graph_scene.state->linear_scene_tasks
                                    ? graph_scene.state->linear_scene_tasks->opaque_task
                                    : graph_scene.state->default_render_task_handle;
                            if (owner_handle.value < engine.frame_tasks.size()) {
                                const FrameTaskRecord& owner_rec =
                                    handle_at(engine.frame_tasks, owner_handle);
                                const RenderTargetHandle color_handle =
                                    graph_scene.state->linear_scene_tasks
                                        ? graph_scene.state->linear_scene_tasks->scene_texture
                                        : owner_rec.render.target;
                                const RenderTargetRecord& rt_rec =
                                    pal::resolve_render_target(engine, color_handle, target_user);
                                const DawnRenderTarget& color_rt = pal::resolve_gpu_target(
                                    engine, state.render_targets, color_handle, target_user);
                                const DawnRenderTarget& depth_rt =
                                    handle_at(state.render_targets,
                                              render_task_depth_target(owner_rec.render));
                                CameraRecord* const dust_cam = task_pass_camera(engine, owner_rec);
                                const auto& owner_rt_state =
                                    handle_at(state.render_tasks, owner_handle);
                                if (dust_cam && color_rt.color_view &&
                                    !depth_rt.depth_layer_views.empty() &&
                                    owner_rt_state.pinned_scene_uniforms) {
                                    record_volumetric_fog_dust_task(
                                        state, engine, graph_scene, handle, *dust_cam,
                                        owner_rt_state.pinned_scene_uniforms,
                                        current_frame().delta_ms, encoder, color_rt.color_view,
                                        depth_rt.depth_layer_views[0], depth_rt.depth_format,
                                        color_rt.width, color_rt.height,
                                        target_sample_count(state, rt_rec));
                                }
                            }
#endif
                            timing_sequence.passless();
                            continue;
                        }
                        if (task.kind == FrameTaskKind::linear_transparent) {
                            if (graph_scene.state->linear_scene_tasks) {
                                const auto& stages = *graph_scene.state->linear_scene_tasks;
                                const TaskHandle opaque_handle = stages.opaque_task;
                                const FrameTaskRecord& opaque_rec =
                                    handle_at(engine.frame_tasks, opaque_handle);
                                const auto& owner_rt_state =
                                    handle_at(state.render_tasks, opaque_handle);
                                if (!owner_rt_state.draw_lists.transparent.commands.empty()) {
                                    const RenderTargetRecord& rt_rec = pal::resolve_render_target(
                                        engine, stages.scene_texture, target_user);
                                    const DawnRenderTarget& color_rt =
                                        pal::resolve_gpu_target(engine, state.render_targets,
                                                                stages.scene_texture, target_user);
                                    const DawnRenderTarget& depth_rt =
                                        handle_at(state.render_targets,
                                                  render_task_depth_target(opaque_rec.render));
                                    CameraRecord* const trans_cam =
                                        task_pass_camera(engine, opaque_rec);
                                    if (color_rt.color_view &&
                                        !depth_rt.depth_layer_views.empty() && trans_cam) {
                                        const std::uint32_t trans_samples =
                                            target_sample_count(state, rt_rec);
                                        WGPURenderPassColorAttachment catt =
                                            WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                                        catt.view = color_rt.color_view;
                                        catt.loadOp = WGPULoadOp_Load;
                                        catt.storeOp = WGPUStoreOp_Store;
                                        WGPURenderPassDepthStencilAttachment datt =
                                            WGPU_RENDER_PASS_DEPTH_STENCIL_ATTACHMENT_INIT;
                                        datt.view = depth_rt.depth_layer_views[0];
                                        datt.depthLoadOp = WGPULoadOp_Load;
                                        datt.depthStoreOp = WGPUStoreOp_Store;
                                        if (depth_rt.depth_format ==
                                            WGPUTextureFormat_Depth24PlusStencil8) {
                                            datt.stencilLoadOp = WGPULoadOp_Load;
                                            datt.stencilStoreOp = WGPUStoreOp_Store;
                                        }
                                        WGPURenderPassDescriptor rpd =
                                            WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                                        rpd.colorAttachmentCount = 1;
                                        rpd.colorAttachments = &catt;
                                        rpd.depthStencilAttachment = &datt;
                                        DawnRenderPass tpass{
                                            wgpuCommandEncoderBeginRenderPass(encoder, &rpd)};
                                        set_task_camera_viewport(tpass, trans_cam, color_rt.width,
                                                                 color_rt.height);
                                        WGPURenderPipeline bound_pipe = nullptr;
                                        draw_list_into(tpass, owner_rt_state.draw_lists.transparent,
                                                       trans_samples, bound_pipe, true,
                                                       owner_rt_state.pinned_frame_group, false,
                                                       invalid_handle,
                                                       owner_rt_state.view_projection,
                                                       DawnTaskTarget{color_rt.color_format,
                                                                      depth_rt.depth_format,
                                                                      rt_rec.depth_compare});
                                        wgpuRenderPassEncoderEnd(tpass);
                                        tpass.reset();
                                    }
                                }
                            }
                            timing_sequence.passless();
                            continue;
                        }
                        const CopyTaskOptions& copy = task.copy;
                        if (frame_options.skip_copy_task(copy)) {
                            timing_sequence.passless();
                            continue;
                        }
#if BBLITE_RENDERER_TRANSMISSION || BBLITE_RENDERER_VOLUMETRIC_FOG
                        if (graph_scene.linear_scene_color_enabled() &&
                            copy.name == "default-resolve") {
                            timing_sequence.passless();
                            continue;
                        }
                        if (graph_scene.linear_scene_color_enabled() &&
                            copy.name == "default-present" &&
                            graph_scene.state->default_render_task_handle.value != invalid_handle) {
                            const FrameTaskRecord& default_task = handle_at(
                                engine.frame_tasks, graph_scene.state->default_render_task_handle);
                            const RenderTargetRecord& default_rt_rec = pal::resolve_render_target(
                                engine, default_task.render.target, target_user);
                            const DawnRenderTarget& linear_source =
                                pal::resolve_gpu_target(engine, state.render_targets,
                                                        default_task.render.target, target_user);
                            const DawnPassTimestamps present_timestamps{timing_sequence.pass()};
                            encode_image_processing(state, encoder, surface_view, graph_scene,
                                                    linear_source.color_view,
                                                    present_timestamps.get(),
                                                    target_sample_count(state, default_rt_rec) > 1);
                            capture_source = surface_texture.texture;
                            frame_graph_presented = true;
                            continue;
                        }
#endif
                        const bool force_full_viewport = frame_options.full_copy_viewport(copy);
                        if (copy.resolve_target.value != invalid_handle &&
                            copy.target.value == invalid_handle) {
                            // The source's resolve path is always one pass.
                            const auto resolve_timing = timing_sequence.pass();
                            if (copy.source.source != RenderTextureSource::render_target) {
                                throw std::runtime_error("Resolve source must be a render target.");
                            }
                            DawnRenderTarget& resolve_source = pal::resolve_gpu_target(
                                engine, state.render_targets, copy.source.target, target_user);
                            DawnRenderTarget& resolve_target = pal::resolve_gpu_target(
                                engine, state.render_targets, copy.resolve_target, target_user);
                            if (!state.multisampled()) {
                                // Nothing to average: the pinned resolve of a
                                // single-sample source is the source, so the frame
                                // graph's resolve step is a texture copy, whose
                                // timestamps have marker passes of their own.
                                encode_timed_texture_copy(
                                    resolve_timing, resolve_source.color, resolve_target.color,
                                    resolve_source.width, resolve_source.height);
                                continue;
                            }
                            WGPURenderPassColorAttachment resolve_attachment =
                                WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                            resolve_attachment.view = resolve_source.color_view;
                            resolve_attachment.resolveTarget = resolve_target.color_view;
                            resolve_attachment.loadOp = WGPULoadOp_Load;
                            resolve_attachment.storeOp =
                                overlay_targets.contains(copy.source.target.value)
                                    ? WGPUStoreOp_Store
                                    : WGPUStoreOp_Discard;
                            WGPURenderPassDescriptor pass_descriptor =
                                WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                            pass_descriptor.colorAttachmentCount = 1;
                            pass_descriptor.colorAttachments = &resolve_attachment;
                            const DawnPassTimestamps resolve_timestamps{resolve_timing};
                            pass_descriptor.timestampWrites = resolve_timestamps.get();
                            DawnRenderPass resolve_pass{
                                wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor)};
                            wgpuRenderPassEncoderEnd(resolve_pass);
                            resolve_pass.reset();
                            continue;
                        }
                        if (const auto direct_copy = pal::direct_copy_render_target_textures(
                                engine, state.render_targets, copy, force_full_viewport,
                                target_user,
                                [&](const RenderTargetRecord& record) {
                                    return target_sample_count(state, record) == 1;
                                },
                                [](const DawnRenderTarget& rt) -> WGPUTexture { return rt.color; },
                                WGPUTextureFormat_Undefined)) {
                            encode_timed_texture_copy(timing_sequence.pass(), direct_copy->source,
                                                      direct_copy->destination, direct_copy->width,
                                                      direct_copy->height);
                            continue;
                        }
                        const RenderTargetRecord& target_record =
                            pal::resolve_render_target(engine, copy.target, target_user);
                        DawnRenderTarget& target = pal::resolve_gpu_target(
                            engine, state.render_targets, copy.target, target_user);
                        const auto [source_texture, source_view] = source_texture_view(copy.source);
                        std::optional<PixelViewport> surface_pane;
                        if (target_record.swapchain && !force_full_viewport) {
                            surface_pane = scene_surface_pane(engine, graph_scene, width, height);
                        }
                        WGPURenderPassColorAttachment blit_attachment =
                            WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                        blit_attachment.view =
                            target_record.swapchain ? surface_view : target.color_view;
                        blit_attachment.loadOp =
                            copy.has_viewport || (surface_pane && graph_layer > 0)
                                ? WGPULoadOp_Load
                                : WGPULoadOp_Clear;
                        blit_attachment.storeOp = WGPUStoreOp_Store;
                        WGPURenderPassDescriptor pass_descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                        pass_descriptor.colorAttachmentCount = 1;
                        pass_descriptor.colorAttachments = &blit_attachment;
                        const DawnPassTimestamps blit_timestamps{timing_sequence.pass()};
                        pass_descriptor.timestampWrites = blit_timestamps.get();
                        DawnRenderPass blit_pass{
                            wgpuCommandEncoderBeginRenderPass(encoder, &pass_descriptor)};
                        WGPURenderPipeline blit_pipeline = blit_pipeline_for(
                            state,
                            target_record.swapchain ? state.surface_format : target.color_format,
                            target_sample_count(state, target_record));
                        wgpuRenderPassEncoderSetPipeline(blit_pass, blit_pipeline);
                        if (surface_pane) {
                            wgpuRenderPassEncoderSetViewport(
                                blit_pass, static_cast<float>(surface_pane->x),
                                static_cast<float>(surface_pane->y),
                                static_cast<float>(surface_pane->width),
                                static_cast<float>(surface_pane->height), 0.0f, 1.0f);
                            wgpuRenderPassEncoderSetScissorRect(
                                blit_pass, surface_pane->x, surface_pane->y, surface_pane->width,
                                surface_pane->height);
                        } else if (copy.has_viewport && !force_full_viewport) {
#if BBLITE_HAS_GEOMETRY_OUTPUT
                            const PixelViewport pixel_viewport = upstream::resolve_copy_viewport(
                                copy.viewport, target.width, target.height);
                            wgpuRenderPassEncoderSetViewport(
                                blit_pass, static_cast<float>(pixel_viewport.x),
                                static_cast<float>(pixel_viewport.y),
                                static_cast<float>(pixel_viewport.width),
                                static_cast<float>(pixel_viewport.height), 0.0f, 1.0f);
                            wgpuRenderPassEncoderSetScissorRect(
                                blit_pass, static_cast<std::uint32_t>(pixel_viewport.x),
                                static_cast<std::uint32_t>(pixel_viewport.y),
                                static_cast<std::uint32_t>(pixel_viewport.width),
                                static_cast<std::uint32_t>(pixel_viewport.height));
#else
                        throw std::runtime_error("Viewport copy requires geometry-output support.");
#endif
                        }
                        {
                            WGPUBindGroup blit_group =
                                blit_group_for(state, blit_pipeline, source_view);
                            wgpuRenderPassEncoderSetBindGroup(blit_pass, 2, blit_group, 0, nullptr);
                            count_gpu_draw(wgpuRenderPassEncoderDraw, blit_pass, 3, 1, 0, 0);
                            wgpuRenderPassEncoderEnd(blit_pass);
                            blit_pass.reset();
                            wgpuBindGroupRelease(blit_group);
                        }
                        if (target_record.swapchain) {
                            // A copy covering the whole swapchain IS its source, so
                            // the capture reads that source and skips a surface
                            // readback. One writing a VIEWPORT is only part of the
                            // frame -- scene 187 presents SMAA beside the raw image,
                            // each into half -- so the composed image is the surface,
                            // and the source is both the wrong size and the wrong
                            // content. The surface is configured CopySrc, which is
                            // what the standalone frame-graph driver already captures.
                            if (!copy.has_viewport && !surface_pane) {
                                capture_source = source_texture;
                            }
                            frame_graph_presented = true;
                        }
                    }
                }
#if BBLITE_HAS_TAA
            }
#endif
            pass_scene = &scene;
            pass_meshes = &state.meshes;
        }

#if BBLITE_HAS_TAA || BBLITE_HAS_TEXT || BBLITE_NODE_GEOMETRY_VARIANTS > 0
        capture_render_state();
#endif
#if BBLITE_HAS_SPRITE_RENDERER
        // The scene context records first. Registered sprite contexts then
        // load and blend over the final surface in registration order, after
        // any transmission image processing or frame-graph copy. Capture and
        // presentation therefore observe the same composed frame.
        if (!engine.sprite_renderer_contexts().empty()) {
            for (const SpriteRendererHandle handle : engine.sprite_renderer_contexts()) {
                if (handle.value >= state.sprite_passes.size()) {
                    throw std::runtime_error("A SpriteRenderer created after the scene frame "
                                             "started has no Dawn pass yet.");
                }
                const SpriteRendererRecord& renderer = handle_at(engine.sprite_renderers, handle);
                WGPURenderPassColorAttachment sprite_attachment =
                    WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
                sprite_attachment.view =
                    renderer.has_target ? state.sprite_render_texture_views[renderer.target.value]
                                        : surface_view;
                sprite_attachment.loadOp = renderer.clear ? WGPULoadOp_Clear : WGPULoadOp_Load;
                sprite_attachment.storeOp = WGPUStoreOp_Store;
                const Color4 clear_value = sprite_renderer_clear_value(renderer);
                sprite_attachment.clearValue =
                    WGPUColor{clear_value.r, clear_value.g, clear_value.b, clear_value.a};
                WGPURenderPassDescriptor sprite_descriptor = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
                sprite_descriptor.colorAttachmentCount = 1;
                sprite_descriptor.colorAttachments = &sprite_attachment;
                DawnRenderPass sprite_encoder{
                    wgpuCommandEncoderBeginRenderPass(encoder, &sprite_descriptor)};
                set_page_canvas_viewport(sprite_encoder, engine, width, height,
                                         !renderer.has_target);
                record_dawn_sprite_pass(sprite_encoder, engine,
                                        handle_at(state.sprite_passes, handle));
                wgpuRenderPassEncoderEnd(sprite_encoder);
                sprite_encoder.reset();
            }
            capture_source = surface_texture.texture;
        }
#endif
    }

    FramePreparation present() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& captures = data_.captures;
        [[maybe_unused]] auto& frame = data_.frame;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& width = data_.width;
        [[maybe_unused]] auto& height = data_.height;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] auto& benchmark_samples = data_.samples_ms;
        [[maybe_unused]] auto& screenshot_path = data_.frame_options.screenshot_path;
        [[maybe_unused]] auto& id_buffer_path = data_.frame_options.id_buffer_path;
        [[maybe_unused]] auto& cluster_buffer_path = data_.frame_options.cluster_buffer_path;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& capture_ui = data_.frame_options.capture_ui;
#endif
        [[maybe_unused]] const auto benchmark = data_.frame_options.benchmarking();
        [[maybe_unused]] const auto benchmark_warmup = data_.frame_options.benchmark_warmup();
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.ui_runtime;
#endif
        [[maybe_unused]] auto& offscreen = data_.offscreen;
        [[maybe_unused]] auto& presentation = data_.presentation;
        [[maybe_unused]] const auto& benchmark_start = current_frame().benchmark_start;
        [[maybe_unused]] const auto& capture_ready = current_frame().capture_ready;
        [[maybe_unused]] auto& surface_texture = current_frame().surface_texture;
        [[maybe_unused]] auto& surface = current_frame().surface;
        [[maybe_unused]] auto& surface_view = current_frame().surface_view;
        [[maybe_unused]] auto& encoder = current_frame().encoder;
        [[maybe_unused]] auto& capture_source = current_frame().capture_source;
        [[maybe_unused]] auto& frame_graph_presented = current_frame().frame_graph_presented;
        // While a screenshot waits every frame composes as the captured one
        // does, and a frame short of it keeps a copy of its capture source:
        // what a stopped engine hands the screenshot (`freeze`).
        const bool capture_pending = captures.screenshot_pending();
        const bool capture_frame = capture_ready && capture_pending;
#if BBLITE_SCREENSHOT_CAPTURE
        // `captureScreenshot`'s copy of the presented image, before any native UI over it.
        const DawnScreenshotCopy screenshot = record_dawn_screenshot(
            engine, state.device, encoder, capture_source, state.surface_format, width, height);
        [[maybe_unused]] const bool screenshot_copied = screenshot.capture.has_value();
#else
        [[maybe_unused]] constexpr bool screenshot_copied = false;
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        const UiRenderFrame& ui_frame = record_ui_rml_frame(*ui_runtime, width, height);
        const bool ui_after_capture_copy = (capture_pending && !capture_ui) || screenshot_copied;
        if (!ui_after_capture_copy) {
            render_sprite_ui_dawn_frame(state, encoder, surface_texture.texture, surface_view,
                                        state.ui, ui_frame, nullptr, state.ui_samples);
            if (capture_pending && capture_ui) {
                capture_source = surface_texture.texture;
            }
        }
#endif
        DawnSurfaceCapture capture;
        if (capture_frame) {
            if (scene.has_frame_passes() && !frame_graph_presented) {
                throw std::runtime_error("Frame graph did not present a capture source.");
            }
            capture =
                begin_dawn_surface_capture(state.device, encoder, capture_source, width, height);
        } else if (capture_pending && capture_source) {
            retain_frozen_capture(encoder, capture_source, surface_texture.texture, width, height);
        }
        if (const auto frame_timer = gpu_frame_timer_end(engine))
            encode_dawn_gpu_timestamp(encoder, *frame_timer);
        DawnCommandBuffer command{wgpuCommandEncoderFinish(encoder, nullptr)};
        submit_dawn_command(state.queue, command);
        command.reset();
        encoder.reset();
        finish_scene_frame_submit(engine, current_frame());

        if (capture_frame) {
            finish_dawn_surface_capture(state, capture, width, height, screenshot_path);
            captures.screenshot_saved = true;
        }
        capture.readback.reset();
#if BBLITE_SCREENSHOT_CAPTURE
        finish_dawn_screenshot(state, screenshot);
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        if (ui_after_capture_copy) {
            // Complete the canvas-only readback before transitioning the
            // surface back to a render attachment for host UI. Encoding both
            // uses in one submission can leave Dawn's map future unresolved.
            DawnCommandEncoder ui_encoder{wgpuDeviceCreateCommandEncoder(state.device, nullptr)};
            render_sprite_ui_dawn_frame(state, ui_encoder, surface_texture.texture, surface_view,
                                        state.ui, ui_frame, nullptr, state.ui_samples);
            DawnCommandBuffer ui_command{wgpuCommandEncoderFinish(ui_encoder, nullptr)};
            submit_dawn_command(state.queue, ui_command);
            ui_command.reset();
            ui_encoder.reset();
        }
#endif

        if (capture_ready && !captures.id_buffer_saved && !id_buffer_path.empty()) {
            save_dawn_geometry_id_buffer(state, width, height, render_plan.scene_items(), engine,
                                         id_buffer_path, false);
            captures.id_buffer_saved = true;
        }
        if (capture_ready && !captures.cluster_buffer_saved && !cluster_buffer_path.empty()) {
            save_dawn_geometry_id_buffer(state, width, height, render_plan.scene_items(), engine,
                                         cluster_buffer_path, true);
            captures.cluster_buffer_saved = true;
        }

        presentation.present(offscreen, state);
        if (benchmark && frame >= benchmark_warmup) {
            benchmark_samples.push_back(monotonic_milliseconds() - benchmark_start);
        }
        surface_view.reset();
        surface.reset();
        wgpuInstanceProcessEvents(state.instance);
#if BBLITE_DEVICE_RECOVERY
        if (state.is_lost()) {
            force_device_loss(engine);
            return FramePreparation::stop;
        }
#endif
        if (!state.last_error().empty()) {
            dawn_error("uncaptured error: " + state.last_error());
        }
#if BBLITE_DEVICE_RECOVERY
        if (engine.device_recovery) {
            auto& recovery = *engine.device_recovery;
            GpuTextureIdentity& environment = recovery.environments[scene.state.get()];
            if (environment.object == 0 || environment.generation != engine.device_generation ||
                state.published_environment_cube != state.environment_cube) {
                state.published_environment_cube = state.environment_cube;
                environment = publish_gpu_texture_identity(engine);
            }
            if (recovery.fallback.object == 0 ||
                recovery.fallback.generation != engine.device_generation ||
                state.published_white_texture != state.white_texture) {
                state.published_white_texture = state.white_texture;
                recovery.fallback = publish_gpu_texture_identity(engine);
            }
            auto& renderable_count = recovery.renderable_counts[scene.state.get()];
            renderable_count = state.meshes.size();
#if BBLITE_PINNED_BACKGROUNDS
            renderable_count += state.background_arms.size();
#endif
#if BBLITE_SHADOW_RECEIVERS
            recovery.shadows.resize(engine.shadow_generators.size());
            for (std::size_t i = 0; i < engine.shadow_generators.size(); ++i) {
                const auto& generator = engine.shadow_generators[i];
                if (generator.map_target.value >= state.render_targets.size())
                    continue;
                WGPUTexture texture =
                    handle_at(state.render_targets, generator.map_target).depth.get();
#if BBLITE_SHADOWS_ESM
                if (generator.filter == ShadowFilter::esm_directional &&
                    generator.esm_index < state.esm_blurs.size())
                    texture = state.esm_blurs[generator.esm_index].blur_v;
#endif
                recovery.shadows[i] = {engine.device_generation,
                                       reinterpret_cast<std::uintptr_t>(texture), nullptr};
            }
#endif
            recovery.resources_ready = true;
        }
#endif

        return FramePreparation::ready;
    }

    void complete() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& frame = data_.frame;
        [[maybe_unused]] auto& cpu_profile = data_.cpu_profile;
        [[maybe_unused]] auto& scene = data_.scene;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& render_plan = data_.render_plan;
        [[maybe_unused]] const auto& benchmark_start = current_frame().benchmark_start;
        [[maybe_unused]] const auto& updated = current_frame().updated;
        [[maybe_unused]] const auto& uploaded = current_frame().uploaded;
        [[maybe_unused]] const auto& written = current_frame().written;
        [[maybe_unused]] const auto& acquired = current_frame().acquired;
        finish_frame(engine);
        ++frame;
        // Profile-only too: this backend's benchmark sample above reads its
        // own `monotonic_milliseconds()` inline.
        const double end = cpu_profile ? monotonic_milliseconds() : 0.0;
        const long completed_frame = frame - 1;
        data_.frame_rate_profile.complete(completed_frame);
        MemoryProfile::on_frame(engine, scene, state.meshes, state.shared_shader_geometries);
        if (cpu_profile && frame_profile_due(completed_frame, end - benchmark_start)) {
            const std::size_t draw_commands = count_scene_draw_commands(
                render_plan.draw_lists, state.render_tasks,
                [](const DawnRenderTask& profiled) -> const auto& { return profiled.draw_lists; });
            // The SDL backend's labels where the phase is the same concept.
            // The acquire sits late here rather than at the loop head, and
            // `write_ms` is this backend's own phase: the per-draw block
            // writes WebGPU's no-push-constants model forces.
            print_cpu_frame_profile(completed_frame, end - benchmark_start, acquired - written,
                                    updated - benchmark_start, uploaded - updated,
                                    written - uploaded, end - acquired, render_plan.items.size(),
                                    draw_commands);
        }
    }

    void finish_run() {
        [[maybe_unused]] auto& engine = data_.engine;
        [[maybe_unused]] auto& state = data_.state;
        [[maybe_unused]] auto& benchmark_samples = data_.samples_ms;
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        [[maybe_unused]] auto& ui_runtime = data_.ui_runtime;
#endif
        report_benchmark(benchmark_samples, "Dawn", dawn_backend_driver_name(state.adapter));
#if BBLITE_DEVICE_RECOVERY
        bool owns_device = true;
#if BBLITE_OFFSCREEN_SURFACES
        // A realm renders on the Window host's shared device, which outlives
        // this engine's loss and disposal; the run releases only its references.
        owns_device = data_.offscreen == nullptr;
#endif
        if (owns_device && engine.device_recovery &&
            (engine.device_recovery->requested || engine.device_recovery->disposed))
            state.destroy_device();
#endif
#if BBLITE_HAS_UI && !BBLITE_WORKERS
        ui_runtime.reset();
#endif
        // No catch arm: everything `~DawnState` and the unique_ptr UI runtime
        // own unwinds on its own, and `pick_hook_guard` clears the hook on
        // either exit.
    }
};

SceneRun run_dawn_engine(Engine& engine) {
    return run_scene_engine_loop<DawnSceneRun>(engine, "Dawn renderer requires a registered scene.",
                                               [](DawnSceneRun& renderer, Engine& run_engine) {
                                                   return conduct_frame(renderer, run_engine);
                                               });
}

} // namespace bbl::pal

#endif
