/** A mesh's parent and children. */

#include <bblite/runtime.hpp>
#include <bblite/units/mesh_hierarchy.hpp>

#include <stdexcept>

namespace bbl {
using namespace scene_detail;

// The bare `child.parent = mesh` write, for the parent lane a MESH holds.
// Its transform-node twin is `set_mesh_transform_parent` beside the
// transform-node factories, under that feature's own gate; the pin has one
// nullable `parent` field and this port has two handle tables, so the two
// entry points are what one field becomes. Like that twin this registers
// the child for invalidation and leaves `children` alone -- upstream the
// traversal list is filled by its own push -- and unlike `set_mesh_parent`
// below it does not preserve the child's world, because the field write
// upstream runs none of setParent's decomposition.
void set_mesh_transform_parent(
    Engine& engine,
    MeshHandle mesh,
    MeshHandle parent) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    if (parent.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh parent handle.");
    }
    require_acyclic_mesh_parent(engine, mesh, parent);
    link_mesh_parent(engine, mesh, parent);
}

// `mesh.children.push(child)`: the traversal half, the twin of
// `push_transform_node_child`. MeshRecord::children is the list the
// visibility cascade walks, and upstream a bare parent write never fills
// it, so a scene that wants both performs both.
void push_mesh_child(
    Engine& engine,
    MeshHandle mesh,
    MeshHandle child) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh handle.");
    }
    if (child.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    bbl::handle_at(engine.meshes, mesh).children.emplace_back(child);
}

void set_mesh_parent(Engine& engine, MeshHandle child, MeshHandle parent) {
    set_scene_node_parent(engine, child, parent);
}

void set_mesh_parent(Engine& engine, MeshHandle child, TransformNodeHandle parent) {
    set_scene_node_parent(engine, child, parent);
}

} // namespace bbl
