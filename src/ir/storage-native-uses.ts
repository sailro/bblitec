import ts from "typescript";
import { keyIndex } from "../compiler/syntax.js";
import { site } from "./print.js";
import { mutatingArrayMethods } from "../compiler/receiver-methods.js";
import {
    arrayElementType,
    fixedTupleElements,
    presentMembers,
    unionMembers,
} from "../compiler/type-facts.js";
import {
    engineCallName,
    type IrCallee,
    type IrClass,
    type IrClosedMethodTarget,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrProgram,
    type IrRepresentation,
    type IrStored,
    unview,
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
    absentOf,
    calledFunction,
    constantIndex,
    directCallback,
    engineHandleKind,
    isArraySite,
    isDictionarySite,
    isFunction,
    isJsonSite,
    isLayout,
    isLengthOnlyObject,
    isMapSite,
    isPromiseSite,
    isSetSite,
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
    readonly closedNativeAsync: ReadonlySet<IrFunction>;
    readonly directLocal: (value: IrExpression & { kind: "call" }) => boolean;
    readonly readsThis: (fn: IrFunction) => boolean;
    readonly isCandidate: (value: Allocation) => boolean;
    readonly find: (value: Allocation) => Allocation;
    readonly escape: (value: Allocation, reason: string) => void;
    readonly holds: (value: IrExpression | IrLocal) => readonly Allocation[];
    readonly fieldNames: (layouts: readonly IrLayout[]) => string[];
    readonly lacked: (layouts: readonly IrLayout[], name: string) => boolean;
    readonly keys: (layout: IrLayout) => string;
    readonly viewedBuffers: ReadonlySet<IrExpression>;
    readonly reachableFunctions: ReadonlySet<IrFunction>;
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
    readonly notTuples: Set<ArraySite>;
    readonly lengthReads: ReadonlySet<ArraySite>;
    readonly frozenTargets: readonly IrExpression[];
    readonly mutatedAllocations: ReadonlySet<Allocation>;
    readonly assignCopies: readonly (readonly [
        IrExpression,
        readonly IrExpression[],
    ])[];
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
        closedNativeAsync,
        directLocal,
        readsThis,
        isCandidate,
        find,
        escape,
        holds,
        fieldNames,
        lacked,
        keys,
        viewedBuffers,
        reachableFunctions,
    } = context;
    const { entryLoops, fields, slotStores, lacking, fieldsOf, keyedFields } =
        flow;

    // The typed arrays copied one into the other (`slice`/`subarray`/`map`):
    // native together, or dynamic together.
    const typedCopies: [IrExpression, IrExpression][] = [];
    // Equality comparisons (`===`, `!==`, `==`, `!=`): a native allocation
    // compared against a dynamic value escapes so reference equality boxes cleanly.
    const equalityPairs: [IrExpression, IrExpression][] = [];
    // `set.has(x)` / `set.delete(x)` pairs: a native set queried with a value
    // outside its native member group escapes, and a dynamic set escapes its query arg.
    const setQueries: [IrExpression, IrExpression][] = [];
    // Direct program / closure / method / constructor calls spreading a fixed
    // tuple (`f(...v)`): stays native only while `v` stays a native tuple struct.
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
    const mutatedAllocations = new Set<Allocation>();
    const assignCopies: [IrExpression, IrExpression[]][] = [];
    // Calls consumed directly by a native `for...of`, `new Set(...)`, `Array.from(...)`, or array spread.
    const nativeConsumedCalls = new Set<IrExpression>();
    for (const fn of program.functions)
        if (reachableFunctions.has(fn))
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
                        nativeConsumedCalls.add(
                            unview(value.arguments[0]!.value),
                        );
                    else if (
                        value.kind === "call" &&
                        value.callee.kind === "intrinsic" &&
                        value.callee.name === "Array.from" &&
                        value.arguments.length >= 1 &&
                        value.arguments.length <= 2 &&
                        !value.arguments[0]!.spread &&
                        mapIteration(value.arguments[0]!.value)
                    )
                        nativeConsumedCalls.add(
                            unview(value.arguments[0]!.value),
                        );
                    else if (value.kind === "array") {
                        for (const element of value.elements)
                            if (
                                element.spread &&
                                mapIteration(element.value)?.part === "members"
                            )
                                nativeConsumedCalls.add(unview(element.value));
                    } else if (
                        value.kind === "unary" &&
                        value.operator === "void"
                    )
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
    // The uses native code spells, by the expression used.
    const uses = new Map<IrExpression, (value: Allocation) => boolean>();
    const allowAll = () => true;
    const use = (
        value: IrExpression | undefined,
        allowed: (native: Allocation) => boolean = allowAll,
    ): void => {
        if (value) uses.set(value, allowed);
    };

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
                        if (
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
                    use(argument.value, fixedFields);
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
            ? native.class
                ? native.fields.some((each) => each.name === name) ||
                  native.class.accessors.has(name)
                : // A literal's struct has every field of the literals
                  // held with it.
                  (candidateFieldNamesByRoot.get(find(native))?.has(name) ??
                  false)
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

    // A literal whose group's literals all hold the same fields from the
    // start: a spread or `Object.values` reads each.
    const fixedFields = (native: Allocation): boolean =>
        isLayout(native) &&
        native.kind === "literal" &&
        (candidateLayoutsByRoot.get(find(native)) ?? []).every(
            (layout) =>
                lacking(layout).length === 0 &&
                !layout.fields.some((each) => lacked([layout], each.name)) &&
                keys(layout) === keys(native),
        );

    // A literal of a group some of whose literals lack a field, where
    // every store of such a field is seen and gives no undefined: its
    // none stands for not set, which a spread skips without conflating
    // explicit `{ a: undefined }` with an absent own property.
    const unsetNoExplicitUndefined = (native: Allocation): boolean => {
        if (!isLayout(native) || native.kind !== "literal") return false;
        const group = candidateLayoutsByRoot.get(find(native)) ?? [];
        return fieldNames(group)
            .filter((name) => lacked(group, name))
            .every((name) =>
                group.every((layout) => {
                    const slot = fields.get(`${layout.id}.${name}`);
                    return (slot ? (slotStores.get(slot) ?? []) : []).every(
                        (store) =>
                            store !== undefined &&
                            (store.type.flags &
                                (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) ===
                                0 &&
                            absentOf(store.type) !== "undefined" &&
                            absentOf(store.type) !== "both",
                    );
                }),
            );
    };

    const unsetSkipped = (
        native: Allocation,
        into: IrExpression & { kind: "object-members" },
    ): boolean => {
        if (!unsetNoExplicitUndefined(native)) return false;
        const group = candidateLayoutsByRoot.get(find(native)) ?? [];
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
                return (
                    members.has(name) ||
                    (target !== undefined &&
                        ["undefined", "both"].includes(absentOf(target.type)))
                );
            });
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

    // An array's or a typed array's elements, read and stored by index.
    const indexed = (native: Allocation) =>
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
    // A method of a native class, called on its instance; or a field
    // of a native class or literal holding functions that read no `this`, called as values.
    const nativeFieldFunctions = (
        layout: IrLayout,
        name: string,
    ): readonly IrFunction[] | undefined => {
        if (!layout.fields.some((each) => each.name === name)) return undefined;
        const held = [...(fields.get(`${layout.id}.${name}`)?.values ?? [])];
        if (
            held.length === 0 ||
            !held.every(
                (each): each is IrFunction =>
                    isFunction(each) &&
                    isCandidate(each) &&
                    !readsThis(each) &&
                    plain(each),
            )
        )
            return undefined;
        return held;
    };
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
        if (reachableFunctions.has(fn))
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
                            const jsonAssignable = (
                                rhs: IrExpression,
                            ): boolean => {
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
                                    rhsHeld.length > 0 &&
                                    rhsHeld.every(isJsonSite)
                                );
                            };
                            const canWriteJson =
                                value.operator === undefined &&
                                jsonAssignable(value.value);
                            // A field stored; a native array's length set.
                            if (target.kind === "property")
                                use(
                                    target.object,
                                    (native) =>
                                        singleActiveRoot(target.object) &&
                                        (((isLayout(native) ||
                                            isDictionarySite(native)) &&
                                            hasField(target.name)(native)) ||
                                            (canWriteJson &&
                                                isJsonSite(native)) ||
                                            (target.name === "length" &&
                                                isArraySite(native))),
                                );
                            else if (target.kind === "element") {
                                use(
                                    target.object,
                                    (native) =>
                                        singleActiveRoot(target.object) &&
                                        (indexed(native) ||
                                            (canWriteJson &&
                                                isJsonSite(native)) ||
                                            keyed(target.index)(native) ||
                                            dictionary(target.index)(native)),
                                );
                                use(target.index, isJsonSite);
                            }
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
                            for (const each of into)
                                mutatedAllocations.add(each);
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
                                                (canWriteJson &&
                                                    isJsonSite(each)),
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
                                for (const each of holds(target.object))
                                    mutatedAllocations.add(each);
                                use(
                                    target.object,
                                    (native) =>
                                        isLayout(native) &&
                                        hasField(target.name)(native),
                                );
                            } else if (target.kind === "element") {
                                for (const each of holds(target.object))
                                    mutatedAllocations.add(each);
                                use(target.object, indexed);
                                if (constantIndex(target.index) === undefined)
                                    breakTuple(target.object);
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
                                    else if (
                                        (fixedTupleElements(
                                            checker,
                                            argument.value.type,
                                        )?.length ?? 0) > 0
                                    ) {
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
                                        !argument.spread ||
                                        (fixedTupleElements(
                                            checker,
                                            argument.value.type,
                                        )?.length ?? 0) > 0,
                                )
                            ) {
                                // Optional calls test for absence before the same native
                                // closure or FunctionRef call, including its arguments.
                                const closureHolders = holds(
                                    value.callee.value,
                                );
                                const validMulti =
                                    closureHolders.length <= 1 ||
                                    !value.arguments.some((a) => a.spread);
                                if (validMulti) {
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
                                        closureValueCalls.push([
                                            value,
                                            closureHolders,
                                        ]);
                                    }
                                }
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                nativeArrayMethod(value.callee.name) &&
                                (nativeArrayCallbackIndex(value.callee.name) ===
                                    undefined ||
                                    directCallback(value))
                            ) {
                                use(value.callee.receiver, array);
                                breakTuple(value.callee.receiver);
                                if (
                                    value.callee.receiver &&
                                    mutatesArray(value.callee.name)
                                )
                                    for (const each of holds(
                                        value.callee.receiver,
                                    ))
                                        mutatedAllocations.add(each);
                                // What a dynamic array takes is dynamic.
                                if (
                                    value.callee.receiver &&
                                    holds(value.callee.receiver).length > 0 &&
                                    holds(value.callee.receiver).every(array)
                                )
                                    value.arguments.forEach(
                                        (argument, index) => {
                                            if (!argument.spread) {
                                                const searchesEquality =
                                                    index === 0 &&
                                                    value.callee.kind ===
                                                        "intrinsic" &&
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
                                                              !isFunction(
                                                                  native,
                                                              )
                                                        : allowAll,
                                                );
                                                if (
                                                    value.callee.kind ===
                                                        "intrinsic" &&
                                                    value.callee.name ===
                                                        "Array.prototype.concat"
                                                )
                                                    breakTuple(argument.value);
                                            }
                                            // `push(...values)`, `unshift(...values)`,
                                            // and `splice(at, count, ...values)` of a native array.
                                            else if (
                                                value.callee.kind ===
                                                    "intrinsic" &&
                                                (value.callee.name ===
                                                    "Array.prototype.push" ||
                                                    value.callee.name ===
                                                        "Array.prototype.unshift" ||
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
                                            iter.part === "members"
                                                ? isSetSite
                                                : (native) =>
                                                      isMapSite(native) &&
                                                      !native.weak,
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
                                typedCopies.push([
                                    value.callee.receiver!,
                                    value,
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
                                (value.callee.name ===
                                    "WeakMap.prototype.get" ||
                                    value.callee.name ===
                                        "WeakMap.prototype.set" ||
                                    value.callee.name ===
                                        "WeakMap.prototype.has" ||
                                    value.callee.name ===
                                        "WeakMap.prototype.delete" ||
                                    value.callee.name ===
                                        "WeakSet.prototype.add" ||
                                    value.callee.name ===
                                        "WeakSet.prototype.has" ||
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
                                    value.callee.name ===
                                        "WeakMap.prototype.set" &&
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
                                nativeMapMethod(mapMethodCall(value)!.name)
                            ) {
                                const receiver = mapMethodCall(value)!.receiver;
                                use(
                                    receiver,
                                    (native) =>
                                        isMapSite(native) && !native.weak,
                                );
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
                                for (const held of holds(keyedValue))
                                    if (isCandidate(held) && isLayout(held)) {
                                        const root = find(held);
                                        const layouts =
                                            candidateLayoutsByRoot.get(root) ??
                                            [];
                                        const lists = new Set(
                                            layouts.map(keys),
                                        );
                                        if (
                                            lists.size > 1 ||
                                            layouts.some(
                                                (layout) =>
                                                    lacking(layout).length >
                                                        0 ||
                                                    layout.fields.some((each) =>
                                                        lacked(
                                                            [layout],
                                                            each.name,
                                                        ),
                                                    ),
                                            )
                                        )
                                            escape(
                                                held,
                                                "its keys are read, which its literals do not share or stores may add to",
                                            );
                                    }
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
                                                    fixedFields(native),
                                            ),
                                    )
                            ) {
                                const target = value.arguments[0]!.value;
                                const sources = value.arguments
                                    .slice(1)
                                    .map((arg) => arg.value);
                                const targetLayouts =
                                    holds(target).filter(isLayout);
                                const allFieldsPresent = sources.every(
                                    (source) =>
                                        holds(source)
                                            .filter(isLayout)
                                            .every((srcLayout) =>
                                                srcLayout.fields.every((f) =>
                                                    targetLayouts.every(
                                                        (dstLayout) =>
                                                            hasField(f.name)(
                                                                dstLayout,
                                                            ),
                                                    ),
                                                ),
                                            ),
                                );
                                if (allFieldsPresent) {
                                    for (const each of holds(target))
                                        mutatedAllocations.add(each);
                                    use(target, isLayout);
                                    for (const source of sources)
                                        use(source, fixedFields);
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
                                NATIVE_SPREAD_INTRINSICS.has(
                                    value.callee.name,
                                ) &&
                                value.arguments.length === 1 &&
                                value.arguments[0]!.spread
                            ) {
                                // `Math.min(...values)` of a native array.
                                use(value.arguments[0]!.value, array);
                                breakTuple(value.arguments[0]!.value);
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
                                        fixedFields(native) ||
                                        isDictionarySite(native) ||
                                        isJsonSite(native),
                                );
                            else if (
                                value.callee.kind === "intrinsic" &&
                                NATIVE_SET_INTRINSICS.has(value.callee.name) &&
                                (value.callee.name !==
                                    "Set.prototype.forEach" ||
                                    directCallback(value)) &&
                                ((value.callee.name !==
                                    "Set.prototype.values" &&
                                    value.callee.name !==
                                        "Set.prototype.keys") ||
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
                                const schedKind = SCHEDULERS.get(
                                    value.callee.name,
                                );
                                const maxParams = schedKind === "frame" ? 1 : 0;
                                const maxArgs =
                                    schedKind === "timeout" ||
                                    schedKind === "interval"
                                        ? 2
                                        : 1;
                                if (
                                    value.arguments.length >= 1 &&
                                    value.arguments.length <= maxArgs
                                )
                                    use(
                                        value.arguments[0]!.value,
                                        (native) =>
                                            isFunction(native) &&
                                            native.parameters.length <=
                                                maxParams &&
                                            native.parameters.every(
                                                (p) => !p.rest,
                                            ),
                                    );
                            } else if (
                                value.callee.kind === "intrinsic" &&
                                (value.callee.name ===
                                    "Promise.prototype.then" ||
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
                                    value.callee.name ===
                                    "Promise.prototype.then"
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
                                        const fnHolders = holds(
                                            arg.value,
                                        ).filter(isFunction);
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
                                const typeArg = unview(
                                    value.arguments[0]!.value,
                                );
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
                                            ?.getName() ===
                                            "HTMLCanvasElement");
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
                                              windowListenerFamily(
                                                  eventName,
                                              ) !== "custom") ||
                                          ((eventName === "error" ||
                                              eventName ===
                                                  "unhandledrejection") &&
                                              value.arguments.length === 2)
                                        : value.callee.name ===
                                            "document.addEventListener"
                                          ? eventName === "visibilitychange" ||
                                            eventName === "pointerlockchange" ||
                                            (windowListenerFamily(eventName) !==
                                                undefined &&
                                                windowListenerFamily(
                                                    eventName,
                                                ) !== "custom")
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
                                            native.parameters.every(
                                                (p) => !p.rest,
                                            ),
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
                                    engineHandleKind(
                                        vectorReceiver.object.type,
                                    ) !== undefined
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
                                    if (numericSpread)
                                        use(spreadArg, isArraySite);
                                } else if (
                                    engineHandleKind(
                                        value.callee.receiver.type,
                                    ) !== undefined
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
                                                use(
                                                    argument.value,
                                                    isArraySite,
                                                );
                                        }
                                }
                                const singleReceiver = singleActiveRoot(
                                    value.callee.receiver,
                                );
                                use(
                                    value.callee.receiver,
                                    (native) =>
                                        singleReceiver &&
                                        (nativeMethod(name)(native) ||
                                            (isMapSite(native) &&
                                                (native.weak
                                                    ? nativeWeakMapMethod(name)
                                                    : nativeMapMethod(name)))),
                                );
                                // What a native class's method, a native map, or
                                // a closed-set interface method takes stays native
                                // while they do.
                                const receivers = holds(value.callee.receiver);
                                const nativeClassReceivers =
                                    singleReceiver &&
                                    receivers.length > 0 &&
                                    receivers.every(
                                        (each) =>
                                            isLayout(each) &&
                                            each.class?.methods.get(name) !==
                                                undefined &&
                                            plain(
                                                each.class.methods.get(name)!,
                                            ),
                                    );
                                const fieldFunctions = singleReceiver
                                    ? receivers.map((each) =>
                                          isLayout(each)
                                              ? nativeFieldFunctions(each, name)
                                              : undefined,
                                      )
                                    : [];
                                const nativeFieldCallFns =
                                    fieldFunctions.length > 0 &&
                                    fieldFunctions.every(
                                        (each): each is readonly IrFunction[] =>
                                            each !== undefined,
                                    )
                                        ? fieldFunctions.flat()
                                        : undefined;
                                const hasSpread = value.arguments.some(
                                    (a) => a.spread,
                                );
                                const nativeFieldTupleSpread =
                                    nativeFieldCallFns !== undefined &&
                                    nativeFieldCallFns.length === 1 &&
                                    hasSpread &&
                                    value.arguments.every(
                                        (a) =>
                                            !a.spread ||
                                            (fixedTupleElements(
                                                checker,
                                                a.value.type,
                                            )?.length ?? 0) > 0,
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
                                        if (!argument.spread)
                                            use(argument.value);
                                        else if (
                                            (nativeClassReceivers ||
                                                nativeFieldTupleSpread) &&
                                            (fixedTupleElements(
                                                checker,
                                                argument.value.type,
                                            )?.length ?? 0) > 0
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
                                        iter.part === "members"
                                            ? isSetSite
                                            : (native) =>
                                                  isMapSite(native) &&
                                                  !native.weak,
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
                                value.name === "Promise" &&
                                value.arguments.length === 1 &&
                                !value.arguments[0]!.spread
                            ) {
                                use(
                                    value.arguments[0]!.value,
                                    (native) =>
                                        isFunction(native) &&
                                        native.parameters.length <= 2 &&
                                        native.parameters.every(
                                            (p) =>
                                                !p.rest &&
                                                holds(p.local).length === 0,
                                        ),
                                );
                            } else if (
                                typedArrayClassElementCpp(value.name) &&
                                value.arguments.length === 1 &&
                                !value.arguments[0]!.spread
                            ) {
                                use(
                                    value.arguments[0]!.value,
                                    (native) =>
                                        isArraySite(native) ||
                                        isTypedSite(native),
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
                                    else if (
                                        (fixedTupleElements(
                                            checker,
                                            argument.value.type,
                                        )?.length ?? 0) > 0
                                    ) {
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
                                    if (iter?.part === "members")
                                        use(iter.receiver, isSetSite);
                                    else {
                                        use(
                                            element.value,
                                            (native) =>
                                                array(native) ||
                                                isSetSite(native),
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
                                        m.kind === "keyed" ||
                                        m.kind === "accessor",
                                );
                            const useSpread = (expr: IrExpression): void => {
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
                                            unsetSkipped(native, value) ||
                                            (targetIsDynamicLiteral &&
                                                unsetNoExplicitUndefined(
                                                    native,
                                                )) ||
                                            isDictionarySite(native),
                                    );
                                    return;
                                }
                                use(expr);
                                if (raw !== expr) use(raw);
                                if (raw.kind === "conditional") {
                                    use(raw.test);
                                    useSpread(raw.then);
                                    useSpread(raw.otherwise);
                                } else if (raw.kind === "logical") {
                                    if (raw.operator === "&&") use(raw.left);
                                    else useSpread(raw.left);
                                    useSpread(raw.right);
                                }
                            };
                            for (const member of value.members)
                                if (member.kind === "field") use(member.value);
                                else if (member.kind === "spread")
                                    useSpread(member.value);
                            return;
                        }
                        case "binary":
                            if (
                                ["===", "!==", "==", "!="].includes(
                                    value.operator,
                                )
                            ) {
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
                                            fixedPresence(native, key)),
                                );
                            } else if (value.operator !== "instanceof") {
                                use(value.left, isJsonSite);
                                use(value.right, isJsonSite);
                            }
                            return;
                        case "delete":
                            if (value.target.kind === "property") {
                                for (const each of holds(value.target.object))
                                    mutatedAllocations.add(each);
                                use(
                                    value.target.object,
                                    (native) =>
                                        isDictionarySite(native) ||
                                        isJsonSite(native),
                                );
                            } else if (value.target.kind === "element") {
                                const index = value.target.index;
                                for (const each of holds(value.target.object))
                                    mutatedAllocations.add(each);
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
                                value.operator === "typeof"
                            )
                                use(value.operand);
                            else use(value.operand, isJsonSite);
                            return;
                        case "template":
                            for (const part of value.values)
                                use(part, isJsonSite);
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
                        case "optional-chain":
                            use(value.value);
                            return;
                        case "view":
                            use(value.value);
                            return;
                        case "await": {
                            const awaited = unview(value.value);
                            const closedTargets =
                                closedMethodCalls.get(awaited);
                            const isClosedNativeAsync =
                                closedTargets !== undefined &&
                                closedTargets.length === 1 &&
                                closedNativeAsync.has(closedTargets[0]!.fn);
                            use(
                                value.value,
                                isClosedNativeAsync ? allowAll : isPromiseSite,
                            );
                            return;
                        }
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
                                    isDictionarySite(native) ||
                                    isJsonSite(native),
                            );
                            return;
                        case "for-of": {
                            const iteration = mapIteration(statement.iterable);
                            if (iteration)
                                use(
                                    iteration.receiver,
                                    iteration.part === "members"
                                        ? isSetSite
                                        : (native) =>
                                              isMapSite(native) && !native.weak,
                                );
                            const entriesObject = entryLoops.has(
                                statement.local,
                            )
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
        if (reachableFunctions.has(fn))
            for (const parameter of fn.parameters) use(parameter.initializer);
    for (const fn of program.functions)
        if (reachableFunctions.has(fn))
            walkFunction(fn, (value) => {
                const allowed = uses.get(value);
                if (allowed === allowAll) return;
                const allHeld = holds(value).filter(isCandidate);
                if (allHeld.length === 0) return;
                let active = allHeld;
                if (value.kind === "local" && value.type !== value.local.type) {
                    const narrowed = allHeld.filter((each) =>
                        matchesNarrowedType(
                            checker,
                            each,
                            value.type,
                            fieldsOf,
                        ),
                    );
                    if (
                        narrowed.length > 0 ||
                        primitiveUnionMembers(checker, value.type).length > 0
                    )
                        active = narrowed;
                }
                let reason: string | undefined;
                for (const each of active)
                    if (!allowed?.(each)) {
                        reason ??= `a use native code does not spell: ${value.kind} in ${useContext(value.node)} at ${site(value.node)}`;
                        escape(each, reason);
                    }
            });

    return {
        typedCopies,
        equalityPairs,
        setQueries,
        boxedValueSources,
        tupleSpreadCalls,
        closureValueCalls,
        promiseReturningCallbacks,
        nativePromiseThenCalls,
        indexedRecords,
        notTuples,
        lengthReads,
        frozenTargets,
        mutatedAllocations,
        assignCopies,
    };
}
