#pragma once

/** The JSON readers, hierarchy and uploads of a .babylon file. */

#include <bblite/js_data.hpp>
#include <bblite/mesh_vertex_packing.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl::babylon_detail {
namespace {

struct BabylonHierarchyNode {
    std::string id;
    std::size_t parent = invalid_handle;
    std::vector<std::size_t> children;
    upstream::TrsLanes transform;
    MeshHandle mesh;
};

struct BabylonNodeMap {
    std::vector<std::pair<std::string, std::size_t>> entries;
    std::unordered_map<std::string, std::size_t> indices;
    auto begin() const { return entries.begin(); }
    auto end() const { return entries.end(); }
};

[[maybe_unused]] std::size_t find_babylon_node(const BabylonNodeMap& nodes, const std::string& id) {
    const auto found = nodes.indices.find(id);
    return found != nodes.indices.end() ? nodes.entries.at(found->second).second : invalid_handle;
}

[[maybe_unused]] void set_babylon_node(BabylonNodeMap& nodes, const std::string& id,
                                       std::size_t node) {
    const auto [found, inserted] = nodes.indices.try_emplace(id, nodes.entries.size());
    if (inserted)
        nodes.entries.emplace_back(id, node);
    else
        nodes.entries.at(found->second).second = node;
}

using Json = nlohmann::json;

// The camera derivation's reads: the pinned parseBabylonCamera consumes the
// JSON values as JavaScript numbers, so these stay double up to the record's
// own stores instead of round-tripping through a float lane.
[[maybe_unused]] double double_at(const Json& object, const char* name, std::size_t index,
                                  double fallback) {
    const auto values = object.find(name);
    return values != object.end() && values->is_array() && index < values->size() &&
                   (*values)[index].is_number()
               ? (*values)[index].get<double>()
               : fallback;
}

// A .babylon export commonly writes an unused optional field as JSON null
// rather than omitting it -- Sponza writes every unset id, texture slot and
// parent that way -- so reading one has to treat null as absent instead of
// asking nlohmann to convert it.
[[maybe_unused]] std::string string_or(const Json& object, const char* name,
                                       std::string fallback = std::string{}) {
    const auto found = object.find(name);
    return found != object.end() && found->is_string() ? found->get<std::string>() : fallback;
}

// The pinned loader hands bakeLocalMatrix the node's localMatrix as the
// JSON numbers it parsed -- doubles -- and only when the node carries one
// (`md.localMatrix && bakeLocalMatrix`, load-babylon.ts). A matrix that is
// not sixteen numbers reaches arithmetic the pin runs over `undefined`,
// which is refused here instead.
[[maybe_unused]] std::array<double, 16> babylon_local_matrix(const Json& value) {
    std::array<double, 16> matrix{};
    if (!value.is_array() || value.size() != matrix.size() ||
        !std::all_of(value.begin(), value.end(),
                     [](const Json& cell) { return cell.is_number(); })) {
        throw std::runtime_error("A .babylon localMatrix must carry sixteen numbers.");
    }
    for (std::size_t index = 0; index < matrix.size(); ++index) {
        matrix[index] = value[index].get<double>();
    }
    return matrix;
}

// Project the linked source hierarchy into native records and traversal
// order: a mesh keeps its own TRS and local vertices, and composes under its
// parent nodes' world, which the pin's node hierarchy holds.
[[maybe_unused]] void realize_babylon_hierarchy(Engine& engine, AssetRecord& asset,
                                                const std::vector<BabylonHierarchyNode>& nodes,
                                                const std::vector<std::size_t>& roots) {
    std::vector<std::array<float, 16>> worlds(nodes.size());
    std::vector<std::uint8_t> state(nodes.size());
    const auto world = [&](auto&& self, std::size_t index) -> const std::array<float, 16>& {
        if (state.at(index) == 2)
            return worlds.at(index);
        if (state.at(index) == 1)
            throw std::runtime_error("Cyclic .babylon node hierarchy.");
        state[index] = 1;
        const auto& node = nodes.at(index);
        auto local = upstream::trs_matrix(node.transform);
        if (node.parent != invalid_handle) {
            std::array<double, 16> product{};
            upstream::mat4_multiply_into_f64(product, 0, self(self, node.parent), 0, local, 0);
            local = upstream::narrow_mat4(product);
        }
        worlds[index] = local;
        state[index] = 2;
        return worlds[index];
    };
    for (std::size_t index = 0; index < nodes.size(); ++index) {
        const auto& node = nodes[index];
        if (node.mesh.value == invalid_handle || node.parent == invalid_handle)
            continue;
        bbl::handle_at(engine.meshes, node.mesh).parent_world = world(world, node.parent);
    }
    std::vector<std::size_t> pending(roots.rbegin(), roots.rend());
    std::vector<bool> seen(nodes.size());
    while (!pending.empty()) {
        const auto index = pending.back();
        pending.pop_back();
        if (seen.at(index))
            continue;
        seen[index] = true;
        const auto& node = nodes.at(index);
        if (node.mesh.value != invalid_handle)
            asset.meshes.push_back(node.mesh);
        pending.insert(pending.end(), node.children.rbegin(), node.children.rend());
    }
}

[[maybe_unused]] bool babylon_json_truthy(const Json& object, const char* key) {
    const auto found = object.find(key);
    if (found == object.end() || found->is_null())
        return false;
    if (found->is_boolean())
        return found->get<bool>();
    if (found->is_number())
        return found->get<double>() != 0.0;
    if (found->is_string())
        return !found->get_ref<const std::string&>().empty();
    return true;
}

[[maybe_unused]] const Json& babylon_json_field(const Json& object, const char* key) {
    static const Json absent;
    const auto found = object.find(key);
    return found == object.end() ? absent : *found;
}

[[maybe_unused]] double babylon_json_length(const Json& object, const char* key) {
    const auto& value = babylon_json_field(object, key);
    return value.is_array() ? static_cast<double>(value.size()) : 0.0;
}

[[maybe_unused]] Vec3d babylon_vec3(const std::array<double, 3>& values) {
    return Vec3d{values[0], values[1], values[2]};
}

[[maybe_unused]] Color3d babylon_color3(const std::array<double, 3>& values) {
    return Color3d{values[0], values[1], values[2]};
}

[[maybe_unused]] std::vector<float> babylon_f32(const Json& values) {
    return values.get<std::vector<float>>();
}

[[maybe_unused]] std::vector<std::uint32_t> babylon_u32(const Json& values) {
    std::vector<std::uint32_t> result;
    result.reserve(values.size());
    for (const auto& value : values)
        result.push_back(js::to_uint32(value.get<double>()));
    return result;
}

/** `compute_aabb` is the fold the pin makes of a mesh's `_cpuPositions` where it bounds them. */
template <typename ComputeAabb>
std::uint32_t upload_babylon_mesh(Engine& engine, const std::vector<float>& positions,
                                  const std::vector<float>& normals,
                                  const std::vector<std::uint32_t>& indices,
                                  const std::vector<float>& uvs, const std::vector<float>& uvs2,
                                  const ComputeAabb& compute_aabb) {
    const auto vertex_count = positions.size() / 3;
    if (positions.size() % 3 != 0 || normals.size() != positions.size())
        throw std::runtime_error("A .babylon mesh requires matching position and normal triples.");
    if ((!uvs.empty() && uvs.size() < vertex_count * 2) ||
        (!uvs2.empty() && uvs2.size() < vertex_count * 2))
        throw std::runtime_error("A .babylon mesh requires a UV pair for each vertex.");
    ModelGeometry geometry;
    const std::vector<float> absent;
    geometry.vertices = pal::pack_mesh_vertices(positions, normals, uvs, uvs2, absent, absent);
    geometry.indices = indices;
    if (vertex_count > 0) {
        const auto bounds = compute_aabb(positions);
        const auto corner = [&](std::size_t end) {
            return Vec3{static_cast<float>(bounds[end][0]), static_cast<float>(bounds[end][1]),
                        static_cast<float>(bounds[end][2])};
        };
        geometry.bounds_min = corner(0);
        geometry.bounds_max = corner(1);
    }
    return store_geometry_record(engine, std::move(geometry));
}

[[maybe_unused]] std::size_t create_babylon_mesh(Engine& engine,
                                                 std::vector<BabylonHierarchyNode>& nodes,
                                                 const std::string& name, const std::string& id,
                                                 MaterialHandle material, bool receives_shadows,
                                                 std::uint32_t geometry,
                                                 const upstream::TrsLanes& transform) {
    MeshRecord mesh;
    mesh.name = name;
    mesh.id = id;
    mesh.geometry = geometry;
    mesh.material = material;
    mesh.receives_shadows = receives_shadows;
    mesh.position = transform.position;
    mesh.rotation = transform.rotation;
    mesh.scaling = transform.scaling;
    mesh.has_rotation_quaternion = transform.has_rotation_quaternion;
    mesh.rotation_quaternion = transform.rotation_quaternion;
    BabylonHierarchyNode node;
    node.id = id;
    node.transform = transform;
    node.mesh = store_mesh_record(engine, std::move(mesh));
    const auto index = nodes.size();
    nodes.push_back(std::move(node));
    return index;
}

[[maybe_unused]] std::size_t create_babylon_container(std::vector<BabylonHierarchyNode>& nodes,
                                                      const upstream::TrsLanes& transform) {
    const auto index = nodes.size();
    BabylonHierarchyNode node;
    node.transform = transform;
    nodes.push_back(std::move(node));
    return index;
}

[[maybe_unused]] std::vector<std::string> babylon_material_ids(const Json& values) {
    std::vector<std::string> result;
    result.reserve(values.size());
    for (const auto& value : values)
        result.push_back(value.is_string() ? value.get<std::string>() : std::string{});
    return result;
}

} // namespace
} // namespace bbl::babylon_detail
