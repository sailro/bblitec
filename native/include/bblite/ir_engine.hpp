#pragma once

// The engine's answers to the IR program's dynamic reads of engine objects
// (`EngineObjectReads`): a scene node's `children`, `_gpu`, `material` and
// `name`, and the `in` tests of those keys, as the pin's objects carry them.
// The first read that hands scene nodes to the program (`asset_entities`)
// installs them; any other key, or another engine object, stays
// `Unsupported`.

#include <bblite/ir_runtime.hpp>
#include <bblite/runtime.hpp>

namespace bbl::ir {

/**
 * A mesh's `_gpu` as the program sees it: present and truthy for every mesh
 * the loader made; its fields are the engine's, a dynamic read of which is
 * `Unsupported`.
 */
struct MeshGpu {
    MeshHandle mesh;
    [[nodiscard]] bool operator==(const MeshGpu&) const = default;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(mesh); }
};

namespace detail {

[[nodiscard]] inline Engine*& reads_engine() {
    static Engine* engine = nullptr;
    return engine;
}

/** The scene node an engine object is, where it is one. */
[[nodiscard]] inline std::optional<SceneNodeHandle> scene_node_of(const EngineObject& object) {
    if (const auto* mesh = object.get_if<MeshHandle>())
        return SceneNodeHandle(*mesh);
    if (const auto* node = object.get_if<TransformNodeHandle>())
        return SceneNodeHandle(*node);
    if (const auto* asset = object.get_if<AssetHandle>())
        return SceneNodeHandle(*asset);
    return std::nullopt;
}

/** A scene node as the program holds it: its own handle boxed. */
[[nodiscard]] inline Value box_scene_node(const SceneNodeHandle& node) {
    return std::visit([](const auto& handle) { return box_engine(handle); }, node);
}

/** A scene node's name: a mesh's, a transform node's, an imported root's own node's. */
[[nodiscard]] inline std::optional<Value> scene_node_name(Engine& engine,
                                                          const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node))
        return Value(handle_at(engine.meshes, *mesh).name);
    if (const auto* transform = std::get_if<TransformNodeHandle>(&node))
        return Value(handle_at(engine.transform_nodes, *transform).name);
    const AssetRecord& asset = engine.assets.at(std::get<AssetHandle>(node).value);
    if (asset.root_node.value == invalid_handle)
        return std::nullopt;
    return Value(handle_at(engine.transform_nodes, asset.root_node).name);
}

[[nodiscard]] inline std::optional<Value> scene_node_get(const EngineObject& object,
                                                         std::string_view key) {
    Engine* engine = reads_engine();
    const auto node = scene_node_of(object);
    if (!engine || !node)
        return std::nullopt;
    const auto* mesh = std::get_if<MeshHandle>(&*node);
    if (key == "children") {
        Array<Value> children;
        for (const SceneNodeHandle& child : scene_node_children(*engine, *node))
            children.push_back(box_scene_node(child));
        return Value(std::move(children));
    }
    if (key == "_gpu")
        return mesh ? box_engine(MeshGpu{*mesh}) : Value();
    if (key == "material")
        return mesh ? box_engine(handle_at(engine->meshes, *mesh).material) : Value();
    if (key == "name")
        return scene_node_name(*engine, *node);
    return std::nullopt;
}

[[nodiscard]] inline std::optional<bool> scene_node_has(const EngineObject& object,
                                                        std::string_view key) {
    const auto node = scene_node_of(object);
    if (!reads_engine() || !node)
        return std::nullopt;
    if (key == "children" || key == "name")
        return true;
    // Only a mesh carries geometry and a material slot (load-gltf.ts's
    // `buildTightGltfMesh`); a transform node and the imported root do not.
    if (key == "_gpu" || key == "material")
        return std::holds_alternative<MeshHandle>(*node);
    return std::nullopt;
}

} // namespace detail

/**
 * A glTF container's `entities` whose loader appended none (the engine
 * reach proves its document declares no punctual light): its synthetic root
 * alone, as the program's array. It installs the engine's reads of the scene
 * nodes the program reaches from it.
 */
[[nodiscard]] inline Value asset_entities(Engine& engine, AssetHandle asset) {
    detail::reads_engine() = &engine;
    engine_object_reads() = {&detail::scene_node_get, &detail::scene_node_has};
    return Value(Array<Value>{box_engine(asset)});
}

} // namespace bbl::ir
