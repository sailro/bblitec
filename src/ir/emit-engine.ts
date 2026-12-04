import ts from "typescript";
import { lowerEngineSoundsDisposal } from "../lowering/audio-engine-disposal.js";
import { compositeScalarCpp } from "../lowering/post-process-accessors.js";
import { pinnedMatrix } from "../compiler/data-types.js";
import {
    compositeGizmoPartCpp,
    compositeGizmoPartFoundCpp,
    editGizmoDisposePointerCpp,
    editGizmoDragCpp,
    POINTER_DRAG_FLAGS,
    pointerDragFlagCpp,
    POSITION_GIZMO_PARTS,
    utilityLayerSceneCpp,
} from "../gizmo-shapes.js";
import {
    MESH_PRIMITIVE_FEATURES_REFUSAL,
    MESH_PRIMITIVE_OPTIONS,
    MESH_PRIMITIVE_RECORD_FIELDS,
    meshPrimitiveStateFromValueCpp,
    representedPrimitiveFeatures,
} from "../compiler/mesh-primitive.js";
import type {
    IrEngineCreation,
    MarkupQuerySpelling,
    StoreSpelling,
    TaskTarget,
} from "./engine-reach.js";
import { isPlainRecord } from "./engine-reach.js";
import { pluginListAttachCpp } from "./material-plugins.js";
import {
    isLibraryNodeHandle,
    LIBRARY_NODE_PARENT,
} from "../compiler/lowered-record-surface.js";
import { setPbrTextureCpp } from "../compiler/pbr-texture-slots.js";
import {
    MEDIA_QUERY,
    offscreenCanvasSizeStoreCpp,
} from "../compiler/canvas.js";
import { audioWrite, isAudioNodeType } from "../compiler/audio-surface.js";
import { CHARACTER_CONTROLLER } from "../compiler/intrinsics/character-controller.js";
import { physicsBodyNodeCpp } from "../compiler/physics-surface.js";
import {
    webAudioMemberAssign,
    webAudioMemberRead,
} from "../lowering/web-platform-schema.js";
import {
    TEXT_LAYER_SCALARS,
    textDataExtentCpp,
    textDataRunsCpp,
    textLayerMemberCpp,
    textLayerPositionCpp,
    textLayerPositionWriteCpp,
    textRenderableTransform,
    textTransformArity,
    textTransformSetCpp,
} from "../compiler/text-surface.js";
import type { TaskTexture } from "../compiler/intrinsics/geometry-task-options.js";
import {
    engineObjectCppType,
    isEngineObjectKind,
    type EngineObjectKind,
} from "../compiler/data-types/handles.js";
import { engineHandleKind } from "./storage.js";
import {
    cameraRecordField,
    engineCounter,
    fieldLocation,
    isBarrierProperty,
    fieldOptionalScalar,
    fieldPrimitive,
    accessNumberRead,
    helperDataRead,
    helperStoreCpp,
    helperPrimitiveRead,
    helperNumberRead,
    helperPromiseRead,
    storedTextureSizeCpp,
    handleCollectionLocation,
    optionalFieldFound,
    spriteRendererLayersCpp,
    fieldValueKind,
    helperHandleRead,
} from "../compiler/properties.js";
import { helperDataValue } from "./engine-data-reads.js";
import { materialPluginsAttachCpp } from "../compiler/material-plugin.js";
import { CAMERA_SCALAR_WRITES } from "../compiler/camera-writes.js";
import { physicsViewerSceneCpp } from "../compiler/physics-viewer-material.js";
import { assetMeshWalkCpp } from "../compiler/handle-collections.js";
import {
    nodeMaterialInputsCpp,
    setNodeInputScalarCpp,
    setNodeInputTextureCpp,
} from "../compiler/node-input-surface.js";
import {
    CAMERA_VIEWPORT_LANES,
    cameraViewportLaneRefusal,
    cameraViewportStoreCpp,
} from "../compiler/intrinsics/camera.js";
import {
    lowerResizeSurface,
    surfaceMaxPixelRatioCpp,
    surfaceMaxPixelRatioStoreCpp,
    surfaceResizeInstallCpp,
} from "../compiler/surface-pixel-ratio.js";
import {
    cameraScalarWrite,
    cameraTargetWrite,
    cameraVectorComponentWrite,
    cameraVectorField,
} from "../compiler/camera-setters.js";
import {
    directPropertyPrecision,
    lightProperties,
    lightSetter,
    lightSetterCpp,
    lightVectorAxis,
    lightVectorComponentCpp,
    meshBoundOverrideCpp,
    meshBoundSide,
    meshBoundSourceCpp,
    materialColorArray,
    gltfGroupFieldStore,
    lightShadowGeneratorStoreCpp,
    materialColorArrayCpp,
    receiveShadowsStoreCpp,
    recordNameStoreCpp,
    SCENE_LIGHT_LIST_CLEAR_ONLY,
    sceneLightListClearCpp,
    standardDiffuseTexture,
    materialRecordField,
    materialSourceStoreCpp,
    meshRecordField,
    meshRenderOrderStoreCpp,
    storedDiffuseOperand,
    LOCAL_MATRIX_CLEAR_ONLY,
} from "../compiler/assignments.js";
import {
    meshTransformComponentCpp,
    sceneNodeLaneCpp,
    sceneNodeThinInstancesInCpp,
    sceneNodeVectorCpp,
    SPLAT_TRANSFORM_LANES,
    meshTransformSetCpp,
    nodeTransformSetCpp,
    sceneNodeTransformDescriptor,
    sceneNodeComponentCpp,
} from "../scene-node-transform-descriptor.js";
import {
    SCENE_IMAGE_PROCESSING_PROPERTIES,
    sceneImageProcessingNumberPlace,
    sceneToneMappingCpp,
    sceneToneMappingEnabledCpp,
} from "../compiler/scene-image-processing.js";
import { toneMappingExportNames } from "../pinned-tone-mapping.js";
import { recordAt } from "../compiler/record-access.js";
import {
    lightKindFacts,
    lightKinds,
    type LightKind,
    type Value,
} from "../compiler/types.js";
import {
    doubleCpp,
    doubleLiteral,
    floatLiteral,
    stringLiteral,
} from "../cpp-literals.js";
import {
    engineCreationCpp,
    requiredLimitsCpp,
    SPRITE_LAYER_VIEW,
    type EngineCreationOptions,
    engineOptionsCpp,
    realmEngineCreationCpp,
    realmEngineStartCpp,
    engineOperation,
    meshMaterialAssignmentCpp,
    postProcessParamCpp,
    includedMeshesDefinition,
    meshIdWriteDefinition,
    meshIdsDefinition,
    publishedTextureValueCpp,
    renderTextureValueCpp,
    optionalRenderTextureBoxedCpp,
    optionalRenderTextureValueCpp,
    postProcessUniformsUpdateCpp,
    retainedRenderTextureCpp,
    renderTextureSamplerCpp,
    sceneCameraAssignmentCpp,
    SPLAT_DATA_UPDATE,
    GPU_ERROR_LISTENER,
    LIGHT_PARENT_KINDS,
    PARENT_STORE,
    CHILD_PUSH,
    lightParentCpp,
    animationGroupMaskCpp,
    propertyGroupCurrentTimeCpp,
    propertyGroupReadCpp,
    rectAreaLightEmissionCpp,
    unprocessedAreaLightImageCpp,
    MORPH_TARGETS,
    SCENE_SKELETON,
    TYPED_ARRAY_ELEMENTS,
    GPU_PICKING,
    type TypedArrayElement,
    type EngineArgument,
    type EngineOperation,
    type PreparedCall,
    type PreparedSpelling,
    type SpelledField,
    type BagCallback,
    SURFACE_SCENE_REGISTRATION,
    AUDIO_ENGINE_DISPOSAL,
    FRAME_GRAPH_CONTEXT,
    taskGateStoreCpp,
    SCREEN_SPACE_TASK,
    DEFAULT_RENDER_TASK_READ,
    VAT_HANDLE,
    deviceRecoveryDisableCpp,
} from "../engine-operations.js";
import {
    loweredNodeRotationWrite,
    loweredRecordRead,
    loweredRecordWrite,
} from "../lowered-library-operations.js";
import {
    FROZEN_PARTICLE_READS,
    NATIVE_NODE_PARTICLES,
    nodeParticleColumnWriteCpp,
} from "../compiler/particle-buffer.js";
import {
    frozenParticleSheetCpp,
    PARTICLE_SHEET_INDICES,
} from "../compiler/particle-sheet.js";
import {
    particleSprite2DAliveCpp,
    particleSprite2DOriginCpp,
} from "../compiler/intrinsics/particle.js";
import {
    VAT_BAKE_FIELDS,
    vatBakeFieldCpp,
} from "../compiler/intrinsics/vat.js";
import {
    deviceSamplerCpp,
    SAMPLER_DESCRIPTOR_REFUSAL,
    samplerDescriptorMember,
} from "../compiler/intrinsics/sampler.js";
import {
    gpuTextureViewCpp,
    TEXTURE2D_PARTS,
    texture2DFromPartsCpp,
} from "../compiler/data-sinks/resources.js";
import {
    eventParameterUse,
    eventReaderRefusal,
    eventRecordCpp,
    recordEventCpp,
    type EventProgram,
} from "./event-records.js";
import {
    callbackFunction,
    engineConstantName,
    generationValue,
    detachCall,
    engineCallName,
    heldValue,
    objectFields,
    possibleValues,
    recordMember,
    UNKNOWN_AT_GENERATION,
    unview,
    type GenerationValue,
} from "./engine.js";
import type {
    IrBinaryOperator,
    IrExpression,
    IrFunction,
    IrLogicalOperator,
} from "./model.js";
import { refuse } from "./refusal.js";
import {
    ssaoRecordCpp,
    ssaoTemporalCpp,
} from "../compiler/intrinsics/ssao-options.js";
import { runtimeMeshCreationCpp } from "../compiler/runtime-construction.js";
import { holdsOnly, isNullable, nullability } from "../compiler/type-facts.js";

/**
 * Engine emission: how the IR's engine operations, engine object
 * properties and handles spell over the native runtime, through the
 * shared engine operations (`src/engine-operations.ts`) and the entry
 * compiler's own tables (`propertyRules`, the light assignments). The C++
 * emitter calls it through `EngineEmission` for an intrinsic of the
 * pinned package and for a property of a handle-held object.
 */
export interface EngineEmission {
    /** The native type of a handle representation (`bbl::MeshHandle`). */
    handleType(handle: EngineObjectKind): string;
    /**
     * A run-time store of a native node-particle set's program the engine
     * reach recorded: a system's scalar (`native-particle-scalar`), named
     * by its indices, or `Math.random`'s override (`random-override`);
     * undefined for another store.
     */
    nativeParticleStore(
        site: IrExpression,
        value: (operand?: IrExpression) => EngineOperand,
    ): string | undefined;
    /**
     * An engine operation's call, its operands spelled; undefined when
     * `name` (`createSphere`) is no engine operation the IR spells.
     */
    call(
        name: string,
        args: readonly EngineOperand[],
        node: ts.Node,
        expression: IrExpression,
    ): EngineSpelled | undefined;
    /**
     * `key in object` on a handle-held object, where the engine answers
     * it (a scene node's `thinInstances`); undefined for another key.
     */
    inTest(object: EngineOperand, key: string): string | undefined;
    /** A property read on a handle-held object, `site` the read. */
    read(
        object: EngineOperand,
        name: string,
        site: IrExpression,
    ): EngineSpelled;
    /**
     * A read the engine reach spelled whole (a live pure-2D bridge's
     * `system.buffer.alive`, a frozen buffer's count or column element,
     * `index` its element's index), its object never evaluated; undefined
     * for another read.
     */
    wholeRead(
        site: IrExpression,
        index?: () => EngineOperand,
    ): EngineSpelled | undefined;
    /**
     * A property store on a handle-held object (`site`, the store), as a
     * statement; a compound one (`+=`) applies `operator` to the property
     * first.
     */
    write(
        object: EngineOperand,
        name: string,
        value: EngineOperand,
        site: IrExpression,
        operator?: IrBinaryOperator | IrLogicalOperator,
    ): string;
    /**
     * `delete object.<name>` on a view of a handle-held object (a DOM
     * element's dataset entry), as a statement; undefined for another.
     */
    remove?(object: EngineOperand, name: string): string | undefined;
    /**
     * `object.<vector>.<component>` read on a handle-held object; undefined
     * where the vector is no lane of the object.
     */
    vectorComponentRead(
        object: EngineOperand,
        vector: string,
        component: string,
    ): EngineSpelled | undefined;
    /**
     * `object.<vector>.<component> = value` on a handle-held object
     * (`site`, the store), as statements; a compound one (`+=`) applies
     * `operator` to the component.
     */
    vectorComponentWrite(
        object: EngineOperand,
        vector: string,
        component: string,
        value: EngineOperand,
        site: IrExpression,
        operator?: IrBinaryOperator | IrLogicalOperator,
    ): readonly string[];
    /**
     * `object.<vector>.set(...)` on a handle-held object, as statements:
     * its arguments listed, or one array value spread (`set(...lanes)`),
     * read lane by lane.
     */
    vectorSet(
        object: EngineOperand,
        vector: string,
        args: readonly EngineOperand[] | { readonly spread: EngineOperand },
        node: ts.Node,
    ): readonly string[];
    /**
     * `object.<name>` on a handle-held object where it is a native colour
     * field of `kind` (`scene.clearColor`): its location; undefined for
     * another property.
     */
    colorField(
        object: EngineOperand,
        name: string,
        kind: "color3" | "color4",
    ): string | undefined;
    /**
     * The read `site` of a render texture the task `object` publishes
     * (`EngineReach.taskTextures`): its reference, for a slot taking it;
     * undefined for another read.
     */
    taskTexture(object: EngineOperand, site: IrExpression): string | undefined;
    /**
     * A render texture slot's value held in a dynamic place (`value`, a
     * record's field): its reference, a render target's own or a texture
     * a task publishes (`renderTextureValueCpp`).
     */
    heldTexture(value: string): string;
    /** The declarations the reach lowered for the call `setAttribute("style", known)`; undefined for another call. */
    styleAttribute(call: IrExpression): string | undefined;
    /** The elements of known markup the query `call` finds (the reach's); undefined for another call. */
    markupQuery(call: IrExpression): MarkupQuerySpelling | undefined;
    /** The `fetch` call over the packaged files the reach registered, by the URL it selects with; undefined for another call. */
    packagedFetch(
        call: IrExpression,
    ): ((selected: string) => string) | undefined;
    /**
     * `object.<method>(...)` on a handle-held object yielding a value: a
     * GPU texture's whole view, a device's new sampler; undefined for
     * another method.
     */
    valueMethod(
        object: EngineOperand,
        method: string,
        args: readonly EngineOperand[],
        node: ts.Node,
    ): EngineSpelled | undefined;
    /** A `Texture2D` of GPU parts (`TEXTURE2D_PARTS`), each part by name. */
    partsTexture(
        part: (name: string) => EngineOperand,
        node: ts.Node,
    ): EngineSpelled;
    /** `object.<method>(...)` on a handle-held object, as a statement. */
    method(
        object: EngineOperand,
        method: string,
        args: readonly EngineOperand[],
        node: ts.Node,
    ): string;
    /** `node.children.push(child)` on a mesh or a transform node's own list (`CHILD_PUSH`), as a statement. */
    childPush(node: EngineOperand, child: EngineOperand, site: ts.Node): string;
    /**
     * A proven recursive fill's loop over `entities` (`mesh-walk-fill`,
     * `site` its read), as a statement: the container's packaged walk
     * pushed onto `list`, a dynamic array; undefined for another loop.
     */
    meshWalkFill(
        container: () => EngineOperand,
        list: () => string,
        site: IrExpression,
    ): string | undefined;
    /**
     * A frozen particle system's column the run writes (`site`, the store;
     * `particle-column`), as a statement; undefined for another store.
     */
    particleColumnWrite(
        site: IrExpression,
        value: () => EngineOperand,
    ): string | undefined;
}

