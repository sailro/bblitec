#pragma once

/** A cloned node's links into its hierarchy. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <stdexcept>
#include <string>
#include <type_traits>
#include <utility>
#include <variant>

namespace bbl::scene_detail {
namespace {

[[maybe_unused]] void link_cloned_child(Engine& engine, MeshHandle child, MeshHandle parent) {
    link_mesh_parent(engine, child, parent);
}

[[maybe_unused]] void link_cloned_child(Engine& engine, const TransformNodeChild& child,
                                        const TransformNodeHandle& parent) {
    if (const auto* mesh = std::get_if<MeshHandle>(&child))
        link_mesh_parent(engine, *mesh, parent);
    else
        set_transform_node_parent(engine, std::get<TransformNodeHandle>(child), parent);
}

// `createSceneNodeFromMatrix`: the raw matrix is the node's local, locked
// where the node is made of it alone.
[[maybe_unused]] TransformNodeHandle transform_node_from_matrix(Engine& engine, std::string name,
                                                                js::F32Array matrix, bool locked,
                                                                Vec3d position, Vec4 rotation,
                                                                Vec3 scaling) {
    const TransformNodeHandle node =
        create_transform_node(engine, std::move(name), position, rotation, scaling);
    TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, node);
    record.local_matrix.emplace(matrix.begin(), matrix.end());
    record.local_matrix_locked = locked;
    return node;
}

[[maybe_unused]] void detach_scene_node_parent(Engine& engine, const SceneNodeHandle& node) {
    std::visit(
        [&](const auto& concrete) {
            using Handle = std::decay_t<decltype(concrete)>;
            if constexpr (std::is_same_v<Handle, TransformNodeHandle>) {
                set_transform_node_parent(engine, concrete, {});
            } else if constexpr (std::is_same_v<Handle, AssetHandle>) {
                set_transform_node_parent(engine, engine.assets.at(concrete.value).root_node, {});
            } else {
                throw std::runtime_error("Mesh parent detachment belongs to mesh removal.");
            }
        },
        node);
}

} // namespace
} // namespace bbl::scene_detail
