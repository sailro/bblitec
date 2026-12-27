/**
 * `response.json()`, run as the text it reads and the `JSON.parse` of it:
 * storage then holds the document as it holds any the program parses.
 */
import type ts from "typescript";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import { unview } from "./model.js";
import type { IrExpression, IrProgram } from "./model.js";
import { rewriteFunction, rewriter } from "./walk.js";

export function parseResponses(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const created = new CreatedFunctions(program);
    /** `response.text()` of a call of `response.json()`; undefined for another expression. */
    const textOf = (at: IrExpression): IrExpression | undefined => {
        if (
            at.kind !== "call" ||
            at.optional ||
            at.callee.kind !== "intrinsic" ||
            at.callee.name !== "Body.prototype.json" ||
            at.callee.optional ||
            !at.callee.receiver ||
            at.arguments.length > 0
        )
            return undefined;
        const { receiver } = at.callee;
        const text = checker.getPropertyOfType(receiver.type, "text");
        const [signature] = text
            ? checker.getTypeOfSymbol(text).getCallSignatures()
            : [];
        return (
            signature && {
                ...at,
                type: signature.getReturnType(),
                callee: {
                    ...at.callee,
                    name: "Body.prototype.text",
                    receiver: rewrite(receiver),
                },
            }
        );
    };
    const parse = (at: IrExpression, text: IrExpression): IrExpression => ({
        node: at.node,
        type: checker.getAnyType(),
        kind: "call",
        callee: { kind: "intrinsic", name: "JSON.parse", optional: false },
        arguments: [{ value: text, spread: false }],
        optional: false,
    });
    /** `(text) => JSON.parse(text)`. */
    const parser = (at: IrExpression): IrExpression => {
        const fn = created.create("parsed", at.node, checker.getAnyType());
        const text = readLocal(
            at.node,
            created.parameter(fn, "text", checker.getStringType()),
        );
        fn.body.statements.push({ kind: "return", value: parse(at, text) });
        return { node: at.node, type: at.type, kind: "closure", function: fn };
    };
    const replace = (at: IrExpression): IrExpression | undefined => {
        if (at.kind === "await") {
            const awaited = unview(at.value);
            const text = textOf(awaited);
            return (
                text &&
                parse(awaited, {
                    node: at.node,
                    type: checker.getStringType(),
                    kind: "await",
                    value: text,
                })
            );
        }
        const text = textOf(at);
        return (
            text && {
                node: at.node,
                type: at.type,
                kind: "call",
                callee: {
                    kind: "intrinsic",
                    name: "Promise.prototype.then",
                    receiver: text,
                    optional: false,
                },
                arguments: [{ value: parser(at), spread: false }],
                optional: false,
            }
        );
    };
    const { expression: rewrite } = rewriter(replace);
    for (const fn of program.functions) rewriteFunction(fn, replace);
    created.add();
}
