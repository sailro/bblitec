import test from "node:test";
import assert from "node:assert/strict";
import {
    classifyEqualityOperator,
    matchTypeofComparison,
    jsTypeofValue,
    isPrimitiveLiteral,
    foldConstantBinary,
    foldStaticNumber,
    findDisallowedFinallyExit,
    flattenSwitchClause,
    stripTrailingBreak,
} from "../src/lowering/pinned-constant-eval.js";
import ts from "typescript";

test("operators classify, constants fold and control flow is checked", () => {
    assert.deepEqual(
        classifyEqualityOperator(ts.SyntaxKind.EqualsEqualsEqualsToken),
        { equal: true, loose: false },
    );
    assert.deepEqual(
        classifyEqualityOperator(ts.SyntaxKind.ExclamationEqualsToken),
        { equal: false, loose: true },
    );
    assert.equal(classifyEqualityOperator(ts.SyntaxKind.PlusToken), undefined);

    const unwrap = (expression: ts.Expression): ts.Expression =>
        ts.isParenthesizedExpression(expression)
            ? unwrap(expression.expression)
            : expression;

    const parseExpr = (code: string): ts.Expression => {
        const sf = ts.createSourceFile(
            "expr.ts",
            `(${code});`,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        const stmt = sf.statements[0]!;
        assert.ok(ts.isExpressionStatement(stmt));
        return (stmt.expression as ts.ParenthesizedExpression).expression;
    };

    const typeofCmp = matchTypeofComparison(
        parseExpr('typeof x !== "number"') as ts.BinaryExpression,
        unwrap,
    );
    assert.ok(typeofCmp);
    assert.ok(ts.isStringLiteral(typeofCmp.expected));
    assert.equal(typeofCmp.expected.text, "number");
    assert.deepEqual(typeofCmp.equality, { equal: false, loose: false });
    assert.equal(jsTypeofValue(42), "number");
    assert.equal(jsTypeofValue(null), "object");
    assert.equal(jsTypeofValue(undefined), "undefined");

    assert.equal(isPrimitiveLiteral(parseExpr("42")), true);
    assert.equal(isPrimitiveLiteral(parseExpr("foo")), false);

    assert.equal(foldConstantBinary(ts.SyntaxKind.PlusToken, 2, 3), 5);
    assert.equal(foldConstantBinary(ts.SyntaxKind.PlusToken, "a", 1), "a1");
    assert.equal(foldConstantBinary(ts.SyntaxKind.LessThanToken, 1, 2), true);
    assert.equal(
        foldStaticNumber(parseExpr("-(2 + 3) * 4"), unwrap, () => undefined),
        -20,
    );

    const parseBlock = (code: string): ts.Block => {
        const sf = ts.createSourceFile(
            "block.ts",
            code,
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
        );
        const stmt = sf.statements[0]!;
        assert.ok(ts.isBlock(stmt));
        return stmt;
    };
    // Break inside a nested loop is allowed in a finally block; bare return is disallowed.
    assert.equal(
        findDisallowedFinallyExit(parseBlock("{ while (x) { break; } }")),
        undefined,
    );
    assert.ok(findDisallowedFinallyExit(parseBlock("{ if (x) return 1; }")));

    const switchSf = ts.createSourceFile(
        "sw.ts",
        "switch (x) { case 1: { a(); break; } }",
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
    const clause = (switchSf.statements[0] as ts.SwitchStatement).caseBlock
        .clauses[0]!;
    const flat = flattenSwitchClause(clause);
    assert.equal(flat.length, 2);
    const stripped = stripTrailingBreak(flat);
    assert.equal(stripped.length, 1);
});
