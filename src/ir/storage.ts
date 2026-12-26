import ts from "typescript";
import { spreadLanes, absentOf, type Absent } from "../compiler/type-facts.js";
import { site } from "./print.js";
import type {
    IrExpression,
    IrLayout,
    IrProgram,
    IrRepresentation,
    IrStorage,
} from "./model.js";
import { buildStorageFlow } from "./storage-flow.js";
import {
    createRepresentationResolver,
    placeRepresentation,
} from "./storage-representations.js";
import { analyzeNativeAllocations } from "./storage-natives.js";
import {
    DATA_VIEW,
    classAccessor,
    describeAllocation,
    functionIndex,
    isArraySite,
    isDictionarySite,
    isEntriesArraySite,
    isIteratorSite,
    isEntriesSite,
    isFunction,
    documentNames,
    isJsonSite,
    isLayout,
    isMapSite,
    isPromiseSite,
    isSetSite,
    isTypedSite,
    representationOf,
    type Allocation,
    type FlowNode,
    type ArraySite,
    type DictionarySite,
    type JsonSite,
    type MapSite,
    type NativeElement,
    type NativeField,
    type SetSite,
    type TypedSite,
    primitiveUnionMembers,
} from "./storage-types.js";
import { absentAt } from "./storage-absences.js";

export {
    calledFunction,
    constantIndex,
    directCallback,
    dynamicArrayCallback,
    isReduce,
    engineHandleKind,
    functionIndex,
    helperReadHandle,
    isLengthOnlyObject,
    isNoOpSpreadSource,
    localClosure,
    mapEntryPairs,
    nativeWeakMapMethod,
    mapIteration,
    nativeMapMethod,
    objectEntriesOf,
    presentEngineHandleKind,
    representationOf,
} from "./storage-types.js";

/** A struct of more fields holds literals that share few of them (`IrStorage.report`). */
const WIDE_STRUCT = 100;

/**
 * How a native struct holds a field's value (`fieldHeldKey`): an engine
 * object as one that may be absent, the struct being made before its
 * fields are stored; its reads are of the present one.
 */
function fieldRepresentation(
    held: IrRepresentation,
    unset: boolean,
): IrRepresentation {
    if (held.kind !== "handle" && held.kind !== "resource") return held;
    if (held.absent === "none")
        return { kind: "optional", value: held, absent: "undefined" };
    if (unset && held.absent === "null") return { kind: "dynamic" };
    return held;
}

