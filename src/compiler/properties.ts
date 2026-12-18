import { snakeCase } from "../cpp-literals.js";
import { CAMERA_LIMIT_PROPERTIES } from "./camera-setters.js";
import { MEDIA_QUERY } from "./canvas.js";
import { type DataType } from "./data-types.js";
import {
    isEngineObjectKind,
    type EngineObjectKind,
} from "./data-types/handles.js";
import { ssaoTemporalCpp } from "./intrinsics/ssao-options.js";
import { VAT_BAKE_FIELDS, vatBakeFieldCpp } from "./intrinsics/vat.js";
import {
    NODE_INPUTS_FEATURE,
    nodeMaterialInputsCpp,
} from "./node-input-surface.js";
import { physicsBodyNodeCpp } from "./physics-surface.js";
import { physicsViewerSceneCpp } from "./physics-viewer-material.js";
import { surfaceMaxPixelRatioCpp } from "./surface-pixel-ratio.js";
import {
    TEXT_LAYER_SCALARS,
    textDataExtentCpp,
    textDataRunsCpp,
    textLayerMemberCpp,
} from "./text-surface.js";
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
import { webAudioMemberRead } from "../lowering/web-platform-schema.js";
import {
    SCENE_NODE_TRANSFORMS,
    sceneNodeLaneCpp,
} from "../scene-node-transform-descriptor.js";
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
import {
    DEFAULT_RENDER_TASK_READ,
    FRAME_GRAPH_CONTEXT,
    GPU_PICKING,
    propertyGroupReadCpp,
    retainedRenderTextureCpp,
    type TypedArrayElement,
} from "../engine-operations.js";
import { recordAt } from "./record-access.js";
import {
    optionalPresentCpp,
    type Feature,
    type Value,
    type ValueKind,
} from "./types.js";
import { RENDER_TARGET_FACADE_FEATURE } from "./render-target-options.js";

/** A native helper definition registered once at namespace scope when a property read emits. */
export interface PropertyNativeDefinition {
    readonly name: string;
    readonly lower: (name: string) => {
        readonly prototype: string;
        readonly lines: readonly string[];
    };
}

/** The C++ spelling and result shape an engine property read yields (`EngineSpelled`). */
export interface PropertyReadSpelling {
    readonly cpp: string;
    readonly handle?: EngineObjectKind;
    readonly primitive?: "number" | "boolean" | "string";
    readonly value?: true;
}

/** Explicit IR engine-read spelling owned by a property rule. */
interface PropertyEngineRead {
    readonly cpp: (
        ownerCpp: string,
        engineCpp: string,
        storedEngine: string,
    ) => string;
    readonly handle?: EngineObjectKind;
    readonly primitive?: "number" | "boolean" | "string";
    readonly value?: true;
}

/**
 * Unified descriptor for an engine handle property read (`enginePropertyReadRule`),
 * shared by engine reach (`.features`) and engine emission (`.native`, `.spell`).
 */
export interface EnginePropertyReadRule {
    /** Features made reachable by reading this property (0, 1, or more). */
    readonly features: readonly Feature[];
    /** Optional native helper definition to register before spelling. */
    readonly native?: PropertyNativeDefinition;
    /**
     * Spells the native read expression and its result shape; undefined when
     * the rule is a non-primitive `helperDataRead` value (`helperDataValue`).
     */
    readonly spell?: (
        ownerCpp: string,
        engineCpp: string,
        storedEngine: string,
    ) => PropertyReadSpelling;
}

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
     *               which this runtime satisfies by construction;
     *   `engineRead` -- explicit IR engine read spelling over owner/engine.
     */
    record?: readonly [collection: string, field: string];
    field?: string;
    helper?: string;
    engineRead?: PropertyEngineRead;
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
    /** Multiple (or single) features this property read makes reachable. */
    features?: readonly Feature[];
    /** A native function definition registered once when this read emits. */
    native?: PropertyNativeDefinition;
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

const NO_FEATURES: readonly Feature[] = [];

function ruleFeatures(rule: PropertyRead): readonly Feature[] {
    if (rule.features) return rule.features;
    return rule.feature ? [rule.feature] : NO_FEATURES;
}

/** Lazily-built property rules (`buildPropertyRules`) so cyclic imports stay initialized. */
let cachedPropertyRules: readonly PropertyRule[] | undefined;

