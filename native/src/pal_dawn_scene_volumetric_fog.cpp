// Dawn volumetric fog passes: self-shadow march, froxel injection, temporal
// reprojection, optical integration, and HDR scene-color composite.
// SDL_GPU's twin is pal_sdl_gpu_scene_volumetric_fog.cpp; backend-neutral
// math and uniform packing live in pal_gpu_volumetric_fog.hpp.
#include <bblite/features/has_clustered_lights.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/light_cookies.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>

#if BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER && BBLITE_RENDERER_VOLUMETRIC_FOG

#include "pal_dawn_fullscreen.hpp"
#include "pal_dawn_scene.hpp"
#include "pal_gpu_volumetric_fog.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace bbl::pal {
inline namespace dawn_scene {

namespace {

struct DawnFogVolume3D {
    DawnTexture texture{};
    DawnTextureView view{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t depth = 0;
};

DawnFogVolume3D create_3d_rgba16f(DawnState& state, std::uint32_t width, std::uint32_t height,
                                  std::uint32_t depth, const char* label) {
    DawnFogVolume3D vol{};
    vol.width = (std::max)(1u, width);
    vol.height = (std::max)(1u, height);
    vol.depth = (std::max)(1u, depth);
    WGPUTextureDescriptor desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    desc.label = string_view(label);
    desc.dimension = WGPUTextureDimension_3D;
    desc.size = {vol.width, vol.height, vol.depth};
    desc.format = WGPUTextureFormat_RGBA16Float;
    desc.mipLevelCount = 1;
    desc.sampleCount = 1;
    desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_StorageBinding;
    vol.texture = DawnTexture{wgpuDeviceCreateTexture(state.device, &desc)};
    if (!vol.texture) {
        dawn_error(std::string("wgpuDeviceCreateTexture ") + label);
    }
    WGPUTextureViewDescriptor view_desc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    view_desc.dimension = WGPUTextureViewDimension_3D;
    view_desc.format = WGPUTextureFormat_RGBA16Float;
    view_desc.baseMipLevel = 0;
    view_desc.mipLevelCount = 1;
    view_desc.baseArrayLayer = 0;
    view_desc.arrayLayerCount = 1;
    vol.view = DawnTextureView{create_dawn_texture_view(vol.texture, &view_desc)};
    return vol;
}

DawnOwnedComputePipeline create_fog_compute_pipeline(DawnState& state, const std::string& stem,
                                                     const char* label,
                                                     const char* entry_point = "main") {
    DawnShaderModule mod{load_wgsl_module(state, stem)};
    WGPUComputePipelineDescriptor desc = WGPU_COMPUTE_PIPELINE_DESCRIPTOR_INIT;
    desc.label = string_view(label);
    desc.compute.module = mod;
    desc.compute.entryPoint = string_view(entry_point);
    DawnOwnedComputePipeline pipe{wgpuDeviceCreateComputePipeline(state.device, &desc)};
    if (!pipe) {
        dawn_error(std::string("wgpuDeviceCreateComputePipeline ") + label);
    }
    return pipe;
}

DawnRenderPipeline create_fog_composite_pipeline(DawnState& state, const std::string& stem,
                                                 std::uint32_t samples) {
    const DawnShaderModule module{load_wgsl_module(state, stem)};
    const WGPUTextureFormat format = WGPUTextureFormat_RGBA16Float;
    return create_dawn_fullscreen_pipeline(
        state.device, nullptr, {module, "vs"}, {module, "fs"}, {&format, 1},
        "volumetric-fog-composite",
        {.samples = samples, .blend = blend_state_from(fog_composite_blend)});
}

/** A packed block's buffer, of `bytes`. */
struct DawnFogBlock {
    DawnBuffer buffer{};
    std::size_t bytes = 0;
};

struct DawnVolumetricFogInstance {
    std::uint32_t program_id = invalid_handle;
    std::uint32_t composite_samples = 0;
    bool inject_has_light_cookies = false;
    bool integrate_has_light_cookies = false;
    DawnOwnedComputePipeline inject_pipeline{};
    DawnOwnedComputePipeline temporal_pipeline{};
    DawnOwnedComputePipeline integrate_pipeline{};
    DawnOwnedComputePipeline self_shadow_pipeline{};
    DawnRenderPipeline composite_pipeline{};

    DawnFogVolume3D injected{};
    DawnFogVolume3D integrated{};
    DawnFogVolume3D history_a{};
    DawnFogVolume3D history_b{};
    DawnFogVolume3D self_shadow_volume{};
    std::uint32_t self_shadow_res = 0;

    DawnBuffer params_buffer{};
    /** The buffers of `fog_uploaded_blocks`, by resource. */
    std::array<DawnFogBlock, static_cast<std::size_t>(FogResource::injected)> blocks{};
    DawnBuffer transfer_control_buffer{};
    float uploaded_transfer_enabled = -1.0f;
    DawnBuffer temporal_buffer{};
    DawnBuffer self_shadow_space_buffer{};
    DawnBuffer self_shadow_surface_space_buffer{};
    std::vector<DawnFogVolume3D> volume_masks{};

    VolumetricFogCpuState cpu{};
};

struct DawnFogDustInstance {
    std::uint32_t program_id = invalid_handle;
    std::uint32_t sample_count = 0;
    WGPUTextureFormat depth_format = WGPUTextureFormat_Undefined;
    DawnOwnedComputePipeline cull_pipeline{};
    DawnOwnedComputePipeline clamp_pipeline{};
    DawnRenderPipeline draw_pipeline{};
    DawnBuffer uniform_buffer{};
    DawnBuffer draw_args{};
    DawnBuffer visible{};
    std::uint32_t capacity = 0;
    VolumetricFogDustCpuState cpu{};
};

DawnFogVolume3D create_3d_r8unorm(DawnState& state, const PixelsTexture& tex, const char* label) {
    DawnFogVolume3D vol{};
    vol.width = (std::max)(1u, tex.width);
    vol.height = (std::max)(1u, tex.height);
    vol.depth = (std::max)(1u, tex.depth.value_or(1u));
    WGPUTextureDescriptor desc = WGPU_TEXTURE_DESCRIPTOR_INIT;
    desc.label = string_view(label);
    desc.dimension = WGPUTextureDimension_3D;
    desc.size = {vol.width, vol.height, vol.depth};
    desc.format = WGPUTextureFormat_R8Unorm;
    desc.mipLevelCount = 1;
    desc.sampleCount = 1;
    desc.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst;
    vol.texture = DawnTexture{wgpuDeviceCreateTexture(state.device, &desc)};
    if (!vol.texture)
        dawn_error(std::string("wgpuDeviceCreateTexture ") + label);
    const auto bytes = tex.rgba.bytes();
    WGPUTexelCopyTextureInfo dst{};
    dst.texture = vol.texture;
    WGPUTexelCopyBufferLayout layout{};
    layout.bytesPerRow = vol.width;
    layout.rowsPerImage = vol.height;
    WGPUExtent3D extent{vol.width, vol.height, vol.depth};
    wgpuQueueWriteTexture(state.queue, &dst, bytes.data(), bytes.size(), &layout, &extent);
    WGPUTextureViewDescriptor view_desc = WGPU_TEXTURE_VIEW_DESCRIPTOR_INIT;
    view_desc.dimension = WGPUTextureViewDimension_3D;
    view_desc.format = WGPUTextureFormat_R8Unorm;
    view_desc.baseMipLevel = 0;
    view_desc.mipLevelCount = 1;
    view_desc.baseArrayLayer = 0;
    view_desc.arrayLayerCount = 1;
    vol.view = DawnTextureView{create_dawn_texture_view(vol.texture, &view_desc)};
    return vol;
}

} // namespace

struct DawnVolumetricFogState {
    DawnSampler linear_sampler{};
    DawnSampler volume_mask_sampler{};
    DawnFogVolume3D fallback_volume{};
    DawnBuffer fallback_space{};
    DawnBuffer fallback_params{};
    DawnBuffer fallback_control{};
    WGPUTextureView active_self_shadow_view = nullptr;
    WGPUBuffer active_self_shadow_space = nullptr;
    WGPUTextureView active_integrated_view = nullptr;
    WGPUBuffer active_params_buffer = nullptr;
    WGPUBuffer active_transfer_control = nullptr;
    std::vector<DawnVolumetricFogInstance> instances{};
    std::unordered_map<std::uint32_t, DawnFogDustInstance> dust_instances{};
};

void release_dawn_volumetric_fog_state(DawnVolumetricFogState* ptr) noexcept { delete ptr; }

namespace {

DawnVolumetricFogState& ensure_volumetric_fog_state(DawnState& state) {
    if (!state.volumetric_fog) {
        auto owned = std::unique_ptr<DawnVolumetricFogState, void (*)(DawnVolumetricFogState*)>(
            new DawnVolumetricFogState{}, &release_dawn_volumetric_fog_state);
        WGPUSamplerDescriptor samp = WGPU_SAMPLER_DESCRIPTOR_INIT;
        samp.addressModeU = WGPUAddressMode_ClampToEdge;
        samp.addressModeV = WGPUAddressMode_ClampToEdge;
        samp.addressModeW = WGPUAddressMode_ClampToEdge;
        samp.magFilter = WGPUFilterMode_Linear;
        samp.minFilter = WGPUFilterMode_Linear;
        samp.mipmapFilter = WGPUMipmapFilterMode_Nearest;
        owned->linear_sampler = DawnSampler{wgpuDeviceCreateSampler(state.device, &samp)};
        if (!owned->linear_sampler) {
            dawn_error("wgpuDeviceCreateSampler volumetric-fog");
        }
        WGPUSamplerDescriptor mask_samp = WGPU_SAMPLER_DESCRIPTOR_INIT;
        mask_samp.addressModeU = WGPUAddressMode_Repeat;
        mask_samp.addressModeV = WGPUAddressMode_Repeat;
        mask_samp.addressModeW = WGPUAddressMode_Repeat;
        mask_samp.magFilter = WGPUFilterMode_Linear;
        mask_samp.minFilter = WGPUFilterMode_Linear;
        mask_samp.mipmapFilter = WGPUMipmapFilterMode_Linear;
        owned->volume_mask_sampler = DawnSampler{wgpuDeviceCreateSampler(state.device, &mask_samp)};
        if (!owned->volume_mask_sampler) {
            dawn_error("wgpuDeviceCreateSampler fog-volume-mask");
        }
        owned->fallback_volume = create_3d_rgba16f(state, 1, 1, 1, "fog-self-shadow-fallback");
        const std::array<float, 16> zeros{};
        owned->fallback_space = DawnBuffer{create_buffer(
            state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, zeros.data(), sizeof(zeros))};
        const std::array<float, 68> zero_params{};
        owned->fallback_params =
            DawnBuffer{create_buffer(state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst,
                                     zero_params.data(), sizeof(zero_params))};
        const std::array<float, 4> zero_ctrl{};
        owned->fallback_control =
            DawnBuffer{create_buffer(state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst,
                                     zero_ctrl.data(), sizeof(zero_ctrl))};
        state.volumetric_fog = std::move(owned);
    }
    return *state.volumetric_fog;
}

DawnVolumetricFogInstance& ensure_fog_instance(DawnState& state, VolumetricFogHandle handle,
                                               const VolumetricFogRecord& fog,
                                               std::optional<std::uint32_t> sample_count) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    if (vfs.instances.size() <= handle.value) {
        vfs.instances.resize(handle.value + 1u);
    }
    DawnVolumetricFogInstance& inst = vfs.instances[handle.value];
    if (inst.program_id != fog.program_id) {
        const std::string prefix = "volumetric-fog-" + std::to_string(fog.program_id);
        inst.inject_pipeline =
            create_fog_compute_pipeline(state, prefix + "-inject.comp", "fog-inject");
        inst.integrate_pipeline =
            create_fog_compute_pipeline(state, prefix + "-integrate.comp", "fog-integrate");
#if BBLITE_LIGHT_COOKIES
        inst.inject_has_light_cookies =
            dawn_compute_stage_binds(prefix + "-inject.comp", "lightCookies");
        inst.integrate_has_light_cookies =
            dawn_compute_stage_binds(prefix + "-integrate.comp", "lightCookies");
#endif
        inst.composite_pipeline.reset();
        inst.composite_samples = 0;
        if (fog.temporal_reprojection) {
            inst.temporal_pipeline =
                create_fog_compute_pipeline(state, prefix + "-temporal.comp", "fog-temporal");
        } else {
            inst.temporal_pipeline.reset();
        }
        if (fog.self_shadow_enabled) {
            inst.self_shadow_pipeline =
                create_fog_compute_pipeline(state, prefix + "-self-shadow.comp", "fog-self-shadow");
        } else {
            inst.self_shadow_pipeline.reset();
        }
        if (!inst.params_buffer) {
            inst.params_buffer = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, 68 * 4)};
        }
        if (fog.transparency_enabled && !inst.transfer_control_buffer) {
            const std::array<float, 4> zeros{};
            inst.transfer_control_buffer =
                DawnBuffer{create_buffer(state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst,
                                         zeros.data(), sizeof(zeros))};
            inst.uploaded_transfer_enabled = 0.0f;
        }
        if (fog.temporal_reprojection && !inst.temporal_buffer) {
            const std::size_t bytes = fog.ray_distance_sampling ? 32u * 4u : 28u * 4u;
            inst.temporal_buffer = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, bytes)};
        }
        if (fog.self_shadow_enabled) {
            const std::uint32_t res = static_cast<std::uint32_t>(fog.self_shadow_resolution);
            if (!inst.self_shadow_volume.texture || inst.self_shadow_res != res) {
                inst.self_shadow_volume =
                    create_3d_rgba16f(state, res, res, res, "fog-self-shadow");
                inst.self_shadow_res = res;
            }
            if (!inst.self_shadow_space_buffer) {
                const std::array<float, 16> zeros{};
                inst.self_shadow_space_buffer = DawnBuffer{create_buffer(
                    state,
                    WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst | WGPUBufferUsage_CopySrc,
                    zeros.data(), sizeof(zeros))};
            }
            if (fog.self_shadow_surfaces && !inst.self_shadow_surface_space_buffer) {
                const std::array<float, 16> zeros{};
                inst.self_shadow_surface_space_buffer = DawnBuffer{
                    create_buffer(state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst,
                                  zeros.data(), sizeof(zeros))};
            }
        }
        inst.program_id = fog.program_id;
        inst.cpu.frame.temporal_reset = true;
    }
    if (sample_count.has_value()) {
        const std::uint32_t samples = (std::max)(1u, *sample_count);
        if (!inst.composite_pipeline || inst.composite_samples != samples) {
            const std::string prefix = "volumetric-fog-" + std::to_string(fog.program_id);
            inst.composite_pipeline =
                create_fog_composite_pipeline(state, prefix + "-composite.frag", samples);
            inst.composite_samples = samples;
        }
    }
    return inst;
}

} // namespace

