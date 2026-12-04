import {
    someAnalysisNode,
} from "./analysis-walk.js";
import { EmissionSet } from "./emission-transaction.js";
import ts from "typescript";
import { typeCanCarryReference } from "./type-facts.js";
import { type DataType } from "./data-types.js";
import { readOnlyDataMethods } from "./receiver-methods.js";
import { isReadOnlyRegExpCall } from "./regexp-call-effects.js";
import { callWritesReceiver, libraryWrittenArgument } from "./parameter-effects.js";
import { resolvedSymbol, calledFunction, namedMember, type MemberReader } from "./symbols.js";
import {
    mutatingCallTarget,
    rootIdentifier,
    writeSites,
    bindingNameIdentifiers,
    functionOfDeclaration,
    type SupportedFunction,
    jumpBinding,
} from "./syntax.js";
import { finalReturn } from "./loop-control.js";

export interface CallbackInvocationOptions {
    coroutine?: true;
    frameDriven?: true;
    /** The arguments have no native storage: the body runs inline, never shared. */
    inline?: true;
    generator?: DataType<"iterator">;
    /** A concrete collection sink can retain its mapper's declared result model. */
    resultType?: DataType;
}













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


/** The name of the function declaration a `return` leaves, if it has one. */
function returningFunctionName(
    statement: ts.ReturnStatement,
): ts.Identifier | undefined {
    const owner = jumpBinding(statement);
    return owner && ts.isFunctionDeclaration(owner) ? owner.name : undefined;
}


/** A name one node binds to what an expression yields. */
export interface AliasSite {
    readonly name: ts.Identifier;
    readonly source: ts.Expression;
    /**
     * What the name holds: the source's value (a declaration or an
     * assignment), a member of it (a destructured leaf, an assigned pattern
     * or loop target), an element it iterates (a declared loop name), or what
     * a named function's `return` yields (its calls hold it).
     */
    readonly holds: "value" | "member" | "element" | "returned";
}

const NO_ALIAS_SITES: readonly AliasSite[] = [];

/** The names `node` binds to values: every alias an identity can gain there. */
export function aliasSites(node: ts.Node): readonly AliasSite[] {
    if (
        !ts.isReturnStatement(node) &&
        !ts.isVariableDeclaration(node) &&
        !ts.isForOfStatement(node) &&
        writeSites(node).length === 0
    )
        return NO_ALIAS_SITES;
    const sites: AliasSite[] = [];
    if (ts.isReturnStatement(node) && node.expression) {
        const owner = returningFunctionName(node);
        if (owner)
            sites.push({
                name: owner,
                source: node.expression,
                holds: "returned",
            });
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
        if (ts.isIdentifier(node.name))
            sites.push({
                name: node.name,
                source: node.initializer,
                holds: "value",
            });
        else
            for (const leaf of bindingNameIdentifiers(node.name))
                sites.push({
                    name: leaf,
                    source: node.initializer,
                    holds: "member",
                });
    }
    // `for (const v of source)` binds a member of the source.
    if (
        ts.isForOfStatement(node) &&
        ts.isVariableDeclarationList(node.initializer)
    )
        for (const declaration of node.initializer.declarations)
            for (const leaf of bindingNameIdentifiers(declaration.name))
                sites.push({
                    name: leaf,
                    source: node.expression,
                    holds: "element",
                });
    for (const { target, stored, from } of writeSites(node)) {
        if (!ts.isIdentifier(target)) continue;
        if (stored)
            sites.push({ name: target, source: stored, holds: "value" });
        // A pattern leaf takes a member of what the assignment reads.
        else if (from)
            sites.push({ name: target, source: from, holds: "member" });
    }
    return sites;
}















/**
 * The expression a supported function's own final `return` yields, if any.
 *
 * The one definition of "what this function returns": `irFor` reads it for the
 * IR's `returnExpression` and the snapshot predicate reads it for the value it
 * has to protect, so the two cannot drift apart.
 */
