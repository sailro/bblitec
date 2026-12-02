import type { LoweringServices } from "./lowering-services.js";
/** The text transform object retains its renderable; it is never a copied Vec3. */
import ts from "typescript";
import { pinnedHandleKind } from "./data-types.js";
import type { Value } from "./types.js";
import {
    argumentAt,
    isAssignmentExpression,
    isUpdateExpression,
    stringLiteralText,
    unwrapExpression,
} from "./syntax.js";
import { babylonPackages, namedMember } from "./symbols.js";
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

const textKinds = [
    "text-data",
    "text-renderable",
    "text-layer",
    "text-renderer",
    "text-run",
    "text-vector",
];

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

/** The opt-in package export retains a callable identity; loading it does not
 * install the pin's style seams until its setter receives a changed offset. */
export function compileTextModuleValue(
    context: TextSurfaceContext,
    expression: ts.PropertyAccessExpression,
): Value | undefined {
    if (expression.name.text !== "setFontWeightOffset") return undefined;
    const awaited = unwrapExpression(expression.expression);
    if (!ts.isAwaitExpression(awaited)) return undefined;
    const call = context.unwrap(awaited.expression);
    const specifier =
        ts.isCallExpression(call) &&
        call.expression.kind === ts.SyntaxKind.ImportKeyword &&
        call.arguments.length === 1
            ? stringLiteralText(argumentAt(call, 0))
            : undefined;
    if (
        specifier === undefined ||
        !(babylonPackages as readonly string[]).includes(specifier)
    )
        return undefined;
    context.reachFeature("text:weight", expression);
    context.promoteTextData(expression);
    return {
        kind: "data",
        cpp: "[](bbl::TextData data, bbl::TextRunRef run, double offset) { bbl::set_font_weight_offset(data, run, offset); }",
        dataType: {
            kind: "function",
            parameters: [
                { kind: "handle", handle: "text-data" },
                { kind: "handle", handle: "text-run-ref" },
                { kind: "number" },
            ],
        },
    };
}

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

function possibleTextOwner(
    context: TextSurfaceContext,
    expression: ts.Expression,
): boolean {
    const node = context.unwrap(expression);
    // Resolving a record member may execute its getter. Type classification
    // must precede the one admitted owner evaluation below.
    const known = ts.isIdentifier(node)
        ? context.bindings.lookupOptional(node)
        : undefined;
    if (known && textKinds.includes(known.kind)) return true;
    const type = context.checker.getTypeAtLocation(node);
    if (textKinds.includes(pinnedHandleKind(type) ?? "")) return true;
    // ObservableVec3 is also the pin's mesh, splat and camera surface. Its
    // type alone cannot authorize a text read: several of those owners lower
    // writes directly without exposing a first-class vector value.
    return (
        ts.isPropertyAccessExpression(node) &&
        [...transforms, "positionPx"].includes(node.name.text) &&
        ["text-renderable", "text-layer"].includes(
            pinnedHandleKind(
                context.checker.getTypeAtLocation(node.expression),
            ) ?? "",
        )
    );
}

function ownerValue(
    context: TextSurfaceContext,
    expression: ts.Expression,
): Value | undefined {
    if (!possibleTextOwner(context, expression)) return undefined;
    return context.probeEmission(
        () => {
            const value = context.compileValue(expression);
            if (textKinds.includes(value.kind))
                context.reachFeature("text:data", expression);
            return textKinds.includes(value.kind) ? value : undefined;
        },
        (value) => value !== undefined,
    );
}

