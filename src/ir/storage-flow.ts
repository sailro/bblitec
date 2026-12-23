import ts from "typescript";
import { isStaticMember } from "../compiler/class-members.js";
import { site } from "./print.js";
import {
    fixedTupleElements,
    presentMembers,
    stringLiteralValues,
} from "../compiler/type-facts.js";
import {
    classMethod,
    engineCallName,
    type IrArgument,
    type IrBlock,
    type IrCallee,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrPlace,
    type IrPrivateName,
    type IrProgram,
    type IrStatement,
    type IrStored,
    isNullishConstant,
    unview,
} from "./model.js";
import { walker, walkFunction } from "./walk.js";
// Read at call time only: intrinsics.ts reaches storage.ts through its imports.
import { typedArrayMethod } from "./intrinsics.js";
import { engineOperation, typedArrayElementCpp } from "../engine-operations.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import {
    DATA_VIEW,
    FlowNode,
    classAccessor,
    constantIndex,
    dictionaryValueType,
    classesByDeclaration,
    enclosingClassOfArrow,
    isArraySite,
    isDictionarySite,
    isEntriesArraySite,
    isEntriesSite,
    isFunction,
    isJsonSite,
    isLayout,
    isMapSite,
    isPromiseSite,
    isSetSite,
    mapEntryPairs,
    mapIteration,
    matchesNarrowedType,
    objectEntriesOf,
    representationOf,
    spreadBranches,
    type Allocation,
    type ArraySite,
    type DictionarySite,
    type EntriesArraySite,
    type JsonSite,
    type MapSite,
    type PromiseSite,
    type SetSite,
    type TypedSite,
} from "./storage-types.js";

/** The library calls that define or delete properties of their first argument. */
const PROPERTY_DEFINING_INTRINSICS: ReadonlySet<string> = new Set([
    "Object.defineProperty",
    "Object.defineProperties",
    "Object.setPrototypeOf",
    "Object.seal",
    "Object.preventExtensions",
    "Reflect.set",
    "Reflect.defineProperty",
    "Reflect.deleteProperty",
    "Reflect.setPrototypeOf",
]);

/** The array methods that only test what their callback returns. */
const PREDICATE_METHODS: ReadonlySet<string> = new Set(
    [
        "every",
        "filter",
        "find",
        "findIndex",
        "findLast",
        "findLastIndex",
        "some",
    ].map((name) => `Array.prototype.${name}`),
);

/** The binary operators that take each operand as ToNumber (or ToNumeric) takes it. */
const NUMERIC_OPERATORS: ReadonlySet<string> = new Set([
    "-",
    "*",
    "/",
    "%",
    "**",
    "<<",
    ">>",
    ">>>",
    "&",
    "|",
    "^",
    "<",
    "<=",
    ">",
    ">=",
]);

/** The value `map` holds for `key`, made by `make` and kept the first time. */
function memo<K, V>(map: Map<K, V>, key: K, make: () => V): V {
    let found = map.get(key);
    if (found === undefined) map.set(key, (found = make()));
    return found;
}

/**
 * The async functions whose promise no value holds: function declarations
 * of no class and static methods, each reference to one a call an `await`
 * takes directly, none returning a promise. A static method's class holds
 * it in a static binding (`IrClass.statics`) no read takes, the class read
 * only as its static calls' receiver. Each one's coroutine settles a
 * native promise of what it returns, which each `await` of its call reads
 * (`IrStorage.settled`).
 */
function nativeAsyncCandidates(
    program: IrProgram,
    checker: ts.TypeChecker,
): {
    readonly awaitedOnly: ReadonlySet<IrFunction>;
    readonly nativeAsync: ReadonlySet<IrFunction>;
} {
    const awaited = new Set<IrExpression>();
    const called: [IrExpression & { kind: "call" }, IrFunction][] = [];
    const closureHeld = new Set<IrFunction>();
    const heldAsValue = new Set<IrFunction>();
    const returnsPromise = new Set<IrFunction>();
    const thenable = (type: ts.Type): boolean =>
        (type.isUnion() ? type.types : [type]).some(
            (each) => checker.getPropertyOfType(each, "then") !== undefined,
        );
    // Each static binding of a static method, and its class.
    const statics = new Map<IrLocal, IrClass>(
        program.classes.flatMap((cls) =>
            [...cls.statics.values()].map((local): [IrLocal, IrClass] => [
                local,
                cls,
            ]),
        ),
    );
    const staticClosures = new Map<IrExpression, IrLocal>();
    const read = new Set<IrLocal>();
    const classValues = new Set<IrClass>();
    const receivers = new Set<IrExpression>();
    const closures: (IrExpression & { kind: "closure" })[] = [];
    for (const fn of program.functions) {
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "await") awaited.add(unview(value.value));
                else if (value.kind === "closure") closures.push(value);
                else if (value.kind === "local") read.add(value.local);
                // A static call's receiver (visited after its call) is no
                // read of its class.
                else if (value.kind === "class" && !receivers.has(value))
                    classValues.add(value.class);
                else if (
                    value.kind === "call" &&
                    value.callee.kind === "function"
                ) {
                    called.push([value, value.callee.function]);
                    if (value.callee.receiver)
                        receivers.add(value.callee.receiver);
                }
            },
            (statement) => {
                if (
                    statement.kind === "declare" &&
                    statement.initializer?.kind === "closure" &&
                    statics.has(statement.local)
                )
                    staticClosures.set(statement.initializer, statement.local);
            },
        );
        walker(
            () => undefined,
            (statement) => {
                if (
                    statement.kind === "return" &&
                    statement.value &&
                    thenable(statement.value.type)
                )
                    returnsPromise.add(fn);
            },
        ).block(fn.body);
    }
    // A closure is its function held as a value, but a static method's in
    // its unread binding of a class read only as static calls' receiver.
    for (const closure of closures) {
        const local = staticClosures.get(closure);
        if (!local || read.has(local) || classValues.has(statics.get(local)!))
            closureHeld.add(closure.function);
    }
    // An optional call or a call no `await` takes directly.
    for (const [call, fn] of called) {
        if (call.optional) closureHeld.add(fn);
        if (call.optional || !awaited.has(call)) heldAsValue.add(fn);
    }
    const eligible = (fn: IrFunction): boolean =>
        fn.async &&
        !fn.generator &&
        !fn.owner &&
        (ts.isFunctionDeclaration(fn.declaration) ||
            (ts.isMethodDeclaration(fn.declaration) &&
                isStaticMember(fn.declaration))) &&
        !closureHeld.has(fn) &&
        !returnsPromise.has(fn);
    const nativeAsync = new Set(program.functions.filter(eligible));
    const awaitedOnly = new Set(
        [...nativeAsync].filter((fn) => !heldAsValue.has(fn)),
    );
    return { awaitedOnly, nativeAsync };
}

/**
 * What only a test reads: a logical expression that is an `if`'s or a
 * loop's test, a conditional's, a `!`'s operand, a predicate callback's
 * returned value (`PREDICATE_METHODS`), or an operand of such; and the
 * predicate callbacks every return of which is such, whose results are
 * truth values only their array method tests.
 */
function testedValues(program: IrProgram): Set<object> {
    const tested = new Set<object>();
    const test = (value: IrExpression | undefined): void => {
        if (!value) return;
        const read = unview(value);
        if (read.kind !== "logical") return;
        tested.add(value);
        tested.add(read);
        test(read.left);
        test(read.right);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "conditional") test(value.test);
                else if (value.kind === "unary" && value.operator === "!")
                    test(value.operand);
                const callback =
                    value.kind === "call" &&
                    value.callee.kind === "intrinsic" &&
                    PREDICATE_METHODS.has(value.callee.name) &&
                    value.arguments[0] &&
                    !value.arguments[0].spread
                        ? unview(value.arguments[0].value)
                        : undefined;
                if (callback?.kind === "closure") tested.add(callback.function);
            },
            (statement) => {
                if (statement.kind === "if" || statement.kind === "loop")
                    test(statement.test);
            },
        );
    // A predicate callback each of whose returns is a logical expression.
    for (const fn of program.functions) {
        if (!tested.has(fn)) continue;
        const returned: (IrExpression | undefined)[] = [];
        walker(
            () => undefined,
            (statement) => {
                if (statement.kind === "return") returned.push(statement.value);
            },
        ).block(fn.body);
        if (
            returned.every(
                (value) =>
                    value !== undefined && unview(value).kind === "logical",
            )
        )
            returned.forEach(test);
        else tested.delete(fn);
    }
    return tested;
}

