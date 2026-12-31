/**
 * Shared state (`ReachState`), reached value types, and core helpers for
 * engine reach (`src/ir/engine-reach*.ts`).
 */
import { registerSceneTopology } from "../compiler/admissions.js";
import { writable } from "../compiler/writable.js";
import ts from "typescript";
import { AssetRegistry } from "../compiler/asset-registry.js";
import {
    createPublicMirror,
    executedModuleReference,
    type ExecutedModuleReferenceContext,
} from "../compiler/assets.js";
import {
    materialRecordProperties,
    pbrTextureSlotProp,
} from "../compiler/assignments.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import type { HandleKind } from "../compiler/data-types/handle-kinds.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import { reachFeatureIn } from "../compiler/feature-reach.js";
import type { GltfContainerContext } from "../compiler/intrinsics/asset.js";
import type { ComputeProgram } from "../compiler/intrinsics/compute-shader.js";
import type { TaskTexture } from "../compiler/intrinsics/geometry-task-options.js";
import {
    SSAO_RECORD_FIELDS,
    type SsaoRecord,
} from "../compiler/intrinsics/ssao-options.js";
import { loadTextFont } from "../compiler/intrinsics/text.js";
import { pinnedEnumMemberNamed } from "../compiler/option-helpers.js";
import type { PropertyAnimationClip } from "../compiler/property-animation.js";
import { SceneManifestRecorder } from "../compiler/scene-manifest.js";
import { SHADOW_GENERATOR_FACTORIES } from "../compiler/shadow-generator-factories.js";
import type { PackagedFetchCandidate } from "../compiler/static-fetch.js";
import { CompilerSymbols, libraryGlobal } from "../compiler/symbols.js";
import { unwrapExpression } from "../compiler/syntax.js";
import type {
    AssetMeshWalk,
    CompileAsset,
    CompiledNodeMaterial,
    Feature,
    GeometryOutputTaskManifest,
    PixelsTextureSource,
    PostProcessCompositeManifest,
    ScreenSpaceTaskManifest,
    SsaoTaskManifest,
    ObjectFacts,
    VolumetricFogDepthMapping,
    VolumetricFogMediumTermManifest,
} from "../compiler/types.js";
import { unionMembers } from "../compiler/type-facts.js";
import { UiStyleLowering } from "../compiler/ui-style-lowering.js";
import { stringLiteral } from "../cpp-literals.js";
import {
    type EngineArgument,
    type EngineCreationOptions,
    engineOperation,
    type EngineOperation,
    MESH_DEFORMATIONS,
    type PreparedCall,
    type SpelledField,
    type TypedArrayElement,
} from "../engine-operations.js";
import { featureRequiresApplicationRealm } from "../feature-activation.js";
import type { CompileAdaptation } from "../fidelity.js";
import type {
    Color3Lanes,
    PbrLayerSetterName,
    Vec2Lanes,
} from "../pbr-layer-setters.js";
import type { CsgSolidPlan } from "../pinned-csg.js";
import type { Csg2SolidPlan } from "../pinned-csg2.js";
import type {
    LocalCubemapJson,
    LocalCubemapPlan,
} from "../pinned-local-cubemap.js";
import type {
    NodeParticleCamera,
    NodeParticleGraphSource,
} from "../pinned-node-particle.js";
import type { AreaLightImageRequest } from "../pinned-rect-area-lights.js";
import type { BakedTextureCalls } from "./browser-textures.js";
import type { BakedReadbacks } from "./canvas-readbacks.js";
import type { AccessorReads } from "./effects.js";
import { unwrittenCalls } from "./unwritten-calls.js";
import {
    ENGINE_MEMBER_DISPATCH,
    isSceneNodeHandle,
    STORE_SPELLING_KIND,
    type StoreSpelling,
} from "./engine-dispatch.js";
import {
    engineCallName,
    type EngineFacts,
    functionsRunningEngine,
    generationValue,
    type GenerationValue,
    heldValue,
    type IrEntryOptions,
    isGenerationList,
    isGenerationRecord,
    literalRead,
    localInitializer,
    localsStoredThrough,
    loopIterable,
    numberLanes,
    objectFields,
    ownContainers,
    programRoots,
    reachedFunctions,
    rewriteBlocks,
    unchangedField,
    unchangedLocal,
    UNKNOWN_AT_GENERATION,
    unsettledAwait,
    unview,
    unwrittenField,
} from "./engine.js";
import type {
    IrBlock,
    IrClass,
    IrExpression,
    IrFunction,
    IrLocal,
    IrPlace,
    IrProgram,
    IrStatement,
} from "./model.js";
import type { SceneAddition } from "./scene-environments.js";
import { refuse } from "./refusal.js";
import { type BuiltMaterials, newBuiltMaterials } from "./built-materials.js";
import { engineHandleKind } from "./storage.js";
import { stringAlternatives } from "./string-alternatives.js";
import { nestedBlocks, returnedValues, walker, walkFunction } from "./walk.js";

/** A render target descriptor's signature, which the passes that render into it read. */
export interface RenderTargetSignature {
    readonly hasColor: boolean;
    readonly depthFormat?: string;
    /** Undefined for a count the run decides. */
    readonly samples: 1 | 4 | undefined;
}

/** One runtime uniform written onto a derived `ShaderMaterial` view (e.g. from a runtime parameter). */
export interface ShaderViewRuntimeUniform {
    readonly name: string;
    readonly lanes: readonly (
        | { readonly kind: "const"; readonly value: number }
        | { readonly kind: "param"; readonly local: IrLocal }
    )[];
}

/** One `(sourceVariant, discreteParams) -> derivedVariant` arm of a `ShaderMaterial` view derivation. */
export interface ShaderViewDerivationEntry {
    readonly sourceVariantId: number;
    /** The view's own program; absent where it defines nothing its source's program does not hold. */
    readonly derived?: {
        readonly variantId: number;
        readonly transmissive: boolean;
    };
    readonly discreteGuards: readonly {
        readonly paramIndex: number;
        readonly local: IrLocal;
        readonly value: number | string | boolean;
    }[];
    readonly runtimeUniforms: readonly ShaderViewRuntimeUniform[];
}

/** Compile-time derivation table for a function creating and redefining a `ShaderMaterial` view. */
export interface ShaderViewDerivation {
    readonly viewLocal: IrLocal;
    readonly entries: readonly ShaderViewDerivationEntry[];
}

/**
 * What an IR engine program reaches: its features (with their first sites)
 * and its scene composition, recorded through their owners
 * (`reachFeatureIn`, `SceneManifestRecorder`, `AssetRegistry`,
 * `compileAdaptations`) as the program runs its engine operations, in
 * order. The operations' facts
 * (features, scene mesh kinds, material families, light kinds) and scene
 * rules (`recordSceneLight`, `recordMeshMaterial`) are the shared engine
 * operations' (`src/engine-operations.ts`).
 */
export interface EngineReach {
    readonly features: Set<Feature>;
    readonly featureSites: Map<Feature, string>;
    readonly sceneManifest: SceneManifestRecorder;
    /** The assets the program packages, by registry key. */
    readonly assets: ReadonlyMap<string, CompileAsset>;
    readonly assetPayloads: Map<string, string>;
    /** The spellings of the operations' `prepared` arguments. */
    readonly prepared: ReadonlyMap<IrExpression, PreparedSpellingEntry>;
    /**
     * The functions passed as callbacks the engine calls (each frame, or at
     * a scene's disposal), which the reach walked as running at a time and
     * a count generation does not know (`recordsNothingPerCall`):
     * emission spells no other as one.
     */
    readonly callbacks: ReadonlySet<IrFunction>;
    /** The calls whose whole spelling the reach prepared (`PreparedCallEntry`). */
    readonly preparedCalls: ReadonlyMap<IrExpression, PreparedCallEntry>;
    /**
     * The engine object a prepared call returns where its row names none
     * and the program holds this call's result (a `loadEnvironment` a
     * local cubemap copies from, `holdEnvironment`).
     */
    readonly heldResults: ReadonlyMap<IrExpression, EngineObjectKind | "value">;
    /**
     * The meshes constructed out of run order, by call: the runtime
     * profile each draws through (`runtimeMeshCreationCpp`).
     */
    readonly runtimeMeshes: ReadonlyMap<IrExpression, number>;
    /**
     * What emission spells a store the reach records from, by the store:
     * the diffuse texture's storage, whether a `receiveShadows`
     * mesh has a scene profile. Keyed by the store, not its value: a value
     * stays the program's (`prepared` would take it as generation's).
     */
    readonly storeSpellings: ReadonlyMap<IrExpression, StoreSpelling>;
    /**
     * The render textures tasks publish (`geomTask.geometryDepthTexture`),
     * by the read: emission spells one only where a texture slot
     * takes it (`EngineOperand.renderTexture`), as no program value holds
     * its native reference.
     */
    readonly taskTextures: ReadonlyMap<IrExpression, TaskTexture>;
    /**
     * The render targets tasks publish (a pass's `outputTexture`), by the
     * read: their location over the engine and the task's handle.
     */
    readonly taskTargets: ReadonlyMap<IrExpression, TaskTarget>;
    /** The engine's sample count `createEngine` names, the manifest's (`engineMsaaSamples`). */
    readonly engineMsaaSamples: 1 | 4 | undefined;
    /** What `createEngine`'s options set of the native engine's creation. */
    readonly engineCreation: IrEngineCreation;
    /**
     * The host page's markup and surface binding (`hostUiCpp`): a realm's,
     * before its entry; a scene engine's, once it is created.
     */
    readonly hostUi: readonly string[];
    /** Whether the engine's surface is a canvas element of its host page. */
    readonly pageSurface: boolean;
    /** The functions only prepared arguments reach (`absorbedFunctions`), which emission spells none of. */
    readonly absorbed: ReadonlySet<IrFunction>;
    /**
     * The parameters typed as any scene node every call passes one kind of
     * node (`sceneNodeKinds`), which emission reads as that node's handle.
     */
    readonly nodeParameterKinds: ReadonlyMap<
        IrLocal,
        "mesh" | "transform-node"
    >;
    /**
     * The parameters of an object type naming no engine object that every
     * call passes one kind of engine object, which emission reads as that
     * object.
     */
    readonly passedHandleParameters: ReadonlyMap<
        IrLocal,
        NonNullable<ReturnType<typeof engineHandleKind>>
    >;
    /** The fields projected into pick pipelines, checked against stores once storage has solved aliases. */
    readonly pickInputs: ReadonlyMap<IrExpression, ReadonlySet<string>>;
    /** The stores by a key of several names, each name's (`keyedStore`), which emission selects by the key. */
    readonly keyedStores: ReadonlyMap<IrExpression, readonly KeyedStore[]>;
    /** Derived `ShaderMaterial` view dispatch tables keyed by view-creating function. */
    readonly shaderViewDerivations: ReadonlyMap<
        IrFunction,
        ShaderViewDerivation
    >;
    /** The definitions on those views their derived programs hold: emission evaluates only their arguments. */
    readonly heldViewDefinitions: ReadonlySet<IrExpression>;
    /** Whether a live pure-2D binding draws from the seeded JS generator (`seed_random`, `js_data.hpp`). */
    readonly jsRandomReached: boolean;
    /** The program's adaptations for its ordered features. */
    adaptations(features: readonly Feature[]): CompileAdaptation[];
}

/** A packaged fetch's response at generation (`documentValue`): its file's text. */
export class FetchedText {
    constructor(readonly text: string) {}
}

/**
 * The spellings the reach records by node, which emission spells once:
 * a node walked on several paths (a loop's iterations, a function's calls)
 * spells the same on each (`same`, its spelling compared), or refuses;
 * where a spelling cannot be compared, a second record refuses.
 */
export class PathSpellings<K, V> extends Map<K, V> {
    constructor(
        private readonly site: (key: K) => ts.Node,
        private readonly same?: (recorded: V, value: V, key: K) => boolean,
    ) {
        super();
    }

    override set(key: K, value: V): this {
        const recorded = this.get(key);
        if (
            recorded !== undefined &&
            recorded !== value &&
            (!this.same || !this.same(recorded, value, key))
        )
            refuse(
                this.site(key),
                "An engine operation the reach walks on several paths (a loop's iterations, a function's calls), spelled differently on them, is not reached yet.",
            );
        return super.set(key, value);
    }
}

/**
 * A comparable generation decision recorded in a prepared call or
 * prepared spelling descriptor (`preparedKey`).
 */
export type PreparedKeyValue =
    | string
    | number
    | boolean
    | bigint
    | null
    | undefined
    | readonly PreparedKeyValue[]
    | { readonly [key: string]: PreparedKeyValue };

/** Lightweight tuple key for a prepared call or prepared spelling (`preparedKey`). */
export type PreparedKey = readonly [string, ...PreparedKeyValue[]];

/** Comparable form for a prepared call or prepared spelling, from its generation decisions. */
export function preparedKey(
    operation: string,
    ...decisions: readonly PreparedKeyValue[]
): PreparedKey {
    return [operation, ...decisions];
}

function isPreparedKeyArray(
    value: PreparedKeyValue,
): value is readonly PreparedKeyValue[] {
    return Array.isArray(value);
}

function samePreparedKeyValue(
    left: PreparedKeyValue,
    right: PreparedKeyValue,
): boolean {
    if (left === right) return true;
    if (typeof left === "number" && typeof right === "number")
        return Number.isNaN(left) && Number.isNaN(right);
    if (
        typeof left !== "object" ||
        typeof right !== "object" ||
        left === null ||
        right === null
    )
        return false;
    if (isPreparedKeyArray(left)) {
        if (!isPreparedKeyArray(right) || left.length !== right.length)
            return false;
        for (let i = 0; i < left.length; i++)
            if (!samePreparedKeyValue(left[i], right[i])) return false;
        return true;
    }
    if (isPreparedKeyArray(right)) return false;
    for (const key of Object.keys(left)) {
        const leftValue = left[key];
        if (leftValue === undefined) continue;
        if (
            !Object.hasOwn(right, key) ||
            !samePreparedKeyValue(leftValue, right[key])
        )
            return false;
    }
    for (const key of Object.keys(right))
        if (
            right[key] !== undefined &&
            (!Object.hasOwn(left, key) || left[key] === undefined)
        )
            return false;
    return true;
}

function samePreparedKey(left: PreparedKey, right: PreparedKey): boolean {
    if (left === right) return true;
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++)
        if (!samePreparedKeyValue(left[i], right[i])) return false;
    return true;
}

/** Texture storage kind recorded on a prepared call descriptor. */
export type PreparedTextureStorage = "file" | "pixels" | "render" | "stored";

/**
 * A prepared argument spelling with its comparable form, so
 * `PathSpellings` compares paths directly without spelling C++ over a
 * placeholder engine.
 */
interface DescribedPreparedSpelling {
    readonly key: PreparedKey;
    readonly spell: (engine: string) => string;
}

