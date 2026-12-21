// SDL_GPU volumetric fog passes: self-shadow march, froxel injection, temporal
// reprojection, optical integration, and HDR scene-color composite.
// Dawn's twin is pal_dawn_scene_volumetric_fog.cpp; backend-neutral math and
// uniform packing live in pal_gpu_volumetric_fog.hpp.
#include <bblite/features/has_clustered_lights.hpp>
#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/light_cookies.hpp>
#include <bblite/features/renderer_volumetric_fog.hpp>

#if BBLITE_HAS_PBR_RENDERER && BBLITE_RENDERER_VOLUMETRIC_FOG

#include "pal_gpu_volumetric_fog.hpp"
#include "pal_sdl_gpu_compute_pipeline.hpp"
#include "pal_sdl_gpu_pinned_program.hpp"
#include "pal_sdl_gpu_scene.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {
inline namespace sdl_scene {

namespace {

struct SdlFogVolume3D {
    OwnedSdlTexture texture{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t depth = 0;
};

struct SdlFogCompositeProgram {
    PinnedStageSlots fragment_slots{};
    OwnedSdlPipeline pipeline{};
};

SdlFogVolume3D create_sdl_3d_rgba16f(SDL_GPUDevice* device, std::uint32_t width,
                                     std::uint32_t height, std::uint32_t depth, const char* label) {
    SdlFogVolume3D vol{};
    vol.width = (std::max)(1u, width);
    vol.height = (std::max)(1u, height);
    vol.depth = (std::max)(1u, depth);
    SDL_GPUTextureCreateInfo info{};
    info.type = SDL_GPU_TEXTURETYPE_3D;
    info.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER | SDL_GPU_TEXTUREUSAGE_COMPUTE_STORAGE_WRITE;
    info.width = vol.width;
    info.height = vol.height;
    info.layer_count_or_depth = vol.depth;
    info.num_levels = 1;
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    vol.texture = OwnedSdlTexture{SDL_CreateGPUTexture(device, &info), {device}};
    if (!vol.texture) {
        gpu_error(label);
    }
    return vol;
}

OwnedSdlBuffer create_sdl_storage_buffer(SDL_GPUDevice* device, Uint32 size,
                                         SDL_GPUBufferUsageFlags usage, const char* label) {
    SDL_GPUBufferCreateInfo info{};
    info.usage = usage;
    info.size = size;
    OwnedSdlBuffer buf{SDL_CreateGPUBuffer(device, &info), {device}};
    if (!buf) {
        gpu_error(label);
    }
    return buf;
}

std::shared_ptr<SdlComputePipeline> load_sdl_fog_compute(SDL_GPUDevice* device,
                                                         const std::string& stem) {
    return std::static_pointer_cast<SdlComputePipeline>(
        load_sdl_gpu_compute_pipeline(device, stem, "main"));
}

SdlFogCompositeProgram build_sdl_fog_composite(SDL_GPUDevice* device, const std::string& prefix,
                                               SDL_GPUSampleCount sample_count) {
    const ScopedSdlLazyPsoBuild lazy_pso_track;
    SdlFogCompositeProgram prog{};
    const std::string vstem = prefix + "-composite.vert";
    const std::string fstem = prefix + "-composite.frag";
    const PinnedStageSlots vertex_slots = read_pinned_stage_slots(vstem);
    prog.fragment_slots = read_pinned_stage_slots(fstem);
    auto vs = load_shader(device, vstem, SDL_GPU_SHADERSTAGE_VERTEX, vertex_slots);
    auto fs = load_shader(device, fstem, SDL_GPU_SHADERSTAGE_FRAGMENT, prog.fragment_slots);

    SDL_GPUColorTargetDescription target{};
    target.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    target.blend_state.enable_blend = true;
    target.blend_state.src_color_blendfactor = SDL_GPU_BLENDFACTOR_ONE;
    target.blend_state.dst_color_blendfactor = SDL_GPU_BLENDFACTOR_SRC_ALPHA;
    target.blend_state.color_blend_op = SDL_GPU_BLENDOP_ADD;
    target.blend_state.src_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ZERO;
    target.blend_state.dst_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ONE;
    target.blend_state.alpha_blend_op = SDL_GPU_BLENDOP_ADD;
    target.blend_state.color_write_mask = SDL_GPU_COLORCOMPONENT_R | SDL_GPU_COLORCOMPONENT_G |
                                          SDL_GPU_COLORCOMPONENT_B | SDL_GPU_COLORCOMPONENT_A;

    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vs.get();
    info.fragment_shader = fs.get();
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLELIST;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.multisample_state.sample_count = sample_count;
    info.target_info.color_target_descriptions = &target;
    info.target_info.num_color_targets = 1;
    prog.pipeline = OwnedSdlPipeline{SDL_CreateGPUGraphicsPipeline(device, &info), {device}};
    if (!prog.pipeline) {
        gpu_error("SDL_CreateGPUGraphicsPipeline volumetric-fog-composite");
    }
    return prog;
}

struct SdlFogComputeBindings {
    struct BytesRef {
        const void* data = nullptr;
        Uint32 size = 0;
        SDL_GPUBuffer* storage_buffer = nullptr;
    };
    std::vector<std::pair<std::uint64_t, BytesRef>> uniforms{};
    std::vector<std::pair<std::uint64_t, SDL_GPUTexture*>> textures{};
    std::vector<std::pair<std::uint64_t, SDL_GPUSampler*>> samplers{};
    std::vector<std::pair<std::uint64_t, SDL_GPUTexture*>> rw_textures{};
    std::vector<std::pair<std::uint64_t, SDL_GPUBuffer*>> rw_buffers{};

    static std::uint64_t key(std::uint32_t group, std::uint32_t binding) noexcept {
        return (static_cast<std::uint64_t>(group) << 32u) | binding;
    }

    void clear() noexcept {
        uniforms.clear();
        textures.clear();
        samplers.clear();
        rw_textures.clear();
        rw_buffers.clear();
    }

    template <class T>
    static void set_entry(std::vector<std::pair<std::uint64_t, T>>& entries, std::uint64_t k,
                          T value) {
        for (auto& [ek, ev] : entries) {
            if (ek == k) {
                ev = value;
                return;
            }
        }
        entries.emplace_back(k, value);
    }

    template <class T>
    static const T& find_at(const std::vector<std::pair<std::uint64_t, T>>& entries,
                            std::uint64_t k) {
        for (const auto& [ek, ev] : entries) {
            if (ek == k)
                return ev;
        }
        throw std::out_of_range("Missing volumetric fog compute binding");
    }

    void add_uniform(std::uint32_t g, std::uint32_t b, const void* data, Uint32 size,
                     SDL_GPUBuffer* storage = nullptr) {
        set_entry(uniforms, key(g, b), BytesRef{data, size, storage});
    }
    void add_texture(std::uint32_t g, std::uint32_t b, SDL_GPUTexture* tex) {
        set_entry(textures, key(g, b), tex);
    }
    void add_sampler(std::uint32_t g, std::uint32_t b, SDL_GPUSampler* samp) {
        set_entry(samplers, key(g, b), samp);
    }
    void add_rw_texture(std::uint32_t g, std::uint32_t b, SDL_GPUTexture* tex) {
        set_entry(rw_textures, key(g, b), tex);
    }
    void add_rw_buffer(std::uint32_t g, std::uint32_t b, SDL_GPUBuffer* buf) {
        set_entry(rw_buffers, key(g, b), buf);
    }

    const BytesRef& uniform_at(std::uint64_t k) const { return find_at(uniforms, k); }
    SDL_GPUTexture* texture_at(std::uint64_t k) const { return find_at(textures, k); }
    SDL_GPUTexture* rw_texture_at(std::uint64_t k) const { return find_at(rw_textures, k); }
    SDL_GPUBuffer* rw_buffer_at(std::uint64_t k) const { return find_at(rw_buffers, k); }
    SDL_GPUSampler* find_sampler(std::uint64_t k) const noexcept {
        for (const auto& [ek, ev] : samplers) {
            if (ek == k)
                return ev;
        }
        return nullptr;
    }
};

struct SdlFogDemotedKey {
    const void* pipeline = nullptr;
    std::uint64_t binding = 0;
    bool operator==(const SdlFogDemotedKey&) const noexcept = default;
};

struct SdlFogDemotedKeyHash {
    std::size_t operator()(const SdlFogDemotedKey& key) const noexcept {
        const std::size_t h1 = std::hash<const void*>{}(key.pipeline);
        const std::size_t h2 = std::hash<std::uint64_t>{}(key.binding);
        return h1 ^
               (h2 + static_cast<std::size_t>(0x9e3779b97f4a7c15ULL) + (h1 << 6u) + (h1 >> 2u));
    }
};

struct SdlFogDemotedBuffer {
    OwnedSdlBuffer buffer{};
    Uint32 capacity = 0;
};

struct SdlVolumetricFogInstance {
    std::uint32_t program_id = invalid_handle;
    SDL_GPUSampleCount composite_samples = SDL_GPU_SAMPLECOUNT_1;
    std::shared_ptr<SdlComputePipeline> inject_pipeline{};
    std::shared_ptr<SdlComputePipeline> temporal_pipeline{};
    std::shared_ptr<SdlComputePipeline> integrate_pipeline{};
    std::shared_ptr<SdlComputePipeline> self_shadow_pipeline{};
    std::optional<SdlFogCompositeProgram> composite_program{};

    SdlFogVolume3D injected{};
    SdlFogVolume3D integrated{};
    SdlFogVolume3D history_a{};
    SdlFogVolume3D history_b{};
    SdlFogVolume3D self_shadow_volume{};
    std::uint32_t self_shadow_res = 0;

    std::array<float, 16> self_shadow_surface_space_data{};
    OwnedSdlBuffer self_shadow_surface_space_buffer{};
    bool self_shadow_surface_space_dirty = true;
    OwnedSdlBuffer params_storage_buffer{};
    bool uploaded_params_storage = false;
    std::array<float, 4> transfer_control_data{};
    OwnedSdlBuffer transfer_control_buffer{};
    bool uploaded_transfer_enabled = false;
    std::vector<SdlFogVolume3D> volume_masks{};

    VolumetricFogCpuState cpu{};
};

struct SdlFogDustInstance {
    std::uint32_t program_id = invalid_handle;
    SDL_GPUSampleCount sample_count = SDL_GPU_SAMPLECOUNT_1;
    SDL_GPUTextureFormat depth_format = SDL_GPU_TEXTUREFORMAT_INVALID;
    std::shared_ptr<SdlComputePipeline> cull_pipeline{};
    std::shared_ptr<SdlComputePipeline> clamp_pipeline{};
    PinnedStageSlots draw_vertex_slots{};
    OwnedSdlPipeline draw_pipeline{};
    OwnedSdlBuffer draw_args{};
    OwnedSdlBuffer visible{};
    std::uint32_t capacity = 0;
    VolumetricFogDustCpuState cpu{};
};

SdlFogVolume3D create_sdl_3d_r8unorm(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command,
                                     const PixelsTexture& tex, const char* label) {
    SdlFogVolume3D vol{};
    vol.width = (std::max)(1u, tex.width);
    vol.height = (std::max)(1u, tex.height);
    vol.depth = (std::max)(1u, tex.depth.value_or(1u));
    SDL_GPUTextureCreateInfo info{};
    info.type = SDL_GPU_TEXTURETYPE_3D;
    info.format = SDL_GPU_TEXTUREFORMAT_R8_UNORM;
    info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    info.width = vol.width;
    info.height = vol.height;
    info.layer_count_or_depth = vol.depth;
    info.num_levels = 1;
    info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    vol.texture = OwnedSdlTexture{SDL_CreateGPUTexture(device, &info), {device}};
    if (!vol.texture)
        gpu_error(label);

    const auto bytes = tex.rgba.bytes();
    const Uint32 byte_size = static_cast<Uint32>(bytes.size());
    SDL_GPUTransferBufferCreateInfo tb_info{};
    tb_info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
    tb_info.size = byte_size;
    OwnedSdlTransfer tb{SDL_CreateGPUTransferBuffer(device, &tb_info), {device}};
    if (!tb)
        gpu_error("SDL_CreateGPUTransferBuffer fog-volume-mask");
    void* mapped = SDL_MapGPUTransferBuffer(device, tb.get(), false);
    if (!mapped)
        gpu_error("SDL_MapGPUTransferBuffer fog-volume-mask");
    std::memcpy(mapped, bytes.data(), byte_size);
    SDL_UnmapGPUTransferBuffer(device, tb.get());
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    if (!copy)
        gpu_error("SDL_BeginGPUCopyPass fog-volume-mask");
    SDL_GPUTextureTransferInfo src{};
    src.transfer_buffer = tb.get();
    src.offset = 0;
    src.pixels_per_row = vol.width;
    src.rows_per_layer = vol.height;
    SDL_GPUTextureRegion dst{};
    dst.texture = vol.texture.get();
    dst.w = vol.width;
    dst.h = vol.height;
    dst.d = vol.depth;
    SDL_UploadToGPUTexture(copy, &src, &dst, false);
    copy.end();
    return vol;
}

} // namespace

struct GpuVolumetricFogState {
    SDL_GPUDevice* device = nullptr;
    GpuBufferUploadBatch uploads;
    OwnedSdlSampler linear_sampler{};
    OwnedSdlSampler volume_mask_sampler{};
    SdlFogVolume3D fallback_volume{};
    std::array<float, 16> fallback_space_data{};
    OwnedSdlBuffer fallback_space_buffer{};
    std::array<float, 68> fallback_params_data{};
    OwnedSdlBuffer fallback_params_buffer{};
    std::array<float, 4> fallback_control_data{};
    OwnedSdlBuffer fallback_control_buffer{};
    SDL_GPUTexture* active_self_shadow_texture = nullptr;
    SDL_GPUBuffer* active_self_shadow_space_buffer = nullptr;
    const std::array<float, 16>* active_self_shadow_space_data = nullptr;
    SDL_GPUTexture* active_integrated_texture = nullptr;
    SDL_GPUBuffer* active_params_buffer = nullptr;
    const std::array<float, 68>* active_params_data = nullptr;
    SDL_GPUBuffer* active_transfer_control_buffer = nullptr;
    const std::array<float, 4>* active_transfer_control_data = nullptr;
    std::vector<SdlVolumetricFogInstance> instances{};
    std::unordered_map<std::uint32_t, SdlFogDustInstance> dust_instances{};
    std::unordered_map<SdlFogDemotedKey, SdlFogDemotedBuffer, SdlFogDemotedKeyHash>
        demoted_uniform_buffers{};
    SdlComputeBindingScratch dispatch_scratch{};
    std::array<SdlFogComputeBindings, 4> pass_bindings{};

    explicit GpuVolumetricFogState(SDL_GPUDevice* dev) : device(dev), uploads(dev) {}
};

void release_sdl_volumetric_fog_state(GpuVolumetricFogState* ptr) noexcept { delete ptr; }

namespace {

void stage_sdl_fog_demoted_uniforms(GpuVolumetricFogState& vfs, const SdlComputePipeline& pipeline,
                                    const SdlFogComputeBindings& bindings) {
    for (const auto& slot : pipeline.slots) {
        if (slot.kind != 'r')
            continue;
        const std::uint64_t k = SdlFogComputeBindings::key(slot.group, slot.binding);
        const auto& u = bindings.uniform_at(k);
        if (u.storage_buffer)
            continue;
        SdlFogDemotedBuffer& cached = vfs.demoted_uniform_buffers[{&pipeline, k}];
        if (!cached.buffer || cached.capacity < u.size) {
            cached.buffer = create_sdl_storage_buffer(
                vfs.device, u.size, SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ,
                "SDL_CreateGPUBuffer fog demoted uniform");
            cached.capacity = u.size;
        }
        vfs.uploads.update(cached.buffer.get(), u.data, u.size);
    }
}

void dispatch_sdl_fog_compute(GpuVolumetricFogState& vfs, SDL_GPUCommandBuffer* command,
                              const SdlComputePipeline& pipeline,
                              const SdlFogComputeBindings& bindings, std::uint32_t wx,
                              std::uint32_t wy, std::uint32_t wz) {
    auto& [sampled, ro_textures, ro_buffers, rw_textures, rw_buffers] = vfs.dispatch_scratch;
    sampled.assign(pipeline.counts[0], {nullptr, pipeline.fallback_sampler});
    ro_textures.assign(pipeline.counts[1], nullptr);
    ro_buffers.assign(pipeline.counts[2], nullptr);
    rw_textures.assign(pipeline.counts[3], {});
    rw_buffers.assign(pipeline.counts[4], {});

    for (const auto& slot : pipeline.slots) {
        const std::uint64_t k = SdlFogComputeBindings::key(slot.group, slot.binding);
        if (slot.kind == 'b') {
            const auto& u = bindings.uniform_at(k);
            SDL_PushGPUComputeUniformData(command, slot.index, u.data, u.size);
        } else if (slot.kind == 'r') {
            const auto& u = bindings.uniform_at(k);
            if (u.storage_buffer) {
                ro_buffers.at(slot.index) = u.storage_buffer;
            } else {
                ro_buffers.at(slot.index) =
                    vfs.demoted_uniform_buffers.at({&pipeline, k}).buffer.get();
            }
        } else if (slot.kind == 't') {
            auto& pair = sampled.at(slot.index);
            pair.texture = bindings.texture_at(k);
            if (slot.sampler_group >= 0) {
                const std::uint64_t sk =
                    SdlFogComputeBindings::key(static_cast<std::uint32_t>(slot.sampler_group),
                                               static_cast<std::uint32_t>(slot.sampler_binding));
                if (SDL_GPUSampler* samp = bindings.find_sampler(sk)) {
                    pair.sampler = samp;
                }
            }
        } else if (slot.kind == 'i') {
            ro_textures.at(slot.index) = bindings.texture_at(k);
        } else if (slot.kind == 'j') {
            rw_textures.at(slot.index) = {bindings.rw_texture_at(k), 0, 0, true, 0, 0, 0};
        } else if (slot.kind == 'w') {
            rw_buffers.at(slot.index) = {bindings.rw_buffer_at(k), false, 0, 0, 0};
        }
    }

    SdlComputePass pass{SDL_BeginGPUComputePass(
        command, rw_textures.empty() ? nullptr : rw_textures.data(),
        static_cast<Uint32>(rw_textures.size()), rw_buffers.empty() ? nullptr : rw_buffers.data(),
        static_cast<Uint32>(rw_buffers.size()))};
    if (!pass)
        gpu_error("SDL_BeginGPUComputePass volumetric-fog");
    SDL_BindGPUComputePipeline(pass, pipeline.handle);
    if (!sampled.empty()) {
        SDL_BindGPUComputeSamplers(pass, 0, sampled.data(), static_cast<Uint32>(sampled.size()));
    }
    if (!ro_textures.empty()) {
        SDL_BindGPUComputeStorageTextures(pass, 0, ro_textures.data(),
                                          static_cast<Uint32>(ro_textures.size()));
    }
    if (!ro_buffers.empty()) {
        SDL_BindGPUComputeStorageBuffers(pass, 0, ro_buffers.data(),
                                         static_cast<Uint32>(ro_buffers.size()));
    }
    SDL_DispatchGPUCompute(pass, wx, wy, wz);
    pass.end();
}

GpuVolumetricFogState& ensure_volumetric_fog_state(GpuState& state) {
    if (!state.volumetric_fog) {
        auto owned = std::unique_ptr<GpuVolumetricFogState, void (*)(GpuVolumetricFogState*)>(
            new GpuVolumetricFogState(state.device), &release_sdl_volumetric_fog_state);
        SDL_GPUSamplerCreateInfo sinfo{};
        sinfo.min_filter = SDL_GPU_FILTER_LINEAR;
        sinfo.mag_filter = SDL_GPU_FILTER_LINEAR;
        sinfo.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_NEAREST;
        sinfo.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        sinfo.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        sinfo.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        owned->linear_sampler =
            OwnedSdlSampler{SDL_CreateGPUSampler(state.device, &sinfo), {state.device}};
        if (!owned->linear_sampler)
            gpu_error("SDL_CreateGPUSampler volumetric-fog");
        SDL_GPUSamplerCreateInfo minfo{};
        minfo.min_filter = SDL_GPU_FILTER_LINEAR;
        minfo.mag_filter = SDL_GPU_FILTER_LINEAR;
        minfo.mipmap_mode = SDL_GPU_SAMPLERMIPMAPMODE_LINEAR;
        minfo.address_mode_u = SDL_GPU_SAMPLERADDRESSMODE_REPEAT;
        minfo.address_mode_v = SDL_GPU_SAMPLERADDRESSMODE_REPEAT;
        minfo.address_mode_w = SDL_GPU_SAMPLERADDRESSMODE_REPEAT;
        owned->volume_mask_sampler =
            OwnedSdlSampler{SDL_CreateGPUSampler(state.device, &minfo), {state.device}};
        if (!owned->volume_mask_sampler)
            gpu_error("SDL_CreateGPUSampler fog-volume-mask");
        owned->fallback_volume =
            create_sdl_3d_rgba16f(state.device, 1, 1, 1, "SDL_CreateGPUTexture fog fallback");
        owned->fallback_space_buffer =
            create_sdl_storage_buffer(state.device, 64, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                                      "SDL_CreateGPUBuffer fog fallback space");
        owned->fallback_params_buffer =
            create_sdl_storage_buffer(state.device, 272, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                                      "SDL_CreateGPUBuffer fog fallback params");
        owned->fallback_control_buffer =
            create_sdl_storage_buffer(state.device, 16, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                                      "SDL_CreateGPUBuffer fog fallback control");
        owned->uploads.update(owned->fallback_space_buffer.get(),
                              owned->fallback_space_data.data(), 64);
        owned->uploads.update(owned->fallback_params_buffer.get(),
                              owned->fallback_params_data.data(), 272);
        owned->uploads.update(owned->fallback_control_buffer.get(),
                              owned->fallback_control_data.data(), 16);
        owned->uploads.submit();
        state.volumetric_fog = std::move(owned);
    }
    return *state.volumetric_fog;
}

SdlVolumetricFogInstance& ensure_fog_instance(GpuState& state, VolumetricFogHandle handle,
                                              const VolumetricFogRecord& fog,
                                              std::optional<SDL_GPUSampleCount> sample_count) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    if (vfs.instances.size() <= handle.value) {
        vfs.instances.resize(handle.value + 1u);
    }
    SdlVolumetricFogInstance& inst = vfs.instances[handle.value];
    if (inst.program_id != fog.program_id) {
        const std::string prefix = "volumetric-fog-" + std::to_string(fog.program_id);
        inst.inject_pipeline = load_sdl_fog_compute(state.device, prefix + "-inject.comp");
        inst.integrate_pipeline = load_sdl_fog_compute(state.device, prefix + "-integrate.comp");
        inst.composite_program.reset();
        if (fog.temporal_reprojection) {
            inst.temporal_pipeline = load_sdl_fog_compute(state.device, prefix + "-temporal.comp");
        } else {
            inst.temporal_pipeline.reset();
        }
        if (fog.self_shadow_enabled) {
            inst.self_shadow_pipeline =
                load_sdl_fog_compute(state.device, prefix + "-self-shadow.comp");
        } else {
            inst.self_shadow_pipeline.reset();
        }
        inst.program_id = fog.program_id;
        inst.cpu.temporal_reset = true;
    }
    if (fog.self_shadow_enabled) {
        const std::uint32_t res = (std::max)(8u, fog.self_shadow_resolution);
        if (!inst.self_shadow_volume.texture || inst.self_shadow_res != res) {
            inst.self_shadow_volume = create_sdl_3d_rgba16f(
                state.device, res, res, res, "SDL_CreateGPUTexture fog-self-shadow");
            inst.self_shadow_res = res;
        }
        if (fog.self_shadow_surfaces && !inst.self_shadow_surface_space_buffer) {
            inst.self_shadow_surface_space_buffer = create_sdl_storage_buffer(
                state.device, 64, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                "SDL_CreateGPUBuffer fog-self-shadow-surface");
            inst.self_shadow_surface_space_dirty = true;
        }
    }
    if (fog.transparency_enabled) {
        if (!inst.params_storage_buffer) {
            inst.params_storage_buffer = create_sdl_storage_buffer(
                state.device, 272, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                "SDL_CreateGPUBuffer fog-params-surface");
        }
        if (!inst.transfer_control_buffer) {
            inst.transfer_control_buffer = create_sdl_storage_buffer(
                state.device, 16, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                "SDL_CreateGPUBuffer fog-control-surface");
        }
    }
    if (sample_count.has_value() &&
        (!inst.composite_program || inst.composite_samples != *sample_count)) {
        const std::string prefix = "volumetric-fog-" + std::to_string(fog.program_id);
        inst.composite_program = build_sdl_fog_composite(state.device, prefix, *sample_count);
        inst.composite_samples = *sample_count;
    }
    return inst;
}

std::pair<PinnedStageSlots, OwnedSdlPipeline>
build_sdl_fog_dust_draw(SDL_GPUDevice* device, const std::string& prefix,
                        SDL_GPUSampleCount sample_count, SDL_GPUTextureFormat depth_format) {
    const ScopedSdlLazyPsoBuild lazy_pso_track;
    const std::string vstem = prefix + "-dust-draw.vert";
    const std::string fstem = prefix + "-dust-draw.frag";
    PinnedStageSlots draw_vertex_slots = read_pinned_stage_slots(vstem);
    const PinnedStageSlots fslots = read_pinned_stage_slots(fstem);
    auto vs = load_shader(device, vstem, SDL_GPU_SHADERSTAGE_VERTEX, draw_vertex_slots);
    auto fs = load_shader(device, fstem, SDL_GPU_SHADERSTAGE_FRAGMENT, fslots);

    SDL_GPUColorTargetDescription target{};
    target.format = SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT;
    target.blend_state.enable_blend = true;
    target.blend_state.src_color_blendfactor = SDL_GPU_BLENDFACTOR_ONE;
    target.blend_state.dst_color_blendfactor = SDL_GPU_BLENDFACTOR_ONE;
    target.blend_state.color_blend_op = SDL_GPU_BLENDOP_ADD;
    target.blend_state.src_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ZERO;
    target.blend_state.dst_alpha_blendfactor = SDL_GPU_BLENDFACTOR_ONE;
    target.blend_state.alpha_blend_op = SDL_GPU_BLENDOP_ADD;
    target.blend_state.color_write_mask = SDL_GPU_COLORCOMPONENT_R | SDL_GPU_COLORCOMPONENT_G |
                                          SDL_GPU_COLORCOMPONENT_B | SDL_GPU_COLORCOMPONENT_A;

    SDL_GPUGraphicsPipelineCreateInfo info{};
    info.vertex_shader = vs.get();
    info.fragment_shader = fs.get();
    info.primitive_type = SDL_GPU_PRIMITIVETYPE_TRIANGLESTRIP;
    info.rasterizer_state.fill_mode = SDL_GPU_FILLMODE_FILL;
    info.rasterizer_state.cull_mode = SDL_GPU_CULLMODE_NONE;
    info.multisample_state.sample_count = sample_count;
    info.depth_stencil_state.enable_depth_test = true;
    info.depth_stencil_state.enable_depth_write = false;
    info.depth_stencil_state.compare_op = SDL_GPU_COMPAREOP_GREATER_OR_EQUAL;
    info.target_info.color_target_descriptions = &target;
    info.target_info.num_color_targets = 1;
    info.target_info.has_depth_stencil_target = true;
    info.target_info.depth_stencil_format = depth_format;
    OwnedSdlPipeline draw_pipeline{SDL_CreateGPUGraphicsPipeline(device, &info), {device}};
    if (!draw_pipeline)
        gpu_error("SDL_CreateGPUGraphicsPipeline volumetric-fog-dust");
    return {std::move(draw_vertex_slots), std::move(draw_pipeline)};
}

/** The dust instance's visible-mote buffer, sized for `count` motes in capacity steps. */
void ensure_sdl_fog_dust_visible(GpuState& state, SdlFogDustInstance& dinst, std::uint32_t count) {
    constexpr std::uint32_t kMaxSdlVisible = 4u * 1024u * 1024u;
    const std::uint32_t wanted =
        (std::min)(((count + kFogDustCapacityStep - 1u) / kFogDustCapacityStep) *
                       kFogDustCapacityStep,
                   kMaxSdlVisible);
    if (!dinst.visible || dinst.capacity != wanted) {
        dinst.visible = create_sdl_storage_buffer(state.device, static_cast<Uint32>(wanted * 16u),
                                                  SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ |
                                                      SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE,
                                                  "SDL_CreateGPUBuffer fog-dust-visible");
        dinst.capacity = wanted;
    }
}

} // namespace

void prepare_volumetric_fog_pipeline_jobs(GpuState& state, const Engine& engine,
                                          const std::vector<std::shared_ptr<Scene>>& scenes,
                                          std::vector<std::function<void()>>& jobs,
                                          bool include_disabled) {
    bool any = false;
    for (const std::shared_ptr<Scene>& scene : scenes) {
        if (!scene || !scene->volumetric_fog)
            continue;
        const VolumetricFogHandle handle = *scene->volumetric_fog;
        if (handle.value < engine.volumetric_fogs.size()) {
            const VolumetricFogRecord& fog = engine.volumetric_fogs[handle.value];
            if (!fog.disposed && (include_disabled || fog.enabled)) {
                any = true;
                break;
            }
        }
    }
    if (!any)
        return;

    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    if (vfs.instances.size() < engine.volumetric_fogs.size())
        vfs.instances.resize(engine.volumetric_fogs.size());
    std::vector<bool> queued_fogs(engine.volumetric_fogs.size(), false);
    std::vector<bool> queued_dust_tasks(engine.frame_tasks.size(), false);

    for (const std::shared_ptr<Scene>& scene : scenes) {
        if (!scene || !scene->state || !scene->volumetric_fog)
            continue;
        const VolumetricFogHandle handle = *scene->volumetric_fog;
        if (handle.value >= engine.volumetric_fogs.size() || queued_fogs[handle.value])
            continue;
        const VolumetricFogRecord& fog = engine.volumetric_fogs[handle.value];
        if (fog.disposed || (!include_disabled && !fog.enabled))
            continue;
        queued_fogs[handle.value] = true;

        SDL_GPUSampleCount composite_samples = state.sample_count;
        if (scene->state->linear_scene_tasks &&
            scene->state->linear_scene_tasks->scene_texture.value < engine.render_targets.size() &&
            !engine.render_targets[scene->state->linear_scene_tasks->scene_texture.value].retired) {
            const RenderTargetRecord& rt_rec = pal::resolve_render_target(
                engine, scene->state->linear_scene_tasks->scene_texture,
                pal::frame_pass_target_user);
            composite_samples = target_sample_count(state, rt_rec);
        } else {
            for (const TaskHandle pass_handle : scene->frame_passes()) {
                if (pass_handle.value >= engine.frame_tasks.size())
                    continue;
                const FrameTaskRecord& task = handle_at(engine.frame_tasks, pass_handle);
                if (task.kind == FrameTaskKind::render && task.render.volumetric_fog_after_opaque &&
                    task.render.target.value < engine.render_targets.size() &&
                    !engine.render_targets[task.render.target.value].retired) {
                    const RenderTargetRecord& rt_rec = pal::resolve_render_target(
                        engine, task.render.target, pal::task_target_user(task));
                    composite_samples = target_sample_count(state, rt_rec);
                    break;
                }
            }
        }

        SdlVolumetricFogInstance& inst = vfs.instances[handle.value];
        const std::string prefix = "volumetric-fog-" + std::to_string(fog.program_id);
        if (inst.program_id != fog.program_id) {
            inst.composite_program.reset();
            if (!fog.temporal_reprojection)
                inst.temporal_pipeline.reset();
            if (!fog.self_shadow_enabled)
                inst.self_shadow_pipeline.reset();
            if (fog.enabled) {
                if (fog.self_shadow_enabled) {
                    const std::uint32_t res = (std::max)(8u, fog.self_shadow_resolution);
                    if (!inst.self_shadow_volume.texture || inst.self_shadow_res != res) {
                        inst.self_shadow_volume = create_sdl_3d_rgba16f(
                            state.device, res, res, res, "SDL_CreateGPUTexture fog-self-shadow");
                        inst.self_shadow_res = res;
                    }
                    if (fog.self_shadow_surfaces && !inst.self_shadow_surface_space_buffer) {
                        inst.self_shadow_surface_space_buffer = create_sdl_storage_buffer(
                            state.device, 64, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                            "SDL_CreateGPUBuffer fog-self-shadow-surface");
                        inst.self_shadow_surface_space_dirty = true;
                    }
                }
                if (fog.transparency_enabled) {
                    if (!inst.params_storage_buffer) {
                        inst.params_storage_buffer = create_sdl_storage_buffer(
                            state.device, 272, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                            "SDL_CreateGPUBuffer fog-params-surface");
                    }
                    if (!inst.transfer_control_buffer) {
                        inst.transfer_control_buffer = create_sdl_storage_buffer(
                            state.device, 16, SDL_GPU_BUFFERUSAGE_GRAPHICS_STORAGE_READ,
                            "SDL_CreateGPUBuffer fog-control-surface");
                    }
                }
            }
            inst.program_id = fog.program_id;
            inst.cpu.temporal_reset = true;

            SDL_GPUDevice* device = state.device;
            SdlVolumetricFogInstance* inst_ptr = &inst;
            jobs.emplace_back([device, inst_ptr, prefix] {
                inst_ptr->inject_pipeline = load_sdl_fog_compute(device, prefix + "-inject.comp");
            });
            jobs.emplace_back([device, inst_ptr, prefix] {
                inst_ptr->integrate_pipeline =
                    load_sdl_fog_compute(device, prefix + "-integrate.comp");
            });
            if (fog.temporal_reprojection) {
                jobs.emplace_back([device, inst_ptr, prefix] {
                    inst_ptr->temporal_pipeline =
                        load_sdl_fog_compute(device, prefix + "-temporal.comp");
                });
            }
            if (fog.self_shadow_enabled) {
                jobs.emplace_back([device, inst_ptr, prefix] {
                    inst_ptr->self_shadow_pipeline =
                        load_sdl_fog_compute(device, prefix + "-self-shadow.comp");
                });
            }
        }
        if (!inst.composite_program || inst.composite_samples != composite_samples) {
            inst.composite_samples = composite_samples;
            SDL_GPUDevice* device = state.device;
            SdlVolumetricFogInstance* inst_ptr = &inst;
            jobs.emplace_back([device, inst_ptr, prefix, composite_samples] {
                inst_ptr->composite_program =
                    build_sdl_fog_composite(device, prefix, composite_samples);
            });
        }

        for (const TaskHandle task_handle : scene->frame_passes()) {
            if (task_handle.value >= engine.frame_tasks.size() ||
                queued_dust_tasks[task_handle.value])
                continue;
            const FrameTaskRecord& task = handle_at(engine.frame_tasks, task_handle);
            if (task.disposed || task.slot_retired ||
                task.kind != FrameTaskKind::volumetric_fog_dust ||
                (!include_disabled && !frame_task_executes(task)))
                continue;
            queued_dust_tasks[task_handle.value] = true;
            const auto& dust = task.volumetric_fog_dust;
            if (dust.fog.value >= engine.volumetric_fogs.size())
                continue;
            const VolumetricFogRecord& dust_fog = engine.volumetric_fogs[dust.fog.value];
            if (dust_fog.disposed || (!include_disabled && !dust_fog.enabled))
                continue;
            const TaskHandle owner_handle = scene->state->linear_scene_tasks
                                                ? scene->state->linear_scene_tasks->opaque_task
                                                : scene->state->default_render_task_handle;
            if (owner_handle.value >= engine.frame_tasks.size())
                continue;
            const FrameTaskRecord& owner_rec = handle_at(engine.frame_tasks, owner_handle);
            const RenderTargetHandle color_handle =
                scene->state->linear_scene_tasks ? scene->state->linear_scene_tasks->scene_texture
                                                 : owner_rec.render.target;
            const RenderTargetHandle depth_handle = render_task_depth_target(owner_rec.render);
            if (color_handle.value >= engine.render_targets.size() ||
                engine.render_targets[color_handle.value].retired ||
                depth_handle.value >= state.render_targets.size())
                continue;
            const RenderTargetRecord& rt_rec = pal::resolve_render_target(
                engine, color_handle, pal::frame_pass_target_user);
            const SDL_GPUSampleCount dust_samples = target_sample_count(state, rt_rec);
            const SDL_GPUTextureFormat dust_depth_format =
                handle_at(state.render_targets, depth_handle).depth_format;
            if (dust_depth_format == SDL_GPU_TEXTUREFORMAT_INVALID)
                continue;

            SdlFogDustInstance& dinst = vfs.dust_instances[task_handle.value];
            if (dinst.program_id == dust_fog.program_id && dinst.sample_count == dust_samples &&
                dinst.depth_format == dust_depth_format)
                continue;
            if (dust_fog.enabled && !dinst.draw_args) {
                dinst.draw_args = create_sdl_storage_buffer(
                    state.device, 16u,
                    SDL_GPU_BUFFERUSAGE_INDIRECT | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE |
                        SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ,
                    "SDL_CreateGPUBuffer fog-dust-draw");
            }
            dinst.program_id = dust_fog.program_id;
            dinst.sample_count = dust_samples;
            dinst.depth_format = dust_depth_format;

            SDL_GPUDevice* device = state.device;
            SdlFogDustInstance* dinst_ptr = &dinst;
            const std::string dust_prefix =
                "volumetric-fog-" + std::to_string(dust_fog.program_id);
            jobs.emplace_back([device, dinst_ptr, dust_prefix] {
                dinst_ptr->cull_pipeline = std::static_pointer_cast<SdlComputePipeline>(
                    load_sdl_gpu_compute_pipeline(device, dust_prefix + "-dust-cull.comp", "cull"));
            });
            jobs.emplace_back([device, dinst_ptr, dust_prefix] {
                dinst_ptr->clamp_pipeline = std::static_pointer_cast<SdlComputePipeline>(
                    load_sdl_gpu_compute_pipeline(device, dust_prefix + "-dust-clamp.comp",
                                                  "clampCount"));
            });
            jobs.emplace_back([device, dinst_ptr, dust_prefix, dust_samples, dust_depth_format] {
                auto [slots, pipe] =
                    build_sdl_fog_dust_draw(device, dust_prefix, dust_samples, dust_depth_format);
                dinst_ptr->draw_vertex_slots = std::move(slots);
                dinst_ptr->draw_pipeline = std::move(pipe);
            });
        }
    }
}

void prewarm_volumetric_fog_resources(GpuState& state, const Engine& engine,
                                      const std::vector<std::shared_ptr<Scene>>& scenes,
                                      std::uint32_t fg_width, std::uint32_t fg_height) {
    SdlGpuCommand command{nullptr};
    const auto ensure_command = [&]() -> SDL_GPUCommandBuffer* {
        if (!command) {
            command = SdlGpuCommand{SDL_AcquireGPUCommandBuffer(state.device)};
            if (!command)
                gpu_error("SDL_AcquireGPUCommandBuffer volumetric fog prewarm");
        }
        return command.get();
    };
    for (const std::shared_ptr<Scene>& scene : scenes) {
        if (!scene || !scene->state || !scene->volumetric_fog)
            continue;
        // The fallbacks every fog scene's surfaces bind, with their one upload submit.
        GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
        const VolumetricFogHandle handle = *scene->volumetric_fog;
        if (handle.value >= engine.volumetric_fogs.size())
            continue;
        const VolumetricFogRecord& fog = engine.volumetric_fogs[handle.value];
        if (!fog.enabled || fog.disposed)
            continue;

        std::uint32_t target_w = fg_width;
        std::uint32_t target_h = fg_height;
        if (scene->state->linear_scene_tasks &&
            scene->state->linear_scene_tasks->scene_texture.value < state.render_targets.size()) {
            const GpuRenderTarget& rt =
                handle_at(state.render_targets, scene->state->linear_scene_tasks->scene_texture);
            if (rt.width > 0u && rt.height > 0u) {
                target_w = rt.width;
                target_h = rt.height;
            }
        } else {
            for (const TaskHandle pass_handle : scene->frame_passes()) {
                if (pass_handle.value >= engine.frame_tasks.size())
                    continue;
                const FrameTaskRecord& task = handle_at(engine.frame_tasks, pass_handle);
                if (task.kind == FrameTaskKind::render && task.render.volumetric_fog_after_opaque &&
                    task.render.target.value < state.render_targets.size()) {
                    const GpuRenderTarget& rt =
                        handle_at(state.render_targets, task.render.target);
                    if (rt.width > 0u && rt.height > 0u) {
                        target_w = rt.width;
                        target_h = rt.height;
                        break;
                    }
                }
            }
        }
        if (target_w == 0u || target_h == 0u)
            continue;

        SdlVolumetricFogInstance& inst = ensure_fog_instance(state, handle, fog, std::nullopt);
        const std::uint32_t tile_size =
            (std::max)(1u, static_cast<std::uint32_t>(std::round(fog.tile_size)));
        const std::uint32_t grid_w = (target_w + tile_size - 1u) / tile_size;
        const std::uint32_t grid_h = (target_h + tile_size - 1u) / tile_size;
        const std::uint32_t grid_d =
            (std::max)(1u, static_cast<std::uint32_t>(std::round(fog.depth_slices)));

        if (inst.injected.width != grid_w || inst.injected.height != grid_h ||
            inst.injected.depth != grid_d) {
            inst.injected = create_sdl_3d_rgba16f(state.device, grid_w, grid_h, grid_d,
                                                  "SDL_CreateGPUTexture fog-injection");
            inst.integrated = create_sdl_3d_rgba16f(state.device, grid_w, grid_h, grid_d,
                                                    "SDL_CreateGPUTexture fog-integrated");
            if (fog.temporal_reprojection) {
                inst.history_a = create_sdl_3d_rgba16f(state.device, grid_w, grid_h, grid_d,
                                                       "SDL_CreateGPUTexture fog-tmp-a");
                inst.history_b = create_sdl_3d_rgba16f(state.device, grid_w, grid_h, grid_d,
                                                       "SDL_CreateGPUTexture fog-tmp-b");
                inst.cpu.temporal.reset();
            }
            inst.cpu.temporal_reset = true;
            inst.cpu.params_initialized = false;
        }

        // `prepare_volumetric_fog_frame`'s mask walk, ahead of the fog's first frame: that
        // frame commits its volumes block whether or not it uploads a mask.
        if (fog.volumes_enabled && fog.volume_mask_count > 0 && !inst.cpu.volumes_initialized) {
            if (inst.volume_masks.size() < fog.volume_mask_count)
                inst.volume_masks.resize(fog.volume_mask_count);
            std::vector<std::uint64_t>& uploaded = inst.cpu.uploaded_volume_mask_ids;
            if (uploaded.size() < fog.volume_mask_count)
                uploaded.resize(fog.volume_mask_count, 0);
            for (const FogVolumeHandle volume_handle : fog.volumes) {
                if (volume_handle.value >= engine.fog_volumes.size())
                    continue;
                const FogVolumeRecord& volume = engine.fog_volumes[volume_handle.value];
                if (volume.mask_slot == 0 || volume.mask_slot > fog.volume_mask_count ||
                    !volume.density_mask_texture)
                    continue;
                const std::size_t idx = volume.mask_slot - 1u;
                if (uploaded[idx] == volume.density_mask_texture->identity)
                    continue;
                inst.volume_masks[idx] = create_sdl_3d_r8unorm(
                    state.device, ensure_command(), *volume.density_mask_texture,
                    "SDL_CreateGPUTexture fog-volume-mask");
                uploaded[idx] = volume.density_mask_texture->identity;
            }
        }

        for (const TaskHandle task_handle : scene->frame_passes()) {
            if (task_handle.value >= engine.frame_tasks.size())
                continue;
            const FrameTaskRecord& task = handle_at(engine.frame_tasks, task_handle);
            if (task.disposed || task.slot_retired ||
                task.kind != FrameTaskKind::volumetric_fog_dust || !frame_task_executes(task) ||
                task.volumetric_fog_dust.fog != handle)
                continue;
            // The task's first-frame mote count, from copies its time and drift advance on.
            VolumetricFogDustCpuState probe_cpu{};
            auto probe = task.volumetric_fog_dust;
            const VolumetricFogDustPrep prep =
                prepare_volumetric_fog_dust(probe_cpu, probe, 0.0, target_w, target_h);
            if (prep.active)
                ensure_sdl_fog_dust_visible(state, vfs.dust_instances[task_handle.value],
                                            prep.count);
        }
    }
    if (command && !command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer volumetric fog prewarm");
}

void prepare_volumetric_fog_surfaces_before_opaque(GpuState& state, const Engine& engine,
                                                   const Scene& scene,
                                                   SDL_GPUCommandBuffer* command) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    vfs.active_self_shadow_texture = vfs.fallback_volume.texture.get();
    vfs.active_self_shadow_space_buffer = vfs.fallback_space_buffer.get();
    vfs.active_self_shadow_space_data = &vfs.fallback_space_data;
    vfs.active_integrated_texture = vfs.fallback_volume.texture.get();
    vfs.active_params_buffer = vfs.fallback_params_buffer.get();
    vfs.active_params_data = &vfs.fallback_params_data;
    vfs.active_transfer_control_buffer = vfs.fallback_control_buffer.get();
    vfs.active_transfer_control_data = &vfs.fallback_control_data;
    if (!scene.volumetric_fog)
        return;
    const VolumetricFogHandle handle = *scene.volumetric_fog;
    if (handle.value >= engine.volumetric_fogs.size())
        return;
    const VolumetricFogRecord& fog = engine.volumetric_fogs[handle.value];
    if (!fog.self_shadow_enabled || !fog.self_shadow_surfaces)
        return;
    SdlVolumetricFogInstance& inst = ensure_fog_instance(state, handle, fog, std::nullopt);
    if (!inst.self_shadow_surface_space_buffer)
        return;
    vfs.active_self_shadow_texture = inst.self_shadow_volume.texture.get();
    vfs.active_self_shadow_space_buffer = inst.self_shadow_surface_space_buffer.get();
    vfs.active_self_shadow_space_data = &inst.self_shadow_surface_space_data;
    const float next_strength = (inst.cpu.self_shadow_surface_ready && fog.enabled &&
                                 !fog.disposed && fog.self_shadow_strength > 0.0)
                                    ? static_cast<float>(fog.self_shadow_strength)
                                    : 0.0f;
    if (inst.cpu.self_shadow_surface_strength != next_strength) {
        inst.cpu.self_shadow_surface_strength = next_strength;
        inst.self_shadow_surface_space_data[15] = next_strength;
        inst.self_shadow_surface_space_dirty = true;
    }
    if (inst.self_shadow_surface_space_dirty) {
        vfs.uploads.update(inst.self_shadow_surface_space_buffer.get(),
                           inst.self_shadow_surface_space_data.data(), 64);
        vfs.uploads.record(command);
        inst.self_shadow_surface_space_dirty = false;
    }
}

std::pair<SDL_GPUTexture*, SDL_GPUSampler*>
volumetric_fog_active_self_shadow_texture(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return {vfs.active_self_shadow_texture ? vfs.active_self_shadow_texture
                                           : vfs.fallback_volume.texture.get(),
            vfs.linear_sampler.get()};
}

SDL_GPUBuffer* volumetric_fog_active_self_shadow_space_buffer(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return vfs.active_self_shadow_space_buffer ? vfs.active_self_shadow_space_buffer
                                               : vfs.fallback_space_buffer.get();
}

std::span<const std::byte> volumetric_fog_active_self_shadow_space_bytes(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    const auto& arr = vfs.active_self_shadow_space_data ? *vfs.active_self_shadow_space_data
                                                        : vfs.fallback_space_data;
    return std::as_bytes(std::span{arr});
}

std::pair<SDL_GPUTexture*, SDL_GPUSampler*>
volumetric_fog_active_integrated_texture(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return {vfs.active_integrated_texture ? vfs.active_integrated_texture
                                          : vfs.fallback_volume.texture.get(),
            vfs.linear_sampler.get()};
}

SDL_GPUBuffer* volumetric_fog_active_params_buffer(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return vfs.active_params_buffer ? vfs.active_params_buffer : vfs.fallback_params_buffer.get();
}

std::span<const std::byte> volumetric_fog_active_params_bytes(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    const auto& arr = vfs.active_params_data ? *vfs.active_params_data : vfs.fallback_params_data;
    return std::as_bytes(std::span{arr});
}

SDL_GPUBuffer* volumetric_fog_active_transfer_control_buffer(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    return vfs.active_transfer_control_buffer ? vfs.active_transfer_control_buffer
                                              : vfs.fallback_control_buffer.get();
}

std::span<const std::byte> volumetric_fog_active_transfer_control_bytes(GpuState& state) {
    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    const auto& arr = vfs.active_transfer_control_data ? *vfs.active_transfer_control_data
                                                       : vfs.fallback_control_data;
    return std::as_bytes(std::span{arr});
}

void record_volumetric_fog_phase(GpuState& state, const Engine& engine, const Scene& scene,
                                 const CameraRecord& camera, SDL_GPUCommandBuffer* command,
                                 SDL_GPUTexture* color_texture, SDL_GPUTexture* depth_texture,
                                 std::uint32_t width, std::uint32_t height,
                                 SDL_GPUSampleCount sample_count) {
    if (!scene.volumetric_fog)
        return;
    const VolumetricFogHandle handle = *scene.volumetric_fog;
    if (handle.value >= engine.volumetric_fogs.size())
        return;
    const VolumetricFogRecord& fog = engine.volumetric_fogs[handle.value];
    if (!fog.enabled || fog.disposed)
        return;

    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    SdlVolumetricFogInstance& inst = ensure_fog_instance(state, handle, fog, sample_count);
    const VolumetricFogGrid grid = make_volumetric_fog_grid(fog, camera, width, height);

    if (inst.injected.width != grid.width || inst.injected.height != grid.height ||
        inst.injected.depth != grid.depth) {
        inst.injected = create_sdl_3d_rgba16f(state.device, grid.width, grid.height, grid.depth,
                                              "SDL_CreateGPUTexture fog-injection");
        inst.integrated = create_sdl_3d_rgba16f(state.device, grid.width, grid.height, grid.depth,
                                                "SDL_CreateGPUTexture fog-integrated");
        if (fog.temporal_reprojection) {
            inst.history_a = create_sdl_3d_rgba16f(state.device, grid.width, grid.height,
                                                   grid.depth, "SDL_CreateGPUTexture fog-tmp-a");
            inst.history_b = create_sdl_3d_rgba16f(state.device, grid.width, grid.height,
                                                   grid.depth, "SDL_CreateGPUTexture fog-tmp-b");
            inst.cpu.temporal.reset();
        }
        inst.cpu.temporal_reset = true;
        inst.cpu.params_initialized = false;
    }

    if (fog.volumes_enabled && fog.volume_mask_count > 0 &&
        inst.volume_masks.size() < fog.volume_mask_count) {
        inst.volume_masks.resize(fog.volume_mask_count);
    }
    const VolumetricFogFramePrep prep = prepare_volumetric_fog_frame(
        inst.cpu, fog, engine, scene, camera, grid, [&](std::size_t idx, const PixelsTexture& tex) {
            inst.volume_masks[idx] = create_sdl_3d_r8unorm(state.device, command, tex,
                                                           "SDL_CreateGPUTexture fog-volume-mask");
        });
    const auto sun_shadow = prep.sun_shadow;
    const bool reset = prep.reset;

    const bool update_transparency_buffers = fog.transparency_enabled && inst.integrated.texture &&
                                             inst.params_storage_buffer &&
                                             inst.transfer_control_buffer;

    if (prep.run_volume) {
        std::array<float, 32> temporal_data{};
        if (fog.temporal_reprojection) {
            const std::uint32_t phase = pack_fog_temporal_params(temporal_data, inst.cpu.temporal,
                                                                 fog, camera, grid, reset);
            inst.cpu.params_data[35] = static_cast<float>(phase);
        }
        inst.cpu.uploaded_params = inst.cpu.params_data;
        inst.cpu.params_initialized = true;

        struct FogComputePass {
            const SdlComputePipeline* pipeline = nullptr;
            std::size_t binding_index = 0;
            std::uint32_t wx = 0;
            std::uint32_t wy = 0;
            std::uint32_t wz = 0;
        };
        std::array<FogComputePass, 4> passes{};
        std::size_t pass_count = 0;

        // 1. Self-shadow march
        bool update_self_shadow_surface = false;
        if (fog.self_shadow_enabled) {
            const VolumetricFogSelfShadowPrep ss_prep =
                prepare_volumetric_fog_self_shadow(inst.cpu, fog, engine, camera);
            if (ss_prep.active) {
                const std::size_t bidx = pass_count;
                SdlFogComputeBindings& b = vfs.pass_bindings[bidx];
                b.clear();
                b.add_uniform(0, 0, inst.cpu.params_data.data(), 68 * 4);
                if (fog.volumes_enabled && !inst.cpu.volumes_data.empty()) {
                    b.add_uniform(
                        0, 2, inst.cpu.volumes_data.data(),
                        static_cast<Uint32>(inst.cpu.volumes_data.size() * sizeof(float)));
                    if (fog.volume_mask_count > 0) {
                        b.add_sampler(0, 64, vfs.volume_mask_sampler.get());
                        for (std::uint32_t m = 0; m < fog.volume_mask_count; ++m) {
                            b.add_texture(0, 65u + m, inst.volume_masks[m].texture.get());
                        }
                    }
                } else if (!fog.volumes_enabled && !inst.cpu.density_uniforms_data.empty()) {
                    b.add_uniform(
                        0, 2, inst.cpu.density_uniforms_data.data(),
                        static_cast<Uint32>(inst.cpu.density_uniforms_data.size() * sizeof(float)));
                }
                b.add_rw_texture(0, 73, inst.self_shadow_volume.texture.get());
                b.add_uniform(0, 74, inst.cpu.self_shadow_space.data(), 16 * 4);
                const std::uint32_t wg = (inst.self_shadow_res + 7u) / 8u;
                passes[pass_count++] = {inst.self_shadow_pipeline.get(), bidx, wg, wg, 1u};
                stage_sdl_fog_demoted_uniforms(vfs, *inst.self_shadow_pipeline, b);
                update_self_shadow_surface = fog.self_shadow_surfaces && ss_prep.mapping_changed;
            }
        }

        // 2. Injection pass
        {
            const std::size_t bidx = pass_count;
            SdlFogComputeBindings& b = vfs.pass_bindings[bidx];
            b.clear();
            b.add_uniform(0, 0, inst.cpu.params_data.data(), 68 * 4);
            b.add_rw_texture(0, 1, inst.injected.texture.get());
            if (fog.volumes_enabled && !inst.cpu.volumes_data.empty()) {
                b.add_uniform(0, 2, inst.cpu.volumes_data.data(),
                              static_cast<Uint32>(inst.cpu.volumes_data.size() * sizeof(float)));
                if (fog.volume_mask_count > 0) {
                    b.add_sampler(0, 64, vfs.volume_mask_sampler.get());
                    for (std::uint32_t m = 0; m < fog.volume_mask_count; ++m) {
                        b.add_texture(0, 65u + m, inst.volume_masks[m].texture.get());
                    }
                }
            } else if (!fog.volumes_enabled && !inst.cpu.density_uniforms_data.empty()) {
                b.add_uniform(
                    0, 2, inst.cpu.density_uniforms_data.data(),
                    static_cast<Uint32>(inst.cpu.density_uniforms_data.size() * sizeof(float)));
            }
            if (fog.uses_selected_lights()) {
                b.add_uniform(
                    0, 3, inst.cpu.selected_lights_data.data(),
                    static_cast<Uint32>(inst.cpu.selected_lights_data.size() * sizeof(float)));
            }
            std::uint32_t next_binding = fog.uses_selected_lights() ? 4u : 3u;
            if (fog.shadow_controls_enabled) {
                b.add_uniform(0, 4, inst.cpu.shadow_controls_data.data(), 8 * 4);
                next_binding = 5u;
            }
#if BBLITE_SHADOW_RECEIVERS
            if (fog.selected_lights_enabled) {
                for (const auto& entry : fog.selected_lights) {
                    if (!entry.shadows || entry.light.value >= engine.lights.size())
                        continue;
                    const ShadowGeneratorHandle sg =
                        engine.lights[entry.light.value].shadow_generator;
                    if (sg.value == invalid_handle || sg.value >= engine.shadow_generators.size())
                        continue;
                    const auto& sg_rec = handle_at(engine.shadow_generators, sg);
                    const auto& sg_gpu = handle_at(state.shadow_generators, sg);
                    const bool is_esm = sg_rec.filter == ShadowFilter::esm_directional;
                    b.add_texture(0, next_binding, sg_gpu.map);
                    b.add_sampler(0, next_binding + 1u,
                                  is_esm ? state.shadow_filtering_sampler
                                         : state.shadow_comparison_sampler);
                    b.add_uniform(0, next_binding + 2u, sg_gpu.block.bytes.data(),
                                  static_cast<Uint32>(sg_gpu.block.size), sg_gpu.info);
                    next_binding += 3u;
                }
            } else if (sun_shadow) {
                const auto& sg_rec = handle_at(engine.shadow_generators, *sun_shadow);
                const auto& sg_gpu = handle_at(state.shadow_generators, *sun_shadow);
                const bool is_esm = sg_rec.filter == ShadowFilter::esm_directional;
                b.add_texture(0, next_binding, sg_gpu.map);
                b.add_sampler(0, next_binding + 1u,
                              is_esm ? state.shadow_filtering_sampler
                                     : state.shadow_comparison_sampler);
                b.add_uniform(0, next_binding + 2u, sg_gpu.block.bytes.data(),
                              static_cast<Uint32>(sg_gpu.block.size), sg_gpu.info);
                next_binding += 3u;
            }
#endif
#if BBLITE_HAS_CLUSTERED_LIGHTS
            if (fog.clustered_lights_enabled && state.clustered.created) {
                if (const ClusteredLightContainer* container =
                        upstream::clustered_container(engine, scene.clustered_lights)) {
                    b.add_uniform(
                        0, next_binding, container->params.data(),
                        static_cast<Uint32>(container->params.size() * sizeof(std::uint32_t)),
                        state.clustered.params);
                    b.add_texture(0, next_binding + 1u, state.clustered.lights);
                    b.add_texture(0, next_binding + 2u, state.clustered.cells);
                    b.add_texture(0, next_binding + 3u, state.clustered.indices);
                    b.add_uniform(0, next_binding + 4u, inst.cpu.cluster_control_data.data(),
                                  20 * 4);
                    next_binding += 5u;
                }
            }
#endif
            (void)next_binding;
            if (fog.self_shadow_enabled) {
                b.add_texture(0, 72, inst.self_shadow_volume.texture.get());
                b.add_sampler(0, 73, vfs.linear_sampler.get());
                b.add_uniform(0, 74, inst.cpu.self_shadow_space.data(), 16 * 4);
            }
#if BBLITE_LIGHT_COOKIES
            {
                const auto [cookie_tex, cookie_samp] = light_cookie_active_texture(state);
                const auto cookie_bytes = light_cookie_active_uniform_bytes(state);
                b.add_uniform(0, 80, cookie_bytes.data(), static_cast<Uint32>(cookie_bytes.size()),
                              light_cookie_active_uniform_buffer(state));
                b.add_texture(0, 81, cookie_tex);
                b.add_sampler(0, 82, cookie_samp);
            }
#endif
            passes[pass_count++] = {inst.inject_pipeline.get(), bidx, (grid.width + 7u) / 8u,
                                    (grid.height + 7u) / 8u, grid.depth};
            stage_sdl_fog_demoted_uniforms(vfs, *inst.inject_pipeline, b);
        }

        // 3. Temporal reprojection pass
        SDL_GPUTexture* integrate_input_tex = inst.injected.texture.get();
        if (fog.temporal_reprojection) {
            const std::uint32_t read_idx = inst.cpu.temporal.read_index;
            const std::uint32_t write_idx = 1u - read_idx;
            SDL_GPUTexture* read_tex =
                read_idx == 0 ? inst.history_a.texture.get() : inst.history_b.texture.get();
            SDL_GPUTexture* write_tex =
                write_idx == 0 ? inst.history_a.texture.get() : inst.history_b.texture.get();
            const Uint32 temporal_bytes = fog.ray_distance_sampling ? 32u * 4u : 28u * 4u;
            const std::size_t bidx = pass_count;
            SdlFogComputeBindings& b = vfs.pass_bindings[bidx];
            b.clear();
            b.add_uniform(0, 0, inst.cpu.params_data.data(), 68 * 4);
            b.add_texture(0, 1, inst.injected.texture.get());
            b.add_texture(0, 2, read_tex);
            b.add_rw_texture(0, 3, write_tex);
            b.add_sampler(0, 4, vfs.linear_sampler.get());
            b.add_uniform(0, 5, temporal_data.data(), temporal_bytes);
            passes[pass_count++] = {inst.temporal_pipeline.get(), bidx, (grid.width + 7u) / 8u,
                                    (grid.height + 7u) / 8u, grid.depth};
            stage_sdl_fog_demoted_uniforms(vfs, *inst.temporal_pipeline, b);
            advance_fog_temporal_state(inst.cpu.temporal);
            integrate_input_tex = write_tex;
        }

        // 4. Integration pass
        {
            const std::size_t bidx = pass_count;
            SdlFogComputeBindings& b = vfs.pass_bindings[bidx];
            b.clear();
            b.add_uniform(0, 0, inst.cpu.params_data.data(), 68 * 4);
            b.add_texture(0, 1, integrate_input_tex);
            b.add_rw_texture(0, 2, inst.integrated.texture.get());
            if (fog.shadow_controls_enabled) {
                b.add_uniform(1, 0, inst.cpu.shadow_controls_data.data(), 8 * 4);
#if BBLITE_SHADOW_RECEIVERS
                if (!fog.phase_free() && sun_shadow) {
                    const auto& sg_rec = handle_at(engine.shadow_generators, *sun_shadow);
                    const auto& sg_gpu = handle_at(state.shadow_generators, *sun_shadow);
                    const bool is_esm = sg_rec.filter == ShadowFilter::esm_directional;
                    b.add_texture(1, 1, sg_gpu.map);
                    b.add_sampler(1, 2,
                                  is_esm ? state.shadow_filtering_sampler
                                         : state.shadow_comparison_sampler);
                    b.add_uniform(1, 3, sg_gpu.block.bytes.data(),
                                  static_cast<Uint32>(sg_gpu.block.size), sg_gpu.info);
                }
#endif
                if (fog.phase_free() && fog.self_shadow_enabled) {
                    b.add_texture(1, 72, inst.self_shadow_volume.texture.get());
                    b.add_sampler(1, 73, vfs.linear_sampler.get());
                    b.add_uniform(1, 74, inst.cpu.self_shadow_space.data(), 16 * 4);
                }
#if BBLITE_LIGHT_COOKIES
                if (fog.phase_free()) {
                    const auto [cookie_tex, cookie_samp] = light_cookie_active_texture(state);
                    const auto cookie_bytes = light_cookie_active_uniform_bytes(state);
                    b.add_uniform(1, 80, cookie_bytes.data(),
                                  static_cast<Uint32>(cookie_bytes.size()),
                                  light_cookie_active_uniform_buffer(state));
                    b.add_texture(1, 81, cookie_tex);
                    b.add_sampler(1, 82, cookie_samp);
                }
#endif
            }
            const std::uint32_t medium_group = fog.shadow_controls_enabled ? 2u : 1u;
            std::uint32_t mb = 0u;
            for (const VolumetricFogMediumTermKind term : fog.medium_term_order) {
                if (term == VolumetricFogMediumTermKind::color_field) {
                    if (fog.color_field_uniform_float_count > 0 &&
                        !inst.cpu.color_field_data.empty()) {
                        b.add_uniform(
                            medium_group, mb++, inst.cpu.color_field_data.data(),
                            static_cast<Uint32>(inst.cpu.color_field_data.size() * sizeof(float)));
                    }
                } else if (term == VolumetricFogMediumTermKind::environment_ambient) {
                    b.add_uniform(medium_group, mb++, inst.cpu.env_sh_data.data(), 36 * 4);
                } else if (term == VolumetricFogMediumTermKind::emission_field) {
                    if (fog.emission_field_uniform_float_count > 0 &&
                        !inst.cpu.emission_field_data.empty()) {
                        b.add_uniform(medium_group, mb++, inst.cpu.emission_field_data.data(),
                                      static_cast<Uint32>(inst.cpu.emission_field_data.size() *
                                                          sizeof(float)));
                    }
                }
            }
            passes[pass_count++] = {inst.integrate_pipeline.get(), bidx, (grid.width + 7u) / 8u,
                                    (grid.height + 7u) / 8u, 1u};
            stage_sdl_fog_demoted_uniforms(vfs, *inst.integrate_pipeline, b);
        }

        if (update_transparency_buffers) {
            vfs.uploads.update(inst.params_storage_buffer.get(), inst.cpu.params_data.data(), 272);
            inst.uploaded_params_storage = true;
            if (!inst.uploaded_transfer_enabled) {
                inst.transfer_control_data = {1.0f, 0.0f, 0.0f, 0.0f};
                vfs.uploads.update(inst.transfer_control_buffer.get(),
                                   inst.transfer_control_data.data(), 16);
                inst.uploaded_transfer_enabled = true;
            }
        }

        // Flush all distinct demoted-uniform (and transparency storage) uploads
        // in one copy pass before dispatching the compute chain.
        vfs.uploads.record(command);

        for (std::size_t i = 0; i < pass_count; ++i) {
            const FogComputePass& p = passes[i];
            dispatch_sdl_fog_compute(vfs, command, *p.pipeline, vfs.pass_bindings[p.binding_index],
                                     p.wx, p.wy, p.wz);
        }

        if (update_self_shadow_surface) {
            const std::size_t count = inst.cpu.self_shadow_surface_ready ? 15u : 16u;
            for (std::size_t i = 0; i < count; ++i) {
                inst.self_shadow_surface_space_data[i] = inst.cpu.self_shadow_space[i];
            }
            if (!inst.cpu.self_shadow_surface_ready) {
                inst.cpu.self_shadow_surface_strength = inst.cpu.self_shadow_space[15];
            }
            inst.cpu.self_shadow_surface_ready = true;
            inst.self_shadow_surface_space_dirty = true;
        }
    }

    // 5. Fullscreen composite into HDR scene color
    {
        const auto& comp = *inst.composite_program;
        for (std::size_t slot = 0; slot < comp.fragment_slots.uniforms.size(); ++slot) {
            if (comp.fragment_slots.uniforms[slot] == "fogParams") {
                SDL_PushGPUFragmentUniformData(command, static_cast<Uint32>(slot),
                                               inst.cpu.params_data.data(), 68 * 4);
            }
        }
        auto& fs_samplers = vfs.dispatch_scratch.sampled;
        fs_samplers.resize(comp.fragment_slots.textures.size());
        for (std::size_t slot = 0; slot < comp.fragment_slots.textures.size(); ++slot) {
            const std::string& tname = comp.fragment_slots.textures[slot];
            if (tname == "sceneDepth") {
                fs_samplers[slot] = {depth_texture, vfs.linear_sampler.get()};
            } else {
                fs_samplers[slot] = {inst.integrated.texture.get(), vfs.linear_sampler.get()};
            }
        }
        auto& fs_storage = vfs.dispatch_scratch.readonly_textures;
        fs_storage.resize(comp.fragment_slots.storage_textures.size());
        for (std::size_t slot = 0; slot < comp.fragment_slots.storage_textures.size(); ++slot) {
            const std::string& tname = comp.fragment_slots.storage_textures[slot];
            if (tname == "sceneDepth") {
                fs_storage[slot] = depth_texture;
            } else {
                fs_storage[slot] = inst.integrated.texture.get();
            }
        }
        SDL_GPUColorTargetInfo color_target{};
        color_target.texture = color_texture;
        color_target.load_op = SDL_GPU_LOADOP_LOAD;
        color_target.store_op = SDL_GPU_STOREOP_STORE;
        SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color_target, 1, nullptr)};
        if (!pass)
            gpu_error("SDL_BeginGPURenderPass volumetric-fog-composite");
        SDL_BindGPUGraphicsPipeline(pass, comp.pipeline.get());
        if (!fs_samplers.empty()) {
            SDL_BindGPUFragmentSamplers(pass, 0, fs_samplers.data(),
                                        static_cast<Uint32>(fs_samplers.size()));
        }
        if (!fs_storage.empty()) {
            SDL_BindGPUFragmentStorageTextures(pass, 0, fs_storage.data(),
                                               static_cast<Uint32>(fs_storage.size()));
        }
        SDL_DrawGPUPrimitives(pass, 3, 1, 0, 0);
        pass.end();
    }

    if (update_transparency_buffers) {
        if (!inst.uploaded_params_storage) {
            vfs.uploads.update(inst.params_storage_buffer.get(), inst.cpu.params_data.data(), 272);
            inst.uploaded_params_storage = true;
        }
        if (!inst.uploaded_transfer_enabled) {
            inst.transfer_control_data = {1.0f, 0.0f, 0.0f, 0.0f};
            vfs.uploads.update(inst.transfer_control_buffer.get(),
                               inst.transfer_control_data.data(), 16);
            inst.uploaded_transfer_enabled = true;
        }
        vfs.uploads.record(command);
        vfs.active_integrated_texture = inst.integrated.texture.get();
        vfs.active_params_buffer = inst.params_storage_buffer.get();
        vfs.active_params_data = &inst.cpu.params_data;
        vfs.active_transfer_control_buffer = inst.transfer_control_buffer.get();
        vfs.active_transfer_control_data = &inst.transfer_control_data;
    }
}

