/**
 * Engine handle property/vector reads, `in` tests, and reach-recorded read
 * queries (`inTest`, `read`, `wholeRead`, `vectorComponentRead`, `colorField`,
 * `taskTexture`, `styleAttribute`, `markupQuery`, `packagedFetch`).
 */
import { lightVectorAxis } from "../compiler/assignments.js";
import { offscreenCanvasSizeCpp } from "../compiler/canvas.js";
import { cameraVectorField } from "../compiler/camera-setters.js";
import { isEngineObjectKind } from "../compiler/data-types/handles.js";
import { assetMeshWalkCpp } from "../compiler/handle-collections.js";
import { particleSprite2DAliveCpp } from "../compiler/intrinsics/particle.js";
import { ssaoRecordCpp } from "../compiler/intrinsics/ssao-options.js";
import { FROZEN_PARTICLE_READS } from "../compiler/particle-buffer.js";
import {
    enginePropertyReadRule,
    fieldLocation,
    fieldOptionalScalar,
    fieldPrimitive,
    fieldValueKind,
} from "../compiler/properties.js";
import { recordAt } from "../compiler/record-access.js";
import { textLayerPositionCpp } from "../compiler/text-surface.js";
import { nullability } from "../compiler/type-facts.js";
import { doubleLiteral } from "../cpp-literals.js";
import {
    optionalRenderTextureBoxedCpp,
    publishedTextureValueCpp,
} from "../engine-operations.js";
import { loweredRecordRead } from "../lowered-library-operations.js";
import { compositeScalarCpp } from "../lowering/post-process-accessors.js";
import {
    sceneNodeThinInstancesInCpp,
    sceneNodeTransformDescriptor,
    sceneNodeVectorCpp,
} from "../scene-node-transform-descriptor.js";
import type { AuthoredSpelling } from "./emit-dom.js";
import {
    spellDouble,
    type EngineEmissionOptions,
    type EngineOperand,
    requireEngineCpp,
    type EngineSpelled,
} from "./emit-engine-args.js";
import {
    fogVolumeSettingField,
    isVolumetricFogHandle,
    volumetricFogSettingField,
} from "./engine-reach-state.js";
import { helperDataValue } from "./engine-data-reads.js";
import {
    ENGINE_IN_TEST_DISPATCH,
    ENGINE_MEMBER_DISPATCH,
    isSceneNodeHandle,
    STORE_SPELLING_KIND,
    STORED_ENGINE_HANDLE_CPP,
    type MarkupQuerySpelling,
} from "./engine-dispatch.js";
import type { IrExpression } from "./model.js";
import { refuse } from "./refusal.js";
import { engineHandleKind } from "./storage.js";

/** Spells `key in object` on a handle-held object (`EngineEmission.inTest`). */
export function emitEngineInTest(
    options: EngineEmissionOptions,
    object: EngineOperand,
    key: string,
): string | undefined {
    const engine = () =>
        requireEngineCpp(options.engine, object.expression.node);
    if (
        key === ENGINE_IN_TEST_DISPATCH.thinInstances.key &&
        isSceneNodeHandle(object.handle)
    )
        return sceneNodeThinInstancesInCpp(
            engine(),
            `bbl::SceneNodeHandle(${object.cpp})`,
        );
    if (key === "material" && isSceneNodeHandle(object.handle))
        return `std::holds_alternative<bbl::MeshHandle>(bbl::SceneNodeHandle(${object.cpp}))`;
    if (key === "children" && isSceneNodeHandle(object.handle)) return "true";
    if (key === "children" && object.handle === "light") return "false";
    if (key === "metadata" && isSceneNodeHandle(object.handle))
        return `bbl::ir::scene_node_has_metadata(${engine()}, bbl::SceneNodeHandle(${object.cpp}))`;
    return undefined;
}

