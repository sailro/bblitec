import { EmissionSet } from "./emission-transaction.js";
import type { LoweringServices } from "./lowering-services.js";
import ts from "typescript";
import { classChain, classMemberTable } from "./class-members.js";
import { type PositiveIntegerContext } from "./option-helpers.js";
import {
    aliasTarget,
    declaredSymbol,
    calledDeclaration,
    memberAccessors,
    namedMember,
} from "./symbols.js";
import {
    aliasedMutationScan,
    tryResolveFunctionDeclaration,
    writesThroughTrackedRoot,
} from "./user-functions.js";
import {
    callArgumentIsReadOnly,
    parameterIsReadOnly,
} from "./parameter-effects.js";
import {
    rootIdentifier,
    unwrapExpression,
    isValueReference,
    isSupportedFunction,
    type SupportedFunction,
    isFunctionWithBody,
    variableKind,
} from "./syntax.js";
import {
    mutatingArrayMethods,
    resizingArrayMethods,
} from "./receiver-methods.js";
import { callSignatures } from "./type-facts.js";

interface ResourceLoopContext
    extends
        PositiveIntegerContext,
        Pick<
            LoweringServices,
            | "checker"
            | "symbols"
            | "dataTypes"
            | "canvasSizeProperty"
            | "constArrayLiteral"
            | "knownCollectionCardinality"
            | "knownValueWithoutEvaluation"
        > {}

function resolvedLoopFunction(
    context: Pick<ResourceLoopContext, "checker"> &
        Partial<
            Pick<
                ResourceLoopContext,
                "bindings" | "knownValueWithoutEvaluation"
            >
        >,
    callee: ts.Expression,
): ts.Signature["declaration"] {
    const value =
        context.knownValueWithoutEvaluation?.(callee) ??
        (ts.isIdentifier(callee)
            ? context.bindings?.lookupOptional(callee)
            : undefined);
    const member = namedMember(context.checker, callee);
    const owner = member
        ? context.knownValueWithoutEvaluation?.(member.expression)
        : undefined;
    const declaration =
        value?.callbackDeclaration ??
        (member && !owner?.recordGetters?.[member.name]
            ? owner?.recordMethods?.[member.name]
            : undefined);
    if (declaration) {
        return ts.isIdentifier(declaration)
            ? tryResolveFunctionDeclaration(context.checker, declaration)
            : declaration;
    }
    return ts.isIdentifier(callee)
        ? tryResolveFunctionDeclaration(context.checker, callee)
        : undefined;
}

function resolvedLoopCallee(
    context: Parameters<typeof resolvedLoopFunction>[0],
    call: ts.CallExpression | ts.NewExpression,
): ts.Signature["declaration"] {
    return (
        resolvedLoopFunction(context, unwrapExpression(call.expression)) ??
        calledDeclaration(context.checker, call)
    );
}

type LoopCallbacks = ReadonlyMap<ts.Symbol, SupportedFunction | undefined>;

interface ReachedLoopEdge {
    readonly node: ts.Node;
    readonly callbacks: LoopCallbacks;
    readonly functionKey?: string;
}

interface ReachedLoopNode {
    readonly node: ts.Node;
    /** First row after this syntax subtree, for a visitor's pruning decision. */
    end: number;
    expansions?: Map<
        string,
        {
            readonly called: ts.Signature["declaration"];
            readonly edges: readonly ReachedLoopEdge[];
        }
    >;
}

interface ReachedLoopCache {
    readonly plans: WeakMap<ts.Node, readonly ReachedLoopNode[]>;
    readonly identities: WeakMap<ts.Node | ts.Symbol, number>;
    nextIdentity: number;
}

/** @unjournaled Syntax plans are immutable; expansions validate their current callee before reuse. */
const reachedLoopCaches = new WeakMap<object, ReachedLoopCache>();

/**
 * Follow reached calls with readonly callback parameters bound to their source
 * bodies. `own` tells a node of the root's own body from one a call reaches.
 */