/**
 * The `for...of` locals the program reads only at index 0 or 1 (`for
 * (const [key, value] of map)`), directly or through one local its read
 * declares (the destructuring's), each with the iterable its loop takes:
 * over a native map, a copy of each entry's key and value.
 */
function mapEntryLoops(program: IrProgram): Map<IrLocal, IrExpression> {
    const loops = new Map<IrLocal, IrExpression>();
    const indexed = new Set<IrExpression>();
    // Each local declared with a loop local's read, and that read.
    const aliases = new Map<IrLocal, IrLocal>();
    const aliasReads = new Set<IrExpression>();
    const plain = (local: IrLocal) => !local.reassigned && !local.captured;
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind !== "element") return;
                const object = unview(expression.object);
                const at = constantIndex(expression.index);
                if (object.kind === "local" && (at === 0 || at === 1))
                    indexed.add(object);
            },
            (statement) => {
                if (
                    statement.kind === "for-of" &&
                    !statement.await &&
                    plain(statement.local)
                )
                    loops.set(statement.local, statement.iterable);
            },
        );
    for (const fn of program.functions)
        walkFunction(
            fn,
            () => undefined,
            (statement) => {
                const read =
                    statement.kind === "declare" && statement.initializer
                        ? unview(statement.initializer)
                        : undefined;
                if (
                    statement.kind === "declare" &&
                    read?.kind === "local" &&
                    loops.has(read.local) &&
                    plain(statement.local)
                ) {
                    aliases.set(statement.local, read.local);
                    aliasReads.add(read);
                }
            },
        );
    const entries = new Map(loops);
    for (const [alias, loop] of aliases) {
        const iterable = loops.get(loop);
        if (iterable) entries.set(alias, iterable);
    }
    const failed = new Set<IrLocal>();
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (
                expression.kind === "local" &&
                entries.has(expression.local) &&
                !indexed.has(expression) &&
                !aliasReads.has(expression)
            )
                failed.add(aliases.get(expression.local) ?? expression.local);
        });
    for (const local of entries.keys())
        if (failed.has(aliases.get(local) ?? local)) entries.delete(local);
    return entries;
}

/**
 * The expressions whose consumer cannot tell undefined from NaN, so a
 * number read that may be undefined (an element past the end, a property
 * an object lacks) can be held as a number, its undefined NaN: an operand
 * of an arithmetic, bitwise or relational operator, of `+` or an equality
 * whose other operand is a number, of unary `-`, `+`, `~` or `!`, a
 * condition, the left of `||`, the value of a compound numeric store, and
 * a store into a number local every read of which is one of these. A view
 * or a conditional in such a place passes it on to its value or its arms.
 */
function lenientNumberReads(
    program: IrProgram,
    checker: ts.TypeChecker,
): ReadonlySet<IrExpression> {
    const operands = new Set<IrExpression>();
    const reads = new Map<IrLocal, IrExpression[]>();
    const stores = new Map<IrLocal, IrExpression[]>();
    const isNumber = (value: IrExpression): boolean =>
        representationOf(checker, value.type).kind === "number";
    // An object read by number keys only (an array, a typed array, a
    // `Record<number, T>`): undefined and NaN both name a key it lacks.
    const numberKeyed = (value: IrExpression): boolean => {
        const type = checker.getNonNullableType(value.type);
        return (
            checker.getIndexInfoOfType(type, ts.IndexKind.Number) !==
                undefined &&
            checker.getIndexInfoOfType(type, ts.IndexKind.String) === undefined
        );
    };
    const absent = isNullishConstant;
    const store = (local: IrLocal, value: IrExpression): void => {
        const known = stores.get(local);
        if (known) known.push(value);
        else stores.set(local, [value]);
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
                    case "local": {
                        const known = reads.get(value.local);
                        if (known) known.push(value);
                        else reads.set(value.local, [value]);
                        break;
                    }
                    case "binary":
                        if (NUMERIC_OPERATORS.has(value.operator)) {
                            operands.add(value.left);
                            operands.add(value.right);
                        } else if (
                            value.operator === "+" ||
                            value.operator === "===" ||
                            value.operator === "!==" ||
                            value.operator === "==" ||
                            value.operator === "!="
                        ) {
                            if (isNumber(value.right) && !absent(value.right))
                                operands.add(value.left);
                            if (isNumber(value.left) && !absent(value.left))
                                operands.add(value.right);
                        }
                        break;
                    case "unary":
                        if (
                            value.operator !== "typeof" &&
                            value.operator !== "void"
                        )
                            operands.add(value.operand);
                        break;
                    case "conditional":
                        operands.add(value.test);
                        break;
                    case "element":
                        if (numberKeyed(value.object))
                            operands.add(value.index);
                        break;
                    case "logical":
                        if (value.operator === "||") operands.add(value.left);
                        break;
                    case "update":
                        if (
                            value.target.kind === "element" &&
                            numberKeyed(value.target.object)
                        )
                            operands.add(value.target.index);
                        break;
                    case "assign":
                        if (
                            value.target.kind === "element" &&
                            numberKeyed(value.target.object)
                        )
                            operands.add(value.target.index);
                        if (
                            value.operator !== undefined &&
                            (NUMERIC_OPERATORS.has(value.operator) ||
                                value.operator === "+") &&
                            isNumber(value.value) &&
                            isNumber(value)
                        )
                            operands.add(value.value);
                        else if (
                            value.operator === undefined &&
                            value.target.kind === "local"
                        )
                            store(value.target.local, value.value);
                        break;
                }
            },
            (statement) => {
                if (statement.kind === "if") operands.add(statement.test);
                else if (statement.kind === "loop" && statement.test)
                    operands.add(statement.test);
                else if (statement.kind === "declare" && statement.initializer)
                    store(statement.local, statement.initializer);
            },
        );
    // A number local every read of which takes undefined as NaN takes its
    // stores so; a view or a conditional passes its place on.
    for (let changed = true; changed;) {
        changed = false;
        const add = (value: IrExpression): void => {
            if (operands.has(value)) return;
            operands.add(value);
            changed = true;
        };
        for (const value of [...operands])
            if (value.kind === "view") add(value.value);
            else if (value.kind === "conditional") {
                add(value.then);
                add(value.otherwise);
            }
        for (const [local, values] of stores)
            if (
                representationOf(checker, local.type).kind === "number" &&
                (reads.get(local) ?? []).every((read) => operands.has(read))
            )
                values.forEach(add);
    }
    return operands;
}

/** Values, local bindings and private names have their own storage places. */
type FlowKey = IrExpression | IrLocal | IrPrivateName;

/** The solved inclusion-based flow graph and whole-program pre-scans. */
export interface StorageFlowResult {
    readonly awaitedOnly: ReadonlySet<IrFunction>;
    readonly nativeAsync: ReadonlySet<IrFunction>;
    readonly entryLoops: ReadonlyMap<IrLocal, IrExpression>;
    readonly tested: ReadonlySet<object>;
    readonly numericOperands: ReadonlySet<IrExpression>;
    readonly nodes: ReadonlyMap<FlowKey, FlowNode>;
    readonly fields: ReadonlyMap<string, FlowNode>;
    readonly returns: ReadonlyMap<IrFunction, FlowNode>;
    readonly receivers: ReadonlyMap<IrFunction, FlowNode>;
    readonly sites: ReadonlyMap<ts.Node, ArraySite>;
    readonly typedSites: ReadonlyMap<ts.Node, TypedSite>;
    readonly dictionarySites: ReadonlyMap<ts.Node, DictionarySite>;
    readonly setSites: ReadonlyMap<ts.Node, SetSite>;
    readonly mapSites: ReadonlyMap<ts.Node, MapSite>;
    readonly jsonSites: ReadonlyMap<ts.Node, JsonSite>;
    readonly promiseSites: ReadonlyMap<ts.Node, PromiseSite>;
    readonly slotStores: ReadonlyMap<
        FlowNode,
        readonly (IrExpression | undefined)[]
    >;
    readonly reshaped: ReadonlyMap<IrLayout, string>;
    readonly spreads: readonly [
        IrLayout,
        readonly IrExpression[],
        IrExpression,
    ][];
    readonly objectAssigns: readonly [
        IrExpression,
        FlowNode,
        readonly FlowNode[],
        readonly IrExpression[],
    ][];
    readonly field: (layout: IrLayout, name: string) => FlowNode;
    readonly lacking: (layout: IrLayout) => readonly string[];
    readonly fieldsOf: (layout: IrLayout) => readonly string[];
    readonly fieldType: (layout: IrLayout, name: string) => ts.Type | undefined;
    readonly keyedFields: (
        key: IrExpression,
        layout: IrLayout,
    ) => readonly string[] | undefined;
    readonly storedNode: (value: IrStored) => FlowNode | undefined;
}

