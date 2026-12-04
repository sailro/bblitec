// ECMAScript Symbol values (`bbl::js::Symbol`): `Symbol(description)`
// creates a unique identity, `Symbol.for`/`Symbol.keyFor` use the realm's
// registry, and a symbol answers `description` and `toString()`.
import ts from "typescript";
import type { DataLowerer } from "./data-lowering.js";
import type { Value } from "./types.js";

const optionalString = {
    kind: "optional",
    undefinedOnly: true,
    inner: { kind: "string" },
} as const;

/** `symbol.description`. */
export function symbolProperty(
    lowerer: DataLowerer,
    owner: Value,
    property: string,
): Value | undefined {
    return property === "description"
        ? lowerer.leafValue(`(${owner.cpp}).description()`, optionalString)
        : undefined;
}

/** `symbol.toString()` and `symbol.valueOf()`. */
export function compileSymbolMethod(
    lowerer: DataLowerer,
    call: ts.CallExpression,
    owner: Value,
    method: string,
): Value {
    if (call.arguments.length > 0)
        return lowerer.context.fail(
            call,
            `Symbol ${method} takes no arguments.`,
        );
    if (method === "toString")
        return lowerer.leafValue(`(${owner.cpp}).to_string()`, {
            kind: "string",
        });
    if (method === "valueOf") return owner;
    return lowerer.context.fail(
        call.expression,
        `Symbol method '${method}' has no native implementation.`,
    );
}