/** A prepared argument spelling: a plain C++ string or a described speller. */
export type PreparedSpellingEntry = string | DescribedPreparedSpelling;

/**
 * A prepared call with its comparable form, optional reached features, and
 * optional texture storage, so `PathSpellings` compares paths directly
 * without probing `spell` over placeholder operands.
 */
export interface PreparedCallEntry {
    readonly key: PreparedKey;
    readonly features?: readonly Feature[];
    readonly textureStorage?: PreparedTextureStorage;
    readonly engineless?: true;
    readonly spell: PreparedCall;
    /** Optional factored form for multi-arm case-split chains: `create` produces the handle per arm, `postCreate` runs identical post-creation writes once per group. */
    readonly factored?: {
        readonly key: string;
        readonly create: (engine: string) => string;
        readonly postCreate: (
            engine: string,
            target: string,
            args: readonly import("../engine-operations.js").SpelledField[],
        ) => string;
    };
}

/** Constructs a described prepared call. */
export function preparedCall(
    key: PreparedKey,
    spell: PreparedCall,
    descriptor?: Omit<PreparedCallEntry, "key" | "spell">,
): PreparedCallEntry {
    return { key, ...descriptor, spell };
}

/** Spells a prepared argument entry over `engine`. */
export function spellPrepared(
    entry: PreparedSpellingEntry,
    engine: () => string,
): string {
    return typeof entry === "string" ? entry : entry.spell(engine());
}

/**
 * A load that reads its asset at generation: an asset the program's
 * public root does not hold (a page entry's, compiled without its page)
 * refuses at the load.
 */
export function readingAsset<T>(site: ts.Node, read: () => T): T {
    try {
        return read();
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
        )
            refuse(
                site,
                "An asset a load reads at generation is not in the program's public root.",
            );
        throw error;
    }
}

/** A counted loop: its counter, its literal start and the count generation knows. */
export interface CountedLoop {
    readonly counter: IrLocal;
    readonly start: number;
    readonly iterations: number;
}

/** What tells the texture of one fog volume's density mask from another's: the value the reach tracks, or where it comes from. */
export type FogMaskKey = Reached | IrLocal | IrExpression;

/** What the reach knows a scene by. */
export type SceneTopology = NonNullable<ObjectFacts["sceneTopologyState"]>;

/** A call or a store that changes what a scene composes with. */
interface SceneChange {
    /** The scenes it changes, undefined for one the reach does not know. */
    readonly scenes: Set<SceneTopology | undefined>;
    /** Those that had no environment then. */
    readonly unlit: Set<SceneTopology | undefined>;
    /** Whether run order walked it each time, before any registration it walked of these scenes. */
    ordered: boolean;
}

/** The changes of one kind, by their call or store. */
type SceneChanges = Map<IrExpression, SceneChange>;

/** What the reach knows of a value an engine operation made. */
export type Reached =
    | { readonly kind: "engine"; readonly samples?: 1 | 4 }
    /** An additional surface (`createSurface`), whose scenes sample at its own count. */
    | {
          readonly kind: "surface";
          readonly engine?: Reached & { readonly kind: "engine" };
      }
    /** A scene node `cloneTransformNode` made. */
    | { readonly kind: "node-clone" }
    /** A custom-shader descriptor of its family (`spriteCustomShaderProgram`). */
    | {
          readonly kind: "sprite-custom-shader";
          readonly family: "sprite" | "billboard";
      }
    | {
          readonly kind: "scene";
          readonly value: ObjectFacts;
          camera?: Reached;
          /** Whether it presents into an additional surface (`createSceneContext(surface)`). */
          readonly surface?: true;
      }
    /** A camera, by the factory that made it. */
    | { readonly kind: "camera"; readonly factory: string }
    | { readonly kind: "light"; readonly value: ObjectFacts }
    /** A shadow generator, by its record (`SceneManifest.recordShadowGenerator`). */
    | { readonly kind: "shadow-generator"; readonly index: number }
    /** A post-process pass or composite, by its factory's name; a composite by its record too. */
    | {
          readonly kind: "post-process-task";
          readonly intrinsic: string;
          readonly composite?: PostProcessCompositeManifest;
      }
    /** A screen-space effect task, by its record (`decideScreenSpaceTask`). */
    | {
          readonly kind: "screen-space-task";
          readonly manifest: ScreenSpaceTaskManifest;
      }
    /** A geometry renderer task, by what it was asked to write. */
    | {
          readonly kind: "geometry-task";
          readonly manifest: GeometryOutputTaskManifest;
      }
    /** A `createScreenSpaceReflectionTask` task. */
    | { readonly kind: "ssr-task" }
    /** A `createScreenSpaceReflectionCompositeTask` task. */
    | { readonly kind: "ssr-composite-task" }
    /** A `createMsaaResolveTask` task. */
    | { readonly kind: "msaa-resolve-task" }
    /** A `createVolumetricFogDustTask` task. */
    | { readonly kind: "volumetric-fog-dust-task" }
    /** A `splitLinearSceneTasks` bundle. */
    | { readonly kind: "linear-scene-tasks" }
    /** An `enableLightCookie` handle. */
    | { readonly kind: "light-cookie" }
    /** Settings returned by `enableScreenSpaceReflectionReducedResolution`. */
    | { readonly kind: "ssr-reduced-resolution" }
    /** A `enableVolumetricFog` handle and its compile-time shader configuration. */
    | {
          readonly kind: "volumetric-fog";
          readonly builder: VolumetricFogReachBuilder;
      }
    /** Settings returned by `enableVolumetricFogSelfShadowing`. */
    | { readonly kind: "volumetric-fog-self-shadow" }
    /** Settings returned by `enableVolumetricFogEnvironmentAmbient`. */
    | { readonly kind: "volumetric-fog-environment-ambient" }
    /** Settings returned by `enableVolumetricFogFarField`. */
    | { readonly kind: "volumetric-fog-far-field" }
    /** Settings returned by `enableVolumetricFogShadowControls`. */
    | { readonly kind: "volumetric-fog-shadow-controls" }
    /** A `createFogVolume` handle with its static mask/source metadata. */
    | {
          readonly kind: "fog-volume";
          readonly maskKey?: FogMaskKey;
          readonly densitySource?: {
              readonly shader: string;
              readonly functionName: string;
              readonly includes?: readonly string[];
              readonly uniformFloatCount: number;
          };
      }
    /** A `createSsaoTask` task, and the settings records it publishes (`SSAO_REACHED_RECORDS`). */
    | {
          readonly kind: keyof typeof SSAO_REACHED_RECORDS;
          readonly manifest: SsaoTaskManifest;
      }
    | { readonly kind: "mesh"; readonly sceneMeshIndex: number }
    /**
     * A scene's meshes, a run-time list, and one of them: a mesh no scene
     * record names, whose material is a loaded asset's. A proven walk's list holds its container's
     * meshes (`walk`); an element a loop over the walk's call itself
     * binds is every one of them in turn (`whole`, `assetWholeMeshList`).
     */
    | { readonly kind: "runtime-meshes"; readonly walk?: AssetMeshWalk }
    /**
     * A pool over a node clone's hierarchy (`createHierarchyInstancePool`):
     * its meshes, a loaded hierarchy's, are `runtime-meshes`.
     */
    | { readonly kind: "hierarchy-pool" }
    | {
          readonly kind: "runtime-mesh";
          readonly walk?: AssetMeshWalk;
          readonly whole?: true;
          /** The scene meshes it may be, where the run chooses among them. */
          readonly meshes?: readonly number[];
      }
    | { readonly kind: "material"; readonly value: ObjectFacts }
    /**
     * A `loadEnvironment` result: its `.env` source, which a local cubemap
     * packs, and its call and options, whose load holds it where a local
     * cubemap copies from it (`heldEnvironment`).
     */
    | {
          readonly kind: "environment";
          readonly source: string;
          readonly call: IrExpression;
          readonly initializer: string;
      }
    /** A local-cubemap probe set: the plan its creation packed. */
    | { readonly kind: "pbr-local-probe-set"; readonly plan: LocalCubemapPlan }
    /** A frame-graph context (`createFrameGraphContext`), which its `frameGraph` is too. */
    | { readonly kind: "frame-graph-context" }
    /** A node material's block selection, the emitters generation composes (`selectedBlockEmitters`). */
    | {
          readonly kind: "node-block-loader";
          readonly blockEmitters: NonNullable<
              CompiledNodeMaterial["blockEmitters"]
          >;
      }
    /** A loaded container: a glTF one's packaged asset, whose generation facts the program's calls record. */
    | {
          readonly kind: "asset";
          readonly asset?: CompileAsset;
          /** The container among its document's (`recordGltfContainerLoad`). */
          readonly container?: number;
          /** Whether the program made it, as an object of its own (`isOwnContainer`). */
          readonly made?: true;
      }
    | {
          readonly kind: "texture";
          /** `stored`: a `bbl::StoredTexture` of either alternative, a loaded material's (`helperHandleRead`). */
          readonly storage: "file" | "pixels" | "render" | "stored";
          /** A pixels texture's baked producer and static size (`pixelsTexture`), which a particle system's atlas takes. */
          readonly pixels?: PixelsTextureSource;
          /** A file load whose source and options generation knows, which `processAreaLightTexture` replays. */
          readonly load?: AreaLightImageRequest;
      }
    /** `processAreaLightTexture`'s image. */
    | { readonly kind: "area-light-image" }
    /** A property animation clip generation consumed (`propertyAnimationClip`). */
    | { readonly kind: "animation-clip"; readonly clip: PropertyAnimationClip }
    /** A property animation group. */
    | { readonly kind: "property-animation-group" }
    /**
     * A clustered light container: whether a spot was created in it (the
     * composition's layout) and whether a scene's addition froze it, which
     * run order settles (`CLUSTERED_LIGHTS`).
     */
    | {
          readonly kind: "clustered-light-container";
          readonly state: { hasSpots: boolean; frozen: boolean };
      }
    /** `createMorphTargets`' result, which a mesh's `morphTargets` store attaches. */
    | { readonly kind: "morph-targets" }
    /** `createSkeleton`'s result, which a mesh's `skeleton` store attaches. */
    | { readonly kind: "scene-skeleton" }
    /** An animation group mask generation folded: its target names and mode. */
    | {
          readonly kind: "animation-group-mask";
          readonly names: readonly string[];
          readonly include: boolean;
      }
    /** `createRenderTargetTexture`'s result: its descriptor's signature. */
    | {
          readonly kind: "render-target-texture";
          readonly signature: RenderTargetSignature;
      }
    /** A render target, its descriptor's signature. */
    | {
          readonly kind: "render-target";
          readonly signature: RenderTargetSignature;
      }
    | { readonly kind: "sprite-layer"; readonly depth: string }
    /** `createRenderTask`'s task: whether its target is proven single-sample. */
    | { readonly kind: "render-task"; readonly singleSample: boolean }
    /** An effect render task's or a copy task's, which `buildFrameGraphTask` records again. */
    | { readonly kind: "effect-task" | "copy-task" }
    /** A scene's `imageProcessing`, `scene` where the reach knows it. */
    | { readonly kind: "image-processing"; readonly scene?: Reached }
    /** A node-particle graph, a set generation builds, its systems, one of them. */
    | {
          readonly kind: "particle-graph";
          readonly graph: NodeParticleGraphSource;
      }
    /** A native set's emitter provider (`withNodeParticleEmitterProvider`): the build options it carries. */
    | {
          readonly kind: "particle-provider";
          readonly options: {
              readonly emitter: readonly [number, number, number];
              readonly textureBaseUrl?: string;
          };
      }
    | { readonly kind: "particle-set"; readonly set: number }
    | { readonly kind: "particle-systems"; readonly set: number }
    | {
          readonly kind: "particle-system";
          readonly set: number;
          readonly system: number;
      }
    /** A system's `buffer`: the frozen columns of that set and system. */
    | {
          readonly kind: "particle-buffer";
          readonly set: number;
          readonly system: number;
      }
    /** A physics debug viewer: its line material's variant (`reachPhysicsViewerMaterialProgram`) and its scene. */
    | {
          readonly kind: "physics-viewer";
          readonly variant: string;
          readonly scene: Reached | undefined;
      }
    /** A glTF container's `animationGroups`, and one of them: the engine's glTF groups, never a property group. */
    | { readonly kind: "gltf-animation-groups" | "gltf-animation-group" }
    /** A glTF container's `entities`, and one of them, by its container's asset and load (`container`). */
    | {
          readonly kind: "asset-entities" | "asset-entity";
          readonly asset?: CompileAsset;
          readonly container?: number;
      }
    /** A font `loadFont` loaded at generation (`loadTextFont`). */
    | {
          readonly kind: "text-font";
          readonly font: Exclude<ReturnType<typeof loadTextFont>, string>;
      }
    /** A pure-2D binding (`recordParticleSprite2D`), its request. */
    | {
          readonly kind: "particle-2d-binding";
          readonly request: number;
      }
    /** A binding's `bridges`, and one of them by index. */
    | { readonly kind: "particle-2d-bridges"; readonly request: number }
    | {
          readonly kind: "particle-2d-bridge";
          readonly request: number;
          readonly bridge: number;
      }
    /** A CSG solid of either version: generation's plan (`csg-sources.ts`), which an output's bake replays. */
    | { readonly kind: "csg-solid"; readonly plan: CsgSolidPlan }
    | { readonly kind: "csg2-solid"; readonly plan: Csg2SolidPlan }
    /** An array literal's elements (what `await Promise.all([...])` settles into). */
    | {
          readonly kind: "tuple";
          readonly values: readonly (Reached | undefined)[];
      }
    /** An object literal's fields, by name. */
    | {
          readonly kind: "record";
          readonly fields: ReadonlyMap<string, Reached | undefined>;
      }
    /** Bytes or an object URL originating from a `fetch` of a generation-known URL. */
    | { readonly kind: "fetched-url"; readonly url: string }
    /**
     * The one instance of a program class its constructor, followed in
     * run order, made: the fields that constructor stored, by name.
     */
    | {
          readonly kind: "instance";
          readonly owner: IrClass;
          readonly fields: ReadonlyMap<string, Reached | undefined>;
      };

/** The operations on a mesh's thin-instance pool, which take a mesh the engine reach knows. */
export const THIN_INSTANCE_OPERATIONS: ReadonlySet<string> = new Set([
    "setThinInstances",
    "setThinInstanceColors",
    "setThinInstanceColor",
    "setThinInstanceCount",
    "setThinInstanceDrawCount",
    "enableThinInstanceDynamicDrawCount",
    "setThinInstanceCullBoundsPad",
    "setThinInstanceMatrix",
    "flushThinInstances",
    "enableThinInstanceGpuCulling",
    "addThinInstance",
    "removeThinInstance",
]);

/** A write of a local reading the local itself (`writtenValue`): it adds nothing to the join. */
export const SELF_WRITE = Symbol("self-write");

