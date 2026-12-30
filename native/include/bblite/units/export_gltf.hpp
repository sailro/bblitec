#pragma once

/** The buffers, node keys and texture slots a GLB export writes from. */

#include <bblite/pal_image.hpp>
#include <bblite/pal_texture_texels.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <nlohmann/json.hpp>
#include <bblite/pinned_records.hpp>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>
#include <limits>
#include <string_view>

namespace bbl::export_gltf_detail {

struct MaterialLayer {
    const char* extension;
    bool (*enabled)(const MaterialRecord&);
};

inline bool has_diffuse_transmission(const MaterialRecord& m) {
    return m.has_subsurface && m.subsurface_minimum_thickness == 0.0f &&
           m.subsurface_maximum_thickness == 0.0f;
}

inline constexpr std::uint32_t kArrayBuffer = 34962u;

inline constexpr std::uint32_t kElementArrayBuffer = 34963u;

inline constexpr std::uint32_t kComponentUnsignedShort = 5123u;

inline constexpr std::uint32_t kComponentUnsignedInt = 5125u;

inline constexpr std::uint32_t kComponentFloat = 5126u;

inline constexpr std::uint32_t kGlbMagic = 0x46546C67u;

inline constexpr std::uint32_t kGlbVersion = 2u;

inline constexpr std::uint32_t kChunkJson = 0x4E4F534Au;

inline constexpr std::uint32_t kChunkBin = 0x004E4942u;

using json = nlohmann::json;

/** Content the pin writes to the file and this exporter does not. */
[[noreturn]] inline void refuse_export(const std::string& content) {
    throw std::runtime_error("exportSceneAsGlb does not support " + content + ".");
}

struct NodeKey {
    bool is_mesh = false;
    std::uint32_t index = invalid_handle;
    bool operator==(const NodeKey& other) const = default;
};

struct NodeKeyHash {
    std::size_t operator()(const NodeKey& key) const noexcept {
        return (static_cast<std::size_t>(key.index) << 1u) | (key.is_mesh ? 1u : 0u);
    }
};

inline std::array<double, 3> xyz(const auto& value) {
    return {static_cast<double>(value.x), static_cast<double>(value.y),
            static_cast<double>(value.z)};
}

/** A record's `rotationQuaternion`. */
inline std::array<double, 4> node_quaternion(const auto& node) {
    const Vec4d quaternion = upstream::rotation_quaternion_of(node);
    return {quaternion.x, quaternion.y, quaternion.z, quaternion.w};
}

inline std::uint32_t fnv1a_32(const std::vector<std::uint8_t>& bytes) {
    std::uint32_t h = 2166136261u;
    for (const std::uint8_t b : bytes) {
        h ^= static_cast<std::uint32_t>(b);
        h *= 16777619u;
    }
    return h;
}

struct ExportBuffers {
    std::vector<std::vector<std::uint8_t>> payloads;
    json buffer_views = json::array();
    json accessors = json::array();

    std::size_t add_buffer_view(const void* data, std::size_t byte_length,
                                std::optional<std::uint32_t> target = std::nullopt) {
        const auto* bytes = static_cast<const std::uint8_t*>(data);
        payloads.emplace_back(bytes, bytes + byte_length);
        json bv = {{"buffer", 0}, {"byteLength", byte_length}};
        if (target)
            bv["target"] = *target;
        buffer_views.push_back(std::move(bv));
        return buffer_views.size() - 1;
    }

    // export-buffers.ts#finalize: views by descending alignment need, stably,
    // concatenated with no padding.
    std::vector<std::uint8_t> finalize() {
        std::vector<std::uint8_t> out;
        for (const std::size_t alignment : {4u, 2u, 1u}) {
            for (std::size_t view = 0; view < payloads.size(); ++view) {
                const auto& bytes = payloads[view];
                const std::size_t need = bytes.size() % 4 == 0   ? 4u
                                         : bytes.size() % 2 == 0 ? 2u
                                                                 : 1u;
                if (need != alignment)
                    continue;
                if (!out.empty())
                    buffer_views[view]["byteOffset"] = out.size();
                out.insert(out.end(), bytes.begin(), bytes.end());
            }
        }
        payloads.clear();
        return out;
    }

