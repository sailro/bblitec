import ts from "typescript";
import { isStaticMember } from "../compiler/class-members.js";
import { site } from "./print.js";
import {
    arrayElementType,
    boundedTupleElements,
    inheritsFrom,
    callSignatures,
    presentMembers,
    stringLiteralValues,
    unionMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import {
    classMethod,
    type IrArgument,
    type IrBinaryOperator,
    type IrBlock,
    type IrCallee,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrLogicalOperator,
    type IrPlace,
    type IrProgram,
    type IrRepresentation,
    type IrStatement,
    type IrStorage,
    type IrStored,
} from "./model.js";
import { walker, walkFunction } from "./walk.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import type { HandleKind } from "../compiler/data-types/model.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import {
    DOM_PLATFORM_HANDLES,
    isHandleKind,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
import {
    engineOperation,
    FRAME_GRAPH_CONTEXT,
    TYPED_ARRAY_ELEMENTS,
} from "../engine-operations.js";
import { engineCallName, localInitializer, unview } from "./engine.js";
import { typedArrayElement } from "./typed-arrays.js";
import { helperHandleRead } from "../compiler/properties.js";
import {
    declaredIn,
    declaredInDomLibrary,
    libraryName,
} from "../compiler/symbols.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import {
    domAudioHandleKind,
    platformHandleKind,
} from "../compiler/data-types.js";

/**
 * The native object an engine operation's value is, where its operation
 * yields a handle (`EngineOperation.result`): the pinned type may name
 * several (`AnimationGroup` is a glTF group's handle or a property group's
 * record), and the operation that made the value knows which.
 */
function producedHandle(value: IrExpression): HandleKind | undefined {
    const read = unview(value);
    const name = engineCallName(read);
    const operation = name === undefined ? undefined : engineOperation(name);
    // A mesh's clone is a mesh (`EngineOperation.cloneOf`).
    const cloned =
        operation?.cloneOf !== undefined && read.kind === "call"
            ? read.arguments[operation.cloneOf]?.value
            : undefined;
    if (cloned && engineHandleKind(cloned.type) === "mesh") return "mesh";
    const result = operation?.result ?? helperReadHandle(read);
    return result !== undefined && isHandleKind(result) ? result : undefined;
}

/**
 * The engine object a property rule's helper reads off an engine object
 * (`engine._device`), through a local bound once to such a read.
 */
export function helperReadHandle(
    value: IrExpression,
): EngineObjectKind | undefined {
    const read = unview(value);
    if (read.kind === "local") {
        const initializer = read.local.reassigned
            ? undefined
            : localInitializer(read.local);
        return initializer && helperReadHandle(initializer);
    }
    const owner =
        read.kind === "property"
            ? engineHandleKind(read.object.type)
            : undefined;
    return owner && read.kind === "property"
        ? helperHandleRead(owner, read.name, "", "")?.handle
        : undefined;
}

/**
 * The closure a call's callee is where it is called directly: a local of
 * the calling function nothing reassigns, declared holding the closure.
 */
export function localClosure(
    callee: IrExpression,
    caller: IrFunction,
): IrFunction | undefined {
    const read = unview(callee);
    if (
        read.kind !== "local" ||
        read.local.function !== caller ||
        read.local.reassigned
    )
        return undefined;
    const initializer = localInitializer(read.local);
    const created = initializer && unview(initializer);
    return created?.kind === "closure" ? created.function : undefined;
}

/** The program function a value is: a closure, or a binding nothing reassigns holding one. */
export function calledFunction(value: IrExpression): IrFunction | undefined {
    const read = unview(value);
    if (read.kind === "closure") return read.function;
    if (read.kind === "local" && !read.local.reassigned) {
        const initializer = localInitializer(read.local);
        return initializer && calledFunction(initializer);
    }
    return undefined;
}

/** The array methods whose callback's first parameter is called with each element. */
const ELEMENT_CALLBACKS: readonly string[] = [
    "Array.prototype.map",
    "Array.prototype.forEach",
    "Array.prototype.filter",
    "Array.prototype.some",
    "Array.prototype.every",
    "Array.prototype.find",
    "Array.prototype.findIndex",
    "Array.prototype.flatMap",
];

/**
 * The array methods native code spells over a native array, each with the
 * index of the callback it calls with each element, where it takes one.
 */
const NATIVE_ARRAY_METHODS: ReadonlyMap<string, number | undefined> = new Map([
    ["Array.prototype.push", undefined],
    ["Array.prototype.pop", undefined],
    ["Array.prototype.splice", undefined],
    ["Array.prototype.fill", undefined],
    ["Array.prototype.slice", undefined],
    ["Array.prototype.indexOf", undefined],
    ["Array.prototype.includes", undefined],
    ["Array.prototype.join", undefined],
    ["Array.prototype.forEach", 0],
    ["Array.prototype.some", 0],
    ["Array.prototype.every", 0],
    ["Array.prototype.find", 0],
    ["Array.prototype.findIndex", 0],
    ["Array.prototype.filter", 0],
    ["Array.prototype.map", 0],
    ["Array.prototype.sort", 0],
]);

/** The `Map.prototype` methods native code spells over a native map. */
const NATIVE_MAP_METHODS: ReadonlySet<string> = new Set([
    "get",
    "set",
    "has",
    "delete",
    "clear",
]);

/** The `Set.prototype` methods native code spells over a native set. */
const NATIVE_SET_METHODS: ReadonlySet<string> = new Set(
    ["add", "has", "delete", "clear"].map(
        (method) => `Set.prototype.${method}`,
    ),
);

/** A call's `Map.prototype` method name and receiver, where it may be one. */
function mapMethodCall(
    call: IrExpression & { kind: "call" },
): { readonly name: string; readonly receiver: IrExpression } | undefined {
    const callee = call.callee;
    if (callee.kind === "intrinsic" && callee.receiver)
        return callee.name.startsWith("Map.prototype.")
            ? {
                  name: callee.name.slice("Map.prototype.".length),
                  receiver: callee.receiver,
              }
            : undefined;
    return callee.kind === "method"
        ? { name: callee.name, receiver: callee.receiver }
        : undefined;
}

/**
 * A `for...of` iterable that is a map's `keys()` or `values()` (`for (const
 * v of map.values())`): the map, and which of its entries' parts each step
 * gives.
 */
export function mapIteration(
    iterable: IrExpression,
):
    | { readonly receiver: IrExpression; readonly part: "keys" | "values" }
    | undefined {
    const call = unview(iterable);
    if (
        call.kind !== "call" ||
        call.callee.kind !== "intrinsic" ||
        !call.callee.receiver ||
        call.arguments.length > 0
    )
        return undefined;
    const part =
        call.callee.name === "Map.prototype.keys"
            ? "keys"
            : call.callee.name === "Map.prototype.values"
              ? "values"
              : undefined;
    return part && { receiver: call.callee.receiver, part };
}

/** Whether native code spells a `Map.prototype` method of this name over a native map. */
export function nativeMapMethod(name: string): boolean {
    return NATIVE_MAP_METHODS.has(name);
}

/** Whether native code spells an intrinsic over a native array receiver. */
export function nativeArrayMethod(name: string): boolean {
    return NATIVE_ARRAY_METHODS.has(name);
}

/**
 * The function a native array operation calls directly with each element
 * (its index second): a closure the call creates, of at most two plain
 * parameters, passed to an array method, or to `Array.from({ length }, f)`.
 */
export function directCallback(
    call: IrExpression & { kind: "call" },
): IrFunction | undefined {
    const callee = call.callee;
    if (callee.kind !== "intrinsic") return undefined;
    const lengthOnly = (value: IrExpression | undefined): boolean => {
        const read = value && unview(value);
        return (
            read?.kind === "object" &&
            read.layout.fields.length === 1 &&
            read.layout.fields[0]!.name === "length"
        );
    };
    const index =
        callee.name === "Array.from" &&
        call.arguments.length === 2 &&
        lengthOnly(call.arguments[0]?.value)
            ? 1
            : callee.receiver
              ? NATIVE_ARRAY_METHODS.get(callee.name)
              : undefined;
    const argument = index === undefined ? undefined : call.arguments[index];
    const read =
        argument && !argument.spread ? unview(argument.value) : undefined;
    // A closure the call creates; or a module's function, read through its
    // binding nothing reassigns, capturing module bindings alone.
    const fn =
        read?.kind === "closure"
            ? read.function
            : read?.kind === "local" &&
                ts.isSourceFile(read.local.function.declaration)
              ? calledFunction(read)
              : undefined;
    if (
        !fn ||
        (read?.kind === "local" &&
            !fn.captures.every(
                (local) => local.function === read.local.function,
            ))
    )
        return undefined;
    return !fn.async &&
        !fn.generator &&
        fn.parameters.length <= 2 &&
        fn.parameters.every(
            (parameter) => !parameter.rest && !parameter.initializer,
        )
        ? fn
        : undefined;
}

/**
 * The value type of the string index signature (`Record<string, V>`) an
 * object literal's contextual type gives it, if one.
 */
function dictionaryValueType(
    checker: ts.TypeChecker,
    node: ts.Node,
): ts.Type | undefined {
    if (!ts.isObjectLiteralExpression(node)) return undefined;
    const type = checker.getContextualType(node);
    return type
        ? checker.getIndexInfoOfType(
              checker.getNonNullableType(type),
              ts.IndexKind.String,
          )?.type
        : undefined;
}

/** The members' type of a `Set` type, or undefined for another type. */
function setMemberType(
    checker: ts.TypeChecker,
    type: ts.Type,
): ts.Type | undefined {
    const set = checker.getNonNullableType(type);
    return set.getSymbol()?.getName() === "Set"
        ? checker.getTypeArguments(set as ts.TypeReference)[0]
        : undefined;
}

/** Whether a representation holds its value unboxed. */
function unboxed(representation: IrRepresentation): boolean {
    return ["number", "string", "boolean", "bigint"].includes(
        representation.kind,
    );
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
function awaitedOnlyFunctions(
    program: IrProgram,
    checker: ts.TypeChecker,
): ReadonlySet<IrFunction> {
    const awaited = new Set<IrExpression>();
    const called: [IrExpression & { kind: "call" }, IrFunction][] = [];
    const held = new Set<IrFunction>();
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
            held.add(closure.function);
    }
    // A call no `await` takes holds its promise as a value.
    for (const [call, fn] of called)
        if (call.optional || !awaited.has(call)) held.add(fn);
    return new Set(
        program.functions.filter(
            (fn) =>
                fn.async &&
                !fn.generator &&
                !fn.owner &&
                (ts.isFunctionDeclaration(fn.declaration) ||
                    (ts.isMethodDeclaration(fn.declaration) &&
                        isStaticMember(fn.declaration))) &&
                !held.has(fn) &&
                !returnsPromise.has(fn),
        ),
    );
}

/**
 * What a value can be, as the analysis tracks it: an object of a layout, a
 * function the program defines, or an array created at a site.
 */
type Allocation =
    | IrLayout
    | IrFunction
    | ArraySite
    | MapSite
    | SetSite
    | DictionarySite
    | TypedSite;

/** An allocation native code may hold: a struct, an array, a map. */
type NativeAllocation =
    | IrLayout
    | ArraySite
    | MapSite
    | SetSite
    | DictionarySite
    | TypedSite
    | IrFunction;

/** What a native array or map holds: one primitive kind, or one native group's values. */
type NativeElement =
    | { readonly kind: "held"; readonly representation: IrRepresentation }
    | { readonly kind: "group"; readonly group: NativeAllocation };

/**
 * A native struct's field: a native group's value, a value held as its
 * stores hold it (`fieldHeldKey`), or a dynamic value.
 */
type NativeField =
    | {
          readonly name: string;
          readonly kind: "value";
          /** What its stores give, by `fieldHeldKey` (`IrStorage.report`). */
          readonly stores: readonly string[];
      }
    | {
          readonly name: string;
          readonly kind: "held";
          readonly representation: IrRepresentation;
      }
    | {
          readonly name: string;
          readonly kind: "group";
          readonly group: NativeAllocation;
      };

/**
 * The key of a value a native struct's field may hold as its stores hold
 * it: a primitive, a primitive that may be absent, or an engine object
 * where the program holds them (`engineObjects`).
 */
function fieldHeldKey(
    held: IrRepresentation,
    engineObjects: boolean,
): string | undefined {
    switch (held.kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            return held.kind;
        case "optional":
            return held.value.kind === "number" ||
                held.value.kind === "string" ||
                held.value.kind === "boolean" ||
                held.value.kind === "bigint"
                ? `optional:${held.absent}:${held.value.kind}`
                : undefined;
        case "handle":
            return engineObjects && held.absent === "none"
                ? `handle:${held.handle}`
                : undefined;
        case "resource":
            return engineObjects && held.absent === "none"
                ? `resource:${held.resource}`
                : undefined;
        default:
            return undefined;
    }
}

/**
 * How a native struct holds a field's value (`fieldHeldKey`): an engine
 * object as one that may be absent, the struct being made before its
 * fields are stored; its reads are of the present one.
 */
function fieldRepresentation(held: IrRepresentation): IrRepresentation {
    return held.kind === "handle" || held.kind === "resource"
        ? { kind: "optional", value: held, absent: "undefined" }
        : held;
}

/**
 * The allocations native code holds (`nativeAllocations`): each one's
 * group (the struct or the typed array it shares), each array group's
 * elements, each struct group's fields.
 */
interface NativeGroups {
    readonly groups: ReadonlyMap<NativeAllocation, NativeAllocation>;
    readonly elements: ReadonlyMap<ElementSite, NativeElement>;
    readonly structFields: ReadonlyMap<IrLayout, readonly NativeField[]>;
    /** A struct group's absent value, where a place may hold none. */
    readonly absents: ReadonlyMap<IrLayout, "null" | "undefined">;
    /** A map group's keys, or a set group's members: all strings, or all numbers. */
    readonly keys: ReadonlyMap<MapSite | SetSite, "string" | "number">;
    /** The locals holding a closure every read calls directly. */
    readonly calledLocals: ReadonlySet<IrLocal>;
    /** Why each allocation held dynamically is: the rule and the site that decided it. */
    readonly dynamic: ReadonlyMap<Allocation, string>;
    /** Each tuple group's struct, one field per index (`tupleOf`). */
    readonly tuples: ReadonlyMap<ArraySite, IrLayout>;
}

/**
 * A typed array the program creates (`new Uint8Array(n)`), of C++
 * elements `type`; `element` holds nothing (its elements are numbers).
 */
/** The `type` of a binary view site that is a DataView, not a typed array. */
const DATA_VIEW = "DataView";

/**
 * A binary view the program creates: a typed array of C++ elements
 * `type`, or a DataView (`type` `DATA_VIEW`).
 */
interface TypedSite {
    readonly kind: "typed-site";
    readonly node: ts.Node;
    readonly type: string;
    readonly element: FlowNode;
}

/** A `Map` the program creates empty (`new Map()`): `element` its values. */
interface MapSite {
    readonly kind: "map-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/**
 * A `Set` the program creates, empty or of an array (`new Set(values)`):
 * its members are primitives of the one kind its type names (`Set<string>`).
 */
interface SetSite {
    readonly kind: "set-site";
    readonly node: ts.Node;
}

/**
 * An empty object literal its type keys by strings (`Record<string, V>`,
 * an index signature): a dictionary of its own properties, `element` their
 * values.
 */
interface DictionarySite {
    readonly kind: "dictionary-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/** A container whose elements the analysis follows: an array, a map's values, a dictionary's. */
type ElementSite = ArraySite | MapSite | DictionarySite;

/** An array the program creates: a literal, or an intrinsic's result. */
interface ArraySite {
    readonly kind: "array-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/**
 * A set of allocations that flow into one place, and the constraints that
 * fire when it grows: copies into other nodes, and the property, element and
 * call rules that read what the set holds.
 */
class FlowNode {
    readonly values = new Set<Allocation>();
    readonly targets = new Set<FlowNode>();
    readonly rules: ((value: Allocation) => void)[] = [];
}

/**
 * Decides, for the whole program, which allocations each value, local,
 * field, return and array element can hold (an inclusion-based flow
 * analysis over the IR, to a fixed point), and how emission holds each
 * value (`IrRepresentation`, from its checked type). The analysis only
 * narrows: a view several layouts reach is spelled with a switch on the
 * layout id, one it cannot follow (an intrinsic's object result, `any`)
 * is `dynamic`. `engineObjects`: whether the program holds engine
 * objects at all (it reaches an engine, or is a page's realm).
 */
export function analyzeStorage(
    program: IrProgram,
    checker: ts.TypeChecker,
    engineObjects = true,
    bakedVideos = false,
): IrStorage {
    const awaitedOnly = awaitedOnlyFunctions(program, checker);
    const entryLoops = mapEntryLoops(program);
    /** What only a test reads (`testedValues`): it holds nothing together. */
    const tested = testedValues(program);
    /** The values a map entry's index 1 reads, by its loop's iterable (`entryLoops`). */
    const entryValues = new Map<IrExpression, FlowNode>();
    const nodes = new Map<object, FlowNode>();
    const fields = new Map<string, FlowNode>();
    const returns = new Map<IrFunction, FlowNode>();
    const receivers = new Map<IrFunction, FlowNode>();
    const sites = new Map<ts.Node, ArraySite>();
    const pending: [FlowNode, Allocation][] = [];

    const node = (key: object): FlowNode => {
        let found = nodes.get(key);
        if (!found) nodes.set(key, (found = new FlowNode()));
        return found;
    };
    const field = (layout: IrLayout, name: string): FlowNode => {
        const key = `${layout.id}.${name}`;
        let found = fields.get(key);
        if (!found) fields.set(key, (found = new FlowNode()));
        return found;
    };
    const returned = (fn: IrFunction): FlowNode => {
        let found = returns.get(fn);
        if (!found) returns.set(fn, (found = new FlowNode()));
        return found;
    };
    const receiver = (fn: IrFunction): FlowNode => {
        let found = receivers.get(fn);
        if (!found) receivers.set(fn, (found = new FlowNode()));
        return found;
    };
    const arraySite = (at: ts.Node): ArraySite => {
        let found = sites.get(at);
        if (!found)
            sites.set(
                at,
                (found = {
                    kind: "array-site",
                    node: at,
                    element: new FlowNode(),
                }),
            );
        return found;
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
    const lacking = (layout: IrLayout): readonly string[] => {
        let found = declaredFields.get(layout);
        if (found) return found;
        const type =
            layout.kind === "literal" && ts.isExpression(layout.site)
                ? checker.getContextualType(layout.site)
                : undefined;
        found = type
            ? checker
                  .getPropertiesOfType(checker.getNonNullableType(type))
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
        const type =
            layout.kind === "literal" && ts.isExpression(layout.site)
                ? checker.getContextualType(layout.site)
                : undefined;
        const property =
            type &&
            checker.getPropertyOfType(checker.getNonNullableType(type), name);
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
    /** Each literal's spreads: the layout, and the object it copies. */
    const spreads: [IrLayout, IrExpression][] = [];
    const reshapes = (on: FlowNode, why: string): void =>
        rule(on, (allocation) => {
            if (isLayout(allocation)) reshape(allocation, why);
        });
    const add = (into: FlowNode, value: Allocation): void => {
        if (into.values.has(value)) return;
        into.values.add(value);
        pending.push([into, value]);
    };
    const flow = (from: FlowNode, into: FlowNode): void => {
        if (from === into || from.targets.has(into)) return;
        from.targets.add(into);
        for (const value of from.values) add(into, value);
    };
    const rule = (on: FlowNode, fire: (value: Allocation) => void): void => {
        on.rules.push(fire);
        for (const value of [...on.values]) fire(value);
    };
    const isLayout = (value: Allocation): value is IrLayout =>
        "fields" in value;
    const isFunction = (value: Allocation): value is IrFunction =>
        "body" in value;
    const isArraySite = (value: Allocation): value is ArraySite =>
        "kind" in value && value.kind === "array-site";
    const isMapSite = (value: Allocation): value is MapSite =>
        "kind" in value && value.kind === "map-site";
    const isTypedSite = (value: Allocation): value is TypedSite =>
        "kind" in value && value.kind === "typed-site";
    const isSetSite = (value: Allocation): value is SetSite =>
        "kind" in value && value.kind === "set-site";
    const isDictionarySite = (value: Allocation): value is DictionarySite =>
        "kind" in value && value.kind === "dictionary-site";
    const isElementSite = (value: Allocation): value is ElementSite =>
        isArraySite(value) || isMapSite(value) || isDictionarySite(value);
    /** An allocation and where the program makes it (`IrStorage.report`). */
    const describe = (value: Allocation): string =>
        isLayout(value)
            ? `${value.class ? `class ${value.class.name}` : "object literal"} at ${site(value.site)}`
            : isFunction(value)
              ? `closure ${value.name || "(anonymous)"} at ${site(value.declaration)}`
              : `${isArraySite(value) ? "array" : isMapSite(value) ? "map" : isSetSite(value) ? "set" : isDictionarySite(value) ? "dictionary" : value.type === DATA_VIEW ? "DataView" : "typed array"} at ${site(value.node)}`;
    const typedSites = new Map<ts.Node, TypedSite>();
    const typedSite = (at: ts.Node, type: string): TypedSite => {
        let found = typedSites.get(at);
        if (!found)
            typedSites.set(
                at,
                (found = {
                    kind: "typed-site",
                    node: at,
                    type,
                    element: new FlowNode(),
                }),
            );
        return found;
    };
    const dictionarySites = new Map<ts.Node, DictionarySite>();
    const dictionarySite = (at: ts.Node): DictionarySite => {
        let found = dictionarySites.get(at);
        if (!found)
            dictionarySites.set(
                at,
                (found = {
                    kind: "dictionary-site",
                    node: at,
                    element: new FlowNode(),
                }),
            );
        return found;
    };
    const setSites = new Map<ts.Node, SetSite>();
    const setSite = (at: ts.Node): SetSite => {
        let found = setSites.get(at);
        if (!found) setSites.set(at, (found = { kind: "set-site", node: at }));
        return found;
    };
    const mapSites = new Map<ts.Node, MapSite>();
    const mapSite = (at: ts.Node): MapSite => {
        let found = mapSites.get(at);
        if (!found)
            mapSites.set(
                at,
                (found = {
                    kind: "map-site",
                    node: at,
                    element: new FlowNode(),
                }),
            );
        return found;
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

    const argumentNodes = (args: readonly IrArgument[]): FlowNode[] =>
        args.map((arg) => {
            const value = expression(arg.value);
            if (!arg.spread) return value;
            // A spread hands on its array's elements.
            const elements = new FlowNode();
            rule(value, (allocation) => {
                if (isArraySite(allocation)) flow(allocation.element, elements);
            });
            return elements;
        });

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
                rule(object, (allocation) => {
                    if (isArraySite(allocation)) {
                        flow(into, allocation.element);
                        flow(allocation.element, into);
                    }
                    if (isDictionarySite(allocation)) {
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
                flow(node(value.local), result);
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
                rule(object, (allocation) => {
                    if (isArraySite(allocation) || isDictionarySite(allocation))
                        flow(allocation.element, result);
                    // A computed key reads any of an object's fields.
                    else if (isLayout(allocation))
                        for (const name of fieldsOf(allocation))
                            flow(field(allocation, name), result);
                });
                break;
            }
            case "call":
                callee(
                    value.callee,
                    argumentNodes(value.arguments),
                    result,
                    value,
                    fn,
                );
                break;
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
                } else if (value.name === "Set" && args.length <= 1)
                    add(result, setSite(value.node));
                else if (value.name === "Map" && args.length === 0)
                    add(result, mapSite(value.node));
                else if (typedArrayElement(value.name))
                    add(
                        result,
                        typedSite(value.node, typedArrayElement(value.name)!),
                    );
                else if (value.name === DATA_VIEW)
                    add(result, typedSite(value.node, DATA_VIEW));
                break;
            }
            case "object":
                if (
                    value.layout.fields.length === 0 &&
                    dictionaryValueType(checker, value.node)
                ) {
                    add(result, dictionarySite(value.node));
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
                        copyFields(
                            expression(member.value, fn),
                            value.layout,
                            [],
                        );
                        spreads.push([value.layout, member.value]);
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
                for (const element of argumentNodes(value.elements))
                    flow(element, site.element);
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
                flow(expression(value.value, fn), result);
                const awaited = unview(value.value);
                if (
                    awaited.kind === "call" &&
                    awaited.callee.kind === "function" &&
                    awaited.callee.function.async
                )
                    flow(returned(awaited.callee.function), result);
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
                    const found = classMethod(allocation.class, target.name);
                    if (found) {
                        call(found, args, result, object);
                        return;
                    }
                    // A field holding a function, called as a method.
                    rule(field(allocation, target.name), (held) => {
                        if (isFunction(held)) call(held, args, result, object);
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
        // A typed array's fill returns the typed array.
        if (
            self &&
            name.endsWith(".prototype.fill") &&
            typedArrayElement(name.slice(0, -".prototype.fill".length))
        ) {
            flow(self, result);
            return;
        }
        // A typed array's slice (a copy) and subarray (a view) are typed
        // arrays of its elements.
        const typedRange = /^(\w+)\.prototype\.(?:slice|subarray)$/.exec(name);
        const rangeElement = typedRange && typedArrayElement(typedRange[1]!);
        if (self && rangeElement) {
            add(result, typedSite(at.node, rangeElement));
            return;
        }
        switch (name) {
            case "Array.prototype.push":
            case "Array.prototype.unshift":
                elements((element) => {
                    for (const arg of args) flow(arg, element);
                });
                return;
            // `set.add(v)` returns the set.
            case "Set.prototype.add":
                if (self) flow(self, result);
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
                else if (args[1]) {
                    // The mapping function's result for each element.
                    const element = new FlowNode();
                    if (args[0])
                        rule(args[0], (allocation) => {
                            if (isArraySite(allocation))
                                flow(allocation.element, element);
                        });
                    callback(1, [element, new FlowNode()], site.element);
                } else if (args[0])
                    rule(args[0], (allocation) => {
                        if (isArraySite(allocation))
                            flow(allocation.element, site.element);
                    });
                return;
            }
            case "Map.prototype.set":
                values((element) => {
                    if (args[1]) flow(args[1], element);
                });
                // `map.set(k, v)` returns the map.
                if (self) flow(self, result);
                return;
            case "Map.prototype.get":
                values((element) => flow(element, result));
                return;
            // An object's values: an array of its fields' or entries'.
            case "Object.values": {
                const site = arraySite(at.node);
                add(result, site);
                if (args[0])
                    rule(args[0], (allocation) => {
                        if (isLayout(allocation))
                            for (const name of fieldsOf(allocation))
                                flow(field(allocation, name), site.element);
                        else if (isDictionarySite(allocation))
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
                elements((element) => callback(0, [element], new FlowNode()));
                return;
            // `array.sort(compare)` sorts in place and returns the array.
            case "Array.prototype.sort":
                elements((element) =>
                    callback(0, [element, element], new FlowNode()),
                );
                if (self) flow(self, result);
                return;
            case "Array.prototype.filter":
            case "Array.prototype.slice":
            case "Array.prototype.concat":
            case "Array.prototype.reverse": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => {
                    flow(element, site.element);
                    if (name === "Array.prototype.filter")
                        callback(0, [element, element], new FlowNode());
                });
                if (name === "Array.prototype.concat")
                    for (const arg of args)
                        rule(arg, (allocation) => {
                            if (isArraySite(allocation))
                                flow(allocation.element, site.element);
                        });
                return;
            }
            case "Array.prototype.map": {
                const site = arraySite(at.node);
                add(result, site);
                elements((element) => callback(0, [element], site.element));
                return;
            }
            case "Array.prototype.reduce": {
                const accumulator = new FlowNode();
                if (args[1]) flow(args[1], accumulator);
                elements((element) => {
                    flow(element, accumulator);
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
                    if (isArraySite(allocation))
                        flow(allocation.element, local);
                    else if (entries && isMapSite(allocation))
                        flow(allocation.element, entries);
                });
                // A map's values (`mapIteration`); its keys are primitives.
                const iteration = mapIteration(statement.iterable);
                if (iteration?.part === "values")
                    rule(node(iteration.receiver), (allocation) => {
                        if (isMapSite(allocation))
                            flow(allocation.element, local);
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

    // A method or a constructor runs on the instances of its class and of
    // the classes extending it, called or not.
    for (const layout of program.layouts)
        for (let owner = layout.class; owner; owner = owner.base)
            for (const fn of [
                ...owner.methods.values(),
                ...(owner.construct ? [owner.construct] : []),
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
    // To the fixed point: each allocation a node gains fires its rules and
    // reaches its targets once.
    for (let next = pending.pop(); next; next = pending.pop()) {
        const [at, value] = next;
        for (const target of at.targets) add(target, value);
        for (const fire of at.rules) fire(value);
    }

    // A function's layouts are those its calls return.
    const storedNode = (value: IrStored): FlowNode | undefined =>
        "body" in value
            ? returns.get(value)
            : "layout" in value && "field" in value
              ? fields.get(`${value.layout.id}.${value.field.name}`)
              : nodes.get(value);

    /** The one native object every store of a field slot produces (`producedHandle`). */
    const producedSlot = (layout: IrLayout, name: string) => {
        const slot = fields.get(`${layout.id}.${name}`);
        const stores = (slot && slotStores.get(slot)) ?? [];
        const handles = new Set(
            stores.map((stored) => stored && producedHandle(stored)),
        );
        const [handle] = handles;
        return handles.size === 1 ? handle : undefined;
    };
    /**
     * The native object a read of an object's field holds where the field
     * of every object it may be is a `producedSlot` of that one object: a
     * property of that name, or an element at a run-time key of any field
     * (a record of property animation groups indexed by state).
     */
    const fieldProduced = (value: IrExpression): HandleKind | undefined => {
        const read = unview(value);
        if (read.kind !== "property" && read.kind !== "element")
            return undefined;
        const objects = [...(nodes.get(read.object)?.values ?? [])];
        if (objects.length === 0 || !objects.every(isLayout)) return undefined;
        const handles = new Set(
            objects.flatMap((layout) =>
                read.kind === "property"
                    ? [producedSlot(layout, read.name)]
                    : fieldsOf(layout).length === 0
                      ? [undefined]
                      : fieldsOf(layout).map((name) =>
                            producedSlot(layout, name),
                        ),
            ),
        );
        const [handle] = handles;
        return handles.size === 1 ? handle : undefined;
    };
    /** The native object a value is where an operation or a field read produces it. */
    const produces = (value: IrExpression): HandleKind | undefined =>
        producedHandle(value) ?? fieldProduced(value);

    // The engine object a local holds where every store of it is an engine
    // operation yielding one native object, or a field read of one
    // (`produces`).
    const producedLocals = new Map<IrLocal, HandleKind | undefined>();
    const produce = (local: IrLocal, value: IrExpression): void => {
        const produced = produces(value);
        const known = producedLocals.get(local);
        producedLocals.set(
            local,
            producedLocals.has(local) && known !== produced
                ? undefined
                : produced,
        );
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (
                    expression.kind === "assign" &&
                    (expression.target.kind === "local" ||
                        expression.target.kind === "static")
                )
                    produce(expression.target.local, expression.value);
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    produce(statement.local, statement.initializer);
            },
        );
    // A parameter whose type names engine objects of several kinds
    // (`SceneNode`) holds the one kind every call passes it (a MeshLoD
    // instance): a direct call's argument, or an element of the array an
    // element callback (`instances.map(determinantSign)`) is called over.
    const passed = new Map<IrLocal, HandleKind | undefined>();
    const pass = (local: IrLocal, kind: HandleKind | undefined): void =>
        void passed.set(
            local,
            passed.has(local) && passed.get(local) !== kind ? undefined : kind,
        );
    const handleOf = (type: ts.Type): HandleKind | undefined => {
        const held = representationOf(checker, type, bakedVideos);
        return held.kind === "handle" ? held.handle : undefined;
    };
    for (const fn of program.functions)
        walkFunction(fn, (expression) => {
            if (expression.kind !== "call") return;
            const { callee } = expression;
            if (callee.kind === "function")
                callee.function.parameters.forEach((parameter, index) => {
                    const argument = expression.arguments[index];
                    pass(
                        parameter.local,
                        argument && !argument.spread
                            ? (produces(argument.value) ??
                                  handleOf(argument.value.type))
                            : undefined,
                    );
                });
            const callback = expression.arguments[0]?.value;
            const element =
                callee.kind === "intrinsic" &&
                callee.receiver &&
                ELEMENT_CALLBACKS.includes(callee.name)
                    ? arrayElementType(checker, callee.receiver.type)
                    : undefined;
            const [parameter] =
                (callback && calledFunction(callback)?.parameters) ?? [];
            if (element && parameter) pass(parameter.local, handleOf(element));
        });
    // Only a kind the declared one cannot hold (a scene node's handle holds
    // a mesh's) changes how the parameter is held.
    for (const [local, kind] of passed) {
        const declared = handleOf(local.type);
        if (
            kind !== undefined &&
            declared !== undefined &&
            kind !== declared &&
            !(
                declared === "scene-node" &&
                SCENE_NODE_HANDLES.some((each) => each === kind)
            ) &&
            !producedLocals.has(local)
        )
            producedLocals.set(local, kind);
    }
    /**
     * A value of `type` held as the native object a producer yields: a
     * handle-held one, or one whose type does not say (a member the
     * typings keep private, `engine._device`, checks as the error type).
     */
    const produced = (
        type: ts.Type,
        handle: HandleKind | undefined,
    ): IrRepresentation => {
        const checked = representationOf(checker, type, bakedVideos);
        return handle === undefined
            ? checked
            : checked.kind === "handle"
              ? { ...checked, handle }
              : type.flags & ts.TypeFlags.Any
                ? { kind: "handle", handle, absent: "none" }
                : checked;
    };

    const numericOperands = lenientNumberReads(program, checker);

    // The native allocations, once decided (`nativeAllocations`, which reads
    // the representations it does not change).
    let nativeState: NativeGroups | undefined;
    const nativeRepresentation = (
        place: FlowNode | undefined,
        type: ts.Type,
    ): IrRepresentation | undefined => {
        if (!nativeState || !place || place.values.size === 0) return undefined;
        const roots = new Set(
            [...place.values].map((value) =>
                isLayout(value) ||
                isArraySite(value) ||
                isMapSite(value) ||
                isSetSite(value) ||
                isDictionarySite(value) ||
                isTypedSite(value) ||
                isFunction(value)
                    ? nativeState!.groups.get(value)
                    : undefined,
            ),
        );
        const [root] = roots;
        return roots.size === 1 && root
            ? placeRepresentation(groupRepresentation(root), absentOf(type))
            : undefined;
    };
    /**
     * A native group's value held where a place admits `absent`: a struct
     * reference is absent itself; another native value is optional
     * (`nativeAllocations` keeps one absent value per group).
     */
    const placeRepresentation = (
        native: IrRepresentation,
        absent: Absent,
    ): IrRepresentation => {
        if (absent === "none") return native;
        // A struct reference to none is null, undefined where the place
        // also admits both: an optional reference. Another native value
        // admitting both is an optional of an optional: none undefined, an
        // inner none null.
        if (native.kind === "struct")
            return absent === "both"
                ? { kind: "optional", value: native, absent: "undefined" }
                : native;
        return absent === "both"
            ? {
                  kind: "optional",
                  value: { kind: "optional", value: native, absent: "null" },
                  absent: "undefined",
              }
            : { kind: "optional", value: native, absent };
    };
    /** The field `name` of the native struct `object` holds, where it holds one. */
    const nativeField = (
        object: IrExpression,
        name: string,
    ): NativeField | undefined => {
        const struct = representation(object);
        if (struct.kind !== "struct") return undefined;
        const root = [...nativeState!.structFields.keys()].find(
            (layout) => layout.id === struct.id,
        );
        return root
            ? nativeState!.structFields
                  .get(root)!
                  .find((each) => each.name === name)
            : undefined;
    };
    const representation = (value: IrStored): IrRepresentation => {
        if ("body" in value) {
            const result = representationOf(
                checker,
                value.returnType,
                bakedVideos,
            );
            return {
                kind: "function",
                parameters: value.parameters.map((parameter) =>
                    representationOf(
                        checker,
                        parameter.local.type,
                        bakedVideos,
                    ),
                ),
                // A result that may be an unchecked undefined is never
                // unboxed; an allocation it returns may be native. A
                // predicate callback's (`testedValues`) is a truth value.
                result: tested.has(value)
                    ? { kind: "boolean" }
                    : (!value.async &&
                          !value.generator &&
                          nativeRepresentation(
                              storedNode(value),
                              value.returnType,
                          )) ||
                      (unboxed(result) && returnsUnchecked(value)
                          ? { kind: "dynamic" }
                          : result),
                absent: "none",
            };
        }
        if ("layout" in value && "field" in value)
            return representationOf(checker, value.field.type, bakedVideos);
        // A logical expression only a test reads is its truth value.
        if ("kind" in value && value.kind === "logical" && tested.has(value))
            return { kind: "boolean" };
        // An allocation storage holds natively.
        const native = nativeRepresentation(storedNode(value), value.type);
        if (native) return native;
        // A map entry a `for...of` over a native map gives (`entryLoops`).
        const entryLocal = !("kind" in value)
            ? value
            : value.kind === "local"
              ? value.local
              : undefined;
        const loop = entryLocal && entryLoops.get(entryLocal);
        const map = loop && representation(loop);
        if (map?.kind === "typed-map")
            return { kind: "map-entry", key: map.key, value: map.value };
        if (!("kind" in value))
            return unchecked.has(value)
                ? { kind: "dynamic" }
                : produced(value.type, producedLocals.get(value));
        // A view (`!`, `as`) has no run-time effect: it holds its value as
        // the value is held. A primitive the program asserts present
        // (`buf[i]!`) is held unboxed, checked when it is read.
        if (value.kind === "view") {
            const inner = representation(value.value);
            if (inner.kind !== "dynamic" || !ts.isNonNullExpression(value.node))
                return inner;
            const checked = representationOf(checker, value.type, bakedVideos);
            return unboxed(checked) ? checked : inner;
        }
        // A frame-graph context's graph is natively the context itself.
        if (
            value.kind === "property" &&
            value.name === FRAME_GRAPH_CONTEXT.graph
        ) {
            const object = representation(value.object);
            if (
                object.kind === "resource" &&
                object.resource === "frame-graph-context-handle"
            )
                return object;
        }
        // A native struct's primitive field is held as the struct holds it;
        // a native array's length is a number.
        if (
            value.kind === "property" &&
            ((value.name === "length" &&
                (representation(value.object).kind === "typed-array" ||
                    representation(value.object).kind === "typed-numbers")) ||
                (value.name === "size" &&
                    ["typed-map", "typed-set"].includes(
                        representation(value.object).kind,
                    )))
        )
            return { kind: "number" };
        // A field held dynamically is read as its type and stores say; a
        // tuple's element at a constant index is its field.
        if (value.kind === "property" || value.kind === "element") {
            const name =
                value.kind === "property"
                    ? value.name
                    : constantIndex(value.index)?.toString();
            const field =
                name === undefined
                    ? undefined
                    : nativeField(value.object, name);
            if (field?.kind === "held") return field.representation;
        }
        const checked = produced(
            value.type,
            value.kind === "local"
                ? producedLocals.get(value.local)
                : produces(value),
        );
        // A handle local given other engine objects, or a field given a
        // value held dynamic, is read as it is held. A number read whose
        // consumer takes undefined as NaN is held as a number, its
        // undefined NaN (`IrStorage.lenient`).
        return (unboxed(checked) &&
            mayBeUnchecked(value) &&
            !(checked.kind === "number" && lenient(value))) ||
            (checked.kind === "handle" &&
                ((value.kind === "local" && unchecked.has(value.local)) ||
                    (value.kind === "property" &&
                        uncheckedFields.has(value.name) &&
                        !["handle", "resource"].includes(
                            representation(value.object).kind,
                        ))))
            ? { kind: "dynamic" }
            : checked;
    };

    /**
     * Whether a function may return an unchecked undefined (`row =>
     * row.code?.startsWith("n")`, typed boolean): a return whose value
     * `mayBeUnchecked`. A function in the middle of its own question
     * (recursion) answers no for that call.
     */
    const resultUnchecked = new Map<IrFunction, boolean>();
    const returnsUnchecked = (fn: IrFunction): boolean => {
        const known = resultUnchecked.get(fn);
        if (known !== undefined) return known;
        resultUnchecked.set(fn, false);
        let found = false;
        walker(
            () => undefined,
            (statement) => {
                if (
                    !found &&
                    statement.kind === "return" &&
                    statement.value &&
                    mayBeUnchecked(statement.value)
                )
                    found = true;
            },
        ).block(fn.body);
        resultUnchecked.set(fn, found);
        return found;
    };

    /**
     * How the promise of an async function each `await` of its call reads
     * natively (`awaitedOnly`) holds its value: a native allocation it
     * returns, or a primitive no return may leave unchecked; undefined
     * where its promise holds a value.
     */
    const settled = (fn: IrFunction): IrRepresentation | undefined => {
        if (!awaitedOnly.has(fn)) return undefined;
        const type = checker.getAwaitedType(fn.returnType);
        if (!type) return undefined;
        const result = representationOf(checker, type, bakedVideos);
        return (
            nativeRepresentation(returns.get(fn), type) ??
            (unboxed(result) && !returnsUnchecked(fn) ? result : undefined)
        );
    };

    /**
     * Whether an expression may be the undefined of an unchecked read
     * whatever its checked type says: an element read past the end, an
     * optional chain that stops, an index signature's missing key, a
     * property its object lacks, a null or undefined constant, and what
     * passes them on (`??`'s and `||`'s right side, `&&`, a
     * conditional's arms, an assignment, a local holding one). Such a
     * value is never held unboxed.
     */
    const mayBeUnchecked = (value: IrExpression): boolean => {
        // What a part passes on: a value that may be unchecked, whatever its
        // type (`last && same(last)` returns an absent `last`), or one held
        // dynamic though its checked type is unboxed.
        const forced = (part: IrExpression): boolean =>
            mayBeUnchecked(part) ||
            (representation(part).kind === "dynamic" &&
                unboxed(representationOf(checker, part.type, bakedVideos)));
        switch (value.kind) {
            // A constant null or undefined (a declared field's first value)
            // holds no number, whatever the type it is given.
            case "constant":
                return value.value === null || value.value === undefined;
            // A native struct's field a key its type names is present, as is
            // a tuple's at a constant index and a map entry's key and value.
            case "element": {
                const object = representation(value.object).kind;
                if (object === "map-entry") return false;
                if (object !== "struct") return true;
                const index = constantIndex(value.index);
                return !(
                    stringLiteralValues(value.index.type) !== undefined ||
                    (index !== undefined &&
                        nativeField(value.object, String(index)) !== undefined)
                );
            }
            case "optional-chain":
                return true;
            // An object may lack a property its type names (`{} as T`, a
            // partial record): the read is undefined until the analysis
            // proves the field present.
            case "property": {
                // A native struct's primitive field is always present.
                const field = nativeField(value.object, value.name);
                if (field) return field.kind === "value";
                // A string's or an array's length is always a number.
                const object = representation(value.object).kind;
                return !(
                    (value.name === "length" &&
                        (object === "string" ||
                            object === "array" ||
                            object === "typed-array" ||
                            object === "typed-numbers")) ||
                    (value.name === "size" &&
                        (object === "typed-map" || object === "typed-set"))
                );
            }
            case "call":
                return (
                    value.optional ||
                    (value.callee.kind === "function" &&
                        returnsUnchecked(value.callee.function))
                );
            case "local":
                return unchecked.has(value.local);
            // `a && b` gives an absent `a`. `a ?? b` and `a || b` give `b`
            // in its place: the checker types the result as `a`'s type
            // where it deems `a` never absent, which an unchecked read of
            // `a` may be, and `b` may be of a kind that type omits.
            case "logical":
                return value.operator === "&&"
                    ? forced(value.left) || forced(value.right)
                    : forced(value.right) ||
                          representationOf(
                              checker,
                              value.right.type,
                              bakedVideos,
                          ).kind !==
                              representationOf(checker, value.type, bakedVideos)
                                  .kind;
            case "conditional":
                return forced(value.then) || forced(value.otherwise);
            case "assign":
                return value.operator === undefined && forced(value.value);
            case "sequence": {
                const last = value.expressions.at(-1);
                return last !== undefined && forced(last);
            }
            default:
                return false;
        }
    };

    /** Whether `value` holds an engine object other than the handle `into` holds. */
    const otherEngineObject = (
        into: IrRepresentation,
        value: IrExpression,
    ): boolean => {
        const from = representation(value);
        return (
            into.kind === "handle" &&
            (from.kind === "resource" ||
                (from.kind === "handle" && from.handle !== into.handle))
        );
    };

    /** A property or element read of a number whose consumer takes undefined as NaN. */
    function lenient(value: IrExpression): boolean {
        return (
            (value.kind === "element" || value.kind === "property") &&
            numericOperands.has(value) &&
            representationOf(checker, value.type, bakedVideos).kind === "number"
        );
    }

    // The locals an unchecked value may be stored in, to a fixed point.
    const unchecked = new Set<IrLocal>();
    const stores: [IrLocal, IrExpression][] = [];
    // The object literals' fields a value may be stored in, by name: one
    // whose type names an engine object, given a value held dynamic (a
    // proxy), is read dynamic wherever a property of its name is.
    const uncheckedFields = new Set<string>();
    const fieldStores: [string, IrExpression][] = [];
    // The locals a compound store or an update writes besides.
    const rewritten = new Set<IrLocal>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "object")
                    expression.layout.fields.forEach((field, index) =>
                        fieldStores.push([
                            field.name,
                            expression.fields[index]!,
                        ]),
                    );
                if (
                    (expression.kind === "assign" ||
                        expression.kind === "update") &&
                    (expression.target.kind === "local" ||
                        expression.target.kind === "static")
                ) {
                    if (
                        expression.kind === "assign" &&
                        expression.operator === undefined
                    )
                        stores.push([
                            expression.target.local,
                            expression.value,
                        ]);
                    else rewritten.add(expression.target.local);
                }
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    stores.push([statement.local, statement.initializer]);
            },
        );
    // Decided once before the native allocations, which read it, and
    // again after, where a native struct's field read is no unchecked one.
    const decideUnchecked = (): void => {
        unchecked.clear();
        uncheckedFields.clear();
        resultUnchecked.clear();
        for (let changed = true; changed;) {
            changed = false;
            for (const [local, value] of stores) {
                if (unchecked.has(local)) continue;
                const held = produced(local.type, producedLocals.get(local));
                // An unboxed local holds an unchecked value dynamic; any other but
                // an engine handle (a Value either way) passes its absence on
                // (`last && same(last)` with `last = data[data.length - 1]`).
                // A handle local given another engine object, which a cast
                // (`node as unknown as Mesh`) does not convert, or a plain
                // object a cast names one (`{ ... } as unknown as
                // HTMLCanvasElement`, a proxy), holds it dynamic.
                if (
                    unboxed(held)
                        ? representation(value).kind === "dynamic" &&
                          unboxed(
                              representationOf(
                                  checker,
                                  value.type,
                                  bakedVideos,
                              ),
                          )
                        : held.kind === "handle"
                          ? otherEngineObject(representation(local), value) ||
                            ["object", "object-members", "array"].includes(
                                unview(value).kind,
                            )
                          : // A primitive that may be undefined holds an
                            // unchecked undefined as none.
                            !(
                                held.kind === "optional" &&
                                held.absent === "undefined" &&
                                unboxed(held.value)
                            ) && mayBeUnchecked(value)
                ) {
                    unchecked.add(local);
                    changed = true;
                }
            }
            for (const [name, value] of fieldStores)
                if (
                    !uncheckedFields.has(name) &&
                    representationOf(checker, value.type, bakedVideos).kind ===
                        "handle" &&
                    representation(value).kind === "dynamic"
                ) {
                    uncheckedFields.add(name);
                    changed = true;
                }
        }
    };
    decideUnchecked();
    // The library class whose construction is every value a variable
    // holds, absence aside (`var observer = null; ... observer = new
    // MutationObserver(check)`): a method called on it is that class's
    // wherever it is read. A parameter, a loop's or a destructured local,
    // or one a compound store writes, holds values no store here shows.
    const constructed = new Map<IrLocal, string | false>();
    for (const [local, value] of stores) {
        const read = unview(value);
        if (
            read.kind === "constant" &&
            (read.value === null || read.value === undefined)
        )
            continue;
        const known = constructed.get(local);
        constructed.set(
            local,
            read.kind === "new-intrinsic" &&
                (known === undefined || known === read.name)
                ? read.name
                : false,
        );
    }
    const libraryClass = (value: IrExpression): string | undefined => {
        const read = unview(value);
        const local = read.kind === "local" ? read.local : undefined;
        if (!local || rewritten.has(local)) return undefined;
        const declaration = local.declaration;
        const statement = ts.isVariableDeclaration(declaration)
            ? declaration.parent.parent
            : undefined;
        if (
            !statement ||
            ts.isForOfStatement(statement) ||
            ts.isForInStatement(statement)
        )
            return undefined;
        return constructed.get(local) || undefined;
    };
    /**
     * The allocations native code holds (plan step 4): object literals of
     * a layout never reshaped, as structs, one per key list, and arrays, as
     * typed arrays, one per group of sites some place holds together. A
     * group is native where every place holding it holds only it (or no
     * value), every use of it is one native code spells (a field or an
     * element read or store, a length, a push or a pop, an iteration, a
     * direct call's argument or result, a comparison, a test), every value
     * stored into such a place is one too, and an array's elements are all
     * numbers or all one native struct. Anything else keeps its dynamic
     * object.
     */
    function nativeAllocations(): NativeGroups {
        type Native = NativeAllocation;
        // The classes whose instances may be native structs: no base, no
        // subclass, no library base, no private or computed member, never
        // read as a value (`instanceof`, `const K = C`), and no arrow
        // function of theirs reading `this` (its closure holds it). Their
        // accessors are called directly, dynamically held as every
        // accessor's value is.
        const subclassed = new Set(
            program.classes.flatMap((cls) => (cls.base ? [cls.base] : [])),
        );
        const unfit = new Set<IrClass>();
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                if (value.kind === "class") unfit.add(value.class);
                if (
                    value.kind === "this" &&
                    !fn.owner &&
                    ts.isArrowFunction(fn.declaration)
                )
                    for (
                        let at: ts.Node | undefined = fn.declaration;
                        at;
                        at = at.parent
                    )
                        if (ts.isClassLike(at)) {
                            const cls = program.classes.find(
                                (each) => each.declaration === at,
                            );
                            if (cls) unfit.add(cls);
                            break;
                        }
            });
        const nativeClasses = new Set(
            program.classes.filter(
                (cls) =>
                    !cls.base &&
                    cls.libraryBase === undefined &&
                    !subclassed.has(cls) &&
                    cls.privates.length === 0 &&
                    cls.keyedMethods.length === 0 &&
                    !unfit.has(cls),
            ),
        );
        // A callback native code calls directly is called as its array is,
        // where the call creates it: a function read through its binding
        // is a value besides, called dynamically.
        const callbacks = new Set<IrFunction>();
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                const callback =
                    value.kind === "call" ? directCallback(value) : undefined;
                if (
                    callback &&
                    value.kind === "call" &&
                    value.arguments.some(
                        (argument) =>
                            unview(argument.value).kind === "closure" &&
                            calledFunction(argument.value) === callback,
                    )
                )
                    callbacks.add(callback);
            });
        // A closure a local holds that every read of it calls directly
        // (`localClosure`) is called as its calls are.
        const calleeReads = new Set<IrExpression>();
        const closureReads = new Map<IrLocal, number>();
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                if (
                    value.kind === "call" &&
                    value.callee.kind === "value" &&
                    localClosure(value.callee.value, fn)
                )
                    calleeReads.add(unview(value.callee.value));
                if (value.kind === "local")
                    closureReads.set(
                        value.local,
                        (closureReads.get(value.local) ?? 0) + 1,
                    );
            });
        const calledLocals = new Set<IrLocal>();
        for (const read of calleeReads)
            if (read.kind === "local") calledLocals.add(read.local);
        for (const read of calleeReads)
            if (
                read.kind === "local" &&
                closureReads.get(read.local) !==
                    [...calleeReads].filter(
                        (each) =>
                            each.kind === "local" && each.local === read.local,
                    ).length
            )
                calledLocals.delete(read.local);
        for (const local of calledLocals) {
            const closure = unview(localInitializer(local)!);
            if (closure.kind === "closure") callbacks.add(closure.function);
        }
        const directLocal = (value: IrExpression & { kind: "call" }) =>
            value.callee.kind === "value" &&
            unview(value.callee.value).kind === "local" &&
            calledLocals.has(
                (unview(value.callee.value) as IrExpression & { kind: "local" })
                    .local,
            );
        const readsThis = (fn: IrFunction): boolean => {
            let found = false;
            walkFunction(fn, (value) => {
                if (value.kind === "this") found = true;
            });
            return found;
        };
        // Closures held natively, as their cells, called directly: a
        // function a closure creates that native code calls as no lambda,
        // reading no `this`, neither async nor a generator.
        const closureCandidates = new Set<IrFunction>();
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                if (value.kind !== "closure" || callbacks.has(value.function))
                    return;
                const created = value.function;
                if (
                    !created.async &&
                    !created.generator &&
                    created.parameters.every((parameter) => !parameter.rest) &&
                    !readsThis(created)
                )
                    closureCandidates.add(created);
            });
        const isCandidate = (value: Allocation): value is Native =>
            (isLayout(value) &&
                ((value.kind === "literal" && !reshaped.has(value)) ||
                    (value.kind === "class" &&
                        value.class !== undefined &&
                        nativeClasses.has(value.class)))) ||
            isArraySite(value) ||
            isMapSite(value) ||
            isSetSite(value) ||
            isDictionarySite(value) ||
            isTypedSite(value) ||
            (isFunction(value) && closureCandidates.has(value));
        /** `isCandidate` as a plain test, narrowing nothing. */
        const candidate = (value: Allocation): boolean => isCandidate(value);
        // Why a closure the program makes, a class or a layout is no
        // candidate (`IrStorage.report`).
        const closureIneligibility = (fn: IrFunction): string | undefined =>
            callbacks.has(fn) || closureCandidates.has(fn)
                ? undefined
                : fn.async
                  ? "an async closure"
                  : fn.generator
                    ? "a generator closure"
                    : fn.parameters.some((parameter) => parameter.rest)
                      ? "a closure with a rest parameter"
                      : "a closure reading this";
        const classIneligibility = (cls: IrClass): string =>
            cls.base
                ? "a subclass"
                : cls.libraryBase !== undefined
                  ? `extending ${cls.libraryBase}`
                  : subclassed.has(cls)
                    ? "subclassed"
                    : cls.privates.length > 0
                      ? "with private members"
                      : cls.keyedMethods.length > 0
                        ? "with computed members"
                        : "read as a value or as an arrow function's this";
        const layoutIneligibility = (layout: IrLayout): string =>
            layout.class
                ? classIneligibility(layout.class)
                : `a literal reshaped after it is made: ${reshaped.get(layout)}`;
        // Why each allocation storage holds dynamically is (`IrStorage.report`).
        const dynamic = new Map<Allocation, string>();
        /**
         * What a place may hold together: one class's instances, literals
         * (one struct of all their fields, each absent where a literal
         * lacks it), or arrays.
         */
        const nativeKind = (native: Native): string =>
            isLayout(native)
                ? native.kind === "class"
                    ? `class:${native.id}`
                    : "literal"
                : isMapSite(native)
                  ? "map"
                  : isSetSite(native)
                    ? "set"
                    : isDictionarySite(native)
                      ? "dictionary"
                      : isTypedSite(native)
                        ? `typed:${native.type}`
                        : isFunction(native)
                          ? `closure:${program.functions.indexOf(native)}`
                          : "array";
        const keys = (layout: IrLayout) =>
            layout.fields.map((field) => field.name).join("\0");
        /** The fields of layouts held together, in their first layout's order. */
        const fieldNames = (layouts: readonly IrLayout[]): string[] => [
            ...new Set(
                [...layouts]
                    .sort((left, right) => left.id - right.id)
                    .flatMap(fieldsOf),
            ),
        ];
        /** Whether some of the layouts held together lack field `name` when made. */
        const lacked = (layouts: readonly IrLayout[], name: string): boolean =>
            layouts.some(
                (layout) => !layout.fields.some((each) => each.name === name),
            );
        // Union-find over the candidates: the allocations a place holds
        // together are one struct, one array, one map or one typed array.
        const escaped = new Set<Native>();
        // Why each escaped group escaped, by its root (`IrStorage.report`).
        const reasons = new Map<Native, string>();
        const parent = new Map<Native, Native>();
        const find = (value: Native): Native => {
            let root = value;
            while (parent.has(root) && parent.get(root) !== root)
                root = parent.get(root)!;
            parent.set(value, root);
            return root;
        };
        const union = (left: Native, right: Native): void => {
            const a = find(left);
            const b = find(right);
            if (a === b) return;
            parent.set(a, b);
            // A group uniting an escaped one escapes.
            if (escaped.has(a) && !escaped.has(b)) {
                escaped.add(b);
                reasons.set(b, reasons.get(a)!);
            }
        };
        const escape = (value: Allocation, reason: string): void => {
            if (!isCandidate(value)) return;
            const root = find(value);
            if (escaped.has(root)) return;
            escaped.add(root);
            reasons.set(root, reason);
        };
        const escapeAll = (values: Iterable<Allocation>, reason: string) => {
            for (const value of values) escape(value, reason);
        };
        const holds = (value: object): readonly Allocation[] => [
            ...(nodes.get(value)?.values ?? []),
        ];
        // The places, and what each holds together. A value only a test
        // reads (`if (mt && mt.indices)`) holds nothing together.
        const untested = <Key>(places: Map<Key, FlowNode>): FlowNode[] =>
            [...places]
                .filter(([key]) => !tested.has(key as object))
                .map(([, place]) => place);
        const places: FlowNode[] = [
            ...untested(nodes),
            ...fields.values(),
            ...untested(returns),
            ...receivers.values(),
            ...[...sites.values()].map((site) => site.element),
            ...[...mapSites.values()].map((site) => site.element),
            ...[...dictionarySites.values()].map((site) => site.element),
        ];
        const mixed: FlowNode[] = [];
        for (const place of places) {
            const values = [...place.values];
            const natives = values.filter(isCandidate);
            if (natives.length === 0) continue;
            const kinds = new Set(natives.map(nativeKind));
            if (natives.length !== values.length || kinds.size > 1)
                mixed.push(place);
            else natives.forEach((each) => union(each, natives[0]!));
        }
        for (const place of mixed)
            escapeAll(place.values, "held with values of another kind");
        // An array spread into another (a literal's elements, `push(...xs)`)
        // holds the same kind of elements: one group; spread from an array
        // the analysis does not follow, the other is dynamic. A native set
        // spread into an array is native while it is (`spreadSets`).
        const spreadSets: [ArraySite, SetSite][] = [];
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                const into =
                    value.kind === "array"
                        ? [sites.get(value.node)]
                        : value.kind === "call" &&
                            value.callee.kind === "intrinsic" &&
                            (value.callee.name === "Array.prototype.push" ||
                                value.callee.name ===
                                    "Array.prototype.splice") &&
                            value.callee.receiver
                          ? holds(value.callee.receiver)
                          : [];
                const spreads = (
                    value.kind === "array"
                        ? value.elements
                        : value.kind === "call"
                          ? value.arguments
                          : []
                ).filter((each) => each.spread);
                for (const spread of spreads) {
                    const sources = holds(spread.value);
                    const sets = sources.filter(isSetSite);
                    for (const target of into) {
                        if (!target || !isArraySite(target)) continue;
                        if (
                            sets.length > 0 &&
                            sets.length === sources.length &&
                            sets.every(isCandidate)
                        )
                            for (const set of sets)
                                spreadSets.push([target, set]);
                        else if (
                            sources.length === 0 ||
                            !sources.every(
                                (source) =>
                                    isArraySite(source) && isCandidate(source),
                            )
                        )
                            escape(
                                target,
                                `given a spread of an array held dynamically at ${site(spread.value.node)}`,
                            );
                        else
                            for (const source of sources)
                                if (isArraySite(source)) union(source, target);
                    }
                }
            });
        // A struct's field is one place across the layouts it unites: what
        // their slots hold is one group too, to a fixed point.
        for (let united = true; united;) {
            united = false;
            const layoutsOf = new Map<Native, IrLayout[]>();
            for (const layout of program.layouts)
                if (isCandidate(layout)) {
                    const root = find(layout);
                    layoutsOf.set(root, [
                        ...(layoutsOf.get(root) ?? []),
                        layout,
                    ]);
                }
            for (const layouts of layoutsOf.values())
                for (const name of fieldNames(layouts)) {
                    const values = layouts.flatMap((layout) => [
                        ...(fields.get(`${layout.id}.${name}`)?.values ?? []),
                    ]);
                    const natives = values.filter(isCandidate);
                    if (natives.length === 0) continue;
                    const kinds = new Set(natives.map(nativeKind));
                    if (natives.length !== values.length || kinds.size > 1) {
                        escapeAll(
                            values,
                            `field ${name} holds values of several kinds`,
                        );
                        continue;
                    }
                    // A native value a literal's absent field would hold.
                    if (lacked(layouts, name)) {
                        escapeAll(
                            values,
                            `field ${name}, which some literals of its struct lack`,
                        );
                        continue;
                    }
                    for (const native of natives)
                        if (find(native) !== find(natives[0]!)) {
                            union(native, natives[0]!);
                            united = true;
                        }
                }
        }
        // A place that may hold both null and undefined: a native reference
        // has one absent value.
        // A map's keys are all strings or all numbers, as every key its
        // methods take is.
        const keyKinds = new Map<Native, Set<string>>();
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                const map = value.kind === "call" && mapMethodCall(value);
                const key = value.kind === "call" && value.arguments[0];
                if (!map || !key || !NATIVE_MAP_METHODS.has(map.name)) return;
                for (const held of holds(map.receiver))
                    if (isMapSite(held)) {
                        const kinds = keyKinds.get(find(held)) ?? new Set();
                        // A key held dynamically is the kind its type
                        // names, checked where the map takes it.
                        const keyHeld = key.spread
                            ? undefined
                            : representation(key.value);
                        kinds.add(
                            !keyHeld
                                ? "dynamic"
                                : keyHeld.kind === "dynamic"
                                  ? representationOf(
                                        checker,
                                        key.value.type,
                                        bakedVideos,
                                    ).kind
                                  : keyHeld.kind,
                        );
                        keyKinds.set(find(held), kinds);
                    }
            });
        for (const map of mapSites.values()) {
            const kinds = keyKinds.get(find(map));
            const [kind] = kinds ?? [];
            if (
                !kinds ||
                kinds.size !== 1 ||
                (kind !== "string" && kind !== "number")
            )
                escape(map, "its keys are not all strings or all numbers");
        }
        // A set's members are all strings or all numbers, the kind its
        // type names, each taken as that kind.
        for (const set of setSites.values()) {
            const kinds = keyKinds.get(find(set)) ?? new Set();
            const member = setMemberType(
                checker,
                checker.getTypeAtLocation(set.node),
            );
            kinds.add(
                member
                    ? representationOf(checker, member, bakedVideos).kind
                    : "dynamic",
            );
            keyKinds.set(find(set), kinds);
        }
        for (const set of setSites.values()) {
            const kinds = keyKinds.get(find(set))!;
            const [kind] = kinds;
            if (kinds.size !== 1 || (kind !== "string" && kind !== "number"))
                escape(set, "its members are not all strings or all numbers");
        }
        // The absent values a group's places admit; each place holds none as
        // its type admits it (`placeRepresentation`), a struct's reference to
        // none being the group's one absent value (`absents`).
        const absentKinds = new Map<Allocation, Set<string>>();
        const typedPlaces: [ts.Type, FlowNode][] = [
            ...[...nodes]
                .filter(([key]) => "type" in key)
                .map(([key, place]): [ts.Type, FlowNode] => [
                    (key as { readonly type: ts.Type }).type,
                    place,
                ]),
            ...program.layouts.flatMap((layout) =>
                layout.fields.flatMap((each): [ts.Type, FlowNode][] => {
                    const place = fields.get(`${layout.id}.${each.name}`);
                    return place ? [[each.type, place]] : [];
                }),
            ),
        ];
        for (const [type, place] of typedPlaces) {
            const absent = absentOf(type);
            if (absent === "none") continue;
            for (const value of place.values)
                if (isCandidate(value)) {
                    const root = find(value);
                    const kinds = absentKinds.get(root) ?? new Set();
                    kinds.add(absent);
                    absentKinds.set(root, kinds);
                }
        }
        // Places a dynamic caller writes: the parameters and results of
        // functions called through a value (closures, methods), a Map's values.
        const dynamicFunctions = new Map<IrFunction, string>();
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                // A static method's closure no read takes (`awaitedOnly`)
                // is no value.
                if (
                    value.kind === "closure" &&
                    !callbacks.has(value.function) &&
                    !closureCandidates.has(value.function) &&
                    !awaitedOnly.has(value.function)
                ) {
                    const why = closureIneligibility(value.function)!;
                    dynamicFunctions.set(value.function, why);
                    dynamic.set(value.function, why);
                }
            });
        // A native class's methods and constructor are called directly, while
        // its instances stay native (`classMembers`).
        const classMembers = (cls: IrClass): IrFunction[] => [
            ...cls.methods.values(),
            ...[...cls.accessors.values()].flatMap((accessor) =>
                [accessor.get, accessor.set].filter(
                    (fn): fn is IrFunction => fn !== undefined,
                ),
            ),
            ...(cls.construct ? [cls.construct] : []),
        ];
        for (const cls of program.classes) {
            if (nativeClasses.has(cls)) continue;
            const why = `a member of class ${cls.name}, ${classIneligibility(cls)}`;
            const members = [
                ...cls.methods.values(),
                ...[
                    ...cls.accessors.values(),
                    ...cls.privates.flatMap((name) =>
                        name.member.kind === "accessor" ? [name.member] : [],
                    ),
                ].flatMap((accessor) =>
                    [accessor.get, accessor.set].filter(
                        (each): each is IrFunction => each !== undefined,
                    ),
                ),
                ...cls.privates.flatMap((name) =>
                    name.member.kind === "method" ? [name.member.function] : [],
                ),
                ...cls.keyedMethods.map((keyed) => keyed.function),
                ...(cls.construct ? [cls.construct] : []),
            ];
            for (const member of members) dynamicFunctions.set(member, why);
        }
        /**
         * What a function called dynamically takes and returns is dynamic;
         * `why` it is called so.
         */
        const calledDynamically = (fn: IrFunction, why: string): void => {
            const reason = `taken or returned by ${fn.name || "a function"} (${site(fn.declaration)}), called dynamically: ${why}`;
            for (const parameter of fn.parameters)
                escapeAll(holds(parameter.local), reason);
            escapeAll(returns.get(fn)?.values ?? [], reason);
        };
        for (const [fn, why] of dynamicFunctions) calledDynamically(fn, why);
        // What an async function returns settles a promise value, unless
        // each `await` of its call reads it natively (`awaitedOnly`).
        for (const fn of program.functions)
            if (fn.async && !awaitedOnly.has(fn))
                escapeAll(
                    returns.get(fn)?.values ?? [],
                    `returned by ${fn.name || "an async function"} (${site(fn.declaration)}), whose promise is held as a value`,
                );
        // An engine operation takes a typed array of its parameter's
        // elements (`EngineArgument` "typed-array", "pixels") as it is.
        const engineTypedArguments = (
            call: IrExpression & { kind: "call" },
        ): void => {
            const name = engineCallName(call);
            const operation =
                name === undefined ? undefined : engineOperation(name);
            if (!operation) return;
            // An absorbed parameter (the engine reach spells it) takes the
            // typed array its pinned signature names (an optional one too),
            // given one that is present.
            const signature = ts.isCallExpression(call.node)
                ? checker.getResolvedSignature(call.node)
                : undefined;
            const absent = (type: ts.Type) =>
                (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !==
                0;
            const signed = (
                index: number,
                argument: IrExpression,
            ): string | undefined => {
                const symbol = signature?.parameters[index];
                const type =
                    symbol &&
                    checker.getTypeOfSymbolAtLocation(symbol, call.node);
                const named = type
                    ? unionMembers(type).filter((member) => !absent(member))
                    : [];
                return named.length === 1 &&
                    !unionMembers(argument.type).some(absent)
                    ? typedArrayElement(named[0]!.getSymbol()?.getName() ?? "")
                    : undefined;
            };
            call.arguments.forEach((argument, index) => {
                const parameter = operation.parameters[index];
                const element =
                    parameter?.kind === "typed-array"
                        ? TYPED_ARRAY_ELEMENTS[parameter.element].cpp
                        : parameter?.kind === "pixels"
                          ? "std::uint8_t"
                          : parameter?.kind === "absorbed"
                            ? signed(index, argument.value)
                            : undefined;
                if (element && !argument.spread)
                    use(
                        argument.value,
                        (native) =>
                            isTypedSite(native) && native.type === element,
                    );
            });
        };
        // The DataViews the program makes (`new DataView(buffer, offset,
        // length)`) of an ArrayBuffer or of a typed array's buffer, at number
        // offsets: native ones read their bytes through getters alone, so
        // no ArrayBuffer object is asked of a native typed array.
        // An ArrayBuffer, not a SharedArrayBuffer.
        const arrayBuffer = (value: IrExpression): boolean =>
            unionMembers(value.type).every(
                (member) => member.getSymbol()?.getName() === "ArrayBuffer",
            );
        const viewedBuffers = new Set<IrExpression>();
        const dataViews: [TypedSite, IrExpression | undefined][] = [];
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                if (value.kind !== "new-intrinsic" || value.name !== DATA_VIEW)
                    return;
                const site = typedSites.get(value.node);
                if (!site) return;
                const [buffer, ...rest] = value.arguments;
                const read =
                    buffer && !buffer.spread ? unview(buffer.value) : undefined;
                const owner =
                    read?.kind === "property" &&
                    read.name === "buffer" &&
                    !read.optional &&
                    typedArrayElement(
                        read.object.type.getSymbol()?.getName() ?? "",
                    )
                        ? read
                        : undefined;
                if (owner) viewedBuffers.add(owner);
                const supported =
                    buffer !== undefined &&
                    (owner !== undefined ||
                        (!buffer.spread && arrayBuffer(buffer.value))) &&
                    rest.length <= 2 &&
                    rest.every(
                        (argument) =>
                            !argument.spread &&
                            representationOf(
                                checker,
                                argument.value.type,
                                bakedVideos,
                            ).kind === "number",
                    );
                if (supported) dataViews.push([site, owner?.object]);
                else
                    escape(
                        site,
                        "a DataView of a source native code does not view",
                    );
            });
        // The typed arrays copied one into the other (`target.set(source)`):
        // native together, or dynamic together.
        const typedCopies: [IrExpression, IrExpression][] = [];
        // The uses native code spells, by the expression used.
        const uses = new Map<IrExpression, (value: Native) => boolean>();
        const use = (
            value: IrExpression | undefined,
            allowed: (native: Native) => boolean = () => true,
        ): void => {
            if (value) uses.set(value, allowed);
        };
        const hasField = (name: string) => (native: Native) =>
            isDictionarySite(native) ||
            (isLayout(native)
                ? native.class
                    ? native.fields.some((each) => each.name === name) ||
                      native.class.accessors.has(name)
                    : // A literal's struct has every field of the literals
                      // held with it.
                      program.layouts.some(
                          (layout) =>
                              isCandidate(layout) &&
                              find(layout) === find(native) &&
                              fieldsOf(layout).includes(name),
                      )
                : isMapSite(native) || isSetSite(native)
                  ? name === "size"
                  : isTypedSite(native)
                    ? (native.type !== DATA_VIEW && name === "length") ||
                      name === "byteLength" ||
                      name === "byteOffset"
                    : name === "length");
        // A literal whose group's literals all hold the same fields from the
        // start: a spread or `Object.values` reads each.
        const fixedFields = (native: Native): boolean =>
            isLayout(native) &&
            native.kind === "literal" &&
            program.layouts
                .filter(
                    (layout) =>
                        isCandidate(layout) && find(layout) === find(native),
                )
                .every(
                    (layout) =>
                        lacking(layout).length === 0 &&
                        keys(layout) === keys(native),
                );
        // A literal of a group some of whose literals lack a field, where
        // every store of such a field is seen and gives no undefined: its
        // none stands for not set, which a spread into `into` skips; a
        // field of `into` it may so leave unset is one a member of `into`
        // sets, or one its type admits undefined in.
        const unsetSkipped = (
            native: Native,
            into: IrExpression & { kind: "object-members" },
        ): boolean => {
            if (!isLayout(native) || native.kind !== "literal") return false;
            const group = program.layouts.filter(
                (layout) =>
                    isCandidate(layout) && find(layout) === find(native),
            );
            const members = new Set(
                into.members.flatMap((member) =>
                    member.kind === "field"
                        ? [into.layout.fields[member.field]!.name]
                        : [],
                ),
            );
            return fieldNames(group)
                .filter((name) => lacked(group, name))
                .every((name) => {
                    const target = into.layout.fields.find(
                        (each) => each.name === name,
                    );
                    const readsUndefined =
                        members.has(name) ||
                        (target !== undefined &&
                            ["undefined", "both"].includes(
                                absentOf(target.type),
                            ));
                    return (
                        readsUndefined &&
                        group.every((layout) => {
                            const slot = fields.get(`${layout.id}.${name}`);
                            return (
                                slot ? (slotStores.get(slot) ?? []) : []
                            ).every(
                                (store) =>
                                    store !== undefined &&
                                    (store.type.flags &
                                        (ts.TypeFlags.Any |
                                            ts.TypeFlags.Unknown)) ===
                                        0 &&
                                    absentOf(store.type) !== "undefined" &&
                                    absentOf(store.type) !== "both",
                            );
                        })
                    );
                });
        };
        // A dictionary at a key its type says is a string.
        const dictionary = (key: IrExpression) => (native: Native) =>
            isDictionarySite(native) &&
            representationOf(checker, key.type, bakedVideos).kind === "string";
        // The C++ elements of a typed array whose `method` an intrinsic
        // callee calls on it.
        const typedMethod = (
            callee: IrCallee,
            method: string,
        ): string | undefined =>
            callee.kind === "intrinsic" &&
            callee.receiver &&
            callee.name.endsWith(`.prototype.${method}`)
                ? typedArrayElement(
                      callee.name.slice(0, -`.prototype.${method}`.length),
                  )
                : undefined;
        // An array's or a typed array's elements, read and stored by index.
        const indexed = (native: Native) =>
            isArraySite(native) || isTypedSite(native);
        // A literal whose keys are all array indices (`{ [Block.STONE]: ... }`),
        // read at a computed number: a record of native values by index.
        const indexedRecords = new Set<IrLayout>();
        // The arrays a use reads or writes other than at a constant index
        // (an array method, a loop over it, a computed index, a length
        // set), which are no tuples; the ones whose length a use reads.
        const notTuples = new Set<ArraySite>();
        const lengthReads = new Set<ArraySite>();
        const breakTuple = (value: IrExpression | undefined): void => {
            for (const held of value ? holds(value) : [])
                if (isArraySite(held)) notTuples.add(held);
        };
        // A struct at a key its type names its fields of.
        const keyed = (key: IrExpression) => (native: Native) =>
            isLayout(native) && keyedFields(key, native) !== undefined;
        const record = (native: Native): native is IrLayout =>
            isLayout(native) &&
            native.kind === "literal" &&
            native.fields.length > 0 &&
            native.fields.every((each) =>
                /^(?:0|[1-9]\d{0,8})$/.test(each.name),
            );
        const array = (native: Native) => isArraySite(native);
        // A function taking each argument as given (a default where absent).
        const plain = (fn: IrFunction): boolean =>
            fn.parameters.every((parameter) => !parameter.rest);
        // A method of a native class, called on its instance; or a field
        // of it holding functions that read no `this`, called as values.
        const nativeMethod = (name: string) => (native: Native) =>
            isLayout(native) &&
            native.kind === "class" &&
            native.class !== undefined &&
            (native.class.methods.has(name) ||
                (native.fields.some((each) => each.name === name) &&
                    [
                        ...(fields.get(`${native.id}.${name}`)?.values ?? []),
                    ].every((held) => isFunction(held) && !readsThis(held))));
        const direct = (value: IrExpression & { kind: "call" }) => {
            if (value.optional) return false;
            const callee = value.callee;
            const fn =
                callee.kind === "function" && !callee.receiver
                    ? callee.function
                    : directLocal(value) && callee.kind === "value"
                      ? (calledFunction(callee.value) ?? undefined)
                      : undefined;
            return fn !== undefined && !dynamicFunctions.has(fn) && plain(fn);
        };
        for (const fn of program.functions)
            walkFunction(
                fn,
                (value) => {
                    switch (value.kind) {
                        case "property":
                            // A typed array's buffer a native DataView views.
                            if (
                                value.name === "buffer" &&
                                viewedBuffers.has(value)
                            )
                                use(
                                    value.object,
                                    (native) =>
                                        isTypedSite(native) &&
                                        native.type !== DATA_VIEW,
                                );
                            else use(value.object, hasField(value.name));
                            if (value.name === "length")
                                for (const held of holds(value.object))
                                    if (isArraySite(held))
                                        lengthReads.add(held);
                            return;
                        case "element": {
                            if (constantIndex(value.index) === undefined)
                                breakTuple(value.object);
                            const numbered =
                                representation(value.index).kind === "number";
                            use(
                                value.object,
                                (native) =>
                                    indexed(native) ||
                                    (numbered && record(native)) ||
                                    keyed(value.index)(native) ||
                                    dictionary(value.index)(native),
                            );
                            if (numbered)
                                for (const held of holds(value.object))
                                    if (isCandidate(held) && record(held))
                                        indexedRecords.add(held);
                            return;
                        }
                        case "assign": {
                            const target = value.target;
                            // A field stored; a native array's length set.
                            if (target.kind === "property")
                                use(
                                    target.object,
                                    (native) =>
                                        ((isLayout(native) ||
                                            isDictionarySite(native)) &&
                                            hasField(target.name)(native)) ||
                                        (target.name === "length" &&
                                            isArraySite(native)),
                                );
                            else if (target.kind === "element")
                                use(
                                    target.object,
                                    (native) =>
                                        indexed(native) ||
                                        keyed(target.index)(native) ||
                                        dictionary(target.index)(native),
                                );
                            if (
                                (target.kind === "element" &&
                                    constantIndex(target.index) ===
                                        undefined) ||
                                (target.kind === "property" &&
                                    target.name === "length")
                            )
                                breakTuple(target.object);
                            // A store into an object the analysis does not
                            // follow (an engine object's property) is dynamic.
                            const into =
                                target.kind === "property" ||
                                target.kind === "element"
                                    ? holds(target.object)
                                    : [];
                            if (
                                storesValue(value) &&
                                (target.kind === "local" ||
                                    target.kind === "static" ||
                                    (target.kind === "property" &&
                                        into.length > 0 &&
                                        into.every(
                                            (each) =>
                                                isLayout(each) ||
                                                isDictionarySite(each),
                                        )) ||
                                    (target.kind === "element" &&
                                        into.length > 0 &&
                                        into.every(
                                            (each) =>
                                                isArraySite(each) ||
                                                isTypedSite(each) ||
                                                isDictionarySite(each) ||
                                                (isLayout(each) &&
                                                    keyedFields(
                                                        target.index,
                                                        each,
                                                    ) !== undefined),
                                        )))
                            )
                                use(value.value);
                            return;
                        }
                        case "update": {
                            const target = value.target;
                            if (target.kind === "property")
                                use(
                                    target.object,
                                    (native) =>
                                        isLayout(native) &&
                                        hasField(target.name)(native),
                                );
                            else if (target.kind === "element") {
                                use(target.object, indexed);
                                if (constantIndex(target.index) === undefined)
                                    breakTuple(target.object);
                            }
                            return;
                        }
                        case "call":
                            if (direct(value))
                                value.arguments.forEach((argument) => {
                                    if (!argument.spread) use(argument.value);
                                });
                            else if (
                                value.callee.kind === "value" &&
                                !value.optional &&
                                value.arguments.every(
                                    (argument) => !argument.spread,
                                )
                            ) {
                                // A native closure is called directly with
                                // what it takes.
                                use(value.callee.value, isFunction);
                                if (holds(value.callee.value).length > 0)
                                    value.arguments.forEach((argument) =>
                                        use(argument.value),
                                    );
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                nativeArrayMethod(value.callee.name) &&
                                (NATIVE_ARRAY_METHODS.get(value.callee.name) ===
                                    undefined ||
                                    directCallback(value))
                            ) {
                                use(value.callee.receiver, array);
                                breakTuple(value.callee.receiver);
                                // What a dynamic array takes is dynamic.
                                if (
                                    value.callee.receiver &&
                                    holds(value.callee.receiver).length > 0
                                )
                                    value.arguments.forEach(
                                        (argument, index) => {
                                            if (!argument.spread)
                                                use(argument.value);
                                            // `push(...values)` and `splice(at,
                                            // count, ...values)` of a native array.
                                            else if (
                                                value.callee.kind ===
                                                    "intrinsic" &&
                                                (value.callee.name ===
                                                    "Array.prototype.push" ||
                                                    (value.callee.name ===
                                                        "Array.prototype.splice" &&
                                                        index >= 2 &&
                                                        index ===
                                                            value.arguments
                                                                .length -
                                                                1))
                                            ) {
                                                use(argument.value, array);
                                                breakTuple(argument.value);
                                            }
                                        },
                                    );
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                value.callee.receiver &&
                                value.callee.name.startsWith(
                                    `${DATA_VIEW}.prototype.get`,
                                )
                            ) {
                                // A native DataView's getters.
                                use(
                                    value.callee.receiver,
                                    (native) =>
                                        isTypedSite(native) &&
                                        native.type === DATA_VIEW,
                                );
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                typedMethod(value.callee, "fill") &&
                                value.arguments.length === 1
                            ) {
                                use(value.callee.receiver, isTypedSite);
                                use(value.arguments[0]!.value);
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                typedMethod(value.callee, "set") &&
                                (value.arguments.length === 1 ||
                                    value.arguments.length === 2) &&
                                value.arguments.every(
                                    (argument) => !argument.spread,
                                )
                            ) {
                                // A typed array's copy of another of its
                                // elements, at an offset.
                                const element = typedMethod(
                                    value.callee,
                                    "set",
                                );
                                use(value.callee.receiver, isTypedSite);
                                use(
                                    value.arguments[0]!.value,
                                    (native) =>
                                        isTypedSite(native) &&
                                        native.type === element,
                                );
                                use(value.arguments[1]?.value);
                                typedCopies.push([
                                    value.callee.receiver!,
                                    value.arguments[0]!.value,
                                ]);
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                (typedMethod(value.callee, "slice") ||
                                    typedMethod(value.callee, "subarray"))
                            ) {
                                // A typed array's range, of number bounds:
                                // native with its typed array, or dynamic.
                                if (
                                    value.arguments.length <= 2 &&
                                    value.arguments.every(
                                        (argument) =>
                                            !argument.spread &&
                                            representationOf(
                                                checker,
                                                argument.value.type,
                                                bakedVideos,
                                            ).kind === "number",
                                    )
                                )
                                    use(value.callee.receiver, isTypedSite);
                                typedCopies.push([
                                    value.callee.receiver!,
                                    value,
                                ]);
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                mapMethodCall(value) &&
                                NATIVE_MAP_METHODS.has(
                                    mapMethodCall(value)!.name,
                                )
                            ) {
                                const receiver = mapMethodCall(value)!.receiver;
                                use(receiver, isMapSite);
                                if (holds(receiver).length > 0)
                                    value.arguments.forEach((argument) => {
                                        if (!argument.spread)
                                            use(argument.value);
                                    });
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                value.callee.name === "Object.keys" &&
                                value.arguments.length === 1 &&
                                !value.arguments[0]!.spread
                            ) {
                                // A struct's keys are its fields' names,
                                // where its literals share them.
                                const keyed = value.arguments[0]!.value;
                                use(keyed, isLayout);
                                for (const held of holds(keyed))
                                    if (isCandidate(held) && isLayout(held)) {
                                        const root = find(held);
                                        const layouts = program.layouts.filter(
                                            (layout) =>
                                                isCandidate(layout) &&
                                                find(layout) === root,
                                        );
                                        const lists = new Set(
                                            layouts.map(keys),
                                        );
                                        if (
                                            lists.size > 1 ||
                                            layouts.some(
                                                (layout) =>
                                                    lacking(layout).length > 0,
                                            )
                                        )
                                            escape(
                                                held,
                                                "its keys are read, which its literals do not share or stores may add to",
                                            );
                                    }
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                (value.callee.name === "Math.min" ||
                                    value.callee.name === "Math.max") &&
                                value.arguments.length === 1 &&
                                value.arguments[0]!.spread
                            ) {
                                // `Math.min(...values)` of a native array.
                                use(value.arguments[0]!.value, array);
                                breakTuple(value.arguments[0]!.value);
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                value.callee.name === "Object.values" &&
                                value.arguments.length === 1 &&
                                !value.arguments[0]!.spread
                            )
                                use(
                                    value.arguments[0]!.value,
                                    (native) =>
                                        fixedFields(native) ||
                                        isDictionarySite(native),
                                );
                            else if (
                                value.callee.kind === "intrinsic" &&
                                NATIVE_SET_METHODS.has(value.callee.name)
                            )
                                // A native set's members are primitives,
                                // taken as its kind.
                                use(value.callee.receiver, isSetSite);
                            else if (value.callee.kind === "method") {
                                const name = value.callee.name;
                                use(
                                    value.callee.receiver,
                                    (native) =>
                                        nativeMethod(name)(native) ||
                                        (isMapSite(native) &&
                                            NATIVE_MAP_METHODS.has(name)),
                                );
                                // What a native class's method or a native
                                // map takes stays native while they do.
                                const receivers = holds(value.callee.receiver);
                                if (
                                    receivers.length > 0 &&
                                    (receivers.every(isMapSite) ||
                                        receivers.every(
                                            (each) =>
                                                isLayout(each) &&
                                                each.class?.methods.get(
                                                    name,
                                                ) !== undefined &&
                                                plain(
                                                    each.class.methods.get(
                                                        name,
                                                    )!,
                                                ),
                                        ))
                                )
                                    value.arguments.forEach((argument) => {
                                        if (!argument.spread)
                                            use(argument.value);
                                    });
                            }
                            engineTypedArguments(value);
                            return;
                        // A typed array copies a native number array's or
                        // typed array's elements; a set, a native array's.
                        case "new-intrinsic":
                            if (
                                value.name === "Set" &&
                                value.arguments.length === 1 &&
                                !value.arguments[0]!.spread
                            )
                                use(value.arguments[0]!.value, isArraySite);
                            else if (
                                typedArrayElement(value.name) &&
                                value.arguments.length === 1 &&
                                !value.arguments[0]!.spread
                            )
                                use(
                                    value.arguments[0]!.value,
                                    (native) =>
                                        isArraySite(native) ||
                                        isTypedSite(native),
                                );
                            return;
                        case "new":
                            if (
                                nativeClasses.has(value.class) &&
                                (!value.class.construct ||
                                    plain(value.class.construct))
                            )
                                value.arguments.forEach((argument) => {
                                    if (!argument.spread) use(argument.value);
                                });
                            return;
                        // A native array or set spreads its elements into one.
                        case "array":
                            value.elements.forEach((element) => {
                                if (!element.spread) use(element.value);
                                else {
                                    use(
                                        element.value,
                                        (native) =>
                                            array(native) || isSetSite(native),
                                    );
                                    breakTuple(element.value);
                                }
                            });
                            return;
                        case "object":
                            value.fields.forEach((each) => use(each));
                            return;
                        // A spread copies a native literal's fields where
                        // each of its literals has every one from the start.
                        case "object-members":
                            for (const member of value.members)
                                if (member.kind === "field") use(member.value);
                                else if (member.kind === "spread")
                                    use(
                                        member.value,
                                        (native) =>
                                            fixedFields(native) ||
                                            unsetSkipped(native, value),
                                    );
                            return;
                        case "binary":
                            if (
                                ["===", "!==", "==", "!="].includes(
                                    value.operator,
                                )
                            ) {
                                use(value.left);
                                use(value.right);
                            }
                            // A dictionary's own keys and inherited members.
                            else if (value.operator === "in")
                                use(value.right, dictionary(value.left));
                            return;
                        case "delete":
                            if (value.target.kind === "property")
                                use(value.target.object, isDictionarySite);
                            else if (value.target.kind === "element")
                                use(
                                    value.target.object,
                                    dictionary(value.target.index),
                                );
                            return;
                        case "unary":
                            if (
                                value.operator === "!" ||
                                value.operator === "typeof"
                            )
                                use(value.operand);
                            return;
                        case "conditional":
                            use(value.test);
                            use(value.then);
                            use(value.otherwise);
                            return;
                        case "logical":
                            use(value.left);
                            use(value.right);
                            return;
                        case "view":
                            use(value.value);
                            return;
                    }
                },
                (statement) => {
                    switch (statement.kind) {
                        case "declare":
                            use(statement.initializer);
                            return;
                        case "return":
                        case "expression":
                            use(statement.value);
                            return;
                        case "if":
                        case "loop":
                            use(statement.test);
                            return;
                        case "for-in":
                            use(statement.object, isDictionarySite);
                            return;
                        case "for-of": {
                            const iteration = mapIteration(statement.iterable);
                            if (iteration) use(iteration.receiver, isMapSite);
                            use(
                                statement.iterable,
                                (native) =>
                                    array(native) ||
                                    isSetSite(native) ||
                                    (isMapSite(native) &&
                                        entryLoops.has(statement.local)),
                            );
                            breakTuple(statement.iterable);
                            return;
                        }
                    }
                },
            );
        // A parameter's default is its value where none is given.
        for (const fn of program.functions)
            for (const parameter of fn.parameters) use(parameter.initializer);
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                const allowed = uses.get(value);
                const held = holds(value).filter(isCandidate);
                if (held.length === 0) return;
                for (const each of held)
                    if (!(allowed?.(each) ?? false))
                        escape(
                            each,
                            `a use native code does not spell: ${value.kind} in ${useContext(value.node)} at ${site(value.node)}`,
                        );
            });
        // A place given a value the analysis does not follow (a library
        // result, an untracked parameter) holds a dynamic object then.
        const absent = (value: IrExpression): boolean => {
            const read = unview(value);
            return (
                read.kind === "constant" &&
                (read.value === null || read.value === undefined)
            );
        };
        // Whether a stored value may be one the analysis does not follow:
        // each value a conditional or logical expression may give.
        const untracked = (value: IrExpression): boolean => {
            const read = unview(value);
            switch (read.kind) {
                case "conditional":
                    return untracked(read.then) || untracked(read.otherwise);
                case "logical":
                    return untracked(read.left) || untracked(read.right);
                default:
                    return (
                        !absent(read) &&
                        holds(read).length === 0 &&
                        representationOf(checker, read.type, bakedVideos)
                            .kind !== "number"
                    );
            }
        };
        // A typed array the analysis does not follow, stored where native
        // typed arrays of its elements are, is unboxed into a native handle
        // sharing its elements: each value a conditional or logical
        // expression may give, as `untracked` reads them.
        const parts = (value: IrExpression): IrExpression[] => {
            const read = unview(value);
            return read.kind === "conditional"
                ? [...parts(read.then), ...parts(read.otherwise)]
                : read.kind === "logical"
                  ? [...parts(read.left), ...parts(read.right)]
                  : [read];
        };
        const unboxedTyped = (
            place: FlowNode,
            value: IrExpression,
        ): boolean => {
            const types = new Set(
                [...place.values].map((held) =>
                    isTypedSite(held) && held.type !== DATA_VIEW
                        ? held.type
                        : undefined,
                ),
            );
            const [type] = types;
            return (
                types.size === 1 &&
                type !== undefined &&
                parts(value).every(
                    (part) =>
                        !untracked(part) ||
                        (!part.type.isUnion() &&
                            typedArrayElement(
                                part.type.getSymbol()?.getName() ?? "",
                            ) === type),
                )
            );
        };
        // The places given a value the analysis does not follow.
        const untrackedPlaces = new Set<FlowNode>();
        // Each array literal's elements by index, and the stores at a
        // constant index into arrays (`tupleOf`).
        const tupleStores = new Map<ArraySite, IrExpression[][]>();
        const tupleWrites: [ArraySite, number, IrExpression][] = [];
        // Every value stored into each place, for its native kind.
        const placeStores = new Map<FlowNode, IrExpression[]>();
        // The fields a spread copies into a literal's field slot, and
        // whether a member of the literal sets the field too.
        const spreadCopies = new Map<
            FlowNode,
            {
                readonly object: IrExpression;
                readonly name: string;
                readonly set: boolean;
            }[]
        >();
        const stored = (
            place: FlowNode | undefined,
            value: IrExpression | undefined,
        ): void => {
            if (!place || !value) return;
            const known = placeStores.get(place);
            if (known) known.push(value);
            else placeStores.set(place, [value]);
            if (untracked(value) && !unboxedTyped(place, value)) {
                escapeAll(
                    place.values,
                    `stored with a value the analysis does not follow at ${site(value.node)}`,
                );
                untrackedPlaces.add(place);
            }
        };
        for (const fn of program.functions)
            walkFunction(
                fn,
                (value) => {
                    switch (value.kind) {
                        case "assign": {
                            if (!storesValue(value) || value.overwritten)
                                return;
                            const target = value.target;
                            if (
                                target.kind === "local" ||
                                target.kind === "static"
                            )
                                stored(nodes.get(target.local), value.value);
                            else if (target.kind === "property") {
                                for (const held of holds(target.object))
                                    if (isLayout(held))
                                        stored(
                                            fields.get(
                                                `${held.id}.${target.name}`,
                                            ),
                                            value.value,
                                        );
                                    else if (isDictionarySite(held))
                                        stored(held.element, value.value);
                            } else if (target.kind === "element")
                                for (const held of holds(target.object))
                                    if (isDictionarySite(held))
                                        stored(held.element, value.value);
                                    else if (isArraySite(held)) {
                                        stored(held.element, value.value);
                                        const index = constantIndex(
                                            target.index,
                                        );
                                        if (index !== undefined)
                                            tupleWrites.push([
                                                held,
                                                index,
                                                value.value,
                                            ]);
                                    } else if (isLayout(held))
                                        for (const name of keyedFields(
                                            target.index,
                                            held,
                                        ) ?? [])
                                            stored(
                                                fields.get(
                                                    `${held.id}.${name}`,
                                                ),
                                                value.value,
                                            );
                            return;
                        }
                        case "new":
                            value.class.construct?.parameters.forEach(
                                (parameter, index) =>
                                    stored(
                                        nodes.get(parameter.local),
                                        value.arguments[index]?.value,
                                    ),
                            );
                            return;
                        case "call": {
                            if (
                                value.callee.kind === "function" ||
                                directLocal(value)
                            )
                                (value.callee.kind === "function"
                                    ? value.callee.function
                                    : calledFunction(
                                          (
                                              value.callee as IrCallee & {
                                                  kind: "value";
                                              }
                                          ).value,
                                      )!
                                ).parameters.forEach((parameter, index) =>
                                    stored(
                                        nodes.get(parameter.local),
                                        value.arguments[index]?.value,
                                    ),
                                );
                            const map = mapMethodCall(value);
                            if (map?.name === "set")
                                for (const held of holds(map.receiver))
                                    if (isMapSite(held))
                                        stored(
                                            held.element,
                                            value.arguments[1]?.value,
                                        );
                            if (value.callee.kind === "method") {
                                const name = value.callee.name;
                                for (const held of holds(value.callee.receiver))
                                    if (isLayout(held))
                                        held.class?.methods
                                            .get(name)
                                            ?.parameters.forEach(
                                                (parameter, index) =>
                                                    stored(
                                                        nodes.get(
                                                            parameter.local,
                                                        ),
                                                        value.arguments[index]
                                                            ?.value,
                                                    ),
                                            );
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                value.callee.receiver
                            ) {
                                // The elements an array method stores.
                                const given =
                                    value.callee.name ===
                                        "Array.prototype.push" ||
                                    value.callee.name ===
                                        "Array.prototype.unshift"
                                        ? value.arguments
                                        : value.callee.name ===
                                            "Array.prototype.splice"
                                          ? value.arguments.slice(2)
                                          : value.callee.name ===
                                              "Array.prototype.fill"
                                            ? value.arguments.slice(0, 1)
                                            : [];
                                for (const held of holds(value.callee.receiver))
                                    if (isArraySite(held))
                                        given.forEach((argument) => {
                                            if (!argument.spread)
                                                stored(
                                                    held.element,
                                                    argument.value,
                                                );
                                        });
                            }
                            return;
                        }
                        // A literal's field is a place even where no flow
                        // reads it.
                        case "object":
                            value.layout.fields.forEach((each, index) =>
                                stored(
                                    field(value.layout, each.name),
                                    value.fields[index],
                                ),
                            );
                            return;
                        // A spread's fields are copies of its object's.
                        case "object-members":
                            for (const member of value.members)
                                if (member.kind === "field")
                                    stored(
                                        field(
                                            value.layout,
                                            value.layout.fields[member.field]!
                                                .name,
                                        ),
                                        member.value,
                                    );
                                else if (member.kind === "spread")
                                    for (const each of value.layout.fields) {
                                        const slot = field(
                                            value.layout,
                                            each.name,
                                        );
                                        spreadCopies.set(slot, [
                                            ...(spreadCopies.get(slot) ?? []),
                                            {
                                                object: member.value,
                                                name: each.name,
                                                set: value.members.some(
                                                    (other) =>
                                                        other.kind ===
                                                            "field" &&
                                                        value.layout.fields[
                                                            other.field
                                                        ]!.name === each.name,
                                                ),
                                            },
                                        ]);
                                    }
                            return;
                        case "array": {
                            const site = sites.get(value.node);
                            // A spread's elements are its array's group's.
                            value.elements.forEach((element) => {
                                if (!element.spread)
                                    stored(site?.element, element.value);
                            });
                            // A tuple's elements, by index.
                            if (site)
                                if (value.elements.some((each) => each.spread))
                                    notTuples.add(site);
                                else
                                    tupleStores.set(
                                        site,
                                        value.elements.map((each) => [
                                            each.value,
                                        ]),
                                    );
                            return;
                        }
                    }
                },
                (statement) => {
                    if (statement.kind === "declare")
                        stored(
                            nodes.get(statement.local),
                            statement.initializer,
                        );
                    else if (statement.kind === "return" && !tested.has(fn))
                        stored(returns.get(fn), statement.value);
                },
            );
        // An escaped allocation's fields and elements are written by dynamic
        // code: what they hold escapes too, to a fixed point.
        const all = [
            ...program.layouts,
            ...sites.values(),
            ...mapSites.values(),
            ...setSites.values(),
            ...dictionarySites.values(),
            ...typedSites.values(),
            ...closureCandidates,
        ].filter(isCandidate);
        const members = (root: Native) =>
            all.filter((native) => find(native) === root);
        // A closure's type is its cells', an array's or a map's its
        // elements': one whose type contains itself (a closure its own
        // cells hold) has none, and is dynamic. Globals are no cells.
        const globals = new Set(
            program.entry.body.statements.flatMap((statement) =>
                statement.kind === "declare" ? [statement.local] : [],
            ),
        );
        const contents = (native: Native): Allocation[] =>
            isFunction(native)
                ? native.captures
                      .filter((local) => !globals.has(local))
                      .flatMap((local) => holds(local))
                : isArraySite(native) ||
                    isMapSite(native) ||
                    isDictionarySite(native)
                  ? [...native.element.values]
                  : [];
        const reachesItself = (start: Native): boolean => {
            const seen = new Set<Native>();
            const pending = contents(start);
            for (let each = pending.pop(); each; each = pending.pop()) {
                if (!isCandidate(each) || escaped.has(find(each))) continue;
                if (find(each) === find(start)) return true;
                if (seen.has(each)) continue;
                seen.add(each);
                for (const member of members(find(each)))
                    pending.push(...contents(member));
            }
            return false;
        };
        // An array's elements are all numbers, or all one native group,
        // which its element type names too.
        const elementKind = (root: ElementSite): NativeElement | undefined => {
            const sitesOf = members(root).filter(isElementSite);
            const held = sitesOf.flatMap((site) => [...site.element.values]);
            const stores = sitesOf.flatMap(
                (site) => placeStores.get(site.element) ?? [],
            );
            if (held.length > 0) {
                const groupsHeld = new Set(
                    held.map((each) =>
                        isCandidate(each) ? find(each) : undefined,
                    ),
                );
                const [group] = groupsHeld;
                return groupsHeld.size === 1 &&
                    group &&
                    stores.every((each) => !absent(each))
                    ? { kind: "group", group }
                    : undefined;
            }
            // The one primitive kind every store gives, or, never stored,
            // the one its type names.
            // An element is a number, a string or a boolean; an engine
            // object's list is the engine's (its operations take it whole).
            const helds = new Map<string, IrRepresentation>();
            const key = (held: IrRepresentation): string => {
                const found =
                    held.kind === "number" ||
                    held.kind === "string" ||
                    held.kind === "boolean"
                        ? held.kind
                        : undefined;
                if (found !== undefined) helds.set(found, held);
                return found ?? "dynamic";
            };
            const kinds = new Set(
                stores.length > 0
                    ? // A read held dynamically stores the value its type
                      // names, checked when stored.
                      stores.map((each) => {
                          const held = representation(each);
                          return key(
                              held.kind === "dynamic"
                                  ? representationOf(
                                        checker,
                                        each.type,
                                        bakedVideos,
                                    )
                                  : held,
                          );
                      })
                    : sitesOf.map((site) => {
                          const element = isDictionarySite(site)
                              ? dictionaryValueType(checker, site.node)
                              : arrayElementType(
                                    checker,
                                    ts.isExpression(site.node)
                                        ? checker.getTypeAtLocation(site.node)
                                        : checker.getAnyType(),
                                );
                          return element
                              ? key(
                                    representationOf(
                                        checker,
                                        element,
                                        bakedVideos,
                                    ),
                                )
                              : "dynamic";
                      }),
            );
            // A set spread into the array gives its members.
            for (const [target, set] of spreadSets)
                if (sitesOf.includes(target))
                    for (const member of keyKinds.get(find(set)) ?? [])
                        kinds.add(
                            member === "string" || member === "number"
                                ? key({ kind: member })
                                : "dynamic",
                        );
            const [kind] = kinds;
            const decided = kind === undefined ? undefined : helds.get(kind);
            return kinds.size === 1 && decided
                ? { kind: "held", representation: decided }
                : undefined;
        };
        // A group of array literals of one tuple type, read and written only
        // at constant indices, holding no allocation: a native struct of
        // one field per index (`tuples`); its length.
        const tupleType = (site: ArraySite): ts.Type | undefined =>
            ts.isExpression(site.node)
                ? (checker.getContextualType(site.node) ??
                  checker.getTypeAtLocation(site.node))
                : undefined;
        const tupleOf = (root: Native): number | undefined => {
            if (!isArraySite(root)) return undefined;
            const arrays = members(root);
            if (
                !arrays.every(
                    (site): site is ArraySite =>
                        isArraySite(site) &&
                        !notTuples.has(site) &&
                        site.element.values.size === 0 &&
                        tupleStores.has(site),
                )
            )
                return undefined;
            const lengths = new Set(
                arrays.map((site) => {
                    const type = tupleType(site);
                    return type && boundedTupleElements(checker, type)?.length;
                }),
            );
            const [length] = lengths;
            // A length read where literals differ in theirs is no constant.
            const literalLengths = new Set(
                arrays.map((site) => tupleStores.get(site)!.length),
            );
            return lengths.size === 1 &&
                length &&
                !(
                    arrays.some((site) => lengthReads.has(site)) &&
                    literalLengths.size > 1
                )
                ? length
                : undefined;
        };
        // An escaped allocation's fields and elements are written by dynamic
        // code: what they hold escapes too; an array whose elements are not
        // of one native kind, or of an escaped group, escapes; to a fixed
        // point.
        // The arrays library operations create: native only where native
        // code spells the operation, over a native receiver.
        // A typed array native code makes: of a length, of a native number
        // array's elements, or a view of an ArrayBuffer at number offsets.
        // A typed array or a set copying an array's or typed array's
        // elements: native only while its source is.
        const copiedFrom: [TypedSite | SetSite, IrExpression][] = [];
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                if (value.kind !== "new-intrinsic" || value.name === DATA_VIEW)
                    return;
                const set = setSites.get(value.node);
                const [members] = value.arguments;
                if (set && members) {
                    if (
                        members.spread ||
                        !holds(members.value).some(isArraySite)
                    )
                        escape(
                            set,
                            "a set of an iterable native code does not copy",
                        );
                    else copiedFrom.push([set, members.value]);
                    return;
                }
                const site = typedSites.get(value.node);
                if (!site) return;
                const [source, ...rest] = value.arguments;
                const view =
                    source !== undefined &&
                    !source.spread &&
                    arrayBuffer(source.value) &&
                    rest.length <= 2 &&
                    rest.every(
                        (argument) =>
                            !argument.spread &&
                            representationOf(
                                checker,
                                argument.value.type,
                                bakedVideos,
                            ).kind === "number",
                    );
                const supported =
                    view ||
                    (rest.length === 0 &&
                        (!source ||
                            (!source.spread &&
                                (representation(source.value).kind ===
                                    "number" ||
                                    holds(source.value).some(
                                        (held) =>
                                            isArraySite(held) ||
                                            isTypedSite(held),
                                    )))));
                if (!supported)
                    escape(
                        site,
                        "a typed array of a source native code does not copy",
                    );
                else if (!view && source && holds(source.value).length > 0)
                    copiedFrom.push([site, source.value]);
            });
        const created: [ArraySite, IrExpression & { kind: "call" }][] = [];
        const callbackCalls: [IrExpression & { kind: "call" }, IrFunction][] =
            [];
        for (const fn of program.functions)
            walkFunction(fn, (value) => {
                if (value.kind !== "call") return;
                const site = sites.get(value.node);
                if (site && isCandidate(site)) created.push([site, value]);
                const callback = directCallback(value);
                if (callback) callbackCalls.push([value, callback]);
            });
        const nativeReceiver = (receiver: IrExpression): boolean => {
            const receivers = holds(receiver);
            return (
                receivers.length > 0 &&
                receivers.every(
                    (each) => isCandidate(each) && !escaped.has(find(each)),
                )
            );
        };
        // The object `Object.values` reads, one plain argument.
        const valuesOf = (
            call: IrExpression & { kind: "call" },
        ): IrExpression | undefined =>
            call.callee.kind === "intrinsic" &&
            call.callee.name === "Object.values" &&
            call.arguments.length === 1 &&
            !call.arguments[0]!.spread
                ? call.arguments[0]!.value
                : undefined;
        const nativeCall = (call: IrExpression & { kind: "call" }): boolean => {
            const callee = call.callee;
            if (callee.kind !== "intrinsic") return false;
            const object = valuesOf(call);
            if (object) return nativeReceiver(object);
            if (!callee.receiver)
                return callee.name === "Array.from" && !!directCallback(call);
            return (
                (["Array.prototype.splice", "Array.prototype.slice"].includes(
                    callee.name,
                ) ||
                    (["Array.prototype.filter", "Array.prototype.map"].includes(
                        callee.name,
                    ) &&
                        !!directCallback(call))) &&
                nativeReceiver(callee.receiver)
            );
        };
        for (let size = -1; size !== escaped.size;) {
            size = escaped.size;
            // An operation spelled generically creates a dynamic array, and
            // one creating a dynamic array is spelled generically.
            for (const [created_, call] of created) {
                if (!nativeCall(call))
                    escape(
                        created_,
                        `made by an operation spelled generically at ${site(call.node)}`,
                    );
                // A native array's map calling its callback directly makes
                // a dynamic array of what it returns, its receiver native.
                const receiver =
                    call.callee.kind === "intrinsic"
                        ? (call.callee.receiver ?? valuesOf(call))
                        : undefined;
                if (
                    escaped.has(find(created_)) &&
                    receiver &&
                    !(
                        call.callee.kind === "intrinsic" &&
                        call.callee.name === "Array.prototype.map" &&
                        directCallback(call)
                    )
                )
                    escapeAll(
                        holds(receiver),
                        `the receiver of an operation making a dynamic array at ${site(call.node)}`,
                    );
            }
            // A record read by index holds one native group in all its
            // fields, which a read gives (none where it lacks the index).
            // A struct's field is one place across its group's layouts: a
            // value the analysis does not follow in one slot is in all.
            for (const native of all)
                if (isLayout(native) && !escaped.has(find(native)))
                    for (const name of fieldsOf(native))
                        if (
                            untrackedPlaces.has(
                                fields.get(`${native.id}.${name}`)!,
                            )
                        )
                            for (const layout of members(find(native)).filter(
                                isLayout,
                            ))
                                escapeAll(
                                    fields.get(`${layout.id}.${name}`)
                                        ?.values ?? [],
                                    `field ${name} is given a value the analysis does not follow`,
                                );
            for (const layout of indexedRecords) {
                if (escaped.has(find(layout))) continue;
                const values = members(find(layout))
                    .filter(isLayout)
                    .flatMap((each) =>
                        each.fields.flatMap((slot) => [
                            ...(fields.get(`${each.id}.${slot.name}`)?.values ??
                                []),
                        ]),
                    );
                const roots = new Set(
                    values.map((value) =>
                        isCandidate(value) && !escaped.has(find(value))
                            ? find(value)
                            : undefined,
                    ),
                );
                if (roots.size !== 1 || roots.has(undefined))
                    escape(
                        layout,
                        "a record read by index whose fields hold no one native group",
                    );
            }
            // An escaped class's methods and an escaped closure are called
            // dynamically.
            for (const cls of nativeClasses)
                if (escaped.has(find(cls.layout)))
                    for (const member of classMembers(cls))
                        calledDynamically(
                            member,
                            `a member of class ${cls.name}, held dynamically`,
                        );
            // A DataView held dynamically reads its typed array's buffer
            // object, which only a dynamic typed array has.
            for (const [site, owner] of dataViews)
                if (owner && escaped.has(find(site)))
                    escapeAll(
                        holds(owner),
                        "a typed array whose buffer a dynamic DataView reads",
                    );
            for (const [copy, source] of copiedFrom)
                if (
                    holds(source).some(
                        (each) => !isCandidate(each) || escaped.has(find(each)),
                    )
                )
                    escape(
                        copy,
                        `a ${isSetSite(copy) ? "set" : "typed array"} copying a dynamic source`,
                    );
                // A dynamic set copies a dynamic array.
                else if (isSetSite(copy) && escaped.has(find(copy)))
                    escapeAll(holds(source), "copied by a dynamic set");
            // An object spread into a literal: native together.
            for (const [target, source] of spreads) {
                const sources = holds(source);
                if (
                    isCandidate(target) &&
                    !escaped.has(find(target)) &&
                    (sources.length === 0 ||
                        sources.some(
                            (each) =>
                                !isCandidate(each) || escaped.has(find(each)),
                        ))
                )
                    escape(
                        target,
                        `given a spread of an object held dynamically at ${site(source.node)}`,
                    );
                if (!isCandidate(target) || escaped.has(find(target)))
                    escapeAll(
                        sources,
                        `spread into an object held dynamically at ${site(target.site)}`,
                    );
            }
            // A set spread into an array: dynamic together.
            for (const [target, set] of spreadSets) {
                if (escaped.has(find(set)))
                    escape(
                        target,
                        `given a spread of a set held dynamically at ${site(set.node)}`,
                    );
                if (escaped.has(find(target)))
                    escape(
                        set,
                        `spread into an array held dynamically at ${site(target.node)}`,
                    );
            }
            for (const [target, source] of typedCopies) {
                const copied = [...holds(target), ...holds(source)];
                if (
                    holds(target).length === 0 ||
                    holds(source).length === 0 ||
                    copied.some(
                        (each) => !isCandidate(each) || escaped.has(find(each)),
                    )
                )
                    escapeAll(
                        copied,
                        "a typed array copied to or from a dynamic one",
                    );
            }
            for (const fn of closureCandidates)
                if (escaped.has(find(fn)))
                    calledDynamically(fn, "a closure held dynamically");
                else if (reachesItself(fn))
                    escape(fn, "a closure its own cells hold");
            // A callback an operation spelled generically calls is called
            // dynamically: what it takes and returns is dynamic.
            for (const [call, callback] of callbackCalls) {
                const callee = call.callee;
                const generic =
                    callee.kind === "intrinsic" && callee.receiver
                        ? !nativeReceiver(callee.receiver)
                        : [...(nodes.get(call)?.values ?? [])].some(
                              (each) =>
                                  !isCandidate(each) || escaped.has(find(each)),
                          ) || !nodes.get(call)?.values.size;
                if (generic) {
                    const why = `a callback of an operation spelled generically at ${site(call.node)}`;
                    calledDynamically(callback, why);
                    // A function passed through its binding is the
                    // operation's dynamic value.
                    for (const argument of call.arguments)
                        if (
                            unview(argument.value).kind !== "closure" &&
                            calledFunction(argument.value) === callback
                        )
                            escapeAll(holds(argument.value), why);
                }
            }
            // A layout native code never holds (a class's, a reshaped
            // literal's) holds its fields dynamically.
            // Its fields are every key stored into it, declared or added.
            for (const layout of program.layouts)
                if (!candidate(layout))
                    for (const [key, place] of fields)
                        if (key.startsWith(`${layout.id}.`))
                            escapeAll(
                                place.values,
                                `held by ${describe(layout)}: ${layoutIneligibility(layout)}`,
                            );
            for (const native of all) {
                if (!escaped.has(find(native))) continue;
                const holder = `held by ${describe(find(native))}, held dynamically`;
                if (
                    isArraySite(native) ||
                    isMapSite(native) ||
                    isDictionarySite(native) ||
                    isTypedSite(native)
                )
                    escapeAll(native.element.values, holder);
                else if (isLayout(native))
                    for (const name of fieldsOf(native))
                        escapeAll(
                            fields.get(`${native.id}.${name}`)?.values ?? [],
                            holder,
                        );
            }
            for (const root of new Set(all.map(find)))
                if (isElementSite(root) && !escaped.has(root)) {
                    const element = elementKind(root);
                    if (!element) {
                        if (tupleOf(root) === undefined)
                            escape(
                                root,
                                "its elements are of no one native kind",
                            );
                    } else if (
                        element.kind === "group" &&
                        escaped.has(element.group)
                    )
                        escape(root, "its elements are held dynamically");
                }
        }
        const groups = new Map<NativeAllocation, NativeAllocation>();
        for (const native of all)
            if (!escaped.has(find(native))) groups.set(native, find(native));
        const elements = new Map<ElementSite, NativeElement>();
        // Each tuple group's struct, of the fields its tuple type names.
        const tuples = new Map<ArraySite, IrLayout>();
        for (const root of new Set(groups.values()))
            if (isElementSite(root)) {
                const element = elementKind(root);
                if (element) elements.set(root, element);
                else if (isArraySite(root)) {
                    const types = boundedTupleElements(
                        checker,
                        tupleType(root)!,
                    )!;
                    tuples.set(root, {
                        id: program.layouts.length + tuples.size,
                        site: root.node,
                        kind: "literal",
                        fields: types.map((each, index) => ({
                            name: String(index),
                            type: each.type,
                        })),
                    });
                }
            }
        // A struct's fields: a native group a field holds, or the one
        // primitive every store gives it, else a dynamic value.
        // Each struct group's fields: a native group's, or the one primitive
        // kind every store gives. A store reading another struct's field
        // gives that field's kind, which the fields decide together, from
        // the kinds its type names down to the ones the stores agree on.
        const structFields = new Map<IrLayout, NativeField[]>();
        /** The field key of a native struct's field `name`, `object` one native struct. */
        const nativeFieldKey = (
            object: IrExpression,
            name: string,
        ): string | undefined => {
            const roots = new Set(
                holds(object).map((held) =>
                    isLayout(held) && groups.has(held) ? find(held) : undefined,
                ),
            );
            const [root] = roots;
            return roots.size === 1 && root && isLayout(root)
                ? `${root.id}.${name}`
                : undefined;
        };
        const nativeRead = (store: IrExpression): string | undefined => {
            const read = unview(store);
            return read.kind === "property"
                ? nativeFieldKey(read.object, read.name)
                : undefined;
        };
        const slotsOf = (root: IrLayout, name: string): FlowNode[] =>
            members(root)
                .filter(isLayout)
                .flatMap((layout) => {
                    const slot = fields.get(`${layout.id}.${name}`);
                    return slot ? [slot] : [];
                });
        // A field holds a native group's values, a value as its stores
        // hold it (by its key, `heldKey`), or a dynamic value.
        const heldFields = new Map<string, IrRepresentation>();
        const heldKey = (held: IrRepresentation): string => {
            const key = fieldHeldKey(held, engineObjects);
            if (key !== undefined) heldFields.set(key, held);
            return key ?? "dynamic";
        };
        // A store's key, a null or undefined constant's its absent value.
        const storeKey = (store: IrExpression): string => {
            const read = unview(store);
            return read.kind === "constant" &&
                (read.value === null || read.value === undefined)
                ? `absent:${read.value === null ? "null" : "undefined"}`
                : heldKey(representation(store));
        };
        // The keys of a field's stores, one absent value among them (a store
        // of one, a literal lacking the field) making a primitive optional.
        const withAbsent = (
            kinds: ReadonlySet<string>,
            lacking: boolean,
        ): ReadonlySet<string> => {
            const absents = new Set(
                [...kinds, ...(lacking ? ["absent:undefined"] : [])].filter(
                    (each) => each.startsWith("absent:"),
                ),
            );
            if (absents.size === 0) return kinds;
            const [absent] = absents;
            const value = absent!.slice("absent:".length) as
                "null" | "undefined";
            return new Set(
                [...kinds]
                    .filter((each) => !each.startsWith("absent:"))
                    .map((each) => {
                        const held = heldFields.get(each);
                        return absents.size === 1 && held && unboxed(held)
                            ? heldKey({
                                  kind: "optional",
                                  value: held,
                                  absent: value,
                              })
                            : absents.size === 1 &&
                                held?.kind === "optional" &&
                                held.absent === value
                              ? each
                              : "dynamic";
                    }),
            );
        };
        const fieldKinds = new Map<string, string>();
        // What a dynamic field's stores give (`IrStorage.report`).
        const storeKinds = new Map<string, readonly string[]>();
        const roots = [...new Set(groups.values())].filter(isLayout);
        for (let changed = true; changed;) {
            changed = false;
            for (const root of roots)
                for (const name of fieldNames(members(root).filter(isLayout))) {
                    const each = { name };
                    const key = `${root.id}.${each.name}`;
                    if (fieldKinds.get(key) === "value") continue;
                    const slots = slotsOf(root, each.name);
                    const held = slots.flatMap((slot) => [...slot.values]);
                    const native = held.find(isCandidate);
                    if (native && groups.has(native)) {
                        fieldKinds.set(key, "group");
                        continue;
                    }
                    const kinds = new Set(
                        slots
                            .flatMap((slot) => placeStores.get(slot) ?? [])
                            .map((store) => {
                                const source = nativeRead(store);
                                return source !== undefined
                                    ? (fieldKinds.get(source) ??
                                          heldKey(
                                              representationOf(
                                                  checker,
                                                  store.type,
                                                  bakedVideos,
                                              ),
                                          ))
                                    : storeKey(store);
                            }),
                    );
                    // A spread's copy gives its object's field's kind; of a
                    // field its literals lack, which copies only where set,
                    // its set kind where a member sets the field anyway.
                    for (const copy of slots.flatMap(
                        (slot) => spreadCopies.get(slot) ?? [],
                    )) {
                        const source = nativeFieldKey(copy.object, copy.name);
                        const from =
                            source &&
                            roots.find(
                                (each) => source === `${each.id}.${copy.name}`,
                            );
                        if (
                            !from ||
                            !fieldNames(
                                members(from).filter(isLayout),
                            ).includes(copy.name)
                        )
                            continue;
                        const given = fieldKinds.get(source);
                        const held =
                            given === undefined
                                ? undefined
                                : heldFields.get(given);
                        kinds.add(
                            given === undefined
                                ? "dynamic"
                                : copy.set &&
                                    held?.kind === "optional" &&
                                    held.absent === "undefined" &&
                                    lacked(
                                        members(from).filter(isLayout),
                                        copy.name,
                                    )
                                  ? heldKey(held.value)
                                  : given,
                        );
                    }
                    // A literal lacking the field reads it undefined.
                    const decidedKinds = withAbsent(
                        kinds,
                        lacked(members(root).filter(isLayout), name),
                    );
                    const [kind] = decidedKinds;
                    const decided =
                        held.length === 0 &&
                        decidedKinds.size === 1 &&
                        kind &&
                        heldFields.has(kind)
                            ? kind
                            : "value";
                    if (decided === "value")
                        storeKinds.set(key, [
                            ...kinds,
                            ...(held.length > 0 ? ["an allocation"] : []),
                        ]);
                    if (fieldKinds.get(key) !== decided) {
                        fieldKinds.set(key, decided);
                        changed = true;
                    }
                }
        }
        for (const root of roots)
            structFields.set(
                root,
                fieldNames(members(root).filter(isLayout)).map(
                    (name): NativeField => {
                        const each = { name };
                        const kind = fieldKinds.get(`${root.id}.${each.name}`)!;
                        if (kind === "value")
                            return {
                                name: each.name,
                                kind,
                                stores:
                                    storeKinds.get(`${root.id}.${each.name}`) ??
                                    [],
                            };
                        if (kind !== "group")
                            return {
                                name: each.name,
                                kind: "held",
                                representation: heldFields.get(kind)!,
                            };
                        const held = slotsOf(root, each.name).flatMap(
                            (slot) => [...slot.values],
                        );
                        return {
                            name: each.name,
                            kind,
                            group: find(held.find(isCandidate)!),
                        };
                    },
                ),
            );
        // A tuple's fields: the one value every store at its index gives,
        // optional where a literal lacks the index, else a dynamic value.
        for (const [root, layout] of tuples) {
            const arrays = members(root).filter(isArraySite);
            structFields.set(
                layout,
                layout.fields.map((each, index): NativeField => {
                    const stores = [
                        ...arrays.flatMap(
                            (site) => tupleStores.get(site)![index] ?? [],
                        ),
                        ...tupleWrites
                            .filter(
                                ([site, at]) =>
                                    at === index && find(site) === root,
                            )
                            .map(([, , value]) => value),
                    ];
                    const kinds = new Set(stores.map(storeKey));
                    const decided = withAbsent(
                        kinds,
                        arrays.some(
                            (site) => tupleStores.get(site)!.length <= index,
                        ),
                    );
                    const [kind] = decided;
                    return decided.size === 1 && kind && heldFields.has(kind)
                        ? {
                              name: each.name,
                              kind: "held",
                              representation: heldFields.get(kind)!,
                          }
                        : {
                              name: each.name,
                              kind: "value",
                              stores: [...kinds],
                          };
                }),
            );
        }
        const absents = new Map<IrLayout, "null" | "undefined">();
        // A struct reference to none is null where its places admit both.
        for (const [root, kinds] of absentKinds)
            if (isLayout(root) && groups.get(root) === root)
                absents.set(
                    root,
                    kinds.size === 1 && kinds.has("undefined")
                        ? "undefined"
                        : "null",
                );
        const mapKeys = new Map<MapSite | SetSite, "string" | "number">();
        for (const root of new Set(groups.values()))
            if (isMapSite(root) || isSetSite(root))
                mapKeys.set(
                    root,
                    [...keyKinds.get(root)!][0] as "string" | "number",
                );
        for (const layout of program.layouts)
            if (!isCandidate(layout))
                dynamic.set(layout, layoutIneligibility(layout));
        for (const native of all)
            if (escaped.has(find(native)))
                dynamic.set(native, reasons.get(find(native))!);
        return {
            groups,
            elements,
            structFields,
            absents,
            keys: mapKeys,
            calledLocals,
            dynamic,
            tuples,
        };
    }
    const natives = nativeAllocations();
    nativeState = natives;
    // A tuple struct's length, its literals' own where they share one.
    const tupleLengths = new Map<number, number>();
    for (const [root, layout] of natives.tuples) {
        const sizes = new Set(
            [...natives.groups]
                .filter(
                    ([member, group]) => group === root && isArraySite(member),
                )
                .map(([member]) => {
                    const node = (member as ArraySite).node;
                    return ts.isArrayLiteralExpression(node)
                        ? node.elements.length
                        : layout.fields.length;
                }),
        );
        tupleLengths.set(
            layout.id,
            sizes.size === 1 ? [...sizes][0]! : layout.fields.length,
        );
    }
    const arrayIds = new Map<
        ArraySite | MapSite | SetSite | DictionarySite | TypedSite,
        number
    >();
    for (const root of new Set(natives.groups.values()))
        if (!isLayout(root) && !isFunction(root))
            arrayIds.set(root, arrayIds.size);
    /** The absent value a struct group's field admits, across its layouts. */
    const slotAbsent = (root: IrLayout, name: string): Absent => {
        const kinds = new Set(
            program.layouts
                .filter((layout) => natives.groups.get(layout) === root)
                .flatMap((layout) =>
                    layout.fields
                        .filter((field) => field.name === name)
                        .map((field) => absentOf(field.type)),
                )
                .filter((absent) => absent !== "none"),
        );
        const [kind] = kinds;
        return kinds.size > 1 ? "both" : (kind ?? "none");
    };
    const groupRepresentation = (root: NativeAllocation): IrRepresentation =>
        isArraySite(root) && natives.tuples.has(root)
            ? {
                  kind: "struct",
                  id: natives.tuples.get(root)!.id,
                  absent: "none",
              }
            : isFunction(root)
              ? { kind: "closure", function: program.functions.indexOf(root) }
              : isLayout(root)
                ? {
                      kind: "struct",
                      id: root.id,
                      absent: natives.absents.get(root) ?? "none",
                  }
                : isTypedSite(root) && root.type === DATA_VIEW
                  ? { kind: "data-view" }
                  : isTypedSite(root)
                    ? {
                          kind: "typed-numbers",
                          id: arrayIds.get(root)!,
                          type: root.type,
                      }
                    : isDictionarySite(root)
                      ? {
                            kind: "typed-dictionary",
                            id: arrayIds.get(root)!,
                            value: elementRepresentation(
                                natives.elements.get(root)!,
                            ),
                        }
                      : isSetSite(root)
                        ? {
                              kind: "typed-set",
                              id: arrayIds.get(root)!,
                              key: { kind: natives.keys.get(root)! },
                          }
                        : isMapSite(root)
                          ? {
                                kind: "typed-map",
                                id: arrayIds.get(root)!,
                                key: { kind: natives.keys.get(root)! },
                                value: elementRepresentation(
                                    natives.elements.get(root)!,
                                ),
                            }
                          : {
                                kind: "typed-array",
                                id: arrayIds.get(root)!,
                                element: elementRepresentation(
                                    natives.elements.get(root)!,
                                ),
                            };
    const elementRepresentation = (element: NativeElement): IrRepresentation =>
        element.kind === "group"
            ? groupRepresentation(element.group)
            : element.representation;
    // The native allocations decided, a native struct's field read is no
    // unchecked one.
    decideUnchecked();
    return {
        libraryClass,
        lenient,
        settled,
        calledOnly: (local) => natives.calledLocals.has(local),
        instances: (cls) => {
            const root = natives.groups.get(cls.layout);
            return root ? groupRepresentation(root) : { kind: "dynamic" };
        },
        nativeStructs: () =>
            [...natives.structFields].map(([root, slots]) => ({
                id: root.id,
                absent: natives.absents.get(root) ?? "none",
                ...(tupleLengths.has(root.id)
                    ? { length: tupleLengths.get(root.id)! }
                    : {}),
                fields: slots.map((slot) => ({
                    name: slot.name,
                    ...(program.layouts.some(
                        (layout) =>
                            natives.groups.get(layout) === root &&
                            !layout.fields.some(
                                (each) => each.name === slot.name,
                            ),
                    )
                        ? { unset: true as const }
                        : {}),
                    representation:
                        slot.kind === "group"
                            ? placeRepresentation(
                                  groupRepresentation(slot.group),
                                  slotAbsent(root, slot.name),
                              )
                            : slot.kind === "value"
                              ? ({ kind: "dynamic" } as const)
                              : fieldRepresentation(slot.representation),
                })),
            })),
        field: (value) => {
            const [layout, ...others] = [
                ...(nodes.get(value.object)?.values ?? []),
            ];
            // One layout, or literals of one key list, which share a shape.
            const keys = (each: IrLayout) =>
                each.fields.map((field) => field.name).join("\0");
            if (
                !layout ||
                !isLayout(layout) ||
                reshaped.has(layout) ||
                !others.every(
                    (other) =>
                        isLayout(other) &&
                        other.kind === "literal" &&
                        layout.kind === "literal" &&
                        keys(other) === keys(layout) &&
                        !reshaped.has(other),
                )
            )
                return undefined;
            const slot = layout.fields.findIndex(
                (each) => each.name === value.name,
            );
            // A class accessor of the name runs before an own property.
            if (classAccessor(layout, value.name)) return undefined;
            return slot < 0 ? undefined : { layout, slot };
        },
        // A program holding no engine holds no engine object: a value its
        // type names one of is any value (an empty list typed as handles).
        representation: (value) => {
            const held = representation(value);
            return !engineObjects &&
                (held.kind === "handle" || held.kind === "resource")
                ? { kind: "dynamic" }
                : held;
        },
        layouts: (value) =>
            [...(storedNode(value)?.values ?? [])]
                .filter(isLayout)
                .sort((left, right) => left.id - right.id),
        report: () => {
            const typeText = (type: ts.Type) =>
                checker.typeToString(type).slice(0, 100);
            // Why a place of `type`, held as `held` and holding `values`,
            // is dynamic, if it is.
            const placeReason = (
                held: IrRepresentation,
                type: ts.Type,
                values: ReadonlySet<Allocation>,
            ): string | undefined => {
                switch (held.kind) {
                    case "dynamic":
                        return `its type, ${typeText(type)}`;
                    case "handle":
                    case "resource":
                        return held.absent === "none"
                            ? undefined
                            : `an engine object that may be absent, ${typeText(type)}`;
                    case "object":
                    case "array":
                    case "function": {
                        if (values.size === 0)
                            return `a value the analysis does not follow, ${typeText(type)}`;
                        const dynamicOnes = [...values].filter((value) =>
                            natives.dynamic.has(value),
                        );
                        return dynamicOnes.length === 0
                            ? "several native groups"
                            : `holds ${describe(dynamicOnes[0]!)}${dynamicOnes.length > 1 ? ` and ${dynamicOnes.length - 1} more` : ""}`;
                    }
                    default:
                        return undefined;
                }
            };
            const lines = [...natives.dynamic].map(
                ([value, reason]) =>
                    `allocation\t${describe(value)}\t${reason}`,
            );
            for (const fn of program.functions)
                for (const local of new Set([
                    ...fn.parameters.map((parameter) => parameter.local),
                    ...fn.locals,
                ])) {
                    const reason = placeReason(
                        representation(local),
                        local.type,
                        nodes.get(local)?.values ?? new Set(),
                    );
                    if (reason)
                        lines.push(
                            `local\t${local.name} at ${site(local.declaration)}\t${reason}`,
                        );
                }
            for (const [root, slots] of natives.structFields)
                for (const slot of slots) {
                    if (slot.kind !== "value") continue;
                    const layouts = program.layouts.filter(
                        (layout) => natives.groups.get(layout) === root,
                    );
                    // A tuple's struct is no program layout: its own. A
                    // field stores add is its declared property.
                    const type =
                        (layouts.length > 0 ? layouts : [root])
                            .flatMap((layout) => layout.fields)
                            .find((each) => each.name === slot.name)?.type ??
                        layouts
                            .map((layout) => fieldType(layout, slot.name))
                            .find((each) => each !== undefined)!;
                    const values = new Set(
                        layouts.flatMap((layout) => [
                            ...(fields.get(`${layout.id}.${slot.name}`)
                                ?.values ?? []),
                        ]),
                    );
                    lines.push(
                        `field\t${slot.name} of ${describe(root)}\t${placeReason(representationOf(checker, type, bakedVideos), type, values) ?? `its stores give ${slot.stores.join(", ") || "nothing"}`}`,
                    );
                }
            return lines;
        },
    };
}