/** The array methods that read a list, leaving it as it is. */
export const LIST_READS: ReadonlySet<string> = new Set(
    [
        "forEach",
        "map",
        "filter",
        "indexOf",
        "includes",
        "some",
        "every",
        "find",
        "findIndex",
        "join",
        "slice",
    ].map((name) => `Array.prototype.${name}`),
);

/** Whether a value is a worker module's global (`self`), in place or through the local it initializes. */
export function isWorkerGlobal(value: IrExpression): boolean {
    const global = heldValue(value);
    return global.kind === "global" && global.name === "self";
}

/** The members a gamepad's snapshot holds (`gamepad_value`), by its interface. */
export const GAMEPAD_MEMBERS: ReadonlyMap<string, readonly string[]> = new Map([
    ["Gamepad", ["index", "connected", "mapping", "axes", "buttons"]],
    ["GamepadButton", ["pressed", "value"]],
]);

/**
 * The engine operations a function out of run order may make, reached once
 * at their site (`outOfOrderReach`): the scene a game mode builds, and
 * what it builds in it.
 */
export const SITE_CONSTRUCTIONS: ReadonlySet<string> = new Set([
    "createSceneContext",
    "createSurface",
    "createArcRotateCamera",
    "createDefaultCamera",
    "createFreeCamera",
    "createBankedFreeCamera",
    "createUtilityLayer",
    "registerUtilityLayer",
    "createHierarchyInstancePool",
    ...Object.keys(SHADOW_GENERATOR_FACTORIES),
]);

/** The `createShaderMaterial` options the IR's engine reach follows. */
export const SHADER_MATERIAL_OPTIONS_REACHED: readonly string[] = [
    "name",
    "vertexSource",
    "fragmentSource",
    "attributes",
    "uniforms",
    "samplers",
    "externalTextures",
    "storageBuffers",
    "defines",
    "needAlphaBlending",
    "blendMode",
    "blend",
    "needAlphaTesting",
    "backFaceCulling",
    "depthWrite",
    "depthCompare",
    "depthOnlyFragment",
    "depthBias",
    "depthBiasSlopeScale",
    "transmissive",
    "useThinInstanceColors",
];

/** The member of the pinned enum `enumName` a value names, by name or by the value generation knows. */
export type PinnedEnumMember = (
    value: IrExpression,
    enumName: string,
) => string | undefined;

/** A render target a task publishes, over the engine and the task's handle. */
export type TaskTarget = (engine: string, task: string) => string;

/** One name's store of a store by a key of several names (`EngineReach.keyedStores`). */
export type KeyedStore = IrExpression & {
    readonly kind: "assign";
    readonly target: IrPlace & { readonly kind: "property" };
};

/**
 * Whether a member may be an SSAO record's setting or a task's normal
 * input, by its object's type: one the reach records and spells wherever
 * it runs (`ssaoReachedRecord`), as no other rule claims these members.
 */
export function ssaoMember(member: {
    object: IrExpression;
    name: string;
}): boolean {
    if (engineHandleKind(member.object.type) === "task")
        return (
            Object.hasOwn(SSAO_RECORD_FIELDS.task, member.name) ||
            member.name === "normalTexture"
        );
    const settings = pinnedResourceValueKind(member.object.type);
    return (
        settings !== undefined && Object.hasOwn(SSAO_REACHED_RECORDS, settings)
    );
}

/** The SSAO records the reach knows, by the record each is (`SSAO_RECORD_FIELDS`). */
const SSAO_REACHED_RECORDS = {
    "ssao-task": "task",
    "ssao-temporal": "temporal",
    "ssao-half-resolution": "half-resolution",
    "ssao-motion-pruning": "motion-pruning",
} as const satisfies Readonly<Record<string, SsaoRecord>>;

export interface SsrSettingField {
    readonly field: string;
    readonly value: "boolean" | "number";
}

const SSR_TASK_FIELDS: Readonly<Record<string, SsrSettingField>> = {
    enabled: { field: "ssr.enabled", value: "boolean" },
    maxSteps: { field: "ssr.max_steps", value: "number" },
    maxDistance: { field: "ssr.max_distance", value: "number" },
    thickness: { field: "ssr.thickness", value: "number" },
    bias: { field: "ssr.bias", value: "number" },
    edgeFade: { field: "ssr.edge_fade", value: "number" },
    maxRoughness: { field: "ssr.max_roughness", value: "number" },
    roughnessFadeStart: { field: "ssr.roughness_fade_start", value: "number" },
    minReflectance: { field: "ssr.min_reflectance", value: "number" },
    roughnessBlur: { field: "ssr.roughness_blur", value: "number" },
    environmentIntensity: {
        field: "ssr.environment_intensity",
        value: "number",
    },
    environmentRotationY: {
        field: "ssr.environment_rotation_y",
        value: "number",
    },
};

const SSR_REDUCED_FIELDS: Readonly<Record<string, SsrSettingField>> = {
    enabled: { field: "ssr.reduced_enabled", value: "boolean" },
    scale: { field: "ssr.reduced_scale", value: "number" },
};

const SSR_COMPOSITE_FIELDS: Readonly<Record<string, SsrSettingField>> = {
    strength: { field: "ssr_composite.strength", value: "number" },
};

function ssrRecordKindFromType(
    type: ts.Type,
): "ssr-task" | "ssr-reduced-resolution" | "ssr-composite-task" | undefined {
    const name = type.aliasSymbol?.name ?? type.getSymbol()?.name;
    if (name === "ScreenSpaceReflectionTask") return "ssr-task";
    if (name === "ScreenSpaceReflectionReducedResolutionSettings")
        return "ssr-reduced-resolution";
    if (name === "ScreenSpaceReflectionCompositeTask")
        return "ssr-composite-task";
    return undefined;
}

export function ssrSettingField(
    owner: Reached | undefined,
    objectType: ts.Type,
    name: string,
): SsrSettingField | undefined {
    const kind =
        owner?.kind === "ssr-task" ||
        owner?.kind === "ssr-reduced-resolution" ||
        owner?.kind === "ssr-composite-task"
            ? owner.kind
            : ssrRecordKindFromType(objectType);
    if (kind === "ssr-task") return SSR_TASK_FIELDS[name];
    if (kind === "ssr-reduced-resolution") return SSR_REDUCED_FIELDS[name];
    if (kind === "ssr-composite-task") return SSR_COMPOSITE_FIELDS[name];
    return undefined;
}

/** One density source an `enableVolumetricFog` call may pass; `shader` null for none. */
export interface FogDensityChoice {
    readonly shader: string | null;
    readonly uniformFloatCount: number;
    readonly sampleExpression: string | null;
    /** The run calls the source: it has a `writeUniforms`, `validate` or `isEmpty`. */
    readonly called: boolean;
}

export interface VolumetricFogReachBuilder {
    programId: number;
    depthMapping: VolumetricFogDepthMapping;
    rayDistanceSampling: boolean;
    temporalReprojection: boolean;
    density: FogDensityChoice;
    sunShadowType: "none" | "esm" | "pcf" | "csm";
    sunIdentity?: ObjectFacts["lightIdentity"];
    /** Set where the run chooses the sun: any light the scene has. */
    sunUnknown?: true;
    selfShadow: boolean;
    farField: boolean;
    shadowControls: boolean;
    lightCookies?: boolean;
    dust?: boolean;
    sceneValue?: ObjectFacts;
    mediumTerms: VolumetricFogMediumTermManifest[];
    volumes: {
        count: number;
        maskCount: number;
        sources: {
            shader: string;
            functionName: string;
            includes?: readonly string[];
            uniformFloatCount: number;
        }[];
    } | null;
    selectedLights:
        | {
              kind: "directional" | "point" | "spot" | "hemispheric";
              falloff: "standard" | "physical";
              shadowType: "none" | "esm" | "pcf" | "csm";
          }[]
        | null;
    clusteredLights: {
        hasSpots: boolean;
        falloff: "gltf" | "standard";
    } | null;
    samples: number;
    /** Optional runtime variant dimensions when a single enableVolumetricFog call selects among multiple configs. */
    rayDistanceChoices?: readonly boolean[];
    temporalChoices?: readonly boolean[];
    sunShadowChoices?: readonly ("none" | "esm" | "pcf" | "csm")[];
    densityChoices?: readonly FogDensityChoice[];
    /** Populated during finalization when multiple fog programs are generated for this builder. */
    variantPrograms?: {
        readonly ray: boolean;
        readonly temporal: boolean;
        readonly shadow: "none" | "esm" | "pcf" | "csm";
        readonly densityIndex: number;
        readonly hasVolumes: boolean;
        readonly programId: number;
    }[];
}

export interface VolumetricFogSettingField {
    readonly field: string;
    readonly value: "boolean" | "number" | "color3";
}

const VOLUMETRIC_FOG_FIELDS: Readonly<
    Record<string, VolumetricFogSettingField>
> = {
    enabled: { field: "enabled", value: "boolean" },
    density: { field: "density", value: "number" },
    height: { field: "height", value: "number" },
    heightFalloff: { field: "height_falloff", value: "number" },
    maxDensity: { field: "max_density", value: "number" },
    albedo: { field: "albedo", value: "color3" },
    ambientRadiance: { field: "ambient_radiance", value: "color3" },
    sunRadianceScale: { field: "sun_radiance_scale", value: "number" },
    shadowsEnabled: { field: "shadows_enabled", value: "boolean" },
    anisotropy: { field: "anisotropy", value: "number" },
    maxDistance: { field: "max_distance", value: "number" },
    tileSize: { field: "tile_size", value: "number" },
    depthSlices: { field: "depth_slices", value: "number" },
    rayDistanceSampling: { field: "ray_distance_sampling", value: "boolean" },
    temporalReprojection: { field: "temporal_reprojection", value: "boolean" },
    temporalHistoryWeight: {
        field: "temporal_history_weight",
        value: "number",
    },
};

const VOLUMETRIC_FOG_SELF_SHADOW_FIELDS: Readonly<
    Record<string, VolumetricFogSettingField>
> = {
    strength: { field: "self_shadow_strength", value: "number" },
};

const VOLUMETRIC_FOG_ENV_AMBIENT_FIELDS: Readonly<
    Record<string, VolumetricFogSettingField>
> = {
    intensity: { field: "environment_ambient_intensity", value: "number" },
};

const VOLUMETRIC_FOG_FAR_FIELD_FIELDS: Readonly<
    Record<string, VolumetricFogSettingField>
> = {
    maxOpacity: { field: "far_field_max_opacity", value: "number" },
    skyDistance: { field: "far_field_sky_distance", value: "number" },
};

const VOLUMETRIC_FOG_SHADOW_CONTROLS_FIELDS: Readonly<
    Record<string, VolumetricFogSettingField>
> = {
    shadowDarkening: { field: "shadow_darkening", value: "number" },
    shadowHardness: { field: "shadow_hardness", value: "number" },
    shadowedRayIntensity: { field: "shadowed_ray_intensity", value: "number" },
};

function nonNullishTypeName(type: ts.Type): string | undefined {
    const direct = type.aliasSymbol?.name ?? type.getSymbol()?.name;
    if (direct) return direct;
    if (type.isUnion()) {
        const nonNull = type.types.filter(
            (t) =>
                (t.flags &
                    (ts.TypeFlags.Undefined |
                        ts.TypeFlags.Null |
                        ts.TypeFlags.Void)) ===
                0,
        );
        if (nonNull.length === 1) {
            return (
                nonNull[0]!.aliasSymbol?.name ?? nonNull[0]!.getSymbol()?.name
            );
        }
    }
    return undefined;
}

function volumetricFogRecordKindFromType(
    type: ts.Type,
):
    | "volumetric-fog"
    | "volumetric-fog-self-shadow"
    | "volumetric-fog-environment-ambient"
    | "volumetric-fog-far-field"
    | "volumetric-fog-shadow-controls"
    | undefined {
    const name = nonNullishTypeName(type);
    if (name === "VolumetricFog") return "volumetric-fog";
    if (name === "VolumetricFogSelfShadowing")
        return "volumetric-fog-self-shadow";
    if (name === "VolumetricFogEnvironmentAmbient")
        return "volumetric-fog-environment-ambient";
    if (name === "VolumetricFogFarField") return "volumetric-fog-far-field";
    if (name === "VolumetricFogShadowControls")
        return "volumetric-fog-shadow-controls";
    return undefined;
}

export function isVolumetricFogHandle(handle: string | undefined): boolean {
    return (
        handle === "volumetric-fog" ||
        handle === "volumetric-fog-self-shadow" ||
        handle === "volumetric-fog-environment-ambient" ||
        handle === "volumetric-fog-far-field" ||
        handle === "volumetric-fog-shadow-controls"
    );
}

export function volumetricFogSettingField(
    owner: Reached | undefined,
    objectType: ts.Type,
    name: string,
): VolumetricFogSettingField | undefined {
    const kind =
        owner?.kind === "volumetric-fog" ||
        owner?.kind === "volumetric-fog-self-shadow" ||
        owner?.kind === "volumetric-fog-environment-ambient" ||
        owner?.kind === "volumetric-fog-far-field" ||
        owner?.kind === "volumetric-fog-shadow-controls"
            ? owner.kind
            : volumetricFogRecordKindFromType(objectType);
    if (kind === "volumetric-fog") return VOLUMETRIC_FOG_FIELDS[name];
    if (kind === "volumetric-fog-self-shadow")
        return VOLUMETRIC_FOG_SELF_SHADOW_FIELDS[name];
    if (kind === "volumetric-fog-environment-ambient")
        return VOLUMETRIC_FOG_ENV_AMBIENT_FIELDS[name];
    if (kind === "volumetric-fog-far-field")
        return VOLUMETRIC_FOG_FAR_FIELD_FIELDS[name];
    if (kind === "volumetric-fog-shadow-controls")
        return VOLUMETRIC_FOG_SHADOW_CONTROLS_FIELDS[name];
    return undefined;
}

export function volumetricFogMember(member: {
    object: IrExpression;
    name: string;
}): boolean {
    const kind = engineHandleKind(member.object.type);
    if (kind === "volumetric-fog")
        return Object.hasOwn(VOLUMETRIC_FOG_FIELDS, member.name);
    if (kind === "volumetric-fog-self-shadow")
        return Object.hasOwn(VOLUMETRIC_FOG_SELF_SHADOW_FIELDS, member.name);
    if (kind === "volumetric-fog-environment-ambient")
        return Object.hasOwn(VOLUMETRIC_FOG_ENV_AMBIENT_FIELDS, member.name);
    if (kind === "volumetric-fog-far-field")
        return Object.hasOwn(VOLUMETRIC_FOG_FAR_FIELD_FIELDS, member.name);
    if (kind === "volumetric-fog-shadow-controls")
        return Object.hasOwn(
            VOLUMETRIC_FOG_SHADOW_CONTROLS_FIELDS,
            member.name,
        );
    if (kind === "fog-volume")
        return Object.hasOwn(FOG_VOLUME_FIELDS, member.name);
    return false;
}

