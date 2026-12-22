#pragma once
#include "pal_gpu_images.hpp"
#include <bblite/features/has_gamepad.hpp>

#include "pal_sdl_gpu_device.hpp"
#include "pal_sdl_gpu_writes.hpp"
#include "pal_sdl_gpu_buffers.hpp"
#include "pal_sdl_gpu_error.hpp"
#include "pal_sdl_gpu_resources.hpp"
#include "pal_owned_gpu_record.hpp"
#include "pal_device_options.hpp"
#include "pal_gpu_common.hpp"
#include "pal_gpu_shader_path.hpp"
#include "pal_sdl_gpu_formats.hpp"
#include "pal_webgpu_usage.hpp"
#include "pal_sdl_gpu_texture_ops.hpp"
#include "pal_sdl_gpu_canvas.hpp"

// SDL_GPU mechanics shared by the renderers that draw through it.
//
// These are the operations every SDL_GPU path needs and none of them knows
// anything about Babylon: report a failure, load a compiled shader, upload
// or refresh a buffer, upload a 2D texture, build a sampler, read a target
// back as a PNG. They lived inside the PBR renderer's translation unit
// while it was the only one; the sprite renderer is the second, and it is
// a separate translation unit because a sprite-only scene generates no
// camera or render-plan headers for the PBR one to include.

#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_depth_state.hpp>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <fstream>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

#include <SDL3/SDL.h>
#include <SDL3/SDL_gpu.h>
#if defined(__ANDROID__)
#include <vulkan/vulkan.h>
#endif
#if BBLITE_VISUAL_CAPTURE
#include <SDL3_image/SDL_image.h>
#endif

namespace bbl::pal {

/** A texture's rows, copied by a copy pass recorded into a command buffer. */
struct SdlTextureDownload {
    OwnedSdlTransfer transfer;
    std::uint32_t bytes_per_row = 0;
};

/** Records the copy of `texture` into a download buffer of `bytes_per_row`-byte rows. */
inline SdlTextureDownload
record_sdl_texture_download(SDL_GPUDevice* device, SDL_GPUCommandBuffer* command,
                            SDL_GPUTexture* texture, std::uint32_t width, std::uint32_t height,
                            std::uint32_t bytes_per_pixel, std::uint32_t bytes_per_row) {
    SDL_GPUTransferBufferCreateInfo transfer_info{};
    transfer_info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_DOWNLOAD;
    transfer_info.size = bytes_per_row * height;
    SdlTextureDownload download{
        OwnedSdlTransfer{SDL_CreateGPUTransferBuffer(device, &transfer_info), {device}},
        bytes_per_row};
    if (!download.transfer)
        gpu_error("SDL_CreateGPUTransferBuffer readback");
    SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
    if (!copy)
        gpu_error("SDL_BeginGPUCopyPass readback");
    const SDL_GPUTextureRegion source{texture, 0, 0, 0, 0, 0, width, height, 1};
    const SDL_GPUTextureTransferInfo destination{download.transfer.get(), 0,
                                                 bytes_per_row / bytes_per_pixel, height};
    SDL_DownloadFromGPUTexture(copy, &source, &destination);
    copy.end();
    return download;
}

/** A download's mapping once its copy has completed; every exit unmaps it. */
class SdlReadbackMap {
public:
    /** Waits on `completion`, a fence past the copy into `transfer`, then maps `size` bytes. */
    SdlReadbackMap(SDL_GPUDevice* device, SDL_GPUFence* completion, SDL_GPUTransferBuffer* transfer,
                   std::size_t size)
        : device_(device), transfer_(transfer) {
        if (!wait_sdl_gpu_fence(device, completion))
            gpu_error("SDL_WaitForGPUFences readback");
        const auto* bytes =
            static_cast<const std::uint8_t*>(SDL_MapGPUTransferBuffer(device, transfer, false));
        if (!bytes)
            gpu_error("SDL_MapGPUTransferBuffer readback");
        bytes_ = {bytes, size};
    }
    SdlReadbackMap(const SdlReadbackMap&) = delete;
    SdlReadbackMap& operator=(const SdlReadbackMap&) = delete;
    ~SdlReadbackMap() { SDL_UnmapGPUTransferBuffer(device_, transfer_); }
    [[nodiscard]] std::span<const std::uint8_t> bytes() const { return bytes_; }

private:
    SDL_GPUDevice* device_;
    SDL_GPUTransferBuffer* transfer_;
    std::span<const std::uint8_t> bytes_;
};

#if BBLITE_VISUAL_CAPTURE
inline void save_texture_png(SDL_GPUDevice* device, SdlGpuCommand& command,
                             SDL_GPUTexture* swapchain, SDL_GPUTextureFormat format,
                             std::uint32_t width, std::uint32_t height, const std::string& path,
                             const std::string& raw_path = {}) {
    const auto bytes_per_pixel =
        static_cast<std::uint32_t>(webgpu_texel_layout(sdl_webgpu_format_name(format)).bytes);
    const std::uint32_t source_row_bytes = width * bytes_per_pixel;
    const std::uint32_t aligned_row_bytes = readback_bytes_per_row(source_row_bytes);
    const SdlTextureDownload download = record_sdl_texture_download(
        device, command, swapchain, width, height, bytes_per_pixel, aligned_row_bytes);
    OwnedSdlFence fence{command.submit_with_fence(), {device}};
    if (!fence) {
        gpu_error("SDL_SubmitGPUCommandBufferAndAcquireFence");
    }
    // The shared row conversion (shared GPU helpers); only the SDL_GPU
    // format enum is translated here.
    const ReadbackFormatClass format_class =
        format == SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT ? ReadbackFormatClass::rgba16_float
        : format == SDL_GPU_TEXTUREFORMAT_R16_FLOAT        ? ReadbackFormatClass::r16_float
        : format == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM ||
                format == SDL_GPU_TEXTUREFORMAT_B8G8R8A8_UNORM_SRGB
            ? ReadbackFormatClass::bgra8
            : ReadbackFormatClass::rgba8;
    std::vector<std::uint8_t> rgba;
    {
        const SdlReadbackMap mapping(device, fence.get(), download.transfer.get(),
                                     static_cast<std::size_t>(aligned_row_bytes) * height);
        const auto* mapped = mapping.bytes().data();
        if (!raw_path.empty() && format == SDL_GPU_TEXTUREFORMAT_R16G16B16A16_FLOAT) {
            std::ofstream raw(raw_path, std::ios::binary);
            if (!raw) {
                throw std::runtime_error("Unable to open HDR diagnostic output '" + raw_path +
                                         "'.");
            }
            write_readback_raw_rows(raw, mapped, height, aligned_row_bytes, source_row_bytes);
        }
        rgba = convert_readback_rows(mapped, width, height, aligned_row_bytes, format_class);
    }
    const std::uint32_t output_row_bytes = width * 4;
    SDL_Surface* surface = SDL_CreateSurfaceFrom(static_cast<int>(width), static_cast<int>(height),
                                                 SDL_PIXELFORMAT_RGBA32, rgba.data(),
                                                 static_cast<int>(output_row_bytes));
    if (!surface) {
        gpu_error("SDL_CreateSurfaceFrom screenshot");
    }
    bool saved = false;
    {
        std::lock_guard lock(image_decoder_mutex());
        saved = IMG_SavePNG(surface, path.c_str());
    }
    SDL_DestroySurface(surface);
    if (!saved)
        gpu_error("IMG_SavePNG screenshot");
}
#else
inline void save_texture_png(SDL_GPUDevice*, SdlGpuCommand& command, SDL_GPUTexture*,
                             SDL_GPUTextureFormat, std::uint32_t, std::uint32_t, const std::string&,
                             const std::string& = {}) {
    if (!command.submit())
        gpu_error("SDL_SubmitGPUCommandBuffer");
}
#endif

/**
 * The slots bblite-tint assigned a compiled stage, read back at load.
 *
 * SDL_GPU addresses uniforms by a per-stage slot and textures by a per-stage
 * index, so this backend needs the order the compiled stage kept. It cannot be
 * derived from the WGSL: a stage may declare a block it never reads -- the pin's
 * unlit fragment declares its mesh block for the `mli()` helper and then takes
 * no light path -- and Tint strips it, so the source over-counts. bblite-tint
 * writes a `.slots` file beside each stage naming every register by the pin's
 * own identifier, and this reads it: a custom sprite fragment declares the
 * layer block and the `fx` block, and which of them survives is the caller's
 * own WGSL to decide.
 */
/** A runtime WGSL stage's `@binding <group> <binding> <name> ...` sidecar row. */
struct PinnedStageBinding {
    std::uint32_t group = 0;
    std::uint32_t binding = 0;
    std::string name;
};
struct PinnedStageSlots {
    /** Original locations ordered by the SPIR-V module's compacted locations. */
    std::optional<std::vector<Uint32>> spirv_inputs;
    /** The entry point the stage's module declared, as the sidecar names it. */
    std::string entry_point;
    /** Uniform blocks in slot order: `scene`, `lights`, `mesh`, `material`. */
    std::vector<std::string> uniforms;
    /** Texture names in binding order; each one's sampler is bound with it. */
    std::vector<std::string> textures;
    /**
     * The sampler each texture slot binds with, at the texture's index, as
     * the stage reads it (runtime WGSL stages); empty where no sampler is
     * read through that slot.
     */
    std::vector<std::string> samplers;
    /** Storage buffer names in storage-slot order -- the morph arms'. */
    std::vector<std::string> storage;
    /** Integer texture loads, after sampled textures and before buffers. */
    std::vector<std::string> storage_textures;
    /** The WGSL group and binding of each resource name, for runtime WGSL stages. */
    std::vector<PinnedStageBinding> bindings;
};

inline PinnedStageSlots read_pinned_stage_slots(const std::string& base_name) {
    if (base_name.empty())
        throw std::runtime_error("A compiled shader stage must have a name.");
    const std::vector<std::uint8_t> bytes = read_binary_file(gpu_shader_path(base_name + ".slots"));
    PinnedStageSlots slots;
    const auto take = [&](std::string_view line) {
        constexpr std::string_view input_tag = "@spirv-inputs";
        if (line == input_tag || line.starts_with("@spirv-inputs ")) {
            if (slots.spirv_inputs)
                throw std::runtime_error("Duplicate SPIR-V input layout in " + base_name);
            auto& inputs = slots.spirv_inputs.emplace();
            line.remove_prefix(input_tag.size());
            while (!line.empty()) {
                line.remove_prefix(1);
                const auto end = std::min(line.find(' '), line.size());
                const auto location = parse_sidecar_index(line.substr(0, end));
                if (!location || (!inputs.empty() && inputs.back() >= *location))
                    throw std::runtime_error("Malformed SPIR-V input layout in " + base_name);
                inputs.push_back(*location);
                line.remove_prefix(end);
            }
            return;
        }
        if (line.starts_with("@binding ")) {
            const auto words = sidecar_words(line);
            const auto group = words.size() > 3 ? parse_sidecar_index(words[1]) : std::nullopt;
            const auto binding = words.size() > 3 ? parse_sidecar_index(words[2]) : std::nullopt;
            if (!group || !binding)
                throw std::runtime_error(base_name + ".slots has a malformed binding line.");
            slots.bindings.push_back({*group, *binding, std::string(words[3])});
            return;
        }
        const std::size_t space = line.find(' ');
        if (line.empty() || space == std::string_view::npos)
            return;
        const std::string_view reg = line.substr(0, space);
        const std::string name(line.substr(space + 1));
        if (reg == "@entry") {
            slots.entry_point = name;
            return;
        }
        // Placed at its own register index rather than appended: the sidecar
        // lists declarations in the order they appear in the HLSL, which is not
        // register order. A lit fragment's reads `b0 scene`, `b3 material`,
        // `b2 mesh`, `b1 lights`, and appending pushed `material` where the
        // shader wanted `lights` -- 9.238 MAD, while an unlit fragment happened
        // to declare its two blocks in index order and so looked correct.
        // `b` is a uniform slot and `t` a texture; `s` is the sampler paired
        // with the texture of the same index, which SDL_GPU binds together.
        // `i` is an integer texture load; `r` is a storage buffer. Their
        // own slot indices follow the sampled textures in the SRV space.
        std::vector<std::string>* target = reg[0] == 'b'   ? &slots.uniforms
                                           : reg[0] == 't' ? &slots.textures
                                           : reg[0] == 's' ? &slots.samplers
                                           : reg[0] == 'r' ? &slots.storage
                                           : reg[0] == 'i' ? &slots.storage_textures
                                                           : nullptr;
        if (!target)
            return;
        const std::optional<std::uint32_t> index = parse_sidecar_index(reg.substr(1));
        if (!index) {
            throw std::runtime_error("Malformed shader slot '" + std::string(reg) + "' in " +
                                     base_name + ".slots.");
        }
        if (target->size() <= *index)
            target->resize(*index + 1);
        (*target)[*index] = name;
    };
    for_each_sidecar_line(
        std::string_view(reinterpret_cast<const char*>(bytes.data()), bytes.size()), take);
    return slots;
}

/**
 * Where a stage keeps a uniform block, or -1 when the compiled shader has
 * none.
 *
 * A custom sprite or billboard program declares the family's own block and
 * the `fx` block; a body that owns its alpha reads neither, and a block a
 * stage does not read is dropped on the way to the compiled shader. So which
 * of them exists, and at which of this stage's dense slots, is a question
 * only the compiled stage can answer -- which is what bblite-tint writes
 * beside it.
 */
inline int stage_uniform_slot(const PinnedStageSlots& slots, const char* block_name) {
    for (std::size_t index = 0; index < slots.uniforms.size(); ++index) {
        if (slots.uniforms[index] == block_name) {
            return static_cast<int>(index);
        }
    }
    return -1;
}

/**
 * Bind the texture/sampler pairs a stage kept, in the sidecar's own order.
 *
 * The storage twin above says why the resolver is the parameter, and this is
 * the same walk over the other list: SDL_GPU binds a texture and its sampler
 * as one pair at a dense index, so the resolver answers for the pair (a
 * runtime WGSL stage's by the sampler its sidecar pairs at that index).
 */
template <typename Resolve>
inline void resolve_stage_textures(const PinnedStageSlots& slots, const char* what,
                                   std::vector<SDL_GPUTextureSamplerBinding>& bindings,
                                   Resolve resolve) {
    bindings.clear();
    bindings.reserve(slots.textures.size());
    for (std::size_t slot = 0; slot < slots.textures.size(); ++slot) {
        const std::string& name = slots.textures[slot];
        const SDL_GPUTextureSamplerBinding binding = resolve(name, slot);
        // The refusal its storage and uniform siblings carry: a resolver
        // that produced no texture must fail by name here, not bind null.
        if (!binding.texture) {
            gpu_error(
                (std::string(what) + " declares an unresolved texture '" + name + "'.").c_str());
        }
        bindings.push_back(binding);
    }
}

/** Reusable binding storage; sampled and storage texture slots are separate dense lists. */
struct StageTextureBindingScratch {
    std::vector<SDL_GPUTextureSamplerBinding> sampled;
    std::vector<SDL_GPUTexture*> storage;
};

/** Per-frame SDL_GPU encode bind counters for BBLITE_GPU_CPU_PROFILE diagnostics. */
struct SdlPassEncodeCounters {
    std::uint32_t draws = 0;
    std::uint32_t pipelines = 0;
    std::uint32_t uniform_pushes = 0;
    std::uint32_t uniform_skips = 0;
    std::uint32_t sampler_binds = 0;
    std::uint32_t sampler_skips = 0;
    std::uint32_t storage_binds = 0;
    std::uint32_t storage_skips = 0;
    std::uint32_t storage_texture_binds = 0;
    std::uint32_t storage_texture_skips = 0;
    std::uint32_t vb_binds = 0;
    std::uint32_t vb_skips = 0;
    std::uint32_t ib_binds = 0;
    std::uint32_t ib_skips = 0;
    void reset() noexcept { *this = {}; }
};

/** Bytes of one index of an SDL_GPU element size. */
[[nodiscard]] constexpr std::size_t sdl_index_element_bytes(SDL_GPUIndexElementSize size) noexcept {
    return size == SDL_GPU_INDEXELEMENTSIZE_16BIT ? sizeof(std::uint16_t) : sizeof(std::uint32_t);
}

/**
 * The narrowest element size that holds every index. 0xFFFF stays 32-bit: a 16-bit strip reads
 * it as its cut value.
 */
[[nodiscard]] inline SDL_GPUIndexElementSize
mesh_index_element_size(std::span<const std::uint32_t> indices) noexcept {
    std::uint32_t highest = 0;
    for (const std::uint32_t index : indices)
        highest = std::max(highest, index);
    return highest < 0xFFFFu ? SDL_GPU_INDEXELEMENTSIZE_16BIT : SDL_GPU_INDEXELEMENTSIZE_32BIT;
}

/** Mesh indices as the bytes of an index buffer of one element size. */
struct PackedMeshIndices {
    std::span<const std::uint32_t> wide;
    std::vector<std::uint16_t> narrow;
    SDL_GPUIndexElementSize element_size = SDL_GPU_INDEXELEMENTSIZE_32BIT;

