/**
 * Engine handle property/vector stores, particle column stores, and child
 * pushes (`nativeParticleStore`, `write`, `vectorComponentWrite`, `vectorSet`,
 * `particleColumnWrite`, `childPush`).
 */
import type ts from "typescript";
import { isNullable } from "../compiler/type-facts.js";
import {
    directPropertyPrecision,
    gltfGroupFieldStore,
    lightProperties,
    lightSetter,
    lightSetterCpp,
    lightShadowGeneratorStoreCpp,
    lightVectorAxis,
    lightVectorComponentCpp,
    LOCAL_MATRIX_CLEAR_ONLY,
    materialColorArray,
    materialColorArrayCpp,
    materialRecordField,
    materialSourceStoreCpp,
    meshBoundOverrideCpp,
    meshBoundSide,
    meshRecordField,
    meshRenderOrderStoreCpp,
    receiveShadowsStoreCpp,
    recordNameStoreCpp,
    SCENE_LIGHT_LIST_CLEAR_ONLY,
    sceneLightListClearCpp,
    standardDiffuseTexture,
    storedDiffuseOperand,
} from "../compiler/assignments.js";
import { audioWrite, isAudioNodeType } from "../compiler/audio-surface.js";
import {
    cameraScalarWrite,
    cameraTargetWrite,
    cameraVectorComponentWrite,
    cameraVectorField,
} from "../compiler/camera-setters.js";
import { CAMERA_SCALAR_WRITES } from "../compiler/camera-writes.js";
import { offscreenCanvasSizeStoreCpp } from "../compiler/canvas.js";
import {
    CAMERA_VIEWPORT_LANES,
    cameraViewportLaneRefusal,
    cameraViewportStoreCpp,
} from "../compiler/intrinsics/camera.js";
import { particleSprite2DOriginCpp } from "../compiler/intrinsics/particle.js";
import { ssaoRecordCpp } from "../compiler/intrinsics/ssao-options.js";
import {
    isLibraryNodeHandle,
    LIBRARY_NODE_PARENT,
} from "../compiler/lowered-record-surface.js";
import {
    MESH_PRIMITIVE_FEATURES_REFUSAL,
    MESH_PRIMITIVE_OPTIONS,
    MESH_PRIMITIVE_RECORD_FIELDS,
    meshPrimitiveStateFromValueCpp,
    representedPrimitiveFeatures,
} from "../compiler/mesh-primitive.js";
import {
    setNodeInputScalarCpp,
    setNodeInputTextureCpp,
} from "../compiler/node-input-surface.js";
import {
    NATIVE_NODE_PARTICLES,
    nodeParticleColumnWriteCpp,
} from "../compiler/particle-buffer.js";
import {
    frozenParticleSheetCpp,
    PARTICLE_SHEET_INDICES,
} from "../compiler/particle-sheet.js";
import { setPbrTextureCpp } from "../compiler/pbr-texture-slots.js";
import {
    cameraRecordField,
    fieldLocation,
    fieldValueKind,
    helperStoreCpp,
} from "../compiler/properties.js";
import {
    uiSetTextCpp,
    uiTreeReadCpp,
    WINDOW_DOCUMENT_ENGINE_CPP,
} from "../compiler/ui-operations.js";
import { recordAt } from "../compiler/record-access.js";
import {
    SCENE_IMAGE_PROCESSING_PROPERTIES,
    sceneImageProcessingNumberPlace,
    sceneToneMappingCpp,
    sceneToneMappingEnabledCpp,
} from "../compiler/scene-image-processing.js";
import {
    lowerResizeSurface,
    surfaceMaxPixelRatioStoreCpp,
} from "../compiler/surface-pixel-ratio.js";
import {
    TEXT_LAYER_SCALARS,
    textLayerMemberCpp,
    textLayerPositionCpp,
    textLayerPositionWriteCpp,
    textRenderableTransform,
    textTransformArity,
    textTransformSetCpp,
} from "../compiler/text-surface.js";
import type { Value } from "../compiler/types.js";
import { doubleLiteral, stringLiteral } from "../cpp-literals.js";
import {
    animationGroupMaskCpp,
    CHILD_PUSH,
    includedMeshesDefinition,
    LIGHT_PARENT_KINDS,
    lightParentCpp,
    MESH_DEFORMATIONS,
    meshIdsDefinition,
    meshIdWriteDefinition,
    meshMaterialAssignmentCpp,
    optionalRenderTextureValueCpp,
    PARENT_STORE,
    postProcessParamCpp,
    propertyGroupCurrentTimeCpp,
    rectAreaLightEmissionCpp,
    renderTextureSamplerCpp,
    sceneCameraAssignmentCpp,
    SCREEN_SPACE_TASK,
    SPRITE_LAYER_VIEW,
    taskGateStoreCpp,
    unprocessedAreaLightImageCpp,
    type EngineArgument,
} from "../engine-operations.js";
import {
    fogVolumeSettingField,
    isVolumetricFogHandle,
    volumetricFogSettingField,
} from "./engine-reach-state.js";
import {
    editGizmoDisposePointerCpp,
    POINTER_DRAG_FLAGS,
    pointerDragFlagCpp,
} from "../gizmo-shapes.js";
import {
    loweredNodeRotationWrite,
    loweredRecordWrite,
} from "../lowered-library-operations.js";
import { compositeScalarCpp } from "../lowering/post-process-accessors.js";
import {
    webAudioMemberAssign,
    webAudioMemberRead,
} from "../lowering/web-platform-schema.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import {
    laneWithComponentCpp,
    meshTransformComponentCpp,
    meshTransformSetCpp,
    nodeTransformSetCpp,
    sceneNodeComponentCpp,
    sceneNodeTransformDescriptor,
    sceneNodeVectorCpp,
    splatTransformPlaceCpp,
    SPLAT_TRANSFORM_LANES,
} from "../scene-node-transform-descriptor.js";
import {
    arithmetic,
    clonedNode,
    lightKind,
    numberListArray,
    numberListLanes,
    optionalStored,
    recordBoolean,
    requireEngineCpp,
    spellArgument,
    spellDouble,
    spelledField,
    storedTextureOperandCpp,
    type EngineEmissionOptions,
    type EngineOperand,
    type EngineSpelled,
} from "./emit-engine-args.js";
import {
    ENGINE_MEMBER_DISPATCH,
    isSceneNodeHandle,
    STORE_SPELLING_KIND,
} from "./engine-dispatch.js";
import {
    engineConstantName,
    generationValue,
    possibleValues,
    recordMember,
    unview,
    vectorLanes,
} from "./engine.js";
import {
    materialPluginsAttachCpp,
    pluginListAttachCpp,
} from "./material-plugins.js";
import type {
    IrBinaryOperator,
    IrExpression,
    IrLogicalOperator,
} from "./model.js";
import { refuse } from "./refusal.js";

/** Spells a run-time store on a native node-particle set (`EngineEmission.nativeParticleStore`). */
export function emitEngineNativeParticleStore(
    options: EngineEmissionOptions,
    site: IrExpression,
    value: (operand?: IrExpression) => EngineOperand,
): string | undefined {
    const spelling = options.storeSpellings.get(site);
    if (spelling?.kind === STORE_SPELLING_KIND.particleSheet)
        return frozenParticleSheetCpp(
            spelling,
            spelling.width,
            spelling.height,
            value(spelling.indices).typedArray?.(
                "i32",
                "_spriteSheet.cellIndex",
            ) ?? refuse(site.node, PARTICLE_SHEET_INDICES),
        );
    if (spelling?.kind === STORE_SPELLING_KIND.particle2dOrigin)
        return `${particleSprite2DOriginCpp(
            spelling.request,
            spelling.bridge,
            spelling.axis,
            spellDouble(value(), "originPx"),
        )};`;
    if (spelling?.kind === STORE_SPELLING_KIND.randomOverride) {
        const operand = spelling.restore ? undefined : value();
        return `${NATIVE_NODE_PARTICLES.randomOverrideCpp(
            operand &&
                `bbl::ir::number_callback(${operand.boxed?.() ?? operand.cpp})`,
        )};`;
    }
    return spelling?.kind === STORE_SPELLING_KIND.nativeParticleScalar
        ? `${NATIVE_NODE_PARTICLES.scalarCpp(
              spelling.set,
              spelling.system,
              spelling.name,
              spellDouble(value(), spelling.name),
          )};`
        : undefined;
}

