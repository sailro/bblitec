/** A gizmo's utility layer and node. */

#include <bblite/runtime.hpp>
#include <bblite/units/gizmo.hpp>

namespace bbl {
using namespace gizmo_detail;

Scene& utility_layer_scene(Engine& engine, UtilityLayerHandle layer) {
    return layer_record(engine, layer).scene;
}

void register_utility_layer(Engine& engine, UtilityLayerHandle layer) {
    UtilityLayerRecord& record = layer_record(engine, layer);
    register_scene(record.scene);
    if (rendering_context_index(engine, *record.scene.identity()))
        move_swapchain_overlays_after_base(*record.main_scene);
}

void dispose_utility_layer(Engine& engine, UtilityLayerHandle layer) {
    dispose_scene(layer_record(engine, layer).scene);
}

void attach_gizmo_to_node(
    Engine& engine,
    EditGizmoHandle gizmo,
    MeshHandle node) {
    EditGizmoRecord& record = bbl::handle_at(engine.edit_gizmos, gizmo);
    record.attached_node = node;
    record.attached_name = node.value != invalid_handle ? name_mesh(engine, node) : MeshName{};
    record.enabled = node.value != invalid_handle;
}

bool pointer_drag_has_collider(
    const Engine& engine,
    PointerDragHandle drag,
    MeshHandle mesh) {
    if (
        drag.value >= engine.edit_gizmos.size() ||
        mesh.value >= engine.meshes.size()) {
        return false;
    }
    // Visible geometry and enlarged invisible colliders share one root;
    // both identify the widget, as in the pinned collider list.
    return bbl::handle_at(engine.meshes, mesh).transform_parent.value ==
        bbl::handle_at(engine.edit_gizmos, drag).root.value;
}

} // namespace bbl
