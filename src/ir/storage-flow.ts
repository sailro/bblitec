import ts from "typescript";

import { isStaticMember } from "../compiler/class-members.js";
import { pinnedMatrix } from "../compiler/data-types.js";
import {
    CONTAINER_METHOD_FACTS,
    keepsNothing,
} from "../compiler/library-call-facts.js";
import { declaredInDefaultLibrary, libraryName } from "../compiler/symbols.js";
import { keyIndex } from "../compiler/syntax.js";
import { writable } from "../compiler/writable.js";
import { namedFields, typeProperties } from "./literals.js";
import { memo } from "./memo.js";
import { site } from "./site.js";
import {
    arrayElementType,
    boundedTupleElements,
    unionMembers,
    spreadLanes,
    presentMembers,
    stringLiteralValues,
    tellsNothing as typeTellsNothing,
    valueKindOf,
    shareKind,
} from "../compiler/type-facts.js";
import {
    assertedPresent,
    EQUALITY_OPERATORS,
    classMethod,
    engineCallName,
    isGlobalObject,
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
    ITERATOR_FIELD,
    unview,
    fieldsSetAfter,
    getterProperty,
    getterField,
    hasGetterField,
    isCopy,
    type IrCopy,
} from "./model.js";
import { primitiveType, primitiveValue } from "./effects.js";
import { StaticAccess } from "./static-access.js";
import { followAbsences } from "./storage-absences.js";
import { emptySlots, type EmptySlots } from "./storage-holes.js";
import { readsThis, returnedValues, walker, walkFunction } from "./walk.js";
// Read at call time only: intrinsics.ts reaches storage.ts through its imports.
import { typedArrayMethod } from "./intrinsics.js";
import { engineOperation, typedArrayElementCpp } from "../engine-operations.js";
import { CLUSTERED_LIGHT_FIELDS } from "../compiler/assignments.js";
import { SCHEDULERS } from "../compiler/schedulers.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import {
    arraySiteType,
    assertsEngineObject,
    DATA_VIEW,
    FlowNode,
    classAccessor,
    constantIndex,
    containerClass,
    collectionPartType,
    dictionaryValueType,
    classesByDeclaration,
    enclosingClassOfArrow,
    isArraySite,
    isDictionarySite,
    isEntriesArraySite,
    isEntriesSite,
    isFunction,
    isHostType,
    dataLayout,
    engineHandleKind,
    isDataType,
    isIteratorSite,
    hasLibraryProperty,
    documentNames,
    isJsonSite,
    parsedMemberType,
    parsedNames,
    isLayout,
    isMapSite,
    IMPLICIT_CALL_FIELDS,
    isPromiseSite,
    isSetSite,
    mapEntryPairs,
    arrayElement,
    iteratedElement,
    iteratedSite,
    keepsHoles,
    mapIteration,
    matchesNarrowedType,
    meetsDemand,
    arraySiteElementType,
    objectDemand,
    objectEntriesOf,
    parsedShape,
    representationOf,
    spreadBranches,
    type Allocation,
    type ArraySite,
    type DictionarySite,
    type EntriesArraySite,
    type IteratorSite,
    type JsonSite,
    type MapSite,
    type ObjectDemand,
    type ParsedShape,
    type PromiseSite,
    type SetSite,
    type TypedSite,
    askedTypeAt,
    ownTypeAt,
    takesProperty,
    tellsNoFields,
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
): Pick<
    StorageFlowResult,
    "awaited" | "awaitedOnly" | "nativeAsync" | "returnsPromise"
> {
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
    const access = new StaticAccess(program);
    const closures: (IrExpression & { kind: "closure" })[] = [];
    for (const fn of program.functions) {
        walkFunction(
            fn,
            (value) => {
                access.visit(value);
                if (value.kind === "await") awaited.add(unview(value.value));
                else if (value.kind === "closure") closures.push(value);
                else if (value.kind === "local") read.add(value.local);
                else if (
                    value.kind === "call" &&
                    value.callee.kind === "function"
                )
                    called.push([value, value.callee.function]);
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
        if (!local || read.has(local) || access.read.has(statics.get(local)!))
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
    return { awaited, awaitedOnly, nativeAsync, returnsPromise };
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

/** A local declared with a value, and that value. */
type Declaration = readonly [IrLocal, IrExpression];

/**
 * The `for...of` locals the program reads only at index 0 or 1 (`for
 * (const [key, value] of map)`), directly or through one local its read
 * declares (the destructuring's), each with the iterable its loop takes:
 * over a native map, a copy of each entry's key and value. Beside them, the
 * program's locals declared with a value, in its order.
 */
function mapEntryLoops(program: IrProgram): {
    readonly entryLoops: Map<IrLocal, IrExpression>;
    readonly declarations: readonly Declaration[];
} {
    const declarations: Declaration[] = [];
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
                else if (statement.kind === "declare" && statement.initializer)
                    declarations.push([statement.local, statement.initializer]);
            },
        );
    for (const [local, initializer] of declarations) {
        const read = unview(initializer);
        if (read.kind === "local" && loops.has(read.local) && plain(local)) {
            aliases.set(local, read.local);
            aliasReads.add(read);
        }
    }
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
    return { entryLoops: entries, declarations };
}

/**
 * The expressions whose consumer cannot tell undefined from NaN, so a
 * number read that may be undefined (an element past the end, a property
 * an object lacks) can be held as a number, its undefined NaN: an operand
 * of an arithmetic, bitwise or relational operator, of `+` or an equality
 * whose other operand is a number, of unary `-`, `+`, `~` or `!`, an
 * argument of a `Math` function, a condition, the left of `||`, the value of a compound numeric store, and
 * a store into a number local every read of which is one of these. A view
 * or a conditional in such a place passes it on to its value or its arms.
 * `locals`: the number locals every read of which is one of them; `reads`:
 * every local read.
 */
function lenientNumberReads(
    program: IrProgram,
    checker: ts.TypeChecker,
): {
    readonly operands: ReadonlySet<IrExpression>;
    readonly locals: ReadonlySet<IrLocal>;
    readonly reads: ReadonlySet<IrLocal>;
} {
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
    const present = (value: IrExpression): boolean =>
        isNumber(value) && !isNullishConstant(value);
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
                            // Two values asserted present may be the same
                            // undefined, which NaN is not.
                            (EQUALITY_OPERATORS.has(value.operator) &&
                                !(
                                    assertedPresent(value.left) &&
                                    assertedPresent(value.right)
                                ))
                        ) {
                            if (present(value.right)) operands.add(value.left);
                            if (present(value.left)) operands.add(value.right);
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
                    case "call":
                        if (
                            value.callee.kind === "keyed-method" &&
                            numberKeyed(value.callee.receiver)
                        )
                            operands.add(value.callee.key);
                        if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name.startsWith("Math.")
                        )
                            for (const each of value.arguments)
                                if (!each.spread) operands.add(each.value);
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
    const readAsNumber = (local: IrLocal): boolean =>
        representationOf(checker, local.type).kind === "number" &&
        (reads.get(local) ?? []).every((read) => operands.has(read));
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
            if (readAsNumber(local)) values.forEach(add);
    }
    return {
        operands,
        locals: new Set([...reads.keys()].filter(readAsNumber)),
        reads: new Set(reads.keys()),
    };
}

/** The name of a document's members at an index (`documentMember`), which no property has. */
const DOCUMENT_ITEMS = "[]";

/**
 * Library operations and constructors that may change the objects they are
 * given or give them back (`Object.defineProperty`, `event.detail`): any
 * other reads them and calls their functions with values of its own.
 */
const HANDS_BACK =
    /^(?:Object|Reflect|Promise|Array|Map|Set|WeakMap|WeakRef|Proxy|FinalizationRegistry|(?:\w*Generator|\w*Iterator|\w*Function)\.prototype|EventTarget\.prototype\.dispatchEvent|dispatchEvent|\w*(?:Event|Error))\b/;
/** The traps of a proxy's handler whose values are followed, and what each is given. */
const PROXY_TRAPS: ReadonlyMap<
    string,
    readonly ("target" | "proxy" | "value")[]
> = new Map([
    ["get", ["target", "value", "proxy"]],
    ["set", ["target", "value", "value", "proxy"]],
    ["has", ["target", "value"]],
    ["deleteProperty", ["target", "value"]],
    ["defineProperty", ["target", "value", "value"]],
]);
const FORWARDED_CALL =
    /^(?:Callable|Newable)?Function\.prototype\.(call|apply|bind)$/;
const ITERATOR_INTRINSICS =
    /^(?:Array|Map|Set)\.prototype\.(?:entries|keys|values)$/;
/** The method `name` of a container's class, its `Symbol.iterator` the one it is. */
const iteratorMethod = (library: string, name: string): string =>
    name !== ITERATOR_FIELD ? name : library === "Map" ? "entries" : "values";

/** Values, local bindings and private names have their own storage places. */
type FlowKey = IrExpression | IrLocal | IrPrivateName;

/** What a program stores under a field's name in objects not followed. */
export interface UnfollowedStores {
    /** The field's declared type, which a store of no expression's value is of. */
    readonly type: ts.Type;
    readonly stores: ReadonlySet<IrExpression | undefined>;
}

/** The solved inclusion-based flow graph and whole-program pre-scans. */
export interface StorageFlowResult {
    /** The functions a call the flow follows, or code outside the program, may run: only their bodies flow. */
    readonly entered: ReadonlySet<IrFunction>;
    /** What an `await` takes directly. */
    readonly awaited: ReadonlySet<IrExpression>;
    readonly awaitedOnly: ReadonlySet<IrFunction>;
    readonly nativeAsync: ReadonlySet<IrFunction>;
    /** The functions a `return` of which may give a promise. */
    readonly returnsPromise: ReadonlySet<IrFunction>;
    readonly entryLoops: ReadonlyMap<IrLocal, IrExpression>;
    /** What only a test reads (`testedValues`): it holds nothing together. */
    readonly tested: ReadonlySet<object>;
    readonly numericOperands: ReadonlySet<IrExpression>;
    /** The number locals whose every read is one. */
    readonly numericLocals: ReadonlySet<IrLocal>;
    /** The locals the program reads. */
    readonly readLocals: ReadonlySet<IrLocal>;
    /**
     * The arrays an engine object keeps as the program's own (a clustered
     * light's `position`): it writes their elements, and a read of the
     * object gives them back dynamic.
     */
    readonly sharedArrays: ReadonlySet<ArraySite>;
    readonly emptySlots: EmptySlots;
    readonly nodes: ReadonlyMap<FlowKey, FlowNode>;
    readonly fields: ReadonlyMap<string, FlowNode>;
    /** The properties the program gives library objects, held in dynamic objects. */
    readonly givenProperties: readonly FlowNode[];
    readonly returns: ReadonlyMap<IrFunction, FlowNode>;
    /** The program's functions each call may run, those it knows of. */
    readonly callTargets: ReadonlyMap<IrExpression, ReadonlySet<IrFunction>>;
    readonly receivers: ReadonlyMap<IrFunction, FlowNode>;
    /** Each array by the node making it, those of parsed JSON by their type. */
    readonly sites: ReadonlyMap<ts.Node | ts.Type, ArraySite>;
    /** The types parsed JSON takes the place of each layout's objects under. */
    readonly parsedTypes: ReadonlyMap<IrLayout, ReadonlySet<ts.Type>>;
    /** The fields a literal leaves out that a store in an object not followed may give it. */
    readonly storedUnfollowed: ReadonlyMap<FlowNode, UnfollowedStores>;
    readonly typedSites: ReadonlyMap<ts.Node, TypedSite>;
    readonly dictionarySites: ReadonlyMap<ts.Node | ts.Type, DictionarySite>;
    /** The program's own properties of the Window, held dynamically. */
    readonly ownWindow: DictionarySite | undefined;
    readonly setSites: ReadonlyMap<ts.Node, SetSite>;
    readonly mapSites: ReadonlyMap<ts.Node, MapSite>;
    readonly jsonSites: ReadonlyMap<ts.Node, JsonSite>;
    readonly promiseSites: ReadonlyMap<ts.Node, PromiseSite>;
    /** What field `name` of `layout`'s objects is stored from: undefined for a store the analysis does not see whole (a compound store, a copy, an accessor). */
    readonly storesOf: (
        layout: IrLayout,
        name: string,
    ) => readonly (IrExpression | undefined)[];
    readonly reshaped: ReadonlyMap<IrLayout, string>;
    /** The places holding objects among other values their type does not tell apart. */
    readonly untold: ReadonlySet<FlowNode>;
    /** The containers a library call defines properties of, and which: no native one takes them. */
    readonly redefined: ReadonlyMap<Allocation, string>;
    /** The places holding none but objects their type does not say, or asserted to be of a type none of their objects meets. */
    readonly misnamed: ReadonlySet<FlowNode>;
    /** The functions `value` may be. */
    readonly valueFunctions: (value: IrStored) => readonly IrFunction[];
    /** The functions field `name` holds of the literals and instances `receiver` may be. */
    readonly fieldFunctions: (
        receiver: IrExpression,
        name: string,
    ) => readonly IrFunction[];
    /** Whether `value` reads a property nothing gives any of the literals its object may be, whatever that is asserted to be. */
    readonly readsLacked: (value: IrExpression) => boolean;
    /** The records of anything read as another type where the program says so. */
    readonly records: ReadonlySet<Allocation>;
    /** The properties a program deletes of each literal's objects, whose type names them all. */
    readonly removed: ReadonlyMap<IrLayout, ReadonlySet<string>>;
    /** The literals, their type naming all their properties, an `Object.assign` of other sources than such literals targets. */
    readonly assignedByName: ReadonlySet<IrLayout>;
    /** The fields `Object.assign` gives an object their type does not name, and where. */
    readonly misassigned: ReadonlyMap<FlowNode, string>;
    /** Each literal's copies: the literal, what it may copy, and the member. */
    readonly spreads: readonly [
        IrExpression & { kind: "object-members" },
        readonly IrExpression[],
        IrCopy,
    ][];
    readonly objectAssigns: readonly [
        IrExpression,
        FlowNode,
        readonly FlowNode[],
        readonly IrExpression[],
    ][];
    readonly field: (layout: IrLayout, name: string) => FlowNode;
    readonly lacking: (layout: IrLayout) => readonly string[];
    /** The properties a store by name gives each layout's objects, those they are made with included. */
    readonly storedNames: ReadonlyMap<IrLayout, ReadonlySet<string>>;
    readonly fieldsOf: (layout: IrLayout) => readonly string[];
    readonly fieldType: (layout: IrLayout, name: string) => ts.Type | undefined;
    readonly keyedFields: (
        key: IrExpression,
        layout: IrLayout,
    ) => readonly string[] | undefined;
    readonly storedNode: (value: IrStored) => FlowNode | undefined;
}

/**
 * Gives `reshape` each layout an `Object.assign` call targets, unless the
 * call lists its sources (no spread), each holds un-reshaped literals alone,
 * and `sourceIsSafe` holds for it. Runs to a fixed point: reshaping a source
 * can reshape a downstream target.
 */
export function reshapeAssignTargets(
    objectAssigns: StorageFlowResult["objectAssigns"],
    reshaped: ReadonlyMap<IrLayout, string>,
    reshape: (layout: IrLayout, why: string) => void,
    sourceIsSafe: (
        target: IrLayout,
        source: IrExpression,
        literals: readonly IrLayout[],
    ) => boolean,
): void {
    const given = new Set<IrLayout>();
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
                if (
                    !isLayout(allocation) ||
                    reshaped.has(allocation) ||
                    given.has(allocation)
                )
                    continue;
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
                    given.add(allocation);
                    reshape(allocation, `Object.assign at ${site(at.node)}`);
                    changed = true;
                }
            }
        }
    }
}

/**
 * Whether a value may be one its type leaves out: the checker drops the
 * right operand of a `??` or `||` whose left one it takes to be always
 * present, as it does an element read (`rows[0] ?? fallback`), and gives the
 * locals declared with the result that type.
 */
function outsideItsType(
    declarations: readonly Declaration[],
    checker: ts.TypeChecker,
): (value: IrExpression | IrLocal) => boolean {
    const locals = new Set<IrLocal>();
    const outside = (value: IrExpression | IrLocal): boolean => {
        if ("declaration" in value) return locals.has(value);
        const read = unview(value);
        return read.kind === "local"
            ? locals.has(read.local)
            : read.kind === "logical" &&
                  read.operator !== "&&" &&
                  !checker.isTypeAssignableTo(
                      checker.getNonNullableType(read.right.type),
                      read.type,
                  );
    };
    for (const [local, initializer] of declarations)
        if (
            ts.isVariableDeclaration(local.declaration) &&
            !local.declaration.type &&
            outside(initializer)
        )
            locals.add(local);
    return outside;
}

/** `solveStorageFlow` with all the storage analysis asks of it. */
export function buildStorageFlow(
    program: IrProgram,
    checker: ts.TypeChecker,
): StorageFlowResult {
    return solveStorageFlow(program, checker).finish();
}

/**
 * The properties a program gives a library object, a function most often
 * (`Object.assign(fn, ...)`, `fn.x = value`), `rest` those of no known
 * name; `opened` takes each, the ones named later too.
 */
interface GivenProperties {
    readonly named: Map<string, FlowNode>;
    readonly rest: FlowNode;
    readonly opened: ((held: FlowNode) => void)[];
}

/**
 * What the program stores of its own in a document's members, whatever
 * object of the document has them, by the member's name; those at an
 * index are one (`DOCUMENT_ITEMS`). `keyed` is what a key the run time
 * knows stores, and `any` everything.
 */
interface DocumentMembers {
    readonly named: Map<string, FlowNode>;
    readonly keyed: FlowNode;
    readonly any: FlowNode;
}

/** What the storage flow is solved from. */
interface FlowInput {
    readonly program: IrProgram;
    readonly checker: ts.TypeChecker;
    /** The loops over a map's entries (`mapEntryLoops`). */
    readonly entryLoops: ReturnType<typeof mapEntryLoops>["entryLoops"];
    readonly isOutsideItsType: ReturnType<typeof outsideItsType>;
    readonly asyncFacts: ReturnType<typeof nativeAsyncCandidates>;
}

/** What each place of a program holds (`solveStorageFlow`), solved when a pass first asks. */
export type ProgramFlow = () => Pick<StorageFlowResult, "nodes" | "fields">;

/** The flow of the program as it is, for the passes up to the next that rewrites it. */
export function programFlow(
    program: IrProgram,
    checker: ts.TypeChecker,
): ProgramFlow {
    let solved: ReturnType<ProgramFlow> | undefined;
    return () => (solved ??= solveStorageFlow(program, checker));
}

/**
 * Builds and solves the whole-program inclusion-based flow graph to a fixed
 * point: what each place holds, which is all a rewrite of the program asks.
 * `finish` finds the rest, recording reshaped layouts, field slot stores,
 * spreads, and site maps for downstream representation and native-allocation
 * analysis.
 */