export function walkReachedLoopNodes(
    context: Pick<ResourceLoopContext, "checker" | "symbols"> &
        Partial<
            Pick<
                ResourceLoopContext,
                "dataTypes" | "bindings" | "knownValueWithoutEvaluation"
            >
        >,
    root: ts.Node,
    visit: (
        node: ts.Node,
        called: ts.Signature["declaration"] | undefined,
        own: boolean,
    ) => boolean | void,
): void {
    let cache = reachedLoopCaches.get(context);
    if (!cache) {
        cache = {
            plans: new WeakMap(),
            identities: new WeakMap(),
            nextIdentity: 0,
        };
        reachedLoopCaches.set(context, cache);
    }
    const memo = cache;
    const functions = new Map<ts.Node, Set<string>>();
    const identity = (value: ts.Node | ts.Symbol): number => {
        let id = memo.identities.get(value);
        if (id === undefined) {
            id = memo.nextIdentity++;
            memo.identities.set(value, id);
        }
        return id;
    };
    const callback = (
        expression: ts.Expression,
        callbacks: LoopCallbacks,
    ): SupportedFunction | undefined => {
        const value = unwrapExpression(expression);
        if (isSupportedFunction(value)) return value;
        if (!ts.isIdentifier(value)) return undefined;
        const symbol = declaredSymbol(context.checker, value);
        if (symbol && callbacks.has(symbol)) return callbacks.get(symbol);
        const target = symbol && aliasTarget(context.checker, symbol);
        if (
            target?.declarations?.some(
                (declaration) =>
                    ts.isVariableDeclaration(declaration) &&
                    variableKind(declaration.parent) !== "const",
            )
        )
            return undefined;
        return tryResolveFunctionDeclaration(context.checker, value);
    };
    const callbackKey = (callbacks: LoopCallbacks): string =>
        [...callbacks]
            .map(
                ([symbol, value]) =>
                    `${identity(symbol)}:${value ? identity(value) : "?"}`,
            )
            .sort()
            .join(",");
    const functionEdge = (
        node: ts.Node,
        callbacks: LoopCallbacks,
    ): ReachedLoopEdge[] => {
        if (
            !(
                isSupportedFunction(node) ||
                ts.isConstructorDeclaration(node) ||
                ts.isGetAccessorDeclaration(node) ||
                ts.isSetAccessorDeclaration(node)
            ) ||
            !node.body
        )
            return [];
        return [
            { node: node.body, callbacks, functionKey: callbackKey(callbacks) },
        ];
    };
    const plan = (subtree: ts.Node): readonly ReachedLoopNode[] => {
        let rows = memo.plans.get(subtree);
        if (!rows) {
            const built: ReachedLoopNode[] = [];
            const append = (node: ts.Node): void => {
                if (node !== subtree && ts.isFunctionLike(node)) return;
                const row: ReachedLoopNode = {
                    node,
                    end: 0,
                };
                built.push(row);
                ts.forEachChild(node, append);
                row.end = built.length;
            };
            append(subtree);
            rows = built;
            memo.plans.set(subtree, rows);
        }
        return rows;
    };
    const walk = (
        subtree: ts.Node,
        callbacks: LoopCallbacks,
        own: boolean,
    ): void => {
        const rows = plan(subtree);
        const key = callbackKey(callbacks);
        for (let index = 0; index < rows.length; index++) {
            const row = rows[index]!;
            const node = row.node;
            const invocation =
                ts.isCallExpression(node) || ts.isNewExpression(node);
            const callee = invocation
                ? unwrapExpression(node.expression)
                : undefined;
            const symbol =
                callee && ts.isIdentifier(callee)
                    ? declaredSymbol(context.checker, callee)
                    : undefined;
            const called = invocation
                ? symbol && callbacks.has(symbol)
                    ? (callbacks.get(symbol) ??
                      calledDeclaration(context.checker, node))
                    : resolvedLoopCallee(context, node)
                : undefined;
            if (visit(node, called, own) === false) {
                index = row.end - 1;
                continue;
            }
            if (!invocation && !ts.isPropertyAccessExpression(node)) continue;
            let expansion = row.expansions?.get(key);
            if (!expansion || expansion.called !== called) {
                const edges: ReachedLoopEdge[] = [];
                if (invocation && callee) {
                    const imported = ts.isIdentifier(callee)
                        ? context.symbols.importedName(callee)
                        : undefined;
                    if (!imported && called) {
                        // A method call runs whichever override the
                        // receiver's class resolves; each binds the call's
                        // callbacks to its own parameters.
                        const targets = [
                            called,
                            ...((ts.isMethodDeclaration(called)
                                ? context.dataTypes?.classHierarchy.implementations(
                                      called,
                                  )
                                : undefined) ?? []),
                        ].filter(
                            (target, index, all): target is typeof called =>
                                target !== undefined &&
                                all.indexOf(target) === index,
                        );
                        for (const target of targets) {
                            let bound:
                                | Map<ts.Symbol, SupportedFunction | undefined>
                                | undefined;
                            for (const [
                                index,
                                parameter,
                            ] of target.parameters.entries()) {
                                if (
                                    !ts.isParameter(parameter) ||
                                    !ts.isIdentifier(parameter.name) ||
                                    callSignatures(
                                        context.checker,
                                        context.checker.getTypeAtLocation(
                                            parameter,
                                        ),
                                        "exact",
                                    ).length === 0
                                )
                                    continue;
                                const symbol = declaredSymbol(
                                    context.checker,
                                    parameter.name,
                                );
                                if (!symbol) continue;
                                const argument =
                                    node.arguments?.[index] ??
                                    parameter.initializer;
                                bound ??= new Map(callbacks);
                                bound.set(
                                    symbol,
                                    argument &&
                                        isSupportedFunction(target) &&
                                        parameterIsReadOnly(
                                            context.checker,
                                            target,
                                            parameter.name,
                                        )
                                        ? callback(argument, callbacks)
                                        : undefined,
                                );
                            }
                            edges.push(
                                ...functionEdge(target, bound ?? callbacks),
                            );
                        }
                    }
                    if (ts.isNewExpression(node)) {
                        const declaration =
                            context.checker.getTypeAtLocation(callee).symbol
                                ?.valueDeclaration;
                        if (declaration && ts.isClassLike(declaration)) {
                            // Base class field initializers run too.
                            const owners = classChain(
                                classMemberTable(context.checker, declaration),
                            ).map((link) => link.declaration);
                            for (const member of owners.flatMap(
                                (owner) => owner.members,
                            )) {
                                if (
                                    ts.isPropertyDeclaration(member) &&
                                    member.initializer
                                )
                                    edges.push({
                                        node: member.initializer,
                                        callbacks,
                                    });
                            }
                        }
                    }
                    for (const argument of node.arguments ?? []) {
                        const declaration = callback(argument, callbacks);
                        if (declaration)
                            edges.push(...functionEdge(declaration, callbacks));
                    }
                }
                if (
                    ts.isPropertyAccessExpression(node) ||
                    ts.isElementAccessExpression(node)
                )
                    for (const accessor of memberAccessors(
                        context.checker,
                        node,
                        "either",
                    ))
                        edges.push(...functionEdge(accessor, callbacks));
                expansion = { called, edges };
                (row.expansions ??= new Map()).set(key, expansion);
            }
            for (const edge of expansion.edges) {
                if (edge.functionKey !== undefined) {
                    let seen = functions.get(edge.node);
                    if (!seen) functions.set(edge.node, (seen = new Set()));
                    if (seen.has(edge.functionKey)) continue;
                    seen.add(edge.functionKey);
                }
                walk(edge.node, edge.callbacks, false);
            }
        }
    };
    const callbackRoot = ts.isIdentifier(root)
        ? resolvedLoopFunction(context, root)
        : undefined;
    walk(
        callbackRoot && isFunctionWithBody(callbackRoot)
            ? callbackRoot.body
            : root,
        new Map(),
        true,
    );
}