function getPropertyRules(): readonly PropertyRule[] {
    return (cachedPropertyRules ??= buildPropertyRules());
}

/** Each (owner, property) pair's property rules, in table order (`propertyRulesOf`). */
let propertyRulesByKey: Map<string, PropertyRule[]> | undefined;

/** The property rules claiming `owner.property`, in table order. */
function propertyRulesOf(
    owner: string,
    property: string,
): readonly PropertyRule[] {
    if (!propertyRulesByKey) {
        propertyRulesByKey = new Map();
        for (const rule of getPropertyRules()) {
            const key = `${rule.owner}:${rule.property}`;
            let rules = propertyRulesByKey.get(key);
            if (!rules) propertyRulesByKey.set(key, (rules = []));
            rules.push(rule);
        }
    }
    return propertyRulesByKey.get(`${owner}:${property}`) ?? [];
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
function nativeLocation(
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
 * Unified descriptor for reading an engine handle's `owner.property`, shared
 * by engine reach (`.features`) and engine emission (`.native`, `.spell`).
 *
 * Covers explicit `engineRead` rules (including multi-feature lists, native
 * definitions, and record-field spellings), barrier properties, handle
 * collections, helper rules, and numeric or handle access rules. Returns undefined for
 * plain `record`/`field` reads whose boxing depends on the read's TS type
 * (`fieldLocation`), lowered library records, and reach-recorded contextual
 * reads.
 */
export function enginePropertyReadRule(
    owner: EngineObjectKind,
    property: string,
): EnginePropertyReadRule | undefined {
    // A property group's public fields live in `PROPERTY_GROUP_FIELDS` (`propertyGroupReadCpp`).
    if (owner === "property-animation-group") {
        const probe = propertyGroupReadCpp("", property);
        if (probe)
            return {
                features: NO_FEATURES,
                spell: (ownerCpp) => {
                    const read = propertyGroupReadCpp(ownerCpp, property)!;
                    return { cpp: read.cpp, primitive: read.kind };
                },
            };
    }
    const rules = propertyRulesOf(owner, property);
    for (const rule of rules) {
        if ("engineRead" in rule && rule.engineRead) {
            const read = rule.engineRead;
            return {
                features: ruleFeatures(rule),
                ...(rule.native ? { native: rule.native } : {}),
                spell: (ownerCpp, engineCpp, storedEngine) => ({
                    cpp: read.cpp(ownerCpp, engineCpp, storedEngine),
                    ...(read.handle ? { handle: read.handle } : {}),
                    ...(read.primitive ? { primitive: read.primitive } : {}),
                    ...(read.value ? { value: true } : {}),
                }),
            };
        }
    }
    for (const rule of rules) {
        if ("barrier" in rule && rule.barrier)
            return {
                features: ruleFeatures(rule),
                spell: () => ({ cpp: "bbl::ir::Value()", value: true }),
            };
    }
    const collection = ruleFor(
        handleCollectionsByKey,
        { kind: owner },
        property,
    );
    if (collection)
        return {
            features: NO_FEATURES,
            spell: (ownerCpp, engineCpp) => ({
                cpp: `bbl::ir::engine_array(${nativeLocation(collection, ownerCpp, engineCpp)})`,
            }),
        };
    const helper = rules.find(
        (rule): rule is PropertyRead & { readonly helper?: string } =>
            "helper" in rule,
    );
    if (helper?.helper !== undefined) {
        const fn = helper.helper;
        const features = ruleFeatures(helper);
        if (isEngineObjectKind(helper.value)) {
            const handle = helper.value;
            if (helper.optionalFound) {
                const found = helper.optionalFound;
                return {
                    features,
                    spell: (ownerCpp, engineCpp) => ({
                        cpp: `[&](const auto& owner) -> bbl::ir::Value { if (!(${found("owner", engineCpp)})) return bbl::ir::Value(); return bbl::ir::box_engine(${helperCallCpp(helper, fn, "owner", engineCpp)}); }(${ownerCpp})`,
                        value: true,
                    }),
                };
            }
            return {
                features,
                spell: (ownerCpp, engineCpp) => ({
                    cpp: helperCallCpp(helper, fn, ownerCpp, engineCpp),
                    handle,
                }),
            };
        }
        if (helper.value === "data" && helper.dataType !== undefined) {
            const kind = helper.dataType.kind;
            if (kind === "string" || kind === "number" || kind === "boolean")
                return {
                    features,
                    spell: (ownerCpp, engineCpp) => ({
                        cpp: helperCallCpp(helper, fn, ownerCpp, engineCpp),
                        primitive: kind,
                    }),
                };
            // Non-primitive data reads are spelled by `helperDataValue`,
            // while reach still gets their features from this descriptor.
            return { features };
        }
        if (
            helper.value === "boolean" ||
            helper.value === "string" ||
            helper.value === "number"
        ) {
            const primitive = helper.value;
            return {
                features,
                spell: (ownerCpp, engineCpp) => ({
                    cpp: helperCallCpp(helper, fn, ownerCpp, engineCpp),
                    primitive,
                }),
            };
        }
        if (helper.value === "promise")
            return {
                features,
                spell: (ownerCpp, engineCpp) => ({
                    cpp: `bbl::ir::promise_void(${helperCallCpp(helper, fn, ownerCpp, engineCpp)})`,
                    value: true,
                }),
            };
    }
    for (const rule of rules) {
        if (!("access" in rule) || !rule.access) continue;
        const { access, value } = rule;
        if (value === "number" || isEngineObjectKind(value))
            return {
                features: ruleFeatures(rule),
                spell: (ownerCpp) => ({
                    cpp: access(ownerCpp),
                    ...(value === "number"
                        ? { primitive: value }
                        : { handle: value }),
                }),
            };
    }
    return undefined;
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
    for (const rule of propertyRulesOf(owner, property))
        if (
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
    const feature = rule ? ruleFeatures(rule)[0] : undefined;
    return rule?.helper !== undefined && isEngineObjectKind(rule.value)
        ? {
              cpp: helperCallCpp(rule, rule.helper, ownerCpp, engineCpp),
              handle: rule.value,
              ...(feature ? { feature } : {}),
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
    const feature = rule ? ruleFeatures(rule)[0] : undefined;
    return rule?.helper !== undefined &&
        rule.value === "data" &&
        rule.dataType !== undefined
        ? {
              cpp: helperCallCpp(rule, rule.helper, ownerCpp, engineCpp),
              dataType: rule.dataType,
              ...(feature ? { feature } : {}),
              ...(rule.pinnedTypedArray
                  ? { pinnedTypedArray: rule.pinnedTypedArray }
                  : {}),
          }
        : undefined;
}

/**
 * A store to an engine object's `owner.property` whose helper answers the
 * native field itself (`writable`): the kind of value it takes, and the
 * store of `value` spelled; undefined for another property.
 */
export function helperStoreCpp(
    owner: string,
    property: string,
):
    | {
          readonly value: ValueKind;
          readonly dataType?: DataType;
          readonly cpp: (
              ownerCpp: string,
              engineCpp: string,
              value: string,
          ) => string;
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
 * (`bbl::DomEventTargetValue`; the latter two optional).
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
 * A read of `owner.link.property` whose `link` names no value of its own
 * (`engine._pbrFallbackTex.texture`, `scene._renderables.length`): what
 * device recovery rebuilds, read over the owner held as `ownerCpp`.
 */
export interface EnginePathRead {
    readonly owner: ValueKind;
    readonly link: string;
    readonly property: string;
    readonly value: "gpu-texture" | "number";
    readonly cpp: (ownerCpp: string) => string;
    readonly feature: Feature;
}

const ENGINE_PATH_READS: readonly EnginePathRead[] = [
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
 * `height` as a double.
 */
function storedTextureSizeCpp(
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
    for (const rule of propertyRulesOf(owner, property))
        if (
            "retag" in rule &&
            rule.retag &&
            "optionalFound" in rule &&
            rule.optionalFound
        )
            return { kind: rule.value, found: rule.optionalFound };
    return undefined;
}

/** The helper rule that claims `owner.property`, if one does. */
function helperRule(
    owner: string,
    property: string,
): (PropertyRead & { readonly helper?: string }) | undefined {
    for (const rule of propertyRulesOf(owner, property))
        if ("helper" in rule) return rule;
    return undefined;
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
    for (const rule of propertyRulesOf(owner, property))
        if (("record" in rule || "field" in rule) && "value" in rule)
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
    for (const rule of propertyRulesOf(owner, property))
        if (("record" in rule || "field" in rule) && "value" in rule)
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
 * The JavaScript primitive (`number`, `boolean`, `string`) a field rule's
 * read of `owner.property` yields as its native field, where one claims it
 * and the field is no optional; IR engine emission converts the read from it.
 */
export function fieldPrimitive(
    owner: string,
    property: string,
): "number" | "boolean" | "string" | undefined {
    for (const rule of propertyRulesOf(owner, property))
        if (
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
function spriteRendererLayersCpp(engine: string, renderer: string): string {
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
function buildPropertyRules(): readonly PropertyRule[] {
    return [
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
            owner: "task",
            property: "enabled",
            value: "boolean",
            record: ["frame_tasks", "render_enabled"],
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
        // The engine's draw calls of its last frame, read live.
        {
            owner: "engine",
            property: "drawCallCount",
            value: "number",
            access: (engine) =>
                `static_cast<double>(${engine}.draw_call_count)`,
            impure: true,
        },
        ...(["audio-bus", "audio-source"] as const).map(
            (owner): PropertyRead => ({
                owner,
                property: "name",
                value: "data",
                access: (record) => `${record}->name`,
                dataType: { kind: "string" },
            }),
        ),
        {
            owner: "audio-engine-media-stream",
            property: "stream",
            value: "media-stream",
            access: (record) => `${record}->stream`,
        },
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
        ...SOURCE_LOOP_MEMBERS.map(
            ([property, value, native]): PropertyRead => ({
                owner: "audio-node",
                property,
                value,
                helper: `bbl::pal::audio_${native}`,
                feature: "audio:buffer-source",
                impure: true,
            }),
        ),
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
        {
            owner: "audio-node",
            property: "mediaStream",
            value: "media-stream",
            helper: "bbl::pal::audio_source_stream",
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
        {
            owner: "engine",
            property: "gpuFrameTimeMs",
            value: "number",
            helper: "bbl::pal::gpu_frame_time_ms",
            feature: "engine:gpu-task-timing",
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
            engineRead: {
                cpp: (camera, engine) =>
                    `(${recordAt(`${engine}.cameras`, camera)}.orthographic ? bbl::ir::box_engine<bbl::CameraHandle>(${camera}) : bbl::ir::Value())`,
                value: true,
            },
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
            engineRead: {
                cpp: (camera, engine) =>
                    `bbl::ir::typed_copy(bbl::upstream::camera_world_matrix(${recordAt(`${engine}.cameras`, camera)}))`,
                value: true,
            },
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
            owner: "mesh",
            property: "morphTargets",
            value: "morph-targets",
            optionalHandle: true,
            engineRead: {
                cpp: (mesh, engine) =>
                    `bbl::mesh_morph_targets(${engine}, ${mesh})`,
                handle: "morph-targets",
            },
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
                ["specularColor", "specular_color"],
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
            ...(property === "diffuseColor" || property === "specularColor"
                ? {
                      knownPresent: (owner: Value) =>
                          owner.standardMaterial === true,
                  }
                : {}),
        })),
        {
            owner: "material",
            property: "alpha",
            value: "number",
            record: ["materials", "alpha"],
        },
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
            engineRead: {
                cpp: (info) => GPU_PICKING.pickedNode(info),
                value: true,
            },
        },
        {
            owner: "picking-info",
            property: "ray",
            value: "data",
            engineRead: {
                cpp: (info) => GPU_PICKING.ray(info),
                value: true,
            },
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
            owner: "mesh",
            property: "hasVertexAlpha",
            value: "boolean",
            record: ["meshes", "has_vertex_alpha"],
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
            // `layer.count`: the live sprites, which every add, removal, clear
            // and the particle bridge's `_setSprite2DCount` moves.
            owner: "sprite-layer",
            property: "count",
            value: "number",
            record: ["sprite_layers", "count"],
            feature: "sprite:2d",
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
            engineRead: {
                cpp: (scene) => `${scene}.camera`,
                handle: "camera",
            },
        },
        {
            // `scene.defaultRenderTask`, built first as the pin made it.
            owner: "scene",
            property: "defaultRenderTask",
            value: "task",
            features: DEFAULT_RENDER_TASK_READ.features,
            native: DEFAULT_RENDER_TASK_READ.native,
            engineRead: {
                cpp: (scene) => DEFAULT_RENDER_TASK_READ.cpp(scene),
                handle: "task",
            },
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
            engineRead: {
                cpp: (owner, engine) =>
                    retainedRenderTextureCpp(engine, `${owner}.texture`),
                handle: "texture",
            },
        },
        {
            owner: "render-target-texture",
            property: "depthTexture",
            value: "render-texture",
            field: "depth_texture",
            renderTextureAspect: "depth",
            optionalFound: renderTargetDepthFound,
            engineRead: {
                cpp: (owner, engine) =>
                    `(${renderTargetDepthFound(owner)} ? bbl::ir::box_engine<bbl::StoredTexture>(${retainedRenderTextureCpp(engine, `${owner}.depth_texture`)}) : bbl::ir::Value())`,
                value: true,
            },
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
        // --- Engine handle reads moved from reachMemberFeature & emit-engine-reads ---
        // A media query list's state (`MEDIA_QUERY`).
        ...MEDIA_QUERY.reads.map((property): PropertyRead => {
            const primitive = property === "matches" ? "boolean" : "string";
            return {
                owner: "worker-media-query",
                property,
                value: primitive,
                engineRead: {
                    cpp: (owner) => MEDIA_QUERY.read(owner, property),
                    primitive,
                },
            };
        }),
        // A physics body's scene node (`physicsBodyNodeCpp`).
        {
            owner: "physics-body",
            property: "node",
            value: "scene-node",
            engineRead: {
                cpp: (owner) => physicsBodyNodeCpp(owner),
                handle: "scene-node",
            },
        },
        // A utility layer's scene.
        {
            owner: "utility-layer",
            property: "scene",
            value: "scene",
            engineRead: {
                cpp: (owner, engine) => utilityLayerSceneCpp(engine, owner),
                handle: "scene",
            },
        },
        // A position gizmo's parts (`POSITION_GIZMO_PARTS`): plane parts optional.
        ...[...POSITION_GIZMO_PARTS].map(([property, part]): PropertyRead => ({
            owner: "position-gizmo",
            property,
            value: part.kind,
            engineRead:
                part.kind === "axis-drag-gizmo"
                    ? {
                          cpp: (owner) =>
                              compositeGizmoPartCpp(owner, part.index),
                          handle: part.kind,
                      }
                    : {
                          cpp: (owner) =>
                              `(${compositeGizmoPartFoundCpp(owner, part.index)} ? bbl::ir::box_engine(${compositeGizmoPartCpp(owner, part.index)}) : bbl::ir::Value())`,
                          value: true,
                      },
        })),
        // An edit gizmo part's pointer drag and pointer disposal callback.
        ...(["axis-drag-gizmo", "plane-drag-gizmo"] as const).flatMap(
            (owner): PropertyRead[] => [
                {
                    owner,
                    property: "drag",
                    value: "pointer-drag",
                    engineRead: {
                        cpp: (part) => editGizmoDragCpp(part),
                        handle: "pointer-drag",
                    },
                },
                {
                    owner,
                    property: "_disposePointer",
                    value: "data",
                    engineRead: {
                        cpp: (part, engine) =>
                            `bbl::ir::callback_value(bbl::js::Callback<void()>(${editGizmoDisposePointerCpp(engine, part)}))`,
                        value: true,
                    },
                },
            ],
        ),
        // A pointer drag's flags, colliders, and hover observables.
        ...[...POINTER_DRAG_FLAGS.keys()].map((property): PropertyRead => ({
            owner: "pointer-drag",
            property,
            value: "boolean",
            engineRead: {
                cpp: (drag, engine) =>
                    pointerDragFlagCpp(engine, drag, property),
                primitive: "boolean",
            },
        })),
        {
            owner: "pointer-drag",
            property: "_colliders",
            value: "data",
            engineRead: {
                cpp: (drag, engine) =>
                    `bbl::ir::pointer_drag_colliders(${engine}, ${drag})`,
                value: true,
            },
        },
        ...(["onHoverStart", "onHoverEnd"] as const).map(
            (property): PropertyRead => ({
                owner: "pointer-drag",
                property,
                value: "data",
                engineRead: {
                    cpp: (drag, engine) =>
                        `bbl::ir::pointer_drag_hover_observable(${engine}, ${drag}, ${property === "onHoverStart"})`,
                    value: true,
                },
            }),
        ),
        // A physics viewer's scene.
        {
            owner: "physics-viewer",
            property: "scene",
            value: "scene",
            engineRead: {
                cpp: (owner) => physicsViewerSceneCpp(owner),
                handle: "scene",
            },
        },
        // An additional surface's engine: the program's stored engine handle.
        {
            owner: "surface",
            property: "engine",
            value: "engine",
            engineRead: {
                cpp: (_owner, _engine, storedEngine) => storedEngine,
                handle: "engine",
            },
        },
        // A text data's extent (`width`, `height`) and live runs (`runs`).
        ...(["width", "height"] as const).map((property): PropertyRead => ({
            owner: "text-data",
            property,
            value: "number",
            engineRead: {
                cpp: (owner) => textDataExtentCpp(owner, property),
                primitive: "number",
            },
        })),
        {
            owner: "text-data",
            property: "runs",
            value: "data",
            features: ["text:layout"],
            engineRead: {
                cpp: (owner) =>
                    `bbl::ir::engine_array(${textDataRunsCpp(owner)})`,
                value: true,
            },
        },
        // A text layer's scalar members (`TEXT_LAYER_SCALARS`).
        ...[...TEXT_LAYER_SCALARS].map(
            ([property, primitive]): PropertyRead => ({
                owner: "text-layer",
                property,
                value: primitive,
                engineRead: {
                    cpp: (owner) => textLayerMemberCpp(owner, property),
                    primitive,
                },
            }),
        ),
        // A VAT bake's record fields (`VAT_BAKE_FIELDS`) and clip rows (`clips`).
        ...Object.entries(VAT_BAKE_FIELDS).map(
            ([property, entry]): PropertyRead => ({
                owner: "vat-bake",
                property,
                value: entry.value,
                engineRead:
                    entry.value === "gpu-texture"
                        ? {
                              cpp: (bake, engine) =>
                                  vatBakeFieldCpp(engine, bake, entry.field),
                              handle: "gpu-texture",
                          }
                        : {
                              cpp: (bake, engine) =>
                                  vatBakeFieldCpp(
                                      engine,
                                      bake,
                                      entry.field,
                                      "number",
                                  ),
                              primitive: "number",
                          },
            }),
        ),
        {
            owner: "vat-bake",
            property: "clips",
            value: "data",
            engineRead: {
                cpp: (bake, engine) => `bbl::ir::vat_clips(${engine}, ${bake})`,
                value: true,
            },
        },
        // A frame-graph context's graph: natively the context itself.
        {
            owner: "frame-graph-context-handle",
            property: FRAME_GRAPH_CONTEXT.graph,
            value: "frame-graph-context-handle",
            engineRead: {
                cpp: (context) => context,
                handle: "frame-graph-context-handle",
            },
        },
        // An SSAO task's temporal settings.
        {
            owner: "task",
            property: "temporal",
            value: "ssao-temporal",
            engineRead: {
                cpp: (task) => ssaoTemporalCpp(task),
                handle: "ssao-temporal",
            },
        },
        // A node material's public inputs object, constructed on each read.
        {
            owner: "material",
            property: "inputs",
            value: "data",
            features: [NODE_INPUTS_FEATURE],
            engineRead: {
                cpp: (material, engine) =>
                    `[&](const auto& inputs) { bbl::ir::Value object = bbl::ir::make_literal(); bbl::ir::PropertyCache cache; for (const auto& [key, input] : inputs) bbl::ir::set(object, key, bbl::ir::box_engine(input), cache); return object; }(${nodeMaterialInputsCpp(engine, material)})`,
                value: true,
            },
        },
        // A sprite renderer's layers: an array of their handles, boxed.
        {
            owner: "sprite-renderer",
            property: "layers",
            value: "data",
            engineRead: {
                cpp: (renderer, engine) =>
                    `bbl::ir::engine_array(${spriteRendererLayersCpp(engine, renderer)})`,
                value: true,
            },
        },
        // A scene node's children.
        ...(["mesh", "transform-node", "scene-node"] as const).map(
            (owner): PropertyRead => ({
                owner,
                property: "children",
                value: "data",
                engineRead: {
                    cpp: (node, engine) =>
                        `bbl::ir::scene_node_children_value(${engine}, ${node})`,
                    value: true,
                },
            }),
        ),
        // An engine's surface pixel ratio cap.
        {
            owner: "engine",
            property: "maxDevicePixelRatio",
            value: "number",
            engineRead: {
                cpp: (engine) => surfaceMaxPixelRatioCpp(engine),
                primitive: "number",
            },
        },
        // A stored texture's size (`storedTextureSizeCpp`).
        ...(["width", "height"] as const).map((property): PropertyRead => ({
            owner: "texture",
            property,
            value: "number",
            engineRead: {
                cpp: (texture) => storedTextureSizeCpp(texture, property),
                primitive: "number",
            },
        })),
        {
            owner: "texture",
            property: "invertY",
            value: "boolean",
            engineRead: {
                cpp: (texture) =>
                    `std::visit([](const auto& t) -> bool { using T = std::decay_t<decltype(t)>; if constexpr (std::is_same_v<T, bbl::FileTexture>) return t.data.uv_invert_y; else if constexpr (std::is_same_v<T, bbl::PixelsTexture> || std::is_same_v<T, bbl::SolidTexture> || std::is_same_v<T, bbl::RenderTexture>) return t.uv_invert_y; else return false; }, ${texture})`,
                primitive: "boolean",
            },
        },
        // A scene node's transform lane read whole (`SCENE_NODE_TRANSFORMS`).
        ...SCENE_NODE_TRANSFORMS.map((transform): PropertyRead => ({
            owner: "scene-node",
            property: transform.sourceProperty,
            value: "data",
            features: ["scene:node-transforms"],
            engineRead: {
                cpp: (node, engine) =>
                    sceneNodeLaneCpp(transform, engine, node),
                value: true,
            },
        })),
    ];
}

function renderTargetDepthFound(owner: string): string {
    return `${owner}.depth_texture.target.value != bbl::invalid_handle`;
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

let cachedCameraRecordFields:
    ReadonlyMap<string, CameraRecordField> | undefined;

function getCameraRecordFields(): ReadonlyMap<string, CameraRecordField> {
    if (!cachedCameraRecordFields) {
        const fields = new Map<string, CameraRecordField>();
        for (const rule of getPropertyRules()) {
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
        cachedCameraRecordFields = fields;
    }
    return cachedCameraRecordFields;
}

/** The native record field a camera property stores into, with whether it may be absent. */
export function cameraRecordRule(
    property: string,
): CameraRecordField | undefined {
    return getCameraRecordFields().get(property);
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

/** The modifier keys keyboard, mouse and touch events report (`bbl::PlatformModifierKeys`). */
const MODIFIER_FIELDS = new Map<string, string>([
    ["shiftKey", "shift_key"],
    ["ctrlKey", "ctrl_key"],
    ["altKey", "alt_key"],
    ["metaKey", "meta_key"],
]);
const KEY_EVENT_FIELDS = new Map<string, string>([
    ["repeat", "repeat"],
    ...MODIFIER_FIELDS,
    ["isComposing", "is_composing"],
]);
/** TouchEvent's lists and their `bbl::DomTouchListKind`. */
const TOUCH_EVENT_LISTS: ReadonlyMap<string, string> = new Map([
    ["touches", "Touches"],
    ["targetTouches", "TargetTouches"],
    ["changedTouches", "ChangedTouches"],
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
/** A table's members, each read from its field as `kind` (through `payload`), as event member rows. */
function eventMembers(
    table: ReadonlyMap<string, string>,
    kind: PlatformEventMember["kind"],
    payload?: PlatformEventMember["payload"],
): [string, PlatformEventMember][] {
    return [...table].map(([member, field]) => [
        member,
        payload ? { field, kind, payload } : { field, kind },
    ]);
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
        ...eventMembers(MODIFIER_FIELDS, "boolean", "mouse"),
        ...eventMembers(MOUSE_EVENT_NUMBERS, "number", "mouse"),
    ]);
/** A keyboard event's members (`bbl::PlatformKeyboardEvent`). */
export const KEYBOARD_EVENT_MEMBERS: ReadonlyMap<string, PlatformEventMember> =
    new Map<string, PlatformEventMember>([
        ...eventMembers(KEY_EVENT_FIELDS, "boolean"),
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
        ...eventMembers(TOUCH_EVENT_LISTS, "touch-list"),
        ...eventMembers(MODIFIER_FIELDS, "boolean"),
    ]);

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
