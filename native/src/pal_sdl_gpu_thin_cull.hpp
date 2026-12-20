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
#include <functional>
#include <memory>
#include <stdexcept>
#include <unordered_map>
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

struct SdlThinCullKey {
    std::uint32_t pass_handle = invalid_handle;
    std::uint32_t pass_layer = 0;
    std::uint32_t mesh_handle = invalid_handle;
    bool operator==(const SdlThinCullKey&) const noexcept = default;
};

struct SdlThinCullKeyHash {
    std::size_t operator()(const SdlThinCullKey& key) const noexcept {
        std::size_t h = std::hash<std::uint32_t>{}(key.pass_handle);
        h ^= std::hash<std::uint32_t>{}(key.pass_layer) +
             static_cast<std::size_t>(0x9e3779b97f4a7c15ULL) + (h << 6u) + (h >> 2u);
        h ^= std::hash<std::uint32_t>{}(key.mesh_handle) +
             static_cast<std::size_t>(0x9e3779b97f4a7c15ULL) + (h << 6u) + (h >> 2u);
        return h;
    }
};

struct SdlThinCullEntry {
    OwnedSdlBuffer visible_matrices{};
    OwnedSdlBuffer visible_colors{};
    OwnedSdlBuffer indirect_args{};
    std::uint32_t capacity = 0;
};

