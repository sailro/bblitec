import ts from "typescript";
import { LIBRARY_CALL_FACTS } from "./library-call-facts.js";
import {
    boundedKeyPath,
    derive,
    nest,
    pathStartsWith,
    pathsOverlap,
    projectMember,
    slotProjections,
    type KeyPath,
    type Projection,
} from "./projections.js";
import { bindingIsOnlyCalledDirectly } from "./binding-rebinds.js";
import { bindingReferences } from "./binding-references.js";
import { onlyDirectCalls } from "./written-holders.js";
import {
    forEachAnalysisNode,
    identifiersByName,
    someAnalysisNode,
} from "./analysis-walk.js";
import { engineBodies, isEngineDeclaration } from "./engine-bodies.js";
import {
    callbackTakesReceiver,
    callsArgumentInPlace,
    isStoringDataCall,
    lengthPreservingArrayMethods,
    libraryMethodWritesReceiver,
    readOnlyDataMethods,
    storingDataMethods,
} from "./receiver-methods.js";
import {
    declarationInDefaultLibrary,
    declarationOrigin,
    declaredSymbol,
    libraryCallName,
    libraryGlobal,
    libraryStaticMember,
    libraryName,
    resolvedSymbol,
    nullishComparison,
    calledDeclaration,
    calledFunction,
    namedMember,
    forwardedCallShape,
    type ForwardedCallShape,
} from "./symbols.js";
import {
    valueConsumer,
    propertyKey,
    unwrapExpression,
    outermostWrapper,
    writeSites,
    ANY_KEY,
    accessKey,
    aliasKey,
    keyIndex,
    arrayLiteralSlots,
    patternSlots,
    equalityOperator,
    parameterForArgument,
    ownParameters,
    functionKind,
    runsBeforeFirstSuspension,
    functionOfDeclaration,
    isMemberAccess,
    keysMayMatch,
    mutatingCallTarget,
    referenceBases,
    variableKind,
    type FunctionWithBody,
} from "./syntax.js";
import {
    BIGINT_ARRAY_KINDS,
    BUFFER_VIEW_KINDS,
    TYPED_ARRAY_KINDS,
} from "./data-types/typed-arrays.js";
import {
    callResultHoldsArguments,
    keptArguments,
    libraryResultMayHold,
} from "./kept-values.js";
import {
    typeCanCarryReference,
    arrayElementType,
    unionMembers,
} from "./type-facts.js";

/**
 * What a function does with the object one of its parameters holds, from
 * one walk of its body (`parameterEffects`): every write, method call,
 * hand-off, store, return, escape, identity and enumeration use of that
 * object or of an object reachable from it, through local aliases,
 * destructuring, containers built around it, loop variables and the
 * callbacks a library method hands its elements to. The per-parameter
 * questions -- does a call leave its argument unwritten, does it visibly
 * write it, does it keep an array's length, does it only read it -- are
 * predicates over that one summary, and every callee is resolved by one
 * policy (`callTarget`): a program body, the engine's pinned bodies, the
 * language library's table, or code the program does not hold.
 */

interface UseBase {
    readonly node: ts.Node;
    /**
     * The object the use reaches, from the parameter; for a write, the
     * slot written (the written object's path and the key).
     */
    readonly path: KeyPath;
    /**
     * The use may reach any object at or below `path`: a value a call
     * computed from the parameter's objects.
     */
    readonly derived: boolean;
    /** The use sits in a function nested in the analysed one. */
    readonly nested: boolean;
    /** That nested function runs only while the analysed one does. */
    readonly inPlace: boolean;
}

type ParameterUse = UseBase &
    (
        | { readonly kind: "write" | "rebind" }
        | {
              readonly kind: "method";
              readonly call: ts.CallExpression;
              readonly method: string;
              /**
               * The method is a function the object's member holds, which
               * cannot reach the object as its `this`
               * (`memberCallLeavesReceiver`): the call reaches that member.
               */
              readonly memberOnly: boolean;
          }
        | {
              readonly kind: "argument";
              readonly call: ts.CallExpression | ts.NewExpression;
              readonly index: number;
              /** Handed as a spread: its elements are the arguments. */
              readonly spread: boolean;
              /**
               * Where the object sits inside the argument: empty when the
               * argument is the object, a key path inside a container
               * holding it otherwise.
               */
              readonly at: KeyPath;
          }
        | {
              readonly kind:
                  | "stored"
                  | "returned"
                  | "escaped"
                  | "identity"
                  | "enumerated"
                  | "called";
          }
    );

interface ParameterEffects {
    /** False for a destructured or rest parameter, or a function without a body. */
    readonly analyzable: boolean;
    /** An async function or generator: its body runs on after the call returns. */
    readonly deferred: boolean;
    readonly uses: readonly ParameterUse[];
}

/** A function whose body an effect summary reads. */
export type EffectFunction =
    | ts.FunctionDeclaration
    | ts.FunctionExpression
    | ts.ArrowFunction
    | ts.MethodDeclaration
    | ts.ConstructorDeclaration
    | ts.GetAccessorDeclaration
    | ts.SetAccessorDeclaration;

export function isEffectFunction(
    node: ts.Node | undefined,
): node is EffectFunction {
    return (
        node !== undefined &&
        (ts.isFunctionDeclaration(node) ||
            ts.isFunctionExpression(node) ||
            ts.isArrowFunction(node) ||
            ts.isMethodDeclaration(node) ||
            ts.isConstructorDeclaration(node) ||
            ts.isGetAccessorDeclaration(node) ||
            ts.isSetAccessorDeclaration(node))
    );
}

const MAXIMUM_PROJECTIONS = 16;

/** Whether a value of `type` can be or hold an object: not a primitive, nor an array of them. */
function canHoldObjects(checker: ts.TypeChecker, type: ts.Type): boolean {
    if (!typeCanCarryReference(type)) return false;
    if (!checker.isArrayLikeType(type) || type.isUnion()) return true;
    const element = arrayElementType(checker, type);
    return element === undefined || typeCanCarryReference(element);
}

/**
 * Library methods whose result holds what their callback returns (`map`,
 * `flatMap`) or accumulates (`reduce`); a return there flows into the
 * call's result.
 */
const COLLECTING_CALLBACK_METHODS: ReadonlySet<string> = new Set([
    "flatMap",
    "map",
    "reduce",
    "reduceRight",
]);

/** Reading methods whose result is primitive or holds none of the receiver's objects. */
const SCALAR_RESULT_METHODS: ReadonlySet<string> = new Set([
    "every",
    "findIndex",
    "findLastIndex",
    "forEach",
    "has",
    "includes",
    "indexOf",
    "join",
    "keys",
    "lastIndexOf",
    "some",
    ...COLLECTING_CALLBACK_METHODS,
]);

/** The parameter positions of an iterating method's callback: elements and receiver. */
function callbackPositions(method: string): {
    readonly elements: readonly number[];
    readonly receiver: number | undefined;
} {
    if (method === "reduce" || method === "reduceRight")
        return { elements: [0, 1], receiver: 3 };
    if (method === "sort" || method === "toSorted")
        return { elements: [0, 1], receiver: undefined };
    if (method === "replace" || method === "replaceAll")
        return { elements: [], receiver: undefined };
    return { elements: [0], receiver: 2 };
}

/** @unjournaled A pure function of the checked source, kept across replays. */
const summaries = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.Identifier, ParameterEffects>
>();

const OPAQUE: ParameterEffects = {
    analyzable: false,
    deferred: false,
    uses: [],
};

/**
 * The one effect summary of a parameter binding of `fn`, memoized: a
 * parameter's name, or a name its destructuring pattern binds.
 */
function parameterEffects(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): ParameterEffects {
    let bindings = summaries.get(checker);
    if (!bindings) summaries.set(checker, (bindings = new WeakMap()));
    let effects = bindings.get(binding);
    if (!effects)
        bindings.set(binding, (effects = summarize(checker, fn, binding)));
    return effects;
}

/** Whether a binding is a rest parameter's name. */
function isRestBinding(binding: ts.Identifier): boolean {
    return (
        ts.isParameter(binding.parent) &&
        binding.parent.dotDotDotToken !== undefined
    );
}

/**
 * The binding a call's argument at `index` lands in: the parameter's name,
 * or a rest parameter's, which holds it as an element; none for a
 * destructured parameter.
 */
function argumentBinding(
    call: ts.CallExpression | ts.NewExpression,
    fn: EffectFunction,
    index: number,
): ts.Identifier | undefined {
    // A spread at or before it leaves its parameter to the run time.
    const bound = parameterForArgument(
        call,
        { parameters: ownParameters(fn) },
        index,
    );
    return bound !== "unknown" && bound && ts.isIdentifier(bound.parameter.name)
        ? bound.parameter.name
        : undefined;
}

/** One synchronous program body receiving this argument itself, not a rest container. */
export function directArgumentBinding(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
):
    | { body: EffectFunction; binding: ts.Identifier; argument: ts.Expression }
    | undefined {
    const argument = call.arguments[index];
    if (!argument) return undefined;
    const target = callTarget(checker, call);
    if (target.kind !== "bodies" || target.engine || target.bodies.length !== 1)
        return undefined;
    const body = target.bodies[0]!;
    const binding = argumentBinding(call, body, index);
    return binding && !isRestBinding(binding) && functionKind(body) === "plain"
        ? { body, binding, argument }
        : undefined;
}

/**
 * Check every use of a value through closed direct helper calls. A leaf gives
 * its verdict, or leaves a call argument to be followed into its parameter.
 * A captured parameter or a cycle is not a proof.
 */
