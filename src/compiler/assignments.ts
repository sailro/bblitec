import {
    meshMaterialAssignmentCpp,
    recordMeshMaterial,
    SCENE_SKELETON,
    sceneCameraAssignmentCpp,
} from "../engine-operations.js";
import { isPbrMaterialValue } from "./values/model.js";
import type { SceneManifestRecorder } from "./scene-manifest.js";
import { cameraTargetWrite } from "./camera-setters.js";
import { EmissionMap, writable } from "./emission-transaction.js";
import { storeClassField } from "./classes.js";
import { resolvedBuiltinConstructor } from "./builtin-constructors.js";
import { setRecordProperty } from "./object-statics.js";
import { requireHeldRecordStorage } from "./dynamic-binding-storage.js";
import { refuseRealmHostWrite } from "./host-globals.js";
import { shadowCasterMaterialWrite } from "./shadow-caster-material.js";
import { emitEngineRenderFunctionWrite } from "./engine-render-function.js";
import {
    SCENE_IMAGE_PROCESSING_PROPERTIES,
    sceneImageProcessingNumberPlace,
    sceneToneMappingCpp,
    sceneToneMappingEnabledCpp,
} from "./scene-image-processing.js";
import {
    compositeScalarAccessors,
    compositeScalarFunction,
} from "../lowering/post-process-accessors.js";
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
 * The `Texture2D` properties a scene writes on a texture it built.
 *
 * Upstream these are plain fields on the object every loader and factory
 * returns; `enableMaterialUvTransform` is what makes any of them observable,
 * because `writeUvTransformData` is the only reader. The table is that
 * writer's own, imported rather than restated, so the member a write lands
 * on and the member the block reads back cannot drift apart. `invertY` is the
 * texture-OBJECT property, which is also what `isStandardUvInverted` reads --
 * not `loadTexture2D`'s upload flip.
 */
const textureRecordFields = TEXTURE_UV_PROPERTIES;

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

/** The features a glTF animation group's `speedRatio` store reaches. */
export const GLTF_GROUP_SPEED_RATIO_FEATURES = [
    "animation:gltf-groups",
    "animation:gltf-group-speed",
] as const satisfies readonly Feature[];

/**
 * `group.speedRatio = ratio` on a glTF animation group: the writer that
 * pushes it onto the group's controller, whose tick scales its delta by it.
 */
export function gltfAnimationSpeedRatioCpp(
    engine: string,
    group: string,
    ratio: string,
): string {
    return `bbl::set_animation_speed_ratio(${engine}, ${group}, ${ratio})`;
}

/** A material family's property stored in its record (`materialRecordField`). */
export interface MaterialRecordField {
    /** The families whose member the property is (`materialFieldHolds`). */
    readonly family: "standard" | "pbr" | "standard-or-pbr";
    readonly collection: "materials";
    /** The record field, or the pair a two-number value writes lane by lane. */
    readonly field: string | readonly [string, string];
    readonly value: "boolean" | "color3" | "number" | "number2";
    readonly invert: boolean;
    /** The width of a pair's lanes. */
    readonly precision: "float" | "double";
}

/**
 * A Standard or PBR material's property the program writes as one record
 * field holding a boolean, a colour or a number (`disableLighting`,
 * `emissiveColor`, `alpha`), or as a field pair holding two numbers
 * (`uvScale`), as the entry compiler's record-field assignment stores it;
 * undefined for any other, and for a number the record also keeps as the
 * program's own (`environmentIntensity`).
 */
export function materialRecordField(
    property: string,
): MaterialRecordField | undefined {
    const found = recordFieldAssignments.find(
        (each) => each.kind === "material" && each.property === property,
    );
    if (
        found?.kind !== "material" ||
        found.materialFamily === "any" ||
        found.source !== undefined ||
        found.collection !== "materials"
    )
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
          };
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

/** The refusal of a colour written as anything but a whole numeric array. */
function colorChannelsRequired(property: string, channels: 3 | 4): string {
    return `Material ${property} requires a ${channels === 3 ? "three" : "four"}-channel numeric array.`;
}

/**
 * Members one family's pinned code reads and the other's never does. A PBR
 * material's alpha test reads `_alphaCutOff` (`setPbrAlphaCutoff`); the
 * public `alphaCutOff` is the Standard family's.
 */
const INERT_MATERIAL_MEMBERS: ReadonlyMap<
    "pbr" | "standard",
    ReadonlySet<string>
> = new Map([["pbr", new Set(["alphaCutOff"])]]);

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

function emitFrameGraphTransmission(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): boolean {
    const frameGraph = frameGraphTransmissionStore(context, expression);
    if (!frameGraph) return false;
    const options = context.unwrap(expression.right);
    if (!ts.isObjectLiteralExpression(options)) {
        context.fail(expression.right, FRAME_GRAPH_TRANSMISSION.options);
    }
    const copyCount = context.objectProperty(options, "copyCount");
    if (!copyCount || context.compileNumber(copyCount, "float") !== "1.0f") {
        context.fail(options, FRAME_GRAPH_TRANSMISSION.copyCount);
    }
    const scene = context.compileValue(argumentAt(frameGraph, 0));
    context.expectKind(scene, "scene", argumentAt(frameGraph, 0));
    for (const feature of FRAME_GRAPH_TRANSMISSION.features)
        context.reachFeature(feature, expression);
    context.emit({
        kind: "expression",
        code: `${FRAME_GRAPH_TRANSMISSION.cpp(scene.cpp)};`,
    });
    return true;
}

/**
 * Assignment shapes recognized from their complete source structure.
 *
 * These run before plain-data path probing because their intermediate
 * objects are intentionally generation-only and are not independently
 * readable values.
 */
export function emitStructuralPropertyAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): boolean {
    return emitFrameGraphTransmission(context, expression);
}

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
 * A light whose value no longer records its factory (one read out of a
 * record or an array) as the kind its pinned interface type names: a
 * property write needs only that kind's setter, not the light's identity.
 */
export function typedLightOwner(
    context: { readonly checker: ts.TypeChecker },
    owner: Value,
    expression: ts.Expression,
): Value {
    if (owner.kind !== "light" || owner.lightKind) return owner;
    const { lightKind } = factsTypedAt(context.checker, expression) ?? {};
    return lightKind ? { ...owner, lightKind } : owner;
}

/** The facts `expression`'s present type proves (`typeImpliedFacts`). */
function factsTypedAt(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): ReturnType<typeof typeImpliedFacts> {
    return typeImpliedFacts(
        checker.getNonNullableType(
            checker.getTypeAtLocation(unwrapExpression(expression)),
        ),
    );
}

function directPropertyAssignment(
    owner: Value,
    property: string,
): DirectPropertyAssignment | undefined {
    if (owner.kind !== "light" || !owner.lightKind) {
        return undefined;
    }
    return lightProperties[owner.lightKind][property];
}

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

function emitLightVectorComponentAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
    owner: Value,
): void {
    if (!ts.isPropertyAccessExpression(left.expression))
        context.fail(left, "Expected a light vector component.");
    const vector = left.expression.name.text;
    const setter = lightSetter(owner, vector, "vector");
    if (!setter)
        context.fail(
            left.expression,
            `A ${owner.lightKind ?? "generic"} light has no '${vector}' to set.`,
        );
    const axis = lightVectorAxis(left.name.text);
    if (axis === undefined)
        context.fail(
            left.name,
            `Unsupported light vector axis '${left.name.text}'.`,
        );
    requireSimpleAssignment(context, expression, `light ${vector} component`);
    const light = context.bindings.pinValueToTemporary(
        owner,
        "light_owner",
        left,
    );
    const engine = context.requireEngine(light, expression);
    // Resolve the receiver before the RHS, then read untouched lanes after
    // its effects, as an ObservableVec3 component assignment does.
    const value = context.allocateTemporaryCppName("light_component");
    context.emit({
        kind: "declaration",
        type: "const float",
        name: value,
        initializer: context.compileNumber(expression.right, "float"),
    });
    context.reachFeature(LIGHT_VECTOR_COMPONENT_FEATURE, expression);
    context.emit({
        kind: "expression",
        code: lightVectorComponentCpp(engine, light.cpp, vector, axis, value),
    });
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

/**
 * `scene.lights.length = 0` empties the scene's light list, which is how a
 * scene drops the lights a loaded asset brought with it and lights itself
 * from the environment alone. Only the clear is lowered: truncating to a
 * non-zero length would have to decide which handles survive, and no reached
 * scene asks for it.
 */
function emitSceneLightListClear(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
): boolean {
    if (
        left.name.text !== "length" ||
        !ts.isPropertyAccessExpression(left.expression) ||
        left.expression.name.text !== "lights"
    ) {
        return false;
    }
    const owner = context.compileValue(left.expression.expression);
    if (owner.kind !== "scene") {
        return false;
    }
    requireSimpleAssignment(context, expression, "scene light list length");
    if (
        !ts.isNumericLiteral(expression.right) ||
        Number(expression.right.text) !== 0
    ) {
        context.fail(expression.right, SCENE_LIGHT_LIST_CLEAR_ONLY);
    }
    context.emit({
        kind: "expression",
        code: sceneLightListClearCpp(owner.cpp),
    });
    return true;
}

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

/**
 * One such write, recorded where the scene made it.
 *
 * The bake replays the whole sequence, so the position of this write among
 * the start/animate calls is what it means -- `updateSpeed = 0` after the
 * last step is what freezes the system a scene then registers.
 */
function emitNodeParticleScalarAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
    target: Value,
    property: string,
): void {
    requireSimpleAssignment(
        context,
        expression,
        `node-particle system ${property}`,
    );
    const set = target.nodeParticleSetIndex;
    const system = target.nodeParticleSystemIndex;
    if (set === undefined || system === undefined) {
        context.fail(
            left,
            "This particle system did not come from a built " +
                "node-particle set.",
        );
    }
    if (context.sceneManifest.reachedNodeParticles.sets[set]?.native) {
        context.emit({
            kind: "expression",
            code: `bbl::upstream::set_native_node_particle_scalar(${set}, ${system}, "${property}", ${context.compileNumber(expression.right, "double")});`,
        });
        return;
    }
    recordParticleScalar(
        context,
        { set, system },
        property as ParticleScalar,
        staticNumberValue(context, expression.right),
        expression,
    );
}

/** `system.texture = <texture>`, folded into the bake (`recordParticleTexture`). */
function emitNodeParticleTextureAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
    target: Value,
): void {
    requireSimpleAssignment(
        context,
        expression,
        "node-particle system texture",
    );
    const texture = context.compileValue(expression.right);
    context.expectKind(texture, "texture", expression.right);
    const set = target.nodeParticleSetIndex;
    const system = target.nodeParticleSystemIndex;
    if (set === undefined || system === undefined) {
        context.fail(
            left,
            "This particle system did not come from a built " +
                "node-particle set.",
        );
    }
    recordParticleTexture(
        context,
        { set, system },
        texture.pixelsTexture,
        expression,
    );
}

/**
 * A post-process effect's own settable option.
 *
 * The pin gives each one a `defineProperty` pair over the factory's `params`
 * record, so a write is a store into that record and nothing else -- the
 * uniform block moves only when `updateUniforms` runs. Native keeps the same
 * split: the parameter vector takes the value here, and the backend rewrites
 * the block when the pass is next recorded.
 */
function emitPostProcessOptionAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
    owner: Value,
): boolean {
    if (owner.kind === "task" && owner.postProcessComposite) {
        const composite = owner.postProcessComposite;
        const accessor = compositeScalarAccessors(composite.intrinsic, [
            left.name.text,
        ]).find((entry) => entry.property === left.name.text);
        if (accessor) {
            writable(composite).scalarAccesses = [
                ...new Set([
                    ...(composite.scalarAccesses ?? []),
                    accessor.property,
                ]),
            ];
            requireSimpleAssignment(
                context,
                expression,
                "composite post-process option",
            );
            context.emit({
                kind: "expression",
                code: `bbl::${compositeScalarFunction(composite.compositeIndex, accessor.property, true)}(${context.requireEngine(owner, expression)}, ${owner.cpp}, ${context.compileNumber(expression.right, "double")});`,
            });
            return true;
        }
        context.fail(
            left,
            `'${left.name.text}' is a setter on a composite post-process task with no represented live accessor.`,
        );
    }
    if (owner.kind !== "task" || !owner.postProcessTask) {
        return false;
    }
    const slot =
        postProcessParamSlot(owner.postProcessTask.intrinsic, left.name.text) ??
        context.fail(
            left,
            `Post-process effect '${
                owner.postProcessTask.intrinsic
            }' has no settable option '${left.name.text}'.`,
        );
    requireSimpleAssignment(context, expression, "post-process option");
    context.emit({
        kind: "expression",
        code: `${postProcessParamCpp(context.requireEngine(owner, expression), owner.cpp, slot)} = ${context.compileNumber(
            expression.right,
            "double",
        )};`,
    });
    return true;
}

/**
 * Writes a screen-space task's live settings.
 *
 * The pin samples `task.enabled`, `task.intensity` and its siblings inside
 * every `execute`, so a scene toggling an effect or tuning it writes the
 * record field the generated frame function reads. The tint triple is the
 * one setting written whole rather than as a number; no reached scene does,
 * so it refuses by name.
 */
function emitScreenSpaceSettingAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
    owner: Value,
): boolean {
    if (owner.kind !== "task" || !owner.screenSpaceTask) {
        return false;
    }
    const setting = left.name.text;
    const record = `${recordAt(`${context.requireEngine(owner, expression)}.frame_tasks`, owner.cpp)}.screen_space`;
    requireSimpleAssignment(context, expression, "screen-space setting");
    if (setting === "enabled") {
        context.emit({
            kind: "expression",
            code: `${record}.enabled = ${context.conditions.compileCondition(expression.right)};`,
        });
        return true;
    }
    if (
        !SCREEN_SPACE_SCALAR_SETTINGS.includes(setting) ||
        !screenSpaceDeclaresOption(owner.screenSpaceTask.intrinsic, setting)
    ) {
        context.fail(
            left,
            `Screen-space task '${owner.screenSpaceTask.intrinsic}' has no ` +
                `settable scalar '${setting}'.`,
        );
    }
    context.emit({
        kind: "expression",
        code: `${record}.${nativeSettingName(setting)} = ${context.compileNumber(
            expression.right,
            "double",
        )};`,
    });
    return true;
}

/**
 * Writes an SSAO task's live settings, or a record's it publishes
 * (`SSAO_RECORD_FIELDS`). The pin samples each inside `execute`, so a write
 * is the record field the generated frame function reads; a write of a
 * setting that selects programs (quality, normal input, temporal
 * reconstruction, pruning) makes composition build every value's mode.
 */
function emitSsaoSettingAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    setting: string,
    left: ts.Expression,
    owner: Value,
): boolean {
    const manifest = owner.ssaoTask;
    const record = ssaoRecordOf(owner);
    if (!manifest || !record) return false;
    const engine = context.requireEngine(owner, expression);
    requireSimpleAssignment(context, expression, "SSAO setting");
    const refuse = (why: string): never =>
        context.fail(
            left,
            `SSAO ${record} '${setting}' write is not lowered: ${why}.`,
        );
    const native = ssaoRecordCpp(record, engine, owner.cpp);
    if (record === "task" && setting === "normalTexture") {
        const normal = context.symbols.isNullishLiteral(
            context.unwrap(expression.right),
        )
            ? undefined
            : compileNormalInput(
                  context,
                  expression.right,
                  "SSAO task normalTexture",
              );
        if (normal) {
            const known = context.sceneManifest.ssaoNormalAttachment(manifest);
            if (known !== undefined && known !== normal.attachment) {
                return refuse(
                    `the task's normal input is its ${known} attachment, and one plan composes one normal format`,
                );
            }
            context.sceneManifest.recordSsaoNormalAttachment(
                normal.attachment,
                manifest,
            );
        }
        context.sceneManifest.recordSsaoLiveSetting("normal", manifest);
        context.emit({
            kind: "expression",
            code: `${native}.normal = ${normal ? normal.cpp : "std::nullopt"};`,
        });
        return true;
    }
    const field = SSAO_RECORD_FIELDS[record][setting];
    if (!field) {
        return refuse(
            `the ${record === "task" ? "task" : "record"} publishes no such setting`,
        );
    }
    if (field.derived) return refuse("the pin derives it");
    if (field.live)
        context.sceneManifest.recordSsaoLiveSetting(field.live, manifest);
    const value =
        field.kind === "boolean"
            ? context.conditions.compileCondition(expression.right)
            : field.kind === "number"
              ? context.compileNumber(expression.right, "double")
              : context.dataLowerer.compileForSink(expression.right, {
                    kind: "string",
                });
    context.emit({
        kind: "expression",
        code: `${native}.${field.native} = ${value};`,
    });
    return true;
}

/**
 * A member write by name, for the owners whose writer takes the member as a
 * name rather than its property access: an SSAO task and its records.
 */
function emitNamedMemberAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    member: string,
    left: ts.Expression,
    owner: Value,
): boolean {
    return emitSsaoSettingAssignment(context, expression, member, left, owner);
}

/**
 * `owner[key] = value`: the write the member's name makes, for a key
 * generation knows, or for each name of the key's string-literal type
 * (`for (const name of ["radius", "intensity"] as const)`), selected by the
 * key at run time. The key evaluates once, before the value.
 */
function emitComputedKeyAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): boolean {
    const left = context.unwrap(expression.left);
    if (
        !ts.isElementAccessExpression(left) ||
        !ts.isIdentifier(left.expression)
    )
        return false;
    const owner = context.bindings.lookupOptional(left.expression);
    if (!owner || ssaoRecordOf(owner) === undefined) return false;
    const known = context.compileValue(left.argumentExpression).staticString;
    if (known !== undefined)
        return emitNamedMemberAssignment(
            context,
            expression,
            known,
            left,
            owner,
        );
    const type = context.checker.getTypeAtLocation(left.argumentExpression);
    const names = unionMembers(type).map((member) =>
        member.isStringLiteral() ? member.value : undefined,
    );
    if (names.length === 0 || names.some((name) => name === undefined)) {
        return context.fail(
            left.argumentExpression,
            "A member written by a computed key needs a key of string-literal type.",
        );
    }
    const key = context.allocateTemporaryCppName("member_key");
    context.emit({
        kind: "declaration",
        type: "const std::string",
        name: key,
        initializer: context.dataLowerer.compileForSink(
            left.argumentExpression,
            { kind: "string" },
        ),
    });
    context.enterRuntimeControlFlow();
    try {
        // The names are distinct, so at most one arm runs.
        for (const name of names) {
            context.emit({
                kind: "open",
                code: `if (${key} == ${context.cppString(name!)}) {`,
            });
            context.increaseIndent();
            emitNamedMemberAssignment(context, expression, name!, left, owner);
            context.decreaseIndent();
            context.emit({ kind: "close", code: "}" });
        }
    } finally {
        context.leaveRuntimeControlFlow();
    }
    return true;
}

/** Writes the mutable view fields exposed by `Sprite2DLayer.view`. */
function emitSpriteLayerViewAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): boolean {
    const left = context.unwrap(expression.left);
    let layerExpression: ts.Expression | undefined;
    let field: string | undefined;
    if (
        ts.isPropertyAccessExpression(left) &&
        (left.name.text === "zoom" || left.name.text === "rotation") &&
        ts.isPropertyAccessExpression(context.unwrap(left.expression)) &&
        (context.unwrap(left.expression) as ts.PropertyAccessExpression).name
            .text === "view"
    ) {
        layerExpression = (
            context.unwrap(left.expression) as ts.PropertyAccessExpression
        ).expression;
        field = left.name.text;
    } else if (
        ts.isElementAccessExpression(left) &&
        ts.isPropertyAccessExpression(context.unwrap(left.expression)) &&
        (context.unwrap(left.expression) as ts.PropertyAccessExpression).name
            .text === "positionPx"
    ) {
        const position = context.unwrap(
            (context.unwrap(left.expression) as ts.PropertyAccessExpression)
                .expression,
        );
        if (
            ts.isPropertyAccessExpression(position) &&
            position.name.text === "view"
        ) {
            const index = context.compileValue(left.argumentExpression);
            if (
                index.kind !== "number" ||
                index.staticNumber === undefined ||
                (index.staticNumber !== 0 && index.staticNumber !== 1)
            ) {
                context.fail(
                    left.argumentExpression,
                    "Sprite2DLayer view position requires static index 0 or 1.",
                );
            }
            layerExpression = position.expression;
            field =
                index.staticNumber === 0 ? "position_px.x" : "position_px.y";
        }
    }
    if (!layerExpression || !field) return false;
    requireSimpleAssignment(context, expression, "Sprite2DLayer view");
    const layer = context.compileValue(layerExpression);
    context.expectKind(layer, "sprite-layer", layerExpression);
    context.emit({
        kind: "expression",
        code: `${recordAt(`${context.requireEngine(layer, layerExpression)}.sprite_layers`, layer.cpp)}.view.${field} = static_cast<float>(${context.compileNumber(expression.right, "double")});`,
    });
    return true;
}

/**
 * The one refusal a second write to an already-wired class field takes.
 *
 * Both the hoisted-field gate and the one-time resource binding below reach
 * it, so the sentence a scene sees does not depend on which of them noticed.
 */
function failClassFieldRebind(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    field: string,
): never {
    return context.fail(
        expression,
        `Field '${field}' is already bound; a class field that holds a resource is wired once and cannot be reassigned.`,
    );
}

/**
 * `bridge.originPx[axis] = value` on a live pure-2D bridge: the mapping the
 * generated registrar's per-frame sync reads, which upstream keeps as a
 * mutable pair on the bridge record for exactly this use.
 */
function emitBridgeOriginWrite(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): boolean {
    const left = context.unwrap(expression.left);
    if (!ts.isElementAccessExpression(left)) return false;
    const origin = context.unwrap(left.expression);
    if (
        !ts.isPropertyAccessExpression(origin) ||
        origin.name.text !== "originPx"
    ) {
        return false;
    }
    const originIdentifier = unwrappedIdentifier(origin.expression, (wrapped) =>
        context.unwrap(wrapped),
    );
    const owner =
        context.resolveRecordValue(origin.expression) ??
        (originIdentifier
            ? context.bindings.lookupOptional(originIdentifier)
            : undefined);
    if (owner?.kind !== "node-particle-2d-bridge") return false;
    if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
        context.fail(
            expression.operatorToken,
            "A bridge origin takes a plain assignment.",
        );
    }
    const axis = context.compileValue(left.argumentExpression);
    if (
        axis.kind !== "number" ||
        (axis.staticNumber !== 0 && axis.staticNumber !== 1)
    ) {
        context.fail(
            left.argumentExpression,
            "A bridge origin has two components, indexed 0 and 1.",
        );
    }
    const value = context.compileValue(expression.right);
    context.expectKind(value, "number", expression.right);
    context.emit({
        kind: "expression",
        code:
            "bbl::upstream::set_node_particle_2d_origin(" +
            `${owner.nodeParticleRequestIndex!}, ` +
            `${owner.nodeParticleBridgeIndex!}, ${axis.staticNumber}, ` +
            `${value.cpp});`,
    });
    return true;
}

/**
 * `error.code = value` on a represented Error, for a property no reached
 * source can read back (`propertyNeverRead`): nothing needs its
 * storage, so the write is its value's evaluation.
 */
export function emitUnobservedErrorPropertyWrite(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): boolean {
    const left = context.unwrap(expression.left);
    if (
        expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isPropertyAccessExpression(left) ||
        // The receiver evaluates first; this write reads it for nothing.
        expressionHasEffects(left.expression) ||
        // `toString`, a host report and the console read the represented
        // fields without naming them.
        ERROR_CLASS_FIELDS.some(
            (field) => field.sourceName === left.name.text,
        ) ||
        !propertyNeverRead(context.program, context.checker, left.name.text)
    )
        return false;
    // Only an Error owner answers the probe: any other receiver's
    // evaluation is left to the write that owns it.
    const isError = (owner: Value | undefined): owner is Value =>
        !!owner?.nativeError || owner?.dataType?.kind === "error";
    const owner = unlessRefused(() =>
        context.probeEmission(
            () => context.compileValue(left.expression),
            isError,
        ),
    );
    if (!isError(owner)) return false;
    context.emitDiscardedValue(context.compileValue(expression.right));
    return true;
}

