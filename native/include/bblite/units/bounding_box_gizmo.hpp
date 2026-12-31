#pragma once

/** The bounding-box gizmo's node writes. */

#include <bblite/runtime.hpp>

namespace bbl::gizmo_detail {
namespace {

/** The pin's AabbBounds, which its layout reads four vectors off. */
struct BoundingBoxBounds {
    Vec3d min{};
    Vec3d max{};
    Vec3d centre{};
    Vec3d size{};
};

/**
 * The three TRS writes a pinned placement callback performs.
 *
 * A cage handle carries no parent and is positioned directly in world
 * space, so each write is one record store and `node_trs_written`; the
 * quaternion's setter is both.
 */
[[maybe_unused]] void bbox_set_position(Engine& engine, MeshHandle mesh, double x, double y,
                                        double z) {
    bbl::handle_at(engine.meshes, mesh).position = Vec3d{x, y, z};
    node_trs_written(engine, mesh);
}

[[maybe_unused]] void bbox_set_scaling(Engine& engine, MeshHandle mesh, double x, double y,
                                       double z) {
    bbl::handle_at(engine.meshes, mesh).scaling =
        Vec3{static_cast<float>(x), static_cast<float>(y), static_cast<float>(z)};
    node_trs_written(engine, mesh);
}

[[maybe_unused]] void bbox_set_rotation(Engine& engine, MeshHandle mesh, double x, double y,
                                        double z, double w) {
    set_mesh_rotation_quaternion(engine, mesh,
                                 Vec4{static_cast<float>(x), static_cast<float>(y),
                                      static_cast<float>(z), static_cast<float>(w)});
}

/**
 * computeBoundsRecursive's parent-chain test, over the native tables.
 *
 * Upstream one SceneNode walks its own parent link to the root; a mesh here
 * parents to a mesh or to a transform node and the two live in different
 * tables, so the walk asks each link which it has.
 */
[[maybe_unused]] bool bbox_is_descendant(const Engine& engine, const MeshRecord& mesh,
                                         TransformNodeHandle root) {
    if (mesh.transform_parent.value >= engine.transform_nodes.size()) {
        if (mesh.parent.value >= engine.meshes.size())
            return false;
        return bbox_is_descendant(engine, bbl::handle_at(engine.meshes, mesh.parent), root);
    }
    TransformNodeHandle node = mesh.transform_parent;
    while (node.value < engine.transform_nodes.size()) {
        if (node.value == root.value)
            return true;
        node = bbl::handle_at(engine.transform_nodes, node).parent;
    }
    return false;
}

} // namespace
} // namespace bbl::gizmo_detail
