// Property reads on the compiled surface.
//
// Every read here answers the same question -- given a handle and a
// property name, which native expression names the value -- and the
// answers differed by about three tokens each while the ceremony around
// them was copied verbatim: resolve the owning engine, index the record
// collection, carry `engineCpp` forward so a later read can resolve the
// engine again. The table below states the three tokens; `readProperty`
// holds the ceremony once.
//
// Reads that are not a field lookup are `PropertyAccessLowerer`'s, below:
// `this.x` resolves through the instance record, a record read runs its
// getter, a tuple length and an engine's MSAA sample count come from
// compile-time metadata rather than from a native field, and
// `camera.target` synthesizes a three-component record. Those differ in
// what they *do*, not in which field they name.
import { readShaderMaterialFact } from "./shader-material-views.js";
import {
    nativeUiStyleProperty,
    uiGetStylePropertyCpp,
} from "./ui-style-properties.js";
import {
    UI_FORM_VALUE_TAGS,
    uiCanvasSizeCpp,
    uiCheckedCpp,
    uiDatasetAttribute,
    uiDatasetValueCpp,
    uiDocumentRootCpp,
    uiFormValueCpp,
    uiSelectedCpp,
    uiTabIndexCpp,
    UI_CANVAS_TAB_INDEX,
    UI_LAYOUT_EXTENTS,
    uiLayoutExtentCpp,
    uiHasAttributeCpp,
    uiGetAttributeCpp,
} from "./ui-operations.js";
import { EVENT_TYPE_MEMBER, foreignEventTypes } from "./dom-listeners.js";
import { AbsentRecordProperties } from "./absent-record-properties.js";
import { callbackFunction } from "./user-functions.js";
import { readEngineRenderFunction } from "./engine-render-function.js";
import { elementChildrenSnapshot, readByOneWalk } from "./element-children.js";
import {
    presentMembers,
    holdsOnly,
    arrayShape,
    isVoid,
    nullability,
    unionMembers,
} from "./type-facts.js";
import ts from "typescript";
import {
    absenceOfNull,
    handleFoundCpp,
    knownCondition,
    undefinedValue,
} from "./values/model.js";
import { voidReceiver } from "./undefined-values.js";
import {
    isEffectTaskMethodName,
    reachEffectTaskMethod,
    requireEffectTaskMethodOwner,
} from "./effect-task-methods.js";
import { doubleLiteral, snakeCase } from "../cpp-literals.js";
import {
    CAMERA_LIMIT_PROPERTIES,
    cameraVectorField,
} from "./camera-setters.js";
import {
    compositeScalarAccessors,
    compositeScalarCpp,
} from "../lowering/post-process-accessors.js";
import { sceneNodeTransformDescriptor } from "../scene-node-transform-descriptor.js";
import { readPngDimensionsSync } from "./asset-bytes-sync.js";
import {
    accessedPropertySymbol,
    declarationOrigin,
    declaredInDomLibrary,
    libraryName,
} from "./symbols.js";
import {
    cameraVectorProperties,
    sceneNodeVectorProperties,
} from "./binding-scopes.js";
import {
    browserDeploymentValue,
    browserEnvironmentPropertyValue,
    isAbsentWindowMember,
    type BrowserGlobalContext,
} from "./browser-erasure.js";
import {
    compileBrowserFileProperty,
    type BrowserFileContext,
} from "./browser-file.js";
import {
    compileCanvasValue,
    readMediaQueryProperty,
    type CanvasContext,
} from "./canvas.js";
import { renderClosure } from "./closure-captures.js";
import { readWorkerEventProperty } from "./workers.js";
import {
    extendsMouseEvent,
    platformEventKind,
    handleCppType,
    isPinnedEngineObjectKind,
    touchListDataType,
    typedArrayBytesPerElement,
    type DataType,
} from "./data-types.js";
import { EmissionMap, writable } from "./emission-transaction.js";
import {
    isEngineObjectKind,
    type EngineObjectKind,
} from "./data-types/handles.js";
import {
    engineSampleCountCpp,
    knownEngineSampleCount,
} from "./engine-samples.js";
import { httpResponseProperty } from "./http.js";
import { webPlatformProperty } from "./web-platform.js";
import { webAudioMemberRead } from "../lowering/web-platform-schema.js";
import {
    AUDIO_BUFFER_PROPERTIES,
    AUDIO_ELEMENT_PROPERTIES,
    AUDIO_PARAM_NAMES,
    MEDIA_STREAM_PROPERTIES,
    MEDIA_STREAM_TRACK_PROPERTIES,
    PANNER_MODELS,
    PANNER_PROPERTIES,
    SOURCE_LOOP_MEMBERS,
} from "./web-audio-members.js";
import { fullscreenElementValue } from "./fullscreen.js";
import { eventTargetCpp } from "./dom-targets.js";
import { readCharacterProperty } from "./intrinsics/character-controller.js";
import { particleSprite2DAliveCpp } from "./intrinsics/particle.js";
import { readPhysicsProperty } from "./physics-surface.js";
import { geometryTaskTexture } from "./intrinsics/geometry-task-options.js";
import {
    defaultRenderTaskHandleCpp,
    FRAME_GRAPH_CONTEXT,
    postProcessOutputTargetCpp,
    propertyGroupReadCpp,
    SCREEN_SPACE_TASK,
    renderTaskTargetsCpp,
    type TypedArrayElement,
} from "../engine-operations.js";
import {
    VAT_BAKE_FIELDS,
    VAT_BONE_CAPTURE_FIELDS,
    vatBakeFieldCpp,
} from "./intrinsics/vat.js";
import {
    SSAO_OUTPUT_TEXTURE,
    SSAO_RECORD_FIELDS,
    ssaoRecordCpp,
    ssaoRecordOf,
    ssaoTemporalCpp,
} from "./intrinsics/ssao-options.js";
import type { PhysicsIntrinsicContext } from "./intrinsics/physics.js";
import type { LoweringServices } from "./lowering-services.js";
import {
    readNodeInputProperty,
    type NodeInputContext,
} from "./node-input-surface.js";
import { numberConstantValue } from "./number-intrinsics.js";
import { readFrozenParticleProperty } from "./particle-buffer.js";
import { recordAt } from "./record-access.js";
import { surfaceMaxPixelRatioCpp } from "./surface-pixel-ratio.js";
import { clusteredLightProperty } from "./clustered-light-surface.js";
import { staticFetchProperty } from "./static-fetch.js";
import {
    isAssignmentOperator,
    isTypeAssertion,
    outermostWrapper,
    valueUse,
    wrappersAround,
    writeSiteOf,
} from "./syntax.js";
import { readTextProperty, type TextSurfaceContext } from "./text-surface.js";
import { ApplicationRealmRequired } from "./worker-modules.js";
import { readLoweredRecordProperty } from "./lowered-record-surface.js";
import {
    contextCanvas,
    optionalPresentCpp,
    optionalValueCpp,
    presenceFlagCpp,
    valueForKind,
    type Feature,
    type GeometryOutputTaskManifest,
    type SsaoTaskManifest,
    type Value,
    type ValueKind,
    recordMethodValue,
    staticStringValue,
} from "./types.js";
import type { UiProjection } from "./ui-projection.js";
import {
    documentHiddenCpp,
    documentVisibilityCpp,
    isDocumentVisibilityRead,
} from "./window-events.js";
import type { WindowProperties } from "./window-properties.js";
import type { EngineObjectProperties } from "./engine-object-properties.js";
import { taskListRemoval } from "./frame-graph-task-list.js";
import { RENDER_TARGET_FACADE_FEATURE } from "./render-target-options.js";

/** A property the compiled surface deliberately does not serve. */
interface RefusedProperty {
    owner: ValueKind;
    property: string;
    /** Says why, and what to reach for instead. */
    unsupported: string;
}

interface PropertyRead {
    /** The value kind the owner must have. */
    owner: ValueKind;
    /** The property name as the source writes it. */
    property: string;
    /** The kind the read produces. */
    value: ValueKind;
    /**
     * Exactly one of these says where the value lives:
     *
     *   `record` -- `[collection, field]`, indexed by the owner handle
     *               through the engine it belongs to;
     *   `field`  -- a member of the owner's own expression;
     *   `helper` -- a native function that takes the owner expression;
     *   `retag`  -- the same handle under a different kind, reading
     *               nothing;
     *   `barrier`-- reads nothing and produces nothing: a property whose
     *               only meaning is "wait until this has happened", and
     *               which this runtime satisfies by construction.
     */
    record?: readonly [collection: string, field: string];
    field?: string;
    helper?: string;
    /**
     * The helper's first argument is the owning engine. A read whose
     * answer lives in a record the value only NAMES -- a pick result's
     * node, say -- needs the collection as well as the value.
     */
    helperTakesEngine?: true;
    /** A helper reads a member of the owner's stored resource record. */
    helperOwnerField?: string;
    /** The helper's answer is the native field itself, which a store assigns (`helperStoreCpp`). */
    writable?: true;
    /** The helper returns an owning data wrapper by value; backing storage may be shared. */
    helperReturnsFreshData?: true;
    /**
     * The pin's typed array a list-of-numbers read holds (a mesh's
     * Float32Array world matrix), which an IR program reads as one.
     */
    pinnedTypedArray?: TypedArrayElement;
    retag?: true;
    barrier?: true;
    /**
     * Carries the owner's scene-material identity onto the value read.
     * The native read is a record field either way; this is the pin's
     * object identity, which a field read alone would drop.
     */
    carriesScenePbrMaterial?: true;
    /**
     * Carries the owner's shadow-generator identity onto the value read,
     * the same way the material rule carries its record: `light.shadowGenerator`
     * is how the corpus hands the generator to `setShadowTaskCasterMeshes`,
     * and the manifest entry is what tells generation which casters that
     * registration named.
     */
    carriesShadowGenerator?: true;
    /**
     * The pinned property is `T | undefined`, so a scene may guard on it.
     * The native handle says the same thing by carrying `invalid_handle`
     * when nothing filled the slot, which is exactly the question
     * `optionalFoundCpp` answers for a handle a search produced — a slot
     * nothing assigned and a search that matched nothing are one shape, so
     * the read publishes that field and every guard the model already
     * serves through it (`if`, `??`, a null comparison) answers.
     */
    optionalHandle?: true;
    /**
     * The same for a property the native record keeps behind a pointer that
     * stays empty until something sets it: its engagement is the presence.
     */
    optionalPointer?: true;
    /** Presence expression for an optional value whose owner is not a handle. */
    optionalFound?: (ownerCpp: string, engineCpp?: string) => string;
    /** Concrete storage used by a Texture2D-valued native property. */
    textureStorage?: "file" | "stored";
    /** JavaScript object/typed-array truthiness for a retained native value. */
    alwaysTruthy?: true;
    /**
     * Carries the owner's `isDepthTexture` and `renderTextureSource` onto
     * the value read, for a read that names the owner's own attachment.
     */
    carriesRenderTextureAspect?: true;
    renderTextureAspect?: "depth";
    /** Carries the owner's proven target descriptor onto the target read. */
    carriesRenderTargetSignature?: true;
    /**
     * Carries which recorded node-particle set the owner names onto the
     * value read, so the element access that follows can say which set's
     * system it took.
     */
    carriesNodeParticleSet?: true;
    /**
     * A second, constant argument to `helper`. The Web Audio parameter
     * reads are `audio_node_param(owner, AudioParamName::Gain)` -- the
     * same "a native function that takes the owner expression" shape the
     * other helpers take, plus the enumerator that says which parameter.
     */
    helperArgument?: string;
    /** The read spelled over the owner expression by its record (`webAudioMemberRead`). */
    access?: (owner: string) => string;
    /**
     * This read is a clock rather than a constant: see `Value.impure`.
     */
    impure?: true;
    /** A generated helper this property read makes reachable. */
    feature?: Feature;
    /**
     * The plain-data type this read produces, when it produces data rather
     * than a handle or a scalar the compiler models itself. Set it and the
     * value arrives as `kind: "data"`, which is what the comparison, sink
     * and binding paths consume.
     */
    dataType?: DataType;
    /** The native scalar field uses std::optional rather than js::Nullable. */
    nativeOptionalScalar?: "double" | "bool";
    /** A producer whose optional native carrier is statically known present. */
    knownPresent?: (owner: Value) => boolean;
    /**
     * Rejects an owner this read cannot serve, returning the message.
     * Runs before anything is emitted.
     */
    reject?: (owner: Value) => string | undefined;
}

type PropertyRule = PropertyRead | RefusedProperty;

/**
 * A collection an engine handle exposes.
 *
 * Only one fact here is this port's to state: which native member holds the
 * collection, because native spellings are not the source's
 * (`angularSensitivity` is `angular_sensibility`). Everything else the
 * program already knows — the declared type says whether the property is
 * iterable and what its elements are, and `data-types.ts` already turns a
 * pinned type symbol into a handle kind and that kind into its C++ type. So a
 * further collection is one row naming a member, not a restatement of the
 * element model. User code iterating its own arrays never reaches here: that
 * is the plain-data path.
 */
interface HandleCollectionRead {
    /** The value kind the owner must have. */
    owner: ValueKind;
    /** The property name as the source writes it. */
    property: string;
    /**
     * Where the collection lives, in the same vocabulary the property table
     * uses: `field` is a member of the owner's own expression, `record` is
     * `[collection, field]` indexed by the owner handle through its engine.
     */
    field?: string;
    record?: readonly [collection: string, field: string];
    /** The generated temporary's label, so emitted names stay stable. */
    temporaryLabel: string;
}

const handleCollections: readonly HandleCollectionRead[] = [
    {
        owner: "scene",
        property: "meshes",
        field: "meshes",
        temporaryLabel: "scene_mesh",
    },
    {
        owner: "scene",
        property: "animationGroups",
        field: "animation_groups",
        temporaryLabel: "animation_group",
    },
    {
        // The container's own groups, before addToScene registers them with
        // the scene: the same handles, read off the asset.
        owner: "asset",
        property: "animationGroups",
        record: ["assets", "animation_groups"],
        temporaryLabel: "asset_animation_group",
    },
    {
        // `container.flowGraphRuntimes`: the KHR_interactivity runtimes
        // addToScene attached for this asset, one per graph, in graph order.
        // Upstream a promise of the array; here the attach is synchronous, so
        // the awaited read is the asset record's own list.
        owner: "asset",
        property: "flowGraphRuntimes",
        record: ["assets", "flow_graph_runtimes"],
        temporaryLabel: "flow_graph_runtime",
    },
    {
        // `container.flowGraphs`: the graphs the document declares, parsed at
        // load, one handle per graph in graph order.
        owner: "asset",
        property: "flowGraphs",
        record: ["assets", "flow_graphs"],
        temporaryLabel: "flow_graph",
    },
    {
        // `getContainerMeshes(container)` flattens the container's entity
        // hierarchy to the renderable mesh nodes. The generated loader has
        // already performed that walk into AssetRecord::meshes in the same
        // document order, so the intrinsic exposes that owned collection.
        owner: "asset",
        property: "meshes",
        record: ["assets", "meshes"],
        temporaryLabel: "asset_mesh",
    },
    {
        // `AssetContainer.cameras` — see AssetRecord::cameras.
        owner: "asset",
        property: "cameras",
        record: ["assets", "cameras"],
        temporaryLabel: "asset_camera",
    },
    {
        // HierarchyInstancePool.meshes: the descendant carrier meshes, in the
        // same depth-first order createHierarchyInstancePool collected them.
        owner: "hierarchy-instance-pool",
        property: "meshes",
        record: ["hierarchy_instance_pools", "meshes"],
        temporaryLabel: "hierarchy_instance_mesh",
    },
    {
        // `AssetContainer.skeletons` — one per glTF skin instance, filled
        // only by the opt-in bone-control chunk, so a scene that never
        // called `enableBoneControl` reads the empty vector upstream leaves
        // and here alike.
        owner: "asset",
        property: "skeletons",
        record: ["assets", "skeletons"],
        temporaryLabel: "asset_skeleton",
    },
    {
        // `AssetContainer._gaussianSplats` — one cloud per GS primitive the
        // `KHR_gaussian_splatting` feature consumed. Upstream the entries are
        // promises the feature's `_sceneSetup` fills during `addToScene`; here
        // the generated loader builds each cloud and the same hook registers it,
        // so a scene reading the collection holds the attached clouds. It is
        // `@internal`, which `program.ts` restores the declaration for.
        owner: "asset",
        property: "_gaussianSplats",
        record: ["assets", "gaussian_splats"],
        temporaryLabel: "asset_gaussian_splat",
    },
];

const handleCollectionsByKey = indexRules(handleCollections);

/** Whether any handle owner can expose a collection with this source name. */
export function isHandleCollectionProperty(property: string): boolean {
    return handleCollections.some(
        (candidate) => candidate.property === property,
    );
}

/** `node.<name>`: every automatable parameter the PAL serves (`web-audio-members.ts`). */
const AUDIO_PARAM_RULES: readonly PropertyRule[] = AUDIO_PARAM_NAMES.map(
    ([property, enumerator]) => ({
        owner: "audio-node" as const,
        property,
        value: "audio-param" as const,
        helper: "bbl::pal::audio_node_param",
        feature: "audio:engine",
        helperArgument: `bbl::pal::AudioParamName::${enumerator}`,
    }),
);

/** A table's rules by (owner kind, property): the first claiming each pair. */
type RuleIndex<Rule> = ReadonlyMap<string, Rule>;

function ruleKey(owner: ValueKind, property: string): string {
    return `${owner}:${property}`;
}

function indexRules<Rule extends { owner: ValueKind; property: string }>(
    table: readonly Rule[],
): RuleIndex<Rule> {
    const index = new Map<string, Rule>();
    for (const rule of table) {
        const key = ruleKey(rule.owner, rule.property);
        if (!index.has(key)) index.set(key, rule);
    }
    return index;
}

/** The rule in a table claiming this (owner kind, property) pair. */
function ruleFor<Rule>(
    index: RuleIndex<Rule>,
    owner: Pick<Value, "kind">,
    property: string,
): Rule | undefined {
    return index.get(ruleKey(owner.kind, property));
}

/**
 * The native expression a `record`/`field` location names. Both tables
 * speak this vocabulary, and the expression it denotes must not be spelled
 * twice.
 */
export function nativeLocation(
    rule: {
        record?: readonly [collection: string, field: string];
        field?: string;
    },
    ownerCpp: string,
    engineCpp: string,
): string {
    if (rule.record) {
        const [collection, field] = rule.record;
        return `${recordAt(`${engineCpp}.${collection}`, ownerCpp)}.${field}`;
    }
    return `${ownerCpp}.${rule.field!}`;
}

/**
 * The native field `owner.property` names where a field rule claims it
 * (a record field or a struct field), for an owner held as `ownerCpp` in
 * the engine `engineCpp`; undefined where none does, or, with `number`,
 * where the field holds no number. IR engine emission reads and writes
 * engine object fields through it.
 */
export function fieldLocation(
    owner: string,
    property: string,
    ownerCpp: string,
    engineCpp: string,
    number = false,
): string | undefined {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            ("record" in rule || "field" in rule) &&
            (!number || ("value" in rule && rule.value === "number"))
        )
            return nativeLocation(rule, ownerCpp, engineCpp);
    return undefined;
}

/** A helper rule's native call over the owner held as `ownerCpp` (its engine `engineCpp` first where it takes it). */
function helperCallCpp(
    rule: Pick<
        PropertyRead,
        "helperTakesEngine" | "helperOwnerField" | "helperArgument"
    >,
    helper: string,
    ownerCpp: string,
    engineCpp: string,
): string {
    const receiver = rule.helperOwnerField
        ? `(${ownerCpp}).${rule.helperOwnerField}`
        : ownerCpp;
    const engine = rule.helperTakesEngine ? `${engineCpp}, ` : "";
    return rule.helperArgument
        ? `${helper}(${engine}${receiver}, ${rule.helperArgument})`
        : `${helper}(${engine}${receiver})`;
}

/**
 * A helper rule's read of an engine object `owner.property` (`engine.scRT`)
 * producing an engine object: its native call for an owner held as
 * `ownerCpp` in the engine `engineCpp`, the handle kind it yields and the
 * feature the read reaches; undefined where no such rule claims it. A
 * texture's storage (`textureStorage`), and where the owner may hold none,
 * its presence test (`optionalFound`). IR engine emission and its reach
 * read them through it.
 */
export function helperHandleRead(
    owner: string,
    property: string,
    ownerCpp: string,
    engineCpp: string,
):
    | {
          readonly cpp: string;
          readonly handle: EngineObjectKind;
          readonly feature?: Feature;
          readonly textureStorage?: "file" | "stored";
          readonly found?: string;
      }
    | undefined {
    const rule = helperRule(owner, property);
    return rule?.helper !== undefined && isEngineObjectKind(rule.value)
        ? {
              cpp: helperCallCpp(rule, rule.helper, ownerCpp, engineCpp),
              handle: rule.value,
              ...(rule.feature ? { feature: rule.feature } : {}),
              ...(rule.textureStorage
                  ? { textureStorage: rule.textureStorage }
                  : {}),
              ...(rule.optionalFound
                  ? { found: rule.optionalFound(ownerCpp, engineCpp) }
                  : {}),
          }
        : undefined;
}

/**
 * A helper rule's read of an engine object `owner.property` producing
 * data (`splat.splatsData`): its native call, as `helperHandleRead`'s,
 * the data type it yields and the feature the read reaches.
 */
export function helperDataRead(
    owner: string,
    property: string,
    ownerCpp: string,
    engineCpp: string,
):
    | {
          readonly cpp: string;
          readonly dataType: DataType;
          readonly feature?: Feature;
          readonly pinnedTypedArray?: TypedArrayElement;
      }
    | undefined {
    const rule = helperRule(owner, property);
    return rule?.helper !== undefined &&
        rule.value === "data" &&
        rule.dataType !== undefined
        ? {
              cpp: helperCallCpp(rule, rule.helper, ownerCpp, engineCpp),
              dataType: rule.dataType,
              ...(rule.feature ? { feature: rule.feature } : {}),
              ...(rule.pinnedTypedArray
                  ? { pinnedTypedArray: rule.pinnedTypedArray }
                  : {}),
          }
        : undefined;
}

/**
 * A helper rule's read of an engine object `owner.property` producing a
 * boolean or a string (`task.executionEnabled`, `shader.name`): its
 * native call, as `helperHandleRead`'s, the primitive it yields and the
 * feature the read reaches.
 */
export function helperPrimitiveRead(
    owner: string,
    property: string,
    ownerCpp: string,
    engineCpp: string,
):
    | {
          readonly cpp: string;
          readonly primitive: "boolean" | "string";
          readonly feature?: Feature;
      }
    | undefined {
    const rule = helperRule(owner, property);
    return rule?.helper !== undefined &&
        (rule.value === "boolean" || rule.value === "string")
        ? {
              cpp: helperCallCpp(rule, rule.helper, ownerCpp, engineCpp),
              primitive: rule.value,
              ...(rule.feature ? { feature: rule.feature } : {}),
          }
        : undefined;
}

