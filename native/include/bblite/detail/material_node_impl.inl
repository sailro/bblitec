/** A node material's textures and its group. */

#include <bblite/node_material.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/material_node.hpp>

#include <algorithm>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl {

NodeMaterialTexture node_material_texture(
    std::string name,
    FileTexture texture) {
    return NodeMaterialTexture{
        std::move(name),
        std::move(texture)};
}

NodeMaterialTexture node_material_texture(
    std::string name,
    const PixelsTexture& texture) {
    return NodeMaterialTexture{std::move(name), texture};
}

NodeMaterialTexture node_material_texture(
    std::string name,
    const SolidTexture& texture) {
    return NodeMaterialTexture{std::move(name), StoredTexture{texture}};
}

NodeMaterialTexture node_material_texture(
    std::string name,
    const StoredTexture& texture) {
    return NodeMaterialTexture{std::move(name), texture};
}

void queue_node_material_group(Scene& scene, MeshHandle mesh) {
    Engine& engine = *scene.engine;
    const MaterialHandle material = bbl::handle_at(engine.meshes, mesh).material;
    if (!handle_names_record(engine.materials, material) ||
        !bbl::handle_at(engine.materials, material).node_material) return;
    auto& groups = scene.state->node_material_groups;
    const auto found = std::find_if(groups.begin(), groups.end(),
        [material](const auto& group) {
            return group->initial_material == material;
        });
    if (found != groups.end()) {
        (*found)->meshes.push_back(mesh);
        return;
    }
    auto group = std::make_shared<NodeMaterialGroupState>();
    group->initial_material = material;
    group->meshes.push_back(mesh);
    groups.push_back(group);
    const std::weak_ptr<SceneState> owner = scene.state;
    scene.deferred_builders.emplace_back([owner, group] {
        const auto state = owner.lock();
        if (!state || state->disposed) return;
        Engine& engine = *state->engine;
        std::vector<std::uint32_t> captured;
        for (const MeshHandle mesh : group->meshes) {
            // _buildGroup is keyed by the material at addToScene, but its
            // builder reads each mesh's current material when it runs.
            const auto current = bbl::handle_at(engine.meshes, mesh).material;
            if (std::find(captured.begin(), captured.end(), current.value) !=
                captured.end()) continue;
            auto& record = bbl::handle_at(engine.materials, current);
            if (!record.node_inputs) {
                throw std::runtime_error("Deferred node group lost its node material.");
            }
            std::vector<FileTexture> textures;
            for (const auto& [name, slot] : record.node_inputs->texture_slots) {
                if (!slot->texture) {
                    throw std::runtime_error(
                        "NodeMaterial: texture binding '" + name +
                        "' not set. Provide it via options.textures.");
                }
                textures.push_back(bound_node_texture(*slot->texture));
            }
            record.shader_textures = std::move(textures);
            static_cast<void>(sample_node_environment(*state, record));
            captured.push_back(current.value);
        }
        if (state->complete_material_group) {
            auto scene = Scene::from_state(state);
            state->complete_material_group(scene, group->initial_material);
        }
    }, SceneDeferredFailure::promise_rejection);
}

} // namespace bbl
