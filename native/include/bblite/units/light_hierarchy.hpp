#pragma once

/** The parents of the lights. */

#include <bblite/runtime.hpp>
#include <bblite/units/renderer_plan_types.hpp>

#include <array>
#include <functional>
#include <stdexcept>
#include <variant>
#include <vector>

namespace bbl::light_hierarchy_detail {
namespace {

// The invalidation registry of the node a light is parented to.
inline std::vector<LightHandle>* light_parent_registry(Engine& engine,
                                                       const SceneNodeHandle& node) {
    if (const MeshHandle* mesh = std::get_if<MeshHandle>(&node)) {
        return mesh->value == invalid_handle
                   ? nullptr
                   : &bbl::handle_at(engine.meshes, *mesh).parented_lights;
    }
    if (const TransformNodeHandle* transform = std::get_if<TransformNodeHandle>(&node)) {
        return transform->value == invalid_handle
                   ? nullptr
                   : &bbl::handle_at(engine.transform_nodes, *transform).parented_lights;
    }
    if (const AssetHandle* asset = std::get_if<AssetHandle>(&node)) {
        return asset->value == invalid_handle
                   ? nullptr
                   : &bbl::handle_at(engine.assets, *asset).parented_lights;
    }
    return nullptr;
}

// The node's world, read live the way light_world_matrix reads every parent.
inline std::function<std::array<float, 16>()> light_parent_world(Engine& engine,
                                                                 const SceneNodeHandle& node) {
    if (const MeshHandle* mesh = std::get_if<MeshHandle>(&node)) {
        return [&engine, parent = *mesh] {
            return upstream::mesh_world_matrix(engine, bbl::handle_at(engine.meshes, parent));
        };
    }
    if (const TransformNodeHandle* transform = std::get_if<TransformNodeHandle>(&node)) {
        return [&engine, parent = *transform] {
            return upstream::transform_node_world(engine, parent);
        };
    }
    if (const AssetHandle* asset = std::get_if<AssetHandle>(&node)) {
        return [&engine, parent = *asset] { return asset_root_world_matrix(engine, parent); };
    }
    throw std::runtime_error("Parenting a light to another light is not supported.");
}

} // namespace
} // namespace bbl::light_hierarchy_detail
