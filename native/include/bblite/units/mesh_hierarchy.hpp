#pragma once

/** A mesh's parent, and the thin-instance pools of an instanced hierarchy. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <stdexcept>
#include <vector>

namespace bbl::scene_detail {
namespace {

// A typed-array handle copy retains its view identity, including for const or temporary receivers.
[[maybe_unused]] js::F32Array copy_hierarchy_binding_matrices(js::F32Array matrices, double target,
                                                              double start, double end) {
    js::array_copy_within(matrices, target, start, end);
    return matrices;
}

[[maybe_unused]] void set_scene_child_parent(Engine& engine, MeshHandle child, MeshHandle parent) {
    set_mesh_transform_parent(engine, child, parent);
}

[[maybe_unused]] void require_acyclic_mesh_parent(const Engine& engine, MeshHandle child,
                                                  MeshHandle parent) {
    MeshHandle cursor = parent;
    std::size_t depth = 0;
    while (cursor.value < engine.meshes.size()) {
        if (cursor.value == child.value || depth++ >= engine.meshes.size()) {
            throw std::runtime_error("Mesh parent cycle detected.");
        }
        cursor = bbl::handle_at(engine.meshes, cursor).parent;
    }
}

[[maybe_unused]] HierarchyInstancePoolRecord&
hierarchy_instance_pool(Engine& engine, HierarchyInstancePoolHandle handle) {
    if (handle.value >= engine.hierarchy_instance_pools.size()) {
        throw std::runtime_error("Invalid hierarchy instance pool handle.");
    }
    return bbl::handle_at(engine.hierarchy_instance_pools, handle);
}

[[maybe_unused]] std::array<float, 16> hierarchy_instance_matrix(const std::vector<float>& matrix) {
    if (matrix.size() < 16) {
        throw std::runtime_error("Hierarchy instance matrix requires sixteen values.");
    }
    std::array<float, 16> result{};
    std::copy_n(matrix.data(), 16, result.data());
    return result;
}

} // namespace
} // namespace bbl::scene_detail
