// The backend-neutral half of the Gaussian-splat passes: which clouds of a
// scene have a pass and which ones its render passes draw, the depth sort,
// the texture updates and the uniform block of a draw or a pick.
//
// The pin sorts in a worker and uploads the order that has arrived by the next
// frame. Here the sort runs on the frame's own thread, before the draw that
// reads it: the state the pinned `firstSortReady` waits for.
#pragma once

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_depth_state.hpp>
#include <bblite/upstream/render_capabilities.hpp>
#include <bblite/upstream/renderer_plan.hpp>
#include <bblite/upstream/splat_geometry.hpp>
#include <bblite/upstream/splat_sort.hpp>
#if BBLITE_SPLAT_SH
#include <bblite/upstream/splat_harmonics.hpp>
#endif

#include <array>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <numeric>
#include <optional>
#include <span>
#include <stdexcept>
#include <string>
#include <tuple>
#include <utility>
#include <vector>

#include "pal_pass_camera.hpp"

namespace bbl::pal {

/**
 * The float textures a splat draw binds: the size of the generated
 * `splat_texture_payloads` array, whose order is the pin's bind-group order.
 */
inline constexpr std::size_t splat_float_payload_count =
    std::tuple_size_v<decltype(upstream::splat_texture_payloads(
        std::declval<const SplatMeshRecord&>()))>;

/** What one cloud's pass holds on either backend besides its GPU resources. */
struct SplatPassState {
    SplatMeshHandle mesh{};
    std::uint32_t vertex_count = 0;
    std::uint64_t data_version = 0;

