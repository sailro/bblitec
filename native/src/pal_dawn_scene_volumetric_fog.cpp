// Dawn volumetric fog passes: self-shadow march, froxel injection, temporal
// reprojection, optical integration, and HDR scene-color composite.
// SDL_GPU's twin is pal_sdl_gpu_scene_volumetric_fog.cpp; backend-neutral
// math and uniform packing live in pal_gpu_volumetric_fog.hpp.
#include <bblite/features/has_clustered_lights.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/light_cookies.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>

#if BBLITE_HAS_DAWN && BBLITE_HAS_PBR_RENDERER && BBLITE_RENDERER_VOLUMETRIC_FOG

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
                                                     const char* entry_point = "main",
                                                     bool* out_has_light_cookies = nullptr) {
    if (out_has_light_cookies) {
        const auto bytes = read_binary_file(gpu_shader_path(stem + ".native.wgsl"));
        const std::string_view text(reinterpret_cast<const char*>(bytes.data()), bytes.size());
        *out_has_light_cookies = text.find("lightCookies") != std::string_view::npos;
    }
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
    DawnShaderModule mod{load_wgsl_module(state, stem)};
    WGPUBlendState blend{};
    blend.color.srcFactor = WGPUBlendFactor_One;
    blend.color.dstFactor = WGPUBlendFactor_SrcAlpha;
    blend.color.operation = WGPUBlendOperation_Add;
    blend.alpha.srcFactor = WGPUBlendFactor_Zero;
    blend.alpha.dstFactor = WGPUBlendFactor_One;
    blend.alpha.operation = WGPUBlendOperation_Add;

    WGPUColorTargetState target = WGPU_COLOR_TARGET_STATE_INIT;
    target.format = WGPUTextureFormat_RGBA16Float;
    target.blend = &blend;
    target.writeMask = WGPUColorWriteMask_All;

    WGPUFragmentState frag = WGPU_FRAGMENT_STATE_INIT;
    frag.module = mod;
    frag.entryPoint = string_view("fs");
    frag.targetCount = 1;
    frag.targets = &target;

    WGPURenderPipelineDescriptor desc = WGPU_RENDER_PIPELINE_DESCRIPTOR_INIT;
    desc.label = string_view("volumetric-fog-composite");
    desc.vertex.module = mod;
    desc.vertex.entryPoint = string_view("vs");
    desc.primitive.topology = WGPUPrimitiveTopology_TriangleList;
    desc.multisample.count = (std::max)(1u, samples);
    desc.multisample.mask = 0xFFFFFFFFu;
    desc.fragment = &frag;
    DawnRenderPipeline pipe{wgpuDeviceCreateRenderPipeline(state.device, &desc)};
    if (!pipe) {
        dawn_error("wgpuDeviceCreateRenderPipeline volumetric-fog-composite");
    }
    return pipe;
}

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
    DawnBuffer selected_lights_buffer{};
    std::size_t selected_lights_buffer_bytes = 0;
    DawnBuffer cluster_control_buffer{};
    DawnBuffer density_uniforms_buffer{};
    std::size_t density_uniforms_buffer_bytes = 0;
    DawnBuffer transfer_control_buffer{};
    float uploaded_transfer_enabled = -1.0f;
    DawnBuffer temporal_buffer{};
    DawnBuffer env_sh_buffer{};
    DawnBuffer shadow_controls_buffer{};
    DawnBuffer color_field_buffer{};
    std::size_t color_field_buffer_bytes = 0;
    DawnBuffer emission_field_buffer{};
    std::size_t emission_field_buffer_bytes = 0;
    DawnBuffer self_shadow_space_buffer{};
    DawnBuffer self_shadow_surface_space_buffer{};
    DawnBuffer volumes_buffer{};
    std::size_t volumes_buffer_bytes = 0;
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
        inst.inject_pipeline = create_fog_compute_pipeline(
            state, prefix + "-inject.comp", "fog-inject", "main", &inst.inject_has_light_cookies);
        inst.integrate_pipeline =
            create_fog_compute_pipeline(state, prefix + "-integrate.comp", "fog-integrate", "main",
                                        &inst.integrate_has_light_cookies);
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
        if (fog.uses_selected_lights()) {
            const std::size_t light_slots =
                fog.selected_lights_enabled ? (std::max)(std::size_t{1}, fog.selected_lights.size())
                                            : std::size_t{1};
            const std::size_t sl_bytes = (4u + light_slots * 16u) * sizeof(float);
            if (!inst.selected_lights_buffer || inst.selected_lights_buffer_bytes < sl_bytes) {
                inst.selected_lights_buffer = DawnBuffer{create_buffer(
                    state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, sl_bytes)};
                inst.selected_lights_buffer_bytes = sl_bytes;
                inst.cpu.selected_lights_initialized = false;
            }
        }
        if (fog.clustered_lights_enabled && !inst.cluster_control_buffer) {
            inst.cluster_control_buffer = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, 20 * 4)};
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
        if (fog.environment_ambient_enabled && !inst.env_sh_buffer) {
            inst.env_sh_buffer = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, 36 * 4)};
        }
        if (fog.shadow_controls_enabled && !inst.shadow_controls_buffer) {
            inst.shadow_controls_buffer = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, 8 * 4)};
        }
        if (fog.self_shadow_enabled) {
            const std::uint32_t res = (std::max)(8u, fog.self_shadow_resolution);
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
        inst.cpu.temporal_reset = true;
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
    if (handle.value >= engine.volumetric_fogs.size())
        return;
    const VolumetricFogRecord& fog = engine.volumetric_fogs[handle.value];
    if (fog.disposed)
        return;
    DawnVolumetricFogInstance& inst = ensure_fog_instance(state, handle, fog, std::nullopt);
    if (fog.transparency_enabled) {
        if (!inst.integrated.texture) {
            const CameraRecord* cam = scene.camera.value < engine.cameras.size()
                                          ? &engine.cameras[scene.camera.value]
                                          : nullptr;
            if (cam && state.surface_width > 0 && state.surface_height > 0) {
                const VolumetricFogGrid grid =
                    make_volumetric_fog_grid(fog, *cam, state.surface_width, state.surface_height);
                inst.injected =
                    create_3d_rgba16f(state, grid.width, grid.height, grid.depth, "fog-injection");
                inst.integrated =
                    create_3d_rgba16f(state, grid.width, grid.height, grid.depth, "fog-integrated");
                if (fog.temporal_reprojection) {
                    inst.history_a = create_3d_rgba16f(state, grid.width, grid.height, grid.depth,
                                                       "fog-temporal-a");
                    inst.history_b = create_3d_rgba16f(state, grid.width, grid.height, grid.depth,
                                                       "fog-temporal-b");
                    inst.cpu.temporal.reset();
                }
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
    const float next_strength = fog_self_shadow_surface_strength(inst.cpu, fog, engine);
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

/** The shadow redraws and cookie versions this backend lights the fog of `scene` with. */
static VolumetricFogFrameInputs volumetric_fog_frame_inputs(DawnState& state, const Scene& scene) {
    VolumetricFogFrameInputs inputs{state.shadow_refresh.revisions};
#if BBLITE_LIGHT_COOKIES
    const LightCookieVersions cookies = light_cookie_versions(state, scene);
    inputs.cookie_data = cookies.data;
    inputs.cookie_structure = cookies.structure;
#else
    static_cast<void>(scene);
#endif
    return inputs;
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
    case FogResource::volumes:
        return block(inst.volumes_buffer);
    case FogResource::density_uniforms:
        return block(inst.density_uniforms_buffer);
    case FogResource::selected_lights:
        return block(inst.selected_lights_buffer);
    case FogResource::shadow_controls:
        return block(inst.shadow_controls_buffer);
    case FogResource::cluster_control:
        return block(inst.cluster_control_buffer);
    case FogResource::self_shadow_space:
        return block(inst.self_shadow_space_buffer);
    case FogResource::temporal_params:
        return block(inst.temporal_buffer);
    case FogResource::color_field:
        return block(inst.color_field_buffer);
    case FogResource::environment_sh:
        return block(inst.env_sh_buffer);
    case FogResource::emission_field:
        return block(inst.emission_field_buffer);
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
    const VolumetricFogGrid grid = make_volumetric_fog_grid(fog, camera, width, height);
    size_fog_volumes(inst, fog, grid, [&](const char* label) {
        return create_3d_rgba16f(state, grid.width, grid.height, grid.depth, label);
    });
    const VolumetricFogFramePrep prep = prepare_volumetric_fog_frame(
        inst.cpu, fog, engine, scene, camera, grid, volumetric_fog_frame_inputs(state, scene),
        [&](std::size_t idx, const PixelsTexture& tex) {
            inst.volume_masks[idx] = create_3d_r8unorm(state, tex, "fog-volume-mask");
        });
    if (!prep.composites)
        return;

    const auto sync_dynamic_buffer = [&](DawnBuffer& buffer, std::size_t& capacity,
                                         const std::vector<float>& data, bool changed) {
        const std::size_t bytes = data.size() * sizeof(float);
        const bool grown = !buffer || capacity < bytes;
        if (grown) {
            buffer = DawnBuffer{create_buffer(
                state, WGPUBufferUsage_Uniform | WGPUBufferUsage_CopyDst, nullptr, bytes)};
            capacity = bytes;
        }
        if (grown || changed) {
            DawnGpuDevice{state.queue}.write_buffer(buffer, 0, data.data(), bytes);
        }
    };
    if (prep.injects() && fog.uses_selected_lights()) {
        sync_dynamic_buffer(inst.selected_lights_buffer, inst.selected_lights_buffer_bytes,
                            inst.cpu.selected_lights_data, prep.lights_upload);
    }
    if (fog.clustered_lights_enabled && prep.clustered_changed) {
        DawnGpuDevice{state.queue}.write_buffer(inst.cluster_control_buffer, 0,
                                                inst.cpu.cluster_control_data.data(),
                                                sizeof(inst.cpu.cluster_control_data));
    }
    if (!fog.volumes_enabled && fog.density_uniform_float_count > 0) {
        sync_dynamic_buffer(inst.density_uniforms_buffer, inst.density_uniforms_buffer_bytes,
                            inst.cpu.density_uniforms_data, prep.density_uniforms_changed);
    }
    if (fog.environment_ambient_enabled && prep.env_sh_changed) {
        DawnGpuDevice{state.queue}.write_buffer(inst.env_sh_buffer, 0, inst.cpu.env_sh_data.data(),
                                                sizeof(inst.cpu.env_sh_data));
    }
    if (fog.shadow_controls_enabled && prep.shadow_controls_changed) {
        DawnGpuDevice{state.queue}.write_buffer(inst.shadow_controls_buffer, 0,
                                                inst.cpu.shadow_controls_data.data(),
                                                sizeof(inst.cpu.shadow_controls_data));
    }
    if (fog.color_field_enabled && fog.color_field_uniform_float_count > 0) {
        sync_dynamic_buffer(inst.color_field_buffer, inst.color_field_buffer_bytes,
                            inst.cpu.color_field_data, prep.color_field_changed);
    }
    if (fog.emission_field_enabled && fog.emission_field_uniform_float_count > 0) {
        sync_dynamic_buffer(inst.emission_field_buffer, inst.emission_field_buffer_bytes,
                            inst.cpu.emission_field_data, prep.emission_field_changed);
    }
    if (prep.injects() && fog.volumes_enabled) {
        sync_dynamic_buffer(inst.volumes_buffer, inst.volumes_buffer_bytes, inst.cpu.volumes_data,
                            prep.volumes_changed);
    }

    if (prep.run_volume) {
        FogPassResources resources{.self_shadow_resolution = inst.self_shadow_res};
#if BBLITE_HAS_CLUSTERED_LIGHTS
        resources.clustered = state.clustered.created;
#endif
#if BBLITE_LIGHT_COOKIES
        resources.inject_cookies = inst.inject_has_light_cookies;
        resources.integrate_cookies = inst.integrate_has_light_cookies;
#endif
        const FogPassPlan plan =
            plan_volumetric_fog_passes(inst.cpu, fog, engine, camera, grid, prep, resources);
        const auto upload = [&](WGPUBuffer buffer, FogResource resource) {
            const std::span<const float> block = fog_block(inst.cpu, fog, resource);
            DawnGpuDevice{state.queue}.write_buffer(buffer, 0, block.data(), block.size_bytes());
        };
        upload(inst.params_buffer, FogResource::params);
        if (prep.injects() && fog.temporal_reprojection)
            upload(inst.temporal_buffer, FogResource::temporal_params);
        if (plan.self_shadow_space_changed)
            upload(inst.self_shadow_space_buffer, FogResource::self_shadow_space);
        for (const FogPass& pass : plan.passes)
            encode_fog_pass(state, engine, scene, vfs, inst, fog, encoder, pass);
        if (plan.self_shadow_surface_changed) {
            wgpuCommandEncoderCopyBufferToBuffer(
                encoder, inst.self_shadow_space_buffer, 0, inst.self_shadow_surface_space_buffer, 0,
                publish_fog_self_shadow_surface(inst.cpu) * sizeof(float));
        }
    } else if (const auto begin = fog_kept_volume_upload(inst.cpu, fog, prep)) {
        const auto changed = std::span{inst.cpu.params_data}.subspan(*begin);
        DawnGpuDevice{state.queue}.write_buffer(inst.params_buffer, *begin * sizeof(float),
                                                changed.data(), changed.size_bytes());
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

void record_volumetric_fog_dust_task(DawnState& state, Engine& engine, const Scene& scene,
                                     TaskHandle task_handle, const CameraRecord& camera,
                                     WGPUBuffer scene_ubo, double delta_ms,
                                     WGPUCommandEncoder encoder, WGPUTextureView color_view,
                                     WGPUTextureView depth_view, WGPUTextureFormat depth_format,
                                     std::uint32_t width, std::uint32_t height,
                                     std::uint32_t sample_count) {
    static_cast<void>(scene);
    static_cast<void>(camera);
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
    if (!prep.active)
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