export function emitPropertyAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): void {
    // A particle column write edits the state the bake reads, so it is
    // recorded as a step rather than emitted -- and it is an ELEMENT
    // access, which the property gate below would refuse first.
    if (emitParticleBufferWrite(context, expression)) {
        return;
    }
    if (emitBridgeOriginWrite(context, expression)) {
        return;
    }
    if (emitSpriteLayerViewAssignment(context, expression)) {
        return;
    }
    if (
        ts.isPropertyAccessExpression(expression.left) ||
        ts.isElementAccessExpression(expression.left)
    ) {
        const receiver = context.unwrap(expression.left.expression);
        const absent = ts.isIdentifier(receiver)
            ? context.bindings.lookupOptional(receiver)
            : undefined;
        if (absent?.kind === "json-null") {
            // A computed target evaluates its key first. A simple write
            // then evaluates the RHS before PutValue throws; a compound
            // write throws while reading the absent target, before its RHS.
            const key = ts.isElementAccessExpression(expression.left)
                ? context.compileValue(expression.left.argumentExpression)
                : undefined;
            if (key) context.emitDiscardedValue(key);
            const simple =
                expression.operatorToken.kind === ts.SyntaxKind.EqualsToken;
            if (simple)
                context.emitDiscardedValue(
                    context.compileValue(expression.right),
                );
            context.reachJsData();
            context.emit({
                kind: "expression",
                code: `bbl::js::throw_nullish_access(${context.cppString(
                    absentReceiverMessage(
                        absenceOfNull(absent),
                        key
                            ? staticKeyOf(key)
                            : ts.isPropertyAccessExpression(expression.left)
                              ? expression.left.name.text
                              : undefined,
                        simple,
                    ),
                )});`,
            });
            return;
        }
    }
    if (!ts.isPropertyAccessExpression(expression.left)) {
        // A retained element's member by a static key (`el.dataset["k"]`)
        // is the UI owner's, as its property spelling is.
        if (context.emitUiPropertyAssignment(expression)) return;
        if (emitComputedKeyAssignment(context, expression)) return;
        requireWrittenRecordStorage(context, expression.left);
        context.fail(
            expression.left,
            "Only property assignments are supported.",
        );
    }

    const operator = assignmentOperator(context, expression);
    const left = expression.left;
    const regexpType = context.checker.getTypeAtLocation(left.expression);
    const regexpOwner =
        libraryName(regexpType) === "RegExp"
            ? context.compileValue(left.expression)
            : undefined;
    if (regexpOwner?.dataType?.kind === "regexp") {
        if (left.name.text !== "lastIndex") {
            context.fail(
                left.name,
                `RegExp property '${left.name.text}' is not writable.`,
            );
        }
        if (operator !== "=") {
            context.fail(
                expression.operatorToken,
                "RegExp.lastIndex requires a simple assignment.",
            );
        }
        const owner = context.bindings.pinValueToTemporary(
            regexpOwner,
            "regexp_owner",
            left.expression,
        );
        context.emit({
            kind: "expression",
            code: `${owner.cpp}.last_index() = ${context.compileNumber(expression.right, "double")};`,
        });
        return;
    }
    if (
        emitDeterministicRandomInstall(
            context,
            expression,
            left,
            context.checker,
        )
    ) {
        return;
    }
    // Web Audio is part of the browser type surface in TypeScript, but it
    // has an explicit native owner in this compiler. Give that owner first
    // refusal before the broad browser-only erasure gate below; otherwise a
    // supported write such as `gain.value = 0.5` disappears as if it were a
    // DOM-only operation.
    if (emitAudioPropertyAssignment(context, expression, left)) {
        return;
    }
    if (emitMediaStreamAssignment(context.dataLowerer, expression, left)) {
        return;
    }
    if (context.emitUiPropertyAssignment(expression)) {
        return;
    }
    if (emitBrowserFileAssignment(context, expression, left)) {
        return;
    }
    // The same distinction applies to a nullable Web Audio handle stored in
    // a lowered class. Its declaration already created optional native
    // storage, so an assignment through this or a named instance must fill
    // that storage before browser erasure considers the field's DOM type.
    if (operator === "=") {
        const existing =
            left.expression.kind === ts.SyntaxKind.ThisKeyword
                ? context.resolveThisField(left.name.text)
                : ts.isIdentifier(left.expression)
                  ? context.bindings.lookupOptional(left.expression)
                        ?.recordProperties?.[left.name.text]
                  : undefined;
        if (
            existing &&
            context.emitOptionalResourceAssignment(expression, existing)
        ) {
            return;
        }
        // A shared class binds its hoisted fields from the constructor's own
        // parameters before the body runs, so the one assignment the proof
        // selected has already happened and emits nothing. Any other write --
        // a conditional one later in the constructor, a retarget in a method --
        // would have to change a field no instance stores, and every reader
        // would keep naming the proven value. It falls through to the rebind
        // refusal instead of disappearing.
        const hoisted =
            left.expression.kind === ts.SyntaxKind.ThisKeyword
                ? existing?.classHoistedAssignment
                : undefined;
        if (hoisted) {
            if (hoisted === expression) {
                return;
            }
            failClassFieldRebind(context, expression, left.name.text);
        }
    }
    if (
        operator === "=" &&
        left.expression.kind === ts.SyntaxKind.ThisKeyword &&
        ts.isIdentifier(left.name) &&
        context.isNativeUiValueExpression(expression.right)
    ) {
        const instance = context.compileValue(left.expression);
        const fields = instance.recordProperties;
        const existing = fields?.[left.name.text];
        // A shared instance stores the element in its slot like any value.
        if (existing?.classStoredField && existing.dataType) {
            storeClassField(context, existing, expression.right, left);
            return;
        }
        if (!fields || existing) {
            context.fail(
                left,
                `Native UI field '${left.name.text}' must be wired exactly once.`,
            );
        }
        context.bindClassField(left.name, expression.right);
        writable(fields)[left.name.text] = context.compileValue(left.name);
        return;
    }
    if (
        resolvedBuiltinConstructor(context, left) ||
        resolvedBuiltinConstructor(context, expression.right)
    )
        context.fail(
            left,
            "Builtin constructor fields require an immutable generation-known binding.",
        );
    refuseRealmHostWrite(context, left);
    if (
        context.browserErasure.isBrowserOnlyExpression(left) ||
        context.browserErasure.isBrowserDomValue(left)
    ) {
        context.noteErasedElementWrite(left.expression, expression);
        context.eraseBrowserInstrumentation(expression.pos);
        return;
    }
    if (left.name.text === "hovering" || left.name.text === "enabled") {
        const drag = context.compileValue(left.expression);
        if (drag.kind === "pointer-drag") {
            context.emit({
                kind: "expression",
                code:
                    `${recordAt(`${context.requireEngine(drag, expression)}.edit_gizmos`, drag.cpp)}` +
                    `.${left.name.text} ${operator} ` +
                    `${context.compileBoolean(expression.right)};`,
            });
            return;
        }
    }
    if (operator === "=") {
        const owner =
            context.resolveRecordValue(left.expression) ??
            context.classLowerer.storedSetterOwner(left);
        if (owner) {
            if (owner.nativeError)
                context.fail(
                    expression,
                    "Mutation of represented Error properties is not supported.",
                );
            if (owner.moduleNamespace)
                context.fail(
                    expression,
                    "Module namespace properties are read-only.",
                );
            const setter = owner.recordSetters?.[left.name.text];
            if (setter) {
                context.compileRecordSetter(owner, setter, expression.right);
                return;
            }
            if (owner.recordGetters?.[left.name.text]) {
                emitGetterOnlyWrite(context, expression, left.name.text);
                return;
            }
            // Probe record wiring without evaluating an arbitrary RHS.
            // Calls and data expressions may emit substantial native work;
            // compiling one merely to discover it is not a record would run
            // it again in the actual assignment path.
            const right = context.unwrap(expression.right);
            const existing = owner.recordProperties?.[left.name.text];
            if (
                existing?.nativeLvalue &&
                existing.dataType?.kind === "function"
            ) {
                context.emit({
                    kind: "expression",
                    code: `${existing.cpp} = ${context.dataLowerer.compileForSink(expression.right, existing.dataType)};`,
                });
                return;
            }
            const existingMethod = owner.recordMethods?.[left.name.text];
            let assigned = ts.isObjectLiteralExpression(right)
                ? context.compileValue(right)
                : context.resolveRecordValue(right);
            if (
                !existing &&
                assigned?.kind === "record" &&
                ts.isIdentifier(left.name)
            ) {
                const values = Object.values(assigned.recordProperties ?? {});
                const declared = context.dataTypes.fromTsType(
                    context.checker.getTypeAtLocation(left),
                    left,
                );
                if (
                    values.length > 0 &&
                    values.every(
                        (value) =>
                            value.kind === "animation-group" &&
                            value.animationGroupSource === "property",
                    ) &&
                    declared?.kind === "enummap"
                ) {
                    const bound = context.bindClassDataField(
                        left.name,
                        right,
                        {
                            ...declared,
                            element: {
                                kind: "handle",
                                handle: "property-animation-group",
                            },
                        },
                        assigned,
                    );
                    if (bound) {
                        setRecordProperty(owner, left.name.text, bound);
                        return;
                    }
                }
            }
            if (
                !assigned &&
                (existing?.kind === "json-null" ||
                    existing?.kind === "callback" ||
                    existingMethod) &&
                (ts.isCallExpression(right) ||
                    ts.isArrowFunction(right) ||
                    ts.isFunctionExpression(right) ||
                    (ts.isBinaryExpression(right) &&
                        right.operatorToken.kind ===
                            ts.SyntaxKind.QuestionQuestionToken) ||
                    (ts.isPropertyAccessExpression(right) &&
                        (ts.isIdentifier(right.expression) ||
                            right.expression.kind ===
                                ts.SyntaxKind.ThisKeyword)) ||
                    // A handler passed in as a parameter and kept on the instance:
                    // the name already resolves to the callback the caller wrote, so
                    // the field wires to that declaration rather than to a value.
                    ts.isIdentifier(right))
            ) {
                assigned = context.compileValue(right);
            }
            if (
                assigned?.kind === "record" ||
                assigned?.kind === "callback" ||
                (assigned?.kind === "data" &&
                    (assigned.dataType?.kind === "function" ||
                        (assigned.dataType?.kind === "optional" &&
                            assigned.dataType.inner.kind === "function")))
            ) {
                if (existingMethod || existing?.kind === "callback")
                    context.fail(
                        left,
                        "Replacing a record callback requires a native function slot on a locally bound record.",
                    );
                // A shared instance keeps a field outside its struct only
                // when every instance holds the same value; rebinding it here
                // would change it for all of them.
                if (
                    owner.dataType?.kind === "struct" &&
                    context.dataTypes.isClassStruct(owner.dataType.name)
                )
                    context.fail(
                        left,
                        `Field '${left.name.text}' of a shared class instance is ` +
                            "not stored per instance, so assigning it would " +
                            "change it for every instance.",
                    );
                setRecordProperty(
                    owner,
                    left.name.text,
                    context.bindings.settleBuiltValue(assigned),
                );
                return;
            }
            if (
                owner.kind === "record" &&
                !owner.dataType &&
                !context.classOf(owner) &&
                !existing &&
                !existingMethod &&
                !owner.recordGetters?.[left.name.text]
            ) {
                if (context.isInRuntimeControlFlow())
                    context.fail(
                        expression,
                        "A compile-time record cannot be populated from runtime control flow.",
                        "static-value-required",
                    );
                setRecordProperty(
                    owner,
                    left.name.text,
                    context.bindings.pinValueToTemporary(
                        assigned ?? context.compileValue(right),
                        "record_member",
                        right,
                    ),
                );
                return;
            }
        }
    }
    if (emitStructuralPropertyAssignment(context, expression)) {
        return;
    }
    if (emitSceneLightListClear(context, expression, left)) {
        return;
    }
    if (
        ts.isIdentifier(left.expression) &&
        emitPostProcessOptionAssignment(
            context,
            expression,
            left,
            context.bindings.lookup(left.expression),
        )
    ) {
        return;
    }
    if (
        ts.isIdentifier(left.expression) &&
        emitScreenSpaceSettingAssignment(
            context,
            expression,
            left,
            context.bindings.lookup(left.expression),
        )
    ) {
        return;
    }
    if (
        ts.isIdentifier(left.expression) &&
        emitNamedMemberAssignment(
            context,
            expression,
            left.name.text,
            left,
            context.bindings.lookup(left.expression),
        )
    ) {
        return;
    }
    if (
        ts.isPropertyAccessExpression(left.expression) &&
        left.expression.name.text === "dataset" &&
        ts.isIdentifier(left.expression.expression)
    ) {
        const target = context.bindings.lookup(left.expression.expression);
        if (target.kind === "browser") {
            context.noteErasedElementWrite(left.expression, expression);
            context.eraseBrowserInstrumentation(expression.pos);
            return;
        }
    }
    if (
        ts.isPropertyAccessExpression(left.expression) &&
        left.expression.name.text === "imageProcessing" &&
        ts.isIdentifier(left.expression.expression)
    ) {
        const scene = context.bindings.lookup(left.expression.expression);
        context.expectKind(scene, "scene", left.expression.expression);
        const property = left.name.text;
        if (!SCENE_IMAGE_PROCESSING_PROPERTIES.includes(property)) {
            context.fail(
                left.name,
                `Unsupported image-processing property '${property}'.`,
            );
        }
        if (property === "toneMapping") {
            // The curve is one of the pin's own `ToneMapping` records, whose
            // WGSL the composer splices into the PBR fragment, so the
            // assignment records which record composition should read; the
            // scene keeps its name for what reads the curve at run time (a
            // lowered library's `scene_tone_mapping`).
            requireSimpleAssignment(
                context,
                expression,
                `image-processing property '${property}'`,
            );
            const value = context.compileValue(expression.right);
            if (
                value.kind !== "tone-mapping" ||
                value.staticString === undefined
            ) {
                context.fail(
                    expression.right,
                    "A scene's tone mapping is one of the pinned records: " +
                        `${toneMappingExportNames().join(", ")}.`,
                );
            }
            context.sceneManifest.selectToneMapping(
                value.staticString,
                expression.right,
            );
            context.emit({
                kind: "expression",
                code: sceneToneMappingCpp(scene.cpp, value.staticString),
            });
            return;
        }
        if (property === "toneMappingEnabled") {
            requireSimpleAssignment(
                context,
                expression,
                `image-processing property '${property}'`,
            );
            context.sceneManifest.recordToneMappingEnabledMutation();
            context.emit({
                kind: "expression",
                code: sceneToneMappingEnabledCpp(
                    scene.cpp,
                    context.compileBoolean(expression.right),
                ),
            });
            return;
        }
        context.admissions.noteTemporalRecordBoundary(
            expression,
            `authored imageProcessing.${property} writes require double-precision TAA cache-key transport`,
            "always",
        );
        context.emit({
            kind: "expression",
            code: `${numericFieldStore(context, sceneImageProcessingNumberPlace(scene.cpp, property), operator, expression.right, "float")};`,
        });
        return;
    }
    if (
        ts.isPropertyAccessExpression(left.expression) &&
        left.expression.name.text === "camera" &&
        ts.isIdentifier(left.expression.expression)
    ) {
        const scene = context.bindings.lookup(left.expression.expression);
        context.expectKind(scene, "scene", left.expression.expression);
        const property = left.name.text;
        if (property === "viewport") {
            emitCameraViewportAssignment(context, expression, scene, operator);
            return;
        }
        const nativeProperty = cameraRecordField(property);
        if (!nativeProperty) {
            context.fail(
                left.name,
                `Unsupported camera property '${property}'.`,
            );
        }
        noteCameraRecordWrite(
            context,
            scene.sceneCamera,
            property,
            expression.right,
            operator === "=",
        );
        context.emit({
            kind: "expression",
            code: `${recordAt(`${context.requireEngine(scene, expression)}.cameras`, `${scene.cpp}.camera`)}.${nativeProperty} ${operator} ${context.compileNumber(expression.right, "double")};`,
        });
        return;
    }
    if (left.expression.kind === ts.SyntaxKind.ThisKeyword) {
        // A resource field write — the engine, the scene, a material.
        // Data fields never reach here: they resolve as data paths
        // above and assign through the local that holds them.
        //
        // The first write wires the field and materializes its value once.
        // A second write remains outside the subset: it would need runtime
        // class identity and branch-sensitive field storage.
        const instance = context.compileValue(left.expression);
        const fields = instance.recordProperties;
        if (!fields) {
            context.fail(
                left,
                "'this' does not resolve to a class instance here.",
            );
        }
        const existing = fields[left.name.text];
        if (
            (existing?.classStoredField || existing?.nativeLvalue) &&
            existing.dataType &&
            operator === "="
        ) {
            storeClassField(context, existing, expression.right, left);
            return;
        }
        if (
            existing &&
            operator === "=" &&
            context.emitOptionalResourceAssignment(expression, existing)
        ) {
            return;
        }
        if (existing) {
            failClassFieldRebind(context, expression, left.name.text);
        }
        context.bindClassField(left.name, expression.right);
        writable(fields)[left.name.text] = context.compileValue(left.name);
        return;
    }
    if (
        ts.isPropertyAccessExpression(left.expression) &&
        left.expression.name.text === "target"
    ) {
        const camera = context.compileValue(left.expression.expression);
        if (camera.kind === "camera") {
            // Component writes into the camera target record (including a camera
            // stored on `this`). The synthesized record properties carry the native
            // lvalues used by reads and writes alike.
            const record = context.compileValue(left.expression);
            const component = record.recordProperties?.[left.name.text];
            if (!component || component.kind !== "number") {
                context.fail(
                    left.name,
                    `Unsupported camera target component '${left.name.text}'.`,
                );
            }
            context.emit(
                `${component.cpp} ${operator} ${context.compileNumber(expression.right, "double")};`,
            );
            return;
        }
    }
    const lightVector = left.expression;
    if (
        ts.isPropertyAccessExpression(lightVector) &&
        lightVector.name.text === "direction" &&
        context.probeEmission(() => {
            const owner = typedLightOwner(
                context,
                context.compileValue(lightVector.expression),
                lightVector.expression,
            );
            if (owner.kind !== "light") return undefined;
            emitLightVectorComponentAssignment(
                context,
                expression,
                left,
                owner,
            );
            return true;
        })
    )
        return;
    // An imported TransformNode root is represented by an AssetHandle rather
    // than a data record. Intercept its nested TRS component before the broad
    // property-owner path tries to materialize `root.rotation` as a record.
    const trsVector = ts.isPropertyAccessExpression(left.expression)
        ? sceneNodeTransformDescriptor(left.expression.name.text)
        : undefined;
    let trsOwner: Value | undefined;
    if (trsVector && ts.isPropertyAccessExpression(left.expression)) {
        const owner = left.expression.expression;
        const compiled = context.compileValue(owner);
        const root =
            expressionHasEffects(owner) ||
            (compiled.dataType?.kind === "handle" &&
                compiled.dataType.ownedEngine)
                ? context.bindings.pinValueToTemporary(
                      compiled,
                      "transform_owner",
                      owner,
                  )
                : compiled;
        trsOwner = typedLightOwner(context, root, owner);
        if (root.kind === "asset-root") {
            context.assetRegistry.assertAssetRootWritable(root, expression);
            const vector = left.expression.name.text;
            const axis = trsAxisIndex(left.name.text);
            if (axis === undefined) {
                context.fail(
                    left.name,
                    `Unsupported imported root axis '${left.name.text}'.`,
                );
            }
            const component = trsVector.components[axis];
            if (!component)
                context.fail(
                    left.name,
                    `Unsupported imported root axis '${left.name.text}'.`,
                );
            const engine = context.requireEngine(root, expression);
            const target = context.allocateTemporaryCppName(
                "asset_transform_target",
            );
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: target,
                initializer: root.cpp,
            });
            let previous: string | undefined;
            if (operator !== "=") {
                previous = context.allocateTemporaryCppName(
                    "asset_transform_component",
                );
                const vectorRead =
                    vector === "rotation"
                        ? `bbl::asset_root_rotation(${engine}, ${target})`
                        : `${recordAt(`${engine}.assets`, target)}.root_${trsVector.nativeField}`;
                context.emit({
                    kind: "declaration",
                    type: "const double",
                    name: previous,
                    initializer: `${vectorRead}.${component}`,
                });
            }
            const right = context.compileNumber(expression.right, "double");
            const replacement = previous
                ? `(${previous} ${operator.slice(0, -1)} ${right})`
                : right;
            context.emit({
                kind: "expression",
                code: `bbl::${trsVector.assetComponentSetter}(${engine}, ${target}, ${axis}u, ${replacement});`,
            });
            return;
        }
    }
    // A scene may widen the target before writing a property the narrow
    // type does not carry -- `(sphere as { material?: unknown }).material`
    // is how the corpus assigns a node material to a mesh. The cast is a
    // type-level annotation with no value, so the target it names is the
    // expression underneath it.
    const targetExpression = context.unwrap(left.expression);
    const transformComponent =
        ts.isPropertyAccessExpression(targetExpression) &&
        isTrsVectorName(targetExpression.name.text);
    if (
        ts.isIdentifier(targetExpression) ||
        (ts.isPropertyAccessExpression(targetExpression) &&
            !transformComponent) ||
        ts.isElementAccessExpression(targetExpression) ||
        ts.isCallExpression(targetExpression)
    ) {
        if (
            emitTargetPropertyAssignment(
                context,
                expression,
                left,
                targetExpression,
                operator,
            )
        )
            return;
    }

    if (left.name.text === "loopAnimation") {
        // AnimationGroup.loopAnimation is a public field upstream, and a
        // glTF group's state lives in its asset's runtime, so the write
        // takes the same writer route the group operations take.
        const group = context.compileValue(left.expression);
        context.expectKind(group, "animation-group", left.expression);
        requireSimpleAssignment(context, expression, "loopAnimation");
        if (group.animationGroupSource === "property") {
            context.emit({
                kind: "expression",
                code: `${group.cpp}->loop = ${context.compileBoolean(expression.right)};`,
            });
            return;
        }
        requireGltfGroupSource(context, group, left, "loopAnimation");
        context.reachFeature("animation:gltf-groups", left);
        context.emit({
            kind: "expression",
            code: `bbl::set_animation_loop(${context.requireEngine(
                group,
                expression,
            )}, ${group.cpp}, ${context.compileBoolean(expression.right)});`,
        });
        return;
    }

    if (left.name.text === "speedRatio") {
        // AnimationGroup.speedRatio is a public mutable field upstream, and
        // syncControllerFromGroup pushes it onto the controller whose tick
        // scales its delta by it. The write takes the same writer route
        // `loopAnimation` does.
        const group = context.compileValue(left.expression);
        context.expectKind(group, "animation-group", left.expression);
        requireSimpleAssignment(context, expression, "speedRatio");
        if (group.animationGroupSource === "property") {
            context.emit({
                kind: "expression",
                code: `${group.cpp}->speed_ratio = ${context.compileNumber(expression.right, "double")};`,
            });
            return;
        }
        requireGltfGroupSource(context, group, left, "speedRatio");
        for (const feature of GLTF_GROUP_SPEED_RATIO_FEATURES)
            context.reachFeature(feature, left);
        context.emit({
            kind: "expression",
            code: `${gltfAnimationSpeedRatioCpp(
                context.requireEngine(group, expression),
                group.cpp,
                context.compileNumber(expression.right, "double"),
            )};`,
        });
        return;
    }

    if (left.name.text === "mask") {
        // AnimationGroup.mask is the public field createAnimationGroupMask
        // fills. The mask value is compile-time, so the write hands its
        // names and mode to the loader's own resolver, which is where the
        // pin resolves them too -- the controller's `_setMask`.
        const group = gltfGroupWriteTarget(context, left, expression, "mask");
        const mask = context.compileValue(expression.right);
        context.expectKind(mask, "animation-group-mask", expression.right);
        context.reachFeature(ANIMATION_GROUP_MASK_FEATURE, left);
        context.emit({
            kind: "expression",
            code: animationGroupMaskCpp(
                context.requireEngine(group, expression),
                group.cpp,
                mask.animationGroupMask?.names ?? [],
                mask.animationGroupMask?.include === true,
            ),
        });
        return;
    }

    if (left.name.text === "currentTime") {
        // AnimationGroup.currentTime is a public mutable field upstream
        // (src/animation/animation-group.ts): the write is the whole
        // operation, and whoever drives the group applies the pose on its
        // next tick. A glTF group's time lives in its asset's runtime, so
        // the write takes the same clip-writer route the group operations
        // and `loopAnimation` above take.
        const group = context.compileValue(left.expression);
        context.expectKind(group, "animation-group", left.expression);
        requireSimpleAssignment(context, expression, "currentTime");
        const value = context.compileValue(expression.right);
        context.expectKind(value, "number", expression.right);
        if (group.animationGroupSource === "property") {
            context.emit({
                kind: "expression",
                code: propertyGroupCurrentTimeCpp(group.cpp, value.cpp),
            });
            return;
        }
        requireGltfGroupSource(context, group, left, "currentTime");
        context.reachFeature("animation:gltf-groups", left);
        context.reachFeature("animation:gltf-group-time", left);
        context.emit({
            kind: "expression",
            code: `bbl::set_animation_current_time(${context.requireEngine(
                group,
                expression,
            )}, ${group.cpp}, ${value.cpp});`,
        });
        return;
    }

    if (trsVector && ts.isPropertyAccessExpression(left.expression)) {
        // The owner is compiled rather than looked up, so a mesh read
        // out of the data model (a handle stored in a struct or array)
        // writes its transform exactly like a mesh local. Every lane write
        // below names it again, so the selected owner was pinned above.
        const mesh = trsOwner!;
        const axis = trsAxisIndex(left.name.text);
        if (axis === undefined) {
            context.fail(
                left.name,
                `Unsupported rotation axis '${left.name.text}'.`,
            );
        }
        if (mesh.kind === "light") {
            emitLightVectorComponentAssignment(context, expression, left, mesh);
            return;
        }
        if (mesh.kind === "camera") {
            const vector = left.expression.name.text;
            if (vector !== "position" && vector !== "target") {
                context.fail(
                    left.expression,
                    `A camera has no writable '${vector}' vector.`,
                );
            }
            const component = ["x", "y", "z"][axis]!;
            const engine = context.requireEngine(mesh, expression);
            context.emit({
                kind: "expression",
                code: `${recordAt(`${engine}.cameras`, mesh.cpp)}.${vector}.${component} ${operator} ${context.compileNumber(expression.right, "double")};`,
            });
            return;
        }
        if (mesh.kind === "transform-node" || mesh.kind === "scene-node") {
            const component = trsVector.components[axis];
            if (!component) {
                context.fail(
                    left.name,
                    `Unsupported ${left.expression.name.text} axis '${left.name.text}'.`,
                );
            }
            const engine = context.requireEngine(mesh, expression);
            if (mesh.kind === "scene-node") {
                context.reachFeature("scene:node-transforms", expression);
                const target = context.bindings.retainedValue(
                    mesh,
                    "scene_node_transform_target",
                ).cpp;
                let previous: string | undefined;
                if (operator !== "=") {
                    previous = context.allocateTemporaryCppName(
                        "scene_node_transform_component",
                    );
                    context.emit({
                        kind: "declaration",
                        type: `const ${trsVector.precision}`,
                        name: previous,
                        initializer: `bbl::scene_node_${trsVector.nativeField}(${engine}, ${target}).${component}`,
                    });
                }
                const replacement = numericFieldValue(
                    context,
                    previous,
                    operator,
                    expression.right,
                    trsVector.precision,
                );
                context.emit({
                    kind: "expression",
                    code: sceneNodeComponentCpp(
                        trsVector,
                        engine,
                        target,
                        axis,
                        replacement,
                    ),
                });
                return;
            }
            const vectorRead =
                `${recordAt(`${engine}.transform_nodes`, mesh.cpp)}.` +
                trsVector.nativeField;
            const current = `${vectorRead}.${component}`;
            const replacement = numericFieldValue(
                context,
                current,
                operator,
                expression.right,
                trsVector.precision,
            );
            context.emit({
                kind: "expression",
                code:
                    `bbl::${trsVector.transformNodeSetter}(${engine}, ${mesh.cpp}, ${trsVector.cppType}{` +
                    trsVector.components
                        .map((lane) =>
                            lane === component
                                ? replacement
                                : `${vectorRead}.${lane}`,
                        )
                        .join(", ") +
                    `});`,
            });
            return;
        }
        // A GaussianSplattingMesh is a SceneNode upstream, so its TRS lanes
        // are the same ones a mesh carries and `build_splat_world` composes
        // them the same way -- which is why the write is the same statement
        // over a different collection. What differs is the dirty signal: a
        // cloud's world matrix is re-derived per frame rather than cached,
        // so nothing has to be marked.
        if (mesh.kind === "splat-mesh") {
            // All three TRS lanes compose in `build_splat_world`, so a
            // component write is the same statement over a different lane.
            //
            // `rotation` is the one that needs saying. Upstream it is an
            // Euler PROXY over `rotationQuaternion` (`createEulerProxy`,
            // scene-node.ts) rather than storage of its own: a component
            // write re-applies the whole cached triple through the pin's
            // `eulerXYZToQuatTuple`. This record keeps the two lanes apart and
            // `build_splat_world` derives the quaternion from the Euler lane
            // through that same pinned writer, so the composed matrix is the
            // proxy's — and the transform bake, which is where the pin's
            // quaternion write would make the two disagree, clears both.
            if (!SPLAT_TRANSFORM_LANES.includes(left.expression.name.text)) {
                context.fail(
                    left.expression,
                    `A splat cloud's '${left.expression.name.text}' is not ` +
                        "lowered; the reached slice writes its position, " +
                        "rotation and scaling.",
                );
            }
            const component = trsVector.components[axis]!;
            const engine = context.requireEngine(mesh, expression);
            context.emit({
                kind: "expression",
                code: `${numericFieldStore(
                    context,
                    `${sceneNodeVectorCpp("splat-mesh", mesh.cpp, engine, trsVector)}.${component}`,
                    operator,
                    expression.right,
                    "float",
                )};`,
            });
            return;
        }
        context.expectKind(mesh, "mesh", left.expression.expression);
        const engine = context.requireEngine(mesh, expression);
        // A mesh's translation is kept at the pin's own width, so the
        // component spelling writes it there too: narrowing here and
        // widening back into the field would round a large-world
        // coordinate to the float32 grid, which is the whole reason the
        // field is a double.
        const statements =
            meshTransformComponentCpp(trsVector, engine, mesh.cpp, axis, {
                replacement: (current) =>
                    numericFieldValue(
                        context,
                        current,
                        operator,
                        expression.right,
                        trsVector.precision,
                    ),
                store: (place) =>
                    numericFieldStore(
                        context,
                        place,
                        operator,
                        expression.right,
                        trsVector.precision,
                    ),
            }) ??
            context.fail(
                left.name,
                `Unsupported ${left.expression.name.text} axis '${left.name.text}'.`,
            );
        for (const code of statements)
            context.emit({ kind: "expression", code });
        return;
    }

    // A property nothing above claims is, on an engine object, one the
    // program adds to it.
    if (context.engineObjectProperties.assign(expression)) return;
    requireWrittenRecordStorage(context, left);
    context.fail(left, `Unsupported property assignment '${left.getText()}'.`);
}

