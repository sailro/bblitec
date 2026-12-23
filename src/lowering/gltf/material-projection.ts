import { floatLiteral } from "../../cpp-literals.js";
import {
    pbrMaterialRecordSeedCpp,
    pinnedDefaultColor3Cpp,
    pinnedDefaultNumber,
    pinnedDefaultVec2Cpp,
    type PinnedMaterialDefaultName,
} from "../pinned-material-defaults.js";

/**
 * Shared source-property to native-field transport for load and animation.
 *
 * `absent` is what the pin reads when the key is missing from a layer the
 * material has: the reading writer's own `?? <default>` (a
 * `pinned-material-defaults.ts` entry), another field where the pin's
 * fallback reads one, or null where the projection keeps what it wrote
 * before (the core emissive factor) or the pin's absent arm is not a
 * nullish default (`writeReflectanceUBO`'s `mrc ? mrc[i] : 1.0`).
 */
export const gltfMaterialPropertyFields = [
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "metallicFactor",
        field: "metallic_factor",
        absent: "pbrMetallicFactor",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "roughnessFactor",
        field: "roughness_factor",
        absent: "pbrRoughnessFactor",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "reflectance",
        field: "reflectance",
        absent: "pbrReflectance",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "normalTextureScale",
        field: "normal_texture_scale",
        absent: "pbrNormalTextureScale",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "occlusionStrength",
        field: "occlusion_strength",
        absent: "occlusionStrength",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "_alphaCutOff",
        field: "alpha_cutoff",
        absent: "alphaCutOff",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "alpha",
        field: "alpha",
        absent: "pbrAlpha",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "_metallicF0Factor",
        field: "metallic_f0_factor",
        absent: "metallicF0Factor",
    },
    {
        kind: "number",
        owner: "props",
        path: [],
        key: "_specularWeight",
        field: "specular_weight",
        absent: { field: "metallic_f0_factor" },
    },
    {
        kind: "number",
        owner: "refraction",
        path: ["_subsurface", "refraction"],
        key: "indexOfRefraction",
        field: "index_of_refraction",
        absent: "transmissionIndexOfRefraction",
    },
    {
        kind: "number",
        owner: "refraction",
        path: ["_subsurface", "refraction"],
        key: "intensity",
        field: "transmission_factor",
        absent: "transmissionIntensity",
    },
    {
        kind: "number",
        owner: "refraction",
        path: ["_subsurface", "refraction"],
        key: "dispersion",
        field: "dispersion",
        absent: "dispersion",
    },
    {
        kind: "number",
        owner: "thickness",
        path: ["_subsurface", "thickness"],
        key: "max",
        field: "thickness",
        absent: "transmissionThicknessMax",
    },
    {
        kind: "number",
        owner: "tint",
        path: ["_subsurface", "tint"],
        key: "atDistance",
        field: "attenuation_distance",
        absent: "attenuationDistance",
    },
    {
        kind: "number",
        owner: "translucency",
        path: ["_subsurface", "translucency"],
        key: "intensity",
        field: "subsurface_intensity",
        absent: "subsurfaceIntensity",
    },
    {
        kind: "number",
        owner: "thickness",
        path: ["_subsurface", "thickness"],
        key: "min",
        field: "subsurface_minimum_thickness",
        absent: "subsurfaceMinimumThickness",
    },
    {
        kind: "number",
        owner: "thickness",
        path: ["_subsurface", "thickness"],
        key: "max",
        field: "subsurface_maximum_thickness",
        absent: "subsurfaceMaximumThickness",
    },
    {
        kind: "number",
        owner: "coat",
        path: ["_clearCoat"],
        key: "intensity",
        field: "clearcoat_intensity",
        absent: "clearcoatIntensity",
    },
    {
        kind: "number",
        owner: "coat",
        path: ["_clearCoat"],
        key: "roughness",
        field: "clearcoat_roughness",
        absent: "clearcoatRoughness",
    },
    {
        kind: "number",
        owner: "coat",
        path: ["_clearCoat"],
        key: "indexOfRefraction",
        field: "clearcoat_index_of_refraction",
        absent: "clearcoatIndexOfRefraction",
    },
    {
        kind: "number",
        owner: "coat",
        path: ["_clearCoat"],
        key: "bumpTextureScale",
        field: "clearcoat_normal_scale",
        absent: "clearcoatBumpTextureScale",
    },
    {
        kind: "number",
        owner: "sheen",
        path: ["_sheen"],
        key: "intensity",
        field: "sheen_intensity",
        absent: "sheenIntensity",
    },
    {
        kind: "number",
        owner: "sheen",
        path: ["_sheen"],
        key: "roughness",
        field: "sheen_roughness",
        absent: "sheenRoughness",
    },
    {
        kind: "number",
        owner: "iri",
        path: ["_iridescence"],
        key: "intensity",
        field: "iridescence_intensity",
        absent: "iridescenceIntensity",
    },
    {
        kind: "number",
        owner: "iri",
        path: ["_iridescence"],
        key: "indexOfRefraction",
        field: "iridescence_index_of_refraction",
        absent: "iridescenceIndexOfRefraction",
    },
    {
        kind: "number",
        owner: "iri",
        path: ["_iridescence"],
        key: "minimumThickness",
        field: "iridescence_minimum_thickness",
        absent: "iridescenceMinimumThickness",
    },
    {
        kind: "number",
        owner: "iri",
        path: ["_iridescence"],
        key: "maximumThickness",
        field: "iridescence_maximum_thickness",
        absent: "iridescenceMaximumThickness",
    },
    {
        kind: "number",
        owner: "anisotropy",
        path: ["_anisotropy"],
        key: "intensity",
        field: "anisotropy_intensity",
        absent: "anisotropyIntensity",
    },
    {
        kind: "color",
        owner: "props",
        path: [],
        key: "_unlitColor",
        field: "unlit_color",
        absent: "unlitColor",
    },
    {
        kind: "color",
        owner: "props",
        path: [],
        key: "_emissiveColor",
        field: "emissive_factor",
        absent: null,
    },
    {
        kind: "color",
        owner: "props",
        path: [],
        key: "_metallicReflectanceColor",
        field: "metallic_reflectance_color",
        absent: null,
    },
    {
        kind: "color",
        owner: "tint",
        path: ["_subsurface", "tint"],
        key: "color",
        field: "attenuation_color",
        absent: "attenuationColor",
    },
    {
        kind: "color",
        owner: "translucency",
        path: ["_subsurface", "translucency"],
        key: "color",
        field: "subsurface_color",
        absent: "subsurfaceColor",
    },
    {
        kind: "color",
        owner: "translucency",
        path: ["_subsurface", "translucency"],
        key: "diffusionDistance",
        field: "subsurface_diffusion_distance",
        absent: "subsurfaceDiffusionDistance",
    },
    {
        kind: "color",
        owner: "sheen",
        path: ["_sheen"],
        key: "color",
        field: "sheen_color",
        absent: "sheenColor",
    },
] as const satisfies readonly GltfMaterialPropertyField[];