/** An operand as emission holds it: its C++, its IR expression, its handle kind when it holds one. */
/** The program's `bbl::StoredEngine`: the engine as an engine handle is held. */
export const STORED_ENGINE_HANDLE_CPP = "stored_engine";

export interface EngineOperand {
    readonly cpp: string;
    readonly expression: IrExpression;
    readonly handle?: EngineObjectKind;
    /** An object literal operand's field, spelled when asked. */
    readonly field?: (name: string) => EngineOperand | undefined;
    /**
     * An object literal copying a value first (`{ ...run, defaultColor }`,
     * `copiedObjectFields`): the value it copies and its own fields, each
     * spelled when asked; never spelled whole.
     */
    readonly copied?: {
        readonly source: () => EngineOperand;
        readonly names: readonly string[];
        readonly field: (name: string) => EngineOperand | undefined;
    };
    /**
     * A record a local holds, no literal, every object of which literals of
     * one shape made (`recordShape`): its field names in that shape's order
     * and its fields read off it, which an options bag takes (`spelledField`).
     */
    readonly record?: {
        readonly names: readonly string[];
        readonly field: (name: string) => EngineOperand | undefined;
    };
    /**
     * A dictionary a local holds (`Record<string, T>`, no named property):
     * its value at a key, read at run time, which only a key the engine
     * reach knows set may ask (a node material's textures).
     */
    readonly entry?: (name: string) => EngineOperand | undefined;
    /** An array literal operand's elements, spelled when asked. */
    readonly elements?: () => readonly EngineOperand[];
    /**
     * The first `count` elements of an array-valued operand as native
     * doubles, the operand evaluated once; undefined when it is not
     * array-valued.
     */
    readonly lanes?: (
        count: number,
        check?: (size: string) => string,
    ) => readonly string[] | undefined;
    /**
     * A typed-array operand as the native `js::TypedArray` of `element`
     * (`TYPED_ARRAY_ELEMENTS`, or `u8` a Uint8Array), sharing the value's
     * buffer, checked at run time to be one (a TypeError naming `what`, the
     * operation); undefined when it is not held as a value.
     */
    readonly typedArray?: (
        element: TypedArrayElement | "u8",
        what: string,
    ) => string | undefined;
    /**
     * The operand's first `count` number lanes as a `bbl::js::Array<double>`,
     * the operand evaluated once; undefined when it is not held as a value.
     */
    readonly numberList?: (count: number) => string | undefined;
    /** The operand as a `bbl::ir::Value`, boxed from the form it is held in. */
    readonly boxed?: () => string;
    /**
     * An ArrayBuffer operand as the native `js::ArrayBuffer`, sharing its
     * bytes, checked at run time to be one (a TypeError naming `what`);
     * undefined when it is not held as a value.
     */
    readonly arrayBuffer?: (what: string) => string | undefined;
    /** The operand as a `std::string`, converted from the form it is held in (a string a value holds, checked). */
    readonly text?: () => string;
    /** The operand's ToString as a `std::string` (what a DOMString setter stores). */
    readonly stringified?: () => string;
    /** The operand as a `bool`, converted from the form it is held in (a boolean a value holds, checked). */
    readonly asBoolean?: () => string;
    /** A native colour field the operand reads (`scene.clearColor`), its location; undefined for another operand. */
    readonly color4?: () => string | undefined;
    /** A render texture the operand reads, its reference: one a task publishes (`EngineEmission.taskTexture`), or one a dynamic place holds (`EngineEmission.heldTexture`); undefined for another operand. */
    readonly renderTexture?: () => string | undefined;
    /** The operand as a `double`, converted from the form it is held in (a number a value holds, checked). */
    readonly asNumber?: () => string;
    /**
     * The operand as a `double` a spelling may read several times (an
     * option several fields default to): one whose read runs code is bound
     * once before the call; undefined where the call binds nothing.
     */
    readonly onceNumber?: () => string | undefined;
    /** A property read's engine object (`light.direction`'s light), spelled when asked; undefined for another operand. */
    readonly owner?: () => EngineOperand | undefined;
    /**
     * An options literal's conditional spread (`conditionalOptionLiteral`):
     * its test, and each arm, the literal with that arm's fields, read as a
     * record (`record`) or as a later spread's arms; never spelled whole.
     */
    readonly arms?: {
        readonly condition: EngineOperand;
        readonly then: EngineOperand;
        readonly otherwise: EngineOperand;
    };
    /**
     * An object's or an array's fields at run time (a name is a property,
     * a number an element), each ToNumber: an operand whose read runs code
     * (`hasEffects`) bound once before the call, or undefined where the
     * call binds nothing.
     */
    readonly numberFields?: (
        keys: readonly (string | number)[],
    ) => readonly string[] | undefined;
    /** `SpelledField.orAbsent`: a value its type admits undefined for. */
    readonly orAbsent?: SpelledField["orAbsent"];
    /** `SpelledField.readOnce`: a record held as a value. */
    readonly readOnce?: SpelledField["readOnce"];
    /**
     * The operand as the handle of `kind`, which the place it goes to
     * fixes: a value held dynamically unboxed, checked to be one (a
     * TypeError otherwise); refused where its form cannot hold one.
     */
    readonly asHandle?: (kind: EngineObjectKind) => string;
    /** As `asHandle`, undefined the handle that names none (`T | undefined`). */
    readonly asOptionalHandle?: (kind: EngineObjectKind) => string;
}

/**
 * What an engine operation or read yields: its C++ and its handle kind, if
 * it yields a handle; `value` where it yields a dynamic value (a realm
 * engine's start, a promise).
 */
export interface EngineSpelled {
    readonly cpp: string;
    readonly handle?: EngineObjectKind;
    readonly value?: true;
    /** The JavaScript primitive a native field read yields, which emission converts to the held form. */
    readonly primitive?: "number" | "boolean" | "string";
}

/** A native function definition: its prototype, then its lines. */
export interface NativeDefinition {
    readonly prototype: string;
    readonly lines: readonly string[];
}

/**
 * The native functions a program's engine operations reached (a lowered
 * pinned helper), each lowered once and defined once at namespace scope,
 * whichever engine spelling reached it.
 */
export class NativeDefinitions {
    private readonly definitions = new Map<string, NativeDefinition>();

    /** Defines `name` by `lower` once; returns `name`. */
    define(name: string, lower: (name: string) => NativeDefinition): string {
        if (!this.definitions.has(name))
            this.definitions.set(name, lower(name));
        return name;
    }

    /** Their prototypes, then their definitions. */
    cpp(): string[] {
        const definitions = [...this.definitions.values()];
        return [
            ...definitions.map((definition) => definition.prototype),
            ...definitions.flatMap((definition) => definition.lines),
        ];
    }
}

/** What engine emission knows of the program: its window and the engine its operations run on. */
export interface EngineEmissionOptions {
    /** The window title, as a C++ string literal. */
    readonly title: string;
    readonly width: number;
    readonly height: number;
    /** The C++ naming the program's engine (the local its `createEngine` result is held in). */
    readonly engine: string;
    /**
     * The spellings the engine reach prepared for `prepared` arguments
     * (`src/ir/engine-reach.ts`), by argument.
     */
    readonly prepared: ReadonlyMap<IrExpression, PreparedSpelling>;
    /** The calls whose whole spelling the engine reach prepared, by call. */
    readonly preparedCalls: ReadonlyMap<IrExpression, PreparedCall>;
    /**
     * What prepared calls return where their row does not say it
     * (`EngineReach.heldResults`): an engine object, or a JavaScript value
     * (a run-time load's promise).
     */
    readonly heldResults: ReadonlyMap<IrExpression, EngineObjectKind | "value">;
    /** The meshes the engine reach constructed out of run order, by call: the runtime profile each draws through. */
    readonly runtimeMeshes: ReadonlyMap<IrExpression, number>;
    /** What the engine reach recorded for a store, by the store (`EngineReach.storeSpellings`). */
    readonly storeSpellings: ReadonlyMap<IrExpression, StoreSpelling>;
    /** The render textures tasks publish, by the read (`EngineReach.taskTextures`). */
    readonly taskTextures: ReadonlyMap<IrExpression, TaskTexture>;
    /** The render targets tasks publish, by the read (`EngineReach.taskTargets`). */
    readonly taskTargets: ReadonlyMap<IrExpression, TaskTarget>;
    /** What `createEngine`'s options set of the native engine's creation (`EngineReach.engineCreation`). */
    readonly engineCreation: IrEngineCreation;
    /** Whether the engine's surface is a canvas element of its host page (`EngineReach.pageSurface`). */
    readonly pageSurface: boolean;
    /** The engine's sample count (`knownEngineSampleCount`), which `engine.msaaSamples` reads. */
    readonly engineSamples: 1 | 4 | undefined;
    /** The functions the engine reach walked as callbacks the engine calls; no other spells as one. */
    readonly callbacks: ReadonlySet<IrFunction>;
    /** The program's functions and classes, which a callback's parameter may be read in (`eventParameterUse`). */
    readonly program: EventProgram;
    /**
     * Whether the program is a realm application (`EngineFacts.realm`): its
     * engine is created on the window's canvas and started as a promise.
     */
    readonly realm: boolean;
    /**
     * Whether the program belongs to a worker application (`ir_worker.hpp`):
     * a canvas it holds as a value may be an OffscreenCanvas.
     */
    readonly workers: boolean;
    /** The program's native definitions, which its operations add to. */
    readonly native: NativeDefinitions;
    /**
     * The page's location as links read it: the document's URL
     * (`documentUrlCpp`), and a link's navigation (`linkNavigationInstallCpp`).
     */
    readonly location: {
        readonly documentUrl: string;
        readonly linkNavigation: (engine: string) => string;
    };
}