export function solveStorageFlow(
    program: IrProgram,
    checker: ts.TypeChecker,
): Pick<StorageFlowResult, "nodes" | "fields"> & {
    readonly finish: () => StorageFlowResult;
} {
    const { entryLoops, declarations } = mapEntryLoops(program);
    const input = {
        program,
        checker,
        entryLoops,
        isOutsideItsType: outsideItsType(declarations, checker),
        asyncFacts: nativeAsyncCandidates(program, checker),
    };
    const typeReads = createTypeReads(input);
    const places = createPlaces({ ...input, ...typeReads });
    const layouts = createLayouts({ ...input, ...typeReads });
    const typeTests = createTypeTests({
        ...input,
        ...typeReads,
        ...places,
        ...layouts,
    });
    const known = {
        ...input,
        ...typeReads,
        ...places,
        ...layouts,
        ...typeTests,
    };
    const graph = createGraph(known);
    const reshaping = createReshaping({ ...known, ...graph });
    const outsideUses = createOutsideUses({ ...known, ...graph, ...reshaping });
    const siteMakers = createSites({
        ...known,
        ...graph,
        ...reshaping,
        ...outsideUses,
    });
    const flowing = {
        ...known,
        ...graph,
        ...reshaping,
        ...outsideUses,
        ...siteMakers,
    };
    const calling = createCalls(flowing);
    const iteration = createIteration({ ...flowing, ...calling });
    const documents = createDocuments(flowing);
    const copying = createCopies({ ...flowing, ...calling });
    const libraryCalls = createLibraryCalls({
        ...flowing,
        ...calling,
        ...iteration,
        ...copying,
    });
    const walk = createWalk({
        ...flowing,
        ...calling,
        ...iteration,
        ...documents,
        ...copying,
        ...libraryCalls,
    });
    enterProgram({ ...flowing, ...calling });
    const mistyped = solve({ ...flowing, ...documents, ...walk });
    const { nodes, fields } = places;
    return {
        nodes,
        fields,
        finish: () =>
            describeFlow({ ...flowing, ...calling, ...copying, mistyped }),
    };
}

/** What the stages from the graph on read. */
type Known = FlowInput & TypeReads & Places & Layouts & TypeTests;
/** What the stages that make values flow read. */
type Flowing = Known & Graph & Reshaping & OutsideUses & SiteMakers;

/** What the types the program declares say of the objects read as them. */
function createTypeReads({ checker }: FlowInput) {
    /** What each type asks of an object (`objectDemand`). */
    const demands = new Map<ts.Type, ObjectDemand | undefined>();
    const demandOf = (type: ts.Type): ObjectDemand | undefined => {
        if (!demands.has(type)) demands.set(type, objectDemand(checker, type));
        return demands.get(type);
    };
    const shapes = new Map<ts.Type, ParsedShape | undefined>();
    const shapeOf = (type: ts.Type | undefined): ParsedShape | undefined => {
        if (type && !shapes.has(type))
            shapes.set(type, parsedShape(checker, type));
        return type && shapes.get(type);
    };
    /** The type a read's place is declared with, before control flow narrows the read. */
    const declaredReadType = (value: IrExpression): ts.Type | undefined => {
        switch (value.kind) {
            case "local":
                return value.local.type;
            case "property": {
                const owner = checker.getNonNullableType(value.object.type);
                const property = checker.getPropertyOfType(owner, value.name);
                return property
                    ? checker.getTypeOfSymbol(property)
                    : checker.getIndexTypeOfType(owner, ts.IndexKind.String);
            }
            case "element":
                return checker.getIndexTypeOfType(
                    checker.getNonNullableType(value.object.type),
                    primitiveValue(value.index) &&
                        valueKindOf(value.index.type) === "number"
                        ? ts.IndexKind.Number
                        : ts.IndexKind.String,
                );
            case "private":
                return undefined;
            default:
                return value.type;
        }
    };
    /**
     * What a place's type asks of an object, and whether the objects it holds
     * are all the browser's or the engine's (`isHostType`). A read of a union
     * narrowed to some of its members may give the others still: a call may
     * have stored one since the test that narrowed it, but in a local no
     * other function writes.
     */
    const toldBy = (
        key: IrExpression | IrLocal,
    ): {
        readonly demand: ObjectDemand | undefined;
        readonly host: boolean;
    } => {
        const told = (type: ts.Type | undefined, otherwise?: ts.Type) => ({
            demand:
                type && (demandOf(type) ?? (otherwise && demandOf(otherwise))),
            host: isHostType(type ?? key.type),
        });
        if (!("node" in key)) return told(key.type);
        if (
            key.kind === "local" &&
            !(key.local.reassigned && key.local.captured)
        )
            return told(key.type, key.local.type);
        const declared = declaredReadType(key);
        const tells =
            !declared ||
            !(declared.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown));
        return told(declared, tells ? undefined : key.type);
    };
    /** Whether `type` is a call's that gives nothing, an optional one's (`f?.()`) too. */
    const isVoid = (type: ts.Type): boolean => {
        const parts = unionMembers(type);
        return (
            parts.some((part) => part.flags & ts.TypeFlags.Void) &&
            parts.every(
                (part) =>
                    part.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined),
            )
        );
    };
    /** Whether neither of two types that name objects can be the other: a test narrows none to the other. */
    const unrelatedTypes = (one: ts.Type, other: ts.Type): boolean =>
        !tellsNothing(one) &&
        !tellsNothing(other) &&
        !checker.isTypeAssignableTo(one, other) &&
        !checker.isTypeAssignableTo(other, one);
    /** Whether an array type says what its elements are. */
    const namesElements = (type: ts.Type): boolean => {
        const element = arrayElementType(checker, type);
        return element !== undefined && !namesNone(element);
    };
    /** Whether a type does not say which properties its objects have, nor of what they are. */
    const namesNone = (type: ts.Type): boolean =>
        tellsNothing(type) ||
        tellsNothing(checker.getIndexTypeOfType(type, ts.IndexKind.String));
    const tellsNothing = (type: ts.Type | undefined): boolean =>
        type !== undefined && typeTellsNothing(checker, type);
    /** Whether an array may be of an object type: one of its members names nothing, or something arrays have. */
    const mayBeArray = (type: ts.Type): boolean =>
        presentMembers(type).some((member) => {
            const properties = checker.getPropertiesOfType(member);
            return (
                properties.length === 0 ||
                properties.some(({ name }) =>
                    hasLibraryProperty(Array.prototype, name),
                )
            );
        });
    return {
        demandOf,
        shapeOf,
        toldBy,
        isVoid,
        unrelatedTypes,
        namesElements,
        namesNone,
        tellsNothing,
        mayBeArray,
    };
}
type TypeReads = ReturnType<typeof createTypeReads>;

/**
 * The places of the flow graph: one of each expression, local, field and
 * result, and of what a container holds.
 */
function createPlaces({
    isOutsideItsType,
    checker,
    toldBy,
    shapeOf,
    isVoid,
    demandOf,
}: FlowInput & TypeReads) {
    /** What a map entry's index 0 and index 1 read, by its loop's iterable (`entryLoops`). */
    const entryParts = new Map<IrExpression, readonly [FlowNode, FlowNode]>();
    const nodes = new Map<FlowKey, FlowNode>();
    /** The elements of each array `map` reads, with those of the array it makes. */
    const mappedElements: [FlowNode, FlowNode][] = [];
    const fields = new Map<string, FlowNode>();
    const returns = new Map<IrFunction, FlowNode>();
    const callTargets = new Map<IrExpression, Set<IrFunction>>();
    const receivers = new Map<IrFunction, FlowNode>();
    const sites = new Map<ts.Node | ts.Type, ArraySite>();
    const pending: FlowNode[] = [];
    const pendingValues: Allocation[] = [];
    const node = (key: FlowKey): FlowNode =>
        memo(nodes, key, () => {
            if (!("type" in key)) return new FlowNode();
            const typed = !isOutsideItsType(key);
            const { demand, host } = toldBy(key);
            const read = "node" in key;
            const made = new FlowNode(
                typed ? demand : undefined,
                read,
                typed ? shapeOf(key.type) : undefined,
                host,
            );
            if (read && isVoid(key.type)) made.unread = true;
            return made;
        });
    /** Each layout's fields read under a name it is not made with. */
    const absentFields = new Map<IrLayout, FlowNode[]>();
    const keyedPlace = (): FlowNode => {
        const place = new FlowNode();
        place.keyed = true;
        return place;
    };
    /** What a store, a spread or an `Object.assign` at keys only the run time knows gives a layout. */
    const keyedCopies = new Map<IrLayout, FlowNode>();
    const returned = (fn: IrFunction): FlowNode => {
        return memo(returns, fn, () =>
            fn.async || fn.generator
                ? new FlowNode()
                : elementPlace(fn.returnType),
        );
    };
    const receiver = (fn: IrFunction): FlowNode => {
        return memo(receivers, fn, () => new FlowNode());
    };
    /**
     * The type a container is made as: the one its context declares it, which
     * says what may be stored in it later, else its own.
     */
    const madeType = (at: ts.Node): ts.Type | undefined =>
        arraySiteType(checker, { node: at });
    /** A place declared of `type`: a field, a result, a container's elements. */
    const elementPlace = (type: ts.Type | undefined): FlowNode =>
        new FlowNode(
            type && demandOf(type),
            false,
            shapeOf(type),
            type && isHostType(type),
        );
    const arraySite = (at: ts.Node, made?: ts.Type): ArraySite => {
        return memo(sites, at, (): ArraySite => {
            const type = made ?? madeType(at);
            return {
                kind: "array-site",
                node: at,
                ...(made && { type: made }),
                element: elementPlace(type && arrayElementType(checker, type)),
            };
        });
    };
    const taintedSlots = new Set<ArraySite>();
    /** What each field slot is stored from (`StorageFlowResult.storesOf`). */
    const slotStores = new Map<FlowNode, (IrExpression | undefined)[]>();
    const storeInto = (slot: FlowNode, value: IrExpression | undefined) => {
        const stores = slotStores.get(slot);
        if (stores) stores.push(value);
        else slotStores.set(slot, [value]);
    };
    // The properties the program itself gives the Window, a dictionary no
    // native value holds: its code alone reads them and calls what they hold.
    const browser: { window: DictionarySite | undefined } = {
        window: undefined,
    };
    return {
        entryParts,
        nodes,
        mappedElements,
        fields,
        returns,
        callTargets,
        receivers,
        sites,
        pending,
        pendingValues,
        node,
        absentFields,
        keyedPlace,
        keyedCopies,
        returned,
        receiver,
        madeType,
        elementPlace,
        arraySite,
        taintedSlots,
        slotStores,
        storeInto,
        browser,
    };
}
type Places = ReturnType<typeof createPlaces>;

/**
 * The fields each layout has: those declared, those the program adds, and
 * those it removes.
 */
function createLayouts({ checker, tellsNothing }: FlowInput & TypeReads) {
    /**
     * The layouts whose objects may hold other properties than their
     * fields, or not in their order: a store of another name, a run-time
     * key, a delete, a spread, a computed member or an accessor, or a
     * library call that defines properties. Their reads go through the
     * object's shape (`IrStorage.field`).
     */
    // Each reshaped layout, and what first reshaped it (`IrStorage.report`).
    const reshaped = new Map<IrLayout, string>();
    const redefined = new Map<Allocation, string>();
    /**
     * The members of the type a literal's context declares it, else its own,
     * where they say every property its objects have: a run-time key names
     * one of them, and what stores, deletes or assigns at such keys goes by
     * name.
     */
    const closedMembers = (layout: IrLayout): readonly ts.Type[] =>
        memo(closedTypes, layout, () => {
            const type =
                layout.kind === "literal" &&
                (declaredType(layout) ?? ownTypeAt(checker, layout.site));
            const members = type ? unionMembers(type) : [];
            return members.every(
                (each) =>
                    checker.getPropertiesOfType(each).length > 0 &&
                    checker.getIndexInfosOfType(each).length === 0,
            )
                ? members
                : [];
        });
    const closedTypes = new Map<IrLayout, readonly ts.Type[]>();
    const closed = (layout: IrLayout): boolean =>
        closedMembers(layout).length > 0;
    /** The properties a program deletes of each closed literal's objects. */
    const removed = new Map<IrLayout, Set<string>>();
    /** The properties a store by name gives each layout's objects, those they are made with included. */
    const storedNames = new Map<IrLayout, Set<string>>();
    /** Removes the properties `names` of a closed literal's objects, without them those its type says it may lack. */
    const remove = (layout: IrLayout, names?: readonly string[]): void => {
        const gone = memo(removed, layout, () => new Set<string>());
        for (const name of names ?? fieldsOf(layout))
            if (
                names ||
                closedMembers(layout).some((each) => {
                    const property = checker.getPropertyOfType(each, name);
                    return (
                        !property ||
                        (property.flags & ts.SymbolFlags.Optional) !== 0
                    );
                })
            )
                gone.add(name);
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
        if (layout.data) return layout.data;
        const type =
            layout.kind === "literal" && ts.isExpression(layout.site)
                ? askedTypeAt(checker, layout.site)
                : undefined;
        return type && checker.getNonNullableType(type);
    };
    const lacking = (layout: IrLayout): readonly string[] => {
        let found = declaredFields.get(layout);
        if (found) return found;
        const type = declaredType(layout);
        found = type
            ? typeProperties(checker, type)
                  .map(({ name }) => name)
                  .filter(
                      (name) =>
                          !layout.fields.some((each) => each.name === name),
                  )
            : [];
        declaredFields.set(layout, found);
        return found;
    };
    /**
     * The fields neither a literal nor its type names: those a spread copies
     * into it (`{ ...value }` of a value with more fields than its type says),
     * each with the literal's own field it comes before, and those of a type
     * parsed JSON is held as with it.
     */
    const copiedFields = new Map<IrLayout, Map<string, string | undefined>>();
    /** A layout's fields: those it is made with, those a spread adds (`copiedFields`), then those its type declares (`lacking`). */
    const fieldsOf = (layout: IrLayout): readonly string[] => {
        const own = layout.fields.map((each) => each.name);
        const copied = copiedFields.get(layout);
        if (!copied) return [...own, ...lacking(layout)];
        const added = [...copied];
        return [
            ...own.flatMap((name) => [
                ...added
                    .filter(([, before]) => before === name)
                    .map(([each]) => each),
                name,
            ]),
            ...added
                .filter(([, before]) => before === undefined)
                .map(([each]) => each),
            ...lacking(layout),
        ];
    };
    // What reads every field of a layout (`eachField`), run for a field a
    // spread adds later too.
    const fieldReaders = new Map<IrLayout, ((name: string) => void)[]>();
    const eachField = (
        layout: IrLayout,
        visit: (name: string) => void,
    ): void => {
        const readers = fieldReaders.get(layout);
        if (readers) readers.push(visit);
        else fieldReaders.set(layout, [visit]);
        fieldsOf(layout).forEach(visit);
    };
    /** Adds a field `layout` is not made with (`copiedFields`), before one of its own. */
    const addField = (
        layout: IrLayout,
        name: string,
        before?: string,
    ): void => {
        memo(
            copiedFields,
            layout,
            () => new Map<string, string | undefined>(),
        ).set(name, before);
        for (const visit of [...(fieldReaders.get(layout) ?? [])]) visit(name);
    };
    /** The type of field `name` of a layout: its own, or the property its type declares. */
    const fieldType = (layout: IrLayout, name: string): ts.Type | undefined => {
        const own = layout.fields.find((each) => each.name === name);
        const type = declaredType(layout);
        const property = type && checker.getPropertyOfType(type, name);
        // What may be stored in it later, not only what it is made with.
        const declared = property && checker.getTypeOfSymbol(property);
        return own && (!declared || tellsNothing(declared))
            ? own.type
            : declared;
    };
    const hasSlot = (layout: IrLayout, name: string): boolean =>
        layout.fields.some((each) => each.name === name) ||
        copiedFields.get(layout)?.has(name) === true ||
        lacking(layout).includes(name);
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
                (name) =>
                    hasSlot(layout, name) &&
                    !classAccessor(layout, name) &&
                    !hasGetterField(layout, name),
            )
            ? [...names]
            : undefined;
    };
    const spreads: StorageFlowResult["spreads"][number][] = [];
    /** Each `Object.assign(target, ...sources)` call, checked for reshaping after flow converges. */
    const objectAssigns: [
        IrExpression,
        FlowNode,
        readonly FlowNode[],
        readonly IrExpression[],
    ][] = [];
    /** The names of a layout's properties; undefined where it may have others (`extended`). */
    const properties = new Map<IrLayout, ReadonlySet<string>>();
    const propertiesOf = (
        layout: IrLayout,
    ): ReadonlySet<string> | undefined => {
        if (extended.has(layout)) return undefined;
        const site = layout.class?.declaration ?? layout.site;
        return memo(
            properties,
            layout,
            () =>
                new Set([
                    ...fieldsOf(layout),
                    // A spread of a union makes one: each has its own.
                    ...unionMembers(layout.data ?? ownTypeAt(checker, site))
                        .flatMap((type) => typeProperties(checker, type))
                        .map(({ name }) => name),
                ]),
        );
    };
    /** The layouts whose objects may be given properties after they are made. */
    const extended = new Set<IrLayout>();
    /** The places a layout did not meet the demand of, which it may once extended or asserted to be of another type. */
    const refused = new Map<IrLayout, FlowNode[]>();
    /** The places an object the program makes may reach by a call the flow does not follow. */
    const foreign = new Set<FlowNode>();
    return {
        reshaped,
        redefined,
        closedMembers,
        closed,
        removed,
        storedNames,
        remove,
        declaredType,
        lacking,
        copiedFields,
        fieldsOf,
        eachField,
        addField,
        fieldType,
        hasSlot,
        keyedFields,
        spreads,
        objectAssigns,
        properties,
        propertiesOf,
        extended,
        refused,
        foreign,
    };
}
type Layouts = ReturnType<typeof createLayouts>;

/**
 * Whether an object is one a type describes: a value flows only into places
 * whose type may hold it.
 */
