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
// (`remember_engine_canvas`) and its focus, run-time line rows, a sprite render target
// and a baked readback's pixels are spelled here too, as is the atlas of a
// SpriteAtlas the program built as data (`sprite_atlas_of`).

#include <bblite/features/has_audio.hpp>
#include <bblite/features/has_dom_input.hpp>
#include <bblite/features/has_gamepad.hpp>
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/has_ui.hpp>
#include <bblite/features/scene_node_transforms.hpp>
#include <bblite/features/web_objects.hpp>
#include <bblite/features/workers.hpp>
#include <bblite/gpu.hpp>
#include <bblite/ir_runtime.hpp>
#include <bblite/pal.hpp>
#if BBLITE_HAS_AUDIO
#include <bblite/pal_audio.hpp>
#endif
#if BBLITE_HAS_DOM_INPUT
#include <bblite/pal_dom_events.hpp>
#endif
#include <bblite/pal_texture_texels.hpp>
#if BBLITE_HAS_UI
#include <bblite/pal_ui.hpp>
#if BBLITE_WORKERS
#include <bblite/pal_window_realm.hpp>
#endif
#endif
#include <bblite/runtime.hpp>
#include <bblite/shader_uniforms.hpp>

#include <limits>
#include <unordered_map>
#include <utility>

namespace bbl {
/** `canvas.focus()`: a focused element that keeps its focus keeps the canvas from it. */
inline void focus_canvas(Engine& engine) {
#if BBLITE_HAS_UI
    if (!ui_clear_focus(engine))
        return;
#endif
    engine.canvas_focused = true;
}
} // namespace bbl

namespace bbl::ir {

#if BBLITE_SEPARATE_RUNTIME_UNITS
#define BBLITE_IR_ENGINE_INLINE
#else
#define BBLITE_IR_ENGINE_INLINE inline
#endif

namespace detail {
[[nodiscard]] inline WeakEngine& reads_engine() {
    // Each realm's thread runs its own engine, cleared on RealmScope teardown.
    struct Slot {
        WeakEngine engine;
    };
    return js::realm_scratch<Slot>().engine;
}
} // namespace detail
} // namespace bbl::ir