export interface FogVolumeSettingField {
    readonly field: string;
    readonly value:
        "boolean" | "number" | "string" | "color3" | "vec3" | "distance-fade";
}

const FOG_VOLUME_FIELDS: Readonly<Record<string, FogVolumeSettingField>> = {
    name: { field: "name", value: "string" },
    shape: { field: "shape", value: "string" },
    space: { field: "space", value: "string" },
    blendMode: { field: "blend_mode", value: "string" },
    enabled: { field: "enabled", value: "boolean" },
    visible: { field: "visible", value: "boolean" },
    density: { field: "density", value: "number" },
    maxDensity: { field: "max_density", value: "number" },
    height: { field: "height", value: "number" },
    heightFalloff: { field: "height_falloff", value: "number" },
    edgeFade: { field: "edge_fade", value: "number" },
    albedo: { field: "albedo", value: "color3" },
    size: { field: "size", value: "vec3" },
    distanceFade: { field: "distance_fade", value: "distance-fade" },
};

export function fogVolumeSettingField(
    owner: Reached | undefined,
    objectType: ts.Type,
    name: string,
): FogVolumeSettingField | undefined {
    const typeName = nonNullishTypeName(objectType);
    if (owner?.kind === "fog-volume" || typeName === "FogVolume")
        return FOG_VOLUME_FIELDS[name];
    return undefined;
}

export function ssrMember(member: {
    object: IrExpression;
    name: string;
}): boolean {
    const kind = engineHandleKind(member.object.type);
    if (kind === "ssr-reduced-resolution")
        return Object.hasOwn(SSR_REDUCED_FIELDS, member.name);
    if (kind === "task")
        return (
            Object.hasOwn(SSR_TASK_FIELDS, member.name) ||
            Object.hasOwn(SSR_COMPOSITE_FIELDS, member.name)
        );
    return false;
}

/** The SSAO record a reached value is, with its task; undefined for another. */
export function ssaoReachedRecord(
    owner: Reached | undefined,
): { record: SsaoRecord; manifest: SsaoTaskManifest } | undefined {
    switch (owner?.kind) {
        case "ssao-task":
        case "ssao-temporal":
        case "ssao-half-resolution":
        case "ssao-motion-pruning":
            return {
                record: SSAO_REACHED_RECORDS[owner.kind],
                manifest: owner.manifest,
            };
    }
    return undefined;
}

/**
 * What `createEngine`'s options set of the native engine's creation
 * (`EngineCreationOptions`), and the names of the
 * `requiredLimits` the run reads off the record the options hold, where
 * generation does not know them.
 */
export interface IrEngineCreation extends EngineCreationOptions {
    readonly limitsAtRunTime?: readonly string[];
    readonly samplesAtRunTime?: true;
}

/** A storage buffer's data: a byte length, or a typed array of an engine operation's element. */
export type StorageDataKind = "number" | TypedArrayElement;

export function spelledOperand(
    call: IrExpression,
    name: string,
    operands: readonly SpelledField[],
): (index: number) => SpelledField {
    return (index) =>
        operands[index] ??
        refuse(call.node, `${name} takes at least ${index + 1} argument(s).`);
}

/**
 * A prepared spelling's operand as the handle of `kind`, which the reach
 * knows it is (`spellArgument`'s `handle` rule): as held where emission holds
 * a handle, else unboxed checked, a value the program holds dynamic (a local
 * read off a record at a run-time key).
 */
export function spelledHandle(
    call: IrExpression,
    name: string,
    operand: SpelledField | undefined,
    kind: EngineObjectKind,
): string {
    if (!operand) return refuse(call.node, `${name} takes its ${kind}.`);
    return operand.handle !== undefined
        ? operand.cpp
        : (operand.asHandle?.(kind) ??
              operand.fail(
                  `its ${kind} is held as a dynamic value here, not as its handle.`,
              ));
}

/** Why a children push onto a node whose kind only the run knows refuses. */
export const RUNTIME_KIND_CHILD_PUSH_REFUSAL =
    "A push onto the children of a scene node whose kind, a mesh's or a transform node's list, only the run knows is not reached yet.";

/**
 * A scene node's own kind, a mesh's or a transform node's: by its type or,
 * typed as any scene node, by the engine operation its local was declared
 * with (`createTransformNode`'s), as emission holds it.
 */
export function sceneNodeKind(
    node: IrExpression,
): "mesh" | "transform-node" | undefined {
    const typed = engineHandleKind(node.type);
    if (typed === "mesh" || typed === "transform-node") return typed;
    const read = unview(node);
    const made = read.kind === "local" ? localInitializer(read.local) : read;
    const name = made && engineCallName(unview(made));
    const result =
        name === undefined ? undefined : engineOperation(name)?.result;
    return result === "mesh" || result === "transform-node"
        ? result
        : undefined;
}

/**
 * The program functions no run of the program reaches: only through what
 * generation consumes (a prepared argument, a drawn sprite atlas's factory,
 * which generation runs and bakes; a consumed option) or not at all. The
 * program runs its entry, the methods and constructors of its classes, and
 * whatever those reference outside what generation consumes.
 */
export function absorbedFunctions(
    program: IrProgram,
    consumed: readonly IrExpression[],
): Set<IrFunction> {
    const inPrepared = new Set<IrExpression>();
    for (const argument of consumed)
        walker((expression) => {
            inPrepared.add(expression);
        }).expression(argument);
    const live = runningFunctions(program, (expression) =>
        inPrepared.has(expression),
    );
    return new Set(program.functions.filter((fn) => !live.has(fn)));
}

/**
 * The program functions a run reaches: its entry, the methods and
 * constructors of its classes, and whatever those reference through calls
 * and closures, the expressions `skipped` answers for aside.
 */
export function runningFunctions(
    program: IrProgram,
    skipped?: (expression: IrExpression) => boolean,
): Set<IrFunction> {
    return reachedFunctions(
        [
            ...programRoots(program),
            ...program.functions.filter((fn) => fn.owner !== undefined),
        ],
        skipped,
    );
}

/**
 * The stores of a PBR texture prop the pin rebinds live
 * (`pbrTextureSlotProp`'s `live` setup) that a test of the same prop
 * guards, each directly in the test's branch, on a local nothing
 * reassigns: `if (material?.occlusionTexture) material.occlusionTexture = t;`.
 * A material holding that texture composed its slot, so the store
 * replaces a texture its variant samples, whatever made the material.
 */
function presenceGuardedSlotStores(program: IrProgram): Set<ts.Node> {
    const guarded = new Set<ts.Node>();
    const local = (value: IrExpression): IrLocal | undefined => {
        const read = unview(value);
        return read.kind === "local" && !read.local.reassigned
            ? read.local
            : undefined;
    };
    for (const fn of program.functions)
        rewriteBlocks(fn.body, (statement) => {
            if (statement.kind !== "if") return undefined;
            const chain = unview(statement.test);
            const test =
                chain.kind === "optional-chain" ? unview(chain.value) : chain;
            if (
                test.kind !== "property" ||
                pbrTextureSlotProp(test.name)?.setup !== "live"
            )
                return undefined;
            const tested = local(test.object);
            if (!tested) return undefined;
            for (const each of statement.then.statements) {
                const store =
                    each.kind === "expression" ? unview(each.value) : undefined;
                if (
                    store?.kind === "assign" &&
                    store.operator === undefined &&
                    store.target.kind === "property" &&
                    store.target.name === test.name &&
                    local(store.target.object) === tested
                )
                    guarded.add(store.node);
            }
            return undefined;
        });
    return guarded;
}

/** The features a realm program's frame reaches. */
export const REALM_FEATURES: readonly Feature[] = [
    "platform:workers",
    "platform:window",
    "ui:rml",
];

/**
 * A compute binding set's resource as its type proves it: an engine object
 * of a kind `COMPUTE_BINDING_SET` takes, or a record of a buffer and an
 * offset and size, each one's type proving it.
 */
export type ComputeBindingResource =
    | { readonly kind: "handle"; readonly handle: HandleKind }
    | {
          readonly kind: "range";
          readonly buffer: HandleKind;
          readonly numbers: readonly string[];
      };

/** A list generation knows, or undefined. */
export function knownList(
    value: GenerationValue,
): readonly GenerationValue[] | undefined {
    return isGenerationList(value) ? value : undefined;
}

/** A value generation knows as a local cubemap's plan packs it (finite numbers, strings, booleans, lists and records of them). */
export function generationJson(
    value: GenerationValue | typeof UNKNOWN_AT_GENERATION,
): LocalCubemapJson | undefined {
    if (typeof value === "number")
        return Number.isFinite(value) ? value : undefined;
    if (typeof value === "string" || typeof value === "boolean") return value;
    if (isGenerationList(value)) {
        const items = value.map(generationJson);
        return items.every((item) => item !== undefined) ? items : undefined;
    }
    if (!isGenerationRecord(value)) return undefined;
    const record: { [key: string]: LocalCubemapJson } = {};
    for (const [key, member] of Object.entries(value)) {
        const json = generationJson(member);
        if (json === undefined) return undefined;
        record[key] = json;
    }
    return record;
}

/**
 * What generation knows of an object literal's fields but `omitted`,
 * which only the run knows: unknown where it is no literal or generation
 * knows no other field.
 */
export function knownFieldsBut(
    value: IrExpression,
    omitted: string,
): GenerationValue | typeof UNKNOWN_AT_GENERATION {
    const fields = objectFields(value);
    if (!fields) return UNKNOWN_AT_GENERATION;
    const known: { [key: string]: GenerationValue } = {};
    for (const [name, field] of fields) {
        if (name === omitted) continue;
        const each = generationValue(field);
        if (each === UNKNOWN_AT_GENERATION) return UNKNOWN_AT_GENERATION;
        known[name] = each;
    }
    return known;
}

/** How a refusal names the families of a material record field. */
export const MATERIAL_FAMILY_NAMES = {
    standard: "Standard",
    pbr: "PBR",
    "standard-or-pbr": "Standard or PBR",
    any: "any",
} as const;

/** A material's record fields whose stores composition records (`recordMaterialFieldStore`). */
export const MATERIAL_COMPOSITION_STORES: readonly string[] = [
    "alpha",
    "backFaceCulling",
    "disableLighting",
];

/** A node-particle system's lifecycle and animation steps, which a native set's system runs at run time. */
export const NATIVE_PARTICLE_STEPS: readonly string[] = [
    "startParticleSystem",
    "stopParticleSystem",
    "animateParticleSystem",
];

/** The engine object properties whose stores the reach records (`store`). */
export const RECORDED_STORES: readonly string[] = [
    ...materialRecordProperties(),
    "diffuseTexture",
    "bentNormalTexture",
    "camera",
    "material",
    "toneMappingEnabled",
    "toneMapping",
    "receiveShadows",
    ...MESH_DEFORMATIONS.map((each) => each.property),
    "id",
    "includedOnlyMeshIds",
    ...MATERIAL_COMPOSITION_STORES,
];

/** The functions running engine operations, and the await keeping each asynchronous one so. */
export interface EngineFunctions {
    readonly running: ReadonlySet<IrFunction>;
    readonly pending: ReadonlyMap<IrFunction, IrExpression>;
}

/**
 * The values an argument may be, each as written: a test's arms, and a
 * member of a `for...of` local over an array literal of object literals,
 * each element's field (`bar.material`); else the argument itself.
 */
export function argumentChoices(argument: IrExpression): IrExpression[] {
    const value = unview(argument);
    if (value.kind === "conditional")
        return [
            ...argumentChoices(value.then),
            ...argumentChoices(value.otherwise),
        ];
    const owner = value.kind === "property" ? unview(value.object) : undefined;
    const iterable =
        owner?.kind === "local" ? loopIterable(owner.local) : undefined;
    // Through a local declared with the list, never reassigned.
    const list = iterable && heldValue(iterable);
    if (value.kind === "property" && list?.kind === "array") {
        const fields = list.elements.map((element) =>
            element.spread
                ? undefined
                : objectFields(element.value)?.get(value.name),
        );
        if (fields.every((field) => field !== undefined))
            return fields.flatMap((field) => argumentChoices(field));
    }
    return [argument];
}

export function refuseUnknownOperation(
    name: string,
    call: IrExpression,
): never {
    return refuse(
        call.node,
        `The engine operation ${name} is not reached by the IR pipeline yet.`,
    );
}

/** Inputs to a single engine-reach pass (`reachOnce`). */
interface ReachInputs {
    readonly program: IrProgram;
    readonly facts: EngineFacts;
    readonly sourceFile: ts.SourceFile;
    readonly options: IrEntryOptions;
    readonly checker: ts.TypeChecker;
    readonly compilerProgram: ts.Program;
    readonly unorderedFunctions: ReadonlySet<IrFunction>;
    readonly mixed: IrFunction[];
    readonly bakedTextures: BakedTextureCalls;
    readonly bakedReadbacks: BakedReadbacks;
}

/** Mutually recursive walker callbacks wired once on `ReachState.walk`. */
export interface ReachWalkers {
    readonly expression: (
        value: IrExpression,
        awaited?: boolean,
    ) => Reached | undefined;
    readonly follow: (
        fn: IrFunction,
        argumentNodes: readonly IrExpression[],
        args: readonly (Reached | undefined)[],
        site: ts.Node,
    ) => Reached | undefined;
    readonly reachCallbacks: (
        name: string,
        call: IrExpression,
        reached: EngineOperation,
    ) => void;
    readonly reachBag: (
        name: string,
        bag: IrExpression,
        parameter: EngineArgument & {
            kind: "predicate-bag" | "callback-bag" | "bag";
        },
    ) => void;
    readonly reachUnorderedFunction: (fn: IrFunction) => void;
    readonly boundValue: (value: IrExpression) => Reached | undefined;
    readonly runtimeValue: (
        value: IrExpression | undefined,
    ) => Reached | undefined;
    readonly valueChoices: (value: IrExpression) => (Reached | undefined)[];
    readonly chosenMesh: (value: IrExpression) => Reached | undefined;
    readonly materialArrayRestores: (
        mark: IrExpression,
        material: Reached | undefined,
    ) => IrExpression[];
}

/**
 * Shared state for a single engine-reach pass (`reachOnce`), threaded
 * explicitly across the domain reach modules (`src/ir/engine-reach-*.ts`).
 */