type Absent = "none" | "null" | "undefined" | "both";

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

/** The array index a key's type names (`spec[2]`, `t[I]` with `const I = 1`), if one. */
export function constantIndex(key: IrExpression): number | undefined {
    const read = unview(key);
    const value =
        read.kind === "constant" && typeof read.value === "number"
            ? read.value
            : key.type.isNumberLiteral()
              ? key.type.value
              : undefined;
    return value !== undefined && Number.isInteger(value) && value >= 0
        ? value
        : undefined;
}

/** Whether an assignment stores its value as it is: plain, or logical (`??=`, `||=`, `&&=`). */
function storesValue(assign: {
    readonly operator?: IrBinaryOperator | IrLogicalOperator;
}): boolean {
    return (
        assign.operator === undefined ||
        assign.operator === "&&" ||
        assign.operator === "||" ||
        assign.operator === "??"
    );
}

/** The syntax a use is in (`IrStorage.report`): its parent's kind, a call's callee. */
function useContext(node: ts.Node): string {
    let parent = node.parent;
    while (
        parent &&
        (ts.isParenthesizedExpression(parent) ||
            ts.isAsExpression(parent) ||
            ts.isNonNullExpression(parent))
    )
        parent = parent.parent;
    if (!parent) return "no syntax";
    const kind = ts.SyntaxKind[parent.kind];
    return ts.isCallExpression(parent) || ts.isNewExpression(parent)
        ? `${kind} ${parent.expression.getText().slice(0, 60)}`
        : ts.isPropertyAccessExpression(parent)
          ? `${kind} .${parent.name.text}`
          : kind;
}

