#pragma once

// The engine's answers to the IR program's dynamic reads of engine objects
// (`EngineObjectReads`): a scene node's `children`, `_gpu`, `material`,
// `skeleton`, `name` and transform lanes, and the `in` tests of all but
// `skeleton`, as the pin's objects carry them, a loaded punctual light's
// included. The program's engine installs them where it is created; any
// other key, or another engine object, stays `Unsupported`. Engine records
// the pin holds as plain objects (`vat_clips`) are made here too, and the
// record a texture's UV transform properties write (`texture_uv_record`).
// Every engine program includes it: a realm engine's canvas
// (`remember_engine_canvas`), run-time line rows, a sprite render target
// and a baked readback's pixels are spelled here too, as is the atlas of a
// SpriteAtlas the program built as data (`sprite_atlas_of`).

#include <bblite/features/has_gamepad.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/scene_node_transforms.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_texture_texels.hpp>
#include <bblite/runtime.hpp>

#include <unordered_map>
#include <utility>

namespace bbl {
/**
 * `addToScene(scene, camera)`: nothing; a camera's handle reaches the
 * scene's own `camera` store, not its node list.
 */
inline void add_to_scene(Scene&, CameraHandle) {}
} // namespace bbl

namespace bbl::ir {

/**
 * A pick's `pickedMesh` as a program value: the mesh or splat mesh it hit,
 * null for a miss and for a billboard sprite (the pin hangs that on
 * `_spritePick` instead).
 */
[[nodiscard]] inline Value picked_node(const PickingInfo& info) {
    if (info.picked_kind == PickedNodeKind::mesh)
        return box_engine(picked_mesh(info));
    if (info.picked_kind == PickedNodeKind::splat_mesh)
        return box_engine(SplatMeshHandle{info.picked_index});
    return Value(js::Null{});
}

namespace detail {
/** A data SpriteAtlas record's `[x, y]` lane pair named `key`. */
[[nodiscard]] inline Vec2d data_atlas_lanes(const Value& record, std::string_view key,
                                            PropertyCache& cache) {
    const Value lanes = get(record, key, cache);
    return Vec2d{tuple_number(lanes, 0), tuple_number(lanes, 1)};
}
} // namespace detail

/**
 * A SpriteAtlas value as the engine's atlas: the one it boxes, or, for one
 * the program built as data (the pin's plain `{ texture, textureSizePx,
 * frames, premultipliedAlpha }`), an atlas made once per object of its
 * texture's texels and its frames.
 */
[[nodiscard]] inline SpriteAtlasHandle sprite_atlas_of(Engine& engine, const Value& value) {
    const auto* object = value.get_if<ObjectRef>();
    if (!object)
        return unbox_engine<SpriteAtlasHandle>(value, "a sprite-atlas");
    auto& made = engine_ir_table<js::WeakMap<SpriteAtlasHandle>>(engine);
    const js::WeakIdentity key(*object);
    if (const auto found = made.get(key))
        return *found;
    struct Caches {
        PropertyCache texture, size, premultiplied, frames, uv_min, uv_max, source_size, pivot;
    };
    auto& caches = js::realm_scratch<Caches>();
    SpriteAtlasRecord atlas;
    const auto texture =
        unbox_engine<StoredTexture>(get(value, "texture", caches.texture), "a texture");
    if (const auto* file = std::get_if<FileTexture>(&texture)) {
#if BBLITE_HAS_IMAGE_DECODER
        atlas.rgba = pal::shared_texture_texels(file->data).rgba;
        atlas.sampler = file->data.sampler;
#else
        (void)file;
        throw std::runtime_error("This scene was built without image decoding.");
#endif
    } else if (const auto* pixels = std::get_if<PixelsTexture>(&texture)) {
        atlas.rgba = share_texels(pixels->rgba.snapshot());
        atlas.sampler = pixels->sampler;
    } else if (const auto* solid = std::get_if<SolidTexture>(&texture)) {
        const TextureData data = solid_texture_data(*solid);
        atlas.rgba = share_texels(data.bytes);
        atlas.sampler = data.sampler;
    } else {
        throw std::runtime_error("Data sprite atlases require a file, pixels or solid texture.");
    }
    const Value size = get(value, "textureSizePx", caches.size);
    atlas.width = js::to_uint32(tuple_number(size, 0));
    atlas.height = js::to_uint32(tuple_number(size, 1));
    atlas.premultiplied_alpha = truthy(get(value, "premultipliedAlpha", caches.premultiplied));
    atlas.mip_maps = false;
    for (const Value& frame : array_of(get(value, "frames", caches.frames)))
        atlas.frames.push_back(
            SpriteFrame{detail::data_atlas_lanes(frame, "uvMin", caches.uv_min),
                        detail::data_atlas_lanes(frame, "uvMax", caches.uv_max),
                        detail::data_atlas_lanes(frame, "sourceSizePx", caches.source_size),
                        detail::data_atlas_lanes(frame, "pivot", caches.pivot)});
    engine.sprite_atlases.push_back(std::move(atlas));
    const SpriteAtlasHandle handle{static_cast<std::uint32_t>(engine.sprite_atlases.size() - 1)};
    made.set(key, handle);
    return handle;
}

/** A realm engine's canvas element, kept where it is created for `engine.canvas`. */
inline void remember_engine_canvas(const Engine& engine, UiElementHandle canvas) {
    engine.ir_realm_canvas = canvas;
}

/** As above, for a canvas held as a value: an element is kept, an OffscreenCanvas is none. */
inline void remember_engine_canvas(const Engine& engine, const Value& canvas) {
    if (const auto* object = canvas.get_if<EngineObject>())
        if (const auto* element = object->get_if<UiElementHandle>())
            remember_engine_canvas(engine, *element);
}

/** `engine.canvas`: the canvas element the realm engine was created on. */
[[nodiscard]] inline UiElementHandle engine_canvas(const Engine& engine) {
    if (!engine.ir_realm_canvas)
        throw Unsupported("An engine's canvas, other than a realm engine's, is not read.");
    return *engine.ir_realm_canvas;
}

/**
 * The native DOM target a value names, for an element interface's
 * `instanceof`: an event's target (a boxed `DomEventTargetValue`), or an
 * element of the document `document`; none for another value.
 */
[[nodiscard]] inline std::optional<DomEventTargetValue> dom_instance_target(const Value& value,
                                                                            Engine& document) {
    const auto* object = value.get_if<EngineObject>();
    if (!object)
        return std::nullopt;
    if (const auto* target = object->get_if<DomEventTargetValue>())
        return *target;
    if (const auto* element = object->get_if<UiElementHandle>())
        return dom_target_value(document, DomEventTarget::node(element->value));
    return std::nullopt;
}

/** A uniform's value held natively (a number, a typed array): as it is (`set_shader_uniform`). */
template <class T> [[nodiscard]] T uniform_lanes(const T& value) { return value; }

/**
 * A uniform's value held dynamically: a number, or a list of numbers, as
 * `set_shader_uniform` reads lanes (its size and indices), each ToNumber.
 */
[[nodiscard]] inline std::vector<double> uniform_lanes(const Value& value) {
    if (const auto* values = value.get_if<Array<Value>>()) {
        std::vector<double> lanes;
        for (const Value& lane : *values)
            lanes.push_back(to_number(lane));
        return lanes;
    }
    if (value.is<double>())
        return {to_number(value)};
    throw Unsupported("A uniform's value other than a number or a list of numbers is not set.");
}

/**
 * A baked Canvas2D readback (`bakedCanvasPixels`): `{ data }`, its pixels
 * a fresh Uint8ClampedArray of the packaged bytes at `path`.
 */
[[nodiscard]] inline Value baked_image_data(const std::string& path) {
    const auto bytes = pal::read_binary_file(path);
    js::TypedArray<js::ClampedByte> pixels(bytes.size());
    for (std::size_t index = 0; index < bytes.size(); ++index)
        js::typed_array_write(pixels, static_cast<double>(index),
                              static_cast<double>(bytes[index]));
    static const Shape& shape = Shape::literal({"data"});
    return make_object(shape, {typed_value(std::move(pixels))});
}

/**
 * `createRenderTexture2D(engine, width, height)`: a sprite renderer's
 * target texture, held as `SpriteRenderTexture` in `StoredTexture`,
 * its size the target's.
 */
[[nodiscard]] inline StoredTexture sprite_render_texture(Engine& engine, double width,
                                                         double height) {
    SpriteRenderTexture texture;
    texture.handle = create_sprite_render_texture(engine, width, height);
    texture.width = js::to_uint32(width);
    texture.height = js::to_uint32(height);
    texture.identity = engine.next_file_texture_identity++;
    return texture;
}

/** The sprite render target a texture holds (`sprite_render_texture`); a TypeError for another. */
[[nodiscard]] inline SpriteRenderTextureHandle
sprite_render_texture_of(const StoredTexture& texture) {
    const auto* target = stored_sprite_render_texture(texture);
    if (!target)
        throw js::NamedError(
            "TypeError",
            "setSpriteRendererTarget requires a createRenderTexture2D texture or null.");
    return *target;
}

/**
 * `texture.texture.destroy()`: a sprite render target's texture disposed;
 * a file or pixels texture is an immutable engine asset, which nothing
 * disposes.
 */
inline void destroy_texture(Engine& engine, const StoredTexture& texture) {
    if (const auto* target = stored_sprite_render_texture(texture))
        dispose_sprite_render_texture(engine, *target);
}

/**
 * Polylines a program holds (`Vec3[][]`, or one `Vec3[]` row): the nested
 * data the generated line flatten reads, each point's x, y and z ToNumber;
 * a TypeError for a value that is not such a list.
 */
[[nodiscard]] inline std::vector<std::vector<Vec3>> line_rows(const Value& lines, bool row) {
    if (row)
        return {vec3_list<Vec3>(lines)};
    return vec3_lists<Vec3>(lines);
}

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

/**
 * A skinned mesh's `skeleton` as the program sees it: present and truthy
 * while the mesh carries its live skeleton; its fields are the engine's, a
 * dynamic read of which is `Unsupported`.
 */
struct MeshSkeleton {
    MeshHandle mesh;
    [[nodiscard]] bool operator==(const MeshSkeleton&) const = default;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(mesh); }
};

