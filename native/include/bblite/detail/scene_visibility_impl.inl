/** setSubtreeVisible over the scene's mesh graph. */

#include <bblite/runtime.hpp>
#include <bblite/upstream/subtree_visibility.hpp>

namespace bbl {

void set_mesh_visible(
    Engine& engine,
    MeshHandle mesh,
    bool visible) {
    upstream::set_subtree_visible(upstream::MeshVisibilityGraph{engine}, mesh, visible);
}

} // namespace bbl
