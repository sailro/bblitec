import { gltfCpuStreamsCpp } from "../gltf/cpu-streams.js";
import { outlineLoweredBody } from "../../compiler/lowered-body.js";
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
    gltfAnimationPoseTransportCpp,
    gltfAnimationLoadingCpp,
    type GltfAnimatedLight,
} from "../gltf/animation-runtime.js";
import { gltfIblPreparationCpp } from "../gltf/ibl.js";
import { recordAt } from "../../compiler/record-access.js";
import { gltfContainerProfilesCpp } from "../resource-profiles.js";
import {
    gltfAccessorReadersCpp,
    type GltfDocumentLoweredSegments,
    gltfImageDataCpp,
    gltfMaterialStagesCpp,
    gltfMaterialStagingCpp,
    gltfPrimitiveDecodeCpp,
    gltfTopologyReader,
} from "./gltf-document-cpp.js";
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
interface GltfLoaderLoweredSegments extends GltfDocumentLoweredSegments {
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
    /** The spot light's `angle` setter and its accessor table (`lowerSpotCone().refresh`). */
    spotLightAngle: string;
    hierarchy: string;
    inverseBindMatrices: string;
    animationNodeRest: string;
    deformationState: string;
    iblLoading: string;
    assetSceneSetup: string;
    gaussianSplatSetup: string;
    assetSceneSetupOrder: string[];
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
     * `src/loader-gltf/gltf-feature-camera.ts#applyAsset`: the load-time
     * walk that builds one parented FreeCamera per referencing node, and
     * the per-pose refresh that keeps a live node's camera following it.
     * Empty strings when the scene never reached `enableGltfCameras`.
     */
    gltfCameraLoading: string;
    gltfCameraPoseRefresh: string;
    /**
     * The opt-in bone-control chunk: the skeleton build with its eager
     * bake, and the two entry points a scene reaches it through. Empty
     * strings when the scene never reached `enableBoneControl`.
     */
    boneControlLoading: string;
    boneControlEntryPoints: string;
    /**
     * What refreshes the punctual lights of animated nodes. Absent under node
     * transforms, where the mesh plan refuses a light on an animated node.
     */
    animatedLight: GltfAnimatedLight | undefined;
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
        const ts::JsonValue hierarchy = required(mesh_plan, "hierarchy");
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
        const ts::JsonValue root = required(hierarchy, "root");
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
        if (const auto gltf_asset = optional(document, "asset"); gltf_asset && gltf_asset->is_object()) {
            if (const auto extras = optional(*gltf_asset, "extras"))
                ${recordAt("engine.transform_nodes", "asset.root_node")}.gltf_extras_json = extras->stringify();
        }
        const JsonArray planned_nodes = json_array(required(hierarchy, "nodes"));
        if (planned_nodes.size() != node_json.size())
            throw std::runtime_error("Invalid glTF node hierarchy storage.");
        asset.nodes.resize(planned_nodes.size());
        for (std::size_t index = 0; index < planned_nodes.size(); ++index) {
            if (planned_nodes[index].is_null()) continue;
            const ts::JsonValue& planned_node = planned_nodes[index];
            const ts::JsonValue planned_name = required(planned_node, "name");
            asset.nodes[index] = create_node(planned_node, std::string(planned_name.as_string_view()));
            TransformNodeRecord& node = ${recordAt("engine.transform_nodes", "asset.nodes[index]")};
            auto prepared_node = take_prepared(&file.hierarchy_nodes, index, [&] {
                return prepare_gltf_hierarchy_node(node_json[index], planned_node, accessors, read_matrix);
            });
            node.gltf_extras_json = std::move(prepared_node.extras_json);
            if (prepared_node.local_matrix) node.local_matrix.emplace(prepared_node.local_matrix->begin(), prepared_node.local_matrix->end());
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
        required(hierarchy, "rootChildren").for_each_element([&](const ts::JsonValue& child) {
            push_transform_node_child(engine, asset.root_node, node_at(unsigned_value(child)));
        });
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
        materialVariants = false,
        gltfCameras = false,
        boneControl = false,
        compressedImages = false,
        containerProfiles,
    } = options;
    const { animatedLight } = lowered;

