/**
 * Runtime binary GLB loader (`loadGltf(engine, blob | arrayBuffer)`).
 *
 * A file a program holds never passed packaging, so no plan names what the
 * pinned loader reaches in it. This loader walks the document itself over the
 * packaged loader's own document stages (`gltf-document-cpp.ts`), and refuses
 * by name every capability of the pin's feature table it does not carry.
 */
import ts from "typescript";
import type { LoweredSource, LoweringContext } from "./context.js";
import { lowerComputeAabb, positionsView } from "./pinned-compute-aabb.js";
import { lowerAccessorNormalizationCpp } from "./gltf/accessor-normalization.js";
import { lowerGltfAccessorShape } from "./gltf/accessor-shape.js";
import { lowerGltfFactorBake } from "./gltf/factor-bake.js";
import {
    gltfFeatureRegistry,
    gltfTriggerExtension,
} from "./gltf/feature-registry.js";
import { lowerGltfHierarchy } from "./gltf/hierarchy.js";
import { gltfMatrixReaderCpp } from "./gltf/local-matrix.js";
import { lowerGltfMaterialAssembly } from "./gltf/material-assembly.js";
import { lowerGltfMaterialProperties } from "./gltf/material-properties.js";
import { lowerGltfMaterialTextures } from "./gltf/material-textures.js";
import {
    lowerMatrixComposeCpp,
    lowerRootedWorldCpp,
} from "./gltf/matrix-leaves.js";
import { lowerGltfParserJson } from "./gltf/parser-json.js";
import { pinnedRootScaling } from "./gltf/shared.js";
import {
    gltfAccessorReadersCpp,
    gltfAccessorTypesCpp,
    gltfBitmapDecodeCpp,
    type GltfDocumentLoweredSegments,
    gltfImageDataCpp,
    gltfJsonReadersCpp,
    gltfMaterialStagesCpp,
    gltfMaterialStagingCpp,
    gltfPrimitiveDecodeCpp,
    gltfTablesCpp,
} from "./templates/gltf-document-cpp.js";

interface GltfRuntimeLoaderOptions {
    /** The program called `enableGltfCameras`. */
    readonly cameras?: boolean;
}

const registryPath = (name: string): string => `src/loader-gltf/${name}.ts`;

/** The registry modules whose content this loader carries. */
const carriedModules: ReadonlySet<string> = new Set(
    [
        "gltf-ext-quantization",
        "gltf-ext-emissive-strength",
        "gltf-ext-unlit",
        "gltf-ext-uv-transform",
        "gltf-ext-orm",
        "gltf-feature-morph",
        "gltf-feature-primitive",
        "gltf-feature-extras",
    ].map(registryPath),
);

/** A predicate row's pinned trigger, its native form and what a refusal names. */
const refusedPredicates: ReadonlyMap<
    string,
    { trigger: string; cpp: string; names: string }
> = new Map(
    (
        [
            [
                "gltf-feature-sparse",
                "(j) => !!(j.accessors as any[] | undefined)?.some((a) => a.sparse)",
                'gltf_array_any(document, "accessors", [](const ts::JsonValue& a) { return a.has_member("sparse"); })',
                "sparse accessors",
            ],
            [
                "gltf-feature-skeleton",
                "(j) => !!j.skins?.length && anyPrimitive(j, (p) => p.attributes?.JOINTS_0 !== undefined)",
                'gltf_has_entries(document, "skins") && gltf_primitive_any(document, [](const ts::JsonValue& p) { return gltf_json_path(p, {"attributes", "JOINTS_0"}).has_value(); })',
                "skinned meshes",
            ],
            [
                "gltf-feature-animations",
                "(j) => !!j.animations?.length",
                'gltf_has_entries(document, "animations")',
                "animations",
            ],
            [
                "gltf-feature-interactivity",
                "(j) => !!(j.extensions?.KHR_interactivity || j.extensions?.BABYLON_flow_graph)",
                'gltf_json_path(document, {"extensions", "KHR_interactivity"}) || gltf_json_path(document, {"extensions", "BABYLON_flow_graph"})',
                "interactivity graphs",
            ],
        ] as const
    ).map(([name, trigger, cpp, names]) => [
        registryPath(name),
        { trigger, cpp, names },
    ]),
);

