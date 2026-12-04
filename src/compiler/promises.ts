import ts from "typescript";
import { unwrapExpression } from "./syntax.js";
import {
    libraryGlobal,
    libraryName,
    namedMember,
    type NamedMember,
} from "./symbols.js";

/** A static of the library's Promise a call names. */
type PromiseStatic =
    "all" | "allSettled" | "any" | "race" | "reject" | "resolve";

const PROMISE_STATICS: ReadonlyMap<string, PromiseStatic> = new Map(
    (["all", "allSettled", "any", "race", "reject", "resolve"] as const).map(
        (name) => [name, name],
    ),
);

/** `Promise.all(...)` and its siblings, the callee resolved as the library global. */
export function promiseStatic(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): PromiseStatic | undefined {
    const callee = namedMember(checker, unwrapExpression(call.expression));
    return callee && libraryGlobal(checker, callee.expression) === "Promise"
        ? PROMISE_STATICS.get(callee.name)
        : undefined;
}

/** A reaction method of the library's Promise. */
export type PromiseReaction = "then" | "catch" | "finally";

/** Whether `name` is a reaction method: the members a promise has. */
function isPromiseReaction(name: string): name is PromiseReaction {
    return name === "then" || name === "catch" || name === "finally";
}

/**
 * The reaction member a callee names on a library Promise (`p.then`), or
 * undefined: a user class's own `then` is an ordinary method.
 */
export function promiseReactionOf(
    callee: ts.Node,
    checker: ts.TypeChecker,
): (NamedMember & { readonly reaction: PromiseReaction }) | undefined {
    const access = namedMember(checker, callee);
    if (!access) return undefined;
    const name = access.name;
    return isPromiseReaction(name) &&
        libraryName(checker.getTypeAtLocation(access.expression)) === "Promise"
        ? { ...access, reaction: name }
        : undefined;
}






/**
 * A call's promise, rejected instead with `refused` (a native
 * `std::optional<bbl::js::Error>`) when that holds an error; `otherwise`
 * runs only when it does not.
 */
export function rejectedWhenRefused(
    refused: string | undefined,
    cppType: string,
    otherwise: string,
): string {
    return refused
        ? `(${refused} ? bbl::js::Promise<${cppType}>::rejected(*${refused}) : ${otherwise})`
        : otherwise;
}