/**
 * A store to an engine object's `owner.property` whose helper answers the
 * native field itself (`writable`): the kind of value it takes, and the
 * store of `value` spelled; undefined for another property. Both
 * pipelines store through it.
 */
export function helperStoreCpp(
    owner: string,
    property: string,
):
    | {
          readonly value: ValueKind;
          readonly dataType?: DataType;
          readonly cpp: (ownerCpp: string, engineCpp: string, value: string) => string;
      }
    | undefined {
    const rule = helperRule(owner, property);
    const helper = rule?.helper;
    return rule?.writable && helper !== undefined
        ? {
              value: rule.value,
              ...(rule.dataType ? { dataType: rule.dataType } : {}),
              cpp: (ownerCpp, engineCpp, value) =>
                  `${helperCallCpp(rule, helper, ownerCpp, engineCpp)} = ${value};`,
          }
        : undefined;
}

/**
 * A platform event's `target` (its exposed one), `currentTarget` or
 * `relatedTarget`, as the realm that dispatched it names it
 * (`bbl::DomEventTargetValue`; the latter two optional), as both
 * pipelines read it.
 */
export function domEventTargetCpp(
    event: string,
    property: "target" | "currentTarget" | "relatedTarget",
): string {
    const field =
        property === "target"
            ? "exposed_target()"
            : property === "currentTarget"
              ? "current_target"
              : "related_target";
    return `bbl::dom_target_value(bbl::dom_event_owner(${event}), bbl::dom_event_state(${event}).${field})`;
}

/**
 * A helper rule's read of an engine object `owner.property` producing a
 * native promise of nothing (`oneShot.completion`): its native call, as
 * `helperHandleRead`'s, and the feature the read reaches.
 */
export function helperPromiseRead(
    owner: string,
    property: string,
    ownerCpp: string,
    engineCpp: string,
): { readonly cpp: string; readonly feature?: Feature } | undefined {
    const rule = helperRule(owner, property);
    return rule?.helper !== undefined && rule.value === "promise"
        ? {
              cpp: helperCallCpp(rule, rule.helper, ownerCpp, engineCpp),
              ...(rule.feature ? { feature: rule.feature } : {}),
          }
        : undefined;
}

/**
 * A helper rule's read of an engine object `owner.property` producing a
 * number (`layout.byteLength`): its native call, as `helperHandleRead`'s,
 * and the feature the read reaches.
 */
export function helperNumberRead(
    owner: string,
    property: string,
    ownerCpp: string,
    engineCpp: string,
): { readonly cpp: string; readonly feature?: Feature } | undefined {
    const rule = helperRule(owner, property);
    return rule?.helper !== undefined && rule.value === "number"
        ? {
              cpp: helperCallCpp(rule, rule.helper, ownerCpp, engineCpp),
              ...(rule.feature ? { feature: rule.feature } : {}),
          }
        : undefined;
}

/**
 * A read of `owner.link.property` whose `link` names no value of its own
 * (`engine._pbrFallbackTex.texture`, `scene._renderables.length`): what
 * device recovery rebuilds, read over the owner held as `ownerCpp`. Both
 * pipelines spell these reads through it.
 */
export interface EnginePathRead {
    readonly owner: ValueKind;
    readonly link: string;
    readonly property: string;
    readonly value: "gpu-texture" | "number";
    readonly cpp: (ownerCpp: string) => string;
    readonly feature: Feature;
}

export const ENGINE_PATH_READS: readonly EnginePathRead[] = [
    {
        owner: "engine",
        link: "_pbrFallbackTex",
        property: "texture",
        value: "gpu-texture",
        cpp: (engine) => `bbl::fallback_texture_identity(${engine})`,
        feature: "engine:device-recovery",
    },
    {
        owner: "scene",
        link: "_renderables",
        property: "length",
        value: "number",
        cpp: (scene) =>
            `static_cast<double>(bbl::scene_renderable_count(${scene}))`,
        feature: "engine:device-recovery",
    },
];

/**
 * A stored texture's (`bbl::StoredTexture`, a file's or pixels') `width` or
 * `height` as a double. Both pipelines read it.
 */
export function storedTextureSizeCpp(
    texture: string,
    axis: "width" | "height",
): string {
    return `std::visit([](const auto& texture) { return static_cast<double>(texture.${axis}); }, ${texture})`;
}

/** The two-link read `owner.link.property` claims, if one does. */
export function enginePathRead(
    owner: string,
    link: string,
    property: string,
): EnginePathRead | undefined {
    return ENGINE_PATH_READS.find(
        (read) =>
            read.owner === owner &&
            read.link === link &&
            read.property === property,
    );
}

/**
 * A retag rule's read of an engine object `owner.property` that may find
 * nothing (a pick's `pickedMesh`): the kind it retags the owner as, and
 * the test that the owner held as `ownerCpp` holds one (`optionalFound`);
 * undefined where no such rule claims it. IR optional chains read through
 * it, as property-access lowering reads the retag.
 */
export function optionalRetagRead(
    owner: string,
    property: string,
):
    | {
          readonly kind: ValueKind;
          readonly found: (ownerCpp: string, engineCpp: string) => string;
      }
    | undefined {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            "retag" in rule &&
            rule.retag &&
            "optionalFound" in rule &&
            rule.optionalFound
        )
            return { kind: rule.value, found: rule.optionalFound };
    return undefined;
}

/**
 * The test that an optional field `owner.property` a rule claims holds a
 * value (`optionalFound`), for an owner held as `ownerCpp`; undefined
 * where no rule makes it optional.
 */
export function optionalFieldFound(
    owner: string,
    property: string,
): ((ownerCpp: string, engineCpp: string) => string) | undefined {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            "optionalFound" in rule &&
            rule.optionalFound
        )
            return rule.optionalFound;
    return undefined;
}

/** The helper rule that claims `owner.property`, if one does. */
function helperRule(
    owner: string,
    property: string,
): (PropertyRead & { readonly helper?: string }) | undefined {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            "helper" in rule
        )
            return rule;
    return undefined;
}

/**
 * Whether a rule claims `owner.property` as a barrier (`barrier`): a
 * property that reads and produces nothing, which an await waits on.
 */
export function isBarrierProperty(owner: string, property: string): boolean {
    return propertyRules.some(
        (rule) =>
            rule.owner === owner &&
            rule.property === property &&
            "barrier" in rule &&
            rule.barrier === true,
    );
}

/**
 * The engine's counter `engine.property` (`drawCallCount`) read as a
 * JavaScript number, for an engine held as `engineCpp`; undefined for
 * another property. Both pipelines read the engine's counters through it.
 */
export function engineCounter(
    property: string,
    engineCpp: string,
): string | undefined {
    return property === "drawCallCount"
        ? `static_cast<double>(${engineCpp}.draw_call_count)`
        : undefined;
}

/**
 * The value kind a field rule stores for `owner.property` (`number`,
 * `color4`, ...), where one claims it; IR engine emission spells a store's
 * value by it.
 */
export function fieldValueKind(
    owner: string,
    property: string,
): string | undefined {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            ("record" in rule || "field" in rule) &&
            "value" in rule
        )
            return rule.value;
    return undefined;
}

/**
 * Whether a field rule's read of `owner.property` is a primitive the
 * native field may leave absent (a mesh's `visible`, a task's
 * `executionEnabled`), which reads undefined then; IR engine emission
 * reads it as a value.
 */
export function fieldOptionalScalar(owner: string, property: string): boolean {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            ("record" in rule || "field" in rule) &&
            "value" in rule
        )
            return (
                rule.nativeOptionalScalar !== undefined ||
                (rule.value === "data" &&
                    rule.dataType?.kind === "optional" &&
                    rule.dataType.undefinedOnly === true &&
                    ["boolean", "number", "string"].includes(
                        rule.dataType.inner.kind,
                    ))
            );
    return false;
}

/**
 * The number an access rule reads as `owner.property` (a GPU texture's
 * `width`) over the owner held as `ownerCpp`, where one claims it; IR
 * engine emission reads through it.
 */
export function accessNumberRead(
    owner: string,
    property: string,
    ownerCpp: string,
): string | undefined {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            "access" in rule &&
            rule.access &&
            rule.value === "number"
        )
            return rule.access(ownerCpp);
    return undefined;
}

/**
 * The JavaScript primitive (`number`, `boolean`, `string`) a field rule's
 * read of `owner.property` yields as its native field, where one claims it
 * and the field is no optional; IR engine emission converts the read from it.
 */
export function fieldPrimitive(
    owner: string,
    property: string,
): "number" | "boolean" | "string" | undefined {
    for (const rule of propertyRules)
        if (
            rule.owner === owner &&
            rule.property === property &&
            ("record" in rule || "field" in rule) &&
            "value" in rule &&
            !rule.nativeOptionalScalar
        ) {
            const kind =
                rule.value === "data" ? rule.dataType?.kind : rule.value;
            return kind === "number" || kind === "boolean" || kind === "string"
                ? kind
                : undefined;
        }
    return undefined;
}

/** A sprite renderer's native layer list (`renderer.layers`). */
export function spriteRendererLayersCpp(
    engine: string,
    renderer: string,
): string {
    return `${recordAt(`${engine}.sprite_renderers`, renderer)}.layers`;
}

/**
 * The native collection `owner.property` names where a handle collection
 * rule claims it (`scene.animationGroups`), for an owner held as
 * `ownerCpp` in the engine `engineCpp`; undefined where none does. IR
 * engine emission reads engine object collections through it.
 */
export function handleCollectionLocation(
    owner: ValueKind,
    property: string,
    ownerCpp: string,
    engineCpp: string,
): string | undefined {
    const rule = ruleFor(handleCollectionsByKey, { kind: owner }, property);
    return rule && nativeLocation(rule, ownerCpp, engineCpp);
}

/**
 * The collection an expression names, or undefined when it names none — so
 * the caller can fall through to the plain-data and static-literal paths.
 */
export function readHandleCollection(
    owner: Value,
    property: string,
): HandleCollectionRead | undefined {
    return ruleFor(handleCollectionsByKey, owner, property);
}

/**
 * A Touch snapshot's numbers (`bbl::DomTouch`), by member: pageX/pageY read
 * the client coordinates (docs/ui.md).
 */
export const TOUCH_NUMBER_FIELDS: ReadonlyMap<string, string> = new Map([
    ["identifier", "identifier"],
    ["clientX", "client_x"],
    ["clientY", "client_y"],
    ["pageX", "client_x"],
    ["pageY", "client_y"],
    ["screenX", "screen_x"],
    ["screenY", "screen_y"],
    ["force", "force"],
]);

/**
 * Exported for the table-validation test beside it, which is what keeps
 * a container-returning helper from shipping without
 * `helperReturnsFreshData` -- the flag whose absence bound a C++
 * reference into a returned temporary and made a pick point alternate
 * between two values run to run.
 */
