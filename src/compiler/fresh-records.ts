import ts from "typescript";
import { forEachReturn } from "./loop-control.js";
import {
    libraryGlobal,
    isNullishLiteral,
    calledFunction,
    namedMember,
} from "./symbols.js";
import {
    isOperandSelection,
    unwrapExpression,
    valueOperands,
} from "./syntax.js";

/**
 * Whether evaluating an expression yields an object no other reference can
 * hold: an object or array literal or a construction, a selection among such
 * objects and nullish literals, or a call whose callee returns only such
 * objects. Storing that object in another representation (a record as
 * another record type, a tuple as a growable array) copies or adopts an
 * object nothing else can write, read or compare, so the change is
 * unobservable. Anything else may name an object the program still reaches.
 */
export function yieldsFreshObject(
    checker: ts.TypeChecker,
    node: ts.Node,
): boolean {
    return fresh(checker, node, new Set());
}

function fresh(
    checker: ts.TypeChecker,
    node: ts.Node,
    active: Set<ts.Node>,
): boolean {
    if (!ts.isExpression(node)) return false;
    const expression = unwrapExpression(node);
    if (
        ts.isObjectLiteralExpression(expression) ||
        ts.isArrayLiteralExpression(expression) ||
        ts.isNewExpression(expression)
    )
        return true;
    if (isNullishLiteral(checker, expression)) return true;
    if (isOperandSelection(expression))
        return valueOperands(expression).every((operand) =>
            fresh(checker, operand, active),
        );
    if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression))
        return returnsOnlyFresh(checker, expression, active);
    if (ts.isCallExpression(expression)) {
        // `Object.fromEntries` builds a new object of the entries.
        const callee = namedMember(
            checker,
            unwrapExpression(expression.expression),
        );
        if (
            callee?.name === "fromEntries" &&
            libraryGlobal(checker, callee.expression) === "Object"
        )
            return true;
        const declaration = calledFunction(checker, expression);
        return (
            declaration !== undefined &&
            returnsOnlyFresh(checker, declaration, active)
        );
    }
    return false;
}

/**
 * Whether `declaration` completes only with values `produces` accepts: its
 * expression body, or at least one `return`, each accepted. A declaration
 * already being followed (`active`), or followed eight deep, proves nothing.
 */
export function returnsOnly(
    declaration: ts.FunctionLikeDeclaration,
    active: Set<ts.Node>,
    produces: (expression: ts.Expression) => boolean,
): boolean {
    const body = declaration.body;
    if (!body || active.has(declaration) || active.size > 8) return false;
    active.add(declaration);
    try {
        if (!ts.isBlock(body)) return produces(body);
        let returns = 0;
        let only = true;
        forEachReturn([body], (node) => {
            returns++;
            if (only && (!node.expression || !produces(node.expression)))
                only = false;
        });
        return only && returns > 0;
    } finally {
        active.delete(declaration);
    }
}

/** Every value the function can return is a fresh object or nullish. */
function returnsOnlyFresh(
    checker: ts.TypeChecker,
    declaration: ts.FunctionLikeDeclaration,
    active: Set<ts.Node>,
): boolean {
    return returnsOnly(declaration, active, (expression) =>
        fresh(checker, expression, active),
    );
}
