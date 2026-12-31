#pragma once

/** The pipeline arm and order of a draw. */

#include <bblite/render_plan_types.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <array>
#include <optional>

namespace bbl::upstream::renderer_plan_detail {
namespace {

[[maybe_unused]] RenderPipelineArm render_pipeline_arm(const RenderItem& item) {
    const bool transparent = item.bucket == RenderBucket::alpha_blend;
    const bool double_sided = item.cull_mode == RenderCullMode::none;
    switch (item.material_kind) {
    case RenderMaterialKind::pbr:
        // buildPrimitiveState resolves the whole fixed-function
        // state from the topology index alone, so for a non-triangle
        // primitive the material's cull mode does not reach the
        // pipeline: points and lines have no faces to cull.
        switch (item.topology) {
        case MeshTopology::points:
            return transparent ? RenderPipelineArm::pbr_transparent_points
                               : RenderPipelineArm::pbr_opaque_points;
        case MeshTopology::lines:
            return transparent ? RenderPipelineArm::pbr_transparent_lines
                               : RenderPipelineArm::pbr_opaque_lines;
        case MeshTopology::line_strip:
            return transparent ? RenderPipelineArm::pbr_transparent_line_strip
                               : RenderPipelineArm::pbr_opaque_line_strip;
        case MeshTopology::triangles:
            break;
        }
        if (transparent) {
            return double_sided ? RenderPipelineArm::pbr_transparent_none
                                : RenderPipelineArm::pbr_transparent_back;
        }
        return double_sided ? RenderPipelineArm::pbr_opaque_none
                            : RenderPipelineArm::pbr_opaque_back;
    case RenderMaterialKind::standard:
        if (transparent) {
            return double_sided ? RenderPipelineArm::standard_transparent_none
                                : RenderPipelineArm::standard_transparent_back;
        }
        return double_sided ? RenderPipelineArm::standard_opaque_none
                            : RenderPipelineArm::standard_opaque_back;
    case RenderMaterialKind::shader:
        return item.alpha_to_coverage ? RenderPipelineArm::shader_a2c : RenderPipelineArm::shader;
    // A node graph's blend state is its own. parseNodeMaterialFromSnippet
    // stores the graph-derived alpha-combine mode on the material, so the
    // ordinary bucket axis selects the matching fixed-function arm.
    case RenderMaterialKind::node:
        if (transparent) {
            return double_sided ? RenderPipelineArm::node_transparent_none
                                : RenderPipelineArm::node_transparent_back;
        }
        return double_sided ? RenderPipelineArm::node_opaque_none
                            : RenderPipelineArm::node_opaque_back;
    }
    return RenderPipelineArm::pbr_opaque_back;
}

// pin-adopted(opaque-order): buildBindings orders the opaque and direct
// buckets by renderable.order and the pass draws the direct one after the
// opaque bundle. Equal defaults preserve the source _renderables walk
// through stable_sort; an explicit Mesh.renderOrder moves only the draws the
// source asked it to move.
[[maybe_unused]] void order_draw_lists(RenderDrawLists& lists) {
    const auto before = [](const RenderDrawCommand& left, const RenderDrawCommand& right) {
        if (left.item.direct != right.item.direct)
            return right.item.direct;
        return left.item.order < right.item.order;
    };
    std::stable_sort(lists.opaque.commands.begin(), lists.opaque.commands.end(), before);
    std::stable_sort(lists.opaque.binding_updates.begin(), lists.opaque.binding_updates.end(),
                     before);
}

} // namespace
} // namespace bbl::upstream::renderer_plan_detail

namespace bbl::upstream {

inline void include_material_features(RenderFeatures& features, const Engine& engine,
                                      MaterialHandle handle, bool shadow_pass = false) {
    if (handle.value >= engine.materials.size())
        return;
    const MaterialRecord& material = bbl::handle_at(engine.materials, handle);
    features.standard_material |= material.standard_material;
    features.no_color_material |= material.no_color && !shadow_pass;
    features.shader_material |= material.shader_material;
    features.node_material |= material.node_material;
    if (shadow_pass && material.shader_material) {
        features.shader_shadow_variants.at(material.shader_variant) = true;
    }
}

// The root a record composes under when no mesh or transform node parents
// it: the node world a loader recorded, with the imported root's live edit
// on its left, or nothing at all for a factory mesh.
inline std::optional<std::array<float, 16>> mesh_root_world(const MeshRecord& mesh) {
    if (outer_transform_is_identity(mesh))
        return mesh.parent_world;
    const std::array<float, 16> outer = outer_transform_matrix(mesh);
    return mesh.parent_world ? matrix_product(outer, *mesh.parent_world) : outer;
}

} // namespace bbl::upstream
