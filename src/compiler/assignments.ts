import { recordMeshMaterial } from "../engine-operations.js";
import { isPbrMaterialValue } from "./values/model.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import { writable } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
type AssignmentValueKind = "color3" | "number";

export interface DirectPropertyAssignment {
    collection: "lights";
    nativeProperty: string;
    valueKind: AssignmentValueKind;
    supportsCompound: boolean;
}

/**
 * Property writes that store one value into one field of an engine
 * record. They differ only in which record, which field, and how the
 * right-hand side compiles, so they are declared rather than repeated:
 * the ceremony around them (resolving the engine, rejecting a compound
 * assignment where JavaScript semantics need a fresh value) was identical
 * in every copy.
 *
 * `simpleOnly` marks the fields where `+=` has no meaning because the
 * value is a colour or a flag rather than an accumulating number.
 */
type RecordFieldAssignment = (
    | {
          kind: "material";
          /** The families whose records the write is the pin's member of; `any` keeps it for every family. */
          materialFamily: "standard" | "pbr" | "standard-or-pbr" | "any";
          /**
           * The record lane keeping the material's own property as the
           * program sees it (absent until written), beside the `field` the
           * family's writer reads, where the program can read it back.
           */
          source?: string;
      }
    | {
          kind: "camera-ortho" | "mesh" | "shadow-generator-config";
      }
) & {
    property: string;
    collection: "materials" | "cameras" | "meshes" | "shadow_generators";
    /** The record field, or the pair a two-element source writes. */
    field: string | readonly [string, string];
    /** `color4` is written whole through its array setter ({@link MATERIAL_COLOR_ARRAYS}). */
    value:
        | "color3"
        | "color4"
        | "number"
        | "boolean"
        /** A boolean any expression of that type computes where it is assigned. */
        | "condition"
        | "optional-boolean"
        | "number2";
    scalarPrecision?: "float" | "double";
    simpleOnly?: boolean;
    /** Stored as the logical inverse of what the source assigns. */
    invert?: boolean;
    feature?: Feature;
};

/**
 * Material colours a program assigns as a whole number array. The record
 * keeps the array by identity, so `markMaterialUboDirty` re-reads its
 * current components, and the setter checks the channel count.
 */
const MATERIAL_COLOR_ARRAYS: ReadonlyMap<
    string,
    {
        property: "diffuseColor" | "baseColorFactor";
        channels: 3 | 4;
        setter: string;
    }
> = new Map(
    (
        [
            ["diffuseColor", 3, "set_material_diffuse_color"],
            ["baseColorFactor", 4, "set_material_base_color_factor"],
        ] as const
    ).map(([property, channels, setter]) => [
        property,
        { property, channels, setter },
    ]),
);

/**
 * A glTF animation group's public field a plain store writes (a group's
 * state lives in its asset's runtime): the features it reaches, the form
 * of its value and its writer. `speedRatio`'s pushes the ratio onto the
 * group's controller, whose tick scales its delta by it.
 */
const GLTF_GROUP_FIELD_STORES: Readonly<
    Record<
        "speedRatio" | "loopAnimation" | "currentTime",
        {
            readonly features: readonly Feature[];
            readonly value: "number" | "boolean";
            readonly cpp: (
                engine: string,
                group: string,
                value: string,
            ) => string;
        }
    >
> = {
    speedRatio: {
        features: ["animation:gltf-groups", "animation:gltf-group-speed"],
        value: "number",
        cpp: (engine, group, ratio) =>
            `bbl::set_animation_speed_ratio(${engine}, ${group}, ${ratio})`,
    },
    loopAnimation: {
        features: ["animation:gltf-groups"],
        value: "boolean",
        cpp: (engine, group, loop) =>
            `bbl::set_animation_loop(${engine}, ${group}, ${loop})`,
    },
    currentTime: {
        features: ["animation:gltf-groups", "animation:gltf-group-time"],
        value: "number",
        cpp: (engine, group, time) =>
            `bbl::set_animation_current_time(${engine}, ${group}, ${time})`,
    },
};

/** The glTF group field a store's name is (`GLTF_GROUP_FIELD_STORES`), if any. */
export function gltfGroupFieldStore(
    name: string,
):
    | (typeof GLTF_GROUP_FIELD_STORES)[keyof typeof GLTF_GROUP_FIELD_STORES]
    | undefined {
    return name === "speedRatio" ||
        name === "loopAnimation" ||
        name === "currentTime"
        ? GLTF_GROUP_FIELD_STORES[name]
        : undefined;
}

/** A material family's property stored in its record (`materialRecordField`). */
export interface MaterialRecordField {
    /** The families whose member the property is (`materialFieldHolds`). */
    readonly family: "standard" | "pbr" | "standard-or-pbr" | "any";
    readonly collection: "materials";
    /** The record field, or the pair a two-number value writes lane by lane. */
    readonly field: string | readonly [string, string];
    /**
     * The lane keeping the number the program stored, which its reads
     * answer (`materialSourceStoreCpp`), beside the writer's field.
     */
    readonly source?: string;
    readonly value: "boolean" | "color3" | "number" | "number2";
    readonly invert: boolean;
    /** The width of a pair's lanes. */
    readonly precision: "float" | "double";
}

/**
 * A material's property the program writes as one record field holding
 * a boolean, a colour or a number (`disableLighting`, `emissiveColor`,
 * `alpha`), with the lane keeping the program's own number where the
 * record has one (`environmentIntensity`), or as a field pair holding two
 * numbers (`uvScale`), as the entry compiler's record-field assignment
 * stores it; undefined for any other.
 */
