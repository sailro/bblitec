import ts from "typescript";
import { site } from "./print.js";
import {
    arrayElementType,
    boundedTupleElements,
    unionMembers,
} from "../compiler/type-facts.js";
import {
    classMethod,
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
    isNullishConstant,
    localInitializer,
    unview,
} from "./model.js";
import { walkFunction } from "./walk.js";
import {
    NATIVE_HANDLE_ARRAY_KINDS,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import type { StorageFlowResult } from "./storage-flow.js";
import { checkNativeUses } from "./storage-native-uses.js";
import {
    resolveNativeStructFields,
    type SpreadCopy,
} from "./storage-native-fields.js";
import {
    DATA_VIEW,
    absentOf,
    calledFunction,
    constantIndex,
    describeAllocation,
    dictionaryValueType,
    directCallback,
    functionIndex,
    isArraySite,
    isDictionarySite,
    isElementSite,
    isFunction,
    isJsonSite,
    isLayout,
    isMapSite,
    isPromiseSite,
    isSetSite,
    isTypedSite,
    localClosure,
    mapIteration,
    mapMethodCall,
    matchesNarrowedType,
    nativeMapMethod,
    nativeWeakMapMethod,
    primitiveUnionMembers,
    representationOf,
    setMemberType,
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
                          ? `closure:${functionIndex(program, native)}`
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
    const untested = <Key>(places: ReadonlyMap<Key, FlowNode>): FlowNode[] =>
        [...places]
            .filter(([key]) => !tested.has(key as object))
            .map(([, place]) => place);
    const valuePlaces = new Set<FlowNode>([
        ...untested(nodes),
        ...untested(returns),
    ]);
    const placeTypes = new Map<FlowNode, ts.Type>();
    for (const [key, place] of nodes) {
        if ("type" in key && key.type)
            placeTypes.set(place, (key as { readonly type: ts.Type }).type);
    }
    for (const [fn, place] of returns) {
        if (!fn.async && !fn.generator) placeTypes.set(place, fn.returnType);
    }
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
    const mixed: FlowNode[] = [];
    const variantPlaces = new Set<FlowNode>();
    for (const place of places) {
        const values = [...place.values];
        const natives = values.filter(isCandidate);
        if (natives.length === 0) continue;
        const kinds = new Set(natives.map(nativeKind));
        if (natives.length !== values.length) {
            mixed.push(place);
        } else if (kinds.size === 1) {
            natives.forEach((each) => union(each, natives[0]!));
        } else if (
            valuePlaces.has(place) &&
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
                    else
                        for (const source of sources)
                            if (isArraySite(source)) union(source, target);
                }
            }
        });
    // A struct's field (or a tuple's slot) is one place across the allocations
    // it unites: what their slots hold is one group too, to a fixed point.
    for (let united = true; united;) {
        united = false;
        const layoutsOf = new Map<Native, IrLayout[]>();
        for (const layout of program.layouts)
            if (isCandidate(layout)) {
                const root = find(layout);
                let list = layoutsOf.get(root);
                if (!list) layoutsOf.set(root, (list = []));
                list.push(layout);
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
                const values = arrays.flatMap((each) => [
                    ...(each.slots?.get(index)?.values ?? []),
                ]);
                const natives = values.filter(isCandidate);
                if (natives.length === 0) continue;
                const kinds = new Set(natives.map(nativeKind));
                if (natives.length !== values.length || kinds.size > 1) {
                    escapeAll(
                        values,
                        `tuple slot ${index} holds values of several kinds`,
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
    }
    // A map's keys are all strings or all numbers, as every key its
    // methods take is; a weak map's keys are weak-keyable non-handle objects.
    const keyKinds = new Map<Native, Set<string>>();
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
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
        ...[...sites.values()].flatMap((arraySite): [ts.Type, FlowNode][] => {
            if (!arraySite.slots || !ts.isExpression(arraySite.node)) return [];
            const type =
                checker.getContextualType(arraySite.node) ??
                checker.getTypeAtLocation(arraySite.node);
            const elems = boundedTupleElements(checker, type);
            if (!elems) return [];
            const entries: [ts.Type, FlowNode][] = [];
            elems.forEach((elem, index) => {
                const slot = arraySite.slots?.get(index);
                if (slot) entries.push([elem.type, slot]);
            });
            return entries;
        }),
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
    const trackedIntrinsicReceivers = new Set([
        "Array.prototype.push",
        "Array.prototype.unshift",
        "Array.prototype.pop",
        "Array.prototype.shift",
        "Array.prototype.slice",
        "Array.prototype.includes",
        "Array.prototype.indexOf",
        "Array.prototype.lastIndexOf",
        "Array.prototype.at",
        "Array.prototype.forEach",
        "Array.prototype.map",
        "Array.prototype.filter",
        "Array.prototype.some",
        "Array.prototype.every",
        "Array.prototype.find",
        "Array.prototype.findIndex",
        "Map.prototype.set",
        "Map.prototype.get",
        "Map.prototype.has",
        "Map.prototype.delete",
        "Map.prototype.values",
        "Map.prototype.entries",
        "WeakMap.prototype.set",
        "WeakMap.prototype.get",
        "WeakMap.prototype.has",
        "WeakMap.prototype.delete",
        "Set.prototype.add",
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
                        markTracked(value.value);
                        if (value.target.kind === "property") {
                            markTracked(value.target.object);
                            markOpenMethod(
                                value.target.object,
                                value.target.name,
                            );
                        } else if (value.target.kind === "element") {
                            markTracked(value.target.object);
                            markTracked(value.target.index);
                            markOpenLayout(value.target.object);
                        } else if (value.target.kind === "private") {
                            markTracked(value.target.object);
                        }
                        break;
                    case "new":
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
                            value.arguments.every((a) => !a.spread)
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
                            value.arguments.every((a) => !a.spread)
                        ) {
                            markTracked(callee.receiver);
                            for (const arg of value.arguments)
                                markTracked(arg.value);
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
                    case "for-of":
                        markTracked(statement.iterable);
                        break;
                    case "switch":
                        markTracked(statement.discriminant);
                        for (const clause of statement.cases)
                            markTracked(clause.test);
                        break;
                    case "return":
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
    const leakedAllocations = new Set<Allocation>();
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (trackedExprs.has(value)) return;
            for (const held of holds(value)) leakedAllocations.add(held);
        });
    for (let grew = true; grew;) {
        grew = false;
        for (const alloc of [...leakedAllocations]) {
            if (isLayout(alloc)) {
                for (const name of fieldsOf(alloc))
                    for (const held of fields.get(`${alloc.id}.${name}`)
                        ?.values ?? [])
                        if (!leakedAllocations.has(held)) {
                            leakedAllocations.add(held);
                            grew = true;
                        }
            } else if (
                isArraySite(alloc) ||
                isMapSite(alloc) ||
                isDictionarySite(alloc)
            ) {
                for (const held of alloc.element.values)
                    if (!leakedAllocations.has(held)) {
                        leakedAllocations.add(held);
                        grew = true;
                    }
            }
        }
    }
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
                method.async ||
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
                each.async ||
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
                for (const arg of call.arguments)
                    for (const held of holds(arg.value))
                        if (!leakedAllocations.has(held)) {
                            leakedAllocations.add(held);
                            changed = true;
                        }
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
    for (const fn of closedMethodClosures)
        escape(fn, "tagged closure for closed-set interface method dispatch");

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
                !closedMethodOnly.has(value.function)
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
    const calledDynamically = (fn: IrFunction, why: string): void => {
        const reason = `taken or returned by ${fn.name || "a function"} (${site(fn.declaration)}), called dynamically: ${why}`;
        for (const parameter of fn.parameters)
            escapeAll(holds(parameter.local), reason);
        escapeAll(returns.get(fn)?.values ?? [], reason);
    };
    for (const [fn, why] of dynamicFunctions) calledDynamically(fn, why);
    // What an async function returns settles a promise value, unless
    // each call stays native (`nativeAsync`).
    for (const fn of program.functions)
        if (fn.async && !nativeAsync.has(fn))
            escapeAll(
                returns.get(fn)?.values ?? [],
                `returned by ${fn.name || "an async function"} (${site(fn.declaration)}), whose promise is held as a value`,
            );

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
            if (supported) dataViews.push([typed, owner?.object]);
            else
                escape(
                    typed,
                    "a DataView of a source native code does not view",
                );
        });

    const {
        typedCopies,
        typedCopySources,
        equalityPairs,
        setQueries,
        boxedValueSources,
        tupleSpreadCalls,
        indexedRecords,
        notTuples,
        lengthReads,
    } = checkNativeUses({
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
        keys,
        viewedBuffers,
    });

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
    const isPrimitiveRep = (rep: IrRepresentation): boolean =>
        rep.kind === "number" ||
        rep.kind === "string" ||
        rep.kind === "boolean" ||
        rep.kind === "bigint" ||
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
                valuePlaces.has(place) &&
                place.values.size > 0 &&
                isPrimitiveStore(value)
            ) {
                variantPlaces.add(place);
            } else {
                escapeAll(
                    place.values,
                    `stored with a value the analysis does not follow at ${site(value.node)}`,
                );
                untrackedPlaces.add(place);
            }
        }
    };
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                switch (value.kind) {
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
                                    stored(held.element, value.value);
                                    const index = constantIndex(target.index);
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
                                            fields.get(`${held.id}.${name}`),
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
                                if (isLayout(held)) {
                                    const method = classMethod(
                                        held.class,
                                        name,
                                    );
                                    if (method) {
                                        method.parameters.forEach(
                                            (parameter, index) =>
                                                stored(
                                                    nodes.get(parameter.local),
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
                                        value.layout.fields[member.field]!.name,
                                    ),
                                    member.value,
                                );
                            else if (member.kind === "spread")
                                for (const each of value.layout.fields) {
                                    const slot = field(value.layout, each.name);
                                    spreadCopies.set(slot, [
                                        ...(spreadCopies.get(slot) ?? []),
                                        {
                                            object: member.value,
                                            name: each.name,
                                            set: value.members.some(
                                                (other) =>
                                                    other.kind === "field" &&
                                                    value.layout.fields[
                                                        other.field
                                                    ]!.name === each.name,
                                            ),
                                        },
                                    ]);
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
                                    value.elements.map((each) => [each.value]),
                                );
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
    const contents = (native: Native): Allocation[] =>
        isFunction(native)
            ? native.captures
                  .filter((local) => !globals.has(local))
                  .flatMap((local) => holds(local))
            : isArraySite(native) ||
                isMapSite(native) ||
                isDictionarySite(native) ||
                isSetSite(native) ||
                isPromiseSite(native)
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
    // An element container's elements are all one primitive (or handle for sets),
    // or all one native group, which its element type names too.
    const elementKind = (
        root: ElementSite,
        visiting = new Set<ElementSite>(),
    ): NativeElement | undefined => {
        if (visiting.has(root)) return undefined;
        visiting.add(root);
        const sitesOf = members(root).filter(isElementSite);
        const held = sitesOf.flatMap((each) => [...each.element.values]);
        const stores = sitesOf.flatMap(
            (each) => placeStores.get(each.element) ?? [],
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
                            (representation(source.value).kind === "number" ||
                                holds(source.value).some(
                                    (held) =>
                                        isArraySite(held) || isTypedSite(held),
                                )))));
            if (!supported)
                escape(
                    typed,
                    "a typed array of a source native code does not copy",
                );
            else if (!view && source && holds(source.value).length > 0)
                copiedFrom.push([typed, source.value]);
        });
    // The arrays library operations create: native only where native
    // code spells the operation, over a native receiver.
    const created: [ArraySite, IrExpression & { kind: "call" }][] = [];
    const callbackCalls: [IrExpression & { kind: "call" }, IrFunction][] = [];
    for (const fn of program.functions)
        walkFunction(fn, (value) => {
            if (value.kind !== "call") return;
            const createdSite = sites.get(value.node);
            if (createdSite && isCandidate(createdSite))
                created.push([createdSite, value]);
            const callback = directCallback(value);
            if (callback) callbackCalls.push([value, callback]);
        });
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
    const nativeCall = (call: IrExpression & { kind: "call" }): boolean => {
        const callee = call.callee;
        if (callee.kind !== "intrinsic") return false;
        const keyed = keysOf(call);
        if (keyed) return nativeReceiver(keyed);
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
    // A layout native code never holds (a class's, a reshaped
    // literal's) holds its fields dynamically.
    // Its fields are every key stored into it, declared or added.
    const fieldsByLayoutId = new Map<
        number,
        (typeof fields extends ReadonlyMap<string, infer V> ? V : never)[]
    >();
    for (const [key, place] of fields) {
        const dot = key.indexOf(".");
        if (dot <= 0) continue;
        const id = Number(key.slice(0, dot));
        let list = fieldsByLayoutId.get(id);
        if (!list) fieldsByLayoutId.set(id, (list = []));
        list.push(place);
    }
    for (const layout of program.layouts) {
        if (!candidate(layout)) {
            const list = fieldsByLayoutId.get(layout.id);
            if (!list) continue;
            const why = `held by ${describeAllocation(layout)}: ${layoutIneligibility(layout)}`;
            for (const place of list) escapeAll(place.values, why);
        }
    }
    const allRoots = [...new Set(all.map(find))];
    // A struct's field is one place across its group's layouts: a
    // value the analysis does not follow in one slot is in all.
    for (const native of all)
        if (isLayout(native) && !escaped.has(find(native)))
            for (const name of fieldsOf(native))
                if (untrackedPlaces.has(fields.get(`${native.id}.${name}`)!))
                    for (const layout of members(find(native)).filter(isLayout))
                        escapeAll(
                            fields.get(`${layout.id}.${name}`)?.values ?? [],
                            `field ${name} is given a value the analysis does not follow`,
                        );
    const promiseSitesByFunction = new Map<IrFunction, PromiseSite[]>();
    for (const ps of promiseSites.values()) {
        let list = promiseSitesByFunction.get(ps.function);
        if (!list) promiseSitesByFunction.set(ps.function, (list = []));
        list.push(ps);
    }
    const promiseElementKey = (element: NativeElement): string =>
        element.kind === "group"
            ? `group:${String(all.indexOf(element.group))}`
            : element.representation.kind === "handle"
              ? `handle:${element.representation.handle}`
              : `held:${element.representation.kind}`;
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
            const held = [...ps.element.values];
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
            const key = promiseElementKey(elem);
            if (common === undefined) {
                common = elem;
                commonKey = key;
            } else if (commonKey !== key) return undefined;
        }
        return common;
    };
    const propagatedEscaped = new Set<Native>();
    const nonSelfReaching = new Set<IrFunction>();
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
                    ? (call.callee.receiver ?? valuesOf(call))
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
        // A DataView held dynamically reads its typed array's buffer
        // object, which only a dynamic typed array has.
        for (const [viewSite, owner] of dataViews)
            if (owner && escaped.has(find(viewSite)))
                escapeAll(
                    holds(owner),
                    "a typed array whose buffer a dynamic DataView reads",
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
        for (const [spreadCall, spreadExpr, targetFn] of tupleSpreadCalls) {
            const held = holds(spreadExpr);
            const isNativeTuple =
                held.length > 0 &&
                held.every(
                    (each) =>
                        isArraySite(each) &&
                        isCandidate(each) &&
                        !escaped.has(find(each)) &&
                        tupleOf(find(each)) !== undefined,
                );
            if (!isNativeTuple) {
                escapeAll(
                    held,
                    `spread into a call without a native tuple at ${site(spreadCall.node)}`,
                );
                if (targetFn)
                    calledDynamically(
                        targetFn,
                        `called with a dynamic spread at ${site(spreadCall.node)}`,
                    );
            }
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
        // An object spread into a literal: native together.
        for (const [target, source] of spreads) {
            const sources = holds(source);
            if (
                isCandidate(target) &&
                !escaped.has(find(target)) &&
                (sources.length === 0 ||
                    untracked(source) ||
                    sources.some(
                        (each) => !isCandidate(each) || escaped.has(find(each)),
                    ))
            )
                escape(
                    target,
                    `given a spread of an object held dynamically at ${site(source.node)}`,
                );
            if (!isCandidate(target) || escaped.has(find(target))) {
                escapeAll(
                    sources,
                    `spread into an object held dynamically at ${site(target.site)}`,
                );
            } else {
                // When a spread source's field has stores and is held dynamically
                // (e.g. escaped because some literal of the source lacks it), the
                // target's field receiving that copy cannot stay a native group.
                const targetLayouts = members(find(target)).filter(isLayout);
                for (const from of sources) {
                    if (!isLayout(from) || escaped.has(find(from))) continue;
                    const fromLayouts = members(find(from)).filter(isLayout);
                    for (const name of fieldNames(fromLayouts)) {
                        const fromSlots = fromLayouts
                            .map((layout) => fields.get(`${layout.id}.${name}`))
                            .filter(
                                (slot): slot is FlowNode => slot !== undefined,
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
        for (const [target, source] of typedCopySources) {
            const targetHeld = holds(target);
            if (
                targetHeld.length === 0 ||
                targetHeld.some(
                    (each) => !isCandidate(each) || escaped.has(find(each)),
                )
            )
                escapeAll(
                    holds(source),
                    "a typed array copied into a dynamic one",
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
        }
        for (const fn of closureCandidates)
            if (escaped.has(find(fn))) {
                if (!closedMethodOnly.has(fn))
                    calledDynamically(fn, "a closure held dynamically");
            } else if (!nonSelfReaching.has(fn)) {
                if (reachesItself(fn))
                    escape(fn, "a closure its own cells hold");
                else nonSelfReaching.add(fn);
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
                escapeAll(native.element.values, holder);
            else if (isPromiseSite(native)) {
                escapeAll(native.element.values, holder);
                escapeAll(returns.get(native.function)?.values ?? [], holder);
                for (const sibling of promiseSitesByFunction.get(
                    native.function,
                ) ?? [])
                    escape(sibling, holder);
            } else if (isLayout(native)) {
                const list = fieldsByLayoutId.get(native.id);
                if (list)
                    for (const place of list) escapeAll(place.values, holder);
            }
        }
        for (const place of variantPlaces) {
            const vals = [...place.values];
            if (vals.length === 0) continue;
            if (
                vals.some(
                    (each) => !isCandidate(each) || escaped.has(find(each)),
                )
            ) {
                escapeAll(
                    vals,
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
                    escapeAll(
                        vals,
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
                    escapeAll(
                        vals,
                        "held in a variant whose type admits an untracked value",
                    );
                }
            }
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
    const structFields = resolveNativeStructFields({
        checker,
        engineObjects,
        bakedVideos,
        fields,
        groups,
        tuples,
        placeStores,
        spreadCopies,
        tupleStores,
        tupleWrites,
        representation,
        isCandidate,
        find,
        holds,
        members,
        fieldNames,
        lacked,
    });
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
    return {
        groups,
        elements,
        structFields,
        absents,
        keys: mapKeys,
        calledLocals,
        dynamic,
        tuples,
        closedMethodCalls,
        closedMethodOnly,
        closedMethodClosures,
        settledAsync,
        promises,
        variantPlaces,
    };
}
