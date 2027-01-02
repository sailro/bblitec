import ts from "typescript";
import {
    CONTAINER_METHOD_FACTS,
    isFollowed,
    keepsNothing,
} from "../compiler/library-call-facts.js";
import { site } from "./site.js";
import {
    arrayElementType,
    boundedTupleElements,
    presentMembers,
    shareKind,
    spreadLanes,
    unionMembers,
    absentOf,
    type Absent,
} from "../compiler/type-facts.js";
import {
    assertedPresent,
    classMethod,
    extendsClass,
    EQUALITY_OPERATORS,
    type IrArgument,
    type IrCallee,
    type IrClass,
    type IrClosedMethodTarget,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrParameter,
    type IrProgram,
    type IrRepresentation,
    type IrStatement,
    type IrStored,
    isNullishConstant,
    localInitializer,
    unview,
    getterProperty,
    hasHiddenField,
    isCopy,
    leavesOut,
} from "./model.js";
import { absentAt } from "./storage-absences.js";
import { walkFunction } from "./walk.js";
import { nativeArrayCallbackIndex } from "./intrinsics.js";
import {
    NATIVE_HANDLE_ARRAY_KINDS,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import { libraryName } from "../compiler/symbols.js";
import {
    reshapeAssignTargets,
    type StorageFlowResult,
} from "./storage-flow.js";
import { literalMembers } from "./literals.js";
import { memo } from "./memo.js";
import { createOpaquePlaces } from "./storage-opaque.js";
import { createMadeKeys } from "./storage-key-order.js";
import {
    checkNativeUses,
    type NativeUsesResult,
} from "./storage-native-uses.js";
import {
    resolveNativeStructFields,
    type SpreadCopy,
} from "./storage-native-fields.js";
import {
    arraySiteElementType,
    arraySiteType,
    CALLBACK_RECEIVER_INTRINSICS,
    COLLECTION_FOR_EACH,
    DATA_VIEW,
    TRACKED_ELEMENT_CALLBACKS,
    calledFunction,
    classesByDeclaration,
    collectionPartType,
    constantIndex,
    describeAllocation,
    dictionaryValueType,
    directCallback,
    dynamicArrayCallback,
    isArraySite,
    isDataType,
    isDictionarySite,
    isElementSite,
    isEntriesArraySite,
    isEntriesSite,
    isFunction,
    documentNames,
    tellsNoFields,
    isJsonSite,
    isLayout,
    isLengthOnlyObject,
    isMapSite,
    isNoOpSpreadSource,
    IMPLICIT_CALL_FIELDS,
    isHosted,
    isPrimitiveRep,
    primitiveKindOf,
    type PrimitiveKind,
    isPromiseSite,
    isSetSite,
    isTypedSite,
    iteratedSite,
    followsOrder,
    keyOrder,
    localClosure,
    mapEntryPairs,
    mapIteration,
    mapMethodCall,
    matchesNarrowedType,
    nativeMapMethod,
    nativeWeakMapMethod,
    primitiveUnionMembers,
    representationOf,
    storesValue,
    type Allocation,
    type ArraySite,
    type ElementSite,
    type FlowNode,
    type MapSite,
    madeOfHoles,
    type NativeElement,
    type NativeGroups,
    type PromiseSite,
    type JsonSite,
    type SetSite,
    type TypedSite,
    writtenBeforeFrozen,
    ownTypeAt,
} from "./storage-types.js";

/** The value whose presence an expression asks: `typeof x`, `x ?? y`, `x === undefined`. */
function presenceTested(value: IrExpression): IrExpression | undefined {
    if (value.kind === "unary" && value.operator === "typeof")
        return value.operand;
    if (value.kind === "logical" && value.operator === "??") return value.left;
    if (value.kind !== "binary" || !EQUALITY_OPERATORS.has(value.operator))
        return undefined;
    return isNullishConstant(value.right)
        ? value.left
        : isNullishConstant(value.left)
          ? value.right
          : undefined;
}

/** An allocation native code may hold. */
type Native = Allocation;

/** What the analysis reads. */
interface NativeInput {
    readonly program: IrProgram;
    readonly checker: ts.TypeChecker;
    readonly flow: StorageFlowResult;
    readonly representation: (value: IrStored) => IrRepresentation;
    readonly engineObjects: boolean;
    readonly bakedVideos: boolean;
}

/** Why an object made as a record of anything and read as another type is dynamic (`StorageFlowResult.records`). */
const RECORD_REASON = "a record of anything read as another type";

/**
 * The allocations native code holds: object literals of a layout never
 * reshaped, as structs, one per key list, and arrays, as typed arrays,
 * one per group of sites some place holds together. A group is native
 * where every place holding it holds only it (or no value), every use of
 * it is one native code spells (a field or an element read or store, a
 * length, a push or a pop, an iteration, a direct call's argument or
 * result, a comparison, a test), every value stored into such a place is
 * one too, and an array's elements are all numbers or all one native
 * struct. Anything else keeps its dynamic object.
 */
export function analyzeNativeAllocations(input: NativeInput): NativeGroups {
    const { program, flow } = input;
    const { reshaped } = flow;
    const uses = readProgramUses(input);
    const { calledLocals } = uses;
    const natives = groupNatives({ ...uses, ...input });
    const {
        isCandidate,
        layoutIneligibility,
        dynamic,
        lacked,
        escaped,
        reasons,
        find,
        unions,
    } = natives;
    const held = createNativePlaces({ ...input, ...natives, ...uses });
    const {
        opaque,
        boxedFunctions,
        comparedFunctions,
        untrackedPlaces,
        variantPlaces,
        untracked,
    } = held;
    const known: Known = { ...input, ...uses, ...natives, ...held };
    const shapes = createPlaceShapes(known);
    const mixed = uniteHeldTogether({ ...known, ...shapes });
    const copies = findElementCopies(known);
    const layoutsByRoot = uniteStoredTogether({
        ...known,
        ...shapes,
        ...mixed,
    });
    const mapEntryLiterals = findMapEntries(known);
    const absentKinds = findAbsentKinds(known);
    const keyed = findLiteralKeys({ ...known, layoutsByRoot, absentKinds });
    const calls = readProgramCalls(known);
    const closed = closeMethodCalls({ ...known, ...calls });
    const { closedMethodCalls, closedMethodClosures, closedMethodOnly } =
        closed;
    const callees = findDynamicCallees({ ...known, ...closed });
    const { neverCalledDynamically, taken } = callees;
    const dynamicCalls = boxDynamicCallees({ ...known, ...closed, ...callees });
    const views = findBufferViews(known);
    const nativeUses = checkNativeUses({
        ...known,
        ...keyed,
        ...closed,
        ...dynamicCalls,
        ...views,
    });
    const { mutatedAllocations, uncalled } = nativeUses;
    const boxed = boxGenericUses({
        ...known,
        ...shapes,
        ...closed,
        ...nativeUses,
    });
    const { boxedReads, frozenLayouts } = boxed;
    const stores = recordStores({
        ...known,
        ...mixed,
        ...keyed,
        ...nativeUses,
    });
    const { tupleLengths } = stores;
    const grouped = indexGroups({ ...known, ...copies, ...calls, ...stores });
    const { all } = grouped;
    const kinds = createElementKinds({
        ...known,
        ...nativeUses,
        ...stores,
        ...grouped,
    });
    const { converted } = kinds;
    const madeOf = findMadeContainers({
        ...known,
        ...calls,
        ...views,
        ...nativeUses,
    });
    const spelling = createNativeCalls({ ...known, ...kinds });
    const fieldsLeft = escapeOpenFields({
        ...known,
        ...closed,
        ...stores,
        ...grouped,
    });
    const values = createClosureValues({
        ...known,
        ...nativeUses,
        ...grouped,
        ...madeOf,
    });
    const answering = createAnswers({
        ...known,
        ...closed,
        ...callees,
        ...grouped,
        ...kinds,
        ...madeOf,
        ...fieldsLeft,
    });
    const signatures = createClosureSignatures({
        ...known,
        ...closed,
        ...stores,
        ...grouped,
        ...values,
        ...answering,
    });
    settleGroups({
        ...known,
        ...shapes,
        ...mixed,
        ...copies,
        ...calls,
        ...closed,
        ...callees,
        ...dynamicCalls,
        ...views,
        ...nativeUses,
        ...boxed,
        ...stores,
        ...grouped,
        ...kinds,
        ...madeOf,
        ...spelling,
        ...fieldsLeft,
        ...values,
        ...answering,
        ...signatures,
        mapEntryLiterals,
    });
    const forms = describeSettledGroups({
        ...known,
        ...closed,
        ...grouped,
        ...kinds,
        ...fieldsLeft,
        ...values,
        ...signatures,
    });
    const {
        groups,
        settledAsync,
        functionRefs,
        refineFunctionRefs,
        promises,
        elements,
        tuples,
    } = forms;
    const structs = describeStructs({
        ...known,
        ...mixed,
        ...keyed,
        ...nativeUses,
        ...stores,
        ...grouped,
        ...answering,
        ...forms,
        layoutsByRoot,
    });
    const { resolveStructFields, dataRoots, keyedRoots, structFields } =
        structs;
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
    for (const layout of program.layouts)
        if (!isCandidate(layout))
            dynamic.set(layout, layoutIneligibility(layout));
    for (const record of flow.records) dynamic.set(record, RECORD_REASON);
    for (const native of all)
        if (escaped.has(find(native)) && !(isSetSite(native) && native.keys))
            dynamic.set(native, reasons.get(find(native))!);
    const unsealed = findUnsealedLocals({
        ...known,
        ...copies,
        ...closed,
        ...callees,
        ...dynamicCalls,
        ...answering,
    });
    // Refine `reshaped` using whole-program `untracked` and escape analysis for
    // `Object.assign` calls: a mixed tracked + untracked source can carry excess
    // own properties at run time and reshape `target`, so `sealedMethodCalls`
    // and `IrStorage.field` must treat `target` as reshaped.
    const reshapedLayouts = new Map(reshaped);
    reshapeAssignTargets(
        flow.objectAssigns,
        reshapedLayouts,
        (layout, why) => reshapedLayouts.set(layout, why),
        (_target, source, literals) =>
            !untracked(source) &&
            literals.every((s) => isCandidate(s) && !escaped.has(find(s))),
    );
    const sealedMethodCalls = sealMethodCalls({
        ...known,
        ...copies,
        ...closed,
        ...callees,
        ...stores,
        ...unsealed,
        reshapedLayouts,
    });
    const {
        speculativeMethodCalls,
        speculativeValueCalls,
        speculativeClosures,
    } = speculateCalls({
        ...known,
        ...calls,
        ...closed,
        ...callees,
        ...forms,
        ...structs,
    });
    return {
        groups,
        elements,
        structFields,
        keyedRoots,
        dataRoots,
        frozenRoots: new Set([...frozenLayouts].map(find)),
        resolveStructFields,
        refineFunctionRefs,
        absents,
        lacked,
        fixed: (layouts, name) =>
            layouts.every((layout) =>
                (mutatedAllocations.get(layout) ?? []).every(
                    (mutation) => (mutation.name ?? name) !== name,
                ),
            ),
        calledLocals,
        dynamic,
        tuples,
        tupleLengths,
        closedMethodCalls,
        uncalled,
        sealedMethodCalls,
        closedMethodOnly,
        neverCalledDynamically,
        taken,
        boxedFunctions,
        comparedFunctions,
        boxedReads: new Set(boxedReads.keys()),
        closedMethodClosures,
        speculativeMethodCalls,
        speculativeValueCalls,
        speculativeClosures,
        settledAsync,
        promises,
        untrackedPlaces,
        opaque: opaque.all,
        unions,
        variantPlaces,
        functionRefs,
        reshaped: reshapedLayouts,
        converted: new Set(
            [...converted].flatMap(([made, call]) =>
                escaped.has(find(made)) ? [] : [call],
            ),
        ),
    };
}

/**
 * How the program uses its functions, classes and members: what is called
 * where it is read, and what is a value.
 */
function readProgramUses({ program }: NativeInput) {
    // The classes whose instances may be native structs: no base, no
    // subclass, no library base, no private or computed member, and never
    // read as a value (`instanceof`, `const K = C`). Arrow functions inside
    // instance members capture `self` natively in their closure environment.
    // Their accessors are called directly, dynamically held as every
    // accessor's value is.
    const subclassed = new Set(
        program.classes.flatMap((cls) => (cls.base ? [cls.base] : [])),
    );
    const unfit = new Set<IrClass>();
    // A callback native code calls directly is called as its array is.
    const callbacks = new Set<IrFunction>();
    const closures: (IrExpression & { kind: "closure" })[] = [];
    // A closure a local holds that every read of it calls directly
    // (`localClosure`) is called as its calls are.
    const calleeReads = new Set<IrExpression>();
    const closureReads = new Map<IrLocal, number>();
    const directOrPrivateCalled = new Set<IrFunction>();
    /** Whether a function reads its `this` itself, and whether an arrow function it creates does. */
    const thisReads = new Map<
        IrFunction,
        { readonly own: boolean; readonly lent: boolean }
    >();
    const thisReadsOf = (
        fn: IrFunction,
    ): { readonly own: boolean; readonly lent: boolean } =>
        memo(thisReads, fn, () => {
            let own = false;
            let lent = false;
            walkFunction(fn, (value) => {
                own ||= value.kind === "this";
                lent ||=
                    value.kind === "closure" &&
                    ts.isArrowFunction(value.function.declaration) &&
                    readsThis(value.function);
            });
            return { own, lent };
        });
    /** Whether `fn`, or an arrow function it creates, reads its `this`. */
    const readsThis = (fn: IrFunction): boolean => {
        const { own, lent } = thisReadsOf(fn);
        return own || lent;
    };
    // The methods of object literals that read `this`, which no arrow
    // function they create does, and are only called on the object holding
    // them, which native code passes them.
    const literalMethods = new Set<IrFunction>();
    /** The properties the program tests the presence of where their type says they are there. */
    const presenceTests = new Set<string>();
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            switch (value.kind) {
                case "class":
                    unfit.add(value.class);
                    break;
                case "closure":
                    closures.push(value);
                    break;
                case "local":
                    closureReads.set(
                        value.local,
                        (closureReads.get(value.local) ?? 0) + 1,
                    );
                    break;
                case "call": {
                    const { callee } = value;
                    const callback = directCallback(value);
                    if (callback) callbacks.add(callback);
                    if (callee.kind === "value") {
                        if (localClosure(callee.value, fn))
                            calleeReads.add(unview(callee.value));
                    } else if (callee.kind === "function")
                        directOrPrivateCalled.add(callee.function);
                    else if (
                        callee.kind === "private" &&
                        callee.name.member.kind === "method"
                    )
                        directOrPrivateCalled.add(callee.name.member.function);
                    else if (callee.kind === "super-method") {
                        const method = classMethod(callee.class, callee.name);
                        if (method) directOrPrivateCalled.add(method);
                    }
                    break;
                }
                case "object":
                case "object-members": {
                    const { layout, members } = literalMembers(value)!;
                    for (const member of members) {
                        if (member.kind !== "field") continue;
                        const method = unview(member.value);
                        if (
                            method.kind !== "closure" ||
                            getterProperty(
                                layout.fields[member.field]!.name,
                            ) !== undefined ||
                            ts.isArrowFunction(method.function.declaration)
                        )
                            continue;
                        const { own, lent } = thisReadsOf(method.function);
                        if (own && !lent) literalMethods.add(method.function);
                    }
                    break;
                }
                default: {
                    const tested = presenceTested(value);
                    const read = tested && unview(tested);
                    if (
                        read?.kind === "property" &&
                        absentOf(read.type) === "none"
                    )
                        presenceTests.add(read.name);
                }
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
    const calleeReadCounts = new Map<IrLocal, number>();
    for (const read of calleeReads)
        if (read.kind === "local")
            calleeReadCounts.set(
                read.local,
                (calleeReadCounts.get(read.local) ?? 0) + 1,
            );
    const calledLocals = new Set<IrLocal>();
    for (const [local, count] of calleeReadCounts)
        if (closureReads.get(local) === count) calledLocals.add(local);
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
    return {
        subclassed,
        unfit,
        callbacks,
        closures,
        directOrPrivateCalled,
        readsThis,
        literalMethods,
        presenceTests,
        nativeClasses,
        calledLocals,
        directLocal,
    };
}
type ProgramUses = ReturnType<typeof readProgramUses>;

/**
 * The allocations native code may hold, and their groups: those a place
 * holds together are one struct, one array, one map or one typed array,
 * native until one escapes.
 */
function groupNatives({
    literalMethods,
    closures,
    callbacks,
    readsThis,
    nativeClasses,
    subclassed,
    presenceTests,
    flow,
    checker,
}: ProgramUses & NativeInput) {
    const { nodes, reshaped, ownWindow, fieldsOf, storesOf } = flow;
    if (literalMethods.size > 0)
        for (const [key, place] of nodes) {
            if ("kind" in key && unview(key).kind === "closure") continue;
            for (const value of place.values)
                if (isFunction(value)) literalMethods.delete(value);
        }
    // Closures held natively, as their cells, called directly: a
    // function a closure creates that native code calls as no lambda,
    // reading no `this`, neither async nor a generator.
    const closureCandidates = new Set<IrFunction>();
    for (const { function: created } of closures)
        if (
            !callbacks.has(created) &&
            !created.generator &&
            (!readsThis(created) || literalMethods.has(created))
        )
            closureCandidates.add(created);
    const isCandidate = (value: Allocation): value is Native =>
        !flow.records.has(value) &&
        ((isLayout(value) &&
            ((value.kind === "literal" && !reshaped.has(value)) ||
                (value.kind === "class" &&
                    value.class !== undefined &&
                    nativeClasses.has(value.class)))) ||
            isArraySite(value) ||
            isMapSite(value) ||
            isSetSite(value) ||
            (isDictionarySite(value) && value !== ownWindow) ||
            isTypedSite(value) ||
            isJsonSite(value) ||
            isPromiseSite(value) ||
            (isFunction(value) && closureCandidates.has(value)));
    /** `isCandidate` as a plain test, narrowing nothing. */
    const candidate = (value: Allocation): boolean => isCandidate(value);
    // Why a closure the program makes, a class or a layout is no
    // candidate (`IrStorage.report`).
    const closureIneligibility = (fn: IrFunction): string | undefined =>
        callbacks.has(fn) || closureCandidates.has(fn)
            ? undefined
            : fn.generator
              ? "a generator closure"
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
                    : "read as a value";
    const layoutIneligibility = (layout: IrLayout): string =>
        flow.records.has(layout)
            ? RECORD_REASON
            : layout.class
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
              ? native.weak
                  ? "weak-map"
                  : "map"
              : isSetSite(native)
                ? "set"
                : isDictionarySite(native)
                  ? "dictionary"
                  : isJsonSite(native)
                    ? "json"
                    : isPromiseSite(native)
                      ? "promise"
                      : isTypedSite(native)
                        ? `typed:${native.type}`
                        : isFunction(native)
                          ? "closure"
                          : "array";
    const keys = (layout: IrLayout) =>
        JSON.stringify(layout.fields.map((each) => each.name));
    /** The fields of layouts held together, in an order every layout's own keeps where there is one (`keyOrder`). */
    const fieldNames = (layouts: readonly IrLayout[]): string[] =>
        keyOrder(
            [...layouts]
                .sort((left, right) => left.id - right.id)
                .map(fieldsOf),
        ).order;
    /** The fields objects of a literal may lack: an `object-members` one may leave them unset when constructed, a class declare them without a value, or the program delete them. */
    const unsetFields = new Map<IrLayout, Set<string>>(
        [...flow.removed].map(([layout, names]) => [layout, new Set(names)]),
    );
    /** Whether some of the layouts held together lack field `name` when made. */
    const lacked = (layouts: readonly IrLayout[], name: string): boolean =>
        layouts.some(
            (layout) =>
                !layout.fields.some((each) => each.name === name) ||
                (unsetFields.get(layout)?.has(name) ?? false) ||
                parsedWithout(layout, name),
        );
    /**
     * Whether parsed JSON held as one of `layout`'s objects may have no field
     * `name`: its type says so, or nothing but its type says it is there, for
     * an object (a primitive then is what the conversion of undefined to it
     * gives) and for a member the program tests the presence of.
     */
    const parsedWithout = (layout: IrLayout, name: string): boolean =>
        [...(flow.parsedTypes.get(layout) ?? [])].some((type) => {
            const property = checker.getPropertyOfType(type, name);
            if (
                !property ||
                (property.flags & ts.SymbolFlags.Optional) !== 0 ||
                presenceTests.has(name)
            )
                return true;
            const held = checker.getTypeOfSymbol(property);
            return (
                ["undefined", "both"].includes(absentOf(held)) ||
                presentMembers(held).some(
                    (member) => (member.flags & ts.TypeFlags.Object) !== 0,
                )
            );
        });
    /** Whether a literal or a store may give field `name` of one of the layouts an explicit undefined. */
    const givenUndefined = (
        layouts: readonly IrLayout[],
        name: string,
    ): boolean => {
        const admits = (type: ts.Type): boolean =>
            ["undefined", "both"].includes(absentOf(type));
        return layouts.some(
            (layout) =>
                layout.fields.some(
                    (each) => each.name === name && admits(each.type),
                ) ||
                storesOf(layout, name).some(
                    (store) =>
                        store === undefined ||
                        (store.type.flags &
                            (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !==
                            0 ||
                        admits(store.type),
                ),
        );
    };
    // Union-find over the candidates: the allocations a place holds
    // together are one struct, one array, one map or one typed array.
    const escaped = new Set<Native>();
    // Why each escaped group escaped, by its root (`IrStorage.report`).
    const reasons = new Map<Native, string>();
    const parent = new Map<Native, Native>();
    const find = (value: Native): Native => {
        const first = parent.get(value);
        if (!first) return value;
        let root = first;
        for (let next = parent.get(root); next; next = parent.get(root))
            root = next;
        if (root !== first) parent.set(value, root);
        return root;
    };
    // Each two allocations made one group, and what holds both.
    const unions: (readonly [Native, Native, FlowNode | string])[] = [];
    const union = (
        left: Native,
        right: Native,
        by: FlowNode | string,
    ): boolean => {
        const a = find(left);
        const b = find(right);
        if (a === b) return false;
        parent.set(a, b);
        unions.push([left, right, by]);
        if (isMapSite(left) && isMapSite(right) && left.keys && right.keys)
            union(left.keys, right.keys, "the keys of one map");
        // A group uniting an escaped one escapes.
        if (escaped.has(a) && !escaped.has(b)) {
            escaped.add(b);
            reasons.set(b, reasons.get(a)!);
        }
        return true;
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
    return {
        closureCandidates,
        isCandidate,
        candidate,
        closureIneligibility,
        classIneligibility,
        layoutIneligibility,
        dynamic,
        nativeKind,
        keys,
        fieldNames,
        unsetFields,
        lacked,
        givenUndefined,
        escaped,
        reasons,
        find,
        unions,
        union,
        escape,
        escapeAll,
    };
}
type Natives = ReturnType<typeof groupNatives>;

/**
 * What each place holds, and which places hold it as dynamic values: their
 * native allocations are boxed there, or escape.
 */
function createNativePlaces({
    program,
    flow,
    checker,
    bakedVideos,
    isCandidate,
    escape,
    nativeKind,
    literalMethods,
}: NativeInput & Natives & ProgramUses) {
    const { nodes } = flow;
    const opaque = createOpaquePlaces(program, flow, (place) =>
        readsData(place),
    );
    // What a dynamic place holds boxed; another native value it holds is
    // dynamic. A method reading its `this` is called on its object alone.
    const boxable = (value: Allocation): boolean =>
        isCandidate(value) &&
        !(isFunction(value) && literalMethods.has(value)) &&
        !isPromiseSite(value) &&
        !isJsonSite(value);
    // The native functions held boxed: called through a value too, what
    // they take and return crosses it.
    const boxedFunctions = new Set<IrFunction>();
    /** The closures compared, or kept in a set, natively. */
    const comparedFunctions = new Set<IrFunction>();
    // Flow sets are final and escape is monotone, even across unions.
    // Once all members escaped, another place holding a subset adds nothing.
    const processed: number[] = [];
    /** `visit` of each value of `place`, but where `done` says each was. */
    const eachNew = (
        place: FlowNode | undefined,
        done: number[],
        visit: (value: Allocation) => void,
    ): void => {
        if (!place || place.coveredBy(done)) return;
        place.values.forEach(visit);
        place.membership?.forEach((word, i) => {
            done[i] = (done[i] ?? 0) | word;
        });
    };
    const escapeUnboxable = (place: FlowNode | undefined, why: string): void =>
        eachNew(place, processed, (value) => {
            if (!boxable(value)) escape(value, why);
            else if (isFunction(value)) boxedFunctions.add(value);
        });
    /** Holds a place's values dynamically, its native allocations boxed. */
    const boxPlace = (place: FlowNode | undefined, why: string): void => {
        if (!place) return;
        opaque.mark(place, why);
        escapeUnboxable(place, why);
    };
    /** Holds dynamically a place given a value the analysis does not follow, and all that value reaches. */
    const taintPlace = (place: FlowNode | undefined, why: string): void => {
        if (!place || readsData(place)) return;
        opaque.taint(place, why);
        escapeUnboxable(place, why);
    };
    const dataPlaces = new Map<FlowNode, boolean>();
    /** The C++ elements of the typed arrays a place holds, all of one class; undefined where it holds others. */
    const typedClassHeld = (place: FlowNode): string | undefined => {
        const types = new Set(
            place.values.map((held) =>
                isTypedSite(held) && held.type !== DATA_VIEW
                    ? held.type
                    : undefined,
            ),
        );
        return types.size === 1 ? [...types][0] : undefined;
    };
    /** Whether a type's objects are typed arrays of the C++ elements `element`: a dynamic one gives the native handle sharing them. */
    const isTypedClass = (type: ts.Type, element: string): boolean =>
        presentMembers(type).every(
            (member) =>
                typedArrayClassElementCpp(libraryName(member) ?? "") ===
                element,
        );
    /**
     * Whether a place holds native objects of one kind and its type says all
     * of any other value it is given: a typed array of their class, or plain
     * data, read there as one of them.
     */
    const readsData = (place: FlowNode): boolean => {
        const known = dataPlaces.get(place);
        if (known !== undefined) return known;
        // Parsed JSON held there is read as the others are.
        const objects = place.values.filter((each) => !isJsonSite(each));
        const [first] = objects;
        const type = place.shape && "type" in place.shape && place.shape.type;
        const typed = typedClassHeld(place);
        const reads =
            !!type &&
            (typed !== undefined
                ? isTypedClass(type, typed)
                : !place.foreign &&
                  objects.every(
                      (each) =>
                          isCandidate(each) &&
                          isCandidate(first!) &&
                          ((isLayout(each) && each.kind === "literal") ||
                              isArraySite(each) ||
                              isDictionarySite(each)) &&
                          nativeKind(each) === nativeKind(first),
                  ) &&
                  first !== undefined &&
                  isDataType(checker, type));
        dataPlaces.set(place, reads);
        return reads;
    };
    /** Whether a place holds natives boxed, among dynamic values. */
    const holdsBoxes = (place: FlowNode): boolean =>
        place.values.length > 0 && opaque.has(place);
    // The places given a value the analysis does not follow.
    const untrackedPlaces = new Set<FlowNode>();
    // Those holding natives of several kinds, told apart as the program runs.
    const variantPlaces = new Set<FlowNode>();
    /** Whether a place holds more than natives of one representation. */
    const undecided = (place: FlowNode): boolean =>
        untrackedPlaces.has(place) ||
        opaque.has(place) ||
        variantPlaces.has(place);
    const holds = (value: IrExpression | IrLocal): readonly Allocation[] =>
        nodes.get(value)?.values ?? [];
    // A place given a value the analysis does not follow (a library
    // result, an untracked parameter) holds a dynamic object then.
    const absent = isNullishConstant;
    // Whether a stored value may be one the analysis does not follow:
    // each value a conditional or logical expression may give.
    const untracked = (value: IrExpression): boolean => {
        // A message's data, viewed as the objects its type says it brings.
        if (
            value.kind === "view" &&
            holds(value).length > 0 &&
            nodes.get(value)?.unknown === undefined
        )
            return false;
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
                    (!nodes.has(read) ||
                        nodes.get(read)!.unknown !== undefined) &&
                    representationOf(checker, read.type, bakedVideos).kind !==
                        "number"
                );
        }
    };
    // The places, and what each holds together. A value only a test
    // reads (`if (mt && mt.indices)`) holds nothing together.
    const valuePlaces = new Set<FlowNode>();
    return {
        opaque,
        boxable,
        boxedFunctions,
        comparedFunctions,
        eachNew,
        escapeUnboxable,
        boxPlace,
        taintPlace,
        typedClassHeld,
        isTypedClass,
        readsData,
        holdsBoxes,
        untrackedPlaces,
        variantPlaces,
        undecided,
        holds,
        absent,
        untracked,
        valuePlaces,
    };
}
type NativePlaces = ReturnType<typeof createNativePlaces>;

/** What every stage after these reads. */
type Known = NativeInput & ProgramUses & Natives & NativePlaces;

/**
 * What the types of places say of the objects held there, and whether
 * allocations have one shape.
 */
function createPlaceShapes({
    valuePlaces,
    program,
    checker,
    flow,
    nativeKind,
}: Known) {
    const {
        nodes,
        tested,
        returns,
        fields,
        sites,
        fieldsOf,
        mapSites,
        dictionarySites,
        setSites,
        promiseSites,
    } = flow;
    const placeTypes = new Map<FlowNode, ts.Type>();
    // Only nonempty, untested places can unite groups or form variants.
    for (const [key, place] of nodes) {
        if (!place.values.length || tested.has(key)) continue;
        valuePlaces.add(place);
        if ("type" in key) placeTypes.set(place, key.type);
    }
    for (const [fn, place] of returns) {
        if (!place.values.length || tested.has(fn)) continue;
        valuePlaces.add(place);
        if (!fn.async && !fn.generator) placeTypes.set(place, fn.returnType);
    }
    const fieldPlaceTypes = new Map<FlowNode, ts.Type>();
    for (const layout of program.layouts)
        for (const field of layout.fields) {
            const slot = fields.get(`${layout.id}.${field.name}`);
            if (slot && !fieldPlaceTypes.has(slot))
                fieldPlaceTypes.set(slot, field.type);
        }
    const elementPlaceTypes = new Map<FlowNode, ts.Type>();
    for (const site of sites.values()) {
        const type = arraySiteElementType(checker, site);
        if (type) elementPlaceTypes.set(site.element, type);
    }
    /**
     * What the bound of a type an instantiation decides (`T`, `Awaited<T>`,
     * `T[K]`) says of the objects it stands for: the type itself, where the bound requires no more than one property of them,
     * which objects of any type may share (an id).
     */
    const boundOf = (type: ts.Type): ts.Type => {
        if ((type.flags & ts.TypeFlags.InstantiableNonPrimitive) === 0)
            return type;
        const bound = checker.getBaseConstraintOfType(type);
        return bound &&
            presentMembers(bound).every(
                (member) =>
                    member
                        .getProperties()
                        .filter(
                            (each) =>
                                (each.flags & ts.SymbolFlags.Optional) === 0,
                        ).length > 1,
            )
            ? bound
            : type;
    };
    /** Whether a place's type tells nothing of the objects it holds, or that they are arrays of several types. */
    const isOpenPlace = (place: FlowNode): boolean => {
        const type =
            placeTypes.get(place) ??
            fieldPlaceTypes.get(place) ??
            elementPlaceTypes.get(place);
        return (
            type !== undefined &&
            (presentMembers(type)
                .map(boundOf)
                .some((member) => tellsNoFields(checker, member)) ||
                presentMembers(type).length === 0 ||
                presentMembers(type).filter((member) =>
                    checker.isArrayType(member),
                ).length > 1)
        );
    };
    /** What an array's type says its elements are; undefined for one that is always empty. */
    const elementShape = (
        array: ArraySite,
    ): ts.Type | ArraySite | undefined => {
        const type = arraySiteElementType(checker, array);
        if (!type) return array;
        return type.flags & ts.TypeFlags.Never
            ? undefined
            : checker.getBaseTypeOfLiteralType(type);
    };
    /** The fields a type of rows names; none where it is no one object type. */
    const rowFields = (type: ts.Type): readonly string[] =>
        presentMembers(type).length === 1 &&
        type.flags & ts.TypeFlags.Object &&
        isDataType(checker, type) &&
        !checker.isArrayLikeType(type)
            ? checker.getPropertiesOfType(type).map((each) => each.name)
            : [];
    /** What the arrays each field of an object holds are declared to hold. */
    const arrayFields = new Map<IrLayout, ReadonlyMap<string, ts.Type>>();
    const arrayFieldsOf = (layout: IrLayout): ReadonlyMap<string, ts.Type> =>
        memo(
            arrayFields,
            layout,
            () =>
                new Map(
                    fieldsOf(layout).flatMap((name) => {
                        const shape = fields.get(`${layout.id}.${name}`)?.shape;
                        const element =
                            shape?.kind === "array"
                                ? arrayElementType(checker, shape.type)
                                : undefined;
                        return element && presentMembers(element).length > 0
                            ? [[name, element] as const]
                            : [];
                    }),
                ),
        );
    /** Whether objects may be one struct: a field of one name holds arrays of one kind of elements in all. */
    const fieldsAgree = (natives: readonly Native[]): boolean => {
        const held = new Map<string, ts.Type>();
        return natives.filter(isLayout).every((layout) =>
            [...arrayFieldsOf(layout)].every(([name, element]) => {
                const other = held.get(name);
                if (!other) held.set(name, element);
                return !other || other === element || shareKind(other, element);
            }),
        );
    };
    /**
     * Whether values are one object type by themselves, a literal among them
     * naming all the others' fields, as the rows of one array may those of
     * the others: what an open place holds together unites no others.
     */
    const sameShape = (natives: readonly Native[]): boolean => {
        /** Whether one of some lists of names has all the others'. */
        const oneNamesAll = (
            lists: readonly (readonly string[])[],
        ): boolean => {
            const widest = new Set(
                lists.reduce(
                    (most, each) => (each.length > most.length ? each : most),
                    [],
                ),
            );
            return lists.every((each) =>
                each.every((name) => widest.has(name)),
            );
        };
        if (natives.length > 0 && natives.every(isLayout))
            return oneNamesAll(natives.map(fieldsOf));
        const shapes = new Set(
            natives.map((native) =>
                isFunction(native)
                    ? native
                    : isLayout(native)
                      ? JSON.stringify(fieldsOf(native))
                      : isArraySite(native)
                        ? elementShape(native)
                        : nativeKind(native),
            ),
        );
        shapes.delete(undefined);
        if (shapes.size <= 1) return true;
        const elements = natives.every(isArraySite)
            ? natives.map(elementShape).filter((each) => each !== undefined)
            : [];
        const rows = elements.map((each) =>
            "flags" in each ? rowFields(each) : [],
        );
        return (
            rows.length > 0 &&
            (rows.length === 1 || rows.every((row) => row.length > 0)) &&
            oneNamesAll(rows)
        );
    };
    const containers: readonly (ElementSite | PromiseSite)[] = [
        ...sites.values(),
        ...mapSites.values(),
        ...dictionarySites.values(),
        ...setSites.values(),
        ...promiseSites.values(),
    ];
    return {
        placeTypes,
        fieldPlaceTypes,
        elementPlaceTypes,
        isOpenPlace,
        fieldsAgree,
        sameShape,
        containers,
    };
}
type PlaceShapes = ReturnType<typeof createPlaceShapes>;

/**
 * Makes one group of the allocations each place holds together, and dynamic
 * each place whose values no one native form holds.
 */
function uniteHeldTogether({
    valuePlaces,
    readsData,
    variantPlaces,
    boxPlace,
    containers,
    fieldsAgree,
    isOpenPlace,
    sameShape,
    isCandidate,
    nativeKind,
    union,
    escapeAll,
    flow,
}: Known & PlaceShapes) {
    const { fields, receivers, sites, nodes, untold, misnamed, redefined } =
        flow;
    const places: FlowNode[] = [
        ...valuePlaces,
        ...fields.values(),
        ...receivers.values(),
        ...containers.map((each) => each.element),
    ];
    const arrayElementPlaces = new Set<FlowNode>(
        [...sites.values()].map((each) => each.element),
    );
    const slottedElements = new Set<FlowNode>(
        [...sites.values()]
            .filter((each) => each.slots)
            .map((each) => each.element),
    );
    // The elements of a tuple of values of several shapes, each held in a
    // slot of its own: nothing holds them together.
    const ofSeveralShapes = new Set<FlowNode>();
    // Parsed JSON held with objects of the program is one of them there: the
    // place holds their struct, which the document's object is read as.
    const parsedPlaces = new Map<FlowNode, readonly JsonSite[]>();
    const slots = [...sites.values()].flatMap((each) => [
        ...(each.slots?.values() ?? []),
    ]);
    for (const place of new Set([...nodes.values(), ...places, ...slots])) {
        if (!place.parsed || (place.unknown && !readsData(place))) continue;
        const objects = place.values.filter((each) => !isJsonSite(each));
        const [first] = objects;
        if (
            !first ||
            !objects.every(
                (each) =>
                    isCandidate(each) &&
                    ((isLayout(each) && !each.class) ||
                        isDictionarySite(each)) &&
                    nativeKind(each) === nativeKind(first),
            )
        )
            continue;
        parsedPlaces.set(place, place.parsed);
        place.values.splice(0, place.values.length, ...objects);
    }
    const mixed: FlowNode[] = [...untold];
    // A place given a value the analysis does not follow besides its natives.
    const unfollowed: FlowNode[] = [];
    for (const place of places) {
        if (place.unknown && place.values.length > 0 && !readsData(place)) {
            unfollowed.push(place);
            continue;
        }
        if (place.values.length < 2) continue;
        const natives = place.values;
        if (!natives.every(isCandidate)) {
            mixed.push(place);
            continue;
        }
        const byKind = new Map<string, Native[]>();
        for (const each of natives) {
            const kind = nativeKind(each);
            const list = byKind.get(kind);
            if (list) list.push(each);
            else byKind.set(kind, [each]);
        }
        const varies = byKind.size > 1;
        const severalShapes =
            !fieldsAgree(natives) ||
            (isOpenPlace(place) && ![...byKind.values()].every(sameShape));
        if (severalShapes && slottedElements.has(place)) {
            ofSeveralShapes.add(place);
            continue;
        }
        if (
            (varies &&
                !(
                    (valuePlaces.has(place) || arrayElementPlaces.has(place)) &&
                    natives.filter(isFunction).length <= 1 &&
                    !natives.some(isJsonSite)
                )) ||
            severalShapes
        ) {
            mixed.push(place);
            continue;
        }
        for (const list of byKind.values())
            for (const each of list) union(each, list[0]!, place);
        if (varies) variantPlaces.add(place);
    }
    // Each mixed place, and the value in it no one native kind fits.
    const mixedNames = new Map<FlowNode, string>(
        mixed.map((place) => [place, "a value"]),
    );
    for (const [key, place] of nodes)
        if (mixedNames.has(place))
            mixedNames.set(
                place,
                "declaration" in key
                    ? `${key.name} at ${site(key.declaration)}`
                    : "node" in key
                      ? `${key.kind} at ${site(key.node)}`
                      : "a private field",
            );
    for (const [name, place] of fields)
        if (mixedNames.has(place)) mixedNames.set(place, `field ${name}`);
    for (const container of containers)
        if (mixedNames.has(container.element))
            mixedNames.set(
                container.element,
                `the elements of ${describeAllocation(container)}`,
            );
    for (const place of mixed) {
        const [first] = place.values;
        const other =
            place.values.find((each) => !isCandidate(each)) ??
            place.values.find(
                (each) =>
                    isCandidate(each) &&
                    isCandidate(first!) &&
                    (nativeKind(each) !== nativeKind(first) ||
                        !sameShape([first, each]) ||
                        !fieldsAgree([first, each])),
            ) ??
            first!;
        boxPlace(
            place,
            `held with values of another kind in ${mixedNames.get(place)!}: ${describeAllocation(first!)} and ${describeAllocation(other)}`,
        );
    }
    for (const place of unfollowed)
        boxPlace(
            place,
            `held with a value the analysis does not follow, of ${place.unknown!.kind} at ${site(place.unknown!.node)}`,
        );
    for (const place of misnamed)
        boxPlace(place, "asserted to be of a type it does not meet");
    for (const [container, why] of redefined) escapeAll([container], why);
    return { places, arrayElementPlaces, ofSeveralShapes, parsedPlaces };
}
type MixedPlaces = ReturnType<typeof uniteHeldTogether>;

/** The arrays and sets given the elements of another container. */
function findElementCopies({
    program,
    checker,
    flow,
    holds,
    untracked,
}: Known) {
    const { sites, setSites } = flow;
    // Each array or set given another container's elements (a spread,
    // `concat`, `Array.from`, `new Set`, the part `splice`, `slice` or
    // `filter` takes), and those given some no expression names.
    const elementCopies: {
        readonly target: ArraySite | SetSite;
        readonly value: IrExpression;
        /** Whether a set gives its members, which `concat` holds as itself. */
        readonly takesSets: boolean;
    }[] = [];
    const unnamedCopies = new Set<ArraySite | SetSite>();
    const copyInto = (
        targets: readonly Allocation[],
        value: IrExpression,
        takesSets = true,
    ): void => {
        for (const target of targets)
            if (isArraySite(target) || isSetSite(target))
                elementCopies.push({ target, value, takesSets });
    };
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "array") {
                const made = sites.get(value.node);
                if (made)
                    for (const each of value.elements)
                        if (each.spread) copyInto([made], each.value);
                return;
            }
            if (value.kind === "new-intrinsic") {
                const made =
                    value.name === "Set" ? setSites.get(value.node) : undefined;
                const [given] = value.arguments;
                if (!made || !given) return;
                if (given.spread) unnamedCopies.add(made);
                else if (!isNullishConstant(unview(given.value)))
                    copyInto([made], given.value);
                return;
            }
            if (value.kind !== "call" || value.callee.kind !== "intrinsic")
                return;
            const { name, receiver: on } = value.callee;
            const made = sites.get(value.node);
            if (name === "Array.from" && made) {
                const [first, ...rest] = value.arguments;
                if (!first || first.spread || rest.length > 0)
                    unnamedCopies.add(made);
                else copyInto([made], first.value);
            }
            if (!on) {
                if (name === "Array.prototype.concat" && made)
                    unnamedCopies.add(made);
                return;
            }
            const spreads = value.arguments.filter((each) => each.spread);
            switch (name) {
                case "Array.prototype.concat":
                    if (!made) break;
                    if (spreads.length > 0) unnamedCopies.add(made);
                    copyInto([made], on, false);
                    for (const each of value.arguments) {
                        const type = checker.getNonNullableType(
                            each.value.type,
                        );
                        if (
                            !each.spread &&
                            (checker.isArrayType(type) ||
                                checker.isTupleType(type) ||
                                holds(each.value).some(isArraySite))
                        )
                            copyInto([made], each.value, false);
                    }
                    break;
                case "Array.prototype.filter":
                    // One a type predicate filters is no longer what it was.
                    if (
                        made &&
                        arrayElementType(checker, value.type) ===
                            arrayElementType(checker, on.type)
                    )
                        copyInto([made], on);
                    break;
                case "Array.prototype.slice":
                    if (made) copyInto([made], on);
                    break;
                case "Array.prototype.splice":
                    if (made) copyInto([made], on);
                // falls through
                case "Array.prototype.push":
                case "Array.prototype.unshift":
                    for (const each of spreads)
                        copyInto(holds(on).filter(isArraySite), each.value);
                    break;
                case "Set.prototype.add":
                    if (spreads.length > 0)
                        for (const held of holds(on))
                            if (isSetSite(held)) unnamedCopies.add(held);
                    break;
            }
        });
    // The container native code follows each array is given the elements
    // of, if one, and the expression giving it.
    const elementSpreads = elementCopies.flatMap(({ target, value }) => {
        if (!isArraySite(target)) return [];
        const iter = mapIteration(value);
        const from = iter?.receiver ?? value;
        const sources = new Set<ElementSite | undefined>(
            holds(from)
                .filter((each) => !isJsonSite(each))
                .map((each) =>
                    iter
                        ? iteratedSite(iter.part, each)
                        : isArraySite(each) || isSetSite(each)
                          ? each
                          : undefined,
                ),
        );
        if (sources.size === 0 || untracked(from)) sources.add(undefined);
        return [...sources].map((source) => ({ target, source, value }));
    });
    return { elementCopies, unnamedCopies, elementSpreads };
}
type ElementCopies = ReturnType<typeof findElementCopies>;