function createTypeTests({
    checker,
    browser,
    sites,
    elementPlace,
    declaredType,
    propertiesOf,
    tellsNothing,
    namesNone,
    mayBeArray,
    demandOf,
    namesElements,
}: FlowInput & TypeReads & Places & Layouts) {
    /** A literal whose expression names its fields: one spreading a record of anything is read from what it holds. */
    const isPlainLiteral = (value: Allocation): value is IrLayout =>
        isLayout(value) &&
        value.kind === "literal" &&
        !(
            ts.isObjectLiteralExpression(value.site) &&
            value.site.properties.some(
                (each) =>
                    ts.isSpreadAssignment(each) &&
                    tellsNoFields(
                        checker,
                        checker.getTypeAtLocation(each.expression),
                    ),
            )
        );
    /** The arrays asserted to be of another type than their elements'. */
    const assertedArrays = new Set<ArraySite>();
    /**
     * Whether an object is made as a record of anything (`Record<string,
     * unknown>`): one the program then says is of another type is read as
     * that, having been filled by keys only the run time knows.
     */
    const isRecord = (
        value: Allocation,
    ): value is DictionarySite | IrLayout => {
        let known = recordSites.get(value);
        if (known === undefined) {
            const made = isDictionarySite(value)
                ? !value.type &&
                  value !== browser.window &&
                  ts.isExpression(value.node)
                    ? askedTypeAt(checker, value.node)
                    : undefined
                : isLayout(value) && value.kind === "literal" && !value.data
                  ? ts.isBindingElement(value.site)
                      ? ownTypeAt(checker, value.site)
                      : declaredType(value)
                  : undefined;
            const type = made && checker.getNonNullableType(made);
            known = type
                ? tellsNothing(
                      checker.getIndexTypeOfType(type, ts.IndexKind.String),
                  ) ||
                  (isLayout(value) &&
                      tellsNothing(type) &&
                      ts.isObjectLiteralExpression(value.site) &&
                      value.site.properties.some(
                          (each) =>
                              ts.isSpreadAssignment(each) &&
                              namesNone(ownTypeAt(checker, each.expression)),
                      ))
                : false;
            recordSites.set(value, known);
        }
        return known;
    };
    const recordSites = new Map<Allocation, boolean>();
    /** The properties the expression making a dictionary names. */
    const namedBy =
        ({ node, type }: DictionarySite) =>
        (name: string): boolean =>
            checker.getPropertyOfType(
                type ?? ownTypeAt(checker, node),
                name,
            ) !== undefined;
    /** Whether an object is made as a dictionary of one type of values: a type naming other properties is not its own. */
    const isTypedDictionary = (value: Allocation): value is DictionarySite => {
        if (!isDictionarySite(value) || value === browser.window) return false;
        if (value.type) return true;
        const made =
            ts.isExpression(value.node) && askedTypeAt(checker, value.node);
        return (
            !!made &&
            checker.getIndexTypeOfType(
                checker.getNonNullableType(made),
                ts.IndexKind.String,
            ) !== undefined &&
            !isRecord(value)
        );
    };
    /**
     * Whether an array is made as one of anything (`unknown[]`), or copies
     * the elements of one (`[...value]`): what an array type then says of it
     * is what its elements are read as.
     */
    const holdsAnything = (site: ArraySite): boolean => {
        if (site.parsed) return false;
        let known = anythingSites.get(site);
        if (known === undefined) {
            const { node } = site;
            const elementOf = (type: ts.Type | undefined) =>
                type && arrayElementType(checker, type);
            const type = arraySiteType(checker, site);
            // A tuple's type says what each of its elements is.
            const element =
                type && !checker.isTupleType(type)
                    ? elementOf(type)
                    : undefined;
            known =
                (element !== undefined && namesNone(element)) ||
                (ts.isArrayLiteralExpression(node) &&
                    node.elements.some(
                        (each) =>
                            ts.isSpreadElement(each) &&
                            tellsNothing(
                                elementOf(ownTypeAt(checker, each.expression)),
                            ),
                    ));
            anythingSites.set(site, known);
        }
        return known;
    };
    const anythingSites = new Map<ArraySite, boolean>();
    /** Whether the expression making a record already names all that `type` does: held as it, it is read as no other type. */
    const namesAll = (
        record: DictionarySite | IrLayout,
        type: ts.Type,
    ): boolean => {
        const own = ownTypeAt(
            checker,
            isLayout(record) ? record.site : record.node,
        );
        return checker
            .getPropertiesOfType(type)
            .every(({ name }) => checker.getPropertyOfType(own, name));
    };
    /** The records read as another type (`readAs`). */
    const records = new Map<Allocation, Set<IrLayout>>();
    /**
     * Whether a value of a place that says nothing of it may be of a type:
     * no array is a dictionary, nor a literal one of values of another type
     * than its properties; others have each property a member of the type
     * requires, and those they share are each of a common kind.
     */
    const fits = (value: IrLayout | ArraySite, type: ts.Type): boolean => {
        const index = checker.getIndexTypeOfType(type, ts.IndexKind.String);
        if (index && tellsNothing(index)) return true;
        if (isArraySite(value)) return !index && mayBeArray(type);
        if (value.class) return true;
        const known = memo(fitting, value, () => new Map<ts.Type, boolean>());
        let found = known.get(type);
        if (found === undefined) {
            const own = value.data ?? ownTypeAt(checker, value.site);
            const properties = checker.getPropertiesOfType(own);
            if (index)
                found = properties.every((each) =>
                    checker.isTypeAssignableTo(
                        checker.getTypeOfSymbol(each),
                        index,
                    ),
                );
            else {
                const shared = properties.flatMap((each) => {
                    const named = parsedMemberType(checker, type, each.name);
                    return named
                        ? [[checker.getTypeOfSymbol(each), named] as const]
                        : [];
                });
                found =
                    properties.length === 0 ||
                    (shared.length > 0 &&
                        shared.every(([one, other]) => shareKind(one, other)));
            }
            known.set(type, found);
        }
        const demand = index ? undefined : demandOf(type);
        return (
            found &&
            (!demand ||
                isRecord(value) ||
                meetsDemand(value, demand, propertiesOf))
        );
    };
    /** Whether two places are declared to hold arrays of elements of different kinds: what joins their objects gives neither the other's. */
    const differ = (one: ParsedShape, other: ParsedShape): boolean => {
        if (one === other || one.kind !== "array" || other.kind !== "array")
            return false;
        const [left, right] = [one, other].map(({ type }) =>
            arrayElementType(checker, type),
        );
        return (
            !!left &&
            !!right &&
            presentMembers(left).length > 0 &&
            presentMembers(right).length > 0 &&
            !shareKind(left, right)
        );
    };
    /** Whether an array may be of a type: its elements are of a kind the type's are, and have what those require. */
    const fitsElements = (value: ArraySite, type: ts.Type): boolean => {
        const own = arraySiteElementType(checker, value);
        const asked = arrayElementType(checker, type);
        // One whose type tells nothing of them (`new Array(n)`) is of any.
        if (
            !own ||
            !asked ||
            assertedArrays.has(value) ||
            tellsNothing(own) ||
            presentMembers(own).length === 0
        )
            return true;
        const known = memo(
            fittingElements,
            own,
            () => new Map<ts.Type, boolean>(),
        );
        let found = known.get(asked);
        if (found === undefined) {
            const demand = demandOf(asked);
            const objects = presentMembers(own).filter(
                (each) => !primitiveType(each),
            );
            found =
                shareKind(own, asked) &&
                (!demand ||
                    objects.length === 0 ||
                    objects.some((each) =>
                        demand.some(({ required }) =>
                            required.every(
                                (name) =>
                                    checker.getPropertyOfType(each, name) ||
                                    checker.getIndexTypeOfType(
                                        each,
                                        ts.IndexKind.String,
                                    ),
                            ),
                        ),
                    ));
            known.set(asked, found);
        }
        return found;
    };
    const fittingElements = new Map<ts.Type, Map<ts.Type, boolean>>();
    /** What places of each type hold otherwise than by a key only the run time knows. */
    const heldAs = new Map<ts.Type, Set<Allocation>>();
    /** The places of each type that did not take a value under such a key, which they do once another of the type holds it. */
    const undescribed = new Map<ts.Type, Map<Allocation, FlowNode[]>>();
    const keyedElements = new Map<ArraySite, FlowNode>();
    /**
     * Whether a typed place takes a value stored under a key only the run
     * time knows, as any object of the program may be: one whose properties
     * its type names, or one a place of the type holds.
     */
    const describes = (shape: ParsedShape, value: Allocation): boolean => {
        if (shape.kind === "empty" || heldAs.get(shape.type)?.has(value))
            return true;
        const names = (own: ts.Type | undefined, type: ts.Type): boolean =>
            !own ||
            tellsNothing(own) ||
            checker
                .getPropertiesOfType(own)
                .every((each) => parsedMemberType(checker, type, each.name));
        if (shape.kind === "object")
            return (
                isRecord(value) ||
                !isLayout(value) ||
                value.class !== undefined ||
                names(value.data ?? ownTypeAt(checker, value.site), shape.type)
            );
        if (!isArraySite(value)) return true;
        const element = arrayElementType(checker, shape.type);
        const own = arraySiteElementType(checker, value);
        return (
            !element ||
            !own ||
            presentMembers(own).every(
                (each) => primitiveType(each) || names(each, element),
            )
        );
    };
    const fitting = new Map<IrLayout, Map<ts.Type, boolean>>();
    /** The array of `type` plain data is read as: parsed JSON, or a copy of what the program says nothing of. */
    const parsedArray = (
        { node }: { readonly node: ts.Node },
        type: ts.Type,
    ): ArraySite => {
        const named = namesElements(type);
        // One of anything is the program's of its document alone, held as read.
        const array = memo(sites, named ? type : node, (): ArraySite => ({
            kind: "array-site",
            node,
            type,
            element: elementPlace(arrayElementType(checker, type)),
            parsed: true,
        }));
        if (!named) memo(records, array, () => new Set<IrLayout>());
        return array;
    };
    return {
        isPlainLiteral,
        assertedArrays,
        isRecord,
        namedBy,
        isTypedDictionary,
        holdsAnything,
        namesAll,
        records,
        fits,
        differ,
        fitsElements,
        heldAs,
        undescribed,
        keyedElements,
        describes,
        parsedArray,
    };
}
type TypeTests = ReturnType<typeof createTypeTests>;

/**
 * The inclusion graph: `flow` gives a place all another holds, `add` one
 * value, `rule` acts on each value one holds.
 */
