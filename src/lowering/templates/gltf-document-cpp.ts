import { compressedTextureFormat } from "../../compressed-texture-format.js";
import { gltfMaterialProjection } from "../gltf/material-projection.js";

/**
 * The stages that read a glTF document's own JSON and binary chunk, shared by
 * the packaged loader and the loader of bytes a program holds.
 */

/** The lowered pinned functions the document stages are built from. */
export interface GltfDocumentLoweredSegments {
    parserJson: string;
    /** The pinned accessor component normalizations. */
    accessorNormalization: string;
    /** Source-owned accessor width dispatch with typed native storage reads. */
    accessorShape: string;
    materialAssembly: string;
    materialTextures: string;
    materialProperties: string;
    /** The pinned factor-texture encoders. */
    factorBake: string;
}

export function gltfJsonReadersCpp(parserJson: string): string {
    return `using JsonArray = ts::JsonValue::Array;

/**
 * The object readers over a value read in place: a parsed document's object
 * is never materialized, and its member comes back by value. Name what they
 * return before taking a reference or a view into it.
 */
ts::JsonValue required(const ts::JsonValue& object, std::string_view key) {
    auto found = object.member(key);
    if (!found) throw std::runtime_error("glTF is missing '" + std::string(key) + "'.");
    return std::move(*found);
}

std::optional<ts::JsonValue> optional(const ts::JsonValue& object, std::string_view key) {
    return object.member(key);
}

${parserJson}

std::size_t unsigned_value(const ts::JsonValue& value) {
    const double number = value.as_number();
    if (number < 0.0 || std::floor(number) != number) throw std::runtime_error("Expected unsigned integer.");
    return static_cast<std::size_t>(number);
}

std::size_t unsigned_or(const ts::JsonValue& object, std::string_view key, std::size_t fallback) {
    const auto value = optional(object, key);
    return value ? unsigned_value(*value) : fallback;
}

bool bool_or(const ts::JsonValue& object, std::string_view key, bool fallback) {
    const auto value = optional(object, key);
    return value ? value->as_boolean() : fallback;
}

std::string string_or(const ts::JsonValue& object, std::string_view key, std::string fallback = {}) {
    const auto value = optional(object, key);
    if (value) return std::string(value->as_string_view());
    return fallback;
}

std::vector<double> double_array(const std::optional<ts::JsonValue>& value) {
    if (!value) return {};
    std::vector<double> result;
    result.reserve(value->array_size());
    value->for_each_element([&](const ts::JsonValue& element) { result.push_back(element.as_number()); });
    return result;
}

/**
 * The product prepare_gltf settled in \`prepared\`, taken once where
 * load_gltf uses it: a failed preparation raises its error here, in the
 * loader's order. One never prepared, or already taken, is computed here.
 */
template <typename Prepared, typename Compute>
auto take_prepared(Prepared* prepared, Compute compute) -> decltype(compute()) {
    if (prepared && *prepared) return prepared->take();
    return compute();
}

/** The product settled at \`index\` of \`prepared\`, as take_prepared takes it. */
template <typename Prepared, typename Compute>
auto take_prepared(std::vector<Prepared>* prepared, std::size_t index, Compute compute) -> decltype(compute()) {
    return take_prepared(prepared && index < prepared->size() ? &(*prepared)[index] : nullptr, compute);
}

/**
 * The product prepare_gltf settled in \`prepared\`, read non-destructively so
 * multiple consumers (such as materials/variants sharing an image) share its
 * backing storage without destroying the promise or recomputing.
 */
template <typename Prepared, typename Compute>
auto read_prepared(const Prepared* prepared, Compute compute) -> decltype(compute()) {
    if (prepared && *prepared) return prepared->get();
    return compute();
}

/** The product settled at \`index\` of \`prepared\`, as read_prepared reads it. */
template <typename Prepared, typename Compute>
auto read_prepared(const std::vector<Prepared>* prepared, std::size_t index, Compute compute) -> decltype(compute()) {
    return read_prepared(prepared && index < prepared->size() ? &(*prepared)[index] : nullptr, compute);
}`;
}

export const gltfAccessorTypesCpp = `struct BufferViewInfo {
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

using Matrix = std::array<float, 16>;`;