/** Spells a property read on a handle-held object (`EngineEmission.read`). */
export function emitEngineRead(
    options: EngineEmissionOptions,
    object: EngineOperand,
    name: string,
    site: IrExpression,
): EngineSpelled {
    const node = site.node;
    const engine = () => requireEngineCpp(options.engine, node);
    // Reach-recorded contextual reads (`storeSpellings`, published task
    // targets/textures, and realm engine canvas).
    const spelling = options.storeSpellings.get(site);
    if (
        object.handle === "offscreen-canvas" &&
        (name === ENGINE_MEMBER_DISPATCH.width ||
            name === ENGINE_MEMBER_DISPATCH.height)
    )
        return {
            cpp: offscreenCanvasSizeCpp(object.cpp, name),
            primitive: "number",
        };
    if (
        object.handle === "scene" &&
        name === ENGINE_MEMBER_DISPATCH.imageProcessing
    )
        return {
            cpp: `[&](const auto& env) { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"exposure", "contrast", "toneMappingEnabled", "toneMapping"}); return bbl::ir::make_object(shape, {bbl::ir::Value(static_cast<double>(env.exposure)), bbl::ir::Value(static_cast<double>(env.contrast)), bbl::ir::Value(env.tone_mapping_enabled), env.tone_mapping.empty() ? bbl::ir::Value() : bbl::ir::Value(env.tone_mapping)}); }(${object.cpp}.environment)`,
            value: true,
        };
    if (object.handle === "camera") {
        const cameraVector = cameraVectorField(name);
        if (cameraVector)
            return {
                cpp: `[&](const auto& v) { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"x", "y", "z"}); return bbl::ir::make_object(shape, {bbl::ir::Value(static_cast<double>(v.x)), bbl::ir::Value(static_cast<double>(v.y)), bbl::ir::Value(static_cast<double>(v.z))}); }(${recordAt(`${engine()}.cameras`, object.cpp)}.${cameraVector})`,
                value: true,
            };
    }
    if (spelling?.kind === STORE_SPELLING_KIND.ssaoSetting)
        return {
            cpp: `${ssaoRecordCpp(spelling.record, engine(), object.cpp)}.${spelling.field.native}`,
            primitive: spelling.field.kind,
        };
    if (spelling?.kind === STORE_SPELLING_KIND.ssrSetting)
        return {
            cpp: `${recordAt(`${engine()}.frame_tasks`, object.cpp)}.${spelling.field}`,
            primitive: spelling.value,
        };
    const vfSetting =
        spelling?.kind === STORE_SPELLING_KIND.volumetricFogSetting
            ? spelling
            : isVolumetricFogHandle(object.handle)
              ? volumetricFogSettingField(
                    undefined,
                    object.expression.type,
                    name,
                )
              : undefined;
    if (vfSetting) {
        if (vfSetting.value === "color3") {
            const ref = `${recordAt(`${engine()}.volumetric_fogs`, object.cpp)}.${vfSetting.field}`;
            return {
                cpp: `bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${ref}.r)), bbl::ir::Value(static_cast<double>(${ref}.g)), bbl::ir::Value(static_cast<double>(${ref}.b))})`,
                value: true,
            };
        }
        return {
            cpp: `${recordAt(`${engine()}.volumetric_fogs`, object.cpp)}.${vfSetting.field}`,
            primitive: vfSetting.value,
        };
    }
    const fvSetting =
        spelling?.kind === STORE_SPELLING_KIND.fogVolumeSetting
            ? spelling
            : object.handle === "fog-volume"
              ? fogVolumeSettingField(undefined, object.expression.type, name)
              : undefined;
    if (fvSetting) {
        const ref = `${recordAt(`${engine()}.fog_volumes`, object.cpp)}.${fvSetting.field}`;
        if (fvSetting.value === "color3") {
            return {
                cpp: `bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${ref}.r)), bbl::ir::Value(static_cast<double>(${ref}.g)), bbl::ir::Value(static_cast<double>(${ref}.b))})`,
                value: true,
            };
        }
        if (fvSetting.value === "vec3") {
            return {
                cpp: `bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${ref}.x)), bbl::ir::Value(static_cast<double>(${ref}.y)), bbl::ir::Value(static_cast<double>(${ref}.z))})`,
                value: true,
            };
        }
        if (fvSetting.value === "distance-fade") {
            const rec = recordAt(`${engine()}.fog_volumes`, object.cpp);
            return {
                cpp: `(${rec}.has_distance_fade ? bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${rec}.distance_fade[0])), bbl::ir::Value(static_cast<double>(${rec}.distance_fade[1]))}) : bbl::ir::Value(bbl::js::Null{}))`,
                value: true,
            };
        }
        if (fvSetting.value === "string") {
            return { cpp: ref, primitive: "string" };
        }
        return { cpp: ref, primitive: fvSetting.value };
    }
    if (object.handle === "fog-volume" && name === "densityMask") {
        const rec = recordAt(`${engine()}.fog_volumes`, object.cpp);
        return {
            cpp: `[&](const bbl::FogVolumeRecord& v) { if (!v.density_mask_texture.has_value()) return bbl::ir::Value(); static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"tiling", "offset"}); return bbl::ir::make_object(s, {bbl::ir::make_array({bbl::ir::Value(static_cast<double>(v.density_mask_tiling.x)), bbl::ir::Value(static_cast<double>(v.density_mask_tiling.y)), bbl::ir::Value(static_cast<double>(v.density_mask_tiling.z))}), bbl::ir::make_array({bbl::ir::Value(static_cast<double>(v.density_mask_offset.x)), bbl::ir::Value(static_cast<double>(v.density_mask_offset.y)), bbl::ir::Value(static_cast<double>(v.density_mask_offset.z))})}); }(${rec})`,
            value: true,
        };
    }
    if (object.handle === "linear-scene-tasks") {
        if (name === "sceneTexture")
            return {
                cpp: `${object.cpp}->scene_texture`,
                handle: "render-target",
            };
        if (name === "opaqueTask")
            return { cpp: `${object.cpp}->opaque_task`, handle: "task" };
        if (name === "afterOpaqueTask")
            return { cpp: `${object.cpp}->after_opaque_task`, handle: "task" };
        if (name === "transparentTask")
            return { cpp: `${object.cpp}->transparent_task`, handle: "task" };
        if (name === "imageProcessingTask")
            return {
                cpp: `${object.cpp}->image_processing_task`,
                handle: "task",
            };
        if (name === "source")
            return { cpp: `${object.cpp}->source`, handle: "render-target" };
    }
    if (object.handle === "light-cookie" && name === "color") {
        const ref = `${recordAt(`${engine()}.light_cookies`, object.cpp)}.color`;
        return {
            cpp: `bbl::ir::Value::array({bbl::ir::Value::number(${ref}.r), bbl::ir::Value::number(${ref}.g), bbl::ir::Value::number(${ref}.b)})`,
            value: true,
        };
    }
    if (object.handle === "light" && name === "intensity") {
        return {
            cpp: `${recordAt(`${engine()}.lights`, object.cpp)}.intensity`,
            primitive: "number",
        };
    }
    if (
        object.handle === "light" &&
        (name === "diffuse" || name === "specular" || name === "groundColor")
    ) {
        const field =
            name === "diffuse"
                ? "diffuse_color"
                : name === "specular"
                  ? "specular_color"
                  : "ground_color";
        const ref = `${recordAt(`${engine()}.lights`, object.cpp)}.${field}`;
        return {
            cpp: `bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${ref}.r)), bbl::ir::Value(static_cast<double>(${ref}.g)), bbl::ir::Value(static_cast<double>(${ref}.b))})`,
            value: true,
        };
    }
    if (object.handle === "material" && name === "plugins") {
        return { cpp: "bbl::ir::Value()", value: true };
    }
    if (isSceneNodeHandle(object.handle) && name === "metadata") {
        return {
            cpp:
                object.handle === "mesh"
                    ? `bbl::ir::mesh_metadata_value(${engine()}, ${object.cpp})`
                    : `bbl::ir::scene_node_metadata_value(${engine()}, bbl::SceneNodeHandle(${object.cpp}))`,
            value: true,
        };
    }
    if (object.handle === "task") {
        if (name === "resetVersion") {
            return {
                cpp: `${recordAt(`${engine()}.frame_tasks`, object.cpp)}.screen_space.reset_version`,
                primitive: "number",
            };
        }
        const typeName =
            object.expression.type.aliasSymbol?.name ??
            object.expression.type.getSymbol()?.name;
        if (typeName === "VolumetricFogDustTask") {
            const rec = `${recordAt(`${engine()}.frame_tasks`, object.cpp)}.volumetric_fog_dust`;
            const dustNum: Record<string, string> = {
                count: "count",
                radius: "radius",
                size: "size",
                intensity: "intensity",
                turbulence: "turbulence",
                twinkle: "twinkle",
                timeScale: "time_scale",
                time: "time",
            };
            const field = dustNum[name];
            if (field) return { cpp: `${rec}.${field}`, primitive: "number" };
            if (name === "drift") {
                return {
                    cpp: `bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${rec}.drift.x)), bbl::ir::Value(static_cast<double>(${rec}.drift.y)), bbl::ir::Value(static_cast<double>(${rec}.drift.z))})`,
                    value: true,
                };
            }
        }
    }
    if (spelling?.kind === STORE_SPELLING_KIND.ssaoNormal)
        return {
            cpp: optionalRenderTextureBoxedCpp(
                `${ssaoRecordCpp("task", engine(), object.cpp)}.normal`,
            ),
            value: true,
        };
    if (
        object.handle === "engine" &&
        name === ENGINE_MEMBER_DISPATCH.msaaSamples
    )
        return {
            cpp:
                spelling?.kind === STORE_SPELLING_KIND.engineMsaaSamples
                    ? doubleLiteral(spelling.samples)
                    : `static_cast<double>(${object.cpp}.options.msaa_samples > 0u ? ${object.cpp}.options.msaa_samples : 4u)`,
            primitive: "number",
        };
    // A glTF container's entities, its synthetic root alone, which
    // the reach proved; the engine then answers reads of its nodes.
    if (
        object.handle === "asset" &&
        name === ENGINE_MEMBER_DISPATCH.entities &&
        spelling?.kind === STORE_SPELLING_KIND.assetEntities
    )
        return {
            cpp: `bbl::ir::asset_entities(${engine()}, ${object.cpp})`,
            value: true,
        };
    // A proven recursive fill's loop over `entities` (`mesh-walk-fill`):
    // carries the container's packaged walk so `for...of` replaces the loop.
    if (
        object.handle === "asset" &&
        name === ENGINE_MEMBER_DISPATCH.entities &&
        spelling?.kind === STORE_SPELLING_KIND.meshWalkFill
    ) {
        const walk = assetMeshWalkCpp(engine(), object.cpp, spelling.walk);
        return {
            cpp: `bbl::ir::asset_entities(${engine()}, ${object.cpp})`,
            value: true,
            meshWalkFill: (list, nativeMeshArray) =>
                nativeMeshArray
                    ? `[&](auto _bbl_dst) { for (const auto _bbl_m : ${walk}) _bbl_dst.push_back(_bbl_m); }(${list});`
                    : `static_cast<void>(bbl::ir::array_push(${list}, bbl::ir::collect(bbl::ir::engine_array(${walk}))));`,
        };
    }
    // A composite's scalar, through its generated getter.
    if (
        object.handle === "task" &&
        spelling?.kind === STORE_SPELLING_KIND.compositeScalar
    )
        return {
            cpp: compositeScalarCpp(
                spelling.compositeIndex,
                name,
                engine(),
                object.cpp,
            ),
            primitive: "number",
        };
    // A scene node's name, which the engine answers.
    if (spelling?.kind === STORE_SPELLING_KIND.sceneNodeName)
        return {
            cpp: `bbl::ir::scene_node_name_value(${engine()}, ${object.cpp})`,
            value: true,
        };
    // A scene node's material, which the engine answers (boxed MaterialHandle if mesh, else undefined).
    if (
        spelling?.kind === STORE_SPELLING_KIND.sceneNodeMaterial ||
        (object.handle === "scene-node" &&
            name === ENGINE_MEMBER_DISPATCH.material)
    )
        return {
            cpp: `bbl::ir::scene_node_material_value(${engine()}, ${object.cpp})`,
            value: true,
        };
    // A render target a task publishes (a pass's `outputTexture`).
    const target = options.taskTargets.get(site);
    if (target)
        return {
            cpp: target(engine(), object.cpp),
            handle: "render-target",
        };
    // A texture a task publishes, held in a literal's field or
    // element: the engine value its reference is (a slot takes it
    // through `taskTexture`, and reaches no read).
    const published = options.taskTextures.get(site);
    if (published)
        return {
            cpp: publishedTextureValueCpp(published.cpp(object.cpp)),
            value: true,
        };
    // A realm engine's canvas, the element it was created on.
    if (
        options.realm &&
        object.handle === "engine" &&
        name === ENGINE_MEMBER_DISPATCH.canvas
    )
        return {
            cpp: `bbl::ir::engine_canvas(${object.cpp})`,
            handle: "ui-element",
        };
    // Property-table reads (`enginePropertyReadRule`): explicit engine reads,
    // barriers, handle collections, helper reads, and numeric access reads.
    const readRule =
        object.handle && enginePropertyReadRule(object.handle, name);
    if (readRule?.spell) {
        if (readRule.native)
            options.native.define(readRule.native.name, readRule.native.lower);
        return readRule.spell(object.cpp, engine(), STORED_ENGINE_HANDLE_CPP);
    }
    // A helper's data (`splat.splatsData`, a pick's `pickedPoint`, a mesh's `worldMatrix`,
    // a loaded material's `baseColorFactor`) as the program's value.
    const data =
        object.handle &&
        helperDataValue(object.handle, name, object.cpp, engine());
    if (data) return { cpp: data, value: true };
    // A lowered library record's member, by its record model.
    const libraryRead =
        object.handle &&
        loweredRecordRead(object.handle, object.cpp, name, (message) =>
            refuse(node, message),
        );
    if (libraryRead) return libraryRead;
    if (object.handle === "scene" && name === "_resize") {
        return {
            cpp: `[&](bbl::js::Callback<void()> cb) { return cb ? bbl::ir::callback_value(std::move(cb)) : bbl::ir::Value(); }(bbl::scene_resize_callback(${object.cpp}))`,
            value: true,
        };
    }
    if (object.handle === "light" && name === "lightType") {
        return {
            cpp: `bbl::light_type_name(${engine()}, ${object.cpp})`,
            primitive: "string",
        };
    }
    if (object.handle === "volumetric-fog" && name === "sun") {
        return {
            cpp: `[&](const auto& opt) { return opt.has_value() ? bbl::ir::box_engine<bbl::LightHandle>(*opt) : bbl::ir::Value(); }(${recordAt(`${engine()}.volumetric_fogs`, object.cpp)}.sun)`,
            value: true,
        };
    }
    if (
        object.handle === "clustered-light-container" &&
        (name === "pointLights" || name === "spotLights")
    ) {
        const field = name === "pointLights" ? "point_lights" : "spot_lights";
        const isSpot = name === "spotLights" ? "true" : "false";
        return {
            cpp: `[&](const bbl::ClusteredLightContainerHandle c) -> bbl::ir::Value { const auto n = bbl::handle_at(${engine()}.clustered_light_containers, c).${field}.size(); bbl::js::Array<bbl::ir::Value> out; out.reserve(n); for (std::size_t i = 0; i < n; ++i) out.push_back(bbl::ir::box_engine<bbl::ClusteredLightHandle>(bbl::ClusteredLightHandle{static_cast<std::uint32_t>(i), c, ${isSpot}})); return bbl::ir::Value(std::move(out)); }(${object.cpp})`,
            value: true,
        };
    }
    if (object.handle === "material" && name === "needAlphaBlending") {
        return {
            cpp: `bool(${recordAt(`${engine()}.materials`, object.cpp)}.alpha_mode == bbl::MaterialAlphaMode::blend)`,
            primitive: "boolean",
        };
    }
    if (object.handle === "material" && name === "depthWrite") {
        return {
            cpp: `${recordAt(`${engine()}.materials`, object.cpp)}.shader_depth_write`,
            primitive: "boolean",
        };
    }
    if (object.handle === "material") {
        const rec = recordAt(`${engine()}.materials`, object.cpp);
        if (name === "uniformDecls") {
            return {
                cpp: `[&](const bbl::MaterialRecord& m) { bbl::ir::Array<bbl::ir::Value> out; if (m.shader_meta) { static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"name", "type"}); for (const auto& d : m.shader_meta->uniform_decls) out.push_back(bbl::ir::make_object(s, {bbl::ir::Value(d.name), bbl::ir::Value(d.type)})); } return bbl::ir::Value(out); }(${rec})`,
                value: true,
            };
        }
        if (name === "storageBufferDecls") {
            return {
                cpp: `[&](const bbl::MaterialRecord& m) { bbl::ir::Array<bbl::ir::Value> out; if (m.shader_meta) { static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"name", "type"}); for (const auto& d : m.shader_meta->storage_buffer_decls) out.push_back(bbl::ir::make_object(s, {bbl::ir::Value(d.name), bbl::ir::Value(d.type)})); } return bbl::ir::Value(out); }(${rec})`,
                value: true,
            };
        }
        if (name === "samplerDecls") {
            return {
                cpp: `[&](const bbl::MaterialRecord& m) { bbl::ir::Array<bbl::ir::Value> out; if (m.shader_meta) { static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"name", "sampleType", "viewDimension"}); for (const auto& d : m.shader_meta->sampler_decls) out.push_back(bbl::ir::make_object(s, {bbl::ir::Value(d.name), bbl::ir::Value(d.sample_type), bbl::ir::Value(d.view_dimension)})); } return bbl::ir::Value(out); }(${rec})`,
                value: true,
            };
        }
        if (name === "attributes") {
            return {
                cpp: `[&](const bbl::MaterialRecord& m) { bbl::ir::Array<bbl::ir::Value> out; if (m.shader_meta) { for (const auto& a : m.shader_meta->attributes) out.push_back(bbl::ir::Value(a)); } return bbl::ir::Value(out); }(${rec})`,
                value: true,
            };
        }
        if (name === "vertexSource") {
            return {
                cpp: `(${rec}.shader_meta ? ${rec}.shader_meta->vertex_source : std::string{})`,
                primitive: "string",
            };
        }
        if (name === "fragmentSource") {
            return {
                cpp: `(${rec}.shader_meta ? ${rec}.shader_meta->fragment_source : std::string{})`,
                primitive: "string",
            };
        }
        if (
            name === "_uniformValues" ||
            name === "_storageBufferSlots" ||
            name === "_textureSlots"
        ) {
            return { cpp: "bbl::ir::make_map()", value: true };
        }
        if (
            name === "_uniformVersion" ||
            name === "_resourceVersion" ||
            name === "_uboVersion"
        ) {
            return {
                cpp: `static_cast<double>(${rec}.ubo_version)`,
                primitive: "number",
            };
        }
    }
    if (object.handle === "texture" && name === "texture") {
        return {
            cpp: `bbl::stored_texture_gpu_texture(${engine()}, ${object.cpp})`,
            handle: "gpu-texture",
        };
    }
    if (object.handle === "gpu-texture") {
        if (name === "label")
            return { cpp: 'std::string("")', primitive: "string" };
        if (name === "destroy")
            return {
                cpp: "bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::js::Array<bbl::ir::Value>) -> bbl::ir::Value { return bbl::ir::Value(); })))",
                value: true,
            };
    }
    if (object.handle === "gpu-device" && name === "limits") {
        return {
            cpp: `[&]() -> bbl::ir::Value { static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"maxTextureDimension1D", "maxTextureDimension2D", "maxTextureDimension3D", "maxTextureArrayLayers", "maxBindGroups", "maxStorageBufferBindingSize", "maxUniformBufferBindingSize", "maxBufferSize"}); return bbl::ir::make_object(s, {bbl::ir::Value(8192.0), bbl::ir::Value(8192.0), bbl::ir::Value(2048.0), bbl::ir::Value(256.0), bbl::ir::Value(4.0), bbl::ir::Value(134217728.0), bbl::ir::Value(65536.0), bbl::ir::Value(268435456.0)}); }()`,
            value: true,
        };
    }
    if (object.handle === "scene" && name === "surface") {
        return {
            cpp: `bbl::Surface{${object.cpp}.engine, ${object.cpp}.surface_canvas.value_or(${object.cpp}.engine->ir_realm_canvas.value_or(bbl::UiElementHandle{}))}`,
            handle: "surface",
        };
    }
    if (object.handle === "surface" && name === "canvas") {
        return { cpp: `${object.cpp}.canvas`, handle: "ui-element" };
    }
    if (object.handle === "shadow-generator" && name === "_config") {
        return {
            cpp: `[&](bbl::Engine& e, bbl::ShadowGeneratorHandle h) -> bbl::ir::Value { auto obj = bbl::ir::make_object(bbl::ir::Shape::literal({}), {}); bbl::ir::define_accessor(obj, "_forceRefreshEveryFrame", bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<bbl::Engine*, bbl::ShadowGeneratorHandle>{&e, h}, [](auto& env, bbl::ir::Value, bbl::js::Array<bbl::ir::Value>) -> bbl::ir::Value { return bbl::ir::Value(bbl::handle_at(std::get<0>(env)->shadow_generators, std::get<1>(env)).force_refresh_every_frame); }))), bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<bbl::Engine*, bbl::ShadowGeneratorHandle>{&e, h}, [](auto& env, bbl::ir::Value, bbl::js::Array<bbl::ir::Value> args) -> bbl::ir::Value { bbl::handle_at(std::get<0>(env)->shadow_generators, std::get<1>(env)).force_refresh_every_frame = bbl::ir::truthy(bbl::ir::argument(args, 0)); return bbl::ir::Value(); })))); return obj; }(${engine()}, ${object.cpp})`,
            value: true,
        };
    }
    if (object.handle === "frame-graph" && name === "_tasks") {
        return { cpp: "bbl::ir::make_array({})", value: true };
    }
    if (object.handle === "mesh") {
        const rec = recordAt(`${engine()}.meshes`, object.cpp);
        if (name === "vat") {
            return {
                cpp: `[&](const bbl::MeshRecord& m) -> bbl::ir::Value { if (!m.has_vat) return bbl::ir::Value(); static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"joints1Buffer"}); return bbl::ir::make_object(s, {bbl::ir::Value(bbl::js::Null{})}); }(${rec})`,
                value: true,
            };
        }
        if (name === "skeleton") {
            return {
                cpp: `[&](const bbl::MeshRecord& m) -> bbl::ir::Value { if (!m.skeleton_attached) return bbl::ir::Value(bbl::js::Null{}); static const bbl::ir::Shape& s = bbl::ir::Shape::literal({}); return bbl::ir::make_object(s, {}); }(${rec})`,
                value: true,
            };
        }
    }
    if (object.handle === "task" && (name === "dispose" || name === "record")) {
        const field =
            name === "dispose" ? "dispose_override" : "record_override";
        return {
            cpp: `[&](const bbl::FrameTaskRecord& t) -> bbl::ir::Value { return t.${field} ? bbl::ir::callback_value(t.${field}) : bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::js::Array<bbl::ir::Value>) -> bbl::ir::Value { return bbl::ir::Value(); }))); }(${recordAt(`${engine()}.frame_tasks`, object.cpp)})`,
            value: true,
        };
    }
    if (
        object.handle === "vat-bake" &&
        (name === "boneMatrices" || name === "boneOrigins")
    ) {
        const field =
            name === "boneMatrices" ? "bone_matrices" : "bone_origins";
        return {
            cpp: `[&](const auto& cap) -> bbl::ir::Value { if (!cap) return bbl::ir::Value(); bbl::ir::Value out = bbl::ir::make_literal(); for (const auto& [k, v] : *cap) { bbl::ir::PropertyCache c; bbl::ir::define(out, bbl::ir::to_string(bbl::ir::Value(k)), bbl::ir::typed_value(v), c); } return out; }(bbl::handle_at(${engine()}.vat_bakes, ${object.cpp}).${field})`,
            value: true,
        };
    }
    if (object.handle === "audio-engine-media-stream" && name === "stream") {
        return {
            cpp: `[&]() -> bbl::ir::Value { static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"getTracks", "getAudioTracks", "getVideoTracks", "addTrack"}); auto empty_arr = bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::js::Array<bbl::ir::Value>) -> bbl::ir::Value { return bbl::ir::make_array({}); }))); auto noop = bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::js::Array<bbl::ir::Value>) -> bbl::ir::Value { return bbl::ir::Value(); }))); return bbl::ir::make_object(s, {empty_arr, empty_arr, empty_arr, noop}); }()`,
            value: true,
        };
    }
    if (
        object.handle === "message-channel" &&
        (name === "port1" || name === "port2")
    ) {
        return {
            cpp: `(${object.cpp})->${name}()`,
            handle: "message-port",
        };
    }
    if (object.handle === "clustered-light") {
        if (name === "intensity" || name === "range" || name === "angle") {
            return {
                cpp: `bbl::clustered_light_at(${engine()}, ${object.cpp}).${name}`,
                primitive: "number",
            };
        }
        if (name === "position" || name === "diffuse" || name === "direction") {
            return {
                cpp: `[&](const auto& v) { return bbl::ir::make_array({bbl::ir::Value(v[0]), bbl::ir::Value(v[1]), bbl::ir::Value(v[2])}); }(bbl::clustered_light_at(${engine()}, ${object.cpp}).${name})`,
                value: true,
            };
        }
    }
    const location =
        object.handle &&
        fieldLocation(object.handle, name, object.cpp, engine());
    if (!location)
        return refuse(
            node,
            `The engine property ${name} of a ${object.handle ?? "value"} is not spelled yet.`,
        );
    // A native colour is no JavaScript value; an engine operation
    // takes it whole (`colorField`).
    const kind = fieldValueKind(object.handle, name);
    if (kind === "color3" || kind === "color4")
        return refuse(
            node,
            `The engine colour ${name} of a ${object.handle} read as a value is not spelled yet.`,
        );
    // A mesh's `parent` spans mesh, transform-node, light, and foreign
    // `IWorldMatrixProvider` lanes (`bbl::ir::mesh_parent_value`), so a typed
    // read cannot inspect only `MeshRecord::parent`.
    if (object.handle === "mesh" && name === "parent")
        return {
            cpp: `bbl::ir::mesh_parent_value(${engine()}, ${object.cpp})`,
            value: true,
        };
    // An engine object the read's type names no kind of
    // (`Mesh.parent`, an `IWorldMatrixProvider | null`) is held
    // as a value: boxed, an empty slot (`invalid_handle`) the
    // absence the type names.
    if (
        kind !== undefined &&
        isEngineObjectKind(kind) &&
        engineHandleKind(site.type) === undefined
    ) {
        const absent = nullability(site.type);
        return {
            cpp:
                absent.null && !absent.undefined
                    ? `[](const auto& handle) { bbl::ir::Value boxed = bbl::ir::box_engine(handle); return boxed.is<bbl::ir::Undefined>() ? bbl::ir::Value(bbl::js::Null{}) : boxed; }(${location})`
                    : `bbl::ir::box_engine(${location})`,
            value: true,
        };
    }
    const primitive = fieldPrimitive(object.handle, name);
    // A native integer field reads as the number it holds.
    if (primitive === "number")
        return { cpp: `static_cast<double>(${location})`, primitive };
    if (primitive) return { cpp: location, primitive };
    // A primitive the field may leave absent: undefined, or it.
    if (fieldOptionalScalar(object.handle, name))
        return { cpp: `bbl::ir::optional_scalar(${location})`, value: true };
    if (kind !== undefined && isEngineObjectKind(kind))
        return { cpp: location, handle: kind };
    return { cpp: location };
}