void prepare_volumetric_fog_surfaces_before_opaque(DawnState& state, const Engine& engine,
                                                   const Scene& scene) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    vfs.active_self_shadow_view = vfs.fallback_volume.view;
    vfs.active_self_shadow_space = vfs.fallback_space;
    vfs.active_integrated_view = vfs.fallback_volume.view;
    vfs.active_params_buffer = vfs.fallback_params;
    vfs.active_transfer_control = vfs.fallback_control;
    release_disposed_volumetric_fogs(vfs.instances, vfs.dust_instances, engine);
    if (!scene.volumetric_fog)
        return;
    const VolumetricFogHandle handle = *scene.volumetric_fog;
    const VolumetricFogRecord* const live = live_volumetric_fog(engine, handle);
    if (!live)
        return;
    const VolumetricFogRecord& fog = *live;
    DawnVolumetricFogInstance& inst = ensure_fog_instance(state, handle, fog, std::nullopt);
    if (fog.transparency_enabled) {
        if (!inst.integrated.texture) {
            const CameraRecord* cam = scene.camera.value < engine.cameras.size()
                                          ? &engine.cameras[scene.camera.value]
                                          : nullptr;
            if (cam && state.surface_width > 0 && state.surface_height > 0) {
                if (const auto grid = expected_volumetric_fog_grid(engine, fog, state.surface_width,
                                                                   state.surface_height))
                    size_fog_volumes(inst, fog, *grid, [&](const char* label) {
                        return create_3d_rgba16f(state, grid->width, grid->height, grid->depth,
                                                 label);
                    });
            }
        }
        if (inst.integrated.view && inst.params_buffer && inst.transfer_control_buffer) {
            vfs.active_integrated_view = inst.integrated.view;
            vfs.active_params_buffer = inst.params_buffer;
            vfs.active_transfer_control = inst.transfer_control_buffer;
            if (inst.uploaded_transfer_enabled != 0.0f) {
                const std::array<float, 4> zeros{};
                DawnGpuDevice{state.queue}.write_buffer(inst.transfer_control_buffer, 0,
                                                        zeros.data(), sizeof(zeros));
                inst.uploaded_transfer_enabled = 0.0f;
            }
        }
    }
    if (!fog.self_shadow_enabled || !fog.self_shadow_surfaces)
        return;
    if (!inst.self_shadow_surface_space_buffer)
        return;
    vfs.active_self_shadow_view = inst.self_shadow_volume.view;
    vfs.active_self_shadow_space = inst.self_shadow_surface_space_buffer;
    const float next_strength = fog_self_shadow_surface_strength(inst.cpu, fog, engine, scene);
    if (inst.cpu.self_shadow_surface_strength != next_strength) {
        inst.cpu.self_shadow_surface_strength = next_strength;
        DawnGpuDevice{state.queue}.write_buffer(inst.self_shadow_surface_space_buffer, 60,
                                                &next_strength, sizeof(next_strength));
    }
}

