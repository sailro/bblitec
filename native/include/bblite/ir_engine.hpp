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

#include <bblite/features/has_frame_graph_renderer.hpp>
#include <bblite/features/has_gamepad.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/has_ui.hpp>
#include <bblite/features/scene_node_transforms.hpp>
#include <bblite/features/workers.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/pal.hpp>
#include <bblite/pal_texture_texels.hpp>
#if BBLITE_HAS_UI && BBLITE_WORKERS
#include <bblite/pal_window_realm.hpp>
#endif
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

/** `ExtrasAsMetadata` (`{ gltf: { extras } }`) when a glTF node/mesh carries extras, else undefined. */
[[nodiscard]] inline Value gltf_metadata_value(const std::optional<std::string>& extras_json) {
    if (!extras_json)
        return Value();
    static const Shape& gltf_shape = Shape::literal({"extras"});
    static const Shape& metadata_shape = Shape::literal({"gltf"});
    return make_object(metadata_shape, {make_object(gltf_shape, {json_parse(*extras_json)})});
}

[[nodiscard]] inline Value mesh_metadata_value(const Engine& engine, MeshHandle mesh) {
    return gltf_metadata_value(handle_at(engine.meshes, mesh).gltf_extras_json);
}

[[nodiscard]] inline Value scene_node_metadata_value(const Engine& engine,
                                                     const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node))
        return mesh_metadata_value(engine, *mesh);
    if (const auto* transform = std::get_if<TransformNodeHandle>(&node))
        return gltf_metadata_value(handle_at(engine.transform_nodes, *transform).gltf_extras_json);
    return Value();
}

