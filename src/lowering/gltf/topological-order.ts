import ts from "typescript";
import type { LoweringContext } from "../context.js";
import { jsToInt32Call } from "../pinned-operators.js";
import { lowerPinnedBody } from "../pinned-body-lowerer.js";
import type { PinnedBinding } from "../pinned-numeric-lowerer.js";

/** The order that visits every parent before its children: `computeTopoOrder` of a pinned module. */
export function lowerGltfTopologicalOrder(
    context: LoweringContext,
    module: string,
    cpp: string,
): string {
    const { file, declaration } = context.functionDeclaration(
        module,
        "computeTopoOrder",
    );
    const bindings = new Map<string, PinnedBinding>([
        [
            "nodes.length",
            { cpp: "static_cast<double>(nodes.size())", type: "scalar" },
        ],
        ["order", { cpp: "order", type: "f64-list" }],
        ["visited", { cpp: "visited", type: "u8" }],
        ["idx", { cpp: "idx", type: "scalar" }],
    ]);
    const body = lowerPinnedBody(file, declaration.body!.statements, {
        bindings,
        calls: new Map([["visit", (args) => `visit(${args.join(", ")})`]]),
        expression(node, lowerer) {
            if (
                ts.isPropertyAccessExpression(node) &&
                node.name.text === "parentIdx" &&
                ts.isNonNullExpression(node.expression) &&
                ts.isElementAccessExpression(node.expression.expression)
            ) {
                const read = node.expression.expression;
                context.assertExpressionShape(
                    read.expression,
                    "nodes",
                    "Topological node storage",
                );
                return `nodes.at(static_cast<std::size_t>(${lowerer.expression(read.argumentExpression)})).parentIdx`;
            }
            return undefined;
        },
        statement(statement, lowerer, indent) {
            if (
                ts.isExpressionStatement(statement) &&
                ts.isBinaryExpression(statement.expression) &&
                statement.expression.operatorToken.kind ===
                    ts.SyntaxKind.EqualsToken &&
                ts.isElementAccessExpression(statement.expression.left) &&
                context.expressionMatchesShape(
                    statement.expression.left.expression,
                    "order",
                )
            ) {
                const assignment = statement.expression;
                return [
                    `${indent}order.at(static_cast<std::size_t>(${lowerer.expression((assignment.left as ts.ElementAccessExpression).argumentExpression)})) = ${jsToInt32Call(lowerer.expression(assignment.right))};`,
                ];
            }
            if (
                ts.isVariableStatement(statement) &&
                statement.declarationList.declarations.length === 1
            ) {
                const variable = statement.declarationList.declarations[0]!;
                if (
                    ts.isIdentifier(variable.name) &&
                    variable.initializer &&
                    ts.isNewExpression(variable.initializer)
                ) {
                    const name = variable.name.text,
                        value = variable.initializer;
                    if (
                        !["order", "visited"].includes(name) ||
                        !ts.isIdentifier(value.expression) ||
                        value.expression.text !==
                            (name === "order" ? "I32" : "U8") ||
                        value.arguments?.length !== 1
                    )
                        context.contractError(
                            variable,
                            "Changed topological scratch allocation.",
                        );
                    return [
                        `${indent}std::vector<${name === "order" ? "double" : "std::uint8_t"}> ${name}(static_cast<std::size_t>(${lowerer.expression(value.arguments[0]!)}));`,
                    ];
                }
            }
            if (ts.isFunctionDeclaration(statement)) {
                if (
                    statement.name?.text !== "visit" ||
                    statement.parameters.length !== 1 ||
                    !statement.body
                )
                    context.contractError(
                        statement,
                        "Changed topological visit function.",
                    );
                context.assertExpressionShape(
                    statement.parameters[0]!.name as ts.Identifier,
                    "idx",
                    "Topological visit parameter",
                );
                lowerer.bindPorts(
                    [["idx", { cpp: "idx", type: "scalar" }]],
                    statement.body,
                );
                return [
                    `${indent}std::function<void(double)> visit = [&](double idx) {`,
                    ...lowerer.statements(
                        statement.body.statements,
                        indent + "    ",
                    ),
                    `${indent}};`,
                ];
            }
            return undefined;
        },
        returnValue: (expression, lowerer) =>
            expression ? lowerer.expression(expression) : "",
    });
    return `// ${context.provenance(module, "computeTopoOrder")}
template<class Nodes> std::vector<double> ${cpp}(const Nodes& nodes) {
${body}
}`;
}