/** Spells a property store on a handle-held object (`EngineEmission.write`). */
export function emitEngineWrite(
    options: EngineEmissionOptions,
    object: EngineOperand,
    name: string,
    value: EngineOperand,
    site: IrExpression,
    operator?: IrBinaryOperator | IrLogicalOperator,
): string | EngineSpelled {
    // What the reach recorded of the store (`storeSpellings`).
    const spelling = options.storeSpellings.get(site);
    const node = site.node;
    const engine = () => requireEngineCpp(options.engine, node);
    // A Web Audio member the records write (`audioWrite`); a
    // compound store reads the member first.
    const audio = object.handle && audioWrite(object.handle, name);
    if (audio) {
        const assign = webAudioMemberAssign(audio.record, name);
        const number = (): string => {
            const spelled = spellDouble(value, name);
            return operator === undefined
                ? spelled
                : `${webAudioMemberRead(audio.record, name)(object.cpp)} ${arithmetic(operator, node)} (${spelled})`;
        };
        if (operator !== undefined && audio.form !== "number")
            return refuse(node, `A Web Audio ${name} is stored whole.`);
        switch (audio.form) {
            case "number":
                return `${assign(object.cpp, number())};`;
            case "boolean":
                return `${assign(object.cpp, recordBoolean(value, name, node))};`;
            case "string": {
                const known = generationValue(value.expression);
                return `${assign(
                    object.cpp,
                    typeof known === "string"
                        ? stringLiteral(known)
                        : (value.text?.() ??
                              refuse(
                                  node,
                                  `A Web Audio ${name} not held as a string.`,
                              )),
                )};`;
            }
            case "audio-buffer":
                return `${assign(
                    object.cpp,
                    spellArgument(
                        { kind: "handle", handle: "audio-buffer" },
                        value,
                        name,
                    ),
                )};`;
            // The function value the source calls once it ends.
            case "ended-handler":
                return `${assign(
                    object.cpp,
                    `bbl::ir::void_callback(${
                        value.boxed?.() ??
                        refuse(node, "An ended handler not held as a value.")
                    })`,
                )};`;
            // An oscillator's or a filter's type: each value the run
            // may store a reached one generation knows, chosen at
            // run time among exactly those.
            case "node-type": {
                // What generation knows the run stores, else what
                // the value's type proves (`OscillatorType`), whose
                // "custom" throws as the platform's setter does.
                const known = possibleValues(value.expression);
                const types: unknown[] = [
                    ...new Set<unknown>(
                        known ??
                            (value.expression.type.isUnion()
                                ? value.expression.type.types
                                : [value.expression.type]
                            ).map((member) =>
                                member.isStringLiteral()
                                    ? member.value
                                    : undefined,
                            ),
                    ),
                ];
                const custom = known === undefined;
                const reached = types.filter(
                    (type): type is string =>
                        isAudioNodeType(type) || (custom && type === "custom"),
                );
                if (
                    reached.length === 0 ||
                    reached.length !== types.length ||
                    (reached.length > 1 && !value.text)
                )
                    return refuse(
                        node,
                        "A Web Audio type other than oscillator or filter types generation knows the run stores is not spelled yet.",
                    );
                const storeOf = (type: string): string =>
                    type === "custom"
                        ? `throw bbl::js::NamedError("InvalidStateError", "A custom oscillator type is set through setPeriodicWave.");`
                        : `${assign(object.cpp, stringLiteral(type))};`;
                const last = reached.at(-1)!;
                return reached.length === 1
                    ? storeOf(last)
                    : `{ const std::string& type = ${value.text!()}; ${reached
                          .slice(0, -1)
                          .map(
                              (type) =>
                                  `if (type == ${stringLiteral(type)}) { ${storeOf(type)} } else`,
                          )
                          .join(" ")} { ${storeOf(last)} } }`;
            }
            default:
                return refuse(
                    node,
                    `A store to the Web Audio member ${name} is not spelled yet.`,
                );
        }
    }
    // A render target's texture's sampler (`renderTextureSamplerCpp`),
    // the texture's target found, and checked, at run time.
    if (object.handle === "texture" && name === ENGINE_MEMBER_DISPATCH.sampler)
        return operator === undefined
            ? renderTextureSamplerCpp(
                  engine(),
                  object.cpp,
                  spellArgument(
                      { kind: "handle", handle: "gpu-sampler" },
                      value,
                      name,
                  ),
              )
            : refuse(node, "A texture's sampler is stored whole.");
    // A camera scalar's write versions the camera on a change.
    const cameraField =
        object.handle === "camera" && CAMERA_SCALAR_WRITES.includes(name)
            ? cameraRecordField(name)
            : undefined;
    if (cameraField) {
        const record = recordAt(`${engine()}.cameras`, object.cpp);
        const spelled = spellDouble(value, name);
        return `${cameraScalarWrite(
            record,
            cameraField,
            operator === undefined
                ? spelled
                : `${record}.${cameraField} ${arithmetic(operator, node)} (${spelled})`,
            true,
        )};`;
    }
    // A text layer's scalar member, the previous value read first
    // for a compound store.
    const layerScalar =
        object.handle === "text-layer"
            ? TEXT_LAYER_SCALARS.get(name)
            : undefined;
    if (layerScalar) {
        const member = textLayerMemberCpp(object.cpp, name);
        if (layerScalar === "boolean")
            return operator === undefined
                ? `${member} = ${recordBoolean(value, name, node)};`
                : refuse(node, `A text layer's ${name} is stored whole.`);
        const number = spellDouble(value, name);
        return operator === undefined
            ? `${member} = ${number};`
            : `{ const double text_previous = ${member}; ${member} = text_previous ${arithmetic(operator, node)} (${number}); }`;
    }
    // A compound store to a number record field: its previous value
    // read where it is, then stored again.
    if (operator !== undefined) {
        const location =
            object.handle &&
            fieldLocation(object.handle, name, object.cpp, engine());
        return location &&
            object.handle &&
            fieldValueKind(object.handle, name) === "number"
            ? `${location} = ${location} ${arithmetic(operator, node)} (${spellDouble(value, name)});`
            : refuse(
                  node,
                  "A compound store to an engine property is not spelled yet.",
              );
    }
    // A texture's UV transform property, on its own record.
    if (
        object.handle === "texture" &&
        spelling?.kind === STORE_SPELLING_KIND.textureUv
    )
        return `bbl::ir::texture_uv_record(${object.cpp}).${spelling.record} = ${
            spelling.known === undefined
                ? spellDouble(value, name)
                : String(spelling.known)
        };`;
    // A material's plugin list, which the reach folded, the members
    // the run calls on its plugins read off the list it stores.
    if (
        object.handle === "material" &&
        name === ENGINE_MEMBER_DISPATCH.plugins &&
        spelling?.kind === STORE_SPELLING_KIND.materialPlugins
    )
        return spelling.signature < 0
            ? `throw std::runtime_error("Runtime-generated MaterialPlugin WGSL is not supported natively.");`
            : spelling.members.length === 0
              ? materialPluginsAttachCpp(
                    engine(),
                    object.cpp,
                    spelling.signature,
                )
              : `[&](const bbl::ir::Value& plugin_list) { ${pluginListAttachCpp(
                    engine(),
                    object.cpp,
                    spelling.signature,
                    spelling.members,
                    "plugin_list",
                )} }(${value.boxed?.() ?? refuse(node, "A plugin list is not held as a value here.")});`;
    // `Mesh.id` and a light's `includedOnlyMeshIds`, joined at the
    // store (`meshIdsDefinition`; the engine reach refuses an id
    // written after a set resolved).
    if (object.handle === "mesh" && name === ENGINE_MEMBER_DISPATCH.id) {
        const table = options.native.define("bbl_mesh_ids", meshIdsDefinition);
        const write = options.native.define("bbl_write_mesh_id", (each) =>
            meshIdWriteDefinition(each, table),
        );
        return `${write}(${object.cpp}, ${value.text?.() ?? refuse(node, "A mesh's id is a string here.")});`;
    }
    if (
        object.handle === "light" &&
        name === ENGINE_MEMBER_DISPATCH.includedOnlyMeshIds
    ) {
        const table = options.native.define("bbl_mesh_ids", meshIdsDefinition);
        const resolve = options.native.define("bbl_included_meshes", (each) =>
            includedMeshesDefinition(each, table),
        );
        return `${recordAt(`${engine()}.lights`, object.cpp)}.included_meshes = ${resolve}(${value.boxed?.() ?? value.cpp});`;
    }
    if (object.handle === "camera" && name === ENGINE_MEMBER_DISPATCH.target)
        return cameraTargetWrite(
            recordAt(`${engine()}.cameras`, object.cpp),
            spellArgument({ kind: "vec3", precision: "double" }, value, name),
        );
    if (spelling?.kind === STORE_SPELLING_KIND.ssrSetting)
        return `${recordAt(`${engine()}.frame_tasks`, object.cpp)}.${spelling.field} = ${
            spelling.value === "boolean"
                ? recordBoolean(value, name, node)
                : spellDouble(value, name)
        };`;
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
        const target = `${recordAt(`${engine()}.volumetric_fogs`, object.cpp)}.${vfSetting.field}`;
        if (vfSetting.value === "color3") {
            return `${target} = ${spellArgument({ kind: "color3" }, value, name)};`;
        }
        return `${target} = ${
            vfSetting.value === "boolean"
                ? recordBoolean(value, name, node)
                : spellDouble(value, name)
        };`;
    }
    const fvSetting =
        spelling?.kind === STORE_SPELLING_KIND.fogVolumeSetting
            ? spelling
            : object.handle === "fog-volume"
              ? fogVolumeSettingField(undefined, object.expression.type, name)
              : undefined;
    if (fvSetting) {
        const target = `${recordAt(`${engine()}.fog_volumes`, object.cpp)}.${fvSetting.field}`;
        if (fvSetting.value === "color3") {
            return `${target} = ${spellArgument({ kind: "color3" }, value, name)};`;
        }
        if (fvSetting.value === "vec3") {
            return `${target} = ${spellArgument({ kind: "vec3", precision: "float" }, value, name)};`;
        }
        if (fvSetting.value === "string") {
            return `${target} = ${value.text?.() ?? `bbl::ir::to_string(${value.cpp})`};`;
        }
        if (fvSetting.value === "distance-fade") {
            return `bbl::set_fog_volume_distance_fade(${engine()}, ${object.cpp}, ${value.cpp});`;
        }
        return `${target} = ${
            fvSetting.value === "boolean"
                ? recordBoolean(value, name, node)
                : spellDouble(value, name)
        };`;
    }
    if (object.handle === "linear-scene-tasks" && name === "source") {
        return `${object.cpp}->source = ${value.cpp};`;
    }
    if (object.handle === "light-cookie" && name === "color") {
        return `${recordAt(`${engine()}.light_cookies`, object.cpp)}.color = ${spellArgument({ kind: "color3" }, value, name)};`;
    }
    if (!spelling && object.handle === "task") {
        const ssField: Record<string, string> = {
            resetVersion: "reset_version",
            intensity: "intensity",
            rayLength: "ray_length",
            rayCount: "ray_count",
            stepCount: "step_count",
        };
        const ssf = ssField[name];
        if (ssf) {
            return `${recordAt(`${engine()}.frame_tasks`, object.cpp)}.screen_space.${ssf} = ${spellDouble(value, name)};`;
        }
        if (options.realm && name === "kernel") {
            return `{ static_cast<void>(${object.cpp}); static_cast<void>(${spellDouble(value, name)}); throw std::runtime_error("Runtime bloom kernel changes require dynamic blur shader recompilation."); }`;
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
            if (field) return `${rec}.${field} = ${spellDouble(value, name)};`;
            if (name === "drift") {
                return `${rec}.drift = ${spellArgument({ kind: "vec3", precision: "double" }, value, name)};`;
            }
        }
    }
    // An SSAO record's setting, or a task's normal input: none, an
    // attachment, or a choice only run time makes.
    if (spelling?.kind === STORE_SPELLING_KIND.ssaoSetting) {
        const { field } = spelling;
        const spelled =
            field.kind === "boolean"
                ? (value.asBoolean?.() ??
                  refuse(node, `SSAO ${name} is a boolean here.`))
                : field.kind === "number"
                  ? spellDouble(value, name)
                  : (value.text?.() ??
                    refuse(node, `SSAO ${name} is a string here.`));
        return `${ssaoRecordCpp(spelling.record, engine(), object.cpp)}.${field.native} = ${spelled};`;
    }
    if (spelling?.kind === STORE_SPELLING_KIND.ssaoNormal) {
        const input =
            spelling.input === "none"
                ? "std::nullopt"
                : spelling.input === "attachment"
                  ? (value.renderTexture?.() ??
                    refuse(
                        node,
                        "An SSAO normal input the engine reach did not find a task's attachment.",
                    ))
                  : optionalRenderTextureValueCpp(
                        value.boxed?.() ??
                            refuse(
                                node,
                                "An SSAO normal input not held as a value.",
                            ),
                    );
        return `${ssaoRecordCpp("task", engine(), object.cpp)}.normal = ${input};`;
    }
    // A plain post-process effect's settable option, into the
    // parameter slot the engine reach resolved.
    if (object.handle === "scene" && name === "_resize") {
        const valCpp =
            value.boxed?.() ??
            refuse(node, "A scene._resize callback must be held as a value.");
        return `bbl::set_scene_resize_callback(${object.cpp}, [&]() { const bbl::ir::Value cb = ${valCpp}; return bbl::ir::is_nullish(cb) ? bbl::js::Callback<void()>{} : bbl::ir::void_callback(cb); }());`;
    }
    if (
        object.handle === "task" &&
        spelling?.kind === STORE_SPELLING_KIND.postProcessParam
    )
        return `${postProcessParamCpp(engine(), object.cpp, spelling.slot)} = ${spellDouble(value, name)};`;
    if (
        object.handle === "task" &&
        spelling?.kind === STORE_SPELLING_KIND.compositeScalar
    )
        return `${compositeScalarCpp(spelling.compositeIndex, name, engine(), object.cpp, spellDouble(value, name))};`;
    if (
        object.handle === "task" &&
        spelling?.kind === STORE_SPELLING_KIND.screenSpaceSetting
    )
        return SCREEN_SPACE_TASK.settingCpp(
            engine(),
            object.cpp,
            spelling.field,
            spelling.value === "boolean"
                ? recordBoolean(value, name, node)
                : spellDouble(value, name),
        );
    // A Standard material's diffuse texture, through the setter of
    // its storage the engine reach prepared: the IR holds a texture
    // as a `bbl::StoredTexture`, and the reach prepares only the file
    // one, which it holds.
    if (
        object.handle === "material" &&
        name === ENGINE_MEMBER_DISPATCH.diffuseTexture
    ) {
        const storage =
            spelling?.kind === STORE_SPELLING_KIND.diffuseTexture
                ? spelling.storage
                : undefined;
        if (storage !== "file" && storage !== "pixels" && storage !== "stored")
            return refuse(
                node,
                "A diffuse texture the engine reach did not prepare.",
            );
        return `bbl::${standardDiffuseTexture(storage).setter}(${engine()}, ${object.cpp}, ${storedDiffuseOperand(storage, storedTextureOperandCpp(value))});`;
    }
    // A PBR texture slot the engine reach recorded, filled through
    // its setter.
    if (object.handle === "material") {
        if (name === "alphaBlend") {
            return `bbl::set_pbr_alpha_blend(${engine()}, ${object.cpp}, ${recordBoolean(value, name, node)});`;
        }
        if (spelling?.kind === STORE_SPELLING_KIND.pbrTexture) {
            const set = (material: string): string =>
                setPbrTextureCpp(
                    engine(),
                    material,
                    spelling.slot,
                    spelling.clear
                        ? "bbl::StoredTexture{}"
                        : storedTextureOperandCpp(value),
                );
            // Through its PBR view: a Standard record ignores the
            // prop, as upstream; the material evaluates first.
            return spelling.view
                ? `[&](const bbl::MaterialHandle material) { if (!${recordAt(`${engine()}.materials`, "material")}.standard_material) ${set("material")} }(${object.cpp});`
                : set(object.cpp);
        }
    }
    // A mesh's receiveShadows lane,
    // by whether the reach found the mesh's scene profile.
    if (
        object.handle === "mesh" &&
        name === ENGINE_MEMBER_DISPATCH.receiveShadows
    ) {
        if (spelling?.kind !== STORE_SPELLING_KIND.receiveShadows)
            return refuse(
                node,
                "A mesh's receiveShadows the engine reach did not record.",
            );
        const known = generationValue(value.expression);
        return (
            receiveShadowsStoreCpp(
                recordAt(`${engine()}.meshes`, object.cpp),
                typeof known === "boolean" ? known : undefined,
                spelling.profiled,
                value.asBoolean?.() ??
                    refuse(
                        node,
                        "A receiveShadows value not held as a boolean is not spelled yet.",
                    ),
            ) ?? ""
        );
    }
    // A glTF group's field through its writer (the reach refuses a
    // property group's).
    const groupField =
        object.handle === "animation-group"
            ? gltfGroupFieldStore(name)
            : undefined;
    if (groupField)
        return `${groupField.cpp(
            engine(),
            object.cpp,
            groupField.value === "number"
                ? spellDouble(value, name)
                : (value.asBoolean?.() ??
                      refuse(
                          node,
                          `A ${name} value not held as a boolean is not spelled yet.`,
                      )),
        )};`;
    // A handle the native place holds, of the kind it fixes.
    if (object.handle === "scene" && name === ENGINE_MEMBER_DISPATCH.camera)
        return sceneCameraAssignmentCpp(
            object.cpp,
            spellArgument(
                { kind: "handle", handle: "camera" },
                value,
                "scene.camera",
            ),
        );
    // A light's name, which no read names: evaluated and kept
    // nowhere.
    if (object.handle === "light" && name === ENGINE_MEMBER_DISPATCH.name)
        return `static_cast<void>(${value.cpp});`;
    // A glTF group's mask, which generation folded (`storeSpellings`).
    if (
        object.handle === "animation-group" &&
        name === ENGINE_MEMBER_DISPATCH.mask
    ) {
        return spelling?.kind === STORE_SPELLING_KIND.animationGroupMask
            ? animationGroupMaskCpp(
                  engine(),
                  object.cpp,
                  spelling.names,
                  spelling.include,
              )
            : refuse(
                  node,
                  "A group mask other than one createAnimationGroupMask makes at the store is not spelled yet.",
              );
    }
    // A property group's time, the field its manager's next tick reads.
    if (
        object.handle === "property-animation-group" &&
        name === ENGINE_MEMBER_DISPATCH.currentTime &&
        operator === undefined
    )
        return propertyGroupCurrentTimeCpp(
            object.cpp,
            spellDouble(value, name),
        );
    // A rect area light's emission: the image the reach processed
    // (`storeSpellings`), null, or another texture, unprocessed.
    if (
        object.handle === "light" &&
        name === ENGINE_MEMBER_DISPATCH.emissionTexture
    ) {
        return rectAreaLightEmissionCpp(
            engine(),
            object.cpp,
            spelling?.kind === STORE_SPELLING_KIND.areaLightEmission
                ? value.cpp
                : generationValue(value.expression) === null
                  ? undefined
                  : value.handle === "texture"
                    ? unprocessedAreaLightImageCpp(value.cpp)
                    : refuse(
                          node,
                          "A rect area light's emission other than a processed image, a texture or null is not spelled.",
                      ),
        );
    }
    // A mesh's deformation, which the reach recorded on its scene
    // mesh profile in run order (`MESH_DEFORMATIONS`).
    const deformation =
        object.handle === "mesh"
            ? MESH_DEFORMATIONS.find((each) => each.property === name)
            : undefined;
    if (deformation)
        return deformation.attach(
            engine(),
            object.cpp,
            spellArgument(
                { kind: "handle", handle: deformation.value },
                value,
                name,
            ),
        );
    // A light's parent, a scene node or null (the reach reached
    // `LIGHT_PARENT_FEATURE`): a scene node handle is one of the
    // kinds it takes (`bbl::SceneNodeHandle`).
    if (object.handle === "light" && name === ENGINE_MEMBER_DISPATCH.parent)
        return lightParentCpp(
            engine(),
            object.cpp,
            generationValue(value.expression) === null
                ? undefined
                : value.handle &&
                    (LIGHT_PARENT_KINDS.includes(value.handle) ||
                        value.handle === "scene-node")
                  ? value.cpp
                  : refuse(
                        node,
                        "A light's parent other than a mesh, a transform node, an imported root or null is not spelled.",
                    ),
        );
    // A mesh's, transform node's, or scene node's parent (`PARENT_STORE`),
    // or a mesh's dynamic parent / IWorldMatrixProvider (`set_mesh_parent_value`).
    if (
        PARENT_STORE.isChild(object.handle) &&
        name === ENGINE_MEMBER_DISPATCH.parent &&
        operator === undefined
    ) {
        const isNull = generationValue(value.expression) === null;
        const row = PARENT_STORE.row(
            object.handle,
            isNull ? null : value.handle,
        );
        if (row)
            return PARENT_STORE.cpp(
                row,
                engine(),
                object.cpp,
                isNull ? undefined : value.cpp,
            );
        if (object.handle === "mesh" && value.boxed)
            return `bbl::ir::set_mesh_parent_value(${engine()}, ${object.cpp}, ${value.boxed()});`;
        return refuse(node, PARENT_STORE.refusal(object.handle));
    }
    // A mesh's or a splat cloud's name, its record's.
    if (
        (object.handle === "mesh" || object.handle === "splat-mesh") &&
        name === ENGINE_MEMBER_DISPATCH.name
    )
        return recordNameStoreCpp(
            engine(),
            object.handle === "mesh" ? "meshes" : "splat_meshes",
            object.cpp,
            value.text?.() ??
                refuse(node, "A name not held as a string is not spelled yet."),
        );
    // A mesh's material, or one a recursive walk stores on a
    // scene node only where it is a mesh (`walked-mesh-material`).
    const walked =
        object.handle === "scene-node" &&
        spelling?.kind === STORE_SPELLING_KIND.walkedMeshMaterial;
    if (
        (object.handle === "mesh" || walked) &&
        name === ENGINE_MEMBER_DISPATCH.material
    )
        return meshMaterialAssignmentCpp(
            engine(),
            walked ? `bbl::ir::scene_node_mesh(${object.cpp})` : object.cpp,
            spellArgument(
                { kind: "handle", handle: "material" },
                value,
                "mesh.material",
            ),
        );
    // A texture2d node input's texture (the reach checked the store).
    if (
        object.handle === "node-input" &&
        name === ENGINE_MEMBER_DISPATCH.texture
    )
        return `${setNodeInputTextureCpp(
            object.cpp,
            spellArgument(
                { kind: "handle", handle: "texture" },
                value,
                "a node input's texture",
            ),
        )};`;
    // A scalar node input's value, the uniform the run writes.
    if (object.handle === "node-input" && name === ENGINE_MEMBER_DISPATCH.value)
        return `${setNodeInputScalarCpp(
            object.cpp,
            value.asNumber?.() ??
                refuse(node, "A node input's value is a number here."),
        )};`;
    // The pin's `NormalizedViewport`, its lanes fractions generation
    // knows:
    // a lane a parameter holds, read at run time, every fraction its
    // call sites pass inside.
    if (
        object.handle === "camera" &&
        name === ENGINE_MEMBER_DISPATCH.viewport
    ) {
        const known = generationValue(value.expression);
        const lanes = CAMERA_VIEWPORT_LANES.map((lane) => {
            const fraction = recordMember(known, lane);
            const field =
                typeof fraction === "number" ? undefined : value.field?.(lane);
            const fractions =
                typeof fraction === "number"
                    ? [fraction]
                    : field && possibleValues(field.expression);
            if (!fractions?.length)
                return refuse(
                    node,
                    cameraViewportLaneRefusal(lane, undefined) ??
                        `A camera viewport requires a numeric '${lane}'.`,
                );
            for (const each of fractions) {
                const refusal = cameraViewportLaneRefusal(
                    lane,
                    typeof each === "number" ? each : undefined,
                );
                if (refusal) refuse(node, refusal);
            }
            const [first] = fractions;
            return fractions.length === 1 && typeof first === "number"
                ? doubleLiteral(first)
                : (field?.asNumber?.() ??
                      refuse(
                          node,
                          `A camera viewport '${lane}' is not held as a number here.`,
                      ));
        });
        return cameraViewportStoreCpp(
            recordAt(`${engine()}.cameras`, object.cpp),
            lanes,
        );
    }
    if (
        object.handle === "light" &&
        name === ENGINE_MEMBER_DISPATCH.shadowGenerator
    )
        return lightShadowGeneratorStoreCpp(
            engine(),
            object.cpp,
            spellArgument(
                { kind: "handle", handle: "shadow-generator" },
                value,
                "light.shadowGenerator",
            ),
        );
    if (object.handle === "light") {
        const kind = lightKind(object.expression);
        const light: Value | undefined = kind && {
            kind: "light",
            cpp: object.cpp,
            lightKind: kind,
        };
        // An accessor the pin installs (a spot's `angle`): its setter.
        const setter = light && lightSetter(light, name, "scalar");
        if (setter)
            return lightSetterCpp(
                setter,
                engine(),
                object.cpp,
                spellDouble(value, name),
            );
        const assignment = kind && lightProperties[kind][name];
        if (assignment) {
            const place = `${recordAt(`${engine()}.${assignment.collection}`, object.cpp)}.${assignment.nativeProperty}`;
            return `${place} = ${spellArgument(
                assignment.valueKind === "color3"
                    ? { kind: "color3" }
                    : {
                          kind: "number",
                          precision: directPropertyPrecision(assignment),
                      },
                value,
                name,
            )};`;
        }
    }
    const colorArray =
        object.handle === "material" ? materialColorArray(name) : undefined;
    if (colorArray)
        return materialColorArrayCpp(
            colorArray,
            engine(),
            object.cpp,
            numberListArray(value, colorArray.channels, name),
        );
    // A material family's boolean, colour or number record field
    // (`materialRecordField`; the engine reach checked the family).
    const recordField =
        object.handle === "material" ? materialRecordField(name) : undefined;
    if (recordField) {
        const record = recordAt(
            `${engine()}.${recordField.collection}`,
            object.cpp,
        );
        // A field pair: one store per lane, at the field's width.
        if (typeof recordField.field !== "string") {
            const float = recordField.precision === "float";
            const lanes = numberListLanes(
                value,
                recordField.field.length,
                name,
            );
            return recordField.field
                .map(
                    (field, index) =>
                        `${record}.${field} = ${float ? `static_cast<float>(${lanes[index]!})` : lanes[index]!};`,
                )
                .join(" ");
        }
        if (recordField.value === "number") {
            const number = spellDouble(value, name);
            if (recordField.source)
                return materialSourceStoreCpp(
                    record,
                    recordField.field,
                    recordField.source,
                    number,
                );
            return `${record}.${recordField.field} = ${recordField.precision === "float" ? `static_cast<float>(${number})` : number};`;
        }
        if (recordField.value === "string") {
            const text =
                value.text?.() ??
                refuse(node, `${name} expects a string value here.`);
            return `${record}.${recordField.field} = ${text};`;
        }
        const spelled =
            recordField.value === "color3"
                ? spellArgument({ kind: "color3" }, value, name)
                : recordBoolean(value, name, node);
        return `${record}.${recordField.field} = ${recordField.invert ? `!(${spelled})` : spelled};`;
    }
    // A mesh's boolean record field (`meshRecordField`; its
    // feature the engine reach's).
    // An application realm's surface cap: stored, its surface
    // resized by the realm's installed resize.
    if (
        object.handle === "engine" &&
        name === ENGINE_MEMBER_DISPATCH.maxDevicePixelRatio
    ) {
        if (!options.realm)
            return refuse(
                node,
                "An engine's maxDevicePixelRatio is stored in an application realm, whose DOM canvas it sizes.",
            );
        if (operator !== undefined)
            return refuse(node, "maxDevicePixelRatio takes a plain store.");
        return `${surfaceMaxPixelRatioStoreCpp(
            object.cpp,
            spellDouble(value, name),
            options.native.define("native_resize_surface", lowerResizeSurface),
        )};`;
    }
    // A mesh's private primitive state: each value a conditional's arms may store one the
    // native state represents (`MESH_PRIMITIVE_OPTIONS`), read at run
    // time.
    const primitiveField =
        object.handle === "mesh" &&
        Object.hasOwn(MESH_PRIMITIVE_RECORD_FIELDS, name)
            ? MESH_PRIMITIVE_RECORD_FIELDS[name]
            : undefined;
    if (primitiveField) {
        if (operator !== undefined)
            return refuse(node, `Mesh.${name} takes a plain store.`);
        const arms = (expression: IrExpression): IrExpression[] => {
            const read = unview(expression);
            return read.kind === "conditional"
                ? [...arms(read.then), ...arms(read.otherwise)]
                : [read];
        };
        const known = arms(value.expression).map(generationValue);
        if (
            name === "_primitiveFeatures" &&
            !known.every(representedPrimitiveFeatures)
        )
            return refuse(node, MESH_PRIMITIVE_FEATURES_REFUSAL);
        if (
            name === "_primitive" &&
            !known.every(
                (state) =>
                    state === undefined ||
                    (typeof state === "object" &&
                        state !== null &&
                        !Array.isArray(state) &&
                        Object.entries(state).every(
                            ([key, option]) =>
                                Object.hasOwn(MESH_PRIMITIVE_OPTIONS, key) &&
                                typeof option === "string" &&
                                Object.hasOwn(
                                    MESH_PRIMITIVE_OPTIONS[key]!.table,
                                    option,
                                ),
                        )),
            )
        )
            return refuse(
                node,
                "Mesh primitive state requires a literal partial of represented fields or undefined.",
            );
        const boxed =
            value.boxed?.() ??
            refuse(node, `Mesh.${name} is held as a value here.`);
        return `${recordAt(`${engine()}.meshes`, object.cpp)}.${primitiveField} = ${
            name === "_primitive"
                ? meshPrimitiveStateFromValueCpp(boxed)
                : `bbl::ir::nullish_number(${boxed})`
        };`;
    }
    const meshField =
        object.handle === "mesh" ? meshRecordField(name) : undefined;
    if (meshField) {
        // `undefined` stored where the field takes it: none.
        const stored = meshField.optional
            ? (optionalStored(value, "mesh", name, node, () =>
                  recordBoolean(value, name, node),
              ) ?? "std::nullopt")
            : recordBoolean(value, name, node);
        return `${recordAt(`${engine()}.meshes`, object.cpp)}.${meshField.field} = ${stored};`;
    }
    // A mesh's bound override: the pin keeps the array it is given.
    // A fresh array literal or a value generation knows unchanged
    // reads the same as the record's copy; another array is read
    // live (`meshBoundOverrideCpp`).
    const side = object.handle === "mesh" ? meshBoundSide(name) : undefined;
    if (side) {
        if (
            unview(value.expression).kind !== "array" &&
            !vectorLanes(generationValue(value.expression))
        ) {
            const array =
                value.boxed?.() ??
                refuse(
                    node,
                    `A mesh's ${name} held other than as an array is not spelled yet.`,
                );
            return meshBoundOverrideCpp(
                engine(),
                object.cpp,
                side,
                `[array = ${array}]() { const auto lanes = bbl::ir::tuple_numbers(array, 3); return bbl::Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]), static_cast<float>(lanes[2])}; }`,
            );
        }
        return meshBoundOverrideCpp(
            engine(),
            object.cpp,
            side,
            spellArgument({ kind: "vec3", precision: "float" }, value, name),
        );
    }
    // A mesh's render order (`meshRenderOrderStoreCpp`):
    // `undefined` stored is none.
    if (
        object.handle === "mesh" &&
        name === ENGINE_MEMBER_DISPATCH.renderOrder
    ) {
        if (
            generationValue(value.expression) !== undefined &&
            isNullable(value.expression.type)
        ) {
            const valCpp = value.boxed ? value.boxed() : value.cpp;
            return `[&](const bbl::ir::Value& v) { auto& m = ${recordAt(`${engine()}.meshes`, object.cpp)}; if (bbl::ir::is_nullish(v)) { m.has_render_order = false; m.render_order = 0.0; } else { m.has_render_order = true; m.render_order = bbl::ir::to_number(v); } }(${valCpp});`;
        }
        const order = optionalStored(value, "mesh", name, node, () =>
            spellDouble(value, name),
        );
        return meshRenderOrderStoreCpp(
            recordAt(`${engine()}.meshes`, object.cpp),
            order ?? "0.0",
            String(order !== undefined),
        ).join(" ");
    }
    if (object.handle === "mesh" && name === "renderOnTop") {
        return `${recordAt(`${engine()}.meshes`, object.cpp)}.render_on_top = ${recordBoolean(value, name, node)};`;
    }
    if (object.handle === "task" && (name === "dispose" || name === "record")) {
        const field =
            name === "dispose" ? "dispose_override" : "record_override";
        const valCpp = value.boxed ? value.boxed() : value.cpp;
        return `${recordAt(`${engine()}.frame_tasks`, object.cpp)}.${field} = bbl::ir::void_callback(${valCpp});`;
    }
    if (object.handle === "task" && name === "scissor") {
        const valCpp = value.boxed ? value.boxed() : value.cpp;
        return `[&](const bbl::ir::Value& v) { auto& t = ${recordAt(`${engine()}.frame_tasks`, object.cpp)}; if (bbl::ir::is_nullish(v)) { t.effect_scissor = std::nullopt; } else { bbl::ir::PropertyCache c1, c2, c3, c4; bbl::NormalizedViewport vp{}; vp.x = bbl::ir::to_number(bbl::ir::get(v, "x", c1)); vp.y = bbl::ir::to_number(bbl::ir::get(v, "y", c2)); vp.width = bbl::ir::to_number(bbl::ir::get(v, "width", c3)); vp.height = bbl::ir::to_number(bbl::ir::get(v, "height", c4)); t.effect_scissor = vp; } }(${valCpp});`;
    }
    if (object.handle === "gpu-texture" && name === "destroy") {
        return `static_cast<void>(${value.cpp});`;
    }
    // A field its helper answers itself (`helperStoreCpp`).
    const helperStore = object.handle && helperStoreCpp(object.handle, name);
    if (helperStore?.value === "boolean")
        return helperStore.cpp(
            object.cpp,
            engine(),
            recordBoolean(value, name, node),
        );
    if (helperStore?.value === "string")
        return helperStore.cpp(
            object.cpp,
            engine(),
            value.text?.() ?? refuse(node, `${name} takes a string here.`),
        );
    // A native callback (a compute task's `dispose`): the function value.
    if (
        helperStore?.dataType?.kind === "function" &&
        helperStore.dataType.parameters.length === 0
    )
        return helperStore.cpp(
            object.cpp,
            engine(),
            `bbl::ir::void_callback(${value.boxed?.() ?? refuse(node, `${name} takes a function held as a value here.`)})`,
        );
    // A task's optional gate (`taskGateStoreCpp`): `undefined`
    // stored is none.
    if (
        object.handle === "task" &&
        name === ENGINE_MEMBER_DISPATCH.executionEnabled
    )
        return taskGateStoreCpp(
            engine(),
            object.cpp,
            "execution",
            optionalStored(
                value,
                "task",
                name,
                node,
                () =>
                    `std::optional<bool>(${recordBoolean(value, name, node)})`,
            ) ?? "std::nullopt",
        );
    if (object.handle === "task" && name === ENGINE_MEMBER_DISPATCH.enabled)
        return taskGateStoreCpp(
            engine(),
            object.cpp,
            "render",
            recordBoolean(value, name, node),
        );
    // A lowered library node's parent (`LIBRARY_NODE_PARENT`): a
    // mesh, or null.
    if (
        object.handle &&
        name === ENGINE_MEMBER_DISPATCH.parent &&
        isLibraryNodeHandle(object.handle)
    ) {
        const parent = spelledField(value, name);
        return LIBRARY_NODE_PARENT.cpp(
            object.cpp,
            generationValue(value.expression) === null
                ? null
                : {
                      engine: engine(),
                      mesh:
                          value.handle === "mesh"
                              ? value.cpp
                              : (parent.asHandle?.("mesh") ??
                                refuse(
                                    node,
                                    "A library node's parent is a mesh natively.",
                                )),
                  },
        );
    }
    // An OffscreenCanvas's size (`offscreenCanvasSizeStoreCpp`).
    if (
        object.handle === "offscreen-canvas" &&
        (name === ENGINE_MEMBER_DISPATCH.width ||
            name === ENGINE_MEMBER_DISPATCH.height)
    )
        return offscreenCanvasSizeStoreCpp(
            object.cpp,
            name,
            spellDouble(value, name),
        );
    // A pointer drag's writable flag, and an edit gizmo part's
    // pointer disposal, which the program replaces with a function.
    if (
        object.handle === "pointer-drag" &&
        POINTER_DRAG_FLAGS.get(name)?.writable
    )
        return `${pointerDragFlagCpp(engine(), object.cpp, name)} = ${recordBoolean(value, name, node)};`;
    if (
        (object.handle === "axis-drag-gizmo" ||
            object.handle === "plane-drag-gizmo") &&
        name === "_disposePointer"
    )
        return `${editGizmoDisposePointerCpp(engine(), object.cpp)} = [callback = bbl::ir::void_callback(${value.boxed?.() ?? refuse(node, "An edit gizmo's _disposePointer is held as a function value here.")})]() { callback(); };`;
    // Clearing a node clone's raw local matrix: native holds none,
    // a no-op.
    if (
        object.handle === "scene-node" &&
        name === "_localMatrix" &&
        clonedNode(object.expression)
    )
        return generationValue(value.expression) === undefined
            ? "static_cast<void>(0);"
            : refuse(node, LOCAL_MATRIX_CLEAR_ONLY);
    // A lowered library record's member, by its record model.
    const libraryStore =
        object.handle &&
        loweredRecordWrite(
            object.handle,
            object.cpp,
            name,
            spelledField(value, name),
        );
    if (libraryStore) return libraryStore;
    if (object.handle === "material" && name === "_shadowCasterMaterial") {
        const casterCpp =
            value.handle === "material"
                ? value.cpp
                : `bbl::ir::is_nullish(${value.boxed ? value.boxed() : value.cpp}) ? bbl::MaterialHandle{} : bbl::ir::unbox_engine<bbl::MaterialHandle>(${value.boxed ? value.boxed() : value.cpp}, "a material")`;
        return `bbl::set_shadow_caster_material(${engine()}, ${object.cpp}, ${casterCpp});`;
    }
    if (object.handle === "message-port" && name === "onmessage") {
        const valCpp = value.boxed ? value.boxed() : value.cpp;
        return `bbl::ir::set_message_port_onmessage(${object.cpp}, ${valCpp});`;
    }
    if (object.handle === "message-port" && name === "onmessageerror") {
        const valCpp = value.boxed ? value.boxed() : value.cpp;
        return `static_cast<void>(${valCpp});`;
    }
    if (object.handle === "clustered-light") {
        if (name === "intensity" || name === "range" || name === "angle") {
            const num = spellDouble(value, name);
            return `bbl::clustered_light_at(${engine()}, ${object.cpp}).${name} = ${num};`;
        }
        if (name === "position" || name === "diffuse" || name === "direction") {
            const vec = spellArgument(
                { kind: "vec3", precision: "double" },
                value,
                name,
            );
            return `{ const auto v = ${vec}; bbl::clustered_light_at(${engine()}, ${object.cpp}).${name} = bbl::js::Tuple<3>{v.x, v.y, v.z}; }`;
        }
    }
    const location =
        object.handle &&
        fieldLocation(object.handle, name, object.cpp, engine());
    const valueKind = object.handle && fieldValueKind(object.handle, name);
    const parameter: EngineArgument | undefined =
        valueKind === "number"
            ? { kind: "number", precision: "double" }
            : valueKind === "color3"
              ? { kind: "color3" }
              : valueKind === "color4"
                ? { kind: "color4" }
                : undefined;
    if (!location || !parameter)
        return refuse(
            node,
            `A store to the engine property ${name} of a ${object.handle ?? "value"} is not spelled yet.`,
        );
    return `${location} = ${spellArgument(parameter, value, name)};`;
}

