import ts from "typescript";
import { keyIndex } from "../compiler/syntax.js";
import { site } from "./site.js";
import { mutatingArrayMethods } from "../compiler/receiver-methods.js";
import {
    arrayElementType,
    fixedTupleElements,
    spreadLanes,
    presentMembers,
    unionMembers,
    absentOf,
} from "../compiler/type-facts.js";
import {
    EQUALITY_OPERATORS,
    engineCallName,
    type IrArgument,
    type IrCallee,
    type IrClass,
    type IrClosedMethodTarget,
    type IrCopy,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrProgram,
    type IrRepresentation,
    type IrStored,
    isCopy,
    leavesOut,
    unview,
    isHiddenField,
    hasGetterField,
    hasHiddenField,
} from "./model.js";
import { walkFunction } from "./walk.js";
// Read at call time only: intrinsics.ts reaches storage.ts through its imports.
import {
    NATIVE_ARRAY_INTRINSICS,
    NATIVE_SET_INTRINSICS,
    NATIVE_SPREAD_INTRINSICS,
    nativeArrayCallbackIndex,
    nativeContainerProperty,
    typedArrayMethod,
} from "./intrinsics.js";
import { engineOperation, typedArrayElementCpp } from "../engine-operations.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import { SCHEDULERS } from "../compiler/schedulers.js";
import {
    domListenerFamily,
    windowListenerFamily,
} from "../compiler/dom-listeners.js";
import type { StorageFlowResult } from "./storage-flow.js";
import {
    DATA_VIEW,
    FlowNode,
    calledFunction,
    constantIndex,
    directCallback,
    dynamicArrayCallback,
    engineHandleKind,
    isArraySite,
    isDictionarySite,
    isFunction,
    isJsonSite,
    isLayout,
    isLengthOnlyObject,
    isMapSite,
    iteratedSite,
    isPromiseSite,
    isSetSite,
    isStaticNumberType,
    isTypedSite,
    isNoOpSpreadSource,
    mapEntryPairs,
    mapIteration,
    mapMethodCall,
    matchesNarrowedType,
    nativeMapMethod,
    nativeWeakMapMethod,
    objectEntriesOf,
    primitiveUnionMembers,
    representationOf,
    storesValue,
    type Allocation,
    type ArraySite,
} from "./storage-types.js";

/** Whether native code spells an intrinsic over a native array receiver. */
function nativeArrayMethod(name: string): boolean {
    return NATIVE_ARRAY_INTRINSICS.has(name);
}

const ARRAY_PROTOTYPE = "Array.prototype.";

