import { typeInCopy } from "./specialize.js";
import ts from "typescript";
import { site } from "./site.js";
import {
    arrayElementType,
    inheritsFrom,
    callSignatures,
    isOpenType,
    presentMembers,
    PRIMITIVE_KINDS,
    unionMembers,
    valueKindOf,
    absentOf,
    untyped,
    type Absent,
} from "../compiler/type-facts.js";
import {
    classMethod,
    type IrBinaryOperator,
    type IrClass,
    type IrExpression,
    type IrArgument,
    type IrFunction,
    type IrLayout,
    type IrLogicalOperator,
    type IrProgram,
    type IrRepresentation,
    localInitializer,
    unview,
    ITERATOR_FIELD,
    isSymbolKey,
} from "./model.js";
import { primitiveType } from "./effects.js";
import { ELEMENT_CALLBACK_ROLES } from "./element-callbacks.js";
import { outermostWrapper, keyIndex } from "../compiler/syntax.js";
// Read at call time only: intrinsics.ts reaches storage.ts through its imports.
import {
    NATIVE_MAP_INTRINSICS,
    nativeArrayCallbackIndex,
} from "./intrinsics.js";
import {
    pinnedHandleKind,
    pinnedResourceValueKind,
} from "../compiler/data-types/pinned-handles.js";
import type { HandleKind } from "../compiler/data-types/handle-kinds.js";
import type { EngineObjectKind } from "../compiler/data-types/handles.js";
import {
    DOM_PLATFORM_HANDLES,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
import { helperHandleRead } from "../compiler/properties.js";
import {
    declaredIn,
    declaredInDefaultLibrary,
    declaredInDomLibrary,
    isHostClass,
    libraryName,
} from "../compiler/symbols.js";
import { isUiElementHandleType } from "../compiler/data-types/dom-handles.js";
import {
    domAudioHandleKind,
    platformHandleKind,
} from "../compiler/data-types.js";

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
    | EntriesSite
    | IteratorSite;

/** What a native array or map holds: one primitive kind, one native group's values, or a variant. */
export type NativeElement =
    | { readonly kind: "held"; readonly representation: IrRepresentation }
    | { readonly kind: "group"; readonly group: Allocation }
    | {
          readonly kind: "optional";
          readonly absent: Exclude<Absent, "none">;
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
          /** How it is held if each dynamic value stored in it is what its type says. */
          readonly typed?: IrRepresentation;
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
    /** The struct groups whose objects keep their own keys (`IrNativeStruct.keyed`). */
    readonly keyedRoots: ReadonlySet<Allocation>;
    /** The groups plain data may be read as, and those of what their objects hold. */
    readonly dataRoots: ReadonlySet<Allocation>;
    /** The structs whose objects know whether they are frozen (`IrNativeStruct.frozen`). */
    readonly frozenRoots: ReadonlySet<Allocation>;
    /** Re-resolves native struct and tuple fields against the current representations. */
    readonly resolveStructFields: () => Map<IrLayout, NativeField[]>;
    /**
     * Holds unboxed what the closures of a `FunctionRef` take or give alike,
     * where their signature said a value before the natives were bound;
     * whether any did.
     */
    readonly refineFunctionRefs: () => boolean;
    /** A struct group's absent value, where a place may hold none. */
    readonly absents: ReadonlyMap<IrLayout, "null" | "undefined">;
    /** Whether any layout in `layouts` may lack `name` when constructed (omitted or conditionally spread). */
    readonly lacked: (layouts: readonly IrLayout[], name: string) => boolean;
    /** Whether nothing writes field `name` of objects of `layouts` once they are made. */
    readonly fixed: (layouts: readonly IrLayout[], name: string) => boolean;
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
    /** The optional calls that never run (`IrStorage.uncalled`). */
    readonly uncalled: ReadonlySet<IrExpression>;
    /** Single-target closed method calls proven sealed (direct dispatch without MethodCache). */
    readonly sealedMethodCalls: ReadonlySet<IrExpression>;
    /** Functions only invoked through closed-set method dispatch. */
    readonly closedMethodOnly: ReadonlySet<IrFunction>;
    /** Functions proven never invoked dynamically (direct/closed calls only, even if boxed as a value). */
    readonly neverCalledDynamically: ReadonlySet<IrFunction>;
    /** How many arguments the closures a call reaches take, by those it gives. */
    readonly taken: ReadonlyMap<readonly IrArgument[], number>;
    /** The native functions a dynamic place holds boxed: each has a dynamic form (`IrStorage.boxedFunction`). */
    readonly boxedFunctions: ReadonlySet<IrFunction>;
    /** The functions a native comparison or set tells apart (`IrStorage.identifiedFunction`). */
    readonly comparedFunctions: ReadonlySet<IrFunction>;
    /** The reads of a local boxed for the operation that takes them, the local itself native. */
    readonly boxedReads: ReadonlySet<IrExpression>;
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
    /** The places holding dynamic values, their native allocations boxed, and why (`OpaquePlaces`). */
    readonly opaque: ReadonlyMap<FlowNode, string>;
    /** Each two allocations made one group, and what holds both. */
    readonly unions: readonly (readonly [
        Allocation,
        Allocation,
        FlowNode | string,
    ])[];
    /** Places holding a native tagged variant of multiple native kinds or native + primitives. */
    readonly variantPlaces: ReadonlySet<FlowNode>;
    /** The library calls spelled generically whose new array is converted into a native one. */
    readonly converted: ReadonlySet<IrExpression>;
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

/**
 * A `Map` or `WeakMap` the program creates: `element` its values, and a
 * `Map`'s `keys` held as a set of their own (`SetSite.keys`).
 */
export interface MapSite {
    readonly kind: "map-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
    readonly keys?: SetSite;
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
    /** The keys of the map `node` makes: no allocation of the program's own. */
    readonly keys?: true;
}

/**
 * An empty object literal its type keys by strings (`Record<string, V>`,
 * an index signature): a dictionary of its own properties, `element` their
 * values.
 */
export interface DictionarySite {
    readonly kind: "dictionary-site";
    readonly node: ts.Node;
    /** Its type, where it is one a record of anything is read as. */
    readonly type?: ts.Type;
    readonly element: FlowNode;
}

/** Parsed JSON data the program creates (`JSON.parse(text)`), held natively as `bbl::js::JsonValue`. */
export interface JsonSite {
    readonly kind: "json-site";
    readonly node: ts.Node;
}

/**
 * A promise returned by a direct call to an async function, held natively as
 * `bbl::js::Promise<T>`, or one a library operation makes (`Promise.all`), of
 * no function and held dynamically.
 */
export interface PromiseSite {
    readonly kind: "promise-site";
    readonly node: ts.Node;
    readonly function: IrFunction | undefined;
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

/**
 * An iterator the program holds as a value (`() => map.values()`), or a
 * generator: a library object, which gives `element` to what iterates it.
 */
export interface IteratorSite {
    readonly kind: "iterator-site";
    readonly node: ts.Node;
    readonly element: FlowNode;
}

/** Whether an array is `new Array(length)`, made of holes. */
export const madeOfHoles = ({ node }: ArraySite): boolean =>
    (ts.isNewExpression(node) ||
        // `Array(length)`, as `new Array(length)`.
        (ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === "Array")) &&
    node.arguments?.length === 1;

/** The `made.fill(value)` an array made at `node` is filled whole by as it is made, which gives it back. */
const filledBy = (node: ts.Node): ts.CallExpression | undefined => {
    const { parent } = outermostWrapper(node);
    return parent &&
        ts.isPropertyAccessExpression(parent) &&
        parent.name.text === "fill" &&
        ts.isCallExpression(parent.parent) &&
        parent.parent.expression === parent &&
        parent.parent.arguments.length === 1
        ? parent.parent
        : undefined;
};

/** Whether an array of a length made at `node` is filled whole as it is made. */
export const filledWhole = (node: ts.Node): boolean =>
    filledBy(node) !== undefined;

/** Whether an array made of holes keeps them: none one is filled by as it is made. */
export const keepsHoles = (site: ArraySite): boolean =>
    madeOfHoles(site) && !filledWhole(site.node);

/** A container whose elements the analysis follows: an array, a map's values, a dictionary's, or a set's. */
export type ElementSite = ArraySite | MapSite | DictionarySite | SetSite;

/** An array the program creates: a literal, or an intrinsic's result. */
export interface ArraySite {
    readonly kind: "array-site";
    readonly node: ts.Node;
    /** Its type, where its node does not tell it (`arraySiteType`). */
    readonly type?: ts.Type;
    readonly element: FlowNode;
    /** Per-index element slots for non-spread array literals (supports native object tuples). */
    slots?: Map<number, FlowNode>;
    /** Whether it is one parsed JSON holds, read where a type says it is an array (`ParsedShape`). */
    readonly parsed?: true;
}

/**
 * What a place's type says parsed JSON is there: an array of its type, or an
 * object, which the program's own ones held there too give their struct. The
 * type of an empty array literal says nothing: the place it is stored in
 * takes the document's.
 */
export type ParsedShape =
    | { readonly kind: "empty" }
    | { readonly kind: "array"; readonly type: ts.Type }
    | { readonly kind: "object"; readonly type: ts.Type };

export function parsedShape(
    checker: ts.TypeChecker,
    type: ts.Type,
): ParsedShape | undefined {
    const present = presentMembers(type);
    const array = (member: ts.Type): boolean =>
        checker.isArrayType(member) || checker.isTupleType(member);
    if (present.length === 0) return undefined;
    const held = checker.getNonNullableType(type);
    if (present.every(array)) {
        const element = arrayElementType(checker, held);
        return element && element.flags & ts.TypeFlags.Never
            ? { kind: "empty" }
            : { kind: "array", type: held };
    }
    return present.every(
        (member) =>
            (member.flags &
                (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !==
                0 &&
            valueKindOf(member) === "object" &&
            !array(member) &&
            member.getCallSignatures().length === 0 &&
            (parsedNames(checker, member).size > 0 ||
                checker.getIndexInfosOfType(member).length > 0) &&
            !(
                member.isClassOrInterface() &&
                declaredInDefaultLibrary(member.getSymbol())
            ),
    )
        ? { kind: "object", type: held }
        : undefined;
}

const dataTypes = new WeakMap<ts.Type, boolean>();

/**
 * Whether a type says all of its values: plain data, of primitives, arrays
 * and objects of them. A value the analysis does not follow is read whole as
 * one (`bbl::ir::read_native`). A member may be of a type that says nothing.
 */
export function isDataType(checker: ts.TypeChecker, type: ts.Type): boolean {
    const known = dataTypes.get(type);
    if (known !== undefined) return known;
    // Seen again within itself, a type is data where the rest of it is.
    const within = new Set<ts.Type>();
    const data = (each: ts.Type): boolean => {
        if (within.has(each)) return true;
        within.add(each);
        return unionMembers(each).every((member) => {
            if (PRIMITIVE_KINDS.includes(valueKindOf(member))) return true;
            if (
                (member.flags &
                    (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) ===
                0
            )
                return (
                    (member.flags &
                        (ts.TypeFlags.NonPrimitive |
                            ts.TypeFlags.Instantiable)) ===
                    0
                );
            if (checker.isArrayType(member) || checker.isTupleType(member))
                return checker
                    .getTypeArguments(member as ts.TypeReference)
                    .every(data);
            const symbol = member.getSymbol();
            return (
                member.getCallSignatures().length === 0 &&
                member.getConstructSignatures().length === 0 &&
                !(symbol && symbol.flags & ts.SymbolFlags.Class) &&
                !(
                    member.isClassOrInterface() &&
                    declaredInDefaultLibrary(symbol)
                ) &&
                engineHandleKind(member) === undefined &&
                checker
                    .getPropertiesOfType(member)
                    .every((each) => data(checker.getTypeOfSymbol(each))) &&
                checker
                    .getIndexInfosOfType(member)
                    .every((each) => data(each.type))
            );
        });
    };
    const found = data(type);
    dataTypes.set(type, found);
    return found;
}

const dataLayouts = new WeakMap<IrProgram, Map<ts.Type, IrLayout>>();

/** The layout of the struct plain data is read as where its type is `type`, first for the object `made`. */
export function dataLayout(
    program: IrProgram,
    checker: ts.TypeChecker,
    type: ts.Type,
    made: IrLayout | DictionarySite | { readonly node: ts.Node },
): IrLayout {
    let known = dataLayouts.get(program);
    if (!known) {
        known = new Map();
        dataLayouts.set(program, known);
    }
    let layout = known.get(type);
    if (!layout) {
        layout = {
            id: program.layouts.length,
            site:
                (type.aliasSymbol ?? type.getSymbol())?.declarations?.[0] ??
                ("site" in made ? made.site : made.node).parent,
            kind: "literal",
            fields: [...parsedNames(checker, type)].map((name) => ({
                name,
                type: parsedMemberType(checker, type, name)!,
            })),
            data: type,
        };
        program.layouts.push(layout);
        known.set(type, layout);
    }
    return layout;
}

/** The properties a document of a `ParsedShape`'s type may have: a symbol keys none. */
export function parsedNames(
    checker: ts.TypeChecker,
    type: ts.Type,
): ReadonlySet<string> {
    return new Set(
        unionMembers(type).flatMap((member) =>
            checker
                .getPropertiesOfType(member)
                .map((each) => each.name)
                .filter((name) => !isSymbolKey(name)),
        ),
    );
}

/** The type such a document gives property `name`, or its members under any key without one: the first that names it. */
export function parsedMemberType(
    checker: ts.TypeChecker,
    type: ts.Type,
    name?: string,
): ts.Type | undefined {
    // A key an object of values by number (`Record<number, V>`) has.
    const numbered = name === undefined || keyIndex(name) !== undefined;
    for (const each of [type, ...unionMembers(type)]) {
        const property =
            name === undefined
                ? undefined
                : checker.getPropertyOfType(each, name);
        const member = property
            ? checker.getTypeOfSymbol(property)
            : (checker.getIndexTypeOfType(each, ts.IndexKind.String) ??
              (numbered && !checker.getPropertyOfType(each, "length")
                  ? checker.getIndexTypeOfType(each, ts.IndexKind.Number)
                  : undefined));
        if (member) return member;
    }
    return undefined;
}

/**
 * Whether parsed JSON of `type`, copied into a literal, gives its field
 * `name`: a type that names what the document holds says which of them it
 * may; one it does not name is checked to be absent where it is copied.
 */
export function documentNames(
    checker: ts.TypeChecker,
    type: ts.Type,
    name: string,
): boolean {
    return (
        parsedMemberType(checker, type, name) !== undefined ||
        tellsNoFields(checker, type)
    );
}

/** What an engine object's slot `value` reads holds where empty, by the type it is declared with (`IrStorage.emptySlot`). */
export function emptySlot(
    checker: ts.TypeChecker,
    value: IrExpression,
): "null" | "undefined" | undefined {
    if (absentOf(value.type) !== "none") return undefined;
    const read = unview(value);
    if (read.kind === "local") {
        const initializer = localInitializer(read.local);
        return initializer && emptySlot(checker, initializer);
    }
    if (
        read.kind !== "property" ||
        presentEngineHandleKind(read.object.type) === undefined
    )
        return undefined;
    const slot = parsedMemberType(checker, read.object.type, read.name);
    const absent = slot ? absentOf(slot) : "none";
    if (absent === "none") return undefined;
    // An empty handle boxes as undefined where its slot may be either.
    return absent === "null" ? "null" : "undefined";
}

/** Whether a type tells nothing of the objects it has (`unknown`, one an instantiation decides, `object`, or `never`, which a view alone gives one). */
export function tellsNoFields(checker: ts.TypeChecker, type: ts.Type): boolean {
    const members = presentMembers(type);
    return (
        members.length === 0 ||
        members.some(
            (member) =>
                (member.flags & ts.TypeFlags.InstantiableNonPrimitive) !== 0 ||
                isOpenType(checker, member),
        )
    );
}

/**
 * What a type asks of an object: for each of its members that objects have,
 * whether it is called and the properties it requires. No member: the type
 * holds primitives only.
 */
export type ObjectDemand = readonly {
    readonly callable: boolean;
    readonly required: readonly string[];
}[];

/**
 * A set of allocations that flow into one place, and the constraints that
 * fire when it grows: copies into other nodes, and the property, element and
 * call rules that read what the set holds.
 */
/** What runs for each object a place holds, for the expression `at`. */
export interface FlowRule {
    readonly fire: (value: Allocation) => void;
    readonly at: IrExpression;
}

interface UnknownRule {
    readonly fire: () => void;
    readonly hosted: () => void;
}

export class FlowNode {
    /** Insertion order is observable in group selection and diagnostics. */
    readonly values: Allocation[] = [];
    /** Membership index for wide sets, keyed by this flow analysis's allocation IDs. */
    membership?: number[];
    /** Last allocation checked against this monotonically growing index. */
    lastAllocationId = -1;
    targets?: Set<FlowNode>;
    rules?: FlowRule[];
    /** The expression that may give it a value the flow does not follow: a library's, parsed data, what a caller outside the program gives. */
    unknown?: IrExpression;
    /** Whether that value may be an object of the program, not only one of the browser's or the engine's (`isHostType`), or data from outside. */
    open = false;
    /** Whether its type names the browser's or the engine's own objects alone. */
    readonly host: boolean;
    /** Whether it is an expression's value, which reads parsed JSON as it is, whatever its type. */
    readonly read?: true;
    /** Whether it is a call's typed void, whose result nothing reads. */
    unread?: true;
    /** Whether it may hold a primitive, where its type does not say what it holds (a type parameter). */
    primitive?: true;
    /** The absent values it may hold (`followAbsences`), where its type says nothing of them. */
    absent?: Absent;
    /** The absent values an assertion of a type without them hides, which reach it (`followAbsences`). */
    asserted?: Absent;
    /** What fires once it may be `unknown`: `hosted` while not `open`. */
    whenUnknown?: UnknownRule[];

    /** Whether an object the program makes may reach it by a call the flow does not follow: its struct is unknown there. */
    foreign?: true;

    /** Whether what it holds was stored under a key only the run time knows: a typed place takes of it what its own type describes. */
    keyed?: true;

    /** Whether it holds an object its type does not say. */
    mistyped?: true;

    /** The parsed JSON it holds, which gives the objects held with it their fields (`parsedShape`). */
    parsed?: JsonSite[];
    /** The arrays read from data it holds, where it is a place for arrays. */
    parsedArrays?: ArraySite[];

    /** `demand`: what the place's type asks of an object it holds; undefined for any object. */
    constructor(
        readonly demand?: ObjectDemand,
        read = false,
        readonly shape?: ParsedShape,
        host = false,
    ) {
        if (read) this.read = true;
        this.host = host;
    }

    /** Prove containment for indexed sets only; small sets use the ordinary walk. */
    coveredBy(bits: readonly number[] | undefined): boolean {
        if (!bits || !this.membership) return false;
        for (let i = 0; i < this.membership.length; ++i)
            if ((this.membership[i] ?? 0) & ~(bits[i] ?? 0)) return false;
        return true;
    }
}

/** Whether every value a place holds besides those followed is the browser's or the engine's. */
export const isHosted = (place: FlowNode | undefined): boolean =>
    place?.unknown !== undefined && !place.open;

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

/** The members the run time calls of an object it converts, awaits or serializes. */
export const IMPLICIT_CALL_FIELDS: ReadonlySet<string> = new Set([
    "toString",
    "valueOf",
    "toJSON",
    "then",
    ITERATOR_FIELD,
]);

export const isPromiseSite = (value: Allocation): value is PromiseSite =>
    "kind" in value && value.kind === "promise-site";

export const isEntriesSite = (value: Allocation): value is EntriesSite =>
    "kind" in value && value.kind === "entries-site";

export const isEntriesArraySite = (
    value: Allocation,
): value is EntriesArraySite =>
    "kind" in value && value.kind === "entries-array-site";

export const isIteratorSite = (value: Allocation): value is IteratorSite =>
    "kind" in value && value.kind === "iterator-site";

/** What iterating an array, a set, an iterator or `Object.entries` gives; undefined for another object. */
export const iteratedElement = (value: Allocation): FlowNode | undefined =>
    isSetSite(value) || isIteratorSite(value)
        ? value.element
        : arrayElement(value);

/** The elements of an array, those `Object.entries` makes included; undefined for another object. */
export const arrayElement = (value: Allocation): FlowNode | undefined =>
    isArraySite(value)
        ? value.element
        : isEntriesArraySite(value)
          ? value.pairNode
          : isEntriesSite(value)
            ? value.value
            : undefined;

const followedCallbacks = (
    ...follows: readonly ("call" | "element" | "tracked")[]
): ReadonlySet<string> =>
    new Set(
        [...ELEMENT_CALLBACK_ROLES].flatMap(([name, role]) =>
            role.follows && follows.includes(role.follows) ? [name] : [],
        ),
    );

/** Every array method whose callback is called with each element. */
export const CALLBACK_RECEIVER_INTRINSICS = followedCallbacks(
    "call",
    "element",
    "tracked",
);
/** The ones whose callback's first parameter takes the element's handle. */
export const ELEMENT_CALLBACKS = followedCallbacks("element", "tracked");
/** The ones that keep a tracked native receiver tracked. */
export const TRACKED_ELEMENT_CALLBACKS = followedCallbacks("tracked");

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
          : `${isArraySite(value) ? "array" : isMapSite(value) ? "map" : isSetSite(value) ? "set" : isDictionarySite(value) ? "dictionary" : isJsonSite(value) ? "json" : isPromiseSite(value) ? "promise" : isEntriesArraySite(value) ? "Object.entries array" : isEntriesSite(value) ? "Object.entries pair" : isIteratorSite(value) ? "iterator" : value.type === DATA_VIEW ? "DataView" : "typed array"} at ${site(value.node)}`;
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

/** The program function a direct call runs: the one it names, or a closure a binding nothing reassigns holds. */
export function resolveDirectCallee(
    call: IrExpression & { kind: "call" },
): IrFunction | undefined {
    if (call.callee.kind === "function") return call.callee.function;
    if (call.callee.kind === "value") return calledFunction(call.callee.value);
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

/**
 * One order of the keys of objects held together, in which each list of
 * `lists` keeps its own; where two order a pair differently (`conflict`),
 * the first list to name a key places it.
 */
export function keyOrder(lists: readonly (readonly string[])[]): {
    readonly order: string[];
    readonly conflict: boolean;
} {
    // What each key comes after, in the order the lists first name them.
    const before = new Map<string, Set<string>>();
    for (const list of lists)
        list.forEach((key, index) => {
            let after = before.get(key);
            if (!after) before.set(key, (after = new Set()));
            if (index > 0) after.add(list[index - 1]!);
        });
    const order = new Set<string>();
    let conflict = false;
    const placing = new Set<string>();
    const place = (key: string): void => {
        if (order.has(key)) return;
        if (placing.has(key)) {
            conflict = true;
            return;
        }
        placing.add(key);
        for (const each of before.get(key)!) place(each);
        placing.delete(key);
        order.add(key);
    };
    for (const key of before.keys()) place(key);
    return { order: [...order], conflict };
}

/** `sub`'s names are in `order`, in its order. */
export function followsOrder(
    sub: readonly string[],
    order: readonly string[],
): boolean {
    let at = 0;
    for (const name of order) if (name === sub[at]) at++;
    return at === sub.length;
}

/** The `forEach` of a set (its member twice) and of a map (a value and its key). */
export const COLLECTION_FOR_EACH: ReadonlySet<string> = new Set([
    "Set.prototype.forEach",
    "Map.prototype.forEach",
]);

/** The container whose elements an iteration of `part` (`mapIteration`) over `held` gives; undefined for another container. */
export function iteratedSite(
    part: "keys" | "values" | "members",
    held: Allocation,
): MapSite | SetSite | undefined {
    if (part === "members") return isSetSite(held) ? held : undefined;
    if (!isMapSite(held) || held.weak) return undefined;
    return part === "keys" ? held.keys : held;
}

/**
 * Whether an object read is there wherever its type says so: not an array's
 * or a dictionary's element read out of range, whose type leaves the absence
 * out, nor a local made of one.
 */
export function surelyPresent(value: IrExpression): boolean {
    const read = unview(value);
    if (absentOf(value.type) !== "none" || read.kind === "element")
        return false;
    if (read.kind === "conditional")
        return surelyPresent(read.then) && surelyPresent(read.otherwise);
    if (read.kind === "logical")
        return read.operator === "&&"
            ? surelyPresent(read.right)
            : surelyPresent(read.right) && absentOf(read.left.type) !== "none";
    if (read.kind !== "local") return read.kind !== "property";
    // A local that may be absent was tested where its type no longer is.
    if (absentOf(read.type) !== "none") return false;
    if (absentOf(read.local.type) !== "none") return true;
    const made = read.local.reassigned
        ? undefined
        : localInitializer(read.local);
    return made !== undefined && surelyPresent(made);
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
 * The function a library operation is given to call with each value: an array
 * method's, a set's or a map's `forEach`'s, or `Array.from(source, f)`'s.
 */
export function callbackArgument(
    call: IrExpression & { kind: "call" },
): { readonly value: IrExpression; readonly index: number } | undefined {
    const { callee } = call;
    if (callee.kind !== "intrinsic") return undefined;
    // A `reduce` without its start calls with the first element as one.
    if (
        isReduce(callee.name) &&
        (call.arguments.length !== 2 || call.arguments[1]!.spread)
    )
        return undefined;
    const index =
        callee.name === "Array.from" &&
        call.arguments.length === 2 &&
        !call.arguments[0]?.spread
            ? 1
            : callee.receiver &&
                COLLECTION_FOR_EACH.has(callee.name) &&
                call.arguments.length === 1
              ? 0
              : callee.receiver
                ? nativeArrayCallbackIndex(callee.name)
                : undefined;
    const argument = index === undefined ? undefined : call.arguments[index];
    return argument && !argument.spread
        ? { value: argument.value, index: index! }
        : undefined;
}

/** Whether an operation gives its callback what it accumulates first. */
const isReduce = (name: string): boolean =>
    ELEMENT_CALLBACK_ROLES.get(name)?.returns === "accumulator";

/**
 * The closure a call creates for a native operation to call directly with
 * each element (its index second, or `(acc, element, index)` for a `reduce`).
 * One given another function creates one too (`createCallbacks`).
 */
export function directCallback(
    call: IrExpression & { kind: "call" },
): IrFunction | undefined {
    const given = callbackArgument(call);
    const read = given && unview(given.value);
    if (read?.kind !== "closure" || call.callee.kind !== "intrinsic")
        return undefined;
    const fn = read.function;
    return !fn.async &&
        !fn.generator &&
        fn.parameters.length <= callbackParameters(call.callee.name) &&
        fn.parameters.every(
            (parameter) => !parameter.rest && !parameter.initializer,
        )
        ? fn
        : undefined;
}

/** The parameters a native operation gives its callback, at most: an element and its index, after what a `reduce` accumulates. */
export const callbackParameters = (name: string): number =>
    isReduce(name) ? 3 : 2;

/**
 * The `directCallback` of an operation of an array held dynamically: one
 * given the callback alone, or a `reduce` given its start too.
 */
export function dynamicArrayCallback(
    call: IrExpression & { kind: "call" },
): IrFunction | undefined {
    if (call.callee.kind !== "intrinsic" || !call.callee.receiver)
        return undefined;
    const { name } = call.callee;
    const given = isReduce(name) ? 2 : 1;
    return nativeArrayCallbackIndex(name) !== undefined &&
        call.arguments.length === given
        ? directCallback(call)
        : undefined;
}

/** The type of a set's members, or of a map's `keys` or `values`; undefined for another type. */
export function collectionPartType(
    checker: ts.TypeChecker,
    type: ts.Type,
    part: "members" | "keys" | "values",
): ts.Type | undefined {
    const collection = checker.getNonNullableType(type);
    const names =
        part === "members" ? ["Set", "ReadonlySet"] : ["Map", "ReadonlyMap"];
    return names.includes(collection.getSymbol()?.getName() ?? "")
        ? checker.getTypeArguments(collection as ts.TypeReference)[
              part === "values" ? 1 : 0
          ]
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

// The checker works a literal's type out again at each question; its many
// readers ask for the same node.
const ownTypes = new WeakMap<ts.Node, ts.Type>();
const askedTypes = new WeakMap<ts.Expression, { readonly type?: ts.Type }>();

/** The type of an expression, asked of the checker once. */
export function ownTypeAt(checker: ts.TypeChecker, node: ts.Node): ts.Type {
    let type = ownTypes.get(node);
    if (!type)
        ownTypes.set(
            node,
            (type = typeInCopy(node, checker.getTypeAtLocation(node))),
        );
    return type;
}

/** The type its context asks of an expression, asked of the checker once. */
export function askedTypeAt(
    checker: ts.TypeChecker,
    node: ts.Expression,
): ts.Type | undefined {
    let known = askedTypes.get(node);
    if (!known) {
        const type = checker.getContextualType(node);
        askedTypes.set(
            node,
            (known = type ? { type: typeInCopy(node, type) } : {}),
        );
    }
    return known.type;
}

/**
 * The type an array is made as: what its context asks of it (of what fills
 * it as it is made, for one whose own type says nothing), else its own, as where a library's context says nothing of its elements (`flatMap`'s
 * callback); undefined where its node has none (a rest parameter).
 */
export function arraySiteType(
    checker: ts.TypeChecker,
    { node, type }: Pick<ArraySite, "node" | "type">,
): ts.Type | undefined {
    if (type) return type;
    if (!ts.isExpression(node)) return undefined;
    const asked = askedTypeAt(checker, node);
    if (asked && namesArray(checker, asked)) return asked;
    const own = ownTypeAt(checker, node);
    const element = arrayElementType(checker, own);
    if (!element || !untyped(element)) return own;
    const filled = askedTypeAt(checker, filledBy(node) ?? node);
    const arrays = filled
        ? presentMembers(filled).filter(
              (member) =>
                  checker.isArrayType(member) && namesArray(checker, member),
          )
        : [];
    return arrays.length === 1 ? arrays[0] : own;
}

/** Whether a type is an array's that says what its elements are. */
function namesArray(checker: ts.TypeChecker, type: ts.Type): boolean {
    const element = arrayElementType(checker, type);
    return (
        element !== undefined &&
        !(element.flags & ts.TypeFlags.InstantiableNonPrimitive)
    );
}

/** The type of the elements an array's own node says it holds, whatever its context asks: that of an empty literal or of `new Array(n)`, which say none. */
export function arraySiteElementType(
    checker: ts.TypeChecker,
    { node, type }: ArraySite,
): ts.Type | undefined {
    const own =
        type ?? (ts.isExpression(node) ? ownTypeAt(checker, node) : undefined);
    const element = own && arrayElementType(checker, own);
    if (!element || !(element.flags & ts.TypeFlags.Never || untyped(element)))
        return element;
    const asked = arraySiteType(checker, { node });
    return (asked && arrayElementType(checker, asked)) ?? element;
}

/**
 * The value type of the string index signature (`Record<string, V>`) an
 * object literal's contextual type gives it, or `Object.fromEntries` what it
 * makes, if one.
 */
export function dictionaryValueType(
    checker: ts.TypeChecker,
    { node, type: read }: Pick<DictionarySite, "node" | "type">,
): ts.Type | undefined {
    if (read) return checker.getIndexTypeOfType(read, ts.IndexKind.String);
    // The dictionary a call of `Object.fromEntries` fills (`loopOverEntries`).
    if (ts.isCallExpression(node))
        return checker.getIndexInfoOfType(
            ownTypeAt(checker, node),
            ts.IndexKind.String,
        )?.type;
    // The rest of a destructured dictionary, but what the pattern names.
    if (ts.isBindingElement(node) && node.dotDotDotToken) {
        const rest = checker.getTypeAtLocation(node);
        return checker.getPropertiesOfType(rest).length === 0
            ? checker.getIndexTypeOfType(rest, ts.IndexKind.String)
            : undefined;
    }
    if (!ts.isObjectLiteralExpression(node)) return undefined;
    const type = askedTypeAt(checker, node);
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

export type PrimitiveKind = "number" | "string" | "boolean" | "bigint";

/** The kind of a representation that is one primitive's; undefined for another. */
export function primitiveKindOf(
    held: IrRepresentation,
): PrimitiveKind | undefined {
    return held.kind === "number" ||
        held.kind === "string" ||
        held.kind === "boolean" ||
        held.kind === "bigint"
        ? held.kind
        : undefined;
}

/** Whether a representation holds a primitive as its kind, or one of several, absent or not. */
export function isPrimitiveRep(held: IrRepresentation): boolean {
    return (
        primitiveKindOf(held) !== undefined ||
        (held.kind === "optional" && isPrimitiveRep(held.value)) ||
        (held.kind === "variant" && held.members.every(isPrimitiveRep))
    );
}

/** Whether a representation holds its value unboxed (a primitive, or a non-undefined primitive variant). */
export function unboxed(held: IrRepresentation): boolean {
    return (
        primitiveKindOf(held) !== undefined ||
        (held.kind === "variant" &&
            (held.absent === "none" || held.absent === "null") &&
            isPrimitiveRep(held))
    );
}

/**
 * What `type` asks of an object (`ObjectDemand`); undefined where a member
 * asks nothing (`unknown`, a type parameter, `object`, all properties
 * optional) or the type holds no present value: a read narrowed to `null`
 * may be stale.
 */
export function objectDemand(
    checker: ts.TypeChecker,
    type: ts.Type,
): ObjectDemand | undefined {
    const present = presentMembers(type);
    if (present.length === 0) return undefined;
    const demand: ObjectDemand[number][] = [];
    for (const member of present) {
        if (primitiveType(member)) continue;
        if (member.flags & ts.TypeFlags.InstantiableNonPrimitive) {
            const constraint = checker.getBaseConstraintOfType(member);
            const held = constraint && objectDemand(checker, constraint);
            if (!held) return undefined;
            demand.push(...held);
            continue;
        }
        if (!(member.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)))
            return undefined;
        const callable =
            member.getCallSignatures().length > 0 ||
            member.getConstructSignatures().length > 0;
        const required = checker
            .getPropertiesOfType(member)
            .filter((each) => !(each.flags & ts.SymbolFlags.Optional))
            .map((each) => each.name)
            // A brand no value has is one a cast gives any object.
            .filter((name) => !isSymbolKey(name));
        if (!callable && required.length === 0) return undefined;
        demand.push({ callable, required });
    }
    return demand;
}

/** A library object with the properties each allocation but a layout has. */
function libraryPrototype(allocation: Allocation): object | undefined {
    // `Function` declares the `prototype` a function has of its own.
    if (isFunction(allocation)) return Object;
    if (isArraySite(allocation)) return Array.prototype as object;
    if (isMapSite(allocation))
        return allocation.weak ? WeakMap.prototype : Map.prototype;
    if (isSetSite(allocation)) return Set.prototype;
    if (isPromiseSite(allocation)) return Promise.prototype;
    if (isTypedSite(allocation))
        return allocation.type === DATA_VIEW
            ? DataView.prototype
            : Uint8Array.prototype;
    return undefined;
}

/** The library class whose methods a container of the program answers (`Map`). */
export function containerClass(allocation: Allocation): string | undefined {
    return isFunction(allocation) || isTypedSite(allocation)
        ? undefined
        : libraryPrototype(allocation)?.constructor.name;
}

/** Whether a library object has `name` only where the program gives it one (`fn.x = 1`): the library declares none. */
export function takesProperty(allocation: Allocation, name: string): boolean {
    const prototype = isFunction(allocation)
        ? Function.prototype
        : libraryPrototype(allocation);
    return prototype !== undefined && !hasLibraryProperty(prototype, name);
}

/** Whether `prototype` has the property named `name`: the checker's `__@iterator@12`, or `ITERATOR_FIELD`, for a well-known symbol's. */
export function hasLibraryProperty(prototype: object, name: string): boolean {
    const symbol = /^(?:__)?@@?(\w+)/.exec(name)?.[1];
    if (symbol === undefined) return name in prototype;
    const key: unknown = Reflect.get(Symbol, symbol);
    return typeof key === "symbol" && key in prototype;
}

/**
 * Whether an object of `allocation` may be what a place's type demands: it
 * has each required property of a member. `propertiesOf` a layout's
 * properties, undefined where it may have others.
 */
export function meetsDemand(
    allocation: Allocation,
    demand: ObjectDemand,
    propertiesOf: (layout: IrLayout) => ReadonlySet<string> | undefined,
): boolean {
    // A place of primitives holds no object, whatever parsed JSON gives it.
    if (demand.length === 0) return false;
    // Parsed JSON may be any value; an entries array is only iterated.
    if (
        isJsonSite(allocation) ||
        isEntriesSite(allocation) ||
        isEntriesArraySite(allocation) ||
        isIteratorSite(allocation)
    )
        return true;
    const called = isFunction(allocation);
    const properties = isLayout(allocation)
        ? propertiesOf(allocation)
        : undefined;
    const prototype = isLayout(allocation)
        ? Object.prototype
        : libraryPrototype(allocation);
    return demand.some(({ callable, required }) =>
        callable
            ? called
            : prototype === undefined ||
              (isLayout(allocation) && properties === undefined) ||
              required.every(
                  (name) =>
                      // A tuple's elements.
                      (isArraySite(allocation) && /^\d+$/.test(name)) ||
                      properties?.has(name) === true ||
                      hasLibraryProperty(prototype, name),
              ),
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
    /** Whether `member` is an interface (`ArrayLike`, `{ has(key): boolean }`) the library object meets. */
    const met = (member: ts.Type): boolean => {
        const prototype = libraryPrototype(allocation);
        return (
            !/(Map|Set|Array)$/.test(libraryName(member) ?? "") &&
            heldKind(checker, member) === "object" &&
            prototype !== undefined &&
            member
                .getProperties()
                .every(
                    (prop) =>
                        (prop.flags & ts.SymbolFlags.Optional) !== 0 ||
                        hasLibraryProperty(prototype, prop.getName()),
                )
        );
    };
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
            return heldKind(checker, member) === "array" || met(member);
        if (isMapSite(allocation) || isSetSite(allocation)) {
            const name = libraryName(member) ?? "";
            const own = isSetSite(allocation)
                ? ["Set", "ReadonlySet", "WeakSet"]
                : allocation.weak
                  ? ["WeakMap"]
                  : ["Map", "ReadonlyMap"];
            return own.includes(name) || met(member);
        }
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
): readonly PrimitiveKind[] {
    const found = new Set<PrimitiveKind>();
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

/** Whether `view` asserts a literal an engine object (a Texture2D of its GPU parts), which it then becomes. */
export function assertsEngineObject(
    checker: ts.TypeChecker,
    view: IrExpression & { kind: "view" },
): boolean {
    return (
        unview(view).kind === "object" &&
        ["handle", "resource"].includes(
            representationOf(checker, view.type).kind,
        )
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
    if (type.flags & ts.TypeFlags.InstantiableNonPrimitive) {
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
 * (`domAudioHandleKind`, an Audio element's included), or a DOM node's retained UI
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
    // A Web Audio context, node, parameter or buffer, or an Audio element.
    const audio = domAudioHandleKind(type);
    if (
        audio === "audio-context" ||
        audio === "audio-node" ||
        audio === "audio-param" ||
        audio === "audio-buffer" ||
        audio === "audio-element" ||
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
 * Whether the objects of a type are the browser's or the engine's own, none
 * one the program makes: a class of the document library or an engine handle.
 */
export function isHostType(type: ts.Type): boolean {
    const objects = presentMembers(type).filter(
        (member) => !PRIMITIVE_KINDS.includes(valueKindOf(member)),
    );
    return (
        objects.length > 0 &&
        objects.every(
            (each) =>
                engineHandleKind(each) !== undefined ||
                (each.isIntersection()
                    ? each.types.some(isHostClass)
                    : isHostClass(each)),
        )
    );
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

/** Whether the class of a layout's objects (or a base) declares an accessor `name`. */
export function classAccessor(layout: IrLayout, name: string): boolean {
    for (let cls = layout.class; cls; cls = cls.base)
        if (cls.accessors.has(name)) return true;
    return false;
}

/**
 * Whether the write at `at` of an object `made` makes runs before the object
 * is frozen at `frozen`: all three in one function, in that order, and in no
 * loop that runs again without making another object.
 */
export function writtenBeforeFrozen(
    made: Allocation,
    at: ts.Node,
    frozen: ts.Node,
): boolean {
    if (isFunction(made)) return false;
    const node = isLayout(made) ? made.site : made.node;
    const body = (each: ts.Node): ts.Node | undefined =>
        ts.findAncestor(each.parent, ts.isFunctionLike) ?? each.getSourceFile();
    const within = (each: ts.Node, outer: ts.Node): boolean =>
        each.getSourceFile() === outer.getSourceFile() &&
        each.pos >= outer.pos &&
        each.end <= outer.end;
    const owner = body(frozen);
    if (body(at) !== owner || body(node) !== owner) return false;
    // The write ends with the statement it is in.
    const written = ts.findAncestor(at, ts.isStatement);
    if (!written || node.pos > at.pos || written.end > frozen.pos) return false;
    for (
        let loop = ts.findAncestor(frozen, (each) =>
            ts.isIterationStatement(each, false),
        );
        loop && within(loop, owner!);
        loop = ts.findAncestor(loop.parent, (each) =>
            ts.isIterationStatement(each, false),
        )
    )
        if (within(at, loop) && !within(node, loop)) return false;
    return true;
}