export function everyForwardedArgumentUse(
    context: { program: ts.Program; checker: ts.TypeChecker },
    reference: ts.Expression,
    leaf: (use: ts.Expression) => boolean | undefined,
): boolean {
    const { program, checker } = context;
    const active = new Set<EffectFunction>();
    const visit = (use: ts.Expression): boolean => {
        const verdict = leaf(use);
        if (verdict !== undefined) return verdict;
        const argument = outermostWrapper(use);
        const call = argument.parent;
        if (!ts.isCallExpression(call)) return false;
        const bound = directArgumentBinding(
            checker,
            call,
            call.arguments.indexOf(argument),
        );
        if (
            !bound ||
            active.has(bound.body) ||
            !onlyDirectCalls(program, checker, bound.body)?.includes(call)
        )
            return false;
        const symbol = declaredSymbol(checker, bound.binding);
        if (!symbol) return false;
        active.add(bound.body);
        const valid = bindingReferences(program, checker, symbol).every(
            (read) =>
                ts.findAncestor(read, ts.isFunctionLike) === bound.body &&
                visit(read),
        );
        active.delete(bound.body);
        return valid;
    };
    return visit(reference);
}

function summarize(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): ParameterEffects {
    const symbol = fn.body ? declaredSymbol(checker, binding) : undefined;
    if (!symbol) return OPAQUE;
    summarizing.add(fn);
    try {
        return {
            analyzable: true,
            deferred: functionKind(fn) !== "plain",
            // A rest parameter holds each argument as an element.
            uses: new EffectWalker(checker, fn).run(binding, symbol, {
                at: isRestBinding(binding) ? [ANY_KEY] : [],
                from: [],
                derived: false,
            }),
        };
    } finally {
        summarizing.delete(fn);
    }
}

interface Scope {
    readonly nested: boolean;
    readonly inPlace: boolean;
}

/** One walk of a function's body for the uses of one parameter's objects. */
class EffectWalker {
    /** What each local binding may hold of the parameter's objects. */
    /** @unjournaled State of one analysis walk, discarded with the walker. */
    private readonly aliases = new Map<ts.Symbol, readonly Projection[]>();
    /** @unjournaled The binding names an alias declares, which are not references; one walk's state. */
    private readonly aliasNames = new Set<ts.Node>();
    /** @unjournaled State of one analysis walk, discarded with the walker. */
    private readonly inPlaceScopes = new Map<ts.Node, boolean>();
    private readonly writeTargets: ReadonlySet<ts.Node>;
    /** @unjournaled State of one analysis walk, discarded with the walker. */
    private changed = false;
    /** @unjournaled State of one analysis walk, discarded with the walker. */
    private uses: ParameterUse[] = [];

    public constructor(
        private readonly checker: ts.TypeChecker,
        private readonly fn: EffectFunction,
    ) {
        const targets = new Set<ts.Node>();
        for (const root of this.roots())
            forEachAnalysisNode(
                root,
                (node) => {
                    for (const site of writeSites(node))
                        targets.add(site.target);
                },
                { types: "skip" },
            );
        this.writeTargets = targets;
    }

    private roots(): readonly ts.Node[] {
        return [
            ...this.fn.parameters.flatMap((parameter) =>
                parameter.initializer ? [parameter.initializer] : [],
            ),
            ...(this.fn.body ? [this.fn.body] : []),
        ];
    }

    public run(
        binding: ts.Identifier,
        parameter: ts.Symbol,
        holds: Projection,
    ): readonly ParameterUse[] {
        // A local binding's own name, in the body, is no use of it.
        this.aliasNames.add(binding);
        this.aliases.set(parameter, [holds]);
        // Each round can only add projections, bounded in length and number.
        for (let round = 0; round < 16; round++) {
            this.changed = false;
            this.uses = [];
            for (const root of this.roots())
                forEachAnalysisNode(
                    root,
                    (node) => {
                        if (!ts.isIdentifier(node) || this.aliasNames.has(node))
                            return;
                        const symbol = declaredSymbol(this.checker, node);
                        const values = symbol && this.aliases.get(symbol);
                        if (values) this.reference(node, values);
                    },
                    { types: "skip" },
                );
            if (!this.changed) break;
        }
        return this.uses;
    }

    private reference(
        identifier: ts.Identifier,
        values: readonly Projection[],
    ): void {
        const enclosing = ts.findAncestor(identifier.parent, ts.isFunctionLike);
        const nested = enclosing !== undefined && enclosing !== this.fn;
        this.consume(identifier, values, {
            nested,
            inPlace: !nested || this.inPlace(enclosing),
        });
    }

    private bindSymbol(
        name: ts.Identifier,
        values: readonly Projection[],
    ): void {
        this.aliasNames.add(name);
        const symbol = declaredSymbol(this.checker, name);
        if (!symbol || values.length === 0) return;
        const previous = this.aliases.get(symbol) ?? [];
        const keys = new Set(previous.map((value) => JSON.stringify(value)));
        const added = values.filter(
            (value) => !keys.has(JSON.stringify(value)),
        );
        if (added.length === 0) return;
        const widened =
            previous.length + added.length > MAXIMUM_PROJECTIONS
                ? [
                      ...previous,
                      ...derive([{ at: [], from: [], derived: true }]),
                  ]
                : [...previous, ...added];
        if (widened.length === previous.length) return;
        this.aliases.set(symbol, widened);
        this.changed = true;
    }

    private bindPattern(
        name: ts.BindingName,
        values: readonly Projection[],
        node: ts.Node,
        scope: Scope,
    ): void {
        if (ts.isIdentifier(name)) {
            this.bindSymbol(name, values);
            return;
        }
        for (const { target, read } of patternSlots(name)) {
            // An object rest enumerates the remaining keys.
            if (read.kind === "rest")
                this.emit("enumerated", node, values, scope);
            this.bindPattern(
                target,
                slotProjections(values, read),
                node,
                scope,
            );
        }
    }

    /** Whether code in `scope` runs only while the analysed function does. */
    private inPlace(scope: ts.Node): boolean {
        if (scope === this.fn) return true;
        const known = this.inPlaceScopes.get(scope);
        if (known !== undefined) return known;
        this.inPlaceScopes.set(scope, false);
        const enclosing = ts.findAncestor(scope.parent, ts.isFunctionLike);
        const runs =
            enclosing !== undefined &&
            this.inPlace(enclosing) &&
            (this.libraryCallbackCall(scope) !== undefined ||
                this.calledInPlace(scope, enclosing));
        this.inPlaceScopes.set(scope, runs);
        return runs;
    }

    /**
     * The synchronous library call an inline callback is handed to, which
     * calls it before returning.
     */
    private libraryCallbackCall(scope: ts.Node): ts.CallExpression | undefined {
        if (!ts.isArrowFunction(scope) && !ts.isFunctionExpression(scope))
            return undefined;
        const call = outermostWrapper(scope).parent;
        if (
            !ts.isCallExpression(call) ||
            call.expression === outermostWrapper(scope)
        )
            return undefined;
        return callsArgumentInPlace(this.checker, call, outermostWrapper(scope))
            ? call
            : undefined;
    }

    /**
     * A local function of `enclosing`, named by a declaration only ever
     * called directly from code of `enclosing` itself.
     */
    private calledInPlace(scope: ts.Node, enclosing: ts.Node): boolean {
        const name =
            ts.isFunctionDeclaration(scope) && scope.name
                ? scope.name
                : (ts.isArrowFunction(scope) ||
                        ts.isFunctionExpression(scope)) &&
                    ts.isVariableDeclaration(scope.parent) &&
                    scope.parent.initializer === scope &&
                    ts.isIdentifier(scope.parent.name) &&
                    variableKind(scope.parent) === "const"
                  ? scope.parent.name
                  : undefined;
        const body = isEffectFunction(enclosing) ? enclosing.body : undefined;
        return (
            name !== undefined &&
            body !== undefined &&
            bindingIsOnlyCalledDirectly(this.checker, name, body, enclosing)
        );
    }

    private emit(
        kind:
            | "stored"
            | "returned"
            | "escaped"
            | "identity"
            | "enumerated"
            | "called",
        node: ts.Node,
        values: readonly Projection[],
        scope: Scope,
    ): void {
        for (const value of values) {
            // A container holding the object is compared, enumerated or
            // called in its own right; what it holds can only leave with it.
            const own = value.at.length === 0;
            if (kind === "identity" && !own) continue;
            this.uses.push({
                kind:
                    own || kind === "stored" || kind === "returned"
                        ? kind
                        : "escaped",
                node,
                path: value.from,
                derived: value.derived,
                ...scope,
            });
        }
    }

    /**
     * The uses of a value holding `values`: its property reads, a write of
     * one of its slots, a method call on it, then whatever consumes it.
     */
    private consume(
        expression: ts.Expression,
        values: readonly Projection[],
        scope: Scope,
    ): void {
        let node = expression;
        let current = values;
        for (;;) {
            const outer = outermostWrapper(node);
            const parent = outer.parent;
            if (!(
                (ts.isPropertyAccessExpression(parent) ||
                    ts.isElementAccessExpression(parent)) &&
                parent.expression === outer
            ))
                break;
            const key = aliasKey(accessKey(parent));
            if (this.writeTargets.has(parent)) {
                this.write(parent, current, key, scope);
                return;
            }
            const access = outermostWrapper(parent);
            if (
                ts.isCallExpression(access.parent) &&
                access.parent.expression === access
            ) {
                this.method(access.parent, key, outer, current, scope);
                return;
            }
            current = projectMember(current, key);
            if (current.length === 0) return;
            node = parent;
        }
        const top = outermostWrapper(node);
        const parent = top.parent;
        if (this.writeTargets.has(unwrapExpression(top))) {
            // The binding itself is assigned.
            for (const value of current)
                if (value.at.length === 0)
                    this.uses.push({
                        kind: "rebind",
                        node: top,
                        path: value.from,
                        derived: value.derived,
                        ...scope,
                    });
            return;
        }
        if (ts.isCallExpression(parent) && parent.expression === top) {
            this.emit("called", parent, current, scope);
            this.result(parent, current, scope);
            return;
        }
        if (ts.isSpreadElement(parent) || ts.isSpreadAssignment(parent)) {
            this.spread(parent, top, current, scope);
            return;
        }
        if (!typeCanCarryReference(this.checker.getTypeAtLocation(top))) return;
        this.flow(top, current, scope);
    }

    private write(
        slot: ts.PropertyAccessExpression | ts.ElementAccessExpression,
        holder: readonly Projection[],
        key: string,
        scope: Scope,
    ): void {
        // A slot of the parameter's objects writes them; a slot of a
        // container holding one replaces that reference.
        for (const value of holder)
            if (value.at.length === 0)
                this.uses.push({
                    kind: "write",
                    node: slot,
                    path: boundedKeyPath([...value.from, key]),
                    derived: value.derived,
                    ...scope,
                });
    }

