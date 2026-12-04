import ts from "typescript";
import { forEachAnalysisNode } from "./analysis-walk.js";
import { forEachReturn } from "./loop-control.js";
import type {
    ExecutedArgument,
    ExecutedResult,
} from "./executed-application-function.js";
import {
    declaredInDefaultLibrary,
    resolvedSymbol,
    parameterInput,
    libraryName,
    calledDeclaration,
    calledFunction,
    namedMember,
    libraryStaticMember,
} from "./symbols.js";
import { readOnlyDataMethods } from "./receiver-methods.js";
import { callWritesReceiver } from "./parameter-effects.js";
import {
    declarationNamed,
    outermostWrapper,
    referenceBases,
    unwrapExpression,
    writeSites,
    referenceSite,
    accessKey,
    keyIndex,
    patternSlots,
    type PatternSlot,
    testsTruthinessOnly,
    functionOfDeclaration,
    hasExportModifier,
    isSupportedFunction,
    type SupportedFunction,
    type WriteKind,
    variableKind,
    valueConsumer,
    yieldedOperands,
    ANY_KEY,
} from "./syntax.js";
import { pathStartsWith, type KeyPath } from "./projections.js";
import {
    typeCanCarryReference,
    unionMembers,
} from "./type-facts.js";
import { bindingRebinds, fileRebinds } from "./binding-rebinds.js";
import { literalHeldValuesAt } from "./kept-values.js";
import { aliasSites, type AliasSite } from "./user-functions.js";



interface Origin {
    expression: ts.Expression;
    projection: KeyPath;
    environment: Environment;
    /** A parameter the call omits, without a default: undefined. */
    absent?: true;
}
type Environment = ReadonlyMap<ts.Symbol, Origin>;






/**
 * An array method call that stores no element the array did not hold: one
 * that only removes (`pop()`, `shift()`, a `splice` inserting none) or
 * only reorders (`sort`, `reverse`, `copyWithin`).
 */
function storesNoNewElement(
    checker: ts.TypeChecker,
    method: { readonly name: string; readonly expression: ts.Expression },
    call: ts.CallExpression,
): boolean {
    const receiver = checker.getTypeAtLocation(method.expression);
    return (
        (checker.isArrayType(receiver) || checker.isTupleType(receiver)) &&
        !call.arguments.some(ts.isSpreadElement) &&
        (((method.name === "pop" || method.name === "shift") &&
            call.arguments.length === 0) ||
            (method.name === "splice" && call.arguments.length <= 2) ||
            method.name === "sort" ||
            method.name === "reverse" ||
            method.name === "copyWithin")
    );
}