#if BBLITE_SCENE_NODE_TRANSFORMS
namespace detail {
/** A lane's component `axis` (`x`, `y`, `z`, then a quaternion's `w`), as a number. */
template <typename Lane> [[nodiscard]] double lane_component(const Lane& lane, std::size_t axis) {
    if constexpr (requires { lane.w; })
        if (axis == 3)
            return static_cast<double>(lane.w);
    return static_cast<double>(axis == 0 ? lane.x : axis == 1 ? lane.y : lane.z);
}

/**
 * The program's object for a node's lane: its components (`x`, `y`, `z`, a quaternion's
 * `w`) accessors reading the lane through `Read` and writing it through `Write`.
 */
template <auto Read, auto Write>
[[nodiscard]] Value lane_object(Engine& engine, const SceneNodeHandle& node) {
    using Lane = std::remove_cvref_t<decltype(Read(engine, node))>;
    using Component = std::remove_cvref_t<decltype(Lane{}.x)>;
    using Environment = std::tuple<WeakEngine, SceneNodeHandle, std::size_t>;
    constexpr std::array<std::string_view, 4> axes{"x", "y", "z", "w"};
    constexpr std::size_t count = requires(Lane lane) { lane.w; } ? 4 : 3;
    const WeakEngine weak_engine{engine};
    Value lane = make_literal();
    for (std::size_t axis = 0; axis < count; ++axis)
        define_accessor(lane, axes[axis],
                        Value(Function(js::make_closure(
                            Environment{weak_engine, node, axis},
                            [](auto& environment, Value, Array<Value>) -> Value {
                                const auto& [owner, at, index] = environment;
                                return Value(lane_component(Read(*owner, at), index));
                            }))),
                        Value(Function(js::make_closure(
                            Environment{weak_engine, node, axis},
                            [](auto& environment, Value, Array<Value> arguments) -> Value {
                                const auto& [owner, at, index] = environment;
                                Write(*owner, at, index,
                                      static_cast<Component>(to_number(argument(arguments, 0))));
                                return Value();
                            }))));
    detail::add_property(
        **lane.get_if<ObjectRef>(), "set",
        Value(Function(js::make_closure(
            std::tuple<WeakEngine, SceneNodeHandle>{weak_engine, node},
            [](auto& environment, Value self, Array<Value> arguments) -> Value {
                const auto& [owner, at] = environment;
                for (std::size_t axis = 0; axis < count; ++axis)
                    Write(*owner, at, axis,
                          static_cast<Component>(to_number(argument(arguments, axis))));
                return self;
            }))),
        false, nullptr);
    return lane;
}
} // namespace detail

