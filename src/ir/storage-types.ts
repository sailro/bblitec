import ts from "typescript";
import { site } from "./print.js";
import {
    arrayElementType,
    inheritsFrom,
    callSignatures,
    nullability,
    presentMembers,
    valueKindOf,
} from "../compiler/type-facts.js";
import {
    classMethod,
    type IrBinaryOperator,
    type IrClass,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLogicalOperator,
    type IrProgram,
    type IrRepresentation,
    localInitializer,
    unview,
} from "./model.js";
// Read at call time only: intrinsics.ts reaches storage.ts through its imports.
import {
    NATIVE_MAP_INTRINSICS,
    nativeArrayCallbackIndex,
} from "./intrinsics.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import type { HandleKind } from "../compiler/data-types/model.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import {
    DOM_PLATFORM_HANDLES,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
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

export type Absent = "none" | "null" | "undefined" | "both";

/**
 * What a value can be, as the analysis tracks it: an object of a layout, a
 * function the program defines, or an array created at a site.
 */
export type Allocation =
    | IrLayout
    | IrFunction
    | ArraySite
    | MapSite
    | SetSite
    | DictionarySite
    | TypedSite
    | JsonSite
    | PromiseSite
    | EntriesArraySite
    | EntriesSite;

/** What a native array or map holds: one primitive kind, one native group's values, or a variant. */
export type NativeElement =
    | { readonly kind: "held"; readonly representation: IrRepresentation }
    | { readonly kind: "group"; readonly group: Allocation }
    | {
          readonly kind: "optional";
          readonly absent: "undefined";
          readonly value: NativeElement;
      }
    | {
          readonly kind: "variant";
          readonly members: readonly (
              | {
                    readonly kind: "held";
                    readonly representation: IrRepresentation;
                }
              | { readonly kind: "group"; readonly group: Allocation }
          )[];
          readonly absent: "none" | "null" | "undefined" | "both";
      };

/**
 * A native struct's field: a native group's value, a value held as its
 * stores hold it (`fieldHeldKey`), or a dynamic value.
 */
export type NativeField =
    | {
          readonly name: string;
          readonly kind: "value";
          /** What its stores give, by `fieldHeldKey` (`IrStorage.report`). */
          readonly stores: readonly string[];
          /** A literal-only field lacked by some literal and never written anywhere. */
          readonly neverSet?: true;
      }
    | {
          readonly name: string;
          readonly kind: "held";
          readonly representation: IrRepresentation;
      }
    | {
          readonly name: string;
          readonly kind: "group";
          readonly group: Allocation;
      };

/**
 * The allocations native code holds (`analyzeNativeAllocations`): each one's
 * group (the struct or the typed array it shares), each array group's
 * elements, each struct group's fields.
 */
export interface NativeGroups {
    readonly groups: ReadonlyMap<Allocation, Allocation>;
    readonly elements: ReadonlyMap<ElementSite, NativeElement>;
    structFields: ReadonlyMap<IrLayout, readonly NativeField[]>;
    /** Re-resolves native struct and tuple fields against the current representations. */
    readonly resolveStructFields: () => Map<IrLayout, NativeField[]>;
    /** A struct group's absent value, where a place may hold none. */
    readonly absents: ReadonlyMap<IrLayout, "null" | "undefined">;
    /** Whether any layout in `layouts` may lack `name` when constructed (omitted or conditionally spread). */
    readonly lacked: (layouts: readonly IrLayout[], name: string) => boolean;
    /** A map group's keys, or a set group's members: all strings, all numbers, or weak object keys. */
    readonly keys: ReadonlyMap<MapSite, "string" | "number" | "weak">;
    /** The locals holding a closure every read calls directly. */
    readonly calledLocals: ReadonlySet<import("./model.js").IrLocal>;
    /** Why each allocation held dynamically is: the rule and the site that decided it. */
    readonly dynamic: ReadonlyMap<Allocation, string>;
    /** Each tuple group's struct, one field per index (`tupleOf`). */
    readonly tuples: ReadonlyMap<ArraySite, IrLayout>;
    /** Closed-set polymorphic method dispatch targets per call site. */
    readonly closedMethodCalls: ReadonlyMap<
        IrExpression,
        readonly import("./model.js").IrClosedMethodTarget[]
    >;
    /** Single-target closed method calls proven sealed (direct dispatch without MethodCache). */
    readonly sealedMethodCalls: ReadonlySet<IrExpression>;
    /** Functions only invoked through closed-set method dispatch. */
    readonly closedMethodOnly: ReadonlySet<IrFunction>;
    /** Functions proven never invoked dynamically (direct/closed calls only, even if boxed as a value). */
    readonly neverCalledDynamically: ReadonlySet<IrFunction>;
    /** Functions reachable at run time (direct/closed calls from entry, or potentially invoked dynamically). */
    readonly reachableFunctions: ReadonlySet<IrFunction>;
    /** Literal-field closure targets of closed-set method calls (need tagged closures). */
    readonly closedMethodClosures: ReadonlySet<IrFunction>;
    /** Speculative guarded closure targets for open method calls (never feed back into representation). */
    readonly speculativeMethodCalls: ReadonlyMap<
        IrExpression,
        readonly import("./model.js").IrClosedMethodTarget[]
    >;
    /** Speculative guarded closure targets for calls of a function value (never feed back into representation). */
    readonly speculativeValueCalls: ReadonlyMap<
        IrExpression,
        readonly import("./model.js").IrClosedMethodTarget[]
    >;
    /** Closure targets of speculative guarded calls, of a method or of a function value (need tagged closures, dynamic wrapper kept). */
    readonly speculativeClosures: ReadonlySet<IrFunction>;
    /** Async functions whose calls settle a native `bbl::js::Promise<T>`. */
    readonly settledAsync: ReadonlySet<IrFunction>;
    /** Each native promise group's settled element kind. */
    readonly promises: ReadonlyMap<PromiseSite, NativeElement>;
    /** Places that may hold values untracked by the native allocation analysis. */
    readonly untrackedPlaces: ReadonlySet<FlowNode>;
    /** Places holding a native tagged variant of multiple native kinds or native + primitives. */
    readonly variantPlaces: ReadonlySet<FlowNode>;
    /** Multi-closure groups unified into typed `bbl::js::FunctionRef<R(Args...)>` signatures. */
    readonly functionRefs: ReadonlyMap<
        IrFunction,
        {
            readonly id: number;
            readonly parameters: readonly NativeElement[];
            readonly result: NativeElement;
        }
    >;
    /** Layouts reshaped after creation, refined with whole-program untracked/escape analysis. */
    readonly reshaped: ReadonlyMap<IrLayout, string>;
}

/** The `type` of a binary view site that is a DataView, not a typed array. */
export const DATA_VIEW = "DataView";

/**
 * A binary view the program creates: a typed array of C++ elements
 * `type`, or a DataView (`type` `DATA_VIEW`).
 */
export interface TypedSite {
    readonly kind: "typed-site";
    readonly node: ts.Node;
    readonly type: string;
    readonly element: FlowNode;
}

/** A `Map` or `WeakMap` the program creates empty: `element` its values. */
export interface MapSite {
    readonly kind: "map-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
    readonly weak?: true;
}

/**
 * A `Set` the program creates, empty or from an iterable (`new Set(values)`):
 * `element` its members (primitives, native structs, containers, or handles).
 */
export interface SetSite {
    readonly kind: "set-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/**
 * An empty object literal its type keys by strings (`Record<string, V>`,
 * an index signature): a dictionary of its own properties, `element` their
 * values.
 */
export interface DictionarySite {
    readonly kind: "dictionary-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/** Parsed JSON data the program creates (`JSON.parse(text)`), held natively as `bbl::js::JsonValue`. */
export interface JsonSite {
    readonly kind: "json-site";
    readonly node: ts.Node;
}

/** A promise returned by a direct call to an async function, held natively as `bbl::js::Promise<T>`. */
export interface PromiseSite {
    readonly kind: "promise-site";
    readonly node: ts.Node;
    readonly function: IrFunction;
    readonly element: FlowNode;
}

/** A `[key, value]` pair inside an `Object.entries(obj)` result, tracking flow of `obj`'s field values. */
export interface EntriesSite {
    readonly kind: "entries-site";
    readonly node: ts.Node;
    readonly value: FlowNode;
}

/** The dynamic array returned by `Object.entries(obj)`, tracking flow of its `[key, value]` pairs. */
export interface EntriesArraySite {
    readonly kind: "entries-array-site";
    readonly node: ts.Node;
    readonly pair: EntriesSite;
    readonly pairNode: FlowNode;
}

/** A container whose elements the analysis follows: an array, a map's values, a dictionary's, or a set's. */
export type ElementSite = ArraySite | MapSite | DictionarySite | SetSite;

/** An array the program creates: a literal, or an intrinsic's result. */
export interface ArraySite {
    readonly kind: "array-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
    /** Per-index element slots for non-spread array literals (supports native object tuples). */
    slots?: Map<number, FlowNode>;
}

/**
 * A set of allocations that flow into one place, and the constraints that
 * fire when it grows: copies into other nodes, and the property, element and
 * call rules that read what the set holds.
 */
export class FlowNode {
    /** Insertion order is observable in group selection and diagnostics. */
    readonly values: Allocation[] = [];
    /** Membership index for wide sets, keyed by this flow analysis's allocation IDs. */
    membership?: number[];
    /** Last allocation checked against this monotonically growing index. */
    lastAllocationId = -1;
    targets?: Set<FlowNode>;
    rules?: ((value: Allocation) => void)[];

    /** Prove containment for indexed sets only; small sets use the ordinary walk. */
    coveredBy(bits: readonly number[] | undefined): boolean {
        if (!bits || !this.membership) return false;
        for (let i = 0; i < this.membership.length; ++i)
            if ((this.membership[i] ?? 0) & ~(bits[i] ?? 0)) return false;
        return true;
    }
}

export const isLayout = (value: Allocation): value is IrLayout =>
    "fields" in value;

export const isFunction = (value: Allocation): value is IrFunction =>
    "body" in value;

export const isArraySite = (value: Allocation): value is ArraySite =>
    "kind" in value && value.kind === "array-site";

export const isMapSite = (value: Allocation): value is MapSite =>
    "kind" in value && value.kind === "map-site";

export const isTypedSite = (value: Allocation): value is TypedSite =>
    "kind" in value && value.kind === "typed-site";

export const isSetSite = (value: Allocation): value is SetSite =>
    "kind" in value && value.kind === "set-site";

export const isDictionarySite = (value: Allocation): value is DictionarySite =>
    "kind" in value && value.kind === "dictionary-site";

export const isJsonSite = (value: Allocation): value is JsonSite =>
    "kind" in value && value.kind === "json-site";

export const isPromiseSite = (value: Allocation): value is PromiseSite =>
    "kind" in value && value.kind === "promise-site";

export const isEntriesSite = (value: Allocation): value is EntriesSite =>
    "kind" in value && value.kind === "entries-site";

export const isEntriesArraySite = (
    value: Allocation,
): value is EntriesArraySite =>
    "kind" in value && value.kind === "entries-array-site";

/**
 * The array methods that call their callback with each element, with the
 * analyses that follow each: `element`, the handle a callback's first
 * parameter takes from the elements; `tracked`, the native receiver a call
 * keeps tracked. The non-invoking pass follows them all.
 */
const ELEMENT_CALLBACK_METHODS = [
    { method: "forEach", element: true, tracked: true },
    { method: "map", element: true, tracked: true },
    { method: "filter", element: true, tracked: true },
    { method: "some", element: true, tracked: true },
    { method: "every", element: true, tracked: true },
    { method: "find", element: true, tracked: true },
    { method: "findIndex", element: true, tracked: true },
    { method: "flatMap", element: true, tracked: false },
    { method: "findLast", element: false, tracked: false },
    { method: "findLastIndex", element: false, tracked: false },
] as const;

const elementCallbacks = (
    follows: (row: (typeof ELEMENT_CALLBACK_METHODS)[number]) => boolean,
): ReadonlySet<string> =>
    new Set(
        ELEMENT_CALLBACK_METHODS.filter(follows).map(
            ({ method }) => `Array.prototype.${method}`,
        ),
    );

/** Every array method whose callback is called with each element. */
export const CALLBACK_RECEIVER_INTRINSICS = elementCallbacks(() => true);
/** The ones whose callback's first parameter takes the element's handle. */
export const ELEMENT_CALLBACKS = elementCallbacks(({ element }) => element);
/** The ones that keep a tracked native receiver tracked. */
export const TRACKED_ELEMENT_CALLBACKS = elementCallbacks(
    ({ tracked }) => tracked,
);

export const isElementSite = (value: Allocation): value is ElementSite =>
    isArraySite(value) ||
    isMapSite(value) ||
    isDictionarySite(value) ||
    isSetSite(value);

/** An allocation and where the program makes it (`IrStorage.report`). */
export function describeAllocation(value: Allocation): string {
    return isLayout(value)
        ? `${value.class ? `class ${value.class.name}` : "object literal"} at ${site(value.site)}`
        : isFunction(value)
          ? `closure ${value.name || "(anonymous)"} at ${site(value.declaration)}`
          : `${isArraySite(value) ? "array" : isMapSite(value) ? "map" : isSetSite(value) ? "set" : isDictionarySite(value) ? "dictionary" : isJsonSite(value) ? "json" : isPromiseSite(value) ? "promise" : isEntriesArraySite(value) ? "Object.entries array" : isEntriesSite(value) ? "Object.entries pair" : value.type === DATA_VIEW ? "DataView" : "typed array"} at ${site(value.node)}`;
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

/**
 * Whether `expr` spreads no own properties in JavaScript (`{}`, `null`,
 * `undefined`, booleans, numbers).
 */
export function isNoOpSpreadSource(expr: IrExpression): boolean {
    const value = unview(expr);
    if (value.kind === "object" && value.fields.length === 0) return true;
    if (
        value.kind === "constant" &&
        (value.value === null ||
            value.value === undefined ||
            typeof value.value === "boolean" ||
            typeof value.value === "number")
    )
        return true;
    return false;
}

/**
 * Unwraps conditional/logical object-spread expressions (`...(c ? a : b)`,
 * `...(c && a)`, `...(a ?? b)`) into the concrete source expressions whose
 * fields may actually be copied, omitting no-op branches (`{}`, `false`,
 * `null`, `undefined`, numbers).
 */
export function spreadBranches(expr: IrExpression): readonly IrExpression[] {
    const value = unview(expr);
    if (isNoOpSpreadSource(value)) return [];
    if (value.kind === "conditional") {
        return [
            ...spreadBranches(value.then),
            ...spreadBranches(value.otherwise),
        ];
    }
    if (value.kind === "logical" && value.operator === "&&") {
        // Every falsy JS value spreads zero own properties.
        return spreadBranches(value.right);
    }
    if (value.kind === "logical" && value.operator === "??") {
        return [...spreadBranches(value.left), ...spreadBranches(value.right)];
    }
    return [expr];
}

/** A call's `Map.prototype` or `WeakMap.prototype` method name and receiver, where it may be one. */
export function mapMethodCall(call: IrExpression & { kind: "call" }):
    | {
          readonly name: string;
          readonly receiver: IrExpression;
          readonly weak?: boolean;
      }
    | undefined {
    const callee = call.callee;
    if (callee.kind === "intrinsic" && callee.receiver) {
        if (callee.name.startsWith("Map.prototype."))
            return {
                name: callee.name.slice("Map.prototype.".length),
                receiver: callee.receiver,
                weak: false,
            };
        if (callee.name.startsWith("WeakMap.prototype."))
            return {
                name: callee.name.slice("WeakMap.prototype.".length),
                receiver: callee.receiver,
                weak: true,
            };
        return undefined;
    }
    return callee.kind === "method"
        ? { name: callee.name, receiver: callee.receiver }
        : undefined;
}

/**
 * A `for...of` or `new Set(...)` iterable that is a map's `keys()`/`values()`
 * or a set's `values()`/`keys()`: the collection and which part each step gives.
 */
export function mapIteration(iterable: IrExpression):
    | {
          readonly receiver: IrExpression;
          readonly part: "keys" | "values" | "members";
      }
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
              : call.callee.name === "Set.prototype.values" ||
                  call.callee.name === "Set.prototype.keys"
                ? "members"
                : undefined;
    return part && { receiver: call.callee.receiver, part };
}

/** The argument of `Object.entries(object)`, when called with one non-spread argument. */
export function objectEntriesOf(
    iterable: IrExpression,
): IrExpression | undefined {
    const call = unview(iterable);
    return call.kind === "call" &&
        call.callee.kind === "intrinsic" &&
        call.callee.name === "Object.entries" &&
        !call.callee.receiver &&
        call.arguments.length === 1 &&
        !call.arguments[0]!.spread
        ? call.arguments[0]!.value
        : undefined;
}

/** Whether native code spells a `Map.prototype` method of this name over a native map. */
export function nativeMapMethod(name: string): boolean {
    return NATIVE_MAP_INTRINSICS.has(`Map.prototype.${name}`);
}

/** Whether native code spells a `WeakMap.prototype` method of this name over a native weak map. */
export function nativeWeakMapMethod(name: string): boolean {
    return NATIVE_MAP_INTRINSICS.has(`WeakMap.prototype.${name}`);
}

/** Whether `value` is a literal `{ length: n }` object used as `Array.from`'s first argument. */
export function isLengthOnlyObject(
    value: IrExpression | undefined,
): value is IrExpression & { readonly kind: "object" } {
    const read = value && unview(value);
    return (
        read?.kind === "object" &&
        read.layout.fields.length === 1 &&
        read.layout.fields[0]!.name === "length"
    );
}

/**
 * Extracts `[key, value]` pairs from a literal `[[k1, v1], [k2, v2], ...]`
 * passed to `new Map(...)`, or undefined for any other expression.
 */
export function mapEntryPairs(
    value: IrExpression | undefined,
): readonly (readonly [IrExpression, IrExpression])[] | undefined {
    const read = value && unview(value);
    if (!read || read.kind !== "array") return undefined;
    const pairs: (readonly [IrExpression, IrExpression])[] = [];
    for (const entry of read.elements) {
        if (entry.spread) return undefined;
        const pair = unview(entry.value);
        if (
            pair.kind !== "array" ||
            pair.elements.length !== 2 ||
            pair.elements[0]!.spread ||
            pair.elements[1]!.spread
        )
            return undefined;
        pairs.push([pair.elements[0]!.value, pair.elements[1]!.value]);
    }
    return pairs;
}

/**
 * The function a native array operation calls directly with each element
 * (its index second, or `(acc, element, index)` for `reduce`/`reduceRight`):
 * a closure the call creates (or a plain module function), passed to an array
 * method, `Set.prototype.forEach`, or `Array.from(source, f)`.
 */
export function directCallback(
    call: IrExpression & { kind: "call" },
): IrFunction | undefined {
    const callee = call.callee;
    if (callee.kind !== "intrinsic") return undefined;
    const isReduce =
        callee.receiver !== undefined &&
        (callee.name === "Array.prototype.reduce" ||
            callee.name === "Array.prototype.reduceRight");
    if (isReduce && (call.arguments.length !== 2 || call.arguments[1]!.spread))
        return undefined;
    const index =
        callee.name === "Array.from" &&
        call.arguments.length === 2 &&
        !call.arguments[0]?.spread
            ? 1
            : callee.receiver &&
                callee.name === "Set.prototype.forEach" &&
                call.arguments.length === 1
              ? 0
              : callee.receiver
                ? nativeArrayCallbackIndex(callee.name)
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
    const maxParams = isReduce ? 3 : 2;
    return !fn.async &&
        !fn.generator &&
        fn.parameters.length <= maxParams &&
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
/** The members' type of a `Set` / `ReadonlySet` type, or undefined for another type. */
export function setMemberType(
    checker: ts.TypeChecker,
    type: ts.Type,
): ts.Type | undefined {
    const set = checker.getNonNullableType(type);
    const name = set.getSymbol()?.getName();
    return name === "Set" || name === "ReadonlySet"
        ? checker.getTypeArguments(set as ts.TypeReference)[0]
        : undefined;
}

/** Each class by its declaration: the first the program holds for it. */
export function classesByDeclaration(
    program: IrProgram,
): Map<ts.Node, IrClass> {
    const classes = new Map<ts.Node, IrClass>();
    for (const cls of program.classes)
        if (!classes.has(cls.declaration)) classes.set(cls.declaration, cls);
    return classes;
}

/**
 * The class whose instance an arrow function's lexical `this` refers to,
 * or undefined if the arrow is outside a class, inside a static member, or
 * nested inside a non-arrow function that rebinds `this`. `classes` is the
 * program's `classesByDeclaration`.
 */
export function enclosingClassOfArrow(
    fn: IrFunction,
    classes: ReadonlyMap<ts.Node, IrClass>,
): IrClass | undefined {
    if (fn.owner || !ts.isArrowFunction(fn.declaration)) return undefined;
    let prev: ts.Node = fn.declaration;
    for (let at: ts.Node | undefined = prev.parent; at;) {
        if (ts.isArrowFunction(at)) {
            prev = at;
            at = at.parent;
            continue;
        }
        if (ts.isClassStaticBlockDeclaration(at)) return undefined;
        if (
            ts.isMethodDeclaration(at) ||
            ts.isConstructorDeclaration(at) ||
            ts.isGetAccessorDeclaration(at) ||
            ts.isSetAccessorDeclaration(at) ||
            ts.isPropertyDeclaration(at)
        ) {
            if (at.parent && ts.isClassLike(at.parent)) {
                // Computed member names evaluate in the enclosing scope before the class exists.
                if ("name" in at && at.name === prev) {
                    prev = at.parent;
                    at = at.parent.parent;
                    continue;
                }
                if (
                    ts.canHaveModifiers(at) &&
                    ts
                        .getModifiers(at)
                        ?.some(
                            (mod) => mod.kind === ts.SyntaxKind.StaticKeyword,
                        )
                )
                    return undefined;
                prev = at;
                at = at.parent;
                continue;
            }
            return undefined;
        }
        if (ts.isClassLike(at)) {
            if (ts.isClassElement(prev)) return classes.get(at);
            // Heritage clauses (`extends`) and decorators evaluate in the enclosing scope.
            prev = at;
            at = at.parent;
            continue;
        }
        if (ts.isFunctionLike(at)) return undefined;
        prev = at;
        at = at.parent;
    }
    return undefined;
}

export function dictionaryValueType(
    checker: ts.TypeChecker,
    node: ts.Node,
): ts.Type | undefined {
    if (!ts.isObjectLiteralExpression(node)) return undefined;
    const type = checker.getContextualType(node);
    if (!type) return undefined;
    const nonNullable = checker.getNonNullableType(type);
    const indexType = checker.getIndexInfoOfType(
        nonNullable,
        ts.IndexKind.String,
    )?.type;
    if (!indexType) return undefined;
    // A mixed type (`{ [k: string]: unknown; id: number }`) with named
    // properties keeps layout/struct lowering when non-empty.
    if (
        node.properties.length > 0 &&
        checker.getPropertiesOfType(nonNullable).length > 0
    )
        return undefined;
    return indexType;
}

/** Whether a representation holds its value unboxed (a primitive, or a non-undefined primitive variant). */
export function unboxed(representation: IrRepresentation): boolean {
    if (["number", "string", "boolean", "bigint"].includes(representation.kind))
        return true;
    return (
        representation.kind === "variant" &&
        (representation.absent === "none" ||
            representation.absent === "null") &&
        representation.members.every((member) =>
            ["number", "string", "boolean", "bigint"].includes(member.kind),
        )
    );
}

/** Whether a type's non-nullish members can include a given allocation (for narrowing a variant). */
export function matchesNarrowedType(
    checker: ts.TypeChecker,
    allocation: Allocation,
    type: ts.Type,
    fieldsOf: (layout: IrLayout) => readonly string[],
): boolean {
    if ((type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0)
        return true;
    const present = presentMembers(type);
    if (present.length === 0) return false;
    return present.some((member) => {
        if (isLayout(allocation)) {
            if (heldKind(checker, member) !== "object") return false;
            if (allocation.class) {
                const classSymbol = allocation.class.declaration.name
                    ? checker.getSymbolAtLocation(
                          allocation.class.declaration.name,
                      )
                    : undefined;
                if (
                    classSymbol &&
                    member.getSymbol() &&
                    (member.getSymbol()!.flags & ts.SymbolFlags.Class) !== 0
                )
                    return member.getSymbol() === classSymbol;
            }
            const layoutFieldNames = new Set(fieldsOf(allocation));
            const requiredProps = member
                .getProperties()
                .filter((prop) => (prop.flags & ts.SymbolFlags.Optional) === 0);
            return requiredProps.every((prop) => {
                const name = prop.getName();
                return (
                    layoutFieldNames.has(name) ||
                    (allocation.class !== undefined &&
                        (classMethod(allocation.class, name) !== undefined ||
                            allocation.class.accessors.has(name)))
                );
            });
        }
        if (isArraySite(allocation))
            return heldKind(checker, member) === "array";
        if (isMapSite(allocation))
            return (
                member.getSymbol()?.getName() ===
                (allocation.weak ? "WeakMap" : "Map")
            );
        if (isSetSite(allocation))
            return member.getSymbol()?.getName() === "Set";
        if (isDictionarySite(allocation))
            return heldKind(checker, member) === "object";
        if (isTypedSite(allocation)) {
            const symName = member.getSymbol()?.getName() ?? "";
            return allocation.type === DATA_VIEW
                ? symName === "DataView"
                : symName !== "" &&
                      member.getSymbol() !== undefined &&
                      heldKind(checker, member) === "object";
        }
        if (isPromiseSite(allocation))
            return member.getSymbol()?.getName() === "Promise";
        if (isFunction(allocation))
            return heldKind(checker, member) === "function";
        if (isJsonSite(allocation))
            return (
                nativeHandleKind(member, false) === undefined &&
                pinnedResourceValueKind(member) === undefined
            );
        return true;
    });
}

/** Primitive kinds in a type's non-nullish members (e.g. `["number", "string"]` for `Box | number | string`). */
export function primitiveUnionMembers(
    checker: ts.TypeChecker,
    type: ts.Type,
): readonly ("number" | "string" | "boolean" | "bigint")[] {
    const found = new Set<"number" | "string" | "boolean" | "bigint">();
    for (const member of presentMembers(type)) {
        const k = heldKind(checker, member);
        if (
            k === "number" ||
            k === "string" ||
            k === "boolean" ||
            k === "bigint"
        )
            found.add(k);
    }
    return [...found].sort();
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
export function storesValue(assign: {
    readonly operator?: IrBinaryOperator | IrLogicalOperator;
}): boolean {
    return (
        assign.operator === undefined ||
        assign.operator === "&&" ||
        assign.operator === "||" ||
        assign.operator === "??"
    );
}

class RepresentationCache {
    readonly held = new WeakMap<ts.Type, IrRepresentation>();
    readonly active = new Set<ts.Type>();
}

const representationCache = new WeakMap<
    ts.TypeChecker,
    [RepresentationCache, RepresentationCache]
>();

/** Whether `type` is statically guaranteed to hold a non-nullish number. */
export function isStaticNumberType(type: ts.Type): boolean {
    if (absentOf(type) !== "none") return false;
    const present = presentMembers(type);
    return (
        present.length > 0 &&
        present.every((member) => valueKindOf(member) === "number")
    );
}

/** How a checked type is held, before the allocation analysis narrows it. */
export function representationOf(
    checker: ts.TypeChecker,
    type: ts.Type,
    bakedVideos = false,
): IrRepresentation {
    let pair = representationCache.get(checker);
    if (!pair)
        representationCache.set(
            checker,
            (pair = [new RepresentationCache(), new RepresentationCache()]),
        );
    const { held, active } = pair[bakedVideos ? 1 : 0];
    const cached = held.get(type);
    if (cached) return cached;
    if (active.has(type)) {
        // A recursive array or call signature has no finite value type.
        // Box the whole cycle, independent of which member was asked first.
        const cycle = [...active];
        const boxed = { kind: "dynamic" } as const;
        for (const member of cycle.slice(cycle.indexOf(type)))
            held.set(member, boxed);
        return boxed;
    }
    active.add(type);
    try {
        const computed = computeRepresentationOf(checker, type, bakedVideos);
        const result = held.get(type) ?? computed;
        held.set(type, result);
        return result;
    } finally {
        active.delete(type);
    }
}

function computeRepresentationOf(
    checker: ts.TypeChecker,
    type: ts.Type,
    bakedVideos: boolean,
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
    const absent = absentOf(type);
    const present = presentMembers(type);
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
    if (kinds.size !== 1) {
        const primitiveKinds = [...kinds].filter(
            (k): k is "number" | "string" | "boolean" | "bigint" =>
                k === "number" ||
                k === "string" ||
                k === "boolean" ||
                k === "bigint",
        );
        if (
            primitiveKinds.length === kinds.size &&
            primitiveKinds.length >= 2
        ) {
            primitiveKinds.sort();
            return {
                kind: "variant",
                members: primitiveKinds.map((kind) => ({ kind })),
                absent,
            };
        }
        return { kind: "dynamic" };
    }
    const kind = [...kinds][0]!;
    switch (kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            // An absent one of one kind (null, or undefined) is optional;
            // both null and undefined is a tagged variant.
            return absent === "none"
                ? { kind }
                : absent === "both"
                  ? { kind: "variant", members: [{ kind }], absent: "both" }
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
 * (`domAudioHandleKind`; except media elements), or a DOM node's retained UI
 * element (`isUiElementHandleType`). An element's class list, style
 * declaration and dataset are its element's handle too: their operations
 * take the element.
 */
const nativeHandleCache: [
    WeakMap<ts.Type, HandleKind | null>,
    WeakMap<ts.Type, HandleKind | null>,
] = [new WeakMap(), new WeakMap()];

function nativeHandleKind(
    type: ts.Type,
    bakedVideos: boolean,
): HandleKind | undefined {
    const cache = nativeHandleCache[bakedVideos ? 1 : 0];
    const cached = cache.get(type);
    if (cached !== undefined) return cached ?? undefined;
    const computed = computeNativeHandleKind(type, bakedVideos);
    cache.set(type, computed ?? null);
    return computed;
}

function computeNativeHandleKind(
    type: ts.Type,
    bakedVideos: boolean,
): HandleKind | undefined {
    const engine = engineHandleKind(type);
    if (engine || !type.symbol) return engine;
    // A program declaring a bounded video producer holds the videos
    // generation bakes (`programBakesVideos`).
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
        audio === "audio-buffer" ||
        audio === "media-stream" ||
        audio === "media-stream-track"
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
 * The one engine object kind a type's present members name, a native
 * handle's (`nativeHandleKind`, a DOM element's included) or a resource
 * value's (`SpriteRenderer | null`, `HTMLElement | null`), if one.
 */
const presentEngineHandleCache = new WeakMap<
    ts.Type,
    EngineObjectKind | null
>();

export function presentEngineHandleKind(
    type: ts.Type,
): EngineObjectKind | undefined {
    const cached = presentEngineHandleCache.get(type);
    if (cached !== undefined) return cached ?? undefined;
    const kinds = new Set(
        presentMembers(type).map(
            (member) =>
                nativeHandleKind(member, false) ??
                pinnedResourceValueKind(member),
        ),
    );
    const [kind] = kinds;
    const result = kinds.size === 1 ? kind : undefined;
    presentEngineHandleCache.set(type, result ?? null);
    return result;
}

/**
 * The engine object a type is: a pinned handle type, a pinned interface
 * extending one (`ArcRotateCamera` is a `Camera`), or an intersection one
 * engine object type of which narrows (`Mesh & { morphTargets?: unknown }`).
 */
const engineHandleCache = new WeakMap<ts.Type, HandleKind | null>();

export function engineHandleKind(type: ts.Type): HandleKind | undefined {
    const cached = engineHandleCache.get(type);
    if (cached !== undefined) return cached ?? undefined;
    const computed = computeEngineHandleKind(type);
    engineHandleCache.set(type, computed ?? null);
    return computed;
}

function computeEngineHandleKind(type: ts.Type): HandleKind | undefined {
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

/** Each program function's place in its program's list, by the list (`functionIndex`). */
const functionIndexes = new WeakMap<
    readonly IrFunction[],
    ReadonlyMap<IrFunction, number>
>();

/** A program function's place in the program's list; -1 for another function. */
export function functionIndex(program: IrProgram, fn: IrFunction): number {
    let index = functionIndexes.get(program.functions);
    if (!index) {
        index = new Map(program.functions.map((each, at) => [each, at]));
        functionIndexes.set(program.functions, index);
    }
    return index.get(fn) ?? -1;
}

/** Whether a type may be null, undefined, both or neither. */
export function absentOf(type: ts.Type): Absent {
    const { null: hasNull, undefined: hasUndefined } = nullability(type);
    return hasNull && hasUndefined
        ? "both"
        : hasNull
          ? "null"
          : hasUndefined
            ? "undefined"
            : "none";
}

/** Whether the class of a layout's objects (or a base) declares an accessor `name`. */
export function classAccessor(layout: IrLayout, name: string): boolean {
    for (let cls = layout.class; cls; cls = cls.base)
        if (cls.accessors.has(name)) return true;
    return false;
}
