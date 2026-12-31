#pragma once

/** The meshes and runtimes a flow graph reaches. */

#include <bblite/pal.hpp>
#include <bblite/runtime.hpp>

#include <cstddef>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace bbl::flow_graph_detail {
namespace {

/** What a graph's accessors resolve against: the engine and its asset. */
struct FlowGraphHost {
    Engine& engine;
    AssetHandle asset;
};

// BBLITE_RUNTIME_TRACE, read the way the PAL reads it: the attach, each
// pick the bridge takes and each node it dispatches print a line, so an
// input replay can assert what a tap selected by name.
[[maybe_unused]] bool flow_graph_trace_enabled() {
    static const bool enabled = [] {
        const std::string text = pal::environment_variable("BBLITE_RUNTIME_TRACE");
        return !text.empty() && text != "0" && text != "false" && text != "off";
    }();
    return enabled;
}

using FlowGraphFactory = std::shared_ptr<FlowGraphRuntime> (*)(Engine&, AssetHandle);

struct FlowGraphAssetGraphs {
    const char* asset;
    std::vector<FlowGraphFactory> factories;
};

struct FlowGraphPress {
    double x;
    double y;
};

// mesh._gltfNodeIndex and mesh._flowGraphAssetScope: the asset a mesh was
// loaded from and its node, through the loader's own node-then-primitive
// mesh order.
struct FlowGraphMeshNode {
    AssetHandle asset;
    std::size_t node;
};

[[maybe_unused]] std::optional<FlowGraphMeshNode> flow_graph_mesh_node(const Scene& scene,
                                                                       MeshHandle mesh) {
    for (const auto& runtime : scene.state->flow_graphs) {
        const AssetRecord& asset = bbl::handle_at(scene.engine->assets, runtime->asset_scope);
        for (std::size_t index = 0; index < asset.meshes.size() && index < asset.mesh_nodes.size();
             ++index) {
            if (asset.meshes[index] == mesh &&
                asset.mesh_nodes[index] != std::numeric_limits<std::size_t>::max()) {
                return FlowGraphMeshNode{runtime->asset_scope, asset.mesh_nodes[index]};
            }
        }
    }
    return std::nullopt;
}

// runtimesForMesh: the pointer-receiving graphs of the mesh's own asset,
// visited in place.
template <typename Visit>
void for_each_pointer_runtime(const Scene& scene, AssetHandle asset, const Visit& visit) {
    for (const auto& runtime : scene.state->flow_graphs) {
        if (runtime->uses_pointer_event() && runtime->asset_scope == asset)
            visit(*runtime);
    }
}

// src/flow-graph/scene-flow-graph-pointer.ts#isFlowGraphMeshSelectable
[[maybe_unused]] bool is_flow_graph_mesh_selectable(const Scene& scene,
                                                    const FlowGraphMeshNode& owner) {
    bool any = false;
    bool selectable = true;
    for_each_pointer_runtime(scene, owner.asset, [&](const FlowGraphRuntime& runtime) {
        any = true;
        if (!runtime.node_selectable(owner.node))
            selectable = false;
    });
    return any && selectable;
}

using FlowGraphRuntimes = js::Array<std::shared_ptr<FlowGraphRuntime>>;

struct FlowGraphAttachmentState {
    bool removed = false;
    FlowGraphRuntimes active;
};

} // namespace
} // namespace bbl::flow_graph_detail