    [[nodiscard]] const void* data() const noexcept {
        if (element_size == SDL_GPU_INDEXELEMENTSIZE_16BIT)
            return narrow.data();
        return wide.data();
    }
    [[nodiscard]] std::size_t bytes() const noexcept {
        return wide.size() * sdl_index_element_bytes(element_size);
    }
};

/** `indices` for a buffer of `element_size`, which `mesh_index_element_size` says they fit. */
[[nodiscard]] inline PackedMeshIndices pack_mesh_indices(std::span<const std::uint32_t> indices,
                                                         SDL_GPUIndexElementSize element_size) {
    PackedMeshIndices packed{.wide = indices, .narrow = {}, .element_size = element_size};
    if (element_size == SDL_GPU_INDEXELEMENTSIZE_16BIT) {
        packed.narrow.resize(indices.size());
        std::transform(indices.begin(), indices.end(), packed.narrow.begin(),
                       [](std::uint32_t index) { return static_cast<std::uint16_t>(index); });
    }
    return packed;
}

/** Per-render-pass SDL_GPU bind cache: skips byte-identical uniforms and duplicate resource binds. */
struct SdlPassUniformCache {
    static constexpr std::size_t inline_sampler_cap = 16;
    static constexpr std::size_t inline_storage_cap = 8;
    static constexpr std::size_t inline_storage_texture_cap = 8;
    struct Stage {
        std::array<std::vector<std::uint8_t>, 4> slots;
        std::array<bool, 4> valid{};
        std::array<const void*, 4> immutable_ptr{};
        std::array<Uint32, 4> immutable_bytes{};
        std::array<SDL_GPUTextureSamplerBinding, inline_sampler_cap> inline_samplers{};
        std::vector<SDL_GPUTextureSamplerBinding> overflow_samplers;
        std::uint32_t sampler_count = 0;
        bool samplers_valid = false;
        std::array<SDL_GPUBuffer*, inline_storage_cap> inline_storage{};
        std::vector<SDL_GPUBuffer*> overflow_storage;
        std::uint32_t storage_count = 0;
        bool storage_valid = false;
        std::array<SDL_GPUTexture*, inline_storage_texture_cap> inline_storage_textures{};
        std::vector<SDL_GPUTexture*> overflow_storage_textures;
        std::uint32_t storage_texture_count = 0;
        bool storage_textures_valid = false;
    };
    std::array<Stage, 2> stages{};
    std::array<SDL_GPUBufferBinding, 3> vertex_buffers{};
    Uint32 vertex_buffer_count = 0;
    SDL_GPUBuffer* index_buffer = nullptr;
    SDL_GPUIndexElementSize index_element_size = SDL_GPU_INDEXELEMENTSIZE_32BIT;
    MaterialHandle shader_material{};
    std::uint32_t shader_variant = invalid_handle;
    const void* shader_textures_key = nullptr;
    bool shader_resources_valid = false;
    std::uint64_t pass_serial = 0;
    SdlPassEncodeCounters counters{};

    void reset_bindings() noexcept {
        for (Stage& stage : stages) {
            stage.samplers_valid = false;
            stage.storage_valid = false;
            stage.storage_textures_valid = false;
        }
        vertex_buffer_count = 0;
        index_buffer = nullptr;
        shader_resources_valid = false;
    }

    void reset() noexcept {
        for (Stage& stage : stages) {
            stage.valid.fill(false);
            stage.immutable_ptr.fill(nullptr);
        }
        ++pass_serial;
        reset_bindings();
    }

    /** External renderables never bind vertex/index buffers, so preserve geometry bindings. */
    void reset_after_external_draw() noexcept {
        for (Stage& stage : stages) {
            stage.valid.fill(false);
            stage.immutable_ptr.fill(nullptr);
            stage.samplers_valid = false;
            stage.storage_valid = false;
            stage.storage_textures_valid = false;
        }
        ++pass_serial;
        shader_resources_valid = false;
    }

    [[nodiscard]] bool matches_shader_resources(MaterialHandle material, std::uint32_t variant,
                                                const void* textures_key) const noexcept {
        return shader_resources_valid && shader_material.value == material.value &&
               shader_material.generation == material.generation && shader_variant == variant &&
               shader_textures_key == textures_key;
    }

    void mark_shader_resources(MaterialHandle material, std::uint32_t variant,
                               const void* textures_key) noexcept {
        shader_material = material;
        shader_variant = variant;
        shader_textures_key = textures_key;
        shader_resources_valid = true;
    }