export const propertyRules: readonly PropertyRule[] = [
    {
        owner: "light",
        property: "_bumpLightVersion",
        value: "data",
        dataType: { kind: "function", parameters: [] },
        helper: "bbl::light_version_callback",
        helperTakesEngine: true,
        feature: "light:parameters",
    },
    {
        owner: "compute-dispatch",
        property: "enabled",
        value: "boolean",
        helper: "bbl::compute_dispatch_enabled",
        writable: true,
    },
    {
        owner: "compute-dispatch",
        property: "shader",
        value: "compute-shader",
        helper: "bbl::compute_dispatch_shader",
    },
    {
        owner: "compute-dispatch",
        property: "bindings",
        value: "compute-binding-set",
        helper: "bbl::compute_dispatch_bindings",
    },
    {
        owner: "compute-shader",
        property: "name",
        value: "string",
        helper: "bbl::compute_shader_name",
    },
    {
        owner: "compute-shader",
        property: "_destroyed",
        value: "boolean",
        helper: "bbl::compute_shader_destroyed",
    },
    {
        owner: "compute-binding-decl",
        property: "name",
        value: "string",
        helper: "bbl::compute_binding_name",
    },
    {
        owner: "compute-binding-decl",
        property: "group",
        value: "number",
        helper: "bbl::compute_binding_group",
    },
    {
        owner: "compute-binding-decl",
        property: "binding",
        value: "number",
        helper: "bbl::compute_binding_index",
    },
    {
        owner: "compute-uniform-writer",
        property: "slot",
        value: "number",
        helper: "bbl::compute_uniform_writer_slot",
    },
    {
        owner: "compute-uniform-writer",
        property: "arena",
        value: "compute-uniform-arena",
        helper: "bbl::compute_uniform_writer_arena",
    },
    {
        owner: "compute-uniform-writer",
        property: "layout",
        value: "compute-uniform-layout",
        helper: "bbl::compute_uniform_writer_layout",
    },

    {
        owner: "compute-uniform-arena",
        property: "slotByteLength",
        value: "number",
        helper: "bbl::compute_uniform_arena_slot_byte_length",
    },
    {
        owner: "compute-uniform-arena",
        property: "slotStride",
        value: "number",
        helper: "bbl::compute_uniform_arena_slot_stride",
    },
    {
        owner: "compute-uniform-arena",
        property: "slotCount",
        value: "number",
        helper: "bbl::compute_uniform_arena_slot_count",
    },
    {
        owner: "compute-uniform-arena",
        property: "_destroyed",
        value: "boolean",
        helper: "bbl::compute_uniform_arena_destroyed",
    },
    {
        owner: "compute-uniform-arena",
        property: "buffer",
        value: "uniform-buffer",
        helper: "bbl::compute_uniform_arena_buffer",
    },

    {
        owner: "uniform-buffer",
        property: "byteLength",
        value: "number",
        helper: "bbl::uniform_buffer_byte_length",
    },
    {
        owner: "uniform-buffer",
        property: "_destroyed",
        value: "boolean",
        helper: "bbl::uniform_buffer_destroyed",
    },
    {
        owner: "compute-uniform-layout",
        property: "byteLength",
        value: "number",
        helper: "bbl::compute_uniform_layout_byte_length",
    },
    {
        owner: "compute-task",
        property: "name",
        value: "string",
        helper: "bbl::compute_task_name",
        writable: true,
    },
    {
        owner: "compute-one-shot",
        property: "completion",
        value: "promise",
        dataType: { kind: "promise" },
        helper: "bbl::compute_one_shot_completion",
        feature: "compute:one-shot",
    },
    {
        owner: "task",
        property: "executionEnabled",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "boolean" } },
        record: ["frame_tasks", "execution_enabled"],
        nativeOptionalScalar: "bool",
    },
    {
        owner: "compute-task",
        property: "executionEnabled",
        value: "boolean",
        helper: "bbl::compute_task_execution_enabled",
        writable: true,
    },
    {
        owner: "compute-task",
        property: "_disposed",
        value: "boolean",
        helper: "bbl::compute_task_disposed",
    },
    {
        owner: "compute-task",
        property: "dispose",
        value: "data",
        dataType: { kind: "function", parameters: [], identity: true },
        helper: "bbl::compute_task_dispose",
        helperReturnsFreshData: true,
        writable: true,
    },
    {
        owner: "compute-task",
        property: "record",
        value: "data",
        dataType: { kind: "function", parameters: [], identity: true },
        helper: "bbl::compute_task_record",
        helperReturnsFreshData: true,
        feature: "compute:task-execution",
    },
    ...(["width", "height", "depthOrArrayLayers"] as const).map(
        (property): PropertyRead => ({
            owner: "compute-storage-texture",
            property,
            value: "number",
            helper: `bbl::compute_storage_texture_${property}`,
        }),
    ),
    {
        owner: "compute-storage-texture",
        property: "_destroyed",
        value: "boolean",
        helper: "bbl::compute_storage_texture_destroyed",
    },
    {
        owner: "compute-storage-texture",
        property: "sampledTexture",
        value: "texture",
        textureStorage: "file",
        helper: "bbl::compute_storage_texture_sampled_texture",
        optionalFound: (owner) =>
            optionalPresentCpp(`(${owner})->sampled_texture`),
    },
    {
        owner: "compute-storage-texture",
        property: "computeTexture",
        value: "compute-texture-resource",
        helper: "bbl::compute_storage_texture_compute_texture",
        optionalFound: (owner) =>
            `static_cast<bool>((${owner})->compute_texture)`,
    },
    {
        owner: "compute-storage-texture",
        property: "computeSampler",
        value: "compute-sampler",
        helper: "bbl::compute_storage_texture_compute_sampler",
        optionalFound: (owner) =>
            `static_cast<bool>((${owner})->compute_sampler)`,
    },
    ...(["platform-mouse-event", "platform-keyboard-event"] as const).map(
        (owner): PropertyRead => ({
            owner,
            property: "persisted",
            value: "data",
            helper: "bbl::dom_event_persisted",
            dataType: {
                kind: "optional",
                inner: { kind: "boolean" },
                undefinedOnly: true,
            },
        }),
    ),
    // --- Flow graphs ----------------------------------------------------
    // A container's declared graphs and attached runtimes are handles into
    // the generated graph; the pin's records behind them stay at generation.
    {
        owner: "flow-graph",
        property: "accessors",
        unsupported:
            "A loaded flow graph's accessor records (path-converter.ts) stay at " +
            "generation: pointer reads and writes are lowered into the generated " +
            "graph, and scene code reads the node or material state they target.",
    },
    {
        owner: "flow-graph-runtime",
        property: "context",
        unsupported:
            "A flow-graph runtime's context (its variables and slots) is the " +
            "generated graph's own state; scene code observes the graph through " +
            "what it drives.",
    },
    // --- Display gizmos -------------------------------------------------
    // `gizmo.root` is the node the per-frame follow drives, and the one
    // member the reached slice reads: scene 223 places the hemispheric
    // gizmo by hand because a HemisphericLight has no position for the
    // follow to copy.
    {
        owner: "camera-gizmo",
        property: "root",
        value: "transform-node",
        record: ["camera_gizmos", "root"],
    },
    {
        owner: "light-gizmo",
        property: "root",
        value: "transform-node",
        record: ["light_gizmos", "root"],
    },
    {
        owner: "physics-aggregate",
        property: "body",
        value: "physics-body",
        field: "body",
    },
    {
        owner: "physics-aggregate",
        property: "shape",
        value: "physics-shape",
        field: "shape",
    },
    // --- Web Audio ------------------------------------------------------
    // The seam the pinned `src/audio/*.ts` reaches is the browser's API,
    // so these read like any other handle's properties: a helper that
    // takes the owner, or the same handle retagged.
    {
        owner: "audio-engine",
        property: "audioContext",
        value: "audio-context",
        field: "context",
    },
    {
        owner: "audio-engine",
        property: "currentTime",
        value: "number",
        helper: "bbl::pal::audio_current_time",
        helperOwnerField: "context",
        feature: "audio:engine",
        // The audio clock advances on the audio thread; two reads are two
        // instants. A scene binding it to a `const` means one.
        impure: true,
    },
    {
        owner: "audio-engine",
        property: "state",
        value: "data",
        helper: "bbl::pal::audio_state",
        helperOwnerField: "context",
        feature: "audio:engine",
        dataType: { kind: "string" },
        impure: true,
    },
    // The lowered bus and source records' own names
    // (`bblite/upstream_static_sound.hpp`).
    ...(["audio-bus", "audio-source"] as const).map((owner): PropertyRead => ({
        owner,
        property: "name",
        value: "data",
        access: (record) => `${record}->name`,
        dataType: { kind: "string" },
    })),
    // A lowered streaming sound's getters, over its changing playback.
    ...(
        [
            ["state", "state"],
            ["instanceCount", "instance_count"],
            ["preloadCompletedCount", "preload_completed_count"],
        ] as const
    ).map(([property, native]): PropertyRead => ({
        owner: "streaming-sound",
        property,
        value: "number",
        access: (owner) => `${owner}->get_${native}()`,
        impure: true,
    })),
    // A lowered sound buffer's getters over its decoded buffer.
    ...(
        [
            ["duration", "duration"],
            ["sampleRate", "sample_rate"],
            ["channelCount", "channel_count"],
            ["length", "length"],
        ] as const
    ).map(([property, native]): PropertyRead => ({
        owner: "sound-buffer",
        property,
        value: "number",
        access: (owner) => `${owner}->get_${native}()`,
    })),
    {
        owner: "audio-engine",
        property: "onStateChanged",
        unsupported:
            "AudioEngine.onStateChanged is an observer, and escaping callbacks are not lowered.",
    },
    {
        owner: "audio-engine",
        property: "onUserGesture",
        unsupported:
            "AudioEngine.onUserGesture is an observer, and escaping callbacks are not lowered.",
    },
    {
        owner: "audio-context",
        property: "currentTime",
        value: "number",
        helper: "bbl::pal::audio_current_time",
        feature: "audio:engine",
        // The audio clock advances on the audio thread; two reads are two
        // instants. A scene binding it to a `const` means one.
        impure: true,
    },
    {
        owner: "audio-context",
        property: "sampleRate",
        value: "number",
        helper: "bbl::pal::audio_sample_rate",
        feature: "audio:engine",
    },
    {
        owner: "audio-context",
        property: "state",
        value: "data",
        helper: "bbl::pal::audio_state",
        dataType: { kind: "string" },
        feature: "audio:engine",
    },
    {
        owner: "audio-context",
        property: "destination",
        value: "audio-node",
        helper: "bbl::pal::audio_destination",
        feature: "audio:engine",
    },
    ...AUDIO_PARAM_RULES,
    // An HTMLAudioElement's media state: written by the program and advanced
    // by its context's clock, so two reads are two.
    ...AUDIO_ELEMENT_PROPERTIES.map(
        ([property, shape, member]): PropertyRead => ({
            owner: "audio-element",
            property,
            ...(shape === "string"
                ? { value: "data", dataType: { kind: "string" } }
                : { value: shape }),
            helper: `bbl::pal::audio_element_${member}`,
            feature: "audio:media-element",
            impure: true,
        }),
    ),
    ...AUDIO_BUFFER_PROPERTIES.map(([property, member]): PropertyRead => ({
        owner: "audio-buffer",
        property,
        value: "number",
        helper: "bbl::pal::audio_buffer_property",
        helperArgument: `bbl::pal::AudioBufferProperty::${member}`,
        feature: "audio:buffer-source",
    })),
    // A buffer source's loop flag and points: written by the program, so
    // two reads are two.
    ...SOURCE_LOOP_MEMBERS.map(([property, value, native]): PropertyRead => ({
        owner: "audio-node",
        property,
        value,
        helper: `bbl::pal::audio_${native}`,
        feature: "audio:buffer-source",
        impure: true,
    })),
    // A panner's attributes and models, as the program last wrote them.
    ...PANNER_PROPERTIES.map(([property, member]): PropertyRead => ({
        owner: "audio-node",
        property,
        value: "number",
        helper: "bbl::pal::audio_panner_property",
        helperArgument: `bbl::pal::PannerProperty::${member}`,
        feature: "audio:panner",
        impure: true,
    })),
    ...PANNER_MODELS.map(([property, which]): PropertyRead => ({
        owner: "audio-node",
        property,
        value: "string",
        helper: "bbl::pal::audio_panner_model",
        helperArgument: `bbl::pal::PannerModel::${which}`,
        feature: "audio:panner",
        impure: true,
    })),
    {
        owner: "audio-node",
        property: "buffer",
        value: "data",
        helper: "bbl::pal::audio_source_buffer",
        helperReturnsFreshData: true,
        dataType: {
            kind: "optional",
            inner: { kind: "handle", handle: "audio-buffer" },
        },
        feature: "audio:buffer-source",
        impure: true,
    },
    {
        // A float the automation timeline advances, read once as the
        // float-rounded double JavaScript sees.
        owner: "audio-param",
        property: "value",
        value: "number",
        access: webAudioMemberRead("AudioParam", "value"),
        feature: "audio:engine",
        impure: true,
    },
    // MediaStreamAudioDestinationNode.stream: one stream per node.
    {
        owner: "audio-node",
        property: "stream",
        value: "media-stream",
        helper: "bbl::pal::audio_destination_stream",
        feature: "audio:media-stream",
    },
    // MediaStream and MediaStreamTrack (`bblite/pal_media_stream.hpp`).
    ...MEDIA_STREAM_PROPERTIES.map(
        ([property, value, native, impure]): PropertyRead => ({
            owner: "media-stream",
            property,
            value,
            helper: `bbl::pal::media_stream_${native}`,
            feature: "platform:media-stream",
            ...(impure ? { impure: true as const } : {}),
        }),
    ),
    ...MEDIA_STREAM_TRACK_PROPERTIES.map(
        ([property, value, native, impure]): PropertyRead => ({
            owner: "media-stream-track",
            property,
            value,
            helper: `bbl::pal::media_stream_track_${native}`,
            feature: "platform:media-stream",
            ...(impure ? { impure: true as const } : {}),
        }),
    ),

    {
        // Device generation is observable by recovery. Queue uploads still
        // use their structurally checked transport instead of exposing a GPU API.
        owner: "engine",
        property: "_device",
        value: "gpu-device",
        helper: "bbl::gpu_device_identity",
        impure: true,
    },
    // The GPU resources device recovery rebuilds, as identities a program
    // compares across a recovery (scene164).
    {
        owner: "scene",
        property: "_envTextures",
        value: "gpu-environment",
        dataType: { kind: "handle", handle: "gpu-environment" },
        helper: "bbl::environment_identity",
        impure: true,
        feature: "engine:device-recovery",
    },
    {
        owner: "gpu-environment",
        property: "specularCube",
        value: "gpu-texture",
        dataType: { kind: "handle", handle: "gpu-texture" },
        helper: "bbl::environment_texture_identity",
        impure: true,
    },
    {
        owner: "shadow-generator",
        property: "_depthTexture",
        value: "gpu-texture",
        dataType: { kind: "handle", handle: "gpu-texture" },
        helper: "bbl::shadow_texture_identity",
        helperTakesEngine: true,
        impure: true,
        feature: "engine:device-recovery",
    },
    // A GPU texture's size, natively known for the textures the program
    // made from its own data: they carry their texels.
    ...(["width", "height"] as const).map((property): PropertyRead => ({
        owner: "gpu-texture",
        property,
        value: "number",
        access: (texture) =>
            `static_cast<double>(bbl::gpu_texture_texels(${texture}).${property})`,
    })),
    {
        owner: "gpu-device",
        property: "queue",
        unsupported:
            "Raw GPU device access is supported only inside the recognized thin-instance matrix upload helper.",
    },
    {
        owner: "engine",
        property: "scRT",
        value: "render-target",
        helper: "bbl::swapchain_render_target",
        feature: "frame-graph:resources",
    },
    // A render target's `_width`/`_height`, read through a cast: the
    // swapchain target's is the canvas backing store, as it is now.
    ...(["_width", "_height"] as const).map((property): PropertyRead => ({
        owner: "render-target",
        property,
        value: "number",
        helper: "bbl::swapchain_render_target_extent",
        helperTakesEngine: true,
        helperArgument: String(property === "_height"),
        impure: true,
    })),
    // A render target's `_colorTexture`, read through a cast: null until a
    // build allocated it and after disposal, and a new object at each
    // allocation `buildRenderTarget` makes.
    {
        owner: "render-target",
        property: "_colorTexture",
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "handle", handle: "gpu-texture" },
        },
        helper: "bbl::render_target_color_texture",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        impure: true,
        feature: "frame-graph:color-texture-identity",
    },
    // Its `_colorView`, read through a cast: the view `buildRenderTarget`
    // creates with each `_colorTexture`, null when that is.
    {
        owner: "render-target",
        property: "_colorView",
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "handle", handle: "gpu-texture-view" },
        },
        helper: "bbl::render_target_color_view_object",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        impure: true,
        feature: "frame-graph:color-texture-identity",
    },
    {
        owner: "camera",
        property: "alpha",
        value: "number",
        record: ["cameras", "alpha"],
    },
    {
        owner: "camera",
        property: "beta",
        value: "number",
        record: ["cameras", "beta"],
    },
    {
        owner: "camera",
        property: "radius",
        value: "number",
        record: ["cameras", "radius"],
    },
    {
        owner: "camera",
        property: "wheelPrecision",
        value: "number",
        record: ["cameras", "wheel_precision"],
    },
    // The limits `setCameraLimits` writes: absent until one is set.
    ...CAMERA_LIMIT_PROPERTIES.map((property): PropertyRule => ({
        owner: "camera",
        property,
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "number" },
            undefinedOnly: true,
        },
        record: ["cameras", snakeCase(property)],
        nativeOptionalScalar: "double",
    })),
    {
        owner: "camera",
        property: "panningSensibility",
        value: "number",
        record: ["cameras", "panning_sensibility"],
    },
    {
        owner: "camera",
        property: "angularSensibility",
        value: "number",
        record: ["cameras", "angular_sensibility"],
    },
    {
        owner: "camera",
        property: "fov",
        value: "number",
        record: ["cameras", "fov"],
    },
    {
        owner: "camera",
        property: "nearPlane",
        value: "number",
        record: ["cameras", "near_plane"],
    },
    {
        owner: "camera",
        property: "farPlane",
        value: "number",
        record: ["cameras", "far_plane"],
    },
    {
        owner: "camera",
        property: "speed",
        value: "number",
        record: ["cameras", "speed"],
    },
    {
        owner: "camera",
        property: "inertia",
        value: "number",
        record: ["cameras", "inertia"],
    },
    {
        owner: "camera",
        property: "panningInertia",
        value: "number",
        record: ["cameras", "panning_inertia"],
    },
    {
        owner: "camera",
        property: "inertialAlphaOffset",
        value: "number",
        record: ["cameras", "inertial_alpha_offset"],
    },
    {
        owner: "camera",
        property: "inertialBetaOffset",
        value: "number",
        record: ["cameras", "inertial_beta_offset"],
    },
    {
        owner: "camera",
        property: "inertialRadiusOffset",
        value: "number",
        record: ["cameras", "inertial_radius_offset"],
    },
    {
        owner: "camera",
        property: "inertialPanningX",
        value: "number",
        record: ["cameras", "inertial_panning_x"],
    },
    {
        owner: "camera",
        property: "inertialPanningY",
        value: "number",
        record: ["cameras", "inertial_panning_y"],
    },
    {
        owner: "camera",
        property: "_yaw",
        value: "number",
        record: ["cameras", "free_yaw"],
    },
    {
        owner: "camera",
        property: "_pitch",
        value: "number",
        record: ["cameras", "free_pitch"],
    },
    {
        // The native record keeps upstream's spelling of the field.
        owner: "camera",
        property: "angularSensitivity",
        value: "number",
        record: ["cameras", "angular_sensibility"],
    },
    {
        // The pinned bounds object is also reachable as `camera.ortho`
        // after the opt-in.
        owner: "camera",
        property: "ortho",
        value: "camera-ortho",
        retag: true,
    },
    {
        // `set.systems` is the pin's own array, and the element access that
        // follows names one of its systems by index. The read produces the
        // set again rather than a kind of its own: what identifies a system
        // is the set plus the index, and the bake refuses an index the built
        // set has no system for.
        owner: "node-particle-set",
        property: "systems",
        value: "node-particle-set",
        retag: true,
        carriesNodeParticleSet: true,
    },
    {
        owner: "camera",
        property: "worldMatrix",
        value: "camera-world-matrix",
        retag: true,
    },
    {
        owner: "camera",
        property: "worldMatrixVersion",
        value: "number",
        record: ["cameras", "world_matrix_version"],
        feature: "camera:world-matrix-version",
    },
    {
        owner: "camera-ortho",
        property: "halfHeight",
        value: "number",
        record: ["cameras", "ortho_half_height"],
    },
    {
        owner: "mesh",
        property: "visible",
        feature: "mesh:visible",
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "boolean" },
            undefinedOnly: true,
        },
        record: ["meshes", "visible.source_value()"],
        helperReturnsFreshData: true,
    },
    {
        owner: "mesh",
        property: "receiveShadows",
        value: "boolean",
        record: ["meshes", "receives_shadows"],
    },
    {
        // The flag the `pickable` assignment writes, undefined until one does.
        owner: "mesh",
        property: "pickable",
        feature: "mesh:pickable",
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "boolean" },
            undefinedOnly: true,
        },
        record: ["meshes", "pickable.source_value()"],
        helperReturnsFreshData: true,
    },
    {
        owner: "mesh",
        property: "renderOnTop",
        value: "boolean",
        record: ["meshes", "render_on_top"],
    },
    {
        // The pin's optional field: undefined until a program assigns it.
        owner: "mesh",
        property: "renderOrder",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "number" } },
        record: ["meshes", "render_order_value()"],
        nativeOptionalScalar: "double",
    },
    {
        owner: "texture",
        property: "texture",
        value: "texture",
        retag: true,
        alwaysTruthy: true,
    },
    {
        owner: "texture",
        property: "sampler",
        value: "gpu-sampler",
        dataType: { kind: "handle", handle: "gpu-sampler" },
        helper: "bbl::stored_texture_gpu_sampler",
        helperTakesEngine: true,
        reject: (owner) =>
            owner.dataType?.kind === "handle" &&
            owner.dataType.handle === "texture"
                ? undefined
                : "Texture2D.sampler is read off a stored texture handle.",
    },
    {
        owner: "mesh",
        property: "_topology",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "number" } },
        record: ["meshes", "topology_index"],
        nativeOptionalScalar: "double",
    },
    {
        owner: "mesh",
        property: "_primitiveFeatures",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "number" } },
        record: ["meshes", "primitive_features"],
        nativeOptionalScalar: "double",
    },
    {
        // The read retains the identity assigned to this mesh.
        owner: "mesh",
        property: "material",
        value: "material",
        record: ["meshes", "material"],
        carriesScenePbrMaterial: true,
        // `Mesh.material` is optional upstream, and a scene walking
        // `scene.meshes` guards on it before writing a material property,
        // because a mesh the loader built without one has none.
        optionalHandle: true,
    },
    {
        owner: "material",
        property: "_shadowCasterMaterial",
        value: "material",
        record: ["materials", "shadow_caster_material"],
        optionalHandle: true,
        impure: true,
    },
    {
        // A material's own `environmentIntensity`, absent where neither its
        // props nor a write gave it one.
        owner: "material",
        property: "environmentIntensity",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "number" } },
        record: ["materials", "source_environment_intensity"],
        nativeOptionalScalar: "double",
    },
    {
        // A PBR material's own `doubleSided`; materials whose props never
        // named it have none.
        owner: "material",
        property: "doubleSided",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "boolean" } },
        record: ["materials", "source_double_sided"],
        nativeOptionalScalar: "bool",
    },
    {
        owner: "material",
        property: "needAlphaBlending",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "boolean" } },
        helper: "bbl::shader_material_alpha_blending",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        knownPresent: (owner: Value) => owner.shaderVariant !== undefined,
    },
    {
        // `ShaderMaterial.depthWrite`, fixed at creation; another material has none.
        owner: "material",
        property: "depthWrite",
        value: "data",
        dataType: { kind: "optional", inner: { kind: "boolean" } },
        helper: "bbl::shader_material_depth_write",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        knownPresent: (owner: Value) => owner.shaderVariant !== undefined,
    },
    {
        // Material is the polymorphic source object, and every loader copies
        // its authored name onto it. A mapped walk over `scene.meshes` uses this
        // field to find one shared glTF material before mutating its texture.
        owner: "material",
        property: "name",
        value: "data",
        dataType: { kind: "string" },
        record: ["materials", "name"],
    },
    {
        // Albedo reads retain the actual producer arm and Texture2D identity.
        owner: "material",
        property: "baseColorTexture",
        value: "texture",
        textureStorage: "stored",
        helper: "bbl::material_source_texture",
        feature: "material:source-texture-read",
        helperTakesEngine: true,
        helperArgument: "bbl::MaterialTextureSlot::base_color",
        dataType: { kind: "handle", handle: "texture" },
        optionalFound: (ownerCpp, engineCpp) =>
            `bbl::material_texture_present(${engineCpp}, ${ownerCpp}, bbl::MaterialTextureSlot::base_color)`,
    },
    {
        // A loaded material's emissive Texture2D, in the albedo's identity space.
        owner: "material",
        property: "emissiveTexture",
        value: "texture",
        textureStorage: "stored",
        helper: "bbl::material_source_texture",
        feature: "material:source-texture-read",
        helperTakesEngine: true,
        helperArgument: "bbl::MaterialTextureSlot::emissive",
        dataType: { kind: "handle", handle: "texture" },
        optionalFound: (ownerCpp, engineCpp) =>
            `bbl::material_texture_present(${engineCpp}, ${ownerCpp}, bbl::MaterialTextureSlot::emissive)`,
    },
    ...(
        [
            ["baseColorFactor", "base_color_factor"],
            ["diffuseColor", "diffuse_color"],
        ] as const
    ).map(([property, slot]): PropertyRead => ({
        owner: "material",
        property,
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "vector", element: { kind: "number" } },
        },
        helper: "bbl::material_color",
        helperTakesEngine: true,
        helperArgument: `bbl::MaterialColorSlot::${slot}`,
        helperReturnsFreshData: true,
        ...(property === "diffuseColor"
            ? {
                  knownPresent: (owner: Value) =>
                      owner.standardMaterial === true,
              }
            : {}),
    })),
    {
        owner: "material",
        property: "diffuseTexture",
        value: "texture",
        textureStorage: "stored",
        helper: "bbl::material_source_texture",
        feature: "material:source-texture-read",
        helperTakesEngine: true,
        helperArgument: "bbl::MaterialTextureSlot::diffuse",
        dataType: { kind: "handle", handle: "texture" },
        optionalFound: (ownerCpp, engineCpp) =>
            `bbl::material_texture_present(${engineCpp}, ${ownerCpp}, bbl::MaterialTextureSlot::diffuse)`,
    },
    {
        owner: "material",
        property: "normalTexture",
        value: "texture",
        helper: "bbl::material_texture",
        helperTakesEngine: true,
        helperArgument: "bbl::MaterialTextureSlot::normal",
        textureStorage: "file",
        optionalFound: (ownerCpp, engineCpp) =>
            `${recordAt(`${engineCpp}.materials`, ownerCpp)}.normal_texture.has_image()`,
    },
    {
        owner: "material",
        property: "ormTexture",
        value: "texture",
        helper: "bbl::material_texture",
        helperTakesEngine: true,
        helperArgument: "bbl::MaterialTextureSlot::orm",
        textureStorage: "file",
        optionalFound: (ownerCpp, engineCpp) =>
            `${recordAt(`${engineCpp}.materials`, ownerCpp)}.metallic_roughness_texture.has_image()`,
    },
    {
        owner: "material",
        property: "emissiveTexture",
        value: "texture",
        helper: "bbl::material_texture",
        helperTakesEngine: true,
        helperArgument: "bbl::MaterialTextureSlot::emissive",
        textureStorage: "file",
        optionalFound: (ownerCpp, engineCpp) =>
            `${recordAt(`${engineCpp}.materials`, ownerCpp)}.emissive_texture.has_image()`,
    },
    {
        // The separate UV2 occlusion carrier. Unlike the other four slots its
        // subsequent reached write replaces it through the dedicated setter.
        owner: "material",
        property: "occlusionTexture",
        value: "texture",
        helper: "bbl::material_texture",
        helperTakesEngine: true,
        helperArgument: "bbl::MaterialTextureSlot::occlusion",
        textureStorage: "file",
        optionalFound: (ownerCpp, engineCpp) =>
            `${recordAt(`${engineCpp}.materials`, ownerCpp)}.occlusion_texture.has_image()`,
    },
    {
        // The corpus creates a generator, assigns it to its light, and then
        // reads it back off the light to register the casters -- so this
        // read has to resolve the same manifest entry the assignment stored.
        owner: "light",
        property: "shadowGenerator",
        value: "shadow-generator",
        record: ["lights", "shadow_generator"],
        carriesShadowGenerator: true,
    },
    {
        // The pin's `_config` is the generator's configuration, which the
        // native record keeps beside the generator's other fields.
        owner: "shadow-generator",
        property: "_config",
        value: "shadow-generator-config",
        retag: true,
    },
    {
        // Every family's render gate reads it each frame: a scene that sets
        // it forces the refresh for the frames it holds it.
        owner: "shadow-generator-config",
        property: "_forceRefreshEveryFrame",
        value: "boolean",
        record: ["shadow_generators", "force_refresh_every_frame"],
    },
    // The pin's public `ShadowGenerator` declares no member. These two are
    // internals the native generator has no value for.
    {
        owner: "shadow-generator",
        property: "_version",
        unsupported:
            "ShadowGenerator._version counts the pin's receiver-block publications; " +
            "a native generator keeps no such counter.",
    },
    {
        owner: "shadow-generator",
        property: "_shadowTaskState",
        unsupported:
            "ShadowGenerator._shadowTaskState is the pin's task state; its static-cache " +
            "refit gate is native cache state with no source value.",
    },
    {
        owner: "gamepad",
        property: "index",
        value: "number",
        helper: "bbl::gamepad_index",
        helperTakesEngine: true,
    },
    {
        owner: "gamepad",
        property: "connected",
        value: "boolean",
        helper: "bbl::gamepad_connected",
        helperTakesEngine: true,
    },
    {
        owner: "gamepad",
        property: "mapping",
        value: "string",
        helper: "bbl::gamepad_mapping",
        helperTakesEngine: true,
    },
    {
        owner: "gamepad",
        property: "axes",
        value: "data",
        dataType: { kind: "vector", element: { kind: "number" } },
        helper: "bbl::gamepad_axes",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
    },
    {
        owner: "gamepad",
        property: "buttons",
        value: "data",
        dataType: {
            kind: "vector",
            element: { kind: "handle", handle: "gamepad-button" },
        },
        helper: "bbl::gamepad_buttons",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
    },
    {
        owner: "gamepad-button",
        property: "pressed",
        value: "boolean",
        helper: "bbl::gamepad_button_pressed",
        helperTakesEngine: true,
    },
    {
        owner: "gamepad-button",
        property: "value",
        value: "number",
        helper: "bbl::gamepad_button_value",
        helperTakesEngine: true,
    },
    // A Touch snapshot (`bbl::DomTouch`).
    ...[...TOUCH_NUMBER_FIELDS].map(([property, field]): PropertyRead => ({
        owner: "touch",
        property,
        value: "number",
        dataType: { kind: "number" },
        field,
    })),
    {
        owner: "touch",
        property: "target",
        value: "data",
        dataType: { kind: "event-target" },
        field: "target",
    },
    ...[
        "radiusX",
        "radiusY",
        "rotationAngle",
        "altitudeAngle",
        "azimuthAngle",
        "touchType",
    ].map((property): RefusedProperty => ({
        owner: "touch",
        property,
        unsupported: `SDL finger events report no contact geometry or stylus state, so Touch.${property} is not lowered.`,
    })),
    {
        // Read as plain data, which is what lets `g.name !== "swimming"`
        // compile through the ordinary comparison path.
        owner: "animation-group",
        property: "name",
        value: "data",
        dataType: { kind: "string" },
        record: ["animation_groups", "name"],
    },
    ...(
        [
            ["duration", "duration"],
            ["frameRate", "frame_rate"],
        ] as const
    ).map(([property, field]): PropertyRead => ({
        owner: "animation-group",
        property,
        value: "number",
        record: ["animation_groups", field],
    })),
    {
        // The `_camera` loader feature names each imported camera
        // `def.name ?? camera<index>`; a scene-created camera carries the
        // record default, the empty string, which no equality against a
        // scene's literal matches — the pin's undefined compares the same
        // way. This read is what the `.find` search loop tests.
        owner: "camera",
        property: "name",
        value: "data",
        dataType: { kind: "string" },
        record: ["cameras", "name"],
    },
    {
        // A pick answers with the id it read out of the one-pixel target,
        // so `hit` is a field of the value rather than a lookup.
        owner: "picking-info",
        property: "hit",
        value: "data",
        dataType: { kind: "boolean" },
        field: "hit",
    },
    ...(
        [
            ["bu", "bu"],
            ["bv", "bv"],
            ["faceId", "face_id"],
            ["thinInstanceIndex", "thin_instance_index"],
            ["distance", "distance"],
        ] as const
    ).map(([property, field]): PropertyRead => ({
        owner: "picking-info",
        property,
        value: "data",
        dataType: { kind: "number" },
        field,
    })),
    {
        // Upstream `pickedMesh` is the node object itself, and both kinds
        // that can be hit carry a name. This port keeps meshes and clouds
        // in separate collections, so the pick resolves the identity once
        // and the value carries it: the retag reads nothing, and the one
        // member the reached slice asks for is below.
        owner: "picking-info",
        property: "pickedMesh",
        value: "picked-node",
        retag: true,
        optionalFound: (ownerCpp) =>
            `(${ownerCpp}.picked_kind != bbl::PickedNodeKind::none)`,
    },
    {
        owner: "picked-node",
        property: "name",
        value: "data",
        dataType: { kind: "string" },
        helper: "bbl::picked_node_name",
    },
    {
        owner: "picking-info",
        property: "pickedPoint",
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "tuple", arity: 3 },
        },
        helper: "bbl::picked_point",
        // `picked_point` BUILDS its nullable from the record's own array, so
        // the value is owned rather than aliased storage. Without this a
        // `const point = info.pickedPoint` after the pin's own null guard
        // binds a C++ reference into the helper's returned temporary and
        // reads freed memory afterwards -- which scene 113 caught as a pick
        // point that alternated between two values run to run while every
        // input to it stayed bit-identical.
        helperReturnsFreshData: true,
    },
    {
        // The pinned Mesh name — see MeshRecord::name for who fills it.
        owner: "mesh",
        property: "name",
        value: "data",
        dataType: { kind: "string" },
        record: ["meshes", "name"],
    },
    {
        // TransformNode is the pin's SceneNode alias and carries the factory name
        // exactly like Mesh does.
        owner: "transform-node",
        property: "name",
        value: "data",
        dataType: { kind: "string" },
        record: ["transform_nodes", "name"],
    },
    {
        // Node.parent is the same nullable object reference installed by
        // setParent; the zero handle is the native null state.
        owner: "mesh",
        property: "parent",
        value: "mesh",
        record: ["meshes", "parent"],
        optionalHandle: true,
        feature: "mesh:parenting",
    },
    ...(
        [
            ["_cpuPositions", "positions", "f32array", true],
            ["_cpuNormals", "normals", "f32array", true],
            ["_cpuUvs", "uvs", "f32array", true],
            ["_cpuIndices", "indices", "u32array", true],
            // The pin stores these absent as `undefined` from a factory call
            // that omits them and as `null` once retained geometry lacks
            // them: one absent state, which a read telling the two apart
            // refuses.
            ["_cpuUv2s", "uvs2", "f32array", false],
            ["_cpuTangents", "tangents", "f32array", false],
            ["_cpuColors", "colors", "f32array", false],
        ] as const
    ).map(([property, member, kind, undefinedOnly]): PropertyRead => ({
        owner: "mesh",
        property,
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind },
            ...(undefinedOnly ? { undefinedOnly: true } : {}),
        },
        helper: "bbl::mesh_cpu_stream_owner",
        helperArgument: `&bbl::MeshCpuStreams::${member}`,
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        feature: "mesh:geometry-access",
    })),
    {
        owner: "mesh",
        property: "worldMatrix",
        value: "data",
        // Each lane is already rounded by the pin's Float32Array store.
        // The native container uses the common JS-number width so an
        // ArrayLike<number> helper can accept it alongside number[].
        dataType: { kind: "vector", element: { kind: "number" } },
        helper: "bbl::mesh_world_matrix_array",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        pinnedTypedArray: "f32",
        alwaysTruthy: true,
        feature: "mesh:geometry-access",
    },
    {
        owner: "transform-node",
        property: "worldMatrix",
        value: "data",
        dataType: { kind: "f32array" },
        helper: "bbl::transform_node_world_matrix_view",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        alwaysTruthy: true,
        feature: "mesh:geometry-access",
    },
    {
        owner: "scene-node",
        property: "worldMatrix",
        value: "data",
        dataType: { kind: "numberindex" },
        helper: "bbl::scene_node_world_matrix_view",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        alwaysTruthy: true,
        feature: "mesh:geometry-access",
    },
    {
        owner: "asset-root",
        property: "worldMatrix",
        value: "data",
        dataType: { kind: "vector", element: { kind: "number" } },
        helper: "bbl::asset_root_world_matrix_array",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        pinnedTypedArray: "f32",
        alwaysTruthy: true,
        feature: "mesh:geometry-access",
    },
    {
        owner: "mesh",
        property: "boundMin",
        value: "data",
        dataType: { kind: "vector", element: { kind: "number" } },
        helper: "bbl::mesh_bound_min_array",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        alwaysTruthy: true,
        feature: "mesh:geometry-access",
    },
    {
        owner: "mesh",
        property: "boundMax",
        value: "data",
        dataType: { kind: "vector", element: { kind: "number" } },
        helper: "bbl::mesh_bound_max_array",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        alwaysTruthy: true,
        feature: "mesh:geometry-access",
    },
    {
        // world-matrix-state.ts bumps the version when a transform component
        // changes value, on a new parent and with each ancestor's bump, and
        // polls a provider parent on read. `mark_mesh_dirty` bumps on every
        // write: the same change signal, a different number.
        owner: "mesh",
        property: "worldMatrixVersion",
        unsupported:
            "Mesh.worldMatrixVersion counts the pin's world-matrix invalidations; the native " +
            "mesh counts every transform write, including one that changes nothing.",
    },
    {
        // cloneMeshNode shares this owner; setThinInstances updates its fields.
        owner: "mesh",
        property: "thinInstances",
        value: "thin-instance-pool",
        record: ["meshes", "thin_instances"],
        feature: "mesh:thin-instances",
        // Undefined until a setter makes the pool; a member read off an
        // absent one throws the pin's TypeError (`thin_instance_data`).
        optionalPointer: true,
    },
    {
        // `ti.count` — the ACTIVE instance count, which every pinned helper
        // moves (add appends, remove swap-removes, the count setter assigns).
        // Read live off the record so a source that computes the last slot
        // from it sees what the previous call left.
        owner: "thin-instance-pool",
        property: "count",
        value: "number",
        helper: "bbl::thin_instance_count",
        feature: "mesh:thin-instances-dynamic",
    },
    {
        // `ti._version` (`CsmRefitCaster` declares it): the pool's change
        // counter, which every pinned thin-instance writer bumps.
        owner: "thin-instance-pool",
        property: "_version",
        value: "number",
        access: (pool) => `bbl::thin_instance_data(${pool}).version`,
        impure: true,
        feature: "mesh:thin-instances",
    },
    {
        owner: "thin-instance-pool",
        property: "matrices",
        value: "data",
        dataType: {
            kind: "union",
            members: [{ kind: "f32array" }, { kind: "f64array" }],
        },
        helper: "bbl::thin_instance_matrices",
        helperReturnsFreshData: true,
        feature: "mesh:thin-instances",
    },
    {
        // `ySort.enabled` — sprite-2d-y-sort.ts keeps the flag on the state it
        // returns, and `disableSprite2DYSort` is the only thing that clears it,
        // in the same call that detaches the state from its layer. So the live
        // question the port asks the layer is the same one, and reading it
        // rather than folding true is what keeps a scene that later disables
        // its layer honest.
        owner: "sprite-2d-y-sort",
        property: "enabled",
        value: "boolean",
        helper: "bbl::sprite_2d_y_sort_enabled",
        helperTakesEngine: true,
        feature: "sprite:2d-y-sort",
    },
    {
        owner: "hierarchy-instance-pool",
        property: "count",
        value: "number",
        record: ["hierarchy_instance_pools", "count"],
        feature: "mesh:thin-instances-dynamic",
    },
    {
        owner: "scene",
        property: "clearColor",
        value: "color4",
        field: "clear_color",
    },
    {
        // The step each frame advances the scene's animation clock by,
        // in place of the frame's own delta where positive.
        owner: "scene",
        property: "fixedDeltaMs",
        value: "number",
        field: "fixed_delta_ms",
    },
    {
        owner: "scene",
        property: "camera",
        value: "camera",
        field: "camera",
        // SceneContext.camera is Camera | null and an empty native scene carries
        // invalid_handle. Publish the same presence contract as optional mesh and
        // material handles so bindings, guards, ??, and null comparisons all test
        // the handle before any camera-record access.
        optionalHandle: true,
    },
    {
        // How many times the scene has built and published its renderables.
        owner: "scene",
        property: "_renderableVersion",
        value: "number",
        dataType: { kind: "number" },
        helper: "bbl::scene_renderable_version",
        impure: true,
    },
    {
        // The pin exposes this only as an internal lifecycle sentinel: removal
        // arms it and a successful registration/rebuild clears it. Native's
        // topology version applies the rebuild synchronously at the next frame,
        // but retains the same observable pending/applied state.
        owner: "scene",
        property: "_rebuildHook",
        value: "boolean",
        field: "topology_rebuild_pending",
    },
    {
        owner: "render-target-texture",
        property: "rt",
        value: "render-target",
        field: "rt",
        carriesRenderTargetSignature: true,
    },
    {
        // `loadSplat`'s promise that the sort worker has produced its first
        // depth order. This runtime has no worker: the sort runs on the
        // frame's own thread before the draw that reads it
        // (`postSplatSortIfDirty` + `uploadPendingSplatOrder`, both in the
        // renderable's update hook), so every frame is already the state
        // this await is waiting for. Reached rather than ignored, so a
        // scene that never waits is not silently given the same guarantee.
        owner: "splat-mesh",
        property: "firstSortReady",
        value: "void",
        barrier: true,
    },
    {
        owner: "splat-mesh",
        property: "splatsData",
        value: "data",
        dataType: { kind: "arraybuffer" },
        helper: "bbl::splat_data",
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        feature: "loader:splat-data",
        alwaysTruthy: true,
    },
    {
        // Which attachment `rtt.ts` hands back is the target's own fact,
        // decided by the format it declared; the texture read off it is
        // that attachment, so it inherits the answer rather than being
        // asked again downstream.
        owner: "render-target-texture",
        property: "texture",
        value: "render-texture",
        field: "texture",
        carriesRenderTextureAspect: true,
    },
    {
        owner: "render-target-texture",
        property: "depthTexture",
        value: "render-texture",
        field: "depth_texture",
        renderTextureAspect: "depth",
        optionalFound: (owner) =>
            `${owner}.depth_texture.target.value != bbl::invalid_handle`,
    },
    // SceneColorGrab's live getters: null until the task's frame graph
    // built it, and a new identity whenever the task rebuilds.
    ...(
        [
            ["texture", "bbl::transmission_grab_texture"],
            ["depthTexture", "bbl::transmission_grab_depth_texture"],
        ] as const
    ).map(([property, helper]): PropertyRead => ({
        owner: "transmission-grab",
        property,
        value: "data",
        dataType: {
            kind: "optional",
            inner: { kind: "handle", handle: "texture" },
        },
        helper,
        helperTakesEngine: true,
        helperReturnsFreshData: true,
        // The grab's texture is a render target's facade.
        feature: RENDER_TARGET_FACADE_FEATURE,
    })),
];

