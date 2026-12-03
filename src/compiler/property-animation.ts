import { EmissionMap, EmissionSet } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
// Property-animation lowering: clips, tracks, keys, and group options.
//
// A clip's tracks and keys are static literals, so the whole timeline
// lowers at compile time: paths map to the native track enum, frames
// divide by the resolved frame rate, and key values pad to the
// four-component native key. Group options fold their from/to frames
// through the clip's own frame rate. The intrinsic lowerer in
// animation.ts calls these through its context.
// Property-animation lowering: clips, tracks, keys, and group options.
//
// A clip's tracks and keys are static literals, so the whole timeline
// lowers at compile time: paths map to the native track enum, frames
// divide by the resolved frame rate, and key values pad to the
// four-component native key. Group options fold their from/to frames
// through the clip's own frame rate. The intrinsic lowerer in
// animation.ts calls these through its context.
import ts from "typescript";
import type { Value } from "./types.js";
import { renderClosure } from "./closure-captures.js";
import { knownCondition } from "./values/model.js";
import { tableEntryOr, type TableOption } from "./table-options.js";

export const trackInterpolation: TableOption = {
    table: {
        linear: "bbl::PropertyAnimationInterpolation::linear",
        step: "bbl::PropertyAnimationInterpolation::step",
    },
    refusal: (interpolation) =>
        `Unsupported property animation interpolation '${interpolation}'.`,
    name: "property animation interpolation",
    label: "interpolation",
};

export interface PropertyAnimationContext extends Pick<
    LoweringServices,
    | "sourceFile"
    | "expectObjectLiteral"
    | "expectStaticArrayLiteral"
    | "objectProperty"
    | "resolveStaticExpression"
    | "compileNumber"
    | "compileBoolean"
    | "compileStaticString"
    | "compileStringLiteral"
    | "cppString"
    | "fail"
> {}

export interface PropertyAnimationTargetContext extends Pick<
    LoweringServices,
    | "dataTypes"
    | "fail"
    | "allocateTemporaryCppName"
    | "captureManagedClosureLines"
    | "withRecordScopes"
    | "classLowerer"
    | "callbackIdentity"
    | "requireDefaultEngine"
    | "emit"
    | "useNativeValue"
    | "registerNativeBinding"
    | "cppString"
    | "bindings"
> {}