export function engineEmission(options: EngineEmissionOptions): EngineEmission {
    return {
        handleType: engineObjectCppType,
        call: (name, args, node, expression) => {
            const operation = engineOperation(name);
            if (!operation) return undefined;
            if (args.length < operation.required)
                refuse(
                    node,
                    `${name} takes at least ${operation.required} argument(s).`,
                );
            if (args.length > operation.parameters.length)
                refuse(
                    node,
                    `${name} takes at most ${operation.parameters.length} argument(s).`,
                );
            // The creation's limits the run reads off the record the
            // options hold (`IrEngineCreation.limitsAtRunTime`).
            const engineCreation = (): EngineCreationOptions => {
                const { limitsAtRunTime, ...known } = options.engineCreation;
                if (!limitsAtRunTime) return known;
                const limits = args[1]?.field?.("requiredLimits");
                const read =
                    (limits && spelledField(limits, name).readOnce) ??
                    refuse(
                        node,
                        "createEngine's requiredLimits are not read here.",
                    );
                return {
                    ...known,
                    requiredLimits: read((property) =>
                        requiredLimitsCpp(
                            limitsAtRunTime.map((limit) => [
                                stringLiteral(limit),
                                `bbl::ir::to_number(${property(limit).cpp})`,
                            ]),
                        ),
                    ),
                };
            };
            if (options.realm && name === "createEngine") {
                const canvas = args[0];
                // In a worker application, the canvas as a value: an element
                // or an OffscreenCanvas, which `bbl::ir::create_realm_engine`
                // tells apart at run time. Otherwise the element; one held as
                // a value (a `RenderCanvas` parameter) checked at run time.
                const held =
                    options.workers && canvas
                        ? canvas.handle === undefined
                            ? canvas.cpp
                            : `bbl::ir::box_engine(${canvas.cpp})`
                        : undefined;
                const element =
                    held === undefined && canvas?.handle === "ui-element"
                        ? canvas.cpp
                        : held === undefined && canvas?.handle === undefined
                          ? canvas &&
                            spelledField(canvas, name).asHandle?.("ui-element")
                          : undefined;
                const created = held
                    ? `bbl::ir::create_realm_engine(${engineOptionsCpp(
                          options.title,
                          options.width,
                          options.height,
                          engineCreation(),
                      )}, canvas)`
                    : element &&
                      realmEngineCreationCpp(
                          options.title,
                          options.width,
                          options.height,
                          "canvas",
                          engineCreation(),
                      );
                if (!created)
                    return refuse(
                        node,
                        "A realm engine is created on a canvas element of the window or, in a worker, on an OffscreenCanvas.",
                    );
                const resize = options.native.define(
                    "native_resize_surface",
                    lowerResizeSurface,
                );
                // Its canvas element kept for `engine.canvas`.
                return {
                    cpp: `[&]() { const auto canvas = ${held ?? element}; auto engine = ${created}; bbl::ir::remember_engine_canvas(*engine, canvas); ${surfaceResizeInstallCpp("engine", resize)} return engine; }()`,
                    handle: "engine",
                };
            }
            // A scene presenting into its page's canvas or an additional
            // surface registers through its default render task.
            if (
                (options.pageSurface ||
                    options.storeSpellings.get(expression)?.kind ===
                        "surface-scene-registration") &&
                name === "registerScene" &&
                args[0]
            ) {
                options.native.define(
                    SURFACE_SCENE_REGISTRATION.native.name,
                    SURFACE_SCENE_REGISTRATION.native.lower,
                );
                return { cpp: SURFACE_SCENE_REGISTRATION.cpp(args[0].cpp) };
            }
            // An audio engine's disposal, its native disposal defined once.
            if (name === "disposeAudioEngine")
                options.native.define(
                    AUDIO_ENGINE_DISPOSAL,
                    lowerEngineSoundsDisposal,
                );
            // A realm engine's start is a promise of its first frame, awaited.
            if (options.realm && name === "startEngine" && args[0])
                return {
                    cpp: `bbl::ir::promise_void(${realmEngineStartCpp(args[0].cpp)})`,
                    value: true,
                };
            const engine =
                name === "createEngine"
                    ? engineCreationCpp(
                          options.title,
                          options.width,
                          options.height,
                          engineCreation(),
                      )
                    : options.engine;
            // An operation spelling nothing is generation's, whose call the
            // engine reach erases: one left here would emit no expression.
            const spelledCall = (cpp: string): string =>
                cpp === ""
                    ? refuse(
                          expression.node,
                          `The engine operation ${name} spells nothing: generation consumes it, and the engine reach did not erase this call.`,
                      )
                    : cpp;
            const held = options.heldResults.get(expression);
            const result =
                held === "value"
                    ? { value: true as const }
                    : held
                      ? { handle: held }
                      : engineCallResult(operation);
            // A mesh a creation site makes at run time begins the profile it
            // draws through (`runtimeMeshCreationCpp`).
            const profile = options.runtimeMeshes.get(expression);
            const profiled = (cpp: string): string =>
                profile === undefined
                    ? cpp
                    : runtimeMeshCreationCpp(engine, profile, cpp);
            const preparedCall =
                options.preparedCalls.get(expression) ??
                operation.spellOperands;
            if (preparedCall)
                return {
                    cpp: profiled(
                        spelledCall(
                            preparedCall(
                                engine,
                                args.map((operand) =>
                                    spelledField(operand, name),
                                ),
                            ),
                        ),
                    ),
                    ...result,
                };
            // The native function its own spelling calls; a prepared call
            // spells another (`FRAME_GRAPH_CONTEXT_TASK_OPERATIONS`).
            if (operation.native)
                options.native.define(
                    operation.native.name,
                    operation.native.lower,
                );
            // A bag member's function, which the reach walked (`reachBag`).
            const walkedMember = (
                value: EngineOperand,
                member: string,
            ): IrFunction => {
                const callback = callbackFunction(value.expression);
                return callback && options.callbacks.has(callback)
                    ? callback
                    : refuse(
                          value.expression.node,
                          `${name}'s ${member} is not a callback the engine reach walked.`,
                      );
            };
            const spelled = operation.parameters.map((parameter, index) => {
                const operand = args[index];
                if (!operand || parameter.kind === "absorbed") return undefined;
                // Each member's function value, a callback the runtime
                // calls later.
                if (parameter.kind === "callback-bag")
                    return parameter.spell(
                        parameter.members.map((member) => {
                            const value = operand.field?.(member.name);
                            return value
                                ? bagCallbackCpp(
                                      member,
                                      value.cpp,
                                      walkedMember(value, member.name)
                                          .parameters.length > 0,
                                  )
                                : undefined;
                        }),
                    );
                // Each member's function value, a predicate the runtime
                // calls later.
                if (parameter.kind === "predicate-bag")
                    return parameter.spell(
                        parameter.members.map((member) => {
                            const value = operand.field?.(member);
                            if (!value) return undefined;
                            const callback = walkedMember(value, member);
                            if (callback.parameters.length === 0)
                                return {
                                    cpp: `bbl::ir::predicate_callback(${value.cpp})`,
                                    event: false,
                                };
                            // The pointer event its member is called with,
                            // which it reads (the reach checked it).
                            const use =
                                eventParameterUse(callback, options.program) ??
                                refuse(
                                    value.expression.node,
                                    eventReaderRefusal(`${name}'s ${member}`),
                                );
                            return {
                                cpp: `bbl::ir::event_predicate<${recordEventCpp("pointer")}>(${value.cpp}, ${eventRecordCpp("pointer", use, `${name}'s ${member}`, (message) => refuse(value.expression.node, message))})`,
                                event: true,
                            };
                        }),
                    );
                if (
                    parameter.kind === "frame-callback" ||
                    parameter.kind === "callback" ||
                    parameter.kind === "event-callback"
                ) {
                    if (
                        parameter.kind === "callback" &&
                        detachCall(operand.expression)
                    )
                        return `bbl::ir::void_callback(${operand.cpp})`;
                    const callback = callbackFunction(operand.expression);
                    if (!callback || !options.callbacks.has(callback))
                        refuse(
                            operand.expression.node,
                            `${name}'s callback is not one the engine reach walked.`,
                        );
                    // The function value the runtime calls later with no argument.
                    if (parameter.kind === "callback")
                        return `bbl::ir::void_callback(${operand.cpp})`;
                    // The function value the runtime calls with each event
                    // record, as the program's value.
                    if (parameter.kind === "event-callback")
                        return `bbl::ir::event_callback<${parameter.event}>(${operand.cpp}, [](const ${parameter.event}& record) { return ${parameter.value("record")}; })`;
                    // The function value the runtime calls each frame with its delta.
                    return `bbl::ir::frame_callback(${operand.cpp})`;
                }
                const prepared = options.prepared.get(operand.expression);
                // A baked buffer's path, else the run's Uint8Array.
                if (parameter.kind === "pixels")
                    return prepared === undefined
                        ? (operand.typedArray?.("u8", name) ??
                              refuse(
                                  operand.expression.node,
                                  `${name}'s pixels are not held as a value here.`,
                              ))
                        : typeof prepared === "function"
                          ? prepared(engine)
                          : prepared;
                // An options bag, its callback members walked callbacks.
                if (parameter.kind === "bag")
                    return parameter.spell(
                        spelledField(operand, name, (value, member) =>
                            bagCallbackCpp(
                                member,
                                value.cpp,
                                walkedMember(value, member.name).parameters
                                    .length > 0,
                            ),
                        ),
                        engine,
                    );
                if (parameter.kind !== "prepared")
                    return spellArgument(parameter, operand, name);
                if (prepared === undefined)
                    refuse(
                        operand.expression.node,
                        `${name}'s argument has no spelling the engine reach prepared.`,
                    );
                return typeof prepared === "function"
                    ? prepared(engine)
                    : prepared;
            });
            const finished = profiled(
                spelledCall(operation.spell(engine, spelled)),
            );
            return {
                cpp: operation.held ? operation.held(finished) : finished,
                ...engineCallResult(operation),
            };
        },
        inTest: (object, key) =>
            key === "thinInstances" &&
            (object.handle === "mesh" ||
                object.handle === "transform-node" ||
                object.handle === "scene-node")
                ? sceneNodeThinInstancesInCpp(
                      options.engine,
                      `bbl::SceneNodeHandle(${object.cpp})`,
                  )
                : undefined,
        read: (object, name, site) => {
            const node = site.node;
            // An SSAO record's setting, or a task's normal input, off the
            // record the reach found (`ssaoRecordCpp`).
            const ssao = options.storeSpellings.get(site);
            if (ssao?.kind === "ssao-setting")
                return {
                    cpp: `${ssaoRecordCpp(ssao.record, options.engine, object.cpp)}.${ssao.field.native}`,
                    primitive: ssao.field.kind,
                };
            if (ssao?.kind === "ssao-normal")
                return {
                    cpp: optionalRenderTextureBoxedCpp(
                        `${ssaoRecordCpp("task", options.engine, object.cpp)}.normal`,
                    ),
                    value: true,
                };
            // A property group's public field, off its record.
            const groupField =
                object.handle === "property-animation-group"
                    ? propertyGroupReadCpp(object.cpp, name)
                    : undefined;
            if (groupField)
                return { cpp: groupField.cpp, primitive: groupField.kind };
            // A media query list's state, as the entry compiler reads it.
            if (
                object.handle === "worker-media-query" &&
                (MEDIA_QUERY.reads as readonly string[]).includes(name)
            )
                return {
                    cpp: MEDIA_QUERY.read(object.cpp, name),
                    primitive: name === "matches" ? "boolean" : "string",
                };
            // A physics body's scene node (`physicsBodyNodeCpp`).
            if (object.handle === "physics-body" && name === "node")
                return {
                    cpp: physicsBodyNodeCpp(object.cpp),
                    handle: "scene-node",
                };
            // A utility layer's scene, as the entry compiler reads it.
            if (object.handle === "utility-layer" && name === "scene")
                return {
                    cpp: utilityLayerSceneCpp(options.engine, object.cpp),
                    handle: "scene",
                };
            // A position gizmo's part (`POSITION_GIZMO_PARTS`): a plane one
            // where the gizmo built it, else undefined.
            const part =
                object.handle === "position-gizmo"
                    ? POSITION_GIZMO_PARTS.get(name)
                    : undefined;
            if (part) {
                const cpp = compositeGizmoPartCpp(object.cpp, part.index);
                return part.kind === "axis-drag-gizmo"
                    ? { cpp, handle: part.kind }
                    : {
                          cpp: `(${compositeGizmoPartFoundCpp(object.cpp, part.index)} ? bbl::ir::box_engine(${cpp}) : bbl::ir::Value())`,
                          value: true,
                      };
            }
            // An edit gizmo part's pointer drag, and its pointer disposal
            // a function value.
            if (
                object.handle === "axis-drag-gizmo" ||
                object.handle === "plane-drag-gizmo"
            ) {
                if (name === "drag")
                    return {
                        cpp: editGizmoDragCpp(object.cpp),
                        handle: "pointer-drag",
                    };
                if (name === "_disposePointer")
                    return {
                        cpp: `bbl::ir::callback_value(bbl::js::Callback<void()>(${editGizmoDisposePointerCpp(options.engine, object.cpp)}))`,
                        value: true,
                    };
            }
            // A pointer drag's flags, its colliders' `includes`, its hover
            // observables' `notify`.
            if (object.handle === "pointer-drag") {
                if (POINTER_DRAG_FLAGS.has(name))
                    return {
                        cpp: pointerDragFlagCpp(
                            options.engine,
                            object.cpp,
                            name,
                        ),
                        primitive: "boolean",
                    };
                if (name === "_colliders")
                    return {
                        cpp: `bbl::ir::pointer_drag_colliders(${options.engine}, ${object.cpp})`,
                        value: true,
                    };
                if (name === "onHoverStart" || name === "onHoverEnd")
                    return {
                        cpp: `bbl::ir::pointer_drag_hover_observable(${options.engine}, ${object.cpp}, ${name === "onHoverStart"})`,
                        value: true,
                    };
            }
            // A physics viewer's scene, which the native viewer keeps.
            if (object.handle === "physics-viewer" && name === "scene")
                return {
                    cpp: physicsViewerSceneCpp(object.cpp),
                    handle: "scene",
                };
            // An additional surface's engine: the program's one, as an
            // engine handle is held (its stored engine).
            if (object.handle === "surface" && name === "engine")
                return { cpp: STORED_ENGINE_HANDLE_CPP, handle: "engine" };
            // `scene.camera`: the scene keeps the camera's handle.
            if (object.handle === "scene" && name === "camera")
                return { cpp: `${object.cpp}.camera`, handle: "camera" };
            // `scene.defaultRenderTask`, built first as the pin made it.
            if (object.handle === "scene" && name === "defaultRenderTask") {
                options.native.define(
                    DEFAULT_RENDER_TASK_READ.native.name,
                    DEFAULT_RENDER_TASK_READ.native.lower,
                );
                return {
                    cpp: DEFAULT_RENDER_TASK_READ.cpp(object.cpp),
                    handle: "task",
                };
            }
            // A camera's world matrix, the typed array the pin keeps it in,
            // copied as the entry compiler copies it into data
            // (`camera_world_matrix`, the single store the pin performs).
            if (object.handle === "camera" && name === "worldMatrix")
                return {
                    cpp: `bbl::ir::typed_copy(bbl::upstream::camera_world_matrix(${recordAt(`${options.engine}.cameras`, object.cpp)}))`,
                    value: true,
                };
            // A pick's node and ray, as the pin's PickingInfo holds them.
            if (
                object.handle === "picking-info" &&
                (name === "pickedMesh" || name === "ray")
            )
                return {
                    cpp:
                        name === "ray"
                            ? GPU_PICKING.ray(object.cpp)
                            : GPU_PICKING.pickedNode(object.cpp),
                    value: true,
                };
            if (object.handle === "engine") {
                const counter = engineCounter(name, object.cpp);
                if (counter) return { cpp: counter, primitive: "number" };
                if (name === "msaaSamples" && options.engineSamples)
                    return {
                        cpp: doubleLiteral(options.engineSamples),
                        primitive: "number",
                    };
            }
            if (
                object.handle === "text-data" &&
                (name === "width" || name === "height")
            )
                return {
                    cpp: textDataExtentCpp(object.cpp, name),
                    primitive: "number",
                };
            // A text data's live runs, an array of their handles, boxed.
            if (object.handle === "text-data" && name === "runs")
                return {
                    cpp: `bbl::ir::engine_array(${textDataRunsCpp(object.cpp)})`,
                    value: true,
                };
            const layerScalar =
                object.handle === "text-layer"
                    ? TEXT_LAYER_SCALARS.get(name)
                    : undefined;
            if (layerScalar)
                return {
                    cpp: textLayerMemberCpp(object.cpp, name),
                    primitive: layerScalar,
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
            // A barrier (`splat.firstSortReady`) is already passed: an
            // await of it waits on undefined.
            if (object.handle && isBarrierProperty(object.handle, name))
                return { cpp: "bbl::ir::Value()", value: true };
            // A render target's texture enters a Texture2D's storage as the
            // facade that keeps its identity, as the entry compiler's does;
            // its depth texture where the target holds one, else undefined.
            const attachment =
                object.handle === "render-target-texture" &&
                (name === "texture" || name === "depthTexture")
                    ? fieldLocation(
                          object.handle,
                          name,
                          object.cpp,
                          options.engine,
                      )
                    : undefined;
            if (attachment) {
                const texture = retainedRenderTextureCpp(
                    options.engine,
                    attachment,
                );
                const found = optionalFieldFound("render-target-texture", name);
                return found
                    ? {
                          cpp: `(${found(object.cpp, options.engine)} ? bbl::ir::box_engine<bbl::StoredTexture>(${texture}) : bbl::ir::Value())`,
                          value: true,
                      }
                    : { cpp: texture, handle: "texture" };
            }
            // A collection of engine objects (`scene.animationGroups`): an
            // array of their handles, boxed.
            const collection =
                object.handle &&
                handleCollectionLocation(
                    object.handle,
                    name,
                    object.cpp,
                    options.engine,
                );
            if (collection)
                return { cpp: `bbl::ir::engine_array(${collection})` };
            // A glTF container's entities, its synthetic root alone, which
            // the reach proved; the engine then answers reads of its nodes.
            if (
                object.handle === "asset" &&
                name === "entities" &&
                options.storeSpellings.get(site)?.kind === "asset-entities"
            )
                return {
                    cpp: `bbl::ir::asset_entities(${options.engine}, ${object.cpp})`,
                    value: true,
                };
            // A bake's texture or count (`VAT_BAKE_FIELDS`), off its record.
            const bakeField =
                object.handle === "vat-bake" &&
                Object.hasOwn(VAT_BAKE_FIELDS, name)
                    ? VAT_BAKE_FIELDS[name]
                    : undefined;
            if (bakeField?.value === "gpu-texture")
                return {
                    cpp: vatBakeFieldCpp(
                        options.engine,
                        object.cpp,
                        bakeField.field,
                    ),
                    handle: "gpu-texture",
                };
            if (bakeField)
                return {
                    cpp: vatBakeFieldCpp(
                        options.engine,
                        object.cpp,
                        bakeField.field,
                        "number",
                    ),
                    primitive: "number",
                };
            // A frame-graph context's graph: natively the context itself.
            if (
                object.handle === "frame-graph-context-handle" &&
                name === FRAME_GRAPH_CONTEXT.graph
            )
                return { cpp: object.cpp, handle: object.handle };
            // An SSAO task's temporal settings (the reach proved the task one).
            if (object.handle === "task" && name === "temporal")
                return {
                    cpp: ssaoTemporalCpp(object.cpp),
                    handle: "ssao-temporal",
                };
            // A node material's public inputs, the pin's plain object of
            // their handles by name, made at each read as the entry
            // compiler's map is.
            if (object.handle === "material" && name === "inputs")
                return {
                    cpp: `[&](const auto& inputs) { bbl::ir::Value object = bbl::ir::make_literal(); bbl::ir::PropertyCache cache; for (const auto& [key, input] : inputs) bbl::ir::set(object, key, bbl::ir::box_engine(input), cache); return object; }(${nodeMaterialInputsCpp(options.engine, object.cpp)})`,
                    value: true,
                };
            // A sprite renderer's layers: an array of their handles, boxed.
            if (object.handle === "sprite-renderer" && name === "layers")
                return {
                    cpp: `bbl::ir::engine_array(${spriteRendererLayersCpp(options.engine, object.cpp)})`,
                    value: true,
                };
            // A bake's clip rows, the pin's plain object (`vat_clips`).
            if (object.handle === "vat-bake" && name === "clips")
                return {
                    cpp: `bbl::ir::vat_clips(${options.engine}, ${object.cpp})`,
                    value: true,
                };
            // A scene node's children, which the engine then answers reads of.
            if (
                (object.handle === "scene-node" ||
                    object.handle === "transform-node" ||
                    object.handle === "mesh") &&
                name === "children"
            )
                return {
                    cpp: `bbl::ir::scene_node_children_value(${options.engine}, ${object.cpp})`,
                    value: true,
                };
            // A composite's scalar, through its generated getter.
            const scalar = options.storeSpellings.get(site);
            if (object.handle === "task" && scalar?.kind === "composite-scalar")
                return {
                    cpp: compositeScalarCpp(
                        scalar.compositeIndex,
                        name,
                        options.engine,
                        object.cpp,
                    ),
                    primitive: "number",
                };
            // A scene node's name, which the engine answers.
            if (options.storeSpellings.get(site)?.kind === "scene-node-name")
                return {
                    cpp: `bbl::ir::scene_node_name_value(${options.engine}, ${object.cpp})`,
                    value: true,
                };
            // An engine's surface pixel ratio cap.
            if (object.handle === "engine" && name === "maxDevicePixelRatio")
                return {
                    cpp: surfaceMaxPixelRatioCpp(object.cpp),
                    primitive: "number",
                };
            // A realm engine's canvas, the element it was created on.
            if (
                options.realm &&
                object.handle === "engine" &&
                name === "canvas"
            )
                return {
                    cpp: `bbl::ir::engine_canvas(${object.cpp})`,
                    handle: "ui-element",
                };
            // A helper's engine object the owner may not hold (a loaded
            // material's `baseColorTexture`): undefined, or boxed; the owner
            // evaluated once.
            const optional =
                object.handle &&
                helperHandleRead(object.handle, name, "owner", options.engine);
            if (optional?.found)
                return {
                    cpp: `[&](const auto& owner) -> bbl::ir::Value { if (!(${optional.found})) return bbl::ir::Value(); return bbl::ir::box_engine(${optional.cpp}); }(${object.cpp})`,
                    value: true,
                };
            // A helper's engine object (`engine.scRT`); the reach reached
            // its feature.
            const helper =
                object.handle &&
                helperHandleRead(
                    object.handle,
                    name,
                    object.cpp,
                    options.engine,
                );
            if (helper) return { cpp: helper.cpp, handle: helper.handle };
            // A texture's size (`storedTextureSizeCpp`).
            if (
                object.handle === "texture" &&
                (name === "width" || name === "height")
            )
                return {
                    cpp: storedTextureSizeCpp(object.cpp, name),
                    primitive: "number",
                };
            // A helper's primitive (an audio engine's `state`).
            const helperPrimitive =
                object.handle &&
                helperDataRead(object.handle, name, object.cpp, options.engine);
            const primitiveKind = helperPrimitive?.dataType.kind;
            if (
                helperPrimitive &&
                (primitiveKind === "string" ||
                    primitiveKind === "number" ||
                    primitiveKind === "boolean")
            )
                return { cpp: helperPrimitive.cpp, primitive: primitiveKind };
            // A helper's data (`splat.splatsData`, a pick's `pickedPoint`, a mesh's `worldMatrix`,
            // a loaded material's `baseColorFactor`) as the program's value.
            const data =
                object.handle &&
                helperDataValue(
                    object.handle,
                    name,
                    object.cpp,
                    options.engine,
                );
            if (data) return { cpp: data, value: true };
            const accessed =
                object.handle &&
                accessNumberRead(object.handle, name, object.cpp);
            if (accessed) return { cpp: accessed, primitive: "number" };
            // A helper's boolean or string (a compute task's
            // `executionEnabled`).
            const helperValue =
                object.handle &&
                helperPrimitiveRead(
                    object.handle,
                    name,
                    object.cpp,
                    options.engine,
                );
            if (helperValue)
                return {
                    cpp: helperValue.cpp,
                    primitive: helperValue.primitive,
                };
            // A helper's native promise (a one-shot's `completion`), as a
            // promise value: each read wraps the same native promise anew.
            const promise =
                object.handle &&
                helperPromiseRead(
                    object.handle,
                    name,
                    object.cpp,
                    options.engine,
                );
            if (promise)
                return {
                    cpp: `bbl::ir::promise_void(${promise.cpp})`,
                    value: true,
                };
            // A helper's number (a uniform layout's `byteLength`).
            const number =
                object.handle &&
                helperNumberRead(
                    object.handle,
                    name,
                    object.cpp,
                    options.engine,
                );
            if (number) return { cpp: number.cpp, primitive: "number" };
            // A lowered library record's member, by its record model.
            const libraryRead =
                object.handle &&
                loweredRecordRead(object.handle, object.cpp, name, (message) =>
                    refuse(node, message),
                );
            if (libraryRead) return libraryRead;
            const location =
                object.handle &&
                fieldLocation(object.handle, name, object.cpp, options.engine);
            // A scene node's lane read whole: its live object.
            const lane =
                object.handle === "scene-node"
                    ? sceneNodeTransformDescriptor(name)
                    : undefined;
            if (!location && lane)
                return {
                    cpp: sceneNodeLaneCpp(lane, options.engine, object.cpp),
                    value: true,
                };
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
        },
        wholeRead: (site, index) => {
            const spelling = options.storeSpellings.get(site);
            if (spelling?.kind === "particle-frozen-count")
                return {
                    cpp: FROZEN_PARTICLE_READS.countCpp(
                        spelling.field,
                        spelling,
                    ),
                    primitive: "number",
                };
            if (spelling?.kind === "particle-frozen-column")
                return {
                    cpp: `bbl::ir::optional_number(${FROZEN_PARTICLE_READS.columnCpp(
                        spelling,
                        spelling.column,
                        spellArgument(
                            { kind: "number", precision: "double" },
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
            return spelling?.kind === "particle-2d-alive"
                ? {
                      cpp: particleSprite2DAliveCpp(
                          spelling.request,
                          spelling.bridge,
                      ),
                      primitive: "number",
                  }
                : undefined;
        },
        nativeParticleStore: (site, value) => {
            const spelling = options.storeSpellings.get(site);
            if (spelling?.kind === "particle-sheet")
                return frozenParticleSheetCpp(
                    spelling,
                    spelling.width,
                    spelling.height,
                    value(spelling.indices).typedArray?.(
                        "u16",
                        "_spriteSheet.cellIndex",
                    ) ?? refuse(site.node, PARTICLE_SHEET_INDICES),
                );
            if (spelling?.kind === "particle-2d-origin")
                return `${particleSprite2DOriginCpp(
                    spelling.request,
                    spelling.bridge,
                    spelling.axis,
                    spellArgument(
                        { kind: "number", precision: "double" },
                        value(),
                        "originPx",
                    ),
                )};`;
            if (spelling?.kind === "random-override") {
                const operand = spelling.restore ? undefined : value();
                return `${NATIVE_NODE_PARTICLES.randomOverrideCpp(
                    operand &&
                        `bbl::ir::random_callback(${operand.boxed?.() ?? operand.cpp})`,
                )};`;
            }
            return spelling?.kind === "native-particle-scalar"
                ? `${NATIVE_NODE_PARTICLES.scalarCpp(
                      spelling.set,
                      spelling.system,
                      spelling.name,
                      spellArgument(
                          { kind: "number", precision: "double" },
                          value(),
                          spelling.name,
                      ),
                  )};`
                : undefined;
        },
        write: (object, name, value, site, operator) => {
            const node = site.node;
            // A Web Audio member the records write (`audioWrite`); a
            // compound store reads the member first.
            const audio = object.handle && audioWrite(object.handle, name);
            if (audio) {
                const assign = webAudioMemberAssign(audio.record, name);
                const number = (): string => {
                    const spelled = spellArgument(
                        { kind: "number", precision: "double" },
                        value,
                        name,
                    );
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
                                refuse(
                                    node,
                                    "An ended handler not held as a value.",
                                )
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
                                isAudioNodeType(type) ||
                                (custom && type === "custom"),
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
                            : `{ const std::string type = ${value.text!()}; ${reached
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
            if (object.handle === "texture" && name === "sampler")
                return operator === undefined
                    ? renderTextureSamplerCpp(
                          options.engine,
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
                object.handle === "camera" &&
                CAMERA_SCALAR_WRITES.includes(name)
                    ? cameraRecordField(name)
                    : undefined;
            if (cameraField) {
                const record = recordAt(
                    `${options.engine}.cameras`,
                    object.cpp,
                );
                const spelled = spellArgument(
                    { kind: "number", precision: "double" },
                    value,
                    name,
                );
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
            // for a compound store, as the entry compiler's.
            const layerScalar =
                object.handle === "text-layer"
                    ? TEXT_LAYER_SCALARS.get(name)
                    : undefined;
            if (layerScalar) {
                const member = textLayerMemberCpp(object.cpp, name);
                if (layerScalar === "boolean")
                    return operator === undefined
                        ? `${member} = ${recordBoolean(value, name, node)};`
                        : refuse(
                              node,
                              `A text layer's ${name} is stored whole.`,
                          );
                const number = spellArgument(
                    { kind: "number", precision: "double" },
                    value,
                    name,
                );
                return operator === undefined
                    ? `${member} = ${number};`
                    : `{ const double text_previous = ${member}; ${member} = text_previous ${arithmetic(operator, node)} (${number}); }`;
            }
            // A compound store to a number record field: its previous value
            // read where it is, then stored again.
            if (operator !== undefined) {
                const location =
                    object.handle &&
                    fieldLocation(
                        object.handle,
                        name,
                        object.cpp,
                        options.engine,
                    );
                return location &&
                    object.handle &&
                    fieldValueKind(object.handle, name) === "number"
                    ? `${location} = ${location} ${arithmetic(operator, node)} (${spellArgument({ kind: "number", precision: "double" }, value, name)});`
                    : refuse(
                          node,
                          "A compound store to an engine property is not spelled yet.",
                      );
            }
            // A texture's UV transform property, on its own record.
            const uv = options.storeSpellings.get(site);
            if (object.handle === "texture" && uv?.kind === "texture-uv")
                return `bbl::ir::texture_uv_record(${object.cpp}).${uv.record} = ${
                    uv.known === undefined
                        ? spellArgument(
                              { kind: "number", precision: "double" },
                              value,
                              name,
                          )
                        : String(uv.known)
                };`;
            // A material's plugin list, which the reach folded, the members
            // the run calls on its plugins read off the list it stores.
            const plugins = options.storeSpellings.get(site);
            if (
                object.handle === "material" &&
                name === "plugins" &&
                plugins?.kind === "material-plugins"
            )
                return plugins.members.length === 0
                    ? materialPluginsAttachCpp(
                          options.engine,
                          object.cpp,
                          plugins.signature,
                      )
                    : `[&](const bbl::ir::Value& plugin_list) { ${pluginListAttachCpp(
                          options.engine,
                          object.cpp,
                          plugins.signature,
                          plugins.members,
                          "plugin_list",
                      )} }(${value.boxed?.() ?? refuse(node, "A plugin list is not held as a value here.")});`;
            // `Mesh.id` and a light's `includedOnlyMeshIds`, joined at the
            // store (`meshIdsDefinition`; the engine reach refuses an id
            // written after a set resolved).
            if (object.handle === "mesh" && name === "id") {
                const table = options.native.define(
                    "bbl_mesh_ids",
                    meshIdsDefinition,
                );
                const write = options.native.define(
                    "bbl_write_mesh_id",
                    (each) => meshIdWriteDefinition(each, table),
                );
                return `${write}(${object.cpp}, ${value.text?.() ?? refuse(node, "A mesh's id is a string here.")});`;
            }
            if (object.handle === "light" && name === "includedOnlyMeshIds") {
                const table = options.native.define(
                    "bbl_mesh_ids",
                    meshIdsDefinition,
                );
                const resolve = options.native.define(
                    "bbl_included_meshes",
                    (each) => includedMeshesDefinition(each, table),
                );
                return `${recordAt(`${options.engine}.lights`, object.cpp)}.included_meshes = ${resolve}(${value.cpp});`;
            }
            if (object.handle === "camera" && name === "target")
                return cameraTargetWrite(
                    recordAt(`${options.engine}.cameras`, object.cpp),
                    spellArgument(
                        { kind: "vec3", precision: "double" },
                        value,
                        name,
                    ),
                );
            // An SSAO record's setting, or a task's normal input: none, an
            // attachment, or a choice only run time makes.
            const ssao = options.storeSpellings.get(site);
            if (ssao?.kind === "ssao-setting") {
                const { field } = ssao;
                const spelled =
                    field.kind === "boolean"
                        ? (value.asBoolean?.() ??
                          refuse(node, `SSAO ${name} is a boolean here.`))
                        : field.kind === "number"
                          ? spellArgument(
                                { kind: "number", precision: "double" },
                                value,
                                name,
                            )
                          : (value.text?.() ??
                            refuse(node, `SSAO ${name} is a string here.`));
                return `${ssaoRecordCpp(ssao.record, options.engine, object.cpp)}.${field.native} = ${spelled};`;
            }
            if (ssao?.kind === "ssao-normal") {
                const input =
                    ssao.input === "none"
                        ? "std::nullopt"
                        : ssao.input === "attachment"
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
                return `${ssaoRecordCpp("task", options.engine, object.cpp)}.normal = ${input};`;
            }
            // A plain post-process effect's settable option, into the
            // parameter slot the engine reach resolved.
            const param = options.storeSpellings.get(site);
            if (
                object.handle === "task" &&
                param?.kind === "post-process-param"
            )
                return `${postProcessParamCpp(options.engine, object.cpp, param.slot)} = ${spellArgument({ kind: "number", precision: "double" }, value, name)};`;
            if (object.handle === "task" && param?.kind === "composite-scalar")
                return `${compositeScalarCpp(param.compositeIndex, name, options.engine, object.cpp, spellArgument({ kind: "number", precision: "double" }, value, name))};`;
            if (
                object.handle === "task" &&
                param?.kind === "screen-space-setting"
            )
                return SCREEN_SPACE_TASK.settingCpp(
                    options.engine,
                    object.cpp,
                    param.field,
                    param.value === "boolean"
                        ? recordBoolean(value, name, node)
                        : spellArgument(
                              { kind: "number", precision: "double" },
                              value,
                              name,
                          ),
                );
            // A Standard material's diffuse texture, through the setter of
            // its storage the engine reach prepared: the IR holds a texture
            // as a `bbl::StoredTexture`, and the reach prepares only the file
            // one, which it holds.
            if (object.handle === "material" && name === "diffuseTexture") {
                const spelling = options.storeSpellings.get(site);
                const storage =
                    spelling?.kind === "diffuse-texture"
                        ? spelling.storage
                        : undefined;
                if (
                    storage !== "file" &&
                    storage !== "pixels" &&
                    storage !== "stored"
                )
                    return refuse(
                        node,
                        "A diffuse texture the engine reach did not prepare.",
                    );
                return `bbl::${standardDiffuseTexture(storage).setter}(${options.engine}, ${object.cpp}, ${storedDiffuseOperand(storage, `bbl::StoredTexture{${value.cpp}}`)});`;
            }
            // A PBR texture slot the engine reach recorded, filled through
            // the setter the entry compiler fills it with.
            if (object.handle === "material") {
                const spelling = options.storeSpellings.get(site);
                if (spelling?.kind === "pbr-texture") {
                    const set = (material: string): string =>
                        setPbrTextureCpp(
                            options.engine,
                            material,
                            spelling.slot,
                            `bbl::StoredTexture{${value.cpp}}`,
                        );
                    // Through its PBR view: a Standard record ignores the
                    // prop, as upstream; the material evaluates first.
                    return spelling.view
                        ? `[&](const bbl::MaterialHandle material) { if (!${recordAt(`${options.engine}.materials`, "material")}.standard_material) ${set("material")} }(${object.cpp});`
                        : set(object.cpp);
                }
            }
            // A mesh's receiveShadows lane, as the entry compiler stores it,
            // by whether the reach found the mesh's scene profile.
            if (object.handle === "mesh" && name === "receiveShadows") {
                const spelling = options.storeSpellings.get(site);
                if (spelling?.kind !== "receive-shadows")
                    return refuse(
                        node,
                        "A mesh's receiveShadows the engine reach did not record.",
                    );
                const known = generationValue(value.expression);
                return (
                    receiveShadowsStoreCpp(
                        recordAt(`${options.engine}.meshes`, object.cpp),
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
                    options.engine,
                    object.cpp,
                    groupField.value === "number"
                        ? spellArgument(
                              { kind: "number", precision: "double" },
                              value,
                              name,
                          )
                        : (value.asBoolean?.() ??
                              refuse(
                                  node,
                                  `A ${name} value not held as a boolean is not spelled yet.`,
                              )),
                )};`;
            // A handle the native place holds, of the kind it fixes.
            if (object.handle === "scene" && name === "camera")
                return sceneCameraAssignmentCpp(
                    object.cpp,
                    spellArgument(
                        { kind: "handle", handle: "camera" },
                        value,
                        "scene.camera",
                    ),
                );
            // A light's name, which no read names: evaluated and kept
            // nowhere, as the entry compiler's.
            if (object.handle === "light" && name === "name")
                return `static_cast<void>(${value.cpp});`;
            // A glTF group's mask, which generation folded (`storeSpellings`).
            if (object.handle === "animation-group" && name === "mask") {
                const spelling = options.storeSpellings.get(site);
                return spelling?.kind === "animation-group-mask"
                    ? animationGroupMaskCpp(
                          options.engine,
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
                name === "currentTime" &&
                operator === undefined
            )
                return propertyGroupCurrentTimeCpp(
                    object.cpp,
                    spellArgument(
                        { kind: "number", precision: "double" },
                        value,
                        name,
                    ),
                );
            // A rect area light's emission: the image the reach processed
            // (`storeSpellings`), null, or another texture, unprocessed.
            if (object.handle === "light" && name === "emissionTexture") {
                const spelling = options.storeSpellings.get(site);
                return rectAreaLightEmissionCpp(
                    options.engine,
                    object.cpp,
                    spelling?.kind === "area-light-emission"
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
            // A mesh's morph targets, which the reach recorded on its scene
            // mesh profile in run order.
            if (object.handle === "mesh" && name === "morphTargets")
                return MORPH_TARGETS.attach(
                    options.engine,
                    object.cpp,
                    spellArgument(
                        { kind: "handle", handle: "morph-targets" },
                        value,
                        name,
                    ),
                );
            if (object.handle === "mesh" && name === "skeleton")
                return SCENE_SKELETON.attach(
                    options.engine,
                    object.cpp,
                    spellArgument(
                        { kind: "handle", handle: "scene-skeleton" },
                        value,
                        name,
                    ),
                );
            // A light's parent, a scene node or null (the reach reached
            // `LIGHT_PARENT_FEATURE`): a scene node handle is one of the
            // kinds it takes (`bbl::SceneNodeHandle`).
            if (object.handle === "light" && name === "parent")
                return lightParentCpp(
                    options.engine,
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
            // A scene node's parent, the union's own write (the reach
            // reached `PARENT_STORE.union.features`).
            if (
                object.handle === "scene-node" &&
                name === "parent" &&
                operator === undefined
            )
                return value.handle === "scene-node" ||
                    value.handle === "mesh" ||
                    value.handle === "transform-node"
                    ? PARENT_STORE.union.cpp(
                          options.engine,
                          object.cpp,
                          value.cpp,
                      )
                    : refuse(node, PARENT_STORE.union.refusal);
            // A mesh's or a transform node's parent (the reach reached
            // `PARENT_STORE.features`).
            if (
                (object.handle === "mesh" ||
                    object.handle === "transform-node") &&
                name === "parent" &&
                operator === undefined
            ) {
                const child = object.handle;
                const kind =
                    generationValue(value.expression) === null
                        ? undefined
                        : (PARENT_STORE.takes(child).find(
                              (taken) => taken === value.handle,
                          ) ??
                          refuse(
                              node,
                              `A ${child === "mesh" ? "mesh's parent other than a mesh, a transform node, a light" : "transform node's parent other than a transform node"} or null is not spelled.`,
                          ));
                return PARENT_STORE.cpp(
                    options.engine,
                    child,
                    object.cpp,
                    kind && { kind, cpp: value.cpp },
                );
            }
            // A mesh's or a splat cloud's name, its record's.
            if (
                (object.handle === "mesh" || object.handle === "splat-mesh") &&
                name === "name"
            )
                return recordNameStoreCpp(
                    options.engine,
                    object.handle === "mesh" ? "meshes" : "splat_meshes",
                    object.cpp,
                    value.text?.() ??
                        refuse(
                            node,
                            "A name not held as a string is not spelled yet.",
                        ),
                );
            // A mesh's material, or one a recursive walk stores on a
            // scene node only where it is a mesh (`walked-mesh-material`).
            const walked =
                object.handle === "scene-node" &&
                options.storeSpellings.get(site)?.kind ===
                    "walked-mesh-material";
            if ((object.handle === "mesh" || walked) && name === "material")
                return meshMaterialAssignmentCpp(
                    options.engine,
                    walked
                        ? `bbl::ir::scene_node_mesh(${object.cpp})`
                        : object.cpp,
                    spellArgument(
                        { kind: "handle", handle: "material" },
                        value,
                        "mesh.material",
                    ),
                );
            // A texture2d node input's texture (the reach checked the store).
            if (object.handle === "node-input" && name === "texture")
                return `${setNodeInputTextureCpp(
                    object.cpp,
                    spellArgument(
                        { kind: "handle", handle: "texture" },
                        value,
                        "a node input's texture",
                    ),
                )};`;
            // A scalar node input's value, the uniform the run writes.
            if (object.handle === "node-input" && name === "value")
                return `${setNodeInputScalarCpp(
                    object.cpp,
                    value.asNumber?.() ??
                        refuse(node, "A node input's value is a number here."),
                )};`;
            // The pin's `NormalizedViewport`, its lanes fractions generation
            // knows (the entry compiler's `emitCameraViewportAssignment`):
            // a lane a parameter holds, read at run time, every fraction its
            // call sites pass inside.
            if (object.handle === "camera" && name === "viewport") {
                const known = generationValue(value.expression);
                const lanes = CAMERA_VIEWPORT_LANES.map((lane) => {
                    const fraction = recordMember(known, lane);
                    const field =
                        typeof fraction === "number"
                            ? undefined
                            : value.field?.(lane);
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
                    recordAt(`${options.engine}.cameras`, object.cpp),
                    lanes,
                );
            }
            if (object.handle === "light" && name === "shadowGenerator")
                return lightShadowGeneratorStoreCpp(
                    options.engine,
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
                        options.engine,
                        object.cpp,
                        spellArgument(
                            { kind: "number", precision: "double" },
                            value,
                            name,
                        ),
                    );
                const assignment = kind && lightProperties[kind][name];
                if (assignment) {
                    const place = `${recordAt(`${options.engine}.${assignment.collection}`, object.cpp)}.${assignment.nativeProperty}`;
                    return `${place} = ${spellArgument(
                        assignment.valueKind === "color3"
                            ? { kind: "color3" }
                            : {
                                  kind: "number",
                                  precision:
                                      directPropertyPrecision(assignment),
                              },
                        value,
                        name,
                    )};`;
                }
            }
            const colorArray =
                object.handle === "material"
                    ? materialColorArray(name)
                    : undefined;
            if (colorArray)
                return materialColorArrayCpp(
                    colorArray,
                    options.engine,
                    object.cpp,
                    numberListArray(value, colorArray.channels, name),
                );
            // A material family's boolean, colour or number record field
            // (`materialRecordField`, the entry compiler's table; the
            // engine reach checked the family).
            const recordField =
                object.handle === "material"
                    ? materialRecordField(name)
                    : undefined;
            if (recordField) {
                const record = recordAt(
                    `${options.engine}.${recordField.collection}`,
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
                    const number = spellArgument(
                        { kind: "number", precision: "double" },
                        value,
                        name,
                    );
                    if (recordField.source)
                        return materialSourceStoreCpp(
                            record,
                            recordField.field,
                            recordField.source,
                            number,
                        );
                    return `${record}.${recordField.field} = ${recordField.precision === "float" ? `static_cast<float>(${number})` : number};`;
                }
                const spelled =
                    recordField.value === "color3"
                        ? spellArgument({ kind: "color3" }, value, name)
                        : recordBoolean(value, name, node);
                return `${record}.${recordField.field} = ${recordField.invert ? `!(${spelled})` : spelled};`;
            }
            // A mesh's boolean record field (`meshRecordField`, the entry
            // compiler's table; its feature the engine reach's).
            // An application realm's surface cap: stored, its surface
            // resized by the realm's installed resize.
            if (object.handle === "engine" && name === "maxDevicePixelRatio") {
                if (!options.realm)
                    return refuse(
                        node,
                        "An engine's maxDevicePixelRatio is stored in an application realm, whose DOM canvas it sizes.",
                    );
                if (operator !== undefined)
                    return refuse(
                        node,
                        "maxDevicePixelRatio takes a plain store.",
                    );
                return `${surfaceMaxPixelRatioStoreCpp(
                    object.cpp,
                    spellArgument(
                        { kind: "number", precision: "double" },
                        value,
                        name,
                    ),
                    options.native.define(
                        "native_resize_surface",
                        lowerResizeSurface,
                    ),
                )};`;
            }
            // A mesh's private primitive state, as the entry compiler
            // stores it: each value a conditional's arms may store one the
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
                                        Object.hasOwn(
                                            MESH_PRIMITIVE_OPTIONS,
                                            key,
                                        ) &&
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
                return `${recordAt(`${options.engine}.meshes`, object.cpp)}.${primitiveField} = ${
                    name === "_primitive"
                        ? meshPrimitiveStateFromValueCpp(boxed)
                        : `[](const bbl::ir::Value& lane) { return bbl::ir::is_nullish(lane) ? std::optional<double>{} : std::optional<double>{bbl::ir::to_number(lane)}; }(${boxed})`
                };`;
            }
            const meshField =
                object.handle === "mesh" ? meshRecordField(name) : undefined;
            if (meshField) {
                // `undefined` stored where the field takes it: none.
                const known = generationValue(value.expression);
                const stored =
                    meshField.optional && known === undefined
                        ? "std::nullopt"
                        : meshField.optional &&
                            isNullable(value.expression.type)
                          ? refuse(
                                node,
                                `A mesh's ${name} the run may leave undefined is not spelled yet.`,
                            )
                          : recordBoolean(value, name, node);
                return `${recordAt(`${options.engine}.meshes`, object.cpp)}.${meshField.field} = ${stored};`;
            }
            // A mesh's bound override: the pin keeps the array it is given.
            // A fresh array literal or a value generation knows unchanged
            // reads the same as the record's copy; another array is read
            // live (`meshBoundSourceCpp`).
            const side =
                object.handle === "mesh" ? meshBoundSide(name) : undefined;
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
                    return meshBoundSourceCpp(
                        options.engine,
                        object.cpp,
                        side,
                        `[array = ${array}]() { const auto lanes = bbl::ir::tuple_numbers(array, 3); return bbl::Vec3{static_cast<float>(lanes[0]), static_cast<float>(lanes[1]), static_cast<float>(lanes[2])}; }`,
                    ).join(" ");
                }
                return [
                    ...meshBoundOverrideCpp(
                        options.engine,
                        object.cpp,
                        side,
                        spellArgument(
                            { kind: "vec3", precision: "float" },
                            value,
                            name,
                        ),
                    ),
                    `${recordAt(`${options.engine}.meshes`, object.cpp)}.bounds_${side}_source = {};`,
                ].join(" ");
            }
            // A mesh's render order (`meshRenderOrderStoreCpp`):
            // `undefined` stored is none.
            if (object.handle === "mesh" && name === "renderOrder") {
                const none = generationValue(value.expression) === undefined;
                if (!none && isNullable(value.expression.type))
                    return refuse(
                        node,
                        "A mesh's renderOrder the run may leave undefined is not spelled yet.",
                    );
                return meshRenderOrderStoreCpp(
                    recordAt(`${options.engine}.meshes`, object.cpp),
                    none
                        ? "0.0"
                        : spellArgument(
                              { kind: "number", precision: "double" },
                              value,
                              name,
                          ),
                    String(!none),
                ).join(" ");
            }
            // A field its helper answers itself (`helperStoreCpp`).
            const helperStore =
                object.handle && helperStoreCpp(object.handle, name);
            if (helperStore?.value === "boolean")
                return helperStore.cpp(
                    object.cpp,
                    options.engine,
                    recordBoolean(value, name, node),
                );
            if (helperStore?.value === "string")
                return helperStore.cpp(
                    object.cpp,
                    options.engine,
                    value.text?.() ??
                        refuse(node, `${name} takes a string here.`),
                );
            // A native callback (a compute task's `dispose`): the function value.
            if (
                helperStore?.dataType?.kind === "function" &&
                helperStore.dataType.parameters.length === 0
            )
                return helperStore.cpp(
                    object.cpp,
                    options.engine,
                    `bbl::ir::void_callback(${value.boxed?.() ?? refuse(node, `${name} takes a function held as a value here.`)})`,
                );
            // A task's optional gate (`taskGateStoreCpp`): `undefined`
            // stored is none.
            if (object.handle === "task" && name === "executionEnabled")
                return taskGateStoreCpp(
                    options.engine,
                    object.cpp,
                    "execution",
                    generationValue(value.expression) === undefined
                        ? "std::nullopt"
                        : isNullable(value.expression.type)
                          ? refuse(
                                node,
                                "A task's executionEnabled the run may leave undefined is not spelled yet.",
                            )
                          : `std::optional<bool>(${recordBoolean(value, name, node)})`,
                );
            // A lowered library node's parent (`LIBRARY_NODE_PARENT`): a
            // mesh, or null.
            if (
                object.handle &&
                name === "parent" &&
                isLibraryNodeHandle(object.handle)
            ) {
                const parent = spelledField(value, name);
                return LIBRARY_NODE_PARENT.cpp(
                    object.cpp,
                    generationValue(value.expression) === null
                        ? null
                        : {
                              engine: options.engine,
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
                (name === "width" || name === "height")
            )
                return `${offscreenCanvasSizeStoreCpp(object.cpp, name, spellArgument({ kind: "number", precision: "double" }, value, name))};`;
            // A pointer drag's writable flag, and an edit gizmo part's
            // pointer disposal, which the program replaces with a function.
            if (
                object.handle === "pointer-drag" &&
                POINTER_DRAG_FLAGS.get(name)?.writable
            )
                return `${pointerDragFlagCpp(options.engine, object.cpp, name)} = ${recordBoolean(value, name, node)};`;
            if (
                (object.handle === "axis-drag-gizmo" ||
                    object.handle === "plane-drag-gizmo") &&
                name === "_disposePointer"
            )
                return `${editGizmoDisposePointerCpp(options.engine, object.cpp)} = [callback = bbl::ir::void_callback(${value.boxed?.() ?? refuse(node, "An edit gizmo's _disposePointer is held as a function value here.")})]() { callback(); };`;
            // Clearing a node clone's raw local matrix: native holds none,
            // a no-op, as the entry compiler's.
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
            const location =
                object.handle &&
                fieldLocation(object.handle, name, object.cpp, options.engine);
            const valueKind =
                object.handle && fieldValueKind(object.handle, name);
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
        },
        // A mesh's or a transform node's lane, or a camera's vector's
        // (`cameraVectorField`), read where it is, as the entry compiler
        // reads it (no feature reached).
        vectorComponentRead: (object, vector, component) => {
            const cameraVector =
                object.handle === "camera"
                    ? cameraVectorField(vector)
                    : undefined;
            if (cameraVector && ["x", "y", "z"].includes(component))
                return {
                    cpp: `${recordAt(`${options.engine}.cameras`, object.cpp)}.${cameraVector}.${component}`,
                    primitive: "number",
                };
            // A light's position or direction lane, its record's, as the
            // entry compiler reads it.
            if (
                object.handle === "light" &&
                (vector === "position" || vector === "direction") &&
                lightVectorAxis(component) !== undefined
            )
                return {
                    cpp: `static_cast<double>(${recordAt(`${options.engine}.lights`, object.cpp)}.${vector}.${component})`,
                    primitive: "number",
                };
            if (
                object.handle === "text-layer" &&
                vector === "positionPx" &&
                (component === "x" || component === "y")
            )
                return {
                    cpp: textLayerPositionCpp(object.cpp, component),
                    primitive: "number",
                };
            const transform = sceneNodeTransformDescriptor(vector);
            if (
                !transform ||
                (object.handle !== "mesh" &&
                    object.handle !== "transform-node" &&
                    object.handle !== "scene-node" &&
                    object.handle !== "splat-mesh") ||
                !transform.components.some((each) => each === component)
            )
                return undefined;
            return {
                cpp: `${sceneNodeVectorCpp(object.handle, object.cpp, options.engine, transform)}.${component}`,
                primitive: "number",
            };
        },
        vectorComponentWrite: (
            object,
            vector,
            component,
            value,
            site,
            operator,
        ) => {
            const node = site.node;
            // A tracked material's PBR layer field, its record's float,
            // which the material's UBO writer reads.
            const layer = options.storeSpellings.get(site);
            if (
                object.handle === "material" &&
                layer?.kind === "tracked-layer-field"
            ) {
                if (operator !== undefined)
                    return refuse(
                        node,
                        "A compound store to a PBR layer field is not spelled yet.",
                    );
                return [
                    `${recordAt(`${options.engine}.materials`, object.cpp)}.${layer.field} = static_cast<float>(${spellArgument({ kind: "number", precision: "double" }, value, component)});`,
                ];
            }
            // A sprite layer's view field (`SPRITE_LAYER_VIEW`): its zoom or
            // rotation, or a lane of its `positionPx`.
            const viewField =
                object.handle !== "sprite-layer"
                    ? undefined
                    : vector === "view" &&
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
                        options.engine,
                        object.cpp,
                        viewField,
                        spellArgument(
                            { kind: "number", precision: "double" },
                            value,
                            component,
                        ),
                    ),
                ];
            }
            // A text layer's position lane, the previous value read first
            // for a compound store, as the entry compiler's.
            if (
                object.handle === "text-layer" &&
                vector === "positionPx" &&
                (component === "x" || component === "y")
            ) {
                const number = spellArgument(
                    { kind: "number", precision: "double" },
                    value,
                    component,
                );
                return [
                    operator === undefined
                        ? `${textLayerPositionWriteCpp(object.cpp, component, number)};`
                        : `{ const double text_previous = ${textLayerPositionCpp(object.cpp, component)}; ${textLayerPositionWriteCpp(object.cpp, component, `text_previous ${arithmetic(operator, node)} (${number})`)}; }`,
                ];
            }
            // A camera's vector component, through its generated setter,
            // which versions the camera on a change.
            const cameraVector =
                object.handle === "camera"
                    ? cameraVectorField(vector)
                    : undefined;
            if (cameraVector && ["x", "y", "z"].includes(component)) {
                const record = recordAt(
                    `${options.engine}.cameras`,
                    object.cpp,
                );
                const number = spellArgument(
                    { kind: "number", precision: "double" },
                    value,
                    component,
                );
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
                object.handle === "light"
                    ? lightKind(object.expression)
                    : undefined;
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
                        options.engine,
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
                transform?.components.findIndex((each) => each === component) ??
                -1;
            const node_ =
                object.handle === "scene-node"
                    ? object.cpp
                    : object.handle === "transform-node"
                      ? `bbl::SceneNodeHandle(${object.cpp})`
                      : undefined;
            if (node_ !== undefined && transform && axis_ >= 0) {
                const number = spellArgument(
                    { kind: "number", precision: "double" },
                    value,
                    vector,
                );
                const result =
                    operator === undefined
                        ? number
                        : `(static_cast<double>(${sceneNodeVectorCpp("scene-node", node_, options.engine, transform)}.${component}) ${arithmetic(operator, node)} ${number})`;
                return [
                    sceneNodeComponentCpp(
                        transform,
                        options.engine,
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
                const number = spellArgument(
                    { kind: "number", precision: "double" },
                    value,
                    vector,
                );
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
                    options.engine,
                    object.cpp,
                    transform.components.findIndex(
                        (each) => each === component,
                    ),
                    {
                        replacement,
                        store: (place) => `${place} = ${replacement(place)}`,
                    },
                );
                if (statements) return statements;
            }
            // A splat cloud's lane, composed per frame (`build_splat_world`):
            // a float store, nothing to mark, as the entry compiler's.
            if (
                object.handle === "splat-mesh" &&
                transform &&
                SPLAT_TRANSFORM_LANES.includes(vector) &&
                transform.components.some((each) => each === component)
            ) {
                const place = `${sceneNodeVectorCpp("splat-mesh", object.cpp, options.engine, transform)}.${component}`;
                const number = spellArgument(
                    { kind: "number", precision: "double" },
                    value,
                    vector,
                );
                return [
                    `${place} = static_cast<float>(${operator === undefined ? number : `static_cast<double>(${place}) ${arithmetic(operator, node)} ${number}`});`,
                ];
            }
            // The scene's image processing, by the entry compiler's owner.
            if (object.handle === "scene" && vector === "imageProcessing") {
                if (!SCENE_IMAGE_PROCESSING_PROPERTIES.includes(component))
                    return refuse(
                        node,
                        `Unsupported image-processing property '${component}'.`,
                    );
                if (operator === undefined) {
                    if (component === "toneMappingEnabled") {
                        const enabled = generationValue(value.expression);
                        if (typeof enabled !== "boolean")
                            return refuse(
                                node,
                                "imageProcessing.toneMappingEnabled takes a boolean generation knows here.",
                            );
                        return [
                            sceneToneMappingEnabledCpp(
                                object.cpp,
                                String(enabled),
                            ),
                        ];
                    }
                    if (component === "toneMapping") {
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
            // `scene.lights.length = 0`, by the entry compiler's owner.
            if (
                object.handle === "scene" &&
                vector === "lights" &&
                component === "length"
            ) {
                if (
                    operator !== undefined ||
                    generationValue(value.expression) !== 0
                )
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
                          () =>
                              spellArgument(
                                  { kind: "number", precision: "double" },
                                  value,
                                  vector,
                              ),
                      )
                    : undefined;
            if (rotation) return [rotation];
            return refuse(
                node,
                `A store to '${vector}.${component}' of an engine object (${object.handle ?? "value"}) is not spelled yet.`,
            );
        },
        vectorSet: (object, vector, args, node) => {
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
                        precision === "float"
                            ? `static_cast<float>(${lane})`
                            : lane,
                    );
                }
                if (args.length !== count)
                    refuse(node, `${vector}.set takes ${count} numbers.`);
                return args.map((arg) =>
                    spellArgument({ kind: "number", precision }, arg, vector),
                );
            };
            // A light's position or direction whole, through the setter
            // the entry compiler's `compileLightVectorSet` calls.
            const light =
                object.handle === "light"
                    ? lightKind(object.expression)
                    : undefined;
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
                        options.engine,
                        object.cpp,
                        `bbl::Vec3{${components(3, "float").join(", ")}}`,
                    ),
                ];
            // A camera's vector, a component at a time through its
            // generated setter, as the entry compiler's `writeVec3Lanes`;
            // the arguments run before any write.
            const cameraVector =
                object.handle === "camera"
                    ? cameraVectorField(vector)
                    : undefined;
            if (cameraVector) {
                const record = recordAt(
                    `${options.engine}.cameras`,
                    object.cpp,
                );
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
                    (object.handle === "light" && transform?.lightSetter)) &&
                transform
                    ? nodeTransformSetCpp(
                          transform,
                          object.handle,
                          options.engine,
                          object.cpp,
                          components(
                              transform.components.length,
                              transform.precision,
                          ),
                      )
                    : undefined;
            if (nodeSet !== undefined) return [nodeSet];
            if (object.handle === "mesh" && transform)
                return meshTransformSetCpp(
                    transform,
                    options.engine,
                    object.cpp,
                    components(
                        transform.components.length,
                        transform.precision,
                    ),
                );
            const kind =
                object.handle === "light"
                    ? lightKind(object.expression)
                    : undefined;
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
                        options.engine,
                        object.cpp,
                        `bbl::Vec3{${components(3, "float").join(", ")}}`,
                    ),
                ];
            // A text renderable's transform record, through its pinned
            // setter, as the entry compiler's; the arguments run first.
            const textTransform =
                object.handle === "text-renderable"
                    ? textRenderableTransform(vector)
                    : undefined;
            if (textTransform) {
                const lanes = components(
                    textTransformArity(textTransform),
                    "double",
                );
                const bound = lanes.map((_, index) => `text_argument_${index}`);
                return [
                    `{ ${lanes.map((lane, index) => `const double ${bound[index]!} = ${lane};`).join(" ")} ${textTransformSetCpp(object.cpp, textTransform, bound)}; }`,
                ];
            }
            return refuse(
                node,
                `${vector}.set on a ${object.handle ?? "value"} is not spelled yet.`,
            );
        },
        colorField: (object, name, kind) =>
            object.handle && fieldValueKind(object.handle, name) === kind
                ? fieldLocation(object.handle, name, object.cpp, options.engine)
                : undefined,
        taskTexture: (object, site) =>
            options.taskTextures.get(site)?.cpp(object.cpp),
        heldTexture: renderTextureValueCpp,
        styleAttribute: (call) => {
            const spelling = options.storeSpellings.get(call);
            return spelling?.kind === "style-attribute"
                ? spelling.declarations
                : undefined;
        },
        markupQuery: (call) => {
            const spelling = options.storeSpellings.get(call);
            return spelling?.kind === "markup-query" ? spelling : undefined;
        },
        packagedFetch: (call) => {
            const spelling = options.storeSpellings.get(call);
            return spelling?.kind === "packaged-fetch"
                ? spelling.cpp
                : undefined;
        },
        particleColumnWrite: (site, value) => {
            const spelling = options.storeSpellings.get(site);
            return spelling?.kind === "particle-column"
                ? nodeParticleColumnWriteCpp(
                      spelling,
                      spelling.column,
                      spelling.index,
                      spellArgument(
                          { kind: "number", precision: "double" },
                          value(),
                          spelling.column,
                      ),
                  )
                : undefined;
        },
        meshWalkFill: (container, list, site) => {
            const spelling = options.storeSpellings.get(site);
            return spelling?.kind === "mesh-walk-fill"
                ? `static_cast<void>(bbl::ir::array_push(${list()}, bbl::ir::collect(bbl::ir::engine_array(${assetMeshWalkCpp(options.engine, container().cpp, spelling.walk)}))));`
                : undefined;
        },
        childPush: (parent, child, site) => {
            const kind =
                parent.handle === "mesh" || parent.handle === "transform-node"
                    ? parent.handle
                    : refuse(
                          site,
                          "A children list pushed onto other than a mesh's or a transform node's is not spelled.",
                      );
            const childKind = child.handle;
            if (
                (childKind !== "mesh" &&
                    childKind !== "transform-node" &&
                    childKind !== "scene-node") ||
                !CHILD_PUSH.accepts(kind, childKind)
            )
                return refuse(
                    child.expression.node,
                    CHILD_PUSH.refusal(kind, childKind ?? "a value"),
                );
            return CHILD_PUSH.cpp(
                options.engine,
                kind,
                parent.cpp,
                child.cpp,
                childKind,
            );
        },
        // A post-process pass's own (the engine reach checks the task is one).
        valueMethod: (object, method, args, node) => {
            // A character controller's vector, the pin's fresh `{ x, y, z }`.
            if (
                object.handle === "physics-character-controller" &&
                (
                    CHARACTER_CONTROLLER.vectorGetters as readonly string[]
                ).includes(method) &&
                args.length === 0
            )
                return {
                    cpp: `bbl::ir::vec3_value(*${CHARACTER_CONTROLLER.getterCpp(object.cpp, method)})`,
                    value: true,
                };
            if (object.handle === "gpu-texture" && method === "createView") {
                if (args.length > 0)
                    return refuse(
                        node,
                        "A GPU texture's view of a descriptor is not spelled yet.",
                    );
                return {
                    cpp: gpuTextureViewCpp(options.engine, object.cpp),
                    handle: "gpu-texture-view",
                };
            }
            if (object.handle === "gpu-device" && method === "createSampler") {
                const descriptor = args[0];
                const known =
                    descriptor && generationValue(descriptor.expression);
                if (descriptor && !isPlainRecord(known))
                    return refuse(node, SAMPLER_DESCRIPTOR_REFUSAL.unknown);
                const given = new Map<string, string | number>();
                for (const [name, value] of Object.entries(known ?? {}))
                    if (value !== undefined)
                        given.set(
                            name,
                            samplerDescriptorMember(name, value, (message) =>
                                refuse(node, message),
                            ),
                        );
                return {
                    cpp: deviceSamplerCpp(object.cpp, given),
                    handle: "gpu-sampler",
                };
            }
            return undefined;
        },
        partsTexture: (part, node) => {
            const [texture, view, sampler, width, height] =
                TEXTURE2D_PARTS.map(part);
            if (
                texture?.handle !== "gpu-texture" ||
                view?.handle !== "gpu-texture-view" ||
                sampler?.handle !== "gpu-sampler"
            )
                return refuse(
                    node,
                    "A Texture2D of GPU parts takes a GPU texture, a view of it and a sampler here.",
                );
            return {
                cpp: texture2DFromPartsCpp(options.engine, [
                    texture.cpp,
                    view.cpp,
                    sampler.cpp,
                    ...[width!, height!].map(
                        (lane) => lane.asNumber?.() ?? lane.cpp,
                    ),
                ]),
                handle: "texture",
            };
        },
        method: (object, method, args, node) =>
            // A character controller's vector setter.
            object.handle === "physics-character-controller" &&
            (CHARACTER_CONTROLLER.vectorSetters as readonly string[]).includes(
                method,
            ) &&
            args.length === 1
                ? `${CHARACTER_CONTROLLER.setterCpp(
                      object.cpp,
                      method,
                      spellArgument(
                          { kind: "vec3", precision: "double" },
                          args[0]!,
                          method,
                      ),
                  )};`
                : object.handle === "gpu-device" &&
                    method === "addEventListener"
                  ? gpuErrorListenerCpp(object, args, node)
                  : object.handle === "device-recovery" &&
                      method === "disable" &&
                      args.length === 0
                    ? `${deviceRecoveryDisableCpp(object.cpp)};`
                    : object.handle === "task" &&
                        method === "updateUniforms" &&
                        args.length === 0
                      ? postProcessUniformsUpdateCpp(options.engine, object.cpp)
                      : // A splat cloud's rows, replaced by a buffer's (the reach
                        // reached its feature).
                        object.handle === "splat-mesh" &&
                          method === "updateData" &&
                          args.length === 1
                        ? `${SPLAT_DATA_UPDATE.spell(
                              options.engine,
                              object.cpp,
                              args[0]!.arrayBuffer?.("updateData") ??
                                  refuse(
                                      node,
                                      "A splat cloud's updateData of a buffer not held as a value is not spelled.",
                                  ),
                          )};`
                        : object.handle === "vat-handle"
                          ? vatHandleMethodCpp(
                                options.engine,
                                object,
                                method,
                                args,
                                node,
                            )
                          : // An edit gizmo part's pointer disposal.
                            (object.handle === "axis-drag-gizmo" ||
                                  object.handle === "plane-drag-gizmo") &&
                              method === "_disposePointer" &&
                              args.length === 0
                            ? `${editGizmoDisposePointerCpp(options.engine, object.cpp)}();`
                            : (nativeCallbackCall(object, method, args) ??
                              refuse(
                                  node,
                                  `The method ${method} of a ${object.handle ?? "value"} is not spelled yet.`,
                              )),
    };
}