export class ReachState {
    readonly program: IrProgram;
    readonly facts: EngineFacts;
    readonly sourceFile: ts.SourceFile;
    readonly options: IrEntryOptions;
    readonly checker: ts.TypeChecker;
    readonly compilerProgram: ts.Program;
    readonly unorderedFunctions: ReadonlySet<IrFunction>;
    readonly mixed: IrFunction[];
    readonly bakedTextures: BakedTextureCalls;
    readonly bakedReadbacks: BakedReadbacks;
    readonly fileName: string;
    readonly features: Set<Feature>;
    readonly featureSites: Map<Feature, string>;
    readonly assets: Map<string, CompileAsset>;
    readonly assetPayloads: Map<string, string>;
    // Each spelling one per node, the same on every path the reach walks
    // it on (`walkIterations`, a function followed per call).
    readonly prepared: PathSpellings<IrExpression, PreparedSpellingEntry>;
    readonly heldResults: Map<IrExpression, EngineObjectKind | "value">;
    readonly preparedCalls: PathSpellings<IrExpression, PreparedCallEntry>;
    readonly runtimeMeshes: Map<IrExpression, number>;
    readonly storeSpellings: PathSpellings<IrExpression, StoreSpelling>;
    /** The PBR layer setters run on each material, in run order. */
    readonly materialLayers: WeakMap<Reached, Set<PbrLayerSetterName>>;
    /** The layers `installPbrTracking` wrapped on each material it tracked: those set before it. */
    readonly trackedMaterials: WeakMap<
        Reached,
        ReadonlySet<PbrLayerSetterName>
    >;
    readonly taskTextures: Map<IrExpression, TaskTexture>;
    readonly taskTargets: Map<IrExpression, TaskTarget>;
    readonly pickInputs = new Map<IrExpression, Set<string>>();
    readonly keyedStores: Map<IrExpression, readonly KeyedStore[]>;
    /** The plugin stores whose fold took a value for a read (`folded-read`), each at its fold's index. */
    readonly checkedFolds = new Map<IrExpression, number>();
    /** Whether a live pure-2D binding draws from the seeded JS generator. */
    jsRandomReached: boolean;
    /** The writes of a local only generation holds (`heldByGeneration`), which erasure drops but for the operation the run still performs. */
    readonly generationAssigns: Set<IrExpression>;
    /**
     * What every walk of a compute creation's call proves of what it is
     * passed (each path may pass other literals), which its spelling reads.
     */
    readonly computeShaderSites: Map<
        IrExpression,
        {
            readonly keys: readonly string[];
            readonly programs: ComputeProgram[];
        }
    >;
    readonly storageBufferSites: Map<
        IrExpression,
        {
            readonly kinds: Set<StorageDataKind>;
            readonly optionKeys: Set<string>;
        }
    >;
    readonly bindingSetSites: Map<
        IrExpression,
        {
            readonly shapes: Map<string, ComputeBindingResource[]>;
            readonly partial: Set<string>;
            literals: number;
        }
    >;
    readonly storageTextureSites: Map<
        IrExpression,
        { readonly keys: Set<string>; readonly samplerKeys: Set<string> }
    >;
    /** The video producers the engine stage folded, by name (`createBakedVideo`'s operand). */
    readonly bakedVideoProducers: Set<string>;
    /** Whether run order passed `initializeCsg2Async`. */
    csg2Ready: boolean;
    /** The CSG2 solids `disposeCsg2` disposed. */
    readonly disposedSolids: WeakSet<Reached>;
    engineMsaaSamples: 1 | 4 | undefined;
    engineCreation: IrEngineCreation;
    /**
     * What generation consumes whole (a node-particle build or step, the
     * Math.random seed of a bake, a block loader's function): the
     * statements holding them, the locals holding what they made and the
     * loops unrolled for them, which the reach erases once it has walked
     * the program.
     */
    readonly generated: Set<IrExpression>;
    readonly generationLocals: Set<IrLocal>;
    /**
     * The calls returning what only generation holds (`heldByGeneration`),
     * a program function's or an engine operation's: the run takes nothing
     * from them, and what else a program function does stays its own.
     */
    readonly generationResults: Set<IrExpression>;
    /** The program calls returning an object or a list with one (`holdsGeneration`). */
    readonly generationHolders: Set<IrExpression>;
    /** Whether run order passed a `Math.random` override nothing restored yet. */
    randomOverridden: boolean;
    /** The locals saving `Math.random` where nothing overrides it: the built-in generator. */
    readonly builtinRandomLocals: Set<IrLocal>;
    /**
     * The option values generation consumes whole, which no run spells (a
     * node material's block loader): the program functions only they
     * reach are absorbed (`absorbedFunctions`).
     */
    readonly consumedOptions: Set<IrExpression>;
    /** The stores each `markMaterialUboDirty` makes again first (`materialArrayRestores`). */
    readonly uboRestores: Map<IrExpression, IrExpression[]>;
    readonly restoredMarks: Set<IrExpression>;
    readonly unrolled: Set<IrStatement>;
    registered: boolean;
    /** Whether run order reached `enablePbrLightmap` (`PBR_LIGHTMAP_REFUSALS.order`). */
    pbrLightmapEnabled: boolean;
    /**
     * The `registerScene` calls a page canvas surface or GPU task timing
     * registers through the default render task.
     */
    readonly sceneRegistrations: IrExpression[];
    started: boolean;
    /**
     * What the node-particle bake's records read: a construction a callback
     * the engine calls makes (`inCallback`) may run at any frame.
     */
    readonly particleBake: {
        readonly sceneManifest: SceneManifestRecorder;
        readonly fail: typeof refuse;
        readonly isRuntimeResourceConstruction: () => boolean;
    };
    /** Whether the program creates a property animation group. */
    propertyGroups: boolean;
    /** Each registered scene's light topology, in registration order (`registerSceneTopology`). */
    readonly registeredTopologies: Array<ObjectFacts["sceneTopologyState"]>;
    /** Each registration's scenes, one per walk of its call: its topology, or none where the reach knows no scene. */
    readonly sceneRegistrationTopologies: Map<
        IrExpression,
        ObjectFacts["sceneTopologyState"][]
    >;
    /** The assignments of a local the reach followed in run order. */
    readonly followedAssigns: Set<IrExpression>;
    /** The calls that load a scene's environment. */
    readonly environmentLoads: Set<IrExpression>;
    /** The scenes a registration walked out of run order takes, undefined for one the reach does not know. */
    readonly unorderedRegistrations: Set<SceneTopology | undefined>;
    /** The scenes that have an environment, whichever way the run took. */
    readonly litScenes: Set<SceneTopology>;
    /** The calls that give a scene an environment, or an asset that may hold one; `settleLateChanges` leaves those that may come once it is registered. */
    readonly lateEnvironments: SceneChanges;
    /** The calls that give one its fog, as `lateEnvironments`. */
    readonly lateFogs: SceneChanges;
    /** The stores that change the tone mapping of one, as `lateEnvironments`. */
    readonly lateToneMappings: SceneChanges;
    /** The stores that turn a scene's tone mapping on. */
    readonly toneMappingEnables: Set<IrExpression>;
    /** The stores that select a scene's tone-mapping curve. */
    readonly toneMappingCurves: Set<IrExpression>;
    /** What each `addToScene` call adds. */
    readonly sceneAdditions: Map<IrExpression, SceneAddition>;
    /** Each `Object.assign` giving a mesh its material, and whether every walk of it knew both (`recordAssignedMaterial`). */
    readonly assignedMaterials: Map<IrExpression, boolean>;
    /**
     * How deep the reach walks code out of run order (`reachUnordered`):
     * there a record may be one of several the run makes (a mesh's
     * material in a loop's branches), which the manifest keeps together.
     */
    unorderedDepth: number;
    /** The program functions the reach walks out of run order now, innermost last (`reachUnorderedFunction`). */
    readonly walkedFunctions: IrFunction[];
    readonly sceneManifest: SceneManifestRecorder;
    /** Whether a text renderable was attached: its pipeline is settled from then on. */
    textAttached: boolean;
    /**
     * Whether an operation of the program reached a feature only an
     * application realm holds (the realm frame's own `REALM_FEATURES`
     * aside): it runs as a window application too.
     */
    operationRealm: boolean;
    realmFrame: boolean;
    readonly assetContext: ConstructorParameters<typeof AssetRegistry>[0];
    readonly assetRegistry: AssetRegistry;
    /** What the text records read of the compilation (`TextRecordContext`). */
    // A font's URL resolves against the program's public root as a glTF's
    // does: the options carry it.
    readonly textRecords: {
        readonly assetRegistry: AssetRegistry;
        readonly assetPayloads: Map<string, string>;
        readonly sceneManifest: SceneManifestRecorder;
        readonly options: IrEntryOptions & { readonly fileName: string };
    };
    readonly gltf: GltfContainerContext;
    /** The retained UI's style lowering (`UiStyleLowering`). */
    readonly uiStyles: UiStyleLowering;
    readonly values: Map<IrLocal, Reached>;
    /** The program's code the language runs where nothing calls it (`unwrittenCalls`). */
    readonly accessorReads: AccessorReads;
    /** The scenes the program creates, in run order. */
    readonly scenes: (Reached & { kind: "scene" })[];
    /** Volumetric fog builders collected during reach, finalized into manifest programs. */
    readonly volumetricFogs: VolumetricFogReachBuilder[];
    /** Scene values that reached `enableLightCookie`. */
    readonly lightCookieScenes: Set<ObjectFacts>;
    /** True when `enableLightCookie` reached an untracked scene value. */
    hasUnknownLightCookieScene: boolean;
    /** Caller argument expressions for a volumetric-fog helper walked per call site. */
    callSiteArgExprs: Map<IrLocal, IrExpression>;
    /** What `executedModuleReference` reads: the program's symbols and its file. */
    readonly moduleReferences: ExecutedModuleReferenceContext;
    pbrMaterialCalls: number;
    /**
     * Per scene, in run order: whether a visible textured environment
     * skybox loaded, and whether its rotation was set
     * (`ENVIRONMENT_ROTATION`, which each refuses where the other came
     * first).
     */
    readonly environments: Map<
        unknown,
        { textured: boolean; rotated: boolean }
    >;
    /**
     * The walks the reach is in, innermost last: run order, one of the
     * paths a repeated walk takes (a function followed per call, a loop's
     * iteration), one walk out of run order. Out of run order, what runs
     * there runs in a block (`blocks`), unless a conditional selects it.
     */
    readonly walks: {
        readonly id: number;
        readonly blocks?: ReadonlyMap<IrExpression, IrBlock>;
        readonly conditional?: ReadonlySet<IrExpression>;
    }[];
    walkCount: number;
    readonly blockIds: Map<IrBlock, number>;
    /**
     * The PBR records of materials constructed at run time (`constructAt`):
     * one runtime profile every material the creation makes shares, by
     * where their creation runs (`runsWhere`).
     */
    readonly profiledPbrMaterials: Map<number, Set<string | undefined>>;
    /** The profiled PBR materials a creation on one path made, each with where it ran. */
    readonly madeWhere: WeakMap<Reached, string | undefined>;
    /** The setters on profiled PBR materials, by setter and record: where each runs. */
    readonly profiledStamps: Map<
        string,
        { index: number; node: ts.Node; runs: Set<string | undefined> }
    >;
    /** The strings an expression may be (`stringAlternatives`), made once. */
    alternatives: ReturnType<typeof stringAlternatives> | undefined;
    urlAlternatives: ReturnType<typeof stringAlternatives> | undefined;
    /** The calls an await takes whole, found once. */
    awaited: Set<IrExpression> | undefined;
    promised: Set<IrExpression> | undefined;
    /** Whether the program calls an engine operation making a mesh of its own. */
    ownMeshes: boolean | undefined;
    /** Whether a container the program makes may hold a light (`ownContainersHoldLights`). */
    containerLights: boolean | undefined;
    /** Whether the program loads containers (`loadsContainers`). */
    loadedContainers: boolean | undefined;
    /**
     * Whether a sprite layer the program creates may have depth: its
     * options name a `depth` other than a known "none".
     */
    depth: boolean | undefined;
    /**
     * Whether the program attaches a thin-instance pool (`setThinInstances`):
     * a pool operation on a mesh only the run knows (one a runtime record
     * selects) then names a mesh owning one
     * (`recordThinInstanceColorMesh`).
     */
    pools: boolean | undefined;
    /** The scene mesh each clone out of run order records (`recordMeshClone`), by its call. */
    readonly runTimeClones: Map<IrExpression, number>;
    /** `enablePbrLocalCubemap`'s candidate count, once it ran. */
    localCubemapCandidates: number | undefined;
    /** The frame graph's transmission stores (`frameGraphTransmissionStore`), each the `getFrameGraph` call it spells as. */
    readonly transmissionStores: Map<IrExpression, IrExpression>;
    /**
     * The textures a material slot took a copy of, in run order, which a
     * later write of a UV transform property would not reach
     * (`TEXTURE_UV_REFUSALS.bound`).
     */
    readonly boundTextures: Set<Reached>;
    /**
     * The texture-object properties composition reads of a texture (the
     * lightmap's V-flip arm): its `invertY` as made or written, its `uAng`
     * as written, null where a write generation does not know replaced it
     * (`ScenePbrLightmapManifest`).
     */
    readonly textureObjectFacts: WeakMap<
        Reached,
        { invertY?: boolean; uAng?: number | null }
    >;
    /** The debug-mesh profile each `showPhysicsBody` call recorded (`recordPhysicsDebugMesh`), for its viewer's variant. */
    readonly shownBodyProfiles: Map<
        IrExpression,
        { readonly variant: string; readonly profile: number }
    >;
    readonly guardedSlotStores: Set<ts.Node>;
    /** Whether the program makes a solid or a render texture, which a run-time texture may then be. */
    otherTextures: boolean | undefined;
    /**
     * The stores run order does not walk that may run after the engine's
     * start: outside a block the reach runs in place (`runsInPlace`), as a
     * run-time callback.
     */
    readonly pastFirstBuild: Set<IrExpression>;
    /**
     * Each arc-rotate camera's construction and the scalar stores run
     * order made on it, while generation knows them all
     * (`arcRotateProgram`): what a
     * flow-map node-particle build replays. Null once a write it cannot
     * replay reached the camera.
     */
    readonly cameraPrograms: WeakMap<Reached, NodeParticleCamera | null>;
    /** The cameras a flow-map build replayed, which a later write would make stale. */
    readonly replayedCameras: WeakSet<Reached>;
    readonly flowMapBuilds: ts.Node[];
    readonly unorderedCameraWrites: ts.Node[];
    /** The stores on a native set's system, spelled at run time (`native-particle-scalar`). */
    readonly nativeParticleStores: Set<IrExpression>;
    /** What run-time stores of a native set's program read at generation only: a system, a saved generator. */
    readonly runtimeConsumed: Set<IrExpression>;
    /** The mesh id stores and light include-set stores reached, each whether in run order. */
    readonly idStores: boolean[];
    readonly includeStores: boolean[];
    /** The `processAreaLightTexture` calls no light's `emissionTexture` store takes whole. */
    readonly unstoredAreaLightImages: Set<IrExpression>;
    /** The material run order last stored on each scene mesh. */
    readonly meshMaterials: Map<number, Reached>;
    /** What scenes composed, and what may change it (`settleComposedOptions`). */
    readonly built: BuiltMaterials;
    /** The scene meshes a store out of run order gives a material, which run order then does not know. */
    readonly unorderedMeshMaterials: Set<number>;
    /** The scene meshes whose material run order read. */
    readonly readMeshMaterials: Set<number>;
    /**
     * The imported roots `setParent` moved in run order, by asset and
     * container, or every one (`undefined` in the set) where it moved a
     * scene node only the run knows: a later write through one is stale
     * (`SET_PARENT.staleRootRefusal`).
     */
    readonly reparentedRoots: Map<
        CompileAsset | undefined,
        Set<number | undefined>
    >;
    everyRootReparented: boolean;
    /** Whether the program calls `setParent` on a scene node that may be an imported root. */
    rootReparenting: boolean | undefined;
    /** What each push site pushed, on every walk that reached it. */
    readonly pushedValues: Map<IrExpression, (Reached | undefined)[]>;
    readonly pushSiteMemo: Map<IrLocal, readonly IrExpression[] | undefined>;
    /** The containers each `entities` read reached (`entitiesList`), by its node. */
    readonly entitiesOwners: Map<ts.Node, (Reached & { kind: "asset" })[]>;
    /** The `for...of` statement each loop local is the binding of. */
    forOfLoops: Map<IrLocal, IrStatement & { kind: "for-of" }> | undefined;
    /** The `for...of` locals run order walks once, on one path (`statement`). */
    readonly definiteLoops: Set<IrLocal>;
    readonly fieldMapMemo: Map<
        ts.Symbol,
        Map<string, readonly IrExpression[] | undefined>
    >;
    /** Shader program variant names reached at each material expression (for view side tables). */
    readonly materialExprVariants: Map<IrExpression, Set<string>>;
    /** Derived `ShaderMaterial` view dispatch tables populated by `lowerShaderMaterialViews`. */
    readonly shaderViewDerivations: Map<IrFunction, ShaderViewDerivation>;
    readonly heldViewDefinitions: Set<IrExpression>;
    /** What each set site stored, under the key generation knew, on every walk that reached it. */
    readonly mapSetValues: Map<
        IrExpression,
        {
            readonly key: GenerationValue | typeof UNKNOWN_AT_GENERATION;
            readonly value: Reached | undefined;
        }[]
    >;
    readonly mapSiteMemo: Map<IrLocal, readonly IrExpression[] | undefined>;
    /** The `entities` reads an engine-typed use holds (`followedEntitiesRead`). */
    heldEntities: Set<IrExpression> | undefined;
    /** The reactions the operand of the await being walked registered, run when it has (`then`). */
    reactions: (() => void)[] | undefined;
    walkedIterations: number;
    /** How many enclosing walks repeat what is walked now: a counted loop's iterations, a function followed per call. */
    severalPaths: number;
    /** The targets of the program's stores (`lengthKept`). */
    storeTargets: Set<object> | undefined;
    materialArrays: boolean | undefined;
    stored: Set<IrLocal> | undefined;
    /** What `recordDeterministicRandomArrow` reads of the program. */
    readonly randomContext: {
        readonly libraryGlobal: (
            expression: ts.Expression,
        ) => string | undefined;
        readonly sceneManifest: SceneManifestRecorder;
        readonly fail: typeof refuse;
    };
    /**
     * The fields of each record the reach made (`filledRecord`), which a
     * store at a key generation knows sets in run order (`recordEntry`),
     * the names a store in a `try` may have left unset, and whether a
     * store at a key generation does not know left its names open.
     */
    readonly recordEntries: WeakMap<
        ReadonlyMap<string, Reached | undefined>,
        {
            readonly fields: Map<string, Reached | undefined>;
            readonly unset: Set<string>;
            open: boolean;
        }
    >;
    /** How many `try` blocks with a handler run order is in. */
    handledTries: number;
    /** The `if` statements a test only the reach settles decides (`madeTruthiness`), by the branch taken. */
    readonly reachSettledTests: Map<IrStatement, boolean>;
    /** The branches the paths the reach walks take at each `if` they settle; both where it is walked out of run order. */
    readonly testOutcomes: Map<IrStatement, Set<boolean>>;
    /** The `return`s of the function run order is in that only the run knows it reaches, and what they return. */
    openReturns: { at: IrStatement; returned: Reached | undefined }[];
    /** Each set's registration calls the reach recorded (`recordParticleRegistration`). */
    readonly particleRegistrations: Map<number, IrExpression[]>;
    readonly followed: Set<IrFunction>;
    readonly following: Set<IrFunction>;
    /** The worker module's message listener the reach follows, if any. */
    workerListener: IrFunction | undefined;
    /** Whether the reach walks that listener's own body (`statement`'s dispatch). */
    workerDispatch: boolean;
    /** The calls of program functions the reach followed in run order. */
    readonly followedCalls: Set<IrExpression>;
    readonly running: Set<IrFunction>;
    readonly engineFunctions: EngineFunctions;
    /**
     * Where the reach does not walk run order once (a loop, a run-time
     * branch, a callback, an operand; a function the program does not call
     * exactly once in run order), the engine operations run at a time and
     * a count generation does not know: each reached once by its call
     * (`atRunTime`), with the program functions they run through, an
     * operation the engine operations lack refused first, by its name.
     */
    readonly unordered: Set<IrFunction>;
    readonly callbacks: Set<IrFunction>;
    /** The arguments each call site out of run order passes a program function, which binds its parameters. */
    readonly bindings: Map<IrFunction, (Reached | undefined)[][]>;
    /** The functions whose `runtimeReturn` is being answered, which answer none inside it. */
    readonly returning: Set<IrFunction>;
    /**
     * What each engine operation reached, by its call: walked once in run
     * order, which a read out of it sees, or out of it (`constructAt`).
     */
    readonly atRunTime: Map<IrExpression, Reached | undefined>;
    /**
     * The fields of the one instance of each program class whose
     * constructor run order followed (`new` at its one site), as it
     * stores them; a class followed again holds no one instance.
     */
    readonly instances: Map<IrClass, Map<string, Reached | undefined>>;
    readonly severalInstances: Set<IrClass>;
    /** The classes whose constructor run order follows now, innermost last. */
    readonly constructing: IrClass[];
    /** Each `this` of a class's method or constructor, by that class. */
    readonly thisOwners: Map<IrExpression, IrClass>;
    /** The reassigned locals whose writes `writtenValue` joins now: a write reading one again adds nothing. */
    readonly joiningLocals: Set<IrLocal>;
    /**
     * The blocks the reach walks out of run order where they stand in it (a
     * loop or a branch run order reaches): what runs in them directly, not
     * in a function they call or create, runs there, before what follows
     * (`runsInPlace`).
     */
    readonly inPlaceBlocks: IrBlock[];
    /** Calls nested in loops, regardless of which branch is being reached. */
    loopedCalls: Set<IrExpression> | undefined;
    /** Functions containing reads of each local, in program order. */
    localReaders: Map<IrLocal, IrFunction[]> | undefined;
    // The features the library operations the program calls need, and
    // each program function's callers.
    readonly callers: Map<IrFunction, IrFunction[]>;
    readonly callSites: Map<IrFunction, IrExpression[]>;
    /** The calls whose results nothing reads: a statement's, or its await's. */
    readonly discardedCalls: Set<IrExpression>;
    readonly referenced: Set<IrFunction>;
    /**
     * A function a local is declared with, called only through it
     * (`localCalledFunctions`), or a parameter's field method only
     * (`passedFieldCalledFunctions`): its calls are all direct.
     */
    readonly calledDirectly: Set<IrFunction>;
    /** The stores to a glTF group's field (`gltfGroupFieldStore`). */
    readonly groupFieldStores: (IrExpression & { kind: "assign" })[];
    /** The calls and stores that may change a scene node's `children` list (`childrenMutation`), and the locals holding one. */
    readonly childrenWrites: IrExpression[];
    readonly childrenAliases: Map<IrLocal, IrExpression>;
    /** The locals a property of which the program reads or writes, found once. */
    propertyReads: Set<IrLocal> | undefined;
    /**
     * Each library operation's call, construction or read, by its function:
     * its row's features are reached where a run reaches the function, not
     * in one only generation runs (`absorbedFunctions`).
     */
    readonly intrinsicDemands: {
        readonly fn: IrFunction;
        readonly expression: IrExpression;
        readonly name: string | undefined;
    }[];
    /** Dynamic fetch tables share URL resolution only within this reach. */
    readonly mirrorPublicDirUrls: ReturnType<typeof createPublicMirror>;
    readonly fetchCandidates = new Map<string, PackagedFetchCandidate>();
    /** The files each packaged fetch may serve, by its call. */
    readonly fetchedFiles: Map<IrExpression, readonly string[]>;
    // Each parameter typed as any scene node that every call passes one
    // kind of node (`sceneNodeKinds`).
    readonly nodeParameterKinds: Map<IrLocal, "mesh" | "transform-node">;
    // Each parameter of an object type naming no engine object, a property
    // of which the program reads, that every call passes one kind of engine
    // object (`passedKnown`): emission reads it as that object. Passed
    // another engine object it refuses, as emission spells an engine
    // object's properties by its type. One typed `unknown` or `any` reads
    // through the guards that narrow it.
    readonly passedHandleParameters: Map<
        IrLocal,
        NonNullable<ReturnType<typeof engineHandleKind>>
    >;
    readonly walk: ReachWalkers;