std::pair<WGPUTextureView, WGPUSampler>
volumetric_fog_active_self_shadow_texture(DawnState& state) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return {vfs.active_self_shadow_view ? vfs.active_self_shadow_view : vfs.fallback_volume.view,
            vfs.linear_sampler};
}

WGPUBuffer volumetric_fog_active_self_shadow_space(DawnState& state) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return vfs.active_self_shadow_space ? vfs.active_self_shadow_space : vfs.fallback_space;
}

std::pair<WGPUTextureView, WGPUSampler> volumetric_fog_active_integrated_texture(DawnState& state) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return {vfs.active_integrated_view ? vfs.active_integrated_view : vfs.fallback_volume.view,
            vfs.linear_sampler};
}

WGPUBuffer volumetric_fog_active_params_buffer(DawnState& state) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return vfs.active_params_buffer ? vfs.active_params_buffer : vfs.fallback_params;
}

WGPUBuffer volumetric_fog_active_transfer_control(DawnState& state) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return vfs.active_transfer_control ? vfs.active_transfer_control : vfs.fallback_control;
}

/** The entry of what a pass binds, as this backend holds it. */
static WGPUBindGroupEntry fog_binding_entry(DawnState& state, const Engine& engine,
                                            const Scene& scene, DawnVolumetricFogState& vfs,
                                            const DawnVolumetricFogInstance& inst,
                                            const VolumetricFogRecord& fog,
                                            const FogBinding& binding) {
    const std::uint32_t at = binding.binding;
    const auto block = [&](WGPUBuffer buffer) {
        return dawn_buffer_entry(at, buffer,
                                 fog_block(inst.cpu, fog, binding.resource).size_bytes());
    };
    switch (binding.resource) {
    case FogResource::params:
        return block(inst.params_buffer);
    case FogResource::self_shadow_space:
        return block(inst.self_shadow_space_buffer);
    case FogResource::temporal_params:
        return block(inst.temporal_buffer);
    case FogResource::density:
    case FogResource::selected_lights:
    case FogResource::shadow_controls:
    case FogResource::cluster_control:
    case FogResource::color_field:
    case FogResource::environment_sh:
    case FogResource::emission_field:
        return block(inst.blocks.at(static_cast<std::size_t>(binding.resource)).buffer);
    case FogResource::injected:
        return dawn_texture_view_entry(at, inst.injected.view);
    case FogResource::integrated:
        return dawn_texture_view_entry(at, inst.integrated.view);
    case FogResource::history:
        return dawn_texture_view_entry(at, binding.index == 0 ? inst.history_a.view
                                                              : inst.history_b.view);
    case FogResource::self_shadow_volume:
        return dawn_texture_view_entry(at, inst.self_shadow_volume.view);
    case FogResource::volume_mask:
        return dawn_texture_view_entry(at, inst.volume_masks.at(binding.index).view);
    case FogResource::volume_mask_sampler:
        return dawn_sampler_entry(at, vfs.volume_mask_sampler);
    case FogResource::linear_sampler:
        return dawn_sampler_entry(at, vfs.linear_sampler);
#if BBLITE_SHADOW_RECEIVERS
    case FogResource::shadow_map:
        return dawn_texture_view_entry(
            at, shadow_map_view(state, engine, ShadowGeneratorHandle{binding.index}));
    case FogResource::shadow_sampler:
        ensure_shadow_samplers(state);
        return dawn_sampler_entry(at, engine.shadow_generators.at(binding.index).filter ==
                                              ShadowFilter::esm_directional
                                          ? state.shadow_filtering_sampler
                                          : state.shadow_comparison_sampler);
    case FogResource::shadow_block:
        return dawn_buffer_entry(at, state.shadow_uniforms.at(binding.index),
                                 state.shadow_refresh.blocks.at(binding.index).size);
#endif
#if BBLITE_HAS_CLUSTERED_LIGHTS
    case FogResource::cluster_params:
        return dawn_buffer_entry(at, state.clustered.params, 32);
    case FogResource::cluster_lights:
        return dawn_texture_view_entry(at, state.clustered.lights);
    case FogResource::cluster_cells:
        return dawn_texture_view_entry(at, state.clustered.cells);
    case FogResource::cluster_indices:
        return dawn_texture_view_entry(at, state.clustered.indices);
#endif
#if BBLITE_LIGHT_COOKIES
    case FogResource::cookie_block:
        return dawn_buffer_entry(at, light_cookie_uniform_buffer(state, scene),
                                 upstream::light_cookie_ubo_bytes);
    case FogResource::cookie_atlas:
        return dawn_texture_view_entry(at, light_cookie_texture(state, scene).first);
    case FogResource::cookie_sampler:
        return dawn_sampler_entry(at, light_cookie_texture(state, scene).second);
#endif
    default:
        static_cast<void>(engine);
        static_cast<void>(scene);
        dawn_error("a volumetric fog pass binds a resource this build does not have.");
    }
}

