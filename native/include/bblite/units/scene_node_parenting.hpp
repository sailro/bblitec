#pragma once

/** The node reads and writes setParent composes a new local transform from. */

#include <bblite/js_gc.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/mesh_hierarchy.hpp>
#include <bblite/upstream/renderer_plan.hpp>

#include <algorithm>
#include <array>
#include <optional>
#include <type_traits>

namespace bbl::scene_detail {
namespace {

[[maybe_unused]] MeshRecord& scene_node_record(Engine& engine, MeshHandle node) {
    return bbl::handle_at(engine.meshes, node);
}

[[maybe_unused]] TransformNodeRecord& scene_node_record(Engine& engine,
                                                        const TransformNodeHandle& node) {
    return bbl::handle_at(engine.transform_nodes, node);
}

[[maybe_unused]] bool is_scene_node(const Engine& engine, MeshHandle node) {
    return node.value < engine.meshes.size();
}

[[maybe_unused]] bool is_scene_node(const Engine& engine, const TransformNodeHandle& node) {
    return node.value < engine.transform_nodes.size();
}

[[maybe_unused]] std::array<float, 16> scene_node_world(const Engine& engine, MeshHandle node) {
    return upstream::mesh_world_matrix(engine, bbl::handle_at(engine.meshes, node));
}

[[maybe_unused]] std::array<float, 16> scene_node_world(const Engine& engine,
                                                        const TransformNodeHandle& node) {
    return upstream::transform_node_world(engine, node);
}

template <typename Node>
void write_scene_node_position(Engine& engine, const Node& node, double x, double y, double z) {
    scene_node_record(engine, node).position = Vec3d{x, y, z};
    node_trs_written(engine, node);
}

template <typename Node>
void write_scene_node_rotation_quaternion(Engine& engine, const Node& node, double x, double y,
                                          double z, double w) {
    auto& record = scene_node_record(engine, node);
    record.rotation_quaternion = Vec4{static_cast<float>(x), static_cast<float>(y),
                                      static_cast<float>(z), static_cast<float>(w)};
    record.has_rotation_quaternion = true;
    node_trs_written(engine, node);
}

template <typename Node>
void write_scene_node_scaling(Engine& engine, const Node& node, double x, double y, double z) {
    scene_node_record(engine, node).scaling =
        Vec3{static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)};
    node_trs_written(engine, node);
}

// `_localMatrix` and `_localMatrixLocked`. Only a loaded glTF `matrix`
// node is locked, and those are transform nodes.
template <typename Node>
std::optional<std::array<float, 16>> scene_node_local_matrix(Engine& engine, const Node& node) {
    const auto& matrix = scene_node_record(engine, node).local_matrix;
    if (!matrix)
        return std::nullopt;
    std::array<float, 16> local{};
    std::copy_n(matrix->begin(), 16, local.begin());
    return local;
}

[[maybe_unused]] void keep_scene_node_local_matrix(Engine& engine, MeshHandle node,
                                                   const std::array<float, 16>& local) {
    scene_node_record(engine, node).local_matrix = local;
}

[[maybe_unused]] void keep_scene_node_local_matrix(Engine& engine, const TransformNodeHandle& node,
                                                   const std::array<float, 16>& local) {
    scene_node_record(engine, node).local_matrix.emplace(local.begin(), local.end());
}

[[maybe_unused]] void unlock_scene_node_local_matrix(Engine&, MeshHandle) {}

[[maybe_unused]] void unlock_scene_node_local_matrix(Engine& engine,
                                                     const TransformNodeHandle& node) {
    scene_node_record(engine, node).local_matrix_locked = false;
}

template <typename Children, typename Child>
void remove_first_child_entry(Children& children, const Child& child) {
    const auto entry =
        std::find(children.begin(), children.end(), typename Children::value_type{child});
    if (entry != children.end())
        children.erase(entry);
}

// The public `children` arrays setParent keeps in step with the link. A
// mesh's parent is in one of two tables, a transform node's in its own.
[[maybe_unused]] void leave_parent_children(Engine& engine, MeshHandle child) {
    const MeshRecord& record = scene_node_record(engine, child);
    if (TransformNodeRecord* parent = handle_find(engine.transform_nodes, record.transform_parent))
        remove_first_child_entry(parent->children, child);
    if (MeshRecord* parent = handle_find(engine.meshes, record.parent))
        remove_first_child_entry(parent->children, child);
}

[[maybe_unused]] void leave_parent_children(Engine& engine, const TransformNodeHandle& child) {
    const TransformNodeHandle old_parent = scene_node_record(engine, child).parent;
    if (is_scene_node(engine, old_parent))
        remove_first_child_entry(scene_node_record(engine, old_parent).children, child);
}

template <typename Child, typename Parent>
void move_child_entry(Engine& engine, const Child& child, const Parent& parent) {
    leave_parent_children(engine, child);
    if (!is_scene_node(engine, parent))
        return;
    auto& children = scene_node_record(engine, parent).children;
    const typename std::remove_reference_t<decltype(children)>::value_type entry{child};
    if (std::find(children.begin(), children.end(), entry) == children.end())
        children.push_back(entry);
}

template <typename Parent>
bool has_scene_node_parent(const Engine& engine, MeshHandle child, const Parent& parent) {
    return mesh_parent_is(bbl::handle_at(engine.meshes, child), parent);
}

// The loader flattened an imported mesh's own parents into its record. The
// link setParent stores replaces them.
template <typename Parent>
void store_scene_node_parent(Engine& engine, MeshHandle child, const Parent& parent) {
    if constexpr (std::is_same_v<Parent, MeshHandle>)
        require_acyclic_mesh_parent(engine, child, parent);
    link_mesh_parent(engine, child, parent);
    MeshRecord& record = scene_node_record(engine, child);
    record.parent_world.reset();
    record.left_import_root = true;
    record.outer_position = Vec3d{};
    record.outer_rotation = Vec3d{};
    record.outer_scaling = {1, 1, 1};
    record.outer_has_rotation_quaternion = false;
}

[[maybe_unused]] bool has_scene_node_parent(Engine& engine, const TransformNodeHandle& child,
                                            const TransformNodeHandle& parent) {
    return scene_node_record(engine, child).parent == parent;
}

[[maybe_unused]] void store_scene_node_parent(Engine& engine, const TransformNodeHandle& child,
                                              const TransformNodeHandle& parent) {
    set_transform_node_parent(engine, child, parent);
}

[[maybe_unused]] std::array<float, 16>
scene_node_matrix_product(const std::array<float, 16>& left, const std::array<float, 16>& right) {
    std::array<float, 16> product{};
    upstream::mat4_multiply_into(product, 0, left, 0, right, 0);
    return product;
}

} // namespace
} // namespace bbl::scene_detail