/**
 * A scene node's lane `key` read whole (`const q = node.rotationQuaternion`): the program's
 * object whose components read and write the node's own lane through its generated helpers
 * (`scene:node-transforms`), as the pin hands out the node's own vector; none for another key.
 */
[[nodiscard]] inline std::optional<Value>
scene_node_lane(Engine& engine, const SceneNodeHandle& node, std::string_view key) {
    if (key == "position")
        return detail::lane_object<&scene_node_position, &set_scene_node_position_component>(engine,
                                                                                             node);
    if (key == "rotation")
        return detail::lane_object<&scene_node_rotation, &set_scene_node_rotation_component>(engine,
                                                                                             node);
    if (key == "rotationQuaternion")
        return detail::lane_object<&scene_node_rotation_quaternion,
                                   &set_scene_node_rotation_quaternion_component>(engine, node);
    if (key == "scaling")
        return detail::lane_object<&scene_node_scaling, &set_scene_node_scaling_component>(engine,
                                                                                           node);
    return std::nullopt;
}

/** A lane `scene_node_lane` names, which generation proved: refuses another key. */
[[nodiscard]] inline Value scene_node_known_lane(Engine& engine, const SceneNodeHandle& node,
                                                 std::string_view key) {
    if (auto lane = scene_node_lane(engine, node, key))
        return *std::move(lane);
    throw Unsupported("A scene node's " + std::string(key) + " is not a lane read whole.");
}
#endif

/** A scene node's `children` read off its handle, each boxed, as a fresh array of the program's. */
[[nodiscard]] inline Value scene_node_children_value(Engine& engine, const SceneNodeHandle& node) {
    Array<Value> children;
    for (const SceneNodeHandle& child : scene_node_children(engine, node))
        children.push_back(box_engine(child));
    return Value(std::move(children));
}