export function materialRecordField(
    property: string,
): MaterialRecordField | undefined {
    const found = recordFieldAssignments.find(
        (each) => each.kind === "material" && each.property === property,
    );
    if (found?.kind !== "material" || found.collection !== "materials")
        return undefined;
    const value =
        typeof found.field === "string"
            ? found.value === "boolean" ||
              found.value === "color3" ||
              found.value === "number"
                ? found.value
                : undefined
            : found.value === "number2"
              ? found.value
              : undefined;
    return value === undefined
        ? undefined
        : {
              family: found.materialFamily,
              collection: found.collection,
              field: found.field,
              value,
              invert: found.invert === true,
              precision: found.scalarPrecision ?? "float",
              ...(found.source !== undefined ? { source: found.source } : {}),
          };
}

/**
 * A number stored in a material's field and the lane keeping the
 * program's own (`MaterialRecordField.source`): the lane takes `value`,
 * the field its float.
 */
export function materialSourceStoreCpp(
    record: string,
    field: string,
    source: string,
    value: string,
): string {
    return `${record}.${field} = static_cast<float>(*(${record}.${source} = ${value}));`;
}

/** A mesh's boolean property stored in its record (`meshRecordField`). */
export interface MeshRecordField {
    readonly field: string;
    /** Whether `undefined` is a value it stores (`visible`'s inherit). */
    readonly optional: boolean;
    readonly feature: Feature | undefined;
}

/**
 * A mesh's property the program writes as one boolean record field
 * (`hasVertexAlpha`, `pickable`, `visible` which also takes
 * `undefined`), as the entry compiler's record-field assignment stores
 * it; undefined for any other.
 */
export function meshRecordField(property: string): MeshRecordField | undefined {
    const found = recordFieldAssignments.find(
        (each) => each.kind === "mesh" && each.property === property,
    );
    return (found?.value === "boolean" ||
        found?.value === "optional-boolean") &&
        typeof found.field === "string"
        ? {
              field: found.field,
              optional: found.value === "optional-boolean",
              feature: found.feature,
          }
        : undefined;
}

/**
 * Whether a record field of `fieldFamily` is a member of a material of
 * `family`, undefined where no family is known.
 */
export function materialFieldHolds(
    fieldFamily: "standard" | "pbr" | "standard-or-pbr" | "any",
    family: "standard" | "pbr" | undefined,
): boolean {
    return (
        fieldFamily === "any" ||
        (family !== undefined &&
            (fieldFamily === "standard-or-pbr" || fieldFamily === family))
    );
}

/** The properties `materialRecordField` answers for. */
export function materialRecordProperties(): readonly string[] {
    return recordFieldAssignments
        .map((each) => each.property)
        .filter((property) => materialRecordField(property));
}

/**
 * The family a material's pinned type view proves: the PBR props view
 * (`isPbrMaterial(mat)` narrows to `PbrMaterialProps`); a view is no
 * proof of a Standard record, whose writes must also hold on a PBR one.
 */
export function materialTypeFamily(type: ts.Type): "pbr" | undefined {
    return isPinnedType(type, ["PbrMaterialProps"]) ? "pbr" : undefined;
}

/** A material colour the record keeps as a whole numeric array, or undefined. */
export function materialColorArray(
    property: string,
): { readonly channels: 3 | 4; readonly setter: string } | undefined {
    return MATERIAL_COLOR_ARRAYS.get(property);
}

/** `material.<colour> = values`: the colour array's setter over the values' spelling. */
export function materialColorArrayCpp(
    colorArray: { readonly setter: string },
    engine: string,
    material: string,
    values: string,
): string {
    return `bbl::${colorArray.setter}(${engine}, ${material}, ${values});`;
}