    /** Same-pointer fast path: caller guarantees bytes at `data` do not change until `reset()`. */
    void push_immutable(SDL_GPUCommandBuffer* command, bool fragment, Uint32 slot, const void* data,
                        Uint32 bytes) {
        Stage& stage = stages[fragment ? 1u : 0u];
        if (stage.valid[slot] && stage.immutable_ptr[slot] == data &&
            stage.immutable_bytes[slot] == bytes) {
            ++counters.uniform_skips;
            return;
        }
        push(command, fragment, slot, data, bytes);
        stage.immutable_ptr[slot] = data;
        stage.immutable_bytes[slot] = bytes;
    }

    void push(SDL_GPUCommandBuffer* command, bool fragment, Uint32 slot, const void* data,
              Uint32 bytes) {
        Stage& stage = stages[fragment ? 1u : 0u];
        stage.immutable_ptr[slot] = nullptr;
        auto& cached = stage.slots[slot];
        if (stage.valid[slot] && cached.size() == bytes &&
            (bytes == 0 || std::memcmp(cached.data(), data, bytes) == 0)) {
            ++counters.uniform_skips;
            return;
        }
        cached.resize(bytes);
        if (bytes > 0)
            std::memcpy(cached.data(), data, bytes);
        stage.valid[slot] = true;
        ++counters.uniform_pushes;
        if (fragment)
            SdlGpuWriteDevice{}.write_fragment_uniform(command, slot, data, bytes);
        else
            SdlGpuWriteDevice{}.write_vertex_uniform(command, slot, data, bytes);
    }

    void bind_samplers(SDL_GPURenderPass* pass, bool fragment,
                       std::span<const SDL_GPUTextureSamplerBinding> bindings) {
        Stage& stage = stages[fragment ? 1u : 0u];
        const auto equal_binding = [](const SDL_GPUTextureSamplerBinding& a,
                                      const SDL_GPUTextureSamplerBinding& b) {
            return a.texture == b.texture && a.sampler == b.sampler;
        };
        if (stage.samplers_valid && stage.sampler_count == bindings.size()) {
            const SDL_GPUTextureSamplerBinding* cached_ptr =
                bindings.size() <= inline_sampler_cap ? stage.inline_samplers.data()
                                                      : stage.overflow_samplers.data();
            if (std::equal(bindings.begin(), bindings.end(), cached_ptr, equal_binding)) {
                ++counters.sampler_skips;
                return;
            }
        }
        shader_resources_valid = false;
        stage.sampler_count = static_cast<std::uint32_t>(bindings.size());
        if (bindings.size() <= inline_sampler_cap) {
            std::copy(bindings.begin(), bindings.end(), stage.inline_samplers.begin());
        } else {
            stage.overflow_samplers.assign(bindings.begin(), bindings.end());
        }
        stage.samplers_valid = true;
        ++counters.sampler_binds;
        if (fragment)
            SDL_BindGPUFragmentSamplers(pass, 0, bindings.data(),
                                        static_cast<Uint32>(bindings.size()));
        else
            SDL_BindGPUVertexSamplers(pass, 0, bindings.data(),
                                      static_cast<Uint32>(bindings.size()));
    }

    void bind_storage(SDL_GPURenderPass* pass, bool fragment,
                      std::span<SDL_GPUBuffer* const> buffers) {
        Stage& stage = stages[fragment ? 1u : 0u];
        if (stage.storage_valid && stage.storage_count == buffers.size()) {
            SDL_GPUBuffer* const* cached_ptr =
                buffers.size() <= inline_storage_cap ? stage.inline_storage.data()
                                                     : stage.overflow_storage.data();
            if (std::equal(buffers.begin(), buffers.end(), cached_ptr)) {
                ++counters.storage_skips;
                return;
            }
        }
        shader_resources_valid = false;
        stage.storage_count = static_cast<std::uint32_t>(buffers.size());
        if (buffers.size() <= inline_storage_cap) {
            std::copy(buffers.begin(), buffers.end(), stage.inline_storage.begin());
        } else {
            stage.overflow_storage.assign(buffers.begin(), buffers.end());
        }
        stage.storage_valid = true;
        ++counters.storage_binds;
        if (fragment)
            SDL_BindGPUFragmentStorageBuffers(pass, 0, buffers.data(),
                                              static_cast<Uint32>(buffers.size()));
        else
            SDL_BindGPUVertexStorageBuffers(pass, 0, buffers.data(),
                                            static_cast<Uint32>(buffers.size()));
    }

    void bind_storage_textures(SDL_GPURenderPass* pass, bool fragment,
                               std::span<SDL_GPUTexture* const> textures) {
        if (textures.empty())
            return;
        Stage& stage = stages[fragment ? 1u : 0u];
        if (stage.storage_textures_valid && stage.storage_texture_count == textures.size()) {
            SDL_GPUTexture* const* cached_ptr = textures.size() <= inline_storage_texture_cap
                                                    ? stage.inline_storage_textures.data()
                                                    : stage.overflow_storage_textures.data();
            if (std::equal(textures.begin(), textures.end(), cached_ptr)) {
                ++counters.storage_texture_skips;
                return;
            }
        }
        shader_resources_valid = false;
        stage.storage_texture_count = static_cast<std::uint32_t>(textures.size());
        if (textures.size() <= inline_storage_texture_cap) {
            std::copy(textures.begin(), textures.end(), stage.inline_storage_textures.begin());
        } else {
            stage.overflow_storage_textures.assign(textures.begin(), textures.end());
        }
        stage.storage_textures_valid = true;
        ++counters.storage_texture_binds;
        if (fragment)
            SDL_BindGPUFragmentStorageTextures(pass, 0, textures.data(),
                                               static_cast<Uint32>(textures.size()));
        else
            SDL_BindGPUVertexStorageTextures(pass, 0, textures.data(),
                                             static_cast<Uint32>(textures.size()));
    }

    void bind_vertex_buffers(SDL_GPURenderPass* pass,
                             std::span<const SDL_GPUBufferBinding> bindings) {
        if (bindings.size() <= vertex_buffers.size() && vertex_buffer_count == bindings.size() &&
            std::equal(bindings.begin(), bindings.end(), vertex_buffers.begin(),
                       [](const SDL_GPUBufferBinding& a, const SDL_GPUBufferBinding& b) {
                           return a.buffer == b.buffer && a.offset == b.offset;
                       })) {
            ++counters.vb_skips;
            return;
        }
        ++counters.vb_binds;
        SDL_BindGPUVertexBuffers(pass, 0, bindings.data(), static_cast<Uint32>(bindings.size()));
        if (bindings.size() <= vertex_buffers.size()) {
            std::copy(bindings.begin(), bindings.end(), vertex_buffers.begin());
            vertex_buffer_count = static_cast<Uint32>(bindings.size());
        } else {
            vertex_buffer_count = 0;
        }
    }