/** The checks a document fails when it reaches a capability this loader lacks. */
function lowerRuntimeGltfRefusals(
    context: LoweringContext,
    features: ReturnType<typeof lowerGltfMaterialProperties>["features"],
    options: GltfRuntimeLoaderOptions,
): string {
    const { constants, rows } = gltfFeatureRegistry(context);
    const checks: string[] = [];
    const refuse = (condition: string, names: string): void => {
        checks.push(
            `    if (${condition}) refuse_runtime_gltf(${JSON.stringify(names)});`,
        );
    };
    const unread = new Set([...carriedModules, ...refusedPredicates.keys()]);
    for (const { row, module, trigger } of rows) {
        unread.delete(module);
        if (carriedModules.has(module)) continue;
        const extension = gltfTriggerExtension(context, trigger, constants);
        const predicate = refusedPredicates.get(module);
        const material = features.find(
            (feature) => feature.handler.module === module,
        );
        if (extension !== undefined) {
            refuse(
                `gltf_document_uses(document, ${JSON.stringify(extension)})`,
                `the extension ${extension}`,
            );
        } else if (predicate) {
            context.assertExpressionShape(
                trigger,
                predicate.trigger,
                "glTF feature trigger",
            );
            refuse(predicate.cpp, predicate.names);
        } else if (material) {
            // A cluster's predicate names its members by their short names.
            const members = context
                .findNodes(trigger, ts.isStringLiteralLike)
                .map((name) => `KHR_materials_${name.text}`);
            refuse(
                `${material.trigger.cpp}(GltfPbrValue{document}).truthy()`,
                `the extensions ${members.join(", ")}`,
            );
        } else if (
            module !== registryPath("gltf-sampler-denorm") ||
            !context.expressionMatchesShape(trigger, "hasNonFloatAnimSampler")
        ) {
            // The denormalizer reads animation samplers alone, and an
            // animated document is refused above.
            context.contractError(
                row,
                "A glTF feature has no runtime loader decision.",
            );
        }
    }
    if (unread.size > 0)
        context.contractError(
            context.sourceFile(registryPath("gltf-feature-registry")),
            `The glTF feature registry no longer loads ${[...unread].join(", ")}.`,
        );
    if (options.cameras)
        refuse('gltf_has_entries(document, "cameras")', "imported cameras");
    return `[[noreturn]] void refuse_runtime_gltf(const std::string& what) {
    throw std::runtime_error("loadGltf from bytes does not support " + what + ".");
}

bool gltf_has_entries(const ts::JsonValue& document, std::string_view key) {
    return !gltf_array_or_empty(document, key).empty();
}

template <typename Predicate>
bool gltf_array_any(const ts::JsonValue& owner, std::string_view key, const Predicate& predicate) {
    const JsonArray entries = gltf_array_or_empty(owner, key);
    return std::any_of(entries.begin(), entries.end(), predicate);
}

template <typename Predicate>
bool gltf_primitive_any(const ts::JsonValue& document, const Predicate& predicate) {
    return gltf_array_any(document, "meshes", [&](const ts::JsonValue& mesh) {
        return gltf_array_any(mesh, "primitives", predicate);
    });
}

bool gltf_document_uses(const ts::JsonValue& document, std::string_view extension) {
    return gltf_array_any(document, "extensionsUsed", [&](const ts::JsonValue& used) {
        return used.as_string_view() == extension;
    });
}

/** Every capability of the pin's feature table this loader lacks, then its own limits. */
void refuse_unsupported_runtime_gltf(const ts::JsonValue& document) {
${checks.join("\n")}
    if (gltf_primitive_any(document, [](const ts::JsonValue& primitive) {
            return unsigned_or(primitive, "mode", 4) != 4;
        }))
        refuse_runtime_gltf("a primitive that is not a triangle list");
    if (gltf_primitive_any(document, [](const ts::JsonValue& primitive) {
            return !gltf_json_path(primitive, {"attributes", "NORMAL"});
        }))
        refuse_runtime_gltf("a primitive without NORMAL");
    const JsonArray buffers = gltf_array_or_empty(document, "buffers");
    if (buffers.size() > 1 || (!buffers.empty() && buffers.front().has_member("uri")))
        refuse_runtime_gltf("a buffer outside the binary chunk");
    if (gltf_array_any(document, "images", [](const ts::JsonValue& image) { return image.has_member("uri"); }))
        refuse_runtime_gltf("an image outside the binary chunk");
    const auto second_uv = [](const ts::JsonValue& material, std::initializer_list<const char*> path) {
        const auto info = gltf_json_path(material, path);
        if (!info) return false;
        const auto transform = gltf_json_path(*info, {"extensions", "KHR_texture_transform"});
        return unsigned_or(*info, "texCoord", 0) != 0 || (transform && unsigned_or(*transform, "texCoord", 0) != 0);
    };
    if (gltf_array_any(document, "materials", [&](const ts::JsonValue& material) {
            return second_uv(material, {"pbrMetallicRoughness", "baseColorTexture"}) ||
                second_uv(material, {"pbrMetallicRoughness", "metallicRoughnessTexture"}) ||
                second_uv(material, {"normalTexture"}) || second_uv(material, {"occlusionTexture"}) ||
                second_uv(material, {"emissiveTexture"});
        }))
        refuse_runtime_gltf("a material texture on a second UV set");
}`;
}

