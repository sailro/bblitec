import type { LoweringServices } from "./lowering-services.js";
/** The text transform object retains its renderable; it is never a copied Vec3. */
import ts from "typescript";
import type { Value } from "./types.js";
import { sharedTextRecordModel } from "../lowering/text-records.js";

export type TextTransform =
    "position" | "scaling" | "rotation" | "rotationQuaternion" | "positionPx";

/** The pinned record a renderable's transform member holds. */
const transformRecord = (name: Exclude<TextTransform, "positionPx">): string =>
    name === "rotationQuaternion"
        ? "ObservableQuat"
        : name === "rotation"
          ? "EulerProxy"
          : "ObservableVec3";

/** A text renderable's transform object, as the lowered record holds it. */
const transformObject = (
    owner: string,
    name: Exclude<TextTransform, "positionPx">,
): string =>
    sharedTextRecordModel().memberRead(`(${owner})`, "TextRenderable", name);
const transforms: readonly string[] = [
    "position",
    "scaling",
    "rotation",
    "rotationQuaternion",
];
const field = (name: string): string =>
    ({
        rotationQuaternion: "rotation_quaternion",
        ignoreDepth: "ignore_depth",
        positionPx: "position_px",
        rotationRad: "rotation_rad",
        coverageGamma: "coverage_gamma",
    })[name] ?? name;
const axes = (name: TextTransform): readonly string[] =>
    name === "rotationQuaternion"
        ? ["x", "y", "z", "w"]
        : name === "positionPx"
          ? ["x", "y"]
          : ["x", "y", "z"];

/**
 * A text layer's scalar members, which its options set and the program reads
 * and stores: whether each holds a number or a boolean (`visible`).
 */
export const TEXT_LAYER_SCALARS: ReadonlyMap<string, "number" | "boolean"> =
    new Map([
        ["rotationRad", "number"],
        ["scale", "number"],
        ["order", "number"],
        ["opacity", "number"],
        ["coverageGamma", "number"],
        ["visible", "boolean"],
    ]);

/** A text layer's native member (`TEXT_LAYER_SCALARS`, `positionPx`), on an options record or a layer state. */
export const textLayerField = field;

/** A text layer's scalar member `name` on the layer held as `owner`. */
export const textLayerMemberCpp = (owner: string, name: string): string =>
    `(${owner})->${field(name)}`;

/** A lane (`x`, `y`) of the layer held as `owner`'s `positionPx`. */
export const textLayerPositionCpp = (owner: string, axis: string): string =>
    `(${owner})->${field("positionPx")}.${axis}`;

/** A store of `value` to a lane of the layer held as `owner`'s `positionPx`. */
export const textLayerPositionWriteCpp = (
    owner: string,
    axis: string,
    value: string,
): string =>
    `bbl::text_write_position_px(*(${owner}), ${axes("positionPx").indexOf(axis)}, ${value})`;

/** A renderable's transform member (`position`, `scaling`, ...); undefined for another name. */
export const textRenderableTransform = (
    name: string,
): Exclude<TextTransform, "positionPx"> | undefined =>
    transforms.find(
        (each): each is Exclude<TextTransform, "positionPx"> => each === name,
    );

/** How many numbers a transform member's `set` takes. */
export const textTransformArity = (name: TextTransform): number =>
    axes(name).length;

/**
 * `renderable.<transform>.set(...)` on a renderable `owner` holds: the pinned
 * transform record's setter, over arguments already bound.
 */
export const textTransformSetCpp = (
    owner: string,
    transform: Exclude<TextTransform, "positionPx">,
    args: readonly string[],
): string =>
    sharedTextRecordModel().memberCall(
        transformObject(owner, transform),
        transformRecord(transform),
        "set",
        args,
    );

export interface TextSurfaceContext extends Pick<
    LoweringServices,
    | "checker"
    | "unwrap"
    | "compileValue"
    | "bindings"
    | "probeEmission"
    | "allocateTemporaryCppName"
    | "emit"
    | "expectKind"
    | "fail"
    | "admissions"
    | "libraryGlobal"
    | "reachFeature"
    | "promoteTextData"
> {}

