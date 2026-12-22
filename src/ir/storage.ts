import ts from "typescript";
import { site } from "./print.js";
import type {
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
    absentOf,
    classAccessor,
    describeAllocation,
    functionIndex,
    isArraySite,
    isDictionarySite,
    isEntriesArraySite,
    isEntriesSite,
    isFunction,
    isJsonSite,
    isLayout,
    isMapSite,
    isPromiseSite,
    isSetSite,
    isTypedSite,
    representationOf,
    type Absent,
    type Allocation,
    type ArraySite,
    type DictionarySite,
    type JsonSite,
    type MapSite,
    type NativeElement,
    type NativeField,
    type SetSite,
    type TypedSite,
} from "./storage-types.js";

export {
    calledFunction,
    constantIndex,
    directCallback,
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

function sameNativeFields(
    a: ReadonlyMap<IrLayout, readonly NativeField[]>,
    b: ReadonlyMap<IrLayout, readonly NativeField[]>,
): boolean {
    if (a.size !== b.size) return false;
    for (const [layout, aSlots] of a) {
        const bSlots = b.get(layout);
        if (!bSlots || aSlots.length !== bSlots.length) return false;
        for (let i = 0; i < aSlots.length; i++) {
            const x = aSlots[i]!;
            const y = bSlots[i]!;
            if (x.kind !== y.kind) return false;
            if (x.kind === "value" && y.kind === "value") {
                if (Boolean(x.neverSet) !== Boolean(y.neverSet)) return false;
            } else if (x.kind === "group" && y.kind === "group") {
                if (x.group !== y.group) return false;
            } else if (x.kind === "held" && y.kind === "held") {
                if (
                    x.representation.kind !== y.representation.kind ||
                    (x.representation.kind === "handle" &&
                        y.representation.kind === "handle" &&
                        x.representation.handle !== y.representation.handle) ||
                    (x.representation.kind === "resource" &&
                        y.representation.kind === "resource" &&
                        x.representation.resource !==
                            y.representation.resource) ||
                    (x.representation.kind === "optional" &&
                        y.representation.kind === "optional" &&
                        (x.representation.absent !== y.representation.absent ||
                            x.representation.value.kind !==
                                y.representation.value.kind))
                )
                    return false;
            }
        }
    }
    return true;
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
    flow = buildStorageFlow(program, checker),
): IrStorage {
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
    const { nodes, fields, fieldType, storedNode } = flow;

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
            !isEntriesArraySite(root) &&
            !isEntriesSite(root)
        )
            arrayIds.set(root, arrayIds.size);
    /** The absent value a struct or tuple group's field admits, across its layouts. */
    const slotAbsent = (root: IrLayout, name: string): Absent => {
        const groupLayouts = layoutsByGroup.get(root) ?? [root];
        const kinds = new Set(
            groupLayouts
                .flatMap((layout) =>
                    layout.fields
                        .filter((each) => each.name === name)
                        .map((each) => absentOf(each.type)),
                )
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
              ? {
                    kind: "optional",
                    absent: element.absent,
                    value: elementRepresentation(element.value),
                }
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
                  : { kind: "closure", function: functionIndex(program, root) }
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
                                        : {
                                              kind: natives.keys.get(root) as
                                                  "string" | "number",
                                          },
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
    // unchecked one. Re-resolve struct/tuple fields after binding natives and
    // re-running decideUnchecked so fields fed by now-checked native reads
    // converge to their typed representations (bounded fixed point).
    decideUnchecked();
    for (let pass = 0; pass < 3; pass++) {
        const nextStructFields = natives.resolveStructFields();
        if (sameNativeFields(natives.structFields, nextStructFields)) break;
        natives.structFields = nextStructFields;
        bindNatives(natives, groupRepresentation);
        decideUnchecked();
    }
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
                each.fields.map((eachField) => eachField.name).join("\0");
            if (
                !layout ||
                !isLayout(layout) ||
                natives.reshaped.has(layout) ||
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
        sealedMethod: (call) => natives.sealedMethodCalls.has(call),
        closedMethodOnly: (fn) => natives.closedMethodOnly.has(fn),
        neverCalledDynamically: (fn) => natives.neverCalledDynamically.has(fn),
        reachable: (fn) => natives.reachableFunctions.has(fn),
        closedMethodClosure: (fn) => natives.closedMethodClosures.has(fn),
        speculativeMethodTargets: (call) =>
            natives.speculativeMethodCalls.get(call),
        speculativeValueTargets: (call) =>
            natives.speculativeValueCalls.get(call),
        speculativeClosure: (fn) => natives.speculativeClosures.has(fn),
        layouts: (value) =>
            (storedNode(value)?.values ?? [])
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
                        `field\t${slot.name} of ${describeAllocation(root)}\t${detail}`,
                    );
                }
            return lines;
        },
    };
}