namespace detail {

[[nodiscard]] inline WeakEngine& reads_engine() {
    // Each realm's thread runs its own engine, cleared on RealmScope teardown.
    struct Slot {
        WeakEngine engine;
    };
    return js::realm_scratch<Slot>().engine;
}

/** The scene node an engine object is, where it is one. */
[[nodiscard]] inline std::optional<SceneNodeHandle> scene_node_of(const EngineObject& object) {
    if (const auto* scene_node = object.get_if<SceneNodeHandle>())
        return *scene_node;
    if (const auto* mesh = object.get_if<MeshHandle>())
        return SceneNodeHandle(*mesh);
    if (const auto* node = object.get_if<TransformNodeHandle>())
        return SceneNodeHandle(*node);
    if (const auto* asset = object.get_if<AssetHandle>())
        return SceneNodeHandle(*asset);
    if (const auto* light = object.get_if<LightHandle>())
        return SceneNodeHandle(*light);
    return std::nullopt;
}

/** A scene node's name: a mesh's, a transform node's, an imported root's own node's, or a light's. */
[[nodiscard]] inline std::optional<Value> scene_node_name(Engine& engine,
                                                          const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node))
        return Value(handle_at(engine.meshes, *mesh).name);
    if (const auto* transform = std::get_if<TransformNodeHandle>(&node))
        return Value(handle_at(engine.transform_nodes, *transform).name);
    if (std::holds_alternative<LightHandle>(node))
        return Value(std::string());
    const AssetRecord& asset = engine.assets.at(std::get<AssetHandle>(node).value);
    if (asset.root_node.value == invalid_handle)
        return std::nullopt;
    return Value(handle_at(engine.transform_nodes, asset.root_node).name);
}

/**
 * A glTF punctual light the loader appended to its container's entities
 * (gltf-feature-lights-punctual.ts): a scene node of no children, named "",
 * holding no geometry or material (light-base.ts's `createLightBase`).
 */
[[nodiscard]] inline std::optional<Value> loaded_light_get(std::string_view key) {
    if (key == "children")
        return Value(Array<Value>{});
    if (key == "_gpu" || key == "material" || key == "skeleton")
        return Value();
    if (key == "name")
        return Value(std::string());
    return std::nullopt;
}

/**
 * A thin-instance pool's members (thin-instance.ts): its `matrices`, the
 * program's typed array sharing the pool's buffer, which a write then
 * `flushThinInstances` uploads, and its active `count`.
 */
[[nodiscard]] inline std::optional<Value> thin_instance_pool_get(const ThinInstancePoolData& pool,
                                                                 std::string_view key) {
    if (key == "matrices") {
        if (const auto* matrices = std::get_if<js::F32Array>(&pool.matrices))
            return typed_value(*matrices);
        return typed_value(std::get<js::F64Array>(pool.matrices));
    }
    if (key == "count")
        return Value(pool.count);
    return std::nullopt;
}

[[nodiscard]] inline std::optional<Value> scene_node_get(const EngineObject& object,
                                                         std::string_view key) {
    if (const auto* pool = object.get_if<std::shared_ptr<ThinInstancePoolData>>())
        return thin_instance_pool_get(**pool, key);
    Engine* engine = reads_engine().try_get();
    if (engine && object.get_if<LightHandle>())
        return loaded_light_get(key);
    const auto node = scene_node_of(object);
    if (!engine || !node)
        return std::nullopt;
    const auto* mesh = std::get_if<MeshHandle>(&*node);
#if BBLITE_SCENE_NODE_TRANSFORMS
    // The traversal the node helpers generate (`scene:node-hierarchy`).
    if (key == "children")
        return scene_node_children_value(*engine, *node);
    if (auto lane = scene_node_lane(*engine, *node, key))
        return lane;
#endif
    if (key == "_gpu")
        return mesh ? box_engine(MeshGpu{*mesh}) : Value();
    if (key == "material")
        return mesh ? box_engine(handle_at(engine->meshes, *mesh).material) : Value();
    // The pin's loader sets it on a skinned node's mesh; attachVat drops it.
    if (key == "skeleton")
        return mesh && handle_at(engine->meshes, *mesh).skeleton_attached
                   ? box_engine(MeshSkeleton{*mesh})
                   : Value();
    if (key == "name")
        return scene_node_name(*engine, *node);
    // A mesh's thin-instance pool, undefined until `setThinInstances` sets one.
    if (key == "thinInstances") {
        if (!mesh || !handle_at(engine->meshes, *mesh).thin_instances)
            return Value();
        return box_engine(handle_at(engine->meshes, *mesh).thin_instances);
    }
    return std::nullopt;
}

/**
 * A scene node's `in` test, `mesh` whether it is a mesh: every scene node
 * (the pin's `SceneNode`) has its `children`, `name` and
 * `rotationQuaternion`; only a mesh carries geometry and a material slot
 * (load-gltf.ts's `buildTightGltfMesh`), a transform node, the imported
 * root and a loaded light (`createLightBase`) neither; only a light has
 * its `lightType`.
 */
[[nodiscard]] inline std::optional<bool> scene_node_has_key(bool mesh, std::string_view key) {
    if (key == "children" || key == "name" || key == "rotationQuaternion")
        return true;
    if (key == "_gpu" || key == "material")
        return mesh;
    if (key == "lightType")
        return false;
    return std::nullopt;
}