    constructor(
        inputs: ReachInputs,
        createWalkers: (state: ReachState) => ReachWalkers,
    ) {
        this.program = inputs.program;
        this.facts = inputs.facts;
        this.sourceFile = inputs.sourceFile;
        this.options = inputs.options;
        this.mirrorPublicDirUrls = createPublicMirror(this.options);
        this.checker = inputs.checker;
        this.compilerProgram = inputs.compilerProgram;
        this.unorderedFunctions = inputs.unorderedFunctions;
        this.mixed = inputs.mixed;
        this.bakedTextures = inputs.bakedTextures;
        this.bakedReadbacks = inputs.bakedReadbacks;
        this.fileName = this.options.fileName;
        this.features = new Set<Feature>(["core"]);
        this.featureSites = new Map<Feature, string>();
        this.assets = new Map<string, CompileAsset>();
        this.assetPayloads = new Map<string, string>();
        this.prepared = new PathSpellings<IrExpression, PreparedSpellingEntry>(
            (each) => each.node,
            (recorded, value) =>
                typeof recorded === "string" || typeof value === "string"
                    ? recorded === value
                    : samePreparedKey(recorded.key, value.key),
        );
        this.heldResults = new Map<IrExpression, EngineObjectKind | "value">();
        this.preparedCalls = new PathSpellings<IrExpression, PreparedCallEntry>(
            (each) => each.node,
            (recorded, value) => samePreparedKey(recorded.key, value.key),
        );
        this.runtimeMeshes = new Map<IrExpression, number>();
        this.storeSpellings = new PathSpellings<IrExpression, StoreSpelling>(
            (each) => each.node,
            (recorded, value) =>
                JSON.stringify(recorded) === JSON.stringify(value),
        );
        this.materialLayers = new WeakMap<Reached, Set<PbrLayerSetterName>>();
        this.trackedMaterials = new WeakMap<
            Reached,
            ReadonlySet<PbrLayerSetterName>
        >();
        this.taskTextures = new Map<IrExpression, TaskTexture>();
        this.taskTargets = new Map<IrExpression, TaskTarget>();
        this.keyedStores = new Map<IrExpression, readonly KeyedStore[]>();
        this.jsRandomReached = false;
        this.generationAssigns = new Set<IrExpression>();
        this.computeShaderSites = new Map<
            IrExpression,
            {
                readonly keys: readonly string[];
                readonly programs: ComputeProgram[];
            }
        >();
        this.storageBufferSites = new Map<
            IrExpression,
            {
                readonly kinds: Set<StorageDataKind>;
                readonly optionKeys: Set<string>;
            }
        >();
        this.bindingSetSites = new Map<
            IrExpression,
            {
                readonly shapes: Map<string, ComputeBindingResource[]>;
                readonly partial: Set<string>;
                literals: number;
            }
        >();
        this.storageTextureSites = new Map<
            IrExpression,
            { readonly keys: Set<string>; readonly samplerKeys: Set<string> }
        >();
        this.bakedVideoProducers = new Set<string>();
        this.csg2Ready = false;
        this.disposedSolids = new WeakSet<Reached>();
        this.engineMsaaSamples = undefined;
        this.engineCreation = {};
        this.generated = new Set<IrExpression>();
        this.generationLocals = new Set<IrLocal>();
        this.generationResults = new Set<IrExpression>();
        this.generationHolders = new Set<IrExpression>();
        this.randomOverridden = false;
        this.builtinRandomLocals = new Set<IrLocal>();
        this.consumedOptions = new Set<IrExpression>();
        this.uboRestores = new Map<IrExpression, IrExpression[]>();
        this.restoredMarks = new Set<IrExpression>();
        this.unrolled = new Set<IrStatement>();
        this.registered = false;
        this.pbrLightmapEnabled = false;
        this.sceneRegistrations = [];
        this.started = false;
        this.propertyGroups = false;
        this.registeredTopologies = [];
        this.sceneRegistrationTopologies = new Map();
        this.followedAssigns = new Set();
        this.environmentLoads = new Set();
        this.unorderedRegistrations = new Set();
        this.litScenes = new Set();
        this.lateEnvironments = new Map();
        this.lateFogs = new Map();
        this.lateToneMappings = new Map();
        this.toneMappingEnables = new Set();
        this.toneMappingCurves = new Set();
        this.sceneAdditions = new Map();
        this.assignedMaterials = new Map();
        this.unorderedDepth = 0;
        this.walkedFunctions = [];
        this.sceneManifest = new SceneManifestRecorder({
            fail: refuse,
            failAtFile: (message) => refuse(this.sourceFile, message),
            refuseLoweredSite: refuse,
            hasFeature: (feature) => this.features.has(feature),
            hasRegisteredScene: () => this.registered,
            isInRuntimeControlFlow: () => this.unorderedDepth > 0,
            sourceFile: this.sourceFile,
            admissions: { temporalRegisteredScenes: this.registeredTopologies },
            assets: this.assets,
            engineLifecycle: { engineHasStarted: () => this.started },
        });
        this.particleBake = {
            sceneManifest: this.sceneManifest,
            fail: refuse,
            isRuntimeResourceConstruction: () => inCallback(this),
        };
        this.textAttached = false;
        this.operationRealm = false;
        this.realmFrame = false;
        this.assetContext = {
            assets: this.assets,
            assetOutputs: new Map<string, CompileAsset>(),
            assetPayloads: this.assetPayloads,
            cppString: stringLiteral,
            fail: refuse,
            options: this.options,
            hasFeature: (feature: Feature) => this.features.has(feature),
            isInRuntimeControlFlow: () => this.unorderedDepth > 0,
            reachFeature: (
                feature: Feature,
                site: ts.Node | string | undefined,
            ) =>
                reachFeature(
                    this,
                    feature,
                    typeof site === "object" ? site : this.sourceFile,
                ),
            sceneManifest: this.sceneManifest,
            features: this.features,
        };
        this.assetRegistry = new AssetRegistry(this.assetContext);
        this.textRecords = {
            assetRegistry: this.assetRegistry,
            assetPayloads: this.assetPayloads,
            sceneManifest: this.sceneManifest,
            options: { ...this.options, fileName: this.fileName },
        };
        this.gltf = {
            assetRegistry: this.assetRegistry,
            assetPayloads: this.assetPayloads,
            options: this.options,
            fail: refuse,
            reachFeature: (feature, site) => reachFeature(this, feature, site),
        };
        this.uiStyles = new UiStyleLowering({
            assetRegistry: this.assetRegistry,
            // A refusal of the host page's markup is the entry's.
            attributeRefusalsTo: (_site, materialize) => materialize(),
            cppString: stringLiteral,
            fail: refuse,
            failAtFile: (message) => refuse(this.sourceFile, message),
            options: this.options.hostPage
                ? { hostPage: this.options.hostPage }
                : {},
            reachFeature: (feature, site) =>
                reachFeature(
                    this,
                    feature,
                    typeof site === "object" ? site : this.sourceFile,
                ),
            sourceFile: this.sourceFile,
        });
        this.values = new Map<IrLocal, Reached>();
        this.accessorReads = unwrittenCalls(this.program);
        this.scenes = [];
        this.volumetricFogs = [];
        this.lightCookieScenes = new Set();
        this.hasUnknownLightCookieScene = false;
        this.callSiteArgExprs = new Map<IrLocal, IrExpression>();
        this.moduleReferences = {
            symbols: new CompilerSymbols(this.checker),
            options: this.options,
            unwrap: (expression) => unwrapExpression(expression),
            fail: refuse,
        };
        this.pbrMaterialCalls = 0;
        this.environments = new Map<
            unknown,
            { textured: boolean; rotated: boolean }
        >();
        this.walks = [{ id: 0 }];
        this.walkCount = 0;
        this.blockIds = new Map<IrBlock, number>();
        this.profiledPbrMaterials = new Map<number, Set<string | undefined>>();
        this.madeWhere = new WeakMap<Reached, string | undefined>();
        this.profiledStamps = new Map<
            string,
            { index: number; node: ts.Node; runs: Set<string | undefined> }
        >();
        this.alternatives = undefined;
        this.urlAlternatives = undefined;
        this.awaited = undefined;
        this.promised = undefined;
        this.ownMeshes = undefined;
        this.containerLights = undefined;
        this.loadedContainers = undefined;
        this.depth = undefined;
        this.pools = undefined;
        this.runTimeClones = new Map<IrExpression, number>();
        this.localCubemapCandidates = undefined;
        this.transmissionStores = new Map<IrExpression, IrExpression>();
        this.boundTextures = new Set<Reached>();
        this.textureObjectFacts = new WeakMap<
            Reached,
            { invertY?: boolean; uAng?: number | null }
        >();
        this.shownBodyProfiles = new Map<
            IrExpression,
            { readonly variant: string; readonly profile: number }
        >();
        this.guardedSlotStores = presenceGuardedSlotStores(this.program);
        this.otherTextures = undefined;
        this.pastFirstBuild = new Set<IrExpression>();
        this.cameraPrograms = new WeakMap<Reached, NodeParticleCamera | null>();
        this.replayedCameras = new WeakSet<Reached>();
        this.flowMapBuilds = [];
        this.unorderedCameraWrites = [];
        this.nativeParticleStores = new Set<IrExpression>();
        this.runtimeConsumed = new Set<IrExpression>();
        this.idStores = [];
        this.includeStores = [];
        this.unstoredAreaLightImages = new Set<IrExpression>();
        this.meshMaterials = new Map<number, Reached>();
        this.built = newBuiltMaterials();
        this.unorderedMeshMaterials = new Set<number>();
        this.readMeshMaterials = new Set<number>();
        this.reparentedRoots = new Map<
            CompileAsset | undefined,
            Set<number | undefined>
        >();
        this.everyRootReparented = false;
        this.rootReparenting = undefined;
        this.pushedValues = new Map<IrExpression, (Reached | undefined)[]>();
        this.pushSiteMemo = new Map<
            IrLocal,
            readonly IrExpression[] | undefined
        >();
        this.entitiesOwners = new Map<
            ts.Node,
            (Reached & { kind: "asset" })[]
        >();
        this.forOfLoops = undefined;
        this.definiteLoops = new Set<IrLocal>();
        this.fieldMapMemo = new Map<
            ts.Symbol,
            Map<string, readonly IrExpression[] | undefined>
        >();
        this.materialExprVariants = new Map<IrExpression, Set<string>>();
        this.shaderViewDerivations = new Map<
            IrFunction,
            ShaderViewDerivation
        >();
        this.heldViewDefinitions = new Set<IrExpression>();
        this.mapSetValues = new Map<
            IrExpression,
            {
                readonly key: GenerationValue | typeof UNKNOWN_AT_GENERATION;
                readonly value: Reached | undefined;
            }[]
        >();
        this.mapSiteMemo = new Map<
            IrLocal,
            readonly IrExpression[] | undefined
        >();
        this.heldEntities = undefined;
        this.reactions = undefined;
        this.walkedIterations = 0;
        this.severalPaths = 0;
        this.storeTargets = undefined;
        this.materialArrays = undefined;
        this.stored = undefined;
        this.randomContext = {
            libraryGlobal: (expression: ts.Expression) =>
                libraryGlobal(this.checker, expression),
            sceneManifest: this.sceneManifest,
            fail: refuse,
        };
        this.recordEntries = new WeakMap<
            ReadonlyMap<string, Reached | undefined>,
            {
                readonly fields: Map<string, Reached | undefined>;
                readonly unset: Set<string>;
                open: boolean;
            }
        >();
        this.handledTries = 0;
        this.reachSettledTests = new Map<IrStatement, boolean>();
        this.testOutcomes = new Map<IrStatement, Set<boolean>>();
        this.openReturns = [];
        this.particleRegistrations = new Map<number, IrExpression[]>();
        this.followed = new Set<IrFunction>();
        this.following = new Set<IrFunction>();
        this.workerListener = undefined;
        this.workerDispatch = false;
        this.followedCalls = new Set<IrExpression>();
        this.running = functionsRunningEngine(this.program);
        this.engineFunctions = {
            running: this.running,
            pending: new Map(
                [...this.running].flatMap((fn) => {
                    const pending = fn.async
                        ? unsettledAwait(fn, this.checker)
                        : undefined;
                    return pending ? [[fn, pending] as const] : [];
                }),
            ),
        };
        this.unordered = new Set<IrFunction>();
        this.callbacks = new Set<IrFunction>();
        this.bindings = new Map<IrFunction, (Reached | undefined)[][]>();
        this.returning = new Set<IrFunction>();
        this.atRunTime = new Map<IrExpression, Reached | undefined>();
        this.instances = new Map<IrClass, Map<string, Reached | undefined>>();
        this.severalInstances = new Set<IrClass>();
        this.constructing = [];
        this.thisOwners = new Map<IrExpression, IrClass>();
        this.joiningLocals = new Set<IrLocal>();
        this.inPlaceBlocks = [];
        this.callers = new Map<IrFunction, IrFunction[]>();
        this.callSites = new Map<IrFunction, IrExpression[]>();
        this.discardedCalls = new Set<IrExpression>();
        this.referenced = new Set<IrFunction>();
        this.calledDirectly = new Set<IrFunction>();
        this.groupFieldStores = [];
        this.childrenWrites = [];
        this.childrenAliases = new Map<IrLocal, IrExpression>();
        this.propertyReads = undefined;
        this.intrinsicDemands = [];
        this.fetchedFiles = new Map<IrExpression, readonly string[]>();
        this.nodeParameterKinds = new Map<IrLocal, "mesh" | "transform-node">();
        this.passedHandleParameters = new Map<
            IrLocal,
            NonNullable<ReturnType<typeof engineHandleKind>>
        >();
        this.walk = createWalkers(this);
    }
}

