#pragma once

#include <bblite/byte_hash.hpp>
#include <bblite/checked_handles.hpp>
#include <bblite/pal_audio_types.hpp>
#include <bblite/audio_types.hpp>
#include <bblite/pal_storage_buffer.hpp>
#include <bblite/thin_instance.hpp>

#include <bblite/js_callback.hpp>
#include <bblite/listener_lease.hpp>
#include <bblite/platform_event_listeners.hpp>
#include <bblite/scene_list.hpp>
#include <bblite/snapshot_list.hpp>
#include <bblite/rendering_contexts.hpp>
#include <bblite/dom_event_state.hpp>
#include <bblite/gpu_sampler.hpp>

#include <algorithm>
#include <any>
#include <array>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <deque>
#include <functional>
#include <initializer_list>
#include <list>
#include <map>
#include <limits>
#include <memory>
#include <new>
#include <optional>
#include <stdexcept>
#include <span>
#include <string>
#include <string_view>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>

namespace bbl::ir {
class Value;
}

namespace bbl {

struct Engine;
void flush_frame_gpu_retirements(Engine& engine);
void dispose_thin_instance_gpu(const std::shared_ptr<ThinInstancePoolData>& pool);
struct DomInput;
struct PlatformCustomEvent;
struct UiImageRequest;
struct UiMediaState;
struct ComputeStorageTextureRegistry;
struct UniformBufferRegistry;
struct ComputeTask;
struct MaterialPluginUniformState;
struct ShaderUniformState;
struct Scene;
struct ShaderUniformUploadState;
struct ShaderPacketSystemState;
using ShaderPacketSystemOwner = std::shared_ptr<std::shared_ptr<ShaderPacketSystemState>>;
/** The first OS language preference, with a hyphenated region when available. */
[[nodiscard]] std::string preferred_language();
[[nodiscard]] std::string native_platform();
[[nodiscard]] double logical_processor_count();
/** `navigator.maxTouchPoints`. */
[[nodiscard]] double max_touch_points();
[[nodiscard]] const void* native_navigator_identity();
[[nodiscard]] const void* native_performance_identity();
struct ShadowGeneratorRecord;
struct PropertyAnimationManagerRecord;

namespace pal {
class AudioSession;
class OffscreenRun;
struct OffscreenDevice;
class EventLoop;
struct ComputeTextureAllocation;
struct ComputeCommandEncoder;
struct GpuRetirementState;
struct GpuTaskTimingState;
struct ScreenshotCaptures;
class LoadedTexels;
} // namespace pal

namespace js {
template <typename T> class Array;
template <typename T> class TypedArray;
using F32Array = TypedArray<float>;
template <typename T> class Nullable;
template <typename K, typename V> class Map;
template <std::size_t N> class Tuple;
class U8Array;
class ArrayBuffer;
class BaseEventRef;
} // namespace js

inline constexpr float pi = 3.14159265358979323846f;
// Camera angles are JavaScript numbers upstream, so `Math.PI / 2` reaches
// `Math.cos` as a double and not as its float32 neighbour. The two differ
// enough to matter: `cos` of the double is 6.1e-17 and of the float
// -4.4e-8, which is a whole ulp band in the composed view matrix.
inline constexpr double pi_double = 3.14159265358979323846;
inline constexpr std::uint32_t invalid_handle = std::numeric_limits<std::uint32_t>::max();
inline constexpr std::uint32_t material_family_pbr = 1u << 0;
inline constexpr std::uint32_t material_family_standard = 1u << 1;
inline constexpr std::uint32_t material_family_shader = 1u << 2;

struct Vec3 {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;
};

// A position the pinned engine keeps as three JavaScript numbers -- the
// camera's, and a node's translation, which at large-world coordinates has
// to survive a float32 grid whose spacing is half a unit.
struct Vec3d {
    double x = 0.0;
    double y = 0.0;
    double z = 0.0;
};

// The other positional records generated units keep at JavaScript number
// precision: a node-particle system's 2D lanes and colour, a flow graph's
// vector sockets.
struct Vec2d {
    double x = 0.0;
    double y = 0.0;
};

struct Vec4d {
    double x = 0.0;
    double y = 0.0;
    double z = 0.0;
    double w = 0.0;
};

struct Color4d {
    double r = 0.0;
    double g = 0.0;
    double b = 0.0;
    double a = 0.0;
};

struct Vec2 {
    float x = 0.0f;
    float y = 0.0f;
};

struct Vec4 {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;
    float w = 0.0f;
};

struct Color3 {
    float r = 1.0f;
    float g = 1.0f;
    float b = 1.0f;
};

// Source light setters retain JavaScript numbers until the light UBO stores
// them. Existing float color producers keep their rounding on conversion.
struct Color3d {
    double r = 1.0;
    double g = 1.0;
    double b = 1.0;
    Color3d() = default;
    Color3d(double red, double green, double blue) : r(red), g(green), b(blue) {}
};

// A plain value, zero until written: every producer states all four lanes,
// and the pin's own `clearColor` default is the generated scene factory's.
struct Color4 {
    float r = 0.0f;
    float g = 0.0f;
    float b = 0.0f;
    float a = 0.0f;
};

struct EngineOptions {
    std::string title = "Babylon Lite Native";
    int width = 1280;
    int height = 720;
    /** Zero retains the generated default; source runtime choices store one or four. */
    std::uint32_t msaa_samples = 0;
    double max_device_pixel_ratio = std::numeric_limits<double>::infinity();
    /** `requiredLimits` the engine's `requestDevice` passes, by WebGPU limit name. */
    std::vector<std::pair<std::string, double>> required_limits{};
};

/** The modifier keys a keyboard, mouse or touch event reports. */
struct PlatformModifierKeys {
    bool shift_key = false;
    bool ctrl_key = false;
    bool alt_key = false;
    bool meta_key = false;
};

/** Browser-neutral keyboard data delivered by the platform event loop. */
struct PlatformKeyboardEvent : PlatformEventFlags, PlatformModifierKeys {
    std::string code{};
    std::string key{};
    bool repeat = false;
    /** Inside an input method composition (`Engine::text_composing` when the key arrived). */
    bool is_composing = false;
    /** `KeyboardEvent.location`: 0 standard, 1 and 2 a left and a right modifier, 3 the numeric keypad. */
    std::uint32_t location = 0;
};

/** A storage notification delivered to a different Window sharing the storage area. */
struct PlatformStorageEvent : PlatformEventFlags {
    std::optional<std::string> key{}, old_value{}, new_value{};
    std::string url{};
    bool has_storage_area = true;
};

/** The end of a CSS transition on a retained element. */
struct PlatformTransitionEvent : PlatformEventFlags {
    std::string property_name{};
};

/** Browser-neutral mouse data delivered by the platform event loop. */
enum class DomInputEventKind { Event, Mouse, Pointer, Input, Wheel };

struct PlatformMouseEvent : PlatformEventFlags, PlatformModifierKeys {
    double button = 0.0;
    double buttons = 0.0;
    double client_x = 0.0;
    double client_y = 0.0;
    double movement_x = 0.0;
    double movement_y = 0.0;
    double delta_x = 0.0;
    double delta_y = 0.0;
    /** UIEvent.detail: the click count on mousedown, mouseup, click and dblclick, else 0. */
    double detail = 0.0;
    std::string pointer_type = "mouse";
    double pointer_id = 1;
    bool is_primary = true;
    double screen_x = 0.0;
    double screen_y = 0.0;
    double pressure = 0.0;
    std::optional<std::string> input_data{};
    std::string input_type{};
    bool is_composing = false;
    DomInputEventKind payload_kind = DomInputEventKind::Pointer;

    [[nodiscard]] bool has_mouse_payload() const noexcept {
        return payload_kind == DomInputEventKind::Mouse ||
               payload_kind == DomInputEventKind::Pointer ||
               payload_kind == DomInputEventKind::Wheel;
    }
    [[nodiscard]] const PlatformMouseEvent& mouse_payload() const {
        if (!has_mouse_payload())
            throw std::runtime_error("The event does not have a mouse payload.");
        return *this;
    }
    [[nodiscard]] const PlatformMouseEvent& pointer_payload() const {
        if (payload_kind != DomInputEventKind::Pointer)
            throw std::runtime_error("The event does not have a pointer payload.");
        return *this;
    }
    [[nodiscard]] const PlatformMouseEvent& input_payload() const {
        if (payload_kind != DomInputEventKind::Input)
            throw std::runtime_error("The event does not have an input payload.");
        return *this;
    }
};

/**
 * Stable identity for one node in the scene-created, browser-neutral UI IR.
 * The handle is declared outside the UI feature guard because a materialized
 * module may hold an empty `std::optional<UiElementHandle>` (a browser-only
 * `let element: HTMLCanvasElement | null = null` whose writers the bake
 * erased) in a scene that never reaches the UI runtime; only the UI records
 * below need the feature.
 */
struct UiElementHandle {
    constexpr UiElementHandle() = default;
    constexpr UiElementHandle(std::uint32_t slot, std::uint32_t slot_generation)
        : value(slot), generation(slot_generation) {}
    std::uint32_t value = invalid_handle;
    /** The slot's `UiElementRecord::generation` when the element was created. */
    std::uint32_t generation = 0;
    [[nodiscard]] constexpr bool operator==(const UiElementHandle&) const = default;
};

/**
 * An element as the program and the retained tree hold it: every reference
 * shares the element's lease, and its record is reclaimed once none is left
 * (`UiElementLease`). The handle alone names the element without keeping it,
 * and crosses threads; a lease stays on the realm's thread. `ui_element_ref`
 * makes a reference of a handle.
 */
struct UiElementRef : UiElementHandle {
    UiElementRef() = default;
    /** Without a lease: a display's copy of a tree, whose realm keeps its elements. */
    explicit UiElementRef(UiElementHandle element) : UiElementHandle(element) {}
    UiElementRef(UiElementHandle element, std::shared_ptr<const UiElementLease> element_lease)
        : UiElementHandle(element), lease(std::move(element_lease)) {}
    std::shared_ptr<const UiElementLease> lease;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(lease); }
};
/** An element's key in a weak collection (`ir::EngineObject`): its lease, none without one. */
[[nodiscard]] inline std::optional<std::weak_ptr<const void>>
engine_object_weak_identity(const UiElementRef& element) {
    if (!element.lease)
        return std::nullopt;
    return element.lease;
}

/** Opaque URL token for one engine-owned Blob payload. */
struct ObjectUrlHandle {
    std::uint32_t slot = invalid_handle;
    std::uint32_t generation = 0;

    [[nodiscard]] bool operator==(const ObjectUrlHandle&) const = default;
};

struct BrowserFileRecord;

/** Shared handle to one immutable file snapshot returned by the host dialog. */
class BrowserFileHandle {
public:
    BrowserFileHandle() = default;
    explicit BrowserFileHandle(std::shared_ptr<BrowserFileRecord> record)
        : record_(std::move(record)) {}

    explicit operator bool() const noexcept { return static_cast<bool>(record_); }
    [[nodiscard]] BrowserFileRecord* get() const noexcept { return record_.get(); }
    [[nodiscard]] bool unique() const noexcept { return record_.use_count() == 1; }

    [[nodiscard]] friend bool operator==(const BrowserFileHandle&,
                                         const BrowserFileHandle&) = default;

private:
    std::shared_ptr<BrowserFileRecord> record_;
};

/** A drop count and its first file, the FileList index the compiler admits. */
struct DroppedFiles {
    std::size_t count = 0;
    std::vector<std::uint8_t> bytes;
    std::string name;
    double last_modified = 0;
};

/** A file drag over the window: dragenter, dragover, dragleave or drop. */
struct PlatformDragEvent : PlatformEventFlags {
    double client_x = 0.0;
    double client_y = 0.0;
    /** The drop's files; empty while dragging, as a browser withholds them before the drop. */
    std::shared_ptr<const DroppedFiles> files{};
    /** The File the drop's first file became in the owning realm, made on first read. */
    mutable BrowserFileHandle first_file{};
    /** Dragover cancellation crosses the Window realm mailbox back to the display. */
    std::shared_ptr<std::atomic<bool>> acceptance{};
};

/**
 * Last computed retained-layout box. The DOMRect uses the transformed border box;
 * client, offset and scroll dimensions are layout metrics, before transforms.
 */
struct UiClientRect {
    double left = 0.0;
    double top = 0.0;
    double width = 0.0;
    double height = 0.0;
    double offset_width = 0.0;
    double offset_height = 0.0;
    double scroll_left = 0.0;
    double scroll_top = 0.0;
    /** The element's effective CSS zoom, which client rectangles include. */
    double zoom = 1.0;
    /** Width and height of the element's content including its overflow (scrollWidth/scrollHeight). */
    double scroll_width = 0.0;
    double scroll_height = 0.0;
    double bounding_width = offset_width;
    double bounding_height = offset_height;
    [[nodiscard]] bool operator==(const UiClientRect&) const = default;
    /** Convert the whole box from layout pixels to CSS pixels. */
    [[nodiscard]] UiClientRect scaled(double scale) const {
        return {left * scale,           top * scale,           width * scale,
                height * scale,         offset_width * scale,  offset_height * scale,
                scroll_left * scale,    scroll_top * scale,    zoom,
                scroll_width * scale,   scroll_height * scale, bounding_width * scale,
                bounding_height * scale};
    }
    /** Extents as offset, client and scroll reads report them: without the zoom. */
    [[nodiscard]] UiClientRect unzoomed() const {
        return {left,
                top,
                width / zoom,
                height / zoom,
                offset_width / zoom,
                offset_height / zoom,
                scroll_left / zoom,
                scroll_top / zoom,
                1.0,
                scroll_width / zoom,
                scroll_height / zoom,
                bounding_width,
                bounding_height};
    }
};

/** An element's content box, in layout pixels. */
struct UiContentBox {
    double left = 0.0;
    double top = 0.0;
    double width = 0.0;
    double height = 0.0;
    // For SVG, left/top are the projected origin and these are its CSS basis vectors.
    // Width and height remain local lengths for the viewBox mapping.
    float a = 1, b = 0, c = 0, d = 1;
    [[nodiscard]] UiContentBox scaled(double scale) const {
        return {left * scale, top * scale, width * scale, height * scale, a, b, c, d};
    }
    [[nodiscard]] bool operator==(const UiContentBox&) const = default;
};

/** The computed style values an element's last layout serialized; empty when not rendered. */
struct UiComputedStyle {
    /** Focus eligibility needs the whole display chain, not just this element's CSS display. */
    bool visible_in_tree = false;
    std::string display;
    std::string opacity;
    std::string transform;
    std::string visibility;
    std::string z_index;
    std::string box_sizing;
    /** Used padding and border widths, top, right, bottom, left, in the layout's pixels. */
    std::array<double, 4> padding{};
    std::array<double, 4> border_width{};
    /** The computed (specified, var()-substituted) values of the custom properties read, by name. */
    std::vector<std::pair<std::string, std::string>> custom_properties;
    [[nodiscard]] bool operator==(const UiComputedStyle&) const = default;
};

/** An Element.scrollIntoView request; the projection applies each sequence once, in order. */
struct UiScrollIntoView {
    enum class Alignment : std::uint8_t { Start, Center, End, Nearest };
    Alignment block = Alignment::Start;
    Alignment inline_axis = Alignment::Nearest;
    bool smooth = false;
    bool nearest_container = false;
    static Alignment alignment(std::string_view value);
    void set_behavior(std::string_view value);
    void set_container(std::string_view value);
};

/** A call the projection answers at one control, once per revision. */
struct UiControlRequest {
    UiElementHandle element{};
    std::uint64_t revision = 0;
    bool operator==(const UiControlRequest&) const = default;
    void ask(UiElementHandle control) {
        element = control;
        ++revision;
    }
};

/** The latest request of each kind. */
struct UiControlRequests {
    /** The control whose text select() selects. */
    UiControlRequest text_selection;
    /** The color input whose picker a click opens. */
    UiControlRequest color_picker;
    bool operator==(const UiControlRequests&) const = default;
    void forget(UiElementHandle control) {
        for (auto* request : {&text_selection, &color_picker})
            if (request->element == control)
                request->element = {};
    }
};

/** A scrollLeft/scrollTop write in CSS pixels; the projection clamps it to the scroll range. */
struct UiScrollOffset {
    bool left = false;
    double value = 0.0;
};

/** Scroll requests the projection applies once each, in call order. */
using UiScrollRequest = std::variant<UiScrollIntoView, UiScrollOffset>;

struct MeshHandle {
    std::uint32_t value = invalid_handle;
    /**
     * The slot's `MeshRecord::generation` when this handle was issued. A
     * retired record's slot is reused by a later mesh under the next
     * generation, so a handle kept past its mesh's disposal no longer
     * names the slot's occupant (`mesh_handle_current`).
     */
    std::uint32_t generation = 0;

    // A handle is an id, so comparing ids is exactly the object
    // identity JavaScript compares meshes by.
    [[nodiscard]] bool operator==(const MeshHandle&) const = default;
};

/** Slots whose last lease ended; generations keep reused slots distinct. */
using ReleasedRecords = std::vector<std::pair<std::uint32_t, std::uint32_t>>;
using ReleasedMeshNames = ReleasedRecords;
using ReleasedTransformNodes = ReleasedRecords;
using ReleasedUiElements = ReleasedRecords;

struct MeshLeaseTable;
struct TransformNodeLeaseTable;
using MeshNameLease = RecordLease<MeshLeaseTable>;
using TransformNodeLease = RecordLease<TransformNodeLeaseTable>;

/**
 * An engine table's name for a mesh. The pin's tables hold the Mesh object,
 * so a mesh `removeFromScene` disposed stays reachable through them and they
 * keep reading its last state: a shadow generator's caster fit its bounds
 * and world, a physics body its pose, a gizmo its attached node. Every
 * table that reads a mesh this way holds a share of one lease per record
 * (`name_mesh`); a retired record keeps its slot while any share is left,
 * and the lease's end queues the slot for `reclaim_mesh_names`.
 */
using MeshName = std::shared_ptr<const MeshNameLease>;

struct MaterialHandle {
    /** `mesh.material` is null, whatever its type says, until one is assigned (`bbl::ir::box_engine`). */
    static constexpr bool absent_null = true;
    std::uint32_t value = invalid_handle;
    std::uint32_t generation = 0;

    [[nodiscard]] bool operator==(const MaterialHandle&) const = default;
};

/** One GPU-readable byte buffer created by the shader-material API. */
struct StorageBufferHandle {
    std::uint32_t value = invalid_handle;
    std::weak_ptr<Engine> engine{};
    std::uint32_t generation = 0;
    /** The pin's own `byteLength` field, which outlives the allocation. */
    double byte_length = 0;
    [[nodiscard]] bool operator==(const StorageBufferHandle& other) const {
        return value == other.value && generation == other.generation &&
               !engine.owner_before(other.engine) && !other.engine.owner_before(engine);
    }
};

/** A browser Gamepad identity backed by one SDL joystick instance. */
struct GamepadHandle {
    std::uint32_t instance_id = invalid_handle;
    std::uint32_t index = invalid_handle;

    [[nodiscard]] bool operator==(const GamepadHandle&) const = default;
};

/** A button in the browser standard-mapping order for one gamepad. */
struct GamepadButtonHandle {
    GamepadHandle gamepad{};
    std::uint32_t index = invalid_handle;

    [[nodiscard]] bool operator==(const GamepadButtonHandle&) const = default;
};

/** A gamepad the Window announces as connected or disconnected. */
struct GamepadConnection {
    GamepadHandle gamepad{};
    bool connected = false;
};

struct PlatformGamepadState;

struct LightHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const LightHandle&) const = default;
};

struct CameraHandle {
    std::uint32_t value = invalid_handle;

    [[nodiscard]] bool operator==(const CameraHandle&) const = default;
};

struct TransformNodeHandle {
    std::uint32_t value = invalid_handle;
    /** The slot's `TransformNodeRecord::generation` when the node was created. */
    std::uint32_t generation = 0;
    /**
     * What keeps the node's record: every copy of a node's handle, in the
     * program or in an engine table, shares its lease, and the record is
     * reclaimed once none is left (`TransformNodeLease`).
     */
    std::shared_ptr<const TransformNodeLease> lease{};

    // The same identity a MeshHandle carries, for the same reason: the
    // parent setter's child registry looks a node up by the id it is.
    [[nodiscard]] bool operator==(const TransformNodeHandle& other) const noexcept {
        return value == other.value && generation == other.generation;
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(lease); }
};

/**
 * One entry in a TransformNode's public traversal list.
 *
 * SceneNode.children is one ordered list upstream: mesh and transform-node
 * entries may interleave, and addToScene observes that exact order.
 */
using TransformNodeChild = std::variant<MeshHandle, TransformNodeHandle>;

struct AssetHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const AssetHandle&) const = default;
};

/** The concrete native representations admitted by SceneNode (meshes, transform nodes, asset roots, and lights). */
using SceneNodeHandle = std::variant<MeshHandle, TransformNodeHandle, AssetHandle, LightHandle>;

struct HierarchyInstancePoolHandle {
    std::uint32_t value = invalid_handle;
};

struct AnimationGroupHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const AnimationGroupHandle&) const = default;
};

struct RenderTargetHandle {
    std::uint32_t value = invalid_handle;
    std::uint32_t generation = 0;
    [[nodiscard]] bool operator==(const RenderTargetHandle&) const = default;
};

struct TaskHandle {
    std::uint32_t value = invalid_handle;
    std::uint32_t generation = 0;
    [[nodiscard]] bool operator==(const TaskHandle&) const = default;
};

struct CubeTextureHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const CubeTextureHandle&) const = default;
};

struct DepthPyramidHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const DepthPyramidHandle&) const = default;
};

enum class LightKind {
    directional,
    hemispheric,
    point,
    spot,
    // src/light/rect-area-light.ts: a single-sided rectangle emitting along
    // its local -Z.
    rect_area,
};

struct ShadowGeneratorHandle {
    std::uint32_t value = invalid_handle;
};

struct VolumetricFogHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const VolumetricFogHandle&) const = default;
};

struct LightCookieHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const LightCookieHandle&) const = default;
};

enum class VolumetricFogDepthMappingKind : std::uint8_t {
    linear = 0,
    log = 1,
    power = 2,
};

/** The callbacks of a fog's WGSL source (a density, a colour or emission field), none where it names none. */
struct FogSourceCallbacks {
    /** Fills the source's uniforms, which hold NaN before. */
    std::function<void(float*, std::size_t)> write_uniforms{};
    std::function<void()> validate{};
    /** Prepares the view's density and answers whether it has none. */
    std::function<bool()> is_empty{};
};

struct VolumetricFogOptions {
    std::uint32_t program_id = 0;
    double density = 0.0;
    double height = 0.0;
    double height_falloff = 0.0;
    double max_density = 1.0;
    Color3d albedo{1.0, 1.0, 1.0};
    Color3d ambient_radiance{0.1, 0.1, 0.1};
    std::optional<LightHandle> sun{};
    double sun_radiance_scale = 1.0;
    bool shadows_enabled = true;
    double anisotropy = 0.0;
    double max_distance = 100.0;
    double tile_size = 16.0;
    double depth_slices = 64.0;
    VolumetricFogDepthMappingKind depth_mapping_kind = VolumetricFogDepthMappingKind::power;
    double depth_mapping_exponent = 2.0;
    double depth_mapping_offset = 0.0;
    bool ray_distance_sampling = false;
    bool temporal_reprojection = false;
    double temporal_history_weight = 0.9;
    std::uint32_t density_uniform_float_count = 0;
    FogSourceCallbacks density_callbacks{};
};

struct FogVolumeHandle {
    std::uint32_t value = invalid_handle;
};

struct SceneState;

struct VolumetricFogLightEntry {
    LightHandle light{};
    /** The program's multiplier as it is now, 1 where it gives none. */
    std::function<double()> radiance_scale{};
    /** The fog's own sun, scaled by `sun_radiance_scale`. */
    bool follows_sun = false;
    bool has_explicit_shadows = false;
    bool shadows = false;
    bool falloff_physical = false;
    /** What the light was when the fog took it. */
    LightKind kind = LightKind::directional;
    ShadowGeneratorHandle shadow{};
};

enum class VolumetricFogMediumTermKind {
    color_field,
    environment_ambient,
    emission_field,
};

struct VolumetricFogRecord {
    std::uint32_t program_id = 0;
    std::weak_ptr<SceneState> scene{};
    bool enabled = true;
    bool disposed = false;
    double density = 0.0;
    double height = 0.0;
    double height_falloff = 0.0;
    double max_density = 1.0;
    Color3d albedo{1.0, 1.0, 1.0};
    Color3d ambient_radiance{0.1, 0.1, 0.1};
    std::optional<LightHandle> sun{};
    double sun_radiance_scale = 1.0;
    bool shadows_enabled = true;
    double anisotropy = 0.0;
    double max_distance = 100.0;
    double tile_size = 16.0;
    double depth_slices = 64.0;
    VolumetricFogDepthMappingKind depth_mapping_kind = VolumetricFogDepthMappingKind::power;
    double depth_mapping_exponent = 2.0;
    double depth_mapping_offset = 0.0;
    bool ray_distance_sampling = false;
    bool temporal_reprojection = false;
    /** The two above as the fog was made with, which its programs hold. */
    bool installed_ray_distance_sampling = false;
    bool installed_temporal_reprojection = false;
    double temporal_history_weight = 0.9;
    std::uint32_t density_uniform_float_count = 0;
    FogSourceCallbacks density_callbacks{};
    bool color_field_enabled = false;
    std::uint32_t color_field_uniform_float_count = 0;
    FogSourceCallbacks color_field_callbacks{};
    bool emission_field_enabled = false;
    std::uint32_t emission_field_uniform_float_count = 0;
    FogSourceCallbacks emission_field_callbacks{};
    bool shadow_controls_enabled = false;
    double shadow_darkening = 0.0;
    double shadow_hardness = 0.0;
    double shadowed_ray_intensity = 1.0;
    ShadowGeneratorHandle shadow_controls_generator{};
    bool environment_ambient_enabled = false;
    double environment_ambient_intensity = 1.0;
    bool far_field_enabled = false;
    double far_field_max_opacity = 1.0;
    double far_field_sky_distance = std::numeric_limits<double>::infinity();
    bool self_shadow_enabled = false;
    double self_shadow_resolution = 64.0;
    double self_shadow_extent = 40.0;
    double self_shadow_strength = 1.0;
    bool self_shadow_surfaces = false;
    bool volumes_enabled = false;
    std::vector<FogVolumeHandle> volumes;
    std::uint32_t volume_uniform_vectors = 0;
    std::uint32_t volume_mask_count = 0;
    /** The injection reads `selected_lights`: the program's selection, or the fog's sun an extension took. */
    bool lighting_installed = false;
    std::vector<VolumetricFogLightEntry> selected_lights;
    /** The installed light is stored without its phase, applied at integration. */
    bool lighting_phase_free = false;
    bool clustered_lights_enabled = false;
    /** The program's multiplier as it is now, 1 where it gives none. */
    std::function<double()> clustered_radiance_scale{};
    bool clustered_falloff_standard = false;
    std::size_t clustered_point_count = 0;
    std::size_t clustered_spot_count = 0;
    bool transparency_enabled = false;
    std::uint32_t pre_render_frames = 0;
    std::vector<VolumetricFogMediumTermKind> medium_term_order;

    void record_medium_term(VolumetricFogMediumTermKind kind) {
        if (std::ranges::find(medium_term_order, kind) != medium_term_order.end())
            throw std::runtime_error("#1161");
        medium_term_order.push_back(kind);
    }

    [[nodiscard]] bool has_medium_terms() const noexcept {
        return color_field_enabled || emission_field_enabled || environment_ambient_enabled;
    }

    /** The installed lighting is one directional light, which is the fog's sun. */
    [[nodiscard]] bool sole_sun() const noexcept {
        return selected_lights.size() == 1 && selected_lights[0].kind == LightKind::directional;
    }

    /** Whether the volume holds light without its phase, applied at integration. */
    [[nodiscard]] bool phase_free() const noexcept {
        return lighting_installed ? lighting_phase_free : temporal_reprojection;
    }

    [[nodiscard]] double cluster_scale() const {
        return clustered_radiance_scale ? clustered_radiance_scale() : 1.0;
    }
};

struct SpriteAtlasHandle {
    std::uint32_t value = invalid_handle;
};

struct Sprite2DLayerHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const Sprite2DLayerHandle&) const = default;
};

/** The CPU answer returned by the pin's pure 2D sprite hit test. */
struct Sprite2DPickResult {
    Sprite2DLayerHandle layer{};
    std::uint32_t sprite_index = 0;
    double u = 0.0;
    double v = 0.0;
};

struct SpriteRendererHandle {
    std::uint32_t value = invalid_handle;
};

struct SpriteRenderTextureHandle {
    std::uint32_t value = invalid_handle;
};

struct BillboardSystemHandle {
    std::uint32_t value = invalid_handle;
    [[nodiscard]] bool operator==(const BillboardSystemHandle&) const = default;
};

/**
 * One skeleton the opt-in bone-control chunk built, one per glTF skin
 * instance (`AssetContainer.skeletons`).
 */
struct SkeletonHandle {
    std::uint32_t value = invalid_handle;
};

/** One joint of a skeleton, addressed by name through `getBoneByName`. */
struct BoneHandle {
    std::uint32_t value = invalid_handle;
};

/**
 * One skeleton a scene built with `createSkeleton`, distinct from the
 * loader-built `SkeletonHandle` above: see `SceneSkeletonRecord`.
 */
struct SceneSkeletonHandle {
    std::uint32_t value = invalid_handle;
};

/** The rgba32float texels of a GPU texture the program made from its own floats. */
struct GpuTextureTexels {
    std::vector<float> rgba;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
};

/**
 * The identity of a GPU texture: the device generation it was created
 * under and the allocation ordinal `publish_gpu_texture_identity` hands
 * out. An ordinal rather than the object's address, so the shared record
 * carries no foreign handle and a recycled address cannot alias an older
 * texture. Generated readers compare identities and test `object` for
 * zero, which no published identity carries. A texture the program made
 * from its own floats (a VAT bake's) also carries those texels, which is
 * what binding it samples.
 */
struct GpuTextureIdentity {
    std::uint64_t generation = 0;
    std::uint64_t object = 0;
    std::shared_ptr<const GpuTextureTexels> texels;
    friend bool operator==(const GpuTextureIdentity&, const GpuTextureIdentity&) = default;
};

/**
 * The GPU texture an attachment holds, as a `.texture` read sees it: one
 * identity per allocation the backend makes (`allocation`, the ordinal it
 * writes as it allocates), the first one the attachment's own from its
 * creation, so only a reallocation (a resize, a lost device) gives a new
 * object, as the pin's replaced `GPUTexture` is one
 * (`published_attachment`).
 */
struct PublishedAttachment {
    GpuTextureIdentity texture{};
    std::uint64_t allocation = 0;
};

/** The texels behind a program-made texture; any other texture's are the backend's alone. */
inline const GpuTextureTexels& gpu_texture_texels(const GpuTextureIdentity& texture) {
    if (!texture.texels)
        throw std::runtime_error(
            "Only a texture the program made from its own data exposes its size natively.");
    return *texture.texels;
}

/** One baked vertex-animation texture (`VatBakeResult`). */
struct VatBake {
    std::uint32_t value = invalid_handle;
};

/**
 * The playback handle `attachVat` returns.
 *
 * Upstream it is a closure bundle over the `VatData` it attached; here it
 * holds that data, so `play`/`update`/`setInstances` are writers over the
 * one object rather than three captured lambdas.
 */
struct VatData;
struct VatHandle {
    /** The playback state it attached, which clones of the mesh share. */
    std::shared_ptr<VatData> vat;

    /** Each `attachVat` makes one object of one state. */
    [[nodiscard]] const void* identity() const noexcept { return vat.get(); }
    [[nodiscard]] bool operator==(const VatHandle&) const = default;
};

/**
 * Where one clip landed in the baked texture: its first row, its frame
 * count, and its native frame rate.
 *
 * The three numbers are the pin's own `VatClip` members, which scene code
 * reads and does arithmetic on -- so they are JavaScript numbers here, the
 * same convention every other scene-visible numeric field takes.
 */
struct VatClipRow {
    std::string name;
    double from_row = 0.0;
    double frame_count = 0.0;
    double fps = 60.0;
};

/**
 * A baked VAT: `frame_count` rows of `bone_count * 4` rgba32float texels,
 * the same per-row layout the live bone palette uses, so row N reproduces
 * the live pose at frame N to full float precision.
 */
struct VatBakeRecord {
    std::uint32_t bone_count = 0;
    std::uint32_t frame_count = 0;
    /** `texture`: the baked texels; bakes of bit-equal payloads share one, as the pin's upload does. */
    GpuTextureIdentity texture;
    std::vector<VatClipRow> clips;
    /** `boneOrigins` / `boneMatrices`: bone index -> its per-frame capture, when prepared with one. */
    js::Nullable<js::Dictionary<double, js::F32Array>> bone_origins, bone_matrices;
};

/**
 * One `PreparedVatBakeResult` as `createVatBakeResults` reads it: the
 * clips in property order, the captures as the program holds them. The
 * counts default to NaN, which is how an absent record reads.
 */
struct PreparedVatPayload {
    double bone_count = std::numeric_limits<double>::quiet_NaN();
    double frame_count = std::numeric_limits<double>::quiet_NaN();
    js::F32Array data;
    std::vector<VatClipRow> clips;
    js::Nullable<js::Dictionary<double, js::F32Array>> bone_origins, bone_matrices;
};

/**
 * `mesh.vat`: which bake this mesh reads and where in it.
 *
 * `settings` is the pin's own 32-byte vertex-visible block --
 * `params = (fromRow, toRow, frameOffset, fps)` then
 * `clock = (elapsedSeconds, 0, 0, 0)`. The versions are what each backend
 * re-uploads on; the instance params are two texels per instance (clip A
 * then clip B), the dual-clip layout the single instanced variant reads.
 */
struct VatData {
    std::uint32_t bake = invalid_handle;
    std::array<float, 8> settings{};
    std::uint64_t settings_version = 1;
    double time = 0.0;
    std::vector<float> instance_params;
    std::uint32_t instance_texels = 0;
    std::uint64_t instance_version = 0;
    /** `setVatInstanceStorage`: the published dual-clip params buffer, or none. */
    std::optional<StorageBufferHandle> instance_storage;
};

struct BillboardSpriteHandle {
    BillboardSystemHandle system{};
    std::uint32_t id = invalid_handle;

    /** IDs are never reused within a system, including after removal or clear. */
    [[nodiscard]] std::pair<std::uint32_t, std::uint32_t> identity() const noexcept {
        return {system.value, id};
    }
    [[nodiscard]] bool operator==(const BillboardSpriteHandle& other) const noexcept {
        return identity() == other.identity();
    }
};

/** Which sprite family a frame animation drives. */
#include <bblite/runtime/sprite-animation.hpp>

struct EffectWrapperHandle {
    std::uint32_t value = invalid_handle;
};

struct EffectRendererHandle {
    std::uint32_t value = invalid_handle;
};

struct SplatMeshHandle {
    std::uint32_t value = invalid_handle;

    [[nodiscard]] bool operator==(const SplatMeshHandle&) const = default;
};

struct ClusteredLightContainerHandle {
    std::uint32_t value = invalid_handle;
};

/** A stable slot in one container's point or spot list. */
struct ClusteredLightHandle {
    std::uint32_t value = invalid_handle;
    ClusteredLightContainerHandle container{};
    bool spot = false;

    [[nodiscard]] auto identity() const noexcept {
        return std::pair{container.value, std::pair{spot, value}};
    }
    [[nodiscard]] bool operator==(const ClusteredLightHandle& other) const noexcept {
        return identity() == other.identity();
    }
};

struct GpuPickerHandle {
    std::uint32_t value = invalid_handle;
};

/**
 * The gizmo family's handles.
 *
 * `createUtilityLayer` builds a SECOND SceneContext over the same engine
 * and registers it after the main one, which is what makes both backends
 * record it as a swapchain overlay layer. The two display gizmos are
 * records rather than plain locals because their per-frame follow reads
 * live state the scene keeps mutating.
 */
struct UtilityLayerHandle {
    std::uint32_t value = invalid_handle;
};

struct CameraGizmoHandle {
    std::uint32_t value = invalid_handle;
};

struct LightGizmoHandle {
    std::uint32_t value = invalid_handle;
};

/**
 * The four EDITING widgets share one handle and one record.
 *
 * Upstream gives each its own module because each builds different
 * geometry and applies a different drag; what the record holds is the
 * same for all four -- the layer, the root the follow drives, the one
 * material the built meshes carry, and the attached node. The generation
 * side keeps them apart, so an axis-drag handle cannot reach a rotation
 * gizmo's attach call.
 */
struct EditGizmoHandle {
    std::uint32_t value = invalid_handle;
};

/** The pointer interaction owned by one editing gizmo. */
struct PointerDragHandle {
    std::uint32_t value = invalid_handle;

    // PointerDrag is an upstream object. Its native handle is the stable
    // engine-owned identity used by strict equality in editor hover state.
    [[nodiscard]] bool operator==(const PointerDragHandle&) const = default;
};

/**
 * A composite gizmo: the sub-widget handles the pinned composite holds.
 *
 * `gizmo/composite-gizmos.ts` models `PositionGizmo`, `RotationGizmo` and
 * `ScaleGizmo` as records of already-built sub-gizmos and nothing else --
 * their `attachedNode` mirror is written and never read back -- so this is
 * that list. `local_coordinate_count` is how many of the leading entries
 * the composite's own `set<X>GizmoLocalCoordinates` fans out over: every
 * one for position and rotation, and every axis handle but the trailing
 * central uniform one for scale, which BJS keeps world-aligned. Six slots
 * because the widest composite is the position gizmo's three arrows plus
 * its three optional planar handles.
 */
struct CompositeGizmoHandle {
    std::array<EditGizmoHandle, 6> parts{};
    std::uint32_t part_count = 0;
    std::uint32_t local_coordinate_count = 0;
};

/**
 * The bounding-box gizmo, whose record the per-frame layout mutates.
 *
 * It is its own handle rather than an editing widget's because it holds a
 * cage of meshes rather than one root, and because its attach target is a
 * transform node rather than a mesh.
 */
struct BoundingBoxGizmoHandle {
    std::uint32_t value = invalid_handle;
};

/**
 * Which collection a pick resolved into.
 *
 * Upstream `PickingInfo.pickedMesh` is one object reference whatever was
 * hit, because a mesh and a Gaussian cloud are both SceneNodes there. This
 * port keeps them in separate collections, so the identity is the pair --
 * and the name, which is all the reached slice reads, is resolved once at
 * pick time rather than re-derived at every read.
 */
#include <bblite/runtime/picking-records.hpp>

/**
 * The picker's own state. The GPU resources it owns live with the renderer
 * -- only the renderer knows how to make them -- so this record carries the
 * scene it picks in and the slot the backend keeps its resources under.
 */
struct SceneState;
struct TextRenderableState;
struct GpuObject;
struct GpuDevice;
struct GpuCommandEncoder;
struct GpuExternalRenderable;
struct GpuRenderTargetSignature;
struct TextLayerState;
struct TextSurface;
struct TextRendererState;
using TextRenderer = std::shared_ptr<TextRendererState>;
struct TextDataState;
struct NodeInputState;
using NodeInputHandle = std::shared_ptr<NodeInputState>;
struct NodeMaterialInputsState;
struct NodeMaterialGroupState;
struct GpuPickerRecord {
    std::weak_ptr<SceneState> scene;
    bool disposed = false;
    /**
     * The pin's `_detailedPicking`, which `enableDetailedPicking` arms and
     * every later `pickAsync` on this picker reads. It selects a different
     * pinned PIPELINE MODULE upstream, and here a different pipeline and a
     * third attachment, so it belongs to the picker rather than the call.
     */
    bool detailed = false;
};

/** An object a program holds, whose numbers an engine record reads where they are. */
struct ProgramNumbers {
    ProgramNumbers() = default;
    ProgramNumbers(const ProgramNumbers&) = delete;
    ProgramNumbers& operator=(const ProgramNumbers&) = delete;
    virtual ~ProgramNumbers() = default;
    [[nodiscard]] virtual double read(std::size_t lane) const = 0;
    virtual void write(std::size_t lane, double value) = 0;
};

/**
 * The numbers of an object an engine record keeps: its own lanes until the
 * program gives it an object or reads it whole, then that object's.
 */
template <std::size_t count> class SharedLanes {
public:
    SharedLanes() = default;
    template <typename... Lanes>
        requires(sizeof...(Lanes) == count && (std::is_same_v<Lanes, double> && ...))
    SharedLanes(Lanes... lanes) : lanes_{lanes...} {}
    explicit SharedLanes(std::shared_ptr<ProgramNumbers> program) : program_(std::move(program)) {}
    [[nodiscard]] double operator[](std::size_t lane) const {
        return program_ ? program_->read(lane) : lanes_[lane];
    }
    [[nodiscard]] std::array<double, count> lanes() const {
        std::array<double, count> read{};
        for (std::size_t lane = 0; lane < count; ++lane)
            read[lane] = (*this)[lane];
        return read;
    }
    void set(std::size_t lane, double value) {
        if (program_)
            program_->write(lane, value);
        else
            lanes_[lane] = value;
    }
    [[nodiscard]] const std::shared_ptr<ProgramNumbers>& program() const noexcept {
        return program_;
    }

private:
    std::array<double, count> lanes_{};
    std::shared_ptr<ProgramNumbers> program_;
};
/** A `[number, number, number]` a clustered light keeps. */
using ClusteredVector = SharedLanes<3>;

/** The `{ r, g, b, a }` a scene or a container keeps as its `clearColor`. */
class ClearColor : public SharedLanes<4> {
public:
    using SharedLanes::SharedLanes;
    ClearColor(const Color4& color)
        : SharedLanes(static_cast<double>(color.r), static_cast<double>(color.g),
                      static_cast<double>(color.b), static_cast<double>(color.a)) {}
    [[nodiscard]] operator Color4() const {
        const auto [r, g, b, a] = lanes();
        return {static_cast<float>(r), static_cast<float>(g), static_cast<float>(b),
                static_cast<float>(a)};
    }
};

/**
 * One light in a clustered container: the pin's `ClusteredPointLight`, and
 * the direction and cone its `ClusteredSpotLight` adds. The factories
 * resolve every option, so the members carry no defaults of their own.
 */
struct ClusteredLight {
    ClusteredVector position{};
    ClusteredVector diffuse{};
    double range = 0.0;
    double intensity = 0.0;
    /** Spot only; a point light leaves the cone unset. */
    ClusteredVector direction{};
    double angle = 0.0;
};

/**
 * One `writeDataTexture` the last refresh made: the region of the payload it
 * covers and its row layout, as the pin's own `queue.writeTexture` states
 * them, and a count that moves with every write.
 */
struct ClusteredTextureWrite {
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint32_t bytes_per_row = 0;
    std::uint32_t rows_per_image = 0;
    std::uint64_t version = 0;
};

/** The pin's refresh closure state, generated beside the refresh (clustered_light.hpp). */
struct ClusteredRefreshState;

/**
 * A clustered light field: a large point/spot set binned into screen tiles
 * and depth slices so a PBR fragment can shade hundreds of lights.
 *
 * The sizing fields below are baked when the container is added -- the pin
 * fixes both the light capacity and the point-versus-spot stride there, and
 * its own refresh throws rather than growing either.
 */
struct ClusteredLightContainer {
    double horizontal_tiles = 0.0;
    double vertical_tiles = 0.0;
    double z_slices = 0.0;
    /** The pin's two light lists, each in creation order. */
    std::vector<ClusteredLight> point_lights{};
    std::vector<ClusteredLight> spot_lights{};
    /** `_spotSupport`: installed by the first spot light. */
    bool has_spots = false;
    /** `_version`: bumped by every light the factories add. */
    double version = 0.0;

    std::uint32_t tile_count_x = 1;
    std::uint32_t tile_count_y = 1;
    std::uint32_t slice_count = 1;
    std::uint32_t data_texture_width = 1;
    std::uint32_t light_texels = 1;
    std::uint32_t mask_texels = 1;
    /** The rows each payload occupies, so no backend derives an extent. */
    std::uint32_t light_rows = 1;
    std::uint32_t slice_rows = 1;
    std::uint32_t mask_rows = 1;

    /** The three data-texture payloads and the params block. */
    std::vector<float> light_data{};
    std::vector<std::uint32_t> slice_data{};
    std::vector<std::uint32_t> mask_data{};
    /** Six u32 lanes and two f32 ones: the pin's ArrayBuffer(32), both ways. */
    std::array<std::uint32_t, 8> params{};

    /**
     * The pin's GPU writes, as the backend uploads them: each data texture's
     * last `writeDataTexture`, and a count of the params block's
     * `writeBuffer`s (its creation's initial write among them).
     */
    ClusteredTextureWrite light_write{};
    ClusteredTextureWrite slice_write{};
    ClusteredTextureWrite mask_write{};
    std::uint64_t params_write = 0;

    /**
     * The scene's updater: the locals `buildClusteredLightGpuState`'s
     * refresh closes over, installed once the build returned.
     */
    std::shared_ptr<ClusteredRefreshState> refresh{};
};

enum class CameraKind {
    arc_rotate,
    free,
    // src/camera/geospatial-camera.ts: a camera that orbits a spherical
    // planet centred at the world origin. Its eye is derived state like the
    // free camera's -- the pin's own `position` -- rather than composed from
    // alpha/beta/radius the way an ArcRotate's is.
    geospatial,
};

/**
 * src/light/area-light-ltc.ts decodeAreaLightLtc: the LTC1 and LTC2 tables,
 * square rgba16float images of raw half-float words in texel order -- what
 * the pin's `queue.writeTexture` uploads. Their extent and row pitch are the
 * pin's own, written by the generated `enable_rect_area_lights`.
 */
struct AreaLightLtcTables {
    std::uint32_t size = 0;
    std::uint32_t row_bytes = 0;
    std::vector<std::uint8_t> ltc1;
    std::vector<std::uint8_t> ltc2;
};

/**
 * src/light/process-area-light-texture.ts processAreaLightTexture's result:
 * a square rgba8unorm image and its whole mip chain, packaged by generation
 * at `path` (`for_each_area_light_image_level` reads its layout), which the
 * backend uploading it reads and drops. Each call is a distinct image, as
 * each pinned call allocates its own texture. An image with no path is a
 * texture the processor did not produce (`unprocessed_area_light_image`).
 */
struct AreaLightImage {
    std::uint32_t size = 0;
    std::uint32_t levels = 0;
    std::string path;
};

/**
 * src/light/area-light-emission.ts prepareAreaLightEmission's scene
 * snapshot: one array layer per distinct image among the packed lights, in
 * first-use order, and per packed light slot its layer plus one (zero for
 * solid emission), padded to whole vec4<u32> rows.
 */
struct AreaLightEmission {
    std::vector<std::shared_ptr<const AreaLightImage>> layers;
    std::vector<std::uint32_t> slots;
};

enum class MaterialAlphaMode {
    opaque,
    mask,
    blend,
};

/**
 * The record lane a property clip animates.
 *
 * Upstream a path is any dotted string, resolved by
 * `resolvePropertyBinding` against the object the group was bound to: the
 * walk ends on an owner and a final property name, and the writer stores
 * either the whole value or the one component the path named. So a lane is
 * what the port enumerates and a component is carried beside it — the same
 * split the pin makes, rather than one enumerator per spelled path.
 */
enum class GeometryTextureType {
    irradiance,
    world_position,
    local_position,
    reflectivity,
    view_depth,
    normalized_view_depth,
    screenspace_depth,
    view_normal,
    world_normal,
    albedo,
    linear_velocity,
    environment_specular,
};

enum class GeometryTextureFormat {
    automatic,
    r16_float,
};

struct GeometryTextureDescription {
    GeometryTextureType type = GeometryTextureType::irradiance;
    GeometryTextureFormat format = GeometryTextureFormat::automatic;
};

/**
 * `NormalizedViewport` (src/camera/camera.ts): the fraction of a render
 * target something draws into, with `y` measured from the BOTTOM the way
 * Babylon measures it. One type for every reader, because upstream has one:
 * `resolveCameraViewport` takes `camera?.viewport ?? FULL_VIEWPORT`, and
 * `FULL_VIEWPORT` is this.
 *
 * Doubles for the reason every camera scalar is one -- the pin holds them as
 * JavaScript numbers, and every reader divides or multiplies them before any
 * float32 store or pixel rounding.
 */
struct NormalizedViewport {
    double x = 0.0;
    double y = 0.0;
    double width = 1.0;
    double height = 1.0;
};

/**
 * The pixels a normalized viewport covers on a given target.
 *
 * Which pixels is the pin's question and each frame-graph task answers it its
 * own way -- a copy task rounds its far edges down, a post-process pass rounds
 * them up -- so only the rectangle is shared, never the rounding.
 */
struct PixelViewport {
    std::int32_t x = 0;
    std::int32_t y = 0;
    std::int32_t width = 0;
    std::int32_t height = 0;
    bool operator==(const PixelViewport&) const = default;
};

/**
 * The page's layout viewport within its window (`pal::update_engine_canvas_metrics` lays it out
 * before callbacks): the safe rectangle under `viewport-fit=auto`, the whole window under
 * `cover`. `pixels` places paint in the `drawable_width` x `drawable_height` drawable it was laid
 * out for; the window coordinates place platform input, which SDL reports in them;
 * `inset_*` are the window's unsafe edges in CSS px, which env() reports under `cover`. Empty
 * until the platform first lays the page out.
 */
struct PageViewport {
    PixelViewport pixels{};
    std::int32_t drawable_width = 0, drawable_height = 0;
    double window_x = 0, window_y = 0, window_width = 0, window_height = 0;
    double inset_top = 0, inset_right = 0, inset_bottom = 0, inset_left = 0;
    [[nodiscard]] bool laid_out() const { return pixels.width > 0 && pixels.height > 0; }
    /** Whether the page spans its whole window, as it does wherever the window has no insets. */
    [[nodiscard]] bool whole_window() const {
        return pixels == PixelViewport{0, 0, drawable_width, drawable_height};
    }
    bool operator==(const PageViewport&) const = default;
};

/**
 * A texture format, as the classes this port's two backends both express.
 *
 * Each backend only translates the class to its API's format constant, so a
 * record naming one says the same thing to both. The geometry attachments
 * choose theirs by lane (`pbr-geometry-output-shader.ts`): reflectivity and
 * albedo pack into rgba8, VIEW_DEPTH keeps full float precision, the
 * normalized and screenspace depths take r16 -- as does any attachment whose
 * description asks for it -- and every other lane is rgba16. A post-process
 * composite names its own instead: the circle-of-confusion map is r16. The
 * screen-space effects name theirs too: a contact-shadow producer writes
 * `r8unorm` occlusion and its temporal history keeps `rg16float`, value in
 * `.r` and view distance in `.g` (`screen-space-temporal.ts`).
 */
enum class TextureFormatClass {
    rgba8_unorm,
    r8_unorm,
    r16_float,
    rg16_float,
    r32_float,
    rgba16_float,
};

/**
 * How a target sized as a fraction of another rounds that fraction.
 *
 * A post-process composite's intermediate takes the pin's
 * `max(1, floor(extent * ratio))`; a screen-space effect's owned targets take
 * `computeScreenSpaceScaledSize`, which rounds to nearest. Both are the pin's
 * own arithmetic, so the record names which one and the backend calls the
 * generated rule rather than restating either.
 */
enum class ScaleRounding {
    floor,
    round,
};

using SurfaceRenderTargetSizeResolver = std::array<double, 2> (*)(double, double, double);

enum class DepthTextureFormat {
    depth24_plus_stencil8,
    depth16_unorm,
    depth24_plus,
    depth32_float,
};

enum class DepthCompare;

struct RenderTargetOptions {
    std::uint32_t samples = 1;
    bool has_color = true;
    bool has_depth = false;
    bool sampled_depth = false;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    /**
     * A target sized as a fraction of another, rather than in pixels or by the
     * canvas. A post-process composite owns its intermediates and sizes each
     * from its source every time the graph is built, so a window resize moves
     * them with it. `scale_source` must already exist: the composite creates
     * its own intermediates after the source it scales from.
     */
    RenderTargetHandle scale_source{};
    double width_ratio = 1.0;
    double height_ratio = 1.0;
    /** The colour format, when the target does not take the surface's. */
    TextureFormatClass format = TextureFormatClass::rgba8_unorm;
    bool has_format = false;
    /** See `RenderTargetRecord::shadow_map`. */
    bool shadow_map = false;
    /** See `RenderTargetRecord::depth_layers`. */
    std::uint32_t depth_layers = 1;
    /** See `RenderTargetRecord::scale_rounding`. */
    ScaleRounding scale_rounding = ScaleRounding::floor;
    SurfaceRenderTargetSizeResolver resolve_surface_size = nullptr;
    DepthTextureFormat depth_format = DepthTextureFormat::depth24_plus_stencil8;
    std::optional<DepthCompare> depth_compare{};
    /** Full mip chain on the single-sample color attachment (`createMipMappedRenderTarget`). */
    bool mipmapped = false;
};

/** `options`, their depth attachment one the target's texture samples. */
[[nodiscard]] inline RenderTargetOptions sampling_depth(RenderTargetOptions options) {
    options.sampled_depth = true;
    return options;
}

/** `sampling_depth` of the options where they have a single-sample depth attachment. */
[[nodiscard]] inline RenderTargetOptions sampling_single_sample_depth(RenderTargetOptions options) {
    options.sampled_depth = options.has_depth && options.samples == 1u;
    return options;
}

enum class TextureFilter {
    nearest,
    linear,
};

enum class TextureMipmapMode {
    nearest,
    linear,
};

enum class TextureAddressMode {
    repeat,
    clamp,
    mirror,
};

struct TextureSamplerState {
    TextureFilter min_filter = TextureFilter::linear;
    TextureFilter mag_filter = TextureFilter::linear;
    TextureMipmapMode mipmap_mode = TextureMipmapMode::linear;
    TextureAddressMode address_u = TextureAddressMode::repeat;
    TextureAddressMode address_v = TextureAddressMode::repeat;
    float max_anisotropy = 1.0f;
    float max_lod = 1000.0f;
    /** WebGPU's `addressModeW` default; a 3D texture's sampler names its own. */
    TextureAddressMode address_w = TextureAddressMode::clamp;
    bool operator==(const TextureSamplerState&) const = default;
};

enum class RenderTextureSource {
    render_target,
    geometry,
    geometry_output,
    /** A geometry task's own depth attachment, aliased by the pin's eager
     *  wrapper target: a later pass binds and loads it rather than owning it. */
    geometry_depth,
    /** A render task's transmission grab of its opaque colour (`enableRenderTaskTransmission`). */
    transmission_color,
    /** The same grab's single-sample `r32float` depth snapshot (`grabDepth`). */
    transmission_depth,
    /**
     * A texture a task publishes (`outputTexture`, a `createSsaoTask` task's
     * AO visibility), resolved by the owner its kind registers with each
     * backend (`TaskOutputOwners`).
     */
    task_output,
};

struct RenderTextureRef {
    RenderTextureSource source = RenderTextureSource::render_target;
    RenderTargetHandle target{};
    TaskHandle task{};
    GeometryTextureType geometry_type = GeometryTextureType::irradiance;
    /** Explicit depth facade of a color/depth render target. */
    bool depth_only = false;
    /**
     * Set for a Texture2D record over the target's colour view
     * (`render_target_attachment_view`): the record's own sampler, and that
     * `GpuSampler`'s object. Unset for the target's own facade, which samples
     * through the target's sampler.
     */
    std::optional<TextureSamplerState> record_sampler{};
    std::uint64_t record_sampler_object = 0;
    /** One texture is one reference: a program value held in a dynamic place keeps its identity. */
    [[nodiscard]] bool operator==(const RenderTextureRef&) const = default;
};

/** `enableRenderTaskTransmission`'s raw-mode settings, stored on the render task. */
struct RenderTaskTransmission {
    /** The pin's square grab extent (`createRenderTaskTransmission`). */
    std::uint32_t grab_size = 0;
    /** Each option the pin's `applyTransmissionOptions` sets only when given. */
    std::optional<double> copy_count;
    std::optional<bool> generate_mipmaps;
    std::optional<double> mip_level_count;
    std::optional<bool> grab_depth;
};

/** A render task's `SceneColorGrab`: its texture reads resolve live. */
struct TransmissionGrab {
    TaskHandle task{};
    [[nodiscard]] bool operator==(const TransmissionGrab&) const = default;
};

struct RenderTaskOptions {
    std::string name{};
    RenderTargetHandle target{};
    /**
     * `clrColor`, absent when the task named none: the pass then clears to
     * its scene's live `clearColor`, read at execution
     * (`att.clearValue = cfg.clrColor ?? sc.clearColor`, render-task-base.ts).
     */
    std::optional<ClearColor> clear_color{};
    bool clear = false;
    CameraHandle camera{};
    bool has_camera = false;
    bool canvas_size = false;
    bool auto_mirror = true;
    /**
     * This is the compiler-owned default scene pass. Unlike an arbitrary
     * render task, it must retain the scene renderer's non-mesh stages
     * (skyboxes before the mirrored draw lists and ground after them).
     */
    bool scene_stages = false;
    /**
     * A depth attachment owned by another task, bound instead of the target's
     * own — `geometry_depth` when the scene named one, and the default
     * `render_target` when it did not. The pin marks such a target eager, so
     * the pass loads the depth already in it and neither builds nor disposes
     * it.
     */
    RenderTextureRef depth{};
    /**
     * A single-sample target the colour attachment resolves into at
     * end-of-pass, so an MSAA render can feed a post-process that needs a
     * single-sample source without a separate resolve pass. Only read when
     * the task's own target is multisampled, which is the pin's rule.
     */
    RenderTargetHandle resolve_target{};
    /**
     * The generator this pass renders the shadow map for.
     *
     * The pin builds a `RenderTask` per PCF generator and installs the
     * light-space matrices on a camera facade whose caches it pins
     * (`updateShadowCameraBase`), so the pass reads them straight back
     * instead of composing a perspective from a camera record. There is no
     * such facade here: the task names its generator and the frame builds
     * the pass's scene block from that generator's own biased
     * view-projection.
     */
    ShadowGeneratorHandle shadow_generator{};
    /**
     * Which layer of the target's depth attachment this pass writes.
     *
     * Zero for every pass but a cascaded shadow generator's, whose casters
     * are drawn once per cascade into one layer each of the generator's
     * `depth32float` array. It also selects which fitted cascade's matrices
     * the pass renders through.
     */
    std::uint32_t depth_layer = 0;
    bool depth_clear = true;
    bool shared_target = false;
    /**
     * A cached CSM generator's static caster pass, which renders into the
     * cache texture's layer; the dynamic pass of the same cascade renders
     * into the map over the copied cache (`depth_clear` false).
     */
    bool shadow_cache_static = false;
    /**
     * `enableVolumetricFog` installed its post-opaque phase directly on this
     * custom `"scene"` task (retargeted to a linear HDR color target).
     */
    bool volumetric_fog_after_opaque = false;
    /**
     * `splitLinearSceneTasks` split this task into opaque, after-opaque, and
     * transparent frame-graph tasks so intermediate tasks run between them.
     */
    bool split_linear_opaque = false;
};

/** The effective depth RT (`config.depth ?? config.rt`) for a pass not borrowing geometry depth. */
inline RenderTargetHandle render_task_depth_target(const RenderTaskOptions& render) {
    return render.depth.target.value != invalid_handle ? render.depth.target : render.target;
}

struct RenderTaskMesh {
    MeshHandle mesh{};
    MaterialHandle material{};
    bool follows_material = false;
    // The installed mesh-feature encoders' bits the entry's binding resolved
    // (`resolvePendingTaskMeshes`), unset until the task resolves it.
    mutable std::optional<std::uint32_t> mesh_feature_extra{};
    mutable ShaderPacketSystemOwner shader_packet{};
    mutable ThinMaterialBindingOwner thin_binding{};
};

struct GeometryTaaSample {
    bool active = false;
    std::uint64_t frame = 0;
    TaskHandle taa{};
    double x = 0.0;
    double y = 0.0;
};

struct GeometryTaskOptions {
    std::string name;
    std::uint32_t shader_index = 0;
    std::uint32_t samples = 1;
    std::vector<GeometryTextureDescription> attachments;
    RenderTargetHandle target{};
    bool clear_target = false;
    Color4 target_clear_color{};
    /** `enableGeometryVelocity`'s contract: present once enabled, its previous-depth flag. */
    std::optional<bool> velocity_previous_depth;
    /** `_applyTaaGeometryProjection`'s per-frame TAA sample (`geometry._taaSample`). */
    GeometryTaaSample taa_sample{};
    /** Optional explicit mesh list (`GeometryRendererTaskConfig.meshes`); absent renders all scene meshes. */
    std::optional<std::vector<MeshHandle>> meshes;
};

struct CopyTaskOptions {
    std::string name;
    RenderTextureRef source{};
    RenderTargetHandle target{};
    RenderTargetHandle resolve_target{};
    bool has_viewport = false;
    NormalizedViewport viewport{};
    /** `ownsTargetTexture`: the task's `dispose` releases `target`. */
    bool owns_target = false;
};

/**
 * WebGPU's blend factors and operations, as this runtime's own enumerators,
 * and a blend state: its components' factors, then their operations.
 * Generated code names these (the post-process alpha modes) and so does every
 * blending pipeline in both backends, which is why they sit with the records
 * rather than in a PAL header.
 */
enum class BlendFactor {
    zero,
    one,
    src_alpha,
    one_minus_src_alpha,
    dst,
    dst_alpha,
    one_minus_dst_alpha,
};

enum class BlendOperation {
    add,
    subtract,
    reverse_subtract,
    min,
    max,
};

struct BlendFactors {
    BlendFactor src_color = BlendFactor::one;
    BlendFactor dst_color = BlendFactor::one;
    BlendFactor src_alpha = BlendFactor::one;
    BlendFactor dst_alpha = BlendFactor::one;
    BlendOperation color_operation = BlendOperation::add;
    BlendOperation alpha_operation = BlendOperation::add;
};

enum class PostProcessSampling {
    nearest,
    linear,
};

/**
 * A fullscreen pass that samples one texture and writes another.
 *
 * Every post-process effect Babylon Lite ships is this pass with a different
 * composed stage, so the record carries the pass and the effect's parameter
 * vector rather than one struct per effect. `shader_index` selects both the
 * deployed stage pair and the generated uniform writer; passes are numbered in
 * the order generation reached them, a composite's own passes included.
 */
struct PostProcessPassOptions {
    std::string name;
    std::uint32_t shader_index = 0;
    RenderTextureRef source{};
    /** The target the caller named, or an invalid handle for none. */
    RenderTargetHandle target{};
    PostProcessSampling sampling = PostProcessSampling::linear;
    /** The pin's `PostProcessAlphaMode`: 0, 1, 2 or 7. */
    std::uint32_t alpha_mode = 0;
    bool has_viewport = false;
    NormalizedViewport viewport{};
    bool clear = true;
    /** The views the effect binds after the source, in its own order. */
    std::vector<RenderTextureRef> extra_textures;
    /** Read by the effects whose uniforms carry the camera planes. */
    CameraHandle camera{};
    /** The effect's own `params`, in the order its writer reads them. */
    std::vector<double> params;
    /** Resolved at creation: the caller's target, or the pass's own. */
    RenderTargetHandle output_target{};
    /** Set by `updateUniforms`, cleared when a backend rewrites the block. */
    bool uniforms_dirty = true;
    /** Custom post-process uniform callback (`createCustomPostProcessTask`). */
    std::function<void(std::span<float>)> custom_write_uniforms{};
    std::size_t custom_uniform_floats = 0;
};

/** Retained scalar state for the pinned TAA execute/record lifecycle. */
struct TaaPostProcessState {
    double factor;
    bool disable_on_camera_move;
    bool first_update;
    double last_camera_version;
    double halton_index;
    const void* last_camera = nullptr;
    std::vector<float> halton{};
    std::array<float, 16> jitter_scratch{};
    /** Diagnostic completed executions across GPU resource rebuilds. */
    std::uint64_t execution_count = 0;
};

/**
 * The task the scene added, and the passes it records.
 *
 * A plain effect records one. A composite -- depth of field -- records the
 * chain its own factory built, over intermediate targets it owns, and the
 * caller still sees one task: one `addTask`, one `updateUniforms`, one output.
 * So the task holds a list and the single-pass case is a list of one, rather
 * than the composites being a second kind of task beside this one.
 */
struct PostProcessTaskOptions {
    std::string name;
    std::vector<PostProcessPassOptions> passes;
    /** The facade's output, independent of the order its passes execute. */
    std::uint32_t output_pass = 0;
    RenderTargetHandle output_target{};
    std::vector<TaskHandle> source_tasks{};
    std::shared_ptr<TaaPostProcessState> taa{};
    /** The targets a composite's factory created between its passes. */
    std::vector<RenderTargetHandle> intermediates{};
};

/**
 * What a composite reads from the scene.
 *
 * Everything else about it -- how many passes, over which intermediates, at
 * which sizes -- was settled at generation by running the pin's own factory,
 * so the generated `create_composite_post_process_task_N` carries the chain
 * and takes only this.
 *
 * The source is a render target rather than any render texture because the
 * composite sizes its own intermediates from it; the pin refuses a source
 * without a format for the same reason.
 */
struct PostProcessCompositeInputs {
    std::string name;
    RenderTargetHandle source{};
    /** The composite's own config textures, in its descriptor's order. */
    std::vector<RenderTextureRef> extra_textures;
    /** The target the caller named, or an invalid handle for none. */
    RenderTargetHandle target{};
    CameraHandle camera{};
    /** Source render tasks, in the composite descriptor's declared order. */
    std::vector<TaskHandle> source_tasks{};
};

/**
 * An `EffectRenderTask`: the same draw, into a target the caller owns.
 *
 * The clear state carries no default here, and neither do its two siblings
 * below: the pin's `clear !== false` and `clearColor ?? opaque black` are
 * asserted at generation and emitted explicitly at every call site, so a
 * default in this file would be a fourth statement of a pinned value that
 * nothing exercises and nothing checks.
 */
struct EffectTaskOptions {
    std::string name;
    EffectWrapperHandle effect{};
    RenderTargetHandle target{};
    bool clear = false;
    Color4 clear_color{};
};

/** Which of the pin's screen-space effects a task runs. */
enum class ScreenSpaceEffectKind {
    contact_shadows,
    global_illumination,
    ambient_occlusion,
};

/**
 * The pin's `lightDirection`, which the contact-shadow task keeps by
 * reference and normalizes every frame. A scene that passed a light's own
 * `direction` reads that record live; one that passed a literal keeps the
 * value.
 */
struct ScreenSpaceLightDirection {
    LightHandle light{};
    Vec3d value{};
};

/**
 * The closure state one screen-space task carries between frames: the
 * pin's `execute` locals (`firstFrame`, `lastEnabled`, `accumulatedSamples`,
 * `phaseIndex`, ...) and the temporal owner's previous matrices. Written
 * only by the generated frame function lowered from those bodies.
 */
struct ScreenSpaceTemporalState {
    bool first_frame = true;
    bool pending_reallocation = false;
    /**
     * The pin's `lastEnabled` starts `undefined`, which every read treats
     * as false (`if (lastEnabled)`, `!lastEnabled`), so false is its value.
     */
    bool last_enabled = false;
    /**
     * The pin's `lastResetVersion` starts `undefined`, and `resetVersion
     * !== undefined` is true -- an empty optional compares unequal to any
     * number the same way.
     */
    std::optional<double> last_reset_version;
    double accumulated_samples = 1.0;
    double phase_index = 0.0;
    bool prev_inv_view_proj_null = false;
    std::array<float, 16> prev_view_proj{};
    std::array<float, 16> prev_view{};
    /** The `_depthTexture` / `_colorTexture` identities the pin remembers. */
    std::uint32_t last_depth_allocation = 0;
    std::uint32_t last_color_allocation = 0;
    /** The owned targets' identities the pin's `record` compared sizes by. */
    std::uint32_t seen_intermediate_allocation = 0;
    std::uint32_t seen_stable_allocation = 0;
    std::uint32_t seen_history_allocation = 0;
};

/**
 * A screen-space contact-shadow, global-illumination or ambient-occlusion
 * task (`screen-space-contact-shadows.ts`,
 * `screen-space-global-illumination.ts`, `screen-space-ambient-occlusion.ts`).
 *
 * The pin builds dedicated pipelines -- a producer that raymarches the depth
 * attachment through a depth-only view, ambient occlusion's bilateral blur,
 * and the shared temporal resolve -- and two ordinary post-process passes,
 * the history copy and the optional composite. The generated plan table
 * (`screen_space_plan_infos`) names the dedicated passes of a frame in the
 * pin's order and what each binds. The ordinary passes live in the owning
 * `FrameTaskRecord::post_process`; this record holds what the pin keeps on
 * the task object itself: its settings, its owned targets and its temporal
 * state. Settings marked live are sampled every frame, as the pin samples
 * `task.*` inside `execute`.
 */
struct ScreenSpaceTaskOptions {
    std::string name;
    ScreenSpaceEffectKind kind = ScreenSpaceEffectKind::contact_shadows;
    RenderTargetHandle source{};
    /** `config.depthTexture ?? sourceTexture`. */
    RenderTargetHandle depth{};
    /** The composite's target, or an invalid handle for the pass's own. */
    RenderTargetHandle target{};
    CameraHandle camera{};
    ScreenSpaceLightDirection light_direction{};
    /** The pin's clamped `params`, fixed at creation. */
    double resolution_scale = 1.0;
    double temporal_samples = 32.0;
    /** Live settings the effects share. */
    bool enabled = true;
    double intensity = 0.0;
    double step_count = 0.0;
    double thickness = 0.0;
    double bias = 0.0;
    double temporal_weight = 0.0;
    double reset_version = 0.0;
    /** Live contact-shadow settings. */
    std::array<double, 3> tint{};
    double max_distance = 0.0;
    double normal_bias = 0.0;
    double spatial_radius = 0.0;
    /** Live global-illumination settings. */
    double ray_count = 0.0;
    double ray_length = 0.0;
    double fade_start = 0.0;
    double fade_end = 0.0;
    double edge_fade = 0.0;
    double color_bleed_gain = 0.0;
    double color_bleed_max = 0.0;
    /** Live ambient-occlusion settings. */
    double base = 0.0;
    double radius = 0.0;
    double power = 0.0;
    double slice_count = 0.0;
    /** The task's row in the generated `screen_space_plan_infos` table. */
    std::uint32_t plan = 0;
    /**
     * The targets the task owns, created and sized from `depth`: those its
     * dedicated passes draw into before the resolve (`raw`, then ambient
     * occlusion's two blur targets), and the temporal pair.
     */
    std::vector<RenderTargetHandle> intermediates;
    RenderTargetHandle stable{};
    RenderTargetHandle history{};
    /** `composite ? composite.outputTexture : owner.stableTexture`. */
    RenderTargetHandle output_target{};
    ScreenSpaceTemporalState state{};
};

/**
 * What a backend tells the generated frame function about this frame.
 *
 * The allocation ids stand in for the `GPUTexture` identities the pin
 * compares: a backend numbers each target's textures when it creates them,
 * so a rebuilt source, depth or owned target reads as a different object
 * exactly where the pin's `identityChanged` would. Zero means never built.
 */
struct ScreenSpaceFrameInputs {
    std::uint32_t depth_width = 0;
    std::uint32_t depth_height = 0;
    std::uint32_t effect_width = 0;
    std::uint32_t effect_height = 0;
    std::uint32_t depth_allocation = 0;
    std::uint32_t color_allocation = 0;
    /**
     * The first intermediate's identity: the pin resizes every
     * intermediate in the one branch, and a backend rebuild reallocates
     * them together, so it stands for all of them.
     */
    std::uint32_t intermediate_allocation = 0;
    std::uint32_t stable_allocation = 0;
    std::uint32_t history_allocation = 0;
};

/**
 * The most dedicated passes one screen-space task encodes per frame
 * (ambient occlusion's producer, two blurs and the resolve) and the largest
 * block one of them uploads (the temporal resolve's). Generation asserts
 * every reached task fits both.
 */
inline constexpr std::size_t screen_space_max_passes = 4;
inline constexpr std::size_t screen_space_max_block_floats = 72;

/**
 * What the generated frame function decided, which the backend encodes in
 * the pin's own order: the identity clear (both temporal targets zeroed
 * once on the enabled-to-disabled transition or a singular view-projection
 * inverse), then the task's dedicated passes ending in the resolve and the
 * history copy when the effect runs, then the composite pass whenever the
 * task has one. Row k of `stage_uniforms` is pass k's block, of which the
 * backend uploads the stage's own byte count.
 */
struct ScreenSpaceFrameDecision {
    bool clear_identity = false;
    bool run_effect = false;
    std::array<std::array<float, screen_space_max_block_floats>, screen_space_max_passes>
        stage_uniforms{};
};

/** `SsaoTemporalSettings`: the plain state a `createSsaoTask` task publishes as `temporal`. */
struct SsaoTemporalSettings {
    bool enabled = true;
    double history_samples = 16.0;
    double reset_version = 0.0;
};

/** `SsaoHalfResolutionSettings`: what `enableSsaoHalfResolution` returns. */
struct SsaoHalfResolutionSettings {
    bool enabled = true;
    /** Whether Half is active this frame; set by the generated frame function. */
    bool active = false;
};

/** `SsaoMotionPruningSettings`: what `enableSsaoMotionPruning` returns. */
struct SsaoMotionPruningSettings {
    bool enabled = true;
};

/**
 * The largest uniform blocks the pin writes, by the decision field each
 * fills: `SsaoGpu`'s parameters (`Float32Array(44)`) and the temporal
 * owner's (`Float32Array(96)`). Generation asserts every reached block fits.
 */
inline constexpr std::size_t ssao_max_params_floats = 44;
inline constexpr std::size_t ssao_max_temporal_floats = 96;

/**
 * The XeGTAO temporal owner (`XegtaoTemporalGpu`) as the generated frame
 * function sees it: the identities it was bound to, its ping-pong index and
 * its parameter block, which persists across frames as the pin's
 * `Float32Array(96)` does. The backend owns its textures.
 */
struct SsaoTemporalOwner {
    bool present = false;
    std::uint64_t owner = 0;
    std::uint64_t source_depth = 0;
    std::uint64_t source_normal = 0;
    std::uint64_t source_velocity = 0;
    std::uint32_t index = 0;
    std::array<float, ssao_max_temporal_floats> data{};
};

/** `createIdentityMat4()`. */
inline constexpr std::array<float, 16> ssao_identity_mat4{1, 0, 0, 0, 0, 1, 0, 0,
                                                          0, 0, 1, 0, 0, 0, 0, 1};

/**
 * `createSsaoTask`'s closure state and its temporal filter's
 * (`initializeSsaoTemporal`), each member one of the pin's `let`s and
 * asserted against its initializer by the generated frame function's
 * lowering. Matrices start at `createIdentityMat4()`.
 */
struct SsaoTaskState {
    bool was_enabled = false;
    bool neutral = false;
    std::array<float, 16> inverse = ssao_identity_mat4;
    std::array<float, 16> current_view = ssao_identity_mat4;
    std::array<float, 16> previous_view = ssao_identity_mat4;
    std::array<float, 16> previous_projection = ssao_identity_mat4;
    std::array<float, 16> previous_inverse = ssao_identity_mat4;
    std::array<float, 16> inverse_projection = ssao_identity_mat4;
    std::array<float, 16> previous_inverse_projection = ssao_identity_mat4;
    bool valid = false;
    double phase = 0.0;
    double reset_version = -1.0;
    double history_samples = 0.0;
    double radius = 0.0;
    double intensity = 0.0;
    double tan_x = 0.0;
    double tan_y = 0.0;
    double offset_x = 0.0;
    double offset_y = 0.0;
    bool orthographic = false;
    double near_plane = 0.0;
    double far_plane = 0.0;
    std::string quality;
    std::array<float, 16> view_projection = ssao_identity_mat4;
    SsaoTemporalOwner owner{};
    /** `enableSsaoHalfResolution`'s `active`. */
    bool half_active = false;
    /** `enableSsaoTaa`'s per-frame NDC jitter state. */
    double taa_x = 0.0;
    double taa_y = 0.0;
    double taa_prev_x = 0.0;
    double taa_prev_y = 0.0;
    double taa_saved_offset_x = 0.0;
    double taa_saved_offset_y = 0.0;
};

/**
 * A `createSsaoTask` task (`post-process/ssao.ts`): XeGTAO estimation and
 * temporal reconstruction over textures the task owns, read from the
 * generated plan (`ssao_plan_infos`) the pin's own factory was run to
 * build. Settings are sampled every frame, as the pin samples `task.*`.
 */
struct SsaoTaskOptions {
    std::string name;
    RenderTextureRef depth{};
    std::optional<RenderTextureRef> normal{};
    CameraHandle camera{};
    /** `temporal.velocityTexture`, and what the temporal closure derives from it. */
    std::optional<RenderTextureRef> velocity{};
    bool velocity_previous_depth = false;
    bool velocity_half = false;
    /** The normal and velocity inputs' colour formats, as the plan composed them; empty without one. */
    std::string normal_format;
    std::string velocity_format;
    bool enabled = true;
    std::string quality;
    double radius = 0.0;
    double intensity = 0.0;
    SsaoTemporalSettings temporal{};
    /** Installed by `enableSsaoHalfResolution`. */
    std::optional<SsaoHalfResolutionSettings> half{};
    /** Installed by `enableSsaoMotionPruning`. */
    std::optional<SsaoMotionPruningSettings> pruning{};
    /** The task's row in the generated `ssao_plan_infos` table. */
    std::uint32_t plan = 0;
    SsaoTaskState state{};
    /** The depth source's extent at the task's last frame; zero before one. */
    std::uint32_t source_width = 0;
    std::uint32_t source_height = 0;
    /** `enablePbrSsao`'s scene, by identity, and the materials it appended its plugin to. */
    const SceneState* pbr_scene = nullptr;
    std::vector<MaterialHandle> pbr_materials{};
    /** `enableSsaoTaa`'s linked geometry and TAA tasks (invalid handles when unlinked). */
    TaskHandle taa_geometry{};
    TaskHandle taa_task{};
};

/**
 * The pin's working owner (`SsaoGpu`) as its replacement tests read it: the
 * device it was made on (by the backend's identity), its kind and extent.
 */
struct SsaoOwnerShape {
    bool present = false;
    std::uint64_t device = 0;
    std::string kind;
    double width = 0.0;
    double height = 0.0;
};

/**
 * The half-resolution adapter's pipeline (`HalfPipeline`) as its test reads
 * it: its owner's device, the source extent and the input formats it was
 * made for, empty for an input it had none of.
 */
struct SsaoPipelineShape {
    bool present = false;
    std::uint64_t device = 0;
    double width = 0.0;
    double height = 0.0;
    std::string source_normal_format;
    std::string velocity_format;
};

/**
 * A record a task owns, by its task: `task.temporal`, or the settings an
 * enabler installed, named by its `SsaoTaskOptions` member.
 */
template <auto Member> struct SsaoRecordRef {
    TaskHandle task{};
    [[nodiscard]] bool operator==(const SsaoRecordRef&) const = default;
};
using SsaoTemporalRef = SsaoRecordRef<&SsaoTaskOptions::temporal>;
using SsaoHalfResolutionRef = SsaoRecordRef<&SsaoTaskOptions::half>;
using SsaoMotionPruningRef = SsaoRecordRef<&SsaoTaskOptions::pruning>;

/**
 * What a backend tells the generated SSAO frame function: the source and
 * working extents, and the identities of the objects the pin compares --
 * its working owner (`SsaoGpu`) and the source views it bound -- numbered
 * by the backend when it creates them. Zero is null.
 */
struct SsaoFrameInputs {
    std::uint32_t depth_width = 0;
    std::uint32_t depth_height = 0;
    std::uint32_t working_width = 0;
    std::uint32_t working_height = 0;
    std::uint32_t output_width = 0;
    std::uint32_t output_height = 0;
    std::uint64_t gpu = 0;
    std::uint64_t source_depth = 0;
    std::uint64_t source_normal = 0;
    /** The velocity view the owner binds: the half adapter's reduced copy, else the source's. */
    std::uint64_t source_velocity = 0;
    /** The velocity source's built extent; zero without one. */
    std::uint32_t velocity_width = 0;
    std::uint32_t velocity_height = 0;
    /** The half-resolution adapter created its pipeline this frame. */
    bool pipeline_created = false;
    /** The half-resolution adapter rebound changed sources this frame. */
    bool sources_rebound = false;
    /** The working owner's `samplingFootprint`, which the plan's mode states. */
    std::optional<double> sampling_footprint{};
};

/**
 * What the generated SSAO frame function decided: whether the task cleared
 * its output to the AO identity or ran, which history parity the backend
 * encodes, and the uniform blocks it uploads, each by the buffer the pin
 * writes it to.
 */
struct SsaoFrameDecision {
    bool clear_output = false;
    bool run = false;
    std::uint32_t history_index = 0;
    std::array<float, ssao_max_params_floats> params{};
    std::array<float, ssao_max_params_floats> full_params{};
    std::array<float, ssao_max_temporal_floats> temporal{};
};

enum class FrameTaskKind {
    compute,
    render,
    geometry,
    copy,
    screen_space,
    post_process,
    effect,
    ssao,
    depth_resolve,
    depth_pyramid,
    ssr,
    ssr_composite,
    generate_mipmaps,
    msaa_resolve,
    volumetric_fog_dust,
    linear_after_opaque,
    linear_transparent,
    linear_image_processing,
};

struct MsaaResolveTaskOptions {
    std::string name = "msaa-resolve";
    RenderTargetHandle source_texture{};
    bool resolve_depth = false;
    RenderTargetHandle output_target{};
    RenderTargetHandle depth_target{};
};

struct VolumetricFogDustTaskOptions {
    std::string name = "volumetric-fog-dust";
    VolumetricFogHandle fog{};
    double count = 16384.0;
    double radius = 8.0;
    double size = 0.003;
    double intensity = 8.0;
    Vec3d drift{0.008, 0.004, 0.004};
    double turbulence = 0.05;
    double twinkle = 0.6;
    double time_scale = 1.0;
    double time = 0.0;
};

struct LinearSceneTasks {
    RenderTargetHandle scene_texture{};
    TaskHandle opaque_task{};
    TaskHandle after_opaque_task{};
    TaskHandle transparent_task{};
    TaskHandle image_processing_task{};
    RenderTargetHandle source{};
};

struct CubeTextureRecord {
    std::array<std::string, 6> face_paths{};
    bool prefiltered = false;
    bool gamma_space = true;
    CubeTextureHandle source_cube{};
};

enum class DepthPyramidReduce {
    max,
    min,
    nearest_farthest,
};

struct DepthPyramidRecord {
    std::uint32_t width = 1;
    std::uint32_t height = 1;
    DepthPyramidReduce reduce = DepthPyramidReduce::max;
    /** A task built it from its source: the pin's `source` is set. */
    bool built = false;
};

struct DepthPyramidTaskOptions {
    std::string name = "depth-pyramid";
    DepthPyramidHandle pyramid{};
    /** The program's `source()`, which each frame calls; none skips the frame's build. */
    js::Callback<std::optional<RenderTextureRef>()> read_source;
    /** What `read_source` gave the frame (`read_depth_pyramid_sources`). */
    std::optional<RenderTextureRef> source{};
};

struct SsrTaskOptions {
    std::string name = "screen-space-reflections";
    RenderTextureRef source_texture{};
    DepthPyramidHandle depth_pyramid{};
    RenderTextureRef normal_texture{};
    RenderTextureRef reflectivity_texture{};
    CameraHandle camera{};
    RenderTargetHandle output_target{};
    bool enabled = true;
    double max_distance = 100.0;
    double max_steps = 128.0;
    double thickness = 0.1;
    double bias = 0.0;
    double edge_fade = 0.05;
    double max_roughness = 0.6;
    double roughness_fade_start = 0.4;
    double min_reflectance = 0.0;
    double roughness_blur = 1.0;
    CubeTextureHandle environment_cube{};
    bool use_scene_environment = false;
    double environment_intensity = 1.0;
    double environment_rotation_y = 0.0;
    /** `enableScreenSpaceReflectionReducedResolution` ran: its settings follow. */
    bool reduced_installed = false;
    bool reduced_enabled = false;
    double reduced_scale = 0.5;
};

struct SsrCompositeTaskOptions {
    std::string name = "screen-space-reflection-composite";
    TaskHandle reflections_task{};
    RenderTextureRef color_texture{};
    RenderTextureRef specular_texture{};
    RenderTargetHandle output_target{};
    double strength = 1.0;
};

struct GenerateMipMapsTaskOptions {
    std::string name = "generate-mipmaps";
    RenderTargetHandle target{};
    bool tent_filter = false;
};

/**
 * `createDepthResolveTask`'s config: sample 0 of the source's multisampled
 * depth written into the target's single-sample depth. `name` is the task's
 * (`config.name ?? <default>`); the pin's refusals quote `config.name`.
 */
struct DepthResolveTaskOptions {
    std::string name;
    bool named = false;
    RenderTargetHandle source{};
    RenderTargetHandle target{};
};

/**
 * When `buildRenderTarget` allocates a target's attachments: at each record
 * that builds it, or eagerly (`rt._eager`) once, at a fixed size or sized
 * from its surface.
 */
enum class TargetAllocation : std::uint8_t {
    record,
    fixed,
    surface,
};

/** GPU attachment ownership bridges to the source-generated resize protocol. */
struct RenderTargetLifecycle {
    virtual ~RenderTargetLifecycle() = default;
    virtual void prepare_resize() = 0;
    virtual void replaced(std::function<void()> release) = 0;
    virtual void synchronize() = 0;
    virtual void dispose(std::function<void()> release) = 0;
    virtual js::Callback<void()> subscribe(std::function<void()> callback) = 0;
};

struct RenderTargetRecord {
    std::uint32_t samples = 1;
    bool has_color = true;
    bool has_depth = false;
    bool sampled_depth = false;
    bool swapchain = false;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    /** See `RenderTargetOptions::scale_source`. */
    RenderTargetHandle scale_source{};
    double width_ratio = 1.0;
    double height_ratio = 1.0;
    TextureFormatClass format = TextureFormatClass::rgba8_unorm;
    bool has_format = false;
    /**
     * This target is a shadow generator's own map
     * (`createShadowRenderTarget`), which is the pin's ONE exception to
     * every convention the frame's attachments take: a `depth32float`
     * format sampled through a comparison sampler, standard-Z rather than
     * this port's reverse-Z, and a far clear of 1 rather than 0.
     *
     * The flag says which target it is; the four values it implies are the
     * `shadow_map_depth_*` constants generation emits from the pinned
     * descriptor, so no PAL types one out.
     */
    bool shadow_map = false;
    /**
     * How many array layers this target's DEPTH attachment carries.
     *
     * One for every target but the cascaded shadow map, whose pinned
     * factory allocates `depth32float` at
     * `size.depthOrArrayLayers = numCascades` and renders each cascade into
     * a single-layer view of it. The layer a pass writes rides on the TASK
     * (`RenderTaskOptions::depth_layer`), so the texture keeps one owner and
     * no pass borrows a depth it would then have to not release.
     */
    std::uint32_t depth_layers = 1;
    /** Which pinned rounding sizes this target from `scale_source`. */
    ScaleRounding scale_rounding = ScaleRounding::floor;
    /** Canvas-sized default graph targets inherit their scene's surface. */
    std::optional<UiElementHandle> surface_canvas{};
    /**
     * Generated surface-scale or pure stand-in getters, evaluated against this build's source extent.
     */
    SurfaceRenderTargetSizeResolver resolve_surface_size = nullptr;
    std::shared_ptr<RenderTargetLifecycle> lifecycle{};
    DepthTextureFormat depth_format = DepthTextureFormat::depth24_plus_stencil8;
    std::optional<DepthCompare> depth_compare{};
    /** A retired internal target keeps its handle slot without retaining attachments. */
    bool retired = false;
    /**
     * `disposeRenderTarget` destroyed a plain target's attachments. The
     * program may still hold the target: the next frame whose task writes it
     * allocates it again, as that task's record does in the pin.
     */
    mutable bool released = false;
    std::uint32_t generation = 0;
    /** The CSM static cache copies this depth into another target, or out of one. */
    bool copy_source = false;
    bool copy_destination = false;
    /**
     * The sampler a material binds this target's texture, or its depth
     * facade, through once `texture.sampler` was written; the backend's
     * default otherwise.
     */
    std::optional<TextureSamplerState> sampler{}, depth_sampler{};
    /**
     * `buildRenderTarget` allocated the attachments: from creation for an
     * eager target, and once a task's record built it otherwise
     * (`record_task_targets`).
     */
    bool built = false;
    /**
     * The pin's `_colorTexture` and `_depthTexture` objects of a target the
     * records allocate, published with each build; read while `built` is set.
     */
    GpuTextureIdentity color_texture{};
    GpuTextureIdentity depth_texture{};
    /**
     * The ordinal of the backend's allocation of this target's attachments,
     * written as it allocates them (`create_frame_graph_textures`); 0 until
     * the first. An eager target's `.texture` publishes one identity per
     * allocation (`eager_color`).
     */
    mutable std::uint64_t attachment_allocation = 0;
    PublishedAttachment eager_color{};
    PublishedAttachment eager_depth{};
    TargetAllocation allocation = TargetAllocation::record;
    /**
     * A shader reads the depth attachment without a sampled facade (a
     * depth resolve or a render-task grab): the pin's every depth attachment carries
     * `TEXTURE_BINDING`.
     */
    bool depth_binding = false;
    /**
     * A shader reads the multisampled colour attachment's samples (a render
     * task's grab), which the pin's every colour attachment allows.
     */
    bool color_binding = false;
    /** Full mip chain on the single-sample color attachment (`createMipMappedRenderTarget`). */
    bool mipmapped = false;
};

/** The pin's mixed cache tuple, named by its seven identity/value inputs. */
struct SceneUniformCache {
    const void* camera = nullptr;
    std::uint64_t fog = 0;
    double camera_key = 0.0;
    double aspect = 0.0;
    double exposure = 0.0;
    double contrast = 0.0;
    std::uint64_t environment = 0;
};

/** CPU storage survives render-task GPU resource rebuilds. */
struct PersistentSceneUniforms {
    SceneUniformCache cache{};
    std::vector<float> clean{};
    std::vector<float> drawn{};
};

/**
 * A task against the pin's record: registration's build records every
 * queued task, and one added to a registered scene's built graph waits for
 * `buildFrameGraphTask` (its execute fails until then). A backend's first
 * draw-list build records a queued task the build did not.
 */
enum class FrameTaskRecordState : std::uint8_t {
    queued,
    pending_build,
    recorded,
};

struct FrameTaskRecord {
    FrameTaskKind kind = FrameTaskKind::render;
    std::optional<bool> execution_enabled;
    /** `RenderTask.enabled`: the app's own execute gate, default on. */
    bool render_enabled = true;
    /** `EffectRenderTask.scissor`, its lanes as written: none draws the whole target. */
    std::optional<NormalizedViewport> effect_scissor;
    std::shared_ptr<ComputeTask> compute;
    RenderTaskOptions render;
    std::vector<RenderTaskMesh> render_meshes;
    bool render_mesh_refresh = false;
    FrameTaskRecordState record_state = FrameTaskRecordState::queued;
    std::optional<RenderTaskTransmission> transmission;
    /** The borrowed geometry wrapper has published its depth at record or a later grab. */
    mutable bool transmission_geometry_depth_ready = false;
    /**
     * The ordinal of the backend's allocation of the transmission grab's
     * depth snapshot, written as it (re)allocates it at the target's extent;
     * its `.texture` publishes one identity per allocation.
     */
    mutable std::uint64_t transmission_depth_allocation = 0;
    PublishedAttachment transmission_depth{};
    bool render_meshes_dirty = false;
    /** A backend built this task's draw lists once: the recorded generation is drawn. */
    bool render_generation_built = false;
    /**
     * `dispose()` ran. A render task stays disposed and keeps its record
     * state; an effect task's `dispose` only clears its pipeline, which its
     * next record restores.
     */
    bool disposed = false;
    bool slot_retired = false;
    std::uint32_t generation = 0;
    mutable double shader_packet_scene_version = -1;
    mutable bool shader_packet_rebuild_pending = false;
    GeometryTaskOptions geometry;
    /**
     * The material families a geometry task's `_preload` bridged at its
     * scene's registration; absent for a task added later, which preloads at
     * its first execute.
     */
    std::optional<std::uint32_t> geometry_preloaded_families;
    CopyTaskOptions copy;
    /**
     * A post-process task's passes; also a screen-space task's two ordinary
     * passes, the history copy at index 0 and the composite at index 1 when
     * the task composes (`ScreenSpaceTaskOptions`).
     */
    PostProcessTaskOptions post_process;
    EffectTaskOptions effect;
    ScreenSpaceTaskOptions screen_space;
    SsaoTaskOptions ssao;
    DepthResolveTaskOptions depth_resolve;
    DepthPyramidTaskOptions depth_pyramid;
    SsrTaskOptions ssr;
    SsrCompositeTaskOptions ssr_composite;
    GenerateMipMapsTaskOptions generate_mipmaps;
    MsaaResolveTaskOptions msaa_resolve;
    VolumetricFogDustTaskOptions volumetric_fog_dust;
    /** The task retains the scene passed to its factory, independent of registration. */
    std::shared_ptr<SceneState> source_scene{};
    /** Allocated only for a source whose retained UBO is reached by TAA. */
    std::shared_ptr<PersistentSceneUniforms> scene_uniforms{};
    /**
     * Scene code's replacement of the task's own `record` / `dispose`
     * (`task.record = () => { ...; record(); }`); empty runs the pin's.
     */
    js::Callback<void()> record_override;
    js::Callback<void()> dispose_override;
};

/** Whether a task executes this frame: `executionEnabled` and a render task's `enabled`. */
[[nodiscard]] inline bool frame_task_executes(const FrameTaskRecord& task) {
    return task.execution_enabled != false && task.render_enabled;
}

struct RenderTargetTexture {
    RenderTargetHandle rt{};
    RenderTextureRef texture{};
    RenderTextureRef depth_texture{};
    /** Each `createRenderTargetTexture` result owns a target of its own. */
    [[nodiscard]] bool operator==(const RenderTargetTexture& other) const { return rt == other.rt; }
};

/**
 * The pin's `Texture2D` transform properties (`texture-2d.ts`).
 *
 * Upstream these are plain fields on the one `Texture2D` every loader and
 * factory returns, read by `writeUvTransformData` when a material marked by
 * `enableMaterialUvTransform` builds its renderable. A texture nothing marks
 * never has them read, which is why the defaults are the identity rather than
 * a "has transform" flag: the pin has no such flag either.
 */
struct TextureUvTransform {
    // Plain JavaScript numbers upstream, which `writeUvTransformData` reads
    // into a rotation and a scale before its single float32 store -- so they
    // are doubles here for the same reason `CameraRecord`'s scalars are.
    // Rounding them on the record would round one step early.
    double u_scale = 1.0;
    double v_scale = 1.0;
    double u_offset = 0.0;
    double v_offset = 0.0;
    double u_ang = 0.0;
    bool operator==(const TextureUvTransform&) const = default;
};

/** The texel a draw samples where a material's slot holds no texture. */
inline constexpr std::array<std::uint8_t, 4> white_texel{255, 255, 255, 255};

/**
 * A 1x1 texture `createSolidTexture2D` built.
 *
 * The pin writes `Math.round(channel * 255)` into an `rgba8unorm` texel
 * (`solid-texture.ts`), so the byte IS the texture and the float is only how
 * the caller spelled it. `create_solid_texture` performs that rounding once,
 * under the contract `factory-lowerer.ts` asserts against the pinned call,
 * and everything downstream reads the result: no consumer re-derives the
 * formula, which is what kept three spellings of it in the tree.
 */
struct SolidTexture {
    Color4 color{};
    std::array<std::uint8_t, 4> texel{};
    /** JavaScript Texture2D object identity for array search and aliases. */
    std::uint64_t identity = 0;
    std::uint32_t width = 1;
    std::uint32_t height = 1;
    TextureUvTransform uv_transform{};
    bool uv_invert_y = false;
};

// No initialisers: generation writes every field (`createPbrMaterial` as a
// full designated literal), including the default of each option the scene
// omits, so a default written here would be a second copy of a pinned
// constant nothing checks.
// A field the emitter forgets is then a compile warning, not a silent value.
struct PbrMaterialOptions {
    Color4 base_color_factor;
    bool has_base_color_texture;
    std::shared_ptr<js::NumberStorage> source_base_color_factor;
    double metallic_factor;
    double roughness_factor;
    float direct_intensity;
    float environment_intensity;
    float alpha;
    bool alpha_blend;
    float reflectance;
    bool unlit;
    bool double_sided;
    /** The props' own `doubleSided`, when they name one. */
    std::optional<bool> source_double_sided{};
    bool specular_aa;
    bool skybox_mode;
    float transmission_factor;
    float index_of_refraction;
    float thickness;
    bool use_thickness_as_depth;
    bool has_volume;
    Color3 attenuation_color;
    float attenuation_distance;
    float occlusion_strength;
    float metallic_f0_factor;
    // The pin's `usePhysicalLightFalloff`: a point or spot light attenuates
    // by inverse square, and the spot cone by the physical exponential.
    // False takes the Standard-style linear range and spot exponent instead.
    // Both arms are composed into every punctual fragment; this is the lane
    // that selects one (`_writeMaterialData`).
    bool use_physical_light_falloff;
    // Generation profile identity is independent of the runtime handle count.
    std::uint32_t composition_profile;
};

/** The pinned compressed upload's byte layout and block-padded copy extent. */
struct CompressedMipCopy {
    std::uint32_t row_bytes = 0;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    bool operator==(const CompressedMipCopy&) const = default;
};

/** One mip level and the upload plan lowered from uploadCompressed. */
struct CompressedMipLevel {
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::span<const std::uint8_t> bytes;
    CompressedMipCopy copy;
};

/**
 * A texture whose bytes are already GPU blocks.
 *
 * `ktx-loader.ts` and `basis-loader.ts` both end at
 * `device.queue.writeTexture` over a block-compressed format, with the mip
 * chain the container carries rather than one the engine blits — so nothing
 * here is decoded, and the chain is uploaded as it arrives.
 *
 * `format` is the pin's own WebGPU format name (`bc2-rgba-unorm`), which is
 * what each backend translates: the name is the pinned table's, so a format
 * the pin adds needs no enumerator here. It is a view into the generated
 * format table's static storage, which is the only thing that ever fills it.
 */
struct CompressedTexture {
    std::string_view format{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    // Mip spans share the immutable container (or parent GLB buffer) across
    // texture/material copies.
    std::shared_ptr<const void> storage;
    std::vector<CompressedMipLevel> mips;
};

/**
 * Immutable-in-practice texture payload with copy-on-write value semantics.
 *
 * Texture objects are freely copied into material slots. Sharing their byte
 * backing — either an owned `Storage` vector or a zero-copy aliased slice of
 * an immutable parent buffer — keeps those copies O(1), while any mutable
 * access detaches to a standalone `Storage` vector and preserves value semantics.
 */
class SharedTextureBytes {
public:
    using Storage = std::vector<std::uint8_t>;
    using iterator = std::uint8_t*;
    using const_iterator = const std::uint8_t*;

    SharedTextureBytes() : storage_(std::make_shared<Storage>()) {}
    SharedTextureBytes(Storage bytes) : storage_(std::make_shared<Storage>(std::move(bytes))) {}

    /** Zero-copy view slice retaining `owner` until overwritten or detached on mutation. */
    [[nodiscard]] static SharedTextureBytes
    slice(std::shared_ptr<const void> owner, const std::uint8_t* ptr, std::size_t len) noexcept {
        return SharedTextureBytes(std::move(owner), ptr, len);
    }

    SharedTextureBytes& operator=(Storage bytes) {
        storage_ = std::make_shared<Storage>(std::move(bytes));
        slice_owner_.reset();
        slice_data_ = nullptr;
        slice_size_ = 0;
        return *this;
    }

    [[nodiscard]] bool empty() const noexcept {
        return storage_ ? storage_->empty() : slice_size_ == 0;
    }
    [[nodiscard]] std::size_t size() const noexcept {
        return storage_ ? storage_->size() : slice_size_;
    }
    [[nodiscard]] const std::uint8_t* data() const noexcept {
        return storage_ ? storage_->data() : slice_data_;
    }
    [[nodiscard]] std::uint8_t* data() {
        detach();
        return storage_->data();
    }
    [[nodiscard]] const_iterator begin() const noexcept { return data(); }
    [[nodiscard]] const_iterator end() const noexcept { return data() + size(); }
    [[nodiscard]] iterator begin() {
        detach();
        return storage_->data();
    }
    [[nodiscard]] iterator end() {
        detach();
        return storage_->data() + storage_->size();
    }
    [[nodiscard]] const std::uint8_t& operator[](std::size_t index) const noexcept {
        return data()[index];
    }
    [[nodiscard]] std::uint8_t& operator[](std::size_t index) {
        detach();
        return (*storage_)[index];
    }

    template <typename Iterator> void assign(Iterator first, Iterator last) {
        storage_ = std::make_shared<Storage>(first, last);
        slice_owner_.reset();
        slice_data_ = nullptr;
        slice_size_ = 0;
    }

    [[nodiscard]] operator const Storage&() const {
        if (!storage_) {
            throw std::logic_error(
                "Aliased SharedTextureBytes slice has no standalone vector storage.");
        }
        return *storage_;
    }

    /**
     * The one buffer every holder shares, written in place: a pixels
     * texture's texels, which every copy and binding of the texture sees as
     * the pin's one GPUTexture serves every reference.
     */
    [[nodiscard]] std::uint8_t* shared_data() {
        if (!storage_)
            detach();
        return storage_->data();
    }
    void assign_shared(Storage bytes) {
        if (!storage_) {
            storage_ = std::make_shared<Storage>(std::move(bytes));
            slice_owner_.reset();
            slice_data_ = nullptr;
            slice_size_ = 0;
            return;
        }
        *storage_ = std::move(bytes);
    }

private:
    SharedTextureBytes(std::shared_ptr<const void> owner, const std::uint8_t* ptr,
                       std::size_t len) noexcept
        : slice_owner_(len > 0 ? std::move(owner) : nullptr), slice_data_(len > 0 ? ptr : nullptr),
          slice_size_(len) {}

    void detach() {
        if (!storage_) {
            storage_ = slice_size_ > 0
                           ? std::make_shared<Storage>(slice_data_, slice_data_ + slice_size_)
                           : std::make_shared<Storage>();
            slice_owner_.reset();
            slice_data_ = nullptr;
            slice_size_ = 0;
        } else if (storage_.use_count() != 1) {
            storage_ = std::make_shared<Storage>(*storage_);
        }
    }

    std::shared_ptr<Storage> storage_;
    std::shared_ptr<const void> slice_owner_;
    const std::uint8_t* slice_data_ = nullptr;
    std::size_t slice_size_ = 0;
};

/** A sampled GPU image shared by source texture facades and render bindings. */
struct GpuTextureSource {
    std::shared_ptr<pal::OffscreenRun> run;
    std::shared_ptr<pal::ComputeTextureAllocation> allocation;
    double owners = 0;
    void (*acquire)(GpuTextureSource&) = nullptr;
    bool (*release)(GpuTextureSource&) = nullptr;
};

/** A source render-target facade resolved against the current GPU allocation. */
struct RenderTextureData {
    Engine* engine = nullptr;
    std::weak_ptr<const int> engine_lifetime;
    RenderTextureRef reference{};
    std::shared_ptr<RenderTargetLifecycle> lifecycle;
};

/** One source texture-pool owner held by a native render binding. */
struct GpuTextureLease {
    std::shared_ptr<GpuTextureSource> source;
    explicit GpuTextureLease(std::shared_ptr<GpuTextureSource> image) : source(std::move(image)) {
        if (!source || !source->acquire || !source->release)
            throw std::runtime_error("GPU texture has no source ownership operations.");
        source->acquire(*source);
    }
    ~GpuTextureLease() { source->release(*source); }
    GpuTextureLease(const GpuTextureLease&) = delete;
    GpuTextureLease& operator=(const GpuTextureLease&) = delete;
};

/**
 * Immutable RGBA texels, shared by the records that keep them and the native
 * jobs that read them without copying.
 */
using SharedTexels = std::shared_ptr<const std::vector<std::uint8_t>>;

inline SharedTexels share_texels(std::vector<std::uint8_t> texels) {
    return std::make_shared<const std::vector<std::uint8_t>>(std::move(texels));
}

/**
 * The texels of one `createTexture2DFromPixels` texture object (pixels-texture.ts).
 *
 * Every copy of the texture value and every binding of it share them, so a
 * runtime write (`updateTexture2DFromPixels`, `queue.writeTexture`) reaches
 * all of them, as the pin's one GPUTexture serves every reference. They also
 * stand for the pin's device-recovery record (`_dlr.p`, `_dlr.w`): a rebuilt
 * renderer uploads the latest bytes.
 */
class PixelsTexels {
public:
    using Storage = SharedTextureBytes::Storage;
    /** A texel rectangle; an empty one stands for the whole texture. */
    struct Region {
        std::uint32_t x = 0;
        std::uint32_t y = 0;
        std::uint32_t width = 0;
        std::uint32_t height = 0;
        [[nodiscard]] bool whole() const { return width == 0 || height == 0; }
    };
    struct State {
        SharedTextureBytes rgba;
        /** Advanced by every write; a binding's bytes record the version they hold. */
        std::uint64_t version = 1;
        /** Each write's region and the version it produced, oldest first. */
        std::vector<std::pair<std::uint64_t, Region>> writes;
        /** A consumer copied the texels (`snapshot`); a later write would miss that copy. */
        bool snapshotted = false;

        void require_writable() const {
            if (snapshotted)
                throw std::runtime_error(
                    "Writes to a pixels texture whose texels a sprite atlas copied are not "
                    "represented.");
        }
        /** Logs one write. Past the bound, the oldest two merge: a superset stays correct. */
        void note_write(Region region) {
            writes.emplace_back(++version, region);
            if (writes.size() > 16u) {
                writes[1].second = merge(writes[0].second, writes[1].second);
                writes.erase(writes.begin());
            }
        }
        /** What the writes after `since` cover: the region a holder of `since` uploads. */
        [[nodiscard]] Region written_since(std::uint64_t since) const {
            std::optional<Region> covered;
            for (const auto& [written, region] : writes)
                if (written > since)
                    covered = covered ? merge(*covered, region) : region;
            return covered.value_or(Region{});
        }

    private:
        static Region merge(Region a, Region b) {
            if (a.whole() || b.whole())
                return {};
            const std::uint32_t x = std::min(a.x, b.x), y = std::min(a.y, b.y);
            return {x, y, std::max(a.x + a.width, b.x + b.width) - x,
                    std::max(a.y + a.height, b.y + b.height) - y};
        }
    };

    PixelsTexels() : state_(std::make_shared<State>()) {}
    PixelsTexels(const PixelsTexels&) = default;
    PixelsTexels& operator=(const PixelsTexels&) = default;
    /** Replaces every texel in place, as a whole-texture write does. */
    PixelsTexels& operator=(Storage texels) {
        state_->require_writable();
        state_->rgba.assign_shared(std::move(texels));
        state_->note_write({});
        return *this;
    }

    [[nodiscard]] const SharedTextureBytes& bytes() const { return state_->rgba; }
    [[nodiscard]] bool empty() const { return bytes().empty(); }
    [[nodiscard]] std::size_t size() const { return bytes().size(); }
    [[nodiscard]] const std::uint8_t* data() const { return bytes().data(); }
    [[nodiscard]] const std::uint8_t& operator[](std::size_t index) const { return bytes()[index]; }
    [[nodiscard]] SharedTextureBytes::const_iterator begin() const { return bytes().begin(); }
    [[nodiscard]] SharedTextureBytes::const_iterator end() const { return bytes().end(); }
    [[nodiscard]] operator const Storage&() const { return bytes(); }
    [[nodiscard]] std::uint64_t version() const { return state_->version; }
    [[nodiscard]] const std::shared_ptr<State>& state() const { return state_; }
    /** The texels now, for a consumer that keeps its own copy; later writes refuse. */
    [[nodiscard]] Storage snapshot() const {
        state_->snapshotted = true;
        return bytes();
    }

private:
    std::shared_ptr<State> state_;
};

struct TextureData {
    SharedTextureBytes bytes;
    // A `createTexture2DFromPixels` texture's shared texels and the version
    // `bytes` hold: runtime writes advance the texels past it, and the
    // backends upload what they wrote since (pixels-texture.ts).
    std::shared_ptr<const PixelsTexels::State> pixels;
    std::uint64_t pixels_version = 0;
    // When both are non-zero, `bytes` are RGBA texels at this size rather
    // than an encoded image. `createTexture2DFromPixels` hands over the
    // caller's own bytes where every loader hands over a file, and the pin
    // has one `Texture2D` for both — so one material slot has to hold
    // either, and the size is what says which.
    std::uint32_t rgba_width = 0;
    std::uint32_t rgba_height = 0;
    TextureUvTransform uv_transform{};
    TextureSamplerState sampler{};
    // The pin's *upload* flip: `loadTexture2D`'s `invertY` option, passed as
    // `flipY` to `copyExternalImageToTexture` (texture-2d.ts).
    // `pal::orient_image` applies it as a row swap wherever `bytes` decode.
    bool invert_y = false;
    // `createImageBitmap({ premultiplyAlpha: "premultiply" })` followed by
    // `copyExternalImageToTexture({ premultipliedAlpha: true })` in the pin.
    // `pal::orient_image` applies the same byte transform with the flip.
    bool premultiply_alpha = false;
    // The `Texture2D`'s own format: `rgba8unorm-srgb` when set, else
    // `rgba8unorm` (`loadTexture2D`'s `srgb` option, the glTF loader's
    // `_texture(info, srgb)`). The pin keeps the format on the texture, so
    // every binding samples it through this encoding whatever slot holds it.
    bool srgb = false;
    // The texels `loadTexture2D` decoded from `bytes`, oriented, for its
    // first readers (pal_texture_texels.hpp).
    std::shared_ptr<pal::LoadedTexels> loaded_texels;
    // The pin's texture-OBJECT `invertY` property, a different thing from
    // the upload flip above: `loadTexture2D` results never carry the
    // property (its option only drives the flipped copy), so every image
    // texture a loader or compiled setter creates leaves this false. The
    // objects that do carry `invertY: true` are the ones whose pixels reach
    // the GPU un-flippable or already top-down — KTX2/Basis and
    // texture-array uploads, and colour render-target textures (rtt.ts;
    // depth RTTs carry false) — and `isStandardUvInverted`
    // (standard-pipeline.ts) reads exactly that property when it decides
    // the Standard UV transform's v flip. Scene 9's browser capture
    // carries `up = [1, 1, 0, 0]` for all 32 materials and Scene 24's for
    // 127 of 128, which is that property evaluating false over `.babylon`
    // textures.
    bool uv_invert_y = false;
    // GPU blocks viewed directly in their shared container storage.
    CompressedTexture compressed{};
    std::shared_ptr<const std::vector<CompressedTexture>> compressed_alternatives;
    std::shared_ptr<GpuTextureSource> gpu_source;
    std::shared_ptr<RenderTextureData> render_source;
    // A program-made texture's rgba32float texels (`GpuTextureIdentity`),
    // uploaded as they are: one level, no encoding, sampled unfiltered.
    std::shared_ptr<const GpuTextureTexels> float_texels;

    /**
     * Whether this slot carries an image at all.
     *
     * An encoded file and `createTexture2DFromPixels` texels both land in
     * `bytes`; a compressed container's blocks land beside it. So every
     * "does this material have this texture" test asks here rather than
     * testing one field — a second predicate for the same fact is what
     * drifts.
     */
    bool has_image() const {
        return gpu_source || render_source || float_texels || !bytes.empty() ||
               !compressed.mips.empty();
    }
};

struct FileTexture {
    TextureData data{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    /** JavaScript Texture2D object identity for array search and aliases. */
    std::uint64_t identity = 0;
};

struct FileTextureLoad;

/**
 * The pin's `ParallaxOcclusionProps`: the height texture, and every member a
 * caller left out absent, which each reader defaults with its own `??`.
 */
struct ParallaxOcclusionProps {
    TextureData height_texture{};
    std::optional<double> height_scale{};
    std::optional<double> height_center{};
    std::optional<std::string> height_channel{};
    std::optional<double> min_steps{};
    std::optional<double> max_steps{};
    std::optional<double> refinement_steps{};
};

/**
 * Where a `loadTexture2D` call's image comes from: the packaged file at
 * `name`, or `bytes` a program holds, under the URL `name` the pin's cache
 * keys them by.
 */
struct TextureImageSource {
    std::string name;
    std::shared_ptr<const std::vector<std::uint8_t>> bytes;
};

/** A 64-bit value as sixteen lowercase hexadecimal digits. */
inline std::string hex_digits_64(std::uint64_t value) {
    static constexpr char digits[] = "0123456789abcdef";
    std::string text(16, '0');
    for (std::size_t index = 0; index < text.size(); ++index)
        text[index] = digits[(value >> (60u - 4u * index)) & 0xfu];
    return text;
}

/**
 * The name bytes package under where a program selects them by content at
 * run time: their 64-bit FNV-1a hash as sixteen hexadecimal digits, then
 * their length. `contentKey` (src/content-key.ts) computes the same text.
 */
inline std::string content_key(const std::vector<std::uint8_t>& bytes) {
    return hex_digits_64(fnv1a_64(bytes)) + "-" + std::to_string(bytes.size());
}

/** Texture2D's per-device URL/options cache, projected onto native samplers. */
inline std::string file_texture_cache_key(const std::string& path,
                                          const TextureSamplerState& sampler, bool invert_y,
                                          bool srgb, bool premultiply_alpha) {
    std::string key = path;
    key.push_back('\0');
    for (const auto value :
         {static_cast<unsigned>(sampler.min_filter), static_cast<unsigned>(sampler.mag_filter),
          static_cast<unsigned>(sampler.mipmap_mode), static_cast<unsigned>(sampler.address_u),
          static_cast<unsigned>(sampler.address_v), static_cast<unsigned>(sampler.max_lod != 0),
          static_cast<unsigned>(invert_y), static_cast<unsigned>(srgb),
          static_cast<unsigned>(premultiply_alpha)}) {
        key.push_back(static_cast<char>(value));
    }
    return key;
}

/**
 * A texture built from bytes the caller supplied (`pixels-texture.ts`).
 *
 * Unlike a file texture there is nothing to decode: the compiler baked the
 * module's own bytes, so these are the RGBA texels themselves and the size is
 * the caller's rather than an image header's.
 */
struct PixelsTexture {
    /** Shared by every copy; queue writes advance their version. */
    PixelsTexels rgba;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    /** Whether the RGBA8 bytes are sampled through the sRGB format view. */
    bool srgb = false;
    /** Object identity shared by copies bound into sprite descriptors. */
    std::uint64_t identity = 0;
    TextureSamplerState sampler{};
    // The `Texture2D` properties a scene writes on the result before binding
    // it: the per-texture transform `enableMaterialUvTransform` reads, and
    // the texture-object `invertY` that both that transform and
    // `isStandardUvInverted` fold.
    TextureUvTransform uv_transform{};
    bool uv_invert_y = false;
    /** `Texture3D.depth` (`createTexture3DFromPixels`): present exactly when the texture is
     *  `dimension: "3d"`, its texels x fastest, then y, then z. */
    std::optional<std::uint32_t> depth;
    /** True when `rgba` holds single-channel `r8unorm` texels (`createFogVolumeDensityTexture`). */
    bool single_channel = false;
};

/** The texels, sampler, transform and encoding a `PixelsTexture` uploads, of either dimension. */
inline TextureData pixels_texture_image(const PixelsTexture& texture) {
    TextureData data;
    data.bytes = texture.rgba.bytes();
    data.pixels = texture.rgba.state();
    data.pixels_version = texture.rgba.version();
    data.rgba_width = texture.width;
    data.rgba_height = texture.height;
    data.sampler = texture.sampler;
    data.uv_transform = texture.uv_transform;
    data.uv_invert_y = texture.uv_invert_y;
    data.srgb = texture.srgb;
    return data;
}

/** Where a 2D texture is read, a `Texture3D` refuses: only a 3d view samples one. */
inline void require_planar_pixels_texture(const PixelsTexture& texture) {
    if (texture.depth)
        throw std::runtime_error("A Texture3D binds only to a texture binding with a 3d view.");
}

/** `textures` where 2D textures are read, each checked by `require_planar_pixels_texture`. */
inline std::vector<PixelsTexture> planar_pixels_textures(std::vector<PixelsTexture> textures) {
    for (const PixelsTexture& texture : textures)
        require_planar_pixels_texture(texture);
    return textures;
}

/** The texture record a 2D `PixelsTexture` binds as. */
inline TextureData pixels_texture_data(const PixelsTexture& texture) {
    require_planar_pixels_texture(texture);
    return pixels_texture_image(texture);
}

/**
 * A render-target texture facade entering Texture2D plain-data storage
 * (`retained_render_texture`).
 */
struct RenderTexture {
    std::shared_ptr<RenderTextureData> source;
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    /** JavaScript Texture2D object identity for array search and aliases. */
    std::uint64_t identity = 0;
    TextureUvTransform uv_transform{};
    bool uv_invert_y = false;
};

/**
 * A sprite renderer's target texture entering Texture2D plain-data storage
 * (`createRenderTexture2D`, `bbl::ir::sprite_render_texture`).
 */
struct SpriteRenderTexture {
    SpriteRenderTextureHandle handle{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    /** JavaScript Texture2D object identity for array search and aliases. */
    std::uint64_t identity = 0;
    TextureUvTransform uv_transform{};
    bool uv_invert_y = false;
};

/** A CSM shadow generator's receiver depth-array texture (`getCsmReceiverTexture`). */
struct CsmReceiverTexture {
    ShadowGeneratorHandle generator{};
    std::uint32_t width = 0;
    std::uint32_t height = 0;
    std::uint64_t identity = 0;
    TextureUvTransform uv_transform{};
    bool uv_invert_y = false;
};

/**
 * The 1x1 rgba8unorm texture record a `SolidTexture` uploads as: four rounded
 * channels sampled through `getBilinearSampler` (linear min/mag, no mipmap,
 * clamp-to-edge).
 */
inline TextureData solid_texture_data(const SolidTexture& texture) {
    TextureData data;
    data.bytes.assign(texture.texel.begin(), texture.texel.end());
    data.rgba_width = 1;
    data.rgba_height = 1;
    data.sampler.min_filter = TextureFilter::linear;
    data.sampler.mag_filter = TextureFilter::linear;
    data.sampler.mipmap_mode = TextureMipmapMode::nearest;
    data.sampler.address_u = TextureAddressMode::clamp;
    data.sampler.address_v = TextureAddressMode::clamp;
    data.sampler.max_lod = 0.0f;
    data.uv_transform = texture.uv_transform;
    data.uv_invert_y = texture.uv_invert_y;
    return data;
}

/** The texture record a `RenderTexture` facade binds as. */
inline TextureData render_texture_data(const RenderTexture& texture) {
    TextureData data;
    data.render_source = texture.source;
    data.uv_transform = texture.uv_transform;
    data.uv_invert_y = texture.uv_invert_y;
    return data;
}

inline bool operator==(const FileTexture& left, const FileTexture& right) {
    return left.identity == right.identity;
}

inline bool operator==(const PixelsTexture& left, const PixelsTexture& right) {
    return left.identity == right.identity;
}

inline bool operator==(const SolidTexture& left, const SolidTexture& right) {
    return left.identity == right.identity;
}

inline bool operator==(const RenderTexture& left, const RenderTexture& right) {
    return left.identity == right.identity;
}

inline bool operator==(const SpriteRenderTexture& left, const SpriteRenderTexture& right) {
    return left.identity == right.identity;
}

inline bool operator==(const CsmReceiverTexture& left, const CsmReceiverTexture& right) {
    return left.generator.value == right.generator.value;
}

// Texture2D is one upstream interface with multiple reached producers. Plain
// data records therefore keep each source as its own alternative without
// changing the source type.
using StoredTexture = std::variant<FileTexture, PixelsTexture, SolidTexture, RenderTexture,
                                   SpriteRenderTexture, CsmReceiverTexture>;

struct LightCookieOptions {
    StoredTexture texture{};
    Vec3d position{0.0, 0.0, 0.0};
    Vec3d right{1.0, 0.0, 0.0};
    Vec3d up{0.0, 1.0, 0.0};
    std::array<double, 4> uv_rect{0.0, 0.0, 1.0, 1.0};
    Vec3d color{1.0, 1.0, 1.0};
    bool gamma_space = true;
};

struct LightCookieRecord : LightCookieOptions {
    LightHandle light{};
};

struct FogVolumeOptions {
    std::string name = "fog-volume";
    std::string shape = "box";
    Vec3 size{1.0f, 1.0f, 1.0f};
    bool has_bounds = false;
    Vec3 bounds_min{};
    Vec3 bounds_max{};
    std::string space = "world";
    bool enabled = true;
    double density = 0.0;
    double max_density = 0.0;
    Color3 albedo{1.0f, 1.0f, 1.0f};
    double height = 0.0;
    double height_falloff = 0.0;
    double edge_fade = 0.0;
    std::string blend_mode = "additive";
    bool has_distance_fade = false;
    std::array<double, 2> distance_fade{0.0, 0.0};
    std::optional<StoredTexture> density_mask_texture{};
    Vec3 density_mask_tiling{1.0f, 1.0f, 1.0f};
    Vec3 density_mask_offset{0.0f, 0.0f, 0.0f};
    std::string density_source_name{};
    std::uint32_t density_uniform_float_count = 0;
    FogSourceCallbacks density_callbacks{};
};

struct FogVolumeRecord {
    std::string name = "fog-volume";
    std::string shape = "box";
    Vec3 size{1.0f, 1.0f, 1.0f};
    bool has_bounds = false;
    Vec3 bounds_min{};
    Vec3 bounds_max{};
    std::string space = "world";
    bool enabled = true;
    bool visible = true;
    double density = 0.0;
    double max_density = 0.0;
    Color3 albedo{1.0f, 1.0f, 1.0f};
    double height = 0.0;
    double height_falloff = 0.0;
    double edge_fade = 0.0;
    std::string blend_mode = "additive";
    bool has_distance_fade = false;
    std::array<double, 2> distance_fade{0.0, 0.0};
    std::optional<PixelsTexture> density_mask_texture{};
    Vec3 density_mask_tiling{1.0f, 1.0f, 1.0f};
    Vec3 density_mask_offset{0.0f, 0.0f, 0.0f};
    std::string density_source_name;
    std::uint32_t density_source_id = 0;
    std::uint32_t density_uniform_offset = 0;
    std::uint32_t density_uniform_float_count = 0;
    FogSourceCallbacks density_callbacks{};
    std::uint32_t mask_slot = 0;
    // SceneNode TRS lanes
    Vec3d position{0.0, 0.0, 0.0};
    Vec3 rotation{0.0f, 0.0f, 0.0f};
    Vec3 scaling{1.0f, 1.0f, 1.0f};
    bool has_rotation_quaternion = false;
    Vec4 rotation_quaternion{0.0f, 0.0f, 0.0f, 1.0f};
    std::uint64_t world_matrix_version = 1;
};

/**
 * A render target's texture in plain data: the reference its facade
 * (`retained_render_texture`) keeps, or nullptr for a texture of another
 * source.
 */
[[nodiscard]] inline const RenderTextureRef* stored_render_texture(const StoredTexture& texture) {
    const auto* render = std::get_if<RenderTexture>(&texture);
    return render && render->source ? &render->source->reference : nullptr;
}

/** A solid texture in plain data (`createSolidTexture2D`), or nullptr. */
[[nodiscard]] inline const SolidTexture* stored_solid_texture(const StoredTexture& texture) {
    return std::get_if<SolidTexture>(&texture);
}

/** A sprite renderer's target in plain data (`bbl::ir::sprite_render_texture`): its handle, or nullptr. */
[[nodiscard]] inline const SpriteRenderTextureHandle*
stored_sprite_render_texture(const StoredTexture& texture) {
    const auto* target = std::get_if<SpriteRenderTexture>(&texture);
    return target ? &target->handle : nullptr;
}

[[nodiscard]] inline const ShadowGeneratorHandle*
stored_csm_receiver_texture(const StoredTexture& texture) {
    const auto* csm = std::get_if<CsmReceiverTexture>(&texture);
    return csm ? &csm->generator : nullptr;
}

/** Whether the pin's `Texture2D._sampleType` of a texture is "depth": a CSM receiver's, or a target's depth. */
[[nodiscard]] inline bool stored_texture_is_depth(const StoredTexture& texture) {
    const auto* render = stored_render_texture(texture);
    return stored_csm_receiver_texture(texture) || (render && render->depth_only);
}

/** Normalizes a `SolidTexture` to its 1x1 `FileTexture` upload record with identity preserved. */
[[nodiscard]] inline FileTexture solid_file_texture(const SolidTexture& solid) {
    FileTexture normalized;
    normalized.data = solid_texture_data(solid);
    normalized.width = solid.width;
    normalized.height = solid.height;
    normalized.identity = solid.identity;
    return normalized;
}

/**
 * The `FileTexture` payload of a file- or solid-storage `StoredTexture`: a
 * loaded `FileTexture` as it is, or a `SolidTexture` normalized to its 1x1
 * upload record with its identity preserved.
 */
[[nodiscard]] inline FileTexture stored_file_texture(const StoredTexture& texture) {
    if (const auto* file = std::get_if<FileTexture>(&texture))
        return *file;
    if (const auto* solid = std::get_if<SolidTexture>(&texture))
        return solid_file_texture(*solid);
    throw std::bad_variant_access();
}

/** The texture record a texture of any storage binds as. */
inline TextureData stored_texture_data(const StoredTexture& texture) {
    return std::visit(
        [](const auto& stored) -> TextureData {
            using T = std::decay_t<decltype(stored)>;
            if constexpr (std::is_same_v<T, FileTexture>) {
                return stored.data;
            } else if constexpr (std::is_same_v<T, PixelsTexture>) {
                return pixels_texture_data(stored);
            } else if constexpr (std::is_same_v<T, SolidTexture>) {
                return solid_texture_data(stored);
            } else if constexpr (std::is_same_v<T, RenderTexture>) {
                return render_texture_data(stored);
            } else {
                throw std::runtime_error(
                    "Sprite render textures bind to sprite atlases and renderers, not material slots.");
            }
        },
        texture);
}

/**
 * An HTMLVideoElement a closed scene producer made, executed at generation:
 * the frame WebGPU's `importExternalTexture` yielded from it, as RGBA8
 * texels, and the media `readyState` the scene observes. The producer's
 * own methods are the only writers of that state.
 */
struct VideoElement {
    /** RGBA8 at the external-texture sampler; no texels while the video has no current data. */
    PixelsTexture frame;
    int ready_state = 0;
};
using VideoHandle = std::shared_ptr<VideoElement>;
/** `HTMLMediaElement.HAVE_CURRENT_DATA`. */
inline constexpr int video_have_current_data = 2;

/** `createExternalTexture`'s `{ video }` record; its identity is the record's. */
struct ExternalTexture {
    VideoHandle video;
};
using ExternalTextureHandle = std::shared_ptr<const ExternalTexture>;

/**
 * One texture a `MaterialPlugin` binds (`plugin-bridge-shared.ts`).
 *
 * `getSamplers()` declares the binding pair and `bindTextures(out)` fills
 * it, so what the record has to carry is the texture payload, whose own
 * encoding its view takes -- what every material slot binds, without the
 * source dimensions a decoded file also reports. Both reached producers
 * land here: `createTexture2DFromPixels` texels (which
 * `TextureData::rgba_width`/`rgba_height` mark) and a loaded image.
 */
struct MaterialPluginTexture {
    TextureData data{};
    std::string texture_name{};
    std::string sampler_name{};
};

struct ModelVertex {
    Vec3 position{};
    Vec3 normal{0.0f, 1.0f, 0.0f};
    Vec4 tangent{1.0f, 0.0f, 0.0f, 1.0f};
    Vec2 uv{};
    Vec2 uv2{};
    Vec4 color{1.0f, 1.0f, 1.0f, 1.0f};
    std::array<std::uint16_t, 4> joints{};
    Vec4 weights{};
    std::array<std::uint16_t, 4> joints1{};
    Vec4 weights1{};
};

/**
 * A primitive's own topology, as the pin's own index
 * (`pbr-primitive-topology.ts`: 1 points, 2 lines, 3 line-strip).
 *
 * A triangle strip is not an enumerator because the loader expands one into
 * the triangle list it describes -- the single non-triangle mode that has an
 * exact triangle-list spelling. `gltf-feature-primitive.ts` keeps the index
 * on the mesh as a ready-made `GPUPrimitiveState`; here it rides the
 * geometry, because that is the record the loader fills and the render plan
 * copies from.
 */
enum class MeshTopology : std::uint8_t {
    triangles,
    points,
    lines,
    line_strip,
};

/** Authored GPUPrimitiveState partial; applied over the material's PBR defaults. */
struct MeshPrimitiveState {
    MeshTopology topology = MeshTopology::triangles;
    std::optional<bool> cull_none;
    std::optional<bool> clockwise_front_face;
};

/**
 * One morph target of `ModelGeometry::morph_positions`/`morph_normals`, read
 * as the pin's flat `Float32Array` lanes (`deltas[v * 3 + k]`).
 */
struct MorphTargetLanes {
    const std::vector<std::vector<Vec3>>& targets;
    std::size_t target;
    [[nodiscard]] float operator[](std::size_t lane) const {
        const Vec3& delta = targets.at(target).at(lane / 3);
        switch (lane % 3) {
        case 0:
            return delta.x;
        case 1:
            return delta.y;
        default:
            return delta.z;
        }
    }
};

/** One influencing bone's eight bind-space box corners (the pin's `BoneCornerBox`). */
struct SkinnedBoneCorners {
    std::uint32_t bone_index = 0;
    /** 8 corners x xyz, at the pin's Float32Array width. */
    std::array<float, 24> corners{};
};

/**
 * enableSkeletonShadows' per-geometry cache: the used bones' bind boxes and
 * their union, built from the skin lanes at `source` for `bone_count` bones.
 */
struct SkinnedBoneBounds {
    const void* source = nullptr;
    std::size_t bone_count = 0;
    std::vector<SkinnedBoneCorners> boxes;
    std::array<std::array<float, 3>, 2> base{};
};

struct MeshAttributeCapacities {
    double position = 0, normal = 0, uv = 0, uv2 = 0, tangent = 0, color = 0;
};

struct ModelGeometry {
    /** Source procedural streams own one tightly packed allocation. */
    bool owned_packed_geometry = false;
    /** Byte capacities of the source's separate GPU attribute allocations. */
    MeshAttributeCapacities attribute_capacities;
    /**
     * The mesh's own local vertex lanes, which the GPU receives unchanged:
     * a node's world reaches the vertex stage as `mesh.world`, never through
     * these (`upstream::mesh_world_matrix`).
     */
    std::vector<ModelVertex> vertices;
    /** GPU-only attribute writes leave retained CPU geometry unchanged. */
    std::optional<std::vector<ModelVertex>> render_vertices_override;
    /** Physical GPU indices may differ from retained active CPU indices. */
    std::optional<std::vector<std::uint32_t>> render_indices_override;
    /** Source capacity metadata and scratch are independent of uploaded bytes. */
    std::optional<double> vertex_capacity, index_capacity;
    std::optional<js::U32Array> index_scratch;
    std::uint64_t index_version = 0;
    std::vector<std::vector<Vec3>> morph_positions;
    // Each morph target's own delta AABB, filled on first use by the
    // shadow header's ensure_morph_target_ranges and then kept. Upstream
    // this is a WeakMap cache keyed on the mesh and invalidated when its
    // positions or target list change; a geometry's deltas cannot change
    // once loaded, so there is nothing here to invalidate. It stays empty
    // until a scene enables morph-target shadows.
    //
    // `mutable` because it is memoization of immutable data and nothing
    // else: the caster collector reads the engine through a const
    // reference -- the fit observes the scene rather than changing it --
    // and folding a delta buffer's own AABB cannot make that observation
    // differ. The alternative is folding it afresh every frame for every
    // target, which is what the pin's cache exists to avoid.
    mutable std::vector<std::array<Vec3, 2>> morph_bounds;
    // enableSkeletonShadows' bone boxes, filled on first use. Upstream the
    // cache is per mesh and invalidated when its positions or skin streams
    // change identity; here the skin lives in these vertices, so the cache
    // keys on them and a scene skeleton's attachment, which rewrites their
    // lanes in place, drops it. `mutable` as `morph_bounds` is.
    mutable SkinnedBoneBounds skinned_bones;
    std::vector<std::vector<Vec3>> morph_normals;
    std::vector<std::vector<Vec3>> morph_tangents;
    std::vector<std::uint32_t> indices;
    MeshTopology topology = MeshTopology::triangles;
    bool has_tangents = false;
    bool cpu_uv2s = false;
    bool cpu_tangents = false;
    bool cpu_colors = false;
    /**
     * `mesh._gpu.hasUv` / `hasColor`, which `writeAttributeFlags` puts in
     * the node mesh block's spare lanes for `MeshAttributeExistsBlock`.
     *
     * Every vertex carries all five lanes here, so these say what the
     * SOURCE supplied rather than what the buffer holds: a stream nothing
     * filled is zeros, and the block's whole job is to substitute its own
     * fallback for it instead. The uv default is `true` because the pin's
     * own flag is `hasUv === false ? 0 : 1` — an unset one counts as
     * present, which is what every procedural factory produces.
     */
    bool has_uvs = true;
    /** `mesh._flatNormal`: a glTF primitive without NORMAL, whose lane holds generated normals. */
    bool gltf_flat_normals = false;
    /** A glTF primitive's TEXCOORD_1 stream, whether or not the CPU keeps it (`cpu_uv2s`). */
    bool gltf_uv2s = false;
    bool has_vertex_colors = false;
    /**
     * The object-local box of the vertices, which a Mesh's
     * `boundMin`/`boundMax` hold where its producer gives them.
     */
    Vec3 bounds_min{};
    Vec3 bounds_max{};
    /** Bumped after each in-place procedural attribute upload. */
    std::uint64_t attribute_version = 0;
    /**
     * Coalesced dirty element subrange since the last synchronized GPU upload.
     * `base_version` records the geometry version when this range was cleared;
     * a GPU mesh can apply the partial slice only when `!full` and its own
     * uploaded version equals `base_version`.
     */
    struct DirtyRange {
        std::size_t begin = 0;
        std::size_t end = 0;
        std::uint64_t base_version = 0;
        bool full = true;

        void mark_range(std::size_t range_begin, std::size_t range_end) noexcept {
            if (full || range_begin >= range_end)
                return;
            if (begin == end) {
                begin = range_begin;
                end = range_end;
            } else {
                begin = std::min(begin, range_begin);
                end = std::max(end, range_end);
            }
        }
        void mark_all() noexcept {
            full = true;
            begin = 0;
            end = 0;
        }
        void clear(std::uint64_t current_version) noexcept {
            full = false;
            begin = 0;
            end = 0;
            base_version = current_version;
        }
        [[nodiscard]] bool can_partial(std::uint64_t gpu_version,
                                       std::size_t element_count) const noexcept {
            return !full && gpu_version == base_version && end <= element_count;
        }
    };
    mutable DirtyRange dirty_vertices;
    mutable DirtyRange dirty_indices;
    /**
     * Mesh records whose `geometry` names this slot. A factory gives each
     * mesh its own slot; only an imported-root clone copies a record and so
     * shares one. The count is what lets a removal free the slot without
     * scanning every record the engine ever created.
     */
    std::uint32_t owners = 1;
};

/**
 * Returns a vector's storage. `v = {}` picks the initializer-list
 * assignment, which empties the vector and keeps its capacity; swapping
 * with an empty vector is what frees the bytes.
 */
template <typename T> void release_storage(std::vector<T>& storage) {
    std::vector<T>().swap(storage);
}

/**
 * Frees every array a retired geometry holds, keeping its bounds, topology
 * and versions for a retired record that still names it. Measured on the
 * voxel sprint: 188 retired chunk geometries held 46.7 MB under the
 * assignment form this replaces.
 */
inline void release_geometry_storage(ModelGeometry& geometry) {
    release_storage(geometry.vertices);
    geometry.render_vertices_override.reset();
    geometry.render_indices_override.reset();
    geometry.vertex_capacity.reset();
    geometry.index_capacity.reset();
    geometry.index_scratch.reset();
    release_storage(geometry.morph_positions);
    release_storage(geometry.morph_bounds);
    geometry.skinned_bones = {};
    release_storage(geometry.morph_normals);
    release_storage(geometry.morph_tangents);
    release_storage(geometry.indices);
    geometry.dirty_vertices.mark_all();
    geometry.dirty_indices.mark_all();
}

/**
 * A scene-graph node with a TRS and children, the port's `TransformNode`.
 *
 * Upstream it is not its own type at all: `TransformNode` is a pure alias
 * for `SceneNode`, and `createTransformNode` delegates to
 * `createSceneNode`, so a node carries exactly the transform lanes a mesh
 * carries and composes its local matrix through the same
 * `composeTrsLocalMatrix`. The field names match `MeshRecord` for that
 * reason: one emitted composition serves both.
 */
/**
 * A source `boolean | undefined` flag whose projection is `!== false`: a
 * node's `visible`, a mesh's `pickable`.
 */
struct MeshVisibility {
    std::optional<bool> value;
    double version = 0.0;
    MeshVisibility() = default;
    MeshVisibility(std::nullopt_t) {}
    MeshVisibility(bool visible) : value(visible) {}
    MeshVisibility(js::Nullable<bool> visible) {
        if (visible.has_value())
            value = *visible;
    }
    MeshVisibility& operator=(bool visible) {
        value = visible;
        return *this;
    }
    MeshVisibility& operator=(std::nullopt_t) {
        value.reset();
        return *this;
    }
    MeshVisibility& operator=(js::Nullable<bool> visible) {
        if (visible.has_value())
            value = *visible;
        else
            value.reset();
        return *this;
    }
    operator bool() const { return value.value_or(true); }
    bool operator==(bool visible) const { return value && *value == visible; }
    bool operator!=(bool visible) const { return !(*this == visible); }
    js::Nullable<bool> source_value() const {
        return value ? js::Nullable<bool>{*value} : js::Nullable<bool>{};
    }
};

struct TransformNodeMatrixCache {
    std::optional<js::F32Array> local, world, trs_owner;
    js::F32Array world_owner = js::F32Array(std::size_t{16});
};

struct TransformNodeRecord {
    MeshVisibility visible;
    /** Bumped each time `create_transform_node` reuses this slot. */
    std::uint32_t generation = 0;
    /** The import whose `buildNodeHierarchy` made this node (`imported_hierarchy_unlinked`). */
    AssetHandle import_owner{};
    /** Whether the program set this imported node's parent link (`set_scene_node_parent`). */
    bool import_linked = false;
    /** Whether this node is the glTF loader's synthetic conversion root (`_gltfScaffolding === "root"`). */
    bool gltf_scaffolding_root = false;
    /** Raw JSON of `node.extras` (or `asset.extras` for root), for `ExtrasAsMetadata`. */
    std::optional<std::string> gltf_extras_json;
    /** Whether `reclaim_transform_nodes` reclaimed this record. */
    bool retired = false;
    std::string name;
    Vec3d position{};
    Vec3 rotation{};
    Vec4 rotation_quaternion{0.0f, 0.0f, 0.0f, 1.0f};
    bool has_rotation_quaternion = false;
    Vec3 scaling{1.0f, 1.0f, 1.0f};
    /**
     * `SceneNode._localMatrix`: a glTF `matrix` node's raw local, or the
     * exact affine local setParent keeps. While set it IS the local
     * transform and the TRS lanes are ignored; a TRS write clears it unless
     * `local_matrix_locked` (`_localMatrixLocked`) holds, which only
     * setParent releases.
     */
    std::optional<js::F32Array> local_matrix;
    bool local_matrix_locked = false;
    mutable std::shared_ptr<TransformNodeMatrixCache> matrix_cache;
    /** The node this one hangs under, or none — `IParentable.parent`. */
    TransformNodeHandle parent{};
    /**
     * The traversal list `node.children` holds. Upstream a direct
     * `child.parent = node` write drives the transform math and leaves
     * `children` alone, so the two are recorded apart here as well.
     */
    std::vector<TransformNodeChild> children;
    /**
     * What the parent SETTER registered, which is the pin's own
     * `_addChild`: the list `invalidate()` recurses into when this node's
     * transform is marked dirty. Kept apart from `children` because
     * upstream keeps them apart -- a scene may write the link without
     * ever pushing the traversal entry, and the transform must still
     * follow.
     */
    std::vector<MeshHandle> parented_meshes;
    std::vector<TransformNodeHandle> parented_nodes;
    /** Lights whose `parent` is this node, invalidated with it. */
    std::vector<LightHandle> parented_lights;
    /** Bumped by every transform write, which is what a child's world recomposes against. */
    std::uint64_t transform_version = 0;
};

/** Source CPU typed-array owners, independent of uploaded vertex bytes. */
struct MeshCpuStreams {
    std::optional<js::F32Array> positions, normals, uvs, uvs2, tangents, colors;
    std::optional<js::U32Array> indices;
};

namespace upstream {
struct ShadowBoundsCache;
}

/**
 * One side of a mesh's object-local bound override: unset, a fixed vector
 * (`mesh.boundMin = [...]` or a retired mesh's retained geometry box), or a
 * live reader over an array scene code may still mutate.
 */
using MeshBoundOverride = std::variant<std::monostate, Vec3, std::function<Vec3()>>;

struct MorphTargetData;
using MorphTargets = std::shared_ptr<MorphTargetData>;

struct MeshRecord {
    mutable std::shared_ptr<upstream::ShadowBoundsCache> shadow_bounds_cache;
    std::shared_ptr<MeshCpuStreams> cpu_streams;
    /** The compiled factory accepts optional streams resolved at runtime. */
    bool runtime_attribute_features = false;
    /**
     * The pinned Mesh name: the factory literal (`"sphere"`, `"box"`, …),
     * the caller's string for createMeshFromData, the glTF loader's
     * `json.meshes[node.mesh].name || gltf_mesh_<i>`, or whatever the
     * scene assigned. Scene code finds meshes by it.
     */
    std::string name;
    /** `Mesh.id`, the key of a light's id sets; empty for none. */
    std::string id;
    /**
     * The glTF node wrapper's SceneNode name. A flattened mesh record stands
     * in for both that wrapper and its renderable child, so recursive scene
     * lookup checks this lane before the mesh's independently authored name.
     */
    std::string scene_node_name;
    /**
     * Whether the producer set the pin's `mesh.boundMin`/`boundMax`:
     * `createMeshFromData` when its positions fold a finite box, the glTF
     * loader for every primitive; a .babylon mesh carries neither. The box
     * itself is the geometry's object-local `bounds_*`; a scene's own writes
     * ride the overrides.
     */
    bool has_bounds = false;
    // The pin holds a node's translation as three JavaScript numbers, and
    // at large-world coordinates the float32 ULP is half a unit -- enough
    // to move a silhouette before the eye-relative subtraction can recover
    // anything. Rotation and scaling stay float: they are small by
    // construction and every consumer reads them at that width.
    Vec3d position{};
    Vec3 rotation{};
    Vec4 rotation_quaternion{0.0f, 0.0f, 0.0f, 1.0f};
    Vec3 scaling{1.0f, 1.0f, 1.0f};
    /**
     * `SceneNode._localMatrix`: the exact affine local setParent keeps, which
     * may hold a shear no TRS spells. While set it IS the local transform; a
     * TRS write clears it (`node_trs_written`).
     */
    std::optional<std::array<float, 16>> local_matrix;
    // `mesh.receiveShadows`. A composition key for the Standard and PBR
    // families, whose variants carry the sampling code -- and a per-draw
    // VALUE for the node family, whose receiver mixes its factor by the
    // `meshU.receivesShadow` lane instead. One record field serves both:
    // the two composed families never read it.
    bool receives_shadows = false;
    // Scene-code boundMin/boundMax replace the corresponding object-local
    // bound carried by the pinned Mesh. Keep each side optional because the
    // public object permits either property to be assigned independently:
    // absent, a fixed vector, or a live reader over an array scene code may
    // still write. Retirement releases the geometry but not the Mesh's own
    // bounds, so it moves the box the mesh has here (`retire_mesh_record`).
    // `mesh_local_bounds` is the one reader of the pair.
    MeshBoundOverride bounds_min_override{};
    MeshBoundOverride bounds_max_override{};
    /**
     * `IParentable.parent`: the node whose world matrix this mesh composes
     * under. Upstream any entity may parent to any other; the reached
     * slice is a mesh under a transform node.
     */
    TransformNodeHandle transform_parent{};
    /**
     * The mesh parent installed by `setParent`, plus the public traversal
     * list that function keeps in sync. Mesh and transform-node handles live
     * in different native tables, so retaining both identities avoids an
     * ambiguous integer handle while covering the pin's shared SceneNode
     * parent surface.
     */
    MeshHandle parent{};
    std::vector<MeshHandle> children;
    /** The world-matrix state's private child registry for dirty pushes. */
    std::vector<MeshHandle> parented_meshes;
    /**
     * The world of the scene node this record composes under when that node
     * has no record of its own: an imported asset's node chain, RH-to-LH
     * root included (`gltf-parser.ts#computeNodeWorldMatrix`), or a .babylon
     * mesh's parent nodes. A loader writes it; an animated glTF node's pose
     * pass rewrites it. Absent for every factory mesh, whose world is its
     * own TRS under its parents.
     */
    std::optional<std::array<float, 16>> parent_world;
    /** The import that made this mesh (`imported_hierarchy_unlinked`). */
    AssetHandle import_owner{};
    /** Whether the program set this imported mesh's parent link (`set_scene_node_parent`). */
    bool import_linked = false;
    /**
     * Whether setParent moved this mesh out of the tree of the flattened
     * import that loaded it (`flattened_root_meshes`).
     */
    bool left_import_root = false;
    /**
     * A `parent` naming no record of this port: the pin's
     * IWorldMatrixProvider, any object with `worldMatrix` and
     * `worldMatrixVersion`. Both read through the program's own property
     * access; the world composes under `provider_world()` and
     * `refresh_world_matrix_providers` polls `provider_version()`. The
     * identity is the object's, for the setter's unchanged-parent return;
     * `provider_object` is the program's own object (an `ir::Value`), what
     * `mesh.parent` reads back, none for a camera.
     */
    std::function<std::array<float, 16>()> provider_world;
    std::function<double()> provider_version;
    const void* provider_identity = nullptr;
    std::shared_ptr<const void> provider_object;
    std::optional<double> provider_seen_version;
    /** The provider's world read when its version last moved (the pin's cached world). */
    std::optional<std::array<float, 16>> provider_world_snapshot;
    /**
     * `mesh.parent = light` (`set_mesh_light_parent`): the world composes
     * under the light's, read live through `light_world_matrix`. Upstream a
     * light is a tagged host that pushes invalidation, which the light's own
     * writes do here (`mark_light_children_dirty`).
     */
    LightHandle light_parent{};
    /** Lights whose `parent` is this mesh, invalidated with it. */
    std::vector<LightHandle> parented_lights;
    MaterialHandle material{};
    std::uint32_t geometry = invalid_handle;
    std::optional<double> topology_index;
    std::optional<double> primitive_features;
    std::optional<MeshPrimitiveState> primitive_override;
    /**
     * Whether `removeFromScene` retired this record. The pin lets the
     * JavaScript collector drop a removed mesh's arrays; here the removal
     * releases the record's share of its geometry (the bytes themselves
     * once no other record shares the slot), so a later `addToScene` of
     * the same mesh refuses by name rather than drawing nothing or
     * releasing a sharer's geometry twice.
     */
    bool retired = false;
    /** Whether `offer_retired_mesh_slot` offered this retired record's slot. */
    bool slot_offered = false;
    /** The lease the tables that name this mesh share (`name_mesh`). */
    std::weak_ptr<const MeshNameLease> names;
    /** A live record's own share of `names`: naming a live mesh allocates once. */
    MeshName live_name;
    /** Bumped each time `store_mesh_record` reuses this slot. */
    std::uint32_t generation = 0;
    /**
     * The generated shader-feature table row this mesh's draws read, which
     * `store_mesh_record` assigns (`MeshCompositionRows`). A clone copies
     * its source's record and so keeps its source's row.
     */
    std::uint32_t composition_feature_row = invalid_handle;
    // An imported root's edit relative to the root the loader composed into
    // `parent_world`: the loaded root is the pin's `__root__` transform node,
    // which this port does not keep, so its live TRS rides every record of
    // the asset and composes on the left of `parent_world`.
    Vec3d outer_position{};
    Vec3d outer_rotation{};
    Vec3d outer_scaling{1, 1, 1};
    Vec4d outer_rotation_quaternion{0, 0, 0, 1};
    bool outer_has_rotation_quaternion = false;
    std::uint64_t transform_version = 0;
    /** Identity of the last native renderable built for this mesh. */
    std::uint64_t renderable_generation = 0;
    bool has_rotation_quaternion = false;
    bool gpu_deformation = false;
    /**
     * Whether this mesh's bone palette rides the pin's own per-bone
     * texture (a composed skeleton variant) rather than the 64-matrix
     * uniform array. The transcribed vertex stage cannot read a palette
     * that large, so the block it would read is left at the identity and
     * the draw takes its deformation from the pinned stage instead.
     */
    bool pinned_bone_palette = false;
    /**
     * The skin palette flag for VAT and deformation transport. A source
     * test of `mesh.skeleton` reads skeleton_attached below.
     */
    bool skinned = false;
    /**
     * Whether the pin's `mesh.skeleton` / `mesh.morphTargets` would be set
     * by the loader or a scene skeleton attachment, in every build: a
     * skinned node with joint and weight streams, a primitive with targets.
     */
    bool skeleton_attached = false;
    bool morph_targets_attached = false;
    /** Raw JSON of `primitive.extras ?? gltfMesh.extras ?? node.extras`, for `ExtrasAsMetadata`. */
    std::optional<std::string> gltf_extras_json;
    /**
     * Whether scene code attached morph targets (`createMorphTargets`):
     * deformation picking keys its morph projection on the attachment.
     */
    bool scene_morph_targets = false;
    MorphTargets morph_targets;
    bool has_vertex_alpha = false;
    /**
     * `mesh.vat`, one object with every clone of the mesh. Set by
     * `attachVat`, which also drops the live skeleton -- so a record carrying
     * this one deforms from the baked texture and its `bone_matrices` are no
     * longer written or read.
     */
    std::shared_ptr<VatData> vat;
    /**
     * The front-face state of the geometry as stored by its factory/loader.
     * Runtime parent transforms XOR their live determinant against this
     * baseline; keeping the baseline separate prevents imported geometry
     * whose indices were already reconciled at load from being flipped twice.
     */
    bool authored_clockwise_front_face = false;
    bool clockwise_front_face = false;
    /**
     * Whether the mirrored-mesh watcher has seen this mesh, which is what
     * separates "its sign flipped" from "it was just added": the sign
     * itself is `clockwise_front_face` beside it.
     *
     * The pin keeps this per SCENE, because one mesh may belong to several
     * and a shared record would let the first scene's rebuild hide the flip
     * from the others. No reached scene shares a mesh, so it rides the
     * record here; a scene that did would need the per-scene map.
     */
    bool mirrored_seen = false;
    // Optional Mesh.renderOrder. The pinned renderer supplies its family
    // default only when this field was never assigned.
    bool has_render_order = false;
    double render_order = 0.0;
    /** `Mesh.renderOrder` as a read sees it: undefined until assigned. */
    [[nodiscard]] std::optional<double> render_order_value() const {
        return has_render_order ? std::optional<double>(render_order) : std::nullopt;
    }
    // Mesh.renderOnTop: the transparent draw list keeps a flagged mesh after
    // every other, whatever its camera distance.
    bool render_on_top = false;
    // `setMeshOpacity`'s clamped value (`_opacity ?? 1`) and its zero-opacity
    // `_skipColorDraw`, which the transparent and geometry draw loops test
    // beside visibility.
    double opacity = 1.0;
    bool skip_color_draw = false;
    // Self-visibility (scene-node.ts `visible?: boolean`, undefined = true).
    // No PICK path consults it -- `gpu-picker.ts` filters on `pickable`
    // alone -- which is the mirror of `pickable` below, and why the render
    // plan keeps a hidden mesh and only its draw lists drop one.
    // Written by scene code and by glTF KHR_node_visibility, which
    // materializes the cascade per mesh the way the pinned
    // `setSubtreeVisible` materializes it per node: the extension cascades
    // through the subtree at set time so the render path and the camera
    // bounds only test one boolean.
    MeshVisibility visible;
    // mesh.ts `pickable?: boolean`, undefined = pickable. Projected only by
    // the generated `pick_candidate`, which both backends' pick passes ask;
    // no draw path consults it, because a non-pickable mesh still renders.
    // A program reads its source value.
    MeshVisibility pickable;
    std::vector<std::array<float, 16>> bone_matrices;
    /**
     * Moves with every rewrite of `bone_matrices`; both backends upload
     * the palette texture only when it differs from the version they
     * last streamed, so a still skeleton costs no upload.
     */
    std::uint64_t bone_matrices_version = 0;
    std::shared_ptr<ThinInstancePoolData> thin_instances;
    bool source_runtime_thin_builder = false;
    // Whether the pin's `_expandWorldBounds` hook is installed: framing and
    // scene sizing then take `worldMatrix x instanceMatrix x localBounds`
    // over every instance. `enableThinInstanceWorldBounds` installs it, which
    // only the glTF GPU-instancing feature calls, on every mesh it instances.
    bool thin_instance_world_bounds = false;
    /** `Mesh._linePointCounts`: the polyline sizes a line system was built from. */
    js::Nullable<js::U32Array> line_point_counts;
    // One weight per morph target, versioned so PAL re-uploads only when
    // they change.
    std::vector<float> morph_storage_weights;
    std::uint64_t morph_weights_version = 0;
    /** Handedness sign the mesh's geometry was authored in (+1 native, -1 glTF-loaded). */
    int authored_sign = 1;
    /** Whether CPU vertex colors were retained across a glTF load (via device recovery). */
    bool gltf_cpu_colors_retained = false;
    /** `_cpuGpuIndices` is a Uint32Array: an export keeps the index width. */
    bool retains_u32_gpu_indices = false;
};

/**
 * The generated shader-feature tables' rows, by the meshes a program
 * stores. The tables list the scene's mesh creation sites in source order;
 * `store_mesh_record` hands each mesh its row as it is stored, so a row is
 * one identity whatever slot the mesh takes.
 *
 * Without runtime profiles the k-th mesh stored that is not a clone reads
 * row k. With them (a creation site that runs a generation-unknown number of
 * times) the program announces the site before its factory runs
 * (`store_next_mesh_with_profile`) and that mesh reads the site's row
 * (`profile_rows`), while every other original reads `static_rows[k]` and,
 * past those, a row after the table (`row_count + k - static_rows.size()`),
 * which the draw reads as a runtime mesh. `create_engine` installs the
 * generated rows.
 */
struct MeshCompositionRows {
    std::vector<std::uint32_t> static_rows;
    std::vector<std::uint32_t> profile_rows;
    std::uint32_t row_count = 0;
    /** Originals stored so far, profiled ones excepted. */
    std::uint32_t originals_stored = 0;
    std::optional<std::uint32_t> pending_profile;
};

inline bool has_instance_colors(const MeshRecord& mesh) {
    return mesh.thin_instances && mesh.thin_instances->colors.has_value();
}

[[nodiscard]] inline std::optional<Vec3> read_mesh_bound_override(const MeshBoundOverride& side) {
    if (const auto* value = std::get_if<Vec3>(&side))
        return *value;
    if (const auto* source = std::get_if<std::function<Vec3()>>(&side))
        return *source ? std::optional<Vec3>{(*source)()} : std::nullopt;
    return std::nullopt;
}

/** `mesh.boundMin` and `mesh.boundMax`, each absent where the pin's is `undefined`. */
struct MeshLocalBounds {
    std::optional<Vec3> minimum;
    std::optional<Vec3> maximum;
};

// ---------------------------------------------------------------------------
// Sprites (src/sprite/*). A sprite layer is pure data upstream and stays pure
// data here: the Index API writes floats into one interleaved instance buffer.
// A depth:none layer is owned by its SpriteRenderer rendering context; a
// depth-enabled layer attaches as a scene renderable and shares that scene's
// colour/depth pass, exactly as the pin separates the two arms.
// ---------------------------------------------------------------------------

/** shared/sprite-atlas.ts `SpriteFrame`: UVs in [0,1], size in pixels. */
#include <bblite/runtime/sprite-atlas-records.hpp>

enum class DepthCompare {
    never,
    less,
    equal,
    less_equal,
    greater,
    not_equal,
    greater_equal,
    always,
};

/** blend-descriptors.ts / sprite-blend.ts, as the pure data they are. */
#include <bblite/runtime/sprite-blend.hpp>

struct SplatMeshRecord {
    /**
     * A cloud is a SceneNode upstream, so it carries the same name a mesh
     * does -- and a GPU pick resolves to that name, which is the only reader
     * this port has for it.
     */
    std::string name;
    std::uint32_t vertex_count = 0;
    std::uint32_t texture_width = 0;
    std::uint32_t texture_height = 0;
    std::array<float, 3> bound_min{};
    std::array<float, 3> bound_max{};
    /** Splat centres, flat XYZ — the sort's only geometry input. */
    std::vector<float> positions;
    std::vector<float> centers_rgba;
    std::vector<float> cov_a_rgba;
    std::vector<float> cov_b_rgba;
    std::vector<float> colors_rgba;
    // A GaussianSplattingMesh is a SceneNode upstream, so its world matrix
    // is composed from the same TRS every other node's is; the port keeps
    // the same field names because one emitted composition serves both.
    // `build_splat_world` is that composition, and there is no cached
    // matrix here for the same reason the sort has no dirty flag: both
    // re-derive from the record each frame. Scene code writes all three
    // lanes (scene 127 the position, scene 125 all of them before baking
    // them away).
    Vec3 position{};
    Vec3 rotation{};
    Vec4 rotation_quaternion{0.0f, 0.0f, 0.0f, 1.0f};
    bool has_rotation_quaternion = false;
    Vec3 scaling{1.0f, 1.0f, 1.0f};
    // Retained only when reached. The wrapper shares the source ArrayBuffer
    // backing, so replacement leaves old aliases alive and unmodified. Its
    // indirection keeps the data runtime out of this renderer-wide header.
    std::shared_ptr<js::ArrayBuffer> splats_data;
    // Successful CPU update commits only. PAL refresh hooks must consume this
    // version before source updateData can be admitted after registration.
    std::uint64_t data_version = 0;
    // The spherical-harmonic degree the packaged container parsed to, and
    // the payloads `attachGaussianSplattingMeshSH` packs from it -- one
    // per rgba32uint texture, in binding order after the four above.
    // Upstream reads `mesh.shDegree` off the parse and forks the whole
    // pipeline on it; here the fork happened at generation, so a cloud
    // with none leaves both of these at their empty defaults and the
    // scene compiles no SH pipeline at all.
    std::uint32_t sh_degree = 0;
    std::vector<std::vector<std::uint8_t>> sh_textures;
};

#include <bblite/runtime/sprite-records.hpp>

/**
 * An effect texture layout's `viewDimension`: a `Texture3D` fills a 3d view
 * and a CSM receiver texture, a depth array, a 2d-array one.
 */
enum class EffectViewDimension {
    texture_2d,
    texture_2d_array,
    texture_3d,
};

struct EffectTextureSlot {
    std::string name;
    /** The descriptor's binding number, which `setEffectTexture` also matches. */
    std::uint32_t binding = 0;
    bool depth_texture = false;
    EffectViewDimension view_dimension = EffectViewDimension::texture_2d;
    SolidTexture texture{};
    /** Shared CPU texels retain their identity and live upload versions. */
    std::optional<PixelsTexture> pixels_texture;
    /** A render target's texture, resolved where a frame graph records the pass. */
    std::optional<RenderTextureRef> render_texture;
    /**
     * A CSM receiver texture (`getCsmReceiverTexture`): the generator's depth
     * array and comparison sampler, resolved where a scene records the pass.
     */
    std::optional<ShadowGeneratorHandle> csm_texture;
    bool set = false;
};

/** A slot whose texture and sampler a pass resolves when it records, not when it uploads. */
inline bool effect_slot_binds_per_draw(const EffectTextureSlot& slot) {
    return slot.render_texture || slot.csm_texture;
}

/**
 * One `EffectWrapper`: which composed module it draws and what fills the
 * bind group the descriptor declared.
 *
 * The module, the layout and the pipeline state were settled at generation
 * (`upstream::effect_variants`), so what a record carries is only the two
 * things a scene writes after creation -- the uniform bytes and the bound
 * textures.
 */
struct EffectWrapperRecord {
    std::uint32_t variant = 0;
    /** The bytes `setEffectUniforms` wrote into the first uniform slot. */
    std::vector<float> uniform_values;
    /**
     * Set by `setEffectUniforms`, cleared once a backend that owns a uniform
     * buffer has written it -- the same split the post-process passes use
     * between mutating a parameter and uploading the block. SDL_GPU pushes
     * per command buffer and cannot skip; Dawn can.
     */
    bool uniforms_dirty = false;
    std::vector<EffectTextureSlot> textures;
    /**
     * `disposeEffectWrapper` emptied the pin's `_uniforms`; the texture
     * slots it emptied are `textures`. Creation fills every slot the
     * descriptor declares and nothing else removes one, so this is the
     * whole uniform-slot state.
     */
    bool uniform_slots_released = false;
};

/** An `EffectRenderer`: one wrapper drawn to the swapchain each frame. */
struct EffectRendererRecord {
    EffectWrapperHandle effect{};
    bool clear = false;
    Color4 clear_color{};
};

/** The options `createEffectRenderer` takes past the wrapper itself. */
struct EffectRendererOptions {
    bool clear = false;
    Color4 clear_color{};
};

#include <bblite/runtime/animation-records.hpp>

// KHR_texture_transform is per texture slot upstream: gltf-ext-uv-transform.ts
// attaches uScale/vScale/uOffset/vOffset/uAng to each texture wrapper, and each
// sample computes its own UV from that wrapper's fields, so two slots on one
// material may carry different transforms.
struct TextureTransform {
    float u_scale = 1.0f;
    float v_scale = 1.0f;
    float u_offset = 0.0f;
    float v_offset = 0.0f;
    float rotation = 0.0f;
};

struct EnvironmentState;
struct LocalCubemapRecord {
    struct Copy {
        std::uint32_t source, source_mip, source_layer, mip, layer, size;
    };
    std::vector<std::shared_ptr<const EnvironmentState>> environments;
    std::vector<std::uint32_t> uniform_data;
    std::vector<std::uint32_t> grid_data;
    std::unordered_map<std::string, std::vector<float>> material_fields;
    std::vector<Copy> copies;
    std::uint32_t width = 0, mip_count = 0, layers = 0;
    bool overrides_environment = false;
};

/** A ShaderMaterial view's table entry for a slot the view holds itself. */
inline constexpr std::uint32_t own_shader_slot = invalid_handle;

/**
 * A ShaderMaterial view's `_textureSlots` and `_storageBufferSlots`, in the
 * declaration order of shader variant `variant`: the source slot each entry
 * aliases, or `own_shader_slot` for one the view's own lists hold.
 */
struct ShaderViewSlots {
    std::uint32_t variant = invalid_handle;
    std::vector<std::uint32_t> samplers;
    std::vector<std::uint32_t> storage_buffers;
};

enum class ShaderDeclarationList : std::uint8_t;

/** A uniform declaration's `defaultValue`: its numbers, and the JavaScript value that holds them. */
struct ShaderUniformDefault {
    enum class Form : std::uint8_t { number, list, float32 };
    Form form = Form::number;
    std::vector<double> lanes;
};

struct ShaderMaterialMeta {
    struct UniformDecl {
        std::string name;
        std::string type;
        /** The default generation knows; one the run gives is the material's own (`creation_defaults`). */
        std::optional<ShaderUniformDefault> default_value;
    };
    struct StorageDecl {
        std::string name;
        std::string type;
    };
    struct SamplerDecl {
        std::string name;
        std::string sample_type;
        std::string view_dimension;
    };
    std::vector<UniformDecl> uniform_decls;
    std::vector<StorageDecl> storage_buffer_decls;
    std::vector<SamplerDecl> sampler_decls;
    std::vector<std::string> attributes;
    std::string vertex_source;
    std::string fragment_source;
};
struct MaterialRecord {
    std::uint32_t generation = 0;
    bool retired = false;
    std::uint64_t ubo_version = 0;
    std::shared_ptr<LocalCubemapRecord> local_environment;
    /** Material.name, copied from the authored asset when one exists. */
    std::string name;
    /** `metadata.gltf.extras` as JSON text: a glTF material's own `extras`. */
    std::optional<std::string> gltf_extras_json;
    Color3 diffuse_color{};
    Color4 base_color_factor{1.0f, 1.0f, 1.0f, 1.0f};
    // Public source arrays are distinct from the packed float render fields.
    // Null means the producer omitted the property; copies retain JS identity.
    std::shared_ptr<js::NumberStorage> source_base_color_factor{};
    std::shared_ptr<js::NumberStorage> source_diffuse_color{};
    /**
     * `baseColorFactor` written after the material was made: the pin composes the factor's
     * presence, so a write can move a PBR material to another composed row.
     */
    bool base_color_factor_written = false;
    // The family-specific public albedo property retains its original
    // Texture2D producer arm and identity, separately from upload data.
    std::optional<StoredTexture> source_albedo_texture{};
    /** A loaded material's public emissive Texture2D, when it has one. */
    std::optional<StoredTexture> source_emissive_texture{};
    bool source_colors_registered = false;
    bool source_pbr_group_builder = false;
    std::uint32_t pbr_composition_profile = invalid_handle;
    /** Whether this PBR material was loaded by the runtime GLB loader (`loader:gltf-runtime`). */
    bool runtime_gltf_material = false;
    // Standard/shader singleton keys and per-node builder closure identities.
    std::uint64_t source_group_builder = 0;
    bool source_gamma_albedo = false;
    // Source control reads retain number precision separately from GPU floats.
    bool source_transmissive = false;
    std::optional<double> source_refraction_intensity;
    /**
     * `environmentIntensity` as the material's own property: what its props or
     * a write gave it, absent otherwise, whatever the family. A PBR draw reads
     * `environment_intensity`, its writer's `?? 1`.
     */
    std::optional<double> source_environment_intensity;
    // Babylon keeps the material-wide alpha separate from the PBR base-color
    // factor. The fragment multiplies both when the factor field is composed.
    float alpha = 1.0f;
    Color3 emissive_factor{0.0f, 0.0f, 0.0f};
    // `KHR_materials_emissive_strength` folds into the factor above at load,
    // so animating either one needs both kept apart: the fragment reads the
    // product, and a pointer track rewrites whichever half it targets.
    Color3 emissive_base_factor{0.0f, 0.0f, 0.0f};
    float emissive_strength = 1.0f;
    Color3 specular_color{1.0f, 1.0f, 1.0f};
    Color3 ambient_color{};
    // Written by each Standard factory (createStandardMaterial, both .babylon
    // arms) from the pin's own literal; no other family reads it.
    float specular_power = 0.0f;
    // StandardMaterialProps.roughness, the LTC lookup roughness the
    // rect-area extension writes into material float 22; unset reads as its
    // writer's `?? 0`.
    float standard_roughness = 0.0f;
    float diffuse_level = 1.0f;
    float opacity_level = 1.0f;
    float ambient_level = 1.0f;
    float diffuse_u_scale = 1.0f;
    float diffuse_v_scale = 1.0f;
    double standard_uv_offset_x = 0.0;
    double standard_uv_offset_y = 0.0;
    float diffuse_u_offset = 0.0f;
    float diffuse_v_offset = 0.0f;
    // Per-slot glTF texture transforms. Occlusion carries its own because the
    // pin's own occlusion carrier does: `buildDefaultPbrTexturesExt` wraps the
    // occlusion textureInfo separately from the metallic-roughness one, so a
    // material whose occlusion slot declares a transform of its own samples at
    // `occlUV` while the ORM slot keeps `ormUV`. Identical for every corpus
    // material that reaches both, and the pinned pointer registry still maps an
    // animated occlusion transform onto the ORM wrapper.
    TextureTransform base_color_transform{};
    TextureTransform orm_transform{};
    TextureTransform occlusion_transform{};
    bool has_occlusion_transform = false;
    TextureTransform normal_transform{};
    TextureTransform emissive_transform{};
    TextureTransform clearcoat_transform{};
    TextureTransform clearcoat_roughness_transform{};
    TextureTransform clearcoat_normal_transform{};
    TextureTransform sheen_transform{};
    TextureTransform sheen_roughness_transform{};
    TextureTransform iridescence_transform{};
    TextureTransform iridescence_thickness_transform{};
    TextureTransform transmission_transform{};
    TextureTransform thickness_transform{};
    TextureTransform anisotropy_transform{};
    TextureTransform translucency_color_transform{};
    TextureTransform translucency_intensity_transform{};
    TextureTransform metallic_reflectance_transform{};
    TextureTransform reflectance_transform{};
    std::uint32_t diffuse_coord_index = 0;
    std::uint32_t specular_coord_index = 0;
    std::uint32_t ambient_coord_index = 0;
    // The PBR lanes below carry no initializers: every PBR record is seeded
    // from the pin's own writer defaults (`pbrMaterialRecordSeedCpp`), then
    // takes its creation options or its loader's props.
    double metallic_factor{};
    double roughness_factor{};
    float direct_intensity{};
    float environment_intensity{};
    float reflectance{};
    // KHR_materials_specular, through the pinned dielectric reflectance ext:
    // specularFactor scales the dielectric F0 and its grazing weight, and
    // specularColorFactor tints the dielectric reflectance. The fragment reads
    // them as metallicF0Factor / specularWeight / metallicReflectanceColor and
    // composes `dielectricF0 = reflectance * metallicF0Factor`, so the factor
    // is kept apart from the base reflectance rather than folded into it.
    bool has_metallic_reflectance = false;
    /** `_emissiveColor` is set (`setPbrEmissive`): `emissive_factor` is its colour. */
    bool has_emissive_color = false;
    /**
     * The `Texture2D` a lowered library made of each texture slot it read
     * (`library::material_texture`, by slot): the material holds them as the
     * pin's material holds its texture objects.
     */
    std::vector<std::shared_ptr<void>> library_textures;
    float metallic_f0_factor{};
    float specular_weight{};
    Color3 metallic_reflectance_color{};
    float normal_texture_scale{};
    float transmission_factor{};
    float index_of_refraction{};
    float thickness{};
    bool use_thickness_as_depth = false;
    Color3 attenuation_color{};
    float attenuation_distance{};
    float dispersion{};
    bool has_subsurface = false;
    float subsurface_intensity{};
    Color3 subsurface_color{};
    Color3 subsurface_diffusion_distance{};
    float subsurface_minimum_thickness{};
    float subsurface_maximum_thickness{};
    // The optional layers, present as the pin's own `isEnabled`: a material
    // whose `_clearCoat`, `_sheen` or `_iridescence` is absent or disabled
    // composes and writes no slice for it (each writer's `?.isEnabled`
    // guard), whatever its lanes hold.
    bool has_clearcoat = false;
    float clearcoat_intensity{};
    float clearcoat_roughness{};
    float clearcoat_index_of_refraction{};
    float clearcoat_normal_scale{};
    bool has_sheen = false;
    Color3 sheen_color{};
    float sheen_roughness{};
    float sheen_intensity{};
    bool shadow_only = false;
    Color3 shadow_only_color{};
    float shadow_only_opacity{};
    float shadow_only_falloff{};
    // KHR_materials_anisotropy / `setPbrAnisotropy`, written into
    // `anisotropyParams` by the extension's own writer.
    float anisotropy_intensity{};
    Vec2 anisotropy_direction{};
    bool has_anisotropy = false;
    // `setPbrLightmap`'s intensity multiplier, the one lightmap quantity
    // that is not composed into the fragment: the pin's own
    // `writeLightmapUBO` reads `material.lightmapLevel ?? 1` every time it
    // runs, so the default here is that fallback. The blend, the UV set,
    // the gamma decode and the V flip are all composition input and carry
    // no lane at all.
    float lightmap_level = 1.0f;
    float lightmap_coord_index = 1.0f;
    bool lightmap_shadowmap = false;
    // `bentNormalStrength`, which the bent-normal writer reads as
    // `?? 1`; the fragment saturates it.
    float bent_normal_strength = 1.0f;
    bool has_iridescence = false;
    float iridescence_intensity{};
    float iridescence_index_of_refraction{};
    float iridescence_minimum_thickness{};
    float iridescence_maximum_thickness{};
    bool has_ior = false;
    bool has_volume = false;
    bool skybox_mode = false;
    bool specular_aa = false;
    // `usePhysicalLightFalloff`, the pin's own default-true property. The
    // composed punctual arms carry both falloffs and select on the material
    // UBO's `lightFalloffMode`, which `_writeMaterialData` fills from here.
    bool use_physical_light_falloff = false;
    bool has_occlusion_texture = false;
    // glTF occlusionTexture.strength, which the fragment mixes toward 1. The
    // pin forces its reflectance ext on when this is animated so the mix
    // exists; ours is on the core path, so the value simply rides here.
    float occlusion_strength{};
    bool unlit = false;
    // setPbrUnlit's optional linear-RGB tint (src/material/pbr/set-unlit.ts).
    // The pin stores it only when the caller supplies one and the writer
    // reads `_unlitColor ?? [1, 1, 1]`, which the seed writes.
    Color3 unlit_color{};
    bool no_color = false;
    /** Original material copied into a no-colour/ESM view. */
    MaterialHandle source_material{};
    /**
     * How many times `rebuildMaterial` rebuilt the renderables drawing this record: a render
     * item planned under an older generation is a renderable the rebuild replaced.
     */
    std::uint64_t build_generation = 0;
    /**
     * The material a `{ ...material }` copy was made from. Unlike a view, the copy holds its own
     * values; it composes as that material does.
     */
    MaterialHandle composition_source{};
    /**
     * The composed PBR row this material's first draw resolved: the pin computes a material's
     * features on its first render and keeps them (`_renderFeatures`), so a later write changes
     * no composition. A copy keeps its source's, as the spread copies that cache.
     */
    mutable std::uint32_t composed_pbr_row = invalid_handle;
    /**
     * An ESM caster view: `createStandardEsmShadowMaterialView` clears the
     * blend bit and sets `ESM_SHADOW_OUTPUT`, so this view writes the
     * exponential depth into a colour attachment rather than nothing.
     */
    bool esm_shadow = false;
    /**
     * Which generator's caster block this view reads. `getEsmShadowView`
     * builds one view per material PER GENERATOR, closing over that
     * generator's own `_shadowParamsUBO`, so the bias and depth scale a
     * caster draw sees are its generator's.
     */
    ShadowGeneratorHandle esm_shadow_generator{};
    bool disable_lighting = false;
    bool has_emissive_render_texture = false;
    // `material.diffuseTexture = <createRenderTargetTexture output>`: the
    // Standard diffuse slot fed by another pass's colour attachment rather
    // than by decoded image bytes.
    bool has_diffuse_render_texture = false;
    // `enableMaterialUvTransform(material)`: the pin's own opt-in mark
    // (`_hasUvTx`), read back by `stdUvTransformExt._meshFeatures` and
    // therefore part of the composed variant key.
    bool has_uv_transform = false;
    // `material.plugins = [...]` on a STANDARD material: the per-signature
    // index the pin's own `registerStdPlugins` pre-bakes into the material's
    // cached `_renderFeatures`, from one, zero for a material carrying none.
    // Standard's feature computation is not extension-extensible, which is
    // why upstream bakes it and why it has to ride the record here — the
    // Standard variant key is the word `standard_material_features` derives.
    // The PBR family needs no such lane: its selector keys by material
    // index, so the composed row already carries the plugin.
    //
    // A byte, because the pin's own `PLUGIN_INDEX_MASK` reserves seven bits
    // for it: a wider field lands after the bool run below and pushes the
    // whole tail across an alignment boundary, costing eight bytes per
    // material rather than none. Generation refuses a mask this cannot hold.
    std::uint8_t plugin_signature_index = 0;
    // The textures that list's plugins bind, in the order
    // `bindPluginTextures` pushes them -- plugin by plugin, and within one
    // plugin in `bindTextures` order, which is the order its `getSamplers`
    // pairs were declared and therefore composed in. The list is per
    // MATERIAL rather than per signature, exactly as the pin's own
    // per-material plugin state is: two materials sharing one plugin shape
    // keep different texture values, and the composed variant they share
    // resolves each binding by name against this list's position.
    std::vector<MaterialPluginTexture> plugin_textures;
    using PluginUniformWriter = js::Callback<void(js::F32Array, js::Map<std::string, double>)>;
    std::shared_ptr<std::vector<PluginUniformWriter>> plugin_uniform_writers;
    mutable std::unordered_map<std::size_t, std::shared_ptr<MaterialPluginUniformState>>
        plugin_uniform_states;
    bool double_sided = false;
    /**
     * `doubleSided` as the material's own property: a glTF material always
     * has one, createPbrMaterial props only when they name it, other
     * families none.
     */
    std::optional<bool> source_double_sided{};
    // The pin's opacityFromRGB (createStandardMaterial default false; the
    // .babylon loader sets it from opacityTexture.getAlphaFromRGB,
    // load-babylon.ts TEX_SLOTS opacity extra). Feeds OPACITY_FROM_RGB in
    // _computeStandardMaterialFeatures, which selects the composed opacity
    // fragment's dot(opSample.rgb, ...) luminance arm.
    bool opacity_from_rgb = false;
    bool standard_material = false;
    bool shader_material = false;
    // A Babylon NME graph, compiled at generation by the pin's own emitter.
    // Its variant rides `shader_variant` below, which indexes whichever
    // family's table the material belongs to.
    bool node_material = false;
    std::shared_ptr<NodeMaterialInputsState> node_inputs;
    bool alpha_to_coverage = false;
    bool shader_alpha_testing = false;
    bool shader_depth_write = true;
    // Index into the material family's own generated variant table -- the
    // shader-variant one (`upstream::shader_variant_info`) or, for a node
    // material, `upstream::node_variants`. Ids are assigned in reach order
    // by the compiler and drive pipeline selection and uniform layout.
    std::uint32_t shader_variant = 0;
    std::shared_ptr<ShaderMaterialMeta> shader_meta;
    js::Nullable<double> shader_thin_instance_colors;
    std::shared_ptr<ShaderUniformState> shader_uniforms;
    mutable std::shared_ptr<ShaderUniformUploadState> shader_uniform_upload;
    // The serialized custom packet; live getShaderUniform aliases own separate slots.
    mutable std::vector<float> shader_uniform_values;
    const std::vector<float>& (*shader_uniform_snapshot)(const MaterialRecord&) = nullptr;
    double (*shader_alpha_cutoff)(const MaterialRecord&) = nullptr;
    void (*shader_packet_initialize)(const Scene&, const MaterialRecord&) = nullptr;
    /** Each declared system uniform's dependency bits, in layout order, and their union:
     *  what a packet's system writer reads and what its publication gate keys. */
    std::vector<std::uint32_t> shader_system_dependencies;
    std::uint32_t shader_system_dependency_mask = 0;
    /** Storage slots in the shader's declared order. */
    std::vector<StorageBufferHandle> shader_storage_buffers;
    /** `externalTextures` slots, keyed by the sampler slot they bind at. */
    std::vector<ExternalTextureHandle> shader_external_textures;
    /** CSM receiver textures keyed by shader sampler slot. */
    std::vector<ShadowGeneratorHandle> shader_csm_textures;
    /** Optional shader material used only by this material's shadow pass. */
    MaterialHandle shadow_caster_material{};
    // The mode the factory or loader authored: blend for a PBR `alphaBlend`
    // (the glTF BLEND arm, the shadow-only extension), a shader or node
    // graph's own blending; mask for a glTF MASK
    // cutoff. The live alpha is not folded in: the renderer buckets PBR and
    // Standard draws from the pin's own `isTransparent` over it.
    MaterialAlphaMode alpha_mode = MaterialAlphaMode::opaque;
    bool has_alpha_cutoff = false;
    float alpha_cutoff = 0.5f;
    /** A `plugins` list stored through a value, whose WGSL no variant holds: read back, never drawn. */
    std::shared_ptr<const ir::Value> uncomposed_plugins;
    /** An `alphaCutOff` stored on a material whose family draws none. */
    std::optional<double> undrawn_alpha_cutoff;
    bool soft_transparent_shadow = false;
    TextureData base_color_texture;
    /** PBR source slot presence; a factor-baked texture also fills the slot. */
    bool has_public_base_color_texture = false;
    TextureData metallic_roughness_texture;
    TextureData metallic_reflectance_texture;
    TextureData reflectance_texture;
    TextureData anisotropy_texture;
    TextureData translucency_color_texture;
    TextureData translucency_intensity_texture;
    TextureData normal_texture;
    /** KHR_materials_pbrSpecularGlossiness: RGB specular, A glossiness. */
    TextureData spec_gloss_texture;
    TextureData transmission_texture;
    TextureData thickness_texture;
    TextureData clearcoat_texture;
    TextureData clearcoat_roughness_texture;
    TextureData clearcoat_normal_texture;
    TextureData sheen_color_texture;
    TextureData sheen_roughness_texture;
    TextureData iridescence_texture;
    TextureData iridescence_thickness_texture;
    /** The file texture bound by the PBR or Standard lightmap setter. */
    TextureData lightmap_texture;
    /** `bentNormalTexture`, read once `enableBentNormals` composes its IBL term. */
    TextureData bent_normal_texture;
    TextureData emissive_texture;
    TextureData opacity_texture;
    TextureData specular_texture;
    TextureData ambient_texture;
    // Standard bump map. The pinned fragment builds a cotangent frame from
    // screen-space derivatives, so no tangent attribute is involved, and it
    // scales the interpolated normal by 1 / level before the frame is built.
    TextureData bump_texture;
    float bump_scale = 1.0f;
    /**
     * `_parallaxOcclusion`, the copy `setPbrParallaxOcclusion` or
     * `setStandardParallaxOcclusion` validated (`_copyParallaxOcclusionProps`);
     * absent while disabled.
     */
    std::optional<ParallaxOcclusionProps> parallax_occlusion;
    // Dedicated glTF occlusion texture sampled at uv2 (Babylon Lite's
    // pbr-template-ext pair for occlusionTexture.texCoord == 1).
    TextureData occlusion_texture;
    bool occlusion_texture_uv2 = false;
    /** Replacing an admitted texture slot detaches existing animation captures. */
    std::uint64_t orm_texture_generation = 0;
    std::uint64_t occlusion_texture_generation = 0;
    // Texture-less base color baked to the pinned 8-bit sRGB texel
    // (uploadBaseColorFactorTexture); the hardware decode of these
    // bytes is the browser's effective base color. None where the slot
    // holds no texture: a draw then samples `white_texel`.
    std::optional<std::array<std::uint8_t, 4>> base_color_fallback;
    // The format of the texture `base_color_fallback` stands for when the
    // slot holds no image (an image carries its own, TextureData::srgb): the
    // glTF texture-less factor bake writes an sRGB texel
    // (gltf-pbr-builder.ts), while a scene-code solid texture is the pin's
    // createSolidTexture2D, a 1x1 rgba8unorm sampled without decode.
    bool base_color_srgb = true;
    // Texture-less metallic/roughness baked to the pinned 8-bit texel
    // (uploadOrmFactorTexture writes [255, roughness, metallic, 255]) with the
    // uniform factors left at one. Keeping the factor in the texel rather than
    // the uniform is what makes an animated factor behave: the pointer writer
    // multiplies the uniform against this texel, so a baked zero stays zero.
    // None where the slot holds no texture, as for the base color.
    std::optional<std::array<std::uint8_t, 4>> orm_fallback;
    RenderTextureRef emissive_render_texture{};
    RenderTextureRef diffuse_render_texture{};
    // The material's own texture slots, in the order the family's variant
    // table declares them: a shader material's `samplers` (`_textureSlots`
    // upstream), or a node graph's `TextureBlock`/`ImageSourceBlock`
    // bindings resolved against the scene's `textures` record. Empty for
    // every other family, and for a program that samples nothing.
    std::vector<FileTexture> shader_textures;
    /** A ShaderMaterial view's slot tables; null where the material holds every slot. */
    std::shared_ptr<const ShaderViewSlots> shader_view_slots;
    /** Sampler slots changed since their shared GPU texture upload (`shader_slot_version`). */
    std::uint64_t shader_texture_version = 0;
    /** Texture or storage slots changed since a shader bind group was built (`shader_slot_version`). */
    std::uint64_t shader_resource_version = 0;
    /** Shader slots a render target fills, resolved where each draw binds them. */
    std::vector<std::optional<RenderTextureRef>> shader_render_textures;
    /** A shader material's `transmissive` option: its draws wait for a transmission grab. */
    bool shader_transmissive = false;
    std::uint32_t reflection_cube = invalid_handle;
    float reflection_level = 1.0f;
    // The pin's 2D reflection slot: the non-cube arm of the same
    // reflectionTexture JSON slot the cube handle above consumes
    // (load-babylon.ts TEX_SLOTS reflectionTexture, `skipIf: isCube`),
    // sampled by the composed std-reflection fragment at computed
    // reflCoords rather than mesh UVs.
    TextureData reflection_texture;
    // writeStdMaterialData's rCm lane: createStandardMaterial seeds 1
    // (spherical, the fragment's `rCm < 1.5` arm); the pin's loader writes
    // 2 only for coordinatesMode === 2 (planar), load-babylon.ts.
    float reflection_coord_mode = 1.0f;
};

/** createShaderMaterial's `transmissive: true`. */
inline MaterialHandle mark_shader_material_transmissive(Engine& engine, MaterialHandle material);

inline std::uint32_t material_family_bit(const MaterialRecord& record) {
    if (record.shader_material)
        return material_family_shader;
    if (record.standard_material)
        return material_family_standard;
    return material_family_pbr;
}

/** The pin's `material._buildGroup._materialFamily` for a record. */
inline std::string_view material_family_name(const MaterialRecord& record) {
    if (record.shader_material)
        return "shader";
    if (record.node_material)
        return "node";
    return record.standard_material ? "standard" : "pbr";
}

struct LightRecord;

/** The accessors a kind's factory defines on its light: a store through one checks or derives from the value. */
struct LightAccessors {
    using Setter = void (*)(LightRecord&, double);
    Setter angle = nullptr;
    Setter width = nullptr;
    Setter height = nullptr;
    Setter intensity = nullptr;
};

struct LightRecord {
    /** The accessors of the light's kind; null for a kind of plain fields. */
    const LightAccessors* accessors = nullptr;
    /** `Light.name`: empty until the program names the light. */
    std::string name;
    LightKind kind = LightKind::directional;
    double parameter_version = 0.0;
    /**
     * A rectangular light's local width and height: JavaScript numbers its
     * `_writeLightUbo` halves and scales by the world axes.
     */
    double width = 0.0;
    double height = 0.0;
    /**
     * The node `light.parent` names (`set_light_parent`), whose
     * `parented_lights` registers this light; an invalid handle for none.
     */
    SceneNodeHandle parent_node{AssetHandle{}};
    /** Meshes whose `parent` is this light (`MeshRecord::light_parent`). */
    std::vector<MeshHandle> parented_meshes;
    /** A rectangular light's `emissionTexture`: a processed image, or null. */
    std::shared_ptr<const AreaLightImage> emission_texture;
    Vec3d position{};
    Vec3 rotation{};
    Vec3 scaling{1.0f, 1.0f, 1.0f};
    Vec4 rotation_quaternion{0.0f, 0.0f, 0.0f, 1.0f};
    bool has_rotation_quaternion = false;
    Vec3d direction{0.0, 1.0, 0.0};
    double intensity = 1.0;
    /** `Number.MAX_VALUE`, unbounded, until stored. */
    double range = std::numeric_limits<double>::max();
    // cos(angle/2) for a spot cone, which is what the pinned spot light packs
    // into its direction slot. glTF gives the half-angle directly as
    // spot.outerConeAngle, and the pinned loader doubles it into the full
    // cone angle the light stores, so the cosine of the half-angle is the
    // cosine of outerConeAngle.
    double cos_half_angle = 1.0;
    /**
     * The full cone angle the cosine above was taken of, at the width the
     * pinned factory holds it (a JavaScript number). Shading reads only the
     * cosine; a spot PCF shadow projection reads the angle itself, as the
     * perspective FOV `_computeSpotLightMatrix` builds its volume from. It
     * is written wherever `cos_half_angle` is, so the two never disagree.
     */
    double angle = 0.0;
    // Spot falloff exponent. The pinned Standard lighting function raises the
    // cone cosine to it, so a higher value sharpens the edge. A glTF spot
    // carries no exponent and the PBR path shades cones by inverse-square
    // falloff instead, which never reads this.
    double exponent = 1.0;
    Color3d diffuse_color{};
    Color3d specular_color{};
    Color3d ground_color{0.0, 0.0, 0.0};
    // A parent matrix is resolved at each read so ancestor motion stays live.
    std::function<std::array<float, 16>()> parent_world_matrix;
    /** `includedOnlyMeshIds` and `excludedMeshIds`, joined with `MeshRecord::id` at each read. */
    std::unordered_set<std::string> included_mesh_ids;
    std::unordered_set<std::string> excluded_mesh_ids;
    /**
     * `light.shadowGenerator`. The pin's `ShadowTask` walks `scene.lights`
     * and renders each light's generator, and `standard-renderable.ts`
     * collects the receiver slots from the same walk, so the generator
     * hangs off the light in both directions.
     */
    ShadowGeneratorHandle shadow_generator{};
};

// `{ x, y }` as src/camera/geospatial-limits.ts holds the pitch-disable
// scale: two JavaScript numbers, so two doubles.
struct GeospatialScale {
    double x = 0.0;
    double y = 0.0;
};

/**
 * `GeospatialLimits` (src/camera/geospatial-limits.ts): the bounds a
 * geospatial camera clamps yaw, pitch and radius against.
 *
 * Every member is a JavaScript number the pinned `createGeospatialLimits`
 * writes -- including the two yaw bounds, which default to -/+Infinity and
 * which a double holds exactly -- so the record is left zero-initialised and
 * the generated factory fills it from the pin's own literal.
 * `pitch_disabled_radius_scale` is the pin's nullable `{ x, y }`: absent is
 * the documented "full pitch at every radius" arm.
 */
struct GeospatialLimits {
    double planet_radius = 0.0;
    double radius_min = 0.0;
    double radius_max = 0.0;
    double pitch_min = 0.0;
    double pitch_max = 0.0;
    double yaw_min = 0.0;
    double yaw_max = 0.0;
    std::optional<GeospatialScale> pitch_disabled_radius_scale;
};

// Every scalar the pinned camera factories hold is a plain JavaScript
// number, and `src/camera/camera.ts` reads them into the view and
// projection writers in that precision. The record therefore keeps
// doubles, and `camera_world_matrix` performs the single store the pinned
// `allocateMat4()` cache performs -- into float32 by default, and into
// float64 under the high-precision matrix a floating-origin engine asks
// for, which is the width `getViewMatrix` then reads the basis back at.
struct PlatformTouchEvent;
struct CameraControlAttachment {
    std::weak_ptr<SceneState> scene;
    bool dragging = false;
    bool panning = false;
    /**
     * The SDL mouse buttons held. A browser fires pointerdown for the first
     * button of a chord and pointerup when the last one is released, so the
     * handlers see one gesture per chord.
     */
    std::uint32_t buttons = 0;
    /** What a held finger's PointerEvents name it by. */
    struct Contact {
        double pointer_id = 0;
        bool primary = false;
    };
    /** Each finger held, by SDL's touch and finger ids. */
    std::map<std::pair<std::uint64_t, std::uint64_t>, Contact> contacts;
    std::vector<std::string_view> listeners;
    std::function<void(const PlatformMouseEvent&)> pointer_down, pointer_move;
    std::function<void()> pointer_up;
    /** Takes the DOM deltaY. */
    std::function<void(double)> wheel;
    std::function<void(const PlatformTouchEvent&)> touch_start, touch_move, touch_end;
    std::function<void(std::string_view)> key_down, key_up;
    js::Callback<void(double)> update;
    std::function<bool(const PlatformMouseEvent&)> should_handle_pointer_down;
    std::function<bool()> external_drag_active;
    std::function<bool()> external_pick_pending;
    [[nodiscard]] bool listens(std::string_view name) const {
        return std::find(listeners.begin(), listeners.end(), name) != listeners.end();
    }
};
struct CameraControlBindings {
    std::vector<std::shared_ptr<CameraControlAttachment>> entries;
};
struct CameraControlOptions {
    std::function<bool(const PlatformMouseEvent&)> should_handle_pointer_down;
    std::function<bool()> external_drag_active;
    std::function<bool()> external_pick_pending;
    bool keyboard = true;
};
/**
 * An object a program stored whole over a camera's `target`. The camera then
 * holds it as any object: its writes do not mark the camera's transform dirty.
 */
struct CameraTargetObject {
    CameraTargetObject() = default;
    CameraTargetObject(const CameraTargetObject&) = delete;
    CameraTargetObject& operator=(const CameraTargetObject&) = delete;
    virtual ~CameraTargetObject() = default;
    [[nodiscard]] virtual Vec3d read() const = 0;
    virtual void write(double Vec3d::* component, double value) = 0;
    /** Calls the object's own `set`. */
    virtual void set(Vec3d value) = 0;
};
struct CameraRecord {
    double world_matrix_version = 0.0;
    /** The world matrix as last composed, and the version it was composed at (`_cachedWorld`). */
    mutable std::array<double, 16> world_cache{};
    mutable std::optional<double> world_cache_version;
    mutable double projection_revision = 0.0;
    mutable double projection_fov = std::numeric_limits<double>::quiet_NaN();
    mutable double projection_near = std::numeric_limits<double>::quiet_NaN();
    mutable double projection_far = std::numeric_limits<double>::quiet_NaN();
    // Public F32 matrix aliases retain their camera-owned storage across table growth.
    // Allocation is lazy; generated pinned getters own every cache read and write.
    mutable std::optional<js::F32Array> view_cache, projection_cache, view_projection_cache;
    mutable std::optional<double> view_cache_version;
    mutable std::optional<double> projection_cache_version, projection_cache_aspect;
    mutable std::optional<double> view_projection_cache_version, view_projection_cache_aspect;
    bool limits_installed = false;
    CameraKind kind = CameraKind::arc_rotate;
    Vec3d position{};
    // The pose, projection and control scalars below start at zero: the
    // generated factories write every one their camera kind reads, from the
    // factory's arguments and the pin's own literal (`createArcRotateCamera`
    // alpha/beta/radius/target plus its projection and control defaults,
    // `createFreeCamera` its projection, speed, sensitivity and inertia,
    // `createGeospatialCamera` its projection). A record no factory built
    // is not a camera: the pin's no-camera arms are explicit at their use.
    double alpha = 0.0;
    double beta = 0.0;
    double radius = 0.0;
    /** The factory's own observable target; `camera_target` reads the one in force. */
    Vec3d target{};
    std::shared_ptr<CameraTargetObject> target_object;
    Vec3d up_vector{0.0, 1.0, 0.0};
    double fov = 0.0;
    double near_plane = 0.0;
    double far_plane = 0.0;
    double inertia = 0.0;
    double panning_inertia = 0.0;
    double angular_sensibility = 0.0;
    double speed = 0.0;
    double free_yaw = 0.0;
    double free_pitch = 0.0;
    double panning_sensibility = 0.0;
    double wheel_precision = 0.0;
    double inertial_alpha_offset = 0.0;
    double inertial_beta_offset = 0.0;
    double inertial_radius_offset = 0.0;
    double inertial_panning_x = 0.0;
    double inertial_panning_y = 0.0;
    std::optional<double> lower_alpha_limit;
    std::optional<double> upper_alpha_limit;
    std::optional<double> lower_beta_limit;
    std::optional<double> upper_beta_limit;
    std::optional<double> lower_radius_limit;
    std::optional<double> upper_radius_limit;
    // Null orthographic planes derive from the half-extent and viewport aspect.
    bool orthographic = false;
    double ortho_half_height = 1.0;
    std::optional<double> ortho_left, ortho_right, ortho_bottom, ortho_top;
    /**
     * The `_camera` glTF loader feature's naming: `def.name ?? camera<idx>`
     * on an imported camera, the record default (empty) on a scene-created
     * one — matching the pin, whose scene cameras leave `name` unset.
     */
    std::string name;
    /**
     * An imported glTF camera is the pin's FreeCamera parented under its
     * `<name>_fixup` transform: `getWorldMatrix` composes
     * `parent_world × local` through the pinned multiply, so the record
     * carries the fixup node's composed world. The loader writes it — once
     * for a baked (unreachable) node, per pose for a live one.
     */
    bool has_parent_world = false;
    std::array<float, 16> parent_world{};
    /**
     * `camera.viewport` — absent on a camera that draws the whole target,
     * which is every camera the pin does not give one. Both readers ask
     * for it exactly where upstream asks `const v = camera?.viewport`:
     * `upstream::effective_aspect_ratio` scales the target ratio by it,
     * and each backend's scene pass sets the viewport and scissor
     * `upstream::resolve_camera_viewport` resolves it to.
     */
    std::optional<NormalizedViewport> viewport;
    /**
     * Geospatial orientation (src/camera/geospatial-camera.ts). The pinned
     * factory describes a pose by the anchored ECEF `center` it orbits plus
     * `yaw`, `pitch` and `radius`, and derives `_lookAt` from them; the
     * `radius`, `position` and `up_vector` above are the same fields the
     * other two factories write, so only these four and the limits are new.
     * `target` carries the pin's own `center3` (`position + _lookAt`), which
     * is what its local-matrix writer looks towards.
     */
    Vec3d center{};
    double yaw = 0.0;
    double pitch = 0.0;
    Vec3d look_at{};
    GeospatialLimits limits;
    /** `_cancelFly`: ends the fly-to in flight, empty while none is. */
    js::Callback<void()> cancel_fly;
};

/** A camera's `target` as its pinned readers see it. */
[[nodiscard]] inline Vec3d camera_target(const CameraRecord& camera) {
    return camera.target_object ? camera.target_object->read() : camera.target;
}

struct Scene;
struct FrameGraphContext;

// One glTF animation as scene code addresses it, mirroring the group
// src/animation/animation-group.ts builds per clip. The play state lives with
// the clip inside the owning asset's runtime; this record carries what a scene
// reads and the coordinates the operations need to reach it.
struct AnimationGroupRecord {
    std::string name;
    std::uint32_t asset = invalid_handle;
    std::size_t clip = 0;
    /** `AnimationGroup.weight`: what the weighted mixer contributes it at. */
    double weight = 1.0;
    std::weak_ptr<PropertyAnimationManagerRecord> animation_owner;
    double duration = 0;
    double frame_rate = 0;
    AnimationGroupOrder animation_order;
    double start_time = 0;
};

/**
 * One bone's local-transform override, the pin's own `BoneOverride`
 * (`src/skeleton/bone-control.ts`), at the slice this port reaches.
 *
 * Upstream the mask carries four bits and the record carries the
 * translation, rotation and scale each of the first three replaces.
 * `setBoneVisible` is the one lowered mutator here, so no override this
 * port can build carries anything but the hidden bit -- the lanes arrive
 * with the setters that fill them. The mask itself stays, because the
 * pin's own show arm is written on it: clear the bit, and drop the
 * override once the mask is empty.
 */
struct BoneOverride {
    std::uint32_t mask = 0;
};

/**
 * One joint node of a skeleton, in the skin's own `joints` order.
 *
 * `name` is the glTF node's name, or the pin's `bone_<nodeIndex>`
 * fallback; `node_index` is the key every override is stored under, which
 * is what makes an override reach across skins through the hierarchy.
 */
struct BoneRecord {
    std::string name;
    std::uint32_t node_index = 0;
};

/**
 * A skinned model's skeleton -- one per glTF skin instance, surfaced on
 * `AssetContainer.skeletons` once the scene reached `enableBoneControl`.
 *
 * The overrides themselves live on the owning asset, because upstream's
 * map is asset-wide and one bake refreshes every skinned mesh of the file.
 */
struct SkeletonRecord {
    std::uint32_t asset = invalid_handle;
    std::vector<BoneHandle> bones;
    /** `Skeleton._byName`: the bone each name answers. */
    std::unordered_map<std::string, BoneHandle> bones_by_name;
};

/**
 * A skeleton a scene authored in code (`skeleton/create-skeleton.ts`).
 *
 * Upstream this is a GPU resource -- the per-bone rgba32float palette
 * texture plus the joint and weight vertex buffers -- shared by every mesh
 * assigned it, and `updateSkeletonBoneMatrices` rewrites the one texture
 * that all of them sample. Here the palette rides each attached mesh
 * record, which is where both backends' upload already reads it from, so
 * this record holds the shared per-vertex streams and the list of meshes
 * that took them: a live update writes the store here and then every
 * attached record, which is the one texture write upstream performs.
 *
 * It is deliberately NOT `SkeletonRecord` beside it: that one is the
 * opt-in bone-control chunk's per-skin handle over a loaded glTF, whose
 * bones are nodes of an asset hierarchy. These two never meet in one
 * scene, and giving them one handle would let `getBoneByName` be asked
 * for a joint this record does not have.
 */
struct SceneSkeletonRecord {
    /** Four joint indices per vertex, as `createSkeleton` received them. */
    std::vector<std::uint16_t> joints;
    /** Four weights per vertex, in the same order. */
    std::vector<float> weights;
    std::uint32_t bone_count = 0;
    /**
     * The authored palette. Unlike the glTF pose pass's product this is
     * exactly what the scene passed: the pin composes
     * `finalWorld = mesh.world * influence`, and a scene that writes its
     * own bone matrices keeps its mesh transform on the record.
     */
    std::vector<std::array<float, 16>> bone_matrices;
    /** Every mesh `mesh.skeleton = ...` handed this skeleton. */
    std::vector<MeshHandle> meshes;
};

/** One attached `KHR_interactivity` graph; the generated flow-graph unit defines it. */
struct FlowGraphRuntime;

/** One graph a glTF document declares: `container.flowGraphs[index]`. */
struct FlowGraphHandle {
    AssetHandle asset{};
    std::uint32_t index = 0;
};

struct AssetMeshWalks {
    // Absent for producers whose entity list is already their mesh storage.
    std::optional<std::vector<std::size_t>> scene;
    std::vector<std::vector<std::size_t>> collectors;
};

struct GltfAnimationRuntimeState;

struct AssetRecord {
    std::vector<MeshHandle> meshes;
    bool has_synthetic_root = false;
    // Source traversals, separate from loader-order storage.
    // A cloned root shares the indices and maps them to its own mesh handles.
    std::shared_ptr<const AssetMeshWalks> source_mesh_walks{};
    std::vector<LightHandle> lights;
    /** Lights whose `parent` is this imported root, invalidated with it. */
    std::vector<LightHandle> parented_lights;
    /**
     * The cameras the `_camera` loader feature instantiated, one per
     * referencing glTF node in node order — `AssetContainer.cameras`.
     */
    js::Array<CameraHandle> cameras;
    // The synthetic root's own transform for a hierarchy clone. The cloned
    // mesh records carry it as `outer_position`/`outer_rotation`; these
    // values preserve absolute assignment and clone-of-clone semantics.
    Vec3d root_position{};
    Vec3d root_rotation{};
    Vec3d root_scaling{-1, 1, 1};
    Vec4d root_rotation_quaternion{0, 0, 0, 1};
    double root_quaternion_version = 0;
    double root_synced_quaternion_version = -1;
    /**
     * The pin's own hierarchy (`buildNodeHierarchy`), carried when scene
     * code writes imported node transforms: the synthetic `__root__`, whose
     * TRS is the root edit above, and one transform node per glTF node,
     * indexed by node, under which each primitive hangs as an identity-TRS
     * child. Empty otherwise, when the loaded worlds are flattened onto the
     * meshes and the root edit composes as their outer transform.
     */
    TransformNodeHandle root_node{};
    std::vector<TransformNodeHandle> nodes;
    /**
     * load-gltf.ts buildNodeHierarchy fills `children` only; addToScene sets
     * the parent links. Until the root is added, an imported node's or
     * mesh's `worldMatrix` reads its own local matrix. A program setting
     * each link itself (`set_scene_node_parent`) links the hierarchy with
     * its last one; `linked_import_nodes` counts those set so far, of the
     * `import_nodes` under the root (counted at the first).
     */
    bool hierarchy_linked = false;
    std::size_t linked_import_nodes = 0;
    std::size_t import_nodes = 0;
    CameraHandle camera{};
    ClearColor clear_color{};
    bool has_camera = false;
    bool has_clear_color = false;
    std::function<void(double)> animation_tick;
    std::function<void(double)> animation_seek;
    std::shared_ptr<GltfAnimationRuntimeState> source_animation;
    std::function<void(std::size_t, double, bool)> animation_tick_group;
    js::Callback<void(double)> before_render_hook;
    /**
     * Registers a cloned mesh with this asset's animation runtime, where
     * its source has a binding there: the pin's clones retain the same
     * skeleton and morph resources, which the controller keeps posing.
     */
    std::function<void(MeshHandle, MeshHandle)> clone_mesh_animation;
    js::Callback<void(Scene&)> scene_setup;
    std::map<std::weak_ptr<SceneState>, js::Callback<void()>,
             std::owner_less<std::weak_ptr<SceneState>>>
        scene_cleanups;
    /**
     * `KHR_interactivity`'s view of the file, filled only when the asset
     * carries graphs: `mesh._gltfNodeIndex` per entry of `meshes`, each
     * node's own meshes and children, the glTF material index the pointer
     * accessors name, and the per-node visibility flag the pinned
     * extension materialized and the graph's setter cascades.
     */
    std::vector<std::size_t> mesh_nodes;
    std::vector<std::vector<MeshHandle>> node_meshes;
    std::vector<std::vector<std::size_t>> node_children;
    std::vector<MaterialHandle> materials;
    std::vector<MeshVisibility> node_visible;
    /**
     * `container.flowGraphs`: the graphs the document declares, in graph
     * order, filled at load; the generated flow-graph unit runs them.
     */
    js::Array<FlowGraphHandle> flow_graphs;
    /**
     * `container.flowGraphRuntimes`: the runtimes the latest addToScene
     * attached for this asset, one per graph in graph order. Assigned per
     * add and kept past the scene's disposal, as the pin keeps its
     * resolved array.
     */
    js::Array<std::shared_ptr<FlowGraphRuntime>> flow_graph_runtimes;
    /**
     * `AssetContainer._gaussianSplats`: the clouds the pinned
     * `KHR_gaussian_splatting` feature contributed, one per GS primitive, in
     * document order. The loader builds them; `scene_setup` registers them,
     * which is where upstream fills the same list.
     */
    js::Array<SplatMeshHandle> gaussian_splats;
    /** This asset's clips, in the document's own animation order. */
    js::Array<AnimationGroupHandle> animation_groups;
    /** Sets one clip's isPlaying, through the loader's own runtime. */
    std::function<void(std::size_t, bool)> set_clip_playing;
    /** Sets one clip's _stopped, which decides whether a seek reaches it. */
    std::function<void(std::size_t, bool)> set_clip_stopped;
    std::function<bool(std::size_t)> clip_stopped;
    /** Sets one clip's currentTime in seconds. */
    std::function<void(std::size_t, double)> set_clip_time;
    /**
     * The pin's `goToFrame` on one clip: the frame, and whether the caller
     * passed `engine`. Without it a stopped glTF group's controller is not
     * ticked, with it the pose lands anyway.
     */
    std::function<void(std::size_t, double, bool)> animation_go_to_frame;
    /** VAT binding lookup over the group's shared glTF skeleton bindings. */
    std::function<bool(MeshHandle)> animation_has_skeleton;
    /** Source goToFrameCpu, which seeks without publishing GPU palettes. */
    std::function<void(std::size_t, double)> animation_cpu_go_to_frame;
    /** Shared CPU bone palette folded into this mesh's native VAT coordinates. */
    std::function<std::vector<std::array<float, 16>>(MeshHandle)> animation_bone_palette;
    /** Sets one clip's loopAnimation, which the weighted mixer reads. */
    std::function<void(std::size_t, bool)> set_clip_loop;
    /** Sets one clip's speedRatio, which its own advance scales by. */
    std::function<void(std::size_t, double)> set_clip_speed_ratio;
    /**
     * Stores one clip's AnimationGroupMask, which its controller resolves
     * against the asset's node names at its next tick.
     */
    std::function<void(std::size_t, const std::vector<std::string>&, bool)> set_clip_mask;
    // Marks one clip additive at its reference time (the pin's
    // `group._additive = { referenceTime }`); filled by the generated
    // loader only when the additive mixer is compiled in.
    std::function<void(std::size_t, double)> set_clip_additive;
    /**
     * `AssetContainer.skeletons`: the skeletons the opt-in bone-control
     * chunk built for this file, empty for every other scene.
     */
    js::Array<SkeletonHandle> skeletons;
    /**
     * The asset-wide overrides, one slot per glTF node -- the pin keys its
     * `_overrides` map by node index for the same reason, since a single
     * skin is often split across meshes and an override may reach across
     * skins through the hierarchy. A zero mask is an absent entry, which is
     * exactly what the pin's own `delete` leaves behind, and a dense table
     * is what makes its `size() > 0` gate structural: the bake walks these
     * nodes either way.
     */
    std::vector<BoneOverride> bone_overrides;
    std::unordered_map<std::size_t, std::vector<float>> bone_world_overrides;
    /**
     * The pin's eager bake: recompute this file's node hierarchy from rest
     * plus overrides and refresh every skinned mesh's palette. Filled only
     * by a loader compiled with bone control.
     */
    std::function<void()> bake_skeletons;
};

inline std::vector<std::size_t> asset_mesh_indices(std::size_t count,
                                                   const std::vector<double>& entries) {
    std::vector<std::size_t> indices;
    indices.reserve(entries.size());
    for (const auto number : entries) {
        if (!(number >= 0 && number < static_cast<double>(count)) || std::floor(number) != number)
            throw std::runtime_error("Invalid source mesh walk index.");
        indices.push_back(static_cast<std::size_t>(number));
    }
    return indices;
}

/** Scene registration can select a subset and can visit the same mesh again. */
inline void install_asset_scene_meshes(AssetRecord& asset, const std::vector<double>& entries) {
    auto indices = asset_mesh_indices(asset.meshes.size(), entries);
    auto walks = std::make_shared<AssetMeshWalks>();
    if (asset.source_mesh_walks)
        walks->collectors = asset.source_mesh_walks->collectors;
    walks->scene = std::move(indices);
    asset.source_mesh_walks = std::move(walks);
}

/** Install validated permutations over a loader's native mesh collection. */
inline void install_asset_mesh_walks(AssetRecord& asset,
                                     const std::vector<std::vector<double>>& rows) {
    auto walks = std::make_shared<AssetMeshWalks>();
    if (asset.source_mesh_walks)
        walks->scene = asset.source_mesh_walks->scene;
    walks->collectors.reserve(rows.size());
    for (const auto& entries : rows) {
        auto& walk = walks->collectors.emplace_back();
        if (entries.empty())
            continue;
        if (entries.size() != asset.meshes.size())
            throw std::runtime_error("Invalid source mesh walk size.");
        std::vector<bool> seen(asset.meshes.size());
        walk = asset_mesh_indices(asset.meshes.size(), entries);
        for (const auto index : walk) {
            if (seen[index])
                throw std::runtime_error("Repeated source mesh walk index.");
            seen[index] = true;
        }
    }
    asset.source_mesh_walks = std::move(walks);
}

struct HierarchyInstancePoolBinding {
    MeshHandle mesh{};
    js::F32Array matrices;
    std::array<float, 16> mesh_world{};
    std::array<float, 16> mesh_world_inverse{};
};

/** Engine-owned state for the pin's fixed-capacity hierarchy instance pool. */
struct HierarchyInstancePoolRecord {
    AssetHandle root{};
    double capacity = 0;
    double count = 0;
    js::Array<MeshHandle> meshes;
    std::vector<HierarchyInstancePoolBinding> bindings;
    std::array<float, 16> scratch{};
};

/**
 * Which pinned generator built a shadow map.
 *
 * The two PCF arms share everything the receiver sees -- the same
 * `depth32float` map, the same comparison sampler, the same
 * `createShadowFragment` binding types -- and differ only in the projection
 * their light-space matrix is fitted with, which is why every consumer that
 * asks about a generator's RESOURCES tests for the ESM arm alone.
 */
#include <bblite/runtime/shadow-records.hpp>

enum class UiStyleSelectorKind : std::uint8_t {
    Sequence,
    Class,
    Id,
    CompoundClass,
    ClassDescendantTag,
    IdDescendantClass,
    /** `tag.class`, the element's own tag gated on one of its classes. */
    TagClass,
    /** `tag > .class`, an immediate parent tag and child class. */
    TagChildClass,
};

enum class UiScrollbarPart : std::uint8_t { None, Scrollbar, Thumb, Track, Button, Corner };
enum class UiRangePart : std::uint8_t { None, Thumb, Track };
enum class UiOrientation : std::uint8_t { Any, Portrait, Landscape };
/** A pointing device's precision, as the pointer media feature names it. */
enum class PointerPrecision : std::uint8_t { None, Coarse, Fine };

/** The primary pointing device, as the pointer and hover media features report it. */
struct InputCapabilities {
    PointerPrecision pointer = PointerPrecision::None;
    bool hover = false;
    bool operator==(const InputCapabilities&) const = default;
};

/** The device state the preference and input media features read. */
struct UiMediaDevice {
    bool reduced_motion = false;
    InputCapabilities input{};
    bool operator==(const UiMediaDevice&) const = default;
};

/**
 * A media query's device features, each absent when the query does not
 * name it: `prefers-reduced-motion` (true: reduce), `hover` and `pointer`.
 */
struct UiMediaCondition {
    std::optional<bool> reduced_motion{};
    std::optional<bool> hover{};
    std::optional<PointerPrecision> pointer{};
    bool operator==(const UiMediaCondition&) const = default;
    [[nodiscard]] bool empty() const { return !reduced_motion && !hover && !pointer; }
    [[nodiscard]] bool names_input() const { return hover || pointer; }
    [[nodiscard]] bool matches(const UiMediaDevice& device) const {
        return (!reduced_motion || *reduced_motion == device.reduced_motion) &&
               (!hover || *hover == device.input.hover) &&
               (!pointer || *pointer == device.input.pointer);
    }
};

/** A media query's viewport bounds, in CSS pixels and inclusive; negative for none. */
struct UiViewportBounds {
    double max_width = -1.0;
    double min_width = -1.0;
    double max_height = -1.0;
    double min_height = -1.0;
    [[nodiscard]] bool empty() const {
        return max_width < 0.0 && min_width < 0.0 && max_height < 0.0 && min_height < 0.0;
    }
    [[nodiscard]] bool matches(double width, double height) const {
        return (max_width < 0.0 || width <= max_width) && (min_width < 0.0 || width >= min_width) &&
               (max_height < 0.0 || height <= max_height) &&
               (min_height < 0.0 || height >= min_height);
    }
};
/** The media feature that names each viewport bound. */
inline constexpr std::pair<std::string_view, double UiViewportBounds::*> ui_viewport_features[] = {
    {"max-width", &UiViewportBounds::max_width},
    {"min-width", &UiViewportBounds::min_width},
    {"max-height", &UiViewportBounds::max_height},
    {"min-height", &UiViewportBounds::min_height},
};

enum class UiSelectorTestKind : std::uint8_t {
    Tag,
    Id,
    Class,
    Attribute,
    Equals,
    Hover,
    Active,
    Focus,
    FocusVisible,
    FocusWithin,
    Disabled,
    Checked,
    NthChild,
    NthLastChild,
    NthOfType,
    NthLastOfType,
    OnlyChild,
    OnlyOfType,
    Root,
    Empty,
    Not,
    Is,
    Where,
    Has,
    /** The element a query runs on; the root where none does. */
    Scope,
    Lang,
};
enum class UiSelectorRelation : std::uint8_t { Self, Descendant, Child, Next, Following };
struct UiSelectorStep;
struct UiSelectorTest {
    UiSelectorTestKind kind;
    std::string name;
    std::string value;
    std::vector<std::vector<UiSelectorStep>> alternatives{};
    std::int32_t a = 0, b = 0;
};
struct UiSelectorStep {
    UiSelectorRelation relation;
    std::vector<UiSelectorTest> tests;
};
#include <bblite/runtime/ui-selector-parser.hpp>

enum class UiGeneratedPart : std::uint8_t { None, Before, After, Placeholder };
enum class UiContentPartKind : std::uint8_t { Text, Attribute };
struct UiContentPart {
    UiContentPartKind kind;
    std::string value;
};
struct UiGeneratedContent {
    bool enabled = false;
    std::vector<UiContentPart> parts{};
};

/**
 * One compiler-validated stylesheet rule.
 *
 * The typed selector is deliberately smaller than CSS. It is sufficient to
 * serialize an exact RmlUi selector and to inspect private structural
 * adaptation metadata without adding a browser selector engine to the PAL.
 * Every member has a default, so a rule designates only its own.
 */
struct UiStyleRule {
    UiStyleSelectorKind selector = UiStyleSelectorKind::Class;
    std::string primary{};
    std::string secondary{};
    std::string tag{};
    std::string style{};
    /** The viewport bounds of the rule's media query. */
    UiViewportBounds viewport{};
    bool hover = false;
    bool focus_visible = false;
    bool active = false;
    UiScrollbarPart scrollbar = UiScrollbarPart::None;
    std::vector<UiSelectorStep> sequence{};
    UiGeneratedPart generated = UiGeneratedPart::None;
    std::optional<UiGeneratedContent> content{};
    UiRangePart range = UiRangePart::None;
    /** A negative value means no containing-block size query. */
    double container_max_width = -1.0;
    UiOrientation orientation = UiOrientation::Any;
    /** The device features of the rule's media query. */
    UiMediaCondition media{};
};

/** One event's listeners on a retained element, shared so a dispatch outlives storage growth. */
using UiEventListeners = PlatformEventListeners<void(const PlatformMouseEvent&)>;

/**
 * Compact, zero-allocation, noexcept-movable string-keyed map for small DOM maps
 * (attributes, inline style declarations, event listeners). Preserves insertion
 * order and uses order-independent equality with a positional fast path.
 */
template <typename V> class FlatStringMap {
public:
    using value_type = std::pair<std::string, V>;
    using iterator = typename std::vector<value_type>::iterator;
    using const_iterator = typename std::vector<value_type>::const_iterator;

    FlatStringMap() noexcept = default;
    FlatStringMap(const FlatStringMap&) = default;
    FlatStringMap(FlatStringMap&&) noexcept = default;
    FlatStringMap& operator=(const FlatStringMap&) = default;
    FlatStringMap& operator=(FlatStringMap&&) noexcept = default;

    [[nodiscard]] iterator begin() noexcept { return entries_.begin(); }
    [[nodiscard]] iterator end() noexcept { return entries_.end(); }
    [[nodiscard]] const_iterator begin() const noexcept { return entries_.begin(); }
    [[nodiscard]] const_iterator end() const noexcept { return entries_.end(); }
    [[nodiscard]] const_iterator cbegin() const noexcept { return entries_.cbegin(); }
    [[nodiscard]] const_iterator cend() const noexcept { return entries_.cend(); }

    [[nodiscard]] bool empty() const noexcept { return entries_.empty(); }
    [[nodiscard]] std::size_t size() const noexcept { return entries_.size(); }
    void clear() noexcept { entries_.clear(); }

    [[nodiscard]] iterator find(std::string_view key) noexcept {
        for (auto it = entries_.begin(); it != entries_.end(); ++it) {
            if (it->first == key)
                return it;
        }
        return entries_.end();
    }
    [[nodiscard]] const_iterator find(std::string_view key) const noexcept {
        for (auto it = entries_.begin(); it != entries_.end(); ++it) {
            if (it->first == key)
                return it;
        }
        return entries_.end();
    }
    [[nodiscard]] bool contains(std::string_view key) const noexcept {
        return find(key) != entries_.end();
    }
    [[nodiscard]] V& at(std::string_view key) {
        const auto it = find(key);
        if (it == entries_.end())
            throw std::out_of_range("FlatStringMap::at: key not found");
        return it->second;
    }
    [[nodiscard]] const V& at(std::string_view key) const {
        const auto it = find(key);
        if (it == entries_.end())
            throw std::out_of_range("FlatStringMap::at: key not found");
        return it->second;
    }
    template <typename K>
        requires std::is_convertible_v<const K&, std::string_view>
    [[nodiscard]] V& operator[](K&& key) {
        const std::string_view view(key);
        if (const auto it = find(view); it != entries_.end())
            return it->second;
        entries_.emplace_back(std::string(std::forward<K>(key)), V{});
        return entries_.back().second;
    }
    template <typename K, typename U>
        requires std::is_convertible_v<const K&, std::string_view>
    std::pair<iterator, bool> insert_or_assign(K&& key, U&& val) {
        const std::string_view view(key);
        if (const auto it = find(view); it != entries_.end()) {
            it->second = std::forward<U>(val);
            return {it, false};
        }
        entries_.emplace_back(std::string(std::forward<K>(key)), std::forward<U>(val));
        return {entries_.end() - 1, true};
    }
    std::size_t erase(std::string_view key) noexcept {
        const auto it = find(key);
        if (it == entries_.end())
            return 0;
        entries_.erase(it);
        return 1;
    }
    iterator erase(const_iterator pos) noexcept { return entries_.erase(pos); }

    [[nodiscard]] bool operator==(const FlatStringMap& other) const {
        if (entries_.size() != other.entries_.size())
            return false;
        bool positional = true;
        for (std::size_t i = 0; i < entries_.size(); ++i) {
            if (!(entries_[i].first == other.entries_[i].first &&
                  entries_[i].second == other.entries_[i].second)) {
                positional = false;
                break;
            }
        }
        if (positional)
            return true;
        for (const auto& [k, v] : entries_) {
            const auto found = other.find(k);
            if (found == other.end() || !(found->second == v))
                return false;
        }
        return true;
    }

private:
    std::vector<value_type> entries_;
};

/**
 * The retained UI representation produced by DOM lowering.
 *
 * This deliberately contains browser-neutral data only. RmlUi element
 * pointers and SDL_GPU resources belong to the PAL runtime built over it,
 * allowing another backend to consume the same tree later.
 */
struct UiElementRecord {
    bool retired = false;
    std::uint32_t generation = 0;
    /** What the references to the element share; none in a display's copy. */
    std::weak_ptr<const UiElementLease> lease;
    /** Readiness belongs to the application realm, not the rendered snapshot. */
    std::shared_ptr<UiImageRequest> image_request;
    /** A video element's media state (`ui_video_*`), created by its first media operation. */
    std::shared_ptr<UiMediaState> media;
    struct CanvasPoint {
        double x = 0.0;
        double y = 0.0;
    };
    /** An image's premultiplied RGBA pixels, captured by the draws that blit it. */
    struct CanvasBitmap {
        int width = 0;
        int height = 0;
        std::vector<std::uint8_t> pixels;
    };
    /** A canvas font shorthand's longhands; `families` is the CSS list as written. */
    struct CanvasFont {
        double size = 10.0;
        int weight = 400;
        bool italic = false;
        std::string families = "sans-serif";
    };
    /** Where a text's glyphs and shadow paint, in backing coordinates: the display that shapes it
     * writes it once, for the clears that follow in the program. */
    struct CanvasTextInk {
        double left = 0.0, top = 0.0, right = 0.0, bottom = 0.0;
        std::atomic<bool> known = false;
    };
    struct CanvasDrawCommand {
        enum class Kind { Fill, FillRect, Blit, Text } kind = Kind::Fill;
        /** A fill's contours one after the other, or a blit's destination quad. */
        std::vector<CanvasPoint> points;
        /** Where each contour of a fill ends in `points`; they fill by the nonzero rule. */
        std::vector<std::size_t> contour_ends;
        /** Its contours are convex and wind alike (a stroke's): opaque, each can paint alone. */
        bool convex_contours = false;
        std::string color;
        /** The pixels a blit draws, as its source had them at the call. */
        std::shared_ptr<const CanvasBitmap> bitmap;
        /** A blit's source rectangle in source pixels. */
        double source_x = 0.0;
        double source_y = 0.0;
        double source_width = 0.0;
        double source_height = 0.0;
        double destination_x = 0.0;
        double destination_y = 0.0;
        double destination_width = 0.0;
        double destination_height = 0.0;
        bool nearest_sampling = false;
        std::string text;
        CanvasFont font;
        std::string text_baseline = "alphabetic";
        std::string shadow_color = "rgba(0,0,0,0)";
        double shadow_blur = 0.0;
        /** What clears erased of a text, and where it paints. */
        std::vector<std::array<CanvasPoint, 4>> cleared;
        std::shared_ptr<CanvasTextInk> ink;
    };
    /** Canvas2D's current transformation matrix: x' = a x + c y + e, y' = b x + d y + f. */
    struct CanvasTransform {
        double a = 1.0;
        double b = 0.0;
        double c = 0.0;
        double d = 1.0;
        double e = 0.0;
        double f = 0.0;
    };
    /** The drawing state `save()` pushes and `restore()` pops; the current path is not part of it. */
    struct CanvasDrawingState {
        CanvasTransform transform;
        std::string fill_style = "#000000";
        std::string stroke_style = "#000000";
        double line_width = 1.0;
        std::string line_join = "miter";
        std::string line_cap = "butt";
        bool image_smoothing_enabled = true;
        /** "low", "medium" or "high"; every smoothed draw samples bilinearly. */
        std::string image_smoothing_quality = "low";
        CanvasFont font;
        std::string text_baseline = "alphabetic";
        std::string shadow_color = "rgba(0,0,0,0)";
        double shadow_blur = 0.0;
    };
    /** A sub-path in backing coordinates; a closed one takes no more points. */
    struct CanvasSubpath {
        std::vector<CanvasPoint> points;
        bool closed = false;
    };
    struct CanvasState {
        double width = 300.0;
        double height = 150.0;
        CanvasDrawingState drawing;
        /** The `save()` stack, innermost last. */
        std::vector<CanvasDrawingState> saved;
        std::vector<CanvasSubpath> path;
        std::vector<CanvasDrawCommand> draws;
        /** Premultiplied RGBA backing pixels populated by putImageData, beneath the draws. */
        std::vector<std::uint8_t> pixels;
        std::uint64_t draw_revision = 0;
        /** What `drawImage` last took of this canvas, and the revision it shows. */
        std::shared_ptr<const CanvasBitmap> snapshot;
        std::uint64_t snapshot_revision = 0;
    };
    std::string tag;
    bool svg_namespace = false;
    /** A script element's "already started" and "force async" flags (HTML). */
    bool script_started = false;
    bool script_force_async = true;
    std::string text;
    /** Last mutation in the owning engine's record sequence. */
    std::uint64_t record_revision = 0;
    /** Last plain-text change in the owning engine's UI text sequence. */
    std::uint64_t text_revision = 0;
    /** Static markup assigned through the reached element.innerHTML surface. */
    std::string inner_rml;
    /** Its parsed innerHTML had comments, which its children leave out. */
    bool omits_comments = false;
    FlatStringMap<std::string> attributes;
    /** The element's attribute list order: first added first, a removal drops its name. */
    std::vector<std::string> attribute_order;
    /** Current input state after a property write or user activation. */
    std::optional<bool> checked;
    /** Current option selection, independent of its default selected attribute. */
    std::optional<bool> selected;
    FlatStringMap<std::string> style_properties;
    /** Latest write order, one entry per property; empty values remove declarations. */
    std::vector<std::string> style_property_order;
    /** Rules owned by this retained <style> element, in source order. */
    std::vector<UiStyleRule> style_rules;
    /** Its `@keyframes` blocks as RmlUi reads them. */
    std::string style_keyframes;
    UiElementRef parent{};
    std::vector<UiElementRef> children;
    /**
     * A compiler-addressable node inside static inner RML. These records do
     * not render a second element; the UI projection binds them to the node
     * carrying the matching data-bbl-node attribute.
     */
    UiElementRef markup_owner{};
    std::uint32_t markup_node_id = invalid_handle;
    /** Original marker-to-closing-tag span; replacement content has its own owner. */
    std::size_t markup_begin = 0;
    std::size_t markup_end = 0;
    bool markup_content_overridden = false;
    /** Materialized static-markup nodes owned by this element. */
    std::vector<UiElementRef> markup_children;
    /** Form-control and toggle listeners by event; a list exists only while it listens. */
    FlatStringMap<std::shared_ptr<UiEventListeners>> event_callbacks;
    /** Browser-file state exists only for retained <a>/<input> elements. */
    ObjectUrlHandle download_url{};
    BrowserFileHandle selected_file{};
    std::string download_name;
    std::string file_accept;
    /** A file input's change listeners; the native picker dispatches no other event. */
    std::shared_ptr<UiEventListeners> file_change_callbacks;
    bool file_input = false;
    UiClientRect client_rect{};
    /** Synced with `client_rect`: where a canvas presents its GPU content. */
    UiContentBox content_box{};
    bool client_rect_requested = false;
    /** Heap-allocated optional state with value-copy semantics for rare per-element fields
     * (canvases, computed styles) so common UiElementRecords stay small and cheap to move/copy. */
    template <typename State> class CopyableSlot {
    public:
        CopyableSlot() = default;
        CopyableSlot(const CopyableSlot& other) { *this = other; }
        CopyableSlot(CopyableSlot&&) noexcept = default;
        CopyableSlot& operator=(CopyableSlot&&) noexcept = default;
        CopyableSlot& operator=(const CopyableSlot& other) {
            if (this == &other)
                return *this;
            if (!other)
                state.reset();
            else if (state)
                *state = *other;
            else
                state = std::make_unique<State>(*other);
            return *this;
        }

        State& emplace() {
            state = std::make_unique<State>();
            return *state;
        }
        State& ensure() {
            if (!state)
                state = std::make_unique<State>();
            return *state;
        }
        void reset() noexcept { state.reset(); }
        explicit operator bool() const noexcept { return bool(state); }
        State* get() noexcept { return state.get(); }
        const State* get() const noexcept { return state.get(); }
        State* operator->() noexcept { return state.get(); }
        const State* operator->() const noexcept { return state.get(); }
        State& operator*() noexcept { return *state; }
        const State& operator*() const noexcept { return *state; }

    private:
        std::unique_ptr<State> state;
    };
    using CanvasSlot = CopyableSlot<CanvasState>;
    /** Read by getComputedStyle; allocated only once serialized for a requested element. */
    CopyableSlot<UiComputedStyle> computed_style;
    [[nodiscard]] const UiComputedStyle& computed_style_or_empty() const noexcept {
        static const UiComputedStyle empty{};
        return computed_style ? *computed_style : empty;
    }
    bool computed_style_requested = false;
    /** Whether a computed read named `transform`; the layout serializes it only then. */
    bool computed_transform_requested = false;
    /** The custom properties a computed read names; the layout serializes their values. */
    std::vector<std::string> computed_custom_properties;
    CanvasSlot canvas;
    bool external_gpu_canvas = false;
    bool attached_to_root = false;
    /** `ui_pointer_hover`/`ui_pointer_active` as the UI projection's last update applied them. */
    std::uint8_t pointer_states = 0;
};
static_assert(
    std::is_nothrow_move_constructible_v<UiElementRecord>,
    "UiElementRecord must remain nothrow-movable so vector growth moves without copying.");
inline constexpr std::uint8_t ui_pointer_hover = 1, ui_pointer_active = 2;

/**
 * The pixels of a `width` x `height` target that a canvas laid out in `page`
 * presents its GPU content in: its content box from the viewport's origin,
 * scaled from the drawable the page laid out in (the target itself before
 * it did) and truncated to whole pixels. The UI frame clips what it paints
 * beneath the canvas to the same rectangle.
 */
[[nodiscard]] inline PixelViewport presented_canvas_rect(const UiElementRecord& canvas,
                                                         const PageViewport& page,
                                                         std::uint32_t width,
                                                         std::uint32_t height) {
    const UiContentBox& box = canvas.content_box;
    const double scale_x = page.laid_out() ? static_cast<double>(width) / page.drawable_width : 1.0;
    const double scale_y =
        page.laid_out() ? static_cast<double>(height) / page.drawable_height : 1.0;
    return PixelViewport{
        static_cast<std::int32_t>((page.pixels.x + box.left) * scale_x),
        static_cast<std::int32_t>((page.pixels.y + box.top) * scale_y),
        std::max<std::int32_t>(1, static_cast<std::int32_t>(box.width * scale_x)),
        std::max<std::int32_t>(1, static_cast<std::int32_t>(box.height * scale_y)),
    };
}

/** Where the page's canvas draws in a frame target, and the extent it lays out in. */
struct PageCanvas {
    /** The page viewport in the target; the whole target when the page fills it. */
    PixelViewport rect{};
    /** Whether the page leaves part of the target to the letterbox. */
    bool letterboxed = false;
    /** The viewport a pass drawing the frame narrows to: the page's, when letterboxed. */
    [[nodiscard]] std::optional<PixelViewport> viewport() const {
        return letterboxed ? std::optional(rect) : std::nullopt;
    }
    [[nodiscard]] std::uint32_t width() const { return static_cast<std::uint32_t>(rect.width); }
    [[nodiscard]] std::uint32_t height() const { return static_cast<std::uint32_t>(rect.height); }
};

/**
 * The page's canvas in a `target_width` x `target_height` frame target, scaled from the drawable
 * the page laid out in as presented canvases are: whatever draws the page's canvas draws there.
 */
[[nodiscard]] inline PageCanvas page_canvas(const PageViewport& page, std::uint32_t target_width,
                                            std::uint32_t target_height) {
    if (!page.laid_out() || page.whole_window())
        return {{0, 0, static_cast<std::int32_t>(target_width),
                 static_cast<std::int32_t>(target_height)},
                false};
    const auto scale = [](std::int32_t value, std::uint32_t target, std::int32_t drawable) {
        return static_cast<std::int32_t>(static_cast<std::int64_t>(value) * target / drawable);
    };
    const PixelViewport& pixels = page.pixels;
    return {{scale(pixels.x, target_width, page.drawable_width),
             scale(pixels.y, target_height, page.drawable_height),
             std::max<std::int32_t>(1, scale(pixels.width, target_width, page.drawable_width)),
             std::max<std::int32_t>(1, scale(pixels.height, target_height, page.drawable_height))},
            true};
}

/**
 * Presses by `Key` (a mouse button, a touch contact) the page received, which keep their moves
 * and releases wherever they land (`pal::page_platform_event`), and the presses it never received,
 * whose moves and releases it never receives either.
 */
template <typename Key> struct PressCapture {
    std::vector<Key> received, dropped;

    /** A press at a position `inside` the page or not: whether the page receives it. */
    bool press(const Key& key, bool inside) {
        lift(key);
        (inside ? received : dropped).push_back(key);
        return inside;
    }
    /** Whether the page receives a move or the release (`lifts`) of `key` at `inside`. */
    bool follow(const Key& key, bool inside, bool lifts) {
        const bool kept = std::find(received.begin(), received.end(), key) != received.end();
        const bool lost = std::find(dropped.begin(), dropped.end(), key) != dropped.end();
        if (lifts)
            lift(key);
        return kept || (!lost && inside);
    }
    void lift(const Key& key) {
        std::erase(received, key);
        std::erase(dropped, key);
    }
};

/** The pointer and touch presses inside and outside the page viewport. */
struct PageInputCapture {
    PressCapture<std::uint8_t> buttons;
    /** By SDL touch device and finger. */
    PressCapture<std::pair<std::uint64_t, std::uint64_t>> touches;
};

/** One recyclable object-URL slot. Generation prevents stale-handle reuse. */
struct ObjectUrlRecord {
    std::shared_ptr<const std::vector<std::uint8_t>> bytes;
    std::string mime_type;
    std::uint32_t generation = 1;
    bool active = false;
};

inline constexpr std::size_t maximum_browser_file_snapshots = 4096u;
inline constexpr std::size_t maximum_browser_file_snapshot_bytes = 256u * 1024u * 1024u;

/** Per-engine accounting shared with snapshots that outlive their input. */
class BrowserFileStorage {
public:
    explicit BrowserFileStorage(std::size_t maximum_bytes = maximum_browser_file_snapshot_bytes)
        : maximum_bytes_(maximum_bytes) {}

    [[nodiscard]] std::size_t retained_bytes() const noexcept { return retained_bytes_; }
    [[nodiscard]] std::size_t snapshot_count() const noexcept { return snapshot_count_; }

    void retain(std::size_t bytes) {
        if (snapshot_count_ >= maximum_browser_file_snapshots) {
            throw std::runtime_error(
                "Native selected-file storage exceeds its 4096-live-snapshot bound.");
        }
        if (bytes > maximum_bytes_ - retained_bytes_) {
            throw std::runtime_error(
                "Native selected-file storage exceeds its per-engine aggregate byte bound.");
        }
        retained_bytes_ += bytes;
        ++snapshot_count_;
    }

    void resize(std::size_t old_bytes, std::size_t new_bytes) {
        const std::size_t retained_without_old = retained_bytes_ - old_bytes;
        if (new_bytes > maximum_bytes_ - retained_without_old) {
            throw std::runtime_error(
                "Native selected-file storage exceeds its per-engine aggregate byte bound.");
        }
        retained_bytes_ = retained_without_old + new_bytes;
    }

    void release(std::size_t bytes) noexcept {
        retained_bytes_ -= bytes;
        --snapshot_count_;
    }

private:
    std::size_t maximum_bytes_ = 0;
    std::size_t retained_bytes_ = 0;
    std::size_t snapshot_count_ = 0;
};

/** Exact bytes consented to at selection time; no pathname is retained. */
struct BrowserFileRecord {
    BrowserFileRecord(std::vector<std::uint8_t> selected_bytes, std::string selected_display_name,
                      double selected_last_modified,
                      std::shared_ptr<BrowserFileStorage> selected_storage)
        : bytes(std::move(selected_bytes)), display_name(std::move(selected_display_name)),
          last_modified(selected_last_modified), storage(std::move(selected_storage)) {
        if (!storage) {
            throw std::runtime_error("Native selected-file storage is unavailable.");
        }
        storage->retain(bytes.size());
    }
    BrowserFileRecord(const BrowserFileRecord&) = delete;
    BrowserFileRecord& operator=(const BrowserFileRecord&) = delete;
    ~BrowserFileRecord() { storage->release(bytes.size()); }

    void replace(std::vector<std::uint8_t> selected_bytes, std::string selected_display_name,
                 double selected_last_modified) {
        storage->resize(bytes.size(), selected_bytes.size());
        bytes.swap(selected_bytes);
        display_name.swap(selected_display_name);
        last_modified = selected_last_modified;
        projection.reset();
    }

    [[nodiscard]] bool belongs_to(const std::shared_ptr<BrowserFileStorage>& owner) const noexcept {
        return storage == owner;
    }

    std::vector<std::uint8_t> bytes;
    std::string display_name;
    double last_modified;
    /** The program's FileList of this selection (`project_once`). */
    mutable std::any projection;

private:
    std::shared_ptr<BrowserFileStorage> storage;
};

#include <bblite/runtime/gizmo-records.hpp>

struct AnimationFrameRequestState {
    std::size_t id;
    js::Callback<void(double)> callback;
    bool pending = true;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(callback); }
};

/** Snapshots share cancellation state with the pending request registry. */
struct AnimationFrameRequest {
    Engine* engine;
    std::shared_ptr<AnimationFrameRequestState> state;
    void operator()(double timestamp) const;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(state); }
};

/** A borrowed owner's address is valid only during this wrapper's lifetime.
 * Moving the owner invalidates its old borrows; later operations obtain a new
 * token for the new address. Construction itself allocates nothing. */
class OwnerLifetime {
public:
    OwnerLifetime() = default;
    OwnerLifetime(const OwnerLifetime&) {}
    OwnerLifetime(OwnerLifetime&& other) noexcept { other.token_.reset(); }
    OwnerLifetime& operator=(const OwnerLifetime& other) {
        if (this != &other)
            token_.reset();
        return *this;
    }
    OwnerLifetime& operator=(OwnerLifetime&& other) noexcept {
        if (this != &other) {
            token_.reset();
            other.token_.reset();
        }
        return *this;
    }
    [[nodiscard]] std::weak_ptr<const int> token() {
        if (!token_)
            token_ = std::make_shared<const int>(0);
        return token_;
    }

private:
    std::shared_ptr<const int> token_;
};

/** A copied or moved Engine is a fresh document identity, just like OwnerLifetime. */
/**
 * Weak-collection identity tokens for an engine's objects, by object id,
 * each made on its first use as a key. A copied or moved Engine is a fresh
 * set of objects, like `OwnerLifetime`.
 */
class ObjectIdentityTokens {
public:
    ObjectIdentityTokens() = default;
    ObjectIdentityTokens(const ObjectIdentityTokens&) {}
    ObjectIdentityTokens(ObjectIdentityTokens&& other) noexcept { other.clear(); }
    ObjectIdentityTokens& operator=(const ObjectIdentityTokens& other) {
        if (this != &other)
            clear();
        return *this;
    }
    ObjectIdentityTokens& operator=(ObjectIdentityTokens&& other) noexcept {
        if (this != &other) {
            clear();
            other.clear();
        }
        return *this;
    }
    [[nodiscard]] std::weak_ptr<const void> at(std::uint64_t id) {
        auto& token = tokens_[id];
        if (!token)
            token = std::make_shared<const int>(0);
        return token;
    }
    bool erase(std::uint64_t id) noexcept { return tokens_.erase(id) > 0; }
    [[nodiscard]] std::size_t size() const noexcept { return tokens_.size(); }
    [[nodiscard]] bool empty() const noexcept { return tokens_.empty(); }
    void clear() noexcept { tokens_.clear(); }

private:
    std::unordered_map<std::uint64_t, std::shared_ptr<const int>> tokens_;
};

struct DomTargetState {
    DomTargetState() = default;
    DomTargetState(const DomTargetState&) {}
    DomTargetState(DomTargetState&& other) noexcept { other.clear(); }
    DomTargetState& operator=(const DomTargetState& other) {
        if (this != &other)
            clear();
        return *this;
    }
    DomTargetState& operator=(DomTargetState&& other) noexcept {
        if (this != &other) {
            clear();
            other.clear();
        }
        return *this;
    }
    ObjectIdentityTokens identities;
    void clear() { identities.clear(); }
};

class GpuTransportError : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

struct GpuDeviceIdentity {
    Engine* engine = nullptr;
    std::uint64_t generation = 0;
    friend bool operator==(const GpuDeviceIdentity&, const GpuDeviceIdentity&) = default;
};
/**
 * A `getOrCreateSampler` sampler: the pool keeps one object per device and
 * canonical descriptor, so a sampler is that pair and equal pairs are one
 * object.
 */
struct GpuSampler {
    GpuDeviceIdentity device{};
    TextureSamplerState state{};
    /** 0 for a pooled sampler; each `device.createSampler` result is an object of its own. */
    std::uint64_t object = 0;
    friend bool operator==(const GpuSampler&, const GpuSampler&) = default;
};
/** `texture.createView()`: the whole texture, a new view object each call. */
struct GpuTextureView {
    GpuTextureIdentity texture;
    std::uint64_t object = 0;
    friend bool operator==(const GpuTextureView&, const GpuTextureView&) = default;
};
/** The listeners a document keeps by element slot, apart from the element's record. */
class UiElementListeners {
public:
    virtual void trace_element(std::uint32_t slot, const js::TraceVisitor& visitor) const = 0;
    virtual void forget_element(std::uint32_t slot) = 0;

protected:
    ~UiElementListeners() = default;
};

struct EnvironmentIdentity {
    Engine* engine = nullptr;
    std::shared_ptr<SceneState> scene;
    std::uint64_t value = 0;
    /** What a `loadEnvironment` the program holds the result of made (`ir::hold_environment`). */
    std::shared_ptr<const EnvironmentState> state{};
    friend bool operator==(const EnvironmentIdentity& left, const EnvironmentIdentity& right) {
        return left.engine == right.engine && left.scene == right.scene &&
               left.value == right.value;
    }
};
struct DeviceRecoveryRegistration {
    Engine* engine = nullptr;
    /** `_kind`: the rendering-context kind this strategy recovers. */
    std::string kind;
    bool disabled = false;
    std::function<void()> on_lost;
    std::function<void()> on_recovered;
    std::function<void(const std::string&)> on_failed;
};

struct SceneBackground;

/** A skybox `push_image_skybox` added to a built scene, and the version it saw there. */
struct LateBackground {
    std::weak_ptr<SceneState> scene;
    std::uint64_t version = 0;
    std::shared_ptr<SceneBackground> background;
};

using MeshMaterialSceneOwners = std::vector<std::weak_ptr<SceneState>>;

using RenderingContextList =
    RenderingContexts<std::shared_ptr<Scene>, FrameGraphContext*, SpriteRendererHandle,
                      EffectRendererHandle, TextRenderer>;

struct Engine {
    /**
     * Queued by `TransformNodeLease`, released by `reclaim_transform_nodes`.
     * Declared first so it outlives every table whose handles end a lease
     * while the engine is torn down.
     */
    std::shared_ptr<ReleasedTransformNodes> released_transform_nodes =
        std::make_shared<ReleasedTransformNodes>();
    /** Queued by `UiElementLease`, released by `reclaim_ui_elements`; declared first for the same reason. */
    std::shared_ptr<ReleasedUiElements> released_ui_elements =
        std::make_shared<ReleasedUiElements>();
    /** Queued by `MeshNameLease`, drained by `reclaim_mesh_names`; declared first for the same reason. */
    std::shared_ptr<ReleasedMeshNames> released_mesh_names = std::make_shared<ReleasedMeshNames>();
    /** Realm allocations publish a weak owner for APIs reached through scene borrows. */
    std::weak_ptr<Engine> realm_owner;
    std::unordered_map<std::uint32_t, std::shared_ptr<MeshMaterialSceneOwners>>
        mesh_material_scenes;
    struct DeviceRecoveryState;
    std::shared_ptr<DeviceRecoveryState> device_recovery;
    /** Retains the SDK device until all source resources and retirement state are released. */
    std::shared_ptr<pal::OffscreenDevice> source_gpu_device;
    /**
     * The WebGPU subset (`gpu.hpp`) over the engine's device: what lowered
     * `engine._device` calls reach. Declared after `source_gpu_device`, whose
     * native device it uses, so it retires first.
     */
    std::shared_ptr<GpuDevice> webgpu_device;
    /** Weak ownership census for thin buffers published through this device. */
    std::unordered_map<const ThinInstancePoolData*, std::weak_ptr<ThinInstancePoolData>>
        thin_instance_gpu_owners;
    std::size_t thin_instance_gpu_prune_count = 0;
    /** `engine._currentEncoder` while a renderer prepares a pass's external renderables. */
    std::shared_ptr<GpuCommandEncoder> current_encoder;
    /** `engine._finishOptionalFrame(submitted)`, which `_renderFrame` calls once the frame ends. */
    js::Callback<void(bool)> finish_optional_frame;
    /**
     * `getSceneBindGroupLayout(engine)`, made with `webgpu_device`
     * (`bind_engine_scene_group`, gpu_renderable.hpp), and the one group every
     * pass binds at 0 for its external renderables when the layout has no rows;
     * with rows each pass binds its own.
     */
    std::shared_ptr<GpuObject> webgpu_scene_layout;
    std::shared_ptr<GpuObject> webgpu_scene_group;
    /**
     * The scene layout's uniform buffers as (binding, `GPUShaderStage` visibility): the
     * pin's `getSceneBindGroupLayout` rows a scene build generated for its composed
     * shaders (`configure_engine_scene_layout`), set before `webgpu_device` exists. Empty,
     * the layout has no binding and `webgpu_scene_group` serves every pass.
     */
    std::vector<std::pair<double, double>> webgpu_scene_uniform_bindings;
    std::shared_ptr<pal::EventLoop> source_gpu_loop;
    bool source_gpu_host_closed = false;
    std::shared_ptr<pal::GpuRetirementState> gpu_retirements;
    std::shared_ptr<pal::GpuTaskTimingState> gpu_task_timing;
    /** `captureScreenshot`'s requests on the primary surface (`pal_screenshot.hpp`). */
    std::shared_ptr<pal::ScreenshotCaptures> screenshot_captures;
    std::weak_ptr<ComputeStorageTextureRegistry> compute_storage_textures;
    std::function<void()> dispose_compute_textures;
    std::weak_ptr<UniformBufferRegistry> uniform_buffers;
    std::function<void()> dispose_uniform_buffers;
    std::shared_ptr<std::vector<std::function<void()>>> managed_resource_disposers;
    std::function<void()> dispose_managed_resources;
    double resource_epoch = 0;
    std::function<void()> flush_gpu_retirements;
    std::function<void()> dispose_gpu_retirements;
    std::uint64_t device_generation = 1;
    /** Memory samples follow this engine across renderer replacement on device loss. */
    std::uint32_t memory_profile_stream = 0;
    std::uint64_t memory_profile_frame = 0;
    /** The last ordinal a GPU texture, view or device-made sampler took. */
    std::uint64_t published_gpu_objects = 0;
    bool device_disposed = false;
    std::uint64_t draw_call_count = 0;
    /** Monotonic per-frame encoder identity, matching `engine._currentEncoder`. */
    std::uint64_t frame_encoder_id = 0;
    OwnerLifetime lifetime;
    DomTargetState dom_targets;
    /** The canvas element a realm engine was created on (`ir::remember_engine_canvas`). */
    mutable std::optional<UiElementRef> ir_realm_canvas;
    /** Per-engine tables owned by `ir_engine.hpp` (data sprite atlases, VAT clips, proxy drag dispatchers). */
    std::unordered_map<const void*, std::shared_ptr<void>> ir_tables;
    std::shared_ptr<pal::OffscreenRun> offscreen_run;
    /** Generated subsystem state; callbacks hold weak references back to it. */
    std::vector<std::shared_ptr<void>> native_resource_owners;
    std::shared_ptr<pal::AudioSession> audio_session;
    EngineOptions options{};
    /** Logical CSS-pixel extent exposed by renderCanvas.clientWidth/Height. */
    double canvas_client_width = 1280.0;
    double canvas_client_height = 720.0;
    /** SDL window coordinates to browser client coordinates (CSS pixels). */
    double canvas_window_to_client_scale = 1.0;
    /**
     * Resolves a deferred initial CSS canvas box before any size read observes
     * pre-seeded viewport dimensions. Empty once resolved or on teardown.
     */
    std::function<void()> ensure_canvas_box;
    /**
     * An input method composition is open: from a non-empty text edit until it commits, empties,
     * the window loses focus or its text input stops (`pal::observe_text_composition`).
     */
    bool text_composing = false;
    /** Whether the last keydown was canceled, so the text its key types is dropped. */
    bool key_text_withheld = false;
    /** The engine draws into a Window realm's DOM canvas (the pin's `isDomCanvas`). */
    bool dom_canvas = false;
    /** The pin's `resizeSurface`, installed on every realm engine; frame heads run it. */
    std::function<void(Engine&)> resize_surface;
    void (*resize_surface_canvas)(pal::OffscreenRun&, double, double) = nullptr;
    /** Window canvas ownership and native presentation layout stay in the owning realm. */
    std::function<void(const UiElementRef&, std::shared_ptr<bool>)> attach_surface;
    std::function<void(Engine&)> update_surface_layout;
    /** Internal presentation panes; invalid_handle names the primary surface. */
    std::unordered_map<std::uint32_t, PixelViewport> surface_panes;
    /**
     * `stopEngine`: the pin cancels its animation frame and clears
     * `_renderFn`, so no further frame submits. There is no
     * `requestAnimationFrame` here -- the frame conductor IS the loop --
     * so the same thing is a flag it checks, and a stopped engine is one
     * the conductor leaves after finishing the frame in flight.
     */
    bool stopped = false;
    /**
     * `engine._renderFn`: the frame `startEngine` schedules, empty before it
     * and after `stopEngine`. An application may replace it with a wrapper
     * calling the one it read; the frame conductor then calls the function
     * the previous frame armed as the engine's animation-frame callback.
     */
    js::Callback<void(double)> render_function;
    /** `_renderFn` was written: until then the conductor renders directly. */
    bool render_function_written = false;
    /**
     * What the frame in flight re-arms (the pin's `requestAnimationFrame(
     * engine._renderFn)` at the end of its frame); empty stops the loop.
     */
    js::Callback<void(double)> armed_render_function;
    /** The conducted frame's render, while the armed function runs. */
    std::function<void()> conducted_render;
    /**
     * The conductor began this frame's animation turn (its clock and the
     * callbacks registered before `startEngine`) and ends it after the
     * armed function returns.
     */
    bool animation_turn_conducted = false;
    /**
     * The scene's own capture-readiness conditions, from a bounded
     * multi-frame drain. Every one must hold before a frame loop takes the
     * capture it was asked for.
     */
    std::vector<std::function<bool()>> capture_ready;
    /**
     * `setTimeout(callback, 0)`: callbacks queued to run once, after the
     * frame that queued them. Non-zero waits live in `timeout_callbacks`;
     * zero remains a distinct next-turn queue so a callback queued while it
     * drains cannot run recursively in the same frame.
     */
    std::vector<std::function<void()>> deferred_callbacks;
    std::vector<std::function<void()>> material_continuations;
    void (*drain_material_jobs)(Engine&) = nullptr;
    /**
     * Entry-code continuations waiting for a render boundary. A measured
     * capture cannot precede code after `await startEngine`, and a frame
     * yield inside that continuation re-queues its remainder as a nested
     * continuation -- one elapsed frame per yield -- so the count stays
     * above zero until the innermost part has run.
     */
    std::uint32_t pending_start_continuations = 0;
    /** Browser one-shot timers with non-zero delays. */
    struct TimeoutCallback {
        std::uint64_t id = 0;
        double due_ms = 0.0;
        std::function<void()> callback;
    };
    std::vector<TimeoutCallback> timeout_callbacks;
    std::uint64_t next_timeout_id = 1;
    /**
     * Browser `setInterval` callbacks. They share the frame conductor's
     * double-precision monotonic clock and run at most once per frame; the
     * next due time still advances by whole periods so a late frame does not
     * introduce permanent drift. `clearInterval` marks an entry inactive,
     * including while another due callback is being drained.
     */
    struct IntervalCallback {
        std::uint64_t id = 0;
        double period_ms = 0.0;
        double next_due_ms = 0.0;
        std::function<void()> callback;
        bool active = true;
    };
    std::vector<IntervalCallback> interval_callbacks;
    std::uint64_t next_interval_id = 1;
    /** Platform callbacks with DOM listener identity and removal semantics. */
    std::shared_ptr<DomInput> dom_input;
    /** `dom_input`'s listeners on elements, whose leases trace them and whose end drops them. */
    UiElementListeners* element_listeners = nullptr;
    /** The document's owner forgets what it holds for a reclaimed element. */
    std::function<void(UiElementHandle)> ui_element_retired;
    PlatformEventListeners<void(const PlatformKeyboardEvent&)> key_down_callbacks;
    PlatformEventListeners<void(const PlatformKeyboardEvent&)> key_up_callbacks;
    PlatformEventListeners<void()> pointer_down_callbacks;
    PlatformEventListeners<void()> canvas_click_callbacks;
    /** Primary-button canvas press awaiting its matching in-canvas release. */
    bool canvas_click_armed = false;
    PlatformEventListeners<void(const PlatformMouseEvent&)> mouse_down_callbacks;
    PlatformEventListeners<void(const PlatformMouseEvent&)> mouse_up_callbacks;
    PlatformEventListeners<void(const PlatformMouseEvent&)> mouse_move_callbacks;
    PlatformEventListeners<void(const PlatformMouseEvent&)> mouse_wheel_callbacks;
    PlatformEventListeners<void(const PlatformMouseEvent&)> mouse_cancel_callbacks;
    /** Cached browser property identities; owns no SDL handles. */
    std::shared_ptr<PlatformGamepadState> platform_gamepad_state;
    /** Browser `window.resize` callbacks, dispatched after canvas size sync. */
    PlatformEventListeners<void()> window_resize_callbacks;
    PlatformEventListeners<void()> pointer_lock_change_callbacks;
    /** Desired and applied equivalents of the browser pointer-lock state. */
    bool pointer_lock_requested = false;
    bool pointer_locked = false;
    /** Window engines send platform requests to their display thread. */
    std::function<void(bool)> request_platform_pointer_lock;
    /** Window-owned file dialogs run on the display thread; only native payloads cross it. */
    std::function<void(std::function<void(Engine&)>)> dispatch_file_action;
    /** The Window display's locked DOM canvas, separate from renderer records. */
    std::optional<UiElementHandle> pointer_lock_canvas;
    /** CSS cursor requested on the engine's browser canvas. */
    std::string canvas_cursor;
    /** Programmatic focus requested by the source render canvas. */
    bool canvas_focused = false;
    PlatformEventListeners<void(bool)> visibility_change_callbacks;
    /** document.hidden: the window is hidden or minimized. */
    bool document_hidden = false;
    /** Scene-created DOM after compiler lowering, independent of RmlUi. */
    std::vector<UiElementRecord> ui_elements;
    /** Retired UI element slots `store_ui_element_record` reuses. */
    std::vector<std::uint32_t> free_ui_element_slots;
    /** Slots retired since the display last took the records (`offer_retired_ui_slots`). */
    std::vector<std::uint32_t> retired_ui_element_slots;
    /** Deduplicated UI slot indices created, mutated, or retired since the last non-text publish. */
    std::vector<std::uint32_t> ui_dirty_elements;
    std::vector<std::uint8_t> ui_dirty_marks;
    /** Slots that have held display-editable form tags (input/textarea/option/select/details). */
    std::vector<std::uint32_t> ui_form_elements;
    std::vector<std::uint8_t> ui_form_marks;
    /** The primary 2D canvas, when this engine is only a platform host. */
    UiElementRef primary_canvas{};
    /** Retained canvas of the engine's primary GPU surface, when hosted in a page. */
    std::optional<UiElementRef> surface_canvas;
    UiElementHandle ui_focused_element{};
    std::uint64_t ui_focus_revision = 0;
    bool ui_focus_visible = true;
    bool ui_focus_modality_keyboard = true;
    /** The page's `viewport-fit=cover`: its layout spans the window's unsafe edges, which env() reports. */
    bool ui_viewport_fit_cover = false;
    /** Whether a retained UI lays a page out (`pal::UiRmlRuntime`), in the window's safe area. */
    bool ui_lays_out_page = false;
    /** Where the page lays out in its window (`pal::update_engine_canvas_metrics` keeps it). */
    PageViewport ui_page_viewport{};
    /** Diagnostic window insets, read once for this runtime by the platform layer. */
    std::optional<std::array<int, 4>> ui_diagnostic_safe_area;
    bool ui_diagnostic_safe_area_read = false;
    /** Pointer and touch presses inside and outside the page viewport. */
    PageInputCapture ui_page_capture{};
    UiControlRequests ui_control_requests;
    /** Scroll requests the projection has not applied yet, in call order. */
    std::vector<std::pair<UiElementHandle, UiScrollRequest>> ui_scroll_requests;
    /** Whether a script element exists, so insertions look for scripts to prepare. */
    bool ui_has_scripts = false;
    /** Whether a radio input exists, so insertions keep one checked in each group. */
    bool ui_has_radios = false;
    /** Direct document children in live DOM attachment order. */
    std::vector<UiElementRef> ui_root_children;
    struct DocumentRoots {
        UiElementRef html, head, body;
        [[nodiscard]] bool active() const noexcept { return html.value != invalid_handle; }
    } ui_document_roots;
    std::function<void(UiElementHandle, const std::string&)> ui_attribute_changed;
    /** A link's default action (`ui_set_link_navigation`); set by a program with links. */
    void (*ui_link_navigation)(const std::string& url) = nullptr;
    /** A realm host can synchronously publish pending edits before a source layout read. */
    UiClientRect (*ui_measure_element)(Engine&, UiElementHandle) = nullptr;
    /** The same read of the element's content box. */
    UiContentBox (*ui_measure_content_box)(Engine&, UiElementHandle) = nullptr;
    /**
     * A realm host's backing size (`canvas.width`, `canvas.height`) of a canvas
     * a GPU context renders into (`UiElementRecord::external_gpu_canvas`).
     */
    std::pair<double, double> (*ui_gpu_canvas_size)(Engine&, UiElementHandle) = nullptr;
    /** A realm host asks its display what lies at a viewport point (`DomInput::element_at`). */
    std::optional<DomEventTarget> (*ui_element_at)(Engine&, double, double) = nullptr;
    /** A realm host adopts its display's latest `pointer_states` before a selector reads them. */
    void (*ui_adopt_pointer_states)(Engine&) = nullptr;
    /** Any tree/text/style/listener mutation invalidates the PAL projection. */
    std::uint64_t ui_revision = 0;
    /** UI revisions whose affected records are known to the Window display. */
    std::uint64_t ui_record_revision = 0;
    std::uint64_t ui_text_revision = 0;
    std::uint64_t ui_canvas_revision = 0;
    /** Per-engine image cache: live Canvas2D/SVG bitmaps and bounded retained dimensions. */
    struct UiImageCacheEntry {
        std::weak_ptr<const UiElementRecord::CanvasBitmap> bitmap;
        int width = 0;
        int height = 0;
        bool has_dimensions = false;
    };
    std::unordered_map<std::string, UiImageCacheEntry> ui_image_cache;
    std::size_t ui_image_dimension_entries = 0;
    std::uint64_t ui_style_revision = 0;
    /** A raw UI revision or a mutation without a complete record set requires a full copy. */
    bool ui_only_records_changed_since(std::uint64_t revision, std::uint64_t records) const {
        return revision <= ui_revision && records <= ui_record_revision &&
               ui_revision - revision == ui_record_revision - records;
    }
    bool ui_only_text_changed_since(std::uint64_t revision, std::uint64_t text_revision) const {
        return revision <= ui_revision && text_revision <= ui_text_revision &&
               ui_revision - revision == ui_text_revision - text_revision;
    }
    /** Per-engine Blob URL registry; revoked slots are cleared and recycled. */
    std::vector<ObjectUrlRecord> object_urls;
    std::vector<std::uint32_t> free_object_url_slots;
    /** Live input/File/FileList values share reclaimable picker snapshots. */
    std::shared_ptr<BrowserFileStorage> browser_file_storage;
    /**
     * Application-owned `requestAnimationFrame` callbacks registered before
     * `startEngine`. Browser RAF callbacks run in registration order, so these
     * precede the engine-owned render callback.
     */
    SnapshotList<js::Callback<void(double)>> animation_frame_callbacks;
    /**
     * One-shot browser RAF callbacks. The conductor moves this queue before
     * invoking it, so a callback which schedules another RAF naturally runs
     * that continuation on the following frame.
     */
    std::vector<AnimationFrameRequest> animation_frame_once_callbacks;
    std::vector<AnimationFrameRequest> post_render_animation_frame_once_callbacks;
    std::unordered_map<std::size_t, std::shared_ptr<AnimationFrameRequestState>>
        animation_frame_requests;
    std::size_t next_animation_frame_request = 1;
    /** The next engine RAF is already queued after this turn's render. */
    bool animation_frame_after_render = false;
    /**
     * Application-owned RAF callbacks registered after `startEngine` has
     * resolved. The engine callback was registered first, so these run after
     * the frame has been submitted and can only affect the following frame.
     */
    std::vector<std::function<void(double)>> post_render_animation_frame_callbacks;
    /** The awaited start resolves only after the engine's initial render. */
    bool post_render_animation_frame_callbacks_armed = false;
    /** One double-precision DOMHighResTimeStamp shared by this RAF turn. */
    double animation_frame_timestamp_ms = 0.0;
    /**
     * The pin's `eng._currentDelta`: this frame's delta before a scene's own
     * `fixedDeltaMs` replaces it for that scene's hooks
     * (`scene_callback_delta`).
     */
    double current_delta_ms = 0.0;
    /**
     * Every animation manager created with this engine
     * (`createAnimationManager({ engine })`). A manager owns animation time
     * for the groups attached to it, so a measured seek has to reach it;
     * registering scenes attach one seeker per manager, the way an asset
     * added to a scene contributes its own.
     */
    std::vector<PropertyAnimationManager> animation_managers;
    std::vector<MeshRecord> meshes;
    /** Retired mesh slots `store_mesh_record` reuses (see there). */
    std::vector<std::uint32_t> free_mesh_slots;
    /** Meshes used as weak-collection keys, by slot and generation (`mesh_weak_identity`). */
    ObjectIdentityTokens mesh_identities;
    MeshCompositionRows mesh_composition_rows;
    // Every source event that changes draw-list membership: the pin's
    // setMeshVisible epoch (only when a flag actually changes), and a
    // culling-enabled thin-instance pool crossing zero active rows. Matrix or
    // count changes within one membership state touch no draw-list storage.
    std::uint64_t draw_list_epoch = 0;
    /**
     * The last `_renderables` position this engine numbered: a material
     * output's `SourceMaterialDraw::identity` or an external renderable's
     * `publication`, so the two order as the pin's walk binds them.
     */
    std::uint64_t source_output_identity = 0;
    std::vector<MaterialRecord> materials;
    /** Retired material slots `store_material_record` reuses. */
    std::vector<std::uint32_t> free_material_slots;
    /** Source materials `enableMaterialTracking` installed observable colors on. */
    std::vector<MaterialHandle> tracked_materials;
    /** Meshes a world-matrix provider parents (`MeshRecord::provider_world`). */
    std::vector<MeshHandle> provider_meshes;
    std::vector<MeshHandle> provider_meshes_scratch;
    struct StorageBufferRecord {
        std::vector<std::uint8_t> bytes;
        std::shared_ptr<pal::StorageBufferOwner> gpu;
        double byte_length = 0;
        double usage = 0;
        bool writable = false;
        bool has_shadow = false;
        bool registered = true;
        std::uint64_t version = 1;
        bool disposed = false;
        std::uint32_t generation = 0;
        std::string label;
    };
    std::vector<StorageBufferRecord> storage_buffers;
    /** Disposed storage-buffer slots `store_storage_buffer_record` reuses. */
    std::vector<std::uint32_t> free_storage_buffer_slots;
    std::function<void(Engine&)> dispose_storage_buffers;
    /** The pin's `_getStorageBufferHandle` checks of one record; installed with the first allocation. */
    void (*assert_storage_buffer_handle)(const Engine&, const StorageBufferHandle&) = nullptr;
    /** Creation-ordered handles retained for source values that escape scope. */
    std::vector<MaterialHandle> scene_material_slots;
    std::vector<LightRecord> lights;
    /**
     * src/light/area-light-ltc.ts: the two decoded LTC tables, loaded by the
     * first `enableRectAreaLights` and shared by every scene the way the
     * pin's one pixel request is. Each backend uploads them once per device.
     */
    std::shared_ptr<const AreaLightLtcTables> area_light_ltc;
    /**
     * A processAreaLightTexture call ran (`_installRectAreaEmission`), so
     * `enableRectAreaLights` hands a packed light's texture to the emission
     * snapshot instead of refusing it.
     */
    bool area_light_emission_installed = false;
    std::vector<TransformNodeRecord> transform_nodes;
    /** Reclaimed transform-node slots `create_transform_node` reuses. */
    std::vector<std::uint32_t> free_transform_node_slots;
    // Camera controls and render loops keep references to active records while
    // UI callbacks may construct the next mode's cameras. End insertion must
    // therefore preserve those references until the loop observes the scene
    // replacement and restarts.
    std::deque<CameraRecord> cameras;
    std::shared_ptr<CameraControlBindings> camera_control_bindings;
    std::vector<ModelGeometry> geometries;
    /** Geometry slots no record names any more (see `store_geometry_record`). */
    std::vector<std::uint32_t> free_geometry_slots;
    std::vector<std::array<TextureData, 6>> reflection_cubes;
    std::vector<AssetRecord> assets;
    std::vector<HierarchyInstancePoolRecord> hierarchy_instance_pools;
    std::vector<AnimationGroupRecord> animation_groups;
    /** The VAT payloads `bakeVat` produced, addressed by `VatBake`. */
    std::vector<VatBakeRecord> vat_bakes;
    std::vector<SkeletonRecord> skeletons;
    /** The skeletons scene code built with `createSkeleton`. */
    std::vector<SceneSkeletonRecord> scene_skeletons;
    std::vector<BoneRecord> bones;
    std::vector<RenderTargetRecord> render_targets;
    /** Retired render-target slots `store_render_target_record` reuses. */
    std::vector<std::uint32_t> free_render_target_slots;
    std::uint64_t render_targets_version = 0;
    std::vector<FrameTaskRecord> frame_tasks;
    std::vector<CubeTextureRecord> cube_textures;
    std::vector<DepthPyramidRecord> depth_pyramids;
    std::vector<VolumetricFogRecord> volumetric_fogs;
    std::vector<FogVolumeRecord> fog_volumes;
    std::vector<LightCookieRecord> light_cookies;
    /** Retired frame-task slots `append_frame_task` reuses. */
    std::vector<std::uint32_t> free_frame_task_slots;
    std::shared_ptr<pal::ComputeCommandEncoder> current_compute_encoder;
    js::Callback<void(std::shared_ptr<pal::ComputeCommandEncoder>, bool)> gpu_task_timer_resolve;
    js::Callback<void(std::shared_ptr<pal::ComputeCommandEncoder>, bool)> gpu_timer_resolve;
    RenderTargetHandle swapchain_target{};
    /**
     * Stable wrappers for registered JavaScript SceneContext identities.
     * Scene copies share their state, so retaining a wrapper here remains
     * valid after the generated local that registered it leaves scope.
     */
    RenderingContextList rendering_contexts;
    auto scenes() const { return rendering_contexts.select<std::shared_ptr<Scene>>(); }
    auto frame_graph_contexts() const { return rendering_contexts.select<FrameGraphContext*>(); }
    auto sprite_renderer_contexts() const {
        return rendering_contexts.select<SpriteRendererHandle>();
    }
    auto effect_renderer_contexts() const {
        return rendering_contexts.select<EffectRendererHandle>();
    }
    auto text_renderer_contexts() const { return rendering_contexts.select<TextRenderer>(); }
    /**
     * A scene renderer sets this when an application callback replaces its
     * root SceneContext. The PAL dispatcher then rebuilds the backend around
     * the newly registered root instead of letting the current frame retain
     * references into the disposed scene.
     */
    bool renderer_restart_requested = false;
    /** `rebuildMaterial` has rebuilt a PBR material: later calls ask what their group composed. */
    bool pbr_rebuild_checks = false;
    /** The skyboxes added to built scenes, until a pass collects them (`publish_late_backgrounds`). */
    std::vector<LateBackground> late_backgrounds;
    /** Diagnostic input continues across renderer restarts and scene changes. */
    std::size_t input_replay_next_frame = 0;
    unsigned int input_replay_mouse_buttons = 0u;
    std::uint16_t input_replay_modifiers = 0;
    double input_replay_pointer_x = 0.0;
    double input_replay_pointer_y = 0.0;
    std::vector<SpriteAtlasRecord> sprite_atlases;
    std::vector<Sprite2DLayerRecord> sprite_layers;
    std::vector<SpriteAnimationManagerRecord> sprite_animation_managers;
    std::vector<BillboardSystemRecord> billboard_systems;
    std::vector<SpriteRendererRecord> sprite_renderers;
    std::vector<SpriteRenderTextureRecord> sprite_render_textures;
    std::vector<SplatMeshRecord> splat_meshes;
    /**
     * The clustered light fields this engine holds.
     *
     * Plain records like every other collection here. What is GENERATED is
     * the behaviour over them -- the sizing `addClusteredLightContainer`
     * bakes and the per-frame binning, both from `src/light/clustered.ts`.
     */
    std::vector<ClusteredLightContainer> clustered_light_containers;
    std::vector<EffectWrapperRecord> effect_wrappers;
    std::vector<EffectRendererRecord> effect_renderers;
    std::vector<ShadowGeneratorRecord> shadow_generators;
    std::vector<GpuPickerRecord> gpu_pickers;
    /**
     * The utility layers this engine holds. Pointer-stable because
     * `registerScene` publishes the address of the scene inside one, and
     * every gizmo follow callback captures it.
     */
    std::vector<std::unique_ptr<UtilityLayerRecord>> utility_layers;
    std::vector<CameraGizmoRecord> camera_gizmos;
    std::vector<LightGizmoRecord> light_gizmos;
    std::vector<EditGizmoRecord> edit_gizmos;
    std::weak_ptr<PointerDragDispatcher> canvas_pointer_dispatcher;
    std::vector<BoundingBoxGizmoRecord> bounding_box_gizmos;
    /**
     * The live renderer's pick pass.
     *
     * A pick renders the scene into a one-pixel target and reads it back,
     * which only the backend that owns the mesh buffers and the cloud's
     * textures can do. The renderer installs this during setup and the
     * generated `gpu_pick` calls it; a build whose loop has not started
     * yet -- or whose backend does not implement picking -- leaves it
     * empty and the pick reports a miss rather than shading something
     * plausible.
     */
    /**
     * The pin's `pickAsync` `filter` option: the shared candidate collector
     * asks it per mesh and both backends skip their pick sources under it
     * (`pickAsyncImpl`).
     */
    using PickFilter = std::function<bool(MeshHandle)>;
    /**
     * One `PickIgnore` of the `ignore` option: the mesh, and the thin
     * instances of it a pick skips; with neither an index nor a range the
     * whole mesh is skipped (`picking-ignore.ts`).
     */
    struct PickIgnore {
        MeshHandle mesh;
        std::optional<double> thin_instance_index;
        /** `start`, `count`. */
        std::optional<std::array<double, 2>> thin_instance_range;
    };
    /**
     * One storage entry of the `discard` rule: its WGSL binding, whether
     * the vertex stage reads it, and its `data`, whose bytes the pick
     * uploads for a mesh; null draws that mesh through the default pipeline.
     */
    struct PickDiscardStorage {
        std::string name;
        std::string type;
        bool vertex = false;
        std::function<std::optional<std::vector<std::uint8_t>>(MeshHandle)> data;
    };
    /**
     * The `discard` rule: its key, which names the rule generation composed,
     * the members that composition spliced, and its storage entries in
     * declaration order.
     */
    struct PickDiscard {
        std::string key;
        std::string wgsl;
        std::optional<std::string> world_adjust_wgsl;
        std::optional<std::string> vertex_data;
        std::vector<PickDiscardStorage> storage;
    };
    /**
     * The `pickAsync` options a native pick honours: an empty `filter` is
     * none, `ignore` lists the entries in the option's order (one entry is
     * a list of one), and an empty `discard` is no rule.
     */
    struct PickOptions {
        PickFilter filter;
        std::vector<PickIgnore> ignore;
        std::optional<PickDiscard> discard;
    };
    /** Null is a pick with no options. */
    std::function<PickingInfo(GpuPickerHandle, double, double, const PickOptions*)> pick_hook;
    std::shared_ptr<TextSurface> text_surface;
    std::uint64_t next_pixels_texture_identity = 1;
    /**
     * The optional Sprite2D Y-sort extension's hook, empty until a scene
     * reaches `enableSprite2DYSort`. Upstream registers the same record
     * lazily from inside the enabler, so importing (or here, generating)
     * the extension without using it installs nothing.
     */
    Sprite2DYSortHook sprite_y_sort_hook;
    std::uint64_t next_file_texture_identity = 1;
    std::unordered_map<std::string, FileTexture> file_texture_cache;
    /** Realm `loadTexture2D` calls still decoding, in call order (pal_async_engine.hpp). */
    std::vector<std::shared_ptr<FileTextureLoad>> file_texture_loads;
    /** Settled loads' texels, released at the next frame boundary (pal_texture_texels.hpp). */
    std::vector<std::shared_ptr<pal::LoadedTexels>> unread_loaded_texels;
    std::vector<RenderTexture> render_texture_facades;
};

/**
 * Resolves a deferred initial CSS canvas box before any size read observes
 * pre-seeded viewport dimensions. Once cleared, this is a single null check.
 */
inline void ensure_canvas_box(Engine& engine) {
    if (engine.ensure_canvas_box) [[unlikely]] {
        auto resolve = std::exchange(engine.ensure_canvas_box, {});
        resolve();
    }
}

/** Surface canvas CSS client size (`clientWidth`/`clientHeight`), resolving any deferred box. */
[[nodiscard]] inline double canvas_client_width(Engine& engine) {
    ensure_canvas_box(engine);
    return engine.canvas_client_width;
}
[[nodiscard]] inline double canvas_client_height(Engine& engine) {
    ensure_canvas_box(engine);
    return engine.canvas_client_height;
}

/** Surface canvas backing-store extent (`width`/`height`), resolving any deferred box. */
[[nodiscard]] inline double canvas_backing_width(Engine& engine) {
    ensure_canvas_box(engine);
    return static_cast<double>(engine.options.width);
}
[[nodiscard]] inline double canvas_backing_height(Engine& engine) {
    ensure_canvas_box(engine);
    return static_cast<double>(engine.options.height);
}

/** Per-engine table owned by IR runtime helpers; cleared with the engine. */
template <typename Table> [[nodiscard]] Table& engine_ir_table(Engine& engine) {
    static const int key = 0;
    auto& storage = engine.ir_tables[&key];
    if (!storage)
        storage = std::make_shared<Table>();
    return *static_cast<Table*>(storage.get());
}

/** A reused slot takes the next generation, so the pair names one object. */
[[nodiscard]] constexpr std::uint64_t engine_object_identity(MaterialHandle material) noexcept {
    return (std::uint64_t{material.generation} << 32) | material.value;
}
/** A reused slot takes the next generation, so the pair names one object. */
[[nodiscard]] constexpr std::uint64_t engine_object_identity(MeshHandle mesh) noexcept {
    return (std::uint64_t{mesh.generation} << 32) | mesh.value;
}

inline void mark_ui_changed(Engine& engine, bool style_changed = false) {
    ++engine.ui_revision;
    if (style_changed)
        ++engine.ui_style_revision;
}

/** Native input, selection, resize and disclosure can edit a display record before
 * the realm sees its event. Republish these even with an unchanged source revision. */
inline bool ui_display_edits_record(const UiElementRecord& record) {
    return record.tag == "input" || record.tag == "textarea" || record.tag == "option" ||
           record.tag == "select" || record.tag == "details";
}

namespace detail {
inline void note_slot_once(std::vector<std::uint8_t>& marks, std::vector<std::uint32_t>& list,
                           std::uint32_t index) {
    if (index == invalid_handle)
        return;
    if (index >= marks.size()) {
        const std::size_t grown =
            std::max<std::size_t>(static_cast<std::size_t>(index) + 1u, marks.size() * 2u);
        marks.resize(grown, 0u);
    }
    if (!marks[index]) {
        marks[index] = 1u;
        list.push_back(index);
    }
}
} // namespace detail

/** Records `index` once in `engine.ui_dirty_elements` for O(dirty) Window snapshots. */
inline void note_ui_dirty_element(Engine& engine, std::uint32_t index) {
    detail::note_slot_once(engine.ui_dirty_marks, engine.ui_dirty_elements, index);
}

/**
 * Offers the retired slots for reuse once the display took their retirement: a
 * display applies one state of the records at a time, and a slot reused within
 * one would show the new element as the old one changed.
 */
inline void offer_retired_ui_slots(Engine& engine) {
    engine.free_ui_element_slots.insert(engine.free_ui_element_slots.end(),
                                        engine.retired_ui_element_slots.begin(),
                                        engine.retired_ui_element_slots.end());
    engine.retired_ui_element_slots.clear();
}

/** Clears `engine.ui_dirty_elements` after a non-text Window snapshot commits. */
inline void drain_ui_dirty_elements(Engine& engine) {
    offer_retired_ui_slots(engine);
    for (const std::uint32_t index : engine.ui_dirty_elements) {
        if (index < engine.ui_dirty_marks.size())
            engine.ui_dirty_marks[index] = 0u;
    }
    engine.ui_dirty_elements.clear();
}

/** Use only when the mutation affects exactly these records. The Window can then
 * publish them without copying unrelated nodes, including retained detached trees. */
inline void mark_ui_records_changed(Engine& engine, std::initializer_list<UiElementHandle> handles,
                                    bool style_changed = false) {
    mark_ui_changed(engine, style_changed);
    ++engine.ui_record_revision;
    for (const auto handle : handles) {
        if (handle.value != invalid_handle) {
            handle_at(engine.ui_elements, handle).record_revision = engine.ui_record_revision;
            note_ui_dirty_element(engine, handle.value);
        }
    }
}

/** Reconstructs the live generational handle for a UI element slot, or an invalid handle if absent/retired. */
[[nodiscard]] inline UiElementHandle ui_element_handle_at(const Engine& engine,
                                                          std::uint32_t index) noexcept {
    if (index >= engine.ui_elements.size() || engine.ui_elements[index].retired)
        return {};
    return UiElementHandle{index, engine.ui_elements[index].generation};
}

/** Whether an element still is the one `element` names: its record is neither reclaimed nor another's. */
[[nodiscard]] inline bool ui_element_live(const Engine& engine, UiElementHandle element) noexcept {
    return element.value != invalid_handle &&
           ui_element_handle_at(engine, element.value) == element;
}

/**
 * The program's reference to an element: empty for one that is gone, or that
 * nothing references any more and the next safe point reclaims. A display's
 * copy, whose records have no lease, answers a reference without one.
 */
[[nodiscard]] inline UiElementRef ui_element_ref(const Engine& engine, UiElementHandle element) {
    if (!ui_element_live(engine, element))
        return {};
    const std::weak_ptr<const UiElementLease>& held = engine.ui_elements[element.value].lease;
    const std::weak_ptr<const UiElementLease> none;
    const bool leased = held.owner_before(none) || none.owner_before(held);
    if (!leased)
        return UiElementRef{element};
    auto lease = held.lock();
    return lease ? UiElementRef{element, std::move(lease)} : UiElementRef{};
}

[[nodiscard]] inline UiElementRecord::CanvasState& ui_canvas(Engine& engine,
                                                             UiElementHandle element) {
    UiElementRecord& record = handle_at(engine.ui_elements, element);
    if (!record.canvas) {
        throw std::runtime_error("Canvas2D operation requires a canvas element.");
    }
    return *record.canvas;
}

[[nodiscard]] inline ClusteredLight& clustered_light_at(Engine& engine,
                                                        ClusteredLightHandle handle) {
    auto& container = handle_at(engine.clustered_light_containers, handle.container);
    auto& list = handle.spot ? container.spot_lights : container.point_lights;
    if (handle.value >= list.size())
        throw std::out_of_range("Native clustered-light handle exceeds record count");
    return list[handle.value];
}

namespace detail {

struct GenerationalSlot {
    std::uint32_t index = invalid_handle;
    std::uint32_t generation = 0;
};

template <typename Record, typename OnReuse>
[[nodiscard]] inline GenerationalSlot
allocate_generational_slot(std::vector<Record>& records, std::vector<std::uint32_t>& free_slots,
                           Record record, const char* exhausted_message, OnReuse&& on_reuse) {
    if (!free_slots.empty()) {
        const std::uint32_t slot = free_slots.back();
        free_slots.pop_back();
        Record& existing = records[slot];
        record.generation = existing.generation + 1;
        on_reuse(record, existing);
        existing = std::move(record);
        return {slot, existing.generation};
    }
    if (records.size() >= invalid_handle)
        throw std::runtime_error(exhausted_message);
    record.generation = 0;
    const std::uint32_t slot = static_cast<std::uint32_t>(records.size());
    records.push_back(std::move(record));
    return {slot, 0};
}

template <typename Record>
[[nodiscard]] inline GenerationalSlot
allocate_generational_slot(std::vector<Record>& records, std::vector<std::uint32_t>& free_slots,
                           Record record, const char* exhausted_message) {
    return allocate_generational_slot(records, free_slots, std::move(record), exhausted_message,
                                      [](Record&, const Record&) {});
}

} // namespace detail

/** Stores a new frame task in a retired slot (at the next generation) or appends one. */
inline TaskHandle append_frame_task(Engine& engine, FrameTaskRecord task) {
    task.slot_retired = false;
    const auto slot = detail::allocate_generational_slot(
        engine.frame_tasks, engine.free_frame_task_slots, std::move(task),
        "Native frame task handle space exhausted.");
    return TaskHandle{slot.index, slot.generation};
}

/** Retires a frame task record, releasing its retained state and offering its slot for reuse. */
inline void retire_frame_task(Engine& engine, TaskHandle handle) {
    FrameTaskRecord* found = handle_find(engine.frame_tasks, handle);
    if (!found || found->slot_retired)
        return;
    const std::uint32_t generation = found->generation;
    *found = FrameTaskRecord{};
    found->generation = generation;
    found->disposed = true;
    found->slot_retired = true;
    if (has_next_generation(generation))
        engine.free_frame_task_slots.push_back(handle.value);
}

/** Stores a material record in a retired slot (at the next generation) or appends one. */
inline MaterialHandle store_material_record(Engine& engine, MaterialRecord record) {
    record.retired = false;
    const auto slot = detail::allocate_generational_slot(
        engine.materials, engine.free_material_slots, std::move(record),
        "Native material handle space exhausted.");
    return MaterialHandle{slot.index, slot.generation};
}

/** Retires a material record and offers its slot for reuse. */
inline void retire_material_record(Engine& engine, MaterialHandle handle) {
    MaterialRecord* found = handle_find(engine.materials, handle);
    if (!found || found->retired)
        return;
    const std::uint32_t generation = found->generation;
    *found = MaterialRecord{};
    found->generation = generation;
    found->retired = true;
    if (has_next_generation(generation))
        engine.free_material_slots.push_back(handle.value);
}

/** Whether a target may hold attachments. */
[[nodiscard]] inline bool render_target_allocated(const RenderTargetRecord& record) {
    return !record.retired && !record.released;
}

/** Stores a render target record in a retired slot (at the next generation) or appends one. */
inline RenderTargetHandle store_render_target_record(Engine& engine, RenderTargetRecord record) {
    record.retired = false;
    const auto slot = detail::allocate_generational_slot(
        engine.render_targets, engine.free_render_target_slots, std::move(record),
        "Native render target handle space exhausted.");
    ++engine.render_targets_version;
    return RenderTargetHandle{slot.index, slot.generation};
}

/** Retires a non-swapchain render target record and offers its slot for reuse. */
inline void retire_render_target_record(Engine& engine, RenderTargetHandle handle) {
    RenderTargetRecord* found = handle_find(engine.render_targets, handle);
    if (!found || found->swapchain || found->retired)
        return;
    const std::uint32_t generation = found->generation;
    auto lifecycle = std::move(found->lifecycle);
    *found = RenderTargetRecord{};
    found->generation = generation;
    found->lifecycle = std::move(lifecycle);
    found->retired = true;
    ++engine.render_targets_version;
    if (has_next_generation(generation))
        engine.free_render_target_slots.push_back(handle.value);
}

/** Destroys a non-swapchain render target's attachments and keeps its record. */
inline void release_render_target_record(Engine& engine, RenderTargetHandle handle) {
    RenderTargetRecord* found = handle_find(engine.render_targets, handle);
    if (!found || found->swapchain || !render_target_allocated(*found))
        return;
    found->released = true;
    found->built = false;
    found->color_texture = found->depth_texture = {};
    ++engine.render_targets_version;
}

/**
 * Disposes a target only its disposed owner names: its slot is offered for
 * reuse, unless another target still takes its extent from it.
 */
inline void dispose_owned_render_target(Engine& engine, RenderTargetHandle handle) {
    if (handle.value == invalid_handle)
        return;
    const bool scaled = std::any_of(engine.render_targets.begin(), engine.render_targets.end(),
                                    [handle](const RenderTargetRecord& record) {
                                        return !record.retired && record.scale_source == handle;
                                    });
    if (scaled)
        release_render_target_record(engine, handle);
    else
        retire_render_target_record(engine, handle);
}

/** Engine identity in source data. Realm engines retain their actual owner;
 * entry engines are borrowed only while their native lifetime is live. */
class StoredEngine {
public:
    StoredEngine() = default;
    explicit StoredEngine(Engine& engine)
        : pointer_(&engine), lifetime_(engine.lifetime.token()), owner_(engine.realm_owner.lock()) {
    }
    explicit StoredEngine(std::shared_ptr<Engine> engine)
        : pointer_(engine.get()),
          lifetime_(engine ? engine->lifetime.token() : std::weak_ptr<const int>{}),
          owner_(std::move(engine)) {}

    /** A lookup key naming `engine` by identity alone; it is never dereferenced or stored. */
    [[nodiscard]] static StoredEngine borrowed(Engine& engine) noexcept {
        StoredEngine key;
        key.pointer_ = &engine;
        return key;
    }

    [[nodiscard]] Engine& operator*() const {
        if (!pointer_ || lifetime_.expired())
            throw std::runtime_error("Stored engine context is no longer live.");
        return *pointer_;
    }
    [[nodiscard]] Engine* operator->() const { return &**this; }
    [[nodiscard]] const std::shared_ptr<Engine>& owner() const { return owner_; }
    /** A realm engine slot holds its owner: the stored engine's, which must exist. */
    operator std::shared_ptr<Engine>() const {
        if (!owner_)
            throw std::runtime_error("A stored engine without a realm owner fills an owned slot.");
        return owner_;
    }
    [[nodiscard]] Engine* identity() const noexcept { return pointer_; }
    /** The engine as a WeakMap key: its lifetime, which expires with it. */
    [[nodiscard]] std::weak_ptr<const void> weak_key() const {
        return pointer_ ? pointer_->lifetime.token() : std::weak_ptr<const int>{};
    }
    [[nodiscard]] bool operator==(const StoredEngine& other) const noexcept {
        return pointer_ == other.pointer_;
    }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(owner_); }

private:
    Engine* pointer_ = nullptr;
    std::weak_ptr<const int> lifetime_;
    std::shared_ptr<Engine> owner_;
};

/**
 * Non-owning, lifetime-checked reference to an `Engine`. Used inside closures
 * and wrappers that may outlive or be stored on the engine without forming an
 * uncollectable strong ownership cycle back to `Engine`.
 */
class WeakEngine {
public:
    WeakEngine() = default;
    explicit WeakEngine(Engine& engine) noexcept
        : pointer_(&engine), lifetime_(engine.lifetime.token()) {}
    explicit WeakEngine(const StoredEngine& stored) : WeakEngine(*stored) {}

    [[nodiscard]] bool live() const noexcept { return pointer_ != nullptr && !lifetime_.expired(); }
    explicit operator bool() const noexcept { return live(); }
    [[nodiscard]] Engine* try_get() const noexcept { return live() ? pointer_ : nullptr; }
    [[nodiscard]] Engine& operator*() const {
        if (!pointer_ || lifetime_.expired())
            throw std::runtime_error("Stored engine context is no longer live.");
        return *pointer_;
    }
    [[nodiscard]] Engine* operator->() const { return &**this; }
    [[nodiscard]] const void* identity() const noexcept { return pointer_; }
    [[nodiscard]] bool operator==(const WeakEngine& other) const noexcept {
        return pointer_ == other.pointer_ && !lifetime_.owner_before(other.lifetime_) &&
               !other.lifetime_.owner_before(lifetime_);
    }

private:
    Engine* pointer_ = nullptr;
    std::weak_ptr<const int> lifetime_;
};

/** The node a retained element ascends to: its parent, else a markup node's owner; none at a
 * document root. */
inline UiElementHandle ui_tree_parent(const UiElementRecord& record) {
    if (record.attached_to_root)
        return {};
    return record.parent.value != invalid_handle ? record.parent : record.markup_owner;
}

/** Node.contains over retained parents and markup owners; an invalid node is not contained. */
inline bool ui_contains(const Engine& engine, UiElementHandle ancestor, UiElementHandle node) {
    static_cast<void>(handle_at(engine.ui_elements, ancestor));
    for (; node.value != invalid_handle; node = ui_tree_parent(handle_at(engine.ui_elements, node)))
        if (node == ancestor)
            return true;
    return false;
}

/** Node.isConnected: the element's tree reaches the document. */
inline bool ui_is_connected(const Engine& engine, UiElementHandle element) {
    while (element.value != invalid_handle) {
        const auto& record = handle_at(engine.ui_elements, element);
        if (record.attached_to_root)
            return true;
        element = ui_tree_parent(record);
    }
    return false;
}

/** HTMLElement.isContentEditable: the nearest contenteditable state; an invalid value inherits. */
inline bool ui_is_content_editable(const Engine& engine, UiElementHandle element) {
    for (; element.value != invalid_handle;
         element = ui_tree_parent(handle_at(engine.ui_elements, element))) {
        const auto& attributes = handle_at(engine.ui_elements, element).attributes;
        const auto found = attributes.find("contenteditable");
        if (found == attributes.end())
            continue;
        std::string state = found->second;
        for (char& letter : state)
            if (letter >= 'A' && letter <= 'Z')
                letter = static_cast<char>(letter - 'A' + 'a');
        if (state.empty() || state == "true" || state == "plaintext-only")
            return true;
        if (state == "false")
            return false;
    }
    return false;
}

inline DomEventTargetValue dom_target_value(Engine& engine, DomEventTarget target) {
    DomEventTargetValue value{&engine, target, engine.lifetime.token(), {}};
    if (target.kind == DomEventTargetKind::Element)
        value.element = ui_element_ref(engine, {target.element, target.generation}).lease;
    return value;
}

/** The retained node a target names: an element or a text, invalid for another target. */
[[nodiscard]] inline UiElementRef dom_target_node(const Engine& engine,
                                                  const DomEventTargetValue& value) {
    if (value.target.kind == DomEventTargetKind::Element)
        return ui_element_ref(engine, {value.target.element, value.target.generation});
    return value.target.kind == DomEventTargetKind::Canvas ? engine.primary_canvas : UiElementRef{};
}

/** The other admitted `config.depth` is a geometry task's wrapper, not a render-target handle. */
inline bool transmission_uses_geometry_depth(const FrameTaskRecord& task) {
    return task.render.depth.source == RenderTextureSource::geometry_depth;
}

/** The controller syncs after record and just before a grab, not on a texture getter. */
inline void sync_transmission_geometry_depth(const Engine& engine, const FrameTaskRecord& task) {
    if (!task.transmission || !task.transmission->grab_depth.value_or(false) ||
        !transmission_uses_geometry_depth(task))
        return;
    task.transmission_geometry_depth_ready =
        handle_at(engine.frame_tasks, task.render.depth.task).record_state ==
        FrameTaskRecordState::recorded;
}

/** Preserve the Texture2D identity when a render-target facade enters plain data. */
inline RenderTexture retained_render_texture(Engine& engine, RenderTextureRef reference) {
    const bool transmission = reference.source == RenderTextureSource::transmission_color ||
                              reference.source == RenderTextureSource::transmission_depth;
    if (reference.source != RenderTextureSource::render_target && !transmission)
        throw std::runtime_error("Stored render textures require a render-target owner.");
    if (transmission) {
        const auto& task = handle_at(engine.frame_tasks, reference.task);
        if (!task.transmission)
            throw std::runtime_error("A transmission texture names a task without transmission.");
        reference.target = reference.source == RenderTextureSource::transmission_depth &&
                                   !transmission_uses_geometry_depth(task)
                               ? render_task_depth_target(task.render)
                               : task.render.target;
    }
    const auto& target = handle_at(engine.render_targets, reference.target);
    if (!transmission && !target.has_color)
        reference.depth_only = true;
    for (const auto& facade : engine.render_texture_facades) {
        const auto& previous = facade.source->reference;
        if (previous.source == reference.source && previous.task == reference.task &&
            previous.target == reference.target && previous.depth_only == reference.depth_only &&
            previous.record_sampler == reference.record_sampler &&
            previous.record_sampler_object == reference.record_sampler_object)
            return facade;
    }
    RenderTexture facade;
    facade.identity = engine.next_file_texture_identity++;
    facade.width = target.width;
    facade.height = target.height;
    if (reference.source == RenderTextureSource::transmission_depth &&
        transmission_uses_geometry_depth(handle_at(engine.frame_tasks, reference.task))) {
        // Geometry attachments are built at the frame extent, not the colour target's descriptor size.
        ensure_canvas_box(engine);
        facade.width = static_cast<std::uint32_t>(engine.options.width);
        facade.height = static_cast<std::uint32_t>(engine.options.height);
    }
    if (reference.source == RenderTextureSource::transmission_color) {
        // createRenderTaskTransmission's square grab, sampled without a Y flip.
        const auto& grab = handle_at(engine.frame_tasks, reference.task).transmission;
        if (!grab)
            throw std::runtime_error(
                "A transmission grab texture names a render task without transmission.");
        const auto size = grab->grab_size;
        facade.width = size;
        facade.height = size;
    }
    // A record over the colour view states no `invertY`; the target's own
    // colour facade states `invertY: true`.
    facade.uv_invert_y =
        !transmission && target.has_color && !reference.depth_only && !reference.record_sampler;
    facade.source = std::make_shared<RenderTextureData>(
        RenderTextureData{&engine, engine.lifetime.token(), reference, target.lifecycle});
    engine.render_texture_facades.push_back(facade);
    return facade;
}

/** A pass samples the depth attachment itself, without requesting a separate material texture facade. */
inline void require_render_target_depth_binding(Engine& engine, RenderTargetHandle handle) {
    auto& depth = handle_at(engine.render_targets, handle);
    if (depth.has_depth && !depth.depth_binding) {
        depth.depth_binding = true;
        ++engine.render_targets_version;
    }
}

/** `enableRenderTaskTransmission`: the settings a later call merges, as the pin's `applyTransmissionOptions`. */
inline TransmissionGrab enable_render_task_transmission(Engine& engine, TaskHandle task,
                                                        RenderTaskTransmission options) {
    auto& record = handle_at(engine.frame_tasks, task);
    if (record.kind != FrameTaskKind::render)
        throw std::runtime_error("enableRenderTaskTransmission requires a render task.");
    if (options.grab_depth.value_or(false) && transmission_uses_geometry_depth(record)) {
        if (!record.transmission || !record.transmission->grab_depth.value_or(false)) {
            if (record.record_state == FrameTaskRecordState::recorded)
                throw std::runtime_error(
                    "enableRenderTaskTransmission's grabDepth must precede the task's recording.");
            // Both backends allocate geometry depths with sampled usage only when reached.
            ++engine.render_targets_version;
        }
    }
    if (!record.transmission) {
        record.transmission = options;
    } else {
        auto& merged = *record.transmission;
        if (options.copy_count)
            merged.copy_count = options.copy_count;
        if (options.generate_mipmaps)
            merged.generate_mipmaps = options.generate_mipmaps;
        if (options.mip_level_count)
            merged.mip_level_count = options.mip_level_count;
        if (options.grab_depth)
            merged.grab_depth = options.grab_depth;
    }
    // grabDepth samples the task's depth attachment at the pass break.
    if (record.transmission->grab_depth.value_or(false) &&
        !transmission_uses_geometry_depth(record) &&
        render_task_depth_target(record.render).value != invalid_handle) {
        const auto owner = render_task_depth_target(record.render);
        const auto& target = handle_at(engine.render_targets, owner);
        if (target.has_depth && !target.depth_binding && !target.sampled_depth &&
            record.record_state == FrameTaskRecordState::recorded)
            throw std::runtime_error(
                "enableRenderTaskTransmission's grabDepth must precede the task's recording.");
        require_render_target_depth_binding(engine, owner);
    }
    // A multisampled target's grab averages its colour samples.
    if (record.render.target.value != invalid_handle) {
        auto& target = handle_at(engine.render_targets, record.render.target);
        if (target.samples > 1 && target.has_color && !target.color_binding) {
            if (record.record_state == FrameTaskRecordState::recorded)
                throw std::runtime_error("enableRenderTaskTransmission on a multisampled target "
                                         "must precede the task's recording.");
            target.color_binding = true;
        }
    }
    return TransmissionGrab{task};
}

/** `SceneColorGrab.texture`: null until the task's frame graph built it (registration). */
inline js::Nullable<StoredTexture> transmission_grab_texture(Engine& engine,
                                                             const TransmissionGrab& grab) {
    const auto& record = handle_at(engine.frame_tasks, grab.task);
    if (record.record_state != FrameTaskRecordState::recorded)
        return {};
    RenderTextureRef reference;
    reference.source = RenderTextureSource::transmission_color;
    reference.task = grab.task;
    return StoredTexture{retained_render_texture(engine, reference)};
}

/** `SceneColorGrab.depthTexture`: null as well when `grabDepth` is off or the target has no depth. */
inline js::Nullable<StoredTexture> transmission_grab_depth_texture(Engine& engine,
                                                                   const TransmissionGrab& grab) {
    const auto& record = handle_at(engine.frame_tasks, grab.task);
    if (record.record_state != FrameTaskRecordState::recorded || !record.transmission ||
        !record.transmission->grab_depth.value_or(false) ||
        !(transmission_uses_geometry_depth(record)
              ? record.transmission_geometry_depth_ready
              : handle_at(engine.render_targets, render_task_depth_target(record.render))
                    .has_depth))
        return {};
    RenderTextureRef reference;
    reference.source = RenderTextureSource::transmission_depth;
    reference.task = grab.task;
    return StoredTexture{retained_render_texture(engine, reference)};
}

/**
 * A `Texture2D` record made of GPU parts: the pin's bindings sample its view
 * through its sampler, so it is the view's texels at the sampler's state. The
 * fields they do not read must agree: the view is of the record's own
 * texture, at that texture's size.
 */
inline FileTexture gpu_parts_texture(Engine& engine, const GpuTextureIdentity& texture,
                                     const GpuTextureView& view, const GpuSampler& sampler,
                                     double width, double height) {
    const GpuTextureTexels& texels = gpu_texture_texels(view.texture);
    if (!(view.texture == texture) || width != texels.width || height != texels.height)
        throw std::runtime_error(
            "A Texture2D made of GPU parts binds a view of its own texture at that texture's size.");
    FileTexture result;
    result.data.float_texels = view.texture.texels;
    result.data.sampler = sampler.state;
    result.width = texels.width;
    result.height = texels.height;
    result.identity = engine.next_file_texture_identity++;
    return result;
}

/** A `loadTexture2D` record before its image is read: sampler, upload flags and identity. */
inline FileTexture file_texture_record(Engine& engine, TextureSamplerState sampler, bool invert_y,
                                       bool srgb, bool premultiply_alpha) {
    FileTexture texture;
    texture.data.sampler = sampler;
    texture.data.invert_y = invert_y;
    texture.data.premultiply_alpha = premultiply_alpha;
    texture.data.srgb = srgb;
    texture.identity = engine.next_file_texture_identity++;
    return texture;
}

inline bool has_sprite_renderers(const Engine& engine) {
    return !engine.sprite_renderer_contexts().empty();
}

/** A GPU device's `uncapturederror` event. */
struct GpuErrorEvent : TargetEventFlags {
    std::string message;
};

struct Engine::DeviceRecoveryState {
    std::vector<std::shared_ptr<DeviceRecoveryRegistration>> registrations;
    std::vector<std::shared_ptr<DeviceRecoveryRegistration>> in_flight;
    /** Each device generation's `uncapturederror` listeners. */
    std::unordered_map<std::uint64_t, PlatformEventListeners<void(const GpuErrorEvent&)>>
        error_listeners;
    std::unordered_map<const SceneState*, GpuTextureIdentity> environments;
    std::unordered_map<const SceneState*, std::size_t> renderable_counts;
    std::vector<GpuTextureIdentity> shadows;
    GpuTextureIdentity fallback;
    /** `_armedDevice`: the generation whose loss the handler recovers, 0 for none. */
    double armed_device = 0.0;
    /** `_forceNextLoss`. */
    bool requested = false;
    /** `_recovering`. */
    bool recovering = false;
    bool resources_ready = false;
    bool disposed = false;
};

/** `_deviceLostRecovery._meshCaptureRefs`: a scene registration retains each new mesh's CPU streams. */
[[nodiscard]] inline bool captures_mesh_recovery(const Engine& engine) {
    return engine.device_recovery &&
           std::ranges::any_of(engine.device_recovery->registrations, [](const auto& registration) {
               return registration->kind == "scene";
           });
}

/**
 * The identity a backend publishes for a texture the device-recovery
 * observers watch: the current device generation and a fresh ordinal. A
 * backend calls it once per texture it publishes and again only when the
 * texture behind an identity changed, so two identities compare equal
 * exactly when the same texture stood behind both.
 */
inline GpuTextureIdentity publish_gpu_texture_identity(Engine& engine) {
    return {engine.device_generation, ++engine.published_gpu_objects, nullptr};
}

inline GpuDeviceIdentity gpu_device_identity(Engine& engine) {
    return {&engine, engine.device_generation};
}
/**
 * A `GPUSamplerDescriptor` as a texture binds it: `webgpu_sampler`'s
 * resolution, which the state holds but for a LOD floor, refused.
 */
inline TextureSamplerState texture_sampler_state(const GpuSamplerDescriptor& descriptor) {
    using Address = pal::WebGpuSampler::Address;
    const pal::WebGpuSampler sampler = pal::webgpu_sampler(descriptor);
    if (sampler.lod_min_clamp != 0.0f)
        pal::webgpu_refuse("a texture's sampler state has no LOD floor.");
    const auto filter = [](bool linear) {
        return linear ? TextureFilter::linear : TextureFilter::nearest;
    };
    const auto address = [](Address mode) {
        return mode == Address::repeat          ? TextureAddressMode::repeat
               : mode == Address::mirror_repeat ? TextureAddressMode::mirror
                                                : TextureAddressMode::clamp;
    };
    return {filter(sampler.min_linear),
            filter(sampler.mag_linear),
            sampler.mipmap_linear ? TextureMipmapMode::linear : TextureMipmapMode::nearest,
            address(sampler.address_u),
            address(sampler.address_v),
            static_cast<float>(sampler.max_anisotropy),
            sampler.lod_max_clamp,
            address(sampler.address_w)};
}
/** `device.createSampler(descriptor)`: a sampler object of its own each call. */
inline GpuSampler create_device_sampler(const GpuDeviceIdentity& device,
                                        const GpuSamplerDescriptor& descriptor) {
    return {device, texture_sampler_state(descriptor), ++device.engine->published_gpu_objects};
}
inline GpuTextureView create_texture_view(Engine& engine, const GpuTextureIdentity& texture) {
    return {texture, ++engine.published_gpu_objects};
}
/**
 * `texture.sampler` read off a stored Texture2D: a record over a colour view
 * answers with its own sampler, and a render-target facade answers with its
 * target's sampler (or the default sampler state).
 */
inline GpuSampler stored_texture_gpu_sampler(Engine& engine, const StoredTexture& texture) {
    const RenderTextureRef* reference = stored_render_texture(texture);
    if (!reference)
        throw std::runtime_error(
            "Only a stored Texture2D record over a colour view keeps its sampler object.");
    if (reference->record_sampler)
        return {gpu_device_identity(engine), *reference->record_sampler,
                reference->record_sampler_object};
    const RenderTargetRecord* target = reference->source == RenderTextureSource::render_target
                                           ? handle_find(engine.render_targets, reference->target)
                                           : nullptr;
    const auto* sampler =
        target ? &(reference->depth_only ? target->depth_sampler : target->sampler) : nullptr;
    return {gpu_device_identity(engine), sampler && *sampler ? **sampler : TextureSamplerState{},
            reference->record_sampler_object};
}
/**
 * The targets a task's record builds (`buildRenderTarget`): a
 * render task its own target and, under MSAA, its resolve target unless the
 * target is shared; an effect task its target; a copy task its target and
 * resolve target; a geometry task its target; a post-process task its
 * output; a depth-resolve task its target while that has no depth texture.
 * Each build of a target the records allocate makes new textures.
 */
inline void record_task_targets(Engine& engine, const FrameTaskRecord& task) {
    const auto build = [&engine](RenderTargetHandle target) {
        auto* record = handle_find(engine.render_targets, target);
        if (!record)
            return;
        record->built = true;
        if (record->swapchain || record->allocation != TargetAllocation::record)
            return;
        if (record->has_color)
            record->color_texture = publish_gpu_texture_identity(engine);
        if (record->has_depth)
            record->depth_texture = publish_gpu_texture_identity(engine);
    };
    switch (task.kind) {
    case FrameTaskKind::render:
        if (task.render.shared_target)
            return;
        build(task.render.target);
        if (const auto* target = handle_find(engine.render_targets, task.render.target);
            target && target->samples > 1)
            build(task.render.resolve_target);
        return;
    case FrameTaskKind::effect:
        build(task.effect.target);
        return;
    case FrameTaskKind::copy:
        build(task.copy.target);
        build(task.copy.resolve_target);
        return;
    case FrameTaskKind::geometry:
        build(task.geometry.target);
        return;
    case FrameTaskKind::post_process:
        build(task.post_process.output_target);
        return;
    case FrameTaskKind::depth_resolve:
        // `!target._depthTexture`: none declared, or not yet allocated.
        if (const auto* target = handle_find(engine.render_targets, task.depth_resolve.target);
            target && (!target->has_depth || !target->built))
            build(task.depth_resolve.target);
        return;
    default:
        return;
    }
}
/**
 * `published`'s identity for the backend's allocation `allocation`: the one
 * the attachment had from its first read, kept through its first allocation
 * and every frame that keeps that allocation, and a fresh one where the
 * backend replaced it or the device was lost.
 */
inline const GpuTextureIdentity&
published_attachment(Engine& engine, PublishedAttachment& published, std::uint64_t allocation) {
    if (published.texture.object == 0 || published.texture.generation != engine.device_generation ||
        (published.allocation != 0 && published.allocation != allocation))
        published.texture = publish_gpu_texture_identity(engine);
    published.allocation = allocation;
    return published.texture;
}
/**
 * `rt._colorTexture`, or its `_depthTexture`: null for an attachment the
 * target does not have, until a build allocated it and after disposal. The
 * swapchain's is the texture each frame acquires, a surface target's follows
 * its resize replacements, and an eager target's is its facade's
 * `.texture`.
 */
[[nodiscard]] inline js::Nullable<GpuTextureIdentity>
render_target_attachment(Engine& engine, RenderTargetHandle target, bool depth) {
    auto& record = handle_at(engine.render_targets, target);
    if (!render_target_allocated(record) || !(depth ? record.has_depth : record.has_color))
        return std::nullopt;
    if (record.swapchain)
        return published_attachment(
            engine, record.eager_color,
            std::bit_cast<std::uint64_t>(engine.animation_frame_timestamp_ms));
    if (record.allocation == TargetAllocation::record) {
        if (!record.built)
            return std::nullopt;
        return depth ? record.depth_texture : record.color_texture;
    }
    return published_attachment(
        engine, depth ? record.eager_depth : record.eager_color,
        record.allocation == TargetAllocation::surface ? record.attachment_allocation : 0);
}
/**
 * `texture.texture` of a render-target or transmission-depth Texture2D: the
 * `GPUTexture` behind it, a new object per reallocation as the pin's is. A
 * fixed-size target keeps the one it was created with (the native rebuilds
 * that reallocate it are not the pin's), a surface-sized one takes one per
 * resize, a frame-graph target the `_colorTexture` each build publishes, and
 * the transmission depth snapshot one per extent it is allocated at.
 */
inline GpuTextureIdentity render_texture_gpu_texture(Engine& engine,
                                                     const RenderTextureRef& texture) {
    if (texture.source == RenderTextureSource::transmission_depth) {
        auto& task = handle_at(engine.frame_tasks, texture.task);
        return published_attachment(engine, task.transmission_depth,
                                    task.transmission_depth_allocation);
    }
    if (texture.source != RenderTextureSource::render_target)
        throw std::runtime_error("Only a render target's or a transmission grab's depth "
                                 "Texture2D represents the GPUTexture behind it.");
    auto& record = handle_at(engine.render_targets, texture.target);
    if (texture.depth_only || !record.has_color)
        throw std::runtime_error("A render target's depth facade does not represent the "
                                 "GPUTexture behind it.");
    const js::Nullable<GpuTextureIdentity> built =
        render_target_attachment(engine, texture.target, false);
    if (!built)
        throw std::runtime_error(
            "A frame-graph render target has no colour texture before its build.");
    return *built;
}
/** `texture.texture` of a stored Texture2D: its render source's (`render_texture_gpu_texture`). */
inline GpuTextureIdentity render_texture_gpu_texture(Engine& engine, const StoredTexture& texture) {
    const RenderTextureRef* reference = stored_render_texture(texture);
    if (!reference)
        throw std::runtime_error("Only a render target's Texture2D represents the GPUTexture "
                                 "behind it.");
    return render_texture_gpu_texture(engine, *reference);
}
/** `texture.texture` on any Texture2D: returns its live render-target GPUTexture identity when available, or a stable identity for file/pixel/solid textures without throwing. */
inline GpuTextureIdentity stored_texture_gpu_texture(Engine& engine, const StoredTexture& texture) {
    if (const RenderTextureRef* reference = stored_render_texture(texture)) {
        if (reference->source == RenderTextureSource::transmission_depth)
            return render_texture_gpu_texture(engine, *reference);
        if (reference->source == RenderTextureSource::render_target) {
            const auto& record = handle_at(engine.render_targets, reference->target);
            return render_target_attachment(engine, reference->target,
                                            reference->depth_only || !record.has_color)
                .value_or(GpuTextureIdentity{});
        }
    }
    GpuTextureIdentity id{};
    id.generation = engine.device_generation;
    id.object = static_cast<std::uint64_t>(texture.index() + 1u);
    return id;
}
/**
 * `rt._colorView`, or its `_depthView`: the one view `buildRenderTarget`
 * creates with each texture, so that allocation's ordinal names the view
 * object too (the shared counter gives no other object that ordinal).
 */
[[nodiscard]] inline js::Nullable<GpuTextureView>
render_target_attachment_view(Engine& engine, RenderTargetHandle target, bool depth) {
    const js::Nullable<GpuTextureIdentity> texture =
        render_target_attachment(engine, target, depth);
    if (!texture)
        return std::nullopt;
    return GpuTextureView{*texture, texture->object};
}
/** `texture.sampler = sampler` on a render target's texture or depth facade. */
inline void set_render_texture_sampler(Engine& engine, const RenderTextureRef& texture,
                                       const GpuSampler& sampler) {
    if (texture.source != RenderTextureSource::render_target)
        throw std::runtime_error("A sampler is set only on a render target's texture.");
    auto& target = handle_at(engine.render_targets, texture.target);
    (texture.depth_only ? target.depth_sampler : target.sampler) = sampler.state;
}
/** The same on a Texture2D in plain data: the render target its facade keeps (`stored_render_texture`). */
inline void set_render_texture_sampler(Engine& engine, const StoredTexture& texture,
                                       const GpuSampler& sampler) {
    const auto* reference = stored_render_texture(texture);
    if (!reference)
        throw std::runtime_error("A sampler is set only on a render target's texture.");
    set_render_texture_sampler(engine, *reference, sampler);
}
/** The sampler `texture.sampler` set for a bound render texture, or none. */
inline const TextureSamplerState* render_texture_sampler(const Engine& engine,
                                                         const RenderTextureRef& texture) {
    if (texture.record_sampler)
        return &*texture.record_sampler;
    const RenderTargetRecord* target = texture.source == RenderTextureSource::render_target
                                           ? handle_find(engine.render_targets, texture.target)
                                           : nullptr;
    const auto* sampler =
        target ? &(texture.depth_only ? target->depth_sampler : target->sampler) : nullptr;
    return sampler && *sampler ? &**sampler : nullptr;
}
EnvironmentIdentity environment_identity(const Scene& scene);
GpuTextureIdentity environment_texture_identity(const EnvironmentIdentity& environment);
GpuTextureIdentity fallback_texture_identity(const Engine& engine);
GpuTextureIdentity shadow_texture_identity(const Engine& engine, ShadowGeneratorHandle shadow);
std::size_t scene_renderable_count(const Scene& scene);
/** `device.addEventListener("uncapturederror", ...)`: a second live addition of `identity` is ignored. */
void add_gpu_error_listener(GpuDeviceIdentity device, std::size_t identity,
                            js::Callback<void(const GpuErrorEvent&)> listener, bool once = false);
void remove_gpu_error_listener(GpuDeviceIdentity device, std::size_t identity);
void report_gpu_error(Engine& engine, const std::string& error);
std::shared_ptr<DeviceRecoveryRegistration> enable_device_lost_scene_recovery(Engine& engine);
void disable_device_recovery(const std::shared_ptr<DeviceRecoveryRegistration>& registration);
void force_device_loss(Engine& engine);
inline void track_thin_instance_gpu_pool(Engine& engine,
                                         const std::shared_ptr<ThinInstancePoolData>& pool) {
    if (!pool)
        return;
    auto& owners = engine.thin_instance_gpu_owners;
    const auto [entry, inserted] = owners.try_emplace(pool.get(), pool);
    if (!inserted) {
        if (entry->second.expired())
            entry->second = pool;
        return;
    }
    if (++engine.thin_instance_gpu_prune_count >= std::max<std::size_t>(64, owners.size() / 2)) {
        std::erase_if(owners, [](const auto& entry) { return entry.second.expired(); });
        engine.thin_instance_gpu_prune_count = 0;
    }
}
inline void assert_thin_instance_device_recovery_supported(Engine& engine) {
    const auto live = [](const GpuHandle& buffer) { return buffer && buffer->resource_alive(); };
    for (auto entry = engine.thin_instance_gpu_owners.begin();
         entry != engine.thin_instance_gpu_owners.end();) {
        const auto pool = entry->second.lock();
        if (!pool) {
            entry = engine.thin_instance_gpu_owners.erase(entry);
            continue;
        }
        if (live(pool->gpu_buffer) || live(pool->color_gpu_buffer) || live(pool->draw_args_buffer))
            throw std::runtime_error(
                "Device recovery does not represent live thin-instance GPU buffer ownership.");
        ++entry;
    }
}
void begin_device_recovery(Engine& engine);
void complete_device_recovery(Engine& engine);
void fail_device_recovery(Engine& engine, const std::string& error);
void dispose_engine(Engine& engine);
void register_managed_resource_disposer(Engine& engine, std::function<void()> dispose);

/**
 * Whether `mesh` still names its slot's occupant: in range and issued for
 * the record's current generation. A handle kept past its mesh's
 * retirement fails this once `store_mesh_record` has reused the slot.
 */
inline bool mesh_handle_current(const Engine& engine, MeshHandle mesh) {
    return handle_names_record(engine.meshes, mesh);
}

/** A mesh as a weak-collection key: one token per mesh, kept past its retirement. */
inline std::weak_ptr<const void> mesh_weak_identity(Engine& engine, MeshHandle mesh) {
    return engine.mesh_identities.at((static_cast<std::uint64_t>(mesh.generation) << 32) |
                                     mesh.value);
}

/**
 * Whether `owner`, an import, has not had its root added to a scene nor its
 * links set (`AssetRecord::hierarchy_linked`). An import whose program set
 * some of its links but not all has worlds composing over part of its
 * chain, which no native world read represents.
 */
inline bool imported_hierarchy_unlinked(const Engine& engine, AssetHandle owner) {
    if (owner.value >= engine.assets.size())
        return false;
    const auto& record = engine.assets[owner.value];
    if (record.hierarchy_linked)
        return false;
    if (record.linked_import_nodes != 0)
        throw std::runtime_error(
            "A world matrix of an imported hierarchy with only some parent links set is not "
            "represented natively.");
    return true;
}

/**
 * The record a table's handle names, or null once a later mesh took the
 * slot of the disposed mesh it named. The pin keeps writing a disposed mesh
 * a table still names -- an animation target, a skeleton's palette, a
 * deformation. While its record is retired but still in its slot, the
 * write lands on it, and a child or a table that reads it follows; a slot
 * is reused only once no mesh composes under it and no reader names it
 * (`offer_retired_mesh_slot`), so a writer that finds no record skips a
 * write nothing can observe.
 */
inline MeshRecord* current_mesh_record(Engine& engine, MeshHandle mesh) {
    return handle_find(engine.meshes, mesh);
}

inline const MeshRecord* current_mesh_record(const Engine& engine, MeshHandle mesh) {
    return handle_find(engine.meshes, mesh);
}

/** The generated composition-table row a draw of `mesh` reads (`MeshCompositionRows`). */
inline std::uint32_t composition_feature_mesh(const Engine& engine, MeshHandle mesh) {
    return handle_at(engine.meshes, mesh).composition_feature_row;
}

/**
 * The next mesh `store_mesh_record` stores comes from the runtime creation
 * site `profile` and reads that site's composition row.
 */
inline void store_next_mesh_with_profile(Engine& engine, std::uint32_t profile) {
    MeshCompositionRows& rows = engine.mesh_composition_rows;
    if (profile >= rows.profile_rows.size()) {
        throw std::runtime_error("A runtime mesh names no generated composition profile.");
    }
    rows.pending_profile = profile;
}

/**
 * The row a mesh stored now reads, per `MeshCompositionRows`: its runtime
 * creation site's, else the row a clone copied from its source, else the
 * next original's.
 */
inline std::uint32_t stored_mesh_composition_row(Engine& engine, std::uint32_t copied_row) {
    MeshCompositionRows& rows = engine.mesh_composition_rows;
    if (const auto profile = std::exchange(rows.pending_profile, std::nullopt)) {
        return rows.profile_rows[*profile];
    }
    if (copied_row != invalid_handle) {
        return copied_row;
    }
    const std::uint32_t original = rows.originals_stored++;
    const auto static_count = static_cast<std::uint32_t>(rows.static_rows.size());
    return original < static_count ? rows.static_rows[original]
                                   : rows.row_count + (original - static_count);
}

/**
 * A transform node's liveness. The pin's TransformNode is a JavaScript
 * object the collector frees once nothing reaches it, and it has no
 * disposal of its own: removing it from a scene detaches it and nothing
 * more. So a node's record lives exactly as long as some handle to it
 * does -- the program's, a mesh's `parent`, another node's `parent` or
 * `children`, a physics body's, a gizmo's -- and every handle shares this
 * lease. It is a collected value: its trace names the handles the node's
 * own record holds (`parent`, `children`, the registry), so a hierarchy
 * nothing else reaches is freed as a cycle, as JavaScript frees it. The
 * lease's end queues the record; `reclaim_transform_nodes` releases it at
 * the next safe point.
 */
struct TransformNodeLeaseTable {
    /** The engine, while `engine_alive` says it has not moved or gone. */
    const Engine* engine = nullptr;
    std::weak_ptr<const int> engine_alive;
    explicit TransformNodeLeaseTable(Engine& owner)
        : engine(&owner), engine_alive(owner.lifetime.token()) {}
    static const auto& release_queue(Engine& owner) { return owner.released_transform_nodes; }
    void trace_record(std::uint32_t slot, std::uint32_t generation,
                      const js::TraceVisitor& visitor) const {
        if (engine_alive.expired() || slot >= engine->transform_nodes.size()) {
            return;
        }
        const TransformNodeRecord& record = engine->transform_nodes[slot];
        if (record.generation != generation || record.retired) {
            return;
        }
        visitor(record.parent);
        visitor(record.children);
        visitor(record.parented_nodes);
    }
};

struct MeshLeaseTable {
    explicit MeshLeaseTable(Engine&) {}
    static const auto& release_queue(Engine& owner) { return owner.released_mesh_names; }
};

/** Last-owner release queues a record; the table supplies any collected edges. */
template <typename Table> struct RecordLease : private Table {
    std::weak_ptr<ReleasedRecords> released;
    std::uint32_t slot;
    std::uint32_t generation;

    RecordLease(Engine& owner, std::uint32_t record_slot, std::uint32_t record_generation)
        : Table(owner), released(Table::release_queue(owner)), slot(record_slot),
          generation(record_generation) {}
    RecordLease(const RecordLease&) = delete;
    RecordLease& operator=(const RecordLease&) = delete;
    ~RecordLease() {
        if (const auto queue = released.lock()) {
            queue->emplace_back(slot, generation);
        }
    }
    void gc_trace(const js::TraceVisitor& visitor) const
        requires requires(const Table& table) { table.trace_record(slot, generation, visitor); }
    {
        Table::trace_record(slot, generation, visitor);
    }
};

/**
 * Releases the records of the transform nodes whose lease ended: each
 * drops the handles it held, which may end further leases, and offers its
 * slot to the next `create_transform_node`. A mesh composing under a node
 * holds a handle to it, so no live mesh names a released node.
 */
inline void reclaim_transform_nodes(Engine& engine) {
    ReleasedTransformNodes& released = *engine.released_transform_nodes;
    while (!released.empty()) {
        const auto [slot, generation] = released.back();
        released.pop_back();
        if (slot >= engine.transform_nodes.size()) {
            continue;
        }
        TransformNodeRecord& record = engine.transform_nodes[slot];
        if (record.generation != generation || record.retired) {
            continue;
        }
        record.retired = true;
        // Moved out first: destroying the handles can end more leases,
        // which queue their records while this one is already settled.
        TransformNodeHandle parent = std::move(record.parent);
        std::vector<TransformNodeChild> children = std::move(record.children);
        std::vector<TransformNodeHandle> parented_nodes = std::move(record.parented_nodes);
        release_storage(record.parented_meshes);
        record.parent = TransformNodeHandle{};
        record.children = {};
        record.parented_nodes = {};
        std::string().swap(record.name);
        if (has_next_generation(generation))
            engine.free_transform_node_slots.push_back(slot);
    }
}

/**
 * An element's liveness, a TransformNode's twin (`TransformNodeLeaseTable`):
 * a detached DOM node lives as long as the script reaches it, and one in a
 * tree as long as any node of the tree is reached. Its trace names what the
 * node reaches: its tree neighbours, its listeners and a canvas's sources. A
 * document's tree is held by its roots.
 */
struct UiElementLeaseTable {
    /** The engine, while `engine_alive` says it has not moved or gone. */
    const Engine* engine = nullptr;
    std::weak_ptr<const int> engine_alive;
    explicit UiElementLeaseTable(Engine& owner)
        : engine(&owner), engine_alive(owner.lifetime.token()) {}
    static const auto& release_queue(Engine& owner) { return owner.released_ui_elements; }
    void trace_record(std::uint32_t slot, std::uint32_t generation,
                      const js::TraceVisitor& visitor) const {
        if (engine_alive.expired() || slot >= engine->ui_elements.size())
            return;
        const UiElementRecord& record = engine->ui_elements[slot];
        if (record.generation != generation || record.retired)
            return;
        visitor(record.parent);
        visitor(record.children);
        visitor(record.markup_owner);
        visitor(record.markup_children);
        for (const auto& [event, listeners] : record.event_callbacks)
            visitor(listeners);
        visitor(record.file_change_callbacks);
        if (engine->element_listeners)
            engine->element_listeners->trace_element(slot, visitor);
    }
};

/** Stores a UI element record in a retired slot (at the next generation) or appends one. */
inline UiElementRef store_ui_element_record(Engine& engine, UiElementRecord record) {
    record.retired = false;
    const bool is_form = ui_display_edits_record(record);
    const auto slot = detail::allocate_generational_slot(
        engine.ui_elements, engine.free_ui_element_slots, std::move(record),
        "Native UI element handle space exhausted.");
    auto lease = js::make_gc_shared<UiElementLease>(engine, slot.index, slot.generation);
    engine.ui_elements[slot.index].lease = lease;
    note_ui_dirty_element(engine, slot.index);
    if (is_form)
        detail::note_slot_once(engine.ui_form_marks, engine.ui_form_elements, slot.index);
    return {UiElementHandle{slot.index, slot.generation}, std::move(lease)};
}

/**
 * Releases the records of the elements whose lease ended: each drops the
 * references it held, which may end further leases. Runs between two tasks
 * of the element's realm, so no running code names a released element.
 */
inline void reclaim_ui_elements(Engine& engine) {
    ReleasedUiElements& released = *engine.released_ui_elements;
    while (!released.empty()) {
        const auto [slot, generation] = released.back();
        released.pop_back();
        const UiElementHandle element{slot, generation};
        UiElementRecord* found = handle_find(engine.ui_elements, element);
        if (!found || found->retired)
            continue;
        if (engine.element_listeners)
            engine.element_listeners->forget_element(slot);
        if (engine.ui_element_retired)
            engine.ui_element_retired(element);
        if (engine.ui_focused_element == element)
            engine.ui_focused_element = {};
        engine.ui_control_requests.forget(element);
        std::erase_if(engine.ui_scroll_requests,
                      [&](const auto& request) { return request.first == element; });
        // Moved out first: destroying the references can end more leases,
        // which queue their records while this one is already settled.
        const UiElementRecord ended = std::exchange(*found, UiElementRecord{});
        found->generation = generation;
        found->retired = true;
        note_ui_dirty_element(engine, slot);
        if (has_next_generation(generation))
            engine.retired_ui_element_slots.push_back(slot);
    }
}

/** Stores a new geometry record in a slot no record names any more, or a new one. */
inline std::uint32_t store_geometry_record(Engine& engine, ModelGeometry geometry) {
    if (!engine.free_geometry_slots.empty()) {
        const std::uint32_t slot = engine.free_geometry_slots.back();
        engine.free_geometry_slots.pop_back();
        engine.geometries[slot] = std::move(geometry);
        return slot;
    }
    engine.geometries.push_back(std::move(geometry));
    return static_cast<std::uint32_t>(engine.geometries.size() - 1);
}

/** Frees the arrays of a geometry its last owner let go, and offers its slot. */
inline void release_unowned_geometry(Engine& engine, std::uint32_t geometry) {
    release_geometry_storage(engine.geometries.at(geometry));
    engine.free_geometry_slots.push_back(geometry);
}

/**
 * Offers a retired mesh's slot for reuse once no live mesh composes its
 * world under it and no table that reads it names it (`name_mesh`). The pin
 * keeps a disposed parent alive for as long as a child's `parent` names it,
 * and that child keeps drawing under the parent's last world matrix. A table
 * that only writes a disposed mesh or compares it (a traversal `children`
 * list, a loader's asset tables, an animation target, a light's mesh lists)
 * holds its handle, whose generation tells it apart from the slot's next
 * occupant: every reader of those writes keeps the slot itself.
 */
inline void offer_retired_mesh_slot(Engine& engine, MeshHandle mesh) {
    MeshRecord* record = handle_find(engine.meshes, mesh);
    if (record && record->retired && !record->slot_offered && record->parented_meshes.empty() &&
        record->names.expired() && has_next_generation(record->generation)) {
        record->slot_offered = true;
        engine.free_mesh_slots.push_back(mesh.value);
    }
}

/** Offers the slots of the retired meshes whose last table name ended. */
inline void reclaim_mesh_names(Engine& engine) {
    ReleasedMeshNames& released = *engine.released_mesh_names;
    while (!released.empty()) {
        const auto [slot, generation] = released.back();
        released.pop_back();
        offer_retired_mesh_slot(engine, MeshHandle{slot, generation});
    }
}

/**
 * A share of `mesh`'s name lease for a table or boxed program value that keeps
 * reading it after `removeFromScene` (`MeshNameLease`). A live record keeps its
 * own share (`live_name`) so transient boxes reuse one lease; a retired mesh
 * named again drains pending releases and takes its slot back if it was offered.
 */
inline MeshName name_mesh_record(Engine& engine, MeshRecord& record, MeshHandle mesh) {
    if (MeshName shared = record.names.lock()) {
        return shared;
    }
    if (record.retired) {
        reclaim_mesh_names(engine);
    }
    if (record.slot_offered) {
        std::erase(engine.free_mesh_slots, mesh.value);
        record.slot_offered = false;
    }
    MeshName lease = std::make_shared<const MeshNameLease>(engine, mesh.value, mesh.generation);
    record.names = lease;
    if (!record.retired) {
        record.live_name = lease;
    }
    return lease;
}

inline MeshName name_mesh(Engine& engine, MeshHandle mesh) {
    return name_mesh_record(engine, handle_at(engine.meshes, mesh), mesh);
}

/** `name_mesh` for a handle that may be stale: no name once a later mesh took the slot. */
inline MeshName find_mesh_name(Engine& engine, MeshHandle mesh) {
    MeshRecord* record = handle_find(engine.meshes, mesh);
    return record ? name_mesh_record(engine, *record, mesh) : MeshName{};
}

/**
 * What a boxed mesh (`ir::EngineObject`) holds and exposes to weak collections;
 * defined alongside `ir::detail::reads_engine()` in `ir_engine.hpp`.
 */
[[nodiscard]] inline MeshName engine_object_lease(const MeshHandle& mesh);
[[nodiscard]] inline std::optional<std::weak_ptr<const void>>
engine_object_weak_identity(const MeshHandle& mesh);

inline std::vector<MeshName> name_meshes(Engine& engine, const std::vector<MeshHandle>& meshes) {
    std::vector<MeshName> names;
    names.reserve(meshes.size());
    for (const MeshHandle mesh : meshes) {
        names.push_back(name_mesh(engine, mesh));
    }
    return names;
}

/**
 * Takes `mesh` out of the invalidation registry (`parented_meshes`) of the
 * parent `record` names, a transform node, a mesh or a light, which is the pin's
 * `_removeChild` in the parent setter. The traversal `children` lists are
 * the pin's own arrays and keep their entries.
 */
inline void unregister_from_parents(Engine& engine, MeshRecord& record, MeshHandle mesh) {
    if (TransformNodeRecord* node = handle_find(engine.transform_nodes, record.transform_parent)) {
        std::erase(node->parented_meshes, mesh);
    }
    // A light parent's lane is only its handle, so it is dropped here too.
    if (LightRecord* light = handle_find(engine.lights, record.light_parent)) {
        std::erase(light->parented_meshes, mesh);
    }
    record.light_parent = LightHandle{};
    if (MeshRecord* parent = handle_find(engine.meshes, record.parent)) {
        std::erase(parent->parented_meshes, mesh);
        offer_retired_mesh_slot(engine, record.parent);
    }
}

/**
 * A retired mesh as a new parent: its slot may already be offered, and a
 * child registered under it would then compose under the slot's next
 * occupant. The pin allows it -- the child follows the detached object --
 * and no reached program does it.
 */
inline void require_live_mesh_parent(const MeshRecord& parent) {
    if (parent.retired) {
        throw std::runtime_error("Mesh '" + parent.name +
                                 "' was disposed when it left its last scene; parenting a "
                                 "mesh under it is outside the reached subset.");
    }
}

/**
 * Stores a new mesh record and returns its handle.
 *
 * The pin's JavaScript collector frees a disposed mesh once nothing
 * references it. Here a retired record's slot is offered
 * (`offer_retired_mesh_slot`) and the next record takes it under the next
 * generation unless the retired slot has exhausted its generations. The record takes
 * its composition row here (`stored_mesh_composition_row`).
 */
inline MeshHandle store_mesh_record(Engine& engine, MeshRecord record) {
    record.composition_feature_row =
        stored_mesh_composition_row(engine, record.composition_feature_row);
    // A clone copies its source's record, not the tables naming the source.
    record.names.reset();
    record.live_name.reset();
    reclaim_mesh_names(engine);
    if (!engine.free_mesh_slots.empty()) {
        const std::uint32_t slot = engine.free_mesh_slots.back();
        engine.free_mesh_slots.pop_back();
        MeshRecord& retired = engine.meshes[slot];
        const std::uint64_t retired_identity =
            (static_cast<std::uint64_t>(retired.generation) << 32) | slot;
        engine.mesh_identities.erase(retired_identity);
        record.generation = retired.generation + 1;
        retired = std::move(record);
        engine.mesh_material_scenes.erase(slot);
        return MeshHandle{slot, retired.generation};
    }
    record.generation = 0;
    engine.meshes.push_back(std::move(record));
    return MeshHandle{static_cast<std::uint32_t>(engine.meshes.size() - 1), 0};
}

/**
 * The object-local bounds a mesh has: the box its producer gave the pin's
 * Mesh (`has_bounds`; a `.babylon` mesh has none, `mesh_position_bounds`
 * though it has), under whichever sides scene code assigned.
 */
[[nodiscard]] inline MeshLocalBounds mesh_local_bounds(const Engine& engine,
                                                       const MeshRecord& mesh) {
    MeshLocalBounds bounds{read_mesh_bound_override(mesh.bounds_min_override),
                           read_mesh_bound_override(mesh.bounds_max_override)};
    if (mesh.has_bounds && mesh.geometry < engine.geometries.size()) {
        const ModelGeometry& geometry = engine.geometries[mesh.geometry];
        if (!bounds.minimum)
            bounds.minimum = geometry.bounds_min;
        if (!bounds.maximum)
            bounds.maximum = geometry.bounds_max;
    }
    return bounds;
}

/**
 * The box the pin folds from a mesh's own positions where it culls it
 * (`computeLocalSphere`), whatever its `boundMin`/`boundMax` say: they bound
 * a mesh without CPU positions alone.
 */
[[nodiscard]] inline MeshLocalBounds mesh_position_bounds(const Engine& engine,
                                                          const MeshRecord& mesh) {
    if (mesh.geometry < engine.geometries.size())
        if (const ModelGeometry& geometry = engine.geometries[mesh.geometry];
            !geometry.vertices.empty())
            return {geometry.bounds_min, geometry.bounds_max};
    return mesh_local_bounds(engine, mesh);
}

/**
 * `removeFromScene` taking a mesh out of its last scene (`disposeMeshGpu`):
 * the record is retired and gives up its claim on its geometry, whose
 * arrays and slot go with the last claim, and its own slot is offered once
 * no live mesh composes under it and no table reads it
 * (`offer_retired_mesh_slot`). `disposeMeshGpu` destroys GPU buffers only,
 * so the Mesh keeps the `boundMin`/`boundMax` it has: they move
 * onto the record's own bound lanes for the tables that still read it.
 */
inline void retire_mesh_record(
    Engine& engine, MeshHandle mesh,
    void (*dispose_thin_instances)(const std::shared_ptr<ThinInstancePoolData>&) = nullptr) {
    MeshRecord& record = handle_at(engine.meshes, mesh);
    if (record.retired) {
        return;
    }
    record.retired = true;
    record.live_name.reset();
    const MeshLocalBounds bounds = mesh_local_bounds(engine, record);
    if (bounds.minimum && std::holds_alternative<std::monostate>(record.bounds_min_override))
        record.bounds_min_override = *bounds.minimum;
    if (bounds.maximum && std::holds_alternative<std::monostate>(record.bounds_max_override))
        record.bounds_max_override = *bounds.maximum;
    const std::uint32_t geometry = std::exchange(record.geometry, invalid_handle);
    if (geometry < engine.geometries.size()) {
        ModelGeometry& shared = engine.geometries[geometry];
        if (shared.owners > 1) {
            --shared.owners;
        } else {
            release_unowned_geometry(engine, geometry);
        }
    }
    if (dispose_thin_instances)
        dispose_thin_instances(record.thin_instances);
    offer_retired_mesh_slot(engine, mesh);
}

inline MaterialHandle render_task_mesh_material(const Engine& engine, const RenderTaskMesh& entry) {
    return entry.follows_material ? handle_at(engine.meshes, entry.mesh).material : entry.material;
}

inline std::vector<MeshHandle> asset_mesh_walk(const Engine& engine, AssetHandle asset,
                                               std::size_t walk_index) {
    const auto& record = handle_at(engine.assets, asset);
    if (!record.source_mesh_walks) {
        throw std::runtime_error("Source mesh walk metadata is missing.");
    }
    const auto& indices = record.source_mesh_walks->collectors.at(walk_index);
    if (indices.size() != record.meshes.size()) {
        throw std::runtime_error("Source mesh walk does not cover the loaded mesh set.");
    }
    std::vector<MeshHandle> result;
    result.reserve(indices.size());
    for (const auto index : indices)
        result.push_back(record.meshes.at(index));
    return result;
}

/**
 * The meshes a flattened import's root lists, in its tree's order: every
 * loaded one but those setParent moved out of its tree.
 */
inline std::vector<MeshHandle> flattened_root_meshes(const Engine& engine,
                                                     const AssetRecord& record) {
    std::vector<MeshHandle> result;
    result.reserve(record.meshes.size());
    const auto list = [&](MeshHandle mesh) {
        const MeshRecord* current = handle_find(engine.meshes, mesh);
        if (!current || !current->left_import_root)
            result.push_back(mesh);
    };
    if (record.source_mesh_walks && record.source_mesh_walks->scene) {
        for (const std::size_t index : *record.source_mesh_walks->scene)
            list(record.meshes.at(index));
    } else {
        for (const MeshHandle mesh : record.meshes)
            list(mesh);
    }
    return result;
}

inline void AnimationFrameRequest::operator()(double timestamp) const {
    if (!state->pending)
        return;
    state->pending = false;
    engine->animation_frame_requests.erase(state->id);
    state->callback(timestamp);
}

/** Select at registration time: a stored callback can run in either phase. */
inline std::size_t request_animation_frame(Engine& engine, js::Callback<void(double)> callback) {
    const auto state = js::make_gc_shared<AnimationFrameRequestState>(
        AnimationFrameRequestState{engine.next_animation_frame_request++, std::move(callback)});
    engine.animation_frame_requests.emplace(state->id, state);
    auto& callbacks = engine.animation_frame_after_render
                          ? engine.post_render_animation_frame_once_callbacks
                          : engine.animation_frame_once_callbacks;
    callbacks.push_back({&engine, state});
    return state->id;
}

inline void cancel_animation_frame(Engine& engine, std::size_t id) {
    const auto found = engine.animation_frame_requests.find(id);
    if (found == engine.animation_frame_requests.end())
        return;
    found->second->pending = false;
    engine.animation_frame_requests.erase(found);
    const auto matches = [id](const AnimationFrameRequest& request) {
        return request.state->id == id;
    };
    std::erase_if(engine.animation_frame_once_callbacks, matches);
    std::erase_if(engine.post_render_animation_frame_once_callbacks, matches);
}

inline void PickingInfo::bind_engine(Engine& engine) {
    state->engine = &engine;
    state->engine_lifetime = engine.lifetime.token();
}

/** Upload the exact source view's byte range, including numeric subarrays. */
template <typename Data>
[[nodiscard]] inline std::span<const std::uint8_t> storage_buffer_bytes(const Data& data) {
    if constexpr (requires {
                      data.buffer();
                      data.byte_offset();
                      data.byte_length();
                  }) {
        if (data.byte_length() == 0)
            return {};
        return {data.buffer().data() + data.byte_offset(), data.byte_length()};
    } else {
        using Element = typename Data::value_type;
        return {reinterpret_cast<const std::uint8_t*>(data.data()), data.size() * sizeof(Element)};
    }
}

/** Stores a storage buffer in a disposed slot (at the next generation) or appends one. */
[[nodiscard]] inline StorageBufferHandle
store_storage_buffer_record(Engine& engine, Engine::StorageBufferRecord record) {
    const double byte_length = record.byte_length;
    const auto slot = detail::allocate_generational_slot(
        engine.storage_buffers, engine.free_storage_buffer_slots, std::move(record),
        "Native storage buffer handle space exhausted.",
        [](Engine::StorageBufferRecord& next, const Engine::StorageBufferRecord& existing) {
            next.version = existing.version + 1;
        });
    return StorageBufferHandle{slot.index, {}, slot.generation, byte_length};
}

/** The record `handle` names; a disposed one once its slot holds a later buffer. */
[[nodiscard]] inline const Engine::StorageBufferRecord&
storage_buffer_record(const Engine& engine, const StorageBufferHandle& handle) {
    static const Engine::StorageBufferRecord disposed = [] {
        Engine::StorageBufferRecord record;
        record.registered = false;
        record.disposed = true;
        return record;
    }();
    const Engine::StorageBufferRecord* const found = handle_find(engine.storage_buffers, handle);
    return found ? *found : disposed;
}

/** Copy a typed-array view into an engine-owned GPU storage record. */
template <typename Data>
[[nodiscard]] inline StorageBufferHandle create_storage_buffer(Engine& engine, const Data& data,
                                                               std::string label) {
    const auto bytes = storage_buffer_bytes(data);
    Engine::StorageBufferRecord record;
    const std::size_t byte_length = bytes.size();
    record.bytes.resize(byte_length);
    if (byte_length != 0) {
        std::memcpy(record.bytes.data(), bytes.data(), byte_length);
    }
    record.byte_length = static_cast<double>(byte_length);
    record.label = std::move(label);
    return store_storage_buffer_record(engine, std::move(record));
}

/** Apply a typed-array byte range update with WebGPU-style bounds checks. */
template <typename Data>
inline void update_storage_buffer(Engine& engine, StorageBufferHandle handle, const Data& data,
                                  double byte_offset) {
    const auto bytes = storage_buffer_bytes(data);
    Engine::StorageBufferRecord* found = handle_find(engine.storage_buffers, handle);
    if (found && found->gpu) {
        found->gpu->update(engine, handle.value, bytes, byte_offset);
        return;
    }
    if (!found || found->disposed)
        throw std::runtime_error("Cannot update a disposed storage buffer.");
    if (!std::isfinite(byte_offset) || byte_offset < 0.0 ||
        std::floor(byte_offset) != byte_offset) {
        throw std::runtime_error("Invalid storage-buffer update.");
    }
    auto& record = *found;
    const std::size_t offset = static_cast<std::size_t>(byte_offset);
    const std::size_t byte_length = bytes.size();
    if (offset > record.bytes.size() || byte_length > record.bytes.size() - offset) {
        throw std::runtime_error("Storage-buffer update exceeds its allocation.");
    }
    if (byte_length != 0) {
        std::memcpy(record.bytes.data() + offset, bytes.data(), byte_length);
    }
    ++record.version;
}

inline void dispose_storage_buffer(Engine& engine, StorageBufferHandle handle) {
    Engine::StorageBufferRecord* found = handle_find(engine.storage_buffers, handle);
    if (!found || found->disposed)
        return;
    auto& record = *found;
    if (record.gpu)
        record.gpu->dispose(engine, handle.value);
    record.disposed = true;
    record.registered = false;
    release_storage(record.bytes);
    std::string().swap(record.label);
    ++record.version;
    if (has_next_generation(record.generation))
        engine.free_storage_buffer_slots.push_back(handle.value);
}

/** Subscribe to the bytes produced by the CSM receiver's own packer. */
template <typename Callback>
[[nodiscard]] inline auto on_csm_receiver_update(Engine& engine, ShadowGeneratorHandle generator,
                                                 Callback callback) {
    using Registry = PlatformEventListeners<void(const js::F32Array&)>;
    std::shared_ptr<Registry>& registry =
        handle_at(engine.shadow_generators, generator).csm_receiver_callbacks;
    if (!registry)
        registry = std::make_shared<Registry>();
    const std::size_t identity = js::next_callback_identity();
    registry->add(identity, std::move(callback));
    std::weak_ptr<Registry> weak_registry = registry;
    return [weak_registry, identity]() {
        if (const std::shared_ptr<Registry> retained = weak_registry.lock()) {
            retained->remove(identity);
        }
    };
}

/** `document.hasFocus()`: whether the Window has input focus (implemented by pal_sdl.cpp). */
bool document_has_focus();

/** SDL-backed browser Gamepad surface (implemented by pal_sdl.cpp). */
js::Array<js::Nullable<GamepadHandle>> platform_gamepads(Engine& engine);
double gamepad_index(Engine& engine, GamepadHandle gamepad);
bool gamepad_connected(Engine& engine, GamepadHandle gamepad);
/** "standard": every pad SDL opens as a gamepad is remapped to the standard layout. */
std::string gamepad_mapping(Engine& engine, GamepadHandle gamepad);
js::Array<double> gamepad_axes(Engine& engine, GamepadHandle gamepad);
js::Array<GamepadButtonHandle> gamepad_buttons(Engine& engine, GamepadHandle gamepad);
bool gamepad_button_pressed(Engine& engine, GamepadButtonHandle button);
/** A trigger's travel in [0, 1]; 1 for any other button while it is down. */
double gamepad_button_value(Engine& engine, GamepadButtonHandle button);

/** Public PBR Texture2D slots backed by one material record. */
enum class MaterialTextureSlot : std::uint8_t {
    base_color,
    normal,
    orm,
    emissive,
    occlusion,
    diffuse,
    bent_normal,
};

enum class MaterialColorSlot { base_color_factor, diffuse_color, specular_color };

inline void project_material_source_colors(MaterialRecord& material) {
    if (material.source_base_color_factor) {
        const auto& source = *material.source_base_color_factor;
        if (source.size() != 4)
            throw std::runtime_error("PBR baseColorFactor requires four numeric channels.");
        material.base_color_factor =
            Color4{static_cast<float>(source[0]), static_cast<float>(source[1]),
                   static_cast<float>(source[2]), static_cast<float>(source[3])};
    }
    if (material.source_diffuse_color) {
        const auto& source = *material.source_diffuse_color;
        if (source.size() != 3)
            throw std::runtime_error("Material diffuseColor requires three numeric channels.");
        material.diffuse_color =
            Color3{static_cast<float>(source[0]), static_cast<float>(source[1]),
                   static_cast<float>(source[2])};
    }
}

/** `SurfaceContext.maxDevicePixelRatio`: createEngine's option until a write replaces it. */
[[nodiscard]] inline double surface_max_device_pixel_ratio(const Engine& engine) {
    return engine.options.max_device_pixel_ratio;
}

/** A cap write; the installed resize applies it where the pin's `resizeSurface` runs. */
inline void set_surface_max_device_pixel_ratio(Engine& engine, double cap,
                                               void (*resize_surface)(Engine&)) {
    engine.options.max_device_pixel_ratio = cap;
    if (!engine.resize_surface)
        engine.resize_surface = resize_surface;
}

/** `engine._renderFn` read. */
[[nodiscard]] inline js::Callback<void(double)> engine_render_function(const Engine& engine) {
    return engine.render_function;
}

/** `engine._renderFn = value`: the next frame re-arms with it. */
inline void set_engine_render_function(Engine& engine, js::Callback<void(double)> value) {
    engine.render_function = std::move(value);
    engine.render_function_written = true;
}

/**
 * `startEngine`'s `engine._renderFn`: the frame itself, which re-arms with
 * whatever `_renderFn` holds once it rendered. Natively it is the render half
 * of the frame the conductor is running, so it runs only inside that frame.
 */
inline void arm_engine_render_function(Engine& engine) {
    engine.render_function = js::Callback<void(double)>([&engine](double) {
        if (!engine.conducted_render)
            throw std::logic_error(
                "The engine's frame runs only inside its animation frame natively.");
        engine.conducted_render();
        engine.armed_render_function = engine.render_function;
    });
    engine.render_function_written = false;
    engine.armed_render_function = engine.render_function;
}

/** A realm engine's surface resize, which the pin's createEngine runs once. */
inline void install_surface_resize(Engine& engine, void (*resize_surface)(Engine&),
                                   void (*resize_canvas)(pal::OffscreenRun&, double,
                                                         double) = nullptr) {
    if (!engine.resize_surface)
        engine.resize_surface = resize_surface;
    engine.resize_surface(engine);
    engine.resize_surface_canvas = resize_canvas;
}

/** `resizeEngine`: native frame heads refresh extents; an installed resize runs here too. */
inline void resize_engine(Engine& engine) {
    ensure_canvas_box(engine);
    if (engine.resize_surface)
        engine.resize_surface(engine);
}

inline MaterialHandle mark_shader_material_transmissive(Engine& engine, MaterialHandle material) {
    handle_at(engine.materials, material).shader_transmissive = true;
    return material;
}

/** The shader factory's authored alpha flag; other material families omit it. */
inline js::Nullable<bool> shader_material_alpha_blending(const Engine& engine,
                                                         MaterialHandle material) {
    const auto& record = handle_at(engine.materials, material);
    if (!record.shader_material)
        return {};
    return {record.alpha_mode == MaterialAlphaMode::blend};
}

/** `ShaderMaterial.depthWrite` (`options.depthWrite ?? !needAlphaBlending`); none on another material. */
inline js::Nullable<bool> shader_material_depth_write(const Engine& engine,
                                                      MaterialHandle material) {
    const auto& record = handle_at(engine.materials, material);
    if (!record.shader_material)
        return {};
    return {record.shader_depth_write};
}

/** A tracked color element write marks the source UBO dirty; the next draw reads the array. */
inline void project_tracked_material_colors(Engine& engine) {
    for (const MaterialHandle handle : engine.tracked_materials) {
        MaterialRecord& record = handle_at(engine.materials, handle);
        if (!record.source_diffuse_color)
            continue;
        const auto& source = *record.source_diffuse_color;
        if (source.size() != 3)
            throw std::runtime_error("Material diffuseColor requires three numeric channels.");
        const Color3 next{static_cast<float>(source[0]), static_cast<float>(source[1]),
                          static_cast<float>(source[2])};
        if (next.r == record.diffuse_color.r && next.g == record.diffuse_color.g &&
            next.b == record.diffuse_color.b)
            continue;
        record.diffuse_color = next;
        ++record.ubo_version;
    }
}

/** `enableMaterialTracking`: subscribes a material's source handle to per-frame color tracking. */
inline void enable_material_tracking(Engine& engine, MaterialHandle material) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    const MaterialHandle source =
        record.source_material.value == invalid_handle ? material : record.source_material;
    if (std::find(engine.tracked_materials.begin(), engine.tracked_materials.end(), source) ==
        engine.tracked_materials.end())
        engine.tracked_materials.push_back(source);
}

template <typename Array = js::Array<double>>
[[nodiscard]] js::Nullable<Array> material_color(const Engine& engine, MaterialHandle material,
                                                 MaterialColorSlot slot) {
    const auto& record = handle_at(engine.materials, material);
    if (slot == MaterialColorSlot::specular_color) {
        if (!record.standard_material)
            return js::Nullable<Array>{};
        return js::Nullable<Array>{Array{
            static_cast<double>(record.specular_color.r),
            static_cast<double>(record.specular_color.g),
            static_cast<double>(record.specular_color.b),
        }};
    }
    const auto& values = slot == MaterialColorSlot::base_color_factor
                             ? record.source_base_color_factor
                             : record.source_diffuse_color;
    return values ? js::Nullable<Array>{Array(values)} : js::Nullable<Array>{};
}

[[nodiscard]] inline bool material_color_has_bound_group(const Engine& engine,
                                                         MaterialHandle material);

/** The record a whole-array colour write replaces, once its channel count and groups allow it. */
template <typename Array>
[[nodiscard]] inline MaterialRecord&
replaceable_material_color(Engine& engine, MaterialHandle material, const Array& values,
                           std::size_t channels, const char* channels_refusal) {
    if (values.size() != channels) {
        throw std::runtime_error(channels_refusal);
    }
    auto& record = handle_at(engine.materials, material);
    if (record.source_colors_registered || material_color_has_bound_group(engine, material)) {
        throw std::runtime_error(
            "Replacing a registered material color requires per-group UBO snapshots.");
    }
    return record;
}

/** `material.baseColorFactor = [...]`: the array kept by identity, as the pin keeps it. */
template <typename Array>
inline void set_material_base_color_factor(Engine& engine, MaterialHandle material,
                                           const Array& values) {
    auto& record = replaceable_material_color(
        engine, material, values, 4, "Material baseColorFactor requires four numeric channels.");
    record.source_base_color_factor = values.retained_storage();
    record.base_color_factor = Color4{static_cast<float>(values[0]), static_cast<float>(values[1]),
                                      static_cast<float>(values[2]), static_cast<float>(values[3])};
    record.base_color_factor_written = true;
}

/**
 * A PBR material's `alphaBlend`: blending is the authored alpha mode the renderer buckets and
 * composes by. A material that alpha-tests (`has_alpha_cutoff`) may also blend (`alphaBlend`);
 * disabling blending restores `mask` when a cutoff was stamped, else `opaque`.
 */
inline void set_pbr_alpha_blend(Engine& engine, MaterialHandle material, bool blend) {
    auto& record = handle_at(engine.materials, material);
    if (blend) {
        record.alpha_mode = MaterialAlphaMode::blend;
    } else if (record.alpha_mode == MaterialAlphaMode::blend) {
        record.alpha_mode =
            record.has_alpha_cutoff ? MaterialAlphaMode::mask : MaterialAlphaMode::opaque;
    }
}

inline void set_pbr_soft_transparent_shadow(Engine& engine, MaterialHandle material) {
    handle_at(engine.materials, material).soft_transparent_shadow = true;
}

inline void set_standard_soft_transparent_shadow(Engine& engine, MaterialHandle material) {
    handle_at(engine.materials, material).soft_transparent_shadow = true;
}

inline void set_node_soft_transparent_shadow(Engine& engine, MaterialHandle material) {
    handle_at(engine.materials, material).soft_transparent_shadow = true;
}

template <typename Array>
inline void set_material_diffuse_color(Engine& engine, MaterialHandle material,
                                       const Array& values) {
    auto& record = replaceable_material_color(
        engine, material, values, 3, "Material diffuseColor requires three numeric channels.");
    record.source_diffuse_color = values.retained_storage();
    record.diffuse_color = Color3{static_cast<float>(values[0]), static_cast<float>(values[1]),
                                  static_cast<float>(values[2])};
}

[[nodiscard]] inline bool material_texture_present(const Engine& engine, MaterialHandle material,
                                                   MaterialTextureSlot slot) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    if (slot == MaterialTextureSlot::base_color) {
        return !record.standard_material && record.has_public_base_color_texture;
    }
    if (slot == MaterialTextureSlot::diffuse) {
        return record.standard_material &&
               (record.base_color_texture.has_image() || record.has_diffuse_render_texture);
    }
    if (slot == MaterialTextureSlot::emissive) {
        return record.source_emissive_texture.has_value();
    }
    throw std::runtime_error("Material source presence is not represented for this texture slot.");
}

[[nodiscard]] inline StoredTexture
material_source_texture(const Engine& engine, MaterialHandle material, MaterialTextureSlot slot) {
    if (!material_texture_present(engine, material, slot))
        return FileTexture{};
    const MaterialRecord& record = handle_at(engine.materials, material);
    if (slot == MaterialTextureSlot::emissive) {
        return *record.source_emissive_texture;
    }
    if (!record.source_albedo_texture) {
        throw std::runtime_error("This material texture producer has no retained source identity.");
    }
    return *record.source_albedo_texture;
}

/**
 * Adapt a material-owned texture slot to the source-level Texture2D value.
 *
 * Native material records retain decoded texture data rather than a separate
 * wrapper object. The synthetic high-bit identity keeps repeated reads of one
 * slot strictly equal while remaining disjoint from texture factory objects.
 */
[[nodiscard]] inline FileTexture material_texture(const Engine& engine, MaterialHandle material,
                                                  MaterialTextureSlot slot) {
    const MaterialRecord& record = handle_at(engine.materials, material);
    FileTexture texture;
    switch (slot) {
    case MaterialTextureSlot::base_color:
    case MaterialTextureSlot::diffuse:
        if (slot == MaterialTextureSlot::diffuse && record.has_diffuse_render_texture) {
            throw std::runtime_error(
                "Reading a Standard diffuse render attachment as a retained file texture is not supported.");
        }
        texture.data = record.base_color_texture;
        if (slot == MaterialTextureSlot::base_color && record.has_public_base_color_texture &&
            !texture.data.has_image()) {
            const auto texel = record.base_color_fallback.value_or(white_texel);
            texture.data.bytes.assign(texel.begin(), texel.end());
            texture.data.rgba_width = 1;
            texture.data.rgba_height = 1;
            texture.data.srgb = record.base_color_srgb;
        }
        texture.width = texture.data.rgba_width;
        texture.height = texture.data.rgba_height;
        break;
    case MaterialTextureSlot::normal:
        texture.data = record.normal_texture;
        break;
    case MaterialTextureSlot::orm:
        texture.data = record.metallic_roughness_texture;
        break;
    case MaterialTextureSlot::emissive:
        texture.data = record.emissive_texture;
        break;
    case MaterialTextureSlot::occlusion:
        texture.data = record.occlusion_texture;
        break;
    case MaterialTextureSlot::bent_normal:
        texture.data = record.bent_normal_texture;
        break;
    }
    constexpr std::uint64_t material_texture_identity = std::uint64_t{1} << 63u;
    texture.identity = material_texture_identity |
                       (static_cast<std::uint64_t>(material.value) << 8u) |
                       (static_cast<std::uint64_t>(slot) + 1u);
    return texture;
}

inline MaterialHandle remember_scene_material(Engine& engine, std::size_t slot,
                                              MaterialHandle material) {
    if (engine.scene_material_slots.size() <= slot) {
        engine.scene_material_slots.resize(slot + 1u);
    }
    engine.scene_material_slots[slot] = material;
    return material;
}

/** Stable cache keys for distinct pinned fog/environment objects, across scenes. */
inline std::uint64_t next_scene_uniform_object_identity() {
    static std::atomic<std::uint64_t> next{1};
    return next.fetch_add(1, std::memory_order_relaxed);
}

struct EnvironmentState {
    bool has_irradiance = false;
    float exposure = 1.0f;
    float contrast = 1.0f;
    // Pinned: the DDS environment loader uses LOD generation scale 0.8
    // where the HDR loader uses 1.0 (load-dds-env.ts; docs/fidelity.md).
    float lod_generation_scale = 0.8f;
    float rotation_y = 0.0f;
    bool tone_mapping_enabled = false;
    /** `imageProcessing.toneMapping`: the pinned export a program selected, empty while unset. */
    std::string tone_mapping;
    std::array<Color3, 9> spherical_harmonics{};
    std::uint32_t specular_width = 0;
    std::uint32_t specular_mip_count = 0;
    std::vector<TextureData> specular_faces;
    std::shared_ptr<pal::ComputeTextureAllocation> specular_gpu;
    bool specular_rgba16f = false;
    TextureData brdf_lut;
    std::uint32_t brdf_lut_width = 0;
    bool brdf_lut_rgba16f = false;
};

/**
 * An environment built renderables sample, held by each of them: the scene's
 * PBR composition, a node material's output, a skybox. It goes with the last.
 */
struct SampledEnvironment {
    /** `SceneState::environment_identity` while the scene held it. */
    std::uint64_t identity = 0;
    /** Its state once the scene holds another; until then the scene's own. */
    std::optional<EnvironmentState> replaced;
    /** Whether the running renderer has it. */
    bool uploaded = false;
};

/**
 * What one loader call draws around its scene: a ground and at most one of
 * each skybox. The pinned loaders push these renderables apart from the
 * environment, and a later load neither replaces nor removes them.
 */
struct SceneBackground {
    TextureData ground_texture;
    TextureData skybox_texture;
    std::array<TextureData, 6> image_skybox_faces{};
    // loadSkybox's own `size`, a JavaScript number the box builder reads.
    double image_skybox_size = 0.0;
    bool has_image_skybox = false;
    bool has_ground = false;
    bool has_skybox = false;
    // src/loader-env/load-env.ts: the deferred builder pushes
    // buildSolidSkyboxRenderable whenever the scene names no DDS or .env
    // skybox and does not skip one. It shades from the clear colour and
    // shares nothing with the cubemap arms above.
    bool has_solid_skybox = false;
    /** The environment whose cube the skybox samples; null when it draws its own DDS. */
    std::shared_ptr<const SampledEnvironment> skybox_environment{};
    // Lowered from pinned background/environment loaders into generated
    // `upstream/environment_defaults.hpp` and applied when an environment
    // loader runs; kept zero/default-initialized here for non-environment TUs.
    bool enable_noise = false;
    double ground_size = 0.0;
    double skybox_size = 0.0;
    std::uint32_t skybox_width = 0;
    std::uint32_t skybox_mip_count = 0;
    std::uint32_t skybox_data_offset = 0;
    Vec3d root_position{};
    Color3 primary_color{};
    // What the pinned factories write into each mesh block once, when they
    // build the renderable (`publish_scene_background`).
    float exposure = 1.0f;
    float contrast = 1.0f;
    std::array<double, 4> clear_color{};

    [[nodiscard]] bool draws() const noexcept {
        return has_ground || has_skybox || has_solid_skybox || has_image_skybox;
    }
    /** Whether the running renderer has what it samples; one published since its start waits for the next. */
    [[nodiscard]] bool uploaded() const noexcept {
        return !skybox_environment || skybox_environment->uploaded;
    }
};

/**
 * What a scene's PBR group composes its pipelines with: the environment, the
 * tone mapping and the fog `buildPbrRenderables` closes over. A write after the build
 * reaches them when the group builds again.
 */
struct PbrComposition {
    bool tone_mapping = false;
    /** `EnvironmentState::tone_mapping`: the curve it composes with. */
    std::string tone_curve;
    bool has_environment = false;
    /** Whether `scene.fog` was set; its values stay live in the scene block. */
    bool fog = false;
    /** That environment, null for none. */
    std::shared_ptr<const SampledEnvironment> environment{};
};

/**
 * One additional presentation surface created from an engine and a retained
 * canvas. Native owns one operating-system swapchain, but preserving this
 * identity lets the renderer give every registered surface scene its own
 * viewport instead of flattening all cameras onto the primary surface.
 * Copies share the disposal flag, matching the JavaScript object's identity.
 */
struct Surface {
    Engine* engine = nullptr;
    UiElementRef canvas{};
    std::shared_ptr<bool> disposed = std::make_shared<bool>(false);
    [[nodiscard]] bool operator==(const Surface&) const noexcept = default;
};

enum class SceneDeferredFailure { synchronous_throw, promise_rejection };

/** Async wrappers reject after the map has invoked the rest of its batch. */
struct SceneDeferredBuilder {
    js::Callback<void()> callback;
    SceneDeferredFailure failure_mode = SceneDeferredFailure::synchronous_throw;
    template <typename F>
        requires(!std::is_same_v<std::remove_cvref_t<F>, SceneDeferredBuilder>)
    SceneDeferredBuilder(F&& body,
                         SceneDeferredFailure mode = SceneDeferredFailure::synchronous_throw)
        : callback(std::forward<F>(body)), failure_mode(mode) {}
    void operator()() const { callback(); }
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(callback); }
};

/** One renderable added to a built scene (`add_scene_renderable`). */
struct LateRenderable {
    std::uint64_t ticket;
    /** Publishes it unless it has left the scene's members; whether it did. */
    std::function<bool(SceneState&)> publish;
};

/** A source builder function owns one mesh-list identity per scene. */
using SourceMaterialDrawGuard = bool (*)(MaterialHandle, MaterialHandle, bool);
struct SourceMaterialDraw {
    MeshHandle mesh;
    MaterialHandle material;
    SourceMaterialDrawGuard guard = nullptr;
    mutable ShaderPacketSystemOwner shader_packet{};
    mutable ThinMaterialBindingOwner thin_binding{};
    /** The environment a node material's bind group took (`sample_node_environment`). */
    std::shared_ptr<const SampledEnvironment> environment{};
    /** This forward renderable's identity, unique per engine: a rebuild of the mesh's
     *  renderable publishes a new output, as the pin's scene publishes a new Renderable. */
    std::uint64_t identity = 0;
};
using SourceMaterialOutput = std::shared_ptr<SourceMaterialDraw>;
using SourceMaterialOutputs = std::vector<SourceMaterialOutput>;

/** The light WGSL a PBR group's rebuild closure loaded (`_p`): its single-light
 *  types (`_s`) and whether the multi-light loop (`_m`). */
struct PbrLightPaths {
    std::vector<std::string> single;
    bool multi = false;
};

/** A group's `_w`, `lazyCapsWidening`'s predicate: the lazy capability mask its
 *  rebuild closure composes (`_c`), the light paths it loaded (`_p`), and the
 *  scene's shadow state it closes over. */
struct PbrLazyWidening {
    double caps = 0.0;
    PbrLightPaths paths;
    bool has_shadows = false;
};

struct SourceMaterialGroupState {
    SourceMaterialOutputs outputs;
    std::vector<MeshHandle> meshes;
    bool rebuild_ready = false;
    /** Whether the group's own build published its outputs (`complete_scene_material_group`). */
    bool own_build_published = false;
    /** Empty while `_w` is unset. */
    std::optional<PbrLazyWidening> widening;
    /** The variants the group's last build composed for its meshes (`_b`), kept for `rebuildMaterial`. */
    std::vector<std::size_t> composed_variants;
};
using SourceMaterialGroups = js::Map<std::uint64_t, std::shared_ptr<SourceMaterialGroupState>>;

/** The mutable state shared by every native copy of one SceneContext. */
using PbrTransmissionTransaction = std::array<js::Callback<void()>, 2>;

/** A pass native rendering schedules beside the pin's tasks. */
struct SceneInternalPass {
    TaskHandle task;
    /** The task it follows; none: it precedes every task. */
    TaskHandle after{};
};

/** A member a lowered library keeps on a scene, traced as what it holds (library_runtime.hpp). */
struct SceneLibraryMember {
    virtual ~SceneLibraryMember() = default;
    virtual void gc_trace(const js::TraceVisitor& visitor) const = 0;
};

struct OverlayTargets {
    RenderTargetHandle rt{};
    RenderTargetHandle rst{};
};

struct SceneState {
    bool source_material_publication = false;
    SourceMaterialOutputs material_outputs;
    bool material_runtime_installed = false;
    std::exception_ptr material_runtime_error;
    Engine* engine = nullptr;
    bool default_render_task = true;
    TaskHandle default_render_task_handle{};
    std::uint32_t default_render_task_samples = 4;
    /** Optional `scene._resize` callback wrapped by application code before frame-graph rebuild. */
    js::Callback<void()> on_resize;
    /** Canvas identity when this scene belongs to an auxiliary surface. */
    std::optional<UiElementRef> surface_canvas;
    /**
     * overlay-scene.ts `_overlayBase`: the scene whose output this overlay
     * composites onto, set only by `createOverlayScene`. A scene without one
     * clears its surface.
     */
    std::shared_ptr<SceneState> overlay_base;
    /**
     * overlay-scene.ts `isSuspended`, which `createOverlayScene` wraps the
     * overlay's `_update` and `_record` in and the renderers consult
     * (`overlay_scene_suspended`).
     */
    bool (*overlay_suspended)(const Engine&, const SceneState&) = nullptr;
    /** `disposeScene` is idempotent in the pinned scene lifecycle. */
    bool disposed = false;
    /**
     * `enableMirroredMeshes` opted this scene into runtime winding
     * tracking. The pipeline-side half is installed process-wide upstream
     * and is compiled in here by the same feature, so what this flag
     * carries is only the per-scene watcher.
     */
    bool mirrored_meshes = false;
    /**
     * `enableRectAreaLights` installed this scene's lighting extension
     * (`scene._lighting`): its PBR and Standard renderables compose the area
     * arms, and its rectangular lights pass `_validateLighting`.
     */
    bool rect_area_lighting = false;
    /**
     * The textured emission snapshot `enableRectAreaLights` prepared, or
     * null when no packed light carries a processed image (the scene's
     * area lighting then stays solid).
     */
    std::shared_ptr<const AreaLightEmission> area_light_emission;
    ClearColor clear_color{};
    CameraHandle camera{};
    SceneList<MeshHandle> meshes;
    SceneList<LightHandle> lights;
    /** The pin's `FrameGraph._tasks`, in its order. */
    std::vector<TaskHandle> tasks;
    /**
     * What native rendering adds to those tasks: shadow caster passes ahead
     * of every task (the pin's one "shadow" task), and the default render
     * task's resolve and present copies right after it (the pin resolves
     * inside the task).
     */
    std::vector<SceneInternalPass> internal_passes;
    /** Source shadow scheduler identity, including scenes with no caster passes. */
    std::optional<std::string> shadow_task_name;
    /** Shadow generators retired only after a replacement rebuild succeeds. */
    std::vector<ShadowGeneratorHandle> pending_shadow_retirements;
    js::Array<AnimationGroupHandle> animation_groups;
    /** Scene collection membership, allocated on first add. Handles are engine-local indices. */
    std::unique_ptr<std::unordered_set<std::uint32_t>> billboard_members;
    std::unique_ptr<std::unordered_set<std::uint32_t>> depth_sprite_members;
    /** Pick sources in registration order; picking uses these indices before the scene builds. */
    std::vector<BillboardSystemHandle> billboard_systems;
    /** Members published by the scene's deferred builders, in draw order. */
    std::vector<BillboardSystemHandle> billboard_renderables;
    // sprite-scene.ts: depth-enabled 2D layers are scene renderables and
    // therefore share this scene's colour, multisample and depth targets.
    std::vector<Sprite2DLayerHandle> depth_hosted_sprite_layers;
    // `loadSplat` registers the renderable on the scene it is handed, the
    // way `attachGaussianSplattingMesh` pushes into `_renderables`.
    std::vector<SplatMeshHandle> splat_meshes;
    /** Owns text membership even if its queued builder never runs. */
    std::unique_ptr<std::unordered_set<std::shared_ptr<TextRenderableState>>> text_members;
    /** Built text attachments in draw order. */
    std::vector<std::shared_ptr<TextRenderableState>> text_renderables;
    /** Lowered renderables a scene pass draws through `gpu_renderable.hpp`'s protocol. */
    std::vector<std::shared_ptr<GpuExternalRenderable>> external_renderables;
    /**
     * Libraries holding the scene pass's pause (gps-pass.ts
     * `installGpsPasses`), each by whether it renders (`isRendering`): a
     * frame one of them renders splits the pass (`scene_pass_split`).
     */
    std::vector<js::Callback<bool()>> pass_controllers;
    /** The scene pass's signature object, which its renderables bind to: the one pass a library pauses. */
    std::shared_ptr<const GpuRenderTargetSignature> pausable_pass;
    /** The scene pass's depth as a lowered library reads it, one object per scene. */
    std::shared_ptr<GpuObject> pass_depth;
    /**
     * The clustered light field this scene was given, if it was given one.
     *
     * `addClusteredLightContainer` stores its container on the scene and
     * stamps every material present, which is what makes the composed
     * fragment read it. Only the handle is here; the container is a
     * generated record.
     */
    ClusteredLightContainerHandle clustered_lights{};
    SnapshotList<js::Callback<void(double)>> before_render;
    std::vector<js::Callback<void()>> disposables;
    /**
     * `scene._flowGraphs` and the coordinator/pointer-bridge state the
     * pin hangs beside it: the attached graphs, whether the per-frame
     * drive is registered, whether `enableFlowGraphPointerPicking` armed
     * the bridge, and the bridge's own teardown while it is installed.
     */
    std::vector<std::shared_ptr<FlowGraphRuntime>> flow_graphs;
    js::Callback<void(double)> flow_graph_tick;
    js::Callback<void()> flow_graph_dispose;
    bool flow_graph_pointer_refresh = false;
    std::function<void()> flow_graph_pointer_cleanup;
    std::vector<js::Callback<void(double)>> animation_seekers;
    /**
     * Whether this scene already contributed the seeker that reaches the
     * engine's animation managers. Registration is idempotent upstream,
     * so the contribution is too.
     */
    bool seeks_animation_managers = false;
    /** The same, for the baked meshes this scene's registration reaches. */
    bool seeks_vat = false;
    std::vector<SceneDeferredBuilder> deferred_builders;
    /**
     * Renderables added after `source_built`, in ticket order, until `flush_late_renderables`
     * publishes them. The builder in `deferred_builders` that flushes them owns the queue, so
     * dropping the builders, as disposal does, releases what is pending.
     */
    std::weak_ptr<std::deque<LateRenderable>> late_renderables;
    /** The ticket of the last late renderable queued. */
    std::uint64_t late_renderable_ticket = 0;
    /**
     * buildScene's `_renderableVersion++`: advances each time the scene builds
     * and publishes what its deferred builders made (`add_deferred_scene_renderables`),
     * and when disposal empties those lists. Renderers follow the published
     * lists when it moves rather than comparing them every frame.
     */
    std::uint64_t renderable_version = 0;
    std::vector<std::shared_ptr<NodeMaterialGroupState>> node_material_groups;
    std::shared_ptr<SourceMaterialGroupState> pbr_material_group;
    std::shared_ptr<SourceMaterialGroups> source_material_groups;
    std::vector<MeshHandle> pbr_material_swap_queue;
    bool material_groups_built = false;
    bool source_built = false;
    bool material_group_rebuild_pending = false;
    void (*process_material_groups)(Scene&) = nullptr;
    void (*enqueue_material_group)(Scene&, MeshHandle) = nullptr;
    void (*complete_material_group)(Scene&, MaterialHandle) = nullptr;
    /** Device recovery's group rebuild: each result's `_w` installs again. */
    void (*recover_material_groups)(Scene&) = nullptr;
    EnvironmentState environment;
    /** The members lowered libraries keep on the scene (`_meshLoDRegistry`), by pinned name. */
    std::map<std::string, std::shared_ptr<SceneLibraryMember>> library_members;
    /** `createSceneContext`: fog is null and _envTextures is absent. */
    std::uint64_t fog_identity = 0;
    std::uint64_t environment_identity = 0;
    /** What the PBR group was last built with (`compose_pbr_environment`). */
    PbrComposition pbr_composition;
    /** Whether the Standard group was last built with a fog (`compose_standard_fog`). */
    bool standard_fog = false;
    /** The environments something of the scene samples, which the renderers upload (`hold_environment`). */
    std::vector<std::weak_ptr<SampledEnvironment>> sampled_environments;
    /** It samples an environment or draws a background the running renderer has not uploaded. */
    bool surroundings_changed = false;
    /** What the scene's builds published around it, in order (`publish_scene_background`). */
    std::vector<std::shared_ptr<const SceneBackground>> backgrounds;
    double fixed_delta_ms = 0.0;
    /** Mesh, light, or shadow changes that require renderer state rebuild. */
    std::uint64_t render_topology_version = 0;
    /** A light/shadow topology mutation awaiting registration or rebuild. */
    bool topology_rebuild_pending = false;
    std::uint32_t material_family_mask = 0;
    bool transmission_enabled = false;
    bool linear_standard_materials_enabled = false;
    std::optional<VolumetricFogHandle> volumetric_fog{};
    std::shared_ptr<LinearSceneTasks> linear_scene_tasks{};
    RenderTargetHandle linear_present_source{};
    std::vector<LightCookieHandle> light_cookies{};
    /** The first enabled cookie installed the pin's `scene._lightCookies`, which stays. */
    bool light_cookies_enabled = false;
    /** The enables and disables behind the pin's `_structure`. */
    std::uint64_t light_cookie_structure = 0;
    js::Callback<bool(PbrTransmissionTransaction)> pbr_transmission_transaction;
    float fog_mode = 0.0f;
    float fog_density = 0.0f;
    float fog_start = 0.0f;
    float fog_end = 0.0f;
    Color3 fog_color{};
    /**
     * `scene.clipPlane` as its own scene-UBO lane.
     *
     * The pin holds `ClipPlane | null` and registers `writeClipPlaneUbo`
     * only once `setClipPlane` runs, so a scene that never clips leaves
     * float offsets 88-91 at the zero `_packSceneUniforms` left there.
     * The zero vector is that same state: `dot(worldPosition, vec4(0))`
     * is zero, and the pinned `ClipPlanesBlock` discards on a strictly
     * positive distance — so the absent case needs no second flag.
     */
    Vec4 clip_plane{};
    void gc_trace(const js::TraceVisitor& visitor) const {
        visitor(overlay_base);
        visitor(meshes);
        visitor(lights);
        visitor(before_render);
        visitor(disposables);
        visitor(animation_seekers);
        visitor(deferred_builders);
        if (text_members)
            visitor(*text_members);
        visitor(text_renderables);
        visitor(external_renderables);
        visitor(library_members);
        visitor(pass_controllers);
    }
};

/**
 * gps-pass.ts `hasRendering`: whether a library renders through this
 * frame's scene pass, which then stores what it drew, reports its draws
 * and pauses; otherwise the pass is the renderer's own.
 */
[[nodiscard]] inline bool scene_pass_split(const SceneState& state) {
    return std::ranges::any_of(state.pass_controllers,
                               [](const js::Callback<bool()>& rendering) { return rendering(); });
}

/**
 * Every pass a scene's frame graph executes, in order: the internal passes
 * ahead of every task, then each task followed by the passes it anchors.
 * Stops at the first that `predicate` holds for, and answers whether one did.
 */
template <class Predicate>
[[nodiscard]] bool any_frame_pass(const SceneState& state, Predicate&& predicate) {
    for (const SceneInternalPass& pass : state.internal_passes)
        if (pass.after.value == invalid_handle && predicate(pass.task))
            return true;
    for (const TaskHandle task : state.tasks) {
        if (predicate(task))
            return true;
        for (const SceneInternalPass& pass : state.internal_passes)
            if (pass.after.value != invalid_handle && pass.after == task && predicate(pass.task))
                return true;
    }
    return false;
}

/** The passes `any_frame_pass` visits, as a list a pass may change the scene under. */
[[nodiscard]] inline std::vector<TaskHandle> scene_frame_passes(const SceneState& state) {
    std::vector<TaskHandle> passes;
    passes.reserve(state.tasks.size() + state.internal_passes.size());
    (void)any_frame_pass(state, [&](TaskHandle pass) {
        passes.push_back(pass);
        return false;
    });
    return passes;
}

/** Whether a scene executes a frame graph at all. */
[[nodiscard]] inline bool scene_has_frame_passes(const SceneState& state) noexcept {
    return !state.tasks.empty() || !state.internal_passes.empty();
}

/** A pass ahead of every task; the latest added runs first. */
inline void add_leading_pass(SceneState& state, TaskHandle task) {
    state.internal_passes.insert(state.internal_passes.begin(), SceneInternalPass{task, {}});
}

/** A pass right after `after`, behind those already following it. */
inline void add_pass_after(SceneState& state, TaskHandle task, TaskHandle after) {
    state.internal_passes.push_back(SceneInternalPass{task, after});
}

/**
 * A JavaScript SceneContext is an object identity, not a value aggregate.
 *
 * Generated code deliberately uses ordinary C++ value syntax for scene
 * locals, record fields, callback captures, and array elements. The public
 * references preserve that syntax while every copy points at the same state.
 * Assignment reconstructs the lightweight wrapper so it rebinds those
 * references instead of assigning through them into the previously named
 * scene.
 */
struct Scene {
    std::shared_ptr<SceneState> state;
    Engine*& engine;
    std::optional<UiElementRef>& surface_canvas;
    bool& disposed;
    bool& mirrored_meshes;
    ClearColor& clear_color;
    CameraHandle& camera;
    SceneList<MeshHandle>& meshes;
    SceneList<LightHandle>& lights;
    std::vector<TaskHandle>& tasks;
    std::vector<ShadowGeneratorHandle>& pending_shadow_retirements;
    js::Array<AnimationGroupHandle>& animation_groups;
    std::vector<BillboardSystemHandle>& billboard_systems;
    std::vector<Sprite2DLayerHandle>& depth_hosted_sprite_layers;
    std::vector<SplatMeshHandle>& splat_meshes;
    ClusteredLightContainerHandle& clustered_lights;
    SnapshotList<js::Callback<void(double)>>& before_render;
    std::vector<js::Callback<void()>>& disposables;
    std::vector<js::Callback<void(double)>>& animation_seekers;
    bool& seeks_animation_managers;
    bool& seeks_vat;
    std::vector<SceneDeferredBuilder>& deferred_builders;
    EnvironmentState& environment;
    double& fixed_delta_ms;
    std::uint64_t& render_topology_version;
    bool& topology_rebuild_pending;
    std::uint32_t& material_family_mask;
    bool& transmission_enabled;
    bool& linear_standard_materials_enabled;
    std::optional<VolumetricFogHandle>& volumetric_fog;
    float& fog_mode;
    float& fog_density;
    float& fog_start;
    float& fog_end;
    Color3& fog_color;
    Vec4& clip_plane;

    [[nodiscard]] bool linear_scene_color_enabled() const noexcept {
        return transmission_enabled || volumetric_fog.has_value();
    }

    Scene() : Scene(js::make_gc_shared<SceneState>()) {}

    void gc_trace(const js::TraceVisitor& visitor) const { visitor(state); }

    // Copying binds references into the shared state and copies its owner,
    // neither of which can throw; the assignment operators below rely on
    // that, since they destroy and re-place this object.
    Scene(const Scene& other) noexcept : Scene(other.state) {}

    Scene(Scene&& other) noexcept : Scene(std::move(other.state)) {}

    Scene& operator=(const Scene& other) {
        if (this != &other) {
            this->~Scene();
            new (this) Scene(other);
        }
        return *this;
    }

    Scene& operator=(Scene&& other) noexcept {
        if (this != &other) {
            this->~Scene();
            new (this) Scene(std::move(other));
        }
        return *this;
    }

    [[nodiscard]] bool shares_identity(const Scene& other) const noexcept {
        return state == other.state;
    }

    /** `scene_frame_passes`: every pass this scene's frame graph executes. */
    [[nodiscard]] std::vector<TaskHandle> frame_passes() const {
        return scene_frame_passes(*state);
    }
    [[nodiscard]] bool has_frame_passes() const noexcept { return scene_has_frame_passes(*state); }

    [[nodiscard]] const SceneState* identity() const noexcept { return state.get(); }

    [[nodiscard]] bool operator==(const Scene& other) const noexcept {
        return shares_identity(other);
    }

    /** Rebuild a lightweight Scene wrapper after locking shared state. */
    [[nodiscard]] static Scene from_state(std::shared_ptr<SceneState> shared) {
        return Scene(std::move(shared));
    }

private:
    explicit Scene(std::shared_ptr<SceneState> shared)
        : state(std::move(shared)), engine(state->engine), surface_canvas(state->surface_canvas),
          disposed(state->disposed), mirrored_meshes(state->mirrored_meshes),
          clear_color(state->clear_color), camera(state->camera), meshes(state->meshes),
          lights(state->lights), tasks(state->tasks),
          pending_shadow_retirements(state->pending_shadow_retirements),
          animation_groups(state->animation_groups), billboard_systems(state->billboard_systems),
          depth_hosted_sprite_layers(state->depth_hosted_sprite_layers),
          splat_meshes(state->splat_meshes), clustered_lights(state->clustered_lights),
          before_render(state->before_render), disposables(state->disposables),
          animation_seekers(state->animation_seekers),
          seeks_animation_managers(state->seeks_animation_managers), seeks_vat(state->seeks_vat),
          deferred_builders(state->deferred_builders), environment(state->environment),
          fixed_delta_ms(state->fixed_delta_ms),
          render_topology_version(state->render_topology_version),
          topology_rebuild_pending(state->topology_rebuild_pending),
          material_family_mask(state->material_family_mask),
          transmission_enabled(state->transmission_enabled),
          linear_standard_materials_enabled(state->linear_standard_materials_enabled),
          volumetric_fog(state->volumetric_fog), fog_mode(state->fog_mode),
          fog_density(state->fog_density), fog_start(state->fog_start), fog_end(state->fog_end),
          fog_color(state->fog_color), clip_plane(state->clip_plane) {}
};
// The destroy-then-place assignment operators above are only sound while a
// copy cannot throw between the destruction and the placement.
static_assert(std::is_nothrow_copy_constructible_v<Scene>);
static_assert(std::is_nothrow_move_constructible_v<Scene>);

/** The environment the scene holds, for what a loader or a build makes with it; null without one. */
[[nodiscard]] inline std::shared_ptr<const SampledEnvironment> hold_environment(SceneState& state) {
    if (state.environment_identity == 0)
        return nullptr;
    std::shared_ptr<SampledEnvironment> held;
    std::erase_if(state.sampled_environments,
                  [&](const std::weak_ptr<SampledEnvironment>& sampled) {
                      const auto live = sampled.lock();
                      if (live && live->identity == state.environment_identity)
                          held = live;
                      return !live;
                  });
    if (!held) {
        held = std::make_shared<SampledEnvironment>();
        held->identity = state.environment_identity;
        state.sampled_environments.push_back(held);
    }
    return held;
}

/**
 * `scene._envTextures = textures`. What was built with the environment this
 * replaces keeps sampling it.
 */
inline void set_scene_environment(SceneState& state, EnvironmentState environment,
                                  std::uint64_t identity) {
    if (state.environment_identity != identity)
        for (const auto& sampled : state.sampled_environments)
            if (const auto live = sampled.lock();
                live && live->identity == state.environment_identity && !live->replaced)
                live->replaced = std::move(state.environment);
    state.environment = std::move(environment);
    state.environment_identity = identity;
}

/** Builds a renderable with an environment, which the running renderer may not have uploaded. */
inline void sample_environment(SceneState& state, const SampledEnvironment* environment) {
    if (environment && !environment->uploaded)
        state.surroundings_changed = true;
}

/** pbr-renderable.ts buildPbrRenderables: what a build of the PBR group closes over. */
inline void compose_pbr_environment(SceneState& state) {
    auto environment = hold_environment(state);
    // The renderers lead a scene's records with the one its group binds.
    if (state.pbr_composition.environment != environment)
        state.surroundings_changed = true;
    state.pbr_composition = {state.environment.tone_mapping_enabled, state.environment.tone_mapping,
                             state.environment.has_irradiance, state.fog_identity != 0,
                             std::move(environment)};
}

/** standard-group-builder.ts: a build of the Standard group imports the fog of a scene that has one. */
inline void compose_standard_fog(SceneState& state) {
    state.standard_fog = state.fog_identity != 0;
}

/** What a build of all the scene's groups closes over. */
inline void compose_scene_groups(SceneState& state) {
    compose_pbr_environment(state);
    compose_standard_fog(state);
}

/** Moves with the scene's `_renderableVersion`, on which its passes collect its renderables. */
[[nodiscard]] inline std::uint64_t scene_collection_version(const SceneState& state) {
    return state.renderable_version + state.render_topology_version;
}

/** `scene._renderables.push` of what a loader draws around the scene. */
inline void publish_scene_background(SceneState& state,
                                     const std::shared_ptr<SceneBackground>& background) {
    if (!background->draws())
        return;
    background->exposure = state.environment.exposure;
    background->contrast = state.environment.contrast;
    background->clear_color = state.clear_color.lanes();
    state.backgrounds.push_back(background);
    state.surroundings_changed = true;
}

/**
 * load-skybox.ts pushes its renderable itself, with no version bump: a built
 * scene's passes collect it once something else moves the version.
 */
inline void push_image_skybox(Scene& scene, const std::shared_ptr<SceneBackground>& background) {
    if (scene.state->source_built && scene.engine)
        scene.engine->late_backgrounds.push_back(
            {scene.state, scene_collection_version(*scene.state), background});
    else
        publish_scene_background(*scene.state, background);
}

/** Publishes the late skyboxes whose scene has moved its version since. */
inline void publish_late_backgrounds(Engine& engine) {
    if (engine.late_backgrounds.empty())
        return;
    std::erase_if(engine.late_backgrounds, [](const LateBackground& late) {
        const auto state = late.scene.lock();
        if (state && !state->disposed) {
            if (scene_collection_version(*state) == late.version)
                return false;
            publish_scene_background(*state, late.background);
        }
        return true;
    });
}

/** The pin's `scene._renderableVersion`, a JavaScript number ({@link SceneState::renderable_version}). */
[[nodiscard]] inline double scene_renderable_version(const Scene& scene) {
    return static_cast<double>(scene.state->renderable_version);
}

/**
 * scene-core.ts `addDeferredSceneRenderables` over the native scene: the
 * builder runs when the scene builds (`register_scene` drains the queue and
 * advances `renderable_version`), and `publish` adds what it made to the
 * scene's own lists. The queue holds the scene weakly, so an abandoned scene
 * publishes nothing, and a failure rejects the registration, as the pin's
 * async builder does. After `disposeScene` the pin builds and disposes such
 * work only through its async late cleanup, which this runtime refuses.
 */
template <class Publish> void add_deferred_scene_renderables(Scene& scene, Publish publish) {
    if (scene.disposed)
        throw std::runtime_error("addDeferredSceneRenderables after disposeScene requires the "
                                 "pinned async late-cleanup lifecycle.");
    const std::weak_ptr<SceneState> owner = scene.state;
    scene.deferred_builders.emplace_back(
        [owner, publish = std::move(publish)] {
            if (const auto state = owner.lock())
                publish(*state);
        },
        SceneDeferredFailure::promise_rejection);
}

/** Publishes the late renderables of `queue` up to `last_ticket`, in order; each one still a member
 * advances `renderable_version` under `bump_version`. */
inline void flush_late_renderables(SceneState& state, std::deque<LateRenderable>& queue,
                                   std::uint64_t last_ticket, bool bump_version) {
    while (!queue.empty() && queue.front().ticket <= last_ticket) {
        const auto publish = std::move(queue.front().publish);
        queue.pop_front();
        if (!state.disposed && publish(state) && bump_version)
            ++state.renderable_version;
    }
}

/** scene-renderable-collection.ts `_addSceneRenderable`: add-only membership is immediate;
 * before `source_built` attachment runs in the scene's deferred builders, and after `source_built`
 * it publishes through the native continuation queue, or with the scene's next build when that
 * comes first, rechecking disposal and membership before advancing `renderable_version`. The family
 * owns the typed members on the scene. */
template <class Member, class Publish>
bool add_scene_renderable(Scene& scene, std::unique_ptr<std::unordered_set<Member>>& members,
                          Member entity, Publish publish) {
    if (scene.disposed)
        throw std::runtime_error("addDeferredSceneRenderables after disposeScene requires the "
                                 "pinned async late-cleanup lifecycle.");
    if (!members)
        members = std::make_unique<std::unordered_set<Member>>();
    const auto [entry, added] = members->insert(entity);
    if (!added)
        return false;
    try {
        if (scene.state->source_built) {
            if (!scene.engine)
                throw std::runtime_error("Scene has no engine.");
            SceneState& state = *scene.state;
            auto queue = state.late_renderables.lock();
            if (!queue) {
                queue = std::make_shared<std::deque<LateRenderable>>();
                add_deferred_scene_renderables(scene, [queue](SceneState& built) {
                    // What a publish adds from here waits in a queue of its own.
                    built.late_renderables.reset();
                    flush_late_renderables(built, *queue, built.late_renderable_ticket, false);
                });
                state.late_renderables = queue;
            }
            const std::uint64_t ticket = ++state.late_renderable_ticket;
            queue->push_back({ticket, [&members, entity = std::move(entity),
                                       publish = std::move(publish)](SceneState& owner) {
                                  if (!members || !members->contains(entity))
                                      return false;
                                  publish(owner);
                                  return true;
                              }});
            // Tickets are queued in order, so this publishes its own renderable alone.
            scene.engine->deferred_callbacks.emplace_back(
                [owner = std::weak_ptr<SceneState>(scene.state), ticket] {
                    const auto live = owner.lock();
                    const auto pending = live ? live->late_renderables.lock() : nullptr;
                    if (pending)
                        flush_late_renderables(*live, *pending, ticket, true);
                });
        } else {
            add_deferred_scene_renderables(scene, std::move(publish));
        }
    } catch (...) {
        members->erase(entry);
        throw;
    }
    return true;
}

[[nodiscard]] inline bool material_color_has_bound_group(const Engine& engine,
                                                         MaterialHandle material) {
    return std::any_of(
        engine.scenes().begin(), engine.scenes().end(), [&](const std::shared_ptr<Scene>& scene) {
            return scene &&
                   std::any_of(scene->meshes.begin(), scene->meshes.end(), [&](MeshHandle mesh) {
                       const MeshRecord* record = handle_find(engine.meshes, mesh);
                       return record && record->material.value == material.value;
                   });
        });
}

inline Scene configure_scene_render_defaults(Scene scene, bool enabled, std::uint32_t samples) {
    scene.state->default_render_task = enabled;
    scene.state->default_render_task_samples = samples;
    return scene;
}

/** The scene `engine.rendering_contexts[index]` holds; null past its end or for another kind. */
[[nodiscard]] inline const SceneState* rendering_context_scene(const Engine& engine,
                                                               std::size_t index) {
    if (index >= engine.rendering_contexts.size())
        return nullptr;
    const auto* registered =
        std::get_if<std::shared_ptr<Scene>>(&engine.rendering_contexts[index].context);
    return registered && *registered ? (*registered)->identity() : nullptr;
}

/** `surface._renderingContexts.indexOf(scene)` over the engine's one list. */
[[nodiscard]] inline std::optional<std::size_t> rendering_context_index(const Engine& engine,
                                                                        const SceneState& scene) {
    for (std::size_t index = 0; index < engine.rendering_contexts.size(); ++index)
        if (rendering_context_scene(engine, index) == &scene)
            return index;
    return std::nullopt;
}

/** Whether an overlay's base chain is unregistered (`SceneState::overlay_suspended`). */
[[nodiscard]] inline bool overlay_scene_suspended(const Engine& engine, const Scene& scene) {
    const auto suspended = scene.state->overlay_suspended;
    return suspended && suspended(engine, *scene.state);
}

/** Whether `scene` draws on `surface`, the engine's own when null. */
[[nodiscard]] inline bool scene_on_surface(const Scene& scene,
                                           std::optional<UiElementHandle> surface) {
    return scene.surface_canvas.has_value() == surface.has_value() &&
           (!surface || scene.surface_canvas->value == surface->value);
}

/** Snapshot before dispatch: a program hook can replace itself or grow frame_tasks. */
inline bool run_frame_task_record_override(Engine& engine, TaskHandle handle) {
    const auto record = handle_at(engine.frame_tasks, handle).record_override;
    if (!record)
        return false;
    record();
    return true;
}

/**
 * `setSurfaceSize`'s `_resize` on the engine's own canvas: each scene
 * registered there rebuilds its frame graph, whose record of every task
 * reallocates the targets those records build. A task awaiting
 * `buildFrameGraphTask` keeps waiting.
 */
inline void rebuild_canvas_task_targets(Engine& engine) {
    for (const std::shared_ptr<Scene>& scene : engine.scenes()) {
        if (!scene || !scene_on_surface(*scene, std::nullopt))
            continue;
        if (scene->state && scene->state->on_resize)
            scene->state->on_resize();
        for (const TaskHandle handle : scene->frame_passes()) {
            if (handle_at(engine.frame_tasks, handle).record_state ==
                FrameTaskRecordState::pending_build)
                continue;
            run_frame_task_record_override(engine, handle);
            record_task_targets(engine, handle_at(engine.frame_tasks, handle));
        }
    }
}

/**
 * Whether a registered scene's frame graph holds a TAA task. Only such a
 * frame writes a source task's scene block after that task's pass is
 * encoded (`advanceJitter`), so only it takes a backend's temporal
 * submission; any other frame encodes as a program without TAA does.
 */
[[nodiscard]] inline bool
frame_has_temporal_task(const Engine& engine, const std::vector<std::shared_ptr<Scene>>& scenes) {
    for (const std::shared_ptr<Scene>& scene : scenes) {
        if (!scene)
            continue;
        for (const TaskHandle handle : scene->frame_passes()) {
            const FrameTaskRecord& task = handle_at(engine.frame_tasks, handle);
            if (task.kind == FrameTaskKind::post_process && task.post_process.taa)
                return true;
        }
    }
    return false;
}

/**
 * `createDepthResolveTask` over two existing targets. The pass reads the
 * source's depth through a depth-only view, so its attachment carries the
 * binding every pinned depth attachment has; targets already allocated
 * without it are rebuilt.
 */
inline TaskHandle create_depth_resolve_task(Engine& engine, Scene&,
                                            DepthResolveTaskOptions options) {
    (void)handle_at(engine.render_targets, options.target);
    require_render_target_depth_binding(engine, options.source);
    FrameTaskRecord task;
    task.kind = FrameTaskKind::depth_resolve;
    task.depth_resolve = std::move(options);
    return append_frame_task(engine, std::move(task));
}

inline CubeTextureHandle load_cube_texture(Engine& engine, std::array<std::string, 6> face_paths) {
    CubeTextureRecord record;
    record.face_paths = std::move(face_paths);
    const CubeTextureHandle handle{static_cast<std::uint32_t>(engine.cube_textures.size())};
    engine.cube_textures.push_back(std::move(record));
    return handle;
}

inline CubeTextureHandle prefilter_cube_texture(Engine& engine, CubeTextureHandle source,
                                                bool gamma_space = true) {
    (void)handle_at(engine.cube_textures, source);
    CubeTextureRecord record;
    record.prefiltered = true;
    record.gamma_space = gamma_space;
    record.source_cube = source;
    const CubeTextureHandle handle{static_cast<std::uint32_t>(engine.cube_textures.size())};
    engine.cube_textures.push_back(std::move(record));
    return handle;
}

/** The pin's `reduce` option: any other name reduces as `max`. */
[[nodiscard]] inline DepthPyramidReduce depth_pyramid_reduce(std::string_view name) {
    return name == "nearestFarthest" ? DepthPyramidReduce::nearest_farthest
           : name == "min"           ? DepthPyramidReduce::min
                                     : DepthPyramidReduce::max;
}

inline DepthPyramidHandle create_depth_pyramid(Engine& engine, std::uint32_t width,
                                               std::uint32_t height, DepthPyramidReduce reduce) {
    DepthPyramidRecord record;
    record.width = std::max(1u, width);
    record.height = std::max(1u, height);
    record.reduce = reduce;
    const DepthPyramidHandle handle{static_cast<std::uint32_t>(engine.depth_pyramids.size())};
    engine.depth_pyramids.push_back(record);
    return handle;
}

inline TaskHandle create_depth_pyramid_task(Engine& engine, Scene&,
                                            DepthPyramidTaskOptions options) {
    (void)handle_at(engine.depth_pyramids, options.pyramid);
    FrameTaskRecord task;
    task.kind = FrameTaskKind::depth_pyramid;
    task.depth_pyramid = std::move(options);
    return append_frame_task(engine, std::move(task));
}

/**
 * Each executed depth-pyramid task's `source()`, read once after the frame's
 * callbacks and before anything plans the frame's passes by it.
 */
inline void read_depth_pyramid_sources(Engine& engine) {
    // The program's functions may register scenes or add tasks: copies are walked.
    const auto scenes = engine.scenes();
    for (const auto& scene : scenes) {
        if (!scene)
            continue;
        const std::vector<TaskHandle> tasks = scene->frame_passes();
        for (const TaskHandle handle : tasks) {
            const FrameTaskRecord* task = handle_find(engine.frame_tasks, handle);
            if (!task || task->kind != FrameTaskKind::depth_pyramid || !frame_task_executes(*task))
                continue;
            const auto read = task->depth_pyramid.read_source;
            const auto source = read();
            handle_at(engine.frame_tasks, handle).depth_pyramid.source = source;
        }
    }
}

/** Whether `target` names the swapchain's render target. */
[[nodiscard]] inline bool is_swapchain_target(const Engine& engine, RenderTargetHandle target) {
    const RenderTargetRecord* record = handle_find(engine.render_targets, target);
    return record && record->swapchain;
}

namespace pal {
/** The pixels a target's attachments take at the canvas's present size. */
[[nodiscard]] std::pair<std::uint32_t, std::uint32_t>
render_target_extent(const Engine& engine, RenderTargetHandle target);
} // namespace pal

/**
 * `RenderTarget._width` (`_height` when `height`): zero until a build and after disposal. The
 * swapchain target's is the canvas backing store, which `setSurfaceSize` and each frame's
 * `_refreshScRT` keep it at; a canvas-sized one is rebuilt with each canvas resize.
 */
[[nodiscard]] inline double render_target_extent(Engine& engine, RenderTargetHandle target,
                                                 bool height) {
    ensure_canvas_box(engine);
    const RenderTargetRecord& record = handle_at(engine.render_targets, target);
    if (record.swapchain)
        return static_cast<double>(height ? engine.options.height : engine.options.width);
    if (!render_target_allocated(record) ||
        (record.allocation == TargetAllocation::record && !record.built))
        return 0.0;
    const auto [columns, rows] = pal::render_target_extent(engine, target);
    return static_cast<double>(height ? rows : columns);
}

/** The live public config's color outputs, independent of execution gates. */
[[nodiscard]] inline OverlayTargets render_task_targets(const Engine& engine, TaskHandle handle) {
    const auto& task = handle_at(engine.frame_tasks, handle);
    if (task.kind != FrameTaskKind::render)
        throw std::runtime_error("Only a render task publishes color target config.");
    // The readable scene pass uses two internal copies. Its public config still
    // names the swapchain as its one-sample output.
    if (task.render.scene_stages && task.source_scene)
        return task.source_scene->default_render_task_samples > 1
                   ? OverlayTargets{task.render.target, engine.swapchain_target}
                   : OverlayTargets{engine.swapchain_target, {}};
    return {task.render.target, task.render.resolve_target};
}

/** Color targets a following overlay loads after a native resolve copy in this frame. */
[[nodiscard]] inline std::unordered_set<std::uint32_t>
overlay_color_targets(const std::vector<std::shared_ptr<Scene>>& scenes) {
    std::unordered_set<std::uint32_t> targets;
    for (const auto& scene : scenes)
        if (scene->state->overlay_base)
            targets.insert(
                render_task_targets(*scene->engine, scene->state->default_render_task_handle)
                    .rt.value);
    return targets;
}

/**
 * `UtilityLayer` (src/gizmo/utility-layer.ts): an overlay scene of the main
 * scene, sharing its camera by reference and
 * carrying its own light so gizmo materials are lit independently of the
 * scene beneath them. Held by pointer-stable storage because the scene's
 * address is what `registerScene` publishes.
 */
#include <bblite/runtime/gizmo-scene.hpp>

struct FrameGraphContext {
    Engine* engine = nullptr;
    std::vector<TaskHandle> tasks;
    std::vector<js::Callback<void(float)>> updates;
    void gc_trace(const js::TraceVisitor& visitor) const { visitor(updates); }
};

// No factory defaults: generation fills every field from the pin's own
// factory defaults, so a second copy here could only drift; the scalars
// only value-initialize. (The same holds for SphereOptions and TorusOptions
// below.)
struct GroundOptions {
    double width{};
    double height{};
    std::uint32_t subdivisions{};
    Vec2 uv_scale;
};

struct BoxOptions {
    float width = 1.0f;
    float height = 1.0f;
    float depth = 1.0f;
};

struct PlaneOptions {
    float width = 1.0f;
    float height = 1.0f;
};

// The pin halves these as JavaScript numbers before its vertex chain rounds,
// so they are doubles here for the same reason `CameraRecord`'s scalars are.
struct SphereOptions {
    std::uint32_t segments;
    double diameter_x;
    double diameter_y;
    double diameter_z;
};

struct MeshData {
    std::vector<float> positions;
    std::vector<float> normals;
    std::vector<float> uvs;
    std::vector<std::uint32_t> indices;
    std::uint32_t vertex_count = 0;
    std::uint32_t index_count = 0;
};

/**
 * One element of a list, grown to reach it.
 *
 * JavaScript extends an array when you assign past its end, and the pinned
 * ribbon relies on that: it fills `us[p]` for each path without sizing `us`
 * first. A C++ `operator[]` there is out of bounds, so an assignment
 * through this one grows instead -- which is the same array the pin ends
 * up with.
 */
template <typename T> T& at_grow(std::vector<T>& values, std::size_t index) {
    if (values.size() <= index) {
        values.resize(index + 1);
    }
    return values[index];
}

/**
 * `RibbonOptions`, as the reached slice resolves it.
 *
 * The path array is the pin's own `Vec3[][]`, carried whole: a ribbon is
 * defined by its paths and there is nothing to resolve about them.
 */
struct RibbonOptions {
    std::vector<std::vector<Vec3d>> path_array;
    bool close_array;
    bool close_path;
};

/**
 * `PolyhedronOptions`, as the reached slice resolves it.
 *
 * The pin's `POLYHEDRA` table is data and the `type` a scene names is a
 * compile-time value, so generation picks the row and this carries that
 * row's own vertex and face lists. One polyhedron therefore costs one
 * table, not fifteen.
 */
struct PolyhedronOptions {
    double size_x;
    double size_y;
    double size_z;
    bool flat;
    std::vector<std::vector<double>> vertex;
    std::vector<std::vector<double>> face;
};

/**
 * `CylinderOptions`, as the reached slice resolves it.
 *
 * `diameter_top` and `diameter_bottom` are the pin's own `??` chain already
 * resolved, so the `diameter` shorthand does not survive here -- and the
 * shorthand is exactly why the zero question travels beside the value.
 */
struct CylinderOptions {
    double height;
    double diameter_top;
    double diameter_bottom;
    double tessellation;
    double subdivisions;
    /**
     * Whether the scene named a zero TOP diameter.
     *
     * The builder clamps a zero to 0.00001 for its ring maths, and asks
     * this separately to decide whether to reuse the previous ring's
     * normals at a cone tip. The pin asks it of the option the scene
     * wrote, so a zero arriving through the `diameter` shorthand answers
     * NO -- which is why the record carries the question and not just the
     * value.
     */
    bool diameter_top_is_zero;
};

/**
 * `CapsuleOptions`, as the reached slice resolves it.
 *
 * The opposite contract to every other builder's record. `createCapsuleData`
 * resolves each option by TRUTHINESS (`options.height ? options.height : 1`)
 * rather than by `??`, so an omitted option and an explicit zero are the
 * same answer upstream. Zero is therefore what an option the scene did not
 * name carries here, and the generated builder applies every default itself
 * -- including the two that fall back to another resolved option rather
 * than to a constant (`radius_top`/`radius_bottom` to `radius`, and each
 * cap to `cap_subdivisions`).
 */
struct CapsuleOptions {
    double height;
    double radius;
    double radius_top;
    double radius_bottom;
    double tessellation;
    double subdivisions;
    double cap_subdivisions;
    double top_cap_subdivisions;
    double bottom_cap_subdivisions;
};

/**
 * `DiscOptions`, as the reached slice resolves it.
 *
 * Every field is written by generation from the pinned factory's own `??`
 * chain, so none carries a default here.
 */
struct DiscOptions {
    double radius;
    double tessellation;
    double arc;
};

struct TorusOptions {
    double diameter;
    double thickness;
    std::uint32_t tessellation;
};

/**
 * `TorusKnotOptions`, as the reached slice resolves it.
 *
 * Every field is written by generation from the pinned factory's own `??`
 * chain, so none carries a default here -- the disc's contract, for the
 * other builder whose whole option set is scalars.
 */
struct TorusKnotOptions {
    double radius;
    double tube;
    double radial_segments;
    double tubular_segments;
    double p;
    double q;
};

struct EnvironmentOptions {
    std::string environment_url;
    std::string ground_texture_url;
    std::string skybox_url;
    std::optional<double> skybox_size;
    std::string brdf_url;
    // A skybox URL naming the .env itself asks for the environment's own
    // cubemap rather than a separate DDS, which is the pinned loader's
    // `skyboxIsEnv` branch. Decided at compile time from the two URLs.
    bool skybox_uses_environment = false;
    // The pinned `!bgOptions.skipSkybox` arm: no DDS, no .env skybox and no
    // `skipSkybox` leaves the solid-colour cube. Decided at compile time
    // alongside the flag above.
    bool solid_skybox = false;
    // The pinned `!bgOptions.skipGround` arm, which does not consult the
    // texture URL: `buildGroundRenderable` falls back to a 1x1 white texel.
    bool ground = false;
};

struct HdrEnvironmentOptions {
    std::string environment_url;
    std::string brdf_url;
    bool use_cubemap_skybox = false;
    double skybox_size = 0.0;
    Vec3d skybox_position{};
};

// src/material/pbr/background-dds-environment.ts: the DDS skybox and the
// ground, reached without the .env loader that usually builds them. The
// module takes no skip flags -- both renderables are unconditional -- so
// what crosses is the two URLs, the requested size and the noise flag.
struct DdsEnvironmentBackgroundOptions {
    std::string ground_texture_url;
    std::string skybox_url;
    double skybox_size = 0.0;
    bool enable_noise = true;
};

// A prefiltered DDS cubemap arrives compiled into the same environment
// package an HDR source produces, so the loader needs only the two paths.
struct DdsEnvironmentOptions {
    std::string environment_url;
    std::string brdf_url;
};

// No defaulted option parameters below: generation always passes a full
// options literal, so an omitted-argument arm would be a dead second
// copy of the pin's defaults waiting for a caller to trust it.
Engine create_engine(EngineOptions options);
Surface create_surface(Engine& engine, const UiElementRef& canvas);
void dispose_surface(Surface& surface);
Scene create_scene_context(Engine& engine);
double scene_callback_delta(const Scene& scene, double engine_delta_ms);
Scene create_scene_context(Surface& surface);
FrameGraphContext create_frame_graph_context(Engine& engine);
std::string asset_path(const std::string& relative_path);
/**
 * The packaged file generation derived from bytes a program holds at run
 * time, selected by their content (`content_key`).
 */
inline std::string packaged_content_path(const std::vector<std::uint8_t>& bytes,
                                         std::string_view extension) {
    return asset_path("content/" + content_key(bytes) + std::string(extension));
}
MeshHandle create_box(Engine& engine, BoxOptions options);
MeshHandle create_ground(Engine& engine, GroundOptions options);
/**
 * The pinned heightmap ground: the grid above, displaced by an image.
 *
 * `height_map` names the packaged image beside the executable; the pin reads
 * it through a canvas, so what the displacement sees is RGBA8 either way.
 */
MeshHandle create_ground_from_height_map(Engine& engine, GroundOptions options, double min_height,
                                         double max_height, const char* height_map);
MeshHandle create_plane(Engine& engine, PlaneOptions options);
MeshHandle create_sphere(Engine& engine, SphereOptions options);
MeshData create_box_data(double width, double height, double depth);
MeshData create_sphere_data(SphereOptions options);
MeshData create_cylinder_data(CylinderOptions options);
struct MorphTargetEntry {
    std::vector<float> positions;
    std::vector<float> normals;
};
void attach_morph_targets_data(Engine& engine, MeshHandle mesh,
                               const std::vector<MorphTargetEntry>& targets, double vertex_count,
                               const std::vector<float>& weights);
void attach_morph_target(Engine& engine, MeshHandle mesh, const std::vector<float>& positions,
                         const std::vector<float>& normals, double vertex_count, float weight);
void set_morph_target_weights(Engine& engine, MeshHandle mesh, const std::vector<float>& weights);

/**
 * The pin's `MorphTargetData` (`createMorphTargets`): one or more targets,
 * their weights and the meshes `mesh.morphTargets` attached it to, which share
 * its weights as the pin's meshes share its weights buffer.
 */
struct MorphTargetData {
    std::vector<MorphTargetEntry> targets;
    double vertex_count = 0.0;
    std::vector<float> weights;
    std::vector<MeshHandle> meshes;
};

[[nodiscard]] inline MorphTargets create_morph_targets(std::vector<MorphTargetEntry> targets,
                                                       double vertex_count,
                                                       std::vector<float> weights) {
    return std::make_shared<MorphTargetData>(
        MorphTargetData{std::move(targets), vertex_count, std::move(weights), {}});
}

[[nodiscard]] inline MorphTargets create_morph_targets(std::vector<float> positions,
                                                       std::vector<float> normals,
                                                       double vertex_count, float weight) {
    return create_morph_targets(
        std::vector<MorphTargetEntry>{{std::move(positions), std::move(normals)}}, vertex_count,
        std::vector<float>{weight});
}

/** `mesh.morphTargets = morph`: the mesh deforms by the morph's deltas at its current weights. */
inline void attach_morph_targets(Engine& engine, MeshHandle mesh, const MorphTargets& morph) {
    attach_morph_targets_data(engine, mesh, morph->targets, morph->vertex_count, morph->weights);
    handle_at(engine.meshes, mesh).morph_targets = morph;
    morph->meshes.push_back(mesh);
}

/** `mesh.morphTargets`: the attached MorphTargets (including glTF-loaded morphs), or nullptr. */
[[nodiscard]] inline MorphTargets mesh_morph_targets(Engine& engine, MeshHandle mesh) {
    auto& record = handle_at(engine.meshes, mesh);
    if (record.morph_targets)
        return record.morph_targets;
    if (!record.morph_targets_attached && !record.scene_morph_targets)
        return {};
    auto created = std::make_shared<MorphTargetData>();
    if (record.geometry < engine.geometries.size()) {
        const auto& geometry = engine.geometries[record.geometry];
        created->vertex_count = static_cast<double>(geometry.vertices.size());
    }
    created->weights = record.morph_storage_weights;
    created->meshes.push_back(mesh);
    record.morph_targets = created;
    return created;
}

/** `setMorphTargetWeights(engine, morph, weights)`: a missing weight is 0, as the pin fills it. */
inline void set_morph_target_weights(Engine& engine, const MorphTargets& morph,
                                     const std::vector<float>& weights) {
    if (!morph)
        return;
    morph->weights = weights;
    for (const MeshHandle mesh : morph->meshes)
        set_morph_target_weights(engine, mesh, weights);
}

inline void set_morph_target_weights(Engine& engine, const MorphTargets& morph,
                                     const js::F32Array& weights) {
    std::vector<float> copied(weights.size());
    for (std::size_t index = 0; index < weights.size(); ++index)
        copied[index] = weights[index];
    set_morph_target_weights(engine, morph, copied);
}

inline void set_morph_target_weights(Engine& engine, const MorphTargets& morph,
                                     const js::Array<double>& weights) {
    std::vector<float> copied(weights.size());
    for (std::size_t index = 0; index < weights.size(); ++index)
        copied[index] = static_cast<float>(weights[index]);
    set_morph_target_weights(engine, morph, copied);
}

[[nodiscard]] inline StoredTexture
clone_texture_2d(Engine& engine, StoredTexture base, std::optional<double> u_scale,
                 std::optional<double> v_scale, std::optional<double> u_offset,
                 std::optional<double> v_offset, std::optional<double> u_ang,
                 std::optional<bool> invert_y) {
    const auto apply = [&](TextureUvTransform& tx) {
        if (u_scale)
            tx.u_scale = *u_scale;
        if (v_scale)
            tx.v_scale = *v_scale;
        if (u_offset)
            tx.u_offset = *u_offset;
        if (v_offset)
            tx.v_offset = *v_offset;
        if (u_ang)
            tx.u_ang = *u_ang;
    };
    std::visit(
        [&](auto& stored) {
            using T = std::decay_t<decltype(stored)>;
            if constexpr (std::is_same_v<T, FileTexture>) {
                apply(stored.data.uv_transform);
                if (invert_y)
                    stored.data.uv_invert_y = *invert_y;
                stored.identity = engine.next_file_texture_identity++;
            } else if constexpr (std::is_same_v<T, PixelsTexture>) {
                apply(stored.uv_transform);
                if (invert_y)
                    stored.uv_invert_y = *invert_y;
                stored.identity = engine.next_pixels_texture_identity++;
            } else if constexpr (std::is_same_v<T, SolidTexture>) {
                apply(stored.uv_transform);
                if (invert_y)
                    stored.uv_invert_y = *invert_y;
                stored.identity = engine.next_file_texture_identity++;
            } else if constexpr (std::is_same_v<T, RenderTexture>) {
                apply(stored.uv_transform);
                if (invert_y)
                    stored.uv_invert_y = *invert_y;
            }
        },
        base);
    return base;
}

MeshHandle create_torus(Engine& engine, TorusOptions options);
MeshHandle create_torus_knot(Engine& engine, TorusKnotOptions options);
MeshHandle create_disc(Engine& engine, DiscOptions options);
MeshHandle create_cylinder(Engine& engine, CylinderOptions options);
MeshHandle create_capsule(Engine& engine, CapsuleOptions options);
MeshHandle create_polyhedron(Engine& engine, PolyhedronOptions options);
MeshHandle create_ribbon(Engine& engine, RibbonOptions options);
MeshHandle create_ribbon_mesh(Engine& engine, RibbonOptions options, std::string_view name);
MeshHandle create_extrude_shape(Engine& engine, const std::vector<Vec3d>& shape,
                                const std::vector<Vec3d>& curve, double scale, double rotation);
MeshHandle create_tube(Engine& engine, const std::vector<Vec3d>& path_points, double radius,
                       double tessellation_option);
MeshHandle
create_mesh_from_data(Engine& engine, const std::string& name, const std::vector<float>& positions,
                      const std::vector<float>& normals, const std::vector<std::uint32_t>& indices,
                      const std::vector<float>& uvs, const std::vector<float>& uvs2,
                      const std::vector<float>& tangents, const std::vector<float>& colors);
MeshHandle create_retained_mesh_from_data(Engine& engine, const std::string& name,
                                          const js::F32Array& positions,
                                          const js::F32Array& normals, const js::U32Array& indices,
                                          const std::optional<js::F32Array>& uvs,
                                          const std::optional<js::F32Array>& uvs2,
                                          const std::optional<js::F32Array>& tangents,
                                          const std::optional<js::F32Array>& colors);
struct MeshGeometryRange {
    double offset = 0, count = 0;
};
struct MeshGeometryRanges {
    js::Array<MeshGeometryRange> vertices, indices;
};
struct MeshGeometryUpdateResult {
    bool stable = false;
    double vertexCapacity = 0, indexCapacity = 0;
};
void update_mesh_geometry(Engine& engine, MeshHandle mesh, const js::F32Array& positions,
                          const js::F32Array& normals, const js::U32Array& indices,
                          const std::optional<js::F32Array>& uvs,
                          const std::optional<js::F32Array>& uvs2,
                          const std::optional<js::F32Array>& tangents,
                          const std::optional<js::F32Array>& colors);
MeshGeometryUpdateResult update_mesh_geometry_capacity(
    Engine& engine, MeshHandle mesh, const js::F32Array& positions, const js::F32Array& normals,
    const js::U32Array& indices, const std::optional<js::F32Array>& uvs,
    const std::optional<js::F32Array>& uvs2, const std::optional<js::F32Array>& tangents,
    const std::optional<js::F32Array>& colors, std::optional<double> requestedReserveFactor,
    const std::optional<MeshGeometryRanges>& ranges);
void update_mesh_positions(Engine& engine, MeshHandle mesh, const js::F32Array& positions,
                           double vertex_offset, std::optional<double> vertex_count,
                           double source_vertex_offset);
void update_mesh_uvs(Engine& engine, MeshHandle mesh, const js::F32Array& uvs, double vertex_offset,
                     std::optional<double> vertex_count, double source_vertex_offset);
void update_mesh_normals(Engine& engine, MeshHandle mesh, const js::F32Array& normals,
                         double vertex_offset, std::optional<double> vertex_count,
                         double source_vertex_offset);
void update_mesh_colors(Engine& engine, MeshHandle mesh, const js::F32Array& colors,
                        double vertex_offset, std::optional<double> vertex_count,
                        double source_vertex_offset);
void update_mesh_tangents(Engine& engine, MeshHandle mesh, const js::F32Array& tangents,
                          double vertex_offset, std::optional<double> vertex_count,
                          double source_vertex_offset);
void update_mesh_uv2(Engine& engine, MeshHandle mesh, const js::F32Array& uv2, double vertex_offset,
                     std::optional<double> vertex_count, double source_vertex_offset);
void invalidate_render_bundles(Engine& engine);
void resize_mesh_geometry(Engine& engine, MeshHandle mesh, const std::vector<float>& positions,
                          const std::vector<float>& normals,
                          const std::vector<std::uint32_t>& indices,
                          const std::vector<float>& uvs = {}, const std::vector<float>& uvs2 = {},
                          const std::vector<float>& tangents = {},
                          const std::vector<float>& colors = {});
void resize_shared_mesh_geometry(
    Engine& engine, std::span<const MeshHandle> meshes, const std::vector<float>& positions,
    const std::vector<float>& normals, const std::vector<std::uint32_t>& indices,
    const std::vector<float>& uvs = {}, const std::vector<float>& uvs2 = {},
    const std::vector<float>& tangents = {}, const std::vector<float>& colors = {});
void resize_retained_mesh_geometry(Engine& engine, MeshHandle mesh, const js::F32Array& positions,
                                   const js::F32Array& normals, const js::U32Array& indices,
                                   const std::optional<js::F32Array>& uvs,
                                   const std::optional<js::F32Array>& uvs2,
                                   const std::optional<js::F32Array>& tangents,
                                   const std::optional<js::F32Array>& colors);
void resize_shared_retained_mesh_geometry(Engine& engine, std::span<const MeshHandle> meshes,
                                          const js::F32Array& positions,
                                          const js::F32Array& normals, const js::U32Array& indices,
                                          const std::optional<js::F32Array>& uvs,
                                          const std::optional<js::F32Array>& uvs2,
                                          const std::optional<js::F32Array>& tangents,
                                          const std::optional<js::F32Array>& colors);
void set_thin_instances(Engine& engine, MeshHandle mesh, const ThinInstanceMatrices& matrices,
                        double count);
[[nodiscard]] ThinInstanceMatrices thin_instance_matrices(Engine& engine, MeshHandle mesh);
[[nodiscard]] ThinInstanceMatrices
thin_instance_matrices(const std::shared_ptr<ThinInstancePoolData>& pool);
double thin_instance_count(const std::shared_ptr<ThinInstancePoolData>& pool);
HierarchyInstancePoolHandle create_hierarchy_instance_pool(Engine& engine, AssetHandle root,
                                                           double capacity);
double add_hierarchy_instance(Engine& engine, HierarchyInstancePoolHandle pool,
                              const std::vector<float>& matrix);
void set_hierarchy_instance_matrix(Engine& engine, HierarchyInstancePoolHandle pool, double index,
                                   const std::vector<float>& matrix);
void remove_hierarchy_instance(Engine& engine, HierarchyInstancePoolHandle pool, double index);
void set_hierarchy_instance_count(Engine& engine, HierarchyInstancePoolHandle pool, double count);
void set_thin_instance_count(Engine& engine, MeshHandle mesh, double count);
void set_thin_instance_draw_count(Engine& engine, MeshHandle mesh, double count);
void enable_thin_instance_dynamic_draw_count(Engine& engine, MeshHandle mesh);
/**
 * The growing half of the pool, emitted where a scene reaches it.
 *
 * `add_thin_instance` appends at the active count and returns the slot,
 * doubling the pool when the two have met; `remove_thin_instance`
 * swap-removes; `thin_instance_count` is the live `thinInstances.count`
 * read those two are written against.
 */
double add_thin_instance(Engine& engine, MeshHandle mesh, const js::NumericArrayView& matrix);
void remove_thin_instance(Engine& engine, MeshHandle mesh, double index);
double thin_instance_count(const Engine& engine, MeshHandle mesh);
/** The pinned GPU-culling opt-in. */
void enable_thin_instance_gpu_culling(Engine& engine, MeshHandle mesh, bool enabled);
void set_thin_instance_matrix(Engine& engine, MeshHandle mesh, double index,
                              const js::NumericArrayView& matrix);
void flush_thin_instances(Engine& engine, MeshHandle mesh);
/** The arguments of `GPUQueue.writeBuffer(buffer, bufferOffset, data, dataOffset, size)`, in order. */
struct GpuBufferWrite {
    GpuHandle buffer;
    double buffer_offset;
    js::ArrayBuffer data;
    double data_offset;
    double size;
};
void write_gpu_buffer(Engine& engine, const GpuBufferWrite& write);
ThinMaterialBindingOwner create_thin_material_binding(const Engine&, MeshHandle, MaterialHandle);
void set_thin_instance_colors(Engine& engine, MeshHandle mesh, const js::F32Array& colors);
void set_thin_instance_color(Engine& engine, MeshHandle mesh, double index, double r, double g,
                             double b, double a);
void set_thin_instance_cull_bounds_pad(Engine& engine, MeshHandle mesh, double pad);
/**
 * Mark a mesh's transform dirty, including every mesh whose world matrix
 * depends on it through setParent.
 */
void mark_mesh_dirty(Engine& engine, MeshHandle mesh);
/** The same one level up, recursing into both of a node's child arms. */
void mark_transform_node_dirty(Engine& engine, TransformNodeHandle node, bool local = true);
/**
 * scene-node.ts `onWmDirty`: what every write of a node's own position,
 * rotation or scaling runs. The lanes take the local transform back from a
 * raw matrix, and the node's subtree is invalidated.
 */
void node_trs_written(Engine& engine, MeshHandle mesh);
void node_trs_written(Engine& engine, TransformNodeHandle node);
/**
 * `node.rotation` and `node.rotationQuaternion` as a read sees them: one
 * rotation, whichever of the two lanes was written last.
 */
Vec3d node_rotation(const Engine& engine, MeshHandle mesh);
Vec3d node_rotation(const Engine& engine, TransformNodeHandle node);
Vec3d node_rotation(const Engine& engine, SplatMeshHandle splat);
Vec3d node_rotation(const Engine& engine, FogVolumeHandle volume);
Vec4d node_rotation_quaternion(const Engine& engine, MeshHandle mesh);
Vec4d node_rotation_quaternion(const Engine& engine, TransformNodeHandle node);
Vec4d node_rotation_quaternion(const Engine& engine, SplatMeshHandle splat);
Vec4d node_rotation_quaternion(const Engine& engine, FogVolumeHandle volume);

/**
 * The tables `enableRectAreaLights` loaded, for a backend's lazy per-device
 * upload: a scene drawn with area lighting enabled it, so they are loaded.
 */
inline const AreaLightLtcTables& required_area_light_ltc(const Engine& engine) {
    if (!engine.area_light_ltc)
        throw std::runtime_error(
            "A scene draws with rect-area lighting, but enableRectAreaLights loaded no LTC "
            "tables.");
    return *engine.area_light_ltc;
}

/**
 * The pin's packed-light walk (`fillLightsData`, `writeMeshLightSelection`,
 * the emission `snapshot`): the scene's lights in order, every native kind
 * writing a lights-block entry, until `capacity` (MAX_LIGHTS) are packed.
 * `visit` receives each packed light and its slot.
 */
template <typename Visit>
inline void for_each_packed_light(const Scene& scene, const Engine& engine, std::size_t capacity,
                                  Visit&& visit) {
    std::size_t slot = 0;
    for (const LightHandle handle : scene.lights) {
        if (slot >= capacity)
            break;
        const LightRecord* light = handle_find(engine.lights, handle);
        if (!light)
            continue;
        visit(*light, slot);
        ++slot;
    }
}

/**
 * A light's world moved: every mesh under it re-bakes, the push upstream's
 * tagged host makes to its children. Lights under one of those meshes follow
 * through `mark_mesh_dirty`.
 */
inline void mark_light_children_dirty(Engine& engine, const LightRecord& light) {
    const std::vector<MeshHandle> children = light.parented_meshes;
    for (const MeshHandle child : children)
        mark_mesh_dirty(engine, child);
}

/** Every light registered under a node (`parented_lights`) follows it. */
inline void mark_parented_lights_dirty(Engine& engine, const std::vector<LightHandle>& lights) {
    for (const LightHandle light : lights) {
        if (const LightRecord* record = handle_find(engine.lights, light))
            mark_light_children_dirty(engine, *record);
    }
}

/** Drops a provider parent: a node parent, or none, takes the field. */
inline void clear_mesh_world_matrix_provider(MeshRecord& record) {
    record.provider_world = {};
    record.provider_version = {};
    record.provider_identity = nullptr;
    record.provider_object.reset();
    record.provider_seen_version.reset();
    record.provider_world_snapshot.reset();
}

/**
 * `mesh.parent === parent`, over the one lane of the field's several that
 * `Parent` names; an absent handle is the null parent.
 */
template <typename Parent>
[[nodiscard]] bool mesh_parent_is(const MeshRecord& mesh, const Parent& parent) {
    if (mesh.provider_world || mesh.light_parent.value != invalid_handle)
        return false;
    if (parent.value == invalid_handle)
        return mesh.parent.value == invalid_handle &&
               mesh.transform_parent.value == invalid_handle && !mesh.parent_world;
    if constexpr (std::is_same_v<Parent, MeshHandle>)
        return mesh.parent == parent;
    else
        return mesh.transform_parent == parent;
}

/**
 * world-matrix-state.ts's parent setter over a mesh or transform-node parent,
 * or none: the mesh leaves the registry of the parent it had, joins the new
 * one's, and is invalidated. An unchanged parent is left alone.
 */
template <typename Parent>
void link_mesh_parent(Engine& engine, MeshHandle mesh, const Parent& parent) {
    MeshRecord& record = handle_at(engine.meshes, mesh);
    if (mesh_parent_is(record, parent))
        return;
    auto* const node = [&] {
        if constexpr (std::is_same_v<Parent, MeshHandle>)
            return handle_find(engine.meshes, parent);
        else
            return handle_find(engine.transform_nodes, parent);
    }();
    if constexpr (std::is_same_v<Parent, MeshHandle>) {
        if (node)
            require_live_mesh_parent(*node);
    }
    unregister_from_parents(engine, record, mesh);
    clear_mesh_world_matrix_provider(record);
    record.parent = MeshHandle{};
    record.transform_parent = TransformNodeHandle{};
    if constexpr (std::is_same_v<Parent, MeshHandle>)
        record.parent = parent;
    else
        record.transform_parent = parent;
    mark_mesh_dirty(engine, mesh);
    if (node && std::find(node->parented_meshes.begin(), node->parented_meshes.end(), mesh) ==
                    node->parented_meshes.end())
        node->parented_meshes.push_back(mesh);
}

/** The generated `mark_mesh_dirty` walk, for the PAL's provider poll. */
inline void mark_provider_child_dirty(Engine& engine, MeshHandle mesh) {
    MeshRecord* record = current_mesh_record(engine, mesh);
    if (!record)
        return;
    ++record->transform_version;
    for (const MeshHandle child : record->parented_meshes)
        mark_provider_child_dirty(engine, child);
}

/**
 * world-matrix-state.ts pollForeignParent for every provider-parented mesh,
 * once per frame after the frame's callbacks: a new version invalidates the
 * mesh's subtree. The version getter is program code, so each record is
 * found again after it runs.
 */
inline void refresh_world_matrix_providers(Engine& engine) {
    if (engine.provider_meshes.empty())
        return;
    std::erase_if(engine.provider_meshes, [&engine](MeshHandle mesh) {
        const MeshRecord* record = current_mesh_record(engine, mesh);
        return !record || !record->provider_version;
    });
    std::vector<MeshHandle> meshes = std::move(engine.provider_meshes_scratch);
    auto restore_scratch = js::finally([&] {
        meshes.clear();
        engine.provider_meshes_scratch = std::move(meshes);
    });
    meshes.assign(engine.provider_meshes.begin(), engine.provider_meshes.end());
    for (const MeshHandle mesh : meshes) {
        const MeshRecord* polled = current_mesh_record(engine, mesh);
        if (!polled || !polled->provider_version)
            continue;
        const double version = polled->provider_version();
        MeshRecord* record = current_mesh_record(engine, mesh);
        if (!record || record->provider_seen_version == version)
            continue;
        record->provider_seen_version = version;
        std::array<float, 16> world = record->provider_world();
        record = current_mesh_record(engine, mesh);
        if (!record)
            continue;
        record->provider_world_snapshot = world;
        mark_provider_child_dirty(engine, mesh);
    }
}
/** Install a mesh Euler triple, or a quaternion, as its rotation source of truth. */
void set_mesh_rotation(Engine& engine, MeshHandle mesh, Vec3 rotation);
void set_mesh_rotation_quaternion(Engine& engine, MeshHandle mesh, Vec4 quaternion);
MeshHandle create_line_system(Engine& engine, const std::string& name,
                              const std::vector<std::vector<Vec3>>& lines,
                              const std::optional<std::vector<std::vector<Vec4>>>& colors,
                              MaterialHandle material);
void update_line_system(Engine& engine, MeshHandle mesh,
                        const std::vector<std::vector<Vec3>>& lines,
                        const std::optional<std::vector<std::vector<Vec4>>>& colors);
/**
 * One glTF file, defined by the generated loader: `read_gltf` reads and parses
 * it and `prepare_gltf` decodes ahead what writes no engine record, neither
 * needing a realm; `load_gltf` applies it to the engine's records, decoding
 * whatever was not prepared as it goes. The path overloads read and apply.
 */
struct GltfSource;
std::shared_ptr<GltfSource> read_gltf(const std::string& path);
void prepare_gltf(GltfSource& file);
AssetHandle load_gltf(Engine& engine, GltfSource& file);
AssetHandle load_gltf(Engine& engine, GltfSource& file, bool load_cameras);
AssetHandle load_gltf(Engine& engine, const std::string& path);
AssetHandle load_gltf(Engine& engine, const std::string& path, bool load_cameras);
AssetHandle load_gltf_bytes(Engine& engine, std::span<const std::uint8_t> bytes);
std::vector<std::uint8_t> export_scene_as_glb_bytes(Scene& scene);
// The opt-in bone-control surface (`src/skeleton/bone-control.ts`), defined
// by a generated glTF loader compiled with it. `getBoneByName` answers from
// the skeleton's own name map -- the first joint carrying the name, in joint
// order -- and reports a miss as an invalid handle, which is the `undefined`
// the pin returns. `setBoneVisible` writes the asset-wide override and
// re-bakes, so it works with no animation at all.
BoneHandle get_bone_by_name(Engine& engine, SkeletonHandle skeleton, const std::string& name);
void set_bone_visible(Engine& engine, SkeletonHandle skeleton, BoneHandle bone, bool visible);
void set_bone_world_pose_deferred(Engine& engine, SkeletonHandle skeleton, BoneHandle bone,
                                  double px, double py, double pz, double rx, double ry, double rz,
                                  double rw);
void bake_skeleton(Engine& engine, SkeletonHandle skeleton);
// The scene-authored skeleton surface (`src/skeleton/create-skeleton.ts`
// and `src/skeleton/update-skeleton-bone-matrices.ts`), defined by the
// generated `upstream/src/skeleton.cpp` when a scene reaches it.
SceneSkeletonHandle create_scene_skeleton(Engine& engine, const std::vector<std::uint16_t>& joints,
                                          const std::vector<float>& weights, double bone_count,
                                          const std::vector<float>& bone_data);
void attach_scene_skeleton(Engine& engine, MeshHandle mesh, SceneSkeletonHandle skeleton);
void update_scene_skeleton_bone_matrices(Engine& engine, SceneSkeletonHandle skeleton,
                                         const std::vector<float>& bone_data);
AssetHandle load_babylon(Engine& engine, const std::string& path, bool load_camera = true,
                         bool load_textures = true);
std::shared_ptr<const EnvironmentState> load_environment(Scene& scene, EnvironmentOptions options);
std::shared_ptr<LocalCubemapRecord>
load_local_cubemap(const std::string& path,
                   std::vector<std::shared_ptr<const EnvironmentState>> environments);
void add_dds_environment_background(Scene& scene, DdsEnvironmentBackgroundOptions options);
void load_hdr_environment(Scene& scene, HdrEnvironmentOptions options);
void load_dds_environment(Scene& scene, DdsEnvironmentOptions options);
MaterialHandle create_standard_material(Engine& engine);
MaterialHandle create_shader_material(Engine& engine, std::uint32_t variant);
/** The variant's fixed-function state and system-uniform dependencies, applied to a shader record. */
void apply_shader_material_variant(MaterialRecord& material, std::uint32_t variant);
void initialize_shader_packet_camera_cache(const Scene& scene, const MaterialRecord& material);
/**
 * One texture a scene handed `parseNodeMaterialFromSnippet` through its
 * `textures` record, under the binding name it keyed it by.
 *
 * The name travels rather than a slot index because the pin's own join is by
 * name (`options.textures?.[tb._name]`), and which pair a name landed on is
 * the composed graph's answer -- `create_node_material` resolves the two
 * against each other exactly where upstream does.
 */
struct NodeMaterialTexture {
    std::string name;
    StoredTexture texture;
};

NodeMaterialTexture node_material_texture(std::string name, FileTexture texture);
NodeMaterialTexture node_material_texture(std::string name, const PixelsTexture& texture);
NodeMaterialTexture node_material_texture(std::string name, const SolidTexture& texture);
NodeMaterialTexture node_material_texture(std::string name, const StoredTexture& texture);

MaterialHandle create_node_material(Engine& engine, std::uint32_t variant,
                                    std::vector<NodeMaterialTexture> textures);
void queue_node_material_group(Scene& scene, MeshHandle mesh);
void set_shader_uniform_values(Engine& engine, MaterialHandle material, std::uint32_t offset,
                               std::uint32_t count, const float* values);
/** The pin installs cached shader writers process-wide for subsequent uploads. */
inline bool shader_uniform_caching_enabled = false;
inline void enable_shader_uniform_caching() { shader_uniform_caching_enabled = true; }
void set_shader_uniform_value(Engine& engine, MaterialHandle material, std::uint32_t offset,
                              float v0);
void set_shader_uniform_value(Engine& engine, MaterialHandle material, std::uint32_t offset,
                              float v0, float v1);
void set_shader_uniform_value(Engine& engine, MaterialHandle material, std::uint32_t offset,
                              float v0, float v1, float v2);
void set_shader_uniform_value(Engine& engine, MaterialHandle material, std::uint32_t offset,
                              float v0, float v1, float v2, float v3);
template <typename... Values>
void set_scene_shader_uniform_value(Engine& engine, std::size_t slot, std::uint32_t offset,
                                    Values... values) {
    if (slot >= engine.scene_material_slots.size() ||
        engine.scene_material_slots[slot].value == invalid_handle) {
        return;
    }
    set_shader_uniform_value(engine, engine.scene_material_slots[slot], offset, values...);
}
void set_shader_texture(Engine& engine, MaterialHandle material, std::uint32_t slot,
                        FileTexture texture);
std::uint32_t shader_texture_slot_by_name(Engine& engine, MaterialHandle material,
                                          const std::string& name, bool is_depth_texture);
MaterialRecord& shader_material(Engine& engine, MaterialHandle handle);
VideoHandle create_baked_video(int ready_state);
VideoHandle create_baked_video(const std::string& path, std::uint32_t width, std::uint32_t height,
                               int ready_state);
ExternalTextureHandle create_external_texture(VideoHandle video);
bool is_external_texture_ready(const ExternalTextureHandle& texture);
void set_shader_external_texture(Engine& engine, MaterialHandle material, std::uint32_t slot,
                                 ExternalTextureHandle texture);
void set_shader_storage_buffer(Engine& engine, MaterialHandle material, std::uint32_t slot,
                               StorageBufferHandle buffer);
void set_shader_storage_buffer_by_name(Engine& engine, MaterialHandle material,
                                       const std::string& name, StorageBufferHandle buffer);
/** A ShaderMaterial list: `uniformDecls`, `samplerDecls`, `storageBufferDecls` or `attributes`. */
enum class ShaderDeclarationList : std::uint8_t { uniforms, samplers, storage_buffers, attributes };

/** The material and slot holding one of a shader material's declared slots. */
template <class Record> struct ShaderSlotOwner {
    Record& material;
    std::uint32_t slot;
};

/**
 * Where a shader material's declared sampler or storage-buffer `slot` lives:
 * its own lists, or the source slot its view table aliases.
 */
template <class EngineRef, class Record>
ShaderSlotOwner<Record> shader_slot_owner(EngineRef& engine, Record& material,
                                          ShaderDeclarationList list, std::uint32_t slot) {
    if (list != ShaderDeclarationList::samplers && list != ShaderDeclarationList::storage_buffers)
        throw std::runtime_error("A shader slot owner is a sampler's or a storage buffer's.");
    if (!material.shader_view_slots)
        return {material, slot};
    const auto& table = list == ShaderDeclarationList::samplers
                            ? material.shader_view_slots->samplers
                            : material.shader_view_slots->storage_buffers;
    if (slot >= table.size())
        throw std::runtime_error(
            "A shader view's table does not hold the slot its variant declares.");
    if (table[slot] == own_shader_slot)
        return {material, slot};
    return {handle_at(engine.materials, material.source_material), table[slot]};
}

/**
 * Whether the owner of a shader sampler slot (`shader_slot_owner`) fills it
 * from a render target or a CSM receiver, which each draw binds, rather
 * than from an uploaded image.
 */
inline bool shader_slot_binds_per_draw(const MaterialRecord& owner, std::size_t slot) {
    if (slot < owner.shader_render_textures.size() && owner.shader_render_textures[slot])
        return true;
    return slot < owner.shader_csm_textures.size() &&
           owner.shader_csm_textures[slot].value != invalid_handle;
}

/**
 * A shader material's `shader_texture_version` or `shader_resource_version`
 * as its uploads read it: a view's follows its own changes and its source's.
 */
inline std::uint64_t shader_slot_version(const Engine& engine, const MaterialRecord& material,
                                         std::uint64_t MaterialRecord::* version) {
    return material.shader_view_slots
               ? material.*version + handle_at(engine.materials, material.source_material).*version
               : material.*version;
}
/** The names a shader material's declaration list holds, in declaration order. */
const std::vector<std::string>& shader_declaration_names(Engine& engine, MaterialHandle material,
                                                         ShaderDeclarationList list);
void set_shader_render_texture(Engine& engine, MaterialHandle material, std::uint32_t slot,
                               RenderTextureRef texture);
void set_shader_csm_texture(Engine& engine, MaterialHandle material, std::uint32_t slot,
                            ShadowGeneratorHandle generator);
/** A CSM receiver texture's generator (`getCsmReceiverTexture`): a cascaded one. */
inline void require_csm_receiver_generator(const Engine& engine, ShadowGeneratorHandle generator) {
    if (generator.value >= engine.shadow_generators.size() ||
        handle_at(engine.shadow_generators, generator).filter != ShadowFilter::csm_directional)
        throw std::runtime_error("Invalid CSM receiver texture.");
}
void set_shadow_caster_material(Engine& engine, MaterialHandle material, MaterialHandle caster);
void set_shader_pixels_texture(Engine& engine, MaterialHandle material, std::uint32_t slot,
                               const PixelsTexture& texture);
void set_shader_pixels_texture(Engine& engine, MaterialHandle material, std::uint32_t slot,
                               const StoredTexture& texture);
void set_standard_diffuse_render_texture(Engine& engine, MaterialHandle material,
                                         RenderTextureRef texture);
void set_alpha_to_coverage(Engine& engine, MaterialHandle material, bool enabled);
void set_pbr_unlit(Engine& engine, MaterialHandle material,
                   std::optional<Color3> unlit_color = std::nullopt);
void set_pbr_skybox(Engine& engine, MaterialHandle material);
void set_pbr_clearcoat(Engine& engine, MaterialHandle material, bool enabled, float intensity,
                       float roughness, float index_of_refraction, float normal_scale);
void set_pbr_anisotropy(Engine& engine, MaterialHandle material, bool enabled, float intensity,
                        Vec2 direction);
void set_pbr_iridescence(Engine& engine, MaterialHandle material, bool enabled, float intensity,
                         float index_of_refraction, float minimum_thickness,
                         float maximum_thickness);
void set_pbr_sheen(Engine& engine, MaterialHandle material, bool enabled, Color3 color,
                   float roughness, float intensity);
void set_pbr_sheen_texture(Engine& engine, MaterialHandle material, FileTexture texture);
void set_pbr_emissive(Engine& engine, MaterialHandle material, Color3 color);
void set_pbr_metallic_reflectance(Engine& engine, MaterialHandle material, bool has_color,
                                  Color3 color, FileTexture metallic_texture,
                                  FileTexture reflectance_texture);
// `enable-pbr-lightmap.ts#setPbrLightmap`, past everything the composer
// already settled: what reaches the record is the texture the extension's
// own `bind` hook binds and the level its `writeUbo` reads.
void set_pbr_lightmap(Engine& engine, MaterialHandle material, FileTexture texture, float level);
void set_standard_lightmap_texture(Engine& engine, MaterialHandle material,
                                   const FileTexture& texture);
void set_standard_bump_texture(Engine& engine, MaterialHandle material,
                               const StoredTexture& texture);
// `setPbrParallaxOcclusion` and `setStandardParallaxOcclusion` (parallax_occlusion.cpp).
void set_parallax_occlusion(Engine& engine, MaterialHandle material,
                            std::optional<ParallaxOcclusionProps> props);
void set_pbr_subsurface(Engine& engine, MaterialHandle material, float intensity, Color3 color,
                        Color3 diffusion_distance, float minimum_thickness, float maximum_thickness,
                        FileTexture thickness_texture);
SolidTexture create_solid_texture(Engine& engine, float r, float g, float b, float a = 1.0f);
inline StoredTexture solid_texture_file(const SolidTexture& texture) {
    return StoredTexture{texture};
}
FileTexture load_file_texture(Engine& engine, const TextureImageSource& source,
                              TextureSamplerState sampler, bool invert_y, bool srgb,
                              bool premultiply_alpha = false);
inline FileTexture load_file_texture(Engine& engine, const std::string& path,
                                     TextureSamplerState sampler, bool invert_y, bool srgb,
                                     bool premultiply_alpha = false) {
    return load_file_texture(engine, TextureImageSource{path, nullptr}, sampler, invert_y, srgb,
                             premultiply_alpha);
}
// `ktx-loader.ts` loadKtxTexture2D, past the suffix selection generation
// resolved: the container is parsed and its blocks are uploaded as they
// are. `invert_y` is the texture-object property the pin's own loader
// leaves unset here and sets in `basis-loader.ts`, which is what decides
// the Standard UV block's V flip.
FileTexture load_compressed_texture(Engine& engine, const std::string& path, bool invert_y);
/** `load_compressed_texture` of a container already read. */
FileTexture compressed_texture(Engine& engine, std::vector<std::uint8_t> container, bool invert_y);
FileTexture load_ktx2_texture(Engine& engine, const std::string& path, bool srgb);
/** `load_ktx2_texture` of a container already read. */
FileTexture ktx2_texture(Engine& engine, std::vector<std::uint8_t> container, bool srgb);
FileTexture load_compressed_texture_variants(Engine& engine, const std::vector<std::string>& paths,
                                             bool invert_y);
/**
 * A PBR texture prop (`createPbrMaterial`'s or an assignment): the slot takes
 * the texture whole, whatever its storage -- texels, sampler and the
 * texture-object properties (a base colour's encoding travels with the image,
 * as upstream keeps the format on the Texture2D its caller made) -- and the
 * base colour keeps its source texture for reads. The pinned collector binds
 * each slot with its own sampler; a counted slot rebinds.
 */
inline void set_pbr_texture(Engine& engine, MaterialHandle material, MaterialTextureSlot slot,
                            StoredTexture texture) {
    MaterialRecord& record = handle_at(engine.materials, material);
    TextureData data = stored_texture_data(texture);
    switch (slot) {
    case MaterialTextureSlot::base_color:
        record.base_color_texture = std::move(data);
        record.source_albedo_texture = std::move(texture);
        record.has_public_base_color_texture = true;
        return;
    case MaterialTextureSlot::orm:
        record.metallic_roughness_texture = std::move(data);
        ++record.orm_texture_generation;
        return;
    case MaterialTextureSlot::normal:
        record.normal_texture = std::move(data);
        return;
    case MaterialTextureSlot::occlusion:
        record.has_occlusion_texture = data.has_image();
        record.occlusion_texture = std::move(data);
        ++record.occlusion_texture_generation;
        return;
    case MaterialTextureSlot::bent_normal:
        record.bent_normal_texture = std::move(data);
        return;
    case MaterialTextureSlot::emissive:
    case MaterialTextureSlot::diffuse:
        break;
    }
    throw std::runtime_error("The texture slot is no PBR texture prop.");
}
MaterialHandle create_pbr_material(Engine& engine, PbrMaterialOptions options);
MaterialHandle create_standard_no_color_material_view(Engine& engine, MaterialHandle source);
MaterialHandle create_standard_esm_shadow_material_view(Engine& engine, MaterialHandle source,
                                                        ShadowGeneratorHandle generator);
MaterialHandle create_pbr_esm_shadow_material_view(Engine& engine, MaterialHandle source,
                                                   ShadowGeneratorHandle generator);
MaterialHandle create_node_esm_shadow_material_view(Engine& engine, MaterialHandle source,
                                                    ShadowGeneratorHandle generator);
MaterialHandle create_pbr_no_color_material_view(Engine& engine, MaterialHandle source);
MaterialHandle create_shader_no_color_material_view(Engine& engine, MaterialHandle source);
/** `createMaterialView(source, { features: 0 })` over a ShaderMaterial: its slots alias the source's. */
MaterialHandle create_shader_material_view(Engine& engine, MaterialHandle source);
/** A shader view's slot tables, laid out by name for its variant's declarations. */
void bind_shader_view_slots(Engine& engine, MaterialHandle view);
/** The program a shader view draws: one generation derived from its redefined properties. */
void derive_shader_material_view(Engine& engine, MaterialHandle view, std::uint32_t variant,
                                 bool transmissive);
/** The shader variant a shader view draws. */
std::uint32_t shader_material_view_variant(const Engine& engine, MaterialHandle view);
/** Refuses the shader view `maker` made: its redefined properties are none generation derived a program from. */
[[noreturn]] void refuse_shader_material_view(const Engine& engine, MaterialHandle view,
                                              const char* maker);
MaterialHandle create_node_no_color_material_view(Engine& engine, MaterialHandle source);
void mark_material_ubo_dirty(Engine& engine, MaterialHandle material);
void release_material_view_gpu(Engine& engine, MaterialHandle view);
void set_standard_emissive_texture(Engine& engine, MaterialHandle material,
                                   RenderTextureRef texture);
void set_standard_emissive_file_texture(Engine& engine, MaterialHandle material,
                                        const FileTexture& texture);
void set_standard_diffuse_pixels_texture(Engine& engine, MaterialHandle material,
                                         const PixelsTexture& texture);
void set_standard_diffuse_solid_texture(Engine& engine, MaterialHandle material,
                                        const SolidTexture& texture);
void set_standard_diffuse_file_texture(Engine& engine, MaterialHandle material,
                                       const FileTexture& texture);
void set_standard_diffuse_texture(Engine& engine, MaterialHandle material,
                                  const StoredTexture& texture);
void enable_material_uv_transform(Engine& engine, MaterialHandle material);
void set_material_plugins(Engine& engine, MaterialHandle material, std::uint8_t signature_index);
void set_material_plugin_signature(Engine& engine, MaterialHandle material,
                                   std::uint8_t signature_index);
/** The plugin list a material holds, as its family's signature (zero: none). */
[[nodiscard]] inline std::uint8_t material_plugin_signature(const Engine& engine,
                                                            MaterialHandle material) {
    return handle_at(engine.materials, material).plugin_signature_index;
}
void add_material_plugin_uniform_writer(Engine& engine, MaterialHandle material,
                                        MaterialRecord::PluginUniformWriter writer);
// The textures a plugin's `bindTextures` fills its declared bindings with,
// appended in push order. `set_material_plugins` clears the list first, so
// a second `material.plugins = [...]` replaces them the way it replaces the
// plugin list upstream.
void add_material_plugin_pixels_texture(Engine& engine, MaterialHandle material,
                                        const PixelsTexture& texture, std::string texture_name = {},
                                        std::string sampler_name = {});
void add_material_plugin_file_texture(Engine& engine, MaterialHandle material,
                                      const FileTexture& texture, std::string texture_name = {},
                                      std::string sampler_name = {});
inline void add_material_plugin_texture(Engine& engine, MaterialHandle material,
                                        const StoredTexture& texture, std::string texture_name,
                                        std::string sampler_name) {
    // A PBR material's plugin bindings sample a render target's texture at
    // draw time (`pinned_resource_for`); a Standard material's bind texels
    // of their own only. Generation refuses a render target's texture it
    // knows of; one held as data (its facade) refuses here.
    if (std::holds_alternative<RenderTexture>(texture) &&
        (!handle_names_record(engine.materials, material) ||
         material_family_bit(handle_at(engine.materials, material)) != material_family_pbr))
        throw std::runtime_error("MaterialPlugin texture " + texture_name +
                                 " binds a texture of its own texels; a render target's "
                                 "texture does not bind there.");
    std::visit(
        [&](const auto& source) {
            using T = std::decay_t<decltype(source)>;
            if constexpr (std::is_same_v<T, FileTexture>) {
                add_material_plugin_file_texture(engine, material, source, std::move(texture_name),
                                                 std::move(sampler_name));
            } else if constexpr (std::is_same_v<T, PixelsTexture>) {
                add_material_plugin_pixels_texture(
                    engine, material, source, std::move(texture_name), std::move(sampler_name));
            } else if constexpr (std::is_same_v<T, SolidTexture>) {
                add_material_plugin_file_texture(engine, material, solid_file_texture(source),
                                                 std::move(texture_name), std::move(sampler_name));
            } else if constexpr (std::is_same_v<T, RenderTexture>) {
                if (!source.source)
                    throw std::runtime_error(
                        "Stored render textures require a render-target owner.");
                FileTexture facade;
                facade.data = render_texture_data(source);
                facade.width = source.width;
                facade.height = source.height;
                facade.identity = source.identity;
                add_material_plugin_file_texture(engine, material, facade, std::move(texture_name),
                                                 std::move(sampler_name));
            } else {
                throw std::runtime_error("MaterialPlugin texture " + texture_name +
                                         " does not accept a sprite render texture.");
            }
        },
        texture);
}
LightHandle create_hemispheric_light(Engine& engine, Vec3d direction, double intensity = 1.0);
LightHandle create_directional_light(Engine& engine, Vec3d direction, double intensity = 1.0);
LightHandle create_point_light(Engine& engine, Vec3d position, double intensity = 1.0);
LightHandle create_spot_light(Engine& engine, Vec3d position, Vec3d direction, double angle,
                              double exponent, double intensity = 1.0);
// src/light/rect-area-light.ts createRectAreaLight, with its validateSize
// checks; width, height and intensity are validating accessors upstream.
LightHandle create_rect_area_light(Engine& engine, Vec3d position, double width, double height,
                                   double intensity);
void set_rect_area_light_position(Engine& engine, LightHandle light, Vec3d position);
void set_rect_area_light_width(Engine& engine, LightHandle light, double width);
void set_rect_area_light_height(Engine& engine, LightHandle light, double height);
void set_rect_area_light_intensity(Engine& engine, LightHandle light, double intensity);
// The same accessors on the record, which the generic setLightIntensity
// store reaches.
void set_rect_area_light_width(LightRecord& light, double width);
void set_rect_area_light_height(LightRecord& light, double height);
void set_rect_area_light_intensity(LightRecord& light, double intensity);
// src/light/enable-rect-area-lights.ts enableRectAreaLights: the scene's
// half of the opt-in (generation registered the extensions and decoded the
// LTC tables this loads).
void enable_rect_area_lights(Scene& scene, const std::string& ltc1, const std::string& ltc2);
// The scene half of enableRectAreaLights again, as every build's
// `_lighting._prepare()` re-runs it.
void refresh_rect_area_lighting(Scene& scene);
// src/light/process-area-light-texture.ts processAreaLightTexture: the
// packaged levels of the image generation processed.
std::shared_ptr<const AreaLightImage> process_area_light_texture(Engine& engine,
                                                                 const std::string& path);
// A texture the processor did not produce: `emissionTexture` accepts it, a
// scene snapshot that packs it refuses.
inline std::shared_ptr<const AreaLightImage> unprocessed_area_light_image() {
    return std::make_shared<const AreaLightImage>();
}
// rect-area-light.ts's `emissionTexture` accessor.
void set_rect_area_light_emission(Engine& engine, LightHandle light,
                                  std::shared_ptr<const AreaLightImage> image);
// scene-core.ts buildScene's `light._validateLighting?.(scene._lighting)`,
// dispatched by kind to each hooked kind's own validation.
void validate_scene_lighting(const Scene& scene);
void validate_rect_area_light_lighting(const Scene& scene, const LightRecord& light);
// A light's SceneNode hierarchy (src/light/light-base.ts createLightBase):
// its parent, a node under it, and its quaternion.
// `light.parent = node`: a mesh, a transform node, an imported root, or none.
void set_light_parent(Engine& engine, LightHandle light, SceneNodeHandle parent);
void set_mesh_light_parent(Engine& engine, MeshHandle mesh, LightHandle light);
void set_light_rotation_quaternion(Engine& engine, LightHandle light, Vec4 rotation);
// Per-kind ObservableVec3 setters. Lighting and shadow fits read these fields;
// light_world_matrix recomposes the current transform when consumed.
void set_point_light_position(Engine& engine, LightHandle light, Vec3d position);
void set_hemispheric_light_position(Engine& engine, LightHandle light, Vec3d position);
void set_hemispheric_light_direction(Engine& engine, LightHandle light, Vec3d direction);
void set_directional_light_position(Engine& engine, LightHandle light, Vec3d position);
void set_directional_light_direction(Engine& engine, LightHandle light, Vec3d direction);
// src/scene/transform-node.ts createTransformNode: a SceneNode with the
// pinned factory's own TRS defaults. Its setters take the same shape the
// light vector setters take -- the field write plus the version bump a
// child's world recomposes against -- because upstream both are ObservableVec3 writes
// on a node whose world matrix is lazily recomposed.
TransformNodeHandle create_transform_node(Engine& engine, std::string name, Vec3d position,
                                          Vec4 rotation_quaternion, Vec3 scaling);
void set_transform_node_position(Engine& engine, TransformNodeHandle node, Vec3d position);
void set_transform_node_scaling(Engine& engine, TransformNodeHandle node, Vec3 scaling);
void set_transform_node_rotation(Engine& engine, TransformNodeHandle node, Vec3 rotation);
void set_transform_node_rotation_quaternion(Engine& engine, TransformNodeHandle node,
                                            Vec4 rotation);
// `child.parent = node` drives the transform math; `node.children.push`
// only fills the traversal list. Upstream keeps them apart in exactly this
// way, so each is its own entry point.
// src/mesh/enable-mirrored-meshes.ts: the opt-in that installs winding
// reversal from the live world determinant, for the meshes the glTF
// loader's own load-time pass cannot see.
void enable_mirrored_meshes(Scene& scene);
void set_mesh_transform_parent(Engine& engine, MeshHandle mesh, TransformNodeHandle parent);
// The same write where the parent lane a MESH holds is the one taken.
// Upstream `parent` is one nullable SceneNode field; mesh and transform-node
// handles live in different native tables, so it becomes these two overloads
// over the two lanes MeshRecord keeps. Generated under mesh:parenting, the
// feature that owns the mesh parent lane, while the overload above is
// generated with the transform-node factories.
void set_mesh_transform_parent(Engine& engine, MeshHandle mesh, MeshHandle parent);
// The same field holding an object that is no node (an IWorldMatrixProvider):
// its world and version read through `world` and `version`; `identity`
// names the object for the unchanged-parent return.
void set_mesh_world_matrix_provider(Engine& engine, MeshHandle mesh, const void* identity,
                                    std::function<std::array<float, 16>()> world,
                                    std::function<double()> version);
// `mesh.children.push(child)`, the traversal twin of
// `push_transform_node_child`.
void push_mesh_child(Engine& engine, MeshHandle mesh, MeshHandle child);
// The same setter one level up: a transform node hung under another one.
// `transform_node_world` already composes the chain, and
// `mark_transform_node_dirty` already recurses into `parented_nodes`; this
// is the write that fills that list, so a node moved under a parent
// dirties the meshes beneath it.
void set_transform_node_parent(Engine& engine, TransformNodeHandle node,
                               TransformNodeHandle parent);
void push_transform_node_child(Engine& engine, TransformNodeHandle node, MeshHandle child);
void push_transform_node_child(Engine& engine, TransformNodeHandle node, TransformNodeHandle child);
// src/gizmo/*: the display-gizmo family. Every one of these is generated
// into upstream/src/gizmo.cpp from the pinned modules that declare it.
UtilityLayerHandle create_utility_layer(Scene& main_scene, OverlayTargets targets);
void register_utility_layer(Engine& engine, UtilityLayerHandle layer);
Scene& utility_layer_scene(Engine& engine, UtilityLayerHandle layer);
void dispose_utility_layer(Engine& engine, UtilityLayerHandle layer);
CameraGizmoHandle create_camera_gizmo(Engine& engine, UtilityLayerHandle layer);
void attach_camera_gizmo_to_camera(Engine& engine, CameraGizmoHandle gizmo, CameraHandle camera);
LightGizmoHandle create_light_gizmo(Engine& engine, UtilityLayerHandle layer);
void attach_light_gizmo_to_light(Engine& engine, LightGizmoHandle gizmo, LightHandle light);
// The four editing widgets. Each takes the axis its pinned body orients
// its root onto, and every option the pin defaults through a `??` as the
// pin's own optional -- the `?? [0.5, 0.5, 0.5]`, `?? 1` and `?? 32`
// behind them stay in the generated body, where the pin writes them.
// Colours and thicknesses arrive as `double` because they are plain
// JavaScript numbers upstream: the builder's own arithmetic runs at that
// width and narrows once, at the store. All four share one attach call
// because the pin's four attach bodies are identical, which generation
// asserts.
EditGizmoHandle create_axis_drag_gizmo(Engine& engine, UtilityLayerHandle layer, Vec3d drag_axis,
                                       std::optional<Vec3d> color, std::optional<double> thickness);
EditGizmoHandle create_axis_scale_gizmo(Engine& engine, UtilityLayerHandle layer, Vec3d drag_axis,
                                        std::optional<Vec3d> color, std::optional<double> thickness,
                                        std::optional<bool> uniform_scaling);
EditGizmoHandle create_plane_drag_gizmo(Engine& engine, UtilityLayerHandle layer,
                                        Vec3d drag_plane_normal, std::optional<Vec3d> color);
EditGizmoHandle create_plane_rotation_gizmo(Engine& engine, UtilityLayerHandle layer,
                                            Vec3d plane_normal, std::optional<Vec3d> color,
                                            std::optional<double> tessellation,
                                            std::optional<double> thickness);
void attach_gizmo_to_node(Engine& engine, EditGizmoHandle gizmo, MeshHandle node);
// `useLocalCoordinates` on one widget: the flag the pin's follow reads to
// decide whether the root tracks the attached node's world rotation.
void set_edit_gizmo_local_coordinates(Engine& engine, EditGizmoHandle gizmo, bool use_local);
bool pointer_drag_has_collider(const Engine& engine, PointerDragHandle drag, MeshHandle mesh);
// The three composites (`src/gizmo/composite-gizmos.ts`). Each builds its
// sub-widgets through the four factories above with the axis, colour and
// option values its own pinned body passes, so nothing about a composite
// is spelled outside the pin. The two entry points below them are the
// pin's own fan-outs, which is all a composite record is for.
CompositeGizmoHandle create_position_gizmo(Engine& engine, UtilityLayerHandle layer,
                                           std::optional<bool> planar_enabled,
                                           std::optional<double> thickness);
CompositeGizmoHandle create_rotation_gizmo(Engine& engine, UtilityLayerHandle layer,
                                           std::optional<double> tessellation,
                                           std::optional<double> thickness);
CompositeGizmoHandle create_scale_gizmo(Engine& engine, UtilityLayerHandle layer,
                                        std::optional<double> thickness);
void attach_composite_gizmo_to_node(Engine& engine, CompositeGizmoHandle gizmo, MeshHandle node);
void set_composite_gizmo_local_coordinates(Engine& engine, CompositeGizmoHandle gizmo,
                                           bool use_local);
void dispose_composite_gizmo(Engine& engine, CompositeGizmoHandle gizmo, UtilityLayerHandle layer);
// The bounding-box gizmo (`src/gizmo/bounding-box-gizmo.ts`). Its four
// options are the members the pinned factory defaults through a `??`, and
// each arrives as the pin's own optional so the default stays in the
// generated body. The attach target is a transform node: upstream the
// parameter is a SceneNode over both kinds, and what the cage reads back
// -- the node's world matrix, and the parent chain each candidate mesh is
// tested against -- is one identity here.
BoundingBoxGizmoHandle create_bounding_box_gizmo(Engine& engine, UtilityLayerHandle layer,
                                                 std::optional<Vec3d> color,
                                                 std::optional<double> edge_thickness,
                                                 std::optional<double> scale_box_size,
                                                 std::optional<double> rotation_anchor_size);
void attach_bounding_box_gizmo_to_node(Engine& engine, BoundingBoxGizmoHandle gizmo,
                                       TransformNodeHandle node);
void set_spot_light_position(Engine& engine, LightHandle light, Vec3d position);
void set_spot_light_direction(Engine& engine, LightHandle light, Vec3d direction);
// The spot cone angle is an accessor upstream rather than a field: its setter
// recomputes the cone cosine `_writeLightUbo` packs. The record holds both, so
// this entry point writes the pair from the pin's own half-angle expression.
void set_spot_light_angle(Engine& engine, LightHandle light, double angle);
CameraHandle create_arc_rotate_camera(Engine& engine, double alpha, double beta, double radius,
                                      Vec3d target);
CameraHandle create_free_camera(Engine& engine, Vec3d position, Vec3d target);
CameraHandle create_banked_free_camera(Engine& engine, Vec3d position, Vec3d target, Vec3d up);
CameraHandle create_default_camera(Engine& engine, Scene& scene);
// Returns the same camera so the caller can keep using it as the live
// orthographic bounds object the pinned entry point hands back.
CameraHandle enable_orthographic_camera(Engine& engine, CameraHandle camera, double half_height,
                                        std::optional<double> left = {},
                                        std::optional<double> right = {},
                                        std::optional<double> bottom = {},
                                        std::optional<double> top = {});

RenderTargetHandle create_render_target(Engine& engine, RenderTargetOptions options);
void dispose_render_target(Engine& engine, RenderTargetHandle handle);

/** `createScreenSpaceReflectionTask` and its composite, refusing what the pin's creation does. */
TaskHandle create_ssr_task(Engine& engine, Scene& scene, SsrTaskOptions options);
TaskHandle create_ssr_composite_task(Engine& engine, Scene& scene, SsrCompositeTaskOptions options);
/**
 * The checks an SSR task's or its composite's `record()` makes as registration
 * builds `scene`'s frame graph: its inputs exist once an earlier task built them.
 */
void record_ssr_inputs(Engine& engine, const Scene& scene, TaskHandle handle);

inline TaskHandle create_generate_mipmaps_task(Engine& engine, Scene&,
                                               GenerateMipMapsTaskOptions options) {
    (void)handle_at(engine.render_targets, options.target);
    FrameTaskRecord task;
    task.kind = FrameTaskKind::generate_mipmaps;
    task.generate_mipmaps = std::move(options);
    return append_frame_task(engine, std::move(task));
}

inline TaskHandle enable_ssr_reduced_resolution(Engine& engine, TaskHandle task) {
    FrameTaskRecord& record = handle_at(engine.frame_tasks, task);
    // A later call returns the settings as the program left them.
    if (!record.ssr.reduced_installed) {
        record.ssr.reduced_installed = true;
        record.ssr.reduced_enabled = true;
        record.ssr.reduced_scale = 0.5;
    }
    return task;
}

/** The pin's `maxDistance` default: the scene camera's far plane, at most 100. */
[[nodiscard]] inline double default_volumetric_fog_distance(const Engine& engine,
                                                            const Scene& scene) {
    const CameraRecord* camera = handle_find(engine.cameras, scene.camera);
    return camera ? (std::min)(camera->far_plane, 100.0) : 100.0;
}

/** What a call adds to a fog, each with its own checks. */
enum class VolumetricFogPart : std::uint8_t {
    fog,
    lights,
    clustered_lights,
    shadow_controls,
    color_field,
    emission_field,
    environment_ambient,
    far_field,
    self_shadowing,
    volumes,
};

/** Refuses what the pin refuses as `part` is added, `fog` holding it. */
void validate_volumetric_fog_part(Engine& engine, const VolumetricFogRecord& fog,
                                  VolumetricFogPart part);

/** Adds `part` to a fog as `add` writes it; a refused one leaves the fog as it was. */
template <class Add>
void add_volumetric_fog_part(Engine& engine, VolumetricFogHandle fog, VolumetricFogPart part,
                             Add&& add) {
    VolumetricFogRecord next = handle_at(engine.volumetric_fogs, fog);
    add(next);
    validate_volumetric_fog_part(engine, next, part);
    handle_at(engine.volumetric_fogs, fog) = std::move(next);
}

/** The pin's `_enableVolumetricFogLightSet`; `clustered` lights beside them weight the volume by phase. */
inline void install_volumetric_fog_lights(const Engine& engine, VolumetricFogRecord& fog,
                                          std::vector<VolumetricFogLightEntry> entries,
                                          bool clustered = false) {
    for (VolumetricFogLightEntry& entry : entries) {
        const LightRecord& light = handle_at(engine.lights, entry.light);
        entry.kind = light.kind;
        if (!entry.has_explicit_shadows)
            entry.shadows = light.shadow_generator.value != invalid_handle;
        if (entry.shadows)
            entry.shadow = light.shadow_generator;
    }
    fog.lighting_installed = true;
    fog.selected_lights = std::move(entries);
    fog.lighting_phase_free = !clustered && fog.sole_sun();
    if (fog.sole_sun())
        fog.sun = fog.selected_lights[0].light;
}

/** The lights an extension reads: those installed, else the fog's sun. */
inline void install_volumetric_fog_sun(const Engine& engine, VolumetricFogRecord& fog,
                                       bool clustered = false) {
    if (fog.lighting_installed)
        return;
    std::vector<VolumetricFogLightEntry> entries;
    if (fog.sun)
        entries.push_back({.light = *fog.sun, .follows_sun = true});
    install_volumetric_fog_lights(engine, fog, std::move(entries), clustered);
}

inline VolumetricFogHandle enable_volumetric_fog(Engine& engine, Scene& scene,
                                                 const VolumetricFogOptions& options) {
    VolumetricFogRecord record{};
    record.program_id = options.program_id;
    record.enabled = true;
    record.disposed = false;
    record.density = options.density;
    record.height = options.height;
    record.height_falloff = options.height_falloff;
    record.max_density = options.max_density;
    record.albedo = options.albedo;
    record.ambient_radiance = options.ambient_radiance;
    record.sun = options.sun;
    record.sun_radiance_scale = options.sun_radiance_scale;
    record.shadows_enabled = options.shadows_enabled;
    record.anisotropy = options.anisotropy;
    record.max_distance = options.max_distance;
    record.tile_size = options.tile_size;
    record.depth_slices = options.depth_slices;
    record.depth_mapping_kind = options.depth_mapping_kind;
    record.depth_mapping_exponent = options.depth_mapping_exponent;
    record.depth_mapping_offset = options.depth_mapping_offset;
    record.ray_distance_sampling = options.ray_distance_sampling;
    record.temporal_reprojection = options.temporal_reprojection;
    record.temporal_history_weight = options.temporal_history_weight;
    record.density_uniform_float_count = options.density_uniform_float_count;
    record.density_callbacks = options.density_callbacks;
    record.scene = scene.state;
    record.installed_ray_distance_sampling = options.ray_distance_sampling;
    record.installed_temporal_reprojection = options.temporal_reprojection;
    validate_volumetric_fog_part(engine, record, VolumetricFogPart::fog);
    const VolumetricFogHandle handle{static_cast<std::uint32_t>(engine.volumetric_fogs.size())};
    engine.volumetric_fogs.push_back(std::move(record));
    scene.volumetric_fog = handle;

    // Mirror upstream `enableVolumetricFog` (`volumetric-fog.ts`): when the scene
    // already holds a custom single `"scene"` render task (for example with
    // `defaultRenderTask: false`), retarget it to a linear HDR rgba16float target,
    // install the post-opaque fog phase on it, and append the linear present pass.
    TaskHandle custom_scene_task{};
    std::size_t render_task_count = 0;
    for (const TaskHandle task_handle : scene.tasks) {
        if (task_handle.value >= engine.frame_tasks.size())
            continue;
        const FrameTaskRecord& candidate = engine.frame_tasks[task_handle.value];
        if (candidate.kind == FrameTaskKind::render) {
            ++render_task_count;
            if (candidate.render.name == "scene") {
                custom_scene_task = task_handle;
            }
        }
    }
    if (render_task_count == 1 && custom_scene_task.value != invalid_handle) {
        FrameTaskRecord& task = handle_at(engine.frame_tasks, custom_scene_task);
        const RenderTargetRecord old_rt = handle_at(engine.render_targets, task.render.target);
        const bool has_separate_depth =
            task.render.depth.target.value != invalid_handle ||
            task.render.depth.source == RenderTextureSource::geometry_depth;
        if (task.render.depth.source == RenderTextureSource::render_target &&
            task.render.depth.target.value < engine.render_targets.size()) {
            engine.render_targets[task.render.depth.target.value].depth_binding = true;
        }
        if (old_rt.swapchain || !old_rt.has_format ||
            old_rt.format != TextureFormatClass::rgba16_float) {
            RenderTargetOptions linear_desc{};
            linear_desc.samples = old_rt.samples;
            linear_desc.has_color = true;
            linear_desc.has_depth = !has_separate_depth;
            linear_desc.format = TextureFormatClass::rgba16_float;
            linear_desc.has_format = true;
            if (old_rt.swapchain) {
                linear_desc.scale_source = engine.swapchain_target;
                linear_desc.width_ratio = 1.0;
                linear_desc.height_ratio = 1.0;
            } else {
                linear_desc.width = old_rt.width;
                linear_desc.height = old_rt.height;
                linear_desc.scale_source = old_rt.scale_source;
                linear_desc.width_ratio = old_rt.width_ratio;
                linear_desc.height_ratio = old_rt.height_ratio;
                linear_desc.scale_rounding = old_rt.scale_rounding;
                linear_desc.resolve_surface_size = old_rt.resolve_surface_size;
            }
            const RenderTargetHandle linear_rt = create_render_target(engine, linear_desc);
            auto& linear_record = handle_at(engine.render_targets, linear_rt);
            linear_record.surface_canvas = scene.surface_canvas;
            linear_record.depth_binding = !has_separate_depth;
            if (linear_desc.samples > 1u) {
                linear_record.color_binding = true;
            }
            scene.disposables.emplace_back(
                [owner = &engine, linear_rt] { dispose_render_target(*owner, linear_rt); });
            task.render.target = linear_rt;
        }
        task.render.volumetric_fog_after_opaque = true;
        scene.state->linear_present_source = task.render.target;
        bool has_linear_present = false;
        for (const TaskHandle task_handle : scene.tasks) {
            if (task_handle.value < engine.frame_tasks.size() &&
                engine.frame_tasks[task_handle.value].kind ==
                    FrameTaskKind::linear_image_processing) {
                has_linear_present = true;
                break;
            }
        }
        if (!has_linear_present) {
            FrameTaskRecord present_rec{};
            present_rec.kind = FrameTaskKind::linear_image_processing;
            const TaskHandle present_task = append_frame_task(engine, std::move(present_rec));
            scene.tasks.push_back(present_task);
        }
    }
    return handle;
}

inline void dispose_volumetric_fog(Engine& engine, VolumetricFogHandle fog) {
    handle_at(engine.volumetric_fogs, fog).disposed = true;
}

inline void enable_volumetric_fog_color_field(Engine& engine, VolumetricFogHandle fog,
                                              std::uint32_t uniform_float_count,
                                              FogSourceCallbacks callbacks = {}) {
    add_volumetric_fog_part(engine, fog, VolumetricFogPart::color_field,
                            [&](VolumetricFogRecord& record) {
                                record.record_medium_term(VolumetricFogMediumTermKind::color_field);
                                install_volumetric_fog_sun(engine, record);
                                record.color_field_enabled = true;
                                record.color_field_uniform_float_count = uniform_float_count;
                                record.color_field_callbacks = std::move(callbacks);
                            });
}

inline void enable_volumetric_fog_emission_field(Engine& engine, VolumetricFogHandle fog,
                                                 std::uint32_t uniform_float_count,
                                                 FogSourceCallbacks callbacks = {}) {
    add_volumetric_fog_part(
        engine, fog, VolumetricFogPart::emission_field, [&](VolumetricFogRecord& record) {
            record.record_medium_term(VolumetricFogMediumTermKind::emission_field);
            install_volumetric_fog_sun(engine, record);
            record.emission_field_enabled = true;
            record.emission_field_uniform_float_count = uniform_float_count;
            record.emission_field_callbacks = std::move(callbacks);
        });
}

inline VolumetricFogHandle enable_volumetric_fog_shadow_controls(Engine& engine,
                                                                 VolumetricFogHandle fog,
                                                                 double shadow_darkening,
                                                                 double shadow_hardness,
                                                                 double shadowed_ray_intensity) {
    add_volumetric_fog_part(
        engine, fog, VolumetricFogPart::shadow_controls, [&](VolumetricFogRecord& record) {
            const LightRecord* const sun =
                record.sun ? handle_find(engine.lights, *record.sun) : nullptr;
            if (record.lighting_installed || record.self_shadow_enabled)
                throw std::runtime_error("#1169");
            if (!sun || sun->kind != LightKind::directional ||
                sun->shadow_generator.value == invalid_handle)
                throw std::runtime_error("#1170");
            // The controls sample the sun's map themselves over unshadowed lighting.
            install_volumetric_fog_lights(
                engine, record,
                {{.light = *record.sun, .follows_sun = true, .has_explicit_shadows = true}});
            record.shadow_controls_generator = sun->shadow_generator;
            record.shadow_controls_enabled = true;
            record.shadow_darkening = shadow_darkening;
            record.shadow_hardness = shadow_hardness;
            record.shadowed_ray_intensity = shadowed_ray_intensity;
        });
    return fog;
}

inline VolumetricFogHandle enable_volumetric_fog_environment_ambient(Engine& engine,
                                                                     VolumetricFogHandle fog,
                                                                     double intensity) {
    add_volumetric_fog_part(
        engine, fog, VolumetricFogPart::environment_ambient, [&](VolumetricFogRecord& record) {
            record.record_medium_term(VolumetricFogMediumTermKind::environment_ambient);
            install_volumetric_fog_sun(engine, record);
            record.environment_ambient_enabled = true;
            record.environment_ambient_intensity = intensity;
        });
    return fog;
}

inline VolumetricFogHandle enable_volumetric_fog_far_field(Engine& engine, VolumetricFogHandle fog,
                                                           double max_opacity,
                                                           double sky_distance) {
    add_volumetric_fog_part(engine, fog, VolumetricFogPart::far_field,
                            [&](VolumetricFogRecord& record) {
                                if (record.far_field_enabled)
                                    throw std::runtime_error("#1147");
                                record.far_field_enabled = true;
                                record.far_field_max_opacity = max_opacity;
                                record.far_field_sky_distance = sky_distance;
                            });
    return fog;
}

inline VolumetricFogHandle enable_volumetric_fog_self_shadowing(Engine& engine,
                                                                VolumetricFogHandle fog,
                                                                double resolution, double extent,
                                                                double strength, bool surfaces) {
    add_volumetric_fog_part(engine, fog, VolumetricFogPart::self_shadowing,
                            [&](VolumetricFogRecord& record) {
                                if (record.self_shadow_enabled)
                                    throw std::runtime_error("#1165");
                                record.self_shadow_enabled = true;
                                record.self_shadow_resolution = resolution;
                                record.self_shadow_extent = extent;
                                record.self_shadow_strength = strength;
                                record.self_shadow_surfaces = surfaces;
                            });
    return fog;
}

inline void enable_linear_standard_materials(Scene& scene) {
    scene.linear_standard_materials_enabled = true;
}

inline TaskHandle create_msaa_resolve_task(Engine& engine, Scene&, MsaaResolveTaskOptions options) {
    const RenderTargetRecord& src = handle_at(engine.render_targets, options.source_texture);
    RenderTargetOptions color_desc;
    color_desc.samples = 1;
    color_desc.has_color = true;
    color_desc.has_depth = false;
    color_desc.format = src.has_format ? src.format : TextureFormatClass::rgba16_float;
    color_desc.has_format = true;
    color_desc.scale_source = options.source_texture;
    color_desc.width_ratio = 1.0;
    color_desc.height_ratio = 1.0;
    options.output_target = create_render_target(engine, color_desc);
    if (options.resolve_depth) {
        require_render_target_depth_binding(engine, options.source_texture);
        RenderTargetOptions depth_desc;
        depth_desc.samples = 1;
        depth_desc.has_color = false;
        depth_desc.has_depth = true;
        depth_desc.depth_format = DepthTextureFormat::depth32_float;
        depth_desc.scale_source = options.source_texture;
        depth_desc.width_ratio = 1.0;
        depth_desc.height_ratio = 1.0;
        options.depth_target = create_render_target(engine, depth_desc);
    }
    FrameTaskRecord task;
    task.kind = FrameTaskKind::msaa_resolve;
    task.msaa_resolve = std::move(options);
    return append_frame_task(engine, std::move(task));
}

inline TaskHandle create_volumetric_fog_dust_task(Engine& engine,
                                                  VolumetricFogDustTaskOptions options) {
    (void)handle_at(engine.volumetric_fogs, options.fog);
    FrameTaskRecord task;
    task.kind = FrameTaskKind::volumetric_fog_dust;
    task.volumetric_fog_dust = std::move(options);
    return append_frame_task(engine, std::move(task));
}

TaskHandle create_render_task(Engine& engine, Scene& scene, RenderTaskOptions options);

inline std::shared_ptr<LinearSceneTasks> split_linear_scene_tasks(Scene& scene, Engine& engine) {
    TaskHandle opaque_task{};
    for (const TaskHandle t : scene.tasks) {
        const FrameTaskRecord& rec = handle_at(engine.frame_tasks, t);
        if (rec.kind == FrameTaskKind::render) {
            opaque_task = t;
            break;
        }
    }
    RenderTargetHandle scene_rt{};
    if (opaque_task.value == invalid_handle) {
        RenderTargetOptions scene_desc;
        scene_desc.samples = scene.state->default_render_task_samples;
        scene_desc.has_color = true;
        scene_desc.has_depth = true;
        scene_desc.format = TextureFormatClass::rgba16_float;
        scene_desc.has_format = true;
        scene_desc.scale_source = engine.swapchain_target;
        scene_desc.width_ratio = 1.0;
        scene_desc.height_ratio = 1.0;
        scene_rt = create_render_target(engine, scene_desc);
        auto& rt_rec = handle_at(engine.render_targets, scene_rt);
        rt_rec.surface_canvas = scene.surface_canvas;
        rt_rec.depth_binding = true;
        if (scene_desc.samples > 1u) {
            rt_rec.color_binding = true;
        }
        scene.disposables.emplace_back(
            [owner = &engine, scene_rt] { dispose_render_target(*owner, scene_rt); });
        RenderTaskOptions ro{};
        ro.name = "scene";
        ro.target = scene_rt;
        ro.auto_mirror = true;
        ro.clear = true;
        ro.scene_stages = true;
        ro.split_linear_opaque = true;
        opaque_task = create_render_task(engine, scene, std::move(ro));
        scene.tasks.push_back(opaque_task);
    } else {
        FrameTaskRecord& rec = handle_at(engine.frame_tasks, opaque_task);
        rec.render.split_linear_opaque = true;
        scene_rt = rec.render.target;
        scene.tasks.erase(std::remove_if(scene.tasks.begin(), scene.tasks.end(),
                                         [&](const TaskHandle t) {
                                             return t.value < engine.frame_tasks.size() &&
                                                    engine.frame_tasks[t.value].kind ==
                                                        FrameTaskKind::linear_image_processing;
                                         }),
                          scene.tasks.end());
    }
    // The split scene tasks replace the default render/resolve/present graph.
    scene.state->default_render_task = false;
    scene.state->default_render_task_handle = opaque_task;
    FrameTaskRecord after_rec;
    after_rec.kind = FrameTaskKind::linear_after_opaque;
    const TaskHandle after_task = append_frame_task(engine, std::move(after_rec));
    FrameTaskRecord trans_rec;
    trans_rec.kind = FrameTaskKind::linear_transparent;
    const TaskHandle trans_task = append_frame_task(engine, std::move(trans_rec));
    FrameTaskRecord present_rec;
    present_rec.kind = FrameTaskKind::linear_image_processing;
    const TaskHandle present_task = append_frame_task(engine, std::move(present_rec));
    scene.tasks.push_back(after_task);
    scene.tasks.push_back(trans_task);
    scene.tasks.push_back(present_task);
    auto stages = std::make_shared<LinearSceneTasks>();
    stages->scene_texture = scene_rt;
    stages->opaque_task = opaque_task;
    stages->after_opaque_task = after_task;
    stages->transparent_task = trans_task;
    stages->image_processing_task = present_task;
    stages->source = scene_rt;
    scene.state->linear_scene_tasks = stages;
    return stages;
}

/** Generated from `enableLightCookie` and `disableLightCookie` (`upstream/src/light_cookie.cpp`). */
LightCookieHandle enable_light_cookie(Engine& engine, Scene& scene, LightHandle light,
                                      LightCookieOptions options);
void disable_light_cookie(Scene& scene, LightCookieHandle cookie);

inline js::TypedArray<std::uint8_t>
create_fog_volume_noise_data(std::uint32_t size, std::uint32_t frequency, std::uint32_t octaves,
                             double contrast, std::uint32_t seed) {
    if (size == 0 || frequency == 0 || octaves == 0) {
        throw std::runtime_error(
            "Fog noise requires a positive integer size, frequency and octave count.");
    }
    const auto hash = [seed](std::int32_t x, std::int32_t y, std::int32_t z,
                             std::int32_t period) -> double {
        const auto mod = [period](std::int32_t v) -> std::uint32_t {
            const std::int32_t r = ((v % period) + period) % period;
            return static_cast<std::uint32_t>(r);
        };
        std::uint32_t h = (mod(x) * 374761393u) ^ (mod(y) * 668265263u);
        h ^= (mod(z) * 2147483647u) ^ seed;
        h = (h ^ (h >> 13u)) * 1274126177u;
        return static_cast<double>(h ^ (h >> 16u)) / 4294967296.0;
    };
    const auto smooth = [](double t) -> double { return t * t * (3.0 - 2.0 * t); };
    const auto lerp = [](double a, double b, double t) -> double { return a + (b - a) * t; };
    const std::size_t total_voxels = static_cast<std::size_t>(size) *
                                     static_cast<std::size_t>(size) *
                                     static_cast<std::size_t>(size);
    js::TypedArray<std::uint8_t> out(total_voxels);
    std::size_t idx = 0;
    const double inv_size = 1.0 / static_cast<double>(size);
    for (std::uint32_t z = 0; z < size; ++z) {
        for (std::uint32_t y = 0; y < size; ++y) {
            for (std::uint32_t x = 0; x < size; ++x) {
                double value = 0.0;
                double amplitude = 0.5;
                double total = 0.0;
                for (std::uint32_t octave = 0; octave < octaves; ++octave) {
                    const std::int32_t period = static_cast<std::int32_t>(frequency << octave);
                    const double fx = static_cast<double>(x) * inv_size * period;
                    const double fy = static_cast<double>(y) * inv_size * period;
                    const double fz = static_cast<double>(z) * inv_size * period;
                    const std::int32_t ix = static_cast<std::int32_t>(std::floor(fx));
                    const std::int32_t iy = static_cast<std::int32_t>(std::floor(fy));
                    const std::int32_t iz = static_cast<std::int32_t>(std::floor(fz));
                    const double tx = smooth(fx - ix);
                    const double ty = smooth(fy - iy);
                    const double tz = smooth(fz - iz);
                    const auto corner = [&](std::int32_t dx, std::int32_t dy,
                                            std::int32_t dz) -> double {
                        return hash(ix + dx, iy + dy, iz + dz, period);
                    };
                    const double n = lerp(lerp(lerp(corner(0, 0, 0), corner(1, 0, 0), tx),
                                               lerp(corner(0, 1, 0), corner(1, 1, 0), tx), ty),
                                          lerp(lerp(corner(0, 0, 1), corner(1, 0, 1), tx),
                                               lerp(corner(0, 1, 1), corner(1, 1, 1), tx), ty),
                                          tz);
                    value += n * amplitude;
                    total += amplitude;
                    amplitude *= 0.5;
                }
                const double shaped =
                    (std::min)(1.0, (std::max)(0.0, (value / total - 0.5) * contrast + 0.5));
                out.store(idx++, static_cast<std::uint8_t>(std::floor(shaped * 255.0 + 0.5)));
            }
        }
    }
    return out;
}

inline PixelsTexture create_fog_volume_density_texture(Engine& engine, std::uint32_t width,
                                                       std::uint32_t height, std::uint32_t depth,
                                                       const js::U8Array& data) {
    const std::size_t expected = static_cast<std::size_t>(width) * height * depth;
    if (width == 0 || height == 0 || depth == 0 || data.size() != expected) {
        throw std::runtime_error(
            "Fog density texture data must hold width * height * depth bytes.");
    }
    std::vector<std::uint8_t> bytes(expected);
    for (std::size_t i = 0; i < expected; ++i) {
        bytes[i] = data[i];
    }
    PixelsTexture tex{};
    tex.rgba = std::move(bytes);
    tex.width = width;
    tex.height = height;
    tex.depth = depth;
    tex.single_channel = true;
    tex.identity = engine.next_pixels_texture_identity++;
    tex.sampler.address_u = TextureAddressMode::repeat;
    tex.sampler.address_v = TextureAddressMode::repeat;
    tex.sampler.min_filter = TextureFilter::linear;
    tex.sampler.mag_filter = TextureFilter::linear;
    return tex;
}

inline FogVolumeHandle create_fog_volume(Engine& engine, const FogVolumeOptions& options) {
    FogVolumeRecord rec{};
    rec.name = options.name;
    rec.shape = options.shape;
    rec.size = options.size;
    rec.has_bounds = options.has_bounds;
    rec.bounds_min = options.bounds_min;
    rec.bounds_max = options.bounds_max;
    rec.space = options.space;
    rec.enabled = options.enabled;
    rec.visible = true;
    rec.density = options.density;
    rec.max_density = options.max_density;
    rec.albedo = options.albedo;
    rec.height = options.height;
    rec.height_falloff = options.height_falloff;
    rec.edge_fade = options.edge_fade;
    rec.blend_mode = options.blend_mode;
    rec.has_distance_fade = options.has_distance_fade;
    rec.distance_fade = options.distance_fade;
    if (options.density_mask_texture) {
        const auto* const pixels = std::get_if<PixelsTexture>(&*options.density_mask_texture);
        if (!pixels || !pixels->depth)
            throw js::NamedError("TypeError", "Fog volume density masks require a 3D texture and "
                                              "three-component tiling and offset.");
        rec.density_mask_texture = *pixels;
    }
    rec.density_mask_tiling = options.density_mask_tiling;
    rec.density_mask_offset = options.density_mask_offset;
    rec.density_source_name = options.density_source_name;
    rec.density_uniform_float_count = options.density_uniform_float_count;
    rec.density_callbacks = options.density_callbacks;
    const FogVolumeHandle handle{static_cast<std::uint32_t>(engine.fog_volumes.size())};
    engine.fog_volumes.push_back(std::move(rec));
    return handle;
}

inline void enable_volumetric_fog_volumes(Engine& engine, VolumetricFogHandle fog,
                                          const std::vector<FogVolumeHandle>& volumes) {
    std::vector<std::uint64_t> mask_ids;
    std::vector<std::string> source_names;
    std::uint32_t vectors = 1u + static_cast<std::uint32_t>(volumes.size()) * 12u;
    for (const FogVolumeHandle vh : volumes) {
        FogVolumeRecord& v = handle_at(engine.fog_volumes, vh);
        if (!v.density_source_name.empty()) {
            auto it = std::find(source_names.begin(), source_names.end(), v.density_source_name);
            if (it == source_names.end()) {
                source_names.push_back(v.density_source_name);
                v.density_source_id = static_cast<std::uint32_t>(source_names.size());
            } else {
                v.density_source_id =
                    static_cast<std::uint32_t>(std::distance(source_names.begin(), it) + 1);
            }
        } else {
            v.density_source_id = 0;
        }
        v.density_uniform_offset = vectors;
        vectors += v.density_uniform_float_count / 4u;
        if (v.density_mask_texture) {
            const std::uint64_t id = v.density_mask_texture->identity;
            auto it = std::find(mask_ids.begin(), mask_ids.end(), id);
            if (it == mask_ids.end()) {
                mask_ids.push_back(id);
                v.mask_slot = static_cast<std::uint32_t>(mask_ids.size());
            } else {
                v.mask_slot = static_cast<std::uint32_t>(std::distance(mask_ids.begin(), it) + 1);
            }
        } else {
            v.mask_slot = 0;
        }
    }
    add_volumetric_fog_part(
        engine, fog, VolumetricFogPart::volumes, [&](VolumetricFogRecord& record) {
            record.volumes_enabled = true;
            record.volumes = volumes;
            record.volume_uniform_vectors = vectors;
            record.volume_mask_count = static_cast<std::uint32_t>(mask_ids.size());
            install_volumetric_fog_sun(engine, record);
            // Each volume tints the light it scatters: the injection weights it by phase.
            record.lighting_phase_free = false;
        });
}

inline void enable_volumetric_fog_lights(Engine& engine, VolumetricFogHandle fog,
                                         std::vector<VolumetricFogLightEntry> entries) {
    add_volumetric_fog_part(engine, fog, VolumetricFogPart::lights,
                            [&](VolumetricFogRecord& record) {
                                if (record.lighting_installed)
                                    throw std::runtime_error("#1148");
                                install_volumetric_fog_lights(engine, record, std::move(entries));
                            });
}

inline void enable_volumetric_fog_clustered_lights(Engine& engine, VolumetricFogHandle fog,
                                                   ClusteredLightContainerHandle container,
                                                   std::function<double()> radiance_scale,
                                                   bool falloff_standard) {
    const ClusteredLightContainer& clusters =
        handle_at(engine.clustered_light_containers, container);
    add_volumetric_fog_part(engine, fog, VolumetricFogPart::clustered_lights,
                            [&](VolumetricFogRecord& record) {
                                if (record.self_shadow_enabled)
                                    throw std::runtime_error("#1134");
                                if (record.shadow_controls_enabled)
                                    throw std::runtime_error("#1176");
                                if (record.clustered_lights_enabled)
                                    throw std::runtime_error("#1159");
                                install_volumetric_fog_sun(engine, record, true);
                                record.lighting_phase_free = false;
                                record.clustered_lights_enabled = true;
                                record.clustered_radiance_scale = std::move(radiance_scale);
                                record.clustered_falloff_standard = falloff_standard;
                                record.clustered_point_count = clusters.point_lights.size();
                                record.clustered_spot_count = clusters.spot_lights.size();
                            });
}

inline void enable_volumetric_fog_transparency(Engine& engine, VolumetricFogHandle fog) {
    VolumetricFogRecord& record = handle_at(engine.volumetric_fogs, fog);
    record.transparency_enabled = true;
}

inline void enable_pcf_receiver_plane_bias(Engine& engine, ShadowGeneratorHandle generator) {
    handle_at(engine.shadow_generators, generator).receiver_plane_bias = true;
}

inline void set_volumetric_fog_program_id(Engine& engine, VolumetricFogHandle fog,
                                          std::uint32_t program_id) {
    handle_at(engine.volumetric_fogs, fog).program_id = program_id;
}

/** 0 = none, 1 = esm, 2 = pcf, 3 = csm. */
[[nodiscard]] inline std::uint32_t
light_shadow_filter_index(const Engine& engine, const std::optional<LightHandle>& light) {
    if (!light || light->value >= engine.lights.size())
        return 0u;
    const ShadowGeneratorHandle sg = engine.lights[light->value].shadow_generator;
    if (sg.value == invalid_handle || sg.value >= engine.shadow_generators.size())
        return 0u;
    switch (engine.shadow_generators[sg.value].filter) {
    case ShadowFilter::esm_directional:
        return 1u;
    case ShadowFilter::pcf_directional:
    case ShadowFilter::pcf_spot:
        return 2u;
    case ShadowFilter::csm_directional:
        return 3u;
    }
    return 0u;
}

[[nodiscard]] inline std::string light_type_name(const Engine& engine, LightHandle light) {
    switch (handle_at(engine.lights, light).kind) {
    case LightKind::directional:
        return "directional";
    case LightKind::hemispheric:
        return "hemispheric";
    case LightKind::point:
        return "point";
    case LightKind::spot:
        return "spot";
    case LightKind::rect_area:
        return "rectArea";
    }
    return "directional";
}

inline void set_fog_volume_position(Engine& engine, FogVolumeHandle volume, Vec3d position) {
    FogVolumeRecord& v = handle_at(engine.fog_volumes, volume);
    v.position = position;
    ++v.world_matrix_version;
}
inline void set_fog_volume_rotation(Engine& engine, FogVolumeHandle volume, Vec3 rotation) {
    FogVolumeRecord& v = handle_at(engine.fog_volumes, volume);
    v.rotation = rotation;
    v.has_rotation_quaternion = false;
    ++v.world_matrix_version;
}
inline void set_fog_volume_rotation_quaternion(Engine& engine, FogVolumeHandle volume, Vec4 q) {
    FogVolumeRecord& v = handle_at(engine.fog_volumes, volume);
    v.rotation_quaternion = q;
    v.has_rotation_quaternion = true;
    ++v.world_matrix_version;
}
inline void set_fog_volume_scaling(Engine& engine, FogVolumeHandle volume, Vec3 scaling) {
    FogVolumeRecord& v = handle_at(engine.fog_volumes, volume);
    v.scaling = scaling;
    ++v.world_matrix_version;
}
RenderTargetTexture create_render_target_texture(Engine& engine, RenderTargetOptions options,
                                                 bool surface_sized = false);
std::uint32_t render_target_dimension(double value);
std::array<double, 2> resolve_surface_render_target_size(double width, double height,
                                                         double surface_scale);
js::Callback<void()> on_render_target_texture_resize(Engine& engine, RenderTargetTexture result,
                                                     std::function<void()> callback);
void dispose_render_target_texture(Engine& engine, RenderTargetTexture result);
/** The pin's `disposeRenderTarget`: releases a target unless it is the swapchain's. */
void dispose_render_target(Engine& engine, RenderTargetHandle target);
RenderTargetHandle swapchain_render_target(Engine& engine);
TaskHandle create_render_task(Engine& engine, Scene& scene, RenderTaskOptions options);
TaskHandle create_geometry_renderer_task(Engine& engine, Scene& scene, GeometryTaskOptions options);
TaskHandle create_copy_to_texture_task(Engine& engine, Scene& scene, CopyTaskOptions options);
TaskHandle create_post_process_task(Engine& engine, PostProcessTaskOptions options);
void update_post_process_uniforms(Engine& engine, TaskHandle task);
/**
 * Resolves one pass's `output_target`: the caller's target, or one made from
 * the source's own descriptor at a single sample (the pin's
 * `prepareOutputTarget`). Shared by the post-process and screen-space task
 * factories, which build the same pass.
 */
void resolve_post_process_pass_output(Engine& engine, PostProcessPassOptions& pass);
RenderTextureRef render_target_texture(RenderTargetHandle target);
RenderTextureRef geometry_task_texture(TaskHandle task, GeometryTextureType type);
RenderTextureRef geometry_task_output_texture(TaskHandle task);
RenderTextureRef geometry_task_depth_texture(TaskHandle task);
void add_task(Scene& scene, TaskHandle task);
void add_task_at_start(Scene& scene, TaskHandle task);
void add_task_after(Scene& scene, TaskHandle task, TaskHandle after);
void add_task_before(Scene& scene, TaskHandle task, TaskHandle before);
/** `buildFrameGraphTask(getFrameGraph(scene), task)`: record a task added to a live scene. */
void build_frame_graph_task(Scene& scene, TaskHandle task);
/** `addTask`/`addTaskAtStart` where the scene may already be registered. */
void add_live_task(Scene& scene, TaskHandle task, bool at_start);
/** `removeTask`: unlists every registration of a task, which keeps its passes and resources. */
bool remove_task(Scene& scene, TaskHandle task);
/** Refuses an executed task that is disposed or waits for its build, as the pin fails. */
void require_executable_task(const FrameTaskRecord& task);
void add_task(FrameGraphContext& context, TaskHandle task);
void add_task_at_start(FrameGraphContext& context, TaskHandle task);
void add_task_after(FrameGraphContext& context, TaskHandle task, TaskHandle after);
void add_task_before(FrameGraphContext& context, TaskHandle task, TaskHandle before);
bool remove_task(FrameGraphContext& context, TaskHandle task);

/**
 * `PcfSpotlightShadowGeneratorConfig`, as the reached slice resolves it.
 *
 * Every field is the pinned `??` default or what the scene passed, at the
 * JavaScript width the pin holds it (a spot's projection near/far reach the
 * perspective volume before any float store).
 */
// NOLINTNEXTLINE(cppcoreguidelines-pro-type-member-init): a field the emitter forgets has to warn.
struct PcfSpotShadowOptions {
    // No initialisers, for the reason `PcfDirectionalShadowOptions` gives:
    // generation writes every field from the factory's own `??` chain
    // (the `bbl::upstream::pcf_spot_*` constants) or what the scene passed.
    std::uint32_t map_size;
    double bias;
    double darkness;
    double near_plane;
    /** Absent, the light's range where the generator is made (`light.range === MAX_VALUE ? 10000 : light.range`). */
    std::optional<double> far_plane;
};

/**
 * `createEsmDirectionalShadowGenerator`'s options, in its own order.
 *
 * `blur_kernel` is here for the record rather than for a run-time read: the
 * blur fragment's tap table is folded from it at generation, so a value that
 * disagreed with the deployed shader would be a silent fork.
 */
struct EsmDirectionalShadowOptions {
    // No initialisers: every field is written from the factory's own `??`
    // (`bbl::upstream::esm_default_*`) or what the scene passed.
    std::uint32_t map_size;
    double depth_scale;
    double bias;
    std::uint32_t blur_kernel;
    std::uint32_t blur_scale;
    double darkness;
    double frustum_edge_falloff;
    double ortho_min_z;
    double ortho_max_z;
    /**
     * `cfg.forceRefreshEveryFrame ?? false`: disables the pinned
     * render-gate so the map re-renders every frame (break-meshes, whose
     * physics-driven pieces the map must track).
     */
    bool force_refresh_every_frame;
    /**
     * Which row of the generated resource table is this generator's.
     * Generation composed one row per ESM factory call, in reach order, so
     * the ordinal is a compile-time value like the three above it.
     */
    std::uint32_t esm_index;
};

/**
 * `PcfDirectionalShadowGeneratorConfig`, as the reached slice resolves it.
 *
 * The spot generator's own three, plus the ortho volume the caster fit
 * projects into — a directional light has no position to project from, so
 * `near`/`far` are replaced by the pair `computeDirectionalLightMatrix`
 * takes. Neither PCF factory reads `normalBias`, so it has no field.
 * Generation anchors each factory's `?? false` default, so a pin that
 * changes what those factories carry refuses rather than drifting
 * silently. `forceRefreshEveryFrame` rides into the record, where it
 * disables the pinned render gate: the ESM and CSM factories already carry
 * it (break-meshes reaches those), and the PCF DIRECTIONAL factory carries
 * it for scene 140. The PCF SPOT factory still refuses it, because no
 * corpus scene reaches it there.
 */
struct PcfDirectionalShadowOptions {
    // No initialisers: generation writes every field from the factory's own
    // `??` chain, so a default written here would be a second copy of a
    // pinned constant that nothing can catch drifting. A field the emitter
    // forgets is then a compile error rather than a silent 1024.
    std::uint32_t map_size;
    double bias;
    double darkness;
    double ortho_min_z;
    double ortho_max_z;
    bool force_refresh_every_frame;
};

/**
 * `CsmDirectionalShadowGeneratorConfig`, as the reached slice resolves it.
 *
 * `map_size` and the cascade count size the layered map; the rest ride into
 * the record, where the per-cascade fit and the receiver's own 320-byte
 * block read them.
 */
struct CsmDirectionalShadowOptions {
    // No factory defaults, for the reason above: every field is written
    // from the factory's own `??`; the scalars only value-initialize.
    std::uint32_t map_size{};
    std::uint32_t csm_num_cascades{};
    double csm_lambda{};
    double csm_cascade_blend_percentage{};
    /** `cfg.stabilizeCascades ?? false`: the bounding-sphere fit. */
    bool csm_stabilize_cascades{};
    /** `cfg.shadowMaxZ ?? null`, resolved against the camera's far plane. */
    std::optional<double> csm_shadow_max_z;
    double bias{};
    /** `cfg.worldSpaceBias`: an omitted one leaves `bias` in force. */
    std::optional<double> csm_world_space_bias;
    double darkness{};
    double frustum_edge_falloff{};
    /** `cfg.forceRefreshEveryFrame ?? false`: disables the render gate. */
    bool force_refresh_every_frame{};
};

/** WebGPU sizes, shared by source records, generated options and platform destinations. */
inline std::size_t gpu_size(double value) {
    constexpr std::size_t limit = std::size_t{std::numeric_limits<std::uint32_t>::max()} + 1u;
    // The 32-bit step tells the compiler its range, which makes the way back to a double one instruction.
    if (const auto size = js::try_array_index(limit, value)) [[likely]]
        return static_cast<std::uint32_t>(*size);
    throw std::runtime_error("GPU extent is not a supported WebGPU size.");
}
inline std::uint32_t gpu_u32(std::size_t value) {
    if (value > std::numeric_limits<std::uint32_t>::max())
        throw std::runtime_error("GPU extent exceeds the native API's 32-bit range.");
    return static_cast<std::uint32_t>(value);
}

ShadowGeneratorHandle create_pcf_spotlight_shadow_generator(Engine& engine, LightHandle light,
                                                            PcfSpotShadowOptions options);
ShadowGeneratorHandle create_esm_directional_shadow_generator(Engine& engine, LightHandle light,
                                                              EsmDirectionalShadowOptions options);
ShadowGeneratorHandle create_pcf_directional_shadow_generator(Engine& engine, LightHandle light,
                                                              PcfDirectionalShadowOptions options);
ShadowGeneratorHandle create_csm_directional_shadow_generator(Engine& engine, LightHandle light,
                                                              CsmDirectionalShadowOptions options);
/** `enableCsmStaticCache`: the error its promise rejects with, or none when it resolves. */
std::optional<js::Error> enable_csm_static_cache(Engine& engine, ShadowGeneratorHandle generator,
                                                 double refit_angle,
                                                 std::optional<double> refit_max_interval_ms,
                                                 std::optional<double> static_cascades_per_frame,
                                                 std::optional<double> cascade_coverage_padding);
/** `getCsmReceiverTexture`: the generator's receiver texture, which it keeps (`sg._csmReceiverTexture`). */
inline ShadowGeneratorHandle get_csm_receiver_texture(Engine& engine,
                                                      ShadowGeneratorHandle generator) {
    handle_at(engine.shadow_generators, generator).csm_receiver_texture_read = true;
    return generator;
}
void refresh_shadow_task_meshes(Engine& engine, ShadowGeneratorHandle generator,
                                bool membership_dirty = true);
void set_shadow_task_caster_meshes(Engine& engine, ShadowGeneratorHandle generator,
                                   std::vector<MeshHandle> caster_meshes);
void set_shadow_task_caster_meshes(Engine& engine, ShadowGeneratorHandle generator,
                                   std::function<std::vector<MeshHandle>()> caster_reader);
void enable_morph_target_shadows(Engine& engine, ShadowGeneratorHandle generator);
void enable_skeleton_shadows(Engine& engine, ShadowGeneratorHandle generator);
void add_render_task_mesh(Engine& engine, TaskHandle task, MeshHandle mesh, MaterialHandle material,
                          bool material_override = true);
void remove_render_task_mesh(Engine& engine, TaskHandle task, MeshHandle mesh);
/** `computeDeformedPositionToRef`: whether the vertex resolved, and `out` as the pin leaves it. */
struct DeformedPosition {
    bool found = false;
    Vec3d position{};
};
DeformedPosition compute_deformed_position(const Engine& engine, MeshHandle mesh,
                                           double vertex_index, Vec3d out);
/** `setVatTime`: the settings block's clock lane, apart from the handle's own clock. */
void set_vat_time(Engine& engine, MeshHandle mesh, double seconds);
/** `setVatInstanceStorage`. */
void set_vat_instance_storage(Engine& engine, MeshHandle mesh,
                              std::optional<StorageBufferHandle> buffer);
/** `RenderTask.dispose()`. */
void dispose_render_task(Engine& engine, TaskHandle task);
/** `EffectRenderTask.dispose()`. */
void dispose_effect_render_task(Engine& engine, TaskHandle task);
/** `Task.dispose()` of a task of any kind. */
void dispose_frame_task(Engine& engine, TaskHandle task);
/** Marks a task disposed and releases the targets its factory made. */
void dispose_frame_task_targets(Engine& engine, FrameTaskRecord& task);
/** `task.record` / `task.dispose` of an effect task: its replacement, else the pin's own. */
js::Callback<void()> effect_task_method(Engine& engine, TaskHandle task, bool dispose);
/** `task.record = method` / `task.dispose = method`. */
void set_effect_task_method(Engine& engine, TaskHandle task, bool dispose,
                            js::Callback<void()> method);
/** The frame graph's record of one effect task: through its replacement when it has one. */
void record_effect_task(Engine& engine, TaskHandle task);
/** A refreshed task's rebind publishes its generation in the pin's renderable order. */
void order_refreshed_render_task(FrameTaskRecord& task);
void enable_render_task_mesh_refresh(Engine& engine, TaskHandle task);

void add_to_scene(Scene& scene, MeshHandle mesh);
void add_to_scene(Scene& scene, TransformNodeHandle node);
void add_to_scene(Scene& scene, LightHandle light);
void add_to_scene(Scene& scene, CameraHandle camera);
void add_to_scene(Scene& scene, AssetHandle asset);
void add_to_scene(Scene& scene, const SceneNodeHandle& node);
void add_asset_entities(Scene& scene, AssetHandle asset);
/** What adding a container does with its record, once `add_entities` added its entities. */
void attach_container(Scene& scene, AssetRecord& record, const std::function<void()>& add_entities);
/** What removing a container does with its record, once `remove_entities` removed its entities. */
void detach_container(Scene& scene, AssetRecord& record,
                      const std::function<void()>& remove_entities);
/**
 * A loaded container's `entities`: its synthetic root, or the nodes and
 * meshes with no parent of a loader that makes none, then each light the
 * loader appended, in node order (load-gltf.ts, gltf-feature-lights-punctual.ts).
 */
[[nodiscard]] inline std::vector<SceneNodeHandle> loaded_entities(const Engine& engine,
                                                                  AssetHandle asset) {
    const AssetRecord& record = engine.assets.at(asset.value);
    std::vector<SceneNodeHandle> entities;
    if (record.has_synthetic_root) {
        entities.emplace_back(asset);
    } else {
        for (const TransformNodeHandle& node : record.nodes)
            if (node.value < engine.transform_nodes.size() &&
                engine.transform_nodes[node.value].parent.value == invalid_handle)
                entities.emplace_back(node);
        for (const MeshHandle mesh : record.meshes)
            if (mesh.value < engine.meshes.size() &&
                engine.meshes[mesh.value].parent.value == invalid_handle &&
                engine.meshes[mesh.value].transform_parent.value == invalid_handle)
                entities.emplace_back(mesh);
    }
    entities.insert(entities.end(), record.lights.begin(), record.lights.end());
    return entities;
}
SceneNodeHandle clone_scene_node(Engine& engine, const SceneNodeHandle& node);

inline AssetHandle cloned_asset_container(const SceneNodeHandle& node) {
    if (const auto* asset = std::get_if<AssetHandle>(&node))
        return *asset;
    throw std::runtime_error("An asset container requires a cloned asset-root hierarchy.");
}

/** Live ordered view of the concrete node's public traversal list. */
class SceneNodeChildrenView {
    Engine* engine_;
    SceneNodeHandle node_;

public:
    SceneNodeChildrenView(Engine& engine, SceneNodeHandle node)
        : engine_(&engine), node_(std::move(node)) {}
    [[nodiscard]] std::size_t size() const;
    [[nodiscard]] SceneNodeHandle operator[](std::size_t index) const;
    struct Sentinel {};
    struct Iterator {
        const SceneNodeChildrenView* view;
        std::size_t index;
        SceneNodeHandle operator*() const { return (*view)[index]; }
        Iterator& operator++() {
            ++index;
            return *this;
        }
        bool operator!=(Sentinel) const { return index < view->size(); }
    };
    Iterator begin() const { return {this, 0}; }
    Sentinel end() const { return {}; }
};
/**
 * `child.parent = node` over the SceneNode union: an imported node's own
 * parent link, or a node hung under a mesh or a transform node.
 */
void set_scene_node_parent(Engine& engine, const SceneNodeHandle& child,
                           const SceneNodeHandle& parent);
inline SceneNodeChildrenView scene_node_children(Engine& engine, SceneNodeHandle node) {
    return {engine, std::move(node)};
}
/** `getContainerMeshes` over retained scene nodes: every mesh under them once, in preorder. */
js::Array<MeshHandle> container_meshes(Engine& engine, const js::Array<SceneNodeHandle>& entities);
void set_asset_root_position(Engine& engine, AssetHandle asset, Vec3d value);
void set_asset_root_position_component(Engine& engine, AssetHandle asset, std::size_t component,
                                       double value);
void set_asset_root_rotation(Engine& engine, AssetHandle asset, Vec3d value);
void set_asset_root_rotation_component(Engine& engine, AssetHandle asset, std::size_t component,
                                       double value);
void set_asset_root_scaling(Engine& engine, AssetHandle asset, Vec3d value);
void set_asset_root_scaling_component(Engine& engine, AssetHandle asset, std::size_t component,
                                      double value);
void set_asset_root_rotation_quaternion(Engine& engine, AssetHandle asset, Vec4d value);
void set_asset_root_rotation_quaternion_component(Engine& engine, AssetHandle asset,
                                                  std::size_t component, double value);
Vec3d asset_root_rotation(Engine& engine, AssetHandle asset);
std::array<float, 16> asset_root_world_matrix(Engine& engine, AssetHandle asset);

// A retained SceneNode may be a mesh, a transform node, or an imported root.
MeshVisibility& scene_node_visibility(Engine& engine, const SceneNodeHandle& node);
js::Nullable<std::shared_ptr<ThinInstancePoolData>>
scene_node_thin_instance_pool(Engine& engine, const SceneNodeHandle& node);
bool scene_node_has_thin_instance_property(Engine& engine, const SceneNodeHandle& node);
Vec3d scene_node_position(Engine& engine, const SceneNodeHandle& node);
Vec3 scene_node_rotation(Engine& engine, const SceneNodeHandle& node);
Vec3 scene_node_scaling(Engine& engine, const SceneNodeHandle& node);
Vec4 scene_node_rotation_quaternion(Engine& engine, const SceneNodeHandle& node);
void set_scene_node_position(Engine& engine, const SceneNodeHandle& node, Vec3d value);
void set_scene_node_rotation(Engine& engine, const SceneNodeHandle& node, Vec3 value);
void set_scene_node_scaling(Engine& engine, const SceneNodeHandle& node, Vec3 value);
void set_scene_node_rotation_quaternion(Engine& engine, const SceneNodeHandle& node, Vec4 value);
void set_scene_node_position_component(Engine& engine, const SceneNodeHandle& node,
                                       std::size_t component, double value);
void set_scene_node_rotation_component(Engine& engine, const SceneNodeHandle& node,
                                       std::size_t component, float value);
void set_scene_node_scaling_component(Engine& engine, const SceneNodeHandle& node,
                                      std::size_t component, float value);
void set_scene_node_rotation_quaternion_component(Engine& engine, const SceneNodeHandle& node,
                                                  std::size_t component, float value);
void remove_from_scene(Scene& scene, MeshHandle mesh);
void remove_from_scene(Scene& scene, LightHandle light);
void remove_from_scene(Scene& scene, CameraHandle camera);
void dispose_mesh_gpu(Engine& engine, MeshHandle mesh);
void remove_from_scene(Scene& scene, const SceneNodeHandle& node);
/** A loaded container's removal; its root's alone is a `SceneNodeHandle`'s. */
void remove_from_scene(Scene& scene, AssetHandle asset);
void on_before_render(Scene& scene, js::Callback<void(double)> callback);
void run_scene_before_render(Scene& scene, double delta_ms);
inline void render_frame_step(Engine& engine, double delta_ms) {
    for (const std::shared_ptr<Scene>& scene : engine.scenes()) {
        if (!scene)
            continue;
        run_scene_before_render(*scene, delta_ms);
        if (scene->volumetric_fog && scene->volumetric_fog->value < engine.volumetric_fogs.size()) {
            auto& fog = engine.volumetric_fogs[scene->volumetric_fog->value];
            if (fog.enabled && !fog.disposed && fog.temporal_reprojection) {
                ++fog.pre_render_frames;
            }
        }
    }
}
void on_scene_dispose(Scene& scene, js::Callback<void()> callback);
inline js::Callback<void()> scene_resize_callback(const Scene& scene) {
    return scene.state ? scene.state->on_resize : js::Callback<void()>{};
}
inline void set_scene_resize_callback(Scene& scene, js::Callback<void()> callback) {
    if (scene.state)
        scene.state->on_resize = std::move(callback);
}

// The scene's own lists the pin reaches as arrays (`scene._beforeRender`,
// `_disposables`, `_renderables`: SceneState::before_render, disposables,
// external_renderables), as scene programs and lowered libraries both spell
// them: entries are found by identity, and a splice takes the in-range start
// the pin reads from `indexOf`.

/** `list.push(entry)`: the list's new length. */
template <class List, class Entry> double scene_list_push(List& list, Entry entry) {
    list.push_back(std::move(entry));
    return static_cast<double>(list.size());
}
/** Whether a list entry is `key`: the same object, or a callback of that identity. */
template <class Entry, class Key>
[[nodiscard]] bool scene_list_entry_is(const Entry& entry, const Key& key) {
    if constexpr (std::is_same_v<Key, std::size_t>)
        return entry.identity() == key;
    else
        return entry == key;
}
/** `list.indexOf(key)`: the first entry that is `key`, or -1. */
template <class List, class Key>
[[nodiscard]] double scene_list_index_of(const List& list, const Key& key) {
    for (std::size_t index = 0; index < list.size(); ++index)
        if (scene_list_entry_is(list[index], key))
            return static_cast<double>(index);
    return -1.0;
}
/** `list.splice(start, count)`. */
template <class List> void scene_list_splice(List& list, double start, double count) {
    if (!(start >= 0 && count >= 0 && start + count <= static_cast<double>(list.size())))
        throw std::out_of_range("A scene list splice is outside the list.");
    const auto first = list.begin() + static_cast<std::ptrdiff_t>(start);
    list.erase(first, first + static_cast<std::ptrdiff_t>(count));
}
/** `list.splice(start, count, ...inserted)`. */
template <class List, class Inserted>
void scene_list_splice(List& list, double start, double count, const Inserted& inserted) {
    scene_list_splice(list, start, count);
    list.insert(list.begin() + static_cast<std::ptrdiff_t>(start), inserted.begin(),
                inserted.end());
}
#include <bblite/runtime/platform-events.hpp>
#include <bblite/runtime/animation-api.hpp>
void set_animation_weight(Engine& engine, AnimationGroupHandle group, double weight);
void go_to_frame(Engine& engine, AnimationGroupHandle group, double frame, bool with_engine);
void play_animation(Engine& engine, AnimationGroupHandle group);
void pause_animation(Engine& engine, AnimationGroupHandle group);
void stop_animation(Engine& engine, AnimationGroupHandle group);
// src/vat/vat-baker.ts: the baked vertex-animation surface. Emitted only
// for a scene that reached mesh:vat, which is the pin's own opt-in --
// bakeVat is the dynamic-import trigger for the whole chunk.
VatBake bake_vat(Engine& engine, MeshHandle mesh, const std::vector<AnimationGroupHandle>& groups);
// `createVatBakeResults`: validated offline-prepared payloads, one bake each.
js::Array<VatBake> create_vat_bakes(Engine& engine,
                                    const std::vector<PreparedVatPayload>& prepared);
VatHandle attach_vat(Engine& engine, MeshHandle mesh, VatBake baked,
                     const js::Nullable<std::string>& clip);
void vat_play(Engine& engine, VatHandle handle, const std::string& clip,
              std::optional<double> offset, std::optional<double> fps);
void vat_update(Engine& engine, VatHandle handle, double delta_seconds);
void vat_set_instances(Engine& engine, VatHandle handle, const std::vector<float>& params);
// `baked.clips[name]`: the clip's row block. A name the bake does not
// carry answers with a zero `frame_count`, which is the miss every
// optional read in this port already reports through.
VatClipRow vat_clip_row(Engine& engine, VatBake baked, const std::string& clip);
// This port's deterministic-pose entry point for a baked mesh, standing
// for the frozen `play(clip, {offset: round(t*60), fps: 0})` the browser
// harness drives scene 218 into through its ?seekTime query.
void seek_vat(Engine& engine, double seconds);
void set_animation_loop(Engine& engine, AnimationGroupHandle group, bool loop);
void set_animation_speed_ratio(Engine& engine, AnimationGroupHandle group, double speed_ratio);
void set_animation_mask(Engine& engine, AnimationGroupHandle group,
                        const std::vector<std::string>& names, bool include);
void set_animation_current_time(Engine& engine, AnimationGroupHandle group, double time);
void set_animation_additive(Engine& engine, AnimationGroupHandle group, double reference_time);
void set_animation_additive_from_frame(Engine& engine, AnimationGroupHandle group,
                                       double reference_frame);
js::Callback<void()> attach_control(Engine& engine, CameraHandle camera, const Scene& scene,
                                    CameraControlOptions options = {});
/** The pinned `wm.markLocalDirty` of a camera: its world moved to a new version. */
void dirty_camera_transform(CameraRecord& camera);
void write_camera_scalar(CameraRecord& camera, double CameraRecord::* field, double value);
void write_camera_vector_component(CameraRecord& camera, Vec3d CameraRecord::* vector,
                                   double Vec3d::* component, double value);
/** `camera.target.<component> = value`, over the target in force. */
void write_camera_target_component(CameraRecord& camera, double Vec3d::* component, double value);
/** A camera's own vector's `set`: one dirty mark, whatever the values. */
void set_camera_vector(CameraRecord& camera, Vec3d CameraRecord::* vector, Vec3d value);
/** `camera.target.set(...)`, over the target in force. */
void set_camera_target(CameraRecord& camera, Vec3d value);
/** `setCameraLimits`: each limit `present_mask` names is written, an absent one removing its wall. */
void write_camera_limits(Engine& engine, CameraHandle camera, std::uint32_t present_mask,
                         const std::array<std::optional<double>, 6>& limits);
js::Callback<void()> attach_free_control(Engine& engine, CameraHandle camera, const Scene& scene);
struct ConfigurableFreeControlOptions {
    std::optional<std::vector<std::string>> upKeys;
    std::optional<std::vector<std::string>> downKeys;
    std::optional<std::vector<std::string>> fastKeys;
    std::optional<double> fastMultiplier;
};
js::Callback<void()> attach_configurable_free_control(Engine& engine, CameraHandle camera,
                                                      const Scene& scene,
                                                      ConfigurableFreeControlOptions options);
#include <bblite/runtime/sprite-options.hpp>

// `attachParsedSplat`'s two halves, which the pin keeps apart and this port
// needs apart for the same reason it does: a cloud is BUILT against the
// engine (`createGaussianSplattingMesh`) and REGISTERED against a scene
// (`attachGaussianSplattingMesh`). `loadSplat` performs both at its call
// site; a glTF's `KHR_gaussian_splatting` clouds are built while the file
// loads and registered when `addToScene` runs the container's scene hook.
SplatMeshHandle create_gaussian_splatting_mesh(Engine& engine, const std::string& name,
                                               std::vector<std::uint8_t> rows);
void attach_gaussian_splatting_mesh(Scene& scene, SplatMeshHandle splat);
SplatMeshHandle load_splat(Scene& scene, const std::string& path);
js::ArrayBuffer splat_data(const Engine& engine, SplatMeshHandle splat);
void update_splat_data(Engine& engine, SplatMeshHandle splat, const js::ArrayBuffer& buffer);
// `loadSPZ` and `loadSOG`, the pin's second and third splat entry points.
// Each container is loaded at generation exactly as `loadSplat`'s is, so what
// is left of either here is `load_splat` plus the one lane it writes on the
// cloud it attached. Each is defined by the generated splat loader only for a
// scene that reached it.
SplatMeshHandle load_spz(Scene& scene, const std::string& path);
SplatMeshHandle load_sog(Scene& scene, const std::string& path);
// Bakes a cloud's own world matrix into its rows, rebuilds its geometry and
// resets its TRS. Defined by the generated splat bake, which a scene reaches
// through `bakeCurrentTransformIntoVertices`.
void bake_current_transform_into_vertices(Engine& engine, SplatMeshHandle splat);
SpriteAtlasHandle create_grid_sprite_atlas(Engine& engine, const FileTexture& texture,
                                           GridSpriteAtlasOptions options);
SpriteAtlasHandle create_grid_sprite_atlas(Engine& engine, SpriteRenderTextureHandle texture,
                                           GridSpriteAtlasOptions options);
inline SpriteAtlasHandle create_grid_sprite_atlas(Engine& engine, const SolidTexture& texture,
                                                  GridSpriteAtlasOptions options) {
    return create_grid_sprite_atlas(engine, solid_file_texture(texture), options);
}
inline SpriteAtlasHandle create_grid_sprite_atlas(Engine&, const RenderTexture&,
                                                  GridSpriteAtlasOptions) {
    throw std::runtime_error("Render-target textures do not bind as sprite grid atlases.");
}
inline SpriteAtlasHandle create_grid_sprite_atlas(Engine& engine,
                                                  const SpriteRenderTexture& texture,
                                                  GridSpriteAtlasOptions options) {
    return create_grid_sprite_atlas(engine, texture.handle, options);
}
#include <bblite/runtime/sprite-api.hpp>

/**
 * The sampler overrides `createTexture2DFromPixels` accepts.
 *
 * Each field carries a "was it named" flag rather than a default, because
 * upstream resolves `options.x ?? default` inside the factory itself — so
 * the defaults live in the generated factory, read off the pin's own
 * expression, and nothing here restates one. `srgb` is a format bit rather
 * than sampler state, and defaults to the pin's false.
 */
struct PixelsTextureOptions {
    TextureFilter min_filter{};
    bool has_min_filter = false;
    TextureFilter mag_filter{};
    bool has_mag_filter = false;
    TextureAddressMode address_u{};
    bool has_address_u = false;
    TextureAddressMode address_v{};
    bool has_address_v = false;
    bool srgb = false;
};

PixelsTexture create_texture_2d_from_pixels(Engine& engine, const std::string& path, double width,
                                            double height, PixelsTextureOptions options = {});
void update_pixels_texture(Engine& engine, PixelsTexture& texture, const js::U8Array& pixels);
/** `updateTexture2DFromPixels`; an absent origin or extent takes the pin's default. */
void update_texture_2d_from_pixels(Engine& engine, const PixelsTexture& tex,
                                   const js::U8Array& data, std::optional<double> x,
                                   std::optional<double> y, std::optional<double> width,
                                   std::optional<double> height);
void update_texture_2d_from_pixels(Engine& engine, const StoredTexture& tex,
                                   const js::U8Array& data, std::optional<double> x,
                                   std::optional<double> y, std::optional<double> width,
                                   std::optional<double> height);
PixelsTexture create_texture_2d_from_pixels(Engine& engine, const js::U8Array& pixels, double width,
                                            double height, PixelsTextureOptions options = {});

/** `PixelsTexture3DOptions` a call named; the generated factory resolves the pin's defaults. */
struct PixelsTexture3DOptions {
    TextureFilter filter{};
    bool has_filter = false;
    TextureAddressMode address_mode{};
    bool has_address_mode = false;
    bool srgb = false;
};

PixelsTexture create_texture_3d_from_pixels(Engine& engine, const std::string& path, double width,
                                            double height, double depth,
                                            PixelsTexture3DOptions options = {});
PixelsTexture create_texture_3d_from_pixels(Engine& engine, const js::U8Array& pixels, double width,
                                            double height, double depth,
                                            PixelsTexture3DOptions options = {});

double add_sprite_2d_index(Engine& engine, Sprite2DLayerHandle layer, Sprite2DProps props);
void update_sprite_2d_index(Engine& engine, Sprite2DLayerHandle layer, double index,
                            Sprite2DProps props);
void clear_sprite_2d_layer(Engine& engine, Sprite2DLayerHandle layer);
/** The handle family: a stable id over the moving index above. */
double add_sprite_2d(Engine& engine, Sprite2DLayerHandle layer, Sprite2DProps props);
double sprite_2d_handle_index(Engine& engine, Sprite2DLayerHandle layer, std::uint32_t sprite_id);
void update_sprite_2d_id(Engine& engine, Sprite2DLayerHandle layer, std::uint32_t sprite_id,
                         Sprite2DProps props);
/**
 * sprite-2d-y-sort.ts: enable the layer's optional GPU-order permutation and
 * register the one lazy hook the rest of the sprite path reaches it through.
 * The layer handle is what `enableSprite2DYSort` returns state for, so it is
 * also what the state's own live reads are keyed by here.
 */
Sprite2DLayerHandle enable_sprite_2d_y_sort(Engine& engine, Sprite2DLayerHandle layer,
                                            std::optional<double> default_bias);
void set_sprite_2d_y_sort_bias_id(Engine& engine, Sprite2DLayerHandle layer,
                                  std::uint32_t sprite_id, double bias);
void set_sprite_2d_frame_id(Engine& engine, Sprite2DLayerHandle layer, std::uint32_t sprite_id,
                            double frame);
void remove_sprite_2d_id(Engine& engine, Sprite2DLayerHandle layer, std::uint32_t sprite_id);
bool sprite_2d_id_alive(Engine& engine, Sprite2DLayerHandle layer, std::uint32_t sprite_id);

EffectWrapperHandle create_effect_wrapper(Engine& engine, std::uint32_t variant);
TextureSamplerState effect_texture_sampler();
void set_effect_uniforms(Engine& engine, EffectWrapperHandle effect,
                         const std::vector<float>& values);
/** `setEffectTexture`'s binding: a number, or a name or number as a string. */
using EffectBindingKey = std::variant<std::string, double>;
/** The slot `setEffectTexture`'s key matches (`findTextureSlot`); an unknown key refuses. */
EffectTextureSlot& find_effect_texture_slot(Engine& engine, EffectWrapperHandle effect,
                                            const EffectBindingKey& key);
#include <bblite/runtime/effect-textures.hpp>
void dispose_effect_wrapper(Engine& engine, EffectWrapperHandle effect);
/** The pin's bind-group build for the wrapper's declared bindings; refuses a released slot. */
void require_effect_bind_group(const Engine& engine, EffectWrapperHandle effect);
/** A registered renderer's kept bind group must not name uniform storage disposal destroyed. */
void require_effect_renderer_storage(const Engine& engine, EffectWrapperHandle effect);
EffectRendererHandle create_effect_renderer(Engine& engine, EffectWrapperHandle effect,
                                            EffectRendererOptions options);
void register_effect_renderer(Engine& engine, EffectRendererHandle renderer);
TaskHandle create_effect_render_task(Engine& engine, EffectTaskOptions options);
/**
 * `EffectRenderTask.execute`'s scissor over a `target_width` x `target_height` target: the
 * rectangle its pass rasterizes, or none when the pass ends without drawing.
 */
std::optional<PixelViewport> effect_task_scissor(const NormalizedViewport& scissor,
                                                 double target_width, double target_height);
SpriteRendererHandle create_sprite_renderer(Engine& engine, SpriteRendererOptions options);
void add_sprite_renderer_layer(Engine& engine, SpriteRendererHandle renderer,
                               Sprite2DLayerHandle layer);
bool remove_sprite_renderer_layer(Engine& engine, SpriteRendererHandle renderer,
                                  Sprite2DLayerHandle layer);
void dispose_sprite_renderer(Engine& engine, SpriteRendererHandle renderer);
void unregister_sprite_renderer(Engine& engine, SpriteRendererHandle renderer);
void register_sprite_renderer(Engine& engine, SpriteRendererHandle renderer);
/** `renderer._beforeUpdate.push`: one per-frame hook of the renderer's own. */
void sprite_renderer_before_update(Engine& engine, SpriteRendererHandle renderer,
                                   std::function<void(double)> callback);
/**
 * sprite-2d.ts `_setSprite2DCount` / `_markSprite2DDirty`: what writes a
 * layer's rows without going through add or update (the pure-2D particle
 * bridge, the UV scroll and the Y sort).
 */
void set_sprite_2d_count(Sprite2DLayerRecord& layer, double count);
void mark_sprite_2d_dirty(Sprite2DLayerRecord& layer, double lo, double hi);

void drain_scene_deferred_builders(Scene& scene);
void register_scene(Scene& scene);
void unregister_scene(Scene& scene);
void dispose_scene(Scene& scene);
void rebuild_scene_renderables(Scene& scene);
/** overlay-scene.ts `createOverlayScene`. */
Scene create_overlay_scene(const Scene& base_scene, OverlayTargets targets);
/** overlay-scene.ts `moveSwapchainOverlaysAfterBase`. */
void move_swapchain_overlays_after_base(const Scene& scene);
void on_frame_graph_update(FrameGraphContext& context, js::Callback<void(float)> callback);
void register_frame_graph_context(FrameGraphContext& context);
/**
 * `registerSceneWithShadowSupport`: the ordinary registration plus the
 * scene-owned shadow task, which the pin installs ahead of the render task
 * the scene already carries. Upstream keeps the two entry points apart so an
 * ordinary bundle retains no shadow scheduling code at all.
 */
void register_scene_with_shadow_support(Scene& scene);
void enable_scene_transmission(Scene& scene);
void run_pbr_scene_hooks(Scene& scene, const std::vector<MeshHandle>& meshes);
std::optional<PbrLazyWidening>
run_pbr_rebuild_transaction(Scene& scene, const std::vector<MeshHandle>& meshes,
                            PbrLazyWidening (*builder)(Scene&, const std::vector<MeshHandle>&));
/** `_computePbrMaterialFeatures(mat).features` of a PBR material, from its composed table row. */
std::uint32_t pinned_pbr_material_features(const Engine& engine, MaterialHandle material);
void set_mesh_material(Engine& engine, MeshHandle mesh, MaterialHandle material);
void mark_mesh_renderable_dirty(Engine& engine, MeshHandle mesh);
void set_pbr_gamma_albedo(Engine& engine, MaterialHandle material);
void set_pbr_alpha_cutoff(Engine& engine, MaterialHandle material, double alpha_cut_off);
void set_mesh_opacity(Engine& engine, MeshHandle mesh, double opacity);
double get_mesh_opacity(const Engine& engine, MeshHandle mesh);
void validate_mesh_opacity_material(const Engine& engine, MeshHandle mesh, MaterialHandle material,
                                    double opacity);
/** Resolve the encoder bits of a task's entries that have none yet. */
void resolve_render_task_mesh_extras(const Engine& engine, const FrameTaskRecord& task);
void load_image_skybox(Scene& scene, std::array<std::string, 6> face_paths, double size);
void set_scene_fog(Scene& scene, float mode, float density, float start, float end, Color3 color);
void set_scene_clip_plane(Scene& scene, Vec4 plane);
void start_engine(Engine& engine);
/** `stopEngine`: no further frame submits. */
void stop_engine(Engine& engine);
/** `setTimeout(callback, 0)`; see `Engine::deferred_callbacks`. */
void defer_callback(Engine& engine, std::function<void()> callback);
/** Source following `await startEngine`, completed after the initial render. */
void defer_start_continuation(Engine& engine, std::function<void()> callback);
/**
 * The same continuation, held at frame boundaries until `resolved` answers
 * yes: source following an `await` on a promise a scene callback resolves.
 */
void defer_start_continuation_until(Engine& engine, std::function<bool()> resolved,
                                    std::function<void()> callback);
/** Browser `setTimeout` with a real delay, serviced by the frame conductor. */
double set_timeout(Engine& engine, std::function<void()> callback, double delay_ms);
/** Browser `clearTimeout`; an unknown id is a no-op. */
void clear_timeout(Engine& engine, double id);
/** Browser `setInterval`; callbacks are serviced by the frame conductor. */
double set_interval(Engine& engine, std::function<void()> callback, double period_ms);
/** Browser `clearInterval`. */
void clear_interval(Engine& engine, double id);

/** src/scene/set-parent.ts setParent for the reached scene hierarchy. */
void set_mesh_parent(Engine& engine, MeshHandle child, MeshHandle parent);
void set_mesh_parent(Engine& engine, MeshHandle child, TransformNodeHandle parent);
void set_asset_root_parent(Engine& engine, AssetHandle child, TransformNodeHandle parent);
/** The same setParent over a transform-node child; none detaches it. */
void reparent_transform_node(Engine& engine, TransformNodeHandle child, TransformNodeHandle parent);
/** src/scene/visibility.ts setMeshVisible cascade. */
void set_mesh_visible(Engine& engine, MeshHandle mesh, bool visible);
void set_scene_node_visible(Engine& engine, const SceneNodeHandle& node, bool visible);
/** Private source fields share their retained typed-array owner; public geometry getters copy. */
template <class Values>
[[nodiscard]] js::Nullable<Values>
mesh_cpu_stream_owner(const Engine& engine, MeshHandle mesh,
                      std::optional<Values> MeshCpuStreams::* member) {
    const auto& retained = handle_at(engine.meshes, mesh).cpu_streams;
    if (!retained)
        throw std::runtime_error(
            "Private mesh CPU array ownership is not represented for this geometry.");
    const auto& values = (*retained).*member;
    return values ? js::Nullable<Values>{*values} : js::Nullable<Values>{};
}
[[nodiscard]] std::vector<float> mesh_cpu_positions(const Engine& engine, MeshHandle mesh);
struct MeshCpuGeometry {
    js::F32Array positions, normals;
    js::U32Array indices;
    js::Nullable<js::F32Array> uvs, uvs2, tangents, colors;
};
[[nodiscard]] std::optional<MeshCpuGeometry> get_mesh_geometry(const Engine& engine,
                                                               MeshHandle mesh);
[[nodiscard]] std::optional<MeshCpuGeometry> get_mesh_triangles(const Engine& engine,
                                                                MeshHandle mesh);
[[nodiscard]] std::vector<float> mesh_cpu_normals(const Engine& engine, MeshHandle mesh);
[[nodiscard]] std::vector<float> mesh_cpu_uvs(const Engine& engine, MeshHandle mesh);
[[nodiscard]] std::vector<std::uint32_t> mesh_cpu_indices(const Engine& engine, MeshHandle mesh);
[[nodiscard]] js::Array<double> mesh_world_matrix_array(const Engine& engine, MeshHandle mesh);
[[nodiscard]] js::Array<double> asset_root_world_matrix_array(Engine& engine, AssetHandle asset);
[[nodiscard]] js::F32Array transform_node_world_matrix_view(const Engine& engine,
                                                            TransformNodeHandle node);
[[nodiscard]] js::NumericArrayView scene_node_world_matrix_view(Engine& engine,
                                                                const SceneNodeHandle& node);
[[nodiscard]] js::Nullable<js::Array<double>> mesh_bound_min_array(const Engine& engine,
                                                                   MeshHandle mesh);
[[nodiscard]] js::Nullable<js::Array<double>> mesh_bound_max_array(const Engine& engine,
                                                                   MeshHandle mesh);

inline void set_mesh_bound_component(Engine& engine, MeshHandle mesh, bool is_max, std::size_t axis,
                                     float value) {
    auto& record = handle_at(engine.meshes, mesh);
    const MeshLocalBounds bounds = mesh_local_bounds(engine, record);
    const std::optional<Vec3>& current = is_max ? bounds.maximum : bounds.minimum;
    if (!current)
        throw std::runtime_error("Mesh '" + record.name + "' has no " +
                                 (is_max ? "boundMax" : "boundMin") + " to write a component of.");
    Vec3 bound = *current;
    if (axis == 0)
        bound.x = value;
    else if (axis == 1)
        bound.y = value;
    else if (axis == 2)
        bound.z = value;
    (is_max ? record.bounds_max_override : record.bounds_min_override) = bound;
}

/** `createGpuPicker(scene)`. */
GpuPickerHandle create_gpu_picker(Scene& scene);
/** `PickingInfo.pickedMesh.name`, read where the scene asks for it. */
[[nodiscard]] std::string picked_node_name(const Engine& engine, const PickingInfo& info);
[[nodiscard]] std::string picked_node_name(const PickingInfo& info);
/** A picked scene node asserted to the pinned `Mesh` type. */
[[nodiscard]] inline MeshHandle picked_mesh(const PickingInfo& info) {
    return info.picked_kind == PickedNodeKind::mesh
               ? MeshHandle{info.picked_index, info.state->picked_generation}
               : MeshHandle{};
}
/** The same mesh as a handle of `engine`, which must be the pick's own engine. */
[[nodiscard]] inline MeshHandle picked_mesh(const PickingInfo& info, const Engine& engine) {
    if (&picking_engine(info) != &engine)
        throw std::runtime_error("A picked mesh belongs to another engine than its handle names.");
    return picked_mesh(info);
}
/** The basic pick's nullable world point in the plain-data model. */
[[nodiscard]] js::Nullable<js::Tuple<3>> picked_point(const PickingInfo& info);
/** Populate basic picking's world-space `pickedPoint` from its depth lane. */
void populate_picked_point(PickingInfo& info, const std::array<float, 16>& view_projection,
                           double sample_x, double sample_y, double width, double height,
                           float depth);
/**
 * `createPickingRay(x, y, vp, w, h)` over the pick's own sample, which
 * only a detailed pick asks for. Emitted with the detailed half.
 */
void populate_pick_ray(PickingInfo& info, const std::array<float, 16>& view_projection,
                       double sample_x, double sample_y, double width, double height);
/** `pickAsync(picker, x, y)`, resolved before the call returns. */
PickingInfo gpu_pick(Engine& engine, GpuPickerHandle picker, double x, double y);
/** The same pick under the pin's `filter` option; see `Engine::PickFilter`. */
PickingInfo gpu_pick(Engine& engine, GpuPickerHandle picker, double x, double y,
                     const Engine::PickFilter& filter);
/** The same pick under `pickAsync`'s options; see `Engine::PickOptions`. */
PickingInfo gpu_pick(Engine& engine, GpuPickerHandle picker, double x, double y,
                     const Engine::PickOptions& options);
/**
 * `KHR_interactivity` (the generated flow-graph unit). The loader chains
 * `attach_flow_graphs` onto an interactive asset's scene setup, and
 * `enableFlowGraphPointerPicking` arms the canvas bridge that turns a
 * primary-button tap into a filtered pick and an `event/onSelect`.
 */
void attach_flow_graphs(Scene& scene, AssetHandle asset, const std::string& asset_name);
void enable_flow_graph_pointer_picking(Scene& scene);
/**
 * An interactive asset's node and material accessors, owned by the
 * generated glTF loader beside the tables they read: a node's visibility
 * through the pin's subtree cascade (`scene/visibility.ts`
 * `setSubtreeVisible`), and the base-colour texture transform a
 * `KHR_texture_transform` pointer reads and writes (`path-converter.ts`).
 */
bool gltf_node_visible(const Engine& engine, AssetHandle asset, std::size_t node);
void set_gltf_node_visible(Engine& engine, AssetHandle asset, std::size_t node, bool visible);
TextureTransform& gltf_base_color_transform(Engine& engine, AssetHandle asset,
                                            std::size_t material);
/**
 * `enableDetailedPicking(picker)`. Emitted with the detailed half; every
 * later pick on this picker draws the third attachment.
 */
void enable_detailed_picking(Engine& engine, GpuPickerHandle picker);
/**
 * `getPickedNormal(info, useWorldCoordinates)`. Emitted with the detailed
 * half, because it is the only pipeline that fills what it reads.
 */
[[nodiscard]] js::Nullable<js::Tuple<3>>
picked_normal(const Engine& engine, const PickingInfo& info, bool use_world_coordinates);
[[nodiscard]] js::Nullable<js::Tuple<3>> picked_normal(const PickingInfo& info,
                                                       bool use_world_coordinates);
/** `disposePicker(picker)`. */
void dispose_picker(Engine& engine, GpuPickerHandle picker);
/**
 * `pickBillboardSprite(scene, x, y)`: the same pass through a picker the
 * wrapper makes and disposes itself. Emitted only where a scene reached it.
 */
PickingInfo pick_billboard_sprite(Engine& engine, Scene& scene, double x, double y);
/**
 * `PickingInfo.distance`: the pick origin -- a detailed pick's ray origin,
 * else the camera position -- to the reconstructed point.
 */
[[nodiscard]] double picked_distance(const CameraRecord& camera, const PickingInfo& info);
/**
 * Run and clear everything `setTimeout` queued. Called by the frame
 * conductor after the frame's own callbacks, which is where the browser
 * runs a zero-delay timeout: after the current turn, before the next
 * frame. A callback that queues another is served on the following
 * frame rather than in this drain, exactly as it would be in a browser.
 */
void run_deferred_callbacks(Engine& engine);
/** Run one-shot callbacks due at this frame boundary. */
void run_timeout_callbacks(Engine& engine);
/** Run recurring callbacks due at this frame boundary. */
void run_interval_callbacks(Engine& engine);

} // namespace bbl

template <> struct std::hash<bbl::PickingInfo> {
    [[nodiscard]] std::size_t operator()(const bbl::PickingInfo& info) const noexcept {
        return std::hash<const void*>{}(info.state.get());
    }
};

template <> struct std::hash<bbl::UiElementRef> {
    [[nodiscard]] std::size_t operator()(const bbl::UiElementRef& element) const noexcept {
        return std::hash<std::uint64_t>{}(std::uint64_t{element.generation} << 32 | element.value);
    }
};

template <> struct std::hash<bbl::FileTexture> {
    [[nodiscard]] std::size_t operator()(const bbl::FileTexture& texture) const noexcept {
        return std::hash<std::uint64_t>{}(texture.identity);
    }
};

template <> struct std::hash<bbl::PixelsTexture> {
    [[nodiscard]] std::size_t operator()(const bbl::PixelsTexture& texture) const noexcept {
        return std::hash<std::uint64_t>{}(texture.identity);
    }
};

template <> struct std::hash<bbl::SolidTexture> {
    [[nodiscard]] std::size_t operator()(const bbl::SolidTexture& texture) const noexcept {
        return std::hash<std::uint64_t>{}(texture.identity);
    }
};

template <> struct std::hash<bbl::RenderTexture> {
    [[nodiscard]] std::size_t operator()(const bbl::RenderTexture& texture) const noexcept {
        return std::hash<std::uint64_t>{}(texture.identity);
    }
};

template <> struct std::hash<bbl::SpriteRenderTexture> {
    [[nodiscard]] std::size_t operator()(const bbl::SpriteRenderTexture& texture) const noexcept {
        return std::hash<std::uint64_t>{}(texture.identity);
    }
};

template <> struct std::hash<bbl::CsmReceiverTexture> {
    [[nodiscard]] std::size_t operator()(const bbl::CsmReceiverTexture& texture) const noexcept {
        return std::hash<std::uint32_t>{}(texture.generator.value);
    }
};