/** Spells `object.<vector>.<component> = value` (`EngineEmission.vectorComponentWrite`). */
export function emitEngineVectorComponentWrite(
    options: EngineEmissionOptions,
    object: EngineOperand,
    vector: string,
    component: string,
    value: EngineOperand,
    site: IrExpression,
    operator?: IrBinaryOperator | IrLogicalOperator,
): readonly string[] {
    const node = site.node;
    const engine = () => requireEngineCpp(options.engine, node);
    // A tracked material's PBR layer field, its record's float,
    // which the material's UBO writer reads.
    const layer = options.storeSpellings.get(site);
    if (
        object.handle === "material" &&
        layer?.kind === STORE_SPELLING_KIND.trackedLayerField
    ) {
        if (operator !== undefined)
            return refuse(
                node,
                "A compound store to a PBR layer field is not spelled yet.",
            );
        return [
            `${recordAt(`${engine()}.materials`, object.cpp)}.${layer.field} = static_cast<float>(${spellDouble(value, component)});`,
        ];
    }
    // A sprite layer's view field (`SPRITE_LAYER_VIEW`): its zoom or
    // rotation, or a lane of its `positionPx`.
    const viewField =
        object.handle !== "sprite-layer"
            ? undefined
            : vector === ENGINE_MEMBER_DISPATCH.view &&
                SPRITE_LAYER_VIEW.scalars.includes(component)
              ? component
              : vector === "view.positionPx"
                ? SPRITE_LAYER_VIEW.positionLanes[Number(component)]
                : undefined;
    if (viewField) {
        if (operator !== undefined)
            return refuse(
                node,
                "A compound store to a sprite layer's view is not spelled yet.",
            );
        return [
            SPRITE_LAYER_VIEW.writeCpp(
                engine(),
                object.cpp,
                viewField,
                spellDouble(value, component),
            ),
        ];
    }
    if (
        object.handle === "clustered-light" &&
        (vector === "position" ||
            vector === "diffuse" ||
            vector === "direction") &&
        (component === "0" || component === "1" || component === "2")
    ) {
        const num = spellDouble(value, component);
        const ref = `bbl::clustered_light_at(${engine()}, ${object.cpp}).${vector}[${component}]`;
        return [
            operator === undefined
                ? `${ref} = ${num};`
                : `${ref} = ${ref} ${arithmetic(operator, node)} (${num});`,
        ];
    }
    // A text layer's position lane, the previous value read first
    // for a compound store.
    if (
        object.handle === "text-layer" &&
        vector === ENGINE_MEMBER_DISPATCH.positionPx &&
        (component === "x" || component === "y")
    ) {
        const number = spellDouble(value, component);
        return [
            operator === undefined
                ? `${textLayerPositionWriteCpp(object.cpp, component, number)};`
                : `{ const double text_previous = ${textLayerPositionCpp(object.cpp, component)}; ${textLayerPositionWriteCpp(object.cpp, component, `text_previous ${arithmetic(operator, node)} (${number})`)}; }`,
        ];
    }
    // A camera's vector component, through its generated setter,
    // which versions the camera on a change.
    const cameraVector =
        object.handle === "camera" ? cameraVectorField(vector) : undefined;
    if (cameraVector && ["x", "y", "z"].includes(component)) {
        const record = recordAt(`${engine()}.cameras`, object.cpp);
        const number = spellDouble(value, component);
        return [
            `${cameraVectorComponentWrite(
                record,
                cameraVector,
                component,
                operator === undefined
                    ? number
                    : `${record}.${cameraVector}.${component} ${arithmetic(operator, node)} (${number})`,
                true,
            )};`,
        ];
    }
    // A light's position or direction component, through the
    // pin's ObservableVec3 setter.
    const light =
        object.handle === "light" ? lightKind(object.expression) : undefined;
    const axis = lightVectorAxis(component);
    if (
        light &&
        axis !== undefined &&
        lightSetter(
            { kind: "light", cpp: object.cpp, lightKind: light },
            vector,
            "vector",
        )
    ) {
        if (operator !== undefined)
            return refuse(
                node,
                "A compound store to a light vector component is not spelled yet.",
            );
        return [
            lightVectorComponentCpp(
                engine(),
                object.cpp,
                vector,
                axis,
                spellArgument(
                    { kind: "number", precision: "float" },
                    value,
                    component,
                ),
            ),
        ];
    }
    const transform = sceneNodeTransformDescriptor(vector);
    // A scene node's lane component, or a transform node's as the
    // scene node it is, through its generated setter (the reach
    // reached `scene:node-transforms`); a compound one reads the
    // lane first.
    const axis_ =
        transform?.components.findIndex((each) => each === component) ?? -1;
    if (object.handle === "fog-volume" && transform && axis_ >= 0) {
        const number = spellDouble(value, vector);
        const lane = sceneNodeVectorCpp(
            "fog-volume",
            object.cpp,
            engine(),
            transform,
        );
        const result =
            operator === undefined
                ? number
                : `(static_cast<double>(${lane}.${component}) ${arithmetic(operator, node)} ${number})`;
        const statement = nodeTransformSetCpp(
            transform,
            "fog-volume",
            engine(),
            object.cpp,
            laneWithComponentCpp(
                transform,
                lane,
                axis_,
                transform.precision === "float"
                    ? `static_cast<float>(${result})`
                    : result,
            ),
        );
        if (statement) return [statement];
    }
    const node_ =
        object.handle === "scene-node"
            ? object.cpp
            : object.handle === "transform-node"
              ? `bbl::SceneNodeHandle(${object.cpp})`
              : undefined;
    if (node_ !== undefined && transform && axis_ >= 0) {
        const number = spellDouble(value, vector);
        const result =
            operator === undefined
                ? number
                : `(static_cast<double>(${sceneNodeVectorCpp("scene-node", node_, engine(), transform)}.${component}) ${arithmetic(operator, node)} ${number})`;
        return [
            sceneNodeComponentCpp(
                transform,
                engine(),
                node_,
                axis_,
                transform.precision === "float"
                    ? `static_cast<float>(${result})`
                    : result,
            ),
        ];
    }
    if (object.handle === "mesh" && transform) {
        // JavaScript computes in double and rounds once at a float store.
        const number = spellDouble(value, vector);
        const replacement = (current: string): string => {
            const result =
                operator === undefined
                    ? number
                    : `(static_cast<double>(${current}) ${arithmetic(operator, node)} ${number})`;
            return transform.precision === "float"
                ? `static_cast<float>(${result})`
                : result;
        };
        const statements = meshTransformComponentCpp(
            transform,
            engine(),
            object.cpp,
            transform.components.findIndex((each) => each === component),
            {
                replacement,
                store: (place) => `${place} = ${replacement(place)}`,
            },
        );
        if (statements) return statements;
    }
    // A splat cloud's lane, composed per frame (`build_splat_world`):
    // a float store, nothing to mark.
    if (
        object.handle === "splat-mesh" &&
        transform &&
        SPLAT_TRANSFORM_LANES.includes(vector) &&
        transform.components.some((each) => each === component)
    ) {
        const place = `${splatTransformPlaceCpp(transform, engine(), object.cpp)}.${component}`;
        const number = spellDouble(value, vector);
        return [
            `${place} = static_cast<float>(${operator === undefined ? number : `static_cast<double>(${place}) ${arithmetic(operator, node)} ${number}`});`,
        ];
    }
    // The scene's image processing, by its owner.
    if (
        object.handle === "scene" &&
        vector === ENGINE_MEMBER_DISPATCH.imageProcessing
    ) {
        if (!SCENE_IMAGE_PROCESSING_PROPERTIES.includes(component))
            return refuse(
                node,
                `Unsupported image-processing property '${component}'.`,
            );
        if (operator === undefined) {
            if (component === ENGINE_MEMBER_DISPATCH.toneMappingEnabled) {
                const enabled = generationValue(value.expression);
                if (typeof enabled !== "boolean")
                    return refuse(
                        node,
                        "imageProcessing.toneMappingEnabled takes a boolean generation knows here.",
                    );
                return [
                    sceneToneMappingEnabledCpp(object.cpp, String(enabled)),
                ];
            }
            if (component === ENGINE_MEMBER_DISPATCH.toneMapping) {
                const record = engineConstantName(value.expression);
                if (
                    record === undefined ||
                    !toneMappingExportNames().includes(record)
                )
                    return refuse(
                        node,
                        `A scene's tone mapping is one of the pinned records: ${toneMappingExportNames().join(", ")}.`,
                    );
                return [sceneToneMappingCpp(object.cpp, record)];
            }
            return [
                `${sceneImageProcessingNumberPlace(object.cpp, component)} = ${spellArgument({ kind: "number", precision: "float" }, value, component)};`,
            ];
        }
    }
    // `scene.lights.length = 0`, by its owner.
    if (
        object.handle === "scene" &&
        vector === ENGINE_MEMBER_DISPATCH.lights &&
        component === ENGINE_MEMBER_DISPATCH.length
    ) {
        if (operator !== undefined || generationValue(value.expression) !== 0)
            return refuse(node, SCENE_LIGHT_LIST_CLEAR_ONLY);
        return [sceneLightListClearCpp(object.cpp)];
    }
    // A lowered library node's Euler proxy.
    const rotation =
        object.handle && operator === undefined
            ? loweredNodeRotationWrite(
                  object.handle,
                  object.cpp,
                  vector,
                  component,
                  () => spellDouble(value, vector),
              )
            : undefined;
    if (rotation) return [rotation];
    if (
        object.handle === "ui-element" &&
        operator === undefined &&
        component === "textContent"
    ) {
        const uiEngine = options.realm ? WINDOW_DOCUMENT_ENGINE_CPP : engine();
        const tree = uiTreeReadCpp(uiEngine, object.cpp, vector);
        if (tree) {
            const text =
                value.text?.() ??
                refuse(node, "textContent takes a string here.");
            return [
                `[&](const auto child, const std::string& text) { if (child.has_value()) ${uiSetTextCpp(uiEngine, "*child", "text")}; }(${tree}, ${text});`,
            ];
        }
    }
    if (
        object.handle === "fog-volume" &&
        vector === "densityMask" &&
        (component === "tiling" || component === "offset") &&
        operator === undefined
    ) {
        const field =
            component === "tiling"
                ? "density_mask_tiling"
                : "density_mask_offset";
        return [
            `${recordAt(`${engine()}.fog_volumes`, object.cpp)}.${field} = ${spellArgument({ kind: "vec3", precision: "float" }, value, component)};`,
        ];
    }
    if (
        object.handle === "mesh" &&
        (vector === "boundMin" || vector === "boundMax") &&
        (component === "0" || component === "1" || component === "2") &&
        operator === undefined
    ) {
        const isMax = vector === "boundMax" ? "true" : "false";
        return [
            `bbl::set_mesh_bound_component(${engine()}, ${object.cpp}, ${isMax}, ${component}u, static_cast<float>(${spellDouble(value, `${vector}[${component}]`)}));`,
        ];
    }
    return refuse(
        node,
        `A store to '${vector}.${component}' of an engine object (${object.handle ?? "value"}) is not spelled yet.`,
    );
}