struct GpuThinCullState {
    SDL_GPUDevice* device = nullptr;
    GpuBufferUploadBatch uploads;
    std::shared_ptr<SdlComputePipeline> pipeline_no_color{};
    std::shared_ptr<SdlComputePipeline> pipeline_color{};
    std::unordered_map<SdlThinCullKey, SdlThinCullEntry, SdlThinCullKeyHash> entries{};
    std::vector<SDL_GPUBuffer*> scratch_ro{};
    std::vector<SDL_GPUStorageBufferReadWriteBinding> scratch_rw{};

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

/** Matches `computeLocalSphere` in `thin-instance-gpu-culling.ts`. */
inline bool compute_thin_cull_local_sphere(const Engine& engine, const MeshRecord& record,
                                           std::array<float, 4>& out) {
    bool has_min = false;
    bool has_max = false;
    Vec3 minimum{};
    Vec3 maximum{};
    if (record.has_bounds && record.geometry < engine.geometries.size()) {
        const ModelGeometry& geometry = engine.geometries[record.geometry];
        minimum = geometry.bounds_min;
        maximum = geometry.bounds_max;
        has_min = true;
        has_max = true;
    }
    if (const auto override_min = read_mesh_bound_override(record.bounds_min_override)) {
        minimum = *override_min;
        has_min = true;
    }
    if (const auto override_max = read_mesh_bound_override(record.bounds_max_override)) {
        maximum = *override_max;
        has_max = true;
    }
    if (!has_min || !has_max)
        return false;
    if (!std::isfinite(minimum.x) || !std::isfinite(minimum.y) || !std::isfinite(minimum.z) ||
        !std::isfinite(maximum.x) || !std::isfinite(maximum.y) || !std::isfinite(maximum.z) ||
        minimum.x > maximum.x || minimum.y > maximum.y || minimum.z > maximum.z) {
        return false;
    }
    const float cx = minimum.x * 0.5f + maximum.x * 0.5f;
    const float cy = minimum.y * 0.5f + maximum.y * 0.5f;
    const float cz = minimum.z * 0.5f + maximum.z * 0.5f;
    const float dx = maximum.x - cx;
    const float dy = maximum.y - cy;
    const float dz = maximum.z - cz;
    const float radius = std::sqrt(dx * dx + dy * dy + dz * dz);
    if (!std::isfinite(cx) || !std::isfinite(cy) || !std::isfinite(cz) || !std::isfinite(radius))
        return false;
    out = {cx, cy, cz, radius};
    return true;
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
    if (!slot) {
        slot = load_sdl_gpu_compute_pipeline(
            cull_state.device,
            has_color ? "thin-instance-cull-color.comp" : "thin-instance-cull.comp",
            has_color ? "mainColor" : "main");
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
                           const Scene& draw_context, Engine& engine, std::uint32_t pass_handle,
                           std::uint32_t pass_layer, const std::array<float, 16>& view_projection,
                           const ShaderPassMatrices& pass_matrices,
                           const upstream::RenderDrawList& opaque_list,
                           std::vector<GpuMesh>& draw_meshes, BindBuffers bind_thin_buffers,
                           bool allow_colors = true) {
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

    struct CullJob {
        SdlThinCullKey key{};
        std::vector<std::size_t> item_indices{};
        SDL_GPUBuffer* src_matrices = nullptr;
        SDL_GPUBuffer* src_colors = nullptr;
        SDL_GPUBuffer* dst_matrices = nullptr;
        SDL_GPUBuffer* dst_colors = nullptr;
        SDL_GPUBuffer* dst_args = nullptr;
        std::uint32_t target_capacity = 0u;
        bool has_color = false;
        ThinCullParams params{};
    };

    if (!state.thin_cull) {
        state.thin_cull.reset(new GpuThinCullState(state.device));
    }
    GpuThinCullState& cull_state = *state.thin_cull;
    std::vector<CullJob> jobs{};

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
        const SdlThinCullKey key{pass_handle, pass_layer, draw.item.mesh.value};
        auto existing = std::find_if(jobs.begin(), jobs.end(),
                                     [&](const CullJob& queued) { return queued.key == key; });
        if (existing != jobs.end()) {
            if (std::find(existing->item_indices.begin(), existing->item_indices.end(),
                          draw.item_index) == existing->item_indices.end()) {
                existing->item_indices.push_back(draw.item_index);
            }
            if (has_color && !existing->has_color) {
                SdlThinCullEntry& entry = cull_state.entries[key];
                detail::ensure_thin_cull_entry_buffers(state.device, entry,
                                                       existing->target_capacity, true);
                existing->src_colors = src_colors;
                existing->dst_colors = entry.visible_colors.get();
                existing->has_color = true;
            }
            continue;
        }

        const MeshRecord& record = handle_at(engine.meshes, draw.item.mesh);
        std::array<float, 4> local_sphere{};
        if (!detail::compute_thin_cull_local_sphere(engine, record, local_sphere))
            continue;

        const std::uint32_t pool_capacity =
            mesh.thin_pool->capacity > 0.0 ? gpu_u32(gpu_size(mesh.thin_pool->capacity)) : 0u;
        const std::uint32_t target_capacity = (std::max)(instance_count, pool_capacity);

        SdlThinCullEntry& entry = cull_state.entries[key];
        detail::ensure_thin_cull_entry_buffers(state.device, entry, target_capacity, has_color);

        const std::array<std::uint32_t, 5> reset_args{mesh.index_count, 0u, 0u, 0u, 0u};
        cull_state.uploads.update(entry.indirect_args.get(), reset_args.data(), sizeof(reset_args));

        CullJob job{};
        job.key = key;
        job.item_indices.push_back(draw.item_index);
        job.src_matrices = mesh.instances;
        job.src_colors = src_colors;
        job.dst_matrices = entry.visible_matrices.get();
        job.dst_colors = has_color ? entry.visible_colors.get() : nullptr;
        job.dst_args = entry.indirect_args.get();
        job.target_capacity = target_capacity;
        job.has_color = has_color;
        job.params.planes = planes;
        job.params.mesh_world = upstream::mesh_world_matrix(engine, record);
        job.params.local_sphere = local_sphere;
        job.params.count = instance_count;
        job.params.bounds_pad = static_cast<float>(mesh.thin_pool->cull_bounds_pad);
        jobs.push_back(std::move(job));
    }

    if (jobs.empty())
        return result;

    // Reset all indirect argument buffers for this pass in one batched copy pass.
    cull_state.uploads.record(command);

    result.items.reserve(jobs.size());
    for (const CullJob& job : jobs) {
        const SdlComputePipeline& pipeline =
            detail::thin_cull_pipeline(cull_state, job.has_color);
        if (pipeline.counts[0] != 0u || pipeline.counts[1] != 0u || pipeline.counts[3] != 0u) {
            throw std::runtime_error(
                "Unexpected texture/sampler slot in thin-instance cull shader.");
        }
        cull_state.scratch_ro.assign(pipeline.counts[2], nullptr);
        cull_state.scratch_rw.assign(pipeline.counts[4], {});

        for (const SdlComputeSlot& slot : pipeline.slots) {
            if (slot.group != 0u)
                throw std::runtime_error("Unexpected bind group in thin-instance cull shader.");
            if (slot.kind == 'b' && slot.binding == 3u) {
                SdlGpuWriteDevice{}.write_compute_uniform(
                    command, slot.index, &job.params, static_cast<Uint32>(sizeof(ThinCullParams)));
            } else if (slot.kind == 'r' && slot.binding == 0u) {
                cull_state.scratch_ro.at(slot.index) = job.src_matrices;
            } else if (slot.kind == 'r' && slot.binding == 4u) {
                cull_state.scratch_ro.at(slot.index) = job.src_colors;
            } else if (slot.kind == 'w' && slot.binding == 1u) {
                cull_state.scratch_rw.at(slot.index) = {job.dst_matrices, false, 0, 0, 0};
            } else if (slot.kind == 'w' && slot.binding == 2u) {
                cull_state.scratch_rw.at(slot.index) = {job.dst_args, false, 0, 0, 0};
            } else if (slot.kind == 'w' && slot.binding == 5u) {
                cull_state.scratch_rw.at(slot.index) = {job.dst_colors, false, 0, 0, 0};
            } else {
                throw std::runtime_error("Unexpected slot binding in thin-instance cull shader.");
            }
        }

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

        for (const std::size_t item_index : job.item_indices) {
            result.items.push_back(SdlThinCullOverride{
                item_index,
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