    std::size_t add_accessor(std::size_t buffer_view, std::uint32_t component_type,
                             std::size_t count, const char* type,
                             const std::vector<double>* min_vals = nullptr,
                             const std::vector<double>* max_vals = nullptr) {
        json acc = {
            {"bufferView", buffer_view},
            {"componentType", component_type},
            {"count", count},
            {"type", type},
        };
        if (min_vals && !min_vals->empty())
            acc["min"] = *min_vals;
        if (max_vals && !max_vals->empty())
            acc["max"] = *max_vals;
        const std::size_t index = accessors.size();
        accessors.push_back(std::move(acc));
        return index;
    }
};

struct TextureSlotTransform {
    std::array<double, 2> offset{0.0, 0.0};
    std::array<double, 2> scale{1.0, 1.0};
    double rotation = 0.0;
};

struct TextureSlotMapping {
    std::uint32_t tex_coord = 0;
    std::optional<TextureSlotTransform> transform;
    bool reversed_rows = false;
    std::uint8_t invert_channels = 0; // 0 none, 1 r, 2 rg
    std::uint8_t color_decode = 0;    // 0 none, 1 linear, 2 gamma
    bool srgb_data = false;
};

struct PendingImage {
    int width = 0;
    int height = 0;
    std::vector<std::uint8_t> rgba;
};

/** The RGBA texels of a texture slot that holds one. */
inline pal::DecodedImage read_texture_pixels(const TextureData& tex) {
    if (!tex.gpu_source && !tex.render_source && !tex.float_texels && !tex.bytes.empty()) {
        pal::DecodedImage img;
        if (tex.rgba_width > 0 && tex.rgba_height > 0) {
            img.width = static_cast<int>(tex.rgba_width);
            img.height = static_cast<int>(tex.rgba_height);
            img.rgba.assign(tex.bytes.begin(), tex.bytes.end());
            pal::orient_image(img, tex.invert_y, tex.premultiply_alpha);
            return img;
        }
        const pal::SharedImage shared = pal::shared_texture_texels(tex);
        if (shared.rgba && shared.width > 0 && shared.height > 0) {
            img.width = shared.width;
            img.height = shared.height;
            img.rgba = *shared.rgba;
            return img;
        }
    }
    refuse_export(
        "a texture whose texels are only on the GPU (a render target, compressed or floating-point texture)");
}

inline std::optional<TextureSlotTransform> texture_transform_of(const TextureUvTransform& t) {
    if (t.u_offset == 0.0 && t.v_offset == 0.0 && t.u_scale == 1.0 && t.v_scale == 1.0 &&
        t.u_ang == 0.0)
        return std::nullopt;
    return TextureSlotTransform{{t.u_offset, t.v_offset}, {t.u_scale, t.v_scale}, t.u_ang};
}

inline std::optional<TextureSlotTransform> slot_transform_of(const TextureTransform& t) {
    if (t.u_offset == 0.0f && t.v_offset == 0.0f && t.u_scale == 1.0f && t.v_scale == 1.0f &&
        t.rotation == 0.0f)
        return std::nullopt;
    return TextureSlotTransform{{static_cast<double>(t.u_offset), static_cast<double>(t.v_offset)},
                                {static_cast<double>(t.u_scale), static_cast<double>(t.v_scale)},
                                static_cast<double>(t.rotation)};
}

/**
 * A PBR slot's texture: its image, or the 1x1 texel a solid or factor-baked
 * texture left in the slot's fallback. A white texel is also what an empty
 * slot holds, and both leave the factors as they are.
 */
inline TextureData pbr_slot_texture(const TextureData& image,
                                    const std::array<std::uint8_t, 4>& texel, bool srgb) {
    if (image.has_image() || texel == std::array<std::uint8_t, 4>{255, 255, 255, 255})
        return image;
    TextureData solid;
    solid.bytes.assign(texel.begin(), texel.end());
    solid.rgba_width = solid.rgba_height = 1;
    solid.srgb = srgb;
    return solid;
}

/** The one texel of a 1x1 texture. */
inline std::optional<std::array<std::uint8_t, 4>> one_by_one_texel(const TextureData& tex) {
    if (!tex.has_image())
        return std::nullopt;
    const pal::DecodedImage pixels = read_texture_pixels(tex);
    if (pixels.width != 1 || pixels.height != 1)
        return std::nullopt;
    return std::array<std::uint8_t, 4>{pixels.rgba[0], pixels.rgba[1], pixels.rgba[2],
                                       pixels.rgba[3]};
}

/** The second UV set as a mesh exports it: absent, written, or lost with its GPU-only stream. */
enum class UvState : std::uint8_t { uv0, uv1, lost };

inline json scale_extra(float scale) {
    return scale != 1.0f ? json{{"scale", static_cast<double>(scale)}} : json();
}

struct ExportedPrimitive {
    json primitive;
    UvState uv_state = UvState::uv0;
    std::vector<double> weights;
    std::size_t vertex_count = 0;
};

/** A mesh's `_topology`, else its authored primitive state, as a glTF mode. */
inline int primitive_mode(const MeshRecord& mesh, const ModelGeometry& geometry) {
    if (mesh.topology_index) {
        if (*mesh.topology_index == 1.0)
            return 0;
        if (*mesh.topology_index == 2.0)
            return 1;
        if (*mesh.topology_index == 3.0)
            return 3;
        if (*mesh.topology_index == 4.0)
            return 5;
    }
    switch (mesh.primitive_override ? mesh.primitive_override->topology : geometry.topology) {
    case MeshTopology::points:
        return 0;
    case MeshTopology::lines:
        return 1;
    case MeshTopology::line_strip:
        return 3;
    case MeshTopology::triangles:
        break;
    }
    return 4;
}

/** The index order that reverses each triangle of a list, or of a strip expanded to one. */
inline std::vector<std::uint32_t> reversed_triangles(const std::vector<std::uint32_t>& list,
                                                     bool strip) {
    const std::size_t triangles = strip ? (list.size() < 2 ? 0 : list.size() - 2) : list.size() / 3;
    std::vector<std::uint32_t> out;
    out.reserve(triangles * 3);
    for (std::size_t i = 0; i < triangles; ++i) {
        const std::size_t at = strip ? i : i * 3;
        const bool odd = strip && (i & 1u) != 0;
        out.push_back(list[at + (odd ? 1 : 0)]);
        out.push_back(list[at + 2]);
        out.push_back(list[at + (odd ? 0 : 1)]);
    }
    return out;
}

/** Whether every morph target covers the mesh; targets that do not are left out of the file. */
inline bool morph_targets_fit(const ModelGeometry& geometry) {
    return std::all_of(
        geometry.morph_positions.begin(), geometry.morph_positions.end(),
        [&](const auto& target) { return target.size() == geometry.vertices.size(); });
}

inline std::vector<float> packed(const std::vector<Vec3>& values) {
    std::vector<float> out;
    out.reserve(values.size() * 3u);
    for (const Vec3& value : values)
        out.insert(out.end(), {value.x, value.y, value.z});
    return out;
}

inline std::optional<NodeKey> parent_of(const Engine& engine, NodeKey key) {
    if (key.is_mesh) {
        const MeshRecord& m = engine.meshes[key.index];
        if (m.transform_parent.value != invalid_handle &&
            m.transform_parent.value < engine.transform_nodes.size() &&
            !engine.transform_nodes[m.transform_parent.value].retired)
            return NodeKey{false, m.transform_parent.value};
        if (m.parent.value != invalid_handle && m.parent.value < engine.meshes.size() &&
            !engine.meshes[m.parent.value].retired)
            return NodeKey{true, m.parent.value};
        return std::nullopt;
    }
    const TransformNodeRecord& tn = engine.transform_nodes[key.index];
    if (tn.parent.value != invalid_handle && tn.parent.value < engine.transform_nodes.size() &&
        !engine.transform_nodes[tn.parent.value].retired)
        return NodeKey{false, tn.parent.value};
    return std::nullopt;
}

using ExtraChildrenMap = std::unordered_map<NodeKey, std::vector<NodeKey>, NodeKeyHash>;

inline std::vector<NodeKey> children_of(const Engine& engine, NodeKey key,
                                        const ExtraChildrenMap& extras) {
    std::vector<NodeKey> out;
    std::unordered_set<NodeKey, NodeKeyHash> seen;
    const auto push_child = [&](NodeKey child) {
        const auto p = parent_of(engine, child);
        if (p && *p == key && seen.insert(child).second)
            out.push_back(child);
    };
    if (key.is_mesh) {
        const MeshRecord& m = engine.meshes[key.index];
        for (const MeshHandle child : m.children) {
            if (child.value < engine.meshes.size() && !engine.meshes[child.value].retired)
                push_child(NodeKey{true, child.value});
        }
    } else {
        const TransformNodeRecord& tn = engine.transform_nodes[key.index];
        for (const TransformNodeChild& child : tn.children) {
            if (const auto* mh = std::get_if<MeshHandle>(&child)) {
                if (mh->value < engine.meshes.size() && !engine.meshes[mh->value].retired)
                    push_child(NodeKey{true, mh->value});
            } else if (const auto* th = std::get_if<TransformNodeHandle>(&child)) {
                if (th->value < engine.transform_nodes.size() &&
                    !engine.transform_nodes[th->value].retired)
                    push_child(NodeKey{false, th->value});
            }
        }
    }
    if (const auto it = extras.find(key); it != extras.end()) {
        for (const NodeKey child : it->second) {
            if (seen.insert(child).second)
                out.push_back(child);
        }
    }
    return out;
}

/** The world a mesh composes under besides its exported nodes has no node to hold it. */
inline void refuse_unexported_placement(const MeshRecord& mesh) {
    if (mesh.provider_world || mesh.light_parent.value != invalid_handle)
        refuse_export("a mesh parented to a camera, a light or another non-node object (mesh \"" +
                      mesh.name + "\")");
    if (mesh.parent_world || !upstream::outer_transform_is_identity(mesh))
        refuse_export("a loaded mesh whose node hierarchy the program does not keep (mesh \"" +
                      mesh.name + "\")");
}

/** The scene node a light hangs under, none when it has no parent. */
inline std::optional<NodeKey> light_parent_of(const LightRecord& light) {
    if (const auto* mesh = std::get_if<MeshHandle>(&light.parent_node);
        mesh && mesh->value != invalid_handle)
        return NodeKey{true, mesh->value};
    if (const auto* node = std::get_if<TransformNodeHandle>(&light.parent_node);
        node && node->value != invalid_handle)
        return NodeKey{false, node->value};
    if (const auto* asset = std::get_if<AssetHandle>(&light.parent_node);
        asset && asset->value != invalid_handle)
        refuse_export("a light parented to a loaded asset");
    return std::nullopt;
}

/** One export's file, tables and warnings. */
struct ExportContext {
    const Engine& engine;
    ExportBuffers buffers;
    json nodes = json::array();
    json meshes = json::array();
    json materials = json::array();
    json textures = json::array();
    json images = json::array();
    json cameras = json::array();
    json extensions = json::object();
    json scene_nodes = json::array();
    std::vector<std::string> extensions_used;
    std::unordered_set<std::string> extensions_seen;
    std::unordered_map<NodeKey, std::size_t, NodeKeyHash> node_index;
    std::unordered_map<NodeKey, bool, NodeKeyHash> node_convert;
    std::unordered_map<std::string, std::size_t> accessor_cache;
    std::unordered_map<std::size_t, std::size_t> zero_uv_accessors;
    std::unordered_map<std::string, std::size_t> mesh_cache;
    std::unordered_map<std::string, std::size_t> material_cache;
    std::unordered_set<std::size_t> materials_using_uv0;
    std::unordered_map<std::string, std::vector<std::size_t>> image_dedup;
    std::vector<PendingImage> image_pixels;
    std::vector<std::string> warnings;
    /** What the exporter puts before each warning it reports. */
    std::string_view warning_prefix;

