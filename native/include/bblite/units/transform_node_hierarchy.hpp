#pragma once

/** The cycle checks of a transform node's parent and children. */

#include <bblite/runtime.hpp>

#include <cstddef>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

namespace bbl::scene_detail {
namespace {

[[maybe_unused]] void set_scene_child_parent(Engine& engine, const TransformNodeChild& child,
                                             const TransformNodeHandle& parent) {
    if (const auto* mesh = std::get_if<MeshHandle>(&child))
        set_mesh_transform_parent(engine, *mesh, parent);
    else
        set_transform_node_parent(engine, std::get<TransformNodeHandle>(child), parent);
}

[[maybe_unused]] void require_acyclic_transform_node_parent(const Engine& engine,
                                                            TransformNodeHandle node,
                                                            TransformNodeHandle parent) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node child handle.");
    }
    if (parent.value != invalid_handle && parent.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node parent handle " +
                                 std::to_string(parent.value) + " for node " +
                                 std::to_string(node.value) + " (" +
                                 bbl::handle_at(engine.transform_nodes, node).name + ").");
    }
    TransformNodeHandle cursor = parent;
    std::size_t depth = 0;
    while (cursor.value < engine.transform_nodes.size()) {
        if (cursor.value == node.value || depth++ >= engine.transform_nodes.size()) {
            throw std::runtime_error("Transform-node parent cycle detected.");
        }
        cursor = bbl::handle_at(engine.transform_nodes, cursor).parent;
    }
    if (cursor.value != invalid_handle) {
        throw std::runtime_error("Invalid transform-node handle in parent chain.");
    }
}

[[maybe_unused]] void validate_transform_node_traversal(const Engine& engine,
                                                        TransformNodeHandle node,
                                                        std::vector<bool>& active) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node handle.");
    }
    if (active[node.value]) {
        throw std::runtime_error("Transform-node traversal cycle detected.");
    }
    active[node.value] = true;
    const TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, node);
    for (const TransformNodeChild& entry : record.children) {
        if (const auto* mesh = std::get_if<MeshHandle>(&entry)) {
            if (mesh->value >= engine.meshes.size()) {
                throw std::runtime_error("Invalid mesh handle in transform-node traversal.");
            }
            continue;
        }
        validate_transform_node_traversal(engine, std::get<TransformNodeHandle>(entry), active);
    }
    active[node.value] = false;
}

} // namespace
} // namespace bbl::scene_detail
