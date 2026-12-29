/** setSubtreeVisible over any retained scene node. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/subtree_visibility.hpp>

namespace bbl {
namespace {

// Any retained scene node: a mesh, a transform node or an asset root.
struct SceneNodeVisibilityGraph {
    using Node = SceneNodeHandle;
    Engine& engine;
    MeshVisibility& visible(const SceneNodeHandle& node) { return scene_node_visibility(engine, node); }
    SceneNodeChildrenView children(const SceneNodeHandle& node) { return scene_node_children(engine, node); }
};

} // namespace

void set_scene_node_visible(
    Engine& engine,
    const SceneNodeHandle& node,
    bool visible) {
    upstream::set_subtree_visible(SceneNodeVisibilityGraph{engine}, node, visible);
}

} // namespace bbl
