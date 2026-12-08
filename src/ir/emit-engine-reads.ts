/**
 * Engine handle property/vector reads, `in` tests, and reach-recorded read
 * queries (`inTest`, `read`, `wholeRead`, `vectorComponentRead`, `colorField`,
 * `taskTexture`, `styleAttribute`, `markupQuery`, `packagedFetch`).
 */
import { lightVectorAxis } from "../compiler/assignments.js";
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
    if (
        key === ENGINE_IN_TEST_DISPATCH.thinInstances.key &&
        isSceneNodeHandle(object.handle)
    )
        return sceneNodeThinInstancesInCpp(
            options.engine,
            `bbl::SceneNodeHandle(${object.cpp})`,
        );
    if (key === "material" && isSceneNodeHandle(object.handle))
        return `std::holds_alternative<bbl::MeshHandle>(bbl::SceneNodeHandle(${object.cpp}))`;
    if (key === "children" && isSceneNodeHandle(object.handle)) return "true";
    if (key === "children" && object.handle === "light") return "false";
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
    // Reach-recorded contextual reads (`storeSpellings`, published task
    // targets/textures, and realm engine canvas).
    const spelling = options.storeSpellings.get(site);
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
                cpp: `[&](const auto& v) { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"x", "y", "z"}); return bbl::ir::make_object(shape, {bbl::ir::Value(static_cast<double>(v.x)), bbl::ir::Value(static_cast<double>(v.y)), bbl::ir::Value(static_cast<double>(v.z))}); }(${recordAt(`${options.engine}.cameras`, object.cpp)}.${cameraVector})`,
                value: true,
            };
    }
    if (spelling?.kind === STORE_SPELLING_KIND.ssaoSetting)
        return {
            cpp: `${ssaoRecordCpp(spelling.record, options.engine, object.cpp)}.${spelling.field.native}`,
            primitive: spelling.field.kind,
        };
    if (spelling?.kind === STORE_SPELLING_KIND.ssrSetting)
        return {
            cpp: `${recordAt(`${options.engine}.frame_tasks`, object.cpp)}.${spelling.field}`,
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
            const ref = `${recordAt(`${options.engine}.volumetric_fogs`, object.cpp)}.${vfSetting.field}`;
            return {
                cpp: `bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${ref}.r)), bbl::ir::Value(static_cast<double>(${ref}.g)), bbl::ir::Value(static_cast<double>(${ref}.b))})`,
                value: true,
            };
        }
        return {
            cpp: `${recordAt(`${options.engine}.volumetric_fogs`, object.cpp)}.${vfSetting.field}`,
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
        const ref = `${recordAt(`${options.engine}.fog_volumes`, object.cpp)}.${fvSetting.field}`;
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
            const rec = recordAt(`${options.engine}.fog_volumes`, object.cpp);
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
        const rec = recordAt(`${options.engine}.fog_volumes`, object.cpp);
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
        const ref = `${recordAt(`${options.engine}.light_cookies`, object.cpp)}.color`;
        return {
            cpp: `bbl::ir::Value::array({bbl::ir::Value::number(${ref}.r), bbl::ir::Value::number(${ref}.g), bbl::ir::Value::number(${ref}.b)})`,
            value: true,
        };
    }
    if (object.handle === "light" && name === "intensity") {
        return {
            cpp: `${recordAt(`${options.engine}.lights`, object.cpp)}.intensity`,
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
        const ref = `${recordAt(`${options.engine}.lights`, object.cpp)}.${field}`;
        return {
            cpp: `bbl::ir::make_array({bbl::ir::Value(static_cast<double>(${ref}.r)), bbl::ir::Value(static_cast<double>(${ref}.g)), bbl::ir::Value(static_cast<double>(${ref}.b))})`,
            value: true,
        };
    }
    if (object.handle === "material" && name === "plugins") {
        return { cpp: "bbl::ir::Value()", value: true };
    }
    if (object.handle === "mesh" && name === "metadata") {
        return { cpp: "bbl::ir::Value()", value: true };
    }
    if (object.handle === "task") {
        if (name === "resetVersion") {
            return {
                cpp: `${recordAt(`${options.engine}.frame_tasks`, object.cpp)}.screen_space.reset_version`,
                primitive: "number",
            };
        }
        const typeName =
            object.expression.type.aliasSymbol?.name ??
            object.expression.type.getSymbol()?.name;
        if (typeName === "VolumetricFogDustTask") {
            const rec = `${recordAt(`${options.engine}.frame_tasks`, object.cpp)}.volumetric_fog_dust`;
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
                `${ssaoRecordCpp("task", options.engine, object.cpp)}.normal`,
            ),
            value: true,
        };
    if (
        object.handle === "engine" &&
        name === ENGINE_MEMBER_DISPATCH.msaaSamples &&
        spelling?.kind === STORE_SPELLING_KIND.engineMsaaSamples
    )
        return {
            cpp: doubleLiteral(spelling.samples),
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
            cpp: `bbl::ir::asset_entities(${options.engine}, ${object.cpp})`,
            value: true,
        };
    // A proven recursive fill's loop over `entities` (`mesh-walk-fill`):
    // carries the container's packaged walk so `for...of` replaces the loop.
    if (
        object.handle === "asset" &&
        name === ENGINE_MEMBER_DISPATCH.entities &&
        spelling?.kind === STORE_SPELLING_KIND.meshWalkFill
    ) {
        const walk = assetMeshWalkCpp(
            options.engine,
            object.cpp,
            spelling.walk,
        );
        return {
            cpp: `bbl::ir::asset_entities(${options.engine}, ${object.cpp})`,
            value: true,
            meshWalkFill: (list) =>
                `static_cast<void>(bbl::ir::array_push(${list}, bbl::ir::collect(bbl::ir::engine_array(${walk}))));`,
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
                options.engine,
                object.cpp,
            ),
            primitive: "number",
        };
    // A scene node's name, which the engine answers.
    if (spelling?.kind === STORE_SPELLING_KIND.sceneNodeName)
        return {
            cpp: `bbl::ir::scene_node_name_value(${options.engine}, ${object.cpp})`,
            value: true,
        };
    // A scene node's material, which the engine answers (boxed MaterialHandle if mesh, else undefined).
    if (
        spelling?.kind === STORE_SPELLING_KIND.sceneNodeMaterial ||
        (object.handle === "scene-node" &&
            name === ENGINE_MEMBER_DISPATCH.material)
    )
        return {
            cpp: `bbl::ir::scene_node_material_value(${options.engine}, ${object.cpp})`,
            value: true,
        };
    // A render target a task publishes (a pass's `outputTexture`).
    const target = options.taskTargets.get(site);
    if (target)
        return {
            cpp: target(options.engine, object.cpp),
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
        return readRule.spell(
            object.cpp,
            options.engine,
            STORED_ENGINE_HANDLE_CPP,
        );
    }
    // A helper's data (`splat.splatsData`, a pick's `pickedPoint`, a mesh's `worldMatrix`,
    // a loaded material's `baseColorFactor`) as the program's value.
    const data =
        object.handle &&
        helperDataValue(object.handle, name, object.cpp, options.engine);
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
            cpp: `bbl::light_type_name(${options.engine}, ${object.cpp})`,
            primitive: "string",
        };
    }
    if (object.handle === "volumetric-fog" && name === "sun") {
        return {
            cpp: `[&](const auto& opt) { return opt.has_value() ? bbl::ir::box_engine<bbl::LightHandle>(*opt) : bbl::ir::Value(); }(${recordAt(`${options.engine}.volumetric_fogs`, object.cpp)}.sun)`,
            value: true,
        };
    }
    if (
        object.handle === "clustered-light-container" &&
        (name === "pointLights" || name === "spotLights")
    ) {
        const field = name === "pointLights" ? "point_lights" : "spot_lights";
        return {
            cpp: `bbl::ir::Value(bbl::ir::Array<bbl::ir::Value>(bbl::handle_at(${options.engine}.clustered_light_containers, ${object.cpp}).${field}.size()))`,
            value: true,
        };
    }
    const location =
        object.handle &&
        fieldLocation(object.handle, name, object.cpp, options.engine);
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
    return fieldOptionalScalar(object.handle, name)
        ? { cpp: `bbl::ir::optional_scalar(${location})`, value: true }
        : { cpp: location };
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
    const cameraVector =
        object.handle === "camera" ? cameraVectorField(vector) : undefined;
    if (cameraVector && ["x", "y", "z"].includes(component))
        return {
            cpp: `${recordAt(`${options.engine}.cameras`, object.cpp)}.${cameraVector}.${component}`,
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
            cpp: `static_cast<double>(${recordAt(`${options.engine}.lights`, object.cpp)}.${vector}.${component})`,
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
        cpp: `${sceneNodeVectorCpp(object.handle, object.cpp, options.engine, transform)}.${component}`,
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
        ? fieldLocation(object.handle, name, object.cpp, options.engine)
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