/**
 * Makes one group of the allocations a field or a tuple slot holds across
 * the layouts of a group, to a fixed point: the layouts of each group.
 */
function uniteStoredTogether({
    opaque,
    boxPlace,
    isCandidate,
    nativeKind,
    union,
    find,
    fieldNames,
    program,
    flow,
    containers,
    ofSeveralShapes,
}: Known & PlaceShapes & MixedPlaces) {
    const { fields, sites } = flow;
    // Before uniting any values, check the entire slot: a differing kind
    // makes all of it dynamic, including the places after the conflict.
    const uniteSlots = (
        slots: readonly (FlowNode | undefined)[],
        label: string,
    ): boolean => {
        let first: Native | undefined;
        let kind: string | undefined;
        if (slots.some((slot) => slot && opaque.has(slot))) {
            for (const place of slots) boxPlace(place, `${label} is dynamic`);
            return false;
        }
        for (const slot of slots) {
            if (!slot) continue;
            for (const value of slot.values) {
                if (
                    !isCandidate(value) ||
                    (kind !== undefined && nativeKind(value) !== kind)
                ) {
                    const reason = `${label} holds values of several kinds`;
                    for (const place of slots) boxPlace(place, reason);
                    return false;
                }
                if (!first) {
                    first = value;
                    kind = nativeKind(value);
                }
            }
        }
        if (!first) return false;
        let changed = false;
        for (const slot of slots)
            if (slot)
                for (const value of slot.values)
                    if (value !== first && union(value, first, label))
                        changed = true;
        return changed;
    };
    // A struct field or tuple slot is shared across the allocations in
    // its group. The final grouping also determines which fields can be absent.
    const layoutsByRoot = new Map<Native, IrLayout[]>();
    for (let united = true; united;) {
        united = false;
        layoutsByRoot.clear();
        for (const layout of program.layouts)
            if (isCandidate(layout)) {
                const root = find(layout);
                let list = layoutsByRoot.get(root);
                if (!list) layoutsByRoot.set(root, (list = []));
                list.push(layout);
            }
        for (const layouts of layoutsByRoot.values())
            for (const name of fieldNames(layouts)) {
                const slots = layouts.map((layout) =>
                    fields.get(`${layout.id}.${name}`),
                );
                if (uniteSlots(slots, `field ${name}`)) united = true;
            }
        const tupleArraysOf = new Map<Native, ArraySite[]>();
        for (const arraySite of sites.values())
            if (isCandidate(arraySite) && arraySite.slots) {
                const root = find(arraySite);
                let list = tupleArraysOf.get(root);
                if (!list) tupleArraysOf.set(root, (list = []));
                list.push(arraySite);
            }
        for (const arrays of tupleArraysOf.values()) {
            const maxSlots = Math.max(
                0,
                ...arrays.map((each) => each.slots?.size ?? 0),
            );
            for (let index = 0; index < maxSlots; index++) {
                const slots = arrays.map((each) => each.slots?.get(index));
                if (uniteSlots(slots, `tuple slot ${index}`)) united = true;
            }
        }
        // The elements of containers held together: those of one kind are one
        // group, as in a place holding them.
        const elementsOf = new Map<Native, Set<Native>>();
        for (const container of containers)
            if (isCandidate(container)) {
                const { element } = container;
                if (
                    opaque.has(element) ||
                    ofSeveralShapes.has(element) ||
                    !element.values.every(isCandidate)
                )
                    continue;
                const root = find(container);
                let list = elementsOf.get(root);
                if (!list) elementsOf.set(root, (list = new Set()));
                for (const value of element.values) list.add(value);
            }
        for (const values of elementsOf.values()) {
            const firsts = new Map<string, Native>();
            for (const value of values) {
                const kind = nativeKind(value);
                const first = firsts.get(kind);
                if (!first) firsts.set(kind, value);
                else if (union(value, first, "elements")) united = true;
            }
        }
    }
    return layoutsByRoot;
}

/** The array literals of entries maps are made of, each with its map. */
function findMapEntries({
    program,
    representation,
    checker,
    bakedVideos,
    flow,
    holds,
    escape,
}: Known) {
    const { mapSites } = flow;
    // A weak map's keys are weak-keyable objects other than handles; a
    // map's are decided with their set (`MapSite.keys`).
    const mapEntryLiterals: [MapSite, IrExpression][] = [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "new-intrinsic" &&
                value.name === "Map" &&
                value.arguments.length === 1 &&
                !value.arguments[0]!.spread
            ) {
                const map = mapSites.get(value.node);
                if (
                    map &&
                    !map.weak &&
                    mapEntryPairs(value.arguments[0]!.value)
                )
                    mapEntryLiterals.push([map, value.arguments[0]!.value]);
                return;
            }
            const map = value.kind === "call" && mapMethodCall(value);
            const key = value.kind === "call" && value.arguments[0];
            if (!map || !key) return;
            for (const held of holds(map.receiver)) {
                if (!isMapSite(held)) continue;
                if (held.weak) {
                    if (
                        nativeWeakMapMethod(map.name) &&
                        (key.spread ||
                            representation(key.value).kind === "resource" ||
                            representationOf(
                                checker,
                                key.value.type,
                                bakedVideos,
                            ).kind === "resource")
                    )
                        escape(
                            held,
                            "its weak map keys are not all weak-keyable",
                        );
                } else if (key.spread && nativeMapMethod(map.name))
                    escape(
                        held,
                        `given a spread key at ${site(key.value.node)}`,
                    );
            }
        });
    return mapEntryLiterals;
}

/** The absent values the places of each group admit. */
function findAbsentKinds({ isCandidate, find, program, checker, flow }: Known) {
    const { nodes, fields, sites } = flow;
    // The absent values a group's places admit; each place holds none as
    // its type admits it (`placeRepresentation`), a struct's reference to
    // none being the group's one absent value (`absents`).
    const absentKinds = new Map<Allocation, Set<string>>();
    // Stream typed places in flow order instead of materializing a pair per IR node.
    // Tested expressions still contribute their type's absence here.
    const recordAbsent = (
        place: FlowNode | undefined,
        type: ts.Type | "undefined",
    ): void => {
        if (!place?.values.length) return;
        const absent = type === "undefined" ? type : absentAt(place, type);
        if (absent === "none") return;
        for (const value of place.values)
            if (isCandidate(value)) {
                const root = find(value);
                let kinds = absentKinds.get(root);
                if (!kinds) absentKinds.set(root, (kinds = new Set()));
                kinds.add(absent);
            }
    };
    for (const [key, place] of nodes)
        if ("type" in key) recordAbsent(place, key.type);
    for (const layout of program.layouts)
        for (const field of layout.fields)
            recordAbsent(fields.get(`${layout.id}.${field.name}`), field.type);
    for (const arraySite of sites.values()) {
        const { slots } = arraySite;
        const type = slots && arraySiteType(checker, arraySite);
        if (!type) continue;
        boundedTupleElements(checker, type)?.forEach((elem, index) =>
            recordAbsent(slots.get(index), elem.type),
        );
    }
    return absentKinds;
}

/** The fields each literal sets, and the keys its objects have. */
function findLiteralKeys({
    program,
    flow,
    holds,
    unsetFields,
    isCandidate,
    find,
    lacked,
    fieldNames,
    layoutsByRoot,
    absentKinds,
}: Known & {
    readonly layoutsByRoot: Map<Allocation, IrLayout[]>;
    readonly absentKinds: Map<Allocation, Set<string>>;
}) {
    const { lacking, fields } = flow;
    // Collect `object-members` literals and propagate both fields that a
    // spread may leave unset and `undefined` absence on lacked struct fields
    // together until a fixed point.
    const objectMembersExprs: Array<IrExpression & { kind: "object-members" }> =
        [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "object-members") objectMembersExprs.push(value);
            // One a class declares without a value its type admits none of,
            // which code may read before the constructor stores it
            // (`overwrittenDefinitions`).
            if (
                value.kind !== "assign" ||
                value.overwritten ||
                value.target.kind !== "property" ||
                !ts.isPropertyDeclaration(value.node) ||
                value.node.initializer
            )
                return;
            const { name } = value.target;
            for (const made of holds(value.target.object))
                if (
                    isLayout(made) &&
                    made.fields.some(
                        (each) =>
                            each.name === name &&
                            (each.type.flags &
                                (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) ===
                                0 &&
                            absentOf(each.type) === "none",
                    )
                ) {
                    const unset = unsetFields.get(made) ?? new Set();
                    unsetFields.set(made, unset.add(name));
                }
        });
    /**
     * The fields a literal's own members set, whatever its copies give: the
     * specialized literals of one layout may each set others.
     */
    const explicitFields = new Map<IrExpression, ReadonlySet<string>>(
        objectMembersExprs.map((literal) => [
            literal,
            new Set(
                literal.members.flatMap((member) =>
                    member.kind === "field"
                        ? [literal.layout.fields[member.field]!.name]
                        : [],
                ),
            ),
        ]),
    );
    const leafSurelySets = (
        expr: IrExpression,
        name: string,
        nonNullish: boolean,
    ): boolean => {
        if (!nonNullish && absentOf(expr.type) !== "none") return false;
        const held = holds(expr);
        if (held.length === 0) return false;
        return held.every((each) => {
            if (!isLayout(each) || !isCandidate(each)) return false;
            const root = find(each);
            return !lacked(layoutsByRoot.get(root) ?? [each], name);
        });
    };
    const spreadSurelySets = (expr: IrExpression, name: string): boolean => {
        // One asserted present (`...found!`) may be absent, and then sets none.
        if (expr.kind === "view" && assertedPresent(expr))
            return spreadSurelySets(expr.value, name);
        const raw = unview(expr);
        if (isNoOpSpreadSource(raw)) return false;
        if (raw.kind === "conditional")
            return (
                spreadSurelySets(raw.then, name) &&
                spreadSurelySets(raw.otherwise, name)
            );
        if (raw.kind === "logical" && raw.operator === "&&") return false;
        if (raw.kind === "logical" && raw.operator === "??")
            return (
                leafSurelySets(raw.left, name, true) &&
                spreadSurelySets(raw.right, name)
            );
        return leafSurelySets(expr, name, false);
    };
    const madeKeys = createMadeKeys({
        literals: objectMembersExprs,
        holds,
        lacking,
        spreadSurelySets,
        isRead: (layout) => flow.parsedTypes.has(layout),
    });
    /** Whether the fields of layouts held together are the keys each object has, in its order. */
    const fieldsAreKeys = (layouts: readonly IrLayout[]): boolean => {
        if (layouts.some(hasHiddenField)) return false;
        const order = JSON.stringify(fieldNames(layouts));
        return layouts.every((layout) => {
            const made = madeKeys(layout);
            return (
                made?.every((each) => each.sure) &&
                JSON.stringify(made.map((each) => each.name)) === order &&
                lacking(layout).length === 0 &&
                !flow.removed.has(layout)
            );
        });
    };
    for (let changed = true; changed;) {
        changed = false;
        for (const expr of objectMembersExprs) {
            const explicit = explicitFields.get(expr)!;
            const copies = expr.members.filter(isCopy);
            for (const each of expr.layout.fields) {
                if (explicit.has(each.name)) continue;
                if (
                    copies.some(
                        (member) =>
                            !leavesOut(member, each.name) &&
                            spreadSurelySets(member.value, each.name),
                    )
                )
                    continue;
                let set = unsetFields.get(expr.layout);
                if (!set) unsetFields.set(expr.layout, (set = new Set()));
                if (!set.has(each.name)) {
                    set.add(each.name);
                    changed = true;
                }
            }
        }
        // A native field that some literals of its struct lack admits `undefined`.
        for (const layouts of layoutsByRoot.values())
            for (const name of fieldNames(layouts))
                if (lacked(layouts, name))
                    for (const layout of layouts) {
                        const place = fields.get(`${layout.id}.${name}`);
                        if (!place?.values.length) continue;
                        for (const value of place.values)
                            if (isCandidate(value)) {
                                const root = find(value);
                                let kinds = absentKinds.get(root);
                                if (!kinds)
                                    absentKinds.set(root, (kinds = new Set()));
                                if (!kinds.has("undefined")) {
                                    kinds.add("undefined");
                                    changed = true;
                                }
                            }
                    }
    }
    return { explicitFields, madeKeys, fieldsAreKeys };
}
type LiteralKeys = ReturnType<typeof findLiteralKeys>;

/**
 * The calls of methods and of function values, and the closures, methods and
 * layouts code the analysis does not follow may reach.
 */