/**
 * How a value of `type` is held: a primitive kind, an object, an array of
 * a held element, a function, or `dynamic` where the type mixes kinds a
 * native value cannot hold together (`string | number`, `unknown`,
 * `any`, a nullable primitive), or holds only `null` or `undefined`.
 */
export function representationOf(
    checker: ts.TypeChecker,
    type: ts.Type,
    bakedVideos = false,
): IrRepresentation {
    // A generic type (`HTMLElementTagNameMap[K]`) is held as its constraint
    // is where that is an engine object, an element of whichever tag.
    if (
        type.flags &
        (ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess)
    ) {
        const constraint = checker.getBaseConstraintOfType(type);
        const held =
            constraint && constraint !== type
                ? representationOf(checker, constraint, bakedVideos)
                : undefined;
        if (held?.kind === "handle") return held;
    }
    let hasNull = false;
    let hasUndefined = false;
    const present: ts.Type[] = [];
    for (const member of unionMembers(type)) {
        const kind = valueKindOf(member);
        if (kind === "null") hasNull = true;
        else if (kind === "undefined" || kind === "void") hasUndefined = true;
        else present.push(member);
    }
    const absent: Absent =
        hasNull && hasUndefined
            ? "both"
            : hasNull
              ? "null"
              : hasUndefined
                ? "undefined"
                : "none";
    if (present.length === 0) return { kind: "dynamic" };
    // A resource value is its native value, whatever its members.
    const resources = new Set(
        present.map((member) => pinnedResourceValueKind(member)),
    );
    const resource = [...resources][0];
    if (resources.size === 1 && resource !== undefined)
        return { kind: "resource", resource, absent };
    // An engine object is its native handle, whatever its members.
    const handles = new Set(
        present.map((member) => nativeHandleKind(member, bakedVideos)),
    );
    const handle = [...handles][0];
    if (handles.size === 1 && handle !== undefined)
        return { kind: "handle", handle, absent };
    const kinds = new Set(present.map((member) => heldKind(checker, member)));
    if (kinds.size !== 1) return { kind: "dynamic" };
    const kind = [...kinds][0]!;
    switch (kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            // An absent one of one kind (null, or undefined) is optional.
            return absent === "none"
                ? { kind }
                : absent === "both"
                  ? { kind: "dynamic" }
                  : { kind: "optional", value: { kind }, absent };
        case "array": {
            const elements = present.map(
                (member) =>
                    arrayElementType(checker, member) ?? checker.getAnyType(),
            );
            const element =
                elements.length === 1
                    ? representationOf(checker, elements[0]!, bakedVideos)
                    : { kind: "dynamic" as const };
            return { kind: "array", element, absent };
        }
        case "function": {
            const signatures = callSignatures(checker, type, "present");
            if (signatures.length !== 1) return { kind: "dynamic" };
            const signature = signatures[0]!;
            return {
                kind: "function",
                parameters: signature
                    .getParameters()
                    .map((parameter) =>
                        representationOf(
                            checker,
                            checker.getTypeOfSymbol(parameter),
                            bakedVideos,
                        ),
                    ),
                result: representationOf(
                    checker,
                    signature.getReturnType(),
                    bakedVideos,
                ),
                absent,
            };
        }
        case "object":
            return { kind: "object", absent };
        case "dynamic":
            return { kind: "dynamic" };
    }
}