/** Whether a struct's field is held alike in both. */
function sameNativeField(a: NativeField, b: NativeField): boolean {
    if (a.kind === "value")
        return (
            b.kind === "value" && Boolean(a.neverSet) === Boolean(b.neverSet)
        );
    if (a.kind === "group") return b.kind === "group" && a.group === b.group;
    if (b.kind !== "held") return false;
    const same = (x: IrRepresentation, y: IrRepresentation): boolean =>
        x.kind === y.kind &&
        (x.kind !== "handle" || y.kind !== "handle" || x.handle === y.handle) &&
        (x.kind !== "resource" ||
            y.kind !== "resource" ||
            x.resource === y.resource) &&
        (x.kind !== "optional" ||
            y.kind !== "optional" ||
            (x.absent === y.absent && same(x.value, y.value)));
    return same(a.representation, b.representation);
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
    whole: IrProgram,
    checker: ts.TypeChecker,
    engineObjects = true,
    bakedVideos = false,
    flow = buildStorageFlow(whole, checker),
): IrStorage {
    // What no call reaches gives the places it names nothing.
    const program: IrProgram = {
        ...whole,
        functions: whole.functions.filter((fn) => flow.entered.has(fn)),
    };
    const resolver = createRepresentationResolver(
        program,
        checker,
        flow,
        bakedVideos,
    );
    const {
        representation,
        settled,
        lenient,
        libraryClass,
        bindNatives,
        decideUnchecked,
    } = resolver;
    const { nodes, fields, fieldType, storedNode, storesOf } = flow;

    const natives = analyzeNativeAllocations(
        program,
        checker,
        flow,
        representation,
        engineObjects,
        bakedVideos,
    );

    // Pre-index group members once to avoid O(N^2) scans over layouts and groups.
    const arraySitesByGroup = new Map<Allocation, ArraySite[]>();
    for (const [member, group] of natives.groups) {
        if (!isArraySite(member)) continue;
        let list = arraySitesByGroup.get(group);
        if (!list) arraySitesByGroup.set(group, (list = []));
        list.push(member);
    }
    const layoutsByGroup = new Map<Allocation, IrLayout[]>();
    for (const layout of program.layouts) {
        const group = natives.groups.get(layout);
        if (!group) continue;
        let list = layoutsByGroup.get(group);
        if (!list) layoutsByGroup.set(group, (list = []));
        list.push(layout);
    }

    // A tuple struct's length, its literals' own where they share one.
    const tupleLengths = new Map<number, number>();
    for (const [root, layout] of natives.tuples) {
        const sizes = new Set(
            (arraySitesByGroup.get(root) ?? []).map((member) => {
                const node = member.node;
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
        ArraySite | MapSite | SetSite | DictionarySite | TypedSite | JsonSite,
        number
    >();
    for (const root of new Set(natives.groups.values()))
        if (
            !isLayout(root) &&
            !isFunction(root) &&
            !isPromiseSite(root) &&
            !(isSetSite(root) && root.keys) &&
            !isEntriesArraySite(root) &&
            !isIteratorSite(root) &&
            !isEntriesSite(root)
        )
            arrayIds.set(root, arrayIds.size);
    /**
     * The absent value a struct or tuple group's field admits, across its
     * layouts: what their fields' types say, a literal's its first value's,
     * and what is stored there later.
     */
    const slotAbsent = (root: IrLayout, name: string): Absent => {
        const groupLayouts = layoutsByGroup.get(root) ?? [root];
        const kinds = new Set(
            groupLayouts
                .flatMap((layout) => [
                    ...layout.fields
                        .filter((each) => each.name === name)
                        .map((field) =>
                            absentAt(storedNode({ layout, field }), field.type),
                        ),
                    ...storesOf(layout, name).map((stored) =>
                        stored
                            ? absentOf(stored.type)
                            : (fields.get(`${layout.id}.${name}`)?.absent ??
                              "none"),
                    ),
                ])
                .filter((absent) => absent !== "none"),
        );
        if (natives.lacked(groupLayouts, name)) kinds.add("undefined");
        const [kind] = kinds;
        return kinds.size > 1 ? "both" : (kind ?? "none");
    };
    const elementRepresentation = (element: NativeElement): IrRepresentation =>
        element.kind === "group"
            ? groupRepresentation(element.group)
            : element.kind === "optional"
              ? placeRepresentation(
                    elementRepresentation(element.value),
                    element.absent,
                )
              : element.kind === "variant"
                ? {
                      kind: "variant",
                      members: element.members.map((member) =>
                          member.kind === "group"
                              ? groupRepresentation(member.group)
                              : member.representation,
                      ),
                      absent: element.absent,
                  }
                : element.representation;
    const groupRepresentation = (root: Allocation): IrRepresentation =>
        isArraySite(root) && natives.tuples.has(root)
            ? {
                  kind: "struct",
                  id: natives.tuples.get(root)!.id,
                  absent: "none",
              }
            : isFunction(root)
              ? natives.functionRefs.has(root)
                  ? {
                        kind: "function-ref",
                        id: natives.functionRefs.get(root)!.id,
                        parameters: natives.functionRefs
                            .get(root)!
                            .parameters.map(elementRepresentation),
                        result: elementRepresentation(
                            natives.functionRefs.get(root)!.result,
                        ),
                    }
                  : { kind: "closure", function: functionIndex(whole, root) }
              : isLayout(root)
                ? {
                      kind: "struct",
                      id: root.id,
                      absent: natives.absents.get(root) ?? "none",
                  }
                : isJsonSite(root)
                  ? { kind: "json" }
                  : isPromiseSite(root)
                    ? {
                          kind: "promise",
                          value: elementRepresentation(
                              natives.promises.get(root)!,
                          ),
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
                                  key: elementRepresentation(
                                      natives.elements.get(root)!,
                                  ),
                              }
                            : isMapSite(root)
                              ? {
                                    kind: "typed-map",
                                    id: arrayIds.get(root)!,
                                    key: root.weak
                                        ? { kind: "dynamic" }
                                        : elementRepresentation(
                                              natives.elements.get(
                                                  natives.groups.get(
                                                      root.keys!,
                                                  ) as SetSite,
                                              )!,
                                          ),
                                    value: elementRepresentation(
                                        natives.elements.get(root)!,
                                    ),
                                    ...(root.weak
                                        ? { weak: true as const }
                                        : {}),
                                }
                              : isArraySite(root)
                                ? {
                                      kind: "typed-array",
                                      id: arrayIds.get(root)!,
                                      element: elementRepresentation(
                                          natives.elements.get(root)!,
                                      ),
                                  }
                                : { kind: "dynamic" };
    bindNatives(natives, groupRepresentation);
    // The native allocations decided, a native struct's field read is no
    // unchecked one. A field is held as the types of its stores say until a
    // store gives another value where every field is so held: a local read from
    // a field and stored in one again gives what the others do.
    // What the closures of one place take and give then settles as the fields
    // do, and gives the fields their values again.
    const dynamic = new Map<string, NativeField>();
    const changed = new Set<string>();
    const refine = (): boolean => {
        if (!natives.refineFunctionRefs()) return false;
        dynamic.clear();
        changed.clear();
        return true;
    };
    for (let settling = true; settling;) {
        const assumed = new Map(
            [...natives.structFields].map(([root, slots]) => [
                root,
                slots.map((slot): NativeField => {
                    const refuted = dynamic.get(`${root.id}.${slot.name}`);
                    if (refuted) return refuted;
                    return slot.kind === "value" && slot.typed
                        ? {
                              name: slot.name,
                              kind: "held",
                              representation: slot.typed,
                          }
                        : slot;
                }),
            ]),
        );
        natives.structFields = assumed;
        bindNatives(natives, groupRepresentation);
        decideUnchecked();
        settling = false;
        const found = natives.resolveStructFields();
        for (const [root, slots] of assumed)
            for (const [index, slot] of slots.entries()) {
                const key = `${root.id}.${slot.name}`;
                const next = found.get(root)![index]!;
                if (dynamic.has(key) || sameNativeField(slot, next)) continue;
                settling = true;
                // One held in a second way is held in neither.
                if (next.kind === "value") dynamic.set(key, next);
                else if (changed.has(key))
                    dynamic.set(key, {
                        name: slot.name,
                        kind: "value",
                        stores: ["several kinds"],
                    });
                changed.add(key);
            }
        if (settling) natives.structFields = found;
        else settling = refine();
    }
    /** The native groups of what an opaque place holds boxed: undefined for a value in none. */
    const boxedRoots = (
        value: IrExpression,
    ): ReadonlySet<Allocation | undefined> => {
        const place = nodes.get(value);
        return new Set(
            place &&
                (natives.opaque.has(place) || natives.boxedReads.has(value))
                ? place.values.map((each) => natives.groups.get(each))
                : [],
        );
    };
    const rootRepresentations = (
        roots: ReadonlySet<Allocation | undefined>,
    ): IrRepresentation[] =>
        [...roots]
            .filter((root) => root !== undefined)
            .map((root) =>
                placeRepresentation(groupRepresentation(root), "none"),
            );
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
            [...natives.structFields].map(([root, slots]) => {
                const groupLayouts = layoutsByGroup.get(root) ?? [];
                const literalOnly =
                    groupLayouts.length > 0 &&
                    groupLayouts.every((layout) => layout.kind === "literal");
                return {
                    id: root.id,
                    absent: natives.absents.get(root) ?? "none",
                    ...(literalOnly ? { literalOnly: true as const } : {}),
                    ...(natives.keyedRoots.has(root) &&
                    !tupleLengths.has(root.id)
                        ? { keyed: true as const }
                        : {}),
                    ...(natives.frozenRoots.has(root)
                        ? { frozen: true as const }
                        : {}),
                    ...(tupleLengths.has(root.id)
                        ? { length: tupleLengths.get(root.id)! }
                        : {}),
                    fields: slots.map((slot) => {
                        const unset = natives.lacked(groupLayouts, slot.name);
                        return {
                            name: slot.name,
                            ...(unset ? { unset: true as const } : {}),
                            ...(unset &&
                            slot.kind === "value" &&
                            slot.stores.length === 0
                                ? { neverSet: true as const }
                                : {}),
                            ...(natives.fixed(groupLayouts, slot.name)
                                ? { fixed: true as const }
                                : {}),
                            representation:
                                slot.kind === "group"
                                    ? placeRepresentation(
                                          groupRepresentation(slot.group),
                                          slotAbsent(root, slot.name),
                                      )
                                    : slot.kind === "value"
                                      ? ({ kind: "dynamic" } as const)
                                      : fieldRepresentation(
                                            slot.representation,
                                            unset,
                                        ),
                        };
                    }),
                };
            }),
        field: (value) => {
            const [layout, ...others] = [
                ...(nodes.get(value.object)?.values ?? []),
            ];
            // One layout, or literals of one key list, which share a shape.
            const keys = (each: IrLayout) =>
                JSON.stringify(each.fields.map((eachField) => eachField.name));
            if (
                !layout ||
                !isLayout(layout) ||
                natives.reshaped.has(layout) ||
                // A boxed native struct has no shape.
                natives.groups.has(layout) ||
                !others.every(
                    (other) =>
                        isLayout(other) &&
                        other.kind === "literal" &&
                        layout.kind === "literal" &&
                        keys(other) === keys(layout) &&
                        !natives.reshaped.has(other),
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
        closedMethodTargets: (call) => natives.closedMethodCalls.get(call),
        fieldFunctions: (call) =>
            call.kind === "call" && call.callee.kind === "method"
                ? (nodes.get(call.callee.receiver)?.values ?? []).flatMap(
                      (each) =>
                          isLayout(each)
                              ? (
                                    fields.get(
                                        `${each.id}.${(call.callee as { name: string }).name}`,
                                    )?.values ?? []
                                ).filter(isFunction)
                              : [],
                  )
                : [],
        receiver: (fn) => {
            const place = natives.groups.has(fn)
                ? flow.receivers.get(fn)
                : undefined;
            const [first] = place?.values ?? [];
            const root = first && natives.groups.get(first);
            return root && !natives.opaque.has(place!)
                ? placeRepresentation(groupRepresentation(root), "none")
                : undefined;
        },
        absentRead: (read) => {
            const place = nodes.get(read);
            const absent = absentOf(read.type);
            const objects = storedNode(read.object)?.values ?? [];
            return place &&
                place.values.length === 0 &&
                !objects.some((each) =>
                    natives.dataRoots.has(natives.groups.get(each)!),
                ) &&
                place.unknown === undefined &&
                !natives.opaque.has(place) &&
                primitiveUnionMembers(checker, read.type).length === 0 &&
                (absent === "null" || absent === "undefined")
                ? absent
                : undefined;
        },
        uncalled: (call) => natives.uncalled.has(call),
        sealedMethod: (call) => natives.sealedMethodCalls.has(call),
        closedMethodOnly: (fn) => natives.closedMethodOnly.has(fn),
        neverCalledDynamically: (fn) => natives.neverCalledDynamically.has(fn),
        boxedFunction: (fn) => natives.boxedFunctions.has(fn),
        identifiedFunction: (fn) =>
            natives.boxedFunctions.has(fn) || natives.comparedFunctions.has(fn),
        boxedRead: (read) => natives.boxedReads.has(read),
        spreadLanes: (value) => spreadLanes(checker, value.type),
        reachable: (fn) => flow.entered.has(fn),
        closedMethodClosure: (fn) => natives.closedMethodClosures.has(fn),
        speculativeMethodTargets: (call) =>
            natives.speculativeMethodCalls.get(call),
        speculativeValueTargets: (call) =>
            natives.speculativeValueCalls.get(call),
        speculativeClosure: (fn) => natives.speculativeClosures.has(fn),
        functionReference: (fn) => {
            const root = natives.groups.get(fn);
            return root && isFunction(root) && natives.functionRefs.has(root)
                ? groupRepresentation(root)
                : undefined;
        },
        layouts: (value) => {
            const place = storedNode(value);
            return place && !place.unknown && place.values.every(isLayout)
                ? place.values
                      .filter(isLayout)
                      .sort((left, right) => left.id - right.id)
                : [];
        },
        converted: (value) => natives.converted.has(value),
        made: (value) => {
            const place = nodes.get(value);
            const [own, ...others] = place?.values ?? [];
            if (!place || !own || others.length > 0) return undefined;
            const madeHere = isFunction(own)
                ? value.kind === "closure" && value.function === own
                : (isLayout(own) ? own.site : own.node) === value.node;
            const root = natives.groups.get(own);
            return root && madeHere
                ? placeRepresentation(groupRepresentation(root), "none")
                : undefined;
        },
        boxed: (value) => {
            const roots = boxedRoots(value);
            return roots.has(undefined) ? [] : rootRepresentations(roots);
        },
        mayBox: (value) => rootRepresentations(boxedRoots(value)),
        holdsNothing: (value) => {
            const place = nodes.get(value);
            return (
                place !== undefined &&
                place.values.length === 0 &&
                !place.unknown &&
                (place.demand?.length ?? 0) > 0 &&
                primitiveUnionMembers(checker, value.type).length === 0
            );
        },
        taken: (args) => natives.taken.get(args),
        parametersOf: (value) => {
            const place = nodes.get(value);
            const functions = place?.values.filter(isFunction) ?? [];
            return !place || place.unknown || functions.length === 0
                ? undefined
                : Math.max(...functions.map((fn) => fn.parameters.length));
        },
        lacksField: (value, name) =>
            (storedNode(value)?.values ?? []).every(
                (each) => isLayout(each) && !fields.has(`${each.id}.${name}`),
            ),
        givesField: (value, name) => {
            const values = nodes.get(value)?.values ?? [];
            return (
                values.length === 0 ||
                values.some((each) =>
                    isLayout(each)
                        ? fields.has(`${each.id}.${name}`)
                        : documentNames(checker, value.type, name),
                )
            );
        },
        namesField: (value, name) => documentNames(checker, value.type, name),
        holdsNoObject: (value, name) =>
            (storedNode(value)?.values ?? []).every(
                (each) =>
                    isLayout(each) &&
                    !fields.get(`${each.id}.${name}`)?.values.length,
            ),
        report: () => {
            const typeText = (type: ts.Type) =>
                checker.typeToString(type).slice(0, 100);
            // Why a place of `type`, held as `held` and holding `values`,
            // is dynamic, if it is.
            const placeReason = (
                held: IrRepresentation,
                type: ts.Type,
                values: readonly Allocation[],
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
                        if (values.length === 0)
                            return `a value the analysis does not follow, ${typeText(type)}`;
                        const dynamicOnes = values.filter((value) =>
                            natives.dynamic.has(value),
                        );
                        return dynamicOnes.length === 0
                            ? "several native groups"
                            : `holds ${describeAllocation(dynamicOnes[0]!)}${dynamicOnes.length > 1 ? ` and ${dynamicOnes.length - 1} more` : ""}`;
                    }
                    default:
                        return undefined;
                }
            };
            const lines = [...natives.dynamic].map(
                ([value, reason]) =>
                    `allocation\t${describeAllocation(value)}\t${reason}`,
            );
            // Each place whose native allocations are boxed (`box_native`).
            const boxed = (place: FlowNode, name: () => string): void => {
                const why = natives.opaque.get(place);
                const held = place.values.filter((value) =>
                    natives.groups.has(value),
                );
                if (why && held.length > 0)
                    lines.push(
                        `boxed\t${name()}: ${describeAllocation(held[0]!)}${held.length > 1 ? ` and ${held.length - 1} more` : ""}\t${why}`,
                    );
            };
            const placeNames = new Map<FlowNode, string>();
            for (const [key, place] of nodes) {
                const name =
                    "declaration" in key
                        ? `${key.name} at ${site(key.declaration)}`
                        : "node" in key
                          ? `${key.kind} at ${site(key.node)}`
                          : "a private field";
                placeNames.set(place, name);
                boxed(place, () => name);
            }
            for (const [name, place] of fields) {
                placeNames.set(place, `field ${name}`);
                boxed(place, () => `field ${name}`);
            }
            for (const [fn, place] of flow.receivers)
                placeNames.set(
                    place,
                    `the \`this\` of ${fn.name} at ${site(fn.declaration)}`,
                );
            // What makes one struct of literals that share few fields.
            for (const [left, right, by] of natives.unions) {
                const root = natives.groups.get(left);
                const width =
                    root && isLayout(root)
                        ? (natives.structFields.get(root)?.length ?? 0)
                        : 0;
                if (width > WIDE_STRUCT)
                    lines.push(
                        `united\t${describeAllocation(left)} with ${describeAllocation(right)}\tof ${width} fields, ${typeof by === "string" ? by : `in ${placeNames.get(by) ?? "an element"}`}`,
                    );
            }
            for (const fn of program.functions)
                for (const local of new Set([
                    ...fn.parameters.map((parameter) => parameter.local),
                    ...fn.locals,
                ])) {
                    const reason = placeReason(
                        representation(local),
                        local.type,
                        nodes.get(local)?.values ?? [],
                    );
                    if (reason)
                        lines.push(
                            `local\t${local.name} at ${site(local.declaration)}\t${reason}`,
                        );
                }
            for (const [root, slots] of natives.structFields)
                for (const slot of slots) {
                    if (slot.kind !== "value" || slot.neverSet) continue;
                    const layouts = layoutsByGroup.get(root) ?? [];
                    // A tuple's struct is no program layout: its own. A
                    // field stores add is its declared property.
                    const type =
                        (layouts.length > 0 ? layouts : [root])
                            .flatMap((layout) => layout.fields)
                            .find((each) => each.name === slot.name)?.type ??
                        layouts
                            .map((layout) => fieldType(layout, slot.name))
                            .find((each) => each !== undefined);
                    const values = new Set(
                        layouts.flatMap((layout) => [
                            ...(fields.get(`${layout.id}.${slot.name}`)
                                ?.values ?? []),
                        ]),
                    );
                    const detail = type
                        ? (placeReason(
                              representationOf(checker, type, bakedVideos),
                              type,
                              [...values],
                          ) ??
                          `its stores give ${slot.stores.join(", ") || "nothing"}`)
                        : `undeclared field (stores give ${slot.stores.join(", ") || "nothing"})`;
                    lines.push(
                        `field\t${slot.name} of native_${root.id}, ${describeAllocation(root)}\t${detail}`,
                    );
                }
            return lines;
        },
    };
}