/** An arrow function or a function expression. */
function isFunctionLiteral(
    node: ts.Node,
): node is ts.ArrowFunction | ts.FunctionExpression {
    return ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

/**
 * The function literals a function returns when every completion returns
 * one: an arrow's expression body, or each `return`'s value.
 */
function returnedFunctionLiterals(
    fn: SupportedFunction,
): readonly (ts.ArrowFunction | ts.FunctionExpression)[] | undefined {
    if (!fn.body) return undefined;
    if (!ts.isBlock(fn.body)) {
        const body = unwrapExpression(fn.body);
        return isFunctionLiteral(body) ? [body] : undefined;
    }
    const returned: (ts.ArrowFunction | ts.FunctionExpression)[] = [];
    let other = false;
    forEachReturn([fn.body], (statement) => {
        const value =
            statement.expression && unwrapExpression(statement.expression);
        if (value && isFunctionLiteral(value)) returned.push(value);
        else other = true;
    });
    return other || returned.length === 0 ? undefined : returned;
}

/** A named function no code calls or reads: it never runs, so it binds nothing. */
function neverRuns(
    graph: SourceGraph,
    owner: ts.SignatureDeclaration,
): boolean {
    return (
        (ts.isFunctionDeclaration(owner) ||
            ((ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) &&
                ts.isVariableDeclaration(owner.parent) &&
                owner.parent.initializer === owner)) &&
        (graph.calls.get(owner) ?? []).length === 0 &&
        !graph.escaped.has(owner)
    );
}

interface SourceGraph {
    readonly calls: ReadonlyMap<
        SupportedFunction,
        readonly ts.CallExpression[]
    >;
    /** The values a binding's rebinds store (`storedValue`), by the binding. */
    readonly writes: ReadonlyMap<ts.Symbol, readonly ts.Expression[]>;
    /**
     * Bindings a rebind that stores no readable value reaches (`x += 1`,
     * `x++`, a pattern leaf, a loop target): what they hold is unknown, and
     * no object is written.
     */
    readonly rebound: ReadonlySet<ts.Symbol>;
    /** Bindings whose held object some write reaches. */
    readonly mutated: ReadonlySet<ts.Symbol>;
    /**
     * Plain `x.a[i].b = v` writes into a binding's object graph, by the
     * binding: the path the write reaches and the value it stores.
     */
    readonly memberWrites: ReadonlyMap<ts.Symbol, readonly MemberWrite[]>;
    /** Mutated bindings some write other than a recorded member write reaches. */
    readonly otherwiseMutated: ReadonlySet<ts.Symbol>;
    /** Local Maps whose every value the source writes visibly. */
    readonly registries: ReadonlyMap<ts.Symbol, MapRegistry>;
    /** Functions some code reads as a value, so calls may reach them unseen. */
    readonly escaped: ReadonlySet<SupportedFunction>;
    /**
     * `builtRecordMethods` answers, by the const holding the record and the
     * member: a function of the checked program, filled as it is asked.
     */
    readonly builtMethods: Map<
        ts.VariableDeclaration,
        Map<string, readonly SupportedFunction[] | undefined>
    >;
    /**
     * `executed` runs, by the call and the data its bindings held
     * (`HeldData.key`): a function of the checked program and that data,
     * filled as it is asked. Undefined: the run refuses.
     */
    readonly executed: Map<
        ts.CallExpression,
        Map<string, ExecutedResult | undefined>
    >;
    /**
     * The packaged documents held data reads, parsed, by URL: a function of
     * the checked program and its package. Undefined: none, or not JSON.
     */
    readonly documents: Map<
        string,
        { readonly value: ExecutedArgument } | undefined
    >;
}




interface MemberWrite {
    readonly path: KeyPath;
    /** Absent: a write whose value the source does not spell (a method writing its receiver). */
    readonly value?: ts.Expression;
}

/** `to`'s object at `toPath` is the aliasing binding's at `fromPath`. */
interface AliasEdge {
    readonly to: ts.Symbol;
    readonly fromPath: KeyPath;
    readonly toPath: KeyPath;
}

/** Deeper alias paths count as a write the target cannot read: aliases may cycle. */
const maxAliasPath = 8;

/**
 * The value a write leaves in its target where this domain can read it: what
 * `=` stores, or what a logical assignment (`??=`, `||=`, `&&=`) stores on
 * the runs that store, the target keeping its own on the others.
 */
function storedValue(
    kind: WriteKind,
    stored: ts.Expression | undefined,
): ts.Expression | undefined {
    return kind === "assign" || kind === "logical" ? stored : undefined;
}




/** The step a key takes: itself, or any element for an index or a run-time key. */
function keyStep(key: string | undefined): string {
    return key === undefined || keyIndex(key) !== undefined ? ANY_KEY : key;
}




/** The step an access takes. */
function memberStep(
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
): string {
    return keyStep(accessKey(access));
}

/** A binding: a name, or a class's private field read through any instance. */
type Binding = ts.Identifier | ts.PrivateIdentifier;

/**
 * The private field an access reads (`this.#queue`, `other.#queue`): a
 * binding of its class, which only the class body reads or writes.
 */
function privateField(node: ts.Node): ts.PrivateIdentifier | undefined {
    return ts.isPropertyAccessExpression(node) &&
        ts.isPrivateIdentifier(node.name)
        ? node.name
        : undefined;
}

/** The binding an expression is as a whole: a name or a private field. */
function namedBinding(expression: ts.Expression): Binding | undefined {
    const node = unwrapExpression(expression);
    return ts.isIdentifier(node) ? node : privateField(node);
}

/**
 * The bindings holding the objects `expression` evaluates to or into
 * (`referenceBases`), a private field holding what is read through it.
 */
function heldBindings(expression: ts.Expression): Binding[] {
    return referenceBases(
        expression,
        unwrapExpression,
        (access) => privateField(access) !== undefined,
    ).flatMap((base) => {
        const binding = namedBinding(base);
        return binding ? [binding] : [];
    });
}

/** The slot of `pattern` that `element` fills. */
function slotOf(
    pattern:
        | ts.BindingPattern
        | ts.ObjectLiteralExpression
        | ts.ArrayLiteralExpression,
    element: ts.Node,
): PatternSlot | undefined {
    return patternSlots(pattern).find((slot) => slot.element === element);
}

/**
 * The step one element of a pattern takes below what the pattern reads:
 * none for a rest, any member for a computed key. `patternSource` reads
 * the same slots but refuses those two.
 */
function patternStep(
    pattern:
        | ts.BindingPattern
        | ts.ObjectLiteralExpression
        | ts.ArrayLiteralExpression,
    element: ts.Node,
): KeyPath {
    const read = slotOf(pattern, element)?.read;
    return read?.kind === "member" ? [keyStep(read.key)] : [];
}

/**
 * The path below what its alias site reads at which a name holds its value
 * (`AliasSite.holds`): none for the value itself, each pattern level's step
 * for a pattern leaf, under any element for a loop's element.
 */
function aliasPath(name: ts.Identifier, holds: AliasSite["holds"]): KeyPath {
    if (holds === "value" || holds === "returned") return [];
    const path: string[] = [];
    for (let node: ts.Node = name; ;) {
        const parent = node.parent;
        const declared = declarationNamed(node);
        if (declared && ts.isBindingElement(declared)) {
            path.unshift(...patternStep(declared.parent, declared));
            node = declared.parent;
        } else if (
            ts.isObjectLiteralExpression(parent) ||
            ts.isArrayLiteralExpression(parent)
        ) {
            path.unshift(...patternStep(parent, node));
            node = parent;
        } else if (
            // An assigned pattern's element around its target: a property
            // (`{ a: x }`, `{ x }`), a default (`[x = 1]`), a rest (`[...xs]`).
            ts.isShorthandPropertyAssignment(parent) ||
            (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
            (ts.isBinaryExpression(parent) &&
                parent.left === node &&
                parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
                (ts.isArrayLiteralExpression(parent.parent) ||
                    ts.isPropertyAssignment(parent.parent))) ||
            ts.isSpreadElement(parent) ||
            ts.isSpreadAssignment(parent)
        )
            node = parent;
        // A loop's name (`for (const x of xs)`) and an assigned loop target
        // (`for (x of xs)`) take each element.
        else
            return holds === "element" ||
                (ts.isForOfStatement(parent) && parent.initializer === node)
                ? [ANY_KEY, ...path]
                : path;
    }
}

/**
 * The path `target` writes below each root binding it may write, when every
 * key is plain: a selection root (`(c ? a : b).url`) writes below each
 * operand it yields. Empty when any root is not a plain binding.
 */
function memberWritePaths(
    target: ts.Expression,
): { root: Binding; path: KeyPath }[] {
    const path: string[] = [];
    let node = unwrapExpression(target);
    while (
        ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node)
    ) {
        const field = privateField(node);
        if (field) return path.length > 0 ? [{ root: field, path }] : [];
        path.unshift(memberStep(node));
        node = unwrapExpression(node.expression);
    }
    if (path.length === 0) return [];
    const roots = yieldedOperands(node).map(({ operand }) => operand);
    return roots.every(ts.isIdentifier)
        ? roots.map((root) => ({ root, path }))
        : [];
}

/**
 * Whether a name only declares, re-exports or directly calls its function;
 * `m.f` through a namespace import is the use its access makes.
 */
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

function directFunctionUse(node: ts.Identifier): boolean {
    const site = referenceSite(node);
    return (
        site === undefined ||
        ts.isExportSpecifier(node.parent) ||
        (ts.isCallExpression(site.parent) && site.parent.expression === site)
    );
}

/**
 * A `const m = new Map()` no other code reaches: its values are the
 * `m.set(k, v)` arguments, and the elements of array values also include
 * what `m.get(k).push(...)` appends. A Map passed, returned or stored
 * elsewhere, or an array value written any other way, has no registry.
 */
interface MapRegistry {
    readonly values: readonly ts.Expression[];
    readonly pushed: readonly ts.Expression[];
    /** The iterable of `[key, value]` entries the Map was constructed from. */
    readonly entries?: ts.Expression;
}

/** Methods that read a Map or shrink it; `set` and `get` are classified. */
const mapReads = new Set([
    "has",
    "size",
    "keys",
    "values",
    "entries",
    "forEach",
    "delete",
    "clear",
]);

function isLibraryMap(checker: ts.TypeChecker, node: ts.Node): boolean {
    const symbol = checker.getNonNullableType(
        checker.getTypeAtLocation(node),
    ).symbol;
    return libraryName(symbol) === "Map";
}

/**
 * Classifies how an array a registry's `get` returned is used: reads keep
 * it closed and `push` arguments join its elements. False when it escapes.
 */
function classifyRegistryArray(
    checker: ts.TypeChecker,
    node: ts.Expression,
    pushed: ts.Expression[],
    depth = 0,
): boolean {
    const use = outermostWrapper(node, { branches: "objects" });
    const parent = use.parent;
    if (ts.isForOfStatement(parent) && parent.expression === use) return true;
    if (ts.isSpreadElement(parent)) return true;
    if (testsTruthinessOnly(use)) return true;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === use) {
        const method = parent.name.text;
        if (method === "push") {
            const call = parent.parent;
            if (!ts.isCallExpression(call) || call.expression !== parent)
                return false;
            pushed.push(...call.arguments);
            return true;
        }
        return method === "length" || readOnlyDataMethods.has(method);
    }
    if (
        depth === 0 &&
        ts.isVariableDeclaration(parent) &&
        parent.initializer === use &&
        ts.isIdentifier(parent.name) &&
        variableKind(parent.parent) === "const"
    ) {
        const alias = resolvedSymbol(checker, parent.name);
        if (!alias) return false;
        let closed = true;
        const scope = parent.parent.parent.parent;
        const visit = (child: ts.Node): void => {
            if (!closed) return;
            if (
                ts.isIdentifier(child) &&
                referenceSite(child) !== undefined &&
                resolvedSymbol(checker, child) === alias
            ) {
                closed = classifyRegistryArray(
                    checker,
                    child,
                    pushed,
                    depth + 1,
                );
                return;
            }
            ts.forEachChild(child, visit);
        };
        visit(scope);
        return closed;
    }
    return false;
}

