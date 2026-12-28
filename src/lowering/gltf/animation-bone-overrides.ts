import ts from "typescript";
import type { LoweringContext } from "../context.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";
import type { PinnedBinding } from "../pinned-numeric-lowerer.js";
import { sameSource } from "../../compiler/syntax.js";
import { boneHiddenBit } from "./bone-visibility.js";

/** The source bone hook over entries carrying their glTF node index and override fields. */
export function lowerGltfAnimationBoneOverrides(
    context: LoweringContext,
    options: { visibilityOnly?: boolean } = {},
): string {
    const module = "src/skeleton/bone-control.ts";
    const { file, declaration } = context.functionDeclaration(
        module,
        "applyOverridesToTRS",
    );
    const pose = context.sourceFile("src/skeleton/skeleton-pose.ts");
    const hidden = options.visibilityOnly ? boneHiddenBit(context) : undefined;
    const bindings = new Map<string, PinnedBinding>([
        ["ni", { cpp: "ni", type: "scalar" }],
        ["o", { cpp: "o", type: "opaque" }],
        ["currentTRS", { cpp: "current_trs", type: "f32" }],
        ["numNodes", { cpp: "node_count", type: "scalar" }],
        ["hiddenOnly", { cpp: "hidden_only", type: "bool" }],
    ]);
    for (const name of ["TRS_STRIDE", "T_OFF", "R_OFF", "S_OFF"])
        bindings.set(name, {
            cpp: context.doubleLiteral(context.pinnedNumber(pose, name)),
            type: "scalar",
        });
    for (const field of hidden === undefined
        ? ["mask", "tx", "ty", "tz", "rx", "ry", "rz", "rw", "sx", "sy", "sz"]
        : ["mask"])
        bindings.set(`o.${field}`, { cpp: `o.${field}`, type: "scalar" });
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings,
        calls: new Map(),

        statement(statement, lowerer, indent) {
            if (
                hidden !== undefined &&
                ts.isIfStatement(statement) &&
                ts.isBinaryExpression(statement.expression) &&
                statement.expression.operatorToken.kind ===
                    ts.SyntaxKind.AmpersandToken &&
                context.expressionMatchesShape(statement.expression.left, "m")
            ) {
                const bit = context.numericValue(
                    statement.expression.right,
                    file,
                );
                if ((bit & hidden) === 0)
                    return statement.elseStatement
                        ? lowerer.statement(statement.elseStatement, indent)
                        : [];
            }
            if (!ts.isForOfStatement(statement)) return undefined;
            context.assertExpressionShape(
                statement.expression,
                "overrides",
                "Bone override entry storage",
            );
            if (
                !ts.isVariableDeclarationList(statement.initializer) ||
                statement.initializer.declarations.length !== 1 ||
                !ts.isArrayBindingPattern(
                    statement.initializer.declarations[0]!.name,
                ) ||
                !ts.isBlock(statement.statement)
            )
                context.contractError(
                    statement,
                    "Expected indexed bone override entries.",
                );
            const names = statement.initializer.declarations[0]!.name;
            if (
                !ts.isArrayBindingPattern(names) ||
                names.elements.length !== 2 ||
                !ts.isBindingElement(names.elements[0]!) ||
                !sameSource(names.elements[0].name, "ni") ||
                !ts.isBindingElement(names.elements[1]!) ||
                !sameSource(names.elements[1].name, "o")
            )
                context.contractError(
                    statement,
                    "Expected bone override node and field identity.",
                );
            lowerer.bindPorts(bindings, statement.statement);
            return [
                `${indent}for (const auto& [ni, o] : overrides) {`,
                ...lowerer.statements(
                    statement.statement.statements,
                    indent + "    ",
                ),
                `${indent}}`,
            ];
        },
    });
    return `// ${context.provenance(module, "applyOverridesToTRS")}
template<class Overrides, class Scratch>
void gltf_apply_animation_bone_overrides(const Overrides& overrides, Scratch& current_trs, double node_count, bool hidden_only) {
${body}
}`;
}