/**
 * A call of an engine object's native callback of no argument its helper
 * answers (a compute task's `record()`, `dispose()`): the callback as it
 * is at the call; undefined for another method.
 */
function nativeCallbackCall(
    object: {
        readonly cpp: string;
        readonly handle?: EngineObjectKind | undefined;
    },
    method: string,
    args: readonly unknown[],
): string | undefined {
    const callback =
        object.handle && helperDataRead(object.handle, method, object.cpp, "");
    return callback?.dataType.kind === "function" &&
        callback.dataType.parameters.length === 0 &&
        args.length === 0
        ? `${callback.cpp}();`
        : undefined;
}

/**
 * A VatHandle's method (`VAT_HANDLE`): its receiver, then its operands,
 * bound in order, then the writer over the mesh's VAT record (the reach
 * reached `setInstances`' feature).
 */
function vatHandleMethodCpp(
    engine: string,
    handle: EngineOperand,
    method: string,
    args: readonly EngineOperand[],
    node: ts.Node,
): string {
    const number = (operand: EngineOperand): string =>
        spellArgument({ kind: "number", precision: "double" }, operand, method);
    // The receiver and the operands each bound once, in order, around
    // the call `write` spells over their names.
    const call = (
        operands: readonly (string | undefined)[],
        write: (operand: (index: number) => string | undefined) => string,
    ): string =>
        `{ const auto vat_handle = ${handle.cpp}; ${operands
            .flatMap((cpp, index) =>
                cpp === undefined ? [] : [`const auto vat_${index} = ${cpp};`],
            )
            .join(" ")} ${write((index) =>
            operands[index] === undefined ? undefined : `vat_${index}`,
        )} }`;
    const [first, second] = args;
    if (method === "play" && first && args.length <= 2) {
        const fields = second && objectFields(second.expression);
        if (second && !fields)
            refuse(
                second.expression.node,
                "VatHandle.play takes its playback options as an object literal.",
            );
        for (const name of fields?.keys() ?? [])
            if (!(VAT_HANDLE.playOptions as readonly string[]).includes(name))
                refuse(
                    second!.expression.node,
                    VAT_HANDLE.playOptionRefusal(name),
                );
        const option = (name: string): string | undefined => {
            const field = second?.field?.(name);
            return field && number(field);
        };
        return call(
            [
                first.text?.() ??
                    refuse(node, "VatHandle.play's clip is a string here."),
                option("offset"),
                option("fps"),
            ],
            (operand) =>
                VAT_HANDLE.play(
                    engine,
                    "vat_handle",
                    operand(0)!,
                    operand(1),
                    operand(2),
                ),
        );
    }
    if (method === "update" && first && args.length === 1)
        return call([number(first)], (operand) =>
            VAT_HANDLE.update(engine, "vat_handle", operand(0)!),
        );
    if (method === "setInstances" && first && args.length === 1)
        return call(
            [
                first.typedArray?.("f32", "VatHandle.setInstances") ??
                    refuse(
                        node,
                        "VatHandle.setInstances takes the per-instance Float32Array the pin uploads to the params texture.",
                    ),
            ],
            (operand) =>
                VAT_HANDLE.setInstances(engine, "vat_handle", operand(0)!),
        );
    return refuse(
        node,
        (VAT_HANDLE.methods as readonly string[]).includes(method)
            ? `VatHandle.${method} takes other arguments here.`
            : VAT_HANDLE.refusal(method),
    );
}