/** Callback writers retain the root and resolve the current property owner. */
export class PropertyAnimationTargetLowerer {
    compile(
        context: PropertyAnimationTargetContext,
        target: Value,
        paths: readonly string[],
        node: ts.Expression,
    ): { cpp: string; engineCpp: string } {
        if (target.dataType?.kind === "struct") {
            const root = context.allocateTemporaryCppName(
                "property_animation_root",
            );
            context.useNativeValue(target);
            context.emit({
                kind: "declaration",
                type: "const auto",
                name: root,
                initializer: target.cpp,
            });
            const binding = context.registerNativeBinding(root);
            target = { ...target, cpp: root, nativeCaptures: [binding] };
        }
        const bindings = paths.map((path) => {
            const ownerChecks: string[] = [];
            const segments = path.split(".");
            const property = segments.pop();
            if (!property || segments.some((segment) => !segment)) {
                context.fail(
                    node,
                    `Property animation path '${path}' must contain nonempty property names.`,
                );
            }
            let owner = target;
            for (const segment of segments) {
                if (owner.dataType?.kind === "struct") {
                    const field = context.dataTypes.structField(
                        owner.dataType.name,
                        segment,
                        node,
                    );
                    if (
                        !context.dataTypes.isReferenceStruct(
                            owner.dataType.name,
                        )
                    ) {
                        context.fail(
                            node,
                            `Property animation path '${path}' requires shared object ownership.`,
                        );
                    }
                    context.useNativeValue(target);
                    const check = `if (!${owner.cpp}) throw std::runtime_error(${context.cppString(`Property animation path '${path}' requires an object owner.`)});`;
                    context.emit({ kind: "expression", code: check });
                    ownerChecks.push(check);
                    owner = {
                        kind: "data",
                        cpp: `${owner.cpp}->${field.name}`,
                        dataType: field.type,
                    };
                    continue;
                }
                const next =
                    owner.kind === "record"
                        ? owner.recordProperties?.[segment]
                        : undefined;
                if (!next) {
                    context.fail(
                        node,
                        `Property animation target has no record path '${segments.join(".")}'.`,
                    );
                }
                owner = next;
            }
            if (owner.dataType?.kind === "struct") {
                if (!context.dataTypes.isReferenceStruct(owner.dataType.name)) {
                    context.fail(
                        node,
                        `Property animation path '${path}' requires shared object ownership.`,
                    );
                }
                const field = context.dataTypes.structField(
                    owner.dataType.name,
                    property,
                    node,
                );
                if (field.type.kind !== "number" || field.readOnly) {
                    context.fail(
                        node,
                        `Property animation path '${path}' must end at a mutable numeric data field.`,
                    );
                }
                if (resolvePropertyAnimationPath(path)?.stride !== 1) {
                    context.fail(
                        node,
                        `Property animation path '${path}' requires a scalar track for a numeric data field.`,
                    );
                }
                const check = `if (!${owner.cpp}) throw std::runtime_error(${context.cppString(`Property animation path '${path}' requires an object owner.`)});`;
                context.useNativeValue(target);
                context.emit({ kind: "expression", code: check });
                ownerChecks.push(check);
                return this.scalarTarget(
                    context,
                    property,
                    target,
                    `${owner.cpp}->${field.name}`,
                    owner.cpp,
                    ownerChecks,
                );
            }
            if (
                owner.kind === "record" &&
                owner.recordProperties?.[property]?.kind === "number" &&
                !owner.recordSetters?.[property]
            ) {
                if (resolvePropertyAnimationPath(path)?.stride !== 1) {
                    context.fail(
                        node,
                        `Property animation path '${path}' requires a scalar track for a numeric data field.`,
                    );
                }
                const retained = context.bindings.materializeEscapingValue(
                    owner,
                    "property_animation_owner",
                );
                const field = retained.recordProperties?.[property];
                if (!field?.sharedRecordScalar || !field.sharedStorageCpp) {
                    context.fail(
                        node,
                        `Property animation path '${path}' has no retained scalar storage.`,
                    );
                }
                return this.scalarTarget(
                    context,
                    property,
                    field,
                    field.cpp,
                    field.sharedStorageCpp,
                );
            }
            const setter =
                owner.kind === "record"
                    ? owner.recordSetters?.[property]
                    : undefined;
            if (!setter) {
                context.fail(
                    node,
                    `Property animation path '${path}' must end at a mutable numeric data field or scalar record setter.`,
                );
            }
            const identity = context.callbackIdentity(setter, owner);
            const argument = context.allocateTemporaryCppName(
                "property_animation_value",
            );
            const closure = context.captureManagedClosureLines(() => {
                const binding = context.registerNativeBinding(
                    argument,
                    false,
                    true,
                    "float",
                );
                context.withRecordScopes(owner, () =>
                    context.classLowerer.compileSetter(owner, setter, node, {
                        kind: "number",
                        cpp: `static_cast<double>(${argument})`,
                        dataType: { kind: "number" },
                        nativeCaptures: [binding],
                    }),
                );
            });
            return (
                `bbl::PropertyAnimationTarget{` +
                `bbl::PropertyAnimationTargetKind::callback, {}, ` +
                `${identity}u, ${renderClosure(closure, `float ${argument}`)}}`
            );
        });
        return {
            cpp: `{${bindings.join(", ")}}`,
            engineCpp: context.requireDefaultEngine(node),
        };
    }