[[nodiscard]] inline std::optional<bool> scene_node_has(const EngineObject& object,
                                                        std::string_view key) {
    Engine* engine = reads_engine().try_get();
    if (engine && object.get_if<LightHandle>())
        return key == "lightType" ? std::optional<bool>(true) : scene_node_has_key(false, key);
    const auto node = scene_node_of(object);
    if (!engine || !node)
        return std::nullopt;
    return scene_node_has_key(std::holds_alternative<MeshHandle>(*node), key);
}

} // namespace detail

/** The engine that dynamic reads answer through, until its scope ends (`install_engine_object_reads`). */
class EngineObjectReadsScope {
public:
    explicit EngineObjectReadsScope(Engine& engine) noexcept
        : previous_(std::exchange(detail::reads_engine(), WeakEngine{engine})) {}
    EngineObjectReadsScope(const EngineObjectReadsScope&) = delete;
    EngineObjectReadsScope& operator=(const EngineObjectReadsScope&) = delete;
    ~EngineObjectReadsScope() { detail::reads_engine() = previous_; }

private:
    WeakEngine previous_;
};

/**
 * Installs the engine's answers to the dynamic reads of the engine objects
 * the program holds as values (scene nodes, loaded lights, thin-instance
 * pools), where the program creates its engine; a node's children and lanes
 * are answered where the program generates the node helpers
 * (`BBLITE_SCENE_NODE_TRANSFORMS`). The returned scope ends them with the engine's own.
 */
[[nodiscard]] inline EngineObjectReadsScope install_engine_object_reads(Engine& engine) {
    engine_object_reads() = {&detail::scene_node_get, &detail::scene_node_has};
    return EngineObjectReadsScope(engine);
}

/**
 * A glTF container's `entities`, as the program's array: its synthetic root,
 * then each punctual light the loader appended, in node order
 * (load-gltf.ts, gltf-feature-lights-punctual.ts).
 */
[[nodiscard]] inline Value asset_entities(Engine& engine, AssetHandle asset) {
    const AssetRecord& record = engine.assets.at(asset.value);
    Array<Value> entities{};
    if (record.has_synthetic_root) {
        entities.push_back(box_engine(asset));
    } else {
        for (const TransformNodeHandle& tn : record.nodes) {
            if (tn.value != invalid_handle && tn.value < engine.transform_nodes.size() &&
                engine.transform_nodes[tn.value].parent.value == invalid_handle) {
                entities.push_back(box_engine(SceneNodeHandle{tn}));
            }
        }
        for (const MeshHandle& mesh : record.meshes) {
            if (mesh.value != invalid_handle && mesh.value < engine.meshes.size()) {
                const MeshRecord& mr = engine.meshes[mesh.value];
                if (mr.parent.value == invalid_handle &&
                    mr.transform_parent.value == invalid_handle) {
                    entities.push_back(box_engine(SceneNodeHandle{mesh}));
                }
            }
        }
    }
    for (const LightHandle light : record.lights)
        entities.push_back(box_engine(light));
    return Value(std::move(entities));
}

/**
 * A bake's `clips`: the pin's plain object of its clips by name, each
 * `{ fromRow, frameCount, fps }`, in bake order (a later clip of a name takes
 * its place). Made at the first read, it is the same object at every read
 * after, as the pin's result holds one.
 */
[[nodiscard]] inline Value vat_clips(Engine& engine, VatBake baked) {
    auto& made = engine_ir_table<std::unordered_map<std::uint32_t, Value>>(engine);
    Value& clips = made[baked.value];
    if (clips.is<Undefined>()) {
        static const Shape& row = Shape::literal({"fromRow", "frameCount", "fps"});
        clips = make_literal();
        for (const VatClipRow& clip : handle_at(engine.vat_bakes, baked).clips) {
            PropertyCache cache;
            set(clips, clip.name,
                make_object(row, {Value(clip.from_row), Value(clip.frame_count), Value(clip.fps)}),
                cache);
        }
    }
    return clips;
}

/**
 * What a `Texture2D`'s UV transform properties write
 * (`TEXTURE_UV_PROPERTIES`): a pixels texture's own fields, a loaded
 * texture's data's.
 */
struct TextureUvRecord {
    TextureUvTransform& uv_transform;
    bool& uv_invert_y;
};

[[nodiscard]] inline TextureUvRecord texture_uv_record(PixelsTexture& texture) {
    return {texture.uv_transform, texture.uv_invert_y};
}

[[nodiscard]] inline TextureUvRecord texture_uv_record(FileTexture& texture) {
    return {texture.data.uv_transform, texture.data.uv_invert_y};
}

[[nodiscard]] inline TextureUvRecord texture_uv_record(SolidTexture& texture) {
    return {texture.uv_transform, texture.uv_invert_y};
}

[[nodiscard]] inline TextureUvRecord texture_uv_record(RenderTexture& texture) {
    return {texture.uv_transform, texture.uv_invert_y};
}

[[nodiscard]] inline TextureUvRecord texture_uv_record(SpriteRenderTexture& texture) {
    return {texture.uv_transform, texture.uv_invert_y};
}

