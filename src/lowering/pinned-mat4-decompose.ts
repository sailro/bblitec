/**
 * `decomposeMat4`'s rotation, folded from its own declaration, with the two
 * math helpers it calls folded beside it.
 *
 * None of this is splat behaviour: `src/math/decompose-mat4.ts` and its two
 * dependencies are general matrix maths, and a second consumer already
 * half-exists — `renderer-lowerer.ts` pins `mat4Determinant3`'s text as the
 * marker for the glTF mirrored-winding predicate. So it lives beside
 * `pinned-trs.ts` for the reason that file states: one home, so several
 * emissions cannot drift apart while all claim to be the pin's own.
 *
 * It is SPECIALIZED to the rotation, because that is the only member any
 * reached caller reads. What licenses dropping the translation and the
 * scale is an assertion on that caller's body rather than this file's
 * signature; the caller owns it, and `splat-lowerer.ts` is where it is.
 */
import ts from "typescript";
import type { LoweringContext } from "./context.js";
import {
    lowerObjectComponents,
    lowerPinnedFunction,
} from "./pinned-function-lowerer.js";
import {
    type PinnedBinding,
    PinnedNumericLowerer,
} from "./pinned-numeric-lowerer.js";

const DECOMPOSE_MODULE = "src/math/decompose-mat4.ts";
const DETERMINANT_MODULE = "src/math/mat4-determinant3.ts";
const QUAT_BASIS_MODULE = "src/math/create-quat-from-rotation-mat4.ts";

/** The pin's own `{x, y, z, w}`, as its math helpers return one. */
const PINNED_QUAT_DECLARATION = `/** The pin's own \`{x, y, z, w}\`, as its math helpers return one. */
struct PinnedQuat {
    double x;
    double y;
    double z;
    double w;
};`;

/** The name the emitted rotation fold answers to. */
export const PINNED_DECOMPOSE_ROTATION = "pinned_mat4_decompose_rotation";

/**
 * `mat4Determinant3`, lowered from its own declaration.
 *
 * One home because several callers want the same scalar triple product:
 * this module's decomposition, the thin-instance physics basis, and the
 * mirrored-mesh watcher, which reads the sign of a mesh's world basis. A
 * second fold of one pinned function is two answers to "is this mirrored"
 * waiting to disagree.
 *
 * `storage` templates the fold over the caller's matrix type `cppType`,
 * whose lanes `indexedRead` reads as doubles.
 */
export function lowerMat4Determinant3(
    context: LoweringContext,
    calls?: ReadonlyMap<string, (args: readonly string[]) => string>,
    cppName = "pinned_mat4_determinant3",
    inline = false,
    storage?: {
        cppType: string;
        indexedRead: NonNullable<PinnedBinding["indexedRead"]>;
    },
): string {
    return lowerPinnedFunction(
        context,
        DETERMINANT_MODULE,
        "mat4Determinant3",
        [
            {
                pinned: "m",
                kind: "numberArray",
                cpp: "m",
                ...(storage
                    ? {
                          cppType: storage.cppType,
                          binding: {
                              cpp: "m",
                              type: "f64-buffer",
                              indexedRead: storage.indexedRead,
                          },
                      }
                    : {}),
            },
        ],
        {
            cppName,
            returns: "double",
            ...(storage
                ? { templateParameters: [`typename ${storage.cppType}`] }
                : {}),
            ...(inline ? { inline } : {}),
            ...(calls ? { calls } : {}),
        },
    );
}

/**
 * The three folds, in dependency order, for a caller to drop into its own
 * translation unit.
 *
 * `Math.hypot` reaches `bbl::js::hypot_js`, the shared home for that
 * recorded adaptation.
 */
