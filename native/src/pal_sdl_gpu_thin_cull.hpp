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
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <stdexcept>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::pal {
inline namespace sdl_scene {

/** Exact 192-byte uniform block matching `CullParams` in `thin-instance-gpu-culling.ts`. */
struct alignas(16) ThinCullParams {
    std::array<std::array<float, 4>, 6> planes{};
    std::array<float, 16> mesh_world{};
    std::array<float, 4> local_sphere{};
    std::uint32_t count = 0;
    float bounds_pad = 0.0f;
    std::uint32_t pad[2]{};
};

static_assert(sizeof(ThinCullParams) == 192);
static_assert(offsetof(ThinCullParams, mesh_world) == 96);
static_assert(offsetof(ThinCullParams, local_sphere) == 160);
static_assert(offsetof(ThinCullParams, count) == 176);
static_assert(offsetof(ThinCullParams, bounds_pad) == 180);

/**
 * One mesh's cull outputs, shared by every pass that culls it. A pass's cull and the draws
 * reading it are recorded back to back, so a later pass rewrites the same buffers in place:
 * the command stream orders the write after the earlier pass's reads.
 */
struct SdlThinCullEntry {
    OwnedSdlBuffer visible_matrices{};
    OwnedSdlBuffer visible_colors{};
    OwnedSdlBuffer indirect_args{};
    std::uint32_t capacity = 0;
};

struct SdlThinCullJob {
    std::uint32_t mesh_handle = invalid_handle;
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

struct GpuThinCullState {
    SDL_GPUDevice* device = nullptr;
    GpuBufferUploadBatch uploads;
    std::shared_ptr<SdlComputePipeline> pipeline_no_color{};
    std::shared_ptr<SdlComputePipeline> pipeline_color{};
    SdlThinCullPipelineLayout layout_no_color{};
    SdlThinCullPipelineLayout layout_color{};
    /** Keyed by mesh handle. */
    std::unordered_map<std::uint32_t, SdlThinCullEntry> entries{};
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

inline SdlThinCullPipelineLayout
resolve_thin_cull_pipeline_layout(const SdlComputePipeline& pipeline, bool has_color) {
    if (pipeline.counts[0] != 0u || pipeline.counts[1] != 0u || pipeline.counts[3] != 0u) {
        throw std::runtime_error("Unexpected texture/sampler slot in thin-instance cull shader.");
    }
    SdlThinCullPipelineLayout layout{};
    layout.ro_count = pipeline.counts[2];
    layout.rw_count = pipeline.counts[4];
    for (const SdlComputeSlot& slot : pipeline.slots) {
        if (slot.group != 0u)
            throw std::runtime_error("Unexpected bind group in thin-instance cull shader.");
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
            throw std::runtime_error("Unexpected slot binding in thin-instance cull shader.");
        }
    }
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
            entry.visible_colors = create_thin_cull_buffer(device, vertex_storage_usage,
                                                           color_bytes,
                                                           "SDL_CreateGPUBuffer thin-cull colors");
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

inline const SdlComputePipeline& thin_cull_pipeline(GpuThinCullState& cull_state, bool has_color) {
    auto& slot = has_color ? cull_state.pipeline_color : cull_state.pipeline_no_color;
    auto& layout = has_color ? cull_state.layout_color : cull_state.layout_no_color;
    if (!slot) {
        slot = load_sdl_gpu_compute_pipeline(
            cull_state.device,
            has_color ? "thin-instance-cull-color.comp" : "thin-instance-cull.comp",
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
 */
template <class BindBuffers>
inline SdlThinCullPassOverrides
run_sdl_thin_instance_cull(GpuState& state, SDL_GPUCommandBuffer* command,
                           const Scene& draw_context, Engine& engine,
                           const std::array<float, 16>& view_projection,
                           const ShaderPassMatrices& pass_matrices,
                           const upstream::RenderDrawList& opaque_list,
                           std::vector<GpuMesh>& draw_meshes, BindBuffers bind_thin_buffers,
                           bool allow_colors = true) {
    SdlThinCullPassOverrides result{};
    const auto cull_detail = state.frame0_enc_details.scope(Frame0EncodeDetail::thin_cull);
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
    {
        const auto sync_detail = state.frame0_enc_details.scope(Frame0EncodeDetail::thin_sync);
        update_material_bindings(draw_context, engine, opaque_list, pass_matrices, draw_meshes,
                                 bind_thin_buffers);
    }
    result.opaque_bindings_synced = true;

    if (!state.thin_cull) {
        state.thin_cull.reset(new GpuThinCullState(state.device));
    }
    GpuThinCullState& cull_state = *state.thin_cull;
    if (cull_state.cached_frame_serial != state.encode_frame_serial) {
        cull_state.frame_completed.clear();
        cull_state.cached_frame_serial = state.encode_frame_serial;
    }
    auto& jobs = cull_state.scratch_jobs;
    auto& job_items = cull_state.scratch_job_items;
    jobs.clear();
    job_items.clear();

    // Sizes a mesh's shared outputs; a buffer it replaces leaves this frame's reusable culls.
    const auto ensure_entry = [&](SdlThinCullEntry& entry, std::uint32_t capacity, bool has_color) {
        const SDL_GPUBuffer* const matrices = entry.visible_matrices.get();
        const SDL_GPUBuffer* const colors = entry.visible_colors.get();
        detail::ensure_thin_cull_entry_buffers(state.device, entry, capacity, has_color);
        const bool matrices_replaced = matrices && matrices != entry.visible_matrices.get();
        const bool colors_replaced = colors && colors != entry.visible_colors.get();
        if (!matrices_replaced && !colors_replaced)
            return;
        std::erase_if(cull_state.frame_completed, [&](const SdlThinCullCompleted& prev) {
            return (matrices_replaced && prev.visible_matrices == matrices) ||
                   (colors_replaced && prev.visible_colors == colors);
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

        SDL_GPUBuffer* src_colors = nullptr;
        bool has_color = false;
#if BBLITE_GPU_INSTANCE_COLORS
        if (allow_colors && draw.item.material_kind != upstream::RenderMaterialKind::node &&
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
        const std::uint32_t mesh_handle = draw.item.mesh.value;
        auto existing = std::find_if(jobs.begin(), jobs.end(), [&](const SdlThinCullJob& queued) {
            return queued.mesh_handle == mesh_handle;
        });
        if (existing != jobs.end()) {
            add_job_item(*existing, draw.item_index);
            if (has_color && !existing->has_color) {
                SdlThinCullEntry& entry = cull_state.entries[mesh_handle];
                ensure_entry(entry, existing->target_capacity, true);
                existing->src_colors = src_colors;
                existing->dst_colors = entry.visible_colors.get();
                existing->color_version = mesh.thin_pool->color_version;
                existing->has_color = true;
            }
            continue;
        }

        const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
        std::array<float, 4> local_sphere{};
        if (!compute_mesh_local_bounding_sphere(engine, record, local_sphere))
            continue;

        ThinCullParams params{};
        params.planes = planes;
        params.mesh_world = upstream::mesh_world_matrix(engine, record);
        params.local_sphere = local_sphere;
        params.count = instance_count;
        params.bounds_pad = static_cast<float>(mesh.thin_pool->cull_bounds_pad);
        const double pool_version = mesh.thin_pool->version;
        const double color_version = has_color ? mesh.thin_pool->color_version : 0.0;

        // Cross-pass reuse within the same encode frame: if an earlier pass already ran
        // bit-identical frustum culling for this mesh/frustum/transform/bounds, bind its
        // read-only output buffers directly (zero copy pass, zero compute dispatch, zero barrier).
        const auto completed = std::find_if(
            cull_state.frame_completed.begin(), cull_state.frame_completed.end(),
            [&](const SdlThinCullCompleted& prev) {
                if (prev.mesh_handle != mesh_handle ||
                    prev.src_matrices != mesh.instances || prev.index_count != mesh.index_count ||
                    (has_color && (!prev.has_color || prev.src_colors != src_colors))) {
                    return false;
                }
                if (std::memcmp(&prev.pool_version, &pool_version, sizeof(pool_version)) != 0)
                    return false;
                if (has_color &&
                    std::memcmp(&prev.color_version, &color_version, sizeof(color_version)) != 0) {
                    return false;
                }
                return std::memcmp(&prev.params, &params, sizeof(ThinCullParams)) == 0;
            });
        if (completed != cull_state.frame_completed.end()) {
            if (!result.find(draw.item_index)) {
                result.items.push_back(SdlThinCullOverride{
                    draw.item_index,
                    completed->visible_matrices,
                    has_color ? completed->visible_colors : nullptr,
                    completed->indirect_args,
                    has_color,
                });
            }
            continue;
        }

        const std::uint32_t pool_capacity =
            mesh.thin_pool->capacity > 0.0 ? gpu_u32(gpu_size(mesh.thin_pool->capacity)) : 0u;
        const std::uint32_t target_capacity = (std::max)(instance_count, pool_capacity);

        SdlThinCullEntry& entry = cull_state.entries[mesh_handle];
        ensure_entry(entry, target_capacity, has_color);

        // In place, like the dispatch's own writes: cycling would allocate a backing buffer
        // for every pass that culls the mesh in this command buffer.
        const std::array<std::uint32_t, 5> reset_args{mesh.index_count, 0u, 0u, 0u, 0u};
        cull_state.uploads.update(entry.indirect_args.get(), 0u, reset_args.data(),
                                  sizeof(reset_args));

        SdlThinCullJob job{};
        job.mesh_handle = mesh_handle;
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
        const SdlComputePipeline& pipeline =
            detail::thin_cull_pipeline(cull_state, job.has_color);
        const SdlThinCullPipelineLayout& layout =
            job.has_color ? cull_state.layout_color : cull_state.layout_no_color;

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

        SdlGpuWriteDevice{}.write_compute_uniform(
            command, layout.uniform_slot, &job.params, static_cast<Uint32>(sizeof(ThinCullParams)));

        SdlComputePass compute_pass{SDL_BeginGPUComputePass(
            command, nullptr, 0u, cull_state.scratch_rw.data(),
            static_cast<Uint32>(cull_state.scratch_rw.size()))};
        if (!compute_pass)
            gpu_error("SDL_BeginGPUComputePass thin-instance cull");
        SDL_BindGPUComputePipeline(compute_pass, pipeline.handle);
        if (!cull_state.scratch_ro.empty()) {
            SDL_BindGPUComputeStorageBuffers(compute_pass, 0u, cull_state.scratch_ro.data(),
                                             static_cast<Uint32>(cull_state.scratch_ro.size()));
        }
        const Uint32 workgroups_x = (job.params.count + 63u) / 64u;
        SDL_DispatchGPUCompute(compute_pass, workgroups_x, 1u, 1u);
        compute_pass.end();

        // Invalidate any prior completed entry aliasing these same destination buffers,
        // then record this completed cull for read-only reuse by later passes in this frame.
        std::erase_if(cull_state.frame_completed, [&](const SdlThinCullCompleted& prev) {
            return prev.visible_matrices == job.dst_matrices || prev.indirect_args == job.dst_args ||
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
        });

        for (std::uint32_t idx = job.first_item; idx != kNoNextItem; idx = job_items[idx].second) {
            result.items.push_back(SdlThinCullOverride{
                job_items[idx].first,
                job.dst_matrices,
                job.dst_colors,
                job.dst_args,
                job.has_color,
            });
        }
    }

    return result;
}

} // namespace sdl_scene
} // namespace bbl::pal

#endif