    private method(
        call: ts.CallExpression,
        method: string,
        receiverNode: ts.Expression,
        receiver: readonly Projection[],
        scope: Scope,
    ): void {
        if (
            !typeCanCarryReference(this.checker.getTypeAtLocation(receiverNode))
        )
            return;
        const memberOnly = memberCallLeavesReceiver(
            this.checker,
            receiverNode,
            method,
        );
        for (const value of receiver)
            if (value.at.length === 0)
                this.uses.push({
                    kind: "method",
                    node: call,
                    call,
                    method,
                    memberOnly,
                    path: value.from,
                    derived: value.derived,
                    ...scope,
                });
            else if (
                !readOnlyDataMethods.has(method) &&
                !storingDataMethods.has(method)
            )
                // A method of a container may hand on what it holds.
                this.uses.push({
                    kind: "escaped",
                    node: call,
                    path: value.from,
                    derived: value.derived,
                    ...scope,
                });
        // An iterating method hands its callback the elements and receiver.
        const elements = projectMember(receiver, ANY_KEY);
        const positions = callbackPositions(method);
        for (const argument of call.arguments) {
            const callback = unwrapExpression(argument);
            if (
                !ts.isArrowFunction(callback) &&
                !ts.isFunctionExpression(callback)
            )
                continue;
            for (const position of positions.elements) {
                const element = callback.parameters[position];
                if (element)
                    this.bindPattern(element.name, elements, call, scope);
            }
            const whole =
                positions.receiver === undefined
                    ? undefined
                    : callback.parameters[positions.receiver];
            if (whole) this.bindPattern(whole.name, receiver, call, scope);
        }
        // The function a member holds returns what it reaches, as a called
        // value does; another method may return its receiver.
        if (memberOnly)
            this.result(call, projectMember(receiver, method), scope);
        else if (!SCALAR_RESULT_METHODS.has(method))
            this.result(call, [...receiver, ...elements], scope);
    }

    /** A call's result may be or hold what its receiver or arguments reach. */
    private result(
        call: ts.CallExpression | ts.NewExpression,
        values: readonly Projection[],
        scope: Scope,
    ): void {
        if (
            values.length > 0 &&
            canHoldObjects(this.checker, this.checker.getTypeAtLocation(call))
        )
            this.consume(call, derive(values), scope);
    }

    /** `...value` in an argument list, an array literal or an object literal. */
    private spread(
        spread: ts.SpreadElement | ts.SpreadAssignment,
        top: ts.Expression,
        values: readonly Projection[],
        scope: Scope,
    ): void {
        const consumer = spread.parent;
        if (ts.isSpreadAssignment(spread)) {
            // An object spread reads every own property and copies its value.
            this.emit("enumerated", spread, values, scope);
            this.consume(
                consumer,
                nest(projectMember(values, ANY_KEY), ANY_KEY),
                scope,
            );
            return;
        }
        const element = arrayElementType(
            this.checker,
            this.checker.getTypeAtLocation(top),
        );
        const elements = projectMember(values, ANY_KEY);
        if (element && !typeCanCarryReference(element)) return;
        if (
            (ts.isCallExpression(consumer) || ts.isNewExpression(consumer)) &&
            consumer.arguments?.includes(spread)
        )
            this.argument(
                consumer,
                consumer.arguments.indexOf(spread),
                true,
                elements,
                scope,
            );
        else if (ts.isArrayLiteralExpression(consumer))
            this.consume(consumer, nest(elements, ANY_KEY), scope);
        else this.emit("escaped", spread, values, scope);
    }

    /** Where a value holding `values` goes once read ({@link valueConsumer}). */
    private flow(
        top: ts.Expression,
        values: readonly Projection[],
        scope: Scope,
    ): void {
        const parent = top.parent;
        const consumer = valueConsumer(top);
        switch (consumer.kind) {
            case "argument":
                this.argument(
                    consumer.call,
                    consumer.index,
                    false,
                    values,
                    scope,
                );
                return;
            case "initializer":
                this.bindPattern(
                    consumer.declaration.name,
                    values,
                    consumer.declaration,
                    scope,
                );
                return;
            case "assigned":
                // The assignment's own value is the assigned one.
                this.assigned(
                    consumer.assignment.left,
                    values,
                    consumer.assignment,
                    scope,
                );
                this.consume(consumer.assignment, values, scope);
                return;
            case "property":
                this.consume(
                    consumer.literal,
                    nest(
                        values,
                        ts.isShorthandPropertyAssignment(parent)
                            ? parent.name.text
                            : aliasKey(propertyKey(consumer.name)),
                    ),
                    scope,
                );
                return;
            case "element": {
                const index = arrayLiteralSlots(consumer.literal).find(
                    (slot) => slot.element === top,
                )?.index;
                this.consume(
                    consumer.literal,
                    nest(
                        values,
                        aliasKey(
                            index === undefined ? undefined : String(index),
                        ),
                    ),
                    scope,
                );
                return;
            }
            case "operand":
                // `&&` only tests an object it does not yield.
                if (consumer.yielded?.has("truthy"))
                    this.consume(consumer.selection, values, scope);
                return;
            case "returned":
                this.returned(consumer.from, values, scope);
                return;
            case "compared":
                // Comparing with null or undefined observes no identity.
                if (!nullishComparison(this.checker, consumer.comparison))
                    this.emit("identity", consumer.comparison, values, scope);
                return;
            case "operator": {
                const operator = consumer.operator.operatorToken.kind;
                if (operator === ts.SyntaxKind.InKeyword) {
                    if (consumer.operator.right === top)
                        this.emit("enumerated", parent, values, scope);
                    return;
                }
                if (
                    operator === ts.SyntaxKind.InstanceOfKeyword ||
                    operator === ts.SyntaxKind.PlusToken ||
                    operator === ts.SyntaxKind.LessThanToken ||
                    operator === ts.SyntaxKind.GreaterThanToken ||
                    operator === ts.SyntaxKind.LessThanEqualsToken ||
                    operator === ts.SyntaxKind.GreaterThanEqualsToken
                )
                    return;
                this.emit("escaped", parent, values, scope);
                return;
            }
            case "switched":
                this.emit("identity", parent, values, scope);
                return;
            case "iterated": {
                const list = consumer.loop.initializer;
                if (ts.isVariableDeclarationList(list))
                    for (const declaration of list.declarations)
                        this.bindPattern(
                            declaration.name,
                            projectMember(values, ANY_KEY),
                            consumer.loop,
                            scope,
                        );
                else
                    this.assigned(
                        list,
                        projectMember(values, ANY_KEY),
                        consumer.loop,
                        scope,
                    );
                return;
            }
            case "enumerated":
                this.emit("enumerated", parent, values, scope);
                return;
            case "stringified":
            case "keyed":
            case "tested":
            case "discarded":
                return;
            case "written":
                // `++` and `--` read a number out of it.
                if (ts.isPrefixUnaryExpression(parent)) return;
                this.emit("escaped", parent, values, scope);
                return;
            default:
                // A tag function is handed the substituted values.
                this.emit("escaped", parent, values, scope);
        }
    }

    /**
     * A returned value: the analysed function's result, or what a nested
     * function hands back -- into a collecting library method's result, or
     * past this walk.
     */
    private returned(
        statement: ts.ReturnStatement | ts.ArrowFunction,
        values: readonly Projection[],
        scope: Scope,
    ): void {
        const owner = ts.isReturnStatement(statement)
            ? ts.findAncestor(statement, ts.isFunctionLike)
            : statement;
        if (owner === this.fn) {
            this.emit("returned", statement, values, scope);
            return;
        }
        const call = owner && this.libraryCallbackCall(owner);
        if (
            call &&
            owner &&
            (ts.isArrowFunction(owner) || ts.isFunctionExpression(owner))
        ) {
            const method =
                namedMember(this.checker, unwrapExpression(call.expression))
                    ?.name ?? "";
            if (!COLLECTING_CALLBACK_METHODS.has(method)) return;
            // `reduce` hands its accumulator back to the callback.
            const accumulator =
                method === "reduce" || method === "reduceRight"
                    ? owner.parameters[0]
                    : undefined;
            if (accumulator)
                this.bindPattern(accumulator.name, values, call, scope);
            this.consume(
                call,
                method === "map" || method === "flatMap"
                    ? nest(values, ANY_KEY)
                    : values,
                scope,
            );
            return;
        }
        this.emit("escaped", statement, values, scope);
    }

    /** A value holding `values` assigned to `target`. */
    private assigned(
        target: ts.Expression,
        values: readonly Projection[],
        node: ts.Node,
        scope: Scope,
    ): void {
        const unwrapped = unwrapExpression(target);
        if (ts.isIdentifier(unwrapped)) {
            const declaration = declaredSymbol(
                this.checker,
                unwrapped,
            )?.valueDeclaration;
            // A binding outside the function keeps the value past the call.
            if (
                declaration &&
                ts.findAncestor(declaration, (ancestor) => ancestor === this.fn)
            )
                this.bindSymbol(unwrapped, values);
            else this.emit("stored", node, values, scope);
            return;
        }
        if (
            ts.isArrayLiteralExpression(unwrapped) ||
            ts.isObjectLiteralExpression(unwrapped)
        ) {
            for (const { target, read } of patternSlots(unwrapped)) {
                if (read.kind === "rest")
                    this.emit("enumerated", node, values, scope);
                this.assigned(
                    target,
                    slotProjections(values, read),
                    node,
                    scope,
                );
            }
            return;
        }
        if (
            ts.isBinaryExpression(unwrapped) &&
            unwrapped.operatorToken.kind === ts.SyntaxKind.EqualsToken
        ) {
            this.assigned(unwrapped.left, values, node, scope);
            return;
        }
        this.emit("stored", node, values, scope);
    }