/** Spells `object.<vector>.set(...)` (`EngineEmission.vectorSet`). */
export function emitEngineVectorSet(
    options: EngineEmissionOptions,
    object: EngineOperand,
    vector: string,
    args: readonly EngineOperand[] | { readonly spread: EngineOperand },
    node: ts.Node,
): readonly string[] {
    const engine = () => requireEngineCpp(options.engine, node);
    const transform = sceneNodeTransformDescriptor(vector);
    const components = (
        count: number,
        precision: "float" | "double",
    ): string[] => {
        if ("spread" in args) {
            const lanes =
                args.spread.lanes?.(count) ??
                refuse(
                    args.spread.expression.node,
                    `A spread argument of ${vector}.set is an array value here.`,
                );
            return lanes.map((lane) =>
                precision === "float" ? `static_cast<float>(${lane})` : lane,
            );
        }
        if (args.length !== count)
            refuse(node, `${vector}.set takes ${count} numbers.`);
        return args.map((arg) =>
            spellArgument({ kind: "number", precision }, arg, vector),
        );
    };
    // A light's position or direction whole, through its setter.
    const light =
        object.handle === "light" ? lightKind(object.expression) : undefined;
    const lightVector =
        light &&
        lightSetter(
            { kind: "light", cpp: object.cpp, lightKind: light },
            vector,
            "vector",
        );
    if (lightVector)
        return [
            lightSetterCpp(
                lightVector,
                engine(),
                object.cpp,
                `bbl::Vec3{${components(3, "float").join(", ")}}`,
            ),
        ];
    // A camera's vector, a component at a time through its
    // generated setter; the arguments run before any write.
    const cameraVector =
        object.handle === "camera" ? cameraVectorField(vector) : undefined;
    if (cameraVector) {
        const record = recordAt(`${engine()}.cameras`, object.cpp);
        const lanes = components(3, "double");
        const axes = ["x", "y", "z"] as const;
        return [
            `{ ${axes.map((axis, index) => `const double set_${axis} = ${lanes[index]!};`).join(" ")} ${axes
                .map(
                    (axis) =>
                        `${cameraVectorComponentWrite(record, cameraVector, axis, `set_${axis}`, true)};`,
                )
                .join(" ")} }`,
        ];
    }
    const nodeSet =
        (object.handle === "scene-node" ||
            object.handle === "transform-node" ||
            object.handle === "fog-volume" ||
            (object.handle === "light" && transform?.lightSetter)) &&
        transform
            ? nodeTransformSetCpp(
                  transform,
                  object.handle,
                  engine(),
                  object.cpp,
                  components(transform.components.length, transform.precision),
              )
            : undefined;
    if (nodeSet !== undefined) return [nodeSet];
    if (object.handle === "mesh" && transform)
        return meshTransformSetCpp(
            transform,
            engine(),
            object.cpp,
            components(transform.components.length, transform.precision),
        );
    const kind =
        object.handle === "light" ? lightKind(object.expression) : undefined;
    const setter =
        kind &&
        lightSetter(
            { kind: "light", cpp: object.cpp, lightKind: kind },
            vector,
            "vector",
        );
    if (setter)
        return [
            lightSetterCpp(
                setter,
                engine(),
                object.cpp,
                `bbl::Vec3{${components(3, "float").join(", ")}}`,
            ),
        ];
    // A text renderable's transform record, through its pinned
    // setter; the arguments run first.
    const textTransform =
        object.handle === "text-renderable"
            ? textRenderableTransform(vector)
            : undefined;
    if (textTransform) {
        const lanes = components(textTransformArity(textTransform), "double");
        const bound = lanes.map((_, index) => `text_argument_${index}`);
        return [
            `{ ${lanes.map((lane, index) => `const double ${bound[index]!} = ${lane};`).join(" ")} ${textTransformSetCpp(object.cpp, textTransform, bound)}; }`,
        ];
    }
    return refuse(
        node,
        `${vector}.set on a ${object.handle ?? "value"} is not spelled yet.`,
    );
}

