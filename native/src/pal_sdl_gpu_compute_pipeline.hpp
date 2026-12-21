#pragma once
#include "pal_sdl_gpu_storage_buffer.hpp"
#include "pal_sdl_gpu_compute_texture.hpp"
#include "pal_gpu_shader_path.hpp"
#include <bblite/pal_compute_pipeline.hpp>
#include <sstream>
#include <algorithm>
#include <charconv>
#include <limits>
#include <optional>

namespace bbl::pal {

/**
 * Render-thread-only sink for frame-0 lazy PSO diagnostics (`BBLITE_CPU_PROFILE=1`).
 * `NativeWorkers` threads keep their own null thread-local sink, so parallel setup
 * compilation is never billed as a frame-0 lazy stall.
 */
struct SdlFrame0LazyPsoSink {
    std::uint32_t* count = nullptr;
    double* ms = nullptr;
};

inline SdlFrame0LazyPsoSink& active_sdl_frame0_lazy_pso_sink() noexcept {
    static thread_local SdlFrame0LazyPsoSink sink{};
    return sink;
}

class ScopedSdlLazyPsoBuild {
public:
    ScopedSdlLazyPsoBuild() noexcept : sink_(active_sdl_frame0_lazy_pso_sink()) {
        if (sink_.count)
            start_ms_ = monotonic_milliseconds();
    }
    ~ScopedSdlLazyPsoBuild() noexcept {
        if (sink_.count) {
            ++(*sink_.count);
            if (sink_.ms)
                *sink_.ms += monotonic_milliseconds() - start_ms_;
        }
    }
    ScopedSdlLazyPsoBuild(const ScopedSdlLazyPsoBuild&) = delete;
    ScopedSdlLazyPsoBuild& operator=(const ScopedSdlLazyPsoBuild&) = delete;

private:
    SdlFrame0LazyPsoSink sink_{};
    double start_ms_ = 0.0;
};

struct SdlComputeGroupLayout final : ComputeGroupLayout {
    explicit SdlComputeGroupLayout(ComputeGroupLayoutDescriptor value)
        : descriptor(std::move(value)) {
        for (const auto& field : descriptor.entries)
            if (field.buffer && field.buffer->has_dynamic_offset)
                dynamic_bindings.push_back(static_cast<std::uint32_t>(field.binding));
        std::sort(dynamic_bindings.begin(), dynamic_bindings.end());
    }
    const ComputeGroupLayoutDescriptor descriptor;
    std::vector<std::uint32_t> dynamic_bindings;
};
struct SdlComputePipelineLayout final : ComputePipelineLayout {
    explicit SdlComputePipelineLayout(ComputePipelineLayoutDescriptor value)
        : descriptor(std::move(value)) {}
    ComputePipelineLayoutDescriptor descriptor;
};
struct SdlComputeShaderModule final : ComputeShaderModule {
    SdlComputeShaderModule(const ComputeShaderModuleDescriptor&, std::string value)
        : artifact(std::move(value)) {}
    std::string artifact;
};
struct SdlComputeSlot {
    char kind = 0;
    std::uint32_t index = 0, group = 0, binding = 0;
    int sampler_group = -1, sampler_binding = -1;
    /** The dispatch's own workgroup counts, bound by no group. */
    bool workgroup_counts = false;
};
struct SdlComputePipeline final : ComputePipeline {
    SDL_GPUDevice* device = nullptr;
    SDL_GPUComputePipeline* handle = nullptr;
    SDL_GPUSampler* fallback_sampler = nullptr;
    SDL_GPUShaderFormat format = SDL_GPU_SHADERFORMAT_INVALID;
    std::vector<SdlComputeSlot> slots;
    std::array<Uint32, 6> counts{};
    ~SdlComputePipeline() override {
        if (handle)
            SDL_ReleaseGPUComputePipeline(device, handle);
        if (fallback_sampler)
            SDL_ReleaseGPUSampler(device, fallback_sampler);
    }
};
struct SdlComputeBindGroup final : ComputeBindGroup {
    explicit SdlComputeBindGroup(ComputeBindGroupDescriptor value) : descriptor(std::move(value)) {}
    ComputeBindGroupDescriptor descriptor;
};
template <class Native, class Base>
const Native& sdl_compute_resource(const std::shared_ptr<Base>& value) {
    const auto* native = dynamic_cast<const Native*>(value.get());
    if (!native)
        throw std::runtime_error("Compute resource belongs to a different backend.");
    return *native;
}
/**
 * A dispatch's workgroup counts for a stage that reads them
 * (`SdlComputeSlot::workgroup_counts`): a buffer written in a copy pass before
 * the dispatch's compute pass, uploaded from `direct` or copied from the 12
 * argument bytes at `offset` in `indirect`. The caller keeps it until the
 * compute pass that binds it is encoded.
 */
inline OwnedSdlBuffer encode_sdl_workgroup_counts(SDL_GPUDevice* device,
                                                  SDL_GPUCommandBuffer* command,
                                                  const std::array<std::uint32_t, 3>& direct,
                                                  SDL_GPUBuffer* indirect, std::uint32_t offset) {
    constexpr Uint32 bytes = 12;
    SDL_GPUBufferCreateInfo info{};
    info.usage = SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_READ;
    info.size = 16;
    OwnedSdlBuffer counts{SDL_CreateGPUBuffer(device, &info), {device}};
    if (!counts)
        gpu_error("SDL_CreateGPUBuffer workgroup counts");
    OwnedSdlTransfer staged{nullptr, {device}};
    if (!indirect) {
        SDL_GPUTransferBufferCreateInfo transfer{};
        transfer.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
        transfer.size = bytes;
        staged.reset(SDL_CreateGPUTransferBuffer(device, &transfer));
        if (!staged)
            gpu_error("SDL_CreateGPUTransferBuffer workgroup counts");
        void* mapped = SDL_MapGPUTransferBuffer(device, staged.get(), false);
        if (!mapped)
            gpu_error("SDL_MapGPUTransferBuffer workgroup counts");
        std::memcpy(mapped, direct.data(), bytes);
        SDL_UnmapGPUTransferBuffer(device, staged.get());
    }
    SdlCopyPass pass{SDL_BeginGPUCopyPass(command)};
    if (!pass)
        gpu_error("SDL_BeginGPUCopyPass workgroup counts");
    if (indirect) {
        const SDL_GPUBufferLocation from{indirect, offset};
        const SDL_GPUBufferLocation to{counts.get(), 0};
        SDL_CopyGPUBufferToBuffer(pass, &from, &to, bytes, false);
    } else {
        const SDL_GPUTransferBufferLocation from{staged.get(), 0};
        const SDL_GPUBufferRegion to{counts.get(), 0, bytes};
        SDL_UploadToGPUBuffer(pass, &from, &to, false);
    }
    return counts;
}

/** Typed MSL allocations; an explicit empty record distinguishes zero storage from stale metadata. */
inline void read_sdl_metal_workgroup_memory(std::istringstream& row,
                                            std::optional<std::vector<Uint32>>& allocations) {
    const auto read_unsigned = [&]() {
        std::string token;
        Uint32 value = 0;
        if (!(row >> token))
            throw std::runtime_error("Missing Metal workgroup-memory integer.");
        const auto [end, error] = std::from_chars(token.data(), token.data() + token.size(), value);
        if (error != std::errc{} || end != token.data() + token.size())
            throw std::runtime_error("Invalid Metal workgroup-memory integer.");
        return value;
    };
    if (allocations)
        throw std::runtime_error("Invalid or duplicate Metal workgroup-memory metadata.");
    const auto count = read_unsigned();
    if (count > SDL_GPU_METAL_MAX_THREADGROUP_MEMORY_SLOTS)
        throw std::runtime_error("Too many Metal workgroup-memory allocations.");
    std::vector<Uint32> sizes;
    for (Uint32 index = 0; index < count; ++index) {
        const auto bytes = read_unsigned();
        if (bytes > std::numeric_limits<Uint32>::max() - 15u)
            throw std::runtime_error("Invalid Metal workgroup-memory allocation size.");
        sizes.push_back(bytes);
    }
    std::string extra;
    if (row >> extra)
        throw std::runtime_error("Trailing Metal workgroup-memory metadata.");
    allocations = std::move(sizes);
}

/** Reads only the versioned deployment sidecar, not Tint's raw reflection rows. */
inline std::optional<std::vector<Uint32>>
read_sdl_compute_metadata(std::istream& input, SDL_GPUComputePipelineCreateInfo& info,
                          SdlComputePipeline& pipeline) {
    std::string line;
    if (!std::getline(input, line) || (line != "@compute-slots 2" && line != "@compute-slots 2\r"))
        throw std::runtime_error("Unsupported compute slot metadata; regenerate the shaders.");
    bool threads = false;
    bool has_workgroup_counts = false;
    std::optional<std::vector<Uint32>> metal_allocations;
    while (std::getline(input, line)) {
        std::istringstream row(line);
        std::string key, name;
        if (!(row >> key))
            continue;
        if (key == "@workgroup") {
            if (threads || !(row >> info.threadcount_x >> info.threadcount_y >> info.threadcount_z))
                throw std::runtime_error("Invalid compute workgroup metadata.");
            threads = true;
            continue;
        }
        if (key == "@msl-workgroup-memory") {
            read_sdl_metal_workgroup_memory(row, metal_allocations);
            continue;
        }
        SdlComputeSlot slot;
        slot.kind = key.at(0);
        slot.index = static_cast<std::uint32_t>(std::stoul(key.substr(1)));
        std::string role, extra;
        if (!(row >> name >> slot.group >> slot.binding >> slot.sampler_group >>
              slot.sampler_binding >> role) ||
            row >> extra)
            throw std::runtime_error("Compute binding metadata is incomplete.");
        slot.workgroup_counts = role == "dispatch-counts";
        if (slot.workgroup_counts) {
            if (slot.kind != 'r' || has_workgroup_counts)
                throw std::runtime_error(
                    "Dispatch counts require a single read-only storage slot.");
            has_workgroup_counts = true;
        } else if (role != "resource")
            throw std::runtime_error("Unknown compute binding role: " + role);
        const std::string kinds = "tirjwb";
        const auto category = kinds.find(slot.kind);
        if (category != std::string::npos)
            pipeline.counts[category] = std::max(pipeline.counts[category], slot.index + 1);
        else if (slot.kind != 's')
            throw std::runtime_error("Invalid compute binding metadata kind.");
        pipeline.slots.push_back(slot);
    }
    if (!threads)
        throw std::runtime_error("Compute artifact has no workgroup metadata.");
    return metal_allocations;
}

/** A compute stage compiled at generation: `<artifact>` and its `.slots` sidecar. */
inline std::shared_ptr<SdlComputePipeline>
load_sdl_gpu_compute_pipeline(SDL_GPUDevice* device, const std::string& artifact,
                              const std::string& entry_point) {
    const ScopedSdlLazyPsoBuild lazy_pso_track;
    auto result = std::make_shared<SdlComputePipeline>();
    result->device = device;
    const auto supported = SDL_GetGPUShaderFormats(device);
    std::string extension, entry = entry_point;
    if (supported & SDL_GPU_SHADERFORMAT_DXIL) {
        result->format = SDL_GPU_SHADERFORMAT_DXIL;
        extension = ".dxil";
    } else if (supported & SDL_GPU_SHADERFORMAT_SPIRV) {
        result->format = SDL_GPU_SHADERFORMAT_SPIRV;
        extension = ".spv";
    } else if (supported & SDL_GPU_SHADERFORMAT_MSL) {
        result->format = SDL_GPU_SHADERFORMAT_MSL;
        extension = ".msl";
        entry = "main0";
    } else
        throw std::runtime_error("SDL compute has no supported shader format.");
    const auto code = read_binary_file(gpu_shader_path(artifact + extension));
    const auto metadata = read_binary_file(gpu_shader_path(artifact + ".slots"));
    std::istringstream input(std::string(metadata.begin(), metadata.end()));
    SDL_GPUComputePipelineCreateInfo info{};
    auto metal_allocations = read_sdl_compute_metadata(input, info, *result);
    if (result->format == SDL_GPU_SHADERFORMAT_MSL && !metal_allocations)
        throw std::runtime_error("Metal compute artifact has no workgroup-memory metadata.");
    info.code = code.data();
    info.code_size = code.size();
    info.entrypoint = entry.c_str();
    info.format = result->format;
    info.num_samplers = result->counts[0];
    info.num_readonly_storage_textures = result->counts[1];
    info.num_readonly_storage_buffers = result->counts[2];
    info.num_readwrite_storage_textures = result->counts[3];
    info.num_readwrite_storage_buffers = result->counts[4];
    info.num_uniform_buffers = result->counts[5];
    auto release_properties = bbl::js::finally([&]() noexcept {
        if (info.props)
            SDL_DestroyProperties(info.props);
    });
    if (result->format == SDL_GPU_SHADERFORMAT_MSL && metal_allocations &&
        !metal_allocations->empty()) {
        info.props = SDL_CreateProperties();
        if (!info.props ||
            !SDL_SetNumberProperty(
                info.props,
                SDL_PROP_GPU_COMPUTEPIPELINE_CREATE_METAL_THREADGROUP_MEMORY_COUNT_NUMBER,
                static_cast<Sint64>(metal_allocations->size())) ||
            !SDL_SetPointerProperty(
                info.props, SDL_PROP_GPU_COMPUTEPIPELINE_CREATE_METAL_THREADGROUP_MEMORY_POINTER,
                metal_allocations->data()))
            gpu_error("SDL compute workgroup-memory properties");
    }
    result->handle = SDL_CreateGPUComputePipeline(device, &info);
    if (!result->handle)
        gpu_error("SDL_CreateGPUComputePipeline");
    if (info.num_samplers) {
        SDL_GPUSamplerCreateInfo sampler{};
        sampler.address_mode_u = sampler.address_mode_v = sampler.address_mode_w =
            SDL_GPU_SAMPLERADDRESSMODE_CLAMP_TO_EDGE;
        result->fallback_sampler = SDL_CreateGPUSampler(device, &sampler);
        if (!result->fallback_sampler)
            gpu_error("SDL_CreateGPUSampler compute texture load");
    }
    return result;
}
inline std::shared_ptr<ComputePipeline>
create_sdl_gpu_compute_pipeline(SDL_GPUDevice* device, const ComputePipelineDescriptor& source) {
    const auto& module = sdl_compute_resource<SdlComputeShaderModule>(source.compute.module);
    return load_sdl_gpu_compute_pipeline(device, module.artifact, source.compute.entry_point);
}
inline std::shared_ptr<ComputeBindGroup>
create_sdl_gpu_compute_bind_group(const ComputeBindGroupDescriptor& source) {
    const auto& layout = sdl_compute_resource<SdlComputeGroupLayout>(source.layout);
    for (const auto& entry : source.entries) {
        const auto found =
            std::find_if(layout.descriptor.entries.begin(), layout.descriptor.entries.end(),
                         [&](const auto& field) { return field.binding == entry.binding; });
        if (found == layout.descriptor.entries.end())
            throw std::runtime_error("Compute binding is absent from its layout.");
        if (const auto* buffer = std::get_if<ComputeBufferResource>(&entry.resource)) {
            if (found->buffer && found->buffer->type == "uniform") {
                const auto& native = sdl_compute_resource<SdlUniformBuffer>(buffer->allocation);
                const auto size = buffer->size.value_or(
                    native.bytes.size() - std::min(buffer->offset, native.bytes.size()));
                if (buffer->offset > native.bytes.size() ||
                    size > native.bytes.size() - buffer->offset)
                    throw std::runtime_error("Compute uniform range exceeds allocation.");
            } else {
                const auto& native = sdl_compute_resource<SdlStorageBuffer>(buffer->allocation);
                if (!native.buffer)
                    throw std::runtime_error("Compute storage allocation is destroyed.");
                // SDL binds whole buffers; subranges require shader offset transport.
                if (!found->buffer || buffer->offset != 0 || found->buffer->has_dynamic_offset ||
                    (buffer->size && *buffer->size != native.byte_length))
                    throw std::runtime_error(
                        "SDL compute storage buffer subranges are not represented.");
            }
        } else {
            const auto& resource = std::get<ComputeTextureResource>(entry.resource);
            const auto& native = sdl_compute_resource<SdlComputeTexture>(resource.allocation);
            if (resource.role == ComputeTextureViewRole::sampler ? !native.sampler
                                                                 : !native.texture)
                throw std::runtime_error("Compute texture allocation is destroyed.");
        }
    }
    return std::make_shared<SdlComputeBindGroup>(source);
}
/** Binding arrays are consumed during encoding; only their capacity spans dispatches. */
struct SdlComputeBindingScratch {
    std::vector<SDL_GPUTextureSamplerBinding> sampled;
    std::vector<SDL_GPUTexture*> readonly_textures;
    std::vector<SDL_GPUBuffer*> readonly_buffers;
    std::vector<SDL_GPUStorageTextureReadWriteBinding> writable_textures;
    std::vector<SDL_GPUStorageBufferReadWriteBinding> writable_buffers;
};
inline void encode_sdl_gpu_compute(SDL_GPUCommandBuffer* command, const ComputeDispatch& source,
                                   SdlComputeBindingScratch& scratch) {
    const auto& pipeline = sdl_compute_resource<SdlComputePipeline>(source.pipeline);
    const auto resource = [&](std::uint32_t group,
                              std::uint32_t binding) -> ComputeBindingResource {
        const auto& input = source.groups.at(group);
        const auto& descriptor = sdl_compute_resource<SdlComputeBindGroup>(input.group).descriptor;
        auto found = std::find_if(descriptor.entries.begin(), descriptor.entries.end(),
                                  [&](const auto& entry) { return entry.binding == binding; });
        if (found == descriptor.entries.end())
            throw std::runtime_error("Compute shader resource is unbound.");
        auto result = found->resource;
        if (auto* buffer = std::get_if<ComputeBufferResource>(&result)) {
            const auto& dynamic =
                sdl_compute_resource<SdlComputeGroupLayout>(descriptor.layout).dynamic_bindings;
            const auto index = std::find(dynamic.begin(), dynamic.end(), binding);
            if (index != dynamic.end())
                buffer->offset +=
                    input.dynamic_offsets.at(static_cast<std::size_t>(index - dynamic.begin()));
        }
        return result;
    };
    auto& [sampled, readonly_textures, readonly_buffers, writable_textures, writable_buffers] =
        scratch;
    sampled.assign(pipeline.counts[0], {nullptr, pipeline.fallback_sampler});
    readonly_textures.assign(pipeline.counts[1], nullptr);
    readonly_buffers.assign(pipeline.counts[2], nullptr);
    writable_textures.assign(pipeline.counts[3], {});
    writable_buffers.assign(pipeline.counts[4], {});
    OwnedSdlBuffer workgroup_counts;
    for (const auto& slot : pipeline.slots) {
        if (slot.workgroup_counts) {
            workgroup_counts = encode_sdl_workgroup_counts(
                pipeline.device, command, source.workgroups,
                source.indirect
                    ? sdl_compute_resource<SdlStorageBuffer>(source.indirect->allocation).buffer
                    : nullptr,
                source.indirect ? static_cast<std::uint32_t>(source.indirect->offset) : 0);
            readonly_buffers.at(slot.index) = workgroup_counts.get();
            continue;
        }
        const auto value = resource(slot.group, slot.binding);
        if (slot.kind == 'b') {
            const auto& buffer = std::get<ComputeBufferResource>(value);
            const auto& bytes = sdl_compute_resource<SdlUniformBuffer>(buffer.allocation).bytes;
            const auto size =
                buffer.size.value_or(bytes.size() - std::min(buffer.offset, bytes.size()));
            if (buffer.offset > bytes.size() || size > bytes.size() - buffer.offset ||
                size > std::numeric_limits<Uint32>::max())
                throw std::runtime_error("Compute uniform range exceeds allocation.");
            SdlGpuWriteDevice{}.write_compute_uniform(
                command, slot.index, bytes.data() + buffer.offset, static_cast<Uint32>(size));
        } else if (slot.kind == 'r' || slot.kind == 'w') {
            const auto& buffer = std::get<ComputeBufferResource>(value);
            const auto handle = sdl_compute_resource<SdlStorageBuffer>(buffer.allocation).buffer;
            if (buffer.offset)
                throw std::runtime_error("SDL compute storage buffer offsets are not represented.");
            if (slot.kind == 'r')
                readonly_buffers.at(slot.index) = handle;
            else
                writable_buffers.at(slot.index) = {handle, false, 0, 0, 0};
        } else {
            const auto& texture = std::get<ComputeTextureResource>(value);
            const auto& native = sdl_compute_resource<SdlComputeTexture>(texture.allocation);
            // Every backend binds a sampler with the texture of its slot (the
            // HLSL register too: tint-sdl places each sampler at its first
            // texture's index), so a texture's row names its sampler and a
            // sampler's own row binds nothing.
            if (slot.kind == 't') {
                auto& pair = sampled.at(slot.index);
                pair.texture = native.texture;
                if (slot.sampler_group >= 0) {
                    const auto sampler = resource(static_cast<std::uint32_t>(slot.sampler_group),
                                                  static_cast<std::uint32_t>(slot.sampler_binding));
                    pair.sampler = sdl_compute_resource<SdlComputeTexture>(
                                       std::get<ComputeTextureResource>(sampler).allocation)
                                       .sampler;
                }
            } else if (slot.kind == 'i')
                readonly_textures.at(slot.index) = native.texture;
            else if (slot.kind == 'j')
                writable_textures.at(slot.index) = {native.texture, 0, 0, false, 0, 0, 0};
        }
    }
    // The indirect-buffer lookup below can refuse; the guard still ends the
    // pass before the command buffer is cancelled.
    SdlComputePass pass{SDL_BeginGPUComputePass(
        command, writable_textures.data(), static_cast<Uint32>(writable_textures.size()),
        writable_buffers.data(), static_cast<Uint32>(writable_buffers.size()))};
    if (!pass)
        gpu_error("SDL_BeginGPUComputePass");
    SDL_BindGPUComputePipeline(pass, pipeline.handle);
    if (!sampled.empty())
        SDL_BindGPUComputeSamplers(pass, 0, sampled.data(), static_cast<Uint32>(sampled.size()));
    if (!readonly_textures.empty())
        SDL_BindGPUComputeStorageTextures(pass, 0, readonly_textures.data(),
                                          static_cast<Uint32>(readonly_textures.size()));
    if (!readonly_buffers.empty())
        SDL_BindGPUComputeStorageBuffers(pass, 0, readonly_buffers.data(),
                                         static_cast<Uint32>(readonly_buffers.size()));
    if (source.indirect)
        SDL_DispatchGPUComputeIndirect(
            pass, sdl_compute_resource<SdlStorageBuffer>(source.indirect->allocation).buffer,
            static_cast<Uint32>(source.indirect->offset));
    else
        SDL_DispatchGPUCompute(pass, source.workgroups[0], source.workgroups[1],
                               source.workgroups[2]);
    pass.end();
}
inline void dispatch_sdl_gpu_compute(SDL_GPUDevice* device, const ComputeDispatch& source) {
    SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
    if (!command)
        gpu_error("SDL_AcquireGPUCommandBuffer compute");
    SdlComputeBindingScratch scratch;
    encode_sdl_gpu_compute(command, source, scratch);
    if (!command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer compute");
}
} // namespace bbl::pal
