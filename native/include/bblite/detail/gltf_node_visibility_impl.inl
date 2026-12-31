/** KHR_interactivity's accessors over a loaded asset's node and material tables. */

#include <bblite/js_gc.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/gltf_node_visibility.hpp>
#include <bblite/upstream/subtree_visibility.hpp>

#include <cstddef>
#include <stdexcept>

namespace bbl {
using namespace gltf_detail;

// KHR_interactivity's accessors over this asset's tables, the pin's
// path-converter.ts resolved against the loaded document: resolveVisibility
// reads `node.visible !== false` off the per-node flag, and writes through
// setSubtreeVisible (scene/visibility.ts) over the asset's node graph.
bool gltf_node_visible(const Engine& engine, AssetHandle asset_handle, std::size_t node) {
    const AssetRecord& asset = bbl::handle_at(engine.assets, asset_handle);
    return node < asset.node_visible.size() ? static_cast<bool>(asset.node_visible[node]) : true;
}

void set_gltf_node_visible(Engine& engine, AssetHandle asset_handle, std::size_t node, bool visible) {
    AssetRecord& asset = bbl::handle_at(engine.assets, asset_handle);
    if (node >= asset.node_visible.size()) {
        throw std::runtime_error("KHR_interactivity visibility pointer names a node the asset lacks.");
    }
    upstream::set_subtree_visible(GltfNodeVisibilityGraph{engine, asset}, GltfNodeVisibilityGraph::Node{node}, visible);
}

// resolveMaterialUvTransform over the glTF material index: the base-colour
// slot of the KHR_texture_transform writer (the slot resolver above maps a
// pointer's slot to the record's per-slot transform; base colour is the
// one the reached graphs name). The reads take the transform's own lanes
// (`tex?.uScale ?? 1`, `tex?.uOffset ?? 0` are the record's identity
// defaults); a write is picked up by the next draw, which rebuilds the
// material's UV matrix from the record.
TextureTransform& gltf_base_color_transform(Engine& engine, AssetHandle asset_handle, std::size_t material) {
    const AssetRecord& asset = bbl::handle_at(engine.assets, asset_handle);
    if (material >= asset.materials.size()) {
        throw std::runtime_error("KHR_interactivity material pointer names a material the asset lacks.");
    }
    return bbl::handle_at(engine.materials, asset.materials[material]).base_color_transform;
}

} // namespace bbl