export function lowerMat4DecomposeRotation(context: LoweringContext): string {
    const calls = new Map<string, (args: readonly string[]) => string>([]);

    const determinant = lowerMat4Determinant3(context, calls);

    const basis = lowerQuatFromRotationBasis(
        context,
        calls,
        "pinned_quat_from_rotation_basis",
        "PinnedQuat",
    );

    const decompose = lowerPinnedFunction(
        context,
        DECOMPOSE_MODULE,
        "decomposeMat4",
        [{ pinned: "m", kind: "mat4Const", cpp: "m" }],
        {
            cppName: PINNED_DECOMPOSE_ROTATION,
            returns: {
                type: "PinnedQuat",
                value: (lowerer, expression) => {
                    const literal = expression
                        ? context.unwrapExpression(expression)
                        : undefined;
                    if (!literal || !ts.isObjectLiteralExpression(literal)) {
                        return context.contractError(
                            expression ?? literal!,
                            "Expected decomposeMat4 to return an object " +
                                "literal.",
                        );
                    }
                    return `PinnedQuat{${quatComponents(
                        context,
                        lowerer,
                        context.propertyInitializer(literal, "rotation"),
                    ).join(", ")}}`;
                },
            },
            calls: new Map([
                ...calls,
                [
                    "mat4Determinant3",
                    (a: readonly string[]) =>
                        `pinned_mat4_determinant3(${a[0]})`,
                ],
                [
                    "_quatFromRotationBasis",
                    (a: readonly string[]) =>
                        `pinned_quat_from_rotation_basis(${a.join(", ")})`,
                ],
            ]),
            recordCalls: new Map([
                ["_quatFromRotationBasis", ["x", "y", "z", "w"]],
            ]),
        },
    );

    return [
        PINNED_QUAT_DECLARATION,
        determinant,
        basis,
        // decomposeMat4, specialized to the rotation its one caller reads.
        decompose,
    ].join("\n\n");
}

/**
 * `decomposeMat4`, folded whole for `setParent`'s apply-local path.
 *
 * Keep this separate from {@link lowerMat4DecomposeRotation}: the splat bake
 * proves that it reads only the quaternion and deliberately retains the
 * smaller specialization. Parenting consumes all three returned records, so
 * it owns a full result type and uniquely named helpers that cannot collide
 * with the rotation-only fold in another generated translation unit.
 */
export function lowerMat4DecomposeFull(context: LoweringContext): string {
    const calls = new Map<string, (args: readonly string[]) => string>([]);

    const determinant = lowerMat4Determinant3(
        context,
        calls,
        "pinned_parent_mat4_determinant3",
    );

    const basis = lowerQuatFromRotationBasis(
        context,
        calls,
        "pinned_parent_quat_from_rotation_basis",
        "PinnedParentQuat",
    );

    const decompose = lowerPinnedFunction(
        context,
        DECOMPOSE_MODULE,
        "decomposeMat4",
        [{ pinned: "m", kind: "mat4Const", cpp: "m" }],
        {
            cppName: "pinned_parent_mat4_decompose",
            returns: {
                type: "PinnedParentDecomposed",
                value: (lowerer, expression) => {
                    const literal = expression
                        ? context.unwrapExpression(expression)
                        : undefined;
                    if (!literal || !ts.isObjectLiteralExpression(literal)) {
                        return context.contractError(
                            expression ?? literal!,
                            "Expected decomposeMat4 to return a full TRS object literal.",
                        );
                    }
                    const translation = lowerObjectComponents(
                        context,
                        lowerer,
                        context.propertyInitializer(literal, "translation"),
                        ["x", "y", "z"],
                    );
                    const rotation = lowerObjectComponents(
                        context,
                        lowerer,
                        context.propertyInitializer(literal, "rotation"),
                        ["x", "y", "z", "w"],
                    );
                    const scale = lowerObjectComponents(
                        context,
                        lowerer,
                        context.propertyInitializer(literal, "scale"),
                        ["x", "y", "z"],
                    );
                    return (
                        "PinnedParentDecomposed{" +
                        `PinnedParentVec3{${translation.join(", ")}}, ` +
                        `PinnedParentQuat{${rotation.join(", ")}}, ` +
                        `PinnedParentVec3{${scale.join(", ")}}}`
                    );
                },
            },
            calls: new Map([
                ...calls,
                [
                    "mat4Determinant3",
                    (a: readonly string[]) =>
                        `pinned_parent_mat4_determinant3(${a[0]})`,
                ],
                [
                    "_quatFromRotationBasis",
                    (a: readonly string[]) =>
                        `pinned_parent_quat_from_rotation_basis(${a.join(", ")})`,
                ],
            ]),
            recordCalls: new Map([
                ["_quatFromRotationBasis", ["x", "y", "z", "w"]],
            ]),
        },
    );

    return [
        `struct PinnedParentVec3 {
    double x;
    double y;
    double z;
};`,
        `struct PinnedParentQuat {
    double x;
    double y;
    double z;
    double w;
};`,
        `struct PinnedParentDecomposed {
    PinnedParentVec3 translation;
    PinnedParentQuat rotation;
    PinnedParentVec3 scale;
};`,
        determinant,
        basis,
        decompose,
    ].join("\n\n");
}