const recordFieldAssignments: readonly RecordFieldAssignment[] = [
    {
        kind: "mesh",
        property: "hasVertexAlpha",
        collection: "meshes",
        field: "has_vertex_alpha",
        value: "boolean",
        simpleOnly: true,
        feature: "mesh:vertex-alpha",
    },
    {
        kind: "material",
        materialFamily: "standard",
        property: "uvOffset",
        collection: "materials",
        field: ["standard_uv_offset_x", "standard_uv_offset_y"],
        value: "number2",
        scalarPrecision: "double",
        simpleOnly: true,
    },
    {
        // Mesh visibility is a live scene-node field in the pin. The native
        // renderer and camera-bounds traversal both read this record bit, so
        // the plain assignment is the complete reached contract.
        kind: "mesh",
        property: "visible",
        collection: "meshes",
        field: "visible",
        value: "optional-boolean",
        simpleOnly: true,
        feature: "mesh:visible",
    },
    {
        kind: "mesh",
        property: "pickable",
        collection: "meshes",
        field: "pickable",
        value: "boolean",
        simpleOnly: true,
        feature: "mesh:pickable",
    },
    {
        kind: "material",
        materialFamily: "standard",
        property: "diffuseColor",
        collection: "materials",
        field: "diffuse_color",
        value: "color3",
        simpleOnly: true,
    },
    {
        // The pin's `baseColorFactor: number[]`, a uniform the composed
        // fragment always declares: replacing it composes nothing.
        kind: "material",
        materialFamily: "pbr",
        property: "baseColorFactor",
        collection: "materials",
        field: "base_color_factor",
        value: "color4",
        simpleOnly: true,
    },
    {
        kind: "material",
        materialFamily: "standard",
        property: "specularColor",
        collection: "materials",
        field: "specular_color",
        value: "color3",
        simpleOnly: true,
    },
    {
        kind: "material",
        materialFamily: "standard",
        property: "emissiveColor",
        collection: "materials",
        field: "emissive_factor",
        value: "color3",
        simpleOnly: true,
    },
    {
        kind: "material",
        materialFamily: "standard-or-pbr",
        property: "alpha",
        collection: "materials",
        field: "alpha",
        value: "number",
    },
    {
        // Every material keeps its own `environmentIntensity`; a PBR draw
        // reads the writer's `?? 1` of it.
        kind: "material",
        materialFamily: "any",
        property: "environmentIntensity",
        collection: "materials",
        field: "environment_intensity",
        source: "source_environment_intensity",
        value: "number",
    },
    {
        kind: "material",
        materialFamily: "pbr",
        property: "directIntensity",
        collection: "materials",
        field: "direct_intensity",
        value: "number",
    },
    // `_writeMaterialData`'s `metallicFactor ?? 1` and `roughnessFactor ?? 1`:
    // uniform-only factors, read from the record each upload.
    {
        kind: "material",
        materialFamily: "pbr",
        property: "metallicFactor",
        collection: "materials",
        field: "metallic_factor",
        value: "number",
    },
    {
        kind: "material",
        materialFamily: "pbr",
        property: "roughnessFactor",
        collection: "materials",
        field: "roughness_factor",
        value: "number",
    },
    {
        // The pin's `uvScale: [number, number]`, which
        // `writeStandardUvTransformData` reads into the material's own UV
        // block. It is a pair of record fields because
        // `standard_material_props` composes them back into the props
        // mirror the pinned writer reads.
        kind: "material",
        materialFamily: "standard",
        property: "uvScale",
        collection: "materials",
        field: ["diffuse_u_scale", "diffuse_v_scale"],
        value: "number2",
        simpleOnly: true,
    },
    {
        kind: "material",
        materialFamily: "standard",
        property: "specularPower",
        collection: "materials",
        field: "specular_power",
        value: "number",
    },
    {
        // StandardMaterialProps.roughness: no composition key, only the
        // value rectAreaStdExt._writeUbo stores at material float 22.
        kind: "material",
        materialFamily: "standard",
        property: "roughness",
        collection: "materials",
        field: "standard_roughness",
        value: "number",
    },
    ...(
        [
            ["lightmapLevel", "lightmap_level", "number"],
            ["lightmapCoordIndex", "lightmap_coord_index", "number"],
            ["useLightmapAsShadowmap", "lightmap_shadowmap", "boolean"],
        ] as const
    ).map(([property, field, value]) => ({
        kind: "material" as const,
        materialFamily: "standard" as const,
        property,
        collection: "materials" as const,
        field,
        value,
    })),
    {
        // src/material/standard/standard-material.ts: "Fragments with
        // `alpha < alphaCutOff` are discarded." It is a plain number field,
        // not a composition key -- `_computeStandardMaterialFeatures` never
        // reads it, `writeStdMaterialData` writes it at data[19], and every
        // composed Standard fragment already carries the unconditional
        // `if (_ds.a < mat.aCut) { discard; }`. So the write is one store.
        kind: "material",
        materialFamily: "standard",
        property: "alphaCutOff",
        collection: "materials",
        field: "alpha_cutoff",
        value: "number",
    },
    {
        kind: "material",
        materialFamily: "standard",
        property: "disableLighting",
        collection: "materials",
        field: "disable_lighting",
        value: "boolean",
        simpleOnly: true,
    },
    {
        // src/material/standard/create-standard-material.ts defaults
        // `backFaceCulling: true`, and standard-pipeline.ts culls with
        // `features & DOUBLE_SIDED ? "none" : "back"`, so the flag is the
        // native `double_sided` inverted.
        kind: "material",
        materialFamily: "standard",
        property: "backFaceCulling",
        collection: "materials",
        field: "double_sided",
        value: "boolean",
        simpleOnly: true,
        invert: true,
    },
    {
        // The pin's default-true `usePhysicalLightFalloff`, which
        // `_writeMaterialData` reads as `=== false ? 0 : 1` into the
        // material UBO's falloff-mode lane. Every composed punctual arm
        // carries both falloffs and selects on that lane, so the property
        // composes nothing and a write after creation is one store — the
        // same lane `createPbrMaterial`'s own option fills.
        kind: "material",
        materialFamily: "pbr",
        property: "usePhysicalLightFalloff",
        collection: "materials",
        field: "use_physical_light_falloff",
        value: "boolean",
        simpleOnly: true,
    },
    {
        // bent-normal-fragment.ts: its writer reads `bentNormalStrength ?? 1`
        // into `bentNormalParams.x` and the fragment saturates it; the
        // value composes nothing.
        kind: "material",
        materialFamily: "pbr",
        property: "bentNormalStrength",
        collection: "materials",
        field: "bent_normal_strength",
        value: "number",
    },
    {
        // src/camera/orthographic.ts: the bounds stay live, and its setter
        // only stores the extent and invalidates the projection cache. The
        // native projection is rebuilt from the record every frame, so
        // storing it is the whole contract.
        kind: "camera-ortho",
        property: "halfHeight",
        collection: "cameras",
        field: "ortho_half_height",
        value: "number",
    },
    {
        // The flag every family's render gate reads each frame
        // (`cfg._forceRefreshEveryFrame`).
        kind: "shadow-generator-config",
        property: "_forceRefreshEveryFrame",
        collection: "shadow_generators",
        field: "force_refresh_every_frame",
        value: "condition",
        simpleOnly: true,
    },
];