    private scalarTarget(
        context: PropertyAnimationTargetContext,
        property: string,
        retained: Value,
        fieldCpp: string,
        identityCpp: string,
        ownerChecks: readonly string[] = [],
    ): string {
        const argument = context.allocateTemporaryCppName(
            "property_animation_value",
        );
        const closure = context.captureManagedClosureLines(() => {
            context.registerNativeBinding(argument, false, true, "float");
            context.useNativeValue(retained);
            for (const check of ownerChecks)
                context.emit({ kind: "expression", code: check });
            context.emit({
                kind: "expression",
                code: `${fieldCpp} = static_cast<double>(${argument});`,
            });
        });
        const retain = context.allocateTemporaryCppName(
            "retain_animation_owner",
        );
        const resolveIdentity = context.captureManagedClosureLines(() => {
            context.registerNativeBinding(retain, false, true, "bool");
            context.useNativeValue(retained);
            for (const check of ownerChecks)
                context.emit({ kind: "expression", code: check });
            context.emit({
                kind: "expression",
                code: `return bbl::property_animation_identity(${identityCpp}, ${retain});`,
            });
        });
        return (
            `bbl::PropertyAnimationTarget{bbl::PropertyAnimationTargetKind::callback, {}, 0u, ` +
            `${renderClosure(closure, `float ${argument}`)}, nullptr, ${context.cppString(property)}, ${renderClosure(resolveIdentity, `bool ${retain}`, "bbl::PropertyAnimationIdentity")}}`
        );
    }
}

export type PropertyAnimationTargetKind = "mesh" | "camera" | "record";

interface PropertyAnimationLane {
    /** The native `PropertyAnimationPath` enumerator this lane lowers to. */
    native: string;
    /** How wide the lane's value is: the pin's stride for its whole-lane path. */
    components: number;
    /** The record the pinned walk lands on, and the field it names there. */
    target: PropertyAnimationTargetKind;
    field: string;
    /** The native type a whole-lane store constructs, for a lane above one. */
    vector?: string;
    /**
     * A record flag the pinned property setter selects beside the store.
     * `mesh.rotationQuaternion` is the mesh's rotation whichever way it was
     * written, so a component write selects the lane as much as a
     * whole-vector one does.
     */
    selects?: string;
}

/**
 * The animatable LANES, each a property of a record this port holds.
 *
 * A path is any dotted string upstream: `resolvePropertyBinding` walks it,
 * lands on an object and a final property name, and `createPropertyWriter`
 * then writes either the whole value (through its `set`, or component by
 * component) or the one number the path named. Which paths exist is
 * therefore decided by which properties the target object has, not by a
 * list - so this table names the record fields rather than the paths, and
 * `resolvePropertyAnimationPath` derives the paths the pin would resolve
 * against them: the lane itself, plus one per component in the pin's own
 * `"xyzw"` order for a lane wide enough to have them.
 *
 * One lane, one row: which paths resolve, how wide each is, and what a
 * write stores are all facts about the same lane, so the lowerer generates
 * its writer arms and its bucket widths from this table rather than from a
 * second one it would then have to check against this.
 */
export const propertyAnimationLanes: ReadonlyMap<
    string,
    PropertyAnimationLane
> = new EmissionMap([
    [
        "position",
        {
            native: "position",
            components: 3,
            target: "mesh",
            field: "position",
            vector: "Vec3d",
        },
    ],
    [
        "scaling",
        {
            native: "scaling",
            components: 3,
            target: "mesh",
            field: "scaling",
            vector: "Vec3",
        },
    ],
    [
        "rotationQuaternion",
        {
            native: "rotation_quaternion",
            components: 4,
            target: "mesh",
            field: "rotation_quaternion",
            vector: "Vec4",
            selects: "has_rotation_quaternion",
        },
    ],
    [
        "alpha",
        {
            native: "camera_alpha",
            components: 1,
            target: "camera",
            field: "alpha",
        },
    ],
    [
        "__record_scalar__",
        {
            native: "record_scalar",
            components: 1,
            target: "record",
            field: "",
        },
    ],
]);

