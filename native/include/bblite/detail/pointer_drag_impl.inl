/** A pointer drag's registration. */

#include <bblite/js_callback.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/units/pointer_drag.hpp>

#include <algorithm>
#include <memory>
#include <tuple>
#include <utility>

namespace bbl {
using namespace gizmo_detail;

void pointer_drag_hover(Engine& engine, PointerDragHandle handle, bool hovered) {
    if (handle.value >= engine.edit_gizmos.size()) return;
    const auto& drag = bbl::handle_at(engine.edit_gizmos, handle);
    for (const auto mesh : drag.visible_meshes) {
        bbl::handle_at(engine.meshes, mesh).material = hovered ? drag.hover_material : drag.colored_material;
    }
}

void set_pointer_drag_cleanup(const std::shared_ptr<PointerDragDispatcher>& state, js::Callback<void()> cleanup) {
    state->cleanup = std::move(cleanup);
}

js::Callback<void()> register_pointer_drag(const std::shared_ptr<PointerDragDispatcher>& state, PointerDragHandle drag) {
    state->drags.push_back(drag);
    return js::make_closure(std::tuple{state, drag}, [](auto& captures) {
        const auto& state = std::get<0>(captures);
        const auto drag = std::get<1>(captures);
        auto& drags = state->drags;
        const auto found = std::find_if(drags.begin(), drags.end(), [drag](auto item) { return item.value == drag.value; });
        if (found == drags.end()) return;
        drags.erase(found);
        if (state->active.value == drag.value) drag_end(*state);
        if (state->hovered.value == drag.value) drag_clear_hover(*state);
        if (drags.empty()) {
            auto cleanup = std::move(state->cleanup);
            if (cleanup) cleanup();
            dispose_picker(*state->engine, state->picker);
        }
    });
}

} // namespace bbl
