#pragma once

#include <bblite/features/has_pbr_renderer.hpp>
#include <bblite/features/thin_instances.hpp>
#include <bblite/features/thin_instance_gpu_culling.hpp>

#if BBLITE_HAS_PBR_RENDERER && BBLITE_THIN_INSTANCES && BBLITE_THIN_INSTANCE_GPU_CULLING

#include "pal_gpu_shader_passes.hpp"
#include "pal_sdl_gpu_compute_pipeline.hpp"
#include "pal_sdl_gpu_scene.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <type_traits>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {
inline namespace sdl_scene {

/** Exact 192-byte uniform block matching `CullParams` in `thin-instance-gpu-culling.ts`. */
struct ThinCullParams {
    std::array<std::array<float, 4>, 6> planes{};
    std::array<float, 16> mesh_world{};
    std::array<float, 4> local_sphere{};
    std::uint32_t count = 0;
    float bounds_pad = 0.0f;
    std::uint32_t vat = 0;
    std::uint32_t pad = 0;
};

static_assert(sizeof(ThinCullParams) == 192);
static_assert(offsetof(ThinCullParams, mesh_world) == 96);
static_assert(offsetof(ThinCullParams, local_sphere) == 160);
static_assert(offsetof(ThinCullParams, count) == 176);
static_assert(offsetof(ThinCullParams, bounds_pad) == 180);
static_assert(offsetof(ThinCullParams, vat) == 184);

/**
 * One mesh's cull outputs, shared by every pass that culls it. A pass's cull and the draws
 * reading it are recorded back to back, so a later pass rewrites the same buffers in place:
 * the command stream orders the write after the earlier pass's reads.
 */
struct SdlThinCullEntry {
    OwnedSdlBuffer visible_matrices{};
    OwnedSdlBuffer visible_colors{};
    OwnedSdlBuffer indirect_args{};
    /** A staged cull's payload records, `stage_record_capacity` `vec4<f32>`; none until one runs. */
    OwnedSdlBuffer stage_records{};
    std::uint32_t capacity = 0;
    std::size_t stage_record_capacity = 0;
};

/** A draw keeps its own vertex stage below these; an instance stage pays per instance. */
inline constexpr std::uint32_t thin_cull_stage_min_indices = 16u;
inline constexpr std::uint32_t thin_cull_stage_min_instances = 256u;
/** The vertex buffer slot a staged pipeline reads its payload records from. */
inline constexpr Uint32 thin_cull_stage_buffer_slot = static_cast<Uint32>(vertex_streams.size());
inline constexpr std::uint32_t thin_cull_unstaged = (std::numeric_limits<std::uint32_t>::max)();

struct SdlThinCullJob {
    std::uint32_t mesh_handle = invalid_handle;
    SdlThinCullEntry* entry = nullptr;
    std::uint32_t first_item = (std::numeric_limits<std::uint32_t>::max)();
    SDL_GPUBuffer* src_matrices = nullptr;
    SDL_GPUBuffer* src_colors = nullptr;
    SDL_GPUBuffer* dst_matrices = nullptr;
    SDL_GPUBuffer* dst_colors = nullptr;
    SDL_GPUBuffer* dst_args = nullptr;
    std::uint32_t target_capacity = 0u;
    std::uint32_t index_count = 0u;
    double pool_version = 0.0;
    double color_version = 0.0;
    bool has_color = false;
    ThinCullParams params{};
    /** Index in `GpuThinCullState::stage_inputs`, or `thin_cull_unstaged`. */
    std::uint32_t stage = thin_cull_unstaged;
    SDL_GPUBuffer* dst_records = nullptr;
};

struct SdlThinCullCompleted {
    std::uint32_t mesh_handle = invalid_handle;
    SDL_GPUBuffer* src_matrices = nullptr;
    SDL_GPUBuffer* src_colors = nullptr;
    std::uint32_t index_count = 0u;
    double pool_version = 0.0;
    double color_version = 0.0;
    bool has_color = false;
    ThinCullParams params{};
    SDL_GPUBuffer* visible_matrices = nullptr;
    SDL_GPUBuffer* visible_colors = nullptr;
    SDL_GPUBuffer* indirect_args = nullptr;
    std::uint32_t stage = thin_cull_unstaged;
    SDL_GPUBuffer* stage_records = nullptr;
};

/** Pre-resolved compute slot indices for one thin-cull pipeline variant. */
struct SdlThinCullPipelineLayout {
    std::uint32_t uniform_slot = invalid_handle;
    std::uint32_t src_matrices_slot = invalid_handle;
    std::uint32_t src_colors_slot = invalid_handle;
    std::uint32_t dst_matrices_slot = invalid_handle;
    std::uint32_t dst_args_slot = invalid_handle;
    std::uint32_t dst_colors_slot = invalid_handle;
    std::uint32_t ro_count = 0u;
    std::uint32_t rw_count = 0u;
    bool resolved = false;
};

/**
 * A staged variant's compute slots: the pin's own bindings, then the instance stage's in the
 * bind group `ShaderInstanceStageInfo` names.
 */
struct SdlThinCullStageLayout {
    struct Texture {
        std::uint32_t declared = invalid_handle;
        /** False for a texture the stage only loads: it binds the pipeline's fallback sampler. */
        bool own_sampler = false;
    };
    struct Storage {
        std::uint32_t slot = 0;
        std::uint32_t declared = 0;
    };
    SdlThinCullPipelineLayout cull{};
    /** `invalid_handle` when the instance stage reads no uniform. */
    std::uint32_t uniform_slot = invalid_handle;
    std::uint32_t records_slot = invalid_handle;
    /** The declared sampler each compute sampler slot reads. */
    std::vector<Texture> textures{};
    std::vector<Storage> storage{};
};

/**
 * A shader variant's instance stage: the cull entry that evaluates it (`<variant>.inst.comp`)
 * and the vertex stage that reads its payload records (`<variant>.staged.vert`).
 */
struct SdlThinCullStageProgram {
    std::uint8_t payload_count = 0;
    bool colors = false;
    std::shared_ptr<SdlComputePipeline> pipeline{};
    SdlThinCullStageLayout layout{};
    PinnedStageSlots vertex_slots{};
    ShaderStageTextureSlots vertex_textures{};
    ShaderTaskPipeline task{};

    [[nodiscard]] StagedShaderVertex vertex() const noexcept {
        return {&vertex_slots, &vertex_textures};
    }
};

/** A variant's program, built once by whichever thread first asks for it. */
struct SdlThinCullStageSlot {
    std::once_flag loaded;
    std::unique_ptr<SdlThinCullStageProgram> program{};
    /** Set once `program` is written: another thread may read it from then on. */
    std::atomic<bool> ready{false};
};

/** What one draw's instance stage reads beside the pin's own bindings. */
struct SdlThinCullStageInputs {
    SdlThinCullStageProgram* program = nullptr;
    /** The variant's vertex uniform block, as the draw pushes it. */
    std::vector<float> uniforms{};
    /** In compute sampler-slot order. */
    std::vector<SDL_GPUTextureSamplerBinding> textures{};
    /** In `SdlThinCullStageLayout::storage` order. */
    std::vector<SDL_GPUBuffer*> storage{};
    /** False when a pass of this frame may rewrite a texture the stage samples. */
    bool reusable = true;

    void clear() noexcept {
        program = nullptr;
        uniforms.clear();
        textures.clear();
        storage.clear();
        reusable = true;
    }

    /** Bit-identical inputs: the same stage over the same uniform bytes and resources. */
    [[nodiscard]] bool same(const SdlThinCullStageInputs& other) const noexcept {
        return program == other.program && uniforms.size() == other.uniforms.size() &&
               (uniforms.empty() || std::memcmp(uniforms.data(), other.uniforms.data(),
                                                uniforms.size() * sizeof(float)) == 0) &&
               storage == other.storage &&
               std::equal(textures.begin(), textures.end(), other.textures.begin(),
                          other.textures.end(),
                          [](const SDL_GPUTextureSamplerBinding& a,
                             const SDL_GPUTextureSamplerBinding& b) {
                              return a.texture == b.texture && a.sampler == b.sampler;
                          });
    }
};

struct GpuThinCullState {
    SDL_GPUDevice* device = nullptr;
    GpuBufferUploadBatch uploads;
    std::shared_ptr<SdlComputePipeline> pipeline_no_color{};
    std::shared_ptr<SdlComputePipeline> pipeline_color{};
    SdlThinCullPipelineLayout layout_no_color{};
    SdlThinCullPipelineLayout layout_color{};
    /** Keyed by shader variant, under `GpuState::shader_variant_mutex`. */
    std::unordered_map<std::uint32_t, std::unique_ptr<SdlThinCullStageSlot>> stage_programs{};
    /** This frame's stage inputs; jobs and completed culls index the first `stage_inputs_used`. */
    std::vector<SdlThinCullStageInputs> stage_inputs{};
    std::size_t stage_inputs_used = 0;
    /** Keyed by mesh handle. */
    std::unordered_map<std::uint32_t, SdlThinCullEntry> entries{};
    /**
     * Keyed by mesh handle: the outputs of the mesh's staged culls. They are apart from
     * `entries` so that a frame's staged and unstaged culls of one mesh are both reusable.
     */
    std::unordered_map<std::uint32_t, SdlThinCullEntry> staged_entries{};
    std::vector<SDL_GPUBuffer*> scratch_ro{};
    std::vector<SDL_GPUStorageBufferReadWriteBinding> scratch_rw{};
    std::vector<SdlThinCullJob> scratch_jobs{};
    std::vector<std::pair<std::size_t, std::uint32_t>> scratch_job_items{};
    std::uint64_t cached_frame_serial = 0;
    std::vector<SdlThinCullCompleted> frame_completed{};

    explicit GpuThinCullState(SDL_GPUDevice* dev) : device(dev), uploads(dev) {}
};

void release_sdl_thin_cull_state(GpuThinCullState* ptr) noexcept { delete ptr; }

struct SdlThinCullOverride {
    std::size_t item_index = 0;
    SDL_GPUBuffer* visible_matrices = nullptr;
    SDL_GPUBuffer* visible_colors = nullptr;
    SDL_GPUBuffer* indirect_args = nullptr;
    bool has_color = false;
    /** Both set when the cull ran the draw's instance stage: it draws through `stage`. */
    SDL_GPUBuffer* stage_records = nullptr;
    SdlThinCullStageProgram* stage = nullptr;
};

struct SdlThinCullPassOverrides {
    std::vector<SdlThinCullOverride> items{};
    bool opaque_bindings_synced = false;

    [[nodiscard]] bool empty() const noexcept { return items.empty(); }

    [[nodiscard]] const SdlThinCullOverride* find(std::size_t item_index) const noexcept {
        for (const SdlThinCullOverride& item : items) {
            if (item.item_index == item_index)
                return &item;
        }
        return nullptr;
    }
};

/** RAII guard applying culled buffers for a pass's opaque draws and restoring originals on exit. */
class SdlThinCullScope {
public:
    SdlThinCullScope(std::vector<GpuMesh>& meshes, const SdlThinCullPassOverrides* overrides)
        : meshes_(meshes) {
        if (!overrides || overrides->empty())
            return;
        saved_.reserve(overrides->items.size());
        for (const SdlThinCullOverride& item : overrides->items) {
            if (item.item_index >= meshes_.size())
                continue;
            GpuMesh& mesh = meshes_[item.item_index];
            Saved prev{};
            prev.item_index = item.item_index;
            prev.instances = mesh.instances;
#if BBLITE_GPU_INSTANCE_COLORS
            prev.instance_colors = mesh.instance_colors;
#endif
            prev.indirect_args = mesh.indirect_args;
            saved_.push_back(prev);

            mesh.instances = item.visible_matrices;
#if BBLITE_GPU_INSTANCE_COLORS
            if (item.has_color)
                mesh.instance_colors = item.visible_colors;
#endif
            mesh.indirect_args = item.indirect_args;
        }
    }

    SdlThinCullScope(const SdlThinCullScope&) = delete;
    SdlThinCullScope& operator=(const SdlThinCullScope&) = delete;

    ~SdlThinCullScope() noexcept {
        for (const Saved& prev : saved_) {
            GpuMesh& mesh = meshes_[prev.item_index];
            mesh.instances = prev.instances;
#if BBLITE_GPU_INSTANCE_COLORS
            mesh.instance_colors = prev.instance_colors;
#endif
            mesh.indirect_args = prev.indirect_args;
        }
    }

private:
    struct Saved {
        std::size_t item_index = 0;
        SDL_GPUBuffer* instances = nullptr;
#if BBLITE_GPU_INSTANCE_COLORS
        SDL_GPUBuffer* instance_colors = nullptr;
#endif
        SDL_GPUBuffer* indirect_args = nullptr;
    };

    std::vector<GpuMesh>& meshes_;
    std::vector<Saved> saved_{};
};

namespace detail {

inline bool write_thin_cull_plane(std::array<float, 4>& out, float x, float y, float z,
                                  float w) noexcept {
    const float len_sq = x * x + y * y + z * z;
    if (!std::isfinite(len_sq) || len_sq <= 0.0f)
        return false;
    const float inv_len = 1.0f / std::sqrt(len_sq);
    out[0] = x * inv_len;
    out[1] = y * inv_len;
    out[2] = z * inv_len;
    out[3] = w * inv_len;
    return std::isfinite(out[0]) && std::isfinite(out[1]) && std::isfinite(out[2]) &&
           std::isfinite(out[3]);
}

/**
 * Extracts 6 normalized frustum planes from a column-major [0, 1] NDC view-projection matrix
 * (matching `writeFrustumPlanes` in `thin-instance-gpu-culling.ts`). Works for both standard-Z
 * and reverse-Z because both map the visible depth volume to `0 <= z_clip <= w_clip`.
 */
inline bool extract_thin_cull_frustum_planes(const std::array<float, 16>& m,
                                             std::array<std::array<float, 4>, 6>& out) noexcept {
    return write_thin_cull_plane(out[0], m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]) &&
           write_thin_cull_plane(out[1], m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]) &&
           write_thin_cull_plane(out[2], m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]) &&
           write_thin_cull_plane(out[3], m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]) &&
           write_thin_cull_plane(out[4], m[2], m[6], m[10], m[14]) &&
           write_thin_cull_plane(out[5], m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]);
}