function readProgramCalls({
    program,
    flow,
    holds,
    untracked,
    directLocal,
    closures,
}: Known) {
    const { reshaped, nativeAsync } = flow;
    const globals = new Set(
        program.entry.body.statements.flatMap((statement) =>
            statement.kind === "declare" ? [statement.local] : [],
        ),
    );
    // Closed-set polymorphic interface method dispatch: when a dynamic receiver
    // (such as a class instance mixed with an object literal implementing the
    // same interface) only reaches known layouts whose method/closure targets
    // never escape as detached function values, call sites dispatch over the
    // closed set with native struct arguments unboxed.
    const fieldClosureOwners = new Map<
        IrFunction,
        Array<{ readonly layout: IrLayout; readonly name: string }>
    >();
    const nonFieldClosures = new Set<IrFunction>();
    const fieldClosureExprs = new Set<IrExpression>();
    const openMethods = new Set<string>();
    const openLayouts = new Set<IrLayout>();
    const trackedExprs = new Set<IrExpression>();
    /** The container an intrinsic that stores its arguments in its receiver stores them in. */
    const containerStore = (
        name: string,
    ): ((held: Allocation) => boolean) | undefined =>
        CONTAINER_METHOD_FACTS.get(name)?.receiver !== "stores"
            ? undefined
            : name.startsWith("Array.")
              ? isArraySite
              : name.includes("Map.")
                ? isMapSite
                : isSetSite;
    const markTracked = (expr: IrExpression | undefined): void => {
        if (expr) trackedExprs.add(expr);
    };
    const markOpenMethod = (expr: IrExpression, name: string): void => {
        for (const held of holds(expr))
            if (isLayout(held)) openMethods.add(`${held.id}.${name}`);
    };
    const markOpenLayout = (expr: IrExpression): void => {
        for (const held of holds(expr))
            if (isLayout(held)) openLayouts.add(held);
    };
    const recordFieldClosure = (
        layout: IrLayout,
        name: string,
        init: IrExpression,
    ): void => {
        const inner = unview(init);
        if (inner.kind !== "closure") return;
        fieldClosureExprs.add(inner);
        const list = fieldClosureOwners.get(inner.function) ?? [];
        list.push({ layout, name });
        fieldClosureOwners.set(inner.function, list);
    };
    const methodCalls: Array<IrExpression & { kind: "call" }> = [];
    // The calls of a function value no direct call spells: no local every
    // read calls (`directLocal`), not optional, no spread argument.
    const valueCalls: Array<IrExpression & { kind: "call" }> = [];
    const spreadConstructedClasses = new Set<IrClass>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
                    case "object":
                        value.fields.forEach((fieldExpr, index) => {
                            markTracked(fieldExpr);
                            recordFieldClosure(
                                value.layout,
                                value.layout.fields[index]!.name,
                                fieldExpr,
                            );
                        });
                        break;
                    case "object-members":
                        for (const member of value.members) {
                            if (member.kind === "field") {
                                markTracked(member.value);
                                recordFieldClosure(
                                    value.layout,
                                    value.layout.fields[member.field]!.name,
                                    member.value,
                                );
                            }
                        }
                        break;
                    case "array":
                        for (const element of value.elements)
                            if (!element.spread) markTracked(element.value);
                        break;
                    case "view":
                    case "optional-chain":
                        markTracked(value.value);
                        break;
                    case "conditional":
                        markTracked(value.test);
                        markTracked(value.then);
                        markTracked(value.otherwise);
                        break;
                    case "logical":
                        markTracked(value.left);
                        markTracked(value.right);
                        break;
                    case "binary":
                        if (
                            value.operator === "===" ||
                            value.operator === "!==" ||
                            value.operator === "==" ||
                            value.operator === "!=" ||
                            value.operator === "instanceof"
                        ) {
                            markTracked(value.left);
                            markTracked(value.right);
                        }
                        break;
                    case "unary":
                        if (
                            value.operator === "!" ||
                            value.operator === "typeof" ||
                            value.operator === "void"
                        )
                            markTracked(value.operand);
                        break;
                    case "property":
                        markTracked(value.object);
                        markOpenMethod(value.object, value.name);
                        break;
                    case "element":
                        markTracked(value.object);
                        markTracked(value.index);
                        markOpenLayout(value.object);
                        break;
                    case "private":
                    case "has-private":
                        markTracked(value.object);
                        break;
                    case "assign":
                    case "update":
                        // Updating a field writes that key; it does not expose the receiver.
                        if (
                            value.target.kind === "local" ||
                            value.target.kind === "static"
                        ) {
                            if (value.kind === "assign")
                                markTracked(value.value);
                        } else if (value.target.kind === "property") {
                            markTracked(value.target.object);
                            markOpenMethod(
                                value.target.object,
                                value.target.name,
                            );
                            if (value.kind === "assign") {
                                const targetHeld = holds(value.target.object);
                                if (
                                    !untracked(value.target.object) &&
                                    targetHeld.length > 0 &&
                                    targetHeld.every(
                                        (a) => isLayout(a) && !reshaped.has(a),
                                    )
                                )
                                    markTracked(value.value);
                            }
                        } else if (value.target.kind === "element") {
                            markTracked(value.target.object);
                            markTracked(value.target.index);
                            markOpenLayout(value.target.object);
                            if (value.kind === "assign") {
                                const targetHeld = holds(value.target.object);
                                if (
                                    !untracked(value.target.object) &&
                                    targetHeld.length > 0 &&
                                    targetHeld.every(
                                        (a) =>
                                            isArraySite(a) ||
                                            isDictionarySite(a),
                                    )
                                )
                                    markTracked(value.value);
                            }
                        } else if (value.target.kind === "private") {
                            markTracked(value.target.object);
                        }
                        break;
                    case "new":
                        if (value.arguments.some((arg) => arg.spread))
                            spreadConstructedClasses.add(value.class);
                        if (value.class.construct)
                            for (const arg of value.arguments)
                                if (!arg.spread) markTracked(arg.value);
                        break;
                    case "sequence":
                        for (const expr of value.expressions) markTracked(expr);
                        break;
                    case "call": {
                        const callee = value.callee;
                        if (
                            callee.kind === "function" &&
                            !value.optional &&
                            value.arguments.every((a) => !a.spread) &&
                            (value.arguments.length <=
                                callee.function.parameters.length ||
                                callee.function.parameters.some((p) => p.rest))
                        ) {
                            markTracked(callee.receiver);
                            for (const arg of value.arguments)
                                markTracked(arg.value);
                        } else if (
                            (callee.kind === "super" ||
                                callee.kind === "super-method") &&
                            value.arguments.every((a) => !a.spread)
                        ) {
                            if (callee.kind === "super-method")
                                markTracked(callee.receiver);
                            for (const arg of value.arguments)
                                markTracked(arg.value);
                        } else if (
                            callee.kind === "value" &&
                            directLocal(value) &&
                            !value.optional &&
                            value.arguments.every((a) => !a.spread)
                        ) {
                            markTracked(callee.value);
                            for (const arg of value.arguments)
                                markTracked(arg.value);
                        } else if (
                            callee.kind === "value" &&
                            !value.optional &&
                            value.arguments.every((a) => !a.spread)
                        ) {
                            valueCalls.push(value);
                        } else if (callee.kind === "method") {
                            methodCalls.push(value);
                            if (
                                !value.optional &&
                                value.arguments.every((a) => !a.spread)
                            ) {
                                markTracked(callee.receiver);
                                for (const arg of value.arguments)
                                    markTracked(arg.value);
                            } else {
                                markOpenMethod(callee.receiver, callee.name);
                            }
                        } else if (
                            callee.kind === "intrinsic" &&
                            (isFollowed(callee.name) ||
                                TRACKED_ELEMENT_CALLBACKS.has(callee.name) ||
                                COLLECTION_FOR_EACH.has(callee.name)) &&
                            !value.optional &&
                            value.arguments.every((a) => !a.spread)
                        ) {
                            const recv = callee.receiver;
                            const recvHeld = recv ? holds(recv) : [];
                            const recvTracked =
                                recv !== undefined &&
                                !untracked(recv) &&
                                recvHeld.length > 0;
                            const name = callee.name;
                            const store = containerStore(name);
                            if (store) {
                                if (recvTracked && recvHeld.every(store)) {
                                    markTracked(recv);
                                    for (const arg of value.arguments)
                                        markTracked(arg.value);
                                }
                            } else if (
                                TRACKED_ELEMENT_CALLBACKS.has(name) ||
                                COLLECTION_FOR_EACH.has(name)
                            ) {
                                const cbArg = value.arguments[0]?.value;
                                const cbHeld = cbArg ? holds(cbArg) : [];
                                if (
                                    value.arguments.length === 1 &&
                                    recvTracked &&
                                    recvHeld.every((a) =>
                                        COLLECTION_FOR_EACH.has(name)
                                            ? isSetSite(a) || isMapSite(a)
                                            : isArraySite(a) ||
                                              isEntriesArraySite(a),
                                    ) &&
                                    cbArg !== undefined &&
                                    !untracked(cbArg) &&
                                    cbHeld.length > 0 &&
                                    cbHeld.every(
                                        (cb) =>
                                            isFunction(cb) &&
                                            !cb.parameters.some(
                                                (p) => p.rest,
                                            ) &&
                                            cb.parameters.length <= 2,
                                    )
                                ) {
                                    markTracked(recv);
                                }
                            } else if (
                                recvTracked &&
                                recvHeld.every(
                                    (a) =>
                                        isArraySite(a) ||
                                        isEntriesArraySite(a) ||
                                        isMapSite(a) ||
                                        isSetSite(a),
                                )
                            ) {
                                markTracked(recv);
                                for (const arg of value.arguments)
                                    markTracked(arg.value);
                            }
                        }
                        break;
                    }
                }
            },
            (statement) => {
                switch (statement.kind) {
                    case "declare":
                        markTracked(statement.initializer);
                        break;
                    case "expression":
                        markTracked(statement.value);
                        break;
                    case "if":
                        markTracked(statement.test);
                        break;
                    case "loop":
                        markTracked(statement.test);
                        markTracked(statement.update);
                        break;
                    case "for-of": {
                        const iterHeld = holds(statement.iterable);
                        if (
                            !statement.await &&
                            !untracked(statement.iterable) &&
                            iterHeld.length > 0 &&
                            iterHeld.every(
                                (a) =>
                                    isArraySite(a) ||
                                    isSetSite(a) ||
                                    isMapSite(a) ||
                                    isEntriesArraySite(a) ||
                                    isEntriesSite(a),
                            )
                        )
                            markTracked(statement.iterable);
                        break;
                    }
                    case "switch":
                        markTracked(statement.discriminant);
                        for (const clause of statement.cases)
                            markTracked(clause.test);
                        break;
                    case "return":
                        if (!fn.generator && (!fn.async || nativeAsync.has(fn)))
                            markTracked(statement.value);
                        break;
                }
            },
        );
    for (const closure of closures)
        if (!fieldClosureExprs.has(closure))
            nonFieldClosures.add(closure.function);
    return {
        globals,
        fieldClosureOwners,
        nonFieldClosures,
        openMethods,
        openLayouts,
        trackedExprs,
        methodCalls,
        valueCalls,
        spreadConstructedClasses,
    };
}
type ProgramCalls = ReturnType<typeof readProgramCalls>;

/**
 * The method calls whose every target is known, dispatched over them with
 * native arguments.
 */
function closeMethodCalls({
    program,
    flow,
    trackedExprs,
    openLayouts,
    openMethods,
    globals,
    nonFieldClosures,
    methodCalls,
    fieldClosureOwners,
    spreadConstructedClasses,
    holds,
    untracked,
    nativeClasses,
    directOrPrivateCalled,
    readsThis,
    isCandidate,
    escaped,
    find,
}: Known & ProgramCalls) {
    const { fields, returns, reshaped, nativeAsync, returnsPromise, awaited } =
        flow;
    const fieldsByLayoutId = new Map<number, FlowNode[]>();
    for (const [key, slot] of fields) {
        const dot = key.indexOf(".");
        if (dot <= 0) continue;
        const id = Number(key.slice(0, dot));
        let list = fieldsByLayoutId.get(id);
        if (!list) fieldsByLayoutId.set(id, (list = []));
        list.push(slot);
    }
    const propagateAllocations = (
        set: Set<Allocation>,
        seeds?: readonly Allocation[],
    ): void => {
        const queue: Allocation[] = seeds ? [...seeds] : [...set];
        if (seeds) for (const seed of seeds) set.add(seed);
        const visit = (held: Allocation): void => {
            if (!set.has(held)) {
                set.add(held);
                queue.push(held);
            }
        };
        for (let i = 0; i < queue.length; ++i) {
            const alloc = queue[i]!;
            if (isLayout(alloc)) {
                for (const slot of fieldsByLayoutId.get(alloc.id) ?? [])
                    for (const held of slot.values) visit(held);
            } else if (
                isArraySite(alloc) ||
                isMapSite(alloc) ||
                isDictionarySite(alloc) ||
                isSetSite(alloc) ||
                isPromiseSite(alloc)
            ) {
                for (const held of alloc.element.values) visit(held);
                if (isMapSite(alloc))
                    for (const held of alloc.keys?.element.values ?? [])
                        visit(held);
            } else if (isEntriesArraySite(alloc)) {
                for (const held of alloc.pairNode.values) visit(held);
            } else if (isEntriesSite(alloc)) {
                for (const held of alloc.value.values) visit(held);
            } else if (isFunction(alloc)) {
                for (const held of returns.get(alloc)?.values ?? [])
                    visit(held);
            }
        }
    };
    const leakedAllocations = new Set<Allocation>();
    for (const layout of program.layouts)
        if (reshaped.has(layout)) leakedAllocations.add(layout);
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (trackedExprs.has(value)) return;
            for (const held of holds(value)) leakedAllocations.add(held);
        });
    propagateAllocations(leakedAllocations);
    const resolveClosedTarget = (
        layout: IrLayout,
        name: string,
    ): readonly IrClosedMethodTarget[] | undefined => {
        if (
            // A dynamic object reads the property its getter is of.
            getterProperty(name) !== undefined ||
            openLayouts.has(layout) ||
            leakedAllocations.has(layout) ||
            openMethods.has(`${layout.id}.${name}`)
        )
            return undefined;
        if (layout.class) {
            if (
                layout.class.accessors.has(name) ||
                layout.fields.some((each) => each.name === name)
            )
                return undefined;
            const method = classMethod(layout.class, name);
            if (
                !method ||
                method.generator ||
                method.parameters.some((p) => p.rest) ||
                method.captures.some((l) => !globals.has(l))
            )
                return undefined;
            return [{ kind: "class-method", fn: method }];
        }
        if (!layout.fields.some((each) => each.name === name)) return undefined;
        const held = [...(fields.get(`${layout.id}.${name}`)?.values ?? [])];
        if (held.length === 0) return undefined;
        const targets: IrClosedMethodTarget[] = [];
        for (const each of held) {
            if (
                !isFunction(each) ||
                // A class's method held as a value is no closure.
                each.owner !== undefined ||
                each.generator ||
                each.parameters.some((p) => p.rest) ||
                nonFieldClosures.has(each)
            )
                return undefined;
            targets.push({ kind: "closure", fn: each });
        }
        return targets;
    };
    const closedMethodCalls = new Map<
        IrExpression,
        readonly IrClosedMethodTarget[]
    >();
    for (let changed = true; changed;) {
        changed = false;
        closedMethodCalls.clear();
        for (const call of methodCalls) {
            if (call.callee.kind !== "method") continue;
            const name = call.callee.name;
            const receivers = holds(call.callee.receiver);
            const valid =
                !call.optional &&
                call.arguments.every((a) => !a.spread) &&
                receivers.length > 0 &&
                !untracked(call.callee.receiver) &&
                receivers.every(isLayout);
            const byFn = new Map<IrFunction, IrClosedMethodTarget>();
            let ok = valid;
            if (ok) {
                for (const receiver of receivers) {
                    const resolved = resolveClosedTarget(
                        receiver as IrLayout,
                        name,
                    );
                    if (!resolved) {
                        ok = false;
                        break;
                    }
                    for (const target of resolved) byFn.set(target.fn, target);
                }
            }
            if (ok && byFn.size > 0) {
                const ordered = [...byFn.values()].sort(
                    (a, b) => a.fn.id - b.fn.id,
                );
                closedMethodCalls.set(call, ordered);
            } else {
                for (const receiver of receivers)
                    if (isLayout(receiver)) {
                        const key = `${receiver.id}.${name}`;
                        if (!openMethods.has(key)) {
                            openMethods.add(key);
                            changed = true;
                        }
                    }
                const newlyLeaked: Allocation[] = [];
                for (const arg of call.arguments)
                    for (const held of holds(arg.value))
                        if (!leakedAllocations.has(held)) {
                            leakedAllocations.add(held);
                            newlyLeaked.push(held);
                            changed = true;
                        }
                if (newlyLeaked.length > 0)
                    propagateAllocations(leakedAllocations, newlyLeaked);
            }
        }
    }
    const closedMethodClosures = new Set<IrFunction>();
    const closedMethodOnly = new Set<IrFunction>();
    for (const targets of closedMethodCalls.values()) {
        for (const target of targets) {
            if (target.kind === "closure") {
                closedMethodClosures.add(target.fn);
                const owners = fieldClosureOwners.get(target.fn) ?? [];
                if (
                    owners.length > 0 &&
                    !nonFieldClosures.has(target.fn) &&
                    owners.every(
                        ({ layout, name }) =>
                            !openLayouts.has(layout) &&
                            !leakedAllocations.has(layout) &&
                            !openMethods.has(`${layout.id}.${name}`),
                    )
                )
                    closedMethodOnly.add(target.fn);
            } else {
                const ownerClass = target.fn.owner;
                if (ownerClass) {
                    const methodName = [...ownerClass.methods.entries()].find(
                        ([, m]) => m === target.fn,
                    )?.[0];
                    if (
                        methodName !== undefined &&
                        program.classes
                            .filter((cls) => extendsClass(cls, ownerClass))
                            .every(
                                (cls) =>
                                    !openLayouts.has(cls.layout) &&
                                    !leakedAllocations.has(cls.layout) &&
                                    !openMethods.has(
                                        `${cls.layout.id}.${methodName}`,
                                    ),
                            )
                    )
                        closedMethodOnly.add(target.fn);
                }
            }
        }
    }
    for (const cls of nativeClasses) {
        if (
            cls.construct &&
            !cls.construct.parameters.some((p) => p.rest) &&
            !spreadConstructedClasses.has(cls) &&
            !openLayouts.has(cls.layout) &&
            !leakedAllocations.has(cls.layout) &&
            !openMethods.has(`${cls.layout.id}.constructor`)
        )
            closedMethodOnly.add(cls.construct);
    }
    const closedOnlyOnEscaped = (fn: IrFunction): boolean =>
        closedMethodClosures.has(fn) &&
        (fieldClosureOwners.get(fn) ?? []).some(
            ({ layout }) => !isCandidate(layout) || escaped.has(find(layout)),
        );

    // Async methods only ever reached through monomorphic immediately-awaited
    // closed-set method calls settle a native `bbl::js::Promise<T>` without
    // escaping their returned struct or boxing a dynamic Promise object.
    const closedNativeAsync = new Set<IrFunction>();
    {
        const closedCallsByFn = new Map<
            IrFunction,
            (readonly [IrExpression, readonly IrClosedMethodTarget[]])[]
        >();
        for (const [call, targets] of closedMethodCalls) {
            for (const target of targets) {
                let list = closedCallsByFn.get(target.fn);
                if (!list) closedCallsByFn.set(target.fn, (list = []));
                list.push([call, targets]);
            }
        }
        for (const fn of closedMethodOnly) {
            if (
                !fn.async ||
                fn.generator ||
                nativeAsync.has(fn) ||
                directOrPrivateCalled.has(fn) ||
                returnsPromise.has(fn) ||
                (fieldClosureOwners.has(fn) && readsThis(fn))
            )
                continue;
            const calls = closedCallsByFn.get(fn);
            if (
                calls &&
                calls.length > 0 &&
                calls.every(
                    ([call, targets]) =>
                        targets.length === 1 && awaited.has(call),
                )
            )
                closedNativeAsync.add(fn);
        }
    }
    return {
        fieldsByLayoutId,
        propagateAllocations,
        leakedAllocations,
        closedMethodCalls,
        closedMethodClosures,
        closedMethodOnly,
        closedOnlyOnEscaped,
        closedNativeAsync,
    };
}
type ClosedCalls = ReturnType<typeof closeMethodCalls>;

/**
 * The functions no dynamic call invokes, though their values may be held
 * dynamically.
 */
function findDynamicCallees({
    untracked,
    holds,
    program,
    checker,
    bakedVideos,
    flow,
    directLocal,
    unfit,
    readsThis,
    closedMethodCalls,
    closedNativeAsync,
    propagateAllocations,
}: Known & ClosedCalls) {
    const { reshaped, nativeAsync, misnamed, fields, nodes } = flow;

    // Whole-program proof of functions that are NEVER invoked dynamically (only
    // called directly or through closed-set method dispatch), even when their
    // closure value is boxed in a table/namespace object inspected by
    // non-invoking operations (e.g. `Object.entries(ns).filter(...typeof v === "number")`).
    /** Operations that invoke nothing, or whose whole flow `storage-flow.ts` follows unconditionally. */
    const invokesNothing = (name: string): boolean =>
        keepsNothing(name) || name === "Object.freeze" || name === "Array.of";
    const isTrackedArrayLike = (expr: IrExpression | undefined): boolean => {
        if (!expr || untracked(expr)) return false;
        const held = holds(expr);
        return (
            held.length > 0 &&
            held.every((a) => isArraySite(a) || isEntriesArraySite(a))
        );
    };
    const isTrackedEntriesTarget = (
        expr: IrExpression | undefined,
    ): boolean => {
        if (!expr || untracked(expr)) return false;
        const held = holds(expr);
        return (
            held.length > 0 &&
            held.every(
                (a) =>
                    (isLayout(a) && !reshaped.has(a)) ||
                    isDictionarySite(a) ||
                    isArraySite(a),
            )
        );
    };
    const accessorFns = new Set<IrFunction>();
    for (const cls of program.classes) {
        for (const acc of cls.accessors.values()) {
            if (acc.get) accessorFns.add(acc.get);
            if (acc.set) accessorFns.add(acc.set);
        }
        for (const priv of cls.privates) {
            if (priv.member.kind === "accessor") {
                if (priv.member.get) accessorFns.add(priv.member.get);
                if (priv.member.set) accessorFns.add(priv.member.set);
            }
        }
    }
    const nonInvokingTracked = new Set<IrExpression>();
    const markInvTracked = (expr: IrExpression | undefined): void => {
        if (expr) nonInvokingTracked.add(expr);
    };
    const mayBeInvoked = new Set<Allocation>();
    for (const fn of program.functions) {
        for (const parameter of fn.parameters)
            markInvTracked(parameter.initializer);
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
                    case "object":
                        value.fields.forEach((fieldExpr, index) => {
                            const fieldName = value.layout.fields[index]!.name;
                            if (!IMPLICIT_CALL_FIELDS.has(fieldName))
                                markInvTracked(fieldExpr);
                        });
                        break;
                    case "object-members":
                        for (const member of value.members) {
                            if (member.kind === "accessor") {
                                if (member.get) accessorFns.add(member.get);
                                if (member.set) accessorFns.add(member.set);
                            } else if (member.kind === "field") {
                                const fieldName =
                                    value.layout.fields[member.field]!.name;
                                if (!IMPLICIT_CALL_FIELDS.has(fieldName))
                                    markInvTracked(member.value);
                            }
                        }
                        break;
                    case "array":
                        for (const element of value.elements)
                            if (!element.spread) markInvTracked(element.value);
                        break;
                    case "view":
                    case "optional-chain":
                        markInvTracked(value.value);
                        break;
                    case "conditional":
                        markInvTracked(value.test);
                        markInvTracked(value.then);
                        markInvTracked(value.otherwise);
                        break;
                    case "logical":
                        markInvTracked(value.left);
                        markInvTracked(value.right);
                        break;
                    case "binary":
                        if (
                            value.operator === "===" ||
                            value.operator === "!==" ||
                            value.operator === "==" ||
                            value.operator === "!=" ||
                            value.operator === "+" ||
                            value.operator === "instanceof" ||
                            value.operator === "in"
                        ) {
                            markInvTracked(value.left);
                            markInvTracked(value.right);
                        }
                        break;
                    case "unary":
                        if (
                            value.operator === "!" ||
                            value.operator === "typeof" ||
                            value.operator === "void"
                        )
                            markInvTracked(value.operand);
                        break;
                    case "template":
                        for (const expr of value.values) markInvTracked(expr);
                        break;
                    case "property":
                        markInvTracked(value.object);
                        break;
                    case "element":
                        markInvTracked(value.object);
                        markInvTracked(value.index);
                        break;
                    case "private":
                    case "has-private":
                        markInvTracked(value.object);
                        break;
                    case "assign":
                        if (
                            value.target.kind === "local" ||
                            value.target.kind === "static"
                        ) {
                            markInvTracked(value.value);
                        } else if (value.target.kind === "private") {
                            markInvTracked(value.target.object);
                        } else if (value.target.kind === "property") {
                            const targetHeld = holds(value.target.object);
                            if (
                                !untracked(value.target.object) &&
                                targetHeld.length > 0 &&
                                targetHeld.every(
                                    (a) => isLayout(a) && !reshaped.has(a),
                                )
                            ) {
                                markInvTracked(value.target.object);
                                if (
                                    !IMPLICIT_CALL_FIELDS.has(value.target.name)
                                )
                                    markInvTracked(value.value);
                            }
                        } else if (value.target.kind === "element") {
                            const targetHeld = holds(value.target.object);
                            if (
                                !untracked(value.target.object) &&
                                targetHeld.length > 0 &&
                                targetHeld.every(isArraySite) &&
                                representationOf(
                                    checker,
                                    value.target.index.type,
                                    bakedVideos,
                                ).kind === "number"
                            ) {
                                markInvTracked(value.target.object);
                                markInvTracked(value.target.index);
                                markInvTracked(value.value);
                            }
                        }
                        break;
                    case "update":
                        if (value.target.kind === "property")
                            markInvTracked(value.target.object);
                        else if (value.target.kind === "element") {
                            markInvTracked(value.target.object);
                            markInvTracked(value.target.index);
                        } else if (value.target.kind === "private")
                            markInvTracked(value.target.object);
                        break;
                    case "sequence":
                        for (const expr of value.expressions)
                            markInvTracked(expr);
                        break;
                    case "call": {
                        const callee = value.callee;
                        if (
                            callee.kind === "function" &&
                            !value.optional &&
                            value.arguments.every((a) => !a.spread) &&
                            (value.arguments.length <=
                                callee.function.parameters.length ||
                                callee.function.parameters.some((p) => p.rest))
                        ) {
                            markInvTracked(callee.receiver);
                            for (const arg of value.arguments)
                                markInvTracked(arg.value);
                        } else if (
                            callee.kind === "value" &&
                            directLocal(value) &&
                            !value.optional &&
                            value.arguments.every((a) => !a.spread)
                        ) {
                            markInvTracked(callee.value);
                            for (const arg of value.arguments)
                                markInvTracked(arg.value);
                        } else if (
                            callee.kind === "method" &&
                            closedMethodCalls.has(value)
                        ) {
                            markInvTracked(callee.receiver);
                            for (const arg of value.arguments)
                                markInvTracked(arg.value);
                        } else if (
                            callee.kind === "intrinsic" &&
                            !value.optional &&
                            value.arguments.every((a) => !a.spread)
                        ) {
                            if (invokesNothing(callee.name)) {
                                markInvTracked(callee.receiver);
                                for (const arg of value.arguments)
                                    markInvTracked(arg.value);
                            } else if (
                                (callee.name === "Object.entries" ||
                                    callee.name === "Object.values") &&
                                value.arguments.length === 1 &&
                                isTrackedEntriesTarget(
                                    value.arguments[0]!.value,
                                )
                            ) {
                                markInvTracked(value.arguments[0]!.value);
                            } else if (
                                CONTAINER_METHOD_FACTS.get(callee.name)
                                    ?.followed &&
                                isTrackedArrayLike(callee.receiver)
                            ) {
                                markInvTracked(callee.receiver);
                                if (callee.name !== "Array.prototype.concat") {
                                    for (const arg of value.arguments)
                                        markInvTracked(arg.value);
                                } else {
                                    for (const arg of value.arguments) {
                                        const argNonNull =
                                            checker.getNonNullableType(
                                                arg.value.type,
                                            );
                                        if (
                                            isTrackedArrayLike(arg.value) ||
                                            (!checker.isArrayType(argNonNull) &&
                                                !checker.isTupleType(
                                                    argNonNull,
                                                ))
                                        )
                                            markInvTracked(arg.value);
                                    }
                                }
                            } else if (
                                callee.name === "Array.prototype.sort" &&
                                value.arguments.length === 0 &&
                                isTrackedArrayLike(callee.receiver)
                            ) {
                                markInvTracked(callee.receiver);
                            } else if (
                                (CALLBACK_RECEIVER_INTRINSICS.has(
                                    callee.name,
                                ) ||
                                    callee.name === "Array.prototype.sort") &&
                                value.arguments.length === 1 &&
                                isTrackedArrayLike(callee.receiver)
                            ) {
                                const cbArg = value.arguments[0]!.value;
                                const cbHeld = holds(cbArg);
                                const safeCallback = (
                                    cb: Allocation,
                                ): boolean =>
                                    isFunction(cb) &&
                                    !cb.parameters.some((p) => p.rest) &&
                                    cb.parameters.length <= 2;
                                if (
                                    !untracked(cbArg) &&
                                    cbHeld.length > 0 &&
                                    cbHeld.every(safeCallback)
                                )
                                    markInvTracked(callee.receiver);
                            }
                        }
                        break;
                    }
                }
            },
            (statement) => {
                switch (statement.kind) {
                    case "declare":
                        markInvTracked(statement.initializer);
                        break;
                    case "expression":
                        markInvTracked(statement.value);
                        break;
                    case "if":
                        markInvTracked(statement.test);
                        break;
                    case "loop":
                        markInvTracked(statement.test);
                        markInvTracked(statement.update);
                        break;
                    case "for-of": {
                        const iterHeld = holds(statement.iterable);
                        if (
                            !statement.await &&
                            !untracked(statement.iterable) &&
                            iterHeld.length > 0 &&
                            iterHeld.every(
                                (a) =>
                                    isArraySite(a) ||
                                    isSetSite(a) ||
                                    isEntriesArraySite(a),
                            )
                        )
                            markInvTracked(statement.iterable);
                        break;
                    }
                    case "switch":
                        markInvTracked(statement.discriminant);
                        for (const clause of statement.cases)
                            markInvTracked(clause.test);
                        break;
                    case "return":
                        if (
                            !fn.generator &&
                            (!fn.async ||
                                nativeAsync.has(fn) ||
                                closedNativeAsync.has(fn))
                        )
                            markInvTracked(statement.value);
                        break;
                }
            },
        );
    }
    for (const { values } of misnamed)
        for (const each of values) mayBeInvoked.add(each);
    for (const layout of program.layouts) {
        if (reshaped.has(layout)) {
            mayBeInvoked.add(layout);
            continue;
        }
        for (const name of IMPLICIT_CALL_FIELDS)
            for (const held of fields.get(`${layout.id}.${name}`)?.values ?? [])
                mayBeInvoked.add(held);
    }
    for (const acc of accessorFns) mayBeInvoked.add(acc);
    const subclassesByClass = new Map<IrClass, IrClass[]>();
    for (const cls of program.classes) {
        if (!cls.base) continue;
        let subs = subclassesByClass.get(cls.base);
        if (!subs) subclassesByClass.set(cls.base, (subs = []));
        subs.push(cls);
    }
    const staticsMarked = new Set<IrClass>();
    const markClassStaticsInvoked = (root: IrClass): void => {
        const markOne = (cls: IrClass): void => {
            if (staticsMarked.has(cls)) return;
            staticsMarked.add(cls);
            for (const fieldLocal of cls.statics.values())
                for (const held of nodes.get(fieldLocal)?.values ?? [])
                    mayBeInvoked.add(held);
        };
        for (let up: IrClass | undefined = root; up; up = up.base) markOne(up);
        const down: IrClass[] = [root];
        for (let i = 0; i < down.length; ++i) {
            for (const sub of subclassesByClass.get(down[i]!) ?? []) {
                markOne(sub);
                down.push(sub);
            }
        }
    };
    for (const cls of unfit) markClassStaticsInvoked(cls);
    // A static member that reads `this` reaches its class's statics.
    const declaredClasses = classesByDeclaration(program);
    const instanceMembers = new Map<IrClass, Set<IrFunction | undefined>>();
    for (const cls of declaredClasses.values())
        instanceMembers.set(
            cls,
            new Set([
                cls.construct,
                ...cls.methods.values(),
                ...[...cls.accessors.values()].flatMap(({ get, set }) => [
                    get,
                    set,
                ]),
            ]),
        );
    for (const fn of program.functions) {
        if (fn.owner) continue;
        const owner = declaredClasses.get(fn.declaration.parent);
        if (!owner || instanceMembers.get(owner)!.has(fn)) continue;
        if (readsThis(fn)) markClassStaticsInvoked(owner);
    }
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (nonInvokingTracked.has(value)) return;
            for (const held of holds(value)) mayBeInvoked.add(held);
        });
    propagateAllocations(mayBeInvoked);
    const neverCalledDynamically = new Set<IrFunction>();
    /** How many arguments the closures a call reaches take, by those it gives: others of its `FunctionRef` may take more. */
    const taken = new Map<readonly IrArgument[], number>();
    for (const fn of program.functions) {
        if (
            !fn.owner &&
            !accessorFns.has(fn) &&
            !fn.generator &&
            !fn.parameters.some((p) => p.rest) &&
            !mayBeInvoked.has(fn)
        )
            neverCalledDynamically.add(fn);
    }
    return { neverCalledDynamically, taken };
}
type DynamicCallees = ReturnType<typeof findDynamicCallees>;