/** The pin's quaternion-basis fold, projected onto a caller-owned record. */
export function lowerQuatFromRotationBasis(
    context: LoweringContext,
    calls: ReadonlyMap<string, (args: readonly string[]) => string>,
    cppName: string,
    resultType: string,
    inline = false,
    defaultOverload = true,
): string {
    const names = [
        "m11",
        "m12",
        "m13",
        "m21",
        "m22",
        "m23",
        "m31",
        "m32",
        "m33",
    ];
    const fields = ["x", "y", "z", "w"];
    const { file, declaration } = context.functionDeclaration(
        QUAT_BASIS_MODULE,
        "_quatFromRotationBasis",
    );
    const initializer = declaration.parameters[9]?.initializer;
    if (!initializer)
        context.contractError(
            declaration,
            "Expected a default quaternion output.",
        );
    const defaults = lowerObjectComponents(
        context,
        new PinnedNumericLowerer(file, { calls, bindings: new Map() }),
        initializer,
        fields,
    );
    const body = lowerPinnedFunction(
        context,
        QUAT_BASIS_MODULE,
        "_quatFromRotationBasis",
        [
            ...names.map((pinned) => ({
                pinned,
                kind: "number" as const,
                cpp: pinned,
            })),
            {
                pinned: "out",
                kind: "record",
                cpp: "out",
                cppType: resultType,
                annotation: "Quat",
                mutableRecord: true,
            },
        ],
        {
            cppName,
            returns: {
                type: resultType,
                value: (_lowerer, expression) => {
                    if (!expression)
                        context.contractError(
                            declaration,
                            "Expected quaternion output return.",
                        );
                    context.assertExpressionShape(
                        expression,
                        "out",
                        "quaternion output identity",
                    );
                    return "out";
                },
            },
            memberBindings: new Map(
                fields.map((field, index) => [
                    `out.${field}`,
                    {
                        cpp: resultType.startsWith("std::array<")
                            ? `out[${index}]`
                            : `out.${field}`,
                        type: "scalar" as const,
                    },
                ]),
            ),
            calls,
            ...(inline ? { inline } : {}),
            // The trace method picks its branch with `&&` over numeric
            // comparisons.
        },
    );
    if (!defaultOverload) return body;
    return `${body}\n\n${inline ? "inline " : ""}${resultType} ${cppName}(${names.map((name) => `double ${name}`).join(", ")}) {
    ${resultType} out{${defaults.join(", ")}};
    return ${cppName}(${names.join(", ")}, out);
}`;
}

/** A pinned `{x, y, z, w}` literal's four components, in that order. */
function quatComponents(
    context: LoweringContext,
    lowerer: PinnedNumericLowerer,
    expression: ts.Expression | undefined,
): string[] {
    if (!expression) {
        return context.contractError(
            context.sourceFile(DECOMPOSE_MODULE),
            "Expected a pinned quaternion literal.",
        );
    }
    return lowerObjectComponents(context, lowerer, expression, [
        "x",
        "y",
        "z",
        "w",
    ]);
}