    void bind_index_buffer(SDL_GPURenderPass* pass, SDL_GPUBuffer* buffer,
                           SDL_GPUIndexElementSize element_size) {
        if (index_buffer == buffer && index_element_size == element_size) {
            ++counters.ib_skips;
            return;
        }
        ++counters.ib_binds;
        const SDL_GPUBufferBinding binding{buffer, 0};
        SDL_BindGPUIndexBuffer(pass, &binding, element_size);
        index_buffer = buffer;
        index_element_size = element_size;
    }
};

template <typename ResolveSampled, typename ResolveStorage>
inline void bind_stage_textures(SDL_GPURenderPass* pass, const PinnedStageSlots& slots,
                                bool fragment, const char* what,
                                StageTextureBindingScratch& scratch, ResolveSampled resolve_sampled,
                                ResolveStorage resolve_storage,
                                SdlPassUniformCache* pass_cache = nullptr) {
    if (!slots.textures.empty()) {
        auto& bindings = scratch.sampled;
        resolve_stage_textures(slots, what, bindings, resolve_sampled);
        if (pass_cache) {
            pass_cache->bind_samplers(pass, fragment, bindings);
        } else if (fragment) {
            SDL_BindGPUFragmentSamplers(pass, 0, bindings.data(),
                                        static_cast<Uint32>(bindings.size()));
        } else {
            SDL_BindGPUVertexSamplers(pass, 0, bindings.data(),
                                      static_cast<Uint32>(bindings.size()));
        }
    }
    if (slots.storage_textures.empty())
        return;
    auto& bindings = scratch.storage;
    bindings.clear();
    bindings.reserve(slots.storage_textures.size());
    for (std::size_t slot = 0; slot < slots.storage_textures.size(); ++slot) {
        const std::string& name = slots.storage_textures[slot];
        SDL_GPUTexture* texture = resolve_storage(name, slot).texture;
        if (!texture) {
            gpu_error(
                (std::string(what) + " declares an unresolved storage texture '" + name + "'.")
                    .c_str());
        }
        bindings.push_back(texture);
    }
    if (pass_cache) {
        pass_cache->bind_storage_textures(pass, fragment, bindings);
        return;
    }
    if (fragment) {
        SDL_BindGPUFragmentStorageTextures(pass, 0, bindings.data(),
                                           static_cast<Uint32>(bindings.size()));
        return;
    }
    SDL_BindGPUVertexStorageTextures(pass, 0, bindings.data(),
                                     static_cast<Uint32>(bindings.size()));
}

template <typename Resolve>
inline void bind_stage_textures(SDL_GPURenderPass* pass, const PinnedStageSlots& slots,
                                bool fragment, const char* what, Resolve resolve,
                                SdlPassUniformCache* pass_cache = nullptr) {
    // Reuse capacity across draws on the render thread instead of heap-allocating
    // binding vectors per stage per draw.
    static thread_local StageTextureBindingScratch scratch;
    bind_stage_textures(pass, slots, fragment, what, scratch, resolve, resolve, pass_cache);
}

/**
 * The storage sibling of the shared `push_stage_uniforms` /
 * `bind_stage_textures` walks: the same order, the same by-name refusal
 * and the same slot index handed to the resolver, with the pointer list
 * living in a caller-owned scratch (`GpuState::storage_binding_scratch`)
 * instead of a vector allocated per non-empty stage per draw. Node-morph
 * and shadow stages carry different slot counts, so the scratch refills
 * to each stage's own list and only its capacity persists.
 */
template <typename Resolve>
inline void resolve_stage_storage(const PinnedStageSlots& slots, const char* what,
                                  std::vector<SDL_GPUBuffer*>& scratch, Resolve resolve) {
    scratch.clear();
    scratch.reserve(slots.storage.size());
    for (std::size_t slot = 0; slot < slots.storage.size(); ++slot) {
        const std::string& name = slots.storage[slot];
        SDL_GPUBuffer* buffer = resolve(name, slot);
        if (!buffer) {
            gpu_error((std::string(what) + " declares an unmapped storage buffer '" + name + "'.")
                          .c_str());
        }
        scratch.push_back(buffer);
    }
}

template <typename Resolve>
inline void bind_stage_storage(SDL_GPURenderPass* pass, const PinnedStageSlots& slots,
                               bool fragment, const char* what,
                               std::vector<SDL_GPUBuffer*>& scratch, Resolve resolve,
                               SdlPassUniformCache* pass_cache = nullptr) {
    if (slots.storage.empty())
        return;
    resolve_stage_storage(slots, what, scratch, resolve);
    if (pass_cache) {
        pass_cache->bind_storage(pass, fragment, scratch);
        return;
    }
    if (fragment) {
        SDL_BindGPUFragmentStorageBuffers(pass, 0, scratch.data(),
                                          static_cast<Uint32>(scratch.size()));
        return;
    }
    SDL_BindGPUVertexStorageBuffers(pass, 0, scratch.data(), static_cast<Uint32>(scratch.size()));
}

// Translate shared scene and UI blend tuples; the operation is always add.
inline SDL_GPUColorTargetBlendState blend_state_from(const BlendFactors& factors) {
    SDL_GPUColorTargetBlendState blend{};
    blend.enable_blend = true;
    blend.color_blend_op = SDL_GPU_BLENDOP_ADD;
    blend.alpha_blend_op = SDL_GPU_BLENDOP_ADD;
    blend.src_color_blendfactor = gpu_blend_factor(factors.src_color);
    blend.dst_color_blendfactor = gpu_blend_factor(factors.dst_color);
    blend.src_alpha_blendfactor = gpu_blend_factor(factors.src_alpha);
    blend.dst_alpha_blendfactor = gpu_blend_factor(factors.dst_alpha);
    return blend;
}

/** One block a stage's resolver named: its bytes, or none.
 * When `immutable_in_pass` is true, the caller guarantees bytes at `data` stay unchanged until `reset()`. */
struct PinnedStageBlock {
    const void* data = nullptr;
    std::size_t bytes = 0;
    bool immutable_in_pass = false;
};

/**
 * Push the uniform blocks a stage kept, in the sidecar's own slot order.
 *
 * The composed families differ only in which blocks they can name — the walk,
 * the slot index and the stage split are the same for all of them, which is
 * why the resolver is the parameter and a name it cannot map fails loudly
 * rather than pushing a neighbour's bytes. The walk hands the resolver the
 * slot index it is visiting, so a resolver that answers by cached row reads
 * it instead of counting calls.
 */
template <typename Resolve>
inline void push_stage_uniforms(SDL_GPUCommandBuffer* command, const PinnedStageSlots& slots,
                                bool fragment, const char* what, Resolve resolve,
                                SdlPassUniformCache* pass_uniforms = nullptr) {
    for (std::size_t slot = 0; slot < slots.uniforms.size(); ++slot) {
        const PinnedStageBlock block = resolve(slots.uniforms[slot], slot);
        if (!block.data) {
            gpu_error((std::string(what) + " declares an unmapped uniform block '" +
                       slots.uniforms[slot] + "'.")
                          .c_str());
        }
        if (pass_uniforms) {
            if (block.immutable_in_pass) {
                pass_uniforms->push_immutable(command, fragment, static_cast<Uint32>(slot),
                                              block.data, static_cast<Uint32>(block.bytes));
            } else {
                pass_uniforms->push(command, fragment, static_cast<Uint32>(slot), block.data,
                                    static_cast<Uint32>(block.bytes));
            }
            continue;
        }
        if (fragment) {
            SdlGpuWriteDevice{}.write_fragment_uniform(
                command, static_cast<Uint32>(slot), block.data, static_cast<Uint32>(block.bytes));
            continue;
        }
        SdlGpuWriteDevice{}.write_vertex_uniform(command, static_cast<Uint32>(slot), block.data,
                                                 static_cast<Uint32>(block.bytes));
    }
}

/** Push `bytes` at `slot`, or nothing when the stage kept no such block. */
inline void push_stage_uniform(SDL_GPUCommandBuffer* command, int slot, const void* data,
                               std::size_t bytes) {
    if (slot < 0)
        return;
    SdlGpuWriteDevice{}.write_fragment_uniform(command, static_cast<Uint32>(slot), data,
                                               static_cast<Uint32>(bytes));
}

/** The vertex-stage twin of `push_stage_uniform`. */
inline void push_vertex_stage_uniform(SDL_GPUCommandBuffer* command, int slot, const void* data,
                                      std::size_t bytes) {
    if (slot < 0)
        return;
    SdlGpuWriteDevice{}.write_vertex_uniform(command, static_cast<Uint32>(slot), data,
                                             static_cast<Uint32>(bytes));
}

/** A device for the offline compiler's DXIL, SPIR-V or MSL stages. Its SPIR-V
 *  is version 1.3, Tint's minimum, which a Vulkan 1.1 instance consumes; SDL's
 *  default instance requests 1.0. The other backends ignore the Vulkan options. */
inline SDL_GPUDevice*
create_compiled_shader_device(bool debug,
                              std::optional<bool> prefer_d3d12_override = std::nullopt) {
    SDL_GPUVulkanOptions vulkan{};
    vulkan.vulkan_api_version = (1u << 22) | (1u << 12); // VK_MAKE_API_VERSION(0, 1, 1, 0)
    const auto properties = SDL_CreateProperties();
    SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_SHADERS_DXIL_BOOLEAN, true);
    SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_SHADERS_SPIRV_BOOLEAN, true);
    SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_SHADERS_MSL_BOOLEAN, true);
    SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_DEBUGMODE_BOOLEAN, debug);
    SDL_SetPointerProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_VULKAN_OPTIONS_POINTER, &vulkan);
#if defined(_WIN32)
    // Prefer Direct3D 12 on Windows when no driver override is set, avoiding
    // unnecessary backend probing before SDL selects D3D12. Fall back to the
    // default property set if Direct3D 12 creation fails.
    const bool prefer_d3d12 =
        prefer_d3d12_override.value_or(environment_variable("SDL_GPU_DRIVER").empty());
    if (prefer_d3d12) {
        SDL_SetStringProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_NAME_STRING, "direct3d12");
    }
#else
    static_cast<void>(prefer_d3d12_override);
#endif
    SDL_GPUDevice* device = SDL_CreateGPUDeviceWithProperties(properties);
#if defined(_WIN32)
    if (!device && prefer_d3d12) {
        SDL_ClearProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_NAME_STRING);
        device = SDL_CreateGPUDeviceWithProperties(properties);
    }
#endif
    SDL_DestroyProperties(properties);
    return device;
}

inline void create_sdl_gpu_device(const EngineOptions& engine_options, const DeviceOptions& options,
                                  SdlGpuDevice& state) {
    SDL_InitFlags init_flags = SDL_INIT_VIDEO | SDL_INIT_EVENTS;
#if BBLITE_HAS_GAMEPAD
    init_flags |= SDL_INIT_GAMEPAD;
#endif
    if (!initialize_run_sdl(init_flags))
        gpu_error("SDL_Init");
    state.sdl_initialized = true;
    state.window = acquire_run_window(
        engine_options, options.hidden_test_pass ? SDL_WINDOW_RESIZABLE | SDL_WINDOW_NOT_FOCUSABLE
                                                 : SDL_WINDOW_RESIZABLE);
    if (!state.window)
        gpu_error("SDL_CreateWindow");
#if defined(__ANDROID__)
    // Prefer helper invocations for discard, retaining derivatives at masked
    // edges. The Vulkan 1.1 fallback device does not enable this feature.
    VkPhysicalDeviceVulkan13Features features{};
    features.sType = VK_STRUCTURE_TYPE_PHYSICAL_DEVICE_VULKAN_1_3_FEATURES;
    features.shaderDemoteToHelperInvocation = VK_TRUE;
    SDL_GPUVulkanOptions vulkan{};
    vulkan.vulkan_api_version = VK_API_VERSION_1_3;
    vulkan.feature_list = &features;
    const auto properties = SDL_CreateProperties();
    SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_SHADERS_SPIRV_BOOLEAN, true);
    SDL_SetBooleanProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_DEBUGMODE_BOOLEAN,
                           options.gpu_debug);
    SDL_SetPointerProperty(properties, SDL_PROP_GPU_DEVICE_CREATE_VULKAN_OPTIONS_POINTER, &vulkan);
    state.device = SDL_CreateGPUDeviceWithProperties(properties);
    SDL_DestroyProperties(properties);
    if (state.device)
        SDL_SetBooleanProperty(SDL_GetGPUDeviceProperties(state.device), "bblite.shader.demote",
                               true);
#endif
    if (!state.device)
        state.device = create_compiled_shader_device(options.gpu_debug);
    if (!state.device)
        gpu_error("SDL_CreateGPUDevice");
    configure_sdl_canvas_window(state.device, state.window);
    if (!SDL_ClaimWindowForGPUDevice(state.device, state.window)) {
        gpu_error("SDL_ClaimWindowForGPUDevice");
    }
    state.window_claimed = true;
    state.swapchain_format = SDL_GetGPUSwapchainTextureFormat(state.device, state.window);
    if (options.immediate_present &&
        SDL_WindowSupportsGPUPresentMode(state.device, state.window,
                                         SDL_GPU_PRESENTMODE_IMMEDIATE)) {
        if (!SDL_SetGPUSwapchainParameters(state.device, state.window,
                                           SDL_GPU_SWAPCHAINCOMPOSITION_SDR,
                                           SDL_GPU_PRESENTMODE_IMMEDIATE)) {
            gpu_error("SDL_SetGPUSwapchainParameters");
        }
    }
    if (!SDL_SetGPUAllowedFramesInFlight(state.device, 3)) {
        gpu_error("SDL_SetGPUAllowedFramesInFlight");
    }
}