/** Takes one of the pin's own group-0 bindings; false for any other slot. */
inline bool assign_thin_cull_slot(SdlThinCullPipelineLayout& layout, const SdlComputeSlot& slot) {
    if (slot.group != 0u)
        return false;
    if (slot.kind == 'b' && slot.binding == 3u) {
        layout.uniform_slot = slot.index;
    } else if (slot.kind == 'r' && slot.binding == 0u) {
        layout.src_matrices_slot = slot.index;
    } else if (slot.kind == 'r' && slot.binding == 4u) {
        layout.src_colors_slot = slot.index;
    } else if (slot.kind == 'w' && slot.binding == 1u) {
        layout.dst_matrices_slot = slot.index;
    } else if (slot.kind == 'w' && slot.binding == 2u) {
        layout.dst_args_slot = slot.index;
    } else if (slot.kind == 'w' && slot.binding == 5u) {
        layout.dst_colors_slot = slot.index;
    } else {
        return false;
    }
    return true;
}

/** Refuses a cull stage that compiled without one of the pin's bindings. */
inline void complete_thin_cull_layout(SdlThinCullPipelineLayout& layout,
                                      const SdlComputePipeline& pipeline, bool has_color) {
    layout.ro_count = pipeline.counts[2];
    layout.rw_count = pipeline.counts[4];
    if (layout.uniform_slot == invalid_handle || layout.src_matrices_slot == invalid_handle ||
        layout.dst_matrices_slot == invalid_handle || layout.dst_args_slot == invalid_handle ||
        layout.src_matrices_slot >= layout.ro_count ||
        layout.dst_matrices_slot >= layout.rw_count || layout.dst_args_slot >= layout.rw_count) {
        throw std::runtime_error("Incomplete core slot bindings in thin-instance cull shader.");
    }
    if (has_color &&
        (layout.src_colors_slot == invalid_handle || layout.dst_colors_slot == invalid_handle ||
         layout.src_colors_slot >= layout.ro_count || layout.dst_colors_slot >= layout.rw_count)) {
        throw std::runtime_error("Incomplete color slot bindings in thin-instance cull shader.");
    }
    layout.resolved = true;
}