/** The pin's component order, from `createPropertyWriter`'s own `"xyzw"`. */
const propertyAnimationComponents = ["x", "y", "z", "w"] as const;

/**
 * The component paths a lane offers, in the pin's own order.
 *
 * A one-wide lane offers none: the pinned walk would reach a number and
 * `asRecord` refuses it. Stated once because both halves consume it - the
 * resolver decides which paths exist, and the lowerer emits one writer arm
 * per component - and a lane whose two halves disagreed would compile a
 * path the generated switch has no arm for.
 */
export function laneComponents(lane: PropertyAnimationLane): readonly string[] {
    return lane.components === 1
        ? []
        : propertyAnimationComponents.slice(0, lane.components);
}

export interface ResolvedPropertyAnimationPath {
    lane: PropertyAnimationLane;
    /** The native `PropertyAnimationComponent` enumerator. */
    component: string;
    /** The pin's stride for this path: the lane's width, or one. */
    stride: number;
    /** The pin's own `quaternion` derivation for this path. */
    quaternion: boolean;
}

/**
 * Native lanes retain their whole-vector or component writers. Other
 * static property names use scalar callback tracks; group construction
 * validates the actual target's path and retains its resolved owner.
 */
export function resolvePropertyAnimationPath(
    path: string,
): ResolvedPropertyAnimationPath | undefined {
    const whole = propertyAnimationLanes.get(path);
    if (whole) {
        return {
            lane: whole,
            component: "whole_lane",
            stride: whole.components,
            // `createPropertyAnimationClip`: the path itself, or a path
            // ending in it, is the rotation channel.
            quaternion: path === "rotationQuaternion",
        };
    }
    const separator = path.lastIndexOf(".");
    if (separator < 0 && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(path)) {
        return {
            lane: propertyAnimationLanes.get("__record_scalar__")!,
            component: "whole_lane",
            stride: 1,
            quaternion: false,
        };
    }
    if (separator < 0) return undefined;
    const lane = propertyAnimationLanes.get(path.slice(0, separator));
    const component = path.slice(separator + 1);
    if (lane && !laneComponents(lane).includes(component)) {
        return undefined;
    }
    if (!lane) {
        const segments = path.split(".");
        if (
            segments.length < 2 ||
            segments.some(
                (segment) => !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(segment),
            )
        ) {
            return undefined;
        }
        return {
            lane: propertyAnimationLanes.get("__record_scalar__")!,
            component: "whole_lane",
            stride: 1,
            quaternion: false,
        };
    }
    return {
        lane,
        component,
        stride: 1,
        // The pin's second arm, `path.endsWith(".rotationQuaternion")`,
        // needs a lane whose own value carries a nested rotation
        // quaternion. Every lane above is a number or a number tuple, so
        // that arm has nothing to land on and a component path is never
        // the rotation channel.
        quaternion: false,
    };
}

/**
 * A property animation's document (a clip's name, tracks and keys, a
 * group's options) as a pipeline reads it: the entry compiler from the
 * source's literals (`sourceAnimationDocument`), the IR from what
 * generation knows. Numbers and booleans are spelled; strings are known.
 */
export interface AnimationDocument {
    /** Refuses at the document's site. */
    fail(message: string): never;
    /** Its field `name`, an object literal's; undefined where it names none. */
    field(name: string): AnimationDocument | undefined;
    /** Its elements, an array literal's. */
    elements(): readonly AnimationDocument[];
    /** The document a constant it names holds (a key's value). */
    resolved(): AnimationDocument;
    /** As a number, spelled at `precision`. */
    number(precision: "float" | "double"): string;
    /** As a boolean, spelled. */
    boolean(): string;
    /** As a boolean generation settles; undefined where the run decides. */
    knownBoolean(): boolean | undefined;
    /** As a string generation knows; `refusal` where it does not. */
    knownString(refusal: string): string;
}

