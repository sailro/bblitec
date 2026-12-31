/** The edit and composite gizmos' node and space. */

#include <bblite/runtime.hpp>

#include <cstdint>
#include <vector>

namespace bbl {

// The pin keeps useLocalCoordinates as a plain mutable field on each
// widget, read by its follow; this is that write. It sits inside the
// composite gate because the composite fan-out below and the composite
// factory bodies are its only callers -- a scene reaching the four single
// widgets alone never sets the mode, and an emitted function nothing calls
// is a -Werror failure.
void set_edit_gizmo_local_coordinates(
    Engine& engine,
    EditGizmoHandle gizmo,
    bool use_local) {
    bbl::handle_at(engine.edit_gizmos, gizmo).use_local_coordinates = use_local;
}

void attach_composite_gizmo_to_node(
    Engine& engine,
    CompositeGizmoHandle gizmo,
    MeshHandle node) {
    for (std::uint32_t i = 0; i < gizmo.part_count; ++i) {
        attach_gizmo_to_node(engine, gizmo.parts[i], node);
    }
}

void set_composite_gizmo_local_coordinates(
    Engine& engine,
    CompositeGizmoHandle gizmo,
    bool use_local) {
    for (std::uint32_t i = 0; i < gizmo.local_coordinate_count; ++i) {
        set_edit_gizmo_local_coordinates(
            engine, gizmo.parts[i], use_local);
    }
}

void dispose_composite_gizmo(
    Engine& engine,
    CompositeGizmoHandle gizmo,
    UtilityLayerHandle layer) {
    Scene& scene = utility_layer_scene(engine, layer);
    for (std::uint32_t i = 0; i < gizmo.part_count; ++i) {
        const EditGizmoHandle part = gizmo.parts[i];
        if (part.value >= engine.edit_gizmos.size()) continue;
        EditGizmoRecord& record = bbl::handle_at(engine.edit_gizmos, part);
        record.dispose_pointer();
        record.dispose_pointer = []() {};
        std::vector<MeshHandle> meshes;
        for (const MeshHandle mesh : scene.meshes) {
            if (
                mesh.value < engine.meshes.size() &&
                bbl::handle_at(engine.meshes, mesh).transform_parent.value ==
                    record.root.value) {
                meshes.push_back(mesh);
            }
        }
        for (const MeshHandle mesh : meshes) {
            remove_from_scene(scene, mesh);
        }
        record.attached_node = {};
        record.attached_name.reset();
        record.enabled = false;
        record.dragging = false;
        record.hovering = false;
    }
}

} // namespace bbl