inline SdlThinCullPipelineLayout
resolve_thin_cull_pipeline_layout(const SdlComputePipeline& pipeline, bool has_color) {
    if (pipeline.counts[0] != 0u || pipeline.counts[1] != 0u || pipeline.counts[3] != 0u) {
        throw std::runtime_error("Unexpected texture/sampler slot in thin-instance cull shader.");
    }
    SdlThinCullPipelineLayout layout{};
    for (const SdlComputeSlot& slot : pipeline.slots) {
        if (slot.group != 0u)
            throw std::runtime_error("Unexpected bind group in thin-instance cull shader.");
        if (!assign_thin_cull_slot(layout, slot))
            throw std::runtime_error("Unexpected slot binding in thin-instance cull shader.");
    }
    complete_thin_cull_layout(layout, pipeline, has_color);
    return layout;
}

/**
 * A staged cull entry's slots. Its sidecar names no resource, so the instance stage's are
 * known by the bindings the generated `ShaderInstanceStageInfo` states.
 */
inline SdlThinCullStageLayout
resolve_thin_cull_stage_layout(const SdlComputePipeline& pipeline,
                               const upstream::ShaderInstanceStageInfo& stage,
                               std::size_t declared_samplers, std::size_t declared_storage) {
    if (pipeline.counts[1] != 0u || pipeline.counts[3] != 0u)
        throw std::runtime_error("Unexpected storage texture slot in an instance-stage cull.");
    SdlThinCullStageLayout layout{};
    layout.textures.resize(pipeline.counts[0]);
    for (const SdlComputeSlot& slot : pipeline.slots) {
        // A sampler row repeats its texture's pair.
        if (slot.kind == 's' || assign_thin_cull_slot(layout.cull, slot))
            continue;
        if (slot.group != stage.resource_group)
            throw std::runtime_error("Unexpected bind group in an instance-stage cull.");
        if (slot.kind == 'b' && slot.binding == stage.uniform_binding) {
            layout.uniform_slot = slot.index;
        } else if (slot.kind == 'w' && slot.binding == stage.records_binding) {
            layout.records_slot = slot.index;
        } else if (slot.kind == 't' && slot.binding >= stage.first_sampler_binding &&
                   slot.binding < stage.first_storage_binding &&
                   (slot.binding - stage.first_sampler_binding) % 2u == 0u) {
            // A sampled texture's sampler is the binding after it, in the stage's group.
            if (slot.sampler_binding >= 0 &&
                (slot.sampler_group != static_cast<int>(stage.resource_group) ||
                 slot.sampler_binding != static_cast<int>(slot.binding + 1u))) {
                throw std::runtime_error("Unexpected sampler pairing in an instance-stage cull.");
            }
            layout.textures[slot.index] = {(slot.binding - stage.first_sampler_binding) / 2u,
                                           slot.sampler_binding >= 0};
        } else if (slot.kind == 'r' && slot.binding >= stage.first_storage_binding) {
            layout.storage.push_back({slot.index, slot.binding - stage.first_storage_binding});
        } else {
            throw std::runtime_error("Unexpected slot binding in an instance-stage cull.");
        }
    }
    complete_thin_cull_layout(layout.cull, pipeline, stage.colors);
    const bool textures_declared = std::all_of(layout.textures.begin(), layout.textures.end(),
                                               [&](const SdlThinCullStageLayout::Texture& texture) {
                                                   return texture.declared < declared_samplers;
                                               });
    const bool storage_declared = std::all_of(layout.storage.begin(), layout.storage.end(),
                                              [&](const SdlThinCullStageLayout::Storage& storage) {
                                                  return storage.declared < declared_storage &&
                                                         storage.slot < layout.cull.ro_count;
                                              });
    if (layout.records_slot == invalid_handle || layout.records_slot >= layout.cull.rw_count ||
        !textures_declared || !storage_declared) {
        throw std::runtime_error("Incomplete slot bindings in an instance-stage cull.");
    }
    return layout;
}