    private argument(
        call: ts.CallExpression | ts.NewExpression,
        index: number,
        spread: boolean,
        values: readonly Projection[],
        scope: Scope,
    ): void {
        for (const value of values)
            this.uses.push({
                kind: "argument",
                node: call,
                call,
                index,
                spread,
                at: value.at,
                path: value.from,
                derived: value.derived,
                ...scope,
            });
        const listed = spread
            ? undefined
            : listedMembers(this.checker, call, index, values);
        if (listed) {
            if (
                listed.length > 0 &&
                canHoldObjects(
                    this.checker,
                    this.checker.getTypeAtLocation(call),
                )
            )
                this.consume(call, listed, scope);
        } else if (spread || mayReturnArgument(this.checker, call, index))
            this.result(call, values, scope);
    }
}

/**
 * What `Object.values(x)`, `Object.entries(x)` and `Object.keys(x)` hold of
 * the object handed them: each is a new array, whose elements (or whose
 * entry pairs' values) are `x`'s member values, and whose keys are strings.
 * Undefined for any other call.
 */
function listedMembers(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    index: number,
    values: readonly Projection[],
): Projection[] | undefined {
    if (index !== 0 || !ts.isCallExpression(call)) return undefined;
    const callee = libraryStaticMember(
        checker,
        unwrapExpression(call.expression),
    );
    if (callee?.owner !== "Object") return undefined;
    const members = projectMember(values, ANY_KEY);
    return callee.name === "values"
        ? nest(members, ANY_KEY)
        : callee.name === "entries"
          ? nest(nest(members, "1"), ANY_KEY)
          : callee.name === "keys"
            ? []
            : undefined;
}

/** Functions whose summary is being computed, which a cycle cannot read. */
const summarizing = new Set<EffectFunction>();

/**
 * Whether a call's result may be, or hold, the object it is handed at
 * `index`: a callee that returns it or lets it escape (a closure over it),
 * a library function other than a reading one, or code the program does
 * not hold.
 */
function mayReturnArgument(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    index: number,
): boolean {
    const target = callTarget(checker, call);
    if (target.kind === "library")
        return libraryResultMayHold(checker, call, index);
    if (target.kind === "unknown") return true;
    return target.bodies.some((body) => {
        const binding = argumentBinding(call, body, index);
        if (!binding || summarizing.has(body)) return true;
        const effects = parameterEffects(target.checker, body, binding);
        return (
            !effects.analyzable ||
            effects.uses.some(
                (use) =>
                    use.kind === "returned" ||
                    use.kind === "escaped" ||
                    use.kind === "stored",
            )
        );
    });
}

/**
 * The code a call or construction runs, by the one policy every
 * per-parameter question shares: the bodies of a program function, method
 * or constructor; the engine's pinned bodies behind its typing; the
 * language library's table for a declaration of the default library; and
 * code the program does not hold -- an ambient declaration, a function
 * value, an interface member -- otherwise.
 */
export type CallTarget =
    | {
          readonly kind: "bodies";
          readonly checker: ts.TypeChecker;
          readonly bodies: readonly EffectFunction[];
          readonly engine: boolean;
      }
    | { readonly kind: "library" }
    | { readonly kind: "unknown" };

export function callTarget(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
): CallTarget {
    const declaration = calledDeclaration(checker, call);
    if (!declaration) return { kind: "unknown" };
    if (isEngineDeclaration(declaration)) {
        const engine = engineBodies();
        const bodies = engine.bodies(declaration);
        const first = bodies?.[0];
        return first && bodies.every(isEffectFunction)
            ? {
                  kind: "bodies",
                  checker: engine.checkerFor(first),
                  bodies,
                  engine: true,
              }
            : { kind: "unknown" };
    }
    if (declaration.getSourceFile().isDeclarationFile)
        return declarationInDefaultLibrary(declaration)
            ? { kind: "library" }
            : { kind: "unknown" };
    // The authored function, also behind a `const` its type annotates.
    const body = calledFunction(checker, call);
    return isEffectFunction(body)
        ? { kind: "bodies", checker, bodies: [body], engine: false }
        : { kind: "unknown" };
}

/**
 * The argument a library call writes into ({@link libraryArgumentEffect}:
 * `Object.assign(target, ...)`, `Atomics.store(cells, ...)`, a Web IDL
 * call filling a buffer), if any.
 */
export function libraryWrittenArgument(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): ts.Expression | undefined {
    return call.arguments.find(
        (_, index) => libraryArgumentEffect(checker, call, index) === "writes",
    );
}

/** What a default-library call does to the object handed to it. */
type LibraryArgumentEffect = "reads" | "writes" | "unknown";

/**
 * What a default-library call does to the object at argument `index`:
 * `LIBRARY_CALL_FACTS` for the language library; a Web IDL function converts every
 * argument at the call except a buffer source, which it receives by
 * reference and may fill (`crypto.getRandomValues(bytes)`); a library method
 * writes no argument (its receiver is the caller's concern). Anything else
 * may write it.
 */
function libraryArgumentEffect(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    index: number,
): LibraryArgumentEffect {
    // A library construction writes none of its arguments; a view built over
    // a buffer holds it, which is what another owner keeps, not a write.
    if (ts.isNewExpression(call)) return "reads";
    const name = libraryCallName(checker, call);
    const facts = name === undefined ? undefined : LIBRARY_CALL_FACTS.get(name);
    if (facts?.arguments === "writes-first")
        return index === 0 ? "writes" : "reads";
    if (facts?.arguments === "reads") return "reads";
    // Math's functions take numbers; a typed array's `from` / `of` copy.
    const [owner, member] = name?.split(".") ?? [];
    if (
        owner === "Math" ||
        (owner !== undefined &&
            TYPED_ARRAY_KINDS.has(owner) &&
            (member === "from" || member === "of"))
    )
        return "reads";
    const declaration = calledDeclaration(checker, call);
    if (declaration && declarationOrigin(declaration) === "dom") {
        const argument = call.arguments?.[index];
        return argument && isBufferSource(checker, argument)
            ? "writes"
            : "reads";
    }
    const forwarded = forwardedCall(checker, call);
    if (forwarded) return forwardedArgumentEffect(checker, forwarded, index);
    const callee = namedMember(checker, unwrapExpression(call.expression));
    return callee && libraryGlobal(checker, callee.expression) === undefined
        ? "reads"
        : "unknown";
}

/** A forwarded call ({@link forwardedCallShape}) of a program function. */
interface ForwardedCall {
    readonly fn: EffectFunction;
    readonly shape: ForwardedCallShape;
}

function forwardedCall(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
): ForwardedCall | undefined {
    const shape = ts.isCallExpression(call)
        ? forwardedCallShape(checker, call)
        : undefined;
    const fn = shape && namedFunction(checker, unwrapExpression(shape.target));
    return shape && fn ? { fn, shape } : undefined;
}

/** The function an identifier's binding declares ({@link functionOfDeclaration}). */
function namedFunction(
    checker: ts.TypeChecker,
    value: ts.Expression,
): Exclude<FunctionWithBody, ts.MethodDeclaration> | undefined {
    const declaration = ts.isIdentifier(value)
        ? resolvedSymbol(checker, value)?.valueDeclaration
        : undefined;
    return declaration && functionOfDeclaration(declaration);
}

/** What a forwarded call does to its argument at `index`: what the function does to it. */
function forwardedArgumentEffect(
    checker: ts.TypeChecker,
    { fn, shape: { receiver, spread } }: ForwardedCall,
    index: number,
): LibraryArgumentEffect {
    const readOnly = (parameter: ts.ParameterDeclaration | undefined) =>
        parameter === undefined ||
        (ts.isIdentifier(parameter.name) &&
            parameterIsReadOnly(checker, fn, parameter.name));
    if (index === receiver)
        return functionWritesThis(checker, fn) ? "writes" : "reads";
    if (index <= receiver) return "reads";
    if (spread)
        return index === receiver + 1 && !fn.parameters.every(readOnly)
            ? "writes"
            : "reads";
    return readOnly(fn.parameters[index - receiver - 1]) ? "reads" : "writes";
}

/** A typed array, an ArrayBuffer or a DataView: what Web IDL passes by reference. */
function isBufferSource(
    checker: ts.TypeChecker,
    expression: ts.Expression,
): boolean {
    return unionMembers(checker.getTypeAtLocation(expression)).some(
        (member) => {
            const name = libraryName(member);
            return (
                name !== undefined &&
                (TYPED_ARRAY_KINDS.has(name) ||
                    BIGINT_ARRAY_KINDS.has(name) ||
                    BUFFER_VIEW_KINDS.has(name) ||
                    name === "SharedArrayBuffer")
            );
        },
    );
}

/** A library call that reads the argument and keeps nothing of it. */
function libraryOnlyReads(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
): boolean {
    return (
        libraryArgumentEffect(checker, call, index) === "reads" &&
        !isStoringDataCall(call, checker) &&
        !callResultHoldsArguments(checker, call)
    );
}

/** A library call that only reads the argument at `index` and keeps no argument past it. */
function libraryCallLeavesIntact(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
): boolean {
    return (
        libraryArgumentEffect(checker, call, index) === "reads" &&
        keptArguments(checker, call).length === 0
    );
}

/** Whether a default-library call may write its argument at `index`. */
export function libraryCallMayWriteArgument(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
): boolean {
    return (
        callTarget(checker, call).kind === "library" &&
        libraryArgumentEffect(checker, call, index) !== "reads"
    );
}

/**
 * One predicate's answers per checker and parameter binding. A query that
 * reaches itself through recursion assumes `assumed` for the inner one (the
 * greatest answer a cycle holds); an answer that leaned on that assumption
 * is kept only once the query it assumed about has its own.
 */
class PredicateMemo<T> {
    /** @unjournaled Pure functions of the checked source, kept across replays. */
    private readonly answers = new WeakMap<
        ts.TypeChecker,
        WeakMap<ts.Identifier, T>
    >();
    /** @unjournaled The queries in progress, outermost first. */
    private readonly active: ts.Identifier[] = [];
    /**
     * @unjournaled Per query in progress, the lowest position of a query in
     * progress whose assumed answer it read.
     */
    private readonly assumptions: number[] = [];

    public constructor(private readonly assumed: T) {}