/**
 * Holds dynamically what a function called through a value takes and
 * returns.
 */
function boxDynamicCallees({
    closures,
    callbacks,
    nativeClasses,
    closureCandidates,
    closureIneligibility,
    dynamic,
    classIneligibility,
    escapeAll,
    closedMethodOnly,
    closedNativeAsync,
    neverCalledDynamically,
    program,
    flow,
    taintPlace,
    boxPlace,
}: Known & ClosedCalls & DynamicCallees) {
    const { nativeAsync, nodes, returns } = flow;

    // Places a dynamic caller writes: the parameters and results of
    // functions called through a value (closures, methods), a Map's values.
    const dynamicFunctions = new Map<IrFunction, string>();
    for (const { function: created } of closures)
        // A static method's closure no read takes (`awaitedOnly`)
        // is no value.
        if (
            !callbacks.has(created) &&
            !closureCandidates.has(created) &&
            !nativeAsync.has(created) &&
            !closedMethodOnly.has(created) &&
            !neverCalledDynamically.has(created)
        ) {
            const why = closureIneligibility(created)!;
            dynamicFunctions.set(created, why);
            dynamic.set(created, why);
        }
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
        const membersList = [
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
        for (const member of membersList)
            if (!closedMethodOnly.has(member))
                dynamicFunctions.set(member, why);
    }
    /**
     * What a function called dynamically takes and returns is dynamic;
     * `why` it is called so.
     */
    const unsealedFunctions = new Set<IrFunction>();
    const calledDynamically = (fn: IrFunction, why: string): void => {
        if (unsealedFunctions.has(fn)) return;
        unsealedFunctions.add(fn);
        const reason = `taken or returned by ${fn.name || "a function"} (${site(fn.declaration)}), called dynamically: ${why}`;
        for (const parameter of fn.parameters) {
            const place = nodes.get(parameter.local);
            taintPlace(place, reason);
            if (parameter.rest) escapeAll(place?.values ?? [], reason);
        }
        boxPlace(returns.get(fn), reason);
    };
    for (const [fn, why] of dynamicFunctions) calledDynamically(fn, why);
    // What an async function returns settles a promise value, unless
    // each call stays native (`nativeAsync`).
    for (const fn of program.functions)
        if (fn.async && !nativeAsync.has(fn) && !closedNativeAsync.has(fn))
            boxPlace(
                returns.get(fn),
                `returned by ${fn.name || "an async function"} (${site(fn.declaration)}), whose promise is held as a value`,
            );
    return {
        dynamicFunctions,
        classMembers,
        unsealedFunctions,
        calledDynamically,
    };
}
type DynamicCalls = ReturnType<typeof boxDynamicCallees>;

/**
 * The views the program makes of an ArrayBuffer or of a typed array's
 * buffer.
 */
function findBufferViews({
    checker,
    bakedVideos,
    program,
    flow,
    escape,
}: Known) {
    const { typedSites } = flow;

    // The views the program makes (`new DataView(buffer, offset, length)`,
    // `new Int32Array(buffer, offset, length)`) of an ArrayBuffer or of a
    // typed array's buffer, at number offsets: native ones reach their
    // bytes alone, so no ArrayBuffer object is asked of a native typed
    // array.
    // An ArrayBuffer, not a SharedArrayBuffer.
    // The type of a view's `buffer` names the shared one too (`ArrayBufferLike`), which no program makes.
    const arrayBuffer = (value: IrExpression): boolean =>
        unionMembers(value.type).every((member) =>
            ["ArrayBuffer", "SharedArrayBuffer"].includes(
                libraryName(member) ?? "",
            ),
        );
    // A view's offset and length: numbers.
    const numberBounds = (bounds: readonly IrArgument[]): boolean =>
        bounds.length <= 2 &&
        bounds.every(
            (argument) =>
                !argument.spread &&
                representationOf(checker, argument.value.type, bakedVideos)
                    .kind === "number",
        );
    const viewedBuffers = new Set<IrExpression>();
    // Each view native code makes of a typed array's buffer, with that
    // typed array.
    const bufferViews: [TypedSite, IrExpression][] = [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind !== "new-intrinsic") return;
            const typed = typedSites.get(value.node);
            if (!typed) return;
            const [buffer, ...rest] = value.arguments;
            const read =
                buffer && !buffer.spread ? unview(buffer.value) : undefined;
            const owner =
                read?.kind === "property" &&
                read.name === "buffer" &&
                !read.optional &&
                typedArrayClassElementCpp(
                    read.object.type.getSymbol()?.getName() ?? "",
                )
                    ? read
                    : undefined;
            if (value.name !== DATA_VIEW) {
                // A typed array viewing a typed array's buffer (the
                // views the typed-array walk below supports).
                if (
                    owner &&
                    buffer &&
                    arrayBuffer(buffer.value) &&
                    numberBounds(rest)
                ) {
                    viewedBuffers.add(owner);
                    bufferViews.push([typed, owner.object]);
                }
                return;
            }
            if (owner) viewedBuffers.add(owner);
            const supported =
                buffer !== undefined &&
                (owner !== undefined ||
                    (!buffer.spread && arrayBuffer(buffer.value))) &&
                numberBounds(rest);
            if (!supported)
                escape(
                    typed,
                    "a DataView of a source native code does not view",
                );
            else if (owner) bufferViews.push([typed, owner.object]);
        });
    return { arrayBuffer, numberBounds, viewedBuffers, bufferViews };
}
type BufferViews = ReturnType<typeof findBufferViews>;

/**
 * Boxes what operations spelled for dynamic values take, and what a place of
 * a type telling nothing holds.
 */
function boxGenericUses({
    opaque,
    eachNew,
    boxable,
    boxedFunctions,
    escapeUnboxable,
    valuePlaces,
    boxPlace,
    holds,
    taintPlace,
    isCandidate,
    escaped,
    find,
    escape,
    fieldsByLayoutId,
    genericUses,
    libraryCallbacks,
    promiseReturningCallbacks,
    frozenQueries,
    frozenTargets,
    mutatedAllocations,
    fieldPlaceTypes,
    elementPlaceTypes,
    isOpenPlace,
    flow,
}: Known & ClosedCalls & NativeUsesResult & PlaceShapes) {
    const { nodes, receivers, returns, misassigned } = flow;

    /**
     * `value` taken by an operation spelled for dynamic values, which its
     * native objects answer boxed (`EngineObject`, `boxed_function`);
     * promises and parsed JSON, one of them or a member it holds, are
     * dynamic there. A native local is boxed where the operation reads it.
     */
    const useGenerically = (value: IrExpression, why: string): void => {
        const place = nodes.get(value);
        const read = unview(value);
        boxContents(place, why);
        if (!place) return;
        if (read.kind === "local" && isNative(place)) boxedReads.set(read, why);
        else opaque.mark(place, why);
    };
    const boxedReads = new Map<IrExpression, string>();
    /** Whether a place holds natives alone, as they are. */
    const isNative = (place: FlowNode): boolean =>
        !opaque.has(place) &&
        place.values.length > 0 &&
        place.values.every(
            (each) => isCandidate(each) && !escaped.has(find(each)),
        );
    /** Whether `value` is read as a dynamic value. */
    const readBoxed = (value: IrExpression): boolean =>
        opaque.has(nodes.get(value)!) || boxedReads.has(unview(value));
    const boxHeld = (place: FlowNode | undefined, why: string): void => {
        if (!place) return;
        boxContents(place, why);
        opaque.mark(place, why);
    };
    const contentsBoxed: number[] = [];
    const contentsOf = new Set<Allocation>();
    const boxContents = (place: FlowNode | undefined, why: string): void =>
        eachNew(place, contentsBoxed, (each) => {
            if (contentsOf.has(each)) return;
            contentsOf.add(each);
            if (!boxable(each)) escape(each, why);
            else if (isFunction(each)) boxedFunctions.add(each);
            else if (isLayout(each))
                for (const slot of fieldsByLayoutId.get(each.id) ?? [])
                    escapeUnboxable(slot, why);
            else if (isElementSite(each)) escapeUnboxable(each.element, why);
        });
    // A class's method called on another object than its class's instances (a
    // literal it is copied to, `call`): its `this`, one parameter for every
    // call, takes any object.
    for (const [method, objects] of receivers) {
        const { owner } = method;
        if (
            !owner ||
            objects.values.every(
                (each) => isLayout(each) && extendsClass(each.class, owner),
            )
        )
            continue;
        const why = `the \`this\` of ${method.name} (${site(method.declaration)}), called on another object`;
        escape(owner.layout, why);
        boxHeld(objects, why);
    }
    for (const [value, why] of genericUses) useGenerically(value, why);
    for (const [value, why] of libraryCallbacks)
        boxContents(nodes.get(value), why);
    // A place whose type tells nothing (`unknown`, a type parameter), a
    // property's and a list's elements too, given a primitive, and an object
    // elsewhere: parsed JSON alone holds both.
    for (const place of new Set([
        ...valuePlaces,
        ...fieldPlaceTypes.keys(),
        ...elementPlaceTypes.keys(),
    ]))
        if (
            place.primitive &&
            isOpenPlace(place) &&
            !place.values.every(isJsonSite)
        )
            boxHeld(place, "a type telling nothing, given a primitive too");
    for (const cb of promiseReturningCallbacks)
        boxPlace(returns.get(cb), "returned from a Promise callback");
    // A write that may reach an object once it is frozen throws: a literal
    // written by name alone, boxed, knows whether it is (`IrNativeStruct.frozen`);
    // another stays dynamic, as native code writes a field as it is.
    const askedFrozen = new Set(frozenQueries.flatMap(holds));
    const frozenLayouts = new Set<IrLayout>();
    for (const frozenExpr of frozenTargets)
        for (const held of holds(frozenExpr)) {
            const writes = (mutatedAllocations.get(held) ?? []).filter(
                ({ node }) => !writtenBeforeFrozen(held, node, frozenExpr.node),
            );
            if (
                writes.length > 0 &&
                !(
                    isLayout(held) &&
                    held.kind === "literal" &&
                    [frozenExpr, ...writes.map(({ on }) => on)].every(
                        (each) => readBoxed(each) === (each !== frozenExpr),
                    )
                )
            )
                escape(held, `frozen and mutated at ${site(frozenExpr.node)}`);
            else if (askedFrozen.has(held))
                escape(
                    held,
                    `frozen at ${site(frozenExpr.node)}, and asked whether it is`,
                );
            else if (writes.length > 0) frozenLayouts.add(held as IrLayout);
        }
    for (const [slot, why] of misassigned) taintPlace(slot, why);
    for (const place of flow.givenProperties)
        boxPlace(place, "a property given to a library object");
    return {
        useGenerically,
        boxedReads,
        isNative,
        readBoxed,
        boxHeld,
        frozenLayouts,
    };
}
type GenericUses = ReturnType<typeof boxGenericUses>;

/**
 * The values stored into each place, and the places given one the analysis
 * does not follow.
 */
function recordStores({
    typedClassHeld,
    untracked,
    isTypedClass,
    holds,
    readsData,
    valuePlaces,
    variantPlaces,
    untrackedPlaces,
    taintPlace,
    boxPlace,
    assignCopies,
    notTuples,
    isCandidate,
    checker,
    bakedVideos,
    flow,
    program,
    explicitFields,
    arrayElementPlaces,
    directLocal,
}: Known & NativeUsesResult & LiteralKeys & MixedPlaces) {
    const {
        nodes,
        fieldsOf,
        field,
        spreads,
        fields,
        keyedFields,
        sites,
        mapSites,
        dictionarySites,
        tested,
        returns,
    } = flow;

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
    /** The absent values a store of `value` may give: none one asserts present (`x!`) or replaces (`x ?? y`). */
    const absencesOf = (value: IrExpression): Absent[] => {
        switch (value.kind) {
            case "view":
                return absentOf(value.type) === "none"
                    ? []
                    : absencesOf(value.value);
            case "conditional":
                return [
                    ...absencesOf(value.then),
                    ...absencesOf(value.otherwise),
                ];
            case "logical":
                return [
                    ...(value.operator === "&&" ? absencesOf(value.left) : []),
                    ...absencesOf(value.right),
                ];
            default:
                return [absentAt(nodes.get(value), value.type)];
        }
    };
    const unboxedTyped = (place: FlowNode, value: IrExpression): boolean => {
        const element = typedClassHeld(place);
        return (
            element !== undefined &&
            parts(value).every(
                (part) =>
                    !untracked(part) ||
                    (!part.type.isUnion() && isTypedClass(part.type, element)),
            )
        );
    };
    // The length of each array literal of no spread (`tupleOf`).
    const tupleLengths = new Map<ArraySite, number>();
    // Those whose last element may be null or undefined.
    const absentLast = new Set<ArraySite>();
    // Every value stored into each place, for its native kind.
    const placeStores = new Map<FlowNode, IrExpression[]>();
    // The fields a spread copies into a literal's field slot, and
    // whether a member of the literal sets the field too.
    const spreadCopies = new Map<FlowNode, SpreadCopy[]>();
    const isDocument = (value: IrExpression): boolean =>
        holds(value).length > 0 && holds(value).every(isJsonSite);
    for (const [target, sources] of assignCopies)
        for (const held of holds(target)) {
            if (!isLayout(held) || !isCandidate(held)) continue;
            for (const source of sources) {
                const sourceFieldNames = new Set(
                    holds(source).filter(isLayout).flatMap(fieldsOf),
                );
                const targetFieldNames = new Set(fieldsOf(held));
                for (const name of sourceFieldNames) {
                    if (!targetFieldNames.has(name)) continue;
                    memo(
                        spreadCopies,
                        field(held, name),
                        (): SpreadCopy[] => [],
                    ).push({ object: source, name, set: false });
                }
            }
        }
    for (const [literal, branches, member] of spreads)
        for (const branch of branches)
            for (const name of new Set([
                ...fieldsOf(literal.layout),
                ...holds(branch).filter(isLayout).flatMap(fieldsOf),
            ]))
                if (
                    !leavesOut(member, name) &&
                    (!isDocument(branch) ||
                        documentNames(checker, branch.type, name))
                )
                    memo(
                        spreadCopies,
                        field(literal.layout, name),
                        (): SpreadCopy[] => [],
                    ).push({
                        object: branch,
                        name,
                        set: explicitFields.get(literal)!.has(name),
                    });
    const isPrimitiveStore = (value: IrExpression): boolean =>
        parts(value).every(
            (part) =>
                !untracked(part) ||
                isPrimitiveRep(
                    representationOf(checker, part.type, bakedVideos),
                ),
        );
    const isLeafRep = (rep: IrRepresentation): boolean =>
        isPrimitiveRep(rep) ||
        rep.kind === "handle" ||
        (rep.kind === "optional" && isLeafRep(rep.value));
    const isEngineStore = (value: IrExpression): boolean =>
        parts(value).every(
            (part) =>
                !untracked(part) ||
                isHosted(nodes.get(part)) ||
                isLeafRep(representationOf(checker, part.type, bakedVideos)),
        );
    /** What `place` holds where `value`, which it is given, may be one the analysis does not follow. */
    const given = (place: FlowNode, value: IrExpression): void => {
        if (readsData(place)) return;
        if (untracked(value) && !unboxedTyped(place, value)) {
            const primitive = isPrimitiveStore(value);
            if (
                primitive &&
                (valuePlaces.has(place) || arrayElementPlaces.has(place)) &&
                place.values.length > 0
            ) {
                variantPlaces.add(place);
                return;
            }
            untrackedPlaces.add(place);
            const why = `stored with a value the analysis does not follow at ${site(value.node)}`;
            // A primitive or an engine object gives none of the program's.
            if (!primitive && !isEngineStore(value)) taintPlace(place, why);
            else if (place.values.length > 0) boxPlace(place, why);
        }
    };
    const stored = (
        place: FlowNode | undefined,
        value: IrExpression | undefined,
    ): void => {
        if (!place || !value) return;
        const known = placeStores.get(place);
        if (known) known.push(value);
        else placeStores.set(place, [value]);
        given(place, value);
    };
    for (const [slot, { stores }] of flow.storedUnfollowed)
        for (const value of stores) stored(slot, value);
    /**
     * Whether an array is no array of what is stored under a key of `on`,
     * which its type calls no array (`record[key] = 0` over every object of a
     * tree): the store by name checks the value it is given.
     */
    const declines = (
        array: ArraySite,
        on: IrExpression,
        store: IrExpression & { readonly kind: "assign" },
    ): boolean => {
        const element = arraySiteElementType(checker, array);
        return (
            element !== undefined &&
            !arrayElementType(checker, on.type) &&
            !checker.isTypeAssignableTo(store.value.type, element)
        );
    };
    /** Stores a call's arguments into the parameters of `fn`: those a rest parameter takes into its array. */
    const passed = (fn: IrFunction, args: readonly IrArgument[]): void =>
        fn.parameters.forEach((parameter, index) => {
            const place = nodes.get(parameter.local);
            if (!parameter.rest) stored(place, args[index]?.value);
            else
                for (const made of place?.values ?? [])
                    if (isArraySite(made))
                        for (const argument of args.slice(index))
                            stored(made.element, argument.value);
        });
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
                    case "conditional":
                    case "logical": {
                        const place = nodes.get(value);
                        if (place && place.values.length > 0)
                            given(place, value);
                        return;
                    }
                    case "assign": {
                        if (!storesValue(value) || value.overwritten) return;
                        const target = value.target;
                        if (target.kind === "local" || target.kind === "static")
                            stored(nodes.get(target.local), value.value);
                        else if (target.kind === "property") {
                            for (const held of holds(target.object))
                                if (isLayout(held))
                                    stored(
                                        fields.get(`${held.id}.${target.name}`),
                                        value.value,
                                    );
                                else if (isDictionarySite(held))
                                    stored(held.element, value.value);
                        } else if (target.kind === "element")
                            for (const held of holds(target.object))
                                if (isDictionarySite(held))
                                    stored(held.element, value.value);
                                else if (isArraySite(held)) {
                                    if (declines(held, target.object, value))
                                        continue;
                                    stored(held.element, value.value);
                                    const index = constantIndex(target.index);
                                    if (index !== undefined)
                                        stored(
                                            held.slots?.get(index),
                                            value.value,
                                        );
                                } else if (isLayout(held))
                                    for (const name of keyedFields(
                                        target.index,
                                        held,
                                    ) ?? [])
                                        stored(
                                            fields.get(`${held.id}.${name}`),
                                            value.value,
                                        );
                        return;
                    }
                    case "new":
                        if (value.class.construct)
                            passed(value.class.construct, value.arguments);
                        return;
                    case "call": {
                        if (
                            value.callee.kind === "function" ||
                            directLocal(value)
                        )
                            passed(
                                value.callee.kind === "function"
                                    ? value.callee.function
                                    : calledFunction(
                                          (
                                              value.callee as IrCallee & {
                                                  kind: "value";
                                              }
                                          ).value,
                                      )!,
                                value.arguments,
                            );
                        else if (value.callee.kind === "value")
                            for (const held of holds(value.callee.value))
                                if (isFunction(held))
                                    passed(held, value.arguments);
                        const map = mapMethodCall(value);
                        if (map?.name === "set")
                            for (const held of holds(map.receiver))
                                if (isMapSite(held)) {
                                    if (!value.arguments[0]?.spread)
                                        stored(
                                            held.keys?.element,
                                            value.arguments[0]?.value,
                                        );
                                    stored(
                                        held.element,
                                        value.arguments[1]?.value,
                                    );
                                }
                        if (value.callee.kind === "method") {
                            const name = value.callee.name;
                            for (const held of holds(value.callee.receiver))
                                if (isLayout(held)) {
                                    const method = classMethod(
                                        held.class,
                                        name,
                                    );
                                    if (method) passed(method, value.arguments);
                                    else
                                        for (const calleeFn of fields.get(
                                            `${held.id}.${name}`,
                                        )?.values ?? [])
                                            if (isFunction(calleeFn))
                                                passed(
                                                    calleeFn,
                                                    value.arguments,
                                                );
                                }
                        } else if (value.callee.kind === "super-method") {
                            const method = classMethod(
                                value.callee.class,
                                value.callee.name,
                            );
                            if (method) passed(method, value.arguments);
                        } else if (
                            value.callee.kind === "intrinsic" &&
                            value.callee.receiver
                        ) {
                            // The elements an array method stores.
                            const given =
                                value.callee.name === "Array.prototype.push" ||
                                value.callee.name === "Array.prototype.unshift"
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
                                else if (
                                    isSetSite(held) &&
                                    value.callee.name === "Set.prototype.add" &&
                                    value.arguments[0] &&
                                    !value.arguments[0].spread
                                )
                                    stored(
                                        held.element,
                                        value.arguments[0].value,
                                    );
                            if (
                                value.callee.name === "Array.prototype.concat"
                            ) {
                                const concatSite = sites.get(value.node);
                                if (concatSite)
                                    for (const argument of value.arguments) {
                                        if (argument.spread) continue;
                                        const argNonNull =
                                            checker.getNonNullableType(
                                                argument.value.type,
                                            );
                                        if (
                                            !checker.isArrayType(argNonNull) &&
                                            !checker.isTupleType(argNonNull)
                                        )
                                            stored(
                                                concatSite.element,
                                                argument.value,
                                            );
                                    }
                            }
                        }
                        return;
                    }
                    case "new-intrinsic":
                        if (
                            value.name === "Map" &&
                            value.arguments.length === 1 &&
                            !value.arguments[0]!.spread
                        ) {
                            const map = mapSites.get(value.node);
                            const pairs = mapEntryPairs(
                                value.arguments[0]!.value,
                            );
                            if (map && !map.weak && pairs)
                                for (const [keyExpr, valExpr] of pairs) {
                                    stored(map.keys?.element, keyExpr);
                                    stored(map.element, valExpr);
                                }
                        }
                        return;
                    // A literal's field is a place even where no flow
                    // reads it.
                    case "object": {
                        const dict = dictionarySites.get(value.node);
                        if (dict) {
                            value.fields.forEach((fieldExpr) =>
                                stored(dict.element, fieldExpr),
                            );
                            return;
                        }
                        value.layout.fields.forEach((each, index) =>
                            stored(
                                field(value.layout, each.name),
                                value.fields[index],
                            ),
                        );
                        return;
                    }
                    // A spread's fields are copies of its object's.
                    case "object-members":
                        for (const member of value.members)
                            if (member.kind === "field")
                                stored(
                                    field(
                                        value.layout,
                                        value.layout.fields[member.field]!.name,
                                    ),
                                    member.value,
                                );
                        return;
                    case "array": {
                        const arrayNode = sites.get(value.node);
                        // A spread's elements are its array's group's.
                        const hasSpread = value.elements.some(
                            (each) => each.spread,
                        );
                        value.elements.forEach((element, index) => {
                            if (!element.spread) {
                                stored(arrayNode?.element, element.value);
                                if (!hasSpread)
                                    stored(
                                        arrayNode?.slots?.get(index),
                                        element.value,
                                    );
                            }
                        });
                        // A tuple's elements, by index.
                        if (arrayNode)
                            if (hasSpread) notTuples.add(arrayNode);
                            else {
                                tupleLengths.set(
                                    arrayNode,
                                    value.elements.length,
                                );
                                const last = value.elements.at(-1);
                                if (
                                    last &&
                                    absentOf(last.value.type) !== "none"
                                )
                                    absentLast.add(arrayNode);
                            }
                        return;
                    }
                }
            },
            (statement) => {
                if (statement.kind === "declare")
                    stored(nodes.get(statement.local), statement.initializer);
                else if (statement.kind === "return" && !tested.has(fn))
                    stored(returns.get(fn), statement.value);
            },
        );
    for (const fn of program.functions)
        for (const parameter of fn.parameters)
            if (parameter.initializer)
                stored(nodes.get(parameter.local), parameter.initializer);
    return {
        parts,
        absencesOf,
        unboxedTyped,
        tupleLengths,
        absentLast,
        placeStores,
        spreadCopies,
        isEngineStore,
    };
}
type PlaceStores = ReturnType<typeof recordStores>;

/**
 * The members of each group, final once no place unites others, and what
 * they reach.
 */
function indexGroups({
    program,
    flow,
    closureCandidates,
    isCandidate,
    find,
    fieldNames,
    escaped,
    placeStores,
    spreadCopies,
    globals,
    opaque,
    holds,
    elementSpreads,
}: Known & PlaceStores & ProgramCalls & ElementCopies) {
    const {
        sites,
        mapSites,
        setSites,
        dictionarySites,
        typedSites,
        jsonSites,
        promiseSites,
        fields,
        nodes,
    } = flow;
    // An escaped allocation's fields and elements are written by dynamic
    // code: what they hold escapes too, to a fixed point.
    const all = [
        ...program.layouts,
        ...sites.values(),
        ...mapSites.values(),
        ...setSites.values(),
        ...dictionarySites.values(),
        ...typedSites.values(),
        ...jsonSites.values(),
        ...promiseSites.values(),
        ...closureCandidates,
    ].filter(isCandidate);
    // The groups are final here: each root's members, indexed once.
    let memberLists: Map<Native, Native[]> | undefined;
    const members = (root: Native): Native[] => {
        if (!memberLists) {
            memberLists = new Map();
            for (const native of all) {
                const group = find(native);
                let list = memberLists.get(group);
                if (!list) memberLists.set(group, (list = []));
                list.push(native);
            }
        }
        return memberLists.get(root) ?? [];
    };
    const slotsByRoot = new Map<Native, Map<string, readonly FlowNode[]>>();
    /** The slots the plain objects of a group hold field `name` in. */
    const slotsNamed = (root: Native, name: string): readonly FlowNode[] =>
        memo(
            memo(
                slotsByRoot,
                root,
                () => new Map<string, readonly FlowNode[]>(),
            ),
            name,
            () =>
                members(root)
                    .filter(isLayout)
                    .flatMap(
                        (layout) => fields.get(`${layout.id}.${name}`) ?? [],
                    ),
        );
    const storedByRoot = new Map<
        Native,
        readonly (readonly [string, readonly Allocation[]])[]
    >();
    /** The fields something stores of the plain objects of a group, each with the values they hold there. */
    const storedFields = (root: Native) =>
        memo(storedByRoot, root, () => {
            const layouts = members(root).filter(isLayout);
            return fieldNames(layouts).flatMap((name) => {
                const slots = slotsNamed(root, name);
                return slots.some(
                    (slot) => placeStores.has(slot) || spreadCopies.has(slot),
                )
                    ? [
                          [
                              name,
                              [
                                  ...new Set(
                                      slots.flatMap((slot) => slot.values),
                                  ),
                              ],
                          ] as const,
                      ]
                    : [];
            });
        });
    // A closure's type is its cells', an array's or a map's its
    // elements': one whose type contains itself has none, and is dynamic.
    // Globals are no cells, and a dynamic one holds a function boxed.
    const contents = (native: Native): readonly Allocation[] =>
        isFunction(native)
            ? native.captures
                  .filter(
                      (local) =>
                          !globals.has(local) && !opaque.has(nodes.get(local)!),
                  )
                  .flatMap((local) => holds(local))
            : isArraySite(native) ||
                isMapSite(native) ||
                isDictionarySite(native) ||
                isSetSite(native) ||
                isPromiseSite(native)
              ? isMapSite(native) && native.keys
                  ? [...native.element.values, native.keys]
                  : native.element.values
              : [];
    // Every member of a group has the same successors: the union of
    // all its members' contents. Expand each group only once.
    const reachesGroup = (
        root: Native,
        start: readonly Allocation[],
        skipEscaped: boolean,
    ): boolean => {
        const groups = new Set<Native>();
        const enqueue = (value: Allocation): void => {
            if (skipEscaped && !isCandidate(value)) return;
            const group = find(value);
            if (!skipEscaped || !escaped.has(group)) groups.add(group);
        };
        for (const value of start) enqueue(value);
        for (const group of groups) {
            if (group === root) return true;
            for (const member of members(group))
                for (const value of contents(member)) enqueue(value);
        }
        return false;
    };
    const reachesItself = (start: Native): boolean =>
        reachesGroup(find(start), members(find(start)).flatMap(contents), true);
    // What is spread into each array group (`elementSpreads`), indexed once.
    let spreadLists: Map<Native, (typeof elementSpreads)[number][]> | undefined;
    const spreadsInto = (
        root: Native,
    ): readonly (typeof elementSpreads)[number][] => {
        if (!spreadLists) {
            spreadLists = new Map();
            for (const spread of elementSpreads) {
                const group = find(spread.target);
                let list = spreadLists.get(group);
                if (!list) spreadLists.set(group, (list = []));
                list.push(spread);
            }
        }
        return spreadLists.get(root) ?? [];
    };
    return {
        all,
        members,
        slotsNamed,
        storedFields,
        reachesGroup,
        reachesItself,
        spreadsInto,
    };
}
type GroupMembers = ReturnType<typeof indexGroups>;