/**
 * The engine's GPU device's `uncapturederror` listener (`GPU_ERROR_LISTENER`):
 * the program's function, called with each error as the event record it
 * reads (`bbl::ir::gpu_error_event`).
 */
function gpuErrorListenerCpp(
    device: EngineOperand,
    args: readonly EngineOperand[],
    node: ts.Node,
): string {
    const [event, listener] = args;
    if (
        args.length !== 2 ||
        !event ||
        !listener ||
        generationValue(event.expression) !== GPU_ERROR_LISTENER.event
    )
        return refuse(node, GPU_ERROR_LISTENER.refusal);
    return `${GPU_ERROR_LISTENER.cpp(
        device.cpp,
        `bbl::ir::event_callback<std::string>(${listener.cpp}, [](const std::string& message) { return bbl::ir::gpu_error_event(message); })`,
    )};`;
}

/** A compound store's arithmetic operator; refuses another. */
function arithmetic(
    operator: IrBinaryOperator | IrLogicalOperator,
    node: ts.Node,
): string {
    return operator === "+" ||
        operator === "-" ||
        operator === "*" ||
        operator === "/"
        ? operator
        : refuse(
              node,
              `A compound ${operator}= store to an engine property is not spelled yet.`,
          );
}

/** A boolean a record field stores: one generation knows, else the operand held as a boolean. */
function recordBoolean(
    value: EngineOperand,
    name: string,
    node: ts.Node,
): string {
    const known = generationValue(value.expression);
    return typeof known === "boolean"
        ? String(known)
        : (value.asBoolean?.() ??
              refuse(
                  node,
                  `A ${name} value not held as a boolean is not spelled yet.`,
              ));
}