/**
 * Whether a value is one only generation holds (a parsed graph, a set a
 * bake built, a CSG2 solid, a pure-2D binding and its bridges): a local
 * holding it, declared with it, written with it or a parameter passed it,
 * is generation's alone (`generationLocals`).
 */
export function heldByGeneration(reached: Reached | undefined): boolean {
    return (
        reached?.kind === "particle-graph" ||
        reached?.kind === "particle-set" ||
        reached?.kind === "particle-system" ||
        reached?.kind === "particle-buffer" ||
        reached?.kind === "animation-clip" ||
        reached?.kind === "text-font" ||
        reached?.kind === "node-block-loader" ||
        reached?.kind === "csg-solid" ||
        reached?.kind === "csg2-solid" ||
        reached?.kind === "particle-2d-binding" ||
        reached?.kind === "particle-2d-bridge"
    );
}

/** Whether a reached value is one only generation holds, or a record or a list with one. */
export function holdsGeneration(reached: Reached | undefined): boolean {
    return reached?.kind === "record"
        ? [...reached.fields.values()].some(holdsGeneration)
        : reached?.kind === "tuple"
          ? reached.values.some(holdsGeneration)
          : heldByGeneration(reached);
}

/**
 * Binds a parameter to what its argument reached, one only generation holds
 * then its local's alone too.
 */
export function bindParameter(
    state: ReachState,
    local: IrLocal,
    reached: Reached | undefined,
): void {
    if (reached) state.values.set(local, reached);
    else state.values.delete(local);
    if (heldByGeneration(reached)) state.generationLocals.add(local);
}

/** What a call returned; one only generation holds is no result of the run's (`generationResults`). */
export function returnedBy(
    state: ReachState,
    call: IrExpression,
    reached: Reached | undefined,
): Reached | undefined {
    if (heldByGeneration(reached)) state.generationResults.add(call);
    else if (holdsGeneration(reached)) state.generationHolders.add(call);
    return reached;
}

/**
 * A compute creation's spelling, recorded at its call's first walk: it
 * reads what every walk adds to its site, so each path spells the same.
 */
export function preparedOnce(
    state: ReachState,
    call: IrExpression,
    entry: PreparedCallEntry,
): void {
    if (!state.preparedCalls.has(call)) state.preparedCalls.set(call, entry);
}

/** Whether an identifier holds a scene, by its type (a lightmap walk's `scene.meshes`). */
export function holdsScene(
    state: ReachState,
    identifier: ts.Identifier,
): boolean {
    return (
        engineHandleKind(state.checker.getTypeAtLocation(identifier)) ===
        "scene"
    );
}

/** The scene value a reached operand is; undefined for another. */
export function sceneValue(
    scene: Reached | undefined,
): ObjectFacts | undefined {
    return scene?.kind === "scene" ? scene.value : undefined;
}

/**
 * Whether the reach walks a callback the engine calls (`callbacks`) or
 * a function one calls, directly or through others (`callers`).
 */
function inCallback(state: ReachState): boolean {
    const seen = new Set<IrFunction>();
    const pending = [...state.walkedFunctions];
    for (let fn = pending.pop(); fn; fn = pending.pop()) {
        if (state.callbacks.has(fn)) return true;
        if (seen.has(fn)) continue;
        seen.add(fn);
        pending.push(...(state.callers.get(fn) ?? []));
    }
    return false;
}

export function reachFeature(
    state: ReachState,
    feature: Feature,
    site?: ts.Node,
): void {
    if (!state.realmFrame && featureRequiresApplicationRealm(feature))
        state.operationRealm = true;
    if (
        feature === "environment:ibl" &&
        (state.severalPaths > 0 || state.options.runtimeLocationSearch === true)
    ) {
        state.sceneManifest.recordOptionalEnvironment();
    }
    reachFeatureIn(
        { features: state.features, featureSites: state.featureSites },
        {
            realm: state.facts.realm,
            entry: state.sourceFile,
            entryName: state.fileName,
            fail: (node, message) =>
                refuse(node ?? site ?? state.sourceFile, message),
        },
        feature,
        site,
    );
}

/** Records that `call` registers `scene`. */
export function registerReachedScene(
    state: ReachState,
    call: IrExpression,
    scene: Reached | undefined,
): void {
    const value = sceneValue(scene);
    registerSceneTopology(state.registeredTopologies, value);
    const topologies = state.sceneRegistrationTopologies.get(call);
    if (topologies) topologies.push(value?.sceneTopologyState);
    else
        state.sceneRegistrationTopologies.set(call, [
            value?.sceneTopologyState,
        ]);
    if (state.unorderedDepth > 0)
        state.unorderedRegistrations.add(value?.sceneTopologyState);
}

/** Records that `call` loads the environment of `scene`. */
export function loadReachedEnvironment(
    state: ReachState,
    call: IrExpression,
    scene: Reached | undefined,
): void {
    state.environmentLoads.add(call);
    noteEnvironment(state, call, scene);
    state.sceneManifest.recordSceneEnvironment(sceneValue(scene));
}

/** Notes that `call` may give `scene` an environment (`noteSceneChange`). */
export function noteEnvironment(
    state: ReachState,
    call: IrExpression,
    scene: Reached | undefined,
): void {
    noteSceneChange(state, state.lateEnvironments, call, scene);
    const topology = sceneValue(scene)?.sceneTopologyState;
    // An asset may hold none.
    if (topology && state.environmentLoads.has(call) && onEveryPath(state))
        state.litScenes.add(topology);
}

/** Whether the run always comes where the walk is, whatever it knows then. */
export function onEveryPath(state: ReachState): boolean {
    return state.unorderedDepth === 0 && state.severalPaths === 0;
}

/**
 * Notes in `changes` that `site` changes what `scene` composes with. Run
 * order tells whether it comes before the registrations it walks, once every
 * other is known (`settleLateChanges`); whether it does so far.
 */
export function noteSceneChange(
    state: ReachState,
    changes: SceneChanges,
    site: IrExpression,
    scene: Reached | undefined,
): boolean {
    const topology = sceneValue(scene)?.sceneTopologyState;
    const ordered =
        state.unorderedDepth === 0 &&
        !mayHoldScene(state.registeredTopologies, topology);
    const change = changes.get(site) ?? {
        scenes: new Set(),
        unlit: new Set(),
        ordered: true,
    };
    changes.set(site, change);
    change.scenes.add(topology);
    if (!topology || !state.litScenes.has(topology)) change.unlit.add(topology);
    change.ordered &&= ordered;
    return ordered;
}

/** Whether `scene` may be one of `scenes`, undefined standing for any. */
export function mayHoldScene(
    scenes: Iterable<SceneTopology | undefined>,
    scene: SceneTopology | undefined,
): boolean {
    for (const each of scenes)
        if (!each || !scene || each === scene) return true;
    return false;
}

/**
 * Records that `call` gives `scene` a fog. One that may first come once the
 * scene is registered finds groups built without its WGSL.
 */
