import ts from "typescript";
import { TestedReads } from "./tested-reads.js";
import { libraryName } from "../compiler/symbols.js";
import {
    admitsUndefined,
    arrayElementType,
    stringLiteralValues,
    absentOf,
    mayStringifyNothing,
    type Absent,
} from "../compiler/type-facts.js";
import {
    assertedPresent,
    engineCallName,
    type IrBlock,
    type IrExpression,
    type IrFunction,
    type IrLayout,
    type IrLocal,
    type IrProgram,
    type IrRepresentation,
    type IrStored,
    isNullishConstant,
    unview,
} from "./model.js";
import { absentAt } from "./storage-absences.js";
import { mayFallThrough, walkFunction } from "./walk.js";
import type { HandleKind } from "../compiler/data-types/handle-kinds.js";
import {
    isHandleKind,
    SCENE_NODE_HANDLES,
} from "../compiler/data-types/handles.js";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import { ownContainers } from "./engine.js";
import { engineOperation, FRAME_GRAPH_CONTEXT } from "../engine-operations.js";
import type { StorageFlowResult } from "./storage-flow.js";
import { createValueKinds } from "./storage-kinds.js";
import {
    isProvenOptionalPrimitive,
    readsOptionalPrimitive,
    type ProvenOptionalPrimitiveContext,
} from "./storage-native-fields.js";
import {
    assertsEngineObject,
    ELEMENT_CALLBACKS,
    COLLECTION_FOR_EACH,
    calledFunction,
    collectionPartType,
    constantIndex,
    engineHandleKind,
    helperReadHandle,
    isArraySite,
    isDictionarySite,
    isFunction,
    isJsonSite,
    isHostType,
    isLayout,
    isMapSite,
    isPrimitiveRep,
    isPromiseSite,
    isSetSite,
    isTypedSite,
    matchesNarrowedType,
    objectEntriesOf,
    primitiveUnionMembers,
    representationOf,
    unboxed,
    type Allocation,
    type FlowNode,
    type NativeField,
    type NativeGroups,
} from "./storage-types.js";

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
 * A native group's value held where a place admits `absent`: a struct
 * reference is absent itself; another native value is optional
 * (`analyzeNativeAllocations` keeps one absent value per group).
 */
export function placeRepresentation(
    native: IrRepresentation,
    absent: Absent,
): IrRepresentation {
    if (absent === "none" || native.kind === "json") return native;
    // A struct reference to none is the absent value its group keeps; one
    // that is also absent another way is an optional reference, whose none
    // is the other value. Another native value admitting both is an
    // optional of an optional: none undefined, an inner none null.
    if (native.kind === "struct") {
        if (absent === "both" && native.absent === "none")
            return {
                kind: "optional",
                value: { kind: "optional", value: native, absent: "null" },
                absent: "undefined",
            };
        if (native.absent === absent) return native;
        const other = native.absent === "undefined" ? "null" : "undefined";
        return {
            kind: "optional",
            value: native,
            absent: absent === "both" ? other : absent,
        };
    }
    return absent === "both"
        ? {
              kind: "optional",
              value: { kind: "optional", value: native, absent: "null" },
              absent: "undefined",
          }
        : { kind: "optional", value: native, absent };
}

/**
 * Resolves value representations, unchecked/lenient reads, settled async
 * coroutines, and library-class local bindings. Runs once before native
 * allocation analysis and re-decides unchecked locals once native structs
 * are bound via `bindNatives`.
 */
export interface RepresentationResolver {
    readonly representation: (value: IrStored) => IrRepresentation;
    readonly settled: (fn: IrFunction) => IrRepresentation | undefined;
    readonly lenient: (value: IrExpression) => boolean;
    readonly libraryClass: (value: IrExpression) => string | undefined;
    readonly bindNatives: (
        natives: NativeGroups,
        groupRepresentation: (root: Allocation) => IrRepresentation,
    ) => void;
    readonly decideUnchecked: () => void;
}

/**
 * Builds the representation resolver over the solved flow graph.
 */