/** The one native kind of a container's elements, or the tuple they are. */
function createElementKinds({
    checker,
    bakedVideos,
    representation,
    engineObjects,
    flow,
    holds,
    opaque,
    holdsBoxes,
    readsData,
    find,
    escaped,
    isCandidate,
    nativeKind,
    placeStores,
    absencesOf,
    parts,
    tupleLengths,
    absentLast,
    members,
    spreadsInto,
    notTuples,
    measured,
}: Known & PlaceStores & GroupMembers & NativeUsesResult) {
    const { nodes } = flow;
    /** What a spread of `value` gives, as its type says. */
    const spreadElementType = (value: IrExpression): ts.Type | undefined =>
        arrayElementType(checker, value.type) ??
        collectionPartType(checker, value.type, "members");
    /** The primitive elements a spread of a value held dynamically gives, each checked to be its type's; undefined for others. */
    const spreadPrimitive = (
        value: IrExpression,
    ): NativeElement | undefined => {
        const type = spreadElementType(value);
        const element = type && representationOf(checker, type, bakedVideos);
        if (element?.kind === "optional") {
            const kind = primitiveKindOf(element.value);
            return kind && primitiveElement([kind], element.absent);
        }
        return element && isPrimitiveRep(element)
            ? { kind: "held", representation: element }
            : undefined;
    };
    /** The absent values a spread of `value` gives where its type names nothing else. */
    const absentOnly = (value: IrExpression): Absent | undefined => {
        const type = spreadElementType(value);
        return type && presentMembers(type).length === 0
            ? absentOf(type)
            : undefined;
    };
    /**
     * An element of primitive kinds, one at least, that may be absent: one kind is an
     * optional, undefined where it is empty, and a variant tells several
     * kinds, or null, apart.
     */
    const primitiveElement = (
        kinds: readonly PrimitiveKind[],
        absent: Absent,
    ): NativeElement => {
        const members = [...kinds].sort().map((kind) => ({ kind }));
        if (members.length > 1 || absent === "null" || absent === "both")
            return {
                kind: "held",
                representation: { kind: "variant", members, absent },
            };
        const value = { kind: "held", representation: members[0]! } as const;
        return absent === "none" ? value : { kind: "optional", absent, value };
    };
    // The native arrays operations spelled generically make, each a new
    // dynamic array nothing else holds, whose elements it is made of.
    const converted = new Map<ArraySite, IrExpression>();
    /** Whether an operation spelled generically makes `made` as its own result, and native code may hold what it gives. */
    const convertible = (made: ArraySite, call: IrExpression): boolean =>
        holds(call).includes(made) && tupleOf(find(made)) === undefined;
    /**
     * The kind of a value given to a collection: one held dynamically, a
     * document's, one of several kinds, or one that may be absent where its
     * type says it is there, is checked to be its type's.
     */
    const givenKind = (value: IrExpression): IrRepresentation => {
        const held = representation(value);
        return held.kind === "dynamic" ||
            held.kind === "json" ||
            held.kind === "optional" ||
            held.kind === "variant" ||
            (held.kind === "handle" && held.absent !== "none")
            ? representationOf(checker, value.type, bakedVideos)
            : held;
    };
    const absencesByPlace = new Map<FlowNode, ReadonlySet<Absent>>();
    /** The absent values the stores into `place` may give. */
    const storedAbsences = (place: FlowNode): ReadonlySet<Absent> =>
        memo(
            absencesByPlace,
            place,
            () => new Set((placeStores.get(place) ?? []).flatMap(absencesOf)),
        );
    /** What a container's type says it holds. */
    const declaredElement = (each: ElementSite): ts.Type | undefined =>
        isDictionarySite(each)
            ? dictionaryValueType(checker, each)
            : isSetSite(each) || isMapSite(each)
              ? collectionPartType(
                    checker,
                    ownTypeAt(checker, each.node),
                    isMapSite(each) ? "values" : each.keys ? "keys" : "members",
                )
              : arraySiteElementType(checker, each);
    /**
     * The absent values an array is made with, which its type names: the
     * holes of `new Array(n)`, what a call fills it with (`map(() => null)`).
     */
    const madeAbsent = (each: ElementSite): Absent => {
        if (!isArraySite(each)) return "none";
        const type = madeOfHoles(each) && arraySiteType(checker, each);
        if (type) {
            const element = arrayElementType(checker, type);
            return element ? absentAt(each.element, element) : "none";
        }
        const element =
            ts.isCallExpression(each.node) &&
            arraySiteElementType(checker, each);
        return element ? absentOf(element) : "none";
    };
    const givenByRoot = new Map<
        ElementSite,
        {
            readonly sites: readonly ElementSite[];
            readonly held: readonly Allocation[];
            readonly stores: readonly IrExpression[];
            /** Each value a store may give. */
            readonly parts: readonly IrExpression[];
        }
    >();
    /** The containers of a group that say what its elements are, and what those are given. */
    const elementsGiven = (root: ElementSite) =>
        memo(givenByRoot, root, () => {
            const every = members(root).filter(isElementSite);
            // An empty literal nothing is stored in, whose type names no
            // element, holds what the others do.
            const typed = every.filter(
                (each) =>
                    !isArraySite(each) ||
                    each.element.values.length > 0 ||
                    each.element.primitive ||
                    (placeStores.get(each.element)?.length ?? 0) > 0 ||
                    ((arraySiteElementType(checker, each)?.flags ?? 0) &
                        ts.TypeFlags.Never) ===
                        0,
            );
            const sites = typed.length > 0 ? typed : every;
            const stores = sites.flatMap(
                (each) => placeStores.get(each.element) ?? [],
            );
            return {
                sites,
                held: sites.flatMap((each) => each.element.values),
                stores,
                parts: stores.flatMap(parts),
            };
        });
    /** Why a container's elements are of no one native kind, as last found. */
    const noElementKind = new Map<ElementSite, () => string>();
    const elementKinds = new Map<ElementSite, NativeElement | null>();
    /** What `elementKind` reads of the analysis, which only grows, when `elementKinds` were found. */
    let elementKindsOf = -1;
    /** `kindOfElements`, once for each group until what it reads changes. */
    const elementKind = (root: ElementSite): NativeElement | undefined => {
        const size = escaped.size + opaque.all.size + converted.size;
        if (size !== elementKindsOf) elementKinds.clear();
        elementKindsOf = size;
        return (
            memo(elementKinds, root, () => kindOfElements(root) ?? null) ??
            undefined
        );
    };
    // An element container's elements are all one primitive (or handle for sets),
    // or all one native group, which its element type names too.
    const kindOfElements = (
        root: ElementSite,
        visiting = new Set<ElementSite>(),
    ): NativeElement | undefined => {
        if (visiting.has(root)) return undefined;
        visiting.add(root);
        const none = (why: string, at?: IrExpression): undefined => {
            noElementKind.set(root, () =>
                at
                    ? `${why}, ${checker.typeToString(at.type)} at ${site(at.node)}`
                    : why,
            );
            return undefined;
        };
        const {
            sites: sitesOf,
            held,
            stores,
            parts: storedParts,
        } = elementsGiven(root);
        const boxed = sitesOf.find((each) => holdsBoxes(each.element));
        if (boxed)
            return none(`boxed elements, ${opaque.all.get(boxed.element)!}`);
        const spreadElems: NativeElement[] = [];
        const absences = new Set<Absent>(
            sitesOf.flatMap((each) => [
                madeAbsent(each),
                ...storedAbsences(each.element),
            ]),
        );
        for (const each of sitesOf) {
            const call = isArraySite(each) && converted.get(each);
            if (!call) continue;
            const type = arrayElementType(checker, call.type);
            const given = spreadPrimitive(call);
            if (given) spreadElems.push(given);
            else if (
                !type ||
                absentOf(type) !== "none" ||
                each.element.unknown ||
                each.element.primitive ||
                each.element.values.length === 0
            )
                return none("made generically of other values", call);
        }
        // Those of one read as a type says are what it says, checked when
        // read, as are those of one a library call fills (`Object.keys(x)`).
        for (const each of sitesOf) {
            const filled =
                ts.isCallExpression(each.node) &&
                each.element.values.length === 0 &&
                !placeStores.get(each.element)?.length &&
                !(isArraySite(each) && converted.has(each));
            const element = isArraySite(each)
                ? (each.parsed || filled) && arraySiteElementType(checker, each)
                : isDictionarySite(each) &&
                  each.type &&
                  dictionaryValueType(checker, each);
            const read =
                element && representationOf(checker, element, bakedVideos);
            if (read && isPrimitiveRep(read))
                spreadElems.push({ kind: "held", representation: read });
        }
        for (const { source, value } of spreadsInto(root)) {
            const from = source && find(source);
            // Its own elements, or a cycle's, add no kind.
            if (from && visiting.has(from as ElementSite)) continue;
            // One of absent values only (`map(() => undefined)`) adds those.
            const nothing = absentOnly(value);
            if (nothing) {
                absences.add(nothing);
                continue;
            }
            const native = from && !escaped.has(from) && isElementSite(from);
            const given = native
                ? kindOfElements(from, visiting)
                : spreadPrimitive(value);
            if (given) spreadElems.push(given);
            // The objects a dynamic container the analysis follows gives are
            // the element place's.
            else if (native || !source || held.length === 0)
                return none(
                    native
                        ? "a spread of one of none"
                        : "a spread of a dynamic value",
                    value,
                );
        }
        const objects =
            held.length > 0 || spreadElems.some((each) => each.kind !== "held");
        if (objects || isArraySite(root)) {
            const groupSet = new Set<Allocation>();
            const primKinds = new Set<PrimitiveKind>();
            let unspelled: [string, IrExpression?] | undefined;
            /** Adds the kinds of a value of primitives only; false for another. */
            const holdPrimitives = (given: IrRepresentation): boolean => {
                if (!isPrimitiveRep(given)) return false;
                for (const each of given.kind === "optional"
                    ? [given.value]
                    : given.kind === "variant"
                      ? given.members
                      : [given])
                    primKinds.add(primitiveKindOf(each)!);
                return true;
            };
            /** As `holdPrimitives`, with the absent values it names. */
            const holdElement = (given: IrRepresentation): boolean => {
                if (given.kind === "optional" || given.kind === "variant")
                    absences.add(given.absent);
                return holdPrimitives(given);
            };
            for (const each of held) {
                if (!isCandidate(each)) {
                    unspelled = [describeAllocation(each)];
                    break;
                }
                groupSet.add(find(each));
            }
            for (const each of spreadElems) {
                if (each.kind === "optional") absences.add(each.absent);
                const value = each.kind === "optional" ? each.value : each;
                if (value.kind === "group") groupSet.add(value.group);
                else if (value.kind !== "held")
                    unspelled = ["a spread of several kinds"];
                else if (!holdElement(value.representation))
                    unspelled = ["a spread of objects"];
            }
            if (spreadElems.length === 0) {
                // Primitives an operation gives one of them, which no store says.
                if (
                    objects &&
                    sitesOf.some(
                        ({ element }) =>
                            (element.primitive ||
                                element.demand?.length === 0) &&
                            element.values.length === 0 &&
                            !placeStores.get(element)?.length,
                    )
                )
                    return none("primitives no store names");
                // Never stored, those of an array are what its type names.
                if (!objects && stores.length === 0)
                    for (const each of sitesOf) {
                        const element = declaredElement(each);
                        if (
                            !element ||
                            !holdElement(
                                representationOf(checker, element, bakedVideos),
                            )
                        )
                            unspelled = ["never stored"];
                    }
            }
            for (const part of storedParts) {
                if (objects && holds(part).length > 0) {
                    // Held dynamically, it may be any value its type
                    // does not name.
                    if (
                        opaque.has(nodes.get(part)!) &&
                        (part.type.flags &
                            (ts.TypeFlags.Any |
                                ts.TypeFlags.Unknown |
                                ts.TypeFlags.InstantiableNonPrimitive)) !==
                            0
                    )
                        unspelled = ["a value held dynamically", part];
                    for (const kind of primitiveUnionMembers(
                        checker,
                        part.type,
                    ))
                        primKinds.add(kind);
                    continue;
                }
                if (isNullishConstant(unview(part))) continue;
                const given = representation(part);
                if (
                    !holdPrimitives(
                        primitiveKindOf(given)
                            ? given
                            : representationOf(checker, part.type, bakedVideos),
                    ) &&
                    // Plain data is read as one of the objects.
                    !(
                        objects &&
                        isDataType(checker, part.type) &&
                        sitesOf.every(
                            ({ element }) =>
                                element.values.length === 0 ||
                                readsData(element),
                        )
                    )
                )
                    unspelled = ["a value beside objects", part];
            }
            if (unspelled && objects) return none(...unspelled);
            absences.delete("none");
            const [only = "none"] = absences;
            const absent = absences.size > 1 ? "both" : only;
            if (
                !unspelled &&
                groupSet.size === 0 &&
                primKinds.size > 0 &&
                // One kind in an array may be absent, and several beside others.
                (absent === "none" ||
                    (primKinds.size === 1 ? isArraySite(root) : objects))
            )
                return primitiveElement([...primKinds], absent);
            if (objects) {
                if (groupSet.size === 1 && primKinds.size === 0) {
                    const [group] = groupSet;
                    const value = { kind: "group", group: group! } as const;
                    if (absent === "none") return value;
                    return isSetSite(root)
                        ? none("one kind or absence")
                        : { kind: "optional", absent, value };
                }
                if (!isArraySite(root)) return none("several kinds");
                const groupsList = [...groupSet];
                if (groupsList.some(isJsonSite))
                    return none(
                        `parsed JSON beside ${[...primKinds, ...groupsList.filter((each) => !isJsonSite(each)).map(describeAllocation)].join(" and ")}`,
                    );
                if (groupsList.filter(isFunction).length > 1)
                    return none("several closures beside others");
                // Ensure all native groups in the variant have distinct native kinds.
                const seenKinds = new Set<string>();
                for (const g of groupsList) {
                    const nk = nativeKind(g);
                    if (seenKinds.has(nk))
                        return none("two groups of one kind");
                    seenKinds.add(nk);
                }
                const variantMembers: (
                    | {
                          readonly kind: "held";
                          readonly representation: IrRepresentation;
                      }
                    | { readonly kind: "group"; readonly group: Allocation }
                )[] = [
                    ...[...primKinds].sort().map((k) => ({
                        kind: "held" as const,
                        representation: { kind: k },
                    })),
                    ...groupsList.map((group) => ({
                        kind: "group" as const,
                        group,
                    })),
                ];
                if (variantMembers.length < 2) return none("one kind alone");
                return {
                    kind: "variant",
                    members: variantMembers,
                    absent,
                };
            }
        }
        // The one primitive or handle kind every store gives, or, never stored,
        // the one its type names.
        const helds = new Map<string, IrRepresentation>();
        const key = (heldRep: IrRepresentation): string => {
            const found =
                heldRep.kind === "number" ||
                heldRep.kind === "string" ||
                heldRep.kind === "boolean"
                    ? heldRep.kind
                    : heldRep.kind === "variant" &&
                        heldRep.members.every(
                            (m) =>
                                m.kind === "number" ||
                                m.kind === "string" ||
                                m.kind === "boolean",
                        )
                      ? `variant:${heldRep.absent}:${heldRep.members.map((m) => m.kind).join("|")}`
                      : (isSetSite(root) || isArraySite(root)) &&
                          engineObjects &&
                          heldRep.kind === "handle" &&
                          heldRep.absent === "none" &&
                          NATIVE_HANDLE_ARRAY_KINDS.has(heldRep.handle)
                        ? `handle:${heldRep.handle}`
                        : undefined;
            if (found !== undefined) helds.set(found, heldRep);
            return found ?? "dynamic";
        };
        // A store no native kind holds.
        let odd: IrExpression | undefined;
        const kinds = new Set(
            stores.length > 0 || spreadElems.length > 0
                ? stores.map((each) => {
                      const inferred = givenKind(each);
                      if (
                          representation(each).kind === "dynamic" &&
                          inferred.kind === "handle" &&
                          inferred.handle === "render-target"
                      ) {
                          odd = each;
                          return "dynamic";
                      }
                      const found = key(inferred);
                      if (found === "dynamic") odd = each;
                      return found;
                  })
                : sitesOf.map((each) => {
                      const element = declaredElement(each);
                      return element
                          ? key(representationOf(checker, element, bakedVideos))
                          : "dynamic";
                  }),
        );
        for (const each of spreadElems)
            if (each.kind === "held") kinds.add(key(each.representation));
        // Scene nodes given as several of their handles (a mesh and a
        // transform node, a node asserted to be a mesh) are held as the one
        // the container's type names, each checked to be it.
        if (
            (isArraySite(root) || isSetSite(root)) &&
            engineObjects &&
            (kinds.size > 1 || kinds.has("handle:scene-node")) &&
            [...kinds].every(
                (each) =>
                    each.startsWith("handle:") &&
                    (each === "handle:scene-node" ||
                        SCENE_NODE_HANDLES.includes(
                            each.slice("handle:".length) as never,
                        )),
            )
        ) {
            const declared = new Set(
                sitesOf.map((each) => {
                    const element = declaredElement(each);
                    return element
                        ? key(representationOf(checker, element, bakedVideos))
                        : "dynamic";
                }),
            );
            const [only] = declared;
            const node = declared.has("handle:scene-node")
                ? "handle:scene-node"
                : declared.size === 1 &&
                    [...kinds].every(
                        (each) => each === only || each === "handle:scene-node",
                    )
                  ? only
                  : undefined;
            if (node !== undefined) {
                kinds.clear();
                kinds.add(node);
            }
        }
        const [kind] = kinds;
        const decided = kind === undefined ? undefined : helds.get(kind);
        return kinds.size === 1 && decided
            ? { kind: "held", representation: decided }
            : none(
                  stores.length > 0
                      ? `stored ${[...kinds].join(" or ")}`
                      : "never stored",
                  odd ?? stores[0],
              );
    };
    /** Whether a collection holding `member` may be asked for `value`. */
    const mayQuery = (
        member: IrRepresentation,
        value: IrExpression,
    ): boolean => {
        const given = givenKind(value);
        const kinds = (each: IrRepresentation): readonly string[] =>
            each.kind === "optional"
                ? kinds(each.value)
                : each.kind === "variant"
                  ? each.members.map((part) => part.kind)
                  : each.kind === "handle"
                    ? [`handle:${each.handle}`]
                    : [each.kind];
        return kinds(given).every((kind) => kinds(member).includes(kind));
    };
    // A group of array literals of one tuple type, read and written only
    // at constant indices, holding no allocation: a native struct of
    // one field per index (`tuples`); its length.
    const tupleType = (arrayNode: ArraySite): ts.Type | undefined =>
        arraySiteType(checker, arrayNode);
    const tupleOf = (root: Native): number | undefined => {
        if (!isArraySite(root)) return undefined;
        const arrays = members(root);
        if (
            !arrays.every(
                (each): each is ArraySite =>
                    isArraySite(each) &&
                    !notTuples.has(each) &&
                    tupleLengths.has(each),
            )
        )
            return undefined;
        const lengths = new Set(
            arrays.map((each) => {
                const type = tupleType(each);
                return type && boundedTupleElements(checker, type)?.length;
            }),
        );
        const [length] = lengths;
        // Of literals of several lengths, the elements a shorter one lacks tell its own.
        const sizes = arrays.map((each) => tupleLengths.get(each)!);
        const shortest = Math.min(...sizes);
        const tellLengths = arrays.every(
            (each, index) =>
                !measured.has(each) &&
                (sizes[index] === shortest || !absentLast.has(each)),
        );
        return length &&
            lengths.size === 1 &&
            (sizes.every((size) => size === shortest) || tellLengths)
            ? length
            : undefined;
    };
    return {
        converted,
        convertible,
        noElementKind,
        elementKind,
        mayQuery,
        tupleType,
        tupleOf,
    };
}
type ElementKinds = ReturnType<typeof createElementKinds>;

/** The containers library operations make, and the calls making them. */
function findMadeContainers({
    program,
    checker,
    bakedVideos,
    flow,
    escape,
    isCandidate,
    holds,
    arrayBuffer,
    numberBounds,
    methodCalls,
    notTuples,
}: Known & BufferViews & ProgramCalls & NativeUsesResult) {
    const { setSites, typedSites, nodes, sites, returns } = flow;
    // A typed array native code makes: of a length, of a native number
    // array's elements, or a view of an ArrayBuffer at number offsets.
    // A typed array or a set copying an array's or typed array's
    // elements: native only while its source is.
    const copiedFrom: [SetSite, IrExpression][] = [];
    const dynamicIterableSets = new Set<SetSite>();
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind !== "new-intrinsic" || value.name === DATA_VIEW)
                return;
            const set =
                value.name === "Set" ? setSites.get(value.node) : undefined;
            const [setMembers] = value.arguments;
            if (set && setMembers) {
                if (setMembers.spread) {
                    escape(set, "a set constructed from a spread argument");
                    return;
                }
                const iter = mapIteration(setMembers.value);
                if (iter) {
                    if (holds(iter.receiver).length > 0)
                        copiedFrom.push([set, iter.receiver]);
                    else dynamicIterableSets.add(set);
                } else if (
                    holds(setMembers.value).some(
                        (each) =>
                            isArraySite(each) ||
                            isSetSite(each) ||
                            (isTypedSite(each) && each.type !== DATA_VIEW),
                    )
                )
                    copiedFrom.push([set, setMembers.value]);
                else dynamicIterableSets.add(set);
                return;
            }
            const typed = typedSites.get(value.node);
            if (!typed) return;
            const [source, ...rest] = value.arguments;
            const view =
                source !== undefined &&
                !source.spread &&
                arrayBuffer(source.value) &&
                numberBounds(rest);
            const numericSource =
                source !== undefined &&
                !source.spread &&
                representationOf(checker, source.value.type, bakedVideos)
                    .kind === "number";
            const supported =
                view ||
                numericSource ||
                !source ||
                (rest.length === 0 &&
                    !source.spread &&
                    holds(source.value).every(
                        (held) => isArraySite(held) || isTypedSite(held),
                    ));
            if (!supported)
                escape(
                    typed,
                    "a typed array of a source native code does not copy",
                );
        });
    // The arrays library operations create: native only where native
    // code spells the operation, over a native receiver.
    const created: [ArraySite, IrExpression & { kind: "call" }][] = [];
    const callbackCalls: [IrExpression & { kind: "call" }, IrFunction][] = [];
    const joinCalls: IrExpression[] = [];
    /** The objects called on, by the name of the field each call reads. */
    const calledFields = new Map<string, Set<FlowNode>>();
    for (const { callee } of methodCalls) {
        const place = callee.kind === "method" && nodes.get(callee.receiver);
        if (place)
            memo(calledFields, callee.name, () => new Set<FlowNode>()).add(
                place,
            );
    }
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind !== "call") return;
            const createdSite =
                value.callee.kind === "intrinsic" && sites.get(value.node);
            if (createdSite && isCandidate(createdSite))
                created.push([createdSite, value]);
            const callback = directCallback(value);
            if (callback) callbackCalls.push([value, callback]);
            // A `flatMap` callback returning tuple literals needs them as native arrays, not tuple structs.
            if (
                callback &&
                value.callee.kind === "intrinsic" &&
                value.callee.name === "Array.prototype.flatMap"
            )
                for (const returned of returns.get(callback)?.values ?? [])
                    if (isArraySite(returned)) notTuples.add(returned);
            if (
                value.callee.kind === "intrinsic" &&
                value.callee.name === "Array.prototype.join" &&
                value.callee.receiver
            )
                joinCalls.push(value.callee.receiver);
        });
    return {
        copiedFrom,
        dynamicIterableSets,
        created,
        callbackCalls,
        joinCalls,
        calledFields,
    };
}
type MadeContainers = ReturnType<typeof findMadeContainers>;

/**
 * Whether native code spells a call of a library operation over what its
 * operands hold now.
 */
function createNativeCalls({
    isCandidate,
    escaped,
    find,
    tupleOf,
    holds,
    opaque,
    untracked,
    untrackedPlaces,
    checker,
    flow,
}: Known & ElementKinds) {
    const { nodes, returns } = flow;
    /** A native array still held natively, a tuple struct or a list as `tuple` asks. */
    const liveArray = (each: Allocation, tuple: boolean): boolean =>
        isArraySite(each) &&
        isCandidate(each) &&
        !escaped.has(find(each)) &&
        (tupleOf(find(each)) !== undefined) === tuple;
    const nativeReceiver = (receiver: IrExpression): boolean => {
        const place = nodes.get(receiver);
        const receiversList = holds(receiver);
        return (
            receiversList.length > 0 &&
            !(place && opaque.has(place)) &&
            receiversList.every(
                (each) => isCandidate(each) && !escaped.has(find(each)),
            )
        );
    };
    // The object `Object.keys` / `Object.values` reads, one plain argument.
    const keysOf = (
        call: IrExpression & { kind: "call" },
    ): IrExpression | undefined =>
        call.callee.kind === "intrinsic" &&
        call.callee.name === "Object.keys" &&
        call.arguments.length === 1 &&
        !call.arguments[0]!.spread
            ? call.arguments[0]!.value
            : undefined;
    const valuesOf = (
        call: IrExpression & { kind: "call" },
    ): IrExpression | undefined =>
        call.callee.kind === "intrinsic" &&
        call.callee.name === "Object.values" &&
        call.arguments.length === 1 &&
        !call.arguments[0]!.spread
            ? call.arguments[0]!.value
            : undefined;
    const fromSourceIsNative = (src: IrExpression): boolean => {
        const iter = mapIteration(src);
        if (iter) return nativeReceiver(iter.receiver);
        const held = holds(src);
        return (
            held.length > 0 &&
            held.every(
                (each) =>
                    liveArray(each, false) ||
                    (isSetSite(each) &&
                        isCandidate(each) &&
                        !escaped.has(find(each))),
            )
        );
    };
    const nativeCall = (call: IrExpression & { kind: "call" }): boolean => {
        const callee = call.callee;
        if (callee.kind !== "intrinsic") return false;
        const keyed = keysOf(call);
        if (keyed) return nativeReceiver(keyed);
        const object = valuesOf(call);
        if (object)
            return nativeReceiver(object) && !holds(object).some(isArraySite);
        if (!callee.receiver) {
            if (callee.name !== "Array.from" || call.arguments[0]?.spread)
                return false;
            const src = call.arguments[0]?.value;
            if (!src) return false;
            if (call.arguments.length === 1) return fromSourceIsNative(src);
            if (call.arguments.length === 2 && directCallback(call))
                return isLengthOnlyObject(src) || fromSourceIsNative(src);
            return false;
        }
        // What `map` makes is what its callback returns, whatever array it reads.
        if (callee.name === "Array.prototype.map" && dynamicArrayCallback(call))
            return true;
        if (!nativeReceiver(callee.receiver)) return false;
        if (callee.name === "Array.prototype.concat")
            return call.arguments.every((arg) => {
                if (arg.spread) return false;
                const argNonNull = checker.getNonNullableType(arg.value.type);
                const isArr =
                    checker.isArrayType(argNonNull) ||
                    checker.isTupleType(argNonNull);
                const argHeld = holds(arg.value);
                if (isArr)
                    return (
                        absentOf(arg.value.type) === "none" &&
                        !untracked(arg.value) &&
                        argHeld.length > 0 &&
                        argHeld.every((each) => liveArray(each, false))
                    );
                // Non-array argument: must never hold an array at runtime
                // (otherwise JS `concat` flattens it instead of pushing one element).
                if (argHeld.some(isArraySite)) return false;
                const members = presentMembers(arg.value.type);
                return members.every((member) => {
                    if (
                        (member.flags &
                            (ts.TypeFlags.Any |
                                ts.TypeFlags.Unknown |
                                ts.TypeFlags.NonPrimitive)) !==
                        0
                    )
                        return false;
                    if (
                        checker.isArrayType(member) ||
                        checker.isTupleType(member)
                    )
                        return false;
                    const sym = member.getSymbol()?.getName();
                    return sym !== "Array" && sym !== "ReadonlyArray";
                });
            });
        if (callee.name === "Array.prototype.flatMap") {
            const cb = directCallback(call);
            if (!cb) return false;
            const retPlace = returns.get(cb);
            if (
                !retPlace ||
                retPlace.values.length === 0 ||
                untrackedPlaces.has(retPlace)
            )
                return false;
            return retPlace.values.every((each) => liveArray(each, false));
        }
        return (
            ["Array.prototype.splice", "Array.prototype.slice"].includes(
                callee.name,
            ) ||
            (["Array.prototype.filter", "Array.prototype.map"].includes(
                callee.name,
            ) &&
                !!directCallback(call))
        );
    };
    return { liveArray, nativeReceiver, valuesOf, nativeCall };
}
type NativeCalls = ReturnType<typeof createNativeCalls>;

/**
 * Holds dynamically the fields of the layouts native code never holds and
 * those given a value it does not follow, and lets go of the promises
 * library operations make.
 */