/**
 * The native handle a value of a type is: an engine object's, a DOM
 * platform object's (`DOM_PLATFORM_HANDLES`), a Web Audio object's
 * (`domAudioHandleKind`; media elements and streams not yet), or a DOM node's retained UI
 * element (`isUiElementHandleType`). An element's class list, style
 * declaration and dataset are its element's handle too: their operations
 * take the element.
 */
function nativeHandleKind(
    type: ts.Type,
    bakedVideos: boolean,
): HandleKind | undefined {
    const engine = engineHandleKind(type);
    if (engine || !type.symbol) return engine;
    // A program declaring a bounded video producer holds the videos
    // generation bakes (`programBakesVideos`), as the entry compiler does.
    if (
        bakedVideos &&
        libraryName(type.symbol) === "HTMLVideoElement" &&
        declaredInDomLibrary(type.symbol)
    )
        return "video";
    // A WebGPU object the engine's device made (`platformHandleKind`).
    const gpu = platformHandleKind(type);
    if (
        gpu === "gpu-device" ||
        gpu === "gpu-texture" ||
        gpu === "gpu-texture-view" ||
        gpu === "gpu-sampler"
    )
        return gpu;
    const platform = DOM_PLATFORM_HANDLES.get(libraryName(type.symbol) ?? "");
    if (platform) return platform;
    // A Web Audio context, node, parameter or buffer.
    const audio = domAudioHandleKind(type);
    if (
        audio === "audio-context" ||
        audio === "audio-node" ||
        audio === "audio-param" ||
        audio === "audio-buffer"
    )
        return audio;
    return isUiElementHandleType(type.symbol) ||
        (declaredInDomLibrary(type.symbol) &&
            ["DOMTokenList", "CSSStyleDeclaration", "DOMStringMap"].includes(
                libraryName(type.symbol) ?? "",
            ))
        ? "ui-element"
        : undefined;
}