inline OwnedSdlShader
load_shader(SDL_GPUDevice* device, const char* base_name, SDL_GPUShaderStage stage,
            std::uint32_t samplers, std::uint32_t uniform_buffers,
            const char* entrypoint_override = nullptr, std::uint32_t storage_buffers = 0,
            // A texture read without a sampler. SDL packs these after the
            // sampler pairs in the same register space, which is why the count
            // belongs to the shader rather than to the bind call.
            std::uint32_t storage_textures = 0, const PinnedStageSlots* reflected = nullptr) {
    const SDL_GPUShaderFormat supported = SDL_GetGPUShaderFormats(device);
    SDL_GPUShaderFormat format = SDL_GPU_SHADERFORMAT_INVALID;
    const char* extension = nullptr;
    const char* entrypoint = nullptr;
    if (supported & SDL_GPU_SHADERFORMAT_DXIL) {
        format = SDL_GPU_SHADERFORMAT_DXIL;
        extension = ".dxil";
        entrypoint = "main";
    } else if (supported & SDL_GPU_SHADERFORMAT_SPIRV) {
        format = SDL_GPU_SHADERFORMAT_SPIRV;
        extension = stage == SDL_GPU_SHADERSTAGE_FRAGMENT &&
                            SDL_GetBooleanProperty(SDL_GetGPUDeviceProperties(device),
                                                   "bblite.shader.demote", false)
                        ? ".demote.spv"
                        : ".spv";
        entrypoint = "main";
    } else if (supported & SDL_GPU_SHADERFORMAT_MSL) {
        format = SDL_GPU_SHADERFORMAT_MSL;
        extension = ".msl";
        entrypoint = "main0";
    } else {
        throw std::runtime_error("SDL_GPU backend has no supported bblitec shader format.");
    }
    if (entrypoint_override && format != SDL_GPU_SHADERFORMAT_MSL) {
        entrypoint = entrypoint_override;
    }
    std::vector<std::uint8_t> code =
        read_binary_file(gpu_shader_path(std::string(base_name) + extension));
    std::optional<std::vector<Uint32>> inputs;
    const bool compact_inputs =
        format == SDL_GPU_SHADERFORMAT_SPIRV && stage == SDL_GPU_SHADERSTAGE_VERTEX;
    if (compact_inputs) {
        inputs =
            reflected ? reflected->spirv_inputs : read_pinned_stage_slots(base_name).spirv_inputs;
        if (!inputs)
            throw std::runtime_error("SPIR-V shader has no compiled vertex layout: " +
                                     std::string(base_name));
    }
    SDL_GPUShaderCreateInfo info{};
    info.code_size = code.size();
    info.code = code.data();
    info.entrypoint = entrypoint;
    info.format = format;
    info.stage = stage;
    info.num_samplers = samplers;
    info.num_uniform_buffers = uniform_buffers;
    info.num_storage_buffers = storage_buffers;
    info.num_storage_textures = storage_textures;
    SDL_GPUShader* shader = SDL_CreateGPUShader(device, &info);
    if (!shader) {
        throw std::runtime_error(std::string("SDL_CreateGPUShader ") + base_name + extension +
                                 " (" + entrypoint + "): " + SDL_GetError());
    }
    return OwnedSdlShader{shader, {device, std::move(inputs)}};
}

/**
 * A stage created entirely from its sidecar: the entry point the module
 * declared, and the uniform, texture and storage counts the compiled stage
 * kept. Nothing about the stage is restated here, so a module the pin
 * reshapes reaches the device as the pin wrote it.
 */
inline OwnedSdlShader load_shader(SDL_GPUDevice* device, const std::string& stem,
                                  SDL_GPUShaderStage stage, const PinnedStageSlots& slots) {
    if (slots.entry_point.empty()) {
        throw std::runtime_error("Shader stage " + stem + ".slots names no entry point.");
    }
    return load_shader(device, stem.c_str(), stage,
                       static_cast<std::uint32_t>(slots.textures.size()),
                       static_cast<std::uint32_t>(slots.uniforms.size()), slots.entry_point.c_str(),
                       static_cast<std::uint32_t>(slots.storage.size()),
                       static_cast<std::uint32_t>(slots.storage_textures.size()), &slots);
}

/** A compiled stage and the sidecar it was created from. */
struct PinnedStage {
    OwnedSdlShader shader;
    PinnedStageSlots slots;
};

/** Read a stage's sidecar and create the stage from it. */
inline PinnedStage load_pinned_stage(SDL_GPUDevice* device, const std::string& stem,
                                     SDL_GPUShaderStage stage) {
    PinnedStageSlots slots = read_pinned_stage_slots(stem);
    OwnedSdlShader shader = load_shader(device, stem, stage, slots);
    return {std::move(shader), std::move(slots)};
}

/** A texture write recorded in a caller's copy pass, retaining its transfer through submission. */
struct SdlCopyTextureDestination final : GpuObject {
    SDL_GPUDevice* device;
    SDL_GPUCopyPass* pass;
    SDL_GPUTextureRegion target;
    std::vector<OwnedSdlTransfer>& transfers;
    Uint32 pixels_per_row, rows_per_layer;
    std::size_t flip_row_bytes;
    SdlCopyTextureDestination(SDL_GPUDevice* owner, SDL_GPUCopyPass* command,
                              const SDL_GPUTextureRegion& destination,
                              std::vector<OwnedSdlTransfer>& leases, Uint32 pixels = 0,
                              Uint32 rows = 0, std::size_t flipped_row = 0)
        : device(owner), pass(command), target(destination), transfers(leases),
          pixels_per_row(pixels), rows_per_layer(rows), flip_row_bytes(flipped_row) {}
    const void* device_identity() const override { return device; }
    void write_texture_bytes(std::span<const std::uint8_t> bytes,
                             const GpuTextureWriteLayout& layout,
                             const GpuWriteExtent& extent) override {
        if (!pass || !target.texture)
            throw std::runtime_error("SDL texture write has no copy destination.");
        if (flip_row_bytes && (layout.offset != 0 || extent.height > bytes.size() / flip_row_bytes))
            throw std::runtime_error("SDL flipped image exceeds its source bytes.");
        SDL_GPUTransferBufferCreateInfo info{};
        info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
        info.size = gpu_u32(bytes.size());
        OwnedSdlTransfer transfer{SDL_CreateGPUTransferBuffer(device, &info), {device}};
        if (!transfer)
            gpu_error("SDL_CreateGPUTransferBuffer texture batch");
        void* mapped = SDL_MapGPUTransferBuffer(device, transfer.get(), false);
        if (!mapped)
            gpu_error("SDL_MapGPUTransferBuffer texture batch");
        if (flip_row_bytes) {
            for (std::size_t row = 0; row < extent.height; ++row)
                std::memcpy(static_cast<std::uint8_t*>(mapped) + row * flip_row_bytes,
                            bytes.data() + (extent.height - row - 1) * flip_row_bytes,
                            flip_row_bytes);
        } else {
            std::memcpy(mapped, bytes.data(), bytes.size());
        }
        SDL_UnmapGPUTransferBuffer(device, transfer.get());
        const SDL_GPUTextureTransferInfo source{
            transfer.get(), gpu_u32(layout.offset), pixels_per_row ? pixels_per_row : extent.width,
            rows_per_layer ? rows_per_layer : layout.rows_per_image.value_or(extent.height)};
        auto destination = target;
        destination.w = extent.width;
        destination.h = extent.height;
        destination.d = extent.depth_or_array_layers;
        SDL_UploadToGPUTexture(pass, &source, &destination, false);
        transfers.push_back(std::move(transfer));
    }
};

inline void upload_2d_texture_into(SDL_GPUDevice* device, SDL_GPUTexture* texture,
                                   const void* bytes, std::size_t byte_size, std::uint32_t width,
                                   std::uint32_t height, const char*,
                                   std::uint32_t mip_levels = 1) {
    if (!bytes && byte_size)
        throw std::runtime_error("SDL texture write has no source bytes.");
    SdlTextureDestination destination{device, texture, mip_levels};
    SdlGpuWriteDevice{device}.write_texture(
        destination, {static_cast<const std::uint8_t*>(bytes), byte_size}, {}, {width, height, 1});
}

/**
 * What the storage-buffer creates and writes of one profiled interval cost, as
 * `[cpu][frame0-thin-sync]` reports them under `BBLITE_CPU_PROFILE=1`.
 */
struct SdlStorageWriteProfile {
    /** Intervals billed. */
    std::uint32_t calls = 0;
    /** `SDL_CreateGPUBuffer` calls and their time. */
    std::uint32_t create_count = 0;
    double create_ms = 0.0;
    /** Staging of the created buffers' first contents. */
    double fill_ms = 0.0;
    /** `queue.writeBuffer` calls, their source bytes and their staging time. */
    std::uint32_t write_count = 0;
    std::uint64_t write_bytes = 0;
    double write_ms = 0.0;
    /** Bytes added to the frame's upload, and the writes that added none (folded). */
    std::uint64_t staged_bytes = 0;
    std::uint32_t folded_count = 0;
    /** Bytes of zero fill actually written. */
    std::uint64_t zeroed_bytes = 0;
};

/** The profile this thread's storage-buffer transport bills; null outside a profiled interval. */
inline SdlStorageWriteProfile*& active_sdl_storage_write_profile() noexcept {
    static thread_local SdlStorageWriteProfile* profile = nullptr;
    return profile;
}

/**
 * Collect small buffer creates and rewrites into one SDL_GPU copy pass.
 *
 * Dynamic scenes can add or animate hundreds of independent meshes in one
 * callback. Submitting one command buffer per vertex/index buffer turns that
 * portable operation into a multi-second frame on some drivers. The browser
 * queues the same writes before one queue submission; this batch gives the
 * SDL backend the same command-boundary shape without changing scene data.
 */
class GpuBufferUploadBatch : public SdlGpuWriteDevice {
public:
    explicit GpuBufferUploadBatch(SDL_GPUDevice* owner) : SdlGpuWriteDevice(owner) {}

    GpuBufferUploadBatch(const GpuBufferUploadBatch&) = delete;
    GpuBufferUploadBatch& operator=(const GpuBufferUploadBatch&) = delete;

    // The transfer buffer persists across submits, so a batch that
    // outlives its frame loop stops paying a create/release per frame;
    // SDL defers the actual release past any submit still reading it.
    ~GpuBufferUploadBatch() override {
        if (transfer_) {
            SDL_ReleaseGPUTransferBuffer(device, transfer_);
        }
    }

    SDL_GPUBuffer* upload(SDL_GPUBufferUsageFlags usage, const void* data, std::size_t size) {
        SDL_GPUBufferCreateInfo buffer_info{};
        buffer_info.usage = usage;
        buffer_info.size = gpu_u32(size);
        OwnedSdlBuffer buffer{SDL_CreateGPUBuffer(device, &buffer_info), {device}};
        if (!buffer)
            gpu_error("SDL_CreateGPUBuffer");
        write_buffer(buffer.get(), 0, data, size, false, size);
        return buffer.release();
    }

    /**
     * Create a buffer and reserve staging storage for the caller to fill directly.
     * `out_staging` is valid until the batch is recorded.
     */
    SDL_GPUBuffer* upload_uninitialized(SDL_GPUBufferUsageFlags usage, std::size_t size,
                                        void*& out_staging) {
        SDL_GPUBufferCreateInfo buffer_info{};
        buffer_info.usage = usage;
        buffer_info.size = gpu_u32(size);
        OwnedSdlBuffer buffer{SDL_CreateGPUBuffer(device, &buffer_info), {device}};
        if (!buffer)
            gpu_error("SDL_CreateGPUBuffer");
        out_staging = stage_uninitialized(buffer.get(), 0u, size, false);
        return buffer.release();
    }

    void update(SDL_GPUBuffer* buffer, const void* data, std::size_t size) {
        write_buffer(buffer, 0u, data, size, true);
    }

    /**
     * Reserve whole-buffer cycled staging storage for the caller to fill directly.
     * The returned pointer is valid until the batch is recorded.
     */
    void* update_uninitialized(SDL_GPUBuffer* buffer, std::size_t size) {
        return stage_uninitialized(buffer, 0u, size, true);
    }

    /** Reserve non-cycling subrange staging storage (preserves bytes outside the range). */
    void* update_uninitialized(SDL_GPUBuffer* buffer, std::size_t destination_offset,
                               std::size_t size) {
        return stage_uninitialized(buffer, destination_offset, size, false);
    }

