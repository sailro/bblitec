/**
 * The engine API's operations as the native runtime spells them: one owner
 * per native call, which the IR pipeline's engine emission spells
 * (`src/ir/emit-engine.ts`). An operation states the native call over its
 * arguments' spellings, each argument's native form, and what generation
 * knows of it (whether the runtime completes it before returning, which
 * arguments are the canvas the PAL surface replaces).
 */
import {
    engineObjectCppType,
    type EngineObjectKind,
} from "./compiler/data-types/handles.js";
import type { SceneManifestRecorder } from "./compiler/scene-manifest.js";
import { typedArrayClassElementCpp } from "./compiler/data-types/typed-arrays.js";
import {
    AGENT_FLOAT_PARAMS,
    AGENT_PARAM_REFUSAL,
    AGENT_REACH_RADIUS_REFUSAL,
    agentByteParamCpp,
    agentFloatParamCpp,
    agentParamNames,
    agentParamRequiredRefusal,
    NAV_MESH_PARAM_NAMES,
    NAV_MESH_PARAM_REFUSAL,
    NAV_MESH_WINDING_REFUSAL,
    NAVIGATION_CPP,
    NAVIGATION_CROWD_FEATURE,
    NAVIGATION_FEATURE,
} from "./navigation-shapes.js";
import { NAV_MESH_BUILD_PARAM_FIELDS } from "./lowering/navigation-build-plan.js";
import { audioEngineDisposalCpp } from "./lowering/audio-engine-disposal.js";
import { pinnedAgentParamDefaults } from "./lowering/navigation-lowerer.js";
import { PROCEDURAL_SKY_SCALARS } from "./lowering/procedural-sky-atmosphere.js";
import {
    BOUNDING_BOX_GIZMO,
    DISPLAY_GIZMO_CPP,
    DISPLAY_GIZMO_OPTIONS_REFUSAL,
    DISPLAY_GIZMOS,
    COMPOSITE_GIZMO_CPP,
    COMPOSITE_GIZMOS,
    compositeGizmoFeatures,
    compositeGizmoOptionsRefusal,
    GIZMO_POINTER_QUERIES,
    gizmoPointerStateCpp,
    EDIT_GIZMOS,
    editGizmoAttachCpp,
    editGizmoCpp,
    editGizmoFeatures,
    type EditGizmoShape,
    type GizmoOption,
    gizmoOptionCpp,
    UTILITY_LAYER_FEATURES,
    utilityLayerCpp,
    utilityLayerRegistrationCpp,
} from "./gizmo-shapes.js";
import { solidTextureFileCpp } from "./compiler/pbr-texture-slots.js";
import {
    CAMERA_LIMIT_PROPERTIES,
    cameraLimitsCpp,
    cameraLimitsWrite,
} from "./compiler/camera-setters.js";
import {
    bankedFreeCameraUp,
    billboardSystemDefaults,
    effectRendererClearColor,
    effectRenderTaskClearColor,
    hemisphericDirectionDefault,
    lightIntensityDefault,
    sprite2DLayerDefaults,
    spriteRendererClearColor,
} from "./lowering/pinned-factory-defaults.js";
import ts from "typescript";
import { isPinnedType } from "./compiler/data-types.js";
import { presentMembers } from "./compiler/type-facts.js";
import {
    doubleLiteral,
    floatLiteral,
    snakeCase,
    stringLiteral,
} from "./cpp-literals.js";
import { readOften, recordCpp } from "./cpp-in-place.js";
import { jsToUint32Call } from "./lowering/pinned-operators.js";
import {
    pooledSamplerCpp,
    pooledSamplerStateCpp,
} from "./compiler/intrinsics/sampler.js";
import { sharedPinnedContext } from "./lowering/context.js";
import {
    lowerPinnedFunctionParts,
    vec3MemberBindings,
    type PinnedFunctionParameter,
} from "./lowering/pinned-function-lowerer.js";
import {
    pinnedVec3Call,
    pinnedVec3Functions,
    type PinnedVec3Name,
} from "./lowering/pinned-vec3.js";
import { loweredLibraryOperation } from "./lowered-library-operations.js";
import { clusteredOptionFields } from "./lowering/clustered-light-lowerer.js";
import { pinnedTransmissionGrabSize } from "./lowering/pinned-texture.js";
import {
    areaLightLtcSources,
    rectAreaLightDefaultIntensity,
} from "./lowering/rect-area-light-lowerer.js";
import { recordAt } from "./compiler/record-access.js";
import { shadowCasterMaterialCpp } from "./compiler/shadow-caster-material.js";
import { CHARACTER_CONTROLLER } from "./compiler/intrinsics/character-controller.js";
import {
    audioEngineUnlockCpp,
    realmAudioEngineCpp,
    soundSourceCpp,
} from "./compiler/intrinsics/audio.js";
import { SSAO_CALLS } from "./compiler/intrinsics/ssao-options.js";
import { inertPinnedExports } from "./compiler/native-inert-calls.js";
import { EXTERNAL_TEXTURE } from "./compiler/intrinsics/external-texture.js";
import { COMPUTE_UNIFORM_ARENA } from "./compiler/intrinsics/compute-uniform-arena.js";
import { COMPUTE_BINDING_DECL } from "./compiler/intrinsics/compute-binding-decl.js";
import { COMPUTE_BINDING_SET } from "./compiler/intrinsics/compute-bindings.js";
import { COMPUTE_DISPATCH } from "./compiler/intrinsics/compute-dispatch.js";
import { COMPUTE_SHADER } from "./compiler/intrinsics/compute-shader.js";
import { COMPUTE_TASK } from "./compiler/intrinsics/compute-task.js";
import { COMPUTE_ONE_SHOT } from "./compiler/intrinsics/compute-one-shot.js";
import { COMPUTE_STORAGE_TEXTURE } from "./compiler/intrinsics/compute-texture.js";
import { COMPUTE_STORAGE_BUFFER } from "./compiler/intrinsics/storage-buffer.js";
import { computeBindingFactories } from "./lowering/compute-binding-decl-lowerer.js";
import { COMPUTE_UNIFORM_WRITER } from "./compiler/intrinsics/compute-uniform-writer.js";
import {
    clearBillboardSpritesCpp,
    SPRITE_ATLAS_FROM_FRAMES,
} from "./compiler/intrinsics/sprite.js";
import { BAKED_VIDEO } from "./compiler/executed-video-function.js";
import { splatContainerByLoader } from "./compiler/assets.js";
import {
    PARTICLE_REGISTRATION_FEATURES,
    PARTICLE_SPRITE2D_FEATURES,
} from "./compiler/intrinsics/particle.js";
import { isPbrMaterialValue } from "./compiler/values/model.js";
import {} from "./pbr-layer-setters.js";
import { RENDER_TARGET_FACADE_FEATURE } from "./compiler/render-target-options.js";
import { rejectedWhenRefused } from "./compiler/promises.js";
import {
    DEFAULT_RENDER_TASK_FEATURES,
    DEFAULT_RENDER_TASK_FUNCTION,
    defaultRenderTaskFunction,
} from "./compiler/default-render-task.js";
import { nullablePhysicsLaneCpp } from "./physics-shape-parameters.js";
import {
    HAVOK_THIN_INSTANCE_PHYSICS_OPTIONS,
    HAVOK_THIN_INSTANCE_PHYSICS_OPTIONS_REFUSAL,
    havokThinInstancePhysicsCpp,
} from "./compiler/intrinsics/physics.js";
import { SHADOW_GENERATOR_FACTORIES } from "./compiler/shadow-generator-factories.js";
import {
    postProcessComposite,
    postProcessEffect,
} from "./post-process-effects.js";
import { selectConditionalOptions } from "./conditional-options.js";
import {
    isScreenSpaceIntrinsic,
    nativeSettingName,
    SCREEN_SPACE_SCALAR_SETTINGS,
    screenSpaceDeclaresOption,
    screenSpaceFacts,
} from "./pinned-screen-space.js";
import { pinnedPolyhedron, pinnedPolyhedronCount } from "./pinned-polyhedra.js";
import {
    pinnedMeshOptionDefault,
    pinnedMeshOptionFlag,
    pinnedParameterFlag,
    transformNodeDefaults,
    type TransformNodeParameter,
} from "./pinned-mesh-defaults.js";
import { TEXT_LAYER_SCALARS, textLayerField } from "./compiler/text-surface.js";
import { lazyWeightSetterCpp } from "./lowering/text-records.js";
import { lowerEngineSoundsDisposal } from "./lowering/audio-engine-disposal.js";
import {
    lightKindFacts,
    type Feature,
    type LightKind,
    type ScenePbrMaterialManifest,
    type ObjectFacts,
} from "./compiler/types.js";

/**
 * A typed-array element an engine operation takes: its pinned class, and
 * where the engine takes another view of it than a `js::TypedArray`, the
 * runtime's conversion to that view (`engineView`).
 */
export const TYPED_ARRAY_ELEMENTS = {
    f32: { pinned: "Float32Array" },
    f64: { pinned: "Float64Array" },
    u32: { pinned: "Uint32Array" },
    i32: { pinned: "Int32Array" },
    u16: { pinned: "Uint16Array" },
    // Pixels: the `js::U8Array` the engine takes, sharing the bytes.
    u8: { pinned: "Uint8Array", engineView: "bbl::ir::u8_array" },
} as const;
export type TypedArrayElement = keyof typeof TYPED_ARRAY_ELEMENTS;

/** The element of the typed-array class `name` names (`Float32Array`), where an engine operation takes it. */
export function typedArrayElementNamed(
    name: string | undefined,
): TypedArrayElement | undefined {
    for (const element of ["f32", "f64", "u32", "i32", "u16", "u8"] as const)
        if (TYPED_ARRAY_ELEMENTS[element].pinned === name) return element;
    return undefined;
}

/** C++ record type passed to an `event-callback` parameter. */
export function eventCallbackCpp(parameter: {
    readonly event?: string;
    readonly typedElement?: TypedArrayElement;
}): string {
    return parameter.typedElement
        ? `bbl::js::TypedArray<${typedArrayElementCpp(parameter.typedElement)}>`
        : parameter.event!;
}

/** An element's native type (the compiler's typed-array table). */
export function typedArrayElementCpp(element: TypedArrayElement): string {
    return typedArrayClassElementCpp(TYPED_ARRAY_ELEMENTS[element].pinned)!;
}

/**
 * One field of an options bag as emission spells it at run time: its C++,
 * an array literal's elements and an object literal's fields, each spelled
 * when asked; `fail` refuses at the field's site.
 */
export interface SpelledField {
    readonly cpp: string;
    /** A function member of a bag's `callbacks`, which the reach walked, as `member`'s native callback. */
    readonly callback?: (member: BagCallback) => string;
    /** The value as a `double`, converted from the form it is held in. */
    readonly number?: () => string;
    /** The value as a `bool`, converted from the form it is held in. */
    readonly boolean?: () => string;
    /** The value as a `std::string`, converted from the form it is held in. */
    readonly text?: () => string;
    /** A typed array as the native `js::TypedArray` of `element` (`EngineOperand.typedArray`). */
    readonly typedArray?: (
        element: TypedArrayElement,
        what: string,
    ) => string | undefined;
    /** A function the engine calls later with no argument for a typed array of `element`, as its native callback. */
    readonly typedArrayProvider?: (element: TypedArrayElement) => string;
    /** A typed array the run may leave undefined, as storage holds it natively (`EngineOperand.optionalTypedArray`). */
    readonly optionalTypedArray?: (
        element: TypedArrayElement,
    ) => string | undefined;
    /** A native colour field the value reads (`scene.clearColor`), its location. */
    readonly color4?: () => string | undefined;
    /** A render texture a task publishes that the value reads (`geomTask.geometryDepthTexture`), its reference. */
    readonly renderTexture?: () => string | undefined;
    /** A property read's engine object (`light.direction`'s light), spelled when asked. */
    readonly owner?: () => SpelledField | undefined;
    /** An options literal's conditional spread: its test and its arms (`resolvedBagOptions`). */
    readonly arms?: {
        readonly condition: SpelledField;
        readonly then: SpelledField;
        readonly otherwise: SpelledField;
    };
    /** An object's or an array's fields at run time, each ToNumber (`EngineOperand.numberFields`). */
    readonly numberFields?: (
        keys: readonly (string | number)[],
    ) => readonly string[] | undefined;
    readonly elements?: () => readonly SpelledField[];
    readonly elementAt?: (index: number) => SpelledField | undefined;
    /**
     * The first `count` elements of an array value as native doubles, the
     * value evaluated once; `check` gets the C++ of its element count and
     * gives a statement run before any lane is read.
     */
    readonly lanes?: (
        count: number,
        check?: (size: string) => string,
    ) => readonly string[] | undefined;
    /** How many `lanes` a value held as a native tuple has; undefined for another. */
    readonly tupleLength?: () => number | undefined;
    readonly field?: (name: string) => SpelledField | undefined;
    /** An object literal copying a value first, then setting its own fields (`EngineOperand.copied`). */
    readonly copied?: {
        readonly source: () => SpelledField;
        readonly names: readonly string[];
        readonly field: (name: string) => SpelledField | undefined;
    };
    /** A dictionary's value at a key, read at run time (`EngineOperand.entry`). */
    readonly entry?: (name: string) => SpelledField | undefined;
    /**
     * A value its type admits undefined for, bound once: `absent` where
     * it is nullish (the pin's `??`), else `present` of its lanes (the
     * value as a number, or its `keys`' ToNumber) and of the value itself,
     * a `bbl::ir::Value`.
     */
    readonly orAbsent?: (
        present: (lanes: readonly string[], value: string) => string,
        absent: string,
        keys?: readonly string[],
    ) => string;
    /**
     * A record held as a value, bound once: `spell` of its properties,
     * each read at run time (`orAbsent` where it is nullish).
     */
    readonly readOnce?: (
        spell: (property: (name: string) => SpelledField) => string,
    ) => string;
    /** The value's first `count` number lanes, read once (`EngineOperand.numberList`). */
    readonly numberList?: (count: number) => string | undefined;
    /** A native `bbl::js::Array<Handle>` of `kind` handles (`EngineOperand.handleList`), undefined otherwise. */
    readonly handleList?: (kind: EngineObjectKind) => string | undefined;
    /** The value as a `bbl::ir::Value` (`EngineOperand.boxed`). */
    readonly boxed?: () => string;
    /** An object literal's field names, in source order. */
    readonly names?: readonly string[];
    /** The properties the value's type declares, each whether the run may leave it absent. */
    readonly properties?: () => readonly {
        readonly name: string;
        readonly optional: boolean;
    }[];
    /** Whether generation knows the value is null. */
    readonly isNull?: true;
    /** The string or number generation knows this field holds, when constant. */
    readonly knownPrimitive?: string | number;
    /** The engine object it is, whose handle `cpp` spells (`EngineOperand.handle`). */
    readonly handle?: EngineObjectKind;
    /** A value that may be an engine object of `kind` or undefined, as its handle or the one naming none. */
    readonly optionalHandle?: (kind: EngineObjectKind) => string;
    /** The value as the handle of `kind` (`EngineOperand.asHandle`): a dynamic one unboxed, checked. */
    readonly asHandle?: (kind: EngineObjectKind) => string;
    readonly fail: (message: string) => never;
}

/**
 * `addEventListener` and `removeEventListener` of `uncapturederror` on the
 * engine's GPU device: the one event the native device reports, its
 * feature, and the native calls over the program's values.
 */
export const GPU_ERROR_LISTENER = {
    event: "uncapturederror",
    feature: "engine:device-recovery",
    refusal: "Only GPU uncapturederror listeners are represented.",
    addCpp: (device: string, args: readonly string[]): string =>
        `bbl::ir::add_gpu_error_listener(${[device, ...args].join(", ")})`,
    removeCpp: (device: string, listener: string): string =>
        `bbl::ir::remove_gpu_error_listener(${device}, ${listener})`,
} as const;

/**
 * A callback an options bag names (`callback-bag`): the native callback's
 * parameter types, and the value the program's function takes for the one
 * parameter it may declare, from the native arguments' names.
 */
export interface BagCallback {
    readonly name: string;
    readonly natives: readonly string[];
    readonly argument?: (natives: readonly string[]) => string;
}

/**
 * The `GPUDeviceLostInfo` a recovery's `onLost` receives: a loss the PAL
 * delivers is always the `destroy()` a forced loss asked for
 * (`device-recovery-lowerer`), which gives no message.
 */
const DEVICE_LOST_INFO = { reason: "destroyed", message: "" } as const;

/**
 * `enableDeviceLostSceneRecovery`'s option callbacks, in order: each one's
 * `bbl::DeviceRecoveryRegistration` field, and what its function takes.
 */
const DEVICE_RECOVERY_CALLBACKS = [
    {
        name: "onLost",
        field: "on_lost",
        natives: [],
        argument: () =>
            `bbl::ir::make_object(bbl::ir::Shape::literal({${Object.keys(
                DEVICE_LOST_INFO,
            )
                .map((key) => `"${key}"`)
                .join(", ")}}), {${Object.values(DEVICE_LOST_INFO)
                .map(
                    (text) =>
                        `bbl::ir::Value(std::string(${stringLiteral(text)}))`,
                )
                .join(", ")}})`,
    },
    { name: "onRecovered", field: "on_recovered", natives: [] },
    {
        name: "onRecoveryFailed",
        field: "on_failed",
        natives: ["const std::string&"],
        argument: ([message]) => `bbl::ir::make_error("Error", ${message})`,
    },
] as const satisfies readonly (BagCallback & { readonly field: string })[];

/** A recovery's options bag naming another member refuses with this. */
const DEVICE_RECOVERY_OPTION_REFUSAL =
    "A device recovery's options are onLost, onRecovered and onRecoveryFailed only.";

/** `enableDeviceLostSceneRecovery(engine)`: the engine's registration. */
function deviceRecoveryRegistrationCpp(engine: string): string {
    return `bbl::enable_device_lost_scene_recovery(${engine})`;
}

/** A recovery handle's `disable()`. */
export function deviceRecoveryDisableCpp(registration: string): string {
    return `bbl::disable_device_recovery(${registration})`;
}

/** `forceWebGpuDeviceLossForTesting(engine)`. */
function forcedDeviceLossCpp(engine: string): string {
    return `bbl::force_device_loss(${engine})`;
}

/**
 * The pinned matrix factories (src/math), each a fresh `js::F32Array` the
 * `math:mat4-create` header lowers from its pinned body: their native
 * functions and arities.
 */
const MAT4_FACTORIES = {
    createIdentityMat4: { native: "create_identity_mat4", arity: 0 },
    createTranslationMat4: { native: "create_translation_mat4", arity: 3 },
    composeMat4: { native: "compose_mat4", arity: 10 },
} as const;

/** A pinned matrix factory's call (`MAT4_FACTORIES`) over its arguments as doubles. */
function mat4FactoryCpp(
    name: keyof typeof MAT4_FACTORIES,
    args: readonly string[],
): string {
    return `bbl::upstream::${MAT4_FACTORIES[name].native}(${args.join(", ")})`;
}

/** A pinned matrix factory as an engine operation: its result the program's Float32Array value. */
function mat4FactoryOperation(
    name: keyof typeof MAT4_FACTORIES,
): EngineOperation {
    const { arity } = MAT4_FACTORIES[name];
    return {
        features: ["math:mat4-create"],
        parameters: Array.from({ length: arity }, (): EngineArgument => ({
            kind: "number",
            precision: "double",
        })),
        required: arity,
        spellNoEngine: (args) =>
            `bbl::ir::typed_value(${mat4FactoryCpp(
                name,
                args.map((arg) => arg ?? ""),
            )})`,
        value: true,
        synchronous: true,
    };
}

/**
 * `VatHandle`'s methods (`attachVat`'s handle): each a writer over the VAT
 * record of the mesh the handle names, over its operands' spellings (an
 * omitted `play` option undefined: its default is the clip row's, native).
 * `setInstances` uploads the per-instance params texture, its feature.
 */
export const VAT_HANDLE = {
    methods: ["play", "update", "setInstances"],
    playOptions: ["offset", "fps"],
    refusal: (method: string): string =>
        `A VatHandle carries play, update and setInstances; '${method}' is not lowered.`,
    playOptionRefusal: (name: string): string =>
        `VatHandle.play carries offset and fps; '${name}' is not lowered.`,
    instancesFeature: "mesh:vat-instances" as Feature,
    play: (
        engine: string,
        handle: string,
        clip: string,
        offset: string | undefined,
        fps: string | undefined,
    ): string =>
        `bbl::vat_play(${engine}, ${handle}, ${clip}, ${optionalDouble(offset)}, ${optionalDouble(fps)});`,
    update: (engine: string, handle: string, delta: string): string =>
        `bbl::vat_update(${engine}, ${handle}, ${delta});`,
    setInstances: (engine: string, handle: string, params: string): string =>
        `bbl::vat_set_instances(${engine}, ${handle}, ${params});`,
} as const;

function optionalDouble(value: string | undefined): string {
    return value === undefined
        ? "std::optional<double>{}"
        : `std::optional<double>{${value}}`;
}

/** `updateStorageBuffer(engine, buffer, data, byteOffset)`: `data` a typed array. */
export function storageBufferUpdateCpp(
    engine: string,
    buffer: string,
    data: string,
    byteOffset: string,
): string {
    return `bbl::update_storage_buffer(${engine}, ${buffer}, ${data}, ${byteOffset})`;
}

/** `disposeStorageBuffer(buffer)`. */
function storageBufferDisposeCpp(engine: string, buffer: string): string {
    return `bbl::dispose_storage_buffer(${engine}, ${buffer})`;
}

/** `readStorageBuffer(buffer, offset, length)`'s native promise of the bytes, each range bound optional. */
function storageReadbackCpp(buffer: string, range: readonly string[]): string {
    return `bbl::read_gpu_storage_buffer(${[buffer, ...range].join(", ")})`;
}

/** `waitForGpuIdle`'s promise of the GPU work a realm-owned engine submitted. */
function gpuIdleCpp(ownedEngine: string): string {
    return `bbl::pal::submitted_gpu_work(${ownedEngine}.offscreen_run)`;
}

/** `waitForGpuResourceRetirements`' promise of a realm-owned engine's retired resources. */
function gpuResourceRetirementsCpp(ownedEngine: string): string {
    return `bbl::wait_for_gpu_resource_retirements(bbl::pal::gpu_retirement_state(${ownedEngine}))`;
}

/** `setShadowGeneratorEnabled(generator, enabled)`. */
function shadowGeneratorEnabledCpp(
    engine: string,
    generator: string,
    enabled: string,
): string {
    return `bbl::upstream::set_shadow_generator_enabled(${engine}, ${generator}, ${enabled})`;
}

/** `markMeshRenderableDirty(mesh)`. */
function meshRenderableDirtyCpp(engine: string, mesh: string): string {
    return `bbl::mark_mesh_renderable_dirty(${engine}, ${mesh})`;
}

/** `PhysicsConstraintOptions`' anchor vectors: the pin's name and the native field. */
export const PHYSICS_CONSTRAINT_VECTORS = [
    ["pivotA", "pivot_a"],
    ["pivotB", "pivot_b"],
    ["axisA", "axis_a"],
    ["axisB", "axis_b"],
    ["perpAxisA", "perp_axis_a"],
    ["perpAxisB", "perp_axis_b"],
] as const;

/** The options `createPhysicsConstraint` lowers. */
export const PHYSICS_CONSTRAINT_OPTIONS: readonly string[] = [
    ...PHYSICS_CONSTRAINT_VECTORS.map(([name]) => name),
    "maxDistance",
    "collision",
];

/** The fields a constraint limit lowers, all required. */
export const PHYSICS_CONSTRAINT_LIMIT: readonly string[] = [
    "axis",
    "minLimit",
    "maxLimit",
];

export const PHYSICS_CONSTRAINT_REFUSALS = {
    options:
        "Constraint options support anchor vectors, maximum distance and collision.",
    limits: "Constraint limits require an inline array.",
    limitFields:
        "Constraint limits require both bounds; stiffness and damping are not represented.",
    limitBounds: "Constraint limits require an axis, minLimit and maxLimit.",
} as const;

/**
 * `createPhysicsConstraint`'s native call over its spelled parts: the
 * options' designated fields and the limits' `{ axis, min, max }` rows,
 * each joined.
 */
function physicsConstraintCpp(
    world: string,
    parent: string,
    child: string,
    type: string,
    fields: string,
    limits: string,
): string {
    return `bbl::upstream::create_physics_constraint(${world}, ${parent}, ${child}, ${type}, bbl::upstream::PhysicsConstraintOptions{${fields}}, {${limits}})`;
}

/** `createPhysicsConstraint`'s options at run time, as designated fields (`physicsConstraintCpp`). */
function physicsConstraintOptionsFromBag(options: SpelledField): string {
    const names =
        options.names ?? options.fail(PHYSICS_CONSTRAINT_REFUSALS.options);
    if (names.some((name) => !PHYSICS_CONSTRAINT_OPTIONS.includes(name)))
        options.fail(PHYSICS_CONSTRAINT_REFUSALS.options);
    const fields: string[] = [];
    for (const [name, native] of PHYSICS_CONSTRAINT_VECTORS) {
        const vector = options.field?.(name);
        if (!vector) continue;
        fields.push(
            `.${native} = ${nullablePhysicsLaneCpp("vec3", vector.isNull ? undefined : physicsVectorCpp(vector, name))}`,
        );
    }
    const maximum = options.field?.("maxDistance");
    if (maximum)
        fields.push(
            `.max_distance = ${nullablePhysicsFieldCpp(maximum.isNull ? undefined : maximum, "number", "maxDistance")}`,
        );
    const collision = options.field?.("collision");
    if (collision)
        fields.push(
            `.collision = ${optionCpp(collision, "boolean", "false", "collision")}`,
        );
    return fields.join(", ");
}

/** `createPhysicsConstraint`'s limits at run time, each `{ axis, min, max }` (`physicsConstraintCpp`). */
function physicsConstraintLimitsFromBag(limits: SpelledField): string {
    const rows =
        limits.elements?.() ?? limits.fail(PHYSICS_CONSTRAINT_REFUSALS.limits);
    return rows
        .map((limit) => {
            const names =
                limit.names ??
                limit.fail(PHYSICS_CONSTRAINT_REFUSALS.limitFields);
            if (names.some((name) => !PHYSICS_CONSTRAINT_LIMIT.includes(name)))
                limit.fail(PHYSICS_CONSTRAINT_REFUSALS.limitFields);
            const lanes = PHYSICS_CONSTRAINT_LIMIT.map((name) => {
                const field =
                    limit.field?.(name) ??
                    limit.fail(PHYSICS_CONSTRAINT_REFUSALS.limitBounds);
                return spelledNumber(field, `A limit's ${name}`);
            });
            return `{${lanes.join(", ")}}`;
        })
        .join(", ");
}

/** The clip planes `OrthographicBoundsOptions` names, in the native call's order. */
export const ORTHOGRAPHIC_PLANES = ["left", "right", "bottom", "top"] as const;

/**
 * `enableOrthographicCamera`'s bounds after the camera: the half height,
 * then the planes (`ORTHOGRAPHIC_PLANES`, each an optional) where one is set.
 */
function orthographicBoundsCpp(
    halfHeight: string,
    planes: readonly string[],
): string {
    return planes.every((plane) => plane === "std::nullopt")
        ? halfHeight
        : `${halfHeight}, ${planes.join(", ")}`;
}

/**
 * `OrthographicBoundsOptions` from an object literal: the pin's half height
 * default 1, a plane null or omitted derived (the engine reach requires
 * generation to know each plane given, a number or null).
 */
function orthographicBoundsFromBag(bounds: SpelledField): string {
    if (!bounds.names)
        return bounds.fail(
            "enableOrthographicCamera's bounds are an object literal here.",
        );
    for (const name of bounds.names)
        if (
            name !== "halfHeight" &&
            !(ORTHOGRAPHIC_PLANES as readonly string[]).includes(name)
        )
            bounds.fail(`enableOrthographicCamera's bounds have no '${name}'.`);
    const number = (field: SpelledField): string =>
        spelledNumber(field, "An orthographic bound");
    const halfHeight = bounds.field?.("halfHeight");
    return orthographicBoundsCpp(
        halfHeight ? number(halfHeight) : "1.0",
        ORTHOGRAPHIC_PLANES.map((name) => {
            const plane = bounds.field?.(name);
            return !plane || plane.isNull
                ? "std::nullopt"
                : `std::optional<double>(${number(plane)})`;
        }),
    );
}

/**
 * `setParent(child, parent)`: a transform node
 * under another or none, a mesh under a mesh, a transform node or none (no
 * parent the handle's null state), an imported root under a transform
 * node; a scene node only the run knows the kind of, under a transform
 * node, by the arm of what it is.
 */
export const SET_PARENT = {
    feature: "mesh:parenting",
    /** A write through an imported root after `setParent` moved its hierarchy. */
    staleRootRefusal:
        "Writing an imported root after setParent is not lowered; the hierarchy now follows its new TransformNode parent.",
    transformNode: (engine: string, child: string, parent?: string): string =>
        `bbl::reparent_transform_node(${engine}, ${child}, ${parent ?? `${engineObjectCppType("transform-node")}{}`})`,
    mesh: (engine: string, child: string, parent?: string): string =>
        `bbl::set_mesh_parent(${engine}, ${child}, ${parent ?? `${engineObjectCppType("mesh")}{}`})`,
    assetRoot: (engine: string, child: string, parent: string): string =>
        `bbl::set_asset_root_parent(${engine}, ${child}, ${parent})`,
    sceneNode: (engine: string, child: string, parent: string): string =>
        `std::visit([&](const auto& node) { using Node = std::decay_t<decltype(node)>; if constexpr (std::is_same_v<Node, bbl::AssetHandle>) ${SET_PARENT.assetRoot(engine, "node", parent)}; else if constexpr (std::is_same_v<Node, bbl::MeshHandle>) ${SET_PARENT.mesh(engine, "node", parent)}; else if constexpr (std::is_same_v<Node, bbl::TransformNodeHandle>) ${SET_PARENT.transformNode(engine, "node", parent)}; else throw std::logic_error("Setting a light's parent through a SceneNode is not supported."); }, ${child})`,
    /** The IR's call, by the operands' engine objects. */
    operands: (
        engine: string,
        [child, parent]: readonly SpelledField[],
    ): string => {
        if (!child || !parent) return "";
        const parentCpp = parent.isNull ? undefined : parent.cpp;
        if (!parent.isNull && parent.handle === undefined)
            return parent.fail(
                "a parent other than an engine object or null is not spelled.",
            );
        if (child.handle === "transform-node") {
            if (!parent.isNull && parent.handle !== "transform-node")
                return parent.fail(
                    "a transform node's parent is a transform node or null.",
                );
            return SET_PARENT.transformNode(engine, child.cpp, parentCpp);
        }
        if (child.handle === "scene-node") {
            if (parent.handle !== "transform-node" || parentCpp === undefined)
                return parent.fail(
                    "a scene node's parent the run picks the arm of is a transform node.",
                );
            return SET_PARENT.sceneNode(engine, child.cpp, parentCpp);
        }
        if (child.handle !== "mesh")
            return child.fail(
                "a child other than a mesh or a transform node is not spelled yet.",
            );
        if (
            !parent.isNull &&
            parent.handle !== "mesh" &&
            parent.handle !== "transform-node"
        )
            return parent.fail(
                "a mesh's parent is a mesh, a transform node or null.",
            );
        return SET_PARENT.mesh(engine, child.cpp, parentCpp);
    },
} as const;

/**
 * `createTube(engine, { path, radius, tessellation })`: the reached subset
 * names all three (the pinned cap, arc and radiusFunction arms are outside
 * it, and requiring radius and tessellation keeps their defaults
 * unduplicated). It records a mesh made from data.
 */
const TUBE = {
    features: ["mesh:tube", "mesh:from-data"],
    options: ["path", "radius", "tessellation"],
    optionsRefusal:
        "Reached tubes name their path, radius and tessellation; cap, arc and radiusFunction are not lowered.",
    requiredRefusal:
        "Reached tubes name their path, radius and tessellation explicitly.",
    /** Its arguments past the engine: the points, the radius, the tessellation. */
    cpp: (engine: string, args: string): string =>
        `bbl::create_tube(${engine}, ${args})`,
} as const satisfies {
    readonly features: readonly Feature[];
    readonly options: readonly string[];
    readonly optionsRefusal: string;
    readonly requiredRefusal: string;
    readonly cpp: (engine: string, args: string) => string;
};

/**
 * `createExtrudeShape(engine, { shape, path, scale?, rotation? })`: a 2D
 * shape swept along a 3D path; `scale` and `rotation` take the factory's
 * own `??` defaults, and `cap` is not lowered. It records a mesh made
 * from data.
 */
const EXTRUDE_SHAPE = {
    features: ["mesh:extrude", "mesh:from-data"],
    options: ["shape", "path", "scale", "rotation"],
    optionsRefusal:
        "Reached extrusions name their shape, path, scale and rotation; cap is not lowered.",
    requiredRefusal: "An extrusion needs its shape and its path.",
    /** The pinned default of an unnamed `scale` or `rotation`. */
    defaultOf: (name: "scale" | "rotation"): string =>
        doubleLiteral(
            pinnedMeshOptionDefault(
                "src/mesh/create-extrude.ts",
                "createExtrudeShapeData",
                name,
            ),
        ),
    /** Its operands past the engine: the shape's points, the path's, the scale, the rotation. */
    cpp: (engine: string, operands: readonly string[]): string =>
        `bbl::create_extrude_shape(${[engine, ...operands].join(", ")})`,
} as const satisfies {
    readonly features: readonly Feature[];
    readonly options: readonly string[];
    readonly optionsRefusal: string;
    readonly requiredRefusal: string;
    readonly defaultOf: (name: "scale" | "rotation") => string;
    readonly cpp: (engine: string, operands: readonly string[]) => string;
};

/**
 * `createRibbon(engine, { pathArray })`: the reached subset is the path
 * array alone; `closeArray` and `closePath` are the pin's own defaults,
 * which the record carries. It records a mesh made from data.
 */
const RIBBON = {
    features: ["mesh:ribbon"] satisfies Feature[],
    options: ["pathArray"],
    optionsRefusal:
        "Reached ribbons name their pathArray; closeArray, closePath and offset are the pin's own defaults.",
    requiredRefusal: "A ribbon needs its pathArray.",
    /** Its paths a `std::vector<std::vector<bbl::Vec3d>>`. */
    cpp: (engine: string, paths: string): string =>
        `bbl::create_ribbon(${engine}, bbl::RibbonOptions{${paths}, false, false})`,
} as const;

/** A polyhedron's options a native field takes from a spelling. */
export type PolyhedronSpelledOption =
    "size" | "sizeX" | "sizeY" | "sizeZ" | "flat";

/**
 * `createPolyhedron(engine, options?)`: its type selects a pinned table row
 * at generation, which the record carries, clamped to 0 outside the table
 * as the pin's guard does; each size resolves through `sizeX ?? size ?? 1`
 * (the factory's own defaults) and `flat` travels as the record field the
 * native body branches on. It records a mesh made from data.
 */
export const POLYHEDRON = {
    features: ["mesh:polyhedron"] satisfies Feature[],
    options: ["type", "size", "sizeX", "sizeY", "sizeZ", "flat"],
    optionsRefusal: "Reached polyhedra name their type, size and flatness.",
    typeRefusal:
        "A polyhedron's type selects a pinned table row at generation, so it must be a compile-time number.",
    /** The native call: `type` generation knows (undefined unnamed), each other option's spelling, `given` that value, or `absent` where the run gives none. */
    cpp: (
        engine: string,
        type: number | undefined,
        option: (
            name: PolyhedronSpelledOption,
            absent: string,
            given?: (value: string) => string,
        ) => string,
    ): string => {
        const pinned = (local: string): number =>
            pinnedMeshOptionDefault(
                "src/mesh/create-polyhedron.ts",
                "createPolyhedronData",
                local,
            );
        const named = type ?? pinned("type");
        const preset = pinnedPolyhedron(
            named < 0 || named >= pinnedPolyhedronCount() ? 0 : named,
        );
        // Read once, as each axis takes it.
        const size = option(
            "size",
            "std::optional<double>{}",
            (value) => `std::optional<double>{${value}}`,
        );
        const axis = (name: "sizeX" | "sizeY" | "sizeZ"): string =>
            option(
                name,
                `polyhedron_size.value_or(${doubleLiteral(pinned(name))})`,
            );
        const flat = option(
            "flat",
            String(
                pinnedMeshOptionFlag(
                    "src/mesh/create-polyhedron.ts",
                    "createPolyhedronData",
                    "flat",
                ),
            ),
        );
        const rows = (table: readonly (readonly number[])[]): string =>
            `{${table.map((row) => `{${row.map((value) => doubleLiteral(value)).join(", ")}}`).join(", ")}}`;
        return `bbl::create_polyhedron(${engine}, [&](const std::optional<double> polyhedron_size) { return bbl::PolyhedronOptions{${axis("sizeX")}, ${axis("sizeY")}, ${axis("sizeZ")}, ${flat}, ${rows(preset.vertex)}, ${rows(preset.face)}}; }(${size}))`;
    },
} as const;

/**
 * A builder's path of points spelled at run time: an array literal's
 * points each, else the run's array of `{ x, y, z }` records.
 */
function vec3PathFromField(path: SpelledField, what: string): string {
    const literal = path.elements?.();
    return literal
        ? `std::vector<bbl::Vec3d>{${literal.map((point) => vec3dFromField(point, `${what} point`)).join(", ")}}`
        : `bbl::ir::vec3_list<bbl::Vec3d>(${path.boxed?.() ?? path.fail(`${what} is not held as a value here.`)})`;
}

/**
 * `createSurface(engine, canvas)`: a surface
 * presenting into a canvas element of the page, beside the engine's own.
 */
const ADDITIONAL_SURFACE = {
    feature: "renderer:surface",
    canvasRefusal: "Additional surfaces require retained canvas elements.",
    cpp: (engine: string, canvas: string): string =>
        `bbl::create_surface(${engine}, ${canvas})`,
} as const satisfies {
    readonly feature: Feature;
    readonly canvasRefusal: string;
    readonly cpp: (engine: string, canvas: string) => string;
};

/** A physics raycast's filter arguments: each mask a uint32 (ToUint32), every group and no trigger by default. */
function physicsRaycastFilter(
    membership?: string,
    collideWith?: string,
    shouldHitTriggers = "false",
): string {
    return [
        membership === undefined ? "0xffffffffu" : jsToUint32Call(membership),
        collideWith === undefined ? "0xffffffffu" : jsToUint32Call(collideWith),
        shouldHitTriggers,
    ].join(", ");
}

/**
 * `physicsRaycast(world, from, to, query?)`: the
 * generated query over its two points and its filter (every membership and
 * every collision group, triggers missed, where the query names none).
 */
const PHYSICS_RAYCAST = {
    /** The options of the reached filter slice. */
    options: ["membership", "collideWith", "shouldHitTriggers"],
    optionRefusal: "A physics raycast option outside the reached filter slice.",
    filter: physicsRaycastFilter,
    cpp: (
        world: string,
        from: string,
        to: string,
        filter = physicsRaycastFilter(),
    ): string =>
        `bbl::upstream::physics_raycast(${world}, ${from}, ${to}, ${filter})`,
} as const;

/** A physics body's linear or angular velocity: the generated getter's `bbl::Vec3d`. */
function physicsBodyVelocityCpp(
    which: "linear" | "angular",
    world: string,
    body: string,
): string {
    return `bbl::upstream::get_physics_body_${which}_velocity(${world}, ${body})`;
}

/** A body velocity setter's row, linear or `angular`. */
function physicsBodyVelocitySetter(angular: boolean): EngineOperation {
    return {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            { kind: "vec3", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([world, body, velocity]) =>
            `bbl::upstream::set_physics_body_velocity(${world}, ${body}, ${velocity}, ${angular})`,
        synchronous: true,
    };
}

/** A body velocity getter's row: its result the pin's fresh `{ x, y, z }` (`physicsBodyVelocityCpp`). */
function physicsBodyVelocityRow(which: "linear" | "angular"): EngineOperation {
    return {
        features: [],
        parameters: [handle("physics-world"), handle("physics-body")],
        required: 2,
        spellNoEngine: ([world, body]) =>
            `bbl::ir::vec3_value(${physicsBodyVelocityCpp(which, world ?? "", body ?? "")})`,
        value: true,
        synchronous: true,
    };
}

/** The physics shape queries (`PHYSICS_SHAPE_QUERY`). */
type PhysicsShapeQueryName = "shapeProximity" | "shapeCast";

/**
 * `shapeProximity(world, query)` and `shapeCast(world, query)`: the generated
 * query (`assertPhysicsQueries`) over the query record's fields, each spelled
 * natively (the shape, a point a `bbl::Vec3d`, the rotation four lanes, a
 * scalar a double), triggers missed and no body excluded where the record
 * names neither. Its result's scalar is the proximity's `distance` or the
 * cast's `fraction`.
 */
const PHYSICS_SHAPE_QUERY = {
    fields: {
        shapeProximity: {
            required: ["shape", "position", "rotation", "maxDistance"],
            optional: ["shouldHitTriggers"],
            scalar: "distance",
        },
        shapeCast: {
            required: ["shape", "rotation", "startPosition", "endPosition"],
            optional: ["shouldHitTriggers", "ignoreBody"],
            scalar: "fraction",
        },
    },
    optionRefusal: "Unsupported physics shape query option.",
    feature: "physics:queries",
    /** The query's arguments after its world, from its fields' native forms (each required one present: `fail` otherwise). */
    arguments: (
        name: PhysicsShapeQueryName,
        fields: ReadonlyMap<string, string>,
        fail: (message: string) => never,
    ): string => {
        const field = (each: string): string =>
            fields.get(each) ?? fail(`${name} requires '${each}'.`);
        const triggers = fields.get("shouldHitTriggers") ?? "false";
        return [
            field("shape"),
            ...(name === "shapeProximity"
                ? [
                      field("position"),
                      field("rotation"),
                      field("maxDistance"),
                      triggers,
                  ]
                : [
                      field("rotation"),
                      field("startPosition"),
                      field("endPosition"),
                      triggers,
                      fields.has("ignoreBody")
                          ? `${field("ignoreBody")}.handle`
                          : "bbl::pal::PhysicsBodyHandle{}",
                  ]),
        ].join(", ");
    },
    cpp: (name: PhysicsShapeQueryName, world: string, args: string): string =>
        `bbl::upstream::shape_${name === "shapeProximity" ? "proximity" : "cast"}(${world}, ${args})`,
} as const;

/** A physics shape query's row: its record of the query's fields read at run time, its result the pin's record (`bbl::ir::physics_shape_query_value`). */
function physicsShapeQueryRow(name: PhysicsShapeQueryName): EngineOperation {
    const { required, optional, scalar } = PHYSICS_SHAPE_QUERY.fields[name];
    return {
        features: [PHYSICS_SHAPE_QUERY.feature],
        parameters: [
            handle("physics-world"),
            {
                kind: "bag",
                // The query's arguments, each field in its native form.
                spell: (query) => {
                    const names: readonly string[] = [...required, ...optional];
                    if (
                        (query.names ?? []).some(
                            (each) => !names.includes(each),
                        )
                    )
                        return query.fail(PHYSICS_SHAPE_QUERY.optionRefusal);
                    // A record's lanes: a literal's fields, or a value's read at run time.
                    const lanes = (
                        value: SpelledField,
                        keys: readonly string[],
                    ) =>
                        value.names
                            ? keys.map((key) =>
                                  spelledNumber(
                                      value.field?.(key) ??
                                          value.fail(
                                              `${name}'s record lacks its ${key}.`,
                                          ),
                                      `${name}'s ${key}`,
                                  ),
                              )
                            : (value.numberFields?.(keys) ??
                              value.fail(
                                  `${name}'s ${keys.join(", ")} record is not spelled here.`,
                              ));
                    const fields = new Map<string, string>();
                    for (const each of names) {
                        const value = query.field?.(each);
                        if (value)
                            fields.set(
                                each,
                                each === "shape" || each === "ignoreBody"
                                    ? value.cpp
                                    : each === "rotation"
                                      ? `std::array<double, 4>{${lanes(value, ["x", "y", "z", "w"]).join(", ")}}`
                                      : each === "maxDistance"
                                        ? spelledNumber(
                                              value,
                                              `${name}'s maxDistance`,
                                          )
                                        : each === "shouldHitTriggers"
                                          ? optionCpp(
                                                value,
                                                "boolean",
                                                "false",
                                                `${name}'s shouldHitTriggers`,
                                            )
                                          : `bbl::Vec3d{${lanes(value, ["x", "y", "z"]).join(", ")}}`,
                            );
                    }
                    return PHYSICS_SHAPE_QUERY.arguments(
                        name,
                        fields,
                        query.fail,
                    );
                },
            },
        ],
        required: 2,
        spellNoEngine: ([world, args]) =>
            `bbl::ir::physics_shape_query_value(${PHYSICS_SHAPE_QUERY.cpp(name, world ?? "", args ?? "")}, ${scalar === "distance" ? "true" : "false"})`,
        value: true,
        synchronous: true,
    };
}

/** The child handle kinds whose `.parent = ...` store `PARENT_STORE` owns. */
export type ParentStoreChildKind = "mesh" | "transform-node" | "scene-node";

/** The parents a mesh's `parent` store takes natively (`PARENT_STORE`), null aside. */
type ParentStoreKind = "mesh" | "transform-node" | "light" | "camera";

/** One `(child, parents, writer, features)` row of `PARENT_STORE`. */
export interface ParentStoreRow {
    readonly child: ParentStoreChildKind;
    /** The parent handle kind(s) this row accepts (`null` for clearing the parent). */
    readonly parents: readonly (ParentStoreKind | "scene-node" | null)[];
    /** The native writer in `bbl::`. */
    readonly writer: string;
    /** The features this store reaches, in order. */
    readonly features: readonly Feature[];
    /** Whether both handles are wrapped in `bbl::SceneNodeHandle(...)`. */
    readonly union?: true;
}

const PARENT_STORE_ROWS = [
    {
        child: "mesh",
        parents: ["mesh"],
        writer: "set_mesh_transform_parent",
        features: ["mesh:parenting"],
    },
    {
        child: "mesh",
        parents: ["transform-node"],
        writer: "set_mesh_transform_parent",
        features: [],
    },
    {
        child: "mesh",
        parents: ["light"],
        writer: "set_mesh_light_parent",
        features: ["light:hierarchy", "mesh:parenting"],
    },
    {
        child: "mesh",
        parents: ["camera"],
        writer: "upstream::set_mesh_camera_parent",
        features: ["mesh:parenting", "mesh:world-matrix-provider"],
    },
    {
        child: "mesh",
        parents: [null],
        writer: "set_mesh_transform_parent",
        features: ["mesh:transform-node"],
    },
    {
        child: "transform-node",
        parents: ["transform-node"],
        writer: "set_transform_node_parent",
        features: [],
    },
    {
        child: "transform-node",
        parents: [null],
        writer: "set_transform_node_parent",
        features: ["mesh:transform-node"],
    },
    {
        child: "scene-node",
        parents: ["mesh", "transform-node", "scene-node"],
        writer: "set_scene_node_parent",
        features: ["scene:node-transforms"],
        union: true,
    },
] as const satisfies readonly ParentStoreRow[];

const PARENT_STORE_REFUSAL: Readonly<Record<ParentStoreChildKind, string>> = {
    mesh: "A mesh's parent other than a mesh, a transform node, a light or null is not spelled.",
    "transform-node":
        "A transform node's parent other than a transform node or null is not spelled.",
    "scene-node": "A SceneNode's parent is a scene node natively.",
};

function parentWriterFor(child: "mesh" | "transform-node"): string {
    const row = PARENT_STORE_ROWS.find(
        (entry) =>
            entry.child === child &&
            entry.parents.some((allowed) => allowed === "transform-node"),
    );
    if (!row) throw new Error(`Missing parent store row for ${child}.`);
    return row.writer;
}

/** The native writer of a node parent link, by the child's kind (`PARENT_STORE`). */
export const PARENT_WRITERS = {
    mesh: parentWriterFor("mesh"),
    "transform-node": parentWriterFor("transform-node"),
} as const;

/**
 * `child.parent = node` on a mesh, a transform node, or the SceneNode union:
 * `IParentable.parent`, the link alone. Upstream the write leaves `children`
 * alone (the traversal list is pushed separately) and the world composes
 * through the link lazily. One row table (`rows`) owns every allowed
 * `(child, parent)` pair, its features, and its native writer.
 */
export const PARENT_STORE = {
    rows: PARENT_STORE_ROWS,
    /** Whether `kind` is a child handle kind owned by `PARENT_STORE`. */
    isChild: (
        kind: EngineObjectKind | undefined,
    ): kind is ParentStoreChildKind =>
        kind === "mesh" || kind === "transform-node" || kind === "scene-node",
    /** The row claiming `(child, parent)` (`null` for clearing the parent); undefined when unsupported. */
    row: (
        child: ParentStoreChildKind,
        parent: EngineObjectKind | null | undefined,
    ): ParentStoreRow | undefined =>
        parent === undefined
            ? undefined
            : PARENT_STORE_ROWS.find(
                  (entry) =>
                      entry.child === child &&
                      entry.parents.some((allowed) => allowed === parent),
              ),
    /** Refusal message when `child.parent = ...` receives an unsupported parent. */
    refusal: (child: ParentStoreChildKind): string =>
        PARENT_STORE_REFUSAL[child],
    /** Spells `row`'s native parent-store statement (`parentCpp` undefined for null). */
    cpp: (
        row: ParentStoreRow,
        engine: string,
        childCpp: string,
        parentCpp: string | undefined,
    ): string =>
        row.union
            ? `bbl::${row.writer}(${engine}, bbl::SceneNodeHandle(${childCpp}), bbl::SceneNodeHandle(${parentCpp}));`
            : `bbl::${row.writer}(${engine}, ${childCpp}, ${parentCpp ?? `${engineObjectCppType("transform-node")}{}`});`,
} as const;

/**
 * `node.children.push(child)` on a mesh or a transform node: the traversal
 * half of a reparent, on the node's own list (the pin's `parent` store
 * leaves `children` alone). A mesh's list (`MeshRecord::children`, which
 * the visibility cascade walks) takes meshes; a transform node's, the
 * pin's mixed list, meshes and transform nodes. A scene node only the run
 * knows the kind of (a clone, `clone_scene_node`'s) is pushed as the one
 * it is, checked at run time.
 */
export const CHILD_PUSH = {
    /** The child kinds a node of `node`'s kind takes. */
    takes: (
        node: "mesh" | "transform-node",
    ): readonly ("mesh" | "transform-node" | "scene-node")[] =>
        node === "mesh"
            ? ["mesh", "scene-node"]
            : ["mesh", "transform-node", "scene-node"],
    /** Whether a node of `node`'s kind takes a child of `child`'s. */
    accepts: (node: "mesh" | "transform-node", child: string | undefined) =>
        CHILD_PUSH.takes(node).some((kind) => kind === child),
    /** The features a push onto a node of `node`'s kind reaches. */
    features: (node: "mesh" | "transform-node"): readonly Feature[] =>
        node === "mesh" ? ["mesh:parenting"] : [],
    refusal: (node: "mesh" | "transform-node", received: string): string =>
        `${node === "mesh" ? "Mesh" : "TransformNode"} children.push supports exactly ${CHILD_PUSH.takes(node).join(" and ")} values, received ${received}.`,
    cpp: (
        engine: string,
        node: "mesh" | "transform-node",
        nodeCpp: string,
        childCpp: string,
        child: "mesh" | "transform-node" | "scene-node",
    ): string => {
        const push =
            node === "mesh" ? "push_mesh_child" : "push_transform_node_child";
        if (child !== "scene-node")
            return `bbl::${push}(${engine}, ${nodeCpp}, ${childCpp});`;
        // A mesh's list takes a mesh; a transform node's, a mesh or a
        // transform node: another alternative throws.
        return node === "mesh"
            ? `bbl::push_mesh_child(${engine}, ${nodeCpp}, std::get<bbl::MeshHandle>(${childCpp}));`
            : `std::visit([&](const auto& pushed) { using Node = std::decay_t<decltype(pushed)>; if constexpr (std::is_same_v<Node, bbl::MeshHandle> || std::is_same_v<Node, bbl::TransformNodeHandle>) bbl::push_transform_node_child(${engine}, ${nodeCpp}, pushed); else throw std::runtime_error("A transform node's children take meshes and transform nodes."); }, ${childCpp});`;
    },
} as const;

/**
 * `createMorphTargets`' one target and initial weight, and the
 * `mesh.morphTargets` store attaching it, over the native
 * `bbl::MorphTargets`, which holds one target.
 */
const MORPH_TARGETS = {
    feature: "mesh:morph-targets",
    target: (targets: SpelledField): string => {
        const elements =
            targets.elements?.() ??
            targets.fail("its targets are an array literal here.");
        if (elements.length === 0)
            return targets.fail("its targets list must not be empty.");
        const rows = elements.map((target) => {
            const names =
                target.names ??
                target.fail("a target is an object literal here.");
            const other = names.find(
                (name) => name !== "positions" && name !== "normals",
            );
            if (other !== undefined)
                target.fail(
                    `a target's ${other} is not spelled: it holds positions and normals.`,
                );
            const stream = (name: string): string | undefined => {
                const field = target.field?.(name);
                return field && !field.isNull
                    ? (field.typedArray?.(
                          "f32",
                          `createMorphTargets' ${name}`,
                      ) ??
                          field.fail(
                              `a target's ${name} is a Float32Array held as a value here.`,
                          ))
                    : undefined;
            };
            return `bbl::MorphTargetEntry{${stream("positions") ?? target.fail("a target has its positions.")}, ${stream("normals") ?? "std::vector<float>{}"}}`;
        });
        return `std::vector<bbl::MorphTargetEntry>{${rows.join(", ")}}`;
    },
    weight: (weights: SpelledField): string => {
        if (weights.isNull) return "std::vector<float>{}";
        const elements =
            weights.elements?.() ??
            weights.fail("its weights are an array literal or null here.");
        return `std::vector<float>{${elements.map((w) => `static_cast<float>(${spelledNumber(w, "a weight")})`).join(", ")}}`;
    },
    attach: (engine: string, mesh: string, morph: string): string =>
        `bbl::attach_morph_targets(${engine}, ${mesh}, ${morph});`,
} as const;

/**
 * `removeFromScene(scene, resource)` (src/scene/scene-core.ts): a mesh, a
 * light or a scene node, which the native removal dispatches by handle; a
 * transform node or an imported root also reaches the node transforms.
 */
export const SCENE_REMOVAL = {
    nodeFeature: "scene:node-transforms",
    /** The node kinds whose removal reaches `nodeFeature`. */
    nodeKinds: ["scene-node", "transform-node", "asset-root", "asset"],
    cpp: (scene: string, resource: string): string =>
        `bbl::remove_from_scene(${scene}, ${resource})`,
} as const;

/**
 * GPU picking (src/picking/gpu-picker.ts, detailed-picking.ts): the picker
 * a scene owns, a pick (ready when it returns: the readback waits on
 * submitted work), the detailed pipeline's arming and its features, the
 * picker's release.
 */
export const GPU_PICKING = {
    feature: "picking:gpu",
    detailedFeatures: ["picking:detailed", "math:vec3", "mesh:geometry-access"],
    create: (scene: string): string => `bbl::create_gpu_picker(${scene})`,
    pick: (
        engine: string,
        picker: string,
        x: string,
        y: string,
        options?: string,
    ): string =>
        `bbl::gpu_pick(${engine}, ${picker}, ${x}, ${y}${options === undefined ? "" : `, ${options}`})`,
    enableDetailed: (engine: string, picker: string): string =>
        `bbl::enable_detailed_picking(${engine}, ${picker})`,
    dispose: (engine: string, picker: string): string =>
        `bbl::dispose_picker(${engine}, ${picker})`,
    /** A pick's surface normal (picking-helpers.ts), world or local, null where none: the detailed pipeline's. */
    normal: (info: string, world: string): string =>
        `bbl::picked_normal(${info}, ${world})`,
    /** A pick's `pickedMesh` as a program value (`bbl::ir::picked_node`). */
    pickedNode: (info: string): string => `bbl::ir::picked_node(${info})`,
    /**
     * A pick's `ray` as a program value: the pin's `{ origin, direction,
     * length }` a detailed pick made, null for a basic one
     * (`info.ray = detailed ? pickRay : null`).
     */
    ray: (info: string): string =>
        `[](const bbl::PickingInfo& info) -> bbl::ir::Value { if (!info.ray) return bbl::ir::Value(bbl::js::Null{}); static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"origin", "direction", "length"}); return bbl::ir::make_object(shape, {bbl::ir::tuple_value(bbl::js::Tuple<3>{info.ray->origin}), bbl::ir::tuple_value(bbl::js::Tuple<3>{info.ray->direction}), bbl::ir::Value(info.ray->length)}); }(${info})`,
} as const;

/**
 * `normalizeVec3TupleOrUp(x, y, z, epsilon?)`:
 * the pinned body's triple, as the fresh tuple a scene holds.
 */
const NORMALIZE_VEC3 = {
    feature: "math:vec3",
    tuple: (lanes: readonly string[]): string =>
        `bbl::js::Tuple<3>(bbl::upstream::normalize_vec3(${lanes.join(", ")}))`,
} as const;

/**
 * A scene-authored skeleton (src/skeleton/create-skeleton.ts,
 * update-skeleton-bone-matrices.ts): its joint
 * and weight streams and its bone palette, snapshotted at each call (the
 * pin uploads at exactly those calls), its attachment to a scene mesh.
 */
const SCENE_SKELETON = {
    feature: "mesh:skeleton",
    create: (
        engine: string,
        joints: string,
        weights: string,
        boneCount: string,
        boneData: string,
    ): string =>
        `bbl::create_scene_skeleton(${engine}, ${joints}, ${weights}, ${boneCount}, ${boneData})`,
    update: (engine: string, skeleton: string, boneData: string): string =>
        `bbl::update_scene_skeleton_bone_matrices(${engine}, ${skeleton}, ${boneData})`,
    attach: (engine: string, mesh: string, skeleton: string): string =>
        `bbl::attach_scene_skeleton(${engine}, ${mesh}, ${skeleton});`,
} as const;

/**
 * A scene mesh's deformation stores (`mesh.morphTargets`, `mesh.skeleton`):
 * the creation whose result each attaches, the deformation composition
 * reads (`recordSceneMeshDeformation`), its feature and its attachment.
 */
export const MESH_DEFORMATIONS = [
    {
        property: "morphTargets",
        value: "morph-targets",
        creation: "createMorphTargets",
        deformation: "morphTargets",
        feature: MORPH_TARGETS.feature,
        attach: MORPH_TARGETS.attach,
    },
    {
        property: "skeleton",
        value: "scene-skeleton",
        creation: "createSkeleton",
        deformation: "skinned",
        feature: SCENE_SKELETON.feature,
        attach: SCENE_SKELETON.attach,
    },
] as const;

/**
 * A splat cloud's `updateData(buffer)`: its rows replaced by the buffer's,
 * over the engine, the cloud and the buffer's `js::ArrayBuffer`; the
 * feature it reaches.
 */
export const SPLAT_DATA_UPDATE = {
    feature: "loader:splat-data",
    spell: (engine: string, cloud: string, buffer: string): string =>
        `bbl::update_splat_data(${engine}, ${cloud}, ${buffer})`,
} as const satisfies {
    readonly feature: Feature;
    readonly spell: (engine: string, cloud: string, buffer: string) => string;
};

/**
 * `enableRenderTaskTransmission(task, engine, options)` in the pin's raw
 * mode: `applyTransmissionOptions` stores each
 * given option on the task (an omitted one `std::nullopt`) and the grab's
 * reads stay live. The linear arm retargets the task to an offscreen HDR
 * target with a trailing tone-map pass, which is not lowered. A target not
 * proven single-sample also reaches the multisampled grab arms
 * (`multisampledFeature`).
 */
export const RENDER_TASK_TRANSMISSION = {
    options: [
        "linear",
        "copyCount",
        "generateMipmaps",
        "mipLevelCount",
        "grabDepth",
    ],
    optionsRefusal:
        "Render-task transmission supports linear, copyCount, generateMipmaps, mipLevelCount, and grabDepth.",
    linearRefusal:
        "Render-task transmission requires linear: false; the linear offscreen retarget and its tone-map pass are not lowered.",
    renderTaskRefusal: "enableRenderTaskTransmission requires a render task.",
    features: [
        "renderer:scene",
        "renderer:geometry-output",
        "frame-graph:render-task-transmission",
    ],
    multisampledFeature: "frame-graph:multisampled-task-transmission",
    optionsCpp: (options: {
        readonly copyCount?: string | undefined;
        readonly generateMipmaps?: string | undefined;
        readonly mipLevelCount?: string | undefined;
        readonly grabDepth?: string | undefined;
    }): string =>
        `bbl::RenderTaskTransmission{${pinnedTransmissionGrabSize(sharedPinnedContext())}u, ` +
        `${options.copyCount ?? "std::nullopt"}, ` +
        `${options.generateMipmaps ?? "std::nullopt"}, ` +
        `${options.mipLevelCount ?? "std::nullopt"}, ` +
        `${options.grabDepth ?? "std::nullopt"}}`,
    cpp: (engine: string, task: string, options: string): string =>
        `bbl::enable_render_task_transmission(${engine}, ${task}, ${options})`,
} as const satisfies {
    readonly features: readonly Feature[];
    readonly multisampledFeature: Feature;
    readonly [key: string]: unknown;
};

/**
 * The pin's LTC tables generation decodes for `enableRectAreaLights`, each
 * packaged by `register`, which gives its path (as the load-hdr BRDF LUT is).
 */
export function rectAreaLtcTables(
    register: (source: string) => string,
): string[] {
    return areaLightLtcSources.map(register);
}

/**
 * `enableRectAreaLights(scene)`: the scene's half of the pin's opt-in
 * (the disposed-scene refusal, the decoded tables' load, the flag the
 * variant keys read), over the packaged tables (`rectAreaLtcTables`).
 */
export function rectAreaLightingCpp(
    scene: string,
    tables: readonly string[],
): string {
    return `bbl::enable_rect_area_lights(${scene}, ${tables.join(", ")})`;
}

/** The feature a store to a light's `parent` reaches (`lightParentCpp`). */
export const LIGHT_PARENT_FEATURE: Feature = "light:hierarchy";

/** `light.parent = node`: the light's world composed under the node's, `undefined` for null (`LIGHT_PARENT_FEATURE`). */
export function lightParentCpp(
    engine: string,
    light: string,
    parent: string | undefined,
): string {
    return `bbl::set_light_parent(${engine}, ${light}, bbl::SceneNodeHandle{${parent ?? "bbl::AssetHandle{}"}});`;
}

/** The scene node kinds a light's `parent` takes. */
export const LIGHT_PARENT_KINDS: readonly string[] = [
    "mesh",
    "transform-node",
    "asset-root",
];

/** A processed area-light image, packaged at `path` (`processAreaLightTexture`). */
export function processedAreaLightImageCpp(
    engine: string,
    path: string,
): string {
    return `bbl::process_area_light_texture(${engine}, ${path})`;
}

/** A texture stored as a rect area light's emission that the processor did not produce, marked unprocessed. */
export function unprocessedAreaLightImageCpp(texture: string): string {
    return `(static_cast<void>(${texture}), bbl::unprocessed_area_light_image())`;
}

/** `light.emissionTexture = image` on a rect area light, `undefined` for null. */
export function rectAreaLightEmissionCpp(
    engine: string,
    light: string,
    image: string | undefined,
): string {
    return `bbl::set_rect_area_light_emission(${engine}, ${light}, ${image ?? "nullptr"});`;
}

/**
 * `setStandardEmissiveTexture(material, texture)`: a file texture's arm or
 * a render texture's, which only a render target's depth sample type
 * distinguishes in the composed variant; the feature each reaches.
 */
export function standardEmissiveTexture(
    engine: string,
    material: string,
    texture: string,
    file: boolean,
): { readonly cpp: string; readonly feature: Feature } {
    return file
        ? {
              cpp: `bbl::set_standard_emissive_file_texture(${engine}, ${material}, ${texture})`,
              feature: "material:standard-emissive-file-texture",
          }
        : {
              cpp: `bbl::set_standard_emissive_texture(${engine}, ${material}, ${texture})`,
              feature: "material:standard-emissive-render-texture",
          };
}

/** The `Sprite2DProps` fields the pinned writer reads. */
const SPRITE_2D_PROPS: readonly string[] = [
    "positionPx",
    "sizePx",
    "frame",
    "rotation",
    "color",
    "flipX",
    "flipY",
    "visible",
    "z",
];

/**
 * The native form an argument takes: a handle, a number at a precision, a
 * two- or three-lane vector (`bbl::Vec2`, `bbl::Vec3`, `bbl::Vec3d`), a colour (`bbl::Color3`),
 * a builder's options struct at a precision, the canvas, which the PAL
 * surface replaces and which spells nothing, or an argument no spelling
 * takes yet (`createEngine`'s options), which refuses when passed.
 */
export type EngineArgument =
    | {
          readonly kind: "handle";
          readonly handle: EngineObjectKind;
          /** Whether it takes any entity of a scene: a container or a light too, which the run tells apart. */
          readonly entity?: true;
      }
    | { readonly kind: "number"; readonly precision: "float" | "double" }
    /** A two-lane vector (`bbl::Vec2`). */
    | { readonly kind: "vec2" }
    | { readonly kind: "vec3"; readonly precision: "float" | "double" }
    | {
          readonly kind: "color3";
          /** The width of its lanes, a float unless declared. */
          readonly precision?: "float" | "double";
          /**
           * Whether the engine reach reads the colour generation knows of
           * it (`setPbrUnlit`'s tint): a call passing a function's
           * parameter there is walked per call (`needsRunOrder`).
           */
          readonly known?: true;
      }
    | { readonly kind: "color4" }
    /** A typed array of `element` as the native `js::TypedArray` (`EngineOperand.typedArray`). */
    | { readonly kind: "typed-array"; readonly element: TypedArrayElement }
    /**
     * A pixel buffer: the packaged asset's path the engine reach prepared
     * (a scene module's producer generation baked), else a run-time
     * Uint8Array as the native `js::U8Array`.
     */
    | { readonly kind: "pixels" }
    | {
          readonly kind: "options";
          readonly options: SpelledOptions;
          readonly precision: "float" | "double";
      }
    /**
     * The page canvas, which the engine's surface stands for and spells
     * nothing; with `proxied`, the program's value standing for a canvas
     * too (a canvas proxy object), spelled as it holds it, the page canvas
     * undefined.
     */
    | { readonly kind: "surface"; readonly proxied?: true }
    | { readonly kind: "unspelled" }
    /**
     * What generation prepared of the argument when it reached the call
     * (a packaged asset's path, the options struct of the assets it
     * registered): the engine reach's spelling.
     */
    | {
          readonly kind: "prepared";
          /**
           * Whether its preparation records nothing and reads only what
           * generation knows the same at every run of the call (a pinned
           * enum member by name) or what the call's operands spell at run
           * time (`PreparedCall`), so the reach prepares it wherever the
           * call runs.
           */
          readonly anywhere?: true;
      }
    /** An argument another one's preparation spells: nothing of its own. */
    | { readonly kind: "absorbed" }
    /**
     * A function the runtime calls each frame before rendering, with the
     * frame's delta in milliseconds (`(deltaMs: number) => void`): a
     * closure over the program's state.
     */
    | { readonly kind: "frame-callback" }
    /** A function the runtime calls once, later, with no arguments (`() => void`): a scene's disposal. */
    | { readonly kind: "callback" }
    /**
     * An options bag of predicates the runtime calls later: each of
     * `members` a function or absent, which `spell` takes in `members`
     * order as the native predicate, an absent one undefined. One of
     * `eventMembers` the runtime calls with the press's pointer event,
     * which its predicate may read (`event`: `bbl::ir::event_predicate`);
     * another takes no argument (`bbl::ir::predicate_callback`).
     */
    | {
          readonly kind: "predicate-bag";
          readonly members: readonly string[];
          readonly eventMembers: readonly string[];
          readonly booleanMembers?: readonly string[];
          /** An options bag naming another member refuses with this. */
          readonly refusal: string;
          readonly spell: (
              predicates: readonly (
                  { readonly cpp: string; readonly event: boolean } | undefined
              )[],
              booleans: readonly (string | undefined)[],
          ) => string;
      }
    /**
     * An options bag of callbacks the runtime calls later: each of
     * `members` a function or absent, which `spell` takes in `members`
     * order as the native callback, an absent one undefined.
     */
    | {
          readonly kind: "callback-bag";
          readonly members: readonly BagCallback[];
          /** An options bag naming another member refuses with this. */
          readonly refusal: string;
          readonly spell: (
              callbacks: readonly (string | undefined)[],
          ) => string;
      }
    /**
     * A function the runtime calls with each native event record of type
     * `event`, which `value` spells as the program's value
     * (`bbl::ir::event_callback`).
     */
    | {
          readonly kind: "event-callback";
          readonly event?: string;
          /** When set, derives the C++ event type and passes native callbacks a `TypedArray` directly without boxing. */
          readonly typedElement?: TypedArrayElement;
          readonly value: (record: string) => string;
      }
    /**
     * An options bag spelled at run time from its fields (the bag itself
     * as a `SpelledField`): what no generation record depends on.
     */
    | {
          readonly kind: "bag";
          /** Its members that are callbacks the runtime calls later, walked as a `callback-bag`'s. */
          readonly callbacks?: readonly BagCallback[];
          /** Native typed-array element kinds this bag argument accepts without boxing. */
          readonly typedArrayElements?: readonly TypedArrayElement[];
          /** True when the typed array may be undefined and `spell` takes it as held (`SpelledField.optionalTypedArray`): an argument whose type admits null or another value is boxed. */
          readonly optionalTypedArray?: true;
          /** Native engine-handle array element kind this bag argument accepts without boxing. */
          readonly handleListElement?: EngineObjectKind;
          /** True when `spell` reads the outer argument as a boxed `bbl::ir::Value` instead of by fields. */
          readonly boxesBag?: true;
          /** Fields the operation may write through the supplied object. */
          readonly writesFields?: readonly string[];
          /** Field names whose values `spell` reads via `.boxed()` rather than natively. */
          readonly boxedFields?: readonly string[];
          /** The engine keeps the arrays its fields hold as the program's own, and gives them back (`StorageFlowResult.sharedArrays`). */
          readonly sharesArrays?: true;
          /** Its native form, calling `engine()` only when the bag needs the program's engine. */
          readonly spell: (bag: SpelledField, engine: () => string) => string;
      }
    /**
     * A declarative typed options struct read from a runtime `bbl::ir::Value`
     * bag (`typedBagCpp`): shared C++ struct-unpacking emitter.
     */
    | ({ readonly kind: "typed-bag" } & TypedBagSpec);

/** Field conversion kind for a declarative runtime options bag (`typedBagCpp`). */
export type TypedBagFieldKind =
    | "bool"
    | "number"
    | "string"
    | "vec3"
    | "vec4"
    | {
          readonly kind: "handle";
          readonly handle: EngineObjectKind;
          readonly label: string;
      }
    | {
          readonly kind: "custom";
          readonly assign: (valueVar: string, targetField: string) => string;
      };

/** One field of a declarative runtime options struct (`TypedBagSpec`). */
export interface TypedBagField {
    readonly ts: string;
    readonly cpp: string;
    readonly kind: TypedBagFieldKind;
    readonly required?: true;
    readonly presentFlag?: string;
}

/** Declarative specification for unpacking a runtime `bbl::ir::Value` bag into a C++ struct. */
export interface TypedBagSpec {
    readonly struct: string;
    readonly fields: readonly TypedBagField[];
    readonly nullable?: true;
    readonly nonNull?: true;
}

/** Stores the field of a typed bag's struct `o` the `bbl::ir::Value` `v` holds, where it holds one. */
export function typedBagStoreCpp(field: TypedBagField, v: string): string {
    const target = `o.${field.cpp}`;
    let assign: string;
    if (typeof field.kind === "string") {
        assign =
            field.kind === "bool"
                ? `${target} = bbl::ir::truthy(${v});`
                : field.kind === "number"
                  ? `${target} = bbl::ir::to_number(${v});`
                  : field.kind === "string"
                    ? `${target} = bbl::ir::to_string(${v});`
                    : field.kind === "vec3"
                      ? `${target} = bbl::ir::vec3_point<bbl::Vec3d>(${v});`
                      : `${target} = bbl::ir::vec4_point<bbl::Vec4d>(${v});`;
    } else if (field.kind.kind === "handle") {
        assign = `${target} = bbl::ir::unbox_engine<${engineObjectCppType(field.kind.handle)}>(${v}, ${stringLiteral(field.kind.label)});`;
    } else {
        assign = field.kind.assign(v, target);
    }
    if (field.presentFlag) assign = `${assign} o.${field.presentFlag} = true;`;
    return field.required
        ? assign
        : `if (!bbl::ir::is_nullish(${v})) { ${assign} }`;
}

/** Spells a runtime `bbl::ir::Value` options bag into a C++ struct per `spec`. */
export function typedBagCpp(boxed: string, spec: TypedBagSpec): string {
    const reads = spec.fields.map(
        (field, i) =>
            `bbl::ir::PropertyCache c${i}; const bbl::ir::Value f${i} = bbl::ir::get(v, ${stringLiteral(field.ts)}, c${i}); ${typedBagStoreCpp(field, `f${i}`)}`,
    );
    if (spec.nullable) {
        return `([](const bbl::ir::Value& v) -> bbl::js::Nullable<${spec.struct}> { if (bbl::ir::is_nullish(v)) return std::nullopt; ${spec.struct} o{}; ${reads.join(" ")} return o; }(${boxed}))`;
    }
    const guard = spec.nonNull ? "" : "if (bbl::ir::is_nullish(v)) return o; ";
    return `([](const bbl::ir::Value& v) -> ${spec.struct} { ${spec.struct} o{}; ${guard}${reads.join(" ")} return o; }(${boxed}))`;
}

interface EngineOperationCommon {
    /** Its parameters' native forms, in order. */
    readonly parameters: readonly EngineArgument[];
    /** How many leading parameters a call must pass; the rest take their default. */
    readonly required: number;
    /** The handle kind of its result; undefined for none. */
    readonly result?: EngineObjectKind;
    /**
     * The operand its result clones, by index: a mesh's clone is a mesh of
     * its own (`recordMeshClone`), whatever node `result` names.
     */
    readonly cloneOf?: number;
    /**
     * How the result's handle storage holds the native result, when that is
     * not of the handle's type (a solid texture, held as a file one).
     */
    readonly held?: (result: string) => string;
    /**
     * Whether its result is the pin's detach function, held as the function
     * value `detachFunctionCpp` makes of the native callback: a callback
     * parameter takes it as any function value.
     */
    readonly detach?: true;
    /** Whether its result is a plain JavaScript value its spelling builds (`bbl::ir::Value`), not an engine object. */
    readonly value?: true;
    /** Its result where it is a native primitive (`addSprite2DIndex`'s index, a double). */
    readonly primitive?: "number";
    /**
     * The call over its operands as run-time spellings, in place of
     * `spell`: one whose native call the operands' engine objects choose.
     */
    readonly spellOperands?: PreparedCall;
    /** The features a call reaches, in order (`reachFeatureIn`). */
    readonly features: readonly Feature[];
    /** The IR runtime header (`bblite/<header>`) a call needs included in the entry. */
    readonly irHeader?: string;
    /**
     * Whether a call is a root of the pin's lowered audio family, which
     * joins the program's library header (`recordAudioLibraryRoot`).
     */
    readonly audioLibraryRoot?: true;
    /** Whether generation consumes a call whole (a bake's build or step): it spells nothing. */
    readonly generation?: true;
    /** Whether the call's only effect is one the native realm does not represent (`inertPinnedExports`): it spells nothing. */
    readonly inert?: true;
    /** The scene mesh profile a call records (`SceneManifest.recordSceneMesh`). */
    readonly sceneMesh?: string;
    /** The vertex streams that profile records, for a mesh made from data. */
    readonly sceneMeshStreams?: {
        readonly hasUv2: boolean;
        readonly hasTangents: boolean;
        readonly hasColors: boolean;
    };
    /**
     * The family facts of the material a call makes; making one records a
     * scene material slot (`SceneManifest.recordSceneMaterialSlot`).
     */
    readonly material?: Pick<ObjectFacts, "standardMaterial">;
    /** The light kind of the light a call makes. */
    readonly lightKind?: LightKind;
    /**
     * Whether a call's reach records program state of its own (the engine,
     * a scene, a camera a scene keeps, the scene a light joins, the
     * registration, the start), so generation follows it in run order.
     */
    readonly ordered?: true;
    /**
     * Whether the runtime completes it before it returns: awaiting its
     * promise settles at once (the browser's `createEngine` resolves once
     * the device is ready; the native engine is ready when it returns).
     */
    readonly synchronous: boolean;
    /**
     * A native function a call needs defined once in the program (the
     * scene's default render task an `addTask` builds first): its name and
     * its prototype and lines.
     */
    readonly native?: {
        readonly name: string;
        readonly lower: () => {
            readonly prototype: string;
            readonly lines: readonly string[];
        };
    };
}

/**
 * An engine operation: either `spell(engine, args)` when the native call needs
 * the program's engine, or `spellNoEngine(args)` when it runs without one.
 */
export type EngineOperation = EngineOperationCommon &
    (
        | {
              /**
               * The native call: `engine` is the engine the operation runs on,
               * each argument spelled in its parameter's form (the canvas as
               * ""), an omitted one undefined.
               */
              readonly spell: (
                  engine: string,
                  args: readonly (string | undefined)[],
              ) => string;
              readonly spellNoEngine?: undefined;
          }
        | {
              readonly spell?: undefined;
              /** The native call for an operation that does not take an engine. */
              readonly spellNoEngine: (
                  args: readonly (string | undefined)[],
              ) => string;
          }
    );

/** Spells an `EngineOperation` when an engine expression is available. */
export function spellEngineOperation(
    operation: EngineOperation,
    engine: string,
    args: readonly (string | undefined)[],
): string {
    return operation.spellNoEngine
        ? operation.spellNoEngine(args)
        : operation.spell(engine, args);
}

/**
 * An option's native form: a number at the call's precision, a float or
 * a double, a 32-bit count, two float lanes (read as `name.0`,
 * `name.1`), or a three-number colour (`bbl::Color3`).
 */
export type EngineOptionForm =
    "number" | "float" | "double" | "count" | "float2" | "color3";

/**
 * A builder's options: the names a call may pass, in the order they are
 * spelled, each one's native form, and the native struct's
 * fields from the supplied options' spellings and the pinned defaults.
 * Every reader of a builder's options (validation, the CSG source, the
 * IR) reads this one list, so an option none ignores reaches the geometry.
 */
export interface EngineOptions<Fields extends readonly string[]> {
    readonly names: readonly string[];
    readonly forms: Readonly<Record<string, EngineOptionForm>>;
    /** The option a number passed in place of the options object is. */
    readonly scalar?: string;
    /** The options a call must pass. */
    readonly required?: readonly string[];
    /** The values an option takes, where it takes only some. */
    readonly choices?: Readonly<Record<string, readonly number[]>>;
    readonly fields: (
        option: (name: string) => string | undefined,
        precision: "float" | "double",
    ) => Fields;
    /** The native struct's initializer from its fields. */
    readonly initializer: (fields: Fields) => string;
}

const joinedFields = (fields: readonly string[]): string => fields.join(", ");

/** What spells an options argument the IR passes: its names and forms, and its initializer from supplied spellings. */
export interface SpelledOptions {
    readonly names: readonly string[];
    readonly forms: Readonly<Record<string, EngineOptionForm>>;
    readonly scalar?: string;
    readonly required?: readonly string[];
    readonly choices?: Readonly<Record<string, readonly number[]>>;
    /** The initializer from the supplied options' spellings. */
    spell(
        option: (name: string) => string | undefined,
        precision: "float" | "double",
    ): string;
}

/** A builder's options as an options argument spells them. */
function spelledOptions<Fields extends readonly string[]>(
    options: EngineOptions<Fields>,
): SpelledOptions {
    return {
        names: options.names,
        forms: options.forms,
        ...(options.scalar !== undefined ? { scalar: options.scalar } : {}),
        ...(options.required ? { required: options.required } : {}),
        ...(options.choices ? { choices: options.choices } : {}),
        spell: (option, precision) =>
            options.initializer(options.fields(option, precision)),
    };
}

/** `BoxOptions`: a side defaults to `size`, which defaults to 1. */
export const BOX_OPTIONS: EngineOptions<[string, string, string]> = {
    names: ["size", "width", "height", "depth"],
    forms: {
        size: "number",
        width: "number",
        height: "number",
        depth: "number",
    },
    scalar: "size",
    fields: (option, precision) => {
        const size = option("size") ?? (precision === "float" ? "1.0f" : "1.0");
        return [
            option("width") ?? size,
            option("height") ?? size,
            option("depth") ?? size,
        ];
    },
    initializer: joinedFields,
};

/** The pinned mesh-data factories' native calls, over their options' fields (`BOX_OPTIONS`, `SPHERE_OPTIONS`, `CYLINDER_OPTIONS`). */
const MESH_DATA_CPP = {
    box: (fields: string): string => `bbl::create_box_data(${fields})`,
    sphere: (fields: string): string =>
        `bbl::create_sphere_data(bbl::SphereOptions{${fields}})`,
    cylinder: (fields: string): string =>
        `bbl::create_cylinder_data(bbl::CylinderOptions{${fields}})`,
} as const;

/**
 * `SphereOptions`: 32 segments, each axis's diameter defaulting to
 * `diameter`, which defaults to 1. Diameters are doubles: the pin halves
 * them as JavaScript numbers before the vertex chain rounds.
 */
export const SPHERE_OPTIONS: EngineOptions<[string, string, string, string]> = {
    names: ["segments", "diameter", "diameterX", "diameterY", "diameterZ"],
    forms: {
        segments: "count",
        diameter: "double",
        diameterX: "double",
        diameterY: "double",
        diameterZ: "double",
    },
    fields: (option) => {
        const pinned = (local: string): number =>
            pinnedMeshOptionDefault(
                "src/mesh/create-sphere.ts",
                "createSphereData",
                local,
            );
        const diameter =
            option("diameter") ?? doubleLiteral(pinned("baseDiameter"));
        return [
            option("segments") ?? `${pinned("segments")}u`,
            option("diameterX") ?? diameter,
            option("diameterY") ?? diameter,
            option("diameterZ") ?? diameter,
        ];
    },
    initializer: joinedFields,
};

/** `createFlatGroundData`'s options, in the order the native record takes them. */
const GROUND_OPTIONS: EngineOptions<[string, string, string, string, string]> =
    {
        names: ["width", "height", "subdivisions", "uvScale"],
        forms: {
            width: "double",
            height: "double",
            subdivisions: "count",
            uvScale: "float2",
        },
        fields: (option) => [
            option("width") ?? "1.0",
            option("height") ?? "1.0",
            option("subdivisions") ?? "1u",
            option("uvScale.0") ?? "1.0f",
            option("uvScale.1") ?? "1.0f",
        ],
        // The UV scale's lanes are a `bbl::Vec2`.
        initializer: ([width, height, subdivisions, u, v]) =>
            `${width}, ${height}, ${subdivisions}, bbl::Vec2{${u}, ${v}}`,
    };

/** The height range a height map displaces its grid by: `minHeight` and `maxHeight`, the pin's 0 and 1 where omitted. */
function heightRangeFields(
    option: (name: string) => string | undefined,
): [string, string] {
    return [option("minHeight") ?? "0.0", option("maxHeight") ?? "1.0"];
}

/**
 * `createGroundFromHeightMap`'s options: the flat grid's
 * (`GROUND_OPTIONS`), which the pin builds first, then its height range
 * (`heightRangeFields`).
 */
const GROUND_HEIGHT_MAP_OPTIONS: EngineOptions<
    [string, string, string, string, string, string, string]
> = {
    names: [...GROUND_OPTIONS.names, "minHeight", "maxHeight"],
    forms: {
        ...GROUND_OPTIONS.forms,
        minHeight: "double",
        maxHeight: "double",
    },
    fields: (option, precision) => [
        ...GROUND_OPTIONS.fields(option, precision),
        ...heightRangeFields(option),
    ],
    initializer: ([width, height, subdivisions, u, v, min, max]) =>
        `bbl::GroundOptions{${GROUND_OPTIONS.initializer([width, height, subdivisions, u, v])}}, ${min}, ${max}`,
};

/**
 * `CylinderOptions`: its height, the two ends (`diameter` the pin's
 * shorthand for both, each end overriding it), tessellation and
 * subdivisions, each default the factory's own `??` value; and whether
 * the scene named a zero top, a question about the named option.
 */
const CYLINDER_OPTIONS: EngineOptions<
    [string, string, string, string, string, string]
> = {
    // The shorthand first.
    names: [
        "diameter",
        "height",
        "diameterTop",
        "diameterBottom",
        "tessellation",
        "subdivisions",
    ],
    forms: {
        height: "double",
        diameter: "double",
        diameterTop: "double",
        diameterBottom: "double",
        tessellation: "double",
        subdivisions: "double",
    },
    fields: (option) => {
        const pinned = (local: string): string =>
            doubleLiteral(
                pinnedMeshOptionDefault(
                    "src/mesh/create-cylinder.ts",
                    "createCylinderData",
                    local,
                ),
            );
        const diameter = option("diameter");
        const top = option("diameterTop");
        return [
            option("height") ?? pinned("height"),
            top ?? diameter ?? pinned("diameterTop"),
            option("diameterBottom") ?? diameter ?? pinned("diameterBottom"),
            option("tessellation") ?? pinned("tessellation"),
            option("subdivisions") ?? pinned("subdivisions"),
            top === undefined ? "false" : `(${top} == 0.0)`,
        ];
    },
    initializer: joinedFields,
};

/**
 * `DiscOptions`: the whole pinned option set (radius, tessellation, arc),
 * each default the factory's own `??` value folded at generation.
 */
const DISC_OPTIONS: EngineOptions<[string, string, string]> = {
    names: ["radius", "tessellation", "arc"],
    forms: { radius: "double", tessellation: "double", arc: "double" },
    fields: (option) => {
        const field = (name: string): string =>
            option(name) ??
            doubleLiteral(
                pinnedMeshOptionDefault(
                    "src/mesh/create-disc.ts",
                    "createDiscData",
                    name,
                ),
            );
        return [field("radius"), field("tessellation"), field("arc")];
    },
    initializer: joinedFields,
};

/**
 * `CapsuleOptions`, in the pin's option order, which is the record's. The
 * one builder that resolves its options by truthiness
 * (`options.height ? options.height : 1`), so an omitted option and a zero
 * are one answer: the record carries zero for an option the scene did not
 * name, and the native body supplies every default itself (`radiusTop` to
 * `radius`, each cap to `capSubdivisions`).
 */
const CAPSULE_OPTIONS: EngineOptions<
    [string, string, string, string, string, string, string, string, string]
> = {
    names: [
        "height",
        "radius",
        "radiusTop",
        "radiusBottom",
        "tessellation",
        "subdivisions",
        "capSubdivisions",
        "topCapSubdivisions",
        "bottomCapSubdivisions",
    ],
    forms: {
        height: "double",
        radius: "double",
        radiusTop: "double",
        radiusBottom: "double",
        tessellation: "double",
        subdivisions: "double",
        capSubdivisions: "double",
        topCapSubdivisions: "double",
        bottomCapSubdivisions: "double",
    },
    fields: (option) => [
        option("height") ?? doubleLiteral(0),
        option("radius") ?? doubleLiteral(0),
        option("radiusTop") ?? doubleLiteral(0),
        option("radiusBottom") ?? doubleLiteral(0),
        option("tessellation") ?? doubleLiteral(0),
        option("subdivisions") ?? doubleLiteral(0),
        option("capSubdivisions") ?? doubleLiteral(0),
        option("topCapSubdivisions") ?? doubleLiteral(0),
        option("bottomCapSubdivisions") ?? doubleLiteral(0),
    ],
    initializer: joinedFields,
};

/** `PlaneOptions`: each side defaulting to `size`, which defaults to 1; floats. */
const PLANE_OPTIONS: EngineOptions<[string, string]> = {
    names: ["size", "width", "height"],
    forms: { size: "float", width: "float", height: "float" },
    fields: (option) => {
        const size =
            option("size") ??
            floatLiteral(
                pinnedMeshOptionDefault(
                    "src/mesh/create-plane.ts",
                    "createPlaneData",
                    "size",
                ),
            );
        return [option("width") ?? size, option("height") ?? size];
    },
    initializer: joinedFields,
};

/** `TorusOptions`, lengths doubles; an omitted option is the pinned factory's own `??` default. */
const TORUS_OPTIONS: EngineOptions<[string, string, string]> = {
    names: ["diameter", "thickness", "tessellation"],
    forms: { diameter: "double", thickness: "double", tessellation: "count" },
    fields: (option) => {
        const pinned = (local: string): number =>
            pinnedMeshOptionDefault(
                "src/mesh/create-torus.ts",
                "createTorusData",
                local,
            );
        return [
            option("diameter") ?? doubleLiteral(pinned("diameter")),
            option("thickness") ?? doubleLiteral(pinned("thickness")),
            option("tessellation") ?? `${pinned("tessellation")}u`,
        ];
    },
    initializer: joinedFields,
};

/** `createTorusKnotData`'s options: its curve's radius and tube, its two segment counts and its (p, q) winding. */
const TORUS_KNOT_FIELDS = [
    "radius",
    "tube",
    "radialSegments",
    "tubularSegments",
    "p",
    "q",
] as const;

/**
 * `TorusKnotOptions`, doubles: an omitted option is the pinned factory's
 * own `??` default, folded at generation (`pinnedMeshOptionDefault`).
 */
const TORUS_KNOT_OPTIONS: EngineOptions<string[]> = {
    names: TORUS_KNOT_FIELDS,
    forms: Object.fromEntries(
        TORUS_KNOT_FIELDS.map((name) => [name, "double"] as const),
    ),
    fields: (option) =>
        TORUS_KNOT_FIELDS.map(
            (name) =>
                option(name) ??
                doubleLiteral(
                    pinnedMeshOptionDefault(
                        "src/mesh/create-torus-knot.ts",
                        "createTorusKnotData",
                        name,
                    ),
                ),
        ),
    initializer: joinedFields,
};

/**
 * `setFog`'s config: every field required; `mode` is 0 (none), 1 (exp),
 * 2 (exp2) or 3 (linear), which the native setter takes as a float.
 */
const FOG_OPTIONS: EngineOptions<[string, string, string, string, string]> = {
    names: ["mode", "density", "start", "end", "color"],
    forms: {
        mode: "float",
        density: "float",
        start: "float",
        end: "float",
        color: "color3",
    },
    required: ["mode", "density", "start", "end", "color"],
    choices: { mode: [0, 1, 2, 3] },
    fields: (option) => [
        option("mode") ?? "",
        option("density") ?? "",
        option("start") ?? "",
        option("end") ?? "",
        option("color") ?? "",
    ],
    initializer: joinedFields,
};

/**
 * `createAnimationManager`'s native call: none of its options is the bare
 * call; else the engine they name, if any, and its
 * `bbl::PropertyAnimationManagerOptions` fields (`animationManagerFields`).
 */
function animationManagerCpp(options?: {
    readonly engine?: string;
    readonly fields: readonly string[];
}): string {
    return options === undefined
        ? "bbl::create_animation_manager()"
        : `bbl::create_animation_manager(${options.engine ? `${options.engine}, ` : ""}bbl::PropertyAnimationManagerOptions{${options.fields.join(", ")}})`;
}

/**
 * The `bbl::PropertyAnimationManagerOptions` designated fields of a fixed
 * step and an update callback, each spelled: a designated list names every
 * member without a default initializer once it names any.
 */
function animationManagerFields(
    fixedDelta: string | undefined,
    onUpdate: string | undefined,
    engineNamed: boolean,
): string[] {
    return [
        ...(fixedDelta ? [`.fixed_delta_ms = ${fixedDelta}`] : []),
        ...(fixedDelta || onUpdate
            ? [
                  `.on_update = ${onUpdate ?? "{}"}`,
                  `.source_engine_present = ${onUpdate && !engineNamed ? "false" : "std::nullopt"}`,
              ]
            : []),
    ];
}

/** The animation manager options the pin reads; a bag naming another refuses with `refusal`. */
const ANIMATION_MANAGER_OPTIONS = {
    names: ["engine", "fixedDeltaMs", "onUpdate"],
    refusal:
        "Animation manager options support engine, fixedDeltaMs and onUpdate.",
} as const;

/** An animation manager's `onUpdate`, called each frame with the frame's timestamp. */
const ANIMATION_MANAGER_UPDATE = {
    name: "onUpdate",
    natives: ["double"],
    argument: ([timestamp]) => `bbl::ir::Value(${timestamp})`,
} as const satisfies BagCallback;

/**
 * `createAnimationManager`'s options spelled at run time: its engine, fixed
 * step and update callback; with an update callback and no engine, the
 * manager runs on the program's.
 */
function animationManagerFromBag(
    bag: SpelledField,
    engine: () => string,
): string {
    const names =
        bag.names ??
        bag.fail("its options are spelled from an object literal only.");
    for (const name of names)
        if (!ANIMATION_MANAGER_OPTIONS.names.some((each) => each === name))
            bag.fail(ANIMATION_MANAGER_OPTIONS.refusal);
    const named = bag.field?.("engine");
    if (named && named.handle !== "engine")
        named.fail("its engine is an engine.");
    const fixedDelta = bag.field?.("fixedDeltaMs");
    const update = bag.field?.("onUpdate");
    const onUpdate =
        update &&
        (update.callback?.(ANIMATION_MANAGER_UPDATE) ??
            update.fail("its onUpdate is a callback the engine reach walked."));
    const runsOn = named?.cpp ?? (onUpdate ? engine() : undefined);
    return animationManagerCpp({
        ...(runsOn ? { engine: runsOn } : {}),
        fields: animationManagerFields(
            fixedDelta &&
                (fixedDelta.number?.() ??
                    fixedDelta.fail("its fixedDeltaMs is a number.")),
            onUpdate,
            named !== undefined,
        ),
    });
}

/**
 * The clustered light field (src/light/clustered.ts): a container of point
 * and spot records the native side fills, its factories' options read off
 * the pin's own interfaces (`clusteredOptionFields`), and its addition to
 * one scene, which bakes the light capacity and the point-versus-spot
 * layout (`reachClusteredContainer`).
 */
export const CLUSTERED_LIGHTS = {
    options: {
        container: "ClusteredLightContainerOptions",
        point: "ClusteredPointLightOptions",
        spot: "ClusteredSpotLightOptions",
    },
    fields: (
        name: string,
    ): readonly {
        readonly name: string;
        readonly optional: boolean;
        readonly kind: "number" | "vec3";
    }[] => clusteredOptionFields(sharedPinnedContext(), name),
    onlyRefusal: (what: string, names: readonly string[]): string =>
        `${what} takes only ${names.join(", ")}.`,
    frozenRefusal:
        "A clustered light created after `addClusteredLightContainer` is refused: the pin bakes the light capacity and the point-versus-spot data layout when the GPU state is built, and its own refresh throws rather than growing either.",
    secondSceneRefusal:
        "A clustered light container is added to one scene: the pin stores it on `scene._clusteredLightContainer` and stamps every material present, so a second call would leave the first scene's materials bound to another scene's textures.",
    addFeatures: ["light:clustered", "renderer:scene"] satisfies Feature[],
    dirtyFeature: "light:clustered" satisfies Feature,
    /**
     * A factory's options struct: each option the scene named, in the
     * interface's order, spelled by `spell` (a tuple a `bbl::ClusteredVector`,
     * a number a double); the rest absent so the factory's own `??`
     * resolves them, a required one refusing through `fail`.
     */
    optionsCpp: (
        name: string,
        what: string,
        spell: (field: {
            readonly name: string;
            readonly kind: "number" | "vec3";
        }) => string | undefined,
        fail: (message: string) => never,
    ): string => {
        const named = CLUSTERED_LIGHTS.fields(name).flatMap((field) => {
            const cpp = spell(field);
            if (cpp === undefined) {
                if (!field.optional) fail(`${what} requires ${field.name}.`);
                return [];
            }
            return [`.${field.name} = ${cpp}`];
        });
        return `bbl::${name}{${named.join(", ")}}`;
    },
    containerCpp: (engine: string, options: string): string =>
        `bbl::create_clustered_light_container(${engine}, ${options})`,
    lightCpp: (
        spot: boolean,
        engine: string,
        container: string,
        options: string,
    ): string =>
        `bbl::create_clustered_${spot ? "spot" : "point"}_light(${engine}, ${container}, ${options})`,
    addCpp: (engine: string, scene: string, container: string): string =>
        `bbl::add_clustered_light_container(${engine}, ${scene}, ${container})`,
    dirtyCpp: (engine: string, container: string): string =>
        `bbl::mark_clustered_light_container_dirty(${engine}, ${container})`,
} as const;

/** A clustered factory's options spelled at run time from its bag (`CLUSTERED_LIGHTS.optionsCpp`). */
function clusteredOptionsFromBag(
    name: string,
    what: string,
    bag: SpelledField,
): string {
    const fields = CLUSTERED_LIGHTS.fields(name).map((field) => field.name);
    for (const each of bag.names ??
        bag.fail("its options are an object literal here."))
        if (!fields.includes(each))
            bag.fail(CLUSTERED_LIGHTS.onlyRefusal(what, fields));
    return CLUSTERED_LIGHTS.optionsCpp(
        name,
        what,
        (field) => {
            const value = bag.field?.(field.name);
            if (!value) return undefined;
            if (field.kind === "number")
                return spelledNumber(value, `its ${field.name}`);
            const refusal = `its ${field.name} is a three-number tuple here.`;
            const lanes = value
                .elements?.()
                .map(
                    (lane) =>
                        lane.number?.() ??
                        lane.fail(`its ${field.name} lanes are numbers here.`),
                );
            // The light keeps an array the program holds, as the pin does.
            if (!lanes)
                return `bbl::ir::clustered_vector(${value.boxed?.() ?? value.fail(refusal)})`;
            if (lanes.length !== 3) value.fail(refusal);
            return `bbl::ClusteredVector{${lanes.join(", ")}}`;
        },
        bag.fail,
    );
}

/**
 * `setClipPlane(scene, plane)` (src/scene/scene-ubo-extras.ts): the plane
 * stored on the scene, its UBO lane's writer registered at the same call,
 * which importing the setter opts into.
 */
const SCENE_CLIP_PLANE = {
    feature: "renderer:clip-plane" satisfies Feature,
    /** The plane a `bbl::Vec4` of four float lanes. */
    cpp: (scene: string, plane: string): string =>
        `bbl::set_scene_clip_plane(${scene}, ${plane})`,
} as const;

/**
 * A registered scene's withdrawal (`unregisterScene`), the rebuild of
 * its renderables a topology change armed (`rebuildSceneRenderables`),
 * and its disposal (`disposeScene`).
 */
const SCENE_REGISTRATION = {
    unregisterCpp: (scene: string): string => `bbl::unregister_scene(${scene})`,
    disposeCpp: (scene: string): string => `bbl::dispose_scene(${scene})`,
    rebuildCpp: (scene: string): string =>
        `bbl::rebuild_scene_renderables(${scene})`,
} as const;

/** `disposeEngine(engine)`. */
const ENGINE_DISPOSAL = {
    feature: "engine:dispose",
    cpp: (engine: string): string => `bbl::dispose_engine(${engine})`,
} as const;

/**
 * A thin-instance pool's updates after it is attached: its visible count
 * (`setThinInstanceCount`, or its draw count alone) and its matrices
 * published (`flushThinInstances`), each recording the mesh's pool
 * (`recordThinInstanceMesh`).
 */
const THIN_INSTANCE_UPDATES = {
    features: [
        "mesh:thin-instances",
        "mesh:thin-instances-dynamic",
    ] satisfies Feature[],
    countCpp: (
        engine: string,
        mesh: string,
        count: string,
        drawOnly = false,
    ): string =>
        `bbl::${drawOnly ? "set_thin_instance_draw_count" : "set_thin_instance_count"}(${engine}, ${mesh}, ${count})`,
    flushCpp: (engine: string, mesh: string): string =>
        `bbl::flush_thin_instances(${engine}, ${mesh})`,
    /** One instance's matrix, `matrix` a `bbl::js::NumericArrayView` of its lanes. */
    matrixCpp: (
        engine: string,
        mesh: string,
        index: string,
        matrix: string,
    ): string =>
        `bbl::set_thin_instance_matrix(${engine}, ${mesh}, ${index}, ${matrix})`,
    /** One instance appended, `matrix` a `bbl::js::NumericArrayView` of its lanes, copied; its index. */
    addCpp: (engine: string, mesh: string, matrix: string): string =>
        `bbl::add_thin_instance(${engine}, ${mesh}, ${matrix})`,
    /** One instance removed, the last moved into its place. */
    removeCpp: (engine: string, mesh: string, index: string): string =>
        `bbl::remove_thin_instance(${engine}, ${mesh}, ${index})`,
    /** Opt a pool into stable indirect draw arguments before its count changes. */
    enableDynamicDrawCountCpp: (engine: string, mesh: string): string =>
        `bbl::enable_thin_instance_dynamic_draw_count(${engine}, ${mesh})`,
    /** Per-instance culling bounding-radius pad. */
    cullBoundsPadCpp: (engine: string, mesh: string, pad: string): string =>
        `bbl::set_thin_instance_cull_bounds_pad(${engine}, ${mesh}, ${pad})`,
    /** Update one instance's RGBA color in place. */
    colorCpp: (
        engine: string,
        mesh: string,
        index: string,
        r: string,
        g: string,
        b: string,
        a: string,
    ): string =>
        `bbl::set_thin_instance_color(${engine}, ${mesh}, ${index}, ${r}, ${g}, ${b}, ${a})`,
} as const;

/**
 * `onRenderTargetTextureResize(target, callback)`: the callback after
 * each resize of a surface-sized target's texture, until the native
 * unsubscribe its result is runs.
 */
const RENDER_TARGET_TEXTURE_RESIZE = {
    features: [
        "frame-graph:resources",
        "frame-graph:surface-target",
        "engine:gpu-retirement",
    ] satisfies Feature[],
    cpp: (engine: string, target: string, callback: string): string =>
        `bbl::on_render_target_texture_resize(${engine}, ${target}, ${callback})`,
} as const;

/**
 * `enableRenderTaskMeshRefresh(task)`
 * (src/frame-graph/render-task-mesh-refresh.ts): a retained render task
 * follows its meshes' bindings as they change.
 */
export const RENDER_TASK_MESH_REFRESH = {
    features: [
        "renderer:scene",
        "renderer:geometry-output",
        "frame-graph:task-mesh-refresh",
    ] satisfies Feature[],
    renderTaskRefusal: "Mesh refresh requires a retained render task.",
    cpp: (engine: string, task: string): string =>
        `bbl::enable_render_task_mesh_refresh(${engine}, ${task})`,
} as const;

/**
 * A frame task's own `record` and `dispose`. An effect task's are methods
 * the scene reads, replaces and calls (`effect_task_method`), through the
 * base `Task` type too, whose kind the native call checks; a render task's
 * `dispose` is called only.
 */
export const FRAME_TASK_METHODS = {
    /** Whether `name` is one of them. */
    has: (name: string): boolean => name === "dispose" || name === "record",
    /** Which of them `type` has here, `use` a call of the task's method, a read or a store. */
    owner: (
        type: ts.Type,
        name: string,
        use: "call" | "read" | "store",
    ): "effect" | "render" | "refused" | undefined => {
        if (!FRAME_TASK_METHODS.has(name)) return undefined;
        const named = (...types: string[]): boolean =>
            presentMembers(type).every((member) => isPinnedType(member, types));
        return named("EffectRenderTask", "Task")
            ? "effect"
            : named("RenderTask") && name === "dispose" && use === "call"
              ? "render"
              : "refused";
    },
    refusal:
        "A frame task's record and dispose are an effect render task's here, and a render task's dispose, called.",
    features: {
        effect: ["frame-graph:task-method-slots"],
        render: ["frame-graph:task-disposal", "frame-graph:target-disposal"],
    } satisfies Record<string, readonly Feature[]>,
    readCpp: (engine: string, task: string, name: string): string =>
        `bbl::ir::callback_value(bbl::effect_task_method(${engine}, ${task}, ${name === "dispose"}))`,
    storeCpp: (
        engine: string,
        task: string,
        name: string,
        method: string,
    ): string =>
        `bbl::set_effect_task_method(${engine}, ${task}, ${name === "dispose"}, bbl::ir::void_callback(${method}));`,
    callCpp: (
        owner: "effect" | "render",
        engine: string,
        task: string,
        name: string,
    ): string =>
        owner === "render"
            ? `bbl::dispose_render_task(${engine}, ${task});`
            : `bbl::effect_task_method(${engine}, ${task}, ${name === "dispose"})();`,
} as const;

/**
 * `enableCsmStaticCache(engine, generator, options)`
 * (src/shadow/enable-csm-static-cache.ts): the pin rejects its promise
 * rather than throwing, so the native call returns the rejection, which
 * becomes the awaited promise's. `refitAngle` is required; each other
 * option is the native call's optional, absent where the scene names none.
 */
const CSM_STATIC_CACHE = {
    feature: "shadow:csm-static-cache",
    options: [
        "refitAngle",
        "refitMaxIntervalMs",
        "staticCascadesPerFrame",
        "cascadeCoveragePadding",
    ],
    optionsRefusal:
        "enableCsmStaticCache options are refitAngle, refitMaxIntervalMs, staticCascadesPerFrame and cascadeCoveragePadding.",
    requiredRefusal: "enableCsmStaticCache requires refitAngle.",
    /** One option's operand from its spelling (undefined unnamed): `refitAngle` as it is, another the native optional. */
    optionCpp: (name: string, cpp: string | undefined): string =>
        name === "refitAngle"
            ? (cpp ?? "")
            : cpp === undefined
              ? "std::nullopt"
              : `std::optional<double>{${cpp}}`,
    /** The native call over the options' operands in `options` order, returning its rejection. */
    cpp: (
        engine: string,
        generator: string,
        options: readonly string[],
    ): string =>
        `bbl::enable_csm_static_cache(${[engine, generator, ...options].join(", ")})`,
    /** The promise of a call whose rejection `rejection` names. */
    promiseCpp: (rejection: string): string =>
        rejectedWhenRefused(
            rejection,
            "bbl::js::PromiseVoid",
            "bbl::js::Promise<bbl::js::PromiseVoid>::resolved({})",
        ),
} as const;

/** An operation lowered for a glTF animation group alone, given a property one. */
export function gltfAnimationGroupOnly(operation: string): string {
    return `${operation} is lowered for a glTF animation group; a property animation group is driven by its manager.`;
}

/**
 * `setAnimationAdditive(group, options?)` (src/animation/weighted-gltf-mixer.ts):
 * the group gains its additive reference and, when a manager already owns
 * it, blending is enabled on that owner. The reference resolves at
 * generation where the pin validates it: the pair and a time that is not
 * finite and non-negative refuse as the pinned setter throws; a frame
 * (`referenceFrame ?? 0`) is divided by the pinned frame rate natively.
 */
export const ANIMATION_ADDITIVE = {
    features: [
        "animation:gltf-groups",
        "animation:gltf-additive",
        // The setter reaches the mixer module and, through the owner, the
        // manager machinery, as `enableAnimationBlending` does.
        "animation:gltf-blending",
        "animation:managed-groups",
    ] satisfies Feature[],
    options: ["referenceFrame", "referenceTime"],
    optionsRefusal:
        "Additive animation options support referenceFrame and referenceTime.",
    bothRefusal:
        "Additive animation reference must use either referenceFrame or referenceTime, not both - the pinned setter throws on the pair.",
    unknownRefusal:
        "An additive animation reference resolves at generation: the pinned setter validates it before any frame runs.",
    /** The refusal of a reference the pinned guard throws on (a frame's sign and finiteness are its time's). */
    invalid: (reference: number): string | undefined =>
        Number.isFinite(reference) && reference >= 0
            ? undefined
            : `Additive animation reference time must be a finite non-negative number, got ${reference}.`,
    cpp: (
        engine: string,
        group: string,
        reference: { readonly time: boolean; readonly cpp: string },
    ): string =>
        `bbl::${reference.time ? "set_animation_additive" : "set_animation_additive_from_frame"}(${engine}, ${group}, ${reference.cpp})`,
} as const;

/**
 * An operation's list of engine objects: either a native `bbl::js::Array<Handle>`
 * (`handleList`) or a dynamic array value (`engine_array`'s), converted to
 * `std::vector<handle>` via `bbl::ir::engine_handles`.
 */
function engineHandleList(
    operation: string,
    noun: string,
    handleKind: EngineObjectKind,
    handle: string,
    kind: string,
): EngineArgument {
    return {
        kind: "bag",
        handleListElement: handleKind,
        spell: (list) => {
            const native = list.handleList?.(handleKind);
            if (native) return `bbl::ir::engine_handles<${handle}>(${native})`;
            return `bbl::ir::engine_handles<${handle}>(${
                list.boxed?.() ??
                list.fail(`${operation}'s ${noun} are an array value here.`)
            }, "${kind}")`;
        },
    };
}

/**
 * `resizeMeshGeometry` of a mesh or, `shared`, `resizeSharedMeshGeometry`
 * of meshes sharing one geometry: its streams replaced, the four optional
 * ones (`std::optional<js::F32Array>`) after the indices.
 */
function meshGeometryResizeCpp(
    shared: boolean,
    engine: string,
    meshes: string,
    streams: readonly string[],
): string {
    return `bbl::${shared ? "resize_shared_retained_mesh_geometry" : "resize_retained_mesh_geometry"}(${[engine, meshes, ...streams].join(",")})`;
}

/**
 * The four optional CPU vertex streams (`uvs`, `uvs2`, `tangents`, `colors`)
 * passed to mesh geometry resize/update calls: each none where it is
 * undefined, else a Float32Array. A native one, or one whose none is
 * undefined, is taken as held; any other form (one that may be null, a
 * union, a value) is boxed, which the run checks.
 */
function optionalGeometryStreams(name: string): EngineArgument[] {
    return Array.from({ length: 4 }, (): EngineArgument => ({
        kind: "bag",
        typedArrayElements: ["f32"],
        optionalTypedArray: true,
        spell: (stream) =>
            `bbl::ir::optional_typed_array<float>(${
                stream.optionalTypedArray?.("f32") ??
                stream.boxed?.() ??
                stream.fail(
                    `${name}'s optional streams are held as values here.`,
                )
            }, "${name}")`,
    }));
}

const PREPARED_MATERIAL_PREDICATE: EngineOperation = {
    features: [],
    parameters: [{ kind: "prepared", anywhere: true }],
    required: 1,
    spellNoEngine: () => "",
    value: true,
    synchronous: true,
};

/** `resizeMeshGeometry` or, `shared`, `resizeSharedMeshGeometry`: every stream read at run time, an optional one possibly undefined. */
function meshGeometryResize(shared: boolean): EngineOperation {
    const name = shared ? "resizeSharedMeshGeometry" : "resizeMeshGeometry";
    return {
        features: ["mesh:resize-geometry", "renderer:scene"],
        parameters: [
            handle("engine"),
            shared
                ? engineHandleList(
                      name,
                      "meshes",
                      "mesh",
                      "bbl::MeshHandle",
                      "a mesh",
                  )
                : handle("mesh"),
            { kind: "typed-array", element: "f32" },
            { kind: "typed-array", element: "f32" },
            { kind: "typed-array", element: "u32" },
            ...optionalGeometryStreams(name),
        ],
        required: 5,
        spellNoEngine: ([engine, meshes, ...streams]) =>
            meshGeometryResizeCpp(
                shared,
                engine ?? "",
                meshes ?? "",
                streams.map((stream) => stream ?? "std::nullopt"),
            ),
        synchronous: true,
    };
}

/** An operation's glTF animation groups (`engineHandleList`). */
function animationGroupList(operation: string): EngineArgument {
    return engineHandleList(
        operation,
        "groups",
        "animation-group",
        "bbl::AnimationGroupHandle",
        "an animation group",
    );
}

/** A builder's native struct's initializer with no options passed. */
function defaultOptionFields<Fields extends readonly string[]>(
    options: EngineOptions<Fields>,
    precision: "float" | "double",
): string {
    return options.initializer(options.fields(() => undefined, precision));
}

/**
 * `attachControl`'s camera-deferral callbacks (the pinned
 * `AttachControlOptions`) in the native `bbl::CameraControlOptions` member
 * order: each one's name and native member. The pin calls
 * `shouldHandlePointerDown` with the press's PointerEvent
 * (`onPointerDown`), the other two with nothing.
 */
const CAMERA_DEFERRALS = [
    {
        name: "shouldHandlePointerDown",
        member: "should_handle_pointer_down",
        takesEvent: true,
    },
    {
        name: "isExternalDragActive",
        member: "external_drag_active",
        takesEvent: false,
    },
    {
        name: "isExternalPickPending",
        member: "external_pick_pending",
        takesEvent: false,
    },
] as const;

/** A predicate of no argument as a deferral the runtime calls with the press's event (`CAMERA_DEFERRALS`' `takesEvent`), which it ignores. */
function pointerPredicateCpp(predicate: string): string {
    return `[predicate = ${predicate}](const bbl::PlatformMouseEvent&) mutable { return static_cast<bool>(predicate()); }`;
}

/** An options bag naming a member `CAMERA_DEFERRALS` lacks refuses with this. */
const CAMERA_DEFERRAL_REFUSAL = "Unsupported camera-deferral option.";

/** The camera control options `attachControl` passes: each deferral in `CAMERA_DEFERRALS` order, an absent one unset. */
function cameraControlOptionsCpp(
    deferrals: readonly (string | undefined)[] = [],
    keyboard?: string,
): string {
    const tail = keyboard !== undefined ? `, ${keyboard}` : "";
    return `bbl::CameraControlOptions{${CAMERA_DEFERRALS.map((_, index) => deferrals[index] ?? "{}").join(", ")}${tail}}`;
}

/** `attachControl(camera, canvas, scene)`: the camera's pointer and keyboard controls. */
function attachControlCpp(
    engine: string,
    camera: string,
    scene: string,
    options: string = cameraControlOptionsCpp(),
): string {
    return `bbl::attach_control(${engine}, ${camera}, ${scene}, ${options})`;
}

/**
 * The geospatial camera family (src/camera/geospatial-camera.ts,
 * geospatial-camera-controls.ts).
 */
const GEOSPATIAL_CAMERA = {
    feature: "camera:geospatial",
    create: (engine: string, planetRadius: string): string =>
        `bbl::create_geospatial_camera(${engine}, ${planetRadius})`,
    /**
     * The pin's own four-field delta: an omitted field keeps the camera's
     * live value, which the generated setter resolves through the present
     * mask (yaw, pitch, radius, then center).
     */
    orientation: (engine: string, camera: string, delta: string): string =>
        `bbl::set_geospatial_orientation(${engine}, ${camera}, ${delta})`,
    /** The delta's arguments: the present mask, the three scalars, the center. */
    orientationDelta: (fields: {
        readonly yaw: string | undefined;
        readonly pitch: string | undefined;
        readonly radius: string | undefined;
        readonly center: string | undefined;
    }): string => {
        const scalars = [fields.yaw, fields.pitch, fields.radius];
        const mask =
            scalars.reduce(
                (bits, value, index) =>
                    value === undefined ? bits : bits | (1 << index),
                0,
            ) | (fields.center === undefined ? 0 : 1 << scalars.length);
        return (
            `${mask}u, ${scalars.map((value) => value ?? "0.0").join(", ")}, ` +
            (fields.center ?? "bbl::Vec3d{}")
        );
    },
    /** The pinned controls attached on the scene's canvas, their result the detach. */
    attachControls: (
        engine: string,
        camera: string,
        scene: string,
        options: string | undefined,
    ): string =>
        `bbl::attach_geospatial_controls(${engine}, ${camera}, bbl::ir::controls_canvas(${engine}, ${scene}), ${scene}, ${options ?? "std::nullopt"})`,
} as const;

/**
 * What `createEngine`'s options set of the native engine beyond its
 * window: a run's sample count (a count generation knows is the
 * manifest's), the device pixel ratio cap, and the `requiredLimits`
 * the device request passes (`requiredLimitsCpp`).
 */
export interface EngineCreationOptions {
    readonly samples?: string;
    readonly pixelRatioCap?: string;
    readonly requiredLimits?: string;
}

/**
 * `scene._beforeRender`'s array methods a program calls (`push`,
 * `indexOf`, `splice`): the scene's before-render list
 * (`SceneState::before_render`), its entries keyed by callback identity,
 * through the scene-list helpers (`runtime.hpp`).
 */
export const SCENE_BEFORE_RENDER_LIST = {
    push: (scene: string, identity: string, callback: string): string =>
        `bbl::scene_list_push(${scene}.state->before_render, bbl::js::Callback<void(double)>(static_cast<std::size_t>(${identity}), ${callback}))`,
    indexOf: (scene: string, identity: string): string =>
        `bbl::scene_list_index_of(${scene}.state->before_render, static_cast<std::size_t>(${identity}))`,
    splice: (scene: string, start: string, count: string): string =>
        `bbl::scene_list_splice(${scene}.state->before_render, ${start}, ${count})`,
} as const;

/**
 * `layer.view`'s fields a program writes (`Sprite2DLayer.view`): its zoom,
 * its rotation and its `positionPx` lanes, each the layer record's float.
 */
export const SPRITE_LAYER_VIEW = {
    scalars: ["zoom", "rotation"] as readonly string[],
    positionLanes: ["position_px.x", "position_px.y"] as readonly string[],
    writeCpp: (
        engine: string,
        layer: string,
        field: string,
        value: string,
    ): string =>
        `${recordAt(`${engine}.sprite_layers`, layer)}.view.${field} = static_cast<float>(${value});`,
} as const;

/** `bbl::EngineOptions`: a window's title and size, and its creation options, in declaration order. */
export function engineOptionsCpp(
    title: string,
    width: number,
    height: number,
    { samples, pixelRatioCap, requiredLimits }: EngineCreationOptions = {},
): string {
    const fields = [title, String(width), String(height)];
    if (samples || pixelRatioCap !== undefined || requiredLimits)
        fields.push(samples ?? "0");
    if (pixelRatioCap !== undefined || requiredLimits)
        fields.push(pixelRatioCap ?? "std::numeric_limits<double>::infinity()");
    if (requiredLimits) fields.push(requiredLimits);
    return `bbl::EngineOptions{${fields.join(", ")}}`;
}

/** `requiredLimits`' members, each a WebGPU limit's name (a C++ string literal) and its value. */
export function requiredLimitsCpp(
    limits: readonly (readonly [string, string])[],
): string {
    return `std::vector<std::pair<std::string, double>>{${limits
        .map(([name, value]) => `{${name}, ${value}}`)
        .join(", ")}}`;
}

/** The window an engine opens: its title and size, the canvas's stand-in. */
export function engineCreationCpp(
    title: string,
    width: number,
    height: number,
    options?: EngineCreationOptions,
): string {
    return `bbl::create_engine(${engineOptionsCpp(title, width, height, options)})`;
}

/**
 * The engine a realm application opens (`createEngine` in a realm
 * program): owned (`std::shared_ptr<bbl::Engine>`), rendering into the
 * window's canvas element `canvas` (a `bbl::UiElementHandle`).
 */
export function realmEngineCreationCpp(
    title: string,
    width: number,
    height: number,
    canvas: string,
    options?: EngineCreationOptions,
): string {
    return `bbl::pal::create_realm_engine(${engineOptionsCpp(title, width, height, options)}, bbl::pal::window_canvas(${canvas}))`;
}

/**
 * A realm engine's start (`startEngine` in a realm program): its frames on
 * the realm's loop, a `js::Promise<js::PromiseVoid>` of its first frame.
 */
export function realmEngineStartCpp(engine: string): string {
    return `bbl::pal::start_realm_engine(bbl::pal::owned_engine(${engine}))`;
}

/** `scene.camera = camera`: the scene keeps the camera's handle. */
export function sceneCameraAssignmentCpp(
    scene: string,
    camera: string,
): string {
    return `${scene}.camera = ${camera};`;
}

/** `mesh.material = material`. */
export function meshMaterialAssignmentCpp(
    engine: string,
    mesh: string,
    material: string,
): string {
    return `bbl::set_mesh_material(${engine}, ${mesh}, ${material});`;
}

/** `loadGltf(engine, url)`: the container at the packaged `path`, with its cameras when the program enabled them. */
export function gltfLoadCpp(
    engine: string,
    path: string,
    cameras: boolean,
): string {
    return `bbl::load_gltf(${engine}, ${path}${cameras ? ", true" : ""})`;
}

/** `loadGltf(engine, url)` in an application realm: reads and prepares on NativeWorkers. */
export function gltfRealmLoadCpp(
    engine: string,
    path: string,
    cameras: boolean,
): string {
    return `bbl::pal::load_realm_gltf${cameras ? "<true>" : ""}(${engine}, ${path})`;
}

/** What `bbl::create_node_material` takes after the engine: the graph's variant index and its textures. */
export function nodeMaterialCreation(index: number, textures: string): string {
    return `${index}u, {${textures}}`;
}

/**
 * One `Sprite2DProps` as the pinned writer reads it: each field a value
 * and whether the caller named it, which is what `writeInstance` branches
 * on (the add arm defaults an unnamed field, the update arm keeps the
 * slot's). The lanes and scalars come spelled at their native precision.
 */
interface Sprite2DPropsSpelling {
    positionPx?: readonly string[];
    sizePx?: readonly string[];
    color?: readonly string[];
    frame?: string;
    rotation?: string;
    flipX?: string;
    flipY?: string;
    visible?: string;
    z?: string;
}

function sprite2DPropsStructCpp(props: Sprite2DPropsSpelling): string {
    const named = (value: string | undefined, fallback: string) =>
        value === undefined ? `${fallback}, false` : `${value}, true`;
    const lanes = (value: readonly string[] | undefined, fallback: string) =>
        `${value ? value.join(", ") : fallback}}, ${value ? "true" : "false"}`;
    return (
        `bbl::Sprite2DProps{` +
        `bbl::Vec2d{${lanes(props.positionPx, "0.0, 0.0")}, ` +
        `bbl::Vec2d{${lanes(props.sizePx, "0.0, 0.0")}, ` +
        `${named(props.frame, "0.0")}, ` +
        `${named(props.rotation, "0.0")}, ` +
        `bbl::Vec4d{${lanes(props.color, "1.0, 1.0, 1.0, 1.0")}, ` +
        `${named(props.flipX, "false")}, ` +
        `${named(props.flipY, "false")}, ` +
        `${named(props.visible, "true")}, ` +
        `${named(props.z, "0.0")}}`
    );
}

/** A standalone sprite renderer's layer: depth "none", a depth-enabled one drawing in a scene's pass. */
export const SPRITE_RENDERER_DEPTH_REFUSAL =
    'SpriteRenderer layers require depth: "none"; attach depth-enabled layers to a scene.';

/** Why a sprite animation manager's options refuse: the pin's fields are this port's caller's. */
const SPRITE_ANIMATION_MANAGER_OPTIONS_REFUSAL =
    "createSpriteAnimationManager's options are unreached: fixedDeltaMs overrides the caller's own step, and onUpdate is a per-tick callback of the autonomous loop this port does not run.";

/** A record of `keys` holding `values` (C++), its shape made once. */
function siteRecordCpp(
    keys: readonly string[],
    values: readonly string[],
): string {
    return `bbl::ir::make_object(bbl::ir::literal_shape<${keys.map((key) => `"${key}"`).join(", ")}>(), {${values.join(", ")}})`;
}

/** The pin's `Sprite2DHandle` (`sprite-2d-handle.ts`): a plain record of the sprite's layer and its stable id, which survives the layer's swap-remove. */
function sprite2DHandleRecordCpp(layer: string, id: string): string {
    return siteRecordCpp(
        ["layer", "id"],
        [
            `bbl::ir::box_engine<bbl::Sprite2DLayerHandle>(${layer})`,
            `bbl::ir::Value(${id})`,
        ],
    );
}

/** An operation on a `Sprite2DHandle` record (`handle`, a `bbl::ir::Value`): `body` over its layer and its id, read once. */
function sprite2DHandleCpp(
    handle: string,
    body: (layer: string, id: string) => string,
): string {
    return `[&](const bbl::ir::Value& handle) { static bbl::ir::PropertyCache layer_cache, id_cache; const auto layer = bbl::ir::unbox_engine<bbl::Sprite2DLayerHandle>(bbl::ir::get(handle, "layer", layer_cache), "a sprite layer"); const auto id = static_cast<std::uint32_t>(bbl::ir::to_number(bbl::ir::get(handle, "id", id_cache))); return ${body("layer", "id")}; }(${handle})`;
}

/** A compute resource's options, `{ label }`: its label as the native optional string. */
const COMPUTE_LABEL_OPTIONS: EngineArgument = {
    kind: "bag",
    spell: (options) => {
        for (const name of options.names ??
            options.fail("its options are an object literal here."))
            if (name !== "label") options.fail("its options are a label.");
        const label = options.field?.("label");
        return optionCpp(
            label,
            "string",
            "std::optional<std::string>()",
            "Its label",
            (text) => `std::optional<std::string>(${text})`,
        );
    },
};

/**
 * An option of a bag as its native form, `given` that value where it
 * needs a wrapper, or `absent` where the run gives none (the pin's `??`).
 */
export function optionCpp(
    option: SpelledField | undefined,
    form: "number" | "boolean" | "string",
    absent: string,
    what: string,
    given: (value: string) => string = (value) => value,
): string {
    if (!option) return absent;
    const spell = {
        number: spelledNumber,
        boolean: spelledBoolean,
        string: spelledText,
    }[form];
    return option.orAbsent
        ? option.orAbsent(
              (lanes, value) =>
                  given(
                      form === "number"
                          ? lanes[0]!
                          : `bbl::ir::${form === "boolean" ? "truthy" : "to_string"}(${value})`,
                  ),
              absent,
          )
        : given(spell(option, what));
}

/**
 * The options a call's argument `bag` holds, each read at run time, those
 * of a value the bag copies (`{ ...defaults, height }`) included; refuses
 * a bag no field of which is spelled. A call without a bag gives none.
 */
export function bagOptions(bag: SpelledField | undefined, operation: string) {
    const field = (name: string): SpelledField | undefined => {
        if (!bag) return undefined;
        if (bag.field) return bag.field(name);
        const { copied } = bag;
        if (!copied)
            return bag.fail(`${operation}'s options are held as a value here.`);
        return copied.names.includes(name)
            ? copied.field(name)
            : bagOptions(copied.source(), operation).field(name);
    };
    const reader =
        (form: "number" | "boolean" | "string") =>
        (name: string, absent: string): string =>
            optionCpp(field(name), form, absent, `${operation} ${name}`);
    return {
        field,
        number: reader("number"),
        boolean: reader("boolean"),
        text: reader("string"),
    };
}

/**
 * A compute binding declaration's options (`COMPUTE_BINDING_DECL`), an
 * object literal whose fields the run gives, as the native
 * `ComputeBindingOptions`; a field that may be undefined refuses.
 */
function computeBindingOptionsCpp(options: SpelledField): string {
    const names =
        options.names ??
        options.fail("its options are an object literal here.");
    for (const key of COMPUTE_BINDING_DECL.required)
        if (!names.includes(key))
            options.fail(COMPUTE_BINDING_DECL.requiredRefusal(key));
    const writes = names.map((name) => {
        const option =
            COMPUTE_BINDING_DECL.option(name) ??
            options.fail(COMPUTE_BINDING_DECL.unrepresented(name));
        const field =
            options.field?.(name) ??
            options.fail(`its ${name} is not spelled.`);
        if (field.orAbsent)
            field.fail(`its ${name} may be undefined; it is present here.`);
        const value =
            option.form === "number"
                ? spelledNumber(field, name)
                : option.form === "boolean"
                  ? spelledBoolean(field, name)
                  : spelledText(field, name);
        return [option.cpp, value] as const;
    });
    return recordCpp(
        "bbl::ComputeBindingOptions",
        writes,
        COMPUTE_BINDING_DECL.fields,
    );
}

/**
 * A compute dispatch's options (`COMPUTE_DISPATCH`), an object literal of a
 * size literal and `enabled`, as the native `ComputeDispatchOptions`.
 */
function computeDispatchOptionsCpp(options: SpelledField): string {
    const literal = (field: SpelledField): readonly string[] =>
        field.names ?? field.fail("it is an object literal here.");
    const present = (
        field: SpelledField | undefined,
        refusal: string,
    ): SpelledField => {
        if (!field || field.orAbsent) return options.fail(refusal);
        return field;
    };
    const size = present(
        options.field?.("size"),
        COMPUTE_DISPATCH.optionsRefusal,
    );
    const dimensions = literal(size);
    if (!dimensions.includes("x")) size.fail(COMPUTE_DISPATCH.sizeRefusal);
    const writes = dimensions.map((name) => {
        if (!COMPUTE_DISPATCH.dimensions.includes(name))
            size.fail(COMPUTE_DISPATCH.dimensionRefusal(name));
        const value = present(size.field?.(name), COMPUTE_DISPATCH.sizeRefusal);
        return [name, spelledNumber(value, name)] as const;
    });
    const fields: (readonly [string, string])[] = [
        [
            "size",
            recordCpp(
                "bbl::ComputeDispatchSize",
                writes,
                COMPUTE_DISPATCH.dimensions,
            ),
        ],
    ];
    for (const name of literal(options)) {
        if (name === "size") continue;
        if (name !== "enabled")
            options.fail(COMPUTE_DISPATCH.optionRefusal(name));
        const value = present(
            options.field?.(name),
            COMPUTE_DISPATCH.optionRefusal(name),
        );
        fields.push(["enabled", spelledBoolean(value, name)]);
    }
    return recordCpp("bbl::ComputeDispatchOptions", fields);
}

/** A task's dispatch added or removed (`COMPUTE_TASK.membershipCpp`). */
function computeTaskMembership(add: boolean): EngineOperation {
    return {
        features: [COMPUTE_TASK.executionFeature],
        parameters: [handle("compute-task"), handle("compute-dispatch")],
        required: 2,
        spellNoEngine: ([task, dispatch]) =>
            COMPUTE_TASK.membershipCpp(add, task ?? "", dispatch ?? ""),
        synchronous: true,
    };
}

/** A compute binding declaration's factory (`computeTextureBinding`): its name and its options. */
function computeBindingDeclaration(factory: string): EngineOperation {
    return {
        features: [COMPUTE_BINDING_DECL.feature],
        parameters: [
            {
                kind: "bag",
                spell: (label) =>
                    spelledText(label, "A compute binding's name"),
            },
            { kind: "bag", spell: computeBindingOptionsCpp },
        ],
        required: 2,
        spellNoEngine: ([label, options]) =>
            COMPUTE_BINDING_DECL.callCpp(factory, label ?? "", options ?? ""),
        result: "compute-binding-decl",
        synchronous: true,
    };
}

/** A uniform writer's scalar setter (`setComputeUniformF32`): its field by name, its value a float. */
function computeUniformScalarSetter(setter: string): EngineOperation {
    return {
        features: COMPUTE_UNIFORM_WRITER.features,
        parameters: [
            handle("compute-uniform-writer"),
            {
                kind: "bag",
                spell: (field) => spelledText(field, "A uniform's field name"),
            },
            { kind: "number", precision: "float" },
        ],
        required: 3,
        spellNoEngine: ([writer, field, value]) =>
            COMPUTE_UNIFORM_WRITER.setCpp(
                setter,
                writer ?? "",
                field ?? "",
                value ?? "",
            ),
        synchronous: true,
    };
}

/** A `Sprite2DHandle` argument: its record, as a value. */
const SPRITE_2D_HANDLE: EngineArgument = {
    kind: "bag",
    boxesBag: true,
    spell: (handle) =>
        handle.boxed?.() ?? handle.fail("its handle is not held as a value."),
};

/**
 * A sprite frame animation's play arguments after its manager and its
 * sprite: from, to, loop, delay, and its options, of which
 * `removeWhenFinished` settles at generation (it decides whether the sprite
 * survives) and `onEnd` is not reached (no scene code runs as it ends).
 */
function spriteAnimationParameters(
    sprite: EngineArgument,
): readonly EngineArgument[] {
    return [
        handle("sprite-animation-manager"),
        sprite,
        { kind: "number", precision: "double" },
        { kind: "number", precision: "double" },
        {
            kind: "bag",
            spell: (loop) => spelledBoolean(loop, "A sprite animation's loop"),
        },
        { kind: "number", precision: "double" },
        {
            kind: "bag",
            spell: (options) => {
                for (const name of options.names ??
                    options.fail(
                        "its options are spelled from an object literal only.",
                    ))
                    if (name !== "removeWhenFinished")
                        options.fail(
                            name === "onEnd"
                                ? "its onEnd callback is unreached: a native animation has no place to run scene code as it finishes."
                                : "its options are removeWhenFinished and onEnd.",
                        );
                const remove = options.field?.("removeWhenFinished")?.cpp;
                return remove === undefined ||
                    remove === "true" ||
                    remove === "false"
                    ? (remove ?? "false")
                    : options.fail(
                          "its removeWhenFinished decides whether the sprite survives its own animation, so it settles at generation.",
                      );
            },
        },
    ];
}

/** `bbl::upstream::play_sprite_frame_animation` of a target: from, to, loop, delay and removeWhenFinished spelled (an omitted removal false). */
function spriteFrameAnimationCpp(
    engine: string,
    manager: string,
    target: string,
    [from, to, loop, delay, remove]: readonly (string | undefined)[],
): string {
    return `bbl::upstream::play_sprite_frame_animation(${engine}, ${manager}, ${target}, ${from}, ${to}, ${loop}, ${delay}, ${remove ?? "false"})`;
}

/** The refusal of a depth-hosted layer created with depth "none", which the pinned host rejects. */
export const SPRITE_DEPTH_HOST_REFUSAL =
    'Depth-hosted sprites require depth != "none".';

/**
 * A pick's hit record, as the pin returns it: the native result's name
 * (`hit`), the test that it found nothing, and each field in the pin's
 * order, its read and its form (an engine object's handle, a number, a
 * point that may be absent).
 */
interface HitRecord {
    readonly result: string;
    readonly miss: string;
    readonly fields: readonly (readonly [
        name: string,
        read: string,
        form: "handle" | "number" | "point" | "tuple",
    ])[];
}

/** A lane triple of the pin's ray, as the tuple it holds. */
function pickingRayLanes(ray: string, member: "origin" | "direction"): string {
    return `bbl::js::Tuple<3>{${ray}->${member}}`;
}

/** `createPickingRay`: the pin's ray (`create_picking_ray_array`), or null where none passes. */
const PICKING_RAY = {
    create: (args: readonly string[]): string =>
        `bbl::upstream::picking_ray::create_picking_ray_array(${args.join(", ")})`,
    lanes: pickingRayLanes,
    hit: {
        result: "ray",
        miss: "!ray",
        fields: [
            ["origin", pickingRayLanes("ray", "origin"), "tuple"],
            ["direction", pickingRayLanes("ray", "direction"), "tuple"],
            ["length", "ray->length", "number"],
        ],
    } satisfies HitRecord,
} as const;

/** `pickSprite2D`'s hit, off its `std::optional<bbl::Sprite2DPickResult>`. */
const SPRITE_2D_HIT: HitRecord = {
    result: "hit",
    miss: "!hit",
    fields: [
        ["layer", "hit->layer", "handle"],
        ["spriteIndex", "static_cast<double>(hit->sprite_index)", "number"],
        ["u", "hit->u", "number"],
        ["v", "hit->v", "number"],
    ],
};

/** `pickBillboardSprite`'s hit, off its `bbl::PickingInfo`. */
const BILLBOARD_SPRITE_HIT: HitRecord = {
    result: "info",
    miss: "info.picked_kind != bbl::PickedNodeKind::billboard_sprite",
    fields: [
        ["system", "bbl::BillboardSystemHandle{info.picked_index}", "handle"],
        [
            "spriteIndex",
            "static_cast<double>(info.picked_range_offset)",
            "number",
        ],
        ["pickedPoint", "bbl::picked_point(info)", "point"],
        ["distance", "info.distance", "number"],
    ],
};

/** A camera's world position (`getCameraPosition`), off its world matrix: a `bbl::Vec3d`. */
function cameraPositionCpp(engine: string, camera: string): string {
    return `bbl::upstream::camera_position(${recordAt(`${engine}.cameras`, camera)})`;
}

/** The pin's camera matrix getters: each its native getter, and whether it takes an aspect ratio. */
const CAMERA_MATRIX_GETTERS = {
    getViewMatrix: { native: "get_camera_view_matrix", aspect: false },
    getProjectionMatrix: {
        native: "get_camera_projection_matrix",
        aspect: true,
    },
    getViewProjectionMatrix: {
        native: "get_camera_view_projection_matrix",
        aspect: true,
    },
} as const;

/** The feature a camera matrix getter's call reaches. */
const CAMERA_MATRIX_FEATURE = "camera:view-projection";

/**
 * A camera matrix getter's call (`CAMERA_MATRIX_GETTERS`): the pin's
 * Float32Array of the camera's matrix, at `aspect` where it takes one.
 */
function cameraMatrixCpp(
    name: keyof typeof CAMERA_MATRIX_GETTERS,
    engine: string,
    camera: string,
    aspect: string | undefined,
): string {
    return `bbl::upstream::${CAMERA_MATRIX_GETTERS[name].native}(${recordAt(`${engine}.cameras`, camera)}${aspect === undefined ? "" : `, ${aspect}`})`;
}

/** A camera matrix getter as a row: its result the program's Float32Array value, a copy. */
function cameraMatrixOperation(
    name: keyof typeof CAMERA_MATRIX_GETTERS,
): EngineOperation {
    const { aspect } = CAMERA_MATRIX_GETTERS[name];
    return {
        features: [CAMERA_MATRIX_FEATURE],
        parameters: [
            handle("camera"),
            ...(aspect
                ? [{ kind: "number", precision: "double" } as const]
                : []),
        ],
        required: aspect ? 2 : 1,
        spell: (engine, [camera, ratio]) =>
            `bbl::ir::typed_copy(${cameraMatrixCpp(name, engine, camera ?? "", aspect ? (ratio ?? "") : undefined)})`,
        value: true,
        synchronous: true,
    };
}

/** `pick`, the native result of a pick, as a plain value: null, or its `hit` record. */
function hitRecordValueCpp(hit: HitRecord, pick: string): string {
    const names = hit.fields.map(([name]) => name);
    const values = hit.fields.map(([, read, form]) =>
        form === "handle"
            ? `bbl::ir::box_engine(${read})`
            : form === "point"
              ? `bbl::ir::nullable_tuple(${read})`
              : form === "tuple"
                ? `bbl::ir::tuple_value(${read})`
                : `bbl::ir::Value(${read})`,
    );
    return `[&](const auto& ${hit.result}) { return ${hit.miss} ? bbl::ir::Value(bbl::ir::Null{}) : ${siteRecordCpp(names, values)}; }(${pick})`;
}

/**
 * `Sprite2DProps` from an options bag spelled at run time: a tuple's lanes
 * from an array literal, the numbers as doubles. `positionRequired` names
 * the add that throws without a position.
 */
function sprite2DPropsFromBag(
    bag: SpelledField,
    positionRequired: string | undefined,
): string {
    const lanes = (name: string, arity: number) => {
        const field = bag.field?.(name);
        return field && bagLanes(field, name, arity);
    };
    // Each scalar converted from the form it is held in.
    const number = (name: string) => {
        const field = bag.field?.(name);
        return (
            field && (field.number?.() ?? `static_cast<double>(${field.cpp})`)
        );
    };
    const flag = (name: string) => {
        const field = bag.field?.(name);
        return field && (field.boolean?.() ?? field.cpp);
    };
    // A test between two literals: each arm's props, as the test chooses.
    if (bag.arms)
        return `(${bag.arms.condition.boolean?.() ?? bag.fail("Sprite props' test is a boolean here.")} ? ${sprite2DPropsFromBag(bag.arms.then, positionRequired)} : ${sprite2DPropsFromBag(bag.arms.otherwise, positionRequired)})`;
    if (!bag.names)
        bag.fail("Sprite props are spelled from an object literal only.");
    for (const name of bag.names)
        if (!SPRITE_2D_PROPS.includes(name))
            bag.fail(
                `Sprite option '${name}' is not one the pinned writer reads.`,
            );
    const positionPx = lanes("positionPx", 2);
    if (!positionPx && positionRequired)
        bag.fail(`${positionRequired}: positionPx required.`);
    const spelled: Sprite2DPropsSpelling = {
        ...(positionPx ? { positionPx } : {}),
    };
    const sizePx = lanes("sizePx", 2);
    const color = lanes("color", 4);
    const optional = {
        ...(sizePx ? { sizePx } : {}),
        ...(color ? { color } : {}),
    };
    const scalars: [keyof Sprite2DPropsSpelling, string | undefined][] = [
        ["frame", number("frame")],
        ["rotation", number("rotation")],
        ["flipX", flag("flipX")],
        ["flipY", flag("flipY")],
        ["visible", flag("visible")],
        ["z", number("z")],
    ];
    return sprite2DPropsStructCpp({
        ...spelled,
        ...optional,
        ...Object.fromEntries(
            scalars.filter(([, value]) => value !== undefined),
        ),
    });
}

/**
 * `bbl::Sprite2DLayerOptions`, an unnamed field taking the pin's
 * default; the blend, the depth and the custom shader come resolved.
 */
export interface Sprite2DLayerSpelling {
    capacity?: string;
    blend: string;
    opacity?: string;
    visible?: string;
    order?: string;
    depth: string;
    layerZ?: string;
    pivot?: readonly string[];
    program: string;
    textures: string;
    textureNames: string;
}

export function sprite2DLayerOptionsCpp(layer: Sprite2DLayerSpelling): string {
    const defaults = sprite2DLayerDefaults();
    return (
        `bbl::Sprite2DLayerOptions{` +
        `${layer.capacity ?? doubleLiteral(defaults.capacity)}, ` +
        `${layer.blend}, ` +
        `${layer.opacity ?? floatLiteral(defaults.opacity)}, ` +
        `${layer.visible ?? String(defaults.visible)}, ` +
        `${layer.order ?? floatLiteral(defaults.order)}, ` +
        `${layer.depth}, ` +
        `${layer.layerZ ?? doubleLiteral(defaults.layerZ)}, ` +
        `bbl::Vec2d{${(layer.pivot ?? defaults.pivot.map(doubleLiteral)).join(", ")}}, ` +
        `${layer.program}, ${layer.textures}, ` +
        `${layer.textureNames}}`
    );
}

/** A pinned `{ r, g, b, a }` default, as a native colour. */
function defaultColor4Cpp(lanes: readonly number[]): string {
    return `bbl::Color4{${lanes.map(floatLiteral).join(", ")}}`;
}

/**
 * `bbl::SpriteRendererOptions`: its layers, the clear flag, the colour and
 * the colour's reader when the program retains the colour (`"{}"` when it
 * does not).
 */
function spriteRendererOptionsCpp(
    layers: string,
    clear: string,
    clearValue: { readonly color: string; readonly reader: string },
): string {
    return (
        `bbl::SpriteRendererOptions{${layers}, ` +
        `${clear}, ` +
        `${clearValue.color}${clearValue.reader === "{}" ? "" : `, ${clearValue.reader}`}}`
    );
}

/** A clear colour's `bbl::Color4` from its spelled channels, each absent one the pinned default's. */
function spriteClearColorCpp(
    channel: (name: "r" | "g" | "b" | "a") => string | undefined,
): string {
    const lane = (name: "r" | "g" | "b" | "a", fallback: string) => {
        const spelled = channel(name);
        return spelled === undefined
            ? fallback
            : `static_cast<float>(${spelled})`;
    };
    return (
        `bbl::Color4{${lane("r", "0.0f")}, ` +
        `${lane("g", "0.0f")}, ${lane("b", "0.0f")}, ` +
        `${lane("a", "1.0f")}}`
    );
}

/**
 * `bbl::SpriteRendererOptions` from an options bag spelled at run time: an
 * array literal of layers, and a clear colour (`clearColorCpp`) whose
 * channels generation knows (the engine reach refuses a retained one), so
 * it needs no reader.
 */
function spriteRendererOptionsFromBag(options: SpelledField): string {
    const field =
        options.field?.("layers") ??
        options.fail("createSpriteRenderer takes its layers.");
    // A native handle array, an array literal of layers, or a dynamic array value.
    const nativeLayers = field.handleList?.("sprite-layer");
    const layers = nativeLayers ? undefined : field.elements?.();
    const clearValue = options.field?.("clearValue");
    return spriteRendererOptionsCpp(
        nativeLayers
            ? `bbl::ir::engine_handles<${engineObjectCppType("sprite-layer")}>(${nativeLayers})`
            : layers
              ? `{${layers.map((layer) => layer.asHandle?.("sprite-layer") ?? layer.cpp).join(", ")}}`
              : `bbl::ir::engine_handles<${engineObjectCppType("sprite-layer")}>(${field.cpp}, "a sprite layer")`,
        options.field?.("clear")?.cpp ?? "true",
        {
            color: clearValue
                ? clearColorCpp(clearValue)
                : defaultColor4Cpp(spriteRendererClearColor()),
            reader: "{}",
        },
    );
}

/** One billboard sprite prop: its native field, and a vector's lanes and type. */
type BillboardOption = {
    field: string;
} & (
    | {
          kind: "vector";
          arity: number;
          cpp: string;
      }
    | { kind: "number" | "boolean" }
);

/** The billboard sprite props the pinned writer reads. */
const billboardOptions: ReadonlyMap<string, BillboardOption> = new Map<
    string,
    BillboardOption
>([
    [
        "position",
        {
            kind: "vector",
            field: "position",
            arity: 3,
            cpp: "bbl::Vec3d",
        },
    ],
    [
        "sizeWorld",
        {
            kind: "vector",
            field: "size_world",
            arity: 2,
            cpp: "bbl::Vec2d",
        },
    ],
    [
        "pivot",
        {
            kind: "vector",
            field: "pivot",
            arity: 2,
            cpp: "bbl::Vec2d",
        },
    ],
    [
        "color",
        {
            kind: "vector",
            field: "color",
            arity: 4,
            cpp: "bbl::Vec4d",
        },
    ],
    ["frame", { kind: "number", field: "frame" }],
    ["rotation", { kind: "number", field: "rotation" }],
    ["flipX", { kind: "boolean", field: "flip_x" }],
    ["flipY", { kind: "boolean", field: "flip_y" }],
    ["visible", { kind: "boolean", field: "visible" }],
]);

/**
 * `bbl::BillboardSystemOptions`, an unnamed field taking the pin's default;
 * the blend and the custom shader come resolved.
 */
export interface BillboardSystemSpelling {
    capacity?: string;
    blend: string;
    opacity?: string;
    visible?: string;
    order?: string;
    alphaCutoff?: string;
    program: string;
    textures: string;
    textureNames: string;
}

/**
 * `bbl::create_billboard_system`: a facing system, or one locked to
 * `axis` (the raw axis, which the pin normalises in the factory). The
 * options are a full C++20 designated initializer, so a renamed or
 * reordered header field fails the build; the second-pass blend is the
 * node-particle enabler's arm and stays empty here.
 */
function billboardSystemCreationCpp(
    engine: string,
    atlas: string,
    axis: string | undefined,
    options: string,
): string {
    const defaults = billboardSystemDefaults();
    return (
        `bbl::create_billboard_system(${engine}, ` +
        `${atlas}, bbl::BillboardOrientation::` +
        `${axis === undefined ? "facing" : "axis_locked"}, ` +
        `${axis ?? `bbl::Vec3d{${defaults.facingAxis.map(doubleLiteral).join(", ")}}`}, ` +
        `${options})`
    );
}

export function billboardSystemOptionsCpp(
    options: BillboardSystemSpelling,
): string {
    const defaults = billboardSystemDefaults();
    return (
        `bbl::BillboardSystemOptions{` +
        `.capacity = ${options.capacity ?? floatLiteral(defaults.capacity)}, ` +
        `.blend = ${options.blend}, ` +
        `.opacity = ${options.opacity ?? floatLiteral(defaults.opacity)}, ` +
        `.visible = ${options.visible ?? String(defaults.visible)}, ` +
        `.order = ${options.order ?? "0.0"}, ` +
        `.has_order = ${options.order === undefined ? "false" : "true"}, ` +
        `.alpha_cutoff = ${options.alphaCutoff ?? "0.0f"}, ` +
        `.has_alpha_cutoff = ${options.alphaCutoff === undefined ? "false" : "true"}, ` +
        `.custom_shader = ${options.program}, ` +
        `.custom_textures = ${options.textures}, ` +
        `.custom_texture_names = ${options.textureNames}, ` +
        `.add_pass_blend = bbl::SpriteBlendDescriptor{}}`
    );
}

/** One `BillboardSpriteProps` patch, each field spelled at its native precision; absent when unnamed. */
interface BillboardPropsSpelling {
    position?: readonly string[];
    sizeWorld?: readonly string[];
    frame?: string;
    rotation?: string;
    pivot?: readonly string[];
    color?: readonly string[];
    flipX?: string;
    flipY?: string;
    visible?: string;
}

/**
 * `bbl::BillboardSpriteProps`: each field a value and whether the caller
 * named it (an add defaults an unnamed one, an update keeps the slot's).
 */
function billboardPropsStructCpp(props: BillboardPropsSpelling): string {
    const named = (value: string | undefined, fallback: string) =>
        `${value ?? fallback}, ${value === undefined ? "false" : "true"}`;
    const lanes = (value: readonly string[] | undefined, fallback: string) =>
        `${value ? value.join(", ") : fallback}}, ${value ? "true" : "false"}`;
    return (
        `bbl::BillboardSpriteProps{` +
        `bbl::Vec3d{${props.position ? props.position.join(", ") : "0.0, 0.0, 0.0"}}, ` +
        `bbl::Vec2d{${lanes(props.sizeWorld, "0.0f, 0.0f")}, ` +
        `${named(props.frame, "0.0f")}, ` +
        `${named(props.rotation, "0.0f")}, ` +
        `bbl::Vec2d{${lanes(props.pivot, "0.0f, 0.0f")}, ` +
        `bbl::Vec4d{${lanes(props.color, "1.0f, 1.0f, 1.0f, 1.0f")}, ` +
        `${named(props.flipX, "false")}, ` +
        `${named(props.flipY, "false")}, ` +
        `${named(props.visible, "true")}, ` +
        `${props.position ? "true" : "false"}}`
    );
}

/** The lanes of a tuple-valued bag field: an array literal's, or the emitter's of an array value. */
function bagLanes(
    field: SpelledField,
    name: string,
    arity: number,
): readonly string[] {
    const elements = field.elements?.();
    if (elements) {
        if (elements.length !== arity)
            field.fail(`Option '${name}' expects a ${arity}-element tuple.`);
        return elements.map(
            (lane) => lane.number?.() ?? `static_cast<double>(${lane.cpp})`,
        );
    }
    return (
        field.lanes?.(arity) ??
        field.fail(`Option '${name}' expects a ${arity}-element tuple.`)
    );
}

/**
 * `createGridSpriteAtlas`'s options, each spelled: only those the scene
 * named, each carrying its presence; an absent one takes the pin's own
 * `??` in the lowered partition (pinned-grid-atlas.ts).
 */
interface GridSpriteAtlasSpelling {
    readonly cellWidthPx: string;
    readonly cellHeightPx: string;
    readonly columns?: string;
    readonly rows?: string;
    readonly marginPx?: string;
    readonly spacingPx?: string;
    readonly pivot?: readonly [string, string];
    readonly premultipliedAlpha?: string;
}

/** The options `createGridSpriteAtlas` names. */
const GRID_SPRITE_ATLAS_OPTIONS: ReadonlySet<string> = new Set([
    "cellWidthPx",
    "cellHeightPx",
    "columns",
    "rows",
    "marginPx",
    "spacingPx",
    "pivot",
    "premultipliedAlpha",
]);

/** `createGridSpriteAtlas`'s native call over a texture and its options struct (`gridSpriteAtlasOptionsCpp`). */
function gridSpriteAtlasCpp(
    engine: string,
    texture: string,
    options: string,
): string {
    return `bbl::create_grid_sprite_atlas(${engine}, ${texture}, ${options})`;
}

/** `bbl::GridSpriteAtlasOptions` of the options the scene named. */
function gridSpriteAtlasOptionsCpp(options: GridSpriteAtlasSpelling): string {
    const named: string[] = [
        `.cell_width_px = ${options.cellWidthPx}`,
        `.cell_height_px = ${options.cellHeightPx}`,
    ];
    const present = (member: string, value: string | undefined): void => {
        if (value !== undefined)
            named.push(`.has_${member} = true`, `.${member} = ${value}`);
    };
    present("columns", options.columns);
    present("rows", options.rows);
    present("margin_px", options.marginPx);
    present("spacing_px", options.spacingPx);
    present(
        "pivot",
        options.pivot &&
            `bbl::Vec2{static_cast<float>(${options.pivot[0]}), static_cast<float>(${options.pivot[1]})}`,
    );
    present("premultiplied_alpha", options.premultipliedAlpha);
    return `bbl::GridSpriteAtlasOptions{${named.join(", ")}}`;
}

/** `createGridSpriteAtlas`'s options from a bag spelled at run time. */
function gridSpriteAtlasFromBag(
    options: SpelledField,
): GridSpriteAtlasSpelling {
    if (!options.names)
        return options.fail(
            "createGridSpriteAtlas options are spelled from an object literal only.",
        );
    for (const name of options.names)
        if (!GRID_SPRITE_ATLAS_OPTIONS.has(name))
            options.fail(
                `createGridSpriteAtlas option '${name}' is not lowered.`,
            );
    const number = (name: string): string | undefined => {
        const field = options.field?.(name);
        return field && spelledNumber(field, `createGridSpriteAtlas ${name}`);
    };
    const cellWidthPx = number("cellWidthPx");
    const cellHeightPx = number("cellHeightPx");
    if (cellWidthPx === undefined || cellHeightPx === undefined)
        return options.fail(
            "createGridSpriteAtlas requires cellWidthPx and cellHeightPx.",
        );
    const pivotField = options.field?.("pivot");
    const pivot = pivotField && bagLanes(pivotField, "pivot", 2);
    const premultiplied = options.field?.("premultipliedAlpha");
    const columns = number("columns");
    const rows = number("rows");
    const marginPx = number("marginPx");
    const spacingPx = number("spacingPx");
    const premultipliedAlpha =
        premultiplied &&
        spelledBoolean(
            premultiplied,
            "createGridSpriteAtlas premultipliedAlpha",
        );
    return {
        cellWidthPx,
        cellHeightPx,
        ...(columns === undefined ? {} : { columns }),
        ...(rows === undefined ? {} : { rows }),
        ...(marginPx === undefined ? {} : { marginPx }),
        ...(spacingPx === undefined ? {} : { spacingPx }),
        ...(pivot ? { pivot: [pivot[0]!, pivot[1]!] as const } : {}),
        ...(premultipliedAlpha === undefined ? {} : { premultipliedAlpha }),
    };
}

/**
 * `BillboardSpriteProps` from an options bag spelled at run time: an add's
 * names its position and size, an update's patches what it names.
 */
function billboardPropsFromBag(
    props: SpelledField,
    operation:
        | "addBillboardSprite"
        | "addBillboardSpriteIndex"
        | "updateBillboardSprite",
): string {
    if (!props.names)
        return props.fail(
            "Billboard props are spelled from an object literal only.",
        );
    for (const name of props.names)
        if (!billboardOptions.has(name))
            props.fail(`Billboard sprite option '${name}' is not lowered.`);
    const vector = (name: string) => {
        const field = props.field?.(name);
        const option = billboardOptions.get(name);
        return field && option?.kind === "vector"
            ? bagLanes(field, name, option.arity)
            : undefined;
    };
    const number = (name: string) => {
        const field = props.field?.(name);
        return field && spelledNumber(field, `A billboard ${name}`);
    };
    const flag = (name: string) => {
        const field = props.field?.(name);
        return field && spelledBoolean(field, `A billboard ${name}`);
    };
    const position = vector("position");
    const sizeWorld = vector("sizeWorld");
    const update = operation === "updateBillboardSprite";
    if (!update && !position) props.fail(`${operation}: position required.`);
    if (!update && !sizeWorld) props.fail(`${operation}: sizeWorld required.`);
    const pivot = vector("pivot");
    const color = vector("color");
    const frame = number("frame");
    const rotation = number("rotation");
    const flipX = flag("flipX");
    const flipY = flag("flipY");
    const visible = flag("visible");
    return billboardPropsStructCpp({
        ...(position ? { position } : {}),
        ...(sizeWorld ? { sizeWorld } : {}),
        ...(frame === undefined ? {} : { frame }),
        ...(rotation === undefined ? {} : { rotation }),
        ...(pivot ? { pivot } : {}),
        ...(color ? { color } : {}),
        ...(flipX === undefined ? {} : { flipX }),
        ...(flipY === undefined ? {} : { flipY }),
        ...(visible === undefined ? {} : { visible }),
    });
}

/** `enableThinInstanceGpuCulling`'s `enabled`, the pin's parameter default. */
export function thinInstanceGpuCullingDefault(): boolean {
    return pinnedParameterFlag(
        "src/mesh/thin-instance.ts",
        "enableThinInstanceGpuCulling",
        "enabled",
    );
}

/**
 * A scene node's physics reference (`physics_node`): a mesh's or a
 * transform node's handle, or a `SceneNodeHandle` (`sceneNode`) the
 * reach proved holds one of them, never an imported root.
 */
function physicsNodeCpp(node: string, sceneNode = false): string {
    return sceneNode
        ? `std::visit([](const auto& held) -> bbl::upstream::PhysicsNodeRef { using Node = std::decay_t<decltype(held)>; if constexpr (std::is_same_v<Node, bbl::MeshHandle> || std::is_same_v<Node, bbl::TransformNodeHandle>) return bbl::upstream::physics_node(held); else throw std::logic_error("A physics node is a mesh or a transform node."); }, ${node})`
        : `bbl::upstream::physics_node(${node})`;
}

/** Why `addPhysicsShapeChildFromParent` refuses a node. */
export const PHYSICS_CHILD_PLACEMENT_REFUSAL =
    "Physics child placement requires a mesh or transform node.";

/** A `PhysicsShapeType` member, by its pinned name, as the generated factories take it. */
function physicsShapeTypeCpp(member: string): string {
    return `bbl::upstream::PhysicsShapeType::${member}`;
}

/** `createPhysicsShape`'s container arm. */
export function physicsContainerShapeCpp(world: string): string {
    return `bbl::upstream::create_physics_container_shape(${world})`;
}

/** `createPhysicsShape`'s primitive arm: its shape type member and `PhysicsShapeParameters` record. */
export function physicsPrimitiveShapeCpp(
    world: string,
    member: string,
    parameters: string,
): string {
    return `bbl::upstream::create_physics_primitive_shape(${world}, ${physicsShapeTypeCpp(member)}, ${parameters})`;
}

/** `createPhysicsShape`'s mesh arm: a collider from a scene node's geometry. */
export function physicsMeshShapeCpp(
    world: string,
    member: string,
    node: string,
    includeChildren: string,
): string {
    return `bbl::upstream::create_physics_mesh_shape(${world}, ${physicsShapeTypeCpp(member)}, bbl::upstream::physics_node(${node}), ${includeChildren})`;
}

/**
 * A value of a pinned physics body enum, as the generated setters take it:
 * the number narrowed at the generated C++ enum boundary.
 */
function physicsEnumValueCpp(
    enumName: "PhysicsMotionType" | "PhysicsPrestepType",
    value: string,
): string {
    return `static_cast<bbl::upstream::${enumName}>(${value})`;
}

/**
 * A created shader material of variant `id`, remembered in its scene
 * material slot; a `transmissive` one marks the renderables it builds,
 * which a transmission grab then waits for.
 */
export function shaderMaterialCreationCpp(
    engine: string,
    id: string,
    transmissive: boolean,
): string {
    const created = `bbl::create_shader_material(${engine}, ${id})`;
    return transmissive
        ? `bbl::mark_shader_material_transmissive(${engine}, ${created})`
        : created;
}

/**
 * `setShaderUniform` by the uniform's name, resolved at run time: a
 * number, or a value of numeric lanes (`bbl::set_shader_uniform` reads
 * its `size()` and its indices).
 */
export function shaderUniformByNameCpp(
    engine: string,
    material: string,
    name: string,
    value: string,
): string {
    return `bbl::set_shader_uniform(${engine}, ${material}, ${name}, ${value})`;
}

/** A declared uniform's `defaultValue` the run gives, stored as the material's creation does. */
export function shaderUniformDefaultCpp(
    engine: string,
    material: string,
    name: string,
    value: string,
): string {
    return `bbl::ir::initialize_shader_uniform(${engine}, ${material}, ${stringLiteral(name)}, ${value})`;
}

/** A uniform's name known at generation, which C++ hashes at compile time. */
export function shaderUniformNameCpp(name: string): string {
    return `bbl::ShaderUniformName(${stringLiteral(name)})`;
}

/**
 * `setShaderTexture` on a sampler `slot`: the Texture2D storage the stored
 * setter binds, its file, pixels or render-target facade alike.
 */
export function shaderStoredTextureCpp(
    engine: string,
    material: string,
    slot: string,
    texture: string,
): string {
    return `bbl::set_shader_pixels_texture(${engine}, ${material}, ${slot}, ${texture})`;
}

/**
 * A uniform write to the slot generation resolved (`shaderUniformSlot`):
 * through the material's scene slot when it has one, guarded the way the
 * scene slot write is, else the material's own; more than four lanes go
 * through one array.
 */
export function shaderUniformSlotWriteCpp(
    engine: string,
    material: string,
    sceneMaterialSlot: number | undefined,
    offset: number,
    components: readonly string[],
): string {
    if (components.length > 4) {
        const target =
            sceneMaterialSlot === undefined
                ? material
                : `${engine}.scene_material_slots[${sceneMaterialSlot}u]`;
        const guard =
            sceneMaterialSlot === undefined
                ? ""
                : `if (${sceneMaterialSlot}u >= ${engine}.scene_material_slots.size() || ${target}.value == bbl::invalid_handle) return; `;
        return `([&]() { const std::array<float, ${components.length}> values{${components.join(", ")}}; ${guard}bbl::set_shader_uniform_values(${engine}, ${target}, ${offset}u, ${components.length}u, values.data()); }())`;
    }
    return sceneMaterialSlot === undefined
        ? `bbl::set_shader_uniform_value(${engine}, ${material}, ${offset}u, ${components.join(", ")})`
        : `bbl::set_scene_shader_uniform_value(${engine}, ${sceneMaterialSlot}u, ${offset}u, ${components.join(", ")})`;
}

/**
 * The whole call the engine reach prepared, spelled over the engine's C++
 * and the call's operands as run-time spellings: a uniform write to the
 * slot generation resolved.
 */
export type PreparedCall = (
    engine: string,
    args: readonly SpelledField[],
) => string;

/**
 * A uniform value's `count` float lanes, spelled at run time: a number, or
 * an array literal of the uniform's lanes.
 */
export function uniformComponentsFromBag(
    value: SpelledField,
    count: number,
): string[] {
    // Each lane converted from the form it is held in (`canvas.width` boxed).
    const lane = (field: SpelledField): string =>
        `static_cast<float>(${field.number?.() ?? field.fail("A shader uniform lane is a number.")})`;
    if (count === 1) return [lane(value)];
    const lanes = value.elements?.();
    if (!lanes || lanes.length !== count)
        return value.fail(
            `A ${count}-lane shader uniform value is spelled from an array literal of its lanes only.`,
        );
    return lanes.map(lane);
}

/** A spelled operand as a double, however the operand holds it; refuses another. */
export function spelledNumber(field: SpelledField, what: string): string {
    return field.number?.() ?? field.fail(`${what} is a number here.`);
}

/** A spelled operand as a `std::string`, however the operand holds it; refuses another. */
export function spelledText(field: SpelledField, what: string): string {
    return field.text?.() ?? field.fail(`${what} is a string here.`);
}

/** A spelled operand as a bool, however the operand holds it; refuses another. */
function spelledBoolean(field: SpelledField, what: string): string {
    return field.boolean?.() ?? field.fail(`${what} is a boolean here.`);
}

/**
 * A colour's three lanes the run gives, each a float: an array literal's elements,
 * each converted from the form it is held in, or a value's own three
 * number lanes; `fail` for another.
 */
export function runtimeColor3Lanes(
    color: SpelledField,
    fail: () => never,
): string[] {
    return runtimeColor3dLanes(color, fail).map(
        (lane) => `static_cast<float>(${lane})`,
    );
}

/** A run-time colour's three lanes as doubles. */
export function runtimeColor3dLanes(
    color: SpelledField,
    fail: () => never,
): string[] {
    const elements = color.elements?.();
    if (!elements) return [...(color.lanes?.(3) ?? fail())];
    return elements.length === 3
        ? elements.map((lane) => lane.number?.() ?? fail())
        : fail();
}

/** A literal list of numeric lanes, as the native uniform writers read one. */
function uniformLanesCpp(lanes: readonly string[]): string {
    return `std::array<double, ${lanes.length}>{${lanes.join(", ")}}`;
}

/** Whether a value of `kind` is a scene node other than a mesh, whose subtree `setSubtreeVisible` reaches. */
export function isSubtreeNodeKind(kind: string): boolean {
    return (
        kind === "scene-node" ||
        kind === "transform-node" ||
        kind === "asset-root"
    );
}

/**
 * `setSubtreeVisible`: a mesh's own visibility, or a scene node's subtree
 * (the pin's `setSubtreeVisible` takes any SceneNode).
 */
export function subtreeVisibleCpp(
    engine: string,
    node: string,
    visible: string,
    sceneNode: boolean,
): string {
    return `bbl::${sceneNode ? "set_scene_node_visible" : "set_mesh_visible"}(${engine}, ${node}, ${visible})`;
}

/** The colour an effect renderer clears to without a `clearColor`. */
export function effectRendererClearColorCpp(): string {
    return defaultColor4Cpp(effectRendererClearColor());
}

/** `bbl::EffectRendererOptions`: whether it clears (the pin's default is true) and to what. */
export function effectRendererOptionsCpp(clear: string, color: string): string {
    return `bbl::EffectRendererOptions{${clear}, ${color}}`;
}

/**
 * `createSceneContext`'s scene from its creation: the pin's
 * `options?.defaultRenderTask !== false` (`known` where generation
 * decides it) and the engine surface's sample count its default render
 * task takes, configured unless both are the defaults.
 */
export function sceneContextCreationCpp(
    creation: string,
    defaultRenderTask: { readonly cpp: string; readonly known?: boolean },
    samples: string,
): string {
    return defaultRenderTask.known === true && samples === "4u"
        ? creation
        : `bbl::configure_scene_render_defaults(${creation}, ${defaultRenderTask.cpp}, ${samples})`;
}

/** `registerScene(scene)`: the program's registration wrapper, which the entry defines. */
function sceneRegistrationCpp(scene: string): string {
    return `bblscene::bbl_register_scene(${scene})`;
}

/** `value` over `default_scene`, the scene of `scene`, its default render task built first (`defaultRenderTaskFunction`). */
function afterDefaultRenderTask(
    scene: string,
    value: (scene: string) => string,
): string {
    return readOften(
        scene,
        "default_scene",
        (read) => `${DEFAULT_RENDER_TASK_FUNCTION}(${read}), ${value(read)}`,
        "auto",
    );
}

/**
 * `registerScene` through the scene's default render task, built first
 * (`defaultRenderTaskFunction`), then the scene registered: a scene
 * presenting into a canvas element of its page (its engine's surface bound
 * to it, `surfaceCanvasBindingCpp`), whose task presents into the canvas's
 * box, or a scene of a program timing its render tasks, whose frame graph
 * tasks the GPU task timer brackets (`gpuTaskTimerExecute`).
 */
export const DEFAULT_TASK_SCENE_REGISTRATION = {
    features: DEFAULT_RENDER_TASK_FEATURES,
    native: {
        name: DEFAULT_RENDER_TASK_FUNCTION,
        lower: defaultRenderTaskFunction,
    },
    cpp: (scene: string): string =>
        afterDefaultRenderTask(scene, (read) => `bbl::register_scene(${read})`),
};

/**
 * `scene.defaultRenderTask`: the scene's default render task, built first
 * (`defaultRenderTaskFunction`) before one is read; no task (an invalid handle) where the scene has none.
 */
export const DEFAULT_RENDER_TASK_READ = {
    features: DEFAULT_RENDER_TASK_FEATURES,
    native: DEFAULT_TASK_SCENE_REGISTRATION.native,
    cpp: (scene: string): string =>
        afterDefaultRenderTask(scene, defaultRenderTaskHandleCpp),
};

/** A scene's default render task's handle, once built. */
function defaultRenderTaskHandleCpp(scene: string): string {
    return `${scene}.state->default_render_task_handle`;
}

/** An engine's GPU task timing state, created on first use. */
function gpuTaskTimingStateCpp(engine: string): string {
    return `bbl::pal::gpu_task_timing_state(${engine})`;
}

/**
 * Procedural sky options a program holds as a value, as the native
 * `bbl::ProceduralSkyOptions`: `sunDirection`'s three lanes, then each
 * of `PROCEDURAL_SKY_SCALARS`, read once in that order, ToNumber; the
 * pin validates them.
 */
const PROCEDURAL_SKY_BAG_SPEC: TypedBagSpec = {
    struct: "bbl::ProceduralSkyOptions",
    nonNull: true,
    fields: [
        {
            ts: "sunDirection",
            cpp: "sunDirection",
            required: true,
            kind: {
                kind: "custom",
                assign: (v, target) =>
                    `for (std::size_t lane = 0; lane < 3; ++lane) ${target}[lane] = bbl::ir::tuple_number(${v}, lane);`,
            },
        },
        ...PROCEDURAL_SKY_SCALARS.map((name): TypedBagField => ({
            ts: name,
            cpp: name,
            kind: "number",
            required: true,
        })),
    ],
};

export function proceduralSkyOptionsFromValueCpp(options: string): string {
    return typedBagCpp(options, PROCEDURAL_SKY_BAG_SPEC);
}

/** Procedural sky options held as a value, spelled from an options bag. */
function proceduralSkyOptionsBag(): EngineArgument {
    return {
        kind: "typed-bag",
        ...PROCEDURAL_SKY_BAG_SPEC,
    };
}

/**
 * `eulerXYZToQuatTuple(x, y, z)`'s four lanes, or with `inverse`
 * `quatToEulerXYZTuple(x, y, z, w)`'s three, as a fresh tuple.
 */
function quaternionTupleCpp(
    inverse: boolean,
    lanes: readonly string[],
): string {
    return `bbl::js::Tuple<${inverse ? 3 : 4}>(bbl::upstream::${inverse ? "quat_to_euler_xyz" : "euler_to_quat"}(${lanes.join(", ")}))`;
}

/** `eulerXYZToQuatTuple` or, `inverse`, `quatToEulerXYZTuple`: a plain value of the tuple's lanes. */
function quaternionTupleOperation(inverse: boolean): EngineOperation {
    const count = inverse ? 4 : 3;
    return {
        features: ["math:quaternion"],
        parameters: Array.from({ length: count }, (): EngineArgument => ({
            kind: "number",
            precision: "double",
        })),
        required: count,
        spellNoEngine: (lanes) =>
            `bbl::ir::tuple_value(${quaternionTupleCpp(
                inverse,
                lanes.map((lane) => lane ?? ""),
            )})`,
        value: true,
        synchronous: true,
    };
}

/** `isRenderTaskGpuTimingSupported` on an engine's timing state. */
function renderTaskGpuTimingSupportedCpp(state: string): string {
    return `bbl::is_render_task_gpu_timing_supported(${state})`;
}

/** A render task's targets (`task.config.rt`, `.rst`), a native struct. */
export function renderTaskTargetsCpp(engine: string, task: string): string {
    return `bbl::render_task_targets(${engine}, ${task})`;
}

/**
 * The registration wrapper `sceneRegistrationCpp` calls (in `bblscene`):
 * its prototype and its definition; `task` is the default render task a
 * timed scene sets up first.
 */
export function sceneRegistrationDefinition(task?: {
    readonly setup: string;
    readonly sceneCpp: string;
}): { readonly prototype: string; readonly lines: readonly string[] } {
    return {
        prototype: "void bbl_register_scene(bbl::Scene& scene);",
        lines: [
            "void bbl_register_scene(bbl::Scene& scene) {",
            ...(task ? [`    ${task.setup};`] : []),
            `    bbl::register_scene(${task?.sceneCpp ?? "scene"});`,
            "}",
        ],
    };
}

const sphereOptions = spelledOptions(SPHERE_OPTIONS);
const boxOptions = spelledOptions(BOX_OPTIONS);
const groundOptions = spelledOptions(GROUND_OPTIONS);
const groundHeightMapOptions = spelledOptions(GROUND_HEIGHT_MAP_OPTIONS);
const torusOptions = spelledOptions(TORUS_OPTIONS);
const torusKnotOptions = spelledOptions(TORUS_KNOT_OPTIONS);
const planeOptions = spelledOptions(PLANE_OPTIONS);
const cylinderOptions = spelledOptions(CYLINDER_OPTIONS);
const capsuleOptions = spelledOptions(CAPSULE_OPTIONS);
const discOptions = spelledOptions(DISC_OPTIONS);
const fogOptions = spelledOptions(FOG_OPTIONS);

/**
 * `goToFrame` on a glTF animation group: the frame a double, as both
 * seekers divide it by the clip's rate in JavaScript numbers. The pin's
 * engine argument only lets a stopped group still pose, so what travels
 * is whether the caller passed it.
 */
function gltfGoToFrameCpp(
    engine: string,
    group: string,
    frame: string,
    withEngine: boolean,
): string {
    return `bbl::go_to_frame(${engine}, ${group}, ${frame}, ${withEngine ? "true" : "false"})`;
}

/** `createHavokWorld`'s world over `scene`, its gravity the pin's default where omitted. */
function havokWorldCpp(scene: string, gravity: string | undefined): string {
    return `bbl::upstream::create_havok_world(${scene}, ${gravity ?? "bbl::upstream::pinned_default_gravity()"})`;
}

/** `loadBabylon` of the packaged file at `path`, its options as `babylonLoadOptionsCpp` spells them. */
export function babylonLoadCpp(
    engine: string,
    path: string,
    options: string,
): string {
    return `bbl::load_babylon(${engine}, ${path}, ${options})`;
}

/** `loadBabylon`'s `loadCamera` and `loadTextures`, C++ booleans. */
export function babylonLoadOptionsCpp(
    loadCamera: string,
    loadTextures: string,
): string {
    return `${loadCamera}, ${loadTextures}`;
}

/** The pinned group operations and the native functions lowered from them. */
const ANIMATION_GROUP_NATIVES = {
    playAnimation: "play_animation",
    pauseAnimation: "pause_animation",
    stopAnimation: "stop_animation",
} as const;
type AnimationGroupOperation = keyof typeof ANIMATION_GROUP_NATIVES;

/** A group operation on a glTF animation group, which the engine holds. */
function gltfGroupOperationCpp(
    operation: AnimationGroupOperation,
    engine: string,
    group: string,
): string {
    return `bbl::${ANIMATION_GROUP_NATIVES[operation]}(${engine}, ${group})`;
}

/**
 * The group operations a property group runs in place of a glTF group's
 * (their rows spell the glTF one): over the group's record and its other
 * operands spelled, and the features they reach.
 */
export const PROPERTY_GROUP_OPERATIONS: Readonly<
    Record<
        string,
        {
            readonly features: readonly Feature[];
            readonly spell: (engine: string, args: readonly string[]) => string;
        }
    >
> = {
    ...Object.fromEntries(
        Object.entries(ANIMATION_GROUP_NATIVES).map(([name, native]) => [
            name,
            {
                features: ["animation:property"] as const,
                spell: (_engine: string, [group]: readonly string[]) =>
                    `bbl::${native}(${group})`,
            },
        ]),
    ),
    // The frame a double, divided by the clip's rate as JavaScript does.
    goToFrame: {
        features: [],
        spell: (engine, [group, frame]) =>
            `bbl::go_to_frame(${group}, ${engine}, ${frame})`,
    },
    // A property group carries its own weight.
    setAnimationWeight: {
        features: ["animation:property-blending"],
        spell: (_engine, [group, weight]) =>
            `bbl::set_animation_weight(${group}, ${weight})`,
    },
};

/** The feature a glTF group's `mask` store reaches (`animationGroupMaskCpp`). */
export const ANIMATION_GROUP_MASK_FEATURE: Feature =
    "animation:gltf-group-mask";

/**
 * Whether a mask's mode is the pin's `Include`: the enum's two members are
 * the whole of the mode, which `animationGroupMaskRetainsTarget` reads as
 * one comparison; another member refuses through `fail`.
 */
export function animationMaskInclude(
    member: string | undefined,
    fail: (message: string) => never,
): boolean {
    if (member !== "Include" && member !== "Exclude")
        fail(
            `AnimationGroupMaskMode.${member} is not a pinned mask mode; the pin declares Include and Exclude alone.`,
        );
    return member === "Include";
}

/**
 * `group.mask = createAnimationGroupMask(names, mode)` on a glTF group: the
 * names and mode the loader's own resolver takes (the controller's
 * `_setMask`), as a statement.
 */
export function animationGroupMaskCpp(
    engine: string,
    group: string,
    names: readonly string[],
    include: boolean,
): string {
    return `bbl::set_animation_mask(${engine}, ${group}, std::vector<std::string>{${names.map(stringLiteral).join(", ")}}, ${include ? "true" : "false"});`;
}

/** `group.currentTime = time` on a property group: the public field its manager's next tick reads. */
export function propertyGroupCurrentTimeCpp(
    group: string,
    time: string,
): string {
    return `${group}->current_time = ${time};`;
}

/** A property group's public fields a read takes: the record's native member and the value's kind. */
const PROPERTY_GROUP_FIELDS: Readonly<
    Record<
        string,
        { readonly member: string; readonly kind: "boolean" | "number" }
    >
> = {
    loopAnimation: { member: "loop", kind: "boolean" },
    isPlaying: { member: "playing", kind: "boolean" },
    currentTime: { member: "current_time", kind: "number" },
    duration: { member: "clip.duration", kind: "number" },
    frameRate: { member: "clip.frame_rate", kind: "number" },
    speedRatio: { member: "speed_ratio", kind: "number" },
    weight: { member: "weight", kind: "number" },
};

/** `group.<name>` on a property group, where its record publishes the field. */
export function propertyGroupReadCpp(
    group: string,
    name: string,
): { readonly cpp: string; readonly kind: "boolean" | "number" } | undefined {
    if (!Object.hasOwn(PROPERTY_GROUP_FIELDS, name)) return undefined;
    const field = PROPERTY_GROUP_FIELDS[name]!;
    return { cpp: `${group}->${field.member}`, kind: field.kind };
}

/** A cross-fade's group, as the weight fade takes a property or a glTF one. */
export function animationFadeTargetCpp(
    group: string,
    property: boolean,
): string {
    return property
        ? `bbl::AnimationWeightFadeTarget::from_property(${group})`
        : `bbl::AnimationWeightFadeTarget::from_gltf(${group})`;
}

/** `crossFadeAnimationGroups(manager, from, to, { durationMs, toWeight })` over its spelled parts. */
export function crossFadeAnimationGroupsCpp(
    manager: string,
    engine: string,
    from: string,
    to: string,
    duration: string,
    toWeight: string | undefined,
): string {
    return `bbl::cross_fade_animation_groups(${manager}, ${engine}, ${from}, ${to}, ${duration}, ${toWeight ?? "1.0"})`;
}

/**
 * `createMeshFromData(engine, name, positions, normals, indices, uvs?,
 * uvs2?, tangents?, colors?)`: the mesh the engine retains its streams for;
 * each optional stream spelled as a `std::optional` of its array.
 */
export function retainedMeshFromDataCpp(
    engine: string,
    name: string,
    positions: string,
    normals: string,
    indices: string,
    optional: readonly string[],
): string {
    return `bbl::create_retained_mesh_from_data(${engine}, ${name}, ${positions}, ${normals}, ${indices}, ${optional.join(", ")})`;
}

/**
 * A mesh from data whose optional streams only the run settles: its record
 * marked to select its attribute features at run time (the scene mesh's
 * `runtimeStreams`).
 */
export function runtimeStreamsMeshCpp(engine: string, factory: string): string {
    return `([&] { auto mesh = ${factory}; ${recordAt(`${engine}.meshes`, "mesh")}.runtime_attribute_features = true; return mesh; }())`;
}

/** What `updateTexture2DFromPixels` reaches (`pixels-texture-writes.ts`). */
const PIXELS_TEXTURE_WRITES_FEATURE: Feature = "texture:pixels-writes";

/**
 * A whole `GPUQueue.writeTexture` of a pixels texture's texels
 * (`{ texture: pixelsTexture.texture }`): the texture object owning the
 * upload takes them, which the native backends observe at their update.
 */
export const PIXELS_TEXTURE_UPLOAD = {
    features: [
        "texture:pixels",
        PIXELS_TEXTURE_WRITES_FEATURE,
    ] as readonly Feature[],
    cpp: (engine: string, texture: string, pixels: string): string =>
        `bbl::update_pixels_texture(${engine}, ${texture}, ${pixels})`,
} as const;

/**
 * A `GPUQueue.writeBuffer` of a buffer the pin publishes, a thin-instance
 * pool's (`ti._gpuBuffer`), from an ArrayBuffer.
 */
export const GPU_BUFFER_WRITE = {
    features: THIN_INSTANCE_UPDATES.features as readonly Feature[],
    cpp: (
        engine: string,
        [buffer, offset, data, dataOffset, size]: readonly [
            string,
            string,
            string,
            string,
            string,
        ],
    ): string =>
        `bbl::write_gpu_buffer(${engine}, bbl::GpuBufferWrite{bbl::ir::unbox_engine<bbl::GpuHandle>(${buffer}, "a GPUBuffer"), ${offset}, ${data}, ${dataOffset}, ${size}})`,
} as const;

/**
 * `updateTexture2DFromPixels`'s native call: the texture, the texels and
 * the four region lanes, each a `std::optional<double>` (`std::nullopt`
 * for the pin's default).
 */
function updateTexture2DFromPixelsCpp(
    engine: string,
    texture: string,
    data: string,
    region: readonly string[],
): string {
    return `bbl::update_texture_2d_from_pixels(${[engine, texture, data, ...region].join(", ")})`;
}

/** A Standard material opt-in generation consumes, reaching `feature`. */
function standardOptIn(feature: Feature): EngineOperation {
    return {
        ...generationStep(0),
        features: ["material:standard", feature, "renderer:scene"],
    };
}

const gltfGroupOperation = (
    operation: AnimationGroupOperation,
): EngineOperation => ({
    features: ["animation:gltf-groups"],
    parameters: [handle("animation-group")],
    required: 1,
    spell: (engine, [group]) =>
        gltfGroupOperationCpp(operation, engine, group ?? ""),
    synchronous: true,
});

/**
 * An operation generation consumes whole (a node-particle build or step, a
 * node material's block selection): its arguments absorbed, its call spelling nothing, which the engine
 * reach erases.
 */
function generationStep(
    parameters: number,
    required = parameters,
): EngineOperation {
    return {
        features: [],
        generation: true,
        parameters: Array.from({ length: parameters }, (): EngineArgument => ({
            kind: "absorbed",
        })),
        required,
        spell: () => "",
        synchronous: true,
    };
}

/**
 * A CSG step of either version (`csg-sources.ts`): generation plans each
 * solid, which the bake of its output replays; the run spells none of it.
 */
function csgStep(
    feature: "mesh:csg" | "mesh:csg2",
    parameters: number,
    required = parameters,
): EngineOperation {
    return { ...generationStep(parameters, required), features: [feature] };
}

/** What a CSG solid's output mesh reaches (`CSG_OUTPUT`). */
const CSG_OUTPUT_FEATURES: readonly Feature[] = ["mesh:csg", "mesh:from-data"];

/** What a CSG2 solid's output meshes reach (`CSG2_OUTPUT`). */
const CSG2_OUTPUT_FEATURES: readonly Feature[] = [
    "mesh:csg2",
    "mesh:from-data",
];

/**
 * A CSG solid's output meshes (`CSG_OUTPUT`, `CSG2_OUTPUT`), which the
 * engine reach bakes and spells; `partitioned` takes the material list.
 * The output name is prepared: a name each element of a loop knows
 * (`\`csg-${row.op}\``) splits the call into one bake per element.
 */
function csgOutput(
    features: readonly Feature[],
    partitioned: boolean,
): EngineOperation {
    return {
        features,
        parameters: [
            handle("engine"),
            { kind: "absorbed" },
            ...(partitioned ? [{ kind: "absorbed" } as const] : []),
            { kind: "prepared" },
        ],
        required: partitioned ? 3 : 2,
        spellNoEngine: () => "",
        ...(partitioned
            ? { value: true as const }
            : { result: "mesh" as const }),
        synchronous: true,
    };
}

/** Why `setEngineSize` of an engine no realm owns refuses. */
export const ENGINE_SIZE_REFUSAL =
    "Explicit engine size currently requires a realm-owned canvas.";

/**
 * A canvas the pointer drag dispatcher listens on (`bbl::ir::pointer_dispatcher`):
 * the page's, or a canvas proxy object, as the program's value.
 */
const POINTER_CANVAS: EngineArgument = { kind: "surface", proxied: true };

/** A native `js::Callback<void()>` (a control's detach) as the program's function value, called with no argument. */
function detachFunctionCpp(native: string): string {
    return `bbl::ir::callback_value(${native})`;
}

/**
 * `attachConfigurableFreeControl`'s options: each key
 * list a vector of key codes, the multiplier a double, a missing one the
 * native default (`std::nullopt`).
 */
const CONFIGURABLE_FREE_CONTROL = {
    options: ["upKeys", "downKeys", "fastKeys", "fastMultiplier"],
    optionsRefusal: "configurable free camera controls",
    keysRefusal: "Configurable camera key lists require array literals.",
    /** The options' initializer fields, from each option's spelling: a key list's codes or the multiplier. */
    fields: (
        option: (name: string) => string | readonly string[] | undefined,
    ): string =>
        CONFIGURABLE_FREE_CONTROL.options
            .map((name) => {
                const spelled = option(name);
                return spelled === undefined
                    ? "std::nullopt"
                    : typeof spelled === "string"
                      ? spelled
                      : `std::vector<std::string>{${spelled.join(", ")}}`;
            })
            .join(", "),
    cpp: (
        engine: string,
        camera: string,
        scene: string,
        fields: string | undefined,
    ): string =>
        `bbl::attach_configurable_free_control(${engine}, ${camera}, ${scene}, bbl::ConfigurableFreeControlOptions{${fields ?? ""}})`,
} as const;

/** `attachFreeControl(camera, canvas, scene)`: the native attachment, its detach callback the result. */
function freeControlCpp(engine: string, camera: string, scene: string): string {
    return `bbl::attach_free_control(${engine}, ${camera}, ${scene})`;
}

/** A material record's local environment, assigned (`LOCAL_CUBEMAP`). */
function localEnvironmentCpp(
    engine: string,
    material: string | undefined,
    value: string | undefined,
): string {
    return `${recordAt(`${engine}.materials`, material ?? "")}.local_environment = ${value ?? ""}`;
}

const handle = (kind: EngineObjectKind): EngineArgument => ({
    kind: "handle",
    handle: kind,
});

/** What a scene takes or drops (`SceneEntity`). */
const sceneEntity: EngineArgument = {
    kind: "handle",
    handle: "scene-node",
    entity: true,
};

/** An effect wrapper of the effect the engine reach records, by its index (prepared). */
const effectWrapperCreation: EngineOperation = {
    features: ["effect:wrapper"],
    parameters: [handle("engine"), { kind: "prepared" }],
    required: 2,
    spellNoEngine: ([engine, index]) =>
        `bbl::create_effect_wrapper(${engine}, ${index})`,
    result: "effect-wrapper",
    synchronous: true,
};

/** The renderer an effect render task runs in: its scene's, or a scene-less frame graph's. */
export function effectTaskRendererFeature(scene: boolean): Feature {
    return scene ? "renderer:scene" : "renderer:frame-graph";
}

/**
 * An effect wrapper's frame-graph task (`effectTaskOptionsFromBag`); the
 * engine reach reaches its renderer (`effectTaskRendererFeature`).
 */
const effectRenderTask: EngineOperation = {
    features: ["effect:wrapper", "effect:task"],
    parameters: [
        { kind: "bag", spell: effectTaskOptionsFromBag },
        handle("engine"),
        handle("scene"),
    ],
    required: 2,
    spellNoEngine: ([options, engine]) =>
        `bbl::create_effect_render_task(${engine}, ${options})`,
    result: "task",
    synchronous: true,
};

/** The pin's single-payload arm: its Float32Array writes the wrapper's first uniform slot. */
const effectUniforms: EngineOperation = {
    features: [],
    parameters: [
        handle("effect-wrapper"),
        { kind: "typed-array", element: "f32" },
    ],
    required: 2,
    spell: (engine, [effect, data]) =>
        `bbl::set_effect_uniforms(${engine}, ${effect}, ${data})`,
    synchronous: true,
};

/** A frozen set's pure-2D binding, which the engine reach records and spells (`recordParticleSprite2D`). */
const particleSprite2DRegistration: EngineOperation = {
    features: [...PARTICLE_SPRITE2D_FEATURES],
    parameters: [
        handle("sprite-renderer"),
        { kind: "absorbed" },
        { kind: "absorbed" },
    ],
    required: 2,
    spellNoEngine: () => "",
    synchronous: true,
};

/** A container loader's call over its scene and the asset path the reach prepared, by its row (`splatContainerByLoader`). */
function splatContainerLoad(loader: string): EngineOperation {
    const row = splatContainerByLoader(loader)!;
    return {
        features: ["loader:splat", row.feature, "renderer:scene"],
        parameters: [handle("scene"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: ([scene, path]) =>
            `bbl::${row.entryPoint}(${scene}, ${path})`,
        result: "splat-mesh",
        synchronous: true,
    };
}

/**
 * `createTransformNode`'s numbers after its name, in order, each at its
 * native width: the position keeps the pin's double width, as a mesh's
 * own translation does, since it reaches a matrix column.
 */
const TRANSFORM_NODE_NUMBERS: readonly (readonly [
    TransformNodeParameter,
    "float" | "double",
])[] = [
    ["px", "double"],
    ["py", "double"],
    ["pz", "double"],
    ["qx", "float"],
    ["qy", "float"],
    ["qz", "float"],
    ["qw", "float"],
    ["sx", "float"],
    ["sy", "float"],
    ["sz", "float"],
];

/**
 * A transform node's creation (src/scene/transform-node.ts): its name and
 * numbers spelled, an omitted number the pinned declaration's default
 * (`transformNodeDefaults`).
 */
function transformNodeCreationCpp(
    engine: string,
    name: string,
    numbers: readonly (string | undefined)[],
): string {
    const defaults = transformNodeDefaults();
    const [px, py, pz, qx, qy, qz, qw, sx, sy, sz] = TRANSFORM_NODE_NUMBERS.map(
        ([parameter, precision], index) =>
            numbers[index] ??
            (precision === "double" ? doubleLiteral : floatLiteral)(
                defaults.get(parameter)!,
            ),
    );
    return (
        `bbl::create_transform_node(${engine}, ` +
        `${name}, bbl::Vec3d{${px}, ${py}, ${pz}}, ` +
        `bbl::Vec4{${qx}, ${qy}, ${qz}, ${qw}}, ` +
        `bbl::Vec3{${sx}, ${sy}, ${sz}})`
    );
}

/** `bbl::EffectTaskOptions`: its name, wrapper, target, clear flag and colour, spelled. */
function effectTaskOptionsCpp(
    name: string,
    effect: string,
    target: string,
    clear: string,
    clearColor: string,
): string {
    return `bbl::EffectTaskOptions{${name}, ${effect}, ${target}, ${clear}, ${clearColor}}`;
}

/** `bbl::RenderTaskOptions`'s parts, spelled: what `renderTaskOptionsCpp` assembles. */
interface RenderTaskSpelling {
    readonly name: string;
    readonly target: string;
    readonly clearColor: string;
    readonly clear: string;
    readonly camera: string;
    readonly hasCamera: boolean;
    readonly canvasSize: string;
    readonly autoMirror: string;
    readonly depth: string;
    readonly resolve: string;
    readonly depthClear?: string | undefined;
    readonly sharedTarget?: string | undefined;
}

/** `bbl::RenderTaskOptions` from its parts. */
function renderTaskOptionsCpp(task: RenderTaskSpelling): string {
    return recordCpp("bbl::RenderTaskOptions", [
        ["name", task.name],
        ["target", task.target],
        ["clear_color", task.clearColor],
        ["clear", task.clear],
        ["camera", task.camera],
        ["has_camera", String(task.hasCamera)],
        ["canvas_size", task.canvasSize],
        ["auto_mirror", task.autoMirror],
        ["depth", task.depth],
        ["resolve_target", task.resolve],
        ...(task.depthClear
            ? ([["depth_clear", task.depthClear]] as const)
            : []),
        ...(task.sharedTarget
            ? ([["shared_target", task.sharedTarget]] as const)
            : []),
    ]);
}

/** A task added to a scene that may be registered already: the native add checks at run time. */
function liveTaskAddCpp(scene: string, task: string, atStart: boolean): string {
    return `bbl::add_live_task(${scene}, ${task}, ${atStart})`;
}

/** What a surface-sized render target texture (`createSurfaceRenderTargetTexture`) reaches beside a fixed one's. */
const SURFACE_RENDER_TARGET_FEATURES = [
    "frame-graph:surface-target",
    "engine:gpu-retirement",
] as const satisfies readonly Feature[];

/** A render target texture's descriptor whose dimensions are not of its factory's kind. */
export function renderTargetTextureDimensionsRefusal(
    name: string,
    surfaceSized: boolean,
): string {
    return `${name} requires ${surfaceSized ? "surface-backed" : "fixed pixel"} dimensions.`;
}

/**
 * `createRenderTargetTexture`, or `createSurfaceRenderTargetTexture` for a
 * target sized to its engine's surface: its descriptor the
 * `bbl::RenderTargetOptions` the render-target options owner spells
 * (`renderTargetOptionsCpp`), prepared; its depth provider the engine
 * reach's (`RENDER_TARGET_DEPTH_SAMPLING`).
 */
function renderTargetTextureOperation(surfaceSized: boolean): EngineOperation {
    return {
        features: [
            ...(surfaceSized ? SURFACE_RENDER_TARGET_FEATURES : []),
            "frame-graph:resources",
            RENDER_TARGET_FACADE_FEATURE,
        ],
        parameters: [
            handle("engine"),
            { kind: "prepared" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_render_target_texture(${engine}, ${options}${surfaceSized ? ", true" : ""})`,
        result: "render-target-texture",
        synchronous: true,
    };
}

/** An options literal's conditional spread's test, as the condition selecting its arms. */
export function conditionalTestCpp(test: SpelledField): string {
    return (
        test.boolean?.() ??
        test.fail("its conditional spread's test is a boolean here.")
    );
}

/**
 * An options bag's spellings by name, `resolve` reading a plain literal:
 * where a conditional spread decides some (`SpelledField.arms`), each arm
 * resolved and an option they spell apart selected by the spread's test
 * (`selectConditionalOptions`); `fixed`
 * options decide generated artifacts and refuse to differ.
 */
function resolvedBagOptions(
    bag: SpelledField,
    resolve: (literal: SpelledField) => Record<string, string>,
    fixed: readonly string[] = [],
): Record<string, string> {
    const arms = bag.arms;
    if (!arms) return resolve(bag);
    return selectConditionalOptions(
        conditionalTestCpp(arms.condition),
        resolvedBagOptions(arms.then, resolve, fixed),
        resolvedBagOptions(arms.otherwise, resolve, fixed),
        fixed,
        bag.fail,
    );
}

/** A task added to a scene not registered yet, or to a frame-graph context: last, or first (`addTaskAtStart`). */
function taskAddCpp(owner: string, task: string, atStart: boolean): string {
    return `bbl::${atStart ? "add_task_at_start" : "add_task"}(${owner}, ${task})`;
}

/**
 * A frame-graph context's `update`: called each frame before its graph
 * runs, with the frame's delta (`engine._currentDelta`).
 */
const FRAME_GRAPH_CONTEXT_UPDATE = {
    name: "update",
    natives: ["float"],
    argument: ([delta]) => `bbl::ir::Value(static_cast<double>(${delta}))`,
} as const satisfies BagCallback;

/**
 * A task's gate store over the native value it takes: `executionEnabled`,
 * the Task's optional gate (absent runs it), or a render task's `enabled`,
 * the app's own gate beside it (absent reads as on).
 */
export function taskGateStoreCpp(
    engine: string,
    task: string,
    gate: "execution" | "render",
    value: string,
): string {
    return `${recordAt(`${engine}.frame_tasks`, task)}.${gate === "render" ? "render_enabled" : "execution_enabled"} = ${value};`;
}

/**
 * `setLightIntensity(light, value)` / `setLightDiffuseColor(light, rgb)`:
 * the light record's setter.
 */
function lightParameterSetCpp(
    engine: string,
    light: string,
    color: boolean,
    value: string,
): string {
    return `bbl::${color ? "set_light_diffuse_color" : "set_light_intensity"}(${recordAt(`${engine}.lights`, light)},${value})`;
}

/** The light setters' rows (`lightParameterSetCpp`). */
function lightParameterSet(color: boolean): EngineOperation {
    return {
        features: ["light:parameters"],
        parameters: [
            handle("light"),
            color
                ? { kind: "vec3", precision: "double" }
                : { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [light, value]) =>
            lightParameterSetCpp(engine, light ?? "", color, value ?? ""),
        synchronous: true,
    };
}

/**
 * `buildFrameGraphTask(graph, task)`: one task already in a live graph
 * recorded again, of the kinds its native record lowers; spelled and
 * refused here.
 */
export const FRAME_GRAPH_TASK_BUILD: {
    readonly feature: Feature;
    readonly refusal: string;
    readonly cpp: (graph: string, task: string) => string;
} = {
    feature: "frame-graph:task-build",
    refusal:
        "buildFrameGraphTask lowers render, effect render, SSAO and copy tasks.",
    cpp: (graph, task) => `bbl::build_frame_graph_task(${graph}, ${task})`,
};

/**
 * `createFrameGraphContext(surface, options)`: a scene-less frame graph,
 * its options' `update` registered on it. The pin reads its name and
 * clear colour nowhere else, and its `frameGraph` is natively the context
 * itself, which holds its tasks.
 */
export const FRAME_GRAPH_CONTEXT = {
    feature: "renderer:frame-graph",
    options: ["name", "clearColor", "update"],
    optionsRefusal:
        "A frame-graph context supports name, clearColor, and update.",
    graph: "frameGraph",
    cpp: (engine: string): string =>
        `bbl::create_frame_graph_context(${engine})`,
    updateCpp: (context: string, callback: string): string =>
        `bbl::on_frame_graph_update(${context}, ${callback})`,
    registrationCpp: (context: string): string =>
        `bbl::register_frame_graph_context(${context})`,
} as const;

/**
 * `createFrameGraphContext`'s options spelled at run time: its update
 * callback, or "" for none.
 */
function frameGraphContextUpdateFromBag(bag: SpelledField): string {
    const names =
        bag.names ??
        bag.fail("its options are spelled from an object literal only.");
    for (const name of names)
        if (!FRAME_GRAPH_CONTEXT.options.some((each) => each === name))
            bag.fail(FRAME_GRAPH_CONTEXT.optionsRefusal);
    const update = bag.field?.("update");
    return update
        ? (update.callback?.(FRAME_GRAPH_CONTEXT_UPDATE) ??
              update.fail("its update is a callback the engine reach walked."))
        : "";
}

/**
 * The task adds a frame-graph context runs in place of a scene's (their
 * rows build the scene's default render task first): over the context
 * the engine holds (`createFrameGraphContext`) and the task.
 */
export const FRAME_GRAPH_CONTEXT_TASK_OPERATIONS: Readonly<
    Record<
        string,
        {
            readonly features: readonly Feature[];
            readonly spell: (engine: string, args: readonly string[]) => string;
        }
    >
> = Object.fromEntries(
    (["addTask", "addTaskAtStart"] as const).map((name) => [
        name,
        {
            features: [],
            spell: (_engine: string, [context, task]: readonly string[]) =>
                taskAddCpp(
                    `*${context}`,
                    task ?? "",
                    name === "addTaskAtStart",
                ),
        },
    ]),
);

/**
 * `addMeshToTask(task, mesh, { material })`: the mesh drawn by the task,
 * with the material its options override or, without one, its own
 * (`opts?.material ?? mesh.material`).
 */
function renderTaskMeshAddCpp(
    engine: string,
    task: string,
    mesh: string,
    material: string | undefined,
): string {
    return `bbl::add_render_task_mesh(${engine}, ${task}, ${mesh}, ${material ?? `${recordAt(`${engine}.meshes`, mesh)}.material`}, ${material !== undefined})`;
}

/** An effect render task's options from its bag: the pin's `clear` default is true, its clear colour black. */
function effectTaskOptionsFromBag(options: SpelledField): string {
    const field = (name: string) => options.field?.(name);
    const required = (name: string) =>
        field(name)?.cpp ??
        options.fail(`An effect render task declares '${name}'.`);
    for (const name of options.names ?? [])
        if (!["name", "effect", "target", "clear", "clearColor"].includes(name))
            options.fail(
                "An effect render task takes a name, an effect, a target and clear state.",
            );
    const clearColor = field("clearColor");
    return effectTaskOptionsCpp(
        required("name"),
        required("effect"),
        required("target"),
        field("clear")?.cpp ?? "true",
        clearColor
            ? clearColorCpp(clearColor)
            : defaultColor4Cpp(effectRenderTaskClearColor()),
    );
}

/**
 * A render task's options from its bag: its name, target, resolve target,
 * clear colour and flag, camera, canvas-size flag, depth, depth clear and
 * shared-target flag.
 */
function renderTaskOptionsFromBag(options: SpelledField): string {
    const field = (name: string) => options.field?.(name);
    for (const name of options.names ?? [])
        if (
            ![
                "name",
                "rt",
                "clrColor",
                "clr",
                "cam",
                "cs",
                "autoMirror",
                "depth",
                "rst",
                "depthClear",
                "sharedRt",
            ].includes(name)
        )
            options.fail(`A render task's '${name}' is not spelled yet.`);
    const target =
        field("rt")?.cpp ??
        options.fail("Render task requires an rt render target.");
    const clearColor = field("clrColor");
    const camera = field("cam");
    const depth = field("depth");
    const resolve = field("rst");
    const resolveCpp = !resolve
        ? "bbl::RenderTargetHandle{}"
        : resolve.handle === "render-target"
          ? resolve.cpp
          : `([](const bbl::ir::Value& v) -> bbl::RenderTargetHandle { return bbl::ir::is_nullish(v) ? bbl::RenderTargetHandle{} : bbl::ir::unbox_engine<bbl::RenderTargetHandle>(v, "a render target"); }(${resolve.boxed?.() ?? resolve.cpp}))`;
    return renderTaskOptionsCpp({
        name: field("name")?.cpp ?? '"render-task"',
        target,
        clearColor: clearColor ? clearColorCpp(clearColor) : "std::nullopt",
        clear: field("clr")?.cpp ?? "true",
        camera: camera?.cpp ?? `${engineObjectCppType("camera")}{}`,
        hasCamera: camera !== undefined,
        canvasSize: field("cs")?.cpp ?? "false",
        autoMirror: field("autoMirror")?.cpp ?? "true",
        depth: depth ? renderTextureFieldCpp(depth) : "bbl::RenderTextureRef{}",
        resolve: resolveCpp,
        depthClear: field("depthClear")?.cpp,
        sharedTarget: field("sharedRt")?.cpp,
    });
}

/**
 * A three-lane value, `{ x, y, z }` or `[x, y, z]`, as a `bbl::Vec3d`
 * (at double precision); refused where
 * its lanes are not numbers spelled here.
 */
function vec3dFromField(value: SpelledField, what: string): string {
    const elements = value.elements?.();
    if (!elements)
        return namedLanesCpp(value, ["x", "y", "z"], "bbl::Vec3d", what);
    if (elements.length !== 3) return value.fail(`${what} has three lanes.`);
    return `bbl::Vec3d{${elements.map((element) => spelledNumber(element, `${what}'s lane`)).join(", ")}}`;
}

/**
 * An editing widget's options as its native factory takes them after the
 * engine and the layer (`editGizmoCpp`): the axis, then each optional
 * member (`gizmoOptionCpp`); the members only a pointer drag installs
 * refuse by name.
 */
function editGizmoArgumentsFromBag(
    shape: EditGizmoShape,
    options: SpelledField,
): string[] {
    const names = [shape.axis, ...shape.options.map(({ name }) => name)];
    for (const name of options.names ?? [])
        if (!names.includes(name))
            options.fail(
                `${shape.factory} options support ${names.join(", ")}. The rest name a material or a strength only a pointer drag installs, and pointer interaction is not reached.`,
            );
    const axis =
        options.field?.(shape.axis) ??
        options.fail(
            `${shape.factory} requires ${shape.axis}: the pinned body orients its root onto it, and there is no default.`,
        );
    return [
        vec3dFromField(axis, `${shape.factory}'s ${shape.axis}`),
        ...gizmoOptionsFromBag(shape.factory, shape.options, options),
    ];
}

/**
 * `createNavMesh`'s build parameters as a fresh `bbl::pal::NavMeshBuildParams`:
 * each field the program names set (`NAV_MESH_BUILD_PARAM_FIELDS`), the
 * rest left absent for the generated plan's own defaults, and the
 * off-mesh connections packed at run time (`bbl::ir::off_mesh_connections`).
 */
function navMeshBuildParamsFromBag(
    options: SpelledField,
    allowWinding = false,
): string {
    if (options.names === undefined && allowWinding) {
        const boxed =
            options.boxed?.() ??
            options.fail(
                "createNavMeshFromSources's params are held as a value here.",
            );
        return typedBagCpp(boxed, {
            struct: "bbl::pal::NavMeshBuildParams",
            nonNull: true,
            fields: [
                ...[...NAV_MESH_BUILD_PARAM_FIELDS].map(
                    ([ts, cpp]): TypedBagField => ({
                        ts,
                        cpp,
                        kind: "number",
                    }),
                ),
                {
                    ts: "offMeshConnections",
                    cpp: "off_mesh_connections",
                    kind: {
                        kind: "custom",
                        assign: (v, target) =>
                            `${target} = bbl::ir::off_mesh_connections<bbl::pal::NavOffMeshConnection>(${v});`,
                    },
                },
            ],
        });
    }
    const names = options.names ?? [];
    for (const name of names) {
        if (!NAV_MESH_PARAM_NAMES.includes(name))
            options.fail(NAV_MESH_PARAM_REFUSAL);
        if (name === "doNotReverseIndices" && !allowWinding)
            options.fail(NAV_MESH_WINDING_REFUSAL);
    }
    const valueOf = (name: string): SpelledField =>
        options.field?.(name) ??
        options.fail(`createNavMesh's ${name} has no value here.`);
    const stores = [...NAV_MESH_BUILD_PARAM_FIELDS].flatMap(([name, field]) => {
        if (!names.includes(name)) return [];
        const value = valueOf(name);
        return [
            `parameters.${field} = ${spelledNumber(value, `createNavMesh's ${name}`)};`,
        ];
    });
    const connections = names.includes("offMeshConnections")
        ? valueOf("offMeshConnections")
        : undefined;
    if (connections && !connections.isNull)
        stores.push(
            `parameters.off_mesh_connections = bbl::ir::off_mesh_connections<bbl::pal::NavOffMeshConnection>(${connections.boxed?.() ?? connections.fail("createNavMesh's offMeshConnections are not held as a value here.")});`,
        );
    return `[&] { bbl::pal::NavMeshBuildParams parameters{}; ${stores.join(" ")} return parameters; }()`;
}

/**
 * `addAgent`'s parameters as a fresh `bbl::pal::NavAgentParams`: the float
 * fields the caller must supply, then the bytes the pin defaults with
 * `?? N` (`pinnedAgentParamDefaults`).
 */
function agentParamsFromBag(options: SpelledField): string {
    const names = agentParamNames();
    for (const name of options.names ?? []) {
        if (!names.includes(name)) options.fail(AGENT_PARAM_REFUSAL);
        if (name === "reachRadius") options.fail(AGENT_REACH_RADIUS_REFUSAL);
    }
    const number = (name: string): string | undefined => {
        const value = options.field?.(name);
        return value && spelledNumber(value, `addAgent's ${name}`);
    };
    const stores = [
        ...AGENT_FLOAT_PARAMS.map(([name, field]) =>
            agentFloatParamCpp(
                "parameters",
                field,
                number(name) ?? options.fail(agentParamRequiredRefusal(name)),
            ),
        ),
        ...pinnedAgentParamDefaults().map(([name, field, fallback]) =>
            agentByteParamCpp(
                "parameters",
                field,
                number(name) ?? String(fallback),
            ),
        ),
    ];
    return `[&] { bbl::pal::NavAgentParams parameters{}; ${stores.join(" ")} return parameters; }()`;
}

/** A gizmo's optional members as its native factory takes them (`gizmoOptionCpp`), from its options bag, if passed. */
function gizmoOptionsFromBag(
    factory: string,
    members: readonly GizmoOption[],
    options: SpelledField | undefined,
): string[] {
    return members.map((option) => {
        const value = options?.field?.(option.name);
        const what = `${factory}'s ${option.name}`;
        if (option.kind !== "color3")
            return optionCpp(
                value,
                option.kind === "number" ? "number" : "boolean",
                gizmoOptionCpp(option, undefined),
                what,
                (given) => gizmoOptionCpp(option, given),
            );
        return gizmoOptionCpp(option, value && vec3dFromField(value, what));
    });
}

/** A Vec3 math operand as a row takes it, and as its lambda binds it. */
const VEC3_OPERAND = {
    vec3: { kind: "vec3", precision: "double" },
    number: { kind: "number", precision: "double" },
    /** The `out` record a `...ToRef` writes, the program's value. */
    out: {
        kind: "bag",
        boxesBag: true,
        writesFields: ["x", "y", "z"],
        spell: (out) =>
            out.boxed?.() ??
            out.fail("A Vec3 operation's out is not held as a value here."),
    },
} as const satisfies Record<string, EngineArgument>;

/** One of the pinned Vec3 functions `pinned_vec3.hpp` holds, its result the program's value. */
function pinnedVec3Row(name: PinnedVec3Name): EngineOperation {
    const { operands, returns } = pinnedVec3Functions[name];
    return {
        features: ["math:vec3"],
        parameters: operands.map(([, kind]) => VEC3_OPERAND[kind]),
        required: operands.length,
        spellNoEngine: (args) => {
            const call = pinnedVec3Call(
                name,
                args.map((arg) => arg ?? ""),
            );
            return returns === "vec3"
                ? `bbl::ir::vec3_value(${call})`
                : `bbl::ir::Value(${call})`;
        },
        value: true,
        synchronous: true,
    };
}

/**
 * A pinned `...ToRef` of `src/math/vec3-ref.ts`, emitted once as a
 * `NativeDefinition` in `bbl_program`: its body writes `out.{x,y,z}` through
 * a local `bbl::Vec3d out_vec`, which `bbl::ir::set_vec3` commits to `out`.
 */
function pinnedVec3ToRef(
    symbolName: string,
    operands: readonly (readonly [string, keyof typeof VEC3_OPERAND])[],
    options: {
        readonly required?: number;
        readonly pinnedDefaultParam?: string;
    } = {},
): EngineOperation {
    const modulePath = "src/math/vec3-ref.ts";
    const nativeName = `bbl_${snakeCase(symbolName)}`;
    const parameters = operands.map(([name, kind]): PinnedFunctionParameter => {
        if (kind === "out")
            return {
                pinned: name,
                kind: "record",
                cpp: name,
                cppType: "bbl::ir::Value",
                annotation: "Vec3",
            };
        return {
            pinned: name,
            kind,
            cpp: name,
            ...(options.pinnedDefaultParam === name
                ? { pinnedDefault: true }
                : {}),
        };
    });
    let lowered:
        | { readonly prototype: string; readonly lines: readonly string[] }
        | undefined;
    return {
        features: [],
        parameters: operands.map(([, kind]) => VEC3_OPERAND[kind]),
        required: options.required ?? operands.length,
        spellNoEngine: (args) =>
            `${nativeName}(${args.filter((arg): arg is string => arg !== undefined).join(", ")})`,
        native: {
            name: nativeName,
            lower: () => {
                if (lowered) return lowered;
                const context = sharedPinnedContext();
                const parts = lowerPinnedFunctionParts(
                    context,
                    modulePath,
                    symbolName,
                    parameters,
                    {
                        cppName: nativeName,
                        memberBindings: new Map(
                            vec3MemberBindings("out", "out_vec"),
                        ),
                        returns: {
                            type: "bbl::ir::Value",
                            value: (_lowerer, expression) =>
                                expression &&
                                ts.isIdentifier(expression) &&
                                expression.text === "out"
                                    ? "bbl::ir::set_vec3(out, out_vec.x, out_vec.y, out_vec.z)"
                                    : context.contractError(
                                          expression ??
                                              context.sourceFile(modulePath),
                                          `Expected pinned ${symbolName} to return 'out'.`,
                                      ),
                        },
                    },
                );
                return (lowered = {
                    prototype: `${parts.declaration};`,
                    lines: [
                        `// ${parts.provenance}`,
                        `${parts.definitionHead} {`,
                        "    bbl::Vec3d out_vec{};",
                        ...parts.body.split("\n"),
                        "}",
                    ],
                });
            },
        },
        value: true,
        synchronous: true,
    };
}

/** Each composite gizmo's factory, attach, coordinate mode and disposal, as rows (`COMPOSITE_GIZMOS`). */
function compositeGizmoOperations(): Record<string, EngineOperation> {
    return Object.fromEntries(
        COMPOSITE_GIZMOS.flatMap((shape): [string, EngineOperation][] => {
            const defaults = (): string =>
                gizmoOptionsFromBag(
                    shape.factory,
                    shape.options,
                    undefined,
                ).join(", ");
            return [
                [
                    shape.factory,
                    {
                        features: compositeGizmoFeatures(shape),
                        parameters: [
                            handle("engine"),
                            handle("utility-layer"),
                            {
                                kind: "bag",
                                spell: (options) => {
                                    for (const name of options.names ?? [])
                                        if (
                                            !shape.options.some(
                                                (option) =>
                                                    option.name === name,
                                            )
                                        )
                                            options.fail(
                                                compositeGizmoOptionsRefusal(
                                                    shape,
                                                ),
                                            );
                                    return gizmoOptionsFromBag(
                                        shape.factory,
                                        shape.options,
                                        options,
                                    ).join(", ");
                                },
                            },
                        ],
                        required: 2,
                        spellNoEngine: ([engine, layer, options]) =>
                            COMPOSITE_GIZMO_CPP.factory(
                                shape,
                                engine ?? "",
                                layer ?? "",
                                [options ?? defaults()],
                            ),
                        result: shape.kind,
                        synchronous: true,
                    },
                ],
                [
                    shape.attach,
                    {
                        features: [],
                        parameters: [handle(shape.kind), handle("mesh")],
                        required: 2,
                        spell: (engine, [gizmo, node]) =>
                            COMPOSITE_GIZMO_CPP.attach(
                                engine,
                                gizmo ?? "",
                                node ?? "",
                            ),
                        synchronous: true,
                    },
                ],
                [
                    shape.setLocal,
                    {
                        features: [],
                        parameters: [
                            handle(shape.kind),
                            {
                                kind: "bag",
                                spell: (flag) =>
                                    spelledBoolean(
                                        flag,
                                        `${shape.setLocal}'s flag`,
                                    ),
                            },
                        ],
                        required: 2,
                        spell: (engine, [gizmo, useLocal]) =>
                            COMPOSITE_GIZMO_CPP.setLocal(
                                engine,
                                gizmo ?? "",
                                useLocal ?? "",
                            ),
                        synchronous: true,
                    },
                ],
                [
                    shape.dispose,
                    {
                        features: [],
                        parameters: [
                            handle(shape.kind),
                            handle("utility-layer"),
                        ],
                        required: 2,
                        spell: (engine, [gizmo, layer]) =>
                            COMPOSITE_GIZMO_CPP.dispose(
                                engine,
                                gizmo ?? "",
                                layer ?? "",
                            ),
                        synchronous: true,
                    },
                ],
            ];
        }),
    );
}

/** The native disposal of what an audio engine holds (`lowerEngineSoundsDisposal`), which engine emission defines. */
const AUDIO_ENGINE_DISPOSAL = "dispose_engine_sounds";

/** `disposeSoundSource`: the source's nodes released. */
function soundSourceDisposalCpp(source: string): string {
    return `bbl::dispose_sound_source(${source})`;
}

/** Spells an audio option bag into its lowered C++ struct via declarative `typed-bag`. */
function audioOptionsBag(
    structName: string,
    fields: readonly (readonly [
        tsName: string,
        cppName: string,
        kind: TypedBagFieldKind,
    ])[],
    optionalStruct = false,
): EngineArgument {
    return {
        kind: "typed-bag",
        struct: structName,
        fields: fields.map(([ts, cpp, kind]) => ({ ts, cpp, kind })),
        ...(optionalStruct ? { nullable: true as const } : {}),
    };
}

/** Spells `createSoundAsync`'s `SoundSource` (`string | string[] | ArrayBuffer | AudioBuffer | SoundBuffer`) into its lowered `std::variant`. */
function soundSourceArg(): EngineArgument {
    return {
        kind: "bag",
        boxesBag: true,
        spell: (source) => {
            const variant =
                "std::variant<std::string, bbl::js::Array<std::string>, bbl::js::ArrayBuffer, bbl::pal::AudioBufferHandle, std::shared_ptr<bbl::SoundBuffer>>";
            if (source.handle === "audio-buffer")
                return `${variant}{${source.cpp}}`;
            if (source.handle === "sound-buffer")
                return `${variant}{${source.cpp}}`;
            const boxed =
                source.boxed?.() ??
                source.fail(
                    "createSoundAsync's source is held as a value here.",
                );
            return `([](const bbl::ir::Value& v) -> ${variant} { if (const auto* s = v.get_if<std::string>()) return *s; if (const auto ab = bbl::ir::engine_handle_if<bbl::pal::AudioBufferHandle>(v)) return *ab; if (const auto sb = bbl::ir::engine_handle_if<std::shared_ptr<bbl::SoundBuffer>>(v)) return *sb; if (const auto* buf = bbl::ir::detail::internal_of<bbl::js::ArrayBuffer>(v)) return *buf; if (const auto* arr = v.get_if<bbl::ir::Array<bbl::ir::Value>>()) { bbl::js::Array<std::string> urls; for (const auto& item : *arr) urls.push_back(bbl::ir::to_string(item)); return urls; } throw std::runtime_error("Unsupported createSoundAsync source."); }(${boxed}))`;
        },
    };
}

/**
 * The Lite audio engine a realm program opens, static/spatial sounds,
 * sound sources, media streams and unlock: lowered from `src/audio/*.ts`
 * (`static-sound-library.ts`).
 */
function audioEngineOperations(): Record<string, EngineOperation> {
    const staticSoundOptions = audioOptionsBag("bbl::StaticSoundOptions", [
        ["autoplay", "autoplay", "bool"],
        ["duration", "duration", "number"],
        ["loop", "loop", "bool"],
        ["loopEnd", "loop_end", "number"],
        ["loopStart", "loop_start", "number"],
        ["maxInstances", "max_instances", "number"],
        ["pitch", "pitch", "number"],
        ["playbackRate", "playback_rate", "number"],
        ["startOffset", "start_offset", "number"],
        ["volume", "volume", "number"],
        ["skipCodecCheck", "skip_codec_check", "bool"],
    ]);
    const playOptions = audioOptionsBag("bbl::StaticSoundPlayOptions", [
        ["duration", "duration", "number"],
        ["loop", "loop", "bool"],
        ["loopEnd", "loop_end", "number"],
        ["loopStart", "loop_start", "number"],
        ["pitch", "pitch", "number"],
        ["playbackRate", "playback_rate", "number"],
        ["startOffset", "start_offset", "number"],
        ["volume", "volume", "number"],
        ["waitTime", "wait_time", "number"],
    ]);
    const stopOptions = audioOptionsBag("bbl::StaticSoundStopOptions", [
        ["waitTime", "wait_time", "number"],
    ]);
    const rampOptions = audioOptionsBag(
        "bbl::RampOptions",
        [
            ["duration", "duration", "number"],
            ["shape", "shape", "string"],
        ],
        true,
    );
    const spatialOptions = audioOptionsBag("bbl::SpatialSoundOptions", [
        ["position", "position", "vec3"],
        ["orientation", "orientation", "vec3"],
        ["rotationQuaternion", "rotation_quaternion", "vec4"],
        ["panningEnabled", "panning_enabled", "bool"],
        ["panningModel", "panning_model", "string"],
        ["distanceModel", "distance_model", "string"],
        ["minDistance", "min_distance", "number"],
        ["maxDistance", "max_distance", "number"],
        ["rolloffFactor", "rolloff_factor", "number"],
        ["coneInnerAngle", "cone_inner_angle", "number"],
        ["coneOuterAngle", "cone_outer_angle", "number"],
        ["coneOuterVolume", "cone_outer_volume", "number"],
        ["attachmentType", "attachment_type", "string"],
    ]);
    return {
        createAudioEngineAsync: {
            features: ["audio:pinned-engine"],
            audioLibraryRoot: true,
            parameters: [
                audioOptionsBag("bbl::AudioEngineOptions", [
                    [
                        "audioContext",
                        "audio_context",
                        {
                            kind: "handle",
                            handle: "audio-context",
                            label: "an audio context",
                        },
                    ],
                    [
                        "parameterRampDuration",
                        "parameter_ramp_duration",
                        "number",
                    ],
                    ["volume", "volume", "number"],
                    ["resumeOnInteraction", "resume_on_interaction", "bool"],
                    ["resumeOnPause", "resume_on_pause", "bool"],
                    [
                        "resumeOnPauseRetryInterval",
                        "resume_on_pause_retry_interval",
                        "number",
                    ],
                ]),
            ],
            required: 0,
            spell: (engine, [options]) =>
                `bbl::ir::promise_boxed(${realmAudioEngineCpp(`${engine}.audio_session`, options ?? "bbl::AudioEngineOptions{}")})`,
            value: true,
            synchronous: false,
        },
        createSoundAsync: {
            features: ["audio:static-sound"],
            audioLibraryRoot: true,
            parameters: [
                handle("audio-engine"),
                soundSourceArg(),
                staticSoundOptions,
            ],
            required: 2,
            spellNoEngine: ([engine, source, options]) =>
                `bbl::ir::promise_boxed(bbl::create_sound_async(${engine ?? ""}, ${source ?? ""}, ${options ?? "bbl::StaticSoundOptions{}"}))`,
            value: true,
            synchronous: false,
        },
        playSound: {
            features: ["audio:static-sound"],
            audioLibraryRoot: true,
            parameters: [handle("static-sound"), playOptions],
            required: 1,
            spellNoEngine: ([sound, options]) =>
                `bbl::play_sound(${sound ?? ""}${options ? `, ${options}` : ""})`,
            synchronous: true,
        },
        stopSound: {
            features: ["audio:static-sound"],
            audioLibraryRoot: true,
            parameters: [handle("static-sound"), stopOptions],
            required: 1,
            spellNoEngine: ([sound, options]) =>
                `bbl::stop_sound(${sound ?? ""}${options ? `, ${options}` : ""})`,
            synchronous: true,
        },
        setSoundVolume: {
            features: ["audio:static-sound"],
            audioLibraryRoot: true,
            parameters: [
                handle("static-sound"),
                { kind: "number", precision: "double" },
                rampOptions,
            ],
            required: 2,
            spellNoEngine: ([sound, value, options]) =>
                `bbl::set_sound_volume(${sound ?? ""}, ${value ?? ""}${options ? `, ${options}` : ""})`,
            synchronous: true,
        },
        disposeSound: {
            features: ["audio:static-sound"],
            audioLibraryRoot: true,
            parameters: [handle("static-sound")],
            required: 1,
            spellNoEngine: ([sound]) => `bbl::dispose_sound(${sound ?? ""})`,
            synchronous: true,
        },
        enableSpatial: {
            features: ["audio:spatial-sound"],
            audioLibraryRoot: true,
            parameters: [handle("static-sound"), spatialOptions],
            required: 1,
            spellNoEngine: ([host, options]) =>
                `bbl::enable_spatial(${host ?? ""}${options ? `, ${options}` : ""})`,
            synchronous: true,
        },
        setSpatialPosition: {
            features: ["audio:spatial-sound"],
            audioLibraryRoot: true,
            parameters: [
                handle("static-sound"),
                { kind: "vec3", precision: "double" },
            ],
            required: 2,
            spellNoEngine: ([host, position]) =>
                `bbl::set_spatial_position(${host ?? ""}, ${position ?? ""})`,
            synchronous: true,
        },
        setSpatialListenerPosition: {
            features: ["audio:spatial-sound"],
            audioLibraryRoot: true,
            parameters: [
                handle("audio-engine"),
                { kind: "vec3", precision: "double" },
            ],
            required: 2,
            spellNoEngine: ([engine, position]) =>
                `bbl::set_spatial_listener_position(${engine ?? ""}, ${position ?? ""})`,
            synchronous: true,
        },
        createAudioEngineMediaStream: {
            features: ["audio:engine-media-stream"],
            audioLibraryRoot: true,
            parameters: [handle("audio-engine")],
            required: 1,
            spellNoEngine: ([engine]) =>
                `bbl::create_audio_engine_media_stream(${engine ?? ""})`,
            result: "audio-engine-media-stream",
            synchronous: true,
        },
        disposeAudioEngineMediaStream: {
            features: ["audio:engine-media-stream"],
            audioLibraryRoot: true,
            parameters: [handle("audio-engine-media-stream")],
            required: 1,
            spellNoEngine: ([stream]) =>
                `bbl::dispose_audio_engine_media_stream(${stream ?? ""})`,
            synchronous: true,
        },
        createSoundSourceAsync: {
            features: ["audio:pinned-engine"],
            audioLibraryRoot: true,
            parameters: [handle("audio-engine"), handle("audio-node")],
            required: 2,
            spellNoEngine: ([engine, node]) =>
                `bbl::ir::promise_boxed(${soundSourceCpp(engine ?? "", node ?? "", "bbl::SoundSourceOptions{}")})`,
            value: true,
            synchronous: false,
        },
        // What it holds disposed and its context closed
        // (`audioEngineDisposalCpp`), by the disposal it defines once.
        disposeAudioEngine: {
            features: [],
            parameters: [handle("audio-engine")],
            required: 1,
            spellNoEngine: ([engine]) =>
                audioEngineDisposalCpp(AUDIO_ENGINE_DISPOSAL, engine ?? ""),
            synchronous: true,
            native: {
                name: AUDIO_ENGINE_DISPOSAL,
                lower: () => lowerEngineSoundsDisposal(AUDIO_ENGINE_DISPOSAL),
            },
        },
        disposeSoundSource: {
            features: ["audio:pinned-engine"],
            audioLibraryRoot: true,
            parameters: [handle("audio-source")],
            required: 1,
            spellNoEngine: ([source]) => soundSourceDisposalCpp(source ?? ""),
            synchronous: true,
        },
        // The resume runs at the call; its promise is already settled.
        unlockAudioEngineAsync: {
            features: [],
            parameters: [handle("audio-engine")],
            required: 1,
            spellNoEngine: ([engine]) =>
                `(${audioEngineUnlockCpp(engine ?? "")}, bbl::ir::promise_resolve())`,
            value: true,
            synchronous: true,
        },
    };
}

/** Each display gizmo's factory and attach call, as rows (`DISPLAY_GIZMOS`). */
function displayGizmoOperations(): Record<string, EngineOperation> {
    return Object.fromEntries(
        DISPLAY_GIZMOS.flatMap((shape): [string, EngineOperation][] => [
            [
                shape.factory,
                {
                    ordered: true,
                    features: shape.features,
                    parameters: [
                        handle("engine"),
                        handle("utility-layer"),
                        {
                            kind: "bag",
                            spell: (options) =>
                                options.fail(DISPLAY_GIZMO_OPTIONS_REFUSAL),
                        },
                    ],
                    required: 2,
                    spellNoEngine: ([engine, layer]) =>
                        DISPLAY_GIZMO_CPP.factory(
                            shape,
                            engine ?? "",
                            layer ?? "",
                        ),
                    result: shape.kind,
                    synchronous: true,
                },
            ],
            [
                shape.attach,
                {
                    ordered: true,
                    features: [],
                    parameters: [handle(shape.kind), handle(shape.target)],
                    required: 2,
                    spell: (engine, [gizmo, target]) =>
                        DISPLAY_GIZMO_CPP.attach(
                            shape,
                            engine,
                            gizmo ?? "",
                            target ?? "",
                        ),
                    synchronous: true,
                },
            ],
        ]),
    );
}

/** Each editing widget's factory and attach call, as rows (`EDIT_GIZMOS`). */
function editGizmoOperations(): Record<string, EngineOperation> {
    return Object.fromEntries(
        EDIT_GIZMOS.flatMap((shape): [string, EngineOperation][] => [
            [
                shape.factory,
                {
                    ordered: true,
                    features: editGizmoFeatures(shape),
                    parameters: [
                        handle("engine"),
                        handle("utility-layer"),
                        {
                            kind: "bag",
                            spell: (options) =>
                                editGizmoArgumentsFromBag(shape, options).join(
                                    ", ",
                                ),
                        },
                    ],
                    required: 3,
                    spellNoEngine: ([engine, layer, options]) =>
                        editGizmoCpp(shape, engine ?? "", layer ?? "", [
                            options ?? "",
                        ]),
                    result: shape.kind,
                    synchronous: true,
                },
            ],
            [
                shape.attach,
                {
                    ordered: true,
                    features: [],
                    parameters: [handle(shape.kind), handle("mesh")],
                    required: 2,
                    spell: (engine, [gizmo, node]) =>
                        editGizmoAttachCpp(engine, gizmo ?? "", node ?? ""),
                    synchronous: true,
                },
            ],
        ]),
    );
}

/** The features an overlay scene reaches (the pin's overlay-scene.ts and the frame-graph targets it borrows). */
const OVERLAY_SCENE_FEATURES = [
    "scene:overlay",
    "renderer:geometry-output",
    "frame-graph:resources",
    "frame-graph:target-disposal",
] as const;

/** `createOverlayScene`'s targets: its color target and its optional resolve target (none an invalid handle). */
function overlayTargetsCpp(rt: string, rst?: string): string {
    return `bbl::OverlayTargets{${rt}, ${rst ?? "bbl::RenderTargetHandle{}"}}`;
}

/** The IR's overlay targets: an object literal of render targets, `rt` and an optional `rst`. */
function overlayTargetsFromBag(options: SpelledField): string {
    for (const name of options.names ?? [])
        if (name !== "rt" && name !== "rst")
            options.fail(
                `Overlay options support only rt and rst, not '${name}'.`,
            );
    const target = (name: string) => {
        const value = options.field?.(name);
        if (!value || value.handle === "render-target") return value?.cpp;
        // An optional resolve target (`task.config.rst`): none where undefined.
        return (
            (name === "rst" && value.optionalHandle?.("render-target")) ||
            options.fail(`Overlay ${name} requires a render target.`)
        );
    };
    return overlayTargetsCpp(
        target("rt") ??
            options.fail("Overlay options require a color target (rt)."),
        target("rst"),
    );
}

/**
 * A texture slot's value as the frame-graph reference it binds: a texture
 * a task publishes as it is, a render target's colour attachment.
 */
export function renderTextureFieldCpp(texture: SpelledField): string {
    return (
        texture.renderTexture?.() ??
        `bbl::render_target_texture(${texture.cpp})`
    );
}

/**
 * A render texture a task publishes, held in a dynamic place (a record's
 * field): the engine object its reference is, one task's attachment.
 */
export function publishedTextureValueCpp(texture: string): string {
    return `bbl::ir::box_engine(${texture})`;
}

/**
 * A render texture slot's value a dynamic place holds: a texture a task
 * publishes (`publishedTextureValueCpp`), or a render target, its own
 * facade (`renderTextureFieldCpp`); a TypeError for another value.
 */
export function renderTextureValueCpp(value: string): string {
    return `bbl::ir::unbox_engine_widened<bbl::RenderTextureRef, bbl::RenderTargetHandle>(${value}, "a render texture", [](bbl::RenderTargetHandle target) { return bbl::render_target_texture(target); })`;
}

/**
 * A render texture slot that may hold none (an SSAO normal input), from a
 * value a dynamic place holds: undefined or null names none, another value
 * is read as `renderTextureValueCpp` reads it.
 */
export function optionalRenderTextureValueCpp(value: string): string {
    return `[](const bbl::ir::Value& texture) { return bbl::ir::is_nullish(texture) ? std::optional<bbl::RenderTextureRef>{} : std::optional<bbl::RenderTextureRef>{${renderTextureValueCpp("texture")}}; }(${value})`;
}

/** A render texture slot that may hold none, read as a value: null, or the texture boxed. */
export function optionalRenderTextureBoxedCpp(slot: string): string {
    return `[](const std::optional<bbl::RenderTextureRef>& texture) { return texture ? bbl::ir::box_engine(*texture) : bbl::ir::Value(bbl::js::Null{}); }(${slot})`;
}

/** A copy task's creation from its options (`decideCopyTask`). */
export function copyToTextureTaskCpp(
    engine: string,
    scene: string,
    options: string,
): string {
    return `bbl::create_copy_to_texture_task(${engine}, ${scene}, ${options})`;
}

/** A geometry renderer task's creation from its options (`decideGeometryRendererTask`). */
export function geometryRendererTaskCpp(
    engine: string,
    scene: string,
    options: string,
): string {
    return `bbl::create_geometry_renderer_task(${engine}, ${scene}, ${options})`;
}

/**
 * A clear colour (a task's, an effect task's, a sprite renderer's): an
 * object literal's channels, each absent one the pin's default, a native
 * colour field (`scene.clearColor`), or a colour value's four channels
 * read at run time; never a default in place of a channel it has.
 */
export function clearColorCpp(color: SpelledField): string {
    if (color.field)
        return spriteClearColorCpp((name) => {
            const channel = color.field?.(name);
            return (
                channel && spelledNumber(channel, `A clear colour's ${name}`)
            );
        });
    const native = color.color4?.();
    if (native !== undefined) return native;
    const lanes =
        color.numberFields?.(["r", "g", "b", "a"]) ??
        color.fail("A task's clear colour is an { r, g, b, a } colour here.");
    return `bbl::Color4{${lanes.map((lane) => `static_cast<float>(${lane})`).join(", ")}}`;
}

/** `rebuildMaterial`'s options, each a boolean generation knows. */
export const REBUILD_MATERIAL_OPTIONS = [
    "rebuildViews",
    "rebuildFrameGraph",
] as const;

/** An options bag naming another member refuses with this. */
export const REBUILD_MATERIAL_OPTIONS_REFUSAL =
    "rebuildMaterial options support rebuildViews and rebuildFrameGraph.";

/**
 * `rebuildMaterial` after the engine's start, or where it may run after
 * it: the material's draw rows rebuilt from its record
 * (`material_rebuild.cpp`), the pin's completion or none; before the
 * first upload that is harmless. Its refusals.
 */
export const RUNTIME_REBUILD_MATERIAL = {
    feature: "material:runtime-rebuild",
    frameGraphRefusal:
        "rebuildMaterial with rebuildFrameGraph after startEngine rebuilds a live frame graph, which is not lowered.",
    unregisteredRefusal:
        "rebuildMaterial after startEngine rebuilds a registered scene's renderables; this program registers none.",
    /** A `js::Nullable<js::Promise<js::PromiseVoid>>`. */
    cpp: (
        engine: string,
        scene: string,
        material: string,
        rebuildViews: boolean,
    ): string =>
        `bbl::rebuild_material(${engine}, ${scene}, ${material}, ${rebuildViews})`,
} as const satisfies { readonly feature: Feature } & Record<string, unknown>;

/**
 * `createTextLayer`'s options (`bbl::TextLayerOptions`), each member stored
 * in source order (`TEXT_LAYER_SCALARS`), a position's lanes each read
 * once in source order, then stored whole.
 */
export function textLayerOptionsCpp(options: SpelledField): string {
    const statements: string[] = [];
    let lanes = 0;
    for (const name of options.names ??
        options.fail("Text options require a direct object literal.")) {
        const value = options.field?.(name);
        if (!value) continue;
        const target = `options.${textLayerField(name)}`;
        if (name === "positionPx") {
            const axes = value.names;
            if (
                axes?.length !== 2 ||
                !axes.includes("x") ||
                !axes.includes("y")
            )
                return value.fail(
                    "Text layer position requires x and y components.",
                );
            const read = new Map<string, string>();
            for (const axis of axes) {
                const lane = `text_lane_${lanes++}`;
                const component =
                    value.field?.(axis) ??
                    value.fail(`Text layer position ${axis} is undefined.`);
                statements.push(
                    `const double ${lane} = ${spelledNumber(component, `Text layer position ${axis}`)};`,
                );
                read.set(axis, lane);
            }
            statements.push(
                `${target} = bbl::Vec2d{${read.get("x")!}, ${read.get("y")!}};`,
            );
            continue;
        }
        const kind = TEXT_LAYER_SCALARS.get(name);
        if (!kind)
            return value.fail(
                `Text layer option '${name}' is not represented.`,
            );
        statements.push(
            `${target} = ${optionCpp(value, kind, target, `Text layer ${name}`)};`,
        );
    }
    return `[&]() { bbl::TextLayerOptions options; ${statements.join(" ")} return options; }()`;
}

/**
 * `createTextRenderer`'s options (`bbl::TextRendererOptions`): an array
 * literal of layers, a clear flag and a clear colour of four channels.
 */
function textRendererOptionsCpp(options: SpelledField): string {
    const statements: string[] = [];
    let layers = false;
    for (const name of options.names ??
        options.fail("Text options require a direct object literal.")) {
        const value = options.field?.(name);
        if (!value) continue;
        if (name === "layers") {
            const elements =
                value.elements?.() ??
                value.fail(
                    "A text renderer's layers are an array literal here.",
                );
            statements.push(
                `options.layers = bbl::js::Array<bbl::TextLayer>{${elements
                    .map((layer) =>
                        layer.handle === "text-layer"
                            ? layer.cpp
                            : layer.fail(
                                  "A text renderer's layer is a text layer here.",
                              ),
                    )
                    .join(", ")}};`,
            );
            layers = true;
        } else if (name === "clear")
            statements.push(
                `options.clear = ${value.boolean?.() ?? value.fail("A text renderer's clear is a boolean here.")};`,
            );
        else if (name === "clearValue") {
            if (
                value.field &&
                (["r", "g", "b", "a"] as const).some(
                    (channel) => !value.field?.(channel),
                )
            )
                value.fail(
                    "A text renderer's clearValue has r, g, b and a channels.",
                );
            statements.push(
                `options.clear_value = bbl::text_color(${clearColorCpp(value)});`,
            );
        } else value.fail(`Text renderer option '${name}' is not represented.`);
    }
    if (!layers) options.fail("Text renderer requires a layer array.");
    return `[&]() { bbl::TextRendererOptions options; ${statements.join(" ")} return options; }()`;
}

/**
 * A text run a value holds (`GlyphRun`), as the native `bbl::TextRun`: its
 * handle, or an engine object a dynamic place holds, checked to be one.
 */
function textRunCpp(run: SpelledField): string {
    return run.handle === "text-run"
        ? run.cpp
        : `bbl::ir::unbox_engine<bbl::TextRun>(${run.boxed?.() ?? run.fail("A text run is held as a value here.")}, "a GlyphRun")`;
}

/**
 * A run reference (`GlyphRun | number`) a dynamic place holds, as the
 * native `bbl::TextRunRef`: a number is a run's index.
 */
function textRunRefCpp(boxed: string): string {
    return `[](const bbl::ir::Value& ref) -> bbl::TextRunRef { if (const auto* index = ref.get_if<double>()) return *index; return bbl::ir::unbox_engine<bbl::TextRun>(ref, "a GlyphRun"); }(${boxed})`;
}

/**
 * A `GlyphRun` value: a run held, or `{ ...run, member: value }` copying
 * one with members replaced (`defaultColor`, `pixelsPerFontUnit`); a run's
 * glyphs come from the pinned
 * layout of a run held.
 */
function textRunValueCpp(value: SpelledField): string {
    const copied = value.copied;
    if (!copied) return textRunCpp(value);
    const statements = [
        `auto run = std::make_shared<bbl::GlyphRun>(*${textRunCpp(copied.source())});`,
    ];
    for (const name of copied.names) {
        const member = copied.field(name);
        if (name === "defaultColor") {
            const lanes =
                member?.lanes?.(4) ??
                value.fail(
                    "A text run's defaultColor is an array of four numbers here.",
                );
            statements.push(
                `run->default_color = bbl::js::Tuple<4>{${lanes.join(", ")}};`,
            );
        } else if (name === "pixelsPerFontUnit")
            statements.push(
                `run->pixels_per_font_unit = ${member ? spelledNumber(member, "A text run's pixelsPerFontUnit") : value.fail("A text run's pixelsPerFontUnit is a number here.")};`,
            );
        else
            value.fail(
                `Text run member '${name}' is not represented; its curve set and glyphs come from the packaged repertoire.`,
            );
    }
    return `[&]() { ${statements.join(" ")} return run; }()`;
}

/**
 * `updateTextData`'s update (`bbl::TextDataUpdate`), member by member in
 * source order; which members an operation reads
 * is the lowered `updateTextData`'s own switch.
 */
function textDataUpdateCpp(update: SpelledField): string {
    const statements: string[] = [];
    for (const name of update.names ??
        update.fail("A text data update is an object literal here.")) {
        const value = update.field?.(name);
        if (!value) continue;
        if (name === "update")
            statements.push(
                `update.update = ${value.text?.() ?? value.fail("A text data update's kind is a string here.")};`,
            );
        else if (name === "run" || name === "previous")
            statements.push(
                `update.${name} = ${
                    value.copied || value.handle === "text-run"
                        ? `bbl::TextRunRef{${textRunValueCpp(value)}}`
                        : textRunRefCpp(
                              value.boxed?.() ??
                                  value.fail(
                                      "A text run reference is held as a value here.",
                                  ),
                          )
                };`,
            );
        else if (name === "insertBefore")
            statements.push(
                `update.insert_before = ${spelledNumber(value, "A text data update's insertBefore")};`,
            );
        else if (name === "runs")
            statements.push(
                `update.runs = bbl::js::Array<bbl::TextRun>{${(
                    value.elements?.() ??
                    value.fail(
                        "A text data update's runs are an array literal here.",
                    )
                )
                    .map(textRunValueCpp)
                    .join(", ")}};`,
            );
        else
            value.fail(
                `Text data update member '${name}' is not represented; a replacement GlyphStorage needs outlines extracted at generation.`,
            );
    }
    return `[&]() { bbl::TextDataUpdate update; ${statements.join(" ")} return update; }()`;
}

/**
 * The function `loadFontWeightOffset` resolves to (`lazyWeightSetterCpp`),
 * as the program's function value: it takes the text data, a run
 * reference and the offset.
 */
function textWeightSetterValueCpp(): string {
    return `bbl::ir::Value(bbl::ir::Function(bbl::js::make_closure(std::tuple<>{}, [](auto&, bbl::ir::Value, bbl::ir::Args arguments) -> bbl::ir::Value { ${lazyWeightSetterCpp()}(bbl::ir::unbox_engine<bbl::TextData>(bbl::ir::argument(arguments, 0), "a TextData"), ${textRunRefCpp("bbl::ir::argument(arguments, 1)")}, bbl::ir::to_number(bbl::ir::argument(arguments, 2))); return bbl::ir::Value(); })))`;
}

/**
 * A render target's texture entering a Texture2D's storage: the render-texture
 * facade that keeps its identity (`bbl::retained_render_texture`).
 */
export function retainedRenderTextureCpp(
    engine: string,
    texture: string,
): string {
    return `bbl::StoredTexture{bbl::retained_render_texture(${engine}, ${texture})}`;
}

/**
 * `addTask` / `addTaskAtStart` on a scene: the scene's default render task
 * built first (`defaultRenderTaskFunction`, defined once), then the task
 * added live.
 */
function sceneTaskAdd(atStart: boolean): EngineOperation {
    return {
        ordered: true,
        features: [
            ...DEFAULT_RENDER_TASK_FEATURES,
            "frame-graph:live-task-add",
        ],
        parameters: [handle("scene"), handle("task")],
        required: 2,
        spellNoEngine: ([scene, task]) =>
            afterDefaultRenderTask(scene ?? "", (read) =>
                liveTaskAddCpp(read, task ?? "", atStart),
            ),
        native: {
            name: DEFAULT_RENDER_TASK_FUNCTION,
            lower: defaultRenderTaskFunction,
        },
        synchronous: true,
    };
}

/**
 * A shadow generator factory of its row (`SHADOW_GENERATOR_FACTORIES`):
 * the engine, the light, then the options struct the engine reach
 * prepares from the row; a call records its generator.
 */
function shadowGeneratorFactory(name: string): EngineOperation {
    const spec = SHADOW_GENERATOR_FACTORIES[name];
    if (!spec) throw new Error(`${name} has no shadow generator row.`);
    return {
        features: spec.features,
        parameters: [handle("engine"), handle("light"), { kind: "prepared" }],
        required: 2,
        spell: (engine, [, light, options]) =>
            `${spec.factory}(${engine}, ${light}, ${options})`,
        result: "shadow-generator",
        synchronous: true,
    };
}

/**
 * The pinned subpath modules' exports that are engine operations, by their
 * qualified name (`<module>#<export>`): the package entry's are the
 * table's by their export name alone.
 */
export const PINNED_SUBPATH_OPERATIONS: ReadonlySet<string> = new Set([
    "src/material/pbr/background-dds-environment.ts#addDdsEnvironmentBackground",
    "src/material/tracking/pbr-tracking.ts#installPbrTracking",
    "src/skeleton/create-skeleton.ts#createSkeleton",
    "src/skeleton/update-skeleton-bone-matrices.ts#updateSkeletonBoneMatrices",
]);

/**
 * `texture.sampler = sampler` on a render target's texture or depth
 * facade: the sampler a material binds it through from then on.
 */
export function renderTextureSamplerCpp(
    engine: string,
    reference: string,
    sampler: string,
): string {
    return `bbl::set_render_texture_sampler(${engine}, ${reference}, ${sampler});`;
}

/**
 * An optional world point (`applyPhysicsImpulse`'s): none for null or
 * undefined, an `{ x, y, z }` literal's lanes, or, for a value the run
 * chooses (`point ? { ... } : undefined`), none where it is nullish and its
 * lanes, each ToNumber, otherwise.
 */
function optionalPhysicsPointCpp(point: SpelledField): string {
    if (point.isNull) return "std::optional<bbl::Vec3d>{}";
    const lanes = (["x", "y", "z"] as const).map((lane) => point.field?.(lane));
    if (lanes.every((lane) => lane !== undefined))
        return `std::optional<bbl::Vec3d>{bbl::Vec3d{${lanes
            .map((lane, index) =>
                spelledNumber(lane, `A point's ${"xyz"[index]!}`),
            )
            .join(", ")}}}`;
    const boxed =
        point.boxed?.() ?? point.fail("A point is held as a value here.");
    return `[](const bbl::ir::Value& point) -> std::optional<bbl::Vec3d> { if (bbl::ir::is_nullish(point)) return std::nullopt; static bbl::ir::PropertyCache x, y, z; return bbl::Vec3d{bbl::ir::to_number(bbl::ir::get(point, "x", x)), bbl::ir::to_number(bbl::ir::get(point, "y", y)), bbl::ir::to_number(bbl::ir::get(point, "z", z))}; }(${boxed})`;
}

/**
 * The `ParallaxOcclusionProps` members after `heightTexture`, the native
 * field each lands in and its kind.
 */
const PARALLAX_OCCLUSION_PROPS = [
    ["heightScale", "height_scale", "number"],
    ["heightCenter", "height_center", "number"],
    ["heightChannel", "height_channel", "string"],
    ["minSteps", "min_steps", "number"],
    ["maxSteps", "max_steps", "number"],
    ["refinementSteps", "refinement_steps", "number"],
] as const;

/**
 * Parallax occlusion props a program holds as a value, as the native
 * `std::optional<bbl::ParallaxOcclusionProps>`: none for null or
 * undefined; else `heightTexture`'s texture data, then each member
 * (`PARALLAX_OCCLUSION_PROPS`) read once in that order, a nullish one
 * none, a number ToNumber, a string ToString.
 */
function parallaxOcclusionPropsCpp(props: SpelledField): string {
    if (props.isNull) return "std::nullopt";
    const boxed =
        props.boxed?.() ??
        props.fail("Parallax occlusion props are held as a value here.");
    const members = PARALLAX_OCCLUSION_PROPS.map(
        ([name, field, kind]) =>
            `.${field} = ${kind === "number" ? "number" : "text"}("${name}")`,
    );
    return (
        `[](const bbl::ir::Value& props) -> std::optional<bbl::ParallaxOcclusionProps> { ` +
        "if (bbl::ir::is_nullish(props)) return std::nullopt; " +
        "const auto member = [&](const char* key) { return bbl::ir::get(props, key); }; " +
        "const auto number = [&](const char* key) { return bbl::ir::nullish_number(member(key)); }; " +
        "const auto text = [&](const char* key) { const bbl::ir::Value value = member(key); return bbl::ir::is_nullish(value) ? std::optional<std::string>{} : std::optional<std::string>{bbl::ir::to_string(value)}; }; " +
        `return std::optional<bbl::ParallaxOcclusionProps>{bbl::ParallaxOcclusionProps{.height_texture = bbl::stored_texture_data(bbl::ir::unbox_engine<bbl::StoredTexture>(member("heightTexture"), "a texture")), ${members.join(", ")}}}; }(${boxed})`
    );
}

/** `createBankedFreeCamera`, its up vector the pin's default where omitted. */
function bankedFreeCameraCpp(
    engine: string,
    position: string,
    target: string,
    up: string | undefined,
): string {
    return `bbl::create_banked_free_camera(${engine}, ${position}, ${target}, ${up ?? `bbl::Vec3d{${bankedFreeCameraUp().map(doubleLiteral).join(", ")}}`})`;
}

/** `createQuatFromLookDirectionRH`'s four lanes. */
function lookDirectionQuatCpp(forward: string, up: string): string {
    return `bbl::upstream::quat_from_look_direction_rh(${forward}, ${up})`;
}

/** `disposeSurface`. */
function surfaceDisposalCpp(surface: string): string {
    return `bbl::dispose_surface(${surface})`;
}

/** A shader material's texture slot by its sampler's name, a depth/CSM receiver's or another's. */
function shaderTextureSlotByNameCpp(
    engine: string,
    material: string,
    name: string,
    isDepth: string,
): string {
    return `bbl::shader_texture_slot_by_name(${engine}, ${material}, ${name}, ${isDepth})`;
}

/** A shader material's storage buffer bound at its slot, or by its name (`byName`). */
function shaderStorageBufferCpp(
    engine: string,
    material: string,
    slot: string,
    buffer: string,
    byName: boolean,
): string {
    return `bbl::set_shader_storage_buffer${byName ? "_by_name" : ""}(${engine}, ${material}, ${slot}, ${buffer})`;
}

/** `onCsmReceiverUpdate`: the receiver packer's subscription, its native disposer. */
function csmReceiverUpdateCpp(
    engine: string,
    generator: string,
    callback: string,
): string {
    return `bbl::on_csm_receiver_update(${engine}, ${generator}, ${callback})`;
}

/** `disposeUtilityLayer`. */
function utilityLayerDisposalCpp(engine: string, layer: string): string {
    return `bbl::dispose_utility_layer(${engine}, ${layer})`;
}

/** The meshes the pin's container walk finds under scene nodes (`getContainerMeshes({ entities })`). */
function nodeContainerMeshesCpp(engine: string, nodes: string): string {
    return `bbl::container_meshes(${engine}, ${nodes})`;
}

/** `getPhysicsBodyInstanceCount`: how many native bodies a (thin-instanced) body holds. */
function physicsBodyInstanceCountCpp(body: string): string {
    return `bbl::upstream::get_physics_body_instance_count(${body})`;
}

/**
 * The private Lite physics records a program reads past the public API
 * (`body._world`, `world._bodies`, `world._thin`, `world._hknp`) over the
 * native world: typed transports across the solver boundary.
 */
export const PHYSICS_PRIVATE = {
    bodyWorld: (body: string): string =>
        `bbl::upstream::physics_body_world(${body})`,
    nativeBody: (body: string): string =>
        `bbl::upstream::physics_native_body(${body})`,
    hasBody: (world: string, body: string): string =>
        `(bbl::js::array_index_of(bbl::upstream::physics_world_state(${world}).bodies, ${body}) >= 0.0)`,
    bodyCount: (world: string): string =>
        `static_cast<double>(bbl::upstream::physics_world_state(${world}).bodies.size())`,
    /** Whether the world's thin-instance context (`_thin`) exists. */
    thinEnabled: (world: string): string =>
        `bbl::upstream::physics_world_state(${world}).thin_enabled`,
    /** The context's `count(body)` or `instance(body, index)`, optional. */
    thinCall: (
        method: "count" | "instance",
        world: string,
        body: string,
        index?: string,
    ): string =>
        `bbl::upstream::physics_thin_${method}(${world}, ${body}${index === undefined ? "" : `, ${index}`})`,
    /** Havok's `ActivationState` enum, part of the transport's ABI. */
    activationStates: { ACTIVE: 0, INACTIVE: 1 },
    setActive: (body: string, state: string): string =>
        `bbl::upstream::physics_native_set_active(${body}, (${state}) == 0.0)`,
} as const;

/**
 * Havok's native body calls a program makes through a world's `_hknp`:
 * each its native function, the shapes of its arguments after the body
 * (a number list, or a transform's position and rotation lists) and of
 * its `[status, value]` result where it returns one.
 */
const HAVOK_NATIVE_CALLS: Readonly<
    Record<
        string,
        {
            readonly native: string;
            readonly args: readonly ("numbers" | "transform")[];
            readonly result?: "numbers" | "transform";
        }
    >
> = {
    HP_Body_GetQTransform: {
        native: "physics_native_get_transform",
        args: [],
        result: "transform",
    },
    HP_Body_GetLinearVelocity: {
        native: "physics_native_get_linear_velocity",
        args: [],
        result: "numbers",
    },
    HP_Body_SetQTransform: {
        native: "physics_native_set_transform",
        args: ["transform"],
    },
    HP_Body_SetLinearVelocity: {
        native: "physics_native_set_linear_velocity",
        args: ["numbers"],
    },
    HP_Body_SetAngularVelocity: {
        native: "physics_native_set_angular_velocity",
        args: ["numbers"],
    },
    HP_Body_ApplyImpulse: {
        native: "physics_native_apply_impulse",
        args: ["numbers", "numbers"],
    },
};

/** A value's number list as a Havok argument takes it, its whole length. */
function havokNumbersCpp(field: SpelledField): string {
    return `bbl::ir::number_list(${field.boxed?.() ?? field.fail("A Havok argument is a list of numbers here.")})`;
}

/**
 * The IR's rows of the private physics records (`PHYSICS_PRIVATE`,
 * `HAVOK_NATIVE_CALLS`), named by the member chain the IR folds into them
 * (`foldPhysicsPrivateMembers`): no pinned export names them.
 */
const PHYSICS_PRIVATE_OPERATIONS: Readonly<Record<string, EngineOperation>> = {
    "PhysicsBody._world": {
        features: [],
        parameters: [handle("physics-body")],
        required: 1,
        spellNoEngine: ([body]) => PHYSICS_PRIVATE.bodyWorld(body ?? ""),
        result: "physics-world",
        synchronous: true,
    },
    "PhysicsBody._hkBody": {
        features: [],
        parameters: [handle("physics-body")],
        required: 1,
        spellNoEngine: ([body]) =>
            `bbl::ir::box_engine(${PHYSICS_PRIVATE.nativeBody(body ?? "")})`,
        value: true,
        synchronous: true,
    },
    "PhysicsWorld._bodies.includes": {
        features: [],
        parameters: [handle("physics-world"), handle("physics-body")],
        required: 2,
        spellNoEngine: ([world, body]) =>
            `bbl::ir::Value(${PHYSICS_PRIVATE.hasBody(world ?? "", body ?? "")})`,
        value: true,
        synchronous: true,
    },
    "PhysicsWorld._bodies.length": {
        features: [],
        parameters: [handle("physics-world")],
        required: 1,
        spellNoEngine: ([world]) =>
            `bbl::ir::Value(${PHYSICS_PRIVATE.bodyCount(world ?? "")})`,
        value: true,
        synchronous: true,
    },
    // Undefined where the world has no thin-instance context.
    "PhysicsWorld._thin?.count": {
        features: ["physics:thin-instances"],
        parameters: [handle("physics-world"), handle("physics-body")],
        required: 2,
        spellNoEngine: ([world, body]) =>
            `[&](const auto& world, const auto& body) -> bbl::ir::Value { if (!${PHYSICS_PRIVATE.thinEnabled("world")}) return bbl::ir::Value(); const auto count = ${PHYSICS_PRIVATE.thinCall("count", "world", "body")}; return count ? bbl::ir::Value(*count) : bbl::ir::Value(); }(${world}, ${body})`,
        value: true,
        synchronous: true,
    },
    // A TypeError where the world has no thin-instance context.
    "PhysicsWorld._thin!.instance": {
        features: ["physics:thin-instances"],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([world, body, index]) =>
            `[&](const auto& world, const auto& body, double index) -> bbl::ir::Value { if (!${PHYSICS_PRIVATE.thinEnabled("world")}) throw bbl::js::NamedError("TypeError", "Cannot read properties of undefined (reading 'instance')"); const auto native = ${PHYSICS_PRIVATE.thinCall("instance", "world", "body", "index")}; if (!native) return bbl::ir::Value(); return bbl::ir::box_engine(*native); }(${world}, ${body}, ${index})`,
        value: true,
        synchronous: true,
    },
    "PhysicsWorld._hknp.HP_Body_SetActivationState": {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-native-body"),
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([, body, state]) =>
            `bbl::ir::Value(${PHYSICS_PRIVATE.setActive(body ?? "", state ?? "")})`,
        value: true,
        synchronous: true,
    },
    ...Object.fromEntries(
        Object.entries(HAVOK_NATIVE_CALLS).map(
            ([method, call]): [string, EngineOperation] => [
                `PhysicsWorld._hknp.${method}`,
                {
                    features: [],
                    parameters: [
                        handle("physics-world"),
                        handle("physics-native-body"),
                        ...call.args.map((shape): EngineArgument => ({
                            kind: "bag",
                            boxesBag: true,
                            spell: (field) =>
                                shape === "numbers"
                                    ? havokNumbersCpp(field)
                                    : `[](const bbl::ir::Value& transform) { return bbl::upstream::PhysicsNativeTransform{bbl::ir::number_list(bbl::ir::element(transform, 0.0)), bbl::ir::number_list(bbl::ir::element(transform, 1.0))}; }(${field.boxed?.() ?? field.fail("A Havok transform is a value here.")})`,
                        })),
                    ],
                    required: 2 + call.args.length,
                    spellNoEngine: ([, body, ...args]) =>
                        `bbl::ir::data_value(bbl::upstream::${call.native}(${[body, ...args].join(", ")}))`,
                    value: true,
                    synchronous: true,
                },
            ],
        ),
    ),
};

/**
 * An optional physics option a bag spells at run time, as the generated
 * setters take it: a nullable number, or a nullable `{ x, y, z }` vector;
 * empty when absent.
 */
export function nullablePhysicsFieldCpp(
    field: SpelledField | undefined,
    shape: "number" | "vec3",
    what: string,
): string {
    // A value that may be absent at run time: the pin's `??` default there.
    if (field?.orAbsent)
        return field.orAbsent(
            (lanes) =>
                nullablePhysicsLaneCpp(
                    shape,
                    shape === "number"
                        ? lanes[0]
                        : `bbl::Vec3d{${lanes.join(", ")}}`,
                ),
            nullablePhysicsLaneCpp(shape, undefined),
            shape === "vec3" ? ["x", "y", "z"] : undefined,
        );
    if (!field || shape === "number")
        return nullablePhysicsLaneCpp(
            shape,
            field && spelledNumber(field, what),
        );
    return nullablePhysicsLaneCpp(shape, physicsVectorCpp(field, what));
}

/** A physics vector, `bbl::Vec3d`: an object literal's lanes, else those of an object the run holds. */
function physicsVectorCpp(field: SpelledField, what: string): string {
    return namedLanesCpp(field, ["x", "y", "z"], "bbl::Vec3d", what);
}

/**
 * An object's number lanes `names` as `type` (`bbl::Vec3d{x, y, z}`): an
 * object literal's fields, else those of an object the run holds.
 */
function namedLanesCpp(
    field: SpelledField,
    names: readonly string[],
    type: string,
    what: string,
): string {
    const components = names.map((lane) => field.field?.(lane));
    const lanes = components.every((component) => component !== undefined)
        ? components.map((component, index) =>
              spelledNumber(component, `${what}.${names[index]!}`),
          )
        : (field.numberFields?.(names) ??
          field.fail(`${what} is an { ${names.join(", ")} } object here.`));
    return `${type}{${lanes.join(", ")}}`;
}

/** A physics rotation's quaternion lanes (`{ x, y, z, w }`), as `bbl::Vec4d`. */
const QUATERNION_LANES = ["x", "y", "z", "w"] as const;

/** A physics rotation, `bbl::Vec4d`: an object literal's lanes, else those of an object the run holds. */
function physicsQuaternionCpp(field: SpelledField, what: string): string {
    return namedLanesCpp(field, QUATERNION_LANES, "bbl::Vec4d", what);
}

/** An optional physics rotation (`physicsQuaternionCpp`), `bbl::js::Nullable<bbl::Vec4d>`: absent where it is nullish. */
function nullablePhysicsQuaternionCpp(
    field: SpelledField | undefined,
    what: string,
): string {
    const none = "bbl::js::Nullable<bbl::Vec4d>{}";
    if (!field || field.isNull) return none;
    if (field.orAbsent)
        return field.orAbsent(
            (lanes) =>
                `bbl::js::Nullable<bbl::Vec4d>{bbl::Vec4d{${lanes.join(", ")}}}`,
            none,
            QUATERNION_LANES,
        );
    return `bbl::js::Nullable<bbl::Vec4d>{${physicsQuaternionCpp(field, what)}}`;
}

/** Why a heightfield whose options name anything but its ground mesh refuses. */
const PHYSICS_HEIGHTFIELD_REFUSAL =
    "Heightfields currently require a groundMesh square grid.";

/**
 * `setPhysicsBodyMassProperties`'s overrides, as the generated setter
 * receives them: each optional (an omitted one keeps the shape-derived
 * value), in the struct's order.
 */
const PHYSICS_MASS_PROPERTIES = {
    options: [
        ["centerOfMass", "vec3"],
        ["mass", "number"],
        ["inertia", "vec3"],
    ],
    refusal:
        "A physics mass property outside this prototype's reached slice (centerOfMass, mass, inertia). Inertia orientation requires its pinned frame projection.",
    cpp: (fields: readonly string[]): string =>
        `bbl::upstream::PhysicsMassPropertyOverrides{${fields.join(", ")}}`,
} as const;

/**
 * A physics shape's collision filter masks, by the pin's setter: the mask
 * the pin hands the back end as a uint32 (ToUint32).
 */
const PHYSICS_SHAPE_FILTER_MASKS = {
    setPhysicsShapeFilterMembershipMask:
        "bbl::upstream::set_physics_shape_filter_membership_mask",
    setPhysicsShapeFilterCollideMask:
        "bbl::upstream::set_physics_shape_filter_collide_mask",
} as const;

function physicsShapeFilterMaskCpp(
    name: keyof typeof PHYSICS_SHAPE_FILTER_MASKS,
    world: string,
    shape: string,
    mask: string,
): string {
    return `${PHYSICS_SHAPE_FILTER_MASKS[name]}(${world}, ${shape}, ${jsToUint32Call(mask)})`;
}

function physicsShapeFilterMaskOperation(
    name: keyof typeof PHYSICS_SHAPE_FILTER_MASKS,
): EngineOperation {
    return {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-shape"),
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([world, shape, mask]) =>
            physicsShapeFilterMaskCpp(
                name,
                world ?? "",
                shape ?? "",
                mask ?? "",
            ),
        synchronous: true,
    };
}

/** A field of a pinned physics event record: its name, what it holds, its C++ on the generated record. */
type PhysicsInfoField = readonly [
    string,
    "string" | "vec3" | "number" | "physics-body",
    (info: string) => string,
];

/**
 * The pinned `PhysicsCollisionInfo` a collision handler receives, field by
 * field: its name, what it holds, and its C++ on the generated record.
 */
const PHYSICS_COLLISION_INFO_FIELDS = [
    [
        "type",
        "string",
        (info: string) =>
            `std::string(bbl::upstream::physics_collision_type_name(${info}.type))`,
    ],
    ["point", "vec3", (info: string) => `${info}.point`],
    ["normal", "vec3", (info: string) => `${info}.normal`],
    ["impulse", "number", (info: string) => `${info}.impulse`],
    ["collider", "physics-body", (info: string) => `${info}.collider`],
    ["colliderIndex", "number", (info: string) => `${info}.collider_index`],
    [
        "collidedAgainst",
        "physics-body",
        (info: string) => `${info}.collided_against`,
    ],
    [
        "collidedAgainstIndex",
        "number",
        (info: string) => `${info}.collided_against_index`,
    ],
    ["distance", "number", (info: string) => `${info}.distance`],
] as const satisfies readonly PhysicsInfoField[];

/**
 * The record each pinned physics event stream hands its handler: its
 * generated type and its fields. A trigger's has its type alone (its
 * bodies are `onPhysicsTriggerBodies`', which is not reached); a
 * character controller's (`bbl::character`) holds its vectors by
 * reference.
 */
const PHYSICS_EVENT_INFO = {
    collision: {
        type: "bbl::upstream::PhysicsCollisionInfo",
        fields: PHYSICS_COLLISION_INFO_FIELDS,
    },
    trigger: {
        type: "bbl::upstream::PhysicsTriggerInfo",
        fields: [
            [
                "type",
                "string",
                (info: string) =>
                    `std::string(bbl::upstream::physics_trigger_type_name(${info}.type))`,
            ],
        ],
    },
    character: {
        type: "bbl::character::CharacterCollisionEvent",
        fields: [
            [
                "collider",
                "physics-body",
                (info: string) => `${info}.collider->value`,
            ],
            [
                "colliderIndex",
                "number",
                (info: string) => `${info}.colliderIndex`,
            ],
            ["impulse", "vec3", (info: string) => `(*${info}.impulse)`],
            [
                "impulsePosition",
                "vec3",
                (info: string) => `(*${info}.impulsePosition)`,
            ],
        ],
    },
} as const satisfies Record<
    string,
    { type: string; fields: readonly PhysicsInfoField[] }
>;

/**
 * A physics event record as the IR's program value
 * (`PHYSICS_EVENT_INFO`): an object of its fields, a vector an
 * `{ x, y, z }` object, a body its boxed handle.
 */
function physicsInfoValueCpp(
    fields: readonly PhysicsInfoField[],
    info: string,
): string {
    return siteRecordCpp(
        fields.map(([name]) => name),
        fields.map(([, kind, member]) => {
            const field = member(info);
            return kind === "vec3"
                ? siteRecordCpp(
                      ["x", "y", "z"],
                      ["x", "y", "z"].map(
                          (lane) => `bbl::ir::box(${field}.${lane})`,
                      ),
                  )
                : kind === "physics-body"
                  ? `bbl::ir::box_engine(${field})`
                  : `bbl::ir::box(${field})`;
        }),
    );
}

/**
 * `setEnvironmentRotation` and a visible textured environment skybox:
 * native rotates no such skybox, so each refuses where the other came
 * first in run order.
 */
export const ENVIRONMENT_ROTATION = {
    texturedSkyboxRefusal:
        "setEnvironmentRotation is currently lowered without a textured environment skybox; rotating one requires native skybox rotation support.",
    laterSkyboxRefusal:
        "Loading a visible environment skybox after setEnvironmentRotation requires native skybox rotation support.",
    laterHdrSkyboxRefusal:
        "Loading a visible HDR environment skybox after setEnvironmentRotation requires native skybox rotation support.",
} as const;

/** The features a body's debug geometry shown as a mesh reaches (`showPhysicsBodyCpp`). */
const PHYSICS_DEBUG_MESH_FEATURES: readonly Feature[] = [
    "physics:viewer",
    "mesh:from-data",
    "material:shader",
    "renderer:scene",
];

/**
 * A shadow generator's deformable-bounds registration, a flag its caster
 * fit reads where it fills a caster's bounds (the pin's bounds provider):
 * its feature and its native call.
 */
const DEFORMABLE_SHADOW_BOUNDS = {
    enableMorphTargetShadows: {
        feature: "shadow:morph-bounds",
        cpp: (engine: string, generator: string): string =>
            `bbl::enable_morph_target_shadows(${engine}, ${generator})`,
    },
    enableSkeletonShadows: {
        feature: "shadow:skeleton-bounds",
        cpp: (engine: string, generator: string): string =>
            `bbl::enable_skeleton_shadows(${engine}, ${generator})`,
    },
} as const satisfies Record<
    string,
    {
        readonly feature: Feature;
        readonly cpp: (engine: string, generator: string) => string;
    }
>;

/** The engine operation registering a shadow generator's deformable bounds (`DEFORMABLE_SHADOW_BOUNDS`). */
function deformableShadowBounds(
    name: keyof typeof DEFORMABLE_SHADOW_BOUNDS,
): EngineOperation {
    const bounds = DEFORMABLE_SHADOW_BOUNDS[name];
    return {
        ordered: true,
        features: [bounds.feature],
        parameters: [handle("shadow-generator")],
        required: 1,
        spell: (engine, [generator]) => bounds.cpp(engine, generator ?? ""),
        synchronous: true,
    };
}

/** The engine operations by pinned export name (`createSphere`). */
export const ENGINE_OPERATIONS = operations({
    /**
     * The engine the program opens is the window the entry creates
     * (`engineCreationCpp`): its canvas is the PAL surface, and `engine`
     * is that creation's spelling. Its options reach generation alone (the
     * engine reach's precision policy).
     */
    createEngine: {
        ordered: true,
        features: [],
        parameters: [{ kind: "surface" }, { kind: "absorbed" }],
        required: 1,
        spell: (engine) => engine,
        result: "engine",
        synchronous: true,
    },
    /**
     * The scene, configured where its default render task's choice or its
     * engine's samples are not the defaults (`sceneContextCreationCpp`):
     * the engine reach prepares its options.
     */
    createSceneContext: {
        ordered: true,
        features: [],
        parameters: [
            {
                kind: "bag",
                spell: (base) =>
                    base.handle === "engine" || base.handle === "surface"
                        ? base.cpp
                        : base.fail(
                              "createSceneContext takes an engine or a surface.",
                          ),
            },
            { kind: "prepared", anywhere: true },
        ],
        required: 1,
        spellNoEngine: ([engine]) => `bbl::create_scene_context(${engine})`,
        result: "scene",
        synchronous: true,
    },
    /** Whether the engine's backend measures GPU task timing. */
    isRenderTaskGpuTimingSupported: {
        features: ["backend:sdl", "engine:gpu-task-timing"],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) =>
            `bbl::ir::Value(${renderTaskGpuTimingSupportedCpp(gpuTaskTimingStateCpp(engine ?? ""))})`,
        value: true,
        synchronous: true,
    },
    /**
     * The latest GPU task timing snapshot, the pin's plain object
     * (`bbl::ir::render_task_gpu_timings`): one object per snapshot, as the
     * pin hands its published one at every read.
     */
    getRenderTaskGpuTimings: {
        features: ["backend:sdl", "engine:gpu-task-timing"],
        irHeader: "ir_gpu_task_timing.hpp",
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) =>
            `bbl::ir::render_task_gpu_timings(${gpuTaskTimingStateCpp(engine ?? "")})`,
        value: true,
        synchronous: true,
    },
    /** A retained render task's (the engine reach checks the task is one). */
    enableRenderTaskMeshRefresh: {
        features: RENDER_TASK_MESH_REFRESH.features,
        parameters: [handle("task")],
        required: 1,
        spell: (engine, [task]) =>
            RENDER_TASK_MESH_REFRESH.cpp(engine, task ?? ""),
        synchronous: true,
    },
    /** Its promise rejected with what the native call returns (`CSM_STATIC_CACHE`). */
    enableCsmStaticCache: {
        ordered: true,
        features: [CSM_STATIC_CACHE.feature],
        parameters: [
            handle("engine"),
            handle("shadow-generator"),
            {
                kind: "bag",
                spell: (bag) => {
                    const resolved = resolvedBagOptions(bag, (options) => {
                        for (const name of options.names ??
                            options.fail(
                                "its options are an object literal here.",
                            ))
                            if (
                                !CSM_STATIC_CACHE.options.some(
                                    (each) => each === name,
                                )
                            )
                                options.fail(CSM_STATIC_CACHE.optionsRefusal);
                        if (!options.field?.("refitAngle"))
                            options.fail(CSM_STATIC_CACHE.requiredRefusal);
                        return Object.fromEntries(
                            CSM_STATIC_CACHE.options.map((name) => {
                                const field = options.field?.(name);
                                return [
                                    name,
                                    CSM_STATIC_CACHE.optionCpp(
                                        name,
                                        field &&
                                            spelledNumber(field, `its ${name}`),
                                    ),
                                ];
                            }),
                        );
                    });
                    return CSM_STATIC_CACHE.options
                        .map((name) => resolved[name] ?? "")
                        .join(", ");
                },
            },
        ],
        required: 3,
        spellNoEngine: ([engine, generator, options]) =>
            `bbl::ir::promise_void([&]() { const auto rejection = ${CSM_STATIC_CACHE.cpp(engine ?? "", generator ?? "", [options ?? ""])}; return ${CSM_STATIC_CACHE.promiseCpp("rejection")}; }())`,
        value: true,
        synchronous: false,
    },
    /**
     * GPU task timing switched on or off: a promise of the next timing
     * snapshot, which an application realm's loop settles.
     */
    setRenderTaskGpuTimingEnabled: {
        features: ["backend:sdl", "engine:gpu-task-timing", "platform:workers"],
        irHeader: "ir_gpu_task_timing.hpp",
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                spell: (enabled) =>
                    enabled.boolean?.() ??
                    enabled.fail("GPU task timing's switch is a boolean here."),
            },
        ],
        required: 2,
        spellNoEngine: ([engine, enabled]) =>
            `bbl::ir::set_render_task_gpu_timing_enabled_value(${gpuTaskTimingStateCpp(engine ?? "")}, ${enabled})`,
        value: true,
        synchronous: false,
    },
    setGpuTimingEnabled: {
        features: ["backend:sdl", "engine:gpu-task-timing", "platform:workers"],
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                spell: (enabled) =>
                    enabled.boolean?.() ??
                    enabled.fail(
                        "GPU frame timing's switch is a boolean here.",
                    ),
            },
        ],
        required: 2,
        spellNoEngine: ([engine, enabled]) =>
            `bbl::set_gpu_timing_enabled(${gpuTaskTimingStateCpp(engine ?? "")}, ${enabled})`,
        synchronous: true,
    },
    measureRenderTaskOverdrawCost: {
        features: ["backend:sdl", "engine:gpu-task-timing"],
        irHeader: "ir_gpu_task_timing.hpp",
        parameters: [
            handle("engine"),
            handle("task"),
            {
                kind: "bag",
                boxesBag: true,
                spell: (options) => options.boxed?.() ?? options.cpp,
            },
        ],
        required: 2,
        spellNoEngine: ([engine, task, options]) =>
            `bbl::ir::measure_render_task_overdraw_cost(${engine ?? ""}, ${task ?? ""}${options ? `, ${options}` : ""})`,
        value: true,
        synchronous: false,
    },
    ...editGizmoOperations(),
    ...compositeGizmoOperations(),
    ...displayGizmoOperations(),
    ...audioEngineOperations(),
    createBoundingBoxGizmo: {
        ordered: true,
        features: BOUNDING_BOX_GIZMO.features,
        parameters: [
            handle("engine"),
            handle("utility-layer"),
            {
                kind: "bag",
                spell: (options) => {
                    const names = BOUNDING_BOX_GIZMO.options.map(
                        ({ name }) => name,
                    );
                    for (const name of options.names ?? [])
                        if (!names.some((member) => member === name))
                            options.fail(BOUNDING_BOX_GIZMO.optionsRefusal);
                    return gizmoOptionsFromBag(
                        BOUNDING_BOX_GIZMO.factory,
                        BOUNDING_BOX_GIZMO.options,
                        options,
                    ).join(", ");
                },
            },
        ],
        required: 2,
        spellNoEngine: ([engine, layer, options]) =>
            BOUNDING_BOX_GIZMO.cpp(engine ?? "", layer ?? "", [
                options ??
                    gizmoOptionsFromBag(
                        BOUNDING_BOX_GIZMO.factory,
                        BOUNDING_BOX_GIZMO.options,
                        undefined,
                    ).join(", "),
            ]),
        result: "bounding-box-gizmo",
        synchronous: true,
    },
    /** Its node a transform node. */
    attachBoundingBoxGizmoToNode: {
        ordered: true,
        features: [],
        parameters: [handle("bounding-box-gizmo"), handle("transform-node")],
        required: 2,
        spell: (engine, [gizmo, node]) =>
            BOUNDING_BOX_GIZMO.attachCpp(engine, gizmo ?? "", node ?? ""),
        synchronous: true,
    },
    /** A layer of gizmos over a scene, drawing into its targets as an overlay does. */
    createUtilityLayer: {
        ordered: true,
        features: [...OVERLAY_SCENE_FEATURES, ...UTILITY_LAYER_FEATURES],
        parameters: [
            handle("scene"),
            { kind: "bag", spell: overlayTargetsFromBag },
        ],
        required: 2,
        spellNoEngine: ([scene, targets]) =>
            utilityLayerCpp(scene ?? "", targets ?? ""),
        result: "utility-layer",
        synchronous: true,
    },
    registerUtilityLayer: {
        ordered: true,
        features: [],
        parameters: [handle("utility-layer")],
        required: 1,
        spell: (engine, [layer]) =>
            utilityLayerRegistrationCpp(engine, layer ?? ""),
        synchronous: true,
    },
    /** An overlay of a scene, drawing into the caller's targets (`overlayTargetsCpp`). */
    createOverlayScene: {
        ordered: true,
        features: OVERLAY_SCENE_FEATURES,
        parameters: [
            handle("scene"),
            { kind: "bag", spell: overlayTargetsFromBag },
        ],
        required: 2,
        spellNoEngine: ([base, targets]) =>
            `bbl::create_overlay_scene(${base}, ${targets})`,
        result: "scene",
        synchronous: true,
    },
    createArcRotateCamera: {
        ordered: true,
        features: ["camera:arc-rotate"],
        // JavaScript numbers upstream, doubles here: `Math.PI / 2` is not
        // its own float32 neighbour, and the difference reaches the view.
        parameters: [
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 4,
        spell: (engine, [alpha, beta, radius, target]) =>
            `bbl::create_arc_rotate_camera(${engine}, ${alpha}, ${beta}, ${radius}, ${target})`,
        result: "camera",
        synchronous: true,
    },
    attachControl: {
        features: [],
        parameters: [
            handle("camera"),
            { kind: "surface" },
            handle("scene"),
            {
                kind: "predicate-bag",
                members: CAMERA_DEFERRALS.map(({ name }) => name),
                eventMembers: CAMERA_DEFERRALS.filter(
                    ({ takesEvent }) => takesEvent,
                ).map(({ name }) => name),
                booleanMembers: ["keyboard"],
                refusal: CAMERA_DEFERRAL_REFUSAL,
                spell: (predicates, booleans) =>
                    cameraControlOptionsCpp(
                        CAMERA_DEFERRALS.map(({ takesEvent }, index) => {
                            const predicate = predicates[index];
                            return predicate && takesEvent && !predicate.event
                                ? pointerPredicateCpp(predicate.cpp)
                                : predicate?.cpp;
                        }),
                        booleans[0],
                    ),
            },
        ],
        required: 3,
        spell: (engine, [camera, , scene, options]) =>
            detachFunctionCpp(
                attachControlCpp(engine, camera ?? "", scene ?? "", options),
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    /** An additional surface over a canvas element of the page (`ADDITIONAL_SURFACE`). */
    createSurface: {
        ordered: true,
        features: [ADDITIONAL_SURFACE.feature],
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                spell: (canvas) =>
                    canvas.handle === "ui-element"
                        ? canvas.cpp
                        : canvas.fail(ADDITIONAL_SURFACE.canvasRefusal),
            },
        ],
        required: 2,
        spellNoEngine: ([engine, canvas]) =>
            ADDITIONAL_SURFACE.cpp(engine ?? "", canvas ?? ""),
        result: "surface",
        synchronous: true,
    },
    disposeSurface: {
        features: [],
        parameters: [handle("surface")],
        required: 1,
        spellNoEngine: ([surface]) => surfaceDisposalCpp(surface ?? ""),
        synchronous: true,
    },
    /**
     * Native frame loops refresh every surface's extent: the observer
     * installs nothing, its surface evaluated, its cancel a no-op.
     */
    enableSurfaceResizeObserver: {
        features: [],
        parameters: [
            {
                kind: "bag",
                spell: (surface) =>
                    surface.handle === "engine" || surface.handle === "surface"
                        ? surface.cpp
                        : surface.fail(
                              "enableSurfaceResizeObserver takes an engine or a surface.",
                          ),
            },
        ],
        required: 1,
        spellNoEngine: ([surface]) =>
            `(static_cast<void>(${surface}), ${detachFunctionCpp("bbl::js::Callback<void()>([]() {})")})`,
        value: true,
        detach: true,
        synchronous: true,
    },
    /** Its options (`locateFile`) name a browser concern and carry nothing (`NAVIGATION_CPP.plugin`). */
    createNavigationPluginAsync: {
        features: [NAVIGATION_FEATURE],
        parameters: [
            {
                kind: "bag",
                spell: (options) => {
                    for (const name of options.names ?? [])
                        if (name !== "locateFile")
                            options.fail(
                                "createNavigationPluginAsync's options name locateFile only.",
                            );
                    return "";
                },
            },
        ],
        required: 0,
        spellNoEngine: () => NAVIGATION_CPP.plugin(),
        result: "navigation",
        synchronous: true,
    },
    /** Its build arm the engine reach decides (`navMeshBuildArm`), in run order. */
    createNavMesh: {
        ordered: true,
        features: [],
        parameters: [
            handle("navigation"),
            {
                kind: "bag",
                handleListElement: "mesh",
                spell: (meshes) => {
                    const native = meshes.handleList?.("mesh");
                    if (native)
                        return `bbl::ir::engine_handles<${engineObjectCppType("mesh")}>(${native})`;
                    return `std::vector<${engineObjectCppType("mesh")}>{${(
                        meshes.elements?.() ??
                        meshes.fail(
                            "createNavMesh's meshes are an array literal or native mesh array here.",
                        )
                    )
                        .map((mesh) =>
                            mesh.handle === "mesh"
                                ? mesh.cpp
                                : mesh.fail(
                                      "createNavMesh builds over meshes.",
                                  ),
                        )
                        .join(", ")}}`;
                },
            },
            {
                kind: "bag",
                boxedFields: ["offMeshConnections"],
                spell: (options) => navMeshBuildParamsFromBag(options),
            },
        ],
        required: 3,
        spell: (engine, [plugin, meshes, parameters]) =>
            NAVIGATION_CPP.navMesh(
                engine,
                plugin ?? "",
                meshes ?? `std::vector<${engineObjectCppType("mesh")}>{}`,
                parameters ?? "",
            ),
        synchronous: true,
    },
    /** `createNavMeshFromSources(plugin, sources, params)`: merges CPU sources and builds the navmesh. */
    createNavMeshFromSources: {
        features: [NAVIGATION_FEATURE],
        parameters: [
            handle("navigation"),
            {
                kind: "bag",
                boxesBag: true,
                spell: (sources) => {
                    const boxed =
                        sources.boxed?.() ??
                        sources.fail(
                            "createNavMeshFromSources's sources are held as a value here.",
                        );
                    return `([](const bbl::ir::Value& v) -> std::vector<bbl::upstream::NavMeshSource> { std::vector<bbl::upstream::NavMeshSource> out; bbl::ir::PropertyCache cl, cp, ci; const auto len = static_cast<std::size_t>(bbl::ir::to_number(bbl::ir::get(v, "length", cl))); out.reserve(len); for (std::size_t i = 0; i < len; ++i) { const bbl::ir::Value item = bbl::ir::element(v, static_cast<double>(i)); out.push_back(bbl::upstream::NavMeshSource{bbl::ir::nav_numeric_view(bbl::ir::get(item, "positions", cp), "createNavMeshFromSources positions"), bbl::ir::nav_numeric_view(bbl::ir::get(item, "indices", ci), "createNavMeshFromSources indices")}); } return out; }(${boxed}))`;
                },
            },
            {
                kind: "bag",
                boxedFields: ["offMeshConnections"],
                spell: (options) => {
                    const params = navMeshBuildParamsFromBag(options, true);
                    const flag = options.field
                        ? optionCpp(
                              options.field("doNotReverseIndices"),
                              "boolean",
                              "false",
                              "doNotReverseIndices",
                          )
                        : options.names !== undefined
                          ? "false"
                          : `([](const bbl::ir::Value& v) -> bool { bbl::ir::PropertyCache c; const bbl::ir::Value f = bbl::ir::get(v, "doNotReverseIndices", c); const auto* b = f.get_if<bool>(); return b && *b; }(${options.boxed?.() ?? `bbl::ir::Value(${options.cpp})`}))`;
                    return `${params}, ${flag}`;
                },
            },
        ],
        required: 3,
        spellNoEngine: ([plugin, sources, paramsAndFlag]) =>
            NAVIGATION_CPP.navMeshFromSources(
                plugin ?? "",
                sources ?? "",
                paramsAndFlag ?? "",
            ),
        synchronous: true,
    },
    createDebugNavMeshGeometry: {
        features: [],
        parameters: [handle("navigation")],
        required: 1,
        spellNoEngine: ([plugin]) =>
            `bbl::ir::nav_debug_geometry_value(${NAVIGATION_CPP.debugGeometry(plugin ?? "")})`,
        value: true,
        synchronous: true,
    },
    raycast: {
        features: [],
        parameters: [
            handle("navigation"),
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([plugin, start, end]) =>
            `bbl::ir::nav_raycast_value(${NAVIGATION_CPP.raycast(plugin ?? "", start ?? "", end ?? "")})`,
        value: true,
        synchronous: true,
    },
    getClosestPoint: {
        features: [],
        parameters: [
            handle("navigation"),
            { kind: "vec3", precision: "double" },
        ],
        required: 2,
        spellNoEngine: ([plugin, position]) =>
            `bbl::ir::vec3_value(${NAVIGATION_CPP.closestPoint(plugin ?? "", position ?? "")})`,
        value: true,
        synchronous: true,
    },
    findClosestPointWithinInto: {
        features: [],
        parameters: [
            handle("navigation"),
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
            VEC3_OPERAND.out,
        ],
        required: 4,
        spellNoEngine: ([plugin, position, halfExtents, out]) =>
            `bbl::ir::Value(${NAVIGATION_CPP.closestPointWithinInto(
                plugin ?? "",
                position ?? "",
                halfExtents ?? "",
                out ?? "",
            )})`,
        value: true,
        synchronous: true,
    },
    navRayBlockedFast: {
        features: [],
        parameters: [
            handle("navigation"),
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([plugin, start, end]) =>
            `bbl::ir::Value(${NAVIGATION_CPP.rayBlockedFast(
                plugin ?? "",
                start ?? "",
                end ?? "",
            )})`,
        value: true,
        synchronous: true,
    },
    disposeNavigationPlugin: {
        features: [],
        parameters: [handle("navigation")],
        required: 1,
        spellNoEngine: ([plugin]) => NAVIGATION_CPP.disposePlugin(plugin ?? ""),
        synchronous: true,
    },
    createNavCrowd: {
        features: [NAVIGATION_CROWD_FEATURE],
        parameters: [
            handle("navigation"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([plugin, maxAgents, maxAgentRadius]) =>
            NAVIGATION_CPP.crowd(
                plugin ?? "",
                maxAgents ?? "",
                maxAgentRadius ?? "",
            ),
        result: "navigation-crowd",
        synchronous: true,
    },
    /** Its index, a number. */
    addAgent: {
        features: [],
        parameters: [
            handle("navigation-crowd"),
            { kind: "vec3", precision: "double" },
            { kind: "bag", spell: agentParamsFromBag },
        ],
        required: 3,
        spellNoEngine: ([crowd, position, parameters]) =>
            `bbl::ir::Value(static_cast<double>(${NAVIGATION_CPP.addAgent(crowd ?? "", position ?? "", parameters ?? "")}))`,
        value: true,
        synchronous: true,
    },
    getAgentPosition: {
        features: [],
        parameters: [
            handle("navigation-crowd"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spellNoEngine: ([crowd, index]) =>
            `bbl::ir::vec3_value(${NAVIGATION_CPP.agentPosition(crowd ?? "", index ?? "")})`,
        value: true,
        synchronous: true,
    },
    addVec3: pinnedVec3Row("addVec3"),
    subtractVec3: pinnedVec3Row("subtractVec3"),
    crossVec3: pinnedVec3Row("crossVec3"),
    scaleVec3: pinnedVec3Row("scaleVec3"),
    dotVec3: pinnedVec3Row("dotVec3"),
    lengthVec3: pinnedVec3Row("lengthVec3"),
    normalizeVec3: pinnedVec3Row("normalizeVec3"),
    addVec3ToRef: pinnedVec3ToRef("addVec3ToRef", [
        ["a", "vec3"],
        ["b", "vec3"],
        ["out", "out"],
    ]),
    subtractVec3ToRef: pinnedVec3ToRef("subtractVec3ToRef", [
        ["a", "vec3"],
        ["b", "vec3"],
        ["out", "out"],
    ]),
    crossVec3ToRef: pinnedVec3ToRef("crossVec3ToRef", [
        ["a", "vec3"],
        ["b", "vec3"],
        ["out", "out"],
    ]),
    scaleVec3ToRef: pinnedVec3ToRef("scaleVec3ToRef", [
        ["v", "vec3"],
        ["s", "number"],
        ["out", "out"],
    ]),
    lerpVec3ToRef: pinnedVec3ToRef("lerpVec3ToRef", [
        ["a", "vec3"],
        ["b", "vec3"],
        ["t", "number"],
        ["out", "out"],
    ]),
    /** Zero within `epsilon` (the pin's default), else each lane times the inverse length. */
    normalizeVec3ToRef: pinnedVec3ToRef(
        "normalizeVec3ToRef",
        [
            ["v", "vec3"],
            ["out", "out"],
            ["epsilon", "number"],
        ],
        {
            required: 2,
            pinnedDefaultParam: "epsilon",
        },
    ),
    shapeProximity: physicsShapeQueryRow("shapeProximity"),
    shapeCast: physicsShapeQueryRow("shapeCast"),
    /** Its result the pin's record (`bbl::ir::physics_raycast_value`); a query bag is not spelled. */
    physicsRaycast: {
        features: [],
        parameters: [
            handle("physics-world"),
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
            {
                kind: "bag",
                spell: (options) => {
                    if (
                        (options.names ?? []).some(
                            (name) =>
                                !(
                                    PHYSICS_RAYCAST.options as readonly string[]
                                ).includes(name),
                        )
                    )
                        return options.fail(PHYSICS_RAYCAST.optionRefusal);
                    const mask = (name: string): string | undefined => {
                        const field = options.field?.(name);
                        return field && spelledNumber(field, "A raycast mask");
                    };
                    const triggers = options.field?.("shouldHitTriggers");
                    return PHYSICS_RAYCAST.filter(
                        mask("membership"),
                        mask("collideWith"),
                        triggers && spelledBoolean(triggers, "A flag"),
                    );
                },
            },
        ],
        required: 3,
        spellNoEngine: ([world, from, to, filter]) =>
            `bbl::ir::physics_raycast_value(${PHYSICS_RAYCAST.cpp(world ?? "", from ?? "", to ?? "", filter)})`,
        value: true,
        synchronous: true,
    },
    agentGoto: {
        features: [],
        parameters: [
            handle("navigation-crowd"),
            { kind: "number", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([crowd, index, destination]) =>
            NAVIGATION_CPP.agentGoto(
                crowd ?? "",
                index ?? "",
                destination ?? "",
            ),
        synchronous: true,
    },
    updateNavCrowd: {
        features: [],
        parameters: [
            handle("navigation-crowd"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spellNoEngine: ([crowd, delta]) =>
            NAVIGATION_CPP.updateCrowd(crowd ?? "", delta ?? ""),
        synchronous: true,
    },
    /** The path's corners, a fresh array of `{ x, y, z }`. */
    computePath: {
        features: [],
        parameters: [
            handle("navigation"),
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([plugin, start, end]) =>
            `bbl::ir::vec3_list_value(${NAVIGATION_CPP.computePath(plugin ?? "", start ?? "", end ?? "")})`,
        value: true,
        synchronous: true,
    },
    addBoxObstacle: {
        features: [],
        parameters: [
            handle("navigation"),
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 4,
        spellNoEngine: ([plugin, position, halfExtents, angle]) =>
            NAVIGATION_CPP.addObstacle(
                "box",
                plugin ?? "",
                position ?? "",
                halfExtents ?? "",
                angle ?? "",
            ),
        result: "navigation-obstacle",
        synchronous: true,
    },
    addCylinderObstacle: {
        features: [],
        parameters: [
            handle("navigation"),
            { kind: "vec3", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 4,
        spellNoEngine: ([plugin, position, radius, height]) =>
            NAVIGATION_CPP.addObstacle(
                "cylinder",
                plugin ?? "",
                position ?? "",
                radius ?? "",
                height ?? "",
            ),
        result: "navigation-obstacle",
        synchronous: true,
    },
    removeObstacle: {
        features: [],
        parameters: [handle("navigation"), handle("navigation-obstacle")],
        required: 2,
        spellNoEngine: ([plugin, obstacle]) =>
            NAVIGATION_CPP.removeObstacle(plugin ?? "", obstacle ?? ""),
        synchronous: true,
    },
    updateNavMeshObstacles: {
        features: [],
        parameters: [handle("navigation")],
        required: 1,
        spellNoEngine: ([plugin]) =>
            NAVIGATION_CPP.updateObstacles(plugin ?? ""),
        synchronous: true,
    },
    /** Its path's points read at run time, each a three-lane record (`TUBE`). */
    createTube: {
        features: TUBE.features,
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                boxedFields: ["path"],
                spell: (options) => {
                    for (const name of options.names ?? [])
                        if (!TUBE.options.some((option) => option === name))
                            options.fail(TUBE.optionsRefusal);
                    const [path, radius, tessellation] = TUBE.options.map(
                        (name) =>
                            options.field?.(name) ??
                            options.fail(TUBE.requiredRefusal),
                    );
                    const points = vec3PathFromField(
                        path ?? options.fail(TUBE.requiredRefusal),
                        "createTube's path",
                    );
                    const number = (value: SpelledField | undefined): string =>
                        value?.number?.() ??
                        options.fail(
                            "createTube's radius and tessellation are numbers here.",
                        );
                    return [points, number(radius), number(tessellation)].join(
                        ", ",
                    );
                },
            },
        ],
        required: 2,
        spellNoEngine: ([engine, options]) =>
            TUBE.cpp(engine ?? "", options ?? ""),
        result: "mesh",
        sceneMesh: "from-data",
        sceneMeshStreams: {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        },
        synchronous: true,
    },
    ...Object.fromEntries(
        GIZMO_POINTER_QUERIES.map((query): [string, EngineOperation] => [
            query,
            {
                features: [],
                parameters: [POINTER_CANVAS],
                required: 1,
                spell: (engine, [canvas]) =>
                    `bbl::ir::Value(${gizmoPointerStateCpp(`bbl::ir::pointer_dispatcher(${engine}, ${canvas ?? ""})`, query)})`,
                value: true,
                synchronous: true,
            },
        ]),
    ),
    /** A realm-owned engine's explicit size (`ENGINE_SIZE_REFUSAL` another). */
    setEngineSize: {
        features: [],
        parameters: [
            handle("engine"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([engine, width, height]) =>
            `bbl::set_engine_size(${engine ?? ""}, ${width ?? ""}, ${height ?? ""})`,
        synchronous: true,
    },
    /** Its canvas the page's or a canvas proxy object (`bbl::ir::pointer_dispatcher`). */
    registerPointerDrag: {
        features: ["gizmo:pointer-drag", "picking:gpu"],
        parameters: [
            handle("utility-layer"),
            POINTER_CANVAS,
            handle("pointer-drag"),
        ],
        required: 3,
        spell: (engine, [layer, canvas, drag]) =>
            detachFunctionCpp(
                `bbl::register_pointer_drag(bbl::ir::registered_pointer_dispatcher(${engine}, ${canvas ?? ""}, ${layer ?? ""}), ${drag ?? ""})`,
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    /** Its camera a geospatial one, which the engine reach checks. */
    attachGeospatialControls: {
        features: ["camera:geospatial-controls"],
        parameters: [
            handle("camera"),
            { kind: "surface" },
            handle("scene"),
            {
                kind: "typed-bag",
                struct: "bbl::GeospatialControlOptions",
                nullable: true,
                fields: [
                    { ts: "zoomToCursor", cpp: "zoom_to_cursor", kind: "bool" },
                    {
                        ts: "checkCollisions",
                        cpp: "check_collisions",
                        kind: "bool",
                    },
                    {
                        ts: "doubleTapAnimationDurationMs",
                        cpp: "double_tap_animation_duration_ms",
                        kind: "number",
                    },
                    {
                        ts: "doubleTapEasingFunction",
                        cpp: "double_tap_easing_function",
                        kind: {
                            kind: "custom",
                            assign: (value, target) =>
                                `${target} = bbl::ir::easing_callback(${value});`,
                        },
                    },
                ],
            },
        ],
        required: 3,
        spell: (engine, [camera, , scene, options]) =>
            detachFunctionCpp(
                GEOSPATIAL_CAMERA.attachControls(
                    engine,
                    camera ?? "",
                    scene ?? "",
                    options,
                ),
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    /**
     * Its camera a geospatial one, which the engine reach checks: the promise
     * of the flight's end, the target's record copied where it starts.
     */
    flyGeospatialCameraToAsync: {
        features: ["camera:geospatial-fly"],
        parameters: [
            handle("camera"),
            handle("scene"),
            {
                kind: "typed-bag",
                struct: "bbl::GeospatialFlyOptions",
                nonNull: true,
                fields: [
                    { ts: "yaw", cpp: "yaw", kind: "number" },
                    { ts: "pitch", cpp: "pitch", kind: "number" },
                    { ts: "radius", cpp: "radius", kind: "number" },
                    {
                        ts: "center",
                        cpp: "center",
                        kind: {
                            kind: "custom",
                            assign: (value, target) =>
                                `${target} = bbl::js::make_gc_shared<bbl::Vec3d>(bbl::ir::vec3_point<bbl::Vec3d>(${value}));`,
                        },
                    },
                    { ts: "durationMs", cpp: "duration_ms", kind: "number" },
                    {
                        ts: "centerHopScale",
                        cpp: "center_hop_scale",
                        kind: "number",
                    },
                    {
                        ts: "ease",
                        cpp: "ease",
                        kind: {
                            kind: "custom",
                            assign: (value, target) =>
                                `${target} = bbl::ir::easing_callback(${value});`,
                        },
                    },
                ],
            },
        ],
        required: 3,
        spell: (engine, [camera, scene, options]) =>
            `bbl::ir::promise_void(bbl::fly_geospatial_camera_to_async(${engine}, ${camera}, ${scene}, ${options}))`,
        value: true,
        synchronous: false,
    },
    createGpuPicker: {
        features: [GPU_PICKING.feature],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) => GPU_PICKING.create(scene ?? ""),
        result: "gpu-picker",
        synchronous: true,
    },
    /** `pickAsync(picker, x, y, options?)`: forwards `filter`, `ignore`, and composed `discard`. */
    pickAsync: {
        features: [],
        parameters: [
            handle("gpu-picker"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "bag", boxesBag: true, spell: (bag) => bag.cpp },
        ],
        required: 3,
        spell: (engine, [picker, x, y, options]) =>
            options !== undefined
                ? `bbl::ir::gpu_pick_with_options(${engine}, ${picker ?? ""}, ${x ?? ""}, ${y ?? ""}, ${options})`
                : GPU_PICKING.pick(engine, picker ?? "", x ?? "", y ?? ""),
        result: "picking-info",
        synchronous: true,
    },
    enableDetailedPicking: {
        features: GPU_PICKING.detailedFeatures,
        parameters: [handle("gpu-picker")],
        required: 1,
        spell: (engine, [picker]) =>
            GPU_PICKING.enableDetailed(engine, picker ?? ""),
        synchronous: true,
    },
    /** A plain value: the normal's lanes, or null (`bbl::ir::nullable_tuple`). */
    getPickedNormal: {
        features: GPU_PICKING.detailedFeatures,
        parameters: [
            handle("picking-info"),
            {
                kind: "bag",
                spell: (world) =>
                    world.boolean?.() ??
                    world.fail(
                        "getPickedNormal's world flag is a boolean here.",
                    ),
            },
        ],
        required: 1,
        spellNoEngine: ([info, world]) =>
            `bbl::ir::nullable_tuple(${GPU_PICKING.normal(info ?? "", world ?? "false")})`,
        value: true,
        synchronous: true,
    },
    /** The family generation knows or checks at run time, the engine reach's answer. */
    isPbrMaterial: PREPARED_MATERIAL_PREDICATE,
    isStandardMaterial: PREPARED_MATERIAL_PREDICATE,
    isShaderMaterial: PREPARED_MATERIAL_PREDICATE,
    isNodeMaterial: PREPARED_MATERIAL_PREDICATE,
    resizeMeshGeometry: meshGeometryResize(false),
    resizeSharedMeshGeometry: meshGeometryResize(true),
    eulerXYZToQuatTuple: quaternionTupleOperation(false),
    quatToEulerXYZTuple: quaternionTupleOperation(true),
    /** A plain value: the normalized triple's lanes (`bbl::ir::tuple_value`). */
    normalizeVec3TupleOrUp: {
        features: [NORMALIZE_VEC3.feature],
        parameters: Array.from({ length: 4 }, (): EngineArgument => ({
            kind: "number",
            precision: "double",
        })),
        required: 3,
        spellNoEngine: (lanes) =>
            `bbl::ir::tuple_value(${NORMALIZE_VEC3.tuple(lanes.filter((lane) => lane !== undefined))})`,
        value: true,
        synchronous: true,
    },
    disposePicker: {
        features: [],
        parameters: [handle("gpu-picker")],
        required: 1,
        spell: (engine, [picker]) => GPU_PICKING.dispose(engine, picker ?? ""),
        synchronous: true,
    },
    createGeospatialCamera: {
        ordered: true,
        features: [GEOSPATIAL_CAMERA.feature],
        parameters: [
            {
                kind: "bag",
                spell: (options) => {
                    const radius = options.field?.("planetRadius");
                    return (
                        radius?.number?.() ??
                        options.fail(
                            "createGeospatialCamera requires a planetRadius.",
                        )
                    );
                },
            },
        ],
        required: 1,
        spell: (engine, [planetRadius]) =>
            GEOSPATIAL_CAMERA.create(engine, planetRadius ?? ""),
        result: "camera",
        synchronous: true,
    },
    /** Its camera a geospatial one, which the engine reach checks. */
    setGeospatialOrientation: {
        features: [GEOSPATIAL_CAMERA.feature],
        parameters: [
            handle("camera"),
            {
                kind: "bag",
                spell: (orientation) => {
                    const number = (name: string): string | undefined => {
                        const field = orientation.field?.(name);
                        return field && spelledNumber(field, name);
                    };
                    const center = orientation.field?.("center");
                    const lanes =
                        center &&
                        (center.numberFields?.(["x", "y", "z"]) ??
                            center.fail(
                                "center is an { x, y, z } record here.",
                            ));
                    return GEOSPATIAL_CAMERA.orientationDelta({
                        yaw: number("yaw"),
                        pitch: number("pitch"),
                        radius: number("radius"),
                        center: lanes && `bbl::Vec3d{${lanes.join(", ")}}`,
                    });
                },
            },
        ],
        required: 2,
        spell: (engine, [camera, delta]) =>
            GEOSPATIAL_CAMERA.orientation(engine, camera ?? "", delta ?? ""),
        synchronous: true,
    },
    /**
     * The physics engine module a scene loads (`await HavokPhysics(...)`)
     * carries nothing: a native build reaches its solver through the PAL.
     */
    createHavokWorld: {
        features: ["physics:world"],
        parameters: [
            handle("scene"),
            { kind: "absorbed" },
            { kind: "vec3", precision: "double" },
        ],
        required: 2,
        spellNoEngine: ([scene, , gravity]) =>
            havokWorldCpp(scene ?? "", gravity),
        result: "physics-world",
        synchronous: true,
    },
    disposeScene: {
        features: ["scene:disposal"],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) => SCENE_REGISTRATION.disposeCpp(scene ?? ""),
        synchronous: true,
    },
    /** The engine's own disposal (`ENGINE_DISPOSAL`). */
    disposeEngine: {
        features: [ENGINE_DISPOSAL.feature],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) => ENGINE_DISPOSAL.cpp(engine ?? ""),
        synchronous: true,
    },
    /** The pin's own end of the render loop: a flag the frame conductor reads. */
    stopEngine: {
        features: [],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) => `bbl::stop_engine(${engine})`,
        synchronous: true,
    },
    /** Its handler takes each `PhysicsCollisionInfo` (`PHYSICS_EVENT_INFO`). */
    onPhysicsCollision: {
        features: [],
        parameters: [
            handle("physics-world"),
            {
                kind: "event-callback",
                event: PHYSICS_EVENT_INFO.collision.type,
                value: (record) =>
                    physicsInfoValueCpp(
                        PHYSICS_EVENT_INFO.collision.fields,
                        record,
                    ),
            },
        ],
        required: 2,
        spellNoEngine: ([world, callback]) =>
            `bbl::upstream::on_physics_collision(${world}, ${callback})`,
        synchronous: true,
    },
    /**
     * Its handler takes each `PhysicsTriggerInfo` (`PHYSICS_EVENT_INFO`);
     * its result is the pin's disposer.
     */
    onPhysicsTrigger: {
        features: ["physics:trigger"],
        parameters: [
            handle("physics-world"),
            {
                kind: "event-callback",
                event: PHYSICS_EVENT_INFO.trigger.type,
                value: (record) =>
                    physicsInfoValueCpp(
                        PHYSICS_EVENT_INFO.trigger.fields,
                        record,
                    ),
            },
        ],
        required: 2,
        spellNoEngine: ([world, callback]) =>
            detachFunctionCpp(
                `bbl::upstream::on_physics_trigger(${world}, ${callback})`,
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    onPhysicsAfterStep: {
        features: [],
        parameters: [handle("physics-world"), { kind: "frame-callback" }],
        required: 2,
        spellNoEngine: ([world, callback]) =>
            `bbl::upstream::on_physics_after_step(${world}, ${callback})`,
        synchronous: true,
    },
    /**
     * Its shape type, by name, and its options, spelled at run time, are
     * the engine reach's to prepare: the IR's call whole (`PreparedCall`).
     */
    createPhysicsAggregate: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("mesh"),
            { kind: "prepared", anywhere: true },
            { kind: "prepared", anywhere: true },
        ],
        required: 4,
        spellNoEngine: ([world, mesh, shape, options]) =>
            `bbl::upstream::create_physics_aggregate(${world}, ${mesh}, ${physicsShapeTypeCpp(shape ?? "")}, ${options})`,
        result: "physics-aggregate",
        synchronous: true,
    },
    /**
     * The node-particle family's frozen path: generation builds and steps
     * each set (`reachedNodeParticles`), and the bake draws it; what
     * generation consumes spells nothing (the engine reach erases it).
     */
    parseNodeParticleSource: generationStep(1),
    /** The parsed graph marked for the pin's own normalizer, which the bake runs where the scene ran it. */
    normalizeNodeParticleGraph: generationStep(1),
    /**
     * Prepared VAT payloads the program builds, each record copied into
     * the native payload at run time (`bbl::ir::vat_bakes`); the engine
     * reach proves no record carries bone captures.
     */
    createVatBakeResults: {
        features: ["mesh:vat", "mesh:vat-prepared"],
        irHeader: "ir_vat.hpp",
        parameters: [handle("engine"), { kind: "absorbed" }],
        required: 2,
        spellNoEngine: () => "",
        value: true,
        synchronous: true,
    },
    /**
     * A native set's emitter provider (the engine reach's): its function
     * value, which the build it is passed to samples
     * (`SpelledField.typedArrayProvider`); its options are the build's.
     */
    withNodeParticleEmitterProvider: {
        features: ["particle:node"],
        irHeader: "ir_node_particles.hpp",
        parameters: [{ kind: "absorbed" }, { kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        value: true,
        synchronous: true,
    },
    buildNodeParticleSet: generationStep(4, 3),
    buildNodeParticleSetWithBlendModes: generationStep(4, 3),
    buildNodeParticleSetWithFlowMaps: generationStep(4, 3),
    buildNodeParticleSetWithNoiseTextures: generationStep(4, 3),
    enableNodeParticleBlendModes: generationStep(1),
    startParticleSystem: generationStep(1),
    stopParticleSystem: generationStep(1),
    animateParticleSystem: generationStep(2),
    /**
     * The splat containers' loaders, as `loadSplat`: the cloud's asset the
     * reach registers and prepares, the native entry point and feature
     * the container's row names (`SPLAT_CONTAINERS`).
     */
    loadSPZ: splatContainerLoad("loadSPZ"),
    loadSOG: splatContainerLoad("loadSOG"),
    /**
     * The text family's static path: generation loads the font and shapes
     * each default text data (`recordTextData`), which native creates by
     * its row (`textDataCreationCpp`); a renderable and its attachment the
     * reach spells whole.
     */
    loadFont: generationStep(1),
    createCsgFromMesh: csgStep("mesh:csg", 2, 1),
    csgUnion: csgStep("mesh:csg", 2),
    csgSubtract: csgStep("mesh:csg", 2),
    csgIntersect: csgStep("mesh:csg", 2),
    createMeshFromCsg: csgOutput(CSG_OUTPUT_FEATURES, false),
    initializeCsg2Async: csgStep("mesh:csg2", 0),
    createCsg2FromMesh: csgStep("mesh:csg2", 2, 1),
    csg2Subtract: csgStep("mesh:csg2", 2),
    csg2Intersect: csgStep("mesh:csg2", 2),
    csg2Add: csgStep("mesh:csg2", 2),
    disposeCsg2: csgStep("mesh:csg2", 1),
    createMeshFromCsg2: csgOutput(CSG2_OUTPUT_FEATURES, false),
    createMeshesFromCsg2: csgOutput(CSG2_OUTPUT_FEATURES, true),
    createDefaultTextData: {
        features: ["text:data"],
        parameters: Array.from({ length: 5 }, (): EngineArgument => ({
            kind: "absorbed",
        })),
        required: 3,
        spellNoEngine: () => "",
        result: "text-data",
        synchronous: true,
    },
    createTextRenderable: {
        features: ["text:data", "text:renderable", "renderer:scene"],
        parameters: [handle("text-data"), { kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        result: "text-renderable",
        synchronous: true,
    },
    addTextRenderableToScene: {
        features: ["text:data", "text:renderable", "renderer:scene"],
        parameters: [handle("scene"), handle("text-renderable")],
        required: 2,
        spellNoEngine: ([scene, renderable]) =>
            `bbl::add_text_renderable_to_scene(${scene}, ${renderable})`,
        synchronous: true,
    },
    /**
     * Before the engine's start, nothing: the start builds each renderable
     * from the final records, so a pre-start rebuild observes them without
     * work of its own (the engine reach prepares `undefined`); after it,
     * not reached yet. Its options are `REBUILD_MATERIAL_OPTIONS`.
     */
    rebuildMaterial: {
        features: [],
        parameters: [
            handle("scene"),
            handle("material"),
            { kind: "bag", spell: () => "" },
        ],
        required: 2,
        spellNoEngine: () => "",
        value: true,
        synchronous: true,
    },
    /** The standalone text renderer's layer over a text data (`textLayerOptionsCpp`). */
    createTextLayer: {
        features: ["text:data", "renderer:text"],
        parameters: [
            handle("text-data"),
            { kind: "bag", spell: textLayerOptionsCpp },
        ],
        required: 1,
        spellNoEngine: ([data, options]) =>
            `bbl::create_text_layer(${data}, ${options ?? "std::nullopt"})`,
        result: "text-layer",
        synchronous: true,
    },
    /** A renderer of text layers over the engine's text surface (`textRendererOptionsCpp`). */
    createTextRenderer: {
        features: ["renderer:text"],
        parameters: [
            handle("engine"),
            { kind: "bag", spell: textRendererOptionsCpp },
        ],
        required: 2,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_text_renderer(bbl::text_surface(${engine}), ${options})`,
        result: "text-renderer",
        synchronous: true,
    },
    registerTextRenderer: {
        features: ["renderer:text"],
        parameters: [handle("text-renderer")],
        required: 1,
        spellNoEngine: ([renderer]) =>
            `bbl::register_text_renderer(${renderer})`,
        synchronous: true,
    },
    /**
     * A text data's run edit (`textDataUpdateCpp`): the engine reach makes
     * every text data live (`promoteLiveTextData`).
     */
    updateTextData: {
        features: ["text:layout"],
        parameters: [
            handle("text-data"),
            { kind: "bag", boxesBag: true, spell: textDataUpdateCpp },
        ],
        required: 2,
        spellNoEngine: ([data, update]) =>
            `bbl::update_text_data(${data}, ${update})`,
        synchronous: true,
    },
    /**
     * The pin's lazy weight setter, as the program's function value
     * (`textWeightSetterValueCpp`): the native one is ready when it
     * returns, so its promise settles at once. The engine reach makes
     * every text data live.
     */
    loadFontWeightOffset: {
        features: ["text:layout", "text:weight"],
        parameters: [],
        required: 0,
        spellNoEngine: () => textWeightSetterValueCpp(),
        value: true,
        synchronous: true,
    },

    /** A set's registration, its request the reach's (`particleRegistrationCpp`). */
    registerNodeParticleSet: {
        features: [...PARTICLE_REGISTRATION_FEATURES],
        parameters: [
            handle("scene"),
            { kind: "absorbed" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** A frozen system's billboard, its set and system the reach's (`particleBillboardCpp`). */
    createParticleBillboard: {
        features: ["sprite:billboard", "particle:node"],
        parameters: [{ kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        result: "billboard-system",
        synchronous: true,
    },
    /** Its system the reach's (`particleBillboardSyncCpp`). */
    syncParticleBillboard: {
        features: [],
        parameters: [{ kind: "absorbed" }, handle("billboard-system")],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** A Standard material's no-color view: a material slot of its own. */
    createStandardNoColorMaterialView: {
        features: ["material:no-color-view", "renderer:scene"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::create_standard_no_color_material_view(${engine}, ${material})`,
        result: "material",
        synchronous: true,
    },
    /** A scene-code PBR material's no-color view: a copy of its record (`recordScenePbrNoColorView`). */
    createPbrNoColorMaterialView: {
        features: ["material:no-color-view", "renderer:scene"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::create_pbr_no_color_material_view(${engine}, ${material})`,
        result: "material",
        synchronous: true,
    },
    /** A Shader material's no-color view (`create_shader_no_color_material_view`). */
    createShaderNoColorMaterialView: {
        features: [
            "material:no-color-view",
            "material:shader",
            "renderer:scene",
        ],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::create_shader_no_color_material_view(${engine}, ${material})`,
        result: "material",
        synchronous: true,
    },
    /** `createMaterialView(source, { features: 0 })` over a ShaderMaterial (`create_shader_material_view`). */
    createMaterialView: {
        features: ["material:shader-view", "material:shader", "renderer:scene"],
        parameters: [
            handle("material"),
            {
                kind: "bag",
                spell: (renderFeatures) => {
                    const features = renderFeatures.field?.("features");
                    const features2 = renderFeatures.field?.("features2");
                    if (
                        !features ||
                        Number(features.number?.()) !== 0 ||
                        (features2 !== undefined &&
                            Number(features2.number?.()) !== 0)
                    )
                        return renderFeatures.fail(
                            "createMaterialView currently lowers `{ features: 0 }` over a ShaderMaterial.",
                        );
                    return "";
                },
            },
        ],
        required: 2,
        spell: (engine, [source]) =>
            `bbl::create_shader_material_view(${engine}, ${source ?? ""})`,
        result: "material",
        synchronous: true,
    },
    /** `enableMaterialTracking(material)`: subscribes the material to per-frame observable color tracking. */
    enableMaterialTracking: {
        features: ["material:ubo-dirty", "renderer:scene"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `(bbl::enable_material_tracking(${engine}, ${material ?? ""}), bbl::ir::promise_resolve())`,
        value: true,
        synchronous: true,
    },
    /** `captureScreenshot(surface)`: resolves on the next rendered frame with `{ width, height, data }`. */
    captureScreenshot: {
        features: ["engine:screenshot", "renderer:scene", "platform:workers"],
        irHeader: "ir_screenshot.hpp",
        parameters: [
            {
                kind: "bag",
                spell: (surface) =>
                    surface.handle === "engine"
                        ? surface.cpp
                        : surface.fail(
                              "captureScreenshot currently captures the primary engine surface here.",
                          ),
            },
        ],
        required: 1,
        spellNoEngine: ([engine]) =>
            `bbl::ir::capture_screenshot(${engine ?? ""})`,
        value: true,
        synchronous: false,
    },
    /** A line material of the permutation its flags settle (`lineMaterialCreationCpp`). */
    createLineMaterial: {
        features: ["mesh:lines", "material:shader", "renderer:scene"],
        parameters: [{ kind: "absorbed" }],
        required: 0,
        spellNoEngine: () => "",
        result: "material",
        synchronous: true,
    },
    /** Its rows, which generation knows, are the engine reach's (`lineSystemUpdateCpp`). */
    updateLineSystem: {
        features: [
            "mesh:lines",
            "mesh:update-attributes",
            "material:shader",
            "renderer:scene",
        ],
        parameters: [
            handle("engine"),
            handle("mesh"),
            // Rows generation knows, or the run's own: nothing per call.
            { kind: "prepared", anywhere: true },
        ],
        required: 3,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /**
     * A line system: its polylines flattened by the generated flatten into a
     * mesh made from data, drawn by the line variant its flags settle; the
     * engine reach spells it whole (`lineSystemCreationCpp`).
     */
    createLineSystem: {
        features: [
            "mesh:lines",
            "material:shader",
            "renderer:scene",
            "mesh:from-data",
        ],
        parameters: [handle("engine"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: ([, creation]) => creation ?? "",
        result: "mesh",
        synchronous: true,
    },
    /** The pin's one polyline through `createLineSystem`, spelled as it is. */
    createLines: {
        features: [
            "mesh:lines",
            "material:shader",
            "renderer:scene",
            "mesh:from-data",
        ],
        parameters: [handle("engine"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: ([, creation]) => creation ?? "",
        result: "mesh",
        synchronous: true,
    },
    /**
     * The pin's grid, a ShaderMaterial generation folds from its options
     * (`reachFoldedGridMaterial`): the engine reach spells its creation
     * and its uniform writes whole (`gridUniformWritesCpp`).
     */
    createGridMaterial: {
        features: ["material:shader", "renderer:scene"],
        parameters: [{ kind: "prepared" }],
        required: 0,
        spellNoEngine: ([creation]) => creation ?? "",
        result: "material",
        synchronous: true,
    },
    /**
     * The pin's linear-depth ShaderMaterial, its program folded from the
     * plane pair generation knows (`linearDepthPlanes`): the engine reach
     * spells its creation whole.
     */
    createLinearDepthMaterial: {
        features: ["material:shader", "renderer:scene"],
        parameters: [{ kind: "prepared" }],
        required: 0,
        spellNoEngine: ([creation]) => creation ?? "",
        result: "material",
        synchronous: true,
    },
    /**
     * An image skybox: its six faces from a base URL and an extension
     * (`imageSkyboxFacesCpp`, the engine reach's to prepare, the extension
     * with them), its size the pin's 100 where omitted.
     */
    loadSkybox: {
        features: ["background:image-skybox"],
        parameters: [
            handle("scene"),
            { kind: "prepared" },
            { kind: "absorbed" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([scene, faces, , size]) =>
            `bbl::load_image_skybox(${scene}, ${faces}, ${size ?? "100.0"})`,
        synchronous: true,
    },
    /**
     * A glTF container's material variant, which generation folds to one
     * selection for the whole run (`selectGltfVariant`): the engine reach
     * erases the call, which spells nothing.
     */
    selectVariant: {
        features: ["loader:gltf-variants"],
        parameters: [handle("asset"), { kind: "absorbed" }],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /**
     * The two renderables `loadEnvironment`'s deferred builder can push,
     * reached without it (src/material/pbr/background-dds-environment.ts);
     * its options are the engine reach's to prepare
     * (`ddsEnvironmentBackgroundOptionsCpp`).
     */
    addDdsEnvironmentBackground: {
        features: [
            "background:dds-environment",
            "background:ground",
            "background:skybox",
        ],
        parameters: [handle("scene"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: ([scene, options]) =>
            `bbl::add_dds_environment_background(${scene}, ${options})`,
        synchronous: true,
    },
    /**
     * A scene's frame graph, which a native scene copy carries (its task
     * list included); the engine reach spells its transmission store whole
     * (`FRAME_GRAPH_TRANSMISSION`).
     */
    getFrameGraph: {
        features: [],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) => scene ?? "",
        result: "frame-graph",
        synchronous: true,
    },
    setLightIntensity: lightParameterSet(false),
    setLightDiffuseColor: lightParameterSet(true),
    /** A task of the kinds its record lowers (`FRAME_GRAPH_TASK_BUILD`); the engine reach checks the task's kind. */
    buildFrameGraphTask: {
        features: [FRAME_GRAPH_TASK_BUILD.feature],
        parameters: [handle("frame-graph"), handle("task")],
        required: 2,
        spellNoEngine: ([graph, task]) =>
            FRAME_GRAPH_TASK_BUILD.cpp(graph ?? "", task ?? ""),
        synchronous: true,
    },
    /**
     * A render task's own scene-colour grab, its options a bag
     * (`RENDER_TASK_TRANSMISSION`); the engine reach checks the raw mode
     * and reaches the multisampled arms a target not proven single-sample
     * takes.
     */
    enableRenderTaskTransmission: {
        features: RENDER_TASK_TRANSMISSION.features,
        parameters: [
            handle("task"),
            handle("engine"),
            {
                kind: "bag",
                spell: (options) => {
                    const spelled = (
                        name: string,
                        form: "number" | "boolean",
                    ): string | undefined => {
                        const field = options.field?.(name);
                        return (
                            field &&
                            (field[form]?.() ??
                                options.fail(
                                    `Render-task transmission's ${name} is a ${form} here.`,
                                ))
                        );
                    };
                    return RENDER_TASK_TRANSMISSION.optionsCpp({
                        copyCount: spelled("copyCount", "number"),
                        generateMipmaps: spelled("generateMipmaps", "boolean"),
                        mipLevelCount: spelled("mipLevelCount", "number"),
                        grabDepth: spelled("grabDepth", "boolean"),
                    });
                },
            },
        ],
        required: 2,
        spellNoEngine: ([task, engine, options]) =>
            RENDER_TASK_TRANSMISSION.cpp(
                engine ?? "",
                task ?? "",
                options ?? RENDER_TASK_TRANSMISSION.optionsCpp({}),
            ),
        result: "transmission-grab",
        synchronous: true,
    },
    /**
     * The opt-in that reaches the pin's winding resolution through a
     * dynamic import, awaited upstream because that import is: the awaited
     * value is void.
     */
    enableMirroredMeshes: {
        features: ["mesh:mirrored"],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) => `bbl::enable_mirrored_meshes(${scene})`,
        synchronous: true,
    },
    /**
     * A mesh's thin-instance pool: its matrices either typed view the pin
     * retains unchanged, and their count; the pool is generation's record
     * (`recordThinInstanceMesh`).
     */
    setThinInstances: {
        features: ["mesh:thin-instances"],
        parameters: [
            handle("mesh"),
            {
                kind: "bag",
                typedArrayElements: ["f32", "f64"],
                spell: (matrices) =>
                    `bbl::ir::typed_array_of<float, double>(${matrices.cpp}, "setThinInstances")`,
            },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spell: (engine, [mesh, matrices, count]) =>
            `bbl::set_thin_instances(${engine}, ${mesh}, ${matrices}, ${count})`,
        synchronous: true,
    },
    /** A clustered light container (`CLUSTERED_LIGHTS`); the engine reach keeps its state. */
    createClusteredLightContainer: {
        features: [],
        parameters: [
            {
                kind: "bag",
                spell: (options) =>
                    clusteredOptionsFromBag(
                        CLUSTERED_LIGHTS.options.container,
                        "createClusteredLightContainer",
                        options,
                    ),
            },
        ],
        required: 0,
        spell: (engine, [options]) =>
            CLUSTERED_LIGHTS.containerCpp(
                engine,
                options ?? `bbl::${CLUSTERED_LIGHTS.options.container}{}`,
            ),
        result: "clustered-light-container",
        synchronous: true,
    },
    ...Object.fromEntries(
        (["point", "spot"] as const).map((kind): [string, EngineOperation] => {
            const factory =
                kind === "spot"
                    ? "createClusteredSpotLight"
                    : "createClusteredPointLight";
            return [
                factory,
                {
                    features: [],
                    parameters: [
                        handle("clustered-light-container"),
                        {
                            kind: "bag",
                            sharesArrays: true,
                            spell: (options) =>
                                clusteredOptionsFromBag(
                                    CLUSTERED_LIGHTS.options[kind],
                                    factory,
                                    options,
                                ),
                        },
                    ],
                    required: 2,
                    spell: (engine, [container, options]) =>
                        CLUSTERED_LIGHTS.lightCpp(
                            kind === "spot",
                            engine,
                            container ?? "",
                            options ?? "",
                        ),
                    result: "clustered-light",
                    synchronous: true,
                },
            ];
        }),
    ),
    /** The container's GPU state built for one scene (the engine reach freezes it). */
    addClusteredLightContainer: {
        features: CLUSTERED_LIGHTS.addFeatures,
        parameters: [handle("scene"), handle("clustered-light-container")],
        required: 2,
        spell: (engine, [scene, container]) =>
            CLUSTERED_LIGHTS.addCpp(engine, scene ?? "", container ?? ""),
        synchronous: true,
    },
    markClusteredLightContainerDirty: {
        features: [CLUSTERED_LIGHTS.dirtyFeature],
        parameters: [handle("clustered-light-container")],
        required: 1,
        spell: (engine, [container]) =>
            CLUSTERED_LIGHTS.dirtyCpp(engine, container ?? ""),
        synchronous: true,
    },
    /** The plane's four lanes read at run time (`SCENE_CLIP_PLANE`). */
    setClipPlane: {
        features: [SCENE_CLIP_PLANE.feature],
        parameters: [
            handle("scene"),
            {
                kind: "bag",
                spell: (plane) => {
                    const lanes =
                        plane
                            .elements?.()
                            .map(
                                (lane) =>
                                    lane.number?.() ??
                                    lane.fail(
                                        "its plane's lanes are numbers here.",
                                    ),
                            ) ??
                        plane.lanes?.(4) ??
                        plane.fail("its plane is four numbers here.");
                    if (lanes.length !== 4)
                        plane.fail("its plane is four numbers here.");
                    return `bbl::Vec4{${lanes.map((lane) => `static_cast<float>(${lane})`).join(", ")}}`;
                },
            },
        ],
        required: 2,
        spellNoEngine: ([scene, plane]) =>
            SCENE_CLIP_PLANE.cpp(scene ?? "", plane ?? ""),
        synchronous: true,
    },
    unregisterScene: {
        features: [],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) =>
            SCENE_REGISTRATION.unregisterCpp(scene ?? ""),
        synchronous: true,
    },
    rebuildSceneRenderables: {
        features: [],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) => SCENE_REGISTRATION.rebuildCpp(scene ?? ""),
        synchronous: true,
    },
    /** A pool's visible count (`THIN_INSTANCE_UPDATES`). */
    setThinInstanceCount: {
        features: THIN_INSTANCE_UPDATES.features,
        parameters: [handle("mesh"), { kind: "number", precision: "double" }],
        required: 2,
        spell: (engine, [mesh, count]) =>
            THIN_INSTANCE_UPDATES.countCpp(engine, mesh ?? "", count ?? ""),
        synchronous: true,
    },
    /** A pool's draw count without re-uploading matrices (`THIN_INSTANCE_UPDATES`). */
    setThinInstanceDrawCount: {
        features: THIN_INSTANCE_UPDATES.features,
        parameters: [handle("mesh"), { kind: "number", precision: "double" }],
        required: 2,
        spell: (engine, [mesh, count]) =>
            THIN_INSTANCE_UPDATES.countCpp(
                engine,
                mesh ?? "",
                count ?? "",
                true,
            ),
        synchronous: true,
    },
    /** Stable indirect draw arguments for dynamic thin-instance counts (`THIN_INSTANCE_UPDATES`). */
    enableThinInstanceDynamicDrawCount: {
        features: THIN_INSTANCE_UPDATES.features,
        parameters: [handle("mesh")],
        required: 1,
        spell: (engine, [mesh]) =>
            THIN_INSTANCE_UPDATES.enableDynamicDrawCountCpp(engine, mesh ?? ""),
        synchronous: true,
    },
    /** Per-instance culling bounds padding (`THIN_INSTANCE_UPDATES`). */
    setThinInstanceCullBoundsPad: {
        features: ["mesh:thin-instances"],
        parameters: [handle("mesh"), { kind: "number", precision: "double" }],
        required: 2,
        spell: (engine, [mesh, pad]) =>
            THIN_INSTANCE_UPDATES.cullBoundsPadCpp(
                engine,
                mesh ?? "",
                pad ?? "",
            ),
        synchronous: true,
    },
    /** A pool's matrices published (`THIN_INSTANCE_UPDATES`). */
    flushThinInstances: {
        features: THIN_INSTANCE_UPDATES.features,
        parameters: [handle("mesh")],
        required: 1,
        spell: (engine, [mesh]) =>
            THIN_INSTANCE_UPDATES.flushCpp(engine, mesh ?? ""),
        synchronous: true,
    },
    /** One instance's matrix, a list of its lanes (`THIN_INSTANCE_UPDATES`); the mesh's record notes its pool. */
    setThinInstanceMatrix: {
        features: ["mesh:thin-instances-dynamic"],
        parameters: [
            handle("mesh"),
            { kind: "number", precision: "double" },
            {
                kind: "bag",
                typedArrayElements: ["f32", "f64"],
                spell: (matrix) =>
                    `bbl::ir::numeric_view(${matrix.cpp}, "setThinInstanceMatrix")`,
            },
        ],
        required: 3,
        spell: (engine, [mesh, index, matrix]) =>
            THIN_INSTANCE_UPDATES.matrixCpp(
                engine,
                mesh ?? "",
                index ?? "",
                matrix ?? "",
            ),
        synchronous: true,
    },
    /** One instance appended to a pool (`THIN_INSTANCE_UPDATES`), its matrix's lanes copied; its index. */
    addThinInstance: {
        features: THIN_INSTANCE_UPDATES.features,
        parameters: [
            handle("mesh"),
            {
                kind: "bag",
                typedArrayElements: ["f32", "f64"],
                spell: (matrix) =>
                    `bbl::ir::numeric_view(${matrix.cpp}, "addThinInstance")`,
            },
        ],
        required: 2,
        spell: (engine, [mesh, matrix]) =>
            THIN_INSTANCE_UPDATES.addCpp(engine, mesh ?? "", matrix ?? ""),
        primitive: "number",
        synchronous: true,
    },
    /** One instance removed from a pool (`THIN_INSTANCE_UPDATES`). */
    removeThinInstance: {
        features: THIN_INSTANCE_UPDATES.features,
        parameters: [handle("mesh"), { kind: "number", precision: "double" }],
        required: 2,
        spell: (engine, [mesh, index]) =>
            THIN_INSTANCE_UPDATES.removeCpp(engine, mesh ?? "", index ?? ""),
        synchronous: true,
    },
    /** The per-instance RGBA stream, a Float32Array; the mesh's record notes it (`recordThinInstanceColorMesh`). */
    setThinInstanceColors: {
        features: ["mesh:thin-instance-colors"],
        parameters: [handle("mesh"), { kind: "typed-array", element: "f32" }],
        required: 2,
        spell: (engine, [mesh, colors]) =>
            `bbl::set_thin_instance_colors(${engine}, ${mesh}, ${colors})`,
        synchronous: true,
    },
    /** Update one instance's RGBA color in place (`THIN_INSTANCE_UPDATES`). */
    setThinInstanceColor: {
        features: ["mesh:thin-instance-colors"],
        parameters: [
            handle("mesh"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 6,
        spell: (engine, [mesh, index, r, g, b, a]) =>
            THIN_INSTANCE_UPDATES.colorCpp(
                engine,
                mesh ?? "",
                index ?? "",
                r ?? "",
                g ?? "",
                b ?? "",
                a ?? "",
            ),
        synchronous: true,
    },
    /**
     * The culling opt-in, its flag the pin's parameter default where
     * omitted; what it reaches is `reachThinInstanceGpuCulling`'s.
     */
    enableThinInstanceGpuCulling: {
        features: ["mesh:thin-instances"],
        parameters: [
            handle("mesh"),
            { kind: "bag", spell: (enabled) => enabled.cpp },
        ],
        required: 1,
        spell: (engine, [mesh, enabled]) =>
            `bbl::enable_thin_instance_gpu_culling(${engine}, ${mesh}, ${enabled ?? String(thinInstanceGpuCullingDefault())})`,
        synchronous: true,
    },
    enableHavokThinInstancePhysics: {
        features: ["physics:thin-instances"],
        parameters: [
            handle("physics-world"),
            {
                kind: "bag",
                spell: (options) => {
                    if (
                        !options.names ||
                        options.names.some(
                            (name) =>
                                !(
                                    HAVOK_THIN_INSTANCE_PHYSICS_OPTIONS as readonly string[]
                                ).includes(name),
                        )
                    )
                        return options.fail(
                            HAVOK_THIN_INSTANCE_PHYSICS_OPTIONS_REFUSAL,
                        );
                    return optionCpp(
                        options.field?.("teleport"),
                        "boolean",
                        "true",
                        "A flag",
                    );
                },
            },
        ],
        required: 1,
        spellNoEngine: ([world, teleport]) =>
            havokThinInstancePhysicsCpp(world ?? "", teleport),
        synchronous: true,
    },
    releasePhysicsConstraint: {
        features: ["physics:constraints"],
        parameters: [handle("physics-world"), handle("physics-constraint")],
        required: 2,
        spellNoEngine: ([world, constraint]) =>
            `bbl::upstream::release_physics_constraint(${world}, ${constraint})`,
        synchronous: true,
    },
    enableHavokThinInstanceAdvancedPhysics: {
        features: ["physics:thin-instances"],
        parameters: [handle("physics-world")],
        required: 1,
        spellNoEngine: ([world]) =>
            `bbl::upstream::enable_havok_thin_instance_advanced_physics(${world})`,
        synchronous: true,
    },
    /** Its radius the pin's own parameter default where omitted. */
    enableHavokFloatingOrigin: {
        features: ["physics:floating-origin"],
        parameters: [
            handle("physics-world"),
            { kind: "number", precision: "double" },
        ],
        required: 1,
        spellNoEngine: ([world, radius]) =>
            `bbl::upstream::enable_havok_floating_origin(${world}, ${radius ?? "bbl::upstream::pinned_floating_origin_radius"})`,
        synchronous: true,
    },
    /**
     * The native call its options prepare, by its pinned shape type's arm
     * (`physicsShapeArm`) with its geometry or mesh spelled at run time:
     * the IR's call whole (`PreparedCall`).
     */
    createPhysicsShape: {
        features: [],
        parameters: [
            handle("physics-world"),
            { kind: "prepared", anywhere: true },
        ],
        required: 2,
        spellNoEngine: ([, shape]) => shape ?? "",
        result: "physics-shape",
        synchronous: true,
    },
    /** The physics debug viewer over its line material's variant, which the engine reach prepares (`physicsViewerCpp`). */
    createPhysicsViewer: {
        features: ["physics:viewer"],
        parameters: [
            handle("scene"),
            handle("physics-world"),
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: () => "",
        result: "physics-viewer",
        synchronous: true,
    },
    /** A body's debug mesh, its profile the engine reach records (`recordPhysicsDebugMesh`). */
    showPhysicsBody: {
        ordered: true,
        features: [...PHYSICS_DEBUG_MESH_FEATURES],
        parameters: [handle("physics-viewer"), handle("physics-body")],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** A body bound to a scene node: a mesh or a transform node (`physicsNodeCpp`). */
    createPhysicsBody: {
        features: [],
        parameters: [
            handle("physics-world"),
            {
                kind: "bag",
                spell: (node) =>
                    physicsNodeCpp(node.cpp, node.handle === "scene-node"),
            },
            {
                kind: "bag",
                spell: (value) =>
                    physicsEnumValueCpp(
                        "PhysicsMotionType",
                        spelledNumber(value, "A motion type"),
                    ),
            },
            { kind: "bag", spell: (flag) => spelledBoolean(flag, "A flag") },
        ],
        required: 3,
        spellNoEngine: ([world, node, motion, startsAsleep]) =>
            `bbl::upstream::create_physics_body(${world}, ${node}, ${motion}, ${startsAsleep ?? "false"})`,
        result: "physics-body",
        synchronous: true,
    },
    /** A child shape placed in a container by a node's pose relative to its parent's (`physicsNodeCpp` each). */
    addPhysicsShapeChildFromParent: {
        features: ["physics:container"],
        parameters: [
            handle("physics-world"),
            handle("physics-shape"),
            {
                kind: "bag",
                spell: (node) =>
                    physicsNodeCpp(node.cpp, node.handle === "scene-node"),
            },
            handle("physics-shape"),
            {
                kind: "bag",
                spell: (node) =>
                    physicsNodeCpp(node.cpp, node.handle === "scene-node"),
            },
        ],
        required: 5,
        spellNoEngine: ([world, container, parent, child, node]) =>
            `bbl::upstream::add_physics_shape_child_from_parent(${world}, ${container}, ${parent}, ${child}, ${node})`,
        synchronous: true,
    },
    setPhysicsBodyMotionType: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            {
                kind: "bag",
                spell: (value) =>
                    physicsEnumValueCpp(
                        "PhysicsMotionType",
                        spelledNumber(value, "A motion type"),
                    ),
            },
        ],
        required: 3,
        spellNoEngine: ([world, body, motion]) =>
            `bbl::upstream::set_physics_body_motion_type(${world}, ${body}, ${motion})`,
        synchronous: true,
    },
    /** A pinned body carries its own world. */
    setPhysicsBodyPreStep: {
        features: [],
        parameters: [
            handle("physics-body"),
            { kind: "bag", spell: (flag) => spelledBoolean(flag, "A flag") },
        ],
        required: 2,
        spellNoEngine: ([body, enabled]) =>
            `bbl::upstream::set_physics_body_pre_step(${body}, ${enabled})`,
        synchronous: true,
    },
    setPhysicsBodyPrestepType: {
        features: [],
        parameters: [
            handle("physics-body"),
            {
                kind: "bag",
                spell: (value) =>
                    physicsEnumValueCpp(
                        "PhysicsPrestepType",
                        spelledNumber(value, "A pre-step type"),
                    ),
            },
        ],
        required: 2,
        spellNoEngine: ([body, type]) =>
            `bbl::upstream::set_physics_body_prestep_type(${body}, ${type})`,
        synchronous: true,
    },
    /** The world's own fixed step, in milliseconds. */
    setPhysicsTimestepMs: {
        features: [],
        parameters: [
            handle("physics-world"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spellNoEngine: ([world, milliseconds]) =>
            `bbl::upstream::set_physics_timestep_ms(${world}, ${milliseconds})`,
        synchronous: true,
    },
    /** An impulse on a body, at a world point the run may give (`optionalPhysicsPointCpp`). */
    applyPhysicsImpulse: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            {
                kind: "bag",
                spell: (impulse) =>
                    `bbl::Vec3d{${(["x", "y", "z"] as const)
                        .map((lane) =>
                            spelledNumber(
                                impulse.field?.(lane) ??
                                    impulse.fail(
                                        "An impulse is an { x, y, z } object literal here.",
                                    ),
                                `An impulse's ${lane}`,
                            ),
                        )
                        .join(", ")}}`,
            },
            { kind: "bag", spell: optionalPhysicsPointCpp },
        ],
        required: 3,
        spellNoEngine: ([world, body, impulse, point]) =>
            `bbl::upstream::apply_physics_impulse(${world}, ${body}, ${impulse}, ${point ?? "std::optional<bbl::Vec3d>{}"})`,
        synchronous: true,
    },
    removePhysicsBody: {
        features: [],
        parameters: [handle("physics-world"), handle("physics-body")],
        required: 2,
        spellNoEngine: ([world, body]) =>
            `bbl::upstream::remove_physics_body(${world}, ${body})`,
        synchronous: true,
    },
    releasePhysicsShape: {
        features: [],
        parameters: [handle("physics-world"), handle("physics-shape")],
        required: 2,
        spellNoEngine: ([world, shape]) =>
            `bbl::upstream::release_physics_shape(${world}, ${shape})`,
        synchronous: true,
    },
    setPhysicsBodyLinearVelocity: physicsBodyVelocitySetter(false),
    setPhysicsBodyAngularVelocity: physicsBodyVelocitySetter(true),
    setPhysicsBodyTransform: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            { kind: "vec3", precision: "double" },
            {
                kind: "bag",
                spell: (rotation) =>
                    physicsQuaternionCpp(
                        rotation,
                        "A body transform's rotation",
                    ),
            },
        ],
        required: 4,
        spellNoEngine: ([world, body, position, rotation]) =>
            `bbl::upstream::set_physics_body_transform(${world}, ${body}, ${position}, ${rotation})`,
        synchronous: true,
    },
    /** A child shape placed in its container by optional translation, rotation and scale. */
    addPhysicsShapeChild: {
        features: ["physics:container"],
        parameters: [
            handle("physics-world"),
            handle("physics-shape"),
            handle("physics-shape"),
            {
                kind: "bag",
                spell: (translation) =>
                    nullablePhysicsFieldCpp(
                        translation,
                        "vec3",
                        "A child's translation",
                    ),
            },
            {
                kind: "bag",
                spell: (rotation) =>
                    nullablePhysicsQuaternionCpp(
                        rotation,
                        "A child's rotation",
                    ),
            },
            {
                kind: "bag",
                spell: (scale) =>
                    nullablePhysicsFieldCpp(scale, "vec3", "A child's scale"),
            },
        ],
        required: 3,
        spellNoEngine: ([
            world,
            container,
            child,
            translation,
            rotation,
            scale,
        ]) =>
            `bbl::upstream::add_physics_shape_child(${world}, ${container}, ${child}, ${translation ?? nullablePhysicsLaneCpp("vec3", undefined)}, ${rotation ?? "bbl::js::Nullable<bbl::Vec4d>{}"}, ${scale ?? nullablePhysicsLaneCpp("vec3", undefined)})`,
        synchronous: true,
    },
    setPhysicsBodyMass: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([world, body, mass]) =>
            `bbl::upstream::set_physics_body_mass(${world}, ${body}, ${mass})`,
        synchronous: true,
    },
    /** The world's gravity, and the floating origin's world position where it names one. */
    setPhysicsGravity: {
        features: [],
        parameters: [
            handle("physics-world"),
            { kind: "vec3", precision: "double" },
            {
                kind: "bag",
                spell: (position) =>
                    nullablePhysicsFieldCpp(
                        position,
                        "vec3",
                        "A gravity's world position",
                    ),
            },
        ],
        required: 2,
        spellNoEngine: ([world, gravity, position]) =>
            `bbl::upstream::set_physics_gravity(${world}, ${gravity}, ${position ?? nullablePhysicsLaneCpp("vec3", undefined)})`,
        synchronous: true,
    },
    /** A static heightfield from a ground mesh's square grid (`PHYSICS_HEIGHTFIELD_REFUSAL`). */
    createHeightFieldShape: {
        features: ["physics:heightfield"],
        parameters: [
            handle("physics-world"),
            {
                kind: "bag",
                spell: (options) => {
                    if (options.names?.some((name) => name !== "groundMesh"))
                        options.fail(PHYSICS_HEIGHTFIELD_REFUSAL);
                    const mesh =
                        options.field?.("groundMesh") ??
                        options.fail(PHYSICS_HEIGHTFIELD_REFUSAL);
                    return mesh.handle === "mesh"
                        ? mesh.cpp
                        : mesh.fail(
                              "A heightfield's groundMesh is a mesh here.",
                          );
                },
            },
        ],
        required: 2,
        spellNoEngine: ([world, mesh]) =>
            `bbl::upstream::create_physics_heightfield_from_ground(${world}, ${mesh})`,
        result: "physics-shape",
        synchronous: true,
    },
    setPhysicsBodyShape: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            handle("physics-shape"),
        ],
        required: 3,
        spellNoEngine: ([world, body, shape]) =>
            `bbl::upstream::set_physics_body_shape(${world}, ${body}, ${shape})`,
        synchronous: true,
    },
    /**
     * Its static friction, a nullable lane, the pin's own default (the
     * friction) where omitted, settled in the generated setter; the IR
     * spells none yet.
     */
    setPhysicsShapeMaterial: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-shape"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "unspelled" },
        ],
        required: 4,
        spellNoEngine: ([
            world,
            shape,
            friction,
            restitution,
            staticFriction,
        ]) =>
            `bbl::upstream::set_physics_shape_material(${world}, ${shape}, ${friction}, ${restitution}, ${staticFriction ?? nullablePhysicsLaneCpp("number", undefined)})`,
        synchronous: true,
    },
    /** The pool's sampler for a descriptor generation knows, prepared by the engine reach. */
    getOrCreateSampler: {
        features: [],
        parameters: [handle("engine"), { kind: "prepared" }],
        required: 1,
        spellNoEngine: ([engine, state]) =>
            pooledSamplerCpp(
                engine ?? "",
                state ?? pooledSamplerStateCpp(new Map()),
            ),
        result: "gpu-sampler",
        synchronous: true,
    },
    getPhysicsBodyInstanceCount: {
        features: [],
        parameters: [handle("physics-body")],
        required: 1,
        spellNoEngine: ([body]) =>
            `bbl::ir::box(${physicsBodyInstanceCountCpp(body ?? "")})`,
        value: true,
        synchronous: true,
    },
    setPhysicsBodyMassProperties: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            {
                kind: "bag",
                spell: (overrides) => {
                    const known: readonly string[] =
                        PHYSICS_MASS_PROPERTIES.options.map(([name]) => name);
                    if (
                        (overrides.names ?? []).some(
                            (name) => !known.includes(name),
                        )
                    )
                        return overrides.fail(PHYSICS_MASS_PROPERTIES.refusal);
                    return PHYSICS_MASS_PROPERTIES.cpp(
                        PHYSICS_MASS_PROPERTIES.options.map(([name, shape]) =>
                            nullablePhysicsFieldCpp(
                                overrides.field?.(name),
                                shape,
                                name,
                            ),
                        ),
                    );
                },
            },
        ],
        required: 3,
        spellNoEngine: ([world, body, overrides]) =>
            `bbl::upstream::set_physics_body_mass_properties(${world}, ${body}, ${overrides})`,
        synchronous: true,
    },
    setPhysicsShapeFilterMembershipMask: physicsShapeFilterMaskOperation(
        "setPhysicsShapeFilterMembershipMask",
    ),
    setPhysicsShapeFilterCollideMask: physicsShapeFilterMaskOperation(
        "setPhysicsShapeFilterCollideMask",
    ),
    setPhysicsShapeIsTrigger: {
        features: ["physics:trigger"],
        parameters: [
            handle("physics-world"),
            handle("physics-shape"),
            { kind: "bag", spell: (flag) => spelledBoolean(flag, "A flag") },
        ],
        required: 3,
        spellNoEngine: ([world, shape, trigger]) =>
            `bbl::upstream::set_physics_shape_is_trigger(${world}, ${shape}, ${trigger})`,
        synchronous: true,
    },
    setPhysicsBodyCollisionEventsEnabled: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            { kind: "bag", spell: (flag) => spelledBoolean(flag, "A flag") },
        ],
        required: 3,
        spellNoEngine: ([world, body, enabled]) =>
            `bbl::upstream::set_physics_body_collision_events_enabled(${world}, ${body}, ${enabled})`,
        synchronous: true,
    },
    getPhysicsBodyLinearVelocity: physicsBodyVelocityRow("linear"),
    getPhysicsBodyAngularVelocity: physicsBodyVelocityRow("angular"),
    applyPhysicsBodyForce: {
        features: [],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 4,
        spellNoEngine: ([world, body, force, location]) =>
            `bbl::upstream::apply_physics_body_force(${world}, ${body}, ${force}, ${location})`,
        synchronous: true,
    },
    /** Its limits' types are the engine reach's to check: each a number. */
    setCameraLimits: {
        features: ["camera:arc-rotate"],
        parameters: [
            handle("camera"),
            { kind: "bag", spell: () => "" },
            handle("scene"),
        ],
        required: 2,
        spell: () => "",
        spellOperands: (engine, [camera, limits]) => {
            if (!limits?.names || !limits.field) {
                if (limits?.boxed)
                    return `bbl::ir::write_camera_limits_value(${limits.boxed()}, [&](unsigned int present, const std::array<std::optional<double>, 6>& values) { bbl::write_camera_limits(${engine}, ${camera?.cpp ?? ""}, present, values); })`;
                return (limits ?? camera)!.fail(
                    "setCameraLimits takes its limits as an object literal.",
                );
            }
            const field = limits.field;
            const spelled = cameraLimitsCpp(
                CAMERA_LIMIT_PROPERTIES.map((name) => {
                    const limit = field(name);
                    return limit && (limit.number?.() ?? limit.cpp);
                }),
            );
            return cameraLimitsWrite(engine, camera?.cpp ?? "", spelled);
        },
        synchronous: true,
    },
    /** The free camera's control with its key lists and fast multiplier (`CONFIGURABLE_FREE_CONTROL`). */
    attachConfigurableFreeControl: {
        features: ["camera:free", "camera:configurable-free"],
        parameters: [
            handle("camera"),
            { kind: "surface" },
            handle("scene"),
            {
                kind: "bag",
                spell: (bag) => {
                    for (const name of bag.names ?? [])
                        if (
                            !(
                                CONFIGURABLE_FREE_CONTROL.options as readonly string[]
                            ).includes(name)
                        )
                            bag.fail(CONFIGURABLE_FREE_CONTROL.optionsRefusal);
                    return CONFIGURABLE_FREE_CONTROL.fields((name) => {
                        const field = bag.field?.(name);
                        if (!field) return undefined;
                        if (name === "fastMultiplier")
                            return spelledNumber(
                                field,
                                "A configurable camera's fastMultiplier",
                            );
                        const keys =
                            field.elements?.() ??
                            field.fail(CONFIGURABLE_FREE_CONTROL.keysRefusal);
                        return keys.map(
                            (key) =>
                                key.text?.() ??
                                key.fail(CONFIGURABLE_FREE_CONTROL.keysRefusal),
                        );
                    });
                },
            },
        ],
        required: 3,
        spell: (engine, [camera, , scene, options]) =>
            detachFunctionCpp(
                CONFIGURABLE_FREE_CONTROL.cpp(
                    engine,
                    camera ?? "",
                    scene ?? "",
                    options,
                ),
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    attachFreeControl: {
        features: ["camera:free"],
        parameters: [handle("camera"), { kind: "surface" }, handle("scene")],
        required: 3,
        spell: (engine, [camera, , scene]) =>
            detachFunctionCpp(
                freeControlCpp(engine, camera ?? "", scene ?? ""),
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    /**
     * `createRectAreaLight(position, width, height, intensity?)`: the pin's
     * `validateSize` checks run in the lowered factory; the default
     * intensity is the pinned factory's.
     */
    createRectAreaLight: {
        lightKind: "rectArea",
        features: [lightKindFacts.rectArea.feature],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spell: (engine, [position, width, height, intensity]) =>
            `bbl::create_rect_area_light(${engine}, ${position}, ${width}, ${height}, ${intensity ?? doubleLiteral(rectAreaLightDefaultIntensity(sharedPinnedContext()))})`,
        result: "light",
        synchronous: true,
    },
    /** The scene's opt-in, which the engine reach spells whole over its packaged tables (`rectAreaLightingCpp`). */
    enableRectAreaLights: {
        features: ["light:rect-area-lighting"],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    createDirectionalLight: {
        lightKind: "directional",
        features: [lightKindFacts.directional.feature],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 1,
        spell: (engine, [direction, intensity]) =>
            `bbl::create_directional_light(${engine}, ${direction}, ${intensity ?? doubleLiteral(lightIntensityDefault("directional"))})`,
        result: "light",
        synchronous: true,
    },
    createHemisphericLight: {
        lightKind: "hemispheric",
        features: [lightKindFacts.hemispheric.feature],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 0,
        spell: (engine, [direction, intensity]) =>
            `bbl::create_hemispheric_light(${engine}, ${direction ?? `bbl::Vec3d{${hemisphericDirectionDefault().map(doubleLiteral).join(", ")}}`}, ${intensity ?? doubleLiteral(lightIntensityDefault("hemispheric"))})`,
        result: "light",
        synchronous: true,
    },
    createPointLight: {
        lightKind: "point",
        features: [lightKindFacts.point.feature],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 1,
        spell: (engine, [position, intensity]) =>
            `bbl::create_point_light(${engine}, ${position}, ${intensity ?? doubleLiteral(lightIntensityDefault("point"))})`,
        result: "light",
        synchronous: true,
    },
    /**
     * The pinned factory evaluates `Math.cos(angle * 0.5)` while the angle
     * is still a JavaScript number, then rounds once at its Float32Array
     * UBO store: the angle crosses the native boundary as a double, since
     * rounding it first can move the hard cone test by one ULP.
     */
    createSpotLight: {
        lightKind: "spot",
        features: [lightKindFacts.spot.feature],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 4,
        spell: (engine, [position, direction, angle, exponent, intensity]) =>
            `bbl::create_spot_light(${engine}, ${position}, ${direction}, ${angle}, ${exponent}, ${intensity ?? doubleLiteral(lightIntensityDefault("spot"))})`,
        result: "light",
        synchronous: true,
    },
    addToScene: {
        ordered: true,
        features: [],
        parameters: [handle("scene"), sceneEntity],
        required: 2,
        spellNoEngine: ([scene, resource]) =>
            `bbl::add_to_scene(${scene}, ${resource})`,
        synchronous: true,
    },
    /** A light's removal and a node's feature are the engine reach's. */
    removeFromScene: {
        ordered: true,
        features: [],
        parameters: [handle("scene"), sceneEntity],
        required: 2,
        spellNoEngine: ([scene, resource]) =>
            SCENE_REMOVAL.cpp(scene ?? "", resource ?? ""),
        synchronous: true,
    },
    createSphere: {
        sceneMesh: "sphere",
        features: ["mesh:sphere"],
        parameters: [
            handle("engine"),
            {
                kind: "options",
                options: sphereOptions,
                precision: "double",
            },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_sphere(${engine}, bbl::SphereOptions{${options ?? defaultOptionFields(SPHERE_OPTIONS, "double")}})`,
        result: "mesh",
        synchronous: true,
    },
    createBox: {
        sceneMesh: "box",
        features: ["mesh:box"],
        parameters: [
            handle("engine"),
            {
                kind: "options",
                options: boxOptions,
                precision: "float",
            },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_box(${engine}, bbl::BoxOptions{${options ?? defaultOptionFields(BOX_OPTIONS, "float")}})`,
        result: "mesh",
        synchronous: true,
    },
    createGround: {
        sceneMesh: "ground",
        features: ["mesh:ground"],
        parameters: [
            handle("engine"),
            {
                kind: "options",
                options: groundOptions,
                precision: "double",
            },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_ground(${engine}, bbl::GroundOptions{${options ?? defaultOptionFields(GROUND_OPTIONS, "double")}})`,
        result: "mesh",
        synchronous: true,
    },
    /** Its height map is the packaged texture the engine reach prepared. */
    createGroundFromHeightMap: {
        sceneMesh: "ground",
        features: ["mesh:ground-heightmap"],
        parameters: [
            handle("engine"),
            { kind: "prepared" },
            {
                kind: "options",
                options: groundHeightMapOptions,
                precision: "double",
            },
        ],
        required: 2,
        spellNoEngine: ([engine, path, options]) =>
            `bbl::create_ground_from_height_map(${engine}, ${options ?? defaultOptionFields(GROUND_HEIGHT_MAP_OPTIONS, "double")}, ${path})`,
        result: "mesh",
        synchronous: true,
    },
    createTorus: {
        sceneMesh: "torus",
        features: ["mesh:torus"],
        parameters: [
            handle("engine"),
            { kind: "options", options: torusOptions, precision: "double" },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_torus(${engine}, bbl::TorusOptions{${options ?? defaultOptionFields(TORUS_OPTIONS, "double")}})`,
        result: "mesh",
        synchronous: true,
    },
    createRenderTargetTexture: renderTargetTextureOperation(false),
    createSurfaceRenderTargetTexture: renderTargetTextureOperation(true),
    /** Stamps a created PBR material's composition row with soft transparent shadow dithering (`recordScenePbrSoftTransparentShadow`). */
    setPbrSoftTransparentShadow: {
        ordered: true,
        features: ["material:pbr"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::set_pbr_soft_transparent_shadow(${engine}, ${material})`,
        synchronous: true,
    },
    /** Stamps a Standard material for soft transparent shadow dithering on caster views. */
    setStandardSoftTransparentShadow: {
        ordered: true,
        features: ["material:standard-soft-transparent-shadow"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::set_standard_soft_transparent_shadow(${engine}, ${material})`,
        synchronous: true,
    },
    /** Stamps a NodeMaterial for soft transparent shadow dithering on caster views. */
    setNodeSoftTransparentShadow: {
        ordered: true,
        features: ["material:node"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::set_node_soft_transparent_shadow(${engine}, ${material})`,
        synchronous: true,
    },
    /** Stamps a created PBR material's composition row with the gamma-decoded albedo (`recordScenePbrGammaAlbedo`). */
    setPbrGammaAlbedo: {
        ordered: true,
        features: [],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::set_pbr_gamma_albedo(${engine}, ${material})`,
        synchronous: true,
    },
    /** Stamps a created PBR material's composition row as a skybox (the engine reach's `setPbrSkybox`). */
    setPbrSkybox: {
        ordered: true,
        features: ["material:pbr"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::set_pbr_skybox(${engine}, ${material})`,
        synchronous: true,
    },
    /** A render target alone: its descriptor prepared as `createRenderTargetTexture`'s. */
    createRenderTarget: {
        features: ["frame-graph:resources"],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spell: (engine, [options]) =>
            `bbl::create_render_target(${engine}, ${options})`,
        result: "render-target",
        synchronous: true,
    },
    createMipMappedRenderTarget: {
        features: ["frame-graph:resources"],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spell: (engine, [options]) =>
            `bbl::create_render_target(${engine}, ${options})`,
        result: "render-target",
        synchronous: true,
    },
    /** Its options a bag (`effectTaskOptionsFromBag`); it renders into a scene's frame graph. */
    createEffectRenderTask: effectRenderTask,
    createUniformEffectRenderTask: effectRenderTask,
    setEffectUniforms: effectUniforms,
    setUniformEffectUniforms: effectUniforms,
    /**
     * Its binding a name or number (`bbl::ir::effect_binding_key`); its
     * texture held as Texture2D storage, whose solid, pixels, render-target
     * or CSM receiver facade the native setter binds as its source.
     */
    setEffectTexture: {
        features: [],
        parameters: [
            handle("effect-wrapper"),
            {
                kind: "bag",
                spell: (key) => {
                    if (typeof key.knownPrimitive === "string")
                        return `bbl::EffectBindingKey{std::string(${stringLiteral(key.knownPrimitive)})}`;
                    if (typeof key.knownPrimitive === "number")
                        return `bbl::EffectBindingKey{static_cast<double>(${doubleLiteral(key.knownPrimitive)})}`;
                    return `bbl::ir::effect_binding_key(${key.boxed?.() ?? key.fail("setEffectTexture's binding key is held as a value here.")})`;
                },
            },
            handle("texture"),
        ],
        required: 3,
        spell: (engine, [effect, key, texture]) =>
            `bbl::set_effect_texture(${engine}, ${effect}, ${key}, ${texture})`,
        synchronous: true,
    },
    /** Its descriptor prepared whole by the engine reach (`decideGeometryRendererTask`). */
    createGeometryRendererTask: {
        features: ["renderer:scene", "renderer:geometry-output"],
        parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
        required: 3,
        spellNoEngine: ([options, engine, scene]) =>
            geometryRendererTaskCpp(engine ?? "", scene ?? "", options ?? ""),
        result: "task",
        synchronous: true,
    },
    /** Its rules and call are `GEOMETRY_VELOCITY`'s, which the engine reach applies. */
    enableGeometryVelocity: {
        ordered: true,
        features: [],
        parameters: [handle("task"), { kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** Its descriptor prepared whole by the engine reach (`decideCopyTask`). */
    createCopyToTextureTask: {
        features: ["renderer:scene", "renderer:geometry-output"],
        parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
        required: 3,
        spellNoEngine: ([options, engine, scene]) =>
            copyToTextureTaskCpp(engine ?? "", scene ?? "", options ?? ""),
        result: "task",
        synchronous: true,
    },
    /** Its options a bag (`renderTaskOptionsFromBag`). */
    createRenderTask: {
        features: ["renderer:scene", "renderer:geometry-output"],
        parameters: [
            { kind: "bag", spell: renderTaskOptionsFromBag },
            handle("engine"),
            handle("scene"),
        ],
        required: 3,
        spellNoEngine: ([options, engine, scene]) =>
            `bbl::create_render_task(${engine}, ${scene}, ${options})`,
        result: "task",
        synchronous: true,
    },
    addTask: sceneTaskAdd(false),
    addTaskAtStart: sceneTaskAdd(true),
    addTaskAfter: {
        features: ["frame-graph:resources"],
        parameters: [handle("scene"), handle("task"), handle("task")],
        required: 3,
        spellNoEngine: ([scene, task, after]) =>
            `bbl::add_task_after(${scene ?? ""}, ${task ?? ""}, ${after ?? ""})`,
        synchronous: true,
    },
    addTaskBefore: {
        features: ["frame-graph:resources"],
        parameters: [handle("scene"), handle("task"), handle("task")],
        required: 3,
        spellNoEngine: ([scene, task, before]) =>
            `bbl::add_task_before(${scene ?? ""}, ${task ?? ""}, ${before ?? ""})`,
        synchronous: true,
    },
    /** Records the material it draws the mesh with (the engine reach's `addMeshToTask`). */
    addMeshToTask: {
        ordered: true,
        features: [],
        parameters: [
            handle("task"),
            handle("mesh"),
            { kind: "bag", spell: () => "" },
        ],
        required: 2,
        spell: () => "",
        spellOperands: (engine, [task, mesh, options]) => {
            const mat = options?.field?.("material")?.cpp;
            if (!options || mat !== undefined)
                return renderTaskMeshAddCpp(
                    engine,
                    task?.cpp ?? "",
                    mesh?.cpp ?? "",
                    mat,
                );
            if (options.boxed)
                return `bbl::ir::add_render_task_mesh_options(${engine}, ${task?.cpp ?? ""}, ${mesh?.cpp ?? ""}, ${options.boxed()})`;
            return options.fail(
                "Reached RenderTask.addMesh requires only a material override.",
            );
        },
        synchronous: true,
    },
    removeMeshFromTask: {
        features: ["frame-graph:task-mesh-removal"],
        parameters: [handle("task"), handle("mesh")],
        required: 2,
        spell: (engine, [task, mesh]) =>
            `bbl::remove_render_task_mesh(${engine}, ${task ?? ""}, ${mesh ?? ""})`,
        synchronous: true,
    },
    /** The decoder files beside the URL become packaging inputs (`configureDecoderBase`): nothing is spelled. */
    setDracoBaseUrl: {
        features: [],
        parameters: [{ kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    setMeshoptBaseUrl: {
        features: [],
        parameters: [{ kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** Browser KTX2 decoder setup and WebGPU pipeline/uniform caching hints: native packages KTX2 and compiles pipelines ahead of time. */
    setKtx2DecoderUrl: {
        inert: true,
        features: [],
        parameters: [{ kind: "absorbed" }, { kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableKtx2WorkerDecoding: {
        inert: true,
        features: [],
        parameters: [{ kind: "absorbed" }],
        required: 0,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableAsyncShaderPipelineCompilation: {
        inert: true,
        features: [],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableShaderMaterialPipelineSharing: {
        inert: true,
        features: [],
        parameters: [],
        required: 0,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableShaderMaterialUniformCaching: {
        features: [],
        parameters: [],
        required: 0,
        spellNoEngine: () => "bbl::enable_shader_uniform_caching()",
        synchronous: true,
    },
    /** Browser WebGPU pipeline warm-up hint: native builds pipelines ahead of time, so this resolves immediately. */
    prepareShaderMaterialPipelineForTask: {
        features: [],
        parameters: [
            { kind: "bag", spell: () => "" },
            { kind: "bag", spell: () => "" },
            { kind: "bag", spell: () => "" },
            { kind: "bag", spell: () => "" },
        ],
        required: 3,
        spellNoEngine: () => `bbl::ir::promise_resolve()`,
        value: true,
        synchronous: true,
    },
    /** `getCsmReceiverTexture(sg)`: the CSM generator's depth-array texture facade in `StoredTexture`. */
    getCsmReceiverTexture: {
        features: ["shadow:csm"],
        parameters: [handle("shadow-generator")],
        required: 1,
        spell: (engine, [generator]) =>
            `bbl::StoredTexture{bbl::CsmReceiverTexture{bbl::get_csm_receiver_texture(${engine}, ${generator})}}`,
        result: "texture",
        synchronous: true,
    },
    /** `setMeshVisible(mesh, visible)`: toggles a mesh's visibility directly. */
    setMeshVisible: {
        features: ["mesh:visible"],
        parameters: [
            handle("mesh"),
            {
                kind: "bag",
                spell: (visible) =>
                    visible.boolean?.() ?? `bbl::ir::truthy(${visible.cpp})`,
            },
        ],
        required: 2,
        spell: (engine, [mesh, visible]) =>
            `bbl::set_mesh_visible(${engine}, ${mesh}, ${visible})`,
        synchronous: true,
    },
    /** `enableShaderUniformRangeUpdates(scene, material)`: enables dirty-range UBO writes. */
    enableShaderUniformRangeUpdates: {
        features: ["material:shader", "material:shader-uniform-ranges"],
        parameters: [handle("scene"), handle("material")],
        required: 2,
        spell: (engine, [scene, material]) =>
            `bbl::enable_shader_uniform_range_updates(${engine}, ${scene}, ${material})`,
        synchronous: true,
    },
    /** `getShaderUniform(material, name)`: reads a declared uniform's current scalar or Float32Array. */
    getShaderUniform: {
        features: ["material:shader"],
        parameters: [
            handle("material"),
            {
                kind: "bag",
                spell: (name) => spelledText(name, "getShaderUniform's name"),
            },
        ],
        required: 2,
        spell: (engine, [material, name]) =>
            `bbl::ir::shader_uniform_value(bbl::get_shader_uniform(${engine}, ${material}, ${name}))`,
        value: true,
        synchronous: true,
    },
    /** `updateMeshGeometry(engine, mesh, positions, normals, indices, uvs?, uvs2?, tangents?, colors?)`. */
    updateMeshGeometry: {
        features: ["mesh:update-geometry", "renderer:scene"],
        parameters: [
            handle("engine"),
            handle("mesh"),
            { kind: "typed-array", element: "f32" },
            { kind: "typed-array", element: "f32" },
            { kind: "typed-array", element: "u32" },
            ...optionalGeometryStreams("updateMeshGeometry"),
        ],
        required: 5,
        spellNoEngine: ([
            engine,
            mesh,
            pos,
            norm,
            idx,
            uvs,
            uvs2,
            tangents,
            colors,
        ]) =>
            `bbl::update_mesh_geometry(${engine}, ${mesh}, ${pos}, ${norm}, ${idx}, ${uvs ?? "std::nullopt"}, ${uvs2 ?? "std::nullopt"}, ${tangents ?? "std::nullopt"}, ${colors ?? "std::nullopt"})`,
        synchronous: true,
    },
    /** `updateMeshGeometryCapacity(engine, mesh, positions, normals, indices, uvs?, uvs2?, tangents?, colors?, reserveFactor?, ranges?)`. */
    updateMeshGeometryCapacity: {
        features: ["mesh:update-geometry", "renderer:scene"],
        parameters: [
            handle("engine"),
            handle("mesh"),
            { kind: "typed-array", element: "f32" },
            { kind: "typed-array", element: "f32" },
            { kind: "typed-array", element: "u32" },
            ...optionalGeometryStreams("updateMeshGeometryCapacity"),
            {
                kind: "bag",
                spell: (factor) =>
                    `([](const bbl::ir::Value& v) -> std::optional<double> { return v.is<bbl::ir::Undefined>() ? std::nullopt : std::optional<double>(bbl::ir::to_number(v)); }(${factor.boxed?.() ?? `bbl::ir::Value(${factor.cpp})`}))`,
            },
            {
                kind: "bag",
                boxesBag: true,
                spell: (ranges) =>
                    `([](const bbl::ir::Value& v) -> std::optional<bbl::MeshGeometryRanges> { if (bbl::ir::is_nullish(v)) return std::nullopt; bbl::MeshGeometryRanges out{}; bbl::ir::PropertyCache cv, ci, co, cc; auto read_list = [&](const bbl::ir::Value& list, bbl::js::Array<bbl::MeshGeometryRange>& dst) { if (bbl::ir::is_nullish(list)) return; const auto len = static_cast<std::size_t>(bbl::ir::to_number(bbl::ir::get(list, "length", cc))); for (std::size_t i = 0; i < len; ++i) { const bbl::ir::Value item = bbl::ir::element(list, static_cast<double>(i)); dst.push_back(bbl::MeshGeometryRange{bbl::ir::to_number(bbl::ir::get(item, "offset", co)), bbl::ir::to_number(bbl::ir::get(item, "count", cc))}); } }; read_list(bbl::ir::get(v, "vertices", cv), out.vertices); read_list(bbl::ir::get(v, "indices", ci), out.indices); return out; }(${ranges.boxed?.() ?? `bbl::ir::Value(${ranges.cpp})`}))`,
            },
        ],
        required: 5,
        spellNoEngine: ([
            engine,
            mesh,
            pos,
            norm,
            idx,
            uvs,
            uvs2,
            tangents,
            colors,
            reserve,
            ranges,
        ]) =>
            `([&]() -> bbl::ir::Value { const bbl::MeshGeometryUpdateResult r = bbl::update_mesh_geometry_capacity(${engine}, ${mesh}, ${pos}, ${norm}, ${idx}, ${uvs ?? "std::nullopt"}, ${uvs2 ?? "std::nullopt"}, ${tangents ?? "std::nullopt"}, ${colors ?? "std::nullopt"}, ${reserve ?? "std::nullopt"}, ${ranges ?? "std::nullopt"}); static const bbl::ir::Shape& s = bbl::ir::Shape::literal({"stable", "vertexCapacity", "indexCapacity"}); return bbl::ir::make_object(s, {bbl::ir::Value(r.stable), bbl::ir::Value(r.vertexCapacity), bbl::ir::Value(r.indexCapacity)}); }())`,
        value: true,
        synchronous: true,
    },
    /** `createDepthResolveTask(config, engine, scene)`: resolves MSAA depth sample 0 into a single-sample depth target. */
    createDepthResolveTask: {
        features: ["frame-graph:depth-resolve", "renderer:frame-graph"],
        parameters: [
            {
                kind: "typed-bag",
                struct: "bbl::DepthResolveTaskOptions",
                nonNull: true,
                fields: [
                    {
                        ts: "name",
                        cpp: "name",
                        kind: "string",
                        presentFlag: "named",
                    },
                    {
                        ts: "sourceTexture",
                        cpp: "source",
                        required: true,
                        kind: {
                            kind: "handle",
                            handle: "render-target",
                            label: "a render target",
                        },
                    },
                    {
                        ts: "targetTexture",
                        cpp: "target",
                        required: true,
                        kind: {
                            kind: "handle",
                            handle: "render-target",
                            label: "a render target",
                        },
                    },
                ],
            },
            handle("engine"),
            handle("scene"),
        ],
        required: 3,
        spellNoEngine: ([config, engine, scene]) =>
            `bbl::create_depth_resolve_task(${engine}, ${scene}, ${config})`,
        result: "task",
        synchronous: true,
    },
    /** `computeDeformedPositionToRef(mesh, vertexIndex, out)`: evaluates CPU morph/skin/VAT vertex position into `out`. */
    computeDeformedPositionToRef: {
        features: ["mesh:deformed-position"],
        parameters: [
            handle("mesh"),
            { kind: "number", precision: "double" },
            VEC3_OPERAND.out,
        ],
        required: 3,
        spell: (engine, [mesh, vertexIndex, out]) =>
            `([&]() -> bbl::ir::Value { const bbl::ir::Value out_val = ${out}; bbl::ir::PropertyCache cx, cy, cz; const bbl::Vec3d initial{bbl::ir::to_number(bbl::ir::get(out_val, "x", cx)), bbl::ir::to_number(bbl::ir::get(out_val, "y", cy)), bbl::ir::to_number(bbl::ir::get(out_val, "z", cz))}; const bbl::DeformedPosition result = bbl::compute_deformed_position(${engine}, ${mesh}, ${vertexIndex}, initial); bbl::ir::set(out_val, "x", bbl::ir::Value(result.position.x), cx); bbl::ir::set(out_val, "y", bbl::ir::Value(result.position.y), cy); bbl::ir::set(out_val, "z", bbl::ir::Value(result.position.z), cz); return bbl::ir::Value(result.found); }())`,
        value: true,
        synchronous: true,
    },
    releaseMaterialViewGpu: {
        features: ["material:view-gpu-release"],
        parameters: [handle("engine"), handle("material")],
        required: 2,
        spellNoEngine: ([engine, view]) =>
            `bbl::release_material_view_gpu(${engine}, ${view})`,
        synchronous: true,
    },
    disposeRenderTargetTexture: {
        features: ["frame-graph:target-disposal"],
        parameters: [handle("render-target-texture")],
        required: 1,
        spell: (engine, [result]) =>
            `bbl::dispose_render_target_texture(${engine}, ${result})`,
        synchronous: true,
    },
    disposeEffectWrapper: {
        features: ["effect:wrapper-disposal"],
        parameters: [handle("effect-wrapper")],
        required: 1,
        spell: (engine, [wrapper]) =>
            `bbl::dispose_effect_wrapper(${engine}, ${wrapper})`,
        synchronous: true,
    },
    disposeMeshGpu: {
        features: ["mesh:dispose-gpu"],
        parameters: [handle("mesh")],
        required: 1,
        spell: (engine, [mesh]) => `bbl::dispose_mesh_gpu(${engine}, ${mesh})`,
        synchronous: true,
    },
    /**
     * Its pixels are a scene module's zero-argument producer's, baked at
     * generation (the packaged asset's path), or a run-time Uint8Array;
     * its options the sampler and sRGB aggregate `pixelsTextureOptionsCpp`
     * spells, when any are named.
     */
    createTexture2DFromPixels: {
        features: ["texture:pixels"],
        parameters: [
            handle("engine"),
            { kind: "pixels" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            // Options generation knows, the same at every run of the call.
            { kind: "prepared", anywhere: true },
        ],
        required: 4,
        spellNoEngine: ([engine, pixels, width, height, options]) =>
            `bbl::create_texture_2d_from_pixels(${engine}, ${pixels}, ${width}, ${height}${options ? `, ${options}` : ""})`,
        result: "texture",
        synchronous: true,
    },
    /** `createTexture3DFromPixels(engine, data, width, height, depth, options?)`: 3D RGBA8 pixel volume. */
    createTexture3DFromPixels: {
        features: ["texture:pixels", "texture:pixels-3d"],
        parameters: [
            handle("engine"),
            { kind: "pixels" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "prepared", anywhere: true },
        ],
        required: 5,
        spellNoEngine: ([engine, pixels, width, height, depth, options]) =>
            `bbl::create_texture_3d_from_pixels(${engine}, ${pixels}, ${width}, ${height}, ${depth}${options ? `, ${options}` : ""})`,
        result: "texture",
        synchronous: true,
    },
    // A region of the texture's shared texels (pixels-texture.ts): each
    // region argument omitted takes the pin's default in the lowered body.
    updateTexture2DFromPixels: {
        features: [PIXELS_TEXTURE_WRITES_FEATURE],
        parameters: [
            handle("engine"),
            handle("texture"),
            { kind: "pixels" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([engine, texture, data, ...region]) =>
            updateTexture2DFromPixelsCpp(
                engine ?? "",
                texture ?? "",
                data ?? "",
                [0, 1, 2, 3].map((index) => {
                    const lane = region[index];
                    return lane === undefined
                        ? "std::nullopt"
                        : `std::optional<double>(${lane})`;
                }),
            ),
        synchronous: true,
    },
    /** Its mesh arrives through `create_mesh_from_data`: no primitive of its own, no UV2, tangents or colours. */
    createTorusKnot: {
        sceneMesh: "from-data",
        sceneMeshStreams: {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        },
        features: ["mesh:torus-knot"],
        parameters: [
            handle("engine"),
            {
                kind: "options",
                options: torusKnotOptions,
                precision: "double",
            },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_torus_knot(${engine}, bbl::TorusKnotOptions{${options ?? defaultOptionFields(TORUS_KNOT_OPTIONS, "double")}})`,
        result: "mesh",
        synchronous: true,
    },
    /**
     * The pin's factory takes no engine: a node is plain data upstream, as
     * a light is; this port keeps one record collection per engine, so
     * the node is made on the operation's engine.
     */
    createTransformNode: {
        features: ["mesh:transform-node"],
        parameters: [
            { kind: "bag", spell: (name) => name.cpp },
            ...TRANSFORM_NODE_NUMBERS.map(([, precision]): EngineArgument => ({
                kind: "number",
                precision,
            })),
        ],
        required: 1,
        spell: (engine, [name, ...numbers]) =>
            transformNodeCreationCpp(engine, name ?? "", numbers),
        result: "transform-node",
        synchronous: true,
    },
    /** A data mesh: its profile records no second UV, tangents or colours. */
    createCylinder: {
        sceneMesh: "from-data",
        sceneMeshStreams: {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        },
        features: ["mesh:cylinder"],
        parameters: [
            handle("engine"),
            { kind: "options", options: cylinderOptions, precision: "double" },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_cylinder(${engine}, bbl::CylinderOptions{${options ?? defaultOptionFields(CYLINDER_OPTIONS, "double")}})`,
        result: "mesh",
        synchronous: true,
    },
    /** A data mesh, as `createCylinder`: its options by truthiness (`CAPSULE_OPTIONS`). */
    createCapsule: {
        sceneMesh: "from-data",
        sceneMeshStreams: {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        },
        features: ["mesh:capsule"],
        parameters: [
            handle("engine"),
            { kind: "options", options: capsuleOptions, precision: "double" },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_capsule(${engine}, bbl::CapsuleOptions{${options ?? defaultOptionFields(CAPSULE_OPTIONS, "double")}})`,
        result: "mesh",
        synchronous: true,
    },
    /** A data mesh (`RIBBON`): an array literal's paths each, else the run's array of paths. */
    createRibbon: {
        features: RIBBON.features,
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                boxedFields: ["pathArray"],
                spell: (options) => {
                    for (const name of options.names ?? [])
                        if (!RIBBON.options.some((each) => each === name))
                            options.fail(RIBBON.optionsRefusal);
                    const paths =
                        options.field?.("pathArray") ??
                        options.fail(RIBBON.requiredRefusal);
                    const literal = paths.elements?.();
                    return literal
                        ? `std::vector<std::vector<bbl::Vec3d>>{${literal.map((path) => vec3PathFromField(path, "createRibbon's path")).join(", ")}}`
                        : `bbl::ir::vec3_lists<bbl::Vec3d>(${paths.boxed?.() ?? paths.fail("its pathArray is not held as a value here.")})`;
                },
            },
        ],
        required: 2,
        spellNoEngine: ([engine, paths]) =>
            RIBBON.cpp(engine ?? "", paths ?? ""),
        result: "mesh",
        sceneMesh: "from-data",
        sceneMeshStreams: {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        },
        synchronous: true,
    },
    /** A data mesh (`EXTRUDE_SHAPE`): its shape's and path's points read at run time. */
    createExtrudeShape: {
        features: EXTRUDE_SHAPE.features,
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                boxedFields: ["shape", "path"],
                spell: (options) => {
                    for (const name of options.names ?? [])
                        if (
                            !EXTRUDE_SHAPE.options.some((each) => each === name)
                        )
                            options.fail(EXTRUDE_SHAPE.optionsRefusal);
                    const path = (name: "shape" | "path"): string =>
                        vec3PathFromField(
                            options.field?.(name) ??
                                options.fail(EXTRUDE_SHAPE.requiredRefusal),
                            `createExtrudeShape's ${name}`,
                        );
                    const number = (name: "scale" | "rotation"): string =>
                        optionCpp(
                            options.field?.(name),
                            "number",
                            EXTRUDE_SHAPE.defaultOf(name),
                            `its ${name}`,
                        );
                    return [
                        path("shape"),
                        path("path"),
                        number("scale"),
                        number("rotation"),
                    ].join(", ");
                },
            },
        ],
        required: 2,
        spellNoEngine: ([engine, operands]) =>
            EXTRUDE_SHAPE.cpp(engine ?? "", [operands ?? ""]),
        result: "mesh",
        sceneMesh: "from-data",
        sceneMeshStreams: {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        },
        synchronous: true,
    },
    /**
     * A data mesh the engine reach spells whole (`POLYHEDRON`), its type
     * known at generation; the reach records its scene mesh.
     */
    createPolyhedron: {
        features: POLYHEDRON.features,
        parameters: [handle("engine"), { kind: "prepared", anywhere: true }],
        required: 1,
        spellNoEngine: () => "",
        result: "mesh",
        synchronous: true,
    },
    /** A data mesh, as `createCylinder` (`DISC_OPTIONS`). */
    createDisc: {
        sceneMesh: "from-data",
        sceneMeshStreams: {
            hasUv2: false,
            hasTangents: false,
            hasColors: false,
        },
        features: ["mesh:disc"],
        parameters: [
            handle("engine"),
            { kind: "options", options: discOptions, precision: "double" },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_disc(${engine}, bbl::DiscOptions{${options ?? defaultOptionFields(DISC_OPTIONS, "double")}})`,
        result: "mesh",
        synchronous: true,
    },
    createPlane: {
        sceneMesh: "plane",
        features: ["mesh:plane"],
        parameters: [
            handle("engine"),
            { kind: "options", options: planeOptions, precision: "float" },
        ],
        required: 1,
        spellNoEngine: ([engine, options]) =>
            `bbl::create_plane(${engine}, bbl::PlaneOptions{${options ?? defaultOptionFields(PLANE_OPTIONS, "float")}})`,
        result: "mesh",
        synchronous: true,
    },
    createIdentityMat4: mat4FactoryOperation("createIdentityMat4"),
    createTranslationMat4: mat4FactoryOperation("createTranslationMat4"),
    composeMat4: mat4FactoryOperation("composeMat4"),
    invertMat4: {
        features: ["math:mat4-create"],
        parameters: [
            {
                kind: "bag",
                typedArrayElements: ["f32", "f64"],
                spell: (matrix) =>
                    `bbl::ir::numeric_view(${matrix.cpp}, "invertMat4")`,
            },
        ],
        required: 1,
        spellNoEngine: ([matrix]) =>
            `bbl::ir::nullable_typed_value(bbl::upstream::invert_mat4(${matrix ?? ""}))`,
        value: true,
        synchronous: true,
    },
    /** Its options and limits as `physicsConstraintCpp` spells them; the engine reach checks their shape. */
    createPhysicsConstraint: {
        features: ["physics:constraints"],
        parameters: [
            handle("physics-world"),
            handle("physics-body"),
            handle("physics-body"),
            { kind: "number", precision: "double" },
            { kind: "bag", spell: physicsConstraintOptionsFromBag },
            { kind: "bag", spell: physicsConstraintLimitsFromBag },
        ],
        required: 4,
        spellNoEngine: ([world, parent, child, type, options, limits]) =>
            physicsConstraintCpp(
                world ?? "",
                parent ?? "",
                child ?? "",
                type ?? "",
                options ?? "",
                limits ?? "",
            ),
        result: "physics-constraint",
        synchronous: true,
    },
    /** Its bounds (`orthographicBoundsCpp`); the camera is the live bounds object it returns. */
    enableOrthographicCamera: {
        features: ["camera:orthographic"],
        parameters: [
            handle("camera"),
            { kind: "bag", spell: orthographicBoundsFromBag },
        ],
        required: 1,
        spell: (engine, [camera, bounds]) =>
            `bbl::enable_orthographic_camera(${engine}, ${camera}, ${
                bounds ??
                orthographicBoundsCpp(
                    "1.0",
                    ORTHOGRAPHIC_PLANES.map(() => "std::nullopt"),
                )
            })`,
        result: "camera-ortho",
        synchronous: true,
    },
    createFreeCamera: {
        ordered: true,
        features: ["camera:free"],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 2,
        spell: (engine, [position, target]) =>
            `bbl::create_free_camera(${engine}, ${position}, ${target})`,
        result: "camera",
        synchronous: true,
    },
    /** The pin's `{ x, y, z, w }` record of the quaternion (`lookDirectionQuatCpp`). */
    createQuatFromLookDirectionRH: {
        features: ["math:look-direction"],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 2,
        spellNoEngine: ([forward, up]) =>
            `[&](const auto& quaternion) { return ${siteRecordCpp(
                ["x", "y", "z", "w"],
                [0, 1, 2, 3].map(
                    (lane) => `bbl::ir::Value(quaternion[${lane}])`,
                ),
            )}; }(${lookDirectionQuatCpp(forward ?? "", up ?? "")})`,
        value: true,
        synchronous: true,
    },
    /** Its up vector the pin's default where omitted (`bankedFreeCameraCpp`). */
    createBankedFreeCamera: {
        ordered: true,
        features: ["camera:free"],
        parameters: [
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
            { kind: "vec3", precision: "double" },
        ],
        required: 2,
        spell: (engine, [position, target, up]) =>
            bankedFreeCameraCpp(engine, position ?? "", target ?? "", up),
        result: "camera",
        synchronous: true,
    },
    /** An opaque colour when the alpha is omitted. */
    createSolidTexture2D: {
        features: ["texture:file"],
        parameters: [
            handle("engine"),
            { kind: "number", precision: "float" },
            { kind: "number", precision: "float" },
            { kind: "number", precision: "float" },
            { kind: "number", precision: "float" },
        ],
        required: 4,
        spellNoEngine: ([engine, r, g, b, a]) =>
            `bbl::create_solid_texture(${engine}, ${r}, ${g}, ${b}, ${a ?? "1.0f"})`,
        result: "texture",
        held: solidTextureFileCpp,
        synchronous: true,
    },
    setFog: {
        features: ["renderer:fog"],
        parameters: [
            handle("scene"),
            { kind: "options", options: fogOptions, precision: "float" },
        ],
        required: 2,
        spellNoEngine: ([scene, options]) =>
            `bbl::set_scene_fog(${scene}, ${options})`,
        synchronous: true,
    },
    /**
     * The loader's glTF camera activation, which the asset registry records
     * (`enableGltfCameras`, its features its own); a later load takes the
     * document's cameras. The call spells nothing.
     */
    enableGltfCameras: {
        features: [],
        parameters: [],
        required: 0,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /**
     * A mesh's CPU streams as the pin's fresh record, or its triangles'
     * positions and indices (`mesh_geometry_value`); null where it
     * retained none.
     */
    getMeshGeometry: {
        features: ["mesh:geometry-access"],
        parameters: [handle("mesh")],
        required: 1,
        spell: (engine, [mesh]) =>
            `bbl::ir::mesh_geometry_value(bbl::get_mesh_geometry(${engine}, ${mesh}))`,
        value: true,
        synchronous: true,
    },
    getMeshTriangles: {
        features: ["mesh:geometry-access"],
        parameters: [handle("mesh")],
        required: 1,
        spell: (engine, [mesh]) =>
            `bbl::ir::mesh_triangles_value(bbl::get_mesh_triangles(${engine}, ${mesh}))`,
        value: true,
        synchronous: true,
    },
    /** The loader's CPU tangent retention, before the first glTF load (the engine reach checks); the call spells nothing. */
    enableGltfCpuTangents: {
        features: ["loader:gltf-cpu-tangents"],
        parameters: [],
        required: 0,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** Binary glTF 2.0 scene export (`exportSceneAsGlb(scene)` -> `Blob`). */
    exportSceneAsGlb: {
        features: ["export:gltf", "platform:web-objects"],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) =>
            `bbl::ir::make_blob_bytes(bbl::export_scene_as_glb_bytes(${scene}), "model/gltf-binary")`,
        synchronous: true,
    },
    /** A container load; one after `enableGltfCameras` takes the document's cameras (the engine reach's spelling), and a runtime Blob/ArrayBuffer uses `load_gltf_bytes`. */
    loadGltf: {
        features: ["renderer:scene"],
        parameters: [handle("engine"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: ([engine, path]) =>
            gltfLoadCpp(engine ?? "", path ?? "", false),
        result: "asset",
        synchronous: true,
    },
    /**
     * `getContainerMeshes({ entities })` (`foldNodeContainerMeshes`): a
     * container built in code over retained scene nodes, the pin's walk
     * native over their live children (`nodeContainerMeshesCpp`).
     */
    "getContainerMeshes({ entities })": {
        features: ["scene:node-transforms"],
        parameters: [
            {
                kind: "bag",
                handleListElement: "scene-node",
                spell: (entities) => {
                    const native = entities.handleList?.("scene-node");
                    if (native)
                        return `bbl::ir::engine_handle_array<bbl::SceneNodeHandle>(${native})`;
                    const elements = entities.elements?.();
                    // Of a type that holds lights too, or other than an array of handles.
                    if (!elements)
                        return `bbl::js::array_from_iterable<bbl::SceneNodeHandle>(bbl::ir::engine_handles<bbl::SceneNodeHandle>(${
                            entities.boxed?.() ??
                            entities.fail(
                                "A container's entities are an array value here.",
                            )
                        }, "a scene entity"))`;
                    return `bbl::js::Array<bbl::SceneNodeHandle>{${elements
                        .map(
                            (node) =>
                                (node.handle === "scene-node" ||
                                node.handle === "mesh" ||
                                node.handle === "transform-node"
                                    ? node.cpp
                                    : node.asHandle?.("scene-node")) ??
                                node.fail(
                                    "A container literal's entity is a scene node here.",
                                ),
                        )
                        .join(", ")}}`;
                },
            },
        ],
        required: 1,
        spell: (engine, [nodes]) =>
            `bbl::ir::engine_array(${nodeContainerMeshesCpp(engine, nodes ?? "")})`,
        value: true,
        synchronous: true,
    },
    /**
     * `getContainerMeshes(container)` of a container held as an asset: a
     * loaded one's mesh collection, which the loader filled in the walk's
     * order, or the walk of one the program made, as the program's array.
     */
    getContainerMeshes: {
        features: [],
        parameters: [handle("asset")],
        required: 1,
        spell: (engine, [asset]) =>
            `bbl::ir::engine_array(bbl::ir::asset_container_meshes(${engine}, ${asset}))`,
        value: true,
        synchronous: true,
    },
    /**
     * `bakeVat(engine, mesh, groups)`: every clip of `groups` baked, in
     * order, into one texture. The baker's own imports reach the glTF group
     * module (`stopAnimation`, its CPU `goToFrame`), so a program need not
     * have driven a clip itself.
     */
    bakeVat: {
        features: ["mesh:vat", "animation:gltf-groups"],
        parameters: [
            handle("engine"),
            handle("mesh"),
            animationGroupList("bakeVat"),
        ],
        required: 3,
        spellNoEngine: ([engine, mesh, groups]) =>
            `bbl::bake_vat(${engine}, ${mesh}, ${groups})`,
        result: "vat-bake",
        synchronous: true,
    },
    /**
     * `attachVat(engine, mesh, baked, clip?)`: the mesh deforms from the
     * baked texture alone (its live skeleton dropped); an omitted clip is
     * the bake's first.
     */
    attachVat: {
        features: ["mesh:vat"],
        parameters: [
            handle("engine"),
            handle("mesh"),
            handle("vat-bake"),
            {
                kind: "bag",
                spell: (clip) =>
                    clip.text?.() ??
                    clip.fail("attachVat's clip is a string here."),
            },
        ],
        required: 3,
        spellNoEngine: ([engine, mesh, baked, clip]) =>
            `bbl::attach_vat(${engine}, ${mesh}, ${baked}, ${clip ?? "std::nullopt"})`,
        result: "vat-handle",
        synchronous: true,
    },
    /** `setVatTime(engine, mesh, seconds)`: the settings block's clock lane. */
    setVatTime: {
        features: ["mesh:vat", "mesh:vat-time"],
        parameters: [
            handle("engine"),
            handle("mesh"),
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([engine, mesh, seconds]) =>
            `bbl::set_vat_time(${engine}, ${mesh}, ${seconds})`,
        synchronous: true,
    },
    /** `setVatInstanceStorage(engine, mesh, buffer | null)`: attaches or clears a VAT instance storage buffer. */
    setVatInstanceStorage: {
        features: ["mesh:vat", "mesh:vat-instance-storage"],
        parameters: [
            handle("engine"),
            handle("mesh"),
            {
                kind: "bag",
                boxesBag: true,
                spell: (buffer) => {
                    const boxed =
                        buffer.boxed?.() ??
                        buffer.fail(
                            "setVatInstanceStorage's buffer is held as a value here.",
                        );
                    return `([&](const bbl::ir::Value& buf) -> std::optional<bbl::StorageBufferHandle> { if (bbl::ir::is_nullish(buf)) return std::nullopt; return bbl::ir::unbox_engine<bbl::StorageBufferHandle>(buf, "a storage buffer"); }(${boxed}))`;
                },
            },
        ],
        required: 3,
        spellNoEngine: ([engine, mesh, buffer]) =>
            `bbl::set_vat_instance_storage(${engine}, ${mesh}, ${buffer})`,
        synchronous: true,
    },
    /** Its call is `SSAO_CALLS.task`'s over the task the engine reach decided (`decideSsaoTask`). */
    createSsaoTask: {
        ordered: true,
        features: [],
        parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
        required: 3,
        spellNoEngine: () => "",
        result: "task",
        synchronous: true,
    },
    loadCubeTexture: {
        features: ["texture:file"],
        parameters: [
            handle("engine"),
            { kind: "prepared" },
            { kind: "prepared" },
        ],
        required: 2,
        spellNoEngine: () => "",
        result: "cube-texture",
        synchronous: false,
    },
    prefilterCubeTexture: {
        features: ["texture:prefilter-cube"],
        parameters: [
            handle("engine"),
            handle("cube-texture"),
            { kind: "prepared" },
        ],
        required: 2,
        spell: (engine, [, cube]) =>
            `bbl::prefilter_cube_texture(${engine}, ${cube ?? ""}, true)`,
        result: "cube-texture",
        synchronous: true,
    },
    createDepthPyramid: {
        features: ["renderer:depth-pyramid"],
        parameters: [handle("engine"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        result: "depth-pyramid",
        synchronous: true,
    },
    createDepthPyramidTask: {
        ordered: true,
        features: ["renderer:depth-pyramid", "renderer:frame-graph"],
        parameters: [handle("engine"), handle("scene"), { kind: "prepared" }],
        required: 3,
        spellNoEngine: () => "",
        result: "task",
        synchronous: true,
    },
    createScreenSpaceReflectionTask: {
        ordered: true,
        features: ["renderer:ssr", "renderer:frame-graph"],
        parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
        required: 3,
        spellNoEngine: () => "",
        result: "task",
        synchronous: true,
    },
    createScreenSpaceReflectionCompositeTask: {
        ordered: true,
        features: ["renderer:ssr", "renderer:frame-graph"],
        parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
        required: 3,
        spellNoEngine: () => "",
        result: "task",
        synchronous: true,
    },
    createGenerateMipMapsTask: {
        ordered: true,
        features: ["renderer:ssr", "renderer:frame-graph"],
        parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
        required: 3,
        spellNoEngine: () => "",
        result: "task",
        synchronous: true,
    },
    createEnvironmentSpecularTextureDescription: {
        inert: true,
        features: ["renderer:ssr"],
        parameters: [],
        required: 0,
        spellNoEngine: () => "bbl::ir::Value()",
        synchronous: true,
    },
    getStandardSpecularTexture: {
        features: ["material:standard"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::ir::standard_material_texture_value(${engine}, ${material ?? ""}, true)`,
        value: true,
        synchronous: true,
    },
    getStandardOpacityTexture: {
        features: ["material:standard"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::ir::standard_material_texture_value(${engine}, ${material ?? ""}, false)`,
        value: true,
        synchronous: true,
    },
    enableScreenSpaceReflectionReducedResolution: {
        features: ["renderer:ssr"],
        parameters: [handle("task")],
        required: 1,
        spell: (engine, [task]) =>
            `bbl::enable_ssr_reduced_resolution(${engine}, ${task ?? ""})`,
        result: "ssr-reduced-resolution",
        synchronous: true,
    },
    enableVolumetricFog: {
        ordered: true,
        features: [
            "renderer:volumetric-fog",
            "material:pbr-linear-image-processing",
        ],
        parameters: [handle("scene"), handle("engine"), { kind: "prepared" }],
        required: 3,
        spellNoEngine: () => "",
        result: "volumetric-fog",
        synchronous: true,
    },
    disposeVolumetricFog: {
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog")],
        required: 1,
        spell: (engine, [fog]) =>
            `bbl::dispose_volumetric_fog(${engine}, ${fog ?? ""})`,
        synchronous: true,
    },
    enableVolumetricFogColorField: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableVolumetricFogEmissionField: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableVolumetricFogEnvironmentAmbient: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "volumetric-fog-environment-ambient",
        synchronous: true,
    },
    enableVolumetricFogFarField: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "volumetric-fog-far-field",
        synchronous: true,
    },
    enableVolumetricFogSelfShadowing: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "volumetric-fog-self-shadow",
        synchronous: true,
    },
    enableVolumetricFogShadowControls: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "volumetric-fog-shadow-controls",
        synchronous: true,
    },
    enableLinearStandardMaterials: {
        features: ["material:standard-linear"],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) =>
            `bbl::enable_linear_standard_materials(${scene ?? ""})`,
        synchronous: true,
    },
    splitLinearSceneTasks: {
        ordered: true,
        features: ["frame-graph:resources", "renderer:volumetric-fog"],
        parameters: [handle("scene"), handle("engine")],
        required: 2,
        spellNoEngine: ([scene, engineArg]) =>
            `bbl::split_linear_scene_tasks(${scene ?? ""}, ${engineArg ?? ""})`,
        result: "linear-scene-tasks",
        synchronous: true,
    },
    createMsaaResolveTask: {
        ordered: true,
        features: ["frame-graph:resources"],
        parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
        required: 2,
        spellNoEngine: () => "",
        result: "task",
        synchronous: true,
    },
    createVolumetricFogDustTask: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "task",
        synchronous: true,
    },
    enableLightCookie: {
        ordered: true,
        features: ["light:cookie"],
        parameters: [handle("scene"), handle("light"), { kind: "prepared" }],
        required: 3,
        spellNoEngine: () => "",
        result: "light-cookie",
        synchronous: true,
    },
    disableLightCookie: {
        features: [],
        parameters: [handle("scene"), handle("light-cookie")],
        required: 2,
        spellNoEngine: ([scene, cookie]) =>
            `bbl::disable_light_cookie(${scene ?? ""}, ${cookie ?? ""})`,
        synchronous: true,
    },
    enableSceneTransmission: {
        features: [
            "renderer:transmission",
            "material:pbr-linear-image-processing",
        ],
        parameters: [handle("scene"), handle("engine")],
        required: 2,
        spellNoEngine: ([scene]) =>
            `bbl::enable_scene_transmission(${scene ?? ""})`,
        synchronous: true,
    },
    createFogVolumeNoiseData: {
        ordered: true,
        features: [],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        value: true,
        synchronous: true,
    },
    createFogVolumeDensityTexture: {
        ordered: true,
        features: [],
        parameters: [handle("engine"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        result: "texture",
        synchronous: true,
    },
    createFogVolume: {
        ordered: true,
        features: [],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "fog-volume",
        synchronous: true,
    },
    enableVolumetricFogVolumes: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableVolumetricFogLights: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableVolumetricFogClusteredLights: {
        ordered: true,
        features: ["renderer:volumetric-fog", "light:clustered"],
        parameters: [
            handle("volumetric-fog"),
            handle("clustered-light-container"),
            { kind: "prepared" },
        ],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enableVolumetricFogTransparency: {
        ordered: true,
        features: ["renderer:volumetric-fog"],
        parameters: [handle("volumetric-fog")],
        required: 1,
        spell: (engine, [fog]) =>
            `bbl::enable_volumetric_fog_transparency(${engine}, ${fog ?? ""})`,
        synchronous: true,
    },
    enablePcfReceiverPlaneBias: {
        ordered: true,
        features: ["shadow:pcf"],
        parameters: [handle("shadow-generator")],
        required: 1,
        spell: (engine, [generator]) =>
            `bbl::enable_pcf_receiver_plane_bias(${engine}, ${generator ?? ""})`,
        synchronous: true,
    },
    renderFrame: {
        features: ["core"],
        parameters: [handle("engine"), { kind: "number", precision: "double" }],
        required: 2,
        spellNoEngine: ([engine, delta]) =>
            `bbl::render_frame_step(${engine ?? ""}, ${delta ?? "0.0"})`,
        synchronous: true,
    },
    /** The task's half-resolution settings, installed once (`SSAO_CALLS.enabler`). */
    enableSsaoHalfResolution: {
        features: [],
        parameters: [handle("task")],
        required: 1,
        spell: (engine, [task]) =>
            SSAO_CALLS.enabler("half-resolution", engine, task ?? ""),
        result: "ssao-half-resolution",
        synchronous: true,
    },
    /** The task's motion-pruning settings, installed once (`SSAO_CALLS.enabler`). */
    enableSsaoMotionPruning: {
        features: [],
        parameters: [handle("task")],
        required: 1,
        spell: (engine, [task]) =>
            SSAO_CALLS.enabler("motion-pruning", engine, task ?? ""),
        result: "ssao-motion-pruning",
        synchronous: true,
    },
    /** Links PBR SSAO to TAA projection jitter (`SSAO_CALLS.taa`). */
    enableSsaoTaa: {
        features: [],
        parameters: [handle("task"), handle("task"), handle("task")],
        required: 3,
        spell: (engine, [ao, geometry, taa]) =>
            SSAO_CALLS.taa(engine, ao ?? "", geometry ?? "", taa ?? ""),
        synchronous: true,
    },
    resetSsaoTemporal: {
        features: [],
        parameters: [handle("ssao-temporal")],
        required: 1,
        spell: (engine, [settings]) =>
            SSAO_CALLS.resetTemporal(engine, settings ?? ""),
        synchronous: true,
    },
    /**
     * Its promise is `SSAO_CALLS.pbr`'s, which the engine reach prepares
     * with the plugin it records; it settles on the realm's loop.
     */
    enablePbrSsao: {
        features: [
            "material:pbr",
            "material:plugins",
            "material:plugin-index",
            "material:plugin-textures",
        ],
        parameters: [handle("scene"), handle("task"), { kind: "absorbed" }],
        required: 2,
        spellNoEngine: () => "",
        value: true,
        synchronous: false,
    },
    /** The realm engine's submitted GPU work, a promise (`gpuIdleCpp`); the engine reach refuses it outside a realm. */
    waitForGpuIdle: {
        features: ["engine:gpu-retirement"],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) =>
            `bbl::ir::promise_void(${gpuIdleCpp(engine ?? "")})`,
        value: true,
        synchronous: false,
    },
    computeProceduralSkySunColor: {
        features: ["environment:sky-atmosphere"],
        parameters: [proceduralSkyOptionsBag()],
        required: 1,
        spellNoEngine: ([options]) =>
            `[](const std::vector<double>& color) { return bbl::ir::tuple_value(bbl::js::Tuple<3>{color[0], color[1], color[2]}); }(bbl::compute_procedural_sky_sun_color(${options}))`,
        value: true,
        synchronous: true,
    },
    /** Its brdf, packaged at generation, is the engine reach's, which spells it whole. */
    loadProceduralSkyEnvironment: {
        features: ["environment:procedural-sky"],
        parameters: [handle("scene"), { kind: "absorbed" }],
        required: 2,
        spellNoEngine: () => "",
        value: true,
        synchronous: false,
    },
    updateProceduralSkyEnvironment: {
        features: ["environment:procedural-sky"],
        parameters: [
            handle("procedural-sky-environment"),
            proceduralSkyOptionsBag(),
        ],
        required: 2,
        spellNoEngine: ([environment, options]) =>
            `bbl::ir::promise_value(bbl::update_procedural_sky_environment(${environment}, ${options}), [](bool updated) { return bbl::ir::Value(updated); })`,
        value: true,
        synchronous: false,
    },
    /** Its data's typed-array kinds are the engine reach's, which spells it whole from its operands. */
    updateStorageBuffer: {
        features: [],
        parameters: [
            handle("engine"),
            handle("storage-buffer"),
            { kind: "prepared", anywhere: true },
            { kind: "prepared", anywhere: true },
        ],
        required: 3,
        spellNoEngine: () => "",
        synchronous: true,
    },
    disposeStorageBuffer: {
        features: [],
        parameters: [handle("storage-buffer")],
        required: 1,
        spell: (engine, [buffer]) =>
            storageBufferDisposeCpp(engine, buffer ?? ""),
        synchronous: true,
    },
    readStorageBuffer: {
        features: ["compute:storage-readback"],
        parameters: [
            handle("storage-buffer"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 1,
        spellNoEngine: ([buffer, offset, length]) =>
            `bbl::ir::promise_value(${storageReadbackCpp(buffer ?? "", [optionalDouble(offset), optionalDouble(length)])}, [](const bbl::js::ArrayBuffer& bytes) { return bbl::ir::array_buffer_value(bytes); })`,
        value: true,
        synchronous: false,
    },
    waitForGpuResourceRetirements: {
        features: ["engine:gpu-retirement"],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) =>
            `bbl::ir::promise_void(${gpuResourceRetirementsCpp(engine ?? "")})`,
        value: true,
        synchronous: false,
    },
    setShadowGeneratorEnabled: {
        features: ["shadow:pcf"],
        parameters: [
            handle("shadow-generator"),
            {
                kind: "bag",
                spell: (enabled) =>
                    enabled.boolean?.() ??
                    enabled.fail(
                        "A shadow generator's switch is a boolean here.",
                    ),
            },
        ],
        required: 2,
        spell: (engine, [generator, enabled]) =>
            shadowGeneratorEnabledCpp(engine, generator ?? "", enabled ?? ""),
        synchronous: true,
    },
    markMeshRenderableDirty: {
        features: ["renderer:scene"],
        parameters: [handle("mesh")],
        required: 1,
        spell: (engine, [mesh]) => meshRenderableDirtyCpp(engine, mesh ?? ""),
        synchronous: true,
    },
    /**
     * `loadSplat(scene, url)`: the cloud at the packaged path the engine
     * reach prepared, a scene renderable as a loaded glTF is. The shader
     * plugins a third argument lists compose the splat stages at
     * generation and spell nothing.
     */
    loadSplat: {
        features: ["loader:splat", "renderer:scene"],
        parameters: [
            handle("scene"),
            { kind: "prepared" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: ([scene, path]) => `bbl::load_splat(${scene}, ${path})`,
        result: "splat-mesh",
        synchronous: true,
    },
    /**
     * `bakeCurrentTransformIntoVertices(splat)`: the cloud's rows through
     * its world matrix, its TRS reset; reaching it keeps the row buffer.
     */
    bakeCurrentTransformIntoVertices: {
        features: ["loader:splat-bake"],
        parameters: [handle("splat-mesh")],
        required: 1,
        spell: (engine, [splat]) =>
            `bbl::bake_current_transform_into_vertices(${engine}, ${splat})`,
        synchronous: true,
    },
    /**
     * The pin's processor over a loaded texture, run at generation: its
     * image (`processedAreaLightImageCpp`, which the engine reach spells)
     * typed as the pin's `Texture2D`, held only where a light's
     * `emissionTexture` store takes it whole (the reach refuses another use).
     */
    processAreaLightTexture: {
        features: ["light:rect-area-emission"],
        parameters: [handle("engine"), handle("texture")],
        required: 2,
        spellNoEngine: () => "",
        result: "texture",
        synchronous: true,
    },
    /** Its file or render texture arm is `standardEmissiveTextureCpp`'s, which the engine reach chooses. */
    setStandardEmissiveTexture: {
        features: [],
        parameters: [handle("material"), handle("texture")],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** Its features, file and options are `registerBabylonLoad`'s. */
    loadBabylon: {
        features: [],
        parameters: [
            handle("engine"),
            { kind: "prepared" },
            { kind: "prepared" },
        ],
        required: 2,
        spellNoEngine: ([engine, path, options]) =>
            babylonLoadCpp(
                engine ?? "",
                path ?? "",
                options ?? babylonLoadOptionsCpp("true", "true"),
            ),
        result: "asset",
        synchronous: true,
    },
    /** Its features and the options value are `hdrEnvironmentLoad`'s. */
    loadHdrEnvironment: {
        features: [],
        parameters: [
            handle("scene"),
            { kind: "prepared" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: ([scene, options]) =>
            `bbl::load_hdr_environment(${scene}, ${options})`,
        synchronous: true,
    },
    /** Its features and the options value are `ddsEnvironmentLoad`'s. */
    loadDdsEnvironment: {
        features: [],
        parameters: [
            handle("scene"),
            { kind: "prepared" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: ([scene, options]) =>
            `bbl::load_dds_environment(${scene}, ${options})`,
        synchronous: true,
    },
    /**
     * src/scene/transform-node.ts's deep clone of a scene node, whichever
     * node it is at run time (a mesh, a transform node, an imported root):
     * `clone_scene_node` routes it as the pin's `"_gpu" in src` arm does.
     */
    cloneTransformNode: {
        features: ["scene:node-transforms"],
        parameters: [handle("scene-node")],
        required: 1,
        spell: (engine, [node]) => `bbl::clone_scene_node(${engine}, ${node})`,
        result: "scene-node",
        cloneOf: 0,
        synchronous: true,
    },
    /**
     * src/mesh/hierarchy-instance-pool.ts's pool over a cloned imported
     * root's hierarchy: the clone's container, which
     * native checks at run time; the engine reach proves the clone. The pin
     * links the hierarchy before it snapshots mesh worlds; native loading
     * flattened it, and the scene core owns the matrix helpers.
     */
    createHierarchyInstancePool: {
        features: [
            "mesh:thin-instances",
            "mesh:thin-instances-dynamic",
            "mesh:parenting",
        ],
        parameters: [
            handle("scene-node"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [root, capacity]) =>
            `bbl::create_hierarchy_instance_pool(${engine}, bbl::cloned_asset_container(${root}), ${capacity})`,
        result: "hierarchy-instance-pool",
        synchronous: true,
    },
    /** A pool instance's matrix, added (its index answered) or replaced. */
    addHierarchyInstance: {
        features: [],
        parameters: [
            handle("hierarchy-instance-pool"),
            { kind: "typed-array", element: "f32" },
        ],
        required: 2,
        spell: (engine, [pool, matrix]) =>
            `bbl::add_hierarchy_instance(${engine}, ${pool}, ${matrix})`,
        primitive: "number",
        synchronous: true,
    },
    setHierarchyInstanceMatrix: {
        features: [],
        parameters: [
            handle("hierarchy-instance-pool"),
            { kind: "number", precision: "double" },
            { kind: "typed-array", element: "f32" },
        ],
        required: 3,
        spell: (engine, [pool, index, matrix]) =>
            `bbl::set_hierarchy_instance_matrix(${engine}, ${pool}, ${index}, ${matrix})`,
        synchronous: true,
    },
    /** A pool's visible count, or one instance removed. */
    setHierarchyInstanceCount: {
        features: [],
        parameters: [
            handle("hierarchy-instance-pool"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [pool, count]) =>
            `bbl::set_hierarchy_instance_count(${engine}, ${pool}, ${count})`,
        synchronous: true,
    },
    removeHierarchyInstance: {
        features: [],
        parameters: [
            handle("hierarchy-instance-pool"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [pool, index]) =>
            `bbl::remove_hierarchy_instance(${engine}, ${pool}, ${index})`,
        synchronous: true,
    },
    /**
     * src/scene/set-environment-rotation.ts's Y rotation, which native
     * carries in its scene's EnvironmentState: the shared scene block and
     * the composed IBL shader consume it (`ENVIRONMENT_ROTATION`).
     */
    setEnvironmentRotation: {
        ordered: true,
        features: [],
        parameters: [handle("scene"), { kind: "number", precision: "float" }],
        required: 2,
        spellNoEngine: ([scene, angle]) =>
            `${scene}.environment.rotation_y = ${angle}`,
        synchronous: true,
    },
    /** Its features and the options struct are `environmentLoad`'s. */
    loadEnvironment: {
        features: [],
        parameters: [
            handle("scene"),
            { kind: "prepared" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: ([scene, options]) =>
            `bbl::load_environment(${scene}, bbl::EnvironmentOptions{${options}})`,
        synchronous: true,
    },
    /** Its candidate containers are the engine reach's (`compressedTextureLoadCpp`). */
    loadKtxTexture2D: {
        features: ["texture:compressed"],
        parameters: [
            handle("engine"),
            { kind: "absorbed" },
            { kind: "absorbed" },
        ],
        required: 3,
        spellNoEngine: () => "",
        result: "texture",
        synchronous: true,
    },
    registerNodeParticleSet2D: particleSprite2DRegistration,
    registerNodeParticleSet2DWithBlendModes: particleSprite2DRegistration,
    /** Its `.basis` file, transcoded at generation, is the engine reach's (`compressedTextureLoadCpp`). */
    loadBasisTexture2D: {
        features: ["texture:compressed"],
        parameters: [handle("engine"), { kind: "absorbed" }],
        required: 2,
        spellNoEngine: () => "",
        result: "texture",
        synchronous: true,
    },
    /**
     * The file, sampler and upload flags are `texture2DLoadSpelling`'s. In an
     * application realm, a load an await takes is the realm loader's promise
     * (the engine reach's `realmTextureLoadCpp`).
     */
    loadTexture2D: {
        features: ["texture:file"],
        parameters: [
            handle("engine"),
            { kind: "prepared" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: ([engine, load]) =>
            `bbl::load_file_texture(${engine}, ${load})`,
        result: "texture",
        synchronous: true,
    },
    /**
     * A KTX2 texture loaded in the window application: a packaged file, or
     * an object URL, whose bytes select the chain generation transcoded
     * from the same bytes in a packaged file (`object_url_ktx2_path`); the
     * engine reach spells it whole (`realmLoadCpp`), a promise of the
     * texture.
     */
    loadKtx2Texture2D: {
        features: ["texture:compressed", "texture:ktx2"],
        parameters: [
            handle("engine"),
            { kind: "absorbed" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: () => "",
        value: true,
        synchronous: false,
    },
    /**
     * The pin's per-mesh opacity, lowered whole (`lowering/mesh-opacity.ts`);
     * composition decorates the targets a call can reach
     * (`recordMeshOpacityTarget`).
     */
    setMeshOpacity: {
        features: ["mesh:opacity"],
        parameters: [handle("mesh"), { kind: "number", precision: "double" }],
        required: 2,
        spell: (engine, [mesh, opacity]) =>
            `bbl::set_mesh_opacity(${engine}, ${mesh}, ${opacity})`,
        synchronous: true,
    },
    /**
     * src/material/pbr/set-emissive.ts: the linear-RGB emissive colour on
     * the field the glTF emissiveFactor writes; its channels, where
     * generation knows them, recorded on the scene-code PBR material
     * (`recordScenePbrEmissive`), whose emissive extension detects them.
     */
    setPbrEmissive: {
        features: [],
        parameters: [handle("material"), { kind: "color3" }],
        required: 2,
        spell: (engine, [material, color]) =>
            `bbl::set_pbr_emissive(${engine}, ${material}, ${color})`,
        synchronous: true,
    },
    setPbrClearCoat: pbrLayerOperation("bbl::set_pbr_clearcoat"),
    setPbrIridescence: pbrLayerOperation("bbl::set_pbr_iridescence"),
    /**
     * src/material/pbr/set-unlit.ts: the flag, the fragment extension and,
     * where the call passes one, the linear-RGB tint the fragment
     * multiplies the base colour by (the pin guards that store). The
     * setters are emitted into the PBR material factory's own unit, so a
     * scene that only stamps a loaded material still reaches it.
     */
    setPbrUnlit: {
        features: ["material:pbr"],
        parameters: [handle("material"), { kind: "color3", known: true }],
        required: 1,
        spell: (engine, [material, tint]) =>
            `bbl::set_pbr_unlit(${engine}, ${material}${tint ? `, ${tint}` : ""})`,
        synchronous: true,
    },
    /**
     * src/material/pbr/set-alpha-cutoff.ts: stamps `mat._alphaCutOff` and
     * registers the alpha-test extension (`recordPbrAlphaCutoff`).
     */
    setPbrAlphaCutoff: {
        features: ["material:pbr-alpha-cutoff"],
        parameters: [
            handle("material"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [material, cutoff]) =>
            `bbl::set_pbr_alpha_cutoff(${engine}, ${material}, ${cutoff})`,
        synchronous: true,
    },
    /** Its call is `pbrSubsurfaceCall`'s, which the engine reach prepares. */
    setPbrSubsurface: {
        features: [],
        parameters: [handle("material"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** Its call is `PBR_METALLIC_REFLECTANCE`'s, which the engine reach prepares. */
    setPbrMetallicReflectance: {
        features: [],
        parameters: [handle("material"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    setPbrSheen: pbrLayerOperation("bbl::set_pbr_sheen"),
    /**
     * Its setters' one effect is `markMaterialUboDirty`, which generation
     * settles for every write it knows: a step it consumes whole.
     */
    installPbrTracking: {
        features: ["material:tracking"],
        parameters: [handle("material")],
        required: 1,
        spellNoEngine: () => "",
        generation: true,
        synchronous: true,
    },
    setPbrAnisotropy: pbrLayerOperation("bbl::set_pbr_anisotropy"),
    /**
     * The target's spelling (`alphaToCoverageCpp`), which the engine reach
     * prepares for the target it knows: a shader material's call here.
     */
    setAlphaToCoverage: {
        features: [],
        parameters: [
            { kind: "prepared", anywhere: true },
            { kind: "prepared", anywhere: true },
        ],
        required: 2,
        spell: (engine, [material, enabled]) =>
            alphaToCoverageCpp("shader", engine, material ?? "", enabled ?? ""),
        synchronous: true,
    },
    /** Its selection the node material's emitters (`selectedBlockEmitters`). */
    createNodeMaterialBlockLoader: generationStep(1),
    /**
     * The snippet id is empty (the graph travels through `json`); the
     * options' graph, registered at generation, is the variant index
     * `nodeMaterialCreation` spells.
     */
    parseNodeMaterialFromSnippet: {
        features: ["material:node", "renderer:scene"],
        parameters: [
            handle("engine"),
            { kind: "absorbed" },
            { kind: "prepared" },
        ],
        required: 3,
        spellNoEngine: ([engine, , material]) =>
            `bbl::create_node_material(${engine}, ${material})`,
        result: "material",
        synchronous: true,
    },
    /**
     * Its frame sources read at run time and its pack options, the whole
     * call the engine reach prepares (`SPRITE_ATLAS_FROM_FRAMES`).
     */
    createSpriteAtlasFromFrames: {
        features: ["sprite:2d"],
        parameters: [
            handle("engine"),
            { kind: "prepared", anywhere: true },
            { kind: "prepared", anywhere: true },
        ],
        required: 2,
        spellNoEngine: ([engine, frames, options]) =>
            SPRITE_ATLAS_FROM_FRAMES.callCpp(
                engine ?? "",
                frames ?? "",
                options ?? "",
            ),
        result: "sprite-atlas",
        synchronous: true,
    },
    /** The atlas's path and its `spriteAtlasLoadOptionsCpp` options, prepared. */
    loadSpriteAtlas: {
        features: ["sprite:2d"],
        parameters: [
            handle("engine"),
            { kind: "prepared" },
            { kind: "prepared" },
        ],
        required: 3,
        spellNoEngine: ([engine, path, options]) =>
            `bbl::load_sprite_atlas(${engine}, ${path}, ${options})`,
        result: "sprite-atlas",
        synchronous: true,
    },
    /** Its options prepared at its site (`sprite2DLayerOptionsCpp`), the same wherever it runs. */
    createSprite2DLayer: {
        features: ["sprite:2d"],
        parameters: [
            handle("sprite-atlas"),
            { kind: "prepared", anywhere: true },
        ],
        required: 1,
        spell: (engine, [atlas, options]) =>
            `bbl::create_sprite_2d_layer(${engine}, ${atlas}, ${options})`,
        result: "sprite-layer",
        synchronous: true,
    },
    addSprite2DIndex: {
        features: ["sprite:2d"],
        parameters: [
            handle("sprite-layer"),
            {
                kind: "bag",
                spell: (props) =>
                    sprite2DPropsFromBag(props, "addSprite2DIndex"),
            },
        ],
        required: 2,
        spell: (engine, [layer, props]) =>
            `bbl::add_sprite_2d_index(${engine}, ${layer}, ${props})`,
        primitive: "number",
        synchronous: true,
    },
    /**
     * A plain value: null, or the hit's record, its layer's handle boxed
     * (`SPRITE_2D_HIT`).
     */
    pickSprite2D: {
        features: ["sprite:2d"],
        parameters: [
            engineHandleList(
                "pickSprite2D",
                "layers",
                "sprite-layer",
                "bbl::Sprite2DLayerHandle",
                "a sprite layer",
            ),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spell: (engine, [layers, x, y]) =>
            hitRecordValueCpp(
                SPRITE_2D_HIT,
                `bbl::pick_sprite_2d(${engine}, ${layers}, ${x}, ${y})`,
            ),
        value: true,
        synchronous: true,
    },
    /**
     * The canvas press bridge and the picker a pointer-receiving graph
     * takes (`scene-flow-graph-pointer.ts`); awaited upstream, its value
     * void.
     */
    enableFlowGraphPointerPicking: {
        features: ["flow-graph:interactivity", "picking:gpu"],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) =>
            `bbl::enable_flow_graph_pointer_picking(${scene})`,
        synchronous: true,
    },
    /**
     * A text data's new text, laid out at run time: the engine reach makes
     * every text data live (`promoteLiveTextData`). Its colour form is
     * not spelled yet.
     */
    updateDefaultTextData: {
        features: ["text:layout"],
        parameters: [
            handle("text-data"),
            {
                kind: "bag",
                spell: (text) =>
                    text.text?.() ??
                    text.fail("updateDefaultTextData's text is a string here."),
            },
        ],
        required: 2,
        spellNoEngine: ([data, text]) =>
            `bbl::update_default_text_data(${data}, ${text})`,
        synchronous: true,
    },
    /** A plain value: null, or the hit's record (`BILLBOARD_SPRITE_HIT`). */
    pickBillboardSprite: {
        features: ["picking:gpu", "picking:billboard"],
        parameters: [
            handle("scene"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spell: (engine, [scene, x, y]) =>
            hitRecordValueCpp(
                BILLBOARD_SPRITE_HIT,
                `bbl::pick_billboard_sprite(${engine}, ${scene}, ${x}, ${y})`,
            ),
        value: true,
        synchronous: true,
    },
    createPickingRay: {
        features: ["picking:ray"],
        parameters: [
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            { kind: "typed-array", element: "f32" },
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 5,
        spellNoEngine: (args) =>
            hitRecordValueCpp(
                PICKING_RAY.hit,
                PICKING_RAY.create(args.map((each) => each ?? "")),
            ),
        value: true,
        synchronous: true,
    },
    getViewMatrix: cameraMatrixOperation("getViewMatrix"),
    getProjectionMatrix: cameraMatrixOperation("getProjectionMatrix"),
    getViewProjectionMatrix: cameraMatrixOperation("getViewProjectionMatrix"),
    getEffectiveAspectRatio: {
        features: [CAMERA_MATRIX_FEATURE],
        parameters: [
            handle("camera"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spell: (engine, [camera, width, height]) =>
            `bbl::upstream::effective_aspect_ratio(${recordAt(`${engine}.cameras`, camera ?? "")}, ${width ?? "1.0"}, ${height ?? "1.0"})`,
        primitive: "number",
        synchronous: true,
    },
    /** A plain value: the pin's `{ x, y, z }` record (`cameraPositionCpp`). */
    getCameraPosition: {
        features: [],
        parameters: [handle("camera")],
        required: 1,
        spell: (engine, [camera]) =>
            `[&](const bbl::Vec3d eye) { static const bbl::ir::Shape& shape = bbl::ir::Shape::literal({"x", "y", "z"}); return bbl::ir::make_object(shape, {bbl::ir::Value(eye.x), bbl::ir::Value(eye.y), bbl::ir::Value(eye.z)}); }(${cameraPositionCpp(engine, camera ?? "")})`,
        value: true,
        synchronous: true,
    },
    /** Its patch: a field it does not name keeps the slot's (`Sprite2DProps`). */
    updateSprite2DIndex: {
        features: ["sprite:2d"],
        parameters: [
            handle("sprite-layer"),
            { kind: "number", precision: "double" },
            {
                kind: "bag",
                spell: (props) => sprite2DPropsFromBag(props, undefined),
            },
        ],
        required: 3,
        spell: (engine, [layer, index, props]) =>
            `bbl::update_sprite_2d_index(${engine}, ${layer}, ${index}, ${props})`,
        synchronous: true,
    },
    /** Records the pure sprite vertex program (`recordPureSpriteVertex`). */
    createSpriteRenderer: {
        ordered: true,
        features: ["sprite:2d", "renderer:sprite"],
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                spell: (options) => spriteRendererOptionsFromBag(options),
            },
        ],
        required: 2,
        spellNoEngine: ([surface, options]) =>
            `bbl::create_sprite_renderer(${surface}, ${options})`,
        result: "sprite-renderer",
        synchronous: true,
    },
    /** A Sprite2D sprite by stable id: the pin's `Sprite2DHandle` record (`sprite2DHandleRecordCpp`). */
    addSprite2D: {
        features: ["sprite:2d"],
        parameters: [
            handle("sprite-layer"),
            {
                kind: "bag",
                spell: (props) => sprite2DPropsFromBag(props, "addSprite2D"),
            },
        ],
        required: 2,
        spell: (engine, [layer, props]) =>
            `[&](const bbl::Sprite2DLayerHandle layer) { return ${sprite2DHandleRecordCpp("layer", `bbl::add_sprite_2d(${engine}, layer, ${props})`)}; }(${layer})`,
        value: true,
        synchronous: true,
    },
    /** Its patch over the slot the id names now (`Sprite2DProps`). */
    updateSprite2D: {
        features: ["sprite:2d"],
        parameters: [
            SPRITE_2D_HANDLE,
            {
                kind: "bag",
                spell: (props) => sprite2DPropsFromBag(props, undefined),
            },
        ],
        required: 2,
        spell: (engine, [handle, props]) =>
            sprite2DHandleCpp(
                handle ?? "",
                (layer, id) =>
                    `bbl::update_sprite_2d_id(${engine}, ${layer}, ${id}, ${props})`,
            ),
        synchronous: true,
    },
    /** The slot the id names now, which a removal or a Y-sort moves. */
    getSprite2DHandleIndex: {
        features: ["sprite:2d"],
        parameters: [SPRITE_2D_HANDLE],
        required: 1,
        spell: (engine, [handle]) =>
            sprite2DHandleCpp(
                handle ?? "",
                (layer, id) =>
                    `bbl::sprite_2d_handle_index(${engine}, ${layer}, ${id})`,
            ),
        primitive: "number",
        synchronous: true,
    },
    /**
     * The layer's Y-sort, the pin's opt-in: its state record, the bias
     * the pin resolves (`options.defaultBias ?? 0`).
     */
    enableSprite2DYSort: {
        features: ["sprite:2d", "sprite:2d-y-sort"],
        parameters: [
            handle("sprite-layer"),
            {
                kind: "bag",
                spell: (options) => {
                    for (const name of options.names ??
                        options.fail(
                            "its options are spelled from an object literal only.",
                        ))
                        if (name !== "defaultBias")
                            options.fail(
                                "enableSprite2DYSort takes defaultBias.",
                            );
                    return optionCpp(
                        options.field?.("defaultBias"),
                        "number",
                        "0.0",
                        "A Y-sort's default bias",
                    );
                },
            },
        ],
        required: 1,
        spell: (engine, [layer, bias]) =>
            `[&](const bbl::Sprite2DLayerHandle layer) { static_cast<void>(bbl::enable_sprite_2d_y_sort(${engine}, layer, ${bias ? `std::optional<double>{${bias}}` : "std::nullopt"})); return bbl::ir::make_object(bbl::ir::Shape::literal({"layer", "defaultBias", "enabled"}), {bbl::ir::box_engine<bbl::Sprite2DLayerHandle>(layer), bbl::ir::Value(${bias || "0.0"}), bbl::ir::Value(true)}); }(${layer})`,
        value: true,
        synchronous: true,
    },
    setSprite2DYSortHandleBias: {
        features: ["sprite:2d", "sprite:2d-y-sort"],
        parameters: [SPRITE_2D_HANDLE, { kind: "number", precision: "double" }],
        required: 2,
        spell: (engine, [handle, bias]) =>
            sprite2DHandleCpp(
                handle ?? "",
                (layer, id) =>
                    `bbl::set_sprite_2d_y_sort_bias_id(${engine}, ${layer}, ${id}, ${bias})`,
            ),
        synchronous: true,
    },
    clearSprite2DLayer: {
        features: ["sprite:2d"],
        parameters: [handle("sprite-layer")],
        required: 1,
        spell: (engine, [layer]) =>
            `bbl::clear_sprite_2d_layer(${engine}, ${layer})`,
        synchronous: true,
    },
    /** A standalone renderer's layer list, which its pass is rebuilt from (depth "none" only, `SPRITE_RENDERER_DEPTH_REFUSAL`). */
    addSpriteRendererLayer: {
        features: ["renderer:sprite"],
        parameters: [handle("sprite-renderer"), handle("sprite-layer")],
        required: 2,
        spell: (engine, [renderer, layer]) =>
            `bbl::add_sprite_renderer_layer(${engine}, ${renderer}, ${layer})`,
        synchronous: true,
    },
    /** Whether the layer was the renderer's. */
    removeSpriteRendererLayer: {
        features: ["renderer:sprite"],
        parameters: [handle("sprite-renderer"), handle("sprite-layer")],
        required: 2,
        spell: (engine, [renderer, layer]) =>
            `bbl::ir::Value(bbl::remove_sprite_renderer_layer(${engine}, ${renderer}, ${layer}))`,
        value: true,
        synchronous: true,
    },
    /** Sprite frame animations stepped together; its options are not reached (`SPRITE_ANIMATION_MANAGER_OPTIONS_REFUSAL`). */
    createSpriteAnimationManager: {
        features: ["sprite:animation"],
        parameters: [
            {
                kind: "bag",
                spell: (options) =>
                    (
                        options.names ??
                        options.fail(
                            "its options are spelled from an object literal only.",
                        )
                    ).length > 0
                        ? options.fail(SPRITE_ANIMATION_MANAGER_OPTIONS_REFUSAL)
                        : "",
            },
        ],
        required: 0,
        spell: (engine) =>
            `bbl::upstream::create_sprite_animation_manager(${engine})`,
        result: "sprite-animation-manager",
        synchronous: true,
    },
    playSprite2DAnimation: {
        features: ["sprite:animation"],
        parameters: spriteAnimationParameters(SPRITE_2D_HANDLE),
        required: 6,
        spell: (engine, [manager, handle, from, to, loop, delay, remove]) =>
            sprite2DHandleCpp(handle ?? "", (layer, id) =>
                spriteFrameAnimationCpp(
                    engine,
                    manager ?? "",
                    `bbl::SpriteAnimationTarget{bbl::SpriteAnimationTargetKind::sprite_2d, ${layer}, ${id}, {}}`,
                    [from, to, loop, delay, remove],
                ),
            ),
        synchronous: true,
    },
    playBillboardSpriteAnimation: {
        features: ["sprite:animation"],
        parameters: spriteAnimationParameters(handle("billboard-sprite")),
        required: 6,
        spell: (engine, [manager, sprite, from, to, loop, delay, remove]) =>
            spriteFrameAnimationCpp(
                engine,
                manager ?? "",
                `bbl::SpriteAnimationTarget{bbl::SpriteAnimationTargetKind::billboard, {}, 0u, ${sprite}}`,
                [from, to, loop, delay, remove],
            ),
        synchronous: true,
    },
    updateSpriteAnimationManager: {
        features: ["sprite:animation"],
        parameters: [
            handle("sprite-animation-manager"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [manager, delta]) =>
            `bbl::upstream::update_sprite_animation_manager(${engine}, ${manager}, ${delta})`,
        synchronous: true,
    },
    clearBillboardSprites: {
        features: ["sprite:billboard"],
        parameters: [handle("billboard-system")],
        required: 1,
        spell: (engine, [system]) =>
            clearBillboardSpritesCpp(engine, system ?? ""),
        synchronous: true,
    },
    addBillboardSprite: {
        features: ["sprite:billboard"],
        parameters: [
            handle("billboard-system"),
            {
                kind: "bag",
                spell: (props) =>
                    billboardPropsFromBag(props, "addBillboardSprite"),
            },
        ],
        required: 2,
        spell: (engine, [system, props]) =>
            `bbl::add_billboard_sprite(${engine}, ${system}, ${props})`,
        result: "billboard-sprite",
        synchronous: true,
    },
    /** A sprite's props patch, each unnamed field the slot's own. */
    updateBillboardSprite: {
        features: ["sprite:billboard"],
        parameters: [
            handle("billboard-sprite"),
            {
                kind: "bag",
                spell: (props) =>
                    billboardPropsFromBag(props, "updateBillboardSprite"),
            },
        ],
        required: 2,
        spell: (engine, [sprite, props]) =>
            `bbl::update_billboard_sprite(${engine}, ${sprite}, ${props})`,
        synchronous: true,
    },
    removeBillboardSprite: {
        features: ["sprite:billboard"],
        parameters: [handle("billboard-sprite")],
        required: 1,
        spell: (engine, [sprite]) =>
            `bbl::remove_billboard_sprite(${engine}, ${sprite})`,
        synchronous: true,
    },
    /** The pin's character controller over a world (`CHARACTER_CONTROLLER`). */
    createPhysicsCharacterController: {
        features: CHARACTER_CONTROLLER.features,
        parameters: [
            handle("physics-world"),
            { kind: "vec3", precision: "double" },
            {
                kind: "bag",
                spell: (bag) => {
                    for (const name of bag.names ?? [])
                        if (
                            !(
                                CHARACTER_CONTROLLER.options as readonly string[]
                            ).includes(name)
                        )
                            bag.fail(CHARACTER_CONTROLLER.optionsRefusal);
                    return CHARACTER_CONTROLLER.optionsCpp((name) => {
                        const field = bag.field?.(name);
                        return (
                            field &&
                            spelledNumber(
                                field,
                                `A character controller's ${name}`,
                            )
                        );
                    });
                },
            },
        ],
        required: 3,
        spellNoEngine: ([world, position, options]) =>
            CHARACTER_CONTROLLER.createCpp(
                world ?? "",
                position ?? "",
                options ?? "",
            ),
        result: "physics-character-controller",
        synchronous: true,
    },
    /**
     * `controller.onTriggerCollisionObservable.add(handler)`: the handler
     * takes each `CharacterCollisionEvent` (`PHYSICS_EVENT_INFO`). No
     * export names it: the engine stage rewrites the call to this
     * operation (`characterTriggerSubscriptions`); the remover it returns is
     * not reached.
     */
    characterControllerTriggerCollision: {
        features: [],
        parameters: [
            handle("physics-character-controller"),
            {
                kind: "event-callback",
                event: PHYSICS_EVENT_INFO.character.type,
                value: (record) =>
                    physicsInfoValueCpp(
                        PHYSICS_EVENT_INFO.character.fields,
                        record,
                    ),
            },
        ],
        required: 2,
        spellNoEngine: ([controller, callback]) =>
            `static_cast<void>(${CHARACTER_CONTROLLER.observerAddCpp(controller ?? "", callback ?? "")})`,
        synchronous: true,
    },
    /**
     * A bounded browser texture producer's texture
     * (`browserTextureFunctionShape`): no export names it; the IR rewrites
     * each producer call to one call per texture it returns
     * (`bakeBrowserTextureCalls`), which the engine reach spells
     * (`bakedTextureCreation`).
     */
    bakedBrowserTexture: {
        features: [],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: () => "",
        result: "texture",
        synchronous: true,
    },
    /** A baked Canvas2D readback's `{ data }` (`bakeCanvasReadbackCalls`), the engine reach's to spell. */
    bakedCanvasPixels: {
        features: [],
        parameters: [],
        required: 0,
        spellNoEngine: () => "",
        value: true,
        synchronous: true,
    },
    /**
     * `renderer._beforeUpdate.push(hook)`: the pin keeps a renderer's
     * per-frame hooks in an ordinary array (`sprite-renderer.ts`), which
     * `spriteRendererUpdate` runs before it reads its layers. No export
     * names it: the engine stage rewrites the push to this operation
     * (`spriteRendererHookPushes`).
     */
    spriteRendererBeforeUpdate: {
        features: [],
        parameters: [handle("sprite-renderer"), { kind: "frame-callback" }],
        required: 2,
        spell: (engine, [renderer, hook]) =>
            `bbl::sprite_renderer_before_update(${engine}, ${renderer}, ${hook})`,
        synchronous: true,
    },
    registerSpriteRenderer: {
        features: ["renderer:sprite"],
        parameters: [handle("sprite-renderer")],
        required: 1,
        spell: (engine, [renderer]) =>
            `bbl::register_sprite_renderer(${engine}, ${renderer})`,
        synchronous: true,
    },
    unregisterSpriteRenderer: {
        features: ["renderer:sprite"],
        parameters: [handle("sprite-renderer")],
        required: 1,
        spell: (engine, [renderer]) =>
            `bbl::unregister_sprite_renderer(${engine}, ${renderer})`,
        synchronous: true,
    },
    /** A sprite renderer's target, a `createRenderTexture2D` texture (`sprite_render_texture_of`). */
    setSpriteRendererTarget: {
        features: ["renderer:sprite"],
        parameters: [handle("sprite-renderer"), handle("texture")],
        required: 2,
        spell: (engine, [renderer, target]) =>
            `bbl::set_sprite_renderer_target(${engine}, ${renderer}, bbl::ir::sprite_render_texture_of(${target}), true)`,
        synchronous: true,
    },
    /** `setSpriteRendererTarget(renderer, null)` (`foldSpriteRenderTargets`): the swapchain again. */
    clearSpriteRendererTarget: {
        features: ["renderer:sprite"],
        parameters: [handle("sprite-renderer")],
        required: 1,
        spell: (engine, [renderer]) =>
            `bbl::set_sprite_renderer_target(${engine}, ${renderer}, bbl::SpriteRenderTextureHandle{}, false)`,
        synchronous: true,
    },
    /** A sprite renderer's target texture (`sprite_render_texture`), its size the target's. */
    createRenderTexture2D: {
        features: ["sprite:2d"],
        parameters: [
            handle("engine"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            {
                kind: "bag",
                spell: (options) =>
                    options.names?.length
                        ? options.fail(
                              "createRenderTexture2D options are not reached.",
                          )
                        : "",
            },
        ],
        required: 3,
        spellNoEngine: ([engine, width, height]) =>
            `bbl::ir::sprite_render_texture(${engine}, ${width}, ${height})`,
        result: "texture",
        synchronous: true,
    },
    /** `texture.texture.destroy()` (`foldSpriteRenderTargets`, `destroy_texture`). */
    destroyTexture2D: {
        features: [],
        parameters: [handle("texture")],
        required: 1,
        spell: (engine, [texture]) =>
            `bbl::ir::destroy_texture(${engine}, ${texture})`,
        synchronous: true,
    },
    disposeSpriteRenderer: {
        features: ["renderer:sprite"],
        parameters: [handle("sprite-renderer")],
        required: 1,
        spell: (engine, [renderer]) =>
            `bbl::dispose_sprite_renderer(${engine}, ${renderer})`,
        synchronous: true,
    },
    /**
     * Importing the setter is the pin's own opt-in to the widened layout
     * (`sprite:uv-scroll`): the attribute row and the shader reading it.
     */
    setSprite2DUvOffset: {
        features: ["sprite:2d", "sprite:uv-scroll"],
        parameters: [
            handle("sprite-layer"),
            { kind: "number", precision: "double" },
            { kind: "vec2" },
        ],
        required: 3,
        spell: (engine, [layer, index, offset]) =>
            `bbl::set_sprite_2d_uv_offset(${engine}, ${layer}, ${index}, ${offset})`,
        synchronous: true,
    },
    /**
     * A custom-shader descriptor (`spriteCustomShaderProgram`), the native
     * value the engine reach prepares (`spriteCustomShaderCpp`).
     */
    createSprite2DCustomShader: {
        features: [],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "sprite-custom-shader",
        synchronous: true,
    },
    createBillboardCustomShader: {
        features: [],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spellNoEngine: () => "",
        result: "billboard-custom-shader",
        synchronous: true,
    },
    /**
     * src/material/pbr/fragments/bent-normal-fragment.ts: the global opt-in
     * installing the bent-normal hooks on the IBL extension, which
     * generation installs before it composes; a material composes the arm
     * from its `bentNormalTexture`. Nothing runs (`BENT_NORMALS_ORDER_REFUSAL`).
     */
    enableBentNormals: {
        features: ["material:pbr", "material:bent-normal"],
        parameters: [],
        required: 0,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /**
     * The PBR lightmap extension's registration, which generation performs
     * before it composes: what it selects natively is the material record's
     * lightmap lanes, its texture slot and the composed arm.
     */
    enablePbrLightmap: {
        ...generationStep(0),
        features: ["material:pbr", "renderer:scene"],
    },
    /** The loader's bone-control chunk, which generation selects: nothing runs (`BONE_CONTROL.order`). */
    enableBoneControl: {
        ...generationStep(0),
        features: ["loader:gltf-bone-control"],
    },
    /** The bone, or undefined for a miss (`box_engine` of an invalid handle). */
    getBoneByName: {
        features: [],
        parameters: [
            handle("skeleton"),
            {
                kind: "bag",
                spell: (name) =>
                    name.text?.() ??
                    name.fail("getBoneByName's name is a string here."),
            },
        ],
        required: 2,
        spell: (engine, [skeleton, name]) =>
            `bbl::ir::box_engine(${BONE_CONTROL.boneByName(engine, skeleton ?? "", name ?? "")})`,
        value: true,
        synchronous: true,
    },
    setBoneVisible: {
        features: [],
        parameters: [
            handle("skeleton"),
            handle("bone"),
            {
                kind: "bag",
                spell: (visible) =>
                    visible.boolean?.() ??
                    visible.fail(
                        "setBoneVisible's visibility is a boolean here.",
                    ),
            },
        ],
        required: 3,
        spell: (engine, [skeleton, bone, visible]) =>
            BONE_CONTROL.visible(
                engine,
                skeleton ?? "",
                bone ?? "",
                visible ?? "",
            ),
        synchronous: true,
    },
    setBoneWorldPoseDeferred: {
        features: [],
        parameters: [
            handle("skeleton"),
            handle("bone"),
            ...Array.from({ length: 7 }, () => ({
                kind: "number" as const,
                precision: "double" as const,
            })),
        ],
        required: 9,
        spell: (engine, [skeleton, bone, ...lanes]) =>
            BONE_CONTROL.worldPoseDeferred(
                engine,
                skeleton ?? "",
                bone ?? "",
                lanes.map((lane) => lane ?? ""),
            ),
        synchronous: true,
    },
    bakeSkeleton: {
        features: [],
        parameters: [handle("skeleton")],
        required: 1,
        spell: (engine, [skeleton]) =>
            BONE_CONTROL.bake(engine, skeleton ?? ""),
        synchronous: true,
    },
    /** `SHADOW_ONLY`: its writes over the material, which the engine reach prepares. */
    setShadowOnly: {
        features: [],
        parameters: [handle("material"), { kind: "prepared" }],
        required: 1,
        spellNoEngine: ([, writes]) => writes ?? "",
        synchronous: true,
    },
    /**
     * A PBR material's lightmap: composition input the engine reach records
     * (`ScenePbrLightmapManifest`), and the run-time level the call writes.
     */
    setPbrLightmap: {
        features: ["material:pbr"],
        parameters: [
            handle("material"),
            { kind: "prepared" },
            { kind: "prepared" },
        ],
        required: 2,
        spell: (engine, [material, texture, level]) =>
            pbrLightmapCpp(
                engine,
                material ?? "",
                texture ?? "",
                level ?? "1.0f",
            ),
        synchronous: true,
    },
    /** The candidate count every local-cubemap plan packs with (`LOCAL_CUBEMAP`): nothing runs. */
    enablePbrLocalCubemap: {
        ...generationStep(1, 0),
        features: ["material:local-cubemap"],
    },
    /** A probe set: the packet the engine reach packs over its probes' environments (`localCubemapPacket`). */
    createPbrLocalEnvironmentProbeSet: {
        features: [],
        irHeader: "ir_local_cubemap.hpp",
        parameters: [handle("scene"), { kind: "prepared" }],
        required: 2,
        spellNoEngine: ([, packet]) => packet ?? "",
        result: "pbr-local-probe-set",
        synchronous: true,
    },
    /** A material's environment override: the packet the engine reach packs over the environment. */
    setPbrEnvironment: {
        features: [],
        irHeader: "ir_local_cubemap.hpp",
        parameters: [handle("material"), { kind: "prepared" }],
        required: 2,
        spell: (engine, [material, packet]) =>
            localEnvironmentCpp(engine, material, packet),
        synchronous: true,
    },
    /** A material's local environment: the packet of the environment and its options. */
    setPbrLocalEnvironment: {
        features: [],
        irHeader: "ir_local_cubemap.hpp",
        parameters: [
            handle("material"),
            { kind: "prepared" },
            { kind: "prepared" },
        ],
        required: 3,
        spell: (engine, [material, packet]) =>
            localEnvironmentCpp(engine, material, packet),
        synchronous: true,
    },
    /** The material's candidate count, which composition reads, is recorded in run order. */
    setPbrLocalEnvironmentProbeSet: {
        features: [],
        parameters: [handle("material"), handle("pbr-local-probe-set")],
        required: 2,
        spell: (engine, [material, set]) =>
            localEnvironmentCpp(engine, material, set),
        ordered: true,
        synchronous: true,
    },
    /** A probe set's debug flag, which its packet carries (`LOCAL_CUBEMAP`): nothing runs. */
    setPbrLocalEnvironmentProbeDebug: generationStep(2),
    clearPbrLocalEnvironment: {
        features: [],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `${recordAt(`${engine}.materials`, material ?? "")}.local_environment.reset()`,
        ordered: true,
        synchronous: true,
    },
    /**
     * The material's mark that `stdUvTransformExt._meshFeatures` reads back;
     * the pin's preload of the extension module has no native counterpart.
     */
    enableMaterialUvTransform: {
        features: [
            "material:standard",
            "material:standard-uv-transform",
            "renderer:scene",
        ],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::enable_material_uv_transform(${engine}, ${material})`,
        synchronous: true,
    },
    /** A Standard material's bump (normal and height) map: a stored texture. */
    setStandardBumpTexture: {
        features: ["material:standard-bump"],
        parameters: [handle("material"), handle("texture")],
        required: 2,
        spell: (engine, [material, texture]) =>
            `bbl::set_standard_bump_texture(${engine}, ${material}, ${texture})`,
        synchronous: true,
    },
    /** A Standard material's parallax occlusion (`parallaxOcclusionPropsCpp`), none to clear it. */
    setStandardParallaxOcclusion: {
        features: ["material:parallax-occlusion", "material:standard"],
        parameters: [
            handle("material"),
            { kind: "bag", boxesBag: true, spell: parallaxOcclusionPropsCpp },
        ],
        required: 2,
        spell: (engine, [material, props]) =>
            `bbl::set_parallax_occlusion(${engine}, ${material}, ${props})`,
        synchronous: true,
    },
    /** A PBR material's parallax occlusion, as `setStandardParallaxOcclusion`'s. */
    setPbrParallaxOcclusion: {
        features: ["material:parallax-occlusion", "material:pbr"],
        parameters: [
            handle("material"),
            { kind: "bag", boxesBag: true, spell: parallaxOcclusionPropsCpp },
        ],
        required: 2,
        spell: (engine, [material, props]) =>
            `bbl::set_parallax_occlusion(${engine}, ${material}, ${props})`,
        synchronous: true,
    },
    /** `resizeEngine(engine)`: its native spelling is `resizeEngineCpp`'s, which the engine reach chooses. */
    resizeEngine: {
        features: [],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** `resizeSurface(engine)`: an engine is its own primary surface, resized as `resizeEngine` resizes it. */
    resizeSurface: {
        features: [],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /**
     * A Standard material's lightmap: a loaded file texture, or null to clear
     * it (`bbl::FileTexture{}`), bound ahead of registration
     * (`STANDARD_LIGHTMAP_REFUSALS`).
     */
    setStandardLightmapTexture: {
        features: ["material:standard-lightmap"],
        parameters: [handle("material"), { kind: "prepared", anywhere: true }],
        required: 2,
        spell: (engine, [material, texture]) =>
            `bbl::set_standard_lightmap_texture(${engine}, ${material}, ${texture})`,
        synchronous: true,
    },
    /** The `params` vec4 a custom shader reads, a `bbl::Vec4` of lanes known or the run's, prepared wherever it runs. */
    setSprite2DShaderParams: {
        features: [],
        parameters: [
            handle("sprite-layer"),
            { kind: "prepared", anywhere: true },
        ],
        required: 2,
        spell: (engine, [layer, params]) =>
            `bbl::set_sprite_2d_shader_params(${engine}, ${layer}, ${params})`,
        synchronous: true,
    },
    setBillboardShaderParams: {
        features: [],
        parameters: [
            handle("billboard-system"),
            { kind: "prepared", anywhere: true },
        ],
        required: 2,
        spell: (engine, [system, params]) =>
            `bbl::set_billboard_shader_params(${engine}, ${system}, ${params})`,
        synchronous: true,
    },
    /** Its options, known at generation, as `billboardSystemCreationCpp` spells them. */
    createFacingBillboardSystem: {
        features: ["sprite:billboard"],
        parameters: [handle("sprite-atlas"), { kind: "prepared" }],
        required: 2,
        spell: (engine, [atlas, options]) =>
            billboardSystemCreationCpp(
                engine,
                atlas ?? "",
                undefined,
                options ?? "",
            ),
        result: "billboard-system",
        synchronous: true,
    },
    createAxisLockedBillboardSystem: {
        features: ["sprite:billboard", "sprite:billboard-axis-locked"],
        parameters: [
            handle("sprite-atlas"),
            { kind: "vec3", precision: "double" },
            { kind: "prepared" },
        ],
        required: 3,
        spell: (engine, [atlas, axis, options]) =>
            billboardSystemCreationCpp(
                engine,
                atlas ?? "",
                axis ?? "",
                options ?? "",
            ),
        result: "billboard-system",
        synchronous: true,
    },
    /** A grid atlas over a texture: the pin's partition, lowered (pinned-grid-atlas.ts). */
    createGridSpriteAtlas: {
        features: ["sprite:2d"],
        parameters: [
            handle("texture"),
            {
                kind: "bag",
                spell: (bag) =>
                    gridSpriteAtlasOptionsCpp(gridSpriteAtlasFromBag(bag)),
            },
        ],
        required: 2,
        spell: (engine, [texture, options]) =>
            gridSpriteAtlasCpp(engine, texture ?? "", options ?? ""),
        result: "sprite-atlas",
        synchronous: true,
    },
    addBillboardSpriteIndex: {
        features: ["sprite:billboard"],
        parameters: [
            handle("billboard-system"),
            {
                kind: "bag",
                spell: (props) =>
                    billboardPropsFromBag(props, "addBillboardSpriteIndex"),
            },
        ],
        required: 2,
        spell: (engine, [system, props]) =>
            `bbl::add_billboard_sprite_index(${engine}, ${system}, ${props})`,
        primitive: "number",
        synchronous: true,
    },
    /** A billboard system draws in the scene renderer's pass, which even a scene of billboards alone needs. */
    addBillboardSystemToScene: {
        features: ["sprite:billboard", "renderer:scene"],
        parameters: [handle("scene"), handle("billboard-system")],
        required: 2,
        spellNoEngine: ([scene, system]) =>
            `bbl::add_billboard_system(${scene}, ${system})`,
        synchronous: true,
    },
    /**
     * A layer drawn in the scene's pass, depth-tested: one created with a
     * depth other than "none" (`SPRITE_DEPTH_HOST_REFUSAL`).
     */
    addDepthHostedSpriteLayerToScene: {
        features: [
            "sprite:2d",
            "sprite:2d-depth-host",
            "renderer:sprite",
            "renderer:scene",
        ],
        parameters: [handle("scene"), handle("sprite-layer")],
        required: 2,
        spellNoEngine: ([scene, layer]) =>
            `bbl::add_depth_hosted_sprite_layer(${scene}, ${layer})`,
        synchronous: true,
    },
    /**
     * The options are the scene-local program `reachSceneShaderProgram`
     * registers; the reach prepares the remembered creation over the
     * engine (`shaderMaterialCreationCpp`).
     */
    createShaderMaterial: {
        features: ["material:shader", "renderer:scene"],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spellNoEngine: ([creation]) => creation ?? "",
        result: "material",
        synchronous: true,
    },
    /**
     * Re-uploads the material's UBO; the engine reach refuses it where a
     * material field holds an array the program may change, which the pin
     * re-reads there.
     */
    markMaterialUboDirty: {
        features: ["material:ubo-dirty"],
        parameters: [handle("material")],
        required: 1,
        spell: (engine, [material]) =>
            `bbl::mark_material_ubo_dirty(${engine}, ${material})`,
        synchronous: true,
    },
    /** Moves the visibility epoch and every registered scene's renderable version. */
    invalidateRenderBundles: {
        features: ["mesh:render-bundle-invalidation", "renderer:scene"],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) =>
            `bbl::invalidate_render_bundles(${engine})`,
        synchronous: true,
    },
    setShaderUniform: shaderUniformWrite(),
    setShaderFloat: shaderUniformWrite(),
    setShaderVector3: shaderUniformWrite(),
    setShaderMatrix: shaderUniformWrite(),
    /**
     * Its sampler by name: the slot the material's program declares it at
     * where the engine reach knows the program and the name (prepared,
     * `shaderTextureSlot`), else the pin's run-time lookup; its texture
     * held as Texture2D storage, which the stored setter binds.
     */
    setShaderTexture: {
        features: ["material:shader"],
        parameters: [
            handle("material"),
            { kind: "bag", spell: (name) => name.cpp },
            handle("texture"),
        ],
        required: 3,
        spell: (engine, [material, name, texture]) =>
            `[&](const bbl::MaterialHandle material, const std::string& name, const bbl::StoredTexture& texture) { ${shaderStoredTextureCpp(engine, "material", shaderTextureSlotByNameCpp(engine, "material", "name", "bbl::stored_texture_is_depth(texture)"), "texture")}; }(${material}, ${name ?? ""}, ${texture ?? ""})`,
        synchronous: true,
    },
    /** Its slot found by its name at run time (`shaderStorageBufferCpp`). */
    setShaderStorageBuffer: {
        features: ["material:shader"],
        parameters: [
            handle("material"),
            {
                kind: "bag",
                spell: (name) =>
                    name.text?.() ??
                    name.fail("Shader storage-buffer names require a string."),
            },
            handle("storage-buffer"),
        ],
        required: 3,
        spell: (engine, [material, name, buffer]) =>
            shaderStorageBufferCpp(
                engine,
                material ?? "",
                name ?? "",
                buffer ?? "",
                true,
            ),
        synchronous: true,
    },
    /** The engine reach records the caster's composition (`recordShadowCasterMaterial`). */
    setShadowCasterMaterial: {
        features: [],
        parameters: [handle("material"), handle("material")],
        required: 2,
        spell: (engine, [material, caster]) =>
            shadowCasterMaterialCpp(engine, material ?? "", caster ?? ""),
        synchronous: true,
    },
    /** The packer's data a fresh Float32Array the callback reads (`csmReceiverUpdateCpp`). */
    onCsmReceiverUpdate: {
        features: [],
        parameters: [
            handle("shadow-generator"),
            {
                kind: "event-callback",
                typedElement: "f32",
                value: (data) => `bbl::ir::typed_value(${data})`,
            },
        ],
        required: 2,
        spell: (engine, [generator, callback]) =>
            detachFunctionCpp(
                `bbl::js::Callback<void()>(${csmReceiverUpdateCpp(engine, generator ?? "", callback ?? "")})`,
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    disposeUtilityLayer: {
        features: ["scene:disposal"],
        parameters: [handle("utility-layer")],
        required: 1,
        spell: (engine, [layer]) =>
            utilityLayerDisposalCpp(engine, layer ?? ""),
        synchronous: true,
    },
    /** A `{ video }` record of a video, one identity per call (`EXTERNAL_TEXTURE.createCpp`). */
    createExternalTexture: {
        features: [EXTERNAL_TEXTURE.feature],
        parameters: [handle("video")],
        required: 1,
        spellNoEngine: ([video]) => EXTERNAL_TEXTURE.createCpp(video ?? ""),
        result: "external-texture",
        synchronous: true,
    },
    /**
     * Its slot the engine reach prepares from the material's program
     * (`shaderExternalTextureSlot`), before the engine starts; `null`
     * unbinds it.
     */
    setShaderExternalTexture: {
        features: [EXTERNAL_TEXTURE.feature],
        parameters: [
            handle("material"),
            { kind: "prepared" },
            handle("external-texture"),
        ],
        required: 3,
        spell: (engine, [material, slot, texture]) =>
            EXTERNAL_TEXTURE.bindCpp(
                engine,
                material ?? "",
                slot ?? "",
                texture ?? EXTERNAL_TEXTURE.unbound,
            ),
        synchronous: true,
    },
    /**
     * A bounded video producer's video, the frame generation baked
     * (`BAKED_VIDEO.createCpp`), prepared by the engine reach. No export
     * names it: the engine stage rewrites the producer to it
     * (`foldVideoProducers`).
     */
    createBakedVideo: {
        features: [EXTERNAL_TEXTURE.feature],
        parameters: [{ kind: "prepared" }],
        required: 1,
        spellNoEngine: ([video]) => video ?? "",
        result: "video",
        synchronous: true,
    },
    /** A baked video producer's method: the readyState the bake measured it to leave (`BAKED_VIDEO.readyStateCpp`). */
    setBakedVideoReadyState: {
        features: [EXTERNAL_TEXTURE.feature],
        parameters: [handle("video"), { kind: "prepared", anywhere: true }],
        required: 2,
        spellNoEngine: ([video, readyState]) =>
            BAKED_VIDEO.readyStateCpp(video ?? "", readyState ?? ""),
        synchronous: true,
    },
    /** Its fields generation knows, laid out as the pin does (`computeUniformLayoutCpp`), prepared. */
    createComputeUniformLayout: {
        features: ["compute:uniform-layout"],
        parameters: [{ kind: "prepared", anywhere: true }],
        required: 1,
        spellNoEngine: ([layout]) => layout ?? "",
        result: "compute-uniform-layout",
        synchronous: true,
    },
    /** Its options a label, as the pin's `{ label }` (`COMPUTE_LABEL_OPTIONS`). */
    createComputeUniformArena: {
        features: COMPUTE_UNIFORM_ARENA.features,
        parameters: [
            handle("compute-task"),
            { kind: "number", precision: "double" },
            { kind: "number", precision: "double" },
            COMPUTE_LABEL_OPTIONS,
        ],
        required: 3,
        spellNoEngine: ([task, length, count, label]) =>
            COMPUTE_UNIFORM_ARENA.createCpp(
                task ?? "",
                length ?? "",
                count ?? "",
                label ?? "std::optional<std::string>()",
            ),
        result: "compute-uniform-arena",
        synchronous: true,
    },
    getComputeUniformSlotOffset: {
        features: ["compute:uniform-arena"],
        parameters: [
            handle("compute-uniform-arena"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spellNoEngine: ([arena, slot]) =>
            COMPUTE_UNIFORM_ARENA.slotOffsetCpp(arena ?? "", slot ?? ""),
        primitive: "number",
        synchronous: true,
    },
    createComputeUniformWriter: {
        features: COMPUTE_UNIFORM_WRITER.features,
        parameters: [
            handle("compute-uniform-arena"),
            { kind: "number", precision: "double" },
            handle("compute-uniform-layout"),
        ],
        required: 3,
        spellNoEngine: ([arena, slot, layout]) =>
            COMPUTE_UNIFORM_WRITER.createCpp(
                arena ?? "",
                slot ?? "",
                layout ?? "",
            ),
        result: "compute-uniform-writer",
        synchronous: true,
    },
    ...Object.fromEntries(
        Object.keys(computeBindingFactories).flatMap((name) => {
            const factory = COMPUTE_BINDING_DECL.factory(name);
            return factory ? [[name, computeBindingDeclaration(factory)]] : [];
        }),
    ),
    /**
     * Its program the engine reach records from the WGSL and entry point
     * generation knows (`COMPUTE_SHADER.program`) and prepares the call
     * for, its other options read at run time.
     */
    createComputeShader: {
        features: COMPUTE_SHADER.features,
        parameters: [handle("engine"), { kind: "prepared", anywhere: true }],
        required: 2,
        spellNoEngine: ([, shader]) => shader ?? "",
        result: "compute-shader",
        synchronous: true,
    },
    prepareComputeShader: {
        features: ["compute:shader"],
        parameters: [handle("compute-shader")],
        required: 1,
        spellNoEngine: ([shader]) =>
            `bbl::ir::promise_void(${COMPUTE_SHADER.prepareCpp(shader ?? "")})`,
        value: true,
        synchronous: false,
    },
    disposeComputeShader: {
        features: ["compute:shader"],
        parameters: [handle("compute-shader")],
        required: 1,
        spellNoEngine: ([shader]) => COMPUTE_SHADER.disposeCpp(shader ?? ""),
        synchronous: true,
    },
    /** Its resources each one its type proves, read at run time as that one (prepared by the engine reach). */
    createComputeBindingSet: {
        features: [COMPUTE_BINDING_SET.feature],
        parameters: [
            handle("compute-shader"),
            { kind: "prepared", anywhere: true },
        ],
        required: 2,
        spellNoEngine: ([shader, resources]) =>
            COMPUTE_BINDING_SET.createCpp(shader ?? "", resources ?? ""),
        result: "compute-binding-set",
        synchronous: true,
    },
    disposeComputeBindingSet: {
        features: [COMPUTE_BINDING_SET.feature],
        parameters: [handle("compute-binding-set")],
        required: 1,
        spellNoEngine: ([bindings]) =>
            COMPUTE_BINDING_SET.disposeCpp(bindings ?? ""),
        synchronous: true,
    },
    createComputeDispatch: {
        features: COMPUTE_DISPATCH.features,
        parameters: [
            handle("compute-shader"),
            handle("compute-binding-set"),
            { kind: "bag", spell: computeDispatchOptionsCpp },
        ],
        required: 3,
        spellNoEngine: ([shader, bindings, options]) =>
            COMPUTE_DISPATCH.createCpp(
                shader ?? "",
                bindings ?? "",
                options ?? "",
            ),
        result: "compute-dispatch",
        synchronous: true,
    },
    setComputeDispatchDynamicOffset: {
        features: COMPUTE_DISPATCH.features,
        parameters: [
            handle("compute-dispatch"),
            {
                kind: "bag",
                spell: (binding) =>
                    spelledText(binding, "A dispatch's binding name"),
            },
            { kind: "number", precision: "double" },
        ],
        required: 3,
        spellNoEngine: ([dispatch, binding, offset]) =>
            COMPUTE_DISPATCH.dynamicOffsetCpp(
                dispatch ?? "",
                binding ?? "",
                offset ?? "",
            ),
        synchronous: true,
    },
    /** A realm engine's task (the engine reach refuses another), its label optional. */
    createComputeTask: {
        features: [COMPUTE_TASK.feature],
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                spell: (label) => spelledText(label, "A compute task's label"),
            },
        ],
        required: 1,
        spellNoEngine: ([engine, label]) =>
            COMPUTE_TASK.createCpp(
                `bbl::pal::owned_engine(${engine ?? ""})`,
                label,
            ),
        result: "compute-task",
        synchronous: true,
    },
    /**
     * A realm engine's texture (the engine reach refuses another), its
     * options checked and spelled by the reach, a promise of its handle
     * (`bbl::ir::promise_boxed`).
     */
    createComputeStorageTexture: {
        features: [COMPUTE_STORAGE_TEXTURE.feature],
        irHeader: "ir_compute.hpp",
        parameters: [handle("engine"), { kind: "prepared", anywhere: true }],
        required: 2,
        spellNoEngine: ([engine, options]) =>
            `bbl::ir::promise_boxed(${COMPUTE_STORAGE_TEXTURE.createCpp(`bbl::pal::owned_engine(${engine ?? ""})`, options ?? "")})`,
        value: true,
        synchronous: false,
    },
    disposeComputeStorageTexture: {
        features: [COMPUTE_STORAGE_TEXTURE.feature],
        parameters: [handle("compute-storage-texture")],
        required: 1,
        spellNoEngine: ([texture]) =>
            COMPUTE_STORAGE_TEXTURE.disposeCpp(texture ?? ""),
        synchronous: true,
    },
    /** Its textures an array value, each unboxed as a storage texture. */
    createComputeStorageTextureMipmapsTask: {
        features: [COMPUTE_STORAGE_TEXTURE.mipmapsFeature],
        parameters: [
            {
                kind: "bag",
                spell: (label) => spelledText(label, "A mipmap task's label"),
            },
            engineHandleList(
                "createComputeStorageTextureMipmapsTask",
                "textures",
                "compute-storage-texture",
                "std::shared_ptr<bbl::ComputeStorageTexture>",
                "a compute storage texture",
            ),
        ],
        required: 2,
        spellNoEngine: ([label, textures]) =>
            COMPUTE_STORAGE_TEXTURE.mipmapsTaskCpp(label ?? "", textures ?? ""),
        result: "compute-task",
        synchronous: true,
    },
    createComputeOneShot: {
        features: [COMPUTE_ONE_SHOT.feature],
        parameters: [handle("compute-task")],
        required: 1,
        spellNoEngine: ([task]) => COMPUTE_ONE_SHOT.createCpp(task ?? ""),
        result: "compute-one-shot",
        synchronous: true,
    },
    armComputeOneShot: {
        features: [COMPUTE_ONE_SHOT.feature],
        parameters: [handle("compute-one-shot")],
        required: 1,
        spellNoEngine: ([oneShot]) =>
            `bbl::ir::promise_void(${COMPUTE_ONE_SHOT.armCpp(oneShot ?? "")})`,
        value: true,
        synchronous: false,
    },
    disposeComputeOneShot: {
        features: [COMPUTE_ONE_SHOT.feature],
        parameters: [handle("compute-one-shot")],
        required: 1,
        spellNoEngine: ([oneShot]) =>
            COMPUTE_ONE_SHOT.disposeCpp(oneShot ?? ""),
        synchronous: true,
    },
    addComputeDispatch: computeTaskMembership(true),
    removeComputeDispatch: computeTaskMembership(false),
    prepareComputeTask: {
        features: [COMPUTE_TASK.executionFeature],
        parameters: [handle("compute-task")],
        required: 1,
        spellNoEngine: ([task]) =>
            `bbl::ir::promise_void(${COMPUTE_TASK.prepareCpp(task ?? "")})`,
        value: true,
        synchronous: false,
    },
    /** Its tasks an array value, each unboxed as a task. */
    submitComputeTasks: {
        features: [COMPUTE_TASK.executionFeature],
        parameters: [
            engineHandleList(
                "submitComputeTasks",
                "tasks",
                "compute-task",
                "std::shared_ptr<bbl::ComputeTask>",
                "a compute task",
            ),
        ],
        required: 1,
        spellNoEngine: ([tasks]) => COMPUTE_TASK.submitCpp(tasks ?? ""),
        synchronous: true,
    },
    /**
     * A realm engine's GPU storage buffer: its source and options the kinds
     * their types prove, read at run time as those (prepared by the engine
     * reach, which refuses another engine and unproven kinds).
     */
    createStorageBuffer: {
        features: COMPUTE_STORAGE_BUFFER.features,
        parameters: [
            handle("engine"),
            { kind: "prepared", anywhere: true },
            { kind: "prepared", anywhere: true },
        ],
        required: 3,
        spellNoEngine: ([engine, source, options]) =>
            COMPUTE_STORAGE_BUFFER.createCpp(
                `bbl::pal::owned_engine(${engine ?? ""})`,
                source ?? "",
                options ?? "",
            ),
        result: "storage-buffer",
        synchronous: true,
    },
    setComputeUniformF32: computeUniformScalarSetter("f32"),
    setComputeUniformU32: computeUniformScalarSetter("u32"),
    setComputeUniformI32: computeUniformScalarSetter("i32"),
    /** Its elements a Float32Array, read as the native numeric view. */
    setComputeUniformVector: {
        features: COMPUTE_UNIFORM_WRITER.features,
        parameters: [
            handle("compute-uniform-writer"),
            {
                kind: "bag",
                spell: (field) => spelledText(field, "A uniform's field name"),
            },
            { kind: "typed-array", element: "f32" },
        ],
        required: 3,
        spellNoEngine: ([writer, field, elements]) =>
            COMPUTE_UNIFORM_WRITER.setCpp(
                "vector",
                writer ?? "",
                field ?? "",
                COMPUTE_UNIFORM_WRITER.numericViewCpp(elements ?? ""),
            ),
        synchronous: true,
    },
    /** Its descriptor, which generation records, is prepared as its index (`recordEffect`). */
    createEffectWrapper: effectWrapperCreation,
    /** Its effect, one uniform binding, is `uniformEffectManifest`'s. */
    createUniformEffectWrapper: effectWrapperCreation,
    /** Its options, known at generation, are `effectRendererOptionsCpp`'s; without any, the pin's. */
    createEffectRenderer: {
        features: ["effect:wrapper", "renderer:effect"],
        parameters: [
            handle("engine"),
            handle("effect-wrapper"),
            { kind: "prepared" },
        ],
        required: 2,
        spellNoEngine: ([surface, wrapper, options]) =>
            `bbl::create_effect_renderer(${surface}, ${wrapper}, ${options ?? effectRendererOptionsCpp("true", effectRendererClearColorCpp())})`,
        result: "effect-renderer",
        synchronous: true,
    },
    registerEffectRenderer: {
        features: ["renderer:effect"],
        parameters: [handle("effect-renderer")],
        required: 1,
        spell: (engine, [renderer]) =>
            `bbl::register_effect_renderer(${engine}, ${renderer})`,
        synchronous: true,
    },
    /** On a mesh; on another scene node the reach prepares the subtree's call. */
    setSubtreeVisible: {
        features: ["mesh:visible"],
        parameters: [
            handle("mesh"),
            {
                kind: "bag",
                spell: (visible) =>
                    visible.boolean?.() ?? `bbl::ir::truthy(${visible.cpp})`,
            },
        ],
        required: 2,
        spell: (engine, [node, visible]) =>
            subtreeVisibleCpp(engine, node ?? "", visible ?? "", false),
        synchronous: true,
    },
    onRenderTargetTextureResize: {
        features: RENDER_TARGET_TEXTURE_RESIZE.features,
        parameters: [handle("render-target-texture"), { kind: "callback" }],
        required: 2,
        spell: (engine, [target, callback]) =>
            detachFunctionCpp(
                RENDER_TARGET_TEXTURE_RESIZE.cpp(
                    engine,
                    target ?? "",
                    callback ?? "",
                ),
            ),
        value: true,
        detach: true,
        synchronous: true,
    },
    onSceneDispose: {
        features: [],
        parameters: [handle("scene"), { kind: "callback" }],
        required: 2,
        spellNoEngine: ([scene, callback]) =>
            `bbl::on_scene_dispose(${scene}, ${callback})`,
        synchronous: true,
    },
    goToFrame: {
        features: ["animation:gltf-groups"],
        parameters: [
            handle("animation-group"),
            { kind: "number", precision: "double" },
            handle("engine"),
        ],
        required: 2,
        spell: (engine, [group, frame, withEngine]) =>
            gltfGoToFrameCpp(
                engine,
                group ?? "",
                frame ?? "",
                withEngine !== undefined,
            ),
        synchronous: true,
    },
    /** A manager (`animationManagerCpp`); without an engine of its options, its engine is its first group's. */
    createAnimationManager: {
        features: ["animation:property"],
        parameters: [
            {
                kind: "bag",
                callbacks: [ANIMATION_MANAGER_UPDATE],
                spell: animationManagerFromBag,
            },
        ],
        required: 0,
        spellNoEngine: ([manager]) => manager ?? animationManagerCpp(),
        result: "animation-manager",
        synchronous: true,
    },
    /** A clip generation consumes (`propertyAnimationClip`): its groups spell it. */
    createPropertyAnimationClip: {
        features: ["animation:property"],
        parameters: [
            { kind: "absorbed" },
            { kind: "absorbed" },
            { kind: "absorbed" },
        ],
        required: 2,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** A group the engine reach spells whole (`propertyAnimationGroupCpp`) from its clip and options. */
    createPropertyAnimationGroup: {
        features: ["animation:property"],
        parameters: [
            handle("animation-manager"),
            { kind: "absorbed" },
            { kind: "absorbed" },
            { kind: "absorbed" },
        ],
        required: 3,
        spellNoEngine: () => "",
        result: "property-animation-group",
        synchronous: true,
    },
    /** A glTF group's weight, engine state the weighted skeleton mixer reads; a property group's is `PROPERTY_GROUP_OPERATIONS`'. */
    setAnimationWeight: {
        features: ["animation:gltf-groups"],
        parameters: [
            handle("animation-group"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [group, weight]) =>
            `bbl::set_animation_weight(${engine}, ${group}, ${weight})`,
        synchronous: true,
    },
    /** The weighted glTF skeleton mixer's opt-in (src/animation/weighted-gltf-mixer.ts). */
    enableAnimationBlending: {
        features: ["animation:gltf-blending", "animation:managed-groups"],
        parameters: [handle("animation-manager")],
        required: 1,
        spellNoEngine: ([manager]) =>
            `bbl::enable_animation_blending(${manager})`,
        synchronous: true,
    },
    /** The engine reach spells it whole from its group and the reference it resolved (`ANIMATION_ADDITIVE`). */
    setAnimationAdditive: {
        features: ANIMATION_ADDITIVE.features,
        parameters: [
            handle("animation-group"),
            { kind: "prepared", anywhere: true },
        ],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    enablePropertyAnimationBlending: {
        features: ["animation:property-blending"],
        parameters: [handle("animation-manager")],
        required: 1,
        spellNoEngine: ([manager]) =>
            `bbl::enable_property_animation_blending(${manager})`,
        synchronous: true,
    },
    updateAnimationManager: {
        features: ["animation:managed-groups"],
        parameters: [
            handle("animation-manager"),
            { kind: "number", precision: "double" },
        ],
        required: 2,
        spell: (engine, [manager, delta]) =>
            `bbl::update_animation_manager(${manager}, ${engine}, ${delta})`,
        synchronous: true,
    },
    /**
     * The engine reach spells it whole from its operands, wherever it runs
     * (`crossFadeAnimationGroupsCpp`), each group's fade target by its kind.
     */
    crossFadeAnimationGroups: {
        features: ["animation:property", "animation:weight-fades"],
        parameters: [
            handle("animation-manager"),
            { kind: "prepared", anywhere: true },
            { kind: "prepared", anywhere: true },
            { kind: "prepared", anywhere: true },
        ],
        required: 4,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /** A mask generation folds into the `mask` store that takes it (`animationGroupMaskCpp`). */
    createAnimationGroupMask: {
        features: [],
        parameters: [{ kind: "absorbed" }, { kind: "absorbed" }],
        required: 1,
        spellNoEngine: () => "",
        synchronous: true,
    },
    /**
     * src/animation/animation-group-task.ts: each glTF group attached to
     * the manager, which then ticks it instead of the scene.
     */
    addAnimationGroups: {
        features: ["animation:managed-groups", "animation:gltf-groups"],
        parameters: [
            handle("animation-manager"),
            animationGroupList("addAnimationGroups"),
        ],
        required: 2,
        spell: (engine, [manager, groups]) =>
            `bbl::add_animation_groups(${manager}, ${engine}, ${groups})`,
        synchronous: true,
    },
    startAnimationManager: {
        features: ["animation:property"],
        parameters: [handle("animation-manager")],
        required: 1,
        spell: (engine, [manager]) =>
            `bbl::start_animation_manager(${manager}, ${engine})`,
        synchronous: true,
    },
    /**
     * A mesh from its streams, which the engine reach spells whole
     * (`retainedMeshFromDataCpp`) and whose present optional streams
     * decide its scene mesh profile.
     */
    createMeshFromData: {
        features: ["mesh:from-data"],
        parameters: [
            handle("engine"),
            ...Array.from({ length: 8 }, (): EngineArgument => ({
                kind: "absorbed",
            })),
        ],
        required: 5,
        spellNoEngine: () => "",
        result: "mesh",
        synchronous: true,
    },
    // Its operands, spelled at run time, whose engine objects choose the call.
    setParent: {
        features: [SET_PARENT.feature],
        parameters: [
            { kind: "bag", spell: (child) => child.cpp },
            { kind: "bag", spell: (parent) => parent.cpp },
        ],
        required: 2,
        spellNoEngine: () => "",
        spellOperands: SET_PARENT.operands,
        synchronous: true,
    },
    /** A sphere's streams and counts, a fresh object of typed arrays (`bbl::ir::mesh_data_value`). */
    createSphereData: {
        features: ["mesh:sphere"],
        parameters: [
            { kind: "options", options: sphereOptions, precision: "double" },
        ],
        required: 0,
        spellNoEngine: ([options]) =>
            `bbl::ir::mesh_data_value(${MESH_DATA_CPP.sphere(options ?? defaultOptionFields(SPHERE_OPTIONS, "double"))})`,
        value: true,
        synchronous: true,
    },
    /** A box's streams and counts, a fresh object of typed arrays (`bbl::ir::mesh_data_value`). */
    createBoxData: {
        features: ["mesh:box"],
        parameters: [
            { kind: "options", options: boxOptions, precision: "double" },
        ],
        required: 0,
        spellNoEngine: ([options]) =>
            `bbl::ir::mesh_data_value(${MESH_DATA_CPP.box(options ?? defaultOptionFields(BOX_OPTIONS, "double"))})`,
        value: true,
        synchronous: true,
    },
    /** A cylinder's streams and counts, a fresh object of typed arrays (`bbl::ir::mesh_data_value`). */
    createCylinderData: {
        features: ["mesh:cylinder"],
        parameters: [
            { kind: "options", options: cylinderOptions, precision: "double" },
        ],
        required: 0,
        spellNoEngine: ([options]) =>
            `bbl::ir::mesh_data_value(${MESH_DATA_CPP.cylinder(options ?? defaultOptionFields(CYLINDER_OPTIONS, "double"))})`,
        value: true,
        synchronous: true,
    },
    cloneTexture2D: {
        features: [],
        parameters: [handle("texture"), { kind: "prepared" }],
        required: 2,
        spell: (engine, [base, transform]) =>
            `bbl::clone_texture_2d(${engine}, ${base}, ${transform})`,
        result: "texture",
        synchronous: true,
    },
    /**
     * One or more targets' position deltas and optional normal deltas, over a
     * vertex count, at their initial weights (`MORPH_TARGETS`); a mesh's
     * `morphTargets` store attaches it.
     */
    createMorphTargets: {
        features: ["mesh:morph-targets"],
        parameters: [
            handle("engine"),
            { kind: "bag", spell: (targets) => MORPH_TARGETS.target(targets) },
            { kind: "number", precision: "double" },
            { kind: "bag", spell: (weights) => MORPH_TARGETS.weight(weights) },
        ],
        required: 4,
        spellNoEngine: ([, target, vertexCount, weight]) =>
            `bbl::create_morph_targets(${target}, ${vertexCount}, ${weight})`,
        result: "morph-targets",
        synchronous: true,
    },
    /**
     * The pin's two-stream arm only: its optional JOINTS_1/WEIGHTS_1 pair
     * composes another skinned variant, which is not spelled.
     */
    createSkeleton: {
        features: [SCENE_SKELETON.feature],
        parameters: [
            handle("engine"),
            { kind: "typed-array", element: "u16" },
            { kind: "typed-array", element: "f32" },
            { kind: "number", precision: "double" },
            { kind: "typed-array", element: "f32" },
        ],
        required: 5,
        spellNoEngine: ([engine, joints, weights, boneCount, boneData]) =>
            SCENE_SKELETON.create(
                engine ?? "",
                joints ?? "",
                weights ?? "",
                boneCount ?? "",
                boneData ?? "",
            ),
        result: "scene-skeleton",
        synchronous: true,
    },
    updateSkeletonBoneMatrices: {
        features: [SCENE_SKELETON.feature],
        parameters: [
            handle("engine"),
            handle("scene-skeleton"),
            { kind: "typed-array", element: "f32" },
        ],
        required: 3,
        spellNoEngine: ([engine, skeleton, boneData]) =>
            SCENE_SKELETON.update(engine ?? "", skeleton ?? "", boneData ?? ""),
        synchronous: true,
    },
    setMorphTargetWeights: {
        features: ["mesh:morph-targets"],
        parameters: [
            handle("engine"),
            handle("morph-targets"),
            { kind: "prepared" },
        ],
        required: 3,
        spellNoEngine: ([engine, morph, weights]) =>
            `bbl::set_morph_target_weights(${engine}, ${morph}, ${weights})`,
        synchronous: true,
    },
    // The Standard material's global opt-ins: each installs its fragment
    // factory, which the composed variant carries; nothing runs natively.
    enableStandardVertexColors: standardOptIn(
        "material:standard-vertex-colors",
    ),
    enableStandardSkeleton: standardOptIn("material:standard-skeleton"),
    // The pin registers its two plugin bridges, which generation composes
    // with (`pinned-material-plugins.ts`); nothing runs natively.
    enableMaterialPlugins: {
        ...generationStep(1),
        features: ["material:plugins"],
    },
    // The pin's PBR plugin vertex-resource bridge, which generation
    // composes with; nothing runs natively.
    enablePbrMaterialPluginVertexData: {
        ...generationStep(0),
        features: ["material:plugins", "material:pbr-plugin-vertex-data"],
    },
    enableStandardUvOffset: standardOptIn("material:standard-uv-offset"),
    playAnimation: gltfGroupOperation("playAnimation"),
    pauseAnimation: gltfGroupOperation("pauseAnimation"),
    stopAnimation: gltfGroupOperation("stopAnimation"),
    onBeforeRender: {
        features: [],
        parameters: [handle("scene"), { kind: "frame-callback" }],
        required: 2,
        spellNoEngine: ([scene, callback]) =>
            `bbl::on_before_render(${scene}, ${callback})`,
        synchronous: true,
    },
    createDefaultCamera: {
        ordered: true,
        features: ["camera:arc-rotate", "camera:default"],
        parameters: [handle("scene")],
        required: 1,
        spell: (engine, [scene]) =>
            `bbl::create_default_camera(${engine}, ${scene})`,
        result: "camera",
        synchronous: true,
    },
    /**
     * The props are the options struct `pbrMaterialOptionsCpp` spells from
     * `decidePbrMaterialOptions`, in the IR's engine reach's prepared call
     * (`createdPbrMaterialCpp`); their textures attach after creation
     * (`pbrMaterialSettings`). No props are the empty props.
     */
    createPbrMaterial: {
        features: ["material:pbr", "renderer:scene"],
        parameters: [{ kind: "prepared" }],
        required: 0,
        spell: (engine, [options]) =>
            `bbl::create_pbr_material(${engine}, ${options})`,
        result: "material",
        synchronous: true,
    },
    createStandardMaterial: {
        material: { standardMaterial: true },
        features: ["material:standard", "renderer:scene"],
        parameters: [],
        required: 0,
        spell: (engine) => `bbl::create_standard_material(${engine})`,
        result: "material",
        synchronous: true,
    },
    registerScene: {
        ordered: true,
        features: ["renderer:scene"],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) => sceneRegistrationCpp(scene ?? ""),
        synchronous: true,
    },
    createPcfSpotlightShadowGenerator: shadowGeneratorFactory(
        "createPcfSpotlightShadowGenerator",
    ),
    createPcfDirectionalShadowGenerator: shadowGeneratorFactory(
        "createPcfDirectionalShadowGenerator",
    ),
    createCsmDirectionalShadowGenerator: shadowGeneratorFactory(
        "createCsmDirectionalShadowGenerator",
    ),
    createEsmDirectionalShadowGenerator: shadowGeneratorFactory(
        "createEsmDirectionalShadowGenerator",
    ),
    /**
     * The pin keeps the caster list as a lazy task input; what the call
     * decides is which materials compose a no-colour view: the caster
     * pass draws each mesh through its material's own one.
     */
    enableMorphTargetShadows: deformableShadowBounds(
        "enableMorphTargetShadows",
    ),
    enableSkeletonShadows: deformableShadowBounds("enableSkeletonShadows"),
    setShadowTaskCasterMeshes: {
        features: ["material:no-color-view"],
        parameters: [handle("shadow-generator"), { kind: "prepared" }],
        required: 2,
        spell: (engine, [generator, casters]) =>
            `bbl::set_shadow_task_caster_meshes(${engine}, ${generator}, ${casters})`,
        synchronous: true,
    },
    /**
     * `registerScene` plus the scene-owned `ShadowTask`, unshifted ahead
     * of the render task the scene carries: a scene that reaches one has
     * a frame graph, its default render task built first
     * (`defaultRenderTaskFunction`), as `addTask` builds it.
     */
    registerSceneWithShadowSupport: {
        ordered: true,
        features: [
            "shadow:task",
            "frame-graph:resources",
            "renderer:scene",
            "renderer:geometry-output",
            "frame-graph:target-disposal",
        ],
        parameters: [handle("scene")],
        required: 1,
        spellNoEngine: ([scene]) =>
            afterDefaultRenderTask(
                scene ?? "",
                (read) => `bbl::register_scene_with_shadow_support(${read})`,
            ),
        native: {
            name: DEFAULT_RENDER_TASK_FUNCTION,
            lower: defaultRenderTaskFunction,
        },
        synchronous: true,
    },
    enableDeviceLostSceneRecovery: {
        features: ["engine:device-recovery"],
        parameters: [
            handle("engine"),
            {
                kind: "callback-bag",
                members: DEVICE_RECOVERY_CALLBACKS,
                refusal: DEVICE_RECOVERY_OPTION_REFUSAL,
                spell: (callbacks) =>
                    DEVICE_RECOVERY_CALLBACKS.flatMap(({ field }, index) => {
                        const callback = callbacks[index];
                        return callback
                            ? [`registration->${field} = ${callback};`]
                            : [];
                    }).join(" "),
            },
        ],
        required: 1,
        spellNoEngine: ([engine, callbacks]) =>
            callbacks
                ? `[&] { auto registration = ${deviceRecoveryRegistrationCpp(engine ?? "")}; ${callbacks} return registration; }()`
                : deviceRecoveryRegistrationCpp(engine ?? ""),
        result: "device-recovery",
        synchronous: true,
    },
    forceWebGpuDeviceLossForTesting: {
        features: ["engine:device-recovery"],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) => forcedDeviceLossCpp(engine ?? ""),
        synchronous: true,
    },
    startEngine: {
        ordered: true,
        features: ["backend:sdl"],
        parameters: [handle("engine")],
        required: 1,
        spellNoEngine: ([engine]) => `bbl::start_engine(${engine})`,
        synchronous: true,
    },
    /**
     * The context the engine holds (`bbl::ir::held_frame_graph_context`):
     * registration publishes its address, which the program's locals do
     * not outlive. Its update is registered on it.
     */
    createFrameGraphContext: {
        features: [FRAME_GRAPH_CONTEXT.feature],
        irHeader: "ir_frame_graph_context.hpp",
        parameters: [
            handle("engine"),
            {
                kind: "bag",
                callbacks: [FRAME_GRAPH_CONTEXT_UPDATE],
                spell: frameGraphContextUpdateFromBag,
            },
        ],
        required: 1,
        spellNoEngine: ([surface, update]) => {
            const held = `bbl::ir::held_frame_graph_context(${surface})`;
            return update
                ? `[&](auto context) { ${FRAME_GRAPH_CONTEXT.updateCpp("*context", update)}; return context; }(${held})`
                : held;
        },
        result: "frame-graph-context-handle",
        synchronous: true,
    },
    registerFrameGraphContext: {
        ordered: true,
        features: [],
        parameters: [handle("frame-graph-context-handle")],
        required: 1,
        spellNoEngine: ([context]) =>
            FRAME_GRAPH_CONTEXT.registrationCpp(`*${context}`),
        synchronous: true,
    },
});

/** The facts of an operation a caller reads by its name, typed as written. */
type OperationFacts = "sceneMesh" | "material" | "lightKind";

/** A table of operations, each an `EngineOperation` whose facts keep their written types. */
function operations<
    const Table extends Readonly<Record<string, EngineOperation>>,
>(
    table: Table,
): {
    readonly [Name in keyof Table]: EngineOperation &
        Pick<Table[Name], OperationFacts & keyof Table[Name]>;
} {
    return table;
}

/**
 * `updateMeshPositions(engine, mesh, values, vertexOffset?, vertexCount?,
 * sourceVertexOffset?)` and the other attributes' updates: the pin's range
 * write (`update_mesh_<attribute>`).
 */
const MESH_ATTRIBUTE_UPDATES = {
    operations: [
        ["updateMeshPositions", "positions"],
        ["updateMeshUvs", "uvs"],
        ["updateMeshNormals", "normals"],
        ["updateMeshColors", "colors"],
        ["updateMeshTangents", "tangents"],
        ["updateMeshUv2", "uv2"],
    ] as const,
    feature: "mesh:update-attributes",
    cpp: (
        attribute: string,
        engine: string,
        mesh: string,
        values: string,
        vertexOffset: string,
        vertexCount: string,
        sourceVertexOffset: string,
    ): string =>
        `bbl::update_mesh_${attribute}(${[engine, mesh, values, vertexOffset, vertexCount, sourceVertexOffset].join(", ")})`,
} as const;

const operationsByName: ReadonlyMap<string, EngineOperation> = new Map([
    ...Object.entries(ENGINE_OPERATIONS),
    ...Object.entries(PHYSICS_PRIVATE_OPERATIONS),
    ...[...inertPinnedExports].map((name): [string, EngineOperation] => [
        name,
        {
            features: [],
            inert: true,
            parameters: [{ kind: "absorbed" }],
            required: 1,
            spellNoEngine: () => "",
            synchronous: true,
        },
    ]),
    ...MESH_ATTRIBUTE_UPDATES.operations.map(
        ([name, attribute]): [string, EngineOperation] => [
            name,
            {
                features: [MESH_ATTRIBUTE_UPDATES.feature],
                parameters: [
                    handle("engine"),
                    handle("mesh"),
                    { kind: "typed-array", element: "f32" },
                    { kind: "number", precision: "double" },
                    { kind: "number", precision: "double" },
                    { kind: "number", precision: "double" },
                ],
                required: 3,
                spell: (engine, [, mesh, values, offset, count, source]) =>
                    MESH_ATTRIBUTE_UPDATES.cpp(
                        attribute,
                        engine,
                        mesh ?? "",
                        values ?? "",
                        offset ?? "0.0",
                        count === undefined
                            ? "std::nullopt"
                            : `std::optional<double>(${count})`,
                        source ?? "0.0",
                    ),
                synchronous: true,
            },
        ],
    ),
]);

/**
 * `task.updateUniforms()` on a post-process pass or composite: the pin
 * recomputes the pass's uniform block and uploads it; native marks the
 * record so the backend rewrites it from the parameters before the next
 * frame it records.
 */
export function postProcessUniformsUpdateCpp(
    engine: string,
    task: string,
): string {
    return `bbl::update_post_process_uniforms(${engine}, ${task});`;
}

/**
 * The features a frame-graph task factory taking `(config, engine,
 * scene?)` reaches: the scene renderer's where it is given a scene, the
 * bare frame graph's otherwise, then the frame-graph resources and the
 * post-process family.
 */
export function frameGraphTaskFeatures(withScene: boolean): readonly Feature[] {
    return [
        ...(withScene
            ? (["renderer:scene", "renderer:geometry-output"] as const)
            : (["renderer:frame-graph"] as const)),
        "frame-graph:resources",
        "renderer:post-process",
    ];
}

/**
 * A post-process pass's or composite's `outputTexture`: the target it was
 * given, or the one the pin's `prepareOutputTarget` made from its
 * source's descriptor, which its record holds.
 */
export function postProcessOutputTargetCpp(
    engine: string,
    task: string,
): string {
    return `${recordAt(`${engine}.frame_tasks`, task)}.post_process.output_target`;
}

export function ssrOutputTargetCpp(engine: string, task: string): string {
    return `${recordAt(`${engine}.frame_tasks`, task)}.ssr.output_target`;
}

export function ssrCompositeOutputTargetCpp(
    engine: string,
    task: string,
): string {
    return `${recordAt(`${engine}.frame_tasks`, task)}.ssr_composite.output_target`;
}

/**
 * A plain post-process effect's parameter `slot` (`postProcessParamSlot`):
 * a task recording one pass, so its parameter vector is that pass's; the
 * backend rewrites the uniform block from it when `updateUniforms` asks.
 */
export function postProcessParamCpp(
    engine: string,
    task: string,
    slot: number,
): string {
    return `${recordAt(`${engine}.frame_tasks`, task)}.post_process.passes[0].params[${slot}]`;
}

/** A post-process pass's creation from its options (`decidePostProcessTask`). */
export function postProcessTaskCpp(engine: string, options: string): string {
    return `bbl::create_post_process_task(${engine}, ${options})`;
}

/** A composite's creation by its generated factory, from its inputs (`decidePostProcessComposite`). */
export function postProcessCompositeCpp(
    engine: string,
    compositeIndex: number,
    inputs: string,
): string {
    return `bbl::create_composite_post_process_task_${compositeIndex}(${engine}, ${inputs})`;
}

/**
 * A post-process pass or composite of the pin's effect tables
 * (`postProcessEffect`, `postProcessComposite`): its descriptor, which the
 * engine reach prepares whole as the creation, the engine, and the scene
 * whose renderer it reads, if any.
 */
const POST_PROCESS_TASK: EngineOperation = {
    features: [],
    parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
    required: 2,
    spell: (engine, [options]) => postProcessTaskCpp(engine, options ?? ""),
    result: "task",
    synchronous: true,
};

/**
 * A screen-space effect task (`SCREEN_SPACE_KINDS`): its creation by its
 * generated factory from the arguments `decideScreenSpaceTask` spells, the
 * renderer it reaches, why it requires its scene, and the targets the pin
 * publishes on it (its output, and its stable target under the effect's
 * own name), each a record field its factory resolved.
 */
export const SCREEN_SPACE_TASK = {
    feature: "renderer:screen-space",
    sceneRequired:
        "the frame function reads the scene renderer's camera matrices.",
    cpp: (engine: string, taskIndex: number, args: string): string =>
        `bbl::create_screen_space_task_${taskIndex}(${engine}, ${args})`,
    targetCpp: (
        engine: string,
        intrinsic: string,
        task: string,
        property: string,
    ): string | undefined => {
        const field =
            property === "outputTexture"
                ? "output_target"
                : property === screenSpaceFacts(intrinsic).stableTexture
                  ? "stable"
                  : undefined;
        return (
            field &&
            `${recordAt(`${engine}.frame_tasks`, task)}.screen_space.${field}`
        );
    },
    /**
     * A plain store to a task's setting: its `enabled` gate, a boolean, or
     * a scalar its effect declares (`SCREEN_SPACE_SCALAR_SETTINGS`), a
     * number the generated frame function reads from the task's record.
     */
    setting: (
        intrinsic: string,
        setting: string,
        fail: (message: string) => never,
    ): { readonly field: string; readonly value: "boolean" | "number" } =>
        setting === "enabled"
            ? { field: "enabled", value: "boolean" }
            : setting === "resetVersion"
              ? { field: "reset_version", value: "number" }
              : SCREEN_SPACE_SCALAR_SETTINGS.includes(setting) &&
                  screenSpaceDeclaresOption(intrinsic, setting)
                ? { field: nativeSettingName(setting), value: "number" }
                : fail(
                      `Screen-space task '${intrinsic}' has no settable scalar '${setting}'.`,
                  ),
    settingCpp: (
        engine: string,
        task: string,
        field: string,
        value: string,
    ): string =>
        `${recordAt(`${engine}.frame_tasks`, task)}.screen_space.${field} = ${value};`,
} as const;

/** A screen-space task: its descriptor, which the engine reach prepares whole as the factory's arguments, the engine and its scene. */
const SCREEN_SPACE_TASK_OPERATION: EngineOperation = {
    features: [],
    parameters: [{ kind: "prepared" }, handle("engine"), handle("scene")],
    required: 3,
    spellNoEngine: () => "",
    result: "task",
    synchronous: true,
};

/** Each name's operation beyond `operationsByName`, once looked up (`engineOperation`). */
const derivedOperations = new Map<string, EngineOperation | undefined>();

/** The operation a pinned export names, when the engine operations have it. */
export function engineOperation(name: string): EngineOperation | undefined {
    const named = operationsByName.get(name);
    if (named) return named;
    if (!derivedOperations.has(name))
        derivedOperations.set(
            name,
            postProcessEffect(name) ||
                postProcessComposite(name) ||
                name === "createCustomPostProcessTask"
                ? POST_PROCESS_TASK
                : isScreenSpaceIntrinsic(name)
                  ? SCREEN_SPACE_TASK_OPERATION
                  : loweredLibraryOperation(name),
        );
    return derivedOperations.get(name);
}

/** The scene records the operations' scene rules write. */
type SceneRecords = Pick<
    SceneManifestRecorder,
    | "addSceneLight"
    | "addDynamicSceneLight"
    | "recordSceneMeshMaterial"
    | "recordSceneMeshAssetPbrMaterial"
>;

/**
 * `addToScene(scene, light)`: the light takes the next of its scene's
 * light slots. `scene.lights` order is what the pin's shadow receiver
 * fragment names its per-light varyings and bindings by; generators
 * created before the call are patched to the slot. A light read from
 * native data has the runtime handle but no single generation-time
 * identity or kind: the pipeline composes its dynamic light arms, and the
 * runtime add keeps the handle's actual kind and order.
 */
export function recordSceneLight(
    records: SceneRecords,
    scene: ObjectFacts,
    light: ObjectFacts,
): void {
    if (light.lightKind && light.lightIdentity)
        records.addSceneLight(scene, light, light.lightKind);
    else records.addDynamicSceneLight();
}

/**
 * The scene-code PBR material a setter stamps (`setPbrEmissive`): the row
 * a value `createPbrMaterial` made, or a mesh one was assigned to, names;
 * any other material refuses.
 */
export function scenePbrMaterialIndexOf(
    material: Pick<ObjectFacts, "scenePbrMaterialIndex">,
    setter: string,
    fail: (message: string) => never,
): number {
    return (
        material.scenePbrMaterialIndex ??
        fail(
            `${setter} names no scene-code PBR material; only a value ` +
                "createPbrMaterial produced, or a mesh one was assigned " +
                "to, resolves which record to stamp.",
        )
    );
}

/** `setPbrUnlit`'s tint is written into the material UBO its fragment reads. */
export const PBR_UNLIT_TINT_REFUSAL =
    "setPbrUnlit's tint must be a static linear RGB colour: it is written into the material UBO the fragment reads.";

/** The pin reads the bent-normal hooks when a material is first built. */
export const BENT_NORMALS_ORDER_REFUSAL =
    "enableBentNormals is lowered as an unconditional call before " +
    "any scene registration or after every one: a material built before it " +
    "composes without the bent-normal arm.";

/**
 * `setShadowOnly`: composition input the scene PBR material's row records,
 * before registration, and the material record's writes.
 */
export const SHADOW_ONLY = {
    order: "Shadow-only composition requires unconditional construction before scene registration.",
    options: ["color", "opacity", "falloff"],
    /** The record writes, as statements over the material `material` names. */
    statements: (
        engine: string,
        material: string,
        options: NonNullable<ScenePbrMaterialManifest["shadowOnly"]>,
    ): string => {
        const record = recordAt(`${engine}.materials`, material);
        return `${record}.shadow_only = true; ${record}.shadow_only_color = {${options.color.map(floatLiteral).join(", ")}}; ${record}.shadow_only_opacity = ${floatLiteral(options.opacity)}; ${record}.shadow_only_falloff = ${floatLiteral(options.falloff)}; ${record}.alpha_mode = bbl::MaterialAlphaMode::blend`;
    },
} as const;

/**
 * Bone control (`enableBoneControl`): its order, and the bone reads and
 * writes over a loaded skeleton.
 */
export const BONE_CONTROL = {
    order:
        "enableBoneControl installs the pin's builder hook, so " +
        "only a glTF loaded after it carries skeletons. This " +
        "port emits one loader for every load and cannot give " +
        "two assets different builders, so call it before the " +
        "first load.",
    /** The skin's first joint of the name; an invalid handle for a miss. */
    boneByName: (engine: string, skeleton: string, name: string): string =>
        `bbl::get_bone_by_name(${engine}, ${skeleton}, ${name})`,
    visible: (
        engine: string,
        skeleton: string,
        bone: string,
        visible: string,
    ): string =>
        `bbl::set_bone_visible(${engine}, ${skeleton}, ${bone}, ${visible})`,
    /** A bone's world pose, position then rotation lanes, applied at the next bake. */
    worldPoseDeferred: (
        engine: string,
        skeleton: string,
        bone: string,
        lanes: readonly string[],
    ): string =>
        `bbl::set_bone_world_pose_deferred(${engine}, ${skeleton}, ${bone}, ${lanes.join(", ")})`,
    bake: (engine: string, skeleton: string): string =>
        `bbl::bake_skeleton(${engine}, ${skeleton})`,
} as const;

/** `setPbrLightmap`'s refusals. */
export const PBR_LIGHTMAP_REFUSALS = {
    texture:
        "A reached lightmap is a `loadTexture2D` image: the " +
        "extension binds the texture's own view and sampler, " +
        "and its V-flip arm folds the texture-object " +
        "`invertY` this port only records for a loaded one.",
    order:
        "setPbrLightmap is reached before `enablePbrLightmap()`. " +
        "Upstream that setter stamps a material no registered " +
        "extension detects, so nothing composes and nothing " +
        "renders; composition is settled where the call sits " +
        "here, so the opt-in has to precede it.",
    options:
        "Reached lightmap options support level, coordIndex, useAsShadowmap, and gamma.",
    coordIndex:
        "A lightmap samples TEXCOORD_0 or TEXCOORD_1; the pinned " +
        "extension declares no other UV set.",
} as const;

/** `setPbrLightmap`'s native call: the material, its file texture and its run-time level. */
function pbrLightmapCpp(
    engine: string,
    material: string,
    texture: string,
    level: string,
): string {
    return `bbl::set_pbr_lightmap(${engine}, ${material}, ${texture}, ${level})`;
}

/** `setStandardLightmapTexture`'s refusals: its run order and its texture. */
export const STANDARD_LIGHTMAP_REFUSALS = {
    order: "Standard lightmap texture binding requires setup before scene registration.",
    texture: "Standard lightmaps require a loaded file texture or null.",
} as const;

/**
 * A custom-shader descriptor factory's family: a Sprite2D layer's or a
 * billboard system's. A 2D descriptor names a fragment written against a
 * varying struct carrying `uv` and `tint` alone, which a billboard stage
 * would compile against a different contract behind the same names.
 */
export const SPRITE_CUSTOM_SHADER_FAMILIES = {
    createSprite2DCustomShader: "sprite",
    createBillboardCustomShader: "billboard",
} as const;

export type SpriteCustomShaderFactory =
    keyof typeof SPRITE_CUSTOM_SHADER_FAMILIES;

/** The refusals of a descriptor's options a factory does not reach. */
export const spriteCustomShaderRefusals = (
    factory: SpriteCustomShaderFactory,
) => ({
    fragment: `${factory}: 'fragment' must be a WGSL string literal.`,
    emptyFragment: `${factory}: 'fragment' must be a non-empty WGSL string.`,
    extraTextures: `${factory}: 'extraTextures' must be written as an array literal.`,
    extraTexture: `${factory}: each extra texture needs a literal 'name' and a texture.`,
});

/**
 * A custom-shader descriptor's program (src/sprite: the pin takes the
 * fragment as an opaque string it splices into its own composer): its
 * one-based index among its family's distinct (fragment, extra texture
 * names) programs, recorded where new. A second distinct billboard program
 * refuses.
 */
export function spriteCustomShaderProgram(
    manifest: Pick<
        SceneManifestRecorder,
        "spriteCustomShaders" | "recordSpriteCustomShader"
    >,
    factory: SpriteCustomShaderFactory,
    fragment: string,
    extraTextureNames: readonly string[],
    fail: (message: string) => never,
): number {
    if (fragment.trim().length === 0)
        fail(spriteCustomShaderRefusals(factory).emptyFragment);
    const family = SPRITE_CUSTOM_SHADER_FAMILIES[factory];
    const shaders = manifest
        .spriteCustomShaders()
        .filter((entry) => entry.family === family);
    const existing = shaders.findIndex(
        (entry) =>
            entry.fragment === fragment &&
            entry.extraTextures.join("\0") === extraTextureNames.join("\0"),
    );
    if (family === "billboard" && shaders.length > 0 && existing < 0)
        fail("A second distinct billboard custom shader is not lowered.");
    if (existing < 0)
        manifest.recordSpriteCustomShader({
            family,
            fragment,
            extraTextures: [...extraTextureNames],
        });
    return (existing >= 0 ? existing : shaders.length) + 1;
}

/** A layer's or a system's `customShader` that is not a descriptor of its family. */
export function spriteCustomShaderOptionRefusal(
    family: "sprite" | "billboard",
): string {
    return `customShader must be a ${
        family === "sprite"
            ? "createSprite2DCustomShader"
            : "createBillboardCustomShader"
    } descriptor.`;
}

/**
 * A layer's or a system's custom-shader fields read off a descriptor value
 * (`bbl::SpriteCustomShader`), or the plain program's where it has none.
 */
export function spriteCustomShaderFields(descriptor: string | undefined): {
    readonly program: string;
    readonly textures: string;
    readonly textureNames: string;
} {
    return descriptor === undefined
        ? { program: "0u", textures: "{}", textureNames: "{}" }
        : {
              program: `${descriptor}.program`,
              textures: `${descriptor}.textures`,
              textureNames: `${descriptor}.texture_names`,
          };
}

/** A descriptor as its native value (`bbl::SpriteCustomShader`). */
export function spriteCustomShaderCpp(
    index: number,
    textures: readonly string[],
    names: readonly string[],
): string {
    return `bbl::SpriteCustomShader{${index}u, {${textures.join(", ")}}, {${names.map(stringLiteral).join(", ")}}}`;
}

/**
 * The uniform setters, each over the lane counts the uniform it names may
 * have: any reached width, a scalar, three lanes, a matrix.
 */
export const SHADER_UNIFORM_WRITE_LANES = {
    setShaderUniform: [1, 2, 3, 4, 16],
    setShaderFloat: [1],
    setShaderVector3: [3],
    setShaderMatrix: [16],
} as const satisfies Readonly<Record<string, readonly number[]>>;

/**
 * A uniform setter (`SHADER_UNIFORM_WRITE_LANES`): by the uniform's name,
 * which the native runtime resolves (where the program and the name are
 * known, its slot is written directly, `shaderUniformSlot`).
 */
function shaderUniformWrite(): EngineOperation {
    return {
        features: ["material:shader"],
        parameters: [
            handle("material"),
            {
                kind: "bag",
                spell: (name) =>
                    typeof name.knownPrimitive === "string"
                        ? shaderUniformNameCpp(name.knownPrimitive)
                        : name.cpp,
            },
            {
                kind: "bag",
                typedArrayElements: ["f32", "f64"],
                spell: (value) => {
                    const length = value.tupleLength?.();
                    const lanes =
                        length === undefined
                            ? value
                                  .elements?.()
                                  .map((lane) =>
                                      spelledNumber(lane, "A uniform lane"),
                                  )
                            : value.lanes?.(length);
                    // Another value as it is held, a dynamic one read as
                    // its lanes (`bbl::ir::uniform_lanes`).
                    return lanes
                        ? uniformLanesCpp(lanes)
                        : `bbl::ir::uniform_lanes(${value.cpp})`;
                },
            },
        ],
        required: 3,
        spell: (engine, [material, name, value]) =>
            shaderUniformByNameCpp(
                engine,
                material ?? "",
                name ?? "",
                value ?? "",
            ),
        synchronous: true,
    };
}

/**
 * `setPbrAlphaCutoff`'s stamp is read when the scene first builds the
 * material, so the call composes only ahead of registration, run once in
 * run order.
 */
export const PBR_ALPHA_CUTOFF_ORDER_REFUSAL =
    "setPbrAlphaCutoff composes the alpha-test arm, so it requires unconditional construction before scene registration.";

/**
 * Records `setPbrAlphaCutoff` on scene-code PBR material `index`: the
 * alpha-test extension's `detect` turns a positive cutoff into
 * PBR_HAS_ALPHA_TEST. Both blended and opaque materials may carry a cutoff.
 */
export function recordPbrAlphaCutoff(
    manifest: Pick<SceneManifestRecorder, "recordScenePbrAlphaCutoff">,
    index: number,
    cutoff: number,
    fail: (message: string, at: "cutoff" | "call") => never,
): void {
    if (!Number.isFinite(cutoff))
        fail("setPbrAlphaCutoff's cutoff must be a finite number.", "cutoff");
    manifest.recordScenePbrAlphaCutoff(index, cutoff);
}

/**
 * A PBR layer setter (`PBR_LAYER_SETTERS`): the material, then the
 * arguments its options spell (`pbrLayerArguments`), which the engine
 * reach prepares where the call records its material's layer.
 */
function pbrLayerOperation(native: string): EngineOperation {
    return {
        features: [],
        parameters: [handle("material"), { kind: "prepared" }],
        required: 2,
        spell: (engine, [material, layer]) =>
            `${native}(${engine}, ${material}, ${layer})`,
        synchronous: true,
    };
}

/**
 * `setAlphaToCoverage`'s target (src/render/alpha-to-coverage.ts): the pin's
 * target set is a WeakSet the pipeline owners consult when they build. A
 * Standard or PBR material's membership is its record's flag, which the
 * render plan copies onto each draw; a shader material's is its program's
 * (`set_alpha_to_coverage`). A node material and any other refuse.
 */
export function alphaToCoverageTarget(
    material: Pick<
        ObjectFacts,
        | "shaderVariant"
        | "possibleSceneShaderVariants"
        | "nodeMaterialIndex"
        | "standardMaterial"
        | "scenePbrMaterialIndex"
        | "assetPbrMaterial"
    >,
    fail: (message: string) => never,
): "shader" | "record" {
    if (material.shaderVariant || material.possibleSceneShaderVariants?.length)
        return "shader";
    if (material.nodeMaterialIndex !== undefined)
        fail("Alpha-to-coverage is not supported for NodeMaterial.");
    if (!material.standardMaterial && !isPbrMaterialValue(material))
        fail("setAlphaToCoverage reaches Standard, PBR and shader materials.");
    return "record";
}

/**
 * `setAlphaToCoverage` on a target: a material of the family
 * `alphaToCoverageTarget` answers, a billboard system or a Sprite2D layer.
 */
export function alphaToCoverageCpp(
    target: "shader" | "record" | "billboard" | "sprite-layer" | "text",
    engine: string,
    object: string,
    enabled: string,
): string {
    switch (target) {
        case "shader":
            return `bbl::set_alpha_to_coverage(${engine}, ${object}, ${enabled})`;
        case "record":
            return `${recordAt(`${engine}.materials`, object)}.alpha_to_coverage = ${enabled}`;
        case "billboard":
            return `bbl::set_billboard_alpha_to_coverage(${engine}, ${object}, ${enabled})`;
        case "sprite-layer":
            return `bbl::set_sprite_2d_alpha_to_coverage(${engine}, ${object}, ${enabled})`;
        // A text renderable carries its own pipeline state.
        case "text":
            return `bbl::set_alpha_to_coverage(${object}, ${enabled})`;
    }
}

/**
 * A made material's facts: its operation's family (`EngineOperation.material`)
 * and, for a Standard one, its own composition input, which stores to it
 * update (`recordMaterialFieldStore`).
 */
export function madeMaterialFacts(
    facts: Pick<ObjectFacts, "standardMaterial">,
): Pick<ObjectFacts, "standardMaterial" | "standardMaterialInput"> {
    return facts.standardMaterial
        ? { ...facts, standardMaterialInput: {} }
        : { ...facts };
}

/**
 * `mesh.material = material` on a mesh with a scene profile: the profile
 * records the material's families (PBR, node, standard and its plugins, a
 * scene shader program) and a loaded asset PBR material.
 */
export function recordMeshMaterial(
    records: SceneRecords,
    meshProfile: number,
    material: ObjectFacts,
): void {
    records.recordSceneMeshMaterial(meshProfile, {
        pbrMaterial: material.scenePbrMaterialIndex ?? null,
        nodeMaterial: material.nodeMaterialIndex ?? null,
        standardMaterial: material.standardMaterial === true,
        standardMaterialPluginIndex: material.standardMaterialPluginIndex,
        // Only a scene-local program: the other families that carry a
        // variant settle their own instanced form from their options.
        sceneShaderVariant: material.sceneShaderVariant,
        sceneShaderVariants: material.possibleSceneShaderVariants,
    });
    if (material.assetPbrMaterial)
        records.recordSceneMeshAssetPbrMaterial(meshProfile);
}