/** Spells a frozen particle system column write (`EngineEmission.particleColumnWrite`). */
export function emitEngineParticleColumnWrite(
    options: EngineEmissionOptions,
    site: IrExpression,
    value: () => EngineOperand,
): string | undefined {
    const spelling = options.storeSpellings.get(site);
    return spelling?.kind === STORE_SPELLING_KIND.particleColumn
        ? nodeParticleColumnWriteCpp(
              spelling,
              spelling.column,
              spelling.index,
              spellDouble(value(), spelling.column),
          )
        : undefined;
}

/** Spells `node.children.push(child)` (`EngineEmission.childPush`). */
export function emitEngineChildPush(
    options: EngineEmissionOptions,
    parent: EngineOperand,
    child: EngineOperand,
    site: ts.Node,
): string {
    const kind =
        parent.handle === "mesh" || parent.handle === "transform-node"
            ? parent.handle
            : refuse(
                  site,
                  "A children list pushed onto other than a mesh's or a transform node's is not spelled.",
              );
    const childKind = child.handle;
    if (!isSceneNodeHandle(childKind) || !CHILD_PUSH.accepts(kind, childKind))
        return refuse(
            child.expression.node,
            CHILD_PUSH.refusal(kind, childKind ?? "a value"),
        );
    return CHILD_PUSH.cpp(
        requireEngineCpp(options.engine, site),
        kind,
        parent.cpp,
        child.cpp,
        childKind,
    );
}