inline OwnedSdlBuffer create_thin_cull_buffer(SDL_GPUDevice* device, SDL_GPUBufferUsageFlags usage,
                                              Uint32 size, const char* label) {
    SDL_GPUBufferCreateInfo info{};
    info.usage = usage;
    info.size = size;
    OwnedSdlBuffer buffer{SDL_CreateGPUBuffer(device, &info), {device}};
    if (!buffer)
        gpu_error(label);
    return buffer;
}

inline void ensure_thin_cull_entry_buffers(SDL_GPUDevice* device, SdlThinCullEntry& entry,
                                           std::uint32_t capacity, bool has_color) {
    constexpr SDL_GPUBufferUsageFlags vertex_storage_usage =
        SDL_GPU_BUFFERUSAGE_VERTEX | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE;
    constexpr SDL_GPUBufferUsageFlags indirect_storage_usage =
        SDL_GPU_BUFFERUSAGE_INDIRECT | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE;
    if (entry.capacity < capacity || !entry.visible_matrices) {
        const Uint32 matrix_bytes =
            gpu_u32((std::max<std::size_t>)(static_cast<std::size_t>(capacity) * 64u, 4u));
        entry.visible_matrices = create_thin_cull_buffer(device, vertex_storage_usage, matrix_bytes,
                                                         "SDL_CreateGPUBuffer thin-cull matrices");
        if (has_color) {
            const Uint32 color_bytes =
                gpu_u32((std::max<std::size_t>)(static_cast<std::size_t>(capacity) * 16u, 4u));
            entry.visible_colors = create_thin_cull_buffer(
                device, vertex_storage_usage, color_bytes, "SDL_CreateGPUBuffer thin-cull colors");
        } else {
            entry.visible_colors.reset();
        }
        entry.capacity = capacity;
    } else if (has_color && !entry.visible_colors) {
        const Uint32 color_bytes =
            gpu_u32((std::max<std::size_t>)(static_cast<std::size_t>(entry.capacity) * 16u, 4u));
        entry.visible_colors = create_thin_cull_buffer(device, vertex_storage_usage, color_bytes,
                                                       "SDL_CreateGPUBuffer thin-cull colors");
    }
    if (!entry.indirect_args) {
        entry.indirect_args = create_thin_cull_buffer(device, indirect_storage_usage, 20u,
                                                      "SDL_CreateGPUBuffer thin-cull args");
    }
}