/**
 * The frame graph's transmission store,
 * `getFrameGraph(scene)._tasks[i]._config.transmission = options`: its
 * `getFrameGraph` call, or undefined for another store. The task's
 * intermediate objects are generation-only, so the store is recognized from
 * its whole source structure.
 */
export function frameGraphTransmissionStore(
    context: {
        unwrap(expression: ts.Expression): ts.Expression;
        importedName(node: ts.Expression): string | undefined;
    },
    expression: ts.BinaryExpression,
): ts.CallExpression | undefined {
    const left = context.unwrap(expression.left);
    if (
        !ts.isPropertyAccessExpression(left) ||
        left.name.text !== "transmission" ||
        !ts.isPropertyAccessExpression(left.expression) ||
        left.expression.name.text !== "_config"
    )
        return undefined;
    const task = context.unwrap(left.expression.expression);
    if (
        !ts.isElementAccessExpression(task) ||
        !ts.isPropertyAccessExpression(task.expression) ||
        task.expression.name.text !== "_tasks"
    )
        return undefined;
    const frameGraph = context.unwrap(task.expression.expression);
    return ts.isCallExpression(frameGraph) &&
        ts.isIdentifier(frameGraph.expression) &&
        context.importedName(frameGraph.expression) === "getFrameGraph" &&
        frameGraph.arguments.length === 1
        ? frameGraph
        : undefined;
}

/**
 * What the frame graph's transmission store reaches: the one copy the
 * reached slice lowers (`copyCount: 1`), its features, and the scene's
 * native opt-in.
 */
export const FRAME_GRAPH_TRANSMISSION = {
    options: "Frame-graph transmission requires an options object.",
    copyCount: "Reached frame-graph transmission requires copyCount: 1.",
    features: [
        "renderer:scene",
        "renderer:transmission",
        "material:pbr-linear-image-processing",
    ],
    cpp: (scene: string): string => `bbl::enable_scene_transmission(${scene})`,
} as const;

const commonLightProperties: Readonly<
    Record<string, DirectPropertyAssignment>
> = {
    intensity: {
        collection: "lights",
        nativeProperty: "intensity",
        valueKind: "number",
        supportsCompound: true,
    },
};

/** The colour pair every positional kind and the rectangular kind write. */
const lightColorPair: Readonly<Record<string, DirectPropertyAssignment>> = {
    diffuse: {
        collection: "lights",
        nativeProperty: "diffuse_color",
        valueKind: "color3",
        supportsCompound: false,
    },
    specular: {
        collection: "lights",
        nativeProperty: "specular_color",
        valueKind: "color3",
        supportsCompound: false,
    },
};

const positionalLightProperties: Readonly<
    Record<string, DirectPropertyAssignment>
> = {
    ...commonLightProperties,
    ...lightColorPair,
};

/** `_writeLightUbo` packs it into the same lane for point and spot alike. */
const lightRangeProperty: DirectPropertyAssignment = {
    collection: "lights",
    nativeProperty: "range",
    valueKind: "number",
    supportsCompound: true,
};

/**
 * The spot cone's falloff exponent. `spot-light.ts` declares it as a plain
 * number on the object it hands to `applyWorldMatrixAccessors`, and its own
 * `_writeLightUbo` packs it into `vLightSpecular.w`, so a write is one store
 * with nothing to re-derive — unlike `angle` below.
 */
const lightExponentProperty: DirectPropertyAssignment = {
    collection: "lights",
    nativeProperty: "exponent",
    valueKind: "number",
    supportsCompound: true,
};

/** Each light kind's direct stores, which IR engine emission spells too. */
export const lightProperties: Readonly<
    Record<LightKind, Readonly<Record<string, DirectPropertyAssignment>>>
> = {
    directional: positionalLightProperties,
    hemispheric: {
        ...commonLightProperties,
        diffuseColor: {
            collection: "lights",
            nativeProperty: "diffuse_color",
            valueKind: "color3",
            supportsCompound: false,
        },
        specularColor: {
            collection: "lights",
            nativeProperty: "specular_color",
            valueKind: "color3",
            supportsCompound: false,
        },
        groundColor: {
            collection: "lights",
            nativeProperty: "ground_color",
            valueKind: "color3",
            supportsCompound: false,
        },
    },
    // The three positional kinds carry the same colour pair; the two whose
    // pinned writer packs an attenuation range carry that too, and the spot
    // adds the cone exponent its own writer packs. Its `angle` is not here:
    // upstream that one is an accessor rather than a field, so it lowers
    // through `lightScalarSetters` below.
    point: {
        ...positionalLightProperties,
        range: lightRangeProperty,
    },
    spot: {
        ...positionalLightProperties,
        range: lightRangeProperty,
        exponent: lightExponentProperty,
    },
    // `rect-area-light.ts` installs `width`, `height` and `intensity` as
    // validating accessors, so they lower through `lightScalars` below; the
    // colour pair is a whole-tuple write here, as for the positional kinds.
    rectArea: lightColorPair,
};

/**
 * The emitted entry point for a light property write, if there is one:
 * `light.<vector>.set(...)` for the `vector` family and `light.<scalar> =
 * ...` for the `scalar` family. Both families spell the same
 * `set_<kind>_light_<property>` symbol, out of `lightKindFacts`.
 *
 * Every kind's `position`, and a directed kind's `direction`, is an
 * ObservableVec3 with a setter emitted beside its factory. A scalar is one
 * the factory installs as an accessor: a spot's `angle` recomputes the
 * `_cosHalfAngle` the UBO writer packs (the record holds both, so a store of
 * one would leave the pair disagreeing), and a rectangle's extent and
 * intensity run the pin's `validateSize` before they store.
 */