/** A source expression as a property animation document. */
export function sourceAnimationDocument(
    context: PropertyAnimationContext,
    node: ts.Expression,
): AnimationDocument {
    const at = (expression: ts.Expression) =>
        sourceAnimationDocument(context, expression);
    return {
        fail: (message) => context.fail(node, message),
        field: (name) => {
            const value = context.objectProperty(
                context.expectObjectLiteral(
                    context.resolveStaticExpression(node),
                ),
                name,
            );
            return value && at(value);
        },
        elements: () =>
            context
                .expectStaticArrayLiteral(context.resolveStaticExpression(node))
                .elements.map(at),
        resolved: () => at(context.resolveStaticExpression(node)),
        number: (precision) => context.compileNumber(node, precision),
        boolean: () => context.compileBoolean(node),
        knownBoolean: () => knownCondition(context.compileBoolean(node)),
        knownString: () => context.compileStaticString(node),
    };
}

/** A property animation clip as both pipelines lower it (`propertyAnimationClip`). */
export interface PropertyAnimationClip {
    readonly cpp: string;
    readonly frameRate: string;
    readonly duration: string;
    readonly target: PropertyAnimationTargetKind;
    readonly paths: readonly string[];
}

/** One key: its time, a float, and its value's lanes padded to the native four. */
export function propertyAnimationKeyCpp(
    time: string,
    values: readonly string[],
): string {
    const lanes = [...values];
    while (lanes.length < 4) lanes.push("0.0f");
    return `bbl::PropertyAnimationKey{${time}, std::array<float, 4>{${lanes.join(", ")}}}`;
}

/** One track over the path its binding resolved (`resolvePropertyAnimationPath`). */
export function propertyAnimationTrackCpp(
    binding: ResolvedPropertyAnimationPath,
    interpolation: string,
    keys: readonly string[],
): string {
    return `bbl::PropertyAnimationTrack{bbl::PropertyAnimationPath::${binding.lane.native}, bbl::PropertyAnimationComponent::${binding.component}, ${interpolation}, ${binding.quaternion}, {${keys.join(", ")}}}`;
}

/** A clip: its name (a C++ string), its tracks, its frame rate. */
export function propertyAnimationClipCpp(
    name: string,
    tracks: readonly string[],
    frameRate: string,
): string {
    return `bbl::create_property_animation_clip(${name}, {${tracks.join(", ")}}, ${frameRate})`;
}

/** A group's range, speed and loop (`compilePropertyAnimationGroupOptions`). */
export function propertyAnimationGroupOptionsCpp(
    from: string,
    to: string,
    speedRatio: string,
    loop: string,
): string {
    return `bbl::PropertyAnimationGroupOptions{${from}, ${to}, ${speedRatio}, ${loop}}`;
}

/** A group's one target per path, a mesh's handle or a camera's id (`targetKind`). */
export function propertyAnimationTargetsCpp(
    targetKind: PropertyAnimationTargetKind,
    target: string,
    paths: number,
): string {
    return `{${Array.from(
        { length: paths },
        () =>
            `bbl::PropertyAnimationTarget{` +
            `bbl::PropertyAnimationTargetKind::${targetKind}, ` +
            (targetKind === "mesh"
                ? `${target}, 0u, {}}`
                : `{}, ${target}.value, {}}`),
    ).join(", ")}}`;
}

/** `createPropertyAnimationGroup`: its manager, engine, targets, clip and options. */
export function propertyAnimationGroupCpp(
    manager: string,
    engine: string,
    targets: string,
    clip: string,
    options: string,
): string {
    return `bbl::create_property_animation_group(${manager}, ${engine}, ${targets}, ${clip}, ${options})`;
}

export function compilePropertyAnimationClip(
    context: PropertyAnimationContext,
    nameExpression: ts.Expression,
    tracksExpression: ts.Expression,
    optionsExpression: ts.Expression | undefined,
): PropertyAnimationClip {
    const at = (expression: ts.Expression) =>
        sourceAnimationDocument(context, expression);
    return propertyAnimationClip(
        at(nameExpression),
        at(tracksExpression),
        optionsExpression && at(optionsExpression),
        (value) => context.cppString(value),
    );
}