    public answer(
        checker: ts.TypeChecker,
        binding: ts.Identifier,
        compute: () => T,
    ): T {
        let bindings = this.answers.get(checker);
        if (!bindings) this.answers.set(checker, (bindings = new WeakMap()));
        if (bindings.has(binding)) return bindings.get(binding)!;
        const position = this.active.indexOf(binding);
        if (position >= 0) {
            for (let above = position + 1; above < this.active.length; above++)
                this.assumptions[above] = Math.min(
                    this.assumptions[above]!,
                    position,
                );
            return this.assumed;
        }
        this.active.push(binding);
        this.assumptions.push(Infinity);
        let result: T;
        let assumption: number;
        try {
            result = compute();
        } finally {
            this.active.pop();
            assumption = this.assumptions.pop()!;
        }
        const parent = this.active.length - 1;
        if (assumption < this.active.length) {
            if (assumption < parent)
                this.assumptions[parent] = Math.min(
                    this.assumptions[parent]!,
                    assumption,
                );
            return result;
        }
        bindings.set(binding, result);
        return result;
    }
}

/** One {@link PredicateMemo} per key, each assuming `assumed`. */
class KeyedPredicateMemo<T> {
    /** @unjournaled Pure functions of the checked source, kept across replays. */
    private readonly memos = new Map<string, PredicateMemo<T>>();

    public constructor(private readonly assumed: T) {}

    public for(key: string): PredicateMemo<T> {
        let memo = this.memos.get(key);
        if (!memo)
            this.memos.set(key, (memo = new PredicateMemo(this.assumed)));
        return memo;
    }
}

/** Each body's answer for the binding a call's argument at `index` lands in. */
function everyArgumentBody(
    call: ts.CallExpression | ts.NewExpression,
    target: Extract<CallTarget, { kind: "bodies" }>,
    index: number,
    answer: (
        checker: ts.TypeChecker,
        body: EffectFunction,
        binding: ts.Identifier,
    ) => boolean,
): boolean {
    return target.bodies.every((body) => {
        const binding = argumentBinding(call, body, index);
        return binding !== undefined && answer(target.checker, body, binding);
    });
}

const writesNothingMemo = new PredicateMemo(true);

/**
 * Whether a call leaves a parameter binding's objects unwritten, so a
 * native reference parameter can be `const`: no write, deletion, rebinding
 * or mutating method reaches them, and every callee they are handed to is a
 * program function writing nothing through them (a C++ reference handed to
 * an engine or host function stays mutable), a construction, `Object.keys`
 * or a storing library method keeping them.
 */
export function parameterIsReadOnly(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): boolean {
    return writesNothingMemo.answer(checker, binding, () => {
        const effects = parameterEffects(checker, fn, binding);
        return (
            effects.analyzable &&
            effects.uses.every((use) => {
                switch (use.kind) {
                    case "write":
                    case "rebind":
                        return false;
                    case "method":
                        return readOnlyDataMethods.has(use.method);
                    case "argument":
                        return argumentWritesNothing(checker, use);
                    default:
                        return true;
                }
            })
        );
    });
}

/**
 * The argument a call passes a parameter, when the parameter's reads in
 * the function's body read that argument as written: the call calls the
 * function, no spread precedes the argument, the parameter is read-only
 * (with `held` `"object"`, never rebound: it may be written through),
 * and the argument names nothing the function declares and no invocation
 * context (`this`, `super`, `new.target`, `arguments`).
 */
export function passedArgument(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    fn: EffectFunction,
    parameter: ts.ParameterDeclaration,
    held: "value" | "object" = "value",
): ts.Expression | undefined {
    const index = fn.parameters.indexOf(parameter);
    const argument = call.arguments[index];
    if (
        !argument ||
        !ts.isIdentifier(parameter.name) ||
        calledDeclaration(checker, call) !== fn ||
        call.arguments.slice(0, index + 1).some(ts.isSpreadElement) ||
        (held === "object"
            ? parameterIsRebound(checker, fn, parameter.name)
            : !parameterIsReadOnly(checker, fn, parameter.name))
    )
        return undefined;
    const foreign = someAnalysisNode(
        argument,
        (node) => {
            if (
                node.kind === ts.SyntaxKind.ThisKeyword ||
                node.kind === ts.SyntaxKind.SuperKeyword ||
                (ts.isMetaProperty(node) &&
                    node.keywordToken === ts.SyntaxKind.NewKeyword)
            )
                return true;
            if (!ts.isIdentifier(node)) return false;
            const binding = resolvedSymbol(checker, node)?.valueDeclaration;
            return binding
                ? ts.findAncestor(binding, (owner) => owner === fn) !==
                      undefined
                : node.text === "arguments";
        },
        { types: "skip", names: "references" },
    );
    return foreign ? undefined : argument;
}

/** Whether a function rebinds a parameter: its name then no longer holds the argument. */
export function parameterIsRebound(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): boolean {
    return parameterEffects(checker, fn, binding).uses.some(
        (use) => use.kind === "rebind",
    );
}

function argumentWritesNothing(
    checker: ts.TypeChecker,
    use: Extract<ParameterUse, { kind: "argument" }>,
): boolean {
    const target = callTarget(checker, use.call);
    if (target.kind === "bodies")
        return (
            !use.spread &&
            everyArgumentBody(use.call, target, use.index, parameterIsReadOnly)
        );
    if (ts.isNewExpression(use.call)) return true;
    return (
        target.kind === "library" &&
        libraryArgumentEffect(checker, use.call, use.index) === "reads"
    );
}

const leftIntactMemo = new PredicateMemo(true);

/**
 * Whether a call leaves a parameter binding's objects as they were and keeps
 * none of them past it: {@link parameterIsReadOnly} without the stores,
 * returns, escapes, constructions and storing methods that keep an object a
 * later write can reach, in a run that ends with the call.
 */
function parameterLeftIntact(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): boolean {
    return leftIntactMemo.answer(checker, binding, () => {
        const effects = parameterEffects(checker, fn, binding);
        return (
            effects.analyzable &&
            !effects.deferred &&
            effects.uses.every((use) => useLeavesIntact(checker, use))
        );
    });
}

/** Whether one use neither changes a parameter's object nor keeps it. */
function useLeavesIntact(checker: ts.TypeChecker, use: ParameterUse): boolean {
    switch (use.kind) {
        case "write":
        case "rebind":
        case "stored":
        case "returned":
        case "escaped":
            return false;
        case "method":
            return (
                readOnlyDataMethods.has(use.method) &&
                !storingDataMethods.has(use.method)
            );
        case "argument": {
            if (use.spread || ts.isNewExpression(use.call)) return false;
            const target = callTarget(checker, use.call);
            return target.kind === "bodies"
                ? everyArgumentBody(
                      use.call,
                      target,
                      use.index,
                      parameterLeftIntact,
                  )
                : target.kind === "library" &&
                      libraryCallLeavesIntact(checker, use.call, use.index);
        }
        default:
            return true;
    }
}

/**
 * Whether the objects a parameter binding holds are still as the call's
 * argument gave them where `read` runs: `read` sits in the function's own
 * body outside any loop, and every use that changes or keeps one of them
 * (`parameterLeftIntact`'s) runs after it. A use before it in the source
 * runs first, as may one in a hoisted function or in a closure created
 * before it.
 */
function parameterIntactBefore(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
    read: ts.Node,
): boolean {
    const effects = parameterEffects(checker, fn, binding);
    if (
        !effects.analyzable ||
        effects.deferred ||
        ts.findAncestor(
            read,
            (node) =>
                ts.isFunctionLike(node) || ts.isIterationStatement(node, false),
        ) !== fn
    )
        return false;
    return effects.uses.every(
        (use) => useLeavesIntact(checker, use) || useRunsAfter(use, fn, read),
    );
}

/** A use, or the creation of its non-hoisted closure, follows this read. */
function useRunsAfter(
    use: ParameterUse,
    fn: EffectFunction,
    read: ts.Node,
): boolean {
    if (!use.nested)
        return (
            use.node.pos >= read.end ||
            (use.node.pos <= read.pos && use.node.end >= read.end)
        );
    let closure: ts.Node | undefined;
    for (
        let node: ts.Node | undefined = use.node;
        node && node !== fn;
        node = node.parent
    )
        if (ts.isFunctionLike(node)) closure = node;
    return (
        closure !== undefined &&
        !ts.isFunctionDeclaration(closure) &&
        closure.pos >= read.end
    );
}

/**
 * Whether `name` reads a parameter that took its own object (`objects`)
 * where that object is still as the call's argument gave it
 * (`parameterIntactBefore`): the argument's facts describe it there.
 */
export function readsIntactParameterObject(
    checker: ts.TypeChecker,
    objects: ReadonlySet<ts.ParameterDeclaration>,
    name: ts.Node,
): boolean {
    const parameter = ts.isIdentifier(name)
        ? declaredSymbol(checker, name)?.valueDeclaration
        : undefined;
    return (
        parameter !== undefined &&
        ts.isParameter(parameter) &&
        ts.isIdentifier(parameter.name) &&
        objects.has(parameter) &&
        isEffectFunction(parameter.parent) &&
        parameterIntactBefore(checker, parameter.parent, parameter.name, name)
    );
}

const visiblyWrittenMemo = new PredicateMemo(false);

/** The uses of a parameter binding that write where the program can see it. */
function visibleWrites(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): ParameterUse[] {
    return parameterEffects(checker, fn, binding).uses.filter((use) => {
        switch (use.kind) {
            case "write":
            case "rebind":
                return true;
            case "method": {
                if (readOnlyDataMethods.has(use.method)) return false;
                // A library class's own reading methods read it too (a
                // promise's `then` and `catch`).
                const receiver = namedMember(checker, use.call.expression);
                return (
                    !receiver ||
                    callTarget(checker, use.call).kind !== "library" ||
                    libraryMethodWritesReceiver(
                        checker,
                        receiver.expression,
                        use.method,
                    )
                );
            }
            // What a callee does with a value an earlier call computed
            // from the parameter is that earlier callee's question.
            case "stored":
                return !use.derived;
            case "argument":
                return !use.derived && argumentVisiblyWritten(checker, use);
            default:
                return false;
        }
    });
}