[[nodiscard]] inline TextureUvRecord texture_uv_record(StoredTexture& texture) {
    return std::visit([](auto& each) { return texture_uv_record(each); }, texture);
}

/**
 * `key in node` on a scene node's handle (`scene_node_has_key`); the IR
 * spells it only for a key the engine answers.
 */
[[nodiscard]] inline bool scene_node_in(const SceneNodeHandle& node, std::string_view key) {
    if (std::holds_alternative<LightHandle>(node) && key == "lightType")
        return true;
    if (const auto has = detail::scene_node_has_key(std::holds_alternative<MeshHandle>(node), key))
        return *has;
    throw Unsupported("An `in` test of a scene node's key the engine does not answer.");
}

/**
 * The mesh a scene node is, where a recursive walk the IR proved stores a
 * mesh's material (`walked-mesh-material`): it reaches no other node.
 */
[[nodiscard]] inline MeshHandle scene_node_mesh(const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node))
        return *mesh;
    throw Unsupported("A walked mesh material store on a scene node that is no mesh.");
}

/** A scene node's name read off its handle (`scene_node_name`). */
[[nodiscard]] inline Value scene_node_name_value(Engine& engine, const SceneNodeHandle& node) {
    if (auto name = detail::scene_node_name(engine, node))
        return *std::move(name);
    throw Unsupported("An imported root without a node of its own has no name the engine answers.");
}

/** Unbox an IR Array<Value> of MeshHandle into std::vector<MeshHandle>. */
[[nodiscard]] inline std::vector<MeshHandle> unbox_mesh_array(const Value& value) {
    const auto* arr = value.get_if<Array<Value>>();
    if (!arr)
        throw js::NamedError("TypeError", "geometry meshes must be an array");
    std::vector<MeshHandle> out;
    out.reserve(arr->size());
    for (const Value& elem : *arr) {
        out.push_back(unbox_engine<MeshHandle>(elem, "a mesh"));
    }
    return out;
}

/** Standard material specular or opacity texture, boxed as FileTexture when present, else undefined. */
[[nodiscard]] inline Value standard_material_texture_value(const Engine& engine,
                                                           MaterialHandle material, bool specular) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    if (!record.standard_material)
        return Value();
    const TextureData& tex = specular ? record.specular_texture : record.opacity_texture;
    if (!tex.has_image())
        return Value();
    return box_engine(FileTexture{tex, tex.rgba_width, tex.rgba_height, 0});
}

/** A scene node's material read off its handle (boxed MaterialHandle if mesh, else undefined). */
[[nodiscard]] inline Value scene_node_material_value(Engine& engine, const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node)) {
        const MaterialHandle mat = handle_at(engine.meshes, *mesh).material;
        return mat.value == invalid_handle ? Value() : box_engine(mat);
    }
    return Value();
}

/** Wrap a lowered IR `writeUniforms(data)` callback for `createCustomPostProcessTask`. */
[[nodiscard]] inline std::function<void(std::span<float>)>
make_custom_post_process_uniform_writer(Value callback) {
    if (callback.is<Undefined>() || callback.is<Null>())
        return {};
    return [fn = std::move(callback)](std::span<float> out) {
        Value arr = make_typed<float>(Value(static_cast<double>(out.size())));
        static_cast<void>(call(fn, Value(), {arr}));
        const js::F32Array& values = typed_array<float>(arr, "writeUniforms");
        const std::size_t n = std::min(out.size(), values.size());
        for (std::size_t i = 0; i < n; ++i)
            out[i] = values[i];
    };
}

/**
 * `getMeshGeometry(mesh)`: the pin's fresh record of a mesh's CPU streams,
 * each the program's typed array over its own copy, an absent one
 * undefined; null where the mesh retained none.
 */
[[nodiscard]] inline Value mesh_geometry_value(const std::optional<MeshCpuGeometry>& geometry) {
    if (!geometry)
        return Value(Null{});
    static const Shape& shape =
        Shape::literal({"positions", "normals", "indices", "uvs", "uvs2", "tangents", "colors"});
    const auto optional = [](const js::Nullable<js::F32Array>& stream) {
        return stream ? typed_value(*stream) : Value();
    };
    return make_object(shape, {typed_value(geometry->positions), typed_value(geometry->normals),
                               typed_value(geometry->indices), optional(geometry->uvs),
                               optional(geometry->uvs2), optional(geometry->tangents),
                               optional(geometry->colors)});
}

/** `getMeshTriangles(mesh)`: its positions and indices, as `mesh_geometry_value`'s. */
[[nodiscard]] inline Value mesh_triangles_value(const std::optional<MeshCpuGeometry>& geometry) {
    if (!geometry)
        return Value(Null{});
    static const Shape& shape = Shape::literal({"positions", "indices"});
    return make_object(shape, {typed_value(geometry->positions), typed_value(geometry->indices)});
}

/** A sampler pair a material plugin declares: its texture's and its sampler's names. */
struct PluginSamplerNames {
    const char* texture;
    const char* sampler;
};