/**
 * The engine object a type is: a pinned handle type, a pinned interface
 * extending one (`ArcRotateCamera` is a `Camera`), or an intersection one
 * engine object type of which narrows (`Mesh & { morphTargets?: unknown }`).
 */
/**
 * The one engine object kind a type's present members name, a native
 * handle's (`nativeHandleKind`, a DOM element's included) or a resource
 * value's (`SpriteRenderer | null`, `HTMLElement | null`), if one.
 */
export function presentEngineHandleKind(
    type: ts.Type,
): EngineObjectKind | undefined {
    const kinds = new Set(
        presentMembers(type).map(
            (member) =>
                nativeHandleKind(member, false) ??
                pinnedResourceValueKind(member),
        ),
    );
    const [kind] = kinds;
    return kinds.size === 1 ? kind : undefined;
}

export function engineHandleKind(type: ts.Type): HandleKind | undefined {
    // A union of scene nodes (`Mesh | SceneNode`) is the scene node uniting
    // them (`SCENE_NODE_HANDLES`); a union with another member is none.
    if (type.isUnion()) {
        const kinds = new Set(type.types.map(engineHandleKind));
        const [only] = kinds;
        return kinds.size === 1
            ? only
            : [...kinds].every(
                    (kind) =>
                        kind === "scene-node" ||
                        (kind !== undefined &&
                            SCENE_NODE_HANDLES.includes(kind)),
                )
              ? "scene-node"
              : undefined;
    }
    if (type.isIntersection()) {
        const kinds = new Set(
            type.types.flatMap((each) => engineHandleKind(each) ?? []),
        );
        return kinds.size === 1 ? [...kinds][0] : undefined;
    }
    const own = pinnedHandleKind(type);
    if (own || !declaredIn(type.symbol, "babylon")) return own;
    // The handle kinds of the pinned types it extends, each the nearest.
    const kinds = new Set<HandleKind>();
    inheritsFrom(
        type,
        (candidate) => {
            const kind = pinnedHandleKind(candidate);
            if (kind) kinds.add(kind);
            return false;
        },
        { through: (candidate) => !pinnedHandleKind(candidate) },
    );
    return kinds.size === 1 ? [...kinds][0] : undefined;
}