/**
 * A member or entry write no compile-time record takes in place (a key
 * known only at run time, a member whose value changes kind): the binding
 * holding the record takes native storage, whose stores are the data
 * model's.
 */
function requireWrittenRecordStorage(
    context: AssignmentContext,
    left: ts.Expression,
): void {
    if (
        !ts.isPropertyAccessExpression(left) &&
        !ts.isElementAccessExpression(left)
    )
        return;
    const owner = context.resolveRecordValue(left.expression);
    if (owner?.kind === "record" && !owner.dataType)
        requireHeldRecordStorage(context, owner, left, left.expression);
}

/**
 * The value `current op= right` gives a numeric field of `width`:
 * JavaScript computes it in double and rounds once at a float32 store,
 * where `float op float` would round the right side and then the result.
 */
function numericFieldValue(
    context: AssignmentContext,
    current: string | undefined,
    operator: string,
    right: ts.Expression,
    width: "float" | "double",
): string {
    if (operator === "=" || current === undefined)
        return context.compileNumber(right, width);
    const value = `${width === "float" ? `static_cast<double>(${current})` : current} ${operator.slice(0, -1)} ${context.compileNumber(right, "double")}`;
    return width === "float" ? `static_cast<float>(${value})` : `(${value})`;
}

/** The width a field write compiles its right side at: double once JavaScript's arithmetic precedes the store. */
function fieldOperandWidth(
    operator: string,
    width: "float" | "double",
): "float" | "double" {
    return operator === "=" ? width : "double";
}

/** `place op= right` at a numeric field of `width`, `right` compiled at {@link fieldOperandWidth}. */
function numericFieldStoreCpp(
    place: string,
    operator: string,
    right: string,
    width: "float" | "double",
): string {
    return operator === "=" || width === "double"
        ? `${place} ${operator} ${right}`
        : `${place} = static_cast<float>(static_cast<double>(${place}) ${operator.slice(0, -1)} ${right})`;
}

/** `place op= right` as a statement at a numeric field of `width`, by {@link numericFieldValue}'s rule. */
function numericFieldStore(
    context: AssignmentContext,
    place: string,
    operator: string,
    right: ts.Expression,
    width: "float" | "double",
): string {
    return numericFieldStoreCpp(
        place,
        operator,
        context.compileNumber(right, fieldOperandWidth(operator, width)),
        width,
    );
}

/**
 * `o.x = v` where `x` has a getter and no setter: a module is strict, so
 * the store throws a TypeError once the right side has been evaluated.
 */
function emitGetterOnlyWrite(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    key: string,
): void {
    context.emitDiscardedValue(context.compileValue(expression.right));
    context.emit({
        kind: "expression",
        code: `std::rethrow_exception(bbl::js::make_error("TypeError", ${context.cppString(`Cannot set property ${key} of #<Object> which has only a getter`)}, std::exception_ptr{}));`,
    });
}

/**
 * The C++ spelling of a property write's operator: the same five forms a
 * pinned body may state, so scene code and pinned code agree on them.
 */
function assignmentOperator(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
): string {
    const operator = PINNED_ASSIGNMENT_OPERATORS.get(
        expression.operatorToken.kind,
    );
    if (operator === undefined) {
        context.fail(
            expression.operatorToken,
            `Unsupported assignment operator '${expression.operatorToken.getText()}'.`,
        );
    }
    return operator;
}

/**
 * The group a `group.<field> = …` write names, checked the four ways every
 * such write has to be: it is a group, it came from a loader rather than
 * `createPropertyAnimationGroup`, the assignment is plain, and the glTF
 * group feature is reached. Four fields lower this way -- `loopAnimation`,
 * `speedRatio`, `mask` and `currentTime` -- and the preamble is where they
 * would otherwise disagree.
 */
function gltfGroupWriteTarget(
    context: AssignmentContext,
    left: ts.PropertyAccessExpression,
    expression: ts.BinaryExpression,
    field: string,
): Value {
    const group = context.compileValue(left.expression);
    context.expectKind(group, "animation-group", left.expression);
    requireGltfGroupSource(context, group, left, field);
    requireSimpleAssignment(context, expression, field);
    context.reachFeature("animation:gltf-groups", left);
    return group;
}

/**
 * The mesh ids one `new Set(...)` names, in the Set's own order.
 *
 * The pin's field is a `ReadonlySet<string>` and both writers upstream
 * build it the same way — `new Set(io)` in `load-babylon.ts` — so the
 * constructor is where the ids are, and reading them here is the whole
 * fold. A set built any other way keeps its refusal.
 */
function staticMeshIdSet(
    context: AssignmentContext,
    expression: ts.Expression,
): readonly string[] {
    const unwrapped = context.unwrap(
        context.resolveStaticExpression(expression),
    );
    if (
        !ts.isNewExpression(unwrapped) ||
        context.libraryGlobal(unwrapped.expression) !== "Set" ||
        unwrapped.arguments?.length !== 1
    ) {
        context.fail(
            expression,
            "A light's includedOnlyMeshIds must be `new Set(<mesh ids>)`.",
        );
    }
    return staticStringList(context, argumentAt(unwrapped, 0));
}

/** A generation-known list of strings, spreads of such lists included. */
function staticStringList(
    context: AssignmentContext,
    expression: ts.Expression,
): readonly string[] {
    // The pure probe first. It owns the array walk and the spread recursion,
    // and it also answers for a `const` array binding nothing writes through
    // — a shape a literal-only walk cannot see.
    const probed = context.staticStringElements(expression);
    if (probed) return probed;
    // The list a scene's own helper was handed: an inlined call keeps the
    // argument's value and drops its expression, so the ids ride the value.
    const carried = context.compileValue(expression).staticStrings;
    if (carried) return carried;
    context.fail(
        expression,
        "Expected a generation-known array of mesh id strings.",
    );
}

/**
 * `scene.camera.viewport = { x, y, width, height }` -- the pin's own
 * `NormalizedViewport`, written as the fraction of the render target this
 * camera draws into.
 *
 * Upstream this is a plain optional field on the Camera interface rather
 * than a factory call, so writing it IS the opt-in: the two readers
 * (`getEffectiveAspectRatio` and the render task's own viewport/scissor
 * rectangle) both ask `camera?.viewport` and take the whole-target answer
 * when it is absent.
 *
 * The four lanes are doubles for the reason every other camera scalar is:
 * `getEffectiveAspectRatio` divides `width / height` as JavaScript numbers
 * and the quotient reaches the projection writer before its float32 store.
 *
 * A lane this port cannot prove is inside the unit square refuses rather
 * than emitting: the pin's
 * render task multiplies the raw fraction by the target extent while its
 * exported `resolveCameraViewport` clamps first, so the two agree only
 * inside [0, 1] -- and this port emits the clamping one.
 */
function emitCameraViewportAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    scene: Value,
    operator: string,
): void {
    if (operator !== "=") {
        context.fail(
            expression.operatorToken,
            "Compound assignment is not supported for a camera viewport.",
        );
    }
    const literal = context.unwrap(expression.right);
    if (!ts.isObjectLiteralExpression(literal)) {
        context.fail(
            expression.right,
            "A camera viewport is the pinned record { x, y, width, height }.",
        );
    }
    const lanes = ["x", "y", "width", "height"].map((name) => {
        const member = context.objectProperty(literal, name);
        if (!member) {
            context.fail(
                literal,
                `A camera viewport requires a numeric '${name}'.`,
            );
        }
        // The agreement domain is checked, not assumed. `staticNumberValue`
        // answers `undefined` for anything it cannot fold, so refusing only an
        // out-of-range LITERAL would let `{ x: t, width: 1 - t }` through with
        // no check at all and diverge silently outside the unit square. A lane
        // this port cannot prove is inside it refuses too.
        const fraction = staticNumberValue(context, member);
        if (fraction === undefined || fraction < 0 || fraction > 1) {
            context.fail(
                member,
                `A camera viewport '${name}' must be a generation-known fraction ` +
                    "inside [0, 1]: the pinned render task multiplies the raw " +
                    "fraction by the target extent where resolveCameraViewport " +
                    "clamps it first, so the two agree only there -- and this port " +
                    "emits the clamping one.",
            );
        }
        return context.compileNumber(member, "double");
    });
    // The write invalidates the camera's replayable program: a viewport
    // changes the effective aspect ratio, so a generation-time replay of
    // this camera would otherwise bake a view-projection the scene never
    // renders through.
    noteCameraRecordWrite(
        context,
        scene.sceneCamera,
        "viewport",
        undefined,
        false,
    );
    context.emit({
        kind: "expression",
        code:
            `${recordAt(`${context.requireEngine(scene, expression)}.cameras`, `${scene.cpp}.camera`)}` +
            `.viewport = bbl::NormalizedViewport{${lanes.join(", ")}};`,
    });
}

/** Whether `left` names the pin's `EffectRenderTask.scissor`. */
function isEffectTaskScissor(
    checker: ts.TypeChecker,
    left: ts.PropertyAccessExpression,
): boolean {
    const symbol = resolvedSymbol(checker, left);
    const declaration = symbol?.valueDeclaration;
    return (
        declaration !== undefined &&
        declaredIn(symbol, "babylon") &&
        ts.isInterfaceDeclaration(declaration.parent) &&
        declaration.parent.name.text === "EffectRenderTask"
    );
}

/**
 * `task.scissor = viewport | null`: the `NormalizedViewport` the pin's
 * `execute` narrows the fullscreen pass to, read at every execute; null or
 * absent draws the whole target. The pin keeps the object and the native
 * task copies its four lanes, so the store refuses wherever the program can
 * tell the copy apart (`recordCopyObservation`). A fresh object the
 * assignment alone receives (`yieldsFreshObject`) has no other handle, so
 * nothing can.
 */
function emitEffectTaskScissorAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
    task: Value,
): void {
    requireSimpleAssignment(context, expression, "EffectRenderTask.scissor");
    const { checker } = context;
    const declared = checker.getTypeAtLocation(left);
    const lanes = ["x", "y", "width", "height"];
    const source = checker.getNonNullableType(
        checker.getTypeAtLocation(expression.right),
    );
    // A null or undefined value keeps no object; a fresh one whose
    // assignment's own value is discarded is held by the task alone.
    const statement = outermostWrapper(expression);
    const sole =
        statement.parent !== undefined &&
        valueConsumer(statement).kind === "discarded" &&
        yieldsFreshObject(checker, expression.right);
    const observed =
        source.flags & ts.TypeFlags.Never || sole
            ? undefined
            : recordCopyObservation(
                  context,
                  source,
                  checker.getNonNullableType(declared),
                  lanes,
                  checker
                      .getPropertiesOfType(source)
                      .some((property) => !lanes.includes(property.name)),
                  undefined,
                  "sole",
              );
    if (observed)
        context.fail(
            expression,
            `EffectRenderTask.scissor keeps the object it is given, which the native task copies, and ${observed}.`,
        );
    const type = context.dataTypes.requireFromTsType(
        declared,
        left,
        "EffectRenderTask.scissor",
    );
    const optional = type.kind === "optional";
    const record = optional ? type.inner : type;
    if (record.kind !== "struct")
        context.fail(
            expression.right,
            "EffectRenderTask.scissor requires a represented NormalizedViewport record.",
        );
    const fields = context.dataTypes.structFields(record.name, left);
    const held = context.allocateTemporaryCppName("scissor");
    context.emit({
        kind: "declaration",
        type: "const auto&",
        name: held,
        initializer: context.dataLowerer.compileForSink(expression.right, type),
    });
    const access = `${optional ? `(*${held})` : held}${context.dataTypes.memberAccess(record.name)}`;
    const viewport = `bbl::NormalizedViewport{${lanes
        .map((name) => {
            const field = fields.find(
                (candidate) =>
                    candidate.sourceName === name &&
                    candidate.type.kind === "number",
            );
            if (!field)
                context.fail(
                    expression.right,
                    `EffectRenderTask.scissor requires a numeric '${name}'.`,
                );
            return `${access}${field.name}`;
        })
        .join(", ")}}`;
    const present = context.dataTypes.slotPresentCpp(type, held);
    context.reachFeature("effect:task-scissor", expression);
    context.emit({
        kind: "expression",
        code:
            `${recordAt(`${context.requireEngine(task, expression)}.frame_tasks`, task.cpp)}.effect_scissor = ` +
            (present
                ? `${present} ? std::optional<bbl::NormalizedViewport>{${viewport}} : std::nullopt;`
                : `${viewport};`),
    });
}

/**
 * A boolean expression's value where it is assigned: a condition is its
 * operand's truthiness, which for a boolean is the value itself.
 */
function requireSimpleAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    target: string,
): void {
    if (expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) {
        context.fail(
            expression.operatorToken,
            `Compound assignment is not supported for ${target}.`,
        );
    }
}

import ts from "typescript";
import {
    isEffectTaskMethodName,
    reachEffectTaskMethod,
    requireEffectTaskMethodOwner,
    requireEffectTaskWrapper,
} from "./effect-task-methods.js";
import {
    argumentAt,
    expressionHasEffects,
    unwrapExpression,
    outermostWrapper,
    valueConsumer,
} from "./syntax.js";
import { yieldsFreshObject } from "./fresh-records.js";
import { emitAudioPropertyAssignment } from "./audio-surface.js";
import { emitMediaStreamAssignment } from "./media-streams.js";
import { emitBrowserFileAssignment } from "./browser-file.js";
import { TEXTURE_UV_PROPERTIES } from "../lowering/standard-uv-transform-lowerer.js";
import { requireGltfGroupSource } from "./intrinsics/animation.js";
import { emitParticleBufferWrite } from "./particle-buffer.js";
import {
    PARTICLE_SCALARS,
    recordParticleScalar,
    recordParticleTexture,
    type ParticleScalar,
} from "./intrinsics/particle.js";
import { emitFrozenParticleSheetAssignment } from "./particle-sheet.js";
import { booleanCondition, staticNumberValue } from "./option-helpers.js";
import { staticTableEntry, type TableOption } from "./table-options.js";
import { propertyNeverRead } from "./unread-properties.js";
import { unlessRefused } from "./compile-error.js";

/**
 * A mesh's primitive state fields: the topology's native name, and the
 * cull and front-face flags (`cullMode: "none"` disables culling,
 * `frontFace: "cw"` flips the winding). Only uint32 strip indices exist.
 */
