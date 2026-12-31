#pragma once

/**
 * The records `cloneTransformNode` makes, under the walk scene_core.cpp
 * lowers from the pin.
 */

#include <bblite/runtime.hpp>

#include <algorithm>
#include <cstdint>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace bbl {

/** The nodes one `cloneTransformNode` call made, each under the node it copies. */
struct SceneNodeCopies {
    /** Every mesh made, in the walk's order. */
    std::vector<MeshHandle> meshes;
    std::unordered_map<std::uint64_t, MeshHandle> mesh_of;
    std::unordered_map<std::uint64_t, TransformNodeHandle> node_of;

    void add(MeshHandle source, MeshHandle made) {
        meshes.push_back(made);
        mesh_of.try_emplace(key(source), made);
    }
    const TransformNodeHandle& add(const TransformNodeHandle& source,
                                   const TransformNodeHandle& made) {
        node_of.try_emplace(key(source), made);
        return made;
    }
    /** What `sources` lists as copies, an absent handle for a node the walk did not reach. */
    template <typename Handle>
    [[nodiscard]] static std::vector<Handle>
    listed(const std::unordered_map<std::uint64_t, Handle>& copies,
           const std::vector<Handle>& sources) {
        std::vector<Handle> result;
        result.reserve(sources.size());
        for (const Handle& source : sources) {
            const auto found = copies.find(key(source));
            result.push_back(found == copies.end() ? Handle{} : found->second);
        }
        return result;
    }

private:
    template <typename Handle> [[nodiscard]] static std::uint64_t key(const Handle& node) {
        return (static_cast<std::uint64_t>(node.generation) << 32) | node.value;
    }
};

/**
 * `initMeshTransform({ ...mesh, name, children: [] }, ...position, ...rotation, ...scaling)`:
 * every field of the source over a world state of its own, which no parent,
 * import or scene names yet.
 */
[[nodiscard]] inline MeshRecord spread_mesh_record(const MeshRecord& source, std::string name,
                                                   Vec3d position, Vec3 rotation, Vec3 scaling) {
    MeshRecord record = source;
    record.name = std::move(name);
    record.position = position;
    record.rotation = rotation;
    record.has_rotation_quaternion = false;
    record.scaling = scaling;
    record.local_matrix.reset();
    record.children.clear();
    record.parented_meshes.clear();
    record.parented_lights.clear();
    record.parent = {};
    record.transform_parent = {};
    record.light_parent = {};
    clear_mesh_world_matrix_provider(record);
    record.parent_world.reset();
    record.outer_position = {};
    record.outer_rotation = {};
    record.outer_scaling = {1, 1, 1};
    record.outer_has_rotation_quaternion = false;
    record.import_owner = {};
    record.import_linked = false;
    record.left_import_root = false;
    return record;
}

/**
 * The skeleton and morph targets a clone shares with its source: whatever
 * poses the source's names the clone too.
 */
inline void share_mesh_deformation(Engine& engine, MeshHandle source, MeshHandle clone) {
    for (SceneSkeletonRecord& skeleton : engine.scene_skeletons)
        if (std::find(skeleton.meshes.begin(), skeleton.meshes.end(), source) !=
            skeleton.meshes.end())
            skeleton.meshes.push_back(clone);
    if (const MorphTargets morph = mesh_morph_targets(engine, source)) {
        handle_at(engine.meshes, clone).morph_targets = morph;
        morph->meshes.push_back(clone);
    }
    for (const AssetRecord& asset : engine.assets)
        if (asset.clone_mesh_animation)
            asset.clone_mesh_animation(source, clone);
}

/** The container record of a cloned imported root: the source's, over the clone's own nodes. */
[[nodiscard]] inline AssetRecord cloned_asset_record(const AssetRecord& source,
                                                     const TransformNodeHandle& root,
                                                     const SceneNodeCopies& copies) {
    AssetRecord clone;
    clone.has_synthetic_root = source.has_synthetic_root;
    clone.root_position = source.root_position;
    clone.root_rotation = source.root_rotation;
    clone.root_scaling = source.root_scaling;
    clone.root_rotation_quaternion = source.root_rotation_quaternion;
    clone.root_quaternion_version = source.root_quaternion_version;
    clone.root_synced_quaternion_version = source.root_synced_quaternion_version;
    // Each copy's parent link is set as it is made.
    clone.hierarchy_linked = true;
    clone.root_node = root;
    clone.nodes = SceneNodeCopies::listed(copies.node_of, source.nodes);
    // The source's own order, which its mesh walks index, while the tree
    // still holds every loaded mesh and no other.
    std::vector<MeshHandle> loaded = SceneNodeCopies::listed(copies.mesh_of, source.meshes);
    const bool same =
        loaded.size() == copies.meshes.size() &&
        std::ranges::none_of(loaded, [](MeshHandle mesh) { return mesh.value == invalid_handle; });
    clone.meshes = same ? std::move(loaded) : copies.meshes;
    if (same)
        clone.source_mesh_walks = source.source_mesh_walks;
    return clone;
}

} // namespace bbl
