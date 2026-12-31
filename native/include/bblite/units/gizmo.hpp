#pragma once

/** The records and meshes every gizmo is built from. */

#include <bblite/ir_engine.hpp>
#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <array>
#include <stdexcept>
#include <string>

namespace bbl::gizmo_detail {
namespace {

/** A widget's root: a node at the origin, oriented onto its axis. */
[[maybe_unused]] TransformNodeHandle
edit_gizmo_root(Engine& engine, Scene& scene, const std::array<double, 4>& rotation, Vec3 scaling) {
    const TransformNodeHandle root = create_transform_node(
        engine, "gizmoRoot", Vec3d{0.0, 0.0, 0.0},
        Vec4{static_cast<float>(rotation[0]), static_cast<float>(rotation[1]),
             static_cast<float>(rotation[2]), static_cast<float>(rotation[3])},
        scaling);
    add_to_scene(scene, root);
    return root;
}

[[maybe_unused]] UtilityLayerRecord& layer_record(Engine& engine, UtilityLayerHandle layer) {
    if (layer.value >= engine.utility_layers.size()) {
        throw std::runtime_error("Invalid utility layer handle.");
    }
    return *bbl::handle_at(engine.utility_layers, layer);
}

/** One gizmo mesh: the shared material, unpickable, added to the layer. */
[[maybe_unused]] MeshHandle gizmo_mesh(Engine& engine, Scene& scene, MeshHandle mesh,
                                       MaterialHandle material) {
    bbl::handle_at(engine.meshes, mesh).material = material;
    bbl::handle_at(engine.meshes, mesh).pickable = false;
    add_to_scene(scene, mesh);
    return mesh;
}

[[maybe_unused]] void place_mesh(Engine& engine, MeshHandle mesh, Vec3d position, Vec3 scaling,
                                 const std::array<double, 4>& rotation,
                                 TransformNodeHandle parent) {
    MeshRecord& record = bbl::handle_at(engine.meshes, mesh);
    record.position = position;
    record.scaling = scaling;
    set_mesh_rotation_quaternion(
        engine, mesh,
        Vec4{static_cast<float>(rotation[0]), static_cast<float>(rotation[1]),
             static_cast<float>(rotation[2]), static_cast<float>(rotation[3])});
    set_mesh_transform_parent(engine, mesh, parent);
}

struct GizmoHemisphereGeometry {
    std::string name;
    bbl::js::F32Array positions;
    bbl::js::F32Array normals;
    bbl::js::U32Array indices;
    bbl::js::F32Array uvs;
};

} // namespace
} // namespace bbl::gizmo_detail
