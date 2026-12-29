// Which of a program's functions never run: a binding only they assign keeps
// its initializer.
import ts from "typescript";
import { sourceFileNodes } from "./analysis-walk.js";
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

const runningFunctions = new WeakMap<ts.TypeChecker, ReadonlySet<ts.Node>>();

/** A named function no code calls or reads: it never runs, so it binds nothing. */
function neverRuns(
    running: ReadonlySet<ts.Node>,
    owner: ts.SignatureDeclaration,
): boolean {
    return (
        (ts.isFunctionDeclaration(owner) ||
            ((ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) &&
                ts.isVariableDeclaration(owner.parent) &&
                owner.parent.initializer === owner)) &&
        !running.has(owner)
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

/**
 * The functions that may run: those some call reaches, by name or through
 * the typed member holding them, and those some code reads as a value, so
 * calls may reach them unseen.
 */
function functionsThatRun(
    checker: ts.TypeChecker,
    sourceFiles: readonly ts.SourceFile[],
): ReadonlySet<ts.Node> {
    const cached = runningFunctions.get(checker);
    if (cached) return cached;

    const running = new Set<ts.Node>();
    const held: { readonly slot: ts.Node; readonly fn: ts.Node }[] = [];
    const members = new Set<ts.Node>();
    const functionNamed = (name: ts.Identifier) => {
        const declaration = resolvedSymbol(checker, name)?.valueDeclaration;
        return declaration && functionOfDeclaration(declaration);
    };
    for (const source of sourceFiles)
        for (const node of sourceFileNodes(source)) {
            if (ts.isIdentifier(node) && !directFunctionUse(node)) {
                const fn = functionNamed(node);
                const slots = fn && functionSlots(checker, node);
                if (slots) for (const slot of slots) held.push({ slot, fn });
                else if (fn) running.add(fn);
            }
            if (!ts.isCallExpression(node)) continue;
            const fn = calledFunction(checker, node);
            if (fn) running.add(fn);
            else
                for (const member of calledMembers(checker, node))
                    members.add(member);
            // A call through a rebindable binding typed by a function type
            // resolves to that type: the function it held runs unseen.
            const callee = unwrapExpression(node.expression);
            const named = ts.isIdentifier(callee)
                ? functionNamed(callee)
                : undefined;
            if (named) running.add(named);
        }
    for (const { slot, fn } of held) if (members.has(slot)) running.add(fn);
    runningFunctions.set(checker, running);
    return running;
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
    // The program's calls are asked only of writes that all sit in
    // functions.
    if (owners.length === 0 || owners.length !== writes.length) return false;
    const running = functionsThatRun(checker, sourceFiles);
    return owners.every((owner) => neverRuns(running, owner));
}