    void update(SDL_GPUBuffer* buffer, std::size_t destination_offset, const void* data,
                std::size_t size) {
        // A region rewrite must preserve bytes outside the destination. A
        // cycled backing store has no such contents, so only the legacy
        // whole-buffer arm above may request cycling.
        write_buffer(buffer, destination_offset, data, size, false);
    }

    /**
     * A new buffer's first contents: `initial`, then zeros to `size`, as WebGPU clears a new
     * buffer. The zeros are owed until the next staging: a write folded into this upload, as
     * `queue.writeBuffer` right after `createBuffer` is, zeroes only the bytes it leaves.
     */
    void fill_new_buffer(SDL_GPUBuffer* buffer, std::size_t size,
                         std::span<const std::uint8_t> initial) {
        if (!buffer || initial.size() > size)
            throw std::runtime_error("SDL buffer fill has no resource or exceeds its size.");
        gpu_u32(size);
        if (size == 0)
            return;
        std::uint8_t* const destination = stage_upload(buffer, 0u, size, false);
        if (!initial.empty())
            std::memcpy(destination, initial.data(), initial.size());
        owed_zero_ = {initial.size(), size};
    }

    /**
     * Tightly packed RGBA8 rows into a texture's base level, uploaded in the
     * same copy pass as the batch's buffers (`queue.writeTexture`).
     */
    void upload_texture_region(SDL_GPUTexture* texture, std::uint32_t x, std::uint32_t y,
                               std::uint32_t width, std::uint32_t height,
                               std::span<const std::uint8_t> texels) {
        if (!texture || texels.size() != static_cast<std::size_t>(width) * height * 4u)
            throw std::runtime_error("SDL texture write has no resource or matching texels.");
        const Staged staged = reserve(texels.size(), texture_alignment);
        std::memcpy(staged.bytes, texels.data(), texels.size());
        texture_uploads_.push_back({texture, staged.offset, x, y, width, height, false});
    }

    /**
     * Whole 2D base-level texture rewrite (any pixel format, tightly packed rows),
     * uploaded in the same copy pass as the batch's buffers.
     */
    void update_texture_2d(SDL_GPUTexture* texture, const void* data, std::size_t byte_size,
                           std::uint32_t width, std::uint32_t height, bool cycle = true) {
        if (!texture || (!data && byte_size))
            throw std::runtime_error("SDL texture write has no resource or source bytes.");
        if (byte_size == 0 || width == 0 || height == 0)
            return;
        const Staged staged = reserve(byte_size, texture_alignment);
        std::memcpy(staged.bytes, data, byte_size);
        texture_uploads_.push_back({texture, staged.offset, 0, 0, width, height, cycle});
    }

    // The queue's `submit(commandBuffers)` stays visible beside the batch's own.
    using SdlGpuWriteDevice::submit;
    std::size_t pending_bytes() const noexcept { return bytes_size_; }
    /** Writes folded into an upload already staged, and zero-fill bytes written, since creation. */
    std::uint64_t folded_writes() const noexcept { return folded_writes_; }
    std::uint64_t zeroed_bytes() const noexcept { return zeroed_bytes_; }
    void submit() {
        if (uploads_.empty() && texture_uploads_.empty())
            return;
        SdlGpuCommand command{SDL_AcquireGPUCommandBuffer(device)};
        if (!command)
            gpu_error("SDL_AcquireGPUCommandBuffer buffer batch");
        record(command);
        if (!command.submit())
            gpu_error("SDL_SubmitGPUCommandBuffer buffer batch");
    }

    /**
     * Create the transfer buffer ahead of the first staged write, at the capacity a trim keeps:
     * the batch of a run stages its frames into it instead of regrowing it from the initial one.
     */
    void prewarm() {
        transfer_floor_ = trim_floor;
        ensure_transfer(0);
    }

    /** Record into the caller's command, leaving submission to the frame owner. */
    void record(SDL_GPUCommandBuffer* command) {
        if (uploads_.empty() && texture_uploads_.empty())
            return;
        settle_zero_fill();
        ensure_transfer(bytes_size_);
        // Cycling hands back a fresh backing store when the previous
        // submit still reads the kept transfer buffer, which is what
        // makes reuse across submits safe.
        auto* const mapped =
            static_cast<std::uint8_t*>(SDL_MapGPUTransferBuffer(device, transfer_, true));
        if (!mapped)
            gpu_error("SDL_MapGPUTransferBuffer buffer batch");
        for (const StagingChunk& chunk : chunks_) {
            if (chunk.used > 0)
                std::memcpy(mapped + chunk.transfer_offset, chunk.bytes.get(), chunk.used);
        }
        SDL_UnmapGPUTransferBuffer(device, transfer_);

        SdlCopyPass copy{SDL_BeginGPUCopyPass(command)};
        if (!copy)
            gpu_error("SDL_BeginGPUCopyPass buffer batch");
        for (const StagedUpload& upload : uploads_) {
            const SDL_GPUTransferBufferLocation source{
                transfer_,
                static_cast<Uint32>(upload.offset),
            };
            const SDL_GPUBufferRegion destination{
                upload.buffer,
                static_cast<Uint32>(upload.destination_offset),
                static_cast<Uint32>(upload.size),
            };
            SDL_UploadToGPUBuffer(copy, &source, &destination, upload.cycle);
        }
        for (const StagedTextureUpload& upload : texture_uploads_) {
            const SDL_GPUTextureTransferInfo source{transfer_, gpu_u32(upload.offset), upload.width,
                                                    upload.height};
            const SDL_GPUTextureRegion destination{
                upload.texture, 0, 0, upload.x, upload.y, 0, upload.width, upload.height, 1};
            SDL_UploadToGPUTexture(copy, &source, &destination, upload.cycle);
        }
        copy.end();
        // Empty once recorded: submitting first submits the staged writes, which may be these.
        uploads_.clear();
        texture_uploads_.clear();
        const std::size_t used = std::exchange(bytes_size_, std::size_t{0});
        recycle_staging();
        trim_idle_capacity(used);
    }

    /** Drops the staged writes to a buffer being released: nothing can read them. */
    void discard(const SDL_GPUBuffer* buffer) noexcept {
        if (!uploads_.empty() && uploads_.back().buffer == buffer)
            owed_zero_ = {};
        std::erase_if(uploads_,
                      [buffer](const StagedUpload& upload) { return upload.buffer == buffer; });
    }

    /** Drops the staged writes to a texture being released: nothing can read them. */
    void discard(const SDL_GPUTexture* texture) noexcept {
        std::erase_if(texture_uploads_, [texture](const StagedTextureUpload& upload) {
            return upload.texture == texture;
        });
    }

private:
    /**
     * Returns the staging and the transfer buffer a burst grew past `trim_floor`, once
     * `trim_after_records` records in a row each used at most a quarter of them: a first frame
     * staging a scene's whole instance data must not pin that much memory for the run. Both
     * regrow on demand, the transfer buffer from its floor; capacity at the floor stays.
     */
    void trim_idle_capacity(std::size_t used) {
        const bool staging_grown = bytes_capacity_ > trim_floor;
        const bool transfer_grown = transfer_capacity_ > trim_floor;
        const std::size_t capacity = std::max(staging_grown ? bytes_capacity_ : std::size_t{0},
                                              transfer_grown ? transfer_capacity_ : std::size_t{0});
        if (capacity == 0 || used > capacity / 4u) {
            idle_records_ = 0;
            return;
        }
        if (++idle_records_ < trim_after_records)
            return;
        idle_records_ = 0;
        if (staging_grown) {
            chunks_.clear();
            bytes_capacity_ = 0;
        }
        if (transfer_grown) {
            // SDL defers the release past the copy pass just recorded from it.
            SDL_ReleaseGPUTransferBuffer(device, std::exchange(transfer_, nullptr));
            transfer_capacity_ = 0;
        }
    }

    /**
     * The kept transfer buffer, holding `size` bytes and never below the batch's floor. Releasing
     * it releases every backing store SDL cycled it through, so a growth at least doubles it.
     */
    void ensure_transfer(std::size_t size) {
        const std::size_t required = std::max(size, transfer_floor_);
        if (transfer_ && transfer_capacity_ >= required)
            return;
        const std::size_t grown =
            std::min<std::size_t>(transfer_capacity_ * 2u, std::numeric_limits<Uint32>::max());
        const std::size_t next_capacity = std::max(required, grown);
        if (transfer_) {
            SDL_ReleaseGPUTransferBuffer(device, std::exchange(transfer_, nullptr));
            transfer_capacity_ = 0;
        }
        SDL_GPUTransferBufferCreateInfo transfer_info{};
        transfer_info.usage = SDL_GPU_TRANSFERBUFFERUSAGE_UPLOAD;
        transfer_info.size = gpu_u32(next_capacity);
        transfer_ = SDL_CreateGPUTransferBuffer(device, &transfer_info);
        if (!transfer_) {
            gpu_error("SDL_CreateGPUTransferBuffer buffer batch");
        }
        transfer_capacity_ = next_capacity;
    }

    struct Destination final : GpuObject {
        GpuBufferUploadBatch& batch;
        SDL_GPUBuffer* buffer;
        bool cycle;
        std::optional<std::size_t> capacity;
        Destination(GpuBufferUploadBatch& owner, SDL_GPUBuffer* value, bool reuse,
                    std::optional<std::size_t> extent)
            : batch(owner), buffer(value), cycle(reuse), capacity(extent) {}
        const void* device_identity() const override { return batch.device; }
        std::optional<std::size_t> buffer_capacity() const override { return capacity; }
        void write_buffer_bytes(std::size_t offset, std::span<const std::uint8_t> bytes) override {
            batch.stage(buffer, offset, bytes.data(), bytes.size(), cycle);
        }
    };
    void write_buffer(SDL_GPUBuffer* buffer, std::size_t offset, const void* data, std::size_t size,
                      bool cycle, std::optional<std::size_t> capacity = {}) {
        if (!buffer || (!data && size))
            throw std::runtime_error("SDL buffer write has no resource or source bytes.");
        gpu_u32(offset);
        gpu_u32(size);
        if (size > std::numeric_limits<Uint32>::max() - offset)
            throw std::runtime_error("SDL buffer write exceeds the native API size range.");
        Destination destination{*this, buffer, cycle, capacity};
        GpuDevice::write_buffer(destination, offset,
                                {static_cast<const std::uint8_t*>(data), size});
    }