const meshPrimitiveOptions: Readonly<Record<string, TableOption>> = {
    topology: {
        table: {
            "triangle-list": "bbl::MeshTopology::triangles",
            "point-list": "bbl::MeshTopology::points",
            "line-list": "bbl::MeshTopology::lines",
            "line-strip": "bbl::MeshTopology::line_strip",
        },
        refusal: (topology) => `Unrepresented mesh topology '${topology}'.`,
        name: "mesh topology",
        label: "topology",
    },
    cullMode: {
        table: { none: "true", back: "false" },
        refusal: "Unrepresented mesh primitive field or value.",
        name: "mesh cull mode",
        label: "cull_mode",
    },
    frontFace: {
        table: { cw: "true", ccw: "false" },
        refusal: "Unrepresented mesh primitive field or value.",
        name: "mesh front face",
        label: "front_face",
    },
    stripIndexFormat: {
        table: { uint32: "" },
        refusal: "Unrepresented mesh primitive field or value.",
        name: "mesh strip index format",
        label: "strip_index_format",
    },
};
import { surfaceResizeFunction } from "./surface-pixel-ratio.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { PINNED_ASSIGNMENT_OPERATORS } from "../lowering/pinned-operators.js";
import { unwrappedIdentifier } from "./syntax.js";
import { unionMembers } from "./type-facts.js";
import { ERROR_CLASS_FIELDS } from "./error-values.js";
import {
    declaredIn,
    isGlobalUndefined,
    libraryName,
    resolvedSymbol,
} from "./symbols.js";
import { recordCopyObservation } from "./record-observations.js";
import {
    emitDeterministicRandomInstall,
    type DeterministicRandomContext,
} from "./deterministic-random.js";
import { noteCameraRecordWrite } from "./intrinsics/camera.js";
import {
    absentReceiverMessage,
    cameraRecordField,
    fieldLocation,
} from "./properties.js";
import { compileRenderTextureValue } from "./intrinsics/engine-options.js";
import {
    compileNormalInput,
    SSAO_RECORD_FIELDS,
    ssaoRecordCpp,
    ssaoRecordOf,
} from "./intrinsics/ssao-options.js";
import { postProcessParamSlot } from "../post-process-effects.js";
import {
    ANIMATION_GROUP_MASK_FEATURE,
    animationGroupMaskCpp,
    LIGHT_PARENT_FEATURE,
    LIGHT_PARENT_KINDS,
    lightParentCpp,
    postProcessParamCpp,
    propertyGroupCurrentTimeCpp,
    rectAreaLightEmissionCpp,
    unprocessedAreaLightImageCpp,
} from "../engine-operations.js";
import {
    SCREEN_SPACE_SCALAR_SETTINGS,
    nativeSettingName,
    screenSpaceDeclaresOption,
} from "../pinned-screen-space.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import {
    appendedMaterialPlugins,
    emitMaterialPluginResources,
    foldMaterialPluginElement,
    foldMaterialPluginList,
} from "./material-plugin.js";
import {
    isTrsVectorName,
    meshTransformComponentCpp,
    sceneNodeComponentCpp,
    sceneNodeTransformDescriptor,
    sceneNodeVectorCpp,
    SPLAT_TRANSFORM_LANES,
} from "../scene-node-transform-descriptor.js";
import { lightKindFacts } from "./types.js";
import type { AssetMeshWalk, Feature, LightKind, Value } from "./types.js";
import {
    isStoredTextureHandle,
    setPbrTextureCpp,
    storedTextureCpp,
    type PbrTextureSlot,
} from "./pbr-texture-slots.js";
import {
    absenceOfNull,
    staticKeyOf,
    knownCondition,
    optionalPresentCpp,
    optionalValueCpp,
    staticBooleanOf,
} from "./values/model.js";
import { recordAt } from "./record-access.js";
import { isPinnedType, typeImpliedFacts } from "./data-types.js";
import { isShaderMaterialType } from "./shader-derivations.js";
export { isTrsVectorName } from "../scene-node-transform-descriptor.js";

interface TargetPropertyAssignment {
    expression: ts.BinaryExpression;
    left: ts.PropertyAccessExpression;
    targetExpression: ts.Expression;
    target: Value;
    property: string;
    operator: ReturnType<typeof assignmentOperator>;
}

function compileMeshPrimitiveState(
    context: AssignmentContext,
    expression: ts.Expression,
): string {
    const node = context.unwrap(expression);
    if (ts.isConditionalExpression(node))
        return context.dataLowerer.selectArms(node, (arm) =>
            compileMeshPrimitiveState(context, arm),
        );
    if (isGlobalUndefined(context.checker, node))
        return "std::optional<bbl::MeshPrimitiveState>{}";
    const object = node;
    if (!ts.isObjectLiteralExpression(object))
        return context.fail(
            node,
            "Mesh primitive state requires a literal partial or undefined.",
        );
    let topology = "bbl::MeshTopology::triangles",
        cull = "std::nullopt",
        front = "std::nullopt";
    for (const property of object.properties) {
        if (
            !ts.isPropertyAssignment(property) &&
            !ts.isShorthandPropertyAssignment(property)
        )
            return context.fail(
                property,
                "Mesh primitive state requires named fields.",
            );
        const key = context.propertyName(property.name);
        const value = ts.isPropertyAssignment(property)
            ? property.initializer
            : property.name;
        const option =
            key !== undefined &&
            Object.prototype.hasOwnProperty.call(meshPrimitiveOptions, key)
                ? meshPrimitiveOptions[key]!
                : context.fail(
                      property,
                      "Unrepresented mesh primitive field or value.",
                  );
        const spelling = staticTableEntry(context, option, value);
        if (key === "topology") topology = spelling;
        else if (key === "cullMode") cull = spelling;
        else if (key === "frontFace") front = spelling;
    }
    return `std::optional<bbl::MeshPrimitiveState>{bbl::MeshPrimitiveState{${topology}, ${cull}, ${front}}}`;
}

/** Only the pin's primitive cache bits can be represented by native pipeline state. */
function validateMeshPrimitiveFeatures(
    context: AssignmentContext,
    expression: ts.Expression,
): void {
    const node = context.unwrap(context.resolveStaticExpression(expression));
    if (ts.isConditionalExpression(node)) {
        validateMeshPrimitiveFeatures(context, node.whenTrue);
        validateMeshPrimitiveFeatures(context, node.whenFalse);
        return;
    }
    if (isGlobalUndefined(context.checker, node)) return;
    const value = staticNumberValue(context, node);
    // gltf-feature-primitive owns winding, topology and uint32-strip in bits11–15.
    // Lower bits select shader inputs and require their own resource/variant admission.
    if (
        value === undefined ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > 0xf800 ||
        (value & ~0xf800) !== 0
    )
        context.fail(
            expression,
            "Mesh primitive features require static primitive cache bits or undefined; arbitrary shader-feature masks are not represented.",
        );
}