/** The registry `declaration` declares, when every reference keeps it closed. */
function mapRegistry(
    checker: ts.TypeChecker,
    declaration: ts.VariableDeclaration,
): MapRegistry | undefined {
    if (
        !ts.isIdentifier(declaration.name) ||
        variableKind(declaration.parent) !== "const" ||
        !declaration.initializer
    )
        return undefined;
    const initializer = unwrapExpression(declaration.initializer);
    if (
        !ts.isNewExpression(initializer) ||
        (initializer.arguments?.length ?? 0) > 1 ||
        !isLibraryMap(checker, declaration.name)
    )
        return undefined;
    const entries = initializer.arguments?.[0];
    const statement = declaration.parent.parent;
    if (ts.isVariableStatement(statement) && hasExportModifier(statement))
        return undefined;
    const symbol = resolvedSymbol(checker, declaration.name);
    if (!symbol) return undefined;
    const values: ts.Expression[] = [];
    const pushed: ts.Expression[] = [];
    let closed = true;
    const visit = (child: ts.Node): void => {
        if (!closed) return;
        if (
            ts.isIdentifier(child) &&
            referenceSite(child) !== undefined &&
            resolvedSymbol(checker, child) === symbol
        ) {
            const parent = child.parent;
            if (
                !ts.isPropertyAccessExpression(parent) ||
                parent.expression !== child
            ) {
                // Handed out as a `ReadonlyMap`, it is only read there.
                closed = handedAsReadonlyMap(checker, child);
                return;
            }
            const method = parent.name.text;
            const call = parent.parent;
            const called =
                ts.isCallExpression(call) && call.expression === parent;
            if (method === "set" && called && call.arguments.length === 2) {
                // `set` returns the Map itself; a chained or stored result
                // is another reference this walk does not follow.
                values.push(call.arguments[1]!);
                closed = ts.isExpressionStatement(
                    outermostWrapper(call).parent,
                );
            } else if (method === "get" && called) {
                // Only an array a read hands out can gain elements unseen.
                const held = checker.getNonNullableType(
                    checker.getTypeAtLocation(call),
                );
                closed =
                    (!checker.isArrayType(held) &&
                        !checker.isTupleType(held)) ||
                    classifyRegistryArray(checker, call, pushed);
            } else closed = mapReads.has(method);
            return;
        }
        ts.forEachChild(child, visit);
    };
    visit(declaration.parent.parent.parent);
    return closed
        ? { values, pushed, ...(entries ? { entries } : {}) }
        : undefined;
}

