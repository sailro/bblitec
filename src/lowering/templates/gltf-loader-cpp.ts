import { gltfCpuStreamsCpp } from "../gltf/cpu-streams.js";
import { outlineLoweredBody } from "../../compiler/lowered-body.js";
import { compressedTextureFormat } from "../../compressed-texture-format.js";
// The document key packaging names the converted Gaussian-splat rows under,
// from the module that owns the document schema both sides read.
import {
    GAUSSIAN_SPLAT_DOCUMENT_KEY,
    GLTF_MESH_WALKS,
    GLTF_SOURCE_ALBEDO_IDENTITIES,
    GLTF_VARIANT_PLAN,
    GLTF_MESH_PLAN,
} from "../../gltf-document.js";
import type { GltfLoaderOptions } from "../gltf-lowerer.js";
import {
    gltfAnimationRuntimeTypesCpp,
    gltfAnimationMatrixTransportCpp,
    gltfAnimationPoseTransportCpp,
    gltfAnimationLoadingCpp,
    gltfAnimatedLightCpp,
} from "../gltf/animation-runtime.js";
import { gltfIblBrdfLutCpp, gltfIblPreparationCpp } from "../gltf/ibl.js";
import { gltfMaterialProjection } from "../gltf/material-projection.js";
import { recordAt } from "../../compiler/record-access.js";
import { gltfContainerProfilesCpp } from "../resource-profiles.js";
/**
 * The generated glTF loader.
 *
 * `nonTrianglePrimitives` mirrors the predicate behind Babylon Lite's
 * dynamically imported `gltf-feature-primitive.js`: a primitive whose mode
 * is not the triangle-list default. Upstream keeps topology off its core
 * path deliberately (`pbr-primitive-topology.ts` is a module of its own so
 * ordinary PBR scenes never carry the topology names), so a scene whose
 * assets are all triangle lists emits this loader without any of it.
 *
 * `lowered` carries the segments produced from the pinned ASTs at
 * generation time (`gltf-lowerer.ts`), replacing what used to be
 * hand-transcribed C++ in this string: a changed pinned formula now
 * changes — or refuses — the emitted loader instead of leaving stale
 * text behind an unrelated assertion.
 */
interface GltfLoaderLoweredSegments {
    animationStorage: string;
    animationMask: string;
    animationPlayback: string;
    animationPose: string;
    animationEvaluator: string;
    animationBoneOverrides: string;
    animationRootFlip: string;
    animationFactory: string;
    animationWeighted: string;
    animationWeightedTransport: { types: string; dispatcher: string };
    animationPointers: string;
    /** Complete pinned DataView component reader, including normalization. */
    accessorNormalization: string;
    /** Pinned accessor component counts and typed-array constructor widths. */
    accessorShape: string;
    hierarchy: string;
    parserJson: string;
    inverseBindMatrices: string;
    animationNodeRest: string;
    deformationState: string;
    animationBindings: string;
    materialAssembly: string;
    materialTextures: string;
    materialProperties: string;
    iblLoading: string;
    assetSceneSetup: string;
    gaussianSplatSetup: string;
    assetSceneSetupOrder: string[];
    /** Pinned sRGB byte conversion. */
    factorBake: string;
    /**
     * `local_matrix`, lowered from
     * `src/loader-gltf/gltf-parser.ts#computeNodeWorldMatrix` (the
     * authored-matrix arm, the three JSON keys and their whole-array
     * defaults, the compose argument order) through the same
     * `composeMat4IntoBuffer` walk `trs_matrix` uses — but reading the raw
     * JSON doubles and rounding once per lane at the store, which is
     * the pin's own precision chain. See the round-3/4 notes in
     * `gltf-lowerer.ts`.
     */
    matrixLocal: string;
    /**
     * `trs_matrix`, lowered from
     * `src/math/compose-mat4-into-buffer.ts#composeMat4IntoBuffer` — every product
     * local and store expression comes from the pin.
     */
    matrixCompose: string;
    /**
     * `gltf_rooted_world`, the left multiply by
     * `src/loader-gltf/gltf-parser.ts#GLTF_ROOT` that parents every
     * hierarchy root.
     */
    rootedWorld: string;
    /** The record's root edit set to the pin's root where it is not the record's default (`pinnedRootScaling`). */
    rootEditStart: string;
    /**
     * The glTF `camera` node property (`_camera` feature), lowered from
     * `src/loader-gltf/gltf-feature-camera.ts#applyAsset`: the fold that
     * writes an imported camera's fixup-node world, the load-time walk
     * that builds one parented FreeCamera per referencing node, and the
     * per-pose refresh that keeps a live node's camera following it.
     * Empty strings when the scene never reached `enableGltfCameras`.
     */
    gltfCameraParentWriter: string;
    gltfCameraLoading: string;
    gltfCameraPoseRefresh: string;
    /**
     * The opt-in bone-control chunk: the skeleton build with its eager
     * bake, and the two entry points a scene reaches it through. Empty
     * strings when the scene never reached `enableBoneControl`.
     */
    boneControlLoading: string;
    boneControlEntryPoints: string;
}

/**
 * The pin's own hierarchy (load-gltf.ts buildNodeHierarchy), built before the
 * primitives load: the synthetic `__root__`, whose TRS is the asset's root
 * edit, and one transform node per glTF node from the TRS -- or the raw,
 * locked `matrix` -- the pin built it with, linked and listed in the pin's
 * order. Each primitive then hangs under its node with an identity TRS.
 */
function gltfNodeHierarchyCpp(): string {
    return `    std::vector<std::vector<MeshHandle>> node_mesh_children(node_json.size());
    {
        const auto& hierarchy = required(mesh_plan, "hierarchy").as_object();
        const auto lanes = [](const ts::JsonValue& planned_node, const char* key, std::size_t count) {
            const ts::JsonValue values = required(planned_node, key);
            if (values.array_size() != count) throw std::runtime_error("Invalid glTF node transform.");
            std::array<double, 4> result{};
            for (std::size_t lane = 0; lane < count; ++lane) result[lane] = values.array_at(lane).as_number();
            return result;
        };
        const auto create_node = [&](const ts::JsonValue& planned_node, std::string name) {
            const auto translation = lanes(planned_node, "translation", 3);
            const auto rotation = lanes(planned_node, "rotation", 4);
            const auto scaling = lanes(planned_node, "scaling", 3);
            return create_transform_node(engine, std::move(name),
                Vec3d{translation[0], translation[1], translation[2]},
                Vec4{static_cast<float>(rotation[0]), static_cast<float>(rotation[1]),
                    static_cast<float>(rotation[2]), static_cast<float>(rotation[3])},
                Vec3{static_cast<float>(scaling[0]), static_cast<float>(scaling[1]),
                    static_cast<float>(scaling[2])});
        };
        const ts::JsonValue& root = required(hierarchy, "root");
        {
            // The root edit starts as the pin's __root__ the plan carries
            // (its scaling the build's handedness's), so the edit and the
            // node it drives agree from the first frame.
            const auto translation = lanes(root, "translation", 3);
            const auto rotation = lanes(root, "rotation", 4);
            const auto scaling = lanes(root, "scaling", 3);
            asset.root_position = Vec3d{translation[0], translation[1], translation[2]};
            asset.root_scaling = Vec3d{scaling[0], scaling[1], scaling[2]};
            const Vec4d quaternion{rotation[0], rotation[1], rotation[2], rotation[3]};
            if (quaternion.x != asset.root_rotation_quaternion.x || quaternion.y != asset.root_rotation_quaternion.y ||
                quaternion.z != asset.root_rotation_quaternion.z || quaternion.w != asset.root_rotation_quaternion.w) {
                asset.root_rotation_quaternion = quaternion;
                ++asset.root_quaternion_version;
            }
        }
        asset.root_node = create_node(root, "__root__");
        ${recordAt("engine.transform_nodes", "asset.root_node")}.gltf_scaffolding_root = true;
        const bool hierarchy_prepared = file.hierarchy.prepared;
        file.hierarchy.prepared = false;
        if (hierarchy_prepared) {
            if (file.hierarchy.root_extras_json) {
                ${recordAt("engine.transform_nodes", "asset.root_node")}.gltf_extras_json = std::move(*file.hierarchy.root_extras_json);
                file.hierarchy.root_extras_json.reset();
            }
        } else if (const auto* gltf_asset = optional(document, "asset"); gltf_asset && gltf_asset->is_object()) {
            if (const auto extras = optional(*gltf_asset, "extras"))
                ${recordAt("engine.transform_nodes", "asset.root_node")}.gltf_extras_json = extras->stringify();
        }
        const auto& planned_nodes = required(hierarchy, "nodes").as_array();
        if (planned_nodes.size() != node_json.size())
            throw std::runtime_error("Invalid glTF node hierarchy storage.");
        asset.nodes.resize(planned_nodes.size());
        for (std::size_t index = 0; index < planned_nodes.size(); ++index) {
            if (planned_nodes[index].is_null()) continue;
            const ts::JsonValue& planned_node = planned_nodes[index];
            asset.nodes[index] = create_node(planned_node, std::string(required(planned_node, "name").as_string_view()));
            TransformNodeRecord& node = ${recordAt("engine.transform_nodes", "asset.nodes[index]")};
            if (hierarchy_prepared && index < file.hierarchy.nodes.size() && file.hierarchy.nodes[index]) {
                auto prepared_node = file.hierarchy.nodes[index].take();
                if (prepared_node.extras_json) node.gltf_extras_json = std::move(*prepared_node.extras_json);
                if (prepared_node.local_matrix) node.local_matrix.emplace(prepared_node.local_matrix->begin(), prepared_node.local_matrix->end());
            } else {
                if (const auto extras = optional(node_json[index], "extras"))
                    node.gltf_extras_json = extras->stringify();
                if (const auto matrix = optional(planned_node, "matrix")) {
                    const auto& storage = accessors.at(unsigned_value(*matrix));
                    if (storage.type != "VEC4" || storage.component_type != 5126 || storage.count != 4)
                        throw std::runtime_error("Invalid glTF node matrix storage.");
                    const auto local = read_matrix(storage, 0);
                    node.local_matrix.emplace(local.begin(), local.end());
                }
            }
            node.local_matrix_locked = required(planned_node, "locked").as_boolean();
        }
        const auto node_at = [&](std::size_t index) -> const TransformNodeHandle& {
            const TransformNodeHandle& node = asset.nodes.at(index);
            if (node.value == invalid_handle)
                throw std::runtime_error("A glTF node links a node its scene does not reach.");
            return node;
        };
        for (std::size_t index = 0; index < planned_nodes.size(); ++index) {
            if (planned_nodes[index].is_null()) continue;
            const ts::JsonValue parent = required(planned_nodes[index], "parent");
            set_transform_node_parent(engine, asset.nodes[index],
                parent.as_number() < 0.0 ? asset.root_node : node_at(unsigned_value(parent)));
        }
        for (const ts::JsonValue& child : required(hierarchy, "rootChildren").as_array())
            push_transform_node_child(engine, asset.root_node, node_at(unsigned_value(child)));
        for (std::size_t index = 0; index < planned_nodes.size(); ++index) {
            if (planned_nodes[index].is_null()) continue;
            if (const auto children = optional(node_json[index], "children"))
                children->for_each_element([&](const ts::JsonValue& child) {
                    push_transform_node_child(engine, asset.nodes[index], node_at(unsigned_value(child)));
                });
        }
    }
`;
}

/** A node's meshes join its traversal list after its child nodes, as the pin pushes them. */
function gltfNodeMeshChildrenCpp(): string {
    return `    for (std::size_t index = 0; index < node_mesh_children.size(); ++index) {
        for (const MeshHandle mesh : node_mesh_children[index])
            push_transform_node_child(engine, asset.nodes.at(index), mesh);
    }
`;
}