/** One entry for value and discarded assignments, increments, and bulk setters. */
export function compileTextMutation(
    context: TextSurfaceContext,
    expression: ts.Expression,
): Value | undefined {
    const node = context.unwrap(expression);
    const callee = ts.isCallExpression(node)
        ? namedMember(context.checker, node.expression)
        : undefined;
    if (
        ts.isCallExpression(node) &&
        callee &&
        context.libraryGlobal(callee.expression) === "Object" &&
        [
            "assign",
            "defineProperty",
            "defineProperties",
            "setPrototypeOf",
        ].includes(callee.name) &&
        node.arguments[0] &&
        ownerValue(context, node.arguments[0])
    )
        context.fail(
            node,
            "Reflective text property mutation is not represented.",
        );
    if (ts.isCallExpression(node) && callee?.name === "set") {
        const vector = ownerValue(context, callee.expression);
        if (!vector || vector.kind !== "text-vector") return undefined;
        const owner = context.bindings.pinValueToTemporary(
            vector,
            "text_owner",
            callee.expression,
        );
        const count = axes(owner.textTransform!).length;
        if (node.arguments.length !== count)
            context.fail(
                node,
                `Text ${owner.textTransform}.set requires ${count} numeric arguments.`,
            );
        const args = node.arguments.map((argument) => {
            const value = context.compileValue(argument);
            context.expectKind(value, "number", argument);
            const cpp = context.allocateTemporaryCppName("text_argument");
            context.emit({
                kind: "declaration",
                type: "const double",
                name: cpp,
                initializer: value.cpp,
            });
            return cpp;
        });
        const transform = owner.textTransform!;
        if (transform === "positionPx")
            context.fail(node, "Text layer positionPx.set is not represented.");
        return {
            kind: "void",
            cpp: textTransformSetCpp(owner.cpp, transform, args),
        };
    }
    const assignment = isAssignmentExpression(node) ? node : undefined;
    const increment = isUpdateExpression(node) ? node : undefined;
    const target = assignment?.left ?? increment?.operand;
    if (!target) return undefined;
    const left = context.unwrap(target);
    if (
        !ts.isPropertyAccessExpression(left) &&
        !ts.isElementAccessExpression(left)
    )
        return undefined;
    const value = ownerValue(context, left.expression);
    if (!value) return undefined;
    if (!ts.isPropertyAccessExpression(left))
        context.fail(
            left,
            "Computed text property writes are not represented.",
        );
    const owner = context.bindings.pinValueToTemporary(
        value,
        "text_owner",
        left.expression,
    );
    const name = left.name.text;
    const transform = owner.textTransform;
    const axis = transform ? axes(transform).indexOf(name) : -1;
    if (
        ["text-data", "text-run", "text-renderer"].includes(owner.kind) ||
        (owner.kind === "text-vector" && axis < 0) ||
        (owner.kind === "text-layer" && !TEXT_LAYER_SCALARS.has(name)) ||
        (owner.kind === "text-renderable" &&
            !["opacity", "order", "ignoreDepth"].includes(name))
    )
        context.fail(
            left,
            `Text property '${name}' is read-only or requires an unsupported replacement.`,
        );
    if (
        owner.kind === "text-renderable" &&
        (name === "ignoreDepth" || name === "order")
    )
        context.admissions.assertTextPipelineMutable(left);
    const boolean = name === "ignoreDepth" || name === "visible";
    const operator =
        assignment?.operatorToken.getText() ??
        (increment!.operator === ts.SyntaxKind.PlusPlusToken ? "+=" : "-=");
    if (boolean && operator !== "=")
        context.fail(
            left,
            "Text ignoreDepth supports simple boolean assignment.",
        );
    if (!["=", "+=", "-=", "*=", "/="].includes(operator))
        context.fail(
            left,
            `Text property assignment '${operator}' is not represented.`,
        );
    let previous: string | undefined;
    if (operator !== "=") {
        previous = context.allocateTemporaryCppName("text_previous");
        context.emit({
            kind: "declaration",
            type: "const double",
            name: previous,
            initializer: readTextProperty(context, owner, name, left)!.cpp,
        });
    }
    const right = assignment
        ? context.compileValue(assignment.right)
        : { kind: "number" as const, cpp: "1.0" };
    context.expectKind(
        right,
        boolean ? "boolean" : "number",
        assignment?.right ?? left,
    );
    const result = context.allocateTemporaryCppName("text_result");
    context.emit({
        kind: "declaration",
        type: `const ${boolean ? "bool" : "double"}`,
        name: result,
        initializer: previous
            ? `${previous} ${operator[0]} (${right.cpp})`
            : right.cpp,
    });
    context.emit(
        owner.kind === "text-vector"
            ? transform === "positionPx"
                ? `${textLayerPositionWriteCpp(owner.cpp, name, result)};`
                : `${sharedTextRecordModel().memberWrite(
                      transformObject(owner.cpp, transform!),
                      transformRecord(transform!),
                      name,
                      result,
                  )};`
            : owner.kind === "text-renderable"
              ? `${sharedTextRecordModel().memberWrite(`(${owner.cpp})`, "TextRenderable", name, result)};`
              : `${textLayerMemberCpp(owner.cpp, name)} = ${result};`,
    );
    return {
        kind: boolean ? "boolean" : "number",
        cpp:
            increment && ts.isPostfixUnaryExpression(increment)
                ? previous!
                : result,
        dataType: { kind: boolean ? "boolean" : "number" },
    };
}