/**
 * Marks reshaped each layout an `Object.assign` call targets, unless the call
 * lists its sources (no spread), each holds un-reshaped literals alone, and
 * `sourceIsSafe` holds for it. Runs to a fixed point: reshaping a source can
 * reshape a downstream target.
 */
export function reshapeAssignTargets(
    objectAssigns: StorageFlowResult["objectAssigns"],
    reshaped: Map<IrLayout, string>,
    sourceIsSafe: (
        target: IrLayout,
        source: IrExpression,
        literals: readonly IrLayout[],
    ) => boolean,
): void {
    for (let changed = true; changed;) {
        changed = false;
        for (const [
            at,
            targetNode,
            sourceNodes,
            sourceExprs,
        ] of objectAssigns) {
            const fixedCall =
                at.kind === "call" &&
                at.arguments.length >= 2 &&
                at.arguments.every((arg) => !arg.spread) &&
                sourceExprs.length === sourceNodes.length;
            for (const allocation of targetNode.values) {
                if (!isLayout(allocation) || reshaped.has(allocation)) continue;
                const safe =
                    fixedCall &&
                    sourceNodes.every(({ values }, index) => {
                        const literals = values.filter(
                            (value): value is IrLayout =>
                                isLayout(value) &&
                                value.kind === "literal" &&
                                !reshaped.has(value),
                        );
                        return (
                            values.length > 0 &&
                            literals.length === values.length &&
                            sourceIsSafe(
                                allocation,
                                sourceExprs[index]!,
                                literals,
                            )
                        );
                    });
                if (!safe) {
                    reshaped.set(
                        allocation,
                        `Object.assign at ${site(at.node)}`,
                    );
                    changed = true;
                }
            }
        }
    }
}

/**
 * Builds and solves the whole-program inclusion-based flow graph to a fixed
 * point, recording reshaped layouts, field slot stores, spreads, and site
 * maps for downstream representation and native-allocation analysis.
 */
