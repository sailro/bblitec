/** The bake of a splat cloud's transform into its rows. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/splat_bake.hpp>
#include <bblite/upstream/splat_geometry.hpp>
#include <bblite/upstream/splat_sort.hpp>

#include <array>
#include <cstdint>
#include <utility>
#include <vector>

namespace bbl {

void bake_current_transform_into_vertices(
    Engine& engine,
    SplatMeshHandle splat) {
    SplatMeshRecord& mesh = bbl::handle_at(engine.splat_meshes, splat);
    const js::ArrayBuffer original = splat_data(engine, splat);
    // `mesh.worldMatrix` — the same composition every other consumer of a
    // cloud's world reads, re-derived rather than cached.
    const std::array<float, 16> world = upstream::build_splat_world(mesh);
    std::vector<std::uint8_t> rows(
        original.data(), original.data() + original.byte_length());
    upstream::bake_splat_transform(rows, world);
    update_splat_data(engine, splat, js::ArrayBuffer(std::move(rows)));
    upstream::reset_splat_transform(mesh);
}

} // namespace bbl
