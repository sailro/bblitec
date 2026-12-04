import ts from "typescript";
import type { LoweringServices } from "./lowering-services.js";
import { isLibraryStatic } from "./symbols.js";
import type { Value } from "./types.js";

type PrototypeContext = Pick<
    LoweringServices,
    | "checker"
    | "compileValue"
    | "dataTypes"
    | "emitDiscardedValue"
    | "evaluationOrder"
    | "expectArgumentCount"
    | "fail"
    | "libraryGlobal"
    | "program"
    | "reachJsData"
    | "reachJson"
>;

/**
 * The constructors whose prototype a represented value can have; the
 * native identity of each is its name in lower case.
 */
const PROTOTYPES: ReadonlySet<string> = new Set([
    "Object",
    "Array",
    "String",
    "Number",
    "Boolean",
]);

/** The native spelling of an identity generation knows. */
const KNOWN = "bbl::js::Prototype::";

/** The identity a prototype read in place names at generation; undefined for a run-time one. */
export function knownPrototype(value: Value): string | undefined {
    return value.dataType?.kind === "prototype" && value.cpp.startsWith(KNOWN)
        ? value.cpp.slice(KNOWN.length)
        : undefined;
}

/** The identity `X.prototype` names, for a constructor whose prototype a value can have. */
function libraryPrototype(
    context: Pick<PrototypeContext, "libraryGlobal">,
    expression: ts.Expression,
): string | undefined {
    if (
        !ts.isPropertyAccessExpression(expression) ||
        expression.name.text !== "prototype"
    )
        return undefined;
    const owner = context.libraryGlobal(expression.expression);
    return owner !== undefined && PROTOTYPES.has(owner)
        ? owner.toLowerCase()
        : undefined;
}

/** The argument of an `Object.getPrototypeOf(value)` call; undefined for any other expression. */
export function prototypeOfArgument(
    checker: ts.TypeChecker,
    node: ts.Expression,
): ts.Expression | undefined {
    return ts.isCallExpression(node) &&
        node.arguments.length === 1 &&
        isLibraryStatic(checker, node.expression, "Object", "getPrototypeOf")
        ? node.arguments[0]
        : undefined;
}

/** Whether `node` reads a prototype in place, which its comparison can settle at generation. */
export function readsPrototype(
    context: Pick<PrototypeContext, "checker" | "libraryGlobal">,
    node: ts.Expression,
): boolean {
    return (
        prototypeOfArgument(context.checker, node) !== undefined ||
        libraryPrototype(context, node) !== undefined
    );
}