export function createRepresentationResolver(
    program: IrProgram,
    checker: ts.TypeChecker,
    flow: StorageFlowResult,
    bakedVideos: boolean,
): RepresentationResolver {
    const {
        awaitedOnly,
        entryLoops,
        tested,
        numericOperands,
        emptySlots,
        nodes,
        returns,
        fieldsOf,
        fieldFunctions,
        valueFunctions,
        readsLacked,
        storedNode,
        storesOf,
    } = flow;

    /** Whether `value` is asserted present, and checked so where it is read. */
    const assertsPresent = (value: IrExpression): boolean =>
        assertedPresent(value) && !emptySlots.unasserted.has(value);
    /** The one native object every store of a field slot produces (`producedHandle`). */
    const producedSlot = (layout: IrLayout, name: string) => {
        const stores = storesOf(layout, name);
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
                callee.kind === "intrinsic" && callee.receiver
                    ? COLLECTION_FOR_EACH.has(callee.name)
                        ? collectionPartType(
                              checker,
                              callee.receiver.type,
                              callee.name === "Map.prototype.forEach"
                                  ? "values"
                                  : "members",
                          )
                        : ELEMENT_CALLBACKS.has(callee.name)
                          ? arrayElementType(checker, callee.receiver.type)
                          : undefined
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

    const testedReads = new TestedReads(checker, program.modules);
    const kinds = createValueKinds(program, checker, flow, testedReads);

    // The native allocations, once decided (`analyzeNativeAllocations`, which
    // reads the representations it does not change).
    let nativeState: NativeGroups | undefined;
    let groupRepresentationFn:
        ((root: Allocation) => IrRepresentation) | undefined;
    /** Each native struct's fields by name, by its id (`nativeField`), indexed once storage decided them. */
    let structFieldsById:
        Map<number, ReadonlyMap<string, NativeField>> | undefined;

    const nativeRepresentation = (
        place: FlowNode | undefined,
        type: ts.Type,
        uncheckedNonNullLocal = false,
        literal = false,
    ): IrRepresentation | undefined => {
        if (
            !nativeState ||
            !groupRepresentationFn ||
            !place ||
            place.values.length === 0
        )
            return undefined;
        if (nativeState.opaque.has(place)) return undefined;
        const allValues = place.values;
        const allMapped = allValues.map((value) =>
            isLayout(value) ||
            isArraySite(value) ||
            isMapSite(value) ||
            isSetSite(value) ||
            isDictionarySite(value) ||
            isTypedSite(value) ||
            isJsonSite(value) ||
            isPromiseSite(value) ||
            isFunction(value)
                ? nativeState!.groups.get(value)
                : undefined,
        );
        if (allMapped.some((root) => !root)) return undefined;
        // A local given what a list may not hold is undefined then too.
        const stated = literal ? "none" : absentAt(place, type);
        const absent = !uncheckedNonNullLocal
            ? stated
            : stated === "none" || stated === "undefined"
              ? "undefined"
              : "both";
        const distinctRoots = new Set(allMapped as Allocation[]);
        const prims = primitiveUnionMembers(checker, type);
        if (distinctRoots.size === 1 && prims.length === 0) {
            const [root] = distinctRoots;
            const groupRep = groupRepresentationFn(root!);
            return placeRepresentation(groupRep, absent);
        }
        // `JsonValue` natively carries JS primitives/null/undefined; never wrap
        // it in a `std::variant` with primitives or other native kinds. One
        // read of parsed JSON that may be absent is the document's, null or
        // undefined whatever its type says.
        if ([...distinctRoots].some(isJsonSite))
            return place.read &&
                distinctRoots.size === 1 &&
                absentOf(type) !== "none"
                ? { kind: "json" }
                : undefined;
        // Multi-root or native + primitive union: filter by narrowed `type`.
        const activeValues = allValues.filter((value) =>
            matchesNarrowedType(checker, value, type, fieldsOf),
        );
        const activeRoots = new Set<Allocation>();
        for (const value of activeValues) {
            const root = nativeState.groups.get(value);
            if (!root) return undefined;
            activeRoots.add(root);
        }
        if (activeRoots.size === 0 && prims.length > 0) {
            if (prims.length === 1) {
                const kind = prims[0]!;
                return absent === "none"
                    ? { kind }
                    : absent === "both"
                      ? { kind: "variant", members: [{ kind }], absent: "both" }
                      : { kind: "optional", value: { kind }, absent };
            }
            return {
                kind: "variant",
                members: prims.map((kind) => ({ kind })),
                absent,
            };
        }
        if (activeRoots.size === 1 && prims.length === 0) {
            const [root] = activeRoots;
            const groupRep = groupRepresentationFn(root!);
            return placeRepresentation(groupRep, absent);
        }
        if (activeRoots.size + prims.length >= 2) {
            const members: IrRepresentation[] = [];
            for (const root of activeRoots) {
                const rep = groupRepresentationFn(root);
                members.push(
                    rep.kind === "struct" ? { ...rep, absent: "none" } : rep,
                );
            }
            for (const kind of prims) members.push({ kind });
            return { kind: "variant", members, absent };
        }
        return undefined;
    };

    /** The field `name` of the native struct `object` holds, where it holds one. */
    const nativeField = (
        object: IrExpression,
        name: string,
    ): NativeField | undefined => {
        let struct = representation(object);
        while (struct.kind === "optional") struct = struct.value;
        if (struct.kind !== "struct") return undefined;
        return getStructFieldsById()?.get(struct.id)?.get(name);
    };

    /**
     * A `GeometryRendererTask`'s published attachment property (`geometryDepthTexture`,
     * `geometryViewNormalTexture`, `geometryReflectivityTexture`, etc.) is typed
     * `RenderTarget` in TypeScript, but natively it is a `RenderTextureRef` boxed
     * as a `Value` rather than a `RenderTargetHandle`.
     */
    const isPublishedGeometryTexture = (value: IrExpression): boolean => {
        const read = unview(value);
        return (
            read.kind === "property" &&
            handleOf(read.object.type) === "task" &&
            read.name.startsWith("geometry") &&
            read.name.endsWith("Texture")
        );
    };

    const representationCache = new Map<IrStored, IrRepresentation>();
    const uncheckedCache = new Map<IrExpression, boolean>();
    const undefinedCache = new Map<IrExpression, boolean>();
    const resultUnchecked = new Map<IrFunction, boolean>();
    const resultUndefined = new Map<IrFunction, boolean>();
    const resultDynamicHandle = new Map<IrFunction, boolean>();
    const resultForeign = new Map<IrFunction, boolean>();
    const provenOptionalReturns = new Map<IrFunction, boolean>();
    const provenOptionalVisiting = new Set<IrFunction>();
    // Expressions enclosing a back edge must not cache its provisional answer.
    let recursiveRead = 0;
    let provenOptionalCycle = 0;
    const clearRepresentationMemo = (): void => {
        representationCache.clear();
        uncheckedCache.clear();
        undefinedCache.clear();
        // Return summaries depend on the same captured locals and fields.
        resultUnchecked.clear();
        resultUndefined.clear();
        resultDynamicHandle.clear();
        resultForeign.clear();
        provenOptionalReturns.clear();
    };

    const isSinglePrimitive = (
        rep: IrRepresentation,
    ): rep is { readonly kind: "number" | "string" | "boolean" | "bigint" } =>
        rep.kind === "number" ||
        rep.kind === "string" ||
        rep.kind === "boolean" ||
        rep.kind === "bigint";

    let cachedProvenCtx: ProvenOptionalPrimitiveContext | undefined;
    const getProvenCtx = (): ProvenOptionalPrimitiveContext | undefined =>
        cachedProvenCtx;

    const functionReturnsCache = new WeakMap<
        IrFunction,
        readonly (IrExpression | undefined)[]
    >();
    const collectReturnValues = (
        block: IrBlock,
        out: (IrExpression | undefined)[],
    ): void => {
        for (const stmt of block.statements) {
            switch (stmt.kind) {
                case "return":
                    out.push(stmt.value);
                    break;
                case "block":
                case "labeled":
                case "loop":
                case "for-of":
                case "for-in":
                    collectReturnValues(stmt.body, out);
                    break;
                case "if":
                    collectReturnValues(stmt.then, out);
                    if (stmt.otherwise)
                        collectReturnValues(stmt.otherwise, out);
                    break;
                case "switch":
                    for (const clause of stmt.cases)
                        collectReturnValues(clause.body, out);
                    break;
                case "try":
                    collectReturnValues(stmt.body, out);
                    if (stmt.handler) collectReturnValues(stmt.handler, out);
                    if (stmt.finalizer)
                        collectReturnValues(stmt.finalizer, out);
                    break;
                default:
                    break;
            }
        }
    };
    const functionReturns = (
        fn: IrFunction,
    ): readonly (IrExpression | undefined)[] => {
        let returns = functionReturnsCache.get(fn);
        if (!returns) {
            const collected: (IrExpression | undefined)[] = [];
            collectReturnValues(fn.body, collected);
            functionReturnsCache.set(fn, (returns = collected));
        }
        return returns;
    };

    const isProvenUndefinedOrPrim = (
        value: IrExpression,
        valueRep: IrRepresentation,
        primKind: "number" | "string" | "boolean" | "bigint",
    ): boolean => {
        const raw = unview(value);
        if (raw.kind === "constant" && raw.value === undefined) return true;
        if (valueRep.kind === primKind) return true;
        if (
            valueRep.kind === "optional" &&
            valueRep.absent === "undefined" &&
            valueRep.value.kind === primKind
        )
            return true;
        const provenCtx = getProvenCtx();
        return (
            valueRep.kind === "dynamic" &&
            provenCtx !== undefined &&
            isProvenOptionalPrimitive(provenCtx, raw, primKind)
        );
    };

    const returnsProvenOptionalPrimitive = (
        fn: IrFunction,
        primKind: "number" | "string" | "boolean" | "bigint",
    ): boolean => {
        if (fn.async || fn.generator) return false;
        const cached = provenOptionalReturns.get(fn);
        if (cached !== undefined) return cached;
        if (provenOptionalVisiting.has(fn)) {
            recursiveRead++;
            provenOptionalCycle++;
            return false;
        }
        const root = provenOptionalVisiting.size === 0;
        provenOptionalVisiting.add(fn);
        const before = recursiveRead;
        const beforeCycle = provenOptionalCycle;
        let ok = true;
        for (const retVal of functionReturns(fn)) {
            if (!retVal) continue;
            if (
                !isProvenUndefinedOrPrim(
                    retVal,
                    representation(retVal),
                    primKind,
                )
            ) {
                ok = false;
                break;
            }
        }
        provenOptionalVisiting.delete(fn);
        if (
            recursiveRead - before === provenOptionalCycle - beforeCycle &&
            (beforeCycle === provenOptionalCycle || root)
        )
            provenOptionalReturns.set(fn, ok);
        return ok;
    };

    const representation = (value: IrStored): IrRepresentation => {
        const cached = representationCache.get(value);
        if (cached !== undefined) return cached;
        const before = recursiveRead;
        const result = computeRepresentation(value);
        if (before === recursiveRead) representationCache.set(value, result);
        return result;
    };

    const voidReturnOnlyCache = new WeakMap<IrFunction, boolean>();
    const functionReturnsVoidOnly = (fn: IrFunction): boolean => {
        const cached = voidReturnOnlyCache.get(fn);
        if (cached !== undefined) return cached;
        let voidOnly =
            !fn.async &&
            !fn.generator &&
            !tested.has(fn) &&
            (fn.returnType.flags &
                (ts.TypeFlags.Void | ts.TypeFlags.Undefined)) !==
                0;
        if (voidOnly) {
            for (const retVal of functionReturns(fn)) {
                if (retVal !== undefined) {
                    const r = unview(retVal);
                    if (!(r.kind === "constant" && r.value === undefined)) {
                        voidOnly = false;
                        break;
                    }
                }
            }
        }
        voidReturnOnlyCache.set(fn, voidOnly);
        return voidOnly;
    };

    /** Whether a place typed as a container may hold one the program makes, whose object is then what it holds. */
    const mayBeOwnContainer = (
        place: FlowNode | undefined,
        type: ts.Type,
    ): boolean =>
        place !== undefined &&
        engineHandleKind(checker.getNonNullableType(type)) === "asset" &&
        (place.values.some(isLayout) ||
            (nativeState?.opaque.has(place) === true &&
                ownContainers(program).length > 0));

    const computeRepresentation = (value: IrStored): IrRepresentation => {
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
                // A synchronous non-generator function with only empty /
                // undefined returns and void/undefined return type emits `void`.
                result: tested.has(value)
                    ? { kind: "boolean" }
                    : functionReturnsVoidOnly(value)
                      ? { kind: "void" }
                      : (!value.async &&
                            !value.generator &&
                            nativeRepresentation(
                                storedNode(value),
                                value.returnType,
                            )) ||
                        (unboxed(result) && returnsUnchecked(value)
                            ? !value.async &&
                              !value.generator &&
                              isSinglePrimitive(result) &&
                              returnsProvenOptionalPrimitive(value, result.kind)
                                ? {
                                      kind: "optional",
                                      absent: "undefined",
                                      value: result,
                                  }
                                : { kind: "dynamic" }
                            : (result.kind === "handle" &&
                                    (returnsDynamicHandle(value) ||
                                        mayBeOwnContainer(
                                            storedNode(value),
                                            value.returnType,
                                        ))) ||
                                (!value.async &&
                                    !value.generator &&
                                    isPrimitiveRep(result) &&
                                    kinds.resultStrays(value) &&
                                    returnsForeign(value))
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
        // A native local boxed for the operation reading it.
        if ("kind" in value && nativeState?.boxedReads.has(value))
            return { kind: "dynamic" };
        // An asserted read that gives the undefined it finds is the read.
        if (
            "kind" in value &&
            value.kind === "view" &&
            emptySlots.unasserted.has(value)
        )
            return representation(value.value);
        // An allocation storage holds natively.
        const place =
            nativeState && groupRepresentationFn
                ? storedNode(value)
                : undefined;
        // A container an operation gives back (`WeakRef.prototype.deref`).
        if (place?.values.length === 0 && mayBeOwnContainer(place, value.type))
            return { kind: "dynamic" };
        if (place && place.values.length > 0) {
            const valueLocal = !("kind" in value)
                ? value
                : value.kind === "local"
                  ? value.local
                  : undefined;
            const isUncheckedDictionaryProperty = (
                expr: IrExpression,
            ): boolean => {
                if (
                    expr.kind !== "property" ||
                    (absentOf(expr.type) !== "none" &&
                        absentOf(expr.type) !== "null")
                )
                    return false;
                let obj = representation(expr.object);
                while (obj.kind === "optional") obj = obj.value;
                return obj.kind === "typed-dictionary";
            };
            const nativeUnchecked =
                (valueLocal !== undefined &&
                    unchecked.has(valueLocal) &&
                    (absentOf(valueLocal.type) === "none" ||
                        absentOf(valueLocal.type) === "null")) ||
                ("kind" in value &&
                    (((value.kind === "element" ||
                        value.kind === "assign" ||
                        value.kind === "conditional" ||
                        value.kind === "logical" ||
                        value.kind === "sequence") &&
                        (absentOf(value.type) === "none" ||
                            absentOf(value.type) === "null") &&
                        (absentOf(value.type) === "null"
                            ? mayBeUndefined(value)
                            : mayBeUnchecked(value))) ||
                        isUncheckedDictionaryProperty(value)));
            const native = nativeRepresentation(
                place,
                value.type,
                nativeUnchecked,
                // A literal is there, though generation gives one no type.
                "kind" in value &&
                    (value.kind === "array" || value.kind === "object"),
            );
            if (native) return native;
            // The program's own object, given for one of the browser's or
            // for a container the engine loads.
            if (
                isHostType(value.type) &&
                (mayBeOwnContainer(place, value.type) ||
                    (!engineHandleKind(
                        checker.getNonNullableType(value.type),
                    ) &&
                        nativeState?.opaque.has(place) &&
                        place.values.some(isLayout)))
            )
                return { kind: "dynamic" };
        }
        // A map or dictionary entry a `for...of` gives (`entryLoops`).
        const entryLocal = !("kind" in value)
            ? value
            : value.kind === "local"
              ? value.local
              : undefined;
        const loop = entryLocal && entryLoops.get(entryLocal);
        const map = loop && representation(loop);
        if (map?.kind === "typed-map")
            return { kind: "map-entry", key: map.key, value: map.value };
        const entriesDict = loop && objectEntriesOf(loop);
        let dict = entriesDict && representation(entriesDict);
        while (dict?.kind === "optional") dict = dict.value;
        if (dict?.kind === "typed-dictionary")
            return {
                kind: "map-entry",
                key: { kind: "string" },
                value: dict.value,
            };
        if (dict?.kind === "json")
            return {
                kind: "map-entry",
                key: { kind: "string" },
                value: { kind: "json" },
            };
        if (!("kind" in value))
            return unchecked.has(value)
                ? { kind: "dynamic" }
                : (promotedOptional.get(value) ??
                      produced(value.type, producedLocals.get(value)));
        // A view (`!`, `as`) has no run-time effect: it holds its value as
        // the value is held, boxed where an operation takes it as a dynamic
        // one. A primitive the program asserts present (`buf[i]!`) is held
        // unboxed, checked when it is read.
        if (value.kind === "view") {
            if (place?.values.length && nativeState?.opaque.has(place))
                return { kind: "dynamic" };
            if (assertsEngineObject(checker, value))
                return representationOf(checker, value.type, bakedVideos);
            const inner = representation(value.value);
            if (ts.isNonNullExpression(value.node)) {
                if (inner.kind === "optional") {
                    let present: IrRepresentation = inner;
                    while (present.kind === "optional") present = present.value;
                    return present;
                }
                if (inner.kind === "dynamic") {
                    const checked = representationOf(
                        checker,
                        value.type,
                        bakedVideos,
                    );
                    return unboxed(checked) ? checked : inner;
                }
            }
            return inner;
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
        // a native array's length or map/set size is a number (including when
        // held in an optional wrapper from an unchecked read).
        if (value.kind === "property") {
            let objRep = representation(value.object);
            while (objRep.kind === "optional") objRep = objRep.value;
            if (
                (value.name === "length" &&
                    (objRep.kind === "typed-array" ||
                        objRep.kind === "typed-numbers")) ||
                (value.name === "size" &&
                    ((objRep.kind === "typed-map" &&
                        !(objRep as { readonly weak?: true }).weak) ||
                        objRep.kind === "typed-set"))
            )
                return { kind: "number" };
        }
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
            if (
                value.kind === "property" &&
                nativeState &&
                !field &&
                readsLacked(value)
            )
                return { kind: "dynamic" };
        }
        if (isPublishedGeometryTexture(value)) return { kind: "dynamic" };
        // A WebIDL constructor's `.prototype` is typed as its interface in
        // lib.dom.d.ts (e.g. `AudioContext.prototype: AudioContext`), never a
        // live native handle.
        if (
            (value.kind === "global" && value.name.endsWith(".prototype")) ||
            (value.kind === "property" &&
                value.name === "prototype" &&
                unview(value.object).kind === "global")
        )
            return { kind: "dynamic" };
        // `getComputedStyle(el)` returns a live JS style declaration rather than
        // a retained element handle.
        if (
            value.kind === "call" &&
            value.callee.kind === "intrinsic" &&
            value.callee.name === "getComputedStyle"
        )
            return { kind: "dynamic" };
        if (value.kind === "local") {
            const promoted = promotedOptional.get(value.local);
            if (promoted) return promoted;
        }
        const checked = produced(
            value.type,
            value.kind === "local"
                ? producedLocals.get(value.local)
                : produces(value),
        );
        // A handle local given other engine objects, a field given a value held
        // dynamic, or a handle expression whose runtime path may yield null or
        // undefined (`arr[i]`, `arr[i] ?? null`, `arr[i]?.prop`, `cond ? el : null`)
        // is held dynamically so unboxing never throws on the absent branch. A
        // number read whose consumer takes undefined as NaN is held as a number,
        // its undefined NaN (`IrStorage.lenient`).
        if (
            unboxed(checked) &&
            mayBeUnchecked(value) &&
            !(checked.kind === "number" && lenient(value))
        ) {
            if (
                value.kind === "call" &&
                !value.optional &&
                value.callee.kind === "function" &&
                isSinglePrimitive(checked)
            ) {
                const fnRep = representation(value.callee.function);
                if (
                    fnRep.kind === "function" &&
                    fnRep.result.kind === "optional" &&
                    fnRep.result.absent === "undefined" &&
                    fnRep.result.value.kind === checked.kind
                )
                    return fnRep.result;
            }
            // A read or a choice of the primitive, or of nothing, is held as
            // one that may be absent.
            const provenCtx = getProvenCtx();
            if (
                provenCtx !== undefined &&
                isSinglePrimitive(checked) &&
                readsOptionalPrimitive(provenCtx, value, checked.kind)
            )
                return {
                    kind: "optional",
                    absent: "undefined",
                    value: checked,
                };
            return { kind: "dynamic" };
        }
        if (
            isPrimitiveRep(checked) &&
            (value.kind === "local"
                ? unchecked.has(value.local) && kinds.mayStray(value)
                : kinds.strays(value) && passesForeign(value))
        )
            return { kind: "dynamic" };
        // One held dynamic may be undefined, which its type leaves out.
        if (
            value.kind === "local" &&
            unchecked.has(value.local) &&
            checked.kind === "optional" &&
            checked.absent === "null" &&
            unboxed(checked.value)
        )
            return { kind: "dynamic" };
        return checked.kind === "handle" &&
            checked.absent === "none" &&
            handleMayBeAbsent(value)
            ? { kind: "dynamic" }
            : checked;
    };

    /** The kinds a value held so may be of. */
    const heldKinds = (held: IrRepresentation): readonly string[] => [
        ...(held.kind === "variant"
            ? held.members.map(({ kind }) => kind)
            : [held.kind === "optional" ? held.value.kind : held.kind]),
        ...("absent" in held &&
        (held.absent === "null" || held.absent === "both")
            ? ["null"]
            : []),
    ];
    /**
     * Whether `value` is held as what may be of a kind its type does not
     * name. A native place checked what it was given, so a read of one is of
     * its type whatever an assertion gave it.
     */
    const heldForeign = (value: IrExpression): boolean => {
        const held = representation(value);
        if (held.kind === "dynamic" || held.kind === "json") return true;
        const own = heldKinds(
            representationOf(checker, value.type, bakedVideos),
        );
        return heldKinds(held).some((kind) => !own.includes(kind));
    };
    /** Whether an expression gives a value held so, or makes one. */
    const passesForeign = (value: IrExpression): boolean => {
        switch (value.kind) {
            case "optional-chain":
                return heldForeign(value.value);
            case "logical":
                return heldForeign(value.left) || heldForeign(value.right);
            case "conditional":
                return heldForeign(value.then) || heldForeign(value.otherwise);
            case "assign":
                return heldForeign(value.value);
            case "sequence":
                return heldForeign(value.expressions.at(-1)!);
            case "property":
                return !isGuaranteedPresentProperty(value);
            case "element": {
                const names = stringLiteralValues(value.index.type);
                return !(
                    names &&
                    [...names].every(
                        (name) =>
                            nativeField(value.object, name)?.kind === "held",
                    )
                );
            }
            default:
                return true;
        }
    };

    /**
     * Whether an expression produces an explicit null/undefined branch
     * (`null`/`undefined` constant, optional chain, optional/dynamic-handle
     * call, or logical/conditional selecting one) even when TypeScript without
     * `noUncheckedIndexedAccess` types the expression as a non-nullable handle.
     */
    const isNullishHandleFallback = (value: IrExpression): boolean => {
        switch (value.kind) {
            case "constant":
                return value.value === null || value.value === undefined;
            case "optional-chain":
                return true;
            case "call":
                return (
                    value.optional ||
                    (value.callee.kind === "function" &&
                        returnsDynamicHandle(value.callee.function))
                );
            case "logical":
                return value.operator === "&&"
                    ? isNullishHandleFallback(value.left) ||
                          isNullishHandleFallback(value.right)
                    : isNullishHandleFallback(value.right);
            case "conditional":
                return (
                    isNullishHandleFallback(value.then) ||
                    isNullishHandleFallback(value.otherwise)
                );
            case "assign":
                return (
                    value.operator === undefined &&
                    isNullishHandleFallback(value.value)
                );
            case "sequence": {
                const last = value.expressions.at(-1);
                return last !== undefined && isNullishHandleFallback(last);
            }
            default:
                return false;
        }
    };

    /**
     * Whether an expression whose checked type names a non-nullable engine
     * handle may nonetheless evaluate to null, undefined, or a dynamic value at
     * runtime (unchecked element read, unchecked local/field, optional chain,
     * or `arr[i] ?? null`).
     */
    const handleMayBeAbsent = (value: IrExpression): boolean => {
        if (value.kind === "local") return unchecked.has(value.local);
        if (value.kind === "element") {
            if (!mayBeUnchecked(value)) return false;
            const names = namedMembers(value);
            return (
                names === undefined ||
                [...names].some((name) => memberMayBeAbsent(value, name))
            );
        }
        if (value.kind === "property")
            return memberMayBeAbsent(value, value.name);
        return isNullishHandleFallback(value);
    };

    /** Whether the member `name` an engine handle is read from holds one a store gave dynamic. */
    const memberMayBeAbsent = (
        read: IrExpression & { kind: "property" | "element" },
        name: string,
    ): boolean => {
        const owner = unview(read.object);
        const ownerIsEngine =
            ["handle", "resource"].includes(representation(read.object).kind) ||
            (!(owner.kind === "local" && unchecked.has(owner.local)) &&
                ["handle", "resource"].includes(
                    representationOf(checker, read.object.type, bakedVideos)
                        .kind,
                ));
        return uncheckedFields.has(name) && !ownerIsEngine;
    };

    /**
     * The members an element read names: its key a string literal or a
     * union of them, each a property its object's type declares present
     * (`groups[state]`, `state` a key of `Record<State, T>`). The read is
     * then the property read by name (`groups.walk`), its engine object
     * unboxed checked; undefined at another key (an index, a string), which
     * may name no member.
     */
    const namedMembers = (
        read: IrExpression & { kind: "element" },
    ): ReadonlySet<string> | undefined => {
        const names = stringLiteralValues(read.index.type);
        if (!names || names.size === 0) return undefined;
        const owner = checker.getNonNullableType(read.object.type);
        for (const name of names) {
            const member = checker.getPropertyOfType(owner, name);
            if (!member || (member.flags & ts.SymbolFlags.Optional) !== 0)
                return undefined;
        }
        return names;
    };

    /** Whether a store of `value` in an engine handle's local is an unchecked element read that may name no member. */
    const storesAbsentElement = (value: IrExpression): boolean => {
        const read = unview(value);
        return (
            read.kind === "element" &&
            mayBeUnchecked(value) &&
            namedMembers(read) === undefined
        );
    };

    // A later return can make a whole cycle positive. A negative that
    // depends on a back edge is final only at the root. Keep the visited
    // set across sibling branches to avoid walking shared cycles per path.
    const summarizeReturns = (
        cache: Map<IrFunction, boolean>,
        test: (value: IrExpression) => boolean,
        includeImplicitUndefined = false,
    ) => {
        const visited = new Set<IrFunction>();
        return (fn: IrFunction): boolean => {
            const known = cache.get(fn);
            if (known !== undefined) return known;
            if (visited.has(fn)) {
                recursiveRead++;
                return false;
            }
            const root = visited.size === 0;
            visited.add(fn);
            const before = recursiveRead;
            let found =
                includeImplicitUndefined &&
                !fn.async &&
                !fn.generator &&
                mayFallThrough(fn.body);
            if (!found)
                for (const retVal of functionReturns(fn)) {
                    if (retVal) found = test(retVal);
                    else if (includeImplicitUndefined) found = true;
                    if (found) break;
                }
            if (root) visited.clear();
            if (found || before === recursiveRead || root) cache.set(fn, found);
            return found;
        };
    };
    const returnsUnchecked = summarizeReturns(resultUnchecked, (value) =>
        mayBeUnchecked(value),
    );
    const returnsUndefined = summarizeReturns(
        resultUndefined,
        (value) => mayBeUndefined(value),
        true,
    );
    const returnsDynamicHandle = summarizeReturns(
        resultDynamicHandle,
        (value) => representation(value).kind === "dynamic",
    );
    const returnsForeign = summarizeReturns(resultForeign, (value) =>
        heldForeign(value),
    );

    /**
     * How the promise of an async function each `await` of its call reads
     * natively (`awaitedOnly`) holds its value: a native allocation it
     * returns, or a primitive no return may leave unchecked; undefined
     * where its promise holds a value.
     */
    const settled = (fn: IrFunction): IrRepresentation | undefined => {
        const allowed = nativeState ? nativeState.settledAsync : awaitedOnly;
        if (!allowed.has(fn)) return undefined;
        const type = checker.getAwaitedType(fn.returnType);
        if (!type) return undefined;
        const result = representationOf(checker, type, bakedVideos);
        return (
            nativeRepresentation(returns.get(fn), type) ??
            ((unboxed(result) ||
                (result.kind === "handle" && result.absent === "none")) &&
            !returnsUnchecked(fn)
                ? result
                : undefined)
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
        const cached = uncheckedCache.get(value);
        if (cached !== undefined) return cached;
        const before = recursiveRead;
        const result = computeMayBeUnchecked(value);
        if (before === recursiveRead) uncheckedCache.set(value, result);
        return result;
    };

    const isGuaranteedPresentProperty = (
        value: IrExpression & { readonly kind: "property" },
    ): boolean => {
        // A string's, array's, or typed array's length, a buffer/view's
        // byte metrics, and a Map/Set's size are always numbers — even
        // when the container itself is held dynamically.
        const objectRep = representation(value.object);
        const object = objectRep.kind;
        const objectType = value.object.type;
        const hasGuaranteedMembers = (
            predicate: (member: ts.Type) => boolean,
        ): boolean => {
            if (absentOf(objectType) !== "none") return false;
            const members = objectType.isUnion()
                ? objectType.types
                : [objectType];
            return members.length > 0 && members.every(predicate);
        };
        if (
            value.name === "length" &&
            (object === "string" ||
                object === "array" ||
                object === "typed-array" ||
                object === "typed-numbers" ||
                hasGuaranteedMembers((member) => {
                    if ((member.flags & ts.TypeFlags.StringLike) !== 0)
                        return true;
                    if (
                        checker.isArrayType(member) ||
                        checker.isTupleType(member)
                    )
                        return true;
                    const lib = libraryName(member);
                    return (
                        lib === "Array" ||
                        lib === "ReadonlyArray" ||
                        (lib !== undefined &&
                            typedArrayClassElementCpp(lib) !== undefined)
                    );
                }))
        )
            return true;
        if (
            (value.name === "byteLength" || value.name === "byteOffset") &&
            hasGuaranteedMembers((member) => {
                const lib = libraryName(member);
                return (
                    lib === "ArrayBuffer" ||
                    lib === "SharedArrayBuffer" ||
                    lib === "DataView" ||
                    (lib !== undefined &&
                        typedArrayClassElementCpp(lib) !== undefined)
                );
            })
        )
            return true;
        if (
            value.name === "size" &&
            ((objectRep.kind === "typed-map" && !objectRep.weak) ||
                object === "typed-set" ||
                hasGuaranteedMembers((member) => {
                    const lib = libraryName(member);
                    return (
                        lib === "Map" ||
                        lib === "ReadonlyMap" ||
                        lib === "Set" ||
                        lib === "ReadonlySet"
                    );
                }))
        )
            return true;
        // Non-DOM engine handle scalar properties (`camera.radius`,
        // `light.intensity`, `mesh.visibility`) and their vector lanes
        // (`camera.target.x`, `mesh.position.y`) are native C++ fields.
        const valueRepKind = representationOf(
            checker,
            value.type,
            bakedVideos,
        ).kind;
        if (
            (valueRepKind === "number" || valueRepKind === "boolean") &&
            ((objectRep.kind === "handle" &&
                objectRep.handle !== "ui-element") ||
                objectRep.kind === "resource")
        ) {
            const prop = objectType.getProperty(value.name);
            if (prop && (prop.flags & ts.SymbolFlags.Optional) === 0)
                return true;
        }
        if (
            valueRepKind === "number" &&
            value.object.kind === "property" &&
            ["x", "y", "z", "w", "r", "g", "b", "a"].includes(value.name)
        ) {
            const ownerRep = representation(value.object.object);
            if (
                (ownerRep.kind === "handle" &&
                    ownerRep.handle !== "ui-element") ||
                ownerRep.kind === "resource"
            ) {
                const prop = value.object.type.getProperty(value.name);
                if (prop && (prop.flags & ts.SymbolFlags.Optional) === 0)
                    return true;
            }
        }
        return false;
    };

    /** Whether every native struct a dynamic place holds boxed holds the field read as the read's type says. */
    const boxedFieldHeld = (
        value: IrExpression & { readonly kind: "property" },
    ): boolean => {
        const place = storedNode(value.object);
        if (
            !nativeState ||
            !place ||
            place.values.length === 0 ||
            place.unknown ||
            nativeState.untrackedPlaces.has(place)
        )
            return false;
        const read = representationOf(checker, value.type, bakedVideos);
        const fieldsById = getStructFieldsById();
        return place.values.every((each) => {
            const root = nativeState!.groups.get(each);
            const field =
                root &&
                isLayout(root) &&
                fieldsById?.get(root.id)?.get(value.name);
            return (
                !!field &&
                field.kind === "held" &&
                isSinglePrimitive(field.representation) &&
                field.representation.kind === read.kind
            );
        });
    };

    const getStructFieldsById = () => {
        if (!structFieldsById && nativeState) {
            structFieldsById = new Map();
            for (const [layout, structSlots] of nativeState.structFields)
                structFieldsById.set(
                    layout.id,
                    new Map(structSlots.map((each) => [each.name, each])),
                );
        }
        return structFieldsById;
    };

    const mayRepBeUndefined = (rep: IrRepresentation): boolean =>
        rep.kind === "dynamic" ||
        rep.kind === "void" ||
        (rep.kind === "optional" && rep.absent !== "null") ||
        (rep.kind === "variant" &&
            (rep.absent === "undefined" || rep.absent === "both"));

    const mayFieldBeUndefined = (field: NativeField | undefined): boolean => {
        if (!field || field.kind === "value") return true;
        if (field.kind === "held")
            return mayRepBeUndefined(field.representation);
        if (!groupRepresentationFn) return true;
        const rep = groupRepresentationFn(field.group);
        return (
            mayRepBeUndefined(rep) ||
            (rep.kind === "struct" && rep.absent === "undefined")
        );
    };

    /** The functions a call of a value or of an object's field runs whose results are its own. */
    const heldFunctions = (
        callee: (IrExpression & { kind: "call" })["callee"],
    ): readonly IrFunction[] =>
        (callee.kind === "value"
            ? valueFunctions(callee.value)
            : callee.kind === "method"
              ? fieldFunctions(callee.receiver, callee.name)
              : []
        ).filter((each) => !each.async && !each.generator);

    const computeMayBeUnchecked = (value: IrExpression): boolean => {
        const proven = testedReads.kind(value);
        if (
            proven !== undefined &&
            representationOf(checker, value.type, bakedVideos).kind === proven
        )
            return false;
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
            // A type assertion passes on what it views, except one to an
            // engine object: `entities[0] as SceneNode` names the handle a
            // native operation takes, unboxed checked as the asserted type.
            case "view": {
                if (assertsPresent(value)) return false;
                const asserted = representationOf(
                    checker,
                    value.type,
                    bakedVideos,
                );
                if (
                    (asserted.kind === "handle" ||
                        asserted.kind === "resource") &&
                    asserted.absent === "none"
                )
                    return false;
                return (
                    forced(value.value) ||
                    mayRepBeUndefined(representation(value.value))
                );
            }
            // A native struct's field a key its type names is present, as is
            // a tuple's at a constant index and a map entry's key and value.
            case "element": {
                let objRep = representation(value.object);
                while (objRep.kind === "optional") objRep = objRep.value;
                const object = objRep.kind;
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
                // A native struct's (or struct-variant's) field is present,
                // but one some of its objects lack though their type names it.
                const field = nativeField(value.object, value.name);
                if (field)
                    return (
                        field.kind === "value" ||
                        (!admitsUndefined(value.type) &&
                            mayFieldBeUndefined(field))
                    );
                const objVariant = representation(value.object);
                if (
                    objVariant.kind === "variant" &&
                    objVariant.absent === "none" &&
                    objVariant.members.length > 0 &&
                    objVariant.members.every((m) => m.kind === "struct") &&
                    nativeState
                ) {
                    const fieldsById = getStructFieldsById();
                    const fieldsMatch = objVariant.members.every((m) => {
                        if (m.kind !== "struct") return false;
                        const f = fieldsById?.get(m.id)?.get(value.name);
                        return f !== undefined && f.kind !== "value";
                    });
                    if (fieldsMatch) return false;
                }
                return !(
                    isGuaranteedPresentProperty(value) || boxedFieldHeld(value)
                );
            }
            case "call": {
                if (value.optional) return true;
                if (value.callee.kind === "function")
                    return returnsUnchecked(value.callee.function);
                if (
                    value.callee.kind === "intrinsic" &&
                    value.callee.name === "JSON.stringify"
                )
                    return value.arguments
                        .slice(0, 1)
                        .some(
                            ({ value: given }) =>
                                mayStringifyNothing(checker, given.type) ||
                                mayBeUnchecked(given),
                        );
                // A function held in a local or passed as a callback returns
                // the same value as when called by its declaration, and one
                // asserted to return more returns what it says itself.
                const targets = heldFunctions(value.callee);
                return (
                    (value.callee.kind === "value" &&
                        targets.some(returnsUnchecked)) ||
                    (!admitsUndefined(value.type) &&
                        targets.some((target) =>
                            admitsUndefined(target.returnType),
                        ))
                );
            }
            case "local":
                return (
                    unchecked.has(value.local) ||
                    promotedOptional.has(value.local)
                );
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
                if (
                    value.operator === undefined ||
                    value.operator === "??" ||
                    value.operator === "||"
                )
                    return forced(value.value);
                if (value.operator === "&&")
                    return (
                        value.target.kind === "element" ||
                        value.target.kind === "property" ||
                        ((value.target.kind === "local" ||
                            value.target.kind === "static") &&
                            (unchecked.has(value.target.local) ||
                                promotedOptional.has(value.target.local))) ||
                        forced(value.value)
                    );
                return false;
            case "sequence": {
                const last = value.expressions.at(-1);
                return last !== undefined && forced(last);
            }
            default:
                return false;
        }
    };

    /**
     * Companion to `mayBeUnchecked` for `optional<null, T>` locals:
     * `std::optional<T>` with `absent: "null"` cannot distinguish `undefined`
     * from `null`, so a store is safe only when it can never produce `undefined`
     * (constant `null` and `optional<null, T>` values are allowed).
     */
    const mayBeUndefined = (value: IrExpression): boolean => {
        const cached = undefinedCache.get(value);
        if (cached !== undefined) return cached;
        const before = recursiveRead;
        const result = computeMayBeUndefined(value);
        if (before === recursiveRead) undefinedCache.set(value, result);
        return result;
    };

    const computeMayBeUndefined = (value: IrExpression): boolean => {
        switch (value.kind) {
            case "constant":
                return value.value === undefined;
            case "view":
                return !assertsPresent(value) && mayBeUndefined(value.value);
            case "element": {
                let objectRep = representation(value.object);
                while (objectRep.kind === "optional")
                    objectRep = objectRep.value;
                if (objectRep.kind === "map-entry") {
                    const index = constantIndex(value.index);
                    if (index === 0) return mayRepBeUndefined(objectRep.key);
                    if (index === 1) return mayRepBeUndefined(objectRep.value);
                    return true;
                }
                if (objectRep.kind !== "struct") return true;
                const index = constantIndex(value.index);
                if (index !== undefined) {
                    const field = nativeField(value.object, String(index));
                    if (field) return mayFieldBeUndefined(field);
                }
                const keys = stringLiteralValues(value.index.type);
                if (!keys || keys.size === 0) return true;
                return [...keys].some((key) =>
                    mayFieldBeUndefined(nativeField(value.object, key)),
                );
            }
            case "optional-chain":
                return true;
            case "property": {
                const field = nativeField(value.object, value.name);
                if (field) return mayFieldBeUndefined(field);
                const objVariant = representation(value.object);
                if (
                    objVariant.kind === "variant" &&
                    objVariant.absent === "none" &&
                    objVariant.members.length > 0 &&
                    objVariant.members.every((m) => m.kind === "struct") &&
                    nativeState
                ) {
                    const fieldsById = getStructFieldsById();
                    const fieldsMatch = objVariant.members.every((m) => {
                        if (m.kind !== "struct") return false;
                        const f = fieldsById?.get(m.id)?.get(value.name);
                        return !mayFieldBeUndefined(f);
                    });
                    if (fieldsMatch) return false;
                }
                if (isGuaranteedPresentProperty(value)) return false;
                return true;
            }
            case "call":
                if (value.optional) return true;
                if (value.callee.kind === "function")
                    return returnsUndefined(value.callee.function);
                return (
                    (value.callee.kind === "value" &&
                        heldFunctions(value.callee).some(returnsUndefined)) ||
                    mayRepBeUndefined(representation(value))
                );
            case "local":
                return (
                    unchecked.has(value.local) ||
                    mayRepBeUndefined(representation(value.local))
                );
            case "logical":
                return value.operator === "&&"
                    ? mayBeUndefined(value.left) || mayBeUndefined(value.right)
                    : mayBeUndefined(value.right);
            case "conditional":
                return (
                    mayBeUndefined(value.then) ||
                    mayBeUndefined(value.otherwise)
                );
            case "assign":
                if (
                    value.operator === undefined ||
                    value.operator === "??" ||
                    value.operator === "||"
                )
                    return mayBeUndefined(value.value);
                if (value.operator === "&&") return true;
                return false;
            case "sequence": {
                const last = value.expressions.at(-1);
                return last !== undefined && mayBeUndefined(last);
            }
            case "unary":
                return value.operator === "void";
            case "binary":
            case "template":
            case "object":
            case "object-members":
            case "array":
            case "new":
            case "new-intrinsic":
            case "closure":
            case "class":
            case "regexp":
            case "update":
                return false;
            default:
                return mayRepBeUndefined(representation(value));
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

    /**
     * A property or element read of a number, or a value asserted present
     * (`x!`, which nothing checks), whose consumer takes undefined as NaN.
     */
    function lenient(value: IrExpression): boolean {
        return (
            (value.kind === "element" ||
                value.kind === "property" ||
                assertedPresent(value)) &&
            numericOperands.has(value) &&
            representationOf(checker, value.type, bakedVideos).kind === "number"
        );
    }

    // The locals an unchecked value may be stored in, to a fixed point.
    const unchecked = new Set<IrLocal>();
    // Locals promoted from an unboxed primitive `P` to `optional<undefined, P>`
    // when all their stores are proven `P | undefined` (never `null` or dynamic).
    const promotedOptional = new Map<
        IrLocal,
        {
            readonly kind: "optional";
            readonly absent: "undefined";
            readonly value: {
                readonly kind: "number" | "string" | "boolean" | "bigint";
            };
        }
    >();
    const stores: [IrLocal, IrExpression][] = [];
    // Follow the same field stores as producedSlot, including assignments
    // after construction. A dynamic handle makes reads of that name dynamic.
    const uncheckedFields = new Set<string>();
    const fieldStores: [string, IrExpression][] = [];
    for (const layout of program.layouts)
        for (const name of fieldsOf(layout))
            for (const value of storesOf(layout, name))
                if (value) fieldStores.push([name, value]);
    // The locals a compound store or an update writes besides.
    const rewritten = new Set<IrLocal>();
    // The primitive parameters a method's caller gives an absence their type
    // leaves out: methods are bivariant, so one taking a `string` stands
    // where its interface says `string | null`.
    const absentParameters = new Set<IrLocal>();
    // The fields given to primitive parameters whose type admits no absence.
    const fieldArguments: [IrLocal, IrExpression][] = [];
    const logicalAssignStores: [IrLocal, IrExpression][] = [];
    const compoundAssignStores: [IrLocal, string, IrExpression][] = [];
    for (const fn of program.functions)
        walkFunction(
            fn,
            (expression) => {
                if (expression.kind === "call")
                    for (const { parameters } of expression.callee.kind ===
                    "function"
                        ? [expression.callee.function]
                        : heldFunctions(expression.callee))
                        for (const [index, { local }] of parameters.entries()) {
                            const arg = expression.arguments[index];
                            if (
                                !arg ||
                                arg.spread ||
                                absentOf(local.type) !== "none" ||
                                !isPrimitiveRep(
                                    representationOf(
                                        checker,
                                        local.type,
                                        bakedVideos,
                                    ),
                                )
                            )
                                continue;
                            if (unview(arg.value).kind === "property")
                                fieldArguments.push([local, arg.value]);
                            if (
                                expression.callee.kind !== "function" &&
                                absentOf(arg.value.type) !== "none"
                            )
                                absentParameters.add(local);
                        }
                if (
                    expression.kind === "call" &&
                    expression.callee.kind === "function"
                ) {
                    expression.callee.function.parameters.forEach(
                        (parameter, index) => {
                            const arg = expression.arguments[index];
                            if (
                                arg &&
                                !arg.spread &&
                                handleOf(parameter.local.type) ===
                                    "render-target"
                            )
                                stores.push([parameter.local, arg.value]);
                        },
                    );
                }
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
                    else {
                        rewritten.add(expression.target.local);
                        if (
                            expression.kind === "assign" &&
                            (expression.operator === "&&" ||
                                expression.operator === "||" ||
                                expression.operator === "??")
                        )
                            logicalAssignStores.push([
                                expression.target.local,
                                expression.value,
                            ]);
                        else if (
                            expression.kind === "assign" &&
                            expression.operator !== undefined
                        )
                            compoundAssignStores.push([
                                expression.target.local,
                                expression.operator,
                                expression.value,
                            ]);
                    }
                }
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    stores.push([statement.local, statement.initializer]);
            },
        );
    /** The locals the program tells values of other kinds than their type's from (`createValueKinds`). */
    const strayLocals = new Set<IrLocal>();
    for (const fn of program.functions)
        for (const local of new Set([
            ...fn.parameters.map((parameter) => parameter.local),
            ...fn.locals,
        ]))
            if (
                isPrimitiveRep(
                    representationOf(checker, local.type, bakedVideos),
                ) &&
                kinds.localStrays(local)
            )
                strayLocals.add(local);
    // Decided once before the native allocations, which read it, and
    // again after, where a native struct's field read is no unchecked one.
    const decideUnchecked = (): void => {
        unchecked.clear();
        promotedOptional.clear();
        uncheckedFields.clear();
        for (const local of absentParameters) unchecked.add(local);
        const isNarrowedPresent = (expr: IrExpression): boolean => {
            if (assertsPresent(expr)) return true;
            if (absentOf(expr.type) !== "none") return false;
            const raw = unview(expr);
            if (raw.kind === "local")
                return absentOf(raw.local.type) !== "none";
            if (raw.kind === "property") {
                // The program tested one its type says may be absent; an
                // object lacking one it says is present goes untested.
                const declared = checker.getPropertyOfType(
                    checker.getNonNullableType(raw.object.type),
                    raw.name,
                );
                return (
                    declared !== undefined &&
                    absentOf(checker.getTypeOfSymbol(declared)) !== "none"
                );
            }
            return false;
        };
        /** Whether a primitive held so holds undefined apart from its other values. */
        const holdsUndefined = (held: IrRepresentation): boolean =>
            (held.kind === "optional" &&
                held.absent === "undefined" &&
                unboxed(held.value)) ||
            (held.kind === "variant" &&
                (held.absent === "undefined" || held.absent === "both") &&
                held.members.every(unboxed));
        const provenCtx = getProvenCtx();
        for (let changed = true; changed;) {
            clearRepresentationMemo();
            changed = false;
            const demote = (local: IrLocal): void => {
                promotedOptional.delete(local);
                unchecked.add(local);
                changed = true;
            };
            const promote = (
                local: IrLocal,
                primKind: "number" | "string" | "boolean" | "bigint",
            ): void => {
                if (promotedOptional.has(local)) return;
                promotedOptional.set(local, {
                    kind: "optional",
                    absent: "undefined",
                    value: { kind: primKind },
                });
                changed = true;
            };
            for (const local of strayLocals)
                if (
                    !unchecked.has(local) &&
                    kinds.given(local).some(heldForeign)
                )
                    demote(local);
            // An empty slot's undefined, as an unchecked read's.
            for (const local of emptySlots.locals) {
                if (unchecked.has(local) || promotedOptional.has(local))
                    continue;
                const held = produced(local.type, producedLocals.get(local));
                if (isSinglePrimitive(held)) promote(local, held.kind);
                else if (!holdsUndefined(held)) demote(local);
            }
            for (const [local, value] of stores) {
                if (unchecked.has(local)) continue;
                const held = produced(local.type, producedLocals.get(local));
                const valueRep = representation(value);
                // Only one kind of primitive is promoted to an optional.
                if (unboxed(held) && held.kind === "variant") {
                    if (
                        isNullishConstant(value) ||
                        valueRep.kind === "optional" ||
                        valueRep.kind === "dynamic" ||
                        (valueRep.kind === "variant" &&
                            valueRep.absent !== "none")
                    )
                        demote(local);
                    continue;
                }
                if (unboxed(held)) {
                    const primKind = held.kind as
                        "number" | "string" | "boolean" | "bigint";
                    if (promotedOptional.has(local)) {
                        if (!isProvenUndefinedOrPrim(value, valueRep, primKind))
                            demote(local);
                        continue;
                    }
                    const raw = unview(value);
                    if (raw.kind === "constant" && raw.value === undefined) {
                        promote(local, primKind);
                    } else if (
                        valueRep.kind === "optional" &&
                        valueRep.absent === "undefined" &&
                        unboxed(valueRep.value) &&
                        !isNarrowedPresent(value)
                    ) {
                        if (valueRep.value.kind === primKind)
                            promote(local, primKind);
                        else demote(local);
                    } else if (
                        valueRep.kind === "dynamic" &&
                        unboxed(
                            representationOf(checker, value.type, bakedVideos),
                        )
                    ) {
                        if (
                            provenCtx !== undefined &&
                            isProvenOptionalPrimitive(provenCtx, raw, primKind)
                        )
                            promote(local, primKind);
                        else demote(local);
                    }
                    continue;
                }
                // An unboxed local holds an unchecked value dynamic (or
                // optional<undefined, P> when proven above); any other but
                // an engine handle (a Value either way) passes its absence on
                // (`last && same(last)` with `last = data[data.length - 1]`).
                // A handle local given another engine object, which a cast
                // (`node as unknown as Mesh`) does not convert, or a plain
                // object a cast names one (`{ ... } as unknown as
                // HTMLCanvasElement`, a proxy), holds it dynamic.
                if (
                    held.kind === "handle"
                        ? otherEngineObject(representation(local), value) ||
                          isPublishedGeometryTexture(value) ||
                          ((held.handle === "render-target" ||
                              (held.handle === "ui-element" &&
                                  libraryName(local.type) ===
                                      "CSSStyleDeclaration")) &&
                              representation(value).kind === "dynamic") ||
                          ["object", "object-members", "array"].includes(
                              unview(value).kind,
                          ) ||
                          storesAbsentElement(value) ||
                          (held.absent === "none" &&
                              isNullishHandleFallback(value))
                        : held.kind === "optional" &&
                            held.absent === "null" &&
                            unboxed(held.value)
                          ? mayBeUndefined(value)
                          : // A primitive that may be undefined holds an
                            // unchecked undefined as none. For a `T | null`
                            // non-unboxed local, `null` is already valid; only
                            // a possible `undefined` widens it to `both`.
                            !holdsUndefined(held) &&
                            (absentOf(local.type) === "null"
                                ? mayBeUndefined(value)
                                : mayBeUnchecked(value))
                ) {
                    demote(local);
                }
            }
            // One some objects lack is undefined in the parameter too.
            for (const [local, value] of fieldArguments) {
                const given = representation(value);
                if (
                    !unchecked.has(local) &&
                    given.kind === "optional" &&
                    given.absent === "undefined" &&
                    isSinglePrimitive(given.value) &&
                    given.value.kind ===
                        produced(local.type, producedLocals.get(local)).kind &&
                    !isNarrowedPresent(value)
                )
                    promote(local, given.value.kind);
            }
            for (const [local, value] of logicalAssignStores) {
                if (unchecked.has(local)) continue;
                const held = produced(local.type, producedLocals.get(local));
                if (promotedOptional.has(local) && unboxed(held)) {
                    const primKind = held.kind as
                        "number" | "string" | "boolean" | "bigint";
                    if (
                        !isProvenUndefinedOrPrim(
                            value,
                            representation(value),
                            primKind,
                        )
                    )
                        demote(local);
                    continue;
                }
                if (
                    held.kind === "optional" &&
                    held.absent === "null" &&
                    unboxed(held.value) &&
                    mayBeUndefined(value)
                ) {
                    demote(local);
                } else if (
                    !unboxed(held) &&
                    held.kind !== "handle" &&
                    !holdsUndefined(held) &&
                    (absentOf(local.type) === "null"
                        ? mayBeUndefined(value)
                        : mayBeUnchecked(value))
                ) {
                    demote(local);
                }
            }
            for (const [local, op, value] of compoundAssignStores) {
                if (unchecked.has(local) || !promotedOptional.has(local))
                    continue;
                const held = produced(local.type, producedLocals.get(local));
                if (!unboxed(held)) continue;
                const rhsRep = representation(value);
                if (
                    held.kind === "string" &&
                    op === "+" &&
                    rhsRep.kind === "string"
                )
                    continue;
                if (
                    held.kind === "number" &&
                    (op === "+"
                        ? isProvenUndefinedOrPrim(value, rhsRep, "number")
                        : rhsRep.kind !== "dynamic" && rhsRep.kind !== "bigint")
                )
                    continue;
                demote(local);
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

    return {
        representation,
        settled,
        lenient,
        libraryClass,
        bindNatives: (natives, groupRepresentation) => {
            nativeState = natives;
            groupRepresentationFn = groupRepresentation;
            structFieldsById = undefined;
            cachedProvenCtx = {
                checker,
                bakedVideos,
                nodes,
                untrackedPlaces: natives.untrackedPlaces,
                opaque: natives.opaque,
                variantPlaces: natives.variantPlaces,
                holds: (expr) => nodes.get(expr)?.values ?? [],
                groups: natives.groups,
                elements: natives.elements,
                tuples: natives.tuples,
                representation,
                isNeverSetField: (prop) => {
                    const field = nativeField(prop.object, prop.name);
                    return field?.kind === "value" && field.neverSet === true;
                },
            };
            clearRepresentationMemo();
        },
        decideUnchecked,
    };
}
