/** The CPU geometry, bounds and world matrix a program reads off a node. */

#include <bblite/js_data.hpp>
#include <bblite/mesh_cpu_streams.hpp>
#include <bblite/runtime.hpp>
#include <bblite/ts_runtime.hpp>

#include <cstdint>
#include <stdexcept>
#include <type_traits>
#include <variant>
#include <vector>

namespace bbl {

// src/mesh/mesh.ts retained CPU arrays. The native geometry record retains
// every lane the pin exposes, and these copies preserve typed-array value
// semantics for scene code that only reads them.
std::vector<float> mesh_cpu_positions(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = bbl::handle_at(engine.meshes, mesh);
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).positions.copy();
}

std::vector<float> mesh_cpu_normals(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = bbl::handle_at(engine.meshes, mesh);
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).normals.copy();
}

std::vector<float> mesh_cpu_uvs(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = bbl::handle_at(engine.meshes, mesh);
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).uvs.copy();
}

std::vector<std::uint32_t> mesh_cpu_indices(
    const Engine& engine,
    MeshHandle mesh) {
    const auto& record = bbl::handle_at(engine.meshes, mesh);
    return MeshCpuStreamsView(record, record.cpu_streams ? nullptr : &engine.geometries.at(record.geometry)).indices.copy();
}

js::Array<double> asset_root_world_matrix_array(Engine& engine, AssetHandle asset) {
    const auto world = asset_root_world_matrix(engine, asset);
    return js::Array<double>(world.begin(), world.end());
}

// SceneNode is the public union of these concrete nodes. NumericArrayView
// retains the getter's container, including a transform node's lazy matrix owner.
js::NumericArrayView scene_node_world_matrix_view(Engine& engine, const SceneNodeHandle& node) {
    return std::visit([&engine](const auto& concrete) -> js::NumericArrayView {
        using Handle = std::decay_t<decltype(concrete)>;
        if constexpr (std::is_same_v<Handle, MeshHandle>) {
            return js::NumericArrayView(mesh_world_matrix_array(engine, concrete));
        } else if constexpr (std::is_same_v<Handle, TransformNodeHandle>) {
            return js::NumericArrayView(transform_node_world_matrix_view(engine, concrete));
        } else if constexpr (std::is_same_v<Handle, AssetHandle>) {
            return js::NumericArrayView(asset_root_world_matrix_array(engine, concrete));
        } else {
            throw std::runtime_error("Light SceneNode has no world matrix view.");
        }
    }, node);
}

js::Nullable<js::Array<double>> mesh_bound_min_array(const Engine& engine, MeshHandle mesh) {
    const auto bound = mesh_local_bounds(engine, bbl::handle_at(engine.meshes, mesh)).minimum;
    if (!bound) return {};
    return js::Array<double>{bound->x, bound->y, bound->z};
}

js::Nullable<js::Array<double>> mesh_bound_max_array(const Engine& engine, MeshHandle mesh) {
    const auto bound = mesh_local_bounds(engine, bbl::handle_at(engine.meshes, mesh)).maximum;
    if (!bound) return {};
    return js::Array<double>{bound->x, bound->y, bound->z};
}

} // namespace bbl