function finalReturnExpression(
    declaration: SupportedFunction,
): ts.Expression | undefined {
    const body = declaration.body;
    if (!body) return undefined;
    return ts.isBlock(body) ? finalReturn(body)?.expression : body;
}

/**
 * Conservatively determines whether an inlined call's returned value can be
 * moved by a later call in the same expression.
 *
 * The inline lowerer splices a call's returned expression at its use site while
 * emitting the body's statements where the call was, so the two are separated:
 * `set(next(), next(), next())` emits three counter advances and then reads the
 * counter three times, and every component takes the LAST state. Two conditions
 * have to hold together for that, and both are checked here, because either one
 * alone covers most reached functions:
 *
 * - the returned expression READS state that outlives one call — a binding the
 *   module declares above the function (what a returned closure keeps), or one
 *   of its own parameters, which passes by native reference; and
 * - the body WRITES such a binding.
 *
 * A return over the function's own locals is already snapshotted, because the
 * inline frame gives each call its own native storage for them. That is the
 * difference between the two PRNGs the corpus carries: mulberry32 returns an
 * expression over its own `t`, while scene 179's `seededRandom` returns one
 * over the captured `s`, and only the second needs the temporary.
 *
 * The read half is checked first: it walks one expression where the write half
 * walks the whole body and every callee's body, and it answers false often
 * enough to skip a fifth of those walks on doom and two thirds on racer.
 */
function returnedValueCanMove(
    checker: ts.TypeChecker,
    declaration: SupportedFunction,
    active: Set<SupportedFunction> = new EmissionSet<SupportedFunction>(),
): boolean {
    const body = declaration.body;
    const returnExpression = finalReturnExpression(declaration);
    if (!body || !returnExpression) return false;
    if (active.has(declaration)) return false;
    // State that outlives one inline frame. A name from outside the module --
    // `Math`, an imported intrinsic -- is not state this compiler can move at
    // all, which is what keeps `Math.hypot(x, y)` from reading as a write.
    const ownFile = declaration.getSourceFile();
    const namesSharedBinding = (identifier: ts.Identifier): boolean => {
        const declarations = resolvedSymbol(checker, identifier)?.declarations;
        if (!declarations || declarations.length === 0) return false;
        return declarations.some(
            (node) =>
                (ts.isVariableDeclaration(node) ||
                    ts.isBindingElement(node) ||
                    ts.isParameter(node)) &&
                node.getSourceFile() === ownFile &&
                ts.findAncestor(node, (n) => n === body) === undefined,
        );
    };
    if (!readsSharedBinding(returnExpression, namesSharedBinding)) {
        return false;
    }
    active.add(declaration);
    try {
        return writesSharedBinding(
            checker,
            body,
            (expression) => {
                const root = rootIdentifier(expression);
                // A computed target this walk cannot resolve is assumed shared.
                return !root || namesSharedBinding(root);
            },
            active,
        );
    } finally {
        active.delete(declaration);
    }
}

/** Whether an expression reads a binding `namesShared` recognizes. */
function readsSharedBinding(
    expression: ts.Expression,
    namesShared: (identifier: ts.Identifier) => boolean,
): boolean {
    return someAnalysisNode(
        expression,
        (node) => ts.isIdentifier(node) && namesShared(node),
        { names: "references" },
    );
}

/** Whether a function body writes through a root `isShared` recognizes. */
function writesSharedBinding(
    checker: ts.TypeChecker,
    body: ts.Node,
    isShared: (expression: ts.Expression) => boolean,
    active: Set<SupportedFunction>,
): boolean {
    const writes = someAnalysisNode(body, (node) => {
        if (writesThroughRoot(node, isShared, { checker, typed: true })) {
            return true;
        }
        if (ts.isCallExpression(node)) {
            const called = calledFunction(checker, node);
            if (called && returnedValueCanMove(checker, called, active)) {
                return true;
            }
        }
        return false;
    });

    return writes;
}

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

