/** Sizes a mesh's payload records for `payload_count` `vec4<f32>` per instance of its capacity. */
inline void ensure_thin_cull_stage_records(SDL_GPUDevice* device, SdlThinCullEntry& entry,
                                           std::uint8_t payload_count) {
    const std::size_t records = static_cast<std::size_t>(entry.capacity) * payload_count;
    if (entry.stage_records && entry.stage_record_capacity >= records)
        return;
    entry.stage_records = create_thin_cull_buffer(
        device, SDL_GPU_BUFFERUSAGE_VERTEX | SDL_GPU_BUFFERUSAGE_COMPUTE_STORAGE_WRITE,
        gpu_u32((std::max<std::size_t>)(records * 16u, 16u)),
        "SDL_CreateGPUBuffer thin-cull stage records");
    entry.stage_record_capacity = records;
}

inline const SdlComputePipeline& thin_cull_pipeline(GpuThinCullState& cull_state, bool has_color) {
    auto& slot = has_color ? cull_state.pipeline_color : cull_state.pipeline_no_color;
    auto& layout = has_color ? cull_state.layout_color : cull_state.layout_no_color;
    if (!slot) {
        slot = load_sdl_gpu_compute_pipeline(cull_state.device,
                                             has_color ? "thin-instance-cull-color.comp"
                                                       : "thin-instance-cull.comp",
                                             has_color ? "mainColor" : "main");
        layout = resolve_thin_cull_pipeline_layout(*slot, has_color);
    } else if (!layout.resolved) {
        layout = resolve_thin_cull_pipeline_layout(*slot, has_color);
    }
    return *slot;
}

} // namespace detail

/**
 * Runs GPU frustum culling for all eligible opaque thin-instanced draws in one render pass.
 * Must be called BEFORE `SDL_BeginGPURenderPass`.
 *
 * `stage_of(draw, mesh, inputs)` fills a draw's instance-stage inputs and returns whether its
 * cull runs that stage; a pass that gives none culls every draw for its own vertex stage. A
 * mesh's items share one cull, so it is staged only while all of them give the same inputs.
 */
