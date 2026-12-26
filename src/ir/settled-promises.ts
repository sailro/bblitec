/**
 * `new Promise(executor)`, run as the steps it stands for: a pending promise
 * made, the executor called with two functions of the program that settle
 * it, and what the executor throws rejecting it. Storage then follows the
 * functions the executor keeps (`waiters.push(resolve)`) and what they are
 * given as it does any of the program's.
 */
import type ts from "typescript";
import { CreatedFunctions, readLocal } from "./created-functions.js";
import type {
    IrExpression,
    IrFunction,
    IrLocal,
    IrProgram,
    IrStatement,
} from "./model.js";
import { askedTypeAt } from "./storage-types.js";
import { rewriteFunction, rewriter } from "./walk.js";

export function spellPromises(
    program: IrProgram,
    checker: ts.TypeChecker,
): void {
    const created = new CreatedFunctions(program);
    const operation = (
        node: ts.Node,
        name: string,
        type: ts.Type,
        values: readonly IrExpression[],
    ): IrExpression => ({
        node,
        type,
        kind: "call",
        callee: { kind: "intrinsic", name, optional: false },
        arguments: values.map((value) => ({ value, spread: false })),
        optional: false,
    });
    /** `(value) => operation(promise, value)`, as the executor's parameter of `type` takes it. */
    const settler = (
        node: ts.Node,
        name: string,
        promise: IrLocal,
        type: ts.Type,
    ): IrExpression | undefined => {
        const [signature] = type.getCallSignatures();
        const [value] = signature?.parameters ?? [];
        if (!value) return undefined;
        const fn = created.create("settle", node, checker.getVoidType());
        const given = created.parameter(
            fn,
            "value",
            checker.getTypeOfSymbol(value),
        );
        fn.captures.push(promise);
        promise.captured = true;
        fn.body.statements.push({
            kind: "expression",
            value: operation(node, name, checker.getVoidType(), [
                readLocal(node, promise),
                readLocal(node, given),
            ]),
        });
        return { node, type, kind: "closure", function: fn };
    };
    /** `(executor) => { const promise = pending; try { executor(...) } catch (error) { refuse } return promise; }`. */
    const maker = (
        node: ts.Node,
        type: ts.Type,
        executorType: ts.Type,
    ): IrFunction | undefined => {
        const [signature] = executorType.getCallSignatures();
        if (!signature) return undefined;
        const fn = created.create("promised", node, type);
        const executor = created.parameter(fn, "executor", executorType);
        const promise = created.local(fn, "promise", type);
        const error = created.local(fn, "error", checker.getAnyType());
        const settlers = signature.parameters.map((each, index) =>
            settler(
                node,
                index === 0 ? "Promise.fulfill" : "Promise.refuse",
                promise,
                checker.getTypeOfSymbol(each),
            ),
        );
        if (!settlers.every((each) => each !== undefined)) return undefined;
        const run: IrStatement = {
            kind: "expression",
            value: {
                node,
                type: signature.getReturnType(),
                kind: "call",
                callee: { kind: "value", value: readLocal(node, executor) },
                arguments: settlers.map((value) => ({ value, spread: false })),
                optional: false,
            },
        };
        fn.body.statements.push(
            {
                kind: "declare",
                local: promise,
                initializer: operation(node, "Promise.pending", type, []),
            },
            {
                kind: "try",
                body: { statements: [run] },
                catchLocal: error,
                handler: {
                    statements: [
                        {
                            kind: "expression",
                            value: operation(
                                node,
                                "Promise.refuse",
                                checker.getVoidType(),
                                [
                                    readLocal(node, promise),
                                    readLocal(node, error),
                                ],
                            ),
                        },
                    ],
                },
            },
            { kind: "return", value: readLocal(node, promise) },
        );
        return fn;
    };
    const replace = (at: IrExpression): IrExpression | undefined => {
        if (at.kind !== "new-intrinsic") return undefined;
        const [executor, ...others] = at.arguments;
        if (
            at.name !== "Promise" ||
            !executor ||
            executor.spread ||
            others.length > 0
        )
            return undefined;
        const asked = askedTypeAt(
            checker,
            executor.value.node as ts.Expression,
        );
        const fn = asked && maker(at.node, at.type, asked);
        return (
            fn && {
                node: at.node,
                type: at.type,
                kind: "call",
                callee: { kind: "function", function: fn },
                arguments: [{ value: rewrite(executor.value), spread: false }],
                optional: false,
            }
        );
    };
    const { expression: rewrite } = rewriter(replace);
    for (const fn of program.functions) rewriteFunction(fn, replace);
    created.add();
}