    /** Reserve staging storage for a buffer upload, valid until the batch is recorded. */
    void* stage_uninitialized(SDL_GPUBuffer* buffer, std::size_t destination_offset,
                              std::size_t size, bool cycle) {
        if (!buffer)
            throw std::runtime_error("SDL buffer write has no resource.");
        gpu_u32(destination_offset);
        gpu_u32(size);
        if (size > std::numeric_limits<Uint32>::max() - destination_offset)
            throw std::runtime_error("SDL buffer write exceeds the native API size range.");
        if (size == 0)
            return nullptr;
        // A write inside the range the latest staged upload already gives this buffer replaces
        // those bytes where they are staged: a buffer created zero-filled and then written, as
        // `createBuffer` followed by `queue.writeBuffer` is, uploads once.
        if (!uploads_.empty()) {
            const StagedUpload& latest = uploads_.back();
            if (latest.buffer == buffer && (latest.cycle || !cycle) &&
                destination_offset >= latest.destination_offset) {
                const std::size_t skipped = destination_offset - latest.destination_offset;
                if (skipped <= latest.size && size <= latest.size - skipped) {
                    ++folded_writes_;
                    settle_zero_fill(skipped, skipped + size);
                    return latest.bytes + skipped;
                }
            }
        }
        return stage_upload(buffer, destination_offset, size, cycle);
    }

    /** A new staged upload of `size` bytes, which the caller fills. */
    std::uint8_t* stage_upload(SDL_GPUBuffer* buffer, std::size_t destination_offset,
                               std::size_t size, bool cycle) {
        const Staged staged = reserve(size, 4);
        uploads_.push_back(StagedUpload{
            .buffer = buffer,
            .bytes = staged.bytes,
            .offset = staged.offset,
            .destination_offset = destination_offset,
            .size = size,
            .cycle = cycle,
        });
        return staged.bytes;
    }

    void stage(SDL_GPUBuffer* buffer, std::size_t destination_offset, const void* data,
               std::size_t size, bool cycle) {
        if (void* dst = stage_uninitialized(buffer, destination_offset, size, cycle))
            std::memcpy(dst, data, size);
    }

    /**
     * Writes the zeros the latest upload still owes (`fill_new_buffer`), but for the range
     * `[written_begin, written_end)` of it that the caller overwrites.
     */
    void settle_zero_fill(std::size_t written_begin = 0, std::size_t written_end = 0) {
        if (owed_zero_.begin >= owed_zero_.end)
            return;
        const OwedZeroFill owed = std::exchange(owed_zero_, {});
        std::uint8_t* const bytes = uploads_.back().bytes;
        const auto zero = [&](std::size_t begin, std::size_t end) {
            if (end > begin) {
                std::memset(bytes + begin, 0, end - begin);
                zeroed_bytes_ += end - begin;
            }
        };
        zero(owed.begin, std::clamp(written_begin, owed.begin, owed.end));
        zero(std::clamp(written_end, owed.begin, owed.end), owed.end);
    }

    /** Staged bytes and their offset in the transfer buffer. */
    struct Staged {
        std::size_t offset = 0;
        std::uint8_t* bytes = nullptr;
    };

    /** Room for `size` staged bytes at an `alignment` offset of the transfer buffer. */
    Staged reserve(std::size_t size, std::size_t alignment) {
        // Any staging but a fold ends the latest upload's claim on its owed zeros.
        settle_zero_fill();
        if (!chunks_.empty()) {
            StagingChunk& tail = chunks_.back();
            const std::size_t start = (tail.used + alignment - 1) & ~(alignment - 1);
            if (start <= tail.capacity && size <= tail.capacity - start) {
                const std::size_t offset = tail.transfer_offset + start;
                bytes_size_ = gpu_u32(offset + size);
                tail.used = start + size;
                return {offset, tail.bytes.get() + start};
            }
        }
        // Staging the tail cannot hold opens a block as large as everything staged so far, so
        // the capacity doubles like a vector's while the bytes already staged stay where they
        // are: a first frame staging a scene's whole instance data would otherwise copy them
        // again at every growth. Blocks are allocated without the value-initialization a
        // container would run: every staged byte is overwritten in full.
        const std::size_t offset =
            (bytes_size_ + texture_alignment - 1) & ~(texture_alignment - 1);
        const std::size_t required = gpu_u32(offset + size);
        add_chunk(std::max({size, bytes_capacity_, minimum_chunk}), offset);
        chunks_.back().used = size;
        bytes_size_ = required;
        return {offset, chunks_.back().bytes.get()};
    }

    void add_chunk(std::size_t capacity, std::size_t transfer_offset) {
        chunks_.push_back(StagingChunk{
            .bytes = std::make_unique_for_overwrite<std::uint8_t[]>(capacity),
            .capacity = capacity,
            .used = 0,
            .transfer_offset = transfer_offset,
        });
        bytes_capacity_ += capacity;
    }

    /** Empties the staging for the next record, as one block when a burst left several. */
    void recycle_staging() {
        if (chunks_.size() == 1) {
            chunks_.front().used = 0;
            chunks_.front().transfer_offset = 0;
        } else if (!chunks_.empty()) {
            const std::size_t capacity = std::exchange(bytes_capacity_, std::size_t{0});
            chunks_.clear();
            add_chunk(capacity, 0);
        }
    }

    struct StagedTextureUpload {
        SDL_GPUTexture* texture = nullptr;
        std::size_t offset = 0;
        std::uint32_t x = 0;
        std::uint32_t y = 0;
        std::uint32_t width = 0;
        std::uint32_t height = 0;
        bool cycle = false;
    };

    struct StagedUpload {
        SDL_GPUBuffer* buffer = nullptr;
        // Where the upload's bytes are staged, and their offset in the transfer buffer.
        std::uint8_t* bytes = nullptr;
        std::size_t offset = 0;
        std::size_t destination_offset = 0;
        std::size_t size = 0;
        bool cycle = false;
    };

    // Kept across submits and grown when a frame stages more; released by
    // the destructor.
    SDL_GPUTransferBuffer* transfer_ = nullptr;
    std::size_t transfer_capacity_ = 0;
    // The capacity the transfer buffer is created at and never falls below: the initial one,
    // or `trim_floor` once prewarmed.
    static constexpr std::size_t initial_transfer_capacity = 65536;
    std::size_t transfer_floor_ = initial_transfer_capacity;
    std::vector<StagedUpload> uploads_;
    std::vector<StagedTextureUpload> texture_uploads_;
    /** One block of staged bytes. Blocks never move, so staged bytes keep their address. */
    struct StagingChunk {
        std::unique_ptr<std::uint8_t[]> bytes;
        std::size_t capacity = 0;
        // The bytes staged in the block, and its first byte's offset in the transfer buffer.
        std::size_t used = 0;
        std::size_t transfer_offset = 0;
    };
    /** A range of the latest upload's bytes that reads zero but is not written yet. */
    struct OwedZeroFill {
        std::size_t begin = 0;
        std::size_t end = 0;
    };
    // The placement alignment a texture copy source keeps on every driver; a block starts on
    // it, so an offset aligned within a block is aligned in the transfer buffer.
    static constexpr std::size_t texture_alignment = 512;
    static constexpr std::size_t minimum_chunk = 65536;
    // The staged bytes of one submit (`reserve`), reused across submits like the transfer
    // buffer: the transfer bytes they span, and the blocks' capacity.
    std::vector<StagingChunk> chunks_;
    std::size_t bytes_size_ = 0;
    std::size_t bytes_capacity_ = 0;
    OwedZeroFill owed_zero_;
    std::uint64_t folded_writes_ = 0;
    std::uint64_t zeroed_bytes_ = 0;
    // Capacity at or below the floor is kept however little of it a record uses.
    static constexpr std::size_t trim_floor = std::size_t{1} << 20u;
    static constexpr std::uint32_t trim_after_records = 64;
    std::uint32_t idle_records_ = 0;
};

/** Stages the storage-buffer writes on `batch`'s device into it (`SdlStagedWrites`). */
class SdlStagedStorageWrites final : public SdlStagedWrites {
public:
    explicit SdlStagedStorageWrites(GpuBufferUploadBatch& batch)
        : SdlStagedWrites(batch.device, batch) {}

private:
    void submit() override { batch().submit(); }
};

/**
 * Mesh buffers a scene released, kept for its next upload of the same use.
 *
 * SDL_GPU's D3D12 backend commits a driver resource for every buffer, so a
 * scene that streams meshes -- retiring some and building others every
 * frame -- paid that allocation for each vertex, index and instance buffer
 * it built. A buffer made here is instead kept on release, a bounded few at
 * a time, and handed to the next upload of the same usage whose bytes fill
 * at least four fifths of it. A buffer a shader may read as storage is
 * handed only to an upload of exactly its size, since a shader can read a
 * storage buffer's length; vertex and index reads stop at the draw's own
 * counts, so the tail an upload leaves unwritten is never read. The rewrite
 * cycles, so a submit still reading the previous contents keeps them.
 */
class SdlKeptBuffers {
public:
    // Room for one past the bound, so `release` never allocates.
    SdlKeptBuffers() { kept_.reserve(kept_limit + 1); }

    /** A buffer with `size` bytes of uninitialized staging reserved for direct packing. */
    SDL_GPUBuffer* upload_uninitialized(GpuBufferUploadBatch& uploads,
                                        SDL_GPUBufferUsageFlags usage, std::size_t size,
                                        void*& out_staging) {
        if (!closed_ && size > 0) {
            const bool sized_by_shader =
                (usage & ~(SDL_GPU_BUFFERUSAGE_VERTEX | SDL_GPU_BUFFERUSAGE_INDEX)) != 0;
            auto best = kept_.end();
            std::size_t best_capacity = 0;
            for (auto candidate = kept_.begin(); candidate != kept_.end(); ++candidate) {
                const Shape& shape = shapes_.at(*candidate);
                const bool fits = shape.usage == usage && shape.capacity >= size &&
                                  (sized_by_shader ? shape.capacity == size
                                                   : size >= shape.capacity - shape.capacity / 5);
                if (fits && (best == kept_.end() || shape.capacity < best_capacity)) {
                    best = candidate;
                    best_capacity = shape.capacity;
                }
            }
            if (best != kept_.end()) {
                SDL_GPUBuffer* buffer = *best;
                out_staging = uploads.update_uninitialized(buffer, size);
                kept_.erase(best);
                kept_bytes_ -= best_capacity;
                return buffer;
            }
        }
        SDL_GPUBuffer* buffer = uploads.upload_uninitialized(usage, size, out_staging);
        if (!closed_)
            shapes_.insert_or_assign(buffer, Shape{usage, size});
        return buffer;
    }

    /** A buffer holding `size` bytes of `data`: a kept one rewritten, or a new one. */
    SDL_GPUBuffer* upload(GpuBufferUploadBatch& uploads, SDL_GPUBufferUsageFlags usage,
                          const void* data, std::size_t size) {
        if (!data && size > 0)
            throw std::runtime_error("SDL buffer write has no source bytes.");
        void* staging = nullptr;
        SDL_GPUBuffer* buffer = upload_uninitialized(uploads, usage, size, staging);
        if (staging && size > 0)
            std::memcpy(staging, data, size);
        return buffer;
    }

