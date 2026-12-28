import ts from "typescript";
import { PinnedNumericLowerer } from "../pinned-numeric-lowerer.js";
import { cppPrimary } from "../pinned-numeric-expression.js";
import { CppExpressionScope, RenderedCpp, refuseNode } from "./shared.js";

const expressionLowerers = new WeakMap<
    CppExpressionScope,
    PinnedNumericLowerer
>();

/**
 * Arithmetic over a scope's names, by one `PinnedNumericLowerer` per scope;
 * every other expression is refused in the glTF leaves' voice.
 */
export function renderCppExpression(
    scope: CppExpressionScope,
    expression: ts.Expression,
): RenderedCpp {
    let lowerer = expressionLowerers.get(scope);
    if (!lowerer) {
        lowerer = new PinnedNumericLowerer(scope.file, {
            bindings: new Map(),
            calls: new Map(),
            foldConditions: false,
            expressionSpelling: {
                parentheses: "minimal",
                numeric: scope.numeric,
            },
            expression: (node) => {
                const name = ts.isIdentifier(node)
                    ? scope.names.get(node.text)
                    : undefined;
                if (name !== undefined) return cppPrimary(name);
                if (
                    ts.isNumericLiteral(node) ||
                    ts.isPrefixUnaryExpression(node) ||
                    ts.isBinaryExpression(node)
                )
                    return undefined;
                refuseNode(
                    scope.symbol,
                    scope.file,
                    node,
                    ts.isIdentifier(node)
                        ? "reads an identifier with no C++ correspondence"
                        : "uses an expression this lowering cannot carry",
                );
            },
        });
        expressionLowerers.set(scope, lowerer);
    }
    return lowerer.renderExpression(expression);
}
