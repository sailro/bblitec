#pragma once

/** The packaged glTF document: its JSON readers, buffer views, accessors and primitive streams. */

#include <bblite/js_data.hpp>
#include <bblite/runtime.hpp>
#include <bblite/units/gltf_container.hpp>
#include <bblite/ts_runtime.hpp>

#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <exception>
#include <initializer_list>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace bbl::gltf_detail {
namespace {

template <class T> class GltfLoadPromise {
    std::variant<std::monostate, T, std::exception_ptr> result_;

public:
    GltfLoadPromise() = default;
    explicit GltfLoadPromise(T value) : result_(std::in_place_index<1>, std::move(value)) {}
    explicit operator bool() const { return result_.index() != 0; }
    bool fulfilled() const { return result_.index() == 1; }
    /** Non-destructive await: returns a shared reference so multiple consumers may read without moving or recomputing. */
    const T& get() const {
        if (result_.index() == 0)
            throw std::runtime_error("Cannot await an absent glTF promise.");
        if (const auto* error = std::get_if<2>(&result_))
            std::rethrow_exception(*error);
        return std::get<1>(result_);
    }
    /** Await the value once, moving it out; the promise is then absent. */
    T take() {
        static_cast<void>(get());
        T value = std::move(std::get<1>(result_));
        result_.template emplace<0>();
        return value;
    }
    template <class Resolve> static GltfLoadPromise settle(Resolve resolve) {
        try {
            return GltfLoadPromise{resolve()};
        } catch (...) {
            GltfLoadPromise promise;
            promise.result_.template emplace<2>(std::current_exception());
            return promise;
        }
    }
};

using Matrix = std::array<float, 16>;

[[maybe_unused]] Matrix gltf_matrix_from_json(const ts::JsonValue* source) {
    if (!source || source->array_size() != 16)
        throw std::runtime_error("glTF node matrix must have 16 values.");
    Matrix result{};
    for (std::size_t index = 0; index < result.size(); ++index)
        result[index] = static_cast<float>(source->array_at(index).as_number());
    return result;
}

[[maybe_unused]] std::optional<ts::JsonValue> optional(const ts::JsonValue& object,
                                                       std::string_view key) {
    return object.member(key);
}

[[maybe_unused]] std::optional<ts::JsonValue>
gltf_json_path(const ts::JsonValue& object, std::initializer_list<const char*> path) {
    if (object.is_null())
        return std::nullopt;
    std::optional<ts::JsonValue> current;
    const ts::JsonValue* cursor = &object;
    for (const char* key : path) {
        auto next = optional(*cursor, key);
        if (!next || next->is_null())
            return std::nullopt;
        current = std::move(next);
        cursor = &*current;
    }
    return current;
}

[[maybe_unused]] double gltf_json_number(const std::optional<ts::JsonValue>& value) {
    return value ? value->as_number() : std::numeric_limits<double>::quiet_NaN();
}

[[maybe_unused]] std::size_t gltf_checked_index(double value) {
    if (!std::isfinite(value) || value < 0 || std::floor(value) != value ||
        value >= double(std::numeric_limits<std::size_t>::max()))
        throw std::runtime_error("Invalid glTF index.");
    return static_cast<std::size_t>(value);
}

using JsonArray = ts::JsonValue::Array;

[[maybe_unused]] JsonArray json_array(const ts::JsonValue& value) {
    JsonArray result;
    result.reserve(value.array_size());
    value.for_each_element(
        [&](auto&& element) { result.push_back(std::forward<decltype(element)>(element)); });
    return result;
}

[[maybe_unused]] JsonArray gltf_array_or_empty(const ts::JsonValue& object, std::string_view key) {
    const auto value = optional(object, key);
    return value && !value->is_null() ? json_array(*value) : JsonArray{};
}

/**
 * The object readers over a value read in place: a parsed document's object
 * is never materialized, and its member comes back by value. Name what they
 * return before taking a reference or a view into it.
 */
[[maybe_unused]] ts::JsonValue required(const ts::JsonValue& object, std::string_view key) {
    auto found = object.member(key);
    if (!found)
        throw std::runtime_error("glTF is missing '" + std::string(key) + "'.");
    return std::move(*found);
}

[[maybe_unused]] std::size_t unsigned_value(const ts::JsonValue& value) {
    const double number = value.as_number();
    if (number < 0.0 || std::floor(number) != number)
        throw std::runtime_error("Expected unsigned integer.");
    return static_cast<std::size_t>(number);
}

[[maybe_unused]] std::size_t unsigned_or(const ts::JsonValue& object, std::string_view key,
                                         std::size_t fallback) {
    const auto value = optional(object, key);
    return value ? unsigned_value(*value) : fallback;
}

[[maybe_unused]] bool bool_or(const ts::JsonValue& object, std::string_view key, bool fallback) {
    const auto value = optional(object, key);
    return value ? value->as_boolean() : fallback;
}

[[maybe_unused]] std::string string_or(const ts::JsonValue& object, std::string_view key,
                                       std::string fallback = {}) {
    const auto value = optional(object, key);
    if (value)
        return std::string(value->as_string_view());
    return fallback;
}

[[maybe_unused]] std::vector<double> double_array(const std::optional<ts::JsonValue>& value) {
    if (!value)
        return {};
    std::vector<double> result;
    result.reserve(value->array_size());
    value->for_each_element(
        [&](const ts::JsonValue& element) { result.push_back(element.as_number()); });
    return result;
}

/**
 * The product prepare_gltf settled in `prepared`, taken once where
 * load_gltf uses it: a failed preparation raises its error here, in the
 * loader's order. One never prepared, or already taken, is computed here.
 */
template <typename Prepared, typename Compute>
auto take_prepared(Prepared* prepared, Compute compute) -> decltype(compute()) {
    if (prepared && *prepared)
        return prepared->take();
    return compute();
}

/** The product settled at `index` of `prepared`, as take_prepared takes it. */
template <typename Prepared, typename Compute>
auto take_prepared(std::vector<Prepared>* prepared, std::size_t index, Compute compute)
    -> decltype(compute()) {
    return take_prepared(prepared && index < prepared->size() ? &(*prepared)[index] : nullptr,
                         compute);
}

/**
 * The product prepare_gltf settled in `prepared`, read non-destructively so
 * multiple consumers (such as materials/variants sharing an image) share its
 * backing storage without destroying the promise or recomputing.
 */
template <typename Prepared, typename Compute>
auto read_prepared(const Prepared* prepared, Compute compute) -> decltype(compute()) {
    if (prepared && *prepared)
        return prepared->get();
    return compute();
}

/** The product settled at `index` of `prepared`, as read_prepared reads it. */
template <typename Prepared, typename Compute>
auto read_prepared(const std::vector<Prepared>* prepared, std::size_t index, Compute compute)
    -> decltype(compute()) {
    return read_prepared(prepared && index < prepared->size() ? &(*prepared)[index] : nullptr,
                         compute);
}

struct BufferViewInfo {
    std::size_t offset = 0;
    std::size_t length = 0;
    std::size_t stride = 0;
};

struct AccessorInfo {
    std::size_t buffer_view = std::numeric_limits<std::size_t>::max();
    std::size_t offset = 0;
    std::size_t count = 0;
    std::uint32_t component_type = 0;
    std::string type;
    bool normalized = false;
};

template <typename T> T read_value(const std::uint8_t* data) {
    T value{};
    std::memcpy(&value, data, sizeof(T));
    return value;
}

[[maybe_unused]] std::vector<BufferViewInfo>
gltf_buffer_views(const ts::JsonValue& document, const upstream::ParsedGlbContainer& container) {
    std::vector<BufferViewInfo> views;
    const auto view_json = optional(document, "bufferViews");
    if (!view_json)
        return views;
    views.reserve(view_json->array_size());
    view_json->for_each_element([&](const ts::JsonValue& object) {
        const std::size_t offset = unsigned_or(object, "byteOffset", 0);
        const std::size_t length = unsigned_value(required(object, "byteLength"));
        if (offset > container.bin_length || length > container.bin_length - offset) {
            throw std::runtime_error("glTF bufferView exceeds the BIN chunk.");
        }
        views.push_back(BufferViewInfo{
            offset,
            length,
            unsigned_or(object, "byteStride", 0),
        });
    });
    return views;
}

[[maybe_unused]] std::vector<AccessorInfo>
gltf_accessors(const ts::JsonValue& document, const std::vector<BufferViewInfo>& views) {
    std::vector<AccessorInfo> accessors;
    const auto accessor_json = optional(document, "accessors");
    if (!accessor_json)
        return accessors;
    accessors.reserve(accessor_json->array_size());
    accessor_json->for_each_element([&](const ts::JsonValue& object) {
        // Packaging resolves every sparse accessor through the pin's own
        // preParse hook, so a packaged document carries none. This is the
        // BBLITE_ASSET_DIR defense: an unpackaged asset would otherwise read
        // its unpatched base values here, exactly as the pinned
        // resolveAccessor would without the hook.
        if (object.has_member("sparse")) {
            throw std::runtime_error("glTF accessor is sparse; this asset was not packaged by "
                                     "bblitec, which resolves sparse accessors at generation.");
        }
        const std::size_t buffer_view =
            unsigned_or(object, "bufferView", std::numeric_limits<std::size_t>::max());
        if (buffer_view != std::numeric_limits<std::size_t>::max() && buffer_view >= views.size()) {
            throw std::runtime_error("glTF accessor references an invalid bufferView.");
        }
        const ts::JsonValue type_value = required(object, "type");
        accessors.push_back(AccessorInfo{
            buffer_view,
            unsigned_or(object, "byteOffset", 0),
            unsigned_value(required(object, "count")),
            static_cast<std::uint32_t>(unsigned_value(required(object, "componentType"))),
            std::string(type_value.as_string_view()),
            bool_or(object, "normalized", false),
        });
    });
    return accessors;
}

/** A file's buffer views and accessors, validated against its BIN chunk. */
struct GltfTables {
    std::vector<BufferViewInfo> views;
    std::vector<AccessorInfo> accessors;
};

[[maybe_unused]] GltfTables gltf_tables(const ts::JsonValue& document,
                                        const upstream::ParsedGlbContainer& container) {
    auto views = gltf_buffer_views(document, container);
    auto accessors = gltf_accessors(document, views);
    return GltfTables{std::move(views), std::move(accessors)};
}

[[maybe_unused]] Vec2 read_packed_vec2(const std::uint8_t* base, std::size_t index) noexcept {
    float v[2];
    std::memcpy(v, base + index * sizeof(v), sizeof(v));
    return Vec2{v[0], v[1]};
}

[[maybe_unused]] Vec3 read_packed_vec3(const std::uint8_t* base, std::size_t index) noexcept {
    float v[3];
    std::memcpy(v, base + index * sizeof(v), sizeof(v));
    return Vec3{v[0], v[1], v[2]};
}

[[maybe_unused]] Vec4 read_packed_vec4(const std::uint8_t* base, std::size_t index) noexcept {
    float v[4];
    std::memcpy(v, base + index * sizeof(v), sizeof(v));
    return Vec4{v[0], v[1], v[2], v[3]};
}

[[maybe_unused]] std::array<std::uint16_t, 4> read_packed_joints_u8(const std::uint8_t* base,
                                                                    std::size_t index) noexcept {
    const std::uint8_t* p = base + index * 4u;
    return {p[0], p[1], p[2], p[3]};
}

[[maybe_unused]] std::array<std::uint16_t, 4> read_packed_joints_u16(const std::uint8_t* base,
                                                                     std::size_t index) noexcept {
    std::array<std::uint16_t, 4> v{};
    std::memcpy(v.data(), base + index * sizeof(v), sizeof(v));
    return v;
}

/** A primitive's streams, resolved in the loader's order. */
struct GltfPrimitiveStreams {
    const AccessorInfo* positions = nullptr;
    const AccessorInfo* normals = nullptr;
    bool flat_normal = false;
    const AccessorInfo* tangents = nullptr;
    const AccessorInfo* texcoords = nullptr;
    const AccessorInfo* texcoords1 = nullptr;
    const AccessorInfo* colors = nullptr;
    const AccessorInfo* joints = nullptr;
    const AccessorInfo* weights = nullptr;
    const AccessorInfo* joints1 = nullptr;
    const AccessorInfo* weights1 = nullptr;
    std::vector<const AccessorInfo*> morph_positions;
    std::vector<const AccessorInfo*> morph_normals;
    /** Absent, the primitive draws its vertices in order. */
    const AccessorInfo* indices = nullptr;
};

/** Whether the pin uploads the primitive's indices as a Uint32Array. */
[[maybe_unused]] bool gltf_u32_indices(const GltfPrimitiveStreams& streams) {
    return streams.indices ? streams.indices->component_type == 5125
                           : streams.positions->count > 0xffff;
}

[[maybe_unused]] GltfPrimitiveStreams
gltf_primitive_streams(const std::vector<AccessorInfo>& accessors, const ts::JsonValue& planned,
                       const ts::JsonValue& planned_geometry) {
    const ts::JsonValue attributes = required(planned_geometry, "attributes");
    const auto planned_skin = optional(planned, "skin");
    const auto planned_morph = optional(planned, "morph");
    GltfPrimitiveStreams streams;
    streams.positions = &accessors.at(unsigned_value(required(attributes, "POSITION")));
    streams.indices = &accessors.at(unsigned_value(required(planned_geometry, "indices")));
    // A primitive without NORMAL still packages one: the pin's
    // computeSmoothNormals output, which it uploads beside the
    // derivative flat normal its PBR fragment composes.
    streams.normals = &accessors.at(unsigned_value(required(attributes, "NORMAL")));
    streams.flat_normal = required(planned, "flatNormal").as_boolean();
    if (const auto tangents = optional(attributes, "TANGENT"))
        streams.tangents = &accessors.at(unsigned_value(*tangents));
    streams.texcoords = &accessors.at(unsigned_value(required(attributes, "TEXCOORD_0")));
    if (const auto texcoords1 = optional(attributes, "TEXCOORD_1"))
        streams.texcoords1 = &accessors.at(unsigned_value(*texcoords1));
    if (const auto colors = optional(attributes, "COLOR_0"))
        streams.colors = &accessors.at(unsigned_value(*colors));
    if (planned_skin) {
        const ts::JsonValue& skin_object = *planned_skin;
        streams.joints = &accessors.at(unsigned_value(required(skin_object, "joints")));
        streams.weights = &accessors.at(unsigned_value(required(skin_object, "weights")));
        const auto joints1 = optional(skin_object, "joints1");
        const auto weights1 = optional(skin_object, "weights1");
        if (static_cast<bool>(joints1) != static_cast<bool>(weights1))
            throw std::runtime_error("Invalid glTF second skin influence pair.");
        if (joints1 && weights1) {
            streams.joints1 = &accessors.at(unsigned_value(*joints1));
            streams.weights1 = &accessors.at(unsigned_value(*weights1));
        }
    }
    if (planned_morph) {
        const ts::JsonValue& morph = *planned_morph;
        required(morph, "positions").for_each_element([&](const ts::JsonValue& index) {
            streams.morph_positions.push_back(&accessors.at(unsigned_value(index)));
        });
        required(morph, "normals").for_each_element([&](const ts::JsonValue& index) {
            streams.morph_normals.push_back(&accessors.at(unsigned_value(index)));
        });
    }
    return streams;
}

/** A packaged placement accessor of a planned primitive: FLOAT storage of the expected shape. */
[[maybe_unused]] const AccessorInfo& gltf_setup_accessor(const std::vector<AccessorInfo>& accessors,
                                                         const ts::JsonValue& setup,
                                                         const char* name, const char* type,
                                                         std::size_t count) {
    const auto& value = accessors.at(unsigned_value(required(setup, name)));
    if (value.type != type || value.component_type != 5126 || value.count != count)
        throw std::runtime_error("Invalid glTF mesh placement storage.");
    return value;
}

/** The native transport of a prepared primitive's WebGPU topology. */
[[maybe_unused]] MeshTopology gltf_primitive_topology(std::string_view topology) {
    if (topology == "point-list")
        return MeshTopology::points;
    if (topology == "line-list")
        return MeshTopology::lines;
    if (topology == "line-strip")
        return MeshTopology::line_strip;
    if (topology != "triangle-list" && topology != "triangle-strip")
        throw std::runtime_error("Unsupported prepared glTF topology.");
    return MeshTopology::triangles;
}

/** The same transport in a loader that draws triangles alone. */
[[maybe_unused]] MeshTopology gltf_triangle_topology(std::string_view topology) {
    if (topology != "triangle-list")
        throw std::runtime_error("Only triangle-list glTF primitives are supported.");
    return MeshTopology::triangles;
}

} // namespace
} // namespace bbl::gltf_detail
