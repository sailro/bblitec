/** A container's meshes and a node's children and pool, as the program enumerates them. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/thin_instance_data.hpp>
#include <bblite/ts_runtime.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <stdexcept>
#include <type_traits>
#include <variant>
#include <vector>

namespace bbl {

js::Array<MeshHandle> container_meshes(Engine& engine, const js::Array<SceneNodeHandle>& entities) {
    js::Array<MeshHandle> meshes;
    std::array<std::vector<bool>, std::variant_size_v<SceneNodeHandle>> seen{};
    const auto visit = [&](const auto& self, const SceneNodeHandle& node) -> void {
        const std::uint32_t slot = std::visit([](const auto& concrete) { return concrete.value; }, node);
        auto& visited = seen.at(node.index());
        if (slot >= visited.size()) visited.resize(static_cast<std::size_t>(slot) + 1u);
        if (visited[slot]) return;
        visited[slot] = true;
        if (const auto* mesh = std::get_if<MeshHandle>(&node)) meshes.push_back(*mesh);
        for (const SceneNodeHandle child : scene_node_children(engine, node)) self(self, child);
    };
    for (const SceneNodeHandle& entity : entities) visit(visit, entity);
    return meshes;
}

js::Nullable<std::shared_ptr<ThinInstancePoolData>> scene_node_thin_instance_pool(Engine& engine, const SceneNodeHandle& node) {
    const auto* mesh = std::get_if<MeshHandle>(&node);
    if (!mesh) return {};
    const auto& pool = bbl::handle_at(engine.meshes, *mesh).thin_instances;
    return pool ? js::Nullable<std::shared_ptr<ThinInstancePoolData>>{pool} : js::Nullable<std::shared_ptr<ThinInstancePoolData>>{};
}

bool scene_node_has_thin_instance_property(Engine& engine, const SceneNodeHandle& node) {
    return scene_node_thin_instance_pool(engine, node).has_value();
}

std::size_t SceneNodeChildrenView::size() const {
    return std::visit([&](const auto& concrete) -> std::size_t {
        using Handle = std::decay_t<decltype(concrete)>;
        if constexpr (std::is_same_v<Handle, MeshHandle>) {
            return bbl::handle_at(engine_->meshes, concrete).children.size();
        } else if constexpr (std::is_same_v<Handle, TransformNodeHandle>) {
            return bbl::handle_at(engine_->transform_nodes, concrete).children.size();
        } else if constexpr (std::is_same_v<Handle, LightHandle>) {
            return 0u;
        } else {
            const auto root = bbl::handle_at(engine_->assets, concrete).root_node;
            if (root.value == invalid_handle)
                throw std::runtime_error("SceneNode.children requires a retained imported node hierarchy.");
            return bbl::handle_at(engine_->transform_nodes, root).children.size();
        }
    }, node_);
}

SceneNodeHandle SceneNodeChildrenView::operator[](std::size_t index) const {
    return std::visit([&](const auto& concrete) -> SceneNodeHandle {
        using Handle = std::decay_t<decltype(concrete)>;
        if constexpr (std::is_same_v<Handle, MeshHandle>) {
            return bbl::handle_at(engine_->meshes, concrete).children.at(index);
        } else if constexpr (std::is_same_v<Handle, LightHandle>) {
            (void)index;
            throw std::out_of_range("Light SceneNode has no children.");
        } else {
            const auto root = [&]() {
                if constexpr (std::is_same_v<Handle, TransformNodeHandle>) return concrete;
                else return bbl::handle_at(engine_->assets, concrete).root_node;
            }();
            const auto& child = bbl::handle_at(engine_->transform_nodes, root).children.at(index);
            return std::visit([](const auto& entry) -> SceneNodeHandle { return entry; }, child);
        }
    }, node_);
}

} // namespace bbl