const propertyRulesByKey = indexRules(propertyRules);

/** Whether a rule claims `property` on `owner` objects. */
export function hasPropertyRule(owner: ValueKind, property: string): boolean {
    return propertyRulesByKey.has(ruleKey(owner, property));
}

/**
 * The native field a camera property stores into, or undefined when the
 * property is not one of them.
 *
 * Writes go through `assignments.ts`, but they name the same fields, and
 * the map used to be restated at each write site: `camera.speed = 2`
 * compiled while `scene.camera.speed = 2` was refused as an unsupported
 * camera property, purely because one copy listed fewer names than the
 * other. Reads and writes now agree by construction.
 */
export function cameraRecordField(property: string): string | undefined {
    const stored = cameraRecordRule(property);
    return stored && !stored.optional ? stored.field : undefined;
}

/** A camera property's native record field. */
export interface CameraRecordField {
    readonly field: string;
    /** Absent until written (`std::optional`): a limit. */
    readonly optional: boolean;
}

const CAMERA_RECORD_FIELDS: ReadonlyMap<string, CameraRecordField> = (() => {
    const fields = new Map<string, CameraRecordField>();
    for (const rule of propertyRules) {
        const field = "record" in rule ? rule.record?.[1] : undefined;
        if (
            rule.owner !== "camera" ||
            field === undefined ||
            rule.property === "worldMatrixVersion"
        )
            continue;
        const optional =
            "nativeOptionalScalar" in rule &&
            rule.nativeOptionalScalar !== undefined;
        if (!fields.has(rule.property))
            fields.set(rule.property, { field, optional });
    }
    return fields;
})();

/** The native record field a camera property stores into, with whether it may be absent. */
export function cameraRecordRule(
    property: string,
): CameraRecordField | undefined {
    return CAMERA_RECORD_FIELDS.get(property);
}

/** A primitive stored on the handle value itself has no resource setter. */
export function isDirectDataProperty(
    owner: ValueKind,
    property: string,
): boolean {
    const rule = ruleFor(propertyRulesByKey, { kind: owner }, property);
    return (
        rule !== undefined &&
        "field" in rule &&
        rule.field !== undefined &&
        rule.value === "data"
    );
}

/**
 * The compiler surface `readProperty` needs. Kept to what a field lookup
 * uses, so the table cannot grow a dependency on statement lowering.
 */
export interface PropertyContext extends Pick<
    LoweringServices,
    | "requireEngine"
    | "reachFeature"
    | "reachJsData"
    | "admissions"
    | "fail"
    | "sceneManifest"
    | "dataValue"
    | "noteImpureRead"
    | "checker"
> {}

/**
 * Resolves a declared property read, or returns undefined when no rule
 * claims the pair, so the caller can try the readings that are not field
 * lookups.
 */
export function readCallableProperty(
    context: PropertyContext,
    owner: Value,
    property: string,
    expression: ts.Node,
): Value | undefined {
    const rule = ruleFor(propertyRulesByKey, owner, property);
    if (!rule || !("dataType" in rule) || rule.dataType?.kind !== "function")
        return undefined;
    return readProperty(context, owner, property, expression);
}

/**
 * Whether an array read's value reaches no writable alias: it is indexed
 * on the spot, or typed readonly where it flows (an assertion or the
 * contextual type of its use).
 */
function readsWithoutMutableAlias(
    checker: ts.TypeChecker,
    read: ts.Node,
): boolean {
    const use = outermostWrapper(read);
    const parent = use.parent;
    if (
        ts.isElementAccessExpression(parent) &&
        parent.expression === use &&
        !(ts.isBinaryExpression(parent.parent) && parent.parent.left === parent)
    )
        return true;
    const readonly = (type: ts.Type | undefined): boolean => {
        if (!type) return false;
        const parts = presentMembers(type);
        return (
            parts.length > 0 &&
            parts.every((part) => {
                const shape = arrayShape(checker, part);
                return shape !== undefined && !shape.mutable;
            })
        );
    };
    // The outermost assertion types the value; `satisfies` keeps its type.
    const assertion = wrappersAround(read).filter(isTypeAssertion).at(-1);
    if (assertion) return readonly(checker.getTypeFromTypeNode(assertion.type));
    return ts.isExpression(use) && readonly(checker.getContextualType(use));
}

/**
 * The material facts a read of a mesh's `material` carries from its owner
 * (`carriesScenePbrMaterial`): the scene PBR material or the Standard
 * family the mesh was given, else, on a mesh no scene record names, a
 * loaded asset's PBR material.
 */
export function carriedMaterialFacts(
    owner: Value,
): Pick<
    Value,
    | "scenePbrMaterialIndex"
    | "standardMaterial"
    | "assetPbrMaterial"
    | "assetWholeMeshList"
> {
    return {
        ...(owner.scenePbrMaterialIndex !== undefined
            ? { scenePbrMaterialIndex: owner.scenePbrMaterialIndex }
            : {}),
        ...(owner.standardMaterial ? { standardMaterial: true as const } : {}),
        ...(owner.kind === "mesh" &&
        owner.sceneMeshIndex === undefined &&
        owner.scenePbrMaterialIndex === undefined &&
        !owner.standardMaterial
            ? {
                  assetPbrMaterial: true as const,
                  // The container a proven whole-list walk is visiting, when this
                  // mesh came from one. A loaded material has no scene-side record
                  // to stamp, so this is the only compile-time identity a setter
                  // reaching it has: the document whose materials compose.
                  ...(owner.assetWholeMeshList
                      ? { assetWholeMeshList: owner.assetWholeMeshList }
                      : {}),
              }
            : {}),
    };
}

export function readProperty(
    context: PropertyContext,
    owner: Value,
    property: string,
    /**
     * Where to report a refusal. Usually the property access, but a
     * destructuring element names the same properties.
     */
    expression: ts.Node,
): Value | undefined {
    if (owner.kind === "task" && owner.postProcessComposite) {
        const composite = owner.postProcessComposite;
        const accessor = compositeScalarAccessors(composite.intrinsic, [
            property,
        ]).find((entry) => entry.property === property);
        if (accessor) {
            context.sceneManifest.recordCompositeScalarAccess(
                composite,
                property,
            );
            const engineCpp = context.requireEngine(owner, expression);
            return {
                kind: "number",
                cpp: compositeScalarCpp(
                    composite.compositeIndex,
                    property,
                    engineCpp,
                    owner.cpp,
                ),
                engineCpp,
                impure: true,
            };
        }
    }
    const rule = ruleFor(propertyRulesByKey, owner, property);
    if (!rule) {
        return undefined;
    }
    if ("unsupported" in rule) {
        context.fail(expression, rule.unsupported);
    }
    const rejection = rule.reject?.(owner);
    if (rejection) {
        context.fail(expression, rejection);
    }
    const originalExpression = ts.getOriginalNode(expression);
    const parent = originalExpression.parent;
    const simpleWriteTarget =
        parent &&
        ts.isBinaryExpression(parent) &&
        parent.left === originalExpression &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    if (
        rule.nativeOptionalScalar &&
        parent &&
        ((ts.isBinaryExpression(parent) &&
            parent.left === originalExpression &&
            isAssignmentOperator(parent.operatorToken.kind)) ||
            ((ts.isPrefixUnaryExpression(parent) ||
                ts.isPostfixUnaryExpression(parent)) &&
                parent.operand === originalExpression))
    ) {
        // This read is a value conversion; the resource setter owns writes.
        return undefined;
    }
    if (
        rule.feature &&
        !(rule.feature === "material:source-texture-read" && simpleWriteTarget)
    ) {
        context.reachFeature(rule.feature, expression);
    }
    if (rule.helperReturnsFreshData) {
        context.reachJsData();
    }
    if (
        owner.kind === "material" &&
        (property === "baseColorFactor" || property === "diffuseColor")
    ) {
        // Assignment probing asks the property table for the LHS shape too;
        // replacing that property does not read its previous array value.
        if (!simpleWriteTarget) {
            context.admissions.noteMaterialColorRead(
                property,
                readsWithoutMutableAlias(context.checker, originalExpression),
            );
        }
    }
    // An engine handle names itself; anything else carries the engine it
    // was created from, so the value read out of it stays resolvable.
    const engineCpp = owner.kind === "engine" ? owner.cpp : owner.engineCpp;
    const shadowGeneratorIndex =
        owner.kind === "light"
            ? owner.lightIdentity?.shadowGeneratorIndex
            : owner.shadowGeneratorIndex;
    const dataType =
        rule.dataType?.kind === "optional" && rule.knownPresent?.(owner)
            ? rule.dataType.inner
            : rule.dataType;
    if (rule.impure) context.noteImpureRead();
    const read = (cpp: string): Value =>
        dataType?.kind === "promise"
            ? context.dataValue(cpp, dataType)
            : valueForKind(rule.value, {
                  cpp:
                      dataType !== rule.dataType
                          ? `(*${cpp})`
                          : rule.nativeOptionalScalar
                            ? `([](const auto& value) { return value ? bbl::js::Nullable<${rule.nativeOptionalScalar}>{*value} : bbl::js::Nullable<${rule.nativeOptionalScalar}>{}; })(${cpp})`
                            : cpp,
                  ...(dataType ? { dataType } : {}),
                  ...(rule.textureStorage
                      ? { textureStorage: rule.textureStorage }
                      : {}),
                  ...(engineCpp ? { engineCpp } : {}),
                  ...(rule.value === "picked-node" && owner.pickingEngineKnown
                      ? { pickingEngineKnown: true as const }
                      : {}),
                  ...(rule.carriesScenePbrMaterial
                      ? carriedMaterialFacts(owner)
                      : {}),
                  ...(rule.carriesShadowGenerator &&
                  shadowGeneratorIndex !== undefined
                      ? { shadowGeneratorIndex }
                      : {}),
                  ...(rule.carriesNodeParticleSet &&
                  owner.nodeParticleSetIndex !== undefined
                      ? { nodeParticleSetIndex: owner.nodeParticleSetIndex }
                      : {}),
                  ...(rule.impure ||
                  (owner.kind === "camera" && rule.value === "number")
                      ? { impure: true as const }
                      : {}),
                  ...(rule.optionalHandle
                      ? {
                            optionalFoundCpp: handleFoundCpp(cpp),
                        }
                      : {}),
                  ...(rule.optionalPointer
                      ? {
                            optionalFoundCpp: `static_cast<bool>(${cpp})`,
                        }
                      : {}),
                  ...(rule.optionalFound
                      ? {
                            optionalFoundCpp: rule.optionalFound(
                                owner.cpp,
                                engineCpp,
                            ),
                        }
                      : {}),
                  ...(rule.alwaysTruthy ? { truthinessCpp: "true" } : {}),
                  ...(rule.helperReturnsFreshData
                      ? { freshData: true as const }
                      : {}),
                  ...(rule.carriesRenderTextureAspect
                      ? {
                            ...(owner.isDepthTexture
                                ? { isDepthTexture: owner.isDepthTexture }
                                : {}),
                            ...(owner.renderTextureSource
                                ? {
                                      renderTextureSource:
                                          owner.renderTextureSource,
                                  }
                                : {}),
                        }
                      : {}),
                  ...(rule.renderTextureAspect === "depth"
                      ? {
                            isDepthTexture: true as const,
                            renderTextureSource: "render-target" as const,
                        }
                      : {}),
                  ...(rule.carriesRenderTargetSignature &&
                  owner.renderTargetSignature
                      ? { renderTargetSignature: owner.renderTargetSignature }
                      : {}),
              });
    if (rule.record || rule.field) {
        return read(
            nativeLocation(
                rule,
                owner.cpp,
                rule.record ? context.requireEngine(owner, expression) : "",
            ),
        );
    }
    if (rule.access) return read(rule.access(owner.cpp));
    if (rule.helper)
        return read(
            helperCallCpp(
                rule,
                rule.helper,
                owner.cpp,
                rule.helperTakesEngine
                    ? context.requireEngine(owner, expression)
                    : "",
            ),
        );
    if (rule.barrier) {
        return read("");
    }
    return read(owner.cpp);
}

/** A bare MeshHandle can carry only the entry's statically known engine.
 * Its lexical aliases may have different emitted names. A data-transported
 * picking result's checked owner must prove to be that engine. */
export function pickedMeshHandle(
    context: Pick<
        LoweringServices,
        "fail" | "defaultEngine" | "requireDefaultEngine"
    >,
    value: Value,
    site: ts.Node,
): { cpp: string; engineCpp: string } {
    if (value.engineCpp && value.pickingEngineKnown)
        return {
            cpp: `bbl::picked_mesh(${value.cpp})`,
            engineCpp: value.engineCpp,
        };
    if (context.defaultEngine() === undefined)
        context.fail(
            site,
            "A data-transported PickingInfo becomes a bare Mesh handle only of the entry's engine; " +
                "read pickedMesh.name or getPickedNormal from the result so its checked engine owner travels with it.",
        );
    const engine = context.requireDefaultEngine(site);
    return {
        cpp: `bbl::picked_mesh(${value.cpp}, ${engine})`,
        engineCpp: engine,
    };
}

/**
 * What property-access lowering reads of the compiler: the surfaces its
 * special readers take, and the further members it reads itself.
 */
interface PropertyAccessContext
    extends
        PropertyContext,
        PhysicsIntrinsicContext,
        CanvasContext,
        BrowserFileContext,
        BrowserGlobalContext,
        TextSurfaceContext,
        NodeInputContext,
        Pick<
            LoweringServices,
            | "captureManagedClosureLines"
            | "ensureDefaultRenderTask"
            | "browserErasure"
            | "moduleNamespaces"
            | "classLowerer"
            | "defaultEngine"
            | "deferredCapabilities"
            | "emitDiscardedValue"
            | "handleCollections"
            | "optionalChainStop"
            | "platformDocumentHidden"
            | "program"
            | "sharedClosures"
            | "useNativeValue"
        > {
    /** Bound only while lowering a platform visibility callback body. */
    readonly platformDocumentHiddenCpp: string | undefined;
    /** Platform owner for an entry that has no source-created engine. */
    readonly presentationHostCpp: string | undefined;
    readonly ui: UiProjection;
    readonly windowProperties: WindowProperties;
    readonly engineObjectProperties: EngineObjectProperties;
    compileRecordGetter(
        owner: Value,
        accessor: ts.GetAccessorDeclaration,
    ): Value;
    enumMemberValue(expression: ts.PropertyAccessExpression): Value | undefined;
}