    upstream::SplatSortScratch scratch;
    std::vector<std::uint32_t> cpu_order;
    /** The order as the vertex stage reads it: the pin's identity until the first sort. */
    std::vector<float> order_floats;
    std::array<float, 4> depth_transform{};
};

inline SplatPassState create_splat_pass_state(const SplatMeshRecord& record,
                                              SplatMeshHandle handle) {
    SplatPassState state;
    state.mesh = handle;
    state.vertex_count = record.vertex_count;
    state.data_version = record.data_version;
    state.scratch = upstream::create_splat_sort_scratch(static_cast<double>(record.vertex_count));
    state.cpu_order.assign(record.vertex_count, 0u);
    state.order_floats.resize(record.vertex_count);
    std::iota(state.order_floats.begin(), state.order_floats.end(), 0.0f);
    return state;
}

/**
 * Writes the textures `updateData` replaced, and clears the sort's snapshot as
 * it does. A pick calls this without the sort: the next frame owns the order.
 */
template <class Pass, class Writer>
void sync_splat_data(const SplatMeshRecord& record, Pass& pass, Writer&& writer) {
    if (pass.data_version == record.data_version)
        return;
    const auto payloads = upstream::splat_texture_payloads(record);
    for (std::size_t slot = 0; slot < payloads.size(); ++slot)
        writer.write_texture(pass, slot, *payloads[slot], record.texture_width,
                             record.texture_height);
    pass.depth_transform.fill(0.0f);
    pass.data_version = record.data_version;
}

/** `splat_uniforms` from the cloud's world matrix and the camera's view matrix. */
inline upstream::SplatUniforms
pack_splat_uniforms([[maybe_unused]] const Scene& scene, [[maybe_unused]] const Engine& engine,
                    const CameraRecord& camera, const SplatMeshRecord& record,
                    const std::array<float, 16>& world, const std::array<float, 16>& view,
                    double width, double height) {
    upstream::SplatUniforms uniforms;
    upstream::write_splat_uniforms(uniforms, world, view,
                                   upstream::build_scene_projection(camera, width / height), width,
                                   height, record.texture_width, record.texture_height
#if BBLITE_SPLAT_SH
                                   ,
                                   shader_camera_position(scene, engine, camera)
#endif
    );
    return uniforms;
}

/** The uniform block of `record` seen through `camera` over a `width` by `height` surface. */
inline upstream::SplatUniforms splat_uniforms(const Scene& scene, const Engine& engine,
                                              const CameraRecord& camera,
                                              const SplatMeshRecord& record, double width,
                                              double height) {
    return pack_splat_uniforms(scene, engine, camera, record, upstream::build_splat_world(record),
                               upstream::build_camera_view_matrix(camera), width, height);
}

/**
 * The renderable's `update`: nothing without a scene camera, else the changed
 * textures, the order when the view-depth kernel moved past the pin's epsilon,
 * and the uniform block.
 */
template <class Pass, class Writer>
void update_splat_pass(const Scene& scene, Engine& engine, Pass& pass, double width, double height,
                       Writer&& writer) {
    const CameraRecord* const camera = scene_camera(engine, scene);
    if (upstream::splat_update_returns(camera))
        return;
    const SplatMeshRecord& record = handle_at(engine.splat_meshes, pass.mesh);
    sync_splat_data(record, pass, writer);
    const std::array<float, 16> world = upstream::build_splat_world(record);
    const std::array<float, 16> view = upstream::build_camera_view_matrix(*camera);
    if (upstream::splat_sort_dirty(world, view, pass.depth_transform)) {
        upstream::sort_splats_back_to_front(record.positions,
                                            static_cast<double>(record.vertex_count),
                                            pass.depth_transform, pass.cpu_order, pass.scratch);
        for (std::size_t index = 0; index < pass.cpu_order.size(); ++index)
            pass.order_floats[index] = static_cast<float>(pass.cpu_order[index]);
        writer.write_order(pass);
    }
    writer.write_uniforms(
        pass, pack_splat_uniforms(scene, engine, *camera, record, world, view, width, height));
}

/**
 * One scene's clouds. Attaching one registers its pick source at once and
 * pushes its renderable without publishing it, so a cloud attached after the
 * scene's passes were bound is drawn from the next rebind (render-task-base.ts,
 * on `_renderableVersion`). The native scene counts that version in two:
 * `renderable_version` for the published lists, `render_topology_version` for
 * the mesh, material and light changes.
 */
template <class Pass> class SceneSplats {
public:
    /** Every attached cloud's pass, in attachment order; `create(handle)` builds the missing. */
    template <class Create> std::span<Pass> attached(const Scene& scene, Create&& create) {
        // Only the scene's disposal empties its list.
        if (passes_.size() > scene.splat_meshes.size()) {
            passes_.clear();
            bound_ = 0;
        }
        while (passes_.size() < scene.splat_meshes.size())
            passes_.push_back(create(scene.splat_meshes[passes_.size()]));
        return passes_;
    }

    /** The passes a frame draws, bound again when the scene published its renderables. */
    template <class Create> std::span<Pass> bind(const Scene& scene, Create&& create) {
        const std::span<Pass> passes = attached(scene, create);
        const std::pair version{scene.state->renderable_version,
                                scene.state->render_topology_version};
        if (version_ != version) {
            version_ = version;
            bound_ = passes.size();
        }
        return bound();
    }

    [[nodiscard]] std::span<Pass> bound() { return std::span<Pass>(passes_).first(bound_); }

private:
    std::vector<Pass> passes_;
    std::size_t bound_ = 0;
    std::optional<std::pair<std::uint64_t, std::uint64_t>> version_;
};

/** Every scene's clouds, by the scene's identity. */
template <class Pass> using SplatScenes = PassBlocks<SceneSplats<Pass>>;

/** The frame's update of the clouds each registered scene draws. */
template <class Pass, class Create, class Writer>
void update_splat_scenes(SplatScenes<Pass>& splats,
                         const std::vector<std::shared_ptr<Scene>>& scenes, Engine& engine,
                         std::uint32_t width, std::uint32_t height, Create&& create,
                         Writer&& writer) {
    for (const std::shared_ptr<Scene>& scene : scenes) {
        if (!scene)
            continue;
        const PixelViewport extent = scene_surface_extent(engine, *scene, width, height);
        for (Pass& pass : splats.scene(*scene).bind(*scene, create))
            update_splat_pass(*scene, engine, pass, extent.width, extent.height, writer);
    }
}

/** The render-target signature a cloud's pipeline is built for (`targetSignatureKey`). */
template <class Format, class Samples> struct SplatTarget {
    Format color{};
    Format depth{};
    Samples samples{};
    DepthCompare depth_compare = upstream::pinned_depth_compare;

    bool operator==(const SplatTarget&) const = default;
};

/** The pipelines of the splat module, one per target signature, shared by every cloud. */
template <class Target, class Pipeline> class SplatPipelines {
public:
    template <class Create> const Pipeline& get(const Target& target, Create&& create) {
        for (const auto& [key, pipeline] : entries_)
            if (key == target)
                return pipeline;
        return entries_.emplace_back(target, create(target)).second;
    }
    void clear() { entries_.clear(); }

private:
    std::deque<std::pair<Target, Pipeline>> entries_;
};

/** A task that cannot draw clouds (`what`) refuses to mirror a scene that has some. */
inline void refuse_splats(const RenderTaskOptions& render, const Scene& scene, const char* what) {
    if (render.auto_mirror && !scene.splat_meshes.empty())
        throw std::runtime_error(std::string("Gaussian splat clouds in ") + what +
                                 " are not lowered.");
}

} // namespace bbl::pal