static void encode_fog_pass(DawnState& state, const Engine& engine, const Scene& scene,
                            DawnVolumetricFogState& vfs, const DawnVolumetricFogInstance& inst,
                            const VolumetricFogRecord& fog, WGPUCommandEncoder encoder,
                            const FogPass& pass) {
    const auto [pipeline, label] = [&]() -> std::pair<WGPUComputePipeline, const char*> {
        switch (pass.kind) {
        case FogPassKind::self_shadow:
            return {inst.self_shadow_pipeline, "volumetric-fog-self-shadow"};
        case FogPassKind::inject:
            return {inst.inject_pipeline, "volumetric-fog-inject"};
        case FogPassKind::temporal:
            return {inst.temporal_pipeline, "volumetric-fog-temporal"};
        case FogPassKind::integrate:
            break;
        }
        return {inst.integrate_pipeline, "volumetric-fog-integrate"};
    }();
    std::array<std::vector<WGPUBindGroupEntry>, 3> entries;
    for (const FogBinding& binding : pass.bindings) {
        entries.at(binding.group)
            .push_back(fog_binding_entry(state, engine, scene, vfs, inst, fog, binding));
    }
    WGPUComputePassDescriptor pass_descriptor = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
    pass_descriptor.label = string_view(label);
    DawnComputePass encoded{wgpuCommandEncoderBeginComputePass(encoder, &pass_descriptor)};
    wgpuComputePassEncoderSetPipeline(encoded, pipeline);
    for (std::uint32_t group = 0; group < entries.size(); ++group) {
        if (entries[group].empty())
            continue;
        const DawnBindGroupLayout layout{wgpuComputePipelineGetBindGroupLayout(pipeline, group)};
        WGPUBindGroupDescriptor descriptor = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        descriptor.layout = layout;
        descriptor.entryCount = entries[group].size();
        descriptor.entries = entries[group].data();
        const DawnBindGroup bound{wgpuDeviceCreateBindGroup(state.device, &descriptor)};
        wgpuComputePassEncoderSetBindGroup(encoded, group, bound, 0, nullptr);
    }
    wgpuComputePassEncoderDispatchWorkgroups(encoded, pass.workgroups[0], pass.workgroups[1],
                                             pass.workgroups[2]);
    wgpuComputePassEncoderEnd(encoded);
}