    /** Release a buffer: one made by `upload` is kept while there is room. */
    void release(SDL_GPUDevice* device, SDL_GPUBuffer* buffer) noexcept {
        if (!buffer)
            return;
        const auto shape = shapes_.find(buffer);
        if (shape == shapes_.end()) {
            SDL_ReleaseGPUBuffer(device, buffer);
            return;
        }
        kept_.push_back(buffer);
        kept_bytes_ += shape->second.capacity;
        while (kept_.size() > kept_limit || kept_bytes_ > kept_bytes_limit) {
            SDL_GPUBuffer* oldest = kept_.front();
            kept_.erase(kept_.begin());
            const auto oldest_shape = shapes_.find(oldest);
            kept_bytes_ -= oldest_shape->second.capacity;
            shapes_.erase(oldest_shape);
            SDL_ReleaseGPUBuffer(device, oldest);
        }
    }

    /**
     * Release every kept buffer and keep no more: the device is going
     * away, and buffers still owned elsewhere are released directly.
     */
    void clear(SDL_GPUDevice* device) {
        for (SDL_GPUBuffer* buffer : kept_)
            SDL_ReleaseGPUBuffer(device, buffer);
        kept_.clear();
        kept_bytes_ = 0;
        shapes_.clear();
        closed_ = true;
    }

private:
    struct Shape {
        SDL_GPUBufferUsageFlags usage = 0;
        std::size_t capacity = 0;
    };
    // Enough for the meshes a streaming frame retires, and a bound on the
    // device memory held for reuse.
    static constexpr std::size_t kept_limit = 64;
    static constexpr std::size_t kept_bytes_limit = std::size_t{32} << 20;
    // Every live or kept buffer `upload` made, with its usage and size.
    std::unordered_map<SDL_GPUBuffer*, Shape> shapes_;
    // Released buffers, oldest first.
    std::vector<SDL_GPUBuffer*> kept_;
    std::size_t kept_bytes_ = 0;
    bool closed_ = false;
};

inline SDL_GPUSampler* create_texture_sampler(SDL_GPUDevice* device,
                                              const TextureSamplerState& sampler) {
    SDL_GPUSamplerCreateInfo info{};
    info.min_filter = gpu_filter(sampler.min_filter);
    info.mag_filter = gpu_filter(sampler.mag_filter);
    info.mipmap_mode = gpu_mipmap_mode(sampler.mipmap_mode);
    info.address_mode_u = gpu_address_mode(sampler.address_u);
    info.address_mode_v = gpu_address_mode(sampler.address_v);
    // Mirror the pinned descriptor exactly, as the Dawn twin does: W is
    // the WebGPU clamp default unless a 3D texture's sampler names it,
    // and only the noMip path overrides the LOD clamp
    // (gltf-sampler-desc.ts leaves lodMaxClamp at the default 32
    // otherwise).
    info.address_mode_w = gpu_address_mode(sampler.address_w);
    info.max_anisotropy = sampler.max_anisotropy;
    info.max_lod = std::min(sampler.max_lod, 32.0f);
    info.enable_anisotropy = sampler.max_anisotropy > 1.0f;
    SDL_GPUSampler* result = SDL_CreateGPUSampler(device, &info);
    if (!result)
        gpu_error("SDL_CreateGPUSampler material texture");
    return result;
}

inline SDL_GPUTexture*
upload_2d_texture(SDL_GPUDevice* device, const void* bytes, std::size_t byte_size,
                  std::uint32_t width, std::uint32_t height, SDL_GPUTextureFormat format,
                  const char* label,
                  // The chain the pinned loader built, which the caller reads off its own
                  // record rather than inferring here: `loadSpriteAtlas` turns mips off
                  // and the atlas a node-particle texture.get() block builds leaves them on.
                  // Generating the levels needs the texture.get() to be a colour target too.
                  std::uint32_t mip_levels = 1u,
                  SDL_GPUTextureUsageFlags read_usage = SDL_GPU_TEXTUREUSAGE_SAMPLER) {
    SDL_GPUTextureCreateInfo texture_info{};
    texture_info.type = SDL_GPU_TEXTURETYPE_2D;
    texture_info.format = format;
    texture_info.usage =
        mip_levels > 1u ? (read_usage | SDL_GPU_TEXTUREUSAGE_COLOR_TARGET) : read_usage;
    texture_info.width = width;
    texture_info.height = height;
    texture_info.layer_count_or_depth = 1;
    texture_info.num_levels = mip_levels;
    texture_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture texture{SDL_CreateGPUTexture(device, &texture_info), {device}};
    if (!texture.get())
        gpu_error(label);

    upload_2d_texture_into(device, texture.get(), bytes, byte_size, width, height, label,
                           texture_info.num_levels);
    return texture.release();
}

/**
 * A sampled 3D texture (`dimension: "3d"`) of one level, written from `width` x `height` x
 * `depth` tightly packed texels: x fastest, then y, then z.
 */
inline SDL_GPUTexture* upload_3d_texture(SDL_GPUDevice* device, const void* bytes,
                                         std::size_t byte_size, std::uint32_t width,
                                         std::uint32_t height, std::uint32_t depth,
                                         SDL_GPUTextureFormat format, const char* label) {
    if (!bytes && byte_size)
        throw std::runtime_error("SDL texture write has no source bytes.");
    SDL_GPUTextureCreateInfo texture_info{};
    texture_info.type = SDL_GPU_TEXTURETYPE_3D;
    texture_info.format = format;
    texture_info.usage = SDL_GPU_TEXTUREUSAGE_SAMPLER;
    texture_info.width = width;
    texture_info.height = height;
    texture_info.layer_count_or_depth = depth;
    texture_info.num_levels = 1;
    texture_info.sample_count = SDL_GPU_SAMPLECOUNT_1;
    OwnedSdlTexture texture{SDL_CreateGPUTexture(device, &texture_info), {device}};
    if (!texture.get())
        gpu_error(label);
    SdlTextureDestination destination{device, texture.get(), 1, nullptr, true};
    SdlGpuWriteDevice{device}.write_texture(destination,
                                            {static_cast<const std::uint8_t*>(bytes), byte_size},
                                            {}, {width, height, depth});
    return texture.release();
}

/**
 * The fragment textures a sprite-family pass binds, in declaration order:
 * the atlas, then whatever a custom shader named.
 *
 * Built once when the pass is, because none of it changes per frame, and
 * shared by both families because the order is the composed program's rather
 * than either family's.
 */
inline void append_sprite_fragment_textures(SDL_GPUDevice* device,
                                            std::vector<SDL_GPUTextureSamplerBinding>& textures,
                                            const std::vector<PixelsTexture>& extras,
                                            const char* label) {
    // The caller's owning pass releases partially populated entries on failure.
    textures.reserve(textures.size() + extras.size());
    for (const PixelsTexture& extra : extras) {
        auto& binding = textures.emplace_back();
        binding.texture = upload_2d_texture(device, extra.rgba.data(), extra.rgba.size(),
                                            extra.width, extra.height,
                                            extra.srgb ? SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM_SRGB
                                                       : SDL_GPU_TEXTUREFORMAT_R8G8B8A8_UNORM,
                                            label);
        binding.sampler = create_texture_sampler(device, extra.sampler);
    }
}

/**
 * Select the dense texture list a compacted sprite-family fragment kept.
 *
 * The owning list is always atlas followed by descriptor extras. DXIL may
 * remove any unused resource and renumber the survivors, so the sidecar's
 * names, rather than that original order, decide what SDL binds.
 */
inline std::vector<SDL_GPUTextureSamplerBinding>
select_sprite_fragment_textures(const PinnedStageSlots& slots,
                                const std::vector<SDL_GPUTextureSamplerBinding>& textures,
                                const std::vector<std::string>& extra_names, const char* what) {
    if (textures.size() != extra_names.size() + 1u) {
        throw std::runtime_error(std::string(what) + " texture metadata is inconsistent.");
    }
    std::vector<SDL_GPUTextureSamplerBinding> selected;
    selected.reserve(slots.textures.size());
    for (const std::string& resource : slots.textures) {
        std::size_t texture_index = 0u;
        if (resource != "atlasTex") {
            const auto found =
                std::find_if(extra_names.begin(), extra_names.end(),
                             [&](const std::string& name) { return resource == name + "Tex"; });
            if (found == extra_names.end()) {
                throw std::runtime_error(std::string(what) + " declares an unresolved texture '" +
                                         resource + "'.");
            }
            texture_index = 1u + static_cast<std::size_t>(found - extra_names.begin());
        }
        selected.push_back(textures[texture_index]);
    }
    return selected;
}

/** Releases owned bindings, including partially populated entries. */
inline void release_sprite_fragment_textures(SDL_GPUDevice* device,
                                             std::vector<SDL_GPUTextureSamplerBinding>& textures) {
    for (const SDL_GPUTextureSamplerBinding& binding : textures) {
        if (binding.texture) {
            SDL_ReleaseGPUTexture(device, binding.texture);
        }
        if (binding.sampler) {
            SDL_ReleaseGPUSampler(device, binding.sampler);
        }
    }
    textures.clear();
}

/** Narrows a pass's rasterization to `resolved` (`setScissorRect`), or leaves the whole target. */
inline void set_pass_scissor(SDL_GPURenderPass* pass,
                             const std::optional<PixelViewport>& resolved) {
    if (!resolved.has_value())
        return;
    const PixelViewport& rect = *resolved;
    const SDL_Rect scissor{rect.x, rect.y, rect.width, rect.height};
    SDL_SetGPUScissor(pass, &scissor);
}

/**
 * Narrows a pass to `resolved`, its viewport and scissor, or leaves it at the whole target: the
 * pin's `executePassBody` and geometry `executeTask` opening (`_applyCameraViewport`), where a
 * camera without a viewport leaves the pass the way `if (!v) return` leaves it, and the page
 * viewport a letterboxed page's canvas draws in.
 *
 * Set AFTER the pass begins, exactly where upstream sets it, so the load
 * operation has already cleared or loaded the whole attachment -- a
 * split-screen base scene clears the target and draws its half, and the
 * overlay loads that and draws the other.
 */
inline void set_pass_viewport(SDL_GPURenderPass* pass,
                              const std::optional<PixelViewport>& resolved) {
    if (!resolved.has_value())
        return;
    const PixelViewport& rect = *resolved;
    const SDL_GPUViewport viewport{
        static_cast<float>(rect.x),
        static_cast<float>(rect.y),
        static_cast<float>(rect.width),
        static_cast<float>(rect.height),
        0.0f,
        1.0f,
    };
    SDL_SetGPUViewport(pass, &viewport);
    set_pass_scissor(pass, rect);
}

/**
 * Opens a sprite or text context's pass over a `width` x `height` frame target: a pass drawing the
 * frame narrows to the page's canvas (`page_canvas`), one drawing a render texture keeps its
 * target. Returns the canvas, whose extent the context lays out and projects in.
 */
inline PageCanvas set_page_canvas_viewport(SDL_GPURenderPass* pass, const Engine& engine,
                                           std::uint32_t width, std::uint32_t height,
                                           bool frame_target) {
    const PageCanvas canvas = page_canvas(engine.ui_page_viewport, width, height);
    if (frame_target)
        set_pass_viewport(pass, canvas.viewport());
    return canvas;
}

} // namespace bbl::pal