/** How one present member of a type is held (`representationOf`). */
function heldKind(
    checker: ts.TypeChecker,
    member: ts.Type,
):
    | "number"
    | "string"
    | "boolean"
    | "bigint"
    | "array"
    | "function"
    | "object"
    | "dynamic" {
    const kind = valueKindOf(member);
    switch (kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            return kind;
        case "object":
            if (checker.isArrayType(member) || checker.isTupleType(member))
                return "array";
            return callSignatures(checker, member, "exact").length > 0 &&
                member.getProperties().length === 0
                ? "function"
                : "object";
        default:
            return "dynamic";
    }
}

/** Whether a type may be null, undefined, both or neither. */
function absentOf(type: ts.Type): "none" | "null" | "undefined" | "both" {
    let hasNull = false;
    let hasUndefined = false;
    for (const member of unionMembers(type)) {
        const kind = valueKindOf(member);
        if (kind === "null") hasNull = true;
        else if (kind === "undefined" || kind === "void") hasUndefined = true;
    }
    return hasNull && hasUndefined
        ? "both"
        : hasNull
          ? "null"
          : hasUndefined
            ? "undefined"
            : "none";
}

/** Whether the class of a layout's objects (or a base) declares an accessor `name`. */
function classAccessor(layout: IrLayout, name: string): boolean {
    for (let cls = layout.class; cls; cls = cls.base)
        if (cls.accessors.has(name)) return true;
    return false;
}

/** The library calls that define or delete properties of their first argument. */
const PROPERTY_DEFINING_INTRINSICS: ReadonlySet<string> = new Set([
    "Object.assign",
    "Object.defineProperty",
    "Object.defineProperties",
    "Object.setPrototypeOf",
    "Object.freeze",
    "Object.seal",
    "Object.preventExtensions",
    "Reflect.set",
    "Reflect.defineProperty",
    "Reflect.deleteProperty",
    "Reflect.setPrototypeOf",
]);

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
    const absent = (value: IrExpression): boolean => {
        const read = unview(value);
        return (
            read.kind === "constant" &&
            (read.value === null || read.value === undefined)
        );
    };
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