/** The light kind a light's static type names (`DirectionalLight`). */
function lightKind(expression: IrExpression): LightKind | undefined {
    const name = expression.type.getSymbol()?.getName();
    return lightKinds.find(
        (kind) => lightKindFacts[kind].interfaceName === name,
    );
}

/** An argument in its parameter's native form. */
function spellArgument(
    parameter: EngineArgument,
    operand: EngineOperand,
    operation: string,
): string {
    const node = operand.expression.node;
    switch (parameter.kind) {
        case "surface":
            return parameter.proxied
                ? (operand.boxed?.() ??
                      refuse(
                          node,
                          `${operation}'s canvas is held as a value here.`,
                      ))
                : "";
        case "handle": {
            // The parameter fixes the handle's kind: one the program holds
            // boxed (a nullable engine object, a value typed `any`) is
            // unboxed to it, checked. A scene's operations take it by
            // reference: one a call returns here is a temporary, alive to
            // the end of the statement, as an lvalue (`as_lvalue`).
            if (operand.handle !== undefined)
                return parameter.handle === "scene" &&
                    unview(operand.expression).kind === "call"
                    ? `bbl::ir::as_lvalue(${operand.cpp})`
                    : operand.cpp;
            // A boxed engine unboxes to its stored engine, which an
            // operation takes as the engine it names.
            const unboxed =
                operand.asHandle?.(parameter.handle) ??
                refuse(
                    node,
                    `${operation}'s ${parameter.handle} is held as a dynamic value here, not as its handle.`,
                );
            return parameter.handle === "engine" ? `(*${unboxed})` : unboxed;
        }
        case "number": {
            const value = generationValue(operand.expression);
            // A value generation knows; NaN and the infinities spelled as
            // the limits they are.
            if (typeof value === "number")
                return parameter.precision === "double"
                    ? doubleCpp(value)
                    : Number.isFinite(value)
                      ? floatLiteral(value)
                      : `static_cast<float>(${doubleCpp(value)})`;
            const number = operand.asNumber?.() ?? operand.cpp;
            return parameter.precision === "float"
                ? `static_cast<float>(${number})`
                : number;
        }
        case "color4": {
            const lanes = colorLanes(generationValue(operand.expression));
            if (lanes)
                return `bbl::Color4{${lanes.map(floatLiteral).join(", ")}}`;
            // An `{ r, g, b, a }` literal whose lanes the run computes,
            // each read once, in its source order.
            const names = [...(objectFields(operand.expression)?.keys() ?? [])];
            const fields = names.map((name) => operand.field?.(name));
            if (names.join() !== "r,g,b,a" || fields.some((field) => !field))
                return refuse(
                    node,
                    `${operation} takes an { r, g, b, a } colour generation knows, or a literal of those four in that order, here.`,
                );
            return `bbl::Color4{${fields
                .map(
                    (field) =>
                        `static_cast<float>(${field!.asNumber?.() ?? field!.cpp})`,
                )
                .join(", ")}}`;
        }
        case "vec2":
        case "vec3":
        case "color3": {
            const float =
                parameter.kind !== "vec3" || parameter.precision === "float";
            const type =
                parameter.kind === "color3"
                    ? "bbl::Color3"
                    : parameter.kind === "vec2"
                      ? "bbl::Vec2"
                      : float
                        ? "bbl::Vec3"
                        : "bbl::Vec3d";
            const count = parameter.kind === "vec2" ? 2 : 3;
            // The lanes generation knows, else the operand's at run time.
            const value = generationValue(operand.expression);
            const known =
                count === 2
                    ? value === UNKNOWN_AT_GENERATION
                        ? undefined
                        : vectorLanes2(value)
                    : vectorLanes(value);
            const lanes =
                known?.map((lane) =>
                    float ? floatLiteral(lane) : doubleLiteral(lane),
                ) ??
                runtimeLanes(
                    operand,
                    count,
                    ["x", "y", "z"].slice(0, count),
                    operation,
                )?.map((lane) =>
                    float ? `static_cast<float>(${lane})` : lane,
                );
            if (!lanes)
                return refuse(
                    node,
                    `${operation} takes a ${count === 2 ? "two" : "three"}-lane value: one generation knows, a literal, or one whose type proves its lanes.`,
                );
            return `${type}{${lanes.join(", ")}}`;
        }
        case "bag":
            return refuse(
                node,
                `${operation}'s options bag is spelled at its operation's call only.`,
            );
        case "typed-array":
            // A typed array of another class, or a list, which an
            // `ArrayLike` parameter of the pin also takes, is not spelled;
            // the pin's `Mat4` is its F32 storage (`pinnedMatrix`).
            if (
                operand.expression.type.symbol?.getName() !==
                    TYPED_ARRAY_ELEMENTS[parameter.element].pinned &&
                !(
                    parameter.element === "f32" &&
                    pinnedMatrix(operand.expression.type)
                )
            )
                return refuse(
                    node,
                    `${operation}'s argument is a ${TYPED_ARRAY_ELEMENTS[parameter.element].pinned} here.`,
                );
            return (
                operand.typedArray?.(parameter.element, operation) ??
                refuse(
                    node,
                    `${operation}'s typed array is not held as a value here.`,
                )
            );
        case "options":
            return parameter.options.spell(
                optionSpellings(parameter, operand, operation),
                parameter.precision,
            );
        case "unspelled":
            return refuse(node, `${operation}'s options are not spelled yet.`);
        case "prepared":
        case "pixels":
        case "absorbed":
        case "frame-callback":
        case "callback":
        case "event-callback":
        case "predicate-bag":
        case "callback-bag":
            return refuse(
                node,
                `${operation}'s argument is spelled by its call alone.`,
            );
    }
}