/**
 * The textures a material plugin binds, added to `material` after its list's
 * attach (`set_material_plugins`): the plugin's `bindTextures(out)` called
 * once, as the pin calls it to build the bind group, each binding's texture
 * filling the sampler pair declared at its position.
 */
inline void add_material_plugin_bound_textures(Engine& engine, MaterialHandle material,
                                               const Value& plugin,
                                               std::initializer_list<PluginSamplerNames> samplers) {
    const Value out = make_array({});
    MethodCache method;
    static_cast<void>(call_method(plugin, "bindTextures", method, Array<Value>{out}));
    PropertyCache length;
    if (to_number(get(out, "length", length)) != static_cast<double>(samplers.size()))
        throw js::NamedError("TypeError", "A material plugin binds another count of textures than "
                                          "it declares samplers.");
    double index = 0;
    for (const auto& names : samplers) {
        PropertyCache cache;
        add_material_plugin_texture(
            engine, material,
            unbox_engine<StoredTexture>(get(element(out, index++), "texture", cache), "a texture"),
            names.texture, names.sampler);
    }
}

/**
 * A material plugin's `writeUbo`, called at each upload of its material's
 * block with the map of its layout's offsets: one map while the layout keeps
 * its native offsets.
 */
struct PluginUniformWriter {
    explicit PluginUniformWriter(Value writer) : plugin(std::move(writer)) {}
    Value plugin;
    mutable Value offsets_map;
    /** The native offsets `offsets_map` was made from, held so its identity stays its own. */
    mutable std::optional<js::Map<std::string, double>> offsets_made_from;
    mutable MethodCache method;
    void operator()(js::F32Array data, js::Map<std::string, double> offsets) const {
        if (!offsets_made_from || offsets_made_from->identity() != offsets.identity()) {
            offsets_made_from = offsets;
            offsets_map = make_map();
            for (const auto& [name, offset] : offsets)
                static_cast<void>(map_set(offsets_map, Value(name), Value(offset)));
        }
        static_cast<void>(call_method(plugin, "writeUbo", method,
                                      Array<Value>{typed_value(std::move(data)), offsets_map}));
    }
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(plugin);
        visitor(offsets_map);
    }
};

/** A material plugin's uniform writer added to `material` (`add_material_plugin_uniform_writer`). */
inline void add_material_plugin_writer(Engine& engine, MaterialHandle material, Value plugin) {
    add_material_plugin_uniform_writer(
        engine, material,
        MaterialRecord::PluginUniformWriter(PluginUniformWriter{std::move(plugin)}));
}

/** The canvas proxy objects' pointer drag dispatchers, owned per engine and keyed weakly by proxy. */
[[nodiscard]] inline js::WeakMap<std::shared_ptr<PointerDragDispatcher>>&
proxy_pointer_dispatchers(Engine& engine) {
    return engine_ir_table<js::WeakMap<std::shared_ptr<PointerDragDispatcher>>>(engine);
}

/**
 * The pointer drag dispatcher of `canvas`: the page canvas's
 * (`canvas_pointer_dispatcher`), or the one a registration made for a
 * canvas proxy object (`registered_pointer_dispatcher`), none before.
 */
[[nodiscard]] inline std::shared_ptr<PointerDragDispatcher>
pointer_dispatcher(Engine& engine, const Value& canvas) {
    const auto* object = canvas.get_if<ObjectRef>();
    if (!object)
        return engine.canvas_pointer_dispatcher.lock();
    if (const auto found = proxy_pointer_dispatchers(engine).get(js::WeakIdentity(*object)))
        return *found;
    return nullptr;
}

/**
 * The dispatcher `registerPointerDrag` registers with on `canvas`, for
 * its `layer`: the page canvas's own, or a canvas proxy object's, made
 * on first use, which listens through the proxy's `addEventListener` and
 * stops through its `removeEventListener` at cleanup.
 */
[[nodiscard]] inline std::shared_ptr<PointerDragDispatcher>
registered_pointer_dispatcher(Engine& engine, const Value& canvas, UtilityLayerHandle layer) {
    const auto* object = canvas.get_if<ObjectRef>();
    if (!object)
        return create_pointer_drag_dispatcher(engine, layer, true);
    if (auto known = pointer_dispatcher(engine, canvas))
        return known;
    auto dispatcher = create_pointer_drag_dispatcher(engine, layer, false);
    static constexpr std::array<std::string_view, 5> events{
        "pointerdown", "pointermove", "pointerup", "pointercancel", "pointerleave"};
    Array<Value> listeners;
    for (unsigned int index = 0; index < events.size(); ++index) {
        listeners.push_back(event_listener_value(pointer_drag_listener(dispatcher, index)));
        MethodCache cache;
        static_cast<void>(
            call_method(canvas, "addEventListener", cache,
                        Array<Value>{Value(std::string(events[index])), listeners.back()}));
    }
    set_pointer_drag_cleanup(
        dispatcher, js::make_closure(std::tuple{canvas, listeners}, [](auto& environment) {
            const auto& [proxy, registered] = environment;
            for (std::size_t index = 0; index < events.size(); ++index) {
                MethodCache cache;
                static_cast<void>(call_method(
                    proxy, "removeEventListener", cache,
                    Array<Value>{Value(std::string(events[index])), registered[index]}));
            }
        }));
    proxy_pointer_dispatchers(engine).set(js::WeakIdentity(*object), dispatcher);
    return dispatcher;
}

