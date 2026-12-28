import ts from "typescript";
import { typeCanCarryReference } from "./type-facts.js";
import { readOnlyDataMethods } from "./receiver-methods.js";
import { isReadOnlyRegExpCall } from "./regexp-call-effects.js";
import {
    callWritesReceiver,
    libraryWrittenArgument,
} from "./parameter-effects.js";
import { resolvedSymbol, namedMember, type MemberReader } from "./symbols.js";
import {
    mutatingCallTarget,
    writeSites,
    functionOfDeclaration,
    type SupportedFunction,
} from "./syntax.js";

type Fail = (node: ts.Node, message: string) => never;

/**
 * The three shapes that write through a target this walk is tracking: an
 * assignment, an increment, and a method call that mutates.
 *
 * `parameterIsReadOnly` and `returnedValueCanMove` ask different questions of
 * the root — "is it this parameter" and "does it outlive the call" — but they
 * recognize a write the same way, so a family added here has to reach one
 * place rather than several.
 *
 * `mutatesVia` decides which method calls write their receiver; a `typed`
 * walk defaults to {@link callWritesReceiver} and skips primitive targets,
 * an untyped one counts every method not known to only read.
 *
 * `isTarget` learns whether the target is assigned or is a mutated
 * receiver: assigning a bare name rebinds it, which a caller tracking the
 * object rather than the name does not count.
 */
function writesThroughRoot(
    node: ts.Node,
    isTarget: (
        expression: ts.Expression,
        via: "assignment" | "receiver",
    ) => boolean,
    options: TrackedWriteOptions,
): boolean {
    const { mutatesVia, sourceFiles } = options;
    const checker = options.typed ? options.checker : undefined;
    const member: MemberReader = (callee) =>
        namedMember(options.checker, callee);
    const writes = writeSites(node);
    if (writes.length > 0)
        return writes.some(({ target }) => isTarget(target, "assignment"));
    if (
        checker &&
        sourceFiles &&
        isReadOnlyRegExpCall(checker, node, sourceFiles)
    )
        return false;
    const writesReceiver =
        mutatesVia ??
        (checker
            ? (
                  method: string,
                  receiver: ts.Expression,
                  call: ts.CallExpression,
              ) => callWritesReceiver(checker, method, receiver, call)
            : (method: string) => !readOnlyDataMethods.has(method));
    const target = mutatingCallTarget(
        node,
        member,
        // Only a tracked receiver asks whether the method writes it.
        (method, receiver, call) =>
            isTarget(receiver, "receiver") &&
            writesReceiver(method, receiver, call),
        checker && ((call) => libraryWrittenArgument(checker, call)),
    );
    // Calling a method on a primitive field cannot write through its owner.
    // Argument and callback effects remain the enclosing analysis's concern.
    return (
        target !== undefined &&
        (!checker ||
            typeCanCarryReference(checker.getTypeAtLocation(target))) &&
        isTarget(target, "receiver")
    );
}

/** What a write walk reads beside its node and target test. */
export interface TrackedWriteOptions {
    /** Reads each call's member. */
    readonly checker: ts.TypeChecker;
    /** Receiver writes and targets by type (otherwise by method name). */
    readonly typed?: boolean;
    readonly mutatesVia?: (
        method: string,
        receiver: ts.Expression,
        call: ts.CallExpression,
    ) => boolean;
    /** Where a RegExp's `lastIndex` may be read (a typed walk's read-only RegExp calls). */
    readonly sourceFiles?: readonly ts.SourceFile[];
}

/** `writesThroughRoot`, for a caller outside this module. */
export const writesThroughTrackedRoot = writesThroughRoot;

/**
 * Resolves an identifier to a reachable local function declaration and
 * validates the shared structural constraints (no generators, generics, or
 * rest parameters). Both the inline lowerer and the native data-function
 * lowerer resolve through this helper.
 */
export function resolveFunctionDeclaration(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
    fail: Fail,
): SupportedFunction | undefined {
    // A record property written in shorthand (`{ sync }`) resolves at
    // its own identifier to the literal's property symbol, so the
    // shorthand's value symbol is what names the function it refers to.
    const target = resolvedSymbol(checker, identifier);
    if (!target) {
        return undefined;
    }
    let declaration: SupportedFunction | undefined;
    for (const candidate of target.declarations ?? []) {
        declaration = functionOfDeclaration(candidate);
        if (declaration) break;
    }
    if (!declaration) {
        return undefined;
    }
    for (const parameter of declaration.parameters) {
        if (
            !ts.isIdentifier(parameter.name) &&
            !ts.isArrayBindingPattern(parameter.name) &&
            !ts.isObjectBindingPattern(parameter.name)
        ) {
            fail(
                parameter,
                "User-function parameters must be identifiers or binding patterns.",
            );
        }
        if (
            parameter.dotDotDotToken &&
            (ts.isObjectBindingPattern(parameter.name) ||
                parameter !==
                    declaration.parameters[declaration.parameters.length - 1])
        ) {
            fail(
                parameter,
                "A rest parameter is the last parameter and an identifier or array pattern.",
            );
        }
    }
    return declaration;
}

/**
 * Resolve only a function this lowerer could call directly, without turning a
 * speculative probe into the diagnostic site.
 *
 * Some local calls are consumed by an earlier source-shape lowerer (compressed
 * JSON is one); those declarations may deliberately use language outside the
 * generic user-function surface.  Recursive-group discovery needs to ignore
 * them and let the real call dispatch decide, while an actually reached
 * unsupported call still fails through `resolveFunctionDeclaration` itself.
 * The generation-time Canvas2D probe asks the same question — "is this a
 * declaration the lowerers could accept?" — so it resolves through here too.
 * The strict form's fail contract stays `never`; this wrapper is the one
 * probe shape, converting the refusal into an undefined result.
 */
export function tryResolveFunctionDeclaration(
    checker: ts.TypeChecker,
    identifier: ts.Identifier,
): SupportedFunction | undefined {
    const unsupported = {};
    try {
        return resolveFunctionDeclaration(checker, identifier, () => {
            // eslint-disable-next-line @typescript-eslint/only-throw-error -- Private identity sentinel for this speculative probe, not an emitted error.
            throw unsupported;
        });
    } catch (error) {
        if (error === unsupported) return undefined;
        throw error;
    }
}
