#pragma once

#include <bblite/js_data.hpp>
#include <bblite/js_promise.hpp>
#include <bblite/runtime.hpp>

namespace bbl {

/** `rebuildMaterial` outside setup (generated material_rebuild.cpp): the pin's completion. */
js::Nullable<js::Promise<js::PromiseVoid>>
rebuild_material(Engine& engine, Scene& scene, MaterialHandle material, bool rebuild_views);

/** Rebuilds the PBR `meshes` of a built scene: each through its group's closure, else the group. */
void rebuild_pbr_meshes(Scene& scene, const std::vector<MeshHandle>& meshes);

namespace pal {
/** The composed PBR variant `mesh` draws with now, if any. */
std::optional<std::size_t> composed_pbr_variant(const Scene& scene, MeshHandle mesh);
} // namespace pal

} // namespace bbl