/** Spells a read recorded whole by engine reach (`EngineEmission.wholeRead`). */
export function emitEngineWholeRead(
    options: EngineEmissionOptions,
    site: IrExpression,
    index?: () => EngineOperand,
): EngineSpelled | undefined {
    const spelling = options.storeSpellings.get(site);
    if (spelling?.kind === STORE_SPELLING_KIND.particleFrozenCount)
        return {
            cpp: FROZEN_PARTICLE_READS.countCpp(spelling.field, spelling),
            primitive: "number",
        };
    if (spelling?.kind === STORE_SPELLING_KIND.particleFrozenColumn)
        return {
            cpp: `bbl::ir::optional_number(${FROZEN_PARTICLE_READS.columnCpp(
                spelling,
                spelling.column,
                spellDouble(
                    index?.() ??
                        refuse(
                            site.node,
                            "A particle column's element read is spelled with its index.",
                        ),
                    "index",
                ),
            )})`,
            value: true,
        };
    return spelling?.kind === STORE_SPELLING_KIND.particle2dAlive
        ? {
              cpp: particleSprite2DAliveCpp(spelling.request, spelling.bridge),
              primitive: "number",
          }
        : undefined;
}

/** Spells `object.<vector>.<component>` reads (`EngineEmission.vectorComponentRead`). */
export function emitEngineVectorComponentRead(
    options: EngineEmissionOptions,
    object: EngineOperand,
    vector: string,
    component: string,
): EngineSpelled | undefined {
    const engine = () =>
        requireEngineCpp(options.engine, object.expression.node);
    const cameraVector =
        object.handle === "camera" ? cameraVectorField(vector) : undefined;
    if (cameraVector && ["x", "y", "z"].includes(component))
        return {
            cpp: `${recordAt(`${engine()}.cameras`, object.cpp)}.${cameraVector}.${component}`,
            primitive: "number",
        };
    // A light's position or direction lane, its record's.
    if (
        object.handle === "light" &&
        (vector === ENGINE_MEMBER_DISPATCH.position ||
            vector === "direction") &&
        lightVectorAxis(component) !== undefined
    )
        return {
            cpp: `static_cast<double>(${recordAt(`${engine()}.lights`, object.cpp)}.${vector}.${component})`,
            primitive: "number",
        };
    if (
        object.handle === "text-layer" &&
        vector === ENGINE_MEMBER_DISPATCH.positionPx &&
        (component === "x" || component === "y")
    )
        return {
            cpp: textLayerPositionCpp(object.cpp, component),
            primitive: "number",
        };
    const transform = sceneNodeTransformDescriptor(vector);
    if (
        !transform ||
        (!isSceneNodeHandle(object.handle) &&
            object.handle !== "splat-mesh" &&
            object.handle !== "fog-volume") ||
        !transform.components.some((each) => each === component)
    )
        return undefined;
    return {
        cpp: `${sceneNodeVectorCpp(object.handle, object.cpp, engine(), transform)}.${component}`,
        primitive: "number",
    };
}