    ExportContext(const Engine& eng, std::string_view prefix)
        : engine(eng), warning_prefix(prefix) {}

    /** Reports what is written once per export, whether or not it succeeds. */
    ~ExportContext() {
        for (const std::string& message : warnings)
            pinned::console_line(std::string(warning_prefix) + message);
    }
    ExportContext(const ExportContext&) = delete;
    ExportContext& operator=(const ExportContext&) = delete;

    void warn(std::string message) {
        if (std::find(warnings.begin(), warnings.end(), message) == warnings.end())
            warnings.push_back(std::move(message));
    }

    void use_extension(const std::string& ext) {
        if (extensions_seen.insert(ext).second)
            extensions_used.push_back(ext);
    }

    void attach_extension(json& owner, const std::string& ext, json payload) {
        owner["extensions"][ext] = std::move(payload);
        use_extension(ext);
    }
};

inline void write_texture_transform(ExportContext& ctx, json& info,
                                    const TextureSlotMapping& mapping) {
    if (!mapping.transform)
        return;
    const auto& t = *mapping.transform;
    json payload = json::object();
    if (t.offset[0] != 0.0 || t.offset[1] != 0.0)
        payload["offset"] = json::array({t.offset[0], t.offset[1]});
    if (t.scale[0] != 1.0 || t.scale[1] != 1.0)
        payload["scale"] = json::array({t.scale[0], t.scale[1]});
    if (t.rotation != 0.0)
        payload["rotation"] = t.rotation;
    if (payload.empty())
        return;
    if (mapping.tex_coord != 0)
        payload["texCoord"] = mapping.tex_coord;
    ctx.use_extension("KHR_texture_transform");
    info["extensions"]["KHR_texture_transform"] = std::move(payload);
}

inline std::size_t zero_uv_accessor(ExportContext& ctx, std::size_t count) {
    if (const auto it = ctx.zero_uv_accessors.find(count); it != ctx.zero_uv_accessors.end())
        return it->second;
    const std::vector<float> zeros(count * 2u, 0.0f);
    const std::size_t bv =
        ctx.buffers.add_buffer_view(zeros.data(), zeros.size() * sizeof(float), kArrayBuffer);
    const std::size_t acc = ctx.buffers.add_accessor(bv, kComponentFloat, count, "VEC2");
    ctx.zero_uv_accessors.emplace(count, acc);
    return acc;
}

template <typename Build>
std::size_t float_accessor(ExportContext& ctx, const std::string& cache_key, std::size_t components,
                           std::size_t count, bool with_bounds, Build&& build) {
    if (const auto it = ctx.accessor_cache.find(cache_key); it != ctx.accessor_cache.end())
        return it->second;
    const std::vector<float> data = build();
    const std::size_t bv =
        ctx.buffers.add_buffer_view(data.data(), data.size() * sizeof(float), kArrayBuffer);
    const char* type = components == 2 ? "VEC2" : (components == 3 ? "VEC3" : "VEC4");
    std::vector<double> min_v;
    std::vector<double> max_v;
    if (with_bounds && count > 0) {
        min_v.assign(components, std::numeric_limits<double>::infinity());
        max_v.assign(components, -std::numeric_limits<double>::infinity());
        for (std::size_t i = 0; i < count; ++i) {
            for (std::size_t c = 0; c < components; ++c) {
                const double v = static_cast<double>(data[i * components + c]);
                min_v[c] = std::min(min_v[c], v);
                max_v[c] = std::max(max_v[c], v);
            }
        }
    }
    const std::size_t acc =
        ctx.buffers.add_accessor(bv, kComponentFloat, count, type, with_bounds ? &min_v : nullptr,
                                 with_bounds ? &max_v : nullptr);
    ctx.accessor_cache.emplace(cache_key, acc);
    return acc;
}

inline std::size_t index_accessor(ExportContext& ctx, const std::vector<std::uint32_t>& indices,
                                  bool keeps_u32) {
    const std::uint32_t max_idx =
        indices.empty() ? 0u : *std::max_element(indices.begin(), indices.end());
    // 65535 is the 16-bit primitive-restart value.
    if (!keeps_u32 && max_idx < 65535u) {
        const std::vector<std::uint16_t> narrow(indices.begin(), indices.end());
        const std::size_t bv = ctx.buffers.add_buffer_view(
            narrow.data(), narrow.size() * sizeof(std::uint16_t), kElementArrayBuffer);
        return ctx.buffers.add_accessor(bv, kComponentUnsignedShort, narrow.size(), "SCALAR");
    }
    const std::size_t bv = ctx.buffers.add_buffer_view(
        indices.data(), indices.size() * sizeof(std::uint32_t), kElementArrayBuffer);
    return ctx.buffers.add_accessor(bv, kComponentUnsignedInt, indices.size(), "SCALAR");
}

} // namespace bbl::export_gltf_detail
