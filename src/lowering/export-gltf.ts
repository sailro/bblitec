/**
 * Binary glTF 2.0 scene exporter (`exportSceneAsGlb`).
 *
 * Mirrors the pinned `src/export-gltf/*` pipeline: root collection and loader-root
 * stripping, left/right-handedness conversion (`C = diag(-1, 1, 1, 1)`), node
 * tree folding, CPU geometry & morph-target export with winding-flip logic,
 * PBR and Standard-to-PBR material export (including `KHR_texture_transform` and
 * 1x1 factor folding), PNG image encoding via `pal::encode_image`, and 4-byte
 * aligned GLB framing.
 */
import type { LoweredSource, LoweringContext } from "./context.js";
import { lowerGltfFactorBake } from "./gltf/factor-bake.js";

export function lowerExportGltf(context: LoweringContext): LoweredSource {
    const rightHanded = context.store.rightHanded();
    const factorBake = lowerGltfFactorBake(
        context.sourceFile("src/math/color.ts"),
    );
    const provenance = context.provenance(
        "src/export-gltf/export-gltf.ts",
        "exportSceneAsGlb",
        [
            "src/export-gltf/export-handedness.ts",
            "src/export-gltf/export-nodes.ts",
            "src/export-gltf/export-geometry.ts",
            "src/export-gltf/export-buffers.ts",
            "src/export-gltf/export-material-pbr.ts",
            "src/export-gltf/export-material-standard.ts",
            "src/export-gltf/export-images.ts",
            "src/export-gltf/export-glb.ts",
        ].join(", "),
    );
    const source = `// ${provenance}
#include <bblite/pal_image.hpp>
#include <bblite/pal_texture_texels.hpp>
#include <bblite/runtime.hpp>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>

namespace bbl {
namespace {

constexpr bool kRightHanded = ${rightHanded ? "true" : "false"};
constexpr double kOmitEpsilon = 1e-9;
constexpr double kExportEpsilon = 1e-3;
constexpr std::uint32_t kArrayBuffer = 34962u;
constexpr std::uint32_t kElementArrayBuffer = 34963u;
constexpr std::uint32_t kComponentUnsignedShort = 5123u;
constexpr std::uint32_t kComponentUnsignedInt = 5125u;
constexpr std::uint32_t kComponentFloat = 5126u;
constexpr std::uint32_t kGlbMagic = 0x46546C67u;
constexpr std::uint32_t kGlbVersion = 2u;
constexpr std::uint32_t kChunkJson = 0x4E4F534Au;
constexpr std::uint32_t kChunkBin = 0x004E4942u;

using json = nlohmann::json;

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

bool nearly_equal_3(double a0, double a1, double a2, double b0, double b1, double b2,
                    double eps = kExportEpsilon) {
    return std::abs(a0 - b0) <= eps && std::abs(a1 - b1) <= eps && std::abs(a2 - b2) <= eps;
}

bool nearly_equal_4(double a0, double a1, double a2, double a3, double b0, double b1, double b2,
                    double b3, double eps = kExportEpsilon) {
    return std::abs(a0 - b0) <= eps && std::abs(a1 - b1) <= eps && std::abs(a2 - b2) <= eps &&
           std::abs(a3 - b3) <= eps;
}

std::array<double, 4> canonicalize_quat(double x, double y, double z, double w) {
    double pivot = 0.0;
    if (x * x + y * y > 0.5)
        pivot = std::abs(x) > std::abs(y) ? x : y;
    else
        pivot = std::abs(z) > std::abs(w) ? z : w;
    const double len = std::sqrt(x * x + y * y + z * z + w * w);
    const double s = (pivot < 0.0 ? -1.0 : 1.0) / (len > 0.0 ? len : 1.0);
    return {x * s, y * s, z * s, w * s};
}

std::array<double, 4> convert_rotation(double x, double y, double z, double w) {
    return canonicalize_quat(x, -y, -z, w);
}

std::array<double, 4> normalize_quat(double x, double y, double z, double w,
                                     double tolerance = 0.0) {
    const double len = std::sqrt(x * x + y * y + z * z + w * w);
    if (!(len > 0.0))
        return {0.0, 0.0, 0.0, 1.0};
    if (std::abs(len - 1.0) <= tolerance)
        return {x, y, z, w};
    return {x / len, y / len, z / len, w / len};
}

bool is_identity_rotation(const std::array<double, 4>& q, double eps = kOmitEpsilon) {
    return nearly_equal_4(q[0], q[1], q[2], q[3], 0.0, 0.0, 0.0, 1.0, eps) ||
           nearly_equal_4(q[0], q[1], q[2], q[3], 0.0, 0.0, 0.0, -1.0, eps);
}

std::array<double, 4> euler_to_quat(double rx, double ry, double rz) {
    const double sr = std::sin(rz * 0.5);
    const double cr = std::cos(rz * 0.5);
    const double sp = std::sin(rx * 0.5);
    const double cp = std::cos(rx * 0.5);
    const double sy = std::sin(ry * 0.5);
    const double cy = std::cos(ry * 0.5);
    return {
        cy * sp * cr + sy * cp * sr,
        sy * cp * cr - cy * sp * sr,
        cy * cp * sr - sy * sp * cr,
        cy * cp * cr + sy * sp * sr,
    };
}

std::array<double, 4> node_quaternion(const Vec3& euler, const Vec4& quat, bool has_quat) {
    if (has_quat || (euler.x == 0.0f && euler.y == 0.0f && euler.z == 0.0f))
        return {static_cast<double>(quat.x), static_cast<double>(quat.y),
                static_cast<double>(quat.z), static_cast<double>(quat.w)};
    return euler_to_quat(static_cast<double>(euler.x), static_cast<double>(euler.y),
                         static_cast<double>(euler.z));
}

bool needs_winding_flip(int authored_sign, bool convert) {
    return (authored_sign < 0) == convert;
}

double gamma_to_linear(double c) {
    return std::pow(std::max(c, 0.0), 2.2);
}

double srgb_byte_to_linear(std::uint8_t byte) {
    const double c = static_cast<double>(byte) / 255.0;
    return c <= 0.04045 ? c / 12.92 : std::pow((c + 0.055) / 1.055, 2.4);
}

${factorBake}

double specular_power_to_roughness(double power) {
    const double clamped = std::clamp(power, 0.0, 1024.0);
    const double t = std::pow(clamped / 1300.0, 0.333333);
    const double u = 1.0 - t;
    return u * u * u * 1.0 + 3.0 * u * u * t * 0.1 + 3.0 * u * t * t * 0.1 + t * t * t * 0.1;
}

std::uint32_t fnv1a_32(const std::vector<std::uint8_t>& bytes) {
    std::uint32_t h = 2166136261u;
    for (const std::uint8_t b : bytes) {
        h ^= static_cast<std::uint32_t>(b);
        h *= 16777619u;
    }
    return h;
}

struct ExportBuffers {
    std::vector<std::uint8_t> bin;
    json buffer_views = json::array();
    json accessors = json::array();

    std::size_t add_buffer_view(const void* data, std::size_t byte_length,
                                std::optional<std::uint32_t> target = std::nullopt) {
        while ((bin.size() & 3u) != 0u)
            bin.push_back(0u);
        const std::size_t offset = bin.size();
        const auto* bytes = static_cast<const std::uint8_t*>(data);
        bin.insert(bin.end(), bytes, bytes + byte_length);
        json bv = {
            {"buffer", 0},
            {"byteOffset", offset},
            {"byteLength", byte_length},
        };
        if (target)
            bv["target"] = *target;
        const std::size_t index = buffer_views.size();
        buffer_views.push_back(std::move(bv));
        return index;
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

struct ExportContext {
    const Engine& engine;
    ExportBuffers buffers;
    json nodes = json::array();
    json meshes = json::array();
    json materials = json::array();
    json textures = json::array();
    json images = json::array();
    json scene_nodes = json::array();
    std::vector<std::string> extensions_used;
    std::unordered_set<std::string> extensions_seen;
    std::unordered_map<NodeKey, std::size_t, NodeKeyHash> node_index;
    std::unordered_map<std::string, std::size_t> accessor_cache;
    std::unordered_map<std::size_t, std::size_t> zero_uv_accessors;
    std::unordered_map<std::string, std::size_t> mesh_cache;
    std::unordered_map<std::string, std::size_t> material_cache;
    std::unordered_set<std::size_t> materials_using_uv0;
    std::unordered_map<std::string, std::vector<std::size_t>> image_dedup;
    std::vector<PendingImage> image_pixels;

    explicit ExportContext(const Engine& eng) : engine(eng) {}

    void use_extension(const std::string& ext) {
        if (extensions_seen.insert(ext).second)
            extensions_used.push_back(ext);
    }
};

std::optional<pal::DecodedImage> read_texture_pixels(const TextureData& tex) {
    if (!tex.has_image() || tex.gpu_source || tex.render_source)
        return std::nullopt;
    if (tex.rgba_width > 0 && tex.rgba_height > 0 && !tex.bytes.empty()) {
        pal::DecodedImage img;
        img.width = static_cast<int>(tex.rgba_width);
        img.height = static_cast<int>(tex.rgba_height);
        img.rgba.assign(tex.bytes.begin(), tex.bytes.end());
        pal::orient_image(img, tex.invert_y, tex.premultiply_alpha);
        return img;
    }
    if (!tex.bytes.empty()) {
        const pal::SharedImage shared = pal::shared_texture_texels(tex);
        if (!shared.rgba || shared.width <= 0 || shared.height <= 0)
            return std::nullopt;
        pal::DecodedImage img;
        img.width = shared.width;
        img.height = shared.height;
        img.rgba = *shared.rgba;
        return img;
    }
    return std::nullopt;
}

std::size_t insert_image(ExportContext& ctx, const pal::DecodedImage& pixels,
                         const TextureSlotMapping& mapping, const std::string& name) {
    const int width = pixels.width;
    const int height = pixels.height;
    std::vector<std::uint8_t> out(pixels.rgba.size());
    const std::size_t row_bytes = static_cast<std::size_t>(width) * 4u;
    for (int y = 0; y < height; ++y) {
        const int src_row = mapping.reversed_rows ? (height - 1 - y) : y;
        std::memcpy(out.data() + static_cast<std::size_t>(y) * row_bytes,
                    pixels.rgba.data() + static_cast<std::size_t>(src_row) * row_bytes,
                    row_bytes);
    }
    if (mapping.srgb_data) {
        std::array<std::uint8_t, 256> lut{};
        for (std::size_t v = 0; v < 256; ++v)
            lut[v] = static_cast<std::uint8_t>(
                std::lround(srgb_byte_to_linear(static_cast<std::uint8_t>(v)) * 255.0));
        for (std::size_t i = 0; i + 3 < out.size(); i += 4) {
            out[i] = lut[out[i]];
            out[i + 1] = lut[out[i + 1]];
            out[i + 2] = lut[out[i + 2]];
        }
    }
    if (mapping.invert_channels != 0) {
        const bool invert_g = mapping.invert_channels == 2;
        for (std::size_t i = 0; i + 3 < out.size(); i += 4) {
            out[i] = static_cast<std::uint8_t>(255u - out[i]);
            if (invert_g)
                out[i + 1] = static_cast<std::uint8_t>(255u - out[i + 1]);
        }
    }
    if (mapping.color_decode != 0) {
        std::array<std::uint8_t, 256> lut{};
        for (std::size_t v = 0; v < 256; ++v) {
            const double norm = static_cast<double>(v) / 255.0;
            const double lin = mapping.color_decode == 2 ? gamma_to_linear(norm) : norm;
            lut[v] = linear_to_srgb_byte(lin);
        }
        for (std::size_t i = 0; i + 3 < out.size(); i += 4) {
            out[i] = lut[out[i]];
            out[i + 1] = lut[out[i + 1]];
            out[i + 2] = lut[out[i + 2]];
        }
    }
    const std::string key = std::to_string(width) + "x" + std::to_string(height) + ":" +
                            std::to_string(fnv1a_32(out));
    auto& candidates = ctx.image_dedup[key];
    for (const std::size_t idx : candidates) {
        if (ctx.image_pixels[idx].rgba == out)
            return idx;
    }
    const std::size_t index = ctx.images.size();
    ctx.images.push_back(json{{"name", name}, {"mimeType", "image/png"}});
    ctx.image_pixels.push_back(PendingImage{width, height, std::move(out)});
    candidates.push_back(index);
    return index;
}

void write_texture_transform(ExportContext& ctx, json& info, const TextureSlotMapping& mapping) {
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

bool attach_texture_slot(ExportContext& ctx, json& owner, const std::string& key,
                         const TextureData& tex, const TextureSlotMapping& mapping,
                         const json* extra = nullptr) {
    const auto pixels = read_texture_pixels(tex);
    if (!pixels)
        return false;
    const std::size_t image_idx = insert_image(ctx, *pixels, mapping, key);
    if (image_idx == ctx.textures.size())
        ctx.textures.push_back(json{{"source", image_idx}});
    json info = json{{"index", image_idx}};
    if (mapping.tex_coord == 1)
        info["texCoord"] = 1;
    if (extra && extra->is_object()) {
        for (auto it = extra->begin(); it != extra->end(); ++it)
            info[it.key()] = it.value();
    }
    write_texture_transform(ctx, info, mapping);
    owner[key] = std::move(info);
    return true;
}

void write_base_color_factor(json& pmr, const std::array<double, 4>& factor) {
    const std::array<double, 4> c = {
        std::clamp(factor[0], 0.0, 1.0),
        std::clamp(factor[1], 0.0, 1.0),
        std::clamp(factor[2], 0.0, 1.0),
        std::clamp(factor[3], 0.0, 1.0),
    };
    if (!nearly_equal_4(c[0], c[1], c[2], c[3], 1.0, 1.0, 1.0, 1.0, kOmitEpsilon))
        pmr["baseColorFactor"] = json::array({c[0], c[1], c[2], c[3]});
}

void write_metallic_roughness(json& pmr, double metallic, double roughness) {
    const double m = std::clamp(metallic, 0.0, 1.0);
    const double r = std::clamp(roughness, 0.0, 1.0);
    if (m != 1.0)
        pmr["metallicFactor"] = m;
    if (r != 1.0)
        pmr["roughnessFactor"] = r;
}

std::optional<TextureSlotTransform> texture_transform_of(const TextureUvTransform& t) {
    if (t.u_offset == 0.0 && t.v_offset == 0.0 && t.u_scale == 1.0 && t.v_scale == 1.0 &&
        t.u_ang == 0.0)
        return std::nullopt;
    return TextureSlotTransform{{t.u_offset, t.v_offset}, {t.u_scale, t.v_scale}, t.u_ang};
}

std::optional<TextureSlotTransform> slot_transform_of(const TextureTransform& t) {
    if (t.u_offset == 0.0f && t.v_offset == 0.0f && t.u_scale == 1.0f && t.v_scale == 1.0f &&
        t.rotation == 0.0f)
        return std::nullopt;
    return TextureSlotTransform{{static_cast<double>(t.u_offset), static_cast<double>(t.v_offset)},
                                {static_cast<double>(t.u_scale), static_cast<double>(t.v_scale)},
                                static_cast<double>(t.rotation)};
}

bool is_one_by_one(const TextureData& tex) {
    if (!tex.has_image())
        return false;
    if (tex.rgba_width == 1 && tex.rgba_height == 1)
        return true;
    const auto pixels = read_texture_pixels(tex);
    return pixels && pixels->width == 1 && pixels->height == 1;
}

/**
 * A PBR slot's texture: its image, or the 1x1 texel a solid or factor-baked
 * texture left in the slot's fallback. A white texel is also what an empty
 * slot holds, and both leave the factors as they are.
 */
TextureData pbr_slot_texture(const TextureData& image, const std::array<std::uint8_t, 4>& texel, bool srgb) {
    if (image.has_image() || texel == std::array<std::uint8_t, 4>{255, 255, 255, 255})
        return image;
    TextureData solid;
    solid.bytes.assign(texel.begin(), texel.end());
    solid.rgba_width = solid.rgba_height = 1;
    solid.srgb = srgb;
    return solid;
}

std::optional<std::size_t> export_material(ExportContext& ctx, MaterialHandle handle,
                                           std::uint8_t uv_state) {
    if (handle.value == invalid_handle || handle.value >= ctx.engine.materials.size())
        return std::nullopt;
    const std::string cache_key = std::to_string(handle.value) + ":" + std::to_string(uv_state);
    if (const auto it = ctx.material_cache.find(cache_key); it != ctx.material_cache.end())
        return it->second;

    const MaterialRecord& mat = ctx.engine.materials[handle.value];
    json out = json::object();
    if (!mat.name.empty())
        out["name"] = mat.name;

    bool uses_uv0 = false;
    if (mat.standard_material) {
        json pmr = json::object();
        const double alpha = static_cast<double>(mat.alpha);
        const std::array<double, 3> diffuse = {
            static_cast<double>(mat.diffuse_color.r),
            static_cast<double>(mat.diffuse_color.g),
            static_cast<double>(mat.diffuse_color.b),
        };
        const std::array<double, 3> emissive = {
            static_cast<double>(mat.emissive_factor.r),
            static_cast<double>(mat.emissive_factor.g),
            static_cast<double>(mat.emissive_factor.b),
        };
        const bool unlit = mat.disable_lighting;
        if (unlit) {
            write_base_color_factor(
                pmr, {gamma_to_linear(std::clamp(emissive[0] * diffuse[0], 0.0, 1.0)),
                      gamma_to_linear(std::clamp(emissive[1] * diffuse[1], 0.0, 1.0)),
                      gamma_to_linear(std::clamp(emissive[2] * diffuse[2], 0.0, 1.0)), alpha});
            ctx.use_extension("KHR_materials_unlit");
            out["extensions"]["KHR_materials_unlit"] = json::object();
        } else {
            write_base_color_factor(
                pmr, {gamma_to_linear(diffuse[0]) * 0.5, gamma_to_linear(diffuse[1]) * 0.5,
                      gamma_to_linear(diffuse[2]) * 0.5, alpha});
            pmr["metallicFactor"] = 0.0;
            const double power = mat.specular_power > 0.0f ? static_cast<double>(mat.specular_power) : 64.0;
            const double roughness = specular_power_to_roughness(power);
            if (roughness != 1.0)
                pmr["roughnessFactor"] = roughness;
        }

        const bool flipped_wide =
            mat.base_color_texture.has_image()
                ? mat.base_color_texture.uv_invert_y
                : (mat.opacity_texture.has_image()
                       ? mat.opacity_texture.uv_invert_y
                       : (mat.bump_texture.has_image() ? mat.bump_texture.uv_invert_y : false));
        const double sx = static_cast<double>(mat.diffuse_u_scale);
        const double sy = static_cast<double>(mat.diffuse_v_scale);
        const double ox = mat.standard_uv_offset_x != 0.0 ? mat.standard_uv_offset_x
                                                          : static_cast<double>(mat.diffuse_u_offset);
        const double oy = mat.standard_uv_offset_y != 0.0 ? mat.standard_uv_offset_y
                                                          : static_cast<double>(mat.diffuse_v_offset);

        const auto export_std_slot = [&](json& owner, const std::string& key,
                                         const TextureData& tex, std::uint32_t coord_index,
                                         bool bump, const json* extra = nullptr) -> bool {
            if (!tex.has_image())
                return false;
            const bool uv1 = coord_index == 1;
            if (uv1 && uv_state != 1)
                return false;
            TextureSlotMapping mapping;
            mapping.tex_coord = uv1 ? 1u : 0u;
            mapping.srgb_data = tex.srgb;
            if (!mat.has_uv_transform) {
                const bool flipped = !uv1 && flipped_wide;
                mapping.reversed_rows = flipped;
                if (!uv1) {
                    mapping.transform = TextureSlotTransform{
                        {ox, flipped ? (1.0 - sy - oy) : oy}, {sx, sy}, 0.0};
                }
            } else {
                const bool flipped = tex.uv_invert_y;
                mapping.reversed_rows = flipped;
                const auto& t = tex.uv_transform;
                const double c = std::cos(t.u_ang);
                const double s = std::sin(t.u_ang);
                if (uv1) {
                    mapping.transform =
                        TextureSlotTransform{{t.u_offset, t.v_offset}, {t.u_scale, t.v_scale}, t.u_ang};
                } else {
                    const double mox = c * t.u_scale * ox + s * t.v_scale * oy;
                    const double moy = -s * t.u_scale * ox + c * t.v_scale * oy;
                    mapping.transform = TextureSlotTransform{
                        {mox + t.u_offset, moy + t.v_offset},
                        {t.u_scale * sx, t.v_scale * sy},
                        t.u_ang};
                }
            }
            if (bump)
                mapping.invert_channels = mapping.reversed_rows ? 2u : 1u;
            if (attach_texture_slot(ctx, owner, key, tex, mapping, extra)) {
                if (!uv1)
                    uses_uv0 = true;
                return true;
            }
            return false;
        };

        export_std_slot(pmr, "baseColorTexture", mat.base_color_texture, mat.diffuse_coord_index,
                        false);
        out["pbrMetallicRoughness"] = std::move(pmr);
        if (!unlit) {
            const json bump_extra = mat.normal_texture_scale != 1.0f
                                        ? json{{"scale", static_cast<double>(mat.normal_texture_scale)}}
                                        : json();
            export_std_slot(out, "normalTexture", mat.bump_texture, 0, true,
                            bump_extra.is_object() ? &bump_extra : nullptr);
            export_std_slot(out, "occlusionTexture", mat.ambient_texture, mat.ambient_coord_index,
                            false);
            const bool has_emissive_tex =
                export_std_slot(out, "emissiveTexture", mat.emissive_texture, 0, false);
            if (emissive[0] != 0.0 || emissive[1] != 0.0 || emissive[2] != 0.0) {
                out["emissiveFactor"] = json::array({
                    std::clamp(gamma_to_linear(emissive[0]), 0.0, 1.0),
                    std::clamp(gamma_to_linear(emissive[1]), 0.0, 1.0),
                    std::clamp(gamma_to_linear(emissive[2]), 0.0, 1.0),
                });
            } else if (has_emissive_tex) {
                out["emissiveFactor"] = json::array({1.0, 1.0, 1.0});
            }
        }
        const bool blends = alpha < 1.0 || mat.opacity_texture.has_image();
        if (mat.has_alpha_cutoff && mat.alpha_cutoff > 0.0f && mat.base_color_texture.has_image() &&
            !blends) {
            out["alphaMode"] = "MASK";
            if (mat.alpha_cutoff != 0.5f)
                out["alphaCutoff"] = static_cast<double>(mat.alpha_cutoff);
        } else if (blends) {
            out["alphaMode"] = "BLEND";
        }
        if (mat.double_sided)
            out["doubleSided"] = true;
    } else if (!mat.shader_material && !mat.node_material) {
        json pmr = json::object();
        const TextureData base_color = pbr_slot_texture(mat.base_color_texture, mat.base_color_fallback, mat.base_color_srgb);
        const TextureData orm = pbr_slot_texture(mat.metallic_roughness_texture, mat.orm_fallback, false);
        const double alpha = static_cast<double>(mat.alpha);
        const std::array<double, 4> base_factor = {
            static_cast<double>(mat.base_color_factor.r),
            static_cast<double>(mat.base_color_factor.g),
            static_cast<double>(mat.base_color_factor.b),
            static_cast<double>(mat.base_color_factor.a) * alpha,
        };
        const bool is_mask = mat.has_alpha_cutoff && mat.alpha_cutoff > 0.0f;
        const bool is_blend = !is_mask && (mat.alpha_mode == MaterialAlphaMode::blend || alpha < 1.0);

        if (is_one_by_one(base_color)) {
            const auto pixels = read_texture_pixels(base_color);
            const auto decode = [&](std::uint8_t byte) -> double {
                if (base_color.srgb)
                    return srgb_byte_to_linear(byte);
                if (mat.source_gamma_albedo)
                    return gamma_to_linear(static_cast<double>(byte) / 255.0);
                return static_cast<double>(byte) / 255.0;
            };
            const auto snap_rgb = [&](int c) -> double {
                const double v = decode(pixels->rgba[static_cast<std::size_t>(c)]) * base_factor[static_cast<std::size_t>(c)];
                return (v >= 0.0 && v <= 1.0) ? srgb_byte_to_linear(linear_to_srgb_byte(v)) : v;
            };
            const double out_a = (!is_mask && !is_blend)
                                     ? base_factor[3]
                                     : (static_cast<double>(pixels->rgba[3]) / 255.0) * base_factor[3];
            write_base_color_factor(pmr, {snap_rgb(0), snap_rgb(1), snap_rgb(2), out_a});
        } else {
            if (base_color.has_image()) {
                TextureSlotMapping mapping;
                mapping.tex_coord = 0;
                if (mat.has_uv_transform) {
                    mapping.transform = slot_transform_of(mat.base_color_transform);
                    if (!mapping.transform)
                        mapping.transform = texture_transform_of(base_color.uv_transform);
                }
                if (!base_color.srgb)
                    mapping.color_decode = mat.source_gamma_albedo ? 2u : 1u;
                if (attach_texture_slot(ctx, pmr, "baseColorTexture", base_color,
                                        mapping))
                    uses_uv0 = true;
            }
            write_base_color_factor(pmr, base_factor);
        }

        const double metallic = static_cast<double>(mat.metallic_factor);
        const double roughness = static_cast<double>(mat.roughness_factor);
        const auto attach_orm = [&](json& owner, const char* key, const TextureTransform& transform,
                                    const json& extra = json()) {
            TextureSlotMapping mapping;
            mapping.srgb_data = orm.srgb;
            if (mat.has_uv_transform)
                mapping.transform = slot_transform_of(transform);
            if (attach_texture_slot(ctx, owner, key, orm, mapping, extra.is_object() ? &extra : nullptr))
                uses_uv0 = true;
        };
        // A 1x1 ORM folds into the factors unless occlusion reads its R channel,
        // which no glTF factor can express.
        const bool occlusion_reads_orm = mat.occlusion_strength != 0.0f && !mat.occlusion_texture.has_image();
        const auto orm_texel = is_one_by_one(orm) ? read_texture_pixels(orm) : std::nullopt;
        const bool folds_orm = orm_texel && !(occlusion_reads_orm && !mat.has_occlusion_transform && orm_texel->rgba[0] != 255);
        if (folds_orm) {
            const auto decode = [&](std::uint8_t byte) -> double {
                return orm.srgb ? srgb_byte_to_linear(byte) : static_cast<double>(byte) / 255.0;
            };
            const auto snap_byte = [](double v) -> double {
                return (v >= 0.0 && v <= 1.0) ? std::round(v * 255.0) / 255.0 : v;
            };
            write_metallic_roughness(pmr, snap_byte(metallic * decode(orm_texel->rgba[2])),
                                     snap_byte(roughness * decode(orm_texel->rgba[1])));
        } else {
            if (orm.has_image())
                attach_orm(pmr, "metallicRoughnessTexture", mat.orm_transform);
            write_metallic_roughness(pmr, metallic, roughness);
        }
        out["pbrMetallicRoughness"] = std::move(pmr);

        if (mat.normal_texture.has_image()) {
            TextureSlotMapping mapping;
            mapping.srgb_data = mat.normal_texture.srgb;
            if (mat.has_uv_transform)
                mapping.transform = slot_transform_of(mat.normal_transform);
            const json extra = mat.normal_texture_scale != 1.0f
                                   ? json{{"scale", static_cast<double>(mat.normal_texture_scale)}}
                                   : json();
            if (attach_texture_slot(ctx, out, "normalTexture", mat.normal_texture, mapping,
                                    extra.is_object() ? &extra : nullptr))
                uses_uv0 = true;
        }
        if (mat.occlusion_strength != 0.0f) {
            const json extra = mat.occlusion_strength != 1.0f
                                   ? json{{"strength", static_cast<double>(mat.occlusion_strength)}}
                                   : json();
            if (mat.occlusion_texture.has_image()) {
                TextureSlotMapping mapping;
                mapping.srgb_data = mat.occlusion_texture.srgb;
                if (mat.has_uv_transform)
                    mapping.transform = slot_transform_of(mat.occlusion_transform);
                if (attach_texture_slot(ctx, out, "occlusionTexture", mat.occlusion_texture,
                                        mapping, extra.is_object() ? &extra : nullptr))
                    uses_uv0 = true;
            } else if (orm.has_image() && (!folds_orm || mat.has_occlusion_transform)) {
                attach_orm(out, "occlusionTexture",
                           mat.has_occlusion_transform ? mat.occlusion_transform : mat.orm_transform, extra);
            }
        }
        bool has_emissive_tex = false;
        if (mat.emissive_texture.has_image()) {
            TextureSlotMapping mapping;
            if (!mat.emissive_texture.srgb)
                mapping.color_decode = 1u;
            if (mat.has_uv_transform)
                mapping.transform = slot_transform_of(mat.emissive_transform);
            if (attach_texture_slot(ctx, out, "emissiveTexture", mat.emissive_texture, mapping)) {
                has_emissive_tex = true;
                uses_uv0 = true;
            }
        }
        const std::array<double, 3> ef = {
            std::max(static_cast<double>(mat.emissive_factor.r), 0.0),
            std::max(static_cast<double>(mat.emissive_factor.g), 0.0),
            std::max(static_cast<double>(mat.emissive_factor.b), 0.0),
        };
        if (!nearly_equal_3(ef[0], ef[1], ef[2], 0.0, 0.0, 0.0, kOmitEpsilon)) {
            const double peak = std::max({ef[0], ef[1], ef[2]});
            if (peak > 1.0)
                out["emissiveFactor"] = json::array({ef[0] / peak, ef[1] / peak, ef[2] / peak});
            else
                out["emissiveFactor"] = json::array({ef[0], ef[1], ef[2]});
        } else if (has_emissive_tex) {
            out["emissiveFactor"] = json::array({1.0, 1.0, 1.0});
        }
        if (is_mask) {
            out["alphaMode"] = "MASK";
            if (mat.alpha_cutoff != 0.5f)
                out["alphaCutoff"] = static_cast<double>(mat.alpha_cutoff);
        } else if (is_blend) {
            out["alphaMode"] = "BLEND";
        }
        if (mat.double_sided)
            out["doubleSided"] = true;
        if (mat.unlit) {
            ctx.use_extension("KHR_materials_unlit");
            out["extensions"]["KHR_materials_unlit"] = json::object();
        }
    } else {
        return std::nullopt;
    }

    const std::size_t index = ctx.materials.size();
    ctx.materials.push_back(std::move(out));
    ctx.material_cache.emplace(cache_key, index);
    if (uses_uv0)
        ctx.materials_using_uv0.insert(index);
    return index;
}

std::size_t zero_uv_accessor(ExportContext& ctx, std::size_t count) {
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
std::size_t float_accessor(ExportContext& ctx, const std::string& cache_key,
                           std::size_t components, std::size_t count, bool with_bounds,
                           Build&& build) {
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
    const std::size_t acc = ctx.buffers.add_accessor(
        bv, kComponentFloat, count, type, with_bounds ? &min_v : nullptr,
        with_bounds ? &max_v : nullptr);
    ctx.accessor_cache.emplace(cache_key, acc);
    return acc;
}

struct ExportedPrimitive {
    json primitive;
    std::uint8_t uv_state = 0; // 0 uv0, 1 uv1
    std::vector<double> weights;
    std::size_t vertex_count = 0;
};

std::optional<ExportedPrimitive> export_primitive(ExportContext& ctx, MeshHandle handle,
                                                  bool convert) {
    const MeshRecord& mesh = ctx.engine.meshes[handle.value];
    if (mesh.geometry >= ctx.engine.geometries.size())
        return std::nullopt;
    const ModelGeometry& geom = ctx.engine.geometries[mesh.geometry];
    const std::size_t count = geom.vertices.size();
    if (count == 0 || geom.indices.empty())
        return std::nullopt;

    const std::string gkey = std::to_string(mesh.geometry) + ":";
    json attributes = json::object();

    // POSITION
    attributes["POSITION"] =
        float_accessor(ctx, gkey + (convert ? "pos-c" : "pos"), 3, count, true, [&] {
            std::vector<float> pos(count * 3u);
            for (std::size_t i = 0; i < count; ++i) {
                pos[i * 3u + 0u] =
                    convert ? -geom.vertices[i].position.x : geom.vertices[i].position.x;
                pos[i * 3u + 1u] = geom.vertices[i].position.y;
                pos[i * 3u + 2u] = geom.vertices[i].position.z;
            }
            return pos;
        });

    // NORMAL
    attributes["NORMAL"] =
        float_accessor(ctx, gkey + (convert ? "norm-c" : "norm"), 3, count, false, [&] {
            std::vector<float> norm(count * 3u);
            for (std::size_t i = 0; i < count; ++i) {
                float nx = convert ? -geom.vertices[i].normal.x : geom.vertices[i].normal.x;
                float ny = geom.vertices[i].normal.y;
                float nz = geom.vertices[i].normal.z;
                const float len = std::sqrt(nx * nx + ny * ny + nz * nz);
                if (len > 0.0f && (convert || std::abs(len - 1.0f) > 5e-4f)) {
                    nx /= len;
                    ny /= len;
                    nz /= len;
                }
                norm[i * 3u + 0u] = nx;
                norm[i * 3u + 1u] = ny;
                norm[i * 3u + 2u] = nz;
            }
            return norm;
        });

    // TANGENT
    if (geom.has_tangents && (mesh.authored_sign > 0 || geom.cpu_tangents)) {
        attributes["TANGENT"] =
            float_accessor(ctx, gkey + (convert ? "tan-c" : "tan"), 4, count, false, [&] {
                std::vector<float> tan(count * 4u);
                for (std::size_t i = 0; i < count; ++i) {
                    float tx = convert ? -geom.vertices[i].tangent.x : geom.vertices[i].tangent.x;
                    float ty = geom.vertices[i].tangent.y;
                    float tz = geom.vertices[i].tangent.z;
                    const float tw =
                        convert ? -geom.vertices[i].tangent.w : geom.vertices[i].tangent.w;
                    const float len = std::sqrt(tx * tx + ty * ty + tz * tz);
                    if (len > 0.0f && (convert || std::abs(len - 1.0f) > 5e-4f)) {
                        tx /= len;
                        ty /= len;
                        tz /= len;
                    }
                    tan[i * 4u + 0u] = tx;
                    tan[i * 4u + 1u] = ty;
                    tan[i * 4u + 2u] = tz;
                    tan[i * 4u + 3u] = tw;
                }
                return tan;
            });
    }

    // TEXCOORD_0
    if (geom.has_uvs) {
        attributes["TEXCOORD_0"] = float_accessor(ctx, gkey + "uv0", 2, count, false, [&] {
            std::vector<float> uv(count * 2u);
            for (std::size_t i = 0; i < count; ++i) {
                uv[i * 2u + 0u] = geom.vertices[i].uv.x;
                uv[i * 2u + 1u] = geom.vertices[i].uv.y;
            }
            return uv;
        });
    }

    // TEXCOORD_1
    std::uint8_t uv_state = 0;
    if (geom.cpu_uv2s) {
        if (!attributes.contains("TEXCOORD_0"))
            attributes["TEXCOORD_0"] = zero_uv_accessor(ctx, count);
        attributes["TEXCOORD_1"] = float_accessor(ctx, gkey + "uv1", 2, count, false, [&] {
            std::vector<float> uv2(count * 2u);
            for (std::size_t i = 0; i < count; ++i) {
                uv2[i * 2u + 0u] = geom.vertices[i].uv2.x;
                uv2[i * 2u + 1u] = geom.vertices[i].uv2.y;
            }
            return uv2;
        });
        uv_state = 1;
    }

    // COLOR_0
    if (geom.has_vertex_colors && (mesh.authored_sign > 0 || mesh.gltf_cpu_colors_retained)) {
        attributes["COLOR_0"] = float_accessor(ctx, gkey + "col0", 4, count, false, [&] {
            std::vector<float> col(count * 4u);
            for (std::size_t i = 0; i < count; ++i) {
                col[i * 4u + 0u] = geom.vertices[i].color.x;
                col[i * 4u + 1u] = geom.vertices[i].color.y;
                col[i * 4u + 2u] = geom.vertices[i].color.z;
                col[i * 4u + 3u] = geom.vertices[i].color.w;
            }
            return col;
        });
    }

    json primitive = {{"attributes", std::move(attributes)}};

    // Indices
    const bool flip = needs_winding_flip(mesh.authored_sign, convert);
    const std::string idx_key = gkey + (flip ? "idx-rev" : "idx");
    std::size_t idx_acc = 0;
    if (const auto it = ctx.accessor_cache.find(idx_key); it != ctx.accessor_cache.end()) {
        idx_acc = it->second;
    } else {
        std::vector<std::uint32_t> indices = geom.indices;
        if (flip && geom.topology == MeshTopology::triangles) {
            const std::size_t tris = indices.size() / 3u;
            for (std::size_t t = 0; t < tris; ++t)
                std::swap(indices[t * 3u + 1u], indices[t * 3u + 2u]);
        }
        std::uint32_t max_idx = 0;
        for (const std::uint32_t v : indices)
            max_idx = std::max(max_idx, v);
        if (max_idx < 65535u) {
            std::vector<std::uint16_t> narrow(indices.size());
            for (std::size_t i = 0; i < indices.size(); ++i)
                narrow[i] = static_cast<std::uint16_t>(indices[i]);
            const std::size_t bv = ctx.buffers.add_buffer_view(
                narrow.data(), narrow.size() * sizeof(std::uint16_t), kElementArrayBuffer);
            idx_acc =
                ctx.buffers.add_accessor(bv, kComponentUnsignedShort, narrow.size(), "SCALAR");
        } else {
            const std::size_t bv = ctx.buffers.add_buffer_view(
                indices.data(), indices.size() * sizeof(std::uint32_t), kElementArrayBuffer);
            idx_acc =
                ctx.buffers.add_accessor(bv, kComponentUnsignedInt, indices.size(), "SCALAR");
        }
        ctx.accessor_cache.emplace(idx_key, idx_acc);
    }
    primitive["indices"] = idx_acc;

    // Morph targets
    std::vector<double> weights;
    if (!geom.morph_positions.empty()) {
        bool all_fit = true;
        for (const auto& tp : geom.morph_positions) {
            if (tp.size() != count) {
                all_fit = false;
                break;
            }
        }
        if (all_fit) {
            json targets = json::array();
            for (std::size_t ti = 0; ti < geom.morph_positions.size(); ++ti) {
                json target = json::object();
                target["POSITION"] = float_accessor(
                    ctx,
                    gkey + "mp" + std::to_string(ti) + (convert ? "-c" : ""),
                    3, count, true, [&] {
                        std::vector<float> dp(count * 3u);
                        for (std::size_t i = 0; i < count; ++i) {
                            dp[i * 3u + 0u] = convert ? -geom.morph_positions[ti][i].x
                                                      : geom.morph_positions[ti][i].x;
                            dp[i * 3u + 1u] = geom.morph_positions[ti][i].y;
                            dp[i * 3u + 2u] = geom.morph_positions[ti][i].z;
                        }
                        return dp;
                    });
                if (ti < geom.morph_normals.size() && geom.morph_normals[ti].size() == count) {
                    target["NORMAL"] = float_accessor(
                        ctx,
                        gkey + "mn" + std::to_string(ti) + (convert ? "-c" : ""),
                        3, count, false, [&] {
                            std::vector<float> dn(count * 3u);
                            for (std::size_t i = 0; i < count; ++i) {
                                dn[i * 3u + 0u] = convert ? -geom.morph_normals[ti][i].x
                                                          : geom.morph_normals[ti][i].x;
                                dn[i * 3u + 1u] = geom.morph_normals[ti][i].y;
                                dn[i * 3u + 2u] = geom.morph_normals[ti][i].z;
                            }
                            return dn;
                        });
                }
                targets.push_back(std::move(target));
            }
            primitive["targets"] = std::move(targets);
            weights.resize(geom.morph_positions.size(), 0.0);
            for (std::size_t ti = 0; ti < weights.size(); ++ti) {
                if (ti < mesh.morph_storage_weights.size())
                    weights[ti] = static_cast<double>(mesh.morph_storage_weights[ti]);
                else if (mesh.morph_targets && ti < mesh.morph_targets->weights.size())
                    weights[ti] = static_cast<double>(mesh.morph_targets->weights[ti]);
            }
        }
    }

    return ExportedPrimitive{std::move(primitive), uv_state, std::move(weights), count};
}

void write_trs(json& out, bool convert, const Vec3d& pos, const std::array<double, 4>& q,
               const Vec3& scale) {
    if (!nearly_equal_3(pos.x, pos.y, pos.z, 0.0, 0.0, 0.0, kOmitEpsilon)) {
        out["translation"] = json::array({convert ? -pos.x : pos.x, pos.y, pos.z});
    }
    const auto r = convert ? convert_rotation(q[0], q[1], q[2], q[3])
                           : normalize_quat(q[0], q[1], q[2], q[3], 1e-6);
    if (!is_identity_rotation(r))
        out["rotation"] = json::array({r[0], r[1], r[2], r[3]});
    if (!nearly_equal_3(scale.x, scale.y, scale.z, 1.0, 1.0, 1.0, kOmitEpsilon)) {
        out["scale"] = json::array({static_cast<double>(scale.x), static_cast<double>(scale.y),
                                    static_cast<double>(scale.z)});
    }
}

std::optional<NodeKey> parent_of(const Engine& engine, NodeKey key) {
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

bool is_loader_root(const Engine& engine, NodeKey key) {
    if (key.is_mesh)
        return false;
    const TransformNodeRecord& tn = engine.transform_nodes[key.index];
    if (!tn.gltf_scaffolding_root || tn.local_matrix.has_value())
        return false;
    const auto q = node_quaternion(tn.rotation, tn.rotation_quaternion, tn.has_rotation_quaternion);
    return nearly_equal_3(tn.position.x, tn.position.y, tn.position.z, 0.0, 0.0, 0.0,
                          kOmitEpsilon) &&
           nearly_equal_4(q[0], q[1], q[2], q[3], 0.0, 0.0, 0.0, 1.0, kOmitEpsilon) &&
           nearly_equal_3(tn.scaling.x, tn.scaling.y, tn.scaling.z, kRightHanded ? 1.0 : -1.0, 1.0,
                          1.0, kOmitEpsilon);
}

bool is_identity_trs(const Engine& engine, NodeKey key) {
    if (key.is_mesh) {
        const MeshRecord& m = engine.meshes[key.index];
        const auto q =
            node_quaternion(m.rotation, m.rotation_quaternion, m.has_rotation_quaternion);
        return nearly_equal_3(m.position.x, m.position.y, m.position.z, 0.0, 0.0, 0.0,
                              kOmitEpsilon) &&
               is_identity_rotation(q) &&
               nearly_equal_3(m.scaling.x, m.scaling.y, m.scaling.z, 1.0, 1.0, 1.0, kOmitEpsilon);
    }
    return false;
}

using ExtraChildrenMap = std::unordered_map<NodeKey, std::vector<NodeKey>, NodeKeyHash>;

std::vector<NodeKey> children_of(const Engine& engine, NodeKey key,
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

bool can_fold_mesh(const Engine& engine, NodeKey child, std::optional<NodeKey> first,
                   const ExtraChildrenMap& extras) {
    if (!child.is_mesh)
        return false;
    const MeshRecord& m = engine.meshes[child.index];
    if (!m.children.empty() || extras.contains(child) || !is_identity_trs(engine, child))
        return false;
    if (!first)
        return true;
    const MeshRecord& fm = engine.meshes[first->index];
    const auto& gm = engine.geometries[m.geometry];
    const auto& gfm = engine.geometries[fm.geometry];
    if (gm.morph_positions.size() != gfm.morph_positions.size())
        return false;
    return m.morph_storage_weights == fm.morph_storage_weights;
}

std::optional<std::size_t> export_node(ExportContext& ctx, NodeKey key, bool convert,
                                       const ExtraChildrenMap& extras) {
    if (ctx.node_index.contains(key))
        return std::nullopt;
    json out = json::object();
    const std::string& node_name =
        key.is_mesh ? ctx.engine.meshes[key.index].name : ctx.engine.transform_nodes[key.index].name;
    if (!node_name.empty())
        out["name"] = node_name;
    const std::size_t index = ctx.nodes.size();
    ctx.nodes.push_back(json::object());
    ctx.node_index.emplace(key, index);

    const std::vector<NodeKey> children = children_of(ctx.engine, key, extras);
    std::vector<NodeKey> contributors;
    std::vector<NodeKey> rest;
    if (key.is_mesh) {
        contributors.push_back(key);
        rest = children;
    } else {
        for (const NodeKey child : children) {
            const std::optional<NodeKey> first =
                contributors.empty() ? std::nullopt : std::optional<NodeKey>(contributors.front());
            if (can_fold_mesh(ctx.engine, child, first, extras)) {
                contributors.push_back(child);
                ctx.node_index.emplace(child, index);
            } else {
                rest.push_back(child);
            }
        }
    }

    if (key.is_mesh) {
        const MeshRecord& m = ctx.engine.meshes[key.index];
        write_trs(out, convert, m.position,
                  node_quaternion(m.rotation, m.rotation_quaternion, m.has_rotation_quaternion),
                  m.scaling);
    } else {
        const TransformNodeRecord& tn = ctx.engine.transform_nodes[key.index];
        if (tn.local_matrix) {
            json mat = json::array();
            for (std::size_t i = 0; i < 16; ++i) {
                const std::size_t row = i & 3u;
                const std::size_t col = i >> 2u;
                const double v = static_cast<double>((*tn.local_matrix)[i]);
                mat.push_back(convert && ((row == 0) != (col == 0)) ? -v : v);
            }
            out["matrix"] = std::move(mat);
        } else {
            write_trs(
                out, convert, tn.position,
                node_quaternion(tn.rotation, tn.rotation_quaternion, tn.has_rotation_quaternion),
                tn.scaling);
        }
    }

    if (!contributors.empty()) {
        json primitives = json::array();
        std::vector<double> weights;
        std::string mesh_name;
        for (const NodeKey contrib : contributors) {
            auto exported = export_primitive(ctx, MeshHandle{contrib.index}, convert);
            if (!exported)
                continue;
            const MeshRecord& m = ctx.engine.meshes[contrib.index];
            if (mesh_name.empty() && !m.name.empty())
                mesh_name = m.name;
            if (const auto mat_idx = export_material(ctx, m.material, exported->uv_state)) {
                exported->primitive["material"] = *mat_idx;
                if (ctx.materials_using_uv0.contains(*mat_idx) &&
                    !exported->primitive["attributes"].contains("TEXCOORD_0")) {
                    exported->primitive["attributes"]["TEXCOORD_0"] =
                        zero_uv_accessor(ctx, exported->vertex_count);
                }
            }
            primitives.push_back(std::move(exported->primitive));
            if (weights.empty() && !exported->weights.empty())
                weights = std::move(exported->weights);
        }
        if (!primitives.empty()) {
            json sig_obj = {{"primitives", primitives}, {"weights", weights}, {"name", mesh_name}};
            const std::string sig = sig_obj.dump();
            std::size_t mesh_index = 0;
            if (const auto it = ctx.mesh_cache.find(sig); it != ctx.mesh_cache.end()) {
                mesh_index = it->second;
            } else {
                json gltf_mesh = {{"primitives", std::move(primitives)}};
                if (!mesh_name.empty())
                    gltf_mesh["name"] = mesh_name;
                if (!weights.empty())
                    gltf_mesh["weights"] = weights;
                mesh_index = ctx.meshes.size();
                ctx.meshes.push_back(std::move(gltf_mesh));
                ctx.mesh_cache.emplace(sig, mesh_index);
            }
            out["mesh"] = mesh_index;
        }
    }

    json child_indices = json::array();
    for (const NodeKey child : rest) {
        if (const auto ci = export_node(ctx, child, convert, extras))
            child_indices.push_back(*ci);
    }
    if (!child_indices.empty())
        out["children"] = std::move(child_indices);

    ctx.nodes[index] = std::move(out);
    return index;
}

void write_u32_le(std::vector<std::uint8_t>& out, std::uint32_t value) {
    out.push_back(static_cast<std::uint8_t>(value & 0xFFu));
    out.push_back(static_cast<std::uint8_t>((value >> 8u) & 0xFFu));
    out.push_back(static_cast<std::uint8_t>((value >> 16u) & 0xFFu));
    out.push_back(static_cast<std::uint8_t>((value >> 24u) & 0xFFu));
}

} // namespace

std::vector<std::uint8_t> export_scene_as_glb_bytes(Scene& scene) {
    if (!scene.engine)
        throw std::runtime_error("exportSceneAsGlb requires a live engine.");
    const Engine& engine = *scene.engine;
    ExportContext ctx(engine);

    // Collect roots & parent-only extras (export-nodes.ts#collectRoots).
    ExtraChildrenMap extras;
    std::vector<NodeKey> found;
    std::unordered_set<NodeKey, NodeKeyHash> seen_roots;
    std::unordered_set<NodeKey, NodeKeyHash> recorded_extras;

    const auto is_listed = [&](NodeKey parent, NodeKey child) -> bool {
        if (parent.is_mesh) {
            for (const MeshHandle mh : engine.meshes[parent.index].children)
                if (child.is_mesh && mh.value == child.index)
                    return true;
            return false;
        }
        for (const TransformNodeChild& ch : engine.transform_nodes[parent.index].children) {
            if (child.is_mesh) {
                if (const auto* mh = std::get_if<MeshHandle>(&ch); mh && mh->value == child.index)
                    return true;
            } else {
                if (const auto* th = std::get_if<TransformNodeHandle>(&ch);
                    th && th->value == child.index)
                    return true;
            }
        }
        return false;
    };

    const auto topmost = [&](NodeKey start) -> NodeKey {
        NodeKey node = start;
        std::unordered_set<NodeKey, NodeKeyHash> path;
        for (;;) {
            path.insert(node);
            const auto p = parent_of(engine, node);
            if (!p || path.contains(*p))
                return node;
            if (!recorded_extras.contains(node) && !is_listed(*p, node)) {
                recorded_extras.insert(node);
                extras[*p].push_back(node);
            }
            node = *p;
        }
    };

    for (const MeshHandle mh : scene.meshes) {
        if (mh.value >= engine.meshes.size() || engine.meshes[mh.value].retired)
            continue;
        const NodeKey root = topmost(NodeKey{true, mh.value});
        if (seen_roots.insert(root).second)
            found.push_back(root);
    }

    struct RootEntry {
        NodeKey key;
        bool convert = false;
    };
    std::vector<RootEntry> roots;
    for (const NodeKey node : found) {
        if (is_loader_root(engine, node)) {
            for (const NodeKey child : children_of(engine, node, extras))
                roots.push_back(RootEntry{child, false});
        } else {
            roots.push_back(RootEntry{node, !kRightHanded});
        }
    }

    for (const RootEntry& root : roots) {
        if (const auto idx = export_node(ctx, root.key, root.convert, extras))
            ctx.scene_nodes.push_back(*idx);
    }

    // Encode PNG images into BIN buffer views (export-images.ts#encodeImages).
    for (std::size_t i = 0; i < ctx.image_pixels.size(); ++i) {
        const auto& img = ctx.image_pixels[i];
        const pal::EncodedImage png =
            pal::encode_image(img.rgba, img.width, img.height, "image/png", std::nullopt);
        const std::size_t bv = ctx.buffers.add_buffer_view(png.bytes.data(), png.bytes.size());
        ctx.images[i]["bufferView"] = bv;
    }

    while ((ctx.buffers.bin.size() & 3u) != 0u)
        ctx.buffers.bin.push_back(0u);

    // Assemble glTF 2.0 JSON document (export-gltf.ts#assembleDocument).
    json doc = {{"asset", {{"version", "2.0"}, {"generator", "Babylon Lite"}}}};
    if (!ctx.extensions_used.empty())
        doc["extensionsUsed"] = ctx.extensions_used;
    if (!ctx.scene_nodes.empty()) {
        doc["scene"] = 0;
        doc["scenes"] = json::array({json{{"nodes", ctx.scene_nodes}}});
    }
    if (!ctx.nodes.empty())
        doc["nodes"] = std::move(ctx.nodes);
    if (!ctx.meshes.empty())
        doc["meshes"] = std::move(ctx.meshes);
    if (!ctx.materials.empty())
        doc["materials"] = std::move(ctx.materials);
    if (!ctx.textures.empty())
        doc["textures"] = std::move(ctx.textures);
    if (!ctx.images.empty())
        doc["images"] = std::move(ctx.images);
    if (!ctx.buffers.accessors.empty())
        doc["accessors"] = std::move(ctx.buffers.accessors);
    if (!ctx.buffers.buffer_views.empty())
        doc["bufferViews"] = std::move(ctx.buffers.buffer_views);
    if (!ctx.buffers.bin.empty())
        doc["buffers"] = json::array({json{{"byteLength", ctx.buffers.bin.size()}}});

    std::string json_text = doc.dump();
    while ((json_text.size() & 3u) != 0u)
        json_text.push_back(' ');

    const std::uint32_t json_len = static_cast<std::uint32_t>(json_text.size());
    const std::uint32_t bin_len = static_cast<std::uint32_t>(ctx.buffers.bin.size());
    const std::uint32_t total_len = 12u + 8u + json_len + 8u + bin_len;

    std::vector<std::uint8_t> glb;
    glb.reserve(total_len);
    write_u32_le(glb, kGlbMagic);
    write_u32_le(glb, kGlbVersion);
    write_u32_le(glb, total_len);
    write_u32_le(glb, json_len);
    write_u32_le(glb, kChunkJson);
    glb.insert(glb.end(), json_text.begin(), json_text.end());
    write_u32_le(glb, bin_len);
    write_u32_le(glb, kChunkBin);
    glb.insert(glb.end(), ctx.buffers.bin.begin(), ctx.buffers.bin.end());
    return glb;
}

} // namespace bbl
`;
    return {
        modulePath: "src/export-gltf/export-gltf.ts",
        symbolName: "exportSceneAsGlb",
        header: "",
        source,
    };
}
