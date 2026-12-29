/** A transform node's creation, its transform and its links. */

#include <bblite/js_gc.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/transform_node_hierarchy.hpp>

#include <algorithm>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl {
using namespace scene_detail;

TransformNodeHandle create_transform_node(
    Engine& engine,
    std::string name,
    Vec3d position,
    Vec4 rotation_quaternion,
    Vec3 scaling) {
    TransformNodeRecord node;
    node.name = std::move(name);
    node.position = position;
    node.rotation_quaternion = rotation_quaternion;
    node.has_rotation_quaternion = true;
    node.scaling = scaling;
    // A node lives as long as a handle to it (`TransformNodeLease`); the
    // records of those whose last handle went take the next nodes.
    reclaim_transform_nodes(engine);
    std::uint32_t slot = 0;
    if (!engine.free_transform_node_slots.empty()) {
        slot = engine.free_transform_node_slots.back();
        engine.free_transform_node_slots.pop_back();
        node.generation = engine.transform_nodes[slot].generation + 1;
        engine.transform_nodes[slot] = std::move(node);
    } else {
        slot = static_cast<std::uint32_t>(engine.transform_nodes.size());
        engine.transform_nodes.push_back(std::move(node));
    }
    const std::uint32_t generation = engine.transform_nodes[slot].generation;
    return TransformNodeHandle{
        slot, generation, js::make_gc_shared<TransformNodeLease>(engine, slot, generation)};
}

void set_transform_node_position(
    Engine& engine,
    TransformNodeHandle node,
    Vec3d position) {
    bbl::handle_at(engine.transform_nodes, node).position = position;
    node_trs_written(engine, node);
}

void set_transform_node_scaling(
    Engine& engine,
    TransformNodeHandle node,
    Vec3 scaling) {
    bbl::handle_at(engine.transform_nodes, node).scaling = scaling;
    node_trs_written(engine, node);
}

void set_transform_node_rotation(
    Engine& engine,
    TransformNodeHandle node,
    Vec3 rotation) {
    TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, node);
    record.rotation = rotation;
    record.has_rotation_quaternion = false;
    node_trs_written(engine, node);
}

void set_transform_node_rotation_quaternion(
    Engine& engine,
    TransformNodeHandle node,
    Vec4 rotation) {
    TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, node);
    record.rotation_quaternion = rotation;
    record.has_rotation_quaternion = true;
    node_trs_written(engine, node);
}

// The parent SETTER is the pin's own _addChild trigger: it registers the
// child for invalidation, where the children array is only the traversal
// list. Registering here rather than at that array's push is what makes a
// scene which writes the link and never pushes still follow its parent.
void set_mesh_transform_parent(
    Engine& engine,
    MeshHandle mesh,
    TransformNodeHandle parent) {
    if (mesh.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    if (parent.value != invalid_handle && parent.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node parent handle " + std::to_string(parent.value) +
            " for mesh " + std::to_string(mesh.value) + " (" + bbl::handle_at(engine.meshes, mesh).name + ").");
    }
    link_mesh_parent(engine, mesh, parent);
    if (parent.value == invalid_handle)
        bbl::handle_at(engine.meshes, mesh).parent_world.reset();
}

void set_transform_node_parent(
    Engine& engine,
    TransformNodeHandle node,
    TransformNodeHandle parent) {
    require_acyclic_transform_node_parent(engine, node, parent);
    TransformNodeRecord& record = bbl::handle_at(engine.transform_nodes, node);
    if (record.parent.value == parent.value) return;
    if (record.parent.value < engine.transform_nodes.size()) {
        std::vector<TransformNodeHandle>& old_children =
            bbl::handle_at(engine.transform_nodes, record.parent).parented_nodes;
        old_children.erase(
            std::remove(old_children.begin(), old_children.end(), node),
            old_children.end());
    }
    record.parent = parent;
    mark_transform_node_dirty(engine, node, false);
    if (parent.value < engine.transform_nodes.size()) {
        std::vector<TransformNodeHandle>& new_children =
            bbl::handle_at(engine.transform_nodes, parent).parented_nodes;
        if (std::find(new_children.begin(), new_children.end(), node) ==
            new_children.end()) {
            new_children.push_back(node);
        }
    }
}

void push_transform_node_child(
    Engine& engine,
    TransformNodeHandle node,
    MeshHandle child) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node handle.");
    }
    if (child.value >= engine.meshes.size()) {
        throw std::runtime_error("Invalid mesh child handle.");
    }
    bbl::handle_at(engine.transform_nodes, node).children.emplace_back(child);
}

void push_transform_node_child(
    Engine& engine,
    TransformNodeHandle node,
    TransformNodeHandle child) {
    if (node.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node handle.");
    }
    if (child.value >= engine.transform_nodes.size()) {
        throw std::runtime_error("Invalid transform-node child handle.");
    }
    bbl::handle_at(engine.transform_nodes, node).children.emplace_back(child);
}

} // namespace bbl