/**
 * A program function as the native callback an options bag's member is:
 * called with the value its member's `argument` spells where it declares
 * a parameter, else with none.
 */
function bagCallbackCpp(
    member: BagCallback,
    fn: string,
    declared: boolean,
): string {
    const names = member.natives.map((_, index) => `argument${index}`);
    const argument =
        declared && member.argument ? member.argument(names) : undefined;
    const parameters = member.natives.map((type, index) =>
        argument === undefined ? type : `${type} ${names[index]}`,
    );
    return `[program = bbl::ir::ProgramCallback<${argument === undefined ? "" : "bbl::ir::Value"}>{${fn}}](${parameters.join(", ")}) { program(${argument ?? ""}); }`;
}

/** Whether a value is a node clone (`cloneTransformNode`'s), in place or through the local it initializes. */
function clonedNode(expression: IrExpression): boolean {
    return engineCallName(heldValue(expression)) === "cloneTransformNode";
}

/** What an engine operation's call yields: its engine object's handle, or a plain value it builds. */
function engineCallResult(
    operation: EngineOperation,
): Pick<EngineSpelled, "handle" | "value" | "primitive"> {
    return operation.result
        ? { handle: operation.result }
        : operation.value
          ? { value: true }
          : operation.primitive
            ? { primitive: operation.primitive }
            : {};
}