/** JavaScript's TypeError message for an access through an absent receiver. */
export function absentReceiverMessage(
    absence: "undefined" | "null" | "null or undefined",
    member: string | undefined,
    write = false,
): string {
    const reading =
        member === undefined
            ? ""
            : ` (${write ? "setting" : "reading"} '${member}')`;
    return `Cannot ${write ? "set" : "read"} properties of ${absence}${reading}`;
}

/** The modifier keys keyboard, mouse and touch events report (`bbl::PlatformModifierKeys`). */
const MODIFIER_FIELDS = new EmissionMap<string, string>([
    ["shiftKey", "shift_key"],
    ["ctrlKey", "ctrl_key"],
    ["altKey", "alt_key"],
    ["metaKey", "meta_key"],
]);
const KEY_EVENT_FIELDS = new EmissionMap<string, string>([
    ["repeat", "repeat"],
    ...MODIFIER_FIELDS,
    ["isComposing", "is_composing"],
]);
/** TouchEvent's lists and their `bbl::DomTouchListKind`. */
export const TOUCH_EVENT_LISTS: ReadonlyMap<string, string> = new Map([
    ["touches", "Touches"],
    ["targetTouches", "TargetTouches"],
    ["changedTouches", "ChangedTouches"],
]);

/**
 * A TouchEvent member of a base Event view: a list, made once per event
 * (`bbl::dom_touch_list`), or a modifier key. Undefined for other members.
 */
function touchEventMember(
    context: Pick<LoweringServices, "reachJsData" | "dataLowerer">,
    owner: Value,
    property: string,
): Value | undefined {
    const payload = `${owner.cpp}.as<bbl::PlatformTouchEvent>()`;
    const list = TOUCH_EVENT_LISTS.get(property);
    if (list) {
        context.reachJsData();
        return context.dataLowerer.leafValue(
            `bbl::dom_touch_list(${payload}, bbl::DomTouchListKind::${list})`,
            touchListDataType(),
        );
    }
    const modifier = MODIFIER_FIELDS.get(property);
    return modifier
        ? { kind: "boolean", cpp: `${payload}.${modifier}` }
        : undefined;
}
/** The numbers an event's dispatch state holds, by DOM member. */
/** A MessageEvent's own members, beyond Event's. */
const MESSAGE_EVENT_MEMBERS: ReadonlySet<string> = new Set([
    "data",
    "origin",
    "lastEventId",
    "source",
    "ports",
]);
const DOM_EVENT_NUMBERS: ReadonlyMap<string, string> = new Map([
    ["eventPhase", "phase"],
    ["timeStamp", "time_stamp"],
]);
const DOM_EVENT_FLAGS = new EmissionMap<string, string>([
    ["bubbles", "bubbles"],
    ["cancelable", "cancelable"],
    ["composed", "composed"],
    ["isTrusted", "trusted"],
]);
/** A mouse event's number members and their `bbl::PlatformMouseEvent` fields. */
const MOUSE_EVENT_NUMBERS: ReadonlyMap<string, string> = new Map([
    ["button", "button"],
    ["buttons", "buttons"],
    ["clientX", "client_x"],
    ["clientY", "client_y"],
    ["offsetX", "client_x"],
    ["offsetY", "client_y"],
    ["movementX", "movement_x"],
    ["movementY", "movement_y"],
    ["deltaX", "delta_x"],
    ["deltaY", "delta_y"],
    ["detail", "detail"],
    ["screenX", "screen_x"],
    ["screenY", "screen_y"],
]);
/**
 * A platform event member its native event holds: its field, its kind (an
 * `integer`, unsigned, read as a number), and the payload accessor it is
 * read through (`mouse_payload()`, `pointer_payload()`), which throws on an
 * event of another payload.
 */
export interface PlatformEventMember {
    readonly field: string;
    /** A `touch-list`'s field is its `bbl::DomTouchListKind`. */
    readonly kind: "number" | "integer" | "boolean" | "string" | "touch-list";
    readonly payload?: "mouse" | "pointer";
}
/** A mouse or pointer event's members (`bbl::PlatformMouseEvent`) beyond its input payload's. */
export const MOUSE_EVENT_MEMBERS: ReadonlyMap<string, PlatformEventMember> =
    new Map<string, PlatformEventMember>([
        [
            "pointerType",
            { field: "pointer_type", kind: "string", payload: "pointer" },
        ],
        [
            "isPrimary",
            { field: "is_primary", kind: "boolean", payload: "pointer" },
        ],
        [
            "pointerId",
            { field: "pointer_id", kind: "number", payload: "pointer" },
        ],
        ["pressure", { field: "pressure", kind: "number", payload: "pointer" }],
        ...[...MODIFIER_FIELDS].map(
            ([member, field]): [string, PlatformEventMember] => [
                member,
                { field, kind: "boolean", payload: "mouse" },
            ],
        ),
        ...[...MOUSE_EVENT_NUMBERS].map(
            ([member, field]): [string, PlatformEventMember] => [
                member,
                { field, kind: "number", payload: "mouse" },
            ],
        ),
    ]);
/** A keyboard event's members (`bbl::PlatformKeyboardEvent`). */
export const KEYBOARD_EVENT_MEMBERS: ReadonlyMap<string, PlatformEventMember> =
    new Map<string, PlatformEventMember>([
        ...[...KEY_EVENT_FIELDS].map(
            ([member, field]): [string, PlatformEventMember] => [
                member,
                { field, kind: "boolean" },
            ],
        ),
        ["code", { field: "code", kind: "string" }],
        ["key", { field: "key", kind: "string" }],
        ["location", { field: "location", kind: "integer" }],
    ]);
/**
 * A touch event's members (`bbl::PlatformTouchEvent`): its lists, each by
 * its `bbl::DomTouchListKind` (`TOUCH_EVENT_LISTS`), and its modifier keys.
 */
export const TOUCH_EVENT_MEMBERS: ReadonlyMap<string, PlatformEventMember> =
    new Map<string, PlatformEventMember>([
        ...[...TOUCH_EVENT_LISTS].map(
            ([member, field]): [string, PlatformEventMember] => [
                member,
                { field, kind: "touch-list" },
            ],
        ),
        ...[...MODIFIER_FIELDS].map(
            ([member, field]): [string, PlatformEventMember] => [
                member,
                { field, kind: "boolean" },
            ],
        ),
    ]);
/** A platform event member's read off `event` (`PlatformEventMember`). */
export function platformEventMemberRead(
    event: string,
    member: PlatformEventMember,
): string {
    return `${event}${member.payload ? `.${member.payload}_payload()` : ""}.${member.field}`;
}
/** Computed style reads and the CSS properties they name. */
const UI_COMPUTED_STYLES: ReadonlyMap<string, string> = new Map([
    ["display", "display"],
    ["opacity", "opacity"],
    ["transform", "transform"],
    ["visibility", "visibility"],
    ["zIndex", "z-index"],
    ["boxSizing", "box-sizing"],
    ["paddingTop", "padding-top"],
    ["paddingRight", "padding-right"],
    ["paddingBottom", "padding-bottom"],
    ["paddingLeft", "padding-left"],
    ["borderTopWidth", "border-top-width"],
    ["borderRightWidth", "border-right-width"],
    ["borderBottomWidth", "border-bottom-width"],
    ["borderLeftWidth", "border-left-width"],
]);

/**
 * The refusal of a computed style read `property` names, listing the
 * represented ones as a member read (`zIndex`) or a property name
 * (`z-index`) spells them.
 */
export function unrepresentedComputedStyle(
    property: string,
    spelling: "member" | "property",
): string {
    const names = [...UI_COMPUTED_STYLES].map(([member, name]) =>
        spelling === "member" ? member : name,
    );
    return `Computed style '${property}' is not represented; ${names.join(", ")} and custom properties are.`;
}
/**
 * A computed style read of a CSS property name: one of the represented
 * properties, or a custom property, whose computed value is its specified
 * text with var() substituted.
 */
export function uiComputedStyleRead(
    engine: string,
    element: string,
    name: string,
    cppString: (text: string) => string,
): Value | undefined {
    if (
        !name.startsWith("--") &&
        ![...UI_COMPUTED_STYLES.values()].includes(name)
    )
        return undefined;
    return {
        kind: "string",
        cpp: `bbl::ui_computed_style(${engine}, ${element}, ${cppString(name)})`,
        dataType: { kind: "string" },
        freshData: true,
        impure: true,
    };
}

/** Whether a member names a retained element's tree read (`ui_tree_element`). */
export function isUiTreeRead(name: string): boolean {
    return UI_TREE_READS.has(name);
}

/** `element.<name>` of a tree read (`parentNode`): the `std::optional` element; undefined for another member. */
export function uiTreeReadCpp(
    engine: string,
    element: string,
    name: string,
): string | undefined {
    const read = UI_TREE_READS.get(name);
    return (
        read &&
        `bbl::ui_tree_element(${engine}, ${element}, bbl::UiTreeRead::${read})`
    );
}

/** Element tree reads and their `bbl::UiTreeRead` arms. */
const UI_TREE_READS: ReadonlyMap<string, string> = new Map([
    ["parentElement", "Parent"],
    // A retained element's parent node is an element: the document node
    // above the root element is not one the native tree holds.
    ["parentNode", "Parent"],
    ["firstElementChild", "FirstChild"],
    ["lastElementChild", "LastChild"],
    ["previousElementSibling", "PreviousSibling"],
    ["nextElementSibling", "NextSibling"],
    ["firstChild", "FirstNode"],
    ["lastChild", "LastNode"],
    ["previousSibling", "PreviousNode"],
    ["nextSibling", "NextNode"],
]);

/**
 * A number, boolean, string or enum read from storage: the reads an
 * optional chain selects against a default. A value generation already
 * knows reads no storage, so it needs no guard.
 */
function isStoredPrimitiveRead(value: Value): boolean {
    const primitive =
        value.kind === "number" ||
        value.kind === "boolean" ||
        value.kind === "string" ||
        (value.kind === "data" &&
            (value.dataType?.kind === "number" ||
                value.dataType?.kind === "boolean" ||
                value.dataType?.kind === "string" ||
                value.dataType?.kind === "enum"));
    return (
        primitive &&
        value.staticNumber === undefined &&
        value.staticString === undefined &&
        value.staticBoolean === undefined
    );
}

/** Property access on every owner the compiler represents. */
export class PropertyAccessLowerer {
    constructor(private readonly context: PropertyAccessContext) {}

    /**
     * A class method read as a value: method values are unsupported, though
     * a call, test or comparison reads it (`valueUse`). `method` is what
     * the read names, through the class of a kept instance where known.
     */
    private refuseMethodValue(
        expression: ts.PropertyAccessExpression,
        method = accessedPropertySymbol(this.context.checker, expression)
            ?.valueDeclaration,
    ): void {
        if (
            method &&
            ts.isMethodDeclaration(method) &&
            ts.isClassLike(method.parent) &&
            valueUse(expression).kind !== "read"
        )
            this.context.fail(
                expression,
                `Method '${expression.name.text}' is read as a value; method values are unsupported (call it, or call it in an arrow).`,
            );
    }

    /**
     * Whether a compile-time record that lacks `property` reads it as
     * `undefined`, by a member, a keyed or a destructuring `read` of a
     * record of `ownerType`. Object literals omit optional fields entirely,
     * and the record keeps that absence as JavaScript's `undefined`. The
     * read refuses only where the type requires the property: it is
     * undefined where the type declares the property optional or requires
     * no such property (an untyped value, a union one of whose arms lacks
     * it), and where the read's own type admits an absent value. A
     * narrowing does not change which record a name holds: a name declared
     * as a union one of whose arms lacks the property may hold that arm's
     * record under a test generation does not settle. A class instance
     * keeps its class's members, and every object Object.prototype's.
     */
    public absentPropertyReadsUndefined(
        owner: Value,
        ownerType: ts.Type,
        property: string,
        read: ts.Node,
    ): boolean {
        const readType = this.context.checker.getTypeAtLocation(read);
        if (nullability(readType).undefined) return true;
        const declaredProperty = this.context.checker
            .getNonNullableType(ownerType)
            .getProperty(property);
        if (
            declaredProperty !== undefined
                ? (declaredProperty.flags & ts.SymbolFlags.Optional) !== 0
                : !owner.classDeclaration &&
                  AbsentRecordProperties.omittable(property)
        )
            return true;
        const named =
            ts.isPropertyAccessExpression(read) ||
            ts.isElementAccessExpression(read)
                ? this.context.unwrap(read.expression)
                : undefined;
        const symbol =
            named && ts.isIdentifier(named)
                ? this.context.symbols.valueSymbol(named)
                : undefined;
        if (
            symbol &&
            !owner.classDeclaration &&
            AbsentRecordProperties.omittable(property) &&
            presentMembers(this.context.checker.getTypeOfSymbol(symbol)).some(
                (arm) => !arm.getProperty(property),
            )
        )
            return true;
        const declared = this.context.dataLowerer.dataTypeAt(read);
        return (
            declared?.kind === "optional" ||
            (declared?.kind === "function" &&
                unionMembers(readType).some((member) =>
                    holdsOnly(member, ["null", "undefined"]),
                ))
        );
    }

    /**
     * A read through an absent receiver, after the operands JavaScript
     * evaluates first: its TypeError, typed as the value `node` would have
     * produced. `member` is the key, when generation knows it.
     */
    public absentReceiverRead(
        node: ts.Expression,
        absence: "undefined" | "null",
        member?: string,
    ): Value {
        const message = this.context.cppString(
            absentReceiverMessage(absence, member),
        );
        this.context.reachJsData();
        const result = this.context.checker.getTypeAtLocation(node);
        // A read typed `unknown` is the dynamic value it would have held.
        const type = this.context.dataTypes.orDynamicJsonTypes(() =>
            this.context.dataLowerer.dataTypeAt(node),
        );
        if (type?.kind === "json") this.context.reachFeature("data:json", node);
        if (type)
            return this.context.dataLowerer.leafValue(
                `bbl::js::absent_receiver_read<${this.context.dataTypes.cppType(type)}>(${message})`,
                type,
            );
        if (isVoid(result) || (result.flags & ts.TypeFlags.Never) !== 0)
            return {
                kind: "void",
                cpp: `bbl::js::throw_nullish_access(${message})`,
            };
        return this.context.fail(
            node,
            "A read through an absent receiver requires a represented result type.",
        );
    }

    /**
     * An event target narrowed to an element interface, read through the
     * element's property lowering.
     */
    public narrowedTargetProperty(
        owner: Value,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const extension = this.context.windowProperties.readFromValue(
            owner,
            expression,
        );
        if (extension) return extension;
        const property = expression.name.text;
        if (
            (owner.kind === "ui-element" ||
                owner.domEventTargetCpp ||
                owner.dataType?.kind === "event-target") &&
            ["ownerDocument", "defaultView", "document"].includes(property)
        ) {
            const target = eventTargetCpp(
                this.context,
                owner,
                expression.expression,
            );
            if (property === "ownerDocument") {
                const sourceType =
                    this.context.checker.getTypeAtLocation(expression);
                if ((sourceType.flags & ts.TypeFlags.Null) !== 0) {
                    this.context.emit({
                        kind: "expression",
                        code: `static_cast<void>(bbl::dom_document_owner(${target}));`,
                    });
                    return { kind: "json-null", cpp: "nullptr" };
                }
                const type = this.context.dataTypes.fromTsType(
                    sourceType,
                    expression,
                );
                const cpp = `bbl::dom_owner_document(${target})`;
                return this.context.dataLowerer.leafValue(
                    type?.kind === "optional" ? cpp : `(${cpp}).value()`,
                    type?.kind === "optional" ? type : { kind: "event-target" },
                );
            }
            const operation =
                property === "defaultView"
                    ? "dom_document_window"
                    : "dom_window_document";
            return this.context.dataLowerer.leafValue(
                `bbl::${operation}(${target})`,
                { kind: "event-target" },
            );
        }
        if (
            owner.dataType?.kind === "event-target" &&
            ["body", "head", "documentElement", "activeElement"].includes(
                property,
            )
        ) {
            const snapshot = this.context.bindings.pinValueToTemporary(
                owner,
                "document_target",
                expression.expression,
            );
            const engine = `bbl::dom_document_owner(${snapshot.cpp})`;
            this.context.reachFeature("ui:rml", expression);
            const part =
                property === "body"
                    ? "Body"
                    : property === "head"
                      ? "Head"
                      : "Html";
            return {
                kind: "ui-element",
                cpp:
                    property === "activeElement"
                        ? `bbl::ui_active_element(${engine})`
                        : uiDocumentRootCpp(engine, part),
                engineCpp: engine,
                dataType: { kind: "handle", handle: "ui-element" },
            };
        }
        // A Node's connection: the checker has ruled out the Window.
        if (
            owner.dataType?.kind === "event-target" &&
            property === "isConnected"
        )
            return {
                kind: "boolean",
                cpp: `bbl::dom_target_is_connected(${eventTargetCpp(this.context, owner, expression.expression)})`,
                impure: true,
            };
        if (
            owner.dataType?.kind === "event-target" &&
            isAbsentWindowMember(property)
        ) {
            // The global object, known at generation, reads it as undefined.
            if (this.context.browserErasure.isAbsentGlobalMember(expression))
                return undefinedValue();
            this.context.emit({
                kind: "expression",
                code: `static_cast<void>(bbl::dom_window_owner(${owner.cpp}));`,
            });
            return this.context.dataLowerer.leafValue("bbl::js::Undefined{}", {
                kind: "undefined",
            });
        }
        const target = this.context.ui.narrowedTarget(
            owner,
            expression.expression,
        );
        if (target === undefined) return undefined;
        // The render canvas a page does not retain carries no editing state.
        if (expression.name.text === "isContentEditable")
            return {
                kind: "boolean",
                cpp: `bbl::dom_target_is_content_editable(${target})`,
                impure: true,
            };
        return this.elementProperty(
            this.context.ui.targetElement(target),
            expression.name.text,
            expression.expression,
            expression,
        );
    }

    /** Whether the checker types an owner as a canvas. */
    private declaresCanvas(ownerExpression: ts.Expression): boolean {
        const type = this.context.checker.getTypeAtLocation(ownerExpression);
        return unionMembers(type).some(
            (member) =>
                libraryName(member) === "HTMLCanvasElement" ||
                libraryName(member) === "OffscreenCanvas",
        );
    }

    /** Element state, tree, form and layout reads. */
    private elementProperty(
        owner: Value,
        property: string,
        ownerExpression: ts.Expression,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        // The dataset and style views; a member of the dataset view is its
        // data attribute, read the same through a property or a string key.
        if (owner.kind === "ui-element" && owner.uiDataset) {
            const engine = this.context.requireEngine(owner, expression);
            return {
                kind: "data",
                cpp: uiDatasetValueCpp(
                    engine,
                    owner.cpp,
                    this.context.cppString(uiDatasetAttribute(property)),
                ),
                dataType: {
                    kind: "optional",
                    inner: { kind: "string" },
                    undefinedOnly: true,
                },
                engineCpp: engine,
            };
        }
        if (owner.kind === "ui-element" && property === "dataset") {
            const tag = this.context.ui.declaredUiTag(owner, ownerExpression);
            return {
                ...owner,
                ...(tag === undefined ? {} : { uiTag: tag }),
                uiDataset: true,
            };
        }
        if (owner.kind === "ui-element" && property === "style")
            return { ...owner, uiStyle: true };
        if (owner.kind === "ui-element" && !owner.uiDataset) {
            if (
                property === "children" &&
                readByOneWalk(this.context.checker, expression)
            )
                return elementChildrenSnapshot(
                    this.context.dataLowerer,
                    owner,
                    this.context.requireEngine(owner, expression),
                );
            if (property === "childElementCount")
                return {
                    kind: "number",
                    cpp: `bbl::ui_child_count(${this.context.requireEngine(owner, expression)}, ${owner.cpp}, true)`,
                    dataType: { kind: "number" },
                    impure: true,
                };
            if (property === "checked") {
                if (owner.uiTag && owner.uiTag !== "input")
                    this.context.fail(
                        expression,
                        "UI checked requires an input element.",
                    );
                return {
                    kind: "boolean",
                    cpp: uiCheckedCpp(
                        this.context.requireEngine(owner, expression),
                        owner.cpp,
                    ),
                    impure: true,
                };
            }
            if (property === "selected") {
                if (owner.uiTag && owner.uiTag !== "option")
                    this.context.fail(
                        expression,
                        "UI selected requires an option element.",
                    );
                return {
                    kind: "boolean",
                    cpp: uiSelectedCpp(
                        this.context.requireEngine(owner, expression),
                        owner.cpp,
                    ),
                    impure: true,
                };
            }
            if (
                this.context.options.workers &&
                ["complete", "naturalWidth", "naturalHeight"].includes(property)
            ) {
                if (owner.uiTag && owner.uiTag !== "img")
                    this.context.fail(
                        expression,
                        "Image readiness requires an img element.",
                    );
                const method =
                    property === "complete"
                        ? "complete"
                        : property === "naturalWidth"
                          ? "natural_width"
                          : "natural_height";
                return this.context.dataLowerer.leafValue(
                    `bbl::ui_image_${method}(${this.context.requireEngine(owner, expression)}, ${owner.cpp})`,
                    { kind: property === "complete" ? "boolean" : "number" },
                );
            }
            if (
                this.context.options.workers &&
                (property === "width" || property === "height") &&
                this.context.ui.declaredUiTag(owner, ownerExpression) === "img"
            )
                // An unrendered image's size; a rendered one refuses natively.
                return this.context.dataLowerer.leafValue(
                    `bbl::ui_image_${property}(${this.context.requireEngine(owner, expression)}, ${owner.cpp})`,
                    { kind: "number" },
                );
            if (this.context.options.workers && property === "decode") {
                if (owner.uiTag && owner.uiTag !== "img")
                    this.context.fail(
                        expression,
                        "Image decoding requires an img element.",
                    );
                const engine = this.context.requireEngine(owner, expression);
                const compiled = this.context.captureManagedClosureLines(() => {
                    this.context.useNativeValue(owner);
                    this.context.emit({
                        kind: "control",
                        code: `return bbl::ui_decode_image(${engine}, ${owner.cpp});`,
                        transfer: "return",
                    });
                });
                const type: DataType = {
                    kind: "function",
                    parameters: [],
                    result: { kind: "promise" },
                };
                return this.context.dataLowerer.leafValue(
                    `${this.context.dataTypes.cppType(type)}{${renderClosure(compiled, "")}}`,
                    type,
                );
            }
            const idl = this.context.ui.uiIdlAttributeRead(
                owner,
                property,
                ownerExpression,
                expression,
            );
            if (idl) return idl;
            const reflected = this.context.ui.reflectedUiAttribute(
                owner,
                property,
                ownerExpression,
                expression,
            );
            if (reflected?.readable)
                return {
                    kind: "string",
                    cpp: uiGetAttributeCpp(
                        this.context.requireEngine(owner, expression),
                        owner.cpp,
                        this.context.cppString(reflected.attribute),
                    ),
                    dataType: { kind: "string" },
                    freshData: true,
                };
            if (property === "tabIndex") {
                if (
                    owner.uiTag === "canvas" ||
                    this.declaresCanvas(ownerExpression)
                )
                    return numberConstantValue(UI_CANVAS_TAB_INDEX);
                return {
                    kind: "number",
                    cpp: uiTabIndexCpp(
                        this.context.requireEngine(owner, expression),
                        owner.cpp,
                    ),
                    dataType: { kind: "number" },
                    impure: true,
                };
            }
            if (property === "isConnected")
                return {
                    kind: "boolean",
                    cpp: `bbl::ui_is_connected(${this.context.requireEngine(owner, expression)}, ${owner.cpp})`,
                    impure: true,
                };
            if (property === "isContentEditable")
                return {
                    kind: "boolean",
                    cpp: `bbl::ui_is_content_editable(${this.context.requireEngine(owner, expression)}, ${owner.cpp})`,
                    impure: true,
                };
            if (isUiTreeRead(property)) {
                const engine = this.context.requireEngine(owner, expression);
                // A read the checker narrowed to present is that element.
                return this.context.dataLowerer.narrowOptional(
                    {
                        kind: "data",
                        cpp: uiTreeReadCpp(engine, owner.cpp, property)!,
                        dataType: {
                            kind: "optional",
                            inner: { kind: "handle", handle: "ui-element" },
                        },
                        engineCpp: engine,
                        impure: true,
                    },
                    expression,
                );
            }
            if (property === "textContent") {
                if (owner.uiTag === "style")
                    this.context.fail(
                        expression,
                        "Reading a retained <style> element's textContent is not represented.",
                    );
                return {
                    kind: "string",
                    cpp: `bbl::ui_text_content(${this.context.requireEngine(owner, expression)}, ${owner.cpp})`,
                    dataType: { kind: "string" },
                    freshData: true,
                    impure: true,
                };
            }
            const layoutExtent = UI_LAYOUT_EXTENTS.get(property);
            if (layoutExtent)
                // A layout read, so never discarded.
                return {
                    kind: "number",
                    cpp: uiLayoutExtentCpp(
                        this.context.requireEngine(owner, expression),
                        owner.cpp,
                        layoutExtent,
                    ),
                    dataType: { kind: "number" },
                    impure: true,
                };
            const attribute = this.context.ui.booleanAttribute(
                owner,
                property,
                ownerExpression,
                expression,
            );
            if (attribute)
                return {
                    kind: "boolean",
                    cpp: uiHasAttributeCpp(
                        this.context.requireEngine(owner, expression),
                        owner.cpp,
                        this.context.cppString(attribute),
                    ),
                    impure: true,
                };
        }
        if (
            owner.kind === "ui-element" &&
            property === "value" &&
            UI_FORM_VALUE_TAGS.includes(
                this.context.ui.declaredUiTag(owner, ownerExpression) ?? "",
            ) &&
            !owner.uiFileInput
        ) {
            return {
                kind: "string",
                cpp: uiFormValueCpp(
                    this.context.requireEngine(owner, expression),
                    owner.cpp,
                ),
                dataType: { kind: "string" },
                freshData: true,
            };
        }
        return undefined;
    }

