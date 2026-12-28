// Which of a program's functions never run: a binding only they assign keeps
// its initializer.
import ts from "typescript";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { bindingRebinds } from "./binding-rebinds.js";
import {
    calledDeclaration,
    calledFunction,
    libraryStaticMember,
    namedMember,
    resolvedSymbol,
} from "./symbols.js";
import {
    functionOfDeclaration,
    referenceSite,
    unwrapExpression,
    valueConsumer,
    variableKind,
} from "./syntax.js";

interface CallGraph {
    /** Functions some call reaches, by name or through the typed member holding them. */
    readonly called: ReadonlySet<ts.Node>;
    /** Functions some code reads as a value, so calls may reach them unseen. */
    readonly escaped: ReadonlySet<ts.Node>;
}

const callGraphs = new WeakMap<ts.TypeChecker, CallGraph>();

/** A named function no code calls or reads: it never runs, so it binds nothing. */
function neverRuns(graph: CallGraph, owner: ts.SignatureDeclaration): boolean {
    return (
        (ts.isFunctionDeclaration(owner) ||
            ((ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) &&
                ts.isVariableDeclaration(owner.parent) &&
                owner.parent.initializer === owner)) &&
        !graph.called.has(owner) &&
        !graph.escaped.has(owner)
    );
}

/**
 * The typed places a function named as a value is held where calls through
 * them resolve: an object literal member's contextual member signatures
 * (through `Object.freeze`, which returns its argument), or a `const`'s
 * function type annotation (none when the `const` is unannotated: its calls
 * name the function). Undefined for any other use, an escape: a literal
 * member no typed member declares can be called through any type.
 */
function functionSlots(
    checker: ts.TypeChecker,
    node: ts.Identifier,
): readonly ts.Node[] | undefined {
    const consumer = valueConsumer(node);
    if (consumer.kind === "property") {
        if (!ts.isIdentifier(consumer.name)) return undefined;
        let holder: ts.Expression = consumer.literal;
        for (;;) {
            const held = valueConsumer(holder);
            const freeze =
                held.kind === "argument" &&
                held.index === 0 &&
                libraryStaticMember(checker, held.call.expression);
            if (
                !freeze ||
                freeze.owner !== "Object" ||
                freeze.name !== "freeze"
            )
                break;
            holder = held.call;
        }
        const signatures = (
            checker.getContextualType(holder)?.getProperty(consumer.name.text)
                ?.declarations ?? []
        ).filter(
            (signature) =>
                ts.isMethodSignature(signature) ||
                ts.isPropertySignature(signature),
        );
        return signatures.length ? signatures : undefined;
    }
    if (
        consumer.kind === "initializer" &&
        variableKind(consumer.declaration) === "const"
    ) {
        const { declaration } = consumer;
        return declaration.type && ts.isFunctionTypeNode(declaration.type)
            ? [declaration]
            : [];
    }
    return undefined;
}

/**
 * Whether a name only declares, re-exports or directly calls its function;
 * `m.f` through a namespace import is the use its access makes.
 */
function directFunctionUse(node: ts.Identifier): boolean {
    const site = referenceSite(node);
    return (
        site === undefined ||
        ts.isExportSpecifier(node.parent) ||
        (ts.isCallExpression(site.parent) && site.parent.expression === site)
    );
}

/** The members a call through a signature without a body names. */
function calledMembers(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): readonly ts.Node[] {
    const signature = calledDeclaration(checker, call);
    if (!signature) return [];
    // A property typed as a function type resolves to that type's signature;
    // the member names it, the called property's own declaration where its
    // type is named (`show: Sink`).
    const called = namedMember(checker, unwrapExpression(call.expression));
    return [
        ts.isFunctionTypeNode(signature) ? signature.parent : signature,
        ...((called && resolvedSymbol(checker, called.key)?.declarations) ??
            []),
    ];
}

function callGraph(
    checker: ts.TypeChecker,
    sourceFiles: readonly ts.SourceFile[],
): CallGraph {
    const cached = callGraphs.get(checker);
    if (cached) return cached;

    const called = new Set<ts.Node>();
    const escaped = new Set<ts.Node>();
    const held: { readonly slot: ts.Node; readonly fn: ts.Node }[] = [];
    const members = new Set<ts.Node>();
    const functionNamed = (name: ts.Identifier) => {
        const declaration = resolvedSymbol(checker, name)?.valueDeclaration;
        return declaration && functionOfDeclaration(declaration);
    };
    for (const source of sourceFiles)
        forEachAnalysisNode(
            source,
            (node) => {
                if (ts.isIdentifier(node) && !directFunctionUse(node)) {
                    const fn = functionNamed(node);
                    const slots = fn && functionSlots(checker, node);
                    if (slots)
                        for (const slot of slots) held.push({ slot, fn });
                    else if (fn) escaped.add(fn);
                }
                if (!ts.isCallExpression(node)) return;
                const fn = calledFunction(checker, node);
                if (fn) called.add(fn);
                else
                    for (const member of calledMembers(checker, node))
                        members.add(member);
                // A call through a rebindable binding typed by a function
                // type resolves to that type: the function it held runs
                // unseen.
                const callee = unwrapExpression(node.expression);
                const named = ts.isIdentifier(callee)
                    ? functionNamed(callee)
                    : undefined;
                if (named && named !== fn) escaped.add(named);
            },
            { types: "skip" },
        );
    for (const { slot, fn } of held) if (members.has(slot)) called.add(fn);
    const graph: CallGraph = { called, escaped };
    callGraphs.set(checker, graph);
    return graph;
}

/**
 * Whether `symbol` is assigned, and every assignment sits in a named
 * function that no code calls or reads: the binding then keeps its
 * initializer for the whole run, as a `const` would (`let profile = DEFAULT;
 * export function setProfile(p) { profile = p; }` in a program that never
 * sets it). A `let` nothing assigns stays a runtime binding.
 */
export function writtenOnlyInDeadFunctions(
    checker: ts.TypeChecker,
    sourceFiles: readonly ts.SourceFile[],
    symbol: ts.Symbol,
): boolean {
    const writes = bindingRebinds(checker, sourceFiles, symbol);
    const owners = writes.flatMap((write) => {
        const owner = ts.findAncestor(write.node.parent, ts.isFunctionLike);
        return owner ? [owner] : [];
    });
    // The program's call graph is asked only of writes that all sit in
    // functions.
    if (owners.length === 0 || owners.length !== writes.length) return false;
    const graph = callGraph(checker, sourceFiles);
    return owners.every((owner) => neverRuns(graph, owner));
}
