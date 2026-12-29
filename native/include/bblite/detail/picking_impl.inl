/** A picker's calls and picked nodes. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/picking.hpp>

#include <cstdint>
#include <stdexcept>
#include <string>

namespace bbl {
using namespace picking_detail;

// The pinned record starts with no device and no targets; both are made
// on the first pick, which is why a picker created before the loop starts
// costs nothing.
GpuPickerHandle create_gpu_picker(Scene& scene) {
    if (!scene.engine) {
        throw std::runtime_error(
            "createGpuPicker requires a scene bound to an engine.");
    }
    Engine& engine = *scene.engine;
    engine.gpu_pickers.push_back(GpuPickerRecord{});
    engine.gpu_pickers.back().scene = scene.state;
    return GpuPickerHandle{
        static_cast<std::uint32_t>(engine.gpu_pickers.size() - 1)};
}

// The name a pick resolved to, read where the scene asks for it rather
// than captured at pick time: upstream `pickedMesh` is a live node
// reference, so a scene that renames the node between the pick and the
// read sees the new name.
std::string picked_node_name(
    const Engine& engine,
    const PickingInfo& info) {
    switch (info.picked_kind) {
        case PickedNodeKind::mesh:
            return bbl::handle_at(engine.meshes, picked_mesh(info)).name;
        case PickedNodeKind::splat_mesh:
            return engine.splat_meshes[info.picked_index].name;
        // A billboard sprite is not a node: the pin leaves
        // `info.pickedMesh` null for it and hangs `_spritePick` on the
        // info instead, so there is no name to read through.
        case PickedNodeKind::billboard_sprite:
        case PickedNodeKind::none:
            break;
    }
    return {};
}

std::string picked_node_name(const PickingInfo& info) {
    return picked_node_name(picking_engine(info), info);
}

js::Nullable<js::Tuple<3>> picked_point(
    const PickingInfo& info) {
    return info.picked_point
        ? js::Nullable<js::Tuple<3>>{*info.picked_point}
        : js::Nullable<js::Tuple<3>>{};
}

// The backend owns the resources, so it frees them through the same hook
// it installed; the record only stops answering.
void dispose_picker(Engine& engine, GpuPickerHandle picker) {
    picker_record(engine, picker).disposed = true;
}

// src/picking/detailed-picking.ts#enableDetailedPicking
// Upstream this is a FEATURE PROBE rather than a flag:
// `picker._detailedPicking = engine._device.features.has("primitive-index")`,
// and a device without the feature leaves the picker coarse. Every
// backend this port builds reaches that feature -- Dawn requests it from
// the adapter, and Tint lowers `@builtin(primitive_index)` onto the core
// D3D12 `SV_PrimitiveId` for SDL_GPU -- and a device that could not
// would fail the detailed pipeline's own shader module rather than
// answering a pick the scene cannot tell apart from a hit. So the arm
// that silently stays coarse is not composed; the throw is the answer.
void enable_detailed_picking(Engine& engine, GpuPickerHandle picker) {
    picker_record(engine, picker).detailed = true;
}

// src/sprite/picking/pick-billboard.ts#pickBillboardSprite
// The pin's `picker ?? createGpuPicker(scene)` with no caller-owned
// picker, and its `finally` disposing only what it made.
PickingInfo pick_billboard_sprite(
    Engine& engine,
    Scene& scene,
    double x,
    double y) {
    const GpuPickerHandle picker = create_gpu_picker(scene);
    const PickingInfo info = gpu_pick(engine, picker, x, y);
    dispose_picker(engine, picker);
    return info;
}

} // namespace bbl