    /**
     * A base Event view asserted to a keyboard or mouse interface (one
     * extending it included, `extendsMouseEvent`): a checked view of the
     * payload, which throws when the dispatch carried another one.
     */
    private assertedPlatformEvent(
        owner: Value,
        ownerExpression: ts.Expression,
    ): Value | undefined {
        const declared = this.declaredEventInterface(ownerExpression);
        if (declared === "InputEvent")
            return valueForKind("platform-mouse-event", {
                cpp: `${owner.cpp}.payload<bbl::PlatformMouseEvent>()`,
                ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
            });
        const event = extendsMouseEvent(declared)
            ? "mouse"
            : platformEventKind(
                  this.context.checker
                      .getNonNullableType(
                          this.context.checker.getTypeAtLocation(
                              ownerExpression,
                          ),
                      )
                      .getSymbol(),
              );
        if (event !== "keyboard" && event !== "mouse") return undefined;
        return valueForKind(
            event === "keyboard"
                ? "platform-keyboard-event"
                : "platform-mouse-event",
            {
                cpp: `${owner.cpp}.as<bbl::Platform${event === "keyboard" ? "Keyboard" : "Mouse"}Event>()`,
                ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
            },
        );
    }

    /** The DOM event interface an expression's checker type names. */
    private declaredEventInterface(
        expression: ts.Expression,
    ): string | undefined {
        const symbol = this.context.checker
            .getNonNullableType(
                this.context.checker.getTypeAtLocation(expression),
            )
            .getSymbol();
        return symbol && declaredInDomLibrary(symbol) ? symbol.name : undefined;
    }

    /** Typed keyboard and mouse event fields. */
    private platformEventProperty(
        owner: Value,
        property: string,
        site: ts.Node,
        nameSite: ts.Node,
    ): Value {
        // A member of the native event (`PlatformEventMember`): a keyboard
        // event's string is read-only data, a mouse event's a string.
        const memberValue = (
            member: PlatformEventMember | undefined,
            keyboard: boolean,
        ): Value | undefined => {
            if (!member) return undefined;
            const read = platformEventMemberRead(owner.cpp, member);
            switch (member.kind) {
                case "boolean":
                    return { kind: "boolean", cpp: read };
                case "number":
                    return {
                        kind: "number",
                        cpp: read,
                        dataType: { kind: "number" },
                    };
                case "integer":
                    return {
                        kind: "number",
                        cpp: `static_cast<double>(${read})`,
                        dataType: { kind: "number" },
                    };
                case "string":
                    return keyboard
                        ? {
                              kind: "data",
                              cpp: read,
                              dataType: { kind: "string" },
                              readOnly: true,
                          }
                        : { kind: "string", cpp: read };
            }
        };
        if (owner.kind === "platform-keyboard-event") {
            const value = memberValue(
                KEYBOARD_EVENT_MEMBERS.get(property),
                true,
            );
            if (value) return value;
            this.context.fail(
                nameSite,
                `Platform keyboard events do not expose '${property}'.`,
            );
        }
        if (owner.kind === "platform-mouse-event") {
            if (
                property === "data" ||
                property === "inputType" ||
                property === "isComposing"
            ) {
                this.context.reachFeature("data:json", site);
                return this.context.dataLowerer.leafValue(
                    property === "data"
                        ? `bbl::input_event_data(${owner.cpp})`
                        : `${owner.cpp}.input_payload().${property === "inputType" ? "input_type" : "is_composing"}`,
                    property === "data"
                        ? { kind: "optional", inner: { kind: "string" } }
                        : {
                              kind:
                                  property === "inputType"
                                      ? "string"
                                      : "boolean",
                          },
                );
            }
            const value = memberValue(MOUSE_EVENT_MEMBERS.get(property), false);
            if (value) return value;
            // A wheel delta is in CSS pixels (`dom_wheel_delta`):
            // `WheelEvent.DOM_DELTA_PIXEL`, read off a checked payload.
            if (property === "deltaMode")
                return {
                    kind: "number",
                    cpp: `(static_cast<void>(${owner.cpp}.mouse_payload()), ${doubleLiteral(0)})`,
                    dataType: { kind: "number" },
                };
            this.context.fail(
                nameSite,
                `Platform mouse events do not expose '${property}'.`,
            );
        }
        this.context.fail(
            nameSite,
            `Platform events do not expose '${property}'.`,
        );
    }

    /** The complete chained property path containing a failed sub-read. */
    private propertyPathForDiagnostic(
        expression: ts.PropertyAccessExpression,
    ): string {
        let path: ts.Expression = expression;
        while (
            path.parent &&
            ts.isPropertyAccessExpression(path.parent) &&
            this.context.unwrap(path.parent.expression) === path
        ) {
            path = path.parent;
        }
        return path.getText();
    }

    /**
     * A member of a DOM event value: a base Event view (asserted to its
     * interface where the source names one), a typed keyboard or mouse
     * event, or a custom event. A property access and a destructuring
     * element read the same members; `site` reports reached features,
     * `nameSite` refusals naming the member. Undefined for another owner.
     */
    public eventMember(
        owner: Value,
        ownerExpression: ts.Expression,
        property: string,
        site: ts.Node,
        nameSite: ts.Node,
    ): Value | undefined {
        if (owner.platformEventBase) {
            const eventInterface = this.declaredEventInterface(ownerExpression);
            if (eventInterface === "DataTransfer") {
                if (property !== "files")
                    this.context.fail(
                        nameSite,
                        `Native DataTransfer exposes only files, not '${property}'.`,
                    );
                this.context.reachFeature("browser:file", site);
                const engine = `bbl::dom_event_owner(${owner.cpp})`;
                return {
                    kind: "data",
                    dataType: { kind: "file-list" },
                    cpp: `bbl::js::drag_files(${engine}, ${owner.cpp}.as<bbl::PlatformDragEvent>())`,
                    engineCpp: engine,
                    truthinessCpp: "true",
                    impure: true,
                };
            }
            const touch =
                eventInterface === "TouchEvent"
                    ? touchEventMember(this.context, owner, property)
                    : undefined;
            if (touch) return touch;
            if (eventInterface === "GamepadEvent" && property === "gamepad") {
                this.context.reachFeature("input:gamepad", site);
                return this.context.dataLowerer.leafValue(
                    `${owner.cpp}.as<bbl::PlatformGamepadEvent>().gamepad`,
                    { kind: "handle", handle: "gamepad" },
                );
            }
            if (eventInterface === "DragEvent") {
                if (property === "dataTransfer")
                    return valueForKind("platform-mouse-event", {
                        cpp: owner.cpp,
                        platformEventBase: true,
                        readOnly: true,
                        truthinessCpp: "true",
                        ...(owner.engineCpp
                            ? { engineCpp: owner.engineCpp }
                            : {}),
                    });
                if (property === "clientX" || property === "clientY")
                    return {
                        kind: "number",
                        cpp: `${owner.cpp}.as<bbl::PlatformDragEvent>().client_${property === "clientX" ? "x" : "y"}`,
                    };
            }
        }
        if (
            owner.kind === "platform-mouse-event" ||
            owner.kind === "platform-keyboard-event" ||
            owner.kind === "custom-event"
        ) {
            if (
                property === "detail" &&
                (owner.kind === "custom-event" || owner.platformEventBase)
            ) {
                this.context.reachFeature("input:dom", site);
                this.context.reachFeature("data:json", site);
                const event = owner.platformEventBase
                    ? `${owner.cpp}.as<bbl::PlatformCustomEvent>()`
                    : owner.cpp;
                return {
                    kind: "data",
                    dataType: { kind: "json" },
                    cpp: `${event}.detail()`,
                };
            }
            // Nothing posts to a native window (it has no frames, opener or
            // channels), so a listener the program types as a MessageEvent's
            // receives only the events it constructs, which have none of a
            // MessageEvent's own members.
            if (
                owner.kind === "custom-event" &&
                MESSAGE_EVENT_MEMBERS.has(property) &&
                this.declaredEventInterface(ownerExpression) === "MessageEvent"
            )
                return undefinedValue();
            if (
                property === "target" ||
                property === "currentTarget" ||
                property === "relatedTarget"
            ) {
                if (
                    property === "relatedTarget" &&
                    (owner.kind !== "platform-mouse-event" ||
                        owner.platformEventBase)
                )
                    this.context.fail(
                        site,
                        "This event view does not expose relatedTarget.",
                    );
                this.context.reachFeature("input:dom", site);
                this.context.reachJsData();
                if (owner.kind === "custom-event")
                    return this.context.dataLowerer.leafValue(
                        `bbl::custom_event_target(${owner.cpp}, ${property === "currentTarget" ? "true" : "false"})`,
                        { kind: "optional", inner: { kind: "event-target" } },
                    );
                const value = this.context.dataLowerer.leafValue(
                    domEventTargetCpp(owner.cpp, property),
                    property === "target"
                        ? { kind: "event-target" }
                        : { kind: "optional", inner: { kind: "event-target" } },
                );
                return value;
            }
            if (property === "defaultPrevented")
                return {
                    kind: "boolean",
                    cpp: `${owner.cpp}.is_default_prevented()`,
                };
            const declared = readProperty(this.context, owner, property, site);
            if (declared) return declared;
            if (property === EVENT_TYPE_MEMBER)
                return {
                    kind: "string",
                    cpp: `bbl::dom_event_state(${owner.cpp}).type`,
                    // A listener's own event is of its family's kind.
                    ...(owner.kind !== "custom-event" &&
                    !owner.platformEventBase
                        ? { excludedStrings: foreignEventTypes(owner.kind) }
                        : {}),
                };
            const numberField = DOM_EVENT_NUMBERS.get(property);
            if (numberField)
                return {
                    kind: "number",
                    cpp: `bbl::dom_event_state(${owner.cpp}).${numberField}`,
                };
            const booleanField = DOM_EVENT_FLAGS.get(property);
            if (booleanField)
                return {
                    kind: "boolean",
                    cpp: `bbl::dom_event_state(${owner.cpp}).${booleanField}`,
                };
        }
        if (owner.platformEventBase) {
            if (
                ["key", "oldValue", "newValue", "url", "storageArea"].includes(
                    property,
                ) &&
                this.declaredEventInterface(ownerExpression) !== "KeyboardEvent"
            ) {
                const payload = `${owner.cpp}.as<bbl::PlatformStorageEvent>()`;
                if (property === "storageArea") {
                    // A storage event's area is `localStorage`: one window
                    // shares no session.
                    this.context.reachFeature("storage:local", site);
                    return this.context.dataLowerer.leafValue(
                        `(${payload}.has_storage_area ? bbl::js::Nullable<bbl::js::Storage>{bbl::js::local_storage_object()} : bbl::js::Nullable<bbl::js::Storage>{})`,
                        { kind: "optional", inner: { kind: "storage" } },
                    );
                }
                if (property === "url")
                    return this.context.dataLowerer.leafValue(
                        `${payload}.url`,
                        { kind: "string" },
                    );
                const field =
                    property === "key"
                        ? "key"
                        : property === "oldValue"
                          ? "old_value"
                          : "new_value";
                return this.context.dataLowerer.leafValue(
                    `(${payload}.${field} ? bbl::js::Nullable<std::string>{*${payload}.${field}} : bbl::js::Nullable<std::string>{})`,
                    { kind: "optional", inner: { kind: "string" } },
                );
            }
            if (
                property === "propertyName" &&
                this.declaredEventInterface(ownerExpression) ===
                    "TransitionEvent"
            )
                return {
                    kind: "data",
                    cpp: `${owner.cpp}.as<bbl::PlatformTransitionEvent>().property_name`,
                    dataType: { kind: "string" },
                    readOnly: true,
                };
            const asserted = this.assertedPlatformEvent(owner, ownerExpression);
            if (!asserted)
                this.context.fail(
                    nameSite,
                    `Base DOM Event values do not expose '${property}'; only preventDefault is supported on the base Event view.`,
                );
            return this.platformEventProperty(
                asserted,
                property,
                site,
                nameSite,
            );
        }
        if (
            owner.kind === "platform-keyboard-event" ||
            owner.kind === "platform-mouse-event"
        )
            return this.platformEventProperty(owner, property, site, nameSite);
        return undefined;
    }