void record_volumetric_fog_phase(DawnState& state, const Engine& engine, const Scene& scene,
                                 const CameraRecord& camera, WGPUCommandEncoder encoder,
                                 WGPUTextureView color_view, WGPUTextureView depth_view,
                                 std::uint32_t width, std::uint32_t height,
                                 std::uint32_t sample_count) {
    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    const VolumetricFogRecord* const composited =
        composited_scene_fog(engine, scene, vfs.instances);
    if (!composited)
        return;
    const VolumetricFogRecord& fog = *composited;
    DawnVolumetricFogInstance& inst =
        ensure_fog_instance(state, *scene.volumetric_fog, fog, sample_count);
    FogPassResources resources{.self_shadow_resolution = inst.self_shadow_res};
#if BBLITE_HAS_CLUSTERED_LIGHTS
    resources.clustered = state.clustered.created;
#endif
#if BBLITE_LIGHT_COOKIES
    resources.inject_cookies = inst.inject_has_light_cookies;
    resources.integrate_cookies = inst.integrate_has_light_cookies;
#endif
    const VolumetricFogFramePrep prep = prepare_volumetric_fog_frame(
        inst.cpu, fog, engine, scene, camera, width, height,
        volumetric_fog_frame_inputs(state, scene), resources,
        [&](const VolumetricFogGrid& grid) {
            size_fog_volumes(inst, fog, grid, [&](const char* label) {
                return create_3d_rgba16f(state, grid.width, grid.height, grid.depth, label);
            });
        },
        [&](std::size_t idx, const PixelsTexture& tex) {
            inst.volume_masks[idx] = create_3d_r8unorm(state, tex, "fog-volume-mask");
        });
    if (!prep.composites)
        return;

    DawnGpuDevice device{state.queue};
    for (const FogUploadedBlock& packed : fog_uploaded_blocks(inst.cpu.frame)) {
        const std::span<const float> data = fog_block(inst.cpu, fog, packed.resource);
        if (data.empty())
            continue;
        DawnFogBlock& held = inst.blocks.at(static_cast<std::size_t>(packed.resource));
        const bool resized = held.bytes != data.size_bytes();
        if (resized) {
            held.buffer =
                DawnBuffer{create_buffer(state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst,
                                         nullptr, data.size_bytes())};
            held.bytes = data.size_bytes();
        }
        if (resized || packed.dirty)
            device.write_buffer(held.buffer, 0, data.data(), data.size_bytes());
    }

    if (!prep.passes.empty()) {
        const auto upload = [&](WGPUBuffer buffer, FogResource resource) {
            const std::span<const float> block = fog_block(inst.cpu, fog, resource);
            device.write_buffer(buffer, 0, block.data(), block.size_bytes());
        };
        upload(inst.params_buffer, FogResource::params);
        if (prep.injects() && fog.temporal_reprojection)
            upload(inst.temporal_buffer, FogResource::temporal_params);
        if (inst.cpu.frame.self_shadow.dirty)
            upload(inst.self_shadow_space_buffer, FogResource::self_shadow_space);
        for (const FogPass& pass : prep.passes)
            encode_fog_pass(state, engine, scene, vfs, inst, fog, encoder, pass);
        if (prep.self_shadow_surface_changed) {
            wgpuCommandEncoderCopyBufferToBuffer(
                encoder, inst.self_shadow_space_buffer, 0, inst.self_shadow_surface_space_buffer, 0,
                publish_fog_self_shadow_surface(inst.cpu) * sizeof(float));
        }
    } else if (prep.params_upload) {
        const auto changed = std::span{inst.cpu.params.data}.subspan(*prep.params_upload);
        device.write_buffer(inst.params_buffer, *prep.params_upload * sizeof(float), changed.data(),
                            changed.size_bytes());
    }

    // 5. Fullscreen composite into HDR scene color
    {
        DawnBindGroupLayout comp_layout{
            wgpuRenderPipelineGetBindGroupLayout(inst.composite_pipeline, 0)};
        std::array<WGPUBindGroupEntry, 4> entries{
            dawn_buffer_entry(0, inst.params_buffer, 68 * 4),
            dawn_texture_view_entry(1, depth_view),
            dawn_texture_view_entry(2, inst.integrated.view),
            dawn_sampler_entry(3, vfs.linear_sampler),
        };
        WGPUBindGroupDescriptor bg_desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        bg_desc.layout = comp_layout;
        bg_desc.entryCount = entries.size();
        bg_desc.entries = entries.data();
        DawnBindGroup bg{wgpuDeviceCreateBindGroup(state.device, &bg_desc)};

        WGPURenderPassColorAttachment color_attachment = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
        color_attachment.view = color_view;
        color_attachment.loadOp = WGPULoadOp_Load;
        color_attachment.storeOp = WGPUStoreOp_Store;
        WGPURenderPassDescriptor pass_desc = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
        pass_desc.label = string_view("volumetric-fog-composite");
        pass_desc.colorAttachmentCount = 1;
        pass_desc.colorAttachments = &color_attachment;
        DawnRenderPass pass{wgpuCommandEncoderBeginRenderPass(encoder, &pass_desc)};
        wgpuRenderPassEncoderSetPipeline(pass, inst.composite_pipeline);
        wgpuRenderPassEncoderSetBindGroup(pass, 0, bg, 0, nullptr);
        count_gpu_draw(wgpuRenderPassEncoderDraw, pass, 3, 1, 0, 0);
        wgpuRenderPassEncoderEnd(pass);
        pass.reset();
    }

    if (fog.transparency_enabled && inst.integrated.view && inst.params_buffer &&
        inst.transfer_control_buffer) {
        vfs.active_integrated_view = inst.integrated.view;
        vfs.active_params_buffer = inst.params_buffer;
        vfs.active_transfer_control = inst.transfer_control_buffer;
        if (inst.uploaded_transfer_enabled != 1.0f) {
            const std::array<float, 4> enabled{1.0f, 0.0f, 0.0f, 0.0f};
            DawnGpuDevice{state.queue}.write_buffer(inst.transfer_control_buffer, 0, enabled.data(),
                                                    sizeof(enabled));
            inst.uploaded_transfer_enabled = 1.0f;
        }
    }
}