export function buildStorageFlow(
    program: IrProgram,
    checker: ts.TypeChecker,
): StorageFlowResult {
    const { awaitedOnly, nativeAsync } = nativeAsyncCandidates(
        program,
        checker,
    );
    const entryLoops = mapEntryLoops(program);
    /** What only a test reads (`testedValues`): it holds nothing together. */
    const tested = testedValues(program);
    const numericOperands = lenientNumberReads(program, checker);
    /** The values a map entry's index 1 reads, by its loop's iterable (`entryLoops`). */
    const entryValues = new Map<IrExpression, FlowNode>();
    const nodes = new Map<FlowKey, FlowNode>();
    const fields = new Map<string, FlowNode>();
    const returns = new Map<IrFunction, FlowNode>();
    const receivers = new Map<IrFunction, FlowNode>();
    const sites = new Map<ts.Node, ArraySite>();
    const pending: FlowNode[] = [];
    const pendingValues: Allocation[] = [];

    const node = (key: FlowKey): FlowNode => {
        return memo(nodes, key, () => new FlowNode());
    };
    const field = (layout: IrLayout, name: string): FlowNode => {
        const key = `${layout.id}.${name}`;
        return memo(fields, key, () => new FlowNode());
    };
    const returned = (fn: IrFunction): FlowNode => {
        return memo(returns, fn, () => new FlowNode());
    };
    const receiver = (fn: IrFunction): FlowNode => {
        return memo(receivers, fn, () => new FlowNode());
    };
    const arraySite = (at: ts.Node): ArraySite => {
        return memo(sites, at, () => ({
            kind: "array-site",
            node: at,
            element: new FlowNode(),
        }));
    };
    const taintedSlots = new Set<ArraySite>();
    const tupleSlot = (site: ArraySite, index: number): FlowNode => {
        if (!site.slots) site.slots = new Map();
        let slot = site.slots.get(index);
        if (!slot) {
            slot = new FlowNode();
            site.slots.set(index, slot);
            if (taintedSlots.has(site)) flow(site.element, slot);
        }
        return slot;
    };
    const taintSlots = (site: ArraySite): void => {
        if (taintedSlots.has(site)) return;
        taintedSlots.add(site);
        if (site.slots)
            for (const slot of site.slots.values()) flow(site.element, slot);
    };
    /**
     * What each field slot is stored from: a value, or undefined for a
     * store the analysis does not see whole (a compound store, a copy, an
     * accessor), read by `producedSlot`.
     */
    const slotStores = new Map<FlowNode, (IrExpression | undefined)[]>();
    const storeInto = (slot: FlowNode, value: IrExpression | undefined) => {
        const stores = slotStores.get(slot);
        if (stores) stores.push(value);
        else slotStores.set(slot, [value]);
    };
    /**
     * The layouts whose objects may hold other properties than their
     * fields, or not in their order: a store of another name, a run-time
     * key, a delete, a spread, a computed member or an accessor, or a
     * library call that defines properties. Their reads go through the
     * object's shape (`IrStorage.field`).
     */
    // Each reshaped layout, and what first reshaped it (`IrStorage.report`).
    const reshaped = new Map<IrLayout, string>();
    const reshape = (layout: IrLayout, why: string): void => {
        if (!reshaped.has(layout)) reshaped.set(layout, why);
    };
    /**
     * The properties a literal's type declares that the literal lacks
     * (`preparedKey?: string`, `{} as Record<"a" | "b", V>`): fields its
     * struct holds, absent until stored, as where a literal held with others
     * lacks one.
     */
    const declaredFields = new Map<IrLayout, readonly string[]>();
    /** The type a literal's context declares it, absence aside; undefined for another layout. */
    const declaredType = (layout: IrLayout): ts.Type | undefined => {
        const type =
            layout.kind === "literal" && ts.isExpression(layout.site)
                ? checker.getContextualType(layout.site)
                : undefined;
        return type && checker.getNonNullableType(type);
    };
    const lacking = (layout: IrLayout): readonly string[] => {
        let found = declaredFields.get(layout);
        if (found) return found;
        const type = declaredType(layout);
        found = type
            ? checker
                  .getPropertiesOfType(type)
                  .map((property) => property.getName())
                  .filter(
                      (name) =>
                          !layout.fields.some((each) => each.name === name),
                  )
            : [];
        declaredFields.set(layout, found);
        return found;
    };
    /** A layout's fields: those it is made with, then those its type declares (`lacking`). */
    const fieldsOf = (layout: IrLayout): readonly string[] => [
        ...layout.fields.map((each) => each.name),
        ...lacking(layout),
    ];
    /** The type of field `name` of a layout: its own, or the property its type declares. */
    const fieldType = (layout: IrLayout, name: string): ts.Type | undefined => {
        const own = layout.fields.find((each) => each.name === name);
        if (own) return own.type;
        const type = declaredType(layout);
        const property = type && checker.getPropertyOfType(type, name);
        return property && checker.getTypeOfSymbol(property);
    };
    const hasSlot = (layout: IrLayout, name: string): boolean =>
        fieldsOf(layout).includes(name);
    /**
     * The fields of `layout` a key reads or writes where its type names them
     * all (`"upper" | "lower"`); undefined for another key.
     */
    const keyedFields = (
        key: IrExpression,
        layout: IrLayout,
    ): readonly string[] | undefined => {
        const names = stringLiteralValues(key.type);
        return names &&
            names.size > 0 &&
            [...names].every(
                (name) => hasSlot(layout, name) && !classAccessor(layout, name),
            )
            ? [...names]
            : undefined;
    };
    /** Each literal's spreads: the layout, its active branches, and the whole spread expression. */
    const spreads: [IrLayout, readonly IrExpression[], IrExpression][] = [];
    /** Each `Object.assign(target, ...sources)` call, checked for reshaping after flow converges. */
    const objectAssigns: [
        IrExpression,
        FlowNode,
        readonly FlowNode[],
        readonly IrExpression[],
    ][] = [];
    const reshapes = (on: FlowNode, why: string): void =>
        rule(on, (allocation) => {
            if (isLayout(allocation)) reshape(allocation, why);
        });
    // Only allocations in wide sets need IDs. Most nodes hold zero or
    // one value, but a wide node can receive the same value over many edges.
    const ids = new Map<Allocation, number>();
    const allocationId = (value: Allocation): number => {
        let id = ids.get(value);
        if (id === undefined) ids.set(value, (id = ids.size));
        return id;
    };
    const mark = (bits: number[], id: number): boolean => {
        const word = id >>> 5;
        const mask = 1 << (id & 31);
        const before = bits[word] ?? 0;
        if (before & mask) return false;
        bits[word] = before | mask;
        return true;
    };
    const add = (into: FlowNode, value: Allocation, id?: number): void => {
        if (into.membership) {
            // The work stack often sends the same allocation down several
            // converging paths in a row. Its bit stays set after the first.
            const key = id ?? allocationId(value);
            if (into.lastAllocationId === key) return;
            into.lastAllocationId = key;
            if (!mark(into.membership, key)) return;
        } else {
            if (into.values.includes(value)) return;
            if (into.values.length === 32) {
                const bits: number[] = [];
                for (const held of into.values) mark(bits, allocationId(held));
                mark(bits, id ?? allocationId(value));
                into.membership = bits;
            }
        }
        into.values.push(value);
        // A later edge or rule replays all existing values when installed.
        // Until the first consumer, there is nothing to propagate.
        if (!into.targets && !into.rules) return;
        pending.push(into);
        pendingValues.push(value);
    };
    const flow = (from: FlowNode, into: FlowNode): void => {
        if (from === into || from.targets?.has(into)) return;
        (from.targets ??= new Set<FlowNode>()).add(into);
        // A later edge often joins nodes already holding the same set.
        // Keep the edge for future growth, but skip a redundant replay.
        if (from.coveredBy(into.membership)) return;
        for (const value of from.values) add(into, value);
    };
    const rule = (on: FlowNode, fire: (value: Allocation) => void): void => {
        (on.rules ??= []).push(fire);
        for (const value of [...on.values]) fire(value);
    };
    const typedSites = new Map<ts.Node, TypedSite>();
    const typedSite = (at: ts.Node, type: string): TypedSite => {
        return memo(typedSites, at, () => ({
            kind: "typed-site",
            node: at,
            type,
            element: new FlowNode(),
        }));
    };
    const dictionarySites = new Map<ts.Node, DictionarySite>();
    const dictionarySite = (at: ts.Node): DictionarySite => {
        return memo(dictionarySites, at, () => ({
            kind: "dictionary-site",
            node: at,
            element: new FlowNode(),
        }));
    };
    const setSites = new Map<ts.Node, SetSite>();
    const setSite = (at: ts.Node): SetSite => {
        return memo(setSites, at, () => ({
            kind: "set-site",
            node: at,
            element: new FlowNode(),
        }));
    };
    const entriesArraySites = new Map<ts.Node, EntriesArraySite>();
    const entriesArraySite = (at: ts.Node): EntriesArraySite => {
        return memo(entriesArraySites, at, () => {
            const pair = {
                kind: "entries-site" as const,
                node: at,
                value: new FlowNode(),
            };
            const pairNode = new FlowNode();
            add(pairNode, pair);
            return {
                kind: "entries-array-site",
                node: at,
                pair,
                pairNode,
            };
        });
    };
    const mapSites = new Map<ts.Node, MapSite>();
    const mapSite = (at: ts.Node, weak = false): MapSite => {
        return memo(mapSites, at, () => ({
            kind: "map-site",
            node: at,
            element: new FlowNode(),
            ...(weak ? { weak: true as const } : {}),
        }));
    };
    const jsonSites = new Map<ts.Node, JsonSite>();
    const jsonSite = (at: ts.Node): JsonSite => {
        return memo(jsonSites, at, () => ({
            kind: "json-site",
            node: at,
        }));
    };
    const promiseSites = new Map<ts.Node, PromiseSite>();
    const promiseSite = (at: ts.Node, fn: IrFunction): PromiseSite => {
        return memo(promiseSites, at, () => ({
            kind: "promise-site",
            node: at,
            function: fn,
            element: new FlowNode(),
        }));
    };

    /**
     * Binds a call's arguments to `fn`'s parameters and its result to
     * `result`; an async function's result is its promise, which holds
     * what it returns only for the `await` of its call (`expression`).
     */
    const call = (
        fn: IrFunction,
        args: readonly FlowNode[],
        result: FlowNode,
        self?: FlowNode,
    ): void => {
        fn.parameters.forEach((parameter, index) => {
            const into = node(parameter.local);
            if (parameter.rest) {
                const rest = arraySite(parameter.local.declaration);
                add(into, rest);
                for (const arg of args.slice(index)) flow(arg, rest.element);
            } else if (args[index]) flow(args[index], into);
        });
        if (!fn.async) flow(returned(fn), result);
        if (self) flow(self, receiver(fn));
    };

    const argumentNodes = (args: readonly IrArgument[]): FlowNode[] => {
        const result: FlowNode[] = [];
        for (const arg of args) {
            const value = expression(arg.value);
            if (!arg.spread) {
                result.push(value);
                continue;
            }
            const fixed = fixedTupleElements(checker, arg.value.type);
            if (fixed && fixed.length > 0) {
                for (let index = 0; index < fixed.length; index++) {
                    const lane = new FlowNode();
                    rule(value, (allocation) => {
                        if (isArraySite(allocation))
                            flow(
                                allocation.slots
                                    ? tupleSlot(allocation, index)
                                    : allocation.element,
                                lane,
                            );
                    });
                    result.push(lane);
                }
                continue;
            }
            // A spread hands on its array's, set's, or iterator's elements.
            const elements = new FlowNode();
            const iter = mapIteration(arg.value);
            if (iter && (iter.part === "values" || iter.part === "members"))
                rule(node(iter.receiver), (allocation) => {
                    if (
                        (iter.part === "values" &&
                            isMapSite(allocation) &&
                            !allocation.weak) ||
                        (iter.part === "members" && isSetSite(allocation))
                    )
                        flow(allocation.element, elements);
                });
            rule(value, (allocation) => {
                if (isArraySite(allocation) || isSetSite(allocation))
                    flow(allocation.element, elements);
                else if (isEntriesArraySite(allocation))
                    flow(allocation.pairNode, elements);
                else if (isEntriesSite(allocation))
                    flow(allocation.value, elements);
            });
            result.push(elements);
        }
        return result;
    };

    /**
     * The node of a place's current value, and how to store into it;
     * `stored` the value a plain store gives it (`slotStores`).
     */
    const place = (
        target: IrPlace,
        fn: IrFunction,
        stored: IrExpression | undefined,
    ): FlowNode => {
        switch (target.kind) {
            case "local":
            case "static":
                return node(target.local);
            case "property": {
                const into = new FlowNode();
                const object = expression(target.object, fn);
                rule(object, (allocation) => {
                    if (isDictionarySite(allocation)) {
                        flow(into, allocation.element);
                        flow(allocation.element, into);
                    }
                    if (isLayout(allocation)) {
                        const slot = field(allocation, target.name);
                        flow(into, slot);
                        flow(slot, into);
                        storeInto(slot, stored);
                        // A store of another name adds a property, but where a
                        // class accessor of that name takes it.
                        if (
                            !hasSlot(allocation, target.name) &&
                            !classAccessor(allocation, target.name)
                        )
                            reshape(
                                allocation,
                                `a store of its absent property ${target.name} at ${site(target.object.node)}`,
                            );
                    }
                });
                return into;
            }
            case "private": {
                const object = expression(target.object, fn);
                const member = target.name.member;
                if (member.kind === "accessor" && member.set)
                    call(
                        member.set,
                        [node(target.name)],
                        new FlowNode(),
                        object,
                    );
                return node(target.name);
            }
            case "element": {
                const into = new FlowNode();
                expression(target.index, fn);
                const object = expression(target.object, fn);
                const index = constantIndex(target.index);
                rule(object, (allocation) => {
                    if (isArraySite(allocation)) {
                        flow(into, allocation.element);
                        if (index !== undefined && allocation.slots) {
                            const slot = tupleSlot(allocation, index);
                            flow(into, slot);
                            flow(slot, into);
                        } else {
                            taintSlots(allocation);
                            flow(allocation.element, into);
                        }
                    } else if (isDictionarySite(allocation)) {
                        flow(into, allocation.element);
                        flow(allocation.element, into);
                    }
                    if (!isLayout(allocation)) return;
                    // A key its type names fields of stores into them.
                    const names = keyedFields(target.index, allocation);
                    if (names)
                        for (const name of names) {
                            const slot = field(allocation, name);
                            flow(into, slot);
                            flow(slot, into);
                            storeInto(slot, stored);
                        }
                    else
                        reshape(
                            allocation,
                            `a store at a run-time key at ${site(target.object.node)}`,
                        );
                });
                return into;
            }
        }
    };

    /** The fields of the objects `source` holds flow into `layout`'s of the same names, `excluded` aside. */
    const copyFields = (
        source: FlowNode,
        layout: IrLayout,
        excluded: readonly string[],
    ): void =>
        rule(source, (allocation) => {
            if (isLayout(allocation))
                for (const copied of fieldsOf(allocation))
                    if (!excluded.includes(copied)) {
                        const slot = field(layout, copied);
                        flow(field(allocation, copied), slot);
                        storeInto(slot, undefined);
                    }
        });

    let current: IrFunction = program.entry;

    function expression(
        value: IrExpression,
        fn: IrFunction = current,
    ): FlowNode {
        const result = node(value);
        switch (value.kind) {
            case "constant":
                break;
            case "local":
                if (
                    value.type !== value.local.type &&
                    presentMembers(value.local.type).length > 1 &&
                    presentMembers(value.type).length > 0
                )
                    rule(node(value.local), (allocation) => {
                        if (
                            matchesNarrowedType(
                                checker,
                                allocation,
                                value.type,
                                fieldsOf,
                            )
                        )
                            add(result, allocation);
                    });
                else flow(node(value.local), result);
                break;
            case "this":
                flow(receiver(fn), result);
                break;
            case "property": {
                const object = expression(value.object, fn);
                rule(object, (allocation) => {
                    if (isLayout(allocation))
                        flow(field(allocation, value.name), result);
                    else if (isDictionarySite(allocation))
                        flow(allocation.element, result);
                    else if (
                        isJsonSite(allocation) &&
                        !(
                            value.name === "length" &&
                            representationOf(checker, value.type).kind ===
                                "number"
                        )
                    )
                        add(result, allocation);
                });
                break;
            }
            case "element": {
                expression(value.index, fn);
                const object = expression(value.object, fn);
                // A map entry's value (`entryLoops`).
                const entry = unview(value.object);
                const loop =
                    entry.kind === "local" && constantIndex(value.index) === 1
                        ? entryLoops.get(entry.local)
                        : undefined;
                const values = loop && entryValues.get(loop);
                if (values) flow(values, result);
                const index = constantIndex(value.index);
                rule(object, (allocation) => {
                    if (isArraySite(allocation))
                        flow(
                            index !== undefined && allocation.slots
                                ? tupleSlot(allocation, index)
                                : allocation.element,
                            result,
                        );
                    else if (isEntriesArraySite(allocation))
                        flow(allocation.pairNode, result);
                    else if (isEntriesSite(allocation)) {
                        if (index !== 0) flow(allocation.value, result);
                    } else if (isDictionarySite(allocation))
                        flow(allocation.element, result);
                    else if (isJsonSite(allocation)) add(result, allocation);
                    // A computed key reads any of an object's fields.
                    else if (isLayout(allocation))
                        for (const name of fieldsOf(allocation))
                            flow(field(allocation, name), result);
                });
                break;
            }
            case "call": {
                const argNodes = argumentNodes(value.arguments);
                callee(value.callee, argNodes, result, value, fn);
                const opName = engineCallName(value);
                const op =
                    opName === undefined ? undefined : engineOperation(opName);
                if (op) {
                    value.arguments.forEach((arg, index) => {
                        if (arg.spread) return;
                        const param = op.parameters[index];
                        if (
                            param?.kind === "event-callback" &&
                            param.typedElement &&
                            argNodes[index]
                        ) {
                            const eventNode = new FlowNode();
                            add(
                                eventNode,
                                typedSite(
                                    arg.value.node,
                                    typedArrayElementCpp(param.typedElement),
                                ),
                            );
                            rule(argNodes[index], (allocation) => {
                                if (isFunction(allocation))
                                    call(
                                        allocation,
                                        [eventNode],
                                        new FlowNode(),
                                    );
                            });
                        }
                    });
                }
                break;
            }
            case "new": {
                add(result, value.class.layout);
                const construct = value.class.construct;
                if (construct)
                    call(
                        construct,
                        argumentNodes(value.arguments),
                        new FlowNode(),
                        result,
                    );
                break;
            }
            case "new-intrinsic": {
                const args = argumentNodes(value.arguments);
                // An array (`new Array(n)` or of its arguments), a Map
                // created empty, whose stores the analysis sees, and a Set
                // (of primitives, `SetSite`); another library object holds
                // no program allocation it follows.
                if (value.name === "Array") {
                    const site = arraySite(value.node);
                    add(result, site);
                    for (const arg of args) flow(arg, site.element);
                } else if (value.name === "Set" && args.length <= 1) {
                    const site = setSite(value.node);
                    add(result, site);
                    const source = value.arguments[0];
                    if (source && !source.spread) {
                        const iter = mapIteration(source.value);
                        if (
                            iter &&
                            (iter.part === "values" || iter.part === "members")
                        ) {
                            rule(node(iter.receiver), (allocation) => {
                                if (
                                    (iter.part === "values" &&
                                        isMapSite(allocation) &&
                                        !allocation.weak) ||
                                    (iter.part === "members" &&
                                        isSetSite(allocation))
                                )
                                    flow(allocation.element, site.element);
                            });
                        } else if (args[0]) {
                            rule(args[0], (allocation) => {
                                if (
                                    isArraySite(allocation) ||
                                    isSetSite(allocation)
                                )
                                    flow(allocation.element, site.element);
                                else if (isEntriesArraySite(allocation))
                                    flow(allocation.pairNode, site.element);
                                else if (isEntriesSite(allocation))
                                    flow(allocation.value, site.element);
                            });
                        }
                    }
                } else if (value.name === "Map" && args.length === 0)
                    add(result, mapSite(value.node));
                else if (
                    value.name === "Map" &&
                    value.arguments.length === 1 &&
                    !value.arguments[0]!.spread
                ) {
                    const pairs = mapEntryPairs(value.arguments[0]!.value);
                    if (pairs) {
                        const site = mapSite(value.node);
                        add(result, site);
                        for (const [, val] of pairs)
                            flow(node(val), site.element);
                    }
                } else if (value.name === "WeakMap" && args.length === 0)
                    add(result, mapSite(value.node, true));
                else if (typedArrayClassElementCpp(value.name))
                    add(
                        result,
                        typedSite(
                            value.node,
                            typedArrayClassElementCpp(value.name)!,
                        ),
                    );
                else if (value.name === DATA_VIEW)
                    add(result, typedSite(value.node, DATA_VIEW));
                break;
            }
            case "object":
                if (dictionaryValueType(checker, value.node)) {
                    const site = dictionarySite(value.node);
                    add(result, site);
                    value.layout.fields.forEach((_slot, index) => {
                        const fieldExpr = value.fields[index]!;
                        flow(expression(fieldExpr, fn), site.element);
                        storeInto(site.element, fieldExpr);
                    });
                    break;
                }
                add(result, value.layout);
                value.layout.fields.forEach((slot, index) => {
                    const into = field(value.layout, slot.name);
                    flow(expression(value.fields[index]!, fn), into);
                    storeInto(into, value.fields[index]);
                });
                break;
            case "object-members":
                add(result, value.layout);
                // A spread copies its object's fields (`spreads`).
                if (
                    value.members.some(
                        (member) =>
                            member.kind === "keyed" ||
                            member.kind === "accessor",
                    )
                )
                    reshape(value.layout, "a computed or accessor member");
                for (const member of value.members) {
                    if (member.kind === "spread") {
                        expression(member.value, fn);
                        const branches = spreadBranches(member.value);
                        for (const branch of branches)
                            copyFields(node(branch), value.layout, []);
                        spreads.push([value.layout, branches, member.value]);
                        continue;
                    }
                    // A run-time key may set any of the layout's fields.
                    if (member.kind === "keyed") {
                        expression(member.key, fn);
                        const stored = expression(member.value, fn);
                        for (const slot of value.layout.fields) {
                            const into = field(value.layout, slot.name);
                            flow(stored, into);
                            storeInto(into, member.value);
                        }
                        continue;
                    }
                    const slot = field(
                        value.layout,
                        value.layout.fields[member.field]!.name,
                    );
                    if (member.kind === "field") {
                        flow(expression(member.value, fn), slot);
                        storeInto(slot, member.value);
                        continue;
                    }
                    storeInto(slot, undefined);
                    // An accessor runs on the object: its getter's result is
                    // the field's value, its setter's parameter what is stored.
                    if (member.get) call(member.get, [], slot, result);
                    if (member.set)
                        call(member.set, [slot], new FlowNode(), result);
                }
                break;
            case "delete":
                place(value.target, fn, undefined);
                reshapes(
                    node(value.target.object),
                    `a delete at ${site(value.node)}`,
                );
                break;
            case "optional-chain":
                flow(expression(value.value, fn), result);
                break;
            case "regexp":
                break;
            case "construct":
                expression(value.target, fn);
                argumentNodes(value.arguments);
                break;
            case "tagged-template":
                callee(
                    value.callee,
                    [
                        new FlowNode(),
                        ...value.values.map((part) => expression(part, fn)),
                    ],
                    result,
                    value,
                    fn,
                );
                break;
            case "yield":
                if (value.value) expression(value.value, fn);
                break;
            case "super-property":
                expression(value.receiver, fn);
                break;
            case "has-private":
                expression(value.object, fn);
                break;
            // A private name's values are one node for every object holding it.
            case "private": {
                const object = expression(value.object, fn);
                const member = value.name.member;
                if (member.kind === "method") add(result, member.function);
                else if (member.kind === "accessor") {
                    if (member.get) call(member.get, [], result, object);
                } else flow(node(value.name), result);
                break;
            }
            case "iterated":
                expression(value.value, fn);
                break;
            case "dynamic-import":
                expression(value.specifier, fn);
                break;
            case "object-rest":
                add(result, value.layout);
                reshape(value.layout, "an object rest");
                copyFields(
                    expression(value.value, fn),
                    value.layout,
                    value.excluded,
                );
                break;
            case "array": {
                const site = arraySite(value.node);
                add(result, site);
                const hasSpread = value.elements.some((each) => each.spread);
                const elements = argumentNodes(value.elements);
                if (!hasSpread) {
                    if (!site.slots) site.slots = new Map();
                    elements.forEach((element, index) => {
                        flow(element, tupleSlot(site, index));
                        flow(element, site.element);
                    });
                } else {
                    taintSlots(site);
                    for (const element of elements) flow(element, site.element);
                }
                break;
            }
            case "closure":
                add(result, value.function);
                break;
            case "unary":
                expression(value.operand, fn);
                break;
            case "binary":
                expression(value.left, fn);
                expression(value.right, fn);
                break;
            case "logical":
                flow(expression(value.left, fn), result);
                flow(expression(value.right, fn), result);
                break;
            case "conditional":
                expression(value.test, fn);
                flow(expression(value.then, fn), result);
                flow(expression(value.otherwise, fn), result);
                break;
            case "assign": {
                const into = place(
                    value.target,
                    fn,
                    value.operator === undefined ? value.value : undefined,
                );
                const stored = expression(value.value, fn);
                flow(stored, into);
                flow(into, result);
                break;
            }
            case "update":
                place(value.target, fn, undefined);
                break;
            case "template":
                for (const part of value.values) expression(part, fn);
                break;
            case "await": {
                const awaitedValue = expression(value.value, fn);
                rule(awaitedValue, (allocation) => {
                    if (isPromiseSite(allocation))
                        flow(allocation.element, result);
                    else add(result, allocation);
                });
                const awaited = unview(value.value);
                if (
                    awaited.kind === "call" &&
                    awaited.callee.kind === "function" &&
                    awaited.callee.function.async
                )
                    flow(returned(awaited.callee.function), result);
                else if (
                    awaited.kind === "call" &&
                    !awaited.optional &&
                    awaited.callee.kind === "method"
                ) {
                    const name = awaited.callee.name;
                    rule(node(awaited.callee.receiver), (allocation) => {
                        if (!isLayout(allocation)) return;
                        const found = classMethod(allocation.class, name);
                        if (found) {
                            if (found.async) flow(returned(found), result);
                            return;
                        }
                        rule(field(allocation, name), (held) => {
                            if (isFunction(held) && held.async)
                                flow(returned(held), result);
                        });
                    });
                }
                break;
            }
            case "view":
                flow(expression(value.value, fn), result);
                break;
            case "sequence": {
                let last: FlowNode | undefined;
                for (const part of value.expressions)
                    last = expression(part, fn);
                if (last) flow(last, result);
                break;
            }
        }
        return result;
    }

    function callee(
        target: IrCallee,
        args: readonly FlowNode[],
        result: FlowNode,
        at: IrExpression,
        fn: IrFunction,
    ): void {
        switch (target.kind) {
            case "function":
                if (
                    target.function.async &&
                    nativeAsync.has(target.function) &&
                    at.kind === "call" &&
                    !at.optional
                ) {
                    const site = promiseSite(at.node, target.function);
                    call(
                        target.function,
                        args,
                        new FlowNode(),
                        target.receiver && expression(target.receiver, fn),
                    );
                    flow(returned(target.function), site.element);
                    add(result, site);
                    return;
                }
                call(
                    target.function,
                    args,
                    result,
                    target.receiver && expression(target.receiver, fn),
                );
                return;
            case "keyed-method":
                expression(target.receiver, fn);
                expression(target.key, fn);
                return;
            case "private": {
                const self = expression(target.receiver, fn);
                const member = target.name.member;
                if (member.kind === "method") {
                    call(member.function, args, result, self);
                    return;
                }
                const held = new FlowNode();
                if (member.kind === "accessor") {
                    if (member.get) call(member.get, [], held, self);
                } else flow(node(target.name), held);
                rule(held, (allocation) => {
                    if (isFunction(allocation))
                        call(allocation, args, result, self);
                });
                return;
            }
            case "super-library":
                return;
            case "super":
                if (target.class.construct)
                    call(
                        target.class.construct,
                        args,
                        new FlowNode(),
                        receiver(fn),
                    );
                return;
            case "super-method": {
                const self = expression(target.receiver, fn);
                const found = classMethod(target.class, target.name);
                if (found) call(found, args, result, self);
                return;
            }
            case "value": {
                const value = expression(target.value, fn);
                rule(value, (allocation) => {
                    if (isFunction(allocation)) call(allocation, args, result);
                });
                return;
            }
            case "method": {
                const object = expression(target.receiver, fn);
                rule(object, (allocation) => {
                    if (!isLayout(allocation)) return;
                    const self = new FlowNode();
                    add(self, allocation);
                    const found = classMethod(allocation.class, target.name);
                    if (found) {
                        call(found, args, result, self);
                        return;
                    }
                    // A field holding a function, called as a method.
                    rule(field(allocation, target.name), (held) => {
                        if (isFunction(held)) call(held, args, result, self);
                    });
                });
                return;
            }
            case "intrinsic":
                intrinsic(target.name, target.receiver, args, result, at, fn);
                if (PROPERTY_DEFINING_INTRINSICS.has(target.name) && args[0])
                    reshapes(args[0], `${target.name} at ${site(at.node)}`);
                return;
        }
    }

    /**
     * The flows of the library operations the frontend names: an array's
     * elements through its methods and their callbacks. Every other
     * intrinsic's result holds no program allocation.
     */
    function intrinsic(
        name: string,
        receiverValue: IrExpression | undefined,
        args: readonly FlowNode[],
        result: FlowNode,
        at: IrExpression,
        fn: IrFunction,
    ): void {
        const self = receiverValue && expression(receiverValue, fn);
        const elements = (each: (element: FlowNode) => void): void => {
            if (self)
                rule(self, (allocation) => {
                    if (isArraySite(allocation)) each(allocation.element);
                    else if (isEntriesArraySite(allocation))
                        each(allocation.pairNode);
                    else if (isEntriesSite(allocation)) each(allocation.value);
                });
        };
        const callback = (
            index: number,
            parameters: readonly FlowNode[],
            callbackResult: FlowNode,
        ): void => {
            const value = args[index];
            if (value)
                rule(value, (allocation) => {
                    if (isFunction(allocation))
                        call(allocation, parameters, callbackResult);
                });
        };
        const values = (each: (element: FlowNode) => void): void => {
            if (self)
                rule(self, (allocation) => {
                    if (isMapSite(allocation)) each(allocation.element);
                });
        };
        // In-place operations return their receiver; ranges and maps have a new identity.
        if (name === "Promise.prototype.then" && self && args[0]) {
            rule(self, (allocation) => {
                if (isPromiseSite(allocation))
                    callback(0, [allocation.element], new FlowNode());
            });
            return;
        }
        const typed = self && typedArrayMethod(name);
        if (self && (typed?.method === "fill" || typed?.method === "reverse")) {
            flow(self, result);
            return;
        }
        if (
            typed &&
            (typed.method === "slice" ||
                typed.method === "subarray" ||
                typed.method === "map")
        ) {
            add(result, typedSite(at.node, typed.element));
            return;
        }
        if (
            self &&
            (name === "Array.prototype.push" ||
                name === "Array.prototype.unshift" ||
                name === "Array.prototype.fill" ||
                name === "Array.prototype.splice" ||
                name === "Array.prototype.reverse" ||
                name === "Array.prototype.sort" ||
                name === "Array.prototype.shift" ||
                name === "Array.prototype.pop" ||
                name === "Array.prototype.copyWithin")
        )
            rule(self, (allocation) => {
                if (isArraySite(allocation)) taintSlots(allocation);
            });
        switch (name) {
            case "Array.prototype.push":
            case "Array.prototype.unshift":
                elements((element) => {
                    for (const arg of args) flow(arg, element);
                });
                return;
            // `set.add(v)` stores `v` and returns the set.
            case "Set.prototype.add":
                if (self && args[0])
                    rule(self, (allocation) => {
                        if (isSetSite(allocation))
                            flow(args[0]!, allocation.element);
                    });
                if (self) flow(self, result);
                return;
            case "Set.prototype.forEach":
                if (self)
                    rule(self, (allocation) => {
                        if (isSetSite(allocation))
                            callback(
                                0,
                                [allocation.element, allocation.element],
                                new FlowNode(),
                            );
                    });
                return;
            case "Array.prototype.fill":
                elements((element) => {
                    if (args[0]) flow(args[0], element);
                });
                // `array.fill(v)` returns the array.
                if (self) flow(self, result);
                return;
            case "Array.prototype.splice": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => {
                    flow(element, site.element);
                    for (const arg of args.slice(2)) flow(arg, element);
                });
                return;
            }
            case "Array.from":
            case "Array.of": {
                const site = arraySite(at.node);
                add(result, site);
                if (name === "Array.of")
                    for (const arg of args) flow(arg, site.element);
                else {
                    const sourceExpr =
                        at.kind === "call" && !at.arguments[0]?.spread
                            ? at.arguments[0]?.value
                            : undefined;
                    const iter = sourceExpr
                        ? mapIteration(sourceExpr)
                        : undefined;
                    const flowSourceInto = (target: FlowNode): void => {
                        if (iter) {
                            if (
                                iter.part === "values" ||
                                iter.part === "members"
                            )
                                rule(node(iter.receiver), (allocation) => {
                                    if (
                                        (iter.part === "values" &&
                                            isMapSite(allocation) &&
                                            !allocation.weak) ||
                                        (iter.part === "members" &&
                                            isSetSite(allocation))
                                    )
                                        flow(allocation.element, target);
                                });
                        } else if (args[0]) {
                            rule(args[0], (allocation) => {
                                if (
                                    isArraySite(allocation) ||
                                    isSetSite(allocation)
                                )
                                    flow(allocation.element, target);
                                else if (isEntriesArraySite(allocation))
                                    flow(allocation.pairNode, target);
                                else if (isEntriesSite(allocation))
                                    flow(allocation.value, target);
                            });
                        }
                    };
                    if (args[1]) {
                        // The mapping function's result for each element.
                        const element = new FlowNode();
                        flowSourceInto(element);
                        callback(1, [element, new FlowNode()], site.element);
                    } else {
                        flowSourceInto(site.element);
                    }
                }
                return;
            }
            case "Object.assign": {
                // The result aliases the target, not its sources. Only the
                // values of the sources' own properties flow into it.
                const [target, ...sources] = args;
                if (!target) return;
                objectAssigns.push([
                    at,
                    target,
                    sources,
                    at.kind === "call" &&
                    at.arguments.every((arg) => !arg.spread)
                        ? at.arguments.slice(1).map((arg) => arg.value)
                        : [],
                ]);
                rule(target, (allocation) => {
                    // A callable with attached properties stays a dynamic
                    // object, not a closed call target.
                    if (!isLayout(allocation)) return;
                    add(result, allocation);
                    for (const source of sources)
                        copyFields(source, allocation, []);
                });
                return;
            }
            case "Object.freeze":
                if (args[0]) flow(args[0], result);
                return;
            case "Map.prototype.set":
            case "WeakMap.prototype.set":
                values((element) => {
                    if (args[1]) flow(args[1], element);
                });
                // `map.set(k, v)` returns the map.
                if (self) flow(self, result);
                return;
            case "Map.prototype.get":
            case "WeakMap.prototype.get":
                values((element) => flow(element, result));
                return;
            // An object's keys: an array of strings.
            case "JSON.parse":
                if (
                    at.kind === "call" &&
                    at.arguments.length === 1 &&
                    !at.arguments[0]!.spread
                )
                    add(result, jsonSite(at.node));
                return;
            case "Object.keys":
                add(result, arraySite(at.node));
                return;
            case "Object.entries": {
                const entriesArr = entriesArraySite(at.node);
                add(result, entriesArr);
                if (args[0])
                    rule(args[0], (allocation) => {
                        if (isLayout(allocation))
                            for (const name of fieldsOf(allocation))
                                flow(
                                    field(allocation, name),
                                    entriesArr.pair.value,
                                );
                        else if (
                            isDictionarySite(allocation) ||
                            isArraySite(allocation)
                        )
                            flow(allocation.element, entriesArr.pair.value);
                    });
                return;
            }
            // An object's values: an array of its fields' or entries'.
            case "Object.values": {
                const site = arraySite(at.node);
                add(result, site);
                if (args[0])
                    rule(args[0], (allocation) => {
                        if (isLayout(allocation))
                            for (const name of fieldsOf(allocation))
                                flow(field(allocation, name), site.element);
                        else if (
                            isDictionarySite(allocation) ||
                            isArraySite(allocation)
                        )
                            flow(allocation.element, site.element);
                    });
                return;
            }
            case "Map.prototype.forEach":
                values((element) => callback(0, [element], new FlowNode()));
                return;
            case "Array.prototype.pop":
            case "Array.prototype.shift":
            case "Array.prototype.at":
            case "Array.prototype.find":
            case "Array.prototype.findLast":
                elements((element) => flow(element, result));
                if (name.startsWith("Array.prototype.find"))
                    elements((element) =>
                        callback(0, [element], new FlowNode()),
                    );
                return;
            case "Array.prototype.forEach":
            case "Array.prototype.some":
            case "Array.prototype.every":
            case "Array.prototype.findIndex":
            case "Array.prototype.findLastIndex":
                elements((element) => callback(0, [element], new FlowNode()));
                return;
            // `array.sort(compare)` and `array.reverse()` mutate in place and return the array.
            case "Array.prototype.sort":
                elements((element) =>
                    callback(0, [element, element], new FlowNode()),
                );
                if (self) flow(self, result);
                return;
            case "Array.prototype.reverse":
                if (self) flow(self, result);
                return;
            case "Array.prototype.filter":
            case "Array.prototype.slice":
            case "Array.prototype.concat": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => {
                    flow(element, site.element);
                    if (name === "Array.prototype.filter")
                        callback(0, [element, element], new FlowNode());
                });
                if (name === "Array.prototype.concat")
                    args.forEach((arg, index) => {
                        const exprArg =
                            at.kind === "call"
                                ? at.arguments[index]?.value
                                : undefined;
                        const argNonNull = exprArg
                            ? checker.getNonNullableType(exprArg.type)
                            : undefined;
                        const isArrType =
                            argNonNull !== undefined &&
                            (checker.isArrayType(argNonNull) ||
                                checker.isTupleType(argNonNull));
                        if (isArrType)
                            rule(arg, (allocation) => {
                                if (isArraySite(allocation))
                                    flow(allocation.element, site.element);
                                else if (isEntriesArraySite(allocation))
                                    flow(allocation.pairNode, site.element);
                                else if (isEntriesSite(allocation))
                                    flow(allocation.value, site.element);
                            });
                        else flow(arg, site.element);
                    });
                return;
            }
            case "Array.prototype.map": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => callback(0, [element], site.element));
                return;
            }
            case "Array.prototype.flatMap": {
                const site = arraySite(at.node);
                add(result, site);
                const chunk = new FlowNode();
                elements((element) => callback(0, [element], chunk));
                rule(chunk, (allocation) => {
                    if (isArraySite(allocation))
                        flow(allocation.element, site.element);
                });
                return;
            }
            case "Array.prototype.reduce":
            case "Array.prototype.reduceRight": {
                const accumulator = new FlowNode();
                if (args[1]) flow(args[1], accumulator);
                elements((element) => {
                    if (!args[1]) flow(element, accumulator);
                    callback(0, [accumulator, element], accumulator);
                });
                flow(accumulator, result);
                return;
            }
            default:
                return;
        }
    }

    function block(body: IrBlock, fn: IrFunction): void {
        for (const statement of body.statements) statementFlows(statement, fn);
    }

    function statementFlows(statement: IrStatement, fn: IrFunction): void {
        switch (statement.kind) {
            case "expression":
                expression(statement.value, fn);
                return;
            case "declare":
                if (statement.initializer)
                    flow(
                        expression(statement.initializer, fn),
                        node(statement.local),
                    );
                return;
            case "block":
            case "labeled":
                block(statement.body, fn);
                return;
            case "if":
                expression(statement.test, fn);
                block(statement.then, fn);
                if (statement.otherwise) block(statement.otherwise, fn);
                return;
            case "loop":
                if (statement.test) expression(statement.test, fn);
                if (statement.update) expression(statement.update, fn);
                block(statement.body, fn);
                return;
            case "for-of": {
                const iterable = expression(statement.iterable, fn);
                const local = node(statement.local);
                const entries = entryLoops.has(statement.local)
                    ? new FlowNode()
                    : undefined;
                if (entries) entryValues.set(statement.iterable, entries);
                rule(iterable, (allocation) => {
                    if (isArraySite(allocation) || isSetSite(allocation))
                        flow(allocation.element, local);
                    else if (isEntriesArraySite(allocation))
                        flow(allocation.pairNode, local);
                    else if (isEntriesSite(allocation))
                        flow(allocation.value, local);
                    else if (isJsonSite(allocation)) add(local, allocation);
                    else if (
                        entries &&
                        isMapSite(allocation) &&
                        !allocation.weak
                    )
                        flow(allocation.element, entries);
                });
                // A map's values or a set's values/keys (`mapIteration`).
                const iteration = mapIteration(statement.iterable);
                if (
                    iteration?.part === "values" ||
                    iteration?.part === "members"
                )
                    rule(node(iteration.receiver), (allocation) => {
                        if (
                            (iteration.part === "values" &&
                                isMapSite(allocation) &&
                                !allocation.weak) ||
                            (iteration.part === "members" &&
                                isSetSite(allocation))
                        )
                            flow(allocation.element, local);
                    });
                const entriesObject = entries
                    ? objectEntriesOf(statement.iterable)
                    : undefined;
                if (entriesObject && entries)
                    rule(node(entriesObject), (allocation) => {
                        if (isDictionarySite(allocation))
                            flow(allocation.element, entries);
                        else if (isJsonSite(allocation))
                            add(entries, allocation);
                    });
                block(statement.body, fn);
                return;
            }
            case "for-in":
                expression(statement.object, fn);
                block(statement.body, fn);
                return;
            case "switch":
                expression(statement.discriminant, fn);
                for (const each of statement.cases) {
                    if (each.test) expression(each.test, fn);
                    block(each.body, fn);
                }
                return;
            case "break":
            case "continue":
                return;
            case "return":
                if (statement.value)
                    flow(expression(statement.value, fn), returned(fn));
                return;
            case "throw":
                expression(statement.value, fn);
                return;
            case "try":
                block(statement.body, fn);
                if (statement.handler) block(statement.handler, fn);
                if (statement.finalizer) block(statement.finalizer, fn);
                return;
        }
    }

    // A method, constructor, or arrow function lexically enclosed in an
    // instance member runs on the instances of its class and subclasses.
    const arrowFunctionsByClass = new Map<IrClass, IrFunction[]>();
    const declaredClasses = classesByDeclaration(program);
    for (const fn of program.functions) {
        const owner = enclosingClassOfArrow(fn, declaredClasses);
        if (!owner) continue;
        const list = arrowFunctionsByClass.get(owner);
        if (list) list.push(fn);
        else arrowFunctionsByClass.set(owner, [fn]);
    }
    for (const layout of program.layouts)
        for (let owner = layout.class; owner; owner = owner.base)
            for (const fn of [
                ...owner.methods.values(),
                ...(owner.construct ? [owner.construct] : []),
                ...(arrowFunctionsByClass.get(owner) ?? []),
            ])
                add(receiver(fn), layout);
    // An accessor runs on the instances of its class and of the classes
    // extending it: its getter's result is the property's value, its
    // setter's parameter what is stored.
    for (const layout of program.layouts)
        for (let owner = layout.class; owner; owner = owner.base)
            for (const [name, accessor] of owner.accessors) {
                const slot = field(layout, name);
                storeInto(slot, undefined);
                const self = new FlowNode();
                add(self, layout);
                if (accessor.get) call(accessor.get, [], slot, self);
                if (accessor.set)
                    call(accessor.set, [slot], new FlowNode(), self);
            }
    for (const fn of program.functions) {
        current = fn;
        for (const parameter of fn.parameters)
            if (parameter.initializer)
                flow(
                    expression(parameter.initializer, fn),
                    node(parameter.local),
                );
        block(fn.body, fn);
    }
    // Drain the work stack to a fixed point, visiting targets in insertion order.
    for (let at = pending.pop(); at; at = pending.pop()) {
        const value = pendingValues.pop()!;
        if (at.targets) {
            const id = ids.get(value);
            for (const target of at.targets) add(target, value, id);
        }
        if (at.rules) for (const fire of at.rules) fire(value);
    }

    // `Object.assign(target, ...sources)` reshapes `target` unless every source
    // is a non-spread, non-reshaped literal layout whose own keys (and concrete
    // checked type's keys, with no index signature or top/generic type) are
    // already own keys of `target`. Run to a fixed point because reshaping a
    // source can reshape a downstream target.
    const spreadLayouts = new Set(spreads.map(([layout]) => layout));
    const UNSAFE_ASSIGN_SOURCE_FLAGS =
        ts.TypeFlags.Any |
        ts.TypeFlags.Unknown |
        ts.TypeFlags.NonPrimitive |
        ts.TypeFlags.TypeParameter |
        ts.TypeFlags.Conditional |
        ts.TypeFlags.IndexedAccess |
        ts.TypeFlags.Substitution;
    const sourceTypeFitsTarget = (
        type: ts.Type,
        targetFieldNames: ReadonlySet<string>,
    ): boolean => {
        const members = presentMembers(type);
        if (members.length === 0) return false;
        return members.every((member) => {
            if (member.flags & UNSAFE_ASSIGN_SOURCE_FLAGS) return false;
            if (
                checker.getIndexTypeOfType(member, ts.IndexKind.String) ||
                checker.getIndexTypeOfType(member, ts.IndexKind.Number)
            )
                return false;
            const props = checker.getPropertiesOfType(member);
            return (
                props.length > 0 &&
                props.every((prop) => targetFieldNames.has(prop.getName()))
            );
        });
    };
    reshapeAssignTargets(
        objectAssigns,
        reshaped,
        (target, source, literals) => {
            const targetFieldNames = new Set(target.fields.map((f) => f.name));
            return (
                sourceTypeFitsTarget(source.type, targetFieldNames) &&
                literals.every(
                    (s) =>
                        !spreadLayouts.has(s) &&
                        lacking(s).length === 0 &&
                        s.fields.every((f) => targetFieldNames.has(f.name)),
                )
            );
        },
    );

    // A function's layouts are those its calls return.
    const storedNode = (value: IrStored): FlowNode | undefined =>
        "body" in value
            ? returns.get(value)
            : "layout" in value && "field" in value
              ? fields.get(`${value.layout.id}.${value.field.name}`)
              : nodes.get(value);

    return {
        awaitedOnly,
        nativeAsync,
        entryLoops,
        tested,
        numericOperands,
        nodes,
        fields,
        returns,
        receivers,
        sites,
        typedSites,
        dictionarySites,
        setSites,
        mapSites,
        jsonSites,
        promiseSites,
        slotStores,
        reshaped,
        spreads,
        objectAssigns,
        field,
        lacking,
        fieldsOf,
        fieldType,
        keyedFields,
        storedNode,
    };
}