[[nodiscard]] inline bool scene_node_has_metadata(const Engine& engine,
                                                  const SceneNodeHandle& node) {
    if (const auto* mesh = std::get_if<MeshHandle>(&node))
        return handle_at(engine.meshes, *mesh).gltf_extras_json.has_value();
    if (const auto* transform = std::get_if<TransformNodeHandle>(&node))
        return handle_at(engine.transform_nodes, *transform).gltf_extras_json.has_value();
    return false;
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
        lanes.reserve(values->size());
        for (const Value& lane : *values)
            lanes.push_back(to_number(lane));
        return lanes;
    }
    if (const auto* ref = value.get_if<ObjectRef>()) {
        if (const auto* typed = detail::typed_numbers_of((*ref)->internal)) {
            const std::size_t len = detail::typed_length(*typed);
            std::vector<double> lanes;
            lanes.reserve(len);
            for (std::size_t i = 0; i < len; ++i)
                lanes.push_back(to_number(detail::typed_element(*typed, static_cast<double>(i))));
            return lanes;
        }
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
 * A glTF punctual light or scene light handle's dynamic reads: scene-node keys
 * plus live light parameters (`range`, `intensity`, `position`, `diffuse`).
 */
[[nodiscard]] inline std::optional<Value> loaded_light_get(Engine& engine, LightHandle handle,
                                                           std::string_view key) {
    const auto& rec = handle_at(engine.lights, handle);
    if (key == "range")
        return Value(static_cast<double>(rec.range));
    if (key == "intensity")
        return Value(rec.intensity);
    if (key == "position") {
        Value out = make_literal();
        const WeakEngine owner{engine};
        constexpr std::array<const char*, 3> idx_keys{"0", "1", "2"};
        constexpr std::array<const char*, 3> xyz_keys{"x", "y", "z"};
        for (std::size_t axis = 0; axis < 3; ++axis) {
            auto getter = Value(Function(js::make_closure(
                std::tuple<WeakEngine, LightHandle, std::size_t>{owner, handle, axis},
                [](auto& env, Value, js::Array<Value>) -> Value {
                    const auto& [w, h, ax] = env;
                    const auto& p = handle_at(w->lights, h).position;
                    return Value(static_cast<double>(ax == 0 ? p.x : ax == 1 ? p.y : p.z));
                })));
            auto setter = Value(Function(js::make_closure(
                std::tuple<WeakEngine, LightHandle, std::size_t>{owner, handle, axis},
                [](auto& env, Value, js::Array<Value> args) -> Value {
                    const auto& [w, h, ax] = env;
                    auto& lr = handle_at(w->lights, h);
                    const float v = static_cast<float>(to_number(argument(args, 0)));
                    if (ax == 0)
                        lr.position.x = v;
                    else if (ax == 1)
                        lr.position.y = v;
                    else
                        lr.position.z = v;
                    lr.parameter_version += 1.0;
                    return Value();
                })));
            define_accessor(out, idx_keys[axis], getter, setter);
            define_accessor(out, xyz_keys[axis], getter, setter);
        }
        return out;
    }
    if (key == "diffuse")
        return make_array(
            {Value(rec.diffuse_color.r), Value(rec.diffuse_color.g), Value(rec.diffuse_color.b)});
    if (key == "children")
        return Value(Array<Value>{});
    if (key == "_gpu" || key == "material" || key == "skeleton" || key == "thinInstances" ||
        key == "metadata")
        return Value();
    if (key == "name")
        return Value(std::string());
    return std::nullopt;
}

/**
 * A thin-instance pool's members (thin-instance.ts): its `matrices`, `colors`,
 * `_capacity`, `_gpuBuffer`, `_colorGpuBuffer`, and active `count`.
 */
[[nodiscard]] inline std::optional<Value> thin_instance_pool_get(const ThinInstancePoolData& pool,
                                                                 std::string_view key) {
    if (key == "matrices") {
        if (const auto* matrices = std::get_if<js::F32Array>(&pool.matrices))
            return typed_value(*matrices);
        return typed_value(std::get<js::F64Array>(pool.matrices));
    }
    if (key == "colors")
        return pool.colors ? typed_value(*pool.colors) : Value(Null{});
    if (key == "count")
        return Value(pool.count);
    if (key == "_capacity")
        return Value(pool.capacity);
    if (key == "_gpuBuffer" || key == "_colorGpuBuffer")
        return Value();
    return std::nullopt;
}

[[nodiscard]] inline std::vector<std::string> material_keys(const Engine& engine,
                                                            MaterialHandle handle) {
    const MaterialRecord& rec = handle_at(engine.materials, handle);
    std::vector<std::string> out{"name", "baseColorFactor", "alphaBlend", "alpha", "doubleSided"};
    if (rec.source_albedo_texture.has_value())
        out.emplace_back("baseColorTexture");
    if (rec.source_emissive_texture.has_value())
        out.emplace_back("emissiveTexture");
    if (rec.has_alpha_cutoff)
        out.emplace_back("alphaCutOff");
    return out;
}

[[nodiscard]] inline std::optional<Value> material_get(const Engine& engine, MaterialHandle handle,
                                                       std::string_view key) {
    const MaterialRecord& rec = handle_at(engine.materials, handle);
    if (key == "name")
        return Value(rec.name);
    if (key == "baseColorTexture")
        return rec.source_albedo_texture ? box_engine(*rec.source_albedo_texture) : Value();
    if (key == "emissiveTexture")
        return rec.source_emissive_texture ? box_engine(*rec.source_emissive_texture) : Value();
    if (key == "baseColorFactor") {
        if (rec.source_base_color_factor && rec.source_base_color_factor->size() >= 4) {
            const auto& f = *rec.source_base_color_factor;
            return make_array({Value(f[0]), Value(f[1]), Value(f[2]), Value(f[3])});
        }
        return make_array({Value(static_cast<double>(rec.base_color_factor.r)),
                           Value(static_cast<double>(rec.base_color_factor.g)),
                           Value(static_cast<double>(rec.base_color_factor.b)),
                           Value(static_cast<double>(rec.base_color_factor.a))});
    }
    if (key == "alphaBlend")
        return Value(rec.alpha_mode == MaterialAlphaMode::blend);
    if (key == "alphaCutOff")
        return rec.has_alpha_cutoff ? Value(static_cast<double>(rec.alpha_cutoff)) : Value();
    if (key == "alpha")
        return Value(static_cast<double>(rec.alpha));
    if (key == "doubleSided")
        return Value(rec.double_sided);
    if (key == "type")
        return Value(std::string(rec.shader_material     ? "shader"
                                 : rec.standard_material ? "standard"
                                                         : "pbr"));
    if (key == "plugins")
        return Value();
    return std::nullopt;
}

[[nodiscard]] inline bool material_has(const Engine& engine, MaterialHandle handle,
                                       std::string_view key) {
    const MaterialRecord& rec = handle_at(engine.materials, handle);
    if (key == "name" || key == "baseColorFactor" || key == "alphaBlend" || key == "alpha" ||
        key == "doubleSided" || key == "type")
        return true;
    if (key == "baseColorTexture")
        return rec.source_albedo_texture.has_value();
    if (key == "emissiveTexture")
        return rec.source_emissive_texture.has_value();
    if (key == "alphaCutOff")
        return rec.has_alpha_cutoff;
    return false;
}

inline bool material_set(Engine& engine, MaterialHandle handle, std::string_view key,
                         const Value& value) {
    MaterialRecord& rec = handle_at(engine.materials, handle);
    if (key == "name") {
        rec.name = to_string(value);
        return true;
    }
    if (key == "alpha") {
        rec.alpha = static_cast<float>(to_number(value));
        ++rec.ubo_version;
        return true;
    }
    if (key == "doubleSided") {
        rec.double_sided = truthy(value);
        rec.source_double_sided = rec.double_sided;
        return true;
    }
    if (key == "alphaBlend") {
        rec.alpha_mode = truthy(value)          ? MaterialAlphaMode::blend
                         : rec.has_alpha_cutoff ? MaterialAlphaMode::mask
                                                : MaterialAlphaMode::opaque;
        return true;
    }
    if (key == "alphaCutOff") {
        if (is_nullish(value)) {
            rec.has_alpha_cutoff = false;
            if (rec.alpha_mode == MaterialAlphaMode::mask)
                rec.alpha_mode = MaterialAlphaMode::opaque;
        } else {
            rec.has_alpha_cutoff = true;
            rec.alpha_cutoff = static_cast<float>(to_number(value));
            if (rec.alpha_mode == MaterialAlphaMode::opaque)
                rec.alpha_mode = MaterialAlphaMode::mask;
        }
        ++rec.ubo_version;
        return true;
    }
    if (key == "baseColorFactor") {
        if (!is_nullish(value)) {
            const auto lanes = tuple_numbers(value, 4);
            rec.base_color_factor =
                Color4{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                       static_cast<float>(lanes[2]), static_cast<float>(lanes[3])};
            rec.source_base_color_factor = std::make_shared<std::vector<double>>(
                std::initializer_list<double>{lanes[0], lanes[1], lanes[2], lanes[3]});
            rec.base_color_factor_written = true;
            ++rec.ubo_version;
        }
        return true;
    }
    if (key == "baseColorTexture") {
        if (is_nullish(value)) {
            rec.source_albedo_texture.reset();
            rec.has_public_base_color_texture = false;
        } else if (const auto tex = engine_handle_if<StoredTexture>(value)) {
            rec.source_albedo_texture = *tex;
            rec.has_public_base_color_texture = true;
        }
        return true;
    }
    if (key == "emissiveTexture") {
        if (is_nullish(value)) {
            rec.source_emissive_texture.reset();
        } else if (const auto tex = engine_handle_if<StoredTexture>(value)) {
            rec.source_emissive_texture = *tex;
        }
        return true;
    }
    if (key == "plugins")
        return true;
    return false;
}

[[nodiscard]] inline std::optional<Value> scene_node_get(const EngineObject& object,
                                                         std::string_view key) {
    if (const auto* pool = object.get_if<std::shared_ptr<ThinInstancePoolData>>())
        return thin_instance_pool_get(**pool, key);
    if (const auto* tex = object.get_if<StoredTexture>()) {
        if (key == "width")
            return std::visit([](const auto& t) { return Value(static_cast<double>(t.width)); },
                              *tex);
        if (key == "height")
            return std::visit([](const auto& t) { return Value(static_cast<double>(t.height)); },
                              *tex);
        return std::nullopt;
    }
    if (const auto* pi = object.get_if<PickingInfo>()) {
        const auto vec3_opt = [](const std::optional<std::array<double, 3>>& v) -> Value {
            if (!v)
                return Value(Null{});
            return make_array({Value((*v)[0]), Value((*v)[1]), Value((*v)[2])});
        };
        if (key == "hit")
            return Value(pi->hit);
        if (key == "pickedMesh")
            return picked_node(*pi);
        if (key == "pickedPoint")
            return vec3_opt(pi->picked_point);
        if (key == "thinInstanceIndex")
            return Value(pi->thin_instance_index);
        if (key == "distance")
            return Value(pi->distance);
        if (key == "faceId")
            return Value(pi->face_id);
        if (key == "bu")
            return Value(pi->bu);
        if (key == "bv")
            return Value(pi->bv);
        if (key == "pickedNormal")
            return vec3_opt(pi->picked_normal);
        if (key == "pickedNormalWorld")
            return vec3_opt(pi->picked_normal_world);
        if (key == "pickedFaceNormal")
            return vec3_opt(pi->picked_face_normal);
        if (key == "pickedFaceNormalWorld")
            return vec3_opt(pi->picked_face_normal_world);
        if (key == "_normalsInvalid")
            return Value(pi->normals_invalid);
        if (key == "ray") {
            if (!pi->ray)
                return Value(Null{});
            static const Shape& ray_shape = Shape::literal({"origin", "direction", "length"});
            return make_object(
                ray_shape, {make_array({Value(pi->ray->origin[0]), Value(pi->ray->origin[1]),
                                        Value(pi->ray->origin[2])}),
                            make_array({Value(pi->ray->direction[0]), Value(pi->ray->direction[1]),
                                        Value(pi->ray->direction[2])}),
                            Value(pi->ray->length)});
        }
        return std::nullopt;
    }
    if (object.get_if<MeshGpu>()) {
        if (key == "positionBuffer" || key == "normalBuffer" || key == "uvBuffer" ||
            key == "uv2Buffer" || key == "tangentBuffer" || key == "colorBuffer" ||
            key == "indexBuffer") {
            return Value();
        }
        return std::nullopt;
    }
    if (const auto* gti = object.get_if<GpuTextureIdentity>()) {
        if (key == "format")
            return Value(std::string(gti->texels ? "rgba32float" : "rgba8unorm"));
        if (key == "width")
            return Value(gti->texels ? static_cast<double>(gti->texels->width) : 0.0);
        if (key == "height")
            return Value(gti->texels ? static_cast<double>(gti->texels->height) : 0.0);
        if (key == "mipLevelCount" || key == "depthOrArrayLayers" || key == "sampleCount")
            return Value(1.0);
        return std::nullopt;
    }
    if (const auto* sc = object.get_if<Scene>()) {
        if (key == "surface" && sc->engine)
            return box_engine(StoredEngine(*sc->engine));
        return std::nullopt;
    }
    if (const auto* se = object.get_if<StoredEngine>()) {
        auto& e = **se;
        if (key == "surface")
            return Value(true);
        if (key == "scRT") {
#if BBLITE_HAS_FRAME_GRAPH_RENDERER
            return box_engine(swapchain_render_target(e));
#else
            return e.swapchain_target.value != invalid_handle ? box_engine(e.swapchain_target)
                                                              : Value();
#endif
        }
        if (key == "canvas")
            return box_engine(engine_canvas(e));
        if (key == "width")
            return Value(static_cast<double>(e.options.width));
        if (key == "height")
            return Value(static_cast<double>(e.options.height));
        if (key == "format")
            return Value(std::string("bgra8unorm"));
        if (key == "_renderFn") {
            auto fn = engine_render_function(e);
            if (!fn)
                return Value(Null{});
            return Value(
                Function(js::make_closure(std::tuple<js::Callback<void(double)>>{std::move(fn)},
                                          [](auto& env, Value, js::Array<Value> args) -> Value {
                                              std::get<0>(env)(to_number(argument(args, 0)));
                                              return Value();
                                          })));
        }
        return std::nullopt;
    }
    Engine* engine = reads_engine().try_get();
    if (engine) {
        if (const auto* mat = object.get_if<MaterialHandle>())
            return material_get(*engine, *mat, key);
        if (const auto* lh = object.get_if<LightHandle>())
            return loaded_light_get(*engine, *lh, key);
        if (const auto* clh = object.get_if<ClusteredLightHandle>()) {
            const auto& rec = clustered_light_at(*engine, *clh);
            if (key == "range")
                return Value(rec.range);
            if (key == "intensity")
                return Value(rec.intensity);
            if (key == "angle")
                return Value(rec.angle);
            if (key == "position" || key == "diffuse" || key == "direction") {
                const int field = key == "position" ? 0 : (key == "diffuse" ? 1 : 2);
                Value out = make_literal();
                const WeakEngine owner{*engine};
                const ClusteredLightHandle light = *clh;
                constexpr std::array<const char*, 3> idx_keys{"0", "1", "2"};
                constexpr std::array<const char*, 3> xyz_keys{"x", "y", "z"};
                for (std::size_t axis = 0; axis < 3; ++axis) {
                    auto getter = Value(Function(js::make_closure(
                        std::tuple<WeakEngine, ClusteredLightHandle, int, std::size_t>{owner, light,
                                                                                       field, axis},
                        [](auto& env, Value, js::Array<Value>) -> Value {
                            const auto& [w, h, fld, ax] = env;
                            const auto& cl = clustered_light_at(*w, h);
                            const auto& v =
                                fld == 0 ? cl.position : (fld == 1 ? cl.diffuse : cl.direction);
                            return Value(v[ax]);
                        })));
                    auto setter = Value(Function(js::make_closure(
                        std::tuple<WeakEngine, ClusteredLightHandle, int, std::size_t>{owner, light,
                                                                                       field, axis},
                        [](auto& env, Value, js::Array<Value> args) -> Value {
                            const auto& [w, h, fld, ax] = env;
                            auto& cl = clustered_light_at(*w, h);
                            auto& v =
                                fld == 0 ? cl.position : (fld == 1 ? cl.diffuse : cl.direction);
                            v[ax] = to_number(argument(args, 0));
                            return Value();
                        })));
                    define_accessor(out, idx_keys[axis], getter, setter);
                    define_accessor(out, xyz_keys[axis], getter, setter);
                }
                return out;
            }
            return std::nullopt;
        }
        if (const auto* ch = object.get_if<CameraHandle>()) {
            const auto& rec = handle_at(engine->cameras, *ch);
            if (key == "target" || key == "position") {
                const auto& v = key == "target" ? rec.target : rec.position;
                static const Shape& v3_shape = Shape::literal({"x", "y", "z", "0", "1", "2"});
                return make_object(v3_shape, {Value(v.x), Value(v.y), Value(v.z), Value(v.x),
                                              Value(v.y), Value(v.z)});
            }
            if (key == "alpha")
                return Value(rec.alpha);
            if (key == "beta")
                return Value(rec.beta);
            if (key == "radius")
                return Value(rec.radius);
            if (key == "fov")
                return Value(rec.fov);
            if (key == "minZ" || key == "near")
                return Value(rec.near_plane);
            if (key == "maxZ" || key == "far")
                return Value(rec.far_plane);
            if (key == "inertia")
                return Value(rec.inertia);
            return std::nullopt;
        }
        if (const auto* rth = object.get_if<RenderTargetHandle>()) {
            auto& rec = handle_at(engine->render_targets, *rth);
            if (key == "_colorTexture") {
                if (!rec.has_color || rec.retired)
                    return Value(Null{});
                if (rec.allocation == TargetAllocation::record)
                    return nullable_engine(render_target_color_texture(*engine, *rth));
                return box_engine(published_attachment(
                    *engine, rec.eager_color,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0));
            }
            if (key == "_depthTexture") {
                if (!rec.has_depth || rec.retired)
                    return Value(Null{});
                return box_engine(published_attachment(
                    *engine, rec.eager_depth,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0));
            }
            if (key == "_colorView") {
                if (!rec.has_color || rec.retired)
                    return Value(Null{});
                if (rec.allocation == TargetAllocation::record)
                    return nullable_engine(render_target_color_view_object(*engine, *rth));
                const auto tex = published_attachment(
                    *engine, rec.eager_color,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0);
                return box_engine(GpuTextureView{tex, tex.object});
            }
            if (key == "_depthView") {
                if (!rec.has_depth || rec.retired)
                    return Value(Null{});
                const auto tex = published_attachment(
                    *engine, rec.eager_depth,
                    rec.allocation == TargetAllocation::surface ? rec.attachment_allocation : 0);
                return box_engine(GpuTextureView{tex, tex.object});
            }
            if (key == "_width")
                return Value(static_cast<double>(rec.swapchain || !rec.width ? engine->options.width
                                                                             : rec.width));
            if (key == "_height")
                return Value(static_cast<double>(
                    rec.swapchain || !rec.height ? engine->options.height : rec.height));
            return std::nullopt;
        }
        if (const auto* th = object.get_if<TaskHandle>()) {
            const auto& rec = handle_at(engine->frame_tasks, *th);
            if (key == "executionEnabled")
                return rec.execution_enabled.has_value() ? Value(*rec.execution_enabled) : Value();
            if (key == "enabled")
                return Value(rec.render_enabled);
            return std::nullopt;
        }
    }
    const auto node = scene_node_of(object);
    if (!engine || !node)
        return std::nullopt;
    if (const auto* lh = std::get_if<LightHandle>(&*node))
        return loaded_light_get(*engine, *lh, key);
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
    if (key == "metadata")
        return scene_node_metadata_value(*engine, *node);
    // A mesh's thin-instance pool, undefined until `setThinInstances` sets one.
    if (key == "thinInstances") {
        if (!mesh || !handle_at(engine->meshes, *mesh).thin_instances)
            return Value();
        return box_engine(handle_at(engine->meshes, *mesh).thin_instances);
    }
    if (mesh) {
        const auto& cs = handle_at(engine->meshes, *mesh).cpu_streams;
        if (key == "_cpuPositions")
            return cs && cs->positions ? typed_value(*cs->positions) : Value();
        if (key == "_cpuNormals")
            return cs && cs->normals ? typed_value(*cs->normals) : Value();
        if (key == "_cpuUvs")
            return cs && cs->uvs ? typed_value(*cs->uvs) : Value();
        if (key == "_cpuIndices")
            return cs && cs->indices ? typed_value(*cs->indices) : Value();
        if (key == "_cpuUv2s" || key == "_cpuTangents" || key == "_cpuColors" ||
            key == "_cpuGpuIndices")
            return Value();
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
    if (object.get_if<StoredTexture>() || object.get_if<FileTexture>() ||
        object.get_if<PixelsTexture>() || object.get_if<SolidTexture>() ||
        object.get_if<RenderTexture>() || object.get_if<SpriteRenderTexture>() ||
        object.get_if<CsmReceiverTexture>())
        return key == "texture" || key == "view" || key == "sampler" || key == "width" ||
               key == "height";
    Engine* engine = reads_engine().try_get();
    if (engine) {
        if (const auto* mat = object.get_if<MaterialHandle>())
            return material_has(*engine, *mat, key);
        if (object.get_if<LightHandle>()) {
            if (key == "lightType")
                return true;
            if (key == "thinInstances" || key == "metadata")
                return false;
            return scene_node_has_key(false, key).value_or(false);
        }
    }
    const auto node = scene_node_of(object);
    if (!engine || !node) {
        if (const auto wh = engine_object_reads().worker_has)
            if (const auto answered = wh(object, key))
                return answered;
        return false;
    }
    if (key == "metadata")
        return scene_node_has_metadata(*engine, *node);
    if (key == "thinInstances") {
        const auto* mesh = std::get_if<MeshHandle>(&*node);
        return mesh && handle_at(engine->meshes, *mesh).thin_instances != nullptr;
    }
    return scene_node_has_key(std::holds_alternative<MeshHandle>(*node), key).value_or(false);
}

[[nodiscard]] inline std::optional<std::vector<std::string>>
scene_node_keys(const EngineObject& object) {
    Engine* engine = reads_engine().try_get();
    if (!engine)
        return std::nullopt;
    if (const auto* mat = object.get_if<MaterialHandle>())
        return material_keys(*engine, *mat);
    return std::nullopt;
}

inline bool scene_node_set(const EngineObject& object, std::string_view key, const Value& value) {
    if (const auto* se = object.get_if<StoredEngine>()) {
        if (key == "_renderFn") {
            auto& e = **se;
            if (is_nullish(value)) {
                set_engine_render_function(e, {});
            } else {
                set_engine_render_function(
                    e, js::Callback<void(double)>(
                           [cb = ProgramCallback<double>{value}](double now) { cb(now); }));
            }
            return true;
        }
        return false;
    }
    Engine* engine = reads_engine().try_get();
    if (!engine)
        return false;
    if (const auto* th = object.get_if<TaskHandle>()) {
        auto& rec = handle_at(engine->frame_tasks, *th);
        if (key == "executionEnabled") {
            rec.execution_enabled =
                is_nullish(value) ? std::nullopt : std::optional<bool>(truthy(value));
            return true;
        }
        if (key == "enabled") {
            rec.render_enabled = truthy(value);
            return true;
        }
        return false;
    }
    if (const auto* clh = object.get_if<ClusteredLightHandle>()) {
        auto& rec = clustered_light_at(*engine, *clh);
        if (key == "position") {
            const auto lanes = tuple_numbers(value, 3);
            rec.position = js::Tuple<3>{lanes[0], lanes[1], lanes[2]};
            return true;
        }
        if (key == "diffuse") {
            const auto lanes = tuple_numbers(value, 3);
            rec.diffuse = js::Tuple<3>{lanes[0], lanes[1], lanes[2]};
            return true;
        }
        if (key == "direction") {
            const auto lanes = tuple_numbers(value, 3);
            rec.direction = js::Tuple<3>{lanes[0], lanes[1], lanes[2]};
            return true;
        }
        if (key == "range") {
            rec.range = to_number(value);
            return true;
        }
        if (key == "intensity") {
            rec.intensity = to_number(value);
            return true;
        }
        if (key == "angle") {
            rec.angle = to_number(value);
            return true;
        }
        return false;
    }
    if (const auto* mat = object.get_if<MaterialHandle>())
        return material_set(*engine, *mat, key, value);
#if BBLITE_HAS_UI
    if (const auto* ui = object.get_if<UiElementHandle>()) {
        std::string css;
        css.reserve(key.size() + 4);
        for (const char ch : key) {
            if (ch >= 'A' && ch <= 'Z') {
                css.push_back('-');
                css.push_back(static_cast<char>(ch - 'A' + 'a'));
            } else {
                css.push_back(ch);
            }
        }
#if BBLITE_WORKERS
        Engine& ui_engine = pal::window_document_engine();
#else
        Engine& ui_engine = *engine;
#endif
        ui_set_style_property(ui_engine, *ui, std::move(css), to_string(value));
        return true;
    }
#endif
    const auto node = scene_node_of(object);
    if (!node)
        return false;
    if (const auto* lh = std::get_if<LightHandle>(&*node)) {
        auto& rec = handle_at(engine->lights, *lh);
        if (key == "position") {
            const auto lanes = tuple_numbers(value, 3);
            rec.position = Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "direction") {
            const auto lanes = tuple_numbers(value, 3);
            rec.direction = Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                 static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "diffuse") {
            const auto lanes = tuple_numbers(value, 3);
            rec.diffuse_color = Color3d{lanes[0], lanes[1], lanes[2]};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "specular") {
            const auto lanes = tuple_numbers(value, 3);
            rec.specular_color = Color3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                        static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "groundColor") {
            const auto lanes = tuple_numbers(value, 3);
            rec.ground_color = Color3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                                      static_cast<float>(lanes[2])};
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "range") {
            rec.range = static_cast<float>(to_number(value));
            rec.parameter_version += 1.0;
            return true;
        }
        if (key == "intensity") {
            rec.intensity = to_number(value);
            rec.parameter_version += 1.0;
            return true;
        }
    }
#if BBLITE_SCENE_NODE_TRANSFORMS
    if (key == "position" || key == "rotation" || key == "scaling") {
        const auto v3 = vec3_point<Vec3d>(value);
        if (key == "position") {
            set_scene_node_position_component(*engine, *node, 0, v3.x);
            set_scene_node_position_component(*engine, *node, 1, v3.y);
            set_scene_node_position_component(*engine, *node, 2, v3.z);
        } else if (key == "rotation") {
            set_scene_node_rotation_component(*engine, *node, 0, static_cast<float>(v3.x));
            set_scene_node_rotation_component(*engine, *node, 1, static_cast<float>(v3.y));
            set_scene_node_rotation_component(*engine, *node, 2, static_cast<float>(v3.z));
        } else {
            set_scene_node_scaling_component(*engine, *node, 0, static_cast<float>(v3.x));
            set_scene_node_scaling_component(*engine, *node, 1, static_cast<float>(v3.y));
            set_scene_node_scaling_component(*engine, *node, 2, static_cast<float>(v3.z));
        }
        return true;
    }
#endif
    if (const auto* mesh = std::get_if<MeshHandle>(&*node)) {
        if (key == "material") {
            if (const auto mat = engine_handle_if<MaterialHandle>(value)) {
                handle_at(engine->meshes, *mesh).material = *mat;
                return true;
            }
            if (value.is<ObjectRef>()) {
                const MaterialHandle existing = handle_at(engine->meshes, *mesh).material;
                MaterialRecord cloned =
                    (existing.value != invalid_handle && existing.value < engine->materials.size())
                        ? engine->materials[existing.value]
                        : MaterialRecord{};
                ++cloned.ubo_version;
                engine->materials.push_back(std::move(cloned));
                const MaterialHandle next{static_cast<std::uint32_t>(engine->materials.size() - 1)};
                each_own_property(value, {}, [&](const std::string& prop, const Value& prop_val) {
                    static_cast<void>(material_set(*engine, next, prop, prop_val));
                });
                handle_at(engine->meshes, *mesh).material = next;
                return true;
            }
        }
        if (key == "name") {
            handle_at(engine->meshes, *mesh).name = to_string(value);
            return true;
        }
    }
    return false;
}

} // namespace detail