void record_volumetric_fog_dust_task(GpuState& state, Engine& engine, const Scene& scene,
                                     TaskHandle task_handle, const CameraRecord& camera,
                                     const upstream::SceneUniforms& scene_block, double delta_ms,
                                     SDL_GPUCommandBuffer* command, SDL_GPUTexture* color_texture,
                                     SDL_GPUTexture* depth_texture,
                                     SDL_GPUTextureFormat depth_format, std::uint32_t width,
                                     std::uint32_t height, SDL_GPUSampleCount sample_count,
                                     bool store_depth) {
    static_cast<void>(scene);
    static_cast<void>(camera);
    if (task_handle.value >= engine.frame_tasks.size())
        return;
    auto& dust = engine.frame_tasks[task_handle.value].volumetric_fog_dust;
    if (dust.fog.value >= engine.volumetric_fogs.size())
        return;
    const VolumetricFogRecord& fog = engine.volumetric_fogs[dust.fog.value];
    if (!fog.enabled || fog.disposed || !color_texture || !depth_texture)
        return;

    GpuVolumetricFogState& vfs = ensure_volumetric_fog_state(state);
    if (dust.fog.value >= vfs.instances.size())
        return;
    const SdlVolumetricFogInstance& fog_inst = vfs.instances[dust.fog.value];
    if (!fog_inst.integrated.texture)
        return;

    SdlFogDustInstance& dinst = vfs.dust_instances[task_handle.value];
    const VolumetricFogDustPrep prep =
        prepare_volumetric_fog_dust(dinst.cpu, dust, delta_ms, width, height);
    if (!prep.active)
        return;

    if (dinst.program_id != fog.program_id || dinst.sample_count != sample_count ||
        dinst.depth_format != depth_format) {
        const std::string prefix = "volumetric-fog-" + std::to_string(fog.program_id);
        dinst.cull_pipeline = std::static_pointer_cast<SdlComputePipeline>(
            load_sdl_gpu_compute_pipeline(state.device, prefix + "-dust-cull.comp", "cull"));
        dinst.clamp_pipeline = std::static_pointer_cast<SdlComputePipeline>(
            load_sdl_gpu_compute_pipeline(state.device, prefix + "-dust-clamp.comp", "clampCount"));

        auto [slots, pipe] =
            build_sdl_fog_dust_draw(state.device, prefix, sample_count, depth_format);
        dinst.draw_vertex_slots = std::move(slots);
        dinst.draw_pipeline = std::move(pipe);

        dinst.program_id = fog.program_id;
        dinst.sample_count = sample_count;
        dinst.depth_format = depth_format;
    }
    if (!dinst.draw_args) {
        dinst.draw_args = create_sdl_storage_buffer(
            state.device, 16u,
            SDL_GPU_BUFFERUSAGE_INDIRECT | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE |
                SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ,
            "SDL_CreateGPUBuffer fog-dust-draw");
    }

    ensure_sdl_fog_dust_visible(state, dinst, prep.count);

    const std::array<std::uint32_t, 4> reset_args{4u, 0u, 0u, 0u};
    vfs.uploads.update(dinst.draw_args.get(), reset_args.data(),
                       static_cast<Uint32>(sizeof(reset_args)));

    SdlFogComputeBindings& b = vfs.pass_bindings[0];
    b.clear();
    b.add_uniform(0, 0, &scene_block, static_cast<Uint32>(sizeof(scene_block)));
    b.add_uniform(0, 1, dinst.cpu.uniforms.data(), static_cast<Uint32>(sizeof(dinst.cpu.uniforms)));
    b.add_uniform(0, 2, fog_inst.cpu.params_data.data(), 68u * 4u);
    b.add_texture(0, 3, fog_inst.integrated.texture.get());
    b.add_sampler(0, 4, vfs.linear_sampler.get());
    b.add_rw_buffer(0, 5, dinst.draw_args.get());
    b.add_rw_buffer(0, 6, dinst.visible.get());
    const bool run_clamp = dinst.capacity < prep.count;
    stage_sdl_fog_demoted_uniforms(vfs, *dinst.cull_pipeline, b);
    if (run_clamp) {
        stage_sdl_fog_demoted_uniforms(vfs, *dinst.clamp_pipeline, b);
    }
    vfs.uploads.record(command);
    dispatch_sdl_fog_compute(vfs, command, *dinst.cull_pipeline, b, prep.groups_x, prep.groups_y,
                             1u);
    if (run_clamp) {
        dispatch_sdl_fog_compute(vfs, command, *dinst.clamp_pipeline, b, 1u, 1u, 1u);
    }

    SDL_GPUColorTargetInfo color_target{};
    color_target.texture = color_texture;
    color_target.load_op = SDL_GPU_LOADOP_LOAD;
    color_target.store_op = SDL_GPU_STOREOP_STORE;
    SDL_GPUDepthStencilTargetInfo depth_target{};
    depth_target.texture = depth_texture;
    depth_target.load_op = SDL_GPU_LOADOP_LOAD;
    depth_target.store_op = store_depth ? SDL_GPU_STOREOP_STORE : SDL_GPU_STOREOP_DONT_CARE;
    depth_target.stencil_load_op = SDL_GPU_LOADOP_DONT_CARE;
    depth_target.stencil_store_op = SDL_GPU_STOREOP_DONT_CARE;

    SdlRenderPass pass{SDL_BeginGPURenderPass(command, &color_target, 1, &depth_target)};
    if (!pass)
        gpu_error("SDL_BeginGPURenderPass volumetric-fog-dust");
    SDL_BindGPUGraphicsPipeline(pass, dinst.draw_pipeline.get());
    SDL_GPUBuffer* visible_buf = dinst.visible.get();
    SDL_BindGPUVertexStorageBuffers(pass, 0, &visible_buf, 1);
    SDL_PushGPUVertexUniformData(command, 0, dinst.cpu.uniforms.data(),
                                 static_cast<Uint32>(sizeof(dinst.cpu.uniforms)));
    SDL_DrawGPUPrimitivesIndirect(pass, dinst.draw_args.get(), 0, 1);
    pass.end();
}

} // namespace sdl_scene
} // namespace bbl::pal

#endif