export function lowerGltfRuntimeLoader(
    context: LoweringContext,
    options: GltfRuntimeLoaderOptions = {},
): LoweredSource {
    const parserFile = context.sourceFile("src/loader-gltf/gltf-parser.ts");
    const rootScaling = pinnedRootScaling(parserFile);
    const materialProperties = lowerGltfMaterialProperties(context);
    const lowered: GltfDocumentLoweredSegments = {
        parserJson: lowerGltfParserJson(context),
        accessorNormalization: lowerAccessorNormalizationCpp(
            context.sourceFile("src/loader-gltf/gltf-ext-quantization.ts"),
        ),
        accessorShape: lowerGltfAccessorShape(context),
        materialAssembly: lowerGltfMaterialAssembly(context),
        materialTextures: lowerGltfMaterialTextures(context),
        materialProperties: materialProperties.source,
        factorBake: lowerGltfFactorBake(
            context.sourceFile("src/math/color.ts"),
        ),
    };
    const provenance = context.provenance(
        "src/loader-gltf/load-gltf.ts",
        "loadGltf (runtime Blob/ArrayBuffer)",
        [
            "src/loader-gltf/gltf-glb-parser.ts",
            "src/loader-gltf/gltf-parser.ts",
            "src/loader-gltf/gltf-pbr-builder.ts",
            "src/loader-gltf/gltf-feature-registry.ts",
            "src/loader-gltf/gltf-feature-morph.ts",
            "src/loader-gltf/gltf-feature-primitive.ts",
            "src/math/compute-aabb.ts",
        ].join(", "),
    );
    const source = `// ${provenance}
#include <bblite/pal_image.hpp>
#include <bblite/pal_image_canvas.hpp>
#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/upstream/gltf_glb_parser.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_morph_weights.hpp>
#include <bblite/upstream/pinned_world_transform.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <initializer_list>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

namespace bbl {
namespace {

${gltfJsonReadersCpp(lowered.parserJson)}

${gltfAccessorTypesCpp}

${gltfAccessorReadersCpp(lowered)}

Matrix identity_matrix() {
    Matrix result{};
    result[0] = result[5] = result[10] = result[15] = 1.0f;
    return result;
}

${gltfMatrixReaderCpp()}

${lowerMatrixComposeCpp(context.sourceFile("src/math/compose-mat4-into-buffer.ts"), true)}

${lowerRootedWorldCpp(parserFile)}

${lowerGltfHierarchy(context)}

${gltfImageDataCpp(false)}

${gltfMaterialStagesCpp(lowered, false)}

${gltfTablesCpp}

${gltfPrimitiveDecodeCpp(false)}

${gltfBitmapDecodeCpp}

${gltfMaterialStagingCpp(false)}

${lowerRuntimeGltfRefusals(context, materialProperties.features, options)}

${positionsView({
    name: "GltfPositionsView",
    element: "ModelVertex",
    member: "vertices",
    local: "vertex",
    position: "vertex.position",
})}

${lowerComputeAabb(context, {
    arm: "local",
    cppName: "gltf_compute_aabb",
    positionsType: "GltfPositionsView",
})}

template <std::size_t Lanes>
std::array<double, Lanes> gltf_lanes(const ts::JsonValue& node, std::string_view key, std::array<double, Lanes> lanes) {
    const auto value = optional(node, key);
    if (!value) return lanes;
    if (value->array_size() != Lanes) throw std::runtime_error("Invalid glTF node transform.");
    for (std::size_t lane = 0; lane < Lanes; ++lane) lanes[lane] = value->array_at(lane).as_number();
    return lanes;
}

GltfPrimitiveStreams runtime_primitive_streams(
    const std::vector<AccessorInfo>& accessors,
    const ts::JsonValue& primitive) {
    const ts::JsonValue attributes = required(primitive, "attributes");
    const auto stream = [&](const ts::JsonValue& owner, const char* name) -> const AccessorInfo* {
        const auto index = optional(owner, name);
        return index ? &accessors.at(unsigned_value(*index)) : nullptr;
    };
    GltfPrimitiveStreams streams;
    streams.positions = &accessors.at(unsigned_value(required(attributes, "POSITION")));
    streams.normals = &accessors.at(unsigned_value(required(attributes, "NORMAL")));
    streams.tangents = stream(attributes, "TANGENT");
    streams.texcoords = stream(attributes, "TEXCOORD_0");
    streams.texcoords1 = stream(attributes, "TEXCOORD_1");
    streams.colors = stream(attributes, "COLOR_0");
    streams.indices = stream(primitive, "indices");
    for (const ts::JsonValue& target : gltf_array_or_empty(primitive, "targets")) {
        streams.morph_positions.push_back(stream(target, "POSITION"));
        streams.morph_normals.push_back(stream(target, "NORMAL"));
    }
    return streams;
}

/** The one runtime record per material the primitives name, as the pin's material cache keeps it. */
class RuntimeGltfMaterials {
    std::map<std::size_t, std::size_t> slots_;
    GltfMaterialSelection selection_;
    std::vector<MaterialHandle> handles_;

    static std::size_t source(const ts::JsonValue& primitive) {
        return unsigned_or(primitive, "material", std::numeric_limits<std::size_t>::max());
    }

public:
    void select(const ts::JsonValue& primitive) {
        if (!slots_.try_emplace(source(primitive), selection_.cores.size()).second) return;
        selection_.materials.push_back(selection_.cores.size());
        selection_.cores.push_back(source(primitive));
    }
    void build(Engine& engine, const ts::ArrayBuffer& buffer, const upstream::ParsedGlbContainer& container,
        const std::vector<BufferViewInfo>& views) {
        const ts::JsonValue& document = container.json;
        GltfPreparedMaterials prepared;
        stage_gltf_materials(prepared, buffer, container, views, gltf_array_or_empty(document, "images"),
            gltf_array_or_empty(document, "textures"), gltf_array_or_empty(document, "samplers"),
            gltf_array_or_empty(document, "materials"), selection_);
        for (auto& staged : prepared.staged_materials) {
            MaterialRecord material = staged.take().record;
            material.runtime_gltf_material = true;
            // The composed rows sample occlusion through its own transform and
            // scale an emissive texture by the emissive colour, which the pin
            // leaves out where the file declares neither.
            if (!material.has_occlusion_transform) material.occlusion_transform = material.orm_transform;
            if (!material.has_emissive_color && material.emissive_texture.has_image())
                material.emissive_factor = Color3{1.0f, 1.0f, 1.0f};
            handles_.push_back(store_material_record(engine, std::move(material)));
        }
        if (!prepared.scene_hooks.empty()) refuse_runtime_gltf("a material that installs a scene hook");
    }
    MaterialHandle of(const ts::JsonValue& primitive) const {
        return handles_.at(slots_.at(source(primitive)));
    }
};

} // namespace

AssetHandle load_gltf_bytes(Engine& engine, std::span<const std::uint8_t> bytes) {
    const ts::ArrayBuffer buffer(std::vector<std::uint8_t>(bytes.begin(), bytes.end()));
    const upstream::ParsedGlbContainer container = upstream::parse_glb_container(buffer);
    const ts::JsonValue& document = container.json;
    refuse_unsupported_runtime_gltf(document);
    const GltfTables tables = gltf_tables(document, container);
    const JsonArray nodes = gltf_array_or_empty(document, "nodes");
    const JsonArray meshes = gltf_array_or_empty(document, "meshes");

    // load-gltf.ts#buildNodeHierarchy: the synthetic root, one node per glTF
    // node, linked and listed in the file's order.
    AssetRecord asset{};
    asset.has_synthetic_root = true;
    asset.root_scaling = Vec3d{${rootScaling.join(", ")}};
    asset.root_node = create_transform_node(engine, "__root__", Vec3d{}, Vec4{0.0f, 0.0f, 0.0f, 1.0f},
        Vec3{static_cast<float>(asset.root_scaling.x), static_cast<float>(asset.root_scaling.y),
            static_cast<float>(asset.root_scaling.z)});
    engine.transform_nodes[asset.root_node.value].gltf_scaffolding_root = true;
    if (const auto extras = gltf_json_path(document, {"asset", "extras"}))
        engine.transform_nodes[asset.root_node.value].gltf_extras_json = extras->stringify();
    const std::vector<int> parents = build_gltf_parents(nodes);
    validate_gltf_parents(parents);
    std::vector<Matrix> worlds(nodes.size());
    std::vector<Matrix> locals;
    locals.reserve(nodes.size());
    for (std::size_t index = 0; index < nodes.size(); ++index) {
        const ts::JsonValue& node = nodes[index];
        const auto name = optional(node, "name");
        const auto translation = gltf_lanes<3>(node, "translation", {0.0, 0.0, 0.0});
        const auto rotation = gltf_lanes<4>(node, "rotation", {0.0, 0.0, 0.0, 1.0});
        const auto scale = gltf_lanes<3>(node, "scale", {1.0, 1.0, 1.0});
        const Vec3d position{translation[0], translation[1], translation[2]};
        const TransformNodeHandle handle = create_transform_node(engine,
            name && !name->is_null() ? std::string(name->as_string_view()) : "node_" + std::to_string(index), position,
            Vec4{static_cast<float>(rotation[0]), static_cast<float>(rotation[1]), static_cast<float>(rotation[2]),
                static_cast<float>(rotation[3])},
            Vec3{static_cast<float>(scale[0]), static_cast<float>(scale[1]), static_cast<float>(scale[2])});
        asset.nodes.push_back(handle);
        TransformNodeRecord& record = engine.transform_nodes[handle.value];
        if (const auto extras = optional(node, "extras")) record.gltf_extras_json = extras->stringify();
        if (const auto matrix = optional(node, "matrix")) {
            locals.push_back(gltf_matrix_from_json(&*matrix));
            record.local_matrix.emplace(locals.back().begin(), locals.back().end());
        } else {
            locals.push_back(trs_matrix(position, Vec4d{rotation[0], rotation[1], rotation[2], rotation[3]},
                Vec3d{scale[0], scale[1], scale[2]}));
        }
    }
    std::vector<bool> in_scene(nodes.size(), false);
    const auto link = [&](auto&& self, std::size_t index, TransformNodeHandle parent, const Matrix* parent_world) -> void {
        in_scene.at(index) = true;
        worlds[index] = parent_world ? upstream::matrix_product(*parent_world, locals[index]) : gltf_rooted_world(locals[index]);
        set_transform_node_parent(engine, asset.nodes[index], parent);
        push_transform_node_child(engine, parent, asset.nodes[index]);
        for (const ts::JsonValue& child : gltf_array_or_empty(nodes[index], "children"))
            self(self, unsigned_value(child), asset.nodes[index], &worlds[index]);
    };
    const JsonArray scenes = gltf_array_or_empty(document, "scenes");
    if (const std::size_t scene = unsigned_or(document, "scene", 0); scene < scenes.size())
        for (const ts::JsonValue& root : gltf_array_or_empty(scenes[scene], "nodes")) {
            const std::size_t index = unsigned_value(root);
            if (find_gltf_parent(parents, static_cast<double>(index)) >= 0.0)
                refuse_runtime_gltf("a scene root that is another node's child");
            link(link, index, asset.root_node, nullptr);
        }

    RuntimeGltfMaterials materials;
    const auto each_primitive = [&](const auto& visit) {
        for (std::size_t index = 0; index < nodes.size(); ++index) {
            const auto mesh = optional(nodes[index], "mesh");
            if (!mesh) continue;
            if (!in_scene[index]) refuse_runtime_gltf("a mesh outside the default scene");
            const ts::JsonValue& definition = meshes.at(unsigned_value(*mesh));
            for (const ts::JsonValue& primitive : json_array(required(definition, "primitives")))
                visit(index, definition, primitive);
        }
    };
    each_primitive([&](std::size_t, const ts::JsonValue&, const ts::JsonValue& primitive) { materials.select(primitive); });
    materials.build(engine, buffer, container, tables.views);
    each_primitive([&](std::size_t index, const ts::JsonValue& definition, const ts::JsonValue& primitive) {
        const GltfPrimitiveStreams streams = runtime_primitive_streams(tables.accessors, primitive);
        ModelGeometry geometry = decode_gltf_primitive(buffer, container, tables.views, streams, "triangle-list");
        geometry.owned_packed_geometry = true;
        geometry.cpu_uv2s = streams.texcoords1 != nullptr;
        geometry.cpu_tangents = geometry.has_tangents && engine.device_recovery != nullptr;
        geometry.cpu_colors = geometry.has_vertex_colors && engine.device_recovery != nullptr;
        if (!geometry.vertices.empty()) {
            const auto bounds = gltf_compute_aabb(GltfPositionsView{&geometry.vertices});
            const auto corner = [&](std::size_t end) {
                return Vec3{static_cast<float>(bounds[end][0]), static_cast<float>(bounds[end][1]),
                    static_cast<float>(bounds[end][2])};
            };
            geometry.bounds_min = corner(0);
            geometry.bounds_max = corner(1);
        }
        const std::size_t target_count = geometry.morph_positions.size();
        const double vertex_count = static_cast<double>(geometry.vertices.size());
        MeshRecord record{};
        const std::string mesh_name = string_or(definition, "name");
        record.name = mesh_name.empty() ? "gltf_mesh_" + std::to_string(asset.meshes.size()) : mesh_name;
        record.scene_node_name = engine.transform_nodes[asset.nodes[index].value].name;
        record.geometry = store_geometry_record(engine, std::move(geometry));
        record.has_bounds = true;
        record.material = materials.of(primitive);
        record.authored_sign = -1;
        record.gltf_cpu_colors_retained = engine.device_recovery != nullptr;
        record.runtime_attribute_features = true;
        // gltf-feature-primitive.ts winds a primitive under a positive world
        // determinant the other way; the authored mark is that one with the
        // loaded world's handedness taken back out.
        const double determinant = upstream::pinned_mat4_determinant3(worlds[index]);
        record.clockwise_front_face = determinant > 0.0;
        record.authored_clockwise_front_face = record.clockwise_front_face != (determinant < 0.0);
        // gltf-feature-extras.ts#applyMesh: primitive.extras ?? gltfMesh.extras ?? node.extras.
        for (const ts::JsonValue* owner : {&primitive, &definition, &nodes[index]})
            if (const auto extras = optional(*owner, "extras")) {
                record.gltf_extras_json = extras->stringify();
                break;
            }
        record.morph_targets_attached = record.gpu_deformation = target_count > 0;
        const MeshHandle handle = store_mesh_record(engine, std::move(record));
        if (target_count > 0) {
            auto morph = std::make_shared<MorphTargetData>();
            morph->vertex_count = vertex_count;
            std::vector<float> weights;
            for (const double weight : double_array(optional(definition, "weights")))
                weights.push_back(static_cast<float>(weight));
            MeshRecord& stored = engine.meshes[handle.value];
            upstream::store_morph_target_weights(stored, target_count, weights);
            morph->weights = stored.morph_storage_weights;
            morph->meshes.push_back(handle);
            stored.morph_targets = std::move(morph);
        }
        set_mesh_transform_parent(engine, handle, asset.nodes[index]);
        push_transform_node_child(engine, asset.nodes[index], handle);
        asset.meshes.push_back(handle);
    });

    const AssetHandle asset_handle{static_cast<std::uint32_t>(engine.assets.size())};
    engine.transform_nodes[asset.root_node.value].import_owner = asset_handle;
    for (const TransformNodeHandle& node : asset.nodes)
        engine.transform_nodes[node.value].import_owner = asset_handle;
    for (const MeshHandle& mesh : asset.meshes)
        engine.meshes[mesh.value].import_owner = asset_handle;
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