    public compilePropertyAccess(
        expression: ts.PropertyAccessExpression,
    ): Value {
        const stopped = this.context.optionalChainStop(expression);
        if (stopped) return stopped;
        this.refuseMethodValue(expression);
        const collection = this.context.unwrap(expression.expression);
        if (
            expression.name.text === "length" &&
            ts.isPropertyAccessExpression(collection) &&
            ["children", "childNodes"].includes(collection.name.text)
        ) {
            const owner = this.context.ui.compileUiElementReceiver(
                collection.expression,
            );
            if (owner)
                return {
                    kind: "number",
                    cpp: `bbl::ui_child_count(${this.context.requireEngine(owner, expression)}, ${owner.cpp}, ${collection.name.text === "children"})`,
                    dataType: { kind: "number" },
                    impure: true,
                };
        }
        const windowProperty = this.context.windowProperties.read(expression);
        if (windowProperty) return windowProperty;
        const environment = browserEnvironmentPropertyValue(
            this.context,
            expression,
        );
        if (environment) return environment;
        const deployed = browserDeploymentValue(this.context, expression);
        if (deployed === null) return undefinedValue();
        if (typeof deployed === "boolean")
            return {
                kind: "boolean",
                cpp: deployed ? "true" : "false",
                staticBoolean: deployed,
            };
        if (deployed !== undefined)
            return {
                kind: "string",
                cpp: this.context.cppString(deployed),
                staticString: deployed,
            };
        const dataset = this.context.ui.primaryCanvasDataset(expression);
        if (dataset)
            return {
                kind: "data",
                cpp: `bbl::canvas_dataset_value(${this.context.requireDefaultEngine(expression)}, ${this.context.cppString(dataset)})`,
                dataType: {
                    kind: "optional",
                    inner: { kind: "string" },
                    undefinedOnly: true,
                },
            };
        const canvas = compileCanvasValue(this.context, expression);
        if (canvas) return canvas;
        if (
            expression.name.text === "activeElement" &&
            this.context.libraryGlobal(expression.expression) === "document"
        ) {
            const engine = this.context.ui.documentEngine(expression);
            this.context.reachFeature("ui:rml", expression);
            return {
                kind: "ui-element",
                cpp: `bbl::ui_active_element(${engine})`,
                engineCpp: engine,
                dataType: { kind: "handle", handle: "ui-element" },
            };
        }
        const fullscreen = fullscreenElementValue(
            this.context.dataLowerer,
            expression,
        );
        if (fullscreen) return fullscreen;
        if (
            expression.questionDotToken &&
            expression.name.text === "direction" &&
            ts.isPropertyAccessExpression(
                this.context.unwrap(expression.expression),
            )
        ) {
            const ray = this.context.unwrap(
                expression.expression,
            ) as ts.PropertyAccessExpression;
            if (ray.name.text === "ray") {
                const pick = this.context.compileValue(ray.expression);
                if (pick.kind === "picking-info") {
                    // `pickAsync` is only lowered in its pinned BASIC mode.
                    // Upstream sets `info.ray = null` in that mode, so the
                    // optional access is exactly the nullish left operand.
                    return undefinedValue();
                }
            }
        }
        const ownerExpression = this.context.unwrap(expression.expression);
        const enumMember = this.context.enumMemberValue(expression);
        if (enumMember) {
            return enumMember;
        }
        if (ts.isNewExpression(ownerExpression)) {
            // `new C().member`: the temporary instance is a record like
            // any other, read once here.
            const instance = this.context.compileValue(ownerExpression);
            if (instance.kind === "record") {
                const accessor = instance.recordGetters?.[expression.name.text];
                const member = accessor
                    ? this.context.compileRecordGetter(instance, accessor)
                    : instance.recordProperties?.[expression.name.text];
                if (member) {
                    return member;
                }
            }
        }
        const staticField =
            this.context.classLowerer.resolveStaticField(expression);
        if (staticField?.initializer) {
            const initializer = staticField.initializer;
            return this.context.classLowerer.withDeclaringClass(
                staticField,
                () => this.context.compileValue(initializer),
            );
        }
        const staticStorage =
            this.context.classLowerer.readStaticField(expression);
        if (staticStorage) return staticStorage;
        if (ownerExpression.kind === ts.SyntaxKind.SuperKeyword) {
            return this.context.classLowerer.compileSuperProperty(expression);
        }
        if (
            ts.isPropertyAccessExpression(ownerExpression) &&
            ownerExpression.name.text === "style"
        ) {
            const element = this.context.ui.uiElementValue(
                ownerExpression.expression,
            );
            if (element) {
                const engine = this.context.requireEngine(element, expression);
                const property = nativeUiStyleProperty(expression.name.text);
                this.context.ui.auditUiStylePropertyName(
                    property,
                    expression.name,
                );
                return {
                    kind: "string",
                    cpp: uiGetStylePropertyCpp(
                        engine,
                        element.cpp,
                        this.context.cppString(property),
                    ),
                };
            }
        }
        const documentRoot = this.context.ui.documentRootValue(expression);
        if (documentRoot) return documentRoot;
        const documentHidden = isDocumentVisibilityRead(
            this.context,
            expression,
        )
            ? documentHiddenCpp(this.context, expression)
            : undefined;
        if (documentHidden !== undefined)
            return expression.name.text === "hidden"
                ? {
                      kind: "boolean",
                      cpp: documentVisibilityCpp(documentHidden, "hidden"),
                  }
                : {
                      kind: "string",
                      cpp: documentVisibilityCpp(
                          documentHidden,
                          "visibilityState",
                      ),
                      dataType: { kind: "string" },
                  };
        if (ownerExpression.kind === ts.SyntaxKind.ThisKeyword) {
            // Field reads resolve through the instance record the
            // constructor built.
            const instance = this.context.compileValue(ownerExpression);
            const native = this.context.dataLowerer.compilePropertyFromValue(
                instance,
                expression,
            );
            if (native) return native;
            const field = instance.recordProperties?.[expression.name.text];
            if (!field) {
                const accessor = instance.recordGetters?.[expression.name.text];
                if (accessor) {
                    return this.context.compileRecordGetter(instance, accessor);
                }
                this.context.fail(
                    expression,
                    `Field '${expression.name.text}' is not assigned before this read ` +
                        `(class ${instance.classDeclaration?.name?.text ?? "unknown"}; ` +
                        `fields ${Object.keys(instance.recordProperties ?? {}).join(", ") || "none"}).`,
                );
            }
            return field;
        }
        if (
            !ts.isIdentifier(ownerExpression) &&
            !ts.isPropertyAccessExpression(ownerExpression) &&
            !ts.isElementAccessExpression(ownerExpression) &&
            !ts.isCallExpression(ownerExpression) &&
            !ts.isNewExpression(ownerExpression) &&
            !ts.isArrayLiteralExpression(ownerExpression) &&
            !ts.isStringLiteralLike(ownerExpression) &&
            !ts.isConditionalExpression(ownerExpression)
        ) {
            this.context.fail(
                expression,
                `Unsupported property value '${this.propertyPathForDiagnostic(expression)}'.`,
            );
        }
        if (
            expression.name.text === "className" &&
            this.context.isCanvasElement(ownerExpression) &&
            !this.context.ui.uiElementValue(ownerExpression)
        ) {
            // The generated host's primary canvas has no class
            // attribute. Keep that browser fact available to multi-surface
            // code which mirrors its class onto an auxiliary canvas.
            return {
                kind: "string",
                cpp: this.context.cppString(""),
                staticString: "",
                dataType: { kind: "string" },
            };
        }
        // Through compileValue rather than lookup: a module-level
        // constant is never bound in a variable scope, so it resolves
        // through its own initializer the way an entry-scope constant
        // resolves through its binding, and a property-access owner
        // resolves by recursing here, so `camera.ortho.halfHeight` reads
        // as the path it is written as. Unknown identifiers still fail
        // in lookup at the end of that chain, and an owner that is
        // itself unsupported fails naming the sub-path that failed.
        const compiledOwner = voidReceiver(
            this.context,
            this.context.compileValue(ownerExpression),
            ownerExpression,
        );
        const rawOwner =
            this.context.presentationHostCpp &&
            compiledOwner.browserValue?.kind === "object" &&
            compiledOwner.browserValue.primaryCanvas
                ? this.context.ui.primaryPresentationCanvas(ownerExpression)
                : compiledOwner;
        // A shared class instance read back out of a container is a `Ref`
        // with no compile-time shape of its own. Hydrating it here is what
        // gives the ordinary record path its fields, getters and setters,
        // so `part.locked` and `part.size` read the same way whether the
        // receiver was just constructed or came out of an array.
        const owner =
            this.context.classLowerer.hydrate(rawOwner, ownerExpression) ??
            rawOwner;
        const targetRead = this.narrowedTargetProperty(owner, expression);
        if (targetRead) return targetRead;
        const httpProperty = httpResponseProperty(
            this.context.dataLowerer,
            owner,
            expression.name.text,
        );
        if (httpProperty) return httpProperty;
        const platformProperty = webPlatformProperty(
            this.context.dataLowerer,
            owner,
            expression.name.text,
            expression,
        );
        if (platformProperty) return platformProperty;
        if (owner.kind === "json-null")
            return expression.questionDotToken
                ? undefinedValue()
                : this.absentReceiverRead(
                      expression,
                      absenceOfNull(owner),
                      expression.name.text,
                  );
        const property = expression.name.text;
        if (owner.kind === "dom-event") {
            if (property === "target" || property === "currentTarget")
                return this.context.dataLowerer.leafValue(
                    `${owner.cpp}.target(${property === "currentTarget"})`,
                    { kind: "optional", inner: { kind: "event-target" } },
                );
            if (property === "defaultPrevented")
                return {
                    kind: "boolean",
                    cpp: `${owner.cpp}.is_default_prevented()`,
                };
            if (property === "type")
                return { kind: "string", cpp: `${owner.cpp}.dom->type` };
            const number = DOM_EVENT_NUMBERS.get(property);
            if (number)
                return { kind: "number", cpp: `${owner.cpp}.dom->${number}` };
            const flag = DOM_EVENT_FLAGS.get(property);
            if (flag)
                return { kind: "boolean", cpp: `${owner.cpp}.dom->${flag}` };
            return this.platformEventProperty(
                { kind: "platform-mouse-event", cpp: `${owner.cpp}.event()` },
                property,
                expression,
                expression.name,
            );
        }
        if (owner.kind === "ui-element" && owner.uiComputedStyle) {
            const name = UI_COMPUTED_STYLES.get(property);
            const read =
                name &&
                uiComputedStyleRead(
                    this.context.requireEngine(owner, expression),
                    owner.cpp,
                    name,
                    (text) => this.context.cppString(text),
                );
            if (!read)
                this.context.fail(
                    expression.name,
                    unrepresentedComputedStyle(property, "member"),
                );
            return read;
        }
        const drawn = property === "canvas" ? contextCanvas(owner) : undefined;
        if (drawn) return drawn;
        if (owner.kind === "physics-viewer" && property === "scene") {
            return {
                kind: "scene",
                cpp: `(${owner.cpp})->scene`,
                ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
            };
        }
        const links = ENGINE_PATH_READS.filter(
            (read) => read.owner === owner.kind && read.link === property,
        );
        if (links.length > 0) {
            for (const read of links)
                this.context.reachFeature(read.feature, expression);
            const engineCpp =
                owner.kind === "engine" ? owner.cpp : owner.engineCpp;
            return {
                kind: "record",
                cpp: "",
                recordProperties: Object.fromEntries(
                    links.map((read): [string, Value] => [
                        read.property,
                        read.value === "number"
                            ? {
                                  kind: "number",
                                  cpp: read.cpp(owner.cpp),
                                  impure: true,
                              }
                            : {
                                  kind: "gpu-texture",
                                  cpp: read.cpp(owner.cpp),
                                  ...(engineCpp ? { engineCpp } : {}),
                                  dataType: {
                                      kind: "handle",
                                      handle: "gpu-texture",
                                  },
                                  impure: true,
                              },
                    ]),
                ),
            };
        }
        // A render target's Texture2D names the GPUTexture behind it, a new
        // object per reallocation (`render_texture_gpu_texture`); a stored
        // Texture2D names its render source's.
        if (
            (owner.kind === "render-texture" || owner.kind === "texture") &&
            property === "texture"
        ) {
            return {
                kind: "gpu-texture",
                cpp: `bbl::render_texture_gpu_texture(${this.context.requireEngine(owner, expression)}, ${owner.cpp})`,
                engineCpp: this.context.requireEngine(owner, expression),
                dataType: { kind: "handle", handle: "gpu-texture" },
                impure: true,
            };
        }
        if (owner.kind === "engine" && property === "gpuFrameTimeMs") {
            if (!owner.ownedEngineCpp) throw new ApplicationRealmRequired();
            this.context.reachFeature("engine:gpu-task-timing", expression);
            return {
                kind: "number",
                cpp: `bbl::pal::gpu_task_timing_state(${owner.cpp})->gpu_frame_time_ms`,
                impure: true,
            };
        }
        // The pin's frame function, which an application reads to wrap it.
        if (owner.kind === "engine" && property === "_renderFn")
            return readEngineRenderFunction(this.context, owner, expression);
        if (owner.kind === "engine" && property === "maxDevicePixelRatio") {
            return {
                kind: "number",
                cpp: surfaceMaxPixelRatioCpp(owner.cpp),
                impure: true,
            };
        }
        const counter =
            owner.kind === "engine"
                ? engineCounter(property, owner.cpp)
                : undefined;
        if (counter) return { kind: "number", cpp: counter };
        if (owner.kind === "ui-element") {
            const element = this.elementProperty(
                owner,
                property,
                ownerExpression,
                expression,
            );
            if (element) return element;
        }
        if (
            owner.kind === "animation-group" &&
            owner.animationGroupSource === "property"
        ) {
            const field = propertyGroupReadCpp(owner.cpp, property);
            if (field)
                return {
                    kind: field.kind,
                    cpp: field.cpp,
                    dataType: { kind: field.kind },
                };
        }
        const browserFileProperty = compileBrowserFileProperty(
            this.context,
            owner,
            expression,
        );
        if (browserFileProperty) {
            return browserFileProperty;
        }
        const sourceIsCanvas = this.declaresCanvas(ownerExpression);
        const deferredProperty = this.context.deferredCapabilities.property(
            expression,
            owner,
        );
        if (deferredProperty) return deferredProperty;
        if (
            owner.kind === "ui-element" &&
            (owner.uiCanvas || sourceIsCanvas) &&
            !owner.uiCanvasContext &&
            (property === "width" || property === "height")
        ) {
            const engine = this.context.requireEngine(owner, expression);
            return {
                kind: "number",
                cpp: uiCanvasSizeCpp(engine, owner.cpp, property),
                dataType: { kind: "number" },
            };
        }
        if (owner.kind === "picking-info" && property === "ray") {
            // Basic GPU picks publish a null ray; only the detailed pipeline
            // carries one. Keeping that null in the value model lets the
            // source's optional chain and fallback lower unchanged.
            return undefinedValue();
        }
        // The receiver as written: an assertion names the event's interface.
        // An event stored as optional data the checker proves present is
        // that event.
        const event = this.eventMember(
            (!ts.isOptionalChain(expression) &&
                this.context.dataLowerer.presentStoredHandle(
                    owner,
                    expression.expression,
                )) ||
                owner,
            expression.expression,
            property,
            expression,
            expression.name,
        );
        if (event) return event;
        if (
            owner.kind === "browser" &&
            owner.browserValue?.kind === "dom-rect" &&
            (property === "left" ||
                property === "top" ||
                property === "x" ||
                property === "y" ||
                property === "right" ||
                property === "bottom" ||
                property === "width" ||
                property === "height")
        ) {
            const axis =
                property === "width" || property === "right"
                    ? "width"
                    : property === "height" || property === "bottom"
                      ? "height"
                      : undefined;
            return {
                kind: "number",
                cpp: axis
                    ? `${this.context.requireDefaultEngine(expression)}.canvas_client_${axis}`
                    : "0.0",
                ...(axis ? {} : { staticNumber: 0 }),
                dataType: { kind: "number" },
            };
        }
        const fetchedProperty = staticFetchProperty(owner, property);
        if (fetchedProperty) return fetchedProperty;
        if (
            owner.kind === "texture" &&
            (property === "width" || property === "height")
        ) {
            const storedTexture =
                owner.dataType?.kind === "handle" &&
                owner.dataType.handle === "texture";
            let size =
                property === "width" ? owner.textureWidth : owner.textureHeight;
            if (
                size === undefined &&
                !storedTexture &&
                owner.textureFile?.source &&
                owner.textureFile.entryFileName
            ) {
                const dimensions = readPngDimensionsSync(
                    owner.textureFile.source,
                    owner.textureFile.entryFileName,
                );
                if (dimensions) {
                    writable(owner).textureWidth = dimensions.width;
                    writable(owner).textureHeight = dimensions.height;
                    size =
                        property === "width"
                            ? dimensions.width
                            : dimensions.height;
                }
            }
            if (size === undefined) {
                if (
                    !storedTexture &&
                    (owner.textureStorage === "file" ||
                        owner.textureStorage === "pixels")
                ) {
                    return {
                        kind: "number",
                        cpp: `static_cast<double>(${owner.cpp}.${property})`,
                        dataType: { kind: "number" },
                    };
                }
                if (owner.textureStorage === "stored" || storedTexture) {
                    return {
                        kind: "number",
                        cpp: storedTextureSizeCpp(owner.cpp, property),
                        dataType: { kind: "number" },
                    };
                }
                this.context.fail(
                    expression,
                    `Texture ${property} requires a PNG source with generation-known dimensions.`,
                );
            }
            return {
                kind: "number",
                cpp: doubleLiteral(size),
                staticNumber: size,
            };
        }
        if (owner.kind === "sprite-renderer" && property === "layers") {
            const engine = this.context.requireEngine(owner, expression);
            return {
                kind: "data",
                cpp: spriteRendererLayersCpp(engine, owner.cpp),
                dataType: {
                    kind: "vector",
                    element: {
                        kind: "handle",
                        handle: "sprite-layer",
                    },
                },
                borrowedData: true,
                nativeVectorData: true,
                engineCpp: engine,
            };
        }
        const exported = this.context.moduleNamespaces.member(
            owner,
            property,
            expression,
        );
        if (exported) return exported;
        if (owner.kind === "record") {
            const accessor = owner.recordGetters?.[property];
            const value = accessor
                ? this.context.compileRecordGetter(owner, accessor)
                : owner.recordProperties?.[property];
            if (!value) {
                // A class instance read through another type has its class's
                // methods, which a test or comparison reads as present.
                const classMethod = this.context.classLowerer.viewMethod(
                    owner,
                    property,
                    expression,
                );
                if (classMethod)
                    this.refuseMethodValue(expression, classMethod);
                const method = owner.recordMethods?.[property] ?? classMethod;
                if (method) return recordMethodValue(owner, method);
                if (
                    this.absentPropertyReadsUndefined(
                        owner,
                        this.context.checker.getTypeAtLocation(
                            expression.expression,
                        ),
                        property,
                        expression,
                    )
                )
                    return undefinedValue();
                this.context.fail(
                    expression,
                    `Static record has no property '${property}' ` +
                        `(fields: ${Object.keys(owner.recordProperties ?? {}).join(", ") || "none"}; ` +
                        `getters: ${Object.keys(owner.recordGetters ?? {}).join(", ") || "none"}; ` +
                        `class: ${owner.classDeclaration?.name?.text ?? "none"}).`,
                );
            }
            return this.propertyWithOwnerPresence(owner, value, expression);
        }
        // `baked.clips`: the bake's own row map. It carries the bake and
        // nothing else, so the name lookup that follows is the native row
        // read rather than a generation-time table.
        if (owner.kind === "vat-bake" && property === "clips") {
            return {
                kind: "vat-clip-map",
                cpp: owner.cpp,
                ...(owner.engineCpp !== undefined
                    ? { engineCpp: owner.engineCpp }
                    : {}),
            };
        }
        // The bake's counts and the bone captures a prepared payload
        // carried, off its native record: the captures are the very typed
        // arrays the payload passed, as the pin's result holds them.
        if (owner.kind === "vat-bake") {
            const engine = this.context.requireEngine(owner, expression);
            const bake = (field: string): string =>
                vatBakeFieldCpp(engine, owner.cpp, field);
            const read = Object.hasOwn(VAT_BAKE_FIELDS, property)
                ? VAT_BAKE_FIELDS[property]
                : undefined;
            // The bake's rgba32float texture, its texels with it.
            if (read?.value === "gpu-texture")
                return {
                    kind: "gpu-texture",
                    cpp: bake(read.field),
                    engineCpp: engine,
                    dataType: { kind: "handle", handle: "gpu-texture" },
                };
            if (read)
                return {
                    kind: "number",
                    cpp: vatBakeFieldCpp(engine, owner.cpp, read.field, "number"),
                };
            if (Object.hasOwn(VAT_BONE_CAPTURE_FIELDS, property)) {
                const type = this.context.dataLowerer.dataTypeAt(expression);
                if (
                    !type ||
                    this.context.dataTypes.cppType(type) !==
                        "bbl::js::Nullable<bbl::js::Dictionary<double, bbl::js::F32Array>>"
                )
                    this.context.fail(
                        expression,
                        `A VAT bake's '${property}' reads as optional per-bone Float32Arrays.`,
                    );
                this.context.reachJsData();
                return {
                    kind: "data",
                    cpp: bake(VAT_BONE_CAPTURE_FIELDS[property]!),
                    dataType: type,
                    borrowedData: true,
                    engineCpp: engine,
                };
            }
        }
        // A container's own handle collection, read without the `?? []`
        // guard the nullish resolver already claims. Asked before the
        // failure below rather than in `readOwnerProperty`, because the
        // collection concept resolves the owner itself.
        if (
            owner.kind === "asset" ||
            owner.kind === "hierarchy-instance-pool" ||
            owner.kind === "scene"
        ) {
            const collection =
                this.context.handleCollections.resolveCollectionRead(
                    expression,
                );
            if (collection) return collection;
        }
        if (owner.kind === "asset" && property === "entities")
            return this.context.handleCollections.assetEntitiesValue(
                owner,
                expression,
            );
        if (owner.kind === "scene" && property === "surface") {
            if (!owner.scenePrimarySurface)
                this.context.fail(
                    expression,
                    "SceneContext.surface requires a known primary-surface scene.",
                );
            const engine = this.context.requireEngine(owner, expression);
            return {
                kind: "engine",
                cpp: engine,
                engineCpp: engine,
            };
        }
        if (owner.kind === "surface" && property === "engine") {
            if (!owner.engineCpp) {
                this.context.fail(
                    expression,
                    "A surface without an owning engine cannot expose SurfaceContext.engine.",
                );
            }
            return {
                kind: "engine",
                cpp: owner.engineCpp,
                engineCpp: owner.engineCpp,
            };
        }
        const resolved = this.readOwnerProperty(owner, expression);
        if (resolved) {
            return ts.isOptionalChain(expression)
                ? this.propertyWithOwnerPresence(owner, resolved, expression)
                : resolved;
        }
        // A link of an optional chain through a handle stored in data reads
        // the handle only while it is present; the chain is absent otherwise.
        if (
            owner.kind === "data" &&
            owner.dataType?.kind === "optional" &&
            owner.dataType.inner.kind === "handle" &&
            ts.isOptionalChain(expression)
        ) {
            const held = this.context.bindings.pinValueToTemporary(
                owner,
                "chain_owner",
                expression.expression,
            );
            const present = optionalPresentCpp(held.cpp);
            const handle = this.context.dataLowerer.leafValue(
                optionalValueCpp(held.cpp),
                owner.dataType.inner,
            );
            const read =
                this.readOwnerProperty(handle, expression) ??
                this.context.engineObjectProperties.read(handle, expression);
            if (read) {
                const valuePresent = presenceFlagCpp(read);
                const { nativeLvalue: _lvalue, ...value } = read;
                return {
                    ...value,
                    cpp: `(${present} ? ${read.cpp} : std::remove_cvref_t<decltype(${read.cpp})>{})`,
                    optionalFoundCpp:
                        valuePresent === undefined
                            ? present
                            : `(${present} && ${valuePresent})`,
                };
            }
        }
        // A handle stored as optional data the checker proves present.
        const presentHandle = ts.isOptionalChain(expression)
            ? undefined
            : this.context.dataLowerer.presentStoredHandle(
                  owner,
                  expression.expression,
              );
        const presentRead =
            presentHandle &&
            (this.readOwnerProperty(presentHandle, expression) ??
                this.context.engineObjectProperties.read(
                    presentHandle,
                    expression,
                ));
        if (presentRead) return presentRead;
        const shaderFact = readShaderMaterialFact(
            this.context,
            owner,
            expression,
        );
        if (shaderFact) return shaderFact;
        // An event read the compile hook did not meet (a string
        // concatenation's operand).
        const workerEvent = readWorkerEventProperty(
            this.context,
            owner,
            expression,
        );
        if (workerEvent) return workerEvent;
        // A property nothing above claims is, on an engine object, one the
        // program adds to it.
        const added = this.context.engineObjectProperties.read(
            owner,
            expression,
        );
        if (added) return added;
        const familyMember = this.context.engineObjectProperties.refusal(
            owner,
            expression,
        );
        if (familyMember)
            return this.context.fail(
                expression,
                `'${this.propertyPathForDiagnostic(expression)}': ${familyMember}`,
            );
        return this.context.fail(
            expression,
            `Unsupported property value '${this.propertyPathForDiagnostic(expression)}' (owner ${owner.kind} ${owner.dataType ? JSON.stringify(owner.dataType) : "without data type"}).`,
        );
    }

    public lookupRecordProperty(
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        if (ts.isPropertyAccessExpression(expression.expression)) {
            // A path resolves one link at a time, through this same
            // non-throwing lookup: an owner nobody here can name is
            // still the data lowerer's to try, not an error.
            const nested = this.lookupRecordProperty(expression.expression);
            return nested ? this.readChainLink(nested, expression) : undefined;
        }
        if (!ts.isIdentifier(expression.expression)) {
            return undefined;
        }
        const owner =
            this.context.bindings.lookupOptional(expression.expression) ??
            (() => {
                const resolved = this.context.resolveStaticExpression(
                    expression.expression,
                );
                return resolved !== expression.expression
                    ? this.context.compileValue(resolved)
                    : undefined;
            })();
        return owner ? this.readChainLink(owner, expression) : undefined;
    }

    /** One link of a non-throwing lookup, with its chain's presence. */
    private readChainLink(
        owner: Value,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const read = this.readOwnerProperty(owner, expression);
        const value =
            read && owner.nativeCaptures
                ? {
                      ...read,
                      nativeCaptures: [
                          ...new Set([
                              ...(read.nativeCaptures ?? []),
                              ...owner.nativeCaptures,
                          ]),
                      ],
                  }
                : read;
        return value && ts.isOptionalChain(expression)
            ? this.propertyWithOwnerPresence(owner, value, expression)
            : value;
    }

    /**
     * A declared property of an engine handle that the table types as plain
     * data. The data lowerer asks here so a comparison, a sink and a binding
     * all read the one table the expression path reads, instead of each
     * growing its own notion of which handle properties are data.
     */
    public declaredDataProperty(
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        // The owner is looked up rather than compiled: this runs inside the
        // data lowerer's path resolution, which must stay free of emission
        // and of failure, and every current producer of a handle in a data
        // position is a bound local. The boundary this draws: a handle
        // STORED IN DATA (`groups[0]` out of a pushed vector) does not
        // resolve here — its owner path is data, not a local — so its
        // declared properties stay unreadable until this consults the
        // nested resolution `lookupRecordProperty` already implements.
        const owner = ts.isIdentifier(expression.expression)
            ? this.context.bindings.lookupOptional(expression.expression)
            : undefined;
        if (!owner || owner.kind === "data" || owner.kind === "record") {
            return undefined;
        }
        // Through the same single funnel every other read uses, so this
        // does not become a third reader of the table.
        const declared = this.readOwnerProperty(owner, expression);
        return declared?.dataType ? declared : undefined;
    }

    /** A member read by a generation-known string key is that property's read. */
    public readIndexedProperty(
        owner: Value,
        key: Value,
        access: ts.ElementAccessExpression,
    ): Value | undefined {
        if (key.staticString === undefined) return undefined;
        const property = ts.factory.createPropertyAccessExpression(
            access.expression,
            key.staticString,
        );
        ts.setTextRange(property, access);
        ts.setOriginalNode(property, access);
        ts.setTextRange(property.name, access.argumentExpression);
        ts.setOriginalNode(property.name, access.argumentExpression);
        const value = this.readResolvedProperty(owner, property);
        if (value) this.context.emitDiscardedValue(key);
        return value;
    }

    public readResolvedProperty(
        owner: Value,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const hydrated =
            this.context.classLowerer.hydrate(owner, expression.expression) ??
            owner;
        const value = this.readOwnerProperty(hydrated, expression);
        return value &&
            (hydrated.kind === "record" || ts.isOptionalChain(expression))
            ? this.propertyWithOwnerPresence(hydrated, value, expression)
            : value;
    }

    /**
     * A link read through an owner that may be absent, carrying the
     * owner's presence. An optional chain short-circuits as a whole
     * (`found?.position.y` is `undefined` when `found` is), so every link
     * of one carries it, not only the link spelled `?.`. A primitive read
     * in a chain is also selected against its type's default: its storage
     * read then never runs through an absent owner, whether a condition,
     * a `??`, a binding or a sink consumes it, while the presence flag
     * keeps saying it is absent.
     */
    public propertyWithOwnerPresence(
        owner: Value,
        value: Value,
        expression: ts.PropertyAccessExpression,
    ): Value {
        const ownerFlag = presenceFlagCpp(owner);
        const ownerPresent =
            ownerFlag ??
            (expression.questionDotToken &&
            owner.dataType?.kind === "struct" &&
            this.context.dataTypes.isReferenceStruct(owner.dataType.name)
                ? `static_cast<bool>(${owner.cpp})`
                : undefined);
        if (ownerPresent === undefined) return value;
        const valuePresent = presenceFlagCpp(value);
        const present =
            valuePresent === undefined
                ? ownerPresent
                : `(${ownerPresent} && ${valuePresent})`;
        // Only a flag the owner CARRIES can be absent under the read: an
        // owner the data lowerer's own optional access hands in is the
        // present one, already tested, and carries none.
        if (
            ownerFlag === undefined ||
            knownCondition(ownerFlag) === true ||
            !ts.isOptionalChain(expression) ||
            !isStoredPrimitiveRead(value)
        )
            return { ...value, optionalFoundCpp: present };
        const { nativeLvalue, ...read } = value;
        return {
            ...read,
            cpp: `(${ownerFlag} ? ${value.cpp} : std::remove_cvref_t<decltype(${value.cpp})>{})`,
            optionalFoundCpp: present,
        };
    }