/** Spells a native color field location (`EngineEmission.colorField`). */
export function emitEngineColorField(
    options: EngineEmissionOptions,
    object: EngineOperand,
    name: string,
    kind: "color3" | "color4",
): string | undefined {
    return object.handle && fieldValueKind(object.handle, name) === kind
        ? fieldLocation(
              object.handle,
              name,
              object.cpp,
              requireEngineCpp(options.engine, object.expression.node),
          )
        : undefined;
}

/** Spells a task-published render texture read (`EngineEmission.taskTexture`). */
export function emitEngineTaskTexture(
    options: EngineEmissionOptions,
    object: EngineOperand,
    site: IrExpression,
): string | undefined {
    return options.taskTextures.get(site)?.cpp(object.cpp);
}

/** Reads lowered style attribute declarations (`EngineEmission.styleAttribute`). */
export function emitEngineStyleAttribute(
    options: EngineEmissionOptions,
    call: IrExpression,
): string | undefined {
    const spelling = options.storeSpellings.get(call);
    return spelling?.kind === STORE_SPELLING_KIND.styleAttribute
        ? spelling.declarations
        : undefined;
}

export function emitEngineAuditedStyle(
    options: EngineEmissionOptions,
    call: IrExpression,
): boolean {
    return (
        options.storeSpellings.get(call)?.kind ===
        STORE_SPELLING_KIND.auditedStyle
    );
}