/**
 * A folded bound must not be invalidated by the loop or its called helpers.
 * `bound` is an expression, or a binding's own declared name standing for
 * that binding.
 */
export function loopBoundMayChange(
    context: Pick<ResourceLoopContext, "checker" | "symbols">,
    body: ts.Node,
    bound: ts.Expression,
    observation: "deep" | "array-elements" = "deep",
    reachedNodes?: ReadonlySet<ts.Node>,
): boolean {
    const unwrapped = unwrapExpression(bound);
    const arrayLength =
        ts.isPropertyAccessExpression(unwrapped) &&
        unwrapped.name.text === "length" &&
        ts.isIdentifier(unwrapExpression(unwrapped.expression));
    const arrayContents = arrayLength || observation === "array-elements";
    const dependencies: ts.Identifier[] = [];
    const reads = (node: ts.Node): void => {
        if (!ts.isIdentifier(node)) ts.forEachChild(node, reads);
        else if (node === bound || isValueReference(node))
            dependencies.push(node);
    };
    reads(bound);
    if (dependencies.length === 0) return false;
    const reached =
        reachedNodes ??
        (() => {
            const nodes = new EmissionSet<ts.Node>();
            walkReachedLoopNodes(context, body, (node) => {
                nodes.add(node);
            });
            return nodes;
        })();
    return dependencies.some((identifier) =>
        aliasedMutationScan(identifier, context.symbols, {
            aliasingInitializer: (initializer, scan) => {
                if (arrayContents)
                    return scan.namesAlias(unwrapExpression(initializer));
                const root = rootIdentifier(initializer);
                if (!root || !scan.namesAlias(root)) return false;
                const type = context.checker.getTypeAtLocation(initializer);
                return (
                    (type.flags &
                        (ts.TypeFlags.Object |
                            ts.TypeFlags.Intersection |
                            ts.TypeFlags.Union)) !==
                    0
                );
            },
            reached,
            programAliases: arrayContents
                ? "loop-bound-contents"
                : "loop-bound-object",
            mutates: (node, scan) => {
                const namesAlias = (expression: ts.Expression): boolean => {
                    if (arrayContents) {
                        const target = unwrapExpression(expression);
                        return (
                            scan.namesAlias(target) ||
                            ((ts.isElementAccessExpression(target) ||
                                (ts.isPropertyAccessExpression(target) &&
                                    target.name.text === "length")) &&
                                scan.namesAlias(
                                    unwrapExpression(target.expression),
                                ))
                        );
                    }
                    const root = rootIdentifier(expression);
                    return root !== undefined && scan.namesAlias(root);
                };
                return (
                    writesThroughTrackedRoot(node, namesAlias, {
                        checker: context.checker,
                        ...(arrayLength
                            ? {
                                  mutatesVia: (method: string) =>
                                      resizingArrayMethods.has(method),
                              }
                            : arrayContents
                              ? {
                                    mutatesVia: (method: string) =>
                                        mutatingArrayMethods.has(method),
                                }
                              : {}),
                    }) ||
                    (ts.isCallExpression(node) &&
                        node.arguments.some(
                            (argument, index) =>
                                (arrayContents
                                    ? scan.namesAlias(
                                          unwrapExpression(argument),
                                      )
                                    : namesAlias(argument)) &&
                                !callArgumentIsReadOnly(
                                    context.checker,
                                    node,
                                    index,
                                ),
                        ))
                );
            },
        }),
    );
}

export interface ParameterizedResourceLoop {
    iterations: number;
}

export type ResourceLoop = ts.ForStatement | ts.ForOfStatement;