    /**
     * One link of a path, once the owner is resolved. Every read site
     * ends here -- the general property path, the static evaluator's
     * lookup, the data lowerer's plain-data property bridge, and each
     * nested link -- so a path resolves the same way wherever it is
     * written and however deep it goes. The readings that are not a
     * declared field lookup live here because they are what differs, and
     * each used to sit in only one of the two paths: `camera.target` and
     * the geometry-task outputs resolved in an expression but not in a
     * numeric context.
     *
     * A record owner is the exception: this returns the property or
     * nothing, because the lookup path must stay non-throwing for the
     * data lowerer to try next. The general path handles records itself,
     * where a missing property is an error with a message.
     */
    /**
     * A member a function object never received, read as `undefined`: the
     * function carries no installed properties, and a program type declares
     * the member optional (`(() => T) & { onResize?: ... }`). Installed
     * properties live in callable records; stored functions must prove no
     * such record lost its properties into their storage. Function intrinsic
     * and prototype members remain library declarations.
     */
    public readUninstalledFunctionMember(
        owner: Value,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const declaration = callbackFunction(this.context.checker, owner);
        const stored = owner.dataType?.kind === "function";
        if (
            (!stored && owner.kind !== "callback") ||
            (!stored && owner.dataType !== undefined) ||
            owner.recordProperties !== undefined ||
            owner.intrinsicName !== undefined ||
            owner.hostFunction !== undefined ||
            (!stored &&
                (!declaration ||
                    !(
                        ts.isArrowFunction(declaration) ||
                        ts.isFunctionExpression(declaration)
                    ))) ||
            writeSiteOf(expression) !== undefined
        )
            return undefined;
        const members =
            accessedPropertySymbol(this.context.checker, expression)
                ?.declarations ?? [];
        const optional =
            members.length > 0 &&
            members.every(
                (member) =>
                    (ts.isPropertySignature(member) ||
                        ts.isMethodSignature(member)) &&
                    member.questionToken !== undefined &&
                    declarationOrigin(member) === "program",
            );
        if (!optional) return undefined;
        if (owner.dataType?.kind === "function")
            this.context.dataLowerer.noteFunctionProperties(
                owner.dataType,
                "reads",
                expression,
            );
        this.context.emitDiscardedValue(owner);
        return undefinedValue();
    }

    private readOwnerProperty(
        owner: Value,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const exported = this.context.moduleNamespaces.member(
            owner,
            expression.name.text,
            expression,
        );
        if (exported) return exported;
        // An engine object the pinned package makes is an object literal:
        // its constructor is `Object`, whose name is "Object".
        const engineObject =
            owner.kind === "data" && owner.dataType?.kind === "handle"
                ? owner.dataType.handle
                : owner.kind;
        if (
            expression.name.text === "constructor" &&
            isPinnedEngineObjectKind(engineObject)
        )
            return {
                kind: "record",
                cpp: "",
                recordProperties: {
                    name: staticStringValue("Object", (text) =>
                        this.context.cppString(text),
                    ),
                },
            };
        // A retained element's own reads, an optional chain's link included.
        const elementOwner =
            this.context.ui.elementOfHandle(owner, expression.expression) ??
            owner;
        const element =
            elementOwner.kind === "ui-element"
                ? this.elementProperty(
                      elementOwner,
                      expression.name.text,
                      expression.expression,
                      expression,
                  )
                : undefined;
        if (element) return element;
        const media = readMediaQueryProperty(this.context, owner, expression);
        if (media) return media;
        const character = readCharacterProperty(
            this.context,
            owner,
            expression.name.text,
        );
        if (character) return character;
        const physics = readPhysicsProperty(this.context, owner, expression);
        if (physics) return physics;
        const staticProperty = this.context.bindings.currentRecordMember(
            owner,
            [expression.name.text],
        );
        if (
            staticProperty &&
            !(owner.kind === "data" && owner.dataType?.kind === "struct")
        ) {
            // A materialized record can still carry an exact value for a
            // property produced during static iteration. Prefer that fact
            // over reconstructing the field from its wider declared type
            // (notably `boolean | undefined`), just as a plain record does.
            return staticProperty;
        }
        // A typed-array class however it was named (`view.constructor`, an
        // alias): its one numeric constant.
        if (
            owner.kind === "typed-array-constructor" &&
            owner.typedArrayConstructor &&
            expression.name.text === "BYTES_PER_ELEMENT"
        )
            return numberConstantValue(
                typedArrayBytesPerElement(owner.typedArrayConstructor),
            );
        if (owner.kind === "record") {
            const accessor = owner.recordGetters?.[expression.name.text];
            if (accessor) {
                return this.context.compileRecordGetter(owner, accessor);
            }
            return undefined;
        }
        const uninstalled = this.readUninstalledFunctionMember(
            owner,
            expression,
        );
        if (uninstalled) return uninstalled;
        // A handle collection's size. The concept's other operations are
        // its loop and its searches; this is the same native vector read
        // through its one remaining JavaScript member, which is how both
        // VAT scenes ask whether the file carried any clips at all.
        if (
            owner.kind === "handle-collection" &&
            owner.handleCollection &&
            expression.name.text === "length"
        ) {
            return {
                kind: "number",
                cpp:
                    "static_cast<double>(" +
                    `${owner.handleCollection.containerCpp}.size())`,
                engineCpp: owner.handleCollection.engineCpp,
            };
        }
        if (owner.kind === "data") {
            const dataProperty =
                this.context.dataLowerer.compilePropertyFromValue(
                    owner,
                    expression,
                );
            if (dataProperty) {
                return dataProperty;
            }
        }
        const frozenParticleProperty = readFrozenParticleProperty(
            this.context,
            owner,
            expression.name.text,
            expression,
        );
        if (frozenParticleProperty) return frozenParticleProperty;
        const textProperty = readTextProperty(
            this.context,
            owner,
            expression.name.text,
            expression,
        );
        if (textProperty) return textProperty;
        const libraryProperty = readLoweredRecordProperty(
            this.context,
            owner,
            expression,
        );
        if (libraryProperty) return libraryProperty;
        const inputProperty = readNodeInputProperty(
            this.context,
            owner,
            expression.name.text,
            expression,
        );
        if (inputProperty) return inputProperty;
        // A live pure-2D binding's bridges, and the one path scene code
        // reads through one: `bridge.system.buffer.alive`, the simulated
        // count the generated registrar keeps. `bridges` is the pin's own
        // array, read as the binding again so the element access that
        // follows names one bridge by index -- the same shape
        // `set.systems[k]` takes.
        if (
            owner.kind === "node-particle-2d-binding" &&
            expression.name.text === "bridges" &&
            owner.nodeParticleLive
        ) {
            return owner;
        }
        if (
            owner.kind === "node-particle-2d-bridge" &&
            expression.name.text === "system"
        ) {
            return { ...owner, kind: "node-particle-system" };
        }
        if (
            owner.kind === "node-particle-system" &&
            expression.name.text === "buffer" &&
            owner.nodeParticleLive
        ) {
            return { ...owner, kind: "node-particle-buffer" };
        }
        if (
            owner.kind === "node-particle-buffer" &&
            expression.name.text === "alive" &&
            owner.nodeParticleLive
        ) {
            return {
                kind: "number",
                cpp: particleSprite2DAliveCpp(
                    owner.nodeParticleRequestIndex!,
                    owner.nodeParticleBridgeIndex!,
                ),
                dataType: { kind: "number" },
            };
        }
        // The same table the general property path reads. Keeping a
        // second copy here is what made `camera.ortho.halfHeight`
        // resolve in an expression but not in a numeric context: the
        // copy was never told about the orthographic bounds.
        const declared = readProperty(
            this.context,
            owner,
            expression.name.text,
            expression,
        );
        if (declared) {
            return declared;
        }
        if (owner.kind === "tuple" && expression.name.text === "length") {
            const length = owner.tupleElements?.length ?? 0;
            return {
                kind: "number",
                cpp: `${length}.0f`,
                staticNumber: length,
            };
        }
        if (owner.kind === "string" && expression.name.text === "length") {
            const length = owner.staticString?.length;
            if (length === undefined) this.context.reachJsData();
            return {
                kind: "number",
                cpp:
                    length === undefined
                        ? `bbl::js::string_length(${owner.cpp})`
                        : doubleLiteral(length),
                ...(length === undefined ? {} : { staticNumber: length }),
                dataType: { kind: "number" },
            };
        }
        if (owner.kind === "engine" && expression.name.text === "msaaSamples") {
            const count = knownEngineSampleCount(owner);
            if (count === undefined)
                return {
                    kind: "number",
                    cpp: engineSampleCountCpp(owner),
                    dataType: { kind: "number" },
                };
            return {
                kind: "number",
                cpp: `${count}.0f`,
                staticNumber: count,
            };
        }
        if (
            owner.kind === "frame-graph-context" &&
            expression.name.text === FRAME_GRAPH_CONTEXT.graph
        ) {
            return owner;
        }
        // The native list holds the pin's tasks only, but the pin's also
        // holds its shadow task and its transmission image-processing task,
        // which native passes replace, so its indices still differ. A
        // removal by the position it finds names the same task in both.
        if (
            (owner.kind === "frame-graph" ||
                owner.kind === "frame-graph-context") &&
            expression.name.text === "_tasks" &&
            taskListRemoval(this.context, expression)
        )
            return owner;
        if (owner.kind === "frame-graph" && expression.name.text === "_tasks")
            this.context.fail(
                expression,
                "FrameGraph._tasks is private and is not represented: the pin's list holds a shadow task and a transmission image-processing task the native scene task list does not, so its indices differ. Removing a task from a live graph is refused.",
            );
        if (
            owner.kind === "utility-layer" &&
            expression.name.text === "scene"
        ) {
            const engine = this.context.requireEngine(owner, expression);
            return {
                kind: "scene",
                cpp: `bbl::utility_layer_scene(${engine}, ${owner.cpp})`,
                engineCpp: engine,
                sceneEnvironmentState: {
                    rotationSet: false,
                    hasTexturedSkybox: false,
                },
                sceneTopologyState: { lights: [] },
            };
        }
        if (owner.kind === "position-gizmo") {
            const parts: Readonly<
                Record<
                    string,
                    {
                        index: number;
                        kind: "axis-drag-gizmo" | "plane-drag-gizmo";
                    }
                >
            > = {
                xGizmo: { index: 0, kind: "axis-drag-gizmo" },
                yGizmo: { index: 1, kind: "axis-drag-gizmo" },
                zGizmo: { index: 2, kind: "axis-drag-gizmo" },
                xPlaneGizmo: { index: 3, kind: "plane-drag-gizmo" },
                yPlaneGizmo: { index: 4, kind: "plane-drag-gizmo" },
                zPlaneGizmo: { index: 5, kind: "plane-drag-gizmo" },
            };
            const part = parts[expression.name.text];
            if (part) {
                const engine = this.context.requireEngine(owner, expression);
                const cpp = `${owner.cpp}.parts[${part.index}]`;
                const drag: Value = {
                    kind: "pointer-drag",
                    cpp: `${handleCppType("pointer-drag")}{${cpp}.value}`,
                    engineCpp: engine,
                    dataType: { kind: "handle", handle: "pointer-drag" },
                };
                return valueForKind(part.kind, {
                    cpp,
                    engineCpp: engine,
                    ...(part.index >= 3
                        ? {
                              optionalFoundCpp: `${owner.cpp}.part_count > ${part.index}u`,
                              truthinessCpp: `${owner.cpp}.part_count > ${part.index}u`,
                          }
                        : {}),
                    recordProperties: {
                        drag,
                        _disposePointer: {
                            kind: "data",
                            cpp: `${recordAt(`${engine}.edit_gizmos`, cpp)}.dispose_pointer`,
                            dataType: {
                                kind: "function",
                                parameters: [],
                            },
                        },
                    },
                });
            }
        }
        if (owner.kind === "pointer-drag") {
            const engine = this.context.requireEngine(owner, expression);
            const record = `${recordAt(`${engine}.edit_gizmos`, owner.cpp)}`;
            if (
                expression.name.text === "enabled" ||
                expression.name.text === "dragging" ||
                expression.name.text === "hovering"
            ) {
                return {
                    kind: "boolean",
                    cpp: `${record}.${expression.name.text}`,
                    dataType: { kind: "boolean" },
                    nativeLvalue: true,
                };
            }
            if (expression.name.text === "_colliders") {
                return {
                    kind: "record",
                    cpp: "",
                    recordProperties: {
                        includes: {
                            kind: "data",
                            cpp:
                                `std::function<bool(${handleCppType("mesh")})>{` +
                                `[&](${handleCppType("mesh")} mesh) { return ` +
                                `bbl::pointer_drag_has_collider(${engine}, ` +
                                `${owner.cpp}, mesh); }}`,
                            dataType: {
                                kind: "function",
                                parameters: [
                                    { kind: "handle", handle: "mesh" },
                                ],
                                result: { kind: "boolean" },
                            },
                        },
                    },
                };
            }
            if (
                expression.name.text === "onHoverStart" ||
                expression.name.text === "onHoverEnd"
            ) {
                return {
                    kind: "record",
                    cpp: "",
                    recordProperties: {
                        notify: {
                            kind: "data",
                            // An engine read through owned storage is an
                            // expression, which only an init-capture names.
                            cpp: `std::function<void()>{[&hover_engine = ${engine}, drag = ${owner.cpp}]() { bbl::pointer_drag_hover(hover_engine, drag, ${expression.name.text === "onHoverStart"}); }}`,
                            dataType: {
                                kind: "function",
                                parameters: [],
                            },
                        },
                    },
                };
            }
        }
        const vector =
            owner.kind === "camera"
                ? cameraVectorField(expression.name.text)
                : undefined;
        if (vector) {
            // Not a field but three of them: the record this synthesizes
            // is what makes `camera.position.x`, `camera.target.x`, and
            // destructuring either vector read the same components.
            const engine = this.context.requireEngine(owner, expression);
            const cameraVector = {
                owner: { ...owner, engineCpp: engine },
                field: vector,
            } as const;
            return {
                kind: "record",
                cpp: "",
                cameraVector,
                recordProperties: cameraVectorProperties(cameraVector),
            };
        }
        const clustered = clusteredLightProperty(
            this.context,
            owner,
            expression.name.text,
            expression,
        );
        if (clustered) return clustered;
        if (
            owner.kind === "light" &&
            (expression.name.text === "position" ||
                expression.name.text === "direction")
        ) {
            const engine = this.context.requireEngine(owner, expression);
            const vector = expression.name.text;
            const record = `${recordAt(`${engine}.lights`, owner.cpp)}`;
            const component = (name: "x" | "y" | "z"): Value => ({
                kind: "number",
                cpp: `${record}.${vector}.${name}`,
                dataType: { kind: "number" },
                engineCpp: engine,
            });
            return {
                kind: "record",
                cpp: "",
                recordProperties: {
                    x: component("x"),
                    y: component("y"),
                    z: component("z"),
                },
            };
        }
        const sceneNodeTransform = sceneNodeTransformDescriptor(
            expression.name.text,
        );
        if (
            ["scene-node", "transform-node", "asset-root"].includes(owner.kind)
        ) {
            const property = expression.name.text;
            if (property === "visible" || property === "thinInstances") {
                this.context.reachFeature("scene:node-transforms", expression);
                const engineCpp = this.context.requireEngine(owner, expression);
                if (property === "visible") {
                    this.context.reachFeature("mesh:visible", expression);
                    return {
                        kind: "data",
                        cpp: `bbl::scene_node_visibility(${engineCpp}, ${owner.cpp}).source_value()`,
                        dataType: {
                            kind: "optional",
                            inner: { kind: "boolean" },
                            undefinedOnly: true,
                        },
                        engineCpp,
                        freshData: true,
                    };
                }
                this.context.reachFeature("mesh:thin-instances", expression);
                return {
                    kind: "data",
                    engineCpp,
                    cpp: `bbl::scene_node_thin_instance_pool(${engineCpp}, ${owner.cpp})`,
                    dataType: {
                        kind: "optional",
                        inner: { kind: "handle", handle: "thin-instance-pool" },
                        undefinedOnly: true,
                    },
                };
            }
        }
        if (
            expression.name.text === "children" &&
            ["mesh", "transform-node", "scene-node", "asset-root"].includes(
                owner.kind,
            )
        ) {
            this.context.reachFeature("scene:node-transforms", expression);
            const engineCpp = this.context.requireEngine(owner, expression);
            const containerCpp = `bbl::scene_node_children(${engineCpp}, ${owner.cpp})`;
            return {
                kind: "handle-collection",
                cpp: containerCpp,
                engineCpp,
                handleCollection: {
                    property: "children",
                    temporaryLabel: "scene_node_child",
                    containerCpp,
                    elementKind: "scene-node",
                    elementCppType: handleCppType("scene-node"),
                    engineCpp,
                },
            };
        }
        if (
            (owner.kind === "mesh" ||
                owner.kind === "transform-node" ||
                owner.kind === "scene-node" ||
                owner.kind === "asset-root") &&
            sceneNodeTransform
        ) {
            const engine = this.context.requireEngine(owner, expression);
            if (owner.kind === "scene-node") {
                this.context.reachFeature("scene:node-transforms", expression);
            }
            const vectorOwner = { ...owner, engineCpp: engine };
            return {
                kind: "record",
                cpp: "",
                sceneNodeVector: {
                    owner: vectorOwner,
                    transform: sceneNodeTransform,
                },
                recordProperties: sceneNodeVectorProperties(
                    vectorOwner,
                    sceneNodeTransform,
                    owner.kind === "scene-node" || owner.kind === "asset-root",
                ),
            };
        }
        if (
            owner.kind === "task" &&
            isEffectTaskMethodName(expression.name.text)
        )
            return this.effectTaskMethod(owner, expression);
        if (
            owner.kind === "scene" &&
            expression.name.text === "defaultRenderTask"
        ) {
            const task = this.context.ensureDefaultRenderTask(
                owner,
                expression,
            );
            this.context.emit({ kind: "expression", code: `${task.setup};` });
            const handle = defaultRenderTaskHandleCpp(task.sceneCpp);
            return {
                kind: "task",
                cpp: handle,
                engineCpp: this.context.requireEngine(owner, expression),
                optionalFoundCpp: handleFoundCpp(handle),
            };
        }
        if (owner.kind === "task" && expression.name.text === "config") {
            const task = this.context.bindings.pinValueToTemporary(
                owner,
                "render_task_config",
                expression.expression,
            );
            const engineCpp = this.context.requireEngine(task, expression);
            const cpp = renderTaskTargetsCpp(engineCpp, task.cpp);
            const target = (field: "rt" | "rst"): Value => ({
                kind: "render-target",
                cpp: `${cpp}.${field}`,
                dataType: { kind: "handle", handle: "render-target" },
                engineCpp,
                ...(field === "rst"
                    ? { optionalFoundCpp: handleFoundCpp(`${cpp}.rst`) }
                    : {}),
            });
            return {
                kind: "record",
                cpp: "",
                recordProperties: { rt: target("rt"), rst: target("rst") },
            };
        }
        if (owner.kind === "task" && owner.geometryTask) {
            return this.readGeometryTaskProperty(
                owner,
                owner.geometryTask,
                expression,
            );
        }
        if (
            owner.kind === "task" &&
            (owner.postProcessTask || owner.postProcessComposite) &&
            expression.name.text === "outputTexture"
        ) {
            // Chaining a pass onto the one before it reads a field. A
            // composite's public output may precede a history update pass;
            // generation resolves it from the pinned facade's identity.
            return {
                kind: "render-target",
                cpp: postProcessOutputTargetCpp(
                    this.context.requireEngine(owner, expression),
                    owner.cpp,
                ),
                ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
            };
        }
        if (owner.ssaoTask) {
            return this.readSsaoProperty(owner, owner.ssaoTask, expression);
        }
        if (owner.kind === "task" && owner.screenSpaceTask) {
            // The pin publishes three targets on a screen-space task: its
            // output (the composite's, or the stable effect target when it
            // composes nothing) and the stable target under the effect's
            // own name. All three are record fields the factory resolved.
            const target = SCREEN_SPACE_TASK.targetCpp(
                this.context.requireEngine(owner, expression),
                owner.screenSpaceTask.intrinsic,
                owner.cpp,
                expression.name.text,
            );
            if (target === undefined) return undefined;
            return {
                kind: "render-target",
                cpp: target,
                ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
            };
        }
        return undefined;
    }

    /**
     * An effect task's `record` / `dispose` read as a function: the one
     * scene code put there, else the pin's own method on this task. The
     * frame graph calls whichever the slot holds when it records the task.
     */
    private effectTaskMethod(
        owner: Value,
        expression: ts.PropertyAccessExpression,
    ): Value {
        const dispose = expression.name.text === "dispose";
        requireEffectTaskMethodOwner(this.context, owner, expression);
        reachEffectTaskMethod(this.context, expression);
        return {
            kind: "data",
            cpp: `bbl::effect_task_method(${this.context.requireEngine(owner, expression)}, ${owner.cpp}, ${dispose})`,
            dataType: { kind: "function", parameters: [], identity: true },
        };
    }

    /**
     * An SSAO task's published records and the settings they hold, read live
     * off the task the generated factory created (`SSAO_RECORD_FIELDS`).
     */
    private readSsaoProperty(
        owner: Value,
        manifest: SsaoTaskManifest,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const property = expression.name.text;
        const record = ssaoRecordOf(owner);
        if (!record) return undefined;
        const engine = this.context.requireEngine(owner, expression);
        const engineCpp = owner.engineCpp ? { engineCpp: owner.engineCpp } : {};
        const native = ssaoRecordCpp(record, engine, owner.cpp);
        const field = SSAO_RECORD_FIELDS[record][property];
        if (field)
            return { kind: field.kind, cpp: `${native}.${field.native}` };
        if (record !== "task") return undefined;
        if (property === "temporal") {
            return {
                kind: "task-record",
                cpp: ssaoTemporalCpp(owner.cpp),
                taskRecord: "temporal",
                ssaoTask: manifest,
                ...engineCpp,
            };
        }
        if (property === "outputTexture")
            return {
                kind: "render-texture",
                cpp: SSAO_OUTPUT_TEXTURE.cpp(owner.cpp),
                ...SSAO_OUTPUT_TEXTURE.facts,
                ...engineCpp,
            };
        if (property === "normalTexture") {
            // The task's normal input, or null: the attachment it holds.
            return {
                kind: "render-texture",
                cpp: `${native}.normal.value()`,
                renderTextureSource: "geometry",
                optionalStorageCpp: `${native}.normal`,
                truthinessCpp: `${native}.normal.has_value()`,
                ...engineCpp,
            };
        }
        return undefined;
    }

    /**
     * A geometry task's outputs, which are gated on what the task was
     * asked to write rather than on the property name alone.
     */
    private readGeometryTaskProperty(
        owner: Value,
        task: GeometryOutputTaskManifest,
        expression: ts.PropertyAccessExpression,
    ): Value | undefined {
        const texture = geometryTaskTexture(
            task,
            expression.name.text,
            (message) => this.context.fail(expression, message),
        );
        if (!texture) return undefined;
        return {
            kind: "render-texture",
            cpp: texture.cpp(owner.cpp),
            ...texture.facts,
            ...(owner.engineCpp ? { engineCpp: owner.engineCpp } : {}),
        };
    }
}
