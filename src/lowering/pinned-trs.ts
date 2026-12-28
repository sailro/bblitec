/**
 * The pin's local TRS composition
 * (`src/scene/world-matrix-state.ts` `composeTrsLocalMatrixIntoBuffer` over
 * `src/math/compose-mat4-into-buffer.ts` `composeMat4IntoBuffer`), term for
 * term, in JS-double width. `pinned-world-transform.ts` emits it once, as
 * `trs_local_matrix`, for every record that carries the lanes.
 *
 * The glTF loader emits another composition of the same pinned writer
 * (`gltf/matrix-leaves.ts`'s `trs_matrix`): it takes a node's TRS as
 * arguments and accumulates in float.
 */
import ts from "typescript";
import { LoweringContext } from "./context.js";
import { lowerPinnedBody } from "./pinned-body-lowerer.js";
import {
    PinnedNumericLowerer,
    type PinnedBinding,
} from "./pinned-numeric-lowerer.js";

/**
 * Prints one pinned arithmetic expression as C++, renaming identifiers
 * through a required map: double operands, explicit parenthesization, and
 * an identifier or operator the map does not know fails generation
 * instead of drifting.
 */
function pinnedNumericExpression(
    file: ts.SourceFile,
    expression: ts.Expression,
    rename: ReadonlyMap<string, string>,
): string {
    const lowerer = new PinnedNumericLowerer(file, {
        bindings: new Map(
            [...rename].map(([name, cpp]): [string, PinnedBinding] => [
                name,
                { cpp, type: "scalar" },
            ]),
        ),
        calls: new Map(),
    });
    return lowerer.expression(expression);
}

function pinnedStoreOffset(
    context: LoweringContext,
    argument: ts.Expression,
    base: string,
): number {
    const unwrapped = context.unwrapExpression(argument);
    if (ts.isIdentifier(unwrapped) && unwrapped.text === base) {
        return 0;
    }
    if (
        ts.isBinaryExpression(unwrapped) &&
        unwrapped.operatorToken.kind === ts.SyntaxKind.PlusToken &&
        ts.isIdentifier(unwrapped.left) &&
        unwrapped.left.text === base &&
        ts.isNumericLiteral(unwrapped.right)
    ) {
        return Number(unwrapped.right.text);
    }
    return context.contractError(
        argument,
        `Expected a '${base}'-relative store offset.`,
    );
}

/**
 * The emitted body, from the quaternion locals through the last matrix
 * cell, leaving `std::array<double, 16> local` composed and named. Its
 * quaternion is `rotation_quaternion_of`'s, the record's one rotation
 * whichever lane was written last.
 */
export function pinnedTrsComposition(
    context: LoweringContext,
): string {
    const compose = context.functionDeclaration(
        "src/math/compose-mat4-into-buffer.ts",
        "composeMat4IntoBuffer",
    );
    const productNames = ["xx", "yy", "zz", "xy", "xz", "yz", "wx", "wy", "wz"];
    const quaternionRename = new Map<string, string>([
        ["qx", "qx"],
        ["qy", "qy"],
        ["qz", "qz"],
        ["qw", "qw"],
    ]);
    const basisLocals = productNames
        .map(
            (name) =>
                `    const double ${name} = ${pinnedNumericExpression(
                    compose.file,
                    context.variableInitializer(compose.declaration, name),
                    quaternionRename,
                )};\n`,
        )
        .join("");
    const storeRename = new Map<string, string>([
        ...productNames.map((name) => [name, name] as [string, string]),
        ["sx", "scale_x"],
        ["sy", "scale_y"],
        ["sz", "scale_z"],
    ]);
    const translationStores = new Map<string, string>([
        ["tx", "mesh.position.x"],
        ["ty", "mesh.position.y"],
        ["tz", "mesh.position.z"],
    ]);
    const stores = context.pinnedElementStores(compose.declaration, "dst");
    if (stores.length !== 16) {
        context.contractError(
            compose.declaration,
            `Pinned composeMat4IntoBuffer gained or lost stores (${stores.length} of 16); the instance emission no longer covers it.`,
        );
    }
    let basisStores = "";
    for (const store of stores) {
        const offset = pinnedStoreOffset(
            context,
            store.left.argumentExpression,
            "off",
        );
        const rhs = context.unwrapExpression(store.right);
        if (ts.isNumericLiteral(rhs)) {
            const value = Number(rhs.text);
            if (value === 0) {
                // The zero cells stay the zero-initialized locals.
                continue;
            }
            basisStores += `    local[${offset}] = ${context.doubleLiteral(value)};\n`;
            continue;
        }
        if (ts.isIdentifier(rhs)) {
            const translation = translationStores.get(rhs.text);
            if (translation === undefined) {
                context.contractError(
                    rhs,
                    `Pinned composeMat4IntoBuffer stores '${rhs.text}', which the instance emission does not map.`,
                );
            }
            basisStores += `    local[${offset}] = ${translation};\n`;
            continue;
        }
        basisStores += `    local[${offset}] = ${pinnedNumericExpression(
            compose.file,
            rhs,
            storeRename,
        )};\n`;
    }
    const composeLocal = context.functionDeclaration(
        "src/scene/world-matrix-state.ts",
        "composeTrsLocalMatrixIntoBuffer",
    );
    const compositionCall = context.callExpression(
        composeLocal.declaration,
        "composeMat4IntoBuffer",
    );
    context.assertExpressionShape(
        compositionCall,
        "composeMat4IntoBuffer(local, 0, position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w, scaling.x, scaling.y, scaling.z)",
        "Local TRS composition arguments",
    );
    const localBody = lowerPinnedBody(
        composeLocal.file,
        composeLocal.declaration.body!.statements,
        {
            bindings: new Map<string, PinnedBinding>([
                ["local", { cpp: "local", type: "f64-buffer", mutable: true }],
                ...["x", "y", "z"].flatMap(
                    (axis): Array<[string, PinnedBinding]> => [
                        [
                            `position.${axis}`,
                            {
                                cpp: `mesh.position.${axis}`,
                                type: "scalar",
                            },
                        ],
                        [
                            `scaling.${axis}`,
                            { cpp: `scale_${axis}`, type: "scalar" },
                        ],
                    ],
                ),
                ...["x", "y", "z", "w"].map((axis): [string, PinnedBinding] => [
                    `rotation.${axis}`,
                    { cpp: `q${axis}`, type: "scalar" },
                ]),
            ]),
            calls: new Map(),
            methods: new Map([
                [
                    "fill",
                    (receiver, args) => `${receiver}.fill(${args.join(", ")})`,
                ],
            ]),
            statement: (statement, _numeric, indent) =>
                ts.isExpressionStatement(statement) &&
                statement.expression === compositionCall
                    ? (basisLocals + basisStores)
                          .trimEnd()
                          .split("\n")
                          .map((line) => indent + line.slice(4))
                    : undefined,
        },
    );
    return `    const Vec4d quaternion = rotation_quaternion_of(mesh);
    const double qx = quaternion.x;
    const double qy = quaternion.y;
    const double qz = quaternion.z;
    const double qw = quaternion.w;
    const double scale_x = mesh.scaling.x;
    const double scale_y = mesh.scaling.y;
    const double scale_z = mesh.scaling.z;
    std::array<double, 16> local{};
${localBody}\n`;
}