function emitTargetPropertyAssignment(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    left: ts.PropertyAccessExpression,
    targetExpression: ts.Expression,
    operator: ReturnType<typeof assignmentOperator>,
): boolean {
    // Resource identity can travel through compile-time records and tuples
    // (`lighting.sun.shadowGenerator`, `track.ground.receiveShadows`) just as
    // it can through a local. Compile the complete owner path so the same
    // assignment table serves both spellings.
    const rawTarget = ts.isIdentifier(targetExpression)
        ? context.bindings.lookup(targetExpression)
        : context.compileValue(targetExpression);
    let target = context.dataLowerer.narrowOptional(
        rawTarget,
        targetExpression,
    );
    if (target.dataType?.kind === "handle" && target.dataType.ownedEngine)
        target = context.bindings.pinValueToTemporary(
            target,
            "property_target",
            targetExpression,
        );
    target = typedLightOwner(context, target, targetExpression);
    const property = left.name.text;
    if (
        target.kind === "mesh" &&
        ["_topology", "_primitiveFeatures", "_primitive"].includes(property)
    ) {
        requireSimpleAssignment(context, expression, `Mesh.${property}`);
        if (property === "_primitiveFeatures")
            validateMeshPrimitiveFeatures(context, expression.right);
        const field =
            property === "_topology"
                ? "topology_index"
                : property === "_primitiveFeatures"
                  ? "primitive_features"
                  : "primitive_override";
        const value =
            property === "_primitive"
                ? compileMeshPrimitiveState(context, expression.right)
                : `bbl::js::Nullable<double>(${context.dataLowerer.compileForSink(
                      expression.right,
                      {
                          kind: "optional",
                          inner: { kind: "number" },
                      },
                  )}).to_optional()`;
        context.emit({
            kind: "expression",
            code: `${recordAt(`${context.requireEngine(target, expression)}.meshes`, target.cpp)}.${field} = ${value};`,
        });
        return true;
    }
    if (target.kind === "task" && isEffectTaskMethodName(property)) {
        requireSimpleAssignment(
            context,
            expression,
            `EffectRenderTask.${property}`,
        );
        requireEffectTaskMethodOwner(context, target, expression);
        requireEffectTaskWrapper(
            context,
            expression,
            targetExpression,
            property,
        );
        reachEffectTaskMethod(context, expression);
        const method = context.dataLowerer.compileForSink(expression.right, {
            kind: "function",
            parameters: [],
            identity: true,
        });
        context.emit({
            kind: "expression",
            code: `bbl::set_effect_task_method(${context.requireEngine(target, expression)}, ${target.cpp}, ${property === "dispose"}, ${method});`,
        });
        return true;
    }
    if (
        target.kind === "task" &&
        target.effectTask &&
        isEffectTaskScissor(context.checker, left)
    ) {
        emitEffectTaskScissorAssignment(context, expression, left, target);
        return true;
    }
    // `RenderTask.enabled` is the app's own execute gate beside the Task
    // one; absent reads as on.
    const renderGate =
        property === "enabled" &&
        (target.renderTask === true ||
            factsTypedAt(context.checker, targetExpression)?.renderTask ===
                true);
    if (
        target.kind === "task" &&
        (property === "executionEnabled" || renderGate)
    ) {
        requireSimpleAssignment(
            context,
            expression,
            renderGate ? "RenderTask.enabled" : "Task.executionEnabled",
        );
        const gate = `bbl::js::Nullable<bool>(${context.dataLowerer.compileForSink(expression.right, { kind: "optional", inner: { kind: "boolean" } })})`;
        context.emit({
            kind: "expression",
            code: `${recordAt(`${context.requireEngine(target, expression)}.frame_tasks`, target.cpp)}.${renderGate ? `render_enabled = ${gate}.value_or(true)` : `execution_enabled = ${gate}.to_optional()`};`,
        });
        return true;
    }
    if (
        target.kind === "compute-task" &&
        ["dispose", "name", "executionEnabled"].includes(property)
    ) {
        requireSimpleAssignment(context, expression, `ComputeTask.${property}`);
        const field =
            property === "executionEnabled" ? "execution_enabled" : property;
        const type: import("./data-types.js").DataType =
            property === "dispose"
                ? { kind: "function", parameters: [], identity: true }
                : property === "name"
                  ? { kind: "string" }
                  : { kind: "boolean" };
        context.emit({
            kind: "expression",
            code: `bbl::compute_task_${field}(${target.cpp}) = ${context.dataLowerer.compileForSink(expression.right, type)};`,
        });
        return true;
    }
    if (target.kind === "engine" && property === "maxDevicePixelRatio") {
        requireSimpleAssignment(
            context,
            expression,
            "SurfaceContext.maxDevicePixelRatio",
        );
        // Only an application realm presents a DOM canvas whose backing store a cap sizes.
        if (!context.options.workers) throw new ApplicationRealmRequired();
        // The owner is evaluated before the assigned value.
        const surface = context.allocateTemporaryCppName("surface_owner");
        context.emit({
            kind: "declaration",
            type: "auto&",
            name: surface,
            initializer: target.cpp,
            attributes: "[[maybe_unused]] ",
        });
        const cap = context.compileNumber(expression.right, "double");
        context.emit({
            kind: "expression",
            code: `bbl::set_surface_max_device_pixel_ratio(${surface}, ${cap}, &${surfaceResizeFunction(context)});`,
        });
        return true;
    }
    if (target.kind === "engine" && property === "_renderFn") {
        requireSimpleAssignment(context, expression, "engine._renderFn");
        emitEngineRenderFunctionWrite(context, target, expression);
        return true;
    }
    if (target.kind === "compute-dispatch" && property === "enabled") {
        requireSimpleAssignment(context, expression, "ComputeDispatch.enabled");
        context.emit({
            kind: "expression",
            code: `bbl::compute_dispatch_enabled(${target.cpp}) = ${context.dataLowerer.compileForSink(expression.right, { kind: "boolean" })};`,
        });
        return true;
    }
    const handler0 = targetPropertyHandlers0.get(property);
    if (
        handler0?.(context, {
            expression,
            left,
            targetExpression,
            target,
            property,
            operator,
        })
    )
        return true;

    if (
        target.kind === "node-particle-system" &&
        (PARTICLE_SCALARS as readonly string[]).includes(property)
    ) {
        emitNodeParticleScalarAssignment(
            context,
            expression,
            left,
            target,
            property,
        );
        return true;
    }
    const handler1 = targetPropertyHandlers1.get(property);
    if (
        handler1?.(context, {
            expression,
            left,
            targetExpression,
            target,
            property,
            operator,
        })
    )
        return true;

    if (target.kind === "texture" && property in textureRecordFields) {
        context.admissions.noteNodeInputAdmissionFailure(
            expression,
            "Node input bindings do not represent texture producer metadata mutation; configure the texture at construction.",
        );
        const field = textureRecordFields[property]!;
        requireSimpleAssignment(context, expression, `texture ${property}`);
        // A `loadTexture2D` image takes these writes too: upstream one
        // `Texture2D` carries them whatever built it, and the PBR lightmap
        // extension reads `uAng` back off a loaded texture to pick its V-flip
        // arm. The record member is one level down there (`FileTexture::data`
        // is the `TextureData` a pixels texture IS), which is the only
        // difference the write sees.
        const owner = target.pixelsTexture
            ? target.cpp
            : target.textureStorage === "file"
              ? `${target.cpp}.data`
              : undefined;
        if (owner === undefined) {
            context.fail(
                left,
                `Reached '${property}' writes land on a ` +
                    "createTexture2DFromPixels or loadTexture2D texture; a solid " +
                    "colour and a render attachment carry no transform this port " +
                    "reads back.",
            );
        }
        if (context.boundPixelsTextures.has(target.cpp)) {
            context.fail(
                left,
                `'${property}' is written after this texture was bound ` +
                    "to a material, where the slot already took its " +
                    "copy. Upstream binds one object, so the write " +
                    "would reach the material there and not here.",
            );
        }
        // Compiled once and reused by the record store below: asking a
        // second time would emit the value's own lowering twice.
        const rendered =
            field.value === "boolean"
                ? context.compileBoolean(expression.right)
                : context.compileNumber(expression.right, "double");
        if (property === "invertY") {
            // The one boolean in `TEXTURE_UV_PROPERTIES`, which is why the
            // refusal below can name it.
            if (knownCondition(rendered) === undefined) {
                context.fail(
                    expression.right,
                    "A texture's `invertY` is composition input — the lightmap " +
                        "extension folds it against `uAng` — so it settles at " +
                        "generation.",
                );
            }
            writable(target).textureObjectInvertY =
                knownCondition(rendered) === true;
        } else if (property === "uAng") {
            // The value reaches composition as well as the record: the pinned
            // lightmap `detect` compares it against `Math.PI`. A write that
            // does not settle still emits, and the consumer that needs it
            // refuses by name rather than reading a stale zero here.
            const folded = staticNumberValue(context, expression.right);
            if (folded !== undefined) writable(target).textureUvAng = folded;
        }
        context.emit({
            kind: "expression",
            code: `${owner}.${field.record} = ${rendered};`,
        });
        return true;
    }
    const handler2 = targetPropertyHandlers2.get(property);
    if (
        handler2?.(context, {
            expression,
            left,
            targetExpression,
            target,
            property,
            operator,
        })
    )
        return true;

    if (
        property === "visible" &&
        ["scene-node", "transform-node", "asset-root"].includes(target.kind)
    ) {
        requireSimpleAssignment(context, expression, "SceneNode visible");
        context.reachFeature("scene:node-transforms", expression);
        const engine = context.requireEngine(target, expression);
        const node = context.allocateTemporaryCppName(
            "scene_node_visibility_target",
        );
        context.emit({
            kind: "declaration",
            type: "const auto",
            name: node,
            initializer: target.cpp,
        });
        const value = context.compileForDataSink(expression.right, {
            kind: "optional",
            inner: { kind: "boolean" },
            undefinedOnly: true,
        });
        context.emit({
            kind: "expression",
            code: `bbl::scene_node_visibility(${engine}, ${node}) = ${value};`,
        });
        return true;
    }
    const recordField = recordFieldAssignments.find(
        (candidate) =>
            candidate.kind === target.kind && candidate.property === property,
    );
    if (recordField) {
        const family =
            recordField.kind === "material"
                ? materialFamily(context, target, left.expression)
                : undefined;
        if (recordField.kind === "material") {
            // A member the pin reads on one family only is a plain own
            // property on the other: the write evaluates and stores nothing
            // a draw reads (a read of it refuses rather than answering).
            if (family && INERT_MATERIAL_MEMBERS.get(family)?.has(property)) {
                context.emitDiscardedValue(
                    context.compileValue(expression.right),
                );
                return true;
            }
            if (!materialFieldHolds(recordField.materialFamily, family)) {
                context.fail(
                    left,
                    `Material ${property} requires a ${recordField.materialFamily} material; ` +
                        `received ${family ?? "a material without a known family"}.`,
                );
            }
        }
        if (recordField.feature) {
            context.reachFeature(recordField.feature, expression);
        }
        if (recordField.simpleOnly) {
            requireSimpleAssignment(
                context,
                expression,
                `${recordField.kind} ${recordField.property}`,
            );
        }
        const record = recordAt(
            `${context.requireEngine(target, expression)}.${recordField.collection}`,
            target.cpp,
        );
        if (
            recordField.kind === "material" &&
            recordField.source &&
            typeof recordField.field === "string" &&
            !propertyNeverRead(
                context.program,
                context.checker,
                recordField.property,
            )
        ) {
            // The number the property holds after the write, an absent one
            // reading as undefined (NaN to a compound operator), stored in
            // the lane and, at the writer's width, in its field.
            const lane = `${record}.${recordField.source}`;
            const field = recordField.field;
            const store = (value: string): string =>
                `${record}.${field} = static_cast<float>(*(${lane} = ${value}));`;
            if (operator === "=")
                context.emit({
                    kind: "expression",
                    code: store(
                        context.compileNumber(expression.right, "double"),
                    ),
                });
            else
                context.dataLowerer.emitNumericCompound(
                    expression.left,
                    expression.right,
                    operator,
                    lane,
                    `${lane}.value_or(std::numeric_limits<double>::quiet_NaN())`,
                    store,
                    false,
                );
            return true;
        }
        if (recordField.value === "number2") {
            const elements = context.unwrap(
                context.resolveStaticExpression(expression.right),
            );
            const fields = recordField.field;
            if (
                !ts.isArrayLiteralExpression(elements) ||
                elements.elements.length !== 2 ||
                typeof fields === "string"
            ) {
                context.fail(
                    expression.right,
                    `Reached ${recordField.kind} ${recordField.property} ` +
                        "takes a two-element array literal.",
                );
            }
            for (const [index, field] of fields.entries()) {
                const value = context.captureNativeExpression(() =>
                    context.compileNumber(
                        elements.elements[index]!,
                        recordField.scalarPrecision ?? "float",
                    ),
                );
                context.emit({
                    kind: "expression",
                    code: `${record}.${field} = ` + `${value.cpp};`,
                });
                if (recordField.kind === "material") {
                    const bindings =
                        target.materialUboArrayFields ??
                        (writable(target).materialUboArrayFields =
                            new EmissionMap());
                    bindings.set(field, value);
                }
            }
            return true;
        }
        if (typeof recordField.field !== "string") {
            context.fail(
                expression,
                `Reached ${recordField.kind} ${recordField.property} ` +
                    "names a field pair with a scalar value.",
            );
        }
        const colorArray =
            recordField.kind === "material"
                ? MATERIAL_COLOR_ARRAYS.get(recordField.property)
                : undefined;
        if (colorArray) {
            const { property } = colorArray;
            const channelsRequired = colorChannelsRequired(
                property,
                colorArray.channels,
            );
            context.admissions.noteMaterialColorRenderBoundary(
                expression,
                "whole color replacement after registration",
            );
            const shape = context.resolveStaticExpression(expression.right);
            const legacyTuple =
                (!ts.isArrayLiteralExpression(
                    context.unwrap(expression.right),
                ) &&
                    context.checker.isTupleType(
                        context.checker.getTypeAtLocation(expression.right),
                    )) ||
                (ts.isIdentifier(expression.right) &&
                    context.bindings.lookupOptional(expression.right)?.kind ===
                        "tuple");
            // A `{ r, g, b }` object falls through to `compileColor3`,
            // which refuses it: the pin's `diffuseColor` is a number tuple.
            if (legacyTuple) {
                if (property !== "diffuseColor")
                    context.fail(expression.right, channelsRequired);
                context.admissions.noteLegacyDiffuseColorWrite(
                    expression.right,
                );
            } else if (!ts.isObjectLiteralExpression(shape)) {
                // A named or returned array can also be mutated through its other
                // owner. A fresh literal has no external alias until a getter is read.
                if (
                    !ts.isArrayLiteralExpression(
                        context.unwrap(expression.right),
                    )
                ) {
                    context.admissions.noteMaterialColorRead(property);
                }
                const owner = context.allocateTemporaryCppName(
                    "material_color_owner",
                );
                context.emit({
                    kind: "declaration",
                    type: "const auto",
                    name: owner,
                    initializer: target.cpp,
                });
                const literal = context.unwrap(expression.right);
                let values: string;
                if (
                    ts.isArrayLiteralExpression(literal) &&
                    literal.elements.some(ts.isSpreadElement)
                ) {
                    const lanes = context.dataLowerer.spreadLaneValues(
                        literal.elements,
                        (element) =>
                            context.bindings.pinValueToTemporary(
                                context.compileValue(element),
                                "color_lane",
                                element,
                            ),
                        channelsRequired,
                        (lane, spread) =>
                            context.bindings.pinValueToTemporary(
                                lane,
                                "color_lane",
                                spread,
                            ),
                    );
                    if (lanes.length !== colorArray.channels)
                        context.fail(expression.right, channelsRequired);
                    values = context.dataLowerer.compileKnownValueForSink(
                        {
                            kind: "tuple",
                            cpp: "",
                            tupleElements: lanes.map(({ value }) => value),
                        },
                        { kind: "vector", element: { kind: "number" } },
                        expression.right,
                    );
                } else {
                    if (
                        ts.isArrayLiteralExpression(shape) &&
                        shape.elements.length !== colorArray.channels
                    )
                        context.fail(expression.right, channelsRequired);
                    values = context.compileForDataSink(expression.right, {
                        kind: "vector",
                        element: { kind: "number" },
                    });
                }
                context.emit({
                    kind: "expression",
                    code: materialColorArrayCpp(
                        colorArray,
                        context.requireEngine(target, expression),
                        owner,
                        values,
                    ),
                });
                // The pin composes a PBR factor's presence.
                if (property === "baseColorFactor")
                    context.sceneManifest.recordPbrStateWrite(target, {
                        baseColorFactor: true,
                    });
                return true;
            }
        }
        if (recordField.value === "color4")
            context.fail(
                expression.right,
                colorChannelsRequired(recordField.property, 4),
            );
        const fieldOperator = recordField.simpleOnly ? "=" : operator;
        const fieldWidth =
            recordField.collection === "cameras" ? "double" : "float";
        const compiled = context.captureNativeExpression(() =>
            recordField.value === "color3"
                ? context.compileColor3(expression.right)
                : recordField.value === "boolean"
                  ? context.compileBoolean(expression.right)
                  : recordField.value === "condition"
                    ? booleanCondition(context, expression.right)
                    : recordField.value === "optional-boolean"
                      ? context.compileForDataSink(expression.right, {
                            kind: "optional",
                            inner: { kind: "boolean" },
                            undefinedOnly: true,
                        })
                      : context.compileNumber(
                            expression.right,
                            fieldOperandWidth(fieldOperator, fieldWidth),
                        ),
        );
        const value = compiled.cpp;
        const stored = recordField.invert ? `!(${value})` : value;
        if (recordField.kind === "material" && recordField.value === "color3") {
            const bindings =
                target.materialUboArrayFields ??
                (writable(target).materialUboArrayFields = new EmissionMap());
            bindings.set(recordField.field, { ...compiled, cpp: stored });
        }
        context.emit({
            kind: "expression",
            code:
                recordField.value === "number"
                    ? `${numericFieldStoreCpp(`${record}.${recordField.field}`, fieldOperator, stored, fieldWidth)};`
                    : `${record}.${recordField.field} ${fieldOperator} ${stored};`,
        });
        if (
            recordField.kind === "material" &&
            recordField.property === "diffuseColor"
        ) {
            // This tuple adapter has no numeric-array identity. Its render
            // field must not be replaced later by the factory's array.
            context.emit({
                kind: "expression",
                code: `${record}.source_diffuse_color.reset();`,
            });
        }
        if (recordField.kind === "material") {
            const plain =
                expression.operatorToken.kind === ts.SyntaxKind.EqualsToken;
            recordMaterialFieldStore(
                context.sceneManifest,
                target,
                recordField.property,
                family,
                plain && recordField.property === "alpha"
                    ? staticNumberValue(context, expression.right)
                    : plain
                      ? knownCondition(value)
                      : undefined,
                plain,
            );
        }
        return true;
    }

    if (target.kind === "camera" && property === "target") {
        requireSimpleAssignment(context, expression, "camera target");
        // The program records the target the constructor gave; a later
        // write is not one of its scalar properties, so it invalidates.
        noteCameraRecordWrite(context, target, "target", undefined, false);
        context.emit({
            kind: "expression",
            code: cameraTargetWrite(
                recordAt(
                    `${context.requireEngine(target, expression)}.cameras`,
                    target.cpp,
                ),
                context.compileVec3(expression.right, "double"),
            ),
        });
        return true;
    }

    if (target.kind === "camera") {
        const nativeProperty = cameraRecordField(property);
        if (nativeProperty) {
            noteCameraRecordWrite(
                context,
                target,
                property,
                expression.right,
                expression.operatorToken.kind === ts.SyntaxKind.EqualsToken,
            );
            context.emit({
                kind: "expression",
                code: `${recordAt(`${context.requireEngine(target, expression)}.cameras`, target.cpp)}.${nativeProperty} ${operator} ${context.compileNumber(expression.right, "double")};`,
            });
            return true;
        }
    }

    if (target.kind === "light" && property === "parent") {
        requireSimpleAssignment(context, expression, "light parent");
        const parent =
            context.unwrap(expression.right).kind === ts.SyntaxKind.NullKeyword
                ? undefined
                : context.compileValue(expression.right);
        // `createLightBase` gives every light the SceneNode world-matrix
        // state, so `parent` composes the light's world under the node's
        // exactly as it does for a mesh child; null is an invalid handle.
        if (parent) {
            if (!LIGHT_PARENT_KINDS.includes(parent.kind))
                context.fail(
                    expression.right,
                    "A light parent requires a mesh, a transform node, an imported transform root or null.",
                );
            context.expectSameEngine(target, parent, expression);
            if (parent.kind === "asset-root")
                context.assetRegistry.assertAssetRootWritable(
                    parent,
                    expression,
                );
        }
        context.reachFeature(LIGHT_PARENT_FEATURE, expression);
        context.emit({
            kind: "expression",
            code: lightParentCpp(
                context.requireEngine(target, expression),
                target.cpp,
                parent?.cpp,
            ),
        });
        return true;
    }

    if (
        target.kind === "light" &&
        target.lightKind === "rectArea" &&
        property === "emissionTexture"
    ) {
        // rect-area-light.ts's `emissionTexture` accessor: store, and bump
        // the light version on a change. Any Texture2D is accepted, as the
        // pin's accessor accepts it; one processAreaLightTexture did not
        // produce is marked unprocessed, which `enableRectAreaLights`'s
        // guards refuse natively once a scene packs it.
        requireSimpleAssignment(context, expression, "light emissionTexture");
        const image =
            context.unwrap(expression.right).kind === ts.SyntaxKind.NullKeyword
                ? undefined
                : context.compileValue(expression.right);
        if (image) {
            if (image.kind !== "area-light-image")
                context.expectKind(image, "texture", expression.right);
            context.expectSameEngine(target, image, expression);
        }
        context.emit({
            kind: "expression",
            code: rectAreaLightEmissionCpp(
                context.requireEngine(target, expression),
                target.cpp,
                image &&
                    (image.kind === "area-light-image"
                        ? image.cpp
                        : unprocessedAreaLightImageCpp(image.cpp)),
            ),
        });
        return true;
    }
    const scalarSetter = lightSetter(target, property, "scalar");
    if (scalarSetter) {
        // The pin recomputes the cone cosine from the JavaScript-number
        // angle and rounds only at its own UBO store, so the value stays
        // double across this boundary exactly as it does at creation. A
        // compound write reads the accessor's getter, which returns the
        // stored double, then runs its setter.
        const engine = context.requireEngine(target, expression);
        context.emit({
            kind: "expression",
            code: lightSetterCpp(
                scalarSetter,
                engine,
                target.cpp,
                numericFieldValue(
                    context,
                    `${recordAt(`${engine}.lights`, target.cpp)}.${property}`,
                    operator,
                    expression.right,
                    "double",
                ),
            ),
        });
        return true;
    }

    const direct = directPropertyAssignment(target, property);
    if (direct) {
        if (!direct.supportsCompound) {
            requireSimpleAssignment(
                context,
                expression,
                `${target.kind} ${property}`,
            );
        }
        const place = `${recordAt(`${context.requireEngine(target, expression)}.${direct.collection}`, target.cpp)}.${direct.nativeProperty}`;
        context.emit({
            kind: "expression",
            code:
                direct.valueKind === "color3"
                    ? `${place} ${operator} ${context.compileColor3(expression.right)};`
                    : `${numericFieldStore(
                          context,
                          place,
                          operator,
                          expression.right,
                          directPropertyPrecision(direct),
                      )};`,
        });
        return true;
    }
    return false;
}

function emitLocalMatrixAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    // A widened clone is a mesh or imported-root clone (a standalone
    // TransformNode clone throws); native holds neither as a raw matrix.
    if (
        (target.kind === "asset-root" ||
            (target.kind === "scene-node" && target.sceneNodeClone)) &&
        property === "_localMatrix"
    ) {
        requireSimpleAssignment(
            context,
            expression,
            "imported root local matrix",
        );
        if (
            !isGlobalUndefined(
                context.checker,
                context.unwrap(expression.right),
            )
        ) {
            context.fail(
                expression.right,
                "An imported root or its clone only exposes clearing _localMatrix with undefined.",
            );
        }
        context.assetRegistry.assertAssetRootWritable(target, expression);
        // loadGltf's public root is the synthetic TRS node. It never owns a
        // raw glTF matrix in the flattened native representation, so clearing
        // that optional override is observably a no-op here as it is upstream.
        return true;
    }
    return false;
}

function emitSpriteSheetAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "node-particle-system" && property === "_spriteSheet") {
        emitFrozenParticleSheetAssignment(context, expression, target);
        return true;
    }
    return false;
}

function emitBufferAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { left, target, property } = state;
    if (target.kind === "node-particle-system" && property === "buffer") {
        context.fail(
            left,
            "A particle buffer is generation-time state; only one of " +
                "its columns may be written, by index.",
        );
    }
    return false;
}

function emitTextureAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    if (target.kind === "node-particle-system" && property === "texture") {
        emitNodeParticleTextureAssignment(context, expression, left, target);
        return true;
    }
    return false;
}

function emitClearColorAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "scene" && property === "clearColor") {
        requireSimpleAssignment(context, expression, "scene clearColor");
        const location =
            fieldLocation("scene", property, target.cpp, "") ??
            context.fail(expression, "The scene clearColor has no field rule.");
        context.emit({
            kind: "expression",
            code: `${location} = ${context.compileColor4(expression.right)};`,
        });
        return true;
    }
    return false;
}

function emitCameraAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    if (target.kind === "scene" && property === "camera") {
        requireSimpleAssignment(context, expression, "scene camera");
        const camera = context.compileValue(expression.right);
        context.expectKind(camera, "camera", expression.right);
        context.admissions.noteTextSceneCameraAssignment(left);
        // The scene keeps the camera VALUE, not a copy: a property
        // written after the assignment still reaches it, and one
        // executed port -- the node-particle flow-map build -- reads
        // the scene's camera rather than the scene's own records.
        writable(target).sceneCamera = camera;
        context.emit({
            kind: "expression",
            code: sceneCameraAssignmentCpp(target.cpp, camera.cpp),
        });
        return true;
    }
    return false;
}

function emitFixedDeltaMsAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property, operator } = state;
    if (target.kind === "scene" && property === "fixedDeltaMs") {
        const location =
            fieldLocation("scene", property, target.cpp, "") ??
            context.fail(
                expression,
                "The scene fixedDeltaMs has no field rule.",
            );
        context.emit({
            kind: "expression",
            code: `${location} ${operator} ${context.compileNumber(expression.right, "double")};`,
        });
        return true;
    }
    return false;
}

function emitRenderOrderAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "mesh" && property === "renderOrder") {
        requireSimpleAssignment(context, expression, "mesh renderOrder");
        const engine = context.requireEngine(target, expression);
        const record = recordAt(`${engine}.meshes`, target.cpp);
        // An undefined order leaves the renderer's family default, as the
        // pin's draw reads `mesh.renderOrder ?? default`.
        const right = context.compileValue(expression.right);
        if (right.dataType?.kind === "optional") {
            const order = context.allocateTemporaryCppName("render_order");
            context.emit({
                kind: "declaration",
                type: "const std::optional<double>",
                name: order,
                initializer: `bbl::js::Nullable<double>(${context.dataLowerer.compileKnownValueForSink(
                    right,
                    { kind: "optional", inner: { kind: "number" } },
                    expression.right,
                )}).to_optional()`,
            });
            context.emit({
                kind: "expression",
                code: `${record}.render_order = ${order}.value_or(0.0);`,
            });
            context.emit({
                kind: "expression",
                code: `${record}.has_render_order = ${order}.has_value();`,
            });
            return true;
        }
        context.emit({
            kind: "expression",
            code: `${record}.render_order = ${context.compileNumber(expression.right, "double")};`,
        });
        context.emit({
            kind: "expression",
            code: `${record}.has_render_order = true;`,
        });
        return true;
    }
    return false;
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

function emitNameAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (
        (target.kind === "mesh" || target.kind === "splat-mesh") &&
        property === "name"
    ) {
        const collection =
            target.kind === "splat-mesh" ? "splat_meshes" : "meshes";
        requireSimpleAssignment(
            context,
            expression,
            target.kind === "splat-mesh" ? "splat cloud name" : "mesh name",
        );
        const name = context.compileValue(expression.right);
        context.expectKind(name, "string", expression.right);
        context.emit({
            kind: "expression",
            code: recordNameStoreCpp(
                context.requireEngine(target, expression),
                collection,
                target.cpp,
                name.cpp,
            ),
        });
        return true;
    }
    if (target.kind === "light" && property === "name") {
        // `createLightBase` gives every light the SceneNode `name` field. No
        // compiled read names a light, so the value is evaluated and kept
        // nowhere.
        requireSimpleAssignment(context, expression, "light name");
        const name = context.compileValue(expression.right);
        context.expectKind(name, "string", expression.right);
        context.emitDiscardedValue(name);
        return true;
    }
    return false;
}

function emitIdAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "mesh" && property === "id") {
        requireSimpleAssignment(context, expression, "mesh id");
        context.sceneManifest.recordSceneMeshId(
            target.cpp,
            context.compileStaticString(expression.right),
            expression,
        );
        return true;
    }
    return false;
}

function emitShadowCasterMaterialAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target } = state;
    if (target.kind !== "material") return false;
    requireSimpleAssignment(context, expression, "material shadow caster");
    // As `setShadowCasterMaterial`: each frame's caster refresh follows the
    // override chain (`refresh_shadow_task_meshes`), so a later write takes
    // effect at the next frame, as the pin's caster set re-evaluates it.
    const caster = context.compileValue(expression.right);
    context.emit({
        kind: "expression",
        code: `${shadowCasterMaterialWrite(context, target, caster, expression)};`,
    });
    return true;
}

function emitRenderOnTopAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "mesh" && property === "renderOnTop") {
        requireSimpleAssignment(context, expression, "mesh renderOnTop");
        context.emit({
            kind: "expression",
            code: `${recordAt(`${context.requireEngine(target, expression)}.meshes`, target.cpp)}.render_on_top = ${context.compileBoolean(expression.right)};`,
        });
        return true;
    }
    return false;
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

function emitReceiveShadowsAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "mesh" && property === "receiveShadows") {
        requireSimpleAssignment(context, expression, "mesh receiveShadows");
        const enabled = context.compileValue(expression.right);
        context.expectKind(enabled, "boolean", expression.right);
        const staticEnabled = staticBooleanOf(enabled);
        if (staticEnabled === false && target.sceneMeshIndex !== undefined)
            return true;
        recordReceiveShadowsStore(
            context.sceneManifest,
            target.sceneMeshIndex,
            staticEnabled,
        );
        const code = receiveShadowsStoreCpp(
            recordAt(
                `${context.requireEngine(target, expression)}.meshes`,
                target.cpp,
            ),
            staticEnabled,
            target.sceneMeshIndex !== undefined,
            enabled.cpp,
        );
        if (code) context.emit({ kind: "expression", code });
        return true;
    }
    return false;
}

function emitPluginsAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    if (target.kind === "material" && property === "plugins") {
        requireSimpleAssignment(context, expression, "material plugins");
        const pbr = isPbrMaterialValue(target);
        if (!pbr && !target.standardMaterial) {
            context.fail(
                left.expression,
                "Material plugins attach to a PBR or a Standard " +
                    "material: the pin's two bridges are the only " +
                    "readers, and its Standard one filters on the " +
                    "material's own group builder, so a plugin on any " +
                    "other family composes nothing upstream either.",
            );
        }
        if (pbr) {
            // `[...(material.plugins ?? []), plugin]` grows the list the
            // material holds, whichever it is: its signature moves to the
            // grown list's, and the new plugin's resources follow the ones
            // the list already bound.
            const appended = appendedMaterialPlugins(
                context,
                expression.right,
                left.expression,
            );
            if (appended) {
                const engine = context.requireEngine(target, expression);
                for (const element of appended) {
                    const plugin = foldMaterialPluginElement(
                        context,
                        element,
                        "pbr",
                    );
                    const id = context.sceneManifest.pbrPluginId(
                        plugin.manifests[0]!,
                    );
                    context.sceneManifest.recordPbrStateWrite(target, {
                        pluginAppend: id,
                    });
                    emitMaterialPluginResources(
                        context,
                        target,
                        expression,
                        plugin,
                        {
                            appendCpp: `bblscene::pbr_plugin_signature_append(bbl::material_plugin_signature(${engine}, ${target.cpp}), ${id}u)`,
                        },
                    );
                }
                return true;
            }
            const plugins = foldMaterialPluginList(
                context,
                expression.right,
                "pbr",
            );
            const signature = context.sceneManifest.pbrPluginSignature(
                plugins.manifests,
            );
            // A scene material's list composes into its own row; another
            // material's moves it to the row composed for that list.
            if (target.scenePbrMaterialIndex !== undefined)
                context.sceneManifest.recordScenePbrPlugins(
                    plugins.manifests,
                    target.scenePbrMaterialIndex,
                );
            else
                context.sceneManifest.recordPbrStateWrite(target, {
                    pluginSignature: signature,
                });
            emitMaterialPluginResources(
                context,
                target,
                expression,
                plugins,
                signature,
            );
            return true;
        }
        const plugins = foldMaterialPluginList(
            context,
            expression.right,
            "standard",
        );
        // The record lane is its own reach, separate from the
        // opt-in: upstream a `plugins` array on a material is always
        // legal and is simply inert until `enableMaterialPlugins`
        // registers the bridges, so the write has to compile either way
        // -- gating the setter's definition on the opt-in instead would
        // leave this call undefined for a scene that never made it.
        context.reachFeature("material:plugin-index", expression);
        const pluginIndex = context.sceneManifest.recordStandardMaterialPlugins(
            plugins.manifests,
            target.standardMaterialInput ?? {},
        );
        writable(target).standardMaterialPluginIndex = pluginIndex;
        emitMaterialPluginResources(
            context,
            target,
            expression,
            plugins,
            pluginIndex,
        );
        return true;
    }
    return false;
}

/** `light.shadowGenerator = generator`: the light's record keeps the generator. */
export function lightShadowGeneratorStoreCpp(
    engine: string,
    light: string,
    generator: string,
): string {
    return `${recordAt(`${engine}.lights`, light)}.shadow_generator = ${generator};`;
}

function emitShadowGeneratorAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    if (target.kind === "light" && property === "shadowGenerator") {
        requireSimpleAssignment(context, expression, "light shadowGenerator");
        const generator = context.compileValue(expression.right);
        context.expectKind(generator, "shadow-generator", expression.right);
        context.expectSameEngine(target, generator, expression);
        context.emit({
            kind: "expression",
            code: lightShadowGeneratorStoreCpp(
                context.requireEngine(target, expression),
                target.cpp,
                generator.cpp,
            ),
        });
        // The pin's `ShadowTask` walks `scene.lights` and its receiver
        // slots come from the same walk, so the generator has to be
        // reachable from the light -- and a later
        // `setShadowTaskCasterMeshes(light.shadowGenerator, ...)` reads
        // it back off the light, which is what this carries.
        if (generator.shadowGeneratorIndex !== undefined) {
            if (!target.lightIdentity) {
                context.fail(
                    left.expression,
                    "A light shadow generator assignment is missing its compiler identity.",
                );
            }
            writable(target.lightIdentity).shadowGeneratorIndex =
                generator.shadowGeneratorIndex;
        }
        return true;
    }
    return false;
}

function emitIncludedOnlyMeshIdsAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "light" && property === "includedOnlyMeshIds") {
        requireSimpleAssignment(
            context,
            expression,
            "light includedOnlyMeshIds",
        );
        const meshes = context.sceneManifest.resolveSceneMeshIds(
            staticMeshIdSet(context, expression.right),
            expression.right,
        );
        context.reachFeature("light:included-meshes", expression);
        context.emit({
            kind: "expression",
            code:
                `${recordAt(`${context.requireEngine(target, expression)}.lights`, target.cpp)}` +
                `.included_meshes = {` +
                `${meshes.join(", ")}};`,
        });
        return true;
    }
    return false;
}

function emitMaterialAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "mesh" && property === "material") {
        context.admissions.noteTemporalRecordBoundary(
            expression,
            "mesh material replacement after scene registration",
        );
        context.admissions.noteMaterialColorRenderBoundary(
            expression,
            "mesh material replacement after registration",
        );
        requireSimpleAssignment(context, expression, "mesh material");
        // An optional material reaches the required slot only through an
        // asserted view of it.
        const material = context.dataLowerer.presentHandle(
            context.compileValue(expression.right),
        );
        context.expectKind(material, "material", expression.right);
        context.expectSameEngine(target, material, expression);
        // Node materials inspect attributes through uniform lanes. Loaded PBR
        // materials compose the bounded optional-stream feature product. A
        // scene shader program reads its declared streams, and the pin binds
        // a zero buffer (or the material's colour fallback) for one a mesh
        // lacks, so the mesh's run-time streams leave its program unchanged;
        // the native mesh packs an absent stream alike whether generation or
        // the run decides it. A value the pin types `ShaderMaterial` is one
        // such program wherever it was read from. Other families still
        // require a fixed attribute profile.
        const sceneShader =
            material.sceneShaderVariant !== undefined ||
            (material.possibleSceneShaderVariants?.length ?? 0) > 0 ||
            isShaderMaterialType(
                context.checker.getTypeAtLocation(expression.right),
            );
        if (
            target.runtimeMeshStreams !== undefined &&
            !sceneShader &&
            material.nodeMaterialIndex === undefined &&
            material.assetPbrMaterial !== true
        ) {
            context.fail(
                expression.right,
                "This mesh's optional vertex streams are decided at run time, " +
                    "so its attribute set is not generation-known. Node and " +
                    "loaded asset PBR materials support this runtime attribute set.",
            );
        }
        context.emit({
            kind: "expression",
            code: meshMaterialAssignmentCpp(
                context.requireEngine(target, expression),
                target.cpp,
                material.cpp,
            ),
        });
        // The pin's opt-in setters take the material back off the mesh
        // (`setPbrSkybox(box.material)`) and mutate the same object, so
        // the mesh carries which scene material it was given and a
        // later read of `mesh.material` resolves that record.
        if (material.scenePbrMaterialIndex !== undefined) {
            writable(target).scenePbrMaterialIndex =
                material.scenePbrMaterialIndex;
        }
        // The family travels the same way, and for the same reason: a
        // write on `box.material` has to resolve which of the pin's two
        // bridges would read it.
        if (material.standardMaterial) {
            writable(target).standardMaterial = true;
            if (material.standardMaterialPluginIndex !== undefined) {
                writable(target).standardMaterialPluginIndex =
                    material.standardMaterialPluginIndex;
            }
        }
        recordMeshMaterialStore(context, target, material, (reason) =>
            context.fail(expression, reason),
        );
        return true;
    }
    return false;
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

function emitBoundMinAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    const side = meshBoundSide(property);
    if (target.kind === "mesh" && side) {
        requireSimpleAssignment(context, expression, `mesh ${property}`);
        const engine = context.requireEngine(target, expression);
        for (const code of meshBoundOverrideCpp(
            engine,
            target.cpp,
            side,
            context.compileVec3(expression.right, "float"),
        ))
            context.emit({ kind: "expression", code });
        return true;
    }
    return false;
}

/**
 * `texture.sampler = sampler` on a render target's texture or depth facade:
 * the sampler a material binds it through from then on, as upstream binds
 * `tex.sampler`.
 */
function emitSamplerAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (property !== "sampler" || target.kind !== "render-texture")
        return false;
    requireSimpleAssignment(context, expression, "texture sampler");
    const sampler = context.compileValue(expression.right);
    context.expectKind(sampler, "gpu-sampler", expression.right);
    context.expectSameEngine(target, sampler, expression);
    context.emit({
        kind: "expression",
        code: `bbl::set_render_texture_sampler(${context.requireEngine(target, expression)}, ${target.cpp}, ${sampler.cpp});`,
    });
    return true;
}

function emitSkeletonAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    if (target.kind === "mesh" && property === "skeleton") {
        requireSimpleAssignment(context, expression, "mesh skeleton");
        if (!target.directMorphCompatible) {
            context.fail(
                left.expression,
                "A scene-authored skeleton requires a compiler-created mesh: " +
                    "the joint and weight streams are folded into that mesh's " +
                    "own vertices.",
            );
        }
        if (target.sceneMeshIndex === undefined) {
            context.fail(
                left.expression,
                "A scene-authored skeleton needs a mesh with a generation-known " +
                    "composition row: the pin composes its skinned vertex stage " +
                    "from MSH_HAS_SKELETON on that row, so a mesh created inside a " +
                    "runtime loop has no variant to select.",
            );
        }
        if (
            context.isRuntimeResourceConstruction() ||
            context.engineLifecycle.engineHasStarted()
        ) {
            context.fail(
                expression,
                "A scene-authored skeleton attachment must be definite and precede startEngine; runtime attachment variants are not lowered.",
            );
        }
        const skeleton = context.compileValue(expression.right);
        context.expectKind(skeleton, "scene-skeleton", expression.right);
        context.expectSameEngine(target, skeleton, expression);
        const engine = context.requireEngine(target, expression);
        context.emit({
            kind: "expression",
            code: SCENE_SKELETON.attach(engine, target.cpp, skeleton.cpp),
        });
        // The generation half of the same assignment: the pin's
        // `_computeMeshFeatures` reads `mesh.skeleton` for MSH_HAS_SKELETON,
        // and a scene-code mesh's feature word is derived from its recorded
        // streams rather than from a glTF primitive.
        context.sceneManifest.recordSceneMeshDeformation(
            target.sceneMeshIndex,
            "skinned",
            expression,
        );
        context.reachFeature(SCENE_SKELETON.feature, expression);
        return true;
    }
    return false;
}

function emitMorphTargetsAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    if (target.kind === "mesh" && property === "morphTargets") {
        requireSimpleAssignment(context, expression, "mesh morphTargets");
        if (!target.directMorphCompatible) {
            context.fail(
                left.expression,
                "Direct morph targets require a compiler-created mesh.",
            );
        }
        if (target.sceneMeshIndex === undefined) {
            context.fail(
                left.expression,
                "Direct morph targets need a mesh with a generation-known composition row.",
            );
        }
        if (
            context.isRuntimeResourceConstruction() ||
            context.engineLifecycle.engineHasStarted()
        ) {
            context.fail(
                expression,
                "A direct morph target attachment must be definite and precede startEngine; runtime attachment variants are not lowered.",
            );
        }
        const morph = context.compileValue(expression.right);
        context.expectKind(morph, "morph-targets", expression.right);
        context.expectSameEngine(target, morph, expression);
        if (!morph.morphTarget) {
            context.fail(expression.right, "Morph target data is incomplete.");
        }
        if (morph.morphTarget.mesh) {
            context.fail(
                expression.right,
                "Direct morph target data can be attached to one mesh.",
            );
        }
        const engine = context.requireEngine(target, expression);
        context.sceneManifest.recordSceneMeshDeformation(
            target.sceneMeshIndex,
            "morphTargets",
            expression,
        );
        context.emit({
            kind: "expression",
            code:
                `bbl::attach_morph_target(${engine}, ${target.cpp}, ` +
                `${morph.morphTarget.positionsCpp}, ` +
                `${morph.morphTarget.normalsCpp}, ` +
                `${morph.morphTarget.vertexCountCpp}, ` +
                `${morph.morphTarget.weightCpp});`,
        });
        writable(morph.morphTarget).mesh = target;
        context.reachFeature("mesh:morph-targets", expression);
        return true;
    }
    return false;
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

/** A value generation knows of a store, or undefined for none. */
type GenerationKnown = number | boolean | undefined;

/**
 * The family a material target is known to have: from its record, or, for a
 * runtime material, from the pin's PBR props view the checker gives it
 * (`isPbrMaterial(mat)` narrows to `PbrMaterialProps`). A view is no proof of
 * the record, so a write it admits must also hold on a Standard record.
 */
function materialFamily(
    context: AssignmentContext,
    target: Value,
    expression: ts.Expression,
): "pbr" | "standard" | undefined {
    return (
        materialValueFamily(target) ??
        materialTypeFamily(
            context.checker.getNonNullableType(
                context.checker.getTypeAtLocation(expression),
            ),
        )
    );
}

/**
 * `pbr.alphaBlend = value`: the authored alpha mode the renderer buckets by,
 * and the blend bit the pin composes from at the material's first draw. Each
 * value the write can give reaches composition as a state of the materials
 * it can reach.
 */
function emitPbrAlphaBlendAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    if (target.kind !== "material" || property !== "alphaBlend") return false;
    requireSimpleAssignment(context, expression, "PBR alphaBlend");
    if (materialFamily(context, target, left.expression) !== "pbr")
        context.fail(
            left,
            "alphaBlend is a PBR material's; a Standard material blends by its alpha.",
        );
    const value = context.compileValue(expression.right);
    const known = staticBooleanOf(value);
    context.sceneManifest.recordPbrStateWrite(target, {
        alphaBlend: known === undefined ? [true, false] : [known],
    });
    context.emit({
        kind: "expression",
        code: `bbl::set_pbr_alpha_blend(${context.requireEngine(target, expression)}, ${target.cpp}, ${context.dataLowerer.compileKnownValueForSink(value, { kind: "boolean" }, expression.right)});`,
    });
    return true;
}

/**
 * `pbr.doubleSided = value`: the pin composes the material's double-sided
 * arm and its cull mode from the value at its first draw
 * (`PBR_HAS_DOUBLE_SIDED`). Generation composes that state for no write.
 */
function refusePbrDoubleSidedAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { left, target, property } = state;
    if (
        target.kind !== "material" ||
        property !== "doubleSided" ||
        materialFamily(context, target, left.expression) !== "pbr"
    )
        return false;
    return context.fail(
        left,
        "A PBR material's doubleSided composes its double-sided shader arm and cull mode; generation composes no state for a write after creation.",
    );
}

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
export function pbrTextureSlotProp(
    property: string,
):
    | {
          readonly slot: PbrTextureSlot;
          readonly setup: "registration" | "definite" | "live" | "rebuilt";
      }
    | undefined {
    return PBR_TEXTURE_SLOT_PROPS.get(property);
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
 * `pbr.<texture prop> = texture`: the record's slot takes the texture,
 * whatever its storage. A bent normal texture's presence is composition
 * input, so its write reaches composition as a state of the materials it
 * can reach.
 */
function emitPbrTextureSlotAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, left, target, property } = state;
    const prop = PBR_TEXTURE_SLOT_PROPS.get(property);
    if (target.kind !== "material" || !prop) return false;
    requireSimpleAssignment(context, expression, `PBR ${property}`);
    // Past the first build: after startEngine, or in a retained callback,
    // which may run after it (fidelity.md: the pin builds at registration).
    const pastFirstBuild =
        prop.setup === "rebuilt" &&
        (context.engineLifecycle.engineHasStarted() ||
            context.isRuntimeCallback());
    if (
        prop.setup !== "live" &&
        !pastFirstBuild &&
        (context.hasRegisteredScene() ||
            context.engineLifecycle.engineHasStarted() ||
            (prop.setup === "definite" &&
                context.isRuntimeResourceConstruction()))
    ) {
        context.fail(
            expression,
            `PBR ${property} requires static setup before scene registration: the pin binds it when the material is first built.`,
        );
    }
    if (materialFamily(context, target, left.expression) !== "pbr")
        context.fail(left, `${property} requires a known PBR material.`);
    if (prop.slot === "occlusion" && !target.assetPbrMaterial) {
        context.fail(
            left,
            "Replacing occlusionTexture is lowered for a PBR material read from a loaded asset, whose composed variant already carries that slot.",
        );
    }
    // The material it names, else every scene-code PBR material it can be.
    const normalMapped = (): boolean => {
        const materials = context.sceneManifest.scenePbrMaterials;
        if (target.scenePbrMaterialIndex !== undefined)
            return (
                materials[target.scenePbrMaterialIndex]?.hasNormalTexture ===
                true
            );
        return (
            !target.assetPbrMaterial &&
            !target.assetWholeMeshList &&
            materials.length > 0 &&
            materials.every((material) => material.hasNormalTexture === true)
        );
    };
    if (prop.slot === "normal" && !normalMapped()) {
        context.fail(
            left,
            "Replacing normalTexture is lowered for a scene-code PBR material created with one, whose composed variants carry the normal map.",
        );
    }
    // The setter is the PBR factory's own (createPbrMaterial's texture props).
    context.reachFeature("material:pbr", expression);
    const texture = context.compileValue(expression.right);
    context.expectKind(texture, "texture", expression.right);
    context.expectSameEngine(target, texture, expression);
    const stored = storedTextureCpp(
        context,
        texture,
        expression.right,
        property,
    );
    // A write every material of its target definitely takes before its
    // first build composes that state alone.
    recordPbrTextureSlotWrite(
        context.sceneManifest,
        target,
        prop.slot,
        target.scenePbrMaterialIndex !== undefined
            ? !context.isInRuntimeControlFlow() && !target.runtimeIteration
            : target.assetWholeMeshList !== undefined &&
                  runsForEveryRenderable(expression, target.assetWholeMeshList),
    );
    const engine = context.requireEngine(target, expression);
    if (isPbrMaterialValue(target)) {
        context.emit({
            kind: "expression",
            code: setPbrTextureCpp(engine, target.cpp, prop.slot, stored),
        });
        return true;
    }
    // A Standard record behind a PBR view ignores the prop, as upstream.
    const material = context.allocateTemporaryCppName("pbr_view_material");
    context.emit({
        kind: "declaration",
        type: "const auto",
        name: material,
        initializer: target.cpp,
    });
    context.emit({
        kind: "expression",
        code: `if (!${recordAt(`${engine}.materials`, material)}.standard_material) ${setPbrTextureCpp(engine, material, prop.slot, stored)}`,
    });
    return true;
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

/** A Standard material diffuse slot's store of a texture of `storage`. */
function emitStandardDiffuseTexture(
    context: AssignmentContext,
    expression: ts.BinaryExpression,
    target: Value,
    textureCpp: string,
    storage: "stored" | "pixels" | "file" | "solid",
): void {
    const { setter, features } = standardDiffuseTexture(storage);
    for (const feature of features) context.reachFeature(feature, expression);
    context.emit({
        kind: "expression",
        code: `bbl::${setter}(${context.requireEngine(target, expression)}, ${target.cpp}, ${textureCpp});`,
    });
}

function emitDiffuseTextureAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (target.kind === "material" && property === "diffuseTexture") {
        requireSimpleAssignment(context, expression, "material diffuseTexture");
        const texture = context.compileValue(expression.right);
        // Standard composition reads texture PRESENCE from the material object
        // at registration time. Keep that same fact on the compiler value so a
        // plugin signature composes the material's actual feature word rather
        // than the bare Standard defaults.
        if (target.standardMaterialInput) {
            writable(target.standardMaterialInput).diffuseTexture = {};
        }
        // A texture record by its storage; a runtime-selected one (an
        // element of a stored-texture collection) by its handle type.
        if (
            texture.kind === "texture"
                ? texture.textureStorage === "stored"
                : isStoredTextureHandle(texture)
        ) {
            if (texture.kind === "texture")
                context.expectSameEngine(target, texture, expression);
            emitStandardDiffuseTexture(
                context,
                expression,
                target,
                texture.cpp,
                "stored",
            );
            return true;
        }
        // A `createTexture2DFromPixels` texture is the second source
        // this slot takes. It is a C++ value rather than a handle, so
        // the record takes a copy and the local is recorded as spent:
        // a transform write afterwards would move the local where the
        // pin would have moved the material's own texture object.
        if (texture.kind === "texture" && texture.textureStorage === "pixels") {
            context.boundPixelsTextures.add(texture.cpp);
            emitStandardDiffuseTexture(
                context,
                expression,
                target,
                texture.cpp,
                "pixels",
            );
            return true;
        }
        // A loaded image is the third source, and the one the
        // `.babylon` loader already fills this slot with. The texture
        // object travels whole rather than as bytes, because the
        // sampler, the upload flip and the texture-object `invertY`
        // the Standard UV block reads are all the texture's own.
        if (texture.kind === "texture" && texture.textureFile) {
            emitStandardDiffuseTexture(
                context,
                expression,
                target,
                texture.cpp,
                "file",
            );
            return true;
        }
        // A `createSolidTexture2D` texture is the fourth source. It is one
        // rgba8unorm texel the pin writes into a 1x1 texture and samples
        // through `getBilinearSampler`, so it asks none of the three
        // questions the refusals below ask: it carries no aspect (there is
        // no attachment and no `_sampleType`), no foreign owner (the scene
        // made it from its own engine), and no encoding choice (the pin
        // hard-codes `rgba8unorm` and the value carries no `srgb` field at
        // all). It is a value rather than a handle like the pixels arm, but
        // it needs no spent-local mark: a transform write on a solid texture
        // already refuses by name above.
        if (texture.kind === "texture" && texture.textureStorage === "solid") {
            context.expectSameEngine(target, texture, expression);
            emitStandardDiffuseTexture(
                context,
                expression,
                target,
                texture.cpp,
                "solid",
            );
            return true;
        }
        // What this slot accepts, said the way every frame-graph slot
        // says it. `sampling: "color"` is the aspect the setter folds
        // -- `rtt.ts` gives a colour view `invertY: true` and the
        // bilinear sampler, a depth one `invertY: false` and the
        // nearest -- and `sources` is the ownership: only a target the
        // scene made, never a geometry task's attachment.
        const textureCpp = compileRenderTextureValue(
            context,
            expression.right,
            texture,
            "Reached Standard diffuseTexture",
            { sampling: "color", sources: ["render-target"] },
        );
        context.expectSameEngine(target, texture, expression);
        context.reachFeature(
            "material:standard-diffuse-render-texture",
            expression,
        );
        context.emit({
            kind: "expression",
            code:
                `bbl::set_standard_diffuse_render_texture(` +
                `${context.requireEngine(target, expression)}, ` +
                `${target.cpp}, ${textureCpp});`,
        });
        return true;
    }
    return false;
}

/**
 * `mesh.parent = provider`, where the provider is an object that is no node
 * (the pin's IWorldMatrixProvider): world-matrix-state.ts composes the mesh
 * under `provider.worldMatrix` and polls `provider.worldMatrixVersion`. The
 * record keeps the program's own reads of both properties, so a getter runs
 * as the pin runs it; only a shared record can be read again later.
 */
function emitWorldMatrixProviderParent(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
    provider: Value,
): void {
    const { expression, target } = state;
    const optional = provider.dataType?.kind === "optional";
    const dataType =
        provider.dataType?.kind === "optional"
            ? provider.dataType.inner
            : provider.dataType;
    const fields =
        dataType?.kind === "struct" &&
        context.dataTypes.isReferenceStruct(dataType.name)
            ? {
                  world: context.dataTypes.findStructField(
                      dataType.name,
                      "worldMatrix",
                      expression.right,
                  ),
                  version: context.dataTypes.findStructField(
                      dataType.name,
                      "worldMatrixVersion",
                      expression.right,
                  ),
              }
            : undefined;
    if (!fields?.world || !fields.version) {
        context.fail(
            expression.right,
            "A mesh parent that is no node must be a shared record with worldMatrix and worldMatrixVersion (an IWorldMatrixProvider).",
        );
    }
    // A nullable provider that holds none leaves the mesh unparented, as
    // `mesh.parent = null` does.
    const slot = context.allocateTemporaryCppName("world_provider_slot");
    context.emit({
        kind: "declaration",
        type: "const auto&",
        name: slot,
        initializer: provider.cpp,
    });
    // Each callback keeps its own reference to the shared provider.
    const value = optional ? optionalValueCpp(slot) : slot;
    const held = context.allocateTemporaryCppName("world_provider");
    const read = (field: NonNullable<typeof fields.world>): string =>
        `${held}->${field.name}${field.accessor ? ".get()" : ""}`;
    const engine = context.requireEngine(target, expression);
    context.reachFeature("mesh:parenting", expression);
    context.reachFeature("mesh:world-matrix-provider", expression);
    context.reachFeature("mesh:transform-node", expression);
    context.emit({
        kind: "expression",
        code:
            `if (${optional ? optionalPresentCpp(slot) : `static_cast<bool>(${slot})`}) { ` +
            `bbl::set_mesh_world_matrix_provider(${engine}, ${target.cpp}, ` +
            `static_cast<const void*>(${value}.get()), ` +
            `[${held} = ${value}]() { return bbl::provider_world_matrix(${read(fields.world)}); }, ` +
            `[${held} = ${value}]() { return static_cast<double>(${read(fields.version)}); }); ` +
            `} else { bbl::set_mesh_transform_parent(${engine}, ${target.cpp}, bbl::TransformNodeHandle{}); }`,
    });
}

/** A node read as the SceneNode union. */
function union(value: Value): boolean {
    return value.kind === "scene-node" || value.kind === "asset-root";
}

/**
 * `child.parent = node` where either side is read as the SceneNode union:
 * the union's own write, which links an imported node to the parent it was
 * loaded under (`set_scene_node_parent`).
 */
function emitUnionParent(
    context: AssignmentContext,
    { expression, target }: TargetPropertyAssignment,
    parent: Value,
): void {
    if (
        !union(parent) &&
        parent.kind !== "mesh" &&
        parent.kind !== "transform-node"
    )
        context.fail(
            expression.right,
            "A SceneNode's parent is a scene node natively.",
        );
    context.expectSameEngine(target, parent, expression);
    context.reachFeature("scene:node-transforms", expression);
    context.emit({
        kind: "expression",
        code: `bbl::set_scene_node_parent(${context.requireEngine(target, expression)}, bbl::SceneNodeHandle(${target.cpp}), bbl::SceneNodeHandle(${parent.cpp}));`,
    });
}

function emitParentAssignment(
    context: AssignmentContext,
    state: TargetPropertyAssignment,
): boolean {
    const { expression, target, property } = state;
    if (property !== "parent") return false;
    if (union(target)) {
        requireSimpleAssignment(context, expression, "SceneNode parent");
        emitUnionParent(context, state, context.compileValue(expression.right));
        return true;
    }
    if (target.kind === "mesh" || target.kind === "transform-node") {
        // `IParentable.parent`: the write that drives the transform math.
        // Upstream it leaves `children` alone -- the traversal list is
        // `push`ed separately -- so this stores the link and nothing else,
        // and the world composes through it lazily the way
        // `createWorldMatrixState` composes it. The pin's node and mesh
        // share the write, and so does the record: only which setter
        // registers the child for invalidation differs.
        const mesh = target.kind === "mesh";
        requireSimpleAssignment(
            context,
            expression,
            mesh ? "mesh parent" : "transform node parent",
        );
        const parent = context.compileValue(expression.right);
        // Upstream `parent` is one nullable SceneNode field, so what may
        // stand on its right is a question about the FIELD rather than about
        // this call site: any node whose world matrix the child composes
        // under. The two native handle tables are what split it into two
        // lanes, and a MeshRecord keeps both -- so a mesh child accepts a
        // mesh parent through the overload over the lane that holds it. A
        // TransformNodeRecord keeps only the node lane, which is why a node
        // hung under a mesh still refuses: it is a record the port does not
        // have, not a call site it declines.
        if (union(parent)) {
            emitUnionParent(context, state, parent);
            return true;
        }
        const nullParent = parent.kind === "json-null";
        const meshParent = mesh && parent.kind === "mesh";
        if (mesh && parent.kind === "data") {
            emitWorldMatrixProviderParent(context, state, parent);
            return true;
        }
        if (mesh && parent.kind === "light") {
            // A light is a tagged-host SceneNode upstream, and the light
            // record composes its world live (`light_world_matrix`), so the
            // child takes the light lane: its world reads the light's as it
            // is now, and the light's writes push the invalidation.
            context.expectSameEngine(target, parent, expression);
            context.reachFeature("light:hierarchy", expression);
            context.reachFeature("mesh:parenting", expression);
            context.emit({
                kind: "expression",
                code: `bbl::set_mesh_light_parent(${context.requireEngine(target, expression)}, ${target.cpp}, ${parent.cpp});`,
            });
            return true;
        }
        if (!meshParent && !nullParent) {
            context.expectKind(parent, "transform-node", expression.right);
        }
        if (!nullParent) {
            context.expectSameEngine(target, parent, expression);
        } else {
            context.reachFeature("mesh:transform-node", expression);
        }
        if (meshParent) {
            context.reachFeature("mesh:parenting", expression);
        }
        context.emit({
            kind: "expression",
            code:
                `bbl::${
                    mesh
                        ? "set_mesh_transform_parent"
                        : "set_transform_node_parent"
                }(` +
                `${context.requireEngine(target, expression)}, ` +
                `${target.cpp}, ${nullParent ? "bbl::TransformNodeHandle{}" : parent.cpp});`,
        });
        return true;
    }
    return false;
}

const targetPropertyHandlers0 = new EmissionMap<
    string,
    (context: AssignmentContext, state: TargetPropertyAssignment) => boolean
>([
    ["_localMatrix", emitLocalMatrixAssignment],
    ["_spriteSheet", emitSpriteSheetAssignment],
    ["buffer", emitBufferAssignment],
]);

const targetPropertyHandlers1 = new EmissionMap<
    string,
    (context: AssignmentContext, state: TargetPropertyAssignment) => boolean
>([
    ["texture", emitTextureAssignment],
    ["clearColor", emitClearColorAssignment],
    ["camera", emitCameraAssignment],
    ["fixedDeltaMs", emitFixedDeltaMsAssignment],
    ["renderOrder", emitRenderOrderAssignment],
    ["renderOnTop", emitRenderOnTopAssignment],
    ["_shadowCasterMaterial", emitShadowCasterMaterialAssignment],
    ["name", emitNameAssignment],
    ["id", emitIdAssignment],
    ["receiveShadows", emitReceiveShadowsAssignment],
    ["plugins", emitPluginsAssignment],
    ["shadowGenerator", emitShadowGeneratorAssignment],
    ["includedOnlyMeshIds", emitIncludedOnlyMeshIdsAssignment],
    ["material", emitMaterialAssignment],
    ["boundMin", emitBoundMinAssignment],
    ["boundMax", emitBoundMinAssignment],
    ["skeleton", emitSkeletonAssignment],
    ["morphTargets", emitMorphTargetsAssignment],
    ["sampler", emitSamplerAssignment],
]);

const targetPropertyHandlers2 = new EmissionMap<
    string,
    (context: AssignmentContext, state: TargetPropertyAssignment) => boolean
>([
    ...[...PBR_TEXTURE_SLOT_PROPS.keys()].map(
        (property) => [property, emitPbrTextureSlotAssignment] as const,
    ),
    ["alphaBlend", emitPbrAlphaBlendAssignment],
    ["doubleSided", refusePbrDoubleSidedAssignment],
    ["diffuseTexture", emitDiffuseTextureAssignment],
    ["parent", emitParentAssignment],
]);