export function gltfAccessorReadersCpp(
    lowered: GltfDocumentLoweredSegments,
): string {
    return `${lowered.accessorShape}

template <typename T>
T read_value(const std::uint8_t* data) {
    T value{};
    std::memcpy(&value, data, sizeof(T));
    return value;
}

${lowered.accessorNormalization}

const std::uint8_t* accessor_component_address(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t element,
    std::size_t component) {
    const std::size_t component_bytes =
        component_size(accessor.component_type);
    const std::size_t components =
        component_count(accessor.type);
    if (element >= accessor.count || component >= components) {
        throw std::runtime_error(
            "glTF accessor element or component is out of range.");
    }
    if (accessor.buffer_view == std::numeric_limits<std::size_t>::max()) return nullptr;
    const BufferViewInfo& view = views.at(accessor.buffer_view);
    const std::size_t packed_stride =
        component_bytes * components;
    const std::size_t stride = view.stride != 0 ? view.stride : packed_stride;
    if (stride < packed_stride) {
        throw std::runtime_error(
            "glTF accessor stride is smaller than its element size.");
    }
    if (accessor.offset > view.length) {
        throw std::runtime_error(
            "glTF accessor offset exceeds its bufferView.");
    }
    const std::size_t available =
        view.length - accessor.offset;
    if (
        element >
        std::numeric_limits<std::size_t>::max() / stride) {
        throw std::runtime_error("glTF accessor offset overflows.");
    }
    const std::size_t element_offset = element * stride;
    const std::size_t component_offset =
        component * component_bytes;
    if (
        element_offset > available ||
        component_offset > available - element_offset ||
        component_bytes >
            available - element_offset - component_offset) {
        throw std::runtime_error(
            "glTF accessor exceeds its bufferView.");
    }
    if (container.bin_offset > buffer.byte_length() || container.bin_length > buffer.byte_length() - container.bin_offset ||
        view.offset > container.bin_length || view.length > container.bin_length - view.offset) {
        throw std::runtime_error("glTF bufferView exceeds its buffer.");
    }
    return buffer.data() + container.bin_offset + view.offset + accessor.offset + element_offset + component_offset;
}

double read_accessor_component(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t element,
    std::size_t component,
    bool normalized) {
    const auto* data = accessor_component_address(buffer, container, views, accessor, element, component);
    if (!data) return 0.0;
    if (accessor.component_type == 5126 && !normalized)
        return static_cast<double>(read_value<float>(data));
    return accessor.component_type == 5125
        ? static_cast<double>(read_value<std::uint32_t>(data))
        : read_quantized_component(data, 0, accessor.component_type, normalized);
}

float read_component(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t element,
    std::size_t component) {
    return static_cast<float>(read_accessor_component(buffer, container, views, accessor, element, component, accessor.normalized));
}

std::uint32_t read_index(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t element) {
    return js::to_uint32(read_accessor_component(buffer, container, views, accessor, element, 0, false));
}

/**
 * Prevalidate a tightly-packed accessor over count elements, each the given
 * number of components in packed_stride bytes, so
 * decode_planned_primitive() and skin/animation readers can read elements
 * directly without per-component bounds checks or type switches. Returns
 * nullptr on any non-fast-path or out-of-range case so the caller falls back
 * to read_component() (which preserves exact error messages and
 * null-bufferView zero semantics). The wrappers below check the component
 * type each one reads.
 */
const std::uint8_t* fast_packed_stream(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t components,
    std::size_t packed_stride,
    std::size_t count) {
    if (count == 0) return nullptr;
    if (accessor.buffer_view == std::numeric_limits<std::size_t>::max()) return nullptr;
    if (accessor.count < count) return nullptr;
    if (component_count(accessor.type) != components) return nullptr;
    if (accessor.buffer_view >= views.size()) return nullptr;
    const BufferViewInfo& view = views[accessor.buffer_view];
    if (view.stride != 0 && view.stride != packed_stride) return nullptr;
    if (accessor.offset > view.length) return nullptr;
    const std::size_t available = view.length - accessor.offset;
    if (count > std::numeric_limits<std::size_t>::max() / packed_stride) return nullptr;
    if (count * packed_stride > available) return nullptr;
    if (container.bin_offset > buffer.byte_length() ||
        container.bin_length > buffer.byte_length() - container.bin_offset ||
        view.offset > container.bin_length ||
        view.length > container.bin_length - view.offset) {
        return nullptr;
    }
    return buffer.data() + container.bin_offset + view.offset + accessor.offset;
}

const std::uint8_t* fast_packed_float_stream(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t expected_components,
    std::size_t count) {
    if (accessor.component_type != 5126 || accessor.normalized) return nullptr;
    return fast_packed_stream(buffer, container, views, accessor, expected_components, expected_components * sizeof(float), count);
}`;
}