/**
 * An operand as an options bag spelled at run time sees it; a field the
 * program writes as `undefined` is unnamed. A field that is a walked
 * callback spells through `callback`.
 */
function spelledField(
    operand: EngineOperand,
    operation: string,
    callback?: (value: EngineOperand, member: BagCallback) => string,
): SpelledField {
    const { elements, lanes, entry } = operand;
    const field = operand.field ?? operand.record?.field;
    const fields = objectFields(operand.expression);
    const names = fields ? [...fields.keys()] : operand.record?.names;
    return {
        ...(names ? { names } : {}),
        properties: () =>
            operand.expression.type.getProperties().map((property) => ({
                name: property.name,
                optional: (property.flags & ts.SymbolFlags.Optional) !== 0,
            })),
        get cpp() {
            return operand.cpp;
        },
        ...(generationValue(operand.expression) === null
            ? { isNull: true as const }
            : {}),
        ...(operand.handle ? { handle: operand.handle } : {}),
        ...(operand.asOptionalHandle
            ? { optionalHandle: operand.asOptionalHandle }
            : {}),
        ...(operand.asHandle ? { asHandle: operand.asHandle } : {}),
        ...(operand.asNumber ? { number: operand.asNumber } : {}),
        ...(operand.asBoolean ? { boolean: operand.asBoolean } : {}),
        ...(operand.text ? { text: operand.text } : {}),
        ...(operand.typedArray ? { typedArray: operand.typedArray } : {}),
        ...(operand.numberFields ? { numberFields: operand.numberFields } : {}),
        ...(operand.orAbsent ? { orAbsent: operand.orAbsent } : {}),
        ...(operand.readOnce ? { readOnce: operand.readOnce } : {}),
        ...(operand.color4 ? { color4: operand.color4 } : {}),
        ...(operand.renderTexture
            ? { renderTexture: operand.renderTexture }
            : {}),
        ...(operand.arms
            ? {
                  arms: {
                      condition: spelledField(
                          operand.arms.condition,
                          operation,
                      ),
                      then: spelledField(
                          operand.arms.then,
                          operation,
                          callback,
                      ),
                      otherwise: spelledField(
                          operand.arms.otherwise,
                          operation,
                          callback,
                      ),
                  },
              }
            : {}),
        ...(operand.owner
            ? {
                  owner: () => {
                      const owner = operand.owner!();
                      return owner && spelledField(owner, operation);
                  },
              }
            : {}),
        ...(elements
            ? {
                  elements: () =>
                      elements().map((element) =>
                          spelledField(element, operation),
                      ),
              }
            : {}),
        ...(lanes ? { lanes } : {}),
        ...(operand.numberList ? { numberList: operand.numberList } : {}),
        ...(operand.boxed ? { boxed: operand.boxed } : {}),
        ...(callback
            ? { callback: (member: BagCallback) => callback(operand, member) }
            : {}),
        ...(field
            ? {
                  field: (name: string) => {
                      const named = field(name);
                      return named &&
                          generationValue(named.expression) !== undefined
                          ? spelledField(named, operation, callback)
                          : undefined;
                  },
              }
            : {}),
        ...(entry
            ? {
                  entry: (name: string) => {
                      const named = entry(name);
                      return named && spelledField(named, operation);
                  },
              }
            : {}),
        ...(operand.copied
            ? {
                  copied: {
                      source: () =>
                          spelledField(operand.copied!.source(), operation),
                      names: operand.copied.names,
                      field: (name: string) => {
                          const named = operand.copied!.field(name);
                          return named && spelledField(named, operation);
                      },
                  },
              }
            : {}),
        fail: (message) =>
            refuse(operand.expression.node, `${operation}: ${message}`),
    };
}

/**
 * The supplied options of a builder's options argument, spelled in their
 * native forms (a two-lane option by lane, `name.0`), or its scalar
 * dimension at run time; refuses options generation does not know or the
 * builder lacks.
 */
function optionSpellings(
    parameter: Extract<EngineArgument, { kind: "options" }>,
    operand: EngineOperand,
    operation: string,
): (name: string) => string | undefined {
    const node = operand.expression.node;
    const value = generationValue(operand.expression);
    const options = parameter.options;
    // A scalar dimension generation does not know (a `number` form, which
    // no geometry count reads) is the run's number, the builder's options
    // otherwise its defaults.
    const scalar = options.scalar;
    if (
        value === UNKNOWN_AT_GENERATION &&
        scalar !== undefined &&
        options.forms[scalar] === "number" &&
        holdsOnly(operand.expression.type, ["number"]) &&
        (options.required ?? []).every((name) => name === scalar)
    ) {
        const number =
            operand.onceNumber?.() ??
            refuse(
                node,
                `${operation}'s ${scalar}, which runs code, is not spelled here.`,
            );
        const cpp =
            parameter.precision === "float"
                ? `static_cast<float>(${number})`
                : number;
        return (name) => (name === scalar ? cpp : undefined);
    }
    // An object literal some of whose number options only the run knows
    // (a size a function's parameter gives): those read at run time, one
    // that runs code bound once before the call (`onceNumber`), as the
    // builder may read it for several fields; any other generation knows.
    const fields =
        value === UNKNOWN_AT_GENERATION
            ? objectFields(operand.expression)
            : undefined;
    const spelled = new Map<string, string>();
    const known: Record<string, GenerationValue> = {};
    for (const [name, field] of fields ?? []) {
        const fieldValue = generationValue(field);
        if (fieldValue !== UNKNOWN_AT_GENERATION) {
            known[name] = fieldValue;
            continue;
        }
        const form = options.forms[name];
        const number =
            form === "number" || form === "float" || form === "double"
                ? operand.field?.(name)?.onceNumber?.()
                : undefined;
        if (number === undefined)
            return refuse(
                node,
                `${operation}'s ${name} takes a number generation knows here.`,
            );
        const precision = form === "number" ? parameter.precision : form;
        spelled.set(
            name,
            precision === "float" ? `static_cast<float>(${number})` : number,
        );
    }
    const supplied = fields
        ? known
        : typeof value === "number" && options.scalar !== undefined
          ? { [options.scalar]: value }
          : value !== null && typeof value === "object" && !isLaneList(value)
            ? value
            : refuse(
                  node,
                  `${operation}'s options are not an object generation knows here.`,
              );
    for (const [name, field] of Object.entries(supplied)) {
        const form = options.forms[name];
        if (!form) refuse(node, `${operation} has no option ${name}.`);
        if (form === "color3") {
            const color = vectorLanes(field);
            if (!color)
                refuse(
                    node,
                    `${operation}'s ${name} takes three numbers generation knows.`,
                );
            spelled.set(
                name,
                `bbl::Color3{${color.map(floatLiteral).join(", ")}}`,
            );
            continue;
        }
        const lanes = form === "float2" ? vectorLanes2(field) : undefined;
        if (form === "float2") {
            if (!lanes)
                refuse(
                    node,
                    `${operation}'s ${name} takes two numbers generation knows.`,
                );
            lanes.forEach((lane, index) =>
                spelled.set(`${name}.${index}`, floatLiteral(lane)),
            );
            continue;
        }
        if (typeof field !== "number")
            refuse(
                node,
                `${operation}'s ${name} takes a number generation knows.`,
            );
        const choices = options.choices?.[name];
        if (choices && !choices.includes(field))
            refuse(
                node,
                `${operation}'s ${name} takes one of ${choices.join(", ")}.`,
            );
        if (form === "count") {
            if (!Number.isInteger(field) || field <= 0 || field > 0xffff_ffff)
                refuse(
                    node,
                    `${operation}'s ${name} takes a positive 32-bit count.`,
                );
            spelled.set(name, `${field}u`);
            continue;
        }
        const precision = form === "number" ? parameter.precision : form;
        spelled.set(
            name,
            precision === "float" ? floatLiteral(field) : doubleLiteral(field),
        );
    }
    for (const name of options.required ?? [])
        if (!spelled.has(name))
            refuse(node, `${operation} requires a '${name}' option.`);
    return (name) => spelled.get(name);
}

/** An `{ r, g, b, a }` colour's lanes, or a four-number list's. */
function colorLanes(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): readonly number[] | undefined {
    if (value === UNKNOWN_AT_GENERATION || value === null) return undefined;
    if (typeof value !== "object") return undefined;
    const lanes: readonly GenerationValue[] = isLaneList(value)
        ? value
        : [value.r, value.g, value.b, value.a];
    const numbers = lanes.filter((lane) => typeof lane === "number");
    return lanes.length === 4 && numbers.length === 4 ? numbers : undefined;
}

/**
 * A lane value's `count` lanes at run time, as doubles: an array
 * literal's elements, an object literal's fields `names`, or the fields
 * its type proves (`numberFields`): `names`, else a tuple's elements;
 * undefined for another operand.
 */
function runtimeLanes(
    operand: EngineOperand,
    count: number,
    names: readonly string[] | undefined,
    operation: string,
): readonly string[] | undefined {
    const number = (lane: EngineOperand): string =>
        spellArgument({ kind: "number", precision: "double" }, lane, operation);
    const elements = operand.elements?.();
    if (elements)
        return elements.length === count ? elements.map(number) : undefined;
    // A copy of a value naming no field of its own (`{ ...position }`):
    // the value's lanes, read as the copy reads them.
    if (operand.copied && operand.copied.names.length === 0)
        return runtimeLanes(operand.copied.source(), count, names, operation);
    const type = operand.expression.type;
    if (names && operand.field) {
        const fields = names.map((name) => operand.field!(name));
        return fields.every((field) => field !== undefined)
            ? fields.map(number)
            : undefined;
    }
    const indices = Array.from({ length: count }, (_, index) => index);
    const keys = names?.every((name) => type.getProperty(name))
        ? names
        : indices.every((index) => type.getProperty(String(index)))
          ? indices
          : undefined;
    return keys && operand.numberFields?.(keys);
}

/**
 * A number list as a `bbl::js::Array<double>`: its lanes
 * (`numberListLanes`), else the value read once (`numberList`).
 */
function numberListArray(
    operand: EngineOperand,
    count: number,
    property: string,
): string {
    const lanes = knownOrRuntimeLanes(operand, count, property);
    if (lanes) return `bbl::js::Array<double>{${lanes.join(", ")}}`;
    // A value whose type proves its lanes (a tuple), read once.
    const type = operand.expression.type;
    const proven = Array.from({ length: count }, (_, index) =>
        type.getProperty(String(index)),
    ).every((lane) => lane !== undefined);
    return (
        (proven ? operand.numberList?.(count) : undefined) ??
        numberListRefusal(operand, count, property)
    );
}

/**
 * A number list's `count` lanes (a colour array, a record field pair):
 * the numbers generation knows, else the value's at run time
 * (`runtimeLanes`); refuses another value.
 */
function numberListLanes(
    operand: EngineOperand,
    count: number,
    property: string,
): readonly string[] {
    return (
        knownOrRuntimeLanes(operand, count, property) ??
        numberListRefusal(operand, count, property)
    );
}

function numberListRefusal(
    operand: EngineOperand,
    count: number,
    property: string,
): never {
    return refuse(
        operand.expression.node,
        `${property} takes a list of ${count} numbers: one generation knows, an array literal, or a tuple.`,
    );
}

/** A number list's lanes generation knows, else its lanes at run time (`runtimeLanes`); undefined for another value. */
function knownOrRuntimeLanes(
    operand: EngineOperand,
    count: number,
    property: string,
): readonly string[] | undefined {
    const known = generationValue(operand.expression);
    if (
        known !== UNKNOWN_AT_GENERATION &&
        known !== null &&
        typeof known === "object" &&
        isLaneList(known) &&
        known.length === count
    ) {
        const numbers = known.filter(
            (lane): lane is number => typeof lane === "number",
        );
        if (numbers.length === count) return numbers.map(doubleLiteral);
    }
    return runtimeLanes(operand, count, undefined, property);
}

/** A two-lane value's lanes. */
function vectorLanes2(
    value: GenerationValue,
): readonly [number, number] | undefined {
    if (value === null || typeof value !== "object" || !isLaneList(value))
        return undefined;
    const [u, v] = value;
    return value.length === 2 && typeof u === "number" && typeof v === "number"
        ? [u, v]
        : undefined;
}

/** A three-lane value's lanes: `[x, y, z]` or `{ x, y, z }`. */
export function vectorLanes(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): readonly number[] | undefined {
    if (value === UNKNOWN_AT_GENERATION || value === null) return undefined;
    if (typeof value !== "object") return undefined;
    const lanes: readonly GenerationValue[] = isLaneList(value)
        ? value
        : [value.x, value.y, value.z];
    const numbers = lanes.filter((lane) => typeof lane === "number");
    return lanes.length === 3 && numbers.length === 3 ? numbers : undefined;
}

function isLaneList(
    value:
        | readonly GenerationValue[]
        | { readonly [key: string]: GenerationValue },
): value is readonly GenerationValue[] {
    return Array.isArray(value);
}