void record_volumetric_fog_dust_task(DawnState& state, Engine& engine, TaskHandle task_handle,
                                     WGPUBuffer scene_ubo, double delta_ms,
                                     WGPUCommandEncoder encoder, WGPUTextureView color_view,
                                     WGPUTextureView depth_view, WGPUTextureFormat depth_format,
                                     std::uint32_t width, std::uint32_t height,
                                     std::uint32_t sample_count) {
    if (task_handle.value >= engine.frame_tasks.size())
        return;
    auto& dust = engine.frame_tasks[task_handle.value].volumetric_fog_dust;
    if (dust.fog.value >= engine.volumetric_fogs.size())
        return;
    const VolumetricFogRecord& fog = engine.volumetric_fogs[dust.fog.value];
    if (!fog.enabled || fog.disposed || !scene_ubo || !color_view || !depth_view)
        return;

    DawnVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    if (dust.fog.value >= vfs.instances.size())
        return;
    const DawnVolumetricFogInstance& fog_inst = vfs.instances[dust.fog.value];
    if (!fog_inst.cpu.transfers || !fog_inst.integrated.view || !fog_inst.params_buffer)
        return;

    DawnFogDustInstance& dinst = vfs.dust_instances[task_handle.value];
    const VolumetricFogDustPrep prep =
        prepare_volumetric_fog_dust(dinst.cpu, dust, delta_ms, width, height);
    if (prep.count == 0u)
        return;

    const std::uint32_t samples = (std::max)(1u, sample_count);
    if (dinst.program_id != fog.program_id || dinst.sample_count != samples ||
        dinst.depth_format != depth_format) {
        const std::string prefix = "volumetric-fog-" + std::to_string(fog.program_id);
        dinst.cull_pipeline =
            create_fog_compute_pipeline(state, prefix + "-dust-cull.comp", "fog-dust-cull", "cull");
        dinst.clamp_pipeline = create_fog_compute_pipeline(state, prefix + "-dust-clamp.comp",
                                                           "fog-dust-clamp", "clampCount");

        DawnShaderModule draw_mod{load_wgsl_module(state, prefix + "-dust-draw.frag")};
        WGPUBlendState blend{};
        blend.color.srcFactor = WGPUBlendFactor_One;
        blend.color.dstFactor = WGPUBlendFactor_One;
        blend.color.operation = WGPUBlendOperation_Add;
        blend.alpha.srcFactor = WGPUBlendFactor_Zero;
        blend.alpha.dstFactor = WGPUBlendFactor_One;
        blend.alpha.operation = WGPUBlendOperation_Add;

        WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
        target.format = WGPUTextureFormat_RGBA16Float;
        target.blend = &blend;
        target.writeMask = WGPUColorWriteMask_All;

        WGPUFragmentState frag = WGPU_FRAGMENT_STATE_INIT;
        frag.module = draw_mod;
        frag.entryPoint = string_view("fs");
        frag.targetCount = 1;
        frag.targets = &target;

        WGPUDepthStencilState ds = WGPU_DEPTH_STENCIL_STATE_INIT;
        ds.format = depth_format;
        ds.depthWriteEnabled = WGPUOptionalBool_False;
        ds.depthCompare = WGPUCompareFunction_GreaterEqual;

        WGPURenderPipelineDescriptor rp = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
        rp.label = string_view("volumetric-fog-dust");
        rp.vertex.module = draw_mod;
        rp.vertex.entryPoint = string_view("vs");
        rp.primitive.topology = WGPUPrimitiveTopology_TriangleStrip;
        rp.multisample.count = samples;
        rp.multisample.mask = 0xFFFFFFFFu;
        rp.depthStencil = &ds;
        rp.fragment = &frag;
        dinst.draw_pipeline = DawnRenderPipeline{wgpuDeviceCreateRenderPipeline(state.device, &rp)};
        if (!dinst.draw_pipeline)
            dawn_error("wgpuDeviceCreateRenderPipeline volumetric-fog-dust");

        if (!dinst.uniform_buffer) {
            dinst.uniform_buffer = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, 64u)};
        }
        if (!dinst.draw_args) {
            const std::array<std::uint32_t, 4> init_args{4u, 0u, 0u, 0u};
            dinst.draw_args = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Indirect | WGPUBufferUsage_Storage | WGPUBufferUsage_CopyDst,
                init_args.data(), sizeof(init_args))};
        }
        dinst.program_id = fog.program_id;
        dinst.sample_count = samples;
        dinst.depth_format = depth_format;
    }

    const std::uint32_t wanted = fog_dust_capacity(prep.count, engine);
    if (!dinst.visible || dinst.capacity != wanted) {
        WGPUBufferDescriptor vb = WGPU_BUFFER_DESCRIPTOR_INIT;
        vb.label = string_view("fog-dust-visible");
        vb.size = static_cast<std::uint64_t>(wanted) * 16u;
        vb.usage = WGPUBufferUsage_Storage;
        dinst.visible = DawnBuffer{wgpuDeviceCreateBuffer(state.device, &vb)};
        if (!dinst.visible)
            dawn_error("wgpuDeviceCreateBuffer fog-dust-visible");
        dinst.capacity = wanted;
    }

    DawnGpuDevice{state.queue}.write_buffer(dinst.uniform_buffer, 0, dinst.cpu.uniforms.data(),
                                            sizeof(dinst.cpu.uniforms));
    wgpuCommandEncoderClearBuffer(encoder, dinst.draw_args, 4, 4);

    {
        DawnBindGroupLayout cull_bgl{wgpuComputePipelineGetBindGroupLayout(dinst.cull_pipeline, 0)};
        const std::array<WGPUBindGroupEntry, 7> entries{
            dawn_buffer_entry(0, scene_ubo, sizeof(upstream::SceneUniforms)),
            dawn_buffer_entry(1, dinst.uniform_buffer, sizeof(dinst.cpu.uniforms)),
            dawn_buffer_entry(2, fog_inst.params_buffer, 68u * 4u),
            dawn_texture_view_entry(3, fog_inst.integrated.view),
            dawn_sampler_entry(4, vfs.linear_sampler),
            dawn_buffer_entry(5, dinst.draw_args, 16u),
            dawn_buffer_entry(6, dinst.visible, static_cast<std::uint64_t>(dinst.capacity) * 16u),
        };
        WGPUBindGroupDescriptor bg_desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        bg_desc.layout = cull_bgl;
        bg_desc.entryCount = entries.size();
        bg_desc.entries = entries.data();
        DawnBindGroup bg{wgpuDeviceCreateBindGroup(state.device, &bg_desc)};

        WGPUComputePassDescriptor cdesc = WGPU_COMPUTE_PASS_DESCRIPTOR_INIT;
        cdesc.label = string_view("volumetric-fog-dust-cull");
        DawnComputePass cpass{wgpuCommandEncoderBeginComputePass(encoder, &cdesc)};
        wgpuComputePassEncoderSetPipeline(cpass, dinst.cull_pipeline);
        wgpuComputePassEncoderSetBindGroup(cpass, 0, bg, 0, nullptr);
        wgpuComputePassEncoderDispatchWorkgroups(cpass, prep.groups_x, prep.groups_y, 1u);
        if (dinst.capacity < prep.count) {
            wgpuComputePassEncoderSetPipeline(cpass, dinst.clamp_pipeline);
            wgpuComputePassEncoderDispatchWorkgroups(cpass, 1u, 1u, 1u);
        }
        wgpuComputePassEncoderEnd(cpass);
        cpass.reset();
    }

    {
        DawnBindGroupLayout draw_bgl{wgpuRenderPipelineGetBindGroupLayout(dinst.draw_pipeline, 0)};
        const std::array<WGPUBindGroupEntry, 2> entries{
            dawn_buffer_entry(0, dinst.visible, static_cast<std::uint64_t>(dinst.capacity) * 16u),
            dawn_buffer_entry(1, dinst.uniform_buffer, sizeof(dinst.cpu.uniforms)),
        };
        WGPUBindGroupDescriptor bg_desc = WGPU_BIND_GROUP_DESCRIPTOR_INIT;
        bg_desc.layout = draw_bgl;
        bg_desc.entryCount = entries.size();
        bg_desc.entries = entries.data();
        DawnBindGroup bg{wgpuDeviceCreateBindGroup(state.device, &bg_desc)};

        WGPURenderPassColorAttachment color_att = WGPU_RENDER_PASS_COLOR_ATTACHMENT_INIT;
        color_att.view = color_view;
        color_att.loadOp = WGPULoadOp_Load;
        color_att.storeOp = WGPUStoreOp_Store;

        WGPURenderPassDepthStencilAttachment depth_att =
            WGPU_RENDER_PASS_DEPTH_STENCIL_ATTACHMENT_INIT;
        depth_att.view = depth_view;
        depth_att.depthReadOnly = true;
        depth_att.stencilReadOnly = (depth_format == WGPUTextureFormat_Depth24PlusStencil8 ||
                                     depth_format == WGPUTextureFormat_Depth32FloatStencil8);

        WGPURenderPassDescriptor rp = WGPU_RENDER_PASS_DESCRIPTOR_INIT;
        rp.label = string_view("volumetric-fog-dust");
        rp.colorAttachmentCount = 1;
        rp.colorAttachments = &color_att;
        rp.depthStencilAttachment = &depth_att;

        DawnRenderPass rpass{wgpuCommandEncoderBeginRenderPass(encoder, &rp)};
        wgpuRenderPassEncoderSetPipeline(rpass, dinst.draw_pipeline);
        wgpuRenderPassEncoderSetBindGroup(rpass, 0, bg, 0, nullptr);
        wgpuRenderPassEncoderDrawIndirect(rpass, dinst.draw_args, 0);
        wgpuRenderPassEncoderEnd(rpass);
        rpass.reset();
    }
}

} // namespace dawn_scene
} // namespace bbl::pal

#endif