/** One lowered glTF extension default: the JSON key and the C++ literal. */
export function gltfLoaderCpp(
    provenance: string,
    lowered: GltfLoaderLoweredSegments,
    options: GltfLoaderOptions = {},
): string {
    const {
        vat = false,
        deformPicking = false,
        deformedPosition = false,
        pinnedSkeletonPalette = false,
        nodeTransforms = false,
        sourceTextureReads = false,
        sourceMeshWalks = false,
        nonTrianglePrimitives = false,
        gaussianSplats = false,
        nodeVisibility = false,
        interactivity = false,
        animationPointer = false,
        animationPointerMaterials = false,
        selectedMaterialVariant = "",
        gltfCameras = false,
        boneControl = false,
        compressedImages = false,
        containerProfiles,
    } = options;
    // An animated punctual light follows its source node through the
    // pinned light-world direction writer.
    const animatedLight = animationPointer ? gltfAnimatedLightCpp() : undefined;
    // The scene selected a variant, so the loader resolves each mapped
    // primitive's material. `JSON.stringify` is the C++ string literal: the
    // name is asset-declared text, and every other interpolated literal in
    // this template is a pin-derived JSON key that needs no escaping.
    const materialVariants = selectedMaterialVariant !== "";
    const selectedVariantLiteral = JSON.stringify(selectedMaterialVariant);

    const factorBake = lowered.factorBake;
    const load = outlineLoweredBody("load_gltf", provenance, [
        `    ts::ArrayBuffer& buffer = file.buffer;
${
    animationPointer
        ? `    const auto source_container=file.container;
    const auto& container=*source_container;`
        : "    const upstream::ParsedGlbContainer& container = *file.container;"
}
    const JsonObject& document = container.json.as_object();
    const JsonArray& view_json = array_or_empty(document, "bufferViews");
    const JsonArray& accessor_json = array_or_empty(document, "accessors");
    const JsonArray& image_json = array_or_empty(document, "images");
    const JsonArray& texture_json = array_or_empty(document, "textures");
    const JsonArray& sampler_json = array_or_empty(document, "samplers");
    const JsonArray& material_json = array_or_empty(document, "materials");
${
    animationPointerMaterials || interactivity
        ? `    const JsonArray& mesh_json = array_or_empty(document, "meshes");
`
        : ""
}    const JsonArray& node_json = array_or_empty(document, "nodes");
    const JsonArray& skin_json = array_or_empty(document, "skins");
    const auto& mesh_plan = required(document, "${GLTF_MESH_PLAN}").as_object();
    const auto& source_animation = required(mesh_plan, "animation");
    const bool animated = !source_animation.is_null() && required(source_animation.as_object(), "accepted").as_boolean();
    const bool retained_pose = animated${boneControl ? ' || !required(mesh_plan, "animationBindings").is_null()' : ""};

    GltfTables tables = take_prepared(&file.tables, [&] { return gltf_tables(view_json, accessor_json, container); });
    std::vector<BufferViewInfo> views = std::move(tables.views);
    std::vector<AccessorInfo> accessors = std::move(tables.accessors);
    const auto& planned_materials = required(mesh_plan, "materials").as_array();
    const auto& planned_meshes = required(mesh_plan, "meshes").as_array();
    const auto& planned_geometries = required(mesh_plan, "geometries").as_array();
    std::vector<MaterialHandle> materials;
    materials.reserve(planned_materials.size());
${animationPointer ? "    std::vector<GltfPbrValue> source_physical_properties;\n    source_physical_properties.reserve(planned_materials.size());" : ""}
${animationPointerMaterials || interactivity ? `    std::vector<MaterialHandle> source_materials(material_json.size());` : ""}
${
    sourceTextureReads
        ? `
    // Association IDs come from the pin's image cache and Texture2D wrappers
    // at packaging. Each load allocates fresh public producer identities.
    const auto& source_albedo = required(document, "${GLTF_SOURCE_ALBEDO_IDENTITIES}").as_object();
    const auto& source_associations = required(source_albedo, "materials").as_array();
    const auto& source_fallbacks = required(source_albedo, "fallbackTexels").as_object();
    if (source_associations.size() != material_json.size() + 1) {
        throw std::runtime_error("Invalid glTF albedo association count.");
    }
    std::unordered_map<std::size_t, std::uint64_t> source_texture_identities;
    const auto retain_source_albedo = [&](MaterialHandle handle, std::size_t material_index) {
        const auto association = unsigned_value(source_associations.at(material_index));
        auto [identity, inserted] = source_texture_identities.try_emplace(association, 0);
        if (inserted) identity->second = engine.next_file_texture_identity++;
        auto texture = material_texture(engine, handle, MaterialTextureSlot::base_color);
        texture.identity = identity->second;
        if (const auto* fallback = optional(source_fallbacks, std::to_string(association))) {
            const auto& lanes = fallback->as_array();
            if (lanes.size() != 4) throw std::runtime_error("Invalid glTF albedo fallback texel.");
            std::vector<std::uint8_t> texel(4);
            for (std::size_t lane = 0; lane < texel.size(); ++lane) {
                const auto byte = unsigned_value(lanes[lane]);
                if (byte > 255) throw std::runtime_error("Invalid glTF albedo fallback byte.");
                texel[lane] = static_cast<std::uint8_t>(byte);
            }
            texture.data.bytes = std::move(texel);
            texture.width = texture.data.rgba_width = 1;
            texture.height = texture.data.rgba_height = 1;
        }
        ${recordAt("engine.materials", "handle")}.source_albedo_texture = std::move(texture);
    };
    const auto* source_emissive = optional(source_albedo, "emissive");
    if (source_emissive && source_emissive->as_array().size() != material_json.size() + 1) {
        throw std::runtime_error("Invalid glTF emissive association count.");
    }
    const auto retain_source_emissive = [&](MaterialHandle handle, std::size_t material_index) {
        if (!source_emissive) return;
        const auto association = source_emissive->as_array().at(material_index).as_number();
        if (association < 0.0) return;
        auto [identity, inserted] = source_texture_identities.try_emplace(gltf_checked_index(association), 0);
        if (inserted) identity->second = engine.next_file_texture_identity++;
        auto texture = material_texture(engine, handle, MaterialTextureSlot::emissive);
        texture.identity = identity->second;
        ${recordAt("engine.materials", "handle")}.source_emissive_texture = std::move(texture);
    };`
        : ""
}
    if (!file.materials.materials_staged) {
        stage_gltf_materials(file.materials, buffer, container, document, views, image_json, texture_json,
            sampler_json, material_json, mesh_plan);
    }
    file.materials.materials_staged = false;
    for (std::size_t index = 0; index < planned_materials.size(); ++index) {
        GltfPreparedMaterial staged = file.materials.staged_materials.at(index).take();
        const auto handle = store_material_record(engine, std::move(staged.record));
${animationPointer ? "        source_physical_properties.push_back(std::move(staged.source_properties));" : ""}
${
    sourceTextureReads
        ? `        retain_source_albedo(handle, staged.source_material_index);
        retain_source_emissive(handle, staged.source_material_index);`
        : ""
}
        materials.push_back(handle);
    }
${
    animationPointerMaterials || interactivity
        ? `    // Pointer and interactivity indices refer to original glTF definitions.
    for (const ts::JsonValue& planned : planned_meshes) {
        const ts::JsonValue& node = node_json.at(unsigned_value(required(planned, "node")));
        const ts::JsonValue& mesh = mesh_json.at(unsigned_value(required(node, "mesh")));
        const ts::JsonValue primitive = required(mesh, "primitives").array_at(unsigned_value(required(planned, "primitive")));
        if (const auto source = optional(primitive, "material"))
            source_materials.at(unsigned_value(*source)) = materials.at(unsigned_value(required(planned, "material")));
    }`
        : ""
}
    if (file.materials.variant_plan_check) static_cast<void>(file.materials.variant_plan_check.get());
    for (auto& variant_promise : file.materials.staged_variant_materials) {
        materials.push_back(store_material_record(engine, variant_promise.take()));
    }

${
    containerProfiles
        ? `    // Containers load in a generation-unknown order, so each material
    // names its document's composed slot instead of its handle's.
    const std::uint32_t material_profile = gltf_container_profile(file.path).materials;
    for (std::size_t index = 0; index < materials.size(); ++index)
        ${recordAt("engine.materials", "materials[index]")}.pbr_composition_profile =
            material_profile + static_cast<std::uint32_t>(index);
`
        : ""
}    const auto parents = take_prepared(&file.animation.parents, [&] { return prepare_gltf_parents(document); });

    AssetRecord asset;${lowered.rootEditStart}
    js::Callback<void(Scene&)> ibl_scene_setup;${gaussianSplats ? "\n    js::Callback<void(Scene&)> gaussian_splat_setup;" : ""}${interactivity ? "\n    js::Callback<void(Scene&)> interactivity_scene_setup;" : ""}${
        interactivity || animationPointer
            ? `
    // glTF node-to-mesh identities, filled by the mesh walk
    // below; the rest of the asset's tables join it once the document is
    // loaded (see the scene-setup chain).
    asset.node_meshes.resize(node_json.size());`
            : ""
    }
${lowered.iblLoading}${
            gaussianSplats
                ? `
    const auto prepared_splats = std::make_shared<std::vector<PreparedGltfSplat>>();
    // KHR_gaussian_splatting: packaging ran the pin's own preParse and
    // applyAsset over this document (compressed-geometry.ts), so what is left
    // of the extension is the 32-byte-per-splat row buffer each GS primitive
    // converted to, appended as an ordinary bufferView. Building the cloud is
    // the engine half of the pin's attachParsedSplat; registering it on a
    // scene is the scene half, which the container's own scene hook performs
    // -- exactly where the pinned feature's _sceneSetup performs it.
    if (file.splats) {
        *prepared_splats = std::move(*file.splats);
        file.splats.reset();
        const AssetHandle self{static_cast<std::uint32_t>(engine.assets.size())};
        gaussian_splat_setup = [self, prepared_splats](Scene& scene) {
            setup_gltf_gaussian_splats(scene, ${recordAt("scene.engine->assets", "self")}, *prepared_splats,
                [](Scene& target, const PreparedGltfSplat& item) {
                    const auto splat = create_gaussian_splatting_mesh(*target.engine, item.name, item.rows);
                    attach_gaussian_splatting_mesh(target, splat);
                    return splat;
                });
        };
    } else if (const ts::JsonValue* gaussian_splat_value =
            optional(document, "${GAUSSIAN_SPLAT_DOCUMENT_KEY}")) {
        for (const ts::JsonValue& entry_value :
                gaussian_splat_value->as_array()) {
            const JsonObject& entry = entry_value.as_object();
            const BufferViewInfo& view =
                views.at(unsigned_value(required(entry, "bufferView")));
            const std::uint8_t* rows =
                buffer.data() + container.bin_offset + view.offset;
            prepared_splats->push_back(PreparedGltfSplat{
                string_or(entry, "name"), std::vector<std::uint8_t>(rows, rows + view.length)});
        }
        const AssetHandle self{static_cast<std::uint32_t>(engine.assets.size())};
        gaussian_splat_setup = [self, prepared_splats](Scene& scene) {
            setup_gltf_gaussian_splats(scene, ${recordAt("scene.engine->assets", "self")}, *prepared_splats,
                [](Scene& target, const PreparedGltfSplat& item) {
                    const auto splat = create_gaussian_splatting_mesh(*target.engine, item.name, item.rows);
                    attach_gaussian_splatting_mesh(target, splat);
                    return splat;
                });
        };
    }`
                : ""
        }
    const GltfMatrixReader read_matrix{buffer, container, views};
${
    animationPointer
        ? `    std::vector<AnimatedLightBinding> light_node_bindings;
`
        : ""
}${
            gltfCameras
                ? `    std::vector<AnimatedCameraBinding> camera_node_bindings;
`
                : ""
        }    std::vector<LightHandle> loaded_lights;
    const auto& planned_lights = required(mesh_plan, "lights").as_array();
    loaded_lights.reserve(planned_lights.size());
    for (std::size_t light_index = 0; light_index < planned_lights.size(); ++light_index) {
        PreparedGltfLight prepared_light = take_prepared(&file.lights, light_index, [&] {
            return prepare_gltf_light(planned_lights[light_index].as_object(), accessors, read_matrix);
        });
        const LightHandle handle{static_cast<std::uint32_t>(engine.lights.size())};
        engine.lights.push_back(std::move(prepared_light.record));
        loaded_lights.push_back(handle);${
            animationPointer
                ? `
        if (prepared_light.node) light_node_bindings.push_back(AnimatedLightBinding{handle, *prepared_light.node});`
                : ""
        }
    }
    for (const auto& index : required(mesh_plan, "sceneLights").as_array())
        asset.lights.push_back(loaded_lights.at(unsigned_value(index)));
${
    animationPointer
        ? `    std::vector<LightHandle> punctual_lights;
    for (const auto& index : required(mesh_plan, "lightTargets").as_array())
        punctual_lights.push_back(index.is_null() ? LightHandle{} : loaded_lights.at(unsigned_value(index)));
`
        : ""
}
${
    gltfCameras
        ? `${lowered.gltfCameraLoading}
`
        : ""
}    const auto animation_runtime =
        std::make_shared<AnimationRuntime>();
${
    animationPointer
        ? `    animation_runtime->light_nodes =
        std::move(light_node_bindings);
`
        : ""
}${
            gltfCameras
                ? `    animation_runtime->camera_nodes =
        std::move(camera_node_bindings);
`
                : ""
        }
    {
        GltfPreparedNodeRest prepared_rest = take_prepared(&file.animation.node_rest, [&] {
            return prepare_gltf_node_rest(document, parents);
        });
        animation_runtime->source_nodes = std::move(prepared_rest.source_nodes);${
            nodeTransforms
                ? ""
                : "\n        animation_runtime->nodes = std::move(prepared_rest.nodes);"
        }
    }
    animation_runtime->skins = take_prepared(&file.animation.skins, [&] {
        return prepare_gltf_skins(skin_json, buffer, container, views, accessors);
    });
    std::vector<std::size_t> animation_mesh_indices(planned_meshes.size(), std::numeric_limits<std::size_t>::max());
${nodeTransforms ? gltfNodeHierarchyCpp() : ""}`,
        {
            captures: [
                { name: "engine", type: "Engine" },
                { name: "planned_meshes", type: "const JsonArray" },
                { name: "planned_geometries", type: "const JsonArray" },
                { name: "node_json", type: "const JsonArray" },
                { name: "animated", type: "const bool" },
                { name: "retained_pose", type: "const bool" },
                {
                    name: "animation_runtime",
                    type: "const std::shared_ptr<AnimationRuntime>",
                },
                { name: "file", type: "GltfSource" },
                { name: "accessors", type: "std::vector<AccessorInfo>" },
                { name: "buffer", type: "ts::ArrayBuffer" },
                {
                    name: "container",
                    type: "const upstream::ParsedGlbContainer",
                },
                { name: "views", type: "std::vector<BufferViewInfo>" },
                { name: "read_matrix", type: "const GltfMatrixReader" },
                { name: "document", type: "const JsonObject" },
                { name: "materials", type: "std::vector<MaterialHandle>" },
                { name: "asset", type: "AssetRecord" },
                {
                    name: "animation_mesh_indices",
                    type: "std::vector<std::size_t>",
                },
                { name: "mesh_plan", type: "const JsonObject" },
                ...(nodeTransforms
                    ? [
                          {
                              name: "node_mesh_children",
                              type: "std::vector<std::vector<MeshHandle>>",
                          },
                      ]
                    : []),
            ],
            code: `${containerProfiles ? "    const std::uint32_t mesh_profile = gltf_container_profile(file.path).meshes;\n" : ""}    // gltf-feature-gpu-instancing builds one matrix array per node and
    // passes that same array to each of the node's mesh primitives.
    std::unordered_map<std::size_t, js::F32Array> node_instance_matrices;
${options.cpuGeometry ? "    GltfCpuStreamCache cpu_stream_cache;" : ""}
    for (std::size_t gltf_mesh_counter = 0; gltf_mesh_counter < planned_meshes.size(); ++gltf_mesh_counter) {
            const ts::JsonValue& planned = planned_meshes[gltf_mesh_counter];
            const ts::JsonValue setup = required(planned, "setup");
            PreparedGltfMeshMeta meta = take_prepared(&file.mesh_meta, gltf_mesh_counter, [&] {
                return prepare_planned_mesh_meta(document, node_json, planned_meshes, planned_geometries,
                    animation_runtime->skins, buffer, container, views, accessors, read_matrix, animated, gltf_mesh_counter);
            });
            const auto node_index = meta.node_index;
            std::optional<js::F32Array> instance_matrices;
            if (const auto instance_value = optional(setup, "instances")) {
                if (meta.deformed_geometry)
                    throw std::runtime_error("Animated or deformed GPU instances are not supported.");
                const auto found = node_instance_matrices.find(node_index);
                if (found != node_instance_matrices.end()) {
                    instance_matrices = found->second;
                } else {
                    const auto prepared_it = file.instance_matrices.find(node_index);
                    std::vector<float> raw_matrices = take_prepared(
                        prepared_it != file.instance_matrices.end() ? &prepared_it->second : nullptr,
                        [&] {
                            return read_gltf_instance_matrices(*instance_value, buffer, container, views, accessors, read_matrix);
                        });
                    instance_matrices.emplace(std::move(raw_matrices));
                    node_instance_matrices.emplace(node_index, *instance_matrices);
                }
            }
            const std::size_t material_index = meta.material_index;
            if (material_index >= materials.size()) throw std::runtime_error("Invalid glTF mesh material slot.");
            ModelGeometry geometry = take_prepared(&file.geometries, gltf_mesh_counter, [&] {
                return decode_planned_primitive(buffer, container, views, accessors, mesh_plan, gltf_mesh_counter);
            });
            const std::uint32_t geometry_slot =
                store_geometry_record(engine, std::move(geometry));
            MeshRecord record;
            record.scene_node_name = std::move(meta.scene_node_name);
            record.name = std::move(meta.name);
            record.geometry = geometry_slot;
${
    options.cpuGeometry
        ? `            if (gltf_mesh_counter < file.cpu_streams.size() && file.cpu_streams[gltf_mesh_counter]) {
                const PreparedMeshCpuStreams prepared_cpu = file.cpu_streams[gltf_mesh_counter].take();
                record.cpu_streams = hydrate_gltf_cpu_streams(prepared_cpu, file.cpu_stream_views, cpu_stream_cache);
            } else {
                record.cpu_streams = read_gltf_cpu_streams(required(planned, "cpu").as_object(), cpu_stream_cache, buffer, container, views, accessors);
            }`
        : ""
}
            // load-gltf.ts sets boundMin/boundMax on every primitive.
            record.has_bounds = true;
            record.material = materials[material_index];
            // The primitive's winding mark (gltf-feature-primitive.ts
            // stamps \`frontFace: "cw"\` on a mirrored primitive) over the
            // file's own indices; each material family winds it as its
            // pipeline states (\`render_pipeline_clockwise\`). The
            // mirrored-mesh watcher XORs the live world's handedness against
            // the baseline: the loaded world already carries the root mirror,
            // so the baseline is the mark with that handedness taken back out.
            record.authored_clockwise_front_face =
                meta.source_clockwise != meta.mirrored_world;
            record.clockwise_front_face = meta.source_clockwise;
            if (meta.visible_defined)
                record.visible = meta.visible;${
                    !nodeVisibility
                        ? `
            if (!record.visible) throw std::runtime_error("Prepared glTF visibility requires visibility support.");`
                        : ""
                }
            // The pin's glTF mesh is an identity-TRS child of its node, so
            // the node's world is the record's parent world.${
                nodeTransforms
                    ? `
            // Scene code writes node transforms, so that world is the node's
            // scene node's, composed through the hierarchy live: the record
            // hangs under it below, and a pose writes its channels into the
            // scene nodes. Skeleton palettes compose under the live mesh world.`
                    : `
            record.parent_world = meta.mesh_world;`
            }
            // mesh.skeleton / mesh.morphTargets upstream, as plain facts.
            record.skeleton_attached = meta.has_skin;
            record.morph_targets_attached = meta.has_morph;
            if (meta.gltf_extras_json) record.gltf_extras_json = std::move(*meta.gltf_extras_json);
            record.authored_sign = -1;
            record.gltf_cpu_colors_retained = engine.device_recovery != nullptr;
${containerProfiles ? "            store_next_mesh_with_profile(engine, mesh_profile + static_cast<std::uint32_t>(gltf_mesh_counter));\n" : ""}            const MeshHandle mesh_handle =
                store_mesh_record(engine, std::move(record));
            if (instance_matrices) {
                set_thin_instances(engine, mesh_handle, *instance_matrices, static_cast<double>(instance_matrices->size()) / 16.0);
                // The GPU-instancing feature's enableThinInstanceWorldBounds.
                ${recordAt("engine.meshes", "mesh_handle")}.thin_instance_world_bounds = true;
            }
${
    nodeTransforms
        ? `            set_mesh_transform_parent(engine, mesh_handle, asset.nodes.at(node_index));
            node_mesh_children[node_index].push_back(mesh_handle);
`
        : ""
}
            if (meta.deformed_geometry) {
                // Both the pinned per-bone palette texture and the diagnostic
                // storage bone buffer grow with the skin's joint count.
                ${recordAt("engine.meshes", "mesh_handle")}
                    .gpu_deformation = true;
                publish_gltf_deformation(${recordAt("engine.meshes", "mesh_handle")},
                    ${nodeTransforms ? "" : "meta.mesh_world, "}meta.initial_joint_matrices, meta.has_skin, meta.morph_default_weights);
                // mesh.skeleton upstream: the node named a skin, so the
                // pose pass writes this record a joint palette rather than
                // its own world matrix.
${
    vat || deformPicking || deformedPosition
        ? `                ${recordAt("engine.meshes", "mesh_handle")}.skinned =
                    meta.skin_index !=
                    std::numeric_limits<std::size_t>::max();`
        : ""
}${
                pinnedSkeletonPalette
                    ? `
                // A mesh with no skin publishes no palette at all, so the
                // flag is about the transport rather than about this mesh.
                ${recordAt("engine.meshes", "mesh_handle")}
                    .pinned_bone_palette = true;`
                    : ""
            }
                animation_mesh_indices[gltf_mesh_counter] = animation_runtime->meshes.size();
                animation_runtime->meshes.push_back(
                    AnimatedMeshBinding{
                        mesh_handle,
                        node_index,
                        meta.skin_index,
                        std::move(meta.morph_default_weights),
                        std::numeric_limits<std::size_t>::max(),
                        std::numeric_limits<std::size_t>::max(),
                        retained_pose ? std::move(meta.initial_joint_matrices) : std::vector<Matrix>{},
                    });
            }
            asset.meshes.push_back(mesh_handle);${
                interactivity
                    ? `
            // Source applyAsset annotates only meshes reached by its node map.
            const auto& flow_node = required(mesh_plan, "flowGraphNodes").as_array().at(gltf_mesh_counter);
            asset.mesh_nodes.push_back(flow_node.is_null()
                ? std::numeric_limits<std::size_t>::max() : unsigned_value(flow_node));`
                    : ""
            }${
                interactivity || animationPointer
                    ? `
            asset.node_meshes[node_index].push_back(mesh_handle);`
                    : ""
            }
    }`,
        },
        `
${nodeTransforms ? gltfNodeMeshChildrenCpp() : ""}${
            interactivity || animationPointer
                ? `
        asset.node_children.resize(node_json.size());
        for (std::size_t index = 0; index < node_json.size(); ++index) {
            if (const auto children = optional(node_json[index], "children"))
                children->for_each_element([&](const ts::JsonValue& child) {
                    asset.node_children[index].push_back(unsigned_value(child));
                });
        }
        const auto& visibility = required(mesh_plan, "nodeVisibility").as_array();
        if (visibility.size() != node_json.size()) throw std::runtime_error("Invalid glTF node visibility storage.");
        asset.node_visible.reserve(visibility.size());
        for (const auto& value : visibility) asset.node_visible.push_back(value.as_boolean());
`
                : ""
        }
${
    animationPointer
        ? `    if(!source_animation.is_null()) {
        auto pointers=std::make_shared<GltfAnimationPointerRuntime>();
        pointers->engine=&engine;
        pointers->handles=materials;
        pointers->properties=std::move(source_physical_properties);
        pointers->document=GltfPbrValue{&container.json};
        pointers->node=[source_container,count=node_json.size()](std::size_t index) {
            if(index>=count)throw std::runtime_error("Invalid source animation node capture.");
            return GltfPbrValue{static_cast<double>(index)};
        };
        const auto self=AssetHandle{static_cast<std::uint32_t>(engine.assets.size())};
        pointers->effects.set_visibility=[self,&engine](GltfPbrValue node,GltfPbrValue visible) {
            set_gltf_node_visible(engine,self,gltf_checked_index(node.number()),visible.truthy());
            return GltfPbrValue{};
        };
        pointers->lookup_light=[punctual_lights](std::size_t index)->std::optional<LightHandle> {
            if(index>=punctual_lights.size()||punctual_lights[index].value==invalid_handle)return std::nullopt;
            return punctual_lights[index];
        };
        pointers->set_light_angle=[](Engine& target,LightHandle handle,double angle) {refresh_spot_light_cone(${recordAt("target.lights", "handle")},angle);};
        for(std::size_t index=0;index<loaded_lights.size();++index)
            pointers->add_light(loaded_lights[index],required(mesh_plan,"lights").as_array().at(index));
        pointers->configure_light_effects();
        pointers->initialize(required(source_animation.as_object(),"materialState"));
        animation_runtime->pointers=std::move(pointers);
    }`
        : ""
}
    if (retained_pose) {
        PreparedAnimationScope prepared_animation_scope(&file.animation);
${gltfAnimationLoadingCpp(options, lowered.animationRootFlip)}
${gltfAnimationPoseTransportCpp(options, lowered.gltfCameraPoseRefresh, animatedLight)}
${lowered.boneControlLoading}
    }
    if (asset.meshes.empty()${gaussianSplats ? " && prepared_splats->empty()" : ""}) throw std::runtime_error("glTF contains no renderable meshes.");
    install_asset_scene_meshes(asset, double_array(&required(mesh_plan, "sceneMeshes")));
${sourceMeshWalks ? "    load_source_mesh_walks(asset, document);" : ""}${
            interactivity
                ? `
    // The source feature's actual applyAsset result owns graph activation,
    // construction order and accessor resolution.
    const auto& flow_graphs = required(mesh_plan, "flowGraphs").as_array();
    if (!flow_graphs.empty()) {
        const AssetHandle self{static_cast<std::uint32_t>(engine.assets.size())};
        for (const auto& graph : flow_graphs) {
            asset.flow_graphs.push_back(FlowGraphHandle{self, static_cast<std::uint32_t>(unsigned_value(required(graph, "graphIndex")))});
        }
        asset.materials = source_materials;
        const std::string asset_name = file.path.substr(file.path.find_last_of("/\\\\") + 1);
        interactivity_scene_setup = [self, asset_name](Scene& scene) {
            attach_flow_graphs(scene, self, asset_name);
        };
    }`
                : ""
        }
    compose_gltf_scene_setup(asset, {${lowered.assetSceneSetupOrder.join(", ")}});
    asset.has_synthetic_root = true;${
        nodeTransforms
            ? `
    {
        // The tree stays unparented until addToScene (\`hierarchy_linked\`).
        const AssetHandle owner{static_cast<std::uint32_t>(engine.assets.size())};
        for (const MeshHandle mesh : asset.meshes)
            if (MeshRecord* record = current_mesh_record(engine, mesh)) record->import_owner = owner;
        ${recordAt("engine.transform_nodes", "asset.root_node")}.import_owner = owner;
        for (const TransformNodeHandle& node : asset.nodes)
            if (node.value != invalid_handle) ${recordAt("engine.transform_nodes", "node")}.import_owner = owner;
    }`
            : ""
    }
    engine.assets.push_back(std::move(asset));
    return AssetHandle{static_cast<std::uint32_t>(engine.assets.size() - 1)};`,
    ]);
    return `// ${provenance}
#include <bblite/features/has_image_decoder.hpp>
#include <bblite/features/workers.hpp>
#include <bblite/pal_gltf.hpp>
#include <bblite/pal_image_canvas.hpp>
#if BBLITE_WORKERS
#include <bblite/pal_native_workers.hpp>
#include <atomic>
#include <condition_variable>
#include <exception>
#include <mutex>
#endif
#include <bblite/runtime.hpp>
#include <bblite/js_data.hpp>
#include <bblite/ts_runtime.hpp>
#include <bblite/upstream/gltf_glb_parser.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
${compressedImages ? "#include <bblite/upstream/compressed_texture.hpp>\n" : ""}#include <bblite/upstream/pinned_world_transform.hpp>
#include <bblite/upstream/render_capabilities.hpp>
${interactivity || animationPointer ? "#include <bblite/upstream/subtree_visibility.hpp>\n#include <variant>\n" : ""}
#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <unordered_map>
#include <vector>

namespace bbl {
namespace {

using JsonArray = ts::JsonValue::Array;
using JsonObject = ts::JsonValue::Object;

const ts::JsonValue& required(const JsonObject& object, std::string_view key) {
    const auto found = object.find(key);
    if (found == object.end()) throw std::runtime_error("glTF is missing '" + std::string(key) + "'.");
    return found->second;
}

const ts::JsonValue* optional(const JsonObject& object, std::string_view key) {
    const auto found = object.find(key);
    return found == object.end() ? nullptr : &found->second;
}

${lowered.parserJson}

const JsonArray& array_or_empty(const JsonObject& object, std::string_view key) {
    static const JsonArray empty;
    const ts::JsonValue* value = optional(object, key);
    return value ? value->as_array() : empty;
}

std::size_t unsigned_value(const ts::JsonValue& value) {
    const double number = value.as_number();
    if (number < 0.0 || std::floor(number) != number) throw std::runtime_error("Expected unsigned integer.");
    return static_cast<std::size_t>(number);
}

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

std::size_t unsigned_or(const ts::JsonValue& object, std::string_view key, std::size_t fallback) {
    const auto value = optional(object, key);
    return value ? unsigned_value(*value) : fallback;
}
${
    sourceMeshWalks
        ? `
void load_source_mesh_walks(AssetRecord& asset, const JsonObject& document) {
    const auto* packed = optional(document, ${JSON.stringify(GLTF_MESH_WALKS)});
    if (!packed) return; // This file has no reached source collector.
    std::vector<std::vector<double>> walks;
    for (const auto& row : packed->as_array()) {
        auto& walk = walks.emplace_back();
        row.for_each_element([&](const ts::JsonValue& entry) { walk.push_back(entry.as_number()); });
    }
    install_asset_mesh_walks(asset, walks);
}
`
        : ""
}

bool bool_or(const ts::JsonValue& object, std::string_view key, bool fallback) {
    const auto value = optional(object, key);
    return value ? value->as_boolean() : fallback;
}

std::string string_or(const JsonObject& object, const std::string& key, std::string fallback = {}) {
    const ts::JsonValue* value = optional(object, key);
    if (value) return value->as_string();
    return fallback;
}

std::vector<double> double_array(const ts::JsonValue* value) {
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
}

${lowered.animationNodeRest}

${lowered.assetSceneSetup}
${lowered.gaussianSplatSetup}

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

${options.cpuGeometry ? gltfCpuStreamsCpp() : ""}
using Matrix = std::array<float, 16>;

${gltfCameras ? `struct AnimatedCameraBinding { CameraHandle camera{}; std::size_t node=0; Matrix local{}; };` : ""}
${animationPointer ? `struct AnimatedLightBinding { LightHandle light{}; std::size_t node=0; };` : ""}
${
    nodeTransforms
        ? ""
        : `
struct AnimatedNode {
    Vec3d translation{};
    Vec4d rotation{0.0, 0.0, 0.0, 1.0};
    Vec3d scale{1.0, 1.0, 1.0};
    // A node authored with a matrix keeps it verbatim: the pinned loader builds
    // such a node with createSceneNodeFromMatrix, which stores the raw matrix as
    // _localMatrix, and the local matrix reads _localMatrix in preference to the
    // composed translation/rotation/scale. Upstream never decomposes it.
    bool has_matrix = false;
    Matrix matrix{};
    int parent = -1;
    Matrix world{};
    bool computed = false;
    bool computing = false;

};
`
}
struct SkinRuntime {
    std::vector<std::size_t> joints;
    std::vector<Matrix> inverse_bind_matrices;
};

struct AnimatedMeshBinding {
    MeshHandle mesh{};
    std::size_t node = 0;
    std::size_t skin = std::numeric_limits<std::size_t>::max();
    std::vector<float> morph_default_weights;
    std::size_t skeleton_binding = std::numeric_limits<std::size_t>::max();
    std::size_t morph_node = std::numeric_limits<std::size_t>::max();
    std::vector<Matrix> initial_joint_matrices;
};

namespace gltf_anim_raw {
${lowered.animationBindings}

${lowered.animationStorage}
} // namespace gltf_anim_raw
using gltf_anim_raw::GltfAnimationSkeletonBinding;
using gltf_anim_raw::GltfAnimationMorphBinding;
using gltf_anim_raw::GltfAnimationBindingPlan;
using gltf_anim_raw::GltfAnimationFloats;
using gltf_anim_raw::GltfAnimationObjectRows;
using gltf_anim_raw::GltfAnimationPoseNode;
using gltf_anim_raw::GltfAnimationPoseSampler;
using gltf_anim_raw::GltfAnimationPoseChannel;
using gltf_anim_raw::GltfAnimationPoseSkeleton;
using gltf_anim_raw::GltfAnimationPoseMorph;
using gltf_anim_raw::GltfAnimationPoseBinding;
using gltf_anim_raw::GltfAnimationPoseState;
${lowered.animationPlayback}
${lowered.animationMask}
${gltfAnimationRuntimeTypesCpp(options)}
${lowered.animationWeightedTransport.types}

${lowered.accessorShape}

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
 * Prevalidate a tightly-packed float32 accessor over count elements so
 * decode_planned_primitive() and skin/animation readers can read elements
 * directly without per-component bounds checks or type switches. Returns
 * nullptr on any non-fast-path or out-of-range case so the caller falls back
 * to read_component() (which preserves exact error messages and
 * null-bufferView zero semantics).
 */
const std::uint8_t* fast_packed_float_stream(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t expected_components,
    std::size_t count) {
    if (count == 0) return nullptr;
    if (accessor.component_type != 5126 || accessor.normalized) return nullptr;
    if (accessor.buffer_view == std::numeric_limits<std::size_t>::max()) return nullptr;
    if (accessor.count < count) return nullptr;
    if (component_count(accessor.type) != expected_components) return nullptr;
    if (accessor.buffer_view >= views.size()) return nullptr;
    const BufferViewInfo& view = views[accessor.buffer_view];
    const std::size_t packed_stride = expected_components * sizeof(float);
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

struct GltfAccessorView {
    const ts::ArrayBuffer& buffer;
    const upstream::ParsedGlbContainer& container;
    const std::vector<BufferViewInfo>& views;
    const AccessorInfo& accessor;
    double operator[](std::size_t index) const {
        const auto components = component_count(accessor.type);
        return read_accessor_component(buffer, container, views, accessor, index / components, index % components, false);
    }
};

const std::uint8_t* fast_packed_joints_stream(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t expected_component_bytes,
    std::size_t count) {
    if (count == 0) return nullptr;
    const std::uint32_t expected_type = expected_component_bytes == 1 ? 5121u : 5123u;
    if (accessor.component_type != expected_type || accessor.normalized) return nullptr;
    if (accessor.buffer_view == std::numeric_limits<std::size_t>::max()) return nullptr;
    if (accessor.count < count) return nullptr;
    if (component_count(accessor.type) != 4) return nullptr;
    if (accessor.buffer_view >= views.size()) return nullptr;
    const BufferViewInfo& view = views[accessor.buffer_view];
    const std::size_t packed_stride = 4u * expected_component_bytes;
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

const std::uint8_t* fast_packed_index_stream(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const AccessorInfo& accessor,
    std::size_t expected_component_bytes) {
    if (accessor.count == 0) return nullptr;
    if (accessor.buffer_view == std::numeric_limits<std::size_t>::max()) return nullptr;
    if (component_count(accessor.type) != 1) return nullptr;
    if (accessor.buffer_view >= views.size()) return nullptr;
    const BufferViewInfo& view = views[accessor.buffer_view];
    if (view.stride != 0 && view.stride != expected_component_bytes) return nullptr;
    if (accessor.offset > view.length) return nullptr;
    const std::size_t available = view.length - accessor.offset;
    if (accessor.count > std::numeric_limits<std::size_t>::max() / expected_component_bytes) return nullptr;
    if (accessor.count * expected_component_bytes > available) return nullptr;
    if (container.bin_offset > buffer.byte_length() ||
        container.bin_length > buffer.byte_length() - container.bin_offset ||
        view.offset > container.bin_length ||
        view.length > container.bin_length - view.offset) {
        return nullptr;
    }
    return buffer.data() + container.bin_offset + view.offset + accessor.offset;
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

std::vector<float> gltf_skin_float32_view(const GltfAccessorView& view, double length) {
    const auto count = gltf_checked_index(length);
    const auto& accessor = view.accessor;
    if (accessor.type != "MAT4" || accessor.component_type != 5126 || accessor.normalized ||
        accessor.count > std::numeric_limits<std::size_t>::max() / 16 || count > accessor.count * 16 ||
        (accessor.buffer_view != std::numeric_limits<std::size_t>::max() &&
            view.views.at(accessor.buffer_view).stride != 0 && view.views.at(accessor.buffer_view).stride != 64)) {
        throw std::runtime_error("glTF skin requires a contiguous FLOAT MAT4 accessor view.");
    }
    std::vector<float> result(count);
    if (count == 0) return result;
    const std::size_t needed_matrices = (count + 15u) / 16u;
    if (const std::uint8_t* ptr = fast_packed_float_stream(view.buffer, view.container, view.views, accessor, 16, needed_matrices)) {
        std::memcpy(result.data(), ptr, count * sizeof(float));
        return result;
    }
    for (std::size_t index = 0; index < count; ++index) result[index] = static_cast<float>(view[index]);
    return result;
}

${lowered.inverseBindMatrices}

${animatedLight ? `${animatedLight.helper}\n` : ""}
${lowered.animationEvaluator}
${lowered.animationBoneOverrides}
${lowered.animationPose}
${lowered.animationFactory}
${lowered.animationWeighted}

Matrix identity_matrix() {
    Matrix result{};
    result[0] = result[5] = result[10] = result[15] = 1.0f;
    return result;
}

${gltfCameras ? lowered.gltfCameraParentWriter : ""}

${lowered.matrixLocal}

${lowered.matrixCompose}

${nodeTransforms ? "" : lowered.rootedWorld}
${gltfAnimationMatrixTransportCpp()}

${lowered.deformationState}

${lowered.hierarchy}

${
    materialVariants
        ? `
// src/loader-gltf/material-variants.ts#selectVariant composed with
// gltf-feature-variants.ts's mapping walk: the selection restores every
// original material and then applies the entries the chosen variant maps, so
// a primitive that variant does not map keeps its own material. The chosen
// name is the scene's; the variant order and the mappings are the
// document's.
std::size_t variant_material_slot(const JsonObject& document, std::size_t mesh_index, std::size_t original) {
    const auto* plan = optional(document, "${GLTF_VARIANT_PLAN}");
    if (!plan) return original;
    const auto& selections = required(plan->as_object(), "selections").as_object();
    const auto* selected = optional(selections, ${selectedVariantLiteral});
    if (!selected) return original;
    const auto& slots = selected->as_array();
    if (mesh_index >= slots.size()) throw std::runtime_error("Invalid glTF variant mesh slot.");
    return unsigned_value(slots.at(mesh_index));
}

`
        : ""
}
bool gltf_images_allow_zero_copy(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& images) {
    const std::size_t buffer_bytes = buffer.byte_length();
    if (buffer_bytes == 0 || !buffer.shared_owner()) return false;
    if (container.bin_offset > buffer_bytes || container.bin_length > buffer_bytes - container.bin_offset) {
        return false;
    }
    std::vector<bool> counted_views(views.size(), false);
    std::size_t total_image_bytes = 0;
    for (const ts::JsonValue& entry : images) {
        if (!entry.is_object()) continue;
        const auto view_value = optional(entry, "bufferView");
        if (!view_value || !view_value->is_number()) continue;
        const double raw_index = view_value->as_number();
        if (!std::isfinite(raw_index) || raw_index < 0.0 || std::floor(raw_index) != raw_index ||
            raw_index >= static_cast<double>(views.size())) {
            continue;
        }
        const std::size_t view_index = static_cast<std::size_t>(raw_index);
        if (view_index >= views.size() || counted_views[view_index]) continue;
        counted_views[view_index] = true;
        const BufferViewInfo& view = views[view_index];
        if (view.offset > container.bin_length || view.length > container.bin_length - view.offset) continue;
        if (view.length > buffer_bytes - total_image_bytes) {
            total_image_bytes = buffer_bytes;
            break;
        }
        total_image_bytes += view.length;
    }
    // Only retain the GLB backing buffer via zero-copy slices when embedded
    // images represent at least 50% of the GLB (total_image_bytes * 2 >=
    // buffer_bytes, without overflow); otherwise copy each image compactly so
    // geometry/animation-heavy GLBs release host RAM when GltfSource tears down.
    return total_image_bytes >= (buffer_bytes - buffer_bytes / 2u);
}

TextureData image_data(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& images,
    std::size_t image_index,
    bool allow_zero_copy = false) {
    TextureData result;
    const JsonObject& image =
        images.at(image_index).as_object();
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

const ts::JsonValue* texture_transform_value(
    const ts::JsonValue* texture_info) {
    if (!texture_info) return nullptr;
    const ts::JsonValue* extensions_value =
        optional(
            texture_info->as_object(),
            "extensions");
    if (!extensions_value) return nullptr;
    return optional(
        extensions_value->as_object(),
        "KHR_texture_transform");
}

${factorBake}

${lowered.materialAssembly}
${lowered.materialTextures}

${lowered.materialProperties}
${gltfMaterialProjection(animationPointerMaterials)}
${lowered.animationPointers}

struct GltfMatrixReader {
    const ts::ArrayBuffer& buffer;
    const upstream::ParsedGlbContainer& container;
    const std::vector<BufferViewInfo>& views;
    Matrix operator()(const AccessorInfo& value, std::size_t index) const {
        Matrix matrix{};
        for (std::size_t lane = 0; lane < matrix.size(); ++lane)
            matrix[lane] = read_component(buffer, container, views, value, index * 4 + lane / 4, lane % 4);
        return matrix;
    }
};

std::vector<BufferViewInfo> gltf_buffer_views(
    const JsonArray& view_json,
    const upstream::ParsedGlbContainer& container) {
    std::vector<BufferViewInfo> views;
    views.reserve(view_json.size());
    for (const ts::JsonValue& object : view_json) {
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
    }
    return views;
}

std::vector<AccessorInfo> gltf_accessors(
    const JsonArray& accessor_json,
    const std::vector<BufferViewInfo>& views) {
    std::vector<AccessorInfo> accessors;
    accessors.reserve(accessor_json.size());
    for (const ts::JsonValue& object : accessor_json) {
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
        accessors.push_back(AccessorInfo{
            buffer_view,
            unsigned_or(object, "byteOffset", 0),
            unsigned_value(required(object, "count")),
            static_cast<std::uint32_t>(unsigned_value(required(object, "componentType"))),
            std::string(required(object, "type").as_string_view()),
            bool_or(object, "normalized", false),
        });
    }
    return accessors;
}

/** A file's buffer views and accessors, validated against its BIN chunk. */
struct GltfTables {
    std::vector<BufferViewInfo> views;
    std::vector<AccessorInfo> accessors;
};

GltfTables gltf_tables(
    const JsonArray& view_json,
    const JsonArray& accessor_json,
    const upstream::ParsedGlbContainer& container) {
    auto views = gltf_buffer_views(view_json, container);
    auto accessors = gltf_accessors(accessor_json, views);
    return GltfTables{std::move(views), std::move(accessors)};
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

/** A planned primitive's vertex streams, resolved in the loader's order. */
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
};

GltfPrimitiveStreams gltf_primitive_streams(
    const std::vector<AccessorInfo>& accessors,
    const ts::JsonValue& planned,
    const ts::JsonValue& attributes) {
    const auto planned_skin = optional(planned, "skin");
    const auto planned_morph = optional(planned, "morph");
    GltfPrimitiveStreams streams;
    streams.positions = &accessors.at(unsigned_value(required(attributes, "POSITION")));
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
const AccessorInfo& gltf_setup_accessor(
    const std::vector<AccessorInfo>& accessors,
    const ts::JsonValue& setup,
    const char* name,
    const char* type,
    std::size_t count) {
    const auto& value = accessors.at(unsigned_value(required(setup, name)));
    if (value.type != type || value.component_type != 5126 || value.count != count)
        throw std::runtime_error("Invalid glTF mesh placement storage.");
    return value;
}

/**
 * The CPU geometry of mesh-plan primitive \`primitive_index\` in its source winding: the
 * vertex, morph-target and index streams, validated, and the pin's local
 * bounds. It reads the file alone, so prepare_gltf decodes it off the realm;
 * load_gltf decodes any it did not, from the same inputs.
 */
ModelGeometry decode_planned_primitive(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors,
    const JsonObject& mesh_plan,
    std::size_t primitive_index) {
    const ts::JsonValue& planned = required(mesh_plan, "meshes").as_array().at(primitive_index);
    const ts::JsonValue setup = required(planned, "setup");
    const ts::JsonValue topology_value = required(setup, "topology");
    const std::string_view topology = topology_value.as_string_view();
    const ts::JsonValue& planned_geometry =
        required(mesh_plan, "geometries").as_array().at(unsigned_value(required(planned, "geometry")));
    const GltfPrimitiveStreams streams =
        gltf_primitive_streams(accessors, planned, required(planned_geometry, "attributes"));
    const AccessorInfo& positions = *streams.positions;
    const AccessorInfo& normals = *streams.normals;
    const AccessorInfo& texcoords = *streams.texcoords;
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
    ModelGeometry geometry;
    geometry.topology = gltf_primitive_topology(topology);
    const std::size_t vertex_count = positions.count;
    geometry.vertices.resize(vertex_count);
    const std::uint8_t* pos_ptr = fast_packed_float_stream(buffer, container, views, positions, 3, vertex_count);
    const std::uint8_t* norm_ptr = fast_packed_float_stream(buffer, container, views, normals, 3, vertex_count);
    const std::uint8_t* tan_ptr = tangents ? fast_packed_float_stream(buffer, container, views, *tangents, 4, vertex_count) : nullptr;
    const std::uint8_t* uv_ptr = fast_packed_float_stream(buffer, container, views, texcoords, 2, vertex_count);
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
        vertex.uv = uv_ptr
            ? read_packed_vec2(uv_ptr, index)
            : Vec2{
                read_component(buffer, container, views, texcoords, index, 0),
                read_component(buffer, container, views, texcoords, index, 1),
            };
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
                    read_component(buffer, container, views, *colors, index, 3),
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
        const std::uint8_t* mp_ptr = fast_packed_float_stream(buffer, container, views, *morph_positions[target], 3, vertex_count);
        const std::uint8_t* mn_ptr = fast_packed_float_stream(buffer, container, views, *morph_normals[target], 3, vertex_count);
        for (std::size_t index = 0; index < vertex_count; ++index) {
            position_deltas[index] = mp_ptr
                ? read_packed_vec3(mp_ptr, index)
                : Vec3{
                    read_component(buffer, container, views, *morph_positions[target], index, 0),
                    read_component(buffer, container, views, *morph_positions[target], index, 1),
                    read_component(buffer, container, views, *morph_positions[target], index, 2),
                };
            normal_deltas[index] = mn_ptr
                ? read_packed_vec3(mn_ptr, index)
                : Vec3{
                    read_component(buffer, container, views, *morph_normals[target], index, 0),
                    read_component(buffer, container, views, *morph_normals[target], index, 1),
                    read_component(buffer, container, views, *morph_normals[target], index, 2),
                };
        }
    }
    {
        const AccessorInfo& indices = accessors.at(unsigned_value(required(planned_geometry, "indices")));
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
    geometry.cpu_tangents = ${options.cpuTangents === true} && tangents != nullptr;
    geometry.has_uvs = true;
    geometry.has_vertex_colors = colors != nullptr;
    // The pin's object-local \`boundMin\`/\`boundMax\`.
    const auto& local_bounds = gltf_setup_accessor(accessors, setup, "bounds", "VEC3", 2);
    const auto read_bound = [&](const AccessorInfo& value, std::size_t index) {
        return Vec3{
            read_component(buffer, container, views, value, index, 0),
            read_component(buffer, container, views, value, index, 1),
            read_component(buffer, container, views, value, index, 2),
        };
    };
    geometry.bounds_min = read_bound(local_bounds, 0);
    geometry.bounds_max = read_bound(local_bounds, 1);
    return geometry;
}

${gltfIblBrdfLutCpp()}

/** A document image's bitmap for Canvas2D composition, as createImageBitmap decodes it. */
pal::DecodedImage decode_gltf_bitmap(const TextureData& texture) {
    if (!texture.compressed.mips.empty()) throw std::runtime_error("Canvas2D composition of compressed glTF images is unsupported.");
    if (texture.rgba_width && texture.rgba_height) {
        return pal::DecodedImage{
            static_cast<int>(texture.rgba_width),
            static_cast<int>(texture.rgba_height),
            std::vector<std::uint8_t>(texture.bytes.begin(), texture.bytes.end())};
    }
    return pal::decode_image(std::span<const std::uint8_t>{texture.bytes.data(), texture.bytes.size()});
}

GltfAnimationFloats read_gltf_animation_floats(
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors,
    std::size_t index) {
    const auto& accessor = accessors.at(index);
    if (accessor.component_type != 5126)
        throw std::runtime_error("Invalid source animation Float32 storage.");
    const std::size_t components = component_count(accessor.type);
    if (const std::uint8_t* ptr = fast_packed_float_stream(buffer, container, views, accessor, components, accessor.count)) {
        GltfAnimationFloats result(accessor.count * components);
        std::memcpy(result.data(), ptr, result.size() * sizeof(float));
        return result;
    }
    GltfAnimationFloats result;
    result.reserve(accessor.count * components);
    for (std::size_t element = 0; element < accessor.count; ++element)
        for (std::size_t component = 0; component < components; ++component)
            result.push_back(static_cast<float>(read_accessor_component(buffer, container, views, accessor, element, component, false)));
    return result;
}

std::vector<int> prepare_gltf_parents(const JsonObject& document) {
    auto parents = build_gltf_parents(document);
    validate_gltf_parents(parents);
    return parents;
}

struct GltfPreparedNodeRest {
    std::vector<GltfAnimationPoseNode> source_nodes;
${nodeTransforms ? "" : "    std::vector<AnimatedNode> nodes;\n"}};

GltfPreparedNodeRest prepare_gltf_node_rest(const JsonObject& document, const std::vector<int>& parents) {
    const auto node_rest = gltf_animation_node_rest(document,
        [&](double index) { gltf_checked_index(index); return find_gltf_parent(parents, index); });
    GltfPreparedNodeRest result;
${nodeTransforms ? "" : "    result.nodes.resize(node_rest.size());\n"}    result.source_nodes.reserve(node_rest.size());
    for (std::size_t index = 0; index < node_rest.size(); ++index) {
        const auto& rest = node_rest[index];
        GltfAnimationPoseNode source_node{rest.tx, rest.ty, rest.tz, rest.rx, rest.ry, rest.rz, rest.rw, rest.sx, rest.sy, rest.sz, rest.parentIdx, {}};
        if (rest.matrix && !rest.matrix->is_null()) {
            const auto matrix = gltf_matrix_from_json(rest.matrix);
            source_node.matrix = GltfAnimationFloats(matrix.begin(), matrix.end());
        }
        result.source_nodes.push_back(std::move(source_node));${
            nodeTransforms
                ? ""
                : `
        AnimatedNode& animated_node = result.nodes[index];
        if (!std::isfinite(rest.parentIdx) || std::floor(rest.parentIdx) != rest.parentIdx || rest.parentIdx < -1 ||
            rest.parentIdx > static_cast<double>(std::numeric_limits<int>::max()))
            throw std::runtime_error("glTF animation parent index is not representable.");
        animated_node.parent = static_cast<int>(rest.parentIdx);
        if (rest.matrix && !rest.matrix->is_null()) {
            animated_node.has_matrix = true;
            animated_node.matrix = gltf_matrix_from_json(rest.matrix);
        }
        animated_node.translation = Vec3d{rest.tx, rest.ty, rest.tz};
        animated_node.rotation = Vec4d{rest.rx, rest.ry, rest.rz, rest.rw};
        animated_node.scale = Vec3d{rest.sx, rest.sy, rest.sz};`
        }
    }
    return result;
}

std::vector<SkinRuntime> prepare_gltf_skins(
    const JsonArray& skin_json,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors) {
    std::vector<SkinRuntime> skins;
    skins.reserve(skin_json.size());
    for (const ts::JsonValue& skin_value : skin_json) {
        const JsonObject& skin = skin_value.as_object();
        SkinRuntime runtime_skin;
        if (const ts::JsonValue* joints = optional(skin, "joints")) {
            runtime_skin.joints.reserve(joints->array_size());
            joints->for_each_element([&](const ts::JsonValue& joint) {
                runtime_skin.joints.push_back(unsigned_value(joint));
            });
        }
        const auto inverse_bind = gltf_inverse_bind_matrices(skin,
            [&](double index) { return GltfAccessorView{buffer, container, views, accessors.at(gltf_checked_index(index))}; },
            gltf_skin_float32_view);
        if (inverse_bind.size() != runtime_skin.joints.size() * 16)
            throw std::runtime_error("glTF skin matrix storage does not match its joints.");
        runtime_skin.inverse_bind_matrices.resize(runtime_skin.joints.size());
        for (std::size_t index = 0; index < inverse_bind.size(); ++index) {
            runtime_skin.inverse_bind_matrices[index / 16][index % 16] = inverse_bind[index];
        }
        skins.push_back(std::move(runtime_skin));
    }
    return skins;
}

struct PreparedGltfClipChannel {
    double nodeIdx = -1;
    double samplerIdx = 0;
    double path = 0;
    double pointerArity = 0;
    bool pointerQuaternion = false;
    const ts::JsonValue* writer = nullptr;
};

struct PreparedGltfClipPose {
    std::vector<GltfAnimationPoseSampler> samplers;
    std::vector<PreparedGltfClipChannel> channels;
    std::vector<GltfAnimationPoseBinding> node_trs_bindings;
    std::vector<double> topo_order;
    std::vector<std::size_t> clip_skeletons;
    std::vector<std::optional<std::vector<std::size_t>>> morph_bindings_by_node;
    std::size_t trs_size = 0;
    std::size_t local_mat_size = 0;
    std::size_t world_mat_size = 0;
    std::size_t pointer_size = 0;
    bool requires_engine = false;
};

PreparedGltfClipPose prepare_gltf_clip_pose(
    const JsonObject& clip,
    std::size_t node_count,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors) {
    PreparedGltfClipPose result;
    const auto& samplers = required(clip, "samplers").as_array();
    result.samplers.reserve(samplers.size());
    for (const ts::JsonValue& sampler : samplers) {
        result.samplers.push_back({
            read_gltf_animation_floats(buffer, container, views, accessors, unsigned_value(required(sampler, "input"))),
            read_gltf_animation_floats(buffer, container, views, accessors, unsigned_value(required(sampler, "output"))),
            required(sampler, "interpolation").as_number()});
    }
    const auto& channels = required(clip, "channels").as_array();
    result.channels.reserve(channels.size());
    for (const ts::JsonValue& channel : channels) {
        PreparedGltfClipChannel target;
        target.nodeIdx = required(channel, "nodeIdx").as_number();
        target.samplerIdx = required(channel, "samplerIdx").as_number();
        target.path = required(channel, "path").as_number();
        if (unsigned_value(required(channel, "samplerIdx")) >= result.samplers.size())
            throw std::runtime_error("Invalid source animation sampler identity.");
        if (const auto arity = optional(channel, "pointerArity")) target.pointerArity = arity->as_number();
        if (const auto quaternion = optional(channel, "pointerQuaternion")) target.pointerQuaternion = quaternion->as_boolean();
        // The binder may keep the writer's address, so only a channel that
        // carries one is materialized into the document's own storage.
        if (channel.has_member("writer")) target.writer = optional(channel.as_object(), "writer");
        result.channels.push_back(target);
    }
    const auto& controller = required(clip, "controller").as_object();
    result.requires_engine = required(controller, "requiresEngine").as_boolean();
    required(controller, "clipSkeletons").for_each_element([&](const ts::JsonValue& index) {
        result.clip_skeletons.push_back(unsigned_value(index));
    });
    for (const ts::JsonValue& binding : required(controller, "nodeTrsBindings").as_array()) {
        const auto target = unsigned_value(required(binding, "target"));
        if (target >= node_count) throw std::runtime_error("Invalid source animation node target.");
        result.node_trs_bindings.push_back({target, required(binding, "off").as_number(), required(binding, "mask").as_number()});
    }
    required(controller, "topoOrder").for_each_element([&](const ts::JsonValue& value) {
        result.topo_order.push_back(value.as_number());
    });
    for (const auto& value : required(controller, "morphBindingsByNode").as_array()) {
        if (value.is_null()) {
            result.morph_bindings_by_node.emplace_back();
            continue;
        }
        std::vector<std::size_t> entries;
        value.for_each_element([&](const ts::JsonValue& index) { entries.push_back(unsigned_value(index)); });
        result.morph_bindings_by_node.emplace_back(std::move(entries));
    }
    const auto& scratch = required(controller, "scratch").as_object();
    result.trs_size = unsigned_value(required(scratch, "trs"));
    result.local_mat_size = unsigned_value(required(scratch, "localMat"));
    result.world_mat_size = unsigned_value(required(scratch, "worldMat"));
    result.pointer_size = unsigned_value(required(scratch, "pointer"));
    return result;
}

struct GltfPreparedAnimation {
    GltfLoadPromise<std::vector<int>> parents;
    GltfLoadPromise<GltfPreparedNodeRest> node_rest;
    GltfLoadPromise<std::vector<SkinRuntime>> skins;
    GltfLoadPromise<GltfAnimationBindingPlan> bindings;
    std::unordered_map<const JsonObject*, GltfLoadPromise<PreparedGltfClipPose>> clip_poses;
};

thread_local GltfPreparedAnimation* active_prepared_animation = nullptr;

struct PreparedAnimationScope {
    GltfPreparedAnimation* previous = nullptr;
    explicit PreparedAnimationScope(GltfPreparedAnimation* target) noexcept
        : previous(active_prepared_animation) {
        active_prepared_animation = target;
    }
    ~PreparedAnimationScope() { active_prepared_animation = previous; }
    PreparedAnimationScope(const PreparedAnimationScope&) = delete;
    PreparedAnimationScope& operator=(const PreparedAnimationScope&) = delete;
};

// Niebloid function objects suppress ADL into gltf_anim_raw (whose types appear
// in the parameter list of read_gltf_animation_pose), avoiding overload ambiguity.
struct ReadGltfAnimationBindingsFn {
    template <class ReadMatrices>
    GltfAnimationBindingPlan operator()(const ts::JsonValue& source,
        std::size_t mesh_count, std::size_t node_count, ReadMatrices read_matrices) const {
        if (active_prepared_animation && active_prepared_animation->bindings)
            return active_prepared_animation->bindings.take();
        return gltf_anim_raw::read_gltf_animation_bindings(source, mesh_count, node_count, std::move(read_matrices));
    }
};
constexpr ReadGltfAnimationBindingsFn read_gltf_animation_bindings{};

struct ReadGltfAnimationPoseFn {
    template <class ReadFloats, class BindPointer>
    std::shared_ptr<GltfAnimationPoseState> operator()(const JsonObject& clip,
        const std::vector<GltfAnimationPoseNode>& nodes,
        const GltfAnimationObjectRows<GltfAnimationPoseSkeleton>& skeletons,
        const GltfAnimationObjectRows<GltfAnimationPoseMorph>& morphs,
        ReadFloats read_floats, BindPointer bind_pointer, const GltfAnimationFloats& root_flip) const {
        if (active_prepared_animation) {
            const auto found = active_prepared_animation->clip_poses.find(&clip);
            if (found != active_prepared_animation->clip_poses.end() && found->second) {
                PreparedGltfClipPose prepared = found->second.take();
                auto result = std::make_shared<GltfAnimationPoseState>();
                result->nodes = nodes;
                result->ROOT_TRANSFORM = root_flip;
                result->samplers = std::move(prepared.samplers);
                result->channels.reserve(prepared.channels.size());
                for (const auto& ch : prepared.channels) {
                    GltfAnimationPoseChannel target;
                    target.nodeIdx = ch.nodeIdx;
                    target.samplerIdx = ch.samplerIdx;
                    target.path = ch.path;
                    target.pointerArity = ch.pointerArity;
                    target.pointerQuaternion = ch.pointerQuaternion;
                    if (ch.writer) target.pointer_writer = bind_pointer(*ch.writer);
                    result->channels.push_back(std::move(target));
                }
                result->requires_engine = prepared.requires_engine;
                result->skeletons.entries.reserve(prepared.clip_skeletons.size());
                result->bone_scratch.entries.reserve(prepared.clip_skeletons.size());
                for (const std::size_t index : prepared.clip_skeletons) {
                    const auto& skeleton = skeletons.entries.at(index);
                    result->skeletons.entries.push_back(skeleton);
                    result->bone_scratch.entries.push_back(skeleton->boneMatrices);
                }
                result->node_trs_bindings = std::move(prepared.node_trs_bindings);
                result->topo_order = std::move(prepared.topo_order);
                result->morphs_by_node.reserve(prepared.morph_bindings_by_node.size());
                for (const auto& entry : prepared.morph_bindings_by_node) {
                    if (!entry) {
                        result->morphs_by_node.emplace_back();
                        continue;
                    }
                    GltfAnimationObjectRows<GltfAnimationPoseMorph> bindings;
                    bindings.entries.reserve(entry->size());
                    for (const std::size_t index : *entry)
                        bindings.entries.push_back(morphs.entries.at(index));
                    result->morphs_by_node.emplace_back(std::move(bindings));
                }
                result->currentTRS.resize(prepared.trs_size);
                result->localMat.resize(prepared.local_mat_size);
                result->worldMat.resize(prepared.world_mat_size);
                result->pointerScratch = std::make_shared<GltfAnimationFloats>(prepared.pointer_size);
                result->morphUploadF32 = result->pointerScratch;
                result->masked_nodes.resize(nodes.size());
                return result;
            }
        }
        return gltf_anim_raw::read_gltf_animation_pose(clip, nodes, skeletons, morphs,
            std::move(read_floats), std::move(bind_pointer), root_flip);
    }
};
constexpr ReadGltfAnimationPoseFn read_gltf_animation_pose{};

struct PreparedGltfLight {
    LightRecord record;
    std::optional<std::size_t> node;
};

template <typename Accessors, typename ReadMatrix>
PreparedGltfLight prepare_gltf_light(
    const JsonObject& prepared,
    const Accessors& accessors,
    const ReadMatrix& read_matrix) {
    PreparedGltfLight out;
    LightRecord& light = out.record;
    const auto& type = required(prepared, "kind").as_string();
    if (type == "point") light.kind = LightKind::point;
    else if (type == "directional") light.kind = LightKind::directional;
    else if (type == "spot") light.kind = LightKind::spot;
    else throw std::runtime_error("Unsupported prepared glTF light kind.");
    const auto& world = accessors.at(unsigned_value(required(prepared, "world")));
    if (world.type != "VEC4" || world.component_type != 5126 || world.count != 4)
        throw std::runtime_error("Invalid glTF light world storage.");
    const auto matrix = read_matrix(world, 0);
    light.position = Vec3{matrix[12], matrix[13], matrix[14]};
    if (light.kind != LightKind::point) {
        const auto& direction = required(prepared, "direction").as_array();
        if (direction.size() != 3) throw std::runtime_error("Invalid glTF light direction.");
        light.direction = Vec3{
            static_cast<float>(direction[0].as_number()),
            static_cast<float>(direction[1].as_number()),
            static_cast<float>(direction[2].as_number())};
    }
    const auto color = [&](const char* name) {
        const auto& values = required(prepared, name).as_array();
        if (values.size() != 3) throw std::runtime_error("Invalid glTF light color.");
        return Color3{
            static_cast<float>(values[0].as_number()),
            static_cast<float>(values[1].as_number()),
            static_cast<float>(values[2].as_number())};
    };
    light.diffuse_color = color("diffuse");
    light.specular_color = color("specular");
    light.intensity = static_cast<float>(required(prepared, "intensity").as_number());
    if (const auto* range = optional(prepared, "range"))
        light.range = static_cast<float>(std::min(range->as_number(), static_cast<double>(std::numeric_limits<float>::max())));
    if (light.kind == LightKind::spot) {
        const auto& spot = required(prepared, "spot").as_object();
        light.angle = required(spot, "angle").as_number();
        light.cos_half_angle = static_cast<float>(required(spot, "cosine").as_number());
        light.exponent = static_cast<float>(required(spot, "exponent").as_number());
    }
${
    animationPointer
        ? `    const auto& node = required(prepared, "node");
    if (!node.is_null()) out.node = unsigned_value(node);`
        : ""
}
    return out;
}

struct PreparedGltfMeshMeta {
    std::size_t node_index = 0;
    bool source_clockwise = false;
    bool deformed_geometry = false;
    bool has_skin = false;
    bool has_morph = false;
    std::size_t skin_index = std::numeric_limits<std::size_t>::max();
    std::size_t material_index = 0;
    bool visible = true;
    bool visible_defined = true;
    Matrix mesh_world{};
    bool mirrored_world = false;
    std::string scene_node_name;
    std::string name;
    std::optional<std::string> gltf_extras_json;
    std::vector<float> morph_default_weights;
    std::vector<Matrix> initial_joint_matrices;
};

std::vector<float> read_gltf_instance_matrices(
    const ts::JsonValue& instance_value,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors,
    const GltfMatrixReader& read_matrix) {
    const auto count = unsigned_value(required(instance_value, "count"));
    const auto& matrices = accessors.at(unsigned_value(required(instance_value, "matrices")));
    if (matrices.type != "VEC4" || matrices.component_type != 5126 || matrices.count != count * 4)
        throw std::runtime_error("Invalid glTF instance matrix storage.");
    std::vector<float> result(static_cast<std::size_t>(count) * 16u);
    if (const std::uint8_t* ptr = fast_packed_float_stream(buffer, container, views, matrices, 4, count * 4)) {
        std::memcpy(result.data(), ptr, result.size() * sizeof(float));
        return result;
    }
    for (std::size_t instance = 0; instance < count; ++instance) {
        const Matrix matrix = read_matrix(matrices, instance);
        std::copy(matrix.begin(), matrix.end(), result.begin() + static_cast<std::ptrdiff_t>(instance * 16u));
    }
    return result;
}

PreparedGltfMeshMeta prepare_planned_mesh_meta(
    const JsonObject& document,
    const JsonArray& node_json,
    const JsonArray& planned_meshes,
    const JsonArray& planned_geometries,
    const std::vector<SkinRuntime>& skins,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors,
    const GltfMatrixReader& read_matrix,
    bool animated,
    std::size_t gltf_mesh_counter) {
    PreparedGltfMeshMeta meta;
    const ts::JsonValue& planned = planned_meshes[gltf_mesh_counter];
    meta.node_index = unsigned_value(required(planned, "node"));
    const ts::JsonValue& node = node_json.at(meta.node_index);
    const ts::JsonValue setup = required(planned, "setup");
    meta.source_clockwise = required(setup, "clockwise").as_boolean();
    gltf_primitive_topology(required(setup, "topology").as_string_view());
    const ts::JsonValue& planned_geometry = planned_geometries.at(unsigned_value(required(planned, "geometry")));
    const ts::JsonValue attributes = required(planned_geometry, "attributes");
    const auto planned_skin = optional(planned, "skin");
    const auto planned_morph = optional(planned, "morph");
    meta.has_skin = planned_skin.has_value();
    meta.has_morph = planned_morph.has_value();
    meta.deformed_geometry = animated || meta.has_skin || meta.has_morph;
    if (planned_skin) {
        meta.skin_index = unsigned_value(required(*planned_skin, "index"));
        if (unsigned_value(required(*planned_skin, "boneCount")) != skins.at(meta.skin_index).joints.size())
            throw std::runtime_error("glTF skeleton storage disagrees with its joint bindings.");
    }
    const GltfPrimitiveStreams streams = gltf_primitive_streams(accessors, planned, attributes);
    if (planned_morph) {
        const auto& initial_weights = accessors.at(unsigned_value(required(*planned_morph, "weights")));
        meta.morph_default_weights.resize(initial_weights.count);
        for (std::size_t index = 0; index < initial_weights.count; ++index)
            meta.morph_default_weights[index] = read_component(buffer, container, views, initial_weights, index, 0);
        if (streams.morph_positions.size() != streams.morph_normals.size() ||
            streams.morph_positions.size() != meta.morph_default_weights.size())
            throw std::runtime_error("Invalid glTF morph storage counts.");
    }
    const auto& source_world = gltf_setup_accessor(accessors, setup, "world", "VEC4", 4);
    meta.mesh_world = read_matrix(source_world, 0);
    meta.mirrored_world = upstream::pinned_mat4_determinant3(meta.mesh_world) < 0.0;
    meta.material_index =
        ${
            materialVariants
                ? `variant_material_slot(document, gltf_mesh_counter, unsigned_value(required(planned, "material")))`
                : `unsigned_value(required(planned, "material"))`
        };
    const auto node_name = optional(node, "name");
    meta.scene_node_name = node_name && !node_name->is_null()
        ? std::string(node_name->as_string_view())
        : "node_" + std::to_string(meta.node_index);
    meta.name = std::string(required(planned, "name").as_string_view());
    const auto visible_defined = optional(setup, "visibleDefined");
    meta.visible_defined = !visible_defined || visible_defined->as_boolean();
    if (meta.visible_defined)
        meta.visible = required(setup, "visible").as_boolean();
    // gltf-feature-extras.ts#applyMesh: primitive.extras ?? gltfMesh.extras ?? node.extras.
    {
        std::optional<ts::JsonValue> extras;
        if (const auto mesh_idx_val = optional(node, "mesh")) {
            const auto* meshes_val = optional(document, "meshes");
            const auto mesh_idx = unsigned_value(*mesh_idx_val);
            if (meshes_val && meshes_val->is_array() && mesh_idx < meshes_val->as_array().size()) {
                const ts::JsonValue& gltf_mesh = meshes_val->as_array()[mesh_idx];
                const auto prim_idx = unsigned_value(required(planned, "primitive"));
                if (const auto prims = optional(gltf_mesh, "primitives");
                    prims && prims->is_array() && prim_idx < prims->array_size()) {
                    extras = optional(prims->array_at(prim_idx), "extras");
                }
                if (!extras) extras = optional(gltf_mesh, "extras");
            }
        }
        if (!extras) extras = optional(node, "extras");
        if (extras) meta.gltf_extras_json = extras->stringify();
    }
    if (meta.deformed_geometry && planned_skin) {
        const ts::JsonValue& skin = *planned_skin;
        const auto bone_count = unsigned_value(required(skin, "boneCount"));
        const auto& palette = accessors.at(unsigned_value(required(skin, "matrices")));
        if (palette.type != "VEC4" || palette.component_type != 5126 || palette.count != bone_count * 4)
            throw std::runtime_error("Invalid glTF initial bone palette storage.");
        meta.initial_joint_matrices.resize(bone_count);
        if (const std::uint8_t* ptr = fast_packed_float_stream(buffer, container, views, palette, 4, bone_count * 4)) {
            std::memcpy(meta.initial_joint_matrices.data(), ptr, bone_count * sizeof(Matrix));
        } else {
            for (std::size_t bone = 0; bone < bone_count; ++bone)
                meta.initial_joint_matrices[bone] = read_matrix(palette, bone);
        }
    }
    return meta;
}
${
    nodeTransforms
        ? `
struct PreparedGltfNodeHierarchyEntry {
    std::optional<std::string> extras_json;
    std::optional<Matrix> local_matrix;
};
struct GltfPreparedHierarchy {
    bool prepared = false;
    std::optional<std::string> root_extras_json;
    std::vector<GltfLoadPromise<PreparedGltfNodeHierarchyEntry>> nodes;
};`
        : ""
}${
    gaussianSplats
        ? `
struct PreparedGltfSplat {
    std::string name;
    std::vector<std::uint8_t> rows;
};`
        : ""
}
/**
 * Build all planned and variant MaterialRecords off the realm thread.
 * All temporary js::Map / GltfTextureCache state stays strictly local to this
 * function and is destroyed on the same worker thread before returning, so no
 * thread-local GC nodes ever cross threads.
 */
void stage_gltf_materials(
    GltfPreparedMaterials& prepared,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const JsonObject& document,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& image_json,
    const JsonArray& texture_json,
    const JsonArray& sampler_json,
    const JsonArray& material_json,
    const JsonObject& mesh_plan,
    const std::vector<GltfLoadPromise<GltfCoreMaterial>>* preassembled_materials = nullptr) {
    const auto material_features = gltf_pbr_material_features(GltfPbrValue{&container.json});
    const bool material_texture_wrap = gltf_pbr_has_texture_wrap(GltfPbrValue{&container.json});
    const bool extended_material = gltf_pbr_needs_extended(GltfPbrValue{&container.json}, GltfPbrValue{material_texture_wrap}, GltfPbrValue{false}).truthy();
    const bool sampled_material = gltf_pbr_needs_sampler(GltfPbrValue{&container.json}).truthy();
    const auto& planned_materials = required(mesh_plan, "materials").as_array();
    std::vector<bool> base_color_definitions(material_json.size(), false);
    for (const auto& index : required(mesh_plan, "baseColorDefinitions").as_array())
        base_color_definitions.at(unsigned_value(index)) = true;
    const bool base_color_module = required(mesh_plan, "baseColorModule").as_boolean();
    GltfMaterialImageCache material_image_cache;
    GltfTextureCache material_texture_cache;
    GltfSamplerContext material_sampler_context(texture_json, sampler_json);
    const auto resolve_material_image = [&](std::size_t index) { return gltf_document_image(image_json, index); };
    const auto extension_image_fetcher = make_gltf_extension_image_fetcher(document, double(material_features.size()), resolve_material_image);
    const auto& planned_cores = required(mesh_plan, "cores").as_array();
    std::vector<GltfCoreMaterial> core_materials;
    core_materials.reserve(planned_cores.size());
    for (const auto& source : planned_cores) {
        const auto selected = source.as_number();
        const auto source_index = selected == -1.0 ? std::numeric_limits<std::size_t>::max() : gltf_checked_index(selected);
        if (selected != -1.0 && source_index >= material_json.size()) throw std::runtime_error("Invalid glTF core material source.");
        if (preassembled_materials && source_index < preassembled_materials->size()) {
            core_materials.push_back((*preassembled_materials)[source_index].get());
        } else {
            core_materials.push_back(assemble_gltf_material(document, source_index, material_image_cache, resolve_material_image));
        }
    }
    prepared.staged_materials.clear();
    prepared.staged_materials.reserve(planned_materials.size());
    for (const auto& core_index : planned_materials) {
        prepared.staged_materials.push_back(GltfLoadPromise<GltfPreparedMaterial>::settle([&] {
            GltfPreparedMaterial entry;
            const auto& material = core_materials.at(unsigned_value(core_index));
            entry.source_material_index = material._rawMatDef ? static_cast<std::size_t>(material._rawMatDef - material_json.data()) : material_json.size();
            entry.record = build_gltf_material(gltf_material_object(material._rawMatDef), material, buffer, container, views,
                image_json, texture_json, sampler_json, extension_image_fetcher,
                entry.source_material_index < base_color_definitions.size() && base_color_definitions[entry.source_material_index],
                material_features, extended_material, material_texture_wrap, sampled_material, &material_texture_cache, &material_sampler_context,
                decode_gltf_bitmap, false, ${animationPointer ? "&entry.source_properties" : "nullptr"}, base_color_module, &prepared);
            return entry;
        }));
    }
    prepared.staged_variant_materials.clear();
    const auto* variant_plan_value = optional(document, "${GLTF_VARIANT_PLAN}");
    const auto* variant_names = gltf_json_path(document, {"extensions", "KHR_materials_variants", "variants"});
    prepared.variant_plan_check = GltfLoadPromise<bool>::settle([&] {
        if (variant_names && !variant_names->as_array().empty() && !variant_plan_value)
            throw std::runtime_error("Material variants require packaged source scheduling metadata.");
        if (variant_plan_value) {
            const auto& plan = variant_plan_value->as_object();
            const auto base_count = unsigned_value(required(plan, "baseCount"));
            if (base_count != planned_materials.size())
                throw std::runtime_error("Invalid glTF variant base material count.");
        }
        return true;
    });
    if (variant_plan_value && prepared.variant_plan_check.fulfilled()) {
        const auto& plan = variant_plan_value->as_object();
        const auto& variant_list = required(plan, "materials").as_array();
        GltfMaterialImageCache variant_image_cache;
        GltfSamplerContext variant_sampler_context(std::make_shared<const TextureSamplerState>(gltf_variant_sampler_state()));
        const auto variant_fetcher = make_gltf_variant_image_fetcher(document, variant_image_cache, resolve_material_image);
        prepared.staged_variant_materials.reserve(variant_list.size());
        for (const auto& source : variant_list) {
            prepared.staged_variant_materials.push_back(GltfLoadPromise<MaterialRecord>::settle([&] {
                const auto index = unsigned_value(source);
                if (index >= material_json.size()) throw std::runtime_error("Invalid glTF variant material index.");
                const auto core = assemble_gltf_material(document, index, variant_image_cache, resolve_material_image);
                return build_gltf_material(material_json.at(index).as_object(), core, buffer, container, views,
                    image_json, texture_json, sampler_json, variant_fetcher, base_color_definitions.at(index), material_features,
                    true, material_texture_wrap, false, nullptr, &variant_sampler_context,
                    decode_gltf_bitmap, true, nullptr, base_color_module, &prepared);
            }));
        }
    }
    prepared.materials_staged = true;
}

} // namespace

/**
 * One glTF file as read_gltf reads and parses it, off any realm. A realm
 * load's job also settles, with prepare_gltf, what load_gltf computes without
 * writing an engine record; load_gltf takes each settled product where it
 * uses it, so a failed preparation raises its error in the loader's order.
 */
struct GltfSource {
    std::string path;
    ts::ArrayBuffer buffer;
    std::shared_ptr<const upstream::ParsedGlbContainer> container;
    GltfLoadPromise<GltfTables> tables;
    /** Each planned primitive's geometry, in its source winding. */
    std::vector<GltfLoadPromise<ModelGeometry>> geometries;
    /** Each planned primitive's engine-independent metadata, transforms, bone palettes and extras. */
    std::vector<GltfLoadPromise<PreparedGltfMeshMeta>> mesh_meta;
    /** Unpacked per-node thin-instance float buffers (pure C++ vectors, wrapped into js::F32Array on realm). */
    std::unordered_map<std::size_t, GltfLoadPromise<std::vector<float>>> instance_matrices;
${
    options.cpuGeometry
        ? `    std::unordered_map<std::size_t, std::vector<std::uint8_t>> cpu_stream_views;
    std::vector<GltfLoadPromise<PreparedMeshCpuStreams>> cpu_streams;
`
        : ""
}    std::vector<GltfLoadPromise<PreparedGltfLight>> lights;
    GltfPreparedMaterials materials;
    GltfPreparedAnimation animation;
${nodeTransforms ? "    GltfPreparedHierarchy hierarchy;\n" : ""}${gaussianSplats ? "    std::optional<std::vector<PreparedGltfSplat>> splats;\n" : ""}    GltfLoadPromise<std::vector<std::uint8_t>> brdf_lut;
};

namespace {

#if BBLITE_WORKERS
/**
 * Deadlock-free cooperative work-stealing batch for prepare_gltf_products().
 * Because prepare_gltf_products() itself runs on a NativeWorkers thread, we
 * NEVER wait on unstarted queued helpers: the caller drains the same atomic
 * cursor and waits ONLY on helpers that already entered execution (active > 0).
 * Helper submission is gated by NativeWorkers::idle_count() so concurrent
 * Promise.all(urls.map(loadGltf)) batches do not submit dead helper tasks
 * or contend on the worker pool mutex when all threads are already busy.
 */
template <typename Fn>
void run_cooperative_gltf_batch(std::size_t count, const Fn& fn) {
    if (count == 0) return;
    const std::size_t idle_workers = pal::NativeWorkers::instance().idle_count();
    if (count < 2 || idle_workers == 0) {
        for (std::size_t index = 0; index < count; ++index) fn(index);
        return;
    }
    struct State {
        std::atomic<std::size_t> next{0};
        std::mutex mutex;
        std::condition_variable cv;
        std::size_t active = 0;
        bool closed = false;
        std::exception_ptr first_error;
        const Fn* fn = nullptr;
    };
    struct HelperTask final : pal::detail::NativeWorkItem {
        std::shared_ptr<State> state;
        std::size_t count;
        HelperTask(std::shared_ptr<State> s, std::size_t n) : state(std::move(s)), count(n) {}
        void release() noexcept override { state.reset(); }
        void execute() override {
            {
                std::lock_guard lock(state->mutex);
                if (state->closed || state->next.load(std::memory_order_relaxed) >= count) return;
                ++state->active;
            }
            struct Leave {
                std::shared_ptr<State> s;
                ~Leave() {
                    std::lock_guard lock(s->mutex);
                    if (--s->active == 0) s->cv.notify_one();
                }
            } leave{state};
            for (;;) {
                const std::size_t index = state->next.fetch_add(1, std::memory_order_relaxed);
                if (index >= count) break;
                try {
                    (*state->fn)(index);
                } catch (...) {
                    std::lock_guard lock(state->mutex);
                    if (!state->first_error) state->first_error = std::current_exception();
                }
            }
        }
    };
    auto state = std::make_shared<State>();
    state->fn = &fn;
    struct CloseAndJoin {
        std::shared_ptr<State> s;
        ~CloseAndJoin() {
            std::unique_lock lock(s->mutex);
            s->closed = true;
            s->cv.wait(lock, [&] { return s->active == 0; });
        }
    } join{state};
    const std::size_t helper_count = std::min(count - 1, idle_workers);
    for (std::size_t helper = 0; helper < helper_count; ++helper) {
        try {
            pal::NativeWorkers::instance().submit(std::make_shared<HelperTask>(state, count));
        } catch (...) {
            break;
        }
    }
    for (;;) {
        const std::size_t index = state->next.fetch_add(1, std::memory_order_relaxed);
        if (index >= count) break;
        try {
            fn(index);
        } catch (...) {
            std::lock_guard lock(state->mutex);
            if (!state->first_error) state->first_error = std::current_exception();
        }
    }
    {
        std::unique_lock lock(state->mutex);
        state->closed = true;
        state->cv.wait(lock, [&] { return state->active == 0; });
    }
    if (state->first_error) std::rethrow_exception(state->first_error);
}
#endif

/**
 * prepare_gltf's products, in load_gltf's order. A product's own failure is
 * settled in its promise; a document lookup that fails stops preparing, and
 * load_gltf raises it where it reaches it.
 */
void prepare_gltf_products(GltfSource& file) {
    const upstream::ParsedGlbContainer& container = *file.container;
    const JsonObject& document = container.json.as_object();
    file.tables = GltfLoadPromise<GltfTables>::settle([&] {
        return gltf_tables(array_or_empty(document, "bufferViews"), array_or_empty(document, "accessors"), container);
    });
    const GltfTables& tables = file.tables.get();
    const JsonArray& images = array_or_empty(document, "images");
    const JsonArray& textures = array_or_empty(document, "textures");
    const JsonArray& samplers = array_or_empty(document, "samplers");
    const JsonArray& material_json = array_or_empty(document, "materials");
    const JsonArray& node_json = array_or_empty(document, "nodes");
    const JsonArray& skin_json = array_or_empty(document, "skins");
    file.materials.images.resize(images.size());
    const bool allow_zero_copy_images = gltf_images_allow_zero_copy(file.buffer, container, tables.views, images);
${
    compressedImages
        ? `#if BBLITE_WORKERS
    run_cooperative_gltf_batch(images.size(), [&](std::size_t index) {
        file.materials.images[index] = GltfLoadPromise<TextureData>::settle([&] {
            return image_data(file.buffer, container, tables.views, images, index, allow_zero_copy_images);
        });
    });
#else
    for (std::size_t index = 0; index < images.size(); ++index)
        file.materials.images[index] = GltfLoadPromise<TextureData>::settle([&] {
            return image_data(file.buffer, container, tables.views, images, index, allow_zero_copy_images);
        });
#endif`
        : `    for (std::size_t index = 0; index < images.size(); ++index)
        file.materials.images[index] = GltfLoadPromise<TextureData>::settle([&] {
            return image_data(file.buffer, container, tables.views, images, index, allow_zero_copy_images);
        });`
}
    const auto decode = [&](std::size_t image) { return decode_gltf_bitmap(file.materials.images.at(image).get()); };
    std::vector<GltfLoadPromise<GltfCoreMaterial>> preassembled_materials;
    const auto orm_pairs = gltf_orm_composite_pairs(document, images, &preassembled_materials);
#if BBLITE_WORKERS
    if (orm_pairs.size() >= 2) {
        const std::vector<std::pair<std::size_t, std::size_t>> orm_pair_list(orm_pairs.begin(), orm_pairs.end());
        std::vector<GltfLoadPromise<std::shared_ptr<const pal::DecodedImage>>> orm_results(orm_pair_list.size());
        run_cooperative_gltf_batch(orm_pair_list.size(), [&](std::size_t index) {
            const auto& pair = orm_pair_list[index];
            orm_results[index] = GltfLoadPromise<std::shared_ptr<const pal::DecodedImage>>::settle([&] {
                return gltf_orm_composite(decode, pair.first, pair.second);
            });
        });
        for (std::size_t index = 0; index < orm_pair_list.size(); ++index)
            file.materials.orm_composites[orm_pair_list[index]] = std::move(orm_results[index]);
    } else
#endif
    for (const auto& pair : orm_pairs)
        file.materials.orm_composites[pair] = GltfLoadPromise<std::shared_ptr<const pal::DecodedImage>>::settle([&] {
            return gltf_orm_composite(decode, pair.first, pair.second);
        });
    const auto& mesh_plan = required(document, "${GLTF_MESH_PLAN}").as_object();
    try {
        stage_gltf_materials(file.materials, file.buffer, container, document, tables.views,
            images, textures, samplers, material_json, mesh_plan, &preassembled_materials);
    } catch (...) {
        file.materials.materials_staged = false;
    }
    file.animation.parents = GltfLoadPromise<std::vector<int>>::settle([&] {
        return prepare_gltf_parents(document);
    });
    if (file.animation.parents.fulfilled()) {
        const auto& parents = file.animation.parents.get();
        file.animation.node_rest = GltfLoadPromise<GltfPreparedNodeRest>::settle([&] {
            return prepare_gltf_node_rest(document, parents);
        });
    }
    file.animation.skins = GltfLoadPromise<std::vector<SkinRuntime>>::settle([&] {
        return prepare_gltf_skins(skin_json, file.buffer, container, tables.views, tables.accessors);
    });
    const auto& planned_meshes = required(mesh_plan, "meshes").as_array();
    const auto& planned_geometries = required(mesh_plan, "geometries").as_array();
    const auto& source_animation = required(mesh_plan, "animation");
    const bool animated = !source_animation.is_null() && required(source_animation.as_object(), "accepted").as_boolean();
    const bool retained_pose = animated${boneControl ? ' || !required(mesh_plan, "animationBindings").is_null()' : ""};
    const GltfMatrixReader read_matrix{file.buffer, container, tables.views};
    file.geometries.resize(planned_meshes.size());
    const bool skins_ready = file.animation.skins.fulfilled();
    if (skins_ready) file.mesh_meta.resize(planned_meshes.size());
#if BBLITE_WORKERS
    run_cooperative_gltf_batch(planned_meshes.size(), [&](std::size_t index) {
        file.geometries[index] = GltfLoadPromise<ModelGeometry>::settle([&] {
            return decode_planned_primitive(file.buffer, container, tables.views, tables.accessors, mesh_plan, index);
        });
        if (skins_ready) {
            file.mesh_meta[index] = GltfLoadPromise<PreparedGltfMeshMeta>::settle([&] {
                return prepare_planned_mesh_meta(document, node_json, planned_meshes, planned_geometries,
                    file.animation.skins.get(), file.buffer, container, tables.views, tables.accessors,
                    read_matrix, animated, index);
            });
        }
    });
#else
    for (std::size_t index = 0; index < planned_meshes.size(); ++index) {
        file.geometries[index] = GltfLoadPromise<ModelGeometry>::settle([&] {
            return decode_planned_primitive(file.buffer, container, tables.views, tables.accessors, mesh_plan, index);
        });
        if (skins_ready) {
            file.mesh_meta[index] = GltfLoadPromise<PreparedGltfMeshMeta>::settle([&] {
                return prepare_planned_mesh_meta(document, node_json, planned_meshes, planned_geometries,
                    file.animation.skins.get(), file.buffer, container, tables.views, tables.accessors,
                    read_matrix, animated, index);
            });
        }
    }
#endif
    for (std::size_t index = 0; index < planned_meshes.size(); ++index) {
        const ts::JsonValue& planned = planned_meshes[index];
        const ts::JsonValue setup = required(planned, "setup");
        if (const auto instance_value = optional(setup, "instances")) {
            const auto node_index = unsigned_value(required(planned, "node"));
            if (file.instance_matrices.find(node_index) == file.instance_matrices.end()) {
                file.instance_matrices.emplace(node_index, GltfLoadPromise<std::vector<float>>::settle([&] {
                    return read_gltf_instance_matrices(*instance_value, file.buffer, container, tables.views, tables.accessors, read_matrix);
                }));
            }
        }
    }
${
    options.cpuGeometry
        ? `    file.cpu_streams.resize(planned_meshes.size());
    for (std::size_t index = 0; index < planned_meshes.size(); ++index) {
        const ts::JsonValue& planned = planned_meshes[index];
        file.cpu_streams[index] = GltfLoadPromise<PreparedMeshCpuStreams>::settle([&] {
            return prepare_gltf_cpu_streams(required(planned, "cpu").as_object(), file.cpu_stream_views,
                file.buffer, container, tables.views, tables.accessors, false);
        });
    }
    if (!file.cpu_stream_views.empty()) {
        std::vector<std::pair<std::size_t, std::vector<std::uint8_t>*>> cpu_view_targets;
        cpu_view_targets.reserve(file.cpu_stream_views.size());
        for (auto& [view_index, target] : file.cpu_stream_views)
            cpu_view_targets.emplace_back(view_index, &target);
#if BBLITE_WORKERS
        if (cpu_view_targets.size() >= 2) {
            run_cooperative_gltf_batch(cpu_view_targets.size(), [&](std::size_t index) {
                const auto& [view_index, target] = cpu_view_targets[index];
                copy_gltf_cpu_stream_view(*target, view_index, file.buffer, container, tables.views);
            });
        } else
#endif
        for (const auto& [view_index, target] : cpu_view_targets) {
            copy_gltf_cpu_stream_view(*target, view_index, file.buffer, container, tables.views);
        }
    }
`
        : ""
}    const auto& planned_lights = required(mesh_plan, "lights").as_array();
    file.lights.resize(planned_lights.size());
    for (std::size_t index = 0; index < planned_lights.size(); ++index) {
        file.lights[index] = GltfLoadPromise<PreparedGltfLight>::settle([&] {
            return prepare_gltf_light(planned_lights[index].as_object(), tables.accessors, read_matrix);
        });
    }
${
    nodeTransforms
        ? `    try {
        const auto& hierarchy = required(mesh_plan, "hierarchy").as_object();
        if (const auto* gltf_asset = optional(document, "asset"); gltf_asset && gltf_asset->is_object()) {
            if (const auto extras = optional(*gltf_asset, "extras"))
                file.hierarchy.root_extras_json = extras->stringify();
        }
        const auto& planned_nodes = required(hierarchy, "nodes").as_array();
        if (planned_nodes.size() == node_json.size()) {
            file.hierarchy.nodes.resize(planned_nodes.size());
            for (std::size_t index = 0; index < planned_nodes.size(); ++index) {
                if (planned_nodes[index].is_null()) continue;
                const ts::JsonValue& planned_node = planned_nodes[index];
                file.hierarchy.nodes[index] = GltfLoadPromise<PreparedGltfNodeHierarchyEntry>::settle([&] {
                    PreparedGltfNodeHierarchyEntry entry;
                    if (const auto extras = optional(node_json[index], "extras"))
                        entry.extras_json = extras->stringify();
                    if (const auto matrix = optional(planned_node, "matrix")) {
                        const auto& storage = tables.accessors.at(unsigned_value(*matrix));
                        if (storage.type != "VEC4" || storage.component_type != 5126 || storage.count != 4)
                            throw std::runtime_error("Invalid glTF node matrix storage.");
                        entry.local_matrix = read_matrix(storage, 0);
                    }
                    return entry;
                });
            }
            file.hierarchy.prepared = true;
        }
    } catch (...) {
        file.hierarchy.prepared = false;
    }
`
        : ""
}${
    gaussianSplats
        ? `    if (const ts::JsonValue* gaussian_splat_value = optional(document, "${GAUSSIAN_SPLAT_DOCUMENT_KEY}")) {
        std::vector<PreparedGltfSplat> splats;
        for (const ts::JsonValue& entry_value : gaussian_splat_value->as_array()) {
            const JsonObject& entry = entry_value.as_object();
            const BufferViewInfo& view = tables.views.at(unsigned_value(required(entry, "bufferView")));
            const std::uint8_t* rows = file.buffer.data() + container.bin_offset + view.offset;
            splats.push_back(PreparedGltfSplat{
                string_or(entry, "name"), std::vector<std::uint8_t>(rows, rows + view.length)});
        }
        file.splats = std::move(splats);
    }
`
        : ""
}    if (retained_pose) {
        file.animation.bindings = GltfLoadPromise<GltfAnimationBindingPlan>::settle([&] {
            return gltf_anim_raw::read_gltf_animation_bindings(required(mesh_plan, "animationBindings"),
                planned_meshes.size(), node_json.size(), [&](std::size_t index, std::size_t count) {
                    const auto values = read_gltf_animation_floats(file.buffer, container, tables.views, tables.accessors, index);
                    if (values.size() != count * 16)
                        throw std::runtime_error("Invalid source animation matrix storage.");
                    std::vector<Matrix> matrices;
                    matrices.reserve(count);
                    for (std::size_t matrix = 0; matrix < count; ++matrix)
                        matrices.push_back(gltf_animation_matrix(values, matrix));
                    return matrices;
                });
        });
        if (animated && file.animation.node_rest.fulfilled()) {
            const std::size_t rest_node_count = file.animation.node_rest.get().source_nodes.size();
            const auto& clips = required(source_animation.as_object(), "clips").as_array();
            std::vector<GltfLoadPromise<PreparedGltfClipPose>> prepared_clips(clips.size());
#if BBLITE_WORKERS
            if (clips.size() >= 2) {
                run_cooperative_gltf_batch(clips.size(), [&](std::size_t index) {
                    prepared_clips[index] = GltfLoadPromise<PreparedGltfClipPose>::settle([&] {
                        return prepare_gltf_clip_pose(clips[index].as_object(), rest_node_count,
                            file.buffer, container, tables.views, tables.accessors);
                    });
                });
            } else
#endif
            for (std::size_t index = 0; index < clips.size(); ++index) {
                prepared_clips[index] = GltfLoadPromise<PreparedGltfClipPose>::settle([&] {
                    return prepare_gltf_clip_pose(clips[index].as_object(), rest_node_count,
                        file.buffer, container, tables.views, tables.accessors);
                });
            }
            for (std::size_t index = 0; index < clips.size(); ++index)
                file.animation.clip_poses.emplace(&clips[index].as_object(), std::move(prepared_clips[index]));
        }
    }
${gltfIblPreparationCpp()}
}

${containerProfiles ? gltfContainerProfilesCpp(containerProfiles) : ""}
${load.definitions}

} // namespace

struct GltfAnimationRuntimeState { std::shared_ptr<AnimationRuntime> value; };
${lowered.animationWeightedTransport.dispatcher}

void run_pbr_scene_hooks(Scene& scene, const std::vector<MeshHandle>& meshes) {
    run_pbr_scene_hooks_impl(scene, meshes);
}
std::optional<PbrLazyWidening> run_pbr_rebuild_transaction(Scene& scene, const std::vector<MeshHandle>& meshes,
    PbrLazyWidening (*builder)(Scene&, const std::vector<MeshHandle>&)) {
    return run_pbr_rebuild_transaction_impl(scene, meshes, builder);
}

std::shared_ptr<GltfSource> read_gltf(const std::string& path) {
    auto file = std::make_shared<GltfSource>();
    file->path = path;
    file->buffer = ts::await(pal::fetch_array_buffer(path));
    file->container = std::make_shared<const upstream::ParsedGlbContainer>(upstream::parse_glb_container(file->buffer));
    return file;
}

void prepare_gltf(GltfSource& file) {
    // What stops preparing is load_gltf's to raise, where it reaches it.
    static_cast<void>(GltfLoadPromise<bool>::settle([&] {
        prepare_gltf_products(file);
        return true;
    }));
}

${
    gltfCameras
        ? `AssetHandle load_gltf(Engine& engine, GltfSource& file) {
    return load_gltf(engine, file, false);
}

AssetHandle load_gltf(Engine& engine, const std::string& path, bool load_cameras) {
    return load_gltf(engine, *read_gltf(path), load_cameras);
}

`
        : ""
}AssetHandle load_gltf(Engine& engine, const std::string& path) {
    return load_gltf(engine, *read_gltf(path));
}

AssetHandle load_gltf(Engine& engine, GltfSource& file${gltfCameras ? ", bool load_cameras" : ""}) {
${load.body}
}
${lowered.boneControlEntryPoints}${
        interactivity || animationPointer
            ? `
// KHR_interactivity's accessors over this asset's tables, the pin's
// path-converter.ts resolved against the loaded document: resolveVisibility
// reads \`node.visible !== false\` off the per-node flag, and writes through
// setSubtreeVisible (scene/visibility.ts) over the asset's node graph.
bool gltf_node_visible(const Engine& engine, AssetHandle asset_handle, std::size_t node) {
    const AssetRecord& asset = ${recordAt("engine.assets", "asset_handle")};
    return node < asset.node_visible.size() ? static_cast<bool>(asset.node_visible[node]) : true;
}

namespace {

// A glTF node's children are its own meshes and its child nodes; a mesh is
// the mesh graph's.
struct GltfNodeVisibilityGraph {
    using Node = std::variant<std::size_t, MeshHandle>;
    Engine& engine;
    AssetRecord& asset;
    MeshVisibility& visible(const Node& node) {
        if (const auto* mesh = std::get_if<MeshHandle>(&node)) return upstream::MeshVisibilityGraph{engine}.visible(*mesh);
        return asset.node_visible[std::get<std::size_t>(node)];
    }
    // The meshes, then the child nodes, read in place.
    struct Children {
        const std::vector<MeshHandle>& meshes;
        const std::vector<std::size_t>& nodes;
        std::size_t size() const { return meshes.size() + nodes.size(); }
        Node operator[](std::size_t index) const {
            return index < meshes.size() ? Node{meshes[index]} : Node{nodes[index - meshes.size()]};
        }
    };
    Children children(const Node& node) {
        static const std::vector<std::size_t> no_nodes;
        if (const auto* mesh = std::get_if<MeshHandle>(&node))
            return {upstream::MeshVisibilityGraph{engine}.children(*mesh), no_nodes};
        const std::size_t index = std::get<std::size_t>(node);
        return {asset.node_meshes[index], asset.node_children[index]};
    }
};

} // namespace

void set_gltf_node_visible(Engine& engine, AssetHandle asset_handle, std::size_t node, bool visible) {
    AssetRecord& asset = ${recordAt("engine.assets", "asset_handle")};
    if (node >= asset.node_visible.size()) {
        throw std::runtime_error("KHR_interactivity visibility pointer names a node the asset lacks.");
    }
    upstream::set_subtree_visible(GltfNodeVisibilityGraph{engine, asset}, GltfNodeVisibilityGraph::Node{node}, visible);
}

// resolveMaterialUvTransform over the glTF material index: the base-colour
// slot of the KHR_texture_transform writer (the slot resolver above maps a
// pointer's slot to the record's per-slot transform; base colour is the
// one the reached graphs name). The reads take the transform's own lanes
// (\`tex?.uScale ?? 1\`, \`tex?.uOffset ?? 0\` are the record's identity
// defaults); a write is picked up by the next draw, which rebuilds the
// material's UV matrix from the record.
TextureTransform& gltf_base_color_transform(Engine& engine, AssetHandle asset_handle, std::size_t material) {
    const AssetRecord& asset = ${recordAt("engine.assets", "asset_handle")};
    if (material >= asset.materials.size()) {
        throw std::runtime_error("KHR_interactivity material pointer names a material the asset lacks.");
    }
    return ${recordAt("engine.materials", "asset.materials[material]")}.base_color_transform;
}
`
            : ""
    }} // namespace bbl
`;
}