function escapeOpenFields({
    program,
    flow,
    candidate,
    layoutIneligibility,
    find,
    escaped,
    escape,
    fieldsByLayoutId,
    boxPlace,
    untrackedPlaces,
    readsData,
    absent,
    holds,
    taintPlace,
    all,
    members,
    placeStores,
    unboxedTyped,
    parts,
    isEngineStore,
}: Known & ClosedCalls & GroupMembers & PlaceStores) {
    const { fieldsOf, fields, promiseSites } = flow;
    // A layout native code never holds (a class's, a reshaped
    // literal's) holds its fields dynamically.
    // Its fields are every key stored into it, declared or added.
    for (const layout of program.layouts) {
        if (!candidate(layout)) {
            const list = fieldsByLayoutId.get(layout.id);
            if (!list) continue;
            const why = `held by ${describeAllocation(layout)}: ${layoutIneligibility(layout)}`;
            for (const place of list) boxPlace(place, why);
        }
    }
    for (const record of flow.records)
        if (!isLayout(record) && isElementSite(record))
            boxPlace(
                record.element,
                `held by ${describeAllocation(record)}: ${RECORD_REASON}`,
            );
    const allRoots = [...new Set(all.map(find))];
    // A struct's field is one place across its group's layouts: a
    // value the analysis does not follow in one slot is in all.
    const hasNonAllocationStore = (place: FlowNode): boolean =>
        untrackedPlaces.has(place) ||
        (!readsData(place) &&
            (placeStores.get(place) ?? []).some(
                (store) =>
                    !unboxedTyped(place, store) &&
                    parts(store).some(
                        (part) => !absent(part) && holds(part).length === 0,
                    ),
            ));
    const escapedFields = new Set<FlowNode>();
    for (const native of all) {
        if (!isLayout(native)) continue;
        const root = find(native);
        if (escaped.has(root)) continue;
        for (const name of fieldsOf(native)) {
            const slot = fields.get(`${native.id}.${name}`);
            if (
                !slot ||
                escapedFields.has(slot) ||
                !hasNonAllocationStore(slot)
            )
                continue;
            const followed = (placeStores.get(slot) ?? []).every(isEngineStore);
            for (const layout of members(root)) {
                if (!isLayout(layout)) continue;
                const field = fields.get(`${layout.id}.${name}`);
                if (!field) continue;
                escapedFields.add(field);
                // A primitive or an engine object beside them gives none
                // of the program's (`given`): only the field is boxed.
                (followed ? boxPlace : taintPlace)(
                    field,
                    followed
                        ? `field ${name} is given natives and other values`
                        : `field ${name} is given a value the analysis does not follow`,
                );
            }
        }
    }
    const promiseSitesByFunction = new Map<IrFunction, PromiseSite[]>();
    for (const ps of promiseSites.values()) {
        if (!ps.function) {
            escape(ps, "made by a library operation");
            continue;
        }
        let list = promiseSitesByFunction.get(ps.function);
        if (!list) promiseSitesByFunction.set(ps.function, (list = []));
        list.push(ps);
    }
    return { allRoots, promiseSitesByFunction };
}
type OpenFields = ReturnType<typeof escapeOpenFields>;

/** The native form of what closures take and return. */
function createClosureValues({
    all,
    holdsBoxes,
    variantPlaces,
    holds,
    absent,
    isCandidate,
    escaped,
    find,
    checker,
    representation,
    program,
    flow,
    closureValueCalls,
    callbackCalls,
}: Known & GroupMembers & NativeUsesResult & MadeContainers) {
    const { fieldsOf, returns } = flow;
    let nativeIndexes: Map<Allocation, number> | undefined;
    const nativeIndex = (native: Allocation): number =>
        (nativeIndexes ??= new Map(
            all.map((each, index): [Allocation, number] => [each, index]),
        )).get(native) ?? -1;
    const nativeElementKey = (element: NativeElement): string =>
        element.kind === "group"
            ? `group:${String(nativeIndex(element.group))}`
            : element.kind === "optional"
              ? `optional-elem:${element.absent}:${nativeElementKey(element.value)}`
              : element.kind === "variant"
                ? `variant:${element.absent}:${element.members.map((m) => (m.kind === "group" ? `g:${String(nativeIndex(m.group))}` : m.representation.kind)).join("|")}`
                : element.representation.kind === "handle"
                  ? `handle:${element.representation.handle}:${element.representation.absent}`
                  : element.representation.kind === "resource"
                    ? `resource:${element.representation.resource}:${element.representation.absent}`
                    : element.representation.kind === "optional"
                      ? `optional:${element.representation.absent}:${nativeElementKey({ kind: "held", representation: element.representation.value })}`
                      : `held:${element.representation.kind}`;
    const closureValueRep = (
        place: FlowNode | undefined,
        type: ts.Type,
        fallbackRep: IrRepresentation,
    ): NativeElement | undefined => {
        if (place && place.values.length > 0) {
            if (holdsBoxes(place))
                return {
                    kind: "held",
                    representation: { kind: "dynamic" },
                };
            const held = place.values;
            if (
                held.some(
                    (each) => !isCandidate(each) || escaped.has(find(each)),
                )
            )
                return undefined;
            const roots = new Set(held.map((each) => find(each)));
            if (
                roots.size !== 1 ||
                variantPlaces.has(place) ||
                primitiveUnionMembers(checker, type).length > 0
            )
                return undefined;
            const [group] = roots;
            const abs = absentAt(place, type);
            if (abs === "both") return undefined;
            const value: NativeElement = { kind: "group", group: group! };
            if (abs === "none") return value;
            // An object's reference is none where it is the absent value its
            // group keeps, which it may not be (`placeRepresentation`).
            return abs === "undefined" || isLayout(group!)
                ? { kind: "optional", absent: abs, value }
                : undefined;
        }
        if (
            primitiveKindOf(fallbackRep) !== undefined ||
            fallbackRep.kind === "void" ||
            fallbackRep.kind === "dynamic" ||
            (fallbackRep.kind === "handle" && fallbackRep.absent === "none") ||
            (fallbackRep.kind === "resource" &&
                fallbackRep.absent === "none") ||
            (fallbackRep.kind === "optional" &&
                primitiveKindOf(fallbackRep.value) !== undefined)
        )
            return { kind: "held", representation: fallbackRep };
        return undefined;
    };
    const DYNAMIC_ELEMENT = {
        kind: "held",
        representation: { kind: "dynamic" },
    } as const satisfies NativeElement;
    const isDynamicElement = (element: NativeElement): boolean =>
        element.kind === "held" && element.representation.kind === "dynamic";
    const wrapOptional = (
        elem: NativeElement,
        absent: "null" | "undefined",
    ): NativeElement | undefined => {
        if (elem.kind === "optional")
            return elem.absent === absent ? elem : undefined;
        if (elem.kind === "group")
            return { kind: "optional", absent, value: elem };
        if (elem.kind === "held") {
            const rep = elem.representation;
            if (rep.kind === "dynamic") return elem;
            if (rep.kind === "optional")
                return rep.absent === absent ? elem : undefined;
            if (primitiveKindOf(rep) !== undefined)
                return {
                    kind: "held",
                    representation: {
                        kind: "optional",
                        absent,
                        value: rep,
                    },
                };
            if (rep.kind === "handle" && rep.absent === "none")
                return {
                    kind: "held",
                    representation: {
                        kind: "optional",
                        absent,
                        value: rep,
                    },
                };
            return undefined;
        }
        return undefined;
    };
    const widenOptional = (
        a: NativeElement,
        b: NativeElement,
    ): NativeElement | undefined => {
        if (nativeElementKey(a) === nativeElementKey(b)) return a;
        for (const absent of ["undefined", "null"] as const) {
            const wa = wrapOptional(a, absent);
            const wb = wrapOptional(b, absent);
            if (wa && wb && nativeElementKey(wa) === nativeElementKey(wb))
                return wa;
        }
        return undefined;
    };
    const acceptsUndefinedElement = (elem: NativeElement): boolean =>
        (elem.kind === "optional" && elem.absent === "undefined") ||
        (elem.kind === "held" &&
            (elem.representation.kind === "dynamic" ||
                (elem.representation.kind === "optional" &&
                    elem.representation.absent === "undefined")));
    const paramAcceptsUndefined = (param: IrParameter): boolean => {
        if (param.initializer !== undefined) return true;
        const rep = representation(param.local);
        if (
            rep.kind === "dynamic" ||
            (rep.kind === "optional" && rep.absent === "undefined")
        )
            return true;
        const abs = absentOf(param.local.type);
        return abs === "undefined" || abs === "both";
    };
    // Track expressions whose result is discarded so multi-closure groups
    // mixing `T` and `void` returns can unify as `FunctionRef<void(...)>`.
    const discardedExpressions = new Set<IrExpression>();
    const markDiscarded = (expr: IrExpression | undefined): void => {
        if (!expr) return;
        discardedExpressions.add(expr);
        const inner = unview(expr);
        discardedExpressions.add(inner);
        if (inner.kind === "optional-chain") markDiscarded(inner.value);
        else if (inner.kind === "conditional") {
            markDiscarded(inner.then);
            markDiscarded(inner.otherwise);
        } else if (inner.kind === "logical") markDiscarded(inner.right);
        else if (inner.kind === "sequence")
            for (const each of inner.expressions) markDiscarded(each);
    };
    const usedReturnFunctions = new Set<IrFunction>();
    // The calls of a function a value holds, native or not.
    const heldCalls: [call: IrExpression, called: IrExpression][] = [];
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind === "unary" && value.operator === "void")
                    markDiscarded(value.operand);
                else if (value.kind === "sequence")
                    for (let i = 0; i < value.expressions.length - 1; ++i)
                        markDiscarded(value.expressions[i]);
                else if (value.kind === "call" && value.callee.kind === "value")
                    heldCalls.push([value, value.callee.value]);
                else if (
                    value.kind === "call" &&
                    value.callee.kind === "intrinsic"
                ) {
                    const cbIndex = nativeArrayCallbackIndex(value.callee.name);
                    if (
                        cbIndex !== undefined &&
                        !value.callee.name.endsWith(".forEach") &&
                        cbIndex < value.arguments.length
                    )
                        for (const held of holds(
                            value.arguments[cbIndex]!.value,
                        ))
                            if (isFunction(held)) usedReturnFunctions.add(held);
                }
            },
            (statement) => {
                if (statement.kind === "expression")
                    markDiscarded(statement.value);
                else if (statement.kind === "loop" && statement.update)
                    markDiscarded(statement.update);
            },
        );
    for (const [closureCall, fns] of closureValueCalls)
        if (!discardedExpressions.has(closureCall))
            for (const fn of fns) usedReturnFunctions.add(fn);
    for (const [call, called] of heldCalls)
        if (!discardedExpressions.has(call))
            for (const held of holds(called))
                if (isFunction(held)) usedReturnFunctions.add(held);
    for (const [call, callback] of callbackCalls)
        if (
            call.callee.kind !== "intrinsic" ||
            !call.callee.name.endsWith(".forEach")
        )
            usedReturnFunctions.add(callback);
    /**
     * Whether `value`, of a primitive or an engine object's type, is held
     * as its type says once natives are bound: a property of a native
     * struct is dynamic until then.
     */
    const willBeNative = (value: IrExpression): boolean => {
        const read = unview(value);
        if (
            absent(read) ||
            read.kind === "optional-chain" ||
            read.kind === "element"
        )
            return false;
        if (representation(value).kind !== "dynamic") return true;
        if (read.kind !== "property") return false;
        const owners = holds(read.object);
        return (
            owners.length > 0 &&
            owners.every(
                (owner) =>
                    isLayout(owner) &&
                    isCandidate(owner) &&
                    !escaped.has(find(owner)) &&
                    fieldsOf(owner).includes(read.name),
            )
        );
    };
    // Signatures depend on evolving escapes, but whether a parameter or
    // result group contains its function group does not. Cache just that
    // query for the group pairs actually used by signatures.
    const signatureCycles = new Map<IrFunction, Map<Native, boolean>>();
    /** The absent value a function's type says is all it gives, if one. */
    const givesNothing = (fn: IrFunction): "null" | "undefined" | undefined => {
        const absent = absentOf(fn.returnType);
        return (absent === "null" || absent === "undefined") &&
            presentMembers(fn.returnType).length === 0 &&
            !returns.get(fn)?.values.length
            ? absent
            : undefined;
    };
    return {
        nativeElementKey,
        closureValueRep,
        DYNAMIC_ELEMENT,
        isDynamicElement,
        wrapOptional,
        widenOptional,
        acceptsUndefinedElement,
        paramAcceptsUndefined,
        usedReturnFunctions,
        willBeNative,
        signatureCycles,
        givesNothing,
    };
}
type ClosureValues = ReturnType<typeof createClosureValues>;

/**
 * What dynamic code reads of the natives a place holds boxed, and all it
 * reaches from them.
 */
function createAnswers({
    isCandidate,
    escaped,
    find,
    escape,
    members,
    boxable,
    boxedFunctions,
    escapeUnboxable,
    opaque,
    boxPlace,
    fieldsByLayoutId,
    closedMethodOnly,
    readsThis,
    calledFields,
    converted,
    neverCalledDynamically,
    promiseSitesByFunction,
    flow,
}: Known &
    GroupMembers &
    ClosedCalls &
    MadeContainers &
    ElementKinds &
    DynamicCallees &
    OpenFields) {
    const { fields, nodes, returns } = flow;
    const propagatedEscaped = new Set<Native>();
    const unescaped = (value: Allocation): boolean =>
        isCandidate(value) && !escaped.has(find(value));
    const nonSelfReaching = new Set<IrFunction>();
    const spreadableRoots = new Set<Allocation>();
    // Dynamic code reads what a place holds boxed, and all it reaches. Objects
    // held together have one native form, so what one of them answers, the
    // whole group does: the emitter boxes a form, never one object of it.
    const answered = new Set<Allocation>();
    const answeredPlaces: number[] = [];
    const answer = (place: FlowNode | undefined): void => {
        const places = place ? [place] : [];
        const work: Allocation[] = [];
        for (;;) {
            const value = work.pop();
            if (!value) {
                const at = places.pop();
                if (!at) return;
                if (at.coveredBy(answeredPlaces)) continue;
                work.push(...at.values);
                at.membership?.forEach((word, i) => {
                    answeredPlaces[i] = (answeredPlaces[i] ?? 0) | word;
                });
                continue;
            }
            if (answered.has(value) || !unescaped(value)) continue;
            answered.add(value);
            const root = find(value);
            if (value === root || !answered.has(root))
                work.push(...members(root));
            if (isFunction(value)) {
                if (boxable(value)) boxedFunctions.add(value);
                else escape(value, "a method read in a dynamic place");
            } else if (isLayout(value)) {
                // The run time calls these of an object it converts.
                for (const name of IMPLICIT_CALL_FIELDS)
                    escapeUnboxable(
                        fields.get(`${value.id}.${name}`),
                        "called to convert an object read in a dynamic place",
                    );
                places.push(...(fieldsByLayoutId.get(value.id) ?? []));
            } else if (isElementSite(value)) {
                places.push(value.element);
                if (isMapSite(value) && value.keys)
                    places.push(value.keys.element);
            }
        }
    };
    /** Whether a function reads the object it is called on: an arrow function's `this` is its own scope's. */
    const readsReceiver = (fn: IrFunction): boolean =>
        fn.owner !== undefined ||
        (readsThis(fn) && !ts.isArrowFunction(fn.declaration));
    /** Answers the objects a field held dynamically is called on, which are the `this` of the function it holds. */
    const answerCalledOn = (): void => {
        for (const [name, called] of calledFields)
            for (const place of called) {
                const held = place.values
                    .filter(isLayout)
                    .flatMap((each) => fields.get(`${each.id}.${name}`) ?? []);
                if (
                    held.some((slot) =>
                        slot.values.some(
                            (each) => isFunction(each) && readsReceiver(each),
                        ),
                    ) &&
                    held.some(
                        (slot) =>
                            opaque.has(slot) || !slot.values.every(unescaped),
                    )
                )
                    answer(place);
            }
    };
    /** What the rules of `settleGroups` change, which only grows. */
    const settledSize = () =>
        escaped.size +
        opaque.all.size +
        converted.size +
        boxedFunctions.size +
        answered.size;
    const crossing = new Set<IrFunction>();
    /** What a function held boxed takes and returns crosses its dynamic calls. */
    const crossesCalls = (fn: IrFunction): void => {
        if (crossing.has(fn)) return;
        crossing.add(fn);
        // Every function of its kind is held as it is.
        for (const each of members(find(fn)))
            if (isFunction(each)) boxedFunctions.add(each);
        if (closedMethodOnly.has(fn) || neverCalledDynamically.has(fn)) return;
        const why = `taken or returned by ${fn.name || "a function"} (${site(fn.declaration)}), held as a value`;
        for (const parameter of fn.parameters) {
            const place = nodes.get(parameter.local);
            escapeUnboxable(place, why);
            answer(place);
        }
        answer(returns.get(fn));
        if (!fn.async) return escapeUnboxable(returns.get(fn), why);
        boxPlace(returns.get(fn), why);
        for (const promise of promiseSitesByFunction.get(fn) ?? [])
            escape(promise, why);
    };
    return {
        propagatedEscaped,
        unescaped,
        nonSelfReaching,
        spreadableRoots,
        answered,
        answer,
        answerCalledOn,
        settledSize,
        crossing,
        crossesCalls,
    };
}
type Answers = ReturnType<typeof createAnswers>;

/**
 * The one signature the closures of a group share, and what a promise
 * settles with.
 */
function createClosureSignatures({
    members,
    reachesGroup,
    closedOnlyOnEscaped,
    boxable,
    escapeUnboxable,
    boxPlace,
    opaque,
    absent,
    closureValueRep,
    wrapOptional,
    DYNAMIC_ELEMENT,
    widenOptional,
    givesNothing,
    willBeNative,
    usedReturnFunctions,
    signatureCycles,
    isDynamicElement,
    nativeElementKey,
    representation,
    checker,
    bakedVideos,
    engineObjects,
    flow,
    placeStores,
    parts,
    answer,
    isCandidate,
    find,
}: Known & GroupMembers & ClosedCalls & ClosureValues & PlaceStores & Answers) {
    const { nodes, returns } = flow;
    const functionRefSignature = (
        root: IrFunction,
    ):
        | {
              readonly parameters: readonly NativeElement[];
              readonly result: NativeElement;
          }
        | undefined => {
        const fns = members(root).filter(isFunction);
        if (fns.length <= 1) return undefined;
        for (const fn of fns) {
            if (
                (closedOnlyOnEscaped(fn) && !boxable(fn)) ||
                fn.parameters.some((p) => p.rest)
            )
                return undefined;
        }
        const arity = Math.max(...fns.map((fn) => fn.parameters.length));
        const parameters: NativeElement[] = [];
        for (let i = 0; i < arity; ++i) {
            let common: NativeElement | undefined;
            for (const fn of fns) {
                if (i >= fn.parameters.length) continue;
                const param = fn.parameters[i]!;
                const paramLocal = param.local;
                const baseRep = closureValueRep(
                    nodes.get(paramLocal),
                    paramLocal.type,
                    representation(paramLocal),
                );
                const rep =
                    (param.initializer !== undefined && baseRep
                        ? wrapOptional(baseRep, "undefined")
                        : baseRep) ?? DYNAMIC_ELEMENT;
                common =
                    common === undefined
                        ? rep
                        : (widenOptional(common, rep) ?? DYNAMIC_ELEMENT);
            }
            if (!common) return undefined;
            parameters.push(common);
        }
        const resultReps: NativeElement[] = [];
        // What a closure that gives nothing else gives (`() => null`): the
        // others' result may be absent so.
        const absents = new Set<"null" | "undefined">();
        let voids = 0;
        for (const fn of fns) {
            const nothing = fn.async ? undefined : givesNothing(fn);
            if (nothing) {
                absents.add(nothing);
                if (fn.returnType.flags & ts.TypeFlags.Void) ++voids;
                continue;
            }
            const fnRep = representation(fn);
            const given = placeStores.get(returns.get(fn)!) ?? [];
            const declared = representationOf(
                checker,
                fn.returnType,
                bakedVideos,
            );
            const retFallback =
                fnRep.kind !== "function"
                    ? ({ kind: "dynamic" } as const)
                    : fnRep.result.kind === "dynamic" &&
                        primitiveKindOf(declared) !== undefined &&
                        given.length > 0 &&
                        given.every((each) => parts(each).every(willBeNative))
                      ? declared
                      : fnRep.result;
            // An async one's gives its promise, held as a value.
            resultReps.push(
                (fn.async
                    ? undefined
                    : closureValueRep(
                          returns.get(fn),
                          fn.returnType,
                          retFallback,
                      )) ?? DYNAMIC_ELEMENT,
            );
        }
        const isVoid = (e: NativeElement) =>
            e.kind === "held" && e.representation.kind === "void";
        const allCallsDiscardResult = fns.every(
            (fn) => !usedReturnFunctions.has(fn),
        );
        let result: NativeElement | undefined;
        voids += resultReps.filter(isVoid).length;
        if (
            voids === fns.length ||
            (allCallsDiscardResult && (voids > 0 || absents.size > 0))
        ) {
            result = { kind: "held", representation: { kind: "void" } };
        } else {
            for (const rep of resultReps)
                result =
                    result === undefined
                        ? rep
                        : (widenOptional(result, rep) ?? DYNAMIC_ELEMENT);
            for (const nothing of absents)
                result =
                    (result && wrapOptional(result, nothing)) ??
                    DYNAMIC_ELEMENT;
        }
        if (!result) return undefined;
        const reachesRoot = (elem: NativeElement): boolean => {
            if (elem.kind === "optional") return reachesRoot(elem.value);
            if (elem.kind !== "group") return false;
            let cycles = signatureCycles.get(root);
            if (!cycles) {
                cycles = new Map<Native, boolean>();
                signatureCycles.set(root, cycles);
            }
            const known = cycles.get(elem.group);
            if (known !== undefined) return known;
            const cyclic = reachesGroup(root, [elem.group], false);
            cycles.set(elem.group, cyclic);
            return cyclic;
        };
        if (parameters.some(reachesRoot) || reachesRoot(result))
            return undefined;
        return { parameters, result };
    };
    /**
     * Where closures held together disagree on what a parameter or the
     * result is, each takes or gives it boxed: natives dynamic code can hold.
     */
    const boxLanes = (
        fns: readonly IrFunction[],
        signature: NonNullable<ReturnType<typeof functionRefSignature>>,
    ): void => {
        const box = (
            place: FlowNode | undefined,
            type: ts.Type,
            fn: IrFunction,
        ): void => {
            if (!place?.values.length) return;
            const why = `taken or returned by ${fn.name || "a function"} (${site(fn.declaration)}), held with closures of other types`;
            if (closureValueRep(place, type, DYNAMIC_ELEMENT.representation)) {
                escapeUnboxable(place, why);
                answer(place);
            } else boxPlace(place, why);
        };
        for (const fn of fns) {
            fn.parameters.forEach(({ local }, index) => {
                if (isDynamicElement(signature.parameters[index]!))
                    box(nodes.get(local), local.type, fn);
            });
            if (!fn.async && isDynamicElement(signature.result))
                box(returns.get(fn), fn.returnType, fn);
        }
    };
    const promiseElementKind = (
        root: PromiseSite,
    ): NativeElement | undefined => {
        const sitesOf = members(root).filter(isPromiseSite);
        if (
            sitesOf.length === 0 ||
            sitesOf.some(
                (each) =>
                    !each.function ||
                    opaque.has(each.element) ||
                    opaque.has(returns.get(each.function)!),
            )
        )
            return undefined;
        let common: NativeElement | undefined;
        let commonKey: string | undefined;
        for (const ps of sitesOf) {
            const fn = ps.function!;
            const awaitedType = checker.getAwaitedType(fn.returnType);
            if (!awaitedType) return undefined;
            const held = ps.element.values;
            const stores = placeStores.get(returns.get(fn)!) ?? [];
            let elem: NativeElement | undefined;
            if (held.length > 0) {
                const groupsHeld = new Set(
                    held.map((each) =>
                        isCandidate(each) ? find(each) : undefined,
                    ),
                );
                const [group] = groupsHeld;
                if (
                    groupsHeld.size === 1 &&
                    group &&
                    stores.every((each) => !absent(each))
                )
                    elem = { kind: "group", group };
            } else {
                const rep = representationOf(checker, awaitedType, bakedVideos);
                const isNativePrim =
                    rep.kind === "number" ||
                    rep.kind === "string" ||
                    rep.kind === "boolean" ||
                    rep.kind === "bigint" ||
                    (engineObjects &&
                        rep.kind === "handle" &&
                        rep.absent === "none");
                if (
                    isNativePrim &&
                    stores.every((each) => parts(each).every(willBeNative))
                )
                    elem = { kind: "held", representation: rep };
            }
            if (!elem) return undefined;
            const key = nativeElementKey(elem);
            if (common === undefined) {
                common = elem;
                commonKey = key;
            } else if (commonKey !== key) return undefined;
        }
        return common;
    };
    return { functionRefSignature, boxLanes, promiseElementKind };
}
type ClosureSignatures = ReturnType<typeof createClosureSignatures>;

/** What the rules of `settleGroups` read. */
type SettleFacts = Known &
    Answers &
    GenericUses &
    MixedPlaces &
    GroupMembers &
    NativeUsesResult &
    MadeContainers &
    NativeCalls &
    ElementKinds &
    DynamicCalls &
    ClosedCalls &
    BufferViews &
    DynamicCallees &
    ClosureSignatures &
    ClosureValues &
    PlaceStores &
    PlaceShapes &
    ElementCopies &
    ProgramCalls &
    OpenFields & {
        readonly mapEntryLiterals: [MapSite, IrExpression][];
    };

/**
 * Makes dynamic each group a use, a store or another dynamic group keeps from
 * being native, to a fixed point: dynamic code writes an escaped allocation's
 * fields and elements, so what they hold escapes too, as does an array whose
 * elements are not of one native kind, or are of an escaped group.
 */
function settleGroups(facts: SettleFacts): void {
    const { settledSize } = facts;
    for (let size = -1; size !== settledSize();) {
        size = settledSize();
        answerBoxed(facts);
        settleMethodClosures(facts);
        settleGenericOperations(facts);
        settleIndexedRecords(facts);
        settleDynamicOwners(facts);
        settleSetCopies(facts);
        settleTupleSpreads(facts);
        settleClosureCalls(facts);
        settleSetQueries(facts);
        settleSpreads(facts);
        settleElementCopies(facts);
        settleComparisons(facts);
        settleClosures(facts);
        settleCallbacks(facts);
        propagateEscapes(facts);
        settleVariantPlaces(facts);
        settleContainers(facts);
    }
}

/**
 * Answers what dynamic code reads of the places held dynamically and of the
 * functions held boxed.
 */
function answerBoxed({
    flow,
    opaque,
    escapeUnboxable,
    answer,
    boxedReads,
    isNative,
    answerCalledOn,
    boxedFunctions,
    escaped,
    find,
    crossesCalls,
    parsedPlaces,
    readsData,
    boxPlace,
}: SettleFacts): void {
    const { nodes } = flow;
    for (const place of opaque.all.keys()) {
        escapeUnboxable(place, "held in a dynamic place");
        answer(place);
    }
    for (const [read, why] of boxedReads) {
        const place = nodes.get(read)!;
        if (isNative(place)) answer(place);
        else opaque.mark(place, why);
    }
    answerCalledOn();
    for (const fn of boxedFunctions)
        if (!escaped.has(find(fn))) crossesCalls(fn);
    // A document held dynamically is read as no struct.
    for (const [place, documents] of parsedPlaces)
        if (
            !readsData(place) &&
            documents.some((each) => escaped.has(find(each)))
        )
            boxPlace(place, "held with parsed JSON held dynamically");
}

/**
 * A closure reading its `this` is native where it is called on native
 * objects of one group.
 */
function settleMethodClosures({
    flow,
    literalMethods,
    isCandidate,
    escaped,
    find,
    boxHeld,
    members,
    unescaped,
    escape,
}: SettleFacts): void {
    const { receivers } = flow;
    // An operation on a value held dynamically, but a member use, which
    // the object it boxes answers: with a dynamic value.
    for (const fn of literalMethods) {
        const objects = receivers.get(fn);
        if (!isCandidate(fn) || escaped.has(find(fn))) {
            boxHeld(
                objects,
                `the \`this\` of ${fn.name} (${site(fn.declaration)}), held dynamically`,
            );
            continue;
        }
        const alone = members(find(fn)).length === 1;
        if (
            !alone ||
            objects?.unknown ||
            new Set(
                objects?.values.map((each) =>
                    unescaped(each) ? find(each) : undefined,
                ),
            ).size > 1 ||
            objects?.values.some((each) => !unescaped(each))
        )
            escape(
                fn,
                alone
                    ? "a closure reading a `this` of no one native kind"
                    : "a closure reading this, held with another",
            );
    }
}

/**
 * What the operations spelled for dynamic values take is boxed, and what
 * they make converted or dynamic.
 */
function settleGenericOperations({
    flow,
    restrictedUses,
    opaque,
    unescaped,
    useGenerically,
    escapeUnboxable,
    created,
    nativeCall,
    convertible,
    converted,
    escape,
    escaped,
    find,
    valuesOf,
    holds,
    mapEntryLiterals,
    escapeAll,
}: SettleFacts): void {
    const { nodes } = flow;
    for (const [value, stored] of restrictedUses) {
        const place = nodes.get(value);
        if (!place || (!opaque.has(place) && place.values.every(unescaped)))
            continue;
        useGenerically(
            value,
            `${value.kind} read as a dynamic value at ${site(value.node)}`,
        );
        if (stored)
            escapeUnboxable(
                nodes.get(stored),
                `stored in a dynamic value at ${site(value.node)}`,
            );
    }
    // An operation spelled generically creates a dynamic array, which
    // its result converts, and one creating a dynamic array is spelled
    // generically.
    for (const [created_, call] of created) {
        if (!nativeCall(call)) {
            if (convertible(created_, call)) converted.set(created_, call);
            else
                escape(
                    created_,
                    `made by an operation spelled generically at ${site(call.node)}`,
                );
        }
        const generic = converted.has(created_) || escaped.has(find(created_));
        // A native array's map calling its callback directly makes
        // a dynamic array of what it returns, its receiver native.
        const receiver =
            call.callee.kind === "intrinsic"
                ? (call.callee.receiver ??
                  valuesOf(call) ??
                  (call.callee.name === "Array.from" &&
                  call.arguments[0] &&
                  !call.arguments[0].spread
                      ? (mapIteration(call.arguments[0].value)?.receiver ??
                        call.arguments[0].value)
                      : undefined))
                : undefined;
        if (
            generic &&
            receiver &&
            !holds(receiver).every(isJsonSite) &&
            !(
                call.callee.kind === "intrinsic" &&
                call.callee.name === "Array.prototype.map" &&
                directCallback(call)
            )
        )
            useGenerically(
                receiver,
                `the receiver of an operation making a dynamic array at ${site(call.node)}`,
            );
        if (
            generic &&
            call.callee.kind === "intrinsic" &&
            call.callee.name === "Array.prototype.concat"
        )
            for (const arg of call.arguments)
                useGenerically(
                    arg.value,
                    `argument of dynamic concat at ${site(call.node)}`,
                );
    }
    for (const [map, entriesExpr] of mapEntryLiterals) {
        if (!escaped.has(find(map))) continue;
        const why = `entries literal of dynamic Map at ${site(map.node)}`;
        escapeAll(holds(entriesExpr), why);
        const outer = unview(entriesExpr);
        if (outer.kind === "array")
            for (const entry of outer.elements) {
                escapeAll(holds(entry.value), why);
                const pair = unview(entry.value);
                if (pair.kind === "array")
                    for (const item of pair.elements)
                        escapeAll(holds(item.value), why);
            }
    }
}

