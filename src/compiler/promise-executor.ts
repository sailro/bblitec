import ts from "typescript";
import { argumentAt } from "./syntax.js";
import type { LibraryGlobal } from "./symbols.js";

/** The default-library Promise constructor with one named arrow-executor parameter. */
export function promiseExecutor(
    expression: ts.Expression,
    libraryGlobal: LibraryGlobal,
): { executor: ts.ArrowFunction; resolve: ts.Identifier } | undefined {
    if (
        !ts.isNewExpression(expression) ||
        libraryGlobal(expression.expression) !== "Promise" ||
        expression.arguments?.length !== 1
    )
        return undefined;
    const executor = argumentAt(expression, 0);
    if (
        !ts.isArrowFunction(executor) ||
        executor.parameters.length !== 1 ||
        !ts.isIdentifier(executor.parameters[0]!.name)
    )
        return undefined;
    return { executor, resolve: executor.parameters[0]!.name };
}

/**
 * `new Promise<void>((r) => requestAnimationFrame(() => r()))`, `expression`
 * unwrapped: the single-frame yield a pinned scene uses to let one more
 * frame draw. Matched structurally, never by counting `new Promise`: a
 * multi-frame wait or one that resolves on another condition is not it.
 * How both pipelines lower it: `BrowserErasure.isFrameYield`.
 */
export function isFrameYield(
    expression: ts.Expression,
    libraryGlobal: LibraryGlobal,
    unwrap: (expression: ts.Expression) => ts.Expression,
): boolean {
    const head = promiseExecutor(unwrap(expression), libraryGlobal);
    if (!head) return false;
    const raf = unwrap(head.executor.body as ts.Expression);
    if (
        !ts.isCallExpression(raf) ||
        libraryGlobal(raf.expression) !== "requestAnimationFrame" ||
        raf.arguments.length !== 1
    )
        return false;
    const callback = argumentAt(raf, 0);
    if (!ts.isArrowFunction(callback) || callback.parameters.length !== 0)
        return false;
    const resolveCall = unwrap(callback.body as ts.Expression);
    return (
        ts.isCallExpression(resolveCall) &&
        ts.isIdentifier(resolveCall.expression) &&
        resolveCall.expression.text === head.resolve.text &&
        resolveCall.arguments.length === 0
    );
}
