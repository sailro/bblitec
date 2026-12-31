#pragma once

/** A mesh's generated data and streams. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <array>
#include <cstddef>
#include <optional>
#include <utility>
#include <vector>

namespace bbl {
namespace {

// The common return shape of the pinned typed-array builders. Their
// bodies below are translated from the pinned AST by PinnedNumericLowerer;
// this record is only the native carrier handed to create_mesh_from_data.
using PinnedMeshData = MeshData;

// A literal-sized pinned allocation lowers to std::array; a dynamic one
// lowers to std::vector. Both return the same owned mesh-data buffer.
template <typename T> std::vector<T> mesh_data_buffer(std::vector<T>& values) {
    return std::move(values);
}

template <typename T, std::size_t N>
std::vector<T> mesh_data_buffer(const std::array<T, N>& values) {
    return {values.begin(), values.end()};
}

template <typename T> js::TypedArray<T> retained_upload_stream(const js::TypedArray<T>& source) {
    // Only the upload needs contiguous elements. CPU streams retain the original view.
    return source.owns_elements() ? source : source.copy_range(0, source.size());
}

[[maybe_unused]] js::F32Array retained_upload_stream(const std::optional<js::F32Array>& source) {
    return source ? retained_upload_stream(*source) : js::F32Array{};
}

// CPU attributes/bounds are retained by upload_mesh_geometry_data. Native GPU
// generations own submitted buffers until topology rematching releases them.
// retainMeshGeometry rewrites boundMin/boundMax from the new positions,
// present when they fold a finite box.
[[maybe_unused]] void retain_replacement_geometry_bounds(Engine& engine, MeshHandle mesh,
                                                         bool has_bounds) {
    auto& record = bbl::handle_at(engine.meshes, mesh);
    record.has_bounds = has_bounds;
    record.bounds_min_override = {};
    record.bounds_max_override = {};
    record.cpu_streams.reset();
    record.retains_u32_gpu_indices = true;
}

} // namespace
} // namespace bbl