/**
 * Whether a call writes through a parameter binding where the program can
 * see it: a write, deletion, rebinding or mutating method, a store of the
 * object into another one, or a hand-off to a callee doing the same (a
 * program function, the engine's pinned body, a writing or storing library
 * call). Code the program does not hold proves nothing.
 */
export function parameterIsMutated(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): boolean {
    return visiblyWrittenMemo.answer(
        checker,
        binding,
        () => visibleWrites(checker, fn, binding).length > 0,
    );
}

/**
 * The paths below a parameter that its visible writes reach (`[]` for the
 * object itself, `["state"]` for `param.state.reset()`): what
 * {@link parameterIsMutated} answers, kept per use so a caller can see which
 * members of the object it passes those writes can touch.
 */
export function parameterMutatedPaths(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): readonly KeyPath[] {
    return visibleWrites(checker, fn, binding).flatMap((use) => {
        if (use.kind === "rebind") return [[]];
        // A write's path is the slot: the object written holds it.
        const object = use.kind === "write" ? use.path.slice(0, -1) : use.path;
        // A value computed from the object may be any object below it.
        return use.derived ? [object, [...object, ANY_KEY]] : [object];
    });
}

/**
 * Whether a callee handed, as its parameter `binding`, a container holding
 * an object at `at` visibly writes that object or one below it, a store
 * keeping it included.
 */
export function parameterHeldObjectWritten(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
    at: KeyPath,
): boolean {
    return heldObjectWritten(checker, fn, binding, at, true);
}

/**
 * The first keys of the parameter slots a write can reach (`""` for the
 * object itself): a write through `param.a`, or through a value computed
 * from it, cannot replace `param.b`'s slot, whatever the values alias.
 * At a read in the function's own straight-line body, later uses do not
 * invalidate its slots yet.
 */
export function parameterWrittenSlots(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
    before?: ts.Node,
): ReadonlySet<string> {
    const effects = parameterEffects(checker, fn, binding);
    const atRead =
        before !== undefined &&
        effects.analyzable &&
        !effects.deferred &&
        ts.findAncestor(
            before,
            (node) =>
                ts.isFunctionLike(node) || ts.isIterationStatement(node, false),
        ) === fn;
    return new Set(
        effects.uses
            .filter((use) => !atRead || !useRunsAfter(use, fn, before))
            .filter(
                (use) =>
                    use.kind === "write" ||
                    use.kind === "rebind" ||
                    use.kind === "stored" ||
                    (use.kind === "method" &&
                        !readOnlyDataMethods.has(use.method)) ||
                    (use.kind === "argument" &&
                        argumentVisiblyWritten(checker, use)),
            )
            .map((use) => (use.kind === "rebind" ? "" : (use.path[0] ?? ""))),
    );
}

/**
 * Engine functions that retain an object and write it after the call
 * returns, by their typing's name and the argument they retain.
 */
const RETAINING_ENGINE_WRITERS: ReadonlyMap<string, number> = new Map([
    ["createPropertyAnimationGroup", 1],
]);

function argumentVisiblyWritten(
    checker: ts.TypeChecker,
    use: Extract<ParameterUse, { kind: "argument" }>,
): boolean {
    if (isStoringDataCall(use.call, checker)) return true;
    const declaration = calledDeclaration(checker, use.call);
    if (
        declaration &&
        isEngineDeclaration(declaration) &&
        ts.isFunctionDeclaration(declaration) &&
        declaration.name !== undefined &&
        RETAINING_ENGINE_WRITERS.get(declaration.name.text) === use.index
    )
        return true;
    const target = callTarget(checker, use.call);
    if (target.kind === "library")
        return libraryArgumentEffect(checker, use.call, use.index) !== "reads";
    return (
        target.kind === "bodies" &&
        !use.spread &&
        !everyArgumentBody(
            use.call,
            target,
            use.index,
            (bodyChecker, body, binding) =>
                !(use.at.length > 0
                    ? heldObjectWritten(
                          bodyChecker,
                          body,
                          binding,
                          use.at,
                          !target.engine,
                      )
                    : target.engine
                      ? engineBodyWrites(bodyChecker, body, binding)
                      : parameterIsMutated(bodyChecker, body, binding)),
        )
    );
}

/** @unjournaled Pure functions of the checked source, kept across replays. */
const heldAnswers = new WeakMap<ts.Identifier, Map<string, boolean>>();
/** @unjournaled The held-object queries in progress, by binding. */
const heldActive = new WeakMap<ts.Identifier, Set<string>>();
let heldDepth = 0;
/** A query in progress read the assumed answer of one that encloses it. */
let heldAssumed = false;

/**
 * Whether a callee handed, as its parameter `binding`, a container holding
 * an object at `at` visibly writes that object or one below it: a write,
 * mutating method or (`stores`) store reaching it, or a hand-off of it or
 * of a container holding it to a callee doing the same. What the callee
 * does with the container's other slots is no write of the object.
 */
function heldObjectWritten(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
    at: KeyPath,
    stores: boolean,
): boolean {
    const key = `${stores}:${JSON.stringify(at)}`;
    let known = heldAnswers.get(binding);
    if (!known) heldAnswers.set(binding, (known = new Map<string, boolean>()));
    const cached = known.get(key);
    if (cached !== undefined) return cached;
    let active = heldActive.get(binding);
    if (!active) heldActive.set(binding, (active = new Set<string>()));
    // A cycle holds no write it does not show elsewhere.
    if (active.has(key)) {
        heldAssumed = true;
        return false;
    }
    active.add(key);
    heldDepth++;
    let written: boolean;
    try {
        written = parameterEffects(checker, fn, binding).uses.some((use) => {
            const object =
                use.kind === "write" ? use.path.slice(0, -1) : use.path;
            const below = use.derived
                ? pathsOverlap(at, object)
                : pathStartsWith(object, at);
            const above = !below && pathStartsWith(at, object);
            if (!below && !above) return false;
            switch (use.kind) {
                case "write":
                    return below;
                case "method":
                    return below
                        ? !readOnlyDataMethods.has(use.method)
                        : !readOnlyDataMethods.has(use.method) &&
                              !storingDataMethods.has(use.method);
                // Kept past the call -- the object, or a container holding
                // it the callee keeps or hands back -- it may be written later.
                case "stored":
                    return stores && !use.derived;
                case "returned":
                case "escaped":
                    return above && stores && !use.derived;
                case "argument": {
                    if (use.derived) return false;
                    if (isStoringDataCall(use.call, checker)) return stores;
                    const target = callTarget(checker, use.call);
                    if (target.kind === "library")
                        return (
                            libraryArgumentEffect(
                                checker,
                                use.call,
                                use.index,
                            ) !== "reads"
                        );
                    // The object itself, or a container holding it, handed on.
                    const held = below
                        ? use.at
                        : [...use.at, ...at.slice(object.length)];
                    return (
                        target.kind === "bodies" &&
                        !use.spread &&
                        !everyArgumentBody(
                            use.call,
                            target,
                            use.index,
                            (bodyChecker, body, inner) =>
                                !heldObjectWritten(
                                    bodyChecker,
                                    body,
                                    inner,
                                    held,
                                    stores && !target.engine,
                                ),
                        )
                    );
                }
                default:
                    return false;
            }
        });
    } finally {
        heldDepth--;
        active.delete(key);
    }
    // An answer that read an assumption is final only for the outermost query.
    if (!heldAssumed || heldDepth === 0) known.set(key, written);
    if (heldDepth === 0) heldAssumed = false;
    return written;
}

/**
 * An engine body writes its argument when both answers allow it: one
 * follows every store the parameter reaches, the other proves a parameter
 * it only reads unchanged.
 */
/**
 * Whether an engine body visibly writes through `binding`: a write it is seen
 * to make that its own read-only proof does not discount (a write into an
 * engine resource a member names changes no member).
 */
function engineBodyWrites(
    checker: ts.TypeChecker,
    body: EffectFunction,
    binding: ts.Identifier,
): boolean {
    return (
        parameterIsMutated(checker, body, binding) &&
        !parameterIsReadOnly(checker, body, binding)
    );
}

/**
 * Whether an engine call visibly writes through the object it is handed at
 * `index`. What the engine keeps (a mesh's vertex arrays) is the keeping
 * question (`keptArguments`), not a write here.
 */
export function engineCallMutatesArgument(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
    target: CallTarget = callTarget(checker, call),
): boolean {
    return (
        target.kind === "bodies" &&
        target.engine &&
        !everyArgumentBody(
            call,
            target,
            index,
            (bodyChecker, body, binding) =>
                !engineBodyWrites(bodyChecker, body, binding),
        )
    );
}

const fixedLengthMemo = new PredicateMemo<number | null>(0);

/**
 * How many leading elements a call writes through an array parameter whose
 * length and identity it keeps to itself, or undefined when that is not
 * proven: inside the function's own body the array is read, written at
 * constant indices, searched, iterated, spread, compared, or handed to a
 * function keeping it the same way; it is never resized, rebound, stored,
 * returned or captured. A numeric tuple of at least that many elements can
 * then be passed as the parameter's array.
 */
export function fixedLengthParameterWrites(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): number | undefined {
    const written = fixedLengthMemo.answer(checker, binding, () => {
        const effects = parameterEffects(checker, fn, binding);
        if (!effects.analyzable || isRestBinding(binding)) return null;
        let lanes = 0;
        for (const use of effects.uses) {
            // A value computed from the array is another array, or an
            // element.
            if (use.derived && use.kind !== "write") continue;
            if (use.nested) return null;
            const own = use.path.length === 0;
            switch (use.kind) {
                case "write": {
                    const lane =
                        use.path.length === 1 && !use.derived
                            ? keyIndex(use.path[0])
                            : undefined;
                    if (lane === undefined) return null;
                    lanes = Math.max(lanes, lane + 1);
                    break;
                }
                case "method":
                    if (!own) break;
                    if (readOnlyDataMethods.has(use.method)) {
                        if (
                            callbackTakesReceiver(
                                checker,
                                use.method,
                                use.call.arguments[0],
                            )
                        )
                            return null;
                    } else if (
                        !lengthPreservingArrayMethods.has(use.method) ||
                        !ts.isExpressionStatement(
                            outermostWrapper(use.call).parent,
                        )
                    )
                        return null;
                    break;
                case "argument": {
                    if (!own || use.spread) break;
                    if (use.at.length > 0) return null;
                    const nested = callFixedLengthWrites(
                        checker,
                        use.call,
                        use.index,
                    );
                    if (nested === undefined) return null;
                    lanes = Math.max(lanes, nested);
                    break;
                }
                case "identity":
                    break;
                default:
                    if (own) return null;
            }
        }
        return lanes;
    });
    return written ?? undefined;
}

