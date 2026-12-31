#pragma once

/** The velocity state of a geometry task. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_matrix.hpp>

#include <algorithm>
#include <array>
#include <cstdint>
#include <span>
#include <string_view>
#include <vector>

namespace bbl::upstream {

/** `resolveMaterialFamily`, one bit per family a geometry task bridges. */
inline constexpr std::uint32_t geometry_family_standard = 1u;

inline constexpr std::uint32_t geometry_family_pbr = 2u;

inline constexpr std::uint32_t geometry_family_node = 4u;

/** The families the task's mesh list draws. */
inline std::uint32_t geometry_task_families(const Engine& engine,
                                            std::span<const MeshHandle> meshes) {
    std::uint32_t families = 0;
    for (const MeshHandle mesh : meshes) {
        if (mesh.value >= engine.meshes.size())
            continue;
        const MaterialHandle material = handle_at(engine.meshes, mesh).material;
        if (material.value >= engine.materials.size())
            continue;
        const std::string_view family = material_family_name(handle_at(engine.materials, material));
        families |= family == "standard" ? geometry_family_standard
                    : family == "pbr"    ? geometry_family_pbr
                    : family == "node"   ? geometry_family_node
                                         : 0u;
    }
    return families;
}

// src/material/geometry-deformation-hooks.ts#_feature
inline bool geometry_deformation_velocity_loaded = false;

/** The previous-depth lane `task._paramsData[18]`. */
inline float geometry_velocity_previous_depth_lane(const GeometryTaskOptions& task) {
    return task.velocity_previous_depth.value_or(false) ? 1.0f : 0.0f;
}

/** `createPbrGeometryVelocity`'s closure state; `data` is the `gm` block. */
struct PbrGeometryVelocity {
    std::array<float, 16> inverse_world{};
    bool singular_world = false;
    std::array<float, 16> previous_world{};
    std::array<float, 20> data{};
    bool ready = false;
    bool previous_motion = false;
};

/** `multiplyMat4IntoBuffer(data, 0, a, 0, b, 0)` over the block's matrix lanes. */
template <typename MatA, typename MatB>
inline void pbr_geometry_velocity_product(std::array<float, 20>& data, const MatA& a,
                                          const MatB& b) {
    std::array<float, 16> product{};
    mat4_multiply_into(product, 0, a, 0, b, 0);
    std::copy(product.begin(), product.end(), data.begin());
}

/**
 * `createGeometryDeformationVelocity`'s snapshots, made from the pose at
 * the renderable's build; empty for an absent skeleton or morph set.
 */
struct GeometryDeformationVelocity {
    std::vector<float> bones;
    std::vector<float> morph;
};

inline GeometryDeformationVelocity
create_geometry_deformation_velocity(std::span<const float> bones, std::span<const float> weights) {
    return {{bones.begin(), bones.end()}, {weights.begin(), weights.end()}};
}

// src/material/geometry-deformation-velocity.ts#createGeometryDeformationVelocity (its _update)
// `bones`/`weights` are the live pose; `write_bones`/`write_morph` upload a snapshot.
template <typename WriteBones, typename WriteMorph>
void update_geometry_deformation_velocity(GeometryDeformationVelocity& state, bool neutral,
                                          std::span<const float> bones,
                                          std::span<const float> weights, WriteBones&& write_bones,
                                          WriteMorph&& write_morph) {
    if (!bones.empty()) {
        if (neutral) {
            state.bones.assign(bones.begin(), bones.end());
        }
        write_bones(std::span<const float>(state.bones));
        state.bones.assign(bones.begin(), bones.end());
    }
    if (!weights.empty()) {
        if (neutral) {
            state.morph.assign(weights.begin(), weights.end());
        }
        write_morph(std::span<const float>(state.morph));
        state.morph.assign(weights.begin(), weights.end());
    }
}

// src/material/geometry-deformation-hooks.ts#preloadGeometryDeformationVelocity
inline void preload_geometry_deformation_velocity(const Engine& engine,
                                                  std::span<const MeshHandle> meshes,
                                                  bool velocity) {
    if (velocity && !geometry_deformation_velocity_loaded &&
        std::any_of(meshes.begin(), meshes.end(), [&](MeshHandle mesh) {
            if (mesh.value >= engine.meshes.size())
                return false;
            const MeshRecord& record = handle_at(engine.meshes, mesh);
            return !record.thin_instances && !record.vat &&
                   (record.skeleton_attached || record.morph_targets_attached ||
                    record.scene_morph_targets);
        })) {
        geometry_deformation_velocity_loaded = true;
    }
}

// src/frame-graph/geometry-renderer-task.ts#createGeometryRendererTask (its _preload)
// Returns the families it bridged.
inline std::uint32_t preload_geometry_task(const Engine& engine, const Scene& scene,
                                           const GeometryTaskOptions& task) {
    const std::span<const MeshHandle> meshes(scene.meshes);
    const std::uint32_t families = geometry_task_families(engine, meshes);
    if (families & geometry_family_standard) {
        preload_geometry_deformation_velocity(
            engine, meshes,
            std::any_of(task.attachments.begin(), task.attachments.end(),
                        [](const GeometryTextureDescription& attachment) {
                            return attachment.type == GeometryTextureType::linear_velocity;
                        }));
    }
    return families;
}

} // namespace bbl::upstream
