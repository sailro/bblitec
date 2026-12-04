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