/**
 * How many leading elements `call` writes through the array it is handed
 * as argument `index`, keeping the array's length and identity to itself
 * (`fixedLengthParameterWrites` of every body it reaches); undefined when
 * that is not proven.
 */
function callFixedLengthWrites(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    index: number,
): number | undefined {
    const target = callTarget(checker, call);
    if (target.kind === "library") {
        const callee = namedMember(checker, unwrapExpression(call.expression));
        return callee && storingDataMethods.has(callee.name) ? undefined : 0;
    }
    if (target.kind !== "bodies" || target.engine) return undefined;
    let lanes = 0;
    for (const body of target.bodies) {
        const binding = argumentBinding(call, body, index);
        const nested =
            binding &&
            fixedLengthParameterWrites(target.checker, body, binding);
        if (nested === undefined) return undefined;
        lanes = Math.max(lanes, nested);
    }
    return lanes;
}

/**
 * Whether the call `argument` is handed to keeps that array's length and
 * identity to itself, writing at most its first `length` elements
 * (`callFixedLengthWrites`): a fixed-length tuple can be the array.
 */
export function argumentKeepsLength(
    checker: ts.TypeChecker,
    argument: ts.Expression,
    length: number,
): boolean {
    const use = outermostWrapper(argument);
    const call = use.parent;
    if (
        !(ts.isCallExpression(call) || ts.isNewExpression(call)) ||
        call.expression === use
    )
        return false;
    const index = call.arguments?.indexOf(use) ?? -1;
    if (index < 0) return false;
    const written = callFixedLengthWrites(checker, call, index);
    return written !== undefined && written <= length;
}

/** Array methods that read their receiver's elements and return none of them. */
const READING_ARRAY_METHODS: ReadonlySet<string> = new Set([
    "every",
    "findIndex",
    "findLastIndex",
    "forEach",
    "map",
    "some",
]);

const onlyReadMemo = new PredicateMemo(true);
/** `onlyRead` of one property of the parameter's record, by property name. */
const onlyReadPropertyMemos = new KeyedPredicateMemo(true);

/**
 * Whether a call only reads the object a parameter binding holds -- or,
 * with `property`, the object that property of its record holds -- so a
 * copy lent for the call cannot be told apart while nothing else writes the
 * original. The object is read only while the call runs: by a plain
 * function, or by an async one before it first suspends (later its caller
 * runs on). In that time the object -- for an array, the array and each
 * element, an object of its own -- is never written, resized, rebound,
 * compared, enumerated, called, stored, returned or captured past the
 * call, and is handed only to callees reading it the same way (program and
 * engine bodies, the library's reading functions); the record holding the
 * property is only handed on to callees reading that property so. A copy
 * shares the objects its fields hold, so what happens to those cannot tell
 * it apart.
 */
function onlyRead(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
    property?: string,
): boolean {
    const memo =
        property === undefined
            ? onlyReadMemo
            : onlyReadPropertyMemos.for(property);
    return memo.answer(checker, binding, () => {
        const effects = parameterEffects(checker, fn, binding);
        const kind = functionKind(fn);
        if (
            !effects.analyzable ||
            (kind !== "plain" && kind !== "async") ||
            !fn.body ||
            isRestBinding(binding)
        )
            return false;
        const holder = checker.getNonNullableType(
            checker.getTypeAtLocation(binding),
        );
        const lent =
            property === undefined
                ? holder
                : checker.getPropertyOfType(holder, property) &&
                  checker.getNonNullableType(
                      checker.getTypeOfSymbolAtLocation(
                          checker.getPropertyOfType(holder, property)!,
                          binding,
                      ),
                  );
        if (!lent) return false;
        const array = checker.isArrayLikeType(lent);
        const prefix: KeyPath = property === undefined ? [] : [property];
        // Whether the object at `path` is one a copy duplicates; a derived
        // use reaches the objects below it too, which a copy shares.
        const copied = (path: KeyPath): boolean => {
            if (!prefix.every((key, index) => path[index] === key))
                return false;
            const below = path.slice(prefix.length);
            return (
                below.length === 0 ||
                (array &&
                    below.length === 1 &&
                    (below[0] === ANY_KEY || keyIndex(below[0]) !== undefined))
            );
        };
        return effects.uses.every((use) => {
            const object =
                use.kind === "write" ? use.path.slice(0, -1) : use.path;
            // What happens to the record holding the property happens to it.
            const record = property !== undefined && object.length === 0;
            if (!copied(object) && !record) return true;
            if (use.nested && !use.inPlace) return false;
            if (
                kind === "async" &&
                !runsBeforeFirstSuspension(fn.body!, use.node)
            )
                return false;
            switch (use.kind) {
                case "method":
                    return (
                        !record &&
                        !use.derived &&
                        array &&
                        object.length === prefix.length &&
                        READING_ARRAY_METHODS.has(use.method)
                    );
                case "argument":
                    return (
                        !use.spread &&
                        use.at.length === 0 &&
                        !use.derived &&
                        argumentUseOnlyRead(
                            checker,
                            use,
                            record ? property : undefined,
                        )
                    );
                default:
                    return false;
            }
        });
    });
}

function argumentUseOnlyRead(
    checker: ts.TypeChecker,
    use: Extract<ParameterUse, { kind: "argument" }>,
    property?: string,
): boolean {
    if (ts.isNewExpression(use.call)) return false;
    const target = callTarget(checker, use.call);
    if (target.kind === "library")
        return (
            property === undefined &&
            libraryOnlyReads(checker, use.call, use.index)
        );
    return (
        target.kind === "bodies" &&
        everyArgumentBody(use.call, target, use.index, (c, body, b) =>
            onlyRead(c, body, b, property),
        )
    );
}

/**
 * Whether one call provably leaves the argument at `index` unchanged: an
 * argument holding no object, `Object.keys`' argument, or a function's
 * parameter it writes nothing through. With `kept: "refused"`, a program
 * body must also keep none of it past the call (`parameterLeftIntact`);
 * what engine bodies keep stays `keptArguments`' question.
 */
export function callArgumentIsReadOnly(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
    kept: "allowed" | "refused" = "allowed",
): boolean {
    const argument = call.arguments[index];
    // `Math.hypot(a[0] - b[0], ...)` mentions the composite and hands the
    // callee a number: there is nothing to write through.
    if (
        argument !== undefined &&
        !typeCanCarryReference(checker.getTypeAtLocation(argument))
    )
        return true;
    const target = callTarget(checker, call);
    if (target.kind === "library")
        return libraryArgumentEffect(checker, call, index) === "reads";
    return (
        target.kind === "bodies" &&
        everyArgumentBody(
            call,
            target,
            index,
            kept === "refused" && !target.engine
                ? parameterLeftIntact
                : parameterIsReadOnly,
        )
    );
}

/**
 * Whether a function only reads the object its parameter `binding` holds
 * (`onlyRead`): a borrowed view or a lent copy of it cannot be told from
 * the object while the call runs.
 */
export function parameterOnlyRead(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
): boolean {
    return onlyRead(checker, fn, binding);
}

/**
 * Whether the callee a value is handed to as argument `index` of `call`
 * only reads it (`onlyRead`): a copy handed there lives for the call, and
 * cannot grow or outlive it through the callee.
 */
export function callOnlyReadsArgument(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
    property?: string,
): boolean {
    const target = callTarget(checker, call);
    return (
        target.kind === "bodies" &&
        everyArgumentBody(call, target, index, (c, body, binding) =>
            onlyRead(c, body, binding, property),
        )
    );
}

/**
 * Whether an engine function may write or keep the object a call hands it
 * at `index`: its pinned bodies do more than read it (`onlyRead`), or the
 * typing names none.
 */
export function engineArgumentWritten(
    checker: ts.TypeChecker,
    call: ts.CallExpression | ts.NewExpression,
    index: number,
): boolean {
    const target = callTarget(checker, call);
    return !(
        target.kind === "bodies" &&
        everyArgumentBody(call, target, index, onlyRead)
    );
}

/** The function a call runs when the program declares it. */
function programFunction(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
): ts.SignatureDeclaration | undefined {
    const declaration = calledDeclaration(checker, call);
    return declaration !== undefined &&
        !declaration.getSourceFile().isDeclarationFile &&
        ts.isFunctionLike(declaration)
        ? declaration
        : undefined;
}

/**
 * Whether a method call writes the object it is called on: a program
 * method whose body writes through `this` or hands it on
 * ({@link functionWritesThis}); a library method that writes a receiver of
 * its type ({@link libraryMethodWritesReceiver}).
 */
export function callWritesReceiver(
    checker: ts.TypeChecker,
    method: string,
    receiver: ts.Expression,
    call: ts.CallExpression,
    active?: Set<ts.Node>,
): boolean {
    const fn = programFunction(checker, call);
    return fn
        ? functionWritesThis(checker, fn, active)
        : libraryMethodWritesReceiver(checker, receiver, method);
}

/** @unjournaled Pure functions of the checked source, kept across replays. */
const thisWriters = new WeakMap<ts.Node, boolean>();

/**
 * Whether a function writes through `this` or hands it on: a write or a
 * writing method call on `this` or a member of it, its own or an arrow's
 * sharing it, a method of `this` that does, or `this` passed, stored or
 * returned rather than read through or compared.
 */