function createGraph({
    fields,
    elementPlace,
    absentFields,
    keyedCopies,
    keyedPlace,
    pending,
    pendingValues,
    fieldType,
    hasSlot,
    propertiesOf,
    refused,
    eachField,
    addField,
    parsedArray,
    holdsAnything,
    records,
    keyedElements,
    isRecord,
    fits,
    namesAll,
    describes,
    isTypedDictionary,
    namedBy,
    differ,
    fitsElements,
    undescribed,
    heldAs,
    namesElements,
    tellsNothing,
    namesNone,
    checker,
    program,
}: Known) {
    const field = (layout: IrLayout, name: string): FlowNode => {
        const key = `${layout.id}.${name}`;
        return memo(fields, key, () => {
            const type = fieldType(layout, name);
            const made = elementPlace(type);
            if (!hasSlot(layout, name)) {
                memo(absentFields, layout, (): FlowNode[] => []).push(made);
                const copied = keyedCopies.get(layout);
                if (copied) flow(copied, made);
            }
            return made;
        });
    };
    const keyedCopy = (layout: IrLayout): FlowNode =>
        memo(keyedCopies, layout, () => {
            const copied = keyedPlace();
            for (const read of absentFields.get(layout) ?? [])
                flow(copied, read);
            return copied;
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
    /**
     * Each place whose type tells nothing of its values that holds an object
     * a place reading it admits none such of, and the places reading it so.
     */
    const declinedBy = new Map<FlowNode, Set<FlowNode>>();
    /** What each place still holding nothing declined, its type asking for another object. */
    const declined = new Map<FlowNode, Allocation[]>();
    /** The nodes of type assertions, and of the values each says are what they are not. */
    const assertions = new Map<
        FlowNode,
        {
            readonly viewed: FlowNode;
            readonly type: ts.Type;
            misnames: boolean;
        }
    >();
    /** Puts `value` in `into`, whatever its type says: whether it is new there. */
    const hold = (into: FlowNode, value: Allocation, id?: number): boolean => {
        if (into.membership) {
            // The work stack often sends the same allocation down several
            // converging paths in a row. Its bit stays set after the first.
            const key = id ?? allocationId(value);
            if (into.lastAllocationId === key) return false;
            into.lastAllocationId = key;
            if (!mark(into.membership, key)) return false;
        } else {
            if (into.values.includes(value)) return false;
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
        if (into.targets || into.rules) {
            pending.push(into);
            pendingValues.push(value);
        }
        return true;
    };
    const add = (
        into: FlowNode,
        value: Allocation,
        id?: number,
        from?: FlowNode,
    ): void => {
        if (into.mistyped) {
            hold(into, value, id);
            return;
        }
        if (isJsonSite(value) && into.shape?.kind === "empty") return;
        if (isJsonSite(value) && into.shape?.kind === "array") {
            const array = parsedArray(value, into.shape.type);
            parsedValue(value, array.element);
            add(into, array, undefined, from);
            return;
        }
        if (
            into.shape?.kind === "array" &&
            isArraySite(value) &&
            holdsAnything(value) &&
            namesElements(into.shape.type) &&
            isDataType(checker, into.shape.type)
        ) {
            const array = parsedArray(value, into.shape.type);
            memo(records, value, () => new Set<IrLayout>());
            if (from?.keyed) {
                const elements = memo(keyedElements, value, keyedPlace);
                flow(value.element, elements);
                flow(elements, array.element);
            } else flow(value.element, array.element);
            add(into, array, undefined, from);
            return;
        }
        // What a place that says nothing of its objects holds is, where a
        // type does, one of its own: a literal is no array, nor an array of
        // anything an object.
        if (
            (into.shape?.kind === "array" &&
                (isRecord(value) ||
                    (from &&
                        !from.shape &&
                        isLayout(value) &&
                        !value.class))) ||
            (into.shape?.kind === "object" &&
                from &&
                !from.shape &&
                isArraySite(value) &&
                holdsAnything(value) &&
                !fits(value, into.shape.type))
        )
            return;
        if (into.shape?.kind === "object" && isRecord(value)) {
            const { type } = into.shape;
            const index = checker.getIndexTypeOfType(type, ts.IndexKind.String);
            if (
                index
                    ? !tellsNothing(index) && isDataType(checker, type)
                    : isDataType(checker, type) && !namesAll(value, type)
            ) {
                add(
                    into,
                    index ? readAsDictionary(value, type) : readAs(value, type),
                    undefined,
                    from,
                );
                return;
            }
        }
        const foreignKeyed =
            into.shape !== undefined &&
            from?.keyed === true &&
            !describes(into.shape, value);
        if (
            (into.demand &&
                !(into.read && isJsonSite(value)) &&
                (!meetsDemand(value, into.demand, propertiesOf) ||
                    (isTypedDictionary(value) &&
                        !into.demand.some(
                            ({ callable, required }) =>
                                !callable && required.every(namedBy(value)),
                        )))) ||
            (into.shape?.kind === "object" &&
                from &&
                !from.shape &&
                (isLayout(value) || isArraySite(value)) &&
                !fits(value, into.shape.type)) ||
            (into.shape?.kind === "array" &&
                from &&
                (!from.shape || differ(from.shape, into.shape)) &&
                isArraySite(value) &&
                !fitsElements(value, into.shape.type)) ||
            foreignKeyed
        ) {
            if (foreignKeyed && "type" in into.shape)
                memo(
                    memo(
                        undescribed,
                        into.shape.type,
                        () => new Map<Allocation, FlowNode[]>(),
                    ),
                    value,
                    (): FlowNode[] => [],
                ).push(into);
            else if (isLayout(value))
                memo(refused, value, (): FlowNode[] => []).push(into);
            // Parsed JSON a primitive's place takes is read as the primitive.
            if (
                from &&
                !from.demand &&
                !(isJsonSite(value) && into.demand?.length === 0)
            )
                memo(declinedBy, from, () => new Set<FlowNode>()).add(into);
            const assertion = assertions.get(into);
            if (assertion) assertion.misnames = true;
            if (into.values.length === 0)
                memo(declined, into, (): Allocation[] => []).push(value);
            return;
        }
        if (!hold(into, value, id)) return;
        if (into.shape && "type" in into.shape && !from?.keyed)
            holdAs(into.shape.type, value);
        if (into.shape?.kind === "object" && !namesNone(into.shape.type)) {
            const { type } = into.shape;
            if (isJsonSite(value)) {
                (into.parsed ??= []).push(value);
                // The place it comes from holds the very object: both read it
                // as one of the program's where either holds some.
                if (from?.shape?.kind === "object" && from.shape.type === type)
                    flow(into, from);
                for (const held of [...into.values])
                    parsedInto(value, held, type);
            } else
                for (const json of into.parsed ?? [])
                    parsedInto(json, value, type);
        }
        // An array read from data is one of those of its type it is held
        // with: its documents are read as their elements.
        if (
            into.shape?.kind === "array" &&
            isArraySite(value) &&
            (value.parsed || into.parsedArrays)
        ) {
            if (value.parsed) (into.parsedArrays ??= []).push(value);
            for (const parsed of value.parsed
                ? [value]
                : (into.parsedArrays ?? []))
                for (const each of value.parsed
                    ? into.values.filter(isArraySite)
                    : [value])
                    if (
                        !each.parsed &&
                        parsed.type &&
                        namesElements(parsed.type) &&
                        fitsElements(each, parsed.type) &&
                        describes({ kind: "array", type: parsed.type }, each)
                    )
                        flow(each.element, parsed.element);
        }
    };
    /** What a record holds under the keys only the run time knows. */
    const byAnyKey = (record: DictionarySite | IrLayout): FlowNode => {
        if (!isDictionarySite(record)) return keyedCopy(record);
        return memo(dictionaryValues, record, () => {
            const values = keyedPlace();
            flow(record.element, values);
            return values;
        });
    };
    const dictionaryValues = new Map<DictionarySite, FlowNode>();
    /** The struct of `type` a record is read as: its fields are given what the record holds. */
    const readAs = (
        record: DictionarySite | IrLayout,
        type: ts.Type,
    ): IrLayout => {
        const layout = dataLayout(program, checker, type, record);
        const read = memo(records, record, () => new Set<IrLayout>());
        if (read.has(layout)) return layout;
        read.add(layout);
        memo(parsedTypes, layout, () => new Set<ts.Type>()).add(type);
        const named = new Set(layout.fields.map((each) => each.name));
        const any = byAnyKey(record);
        for (const name of named) flow(any, field(layout, name));
        if (isLayout(record))
            eachField(record, (name) => {
                if (named.has(name))
                    flow(field(record, name), field(layout, name));
            });
        return layout;
    };
    /** The dictionary of `type` a record is read as. */
    const readAsDictionary = (
        record: DictionarySite | IrLayout,
        type: ts.Type,
    ): DictionarySite => {
        const site = memo(dictionarySites, type, (): DictionarySite => ({
            kind: "dictionary-site",
            node: isLayout(record) ? record.site : record.node,
            type,
            element: elementPlace(
                checker.getIndexTypeOfType(type, ts.IndexKind.String),
            ),
        }));
        memo(records, record, () => new Set<IrLayout>());
        flow(byAnyKey(record), site.element);
        return site;
    };
    const holdAs = (type: ts.Type, value: Allocation): void => {
        const held = memo(heldAs, type, () => new Set<Allocation>());
        if (held.has(value)) return;
        held.add(value);
        const waiting = undescribed.get(type);
        const places = waiting?.get(value);
        waiting?.delete(value);
        for (const place of places ?? []) add(place, value);
    };
    /** `into` may hold a member of `json`: a primitive's place reads one. */
    const parsedValue = (json: JsonSite, into: FlowNode): void => {
        if (into.demand?.length !== 0) add(into, json);
    };
    const parsedTypes = new Map<IrLayout, Set<ts.Type>>();
    /**
     * What a document of `type` holds under `name`, or under any key: the
     * objects it is held with are one struct, and so are their members.
     */
    const parsedMembers = new Map<ts.Type, Map<string | undefined, FlowNode>>();
    const parsedMember = (
        type: ts.Type,
        name: string | undefined,
    ): FlowNode => {
        const members = memo(
            parsedMembers,
            type,
            () => new Map<string | undefined, FlowNode>(),
        );
        return memo(members, name, () =>
            elementPlace(parsedMemberType(checker, type, name)),
        );
    };
    const parsedInside = new Map<Allocation, Set<JsonSite>>();
    /** Whether parsed JSON held with `held` is read as one of its kind. */
    const takesDocument = (
        held: Allocation,
    ): held is DictionarySite | IrLayout =>
        isDictionarySite(held) || (isLayout(held) && !held.class);
    /**
     * Parsed JSON of `type` held where an object of the program is becomes
     * one: its members give the object's fields what they hold.
     */
    const parsedInto = (
        json: JsonSite,
        held: Allocation,
        type: ts.Type,
    ): void => {
        if (!takesDocument(held)) return;
        if (isLayout(held)) {
            const types = memo(parsedTypes, held, () => new Set<ts.Type>());
            if (!types.has(type)) {
                types.add(type);
                for (const name of parsedNames(checker, type))
                    if (!hasSlot(held, name)) addField(held, name);
            }
        }
        const documents = memo(parsedInside, held, () => new Set<JsonSite>());
        if (documents.has(json)) return;
        documents.add(json);
        const joined = (name: string | undefined, into: FlowNode): void => {
            const member = parsedMember(type, name);
            parsedValue(json, member);
            flow(member, into);
            flow(into, member);
        };
        if (isDictionarySite(held)) joined(undefined, held.element);
        else eachField(held, (name) => joined(name, field(held, name)));
    };
    /** The expression whose flows are followed now, and the function it is in. */
    const now: { at: IrExpression; fn: IrFunction } = {
        at: {
            kind: "this",
            type: program.entry.returnType,
            node: program.entry.declaration,
        },
        fn: program.entry,
    };
    const newlyUnknown: FlowNode[] = [];
    /** `place` may hold a value the flow does not follow, which none of primitives is: an object of the program's where `open` and its type allow one. */
    const markUnknown = (place: FlowNode, from = now.at, open = true): void => {
        const opens = open && !place.host;
        if (place.unknown && (place.open || !opens)) return;
        if (place.unread || place.demand?.length === 0) return;
        place.unknown ??= from;
        place.open ||= opens;
        newlyUnknown.push(place);
    };
    const newlyPrimitive: FlowNode[] = [];
    /** `place`, whose type does not say it holds primitives alone, may hold one. */
    const markPrimitive = (place: FlowNode): void => {
        if (place.primitive || place.demand?.length === 0) return;
        place.primitive = true;
        newlyPrimitive.push(place);
    };
    /** `fire` once `place` may hold a value not followed; `hosted` where it is the browser's or the engine's. */
    const whenUnknown = (
        place: FlowNode,
        fire: () => void,
        hosted = fire,
    ): void => {
        if (place.unknown) {
            // What it then gives comes from where `place`'s value does.
            const outer = now.at;
            now.at = place.unknown;
            (place.open ? fire : hosted)();
            now.at = outer;
        }
        if (!place.unknown || (!place.open && hosted !== fire))
            (place.whenUnknown ??= []).push({ fire, hosted });
    };
    const flow = (from: FlowNode, into: FlowNode): void => {
        if (from === into || from.targets?.has(into)) return;
        (from.targets ??= new Set<FlowNode>()).add(into);
        if (from.unknown) markUnknown(into, from.unknown, from.open);
        if (from.primitive || from.demand?.length === 0) markPrimitive(into);
        // A later edge often joins nodes already holding the same set.
        // Keep the edge for future growth, but skip a redundant replay.
        if (from.coveredBy(into.membership)) return;
        for (const value of from.values) add(into, value, undefined, from);
    };
    /** `fire` of each object `on` holds; a value not followed there gives `into` one. */
    const rule = (
        on: FlowNode,
        fire: (value: Allocation) => void,
        into?: FlowNode,
    ): void => {
        (on.rules ??= []).push({ fire, at: now.at });
        for (const value of [...on.values]) fire(value);
        if (into) memberUnknown(on, into);
    };
    /**
     * `into` is given a member of what `on` holds: a host object may hand the
     * program one of its own back, data read or copied from outside holds none.
     */
    const memberUnknown = (on: FlowNode, into: FlowNode): void =>
        whenUnknown(
            on,
            () => markUnknown(into),
            () => markUnknown(into, now.at, on.host),
        );
    const dictionarySites = new Map<ts.Node | ts.Type, DictionarySite>();
    const dictionarySite = (at: ts.Node): DictionarySite => {
        return memo(dictionarySites, at, () => ({
            kind: "dictionary-site",
            node: at,
            element: elementPlace(dictionaryValueType(checker, { node: at })),
        }));
    };
    return {
        field,
        keyedCopy,
        ids,
        declinedBy,
        declined,
        assertions,
        hold,
        add,
        byAnyKey,
        parsedValue,
        parsedTypes,
        takesDocument,
        now,
        newlyUnknown,
        markUnknown,
        newlyPrimitive,
        markPrimitive,
        whenUnknown,
        flow,
        rule,
        memberUnknown,
        dictionarySites,
        dictionarySite,
    };
}
type Graph = ReturnType<typeof createGraph>;

/**
 * What changes the objects places hold: a layout reshaped or read as another
 * type, a tuple read as a list, data received from outside.
 */
function createReshaping({
    checker,
    program,
    elementPlace,
    taintedSlots,
    returned,
    flow,
    field,
    keyedCopy,
    rule,
    add,
    markPrimitive,
    now,
    markUnknown,
    parsedTypes,
    reshaped,
    eachField,
    refused,
    extended,
    propertiesOf,
    properties,
    hasSlot,
    closedMembers,
    demandOf,
    assertedArrays,
    isPlainLiteral,
    parsedArray,
}: Known & Graph) {
    const tupleSlot = (site: ArraySite, index: number): FlowNode => {
        if (!site.slots) site.slots = new Map();
        let slot = site.slots.get(index);
        if (!slot) {
            const type = arraySiteType(checker, site);
            const element =
                type && boundedTupleElements(checker, type)?.[index]?.type;
            slot = element
                ? elementPlace(element)
                : new FlowNode(site.element.demand, false, site.element.shape);
            site.slots.set(index, slot);
            if (taintedSlots.has(site)) flow(site.element, slot);
        }
        return slot;
    };
    /** The place a read of an array at `index`, undefined where only the run time knows it, gives. */
    const itemAt = (site: ArraySite, index: number | undefined): FlowNode =>
        index !== undefined && site.slots
            ? tupleSlot(site, index)
            : site.element;
    const taintSlots = (site: ArraySite): void => {
        if (taintedSlots.has(site)) return;
        taintedSlots.add(site);
        if (site.slots)
            for (const slot of site.slots.values()) flow(site.element, slot);
    };
    const reshape = (layout: IrLayout, why: string): void => {
        if (reshaped.has(layout)) return;
        reshaped.set(layout, why);
        reopen(layout);
    };
    /** Every value of an object of `layout` flows into `into`, whatever key holds it. */
    const everyValue = (layout: IrLayout, into: FlowNode): void => {
        eachField(layout, (name) => flow(field(layout, name), into));
        flow(keyedCopy(layout), into);
    };
    const reshapes = (on: FlowNode, why: string): void =>
        rule(on, (allocation) => {
            if (isLayout(allocation)) reshape(allocation, why);
        });
    const offerAgain = (layout: IrLayout): void => {
        const places = refused.get(layout);
        refused.delete(layout);
        for (const place of places ?? []) add(place, layout);
    };
    const reopen = (layout: IrLayout): void => {
        if (extended.has(layout)) return;
        extended.add(layout);
        offerAgain(layout);
    };
    /** Its objects are of `type` too, as the program asserts: they go where one of that type goes. */
    const alsoOf = (layout: IrLayout, type: ts.Type): void => {
        const known = propertiesOf(layout);
        if (!known) return;
        const names = presentMembers(type)
            .flatMap((each) => typeProperties(checker, each))
            .map(({ name }) => name)
            .filter((name) => !known.has(name));
        if (names.length === 0) return;
        properties.set(layout, new Set([...known, ...names]));
        offerAgain(layout);
    };
    const settled = new Map<FlowNode, Set<FlowNode>>();
    /** What each promise of `from` settles to flows into `into`; another value is its own. */
    const settle = (from: FlowNode, into: FlowNode): void => {
        memo(settled, from, () => new Set<FlowNode>()).add(into);
        rule(
            from,
            (value) => {
                if (isPromiseSite(value)) flow(value.element, into);
                else add(into, value);
            },
            into,
        );
        if (from.primitive || from.demand?.length === 0) markPrimitive(into);
    };
    const assertedOf = new Map<FlowNode, Set<ts.Type>>();
    /**
     * The literals `place` holds are of `type`, whatever they lack; so are
     * those their fields hold of its properties' types, those an array
     * holds of its elements', and those a function returns of its result's.
     */
    const assertedAs = (place: FlowNode, type: ts.Type): void => {
        const known = memo(assertedOf, place, () => new Set<ts.Type>());
        const demand = demandOf(type);
        if (known.has(type) || !demand || demand.length === 0) return;
        known.add(type);
        rule(place, (made) => {
            if (isFunction(made)) {
                if (!made.async && !made.generator)
                    for (const each of presentMembers(type))
                        for (const call of each.getCallSignatures())
                            assertedAs(returned(made), call.getReturnType());
                return;
            }
            if (isArraySite(made)) {
                assertedArrays.add(made);
                for (const each of presentMembers(type)) {
                    const element = arrayElementType(checker, each);
                    if (element) assertedAs(made.element, element);
                }
                return;
            }
            if (!isPlainLiteral(made)) return;
            if (!meetsDemand(made, demand, propertiesOf)) alsoOf(made, type);
            for (const each of presentMembers(type))
                for (const { name, property } of typeProperties(checker, each))
                    if (hasSlot(made, name))
                        assertedAs(
                            field(made, name),
                            checker.getTypeOfSymbol(property),
                        );
        });
    };
    /** Whether an expression reads what a message event brings: a copy of what was posted. */
    const readsMessage = (value: IrExpression): boolean =>
        value.kind === "property" &&
        value.name === "data" &&
        presentMembers(value.object.type).every(
            (type) => libraryName(type) === "MessageEvent",
        );
    const received = new Set<Allocation>();
    /** `into` holds a copy, made outside, of data of `type`: objects of its own, of what the type says. */
    const receive = (into: FlowNode, type: ts.Type): void => {
        const objects: ts.Type[] = [];
        for (const member of presentMembers(type)) {
            const element = typedElement(member);
            const symbol = member.getSymbol();
            // A DataView is the platform's object: its `buffer` is one too.
            if (
                element !== undefined &&
                element !== DATA_VIEW &&
                symbol?.declarations
            )
                add(into, typedSite(symbol.declarations[0]!, element));
            else if (primitiveType(member)) markPrimitive(into);
            else if (checker.isArrayType(member)) {
                const array = parsedArray(now.at, member);
                add(into, array);
                if (received.has(array)) continue;
                received.add(array);
                receive(array.element, arrayElementType(checker, member)!);
            } else if (
                parsedShape(checker, member)?.kind === "object" &&
                symbol &&
                !(symbol.flags & ts.SymbolFlags.Class) &&
                !declaredInDefaultLibrary(symbol) &&
                checker.getIndexInfosOfType(member).length === 0
            )
                objects.push(member);
            else markUnknown(into, now.at, false);
        }
        if (objects.length === 0) return;
        // The kinds of a union are one struct, of all they name.
        const whole = checker.getNonNullableType(type);
        const read =
            objects.length === unionMembers(whole).length ? [whole] : objects;
        for (const object of read) {
            const layout = dataLayout(program, checker, object, now.at);
            add(into, layout);
            if (received.has(layout)) continue;
            received.add(layout);
            memo(parsedTypes, layout, () => new Set<ts.Type>()).add(object);
            for (const { name } of layout.fields)
                for (const kind of new Set(
                    unionMembers(object).flatMap(
                        (each) => parsedMemberType(checker, each, name) ?? [],
                    ),
                ))
                    receive(field(layout, name), kind);
        }
    };
    /** A closed literal's objects stored into by names only the run time knows: its fields hold what their type says. */
    const storedByName = (layout: IrLayout): void => {
        for (const type of closedMembers(layout))
            memo(parsedTypes, layout, () => new Set<ts.Type>()).add(type);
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
    /** The elements of the typed array a type names: one class of them, or an engine matrix, whose storage is a `Float32Array`. */
    const typedElement = (type: ts.Type): string | undefined => {
        const [element, ...others] = new Set(
            presentMembers(type).map((member) =>
                pinnedMatrix(member)
                    ? "float"
                    : typedArrayClassElementCpp(libraryName(member) ?? ""),
            ),
        );
        return others.length === 0 ? element : undefined;
    };
    return {
        tupleSlot,
        itemAt,
        taintSlots,
        reshape,
        everyValue,
        reshapes,
        reopen,
        settled,
        settle,
        assertedAs,
        readsMessage,
        receive,
        storedByName,
        typedSites,
        typedSite,
        typedElement,
    };
}
type Reshaping = ReturnType<typeof createReshaping>;

/**
 * What code outside the program may do with the objects it is given: read
 * them, keep them, call their functions.
 */
function createOutsideUses({
    rule,
    flow,
    markUnknown,
    field,
    keyedCopy,
    add,
    memberUnknown,
    whenUnknown,
    dictionarySite,
    node,
    receiver,
    returned,
    storeInto,
    browser,
    eachField,
    fieldType,
    lacking,
    checker,
    typedElement,
    typedSite,
}: Known & Graph & Reshaping) {
    /** The calls giving an iterator (`map.values()`), each with its operation's name and the container it reads. */
    const iterators = new Map<
        IrExpression,
        { readonly name: string; readonly container: FlowNode }
    >();
    /** Those a loop, a spread or a container's making reads through (`mapIteration`). */
    const iteratedCalls = new Set<IrExpression>();
    const iterationOf = (
        iterable: IrExpression,
    ): ReturnType<typeof mapIteration> => {
        const iteration = mapIteration(iterable);
        if (iteration) iteratedCalls.add(unview(iterable));
        return iteration;
    };
    // A function no call reaches runs nowhere: its body gives nothing.
    const entered = new Set<IrFunction>();
    const entering: IrFunction[] = [];
    const enter = (fn: IrFunction): void => {
        if (entered.has(fn)) return;
        entered.add(fn);
        entering.push(fn);
    };
    const enterHeld = (place: FlowNode): void =>
        rule(place, (held) => {
            if (isFunction(held)) enter(held);
        });
    const givenProperties = new Map<Allocation, GivenProperties>();
    const propertiesGiven = (object: Allocation): GivenProperties =>
        memo(givenProperties, object, () => ({
            named: new Map(),
            rest: new FlowNode(),
            opened: [],
        }));
    const givenProperty = (object: Allocation, name: string): FlowNode => {
        const { named, rest, opened } = propertiesGiven(object);
        return memo(named, name, () => {
            const held = new FlowNode();
            flow(rest, held);
            for (const open of opened) open(held);
            return held;
        });
    };
    /**
     * What code outside the program reaches from `value`: it may call a
     * function with any arguments. `open` takes each place it holds, `read`
     * each it only gives.
     */
    const outside = (
        value: Allocation,
        open: (held: FlowNode) => void,
        read: (held: FlowNode) => void,
    ): void => {
        if (isFunction(value)) {
            enter(value);
            for (const parameter of value.parameters)
                markUnknown(node(parameter.local));
            markUnknown(receiver(value));
            read(returned(value));
            if (value.generator) read(yielded(value));
        } else if (isLayout(value)) {
            eachField(value, (name) => open(field(value, name)));
            open(keyedCopy(value));
            for (let owner = value.class; owner; owner = owner.base)
                for (const method of owner.methods.values()) {
                    const held = new FlowNode();
                    add(held, method);
                    read(held);
                }
        } else if (isEntriesArraySite(value)) read(value.pairNode);
        else if (isIteratorSite(value)) read(value.element);
        else if (isEntriesSite(value)) open(value.value);
        else if (isMapSite(value)) {
            open(value.element);
            if (value.keys) open(value.keys.element);
        } else if ("element" in value) open(value.element);
        if (isLayout(value)) return;
        const { named, rest, opened } = propertiesGiven(value);
        opened.push(open);
        for (const held of [rest, ...named.values()]) open(held);
    };
    /** `StorageFlowResult.sharedArrays`. */
    const sharedArrays = new Set<ArraySite>();
    const shareArrays = (place: FlowNode): void =>
        rule(place, (value) => {
            if (isArraySite(value)) sharedArrays.add(value);
        });
    const released = new Set<Allocation>();
    // The names the program stores in objects not followed, which may be of
    // any released layout: a field its type declares and its literal leaves
    // out is stored there too.
    const releasedLayouts: IrLayout[] = [];
    const unfollowedStores = new Map<string, Set<IrExpression | undefined>>();
    const storedUnfollowed = new Map<FlowNode, UnfollowedStores>();
    const storesUnfollowed = (layout: IrLayout, name: string): void => {
        const stores = unfollowedStores.get(name);
        const type = fieldType(layout, name);
        if (!stores || !type || !lacking(layout).includes(name)) return;
        const slot = field(layout, name);
        storeInto(slot, undefined);
        storedUnfollowed.set(slot, { type, stores });
    };
    /** The program stores `stored`, undefined for one no expression gives, as `name` of an object not followed. */
    const storeUnfollowed = (
        name: string,
        stored: IrExpression | undefined,
    ): void => {
        const stores = unfollowedStores.get(name);
        if (stores) {
            stores.add(stored);
            return;
        }
        unfollowedStores.set(name, new Set([stored]));
        for (const layout of releasedLayouts) storesUnfollowed(layout, name);
    };
    /**
     * What `place` holds is given to code outside the program, or to a value
     * not followed: it may store anything in the objects reached.
     */
    const release = (place: FlowNode): void =>
        rule(place, (value) => {
            if (released.has(value)) return;
            released.add(value);
            if (isLayout(value)) {
                releasedLayouts.push(value);
                for (const name of unfollowedStores.keys())
                    storesUnfollowed(value, name);
            }
            outside(
                value,
                (held) => {
                    markUnknown(held);
                    release(held);
                },
                release,
            );
        });
    const lent = new Set<Allocation>();
    /** What `place` holds is given to an engine operation: it reads the objects reached and stores no object of the program in them. */
    const lend = (place: FlowNode): void =>
        rule(place, (value) => {
            if (lent.has(value)) return;
            lent.add(value);
            outside(value, lend, lend);
        });
    /** Whether `at` calls an engine operation that gives back nothing it is given: none of its types is a parameter. */
    const engineReads = (at: IrExpression): boolean => {
        const declaration =
            engineCallName(at) !== undefined && ts.isCallExpression(at.node)
                ? checker.getResolvedSignature(at.node)?.declaration
                : undefined;
        return (
            declaration !== undefined &&
            !ts.isJSDocSignature(declaration) &&
            !declaration.typeParameters?.length
        );
    };
    /** What a generator's `yield`s give, whoever iterates it. */
    const yields = new Map<IrFunction, FlowNode>();
    const yielded = (fn: IrFunction): FlowNode =>
        memo(yields, fn, () => new FlowNode());
    /** A call the flow does not follow: its result is unknown, its arguments are released. */
    const unfollowed = (
        result: FlowNode,
        args: readonly (FlowNode | undefined)[],
    ): void => {
        markUnknown(result);
        for (const arg of args) if (arg) release(arg);
    };
    /**
     * A call or construction of the library's `name` the flow gives no rule
     * of: its result is unknown, its arguments released where it may change
     * them or hand them back (`HANDS_BACK`), else lent. A timer hands its
     * own arguments past the delay to its callback.
     */
    const libraryOperation = (
        name: string,
        result: FlowNode,
        args: readonly (FlowNode | undefined)[],
    ): void => {
        if (HANDS_BACK.test(name)) return unfollowed(result, args);
        markUnknown(result);
        const passed = SCHEDULERS.has(name) ? args.slice(0, 3) : args;
        for (const arg of passed) if (arg) lend(arg);
        for (const arg of args.slice(passed.length)) if (arg) release(arg);
    };
    /**
     * What `read` gives of a value the analysis does not follow: a typed
     * array its type names, sharing the bytes, or another such value.
     */
    const readUnknown = (
        on: FlowNode,
        read: IrExpression,
        into: FlowNode,
    ): void => {
        const element = typedElement(read.type);
        if (element === undefined) memberUnknown(on, into);
        else whenUnknown(on, () => add(into, typedSite(read.node, element)));
    };
    const windowProperties = (global: IrExpression): FlowNode => {
        browser.window ??= dictionarySite(global.node);
        const held = new FlowNode();
        add(held, browser.window);
        return held;
    };
    /** What a dictionary holds under `name`: the Window's own properties, which name one another's objects, are each a place. */
    const memberOf = (site: DictionarySite, name: string): FlowNode => {
        if (site !== browser.window) return site.element;
        const held = givenProperty(site, name);
        flow(held, site.element);
        return held;
    };
    /** Whether the browser may give the Window's `name`, or one a run-time key names, and read what is stored in it. */
    const browserMember = (site: DictionarySite, name?: string): boolean => {
        if (site !== browser.window) return false;
        if (name === undefined) return true;
        const global = checker.resolveName(
            "window",
            undefined,
            ts.SymbolFlags.Value,
            false,
        );
        const member =
            global &&
            checker.getPropertyOfType(checker.getTypeOfSymbol(global), name);
        return declaredInDefaultLibrary(member);
    };
    /** Whether `type` is an interface of the browser's (`Window`, `EventTarget`), an intersection with one included. */
    const libraryInterface = (type: ts.Type): boolean =>
        type.isIntersection()
            ? type.types.some(libraryInterface)
            : type.isClassOrInterface() &&
              declaredInDefaultLibrary(type.getSymbol());
    return {
        iterators,
        iteratedCalls,
        iterationOf,
        entered,
        entering,
        enter,
        enterHeld,
        givenProperties,
        propertiesGiven,
        givenProperty,
        sharedArrays,
        shareArrays,
        released,
        storedUnfollowed,
        storeUnfollowed,
        release,
        lend,
        engineReads,
        yielded,
        unfollowed,
        libraryOperation,
        readUnknown,
        windowProperties,
        memberOf,
        browserMember,
        libraryInterface,
    };
}
type OutsideUses = ReturnType<typeof createOutsideUses>;

/**
 * The one allocation of each expression that makes a container, a document,
 * a promise or an iterator.
 */
function createSites({
    madeType,
    elementPlace,
    returned,
    checker,
    add,
    flow,
    rule,
    markUnknown,
    settle,
    tupleSlot,
    yielded,
    records,
}: Known & Graph & Reshaping & OutsideUses) {
    const setSites = new Map<ts.Node, SetSite>();
    const collectionPlace = (
        at: ts.Node,
        part: "members" | "keys" | "values",
    ): FlowNode => {
        const type = madeType(at);
        return elementPlace(type && collectionPartType(checker, type, part));
    };
    const setSite = (at: ts.Node): SetSite => {
        return memo(setSites, at, () => ({
            kind: "set-site",
            node: at,
            element: collectionPlace(at, "members"),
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
    /** The keys of the map `at` makes, held as a set. */
    const keySet = (at: ts.Node): SetSite =>
        memo(setSites, at, () => ({
            kind: "set-site",
            node: at,
            element: collectionPlace(at, "keys"),
            keys: true,
        }));
    const mapSites = new Map<ts.Node, MapSite>();
    const mapSite = (at: ts.Node, weak = false): MapSite => {
        return memo(mapSites, at, () => ({
            kind: "map-site",
            node: at,
            element: collectionPlace(at, "values"),
            ...(weak ? { weak: true as const } : { keys: keySet(at) }),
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
    const promiseSite = (at: ts.Node, fn?: IrFunction): PromiseSite => {
        return memo(promiseSites, at, () => ({
            kind: "promise-site",
            node: at,
            function: fn,
            element: new FlowNode(),
        }));
    };
    /** The promise an async function called dynamically gives. */
    const asyncPromises = new Map<IrFunction, PromiseSite>();
    const asyncPromise = (fn: IrFunction): PromiseSite =>
        memo(asyncPromises, fn, () => {
            const site = promiseSite(fn.declaration);
            settle(returned(fn), site.element);
            return site;
        });
    /** The promise the direct call `at` of a native async function gives. */
    const awaitedPromise = (at: ts.Node, fn: IrFunction): PromiseSite => {
        const site = promiseSite(at, fn);
        flow(returned(fn), site.element);
        return site;
    };

    const generators = new Map<IrFunction, IteratorSite>();
    const generatorSite = (fn: IrFunction): IteratorSite =>
        memo(generators, fn, () => ({
            kind: "iterator-site",
            node: fn.declaration,
            element: yielded(fn),
        }));
    /** The iterator the call `at` of a container's `name` gives, held as a value. */
    const iteratorSite = (
        { node: at, type }: IrExpression,
        name: string,
        container: FlowNode,
    ): IteratorSite => {
        const element = new FlowNode();
        const part = name.slice(name.lastIndexOf(".") + 1);
        /** A pair the library makes of a member's key and value. */
        const pair = (key: FlowNode | undefined, value: FlowNode): FlowNode => {
            const held = checker.getTypeArguments(type as ts.TypeReference)[0];
            const made: ArraySite = {
                kind: "array-site",
                node: at,
                ...(held && { type: held }),
                element: new FlowNode(),
            };
            // The run time makes it, dynamic.
            records.set(made, new Set());
            if (key) flow(key, tupleSlot(made, 0));
            flow(value, tupleSlot(made, 1));
            for (const slot of made.slots!.values()) flow(slot, made.element);
            const given = new FlowNode();
            add(given, made);
            return given;
        };
        rule(
            container,
            (held) => {
                if (isMapSite(held) && !held.weak)
                    flow(
                        part === "keys"
                            ? held.keys!.element
                            : part === "values"
                              ? held.element
                              : pair(held.keys!.element, held.element),
                        element,
                    );
                else if (isSetSite(held))
                    flow(
                        part === "entries"
                            ? pair(held.element, held.element)
                            : held.element,
                        element,
                    );
                else if (isArraySite(held)) {
                    if (part !== "keys")
                        flow(
                            part === "values"
                                ? held.element
                                : pair(undefined, held.element),
                            element,
                        );
                } else markUnknown(element);
            },
            element,
        );
        return { kind: "iterator-site", node: at, element };
    };
    return {
        setSites,
        setSite,
        entriesArraySites,
        entriesArraySite,
        mapSites,
        mapSite,
        jsonSites,
        jsonSite,
        promiseSites,
        promiseSite,
        asyncPromise,
        awaitedPromise,
        generatorSite,
        iteratorSite,
    };
}
type SiteMakers = ReturnType<typeof createSites>;

/**
 * The flow of a call: its arguments into the parameters of the function
 * called, and what it returns.
 */
function createCalls({
    asyncPromise,
    generatorSite,
    enter,
    unfollowed,
    callTargets,
    node,
    arraySite,
    returned,
    receiver,
    add,
    flow,
    whenUnknown,
    markUnknown,
    rule,
    field,
}: Flowing) {
    /**
     * Binds a call's arguments to `fn`'s parameters and its result to
     * `result`; an async function's result is its promise, which settles
     * to what it returns: `promise`, by default the one of every dynamic call.
     * `at` is the program's call that runs it.
     */
    const call = (
        fn: IrFunction,
        args: readonly FlowNode[],
        result: FlowNode,
        self?: FlowNode,
        promise = asyncPromise,
        at?: IrExpression,
    ): void => {
        enter(fn);
        if (at) memo(callTargets, at, () => new Set<IrFunction>()).add(fn);
        fn.parameters.forEach((parameter, index) => {
            const into = node(parameter.local);
            if (parameter.rest) {
                const rest = arraySite(parameter.local.declaration);
                add(into, rest);
                for (const arg of args.slice(
                    Math.min(index, opened.get(args) ?? index),
                ))
                    flow(arg, rest.element);
            } else for (const arg of passedAt(args, index)) flow(arg, into);
        });
        if (relays(fn)) relayed(fn, args, result);
        else if (!fn.async) flow(returned(fn), result);
        if (fn.generator) add(result, generatorSite(fn));
        else if (fn.async) add(result, promise(fn));
        if (self && takesReceiver(fn)) flow(self, receiver(fn));
    };
    /** Whether a function reads the object it is called on: one that does not holds no two together. */
    const takesReceiver = (fn: IrFunction): boolean =>
        memo(receiving, fn, () => readsThis(fn));
    const receiving = new Map<IrFunction, boolean>();
    /** The calls through a run-time key, each with the read of what it calls. */
    const keyedCalls: {
        readonly call: IrExpression;
        readonly read: IrExpression;
        readonly held: FlowNode;
    }[] = [];

    /** What `fn` returns, where it may be of a type parameter of its own, another type for each call. */
    const relaying = new Map<IrFunction, readonly IrExpression[] | false>();
    const relays = (fn: IrFunction): readonly IrExpression[] | false =>
        memo(relaying, fn, () => {
            const own = ts.isFunctionLike(fn.declaration)
                ? fn.declaration.typeParameters
                : undefined;
            if (!own?.length || fn.async || fn.generator) return false;
            const returnType = fn.returnType;
            const members = returnType.isUnion()
                ? returnType.types
                : [returnType];
            if (
                !members.some((member) =>
                    member.symbol?.declarations?.some((declaration) =>
                        own.some((each) => each === declaration),
                    ),
                )
            )
                return false;
            return returnedValues(fn);
        });
    /**
     * What a call of a relay (`relays`) with `args` gives: its own arguments
     * and what those it calls return, not every call's.
     */
    const relayedCalls = new Map<FlowNode, Set<IrFunction>>();
    const relayed = (
        fn: IrFunction,
        args: readonly FlowNode[],
        result: FlowNode,
    ): void => {
        const known = memo(relayedCalls, result, () => new Set<IrFunction>());
        if (known.has(fn)) return;
        known.add(fn);
        /** The argument a read of a parameter gives. */
        const passed = (value: IrExpression): FlowNode => {
            const read = unview(value);
            const index =
                read.kind === "local" && !read.local.reassigned
                    ? fn.parameters.findIndex(
                          ({ local, rest, initializer }) =>
                              local === read.local && !rest && !initializer,
                      )
                    : -1;
            const given = passedAt(args, index);
            return given.length === 1 ? given[0]! : node(value);
        };
        const gives = (value: IrExpression): void => {
            const read = unview(value);
            if (read.kind === "conditional") {
                gives(read.then);
                gives(read.otherwise);
            } else if (read.kind === "logical") {
                gives(read.left);
                gives(read.right);
            } else if (
                read.kind === "call" &&
                !read.optional &&
                read.callee.kind === "value" &&
                read.arguments.every(({ spread }) => !spread)
            ) {
                const callee = passed(read.callee.value);
                const given = read.arguments.map((each) => passed(each.value));
                whenUnknown(callee, () => markUnknown(result));
                rule(callee, (called) => {
                    if (!isFunction(called)) return;
                    if (relays(called)) relayed(called, given, result);
                    else if (called.async || called.generator)
                        flow(node(value), result);
                    else flow(returned(called), result);
                });
            } else flow(passed(value), result);
        };
        for (const value of returnedValues(fn)) gives(value);
    };

    /** Where the first spread of as many values as only the run time knows is among some arguments. */
    const opened = new Map<readonly FlowNode[], number>();
    /** What the parameter at `index` may take of `args`: past such a spread, any of its elements or of the arguments after it. */
    const passedAt = (
        args: readonly FlowNode[],
        index: number,
    ): readonly FlowNode[] => {
        const open = opened.get(args);
        return open !== undefined && index >= open
            ? args.slice(open)
            : args.slice(index, index + 1);
    };

    /** Calls what `held` holds, on `self`. */
    function callHeld(
        held: FlowNode,
        args: readonly FlowNode[],
        result: FlowNode,
        self?: FlowNode,
        at?: IrExpression,
    ): void {
        whenUnknown(held, () => unfollowed(result, args));
        rule(held, (called) => {
            // A call of another object throws.
            if (isFunction(called))
                call(called, args, result, self, undefined, at);
        });
    }

    /** A call of the method `name` of an object of `layout`, or of a function its field holds. */
    function callMethod(
        layout: IrLayout,
        name: string,
        args: readonly FlowNode[],
        result: FlowNode,
        at?: IrExpression,
    ): void {
        const self = new FlowNode();
        add(self, layout);
        const found = classMethod(layout.class, name);
        if (found) call(found, args, result, self, undefined, at);
        else callHeld(field(layout, name), args, result, self, at);
    }
    return { call, takesReceiver, keyedCalls, opened, callHeld, callMethod };
}
type Calling = ReturnType<typeof createCalls>;

/**
 * What an iteration gives, of a container or of an object of the program
 * that iterates.
 */
function createIteration({
    callMethod,
    rule,
    flow,
    markUnknown,
    field,
    hasSlot,
    eachField,
    node,
    iterationOf,
}: Flowing & Calling) {
    /** What the program's own iterator of each layout gives (`programElement`). */
    const iteratedLayouts = new Map<IrLayout, FlowNode>();
    /** What the iterator a program's object makes gives: a generator's yields, or a container's elements. */
    const programElement = (layout: IrLayout): FlowNode =>
        memo(iteratedLayouts, layout, () => {
            const element = new FlowNode();
            const iterators = new FlowNode();
            callMethod(layout, ITERATOR_FIELD, [], iterators);
            rule(
                iterators,
                (iterator) => {
                    if (isIteratorSite(iterator))
                        flow(iterator.element, element);
                    else markUnknown(element);
                },
                element,
            );
            return element;
        });
    /** What iterating `iterable` gives; undefined where it is no iterable the flow follows. */
    const elementOf = (iterable: Allocation): FlowNode | undefined =>
        iteratedElement(iterable) ??
        (isLayout(iterable) && hasSlot(iterable, ITERATOR_FIELD)
            ? programElement(iterable)
            : undefined);
    /** Flows what a spread or a container's making reads of `iterable` into `into`. */
    const gives = (iterable: Allocation, into: FlowNode): void => {
        const element = elementOf(iterable);
        if (element) flow(element, into);
        else if (isLayout(iterable))
            // An array-like literal (`Array.from({ length, 0: value })`).
            eachField(iterable, (name) => {
                if (keyIndex(name) !== undefined)
                    flow(field(iterable, name), into);
            });
        else markUnknown(into);
    };

    /** Flows what `iteration` gives into `into`. */
    const iterated = (
        iteration: NonNullable<ReturnType<typeof mapIteration>>,
        into: FlowNode,
    ): void =>
        rule(
            node(iteration.receiver),
            (held) => {
                const items = iteratedSite(iteration.part, held);
                if (items) flow(items.element, into);
                else markUnknown(into);
            },
            into,
        );
    /** Flows what iterating `iterable`, which holds what `held` does, gives into `into`. */
    const iteratedInto = (
        iterable: IrExpression,
        held: FlowNode,
        into: FlowNode,
    ): void => {
        const iteration = iterationOf(iterable);
        if (iteration) iterated(iteration, into);
        else rule(held, (allocation) => gives(allocation, into), into);
    };
    return { elementOf, iterated, iteratedInto };
}
type Iteration = ReturnType<typeof createIteration>;

/** The members of parsed JSON, read and stored by name. */
function createDocuments({ now, flow, add, release }: Flowing) {
    /**
     * The uses of parsed JSON as itself: stores into it, reads of its
     * primitives. One `object` holds with objects of the program is one of
     * them there (`parsedInto`), which only the whole flow tells.
     */
    const documentUses: {
        readonly object: FlowNode;
        readonly at: IrExpression;
        readonly use: () => void;
    }[] = [];
    const documentUse = (object: FlowNode, use: () => void): void => {
        documentUses.push({ object, at: now.at, use });
    };
    const documentMembers = new Map<JsonSite, DocumentMembers>();
    /** The places a store into the member goes to, and a read of it takes. */
    const documentMember = (
        json: JsonSite,
        member: string | IrExpression,
    ): { readonly stored: FlowNode; readonly read: FlowNode } => {
        const { named, keyed, any } = memo(documentMembers, json, () => {
            const made = {
                named: new Map<string, FlowNode>(),
                keyed: new FlowNode(),
                any: new FlowNode(),
            };
            flow(made.keyed, made.any);
            return made;
        });
        const name =
            typeof member === "string"
                ? member
                : member.type.flags & ts.TypeFlags.NumberLike
                  ? DOCUMENT_ITEMS
                  : undefined;
        if (name === undefined) return { stored: keyed, read: any };
        const held = memo(named, name, () => {
            const made = new FlowNode();
            flow(keyed, made);
            flow(made, any);
            return made;
        });
        return { stored: held, read: held };
    };
    /** `into` stores into a member of the document `json`, which `object` holds. */
    const documentStore = (
        object: FlowNode,
        json: JsonSite,
        member: string | IrExpression,
        into: FlowNode,
    ): void =>
        documentUse(object, () => {
            const { stored, read } = documentMember(json, member);
            flow(into, stored);
            flow(read, into);
            release(into);
        });
    /** `into` reads a member of the document `json`, which `object` holds. */
    const documentRead = (
        object: FlowNode,
        json: JsonSite,
        member: string | IrExpression,
        into: FlowNode,
    ): void => {
        flow(documentMember(json, member).read, into);
        if (into.demand?.length === 0)
            documentUse(object, () => add(into, json));
        else add(into, json);
    };
    return { documentUses, documentMember, documentStore, documentRead };
}
type Documents = ReturnType<typeof createDocuments>;

/**
 * The flow of what copies or defines the properties of objects, and of
 * functions called through others.
 */
function createCopies({
    eachField,
    hasSlot,
    addField,
    foreign,
    fieldType,
    closed,
    propertiesOf,
    field,
    keyedCopy,
    whenUnknown,
    markUnknown,
    rule,
    flow,
    byAnyKey,
    parsedValue,
    add,
    dictionarySite,
    checker,
    isRecord,
    records,
    propertiesGiven,
    release,
    memberOf,
    unfollowed,
    lend,
    callHeld,
    call,
    storeInto,
    node,
    sites,
    demandOf,
    entriesArraySites,
}: Flowing & Calling) {
    /** The fields of the objects `source` holds flow into `layout`'s of the same names, `excluded` aside: a document's, those its `type` names. */
    const copyFields = (
        source: FlowNode,
        layout: IrLayout,
        type: ts.Type | undefined,
        excluded: readonly string[],
        before?: string,
    ): void => {
        const fieldsGiven = (give: (place: FlowNode) => void): void => {
            eachField(layout, (name) => {
                if (!excluded.includes(name)) give(field(layout, name));
            });
            give(keyedCopy(layout));
        };
        whenUnknown(source, () => fieldsGiven(markUnknown));
        rule(source, (allocation) => {
            if (isDictionarySite(allocation)) {
                flow(allocation.element, keyedCopy(layout));
                eachField(layout, (name) => {
                    if (!excluded.includes(name))
                        flow(byAnyKey(allocation), field(layout, name));
                });
            } else if (isJsonSite(allocation)) {
                eachField(layout, (name) => {
                    if (
                        !excluded.includes(name) &&
                        (!type || documentNames(checker, type, name))
                    )
                        parsedValue(allocation, field(layout, name));
                });
                // Those a copy of a generic function's type names, and the
                // literal's, made for any type, does not.
                if (type && !isRecord(layout))
                    for (const member of presentMembers(type))
                        for (const { name } of typeProperties(checker, member))
                            if (
                                !excluded.includes(name) &&
                                !hasSlot(layout, name)
                            )
                                addField(layout, name, before);
            } else if (!isLayout(allocation)) {
                // Another object's own properties: an array's elements, under
                // their indices, and those the program gave it.
                if (isArraySite(allocation))
                    flow(allocation.element, keyedCopy(layout));
                const { rest, opened, named } = propertiesGiven(allocation);
                const copied = (held: FlowNode): void =>
                    fieldsGiven((place) => flow(held, place));
                opened.push(copied);
                for (const held of [rest, ...named.values()]) copied(held);
            } else {
                flow(keyedCopy(allocation), keyedCopy(layout));
                eachField(layout, (name) => {
                    if (!excluded.includes(name))
                        flow(keyedCopy(allocation), field(layout, name));
                });
                // What a record of anything copies is under no name of its own.
                const named = !isRecord(layout);
                eachField(allocation, (copied) => {
                    // A getter's property is copied as what it gives.
                    const read = getterProperty(copied);
                    const name = read ?? copied;
                    if (excluded.includes(name)) return;
                    const slot =
                        named || hasSlot(layout, name)
                            ? field(layout, name)
                            : keyedCopy(layout);
                    if (read === undefined) flow(field(allocation, name), slot);
                    else {
                        const self = new FlowNode();
                        add(self, allocation);
                        callHeld(field(allocation, copied), [], slot, self);
                    }
                    storeInto(slot, undefined);
                    if (named && !hasSlot(layout, name))
                        addField(layout, name, before);
                });
            }
        });
    };

    /**
     * A proxy of `target` made at `at`: an object of its own, held as a
     * record, whose members are the target's or what its handler's `get`
     * gives, and which stores into the target.
     */
    function proxied(
        at: ts.Node,
        target: FlowNode,
        handler: FlowNode,
        result: FlowNode,
    ): void {
        flow(target, result);
        const proxy = dictionarySite(at);
        memo(records, proxy, () => new Set<IrLayout>());
        add(result, proxy);
        const opaque = (): void => {
            markUnknown(result);
            release(handler);
            release(target);
        };
        whenUnknown(handler, opaque);
        rule(handler, (traps) => {
            if (!isLayout(traps)) opaque();
            else
                eachField(traps, (name) => {
                    // Its type names traps the handler has not.
                    const takes = PROXY_TRAPS.get(name);
                    const held = field(traps, name);
                    whenUnknown(held, opaque);
                    rule(held, (trap) => {
                        if (!isFunction(trap)) return;
                        if (!takes) opaque();
                        else
                            call(
                                trap,
                                takes.map((each) =>
                                    each === "target"
                                        ? target
                                        : each === "proxy"
                                          ? result
                                          : unfollowedValue(),
                                ),
                                name === "get" ? proxy.element : new FlowNode(),
                                handler,
                            );
                    });
                });
        });
    }

    /**
     * What `descriptor` says a property of the objects of `target` is, of
     * the name `name`: its value, or what its getter gives.
     */
    function defineProperty(
        target: FlowNode,
        name: string,
        descriptor: FlowNode,
    ): void {
        const value = new FlowNode();
        const opaque = (): void => {
            release(target);
            release(descriptor);
        };
        whenUnknown(descriptor, opaque);
        rule(descriptor, (made) => {
            if (!isLayout(made)) opaque();
            else
                eachField(made, (part) => {
                    const held = field(made, part);
                    if (part === "value") flow(held, value);
                    else if (part === "get" || part === "set")
                        rule(held, (accessor) => {
                            if (!isFunction(accessor)) return;
                            const get = part === "get";
                            call(
                                accessor,
                                get ? [] : [unfollowedValue()],
                                get ? value : new FlowNode(),
                                target,
                            );
                        });
                });
        });
        whenUnknown(target, () => release(value));
        rule(target, (object) => {
            if (isLayout(object)) flow(value, field(object, name));
            else if (isDictionarySite(object))
                flow(value, memberOf(object, name));
            else release(value);
        });
    }

    /** A value the flow does not follow. */
    function unfollowedValue(): FlowNode {
        const value = new FlowNode();
        markUnknown(value);
        return value;
    }

    /** `f.call(self, ...)`, `f.apply(self, values)` and `f.bind(self, ...)` of what `held` holds. */
    function forwarded(
        method: "call" | "apply" | "bind",
        held: FlowNode,
        args: readonly FlowNode[],
        result: FlowNode,
    ): void {
        const [self, ...given] = args;
        if (method === "call") {
            callHeld(held, given, result, self);
            return;
        }
        for (const each of given) release(each);
        whenUnknown(held, () => unfollowed(result, args));
        rule(held, (called) => {
            if (!isFunction(called)) {
                unfollowed(result, args);
                return;
            }
            // What is known of the values it is given goes to its parameters.
            const parameters = called.parameters.map(unfollowedValue);
            if (method === "bind")
                called.parameters.forEach(({ local }, index) => {
                    if (given[index]) flow(given[index], parameters[index]!);
                    else foreign.add(node(local));
                });
            else if (given[0])
                rule(given[0], (values) => {
                    if (isArraySite(values))
                        for (const each of parameters)
                            flow(values.element, each);
                });
            const returned = new FlowNode();
            call(called, parameters, returned, self);
            if (method === "apply") flow(returned, result);
            else {
                markUnknown(result);
                release(returned);
            }
        });
    }

    /** The read of the function `receiver[key](...)` calls. */
    function keyedRead(
        { receiver, key, optional }: IrCallee & { kind: "keyed-method" },
        call: IrExpression,
    ): IrExpression {
        const node = ts.isCallExpression(call.node)
            ? call.node.expression
            : call.node;
        return {
            kind: "element",
            object: receiver,
            index: key,
            optional,
            node,
            type: checker.getTypeAtLocation(node),
        };
    }

    const misassigned = new Map<FlowNode, string>();
    /** Records `name` of `layout` where `Object.assign` at `at` gives it another object of `source` than its type says. */
    function checkAssigned(
        source: IrLayout,
        layout: IrLayout,
        name: string,
        at: IrExpression,
    ): void {
        const type = fieldType(layout, name);
        const demand = type && demandOf(type);
        if (!demand) return;
        // A closed literal's fields hold what their type says, unless the
        // source's says otherwise.
        const given = fieldType(source, name);
        if (
            closed(layout) &&
            (!given || checker.isTypeAssignableTo(given, type))
        )
            return;
        rule(field(source, name), (value) => {
            if (!meetsDemand(value, demand, propertiesOf))
                misassigned.set(
                    field(layout, name),
                    `assigned an object of another type at ${site(at.node)}`,
                );
        });
    }

    /** What a library operation gives of a container the flow does not follow. */
    function unfollowedReceiver(
        name: string,
        receiverValue: IrExpression | undefined,
        args: readonly FlowNode[],
        result: FlowNode,
        at: IrExpression,
    ): void {
        const first = at.kind === "call" ? at.arguments[0]?.value : undefined;
        const source = receiverValue
            ? node(receiverValue)
            : ["Array.from", "Object.entries", "Object.values"].includes(
                    name,
                ) &&
                first &&
                !mapIteration(first)
              ? args[0]
              : undefined;
        if (!source) return;
        const open = (give: (place: FlowNode) => void): void => {
            // A container it makes holds what it read.
            const array = sites.get(at.node);
            const entries = entriesArraySites.get(at.node);
            markUnknown(
                array && result.values.includes(array)
                    ? array.element
                    : entries && result.values.includes(entries)
                      ? entries.pair.value
                      : result,
            );
            if (receiverValue) args.forEach((arg) => give(arg));
        };
        whenUnknown(
            source,
            () => open(release),
            () => open(lend),
        );
        rule(source, (allocation) => {
            // A document's own values are followed (`Object.entries`).
            if (
                isFunction(allocation) ||
                (isJsonSite(allocation) &&
                    !["Object.entries", "Object.values"].includes(name))
            )
                open(release);
        });
    }
    return {
        copyFields,
        proxied,
        defineProperty,
        forwarded,
        keyedRead,
        misassigned,
        checkAssigned,
        unfollowedReceiver,
    };
}
type Copying = ReturnType<typeof createCopies>;

/** The flow of the library operations. */
function createLibraryCalls({
    rule,
    flow,
    parsedValue,
    markUnknown,
    whenUnknown,
    add,
    keyedCopy,
    field,
    markPrimitive,
    everyValue,
    settle,
    typedSite,
    taintSlots,
    tupleSlot,
    reopen,
    typedElement,
    call,
    callMethod,
    node,
    receiver,
    arraySite,
    taintedSlots,
    mappedElements,
    promiseSite,
    jsonSite,
    entriesArraySite,
    release,
    propertiesGiven,
    givenProperty,
    iterators,
    engineReads,
    lend,
    libraryOperation,
    checker,
    iteratedInto,
    objectAssigns,
    eachField,
    copyFields,
    checkAssigned,
    defineProperty,
}: Flowing & Calling & Iteration & Copying) {
    /**
     * The flows of the library operations the frontend names: an array's
     * elements through its methods and their callbacks. Every other
     * intrinsic's result is not followed.
     */
    function intrinsic(
        name: string,
        self: FlowNode | undefined,
        args: readonly FlowNode[],
        result: FlowNode,
        at: IrExpression,
    ): void {
        const elements = (each: (element: FlowNode) => void): void => {
            if (self)
                rule(self, (allocation) => {
                    const element = arrayElement(allocation);
                    if (element) each(element);
                });
        };
        /** What `Object.values` gives of what the first argument holds, into `into`. */
        const ownValues = (into: FlowNode): void => {
            if (args[0])
                rule(args[0], (allocation) => {
                    if (isLayout(allocation)) everyValue(allocation, into);
                    else if (
                        isDictionarySite(allocation) ||
                        isArraySite(allocation)
                    )
                        flow(allocation.element, into);
                    else if (isJsonSite(allocation))
                        parsedValue(allocation, into);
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
                    if (!isFunction(allocation)) return;
                    call(allocation, parameters, callbackResult);
                    // An index, then the container itself.
                    for (const parameter of allocation.parameters.slice(
                        parameters.length,
                    ))
                        markUnknown(node(parameter.local));
                    markUnknown(receiver(allocation));
                });
        };
        const values = (
            each: (element: FlowNode, keys: FlowNode | undefined) => void,
        ): void => {
            if (self)
                rule(self, (allocation) => {
                    if (isMapSite(allocation))
                        each(allocation.element, allocation.keys?.element);
                });
        };
        // An object of the program's viewed as the library's
        // (`{ get, has, … } as ReadonlyMap<K, V>`) runs its own method.
        const method = /\.prototype\.(\w+)$/.exec(name)?.[1];
        if (self && method)
            rule(self, (allocation) => {
                if (isLayout(allocation))
                    callMethod(allocation, method, args, result);
            });
        // In-place operations return their receiver; ranges and maps have a new identity.
        const settling =
            name === "Promise.prototype.then"
                ? { fulfilled: 0, rejected: 1 }
                : name === "Promise.prototype.catch"
                  ? { rejected: 0 }
                  : name === "Promise.prototype.finally"
                    ? {}
                    : undefined;
        if (settling && self) {
            const promise = promiseSite(at.node);
            const given = new FlowNode();
            const passed = new FlowNode();
            const thrown = new FlowNode();
            settle(self, passed);
            markUnknown(thrown);
            /** Runs the handler at `index`; whether one surely is there. */
            const handler = (
                index: number | undefined,
                parameter: FlowNode,
            ): boolean => {
                const held = index === undefined ? undefined : args[index];
                if (index === undefined || !held) return false;
                callback(index, [parameter], given);
                whenUnknown(held, () => markUnknown(given));
                const type = at.kind === "call" && at.arguments[index];
                return (
                    !!type &&
                    !type.spread &&
                    unionMembers(type.value.type).every(
                        (each) => each.getCallSignatures().length > 0,
                    )
                );
            };
            handler(settling.rejected, thrown);
            if (!handler(settling.fulfilled, passed)) flow(passed, given);
            if (name === "Promise.prototype.finally")
                callback(0, [], new FlowNode());
            settle(given, promise.element);
            add(result, promise);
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
            for (const arg of args) release(arg);
            return;
        }
        if (
            self &&
            name.startsWith("Array.prototype.") &&
            CONTAINER_METHOD_FACTS.get(name)?.receiver !== "reads"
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
            // Its promise settles into the array of what each settles into.
            case "Promise.all": {
                const list = args[0];
                if (!list) return;
                const site = arraySite(
                    at.node,
                    checker.getAwaitedType(at.type),
                );
                const promise = promiseSite(at.node);
                add(promise.element, site);
                add(result, promise);
                whenUnknown(list, () => markUnknown(site.element));
                rule(list, (allocation) => {
                    if (!isArraySite(allocation)) {
                        markUnknown(site.element);
                        return;
                    }
                    if (taintedSlots.has(allocation)) taintSlots(site);
                    allocation.slots?.forEach((slot, index) =>
                        settle(slot, tupleSlot(site, index)),
                    );
                    settle(allocation.element, site.element);
                });
                return;
            }
            // Settles as one of them does.
            case "Promise.race":
            case "Promise.any": {
                const list = args[0];
                const promise = promiseSite(at.node);
                add(result, promise);
                if (!list) return;
                whenUnknown(list, () => markUnknown(promise.element));
                rule(list, (allocation) => {
                    if (!isArraySite(allocation)) {
                        markUnknown(promise.element);
                        return;
                    }
                    allocation.slots?.forEach((slot) =>
                        settle(slot, promise.element),
                    );
                    settle(allocation.element, promise.element);
                });
                return;
            }
            case "Promise.pending":
                add(result, promiseSite(at.node));
                return;
            case "Promise.fulfill": {
                const [promise, value] = args;
                if (promise && value)
                    rule(promise, (allocation) => {
                        if (isPromiseSite(allocation))
                            settle(value, allocation.element);
                    });
                return;
            }
            // What rejects it is thrown where it is awaited.
            case "Promise.refuse":
                if (args[1]) release(args[1]);
                return;
            case "Promise.resolve": {
                const promise = promiseSite(at.node);
                add(result, promise);
                if (args[0]) settle(args[0], promise.element);
                return;
            }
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
                    const flowSourceInto = (target: FlowNode): void => {
                        if (sourceExpr && args[0])
                            iteratedInto(sourceExpr, args[0], target);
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
                // The result aliases the target, which may gain properties of
                // its sources, not its sources. Only the
                // values of the sources' own properties flow into it.
                const [target, ...sources] = args;
                if (!target) return;
                rule(target, (allocation) => {
                    if (isLayout(allocation)) reopen(allocation);
                });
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
                    if (isFunction(allocation)) {
                        add(result, allocation);
                        const { rest } = propertiesGiven(allocation);
                        for (const source of sources) {
                            whenUnknown(source, () => markUnknown(rest));
                            rule(source, (given) => {
                                if (!isLayout(given)) return markUnknown(rest);
                                flow(keyedCopy(given), rest);
                                eachField(given, (name) =>
                                    flow(
                                        field(given, name),
                                        givenProperty(allocation, name),
                                    ),
                                );
                            });
                        }
                        return;
                    }
                    if (!isLayout(allocation)) return;
                    add(result, allocation);
                    for (const source of sources) {
                        copyFields(source, allocation, undefined, []);
                        rule(source, (given) => {
                            if (isLayout(given))
                                eachField(given, (name) =>
                                    checkAssigned(given, allocation, name, at),
                                );
                        });
                    }
                });
                return;
            }
            case "Object.freeze":
                if (args[0]) flow(args[0], result);
                return;
            case "Map.prototype.set":
            case "WeakMap.prototype.set":
                values((element, keys) => {
                    if (args[0] && keys) flow(args[0], keys);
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
                ownValues(entriesArr.pair.value);
                return;
            }
            // An object's values: an array of its fields' or entries'.
            case "Object.values": {
                const site = arraySite(at.node);
                add(result, site);
                ownValues(site.element);
                return;
            }
            case "Map.prototype.forEach":
                values((element, keys) =>
                    callback(
                        0,
                        keys ? [element, keys] : [element],
                        new FlowNode(),
                    ),
                );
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
            // `sort`, `reverse` and `copyWithin` mutate in place and return the array.
            case "Array.prototype.sort":
                elements((element) =>
                    callback(0, [element, element], new FlowNode()),
                );
                if (self) flow(self, result);
                return;
            case "Array.prototype.reverse":
            case "Array.prototype.copyWithin":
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
                                const element = arrayElement(allocation);
                                if (element) flow(element, site.element);
                            });
                        else flow(arg, site.element);
                    });
                return;
            }
            case "Array.prototype.map": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => {
                    mappedElements.push([element, site.element]);
                    callback(0, [element], site.element);
                });
                return;
            }
            case "Array.prototype.flatMap": {
                const site = arraySite(at.node);
                add(result, site);
                const chunk = new FlowNode();
                elements((element) => callback(0, [element], chunk));
                // A list gives its elements, any other value itself.
                rule(
                    chunk,
                    (allocation) => {
                        const element = arrayElement(allocation);
                        if (element) flow(element, site.element);
                        else add(site.element, allocation);
                    },
                    site.element,
                );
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
            case "Reflect.get": {
                const [object] = args;
                if (!object) break;
                markPrimitive(result);
                rule(
                    object,
                    (held) => {
                        if (isLayout(held)) {
                            everyValue(held, result);
                            for (
                                let owner = held.class;
                                owner;
                                owner = owner.base
                            )
                                for (const method of owner.methods.values())
                                    add(result, method);
                        } else if ("element" in held)
                            flow(held.element, result);
                        else if (!isFunction(held)) markUnknown(result);
                    },
                    result,
                );
                return;
            }
            case "Object.defineProperty":
            case "Object.defineProperties": {
                const [object, ...given] = args;
                const [, key] = at.kind === "call" ? at.arguments : [];
                if (!object || !key || key.spread) break;
                flow(object, result);
                const named = unview(key.value);
                if (name === "Object.defineProperties") {
                    const described = namedFields(named);
                    if (!described) break;
                    for (const [property, value] of described)
                        defineProperty(object, property, node(value));
                } else if (
                    named.kind === "constant" &&
                    typeof named.value === "string"
                )
                    defineProperty(object, named.value, given[1]!);
                else break;
                return;
            }
        }
        if (keepsNothing(name)) markUnknown(result);
        else if (self && ITERATOR_INTRINSICS.test(name))
            iterators.set(at, { name, container: self });
        else if (engineReads(at)) {
            // What it gives is the engine's.
            const element = typedElement(at.type);
            if (element !== undefined) add(result, typedSite(at.node, element));
            else markUnknown(result, at, false);
            args.forEach(lend);
        } else libraryOperation(name, result, [self, ...args]);
    }
    return { intrinsic };
}
type LibraryCalls = ReturnType<typeof createLibraryCalls>;

/** The flow of the expressions and statements of the program. */
function createWalk({
    asyncFacts,
    windowProperties,
    shareArrays,
    memberOf,
    browserMember,
    release,
    givenProperty,
    storeUnfollowed,
    lend,
    propertiesGiven,
    readUnknown,
    libraryOperation,
    enterHeld,
    unfollowed,
    yielded,
    libraryInterface,
    iterationOf,
    checker,
    entryLoops,
    elementPlace,
    node,
    storeInto,
    browser,
    keyedPlace,
    receiver,
    entryParts,
    arraySite,
    returned,
    rule,
    flow,
    markUnknown,
    field,
    whenUnknown,
    keyedCopy,
    now,
    add,
    declined,
    dictionarySite,
    hold,
    assertions,
    itemAt,
    reshape,
    tupleSlot,
    taintSlots,
    storedByName,
    readsMessage,
    receive,
    everyValue,
    typedSite,
    reopen,
    settle,
    assertedAs,
    reshapes,
    opened,
    call,
    keyedCalls,
    takesReceiver,
    callHeld,
    callMethod,
    iteratedInto,
    elementOf,
    iterated,
    documentStore,
    documentRead,
    documentMember,
    storedNames,
    hasSlot,
    addField,
    keyedFields,
    eachField,
    closed,
    fieldsOf,
    spreads,
    remove,
    redefined,
    tellsNothing,
    unrelatedTypes,
    setSite,
    mapSite,
    awaitedPromise,
    proxied,
    copyFields,
    keyedRead,
    forwarded,
    unfollowedReceiver,
    intrinsic,
}: Flowing & Calling & Iteration & Documents & Copying & LibraryCalls) {
    /** What `object`, whose member is read, stored or called, holds. */
    const owner = (object: IrExpression, fn: IrFunction): FlowNode =>
        isGlobalObject(object)
            ? windowProperties(unview(object))
            : expression(object, fn);
    const argumentNodes = (args: readonly IrArgument[]): FlowNode[] => {
        const result: FlowNode[] = [];
        for (const arg of args) {
            const value = expression(arg.value);
            if (!arg.spread) {
                result.push(value);
                continue;
            }
            const lanes = spreadLanes(checker, arg.value.type);
            if (lanes) {
                for (const [index, { type }] of lanes.entries()) {
                    const lane = elementPlace(type);
                    rule(
                        value,
                        (allocation) => {
                            if (isArraySite(allocation))
                                flow(itemAt(allocation, index), lane);
                            else markUnknown(lane);
                        },
                        lane,
                    );
                    result.push(lane);
                }
                continue;
            }
            if (!opened.has(result)) opened.set(result, result.length);
            // A spread hands on its array's, set's, or iterator's elements.
            const elements = elementPlace(
                arrayElementType(checker, arg.value.type),
            );
            iteratedInto(arg.value, value, elements);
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
                const object = owner(target.object, fn);
                if (
                    CLUSTERED_LIGHT_FIELDS[target.name]?.kind === "vector" &&
                    engineHandleKind(target.object.type) === "clustered-light"
                )
                    shareArrays(into);
                rule(object, (allocation) => {
                    if (isDictionarySite(allocation)) {
                        const held = memberOf(allocation, target.name);
                        flow(into, held);
                        flow(held, into);
                        if (browserMember(allocation, target.name))
                            release(into);
                    } else if (takesProperty(allocation, target.name)) {
                        const held = givenProperty(allocation, target.name);
                        flow(into, held);
                        flow(held, into);
                    } else if (isJsonSite(allocation))
                        documentStore(object, allocation, target.name, into);
                    else if (!isLayout(allocation)) release(into);
                    if (isLayout(allocation)) {
                        memo(
                            storedNames,
                            allocation,
                            () => new Set<string>(),
                        ).add(target.name);
                        // A store of another name adds a property, but where a
                        // class accessor of that name takes it.
                        if (
                            !hasSlot(allocation, target.name) &&
                            !classAccessor(allocation, target.name)
                        ) {
                            if (allocation.kind === "literal")
                                addField(allocation, target.name);
                            else
                                reshape(
                                    allocation,
                                    `a store of its absent property ${target.name} at ${site(target.object.node)}`,
                                );
                        }
                        const slot = field(allocation, target.name);
                        flow(into, slot);
                        flow(slot, into);
                        storeInto(slot, stored);
                    }
                });
                whenUnknown(
                    object,
                    () => {
                        storeUnfollowed(target.name, stored);
                        release(into);
                    },
                    () => lend(into),
                );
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
                const object = owner(target.object, fn);
                const index = constantIndex(target.index);
                let byKey: FlowNode | undefined;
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
                        if (allocation === browser.window)
                            flow(into, propertiesGiven(allocation).rest);
                        if (browserMember(allocation)) release(into);
                    } else if (isJsonSite(allocation))
                        documentStore(object, allocation, target.index, into);
                    else if (!isLayout(allocation)) release(into);
                    if (!isLayout(allocation)) return;
                    // A key its type names fields of stores into them.
                    const names = keyedFields(target.index, allocation);
                    if (names) {
                        for (const name of names) {
                            const slot = field(allocation, name);
                            flow(into, slot);
                            flow(slot, into);
                            storeInto(slot, stored);
                        }
                        return;
                    }
                    byKey ??= keyedPlace();
                    flow(into, byKey);
                    const given = byKey;
                    eachField(allocation, (name) =>
                        flow(given, field(allocation, name)),
                    );
                    if (closed(allocation)) return storedByName(allocation);
                    reshape(
                        allocation,
                        `a store at a run-time key at ${site(target.object.node)}`,
                    );
                    eachField(allocation, (name) =>
                        storeInto(field(allocation, name), undefined),
                    );
                    flow(into, keyedCopy(allocation));
                });
                whenUnknown(
                    object,
                    () => release(into),
                    () => lend(into),
                );
                return into;
            }
        }
    };

    function expression(
        value: IrExpression,
        fn: IrFunction = now.fn,
    ): FlowNode {
        const outer = now.at;
        now.at = value;
        const result = expressionFlows(value, fn);
        now.at = outer;
        return result;
    }

    function expressionFlows(value: IrExpression, fn: IrFunction): FlowNode {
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
                    rule(
                        node(value.local),
                        (allocation) => {
                            if (
                                matchesNarrowedType(
                                    checker,
                                    allocation,
                                    value.type,
                                    fieldsOf,
                                )
                            )
                                add(result, allocation);
                            else if (result.values.length === 0)
                                memo(
                                    declined,
                                    result,
                                    (): Allocation[] => [],
                                ).push(allocation);
                        },
                        result,
                    );
                else flow(node(value.local), result);
                break;
            case "this":
                flow(receiver(fn), result);
                break;
            case "property": {
                const object = owner(value.object, fn);
                if (readsMessage(value))
                    whenUnknown(object, () => {
                        if (tellsNothing(value.type))
                            markUnknown(result, now.at, false);
                        else receive(result, value.type);
                    });
                else readUnknown(object, value, result);
                rule(object, (allocation) => {
                    if (isLayout(allocation)) {
                        flow(field(allocation, value.name), result);
                        // A method read as a value, which anything may call.
                        const method = classMethod(
                            allocation.class,
                            value.name,
                        );
                        if (method) {
                            const held = new FlowNode();
                            add(held, method);
                            release(held);
                            add(result, method);
                            markUnknown(result);
                        }
                    } else if (isDictionarySite(allocation)) {
                        flow(memberOf(allocation, value.name), result);
                        if (browserMember(allocation, value.name))
                            markUnknown(result);
                    } else if (takesProperty(allocation, value.name))
                        flow(givenProperty(allocation, value.name), result);
                    else if (!isJsonSite(allocation)) markUnknown(result);
                    else if (!(
                        value.name === "length" &&
                        representationOf(checker, value.type).kind === "number"
                    ))
                        documentRead(object, allocation, value.name, result);
                });
                break;
            }
            case "element": {
                expression(value.index, fn);
                const object = owner(value.object, fn);
                // A map entry's key or value (`entryLoops`).
                const entry = unview(value.object);
                const loop =
                    entry.kind === "local"
                        ? entryLoops.get(entry.local)
                        : undefined;
                const index = constantIndex(value.index);
                const part =
                    loop && index !== undefined
                        ? entryParts.get(loop)?.[index]
                        : undefined;
                if (part) flow(part, result);
                rule(object, (allocation) => {
                    if (isArraySite(allocation))
                        flow(itemAt(allocation, index), result);
                    else if (isEntriesArraySite(allocation))
                        flow(allocation.pairNode, result);
                    else if (isEntriesSite(allocation)) {
                        if (index !== 0) flow(allocation.value, result);
                    } else if (isDictionarySite(allocation)) {
                        flow(allocation.element, result);
                        if (browserMember(allocation)) markUnknown(result);
                    } else if (isJsonSite(allocation))
                        documentRead(object, allocation, value.index, result);
                    // A computed key reads any of an object's fields its type may name.
                    else if (isLayout(allocation)) {
                        const names = keyedFields(value.index, allocation);
                        if (names)
                            for (const name of names)
                                flow(field(allocation, name), result);
                        else everyValue(allocation, result);
                    } else markUnknown(result);
                });
                readUnknown(object, value, result);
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
                            param?.kind === "bag" &&
                            param.sharesArrays &&
                            argNodes[index]
                        )
                            rule(argNodes[index], (bag) => {
                                if (isLayout(bag))
                                    eachField(bag, (name) =>
                                        shareArrays(field(bag, name)),
                                    );
                            });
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
                    if (source && !source.spread && args[0])
                        iteratedInto(source.value, args[0], site.element);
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
                        for (const [key, val] of pairs) {
                            flow(node(key), site.keys!.element);
                            flow(node(val), site.element);
                        }
                    } else libraryOperation(value.name, result, args);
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
                else if (value.name === "Proxy" && args.length === 2)
                    proxied(value.node, args[0]!, args[1]!, result);
                else libraryOperation(value.name, result, args);
                break;
            }
            case "object":
                if (dictionaryValueType(checker, { node: value.node })) {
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
            case "object-members": {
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
                /** The fields the members up to each one make. */
                const made = new Set<string>();
                for (const [index, member] of value.members.entries()) {
                    if (member.kind === "field")
                        made.add(value.layout.fields[member.field]!.name);
                    if (isCopy(member)) {
                        const branches = spreadBranches(member.value);
                        for (const { type } of branches)
                            for (const { name } of typeProperties(
                                checker,
                                checker.getNonNullableType(type),
                            ))
                                made.add(name);
                        // The first field a later member makes.
                        const before = value.layout.fields.find(
                            (each) => !made.has(each.name),
                        )?.name;
                        expression(member.value, fn);
                        // A type parameter's object may have any property.
                        if (
                            presentMembers(member.value.type).some(
                                (type) => !(type.flags & ts.TypeFlags.Object),
                            )
                        )
                            reopen(value.layout);
                        const leftOut = [
                            ...fieldsSetAfter(value, index),
                            ...(member.kind === "rest" ? member.excluded : []),
                        ];
                        for (const branch of branches)
                            copyFields(
                                node(branch),
                                value.layout,
                                branch.type,
                                leftOut,
                                before,
                            );
                        spreads.push([value, branches, member]);
                        continue;
                    }
                    // A run-time key may set any of the layout's fields.
                    if (member.kind === "keyed") {
                        expression(member.key, fn);
                        const stored = expression(member.value, fn);
                        // The run time may call it (`Symbol.iterator`).
                        enterHeld(stored);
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
            }
            case "delete": {
                const { target } = value;
                const object = owner(target.object, fn);
                if (target.kind === "element") expression(target.index, fn);
                rule(object, (allocation) => {
                    if (!isLayout(allocation)) return;
                    if (closed(allocation))
                        remove(
                            allocation,
                            target.kind === "property"
                                ? [target.name]
                                : keyedFields(target.index, allocation),
                        );
                    else reshape(allocation, `a delete at ${site(value.node)}`);
                });
                break;
            }
            case "optional-chain":
                flow(expression(value.value, fn), result);
                break;
            case "class": {
                // Its constructor held as a value makes instances of any
                // arguments, and gives its statics.
                const made = new FlowNode();
                add(made, value.class.layout);
                if (value.class.construct) add(made, value.class.construct);
                for (
                    let cls: IrClass | undefined = value.class;
                    cls;
                    cls = cls.base
                )
                    for (const local of cls.statics.values())
                        flow(node(local), made);
                unfollowed(result, [made]);
                break;
            }
            case "global":
            case "unbound":
            case "regexp":
                markUnknown(result);
                break;
            case "construct":
                expression(value.target, fn);
                unfollowed(result, argumentNodes(value.arguments));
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
                if (value.value) {
                    const held = expression(value.value, fn);
                    if (value.delegate)
                        iteratedInto(value.value, held, yielded(fn));
                    else flow(held, yielded(fn));
                }
                markUnknown(result);
                break;
            case "super-property":
                unfollowed(result, [expression(value.receiver, fn)]);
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
                unfollowed(result, [expression(value.value, fn)]);
                break;
            case "dynamic-import":
                expression(value.specifier, fn);
                markUnknown(result);
                break;
            case "array": {
                const site = arraySite(value.node, value.made);
                // The literal is the array it makes, whatever its own type names.
                hold(result, site);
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
                // `void Class` reads the class for nothing.
                if (value.operator !== "void" || value.operand.kind !== "class")
                    expression(value.operand, fn);
                break;
            case "binary":
                expression(value.left, fn);
                // The class an `instanceof` tests makes no object by it.
                if (
                    value.operator !== "instanceof" ||
                    value.right.kind !== "class"
                )
                    expression(value.right, fn);
                break;
            case "logical": {
                const left = expression(value.left, fn);
                // `a && b` gives `a` where it is falsy: never an object, but
                // parsed JSON may be a falsy primitive.
                if (value.operator !== "&&") flow(left, result);
                else
                    rule(left, (allocation) => {
                        if (isJsonSite(allocation)) add(result, allocation);
                    });
                flow(expression(value.right, fn), result);
                break;
            }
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
            case "await":
                settle(expression(value.value, fn), result);
                break;
            case "view": {
                // The Window as an object of the program's own properties.
                if (
                    isGlobalObject(value) &&
                    value.type.flags & ts.TypeFlags.Object &&
                    !libraryInterface(value.type)
                ) {
                    flow(windowProperties(unview(value)), result);
                    break;
                }
                const viewed = expression(value.value, fn);
                if (assertsEngineObject(checker, value)) {
                    unfollowed(result, [viewed]);
                    break;
                }
                assertions.set(result, {
                    viewed,
                    type: value.type,
                    misnames: false,
                });
                if (
                    readsMessage(unview(value.value)) &&
                    !tellsNothing(value.type)
                ) {
                    rule(viewed, (each) =>
                        add(result, each, undefined, viewed),
                    );
                    whenUnknown(viewed, () => receive(result, value.type));
                    break;
                }
                // One asserted another type is what that says, whatever it
                // lacks: a literal, a value of a type that names its fields
                // asserted through one that tells nothing (`x as unknown as
                // T`), or one of a type no test narrows to it. `x as never`
                // is of the type its place asks for. A record of anything
                // tells of no object it may be: what reads it asks.
                const asserted = unview(value.value);
                const node = ts.getOriginalNode(value.node);
                const wildcard =
                    (value.type.flags &
                        (ts.TypeFlags.Never | ts.TypeFlags.Any)) !==
                    0;
                const said = !wildcard
                    ? value.type
                    : ts.isExpression(node)
                      ? checker.getContextualType(node)
                      : undefined;
                if (
                    said &&
                    (wildcard ||
                        asserted.kind === "object" ||
                        (tellsNothing(value.value.type) &&
                            !tellsNoFields(checker, asserted.type)) ||
                        unrelatedTypes(asserted.type, said))
                )
                    assertedAs(viewed, said);
                flow(viewed, result);
                break;
            }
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
                call(
                    target.function,
                    args,
                    result,
                    target.receiver && expression(target.receiver, fn),
                    asyncFacts.nativeAsync.has(target.function) &&
                        at.kind === "call" &&
                        !at.optional
                        ? (called) => awaitedPromise(at.node, called)
                        : undefined,
                    at,
                );
                return;
            case "keyed-method": {
                const read = keyedRead(target, at);
                const held = expression(read, fn);
                const passed = [expression(target.receiver, fn), ...args];
                keyedCalls.push({ call: at, read, held });
                whenUnknown(held, () => unfollowed(result, passed));
                rule(held, (called) => {
                    if (!isFunction(called)) return;
                    if (takesReceiver(called)) unfollowed(result, passed);
                    else call(called, args, result, undefined, undefined, at);
                });
                return;
            }
            case "private": {
                const self = expression(target.receiver, fn);
                const member = target.name.member;
                if (member.kind === "method") {
                    call(member.function, args, result, self, undefined, at);
                    return;
                }
                const held = new FlowNode();
                if (member.kind === "accessor") {
                    if (member.get) call(member.get, [], held, self);
                } else flow(node(target.name), held);
                callHeld(held, args, result, self, at);
                return;
            }
            case "super-library":
                unfollowed(result, args);
                return;
            case "super":
                if (target.class.construct)
                    call(
                        target.class.construct,
                        args,
                        new FlowNode(),
                        receiver(fn),
                        undefined,
                        at,
                    );
                return;
            case "super-method": {
                const self = expression(target.receiver, fn);
                const found = classMethod(target.class, target.name);
                if (found) call(found, args, result, self, undefined, at);
                return;
            }
            case "value": {
                callHeld(
                    expression(target.value, fn),
                    args,
                    result,
                    undefined,
                    at,
                );
                return;
            }
            case "method": {
                const object = owner(target.receiver, fn);
                whenUnknown(
                    object,
                    () => unfollowed(result, args),
                    () => {
                        // The object keeps what it is given and gives it to
                        // the program again, where `result`'s type names it.
                        markUnknown(result);
                        args.forEach(lend);
                    },
                );
                rule(object, (allocation) => {
                    const self = new FlowNode();
                    add(self, allocation);
                    if (isDictionarySite(allocation)) {
                        if (browserMember(allocation, target.name))
                            unfollowed(result, args);
                        callHeld(
                            memberOf(allocation, target.name),
                            args,
                            result,
                            self,
                            at,
                        );
                        return;
                    }
                    const index = keyIndex(target.name);
                    if (isArraySite(allocation) && index !== undefined) {
                        callHeld(
                            itemAt(allocation, index),
                            args,
                            result,
                            self,
                            at,
                        );
                        return;
                    }
                    if (takesProperty(allocation, target.name)) {
                        callHeld(
                            givenProperty(allocation, target.name),
                            args,
                            result,
                            self,
                            at,
                        );
                        return;
                    }
                    // A document's array keeps what its methods are given.
                    if (
                        isJsonSite(allocation) &&
                        CONTAINER_METHOD_FACTS.get(
                            `Array.prototype.${target.name}`,
                        )?.receiver === "stores"
                    )
                        for (const arg of args)
                            flow(
                                arg,
                                documentMember(allocation, DOCUMENT_ITEMS)
                                    .stored,
                            );
                    if (!isLayout(allocation)) {
                        // A container's own method, called through a type
                        // of the program's (`store: { get(key: K): V }`).
                        const library = containerClass(allocation);
                        if (library)
                            intrinsic(
                                `${library}.prototype.${iteratorMethod(library, target.name)}`,
                                self,
                                args,
                                result,
                                at,
                            );
                        else unfollowed(result, args);
                        return;
                    }
                    callMethod(allocation, target.name, args, result, at);
                });
                return;
            }
            case "intrinsic":
                {
                    const method = FORWARDED_CALL.exec(target.name)?.[1];
                    if (method && target.receiver) {
                        forwarded(
                            method as "call" | "apply" | "bind",
                            expression(target.receiver, fn),
                            args,
                            result,
                        );
                        return;
                    }
                }
                intrinsic(
                    target.name,
                    target.receiver && expression(target.receiver, fn),
                    args,
                    result,
                    at,
                );
                unfollowedReceiver(
                    target.name,
                    target.receiver,
                    args,
                    result,
                    at,
                );
                if (PROPERTY_DEFINING_INTRINSICS.has(target.name) && args[0]) {
                    const why = `${target.name} at ${site(at.node)}`;
                    reshapes(args[0], why);
                    rule(args[0], (allocation) => {
                        if (!isLayout(allocation) && !redefined.has(allocation))
                            redefined.set(allocation, why);
                    });
                }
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
                const entryKeys = entries && new FlowNode();
                if (entries)
                    entryParts.set(statement.iterable, [entryKeys!, entries]);
                const iteration = iterationOf(statement.iterable);
                const entriesObject = entries
                    ? objectEntriesOf(statement.iterable)
                    : undefined;
                const unfollowedMembers = (): void => {
                    markUnknown(local);
                    if (entries) markUnknown(entries);
                    if (entryKeys) markUnknown(entryKeys);
                };
                if (!iteration) whenUnknown(iterable, unfollowedMembers);
                rule(iterable, (allocation) => {
                    const element = elementOf(allocation);
                    if (element) {
                        flow(element, local);
                        if (entries)
                            rule(element, (pair) => {
                                if (!isArraySite(pair) || !pair.slots) return;
                                flow(tupleSlot(pair, 0), entryKeys!);
                                flow(tupleSlot(pair, 1), entries);
                            });
                    } else if (isJsonSite(allocation)) add(local, allocation);
                    else if (
                        entries &&
                        isMapSite(allocation) &&
                        !allocation.weak
                    ) {
                        flow(allocation.element, entries);
                        flow(allocation.keys!.element, entryKeys!);
                    } else unfollowedMembers();
                });
                // A map's keys or values, or a set's members (`mapIteration`).
                if (iteration) iterated(iteration, local);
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
                release(expression(statement.value, fn));
                return;
            case "try":
                if (statement.catchLocal)
                    markUnknown(node(statement.catchLocal));
                block(statement.body, fn);
                if (statement.handler) block(statement.handler, fn);
                if (statement.finalizer) block(statement.finalizer, fn);
                return;
        }
    }
    return { expression, block };
}
type Walk = ReturnType<typeof createWalk>;

/**
 * Enters the functions code outside the program runs: its entry, and what
 * the library calls of its classes and objects.
 */
function enterProgram({
    program,
    add,
    field,
    rule,
    receiver,
    storeInto,
    returned,
    call,
    enter,
    enterHeld,
    release,
}: Flowing & Calling): void {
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
    // The run time runs the program's start, and may convert, iterate or
    // serialize any object: the members it calls then are no call's.
    for (const fn of [program.entry, ...program.startup]) enter(fn);
    for (const cls of program.classes) {
        for (const [name, method] of cls.methods)
            if (IMPLICIT_CALL_FIELDS.has(name)) enter(method);
        for (const { function: method } of cls.keyedMethods) enter(method);
    }
    for (const layout of program.layouts)
        for (const { name } of layout.fields) {
            const read = getterProperty(name);
            if (read !== undefined || IMPLICIT_CALL_FIELDS.has(name))
                enterHeld(field(layout, name));
            // It takes the steps of a program's own iterator, and may close it.
            if (name === ITERATOR_FIELD)
                rule(field(layout, name), (iterate) => {
                    if (!isFunction(iterate)) return;
                    rule(returned(iterate), (iterator) => {
                        if (!isLayout(iterator)) return;
                        const held = new FlowNode();
                        add(held, iterator);
                        release(held);
                    });
                });
            if (read !== undefined && IMPLICIT_CALL_FIELDS.has(read))
                rule(field(layout, name), (getter) => {
                    if (isFunction(getter)) enterHeld(returned(getter));
                });
        }
}

/**
 * Follows what is entered and what places are given until nothing is left,
 * then decides what the places that declined all they were given hold.
 */
function solve({
    now,
    flow,
    ids,
    add,
    newlyPrimitive,
    markPrimitive,
    newlyUnknown,
    markUnknown,
    takesDocument,
    declined,
    assertions,
    expression,
    block,
    node,
    pending,
    pendingValues,
    entering,
    iterators,
    iteratedCalls,
    settled,
    assertedAs,
    iteratorSite,
    documentUses,
    isPlainLiteral,
}: Flowing & Documents & Walk) {
    const body = (fn: IrFunction): void => {
        now.fn = fn;
        for (const parameter of fn.parameters)
            if (parameter.initializer)
                flow(
                    expression(parameter.initializer, fn),
                    node(parameter.local),
                );
        block(fn.body, fn);
    };
    // Drain the work stack to a fixed point, visiting targets in insertion order.
    const drain = (): void => {
        for (;;) {
            const fn = entering.pop();
            if (fn) {
                body(fn);
                continue;
            }
            const place = pending.pop();
            if (place) {
                const value = pendingValues.pop()!;
                if (place.targets) {
                    const id = ids.get(value);
                    for (const target of place.targets)
                        add(target, value, id, place);
                }
                for (const rule of place.rules ?? []) {
                    now.at = rule.at;
                    rule.fire(value);
                }
                continue;
            }
            const mixed = newlyPrimitive.pop();
            if (mixed) {
                for (const target of mixed.targets ?? []) markPrimitive(target);
                for (const into of settled.get(mixed) ?? [])
                    markPrimitive(into);
                continue;
            }
            const opened = newlyUnknown.pop();
            if (!opened) return;
            now.at = opened.unknown!;
            for (const target of opened.targets ?? [])
                markUnknown(target, now.at, opened.open);
            const rules = opened.whenUnknown ?? [];
            const { open } = opened;
            opened.whenUnknown = open
                ? []
                : rules.filter(({ fire, hosted }) => fire !== hosted);
            for (const { fire, hosted } of rules) (open ? fire : hosted)();
        }
    };
    drain();
    // One a loop or a spread takes there is no value of the program's.
    while (iterators.size > 0) {
        const given = [...iterators];
        iterators.clear();
        for (const [value, { name, container }] of given) {
            now.at = value;
            if (iteratedCalls.has(value)) markUnknown(node(value));
            else add(node(value), iteratorSite(value, name, container));
        }
        drain();
    }
    for (const { object, at: from, use } of documentUses)
        if (!object.values.some(takesDocument)) {
            now.at = from;
            use();
        }
    drain();
    // A place that declined all it was given holds what its type does not say.
    const mistyped: FlowNode[] = [];
    const mistype = (place: FlowNode, objects: readonly Allocation[]): void => {
        place.mistyped = true;
        mistyped.push(place);
        for (const object of objects) add(place, object);
    };
    while (declined.size > 0) {
        const given = [...declined];
        declined.clear();
        for (const [place, objects] of given) {
            if (place.values.length > 0 || place.unknown) continue;
            if (place.demand?.length === 0) continue;
            // Literals asserted another type, none of which is: they are.
            const assertion = assertions.get(place);
            if (assertion && objects.every(isPlainLiteral))
                assertedAs(assertion.viewed, assertion.type);
            else mistype(place, objects);
        }
        drain();
    }
    return mistyped;
}

/** What only the storage analysis asks of the solved graph. */
function describeFlow({
    keyedCalls,
    takesReceiver,
    spreads,
    objectAssigns,
    reshaped,
    closed,
    lacking,
    foreign,
    copiedFields,
    hasSlot,
    removed,
    redefined,
    storedNames,
    fieldsOf,
    fieldType,
    keyedFields,
    checker,
    program,
    asyncFacts,
    entryLoops,
    storedByName,
    settled,
    typedSites,
    sites,
    fields,
    nodes,
    returns,
    slotStores,
    mappedElements,
    callTargets,
    receivers,
    browser,
    dictionarySites,
    field,
    parsedTypes,
    declinedBy,
    assertions,
    setSites,
    mapSites,
    jsonSites,
    promiseSites,
    entered,
    sharedArrays,
    released,
    givenProperties,
    storedUnfollowed,
    records,
    misassigned,
    mistyped,
}: Flowing &
    Calling &
    Copying & { readonly mistyped: readonly FlowNode[] }): StorageFlowResult {
    // A keyed call of functions that read no `this` is one of their value.
    for (const { call, read, held } of keyedCalls)
        if (
            call.kind === "call" &&
            !held.unknown &&
            held.values.every(
                (each) => isFunction(each) && !takesReceiver(each),
            )
        )
            writable(call).callee = { kind: "value", value: read };
    // `Object.assign(target, ...sources)` reshapes `target` unless every source
    // is a non-spread, non-reshaped literal layout whose own keys (and concrete
    // checked type's keys, with no index signature or top/generic type) are
    // already own keys of `target`. Run to a fixed point because reshaping a
    // source can reshape a downstream target.
    const spreadLayouts = new Set(spreads.map(([{ layout }]) => layout));
    const UNSAFE_ASSIGN_SOURCE_FLAGS =
        ts.TypeFlags.Any |
        ts.TypeFlags.Unknown |
        ts.TypeFlags.NonPrimitive |
        ts.TypeFlags.InstantiableNonPrimitive;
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
    // A target whose type names all its properties takes what a call gives it by name.
    const assignedByName = new Set<IrLayout>();
    reshapeAssignTargets(
        objectAssigns,
        reshaped,
        (layout, why) => {
            if (closed(layout)) assignedByName.add(layout);
            else reshaped.set(layout, why);
        },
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

    for (const layout of assignedByName) storedByName(layout);

    for (const place of foreign) {
        place.foreign = true;
        for (const target of place.targets ?? []) foreign.add(target);
    }

    /** The places of the containers and structs, each with the type that says what it holds. */
    function* statedPlaces(): Iterable<readonly [FlowNode, ts.Type]> {
        for (const site of sites.values()) {
            const type = arraySiteElementType(checker, site);
            if (type) yield [site.element, type];
        }
        for (const site of dictionarySites.values()) {
            const type = dictionaryValueType(checker, site);
            if (type) yield [site.element, type];
        }
        for (const layout of program.layouts)
            for (const { name, type } of layout.fields) {
                const place = fields.get(`${layout.id}.${name}`);
                if (place) yield [place, type];
            }
    }
    /** The places of what the containers hold. */
    function* elementPlaces(): Iterable<FlowNode> {
        for (const site of [
            ...sites.values(),
            ...dictionarySites.values(),
            ...setSites.values(),
            ...mapSites.values(),
        ]) {
            yield site.element;
            if ("keys" in site && typeof site.keys === "object")
                yield site.keys.element;
        }
        for (const { slots } of sites.values()) yield* slots?.values() ?? [];
    }
    followAbsences(
        nodes,
        returns,
        settled,
        [...sites.values()].filter(keepsHoles).map(({ element }) => element),
        [...statedPlaces()],
        elementPlaces(),
    );

    // A function's layouts are those its calls return.
    const storedNode = (value: IrStored): FlowNode | undefined =>
        "body" in value
            ? returns.get(value)
            : "layout" in value && "field" in value
              ? fields.get(`${value.layout.id}.${value.field.name}`)
              : nodes.get(value);

    /** Whether no object of `layout` is given `name`, by its literal, a store or a copy: its type alone may name it. */
    const neverGiven = (layout: IrLayout, name: string): boolean => {
        const slot = field(layout, name);
        return (
            !reshaped.has(layout) &&
            !layout.fields.some((each) => each.name === name) &&
            !copiedFields.get(layout)?.has(name) &&
            slot.unknown === undefined &&
            slot.values.length === 0 &&
            !slotStores.has(slot)
        );
    };
    const readsLacked = (value: IrExpression): boolean => {
        const read = unview(value);
        if (read.kind !== "property") return false;
        const { name } = read;
        const place = nodes.get(read.object);
        return (
            !(name in Object.prototype) &&
            place !== undefined &&
            !place.unknown &&
            place.values.length > 0 &&
            place.values.every(
                (each) =>
                    isLayout(each) &&
                    each.kind === "literal" &&
                    neverGiven(each, name) &&
                    !hasSlot(each, getterField(name)),
            )
        );
    };
    const lenient = lenientNumberReads(program, checker);
    return {
        entered,
        records: new Set(records.keys()),
        removed,
        assignedByName,
        ...asyncFacts,
        entryLoops,
        tested: testedValues(program),
        numericOperands: lenient.operands,
        numericLocals: lenient.locals,
        readLocals: lenient.reads,
        sharedArrays,
        emptySlots: emptySlots(
            program,
            nodes,
            sites.values(),
            [...[...released].filter(isArraySite), ...sharedArrays],
            mappedElements,
            lenient.locals,
        ),
        nodes,
        fields,
        givenProperties: [...givenProperties.values()].flatMap(
            ({ named, rest }) => [rest, ...named.values()],
        ),
        returns,
        callTargets,
        receivers,
        sites,
        typedSites,
        dictionarySites,
        ownWindow: browser.window,
        setSites,
        mapSites,
        jsonSites,
        parsedTypes,
        storedUnfollowed,
        promiseSites,
        readsLacked,
        valueFunctions: (value) =>
            (storedNode(value)?.values ?? []).filter(isFunction),
        fieldFunctions: (receiver, name) =>
            (nodes.get(receiver)?.values ?? [])
                .filter(isLayout)
                .flatMap(
                    (each) => fields.get(`${each.id}.${name}`)?.values ?? [],
                )
                .filter(isFunction),
        storesOf: (layout, name) => {
            const slot = fields.get(`${layout.id}.${name}`);
            return (slot && slotStores.get(slot)) ?? [];
        },
        reshaped,
        // One holding what each such place admits narrows to it there; any
        // other holds values the analysis does not see.
        untold: new Set(
            [...declinedBy].flatMap(([from, readers]) =>
                [...readers].every((into) => {
                    const admitted = new Set(into.values);
                    return from.values.some((value) => admitted.has(value));
                })
                    ? []
                    : [from],
            ),
        ),
        redefined,
        misassigned,
        // One some of its objects meet narrows to them.
        misnamed: new Set([
            ...mistyped,
            ...[...assertions].flatMap(([result, { viewed, misnames }]) =>
                misnames && (result.mistyped || result.values.length === 0)
                    ? [viewed]
                    : [],
            ),
        ]),
        // What no object has is undefined, which copies nothing.
        spreads: spreads.map(([literal, branches, member]) => [
            literal,
            branches.filter((each) => !readsLacked(each)),
            member,
        ]),
        objectAssigns,
        field,
        lacking,
        storedNames,
        fieldsOf,
        fieldType,
        keyedFields,
        storedNode,
    };
}