/** Snapshot a JavaScript reference before evaluating the next argument/RHS. */
export function retainTextValue(
    context: Pick<TextSurfaceContext, "allocateTemporaryCppName" | "emit">,
    value: Value,
): Value {
    const cpp = context.allocateTemporaryCppName("text_owner");
    context.emit({
        kind: "declaration",
        type: "auto",
        name: cpp,
        initializer: `bbl::js::snapshot_value(${value.cpp})`,
        attributes: "[[maybe_unused]] ",
    });
    return { ...value, cpp };
}

/** A text data's laid-out `width` or `height`, which the pin's layout settled. */
export function textDataExtentCpp(
    owner: string,
    axis: "width" | "height",
): string {
    return `(${owner})->${axis}`;
}

/** A text data's live runs (the pin's `runs`, which aliases its `_runs`). */
export function textDataRunsCpp(owner: string): string {
    return `(${owner})->runs`;
}

export function readTextProperty(
    context: TextSurfaceContext,
    owner: Value,
    name: string,
    site: ts.Node,
): Value | undefined {
    if (["text-data", "text-renderable", "text-vector"].includes(owner.kind))
        context.reachFeature("text:data", site);
    if (owner.kind === "text-data") {
        if (name === "runs") {
            context.promoteTextData(site);
            return {
                kind: "data",
                cpp: textDataRunsCpp(owner.cpp),
                dataType: {
                    kind: "vector",
                    element: { kind: "handle", handle: "text-run" },
                },
                freshData: true,
            };
        }
        if (name === "width" || name === "height")
            return {
                kind: "number",
                cpp: textDataExtentCpp(owner.cpp, name),
                dataType: { kind: "number" },
                freshData: true,
            };
        context.fail(
            site,
            `Text data property '${name}' is not represented; shaping and internal buffer mutation remain unsupported.`,
        );
    }
    if (owner.kind === "text-layer") {
        if (name === "positionPx")
            return {
                kind: "text-vector",
                cpp: owner.cpp,
                textTransform: "positionPx",
            };
        if (name === "data")
            return {
                kind: "text-data",
                cpp: `(${owner.cpp})->data`,
                dataType: { kind: "handle", handle: "text-data" },
                freshData: true,
            };
        const scalar = TEXT_LAYER_SCALARS.get(name);
        if (scalar)
            return {
                kind: scalar,
                cpp: textLayerMemberCpp(owner.cpp, name),
                dataType: { kind: scalar },
                freshData: true,
            };
        context.fail(site, `Text layer property '${name}' is not represented.`);
    }
    if (owner.kind === "text-renderable") {
        if (transforms.includes(name))
            return {
                kind: "text-vector",
                cpp: owner.cpp,
                textTransform: name as TextTransform,
            };
        const member = (): string =>
            sharedTextRecordModel().memberRead(
                `(${owner.cpp})`,
                "TextRenderable",
                name,
            );
        if (name === "_data")
            return {
                kind: "text-data",
                cpp: member(),
                dataType: { kind: "handle", handle: "text-data" },
                freshData: true,
            };
        if (name === "opacity" || name === "order" || name === "_version")
            return {
                kind: "number",
                cpp: member(),
                dataType: { kind: "number" },
                freshData: true,
            };
        if (name === "ignoreDepth" || name === "isTransparent")
            return {
                kind: "boolean",
                cpp: member(),
                dataType: { kind: "boolean" },
                freshData: true,
            };
        context.fail(
            site,
            `Text renderable property '${name}' is not represented.`,
        );
    }
    if (owner.kind === "text-vector") {
        const transform = owner.textTransform!;
        const axis = axes(transform).indexOf(name);
        if (axis < 0)
            context.fail(
                site,
                `Text ${transform} property '${name}' is not represented.`,
            );
        return {
            kind: "number",
            cpp:
                transform === "positionPx"
                    ? textLayerPositionCpp(owner.cpp, name)
                    : sharedTextRecordModel().memberRead(
                          transformObject(owner.cpp, transform),
                          transformRecord(transform),
                          name,
                      ),
            dataType: { kind: "number" },
            freshData: true,
        };
    }
    return undefined;
}