/**
 * `createPropertyAnimationClip(name, tracks, options?)`: a clip's tracks
 * and keys are static literals, so the whole timeline lowers at
 * generation: paths map to the native track enum, frames divide by the
 * resolved frame rate, and key values pad to the four-component native key.
 */
export function propertyAnimationClip(
    nameDocument: AnimationDocument,
    tracksDocument: AnimationDocument,
    options: AnimationDocument | undefined,
    cppString: (value: string) => string,
): PropertyAnimationClip {
    const tracks = tracksDocument.elements();
    if (tracks.length === 0) {
        tracksDocument.fail(
            "createPropertyAnimationClip requires at least one track.",
        );
    }
    let frameRate = options
        ? (options.field("frameRate")?.number("double") ?? "60.0")
        : undefined;
    if (!frameRate) {
        const trackFrameRates = tracks
            .map((track) => track.field("frameRate"))
            .filter((value) => value !== undefined)
            .map((value) => value.number("double"));
        const distinct = [...new EmissionSet(trackFrameRates)];
        if (distinct.length > 1) {
            tracksDocument.fail(
                "Property animation tracks require one shared frame rate when clip options omit frameRate.",
            );
        }
        frameRate = distinct[0] ?? "60.0";
    }
    const targets = new EmissionSet<PropertyAnimationTargetKind>();
    const paths: string[] = [];
    // Each track's last key time, of which the clip's duration is the
    // greatest (`createPropertyAnimationClip`, its Float32Array inputs).
    const lastTimes: string[] = [];
    const compiledTracks = tracks.map((track) => {
        const easing = track.field("easing");
        if (easing)
            easing.fail("Property animation easing callbacks are not lowered.");
        const pathDocument = track.field("path");
        const keysDocument = track.field("keys");
        if (!pathDocument || !keysDocument) {
            return track.fail(
                "Property animation tracks require path and keys.",
            );
        }
        const path = pathDocument.knownString(
            "A property animation path is a string generation knows.",
        );
        paths.push(path);
        const binding = resolvePropertyAnimationPath(path);
        if (!binding) {
            return pathDocument.fail(
                `Unsupported property animation path '${path}'.`,
            );
        }
        targets.add(binding.lane.target);
        // `createPropertyAnimationClip` derives the rotation channel as
        // `track.quaternion === true || <the two path arms>`, and
        // `evaluateSampler` then slerps on it whatever the stride is -
        // reading four components out of a three-wide output, which is a
        // read past the key this port's own four-wide key cannot
        // reproduce. So an explicit opt-in that the path does not already
        // imply refuses rather than lerping something the pin slerps.
        const quaternion = track.field("quaternion");
        if (
            quaternion &&
            !binding.quaternion &&
            // Anything but a settled `false` is an opt-in this port cannot
            // honour, a value it cannot settle included: both must refuse,
            // because silently dropping the option is what leaves the two
            // sides interpolating differently.
            quaternion.knownBoolean() !== false
        ) {
            quaternion.fail(
                `Property animation track '${path}' is ${binding.stride} ` +
                    "component(s) wide; the pinned slerp reads four.",
            );
        }
        const interpolationDocument = track.field("interpolation");
        const interpolation = interpolationDocument
            ? tableEntryOr(
                  trackInterpolation,
                  interpolationDocument.knownString(
                      `A ${trackInterpolation.name} must be a generation-known string.`,
                  ),
                  (message) => interpolationDocument.fail(message),
              )
            : trackInterpolation.table.linear!;
        const trackFrameRate =
            track.field("frameRate")?.number("double") ?? frameRate;
        const keys = keysDocument.elements();
        if (keys.length === 0) {
            keysDocument.fail(
                `Property animation track '${path}' requires at least one key.`,
            );
        }
        const compiledKeys = keys.map((key) => {
            const time = key.field("time");
            const frame = key.field("frame");
            const value = key.field("value");
            if ((!time && !frame) || (time && frame) || !value) {
                return key.fail(
                    "Property animation keys require value and exactly one of time or frame.",
                );
            }
            // `createSampler` divides a frame key by the rate in
            // JavaScript numbers and stores the time into its Float32Array
            // `input`, rounding once.
            const seconds = time
                ? time.number("float")
                : `static_cast<float>(${frame!.number("double")} / ${trackFrameRate})`;
            if (key === keys.at(-1))
                lastTimes.push(`static_cast<double>(${seconds})`);
            return propertyAnimationKeyCpp(
                seconds,
                propertyAnimationKeyValue(value.resolved(), binding.stride),
            );
        });
        return propertyAnimationTrackCpp(binding, interpolation, compiledKeys);
    });
    const name = nameDocument.knownString(
        "A property animation clip's name is a string generation knows.",
    );
    return {
        cpp: propertyAnimationClipCpp(
            cppString(name),
            compiledTracks,
            frameRate,
        ),
        frameRate,
        duration: `std::max<double>({${lastTimes.join(", ")}})`,
        // A plain object may have scalar fields named by several native
        // lanes. Such clips require object binding at group construction.
        target: targets.size === 1 ? [...targets][0]! : "record",
        paths,
    };
}