/**
 * The engine that dynamic reads answer through (`install_engine_object_reads`).
 * While the installed engine remains alive (e.g. held by `stored_engine` past a
 * `try` block or async startup coroutine in a realm app), dynamic reads continue
 * answering through it; once the engine is destroyed, `WeakEngine` expires
 * automatically and teardown restores any previous live engine.
 */
class EngineObjectReadsScope {
public:
    explicit EngineObjectReadsScope(Engine& engine) noexcept
        : installed_(engine), previous_(std::exchange(detail::reads_engine(), installed_)) {}
    EngineObjectReadsScope(const EngineObjectReadsScope&) = delete;
    EngineObjectReadsScope& operator=(const EngineObjectReadsScope&) = delete;
    ~EngineObjectReadsScope() {
        if (!installed_.live() && detail::reads_engine() == installed_)
            detail::reads_engine() = previous_;
    }

private:
    WeakEngine installed_;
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
    auto& reads = engine_object_reads();
    reads.get = &detail::scene_node_get;
    reads.has = &detail::scene_node_has;
    reads.keys = &detail::scene_node_keys;
    reads.set = &detail::scene_node_set;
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

[[nodiscard]] inline TextureUvRecord texture_uv_record(CsmReceiverTexture& texture) {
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

/** Populate `FogVolumeOptions` from a dynamic/spread JS options object at runtime. */
inline void populate_fog_volume_options_from_value(FogVolumeOptions& o, const ir::Value& b) {
    if (ir::is_nullish(b))
        return;
    auto read_vec3 = [](const ir::Value& v) -> Vec3 {
        const auto lanes = ir::tuple_numbers(v, 3);
        return Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                    static_cast<float>(lanes[2])};
    };
    auto read_color3 = [](const ir::Value& v) -> Color3 {
        const auto lanes = ir::tuple_numbers(v, 3);
        return Color3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                      static_cast<float>(lanes[2])};
    };
    if (const auto v = ir::get(b, "name"); !ir::is_nullish(v))
        o.name = ir::to_string(v);
    if (const auto v = ir::get(b, "shape"); !ir::is_nullish(v))
        o.shape = ir::to_string(v);
    if (const auto v = ir::get(b, "size"); !ir::is_nullish(v))
        o.size = read_vec3(v);
    if (const auto v = ir::get(b, "space"); !ir::is_nullish(v))
        o.space = ir::to_string(v);
    if (const auto v = ir::get(b, "enabled"); !ir::is_nullish(v))
        o.enabled = ir::truthy(v);
    const auto density = ir::get(b, "density");
    if (!ir::is_nullish(density))
        o.density = ir::to_number(density);
    const auto max_density = ir::get(b, "maxDensity");
    o.max_density = !ir::is_nullish(max_density) ? ir::to_number(max_density) : o.density;
    if (const auto v = ir::get(b, "albedo"); !ir::is_nullish(v))
        o.albedo = read_color3(v);
    if (const auto v = ir::get(b, "height"); !ir::is_nullish(v))
        o.height = ir::to_number(v);
    if (const auto v = ir::get(b, "heightFalloff"); !ir::is_nullish(v))
        o.height_falloff = ir::to_number(v);
    if (const auto v = ir::get(b, "edgeFade"); !ir::is_nullish(v))
        o.edge_fade = ir::to_number(v);
    if (const auto v = ir::get(b, "blendMode"); !ir::is_nullish(v))
        o.blend_mode = ir::to_string(v);
    if (const auto v = ir::get(b, "distanceFade"); !ir::is_nullish(v))
        set_fog_volume_options_distance_fade(o, v);
    if (const auto bounds = ir::get(b, "bounds"); !ir::is_nullish(bounds)) {
        const auto mn = ir::get(bounds, "min");
        const auto mx = ir::get(bounds, "max");
        if (!ir::is_nullish(mn) && !ir::is_nullish(mx)) {
            o.has_bounds = true;
            o.bounds_min = read_vec3(mn);
            o.bounds_max = read_vec3(mx);
        }
    }
    if (const auto mask = ir::get(b, "densityMask"); !ir::is_nullish(mask)) {
        const auto tex = ir::get(mask, "texture");
        if (!ir::is_nullish(tex)) {
            o.density_mask_texture = ir::unbox_engine<StoredTexture>(tex, "a Texture3D");
            if (const auto til = ir::get(mask, "tiling"); !ir::is_nullish(til))
                o.density_mask_tiling = read_vec3(til);
            else
                o.density_mask_tiling = Vec3{1.0f, 1.0f, 1.0f};
            if (const auto off = ir::get(mask, "offset"); !ir::is_nullish(off))
                o.density_mask_offset = read_vec3(off);
            else
                o.density_mask_offset = Vec3{0.0f, 0.0f, 0.0f};
        }
    }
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

namespace ir {

[[nodiscard]] inline Color4 color4_of(const Value& value) {
    PropertyCache rc, gc, bc, ac;
    const Value a = get(value, "a", ac);
    return Color4{
        static_cast<float>(to_number(get(value, "r", rc))),
        static_cast<float>(to_number(get(value, "g", gc))),
        static_cast<float>(to_number(get(value, "b", bc))),
        a.is<Undefined>() ? 1.0f : static_cast<float>(to_number(a)),
    };
}

inline void add_render_task_mesh_options(Engine& engine, TaskHandle task, MeshHandle mesh,
                                         const Value& options) {
    if (!is_nullish(options)) {
        PropertyCache mat_cache;
        const Value mat = get(options, "material", mat_cache);
        if (!is_nullish(mat)) {
            add_render_task_mesh(engine, task, mesh,
                                 unbox_engine<MaterialHandle>(mat, "a material"), true);
            return;
        }
    }
    add_render_task_mesh(engine, task, mesh, handle_at(engine.meshes, mesh).material, false);
}

template <typename WriteFn>
inline void write_camera_limits_value(const Value& limits, WriteFn&& write_fn) {
    static constexpr std::array<const char*, 6> names = {
        "lowerAlphaLimit", "upperAlphaLimit",  "lowerBetaLimit",
        "upperBetaLimit",  "lowerRadiusLimit", "upperRadiusLimit",
    };
    unsigned int present = 0;
    std::array<std::optional<double>, 6> values{};
    if (!is_nullish(limits)) {
        for (std::size_t i = 0; i < names.size(); ++i) {
            if (has_property(limits, Value(std::string(names[i])))) {
                present |= (1u << i);
                PropertyCache cache;
                const Value v = get(limits, names[i], cache);
                if (!is_nullish(v))
                    values[i] = to_number(v);
            }
        }
    }
    write_fn(present, values);
}

inline void set_mesh_parent_value(Engine& engine, MeshHandle mesh, const Value& parent) {
    if (is_nullish(parent)) {
        set_mesh_parent(engine, mesh, MeshHandle{});
        return;
    }
    if (const auto m = engine_handle_if<MeshHandle>(parent)) {
        set_mesh_parent(engine, mesh, *m);
        return;
    }
    if (const auto tn = engine_handle_if<TransformNodeHandle>(parent)) {
        set_mesh_parent(engine, mesh, *tn);
        return;
    }
    if (const auto sn = engine_handle_if<SceneNodeHandle>(parent)) {
        if (const auto* m = std::get_if<MeshHandle>(&*sn)) {
            set_mesh_parent(engine, mesh, *m);
            return;
        }
        if (const auto* tn = std::get_if<TransformNodeHandle>(&*sn)) {
            set_mesh_parent(engine, mesh, *tn);
            return;
        }
    }
    const void* identity = nullptr;
    if (const auto* obj = parent.get_if<ObjectRef>())
        identity = obj->get();
    set_mesh_world_matrix_provider(
        engine, mesh, identity,
        [provider = parent]() -> std::array<float, 16> {
            PropertyCache wm_cache;
            const Value wm = get(provider, "worldMatrix", wm_cache);
            if (const auto* wm_obj = wm.get_if<ObjectRef>()) {
                if (const auto* typed = detail::typed_numbers_of((*wm_obj)->internal)) {
                    std::array<float, 16> matrix{};
                    for (std::size_t i = 0; i < 16; ++i)
                        matrix[i] = static_cast<float>(
                            to_number(detail::typed_element(*typed, static_cast<double>(i))));
                    return matrix;
                }
            }
            std::array<float, 16> matrix{};
            for (std::size_t i = 0; i < 16; ++i)
                matrix[i] =
                    static_cast<float>(to_number(element(wm, Value(static_cast<double>(i)))));
            return matrix;
        },
        [provider = parent]() -> double {
            PropertyCache ver_cache;
            return to_number(get(provider, "worldMatrixVersion", ver_cache));
        });
}

} // namespace ir

} // namespace bbl
