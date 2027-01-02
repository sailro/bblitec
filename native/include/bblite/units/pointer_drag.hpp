#pragma once

/** A pointer drag's step and hover state. */

#include <bblite/runtime.hpp>

namespace bbl::gizmo_detail {
namespace {

struct DragStep {
    Vec3d delta;
    double distance = 0.0;
};

[[maybe_unused]] Vec3d drag_anchor(const Engine& engine, const EditGizmoRecord& drag) {
    return bbl::handle_at(engine.transform_nodes, drag.root).position;
}

[[maybe_unused]] PointerDragHandle drag_pick(PointerDragDispatcher& state,
                                             const PickingInfo& info) {
    if (!info.hit || info.picked_kind != PickedNodeKind::mesh)
        return {};
    for (const auto drag : state.drags) {
        if (pointer_drag_has_collider(*state.engine, drag, picked_mesh(info)))
            return drag;
    }
    return {};
}

[[maybe_unused]] void drag_clear_hover(PointerDragDispatcher& state) {
    if (state.hovered.value < state.engine->edit_gizmos.size()) {
        bbl::handle_at(state.engine->edit_gizmos, state.hovered).hovering = false;
        pointer_drag_hover(*state.engine, state.hovered, false);
    }
    state.hovered = {};
}

[[maybe_unused]] void drag_end(PointerDragDispatcher& state) {
    if (state.active.value < state.engine->edit_gizmos.size()) {
        bbl::handle_at(state.engine->edit_gizmos, state.active).dragging = false;
        pointer_drag_hover(*state.engine, state.active, false);
    }
    state.active = {};
    state.pick_pending = false;
}

} // namespace
} // namespace bbl::gizmo_detail
