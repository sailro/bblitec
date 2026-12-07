/**
 * Single-owner constant-folding, operator classification, and control-flow
 * AST inspection helpers shared across the pinned numeric lowerer, pinned
 * record lowerer, and partial evaluator.
 */
import ts from "typescript";
import {
    foldNumericBinary,
    foldNumericComparison,
    foldNumericUnary,
} from "./pinned-operators.js";

export interface EqualityOperator {
    readonly equal: boolean;
    readonly loose: boolean;
}

/** Classify `===`, `!==`, `==`, and `!=`; returns undefined for other tokens. */
export function classifyEqualityOperator(
    kind: ts.SyntaxKind,
): EqualityOperator | undefined {
    switch (kind) {
        case ts.SyntaxKind.EqualsEqualsEqualsToken:
            return { equal: true, loose: false };
        case ts.SyntaxKind.ExclamationEqualsEqualsToken:
            return { equal: false, loose: false };
        case ts.SyntaxKind.EqualsEqualsToken:
            return { equal: true, loose: true };
        case ts.SyntaxKind.ExclamationEqualsToken:
            return { equal: false, loose: true };
        default:
            return undefined;
    }
}

export interface TypeofComparison {
    readonly operand: ts.Expression;
    readonly expected: ts.Expression;
    readonly equality: EqualityOperator;
}

/**
 * Match `typeof operand === expected` (or `!==`, `==`, `!=`, in either operand
 * order). Leaves checking whether `expected` is a string literal to the caller
 * so strict lowerers can refuse non-literal `typeof` targets.
 */
export function matchTypeofComparison(
    node: ts.BinaryExpression,
    unwrap: (expression: ts.Expression) => ts.Expression,
): TypeofComparison | undefined {
    const equality = classifyEqualityOperator(node.operatorToken.kind);
    if (!equality) return undefined;
    const left = unwrap(node.left);
    const right = unwrap(node.right);
    if (ts.isTypeOfExpression(left)) {
        return { operand: left.expression, expected: right, equality };
    }
    if (ts.isTypeOfExpression(right)) {
        return { operand: right.expression, expected: left, equality };
    }
    return undefined;
}

/** JavaScript's `typeof` of a compile-time value (`typeof null === "object"`). */
export function jsTypeofValue(raw: unknown): string {
    return raw === null ? "object" : typeof raw;
}

/** Whether an AST expression is a string, numeric, or boolean literal. */
export function isPrimitiveLiteral(expression: ts.Expression): boolean {
    return (
        ts.isStringLiteralLike(expression) ||
        ts.isNumericLiteral(expression) ||
        expression.kind === ts.SyntaxKind.TrueKeyword ||
        expression.kind === ts.SyntaxKind.FalseKeyword
    );
}

/**
 * Fold a constant binary expression over JS primitive values: string
 * concatenation on `+`, or numeric arithmetic/comparison via
 * `pinned-operators.ts`.
 */
export function foldConstantBinary(
    kind: ts.SyntaxKind,
    left: unknown,
    right: unknown,
): number | boolean | string | undefined {
    if (
        kind === ts.SyntaxKind.PlusToken &&
        (typeof left === "string" || typeof right === "string")
    ) {
        return String(left) + String(right);
    }
    if (typeof left !== "number" || typeof right !== "number") {
        return undefined;
    }
    return (
        foldNumericBinary(kind, left, right) ??
        foldNumericComparison(kind, left, right)
    );
}

/**
 * Evaluate a statically numeric AST expression: numeric literals, unary and
 * binary arithmetic over them, and identifier constants resolved by the caller.
 */
export function foldStaticNumber(
    expression: ts.Expression,
    unwrap: (expression: ts.Expression) => ts.Expression,
    resolveIdentifier: (identifier: ts.Identifier) => number | undefined,
): number | undefined {
    const node = unwrap(expression);
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (ts.isPrefixUnaryExpression(node)) {
        const inner = foldStaticNumber(node.operand, unwrap, resolveIdentifier);
        return inner === undefined
            ? undefined
            : foldNumericUnary(node.operator, inner);
    }
    if (ts.isBinaryExpression(node)) {
        const left = foldStaticNumber(node.left, unwrap, resolveIdentifier);
        if (left === undefined) return undefined;
        const right = foldStaticNumber(node.right, unwrap, resolveIdentifier);
        return right === undefined
            ? undefined
            : foldNumericBinary(node.operatorToken.kind, left, right);
    }
    if (ts.isIdentifier(node)) return resolveIdentifier(node);
    return undefined;
}

/**
 * Find the first control-flow statement inside `root` that would exit an
 * enclosing `try`/`finally` statement: `return`, labeled statements, unlabeled
 * `break` outside any inner loop/switch, or unlabeled `continue` outside any
 * inner loop. Nested function bodies are not traversed.
 */
export function findDisallowedFinallyExit(root: ts.Node): ts.Node | undefined {
    const visit = (
        node: ts.Node,
        loops: number,
        switches: number,
    ): ts.Node | undefined => {
        if (ts.isFunctionLike(node)) return undefined;
        if (
            ts.isReturnStatement(node) ||
            ts.isLabeledStatement(node) ||
            (ts.isBreakStatement(node) &&
                (node.label !== undefined || loops + switches === 0)) ||
            (ts.isContinueStatement(node) &&
                (node.label !== undefined || loops === 0))
        ) {
            return node;
        }
        const loop =
            ts.isForStatement(node) ||
            ts.isForOfStatement(node) ||
            ts.isForInStatement(node) ||
            ts.isWhileStatement(node) ||
            ts.isDoStatement(node);
        const nextLoops = loops + Number(loop);
        const nextSwitches = switches + Number(ts.isSwitchStatement(node));
        let found: ts.Node | undefined;
        ts.forEachChild(node, (child) => {
            if (!found) found = visit(child, nextLoops, nextSwitches);
        });
        return found;
    };
    return visit(root, 0, 0);
}

/** Unwrap a switch clause written as a single `{ ... }` block into its statements. */
export function flattenSwitchClause(
    clause: ts.CaseOrDefaultClause,
): readonly ts.Statement[] {
    const [only] = clause.statements;
    return clause.statements.length === 1 && only && ts.isBlock(only)
        ? only.statements
        : clause.statements;
}

/** Return a copy of `statements` without its closing `break;` if present. */
export function stripTrailingBreak(
    statements: readonly ts.Statement[],
): ts.Statement[] {
    const copy = [...statements];
    const last = copy[copy.length - 1];
    if (last && ts.isBreakStatement(last)) copy.pop();
    return copy;
}
