/**
 * Runtime binary GLB loader (`loadGltf(engine, blob | arrayBuffer)`).
 *
 * Reuses the pinned GLB container parser (`upstream::parse_glb_container`) and
 * pinned PBR material defaults (`pbrMaterialRecordSeedCpp`) to load standard
 * self-contained glTF 2.0 GLB assets produced at runtime (such as by
 * `exportSceneAsGlb`).
 */
import type { LoweredSource, LoweringContext } from "./context.js";
import { lowerGltfFactorBake } from "./gltf/factor-bake.js";
import { pbrMaterialRecordSeedCpp } from "./pinned-material-defaults.js";

export function lowerGltfRuntimeLoader(
    context: LoweringContext,
): LoweredSource {
    const rightHanded = context.store.rightHanded();
    const factorBake = lowerGltfFactorBake(
        context.sourceFile("src/math/color.ts"),
    );
    const provenance = context.provenance(
        "src/loader-gltf/load-gltf.ts",
        "loadGltf (runtime Blob/ArrayBuffer)",
        [
            "src/loader-gltf/gltf-glb-parser.ts",
            "src/loader-gltf/gltf-parser.ts",
            "src/loader-gltf/gltf-pbr-builder.ts",
            "src/loader-gltf/gltf-feature-primitive.ts",
            "src/loader-gltf/gltf-ext-uv-transform.ts",
        ].join(", "),
    );
    const seed = pbrMaterialRecordSeedCpp("material", "        ");
    const source = `// ${provenance}
#include <bblite/pal_image.hpp>
#include <bblite/runtime.hpp>
#include <bblite/upstream/gltf_glb_parser.hpp>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace bbl {
namespace {

constexpr bool kRightHanded = ${rightHanded ? "true" : "false"};
using json = nlohmann::json;
using Mat4 = std::array<float, 16>;

${factorBake}

Mat4 identity_mat4() {
    return {1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f,
            0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 0.0f, 1.0f};
}

Mat4 compose_trs(const Vec3d& t, const Vec4& q, const Vec3& s) {
    const float x = q.x;
    const float y = q.y;
    const float z = q.z;
    const float w = q.w;
    const float x2 = x + x;
    const float y2 = y + y;
    const float z2 = z + z;
    const float xx = x * x2;
    const float xy = x * y2;
    const float xz = x * z2;
    const float yy = y * y2;
    const float yz = y * z2;
    const float zz = z * z2;
    const float wx = w * x2;
    const float wy = w * y2;
    const float wz = w * z2;
    return {
        (1.0f - (yy + zz)) * s.x,
        (xy + wz) * s.x,
        (xz - wy) * s.x,
        0.0f,
        (xy - wz) * s.y,
        (1.0f - (xx + zz)) * s.y,
        (yz + wx) * s.y,
        0.0f,
        (xz + wy) * s.z,
        (yz - wx) * s.z,
        (1.0f - (xx + yy)) * s.z,
        0.0f,
        static_cast<float>(t.x),
        static_cast<float>(t.y),
        static_cast<float>(t.z),
        1.0f,
    };
}

Mat4 multiply_mat4(const Mat4& a, const Mat4& b) {
    Mat4 out{};
    for (std::size_t col = 0; col < 4; ++col) {
        for (std::size_t row = 0; row < 4; ++row) {
            float sum = 0.0f;
            for (std::size_t k = 0; k < 4; ++k)
                sum += a[k * 4u + row] * b[col * 4u + k];
            out[col * 4u + row] = sum;
        }
    }
    return out;
}

double mat4_determinant3(const Mat4& m) {
    const double m00 = static_cast<double>(m[0]);
    const double m10 = static_cast<double>(m[1]);
    const double m20 = static_cast<double>(m[2]);
    const double m01 = static_cast<double>(m[4]);
    const double m11 = static_cast<double>(m[5]);
    const double m21 = static_cast<double>(m[6]);
    const double m02 = static_cast<double>(m[8]);
    const double m12 = static_cast<double>(m[9]);
    const double m22 = static_cast<double>(m[10]);
    return m00 * (m11 * m22 - m12 * m21) - m01 * (m10 * m22 - m12 * m20) +
           m02 * (m10 * m21 - m11 * m20);
}

struct BufferViewInfo {
    std::size_t offset = 0;
    std::size_t length = 0;
    std::size_t stride = 0;
};

struct AccessorInfo {
    std::size_t buffer_view = 0;
    bool has_buffer_view = false;
    std::size_t byte_offset = 0;
    std::uint32_t component_type = 5126;
    std::size_t count = 0;
    std::size_t components = 1;
    bool normalized = false;
};

std::size_t component_size(std::uint32_t component_type) {
    switch (component_type) {
    case 5120:
    case 5121:
        return 1;
    case 5122:
    case 5123:
        return 2;
    case 5125:
    case 5126:
        return 4;
    default:
        throw std::runtime_error("Unsupported glTF accessor componentType.");
    }
}

std::size_t type_components(const std::string& type) {
    if (type == "SCALAR")
        return 1;
    if (type == "VEC2")
        return 2;
    if (type == "VEC3")
        return 3;
    if (type == "VEC4" || type == "MAT2")
        return 4;
    if (type == "MAT3")
        return 9;
    if (type == "MAT4")
        return 16;
    throw std::runtime_error("Unsupported glTF accessor type: " + type);
}

float read_accessor_float(const std::uint8_t* bin, std::size_t bin_len,
                          const std::vector<BufferViewInfo>& views, const AccessorInfo& acc,
                          std::size_t index, std::size_t comp) {
    if (!acc.has_buffer_view)
        return 0.0f;
    const BufferViewInfo& bv = views.at(acc.buffer_view);
    const std::size_t csize = component_size(acc.component_type);
    const std::size_t stride = bv.stride != 0 ? bv.stride : (csize * acc.components);
    const std::size_t offset = bv.offset + acc.byte_offset + index * stride + comp * csize;
    if (offset + csize > bin_len)
        throw std::runtime_error("glTF accessor out of BIN chunk bounds.");
    const std::uint8_t* ptr = bin + offset;
    switch (acc.component_type) {
    case 5126: {
        float v = 0.0f;
        std::memcpy(&v, ptr, sizeof(float));
        return v;
    }
    case 5121: {
        const std::uint8_t v = *ptr;
        return acc.normalized ? static_cast<float>(v) / 255.0f : static_cast<float>(v);
    }
    case 5120: {
        std::int8_t v = 0;
        std::memcpy(&v, ptr, 1);
        return acc.normalized ? std::max(static_cast<float>(v) / 127.0f, -1.0f)
                              : static_cast<float>(v);
    }
    case 5123: {
        std::uint16_t v = 0;
        std::memcpy(&v, ptr, sizeof(std::uint16_t));
        return acc.normalized ? static_cast<float>(v) / 65535.0f : static_cast<float>(v);
    }
    case 5122: {
        std::int16_t v = 0;
        std::memcpy(&v, ptr, sizeof(std::int16_t));
        return acc.normalized ? std::max(static_cast<float>(v) / 32767.0f, -1.0f)
                              : static_cast<float>(v);
    }
    case 5125: {
        std::uint32_t v = 0;
        std::memcpy(&v, ptr, sizeof(std::uint32_t));
        return static_cast<float>(v);
    }
    default:
        throw std::runtime_error("Unsupported glTF componentType.");
    }
}

std::uint32_t read_accessor_u32(const std::uint8_t* bin, std::size_t bin_len,
                                const std::vector<BufferViewInfo>& views, const AccessorInfo& acc,
                                std::size_t index) {
    if (!acc.has_buffer_view)
        return 0u;
    const BufferViewInfo& bv = views.at(acc.buffer_view);
    const std::size_t csize = component_size(acc.component_type);
    const std::size_t stride = bv.stride != 0 ? bv.stride : csize;
    const std::size_t offset = bv.offset + acc.byte_offset + index * stride;
    if (offset + csize > bin_len)
        throw std::runtime_error("glTF index accessor out of BIN chunk bounds.");
    const std::uint8_t* ptr = bin + offset;
    switch (acc.component_type) {
    case 5121:
        return static_cast<std::uint32_t>(*ptr);
    case 5123: {
        std::uint16_t v = 0;
        std::memcpy(&v, ptr, sizeof(std::uint16_t));
        return static_cast<std::uint32_t>(v);
    }
    case 5125: {
        std::uint32_t v = 0;
        std::memcpy(&v, ptr, sizeof(std::uint32_t));
        return v;
    }
    default:
        throw std::runtime_error("Unsupported glTF index componentType.");
    }
}

TextureSamplerState parse_sampler(const json& doc, const json& tex_obj) {
    TextureSamplerState sampler{};
    sampler.max_anisotropy = 4.0f;
    if (!tex_obj.contains("sampler") || !doc.contains("samplers"))
        return sampler;
    const auto idx = tex_obj["sampler"].get<std::size_t>();
    const auto& samplers = doc["samplers"];
    if (idx >= samplers.size())
        return sampler;
    const auto& s = samplers[idx];
    const auto wrap = [](int mode) {
        if (mode == 33071)
            return TextureAddressMode::clamp;
        if (mode == 33648)
            return TextureAddressMode::mirror;
        return TextureAddressMode::repeat;
    };
    if (s.contains("wrapS"))
        sampler.address_u = wrap(s["wrapS"].get<int>());
    if (s.contains("wrapT"))
        sampler.address_v = wrap(s["wrapT"].get<int>());
    const bool mag_linear = !s.contains("magFilter") || s["magFilter"].get<int>() != 9728;
    sampler.mag_filter = mag_linear ? TextureFilter::linear : TextureFilter::nearest;
    bool min_nearest = false;
    bool mip_nearest = false;
    bool no_mip = false;
    if (s.contains("minFilter")) {
        const int mf = s["minFilter"].get<int>();
        min_nearest = (mf % 2) == 0;
        mip_nearest = (mf == 9984 || mf == 9985);
        no_mip = (mf == 9728 || mf == 9729);
    }
    sampler.min_filter = min_nearest ? TextureFilter::nearest : TextureFilter::linear;
    sampler.mipmap_mode = mip_nearest ? TextureMipmapMode::nearest : TextureMipmapMode::linear;
    if (no_mip)
        sampler.max_lod = 0.0f;
    sampler.max_anisotropy = (mag_linear && !min_nearest && !mip_nearest && !no_mip) ? 4.0f : 1.0f;
    return sampler;
}

bool apply_texture_transform(const json& tex_info, TextureTransform& out) {
    if (!tex_info.contains("extensions"))
        return false;
    const auto& exts = tex_info["extensions"];
    if (!exts.contains("KHR_texture_transform"))
        return false;
    const auto& kt = exts["KHR_texture_transform"];
    bool any = false;
    if (kt.contains("scale") && kt["scale"].is_array() && kt["scale"].size() >= 2) {
        out.u_scale = kt["scale"][0].get<float>();
        out.v_scale = kt["scale"][1].get<float>();
        any = true;
    }
    if (kt.contains("offset") && kt["offset"].is_array() && kt["offset"].size() >= 2) {
        out.u_offset = kt["offset"][0].get<float>();
        out.v_offset = kt["offset"][1].get<float>();
        any = true;
    }
    if (kt.contains("rotation")) {
        out.rotation = kt["rotation"].get<float>();
        any = true;
    }
    return any;
}

TextureData make_1x1_texture(std::uint8_t r, std::uint8_t g, std::uint8_t b, std::uint8_t a,
                             bool srgb) {
    TextureData tex;
    tex.rgba_width = 1;
    tex.rgba_height = 1;
    tex.bytes = {r, g, b, a};
    tex.srgb = srgb;
    tex.sampler.max_anisotropy = 4.0f;
    return tex;
}

} // namespace

AssetHandle load_gltf_bytes(Engine& engine, std::span<const std::uint8_t> bytes) {
    js::ArrayBuffer buffer(std::vector<std::uint8_t>(bytes.begin(), bytes.end()));
    const upstream::ParsedGlbContainer parsed = upstream::parse_glb_container(buffer);
    const std::string_view json_view(
        reinterpret_cast<const char*>(buffer.data() + parsed.json_offset), parsed.json_length);
    const json doc = json::parse(json_view);

    const std::uint8_t* bin =
        parsed.bin_length > 0 ? (buffer.data() + parsed.bin_offset) : nullptr;
    const std::size_t bin_len = parsed.bin_length;

    std::vector<BufferViewInfo> views;
    if (doc.contains("bufferViews") && doc["bufferViews"].is_array()) {
        for (const auto& bv : doc["bufferViews"]) {
            BufferViewInfo info;
            info.offset = bv.value("byteOffset", std::size_t{0});
            info.length = bv.at("byteLength").get<std::size_t>();
            info.stride = bv.value("byteStride", std::size_t{0});
            views.push_back(info);
        }
    }

    std::vector<AccessorInfo> accessors;
    if (doc.contains("accessors") && doc["accessors"].is_array()) {
        for (const auto& acc : doc["accessors"]) {
            AccessorInfo info;
            if (acc.contains("bufferView")) {
                info.has_buffer_view = true;
                info.buffer_view = acc["bufferView"].get<std::size_t>();
            }
            info.byte_offset = acc.value("byteOffset", std::size_t{0});
            info.component_type = acc.at("componentType").get<std::uint32_t>();
            info.count = acc.at("count").get<std::size_t>();
            info.components = type_components(acc.at("type").get<std::string>());
            info.normalized = acc.value("normalized", false);
            accessors.push_back(info);
        }
    }

    // Decode embedded images on demand and cache RGBA pixels.
    std::vector<std::optional<pal::DecodedImage>> decoded_images;
    if (doc.contains("images") && doc["images"].is_array())
        decoded_images.resize(doc["images"].size());

    const auto load_texture_from_info = [&](const json& tex_info, bool srgb) -> TextureData {
        const auto tex_idx = tex_info.at("index").get<std::size_t>();
        const auto& tex_obj = doc.at("textures").at(tex_idx);
        const auto img_idx = tex_obj.at("source").get<std::size_t>();
        if (!decoded_images.at(img_idx)) {
            const auto& img_obj = doc.at("images").at(img_idx);
            if (!img_obj.contains("bufferView"))
                throw std::runtime_error("Runtime glTF load requires embedded bufferView images.");
            const BufferViewInfo& bv = views.at(img_obj["bufferView"].get<std::size_t>());
            if (!bin || bv.offset + bv.length > bin_len)
                throw std::runtime_error("glTF image bufferView out of BIN chunk bounds.");
            decoded_images[img_idx] =
                pal::decode_image(std::span<const std::uint8_t>{bin + bv.offset, bv.length});
        }
        const pal::DecodedImage& img = *decoded_images[img_idx];
        TextureData tex;
        tex.rgba_width = static_cast<std::uint32_t>(img.width);
        tex.rgba_height = static_cast<std::uint32_t>(img.height);
        tex.bytes = img.rgba;
        tex.srgb = srgb;
        tex.sampler = parse_sampler(doc, tex_obj);
        return tex;
    };

    // Build PBR materials matching gltf-pbr-builder.ts (always providing baseColor & ORM
    // textures — 1x1 factor-baked fallbacks when untextured — and specularAA = true).
    const auto build_material = [&](const json* mat_def) -> MaterialHandle {
        MaterialRecord material{};
${seed}
        material.standard_material = false;
        material.shader_material = false;
        material.node_material = false;
        material.runtime_gltf_material = true;
        material.specular_aa = true;
        material.occlusion_strength = 0.0f;

        std::array<double, 4> base_factor{1.0, 1.0, 1.0, 1.0};
        double metallic = 1.0;
        double roughness = 1.0;
        bool has_base_image = false;
        bool has_mr_image = false;

        if (mat_def) {
            if (mat_def->contains("name") && (*mat_def)["name"].is_string())
                material.name = (*mat_def)["name"].get<std::string>();
            if (mat_def->contains("pbrMetallicRoughness") &&
                (*mat_def)["pbrMetallicRoughness"].is_object()) {
                const auto& pmr = (*mat_def)["pbrMetallicRoughness"];
                if (pmr.contains("baseColorFactor") && pmr["baseColorFactor"].is_array() &&
                    pmr["baseColorFactor"].size() >= 4) {
                    for (std::size_t i = 0; i < 4; ++i)
                        base_factor[i] = pmr["baseColorFactor"][i].get<double>();
                }
                metallic = pmr.value("metallicFactor", 1.0);
                roughness = pmr.value("roughnessFactor", 1.0);
                if (pmr.contains("baseColorTexture") && pmr["baseColorTexture"].is_object()) {
                    has_base_image = true;
                    material.base_color_texture =
                        load_texture_from_info(pmr["baseColorTexture"], true);
                    if (apply_texture_transform(pmr["baseColorTexture"],
                                                material.base_color_transform)) {
                        material.has_uv_transform = true;
                    }
                }
                if (pmr.contains("metallicRoughnessTexture") &&
                    pmr["metallicRoughnessTexture"].is_object()) {
                    has_mr_image = true;
                    material.metallic_roughness_texture =
                        load_texture_from_info(pmr["metallicRoughnessTexture"], false);
                    if (apply_texture_transform(pmr["metallicRoughnessTexture"],
                                                material.orm_transform)) {
                        material.has_uv_transform = true;
                    }
                }
            }
            if (mat_def->contains("normalTexture") && (*mat_def)["normalTexture"].is_object()) {
                const auto& nt = (*mat_def)["normalTexture"];
                material.normal_texture = load_texture_from_info(nt, false);
                material.normal_texture_scale = nt.value("scale", 1.0f);
                if (apply_texture_transform(nt, material.normal_transform))
                    material.has_uv_transform = true;
            }
            if (mat_def->contains("occlusionTexture") &&
                (*mat_def)["occlusionTexture"].is_object()) {
                const auto& ot = (*mat_def)["occlusionTexture"];
                material.has_occlusion_texture = true;
                material.occlusion_strength = ot.value("strength", 1.0f);
                material.occlusion_texture = load_texture_from_info(ot, false);
                if (apply_texture_transform(ot, material.occlusion_transform)) {
                    material.has_uv_transform = true;
                    material.has_occlusion_transform = true;
                } else {
                    material.occlusion_transform = material.orm_transform;
                }
            }
            if (mat_def->contains("emissiveTexture") && (*mat_def)["emissiveTexture"].is_object()) {
                const auto& et = (*mat_def)["emissiveTexture"];
                material.emissive_texture = load_texture_from_info(et, true);
                if (apply_texture_transform(et, material.emissive_transform))
                    material.has_uv_transform = true;
            }
            if (mat_def->contains("emissiveFactor") && (*mat_def)["emissiveFactor"].is_array() &&
                (*mat_def)["emissiveFactor"].size() >= 3) {
                material.emissive_factor = Color3{
                    (*mat_def)["emissiveFactor"][0].get<float>(),
                    (*mat_def)["emissiveFactor"][1].get<float>(),
                    (*mat_def)["emissiveFactor"][2].get<float>(),
                };
                if (material.emissive_factor.r != 0.0f || material.emissive_factor.g != 0.0f ||
                    material.emissive_factor.b != 0.0f)
                    material.has_emissive_color = true;
            }
            // The pin multiplies an emissive texture by a factor only when one is set.
            if (material.emissive_texture.has_image() && !material.has_emissive_color)
                material.emissive_factor = Color3{1.0f, 1.0f, 1.0f};
            const std::string alpha_mode = mat_def->value("alphaMode", std::string("OPAQUE"));
            if (alpha_mode == "BLEND") {
                material.alpha_mode = MaterialAlphaMode::blend;
                material.alpha = static_cast<float>(base_factor[3]);
            } else if (alpha_mode == "MASK") {
                material.alpha_mode = MaterialAlphaMode::mask;
                material.has_alpha_cutoff = true;
                material.alpha_cutoff = mat_def->value("alphaCutoff", 0.5f);
                material.alpha = static_cast<float>(base_factor[3]);
            }
            material.double_sided = mat_def->value("doubleSided", false);
            material.source_double_sided = material.double_sided;
            if (mat_def->contains("extensions") &&
                (*mat_def)["extensions"].contains("KHR_materials_unlit")) {
                material.unlit = true;
            }
        }

        if (has_base_image) {
            if (base_factor[0] != 1.0 || base_factor[1] != 1.0 || base_factor[2] != 1.0) {
                material.base_color_factor = Color4{static_cast<float>(base_factor[0]),
                                                    static_cast<float>(base_factor[1]),
                                                    static_cast<float>(base_factor[2]), 1.0f};
                material.source_base_color_factor = std::make_shared<std::vector<double>>(
                    std::initializer_list<double>{base_factor[0], base_factor[1], base_factor[2],
                                                  1.0});
                material.base_color_factor_written = true;
            }
        } else {
            material.base_color_texture = make_1x1_texture(
                linear_to_srgb_byte(base_factor[0]), linear_to_srgb_byte(base_factor[1]),
                linear_to_srgb_byte(base_factor[2]), 255u, true);
        }

        if (has_mr_image) {
            material.metallic_factor = static_cast<float>(metallic);
            material.roughness_factor = static_cast<float>(roughness);
        } else {
            const auto clamp_byte = [](double v) -> std::uint8_t {
                return static_cast<std::uint8_t>(std::lround(std::clamp(v, 0.0, 1.0) * 255.0));
            };
            material.metallic_roughness_texture =
                make_1x1_texture(255u, clamp_byte(roughness), clamp_byte(metallic), 255u, false);
            material.metallic_factor = 1.0f;
            material.roughness_factor = 1.0f;
        }

        const MaterialHandle handle{static_cast<std::uint32_t>(engine.materials.size())};
        engine.materials.push_back(std::move(material));
        return handle;
    };

    std::vector<MaterialHandle> materials;
    if (doc.contains("materials") && doc["materials"].is_array()) {
        materials.reserve(doc["materials"].size());
        for (const auto& mat_def : doc["materials"])
            materials.push_back(build_material(&mat_def));
    }
    std::optional<MaterialHandle> default_material;
    const auto material_for = [&](const json& primitive) -> MaterialHandle {
        if (primitive.contains("material"))
            return materials.at(primitive["material"].get<std::size_t>());
        if (!default_material)
            default_material = build_material(nullptr);
        return *default_material;
    };

    AssetRecord asset{};
    asset.has_synthetic_root = true;
    asset.root_scaling = Vec3d{kRightHanded ? 1.0 : -1.0, 1.0, 1.0};
    asset.root_node = create_transform_node(
        engine, "__root__", Vec3d{0.0, 0.0, 0.0}, Vec4{0.0f, 0.0f, 0.0f, 1.0f},
        Vec3{kRightHanded ? 1.0f : -1.0f, 1.0f, 1.0f});
    engine.transform_nodes[asset.root_node.value].gltf_scaffolding_root = true;
    if (doc.contains("asset") && doc["asset"].is_object() && doc["asset"].contains("extras"))
        engine.transform_nodes[asset.root_node.value].gltf_extras_json = doc["asset"]["extras"].dump();

    const std::size_t node_count =
        (doc.contains("nodes") && doc["nodes"].is_array()) ? doc["nodes"].size() : 0;
    asset.nodes.resize(node_count);
    std::vector<Mat4> local_matrices(node_count, identity_mat4());
    std::vector<int> parent_indices(node_count, -1);

    for (std::size_t ni = 0; ni < node_count; ++ni) {
        const auto& node = doc["nodes"][ni];
        const std::string name = node.contains("name") && node["name"].is_string()
                                     ? node["name"].get<std::string>()
                                     : ("node_" + std::to_string(ni));
        Vec3d t{0.0, 0.0, 0.0};
        Vec4 q{0.0f, 0.0f, 0.0f, 1.0f};
        Vec3 s{1.0f, 1.0f, 1.0f};
        if (node.contains("translation") && node["translation"].is_array() &&
            node["translation"].size() >= 3) {
            t = Vec3d{node["translation"][0].get<double>(), node["translation"][1].get<double>(),
                      node["translation"][2].get<double>()};
        }
        if (node.contains("rotation") && node["rotation"].is_array() &&
            node["rotation"].size() >= 4) {
            q = Vec4{node["rotation"][0].get<float>(), node["rotation"][1].get<float>(),
                     node["rotation"][2].get<float>(), node["rotation"][3].get<float>()};
        }
        if (node.contains("scale") && node["scale"].is_array() && node["scale"].size() >= 3) {
            s = Vec3{node["scale"][0].get<float>(), node["scale"][1].get<float>(),
                     node["scale"][2].get<float>()};
        }
        const TransformNodeHandle tn = create_transform_node(engine, name, t, q, s);
        if (node.contains("extras"))
            engine.transform_nodes[tn.value].gltf_extras_json = node["extras"].dump();
        if (node.contains("matrix") && node["matrix"].is_array() && node["matrix"].size() == 16) {
            js::F32Array mat_arr(16);
            for (std::size_t k = 0; k < 16; ++k) {
                const float v = node["matrix"][k].get<float>();
                mat_arr[k] = v;
                local_matrices[ni][k] = v;
            }
            engine.transform_nodes[tn.value].local_matrix = std::move(mat_arr);
        } else {
            local_matrices[ni] = compose_trs(t, q, s);
        }
        asset.nodes[ni] = tn;
        if (node.contains("children") && node["children"].is_array()) {
            for (const auto& ch : node["children"])
                parent_indices.at(ch.get<std::size_t>()) = static_cast<int>(ni);
        }
    }

    // Wire parent/children hierarchy matching load-gltf.ts#buildNodeHierarchy.
    std::vector<std::size_t> root_node_indices;
    if (doc.contains("scenes") && doc["scenes"].is_array() && !doc["scenes"].empty()) {
        const std::size_t scene_idx = doc.value("scene", std::size_t{0});
        const auto& sc = doc["scenes"].at(scene_idx);
        if (sc.contains("nodes") && sc["nodes"].is_array()) {
            for (const auto& rn : sc["nodes"])
                root_node_indices.push_back(rn.get<std::size_t>());
        }
    }
    for (const std::size_t rn : root_node_indices) {
        set_transform_node_parent(engine, asset.nodes[rn], asset.root_node);
        push_transform_node_child(engine, asset.root_node, asset.nodes[rn]);
    }
    for (std::size_t ni = 0; ni < node_count; ++ni) {
        const auto& node = doc["nodes"][ni];
        if (node.contains("children") && node["children"].is_array()) {
            for (const auto& ch : node["children"]) {
                const std::size_t ci = ch.get<std::size_t>();
                set_transform_node_parent(engine, asset.nodes[ci], asset.nodes[ni]);
                push_transform_node_child(engine, asset.nodes[ni], asset.nodes[ci]);
            }
        }
    }

    // Compute world matrices under GLTF_ROOT for load-time front-face winding.
    const Mat4 root_mat =
        compose_trs(Vec3d{0.0, 0.0, 0.0}, Vec4{0.0f, 0.0f, 0.0f, 1.0f},
                    Vec3{kRightHanded ? 1.0f : -1.0f, 1.0f, 1.0f});
    std::vector<Mat4> world_matrices(node_count, identity_mat4());
    std::vector<bool> world_ready(node_count, false);
    const auto compute_world = [&](auto&& self, std::size_t ni) -> Mat4 {
        if (world_ready[ni])
            return world_matrices[ni];
        const Mat4 parent_w =
            parent_indices[ni] >= 0 ? self(self, static_cast<std::size_t>(parent_indices[ni]))
                                    : root_mat;
        world_matrices[ni] = multiply_mat4(parent_w, local_matrices[ni]);
        world_ready[ni] = true;
        return world_matrices[ni];
    };

    std::size_t mesh_counter = 0;
    for (std::size_t ni = 0; ni < node_count; ++ni) {
        const auto& node = doc["nodes"][ni];
        if (!node.contains("mesh"))
            continue;
        const std::size_t mesh_idx = node["mesh"].get<std::size_t>();
        const auto& mesh_def = doc.at("meshes").at(mesh_idx);
        const Mat4 mesh_world = compute_world(compute_world, ni);
        const double det = mat4_determinant3(mesh_world);
        const bool source_clockwise = det > 0.0;
        const bool mirrored_world = det < 0.0;

        for (const auto& prim : mesh_def.at("primitives")) {
            const auto& attrs = prim.at("attributes");
            const AccessorInfo& pos_acc = accessors.at(attrs.at("POSITION").get<std::size_t>());
            const std::size_t vcount = pos_acc.count;

            ModelGeometry geometry{};
            geometry.owned_packed_geometry = true;
            geometry.vertices.resize(vcount);
            Vec3 bmin{std::numeric_limits<float>::infinity(),
                      std::numeric_limits<float>::infinity(),
                      std::numeric_limits<float>::infinity()};
            Vec3 bmax{-std::numeric_limits<float>::infinity(),
                      -std::numeric_limits<float>::infinity(),
                      -std::numeric_limits<float>::infinity()};
            for (std::size_t i = 0; i < vcount; ++i) {
                const float x = read_accessor_float(bin, bin_len, views, pos_acc, i, 0);
                const float y = read_accessor_float(bin, bin_len, views, pos_acc, i, 1);
                const float z = read_accessor_float(bin, bin_len, views, pos_acc, i, 2);
                geometry.vertices[i].position = Vec3{x, y, z};
                bmin.x = std::min(bmin.x, x);
                bmin.y = std::min(bmin.y, y);
                bmin.z = std::min(bmin.z, z);
                bmax.x = std::max(bmax.x, x);
                bmax.y = std::max(bmax.y, y);
                bmax.z = std::max(bmax.z, z);
            }
            if (vcount > 0) {
                geometry.bounds_min = bmin;
                geometry.bounds_max = bmax;
            }

            if (attrs.contains("NORMAL")) {
                const AccessorInfo& acc = accessors.at(attrs.at("NORMAL").get<std::size_t>());
                for (std::size_t i = 0; i < vcount; ++i) {
                    geometry.vertices[i].normal = Vec3{
                        read_accessor_float(bin, bin_len, views, acc, i, 0),
                        read_accessor_float(bin, bin_len, views, acc, i, 1),
                        read_accessor_float(bin, bin_len, views, acc, i, 2),
                    };
                }
            }
            if (attrs.contains("TANGENT")) {
                const AccessorInfo& acc = accessors.at(attrs.at("TANGENT").get<std::size_t>());
                geometry.has_tangents = true;
                geometry.cpu_tangents = engine.device_recovery != nullptr;
                for (std::size_t i = 0; i < vcount; ++i) {
                    geometry.vertices[i].tangent = Vec4{
                        read_accessor_float(bin, bin_len, views, acc, i, 0),
                        read_accessor_float(bin, bin_len, views, acc, i, 1),
                        read_accessor_float(bin, bin_len, views, acc, i, 2),
                        read_accessor_float(bin, bin_len, views, acc, i, 3),
                    };
                }
            }
            geometry.has_uvs = attrs.contains("TEXCOORD_0");
            if (geometry.has_uvs) {
                const AccessorInfo& acc = accessors.at(attrs.at("TEXCOORD_0").get<std::size_t>());
                for (std::size_t i = 0; i < vcount; ++i) {
                    geometry.vertices[i].uv = Vec2{
                        read_accessor_float(bin, bin_len, views, acc, i, 0),
                        read_accessor_float(bin, bin_len, views, acc, i, 1),
                    };
                }
            }
            if (attrs.contains("TEXCOORD_1")) {
                const AccessorInfo& acc = accessors.at(attrs.at("TEXCOORD_1").get<std::size_t>());
                geometry.cpu_uv2s = true;
                for (std::size_t i = 0; i < vcount; ++i) {
                    geometry.vertices[i].uv2 = Vec2{
                        read_accessor_float(bin, bin_len, views, acc, i, 0),
                        read_accessor_float(bin, bin_len, views, acc, i, 1),
                    };
                }
            }
            if (attrs.contains("COLOR_0")) {
                const AccessorInfo& acc = accessors.at(attrs.at("COLOR_0").get<std::size_t>());
                geometry.has_vertex_colors = true;
                geometry.cpu_colors = engine.device_recovery != nullptr;
                for (std::size_t i = 0; i < vcount; ++i) {
                    geometry.vertices[i].color = Vec4{
                        read_accessor_float(bin, bin_len, views, acc, i, 0),
                        read_accessor_float(bin, bin_len, views, acc, i, 1),
                        read_accessor_float(bin, bin_len, views, acc, i, 2),
                        acc.components >= 4
                            ? read_accessor_float(bin, bin_len, views, acc, i, 3)
                            : 1.0f,
                    };
                }
            }

            if (prim.contains("indices")) {
                const AccessorInfo& idx_acc =
                    accessors.at(prim.at("indices").get<std::size_t>());
                geometry.indices.resize(idx_acc.count);
                for (std::size_t i = 0; i < idx_acc.count; ++i)
                    geometry.indices[i] = read_accessor_u32(bin, bin_len, views, idx_acc, i);
            } else {
                geometry.indices.resize(vcount);
                for (std::size_t i = 0; i < vcount; ++i)
                    geometry.indices[i] = static_cast<std::uint32_t>(i);
            }

            // Morph targets
            std::vector<float> morph_weights;
            if (prim.contains("targets") && prim["targets"].is_array() &&
                !prim["targets"].empty()) {
                const auto& targets = prim["targets"];
                for (const auto& t : targets) {
                    auto& mp = geometry.morph_positions.emplace_back(vcount);
                    if (t.contains("POSITION")) {
                        const AccessorInfo& acc =
                            accessors.at(t.at("POSITION").get<std::size_t>());
                        for (std::size_t i = 0; i < vcount; ++i) {
                            mp[i] = Vec3{
                                read_accessor_float(bin, bin_len, views, acc, i, 0),
                                read_accessor_float(bin, bin_len, views, acc, i, 1),
                                read_accessor_float(bin, bin_len, views, acc, i, 2),
                            };
                        }
                    }
                    auto& mn = geometry.morph_normals.emplace_back(vcount);
                    if (t.contains("NORMAL")) {
                        const AccessorInfo& acc = accessors.at(t.at("NORMAL").get<std::size_t>());
                        for (std::size_t i = 0; i < vcount; ++i) {
                            mn[i] = Vec3{
                                read_accessor_float(bin, bin_len, views, acc, i, 0),
                                read_accessor_float(bin, bin_len, views, acc, i, 1),
                                read_accessor_float(bin, bin_len, views, acc, i, 2),
                            };
                        }
                    }
                }
                morph_weights.assign(targets.size(), 0.0f);
                const json* w_src =
                    (node.contains("weights") && node["weights"].is_array())
                        ? &node["weights"]
                        : ((mesh_def.contains("weights") && mesh_def["weights"].is_array())
                               ? &mesh_def["weights"]
                               : nullptr);
                if (w_src) {
                    for (std::size_t ti = 0; ti < morph_weights.size() && ti < w_src->size(); ++ti)
                        morph_weights[ti] = (*w_src)[ti].get<float>();
                }
            }

            const std::uint32_t geometry_slot = store_geometry_record(engine, std::move(geometry));
            MeshRecord record{};
            record.name = mesh_def.contains("name") && mesh_def["name"].is_string() &&
                                  !mesh_def["name"].get<std::string>().empty()
                              ? mesh_def["name"].get<std::string>()
                              : ("gltf_mesh_" + std::to_string(mesh_counter));
            record.scene_node_name = engine.transform_nodes[asset.nodes[ni].value].name;
            record.geometry = geometry_slot;
            record.has_bounds = true;
            record.material = material_for(prim);
            record.authored_sign = -1;
            record.gltf_cpu_colors_retained = engine.device_recovery != nullptr;
            record.runtime_attribute_features = true;
            record.authored_clockwise_front_face = (source_clockwise != mirrored_world);
            record.clockwise_front_face = source_clockwise;
            if (prim.contains("extras"))
                record.gltf_extras_json = prim["extras"].dump();
            else if (mesh_def.contains("extras"))
                record.gltf_extras_json = mesh_def["extras"].dump();
            else if (node.contains("extras"))
                record.gltf_extras_json = node["extras"].dump();

            if (!morph_weights.empty()) {
                record.morph_targets_attached = true;
                record.gpu_deformation = true;
                record.morph_storage_weights = morph_weights;
                for (std::size_t ti = 0; ti < morph_weights.size() && ti < 4u; ++ti)
                    record.morph_weights[ti] = morph_weights[ti];
                ++record.morph_weights_version;
            }

            const MeshHandle mesh_handle = store_mesh_record(engine, std::move(record));
            if (!morph_weights.empty()) {
                auto morph = std::make_shared<MorphTargetData>();
                morph->vertex_count = static_cast<double>(vcount);
                morph->weights = morph_weights;
                morph->meshes.push_back(mesh_handle);
                engine.meshes[mesh_handle.value].morph_targets = std::move(morph);
            }
            set_mesh_transform_parent(engine, mesh_handle, asset.nodes[ni]);
            push_transform_node_child(engine, asset.nodes[ni], mesh_handle);
            asset.meshes.push_back(mesh_handle);
            ++mesh_counter;
        }
    }

    const AssetHandle asset_handle{static_cast<std::uint32_t>(engine.assets.size())};
    engine.transform_nodes[asset.root_node.value].import_owner = asset_handle;
    for (const TransformNodeHandle& tn : asset.nodes)
        engine.transform_nodes[tn.value].import_owner = asset_handle;
    for (const MeshHandle& mh : asset.meshes)
        engine.meshes[mh.value].import_owner = asset_handle;
    engine.assets.push_back(std::move(asset));
    return asset_handle;
}

} // namespace bbl
`;
    return {
        modulePath: "src/loader-gltf/load-gltf.ts",
        symbolName: "loadGltf (runtime Blob/ArrayBuffer)",
        header: "",
        source,
    };
}