/** Reads a recorded known-markup query (`EngineEmission.markupQuery`). */
export function emitEngineMarkupQuery(
    options: EngineEmissionOptions,
    call: IrExpression,
): MarkupQuerySpelling | undefined {
    const spelling = options.storeSpellings.get(call);
    return spelling?.kind === STORE_SPELLING_KIND.markupQuery
        ? spelling
        : undefined;
}

/** Reads a recorded authored-markup insertion (`EngineEmission.authoredMarkup`). */
export function emitEngineAuthoredMarkup(
    options: EngineEmissionOptions,
    call: IrExpression,
): AuthoredSpelling | undefined {
    const spelling = options.storeSpellings.get(call);
    return spelling?.kind === STORE_SPELLING_KIND.authoredAlternatives
        ? spelling
        : undefined;
}

export function emitEngineSelectorAlternatives(
    options: EngineEmissionOptions,
    call: IrExpression,
): readonly string[] | undefined {
    const spelling = options.storeSpellings.get(call);
    return spelling?.kind === STORE_SPELLING_KIND.selectorAlternatives
        ? spelling.alternatives
        : undefined;
}

/** Reads a recorded packaged fetch selector (`EngineEmission.packagedFetch`). */
export function emitEnginePackagedFetch(
    options: EngineEmissionOptions,
    call: IrExpression,
): ((selected: string) => string) | undefined {
    const spelling = options.storeSpellings.get(call);
    return spelling?.kind === STORE_SPELLING_KIND.packagedFetch
        ? spelling.cpp
        : undefined;
}