interface GltfMaterialPropertyField {
    readonly kind: "number" | "color";
    readonly owner: string;
    readonly path: readonly string[];
    readonly key: string;
    readonly field: string;
    readonly absent:
        PinnedMaterialDefaultName | { readonly field: string } | null;
}

/** The C++ value a missing key projects, or undefined where it keeps the field. */
function absentArm(value: GltfMaterialPropertyField): string | undefined {
    const absent = value.absent;
    if (absent === null) return undefined;
    if (typeof absent === "object") return `material.${absent.field}`;
    return value.kind === "number"
        ? floatLiteral(pinnedDefaultNumber(absent))
        : pinnedDefaultColor3Cpp(absent);
}

function materialProperty(field: string): string {
    const value: GltfMaterialPropertyField | undefined =
        gltfMaterialPropertyFields.find((value) => value.field === field);
    if (!value) throw new Error(`Unknown glTF material field ${field}.`);
    const absent = absentArm(value);
    return `gltf_pbr_${value.kind}(${value.owner}, "${value.key}", material.${value.field}${absent ? `, ${absent}` : ""});`;
}

export const gltfMaterialTextureFields = [
    {
        owner: "props",
        path: ["baseColorTexture"],
        key: "baseColorTexture",
        data: "base_color_texture",
        transform: "base_color_transform",
    },
    {
        owner: "props",
        path: ["ormTexture"],
        key: "ormTexture",
        data: "metallic_roughness_texture",
        transform: "orm_transform",
    },
    {
        owner: "props",
        path: ["normalTexture"],
        key: "normalTexture",
        data: "normal_texture",
        transform: "normal_transform",
    },
    {
        owner: "props",
        path: ["emissiveTexture"],
        key: "emissiveTexture",
        data: "emissive_texture",
        transform: "emissive_transform",
    },
    {
        owner: "props",
        path: ["_metallicReflectanceTexture"],
        key: "_metallicReflectanceTexture",
        data: "metallic_reflectance_texture",
        transform: "metallic_reflectance_transform",
    },
    {
        owner: "props",
        path: ["_reflectanceTexture"],
        key: "_reflectanceTexture",
        data: "reflectance_texture",
        transform: "reflectance_transform",
    },
    {
        owner: "refraction",
        path: ["_subsurface", "refraction", "texture"],
        key: "texture",
        data: "transmission_texture",
        transform: "transmission_transform",
    },
    {
        owner: "thickness",
        path: ["_subsurface", "thickness", "texture"],
        key: "texture",
        data: "thickness_texture",
        transform: "thickness_transform",
    },
    {
        owner: "translucency",
        path: ["_subsurface", "translucency", "colorTexture"],
        key: "colorTexture",
        data: "translucency_color_texture",
        transform: "translucency_color_transform",
    },
    {
        owner: "translucency",
        path: ["_subsurface", "translucency", "intensityTexture"],
        key: "intensityTexture",
        data: "translucency_intensity_texture",
        transform: "translucency_intensity_transform",
    },
    {
        owner: "coat",
        path: ["_clearCoat", "texture"],
        key: "texture",
        data: "clearcoat_texture",
        transform: "clearcoat_transform",
    },
    {
        owner: "coat",
        path: ["_clearCoat", "roughnessTexture"],
        key: "roughnessTexture",
        data: "clearcoat_roughness_texture",
        transform: "clearcoat_roughness_transform",
    },
    {
        owner: "coat",
        path: ["_clearCoat", "bumpTexture"],
        key: "bumpTexture",
        data: "clearcoat_normal_texture",
        transform: "clearcoat_normal_transform",
    },
    {
        owner: "sheen",
        path: ["_sheen", "texture"],
        key: "texture",
        data: "sheen_color_texture",
        transform: "sheen_transform",
    },
    {
        owner: "sheen",
        path: ["_sheen", "roughnessTexture"],
        key: "roughnessTexture",
        data: "sheen_roughness_texture",
        transform: "sheen_roughness_transform",
    },
    {
        owner: "iri",
        path: ["_iridescence", "texture"],
        key: "texture",
        data: "iridescence_texture",
        transform: "iridescence_transform",
    },
    {
        owner: "iri",
        path: ["_iridescence", "thicknessTexture"],
        key: "thicknessTexture",
        data: "iridescence_thickness_texture",
        transform: "iridescence_thickness_transform",
    },
    {
        owner: "anisotropy",
        path: ["_anisotropy", "texture"],
        key: "texture",
        data: "anisotropy_texture",
        transform: "anisotropy_transform",
    },
    {
        owner: "props",
        path: ["occlusionTexture"],
        key: "occlusionTexture",
        data: "occlusion_texture",
        transform: "occlusion_transform",
    },
] as const;