export function gltfImageDataCpp(compressedImages: boolean): string {
    return `TextureData image_data(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const ts::JsonValue& image,
    bool allow_zero_copy = false) {
    TextureData result;
    const BufferViewInfo& view = views.at(
        unsigned_value(required(image, "bufferView")));
    if (container.bin_offset > buffer.byte_length() ||
        view.offset > buffer.byte_length() - container.bin_offset ||
        view.length > buffer.byte_length() - container.bin_offset - view.offset) {
        throw std::runtime_error(
            "glTF image exceeds BIN chunk.");
    }
    const std::size_t start =
        container.bin_offset + view.offset;
    const std::uint8_t* slice_ptr = buffer.data() + start;
    const std::string mime_type =
        string_or(image, "mimeType");${
            compressedImages
                ? `
    // The pin's transcoded blocks and parsed mip list, packaged together.
    // KTX2 invertY is a texture-object property, not an upload flip.
    if (mime_type == "${compressedTextureFormat.mimeType}") {
        if (allow_zero_copy) {
            if (auto owner = buffer.shared_owner()) {
                result.compressed = upstream::read_compressed_texture(
                    std::move(owner),
                    std::span<const std::uint8_t>(slice_ptr, view.length));
                result.uv_invert_y = true;
                return result;
            }
        }
        result.compressed = upstream::read_compressed_texture(
            std::vector<std::uint8_t>(slice_ptr, slice_ptr + view.length));
        result.uv_invert_y = true;
        return result;
    }`
                : ""
        }
    // The codec set the build links is decided by scanning these same
    // materialized assets, so a media type listed here is always one the
    // executable can decode: an asset carrying WebP is what put the WebP
    // codec in BBLITE_IMAGE_CODECS in the first place.
    if (
        mime_type != "image/png" &&
        mime_type != "image/jpeg" &&
        mime_type != "image/webp") {
        throw std::runtime_error(
            "Only embedded PNG, JPEG and WebP glTF images are supported: " +
            mime_type + ".");
    }
    if (allow_zero_copy) {
        if (auto owner = buffer.shared_owner()) {
            result.bytes = SharedTextureBytes::slice(std::move(owner), slice_ptr, view.length);
            return result;
        }
    }
    result.bytes.assign(slice_ptr, slice_ptr + view.length);
    return result;
}

TextureData image_data(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& images,
    std::size_t image_index,
    bool allow_zero_copy = false) {
    return image_data(buffer, container, views, images.at(image_index), allow_zero_copy);
}

std::optional<ts::JsonValue> texture_transform_value(
    const std::optional<ts::JsonValue>& texture_info) {
    if (!texture_info) return std::nullopt;
    const auto extensions_value = optional(*texture_info, "extensions");
    if (!extensions_value) return std::nullopt;
    return optional(*extensions_value, "KHR_texture_transform");
}`;
}

export function gltfMaterialStagesCpp(
    lowered: GltfDocumentLoweredSegments,
    animationPointerMaterials: boolean,
): string {
    return `${lowered.factorBake}

${lowered.materialAssembly}
${lowered.materialTextures}

${lowered.materialProperties}
${gltfMaterialProjection(animationPointerMaterials)}`;
}