export function lightSetter(
    owner: Value,
    property: string,
    family: "vector" | "scalar",
): string | undefined {
    if (owner.kind !== "light" || !owner.lightKind) {
        return undefined;
    }
    const facts = lightKindFacts[owner.lightKind];
    const properties =
        family === "vector"
            ? ["position", ...(facts.direction ? ["direction"] : [])]
            : facts.accessors;
    return properties.includes(property)
        ? `set_${facts.native}_light_${property}`
        : undefined;
}

/** A light setter's call (`lightSetter`) over its value's spelling. */
export function lightSetterCpp(
    setter: string,
    engine: string,
    light: string,
    value: string,
): string {
    return `bbl::${setter}(${engine}, ${light}, ${value});`;
}

/** The precision a direct light store's number takes (`lightProperties`). */
export function directPropertyPrecision(
    direct: DirectPropertyAssignment,
): "float" | "double" {
    return direct.nativeProperty === "intensity" ? "double" : "float";
}

export interface AssignmentContext
    extends
        DeterministicRandomContext,
        Pick<
            LoweringServices,
            | "options"
            | "noteImpureRead"
            | "evaluationOrder"
            | "dynamicBindings"
            | "parameterObjects"
            | "storageTakenDuringAttempt"
            | "libraryGlobal"
            | "admissions"
            | "isRuntimeResourceConstruction"
            | "isRuntimeCallback"
            | "symbols"
            | "isInRuntimeControlFlow"
            | "checker"
            | "program"
            | "engineObjectProperties"
            | "expectStaticArrayElements"
            | "classLowerer"
            | "classOf"
            | "dataTypes"
            | "dataLowerer"
            | "sceneManifest"
            | "engineLifecycle"
            | "hasRegisteredScene"
            | "hasFeature"
            | "boundPixelsTextures"
            | "resolveStaticExpression"
            | "bindings"
            | "resolveThisField"
            | "resolveRecordValue"
            | "compileRecordSetter"
            | "compileValue"
            | "probeEmission"
            | "compileForDataSink"
            | "bindClassDataField"
            | "bindClassField"
            | "emitOptionalResourceAssignment"
            | "emitUiPropertyAssignment"
            | "callbacks"
            | "compileNumber"
            | "compileBoolean"
            | "conditions"
            | "increaseIndent"
            | "decreaseIndent"
            | "enterRuntimeControlFlow"
            | "leaveRuntimeControlFlow"
            | "compileColor3"
            | "captureNativeExpression"
            | "compileColor4"
            | "compileVec3"
            | "objectProperty"
            | "unwrap"
            | "importedName"
            | "expectKind"
            | "expectSameEngine"
            | "requireEngine"
            | "assetRegistry"
            | "eraseBrowserInstrumentation"
            | "noteErasedElementWrite"
            | "browserErasure"
            | "isNativeUiValueExpression"
            | "emit"
            | "emitDiscardedValue"
            | "allocateTemporaryCppName"
            | "nativeEmission"
            | "reachFeature"
            | "reachJsData"
            | "propertyName"
            | "probeStaticArrayLiteral"
            | "staticStringElements"
            | "compileStaticString"
            | "compileStringLiteral"
            | "withRecordScopes"
            | "compileStoredDataFunction"
            | "cppString"
            | "dataValue"
            | "runGenerationFunction"
            | "fail"
        > {}

/** Why a scene light list length store other than `= 0` refuses. */
export const SCENE_LIGHT_LIST_CLEAR_ONLY =
    "Reached scene light list assignment supports clearing to zero.";

/** `scene.lights.length = 0` on the scene `scene` spells. */
export function sceneLightListClearCpp(scene: string): string {
    return `${scene}.lights.clear();`;
}

/** The lane a TRS component name selects; `undefined` off the axes. */
function trsAxisIndex(name: string): number | undefined {
    return { x: 0, y: 1, z: 2, w: 3 }[name as "x" | "y" | "z" | "w"];
}

/** The feature a light vector component store reaches (`lightVectorComponentCpp`). */
export const LIGHT_VECTOR_COMPONENT_FEATURE: Feature = "light:parameters";

/** The axis a light vector component names (x, y or z); undefined for another. */
export function lightVectorAxis(component: string): number | undefined {
    const axis = trsAxisIndex(component);
    return axis === undefined || axis > 2 ? undefined : axis;
}

/**
 * A light's `<vector>.<component> = value` (a vector `lightSetter` names,
 * an axis `lightVectorAxis` gives), through the pin's ObservableVec3
 * component setter, over the value as a float.
 */
export function lightVectorComponentCpp(
    engine: string,
    light: string,
    vector: string,
    axis: number,
    value: string,
): string {
    return `bbl::set_light_${vector}_component(${engine}, ${light}, ${axis}u, ${value});`;
}

import ts from "typescript";

import { type DeterministicRandomContext } from "./deterministic-random.js";
import { lightKindFacts } from "./types.js";
import type { AssetMeshWalk, Feature, LightKind, Value } from "./types.js";
import { type PbrTextureSlot } from "./pbr-texture-slots.js";
import { recordAt } from "./record-access.js";
import { isPinnedType } from "./data-types.js";
export { isTrsVectorName } from "../scene-node-transform-descriptor.js";

/** Why a store to an imported root's or its clone's `_localMatrix` other than `undefined` refuses. Both pipelines refuse it. */
export const LOCAL_MATRIX_CLEAR_ONLY =
    "An imported root or its clone only exposes clearing _localMatrix with undefined.";