export function functionWritesThis(
    checker: ts.TypeChecker,
    declaration: ts.SignatureDeclaration,
    active = new Set<ts.Node>(),
): boolean {
    const known = thisWriters.get(declaration);
    if (known !== undefined) return known;
    const body = "body" in declaration ? declaration.body : undefined;
    if (!body || active.has(declaration)) return false;
    active.add(declaration);
    const isThis = (expression: ts.Expression): boolean =>
        referenceBases(expression).some(
            (base) => base.kind === ts.SyntaxKind.ThisKeyword,
        );
    const writes = someAnalysisNode(
        body,
        (node) => {
            if (node.kind === ts.SyntaxKind.ThisKeyword) {
                const position = outermostWrapper(node as ts.Expression);
                const parent = position.parent;
                if (
                    !(
                        isMemberAccess(parent) && parent.expression === position
                    ) &&
                    !(
                        ts.isBinaryExpression(parent) &&
                        equalityOperator(parent.operatorToken.kind) !==
                            undefined
                    )
                )
                    return true;
            }
            const sites = writeSites(node);
            if (sites.length > 0)
                return sites.some(({ target }) => isThis(target));
            const target = mutatingCallTarget(
                node,
                (callee) => namedMember(checker, callee),
                (method, receiver, call) =>
                    callWritesReceiver(checker, method, receiver, call, active),
                (call) => libraryWrittenArgument(checker, call),
            );
            return (
                target !== undefined &&
                typeCanCarryReference(checker.getTypeAtLocation(target)) &&
                isThis(target)
            );
        },
        // An ordinary function nested here has a `this` of its own.
        {
            skip: (node) =>
                node !== body &&
                ts.isFunctionLike(node) &&
                !ts.isArrowFunction(node),
            types: "skip",
        },
    );
    active.delete(declaration);
    // A write found holds whatever a cycle assumed; "none" only once no
    // query in progress was assumed to write nothing.
    if (writes || active.size === 0) thisWriters.set(declaration, writes);
    return writes;
}

/**
 * Whether calling the function a record's member `method` holds, through
 * the record, cannot reach the record as its `this`: every value an object
 * literal declares the member with is an arrow function, which has no
 * `this` of its own, or a function writing nothing through `this` and
 * handing none of it on (`functionWritesThis`).
 */
function memberCallLeavesReceiver(
    checker: ts.TypeChecker,
    receiver: ts.Expression,
    method: string,
): boolean {
    const declarations = checker.getPropertyOfType(
        checker.getNonNullableType(checker.getTypeAtLocation(receiver)),
        method,
    )?.declarations;
    return (
        declarations !== undefined &&
        declarations.length > 0 &&
        declarations.every((declaration) => {
            if (!ts.isObjectLiteralExpression(declaration.parent)) return false;
            const fn = ts.isMethodDeclaration(declaration)
                ? declaration
                : ts.isPropertyAssignment(declaration)
                  ? literalMemberFunction(checker, declaration.initializer)
                  : undefined;
            return (
                fn !== undefined &&
                (ts.isArrowFunction(fn) || !functionWritesThis(checker, fn))
            );
        })
    );
}

/** The function an object literal's member is initialized with, if it names one. */
function literalMemberFunction(
    checker: ts.TypeChecker,
    initializer: ts.Expression,
): ts.SignatureDeclaration | undefined {
    const value = unwrapExpression(initializer);
    return ts.isArrowFunction(value) || ts.isFunctionExpression(value)
        ? value
        : namedFunction(checker, value);
}

/**
 * Whether a function tests whether one of its parameters is present: a
 * comparison of the parameter with `null` or `undefined` in its body, or
 * the parameter passed whole to a program function that tests its own. A
 * caller whose argument binds it present (`bindsPresent`) answers that
 * test in the body it specializes.
 */
export function parameterPresenceTested(
    checker: ts.TypeChecker,
    parameter: ts.ParameterDeclaration,
    declaration: ts.SignatureDeclaration,
): boolean {
    let known = presenceTests.get(checker);
    if (!known) presenceTests.set(checker, (known = new WeakMap()));
    let answer = known.get(parameter);
    if (answer === undefined) {
        answer = presenceTestReached(checker, parameter, declaration, known);
        known.set(parameter, answer);
    }
    return answer;
}

/**
 * @unjournaled Pure functions of the checked source, kept across replays:
 * per checker, `parameterPresenceTested`'s answers.
 */
const presenceTests = new WeakMap<
    ts.TypeChecker,
    WeakMap<ts.ParameterDeclaration, boolean>
>();

/**
 * {@link parameterPresenceTested} from each reference to the parameter in
 * its function's body: a reached parameter in `visiting` adds nothing, and
 * one in `known` its answer.
 */
function presenceTestReached(
    checker: ts.TypeChecker,
    parameter: ts.ParameterDeclaration,
    declaration: ts.SignatureDeclaration,
    known: WeakMap<ts.ParameterDeclaration, boolean>,
    visiting = new Set<ts.ParameterDeclaration>(),
): boolean {
    const answer = known.get(parameter);
    if (answer !== undefined) return answer;
    if (visiting.has(parameter)) return false;
    visiting.add(parameter);
    const name = parameter.name;
    if (!ts.isIdentifier(name)) return false;
    const symbol = declaredSymbol(checker, name);
    const body = "body" in declaration ? declaration.body : undefined;
    if (!symbol || !body) return false;
    return (identifiersByName(body.getSourceFile()).get(name.text) ?? []).some(
        (reference) => {
            if (
                reference.pos < body.pos ||
                reference.end > body.end ||
                resolvedSymbol(checker, reference) !== symbol
            )
                return false;
            const operand = outermostWrapper(reference);
            const site = operand.parent;
            if (ts.isBinaryExpression(site))
                return nullishComparison(checker, site)?.tested === operand;
            if (!ts.isCallExpression(site)) return false;
            const index = site.arguments.indexOf(operand);
            const callee =
                index >= 0 ? calledFunction(checker, site) : undefined;
            const target = callee?.parameters[index];
            return (
                callee !== undefined &&
                target !== undefined &&
                !target.dotDotDotToken &&
                presenceTestReached(checker, target, callee, known, visiting)
            );
        },
    );
}

type ArgumentEffect = "intact" | "returned" | "changed";

/** Per key path into the parameter (its `JSON` text), the answers so far. */
const argumentEffectMemos = new KeyedPredicateMemo<ArgumentEffect>("intact");

/**
 * What a function does, at any time, to the object at key path `at` of
 * a parameter binding (the binding's own object when empty): `intact` --
 * no write, deletion, rebinding, store, escape or storing method reaches
 * it, and every program callee it is handed to leaves it intact or returns
 * it (the uses of that result are this binding's derived uses);
 * `returned` -- the same, except the function's own return may be the
 * object; `changed` otherwise. A use of another member of the parameter
 * does not reach the object; a use of a record holding it does, at the
 * rest of its path. Unlike `parameterLeftIntact`, a deferred use counts as
 * any other: what a later run does is what this asks.
 */
function parameterArgumentEffect(
    checker: ts.TypeChecker,
    fn: EffectFunction,
    binding: ts.Identifier,
    at: KeyPath = [],
): ArgumentEffect {
    const memo = argumentEffectMemos.for(JSON.stringify(at));
    return memo.answer(checker, binding, () => {
        const effects = parameterEffects(checker, fn, binding);
        if (!effects.analyzable) return "changed";
        let returned = false;
        for (const use of effects.uses) {
            const object =
                use.kind === "write"
                    ? use.path.slice(0, -1)
                    : use.kind === "method" && use.memberOnly
                      ? // A call of the function a member holds reaches it;
                        // a write replacing the member is one of the object
                        // holding it, which reaches every member.
                        boundedKeyPath([...use.path, use.method])
                      : use.path;
            const length = Math.min(object.length, at.length);
            // A use of another member leaves this object as it is.
            if (
                !object
                    .slice(0, length)
                    .every((part, index) => keysMayMatch(part, at[index]!))
            )
                continue;
            // The path from the used object down to this one.
            const below = at.slice(object.length);
            switch (use.kind) {
                case "returned":
                    if (use.derived || use.nested) return "changed";
                    returned = true;
                    break;
                case "argument":
                    if (
                        use.spread ||
                        ts.isNewExpression(use.call) ||
                        callArgumentEffect(checker, use.call, use.index, [
                            ...use.at,
                            ...below,
                        ]) === "changed"
                    )
                        return "changed";
                    break;
                default:
                    if (!useLeavesIntact(checker, use)) return "changed";
            }
        }
        return returned ? "returned" : "intact";
    });
}

/**
 * What a call does, at any time, to the object at key path `at` of the
 * argument at `index` (`parameterArgumentEffect`): a default-library
 * callee only reading and keeping none leaves it intact; any callee the
 * program does not hold changes it.
 */
export function callArgumentEffect(
    checker: ts.TypeChecker,
    call: ts.CallExpression,
    index: number,
    at: KeyPath = [],
): ArgumentEffect {
    const target = callTarget(checker, call);
    if (target.kind === "library")
        return libraryCallLeavesIntact(checker, call, index)
            ? "intact"
            : "changed";
    if (target.kind !== "bodies") return "changed";
    let returned = false;
    const agree = everyArgumentBody(
        call,
        target,
        index,
        (bodyChecker, body, binding) => {
            const effect = parameterArgumentEffect(
                bodyChecker,
                body,
                binding,
                at,
            );
            if (effect === "returned") returned = true;
            return effect !== "changed";
        },
    );
    return !agree ? "changed" : returned ? "returned" : "intact";
}

/**
 * Whether no write the program can make reaches the member at key path `at`
 * of the object a function's local `const` holds, nor what that member
 * holds: the function and every callee it hands the object to leave it
 * intact at any time (`parameterArgumentEffect`), and the function does not
 * return it to a caller that could write it.
 */
export function bindingSubtreeIntact(
    checker: ts.TypeChecker,
    declaration: ts.VariableDeclaration,
    at: KeyPath,
): boolean {
    const fn = ts.findAncestor(declaration.parent, isEffectFunction);
    if (
        !fn ||
        !ts.isIdentifier(declaration.name) ||
        variableKind(declaration) !== "const"
    )
        return false;
    return (
        parameterArgumentEffect(checker, fn, declaration.name, at) === "intact"
    );
}
