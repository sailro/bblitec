#pragma once

/** The prepared state of a loaded glTF file. */

#include <bblite/features/workers.hpp>
#include <bblite/js_data.hpp>
#include <bblite/js_promise.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_native_workers.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/gltf_container.hpp>
#include <bblite/units/gltf_document.hpp>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace bbl::gltf_detail {
namespace {

[[maybe_unused]] void set_gltf_camera_parent_world(CameraRecord& camera,
                                                   const Matrix& parent_world) {
    if (camera.has_parent_world && camera.parent_world == parent_world)
        return;
    camera.parent_world = parent_world;
    camera.has_parent_world = true;
    dirty_camera_transform(camera);
}

[[maybe_unused]] void set_gltf_parent(std::vector<int>& parents, double child, double parent) {
    if (!std::isfinite(child) || child < 0 || std::floor(child) != child ||
        child >= double(parents.size()) || !std::isfinite(parent) || parent < 0 ||
        std::floor(parent) != parent || parent >= double(parents.size()) ||
        parent > double(std::numeric_limits<int>::max()))
        throw std::runtime_error("Invalid glTF parent index.");
    parents.at(static_cast<std::size_t>(child)) = static_cast<int>(parent);
}

[[maybe_unused]] void validate_gltf_parents(const std::vector<int>& parents) {
    std::vector<std::uint8_t> states(parents.size());
    for (std::size_t start = 0; start < parents.size(); ++start) {
        auto node = static_cast<int>(start);
        while (node >= 0 && states.at(static_cast<std::size_t>(node)) == 0) {
            states.at(static_cast<std::size_t>(node)) = 1;
            node = parents.at(static_cast<std::size_t>(node));
        }
        if (node >= 0 && states.at(static_cast<std::size_t>(node)) == 1)
            throw std::runtime_error("glTF node hierarchy contains a cycle.");
        node = static_cast<int>(start);
        while (node >= 0 && states.at(static_cast<std::size_t>(node)) == 1) {
            states.at(static_cast<std::size_t>(node)) = 2;
            node = parents.at(static_cast<std::size_t>(node));
        }
    }
}

/** EXT_lights_image_based's split-sum BRDF table, packaged as rgba16f. */
[[maybe_unused]] std::vector<std::uint8_t> gltf_ibl_brdf_lut() {
    return pal::read_binary_file(asset_path("gltf-ibl-brdf-lut.rgba16f"));
}

[[maybe_unused]] bool gltf_images_allow_zero_copy(const ts::ArrayBuffer& buffer,
                                                  const upstream::ParsedGlbContainer& container,
                                                  const std::vector<BufferViewInfo>& views,
                                                  const JsonArray& images) {
    const std::size_t buffer_bytes = buffer.byte_length();
    if (buffer_bytes == 0 || !buffer.shared_owner())
        return false;
    if (container.bin_offset > buffer_bytes ||
        container.bin_length > buffer_bytes - container.bin_offset) {
        return false;
    }
    std::vector<bool> counted_views(views.size(), false);
    std::size_t total_image_bytes = 0;
    for (const ts::JsonValue& entry : images) {
        if (!entry.is_object())
            continue;
        const auto view_value = optional(entry, "bufferView");
        if (!view_value || !view_value->is_number())
            continue;
        const double raw_index = view_value->as_number();
        if (!std::isfinite(raw_index) || raw_index < 0.0 || std::floor(raw_index) != raw_index ||
            raw_index >= static_cast<double>(views.size())) {
            continue;
        }
        const std::size_t view_index = static_cast<std::size_t>(raw_index);
        if (view_index >= views.size() || counted_views[view_index])
            continue;
        counted_views[view_index] = true;
        const BufferViewInfo& view = views[view_index];
        if (view.offset > container.bin_length || view.length > container.bin_length - view.offset)
            continue;
        if (view.length > buffer_bytes - total_image_bytes) {
            total_image_bytes = buffer_bytes;
            break;
        }
        total_image_bytes += view.length;
    }
    // Only retain the GLB backing buffer via zero-copy slices when embedded
    // images represent at least 50% of the GLB (total_image_bytes * 2 >=
    // buffer_bytes, without overflow); otherwise copy each image compactly so
    // geometry/animation-heavy GLBs release host RAM when GltfSource tears down.
    return total_image_bytes >= (buffer_bytes - buffer_bytes / 2u);
}

struct PreparedGltfLight {
    LightRecord record;
    std::optional<std::size_t> node;
};

/** `spot_accessors` is the spot light's accessor table. */
template <typename Accessors, typename ReadMatrix>
PreparedGltfLight prepare_gltf_light(const ts::JsonValue& prepared, const Accessors& accessors,
                                     const ReadMatrix& read_matrix,
                                     const LightAccessors& spot_accessors) {
    PreparedGltfLight out;
    LightRecord& light = out.record;
    const ts::JsonValue type_value = required(prepared, "kind");
    const std::string_view type = type_value.as_string_view();
    if (type == "point")
        light.kind = LightKind::point;
    else if (type == "directional")
        light.kind = LightKind::directional;
    else if (type == "spot")
        light.kind = LightKind::spot;
    else
        throw std::runtime_error("Unsupported prepared glTF light kind.");
    const auto& world = accessors.at(unsigned_value(required(prepared, "world")));
    if (world.type != "VEC4" || world.component_type != 5126 || world.count != 4)
        throw std::runtime_error("Invalid glTF light world storage.");
    const auto matrix = read_matrix(world, 0);
    light.position = Vec3d{matrix[12], matrix[13], matrix[14]};
    if (light.kind != LightKind::point) {
        const ts::JsonValue direction = required(prepared, "direction");
        if (direction.array_size() != 3)
            throw std::runtime_error("Invalid glTF light direction.");
        light.direction =
            Vec3d{direction.array_at(0).as_number(), direction.array_at(1).as_number(),
                  direction.array_at(2).as_number()};
    }
    const auto color = [&](const char* name) {
        const ts::JsonValue values = required(prepared, name);
        if (values.array_size() != 3)
            throw std::runtime_error("Invalid glTF light color.");
        return Color3d{values.array_at(0).as_number(), values.array_at(1).as_number(),
                       values.array_at(2).as_number()};
    };
    light.diffuse_color = color("diffuse");
    light.specular_color = color("specular");
    light.intensity = required(prepared, "intensity").as_number();
    if (const auto range = optional(prepared, "range"))
        light.range = range->as_number();
    if (light.kind == LightKind::spot) {
        const ts::JsonValue spot = required(prepared, "spot");
        light.angle = required(spot, "angle").as_number();
        light.cos_half_angle = required(spot, "cosine").as_number();
        light.exponent = required(spot, "exponent").as_number();
        light.accessors = &spot_accessors;
    }
    const ts::JsonValue node = required(prepared, "node");
    if (!node.is_null())
        out.node = unsigned_value(node);
    return out;
}

struct PreparedGltfMeshMeta {
    std::size_t node_index = 0;
    bool source_clockwise = false;
    bool deformed_geometry = false;
    bool has_skin = false;
    bool has_morph = false;
    bool u32_indices = false;
    std::size_t skin_index = std::numeric_limits<std::size_t>::max();
    std::size_t material_index = 0;
    bool visible = true;
    bool visible_defined = true;
    Matrix mesh_world{};
    bool mirrored_world = false;
    std::string scene_node_name;
    std::string name;
    std::optional<std::string> gltf_extras_json;
    std::vector<float> morph_default_weights;
    std::vector<Matrix> initial_joint_matrices;
};

#if BBLITE_WORKERS
/**
 * Deadlock-free cooperative work-stealing batch for prepare_gltf_products().
 * Because prepare_gltf_products() itself runs on a NativeWorkers thread, we
 * NEVER wait on unstarted queued helpers: the caller drains the same atomic
 * cursor and waits ONLY on helpers that already entered execution (active > 0).
 * Helper submission is gated by NativeWorkers::idle_count() so concurrent
 * Promise.all(urls.map(loadGltf)) batches do not submit dead helper tasks
 * or contend on the worker pool mutex when all threads are already busy.
 */
template <typename Fn>
void steal_gltf_batch(std::size_t count, std::size_t idle_workers, const Fn& fn) {
    struct State {
        std::atomic<std::size_t> next{0};
        std::mutex mutex;
        std::condition_variable cv;
        std::size_t active = 0;
        bool closed = false;
        std::exception_ptr first_error;
        const Fn* fn = nullptr;
    };
    struct HelperTask final : pal::detail::NativeWorkItem {
        std::shared_ptr<State> state;
        std::size_t count;
        HelperTask(std::shared_ptr<State> s, std::size_t n) : state(std::move(s)), count(n) {}
        void release() noexcept override { state.reset(); }
        void execute() override {
            {
                std::lock_guard lock(state->mutex);
                if (state->closed || state->next.load(std::memory_order_relaxed) >= count)
                    return;
                ++state->active;
            }
            struct Leave {
                std::shared_ptr<State> s;
                ~Leave() {
                    std::lock_guard lock(s->mutex);
                    if (--s->active == 0)
                        s->cv.notify_one();
                }
            } leave{state};
            for (;;) {
                const std::size_t index = state->next.fetch_add(1, std::memory_order_relaxed);
                if (index >= count)
                    break;
                try {
                    (*state->fn)(index);
                } catch (...) {
                    std::lock_guard lock(state->mutex);
                    if (!state->first_error)
                        state->first_error = std::current_exception();
                }
            }
        }
    };
    auto state = std::make_shared<State>();
    state->fn = &fn;
    struct CloseAndJoin {
        std::shared_ptr<State> s;
        ~CloseAndJoin() {
            std::unique_lock lock(s->mutex);
            s->closed = true;
            s->cv.wait(lock, [&] { return s->active == 0; });
        }
    } join{state};
    const std::size_t helper_count = std::min(count - 1, idle_workers);
    for (std::size_t helper = 0; helper < helper_count; ++helper) {
        try {
            pal::NativeWorkers::instance().submit(std::make_shared<HelperTask>(state, count));
        } catch (...) {
            break;
        }
    }
    for (;;) {
        const std::size_t index = state->next.fetch_add(1, std::memory_order_relaxed);
        if (index >= count)
            break;
        try {
            fn(index);
        } catch (...) {
            std::lock_guard lock(state->mutex);
            if (!state->first_error)
                state->first_error = std::current_exception();
        }
    }
    {
        std::unique_lock lock(state->mutex);
        state->closed = true;
        state->cv.wait(lock, [&] { return state->active == 0; });
    }
    if (state->first_error)
        std::rethrow_exception(state->first_error);
}
#endif

struct AnimatedNode {
    Vec3d translation{};
    Vec4d rotation{0.0, 0.0, 0.0, 1.0};
    Vec3d scale{1.0, 1.0, 1.0};
    // A node authored with a matrix keeps it verbatim: the pinned loader builds
    // such a node with createSceneNodeFromMatrix, which stores the raw matrix as
    // _localMatrix, and the local matrix reads _localMatrix in preference to the
    // composed translation/rotation/scale. Upstream never decomposes it.
    bool has_matrix = false;
    Matrix matrix{};
    int parent = -1;
    Matrix world{};
    bool computed = false;
    bool computing = false;
};

struct PreparedGltfNodeHierarchyEntry {
    std::optional<std::string> extras_json;
    std::optional<Matrix> local_matrix;
};

struct PreparedGltfSplat {
    std::string name;
    std::vector<std::uint8_t> rows;
};

/** Where one document's composed rows start. */
struct GltfContainerProfile {
    std::string path;
    std::uint32_t materials;
    std::uint32_t meshes;
};

} // namespace
} // namespace bbl::gltf_detail