/**
 * `mesh.renderOrder = order` on the mesh record `record`: the order, and
 * whether the mesh has one (`hasCpp`; none leaves the renderer's family
 * default). Both pipelines store it through it.
 */
export function meshRenderOrderStoreCpp(
    record: string,
    orderCpp: string,
    hasCpp: string,
): readonly string[] {
    return [
        `${record}.render_order = ${orderCpp};`,
        `${record}.has_render_order = ${hasCpp};`,
    ];
}

/**
 * `node.name = name` on a mesh or a splat cloud (`collection`), held as
 * `owner` in the engine `engine`: its record's name, as a statement.
 */
export function recordNameStoreCpp(
    engine: string,
    collection: "meshes" | "splat_meshes",
    owner: string,
    name: string,
): string {
    return `${recordAt(`${engine}.${collection}`, owner)}.name = ${name};`;
}

/**
 * What a mesh's `receiveShadows = enabled` records of composition,
 * `enabled` the boolean generation knows (undefined for none): nothing for
 * `false`; the mesh's scene profile as a receiver for `true`; both
 * composed states where the value or the mesh's profile is the run's (a
 * handle read from a runtime collection), whose record lane is the runtime
 * half of the same key both material families use.
 */
export function recordReceiveShadowsStore(
    sceneManifest: Pick<
        SceneManifestRecorder,
        "recordShadowReceiver" | "recordDynamicShadowReceivers"
    >,
    sceneMeshIndex: number | undefined,
    enabled: boolean | undefined,
): void {
    if (enabled === false) return;
    if (enabled !== true || sceneMeshIndex === undefined)
        sceneManifest.recordDynamicShadowReceivers();
    else sceneManifest.recordShadowReceiver(sceneMeshIndex);
}

/**
 * The record store of a mesh's `receiveShadows = value` (`record` its
 * record), `known` the boolean generation knows, `profiled` whether the
 * mesh has a scene profile: none for a known `false` on a profiled mesh,
 * whose composed variant already answers; else the lane, which the node
 * family reads per draw (its receiver mixes each light's factor by
 * `receivesShadow`, one composed module for a receiving mesh and another).
 */
export function receiveShadowsStoreCpp(
    record: string,
    known: boolean | undefined,
    profiled: boolean,
    value: string,
): string | undefined {
    if (known === false)
        return profiled ? undefined : `${record}.receives_shadows = false;`;
    return `${record}.receives_shadows = ${known === true ? "true" : value};`;
}

/** `light.shadowGenerator = generator`: the light's record keeps the generator. */
export function lightShadowGeneratorStoreCpp(
    engine: string,
    light: string,
    generator: string,
): string {
    return `${recordAt(`${engine}.lights`, light)}.shadow_generator = ${generator};`;
}

/**
 * What `mesh.material = material` records: on a mesh with a scene
 * profile, the profile's material (`recordMeshMaterial`); on one
 * without, a scene PBR or a Standard material drawn on a mesh generation
 * does not know; and the material's draws (`recordMaterialDraw`).
 */
export function recordMeshMaterialStore(
    context: Pick<LoweringServices, "sceneManifest">,
    target: Pick<
        Value,
        "sceneMeshIndex" | "sceneMeshProfileIndex" | "possibleSceneMeshProfiles"
    >,
    material: Value,
    fail: (reason: string) => never,
): void {
    // The pair the caster list resolves against. Upstream reads
    // `mesh.material` when the shadow pass builds, so a scene may
    // name its casters before assigning their materials -- which is
    // why the mesh's own Value does not carry the graph: this map is
    // the one producer of the pair.
    const meshProfile = target.sceneMeshIndex ?? target.sceneMeshProfileIndex;
    if (
        meshProfile === undefined &&
        !target.possibleSceneMeshProfiles?.length &&
        (material.possibleSceneShaderVariants?.length ?? 0) > 1
    )
        fail(
            "A runtime ShaderMaterial choice requires a known mesh composition profile.",
        );
    if (meshProfile !== undefined)
        recordMeshMaterial(context.sceneManifest, meshProfile, material);
    if (
        target.sceneMeshIndex === undefined &&
        material.scenePbrMaterialIndex !== undefined
    )
        context.sceneManifest.recordUnknownSceneMeshMaterial(
            material.scenePbrMaterialIndex,
        );
    if (meshProfile === undefined && material.standardMaterial)
        context.sceneManifest.recordUnknownStandardMeshMaterial();
    recordMaterialDraw(
        context,
        material,
        meshProfile === undefined
            ? (target.possibleSceneMeshProfiles ?? [undefined])
            : [],
        meshProfile,
    );
}

/**
 * The manifest records of `material` drawn on a mesh: its scene shader
 * variants on each profile `drawn` names (possible draws where it names
 * several), and, for a material of no family generation knows, an unknown
 * assignment on `profile`.
 */
export function recordMaterialDraw(
    context: Pick<LoweringServices, "sceneManifest">,
    material: Value,
    drawn: readonly (number | undefined)[],
    profile: number | undefined,
): void {
    for (const each of drawn)
        context.sceneManifest.recordSceneShaderMaterialDraw(
            each,
            material,
            drawn.length > 1,
        );
    if (
        material.scenePbrMaterialIndex === undefined &&
        !material.standardMaterial &&
        material.nodeMaterialIndex === undefined &&
        material.shaderVariant === undefined &&
        material.sceneShaderVariant === undefined &&
        !material.possibleSceneShaderVariants?.length &&
        !material.assetPbrMaterial
    )
        context.sceneManifest.recordUnknownSceneMaterialAssignment(profile);
}