/** Whether an intrinsic changes its array receiver in place (`mutatingArrayMethods`). */
function mutatesArray(name: string): boolean {
    return (
        name.startsWith(ARRAY_PROTOTYPE) &&
        mutatingArrayMethods.has(name.slice(ARRAY_PROTOTYPE.length))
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

export interface NativeUsesContext {
    readonly program: IrProgram;
    readonly checker: ts.TypeChecker;
    readonly flow: StorageFlowResult;
    readonly bakedVideos: boolean;
    readonly representation: (value: IrStored) => IrRepresentation;
    readonly nativeClasses: ReadonlySet<IrClass>;
    readonly dynamicFunctions: ReadonlyMap<IrFunction, string>;
    readonly closedMethodCalls: ReadonlyMap<
        IrExpression,
        readonly IrClosedMethodTarget[]
    >;
    readonly directLocal: (value: IrExpression & { kind: "call" }) => boolean;
    readonly readsThis: (fn: IrFunction) => boolean;
    readonly isCandidate: (value: Allocation) => boolean;
    readonly find: (value: Allocation) => Allocation;
    readonly escape: (value: Allocation, reason: string) => void;
    readonly holds: (value: IrExpression | IrLocal) => readonly Allocation[];
    readonly fieldNames: (layouts: readonly IrLayout[]) => string[];
    readonly lacked: (layouts: readonly IrLayout[], name: string) => boolean;
    readonly givenUndefined: (
        layouts: readonly IrLayout[],
        name: string,
    ) => boolean;
    readonly keys: (layout: IrLayout) => string;
    readonly fieldsAreKeys: (layouts: readonly IrLayout[]) => boolean;
    readonly viewedBuffers: ReadonlySet<IrExpression>;
}

/** A write to an object, and the expression it reaches it through. */
export interface Mutation {
    readonly node: ts.Node;
    readonly on: IrExpression;
    /** The one field written; none where a key or a copy names it. */
    readonly name?: string;
}

export interface NativeUsesResult {
    readonly typedCopies: readonly [IrExpression, IrExpression][];
    readonly equalityPairs: readonly [IrExpression, IrExpression][];
    readonly setQueries: readonly [IrExpression, IrExpression][];
    readonly boxedValueSources: readonly IrExpression[];
    readonly tupleSpreadCalls: readonly [
        IrExpression & { kind: "call" | "new" },
        IrExpression,
        IrFunction | undefined,
    ][];
    readonly closureValueCalls: readonly [
        IrExpression & { kind: "call" },
        readonly IrFunction[],
    ][];
    readonly promiseReturningCallbacks: ReadonlySet<IrFunction>;
    readonly nativePromiseThenCalls: readonly [IrExpression, IrExpression][];
    readonly indexedRecords: ReadonlySet<IrLayout>;
    /** The literals asked for keys some of their group lack (`in`, `Object.values`). */
    readonly askedForKeys: ReadonlySet<IrLayout>;
    readonly notTuples: Set<ArraySite>;
    /** The arrays whose length must not be left to their elements to tell: a use reads it, or an element is written. */
    readonly measured: Set<ArraySite>;
    readonly frozenTargets: readonly IrExpression[];
    /** What `Object.isFrozen` asks about. */
    readonly frozenQueries: readonly IrExpression[];
    /** Where each allocation is written, those its literal gives it aside. */
    readonly mutatedAllocations: ReadonlyMap<Allocation, readonly Mutation[]>;
    readonly assignCopies: readonly (readonly [
        IrExpression,
        readonly IrExpression[],
    ])[];
    /** The values used as a native object of some kinds only, each with what is stored in a member of it, if anything is. */
    readonly restrictedUses: ReadonlyMap<
        IrExpression,
        IrExpression | undefined
    >;
    /** The values an operation native code does not spell takes, and which. */
    readonly genericUses: readonly (readonly [IrExpression, string])[];
    /** The functions a literal gives an engine operation, which calls them with dynamic values, and why. */
    readonly libraryCallbacks: readonly (readonly [IrExpression, string])[];
    /** The optional calls of a field nothing gives a function (`IrStorage.uncalled`). */
    readonly uncalled: ReadonlySet<IrExpression>;
}

/**
 * Walks every expression and statement in the program to verify that every
 * use of a candidate allocation is one native code spells, escaping any
 * candidate encountered in an unsupported use and collecting typed-array
 * copy pairs, indexed records, and tuple eligibility metadata.
 */
export function checkNativeUses(context: NativeUsesContext): NativeUsesResult {
    const {
        program,
        checker,
        flow,
        bakedVideos,
        representation,
        nativeClasses,
        dynamicFunctions,
        closedMethodCalls,
        directLocal,
        readsThis,
        isCandidate,
        find,
        escape,
        holds,
        fieldNames,
        lacked,
        givenUndefined,
        keys,
        fieldsAreKeys,
        viewedBuffers,
    } = context;
    const { entryLoops, fields, lacking, fieldsOf, keyedFields } = flow;

    // The typed arrays copied one into the other (`slice`/`subarray`/`map`):
    // native together, or dynamic together.
    const typedCopies: [IrExpression, IrExpression][] = [];
    // Equality comparisons (`===`, `!==`, `==`, `!=`): a native allocation
    // compared against a dynamic value is boxed, or escapes where it is not boxable.
    const equalityPairs: [IrExpression, IrExpression][] = [];
    // `set.has(x)` / `set.delete(x)` pairs: a native set queried with a value
    // outside its native member group escapes, and a dynamic set escapes its query arg.
    const setQueries: [IrExpression, IrExpression][] = [];
    // Direct program / closure / method / constructor calls spreading a fixed
    // tuple (`f(...v)`): stays native only while `v` stays a native tuple struct.
    /** Whether a spread argument gives as many values as its type says. */
    const spreadsLanes = (argument: IrArgument): boolean =>
        spreadLanes(checker, argument.value.type) !== undefined;
    const tupleSpreadCalls: [
        IrExpression & { kind: "call" | "new" },
        IrExpression,
        IrFunction | undefined,
    ][] = [];
    // Calls of a value holding native closure(s): if any closure later
    // escapes, the call falls back to dynamicCallArguments and its arguments escape too.
    const closureValueCalls: [
        IrExpression & { kind: "call" },
        readonly IrFunction[],
    ][] = [];
    // Native closures passed to Promise.prototype.then/catch/finally whose
    // return values cross the dynamic Promise boundary while captures stay native.
    const promiseReturningCallbacks = new Set<IrFunction>();
    const nativePromiseThenCalls: [IrExpression, IrExpression][] = [];
    const discardedExpressions = new Set<IrExpression>();
    // Native dictionaries whose `Object.entries(d)` result or sets whose
    // `set.values()`/`set.keys()` iterator is consumed dynamically rather than
    // by a native loop/spread/set construction: their elements must be boxable.
    const boxedValueSources: IrExpression[] = [];
    const frozenTargets: IrExpression[] = [];
    const frozenQueries: IrExpression[] = [];
    const mutatedAllocations = new Map<Allocation, Mutation[]>();
    const mutates = (
        on: IrExpression,
        at: IrExpression,
        name?: string,
    ): void => {
        for (const each of holds(on)) {
            const list = mutatedAllocations.get(each);
            const mutation: Mutation =
                name === undefined
                    ? { node: at.node, on }
                    : { node: at.node, on, name };
            if (list) list.push(mutation);
            else mutatedAllocations.set(each, [mutation]);
        }
    };
    const assignCopies: [IrExpression, IrExpression[]][] = [];
    // Calls consumed directly by a native `for...of`, `new Set(...)`, `Array.from(...)`, or array spread.
    const nativeConsumedCalls = new Set<IrExpression>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (
                    value.kind === "new-intrinsic" &&
                    value.name === "Set" &&
                    value.arguments.length === 1 &&
                    !value.arguments[0]!.spread &&
                    mapIteration(value.arguments[0]!.value)
                )
                    nativeConsumedCalls.add(unview(value.arguments[0]!.value));
                else if (
                    value.kind === "call" &&
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "Array.from" &&
                    value.arguments.length >= 1 &&
                    value.arguments.length <= 2 &&
                    !value.arguments[0]!.spread &&
                    mapIteration(value.arguments[0]!.value)
                )
                    nativeConsumedCalls.add(unview(value.arguments[0]!.value));
                else if (value.kind === "array") {
                    for (const element of value.elements)
                        if (element.spread && mapIteration(element.value))
                            nativeConsumedCalls.add(unview(element.value));
                } else if (value.kind === "unary" && value.operator === "void")
                    discardedExpressions.add(unview(value.operand));
            },
            (statement) => {
                if (statement.kind === "expression") {
                    discardedExpressions.add(unview(statement.value));
                    return;
                }
                if (statement.kind !== "for-of" || statement.await) return;
                if (mapIteration(statement.iterable))
                    nativeConsumedCalls.add(unview(statement.iterable));
                if (
                    entryLoops.has(statement.local) &&
                    objectEntriesOf(statement.iterable)
                )
                    nativeConsumedCalls.add(unview(statement.iterable));
            },
        );
    /** Records the key a call asks a map for. */
    const queryKey = (call: IrExpression & { kind: "call" }): void => {
        const map = mapMethodCall(call);
        const [key] = call.arguments;
        if (
            map &&
            ["get", "has", "delete"].includes(map.name) &&
            key &&
            !key.spread
        )
            setQueries.push([map.receiver, key.value]);
    };
    // The uses native code spells, by the expression used.
    const genericUses: [IrExpression, string][] = [];
    const libraryCallbacks: [IrExpression, string][] = [];
    const uses = new Map<IrExpression, (value: Allocation) => boolean>();
    const allowAll = () => true;
    const use = (
        value: IrExpression | undefined,
        allowed: (native: Allocation) => boolean = allowAll,
    ): void => {
        if (value) uses.set(value, allowed);
    };
    /** What is stored in a member of each object. */
    const storedIn = new Map<IrExpression, IrExpression>();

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
            (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0;
        const signed = (
            index: number,
            argument: IrExpression,
        ): string | undefined => {
            const symbol = signature?.parameters[index];
            const type =
                symbol && checker.getTypeOfSymbolAtLocation(symbol, call.node);
            const named = type
                ? unionMembers(type).filter((member) => !absent(member))
                : [];
            return named.length === 1 &&
                !unionMembers(argument.type).some(absent)
                ? typedArrayClassElementCpp(
                      named[0]!.getSymbol()?.getName() ?? "",
                  )
                : undefined;
        };
        const fixedNumericTuple = (expr: IrExpression): boolean => {
            const elements = fixedTupleElements(checker, expr.type);
            return (
                elements !== undefined &&
                elements.length > 0 &&
                elements.every(
                    (each) =>
                        representationOf(checker, each, bakedVideos).kind ===
                        "number",
                )
            );
        };
        const nativeCallbackClosure =
            (maxParams: number) => (native: Allocation) =>
                isFunction(native) &&
                native.parameters.length <= maxParams &&
                native.parameters.every((p) => !p.rest);
        const hasNumericLanes =
            (lanes: readonly string[]) => (native: Allocation) =>
                isLayout(native) &&
                (candidateLayoutsByRoot.get(find(native)) ?? [native]).every(
                    (layout) =>
                        lanes.every((lane) =>
                            layout.fields.some((f) => f.name === lane),
                        ),
                );
        /** The functions `given`'s literals hold, however nested. */
        const takeCallbacks = (given: IrExpression, taker: string): void => {
            const read = unview(given);
            if (read.kind === "object")
                for (const field of read.fields) takeCallbacks(field, taker);
            else if (holds(given).some(isFunction))
                libraryCallbacks.push([given, `given to ${taker}`]);
        };
        call.arguments.forEach((argument, index) => {
            if (argument.spread) {
                if (fixedNumericTuple(argument.value))
                    use(argument.value, isArraySite);
                return;
            }
            const parameter = operation.parameters[index];
            const unviewed = unview(argument.value);
            if (parameter?.kind === "frame-callback") {
                use(argument.value, nativeCallbackClosure(1));
                return;
            }
            if (parameter?.kind === "callback") {
                use(argument.value, nativeCallbackClosure(0));
                return;
            }
            if (parameter?.kind === "event-callback") {
                use(argument.value, nativeCallbackClosure(1));
                return;
            }
            if (parameter?.kind === "options") {
                if (unviewed.kind === "object") use(argument.value, isLayout);
                return;
            }
            if (
                parameter?.kind === "vec2" ||
                parameter?.kind === "vec3" ||
                parameter?.kind === "color3"
            ) {
                const lanes =
                    parameter.kind === "vec2" ? ["x", "y"] : ["x", "y", "z"];
                use(
                    argument.value,
                    (native) =>
                        hasNumericLanes(lanes)(native) ||
                        (fixedNumericTuple(argument.value) &&
                            isArraySite(native)),
                );
                return;
            }
            if (parameter?.kind === "color4") {
                use(argument.value, hasNumericLanes(["r", "g", "b", "a"]));
                return;
            }
            if (
                parameter?.kind === "callback-bag" ||
                parameter?.kind === "predicate-bag"
            ) {
                if (unviewed.kind === "object") {
                    use(argument.value, isLayout);
                    const memberNames = new Set(
                        parameter.kind === "callback-bag"
                            ? parameter.members.map((m) => m.name)
                            : parameter.members,
                    );
                    unviewed.fields.forEach((fieldExpr, fieldIndex) => {
                        const fieldName =
                            unviewed.layout.fields[fieldIndex]?.name;
                        if (
                            fieldName !== undefined &&
                            holds(fieldExpr).some(isFunction) &&
                            (!memberNames.has(fieldName) ||
                                !holds(fieldExpr).every(
                                    nativeCallbackClosure(1),
                                ))
                        )
                            for (const each of holds(fieldExpr))
                                escape(
                                    each,
                                    `engine bag callback field ${fieldName} boxed at ${site(fieldExpr.node)}`,
                                );
                    });
                }
                return;
            }
            if (parameter?.kind === "prepared") {
                if (unviewed.kind === "object") {
                    use(argument.value, isLayout);
                    unviewed.fields.forEach((fieldExpr, fieldIndex) => {
                        const fieldName =
                            unviewed.layout.fields[fieldIndex]?.name;
                        if (
                            fieldName !== undefined &&
                            (fieldName === "densitySource" ||
                                fieldName === "plugins" ||
                                fieldName === "lines" ||
                                fieldName === "points" ||
                                fieldName === "colors" ||
                                (fieldName === "parameters" &&
                                    unview(fieldExpr).kind !== "object") ||
                                holds(fieldExpr).some(isFunction))
                        )
                            for (const each of holds(fieldExpr))
                                escape(
                                    each,
                                    `prepared call field ${fieldName} boxed at ${site(fieldExpr.node)}`,
                                );
                    });
                }
                return;
            }
            if (parameter?.kind === "typed-bag") {
                if (
                    parameter.fields.every(
                        (f) =>
                            typeof f.kind === "string" ||
                            f.kind.kind === "handle",
                    )
                )
                    use(argument.value, (native) =>
                        unviewed.kind === "object"
                            ? isLayout(native)
                            : fixedFields(native),
                    );
                return;
            }
            if (parameter?.kind === "bag" && parameter.handleListElement) {
                use(argument.value, isArraySite);
                breakTuple(argument.value);
                return;
            }
            if (parameter?.kind === "bag" && parameter.typedArrayElements) {
                const allowed = new Set(
                    parameter.typedArrayElements.map((each) =>
                        typedArrayElementCpp(each),
                    ),
                );
                // One the run may leave undefined is taken as held where
                // its type names the array alone: null, or another member,
                // is the run's to check, boxed.
                const type = argument.value.type;
                const held =
                    !parameter.optionalTypedArray ||
                    (["none", "undefined"].includes(absentOf(type)) &&
                        presentMembers(type).every((member) =>
                            allowed.has(
                                typedArrayClassElementCpp(
                                    member.getSymbol()?.getName() ?? "",
                                ) ?? "",
                            ),
                        ));
                use(
                    argument.value,
                    (native) =>
                        held && isTypedSite(native) && allowed.has(native.type),
                );
                return;
            }
            if (parameter?.kind === "bag" && !parameter.boxesBag) {
                if (unviewed.kind === "object") {
                    use(argument.value, isLayout);
                    const callbackNames = new Set(
                        (parameter.callbacks ?? []).map((c) => c.name),
                    );
                    const boxedSet = new Set(parameter.boxedFields ?? []);
                    unviewed.fields.forEach((fieldExpr, fieldIndex) => {
                        const fieldName =
                            unviewed.layout.fields[fieldIndex]?.name;
                        if (fieldName === undefined) return;
                        if (boxedSet.has(fieldName)) {
                            for (const each of holds(fieldExpr))
                                escape(
                                    each,
                                    `engine bag field ${fieldName} boxed at ${site(fieldExpr.node)}`,
                                );
                            return;
                        }
                        if (unview(fieldExpr).kind === "object")
                            takeCallbacks(fieldExpr, name!);
                        else if (
                            holds(fieldExpr).some(isFunction) &&
                            (!callbackNames.has(fieldName) ||
                                !holds(fieldExpr).every(
                                    nativeCallbackClosure(1),
                                ))
                        )
                            for (const each of holds(fieldExpr))
                                escape(
                                    each,
                                    `engine bag callback field ${fieldName} boxed at ${site(fieldExpr.node)}`,
                                );
                    });
                    return;
                }
                if (
                    !parameter.boxedFields &&
                    !parameter.callbacks &&
                    !operation.spellOperands &&
                    argument.value.type.getProperties().length > 0
                ) {
                    use(argument.value, namedFields);
                    return;
                }
            }
            const element =
                parameter?.kind === "typed-array"
                    ? typedArrayElementCpp(parameter.element)
                    : parameter?.kind === "pixels"
                      ? "std::uint8_t"
                      : parameter?.kind === "absorbed"
                        ? signed(index, argument.value)
                        : undefined;
            if (
                element ||
                (parameter?.kind === "absorbed" && unviewed.kind === "object")
            )
                use(
                    argument.value,
                    (native) =>
                        (element !== undefined &&
                            isTypedSite(native) &&
                            native.type === element) ||
                        (parameter?.kind === "absorbed" &&
                            unviewed.kind === "object" &&
                            isLayout(native)),
                );
        });
    };

    // Candidate layouts grouped by union-find root (both `isCandidate` and
    // `find` are immutable after `unite`), plus the union of their field names.
    const candidateLayoutsByRoot = new Map<Allocation, IrLayout[]>();
    const candidateFieldNamesByRoot = new Map<Allocation, Set<string>>();
    for (const layout of program.layouts) {
        if (!isCandidate(layout)) continue;
        const root = find(layout);
        let group = candidateLayoutsByRoot.get(root);
        if (!group) {
            group = [];
            candidateLayoutsByRoot.set(root, group);
        }
        group.push(layout);
        let names = candidateFieldNamesByRoot.get(root);
        if (!names) {
            names = new Set();
            candidateFieldNamesByRoot.set(root, names);
        }
        for (const fieldName of fieldsOf(layout)) names.add(fieldName);
    }

    const hasField = (name: string) => (native: Allocation) =>
        isDictionarySite(native) ||
        isJsonSite(native) ||
        (isLayout(native)
            ? !hasGetterField(native, name) &&
              (native.class
                  ? native.fields.some((each) => each.name === name) ||
                    native.class.accessors.has(name)
                  : // A literal's struct has every field of the literals
                    // held with it.
                    (candidateFieldNamesByRoot.get(find(native))?.has(name) ??
                    false))
            : nativeContainerProperty(
                  (isMapSite(native) && !native.weak) || isSetSite(native)
                      ? "collection"
                      : isTypedSite(native)
                        ? native.type === DATA_VIEW
                            ? "dataview"
                            : "typed"
                        : "array",
                  name,
              ) !== undefined);

    // A field read: one no literal of the group ever has gives `undefined`.
    const readsField = (name: string) => (native: Allocation) =>
        hasField(name)(native) ||
        (isLayout(native) &&
            native.kind === "literal" &&
            !(name in Object.prototype) &&
            !hasGetterField(native, name));

    // A struct's field list only answers `key in object` when every literal
    // starts with that key or none can acquire it. A stored undefined is
    // distinct from a missing property, even in an optional slot.
    const fixedPresence = (native: Allocation, key: string): boolean => {
        if (!isLayout(native)) return false;
        const root = find(native);
        return (
            !candidateFieldNamesByRoot.get(root)?.has(key) ||
            !lacked(candidateLayoutsByRoot.get(root) ?? [native], key)
        );
    };
    // The literals asked for keys some lack: each tells which it has.
    const askedForKeys = new Set<IrLayout>();
    const toldPresence = (native: Allocation, key: string): boolean => {
        if (fixedPresence(native, key)) return true;
        if (!isLayout(native) || native.kind !== "literal") return false;
        // A getter is no key: the struct's field tells whether it has it.
        if (isHiddenField(key)) return true;
        askedForKeys.add(native);
        return true;
    };

    // A literal whose group's literals all hold the same fields from the
    // start: a spread or `Object.values` reads each.
    const fixedFields = (native: Allocation): boolean =>
        namedFields(native) &&
        (candidateLayoutsByRoot.get(find(native as IrLayout)) ?? []).every(
            (layout) =>
                !fieldNames([layout]).some((name) => lacked([layout], name)),
        );

    // One whose group's literals all name the same fields, set or not: an
    // engine operation's options are read off it by name.
    const namedFields = (native: Allocation): boolean =>
        isLayout(native) &&
        native.kind === "literal" &&
        (candidateLayoutsByRoot.get(find(native)) ?? []).every(
            (layout) =>
                !hasHiddenField(layout) &&
                lacking(layout).length === 0 &&
                keys(layout) === keys(native),
        );

    // One whose group's literals have no getter nor another hidden field.
    const plainFields = (native: Allocation): native is IrLayout =>
        isLayout(native) &&
        native.kind === "literal" &&
        !(candidateLayoutsByRoot.get(find(native)) ?? []).some(hasHiddenField);

    // One whose fields are read in turn, those it lacks skipped.
    const toldFields = (native: Allocation): boolean => {
        if (fixedFields(native)) return true;
        if (!plainFields(native)) return false;
        askedForKeys.add(native);
        return true;
    };

    // A literal a spread or an `Object.assign` copies into a native one: a
    // field some of its objects lack is copied where it is set, and may be
    // none in the copy (`unsetFields`); an explicit undefined is copied,
    // which its keys tell.
    const copiedNatively = (native: Allocation, copy?: IrCopy): boolean => {
        if (!isLayout(native) || native.kind !== "literal") return false;
        const group = candidateLayoutsByRoot.get(find(native)) ?? [];
        if (
            fieldNames(group).some(
                (name) =>
                    !(copy && leavesOut(copy, name)) &&
                    lacked(group, name) &&
                    givenUndefined(group, name),
            )
        )
            askedForKeys.add(native);
        return true;
    };

    // A dictionary at a key its type says is a string.
    const dictionary = (key: IrExpression) => (native: Allocation) =>
        isDictionarySite(native) &&
        representationOf(checker, key.type, bakedVideos).kind === "string";

    // The C++ elements of a typed array whose `method` an intrinsic
    // callee calls on it.
    const typedMethod = (
        callee: IrCallee,
        method: string,
    ): string | undefined => {
        const typed =
            callee.kind === "intrinsic" &&
            callee.receiver &&
            typedArrayMethod(callee.name);
        return typed && typed.method === method ? typed.element : undefined;
    };

    // An array's or a typed array's elements, read and stored by index: a
    // key of another kind (a string of digits) finds them dynamically.
    const isNumber = (index: IrExpression): boolean =>
        representation(index).kind === "number";
    const numberedElement =
        (index: IrExpression) =>
        (native: Allocation): boolean =>
            isNumber(index) && (isArraySite(native) || isTypedSite(native));

    // A literal whose keys are all array indices (`{ [Block.STONE]: ... }`),
    // read at a computed number: a record of native values by index.
    const indexedRecords = new Set<IrLayout>();
    // The arrays a use reads or writes other than at a constant index
    // (an array method, a loop over it, a computed index, a length
    // set) or past the end of one, which are no tuples.
    const notTuples = new Set(flow.sharedArrays);
    const measured = new Set<ArraySite>();
    const breakTuple = (value: IrExpression | undefined): void => {
        for (const held of value ? holds(value) : [])
            if (isArraySite(held)) notTuples.add(held);
    };
    /** A store at `index` of `object`: one past the end of an array makes it longer, which no struct is. */
    const writeLane = (object: IrExpression, index: IrExpression): void => {
        const lane = constantIndex(index);
        for (const held of holds(object)) {
            if (!isArraySite(held)) continue;
            measured.add(held);
            if (
                lane === undefined ||
                (ts.isArrayLiteralExpression(held.node) &&
                    lane >= held.node.elements.length)
            )
                notTuples.add(held);
        }
    };

    /** Whether a call is `values.sort()` of strings or numbers, which orders them by their text. */
    const sortsText = ({
        callee,
        arguments: given,
    }: IrExpression & { kind: "call" }): boolean => {
        if (
            callee.kind !== "intrinsic" ||
            callee.name !== `${ARRAY_PROTOTYPE}sort` ||
            given.length > 0 ||
            !callee.receiver
        )
            return false;
        const element = arrayElementType(checker, callee.receiver.type);
        const kind =
            element && representationOf(checker, element, bakedVideos).kind;
        return kind === "string" || kind === "number";
    };

    // TypedArray.from and .set read the numbers without retaining the source.
    const useNumericSource = (source: IrExpression): void => {
        const element = arrayElementType(checker, source.type);
        const numericArray =
            element !== undefined &&
            representationOf(checker, element, bakedVideos).kind === "number";
        use(
            source,
            (native) =>
                (isTypedSite(native) && native.type !== DATA_VIEW) ||
                (numericArray && isArraySite(native)),
        );
        if (numericArray) breakTuple(source);
    };

    // A struct at a key its type names its fields of.
    const keyed = (key: IrExpression) => (native: Allocation) =>
        isLayout(native) && keyedFields(key, native) !== undefined;
    const record = (native: Allocation): native is IrLayout =>
        isLayout(native) &&
        native.kind === "literal" &&
        native.fields.length > 0 &&
        native.fields.every((each) => keyIndex(each.name) !== undefined);
    const array = (native: Allocation) => isArraySite(native);
    // A function taking each argument as given (a default where absent).
    const plain = (fn: IrFunction): boolean =>
        fn.parameters.every((parameter) => !parameter.rest);
    // The place of the field `name` of a native struct a call of it reads:
    // none where that literal lacks it; undefined where a class's method or
    // a getter answers instead.
    const calledField = (
        native: Allocation,
        name: string,
    ): FlowNode | "none" | undefined =>
        !isLayout(native) ||
        !readsField(name)(native) ||
        native.class?.methods.has(name) ||
        native.class?.accessors.has(name)
            ? undefined
            : (fields.get(`${native.id}.${name}`) ?? "none");
    /**
     * The functions the field `name` of the objects a call's receiver holds
     * gives, whichever object it is; undefined where one's is not a field.
     */
    const calledFields = (
        receiver: IrExpression,
        name: string,
    ):
        | { readonly held: readonly Allocation[]; readonly followed: boolean }
        | undefined => {
        const slots = holds(receiver).map((each) => calledField(each, name));
        if (slots.length === 0 || slots.includes(undefined)) return undefined;
        const places = slots.filter((slot) => slot instanceof FlowNode);
        return {
            held: [...new Set(places.flatMap((place) => [...place.values]))],
            followed:
                flow.nodes.get(receiver)?.unknown === undefined &&
                // A primitive held there throws once called.
                places.every(
                    (place) => place.unknown === undefined && !place.primitive,
                ),
        };
    };
    // A method of a native class, called on its instance; or a field
    // of a native class or literal holding functions that read no `this`, called as values.
    const nativeFieldFunctions = (
        layout: IrLayout,
        name: string,
    ): readonly IrFunction[] | undefined => {
        if (!fieldsOf(layout).includes(name)) return undefined;
        return calledNatively([
            ...(fields.get(`${layout.id}.${name}`)?.values ?? []),
        ]);
    };
    /** The functions `held` is, where a call through the field holding them calls each natively. */
    const calledNatively = (
        held: readonly Allocation[],
    ): readonly IrFunction[] | undefined => {
        if (
            held.length === 0 ||
            !held.every(
                (each): each is IrFunction =>
                    isFunction(each) &&
                    isCandidate(each) &&
                    (held.length === 1 || !readsThis(each)) &&
                    plain(each),
            )
        )
            return undefined;
        return held;
    };
    /** The functions of its field `name` a call on one of several structs runs: none where its class has the method; undefined where it is not spelled. */
    const dispatchedFunctions = (
        native: Allocation,
        name: string,
    ): readonly IrFunction[] | undefined => {
        if (!isLayout(native) || !isCandidate(native)) return undefined;
        if (native.class?.methods.has(name)) return [];
        const held = nativeFieldFunctions(native, name);
        return held?.some(readsThis) ? undefined : held;
    };
    /** Whether a function reads the object it is called on: an arrow function's `this` is its own scope's. */
    const readsReceiver = (fn: IrFunction): boolean =>
        readsThis(fn) && !ts.isArrowFunction(fn.declaration);
    // The optional calls of a field nothing ever gives a function.
    const uncalled = new Set<IrExpression>();
    const nativeMethod = (name: string) => (native: Allocation) =>
        isLayout(native) &&
        ((native.kind === "class" &&
            native.class !== undefined &&
            native.class.methods.has(name)) ||
            nativeFieldFunctions(native, name) !== undefined);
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

    const singleActiveRoot = (expr: IrExpression): boolean => {
        const narrow = expr.kind === "local" && expr.type !== expr.local.type;
        let root: Allocation | undefined;
        for (const each of holds(expr)) {
            if (!isCandidate(each)) continue;
            if (
                narrow &&
                !matchesNarrowedType(checker, each, expr.type, fieldsOf)
            )
                continue;
            const group = find(each);
            if (root && root !== group) return false;
            root = group;
        }
        return true;
    };

    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
                    case "property":
                        // A typed array's buffer a native DataView views.
                        if (value.name === "buffer" && viewedBuffers.has(value))
                            use(
                                value.object,
                                (native) =>
                                    isTypedSite(native) &&
                                    native.type !== DATA_VIEW,
                            );
                        else
                            use(
                                value.object,
                                (native) =>
                                    (value.withoutGetter &&
                                        isLayout(native) &&
                                        native.kind === "literal") ||
                                    readsField(value.name)(native),
                            );
                        // A container's method held as a value checks the
                        // object it is then called on.
                        if (
                            checker.getSignaturesOfType(
                                value.type,
                                ts.SignatureKind.Call,
                            ).length > 0
                        )
                            for (const held of holds(value.object))
                                if (!isLayout(held) && !isDictionarySite(held))
                                    escape(
                                        held,
                                        `its method is read as a value at ${site(value.node)}`,
                                    );
                        if (value.name === "length")
                            for (const held of holds(value.object))
                                if (isArraySite(held)) measured.add(held);
                        return;
                    case "element": {
                        if (constantIndex(value.index) === undefined)
                            breakTuple(value.object);
                        const numbered = isNumber(value.index);
                        use(
                            value.object,
                            (native) =>
                                numberedElement(value.index)(native) ||
                                (isStaticNumberType(value.index.type) &&
                                    (isArraySite(native) ||
                                        isTypedSite(native))) ||
                                isJsonSite(native) ||
                                (numbered && record(native)) ||
                                keyed(value.index)(native) ||
                                dictionary(value.index)(native),
                        );
                        use(value.index, isJsonSite);
                        if (numbered)
                            for (const held of holds(value.object))
                                if (isCandidate(held) && record(held))
                                    indexedRecords.add(held);
                        return;
                    }
                    case "assign": {
                        const target = value.target;
                        const jsonAssignable = (rhs: IrExpression): boolean => {
                            const kind = representation(rhs).kind;
                            if (
                                kind === "number" ||
                                kind === "string" ||
                                kind === "boolean" ||
                                kind === "json"
                            )
                                return true;
                            const read = unview(rhs);
                            if (
                                read.kind === "constant" &&
                                (read.value === null ||
                                    read.value === undefined)
                            )
                                return true;
                            const rhsHeld = holds(rhs);
                            return (
                                rhsHeld.length > 0 && rhsHeld.every(isJsonSite)
                            );
                        };
                        const canWriteJson =
                            value.operator === undefined &&
                            jsonAssignable(value.value);
                        const single =
                            (target.kind === "property" ||
                                target.kind === "element") &&
                            singleActiveRoot(target.object);
                        if (
                            target.kind === "property" ||
                            target.kind === "element"
                        )
                            storedIn.set(target.object, value.value);
                        // A field stored; a native array's length set.
                        if (target.kind === "property")
                            use(
                                target.object,
                                (native) =>
                                    single &&
                                    (((isLayout(native) ||
                                        isDictionarySite(native)) &&
                                        hasField(target.name)(native)) ||
                                        (canWriteJson && isJsonSite(native)) ||
                                        (target.name === "length" &&
                                            isArraySite(native))),
                            );
                        else if (target.kind === "element") {
                            use(
                                target.object,
                                (native) =>
                                    single &&
                                    (numberedElement(target.index)(native) ||
                                        (canWriteJson && isJsonSite(native)) ||
                                        keyed(target.index)(native) ||
                                        dictionary(target.index)(native)),
                            );
                            use(target.index, isJsonSite);
                        }
                        if (target.kind === "element")
                            writeLane(target.object, target.index);
                        else if (
                            target.kind === "property" &&
                            target.name === "length"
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
                            target.kind === "property" ||
                            target.kind === "element"
                        )
                            mutates(
                                target.object,
                                value,
                                target.kind === "property"
                                    ? target.name
                                    : undefined,
                            );
                        if (
                            storesValue(value) &&
                            (target.kind === "local" ||
                                target.kind === "static" ||
                                (target.kind === "property" &&
                                    into.length > 0 &&
                                    into.every(
                                        (each) =>
                                            isLayout(each) ||
                                            isDictionarySite(each) ||
                                            (canWriteJson && isJsonSite(each)),
                                    )) ||
                                (target.kind === "element" &&
                                    into.length > 0 &&
                                    into.every(
                                        (each) =>
                                            isArraySite(each) ||
                                            isTypedSite(each) ||
                                            isDictionarySite(each) ||
                                            (canWriteJson &&
                                                isJsonSite(each)) ||
                                            (isLayout(each) &&
                                                keyedFields(
                                                    target.index,
                                                    each,
                                                ) !== undefined),
                                    )))
                        )
                            use(value.value);
                        else if (!storesValue(value))
                            use(value.value, isJsonSite);
                        return;
                    }
                    case "update": {
                        const target = value.target;
                        if (target.kind === "property") {
                            mutates(target.object, value, target.name);
                            use(
                                target.object,
                                (native) =>
                                    (isLayout(native) ||
                                        isDictionarySite(native)) &&
                                    hasField(target.name)(native),
                            );
                        } else if (target.kind === "element") {
                            const { index } = target;
                            mutates(target.object, value);
                            use(
                                target.object,
                                (native) =>
                                    numberedElement(index)(native) ||
                                    keyed(index)(native) ||
                                    dictionary(index)(native),
                            );
                            use(index, isJsonSite);
                            writeLane(target.object, index);
                        }
                        return;
                    }
                    case "call": {
                        const directFn = (
                            call: IrExpression & { kind: "call" },
                        ): IrFunction | undefined =>
                            call.callee.kind === "function" &&
                            !call.callee.receiver
                                ? call.callee.function
                                : directLocal(call) &&
                                    call.callee.kind === "value"
                                  ? (calledFunction(call.callee.value) ??
                                    undefined)
                                  : undefined;
                        const useCallArgs = (
                            target: IrFunction | undefined,
                        ): void => {
                            value.arguments.forEach((argument) => {
                                if (!argument.spread) use(argument.value);
                                else if (spreadsLanes(argument)) {
                                    use(argument.value, isArraySite);
                                    tupleSpreadCalls.push([
                                        value,
                                        argument.value,
                                        target,
                                    ]);
                                }
                            });
                        };
                        if (direct(value)) useCallArgs(directFn(value));
                        else if (
                            value.callee.kind === "value" &&
                            value.arguments.every(
                                (argument) =>
                                    !argument.spread || spreadsLanes(argument),
                            )
                        ) {
                            // Optional calls test for absence before the same native
                            // closure or FunctionRef call, including its arguments.
                            const closureHolders = holds(value.callee.value);
                            use(value.callee.value, isFunction);
                            if (
                                closureHolders.length >= 1 &&
                                closureHolders.every(
                                    (each): each is IrFunction =>
                                        isFunction(each) && plain(each),
                                )
                            ) {
                                useCallArgs(
                                    closureHolders.length === 1
                                        ? closureHolders[0]
                                        : undefined,
                                );
                                closureValueCalls.push([value, closureHolders]);
                            }
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            nativeArrayMethod(value.callee.name) &&
                            (nativeArrayCallbackIndex(value.callee.name) ===
                                undefined ||
                                directCallback(value) ||
                                sortsText(value))
                        ) {
                            use(value.callee.receiver, array);
                            breakTuple(value.callee.receiver);
                            if (
                                value.callee.receiver &&
                                mutatesArray(value.callee.name)
                            )
                                mutates(value.callee.receiver, value);
                            // What a dynamic array takes is dynamic.
                            if (
                                value.callee.receiver &&
                                holds(value.callee.receiver).length > 0 &&
                                holds(value.callee.receiver).every(array)
                            )
                                value.arguments.forEach((argument, index) => {
                                    if (!argument.spread) {
                                        const searchesEquality =
                                            index === 0 &&
                                            value.callee.kind === "intrinsic" &&
                                            (value.callee.name ===
                                                "Array.prototype.indexOf" ||
                                                value.callee.name ===
                                                    "Array.prototype.lastIndexOf" ||
                                                value.callee.name ===
                                                    "Array.prototype.includes");
                                        use(
                                            argument.value,
                                            searchesEquality
                                                ? (native) =>
                                                      !isFunction(native)
                                                : allowAll,
                                        );
                                        if (
                                            value.callee.kind === "intrinsic" &&
                                            value.callee.name ===
                                                "Array.prototype.concat"
                                        )
                                            breakTuple(argument.value);
                                    }
                                    // `push(...values)`, `unshift(...values)`,
                                    // and `splice(at, count, ...values)` of a native array.
                                    else if (
                                        value.callee.kind === "intrinsic" &&
                                        (value.callee.name ===
                                            "Array.prototype.push" ||
                                            value.callee.name ===
                                                "Array.prototype.unshift" ||
                                            (value.callee.name ===
                                                "Array.prototype.splice" &&
                                                index >= 2 &&
                                                index ===
                                                    value.arguments.length - 1))
                                    ) {
                                        use(argument.value, array);
                                        breakTuple(argument.value);
                                    }
                                });
                            // A dynamic array calls it directly too.
                            else if (dynamicArrayCallback(value))
                                use(value.arguments[0]!.value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Array.from" &&
                            value.arguments.length >= 1 &&
                            value.arguments.length <= 2 &&
                            !value.arguments[0]!.spread &&
                            (value.arguments.length === 1 ||
                                directCallback(value))
                        ) {
                            const source = value.arguments[0]!.value;
                            if (
                                isLengthOnlyObject(source) &&
                                value.arguments.length === 2 &&
                                directCallback(value)
                            ) {
                                use(source, isLayout);
                            } else if (!isLengthOnlyObject(source)) {
                                const iter = mapIteration(source);
                                if (iter)
                                    use(
                                        iter.receiver,
                                        (native) =>
                                            iteratedSite(iter.part, native) !==
                                            undefined,
                                    );
                                else {
                                    use(
                                        source,
                                        (native) =>
                                            isArraySite(native) ||
                                            isSetSite(native),
                                    );
                                    breakTuple(source);
                                }
                            }
                            if (
                                value.arguments[1] &&
                                !value.arguments[1].spread
                            )
                                use(value.arguments[1].value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Object.freeze" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            use(
                                value.arguments[0]!.value,
                                (native) =>
                                    isLayout(native) ||
                                    isArraySite(native) ||
                                    isDictionarySite(native),
                            );
                            frozenTargets.push(value.arguments[0]!.value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Object.isFrozen" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            use(value.arguments[0]!.value);
                            frozenQueries.push(value.arguments[0]!.value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.receiver &&
                            value.callee.name.startsWith(
                                `${DATA_VIEW}.prototype.`,
                            )
                        ) {
                            // A native DataView's reads and writes.
                            use(
                                value.callee.receiver,
                                (native) =>
                                    isTypedSite(native) &&
                                    native.type === DATA_VIEW,
                            );
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            ((typedMethod(value.callee, "fill") &&
                                value.arguments.length >= 1 &&
                                value.arguments.length <= 3) ||
                                (typedMethod(value.callee, "reverse") &&
                                    value.arguments.length === 0)) &&
                            value.arguments.every(
                                (argument) => !argument.spread,
                            )
                        ) {
                            use(value.callee.receiver, isTypedSite);
                            for (const argument of value.arguments)
                                use(argument.value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            typedMethod(value.callee, "set") &&
                            (value.arguments.length === 1 ||
                                value.arguments.length === 2) &&
                            value.arguments.every(
                                (argument) => !argument.spread,
                            )
                        ) {
                            use(value.callee.receiver, isTypedSite);
                            useNumericSource(value.arguments[0]!.value);
                            use(value.arguments[1]?.value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            typedMethod(value.callee, "map") &&
                            value.arguments.length >= 1 &&
                            value.arguments.length <= 2 &&
                            value.arguments.every(
                                (argument) => !argument.spread,
                            )
                        ) {
                            use(value.callee.receiver, isTypedSite);
                            typedCopies.push([value.callee.receiver!, value]);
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
                            typedCopies.push([value.callee.receiver!, value]);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            (value.callee.name === "WeakMap.prototype.get" ||
                                value.callee.name === "WeakMap.prototype.set" ||
                                value.callee.name === "WeakMap.prototype.has" ||
                                value.callee.name ===
                                    "WeakMap.prototype.delete" ||
                                value.callee.name === "WeakSet.prototype.add" ||
                                value.callee.name === "WeakSet.prototype.has" ||
                                value.callee.name ===
                                    "WeakSet.prototype.delete") &&
                            value.arguments.length >= 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            // Weak collections only read a key's object identity
                            // (`WeakIdentity`), never its fields: native structs,
                            // classes, and arrays stay native as keys; a native
                            // WeakMap also keeps its stored values native.
                            const isWeakMap =
                                value.callee.name.startsWith(
                                    "WeakMap.prototype.",
                                );
                            if (isWeakMap && value.callee.receiver)
                                use(
                                    value.callee.receiver,
                                    (native) =>
                                        isMapSite(native) &&
                                        Boolean(native.weak),
                                );
                            use(
                                value.arguments[0]!.value,
                                (native) =>
                                    isLayout(native) ||
                                    isArraySite(native) ||
                                    (isTypedSite(native) &&
                                        native.type !== DATA_VIEW),
                            );
                            breakTuple(value.arguments[0]!.value);
                            if (
                                isWeakMap &&
                                value.callee.name === "WeakMap.prototype.set" &&
                                value.callee.receiver &&
                                holds(value.callee.receiver).length > 0 &&
                                value.arguments[1] &&
                                !value.arguments[1].spread
                            )
                                use(value.arguments[1].value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name.endsWith(".from") &&
                            typedArrayClassElementCpp(
                                value.callee.name.slice(0, -".from".length),
                            ) !== undefined &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            useNumericSource(value.arguments[0]!.value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            mapMethodCall(value) &&
                            !mapMethodCall(value)!.weak &&
                            nativeMapMethod(mapMethodCall(value)!.name) &&
                            (value.callee.name !== "Map.prototype.forEach" ||
                                directCallback(value))
                        ) {
                            const receiver = mapMethodCall(value)!.receiver;
                            use(
                                receiver,
                                (native) => isMapSite(native) && !native.weak,
                            );
                            if (holds(receiver).length > 0)
                                value.arguments.forEach((argument) => {
                                    if (!argument.spread) use(argument.value);
                                });
                            queryKey(value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Object.keys" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            // A struct's keys are its fields' names,
                            // where its literals share them; a dictionary's
                            // keys are read in JS own-key order.
                            const keyedValue = value.arguments[0]!.value;
                            use(
                                keyedValue,
                                (native) =>
                                    isLayout(native) ||
                                    isDictionarySite(native) ||
                                    isJsonSite(native),
                            );
                            const roots = new Set(
                                holds(keyedValue)
                                    .filter(isLayout)
                                    .filter(isCandidate)
                                    .map(find),
                            );
                            if (
                                [...roots].some(
                                    (root) =>
                                        !fieldsAreKeys(
                                            candidateLayoutsByRoot.get(root) ??
                                                [],
                                        ),
                                )
                            )
                                genericUses.push([
                                    keyedValue,
                                    "its keys are read, which its literals do not share or stores may add to",
                                ]);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Object.entries" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            const entriesArg = value.arguments[0]!.value;
                            use(
                                entriesArg,
                                (native) =>
                                    fixedFields(native) ||
                                    isDictionarySite(native) ||
                                    isJsonSite(native),
                            );
                            if (
                                !nativeConsumedCalls.has(value) ||
                                holds(entriesArg).some(isLayout)
                            )
                                boxedValueSources.push(entriesArg);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Object.assign" &&
                            value.arguments.length >= 2 &&
                            value.arguments.every((arg) => !arg.spread) &&
                            holds(value.arguments[0]!.value).length > 0 &&
                            holds(value.arguments[0]!.value).every(
                                (native) =>
                                    isLayout(native) && isCandidate(native),
                            ) &&
                            value.arguments
                                .slice(1)
                                .every(
                                    (arg) =>
                                        holds(arg.value).length > 0 &&
                                        holds(arg.value).every(
                                            (native) =>
                                                isCandidate(native) &&
                                                plainFields(native),
                                        ),
                                )
                        ) {
                            const target = value.arguments[0]!.value;
                            const sources = value.arguments
                                .slice(1)
                                .map((arg) => arg.value);
                            const targetLayouts =
                                holds(target).filter(isLayout);
                            const allFieldsPresent = sources.every((source) =>
                                holds(source)
                                    .filter(isLayout)
                                    .every((srcLayout) =>
                                        fieldNames([srcLayout]).every((name) =>
                                            targetLayouts.every(hasField(name)),
                                        ),
                                    ),
                            );
                            if (allFieldsPresent) {
                                mutates(target, value);
                                use(target, isLayout);
                                for (const source of sources)
                                    use(source, (native) =>
                                        copiedNatively(native),
                                    );
                                assignCopies.push([target, sources]);
                            }
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Array.isArray" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            use(value.arguments[0]!.value);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "JSON.stringify" &&
                            value.arguments.length >= 1 &&
                            value.arguments.length <= 3 &&
                            value.arguments.every(
                                (argument) => !argument.spread,
                            ) &&
                            (value.arguments.length < 2 ||
                                (() => {
                                    const replacer = unview(
                                        value.arguments[1]!.value,
                                    );
                                    return (
                                        replacer.kind === "constant" &&
                                        (replacer.value === null ||
                                            replacer.value === undefined)
                                    );
                                })())
                        ) {
                            use(value.arguments[0]!.value, isJsonSite);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            NATIVE_SPREAD_INTRINSICS.has(value.callee.name) &&
                            value.arguments.some((argument) => argument.spread)
                        ) {
                            // `Math.min(limit, ...values)` of native arrays.
                            for (const argument of value.arguments)
                                if (argument.spread) {
                                    use(argument.value, array);
                                    breakTuple(argument.value);
                                } else use(argument.value, isJsonSite);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.arguments.every(
                                (argument) => !argument.spread,
                            ) &&
                            (value.callee.name === "console.log" ||
                                value.callee.name === "console.warn" ||
                                value.callee.name === "console.error" ||
                                value.callee.name === "console.info" ||
                                value.callee.name === "Number" ||
                                value.callee.name === "String" ||
                                value.callee.name === "Boolean" ||
                                value.callee.name === "Number.isFinite" ||
                                value.callee.name === "Number.isNaN" ||
                                value.callee.name === "isNaN" ||
                                value.callee.name === "isFinite" ||
                                value.callee.name === "parseInt" ||
                                value.callee.name === "parseFloat" ||
                                value.callee.name.startsWith("Math."))
                        ) {
                            for (const argument of value.arguments)
                                use(argument.value, isJsonSite);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.name === "Object.values" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        )
                            use(
                                value.arguments[0]!.value,
                                (native) =>
                                    toldFields(native) ||
                                    isDictionarySite(native) ||
                                    isJsonSite(native),
                            );
                        else if (
                            value.callee.kind === "intrinsic" &&
                            NATIVE_SET_INTRINSICS.has(value.callee.name) &&
                            (value.callee.name !== "Set.prototype.forEach" ||
                                directCallback(value)) &&
                            ((value.callee.name !== "Set.prototype.values" &&
                                value.callee.name !== "Set.prototype.keys") ||
                                value.arguments.length === 0)
                        ) {
                            use(value.callee.receiver, isSetSite);
                            if (
                                value.callee.receiver &&
                                holds(value.callee.receiver).length > 0
                            ) {
                                if (
                                    (value.callee.name ===
                                        "Set.prototype.add" ||
                                        value.callee.name ===
                                            "Set.prototype.has" ||
                                        value.callee.name ===
                                            "Set.prototype.delete") &&
                                    value.arguments.length === 1 &&
                                    !value.arguments[0]!.spread
                                ) {
                                    use(value.arguments[0]!.value);
                                    if (
                                        value.callee.name !==
                                        "Set.prototype.add"
                                    )
                                        setQueries.push([
                                            value.callee.receiver,
                                            value.arguments[0]!.value,
                                        ]);
                                } else if (
                                    value.callee.name ===
                                        "Set.prototype.forEach" &&
                                    value.arguments[0] &&
                                    !value.arguments[0].spread
                                )
                                    use(value.arguments[0].value);
                                else if (
                                    (value.callee.name ===
                                        "Set.prototype.values" ||
                                        value.callee.name ===
                                            "Set.prototype.keys") &&
                                    !nativeConsumedCalls.has(value)
                                )
                                    boxedValueSources.push(
                                        value.callee.receiver,
                                    );
                            }
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            SCHEDULERS.has(value.callee.name) &&
                            value.arguments.every((arg) => !arg.spread)
                        ) {
                            const schedKind = SCHEDULERS.get(value.callee.name);
                            const maxParams = schedKind === "frame" ? 1 : 0;
                            const maxArgs =
                                schedKind === "timeout" ||
                                schedKind === "interval"
                                    ? 2
                                    : 1;
                            // An idle callback's deadline is a dynamic object.
                            if (
                                schedKind !== "idle" &&
                                value.arguments.length >= 1 &&
                                value.arguments.length <= maxArgs
                            )
                                use(
                                    value.arguments[0]!.value,
                                    (native) =>
                                        isFunction(native) &&
                                        native.parameters.length <= maxParams &&
                                        native.parameters.every((p) => !p.rest),
                                );
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            (value.callee.name === "Promise.prototype.then" ||
                                value.callee.name ===
                                    "Promise.prototype.catch" ||
                                value.callee.name ===
                                    "Promise.prototype.finally") &&
                            value.arguments.every((arg) => !arg.spread)
                        ) {
                            const maxParams =
                                value.callee.name ===
                                "Promise.prototype.finally"
                                    ? 0
                                    : 1;
                            const maxArgs =
                                value.callee.name === "Promise.prototype.then"
                                    ? 2
                                    : 1;
                            if (value.arguments.length <= maxArgs) {
                                const recv = value.callee.receiver;
                                const recvHolders = recv ? holds(recv) : [];
                                const hasNativePromiseReceiver =
                                    recv !== undefined &&
                                    !value.optional &&
                                    recvHolders.length > 0 &&
                                    recvHolders.every(isPromiseSite);
                                const arg0 = value.arguments[0];
                                const arg0Holders = arg0
                                    ? holds(arg0.value)
                                    : [];
                                const arg0IsNativeCallback =
                                    arg0 !== undefined &&
                                    absentOf(arg0.value.type) === "none" &&
                                    arg0Holders.length > 0 &&
                                    arg0Holders.every(isFunction) &&
                                    arg0Holders.every(
                                        (native) =>
                                            native.parameters.length <= 1 &&
                                            native.parameters.every(
                                                (p) => !p.rest,
                                            ),
                                    );
                                if (hasNativePromiseReceiver) {
                                    if (
                                        value.callee.name ===
                                        "Promise.prototype.then"
                                    ) {
                                        if (arg0IsNativeCallback) {
                                            use(recv, isPromiseSite);
                                            nativePromiseThenCalls.push([
                                                recv,
                                                arg0.value,
                                            ]);
                                        } else {
                                            use(
                                                recv,
                                                (native) =>
                                                    isPromiseSite(native) &&
                                                    native.element.values
                                                        .length === 0,
                                            );
                                        }
                                    } else {
                                        const discarded =
                                            discardedExpressions.has(
                                                unview(value),
                                            );
                                        use(
                                            recv,
                                            (native) =>
                                                isPromiseSite(native) &&
                                                (native.element.values
                                                    .length === 0 ||
                                                    discarded),
                                        );
                                    }
                                }
                                const calleeName = value.callee.name;
                                value.arguments.forEach((arg, argIndex) => {
                                    const fnHolders = holds(arg.value).filter(
                                        isFunction,
                                    );
                                    if (fnHolders.length === 0) return;
                                    const allowTypedFulfilledParam =
                                        hasNativePromiseReceiver &&
                                        calleeName ===
                                            "Promise.prototype.then" &&
                                        argIndex === 0;
                                    use(
                                        arg.value,
                                        (native) =>
                                            isFunction(native) &&
                                            absentOf(arg.value.type) ===
                                                "none" &&
                                            native.parameters.length <=
                                                maxParams &&
                                            native.parameters.every(
                                                (p) =>
                                                    !p.rest &&
                                                    (allowTypedFulfilledParam ||
                                                        holds(p.local)
                                                            .length === 0),
                                            ),
                                    );
                                    for (const cb of fnHolders)
                                        promiseReturningCallbacks.add(cb);
                                });
                            }
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            (value.callee.name ===
                                "EventTarget.prototype.addEventListener" ||
                                value.callee.name === "addEventListener" ||
                                value.callee.name ===
                                    "document.addEventListener") &&
                            value.arguments.length >= 2 &&
                            value.arguments.length <= 3 &&
                            value.arguments.every((arg) => !arg.spread)
                        ) {
                            const typeArg = unview(value.arguments[0]!.value);
                            const listenerArg = unview(
                                value.arguments[1]!.value,
                            );
                            const eventName =
                                typeArg.kind === "constant" &&
                                typeof typeArg.value === "string"
                                    ? typeArg.value
                                    : undefined;
                            const isWindowOrDoc =
                                value.callee.name === "addEventListener" ||
                                value.callee.name ===
                                    "document.addEventListener";
                            const receiverRep = value.callee.receiver
                                ? representation(value.callee.receiver)
                                : undefined;
                            const hasDomTarget =
                                value.callee.receiver !== undefined &&
                                ((receiverRep?.kind === "handle" &&
                                    receiverRep.handle === "ui-element") ||
                                    value.callee.receiver.type
                                        .getSymbol()
                                        ?.getName() === "HTMLCanvasElement");
                            const hasKnownOpts =
                                eventName !== undefined &&
                                (value.callee.name === "addEventListener"
                                    ? windowListenerFamily(eventName) !==
                                          undefined &&
                                      windowListenerFamily(eventName) !==
                                          "custom"
                                    : value.callee.name ===
                                        "document.addEventListener"
                                      ? windowListenerFamily(eventName) !==
                                            undefined &&
                                        windowListenerFamily(eventName) !==
                                            "custom"
                                      : hasDomTarget &&
                                        domListenerFamily(eventName) !==
                                            undefined &&
                                        domListenerFamily(eventName) !==
                                            "custom");
                            const supportedEvent =
                                eventName !== undefined &&
                                (value.callee.name === "addEventListener"
                                    ? (windowListenerFamily(eventName) !==
                                          undefined &&
                                          windowListenerFamily(eventName) !==
                                              "custom") ||
                                      ((eventName === "error" ||
                                          eventName === "unhandledrejection") &&
                                          value.arguments.length === 2)
                                    : value.callee.name ===
                                        "document.addEventListener"
                                      ? eventName === "visibilitychange" ||
                                        eventName === "pointerlockchange" ||
                                        (windowListenerFamily(eventName) !==
                                            undefined &&
                                            windowListenerFamily(eventName) !==
                                                "custom")
                                      : hasDomTarget &&
                                        domListenerFamily(eventName) !==
                                            undefined &&
                                        domListenerFamily(eventName) !==
                                            "custom");
                            if (
                                supportedEvent &&
                                listenerArg.kind === "closure" &&
                                (isWindowOrDoc || hasDomTarget)
                            ) {
                                use(
                                    value.arguments[1]!.value,
                                    (native) =>
                                        isFunction(native) &&
                                        native.parameters.length <= 1 &&
                                        native.parameters.every((p) => !p.rest),
                                );
                            }
                            const optArg =
                                value.arguments[2] &&
                                unview(value.arguments[2].value);
                            if (
                                hasKnownOpts &&
                                optArg?.kind === "object" &&
                                !optArg.layout.fields.some(
                                    (f) => f.name === "signal",
                                ) &&
                                optArg.fields.every((field) => {
                                    const value = unview(field);
                                    return (
                                        value.kind === "constant" &&
                                        (typeof value.value === "boolean" ||
                                            value.value === undefined)
                                    );
                                })
                            )
                                use(value.arguments[2]!.value, isLayout);
                        } else if (value.callee.kind === "method") {
                            const name = value.callee.name;
                            // `object.<vector>.set(...q)` on an engine object reads
                            // a native tuple or numeric array lane by lane (`lanes`).
                            const vectorReceiver = unview(
                                value.callee.receiver,
                            );
                            if (
                                name === "set" &&
                                value.arguments.length === 1 &&
                                value.arguments[0]!.spread &&
                                vectorReceiver.kind === "property" &&
                                engineHandleKind(vectorReceiver.object.type) !==
                                    undefined
                            ) {
                                const spreadArg = value.arguments[0]!.value;
                                const fixed = fixedTupleElements(
                                    checker,
                                    spreadArg.type,
                                );
                                const numericSpread = fixed
                                    ? fixed.length > 0 &&
                                      fixed.every(
                                          (each) =>
                                              representationOf(
                                                  checker,
                                                  each,
                                                  bakedVideos,
                                              ).kind === "number",
                                      )
                                    : (() => {
                                          const el = arrayElementType(
                                              checker,
                                              spreadArg.type,
                                          );
                                          return (
                                              el !== undefined &&
                                              representationOf(
                                                  checker,
                                                  el,
                                                  bakedVideos,
                                              ).kind === "number"
                                          );
                                      })();
                                if (numericSpread) use(spreadArg, isArraySite);
                            } else if (
                                engineHandleKind(value.callee.receiver.type) !==
                                undefined
                            ) {
                                for (const argument of value.arguments)
                                    if (argument.spread) {
                                        const fixed = fixedTupleElements(
                                            checker,
                                            argument.value.type,
                                        );
                                        if (
                                            fixed &&
                                            fixed.length > 0 &&
                                            fixed.every(
                                                (each) =>
                                                    representationOf(
                                                        checker,
                                                        each,
                                                        bakedVideos,
                                                    ).kind === "number",
                                            )
                                        )
                                            use(argument.value, isArraySite);
                                    }
                            }
                            const singleReceiver = singleActiveRoot(
                                value.callee.receiver,
                            );
                            const receivers = holds(value.callee.receiver);
                            const { receiver } = value.callee;
                            const called = calledFields(receiver, name);
                            // `object.f?.(...)` where nothing ever gives `f`
                            // evaluates no argument.
                            if (
                                value.optional &&
                                called?.followed &&
                                called.held.length === 0
                            ) {
                                use(receiver, isLayout);
                                for (const argument of value.arguments)
                                    use(argument.value);
                                uncalled.add(value);
                                return;
                            }
                            // One of several structs: each its own method
                            // or function field.
                            const members =
                                !singleReceiver && closedMethodCalls.has(value)
                                    ? receivers.map((each) =>
                                          dispatchedFunctions(each, name),
                                      )
                                    : [];
                            if (
                                members.length > 0 &&
                                members.every((each) => each !== undefined)
                            ) {
                                use(receiver, isLayout);
                                for (const held of new Set(members))
                                    if (held.length > 0)
                                        closureValueCalls.push([value, held]);
                            } else
                                use(
                                    receiver,
                                    (native) =>
                                        singleReceiver &&
                                        (nativeMethod(name)(native) ||
                                            // What the field gives is called
                                            // as a value: its receiver is not
                                            // one's `this`, or is boxed for
                                            // the functions held dynamically.
                                            called?.held.some(
                                                (each) =>
                                                    isFunction(each) &&
                                                    readsReceiver(each) &&
                                                    isCandidate(each),
                                            ) === false ||
                                            (isMapSite(native) &&
                                                (native.weak
                                                    ? nativeWeakMapMethod(name)
                                                    : nativeMapMethod(name)))),
                                );
                            queryKey(value);
                            // What a native class's method, a native map, or
                            // a closed-set interface method takes stays native
                            // while they do.
                            const nativeClassReceivers =
                                singleReceiver &&
                                receivers.length > 0 &&
                                receivers.every(
                                    (each) =>
                                        isLayout(each) &&
                                        each.class?.methods.get(name) !==
                                            undefined &&
                                        plain(each.class.methods.get(name)!),
                                );
                            const nativeFieldCallFns =
                                singleReceiver && called
                                    ? calledNatively(called.held)
                                    : undefined;
                            // A dynamic call of what the field gives.
                            if (singleReceiver && called && !nativeFieldCallFns)
                                for (const each of called.held)
                                    if (isCandidate(each))
                                        escape(
                                            each,
                                            `called as a dynamic function at ${site(value.node)}`,
                                        );
                            const hasSpread = value.arguments.some(
                                (a) => a.spread,
                            );
                            const nativeFieldTupleSpread =
                                nativeFieldCallFns !== undefined &&
                                nativeFieldCallFns.length === 1 &&
                                hasSpread &&
                                value.arguments.every(
                                    (a) => !a.spread || spreadsLanes(a),
                                );
                            if (nativeFieldCallFns) {
                                closureValueCalls.push([
                                    value,
                                    nativeFieldCallFns,
                                ]);
                                if (hasSpread && !nativeFieldTupleSpread)
                                    for (const calleeFn of nativeFieldCallFns)
                                        escape(
                                            calleeFn,
                                            `called with a spread argument at ${site(value.node)}`,
                                        );
                            }
                            if (
                                closedMethodCalls.has(value) ||
                                (receivers.length > 0 &&
                                    (receivers.every(isMapSite) ||
                                        nativeClassReceivers ||
                                        nativeFieldCallFns !== undefined))
                            )
                                value.arguments.forEach((argument) => {
                                    if (!argument.spread) use(argument.value);
                                    else if (
                                        (nativeClassReceivers ||
                                            nativeFieldTupleSpread) &&
                                        spreadsLanes(argument)
                                    ) {
                                        use(argument.value, isArraySite);
                                        const sole = nativeFieldTupleSpread
                                            ? nativeFieldCallFns[0]
                                            : receivers.length === 1 &&
                                                isLayout(receivers[0]!)
                                              ? receivers[0].class?.methods.get(
                                                    name,
                                                )
                                              : undefined;
                                        tupleSpreadCalls.push([
                                            value,
                                            argument.value,
                                            sole,
                                        ]);
                                    }
                                });
                        }
                        engineTypedArguments(value);
                        return;
                    }
                    // A typed array copies a native number array's or
                    // typed array's elements; a set, any native range or iterable.
                    case "new-intrinsic":
                        if (
                            value.name === "Set" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            const source = value.arguments[0]!.value;
                            const iter = mapIteration(source);
                            if (iter)
                                use(
                                    iter.receiver,
                                    (native) =>
                                        iteratedSite(iter.part, native) !==
                                        undefined,
                                );
                            else {
                                use(
                                    source,
                                    (native) =>
                                        isArraySite(native) ||
                                        isSetSite(native) ||
                                        (isTypedSite(native) &&
                                            native.type !== DATA_VIEW),
                                );
                                breakTuple(source);
                            }
                        } else if (
                            value.name === "Map" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            const outer = unview(value.arguments[0]!.value);
                            const pairs = mapEntryPairs(outer);
                            if (pairs && outer.kind === "array") {
                                use(value.arguments[0]!.value, isArraySite);
                                for (const entry of outer.elements)
                                    use(entry.value, isArraySite);
                                for (const [k, v] of pairs) {
                                    use(k);
                                    use(v);
                                }
                            }
                        } else if (
                            typedArrayClassElementCpp(value.name) &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            use(
                                value.arguments[0]!.value,
                                (native) =>
                                    isArraySite(native) || isTypedSite(native),
                            );
                            breakTuple(value.arguments[0]!.value);
                        }
                        return;
                    case "new":
                        if (
                            nativeClasses.has(value.class) &&
                            (!value.class.construct ||
                                plain(value.class.construct))
                        )
                            value.arguments.forEach((argument) => {
                                if (!argument.spread) use(argument.value);
                                else if (spreadsLanes(argument)) {
                                    use(argument.value, isArraySite);
                                    tupleSpreadCalls.push([
                                        value,
                                        argument.value,
                                        value.class.construct,
                                    ]);
                                }
                            });
                        return;
                    // A native array, set, or set iterator spreads its elements into one.
                    case "array":
                        value.elements.forEach((element) => {
                            if (!element.spread) use(element.value);
                            else {
                                const iter = mapIteration(element.value);
                                if (iter)
                                    use(
                                        iter.receiver,
                                        (native) =>
                                            iteratedSite(iter.part, native) !==
                                            undefined,
                                    );
                                else {
                                    use(
                                        element.value,
                                        (native) =>
                                            array(native) || isSetSite(native),
                                    );
                                    breakTuple(element.value);
                                }
                            }
                        });
                        return;
                    case "object":
                        value.fields.forEach((each) => use(each));
                        return;
                    // A spread copies a native literal's fields where
                    // each of its literals has every one from the start,
                    // looking through conditional/logical spread wrappers.
                    case "object-members": {
                        const targetIsDynamicLiteral =
                            !isCandidate(value.layout) ||
                            value.members.some(
                                (m) =>
                                    m.kind === "keyed" || m.kind === "accessor",
                            );
                        const useSpread = (
                            expr: IrExpression,
                            copy: IrCopy,
                        ): void => {
                            const raw = unview(expr);
                            const wrapper =
                                raw.kind === "conditional" ||
                                (raw.kind === "logical" &&
                                    (raw.operator === "&&" ||
                                        raw.operator === "??"));
                            if (!wrapper && !isNoOpSpreadSource(raw)) {
                                use(
                                    expr,
                                    (native) =>
                                        fixedFields(native) ||
                                        (targetIsDynamicLiteral
                                            ? toldFields(native)
                                            : copiedNatively(native, copy) ||
                                              isJsonSite(native)) ||
                                        isDictionarySite(native),
                                );
                                return;
                            }
                            use(expr);
                            if (raw !== expr) use(raw);
                            if (raw.kind === "conditional") {
                                use(raw.test);
                                useSpread(raw.then, copy);
                                useSpread(raw.otherwise, copy);
                            } else if (raw.kind === "logical") {
                                if (raw.operator === "&&") use(raw.left);
                                else useSpread(raw.left, copy);
                                useSpread(raw.right, copy);
                            }
                        };
                        for (const member of value.members)
                            if (member.kind === "field") use(member.value);
                            else if (isCopy(member))
                                useSpread(member.value, member);
                        return;
                    }
                    case "binary":
                        if (EQUALITY_OPERATORS.has(value.operator)) {
                            use(value.left);
                            use(value.right);
                            equalityPairs.push([value.left, value.right]);
                        }
                        // A dictionary's or JSON object's own keys and inherited members,
                        // or a constant-key property check on a native struct/variant.
                        else if (value.operator === "in") {
                            const leftConst = unview(value.left);
                            const key =
                                leftConst.kind === "constant"
                                    ? leftConst.value
                                    : undefined;
                            use(value.left, isJsonSite);
                            use(
                                value.right,
                                (native) =>
                                    dictionary(value.left)(native) ||
                                    isJsonSite(native) ||
                                    (typeof key === "string" &&
                                        toldPresence(native, key)),
                            );
                        } else if (value.operator !== "instanceof") {
                            use(value.left, isJsonSite);
                            use(value.right, isJsonSite);
                        }
                        return;
                    case "delete":
                        if (value.target.kind === "property") {
                            mutates(
                                value.target.object,
                                value,
                                value.target.name,
                            );
                            use(
                                value.target.object,
                                (native) =>
                                    (isLayout(native) && !native.class) ||
                                    isDictionarySite(native) ||
                                    isJsonSite(native),
                            );
                        } else if (value.target.kind === "element") {
                            const index = value.target.index;
                            mutates(value.target.object, value);
                            use(
                                value.target.object,
                                (native) =>
                                    dictionary(index)(native) ||
                                    isJsonSite(native),
                            );
                            use(index, isJsonSite);
                        }
                        return;
                    case "unary":
                        if (
                            value.operator === "!" ||
                            value.operator === "typeof" ||
                            value.operator === "void"
                        )
                            use(value.operand);
                        else use(value.operand, isJsonSite);
                        return;
                    case "template":
                        for (const part of value.values) use(part, isJsonSite);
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
                    case "sequence":
                        for (const each of value.expressions) use(each);
                        return;
                    case "optional-chain":
                        use(value.value);
                        return;
                    case "view":
                        use(value.value);
                        return;
                    // What is no promise is given back after a turn.
                    case "await":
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
                        use(
                            statement.value,
                            fn.async
                                ? (native) => !isPromiseSite(native)
                                : allowAll,
                        );
                        return;
                    case "expression":
                        use(statement.value);
                        return;
                    case "if":
                    case "loop":
                        use(statement.test);
                        return;
                    case "for-in":
                        use(
                            statement.object,
                            (native) =>
                                isDictionarySite(native) || isJsonSite(native),
                        );
                        return;
                    case "for-of": {
                        const iteration = mapIteration(statement.iterable);
                        if (iteration)
                            use(
                                iteration.receiver,
                                (native) =>
                                    iteratedSite(iteration.part, native) !==
                                    undefined,
                            );
                        const entriesObject = entryLoops.has(statement.local)
                            ? objectEntriesOf(statement.iterable)
                            : undefined;
                        if (entriesObject)
                            use(
                                entriesObject,
                                (native) =>
                                    fixedFields(native) ||
                                    isDictionarySite(native) ||
                                    isJsonSite(native),
                            );
                        use(
                            statement.iterable,
                            (native) =>
                                array(native) ||
                                isSetSite(native) ||
                                isJsonSite(native) ||
                                (isMapSite(native) &&
                                    !native.weak &&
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
            if (allowed === allowAll) return;
            const allHeld = holds(value).filter(isCandidate);
            if (allHeld.length === 0) return;
            let active = allHeld;
            if (value.kind === "local" && value.type !== value.local.type) {
                const narrowed = allHeld.filter((each) =>
                    matchesNarrowedType(checker, each, value.type, fieldsOf),
                );
                if (
                    narrowed.length > 0 ||
                    primitiveUnionMembers(checker, value.type).length > 0
                )
                    active = narrowed;
            }
            if (!active.every((each) => allowed?.(each)))
                genericUses.push([
                    value,
                    `a use native code does not spell: ${value.kind} in ${useContext(value.node)} at ${site(value.node)}`,
                ]);
        });

    const restrictedUses = new Map<IrExpression, IrExpression | undefined>();
    for (const [value, allowed] of uses)
        if (allowed !== allowAll && holds(value).some(isCandidate))
            restrictedUses.set(value, storedIn.get(value));
    return {
        uncalled,
        restrictedUses,
        genericUses,
        libraryCallbacks,
        typedCopies,
        equalityPairs,
        setQueries,
        boxedValueSources,
        tupleSpreadCalls,
        closureValueCalls,
        promiseReturningCallbacks,
        nativePromiseThenCalls,
        indexedRecords,
        askedForKeys,
        notTuples,
        measured,
        frozenTargets,
        frozenQueries,
        mutatedAllocations,
        assignCopies,
    };
}