/** A record read by index is native where its fields hold one native group. */
function settleIndexedRecords({
    flow,
    indexedRecords,
    escaped,
    find,
    members,
    isCandidate,
    escape,
}: SettleFacts): void {
    const { fields } = flow;
    // A record read by index holds one native group in all its
    // fields, which a read gives (none where it lacks the index).
    for (const layout of indexedRecords) {
        if (escaped.has(find(layout))) continue;
        const values = members(find(layout))
            .filter(isLayout)
            .flatMap((each) =>
                each.fields.flatMap((slot) => [
                    ...(fields.get(`${each.id}.${slot.name}`)?.values ?? []),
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
}

/** What a class or a view held dynamically reaches is dynamic too. */
function settleDynamicOwners({
    nativeClasses,
    escaped,
    find,
    classMembers,
    closedMethodOnly,
    calledDynamically,
    bufferViews,
    escapeAll,
    holds,
}: SettleFacts): void {
    // An escaped class's methods and an escaped closure are called
    // dynamically (except closed-set interface methods whose only callers
    // dispatch natively over the closed set).
    for (const cls of nativeClasses)
        if (escaped.has(find(cls.layout)))
            for (const member of classMembers(cls))
                if (!closedMethodOnly.has(member))
                    calledDynamically(
                        member,
                        `a member of class ${cls.name}, held dynamically`,
                    );
    // A view held dynamically reads its typed array's buffer object,
    // which only a dynamic typed array has.
    for (const [viewSite, owner] of bufferViews)
        if (escaped.has(find(viewSite)))
            escapeAll(
                holds(owner),
                "a typed array whose buffer a dynamic view reads",
            );
}

/**
 * A set of natives copies native sources only, and what a dynamic iterator
 * gives is boxed.
 */
function settleSetCopies({
    flow,
    copiedFrom,
    holds,
    isCandidate,
    escaped,
    find,
    escapeAll,
    elementKind,
    escape,
    dynamicIterableSets,
    boxedValueSources,
    escapeUnboxable,
    members,
}: SettleFacts): void {
    const { fields } = flow;
    for (const [copy, source] of copiedFrom) {
        const sourceEscaped = holds(source).some(
            (each) => !isCandidate(each) || escaped.has(find(each)),
        );
        if (escaped.has(find(copy)))
            escapeAll(holds(source), "copied by a dynamic set");
        else if (sourceEscaped) {
            const elem = elementKind(find(copy) as SetSite);
            if (!elem || elem.kind === "group")
                escape(copy, "a set of native groups copying a dynamic source");
        }
    }
    for (const set of dynamicIterableSets) {
        const root = find(set);
        if (!escaped.has(root) && isSetSite(root)) {
            const elem = elementKind(root);
            if (!elem || elem.kind === "group")
                escape(
                    set,
                    "a set of native groups constructed from a dynamic iterable",
                );
        }
    }
    for (const source of boxedValueSources)
        for (const held of holds(source))
            if (isDictionarySite(held) || isSetSite(held))
                escapeUnboxable(
                    held.element,
                    `elements boxed for dynamic ${isSetSite(held) ? "iterator" : "Object.entries"} at ${site(source.node)}`,
                );
            else if (isLayout(held) && isCandidate(held))
                for (const layout of members(find(held)).filter(isLayout))
                    for (const field of layout.fields)
                        escapeUnboxable(
                            fields.get(`${layout.id}.${field.name}`),
                            `field ${field.name} boxed for Object.entries at ${site(source.node)}`,
                        );
}

/** The arguments a call spreads are a tuple's native elements, or boxed. */
function settleTupleSpreads({
    tupleSpreadCalls,
    holds,
    liveArray,
    directLocal,
    isCandidate,
    escaped,
    find,
    escapeAll,
    calledDynamically,
    escape,
}: SettleFacts): void {
    for (const [spreadCall, spreadExpr, targetFn] of tupleSpreadCalls) {
        const held = holds(spreadExpr);
        // A tuple's struct, or a native array the type says the length of.
        const isNativeTuple = (expr: IrExpression): boolean => {
            const exprHeld = holds(expr);
            return (
                exprHeld.length > 0 &&
                (exprHeld.every((each) => liveArray(each, true)) ||
                    exprHeld.every((each) => liveArray(each, false)))
            );
        };
        const calleeExpands = (() => {
            if (targetFn?.parameters.some((parameter) => parameter.rest))
                return false;
            if (
                spreadCall.kind === "call" &&
                spreadCall.callee.kind === "value" &&
                !directLocal(spreadCall)
            ) {
                const called = holds(spreadCall.callee.value);
                return (
                    called.length > 0 &&
                    called.every(
                        (each) =>
                            isFunction(each) &&
                            isCandidate(each) &&
                            !escaped.has(find(each)),
                    )
                );
            }
            if (
                spreadCall.kind === "call" &&
                spreadCall.callee.kind === "method"
            ) {
                const receivers = holds(spreadCall.callee.receiver);
                return (
                    targetFn !== undefined &&
                    receivers.length > 0 &&
                    receivers.every(
                        (each) =>
                            isLayout(each) &&
                            isCandidate(each) &&
                            !escaped.has(find(each)) &&
                            (each.class !== undefined ||
                                (isCandidate(targetFn) &&
                                    !escaped.has(find(targetFn)))),
                    )
                );
            }
            if (spreadCall.kind === "new") {
                const created = holds(spreadCall);
                return (
                    created.length > 0 &&
                    created.every(
                        (each) =>
                            isLayout(each) &&
                            isCandidate(each) &&
                            !escaped.has(find(each)),
                    )
                );
            }
            return true;
        })();
        const allSpreadsNative =
            isNativeTuple(spreadExpr) &&
            spreadCall.arguments.every(
                (argument) => !argument.spread || isNativeTuple(argument.value),
            );
        if (!allSpreadsNative || !calleeExpands) {
            escapeAll(
                held,
                `spread into a call without a native tuple at ${site(spreadCall.node)}`,
            );
            if (targetFn)
                calledDynamically(
                    targetFn,
                    `called with a dynamic spread at ${site(spreadCall.node)}`,
                );
            if (
                spreadCall.kind === "call" &&
                spreadCall.callee.kind === "value" &&
                !directLocal(spreadCall)
            )
                escapeAll(
                    holds(spreadCall.callee.value),
                    `native closure called with a dynamic spread at ${site(spreadCall.node)}`,
                );
            if (
                spreadCall.kind === "call" &&
                spreadCall.callee.kind === "method"
            ) {
                const receivers = holds(spreadCall.callee.receiver);
                if (
                    targetFn &&
                    isCandidate(targetFn) &&
                    receivers.every((each) => isLayout(each) && !each.class)
                )
                    escape(
                        targetFn,
                        `native field closure called with a dynamic spread at ${site(spreadCall.node)}`,
                    );
                else
                    escapeAll(
                        receivers,
                        `native method receiver called with a dynamic spread at ${site(spreadCall.node)}`,
                    );
            }
            if (spreadCall.kind === "new")
                escapeAll(
                    holds(spreadCall),
                    `native class constructed with a dynamic spread at ${site(spreadCall.node)}`,
                );
        }
    }
}

/**
 * A function value's call calls the closures it may reach natively where
 * their one signature takes what it gives them, else dynamically.
 */
function settleClosureCalls({
    flow,
    closedMethodClosures,
    closedOnlyOnEscaped,
    boxable,
    escape,
    closureValueCalls,
    isCandidate,
    escaped,
    find,
    readBoxed,
    members,
    taken,
    functionRefSignature,
    checker,
    absent,
    paramAcceptsUndefined,
    isDynamicElement,
    acceptsUndefinedElement,
    boxLanes,
    escapeUnboxable,
}: SettleFacts): void {
    const { nodes } = flow;
    for (const fn of closedMethodClosures)
        if (closedOnlyOnEscaped(fn) && !boxable(fn))
            escape(
                fn,
                "tagged closure for closed-set interface method dispatch",
            );
    for (const [closureCall, fns] of closureValueCalls) {
        const anyEscaped =
            fns.some((fn) => !isCandidate(fn) || escaped.has(find(fn))) ||
            (closureCall.callee.kind === "value" &&
                readBoxed(closureCall.callee.value));
        if (!anyEscaped) {
            const root = find(fns[0]!);
            if (
                !isFunction(root) ||
                members(root).filter(isFunction).length <= 1
            )
                continue;
            const fnsInRoot = members(root).filter(isFunction);
            taken.set(
                closureCall.arguments,
                Math.max(...fns.map((fn) => fn.parameters.length)),
            );
            const sig = functionRefSignature(root);
            // Whether each value given may be undefined, those of a tuple
            // spread one by one.
            const spreads = closureCall.arguments.some((a) => a.spread);
            const given = closureCall.arguments.flatMap(
                ({ value: arg, spread }): boolean[] => {
                    const lanes = spread
                        ? spreadLanes(checker, arg.type)
                        : undefined;
                    if (lanes)
                        return lanes.map(
                            ({ type, optional }) =>
                                optional ||
                                absentOf(type) === "undefined" ||
                                absentOf(type) === "both",
                        );
                    // What it is before the program says it is there.
                    const { type } = unview(arg);
                    return [
                        absent(arg) ||
                            (type.flags &
                                (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !==
                                0 ||
                            absentOf(type) === "undefined" ||
                            absentOf(type) === "both",
                    ];
                },
            );
            const callOk =
                sig !== undefined &&
                !(spreads && given.length > sig.parameters.length) &&
                sig.parameters.every((param, index) => {
                    // Only the closures this call reaches are given anything.
                    const taking = fns.filter(
                        (fn) => index < fn.parameters.length,
                    );
                    const allAcceptUndefined = taking.every((fn) =>
                        paramAcceptsUndefined(fn.parameters[index]!),
                    );
                    // An object's reference is null where it is absent.
                    const held =
                        param.kind === "optional" ? param.value : param;
                    const reference =
                        held.kind === "group" && isLayout(held.group);
                    if (index < given.length)
                        return !(
                            !allAcceptUndefined &&
                            !reference &&
                            !isDynamicElement(param) &&
                            acceptsUndefinedElement(param) &&
                            given[index]
                        );
                    return (
                        taking.length === 0 ||
                        (allAcceptUndefined &&
                            (acceptsUndefinedElement(param) || reference))
                    );
                });
            if (callOk) {
                boxLanes(fnsInRoot, sig);
                continue;
            }
            escape(
                root,
                `multi-closure call incompatible with FunctionRef at ${site(closureCall.node)}`,
            );
        }
        const at = site(closureCall.node);
        for (const argument of closureCall.arguments)
            escapeUnboxable(
                nodes.get(argument.value),
                `argument of escaped closure call at ${at}`,
            );
        escapeUnboxable(
            nodes.get(closureCall),
            `result of escaped closure call at ${at}`,
        );
    }
}

/** A set of natives is asked only for natives of its own members' group. */
function settleSetQueries({
    setQueries,
    holds,
    isCandidate,
    escaped,
    find,
    useGenerically,
    elementKind,
    mayQuery,
    escape,
    untracked,
}: SettleFacts): void {
    for (const [receiver, arg] of setQueries) {
        const sets = holds(receiver).flatMap((each) =>
            isSetSite(each)
                ? each
                : isMapSite(each) && each.keys
                  ? each.keys
                  : [],
        );
        if (
            sets.some((each) => !isCandidate(each) || escaped.has(find(each)))
        ) {
            useGenerically(
                arg,
                `queried on a dynamic collection at ${site(arg.node)}`,
            );
            continue;
        }
        for (const set of sets) {
            const root = find(set);
            if (escaped.has(root) || !isSetSite(root)) continue;
            const elem = elementKind(root);
            if (elem?.kind === "held") {
                if (!mayQuery(elem.representation, arg))
                    escape(
                        set,
                        `queried with a value of another kind at ${site(arg.node)}`,
                    );
                continue;
            }
            if (elem?.kind !== "group") continue;
            const argHeld = holds(arg);
            if (
                argHeld.length === 0 ||
                untracked(arg) ||
                argHeld.some(
                    (each) => !isCandidate(each) || find(each) !== elem.group,
                )
            )
                escape(
                    set,
                    `queried with a value outside its native member group at ${site(arg.node)}`,
                );
        }
    }
}

/**
 * What a literal's spreads and `Object.assign` copy: native fields into
 * native ones, else each by its name.
 */
function settleSpreads({
    flow,
    isCandidate,
    find,
    escaped,
    spreadableRoots,
    members,
    fieldNames,
    lacked,
    placeStores,
    spreadCopies,
    unsetFields,
    unescaped,
    boxable,
    slotsNamed,
    storedFields,
    boxPlace,
    escapeAll,
    holds,
    variantPlaces,
    placeTypes,
    checker,
    useGenerically,
    readBoxed,
    untracked,
    escape,
    undecided,
    assignCopies,
}: SettleFacts): void {
    const { fields, nodes, spreads, fieldsOf } = flow;
    // An object spread into a literal: native together, or a boxable
    // native struct / dictionary spread directly into a dynamic literal.
    const canSpreadNativelyIntoDynamic = (each: Allocation): boolean => {
        if (!isCandidate(each)) return false;
        const root = find(each);
        if (escaped.has(root)) return false;
        if (spreadableRoots.has(root)) return true;
        const compute = (): boolean => {
            if (isLayout(each)) {
                const groupLayouts = members(root).filter(isLayout);
                if (
                    groupLayouts.length === 0 ||
                    !groupLayouts.every(
                        (layout) =>
                            layout.kind === "literal" &&
                            !hasHiddenField(layout),
                    )
                )
                    return false;
                const ordered = fieldNames(groupLayouts);
                if (
                    !groupLayouts.every((layout) =>
                        followsOrder(
                            layout.fields.map((f) => f.name),
                            ordered,
                        ),
                    )
                )
                    return false;
                const fieldNameSets = new Map<IrLayout, Set<string>>();
                for (const layout of groupLayouts)
                    fieldNameSets.set(
                        layout,
                        new Set(layout.fields.map((f) => f.name)),
                    );
                for (const name of ordered) {
                    const isLacked = lacked(groupLayouts, name);
                    for (const layout of groupLayouts) {
                        const slot = fields.get(`${layout.id}.${name}`);
                        if (
                            isLacked &&
                            slot !== undefined &&
                            ((!fieldNameSets.get(layout)!.has(name) &&
                                ((placeStores.get(slot)?.length ?? 0) > 0 ||
                                    (spreadCopies.get(slot)?.length ?? 0) >
                                        0)) ||
                                ((unsetFields.get(layout)?.has(name) ??
                                    false) &&
                                    (placeStores.get(slot)?.length ?? 0) > 0))
                        )
                            return false;
                        if (
                            slot?.values.some(
                                (v) => unescaped(v) && !boxable(v),
                            )
                        )
                            return false;
                    }
                }
                return true;
            }
            if (isDictionarySite(each)) {
                const dicts = members(root).filter(isDictionarySite);
                return (
                    dicts.length > 0 &&
                    dicts.every(
                        (d) =>
                            !d.element.values.some(
                                (v) => unescaped(v) && !boxable(v),
                            ),
                    )
                );
            }
            return false;
        };
        const result = compute();
        if (result) spreadableRoots.add(root);
        return result;
    };
    const isSpreadWrapper = (expr: IrExpression): boolean => {
        const raw = unview(expr);
        return (
            raw.kind === "conditional" ||
            (raw.kind === "logical" &&
                (raw.operator === "&&" || raw.operator === "??"))
        );
    };
    /**
     * A field of `target` copying one `source` holds dynamically holds
     * what it is given boxed.
     */
    const copyFields = (
        target: Allocation,
        source: IrExpression,
        leftOut: (name: string) => boolean = () => false,
    ): void => {
        const into = find(target);
        let at: string | undefined;
        for (const root of layoutRoots(source)) {
            if (escaped.has(root)) continue;
            for (const [name, values] of storedFields(root)) {
                if (
                    leftOut(name) ||
                    (values.length > 0 &&
                        values.every(
                            (each) =>
                                isCandidate(each) && !escaped.has(find(each)),
                        ))
                )
                    continue;
                const slots = slotsNamed(into, name);
                if (slots.length === 0) continue;
                const why = `field ${name} receives a dynamic copy at ${(at ??= site(source.node))}`;
                for (const slot of slots) boxPlace(slot, why);
            }
        }
    };
    const escapeSpreadSubtree = (expr: IrExpression, why: string): void => {
        escapeAll(holds(expr), why);
        const raw = unview(expr);
        if (raw.kind === "conditional") {
            escapeSpreadSubtree(raw.then, why);
            escapeSpreadSubtree(raw.otherwise, why);
        } else if (
            raw.kind === "logical" &&
            (raw.operator === "&&" || raw.operator === "??")
        ) {
            escapeSpreadSubtree(raw.left, why);
            escapeSpreadSubtree(raw.right, why);
        }
    };
    const escapeDynamicSpreadExpr = (expr: IrExpression, why: string): void => {
        const raw = unview(expr);
        if (raw.kind === "conditional") {
            escapeDynamicSpreadExpr(raw.then, why);
            escapeDynamicSpreadExpr(raw.otherwise, why);
            return;
        }
        if (raw.kind === "logical" && raw.operator === "&&") {
            escapeDynamicSpreadExpr(raw.right, why);
            return;
        }
        if (raw.kind === "logical" && raw.operator === "??") {
            if (isSpreadWrapper(raw.left)) escapeSpreadSubtree(raw.left, why);
            else escapeDynamicSpreadExpr(raw.left, why);
            escapeDynamicSpreadExpr(raw.right, why);
            return;
        }
        const place = nodes.get(expr);
        if (place && variantPlaces.has(place)) {
            const placeType = placeTypes.get(place);
            if (
                !placeType ||
                primitiveUnionMembers(checker, placeType).length > 0
            ) {
                useGenerically(expr, why);
                return;
            }
        }
        if (!holds(expr).every(canSpreadNativelyIntoDynamic))
            useGenerically(expr, why);
    };
    const isDynamicSource = (source: IrExpression): boolean =>
        readBoxed(source) ||
        holds(source).some(
            (each) => !isCandidate(each) || escaped.has(find(each)),
        );
    /** The groups of the plain objects `source` holds, each once. */
    const layoutRoots = (source: IrExpression): ReadonlySet<Native> =>
        new Set(holds(source).filter(isLayout).map(find));
    for (const [{ layout: target }, branches, member] of spreads) {
        const whole = member.value;
        const named = new Set(fieldsOf(target));
        for (const source of branches) {
            const sources = holds(source);
            // An object held dynamically gives each field by its name,
            // where its type tells them.
            if (!isCandidate(target) || escaped.has(find(target))) continue;
            const other = sources.find(
                (each) => !isLayout(each) && !isJsonSite(each),
            );
            // A copy of what a type tells nothing of has its fields
            // under no name of the literal's.
            const unnamed = sources
                .filter(isLayout)
                .flatMap(fieldsOf)
                .find(
                    (name) =>
                        !leavesOut(member, name) &&
                        !named.has(getterProperty(name) ?? name),
                );
            const why =
                sources.length === 0 || untracked(source)
                    ? "a value the analysis does not follow"
                    : other
                      ? describeAllocation(other)
                      : unnamed !== undefined
                        ? `an object whose field ${unnamed} the literal does not name`
                        : !isDynamicSource(source) && !sources.some(isJsonSite)
                          ? undefined
                          : tellsNoFields(checker, source.type)
                            ? "an object known at run time alone whose type names no fields"
                            : sources.some(
                                    (each) =>
                                        isLayout(each) &&
                                        each.kind !== "literal",
                                )
                              ? "an instance held dynamically"
                              : undefined;
            if (why)
                escape(
                    target,
                    `given a spread of ${why} at ${site(source.node)}`,
                );
        }
        if (!isCandidate(target) || escaped.has(find(target))) {
            const why = `spread into an object held dynamically at ${site(target.site)}`;
            escapeDynamicSpreadExpr(whole, why);
            if (!(branches.length === 1 && branches[0] === whole))
                for (const source of branches)
                    escapeDynamicSpreadExpr(source, why);
        } else {
            for (const source of branches)
                copyFields(target, source, (name) => leavesOut(member, name));
        }
    }
    // `Object.assign(target, ...sources)` copies natively where all its operands are native, else by name.
    const assignOperandAlive = (expr: IrExpression): boolean => {
        const held = holds(expr);
        if (
            held.length === 0 ||
            !held.every(
                (each) =>
                    isLayout(each) &&
                    isCandidate(each) &&
                    !escaped.has(find(each)),
            )
        )
            return false;
        const exprNode = nodes.get(expr);
        if (exprNode && variantPlaces.has(exprNode)) return false;
        const r = unview(expr);
        if (r.kind === "element" && !r.optional) {
            const arrays = holds(r.object);
            if (
                arrays.length > 0 &&
                arrays.every(
                    (each) =>
                        isArraySite(each) &&
                        isCandidate(each) &&
                        !escaped.has(find(each)) &&
                        !undecided(each.element) &&
                        each.element.values.length > 0 &&
                        each.element.values.every(
                            (v) =>
                                isLayout(v) &&
                                isCandidate(v) &&
                                !escaped.has(find(v)),
                        ),
                ) &&
                primitiveUnionMembers(checker, expr.type).length === 0
            )
                return true;
        }
        return !untracked(expr);
    };
    for (const [target, sources] of assignCopies) {
        const operands = [target, ...sources];
        if (operands.every(assignOperandAlive)) {
            for (const held of holds(target))
                for (const source of sources) copyFields(held, source);
        } else
            for (const operand of operands)
                useGenerically(
                    operand,
                    `Object.assign with a dynamic target or source at ${site(operand.node)}`,
                );
    }
}

/**
 * What is spread into a dynamic array, or copied into a typed one, is read
 * as it is held.
 */
function settleElementCopies({
    elementSpreads,
    escaped,
    find,
    converted,
    useGenerically,
    typedCopies,
    holds,
    isCandidate,
    escapeAll,
}: SettleFacts): void {
    // What is spread into a dynamic array is read as a dynamic iterable.
    for (const { target, value } of elementSpreads)
        if (escaped.has(find(target)) || converted.has(target))
            useGenerically(
                mapIteration(value)?.receiver ?? value,
                `spread into an array held dynamically at ${site(target.node)}`,
            );
    for (const [target, source] of typedCopies) {
        const copied = [...holds(target), ...holds(source)];
        if (
            holds(target).length === 0 ||
            holds(source).length === 0 ||
            copied.some((each) => !isCandidate(each) || escaped.has(find(each)))
        )
            escapeAll(copied, "a typed array copied to or from a dynamic one");
    }
}

/** What is compared with a dynamic value is boxed. */
function settleComparisons({
    flow,
    representation,
    holds,
    isCandidate,
    escaped,
    find,
    equalityPairs,
    escapeUnboxable,
    comparedFunctions,
}: SettleFacts): void {
    const { nodes } = flow;
    const isDynamicValueSide = (expr: IrExpression): boolean => {
        const kind = representation(expr).kind;
        if (
            kind === "number" ||
            kind === "string" ||
            kind === "boolean" ||
            kind === "bigint" ||
            kind === "void"
        )
            return false;
        const at = expr.kind === "view" ? expr.value : expr;
        if (
            at.kind === "constant" &&
            (at.value === null || at.value === undefined)
        )
            return false;
        const held = holds(expr);
        return (
            held.length === 0 ||
            held.some((each) => !isCandidate(each) || escaped.has(find(each)))
        );
    };
    for (const [left, right] of equalityPairs) {
        const leftHeld = holds(left);
        const rightHeld = holds(right);
        for (const [operand, other] of [
            [left, right],
            [right, left],
        ] as const)
            if (holds(operand).length > 0 && isDynamicValueSide(other))
                escapeUnboxable(
                    nodes.get(operand),
                    `compared against a dynamic value at ${site(operand.node)}`,
                );
        if (!isNullishConstant(left) && !isNullishConstant(right))
            for (const each of [...leftHeld, ...rightHeld])
                if (isFunction(each)) comparedFunctions.add(each);
    }
}

/**
 * A closure is native where those of its group share one signature and no
 * cell of it holds it.
 */
function settleClosures({
    flow,
    closureCandidates,
    escaped,
    find,
    closedMethodOnly,
    neverCalledDynamically,
    calledDynamically,
    members,
    functionRefSignature,
    escape,
    nonSelfReaching,
    reachesItself,
    globals,
    opaque,
    reachesGroup,
    holds,
    boxPlace,
}: SettleFacts): void {
    const { nodes } = flow;
    const checkedGroups = new Set<Native>();
    for (const fn of closureCandidates)
        if (escaped.has(find(fn))) {
            if (!closedMethodOnly.has(fn) && !neverCalledDynamically.has(fn))
                calledDynamically(fn, "a closure held dynamically");
        } else {
            // One of a group answers for the others.
            const root = find(fn);
            if (checkedGroups.has(root)) continue;
            checkedGroups.add(root);
            const groupFns = members(root).filter(isFunction);
            if (groupFns.length > 1) {
                if (
                    isFunction(root) &&
                    functionRefSignature(root) === undefined
                )
                    escape(
                        root,
                        "closures held together have incompatible signatures",
                    );
            } else if (!nonSelfReaching.has(fn)) {
                // A closure its own cells hold is held boxed there.
                for (const cell of reachesItself(fn) ? fn.captures : [])
                    if (
                        !globals.has(cell) &&
                        !opaque.has(nodes.get(cell)!) &&
                        reachesGroup(root, holds(cell), true)
                    )
                        boxPlace(
                            nodes.get(cell),
                            `a cell of ${fn.name || "a closure"} (${site(fn.declaration)}), which it reaches`,
                        );
                if (reachesItself(fn))
                    escape(fn, "a closure its own cells hold");
                else nonSelfReaching.add(fn);
            }
        }
}

/** What a callback called dynamically takes and returns is dynamic. */
function settleCallbacks({
    flow,
    callbackCalls,
    nativeReceiver,
    isCandidate,
    escaped,
    find,
    calledDynamically,
    escapeAll,
    holds,
    nativePromiseThenCalls,
    untracked,
    readBoxed,
    escape,
}: SettleFacts): void {
    const { nodes } = flow;
    // A callback an operation spelled generically calls is called
    // dynamically: what it takes and returns is dynamic.
    for (const [call, callback] of callbackCalls) {
        const callee = call.callee;
        const generic =
            callee.kind === "intrinsic" && callee.receiver
                ? !nativeReceiver(callee.receiver)
                : [...(nodes.get(call)?.values ?? [])].some(
                      (each) => !isCandidate(each) || escaped.has(find(each)),
                  ) || !nodes.get(call)?.values.length;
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
    for (const [promiseExpr, fulfilledExpr] of nativePromiseThenCalls) {
        const fulfilledFuncs = holds(fulfilledExpr);
        const fulfilledEscaped =
            absentOf(fulfilledExpr.type) !== "none" ||
            untracked(fulfilledExpr) ||
            fulfilledFuncs.length === 0 ||
            readBoxed(fulfilledExpr) ||
            fulfilledFuncs.some(
                (each) => !isFunction(each) || escaped.has(find(each)),
            );
        if (fulfilledEscaped) {
            for (const each of holds(promiseExpr))
                if (isPromiseSite(each) && each.element.values.length > 0)
                    escape(each, "its .then handler is held dynamically");
        }
        if (untracked(promiseExpr))
            escapeAll(
                holds(promiseExpr),
                "a promise receiver held with an untracked value",
            );
    }
}

/** What an escaped allocation holds is held dynamically. */
function propagateEscapes({
    flow,
    all,
    escaped,
    find,
    propagatedEscaped,
    escape,
    reasons,
    boxPlace,
    promiseSitesByFunction,
    fieldsByLayoutId,
}: SettleFacts): void {
    const { mapSites, returns } = flow;
    for (const native of all) {
        if (!escaped.has(find(native)) || propagatedEscaped.has(native))
            continue;
        propagatedEscaped.add(native);
        // A map and its keys are held together.
        if (isMapSite(native) && native.keys)
            escape(native.keys, reasons.get(find(native))!);
        else if (isSetSite(native) && native.keys)
            escape(
                mapSites.get(native.node)!,
                `its keys: ${reasons.get(find(native))!}`,
            );
        const holder = `held by ${describeAllocation(find(native))}, held dynamically`;
        if (
            isArraySite(native) ||
            isMapSite(native) ||
            isDictionarySite(native) ||
            isSetSite(native) ||
            isTypedSite(native)
        )
            boxPlace(native.element, holder);
        else if (isPromiseSite(native)) {
            boxPlace(native.element, holder);
            if (!native.function) continue;
            boxPlace(returns.get(native.function), holder);
            for (const sibling of promiseSitesByFunction.get(native.function) ??
                [])
                escape(sibling, holder);
        } else if (isLayout(native)) {
            const list = fieldsByLayoutId.get(native.id);
            if (list) for (const place of list) boxPlace(place, holder);
        }
    }
}

/**
 * A place of several kinds is a variant where its type names each and all
 * are native.
 */
function settleVariantPlaces({
    flow,
    variantPlaces,
    isCandidate,
    escaped,
    find,
    boxPlace,
    placeTypes,
    checker,
}: SettleFacts): void {
    const { fieldsOf } = flow;
    for (const place of variantPlaces) {
        const vals = place.values;
        if (vals.length === 0) continue;
        if (
            vals.some((each) => !isCandidate(each) || escaped.has(find(each)))
        ) {
            boxPlace(place, "held in a variant with a value held dynamically");
            continue;
        }
        const placeType = placeTypes.get(place);
        if (placeType) {
            if (
                (placeType.flags &
                    (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !==
                0
            ) {
                boxPlace(
                    place,
                    "held in a variant whose type is any or unknown",
                );
                continue;
            }
            const membersOfType = unionMembers(placeType).filter(
                (m) =>
                    (m.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) ===
                    0,
            );
            const covered = membersOfType.every((member) => {
                const prims = primitiveUnionMembers(checker, member);
                if (prims.length > 0) return true;
                return vals.some((alloc) =>
                    matchesNarrowedType(checker, alloc, member, fieldsOf),
                );
            });
            if (!covered) {
                boxPlace(
                    place,
                    "held in a variant whose type admits an untracked value",
                );
            }
        }
    }
}

/** A container is native where its elements are of one native kind. */
function settleContainers({
    joinCalls,
    holds,
    isCandidate,
    find,
    escaped,
    elementKind,
    useGenerically,
    allRoots,
    reachesItself,
    escape,
    tupleOf,
    noElementKind,
    members,
    comparedFunctions,
    promiseElementKind,
}: SettleFacts): void {
    for (const receiver of joinCalls)
        for (const held of holds(receiver)) {
            if (!isArraySite(held) || !isCandidate(held)) continue;
            const root = find(held);
            if (escaped.has(root) || !isArraySite(root)) continue;
            const elem = elementKind(root);
            const joinable =
                (elem?.kind === "group" && isJsonSite(elem.group)) ||
                (elem?.kind === "held" &&
                    (elem.representation.kind === "number" ||
                        elem.representation.kind === "string" ||
                        elem.representation.kind === "boolean" ||
                        elem.representation.kind === "json" ||
                        (elem.representation.kind === "variant" &&
                            elem.representation.members.every(
                                (m) => primitiveKindOf(m) !== undefined,
                            ))));
            if (!joinable)
                useGenerically(
                    receiver,
                    `joined with non-primitive elements at ${site(receiver.node)}`,
                );
        }
    for (const root of allRoots) {
        if (isElementSite(root) && !escaped.has(root)) {
            if (isSetSite(root) && reachesItself(root)) {
                escape(root, "a set holding itself");
                continue;
            }
            if (tupleOf(root) !== undefined) continue;
            const element = elementKind(root);
            if (!element) {
                escape(
                    root,
                    `its elements are of no one native kind: ${noElementKind.get(root)?.() ?? "a cycle"}`,
                );
            } else if (element.kind === "group" && escaped.has(element.group))
                escape(root, "its elements are held dynamically");
            else if (
                element.kind === "optional" &&
                element.value.kind === "group" &&
                escaped.has(element.value.group)
            )
                escape(root, "its elements are held dynamically");
            else if (element.kind === "variant") {
                if (reachesItself(root))
                    escape(root, "a variant array holding itself");
                else if (
                    element.members.some(
                        (m) => m.kind === "group" && escaped.has(m.group),
                    )
                )
                    escape(root, "its variant elements are held dynamically");
            } else if (isSetSite(root) && element.kind === "group") {
                if (isFunction(element.group))
                    for (const fn of members(element.group))
                        comparedFunctions.add(fn as IrFunction);
                else if (
                    isPromiseSite(element.group) ||
                    isJsonSite(element.group)
                )
                    escape(root, "its elements have no native set identity");
            }
        } else if (isPromiseSite(root) && !escaped.has(root)) {
            if (reachesItself(root)) {
                escape(root, "a promise holding itself");
                continue;
            }
            const element = promiseElementKind(root);
            if (!element) {
                escape(root, "its settled value is of no one native kind");
            } else if (element.kind === "group" && escaped.has(element.group))
                escape(root, "its settled value is held dynamically");
        }
    }
}

/** The native form of each group left. */
function describeSettledGroups({
    all,
    members,
    escaped,
    find,
    promiseSitesByFunction,
    closedNativeAsync,
    functionRefSignature,
    promiseElementKind,
    isDynamicElement,
    tupleOf,
    tupleType,
    elementKind,
    checker,
    program,
    flow,
}: Known &
    GroupMembers &
    OpenFields &
    ClosedCalls &
    ClosureSignatures &
    ClosureValues &
    ElementKinds) {
    const { nativeAsync, awaitedOnly } = flow;
    const groups = new Map<Allocation, Allocation>();
    for (const native of all)
        if (!escaped.has(find(native))) groups.set(native, find(native));
    const settledAsync = new Set<IrFunction>();
    for (const fn of nativeAsync) {
        const calls = promiseSitesByFunction.get(fn);
        if (!calls || calls.length === 0) {
            if (awaitedOnly.has(fn)) settledAsync.add(fn);
        } else if (calls.every((ps) => !escaped.has(find(ps)))) {
            settledAsync.add(fn);
        }
    }
    for (const fn of closedNativeAsync) settledAsync.add(fn);
    const functionRefs = new Map<
        IrFunction,
        {
            readonly id: number;
            readonly parameters: readonly NativeElement[];
            readonly result: NativeElement;
        }
    >();
    for (const root of new Set(groups.values()))
        if (isFunction(root) && members(root).filter(isFunction).length > 1) {
            const sig = functionRefSignature(root);
            if (sig)
                functionRefs.set(root, {
                    id: functionRefs.size,
                    parameters: sig.parameters,
                    result: sig.result,
                });
        }
    const refineFunctionRefs = (): boolean => {
        let refined = false;
        for (const [root, held] of functionRefs) {
            const lanes = [...held.parameters, held.result];
            const found =
                lanes.some(isDynamicElement) && functionRefSignature(root);
            if (!found) continue;
            const lane = (
                was: NativeElement,
                is: NativeElement,
            ): NativeElement =>
                isDynamicElement(was) && is.kind === "held" ? is : was;
            const parameters = held.parameters.map((each, index) =>
                lane(each, found.parameters[index]!),
            );
            const result = lane(held.result, found.result);
            if (
                [...parameters, result].every((each, index) =>
                    isDynamicElement(lanes[index]!)
                        ? isDynamicElement(each)
                        : true,
                )
            )
                continue;
            functionRefs.set(root, { id: held.id, parameters, result });
            refined = true;
        }
        return refined;
    };
    const promises = new Map<PromiseSite, NativeElement>();
    for (const root of new Set(groups.values()))
        if (isPromiseSite(root)) {
            const elem = promiseElementKind(root);
            if (elem) promises.set(root, elem);
        }
    const elements = new Map<ElementSite, NativeElement>();
    // Each tuple group's struct, of the fields its tuple type names.
    const tuples = new Map<ArraySite, IrLayout>();
    for (const root of new Set(groups.values()))
        if (isElementSite(root)) {
            if (isArraySite(root) && tupleOf(root) !== undefined) {
                const types = boundedTupleElements(checker, tupleType(root)!)!;
                tuples.set(root, {
                    id: program.layouts.length + tuples.size,
                    site: root.node,
                    kind: "literal",
                    fields: types.map((each, index) => ({
                        name: String(index),
                        type: each.type,
                    })),
                });
            } else {
                const element = elementKind(root);
                if (element) elements.set(root, element);
            }
        }
    return {
        groups,
        settledAsync,
        functionRefs,
        refineFunctionRefs,
        promises,
        elements,
        tuples,
    };
}
type SettledForms = ReturnType<typeof describeSettledGroups>;

/**
 * The fields of each struct, and the groups whose objects keep their keys or
 * may be read from plain data.
 */
function describeStructs({
    checker,
    engineObjects,
    bakedVideos,
    flow,
    representation,
    groups,
    elements,
    tuples,
    placeStores,
    spreadCopies,
    tupleLengths,
    untrackedPlaces,
    opaque,
    variantPlaces,
    holds,
    readsData,
    isCandidate,
    find,
    fieldNames,
    lacked,
    givenUndefined,
    members,
    parsedPlaces,
    places,
    madeKeys,
    answered,
    askedForKeys,
    assignCopies,
    layoutsByRoot,
}: Known &
    SettledForms &
    PlaceStores &
    GroupMembers &
    MixedPlaces &
    LiteralKeys &
    Answers &
    NativeUsesResult & {
        readonly layoutsByRoot: Map<Allocation, IrLayout[]>;
    }) {
    const { nodes, fields, spreads } = flow;
    const resolveStructFields = () =>
        resolveNativeStructFields({
            checker,
            engineObjects,
            bakedVideos,
            nodes,
            fields,
            groups,
            elements,
            tuples,
            placeStores,
            spreadCopies,
            parsedTypes: flow.parsedTypes,
            storedUnfollowed: flow.storedUnfollowed,
            tupleLengths,
            untrackedPlaces,
            opaque: opaque.all,
            variantPlaces,
            representation,
            isCandidate,
            find,
            holds,
            members,
            fieldNames,
            readsLacked: flow.readsLacked,
            lacked,
            givenUndefined,
        });
    // The groups an object of parsed JSON is one of: its keys are the document's.
    const parsedRoots = new Set(
        [...parsedPlaces.keys()].flatMap((place) =>
            place.values.flatMap((each) =>
                isLayout(each) && isCandidate(each) ? [find(each)] : [],
            ),
        ),
    );
    // The groups plain data may be read as, and those of what their objects
    // hold: data gives their fields what no store of the program does.
    const dataRoots = new Set<Allocation>();
    const readAsData = (value: Allocation): void => {
        if (!isCandidate(value) || !groups.has(value)) return;
        const root = find(value);
        if (dataRoots.has(root)) return;
        dataRoots.add(root);
        for (const each of members(root)) {
            const held = isLayout(each)
                ? fieldNames([each]).flatMap(
                      (name) => fields.get(`${each.id}.${name}`) ?? [],
                  )
                : isElementSite(each)
                  ? [each.element]
                  : [];
            for (const place of held) place.values.forEach(readAsData);
        }
    };
    for (const place of new Set([...nodes.values(), ...places]))
        if (parsedPlaces.has(place) || (place.unknown && readsData(place)))
            place.values.forEach(readAsData);
    for (const value of groups.keys())
        if (isLayout(value) && value.data) readAsData(value);
    /** Whether only each object of a literal group tells its keys: not its fields, set or not, in their order. */
    const untoldKeys = (layouts: readonly IrLayout[]): boolean => {
        const order = fieldNames(layouts);
        return (
            layouts.every((layout) => layout.kind === "literal") &&
            (layouts.some((layout) => {
                if (layout.data || parsedRoots.has(find(layout))) return true;
                const made = madeKeys(layout)?.map((each) => each.name);
                const stored = [...(flow.storedNames.get(layout) ?? [])];
                const after = stored.filter((name) => !made?.includes(name));
                const gone = flow.removed.get(layout);
                // Of two stored after it is made, either may be the first.
                return (
                    !made ||
                    after.length > 1 ||
                    // One removed is stored back as the last.
                    (gone && stored.some((name) => gone.has(name))) ||
                    !followsOrder([...made, ...after], order)
                );
            }) ||
                order.some(
                    (name) =>
                        lacked(layouts, name) && givenUndefined(layouts, name),
                ))
        );
    };
    // The literal groups whose objects keep their keys (`IrNativeStruct.keyed`):
    // those dynamic code reads or an operation asks, and those a spread or an
    // `Object.assign` copies into them.
    const keyedRoots = new Set<Allocation>();
    const keepKeys = (root: Allocation): void => {
        if (!keyedRoots.has(root) && untoldKeys(layoutsByRoot.get(root) ?? []))
            keyedRoots.add(root);
    };
    for (const [root, layouts] of layoutsByRoot)
        if (
            layouts.some(
                (layout) => answered.has(layout) || askedForKeys.has(layout),
            )
        )
            keepKeys(root);
    for (let size = -1; size !== keyedRoots.size;) {
        size = keyedRoots.size;
        for (const [{ layout }, branches] of spreads)
            if (keyedRoots.has(find(layout)))
                for (const copied of branches.flatMap(holds))
                    if (isLayout(copied)) keepKeys(find(copied));
        for (const [target, sources] of assignCopies)
            if (holds(target).some((held) => keyedRoots.has(find(held))))
                for (const copied of sources.flatMap(holds))
                    if (isLayout(copied)) keepKeys(find(copied));
    }
    const structFields = resolveStructFields();
    return { resolveStructFields, dataRoots, keyedRoots, structFields };
}
type StructFields = ReturnType<typeof describeStructs>;

/**
 * The locals a caller the analysis does not follow may give a value, and
 * what the containers iterated or copied give.
 */
function findUnsealedLocals({
    unsealedFunctions,
    crossing,
    program,
    closedMethodOnly,
    neverCalledDynamically,
    elementCopies,
}: DynamicCalls &
    Answers &
    NativeInput &
    ClosedCalls &
    DynamicCallees &
    ElementCopies) {
    // Compute sealed closed method calls after the escape fixpoint:
    // a receiver is sealed only when every possible value entering it came through
    // tracked allocations and no escaped/leaked object or untracked caller can feed it.
    const unsealedParamsOf = new Set([...unsealedFunctions, ...crossing]);
    for (const cls of program.classes) {
        if (cls.construct) unsealedParamsOf.add(cls.construct);
        for (const method of cls.methods.values())
            if (
                !closedMethodOnly.has(method) &&
                !neverCalledDynamically.has(method)
            )
                unsealedParamsOf.add(method);
        for (const acc of cls.accessors.values()) {
            if (acc.get) unsealedParamsOf.add(acc.get);
            if (acc.set) unsealedParamsOf.add(acc.set);
        }
    }
    const inherentlyUnsealedLocals = new Set<IrLocal>();
    const unsealedLocals = new Set<IrLocal>();
    const forOfByLocal = new Map<
        IrLocal,
        (IrStatement & { kind: "for-of" })[]
    >();
    const enclosingFunction = new Map<IrExpression, IrFunction>();
    // `sealedElementContainer` rejects a container given the elements of an
    // unsealed or untracked one, by the container given them.
    const copiesInto = new Map<Allocation, (typeof elementCopies)[number][]>();
    for (const copy of elementCopies)
        memo(copiesInto, copy.target, () => []).push(copy);
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expr) => {
                if (expr.kind === "this") enclosingFunction.set(expr, fn);
                if (
                    expr.kind === "closure" &&
                    !neverCalledDynamically.has(expr.function) &&
                    !closedMethodOnly.has(expr.function)
                )
                    unsealedParamsOf.add(expr.function);
                else if (
                    expr.kind === "call" &&
                    expr.callee.kind === "function" &&
                    expr.arguments.some((a) => a.spread)
                )
                    unsealedParamsOf.add(expr.callee.function);
                else if (
                    expr.kind === "call" &&
                    expr.callee.kind === "super-method" &&
                    expr.arguments.some((a) => a.spread)
                ) {
                    const method = classMethod(
                        expr.callee.class,
                        expr.callee.name,
                    );
                    if (method) unsealedParamsOf.add(method);
                }
            },
            (stmt) => {
                if (stmt.kind === "for-of") {
                    let list = forOfByLocal.get(stmt.local);
                    if (!list) forOfByLocal.set(stmt.local, (list = []));
                    list.push(stmt);
                    unsealedLocals.add(stmt.local);
                } else if (stmt.kind === "for-in") {
                    inherentlyUnsealedLocals.add(stmt.local);
                    unsealedLocals.add(stmt.local);
                } else if (stmt.kind === "try" && stmt.catchLocal) {
                    inherentlyUnsealedLocals.add(stmt.catchLocal);
                    unsealedLocals.add(stmt.catchLocal);
                }
            },
        );
    for (const fn of unsealedParamsOf)
        for (const param of fn.parameters) {
            inherentlyUnsealedLocals.add(param.local);
            unsealedLocals.add(param.local);
        }
    return {
        unsealedParamsOf,
        inherentlyUnsealedLocals,
        unsealedLocals,
        forOfByLocal,
        enclosingFunction,
        copiesInto,
    };
}
type UnsealedLocals = ReturnType<typeof findUnsealedLocals>;

/**
 * The closed method calls whose receiver holds nothing but the layouts they
 * dispatch over.
 */
function sealMethodCalls({
    leakedAllocations,
    closedMethodOnly,
    closedMethodCalls,
    subclassed,
    unnamedCopies,
    undecided,
    untracked,
    holds,
    copiesInto,
    enclosingFunction,
    unsealedLocals,
    unsealedParamsOf,
    forOfByLocal,
    inherentlyUnsealedLocals,
    placeStores,
    spreadCopies,
    checker,
    bakedVideos,
    flow,
    neverCalledDynamically,
    isCandidate,
    escaped,
    find,
    reshapedLayouts,
}: Known &
    ClosedCalls &
    ElementCopies &
    UnsealedLocals &
    PlaceStores &
    DynamicCallees & { readonly reshapedLayouts: Map<IrLayout, string> }) {
    const { nodes, fields, returns } = flow;
    const sealedMethodCalls = new Set<IrExpression>();
    const sealedForOfLocals = new Set<IrLocal>();
    const sealedLayout = (alloc: Allocation): boolean =>
        isLayout(alloc) &&
        !reshapedLayouts.has(alloc) &&
        !leakedAllocations.has(alloc) &&
        (!alloc.class || !subclassed.has(alloc.class));
    const sealedElementContainer = (
        alloc: Allocation,
        allowSet: boolean,
        visiting = new Set<IrFunction>(),
        visitingContainers = new Set<Allocation>(),
    ): boolean => {
        if (!isArraySite(alloc) && !(allowSet && isSetSite(alloc)))
            return false;
        if (
            unnamedCopies.has(alloc) ||
            leakedAllocations.has(alloc) ||
            undecided(alloc.element) ||
            alloc.element.values.length === 0 ||
            !alloc.element.values.every(sealedLayout) ||
            visitingContainers.has(alloc)
        )
            return false;
        visitingContainers.add(alloc);
        const copies = copiesInto.get(alloc) ?? [];
        const depsOk = copies.every(({ value, takesSets }) => {
            const iter = mapIteration(value);
            if (iter && iter.part !== "members") return false;
            const sourceExpr = iter ? iter.receiver : value;
            const sourceAllowSet = iter ? true : takesSets;
            if (
                untracked(sourceExpr) ||
                !receiverIsSealed(sourceExpr, visiting, visitingContainers)
            )
                return false;
            const srcContainers = holds(sourceExpr);
            return (
                srcContainers.length > 0 &&
                srcContainers.every((c) =>
                    sealedElementContainer(
                        c,
                        sourceAllowSet,
                        visiting,
                        visitingContainers,
                    ),
                )
            );
        });
        const storesOk =
            depsOk &&
            (placeStores.get(alloc.element) ?? []).every(
                (store) =>
                    isNullishConstant(unview(store)) ||
                    receiverIsSealed(store, visiting, visitingContainers),
            );
        visitingContainers.delete(alloc);
        return storesOk;
    };
    const receiverIsSealed = (
        expr: IrExpression,
        visiting = new Set<IrFunction>(),
        visitingContainers = new Set<Allocation>(),
    ): boolean => {
        if (primitiveUnionMembers(checker, expr.type).length > 0) return false;
        const exprNode = nodes.get(expr);
        if (exprNode && undecided(exprNode)) return false;
        const r = unview(expr);
        if (r !== expr && primitiveUnionMembers(checker, r.type).length > 0)
            return false;
        if (r.kind === "this") {
            const enclosing = enclosingFunction.get(r);
            const cls = enclosing?.owner;
            return (
                enclosing !== undefined &&
                cls !== undefined &&
                [...cls.methods.values()].includes(enclosing) &&
                !subclassed.has(cls) &&
                !leakedAllocations.has(cls.layout) &&
                !reshapedLayouts.has(cls.layout) &&
                (closedMethodOnly.has(enclosing) ||
                    neverCalledDynamically.has(enclosing))
            );
        }
        if (r.kind === "local") {
            if (
                unsealedLocals.has(r.local) ||
                primitiveUnionMembers(checker, r.local.type).length > 0
            )
                return false;
            const localNode = nodes.get(r.local);
            return (
                localNode !== undefined &&
                !undecided(localNode) &&
                ((placeStores.get(localNode)?.length ?? 0) > 0 ||
                    sealedForOfLocals.has(r.local))
            );
        }
        if (
            r.kind === "new" ||
            r.kind === "object" ||
            r.kind === "object-members" ||
            r.kind === "array"
        )
            return true;
        if (r.kind === "new-intrinsic") {
            const created = holds(r);
            return (
                created.length > 0 &&
                created.every((c) => isArraySite(c) || isSetSite(c))
            );
        }
        if (r.kind === "conditional") {
            const armSealed = (arm: IrExpression): boolean =>
                isNullishConstant(unview(arm)) ||
                receiverIsSealed(arm, visiting, visitingContainers);
            return armSealed(r.then) && armSealed(r.otherwise);
        }
        if (r.kind === "property") {
            if (!receiverIsSealed(r.object, visiting, visitingContainers))
                return false;
            const owners = holds(r.object);
            return (
                owners.length > 0 &&
                owners.every((owner) => {
                    if (
                        !isLayout(owner) ||
                        leakedAllocations.has(owner) ||
                        reshapedLayouts.has(owner)
                    )
                        return false;
                    const unescapedCandidate =
                        isCandidate(owner) && !escaped.has(find(owner));
                    const allowedOwner =
                        unescapedCandidate || owner.kind === "literal";
                    if (!allowedOwner) return false;
                    const slot = fields.get(`${owner.id}.${r.name}`);
                    if (slot === undefined || undecided(slot)) return false;
                    if (
                        (spreadCopies.get(slot)?.length ?? 0) > 0 &&
                        !unescapedCandidate
                    )
                        return false;
                    return true;
                })
            );
        }
        if (
            r.kind === "call" &&
            !r.optional &&
            r.callee.kind === "function" &&
            !r.arguments.some((a) => a.spread)
        ) {
            const callee = r.callee.function;
            if (
                callee.async ||
                callee.generator ||
                callee.parameters.some((p) => p.rest) ||
                unsealedParamsOf.has(callee) ||
                visiting.has(callee)
            )
                return false;
            const retNode = returns.get(callee);
            if (retNode === undefined || undecided(retNode)) return false;
            const retHolds = holds(r);
            if (retHolds.length === 0 || !retHolds.every(sealedLayout))
                return false;
            const retStores = placeStores.get(retNode) ?? [];
            if (retStores.length === 0) return false;
            visiting.add(callee);
            const ok = retStores.every(
                (store) =>
                    isNullishConstant(unview(store)) ||
                    receiverIsSealed(store, visiting, visitingContainers),
            );
            visiting.delete(callee);
            return ok;
        }
        if (r.kind === "element" && !r.optional) {
            if (
                representationOf(checker, r.index.type, bakedVideos).kind !==
                "number"
            )
                return false;
            if (!receiverIsSealed(r.object, visiting, visitingContainers))
                return false;
            const containers = holds(r.object);
            return (
                containers.length > 0 &&
                containers.every((c) =>
                    sealedElementContainer(
                        c,
                        false,
                        visiting,
                        visitingContainers,
                    ),
                )
            );
        }
        return false;
    };
    for (let sealedForOfChanged = true; sealedForOfChanged;) {
        sealedForOfChanged = false;
        for (const [local, stmts] of forOfByLocal) {
            if (
                sealedForOfLocals.has(local) ||
                inherentlyUnsealedLocals.has(local) ||
                primitiveUnionMembers(checker, local.type).length > 0
            )
                continue;
            const localNode = nodes.get(local);
            if (localNode === undefined || undecided(localNode)) continue;
            const allIterablesSealed = stmts.every((stmt) => {
                if (
                    untracked(stmt.iterable) ||
                    !receiverIsSealed(stmt.iterable)
                )
                    return false;
                const containers = holds(stmt.iterable);
                return (
                    containers.length > 0 &&
                    containers.every((c) => sealedElementContainer(c, true))
                );
            });
            if (!allIterablesSealed) continue;
            const explicitStores = placeStores.get(localNode) ?? [];
            if (
                !explicitStores.every(
                    (store) =>
                        isNullishConstant(unview(store)) ||
                        receiverIsSealed(store),
                )
            )
                continue;
            unsealedLocals.delete(local);
            sealedForOfLocals.add(local);
            sealedForOfChanged = true;
        }
    }
    for (const [call, targets] of closedMethodCalls) {
        if (
            targets.length === 0 ||
            call.kind !== "call" ||
            call.callee.kind !== "method"
        )
            continue;
        const recvHolds = holds(call.callee.receiver);
        if (
            recvHolds.length > 0 &&
            receiverIsSealed(call.callee.receiver) &&
            recvHolds.every(sealedLayout)
        )
            sealedMethodCalls.add(call);
    }
    return sealedMethodCalls;
}

/**
 * The one or two closures an open call may reach, called directly where a
 * guard finds them.
 */
function speculateCalls({
    groups,
    functionRefs,
    isCandidate,
    escaped,
    find,
    boxedFunctions,
    holds,
    fieldClosureOwners,
    methodCalls,
    valueCalls,
    closedMethodCalls,
    closedMethodOnly,
    structFields,
    neverCalledDynamically,
    flow,
}: Known &
    SettledForms &
    ProgramCalls &
    ClosedCalls &
    StructFields &
    DynamicCallees) {
    const { fields } = flow;
    // Speculative guarded closure dispatch for open method calls and calls
    // of a function value: purely downstream of representation and escape
    // analysis, never feeding back into `closedMethodClosures`,
    // `closedMethodOnly`, `openMethods` or `leakedAllocations`. Every site
    // keeps its dynamic call (`call_method`, `call`) as fallback.
    const speculativeMethodCalls = new Map<
        IrExpression,
        readonly IrClosedMethodTarget[]
    >();
    const speculativeValueCalls = new Map<
        IrExpression,
        readonly IrClosedMethodTarget[]
    >();
    const speculativeClosures = new Set<IrFunction>();
    // The closures of a group one `FunctionRef` holds are one target.
    const referenceRoot = (fn: IrFunction): IrFunction => {
        const root = groups.get(fn);
        return root && isFunction(root) && functionRefs.has(root) ? root : fn;
    };
    // A site's one or two candidate closures, in id order, are its targets.
    const speculate = (
        calls: Map<IrExpression, readonly IrClosedMethodTarget[]>,
        call: IrExpression,
        closures: ReadonlySet<IrFunction>,
    ): void => {
        const candidates = new Set([...closures].map(referenceRoot));
        if (candidates.size === 0 || candidates.size > 2) return;
        const ordered = [...candidates].sort((a, b) => a.id - b.id);
        calls.set(
            call,
            ordered.map((fn) => ({ kind: "closure", fn })),
        );
        for (const fn of ordered) speculativeClosures.add(fn);
    };
    const eligibleSpeculativeClosure = (
        alloc: Allocation,
    ): alloc is IrFunction =>
        isFunction(alloc) &&
        !alloc.owner &&
        !alloc.async &&
        !alloc.generator &&
        !alloc.parameters.some((p) => p.rest) &&
        (!isCandidate(alloc) ||
            escaped.has(find(alloc)) ||
            boxedFunctions.has(alloc));
    const closuresByPropertyName = new Map<string, Set<IrFunction>>();
    for (const [fn, owners] of fieldClosureOwners) {
        if (!eligibleSpeculativeClosure(fn)) continue;
        for (const { name } of owners) {
            let set = closuresByPropertyName.get(name);
            if (!set) {
                set = new Set<IrFunction>();
                closuresByPropertyName.set(name, set);
            }
            set.add(fn);
        }
    }
    for (const call of methodCalls) {
        if (
            call.callee.kind !== "method" ||
            closedMethodCalls.has(call) ||
            call.optional ||
            call.arguments.some((a) => a.spread)
        )
            continue;
        const name = call.callee.name;
        const candidates = new Set<IrFunction>();
        for (const receiver of holds(call.callee.receiver)) {
            if (!isLayout(receiver)) continue;
            for (const held of fields.get(`${receiver.id}.${name}`)?.values ??
                []) {
                if (eligibleSpeculativeClosure(held)) candidates.add(held);
            }
        }
        speculate(
            speculativeMethodCalls,
            call,
            candidates.size > 0
                ? candidates
                : (closuresByPropertyName.get(name) ?? candidates),
        );
    }
    // A function value's call: the closures its callee holds.
    for (const call of valueCalls)
        if (call.callee.kind === "value")
            speculate(
                speculativeValueCalls,
                call,
                new Set(
                    holds(call.callee.value).filter(eligibleSpeculativeClosure),
                ),
            );
    // A field closure on a native struct whose field degraded to `Value`
    // (e.g. united multi-arity field closures) is invoked dynamically via
    // `bbl::ir::call` in `emit-calls.ts`, so its dynamic Args thunk is live.
    for (const [fn, owners] of fieldClosureOwners) {
        if (
            owners.some(({ layout, name }) => {
                if (!isCandidate(layout) || escaped.has(find(layout)))
                    return false;
                const root = find(layout);
                if (!isLayout(root)) return false;
                const fieldInfo = structFields
                    .get(root)
                    ?.find((each) => each.name === name);
                return !fieldInfo || fieldInfo.kind === "value";
            })
        ) {
            closedMethodOnly.delete(fn);
            neverCalledDynamically.delete(fn);
        }
    }
    return {
        speculativeMethodCalls,
        speculativeValueCalls,
        speculativeClosures,
    };
}