/** The side a mesh bound property overrides; undefined for another property. */
export function meshBoundSide(property: string): "min" | "max" | undefined {
    return property === "boundMin"
        ? "min"
        : property === "boundMax"
          ? "max"
          : undefined;
}

/**
 * A mesh's `boundMin` or `boundMax` store (`meshBoundSide`): the record's
 * override of that side, the value as a `bbl::Vec3`, and its flag.
 */
export function meshBoundOverrideCpp(
    engine: string,
    mesh: string,
    side: "min" | "max",
    value: string,
): readonly [string, string] {
    const record = recordAt(`${engine}.meshes`, mesh);
    return [
        `${record}.bounds_${side}_override = ${value};`,
        `${record}.has_bounds_${side}_override = true;`,
    ];
}

/**
 * A mesh's `boundMin` or `boundMax` store of an array scene code may
 * still write (`meshBoundSide`): the record's live source of that side,
 * `source` a callable returning the array's lanes as a `bbl::Vec3`.
 */
export function meshBoundSourceCpp(
    engine: string,
    mesh: string,
    side: "min" | "max",
    source: string,
): readonly [string, string] {
    const record = recordAt(`${engine}.meshes`, mesh);
    return [
        `${record}.bounds_${side}_source = ${source};`,
        `${record}.has_bounds_${side}_override = true;`,
    ];
}

/** The family a material's record proves (`standardMaterial`, `isPbrMaterialValue`); undefined for none. */
export function materialValueFamily(
    target: Value,
): "pbr" | "standard" | undefined {
    if (target.standardMaterial) return "standard";
    if (isPbrMaterialValue(target)) return "pbr";
    return undefined;
}

/**
 * What a store to a material's record field changes of the composition
 * generation records, `known` the value generation knows of a plain `=`
 * (undefined for none or for a compound store):
 * - a Standard material's `alpha`, `backFaceCulling` and `disableLighting`
 *   are its composition input (`standardMaterialInput`, which its plugin
 *   list's variant composes from), dropped where unknown;
 * - a PBR `alpha` below 1 composes blending where no cutoff tests, either
 *   arm where unknown.
 */
export function recordMaterialFieldStore(
    sceneManifest: Pick<SceneManifestRecorder, "recordPbrStateWrite">,
    target: Value,
    property: string,
    family: "pbr" | "standard" | undefined,
    known: GenerationKnown,
    plain: boolean,
): void {
    const input = target.standardMaterialInput;
    if (input && plain) {
        if (property === "alpha") {
            if (typeof known === "number") writable(input).alpha = known;
            else delete writable(input).alpha;
        } else if (
            property === "backFaceCulling" ||
            property === "disableLighting"
        ) {
            if (typeof known === "boolean") writable(input)[property] = known;
            else delete writable(input)[property];
        }
    }
    if (property === "alpha" && family === "pbr")
        sceneManifest.recordPbrStateWrite(target, {
            alphaBelowOne:
                typeof known === "number" ? [known < 1] : [true, false],
        });
}

/**
 * A Standard material's diffuse texture store: composition reads the
 * texture's presence off the material object at registration, so the
 * material's composition input (`standardMaterialInput`) keeps it, and a
 * plugin signature composes the material's actual feature word rather than
 * the bare Standard defaults.
 */
export function recordDiffuseTextureStore(target: Value): void {
    if (target.standardMaterialInput)
        writable(target.standardMaterialInput).diffuseTexture = {};
}

/** A value generation knows of a store, or undefined for none. */
type GenerationKnown = number | boolean | undefined;

/**
 * The PBR texture props an assignment writes (`createPbrMaterial`'s), by the
 * native slot each fills, and when the write is admitted: before scene
 * registration, also definitely, or live; a `rebuilt` one also once the
 * engine has started, past the first build, where the pin binds it at the
 * next `rebuildMaterial` and a draw row at its next upload.
 */
const PBR_TEXTURE_SLOT_PROPS: ReadonlyMap<
    string,
    {
        slot: PbrTextureSlot;
        setup: "registration" | "definite" | "live" | "rebuilt";
    }
> = new Map([
    // Every PBR variant binds the base-color slot (an absent texture binds
    // the factor's fallback texel), so the swap composes nothing.
    ["baseColorTexture", { slot: "base_color", setup: "rebuilt" }],
    // Its presence composes (`_computePbrMaterialFeatures`), so a write
    // replaces the texture of a material created with one.
    ["normalTexture", { slot: "normal", setup: "rebuilt" }],
    // The pinned PBR fragment always samples its ORM texture.
    ["ormTexture", { slot: "orm", setup: "definite" }],
    // Rebound live: a loaded material's composed variant carries the slot.
    ["occlusionTexture", { slot: "occlusion", setup: "live" }],
    // Composition input: the IBL extension's `detect` reads its presence
    // when the material is first built (bent-normal-fragment.ts).
    ["bentNormalTexture", { slot: "bent_normal", setup: "registration" }],
]);

/**
 * Whether `expression`'s statement runs for every renderable `walk` visits:
 * directly in the body of a walk that definitely runs, which holds no
 * statement that skips an element.
 */