export const gltfTablesCpp = `std::vector<BufferViewInfo> gltf_buffer_views(
    const ts::JsonValue& document,
    const upstream::ParsedGlbContainer& container) {
    std::vector<BufferViewInfo> views;
    const auto view_json = optional(document, "bufferViews");
    if (!view_json) return views;
    views.reserve(view_json->array_size());
    view_json->for_each_element([&](const ts::JsonValue& object) {
        const std::size_t offset =
            unsigned_or(object, "byteOffset", 0);
        const std::size_t length =
            unsigned_value(required(object, "byteLength"));
        if (
            offset > container.bin_length ||
            length > container.bin_length - offset) {
            throw std::runtime_error(
                "glTF bufferView exceeds the BIN chunk.");
        }
        views.push_back(BufferViewInfo{
            offset,
            length,
            unsigned_or(object, "byteStride", 0),
        });
    });
    return views;
}

std::vector<AccessorInfo> gltf_accessors(
    const ts::JsonValue& document,
    const std::vector<BufferViewInfo>& views) {
    std::vector<AccessorInfo> accessors;
    const auto accessor_json = optional(document, "accessors");
    if (!accessor_json) return accessors;
    accessors.reserve(accessor_json->array_size());
    accessor_json->for_each_element([&](const ts::JsonValue& object) {
        // Packaging resolves every sparse accessor through the pin's own
        // preParse hook, so a packaged document carries none. This is the
        // BBLITE_ASSET_DIR defense: an unpackaged asset would otherwise read
        // its unpatched base values here, exactly as the pinned
        // resolveAccessor would without the hook.
        if (object.has_member("sparse")) {
            throw std::runtime_error(
                "glTF accessor is sparse; this asset was not packaged by "
                "bblitec, which resolves sparse accessors at generation.");
        }
        const std::size_t buffer_view =
            unsigned_or(object, "bufferView", std::numeric_limits<std::size_t>::max());
        if (buffer_view != std::numeric_limits<std::size_t>::max() && buffer_view >= views.size()) {
            throw std::runtime_error(
                "glTF accessor references an invalid bufferView.");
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

GltfTables gltf_tables(
    const ts::JsonValue& document,
    const upstream::ParsedGlbContainer& container) {
    auto views = gltf_buffer_views(document, container);
    auto accessors = gltf_accessors(document, views);
    return GltfTables{std::move(views), std::move(accessors)};
}`;