/** A key's value: a number, or an array of the lane's components (`propertyAnimationKeyCpp` pads them to the native four). */
function propertyAnimationKeyValue(
    value: AnimationDocument,
    components: number,
): string[] {
    const values =
        components === 1
            ? [value.number("float")]
            : value.elements().map((element) => element.number("float"));
    if (values.length !== components) {
        value.fail(
            `Property animation value requires ${components} components.`,
        );
    }
    return values;
}

export function compilePropertyAnimationGroupOptions(
    context: PropertyAnimationContext,
    expression: ts.Expression | undefined,
    clip: Value,
): string {
    return propertyAnimationGroupOptions(
        expression && sourceAnimationDocument(context, expression),
        {
            frameRate: clip.animationFrameRate,
            duration: clip.animationDuration,
        },
        (message) => context.fail(expression ?? context.sourceFile, message),
    );
}

/**
 * A group's options (`bbl::PropertyAnimationGroupOptions`): its range,
 * from and to by time or by frame through the clip's own frame rate, its
 * speed ratio and whether it loops.
 */
export function propertyAnimationGroupOptions(
    options: AnimationDocument | undefined,
    clip: {
        readonly frameRate: string | undefined;
        readonly duration: string | undefined;
    },
    fail: (message: string) => never,
): string {
    const frameRate =
        clip.frameRate ??
        fail("Property animation clip frame rate is unavailable.");
    const duration =
        clip.duration ??
        fail("Property animation clip duration is unavailable.");
    if (!options)
        return propertyAnimationGroupOptionsCpp("0.0", duration, "1.0", "true");
    const fromTime = options.field("fromTime");
    const fromFrame = options.field("fromFrame");
    const toTime = options.field("toTime");
    const toFrame = options.field("toFrame");
    if (fromTime && fromFrame) {
        options.fail(
            "Property animation group cannot specify both fromTime and fromFrame.",
        );
    }
    if (toTime && toFrame) {
        options.fail(
            "Property animation group cannot specify both toTime and toFrame.",
        );
    }
    const from = fromTime
        ? fromTime.number("double")
        : fromFrame
          ? `(${fromFrame.number("double")} / ${frameRate})`
          : "0.0";
    const to = toTime
        ? toTime.number("double")
        : toFrame
          ? `(${toFrame.number("double")} / ${frameRate})`
          : duration;
    const speedRatio = options.field("speedRatio");
    const loop = options.field("loop");
    return propertyAnimationGroupOptionsCpp(
        from,
        to,
        speedRatio ? speedRatio.number("double") : "1.0",
        loop ? loop.boolean() : "true",
    );
}