namespace bbl {
[[nodiscard]] inline MeshName engine_object_lease(const MeshHandle& mesh) {
    Engine* engine = ir::detail::reads_engine().try_get();
    return engine ? find_mesh_name(*engine, mesh) : MeshName{};
}

[[nodiscard]] inline std::optional<std::weak_ptr<const void>>
engine_object_weak_identity(const MeshHandle& mesh) {
    Engine* engine = ir::detail::reads_engine().try_get();
    if (!engine || !mesh_handle_current(*engine, mesh))
        return std::nullopt;
    return mesh_weak_identity(*engine, mesh);
}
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

/**
 * `mesh.parent` read off a mesh handle: returns whichever parent lane is set
 * (mesh, transform node, light, or registered `IWorldMatrixProvider`), else null.
 */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE Value mesh_parent_value(const Engine& engine,
                                                              MeshHandle mesh);

#if BBLITE_HAS_UI
/** `input.valueAsNumber` of the text entered: NaN where there is none. */
[[nodiscard]] inline double entered_number(const std::string& text) {
    return text.empty() ? std::numeric_limits<double>::quiet_NaN() : js::number_from_string(text);
}

/** Web IDL selects the boolean or dictionary overload, then converts each member in order. */
inline void scroll_into_view(Engine& engine, UiElementHandle node, const Value& options) {
    if (is_nullish(options)) {
        ui_scroll_into_view(engine, node, true);
        return;
    }
    if (options.is<bool>() || options.is<double>() || options.is<std::string>()) {
        ui_scroll_into_view(engine, node, truthy(options));
        return;
    }
    UiScrollIntoView request;
    if (auto behavior = get(options, "behavior"); !behavior.is<Undefined>())
        request.set_behavior(to_string(behavior));
    if (auto block = get(options, "block"); !block.is<Undefined>())
        request.block = UiScrollIntoView::alignment(to_string(block));
    if (auto container = get(options, "container"); !container.is<Undefined>())
        request.set_container(to_string(container));
    if (auto axis = get(options, "inline"); !axis.is<Undefined>())
        request.inline_axis = UiScrollIntoView::alignment(to_string(axis));
    ui_scroll_into_view(engine, node, request);
}

/** `element.focus(options)`: an absent `focusVisible` leaves the choice to the heuristic. */
inline void focus_element(Engine& engine, UiElementHandle element, const Value& options) {
    std::optional<bool> visible;
    if (!is_nullish(options))
        if (const Value named = get(options, "focusVisible"); !named.is<Undefined>())
            visible = truthy(named);
    ui_focus(engine, element, visible);
}

/** A query's root: the element a value holds, or `{}`, the document. */
[[nodiscard]] inline UiElementHandle query_root(const Value& value) {
    if (const auto* object = value.get_if<EngineObject>())
        if (const auto* target = object->get_if<DomEventTargetValue>();
            target && target->target.kind == DomEventTargetKind::Document)
            return {};
    return unbox_engine<UiElementRef>(value, "an ui-element");
}
#endif

/** Convert the option bag without evaluating per-mesh callbacks until the pick. */
[[nodiscard]] inline Engine::PickOptions pick_options(const Value& options) {
    Engine::PickOptions result;
    const Value filter = get(options, "filter");
    if (!is_nullish(filter)) {
        result.filter = [filter](MeshHandle mesh) {
            return truthy(call(filter, Value(), Args{box_engine(mesh)}));
        };
    }
    const Value ignore = get(options, "ignore");
    if (!is_nullish(ignore)) {
        const auto append = [&](const Value& entry) {
            if (is_nullish(entry))
                return;
            if (const auto direct = engine_handle_if<MeshHandle>(entry)) {
                result.ignore.push_back({*direct, {}, {}});
                return;
            }
            const auto mesh = engine_handle_if<MeshHandle>(get(entry, "mesh"));
            if (!mesh)
                return;
            Engine::PickIgnore item{*mesh, {}, {}};
            const Value range = get(entry, "thinInstanceRange");
            if (!is_nullish(range)) {
                item.thin_instance_range = std::array<double, 2>{to_number(get(range, "start")),
                                                                 to_number(get(range, "count"))};
            } else if (const Value index = get(entry, "thinInstanceIndex");
                       !index.is<Undefined>()) {
                item.thin_instance_index = to_number(index);
            }
            result.ignore.push_back(item);
        };
        if (is_array(ignore)) {
            for (const Value& entry : array_of(ignore))
                append(entry);
        } else {
            append(ignore);
        }
    }
    const Value discard = get(options, "discard");
    if (!is_nullish(discard)) {
        auto& rule = result.discard.emplace();
        rule.key = to_string(get(discard, "key"));
        rule.wgsl = to_string(get(discard, "wgsl"));
        if (const Value adjust = get(discard, "worldAdjustWgsl"); !is_nullish(adjust))
            rule.world_adjust_wgsl = to_string(adjust);
        if (const Value attribute = get(discard, "vertexData"); !is_nullish(attribute))
            rule.vertex_data = to_string(attribute);
        const Value storage = get(discard, "storage");
        if (!is_nullish(storage)) {
            for (const Value& entry : array_of(storage)) {
                Engine::PickDiscardStorage item;
                item.name = to_string(get(entry, "name"));
                item.type = to_string(get(entry, "type"));
                item.vertex = truthy(get(entry, "vertex"));
                item.data = [entry](MeshHandle mesh) -> std::optional<std::vector<std::uint8_t>> {
                    const Value data = call(get(entry, "data"), entry, Args{box_engine(mesh)});
                    if (is_nullish(data))
                        return std::nullopt;
                    const auto copy = [](const auto& view) {
                        if (view.byte_length() == 0)
                            return std::vector<std::uint8_t>{};
                        const auto* start = view.buffer().data() + view.byte_offset();
                        return std::vector<std::uint8_t>(start, start + view.byte_length());
                    };
                    if (const auto* numbers = detail::typed_values(data))
                        return std::visit(copy, *numbers);
#if BBLITE_WEB_OBJECTS
                    if (const auto* host = detail::internal_of<HostObject>(data))
                        if (const auto* view = host->get_if<DataViewState>())
                            return copy(view->view);
#endif
                    throw js::NamedError(
                        "TypeError", "Pick storage data must return an ArrayBufferView or null.");
                };
                rule.storage.push_back(std::move(item));
            }
        }
    }
    return result;
}

[[nodiscard]] inline PickingInfo gpu_pick_with_options(Engine& engine, GpuPickerHandle picker,
                                                       double x, double y, const Value& options) {
    return is_nullish(options) ? gpu_pick(engine, picker, x, y)
                               : gpu_pick(engine, picker, x, y, pick_options(options));
}

/** A light's `includedOnlyMeshIds`, a `Set<string>`, as its record holds it. */
[[nodiscard]] inline std::unordered_set<std::string> light_mesh_ids(const Value& set) {
    std::unordered_set<std::string> ids;
    for (const Value& id : collect(set)) {
        const auto* text = id.get_if<std::string>();
        if (!text)
            throw std::runtime_error("A light's includedOnlyMeshIds holds strings.");
        ids.insert(*text);
    }
    return ids;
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

/**
 * Widens a DOM event target (`DomEventTargetValue`) referencing an element,
 * canvas, or text node to its `UiElementRef` so dynamic event handlers
 * (`event.target`) interoperate seamlessly with element/node APIs.
 */
template <> struct HandleUnion<UiElementRef> : std::true_type {
    static std::optional<UiElementRef> widen(const EngineObject& object) {
        const auto* target = object.get_if<DomEventTargetValue>();
        if (!target || !target->engine || target->owner_lifetime.expired())
            return std::nullopt;
        auto element = dom_target_node(*target->engine, *target);
        return element.value == invalid_handle ? std::nullopt : std::optional{std::move(element)};
    }
};

/**
 * Widens a `UiElementRef` to `DomEventTargetValue` so dynamic DOM element
 * values interoperate seamlessly with event-target APIs (`Node.contains`,
 * `EventTarget`, `MutationObserver`, etc.).
 */
template <> struct HandleUnion<DomEventTargetValue> : std::true_type {
    static std::optional<DomEventTargetValue> widen(const EngineObject& object) {
        const auto* ui = object.get_if<UiElementRef>();
        if (!ui || ui->value == invalid_handle)
            return std::nullopt;
#if BBLITE_HAS_UI && BBLITE_WORKERS
        Engine* engine = &pal::window_document_engine();
#else
        Engine* engine = reads_engine().try_get();
#endif
        if (!engine)
            return std::nullopt;
        return dom_target_value(*engine, DomEventTarget::node(*ui));
    }
};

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
    if (!is_program_object(value))
        return unbox_engine<SpriteAtlasHandle>(value, "a sprite-atlas");
    auto& made = engine_ir_table<js::WeakMap<SpriteAtlasHandle>>(engine);
    const js::WeakKey key = weak_key_identity(value);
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

/** A GPUDevice's `limits`: the WebGPU defaults, which the native device grants. */
[[nodiscard]] inline Value gpu_device_limits() {
    static const Shape& shape =
        Shape::literal({"maxTextureDimension1D", "maxTextureDimension2D", "maxTextureDimension3D",
                        "maxTextureArrayLayers", "maxBindGroups", "maxStorageBufferBindingSize",
                        "maxUniformBufferBindingSize", "maxBufferSize"});
    return make_object(shape,
                       {Value(8192.0), Value(8192.0), Value(2048.0), Value(256.0), Value(4.0),
                        Value(gpu_default_limits.max_storage_buffer_binding_size), Value(65536.0),
                        Value(gpu_default_limits.max_buffer_size)});
}

/** `device.addEventListener("uncapturederror", listener, options)`: its event is `{ error: { message } }`. */
inline void add_gpu_error_listener(const GpuDeviceIdentity& device, const Value& listener,
                                   const Value& options = Value()) {
    const std::size_t identity = listener_identity(listener);
    with_optional_abort_signal(
        options,
        [&] {
            bbl::add_gpu_error_listener(
                device, identity,
                event_reading_listener<GpuErrorEvent>(
                    listener,
                    [device](const GpuErrorEvent& event) {
                        static const Shape& error = Shape::literal({"message"});
                        static const Shape& shape =
                            detail::event_shape({"error", "type", "target"});
                        return detail::event_object(
                            shape, event, make_object(error, {box(event.message)}),
                            Value(std::string("uncapturederror")), box_engine(device));
                    }),
                listener_option_once(options));
        },
        [device, identity] { bbl::remove_gpu_error_listener(device, identity); });
}

/** `device.removeEventListener("uncapturederror", listener)`. */
inline void remove_gpu_error_listener(const GpuDeviceIdentity& device, const Value& listener) {
    bbl::remove_gpu_error_listener(device, listener_identity(listener));
}

/** A realm engine's canvas element, kept where it is created for `engine.canvas`. */
inline void remember_engine_canvas(const Engine& engine, UiElementRef canvas) {
    engine.ir_realm_canvas = std::move(canvas);
}

/** As above, for a canvas held as a value: an element is kept, an OffscreenCanvas is none. */
inline void remember_engine_canvas(const Engine& engine, const Value& canvas) {
    if (const auto* object = canvas.get_if<EngineObject>())
        if (const auto* element = object->get_if<UiElementRef>())
            remember_engine_canvas(engine, *element);
}

/** `engine`, just created on `canvas`, which `engine.canvas` gives; its surface resized as every frame resizes it. */
template <typename Canvas>
[[nodiscard]] std::shared_ptr<Engine>
engine_on(std::shared_ptr<Engine> engine, const Canvas& canvas, void (*resize_surface)(Engine&),
          void (*resize_canvas)(pal::OffscreenRun&, double, double)) {
    remember_engine_canvas(*engine, canvas);
    install_surface_resize(*engine, resize_surface, resize_canvas);
    return engine;
}

/** `engine.canvas`: the canvas element the realm engine was created on. */
[[nodiscard]] inline UiElementRef engine_canvas(const Engine& engine) {
    if (!engine.ir_realm_canvas)
        throw Unsupported("An engine's canvas, other than a realm engine's, is not read.");
    return *engine.ir_realm_canvas;
}

/**
 * The canvas camera controls of `scene` listen on: its surface's element, the
 * realm engine's canvas element, or the native window's own canvas.
 */
[[nodiscard]] BBLITE_IR_ENGINE_INLINE DomEventTargetValue controls_canvas(Engine& engine,
                                                                          const Scene& scene);

/**
 * The native DOM target of a Window, boxed EventTarget or retained element;
 * none for another value.
 */
[[nodiscard]] inline std::optional<DomEventTargetValue> dom_instance_target(const Value& value,
                                                                            Engine& document) {
    if (value.is<ObjectRef>() && value == window_object())
        return dom_target_value(document, DomEventTarget::window());
    const auto* object = value.get_if<EngineObject>();
    if (!object)
        return std::nullopt;
    if (const auto* target = object->get_if<DomEventTargetValue>())
        return *target;
    if (const auto* element = object->get_if<UiElementRef>())
        return dom_target_value(document, DomEventTarget::node(*element));
    return std::nullopt;
}

#if BBLITE_HAS_DOM_INPUT
[[nodiscard]] inline DomEventTarget require_event_target(Engine& engine, const Value& value) {
    const auto target = dom_instance_target(value, engine);
    if (!target || &dom_target_owner(*target) != &engine)
        throw js::NamedError("TypeError", "Expected a live EventTarget.");
    return target->target;
}
#endif

/** A uniform's value held natively (a number, a typed array): as it is (`set_shader_uniform`). */
template <class T>
[[nodiscard]] const T& uniform_lanes(
#if defined(__clang__)
    const T& value [[clang::lifetimebound]]
#else
    const T& value
#endif
    ) noexcept {
    return value;
}

/** Stack-backed or borrowed lane view for dynamic `set_shader_uniform` calls (inline up to mat4x4). */
struct UniformLanes {
    static constexpr std::size_t inline_capacity = 16;
    enum class Storage : std::uint8_t { scalar, borrowed_f32, inline_f32, heap_f32 };
    Storage storage = Storage::inline_f32;
    std::size_t count = 0;
    union {
        double scalar_value;
        const float* borrowed_ptr;
    };
    std::array<float, inline_capacity> inline_f32{};
    std::vector<float> heap_f32;

    UniformLanes() noexcept : borrowed_ptr(nullptr) {}
    UniformLanes(const UniformLanes&) = delete;
    UniformLanes& operator=(const UniformLanes&) = delete;
    UniformLanes(UniformLanes&&) noexcept = default;
    UniformLanes& operator=(UniformLanes&&) noexcept = default;

    [[nodiscard]] static UniformLanes make_scalar(double value) noexcept {
        return UniformLanes(Storage::scalar, value);
    }
    [[nodiscard]] static UniformLanes make_borrowed_f32(const float* data,
                                                        std::size_t len) noexcept {
        return UniformLanes(Storage::borrowed_f32, data, len);
    }

private:
    UniformLanes(Storage kind, double value) noexcept
        : storage(kind), count(1u), scalar_value(value) {}
    UniformLanes(Storage kind, const float* data, std::size_t len) noexcept
        : storage(kind), count(len), borrowed_ptr(data) {}

public:
    [[nodiscard]] float* allocate_f32(std::size_t len) {
        count = len;
        if (len <= inline_capacity) {
            storage = Storage::inline_f32;
            return inline_f32.data();
        }
        storage = Storage::heap_f32;
        heap_f32.resize(len);
        return heap_f32.data();
    }
    [[nodiscard]] bool is_scalar() const noexcept { return storage == Storage::scalar; }
    [[nodiscard]] double scalar() const noexcept { return scalar_value; }
    [[nodiscard]] const float* f32_data() const noexcept {
        if (storage == Storage::borrowed_f32)
            return borrowed_ptr;
        return storage == Storage::heap_f32 ? heap_f32.data() : inline_f32.data();
    }
    [[nodiscard]] std::size_t size() const noexcept { return count; }
};

/**
 * A uniform's value held dynamically: a number, or a list of numbers, as
 * `set_shader_uniform` reads lanes (its size and indices), each ToNumber.
 * Returned view may borrow `value`'s contiguous f32 storage for the duration
 * of the enclosing `set_shader_uniform` call.
 */
[[nodiscard]] inline UniformLanes uniform_lanes(
#if defined(__clang__)
    const Value& value [[clang::lifetimebound]]
#else
    const Value& value
#endif
) {
    if (const auto* number = value.get_if<double>())
        return UniformLanes::make_scalar(*number);
    const auto* object = value.get_if<EngineObject>();
    if (const auto* numbers = object ? object->get_if<js::Array<double>>() : nullptr) {
        UniformLanes lanes;
        const std::size_t len = numbers->size();
        float* dst = lanes.allocate_f32(len);
        for (std::size_t i = 0; i < len; ++i)
            dst[i] = js::fround_f32(js::held_number((*numbers)[i]));
        return lanes;
    }
    if (is_array(value)) {
        const Array<Value> values = array_of(value);
        UniformLanes lanes;
        const std::size_t len = values.size();
        float* dst = lanes.allocate_f32(len);
        for (std::size_t i = 0; i < len; ++i)
            dst[i] = js::fround_f32(to_number(values[i]));
        return lanes;
    }
    if (const auto* typed = detail::typed_values(value)) {
        UniformLanes lanes;
        if (const auto* f32 = std::get_if<js::F32Array>(typed)) {
            if (f32->owns_elements())
                return UniformLanes::make_borrowed_f32(f32->data(), f32->size());
            const std::size_t len = f32->size();
            float* dst = lanes.allocate_f32(len);
            if (const std::uint8_t* bytes = f32->view_bytes())
                std::memcpy(dst, bytes, len * sizeof(float));
            return lanes;
        }
        const std::size_t len = detail::typed_length(*typed);
        float* dst = lanes.allocate_f32(len);
        detail::visit_typed_numbers(*typed, [&](const auto& arr) {
            for (std::size_t i = 0; i < len; ++i)
                dst[i] = js::fround_f32(static_cast<double>(arr.load(i)));
        });
        return lanes;
    }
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
 * A packaged asset read synchronously into an `ArrayBuffer` (`foldPackagedFetches`).
 */
[[nodiscard]] inline Value read_packaged_array_buffer(const std::string& path) {
    return array_buffer_value(js::ArrayBuffer(pal::read_binary_file(path)));
}

/**
 * Drains a microtask-only promise (such as a settled-in-place audio creation)
 * synchronously on a local `EventLoop`, returning its resolved value or
 * rethrowing its rejection without requiring an application window realm.
 */
template <typename T, typename Make> [[nodiscard]] inline T run_settled_promise(Make&& make) {
    pal::EventLoop loop;
    std::optional<T> settled;
    std::exception_ptr error;
    loop.run_while_pending([&] {
        make().observe(
            js::Callback<void(const T&)>([&](const T& value) { settled = value; }),
            js::Callback<void(std::exception_ptr)>([&](std::exception_ptr err) { error = err; }));
    });
    if (error)
        std::rethrow_exception(error);
    if (!settled)
        throw std::logic_error("Expected an immediately settled promise.");
    return std::move(*settled);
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

/** Their `{ r, g, b, a }` rows, each lane ToNumber; none where the program leaves them out. */
[[nodiscard]] inline std::optional<std::vector<std::vector<Vec4>>> line_colors(const Value& rows) {
    if (is_nullish(rows))
        return std::nullopt;
    return record_lists(rows, [](const Value& color) {
        static thread_local struct {
            PropertyCache r, g, b, a;
        } caches;
        const auto lane = [&](std::string_view name, PropertyCache& cache) {
            return static_cast<float>(to_number(get(color, name, cache)));
        };
        return Vec4{lane("r", caches.r), lane("g", caches.g), lane("b", caches.b),
                    lane("a", caches.a)};
    });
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
 * A mesh's attach record as the program sees it, its `skeleton` (`Vat`
 * false) or its `vat`: present and truthy while the mesh carries it. Its
 * second influence pair is null, as native vertices carry four influences;
 * its other fields are the engine's, a dynamic read of which is
 * `Unsupported`.
 */
template <bool Vat> struct MeshAttachRecord {
    MeshHandle mesh;
    [[nodiscard]] bool operator==(const MeshAttachRecord&) const = default;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(mesh); }
};
using MeshSkeleton = MeshAttachRecord<false>;
using MeshVat = MeshAttachRecord<true>;

namespace detail {
/**
 * The program's object for an engine record's fields `keys`: accessors, each
 * reading and writing the record `owner` names through `Read` and `Write`.
 */
template <typename Owner, typename Read, typename Write>
[[nodiscard]] Value live_object(const Owner& owner, std::span<const std::string_view> keys, Read,
                                Write) {
    using Environment = std::tuple<Owner, std::size_t>;
    Value object = make_literal();
    for (std::size_t index = 0; index < keys.size(); ++index)
        define_accessor(
            object, keys[index],
            Value(Function(js::make_closure(Environment{owner, index},
                                            [](auto& environment, Value, Args) -> Value {
                                                const auto& [at, field] = environment;
                                                return Read{}(at, field);
                                            }))),
            Value(Function(js::make_closure(Environment{owner, index},
                                            [](auto& environment, Value, Args arguments) -> Value {
                                                const auto& [at, field] = environment;
                                                Write{}(at, field, argument(arguments, 0));
                                                return Value();
                                            }))));
    return object;
}

/** A `live_object` of `count` lanes (`x`, `y`, `z`, a quaternion's `w`), whose `set` writes them all through `Set`. */
template <std::size_t count, typename Owner, typename Read, typename Write, typename Set>
[[nodiscard]] Value live_vector(const Owner& owner, Read read, Write write, Set) {
    static constexpr std::array<std::string_view, 4> axes{"x", "y", "z", "w"};
    Value vector = live_object(owner, std::span(axes).first(count), read, write);
    detail::add_property(
        **vector.get_if<ObjectRef>(), "set",
        Value(Function(js::make_closure(std::tuple<Owner>{owner},
                                        [](auto& environment, Value self, Args arguments) -> Value {
                                            Set{}(std::get<0>(environment), arguments);
                                            return self;
                                        }))),
        false, nullptr);
    return vector;
}

/** A `live_vector` whose `set` writes one lane after the other. */
template <std::size_t count, typename Owner, typename Read, typename Write>
[[nodiscard]] Value live_vector(const Owner& owner, Read read, Write write) {
    return live_vector<count>(owner, read, write, [](const Owner& at, Args arguments) {
        for (std::size_t axis = 0; axis < count; ++axis)
            Write{}(at, axis, argument(arguments, axis));
    });
}
} // namespace detail

/** Numbers an engine record holds read as an array: a copy, frozen, as a change to it reaches no record. */
[[nodiscard]] inline Value record_numbers(std::initializer_list<double> values) {
    Array<Value> numbers;
    for (const double value : values)
        numbers.push_back(Value(value));
    return object_freeze(Value(std::move(numbers)));
}

/** A camera's `target`, `position` or `upVector` read whole: its lanes are the camera's own. */
[[nodiscard]] inline Value camera_vector_value(Engine& engine, CameraHandle camera,
                                               Vec3d CameraRecord::* vector) {
    static constexpr std::array<double Vec3d::*, 3> axes{&Vec3d::x, &Vec3d::y, &Vec3d::z};
    return detail::live_vector<3>(
        std::tuple{WeakEngine{engine}, camera, vector},
        [](const auto& owner, std::size_t axis) {
            const auto& [stored, handle, field] = owner;
            return Value(handle_at(stored->cameras, handle).*field.*axes[axis]);
        },
        [](const auto& owner, std::size_t axis, const Value& value) {
            const auto& [stored, handle, field] = owner;
            write_camera_vector_component(handle_at(stored->cameras, handle), field, axes[axis],
                                          to_number(value));
        },
        [](const auto& owner, Args arguments) {
            const auto& [stored, handle, field] = owner;
            const double x = to_number(argument(arguments, 0));
            const double y = to_number(argument(arguments, 1));
            const double z = to_number(argument(arguments, 2));
            set_camera_vector(handle_at(stored->cameras, handle), field, {x, y, z});
        });
}

namespace detail {
/** The object a program stored over a camera's `target`, its lanes read and written by name. */
class ProgramCameraTarget final : public CameraTargetObject {
public:
    explicit ProgramCameraTarget(Value stored) : object(std::move(stored)) {}
    [[nodiscard]] Vec3d read() const override {
        return {to_number(get(object, "x", caches_[0])), to_number(get(object, "y", caches_[1])),
                to_number(get(object, "z", caches_[2]))};
    }
    void write(double Vec3d::* component, double value) override {
        const std::size_t axis = component == &Vec3d::x ? 0 : component == &Vec3d::y ? 1 : 2;
        static constexpr std::array<std::string_view, 3> names{"x", "y", "z"};
        ir::set(object, names[axis], Value(value), caches_[axis]);
    }
    void set(Vec3d value) override {
        const std::array arguments{Value(value.x), Value(value.y), Value(value.z)};
        static_cast<void>(call_method(object, "set", set_cache_, arguments));
    }
    const Value object;

private:
    mutable std::array<PropertyCache, 3> caches_;
    MethodCache set_cache_;
};

/** The array a program shares with an engine record: a native one's lanes are read and written in place. */
class ProgramArray final : public ProgramNumbers {
public:
    explicit ProgramArray(Value stored)
        : array(std::move(stored)), numbers_(native_if<js::Array<double>>(array)) {}
    [[nodiscard]] double read(std::size_t lane) const override {
        return numbers_ && lane < numbers_->size() ? (*numbers_)[lane] : tuple_number(array, lane);
    }
    void write(std::size_t lane, double value) override {
        if (numbers_)
            js::array_index_write(*numbers_, lane) = value;
        else
            set_element(array, static_cast<double>(lane), Value(value));
    }
    const Value array;

private:
    std::optional<js::Array<double>> numbers_;
};
} // namespace detail

/** The vector a clustered light keeps of `array`: the array itself. */
[[nodiscard]] inline ClusteredVector clustered_vector(Value array) {
    return ClusteredVector(std::make_shared<detail::ProgramArray>(std::move(array)));
}

/** A clustered light's vector read whole: the array the light keeps, the same one at each read. */
[[nodiscard]] inline Value clustered_vector_value(ClusteredVector& vector) {
    if (!vector.program())
        vector =
            clustered_vector(make_array({Value(vector[0]), Value(vector[1]), Value(vector[2])}));
    return static_cast<const detail::ProgramArray&>(*vector.program()).array;
}

namespace detail {
/** The `{ r, g, b, a }` a program shares with a scene or a container. */
class ProgramColor final : public ProgramNumbers {
public:
    explicit ProgramColor(Value stored) : color(std::move(stored)) {}
    [[nodiscard]] double read(std::size_t lane) const override {
        const Value held = get(color, names.at(lane), caches_[lane]);
        return lane == 3 && held.is<Undefined>() ? 1.0 : to_number(held);
    }
    void write(std::size_t lane, double value) override {
        ir::set(color, names.at(lane), Value(value), caches_[lane]);
    }
    const Value color;

private:
    static constexpr std::array<std::string_view, 4> names{"r", "g", "b", "a"};
    mutable std::array<PropertyCache, 4> caches_;
};
} // namespace detail

/** The clear colour a scene or a container keeps of `color`: the object itself. */
[[nodiscard]] inline ClearColor clear_color(Value color) {
    return ClearColor(std::make_shared<detail::ProgramColor>(std::move(color)));
}

/** A `clearColor` read whole: the object its owner keeps, the same one at each read. */
[[nodiscard]] inline Value clear_color_value(ClearColor& color) {
    if (!color.program()) {
        static const Shape& shape = Shape::literal({"r", "g", "b", "a"});
        color = clear_color(make_object(
            shape, {Value(color[0]), Value(color[1]), Value(color[2]), Value(color[3])}));
    }
    return static_cast<const detail::ProgramColor&>(*color.program()).color;
}

namespace detail {
/** The program's array of a scene's list, which only the scene's operations edit. */
template <typename T> class ProgramSceneList final : public SceneListArray<T> {
public:
    explicit ProgramSceneList(const std::vector<T>& values) {
        array.reserve(values.size());
        for (const T& value : values)
            push(value);
        array.retained_storage()->writes =
            std::is_same_v<T, MeshHandle> ? ArrayWrites::scene_meshes : ArrayWrites::scene_lights;
    }
    void push(const T& value) override { array.push_back(box_engine(value)); }
    void erase(std::size_t index) override {
        array.erase(array.begin() + static_cast<std::ptrdiff_t>(index));
    }
    void clear() override { array.clear(); }
    void trace(const js::TraceVisitor& visitor) const override { visitor(array); }
    Array<Value> array;
};
} // namespace detail

/**
 * A scene's list read whole (`scene.lights`): one array, the same at each
 * read, holding what the scene holds then. A program's own write of it is a
 * TypeError: the pin's `meshes` and `lights` are what its operations built
 * renderables and light slots from.
 */
template <typename T> [[nodiscard]] Value scene_list(SceneList<T>& list) {
    if (!list.array())
        list.share(std::make_shared<detail::ProgramSceneList<T>>(list));
    return Value(static_cast<const detail::ProgramSceneList<T>&>(*list.array()).array);
}

/** A clustered container's `pointLights`, or its `spotLights`: a list of its lights as they are now. */
[[nodiscard]] inline Value
clustered_lights_value(Engine& engine, ClusteredLightContainerHandle container, bool spot) {
    const auto& record = handle_at(engine.clustered_light_containers, container);
    const std::size_t count = (spot ? record.spot_lights : record.point_lights).size();
    Array<Value> lights;
    lights.reserve(count);
    for (std::size_t index = 0; index < count; ++index)
        lights.push_back(
            box_engine(ClusteredLightHandle{static_cast<std::uint32_t>(index), container, spot}));
    return Value(std::move(lights));
}

/** `camera.target = object`: the camera holds the program's object, and its matrix stays until a write marks it dirty. */
inline void store_camera_target(Engine& engine, CameraHandle camera, Value object) {
    handle_at(engine.cameras, camera).target_object =
        std::make_shared<detail::ProgramCameraTarget>(std::move(object));
}

/** The object a program stored over `camera`'s target, which has one. */
[[nodiscard]] inline const Value& stored_camera_target(const CameraRecord& camera) {
    return static_cast<const detail::ProgramCameraTarget&>(*camera.target_object).object;
}

/** A camera's `target` read whole: the object stored over it, else the camera's own vector. */
[[nodiscard]] inline Value camera_target_value(Engine& engine, CameraHandle camera) {
    const CameraRecord& record = handle_at(engine.cameras, camera);
    return record.target_object ? stored_camera_target(record)
                                : camera_vector_value(engine, camera, &CameraRecord::target);
}

/**
 * `scene.imageProcessing` read whole: its fields are the scene's own. The
 * shaders are composed from its tone mapping, which a store through this
 * object cannot change.
 */
[[nodiscard]] inline Value image_processing_value(const Scene& scene) {
    static constexpr std::array<std::string_view, 4> keys{"exposure", "contrast",
                                                          "toneMappingEnabled", "toneMapping"};
    constexpr auto read = [](const std::shared_ptr<SceneState>& state, std::size_t field) -> Value {
        const EnvironmentState& environment = state->environment;
        switch (field) {
        case 0:
            return Value(static_cast<double>(environment.exposure));
        case 1:
            return Value(static_cast<double>(environment.contrast));
        case 2:
            return Value(environment.tone_mapping_enabled);
        default:
            return environment.tone_mapping.empty() ? Value() : Value(environment.tone_mapping);
        }
    };
    return detail::live_object(
        scene.state, keys, read,
        [](const std::shared_ptr<SceneState>& state, std::size_t field, const Value& value) {
            EnvironmentState& environment = state->environment;
            if (field == 0)
                environment.exposure = static_cast<float>(to_number(value));
            else if (field == 1)
                environment.contrast = static_cast<float>(to_number(value));
            else if (!strict_equals(decltype(read){}(state, field), value))
                throw Unsupported(
                    "A tone mapping stored through a name of a scene's imageProcessing: store it "
                    "on scene.imageProcessing itself.");
        });
}

#if BBLITE_SCENE_NODE_TRANSFORMS
namespace detail {
/** A lane's component `axis` (`x`, `y`, `z`, then a quaternion's `w`), as a number. */
template <typename Lane> [[nodiscard]] double lane_component(const Lane& lane, std::size_t axis) {
    if constexpr (requires { lane.w; })
        if (axis == 3)
            return static_cast<double>(lane.w);
    return static_cast<double>(axis == 0 ? lane.x : axis == 1 ? lane.y : lane.z);
}

/** The program's object for a node's lane, read through `Read` and written through `Write`. */
template <auto Read, auto Write>
[[nodiscard]] Value lane_object(Engine& engine, const SceneNodeHandle& node) {
    using Lane = std::remove_cvref_t<decltype(Read(engine, node))>;
    using Component = std::remove_cvref_t<decltype(Lane{}.x)>;
    constexpr std::size_t count = requires(Lane lane) { lane.w; } ? 4 : 3;
    return live_vector<count>(
        std::tuple{WeakEngine{engine}, node},
        [](const auto& owner, std::size_t axis) {
            return Value(lane_component(Read(*std::get<0>(owner), std::get<1>(owner)), axis));
        },
        [](const auto& owner, std::size_t axis, const Value& value) {
            Write(*std::get<0>(owner), std::get<1>(owner), axis,
                  static_cast<Component>(to_number(value)));
        });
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

/** `fg._tasks`: the tasks the frame graph runs, in order; frozen, as a change to it reaches no graph. */
[[nodiscard]] inline Value frame_graph_tasks_value(const Scene& scene) {
    Array<Value> tasks;
    for (const TaskHandle task : scene.state->tasks)
        tasks.push_back(box_engine(task));
    return object_freeze(Value(std::move(tasks)));
}

namespace detail {
/** A ShaderMaterial's declarations; none for a material of another family. */
[[nodiscard]] inline const ShaderMaterialMeta* shader_declarations(const Engine& engine,
                                                                   MaterialHandle material) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    if (record.shader_material && !record.shader_meta)
        throw Unsupported("A shader material without declaration lists.");
    return record.shader_meta.get();
}

template <class Decls, class Build>
[[nodiscard]] Value shader_list(const Engine& engine, MaterialHandle material,
                                Decls ShaderMaterialMeta::* list, Build build) {
    const ShaderMaterialMeta* meta = shader_declarations(engine, material);
    if (!meta)
        return Value();
    Array<Value> out;
    for (const auto& declared : meta->*list)
        out.push_back(build(declared));
    return Value(std::move(out));
}

template <class Declared> [[nodiscard]] Value shader_typed_decl(const Declared& declared) {
    static const Shape& shape = Shape::literal({"name", "type"});
    return make_object(shape, {Value(declared.name), Value(declared.type)});
}

/**
 * A `uniformDecls` entry of `material`: its `defaultValue` the one its
 * program declares, else the one its creation, or its source's, was given.
 */
[[nodiscard]] inline Value shader_uniform_decl(const Engine& engine, MaterialHandle material,
                                               const ShaderMaterialMeta::UniformDecl& declared) {
    const ShaderUniformDefault* value = declared.default_value ? &*declared.default_value : nullptr;
    const MaterialRecord& record = handle_at(engine.materials, material);
    for (const ShaderUniformState* state = record.shader_uniforms.get(); !value && state;
         state = state->source.get())
        for (const auto& [name, given] : state->creation_defaults)
            if (name == declared.name)
                value = &given;
    if (!value)
        return shader_typed_decl(declared);
    static const Shape& shape = Shape::literal({"name", "type", "defaultValue"});
    const auto held = [&]() -> Value {
        switch (value->form) {
        case ShaderUniformDefault::Form::number:
            return Value(value->lanes.at(0));
        case ShaderUniformDefault::Form::float32: {
            std::vector<float> lanes;
            for (const double lane : value->lanes)
                lanes.push_back(js::fround_f32(lane));
            return typed_value(js::F32Array(std::move(lanes)));
        }
        case ShaderUniformDefault::Form::list:
            break;
        }
        Array<Value> lanes;
        for (const double lane : value->lanes)
            lanes.push_back(Value(lane));
        return Value(std::move(lanes));
    };
    return make_object(shape, {Value(declared.name), Value(declared.type), held()});
}

[[nodiscard]] inline Value shader_sampler_decl(const ShaderMaterialMeta::SamplerDecl& declared) {
    static const Shape& shape = Shape::literal({"name", "sampleType", "viewDimension"});
    return make_object(
        shape, {Value(declared.name), Value(declared.sample_type), Value(declared.view_dimension)});
}

/** The lanes `elementCount(type)` gives a uniform type. */
[[nodiscard]] inline std::uint32_t shader_uniform_lanes(std::string_view type) {
    if (type == "f32" || type == "u32" || type == "i32")
        return 1;
    if (type == "vec2<f32>")
        return 2;
    if (type == "vec3<f32>")
        return 3;
    if (type == "vec4<f32>")
        return 4;
    if (type == "mat4x4<f32>")
        return 16;
    throw Unsupported("A shader uniform of type '" + std::string(type) + "'.");
}

/**
 * A slot map read off a material: its keys in declaration order, a slot's
 * `current` read when asked.
 */
template <class Decls, class Decl, class Read>
[[nodiscard]] Value shader_current_slots(Engine& engine, MaterialHandle material,
                                         Decls ShaderMaterialMeta::* list, Decl decl, Read) {
    const ShaderMaterialMeta* meta = shader_declarations(engine, material);
    if (!meta)
        return Value();
    const Value slots = make_map();
    std::uint32_t index = 0;
    for (const auto& declared : meta->*list) {
        static const Shape& shape = Shape::literal({"decl"});
        const Value slot = make_object(shape, {decl(declared)});
        define_accessor(slot, "current",
                        Value(Function(js::make_closure(
                            std::tuple<WeakEngine, MaterialHandle, std::uint32_t>{
                                WeakEngine{engine}, material, index++},
                            [](auto& held, Value, Args) -> Value {
                                const auto current = Read{}(*std::get<0>(held), std::get<1>(held),
                                                            std::get<2>(held));
                                return current ? box_engine(*current) : Value(Null{});
                            }))),
                        Value());
        map_set(slots, Value(declared.name), slot);
    }
    return slots;
}
} // namespace detail

/** `material.uniformDecls`: each its name and type, and its default where it has one. */
[[nodiscard]] inline Value shader_uniform_decls_value(const Engine& engine,
                                                      MaterialHandle material) {
    return detail::shader_list(engine, material, &ShaderMaterialMeta::uniform_decls,
                               [&](const ShaderMaterialMeta::UniformDecl& declared) {
                                   return detail::shader_uniform_decl(engine, material, declared);
                               });
}
[[nodiscard]] inline Value shader_storage_buffer_decls_value(const Engine& engine,
                                                             MaterialHandle material) {
    return detail::shader_list(engine, material, &ShaderMaterialMeta::storage_buffer_decls,
                               &detail::shader_typed_decl<ShaderMaterialMeta::StorageDecl>);
}
[[nodiscard]] inline Value shader_sampler_decls_value(const Engine& engine,
                                                      MaterialHandle material) {
    return detail::shader_list(engine, material, &ShaderMaterialMeta::sampler_decls,
                               &detail::shader_sampler_decl);
}
[[nodiscard]] inline Value shader_attributes_value(const Engine& engine, MaterialHandle material) {
    return detail::shader_list(engine, material, &ShaderMaterialMeta::attributes,
                               [](const std::string& name) { return Value(name); });
}
[[nodiscard]] inline Value shader_vertex_source_value(const Engine& engine,
                                                      MaterialHandle material) {
    const ShaderMaterialMeta* meta = detail::shader_declarations(engine, material);
    return meta ? Value(meta->vertex_source) : Value();
}
[[nodiscard]] inline Value shader_fragment_source_value(const Engine& engine,
                                                        MaterialHandle material) {
    const ShaderMaterialMeta* meta = detail::shader_declarations(engine, material);
    return meta ? Value(meta->fragment_source) : Value();
}

/** `createShaderMaterial` over a declared uniform's run-time `defaultValue`; a nullish one is none. */
inline void initialize_shader_uniform(Engine& engine, MaterialHandle material,
                                      std::string_view name, const Value& value) {
    if (is_nullish(value))
        return;
    ShaderUniformDefault given;
    if (const double* number = value.get_if<double>()) {
        given.lanes.push_back(*number);
    } else {
        const auto* object = value.get_if<ObjectRef>();
        const auto* typed = object ? detail::typed_numbers_of((*object)->internal) : nullptr;
        given.form = typed && std::holds_alternative<js::F32Array>(*typed)
                         ? ShaderUniformDefault::Form::float32
                         : ShaderUniformDefault::Form::list;
        for (const double lane : number_list(value))
            given.lanes.push_back(lane);
    }
    bbl::initialize_shader_uniform(engine, material, name, std::move(given));
}

/** The callbacks of a fog's WGSL source, each read of the program's object as the fog calls it. */
[[nodiscard]] inline FogSourceCallbacks fog_source_callbacks(const Value& source) {
    if (is_nullish(source))
        return {};
    const auto run = [source](std::string_view name, Array<Value> arguments) {
        const Value member = get(source, name);
        return is_nullish(member) ? Value() : call(member, source, std::move(arguments));
    };
    return {
        .write_uniforms =
            [run](float* out, std::size_t count) {
                // The array the fog passes holds NaN where the program writes nothing.
                const js::TypedArray<float> values(count, std::numeric_limits<float>::quiet_NaN());
                static_cast<void>(run("writeUniforms", {typed_value(values)}));
                std::copy_n(values.data(), count, out);
            },
        .validate = [run] { static_cast<void>(run("validate", {})); },
        .is_empty = [run] { return truthy(run("isEmpty", {})); },
    };
}

/** The `radianceScale` of a fog's selected light or clustered lights, read at each frame. */
[[nodiscard]] inline std::function<double()> fog_radiance_scale(const Value& options) {
    return [options] {
        const Value scale = is_nullish(options) ? Value() : get(options, "radianceScale");
        return is_nullish(scale) ? 1.0 : to_number(scale);
    };
}

/** `material._uniformValues`: each declared uniform's slot, whose `value` is the material's own array. */
[[nodiscard]] inline Value shader_uniform_slots_value(Engine& engine, MaterialHandle material) {
    const ShaderMaterialMeta* meta = detail::shader_declarations(engine, material);
    if (!meta)
        return Value();
    const Value slots = make_map();
    static const Shape& shape = Shape::literal({"decl", "value"});
    for (const auto& declared : meta->uniform_decls)
        map_set(slots, Value(declared.name),
                make_object(shape, {detail::shader_uniform_decl(engine, material, declared),
                                    typed_value(shader_slot_uniform_value(
                                        engine, material, declared.name, declared.type,
                                        detail::shader_uniform_lanes(declared.type)))}));
    return slots;
}
[[nodiscard]] inline Value shader_texture_slots_value(Engine& engine, MaterialHandle material) {
    return detail::shader_current_slots(engine, material, &ShaderMaterialMeta::sampler_decls,
                                        &detail::shader_sampler_decl,
                                        [](Engine& owner, MaterialHandle held, std::uint32_t slot) {
                                            return shader_slot_texture(owner, held, slot);
                                        });
}
[[nodiscard]] inline Value shader_storage_buffer_slots_value(Engine& engine,
                                                             MaterialHandle material) {
    return detail::shader_current_slots(engine, material, &ShaderMaterialMeta::storage_buffer_decls,
                                        &detail::shader_typed_decl<ShaderMaterialMeta::StorageDecl>,
                                        [](Engine& owner, MaterialHandle held, std::uint32_t slot) {
                                            return shader_slot_storage_buffer(owner, held, slot);
                                        });
}

[[nodiscard]] inline Value shader_uniform_version_value(const Engine& engine,
                                                        MaterialHandle material) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    return record.shader_uniforms ? Value(shader_uniform_version(*record.shader_uniforms))
                                  : Value();
}
[[nodiscard]] inline Value shader_resource_version_value(const Engine& engine,
                                                         MaterialHandle material) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    return record.shader_material ? Value(static_cast<double>(shader_slot_version(
                                        engine, record, &MaterialRecord::shader_resource_version)))
                                  : Value();
}
/** `material._uboVersion`: a shader material's follows the uniform store that last versioned it. */
[[nodiscard]] inline Value material_ubo_version_value(const Engine& engine,
                                                      MaterialHandle material) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    if (!record.shader_uniforms)
        return Value(static_cast<double>(record.ubo_version));
    const ShaderUniformState& state = *record.shader_uniforms;
    return Value(state.source ? state.ubo_version + state.source->ubo_version : state.ubo_version);
}

/** A scene node's `children` read off its handle, each boxed, as a fresh array of the program's. */
[[nodiscard]] inline Value scene_node_children_value(Engine& engine, const SceneNodeHandle& node) {
    Array<Value> children;
    for (const SceneNodeHandle& child : scene_node_children(engine, node))
        children.push_back(box_engine(child));
    return Value(std::move(children));
}

namespace detail {

[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
scene_node_name(Engine& engine, const SceneNodeHandle& node);
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<bool> scene_node_has_key(bool mesh,
                                                                             std::string_view key);
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<Value>
scene_node_get(const EngineObject& object, std::string_view key);
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<bool> scene_node_has(const EngineObject& object,
                                                                         std::string_view key);
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<std::vector<std::string>>
scene_node_keys(const EngineObject& object);
BBLITE_IR_ENGINE_INLINE bool scene_node_set(const EngineObject& object, std::string_view key,
                                            const Value& value);
[[nodiscard]] BBLITE_IR_ENGINE_INLINE std::optional<EngineObject>
named_element(const EngineObject& object);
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
    explicit EngineObjectReadsScope(Engine& engine, StoredEngine* reset_slot = nullptr) noexcept
        : installed_(engine), previous_(std::exchange(detail::reads_engine(), installed_)),
          reset_slot_(reset_slot) {}
    EngineObjectReadsScope(const EngineObjectReadsScope&) = delete;
    EngineObjectReadsScope& operator=(const EngineObjectReadsScope&) = delete;
    ~EngineObjectReadsScope() {
        const bool stack_engine = reset_slot_ && !reset_slot_->owner();
        if (stack_engine)
            *reset_slot_ = {};
        if ((stack_engine || !installed_.live()) && detail::reads_engine() == installed_)
            detail::reads_engine() = previous_;
    }

private:
    WeakEngine installed_;
    WeakEngine previous_;
    StoredEngine* reset_slot_ = nullptr;
};

/**
 * Installs the engine's answers to the dynamic reads of the engine objects
 * the program holds as values (scene nodes, loaded lights, thin-instance
 * pools), where the program creates its engine; a node's children and lanes
 * are answered where the program generates the node helpers
 * (`BBLITE_SCENE_NODE_TRANSFORMS`). An element's URLs resolve against `document_url`. The
 * returned scope ends them with the engine's own.
 */
[[nodiscard]] inline EngineObjectReadsScope
install_engine_object_reads(Engine& engine, std::string (*document_url)() = nullptr,
                            StoredEngine* reset_slot = nullptr) {
    auto& reads = engine_object_reads();
    reads.document_url = document_url;
    reads.get = &detail::scene_node_get;
    reads.has = &detail::scene_node_has;
    reads.keys = &detail::scene_node_keys;
    reads.set = &detail::scene_node_set;
    reads.named = &detail::named_element;
    return EngineObjectReadsScope(engine, reset_slot);
}

/**
 * The object a record animation's `path` writes, by its identity (the mixer keys the property
 * by it): a dynamic object, or a native struct whatever box holds it.
 */
[[nodiscard]] inline PropertyAnimationIdentity
property_animation_owner(const Value& owner, std::string_view path, bool retain) {
    if (const auto* object = owner.get_if<ObjectRef>())
        return property_animation_identity(object->get(), *object, retain);
    if (const auto* object = owner.get_if<EngineObject>())
        return property_animation_identity(object->address(), *object, retain);
    throw std::runtime_error("Property animation path '" + std::string(path) +
                             "' requires an object owner.");
}

/** The document's boxed identity is also exposed by event targets and paths. */
[[nodiscard]] inline Value document_object(Engine& engine) {
    return box_engine(dom_target_value(engine, DomEventTarget::document()));
}

/** `event.composedPath()` as a JS Array of retained UI element handles and Document/Window targets. */
template <typename Event> [[nodiscard]] Value event_composed_path_value(const Event& event) {
    Array<Value> out;
#if BBLITE_HAS_DOM_INPUT
    for (const auto& target : dom_event_composed_path(event)) {
        const UiElementRef element = dom_target_retained_element(target);
        out.push_back(element.value != invalid_handle ? box_engine(element)
                                                      : event_target_value(target));
    }
#else
    static_cast<void>(event);
#endif
    return Value(std::move(out));
}

[[nodiscard]] inline Color4 color4_of(const Value& value) { return clear_color(value); }

/**
 * An AssetContainer the program holds as a value: a loaded one's asset, or an
 * object of its own (`{ entities, clearColor, camera, animationGroups }`).
 * The engine reads the object each time it is given one and keeps nothing of
 * it, as the pin does.
 */
class Container {
public:
    Container(Value value, const char* kind)
        : value_(std::move(value)), loaded_(engine_handle_if<AssetHandle>(value_)) {
        if (!loaded_ && !is_program_object(value_))
            throw js::NamedError("TypeError", type_of(value_) + " is not " + kind);
    }
    [[nodiscard]] const std::optional<AssetHandle>& loaded() const noexcept { return loaded_; }
    /** The loaded one's asset, for an operation of a loader's. */
    [[nodiscard]] operator AssetHandle() const {
        if (!loaded_)
            throw js::NamedError("TypeError", "a container the program made is not a loaded one");
        return *loaded_;
    }
    [[nodiscard]] js::WeakKey key() const { return weak_key_identity(value_); }
    [[nodiscard]] Value field(std::string_view name) const {
        PropertyCache cache;
        return get(value_, name, cache);
    }

private:
    Value value_;
    std::optional<AssetHandle> loaded_;
};

/** What a scene is given where only the run knows which entity it is: a container, a camera, a light or a node. */
struct SceneEntity {
    Value value;
};

namespace detail {
/** Has `visit` take a scene entity as what it is: a container, a camera, a light, or a scene node. */
template <typename Visit> void visit_entity(const Value& entity, const Visit& visit) {
    if (const auto loaded = engine_handle_if<AssetHandle>(entity)) {
        visit(*loaded);
        return;
    }
    if (const auto camera = engine_handle_if<CameraHandle>(entity)) {
        visit(*camera);
        return;
    }
#if BBLITE_SCENE_NODE_TRANSFORMS
    if (is_program_object(entity)) {
        visit(Container(entity, "a scene entity"));
        return;
    }
#endif
    const auto node = unbox_engine<SceneNodeHandle>(entity, "a scene entity");
    if (const auto* light = std::get_if<LightHandle>(&node))
        visit(*light);
    else
        visit(node);
}
} // namespace detail

#if BBLITE_SCENE_NODE_TRANSFORMS
namespace detail {
/** The hook each container the program made last gave a scene: the pin's `_beforeRenderHook`, on the container. */
struct ContainerHooks {
    js::WeakMap<js::Callback<void(double)>> of;
};

/** Has `visit` take each entity it holds now (`visit_entity`). */
template <typename Visit> void each_entity(const Container& container, const Visit& visit) {
    const Array<Value> entities = array_of(container.field("entities"));
    for (std::size_t index = 0; index < entities.size(); ++index)
        visit_entity(entities[index], visit);
}

/** Gives a record the clear colour, the camera and the animation groups the program's object holds now. */
inline void read_container(Engine& engine, const Container& container, AssetRecord& record) {
    const Value color = container.field("clearColor");
    record.has_clear_color = truthy(color);
    if (record.has_clear_color)
        record.clear_color = clear_color(color);
    const Value camera = container.field("camera");
    record.has_camera = truthy(camera);
    if (record.has_camera)
        record.camera = unbox_engine<CameraHandle>(camera, "a camera");
    const Value groups = container.field("animationGroups");
    if (is_nullish(groups))
        return;
    for (const Value& group : array_of(groups))
        record.animation_groups.push_back(
            unbox_engine<AnimationGroupHandle>(group, "an animation group"));
    // The pin's hook goes over the array the container held, as it is each frame.
    record.animation_tick = [&engine, groups](double delta_ms) {
        for (const Value& group : array_of(groups)) {
            const AnimationGroupRecord& clip =
                handle_at(engine.animation_groups,
                          unbox_engine<AnimationGroupHandle>(group, "an animation group"));
            const auto& tick = engine.assets.at(clip.asset).animation_tick_group;
            if (tick)
                tick(clip.clip, delta_ms, true);
        }
    };
}
} // namespace detail
#endif

/** `getContainerMeshes(container)` of a loaded container: its asset's. */
[[nodiscard]] inline js::Array<MeshHandle> asset_container_meshes(Engine& engine,
                                                                  AssetHandle asset) {
    return js::array_from_iterable<MeshHandle>(engine.assets.at(asset.value).meshes);
}

/** A loaded container's `entities` (`loaded_entities`), as the program's array. */
[[nodiscard]] inline Value asset_entities(Engine& engine, AssetHandle asset) {
    return engine_array(loaded_entities(engine, asset));
}

#if BBLITE_SCENE_NODE_TRANSFORMS
/** `getContainerMeshes(container)`, one the program made walked from its entities. */
[[nodiscard]] inline js::Array<MeshHandle> asset_container_meshes(Engine& engine,
                                                                  const Container& container) {
    if (container.loaded())
        return asset_container_meshes(engine, *container.loaded());
    js::Array<SceneNodeHandle> entities;
    detail::each_entity(container, [&]<typename Entity>(const Entity& entity) {
        // The pin walks each entity's `children`, which a container or a camera has none of.
        if constexpr (std::is_convertible_v<Entity, SceneNodeHandle> &&
                      !std::is_same_v<Entity, AssetHandle>)
            entities.push_back(SceneNodeHandle{entity});
    });
    return container_meshes(engine, entities);
}

[[nodiscard]] inline Value asset_entities(Engine& engine, const Container& container) {
    return container.loaded() ? asset_entities(engine, *container.loaded())
                              : container.field("entities");
}
#endif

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

/** A scene node's material: a mesh's, null while it has none, else undefined. */
[[nodiscard]] inline Value scene_node_material_value(Engine& engine, const SceneNodeHandle& node) {
    const auto* mesh = std::get_if<MeshHandle>(&node);
    return mesh ? box_engine(handle_at(engine.meshes, *mesh).material) : Value();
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

/** `material.plugins`: the list a value stored, undefined for none; one generation composed is not held. */
[[nodiscard]] inline Value material_plugins_value(const Engine& engine, MaterialHandle material) {
    if (material_plugin_signature(engine, material) != 0)
        throw Unsupported("Reading back a material's plugins is not supported natively.");
    const auto& stored = handle_at(engine.materials, material).uncomposed_plugins;
    return stored ? *stored : Value();
}

/** The list an append (`[...(material.plugins ?? []), plugin]`) grows, which its native attach holds. */
[[nodiscard]] inline Value appended_plugins_value(const Engine& engine, MaterialHandle material) {
    if (handle_at(engine.materials, material).uncomposed_plugins)
        throw Unsupported("Appending to a plugin list stored through a value is not "
                          "supported natively.");
    return Value();
}

/** Whether each read that the plugin fold `Fold` took a value for gave the run that value. */
template <std::size_t Fold> inline bool folded_reads_hold = true;

/** A read whose value generation composed a plugin's WGSL with, `folded`: the run's, compared with it. */
template <std::size_t Fold> [[nodiscard]] double folded_read(double value, double folded) {
    if (value != folded)
        folded_reads_hold<Fold> = false;
    return value;
}

/** Before the plugin list of `Fold` is attached: its WGSL holds the values the reads gave. */
template <std::size_t Fold> void check_folded_reads() {
    if (!folded_reads_hold<Fold>)
        throw std::runtime_error(
            "A material plugin's WGSL was composed for the window size and the camera "
            "fov the program was generated with; this run reads others.");
}

/** The last `count` elements of `list` moved after its first `before`. */
template <typename Element>
void place_last(std::vector<Element>& list, std::size_t count, std::size_t before) {
    std::rotate(list.begin() + static_cast<std::ptrdiff_t>(before),
                list.end() - static_cast<std::ptrdiff_t>(count), list.end());
}

/**
 * The textures a material plugin binds, added to `material` after its list's
 * attach (`set_material_plugins`): the plugin's `bindTextures(out)` called
 * once, as the pin calls it to build the bind group, each binding's texture
 * filling the sampler pair declared at its position. They follow the
 * material's, or the first `before` of them.
 */
inline void add_material_plugin_bound_textures(Engine& engine, MaterialHandle material,
                                               const Value& plugin,
                                               std::initializer_list<PluginSamplerNames> samplers,
                                               std::optional<std::size_t> before = {}) {
    const Value out = make_array({});
    MethodCache method;
    static_cast<void>(call_method(plugin, "bindTextures", method, Args{out}));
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
    if (before)
        place_last(handle_at(engine.materials, material).plugin_textures, samplers.size(), *before);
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
inline void add_material_plugin_writer(Engine& engine, MaterialHandle material, Value plugin,
                                       std::optional<std::size_t> before = {}) {
    add_material_plugin_uniform_writer(
        engine, material,
        MaterialRecord::PluginUniformWriter(PluginUniformWriter{std::move(plugin)}));
    if (before)
        place_last(*handle_at(engine.materials, material).plugin_uniform_writers, 1, *before);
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
    if (!is_program_object(canvas))
        return engine.canvas_pointer_dispatcher.lock();
    if (const auto found = proxy_pointer_dispatchers(engine).get(weak_key_identity(canvas)))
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
    if (!is_program_object(canvas))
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
    proxy_pointer_dispatchers(engine).set(weak_key_identity(canvas), dispatcher);
    return dispatcher;
}

/** A pointer drag's `_colliders`, as the program reads it: its `includes(mesh)`. */
[[nodiscard]] inline Value pointer_drag_colliders(Engine& engine, PointerDragHandle drag) {
    static const Shape& shape = Shape::literal({"includes"});
    const WeakEngine owner{engine};
    return make_object(
        shape, {native_function([owner, drag](Args arguments) {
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

#if BBLITE_SCENE_NODE_TRANSFORMS
/** scene-core.ts `addToScene`'s container arm, over a container the program holds. */
inline void add_to_scene(Scene& scene, const ir::Container& container) {
    if (container.loaded()) {
        add_to_scene(scene, *container.loaded());
        return;
    }
    AssetRecord record;
    attach_container(scene, record, [&] {
        ir::detail::each_entity(container,
                                [&](const auto& entity) { add_to_scene(scene, entity); });
        ir::detail::read_container(*scene.engine, container, record);
    });
    if (record.before_render_hook)
        engine_ir_table<ir::detail::ContainerHooks>(*scene.engine)
            .of.set(container.key(), record.before_render_hook);
}

/** scene-remove.ts `removeFromScene`'s container arm, over a container the program holds. */
inline void remove_from_scene(Scene& scene, const ir::Container& container) {
    if (container.loaded()) {
        remove_from_scene(scene, *container.loaded());
        return;
    }
    auto& hooks = engine_ir_table<ir::detail::ContainerHooks>(*scene.engine).of;
    AssetRecord record;
    detach_container(scene, record, [&] {
        ir::detail::each_entity(container,
                                [&](const auto& entity) { remove_from_scene(scene, entity); });
        ir::detail::read_container(*scene.engine, container, record);
        record.before_render_hook = hooks.get_owned(container.key());
    });
    hooks.erase(container.key());
}

inline void remove_from_scene(Scene& scene, const ir::SceneEntity& entity) {
    ir::detail::visit_entity(entity.value,
                             [&](const auto& each) { remove_from_scene(scene, each); });
}
#endif

inline void add_to_scene(Scene& scene, const ir::SceneEntity& entity) {
    ir::detail::visit_entity(entity.value, [&](const auto& each) { add_to_scene(scene, each); });
}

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

/** A fog volume option's three numbers. */
[[nodiscard]] inline Vec3 fog_volume_option_vec3(const ir::Value& v) {
    const auto lanes = ir::tuple_numbers(v, 3);
    return Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]),
                static_cast<float>(lanes[2])};
}

/** A custom fog volume's `bounds`, none where nullish. */
inline void set_fog_volume_options_bounds(FogVolumeOptions& o, const ir::Value& bounds) {
    o.has_bounds = !ir::is_nullish(bounds);
    if (!o.has_bounds)
        return;
    o.bounds_min = fog_volume_option_vec3(ir::get(bounds, "min"));
    o.bounds_max = fog_volume_option_vec3(ir::get(bounds, "max"));
}

/** Populate `FogVolumeOptions` from a dynamic/spread JS options object at runtime. */
inline void populate_fog_volume_options_from_value(FogVolumeOptions& o, const ir::Value& b) {
    if (ir::is_nullish(b))
        return;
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
        o.size = fog_volume_option_vec3(v);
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
    set_fog_volume_options_bounds(o, ir::get(b, "bounds"));
    if (const auto mask = ir::get(b, "densityMask"); !ir::is_nullish(mask)) {
        const auto tex = ir::get(mask, "texture");
        if (!ir::is_nullish(tex)) {
            o.density_mask_texture = ir::unbox_engine<StoredTexture>(tex, "a Texture3D");
            if (const auto til = ir::get(mask, "tiling"); !ir::is_nullish(til))
                o.density_mask_tiling = fog_volume_option_vec3(til);
            else
                o.density_mask_tiling = Vec3{1.0f, 1.0f, 1.0f};
            if (const auto off = ir::get(mask, "offset"); !ir::is_nullish(off))
                o.density_mask_offset = fog_volume_option_vec3(off);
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
    constexpr const auto& names = bbl::shared::kCameraLimitProperties;
    unsigned int present = 0;
    std::array<std::optional<double>, names.size()> values{};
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

namespace detail {
/** The program object held as a mesh's provider parent (`MeshRecord::provider_object`), or null. */
[[nodiscard]] inline const Value* mesh_provider_object(const MeshRecord& record) {
    return static_cast<const Value*>(record.provider_object.get());
}

[[nodiscard]] inline bool is_mesh_provider(const MeshRecord& record, const Value& parent) {
    const Value* held = mesh_provider_object(record);
    return held && *held == parent;
}

[[nodiscard]] inline std::function<std::array<float, 16>()>
mesh_world_matrix_reader(std::shared_ptr<const Value> parent) {
    return [provider = std::move(parent)]() -> std::array<float, 16> {
        PropertyCache wm_cache;
        const Value wm = get(*provider, "worldMatrix", wm_cache);
        if (const auto* typed = detail::typed_values(wm)) {
            std::array<float, 16> matrix{};
            for (std::size_t i = 0; i < 16; ++i)
                matrix[i] = static_cast<float>(
                    to_number(detail::typed_element(*typed, static_cast<double>(i))));
            return matrix;
        }
        std::array<float, 16> matrix{};
        for (std::size_t i = 0; i < 16; ++i)
            matrix[i] = static_cast<float>(to_number(element(wm, Value(static_cast<double>(i)))));
        return matrix;
    };
}

[[nodiscard]] inline std::function<double()>
mesh_world_matrix_version_reader(std::shared_ptr<const Value> parent) {
    return [provider = std::move(parent)]() -> double {
        PropertyCache ver_cache;
        return to_number(get(*provider, "worldMatrixVersion", ver_cache));
    };
}
} // namespace detail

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
    if (detail::is_mesh_provider(handle_at(engine.meshes, mesh), parent))
        return;
    const auto provider = std::make_shared<const Value>(parent);
    set_mesh_world_matrix_provider(engine, mesh, provider.get(),
                                   detail::mesh_world_matrix_reader(provider),
                                   detail::mesh_world_matrix_version_reader(provider));
    handle_at(engine.meshes, mesh).provider_object = provider;
}

/** `AudioContext.prototype` exposing `setSinkId` when native audio is enabled. */
[[nodiscard]] inline Value audio_context_prototype() {
#if BBLITE_HAS_AUDIO
    static const Shape& shape = Shape::literal({"setSinkId"});
    return make_object(
        shape,
        {Value(Function(js::make_closure(std::tuple<>{}, [](auto&, Value self, Args args) -> Value {
            if (const auto* obj = self.get_if<EngineObject>()) {
                if (const auto* ctx = obj->get_if<pal::AudioContextHandle>()) {
                    try {
                        pal::audio_set_sink_id(*ctx, to_string(argument(args, 0)));
                        return promise_resolve(Value());
                    } catch (...) {
                        return promise_reject(caught(std::current_exception()));
                    }
                }
            }
            return promise_resolve(Value());
        })))});
#else
    return make_literal();
#endif
}

/** `navigator.mediaDevices` exposing `enumerateDevices()` for native audio output devices. */
[[nodiscard]] inline Value navigator_media_devices() {
#if BBLITE_HAS_AUDIO
    static const Shape& device_shape = Shape::literal({"deviceId", "kind", "label", "groupId"});
    static const Shape& md_shape =
        Shape::literal({"enumerateDevices", "addEventListener", "removeEventListener"});
    const auto noop = Value(Function(
        js::make_closure(std::tuple<>{}, [](auto&, Value, Args) -> Value { return Value(); })));
    const auto enumerate =
        Value(Function(js::make_closure(std::tuple<>{}, [](auto&, Value, Args) -> Value {
            Array<Value> list;
            for (const auto& info : pal::audio_enumerate_output_devices()) {
                list.push_back(make_object(
                    device_shape, {Value(info.device_id), Value(std::string("audiooutput")),
                                   Value(info.label), Value(std::string{})}));
            }
            return promise_resolve(Value(std::move(list)));
        })));
    return make_object(md_shape, {enumerate, noop, noop});
#else
    return Value();
#endif
}

/** Whether `engine`, a realm's, runs the realm's frames: its own loop does else. */
[[nodiscard]] inline bool runs_frames(const Engine* engine) {
    return engine && !engine->stopped && engine->render_function;
}

/** A realm's `requestAnimationFrame(callback)`: the request's id. */
template <typename Realm = pal::WorkerRealm>
double request_engine_frame(Engine* engine, const Value& callback) {
    return runs_frames(engine) ? static_cast<double>(bbl::request_animation_frame(
                                     *engine, frame_callback(callback)))
                               : request_animation_frame<Realm>(callback);
}

/** `request_engine_frame` of a native closure. */
template <typename Realm = pal::WorkerRealm>
double request_engine_frame_callback(Engine* engine, js::Callback<void(double)> callback) {
    return runs_frames(engine)
               ? static_cast<double>(bbl::request_animation_frame(*engine, std::move(callback)))
               : request_animation_frame_callback<Realm>(std::move(callback));
}

/** A realm's `cancelAnimationFrame(id)`. */
inline void cancel_engine_frame(Engine* engine, double id) {
    if (runs_frames(engine))
        bbl::cancel_animation_frame(*engine, static_cast<std::size_t>(id));
    else
        cancel_animation_frame(Value(id));
}

} // namespace ir

} // namespace bbl

#if !BBLITE_SEPARATE_RUNTIME_UNITS
#include <bblite/detail/ir_engine_reads_impl.inl>
#endif
