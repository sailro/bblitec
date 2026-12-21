// A scene frame's synchronization, the one order both scene backends
// instantiate: sprite contexts, overlay and scene plans, the per-row mesh
// refresh, storage publication, the upload submit, the camera advance, the
// scene pass's camera and transparent sort, the renderables that read that
// camera, and the backend's own pass-block writes. The backend supplies the
// GPU operations; nothing here names an API.
#pragma once

#include <bblite/features/has_text.hpp>
#include <bblite/features/mesh_attribute_update.hpp>
#include <bblite/features/mesh_geometry_update.hpp>
#include <bblite/features/refreshed_task_overrides.hpp>
#include <bblite/features/shader_external_textures.hpp>
#include <bblite/features/has_material_plugin_textures.hpp>
#include <bblite/features/texture_pixel_writes.hpp>
#include <bblite/features/workers.hpp>

#include <bblite/runtime.hpp>
#include <bblite/pal_frame_driver.hpp>
#include <bblite/pal_iteration.hpp>
#include <bblite/pal_native_workers.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <functional>
#include <iterator>
#include <memory>
#include <optional>
#include <span>
#include <stdexcept>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include "pal_camera_controls.hpp"
#include "pal_gpu_images.hpp"
#include "pal_gpu_surface.hpp"
#include "pal_gpu_vertex.hpp"
#include "pal_gpu_materials.hpp"
#if BBLITE_SHADOW_RECEIVERS
#include "pal_gpu_shadows.hpp"
#endif
#include "pal_texture_upload_cache.hpp"
#include "pal_gpu_pipeline.hpp"
#include "pal_pass_camera.hpp"
#include "pal_runtime_trace.hpp"
#if BBLITE_HAS_TEXT
#include <bblite/text_gpu.hpp>
#include "pal_text_scene.hpp"
#endif

