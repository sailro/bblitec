#pragma once

/** The node graph KHR_node_visibility walks. */

#include <bblite/js_gc.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/subtree_visibility.hpp>

#include <cstddef>
#include <variant>
#include <vector>

namespace bbl::gltf_detail {
namespace {

// A glTF node's children are its own meshes and its child nodes; a mesh is
// the mesh graph's.
struct GltfNodeVisibilityGraph {
    using Node = std::variant<std::size_t, MeshHandle>;
    Engine& engine;
    AssetRecord& asset;
    MeshVisibility& visible(const Node& node) {
        if (const auto* mesh = std::get_if<MeshHandle>(&node))
            return upstream::MeshVisibilityGraph{engine}.visible(*mesh);
        return asset.node_visible[std::get<std::size_t>(node)];
    }
    // The meshes, then the child nodes, read in place.
    struct Children {
        const std::vector<MeshHandle>& meshes;
        const std::vector<std::size_t>& nodes;
        std::size_t size() const { return meshes.size() + nodes.size(); }
        Node operator[](std::size_t index) const {
            return index < meshes.size() ? Node{meshes[index]} : Node{nodes[index - meshes.size()]};
        }
    };
    Children children(const Node& node) {
        static const std::vector<std::size_t> no_nodes;
        if (const auto* mesh = std::get_if<MeshHandle>(&node))
            return {upstream::MeshVisibilityGraph{engine}.children(*mesh), no_nodes};
        const std::size_t index = std::get<std::size_t>(node);
        return {asset.node_meshes[index], asset.node_children[index]};
    }
};

} // namespace
} // namespace bbl::gltf_detail
