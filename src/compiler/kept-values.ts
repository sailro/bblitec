import ts from "typescript";
import {
    ARGUMENT_HOLDING_METHODS,
    LIBRARY_CALL_FACTS,
} from "./library-call-facts.js";
import { mutatingArrayMethods } from "./receiver-methods.js";
import {
    libraryCallName,
    libraryGlobal,
    libraryName,
    namedMember,
} from "./symbols.js";
import { unwrapExpression, valueUse, type ValueUse } from "./syntax.js";
import {
    arrayShape,
    typeCanCarryReference,
    unionMembers,
} from "./type-facts.js";
import { TYPED_ARRAY_KINDS } from "./data-types/typed-arrays.js";

/**
 * Whether a call's result can share identity with its callee's receiver
 * (`receiver.method(...)`). A library array whose elements carry no
 * reference hands out only itself, which only its mutating methods return;
 * any other receiver may return itself or a member.
 */
function callResultCanHoldReceiver(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): boolean {
    const callee = namedMember(checker, unwrapExpression(call.expression));
    if (!callee) return true;
    const shape = arrayShape(
        checker,
        checker.getTypeAtLocation(callee.expression),
    );
    return (
        shape === undefined ||
        typeCanCarryReference(shape.element) ||
        mutatingArrayMethods.has(callee.name)
    );
}

/**
 * Where a value ends up: {@link valueUse} followed through the results that
 * can be or hold it (a call that can return its receiver) and through
 * reads out of a literal holding it.
 */
export function valueDestination(
    checker: ts.TypeChecker,
    value: ts.Expression,
): ValueUse {
    let use = valueUse(value);
    let held = use.held;
    for (;;) {
        let next: ts.Expression | undefined;
        if (use.kind === "member") {
            const call = use.access.parent;
            if (ts.isCallExpression(call) && call.expression === use.access) {
                if (callResultCanHoldReceiver(checker, call)) {
                    next = call;
                    held = true;
                }
            } else if (held) next = use.access;
        }
        if (!next || !typeCanCarryReference(checker.getTypeAtLocation(next)))
            return use;
        use = valueUse(next);
        held ||= use.held;
    }
}

/** Typed-array and view constructors: a view of a buffer, a copy of anything else. */
const BINARY_VIEWS: ReadonlySet<string> = new Set([
    ...TYPED_ARRAY_KINDS.keys(),
    "DataView",
]);

/**
 * Which of its arguments a default-library call's result may be, or hold:
 * the one table every reader shares. A view holds the buffer it is over and
 * copies values; a library object's method holds an argument only when it
 * stores it (`set`, `concat`); a static or global holds one unless it only
 * computes (`Object.keys`, `JSON.stringify`, `Math`), so one the table
 * does not name may.
 */
function libraryHeldArguments(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
): "any" | "none" | "buffers" {
    const name = libraryCallName(checker, call);
    if (name === undefined) return "any";
    if (BINARY_VIEWS.has(name) || BINARY_VIEWS.has(name.split(".")[0]!))
        return "buffers";
    const callee = namedMember(checker, unwrapExpression(call.expression));
    // A method of a library object: only the storing ones hand it back.
    if (callee && libraryGlobal(checker, callee.expression) === undefined)
        return ARGUMENT_HOLDING_METHODS.has(callee.name) ? "any" : "none";
    return LIBRARY_CALL_FACTS.get(name)?.result === "computed" ||
        name.startsWith("Math.")
        ? "none"
        : "any";
}

/** Whether an argument a view is created over may be a buffer it shares. */
function mayBeBuffer(
    checker: ts.TypeChecker,
    argument: ts.Expression | undefined,
): boolean {
    const type =
        argument &&
        checker.getNonNullableType(checker.getTypeAtLocation(argument));
    return (
        type === undefined ||
        (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0 ||
        unionMembers(type).some((member) => {
            const name = libraryName(member);
            return name === "ArrayBuffer" || name === "SharedArrayBuffer";
        })
    );
}

/**
 * Whether a default-library call's result may be, or hold, the object it is
 * handed at `index` ({@link libraryHeldArguments}).
 */
export function libraryResultMayHold(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    index: number,
): boolean {
    const held = libraryHeldArguments(checker, call);
    return held === "buffers"
        ? mayBeBuffer(checker, call.arguments?.[index])
        : held === "any";
}