export function fogReachedScene(
    state: ReachState,
    call: IrExpression,
    scene: Reached | undefined,
): void {
    const topology = sceneValue(scene)?.sceneTopologyState;
    if (topology?.fogged) return;
    if (
        noteSceneChange(state, state.lateFogs, call, scene) &&
        topology &&
        onEveryPath(state)
    )
        writable(topology).fogged = true;
}

/** A scene the program creates (`createSceneContext`, `createOverlayScene`). */
export function newScene(state: ReachState, surface = false): Reached {
    const scene: Reached & { kind: "scene" } = {
        kind: "scene",
        value: {
            sceneTopologyState: { lights: [] },
        },
        ...(surface ? { surface: true as const } : {}),
    };
    state.scenes.push(scene);
    return scene;
}

/** The module export a zero-argument call of a scene module names, which generation runs. */
export function executedModule(state: ReachState, call: IrExpression) {
    return ts.isCallExpression(call.node)
        ? executedModuleReference(state.moduleReferences, call.node.expression)
        : undefined;
}

/**
 * A render attachment's `samples`, 1 where it names none: the engine's
 * own (`engine.msaaSamples`) or a count of 1 or 4 generation knows.
 */
export function knownSampleCount(
    state: ReachState,
    value: IrExpression | undefined,
    site: ts.Node,
): 1 | 4 {
    if (value) {
        const read = unview(value);
        if (
            read.kind === "property" &&
            read.name === ENGINE_MEMBER_DISPATCH.msaaSamples &&
            !state.storeSpellings.has(read)
        )
            recordEngineMsaaSamples(
                state,
                state.walk.runtimeValue(read.object),
                read,
            );
        const direct = state.storeSpellings.get(read);
        if (direct?.kind === STORE_SPELLING_KIND.engineMsaaSamples)
            return direct.samples;
        if (read.kind === "local" && !read.local.reassigned) {
            const init = localInitializer(read.local);
            const initSpelling = init && state.storeSpellings.get(unview(init));
            if (initSpelling?.kind === STORE_SPELLING_KIND.engineMsaaSamples)
                return initSpelling.samples;
        }
    }
    const count = value ? generationValue(value) : 1;
    return count === 1 || count === 4
        ? count
        : refuse(
              value?.node ?? site,
              "A render attachment's sample count is 1 or 4 generation knows here.",
          );
}

/** Runs `run` as a walk of its own; out of run order, over `unordered`. */
export function inWalk<T>(
    state: ReachState,
    run: () => T,
    unordered?: IrBlock,
): T {
    const blocks = new Map<IrExpression, IrBlock>();
    const conditional = new Set<IrExpression>();
    const mark = (expression: IrExpression): void =>
        walker((each) => {
            conditional.add(each);
        }).expression(expression);
    // Each expression in the innermost block it runs directly in.
    const visit = (block: IrBlock): void => {
        if (!state.blockIds.has(block))
            state.blockIds.set(block, state.blockIds.size);
        for (const statement of block.statements) {
            walker((expression) => {
                blocks.set(expression, block);
                if (expression.kind === "conditional") {
                    mark(expression.then);
                    mark(expression.otherwise);
                } else if (expression.kind === "logical")
                    mark(expression.right);
            }).block({ statements: [statement] });
            for (const nested of nestedBlocks(statement)) visit(nested);
        }
    };
    if (unordered) visit(unordered);
    state.walks.push({
        id: ++state.walkCount,
        ...(unordered ? { blocks, conditional } : {}),
    });
    try {
        return run();
    } finally {
        state.walks.pop();
    }
}

/** Where an expression runs: its walk, and out of run order its block; undefined under a conditional. */
export function runsWhere(
    state: ReachState,
    expression: IrExpression,
): string | undefined {
    const walk = state.walks.at(-1)!;
    if (walk.conditional?.has(expression)) return undefined;
    const block = walk.blocks?.get(expression);
    return `${walk.id}:${block ? state.blockIds.get(block) : ""}`;
}

/** A tuple's `count` lanes, when generation knows them all. */
export function knownLanes(
    value: IrExpression,
    count: 2 | 3,
): Color3Lanes | Vec2Lanes | undefined {
    const lanes = numberLanes(generationValue(value), count);
    if (!lanes) return undefined;
    const [first = 0, second = 0, third = 0] = lanes;
    return count === 3 ? [first, second, third] : [first, second];
}

/** A linear-RGB tuple's lanes, when generation knows all three. */
export function knownColor3(value: IrExpression): Color3Lanes | undefined {
    const lanes = numberLanes(generationValue(value), 3);
    return lanes && [lanes[0]!, lanes[1]!, lanes[2]!];
}

/** The argument at `index` of an engine call, when it is passed. */
export function argument(
    call: IrExpression,
    index: number,
): IrExpression | undefined {
    return call.kind === "call" ? call.arguments[index]?.value : undefined;
}

/** The member of the pinned `enumName` an argument names, by name or by the value generation knows. */
export function pinnedEnumArgument(
    state: ReachState,
    value: IrExpression,
    enumName: string,
): string | undefined {
    const known = generationValue(value);
    const member = ts.isExpression(value.node)
        ? pinnedEnumMemberNamed(
              state.moduleReferences.symbols,
              value.node,
              enumName,
              typeof known === "number" ? known : undefined,
          )
        : undefined;
    // A read of a literal the path holds (`entry.type` of a list's
    // element): the member its field names (`literalRead`).
    const read = member === undefined ? literalRead(value) : undefined;
    return member ?? (read && pinnedEnumArgument(state, read, enumName));
}

/** Whether the program calls an engine operation `is` accepts. */
function callsOperation(
    state: ReachState,
    is: (operation: EngineOperation) => boolean,
): boolean {
    return state.program.functions.some((fn) => {
        let calls = false;
        walkFunction(fn, (each) => {
            const called = engineOperation(engineCallName(each) ?? "");
            if (called && is(called)) calls = true;
        });
        return calls;
    });
}

export function makesOwnMeshes(state: ReachState): boolean {
    return (state.ownMeshes ??= callsOperation(
        state,
        ({ sceneMesh, result }) => sceneMesh !== undefined || result === "mesh",
    ));
}

/**
 * Whether a container the program makes (`ownContainers`) may hold a light:
 * the program makes lights of its own, and a container's entities are not
 * all nodes its literal lists, or change.
 */
export function ownContainersHoldLights(state: ReachState): boolean {
    return (state.containerLights ??=
        callsOperation(state, ({ lightKind }) => lightKind !== undefined) &&
        (!unchangedField(state.program, "entities") ||
            ownContainers(state.program).some(
                (container) => !listsNodes(container),
            )));
}

/** Whether a container is a literal listing its entities, none of them a light. */
function listsNodes(container: IrExpression): boolean {
    const literal = unview(container);
    if (literal.kind !== "object") return false;
    const entities = literal.layout.fields.findIndex(
        ({ name }) => name === "entities",
    );
    const list = literal.fields[entities] && unview(literal.fields[entities]);
    return (
        list?.kind === "array" &&
        list.elements.every(
            ({ value, spread }) =>
                !spread &&
                unionMembers(value.type).every((member) =>
                    isSceneNodeHandle(engineHandleKind(member)),
                ),
        )
    );
}

/** Whether the program loads containers. */
export function loadsContainers(state: ReachState): boolean {
    return (state.loadedContainers ??= callsOperation(
        state,
        ({ result }) => result === "asset",
    ));
}

/**
 * What run order bound to a field of an object literal, where nothing
 * writes the field (`unwrittenField`); an array literal there only while
 * every read of the field leaves it as it is (`unchangedField`), as
 * `bound` keeps one a local holds.
 */
export function recordField(
    state: ReachState,
    owner: Reached & { kind: "record" },
    name: string,
): Reached | undefined {
    if (!unwrittenField(state.program, name)) return undefined;
    const value = owner.fields.get(name);
    return value?.kind === "tuple" && !unchangedField(state.program, name)
        ? undefined
        : value;
}

/** A scene mesh's material as run order stored it, unless a store out of run order gives it one. */
export function meshMaterial(
    state: ReachState,
    mesh: number,
): Reached | undefined {
    if (state.unorderedMeshMaterials.has(mesh)) return undefined;
    state.readMeshMaterials.add(mesh);
    return state.meshMaterials.get(mesh);
}

/**
 * What run order bound to a local: an array literal's elements only
 * while every read leaves them as they are (`unchangedLocal`).
 */
export function bound(state: ReachState, local: IrLocal): Reached | undefined {
    const reached = state.values.get(local);
    return reached?.kind === "tuple" && !unchangedLocal(local)
        ? undefined
        : reached;
}

/** Whether a jump (`break`, `continue`, `return`) may leave a loop body's iteration early. */
export function leavesEarly(body: IrBlock): boolean {
    let jumps = false;
    walker(
        () => undefined,
        (statement) => {
            if (
                statement.kind === "break" ||
                statement.kind === "continue" ||
                statement.kind === "return"
            )
                jumps = true;
        },
    ).block(body);
    return jumps;
}

/**
 * Whether a material field takes an array the program may still hold:
 * a store of an array-like value, or `setPbrEmissive`'s colour, that
 * is not a fresh array literal. The pin keeps the array, so a write to
 * it shows at `markMaterialUboDirty`.
 */
export function materialArraysMayChange(state: ReachState): boolean {
    return (state.materialArrays ??= state.program.functions.some((fn) => {
        let held = false;
        walkFunction(fn, (expression) => {
            const value =
                expression.kind === "assign" &&
                expression.target.kind === "property" &&
                pinnedHandleKind(expression.target.object.type) ===
                    "material" &&
                state.checker.isArrayLikeType(expression.value.type)
                    ? expression.value
                    : engineCallName(expression) === "setPbrEmissive"
                      ? argument(expression, 1)
                      : undefined;
            if (value && unview(value).kind !== "array") held = true;
        });
        return held;
    }));
}

/** The locals a store of the program reaches through (`localsStoredThrough`). */
export function storedThrough(state: ReachState): ReadonlySet<IrLocal> {
    return (state.stored ??= localsStoredThrough(
        state.program.functions.map((fn) => fn.body),
    ));
}

export function filledRecord(
    state: ReachState,
    entries: readonly (readonly [string, Reached | undefined])[],
    open = false,
): Reached & { kind: "record" } {
    const fields = new Map(entries);
    state.recordEntries.set(fields, { fields, unset: new Set(), open });
    return { kind: "record", fields };
}

/** Whether two reached values are the same engine value (a texture of one storage). */
export function sameReached(
    left: Reached | undefined,
    right: Reached | undefined,
): boolean {
    return (
        left === right ||
        (left?.kind === "texture" &&
            right?.kind === "texture" &&
            left.storage === right.storage) ||
        (left?.kind === "engine" &&
            right?.kind === "engine" &&
            (left.samples ?? 4) === (right.samples ?? 4))
    );
}

/** Whether two expressions run in the two arms of one `if`, never both. */
export function exclusiveArms(
    state: ReachState,
    a: IrExpression,
    b: IrExpression,
): boolean {
    const contains = (block: IrBlock | undefined, target: IrExpression) => {
        let found = false;
        if (block)
            walker((value) => {
                if (value === target) found = true;
            }).block(block);
        return found;
    };
    let exclusive = false;
    for (const fn of state.program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "if" &&
                    ((contains(statement.then, a) &&
                        contains(statement.otherwise, b)) ||
                        (contains(statement.then, b) &&
                            contains(statement.otherwise, a)))
                )
                    exclusive = true;
            },
        );
    return exclusive;
}

/** What a program function's one `return` with a value returns; undefined for another. */
export function soleReturn(fn: IrFunction): IrExpression | undefined {
    const returns = returnedValues(fn);
    return returns.length === 1 ? returns[0] : undefined;
}

/** Whether a call out of run order runs where an in-place block stands (`inPlaceBlocks`). */
export function runsInPlace(
    state: ReachState,
    call: IrExpression,
    accepts?: (block: IrBlock) => boolean,
): boolean {
    return state.inPlaceBlocks.some((block) => {
        if (accepts && !accepts(block)) return false;
        let holds = false;
        walker((expression) => {
            if (expression === call) holds = true;
        }).block(block);
        return holds;
    });
}

/** Limit collection proofs to actual readers, including captured locals. */
export function localReaders(
    state: ReachState,
    local: IrLocal,
): readonly IrFunction[] {
    if (!state.localReaders) {
        const readers = new Map<IrLocal, IrFunction[]>();
        for (const fn of state.program.functions)
            walkFunction(fn, (each) => {
                if (each.kind !== "local") return;
                const list = readers.get(each.local);
                if (!list) readers.set(each.local, [fn]);
                else if (list.at(-1) !== fn) list.push(fn);
            });
        state.localReaders = readers;
    }
    return state.localReaders.get(local) ?? [];
}

export function propertyReadLocals(state: ReachState): Set<IrLocal> {
    if (state.propertyReads) return state.propertyReads;
    const found = new Set<IrLocal>();
    for (const each of state.program.functions)
        walkFunction(each, (expression) => {
            const object =
                expression.kind === "property"
                    ? unview(expression.object)
                    : expression.kind === "assign" &&
                        expression.target.kind === "property"
                      ? unview(expression.target.object)
                      : undefined;
            if (object?.kind === "local") found.add(object.local);
        });
    return (state.propertyReads = found);
}

/** Whether the program calls `fn` at one site, and takes it as a value nowhere. */
export function calledOnce(state: ReachState, fn: IrFunction): boolean {
    return state.callers.get(fn)?.length === 1 && !state.referenced.has(fn);
}

/**
 * Records the resolved sample count of an `engine.msaaSamples` read against
 * the specific engine value it reads from, falling back to generation's
 * engine-sample trace (`generationValue`) when the receiver is an engine
 * handle whose creation reached no local binding here.
 */
export function recordEngineMsaaSamples(
    state: ReachState,
    owner: Reached | undefined,
    read: IrExpression & { kind: "property" },
): void {
    if (read.name !== ENGINE_MEMBER_DISPATCH.msaaSamples) return;
    let samples: 1 | 4 | undefined;
    if (owner?.kind === "engine") {
        samples =
            owner.samples ??
            (state.engineCreation?.samplesAtRunTime ? undefined : 4);
    } else if (engineHandleKind(read.object.type) === "engine") {
        const known = generationValue(read);
        if (known === 1 || known === 4) samples = known;
    }
    if (samples !== undefined) {
        state.storeSpellings.set(read, {
            kind: STORE_SPELLING_KIND.engineMsaaSamples,
            samples,
        });
    }
}

/**
 * Whether `loadGltf`'s second argument is a runtime binary source (`Blob`,
 * `ArrayBuffer`, or typed array) rather than a URL string.
 */
export function isRuntimeGltfSource(
    checker: ts.TypeChecker,
    expression: IrExpression | undefined,
): boolean {
    if (!expression) return false;
    const type = checker.getNonNullableType(expression.type);
    const name = type.symbol?.getName();
    return (
        name === "Blob" ||
        name === "ArrayBuffer" ||
        name === "Uint8Array" ||
        name === "ArrayBufferLike"
    );
}
