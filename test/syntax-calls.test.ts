import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
import { createCompilerProgram } from "../src/compiler/program.js";
import {
    parameterForArgument,
    positionalParameter,
} from "../src/compiler/syntax.js";

function program(source: string): {
    fn: ts.FunctionDeclaration;
    calls: ts.CallExpression[];
} {
    const { sourceFile } = createCompilerProgram(source, "input.ts");
    const fn = sourceFile.statements.find(ts.isFunctionDeclaration)!;
    const calls = sourceFile.statements.flatMap((statement) =>
        ts.isExpressionStatement(statement) &&
        ts.isCallExpression(statement.expression)
            ? [statement.expression]
            : [],
    );
    return { fn, calls };
}

test("arguments bind parameters as JavaScript does", () => {
    const { fn, calls } = program(`
        function f(a: number, b = 2, ...rest: number[]): void {}
        declare const pre: [number];
        f(1);
        f(1, undefined, 3, 4);
        f(...pre, 5);
    `);
    assert.equal(parameterForArgument(calls[2]!, fn, 1), "unknown");
    const rest = parameterForArgument(calls[1]!, fn, 3);
    assert.ok(rest !== "unknown" && rest?.rest);
    assert.equal(positionalParameter(calls[1]!, fn, 3), undefined);
    assert.equal(positionalParameter(calls[1]!, fn, 1)?.name.getText(), "b");
});