function materialTexture(field: string): string {
    const value = gltfMaterialTextureFields.find(
        (value) => value.transform === field,
    );
    if (!value) throw new Error(`Unknown glTF texture field ${field}.`);
    return `project_texture(${value.owner}, "${value.key}", material.${value.data}, material.${value.transform});`;
}

/** Project source-built options and texture descriptors into native renderer storage. */
export function gltfMaterialProjection(
    animationPointerMaterials: boolean,
): string {
    return `void gltf_pbr_number(const GltfPbrValue& object, const char* key, float& field) {
    const auto value = object.get(key, true);
    if (!value.nullish()) field = static_cast<float>(value.number());
}
void gltf_pbr_color(const GltfPbrValue& object, const char* key, Color3& field) {
    const auto value = object.get(key, true);
    if (value.nullish()) return;
    if (!value.is_array() || value.size() != 3) throw std::runtime_error("Invalid glTF material color width.");
    field = Color3{static_cast<float>(value.at(0).number()), static_cast<float>(value.at(1).number()), static_cast<float>(value.at(2).number())};
}
// A key the material's layer omits reads the pin's own absent arm. A layer
// the material does not have is never read upstream, so its fields keep
// the pinned defaults the record was seeded with.
void gltf_pbr_number(const GltfPbrValue& object, const char* key, float& field, float absent) {
    if (object.nullish()) return;
    field = absent;
    gltf_pbr_number(object, key, field);
}
void gltf_pbr_color(const GltfPbrValue& object, const char* key, Color3& field, Color3 absent) {
    if (object.nullish()) return;
    field = absent;
    gltf_pbr_color(object, key, field);
}
void gltf_pbr_transform(TextureTransform& transform, const GltfPbrValue& texture) {
    gltf_pbr_number(texture, "uScale", transform.u_scale);
    gltf_pbr_number(texture, "vScale", transform.v_scale);
    gltf_pbr_number(texture, "uOffset", transform.u_offset);
    gltf_pbr_number(texture, "vOffset", transform.v_offset);
    gltf_pbr_number(texture, "uAng", transform.rotation);
}
/** A material's reference to document image \`index\`, which load_gltf resolves lazily. */
GltfMaterialImage gltf_document_image(const JsonArray& images, std::size_t index) {
    if (index >= images.size()) throw std::runtime_error("Invalid glTF material image index.");
    return std::make_shared<GltfMaterialImageSource>(GltfMaterialImageSource{index});
}
/**
 * The metallic-roughness and occlusion image pairs gltf-ext-orm.ts composites:
 * a material's two images when they differ. Every document material is a
 * candidate; one that fails to assemble composes nothing ahead.
 */
std::set<std::pair<std::size_t, std::size_t>> gltf_orm_composite_pairs(
    const ts::JsonValue& document,
    const JsonArray& images,
    std::vector<GltfLoadPromise<GltfCoreMaterial>>* assembled_out = nullptr) {
    std::set<std::pair<std::size_t, std::size_t>> pairs;
    GltfMaterialImageCache image_cache;
    const auto resolve_image = [&](std::size_t index) { return gltf_document_image(images, index); };
    const auto materials_value = optional(document, "materials");
    const std::size_t material_count = materials_value && !materials_value->is_null() ? materials_value->array_size() : 0;
    if (assembled_out) {
        assembled_out->clear();
        assembled_out->reserve(material_count);
    }
    for (std::size_t material = 0; material < material_count; ++material) {
        auto core = GltfLoadPromise<GltfCoreMaterial>::settle([&] {
            return assemble_gltf_material(document, material, image_cache, resolve_image);
        });
        if (core.fulfilled()) {
            const auto& mr = core.get()._metallicRoughnessImage;
            const auto& occ = core.get()._occlusionImage;
            if (mr && occ && mr != occ) pairs.emplace(mr->index, occ->index);
        }
        if (assembled_out) assembled_out->push_back(std::move(core));
    }
    return pairs;
}
/** One staged glTF material settled off the realm, ready for store_material_record. */
struct GltfPreparedMaterial {
    MaterialRecord record;
    std::size_t source_material_index = 0;
    GltfPbrValue source_properties;
};
/** The material inputs prepare_gltf settled off the realm, for load_gltf to consume. */
struct GltfPreparedMaterials {
    /** Each document image's embedded bytes; read non-destructively so shared images share COW storage without recopying. */
    std::vector<GltfLoadPromise<TextureData>> images;
    /** compositeOrm bitmaps by metallic-roughness and occlusion image index. */
    std::map<std::pair<std::size_t, std::size_t>, GltfLoadPromise<std::shared_ptr<const pal::DecodedImage>>> orm_composites;
    /** Staged planned materials, in mesh_plan.materials order. */
    std::vector<GltfLoadPromise<GltfPreparedMaterial>> staged_materials;
    /** Settled header validation for KHR_materials_variants scheduling metadata. */
    GltfLoadPromise<bool> variant_plan_check;
    /** Staged variant materials, in variant_plan.materials order. */
    std::vector<GltfLoadPromise<MaterialRecord>> staged_variant_materials;
    /** PBR scene hooks registered while staging materials off the realm, replayed in load_gltf. */
    std::vector<PbrSceneHook> scene_hooks;
    bool materials_staged = false;
};
MaterialRecord build_gltf_material(
    const ts::JsonValue& material_json,
    const GltfCoreMaterial& core,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& images,
    const JsonArray& textures,
    const JsonArray& samplers,
    const GltfImageFetcher& extension_fetcher,
    bool base_color_definition,
    const GltfPbrValue& features = GltfPbrValue::array({}),
    bool extended_material = false,
    bool texture_wrap = false,
    bool sampled_material = false,
    GltfTextureCache* texture_cache = nullptr,
    GltfSamplerContext* sampler_context = nullptr,
    const std::function<pal::DecodedImage(const TextureData&)>& decode_image = {},
    bool variant_material = false,
    GltfPbrValue* source_properties = nullptr,
    bool base_color_module = false,
    const GltfPreparedMaterials* prepared = nullptr) {
    static_cast<void>(material_json);
    MaterialRecord material;
${pbrMaterialRecordSeedCpp("material", "    ")}
    if (core._baseColorFactor.size() != 4 || core._emissiveFactor.size() != 3)
        throw std::runtime_error("Invalid glTF material color width.");
    const auto core_value = gltf_pbr_core_value(core);
    std::optional<GltfTextureCache> local_texture_cache;
    if (!texture_cache) { local_texture_cache.emplace(); texture_cache = &*local_texture_cache; }
    std::optional<GltfSamplerContext> local_sampler_context;
    if (!sampler_context) { local_sampler_context.emplace(textures, samplers); sampler_context = &*local_sampler_context; }
    const auto wrap = [texture_wrap](GltfMaterialTexture texture) {
        const auto value = GltfPbrValue{texture};
        return texture_wrap ? gltf_pbr_gltf_ext_uv_transform_wrapTexture(value, GltfPbrValue{texture.info}) : value;
    };
    const auto texture_values = [&](const GltfPbrTextures& textures, bool extended) {
        const auto slot = [&](GltfMaterialTexture texture) {
            const auto value = wrap(texture);
            return extended ? gltf_pbr_gltf_pbr_builder_ext_wrapTexCoord(value, GltfPbrValue{texture.info}) : value;
        };
        auto result = GltfPbrValue::object();
        result.set("baseColorTexture", slot(textures.baseColorTexture));
        result.set("ormTexture", slot(textures.ormTexture));
        result.set("normalTexture", slot(textures.normalTexture));
        result.set("emissiveTexture", slot(textures.emissiveTexture));
        result.set("occlusionTexture", slot(textures.occlusionTexture));
        return result;
    };
    GltfPbrContext context;
    context.base_color_definition = base_color_definition;
    context.base_color_module = base_color_module;
    const auto upload_texture = [&](GltfMaterialImage bitmap, bool encoded) {
        return GltfMaterialTexture{std::move(bitmap), encoded, std::nullopt, std::nullopt, sampler_context->default_sampler};
    };
    const auto decode = [&](const GltfMaterialImage& image) {
        if (image->decoded) return *image->decoded;
        if (!decode_image) throw std::runtime_error("Missing glTF bitmap decoder.");
        return decode_image(read_prepared(prepared ? &prepared->images : nullptr, image->index,
            [&] { return image_data(buffer, container, views, images, image->index); }));
    };
    context.composite_orm = [&](const GltfMaterialImage& mr, const GltfMaterialImage& occ) -> std::shared_ptr<const pal::DecodedImage> {
        if (prepared && !mr->decoded && !occ->decoded) {
            const auto found = prepared->orm_composites.find({mr->index, occ->index});
            if (found != prepared->orm_composites.end() && found->second) return found->second.get();
        }
        return gltf_orm_composite(decode, mr, occ);
    };
    const auto wrap_texture = [&](GltfMaterialTexture texture, const GltfPbrValue& selected) {
        return wrap(gltf_wrap_material_texture(std::move(texture), selected.source()));
    };
    const std::function<GltfMaterialSampler(const std::optional<ts::JsonValue>&)> upload_sampler_for = sampled_material
        ? std::function<GltfMaterialSampler(const std::optional<ts::JsonValue>&)>(
              [sampler_context](const std::optional<ts::JsonValue>& info) { return sampler_context->resolve(info); })
        : std::function<GltfMaterialSampler(const std::optional<ts::JsonValue>&)>{};
    context.upload_image = [&](const GltfPbrValue& image, bool srgb, const GltfPbrValue& info) {
        const auto upload = [&](GltfMaterialImage bitmap, bool encoded, GltfMaterialSampler sampler) {
            return GltfMaterialTexture{std::move(bitmap), encoded, std::nullopt, std::nullopt, std::move(sampler)};
        };
        return variant_material
            ? gltf_variant_upload_image(image, srgb, info, upload_sampler_for, sampler_context->default_sampler, upload, wrap_texture)
            : gltf_extension_upload_image(image, srgb, info, upload_sampler_for, sampler_context->default_sampler, upload, wrap_texture);
    };
    const auto supplied_textures = [](const GltfPbrValue& layers) {
        GltfPbrTextures supplied;
        if (!layers.nullish()) {
            if (const auto base = layers.get("baseColorTexture"); base.truthy()) supplied.baseColorTexture = base.texture();
            if (const auto orm = layers.get("ormTexture"); orm.truthy()) supplied.ormTexture = orm.texture();
        }
        return supplied;
    };
    context.default_textures = [&](const GltfPbrValue& value, const GltfPbrValue& layers) { return texture_values(gltf_default_pbr_textures(gltf_pbr_core_storage(value), supplied_textures(layers), texture_cache, sampler_context), false); };
    context.sampled_textures = [&](const GltfPbrValue& value, const GltfPbrValue& layers) { return texture_values(gltf_sampled_pbr_textures(gltf_pbr_core_storage(value), supplied_textures(layers), texture_cache, sampler_context), false); };
    context.extended_textures = [&](const GltfPbrValue& value, const GltfPbrValue& layers) {
        std::function<GltfMaterialTexture(GltfMaterialImage, bool)> upload;
        if (variant_material) upload = [&](GltfMaterialImage bitmap, bool encoded) {
            return gltf_pbr_variant_texture(GltfPbrValue{std::move(bitmap)}, GltfPbrValue{encoded}, context).texture();
        };
        return texture_values(gltf_default_pbr_textures_ext(gltf_pbr_core_storage(value), supplied_textures(layers), sampled_material, texture_cache, sampler_context, upload), true);
    };
    context.texture = [&](const GltfPbrValue& info, bool srgb) {
        const auto upload = [&](GltfMaterialImage image, bool encoded) {
            return variant_material ? upload_texture(std::move(image), encoded)
                : gltf_cached_material_texture(*texture_cache, std::move(image), encoded, sampler_context->default_sampler);
        };
        return variant_material ? gltf_variant_texture(info, srgb, extension_fetcher, upload, wrap_texture)
            : gltf_extension_texture(info, srgb, extension_fetcher, upload, wrap_texture);
    };
    const auto props = variant_material ? gltf_pbr_build_variant(core_value, features, context)
        : gltf_pbr_build_material(core_value, features, context, GltfPbrValue{extended_material}, GltfPbrValue{sampled_material});
    material.source_pbr_group_builder = props.get("_buildGroup").truthy();
    material.source_gamma_albedo = props.get("_gammaAlbedo").truthy();
    const auto stage = [&](const GltfPbrValue& value) {
        if (value.nullish()) return TextureData{};
        const auto& texture = value.texture();
        TextureData result;
        if (texture.image) {
            if (texture.image->decoded) {
                const auto& image = *texture.image->decoded;
                result.bytes = image.rgba;
                result.rgba_width = static_cast<std::uint32_t>(image.width);
                result.rgba_height = static_cast<std::uint32_t>(image.height);
            } else {
                const auto index = texture.image->index;
                result = read_prepared(prepared ? &prepared->images : nullptr, index,
                    [&] { return image_data(buffer, container, views, images, index); });
            }
        }
        result.sampler = texture.sampler ? *texture.sampler : *sampler_context->default_sampler;
        // The format the pinned loader's own _texture(info, srgb) call chose.
        result.srgb = texture.srgb;
        return result;
    };
    const auto project_texture = [&](const GltfPbrValue& object, const char* key, TextureData& data, TextureTransform& transform) {
        const auto value = object.get(key, true);
        data = stage(value);
        gltf_pbr_transform(transform, value);
    };
    ${materialTexture("base_color_transform")}
    ${materialTexture("orm_transform")}
    ${materialTexture("normal_transform")}
    ${materialTexture("emissive_transform")}
    material.has_public_base_color_texture = props.get("baseColorTexture").truthy();
    if (const auto name = props.get("name"); !name.nullish()) material.name = name.string();
    const auto base_factor = props.get("baseColorFactor");
    if (!base_factor.nullish()) {
        if (!base_factor.is_array() || base_factor.size() != 4) throw std::runtime_error("Invalid glTF base color width.");
        material.source_base_color_factor = std::make_shared<std::vector<double>>();
        for (const auto& lane : base_factor.elements()) material.source_base_color_factor->push_back(lane.number());
        material.base_color_factor = Color4{static_cast<float>(base_factor.at(0).number()), static_cast<float>(base_factor.at(1).number()),
            static_cast<float>(base_factor.at(2).number()), static_cast<float>(base_factor.at(3).number())};
    }
    const auto base_fallback = props.get("baseColorTexture").texture().fallback;
    if (base_fallback) material.base_color_fallback = *base_fallback;
    const auto orm_fallback = props.get("ormTexture").texture().fallback;
    if (orm_fallback) material.orm_fallback = *orm_fallback;
    ${materialProperty("metallic_factor")}
    ${materialProperty("roughness_factor")}
    ${materialProperty("reflectance")}
    ${materialProperty("normal_texture_scale")}
    ${materialProperty("occlusion_strength")}
    material.specular_aa = props.get("enableSpecularAA").truthy();
    material.double_sided = props.get("doubleSided").truthy();
    material.source_double_sided = material.double_sided;
    material.has_uv_transform = props.get("_hasUvTx").truthy();
    material.unlit = props.get("_unlit").truthy();
    ${materialProperty("unlit_color")}
    material.emissive_factor = Color3{static_cast<float>(core._emissiveFactor[0]), static_cast<float>(core._emissiveFactor[1]), static_cast<float>(core._emissiveFactor[2])};
${
    animationPointerMaterials
        ? `    material.emissive_base_factor = material.emissive_factor;
    material.emissive_strength = static_cast<float>(gltf_pbr_emissive_strength(core, features));`
        : ""
}
    ${materialProperty("emissive_factor")}
    material.has_emissive_color = !props.get("_emissiveColor").nullish();
    if (props.get("alphaBlend").truthy()) material.alpha_mode = MaterialAlphaMode::blend;
    else if (!props.get("_alphaCutOff").nullish()) material.alpha_mode = MaterialAlphaMode::mask;
    material.has_alpha_cutoff = !props.get("_alphaCutOff").nullish();
    ${materialProperty("alpha_cutoff")}
    ${materialProperty("alpha")}
    material.has_occlusion_texture = static_cast<bool>(core._occlusionImage);
    if (core._occlusionImage) {
        const auto coord = props.get("occlusionTexCoord");
        const auto uv = coord.nullish() ? 0 : gltf_checked_index(coord.number());
        if (uv > 1) throw std::runtime_error("Reached glTF occlusion texture uses an unsupported texture-coordinate set.");
        const auto occlusion = props.get("occlusionTexture");
        if (uv == 1 && core._metallicRoughnessImage && occlusion.nullish())
            throw std::runtime_error("Reached glTF occlusion texture on TEXCOORD_1 composes an occlusion binding with no texture.");
        material.has_occlusion_transform = occlusion.truthy();
        gltf_pbr_transform(material.occlusion_transform, occlusion);
        if (uv == 1) material.occlusion_texture = stage(occlusion);
        material.occlusion_texture_uv2 = uv == 1;
    }
    const auto spec_gloss = props.get("specGlossTexture");
    if (!spec_gloss.nullish() && texture_transform_value(spec_gloss.texture().info))
        throw std::runtime_error("Reached KHR_materials_pbrSpecularGlossiness supports an untransformed specular-glossiness texture only.");
    material.spec_gloss_texture = stage(spec_gloss);
    ${materialTexture("metallic_reflectance_transform")}
    ${materialTexture("reflectance_transform")}
    ${materialProperty("metallic_f0_factor")}
    ${materialProperty("specular_weight")}
    ${materialProperty("metallic_reflectance_color")}
    material.has_metallic_reflectance = !props.get("_metallicF0Factor").nullish() || !props.get("_metallicReflectanceColor").nullish() ||
        !props.get("_metallicReflectanceTexture").nullish() || !props.get("_reflectanceTexture").nullish();
    const auto subsurface = props.get("_subsurface");
    const auto refraction = subsurface.get("refraction", true);
    material.source_transmissive = props.get("_transmissive").truthy();
    if (const auto intensity = refraction.get("intensity", true); !intensity.nullish())
        material.source_refraction_intensity = intensity.number();
    const auto thickness = subsurface.get("thickness", true);
    const auto tint = subsurface.get("tint", true);
    ${materialProperty("index_of_refraction")}
    ${materialProperty("transmission_factor")}
    ${materialProperty("dispersion")}
    material.use_thickness_as_depth = refraction.get("useThicknessAsDepth", true).truthy();
    ${materialProperty("thickness")}
    ${materialProperty("attenuation_color")}
    ${materialProperty("attenuation_distance")}
    material.has_volume = tint.truthy();
    ${materialTexture("transmission_transform")}
    ${materialTexture("thickness_transform")}
    const auto translucency = subsurface.get("translucency", true);
    material.has_subsurface = translucency.truthy();
    ${materialProperty("subsurface_intensity")}
    ${materialProperty("subsurface_color")}
    ${materialProperty("subsurface_diffusion_distance")}
    ${materialProperty("subsurface_minimum_thickness")}
    ${materialProperty("subsurface_maximum_thickness")}
    ${materialTexture("translucency_color_transform")}
    ${materialTexture("translucency_intensity_transform")}
    const auto coat = props.get("_clearCoat");
    material.has_clearcoat = coat.get("isEnabled", true).truthy();
    ${materialProperty("clearcoat_intensity")}
    ${materialProperty("clearcoat_roughness")}
    ${materialProperty("clearcoat_index_of_refraction")}
    ${materialProperty("clearcoat_normal_scale")}
    ${materialTexture("clearcoat_transform")}
    ${materialTexture("clearcoat_roughness_transform")}
    ${materialTexture("clearcoat_normal_transform")}
    const auto sheen = props.get("_sheen");
    material.has_sheen = sheen.get("isEnabled", true).truthy();
    ${materialProperty("sheen_intensity")}
    ${materialProperty("sheen_roughness")}
    ${materialProperty("sheen_color")}
    ${materialTexture("sheen_transform")}
    ${materialTexture("sheen_roughness_transform")}
    if (sheen.get("roughnessTexture", true).nullish()) {
        material.sheen_roughness_texture = material.sheen_color_texture;
        material.sheen_roughness_transform = material.sheen_transform;
    }
    const auto iri = props.get("_iridescence");
    material.has_iridescence = iri.get("isEnabled", true).truthy();
    ${materialProperty("iridescence_intensity")}
    ${materialProperty("iridescence_index_of_refraction")}
    ${materialProperty("iridescence_minimum_thickness")}
    ${materialProperty("iridescence_maximum_thickness")}
    ${materialTexture("iridescence_transform")}
    ${materialTexture("iridescence_thickness_transform")}
    const auto anisotropy = props.get("_anisotropy");
    material.has_anisotropy = anisotropy.get("isEnabled", true).truthy();
    ${materialProperty("anisotropy_intensity")}
    if (!anisotropy.nullish()) {
        const auto direction = anisotropy.get("direction", true);
        if (direction.nullish()) {
            material.anisotropy_direction = ${pinnedDefaultVec2Cpp("anisotropyDirection")};
        } else {
            if (!direction.is_array() || direction.size() != 2) throw std::runtime_error("Invalid glTF anisotropy direction.");
            material.anisotropy_direction = Vec2{static_cast<float>(direction.at(0).number()), static_cast<float>(direction.at(1).number())};
        }
    }
    ${materialTexture("anisotropy_transform")}
    if (source_properties) *source_properties = props;
    return material;
}
[[maybe_unused]]
MaterialHandle load_material(
    Engine& engine,
    const ts::JsonValue& material_json,
    const GltfCoreMaterial& core,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& images,
    const JsonArray& textures,
    const JsonArray& samplers,
    const GltfImageFetcher& extension_fetcher,
    bool base_color_definition,
    const GltfPbrValue& features = GltfPbrValue::array({}),
    bool extended_material = false,
    bool texture_wrap = false,
    bool sampled_material = false,
    GltfTextureCache* texture_cache = nullptr,
    GltfSamplerContext* sampler_context = nullptr,
    const std::function<pal::DecodedImage(const TextureData&)>& decode_image = {},
    bool variant_material = false,
    GltfPbrValue* source_properties = nullptr,
    bool base_color_module = false,
    const GltfPreparedMaterials* prepared = nullptr) {
    return store_material_record(engine, build_gltf_material(
        material_json, core, buffer, container, views, images, textures, samplers,
        extension_fetcher, base_color_definition, features, extended_material,
        texture_wrap, sampled_material, texture_cache, sampler_context, decode_image,
        variant_material, source_properties, base_color_module, prepared));
}`;
}