export function gltfPrimitiveDecodeCpp(nonTrianglePrimitives: boolean): string {
    return `const std::uint8_t* fast_packed_joints_stream(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t expected_component_bytes,
    std::size_t count) {
    const std::uint32_t expected_type = expected_component_bytes == 1 ? 5121u : 5123u;
    if (accessor.component_type != expected_type || accessor.normalized) return nullptr;
    return fast_packed_stream(buffer, container, views, accessor, 4, 4u * expected_component_bytes, count);
}

const std::uint8_t* fast_packed_index_stream(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t expected_component_bytes) {
    return fast_packed_stream(buffer, container, views, accessor, 1, expected_component_bytes, accessor.count);
}

inline Vec2 read_packed_vec2(const std::uint8_t* base, std::size_t index) noexcept {
    float v[2];
    std::memcpy(v, base + index * sizeof(v), sizeof(v));
    return Vec2{v[0], v[1]};
}

inline Vec3 read_packed_vec3(const std::uint8_t* base, std::size_t index) noexcept {
    float v[3];
    std::memcpy(v, base + index * sizeof(v), sizeof(v));
    return Vec3{v[0], v[1], v[2]};
}

inline Vec4 read_packed_vec4(const std::uint8_t* base, std::size_t index) noexcept {
    float v[4];
    std::memcpy(v, base + index * sizeof(v), sizeof(v));
    return Vec4{v[0], v[1], v[2], v[3]};
}

inline std::array<std::uint16_t, 4> read_packed_joints_u8(const std::uint8_t* base, std::size_t index) noexcept {
    const std::uint8_t* p = base + index * 4u;
    return {p[0], p[1], p[2], p[3]};
}

inline std::array<std::uint16_t, 4> read_packed_joints_u16(const std::uint8_t* base, std::size_t index) noexcept {
    std::array<std::uint16_t, 4> v{};
    std::memcpy(v.data(), base + index * sizeof(v), sizeof(v));
    return v;
}

${
    nonTrianglePrimitives
        ? `/** The native transport of a prepared primitive's WebGPU topology. */
MeshTopology gltf_primitive_topology(std::string_view topology) {
    if (topology == "point-list") return MeshTopology::points;
    if (topology == "line-list") return MeshTopology::lines;
    if (topology == "line-strip") return MeshTopology::line_strip;
    if (topology != "triangle-list" && topology != "triangle-strip")
        throw std::runtime_error("Unsupported prepared glTF topology.");
    return MeshTopology::triangles;
}`
        : `/** The native transport of a prepared primitive's WebGPU topology. */
MeshTopology gltf_primitive_topology(std::string_view topology) {
    if (topology != "triangle-list")
        throw std::runtime_error("Only triangle-list glTF primitives are supported.");
    return MeshTopology::triangles;
}`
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
bool gltf_u32_indices(const GltfPrimitiveStreams& streams) {
    return streams.indices ? streams.indices->component_type == 5125 : streams.positions->count > 0xffff;
}

/**
 * The CPU geometry of \`streams\` in its source winding: the vertex, morph-target
 * and index streams, validated. An absent stream keeps the zeros the pin uploads
 * in its place, and a three-component colour an alpha of one.
 */
ModelGeometry decode_gltf_primitive(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const GltfPrimitiveStreams& streams,
    std::string_view topology) {
    const AccessorInfo& positions = *streams.positions;
    const AccessorInfo& normals = *streams.normals;
    const AccessorInfo* texcoords = streams.texcoords;
    const AccessorInfo* tangents = streams.tangents;
    const AccessorInfo* texcoords1 = streams.texcoords1;
    const AccessorInfo* colors = streams.colors;
    const AccessorInfo* joints = streams.joints;
    const AccessorInfo* weights = streams.weights;
    const AccessorInfo* joints1 = streams.joints1;
    const AccessorInfo* weights1 = streams.weights1;
    const auto& morph_positions = streams.morph_positions;
    const auto& morph_normals = streams.morph_normals;
    const bool flat_normal = streams.flat_normal;
    const bool opaque_colors = colors && component_count(colors->type) < 4;
    ModelGeometry geometry;
    geometry.topology = gltf_primitive_topology(topology);
    const std::size_t vertex_count = positions.count;
    geometry.vertices.resize(vertex_count);
    const std::uint8_t* pos_ptr = fast_packed_float_stream(buffer, container, views, positions, 3, vertex_count);
    const std::uint8_t* norm_ptr = fast_packed_float_stream(buffer, container, views, normals, 3, vertex_count);
    const std::uint8_t* tan_ptr = tangents ? fast_packed_float_stream(buffer, container, views, *tangents, 4, vertex_count) : nullptr;
    const std::uint8_t* uv_ptr = texcoords ? fast_packed_float_stream(buffer, container, views, *texcoords, 2, vertex_count) : nullptr;
    const std::uint8_t* uv2_ptr = texcoords1 ? fast_packed_float_stream(buffer, container, views, *texcoords1, 2, vertex_count) : nullptr;
    const std::uint8_t* col_ptr = colors ? fast_packed_float_stream(buffer, container, views, *colors, 4, vertex_count) : nullptr;
    const std::uint8_t* j0_u8_ptr = (joints && weights) ? fast_packed_joints_stream(buffer, container, views, *joints, 1, vertex_count) : nullptr;
    const std::uint8_t* j0_u16_ptr = (joints && weights && !j0_u8_ptr) ? fast_packed_joints_stream(buffer, container, views, *joints, 2, vertex_count) : nullptr;
    const std::uint8_t* w0_ptr = (joints && weights) ? fast_packed_float_stream(buffer, container, views, *weights, 4, vertex_count) : nullptr;
    const std::uint8_t* j1_u8_ptr = (joints1 && weights1) ? fast_packed_joints_stream(buffer, container, views, *joints1, 1, vertex_count) : nullptr;
    const std::uint8_t* j1_u16_ptr = (joints1 && weights1 && !j1_u8_ptr) ? fast_packed_joints_stream(buffer, container, views, *joints1, 2, vertex_count) : nullptr;
    const std::uint8_t* w1_ptr = (joints1 && weights1) ? fast_packed_float_stream(buffer, container, views, *weights1, 4, vertex_count) : nullptr;
    for (std::size_t index = 0; index < vertex_count; ++index) {
        ModelVertex& vertex = geometry.vertices[index];
        vertex.position = pos_ptr
            ? read_packed_vec3(pos_ptr, index)
            : Vec3{
                read_component(buffer, container, views, positions, index, 0),
                read_component(buffer, container, views, positions, index, 1),
                read_component(buffer, container, views, positions, index, 2),
            };
        vertex.normal = norm_ptr
            ? read_packed_vec3(norm_ptr, index)
            : Vec3{
                read_component(buffer, container, views, normals, index, 0),
                read_component(buffer, container, views, normals, index, 1),
                read_component(buffer, container, views, normals, index, 2),
            };
        if (tangents) {
            vertex.tangent = tan_ptr
                ? read_packed_vec4(tan_ptr, index)
                : Vec4{
                    read_component(buffer, container, views, *tangents, index, 0),
                    read_component(buffer, container, views, *tangents, index, 1),
                    read_component(buffer, container, views, *tangents, index, 2),
                    read_component(buffer, container, views, *tangents, index, 3),
                };
        }
        if (texcoords) {
            vertex.uv = uv_ptr
                ? read_packed_vec2(uv_ptr, index)
                : Vec2{
                    read_component(buffer, container, views, *texcoords, index, 0),
                    read_component(buffer, container, views, *texcoords, index, 1),
                };
        }
        if (texcoords1) {
            vertex.uv2 = uv2_ptr
                ? read_packed_vec2(uv2_ptr, index)
                : Vec2{
                    read_component(buffer, container, views, *texcoords1, index, 0),
                    read_component(buffer, container, views, *texcoords1, index, 1),
                };
        }
        if (colors) {
            vertex.color = col_ptr
                ? read_packed_vec4(col_ptr, index)
                : Vec4{
                    read_component(buffer, container, views, *colors, index, 0),
                    read_component(buffer, container, views, *colors, index, 1),
                    read_component(buffer, container, views, *colors, index, 2),
                    opaque_colors ? 1.0f : read_component(buffer, container, views, *colors, index, 3),
                };
        }
        if (joints && weights) {
            if (j0_u8_ptr) {
                vertex.joints = read_packed_joints_u8(j0_u8_ptr, index);
            } else if (j0_u16_ptr) {
                vertex.joints = read_packed_joints_u16(j0_u16_ptr, index);
            } else {
                for (std::size_t component = 0; component < 4; ++component) {
                    vertex.joints[component] =
                        static_cast<std::uint16_t>(
                            read_component(
                                buffer,
                                container,
                                views,
                                *joints,
                                index,
                                component));
                }
            }
            vertex.weights = w0_ptr
                ? read_packed_vec4(w0_ptr, index)
                : Vec4{
                    read_component(buffer, container, views, *weights, index, 0),
                    read_component(buffer, container, views, *weights, index, 1),
                    read_component(buffer, container, views, *weights, index, 2),
                    read_component(buffer, container, views, *weights, index, 3),
                };
        }
        if (joints1 && weights1) {
            if (j1_u8_ptr) {
                vertex.joints1 = read_packed_joints_u8(j1_u8_ptr, index);
            } else if (j1_u16_ptr) {
                vertex.joints1 = read_packed_joints_u16(j1_u16_ptr, index);
            } else {
                for (std::size_t component = 0; component < 4; ++component) {
                    vertex.joints1[component] =
                        static_cast<std::uint16_t>(
                            read_component(
                                buffer,
                                container,
                                views,
                                *joints1,
                                index,
                                component));
                }
            }
            vertex.weights1 = w1_ptr
                ? read_packed_vec4(w1_ptr, index)
                : Vec4{
                    read_component(buffer, container, views, *weights1, index, 0),
                    read_component(buffer, container, views, *weights1, index, 1),
                    read_component(buffer, container, views, *weights1, index, 2),
                    read_component(buffer, container, views, *weights1, index, 3),
                };
        }
    }
    for (std::size_t target = 0; target < morph_positions.size(); ++target) {
        auto& position_deltas = geometry.morph_positions.emplace_back(vertex_count);
        auto& normal_deltas = geometry.morph_normals.emplace_back(vertex_count);
        const std::uint8_t* mp_ptr = morph_positions[target] ? fast_packed_float_stream(buffer, container, views, *morph_positions[target], 3, vertex_count) : nullptr;
        const std::uint8_t* mn_ptr = morph_normals[target] ? fast_packed_float_stream(buffer, container, views, *morph_normals[target], 3, vertex_count) : nullptr;
        for (std::size_t index = 0; index < vertex_count; ++index) {
            if (morph_positions[target]) position_deltas[index] = mp_ptr
                ? read_packed_vec3(mp_ptr, index)
                : Vec3{
                    read_component(buffer, container, views, *morph_positions[target], index, 0),
                    read_component(buffer, container, views, *morph_positions[target], index, 1),
                    read_component(buffer, container, views, *morph_positions[target], index, 2),
                };
            if (morph_normals[target]) normal_deltas[index] = mn_ptr
                ? read_packed_vec3(mn_ptr, index)
                : Vec3{
                    read_component(buffer, container, views, *morph_normals[target], index, 0),
                    read_component(buffer, container, views, *morph_normals[target], index, 1),
                    read_component(buffer, container, views, *morph_normals[target], index, 2),
                };
        }
    }
    if (!streams.indices) {
        geometry.indices.resize(vertex_count);
        for (std::size_t index = 0; index < vertex_count; ++index)
            geometry.indices[index] = static_cast<std::uint32_t>(index);
    } else {
        const AccessorInfo& indices = *streams.indices;
        geometry.indices.resize(indices.count);
        if (indices.component_type == 5125) {
            if (const std::uint8_t* idx_ptr = fast_packed_index_stream(buffer, container, views, indices, sizeof(std::uint32_t))) {
                std::memcpy(geometry.indices.data(), idx_ptr, indices.count * sizeof(std::uint32_t));
            } else {
                for (std::size_t index = 0; index < indices.count; ++index)
                    geometry.indices[index] = read_index(buffer, container, views, indices, index);
            }
        } else if (indices.component_type == 5123) {
            if (const std::uint8_t* idx_ptr = fast_packed_index_stream(buffer, container, views, indices, sizeof(std::uint16_t))) {
                for (std::size_t index = 0; index < indices.count; ++index) {
                    std::uint16_t value = 0;
                    std::memcpy(&value, idx_ptr + index * sizeof(std::uint16_t), sizeof(std::uint16_t));
                    geometry.indices[index] = value;
                }
            } else {
                for (std::size_t index = 0; index < indices.count; ++index)
                    geometry.indices[index] = read_index(buffer, container, views, indices, index);
            }
        } else {
            for (std::size_t index = 0; index < indices.count; ++index) {
                geometry.indices[index] = read_index(buffer, container, views, indices, index);
            }
        }
    }${
        nonTrianglePrimitives
            ? `
    if (topology == "triangle-strip") {
        // Walk the strip into the triangle list it stands for:
        // primitive i is (i, i+1, i+2) with odd i swapped, the
        // expansion every WebGPU/Vulkan/D3D rasterizer performs, so
        // the triangles, their winding, and their order all match
        // what the pinned engine submits as a strip. glTF forbids an
        // index equal to the component type's maximum precisely so
        // clients need not handle primitive restart, which makes the
        // run contiguous. The expansion happens here rather than at
        // the pipeline because the flat-normal path below bakes one
        // normal per face, and a face normal needs each triangle to
        // own its vertices.
        std::vector<std::uint32_t> expanded;
        if (geometry.indices.size() >= 3) {
            expanded.reserve((geometry.indices.size() - 2) * 3);
            for (
                std::size_t index = 0;
                index + 2 < geometry.indices.size();
                ++index) {
                const bool even = index % 2 == 0;
                expanded.push_back(
                    geometry.indices[even ? index : index + 1]);
                expanded.push_back(
                    geometry.indices[even ? index + 1 : index]);
                expanded.push_back(geometry.indices[index + 2]);
            }
        }
        geometry.indices = std::move(expanded);
    }`
            : ""
    }
    if (
        geometry.topology == MeshTopology::triangles &&
        geometry.indices.size() % 3 != 0) {
        throw std::runtime_error("Triangle-list glTF indices must be divisible by three.");
    }
    if (
        geometry.topology == MeshTopology::lines &&
        geometry.indices.size() % 2 != 0) {
        throw std::runtime_error(
            "Line-list glTF indices must be divisible by two.");
    }
    for (const std::uint32_t index : geometry.indices) {
        if (index >= geometry.vertices.size()) {
            throw std::runtime_error(
                "glTF primitive index exceeds its vertex count.");
        }
    }
    // The pin's flat normal for a primitive without NORMAL -- its PBR fragment's
    // normalize(cross(dpdx(worldPos), dpdy(worldPos))) -- needs a
    // fragment quad with area to differentiate over, which a
    // one-pixel line and a point do not give it. So a non-triangle
    // primitive with no NORMAL is refused rather than shaded from a
    // derivative both backends would evaluate at zero.
    if (
        geometry.topology != MeshTopology::triangles &&
        flat_normal) {
        throw std::runtime_error(
            "A glTF point or line primitive with no NORMAL "
            "accessor reaches the pinned flat-normal path, whose "
            "screen-space derivative has no area to read.");
    }
    geometry.has_tangents = tangents != nullptr;
    geometry.has_uvs = true;
    geometry.gltf_flat_normals = flat_normal;
    geometry.gltf_uv2s = texcoords1 != nullptr;
    geometry.has_vertex_colors = colors != nullptr;
    return geometry;
}`;
}

