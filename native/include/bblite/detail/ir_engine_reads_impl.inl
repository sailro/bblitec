#pragma once

#include <bblite/features/has_frame_graph_renderer.hpp>
#include <bblite/features/light_hierarchy.hpp>
#include <bblite/ir_engine.hpp>
#if BBLITE_HAS_DOM_INPUT && BBLITE_WEB_OBJECTS
#include <bblite/ir_synthetic_events.hpp>
#endif

namespace bbl::ir::detail {

/** The scene node an engine object is, where it is one. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<SceneNodeHandle>
scene_node_of(const EngineObject& object) {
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
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
scene_node_name(Engine& engine, const SceneNodeHandle& node) {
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
 * Lightweight live 3-lane view for LightHandle position/direction and
 * CameraHandle position/target, whose lanes only read: boxed as a non-traceable EngineObject (recycled
 * thread-local block, zero closures, zero define_accessor calls).
 */
struct LiveVec3 {
    enum class Kind : std::uint8_t {
        light_position,
        light_direction,
        camera_position,
        camera_target,
    };
    WeakEngine engine;
    LightHandle light{};
    Kind kind = Kind::light_position;
    CameraHandle camera{};
    [[nodiscard]] bool of_light() const noexcept {
        return kind == Kind::light_position || kind == Kind::light_direction;
    }
    [[nodiscard]] bool operator==(const LiveVec3& other) const noexcept {
        return kind == other.kind && light == other.light &&
               camera == other.camera && engine == other.engine;
    }
};

/** A light's position was written: its version, and the meshes under it, follow. */
inline void light_moved([[maybe_unused]] Engine& engine, LightRecord& light) {
    light.parameter_version += 1.0;
#if BBLITE_LIGHT_HIERARCHY
    mark_light_children_dirty(engine, light);
#endif
}

[[nodiscard]] inline double& vec3_lane(Vec3d& v, int axis) noexcept {
    return axis == 0 ? v.x : axis == 1 ? v.y : v.z;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE int live_vec3_axis(std::string_view key) noexcept {
    if (key.size() != 1)
        return -1;
    switch (key[0]) {
    case 'x':
        return 0;
    case 'y':
        return 1;
    case 'z':
        return 2;
    default:
        return -1;
    }
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE Value live_vec3_get(const LiveVec3& lv,
                                                          std::string_view key) {
    const int ax = live_vec3_axis(key);
    if (ax < 0) {
        if (js::object_prototype_has_property(key))
            return object_prototype_member(key);
        return Value();
    }
    Engine& eng = *lv.engine;
    if (lv.of_light()) {
        auto& light = handle_at(eng.lights, lv.light);
        return Value(vec3_lane(
            lv.kind == LiveVec3::Kind::light_position ? light.position : light.direction, ax));
    }
    auto& camera = handle_at(eng.cameras, lv.camera);
    return Value(
        vec3_lane(lv.kind == LiveVec3::Kind::camera_target ? camera.target : camera.position, ax));
}

BBLITE_IR_ENGINE_INLINE bool live_vec3_set(const LiveVec3& lv, std::string_view key,
                                           const Value& value) {
    const int ax = live_vec3_axis(key);
    if (ax < 0 || !lv.of_light())
        return false;
    const double number = to_number(value);
    Engine& eng = *lv.engine;
    auto& light = handle_at(eng.lights, lv.light);
    const bool moves = lv.kind == LiveVec3::Kind::light_position;
    double& lane = vec3_lane(moves ? light.position : light.direction, ax);
    if (lane == number)
        return true;
    lane = number;
    if (moves)
        light_moved(eng, light);
    else
        light.parameter_version += 1.0;
    return true;
}

#if BBLITE_HAS_UI
[[nodiscard]] BBLITE_IR_ENGINE_INLINE Engine& ui_document_engine(Engine& fallback) {
#if BBLITE_WORKERS
    static_cast<void>(fallback);
    return pal::window_document_engine();
#else
    return fallback;
#endif
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<UiElementRef>
ui_handle_of(const EngineObject& object) {
    if (const auto* ui = object.get_if<UiElementRef>())
        return *ui;
    return HandleUnion<UiElementRef>::widen(object);
}

/** A method read from an element as a function value, which keeps the element. */
template <typename Body>
[[nodiscard]] Value ui_element_method(Engine& engine, const UiElementRef& element, Body) {
    return native_function(std::tuple{&engine, element}, [](auto& held, Args args) {
        return Body{}(*std::get<0>(held), std::get<1>(held), args);
    });
}

/** Whether an element is one of `tags`, which alone have a member. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE bool
element_has_tag(Engine& engine, UiElementHandle element,
                std::initializer_list<std::string_view> tags) {
    const auto& record = handle_at(engine.ui_elements, element);
    return !record.svg_namespace && std::find(tags.begin(), tags.end(), record.tag) != tags.end();
}

/** An element's URL attribute, resolved against the document's URL as its property reads. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::string
element_url(Engine& engine, UiElementHandle element, std::string_view name) {
    const auto document_url = engine_object_reads().document_url;
    if (!document_url)
        throw std::logic_error("An element's URL is read without its document's.");
    return ui_get_url_attribute(engine, element, name, document_url());
}
#endif

/** A PBR material's `baseColorFactor`: the array the program gave it, else its record's lanes. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE Value
material_base_color_factor_value(const MaterialRecord& rec) {
    if (rec.source_base_color_factor && rec.source_base_color_factor->size() >= 4) {
        const auto& f = *rec.source_base_color_factor;
        return make_array({Value(f[0]), Value(f[1]), Value(f[2]), Value(f[3])});
    }
    const Color4& f = rec.base_color_factor;
    return make_array({Value(static_cast<double>(f.r)), Value(static_cast<double>(f.g)),
                       Value(static_cast<double>(f.b)), Value(static_cast<double>(f.a))});
}

/** A call's optional number: absent where the argument is undefined or missing. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE js::Nullable<double> present_number(Args args,
                                                                          std::size_t index) {
    const Value value = argument(args, index);
    return value.is<Undefined>() ? js::Nullable<double>{} : js::Nullable<double>(to_number(value));
}

} // namespace bbl::ir::detail

#include <bblite/detail/ir_engine_property_dispatch.inl>

namespace bbl::ir::detail {

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
scene_node_get(const EngineObject& object, std::string_view key) {
    if (const auto* lv = object.get_if<LiveVec3>())
        return live_vec3_get(*lv, key);
    if (const auto* pool = object.get_if<std::shared_ptr<ThinInstancePoolData>>())
        return thin_instance_pool_get(**pool, key);
    if (const auto* gpu = object.get_if<GpuHandle>())
        return gpu_object_get(*gpu, key);
    if (const auto* tex = object.get_if<StoredTexture>()) {
        if (key == "width")
            return std::visit([](const auto& t) { return Value(static_cast<double>(t.width)); },
                              *tex);
        if (key == "height")
            return std::visit([](const auto& t) { return Value(static_cast<double>(t.height)); },
                              *tex);
        return std::nullopt;
    }
    if (const auto* picking = object.get_if<PickingInfo>())
        return picking_info_get(*picking, key);
    if (object.get_if<MeshGpu>()) {
        if (key == "positionBuffer" || key == "normalBuffer" || key == "uvBuffer" ||
            key == "uv2Buffer" || key == "tangentBuffer" || key == "colorBuffer" ||
            key == "indexBuffer") {
            return Value();
        }
        return std::nullopt;
    }
    if (object.get_if<MeshSkeleton>() || object.get_if<MeshVat>())
        return key == "joints1Buffer" || key == "weights1Buffer" ? std::optional(Value(Null{}))
                                                                 : std::nullopt;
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
    if (const auto* se = object.get_if<StoredEngine>())
        return stored_engine_get(*se, key);
#if BBLITE_HAS_AUDIO
    if (const auto* ctx = object.get_if<pal::AudioContextHandle>()) {
        if (key == "setSinkId") {
            const pal::AudioContextHandle handle = *ctx;
            return ir::native_function([handle](Args args) -> Value {
                try {
                    pal::audio_set_sink_id(handle, to_string(argument(args, 0)));
                    return promise_resolve(Value());
                } catch (...) {
                    return promise_reject(caught(std::current_exception()));
                }
            });
        }
        return Value();
    }
#endif
    if (const auto* target = object.get_if<DomEventTargetValue>();
        target && target->target.kind == DomEventTargetKind::Document) {
        if (!target->engine || target->owner_lifetime.expired())
            throw Unsupported("The event's document has expired.");
        auto& document = *target->engine;
        if (key == "ownerDocument")
            return Value(Null{});
        if (key == "defaultView")
            return window_object();
        if (key == "hidden")
            return Value(document.document_hidden);
        if (key == "visibilityState")
            return Value(std::string(document.document_hidden ? "hidden" : "visible"));
        if (key == "title")
            return Value(document_title());
        if (key == "fullscreenElement")
            return Value(Null{});
#if BBLITE_HAS_UI
        if (key == "documentElement")
            return box_engine(ui_document_root(document, UiDocumentPart::Html));
        if (key == "body")
            return box_engine(ui_document_root(document, UiDocumentPart::Body));
        if (key == "head")
            return box_engine(ui_document_root(document, UiDocumentPart::Head));
        if (key == "activeElement") {
            const UiElementRef active = ui_active_element(document);
            return active.value != invalid_handle ? box_engine(active) : Value(Null{});
        }
#endif
    }
    Engine* engine = reads_engine().try_get();
    if (engine) {
#if BBLITE_HAS_UI
        if (const auto ui = ui_handle_of(object)) {
            if (auto answered = ui_element_get(*engine, *ui, key))
                return answered;
        }
#if BBLITE_HAS_DOM_INPUT
        if (const auto* target = object.get_if<DomEventTargetValue>()) {
            if (key == "isContentEditable")
                return Value(target->target.kind == DomEventTargetKind::Window ||
                                     target->target.kind == DomEventTargetKind::Document
                                 ? false
                                 : dom_target_is_content_editable(*target));
        }
#endif
#endif
        if (const auto* mat = object.get_if<MaterialHandle>())
            return material_get(*engine, *mat, key);
        if (const auto* lh = object.get_if<LightHandle>())
            return loaded_light_get(*engine, *lh, key);
        if (const auto* clh = object.get_if<ClusteredLightHandle>())
            return clustered_light_get(*engine, *clh, key);
        if (const auto* container = object.get_if<ClusteredLightContainerHandle>())
            return clustered_container_get(*engine, *container, key);
        if (const auto* ch = object.get_if<CameraHandle>())
            return camera_get(*engine, *ch, key);
        if (const auto* rth = object.get_if<RenderTargetHandle>())
            return render_target_get(*engine, *rth, key);
        if (const auto* th = object.get_if<TaskHandle>())
            return task_get(*engine, *th, key);
        // A loaded container's own; any other key is its root node's.
        if (const auto* asset = object.get_if<AssetHandle>()) {
            const AssetRecord& record = handle_at(engine->assets, *asset);
            if (key == "entities")
                return asset_entities(*engine, *asset);
            if (key == "animationGroups")
                return Value(engine_array(record.animation_groups));
            if (key == "camera")
                return record.has_camera ? box_engine(record.camera) : Value();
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
    if (key == "parent") {
        if (mesh)
            return mesh_parent_value(*engine, *mesh);
        if (const auto* tn = std::get_if<TransformNodeHandle>(&*node)) {
            const auto& rec = handle_at(engine->transform_nodes, *tn);
            return rec.parent.value != invalid_handle ? box_engine(rec.parent) : Value(Null{});
        }
        return Value(Null{});
    }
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

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<bool> scene_node_has_key(bool mesh,
                                                                             std::string_view key) {
    if (key == "children" || key == "name" || key == "rotationQuaternion" || key == "parent")
        return true;
    if (key == "_gpu" || key == "material")
        return mesh;
    if (key == "lightType")
        return false;
    return std::nullopt;
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<bool> scene_node_has(const EngineObject& object,
                                                                         std::string_view key) {
    if (object.get_if<LiveVec3>())
        return live_vec3_axis(key) >= 0 || js::object_prototype_has_property(key);
    if (object.get_if<StoredTexture>() || object.get_if<FileTexture>() ||
        object.get_if<PixelsTexture>() || object.get_if<SolidTexture>() ||
        object.get_if<RenderTexture>() || object.get_if<SpriteRenderTexture>() ||
        object.get_if<CsmReceiverTexture>())
        return key == "texture" || key == "view" || key == "sampler" || key == "width" ||
               key == "height";
    if (object.get_if<std::shared_ptr<ThinInstancePoolData>>())
        return thin_instance_pool_has(key);
    if (const auto* gpu = object.get_if<GpuHandle>())
        return gpu_object_has(*gpu, key);
    if (object.get_if<PickingInfo>())
        return picking_info_has(key);
    if (object.get_if<Scene>())
        return key == "surface";
    if (object.get_if<StoredEngine>())
        return stored_engine_has(key);
    if (object.get_if<RenderTargetHandle>())
        return render_target_has(key);
    if (object.get_if<TaskHandle>())
        return task_has(key);
    if (const auto* light = object.get_if<ClusteredLightHandle>())
        return clustered_light_has(*light, key);
    if (object.get_if<ClusteredLightContainerHandle>())
        return clustered_container_has(key);
#if BBLITE_HAS_AUDIO
    if (object.get_if<pal::AudioContextHandle>())
        return key == "setSinkId";
#endif
    Engine* engine = reads_engine().try_get();
    if (engine) {
#if BBLITE_HAS_UI
        if (const auto ui = ui_handle_of(object))
            return ui_element_has(*engine, *ui, key);
#endif
        if (const auto* mat = object.get_if<MaterialHandle>())
            return material_has(*engine, *mat, key);
        if (const auto* camera = object.get_if<CameraHandle>())
            return camera_has(*engine, *camera, key);
        if (const auto* lh = object.get_if<LightHandle>()) {
            if (loaded_light_has_own(*engine, *lh, key))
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

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<std::vector<std::string>>
scene_node_keys(const EngineObject& object) {
    if (object.get_if<LiveVec3>())
        return std::vector<std::string>{"0", "1", "2", "x", "y", "z"};
    Engine* engine = reads_engine().try_get();
    if (!engine)
        return std::nullopt;
    if (const auto* mat = object.get_if<MaterialHandle>())
        return material_keys(*engine, *mat);
    return std::nullopt;
}

BBLITE_IR_ENGINE_INLINE bool scene_node_set(const EngineObject& object, std::string_view key,
                                            const Value& value) {
    if (const auto* lv = object.get_if<LiveVec3>())
        return live_vec3_set(*lv, key, value);
    if (const auto* se = object.get_if<StoredEngine>())
        return stored_engine_set(*se, key, value);
    if (const auto* pool = object.get_if<std::shared_ptr<ThinInstancePoolData>>())
        return thin_instance_pool_set(**pool, key, value);
    Engine* engine = reads_engine().try_get();
    if (!engine)
        return false;
    if (const auto* th = object.get_if<TaskHandle>())
        return task_set(*engine, *th, key, value);
    if (const auto* clh = object.get_if<ClusteredLightHandle>())
        return clustered_light_set(*engine, *clh, key, value);
    if (const auto* container = object.get_if<ClusteredLightContainerHandle>())
        return clustered_container_set(*engine, *container, key, value);
    if (const auto* mat = object.get_if<MaterialHandle>())
        return material_set(*engine, *mat, key, value);
#if BBLITE_HAS_UI
    if (const auto ui = ui_handle_of(object))
        return ui_element_set(*engine, *ui, key, value);
#endif
    const auto node = scene_node_of(object);
    if (!node)
        return false;
    if (const auto* lh = std::get_if<LightHandle>(&*node))
        return loaded_light_set(*engine, *lh, key, value);
#if BBLITE_SCENE_NODE_TRANSFORMS
    if (key == "position" || key == "rotation" || key == "scaling") {
        const auto lanes = tuple_numbers(value, 3);
        const Vec3d v3{lanes[0], lanes[1], lanes[2]};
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
            if (is_program_object(value)) {
                const MaterialHandle existing = handle_at(engine->meshes, *mesh).material;
                MaterialRecord cloned =
                    (existing.value != invalid_handle && existing.value < engine->materials.size())
                        ? engine->materials[existing.value]
                        : MaterialRecord{};
                ++cloned.ubo_version;
                engine->materials.push_back(std::move(cloned));
                const MaterialHandle next{static_cast<std::uint32_t>(engine->materials.size() - 1)};
                each_own_property(value, {}, [&](const std::string& prop, const Value& prop_val) {
                    if (!material_set(*engine, next, prop, prop_val))
                        throw Unsupported(
                            "A mesh's material given as an object with the property '" + prop +
                            "'.");
                });
                handle_at(engine->meshes, *mesh).material = next;
                return true;
            }
        }
        if (key == "name") {
            handle_at(engine->meshes, *mesh).name = to_string(value);
            return true;
        }
        if (key == "parent") {
            MeshRecord& rec = handle_at(engine->meshes, *mesh);
            const auto unlink = [&]() {
                if (MeshRecord* old_m = handle_find(engine->meshes, rec.parent)) {
                    std::erase(old_m->parented_meshes, *mesh);
                    std::erase(old_m->children, *mesh);
                }
                if (TransformNodeRecord* old_tn =
                        handle_find(engine->transform_nodes, rec.transform_parent)) {
                    std::erase(old_tn->parented_meshes, *mesh);
                }
                if (LightRecord* old_l = handle_find(engine->lights, rec.light_parent)) {
                    std::erase(old_l->parented_meshes, *mesh);
                }
                clear_mesh_world_matrix_provider(rec);
                rec.parent = MeshHandle{};
                rec.transform_parent = TransformNodeHandle{};
                rec.light_parent = LightHandle{};
                rec.parent_world.reset();
            };
            if (is_nullish(value)) {
                unlink();
                mark_provider_child_dirty(*engine, *mesh);
                return true;
            }
            if (const auto m = engine_handle_if<MeshHandle>(value)) {
                if (rec.parent == *m && !rec.provider_world &&
                    rec.transform_parent.value == invalid_handle &&
                    rec.light_parent.value == invalid_handle)
                    return true;
                unlink();
                rec.parent = *m;
                if (MeshRecord* p = handle_find(engine->meshes, *m))
                    p->parented_meshes.push_back(*mesh);
                mark_provider_child_dirty(*engine, *mesh);
                return true;
            }
            if (const auto tn = engine_handle_if<TransformNodeHandle>(value)) {
                if (rec.transform_parent == *tn && !rec.provider_world &&
                    rec.parent.value == invalid_handle && rec.light_parent.value == invalid_handle)
                    return true;
                unlink();
                rec.transform_parent = *tn;
                if (TransformNodeRecord* p = handle_find(engine->transform_nodes, *tn))
                    p->parented_meshes.push_back(*mesh);
                mark_provider_child_dirty(*engine, *mesh);
                return true;
            }
            if (is_mesh_provider(rec, value))
                return true;
            unlink();
            const auto provider = std::make_shared<const Value>(value);
            rec.provider_world = mesh_world_matrix_reader(provider);
            rec.provider_version = mesh_world_matrix_version_reader(provider);
            rec.provider_identity = provider.get();
            rec.provider_object = provider;
            rec.provider_seen_version.reset();
            rec.provider_world_snapshot.reset();
            if (std::find(engine->provider_meshes.begin(), engine->provider_meshes.end(), *mesh) ==
                engine->provider_meshes.end()) {
                engine->provider_meshes.push_back(*mesh);
            }
            mark_provider_child_dirty(*engine, *mesh);
            return true;
        }
    }
    return false;
}

/** The element an event target names, as its own box. */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<EngineObject>
named_element(const EngineObject& object) {
#if BBLITE_HAS_UI
    if (auto element = HandleUnion<UiElementRef>::widen(object))
        return EngineObject(*std::move(element));
#else
    static_cast<void>(object);
#endif
    return std::nullopt;
}

} // namespace bbl::ir::detail

namespace bbl::ir {

[[nodiscard]] BBLITE_IR_ENGINE_INLINE Value mesh_parent_value(const Engine& engine,
                                                              MeshHandle mesh) {
    const MeshRecord& rec = handle_at(engine.meshes, mesh);
    if (rec.parent.value != invalid_handle)
        return box_engine(rec.parent);
    if (rec.transform_parent.value != invalid_handle)
        return box_engine(rec.transform_parent);
    if (rec.light_parent.value != invalid_handle)
        return box_engine(rec.light_parent);
    if (const Value* provider = detail::mesh_provider_object(rec))
        return *provider;
    return Value(Null{});
}

[[nodiscard]] BBLITE_IR_ENGINE_INLINE DomEventTargetValue controls_canvas(Engine& engine,
                                                                          const Scene& scene) {
#if BBLITE_HAS_UI
    Engine& document = detail::ui_document_engine(engine);
    if (scene.surface_canvas)
        return dom_target_value(document, DomEventTarget::node(*scene.surface_canvas));
    if (engine.ir_realm_canvas)
        return dom_target_value(document, DomEventTarget::node(*engine.ir_realm_canvas));
#else
    static_cast<void>(scene);
#endif
    return dom_target_value(engine, DomEventTarget::canvas());
}

} // namespace bbl::ir
