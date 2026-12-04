import ts from "typescript";
import { outermostWrapper, unwrapExpression } from "./syntax.js";
import {
    libraryGlobal,
    libraryName,
    namedMember,
    type NamedMember,
} from "./symbols.js";
import { presentMembers } from "./type-facts.js";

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
 * The reaction member an optional chain names on a value typed a library
 * Promise or absent (`p?.then` with `p: Promise<T> | null`), or undefined.
 */
export function optionalPromiseReactionOf(
    callee: ts.Node,
    checker: ts.TypeChecker,
): (NamedMember & { readonly reaction: PromiseReaction }) | undefined {
    const access = namedMember(checker, callee);
    if (
        !access ||
        !(
            ts.isPropertyAccessExpression(access.access) ||
            ts.isElementAccessExpression(access.access)
        ) ||
        !access.access.questionDotToken
    )
        return undefined;
    const name = access.name;
    const present = presentMembers(
        checker.getTypeAtLocation(access.expression),
    );
    return isPromiseReaction(name) &&
        present.length > 0 &&
        present.every((member) => libraryName(member) === "Promise")
        ? { ...access, reaction: name }
        : undefined;
}

function unwrappedResultUse(expression: ts.Expression): ts.Node {
    return outermostWrapper(expression, { await: true });
}

/**
 * Whether the awaited call's result is consumed. A discarded `Promise.all`
 * keeps emitting its elements as bare statements; a declaration, assignment,
 * return, or argument keeps the eagerly settled tuple/vector value.
 */
export function isPromiseResultUsed(call: ts.CallExpression): boolean {
    const node = unwrappedResultUse(call);
    return !(
        ts.isExpressionStatement(node.parent) ||
        ts.isVoidExpression(node.parent)
    );
}

/**
 * Whether a promise of `type` only rejects: it settles `never`, the bottom
 * type, so it joins any settlement type.
 */
export function settlesNever(
    checker: ts.TypeChecker,
    type: ts.Type | undefined,
): boolean {
    const awaited = type && checker.getAwaitedType(type);
    return ((awaited?.flags ?? 0) & ts.TypeFlags.Never) !== 0;
}

/** A promise that only rejects, viewed as a promise settling `cppType`. */
export function rejectionOnlyPromiseCpp(cpp: string, cppType: string): string {
    return `bbl::js::Promise<${cppType}>::view(${cpp}, [](const auto&) -> ${cppType} { throw std::logic_error("A Promise<never> fulfilled."); })`;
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