/** A pointer drag's `_colliders`, as the program reads it: its `includes(mesh)`. */
[[nodiscard]] inline Value pointer_drag_colliders(Engine& engine, PointerDragHandle drag) {
    static const Shape& shape = Shape::literal({"includes"});
    const WeakEngine owner{engine};
    return make_object(
        shape, {native_function([owner, drag](Array<Value> arguments) {
            const auto* object = arguments.empty() ? nullptr : arguments[0].get_if<EngineObject>();
            const auto* mesh = object ? object->get_if<MeshHandle>() : nullptr;
            return Value(mesh != nullptr && pointer_drag_has_collider(*owner, drag, *mesh));
        })});
}

/** A pointer drag's `onHoverStart` (`start`) or `onHoverEnd`, as the program reads it: its `notify()`. */
[[nodiscard]] inline Value pointer_drag_hover_observable(Engine& engine, PointerDragHandle drag,
                                                         bool start) {
    static const Shape& shape = Shape::literal({"notify"});
    const WeakEngine owner{engine};
    return make_object(shape, {callback_value(js::Callback<void()>([owner, drag, start]() {
                           pointer_drag_hover(*owner, drag, start);
                       }))});
}

#if BBLITE_HAS_GAMEPAD
/**
 * A gamepad as the program reads it (`navigator.getGamepads()`'s, a
 * GamepadEvent's `gamepad`): a snapshot of its index, connection, mapping,
 * axes, and buttons, each its `pressed` and `value`, as the platform
 * answers them now. The engine reach refuses a read of another member.
 */
[[nodiscard]] inline Value gamepad_value(Engine& engine, GamepadHandle gamepad) {
    static const Shape& pad = Shape::literal({"index", "connected", "mapping", "axes", "buttons"});
    static const Shape& button = Shape::literal({"pressed", "value"});
    Array<Value> axes;
    for (const double axis : gamepad_axes(engine, gamepad))
        axes.push_back(Value(axis));
    Array<Value> buttons;
    for (const GamepadButtonHandle each : gamepad_buttons(engine, gamepad))
        buttons.push_back(make_object(button, {Value(gamepad_button_pressed(engine, each)),
                                               Value(gamepad_button_value(engine, each))}));
    return make_object(pad, {Value(gamepad_index(engine, gamepad)),
                             Value(gamepad_connected(engine, gamepad)),
                             Value(gamepad_mapping(engine, gamepad)), Value(std::move(axes)),
                             Value(std::move(buttons))});
}

/** `navigator.getGamepads()`: each slot's gamepad (`gamepad_value`), or null. */
[[nodiscard]] inline Value gamepads_value(Engine& engine) {
    Array<Value> pads;
    for (const auto& slot : platform_gamepads(engine))
        pads.push_back(slot.has_value() ? gamepad_value(engine, *slot) : Value(Null{}));
    return Value(std::move(pads));
}
#endif

} // namespace bbl::ir

namespace bbl {

inline void set_fog_volume_options_distance_fade(FogVolumeOptions& o, const ir::Value& v) {
    if (ir::is_nullish(v)) {
        o.has_distance_fade = false;
        o.distance_fade = {0.0, 0.0};
        return;
    }
    o.has_distance_fade = true;
    o.distance_fade[0] = ir::unbox<double>(ir::get(v, "0"));
    o.distance_fade[1] = ir::unbox<double>(ir::get(v, "1"));
}

inline void set_fog_volume_options_distance_fade(FogVolumeOptions& o, const js::Array<double>& v) {
    o.has_distance_fade = v.size() >= 2;
    if (o.has_distance_fade) {
        o.distance_fade[0] = v[0];
        o.distance_fade[1] = v[1];
    }
}

inline void set_fog_volume_distance_fade(Engine& engine, FogVolumeHandle volume,
                                         const ir::Value& v) {
    FogVolumeRecord& rec = handle_at(engine.fog_volumes, volume);
    if (ir::is_nullish(v)) {
        rec.has_distance_fade = false;
        rec.distance_fade = {0.0, 0.0};
        return;
    }
    rec.has_distance_fade = true;
    rec.distance_fade[0] = ir::unbox<double>(ir::get(v, "0"));
    rec.distance_fade[1] = ir::unbox<double>(ir::get(v, "1"));
}

inline void set_fog_volume_distance_fade(Engine& engine, FogVolumeHandle volume,
                                         const js::Array<double>& v) {
    FogVolumeRecord& rec = handle_at(engine.fog_volumes, volume);
    rec.has_distance_fade = v.size() >= 2;
    if (rec.has_distance_fade) {
        rec.distance_fade[0] = v[0];
        rec.distance_fade[1] = v[1];
    }
}

} // namespace bbl