/**
 * Whether a Map's name is given where the place it fills is declared a
 * `ReadonlyMap`: a property's value (a shorthand's name too), an argument,
 * a returned or assigned value.
 */
function handedAsReadonlyMap(
    checker: ts.TypeChecker,
    reference: ts.Identifier,
): boolean {
    const parent = reference.parent;
    // A shorthand's name has no contextual type of its own: the literal's
    // property of that name declares its place. An async function's
    // returned value is also contextually a promise of it.
    const shorthand = ts.isShorthandPropertyAssignment(parent);
    const contextual = checker.getContextualType(
        shorthand ? parent.parent : reference,
    );
    if (!contextual) return false;
    const declared = shorthand
        ? unionMembers(contextual).flatMap((member) => {
              const place = member.getProperty(reference.text);
              return place
                  ? [checker.getTypeOfSymbolAtLocation(place, reference)]
                  : [];
          })
        : unionMembers(contextual).filter(
              (member) =>
                  !["Promise", "PromiseLike"].includes(
                      libraryName(member) ?? "",
                  ),
          );
    return (
        declared.length > 0 &&
        declared.every(
            (place) =>
                declaredInDefaultLibrary(place.symbol) &&
                libraryName(place) === "ReadonlyMap",
        )
    );
}

// Source facts outlive emission attempts, but never retain a lowering context.
const sourceGraphs = new WeakMap<ts.TypeChecker, SourceGraph>();