export function runsForEveryRenderable(
    expression: ts.Expression,
    walk: AssetMeshWalk,
): boolean {
    const body = walk.definiteBody;
    if (!body) return false;
    const statements = ts.isBlock(body) ? body.statements : [body];
    const skips = (node: ts.Node): boolean =>
        ts.isContinueStatement(node) ||
        ts.isReturnStatement(node) ||
        ts.isThrowStatement(node) ||
        (!ts.isFunctionLike(node) &&
            ts.forEachChild(node, (child) => skips(child) || undefined) ===
                true);
    return (
        ts.isExpressionStatement(expression.parent) &&
        statements.includes(expression.parent) &&
        !skips(body)
    );
}

/** The native slot a PBR texture prop fills and when its write is admitted (`PBR_TEXTURE_SLOT_PROPS`). */
export function pbrTextureSlotProp(property: string):
    | {
          readonly slot: PbrTextureSlot;
          readonly setup: "registration" | "definite" | "live" | "rebuilt";
      }
    | undefined {
    return PBR_TEXTURE_SLOT_PROPS.get(property);
}

/**
 * What a store of a material's colour array (`materialColorArray`) records
 * of composition: the pin composes a PBR `baseColorFactor`'s presence.
 */
export function recordMaterialColorArrayStore(
    sceneManifest: Pick<SceneManifestRecorder, "recordPbrStateWrite">,
    target: Pick<
        Value,
        "scenePbrMaterialIndex" | "assetPbrMaterial" | "assetWholeMeshList"
    >,
    property: string,
): void {
    if (property === "baseColorFactor")
        sceneManifest.recordPbrStateWrite(target, { baseColorFactor: true });
}

/**
 * What a write of a PBR texture slot records of composition: a bent normal
 * texture's presence is composition input, a state of the materials the
 * target reaches, `definite` where every one of them takes it before its
 * first build.
 */
export function recordPbrTextureSlotWrite(
    sceneManifest: Pick<SceneManifestRecorder, "recordPbrStateWrite">,
    target: Pick<
        Value,
        "scenePbrMaterialIndex" | "assetPbrMaterial" | "assetWholeMeshList"
    >,
    slot: PbrTextureSlot,
    definite: boolean,
): void {
    if (slot === "bent_normal")
        sceneManifest.recordPbrStateWrite(target, {
            bentNormalTexture: definite ? "definite" : true,
        });
}

/**
 * Why a PBR texture prop's store is not lowered on its target, or
 * undefined: the target is a PBR material; an occlusion texture replaces
 * a loaded material's, whose composed variant carries the slot; a normal
 * texture replaces one of the material it names, else of every scene-code
 * PBR material it can be, each created with one. Both pipelines decide it
 * here.
 */
export function pbrTextureSlotTargetRefusal(
    property: string,
    slot: PbrTextureSlot,
    family: string | undefined,
    target: Partial<
        Pick<
            Value,
            "scenePbrMaterialIndex" | "assetPbrMaterial" | "assetWholeMeshList"
        >
    >,
    scenePbrMaterials: readonly { readonly hasNormalTexture?: true }[],
): string | undefined {
    if (family !== "pbr") return `${property} requires a known PBR material.`;
    if (slot === "occlusion" && !target.assetPbrMaterial)
        return "Replacing occlusionTexture is lowered for a PBR material read from a loaded asset, whose composed variant already carries that slot.";
    const normalMapped =
        target.scenePbrMaterialIndex !== undefined
            ? scenePbrMaterials[target.scenePbrMaterialIndex]
                  ?.hasNormalTexture === true
            : !target.assetPbrMaterial &&
              !target.assetWholeMeshList &&
              scenePbrMaterials.length > 0 &&
              scenePbrMaterials.every(
                  (material) => material.hasNormalTexture === true,
              );
    if (slot === "normal" && !normalMapped)
        return "Replacing normalTexture is lowered for a scene-code PBR material created with one, whose composed variants carry the normal map.";
    return undefined;
}

/** The storages a Standard diffuse setter takes a `bbl::StoredTexture` of. */
export type StoredDiffuseStorage = "stored" | "pixels" | "file";

/**
 * What a Standard diffuse setter of `storage` takes out of a
 * `bbl::StoredTexture`: the stored texture itself (its own setter
 * dispatches on the alternative), or the alternative it holds.
 */
export function storedDiffuseOperand(
    storage: StoredDiffuseStorage,
    stored: string,
): string {
    return storage === "stored"
        ? stored
        : `std::get<bbl::${storage === "file" ? "FileTexture" : "PixelsTexture"}>(${stored})`;
}

/**
 * The setter a Standard material's diffuse slot takes a texture of
 * `storage` through, and the features it reaches: a stored texture (a file
 * or pixels one a collection holds, or a render target's texture as the
 * file facade `retainedRenderTextureCpp` makes) dispatches at run time.
 */
export function standardDiffuseTexture(
    storage: "stored" | "pixels" | "file" | "solid",
): { readonly setter: string; readonly features: readonly Feature[] } {
    switch (storage) {
        case "stored":
            return {
                setter: "set_standard_diffuse_texture",
                // A render target's facade reaches its arm only where the
                // program makes render-target textures (`createRenderTargetTexture`
                // reaches material:standard-diffuse-render-texture).
                features: [
                    "material:standard-diffuse-file-texture",
                    "material:standard-diffuse-pixels-texture",
                ],
            };
        case "pixels":
            return {
                setter: "set_standard_diffuse_pixels_texture",
                features: ["material:standard-diffuse-pixels-texture"],
            };
        case "file":
            return {
                setter: "set_standard_diffuse_file_texture",
                features: ["material:standard-diffuse-file-texture"],
            };
        case "solid":
            return {
                setter: "set_standard_diffuse_solid_texture",
                features: ["material:standard-diffuse-solid-texture"],
            };
    }
}