namespace bbl::pal {

/**
 * A scene task's draw lists, recorded as both backends record them: a
 * refreshed task orders its rebind's renderables first, and the record
 * marks the task built.
 */
inline upstream::RenderDrawLists record_task_draw_lists(const upstream::RenderPlan& plan,
                                                        const Engine& engine,
                                                        FrameTaskRecord& task) {
#if BBLITE_REFRESHED_TASK_OVERRIDES
    order_refreshed_render_task(task);
#endif
    upstream::RenderDrawLists lists = upstream::build_render_task_draw_lists(plan, engine, task);
    if (task.kind == FrameTaskKind::geometry && task.geometry.meshes) {
        const auto& allowed = *task.geometry.meshes;
        const auto filter_list = [&](upstream::RenderDrawList& list) {
            const auto excluded = [&](const upstream::RenderDrawCommand& cmd) {
                return std::find(allowed.begin(), allowed.end(), cmd.item.mesh) == allowed.end();
            };
            list.commands.erase(
                std::remove_if(list.commands.begin(), list.commands.end(), excluded),
                list.commands.end());
            list.binding_updates.erase(
                std::remove_if(list.binding_updates.begin(), list.binding_updates.end(), excluded),
                list.binding_updates.end());
        };
        filter_list(lists.opaque);
        filter_list(lists.transparent);
    }
    if (task.record_state == FrameTaskRecordState::queued)
        task.record_state = FrameTaskRecordState::recorded;
    task.render_meshes_dirty = false;
    return lists;
}

/** Retain one upload per material reached by the current task populations. */
template <typename SharedTextures, typename TaskLists, typename Ensure>
void retain_task_shader_textures(const std::vector<std::shared_ptr<Scene>>& scenes,
                                 std::vector<std::unique_ptr<SharedTextures>>& cache,
                                 TaskLists task_lists, Ensure ensure) {
    for (const auto& textures : cache) {
        if (textures->task_user) {
            auto* retained = textures.get();
            release_shared_user(retained, "Task shader texture reference count underflow.");
            textures->task_user = false;
        }
    }
    std::unordered_set<std::uint32_t> retained;
    for (const auto& scene : scenes)
        for (const TaskHandle task : scene->frame_passes()) {
            const auto& lists = task_lists(task);
            for (const auto* list : {&lists.opaque, &lists.transparent})
                for (const auto& draw : list->commands) {
                    if (draw.item.material_kind != upstream::RenderMaterialKind::shader)
                        continue;
                    if (!retained.insert(draw.item.material.value).second)
                        continue;
                    auto& textures = ensure(draw.item.material);
                    if (!textures.task_user) {
                        ++textures.users;
                        textures.task_user = true;
                    }
                }
        }
}

/**
 * Jobs contain native GPU data only; their owner outlives this preparation.
 * They run as one piece of native work, yielding to the realm until it
 * finishes, or in place, between startup-budget yields, in worker-free
 * builds and when `native` is false. The first `advance` starts them, so a
 * caller can start several preparations before awaiting any.
 */
#if BBLITE_WORKERS
/** Run `jobs` synchronously across `NativeWorkers` (or inline when <= 1 job or on a worker). */
inline void run_parallel_native_jobs(std::vector<std::function<void()>> jobs) {
    if (jobs.empty())
        return;
    if (jobs.size() == 1u || detail::on_native_worker) {
        for (const auto& job : jobs)
            job();
        return;
    }
    const std::size_t worker_count = std::min(jobs.size(), NativeWorkers::instance().capacity());
    if (worker_count <= 1u) {
        for (const auto& job : jobs)
            job();
        return;
    }
    struct SharedBatch {
        std::vector<std::function<void()>> jobs;
        std::atomic<std::size_t> next{0};
    };
    auto batch = std::make_shared<SharedBatch>();
    batch->jobs = std::move(jobs);
    std::vector<NativeWork<void>> pending;
    pending.reserve(worker_count);
    for (std::size_t worker = 0; worker < worker_count; ++worker) {
        pending.push_back(start_native_work([batch] {
            for (;;) {
                const std::size_t index = batch->next.fetch_add(1, std::memory_order_relaxed);
                if (index >= batch->jobs.size())
                    break;
                batch->jobs[index]();
            }
        }));
    }
    std::exception_ptr first_error;
    for (NativeWork<void>& work : pending) {
        try {
            work.get();
        } catch (...) {
            if (!first_error)
                first_error = std::current_exception();
        }
    }
    if (first_error)
        std::rethrow_exception(first_error);
}
#endif

inline Iteration<bool> run_native_preparation(std::vector<std::function<void()>> jobs,
                                              [[maybe_unused]] bool native = true,
                                              [[maybe_unused]] bool parallel = false) {
#if BBLITE_WORKERS
    if (native && !jobs.empty()) {
        const std::size_t worker_count =
            parallel && jobs.size() > 1u && !detail::on_native_worker
                ? std::min(jobs.size(), NativeWorkers::instance().capacity())
                : 1u;
        if (worker_count <= 1u) {
            auto signal = std::make_shared<SetupSignal>();
            auto pending = start_native_work(
                [jobs = std::move(jobs)] {
                    for (const auto& create : jobs)
                        create();
                },
                [signal] { signal->notify(); });
            while (!pending.ready()) {
                if (FrameDriver::park_setup_on(*signal))
                    continue;
                co_yield false;
            }
            pending.get();
            co_return true;
        }
        struct SharedBatch {
            std::vector<std::function<void()>> jobs;
            std::atomic<std::size_t> next{0};
            std::atomic<std::size_t> remaining{0};
            SetupSignal signal;
        };
        auto batch = std::make_shared<SharedBatch>();
        batch->jobs = std::move(jobs);
        batch->remaining.store(worker_count, std::memory_order_relaxed);
        std::vector<NativeWork<void>> pending;
        pending.reserve(worker_count);
        for (std::size_t worker = 0; worker < worker_count; ++worker) {
            pending.push_back(start_native_work(
                [batch] {
                    for (;;) {
                        const std::size_t index =
                            batch->next.fetch_add(1, std::memory_order_relaxed);
                        if (index >= batch->jobs.size())
                            break;
                        batch->jobs[index]();
                    }
                },
                [batch] {
                    if (batch->remaining.fetch_sub(1, std::memory_order_acq_rel) == 1u)
                        batch->signal.notify();
                }));
        }
        while (std::any_of(pending.begin(), pending.end(),
                           [](const NativeWork<void>& work) { return !work.ready(); })) {
            if (FrameDriver::park_setup_on(batch->signal))
                continue;
            co_yield false;
        }
        std::exception_ptr first_error;
        for (NativeWork<void>& work : pending) {
            try {
                work.get();
            } catch (...) {
                if (!first_error)
                    first_error = std::current_exception();
            }
        }
        if (first_error)
            std::rethrow_exception(first_error);
        co_return true;
    }
#endif
    StartupWorkBudget budget;
    for (const auto& create : jobs) {
        create();
        if (budget.exhausted()) {
            co_yield false;
            budget.resume();
        }
    }
    co_return true;
}

#if BBLITE_WORKERS
/** Fast content hash consistent with `same_texture_image` for O(1) scene texture deduplication. */
inline std::size_t prepared_texture_source_hash(const TextureData& data, bool srgb,
                                                std::array<std::uint8_t, 4> fallback) noexcept {
    return static_cast<std::size_t>(texture_image_hash(data, srgb, fallback));
}
#endif

/**
 * Setup's material images: every new one the `plans`' rows bind, decoded and
 * uploaded through `cache` as one piece of native work, so the rows' uploads
 * that follow find them there and never wait. The result holds the images
 * until those bindings acquire them; the cache holds none. Worker-free builds,
 * and `native` false, prepare nothing here: each row's upload then creates its
 * own.
 */
template <typename Resource, typename Prepare>
Iteration<std::vector<std::shared_ptr<Resource>>>
prepare_scene_textures(const Engine& engine, std::vector<const upstream::RenderPlan*> plans,
                       TextureUploadCache<Resource>& cache, Prepare prepare,
                       [[maybe_unused]] bool native = true,
                       [[maybe_unused]] bool inline_upload = false) {
#if BBLITE_WORKERS
    std::vector<PreparedSceneTextureSource> sources;
    std::unordered_map<std::size_t, std::vector<std::size_t>> dedup_buckets;
    const auto add = [&](const TextureData& data, bool srgb, std::array<std::uint8_t, 4> fallback) {
        if (data.gpu_source || data.render_source)
            return;
        const std::size_t hash = prepared_texture_source_hash(data, srgb, fallback);
        auto& bucket = dedup_buckets[hash];
        for (const std::size_t existing_index : bucket) {
            const auto& other = sources[existing_index];
            if (other.srgb == srgb && other.fallback == fallback &&
                same_texture_image(data, other.data))
                return;
        }
        if (cache.find(data, srgb, fallback))
            return;
        bucket.push_back(sources.size());
        sources.push_back({data, srgb, fallback, std::nullopt});
    };
    if (!native)
        plans.clear();
    struct VisitedMaterialKey {
        const void* material = nullptr;
        upstream::RenderMaterialKind kind{};
        bool operator==(const VisitedMaterialKey&) const noexcept = default;
    };
    struct VisitedMaterialKeyHash {
        std::size_t operator()(const VisitedMaterialKey& key) const noexcept {
            return (static_cast<std::size_t>(reinterpret_cast<std::uintptr_t>(key.material)) *
                    0x9e3779b97f4a7c15ULL) ^
                   (static_cast<std::size_t>(key.kind) * 0x517cc1b727220a95ULL);
        }
    };
    std::unordered_set<VisitedMaterialKey, VisitedMaterialKeyHash> visited_materials;
    static const TextureData empty_texture{};
    const auto collect_material = [&](const MaterialRecord* material,
                                      upstream::RenderMaterialKind kind) {
        if (!material)
            return;
        if (!visited_materials.emplace(VisitedMaterialKey{material, kind}).second)
            return;
        const bool standard = kind == upstream::RenderMaterialKind::standard;
        if (standard || kind == upstream::RenderMaterialKind::pbr)
            for (const auto& slot : upstream::material_texture_slots)
                if (slot.slot != upstream::material_texture_no_slot) {
                    const auto* data = material_slot_texture(*material, slot.source, standard);
                    const TextureData& image_data = data ? *data : empty_texture;
                    add(image_data, material_slot_srgb(data, slot.fallback, material, standard),
                        material_slot_fallback(slot.fallback, material, standard));
                }
        if (material->node_material) {
            for (const auto& texture : material->shader_textures)
                add(texture.data, texture.data.srgb, {255, 255, 255, 255});
        } else if (material->shader_material) {
            if (material->shader_view_slots) {
                const std::size_t slot_count = material->shader_view_slots->samplers.size();
                for (std::size_t slot = 0; slot < slot_count; ++slot) {
                    const auto owner =
                        shader_slot_owner(engine, *material, ShaderDeclarationList::samplers,
                                          static_cast<std::uint32_t>(slot));
                    if (owner.slot < owner.material.shader_textures.size() &&
                        !shader_slot_binds_per_draw(owner.material, owner.slot)) {
                        const auto& texture = owner.material.shader_textures[owner.slot];
                        add(texture.data, texture.data.srgb, {255, 255, 255, 255});
                    }
                }
            } else {
                for (std::size_t slot = 0; slot < material->shader_textures.size(); ++slot) {
                    if (!shader_slot_binds_per_draw(*material, slot)) {
                        const auto& texture = material->shader_textures[slot];
                        add(texture.data, texture.data.srgb, {255, 255, 255, 255});
                    }
                }
            }
        }
#if BBLITE_HAS_MATERIAL_PLUGIN_TEXTURES
        for (const auto& texture : material->plugin_textures)
            add(texture.data, texture.data.srgb, {255, 255, 255, 255});
#endif
    };
    for (const upstream::RenderPlan* plan : plans)
        for (const upstream::RenderItem& item : plan->items)
            collect_material(handle_find(engine.materials, item.material), item.material_kind);
    if (native) {
        // Also batch textures referenced by render-task material overrides (`task.render_meshes`)
        // so `retain_task_shader_textures` hits the shared upload cache instead of synchronous
        // per-texture fallback submits.
        for (const FrameTaskRecord& task : engine.frame_tasks) {
            if (task.disposed || task.slot_retired || task.kind != FrameTaskKind::render ||
                task.render_meshes.empty())
                continue;
            for (const RenderTaskMesh& entry : task.render_meshes) {
                MaterialHandle material_handle = entry.material;
                if (entry.follows_material) {
                    if (const auto* mesh = handle_find(engine.meshes, entry.mesh))
                        material_handle = mesh->material;
                }
                const auto* material = handle_find(engine.materials, material_handle);
                if (!material)
                    continue;
                const upstream::RenderMaterialKind kind =
                    material->shader_material     ? upstream::RenderMaterialKind::shader
                    : material->node_material     ? upstream::RenderMaterialKind::node
                    : material->standard_material ? upstream::RenderMaterialKind::standard
                                                  : upstream::RenderMaterialKind::pbr;
                collect_material(material, kind);
            }
        }
    }
    if (!sources.empty()) {
        // Phase 1: parallel CPU image decode across NativeWorkers (never waiting inside a worker).
        // Deduplicate decode tasks by image content (`same_texture_image`, independent of `srgb`
        // and `fallback`) so identical encoded images referenced with different upload keys are
        // decoded once and fanned out to all matching sources.
        struct SharedDecode {
            std::vector<PreparedSceneTextureSource> sources;
            std::vector<std::size_t> decode_indices;
            std::vector<std::pair<std::size_t, std::size_t>> decode_fanout;
            std::atomic<std::size_t> next{0};
        };
        auto shared = std::make_shared<SharedDecode>();
        shared->sources = std::move(sources);
        shared->decode_indices.reserve(shared->sources.size());
        std::unordered_map<std::size_t, std::vector<std::size_t>> decode_content_buckets;
        std::size_t inline_rgba_bytes = 0;
        constexpr std::size_t inline_predecoded_budget = 256u * 1024u;
        for (std::size_t i = 0; i < shared->sources.size(); ++i) {
            const TextureData& data = shared->sources[i].data;
            if (!data.float_texels && data.compressed.mips.empty()) {
                if (!data.has_image()) {
                    // Build 1x1 fallback texels inline so fallback-only batches skip worker wakeup.
                    shared->sources[i].decoded =
                        decode_uploadable_image(data, shared->sources[i].fallback);
                    continue;
                }
                const std::size_t content_hash =
                    prepared_texture_source_hash(data, false, {0, 0, 0, 0});
                auto& content_bucket = decode_content_buckets[content_hash];
                std::optional<std::size_t> representative;
                for (const std::size_t candidate : content_bucket) {
                    if (same_texture_image(data, shared->sources[candidate].data)) {
                        representative = candidate;
                        break;
                    }
                }
                if (representative) {
                    shared->decode_fanout.emplace_back(*representative, i);
                    continue;
                }
                content_bucket.push_back(i);
                const bool predecoded_rgba = data.rgba_width && data.rgba_height &&
                                             !data.invert_y && !data.premultiply_alpha;
                if (predecoded_rgba &&
                    data.bytes.size() <= inline_predecoded_budget - inline_rgba_bytes) {
                    inline_rgba_bytes += data.bytes.size();
                    shared->sources[i].decoded =
                        decode_uploadable_image(data, shared->sources[i].fallback);
                } else {
                    shared->decode_indices.push_back(i);
                }
            }
        }
        if (!shared->decode_indices.empty()) {
            const std::size_t worker_count =
                !detail::on_native_worker
                    ? std::min(shared->decode_indices.size(), NativeWorkers::instance().capacity())
                    : 1u;
            struct DecodeSync {
                std::atomic<std::size_t> remaining;
                SetupSignal signal;
                explicit DecodeSync(std::size_t count) : remaining(count) {}
            };
            auto decode_sync = std::make_shared<DecodeSync>(worker_count);
            std::vector<NativeWork<void>> decode_pending;
            decode_pending.reserve(worker_count);
            for (std::size_t worker = 0; worker < worker_count; ++worker) {
                decode_pending.push_back(start_native_work(
                    [shared] {
                        for (;;) {
                            const std::size_t cursor =
                                shared->next.fetch_add(1, std::memory_order_relaxed);
                            if (cursor >= shared->decode_indices.size())
                                break;
                            PreparedSceneTextureSource& target =
                                shared->sources[shared->decode_indices[cursor]];
                            target.decoded = decode_uploadable_image(target.data, target.fallback);
                        }
                    },
                    [decode_sync] {
                        if (decode_sync->remaining.fetch_sub(1, std::memory_order_acq_rel) == 1u)
                            decode_sync->signal.notify();
                    }));
            }
            while (std::any_of(decode_pending.begin(), decode_pending.end(),
                               [](const NativeWork<void>& work) { return !work.ready(); })) {
                if (FrameDriver::park_setup_on(decode_sync->signal))
                    continue;
                co_yield false;
            }
            std::exception_ptr first_error;
            for (NativeWork<void>& work : decode_pending) {
                try {
                    work.get();
                } catch (...) {
                    if (!first_error)
                        first_error = std::current_exception();
                }
            }
            if (first_error)
                std::rethrow_exception(first_error);
        }
        for (const auto& [representative, target] : shared->decode_fanout) {
            shared->sources[target].decoded = shared->sources[representative].decoded;
        }
        // Phase 2: single batched GPU upload, then cache registration on caller.
        // When `inline_upload` is true and the caller is not on a worker, run on the
        // calling thread so the backend can parallelize staging copies across `NativeWorkers`.
        std::vector<Resource> uploaded;
        if (inline_upload && !detail::on_native_worker) {
            uploaded = prepare(std::span<const PreparedSceneTextureSource>(shared->sources));
        } else {
            auto upload_signal = std::make_shared<SetupSignal>();
            auto upload_pending = start_native_work(
                [shared, prepare = std::move(prepare)] {
                    return prepare(std::span<const PreparedSceneTextureSource>(shared->sources));
                },
                [upload_signal] { upload_signal->notify(); });
            while (!upload_pending.ready()) {
                if (FrameDriver::park_setup_on(*upload_signal))
                    continue;
                co_yield false;
            }
            uploaded = upload_pending.get();
        }
        if (uploaded.size() != shared->sources.size()) {
            throw std::runtime_error("Batched scene texture upload returned unexpected count.");
        }
        std::vector<std::shared_ptr<Resource>> images;
        images.reserve(shared->sources.size());
        for (std::size_t i = 0; i < shared->sources.size(); ++i) {
            const PreparedSceneTextureSource& source = shared->sources[i];
            images.push_back(cache.acquire(source.data, source.srgb, source.fallback,
                                           [&] { return std::move(uploaded[i]); }));
        }
        co_return images;
    }
#else
    static_cast<void>(engine);
    static_cast<void>(plans);
    static_cast<void>(cache);
    static_cast<void>(prepare);
#endif
    co_return {};
}

/** Key identifying one unique pre-packed vertex buffer for a startup mesh upload. */
struct PrepackedSceneMeshKey {
    std::size_t geometry = 0;
    bool gpu_deformation = false;
    bool operator==(const PrepackedSceneMeshKey&) const noexcept = default;
};

struct PrepackedSceneMeshKeyHash {
    std::size_t operator()(const PrepackedSceneMeshKey& key) const noexcept {
        return (key.geometry * 0x9e3779b97f4a7c15ULL) ^
               (key.gpu_deformation ? 0x517cc1b727220a95ULL : 0ULL);
    }
};

struct PrepackedSceneMeshEntry {
    std::vector<GpuVertex> vertices;
    std::optional<SharedGeometryIdentity> identity;
};

using PrepackedSceneMeshMap =
    std::unordered_map<PrepackedSceneMeshKey, PrepackedSceneMeshEntry, PrepackedSceneMeshKeyHash>;

inline const PrepackedSceneMeshMap*& active_prepacked_scene_meshes_slot() noexcept {
    static thread_local const PrepackedSceneMeshMap* current = nullptr;
    return current;
}

inline const PrepackedSceneMeshMap* active_prepacked_scene_meshes() noexcept {
    return active_prepacked_scene_meshes_slot();
}

struct PrepackedSceneMeshScope {
    const PrepackedSceneMeshMap* previous = nullptr;
    explicit PrepackedSceneMeshScope(const PrepackedSceneMeshMap* map) noexcept
        : previous(active_prepacked_scene_meshes_slot()) {
        active_prepacked_scene_meshes_slot() = map;
    }
    ~PrepackedSceneMeshScope() { active_prepacked_scene_meshes_slot() = previous; }
    PrepackedSceneMeshScope(const PrepackedSceneMeshScope&) = delete;
    PrepackedSceneMeshScope& operator=(const PrepackedSceneMeshScope&) = delete;
};

/**
 * Setup's mesh rows, in the order both scene backends run: the plans of the
 * layers (every composited scene after the root; each owns a plan because a
 * draw command indexes one), then the new material images every plan binds
 * (`prepare_scene_textures`), then `upload(item)` for the root plan's rows and
 * each layer's, between startup-budget yields. A layer's topology version is
 * the one its plan was built from.
 */
template <typename Mesh, typename Resource, typename Prepare, typename Upload>
Iteration<bool>
upload_scene_meshes(const Engine& engine, const std::vector<std::shared_ptr<Scene>>& layers,
                    const upstream::RenderPlan& plan, std::vector<Mesh>& meshes,
                    std::vector<upstream::RenderPlan>& overlay_plans,
                    std::vector<std::vector<Mesh>>& overlay_meshes,
                    std::vector<std::uint64_t>& overlay_versions,
                    TextureUploadCache<Resource>& cache, Prepare prepare, Upload upload,
                    bool native = true, bool inline_texture_upload = false,
                    std::vector<std::shared_ptr<Resource>>* retain_prepared = nullptr) {
    std::vector<upstream::RenderPlan> overlays;
    std::vector<std::uint64_t> versions;
    for (std::size_t layer = 1; layer < layers.size(); ++layer) {
        const Scene* overlay_scene = layers[layer].get();
        if (!overlay_scene)
            continue;
        overlays.push_back(upstream::build_render_plan(*overlay_scene, engine));
        validate_render_plan_items(overlays.back());
        versions.push_back(overlay_scene->render_topology_version);
    }
    std::vector<const upstream::RenderPlan*> plans{&plan};
    for (const upstream::RenderPlan& overlay : overlays)
        plans.push_back(&overlay);
#if BBLITE_SHADER_EXTERNAL_TEXTURES
    // The pin binds a packet's external textures as it builds the packet.
    for (const upstream::RenderPlan* checked : plans)
        upstream::require_shader_external_textures(engine, *checked);
#endif
    auto textures = prepare_scene_textures(engine, std::move(plans), cache, prepare, native,
                                           inline_texture_upload);
#if BBLITE_WORKERS
    // Kick off scene texture decode/GPU upload asynchronously so pure-CPU vertex prepacking
    // overlaps with texture preparation instead of waiting serially. Both operate on disjoint
    // immutable state: `prepare_scene_textures` reads materials/textures, while prepacking
    // reads immutable `engine.geometries` / `engine.meshes` and writes per-task outputs.
    bool textures_pending = false;
    if (native && !detail::on_native_worker) {
        FrameDriver::SuspendSetupPark suspend_park;
        textures_pending = textures.advance();
    } else {
        while (textures.advance())
            co_yield false;
    }
    PrepackedSceneMeshMap prepacked_meshes;
    if (native && !detail::on_native_worker) {
        struct PrepackTask {
            PrepackedSceneMeshKey key;
            const ModelGeometry* geometry = nullptr;
            const MeshRecord* mesh = nullptr;
            bool need_identity = false;
            PrepackedSceneMeshEntry result;
        };
        std::vector<PrepackTask> tasks;
        std::unordered_map<PrepackedSceneMeshKey, std::size_t, PrepackedSceneMeshKeyHash>
            task_index;
        std::size_t total_vertices = 0;
        constexpr std::size_t parallel_prepack_min_vertices = 512u;
        const auto collect_plan = [&](const upstream::RenderPlan& rows) {
            for (const upstream::RenderItem& item : rows.items) {
                const ModelGeometry& geometry = engine.geometries[item.geometry];
                const std::size_t vcount = mesh_gpu_vertex_count(geometry);
                if (vcount < parallel_prepack_min_vertices)
                    continue;
                const MeshRecord& mesh_record = handle_at(engine.meshes, item.mesh);
                bool gpu_deform = false;
#if BBLITE_GPU_DEFORMATION
                gpu_deform = mesh_record.gpu_deformation;
#endif
                const bool need_identity =
                    item.material_kind == upstream::RenderMaterialKind::shader &&
                    geometry.attribute_version == 0 && geometry.index_version == 0 &&
                    !(geometry.owned_packed_geometry &&
                      vcount >= shared_geometry_bytes_kept_below);
                const PrepackedSceneMeshKey key{item.geometry, gpu_deform};
                const auto [it, inserted] = task_index.emplace(key, tasks.size());
                if (inserted) {
                    tasks.push_back(PrepackTask{key, &geometry, &mesh_record, need_identity, {}});
                    total_vertices += vcount;
                } else if (need_identity) {
                    tasks[it->second].need_identity = true;
                }
            }
        };
        collect_plan(plan);
        for (const upstream::RenderPlan& overlay : overlays)
            collect_plan(overlay);
        const bool run_parallel_prepack =
            tasks.size() >= 2u && total_vertices >= 2u * parallel_prepack_min_vertices;
        const bool run_overlap_prepack = textures_pending && !tasks.empty();
        if (run_parallel_prepack || run_overlap_prepack) {
            const std::size_t worker_count =
                run_parallel_prepack ? std::min(tasks.size(), NativeWorkers::instance().capacity())
                                     : 1u;
            struct SharedPack {
                std::vector<PrepackTask> tasks;
                std::atomic<std::size_t> next{0};
            };
            auto shared = std::make_shared<SharedPack>();
            shared->tasks = std::move(tasks);
            const auto run_one = [](PrepackTask& task) {
                task.result.vertices = mesh_gpu_vertices(*task.geometry, *task.mesh);
                if (task.need_identity) {
                    task.result.identity = shared_geometry_identity(
                        task.result.vertices, mesh_gpu_indices(*task.geometry));
                }
            };
            const auto worker_drain = [shared, run_one] {
                for (;;) {
                    const std::size_t index =
                        shared->next.fetch_add(1, std::memory_order_relaxed);
                    if (index >= shared->tasks.size())
                        break;
                    run_one(shared->tasks[index]);
                }
            };
            // Run synchronously with cooperative work-stealing so no worker thread can
            // ever outlive raw pointers into `engine.geometries` / `engine.meshes`.
            const std::size_t helper_count = worker_count > 1u ? worker_count - 1u : 0u;
            std::vector<NativeWork<void>> pending;
            pending.reserve(helper_count);
            std::exception_ptr first_error;
            try {
                for (std::size_t helper = 0; helper < helper_count; ++helper)
                    pending.push_back(start_native_work(worker_drain));
                for (;;) {
                    const std::size_t index =
                        shared->next.fetch_add(1, std::memory_order_relaxed);
                    if (index >= shared->tasks.size())
                        break;
                    run_one(shared->tasks[index]);
                    // Non-blocking poll so texture Phase 1 -> Phase 2 GPU upload transitions
                    // immediately without waiting for all vertex prepacking to finish (skipped
                    // when `inline_texture_upload` runs Phase 2 with all workers after prepack).
                    if (textures_pending && !inline_texture_upload) {
                        FrameDriver::SuspendSetupPark suspend_park;
                        textures_pending = textures.advance();
                    }
                }
            } catch (...) {
                if (!first_error)
                    first_error = std::current_exception();
                textures_pending = false;
            }
            for (NativeWork<void>& work : pending) {
                try {
                    work.get();
                } catch (...) {
                    if (!first_error)
                        first_error = std::current_exception();
                }
            }
            if (first_error)
                std::rethrow_exception(first_error);
            prepacked_meshes.reserve(shared->tasks.size());
            for (PrepackTask& task : shared->tasks)
                prepacked_meshes.emplace(task.key, std::move(task.result));
        }
    }
    while (textures_pending) {
        textures_pending = textures.advance();
        if (textures_pending)
            co_yield false;
    }
    auto prepared = textures.result();
#else
    while (textures.advance())
        co_yield false;
    auto prepared = textures.result();
#endif
    StartupWorkBudget budget;
    for (std::size_t layer = 0; layer <= overlays.size(); ++layer) {
        const upstream::RenderPlan& rows = layer == 0 ? plan : overlays[layer - 1];
        std::vector<Mesh> layer_meshes;
        std::vector<Mesh>& uploaded = layer == 0 ? meshes : layer_meshes;
        uploaded.reserve(rows.items.size());
        for (const upstream::RenderItem& item : rows.items) {
            {
#if BBLITE_WORKERS
                PrepackedSceneMeshScope prepack_scope(
                    prepacked_meshes.empty() ? nullptr : &prepacked_meshes);
#endif
                uploaded.push_back(upload(item));
            }
            if (budget.exhausted(250.0)) {
                co_yield false;
                budget.resume();
            }
        }
        if (layer > 0) {
            overlay_plans.push_back(std::move(overlays[layer - 1]));
            overlay_meshes.push_back(std::move(layer_meshes));
            overlay_versions.push_back(versions[layer - 1]);
        }
    }
    if (retain_prepared)
        *retain_prepared = std::move(prepared);
    co_return true;
}

/** Prepare only the plans' reached draws, before frame callbacks or publication. */
template <typename TaskLists, typename Prepare>
Iteration<bool> prepare_scene_pipeline_draws(Engine& engine, const Scene& scene,
                                             const upstream::RenderPlan& plan, TaskLists task_lists,
                                             Prepare prepare) {
    StartupWorkBudget budget;
    auto tasks = scene.frame_passes();
    if (tasks.empty())
        tasks.push_back({});
    for (const TaskHandle handle : tasks) {
        const FrameTaskRecord* task =
            handle.value == invalid_handle ? nullptr : &handle_at(engine.frame_tasks, handle);
        if (task && (!frame_task_executes(*task) || (task->kind != FrameTaskKind::render &&
                                                     task->kind != FrameTaskKind::geometry)))
            continue;
        if (task && task->kind == FrameTaskKind::geometry &&
            upstream::geometry_task_skips(geometry_pass_camera(engine, scene)))
            continue;
        const auto& lists = task ? task_lists(handle) : plan.draw_lists;
        for (const auto* list : {&lists.opaque, &lists.transparent})
            for (const auto& draw : list->commands) {
                if (!handle_find(engine.materials, draw.item.material))
                    continue;
                prepare(draw, task);
                if (budget.exhausted()) {
                    co_yield false;
                    budget.resume();
                }
            }
    }
    co_return true;
}

/**
 * Setup's pipeline preparation, the order both scene backends run: the
 * `background` job (the background arms', or none) starts first and builds
 * beside the material pipelines `prepare` collects from every registered
 * layer's reached draws, which run with the backend's `extra` jobs; both
 * finish before the first frame.
 */
template <typename TaskLists, typename Prepare>
Iteration<bool> prepare_scene_pipelines(Engine& engine,
                                        const std::vector<std::shared_ptr<Scene>>& layers,
                                        const upstream::RenderPlan& plan,
                                        const std::vector<upstream::RenderPlan>& overlay_plans,
                                        TaskLists task_lists, Prepare prepare,
                                        std::vector<std::function<void()>> background,
                                        std::vector<std::function<void()>> extra, bool native,
                                        bool parallel = false) {
    auto backgrounds = run_native_preparation(std::move(background), native);
    {
#if BBLITE_WORKERS
        FrameDriver::SuspendSetupPark suspend_park;
#endif
        static_cast<void>(backgrounds.advance());
    }
    std::vector<std::function<void()>> jobs;
    for (std::size_t layer = 0; layer < layers.size(); ++layer) {
        const Scene& layer_scene = *layers[layer];
        auto pipelines = prepare_scene_pipeline_draws(
            engine, layer_scene, layer == 0 ? plan : overlay_plans[layer - 1], task_lists,
            [&](const upstream::RenderDrawCommand& draw, const FrameTaskRecord* task) {
                prepare(layer_scene, draw, task, jobs);
            });
        while (pipelines.advance())
            co_yield false;
    }
    std::move(extra.begin(), extra.end(), std::back_inserter(jobs));
    auto preparation = run_native_preparation(std::move(jobs), native, parallel);
    while (preparation.advance())
        co_yield false;
    while (backgrounds.advance())
        co_yield false;
    co_return true;
}

/**
 * Reconcile one backend's uploaded mesh rows with a rebuilt render plan.
 *
 * Matches surviving rows by source key in O(N), releases removed rows, and
 * uploads only new rows. The GPU resource type and its release/upload
 * operations remain backend-owned.
 */
struct RenderMeshSourceKey {
    std::uint32_t mesh_value = 0;
    std::uint32_t mesh_generation = 0;
    std::size_t geometry = 0;
    std::uint32_t material_value = 0;
    std::uint32_t material_generation = 0;
    upstream::RenderMaterialKind material_kind = upstream::RenderMaterialKind::standard;
    std::uint64_t material_build = 0;
    bool operator==(const RenderMeshSourceKey&) const = default;
};

struct RenderMeshSourceKeyHash {
    std::size_t operator()(const RenderMeshSourceKey& key) const noexcept {
        std::size_t h = static_cast<std::size_t>(key.mesh_value) * 0x9e3779b97f4a7c15ULL;
        const auto mix = [&h](std::uint64_t v) {
            h ^= static_cast<std::size_t>(v) + 0x9e3779b97f4a7c15ULL + (h << 6) + (h >> 2);
        };
        mix(key.mesh_generation);
        mix(key.geometry);
        mix(key.material_value);
        mix(key.material_generation);
        mix(static_cast<std::uint64_t>(key.material_kind));
        mix(key.material_build);
        return h;
    }
};

[[nodiscard]] inline RenderMeshSourceKey
render_mesh_source_key(const upstream::RenderItem& item) noexcept {
    return RenderMeshSourceKey{
        item.mesh.value,          item.mesh.generation, item.geometry,
        item.material.value,      item.material.generation, item.material_kind,
        item.material_build,
    };
}

inline bool same_render_mesh_source(const upstream::RenderItem& left,
                                    const upstream::RenderItem& right) {
    return render_mesh_source_key(left) == render_mesh_source_key(right);
}

template <typename GpuMesh, typename ReleaseMesh, typename UploadItem>
inline std::vector<GpuMesh>
rematch_render_meshes(const std::vector<upstream::RenderItem>& previous_items,
                      const std::vector<upstream::RenderItem>& updated_items,
                      std::vector<GpuMesh>& uploaded_meshes, ReleaseMesh&& release_mesh,
                      UploadItem&& upload_item) {
    if (previous_items.size() != uploaded_meshes.size()) {
        throw std::runtime_error("Render plan and uploaded mesh rows are out of sync.");
    }
    // The whole mesh handle: a row uploaded for a retired mesh must not
    // survive into the mesh that reused its slot (and possibly its
    // geometry slot) before this rebuild.
    struct SlotQueue {
        std::vector<std::size_t> indices;
        std::size_t next = 0;
    };
    std::unordered_map<RenderMeshSourceKey, SlotQueue, RenderMeshSourceKeyHash> previous_by_key;
    previous_by_key.reserve(previous_items.size());
    for (std::size_t i = 0; i < previous_items.size(); ++i)
        previous_by_key[render_mesh_source_key(previous_items[i])].indices.push_back(i);

    std::vector<std::uint8_t> kept(previous_items.size(), 0);
    std::vector<GpuMesh> result;
    result.reserve(updated_items.size());
    for (const upstream::RenderItem& item : updated_items) {
        const auto found = previous_by_key.find(render_mesh_source_key(item));
        if (found != previous_by_key.end() && found->second.next < found->second.indices.size()) {
            const std::size_t slot = found->second.indices[found->second.next++];
            kept[slot] = 1;
            result.push_back(std::move(uploaded_meshes[slot]));
            continue;
        }
        result.push_back(upload_item(item));
    }
    for (std::size_t i = 0; i < uploaded_meshes.size(); ++i) {
        if (!kept[i])
            release_mesh(uploaded_meshes[i]);
    }
    return result;
}

/** Refresh native row membership without changing the source scene's membership or versions. */
template <typename GpuMesh, typename ReleaseMesh, typename UploadItem>
inline bool rebuild_render_plan_meshes(const Scene& scene, const Engine& engine,
                                       upstream::RenderPlan& plan, std::vector<GpuMesh>& meshes,
                                       ReleaseMesh&& release_mesh, UploadItem&& upload_item) {
    upstream::RenderPlan updated = upstream::build_render_plan(scene, engine);
    validate_render_plan_items(updated);
    const bool changed = !std::equal(plan.items.begin(), plan.items.end(), updated.items.begin(),
                                     updated.items.end(), same_render_mesh_source);
    if (changed)
        meshes = rematch_render_meshes(plan.items, updated.items, meshes,
                                       std::forward<ReleaseMesh>(release_mesh),
                                       std::forward<UploadItem>(upload_item));
    plan = std::move(updated);
    return changed;
}

/**
 * Rebuild an existing overlay's rows before uploads/encoding, using backend-owned leases.
 * `scenes` is the run's composited set: the root, then each layer's scene.
 */
template <typename GpuMesh, typename ReleaseMesh, typename UploadItem>
inline bool
refresh_overlay_render_plans(Engine& engine, const std::vector<std::shared_ptr<Scene>>& scenes,
                             std::vector<upstream::RenderPlan>& plans,
                             std::vector<std::vector<GpuMesh>>& meshes,
                             std::vector<std::uint64_t>& versions, bool draw_lists_changed,
                             ReleaseMesh&& release_mesh, UploadItem&& upload_item) {
    if (plans.size() != meshes.size() || plans.size() != versions.size() ||
        plans.size() + 1 != scenes.size()) {
        throw std::runtime_error("Overlay registration changed after renderer initialization.");
    }
    bool changed = false;
    auto overlay = std::next(scenes.begin());
    for (std::size_t layer = 0; layer < plans.size(); ++layer, ++overlay) {
        Scene& scene = **overlay;
        if (scene.render_topology_version != versions[layer]) {
            reject_uncomposed_family_growth(scene.material_family_mask);
            rebuild_render_plan_meshes(scene, engine, plans[layer], meshes[layer], release_mesh,
                                       upload_item);
            versions[layer] = scene.render_topology_version;
            changed = true;
        } else if (draw_lists_changed) {
            rebuild_render_plan_meshes(scene, engine, plans[layer], meshes[layer], release_mesh,
                                       upload_item);
            changed = true;
        }
    }
    return changed;
}

/**
 * One plan's per-frame row refresh: the backend's per-mesh blocks,
 * version-gated vertex and index uploads, and morph weights. The vertex
 * buffers hold the geometry's local lanes, so a transform uploads nothing
 * here; it reaches the draw through the mesh block.
 *
 * `Rows` supplies the GPU writes: `write_mesh_blocks(scene, item,
 * mesh, gpu)`, `upload_vertices(gpu, geometry, mesh)`, `upload_indices(gpu, geometry, indices)`
 * and `upload_morph_weights(gpu, geometry, mesh)`.
 */
template <class Mesh, class Rows>
void sync_plan_mesh_rows(const Scene& scene, Engine& engine, const upstream::RenderPlan& plan,
                         std::vector<Mesh>& meshes, Rows& rows,
                         [[maybe_unused]] std::vector<std::size_t>* synced_geometries = nullptr) {
    for (std::size_t index = 0; index < plan.items.size() && index < meshes.size(); ++index) {
        const upstream::RenderItem& item = plan.items[index];
        const MeshRecord& mesh = handle_at(engine.meshes, item.mesh);
        Mesh& gpu = meshes[index];
        rows.write_mesh_blocks(scene, item, mesh, gpu);
#if BBLITE_MESH_ATTRIBUTE_UPDATE || BBLITE_MESH_GEOMETRY_UPDATE
        const ModelGeometry& geometry = engine.geometries[item.geometry];
        bool geometry_synced = false;
        if (gpu.attribute_version != geometry.attribute_version) {
            rows.upload_vertices(gpu, geometry, mesh);
            gpu.attribute_version = geometry.attribute_version;
            geometry_synced = true;
        }
#endif
#if BBLITE_MESH_GEOMETRY_UPDATE
        if (gpu.index_version != geometry.index_version) {
            const auto& indices = mesh_gpu_indices(geometry);
            rows.upload_indices(gpu, geometry, indices);
            gpu.index_count = static_cast<std::uint32_t>(indices.size());
            gpu.index_version = geometry.index_version;
            geometry_synced = true;
        }
#endif
#if BBLITE_MESH_ATTRIBUTE_UPDATE || BBLITE_MESH_GEOMETRY_UPDATE
        if (geometry_synced && synced_geometries)
            synced_geometries->push_back(item.geometry);
#endif
#if BBLITE_GPU_MORPH_STORAGE
        if (mesh.gpu_deformation)
            rows.upload_morph_weights(gpu, engine.geometries[item.geometry], mesh);
#endif
    }
}

#if BBLITE_HAS_TEXT
/**
 * The text scene's per-frame update over the scene pass, the same on both
 * backends: the retained bindings' scene checks, the capture's frame, the
 * rebind a build since the last frame calls for, then the bindings' own
 * updates through the pass camera and extent.
 */
template <class TextState>
void update_scene_text(TextState& text, const Scene& scene, long frame,
                       const PixelViewport& surface_extent, const PassCamera& pass) {
    validate_text_scene(scene);
    text.device->owner->capture.begin_frame(static_cast<std::uint64_t>(frame));
    text.scene.follow(scene);
    std::function<js::TypedArray<float>()> read_view_projection;
    if constexpr (upstream::public_camera_matrix_caches) {
        read_view_projection = [camera = pass.camera, aspect = pass.matrices.aspect] {
            return upstream::get_camera_view_projection_matrix(*camera, aspect);
        };
    }
    text.scene.update_for_pass(pass.camera, pass.matrices.live_view_projection,
                               pass.matrices.aspect, static_cast<double>(surface_extent.width),
                               static_cast<double>(surface_extent.height),
                               std::move(read_view_projection));
}
#endif

/** The run state one scene frame synchronizes, by reference. */
template <class Mesh> struct SceneSyncState {
    Engine& engine;
    /** The run's composited scenes: its root, then each overlay plan's scene. */
    const std::vector<std::shared_ptr<Scene>>& scenes;
    long frame;
    double delta_ms;
    /** The surface the frame presents to. */
    std::uint32_t width;
    std::uint32_t height;
    upstream::RenderPlan& render_plan;
    std::vector<upstream::RenderPlan>& overlay_plans;
    std::vector<std::uint64_t>& overlay_topology_versions;
    std::vector<Mesh>& meshes;
    std::vector<std::vector<Mesh>>& overlay_meshes;
    std::uint64_t& synced_render_topology_version;
    std::uint64_t& synced_draw_list_epoch;
    std::uint32_t& synced_material_family_mask;
    CameraTraceState& camera_trace_state;
    /** Each pass's retained blocks; the scene pass keeps its view-projection here. */
    RetainedSceneBlocks& pass_blocks;
};

/** What synchronization settled for the frame's encode. */
struct SceneSyncOutcome {
    bool topology_updated = false;
    PixelViewport surface_extent{};
    /** The scene's own pass: its camera, null for a camera-less scene. */
    PassCamera pass{};
};

/**
 * Synchronize one scene frame, in the one order both backends run.
 *
 * `Backend` supplies the operations only it can perform, each named for the
 * step it serves: `update_sprites(delta_ms)`, `release_mesh(mesh)`,
 * `upload_mesh(item)`, `prune_shared_resources()`,
 * `reject_unbuilt_family_growth(families)`, `shared_shader_geometry_count()`,
 * `shared_shader_material_count()`, `rebuild_task_draw_lists()`,
 * `mesh_rows()` (the `sync_plan_mesh_rows` writes), `refresh_shader_textures()`, `publish_storage()`,
 * `upload_pixels_texture_writes()` (pixels-texture writes builds only),
 * `mark_uploaded()`, `settle_pass(outcome)` (the
 * frame's own copy of the pass, which the later steps and the encode read),
 * `stream_bone_palettes()`, `mark_capture(topology_updated)`,
 * `update_text(outcome)`,
 * `update_clustered_lights(outcome)`, `upload_billboards(outcome, delta_ms)`,
 * `upload_splats(outcome)`, `capture_render_state()` and
 * `write_pass_blocks(outcome)`.
 */
template <class Mesh, class Backend>
SceneSyncOutcome synchronize_scene(SceneSyncState<Mesh>& sync, Backend& backend) {
    Engine& engine = sync.engine;
    Scene& scene = *sync.scenes.front();
    SceneSyncOutcome outcome;
    trace_dynamic_frame(engine, sync.delta_ms, sync.frame);
    // The renderables' own clocks -- the sprite renderer's hooks, the sprite
    // and billboard FX -- read the engine's `_currentDelta`: a scene's
    // `fixedDeltaMs` steps its callbacks alone.
    const double renderable_delta_ms = engine.current_delta_ms;
    // `_update` for every sprite context precedes every `_record`.
    backend.update_sprites(renderable_delta_ms);
    const auto release = [&](Mesh& mesh) { backend.release_mesh(mesh); };
    const auto upload = [&](const upstream::RenderItem& item) { return backend.upload_mesh(item); };
#if BBLITE_SHADOW_RECEIVERS
    // A rebuilt renderable or a material swap can change a caster without resupplying its list.
    // Reconcile before the new draw lists capture its view and packet.
    for (const auto& owner : sync.scenes) {
        for_each_shadow_generator(*owner, engine,
                                  [&](ShadowGeneratorHandle handle, LightHandle, std::size_t) {
                                      refresh_shadow_task_meshes(engine, handle, false);
                                  });
    }
#endif
    const bool draw_lists_moved = engine.draw_list_epoch != sync.synced_draw_list_epoch;
    outcome.topology_updated = refresh_overlay_render_plans(
        engine, sync.scenes, sync.overlay_plans, sync.overlay_meshes,
        sync.overlay_topology_versions, draw_lists_moved, release, upload);
    if (outcome.topology_updated)
        backend.prune_shared_resources();
    if (scene.render_topology_version != sync.synced_render_topology_version) {
        const std::size_t previous_item_count = sync.render_plan.items.size();
        const std::uint32_t added_families =
            scene.material_family_mask & ~sync.synced_material_family_mask;
        reject_uncomposed_family_growth(added_families);
        backend.reject_unbuilt_family_growth(added_families);
        rebuild_render_plan_meshes(scene, engine, sync.render_plan, sync.meshes, release, upload);
        backend.prune_shared_resources();
        sync.synced_render_topology_version = scene.render_topology_version;
        sync.synced_material_family_mask = scene.material_family_mask;
        const std::size_t shader_item_count = static_cast<std::size_t>(
            std::count_if(sync.render_plan.items.begin(), sync.render_plan.items.end(),
                          [](const upstream::RenderItem& item) {
                              return item.material_kind == upstream::RenderMaterialKind::shader;
                          }));
        trace_scene_topology(scene, engine, previous_item_count, sync.render_plan.items.size(),
                             shader_item_count, backend.shared_shader_geometry_count(),
                             backend.shared_shader_material_count(), sync.frame);
        outcome.topology_updated = true;
    } else if (draw_lists_moved) {
        // Visibility and explicit task population share the source epoch.
        // Reconcile their native row table, retaining every unchanged GPU row.
        outcome.topology_updated |= rebuild_render_plan_meshes(scene, engine, sync.render_plan,
                                                               sync.meshes, release, upload);
        if (outcome.topology_updated)
            backend.prune_shared_resources();
    }
    if (outcome.topology_updated || draw_lists_moved)
        backend.rebuild_task_draw_lists();
    backend.refresh_shader_textures();
#if BBLITE_SHADER_EXTERNAL_TEXTURES
    // A shader packet with external textures rebinds them on every refresh,
    // and the pin checks each slot as it binds.
    upstream::require_shader_external_textures(engine, sync.render_plan);
    for (const upstream::RenderPlan& overlay_plan : sync.overlay_plans)
        upstream::require_shader_external_textures(engine, overlay_plan);
#endif
    sync.synced_draw_list_epoch = engine.draw_list_epoch;
    // After the rebuild: the previous plan can still list a mesh this frame
    // retired, whose slot a new mesh may already hold.
    auto& rows = backend.mesh_rows();
#if BBLITE_MESH_ATTRIBUTE_UPDATE || BBLITE_MESH_GEOMETRY_UPDATE
    std::vector<std::size_t> synced_geometries;
    std::vector<std::size_t>* const synced_ptr = &synced_geometries;
#else
    std::vector<std::size_t>* const synced_ptr = nullptr;
#endif
    sync_plan_mesh_rows(scene, engine, sync.render_plan, sync.meshes, rows, synced_ptr);
    auto overlay = std::next(sync.scenes.begin());
    for (std::size_t layer = 0;
         layer < sync.overlay_plans.size() && layer < sync.overlay_meshes.size();
         ++layer, ++overlay) {
        sync_plan_mesh_rows(**overlay, engine, sync.overlay_plans[layer],
                            sync.overlay_meshes[layer], rows, synced_ptr);
    }
#if BBLITE_MESH_ATTRIBUTE_UPDATE || BBLITE_MESH_GEOMETRY_UPDATE
    const auto clear_dirty = [&](std::size_t geometry_index) {
        if (geometry_index < engine.geometries.size()) {
            const ModelGeometry& geometry = engine.geometries[geometry_index];
            geometry.dirty_vertices.clear(geometry.attribute_version);
            geometry.dirty_indices.clear(geometry.index_version);
        }
    };
    if (outcome.topology_updated) {
        for (const upstream::RenderItem& item : sync.render_plan.items)
            clear_dirty(item.geometry);
        for (const upstream::RenderPlan& overlay_plan : sync.overlay_plans) {
            for (const upstream::RenderItem& item : overlay_plan.items)
                clear_dirty(item.geometry);
        }
    } else {
        for (const std::size_t geometry_index : synced_geometries)
            clear_dirty(geometry_index);
    }
#endif
    // RAF callbacks write ShaderMaterial storage: publish it with the
    // frame's other uploads, before anything binds it.
    backend.publish_storage();
#if BBLITE_TEXTURE_PIXEL_WRITES
    // Their pixels-texture writes, likewise ahead of every draw that samples one.
    backend.upload_pixels_texture_writes();
#endif
    backend.mark_uploaded();
    // Control hooks ran in the source scene callback list.
    CameraRecord* camera = scene_pass_camera(engine, scene);
    trace_camera_state(camera, sync.camera_trace_state, sync.frame);
    upstream::sort_transparent_draws(sync.render_plan.draw_lists.transparent, engine, camera);
    // The frame's product and its two factors, built once: a shader
    // material may declare either factor beside the product, the splat UBO
    // stores them separately, and the billboard sort reads the view. The
    // product is the one the scene pass's block keeps (`keep_view_projection`).
    outcome.surface_extent = scene_surface_extent(engine, scene, sync.width, sync.height);
    outcome.pass =
        build_kept_pass_camera(scene, engine, camera, outcome.surface_extent.width,
                               outcome.surface_extent.height, sync.pass_blocks.scene(scene));
    backend.settle_pass(outcome);
    backend.stream_bone_palettes();
    backend.mark_capture(outcome.topology_updated);
    // The renderables that read the pass camera, in the pin's own order:
    // `prepareRenderTaskPass` runs the clustered updater before the
    // bindings' own updates.
    backend.update_clustered_lights(outcome);
    backend.update_text(outcome);
    backend.upload_billboards(outcome, renderable_delta_ms);
    backend.upload_splats(outcome);
    backend.capture_render_state();
    backend.write_pass_blocks(outcome);
    return outcome;
}

} // namespace bbl::pal