function isLibraryObject(checker: ts.TypeChecker, type: ts.Type): boolean {
    return (
        declaredInDefaultLibrary(type.symbol) &&
        !checker.isArrayType(type) &&
        !checker.isTupleType(type)
    );
}

function sourceGraph(
    checker: ts.TypeChecker,
    sourceFiles: readonly ts.SourceFile[],
): SourceGraph {
    const cached = sourceGraphs.get(checker);
    if (cached) return cached;

    const calls = new Map<SupportedFunction, ts.CallExpression[]>();
    const registries = new Map<ts.Symbol, MapRegistry>();
    const memberWrites = new Map<ts.Symbol, MemberWrite[]>();
    const otherwiseMutated = new Set<ts.Symbol>();
    const escaped = new Set<SupportedFunction>();
    // An object literal's methods implement the members of the type it is
    // written as (`return { show() {} }` from a function typed `Toast`):
    // calls through that type's member reach them.
    const implementations = new Map<ts.Node, SupportedFunction[]>();
    const implement = (
        member: ts.Node,
        functions: readonly SupportedFunction[],
    ): void => {
        implementations.set(member, [
            ...(implementations.get(member) ?? []),
            ...functions,
        ]);
    };
    // A `let` annotated with a function type: calls through it reach every
    // function literal it holds (settled after the walk, with its writes).
    const annotatedFunctionBindings: {
        declaration: ts.VariableDeclaration;
        name: ts.Identifier;
    }[] = [];
    const memberCalls: [ts.Node, ts.CallExpression][] = [];
    const writes = new Map<ts.Symbol, ts.Expression[]>();
    const rebound = new Set<ts.Symbol>();
    const mutated = new Set<ts.Symbol>();
    const aliases = new Map<ts.Symbol, AliasEdge[]>();
    // Where a source expression holds a binding's object: what a literal holds
    // sits under its key, and an access chain is its root's object at its path.
    const heldPaths = (
        source: ts.Expression,
        add: (root: Binding, fromPath: KeyPath, toPath: KeyPath) => void,
    ): void => {
        for (const { value, path } of [
            { value: source, path: [] },
            ...literalHeldValuesAt(source),
        ]) {
            if (!typeCanCarryReference(checker.getTypeAtLocation(value)))
                continue;
            const chains = memberWritePaths(value);
            for (const base of heldBindings(value))
                add(
                    base,
                    path,
                    chains.find((chain) => chain.root === base)?.path ?? [],
                );
        }
    };
    // A name inside what it reads (a pattern leaf, a loop's element) holds
    // an object `below` the source's own path.
    const alias = (
        target: ts.Node,
        source: ts.Expression,
        below: KeyPath = [],
    ): void => {
        const type = checker.getNonNullableType(
            checker.getTypeAtLocation(target),
        );
        if (!(type.flags & (ts.TypeFlags.Object | ts.TypeFlags.TypeParameter)))
            return;
        // Native object mutations do not mutate the containing authored record.
        if (isLibraryObject(checker, type)) return;
        const from = resolvedSymbol(checker, target);
        if (!from) return;
        // Every binding the source's value can come from: a selection's
        // operands, and what a literal holds.
        heldPaths(source, (root, fromPath, toPath) => {
            const to = resolvedSymbol(checker, root);
            if (!to) return;
            const edges = aliases.get(from) ?? [];
            edges.push({
                to,
                fromPath,
                toPath: [...toPath, ...below],
            });
            aliases.set(from, edges);
        });
    };
    // The symbol of each root a member write writes, or none when one has none.
    const resolvedWrites = (
        written: readonly { root: Binding; path: KeyPath }[],
    ): { symbol: ts.Symbol; path: KeyPath }[] | undefined => {
        const resolved = written.flatMap(({ root, path }) => {
            const symbol = resolvedSymbol(checker, root);
            return symbol ? [{ symbol, path }] : [];
        });
        return resolved.length > 0 && resolved.length === written.length
            ? resolved
            : undefined;
    };
    // A member write of a resolved root: the binding is mutated there.
    const writeMember = (
        symbol: ts.Symbol,
        ...writes: readonly MemberWrite[]
    ): void => {
        mutated.add(symbol);
        const list = memberWrites.get(symbol) ?? [];
        list.push(...writes);
        memberWrites.set(symbol, list);
    };
    // Every binding a write can reach: a selection writes through each operand.
    const mutate = (expression: ts.Expression): void => {
        for (const root of heldBindings(expression)) {
            const symbol = resolvedSymbol(checker, root);
            if (symbol) {
                mutated.add(symbol);
                otherwiseMutated.add(symbol);
            }
        }
    };
    const recordCall = (
        declaration: SupportedFunction,
        call: ts.CallExpression,
    ): void => {
        const sites = calls.get(declaration) ?? [];
        sites.push(call);
        calls.set(declaration, sites);
        declaration.parameters.forEach((parameter, index) => {
            const input = parameterInput(checker, call, declaration, index);
            if (!ts.isIdentifier(parameter.name)) return;
            if (input.kind === "argument")
                alias(parameter.name, input.argument);
            // A spread tuple's element is held one element below it.
            else if (input.kind === "element")
                alias(parameter.name, input.spread, [ANY_KEY]);
        });
    };
    for (const source of sourceFiles) {
        forEachAnalysisNode(
            source,
            (node) => {
                if (ts.isIdentifier(node) && !directFunctionUse(node)) {
                    const declaration = resolvedSymbol(
                        checker,
                        node,
                    )?.valueDeclaration;
                    const used =
                        declaration && functionOfDeclaration(declaration);
                    const slots = used && functionSlots(checker, node);
                    if (slots)
                        for (const slot of slots) implement(slot, [used]);
                    else if (used) escaped.add(used);
                }
                // A name a declaration, pattern, loop or assignment binds
                // holds what it reads.
                for (const { name, source, holds } of aliasSites(node))
                    if (holds !== "returned")
                        alias(name, source, aliasPath(name, holds));
                // A function annotated to return a function type: calls typed
                // by that type reach the literals it returns, when it returns
                // nothing else.
                if (
                    isSupportedFunction(node) &&
                    node.type &&
                    ts.isFunctionTypeNode(node.type)
                ) {
                    const returned = returnedFunctionLiterals(node);
                    if (returned) implement(node, returned);
                }
                if (
                    ts.isVariableDeclaration(node) &&
                    ts.isIdentifier(node.name) &&
                    node.type &&
                    ts.isFunctionTypeNode(node.type) &&
                    variableKind(node) === "let"
                )
                    annotatedFunctionBindings.push({
                        declaration: node,
                        name: node.name,
                    });
                if (
                    ts.isVariableDeclaration(node) &&
                    ts.isIdentifier(node.name) &&
                    node.initializer
                ) {
                    const registry = mapRegistry(checker, node);
                    const symbol =
                        registry && resolvedSymbol(checker, node.name);
                    if (registry && symbol) registries.set(symbol, registry);
                }
                if (ts.isObjectLiteralExpression(node)) {
                    const type = checker.getContextualType(node);
                    for (const property of node.properties) {
                        if (
                            !(
                                ts.isMethodDeclaration(property) ||
                                ts.isPropertyAssignment(property)
                            ) ||
                            !ts.isIdentifier(property.name)
                        )
                            continue;
                        const implementation = ts.isMethodDeclaration(property)
                            ? property
                            : ts.isArrowFunction(property.initializer) ||
                                ts.isFunctionExpression(property.initializer)
                              ? property.initializer
                              : undefined;
                        if (!implementation) continue;
                        const member = type?.getProperty(property.name.text);
                        for (const signature of member?.declarations ?? [])
                            if (
                                ts.isMethodSignature(signature) ||
                                ts.isPropertySignature(signature)
                            )
                                implement(signature, [implementation]);
                    }
                }
                if (ts.isCallExpression(node)) {
                    const declaration = calledFunction(checker, node);
                    const signature = calledDeclaration(checker, node);
                    if (!declaration && signature) {
                        // A property typed as a function type resolves to
                        // that type's signature; the member names it, the
                        // called property's own declaration where its
                        // type is named (`show: Sink`).
                        const member = ts.isFunctionTypeNode(signature)
                            ? signature.parent
                            : signature;
                        memberCalls.push([member, node]);
                        const called = namedMember(
                            checker,
                            unwrapExpression(node.expression),
                        );
                        for (const slot of (called &&
                            resolvedSymbol(checker, called.key)
                                ?.declarations) ??
                            [])
                            if (
                                slot !== member &&
                                (ts.isMethodSignature(slot) ||
                                    ts.isPropertySignature(slot))
                            )
                                memberCalls.push([slot, node]);
                    }
                    if (declaration) recordCall(declaration, node);
                    const callee = unwrapExpression(node.expression);
                    // A call through a rebindable binding typed by a function
                    // type resolves to that type: the function it held runs
                    // unseen.
                    const binding = ts.isIdentifier(callee)
                        ? resolvedSymbol(checker, callee)?.valueDeclaration
                        : undefined;
                    const named = binding && functionOfDeclaration(binding);
                    if (named && named !== declaration) escaped.add(named);
                    // `xs.push(v)`, `xs.unshift(v)` and `xs.splice(i, n, v)`
                    // store elements: plain writes at the array's element path
                    // (a spread argument writes each element it spreads).
                    const method = namedMember(checker, callee);
                    const inserted =
                        method?.name === "push" || method?.name === "unshift"
                            ? node.arguments
                            : method?.name === "splice" &&
                                node.arguments.length > 2 &&
                                !node.arguments
                                    .slice(0, 2)
                                    .some(ts.isSpreadElement)
                              ? node.arguments.slice(2)
                              : undefined;
                    const receiver =
                        method && inserted
                            ? unwrapExpression(method.expression)
                            : undefined;
                    const whole = receiver && namedBinding(receiver);
                    const stored = receiver
                        ? resolvedWrites(
                              whole
                                  ? [{ root: whole, path: [] }]
                                  : memberWritePaths(receiver),
                          )
                        : undefined;
                    if (
                        stored &&
                        checker.isArrayType(
                            checker.getTypeAtLocation(receiver!),
                        )
                    ) {
                        for (const { symbol, path } of stored)
                            writeMember(
                                symbol,
                                ...(inserted ?? []).map((value) => ({
                                    path: [...path, ANY_KEY],
                                    value,
                                })),
                            );
                    } else if (
                        method &&
                        storesNoNewElement(checker, method, node)
                    ) {
                        // Removing or reordering elements stores no value
                        // the array's elements did not already hold.
                    } else if (
                        method &&
                        callWritesReceiver(
                            checker,
                            method.name,
                            method.expression,
                            node,
                        )
                    ) {
                        // A method writing a member's object writes only
                        // under that member's path.
                        const written = ts.isIdentifier(
                            unwrapExpression(method.expression),
                        )
                            ? undefined
                            : resolvedWrites(
                                  memberWritePaths(
                                      unwrapExpression(method.expression),
                                  ),
                              );
                        if (written)
                            for (const { symbol, path } of written)
                                writeMember(symbol, {
                                    path: [...path, ANY_KEY],
                                });
                        else mutate(method.expression);
                    }
                }
                for (const { target, kind, stored } of writeSites(node)) {
                    // A name's own rebinds come from fileRebinds below.
                    if (ts.isIdentifier(target)) continue;
                    // Setting an array's length removes elements or leaves
                    // holes: it stores no value the elements did not hold.
                    const access = unwrapExpression(target);
                    if (
                        ts.isPropertyAccessExpression(access) &&
                        access.name.text === "length" &&
                        checker.isArrayType(
                            checker.getTypeAtLocation(access.expression),
                        )
                    )
                        continue;
                    // A private field's are the writes storing a value it
                    // can read, each one holding what it stores; any other
                    // leaves it unknown.
                    const field = privateField(access);
                    const fieldSymbol = field && resolvedSymbol(checker, field);
                    const value = storedValue(kind, stored);
                    if (field && fieldSymbol) {
                        if (value) {
                            const values = writes.get(fieldSymbol) ?? [];
                            values.push(value);
                            writes.set(fieldSymbol, values);
                            alias(field, value);
                        } else rebound.add(fieldSymbol);
                        continue;
                    }
                    // A write that stores no readable value (`x.a.b++`)
                    // leaves the member it writes unknown, and the rest of
                    // the binding as it was.
                    const written = resolvedWrites(memberWritePaths(target));
                    if (written)
                        for (const { symbol, path } of written)
                            writeMember(
                                symbol,
                                value ? { path, value } : { path },
                            );
                    else mutate(target);
                }
            },
            { types: "skip" },
        );
        for (const [symbol, sites] of fileRebinds(checker, source))
            for (const { kind, stored } of sites) {
                const value = storedValue(kind, stored);
                if (value) {
                    const values = writes.get(symbol) ?? [];
                    values.push(value);
                    writes.set(symbol, values);
                } else rebound.add(symbol);
            }
    }
    for (const { declaration, name } of annotatedFunctionBindings) {
        const symbol = resolvedSymbol(checker, name);
        if (!symbol || mutated.has(symbol) || rebound.has(symbol)) continue;
        const held = [
            ...(declaration.initializer ? [declaration.initializer] : []),
            ...(writes.get(symbol) ?? []),
        ].map((value) => unwrapExpression(value));
        const literals = held.filter(isFunctionLiteral);
        if (literals.length === held.length) implement(declaration, literals);
    }
    for (const [member, call] of memberCalls)
        for (const implementation of implementations.get(member) ?? [])
            recordCall(implementation, call);
    // A write through an alias reaches each target at the path the alias
    // holds it: inside the held object, under the target's own path there;
    // a write the source does not spell, there as one the target cannot
    // read either.
    const pending = [...mutated];
    const reached = new Map<ts.Symbol, Set<string>>();
    const reach = (target: ts.Symbol, write: MemberWrite): void => {
        // Already unknown as a whole.
        if (otherwiseMutated.has(target)) return;
        if (write.path.length === 0 || write.path.length > maxAliasPath) {
            otherwiseMutated.add(target);
            mutated.add(target);
            pending.push(target);
            return;
        }
        const seen = reached.get(target) ?? new Set<string>();
        const key = `${write.path.join("\u0000")}\u0001${
            write.value
                ? `${write.value.getSourceFile().fileName}:${write.value.pos}`
                : ""
        }`;
        if (seen.has(key)) return;
        seen.add(key);
        reached.set(target, seen);
        mutated.add(target);
        const list = memberWrites.get(target) ?? [];
        list.push(write);
        memberWrites.set(target, list);
        pending.push(target);
    };
    for (let index = 0; index < pending.length; index++) {
        const source = pending[index]!;
        const writes = memberWrites.get(source);
        const unread = otherwiseMutated.has(source) || !writes;
        for (const edge of aliases.get(source) ?? []) {
            if (unread) reach(edge.to, { path: edge.toPath });
            for (const write of writes ?? [])
                if (
                    write.path.length > edge.fromPath.length &&
                    pathStartsWith(write.path, edge.fromPath)
                )
                    reach(edge.to, {
                        path: [
                            ...edge.toPath,
                            ...write.path.slice(edge.fromPath.length),
                        ],
                        ...(write.value ? { value: write.value } : {}),
                    });
        }
    }
    const graph: SourceGraph = {
        calls,
        writes,
        rebound,
        mutated,
        memberWrites,
        otherwiseMutated,
        registries,
        escaped,
        builtMethods: new Map(),
        executed: new Map(),
        documents: new Map(),
    };
    sourceGraphs.set(checker, graph);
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
    const graph = sourceGraph(checker, sourceFiles);
    return owners.every((owner) => neverRuns(graph, owner));
}