template <class BindBuffers, class StageOf = std::nullptr_t>
inline SdlThinCullPassOverrides run_sdl_thin_instance_cull(
    GpuState& state, SDL_GPUCommandBuffer* command, const Scene& draw_context, Engine& engine,
    const std::array<float, 16>& view_projection, const ShaderPassMatrices& pass_matrices,
    const upstream::RenderDrawList& opaque_list, std::vector<GpuMesh>& draw_meshes,
    BindBuffers bind_thin_buffers, bool allow_colors = true,
    [[maybe_unused]] StageOf stage_of = nullptr) {
    SdlThinCullPassOverrides result{};
    bool any_opted_in = false;
    for (const upstream::RenderDrawCommand& draw : opaque_list.commands) {
        if (draw.item.mesh.value < engine.meshes.size()) {
            const auto& ti = handle_at(engine.meshes, draw.item.mesh).thin_instances;
            if (ti && ti->gpu_culling_enabled) {
                any_opted_in = true;
                break;
            }
        }
    }
    if (!any_opted_in)
        return result;

    std::array<std::array<float, 4>, 6> planes{};
    if (!detail::extract_thin_cull_frustum_planes(view_projection, planes))
        return result;

    // Sync source thin-instance buffers to GPU before the compute pass reads them.
    update_material_bindings(draw_context, engine, opaque_list, pass_matrices, draw_meshes,
                             bind_thin_buffers);
    result.opaque_bindings_synced = true;

    if (!state.thin_cull) {
        state.thin_cull.reset(new GpuThinCullState(state.device));
    }
    GpuThinCullState& cull_state = *state.thin_cull;
    if (cull_state.cached_frame_serial != state.encode_frame_serial) {
        cull_state.frame_completed.clear();
        cull_state.stage_inputs_used = 0;
        cull_state.cached_frame_serial = state.encode_frame_serial;
    }
    auto& stage_inputs = cull_state.stage_inputs;
    auto& jobs = cull_state.scratch_jobs;
    auto& job_items = cull_state.scratch_job_items;
    jobs.clear();
    job_items.clear();

    // Sizes a mesh's shared outputs; a buffer it replaces leaves this frame's reusable culls.
    const auto ensure_entry = [&](SdlThinCullEntry& entry, std::uint32_t capacity, bool has_color,
                                  std::uint8_t payload_count = 0u) {
        const SDL_GPUBuffer* const matrices = entry.visible_matrices.get();
        const SDL_GPUBuffer* const colors = entry.visible_colors.get();
        const SDL_GPUBuffer* const records = entry.stage_records.get();
        detail::ensure_thin_cull_entry_buffers(state.device, entry, capacity, has_color);
        if (payload_count != 0u)
            detail::ensure_thin_cull_stage_records(state.device, entry, payload_count);
        const bool matrices_replaced = matrices && matrices != entry.visible_matrices.get();
        const bool colors_replaced = colors && colors != entry.visible_colors.get();
        const bool records_replaced = records && records != entry.stage_records.get();
        if (!matrices_replaced && !colors_replaced && !records_replaced)
            return;
        std::erase_if(cull_state.frame_completed, [&](const SdlThinCullCompleted& prev) {
            return (matrices_replaced && prev.visible_matrices == matrices) ||
                   (colors_replaced && prev.visible_colors == colors) ||
                   (records_replaced && prev.stage_records == records);
        });
    };

    constexpr std::uint32_t kNoNextItem = (std::numeric_limits<std::uint32_t>::max)();
    const auto add_job_item = [&](SdlThinCullJob& job, std::size_t item_index) {
        for (std::uint32_t idx = job.first_item; idx != kNoNextItem; idx = job_items[idx].second) {
            if (job_items[idx].first == item_index)
                return;
        }
        const auto next = static_cast<std::uint32_t>(job_items.size());
        job_items.emplace_back(item_index, job.first_item);
        job.first_item = next;
    };

    for (const upstream::RenderDrawCommand& draw : opaque_list.commands) {
        if (!upstream::render_item_draws_now(draw.item, engine))
            continue;
        if (draw.item_index >= draw_meshes.size())
            continue;
        GpuMesh& mesh = draw_meshes[draw.item_index];
        if (!mesh.thin_pool || !mesh.thin_pool->gpu_culling_enabled)
            continue;

        if (draw.item.material_kind == upstream::RenderMaterialKind::node) {
            synchronize_node_thin_draw(engine, draw.item, mesh, bind_thin_buffers);
        }
        const std::uint32_t instance_count = mesh.instance_count();
        if (!mesh.instances || instance_count == 0u || mesh.index_count == 0u)
            continue;

        // The draw's instance stage, uncommitted until a job of this pass runs it.
        std::uint32_t stage = thin_cull_unstaged;
        if constexpr (!std::is_null_pointer_v<StageOf>) {
            if (mesh.index_count >= thin_cull_stage_min_indices &&
                instance_count >= thin_cull_stage_min_instances) {
                if (cull_state.stage_inputs_used == stage_inputs.size())
                    stage_inputs.emplace_back();
                SdlThinCullStageInputs& candidate = stage_inputs[cull_state.stage_inputs_used];
                candidate.clear();
                if (stage_of(draw, mesh, candidate))
                    stage = static_cast<std::uint32_t>(cull_state.stage_inputs_used);
            }
        }
        // A stage that reads the instances' colours culls them with the matrices.
        [[maybe_unused]] const bool stage_colors =
            stage != thin_cull_unstaged && stage_inputs[stage].program->colors;

        SDL_GPUBuffer* src_colors = nullptr;
        bool has_color = false;
#if BBLITE_GPU_INSTANCE_COLORS
        if ((allow_colors || stage_colors) &&
            draw.item.material_kind != upstream::RenderMaterialKind::node &&
            mesh.instance_colors != nullptr && mesh.thin_pool->colors &&
            mesh.instance_color_owner) {
            const auto* color_storage =
                static_cast<const SdlStorageBuffer*>(mesh.instance_color_owner.get());
            if (color_storage->buffer == mesh.instance_colors &&
                color_storage->byte_length >= static_cast<std::size_t>(instance_count) * 16u) {
                src_colors = mesh.instance_colors;
                has_color = true;
            }
        }
#else
        (void)allow_colors;
#endif
        if (stage != thin_cull_unstaged && stage_inputs[stage].program->colors != has_color)
            stage = thin_cull_unstaged;
        const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
        const bool vat = record.has_vat;
        // Only the built-in PBR VAT shader decodes the compacted source-slot index (`MSH_VAT`).
        if (vat && draw.item.material_kind != upstream::RenderMaterialKind::pbr)
            continue;
        const std::uint32_t mesh_handle = draw.item.mesh.value;
        auto existing = std::find_if(jobs.begin(), jobs.end(), [&](const SdlThinCullJob& queued) {
            return queued.mesh_handle == mesh_handle;
        });
        if (existing != jobs.end()) {
            add_job_item(*existing, draw.item_index);
            if (has_color && !existing->has_color) {
                SdlThinCullEntry& entry = *existing->entry;
                ensure_entry(entry, existing->target_capacity, true);
                existing->src_colors = src_colors;
                existing->dst_colors = entry.visible_colors.get();
                existing->color_version = mesh.thin_pool->color_version;
                existing->has_color = true;
            }
            if (existing->stage != thin_cull_unstaged &&
                (stage == thin_cull_unstaged ||
                 !stage_inputs[existing->stage].same(stage_inputs[stage]) ||
                 stage_inputs[existing->stage].program->colors != existing->has_color)) {
                existing->stage = thin_cull_unstaged;
            }
            continue;
        }

        std::array<float, 4> local_sphere{};
        if (!compute_mesh_local_bounding_sphere(engine, record, local_sphere))
            continue;

        ThinCullParams params{};
        params.planes = planes;
        params.mesh_world = mesh_block_world(draw_context, engine, record);
        params.local_sphere = local_sphere;
        params.count = instance_count;
        params.bounds_pad = static_cast<float>(mesh.thin_pool->cull_bounds_pad);
        params.vat = vat ? 1u : 0u;
        const double pool_version = mesh.thin_pool->version;
        double color_version = has_color ? mesh.thin_pool->color_version : 0.0;

        // Cross-pass reuse within the same encode frame: if an earlier pass already ran
        // bit-identical frustum culling for this mesh/frustum/transform/bounds, bind its
        // read-only output buffers directly (zero copy pass, zero compute dispatch, zero barrier).
        const auto completed = std::find_if(
            cull_state.frame_completed.begin(), cull_state.frame_completed.end(),
            [&](const SdlThinCullCompleted& prev) {
                if (prev.mesh_handle != mesh_handle || prev.src_matrices != mesh.instances ||
                    prev.index_count != mesh.index_count ||
                    (has_color && (!prev.has_color || prev.src_colors != src_colors))) {
                    return false;
                }
                if (std::memcmp(&prev.pool_version, &pool_version, sizeof(pool_version)) != 0)
                    return false;
                if (has_color &&
                    std::memcmp(&prev.color_version, &color_version, sizeof(color_version)) != 0) {
                    return false;
                }
                // A staged cull drops the instances its stage collapses and orders its
                // records with the matrices: only a draw with identical stage inputs reads it.
                if ((prev.stage == thin_cull_unstaged) != (stage == thin_cull_unstaged))
                    return false;
                if (stage != thin_cull_unstaged &&
                    (!stage_inputs[prev.stage].reusable || !stage_inputs[stage].reusable ||
                     !stage_inputs[prev.stage].same(stage_inputs[stage]))) {
                    return false;
                }
                return std::memcmp(&prev.params, &params, sizeof(ThinCullParams)) == 0;
            });
        if (completed != cull_state.frame_completed.end()) {
            if (!result.find(draw.item_index)) {
                const bool staged = completed->stage != thin_cull_unstaged;
                result.items.push_back(SdlThinCullOverride{
                    draw.item_index,
                    completed->visible_matrices,
                    has_color ? completed->visible_colors : nullptr,
                    completed->indirect_args,
                    has_color,
                    staged ? completed->stage_records : nullptr,
                    staged ? stage_inputs[completed->stage].program : nullptr,
                });
            }
            continue;
        }

        const std::uint32_t pool_capacity =
            mesh.thin_pool->capacity > 0.0 ? gpu_u32(gpu_size(mesh.thin_pool->capacity)) : 0u;
        const std::uint32_t target_capacity = (std::max)(instance_count, pool_capacity);

        SdlThinCullEntry& entry = (stage != thin_cull_unstaged ? cull_state.staged_entries
                                                               : cull_state.entries)[mesh_handle];
        SdlThinCullJob job{};
        job.mesh_handle = mesh_handle;
        job.entry = &entry;
        // This job rewrites the mesh's outputs, so the items of this pass that took an earlier
        // pass's cull of them join it, and it then culls for every vertex stage.
        const SDL_GPUBuffer* const shared_matrices = entry.visible_matrices.get();
#if BBLITE_GPU_INSTANCE_COLORS
        const GpuMesh* rejoined_colors = nullptr;
#endif
        const std::size_t rejoined =
            std::erase_if(result.items, [&](const SdlThinCullOverride& item) {
                if (!shared_matrices || item.visible_matrices != shared_matrices)
                    return false;
                add_job_item(job, item.item_index);
#if BBLITE_GPU_INSTANCE_COLORS
                if (item.has_color && !rejoined_colors)
                    rejoined_colors = &draw_meshes[item.item_index];
#endif
                return true;
            });
        if (rejoined != 0u)
            stage = thin_cull_unstaged;
#if BBLITE_GPU_INSTANCE_COLORS
        // A rejoined item that draws the instances' colours reads them in the order of the
        // matrices this job compacts, so the job culls the colours it validated with them.
        if (!has_color && rejoined_colors) {
            src_colors = rejoined_colors->instance_colors;
            color_version = rejoined_colors->thin_pool->color_version;
            has_color = true;
        }
#endif
        ensure_entry(entry, target_capacity, has_color,
                     stage != thin_cull_unstaged ? stage_inputs[stage].program->payload_count
                                                 : std::uint8_t{0});

        // In place, like the dispatch's own writes: cycling would allocate a backing buffer
        // for every pass that culls the mesh in this command buffer.
        const std::array<std::uint32_t, 5> reset_args{mesh.index_count, 0u, 0u, 0u, 0u};
        cull_state.uploads.update(entry.indirect_args.get(), 0u, reset_args.data(),
                                  sizeof(reset_args));

        add_job_item(job, draw.item_index);
        job.src_matrices = mesh.instances;
        job.src_colors = src_colors;
        job.dst_matrices = entry.visible_matrices.get();
        job.dst_colors = has_color ? entry.visible_colors.get() : nullptr;
        job.dst_args = entry.indirect_args.get();
        job.target_capacity = target_capacity;
        job.index_count = mesh.index_count;
        job.pool_version = pool_version;
        job.color_version = color_version;
        job.has_color = has_color;
        job.params = params;
        if (stage != thin_cull_unstaged) {
            job.stage = stage;
            job.dst_records = entry.stage_records.get();
            ++cull_state.stage_inputs_used;
        }
        jobs.push_back(job);
    }

    if (jobs.empty())
        return result;

    // Reset all indirect argument buffers for this pass in one batched copy pass.
    cull_state.uploads.record(command);

    // Group dispatches by compute pipeline variant (`no_color`, then `color`) so identical
    // compute PSOs execute consecutively. Note: SDL_GPU fixes RW storage buffer bindings at
    // `SDL_BeginGPUComputePass` time without byte-offset transport, so the pinned upstream
    // cull shaders (which write `visible_matrices[0..]` and `indirect_args[0]`) require one
    // compute pass per distinct destination buffer set; cross-pass reuse (`frame_completed`)
    // eliminates redundant passes across matching frustums (e.g. depth prepass -> color pass).
    if (jobs.size() > 1u) {
        std::stable_partition(jobs.begin(), jobs.end(),
                              [](const SdlThinCullJob& job) { return !job.has_color; });
    }

    result.items.reserve(result.items.size() + jobs.size());
    for (const SdlThinCullJob& job : jobs) {
        const SdlThinCullStageInputs* const stage =
            job.stage != thin_cull_unstaged ? &stage_inputs[job.stage] : nullptr;
        const SdlComputePipeline& pipeline =
            stage ? *stage->program->pipeline
                  : detail::thin_cull_pipeline(cull_state, job.has_color);
        const SdlThinCullPipelineLayout& layout = stage           ? stage->program->layout.cull
                                                  : job.has_color ? cull_state.layout_color
                                                                  : cull_state.layout_no_color;

        cull_state.scratch_ro.assign(layout.ro_count, nullptr);
        cull_state.scratch_rw.assign(layout.rw_count, {});
        cull_state.scratch_ro[layout.src_matrices_slot] = job.src_matrices;
        // No output cycles: `dst_args` keeps the reset indirect command uploaded in the batched
        // copy pass above, and the streams are rewritten in place after the reads of the
        // earlier passes sharing them (`SdlThinCullEntry`).
        cull_state.scratch_rw[layout.dst_matrices_slot] = {job.dst_matrices, false, 0, 0, 0};
        cull_state.scratch_rw[layout.dst_args_slot] = {job.dst_args, false, 0, 0, 0};
        if (job.has_color) {
            cull_state.scratch_ro[layout.src_colors_slot] = job.src_colors;
            cull_state.scratch_rw[layout.dst_colors_slot] = {job.dst_colors, false, 0, 0, 0};
        }

        SdlGpuWriteDevice{}.write_compute_uniform(command, layout.uniform_slot, &job.params,
                                                  static_cast<Uint32>(sizeof(ThinCullParams)));
        if (stage) {
            const SdlThinCullStageLayout& stage_layout = stage->program->layout;
            cull_state.scratch_rw[stage_layout.records_slot] = {job.dst_records, false, 0, 0, 0};
            for (std::size_t index = 0; index < stage_layout.storage.size(); ++index)
                cull_state.scratch_ro[stage_layout.storage[index].slot] = stage->storage[index];
            if (stage_layout.uniform_slot != invalid_handle) {
                SdlGpuWriteDevice{}.write_compute_uniform(
                    command, stage_layout.uniform_slot, stage->uniforms.data(),
                    static_cast<Uint32>(stage->uniforms.size() * sizeof(float)));
            }
        }

        SdlComputePass compute_pass{
            SDL_BeginGPUComputePass(command, nullptr, 0u, cull_state.scratch_rw.data(),
                                    static_cast<Uint32>(cull_state.scratch_rw.size()))};
        if (!compute_pass)
            gpu_error("SDL_BeginGPUComputePass thin-instance cull");
        SDL_BindGPUComputePipeline(compute_pass, pipeline.handle);
        if (!cull_state.scratch_ro.empty()) {
            SDL_BindGPUComputeStorageBuffers(compute_pass, 0u, cull_state.scratch_ro.data(),
                                             static_cast<Uint32>(cull_state.scratch_ro.size()));
        }
        if (stage && !stage->textures.empty()) {
            SDL_BindGPUComputeSamplers(compute_pass, 0u, stage->textures.data(),
                                       static_cast<Uint32>(stage->textures.size()));
        }
        const Uint32 workgroups_x = (job.params.count + 63u) / 64u;
        SDL_DispatchGPUCompute(compute_pass, workgroups_x, 1u, 1u);
        compute_pass.end();

        // Invalidate any prior completed entry aliasing these same destination buffers,
        // then record this completed cull for read-only reuse by later passes in this frame.
        std::erase_if(cull_state.frame_completed, [&](const SdlThinCullCompleted& prev) {
            return prev.visible_matrices == job.dst_matrices ||
                   prev.indirect_args == job.dst_args ||
                   (job.dst_colors != nullptr && prev.visible_colors == job.dst_colors);
        });
        cull_state.frame_completed.push_back(SdlThinCullCompleted{
            job.mesh_handle,
            job.src_matrices,
            job.src_colors,
            job.index_count,
            job.pool_version,
            job.color_version,
            job.has_color,
            job.params,
            job.dst_matrices,
            job.dst_colors,
            job.dst_args,
            job.stage,
            stage ? job.dst_records : nullptr,
        });

        for (std::uint32_t idx = job.first_item; idx != kNoNextItem; idx = job_items[idx].second) {
            result.items.push_back(SdlThinCullOverride{
                job_items[idx].first,
                job.dst_matrices,
                job.dst_colors,
                job.dst_args,
                job.has_color,
                stage ? job.dst_records : nullptr,
                stage ? stage->program : nullptr,
            });
        }
    }

    return result;
}

} // namespace sdl_scene
} // namespace bbl::pal

#endif