    const load = outlineLoweredBody("load_gltf", provenance, [
        `    ts::ArrayBuffer& buffer = file.buffer;
${
    animationPointer
        ? `    const auto source_container=file.container;
    const auto& container=*source_container;`
        : "    const upstream::ParsedGlbContainer& container = *file.container;"
}
    const ts::JsonValue& document = container.json;
    const JsonArray material_json = gltf_array_or_empty(document, "materials");
    const JsonArray mesh_json = gltf_array_or_empty(document, "meshes");
    const JsonArray node_json = gltf_array_or_empty(document, "nodes");
    const ts::JsonValue mesh_plan = required(document, "${GLTF_MESH_PLAN}");
    const ts::JsonValue source_animation = required(mesh_plan, "animation");
    const bool animated = !source_animation.is_null() && required(source_animation, "accepted").as_boolean();
    const bool retained_pose = animated${boneControl ? ' || !required(mesh_plan, "animationBindings").is_null()' : ""};

    GltfTables tables = take_prepared(&file.tables, [&] { return gltf_tables(document, container); });
    std::vector<BufferViewInfo> views = std::move(tables.views);
    std::vector<AccessorInfo> accessors = std::move(tables.accessors);
    const std::size_t planned_material_count = required(mesh_plan, "materials").array_size();
    const JsonArray planned_meshes = json_array(required(mesh_plan, "meshes"));
    const JsonArray planned_geometries = json_array(required(mesh_plan, "geometries"));
    std::vector<MaterialHandle> materials;
    materials.reserve(planned_material_count);
${animationPointer ? "    std::vector<GltfPbrValue> source_physical_properties;\n    source_physical_properties.reserve(planned_material_count);" : ""}
${animationPointerMaterials || interactivity ? `    std::vector<MaterialHandle> source_materials(material_json.size());` : ""}
${
    sourceTextureReads
        ? `
    // Association IDs come from the pin's image cache and Texture2D wrappers
    // at packaging. Each load allocates fresh public producer identities.
    const ts::JsonValue source_albedo = required(document, "${GLTF_SOURCE_ALBEDO_IDENTITIES}");
    const ts::JsonValue source_associations = required(source_albedo, "materials");
    const ts::JsonValue source_fallbacks = required(source_albedo, "fallbackTexels");
    if (source_associations.array_size() != material_json.size() + 1) {
        throw std::runtime_error("Invalid glTF albedo association count.");
    }
    std::unordered_map<std::size_t, std::uint64_t> source_texture_identities;
    const auto retain_source_albedo = [&](MaterialHandle handle, std::size_t material_index) {
        const auto association = unsigned_value(source_associations.array_at(material_index));
        auto [identity, inserted] = source_texture_identities.try_emplace(association, 0);
        if (inserted) identity->second = engine.next_file_texture_identity++;
        auto texture = material_texture(engine, handle, MaterialTextureSlot::base_color);
        texture.identity = identity->second;
        if (const auto fallback = optional(source_fallbacks, std::to_string(association))) {
            if (fallback->array_size() != 4) throw std::runtime_error("Invalid glTF albedo fallback texel.");
            std::vector<std::uint8_t> texel(4);
            for (std::size_t lane = 0; lane < texel.size(); ++lane) {
                const auto byte = unsigned_value(fallback->array_at(lane));
                if (byte > 255) throw std::runtime_error("Invalid glTF albedo fallback byte.");
                texel[lane] = static_cast<std::uint8_t>(byte);
            }
            texture.data.bytes = std::move(texel);
            texture.width = texture.data.rgba_width = 1;
            texture.height = texture.data.rgba_height = 1;
        }
        ${recordAt("engine.materials", "handle")}.source_albedo_texture = std::move(texture);
    };
    const auto source_emissive = optional(source_albedo, "emissive");
    if (source_emissive && source_emissive->array_size() != material_json.size() + 1) {
        throw std::runtime_error("Invalid glTF emissive association count.");
    }
    const auto retain_source_emissive = [&](MaterialHandle handle, std::size_t material_index) {
        if (!source_emissive) return;
        const auto association = source_emissive->array_at(material_index).as_number();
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
        const JsonArray image_json = gltf_array_or_empty(document, "images");
        const JsonArray texture_json = gltf_array_or_empty(document, "textures");
        const JsonArray sampler_json = gltf_array_or_empty(document, "samplers");
        stage_planned_gltf_materials(file.materials, buffer, container, document, views, image_json, texture_json,
            sampler_json, material_json, mesh_plan);
    }
    file.materials.materials_staged = false;
    for (std::size_t index = 0; index < planned_material_count; ++index) {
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
    for (const PbrSceneHook hook : file.materials.scene_hooks)
        register_pbr_scene_hook(hook);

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
}    const auto parents = take_prepared(&file.animation.parents, [&] { return prepare_gltf_parents(node_json); });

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
    // KHR_gaussian_splatting: building the clouds is the engine half of the
    // pin's attachParsedSplat; registering one on a scene is the scene half,
    // which the container's own scene hook performs -- exactly where the
    // pinned feature's _sceneSetup performs it.
    const auto prepared_splats = std::make_shared<std::vector<PreparedGltfSplat>>(take_prepared(&file.splats, [&] {
        return prepare_gltf_splats(document, buffer, container, views);
    }));
    if (optional(document, "${GAUSSIAN_SPLAT_DOCUMENT_KEY}")) {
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
    animatedLight
        ? `    std::vector<AnimatedLightBinding> light_node_bindings;
`
        : ""
}${
            gltfCameras
                ? `    std::vector<AnimatedCameraBinding> camera_node_bindings;
`
                : ""
        }    std::vector<LightHandle> loaded_lights;
    const ts::JsonValue planned_lights = required(mesh_plan, "lights");
    loaded_lights.reserve(planned_lights.array_size());
    std::size_t light_index = 0;
    planned_lights.for_each_element([&](const ts::JsonValue& planned_light) {
        PreparedGltfLight prepared_light = take_prepared(&file.lights, light_index++, [&] {
            return prepare_gltf_light(planned_light, accessors, read_matrix, spot_light_accessors);
        });
        const LightHandle handle{static_cast<std::uint32_t>(engine.lights.size())};
        engine.lights.push_back(std::move(prepared_light.record));
        loaded_lights.push_back(handle);${
            animatedLight
                ? `
        if (prepared_light.node) light_node_bindings.push_back(AnimatedLightBinding{handle, *prepared_light.node});`
                : ""
        }
    });
    required(mesh_plan, "sceneLights").for_each_element([&](const ts::JsonValue& index) {
        asset.lights.push_back(loaded_lights.at(unsigned_value(index)));
    });
${
    animationPointer
        ? `    std::vector<LightHandle> punctual_lights;
    required(mesh_plan, "lightTargets").for_each_element([&](const ts::JsonValue& index) {
        punctual_lights.push_back(index.is_null() ? LightHandle{} : loaded_lights.at(unsigned_value(index)));
    });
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
    animatedLight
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
            return prepare_gltf_node_rest(node_json, parents);
        });
        animation_runtime->source_nodes = std::move(prepared_rest.source_nodes);${
            nodeTransforms
                ? ""
                : "\n        animation_runtime->nodes = std::move(prepared_rest.nodes);"
        }
    }
    animation_runtime->skins = take_prepared(&file.animation.skins, [&] {
        return prepare_gltf_skins(document, buffer, container, views, accessors);
    });
    std::vector<std::size_t> animation_mesh_indices(planned_meshes.size(), std::numeric_limits<std::size_t>::max());
${nodeTransforms ? gltfNodeHierarchyCpp() : ""}`,
        {
            captures: [
                { name: "engine", type: "Engine" },
                { name: "planned_meshes", type: "const JsonArray" },
                { name: "planned_geometries", type: "const JsonArray" },
                { name: "mesh_json", type: "const JsonArray" },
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
                { name: "document", type: "const ts::JsonValue" },
                { name: "materials", type: "std::vector<MaterialHandle>" },
                { name: "asset", type: "AssetRecord" },
                {
                    name: "animation_mesh_indices",
                    type: "std::vector<std::size_t>",
                },
                { name: "mesh_plan", type: "const ts::JsonValue" },
                ...(nodeTransforms
                    ? [
                          {
                              name: "node_mesh_children",
                              type: "std::vector<std::vector<MeshHandle>>",
                          },
                      ]
                    : []),
            ],
            code: `${containerProfiles ? "    const std::uint32_t mesh_profile = gltf_container_profile(file.path).meshes;\n" : ""}${interactivity ? '    const JsonArray flow_graph_nodes = json_array(required(mesh_plan, "flowGraphNodes"));\n' : ""}    // gltf-feature-gpu-instancing builds one matrix array per node and
    // passes that same array to each of the node's mesh primitives.
    std::unordered_map<std::size_t, js::F32Array> node_instance_matrices;
${options.cpuGeometry ? "    GltfCpuStreamCache cpu_stream_cache;" : ""}
    for (std::size_t gltf_mesh_counter = 0; gltf_mesh_counter < planned_meshes.size(); ++gltf_mesh_counter) {
            const ts::JsonValue& planned = planned_meshes[gltf_mesh_counter];
            const ts::JsonValue setup = required(planned, "setup");
            PreparedGltfMeshMeta meta = take_prepared(&file.mesh_meta, gltf_mesh_counter, [&] {
                return prepare_planned_mesh_meta(document, mesh_json, node_json, planned_meshes, planned_geometries,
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
                return decode_planned_primitive(buffer, container, views, accessors, planned_meshes, planned_geometries, gltf_mesh_counter);
            });
            const std::uint32_t geometry_slot =
                store_geometry_record(engine, std::move(geometry));
            MeshRecord record;
            record.scene_node_name = std::move(meta.scene_node_name);
            record.name = std::move(meta.name);
            record.geometry = geometry_slot;
${
    options.cpuGeometry
        ? `            record.cpu_streams = hydrate_gltf_cpu_streams(
                take_prepared(&file.cpu_streams, gltf_mesh_counter, [&] {
                    return prepare_gltf_cpu_streams(required(planned, "cpu"), file.cpu_stream_views, buffer, container, views, accessors);
                }),
                file.cpu_stream_views, cpu_stream_cache, buffer, container, views);`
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
            record.gltf_cpu_colors_retained = captures_mesh_recovery(engine);
            record.retains_u32_gpu_indices = record.gltf_cpu_colors_retained && meta.u32_indices;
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
            const auto& flow_node = flow_graph_nodes.at(gltf_mesh_counter);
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
        const ts::JsonValue visibility = required(mesh_plan, "nodeVisibility");
        if (visibility.array_size() != node_json.size()) throw std::runtime_error("Invalid glTF node visibility storage.");
        asset.node_visible.reserve(visibility.array_size());
        visibility.for_each_element([&](const ts::JsonValue& value) { asset.node_visible.push_back(value.as_boolean()); });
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
        pointers->document=GltfPbrValue{container.json};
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
        std::size_t light_idx = 0;
        planned_lights.for_each_element([&](const ts::JsonValue& light) {
            pointers->add_light(loaded_lights.at(light_idx++), light);
        });
        pointers->configure_light_effects();
        pointers->initialize(required(source_animation,"materialState"));
        animation_runtime->pointers=std::move(pointers);
    }`
        : ""
}
    if (retained_pose) {
${gltfAnimationLoadingCpp(options, lowered.animationRootFlip)}
${gltfAnimationPoseTransportCpp(options, lowered.gltfCameraPoseRefresh, animatedLight)}
${lowered.boneControlLoading}
    }
    if (asset.meshes.empty()${gaussianSplats ? " && prepared_splats->empty()" : ""}) throw std::runtime_error("glTF contains no renderable meshes.");
    install_asset_scene_meshes(asset, double_array(required(mesh_plan, "sceneMeshes")));
${sourceMeshWalks ? "    load_source_mesh_walks(asset, document);" : ""}${
            interactivity
                ? `
    // The source feature's actual applyAsset result owns graph activation,
    // construction order and accessor resolution.
    const ts::JsonValue flow_graphs = required(mesh_plan, "flowGraphs");
    if (flow_graphs.array_size() != 0) {
        const AssetHandle self{static_cast<std::uint32_t>(engine.assets.size())};
        flow_graphs.for_each_element([&](const ts::JsonValue& graph) {
            asset.flow_graphs.push_back(FlowGraphHandle{self, static_cast<std::uint32_t>(unsigned_value(required(graph, "graphIndex")))});
        });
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
#include <bblite/units/gltf_animation.hpp>
#include <bblite/units/gltf_animation_matrices.hpp>
${animationPointer ? "#include <bblite/units/gltf_animation_pointers.hpp>\n" : ""}${options.cpuGeometry ? "#include <bblite/units/gltf_cpu_streams.hpp>\n" : ""}#include <bblite/units/gltf_document.hpp>
#include <bblite/units/gltf_loader.hpp>
#include <bblite/units/gltf_materials.hpp>
#include <bblite/upstream/gltf_glb_parser.hpp>
#include <bblite/upstream/pinned_matrix.hpp>
#include <bblite/upstream/pinned_morph_weights.hpp>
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
using namespace gltf_detail;
namespace {

${lowered.parserJson}
${
    sourceMeshWalks
        ? `
void load_source_mesh_walks(AssetRecord& asset, const ts::JsonValue& document) {
    const auto packed = optional(document, ${JSON.stringify(GLTF_MESH_WALKS)});
    if (!packed) return; // This file has no reached source collector.
    std::vector<std::vector<double>> walks;
    walks.reserve(packed->array_size());
    packed->for_each_element([&](const ts::JsonValue& row) {
        auto& walk = walks.emplace_back();
        row.for_each_element([&](const ts::JsonValue& entry) { walk.push_back(entry.as_number()); });
    });
    install_asset_mesh_walks(asset, walks);
}
`
        : ""
}

${lowered.animationNodeRest}

${lowered.assetSceneSetup}
${lowered.gaussianSplatSetup}

${options.cpuGeometry ? gltfCpuStreamsCpp() : ""}
${lowered.animationPlayback}
${lowered.animationMask}
${gltfAnimationRuntimeTypesCpp(options)}
${lowered.animationWeightedTransport.types}

${gltfAccessorReadersCpp(lowered)}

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

${nodeTransforms ? "" : lowered.rootedWorld}

${lowered.deformationState}

${lowered.hierarchy}

${
    materialVariants
        ? `
// src/loader-gltf/material-variants.ts#selectVariant composed with
// gltf-feature-variants.ts's mapping walk: the selection restores every
// original material and then applies the entries the chosen variant maps, so
// a primitive that variant does not map keeps its own material. The packaged
// plan names the variant the scene selected on this asset, if any.
std::size_t variant_material_slot(const ts::JsonValue& document, std::size_t mesh_index, std::size_t original) {
    const auto plan = optional(document, "${GLTF_VARIANT_PLAN}");
    if (!plan) return original;
    const auto selected = optional(*plan, "selected");
    if (!selected) return original;
    const ts::JsonValue slots = required(required(*plan, "selections"), selected->as_string_view());
    if (mesh_index >= slots.array_size()) throw std::runtime_error("Invalid glTF variant mesh slot.");
    return unsigned_value(slots.array_at(mesh_index));
}

`
        : ""
}
${gltfImageDataCpp(compressedImages)}

${gltfMaterialStagesCpp(lowered, animationPointerMaterials)}
${lowered.spotLightAngle}${lowered.animationPointers}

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

${gltfPrimitiveDecodeCpp(nonTrianglePrimitives)}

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
    const JsonArray& planned_meshes,
    const JsonArray& planned_geometries,
    std::size_t primitive_index) {
    const ts::JsonValue& planned = planned_meshes.at(primitive_index);
    const ts::JsonValue setup = required(planned, "setup");
    const ts::JsonValue topology_value = required(setup, "topology");
    const std::string_view topology = topology_value.as_string_view();
    const ts::JsonValue& planned_geometry =
        planned_geometries.at(unsigned_value(required(planned, "geometry")));
    const GltfPrimitiveStreams streams =
        gltf_primitive_streams(accessors, planned, planned_geometry);
    ModelGeometry geometry = decode_gltf_primitive(buffer, container, views, streams, topology);
    geometry.cpu_tangents = ${options.cpuTangents === true} && geometry.has_tangents;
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

/** The packaged skeleton and morph bindings of the document's animated meshes. */
GltfAnimationBindingPlan prepare_gltf_animation_bindings(
    const ts::JsonValue& mesh_plan,
    std::size_t mesh_count,
    std::size_t node_count,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors) {
    return read_gltf_animation_bindings(required(mesh_plan, "animationBindings"), mesh_count, node_count,
        [&](std::size_t index, std::size_t count) {
            const auto values = read_gltf_animation_floats(buffer, container, views, accessors, index);
            if (values.size() != count * 16)
                throw std::runtime_error("Invalid source animation matrix storage.");
            std::vector<Matrix> matrices;
            matrices.reserve(count);
            for (std::size_t matrix = 0; matrix < count; ++matrix)
                matrices.push_back(gltf_animation_matrix(values, matrix));
            return matrices;
        });
}

std::vector<int> prepare_gltf_parents(const JsonArray& nodes) {
    auto parents = build_gltf_parents(nodes);
    validate_gltf_parents(parents);
    return parents;
}

struct GltfPreparedNodeRest {
    std::vector<GltfAnimationPoseNode> source_nodes;
${nodeTransforms ? "" : "    std::vector<AnimatedNode> nodes;\n"}};

GltfPreparedNodeRest prepare_gltf_node_rest(const JsonArray& nodes, const std::vector<int>& parents) {
    const auto node_rest = gltf_animation_node_rest(nodes,
        [&](double index) { gltf_checked_index(index); return find_gltf_parent(parents, index); });
    GltfPreparedNodeRest result;
${nodeTransforms ? "" : "    result.nodes.resize(node_rest.size());\n"}    result.source_nodes.reserve(node_rest.size());
    for (std::size_t index = 0; index < node_rest.size(); ++index) {
        const auto& rest = node_rest[index];
        GltfAnimationPoseNode source_node{rest.tx, rest.ty, rest.tz, rest.rx, rest.ry, rest.rz, rest.rw, rest.sx, rest.sy, rest.sz, rest.parentIdx, {}};
        if (rest.matrix && !rest.matrix->is_null()) {
            const auto matrix = gltf_matrix_from_json(&*rest.matrix);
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
            animated_node.matrix = gltf_matrix_from_json(&*rest.matrix);
        }
        animated_node.translation = Vec3d{rest.tx, rest.ty, rest.tz};
        animated_node.rotation = Vec4d{rest.rx, rest.ry, rest.rz, rest.rw};
        animated_node.scale = Vec3d{rest.sx, rest.sy, rest.sz};`
        }
    }
    return result;
}

std::vector<SkinRuntime> prepare_gltf_skins(
    const ts::JsonValue& document,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views,
    const std::vector<AccessorInfo>& accessors) {
    std::vector<SkinRuntime> skins;
    const auto skin_json = optional(document, "skins");
    if (!skin_json) return skins;
    skins.reserve(skin_json->array_size());
    skin_json->for_each_element([&](const ts::JsonValue& skin) {
        SkinRuntime runtime_skin;
        if (const auto joints = optional(skin, "joints")) {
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
    });
    return skins;
}

struct GltfPreparedAnimation {
    GltfLoadPromise<std::vector<int>> parents;
    GltfLoadPromise<GltfPreparedNodeRest> node_rest;
    GltfLoadPromise<std::vector<SkinRuntime>> skins;
    GltfLoadPromise<GltfAnimationBindingPlan> bindings;
    std::vector<GltfLoadPromise<PreparedGltfClipPose>> clip_poses;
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
    const ts::JsonValue& document,
    const JsonArray& mesh_json,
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
    const ts::JsonValue topology_value = required(setup, "topology");
    ${gltfTopologyReader(nonTrianglePrimitives)}(topology_value.as_string_view());
    const ts::JsonValue& planned_geometry = planned_geometries.at(unsigned_value(required(planned, "geometry")));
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
    const GltfPrimitiveStreams streams = gltf_primitive_streams(accessors, planned, planned_geometry);
    meta.u32_indices = gltf_u32_indices(streams);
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
    ${materialVariants ? "" : "static_cast<void>(document);"}
    const auto node_name = optional(node, "name");
    meta.scene_node_name = node_name && !node_name->is_null()
        ? std::string(node_name->as_string_view())
        : "node_" + std::to_string(meta.node_index);
    const ts::JsonValue planned_name = required(planned, "name");
    meta.name = std::string(planned_name.as_string_view());
    const auto visible_defined = optional(setup, "visibleDefined");
    meta.visible_defined = !visible_defined || visible_defined->as_boolean();
    if (meta.visible_defined)
        meta.visible = required(setup, "visible").as_boolean();
    // gltf-feature-extras.ts#applyMesh: primitive.extras ?? gltfMesh.extras ?? node.extras.
    {
        std::optional<ts::JsonValue> extras;
        if (const auto mesh_idx_val = optional(node, "mesh")) {
            const auto mesh_idx = unsigned_value(*mesh_idx_val);
            if (mesh_idx < mesh_json.size()) {
                const ts::JsonValue& gltf_mesh = mesh_json[mesh_idx];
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
PreparedGltfNodeHierarchyEntry prepare_gltf_hierarchy_node(
    const ts::JsonValue& node,
    const ts::JsonValue& planned_node,
    const std::vector<AccessorInfo>& accessors,
    const GltfMatrixReader& read_matrix) {
    PreparedGltfNodeHierarchyEntry entry;
    if (const auto extras = optional(node, "extras"))
        entry.extras_json = extras->stringify();
    if (const auto matrix = optional(planned_node, "matrix")) {
        const auto& storage = accessors.at(unsigned_value(*matrix));
        if (storage.type != "VEC4" || storage.component_type != 5126 || storage.count != 4)
            throw std::runtime_error("Invalid glTF node matrix storage.");
        entry.local_matrix = read_matrix(storage, 0);
    }
    return entry;
}`
        : ""
}${
        gaussianSplats
            ? `
// Packaging ran the pin's own KHR_gaussian_splatting preParse and applyAsset
// over this document (compressed-geometry.ts), so what is left of the
// extension is the 32-byte-per-splat row buffer each GS primitive converted
// to, appended as an ordinary bufferView.
std::vector<PreparedGltfSplat> prepare_gltf_splats(
    const ts::JsonValue& document,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const std::vector<BufferViewInfo>& views) {
    std::vector<PreparedGltfSplat> splats;
    if (const auto entries = optional(document, "${GAUSSIAN_SPLAT_DOCUMENT_KEY}"))
        entries->for_each_element([&](const ts::JsonValue& entry) {
            const BufferViewInfo& view = views.at(unsigned_value(required(entry, "bufferView")));
            const std::uint8_t* rows = buffer.data() + container.bin_offset + view.offset;
            splats.push_back(PreparedGltfSplat{
                string_or(entry, "name"), std::vector<std::uint8_t>(rows, rows + view.length)});
        });
    return splats;
}`
            : ""
    }
${gltfMaterialStagingCpp(animationPointer)}

/** Build the planned MaterialRecords, and those the document's variants add. */
void stage_planned_gltf_materials(
    GltfPreparedMaterials& prepared,
    const ts::ArrayBuffer& buffer,
    const upstream::ParsedGlbContainer& container,
    const ts::JsonValue& document,
    const std::vector<BufferViewInfo>& views,
    const JsonArray& image_json,
    const JsonArray& texture_json,
    const JsonArray& sampler_json,
    const JsonArray& material_json,
    const ts::JsonValue& mesh_plan,
    const std::vector<GltfLoadPromise<GltfCoreMaterial>>* preassembled_materials = nullptr) {
    const GltfMaterialSelection selection = planned_gltf_materials(mesh_plan, material_json.size());
    stage_gltf_materials(prepared, buffer, container, views, image_json, texture_json, sampler_json, material_json,
        selection, preassembled_materials);
    prepared.staged_variant_materials.clear();
    const auto variant_plan_value = optional(document, "${GLTF_VARIANT_PLAN}");
    const auto variant_names = gltf_json_path(document, {"extensions", "KHR_materials_variants", "variants"});
    prepared.variant_plan_check = GltfLoadPromise<bool>::settle([&] {
        if (variant_names && variant_names->array_size() != 0 && !variant_plan_value)
            throw std::runtime_error("Material variants require packaged source scheduling metadata.");
        if (variant_plan_value) {
            const auto base_count = unsigned_value(required(*variant_plan_value, "baseCount"));
            if (base_count != selection.materials.size())
                throw std::runtime_error("Invalid glTF variant base material count.");
        }
        return true;
    });
    if (variant_plan_value && prepared.variant_plan_check.fulfilled()) {
        const ts::JsonValue variant_list = required(*variant_plan_value, "materials");
        const GltfPbrValue document_value{container.json};
        const auto material_features = gltf_pbr_material_features(document_value);
        const bool material_texture_wrap = gltf_pbr_has_texture_wrap(document_value);
        const bool sampled_material = gltf_pbr_needs_sampler(document_value).truthy();
        const auto resolve_material_image = [&](std::size_t index) { return gltf_document_image(image_json, index); };
        GltfMaterialImageCache variant_image_cache;
        const bool variant_sampled = sampled_material || gltf_pbr_variant_needs_sampler(document_value, GltfPbrValue{sampled_material}).truthy();
        GltfSamplerContext variant_sampler_context(texture_json, sampler_json);
        variant_sampler_context.default_sampler = std::make_shared<const TextureSamplerState>(gltf_variant_sampler_state());
        const auto variant_fetcher = make_gltf_variant_image_fetcher(texture_json, variant_image_cache, resolve_material_image);
        prepared.staged_variant_materials.reserve(variant_list.array_size());
        variant_list.for_each_element([&](const ts::JsonValue& source) {
            prepared.staged_variant_materials.push_back(GltfLoadPromise<MaterialRecord>::settle([&] {
                const auto index = unsigned_value(source);
                if (index >= material_json.size()) throw std::runtime_error("Invalid glTF variant material index.");
                const auto core = assemble_gltf_material(material_json, texture_json, index, variant_image_cache, resolve_material_image);
                return build_gltf_material(core, buffer, container, views,
                    image_json, texture_json, sampler_json, variant_fetcher, selection.base_color_definitions.contains(index), material_features,
                    true, material_texture_wrap, variant_sampled, nullptr, &variant_sampler_context,
                    decode_gltf_bitmap, true, nullptr, selection.base_color_module, &prepared);
            }));
        });
    }
    prepared.materials_staged = true;
}

} // namespace

/**
 * One glTF file as read_gltf reads and parses it, off any realm.
 * prepare_gltf settles what load_gltf computes without writing an engine
 * record; load_gltf takes each settled product where it uses it, so a failed
 * preparation raises its error in the loader's order, and runs the product's
 * own function where a document lookup stopped preparing before it.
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
${nodeTransforms ? "    std::vector<GltfLoadPromise<PreparedGltfNodeHierarchyEntry>> hierarchy_nodes;\n" : ""}${gaussianSplats ? "    GltfLoadPromise<std::vector<PreparedGltfSplat>> splats;\n" : ""}    GltfLoadPromise<std::vector<std::uint8_t>> brdf_lut;
};

namespace {

/** Runs \`fn\` over every index: across the idle workers, or in order without any. */
template <typename Fn>
void run_cooperative_gltf_batch(std::size_t count, const Fn& fn) {
#if BBLITE_WORKERS
    const std::size_t idle_workers = pal::NativeWorkers::instance().idle_count();
    if (count >= 2 && idle_workers != 0) {
        steal_gltf_batch(count, idle_workers, fn);
        return;
    }
#endif
    for (std::size_t index = 0; index < count; ++index) fn(index);
}

/**
 * prepare_gltf's products, in load_gltf's order. A product's own failure is
 * settled in its promise; a document lookup that fails stops preparing, and
 * load_gltf raises it where it reaches it.
 */
void prepare_gltf_products(GltfSource& file) {
    const upstream::ParsedGlbContainer& container = *file.container;
    const ts::JsonValue& document = container.json;
    file.tables = GltfLoadPromise<GltfTables>::settle([&] {
        return gltf_tables(document, container);
    });
    const GltfTables& tables = file.tables.get();
    const JsonArray images = gltf_array_or_empty(document, "images");
    const JsonArray textures = gltf_array_or_empty(document, "textures");
    const JsonArray samplers = gltf_array_or_empty(document, "samplers");
    const JsonArray material_json = gltf_array_or_empty(document, "materials");
    const JsonArray mesh_json = gltf_array_or_empty(document, "meshes");
    const JsonArray node_json = gltf_array_or_empty(document, "nodes");
    file.materials.images.resize(images.size());
    const bool allow_zero_copy_images = gltf_images_allow_zero_copy(file.buffer, container, tables.views, images);
    const auto prepare_image = [&](std::size_t index) {
        file.materials.images[index] = GltfLoadPromise<TextureData>::settle([&] {
            return image_data(file.buffer, container, tables.views, images, index, allow_zero_copy_images);
        });
    };
${
    compressedImages
        ? "    run_cooperative_gltf_batch(images.size(), prepare_image);"
        : "    for (std::size_t index = 0; index < images.size(); ++index) prepare_image(index);"
}
    const auto decode = [&](std::size_t image) { return decode_gltf_bitmap(file.materials.images.at(image).get()); };
    std::vector<GltfLoadPromise<GltfCoreMaterial>> preassembled_materials;
    const auto orm_pairs = gltf_orm_composite_pairs(material_json, textures, images, &preassembled_materials);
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
    const ts::JsonValue mesh_plan = required(document, "${GLTF_MESH_PLAN}");
    try {
        stage_planned_gltf_materials(file.materials, file.buffer, container, document, tables.views,
            images, textures, samplers, material_json, mesh_plan, &preassembled_materials);
    } catch (...) {
        file.materials.materials_staged = false;
    }
    file.animation.parents = GltfLoadPromise<std::vector<int>>::settle([&] {
        return prepare_gltf_parents(node_json);
    });
    if (file.animation.parents.fulfilled()) {
        const auto& parents = file.animation.parents.get();
        file.animation.node_rest = GltfLoadPromise<GltfPreparedNodeRest>::settle([&] {
            return prepare_gltf_node_rest(node_json, parents);
        });
    }
    file.animation.skins = GltfLoadPromise<std::vector<SkinRuntime>>::settle([&] {
        return prepare_gltf_skins(document, file.buffer, container, tables.views, tables.accessors);
    });
    const JsonArray planned_meshes = json_array(required(mesh_plan, "meshes"));
    const JsonArray planned_geometries = json_array(required(mesh_plan, "geometries"));
    const ts::JsonValue source_animation = required(mesh_plan, "animation");
    const bool animated = !source_animation.is_null() && required(source_animation, "accepted").as_boolean();
    const bool retained_pose = animated${boneControl ? ' || !required(mesh_plan, "animationBindings").is_null()' : ""};
    const GltfMatrixReader read_matrix{file.buffer, container, tables.views};
    file.geometries.resize(planned_meshes.size());
    const bool skins_ready = file.animation.skins.fulfilled();
    if (skins_ready) file.mesh_meta.resize(planned_meshes.size());
    run_cooperative_gltf_batch(planned_meshes.size(), [&](std::size_t index) {
        file.geometries[index] = GltfLoadPromise<ModelGeometry>::settle([&] {
            return decode_planned_primitive(file.buffer, container, tables.views, tables.accessors, planned_meshes, planned_geometries, index);
        });
        if (skins_ready) {
            file.mesh_meta[index] = GltfLoadPromise<PreparedGltfMeshMeta>::settle([&] {
                return prepare_planned_mesh_meta(document, mesh_json, node_json, planned_meshes, planned_geometries,
                    file.animation.skins.get(), file.buffer, container, tables.views, tables.accessors,
                    read_matrix, animated, index);
            });
        }
    });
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
            return prepare_gltf_cpu_streams(required(planned, "cpu"), file.cpu_stream_views,
                file.buffer, container, tables.views, tables.accessors);
        });
    }
    std::vector<std::pair<std::size_t, std::vector<std::uint8_t>*>> cpu_view_targets;
    cpu_view_targets.reserve(file.cpu_stream_views.size());
    for (auto& [view_index, target] : file.cpu_stream_views)
        cpu_view_targets.emplace_back(view_index, &target);
    run_cooperative_gltf_batch(cpu_view_targets.size(), [&](std::size_t index) {
        const auto& [view_index, target] = cpu_view_targets[index];
        copy_gltf_cpu_stream_view(*target, view_index, file.buffer, container, tables.views);
    });
`
        : ""
}    const ts::JsonValue planned_lights = required(mesh_plan, "lights");
    file.lights.reserve(planned_lights.array_size());
    planned_lights.for_each_element([&](const ts::JsonValue& light) {
        file.lights.push_back(GltfLoadPromise<PreparedGltfLight>::settle([&] {
            return prepare_gltf_light(light, tables.accessors, read_matrix, spot_light_accessors);
        }));
    });
${
    nodeTransforms
        ? `    if (const auto hierarchy = optional(mesh_plan, "hierarchy")) {
        const JsonArray planned_nodes = json_array(required(*hierarchy, "nodes"));
        if (planned_nodes.size() == node_json.size()) {
            file.hierarchy_nodes.resize(planned_nodes.size());
            for (std::size_t index = 0; index < planned_nodes.size(); ++index) {
                if (planned_nodes[index].is_null()) continue;
                file.hierarchy_nodes[index] = GltfLoadPromise<PreparedGltfNodeHierarchyEntry>::settle([&] {
                    return prepare_gltf_hierarchy_node(node_json[index], planned_nodes[index], tables.accessors, read_matrix);
                });
            }
        }
    }
`
        : ""
}${
        gaussianSplats
            ? `    file.splats = GltfLoadPromise<std::vector<PreparedGltfSplat>>::settle([&] {
        return prepare_gltf_splats(document, file.buffer, container, tables.views);
    });
`
            : ""
    }    if (retained_pose) {
        file.animation.bindings = GltfLoadPromise<GltfAnimationBindingPlan>::settle([&] {
            return prepare_gltf_animation_bindings(mesh_plan, planned_meshes.size(), node_json.size(),
                file.buffer, container, tables.views, tables.accessors);
        });
        if (animated && file.animation.node_rest.fulfilled()) {
            const std::size_t rest_node_count = file.animation.node_rest.get().source_nodes.size();
            const JsonArray clips = json_array(required(source_animation, "clips"));
            std::vector<GltfLoadPromise<PreparedGltfClipPose>> prepared_clips(clips.size());
            run_cooperative_gltf_batch(clips.size(), [&](std::size_t index) {
                prepared_clips[index] = GltfLoadPromise<PreparedGltfClipPose>::settle([&] {
                    return prepare_gltf_clip_pose(clips[index], rest_node_count, [&](std::size_t accessor) {
                        return read_gltf_animation_floats(file.buffer, container, tables.views, tables.accessors, accessor);
                    });
                });
            });
            file.animation.clip_poses = std::move(prepared_clips);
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
    const auto file = read_gltf(path);
    prepare_gltf(*file);
    return load_gltf(engine, *file, load_cameras);
}

`
        : ""
}AssetHandle load_gltf(Engine& engine, const std::string& path) {
    const auto file = read_gltf(path);
    prepare_gltf(*file);
    return load_gltf(engine, *file);
}

AssetHandle load_gltf(Engine& engine, GltfSource& file${gltfCameras ? ", bool load_cameras" : ""}) {
${load.body}
}
${lowered.boneControlEntryPoints}} // namespace bbl
${interactivity || animationPointer ? "#include <bblite/detail/gltf_node_visibility_impl.inl>\n" : ""}`;
}