export const gltfBitmapDecodeCpp = `/** A document image's bitmap for Canvas2D composition, as createImageBitmap decodes it. */
pal::DecodedImage decode_gltf_bitmap(const TextureData& texture) {
    if (!texture.compressed.mips.empty()) throw std::runtime_error("Canvas2D composition of compressed glTF images is unsupported.");
    if (texture.rgba_width && texture.rgba_height) {
        return pal::DecodedImage{
            static_cast<int>(texture.rgba_width),
            static_cast<int>(texture.rgba_height),
            std::vector<std::uint8_t>(texture.bytes.begin(), texture.bytes.end())};
    }
    return pal::decode_image(std::span<const std::uint8_t>{texture.bytes.data(), texture.bytes.size()});
}`;

export function gltfMaterialStagingCpp(animationPointer: boolean): string {
    return `/** The materials a load builds, as the pin's caches collapse them. */
struct GltfMaterialSelection {
    /** Each core material's document index; the maximum is the pin's default material. */
    std::vector<std::size_t> cores;
    /** Each built material's core slot. */
    std::vector<std::size_t> materials;
    /** The document materials whose base colour an animation pointer writes. */
    std::set<std::size_t> base_color_definitions;
    /** The document reached the pin's base-colour pointer module. */
    bool base_color_module = false;
};

/**
 * Build the selected MaterialRecords, off the realm thread where the caller is.
 * All temporary js::Map / GltfTextureCache state stays strictly local to this
 * function and is destroyed on the same worker thread before returning, so no
 * thread-local GC nodes ever cross threads.
 */
void stage_gltf_materials(
    GltfPreparedMaterials& prepared,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& image_json,
    const JsonArray& texture_json,
    const JsonArray& sampler_json,
    const JsonArray& material_json,
    const GltfMaterialSelection& selection,
    const std::vector<GltfLoadPromise<GltfCoreMaterial>>* preassembled_materials = nullptr) {
    const GltfPbrValue document_value{container.json};
    const auto material_features = gltf_pbr_material_features(document_value);
    const bool material_texture_wrap = gltf_pbr_has_texture_wrap(document_value);
    const bool extended_material = gltf_pbr_needs_extended(document_value, GltfPbrValue{material_texture_wrap}, GltfPbrValue{false}).truthy();
    const bool sampled_material = gltf_pbr_needs_sampler(document_value).truthy();
    GltfMaterialImageCache material_image_cache;
    GltfTextureCache material_texture_cache;
    GltfSamplerContext material_sampler_context(texture_json, sampler_json);
    const auto resolve_material_image = [&](std::size_t index) { return gltf_document_image(image_json, index); };
    const auto extension_image_fetcher = make_gltf_extension_image_fetcher(texture_json, resolve_material_image);
    std::vector<GltfCoreMaterial> core_materials;
    core_materials.reserve(selection.cores.size());
    for (const std::size_t source_index : selection.cores) {
        if (preassembled_materials && source_index < preassembled_materials->size()) {
            core_materials.push_back((*preassembled_materials)[source_index].get());
        } else {
            core_materials.push_back(assemble_gltf_material(material_json, texture_json, source_index, material_image_cache, resolve_material_image));
        }
    }
    prepared.staged_materials.clear();
    prepared.staged_materials.reserve(selection.materials.size());
    prepared.scene_hooks.clear();
    struct PbrSceneHookCaptureScope {
        PbrSceneHookRegistry& registry;
        std::vector<PbrSceneHook>* previous;
        PbrSceneHookCaptureScope(PbrSceneHookRegistry& target, std::vector<PbrSceneHook>* out)
            : registry(target), previous(target.capture) {
            registry.capture = out;
        }
        ~PbrSceneHookCaptureScope() { registry.capture = previous; }
    };
    const PbrSceneHookCaptureScope capture_scene_hooks(
        js::realm_scratch<PbrSceneHookRegistry>(), &prepared.scene_hooks);
    for (const std::size_t core_slot : selection.materials) {
        prepared.staged_materials.push_back(GltfLoadPromise<GltfPreparedMaterial>::settle([&] {
            GltfPreparedMaterial entry;
            const auto& material = core_materials.at(core_slot);
            entry.source_material_index = material._rawMatDef ? selection.cores.at(core_slot) : material_json.size();
            entry.record = build_gltf_material(material, buffer, container, views,
                image_json, texture_json, sampler_json, extension_image_fetcher,
                selection.base_color_definitions.contains(entry.source_material_index),
                material_features, extended_material, material_texture_wrap, sampled_material, &material_texture_cache, &material_sampler_context,
                decode_gltf_bitmap, false, ${animationPointer ? "&entry.source_properties" : "nullptr"}, selection.base_color_module, &prepared);
            return entry;
        }));
    }
}`;
}
