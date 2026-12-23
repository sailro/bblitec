import ts from "typescript";
import { site } from "./print.js";
import {
    arrayElementType,
    boundedTupleElements,
    presentMembers,
    unionMembers,
} from "../compiler/type-facts.js";
import {
    classMethod,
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
} from "./model.js";
import { walkFunction } from "./walk.js";
import { nativeArrayCallbackIndex } from "./intrinsics.js";
import {
    NATIVE_HANDLE_ARRAY_KINDS,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import {
    reshapeAssignTargets,
    type StorageFlowResult,
} from "./storage-flow.js";
import { checkNativeUses } from "./storage-native-uses.js";
import {
    resolveNativeStructFields,
    type SpreadCopy,
} from "./storage-native-fields.js";
import {
    CALLBACK_RECEIVER_INTRINSICS,
    DATA_VIEW,
    TRACKED_ELEMENT_CALLBACKS,
    absentOf,
    calledFunction,
    classesByDeclaration,
    constantIndex,
    describeAllocation,
    dictionaryValueType,
    directCallback,
    isArraySite,
    isDictionarySite,
    isElementSite,
    isEntriesArraySite,
    isEntriesSite,
    isFunction,
    isJsonSite,
    isLayout,
    isLengthOnlyObject,
    isMapSite,
    isNoOpSpreadSource,
    isPromiseSite,
    isSetSite,
    isTypedSite,
    localClosure,
    mapEntryPairs,
    mapIteration,
    mapMethodCall,
    matchesNarrowedType,
    nativeMapMethod,
    nativeWeakMapMethod,
    primitiveUnionMembers,
    representationOf,
    setMemberType,
    spreadBranches,
    storesValue,
    type Allocation,
    type ArraySite,
    type ElementSite,
    type FlowNode,
    type MapSite,
    type NativeElement,
    type NativeGroups,
    type PromiseSite,
    type SetSite,
    type TypedSite,
} from "./storage-types.js";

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
export function analyzeNativeAllocations(
    program: IrProgram,
    checker: ts.TypeChecker,
    flow: StorageFlowResult,
    representation: (value: IrStored) => IrRepresentation,
    engineObjects: boolean,
    bakedVideos: boolean,
): NativeGroups {
    const {
        awaitedOnly,
        nativeAsync,
        tested,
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
        reshaped,
        spreads,
        field,
        fieldsOf,
        keyedFields,
    } = flow;

    type Native = Allocation;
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
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "class") unfit.add(value.class);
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
        isJsonSite(value) ||
        isPromiseSite(value) ||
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
                    : "read as a value";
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
        layout.fields.map((each) => each.name).join("\0");
    /** The fields of layouts held together, in their first layout's order. */
    const fieldNames = (layouts: readonly IrLayout[]): string[] => [
        ...new Set(
            [...layouts]
                .sort((left, right) => left.id - right.id)
                .flatMap(fieldsOf),
        ),
    ];
    /** Fields that an `object-members` literal may leave unset when constructed. */
    const unsetFields = new Map<IrLayout, Set<string>>();
    /** Whether some of the layouts held together lack field `name` when made. */
    const lacked = (layouts: readonly IrLayout[], name: string): boolean =>
        layouts.some(
            (layout) =>
                !layout.fields.some((each) => each.name === name) ||
                (unsetFields.get(layout)?.has(name) ?? false),
        );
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
    const union = (left: Native, right: Native): boolean => {
        const a = find(left);
        const b = find(right);
        if (a === b) return false;
        parent.set(a, b);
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
    // Flow sets are final and escape is monotone, even across unions.
    // Once all members escaped, another place holding a subset adds nothing.
    const processed: number[] = [];
    const escapePlace = (place: FlowNode | undefined, why: string): void => {
        if (!place || place.coveredBy(processed)) return;
        escapeAll(place.values, why);
        place.membership?.forEach((word, i) => {
            processed[i] = (processed[i] ?? 0) | word;
        });
    };
    const holds = (value: IrExpression | IrLocal): readonly Allocation[] =>
        nodes.get(value)?.values ?? [];
    // A place given a value the analysis does not follow (a library
    // result, an untracked parameter) holds a dynamic object then.
    const absent = isNullishConstant;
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
                    representationOf(checker, read.type, bakedVideos).kind !==
                        "number"
                );
        }
    };
    // The places, and what each holds together. A value only a test
    // reads (`if (mt && mt.indices)`) holds nothing together.
    const valuePlaces = new Set<FlowNode>();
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
    const isAnyOrUnknownPlace = (place: FlowNode): boolean => {
        const type = placeTypes.get(place) ?? fieldPlaceTypes.get(place);
        return (
            type !== undefined &&
            (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0
        );
    };
    const places: FlowNode[] = [
        ...valuePlaces,
        ...fields.values(),
        ...receivers.values(),
        ...[...sites.values()].map((each) => each.element),
        ...[...mapSites.values()].map((each) => each.element),
        ...[...dictionarySites.values()].map((each) => each.element),
        ...[...setSites.values()].map((each) => each.element),
        ...[...promiseSites.values()].map((each) => each.element),
    ];
    const arrayElementPlaces = new Set<FlowNode>(
        [...sites.values()].map((each) => each.element),
    );
    const mixed: FlowNode[] = [];
    const variantPlaces = new Set<FlowNode>();
    for (const place of places) {
        if (place.values.length < 2) continue;
        const natives = place.values;
        if (!natives.every(isCandidate)) {
            mixed.push(place);
            continue;
        }
        const first = natives[0]!;
        const kind = nativeKind(first);
        if (natives.every((each) => nativeKind(each) === kind)) {
            if (isFunction(first) && isAnyOrUnknownPlace(place)) {
                mixed.push(place);
            } else {
                for (let i = 1; i < natives.length; ++i)
                    union(natives[i]!, first);
            }
        } else if (
            (valuePlaces.has(place) || arrayElementPlaces.has(place)) &&
            natives.filter(isFunction).length <= 1 &&
            !natives.some(isJsonSite)
        ) {
            const byKind = new Map<string, Native[]>();
            for (const each of natives) {
                const k = nativeKind(each);
                let list = byKind.get(k);
                if (!list) byKind.set(k, (list = []));
                list.push(each);
            }
            for (const list of byKind.values())
                list.forEach((each) => union(each, list[0]!));
            variantPlaces.add(place);
        } else {
            mixed.push(place);
        }
    }
    for (const place of mixed)
        escapePlace(place, "held with values of another kind");
    // An array spread into another (a literal's elements, `push(...xs)`)
    // holds the same kind of elements: one group; spread from an array
    // the analysis does not follow, the other is dynamic. A native set
    // (or a monomorphic array spread into a mixed-element array) is tracked
    // separately so the source stays unpolluted (`spreadSets`, `spreadArrays`).
    const spreadSets: [ArraySite, SetSite][] = [];
    const spreadArrays: [ArraySite, ArraySite][] = [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                value.callee.name === "Array.prototype.concat" &&
                value.callee.receiver
            ) {
                const target = sites.get(value.node);
                if (target) {
                    for (const src of holds(value.callee.receiver))
                        if (isArraySite(src) && isCandidate(src))
                            spreadArrays.push([target, src]);
                    for (const arg of value.arguments) {
                        if (arg.spread) continue;
                        for (const src of holds(arg.value))
                            if (isArraySite(src) && isCandidate(src))
                                spreadArrays.push([target, src]);
                    }
                }
                return;
            }
            if (
                value.kind === "call" &&
                value.callee.kind === "intrinsic" &&
                value.callee.name === "Array.from" &&
                value.arguments.length === 1 &&
                !value.arguments[0]!.spread
            ) {
                const target = sites.get(value.node);
                if (target) {
                    const srcExpr = value.arguments[0]!.value;
                    const iter = mapIteration(srcExpr);
                    if (iter?.part === "members") {
                        for (const set of holds(iter.receiver))
                            if (isSetSite(set) && isCandidate(set))
                                spreadSets.push([target, set]);
                    } else if (!iter) {
                        for (const src of holds(srcExpr))
                            if (isArraySite(src) && isCandidate(src))
                                spreadArrays.push([target, src]);
                            else if (isSetSite(src) && isCandidate(src))
                                spreadSets.push([target, src]);
                    }
                }
                return;
            }
            const into =
                value.kind === "array"
                    ? [sites.get(value.node)]
                    : value.kind === "call" &&
                        value.callee.kind === "intrinsic" &&
                        (value.callee.name === "Array.prototype.push" ||
                            value.callee.name === "Array.prototype.unshift" ||
                            value.callee.name === "Array.prototype.splice") &&
                        value.callee.receiver
                      ? holds(value.callee.receiver)
                      : [];
            const valueSpreads = (
                value.kind === "array"
                    ? value.elements
                    : value.kind === "call"
                      ? value.arguments
                      : []
            ).filter((each) => each.spread);
            const hasNonSpreadUntracked =
                value.kind === "array" &&
                value.elements.some(
                    (each) => !each.spread && untracked(each.value),
                );
            for (const spread of valueSpreads) {
                const iter = mapIteration(spread.value);
                const sources =
                    iter?.part === "members"
                        ? holds(iter.receiver)
                        : holds(spread.value);
                const sets = sources.filter(isSetSite);
                for (const target of into) {
                    if (!target || !isArraySite(target)) continue;
                    if (
                        sets.length > 0 &&
                        sets.length === sources.length &&
                        sets.every(isCandidate)
                    )
                        for (const set of sets) spreadSets.push([target, set]);
                    else if (
                        sources.length === 0 ||
                        untracked(spread.value) ||
                        !sources.every(
                            (source) =>
                                isArraySite(source) && isCandidate(source),
                        )
                    )
                        escape(
                            target,
                            `given a spread of an array held dynamically at ${site(spread.value.node)}`,
                        );
                    else if (hasNonSpreadUntracked) {
                        for (const source of sources)
                            if (isArraySite(source))
                                spreadArrays.push([target, source]);
                    } else {
                        for (const source of sources)
                            if (isArraySite(source)) union(source, target);
                    }
                }
            }
        });
    // Before uniting any values, check the entire slot: a differing kind
    // makes all of it dynamic, including the places after the conflict.
    const uniteSlots = (
        slots: readonly (FlowNode | undefined)[],
        label: string,
    ): boolean => {
        let first: Native | undefined;
        let kind: string | undefined;
        for (const slot of slots) {
            if (!slot) continue;
            for (const value of slot.values) {
                if (
                    !isCandidate(value) ||
                    (kind !== undefined && nativeKind(value) !== kind)
                ) {
                    const reason = `${label} holds values of several kinds`;
                    for (const place of slots) escapePlace(place, reason);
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
                    if (value !== first && union(value, first)) changed = true;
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
    }
    // A map's keys are all strings or all numbers, as every key its
    // methods take is; a weak map's keys are weak-keyable non-handle objects.
    const keyKinds = new Map<Native, Set<string>>();
    const mapEntryLiterals: [MapSite, IrExpression][] = [];
    const recordMapKeyKind = (held: MapSite, keyExpr: IrExpression): void => {
        const kinds = keyKinds.get(find(held)) ?? new Set();
        const keyHeld = representation(keyExpr);
        const kind =
            keyHeld.kind === "dynamic"
                ? representationOf(checker, keyExpr.type, bakedVideos).kind
                : keyHeld.kind;
        kinds.add(kind);
        // Strong maps with object keys use the dynamic map. A key must
        // keep its identity across insertion, lookup and iteration.
        if (kind !== "string" && kind !== "number")
            for (const key of holds(keyExpr))
                escape(key, `key of a dynamic Map at ${site(keyExpr.node)}`);
        keyKinds.set(find(held), kinds);
    };
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (
                value.kind === "new-intrinsic" &&
                value.name === "Map" &&
                value.arguments.length === 1 &&
                !value.arguments[0]!.spread
            ) {
                const map = mapSites.get(value.node);
                const pairs = mapEntryPairs(value.arguments[0]!.value);
                if (map && !map.weak && pairs) {
                    mapEntryLiterals.push([map, value.arguments[0]!.value]);
                    for (const [keyExpr] of pairs)
                        recordMapKeyKind(map, keyExpr);
                }
                return;
            }
            const map = value.kind === "call" && mapMethodCall(value);
            const key = value.kind === "call" && value.arguments[0];
            if (!map || !key) return;
            for (const held of holds(map.receiver))
                if (isMapSite(held)) {
                    if (held.weak) {
                        if (!nativeWeakMapMethod(map.name)) continue;
                        const kinds = keyKinds.get(find(held)) ?? new Set();
                        const keyHeld = key.spread
                            ? undefined
                            : representation(key.value);
                        const checked = key.spread
                            ? undefined
                            : representationOf(
                                  checker,
                                  key.value.type,
                                  bakedVideos,
                              );
                        const isResource =
                            keyHeld?.kind === "resource" ||
                            checked?.kind === "resource";
                        kinds.add(!keyHeld || isResource ? "invalid" : "weak");
                        keyKinds.set(find(held), kinds);
                    } else if (nativeMapMethod(map.name)) {
                        if (key.spread) {
                            const kinds = keyKinds.get(find(held)) ?? new Set();
                            kinds.add("dynamic");
                            keyKinds.set(find(held), kinds);
                        } else {
                            recordMapKeyKind(held, key.value);
                        }
                    }
                }
        });
    for (const map of mapSites.values()) {
        const root = find(map);
        const kinds = keyKinds.get(root);
        const [kind] = kinds ?? [];
        if (map.weak) {
            if (!kinds) {
                keyKinds.set(root, new Set(["weak"]));
            } else if (kinds.size !== 1 || kind !== "weak") {
                escape(map, "its weak map keys are not all weak-keyable");
            }
            continue;
        }
        if (
            !kinds ||
            kinds.size !== 1 ||
            (kind !== "string" && kind !== "number")
        )
            escape(map, "its keys are not all strings or all numbers");
    }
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
        const absent = type === "undefined" ? type : absentOf(type);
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
        const { slots, node } = arraySite;
        if (!slots || !ts.isExpression(node)) continue;
        const type =
            checker.getContextualType(node) ?? checker.getTypeAtLocation(node);
        boundedTupleElements(checker, type)?.forEach((elem, index) =>
            recordAbsent(slots.get(index), elem.type),
        );
    }
    // Collect `object-members` literals and propagate both fields that a
    // spread may leave unset and `undefined` absence on lacked struct fields
    // together until a fixed point.
    const objectMembersExprs: Array<IrExpression & { kind: "object-members" }> =
        [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "object-members") objectMembersExprs.push(value);
        });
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
            if (!nonNullish && (absentKinds.get(root)?.size ?? 0) > 0)
                return false;
            return !lacked(layoutsByRoot.get(root) ?? [each], name);
        });
    };
    const spreadSurelySets = (expr: IrExpression, name: string): boolean => {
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
    for (let changed = true; changed;) {
        changed = false;
        for (const expr of objectMembersExprs) {
            const explicitFields = new Set(
                expr.members.flatMap((member) =>
                    member.kind === "field"
                        ? [expr.layout.fields[member.field]!.name]
                        : [],
                ),
            );
            const spreadMembers = expr.members.filter(
                (
                    member,
                ): member is Extract<typeof member, { kind: "spread" }> =>
                    member.kind === "spread",
            );
            for (const each of expr.layout.fields) {
                if (explicitFields.has(each.name)) continue;
                if (
                    spreadMembers.some((member) =>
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
    /** The intrinsics that store arguments in their receiver: the container it must be, and the one argument stored where not all are. */
    const containerStores = new Map<
        string,
        { site: (held: Allocation) => boolean; stored?: number }
    >([
        ["Array.prototype.push", { site: isArraySite }],
        ["Array.prototype.unshift", { site: isArraySite }],
        ["Map.prototype.set", { site: isMapSite, stored: 1 }],
        ["WeakMap.prototype.set", { site: isMapSite, stored: 1 }],
        ["Set.prototype.add", { site: isSetSite, stored: 0 }],
    ]);
    const trackedIntrinsicReceivers = new Set([
        ...containerStores.keys(),
        ...TRACKED_ELEMENT_CALLBACKS,
        "Array.prototype.pop",
        "Array.prototype.shift",
        "Array.prototype.slice",
        "Array.prototype.includes",
        "Array.prototype.indexOf",
        "Array.prototype.lastIndexOf",
        "Array.prototype.at",
        "Map.prototype.get",
        "Map.prototype.has",
        "Map.prototype.delete",
        "Map.prototype.values",
        "Map.prototype.entries",
        "WeakMap.prototype.get",
        "WeakMap.prototype.has",
        "WeakMap.prototype.delete",
        "Set.prototype.has",
        "Set.prototype.delete",
        "Set.prototype.forEach",
        "Set.prototype.values",
        "Set.prototype.keys",
    ]);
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
                            trackedIntrinsicReceivers.has(callee.name) &&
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
                            const store = containerStores.get(name);
                            if (store) {
                                if (recvTracked && recvHeld.every(store.site)) {
                                    markTracked(recv);
                                    if (store.stored === undefined)
                                        for (const arg of value.arguments)
                                            markTracked(arg.value);
                                    else
                                        markTracked(
                                            value.arguments[store.stored]
                                                ?.value,
                                        );
                                }
                            } else if (
                                TRACKED_ELEMENT_CALLBACKS.has(name) ||
                                name === "Set.prototype.forEach"
                            ) {
                                const cbArg = value.arguments[0]?.value;
                                const cbHeld = cbArg ? holds(cbArg) : [];
                                if (
                                    value.arguments.length === 1 &&
                                    recvTracked &&
                                    recvHeld.every((a) =>
                                        name === "Set.prototype.forEach"
                                            ? isSetSite(a)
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
                                // Lookup / read-only container intrinsics (`get`, `has`, `delete`,
                                // `includes`, `indexOf`, `lastIndexOf`, `at`, `pop`, `shift`,
                                // `slice`, `values`, `entries`, `keys`).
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
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind === "closure" && !fieldClosureExprs.has(value))
                nonFieldClosures.add(value.function);
        });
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
                    const inheritsTarget = (cls: IrClass): boolean => {
                        for (
                            let cur: IrClass | undefined = cls;
                            cur;
                            cur = cur.base
                        ) {
                            if (cur === ownerClass) return true;
                        }
                        return false;
                    };
                    if (
                        methodName !== undefined &&
                        program.classes
                            .filter(inheritsTarget)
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
        const awaitedExprs = new Set<IrExpression>();
        const directOrPrivateCalled = new Set<IrFunction>();
        const returnsThenable = new Set<IrFunction>();
        const thenable = (type: ts.Type): boolean =>
            (type.isUnion() ? type.types : [type]).some(
                (each) => checker.getPropertyOfType(each, "then") !== undefined,
            );
        for (const fn of program.functions) {
            walkFunction(
                fn,
                (value) => {
                    if (value.kind === "await")
                        awaitedExprs.add(unview(value.value));
                    else if (value.kind === "call") {
                        if (value.callee.kind === "function")
                            directOrPrivateCalled.add(value.callee.function);
                        else if (
                            value.callee.kind === "private" &&
                            value.callee.name.member.kind === "method"
                        )
                            directOrPrivateCalled.add(
                                value.callee.name.member.function,
                            );
                        else if (value.callee.kind === "super-method") {
                            const method = classMethod(
                                value.callee.class,
                                value.callee.name,
                            );
                            if (method) directOrPrivateCalled.add(method);
                        }
                    }
                },
                (statement) => {
                    if (
                        statement.kind === "return" &&
                        statement.value &&
                        thenable(statement.value.type)
                    )
                        returnsThenable.add(fn);
                },
            );
        }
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
                returnsThenable.has(fn) ||
                (fieldClosureOwners.has(fn) && readsThis(fn))
            )
                continue;
            const calls = closedCallsByFn.get(fn);
            if (
                calls &&
                calls.length > 0 &&
                calls.every(
                    ([call, targets]) =>
                        targets.length === 1 && awaitedExprs.has(call),
                )
            )
                closedNativeAsync.add(fn);
        }
    }

    // Whole-program proof of functions that are NEVER invoked dynamically (only
    // called directly or through closed-set method dispatch), even when their
    // closure value is boxed in a table/namespace object inspected by
    // non-invoking operations (e.g. `Object.entries(ns).filter(...typeof v === "number")`).
    const IMPLICIT_CALL_FIELDS: ReadonlySet<string> = new Set([
        "toString",
        "valueOf",
        "toJSON",
        "then",
    ]);
    // Pure intrinsics returning primitives (or `Object.freeze` / `Array.of`
    // whose full flow is unconditional in `storage-flow.ts`).
    const NON_INVOKING_PRIMITIVE_INTRINSICS: ReadonlySet<string> = new Set([
        "Object.keys",
        "Object.freeze",
        "String",
        "Boolean",
        "Array.isArray",
        "Array.of",
        "Array.prototype.join",
        "Array.prototype.includes",
        "Array.prototype.indexOf",
        "Array.prototype.lastIndexOf",
    ]);
    // Non-mutating array intrinsics whose output flow in `storage-flow.ts`
    // depends on the receiver being a tracked `ArraySite` or `EntriesArraySite`.
    const TRACKED_ARRAY_INTRINSICS: ReadonlySet<string> = new Set([
        "Array.prototype.slice",
        "Array.prototype.concat",
        "Array.prototype.reverse",
        "Array.prototype.at",
        "Array.prototype.pop",
        "Array.prototype.shift",
    ]);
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
                            if (
                                NON_INVOKING_PRIMITIVE_INTRINSICS.has(
                                    callee.name,
                                )
                            ) {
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
                                TRACKED_ARRAY_INTRINSICS.has(callee.name) &&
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

    // Whole-program reachability: functions reachable from entry or any
    // potentially-dynamically-invoked function (plus async/generator/class/callback
    // roots). Unreachable functions can never execute at run time, so their dead
    // uninitialized parameters must not pollute live functions' storage analysis.
    const reachableFunctions = new Set<IrFunction>([
        program.entry,
        ...program.startup,
        ...callbacks,
    ]);
    for (const fn of program.functions) {
        if (!neverCalledDynamically.has(fn) || fn.async || fn.generator)
            reachableFunctions.add(fn);
    }
    for (const fn of reachableFunctions) {
        walkFunction(fn, (value) => {
            if (value.kind === "call") {
                const callee = value.callee;
                if (callee.kind === "function")
                    reachableFunctions.add(callee.function);
                else if (callee.kind === "super" && callee.class.construct)
                    reachableFunctions.add(callee.class.construct);
                else if (callee.kind === "super-method") {
                    const method = classMethod(callee.class, callee.name);
                    if (method) reachableFunctions.add(method);
                } else if (callee.kind === "value") {
                    for (const held of holds(callee.value))
                        if (isFunction(held)) reachableFunctions.add(held);
                } else if (callee.kind === "method") {
                    for (const target of closedMethodCalls.get(value) ?? [])
                        reachableFunctions.add(target.fn);
                    for (const receiver of holds(callee.receiver)) {
                        if (!isLayout(receiver)) continue;
                        if (receiver.class) {
                            const method = classMethod(
                                receiver.class,
                                callee.name,
                            );
                            if (method) reachableFunctions.add(method);
                        }
                        for (const held of fields.get(
                            `${receiver.id}.${callee.name}`,
                        )?.values ?? [])
                            if (isFunction(held)) reachableFunctions.add(held);
                    }
                } else if (callee.kind === "private") {
                    if (callee.name.member.kind === "method")
                        reachableFunctions.add(callee.name.member.function);
                    else if (callee.name.member.kind === "field")
                        for (const held of nodes.get(callee.name)?.values ?? [])
                            if (isFunction(held)) reachableFunctions.add(held);
                } else if (callee.kind === "intrinsic") {
                    const cb = directCallback(value);
                    if (cb) reachableFunctions.add(cb);
                }
            } else if (value.kind === "new" && value.class.construct) {
                reachableFunctions.add(value.class.construct);
            }
        });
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
                !nativeAsync.has(value.function) &&
                !closedMethodOnly.has(value.function) &&
                !neverCalledDynamically.has(value.function)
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
        for (const parameter of fn.parameters)
            escapePlace(nodes.get(parameter.local), reason);
        escapePlace(returns.get(fn), reason);
    };
    for (const [fn, why] of dynamicFunctions) calledDynamically(fn, why);
    // What an async function returns settles a promise value, unless
    // each call stays native (`nativeAsync`).
    for (const fn of program.functions)
        if (fn.async && !nativeAsync.has(fn) && !closedNativeAsync.has(fn))
            escapePlace(
                returns.get(fn),
                `returned by ${fn.name || "an async function"} (${site(fn.declaration)}), whose promise is held as a value`,
            );

    // The views the program makes (`new DataView(buffer, offset, length)`,
    // `new Int32Array(buffer, offset, length)`) of an ArrayBuffer or of a
    // typed array's buffer, at number offsets: native ones reach their
    // bytes alone, so no ArrayBuffer object is asked of a native typed
    // array.
    // An ArrayBuffer, not a SharedArrayBuffer.
    const arrayBuffer = (value: IrExpression): boolean =>
        unionMembers(value.type).every(
            (member) => member.getSymbol()?.getName() === "ArrayBuffer",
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
        if (reachableFunctions.has(fn))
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

    const {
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
    } = checkNativeUses({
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
    });

    for (const cb of promiseReturningCallbacks)
        escapePlace(returns.get(cb), "returned from a Promise callback");
    // A frozen literal/array stays native only if no write mutates its group.
    const mutatedRoots = new Set(
        [...mutatedAllocations].filter(isCandidate).map(find),
    );
    for (const frozenExpr of frozenTargets)
        for (const held of holds(frozenExpr))
            if (isCandidate(held) && mutatedRoots.has(find(held)))
                escape(held, `frozen and mutated at ${site(frozenExpr.node)}`);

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
    const unboxedTyped = (place: FlowNode, value: IrExpression): boolean => {
        const types = new Set(
            place.values.map((held) =>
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
                        typedArrayClassElementCpp(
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
    const spreadCopies = new Map<FlowNode, SpreadCopy[]>();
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
                    const slot = field(held, name);
                    spreadCopies.set(slot, [
                        ...(spreadCopies.get(slot) ?? []),
                        { object: source, name, set: false },
                    ]);
                }
            }
        }
    const primitiveKindOf = (
        rep: IrRepresentation,
    ): "number" | "string" | "boolean" | "bigint" | undefined =>
        rep.kind === "number" ||
        rep.kind === "string" ||
        rep.kind === "boolean" ||
        rep.kind === "bigint"
            ? rep.kind
            : undefined;
    const isPrimitiveRep = (rep: IrRepresentation): boolean =>
        primitiveKindOf(rep) !== undefined ||
        (rep.kind === "optional" && isPrimitiveRep(rep.value)) ||
        (rep.kind === "variant" && rep.members.every(isPrimitiveRep));
    const isPrimitiveStore = (value: IrExpression): boolean =>
        parts(value).every(
            (part) =>
                !untracked(part) ||
                isPrimitiveRep(
                    representationOf(checker, part.type, bakedVideos),
                ),
        );
    const stored = (
        place: FlowNode | undefined,
        value: IrExpression | undefined,
    ): void => {
        if (!place || !value) return;
        const known = placeStores.get(place);
        if (known) known.push(value);
        else placeStores.set(place, [value]);
        if (untracked(value) && !unboxedTyped(place, value)) {
            if (
                (valuePlaces.has(place) || arrayElementPlaces.has(place)) &&
                place.values.length > 0 &&
                isPrimitiveStore(value)
            ) {
                variantPlaces.add(place);
            } else {
                escapePlace(
                    place,
                    `stored with a value the analysis does not follow at ${site(value.node)}`,
                );
                untrackedPlaces.add(place);
            }
        }
    };
    for (const fn of program.functions)
        if (reachableFunctions.has(fn))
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
                                        if (index !== undefined) {
                                            stored(
                                                held.slots?.get(index),
                                                value.value,
                                            );
                                            tupleWrites.push([
                                                held,
                                                index,
                                                value.value,
                                            ]);
                                        }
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
                            else if (value.callee.kind === "value")
                                for (const held of holds(value.callee.value))
                                    if (isFunction(held))
                                        held.parameters.forEach(
                                            (parameter, index) =>
                                                stored(
                                                    nodes.get(parameter.local),
                                                    value.arguments[index]
                                                        ?.value,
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
                                    if (isLayout(held)) {
                                        const method = classMethod(
                                            held.class,
                                            name,
                                        );
                                        if (method) {
                                            method.parameters.forEach(
                                                (parameter, index) =>
                                                    stored(
                                                        nodes.get(
                                                            parameter.local,
                                                        ),
                                                        value.arguments[index]
                                                            ?.value,
                                                    ),
                                            );
                                        } else {
                                            for (const calleeFn of fields.get(
                                                `${held.id}.${name}`,
                                            )?.values ?? [])
                                                if (isFunction(calleeFn))
                                                    calleeFn.parameters.forEach(
                                                        (parameter, index) =>
                                                            stored(
                                                                nodes.get(
                                                                    parameter.local,
                                                                ),
                                                                value.arguments[
                                                                    index
                                                                ]?.value,
                                                            ),
                                                    );
                                        }
                                    }
                            } else if (value.callee.kind === "super-method") {
                                const method = classMethod(
                                    value.callee.class,
                                    value.callee.name,
                                );
                                if (method)
                                    method.parameters.forEach(
                                        (parameter, index) =>
                                            stored(
                                                nodes.get(parameter.local),
                                                value.arguments[index]?.value,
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
                                    else if (
                                        isSetSite(held) &&
                                        value.callee.name ===
                                            "Set.prototype.add" &&
                                        value.arguments[0] &&
                                        !value.arguments[0].spread
                                    )
                                        stored(
                                            held.element,
                                            value.arguments[0].value,
                                        );
                                if (
                                    value.callee.name ===
                                    "Array.prototype.concat"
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
                                                !checker.isArrayType(
                                                    argNonNull,
                                                ) &&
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
                                    for (const [, valExpr] of pairs)
                                        stored(map.element, valExpr);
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
                                            value.layout.fields[member.field]!
                                                .name,
                                        ),
                                        member.value,
                                    );
                                else if (member.kind === "spread") {
                                    const branches = spreadBranches(
                                        member.value,
                                    );
                                    const explicitFields = new Set(
                                        value.members
                                            .filter(
                                                (other) =>
                                                    other.kind === "field",
                                            )
                                            .map(
                                                (other) =>
                                                    value.layout.fields[
                                                        other.field
                                                    ]!.name,
                                            ),
                                    );
                                    for (const branch of branches) {
                                        const copyNames = new Set([
                                            ...fieldsOf(value.layout),
                                            ...holds(branch)
                                                .filter(isLayout)
                                                .flatMap(fieldsOf),
                                        ]);
                                        for (const name of copyNames) {
                                            const slot = field(
                                                value.layout,
                                                name,
                                            );
                                            spreadCopies.set(slot, [
                                                ...(spreadCopies.get(slot) ??
                                                    []),
                                                {
                                                    object: branch,
                                                    name,
                                                    set: explicitFields.has(
                                                        name,
                                                    ),
                                                },
                                            ]);
                                        }
                                    }
                                }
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
                                else
                                    tupleStores.set(
                                        arrayNode,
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
    for (const fn of program.functions)
        if (reachableFunctions.has(fn))
            for (const parameter of fn.parameters)
                if (parameter.initializer)
                    stored(nodes.get(parameter.local), parameter.initializer);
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
    // A closure's type is its cells', an array's or a map's its
    // elements': one whose type contains itself (a closure its own
    // cells hold) has none, and is dynamic. Globals are no cells.
    const contents = (native: Native): readonly Allocation[] =>
        isFunction(native)
            ? native.captures
                  .filter((local) => !globals.has(local))
                  .flatMap((local) => holds(local))
            : isArraySite(native) ||
                isMapSite(native) ||
                isDictionarySite(native) ||
                isSetSite(native) ||
                isPromiseSite(native)
              ? native.element.values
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
        reachesGroup(find(start), contents(start), true);
    // The arrays spread into each array group (`spreadArrays`), indexed once.
    let spreadSourceLists: Map<Native, ArraySite[]> | undefined;
    const spreadSources = (root: Native): readonly ArraySite[] => {
        if (!spreadSourceLists) {
            spreadSourceLists = new Map();
            for (const [target, source] of spreadArrays) {
                const group = find(target);
                let list = spreadSourceLists.get(group);
                if (!list) spreadSourceLists.set(group, (list = []));
                list.push(source);
            }
        }
        return spreadSourceLists.get(root) ?? [];
    };
    // An element container's elements are all one primitive (or handle for sets),
    // or all one native group, which its element type names too.
    const elementKind = (
        root: ElementSite,
        visiting = new Set<ElementSite>(),
    ): NativeElement | undefined => {
        if (visiting.has(root)) return undefined;
        visiting.add(root);
        const sitesOf = members(root).filter(isElementSite);
        const held = sitesOf.flatMap((each) => each.element.values);
        const stores = sitesOf.flatMap(
            (each) => placeStores.get(each.element) ?? [],
        );
        // Include elements from monomorphic arrays spread into this array (`spreadArrays`).
        const spreadArrayElems: NativeElement[] = [];
        for (const source of spreadSources(root)) {
            const srcRoot = find(source);
            const spreadElem = isArraySite(srcRoot)
                ? elementKind(srcRoot, visiting)
                : undefined;
            if (!spreadElem) return undefined;
            spreadArrayElems.push(spreadElem);
        }
        if (held.length > 0 || spreadArrayElems.length > 0) {
            const groupSet = new Set<Allocation>();
            let validGroups = true;
            for (const each of held) {
                if (!isCandidate(each)) {
                    validGroups = false;
                    break;
                }
                groupSet.add(find(each));
            }
            const primKinds = new Set<
                "number" | "string" | "boolean" | "bigint"
            >();
            let hasNull = false;
            let hasUndefined = false;
            for (const spreadElem of spreadArrayElems) {
                if (spreadElem.kind === "group") {
                    groupSet.add(spreadElem.group);
                } else if (spreadElem.kind === "held") {
                    const kind = primitiveKindOf(spreadElem.representation);
                    if (kind) primKinds.add(kind);
                    else validGroups = false;
                } else {
                    validGroups = false;
                }
            }
            for (const store of stores) {
                for (const part of parts(store)) {
                    if (holds(part).length > 0) {
                        for (const pk of primitiveUnionMembers(
                            checker,
                            part.type,
                        ))
                            primKinds.add(pk);
                        continue;
                    }
                    const c = unview(part);
                    if (c.kind === "constant" && c.value === null) {
                        hasNull = true;
                        continue;
                    }
                    if (c.kind === "constant" && c.value === undefined) {
                        hasUndefined = true;
                        continue;
                    }
                    const rep = representationOf(
                        checker,
                        part.type,
                        bakedVideos,
                    );
                    const kind = primitiveKindOf(rep);
                    const valueKind =
                        rep.kind === "optional"
                            ? primitiveKindOf(rep.value)
                            : undefined;
                    const memberKinds =
                        rep.kind === "variant"
                            ? rep.members.map(primitiveKindOf)
                            : [];
                    if (kind) {
                        primKinds.add(kind);
                    } else if (rep.kind === "optional" && valueKind) {
                        primKinds.add(valueKind);
                        if (rep.absent === "null") hasNull = true;
                        else hasUndefined = true;
                    } else if (
                        rep.kind === "variant" &&
                        memberKinds.every((each) => each !== undefined)
                    ) {
                        for (const each of memberKinds) primKinds.add(each);
                        if (rep.absent === "null" || rep.absent === "both")
                            hasNull = true;
                        if (rep.absent === "undefined" || rep.absent === "both")
                            hasUndefined = true;
                    } else {
                        validGroups = false;
                    }
                }
            }
            if (!validGroups) return undefined;
            const variantAbsent: "none" | "null" | "undefined" | "both" =
                hasNull && hasUndefined
                    ? "both"
                    : hasNull
                      ? "null"
                      : hasUndefined
                        ? "undefined"
                        : "none";
            if (
                groupSet.size === 0 &&
                primKinds.size === 1 &&
                !hasNull &&
                !hasUndefined
            ) {
                const [prim] = primKinds;
                return {
                    kind: "held",
                    representation: { kind: prim! },
                };
            }
            if (groupSet.size === 0 && primKinds.size >= 2) {
                return {
                    kind: "held",
                    representation: {
                        kind: "variant",
                        members: [...primKinds]
                            .sort()
                            .map((k) => ({ kind: k })),
                        absent: variantAbsent,
                    },
                };
            }
            if (groupSet.size === 1 && primKinds.size === 0) {
                const [group] = groupSet;
                return !hasNull &&
                    !hasUndefined &&
                    stores.every((each) => !absent(each))
                    ? { kind: "group", group: group! }
                    : undefined;
            }
            if (!isArraySite(root)) return undefined;
            const groupsList = [...groupSet];
            if (
                groupsList.some(isJsonSite) ||
                groupsList.filter(isFunction).length > 1
            )
                return undefined;
            // Ensure all native groups in the variant have distinct native kinds.
            const seenKinds = new Set<string>();
            for (const g of groupsList) {
                const nk = nativeKind(g);
                if (seenKinds.has(nk)) return undefined;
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
            if (variantMembers.length < 2) return undefined;
            return {
                kind: "variant",
                members: variantMembers,
                absent: variantAbsent,
            };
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
        const kinds = new Set(
            stores.length > 0
                ? // A read held dynamically stores the value its type
                  // names, checked when stored.
                  stores.map((each) => {
                      const heldRep = representation(each);
                      const inferred =
                          heldRep.kind === "dynamic"
                              ? representationOf(
                                    checker,
                                    each.type,
                                    bakedVideos,
                                )
                              : heldRep;
                      if (
                          heldRep.kind === "dynamic" &&
                          inferred.kind === "handle" &&
                          inferred.handle === "render-target"
                      )
                          return "dynamic";
                      return key(inferred);
                  })
                : sitesOf.map((each) => {
                      const element = isDictionarySite(each)
                          ? dictionaryValueType(checker, each.node)
                          : isSetSite(each)
                            ? setMemberType(
                                  checker,
                                  checker.getTypeAtLocation(each.node),
                              )
                            : arrayElementType(
                                  checker,
                                  ts.isExpression(each.node)
                                      ? checker.getTypeAtLocation(each.node)
                                      : checker.getAnyType(),
                              );
                      return element
                          ? key(representationOf(checker, element, bakedVideos))
                          : "dynamic";
                  }),
        );
        // A primitive-union array (`(number | string)[]`) widens mixed primitive
        // stores cleanly to a native tagged variant element.
        if (
            isArraySite(root) &&
            kinds.size > 1 &&
            [...kinds].every(
                (each) =>
                    each === "number" ||
                    each === "string" ||
                    each === "boolean" ||
                    each.startsWith("variant:none:"),
            )
        ) {
            const primMembers = new Set<"number" | "string" | "boolean">();
            for (const each of kinds) {
                if (
                    each === "number" ||
                    each === "string" ||
                    each === "boolean"
                )
                    primMembers.add(each);
                else
                    for (const part of each
                        .slice("variant:none:".length)
                        .split("|"))
                        if (
                            part === "number" ||
                            part === "string" ||
                            part === "boolean"
                        )
                            primMembers.add(part);
            }
            return {
                kind: "held",
                representation: {
                    kind: "variant",
                    members: [...primMembers].sort().map((kind) => ({ kind })),
                    absent: "none",
                },
            };
        }
        // A SceneNode[] array given mixed scene-node handles (e.g. Mesh + TransformNode)
        // widens cleanly to `handle:scene-node`.
        if (
            isArraySite(root) &&
            engineObjects &&
            kinds.size > 1 &&
            [...kinds].every(
                (each) =>
                    each.startsWith("handle:") &&
                    (each === "handle:scene-node" ||
                        SCENE_NODE_HANDLES.includes(
                            each.slice("handle:".length) as never,
                        )),
            )
        ) {
            const declaredSceneNode = sitesOf.some((each) => {
                const el = ts.isExpression(each.node)
                    ? arrayElementType(
                          checker,
                          checker.getTypeAtLocation(each.node),
                      )
                    : undefined;
                const rep = el && representationOf(checker, el, bakedVideos);
                return rep?.kind === "handle" && rep.handle === "scene-node";
            });
            if (declaredSceneNode) {
                kinds.clear();
                kinds.add(
                    key({
                        kind: "handle",
                        handle: "scene-node",
                        absent: "none",
                    }),
                );
            }
        }
        // A set spread into the array gives its members.
        for (const [target, set] of spreadSets)
            if (sitesOf.includes(target)) {
                const setRoot = find(set);
                const spreadElement = isSetSite(setRoot)
                    ? elementKind(setRoot, visiting)
                    : undefined;
                if (spreadElement?.kind === "held")
                    kinds.add(key(spreadElement.representation));
                else if (spreadElement?.kind !== "group") kinds.add("dynamic");
            }
        const [kind] = kinds;
        const decided = kind === undefined ? undefined : helds.get(kind);
        return kinds.size === 1 && decided
            ? { kind: "held", representation: decided }
            : undefined;
    };
    // A group of array literals of one tuple type, read and written only
    // at constant indices, holding no allocation: a native struct of
    // one field per index (`tuples`); its length.
    const tupleType = (arrayNode: ArraySite): ts.Type | undefined =>
        ts.isExpression(arrayNode.node)
            ? (checker.getContextualType(arrayNode.node) ??
              checker.getTypeAtLocation(arrayNode.node))
            : undefined;
    const tupleOf = (root: Native): number | undefined => {
        if (!isArraySite(root)) return undefined;
        const arrays = members(root);
        if (
            !arrays.every(
                (each): each is ArraySite =>
                    isArraySite(each) &&
                    !notTuples.has(each) &&
                    tupleStores.has(each),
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
        // A length read where literals differ in theirs is no constant.
        const literalLengths = new Set(
            arrays.map((each) => tupleStores.get(each)!.length),
        );
        return lengths.size === 1 &&
            length &&
            !(
                arrays.some((each) => lengthReads.has(each)) &&
                literalLengths.size > 1
            )
            ? length
            : undefined;
    };
    // A typed array native code makes: of a length, of a native number
    // array's elements, or a view of an ArrayBuffer at number offsets.
    // A typed array or a set copying an array's or typed array's
    // elements: native only while its source is.
    const copiedFrom: [TypedSite | SetSite, IrExpression][] = [];
    const dynamicIterableSets = new Set<SetSite>();
    for (const fn of program.functions)
        if (reachableFunctions.has(fn))
            walkFunction(fn, (value) => {
                if (value.kind !== "new-intrinsic" || value.name === DATA_VIEW)
                    return;
                const set = setSites.get(value.node);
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
                    (rest.length === 0 &&
                        (!source ||
                            numericSource ||
                            (!source.spread &&
                                holds(source.value).some(
                                    (held) =>
                                        isArraySite(held) || isTypedSite(held),
                                ))));
                if (!supported)
                    escape(
                        typed,
                        "a typed array of a source native code does not copy",
                    );
                else if (
                    !view &&
                    !numericSource &&
                    source &&
                    holds(source.value).length > 0
                )
                    copiedFrom.push([typed, source.value]);
            });
    // The arrays library operations create: native only where native
    // code spells the operation, over a native receiver.
    const created: [ArraySite, IrExpression & { kind: "call" }][] = [];
    const callbackCalls: [IrExpression & { kind: "call" }, IrFunction][] = [];
    const joinCalls: IrExpression[] = [];
    for (const fn of program.functions)
        if (reachableFunctions.has(fn))
            walkFunction(fn, (value) => {
                if (value.kind !== "call") return;
                const createdSite = sites.get(value.node);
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
    /** A native array still held natively, a tuple struct or a list as `tuple` asks. */
    const liveArray = (each: Allocation, tuple: boolean): boolean =>
        isArraySite(each) &&
        isCandidate(each) &&
        !escaped.has(find(each)) &&
        (tupleOf(find(each)) !== undefined) === tuple;
    const nativeReceiver = (receiver: IrExpression): boolean => {
        const receiversList = holds(receiver);
        return (
            receiversList.length > 0 &&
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
        if (object) return nativeReceiver(object);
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
    // A layout native code never holds (a class's, a reshaped
    // literal's) holds its fields dynamically.
    // Its fields are every key stored into it, declared or added.
    for (const layout of program.layouts) {
        if (!candidate(layout)) {
            const list = fieldsByLayoutId.get(layout.id);
            if (!list) continue;
            const why = `held by ${describeAllocation(layout)}: ${layoutIneligibility(layout)}`;
            for (const place of list) escapePlace(place, why);
        }
    }
    const allRoots = [...new Set(all.map(find))];
    // A struct's field is one place across its group's layouts: a
    // value the analysis does not follow in one slot is in all.
    const hasNonAllocationStore = (place: FlowNode): boolean =>
        untrackedPlaces.has(place) ||
        (placeStores.get(place) ?? []).some(
            (store) =>
                !unboxedTyped(place, store) &&
                parts(store).some(
                    (part) => !absent(part) && holds(part).length === 0,
                ),
        );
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
            for (const layout of members(root)) {
                if (!isLayout(layout)) continue;
                const field = fields.get(`${layout.id}.${name}`);
                if (!field) continue;
                escapedFields.add(field);
                escapePlace(
                    field,
                    `field ${name} is given a value the analysis does not follow`,
                );
            }
        }
    }
    const promiseSitesByFunction = new Map<IrFunction, PromiseSite[]>();
    for (const ps of promiseSites.values()) {
        let list = promiseSitesByFunction.get(ps.function);
        if (!list) promiseSitesByFunction.set(ps.function, (list = []));
        list.push(ps);
    }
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
            if (untrackedPlaces.has(place)) return undefined;
            const held = place.values;
            if (
                held.some(
                    (each) => !isCandidate(each) || escaped.has(find(each)),
                )
            )
                return undefined;
            const roots = new Set(held.map((each) => find(each)));
            if (roots.size !== 1) return undefined;
            const [group] = roots;
            const abs = absentOf(type);
            if (!isLayout(group!)) {
                if (abs === "none") return { kind: "group", group: group! };
                if (abs === "undefined")
                    return {
                        kind: "optional",
                        absent: "undefined",
                        value: { kind: "group", group: group! },
                    };
                return undefined;
            }
            if (abs === "both") return undefined;
            return { kind: "group", group };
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
    const wrapOptionalUndefined = (
        elem: NativeElement,
    ): NativeElement | undefined => {
        if (elem.kind === "optional")
            return elem.absent === "undefined" ? elem : undefined;
        if (elem.kind === "group")
            return { kind: "optional", absent: "undefined", value: elem };
        if (elem.kind === "held") {
            const rep = elem.representation;
            if (rep.kind === "dynamic") return elem;
            if (rep.kind === "optional")
                return rep.absent === "undefined" ? elem : undefined;
            if (primitiveKindOf(rep) !== undefined)
                return {
                    kind: "held",
                    representation: {
                        kind: "optional",
                        absent: "undefined",
                        value: rep,
                    },
                };
            if (rep.kind === "handle" && rep.absent === "none")
                return {
                    kind: "held",
                    representation: {
                        kind: "optional",
                        absent: "undefined",
                        value: rep,
                    },
                };
            return undefined;
        }
        return undefined;
    };
    const widenOptionalUndefined = (
        a: NativeElement,
        b: NativeElement,
    ): NativeElement | undefined => {
        if (nativeElementKey(a) === nativeElementKey(b)) return a;
        const wa = wrapOptionalUndefined(a);
        const wb = wrapOptionalUndefined(b);
        if (wa && wb && nativeElementKey(wa) === nativeElementKey(wb))
            return wa;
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
    for (const fn of program.functions)
        if (reachableFunctions.has(fn))
            walkFunction(
                fn,
                (value) => {
                    if (value.kind === "unary" && value.operator === "void")
                        markDiscarded(value.operand);
                    else if (value.kind === "sequence")
                        for (let i = 0; i < value.expressions.length - 1; ++i)
                            markDiscarded(value.expressions[i]);
                    else if (
                        value.kind === "call" &&
                        value.callee.kind === "intrinsic"
                    ) {
                        const cbIndex = nativeArrayCallbackIndex(
                            value.callee.name,
                        );
                        if (
                            cbIndex !== undefined &&
                            !value.callee.name.endsWith(".forEach") &&
                            cbIndex < value.arguments.length
                        )
                            for (const held of holds(
                                value.arguments[cbIndex]!.value,
                            ))
                                if (isFunction(held))
                                    usedReturnFunctions.add(held);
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
    for (const [call, callback] of callbackCalls)
        if (
            call.callee.kind !== "intrinsic" ||
            !call.callee.name.endsWith(".forEach")
        )
            usedReturnFunctions.add(callback);
    // Signatures depend on evolving escapes, but whether a parameter or
    // result group contains its function group does not. Cache just that
    // query for the group pairs actually used by signatures.
    const signatureCycles = new Map<IrFunction, Map<Native, boolean>>();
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
            if (closedOnlyOnEscaped(fn) || fn.parameters.some((p) => p.rest))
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
                if (!baseRep) return undefined;
                const rep =
                    param.initializer !== undefined
                        ? wrapOptionalUndefined(baseRep)
                        : baseRep;
                if (!rep) return undefined;
                if (common === undefined) {
                    common = rep;
                } else {
                    const widened = widenOptionalUndefined(common, rep);
                    if (!widened) return undefined;
                    common = widened;
                }
            }
            if (!common) return undefined;
            parameters.push(common);
        }
        const resultReps: NativeElement[] = [];
        for (const fn of fns) {
            const fnRep = representation(fn);
            const retFallback =
                fnRep.kind === "function"
                    ? fnRep.result
                    : ({ kind: "dynamic" } as const);
            const rep = closureValueRep(
                returns.get(fn),
                fn.returnType,
                retFallback,
            );
            if (!rep) return undefined;
            resultReps.push(rep);
        }
        const isVoid = (e: NativeElement) =>
            e.kind === "held" && e.representation.kind === "void";
        const isVoidOrDyn = (e: NativeElement) =>
            e.kind === "held" &&
            (e.representation.kind === "void" ||
                e.representation.kind === "dynamic");
        const allCallsDiscardResult = fns.every(
            (fn) => !usedReturnFunctions.has(fn),
        );
        let result: NativeElement | undefined;
        if (allCallsDiscardResult && resultReps.some(isVoid)) {
            result = { kind: "held", representation: { kind: "void" } };
        } else {
            let resultKey: string | undefined;
            for (const rep of resultReps) {
                const key = nativeElementKey(rep);
                if (result === undefined) {
                    result = rep;
                    resultKey = key;
                } else if (resultKey !== key) {
                    const widened = widenOptionalUndefined(result, rep);
                    if (widened) {
                        result = widened;
                        resultKey = nativeElementKey(widened);
                    } else if (isVoidOrDyn(result) && isVoidOrDyn(rep)) {
                        result = {
                            kind: "held",
                            representation: { kind: "dynamic" },
                        };
                        resultKey = "held:dynamic";
                    } else return undefined;
                }
            }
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
    const promiseElementKind = (
        root: PromiseSite,
    ): NativeElement | undefined => {
        const sitesOf = members(root).filter(isPromiseSite);
        if (sitesOf.length === 0) return undefined;
        let common: NativeElement | undefined;
        let commonKey: string | undefined;
        for (const ps of sitesOf) {
            const fn = ps.function;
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
                    stores.every((each) => {
                        const r = unview(each);
                        if (
                            absent(r) ||
                            r.kind === "optional-chain" ||
                            r.kind === "element"
                        )
                            return false;
                        if (representation(each).kind !== "dynamic")
                            return true;
                        // A property read on an un-escaped native struct whose
                        // layouts declare the field will resolve natively after
                        // `bindNatives`.
                        if (r.kind === "property") {
                            const owners = holds(r.object);
                            return (
                                owners.length > 0 &&
                                owners.every(
                                    (owner) =>
                                        isLayout(owner) &&
                                        isCandidate(owner) &&
                                        !escaped.has(find(owner)) &&
                                        fieldsOf(owner).includes(r.name),
                                )
                            );
                        }
                        return false;
                    })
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
    const propagatedEscaped = new Set<Native>();
    const nonSelfReaching = new Set<IrFunction>();
    const isSubsequence = (
        sub: readonly string[],
        seq: readonly string[],
    ): boolean => {
        let j = 0;
        for (let i = 0; i < seq.length && j < sub.length; i++)
            if (seq[i] === sub[j]) j++;
        return j === sub.length;
    };
    const spreadableRoots = new Set<Allocation>();
    // An escaped allocation's fields and elements are written by dynamic
    // code: what they hold escapes too; an array whose elements are not
    // of one native kind, or of an escaped group, escapes; to a fixed
    // point.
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
                escaped.has(find(created_)) &&
                receiver &&
                !holds(receiver).every(isJsonSite) &&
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
            if (
                escaped.has(find(created_)) &&
                call.callee.kind === "intrinsic" &&
                call.callee.name === "Array.prototype.concat"
            )
                for (const arg of call.arguments)
                    escapeAll(
                        holds(arg.value),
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
        // A record read by index holds one native group in all its
        // fields, which a read gives (none where it lacks the index).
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
        for (const [copy, source] of copiedFrom) {
            const sourceEscaped = holds(source).some(
                (each) => !isCandidate(each) || escaped.has(find(each)),
            );
            if (isSetSite(copy)) {
                if (escaped.has(find(copy)))
                    escapeAll(holds(source), "copied by a dynamic set");
                else if (sourceEscaped) {
                    const elem = elementKind(find(copy) as SetSite);
                    if (!elem || elem.kind === "group")
                        escape(
                            copy,
                            "a set of native groups copying a dynamic source",
                        );
                }
            } else if (sourceEscaped)
                escape(copy, "a typed array copying a dynamic source");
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
                    escapeAll(
                        held.element.values,
                        `elements boxed for dynamic ${isSetSite(held) ? "iterator" : "Object.entries"} at ${site(source.node)}`,
                    );
                else if (isLayout(held) && isCandidate(held))
                    for (const layout of members(find(held)).filter(isLayout))
                        for (const field of layout.fields)
                            escapeAll(
                                fields.get(`${layout.id}.${field.name}`)
                                    ?.values ?? [],
                                `field ${field.name} boxed for Object.entries at ${site(source.node)}`,
                            );
        for (const [spreadCall, spreadExpr, targetFn] of tupleSpreadCalls) {
            const held = holds(spreadExpr);
            const isNativeTuple = (expr: IrExpression): boolean => {
                const exprHeld = holds(expr);
                return (
                    exprHeld.length > 0 &&
                    exprHeld.every((each) => liveArray(each, true))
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
                    const [first] = holds(spreadCall.callee.value);
                    return (
                        targetFn !== undefined &&
                        first !== undefined &&
                        holds(spreadCall.callee.value).length === 1 &&
                        isFunction(first) &&
                        isCandidate(first) &&
                        !escaped.has(find(first))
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
                    (argument) =>
                        !argument.spread || isNativeTuple(argument.value),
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
        for (const fn of closedMethodClosures)
            if (closedOnlyOnEscaped(fn))
                escape(
                    fn,
                    "tagged closure for closed-set interface method dispatch",
                );
        for (const [closureCall, fns] of closureValueCalls) {
            const anyEscaped = fns.some(
                (fn) => !isCandidate(fn) || escaped.has(find(fn)),
            );
            if (!anyEscaped) {
                const root = find(fns[0]!);
                if (
                    !isFunction(root) ||
                    members(root).filter(isFunction).length <= 1
                )
                    continue;
                const fnsInRoot = members(root).filter(isFunction);
                const sig = functionRefSignature(root);
                const callOk =
                    sig !== undefined &&
                    !closureCall.arguments.some((a) => a.spread) &&
                    sig.parameters.every((param, index) => {
                        const allAcceptUndefined = fnsInRoot.every(
                            (fn) =>
                                index >= fn.parameters.length ||
                                paramAcceptsUndefined(fn.parameters[index]!),
                        );
                        if (index < closureCall.arguments.length) {
                            const arg = closureCall.arguments[index]!.value;
                            const argRep = representation(arg);
                            const argMayBeUndefined =
                                absent(arg) ||
                                argRep.kind === "dynamic" ||
                                (argRep.kind === "optional" &&
                                    argRep.absent === "undefined") ||
                                absentOf(arg.type) === "undefined" ||
                                absentOf(arg.type) === "both";
                            if (
                                !allAcceptUndefined &&
                                acceptsUndefinedElement(param) &&
                                argMayBeUndefined
                            )
                                return false;
                            return true;
                        }
                        return (
                            acceptsUndefinedElement(param) && allAcceptUndefined
                        );
                    });
                if (callOk) continue;
                escape(
                    root,
                    `multi-closure call incompatible with FunctionRef at ${site(closureCall.node)}`,
                );
            }
            const at = site(closureCall.node);
            for (const argument of closureCall.arguments)
                escapePlace(
                    nodes.get(argument.value),
                    `argument of escaped closure call at ${at}`,
                );
            escapePlace(
                nodes.get(closureCall),
                `result of escaped closure call at ${at}`,
            );
        }
        for (const [receiver, arg] of setQueries) {
            const sets = holds(receiver).filter(isSetSite);
            if (
                sets.some(
                    (each) => !isCandidate(each) || escaped.has(find(each)),
                )
            ) {
                escapeAll(
                    holds(arg),
                    `queried on a dynamic set at ${site(arg.node)}`,
                );
                continue;
            }
            for (const set of sets) {
                const root = find(set);
                if (escaped.has(root) || !isSetSite(root)) continue;
                const elem = elementKind(root);
                if (elem?.kind !== "group") continue;
                const argHeld = holds(arg);
                if (
                    argHeld.length === 0 ||
                    untracked(arg) ||
                    argHeld.some(
                        (each) =>
                            !isCandidate(each) || find(each) !== elem.group,
                    )
                )
                    escape(
                        set,
                        `queried with a value outside its native member group at ${site(arg.node)}`,
                    );
            }
        }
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
                            (layout) => layout.kind === "literal",
                        )
                    )
                        return false;
                    const ordered = fieldNames(groupLayouts);
                    if (
                        !groupLayouts.every((layout) =>
                            isSubsequence(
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
                                        (placeStores.get(slot)?.length ?? 0) >
                                            0))
                            )
                                return false;
                            if (
                                slot?.values.some(
                                    (v) =>
                                        isCandidate(v) && !escaped.has(find(v)),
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
                                    (v) =>
                                        isCandidate(v) && !escaped.has(find(v)),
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
        const escapeDynamicSpreadExpr = (
            expr: IrExpression,
            why: string,
        ): void => {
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
                if (isSpreadWrapper(raw.left))
                    escapeSpreadSubtree(raw.left, why);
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
                    escapeAll(holds(expr), why);
                    return;
                }
            }
            for (const each of holds(expr))
                if (!canSpreadNativelyIntoDynamic(each)) escape(each, why);
        };
        for (const [target, branches, whole] of spreads) {
            for (const source of branches) {
                const sources = holds(source);
                if (
                    isCandidate(target) &&
                    !escaped.has(find(target)) &&
                    (sources.length === 0 ||
                        untracked(source) ||
                        sources.some(
                            (each) =>
                                !isLayout(each) ||
                                !isCandidate(each) ||
                                escaped.has(find(each)),
                        ))
                )
                    escape(
                        target,
                        `given a spread of an object held dynamically at ${site(source.node)}`,
                    );
            }
            if (!isCandidate(target) || escaped.has(find(target))) {
                const why = `spread into an object held dynamically at ${site(target.site)}`;
                escapeDynamicSpreadExpr(whole, why);
                if (!(branches.length === 1 && branches[0] === whole))
                    for (const source of branches)
                        escapeDynamicSpreadExpr(source, why);
            } else {
                // When a spread source's field has stores and is held dynamically
                // (e.g. escaped because some literal of the source lacks it), the
                // target's field receiving that copy cannot stay a native group.
                const targetLayouts = members(find(target)).filter(isLayout);
                for (const source of branches)
                    for (const from of holds(source)) {
                        if (!isLayout(from) || escaped.has(find(from)))
                            continue;
                        const fromLayouts = members(find(from)).filter(
                            isLayout,
                        );
                        for (const name of fieldNames(fromLayouts)) {
                            const fromSlots = fromLayouts
                                .map((layout) =>
                                    fields.get(`${layout.id}.${name}`),
                                )
                                .filter(
                                    (slot): slot is FlowNode =>
                                        slot !== undefined,
                                );
                            const hasStore = fromSlots.some(
                                (slot) =>
                                    (placeStores.get(slot)?.length ?? 0) > 0 ||
                                    (spreadCopies.get(slot)?.length ?? 0) > 0,
                            );
                            if (!hasStore) continue;
                            const fromValues = fromSlots.flatMap((slot) => [
                                ...slot.values,
                            ]);
                            const fromNative =
                                fromValues.length > 0 &&
                                fromValues.every(
                                    (each) =>
                                        isCandidate(each) &&
                                        !escaped.has(find(each)),
                                );
                            if (!fromNative)
                                for (const layout of targetLayouts)
                                    escapeAll(
                                        fields.get(`${layout.id}.${name}`)
                                            ?.values ?? [],
                                        `field ${name} receives a dynamic spread copy at ${site(source.node)}`,
                                    );
                        }
                    }
            }
        }
        // Native `Object.assign(target, ...sources)`: target and sources stay native together.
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
                            !untrackedPlaces.has(each.element) &&
                            !variantPlaces.has(each.element) &&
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
            const targetHeld = holds(target);
            const allAlive =
                assignOperandAlive(target) && sources.every(assignOperandAlive);
            if (!allAlive) {
                escapeAll(
                    targetHeld,
                    `Object.assign with a dynamic target or source at ${site(target.node)}`,
                );
                for (const source of sources)
                    escapeAll(
                        holds(source),
                        `Object.assign with a dynamic target or source at ${site(source.node)}`,
                    );
            } else {
                const targetRoots = new Set(targetHeld.map(find));
                const targetLayouts = [...targetRoots].flatMap((root) =>
                    members(root).filter(isLayout),
                );
                for (const source of sources)
                    for (const from of holds(source)) {
                        if (!isLayout(from) || escaped.has(find(from)))
                            continue;
                        const fromLayouts = members(find(from)).filter(
                            isLayout,
                        );
                        for (const name of fieldNames(fromLayouts)) {
                            const fromSlots = fromLayouts
                                .map((layout) =>
                                    fields.get(`${layout.id}.${name}`),
                                )
                                .filter(
                                    (slot): slot is FlowNode =>
                                        slot !== undefined,
                                );
                            const fromValues = fromSlots.flatMap((slot) => [
                                ...slot.values,
                            ]);
                            const fromNative =
                                fromValues.length > 0 &&
                                fromValues.every(
                                    (each) =>
                                        isCandidate(each) &&
                                        !escaped.has(find(each)),
                                );
                            const toSlots = targetLayouts
                                .map((layout) =>
                                    fields.get(`${layout.id}.${name}`),
                                )
                                .filter(
                                    (slot): slot is FlowNode =>
                                        slot !== undefined,
                                );
                            const toValues = toSlots.flatMap((slot) => [
                                ...slot.values,
                            ]);
                            const toEscaped =
                                toSlots.some(
                                    (slot) =>
                                        escapedFields.has(slot) ||
                                        hasNonAllocationStore(slot),
                                ) ||
                                toValues.some(
                                    (each) =>
                                        !isCandidate(each) ||
                                        escaped.has(find(each)),
                                );
                            if (!fromNative)
                                for (const layout of targetLayouts)
                                    escapeAll(
                                        fields.get(`${layout.id}.${name}`)
                                            ?.values ?? [],
                                        `field ${name} receives a dynamic Object.assign copy at ${site(source.node)}`,
                                    );
                            if (toEscaped)
                                escapeAll(
                                    fromValues,
                                    `field ${name} is copied into a dynamic Object.assign target field at ${site(source.node)}`,
                                );
                        }
                    }
            }
        }
        // A set or monomorphic array spread into an array: dynamic together.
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
        for (const [target, source] of spreadArrays) {
            if (escaped.has(find(source)))
                escape(
                    target,
                    `given a spread of an array held dynamically at ${site(source.node)}`,
                );
            if (escaped.has(find(target)))
                escape(
                    source,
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
                held.some(
                    (each) => !isCandidate(each) || escaped.has(find(each)),
                )
            );
        };
        for (const [left, right] of equalityPairs) {
            const leftHeld = holds(left);
            const rightHeld = holds(right);
            if (leftHeld.length > 0 && isDynamicValueSide(right))
                escapeAll(
                    leftHeld,
                    `a native allocation compared against a dynamic value at ${site(left.node)}`,
                );
            if (rightHeld.length > 0 && isDynamicValueSide(left))
                escapeAll(
                    rightHeld,
                    `a native allocation compared against a dynamic value at ${site(right.node)}`,
                );
            // Single-site closure structs (`env_N`) have no object identity or `operator==`;
            // multi-closure `FunctionRef` groups carry their own identity.
            const isNullishConst = (expr: IrExpression): boolean => {
                const raw = unview(expr);
                return (
                    raw.kind === "constant" &&
                    (raw.value === null || raw.value === undefined)
                );
            };
            const escapeSingleClosures = (
                expr: IrExpression,
                held: readonly Allocation[],
            ): void => {
                for (const each of held)
                    if (
                        isFunction(each) &&
                        isCandidate(each) &&
                        members(find(each)).filter(isFunction).length <= 1
                    )
                        escape(
                            each,
                            `single-site closure compared for equality at ${site(expr.node)}`,
                        );
            };
            if (!isNullishConst(right)) escapeSingleClosures(left, leftHeld);
            if (!isNullishConst(left)) escapeSingleClosures(right, rightHeld);
        }
        for (const fn of closureCandidates)
            if (escaped.has(find(fn))) {
                if (
                    !closedMethodOnly.has(fn) &&
                    !neverCalledDynamically.has(fn)
                )
                    calledDynamically(fn, "a closure held dynamically");
            } else {
                const root = find(fn);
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
                    if (reachesItself(fn))
                        escape(fn, "a closure its own cells hold");
                    else nonSelfReaching.add(fn);
                }
            }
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
        for (const native of all) {
            if (!escaped.has(find(native)) || propagatedEscaped.has(native))
                continue;
            propagatedEscaped.add(native);
            const holder = `held by ${describeAllocation(find(native))}, held dynamically`;
            if (
                isArraySite(native) ||
                isMapSite(native) ||
                isDictionarySite(native) ||
                isSetSite(native) ||
                isTypedSite(native)
            )
                escapePlace(native.element, holder);
            else if (isPromiseSite(native)) {
                escapePlace(native.element, holder);
                escapePlace(returns.get(native.function), holder);
                for (const sibling of promiseSitesByFunction.get(
                    native.function,
                ) ?? [])
                    escape(sibling, holder);
            } else if (isLayout(native)) {
                const list = fieldsByLayoutId.get(native.id);
                if (list) for (const place of list) escapePlace(place, holder);
            }
        }
        for (const place of variantPlaces) {
            const vals = place.values;
            if (vals.length === 0) continue;
            if (
                vals.some(
                    (each) => !isCandidate(each) || escaped.has(find(each)),
                )
            ) {
                escapePlace(
                    place,
                    "held in a variant with a value held dynamically",
                );
                continue;
            }
            const placeType = placeTypes.get(place);
            if (placeType) {
                if (
                    (placeType.flags &
                        (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !==
                    0
                ) {
                    escapePlace(
                        place,
                        "held in a variant whose type is any or unknown",
                    );
                    continue;
                }
                const membersOfType = unionMembers(placeType).filter(
                    (m) =>
                        (m.flags &
                            (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) ===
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
                    escapePlace(
                        place,
                        "held in a variant whose type admits an untracked value",
                    );
                }
            }
        }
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
                    escape(
                        root,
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
                    escape(root, "its elements are of no one native kind");
                } else if (
                    element.kind === "group" &&
                    escaped.has(element.group)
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
                        escape(
                            root,
                            "its variant elements are held dynamically",
                        );
                } else if (
                    isSetSite(root) &&
                    element.kind === "group" &&
                    (isFunction(element.group) ||
                        isPromiseSite(element.group) ||
                        isJsonSite(element.group))
                )
                    escape(root, "its elements have no native set identity");
            } else if (isPromiseSite(root) && !escaped.has(root)) {
                if (reachesItself(root)) {
                    escape(root, "a promise holding itself");
                    continue;
                }
                const element = promiseElementKind(root);
                if (!element) {
                    escape(root, "its settled value is of no one native kind");
                } else if (
                    element.kind === "group" &&
                    escaped.has(element.group)
                )
                    escape(root, "its settled value is held dynamically");
            }
        }
    }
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
            tupleStores,
            tupleWrites,
            untrackedPlaces,
            variantPlaces,
            representation,
            isCandidate,
            find,
            holds,
            members,
            fieldNames,
            lacked,
        });
    const structFields = resolveStructFields();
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
    const mapKeys = new Map<MapSite, "string" | "number" | "weak">();
    for (const root of new Set(groups.values()))
        if (isMapSite(root))
            mapKeys.set(
                root,
                [...keyKinds.get(root)!][0] as "string" | "number" | "weak",
            );
    for (const layout of program.layouts)
        if (!isCandidate(layout))
            dynamic.set(layout, layoutIneligibility(layout));
    for (const native of all)
        if (escaped.has(find(native)))
            dynamic.set(native, reasons.get(find(native))!);
    // Compute sealed closed method calls after the escape fixpoint:
    // a receiver is sealed only when every possible value entering it came through
    // tracked allocations and no escaped/leaked object or untracked caller can feed it.
    const unsealedParamsOf = new Set<IrFunction>(unsealedFunctions);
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
    // Track element containers (ArraySite / SetSite) that receive elements via
    // spreads, `new Set(iterable)`, `Array.from`, or `Array.prototype.concat`
    // so `sealedElementContainer` rejects any container fed by an unsealed or
    // untracked source.
    const taintedElementContainers = new Set<ArraySite | SetSite>();
    const containerDeps = new Map<
        ArraySite | SetSite,
        Array<{ readonly expr: IrExpression; readonly allowSet: boolean }>
    >();
    const addContainerDep = (
        target: ArraySite | SetSite,
        expr: IrExpression,
        allowSet: boolean,
    ): void => {
        let list = containerDeps.get(target);
        if (!list) containerDeps.set(target, (list = []));
        list.push({ expr, allowSet });
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expr) => {
                if (expr.kind === "this") enclosingFunction.set(expr, fn);
                if (expr.kind === "array") {
                    const target = sites.get(expr.node);
                    if (target)
                        for (const elem of expr.elements)
                            if (elem.spread)
                                addContainerDep(target, elem.value, true);
                } else if (
                    expr.kind === "new-intrinsic" &&
                    expr.name === "Set" &&
                    expr.arguments.length > 0
                ) {
                    const target = setSites.get(expr.node);
                    if (target) {
                        const first = expr.arguments[0]!;
                        if (first.spread) taintedElementContainers.add(target);
                        else if (!isNullishConstant(unview(first.value)))
                            addContainerDep(target, first.value, true);
                    }
                } else if (
                    expr.kind === "call" &&
                    expr.callee.kind === "intrinsic"
                ) {
                    const name = expr.callee.name;
                    if (name === "Array.from") {
                        const target = sites.get(expr.node);
                        if (target) {
                            if (
                                expr.arguments.length !== 1 ||
                                expr.arguments[0]!.spread
                            )
                                taintedElementContainers.add(target);
                            else
                                addContainerDep(
                                    target,
                                    expr.arguments[0]!.value,
                                    true,
                                );
                        }
                    } else if (name === "Array.prototype.concat") {
                        const target = sites.get(expr.node);
                        if (target) {
                            if (!expr.callee.receiver)
                                taintedElementContainers.add(target);
                            else
                                addContainerDep(
                                    target,
                                    expr.callee.receiver,
                                    false,
                                );
                            for (const arg of expr.arguments) {
                                if (arg.spread) {
                                    taintedElementContainers.add(target);
                                } else {
                                    const argNonNull =
                                        checker.getNonNullableType(
                                            arg.value.type,
                                        );
                                    if (
                                        checker.isArrayType(argNonNull) ||
                                        checker.isTupleType(argNonNull) ||
                                        holds(arg.value).some(isArraySite)
                                    )
                                        addContainerDep(
                                            target,
                                            arg.value,
                                            false,
                                        );
                                }
                            }
                        }
                    } else if (
                        (name === "Array.prototype.push" ||
                            name === "Array.prototype.unshift" ||
                            name === "Array.prototype.splice") &&
                        expr.callee.receiver
                    ) {
                        for (const arg of expr.arguments) {
                            if (!arg.spread) continue;
                            for (const held of holds(expr.callee.receiver))
                                if (isArraySite(held))
                                    addContainerDep(held, arg.value, true);
                        }
                    } else if (
                        name === "Set.prototype.add" &&
                        expr.callee.receiver &&
                        expr.arguments.some((a) => a.spread)
                    ) {
                        for (const held of holds(expr.callee.receiver))
                            if (isSetSite(held))
                                taintedElementContainers.add(held);
                    }
                }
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
    // Refine `reshaped` using whole-program `untracked` and escape analysis for
    // `Object.assign` calls: a mixed tracked + untracked source can carry excess
    // own properties at run time and reshape `target`, so `sealedMethodCalls`
    // and `IrStorage.field` must treat `target` as reshaped.
    const reshapedLayouts = new Map(reshaped);
    reshapeAssignTargets(
        flow.objectAssigns,
        reshapedLayouts,
        (_target, source, literals) =>
            !untracked(source) &&
            literals.every((s) => isCandidate(s) && !escaped.has(find(s))),
    );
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
            taintedElementContainers.has(alloc) ||
            leakedAllocations.has(alloc) ||
            untrackedPlaces.has(alloc.element) ||
            variantPlaces.has(alloc.element) ||
            alloc.element.values.length === 0 ||
            !alloc.element.values.every(sealedLayout) ||
            visitingContainers.has(alloc)
        )
            return false;
        visitingContainers.add(alloc);
        const deps = containerDeps.get(alloc) ?? [];
        const depsOk = deps.every(({ expr, allowSet: depAllowSet }) => {
            const iter = mapIteration(expr);
            if (iter && iter.part !== "members") return false;
            const sourceExpr = iter ? iter.receiver : expr;
            const sourceAllowSet = iter ? true : depAllowSet;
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
        if (
            exprNode &&
            (untrackedPlaces.has(exprNode) || variantPlaces.has(exprNode))
        )
            return false;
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
                !untrackedPlaces.has(localNode) &&
                !variantPlaces.has(localNode) &&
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
                    if (
                        slot === undefined ||
                        untrackedPlaces.has(slot) ||
                        variantPlaces.has(slot)
                    )
                        return false;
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
            if (
                retNode === undefined ||
                untrackedPlaces.has(retNode) ||
                variantPlaces.has(retNode)
            )
                return false;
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
            if (
                localNode === undefined ||
                untrackedPlaces.has(localNode) ||
                variantPlaces.has(localNode)
            )
                continue;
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
    // A site's one or two candidate closures, in id order, are its targets.
    const speculate = (
        calls: Map<IrExpression, readonly IrClosedMethodTarget[]>,
        call: IrExpression,
        candidates: ReadonlySet<IrFunction>,
    ): void => {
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
        !functionRefs.has(alloc) &&
        (!isCandidate(alloc) || escaped.has(find(alloc)));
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
    // `bbl::ir::call` in `emit-cpp.ts`, so its dynamic Args thunk is live.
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
        groups,
        elements,
        structFields,
        resolveStructFields,
        absents,
        lacked,
        keys: mapKeys,
        calledLocals,
        dynamic,
        tuples,
        closedMethodCalls,
        sealedMethodCalls,
        closedMethodOnly,
        neverCalledDynamically,
        reachableFunctions,
        closedMethodClosures,
        speculativeMethodCalls,
        speculativeValueCalls,
        speculativeClosures,
        settledAsync,
        promises,
        untrackedPlaces,
        variantPlaces,
        functionRefs,
        reshaped: reshapedLayouts,
    };
}
