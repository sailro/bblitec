import type ts from "typescript";
import {
    type IrExpression,
    type IrLayout,
    type IrRepresentation,
    type IrStored,
    unview,
} from "./model.js";
import {
    isArraySite,
    isLayout,
    representationOf,
    unboxed,
    type Allocation,
    type ArraySite,
    type FlowNode,
    type NativeField,
} from "./storage-types.js";

/** A spread's copy into a literal's field slot, and whether a member of the literal sets it too. */
export interface SpreadCopy {
    readonly object: IrExpression;
    readonly name: string;
    readonly set: boolean;
}

/**
 * The key of a value a native struct's field may hold as its stores hold
 * it: a primitive, a primitive that may be absent, or an engine object
 * where the program holds them (`engineObjects`).
 */
function fieldHeldKey(
    held: IrRepresentation,
    engineObjects: boolean,
): string | undefined {
    switch (held.kind) {
        case "number":
        case "string":
        case "boolean":
        case "bigint":
            return held.kind;
        case "optional":
            return unboxed(held.value)
                ? `optional:${held.absent}:${held.value.kind}`
                : undefined;
        case "handle":
            return engineObjects && held.absent === "none"
                ? `handle:${held.handle}`
                : undefined;
        case "resource":
            return engineObjects && held.absent === "none"
                ? `resource:${held.resource}`
                : undefined;
        default:
            return undefined;
    }
}

export interface NativeStructFieldsContext {
    readonly checker: ts.TypeChecker;
    readonly engineObjects: boolean;
    readonly bakedVideos: boolean;
    readonly fields: ReadonlyMap<string, FlowNode>;
    readonly groups: ReadonlyMap<Allocation, Allocation>;
    readonly tuples: ReadonlyMap<ArraySite, IrLayout>;
    readonly placeStores: ReadonlyMap<FlowNode, readonly IrExpression[]>;
    readonly spreadCopies: ReadonlyMap<FlowNode, readonly SpreadCopy[]>;
    readonly tupleStores: ReadonlyMap<ArraySite, readonly IrExpression[][]>;
    readonly tupleWrites: readonly [ArraySite, number, IrExpression][];
    readonly representation: (value: IrStored) => IrRepresentation;
    readonly isCandidate: (value: Allocation) => boolean;
    readonly find: (value: Allocation) => Allocation;
    readonly holds: (value: IrExpression) => readonly Allocation[];
    readonly members: (root: Allocation) => readonly Allocation[];
    readonly fieldNames: (layouts: readonly IrLayout[]) => string[];
    readonly lacked: (layouts: readonly IrLayout[], name: string) => boolean;
}

/**
 * Resolves every native struct group's and tuple group's fields to a fixed
 * point: a native group's value, the one held primitive/handle kind every
 * store agrees on, or a dynamic value.
 */
export function resolveNativeStructFields(
    context: NativeStructFieldsContext,
): Map<IrLayout, NativeField[]> {
    const {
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
    } = context;

    // Each struct group's fields: a native group's, or the one primitive
    // kind every store gives. A store reading another struct's field
    // gives that field's kind, which the fields decide together, from
    // the kinds its type names down to the ones the stores agree on.
    const structFields = new Map<IrLayout, NativeField[]>();

    /** The field key of a native struct's field `name`, `object` one native struct. */
    const nativeFieldKey = (
        object: IrExpression,
        name: string,
    ): string | undefined => {
        const roots = new Set(
            holds(object).map((held) =>
                isLayout(held) && groups.has(held) ? find(held) : undefined,
            ),
        );
        const [root] = roots;
        return roots.size === 1 && root && isLayout(root)
            ? `${root.id}.${name}`
            : undefined;
    };

    const nativeRead = (store: IrExpression): string | undefined => {
        const read = unview(store);
        return read.kind === "property"
            ? nativeFieldKey(read.object, read.name)
            : undefined;
    };

    const slotsOf = (root: IrLayout, name: string): FlowNode[] =>
        members(root)
            .filter(isLayout)
            .flatMap((layout) => {
                const slot = fields.get(`${layout.id}.${name}`);
                return slot ? [slot] : [];
            });

    // A field holds a native group's values, a value as its stores
    // hold it (by its key, `heldKey`), or a dynamic value.
    const heldFields = new Map<string, IrRepresentation>();
    const heldKey = (held: IrRepresentation): string => {
        const key = fieldHeldKey(held, engineObjects);
        if (key !== undefined) heldFields.set(key, held);
        return key ?? "dynamic";
    };

    // A store's key, a null or undefined constant's its absent value.
    const storeKey = (store: IrExpression): string => {
        const read = unview(store);
        return read.kind === "constant" &&
            (read.value === null || read.value === undefined)
            ? `absent:${read.value === null ? "null" : "undefined"}`
            : heldKey(representation(store));
    };

    // The keys of a field's stores, one absent value among them (a store
    // of one, a literal lacking the field) making a primitive optional.
    const withAbsent = (
        kinds: ReadonlySet<string>,
        lacking: boolean,
    ): ReadonlySet<string> => {
        const absents = new Set(
            [...kinds, ...(lacking ? ["absent:undefined"] : [])].filter(
                (each) => each.startsWith("absent:"),
            ),
        );
        if (absents.size === 0) return kinds;
        const [absent] = absents;
        const value = absent!.slice("absent:".length) as "null" | "undefined";
        return new Set(
            [...kinds]
                .filter((each) => !each.startsWith("absent:"))
                .map((each) => {
                    const held = heldFields.get(each);
                    return absents.size === 1 && held && unboxed(held)
                        ? heldKey({
                              kind: "optional",
                              value: held,
                              absent: value,
                          })
                        : absents.size === 1 &&
                            held?.kind === "optional" &&
                            held.absent === value
                          ? each
                          : "dynamic";
                }),
        );
    };

    const fieldKinds = new Map<string, string>();
    // What a dynamic field's stores give (`IrStorage.report`).
    const storeKinds = new Map<string, readonly string[]>();
    const roots = [...new Set(groups.values())].filter(isLayout);
    for (let changed = true; changed;) {
        changed = false;
        for (const root of roots)
            for (const name of fieldNames(members(root).filter(isLayout))) {
                const each = { name };
                const key = `${root.id}.${each.name}`;
                if (fieldKinds.get(key) === "value") continue;
                const slots = slotsOf(root, each.name);
                const held = slots.flatMap((slot) => [...slot.values]);
                const native = held.find(isCandidate);
                if (native && groups.has(native)) {
                    fieldKinds.set(key, "group");
                    continue;
                }
                const kinds = new Set(
                    slots
                        .flatMap((slot) => placeStores.get(slot) ?? [])
                        .map((store) => {
                            const source = nativeRead(store);
                            return source !== undefined
                                ? (fieldKinds.get(source) ??
                                      heldKey(
                                          representationOf(
                                              checker,
                                              store.type,
                                              bakedVideos,
                                          ),
                                      ))
                                : storeKey(store);
                        }),
                );
                // A spread's copy gives its object's field's kind; of a
                // field its literals lack, which copies only where set,
                // its set kind where a member sets the field anyway.
                for (const copy of slots.flatMap(
                    (slot) => spreadCopies.get(slot) ?? [],
                )) {
                    const source = nativeFieldKey(copy.object, copy.name);
                    const from =
                        source &&
                        roots.find(
                            (candidateRoot) =>
                                source === `${candidateRoot.id}.${copy.name}`,
                        );
                    if (
                        !from ||
                        !fieldNames(members(from).filter(isLayout)).includes(
                            copy.name,
                        )
                    )
                        continue;
                    const given = fieldKinds.get(source);
                    const held =
                        given === undefined ? undefined : heldFields.get(given);
                    kinds.add(
                        given === undefined
                            ? "dynamic"
                            : copy.set &&
                                held?.kind === "optional" &&
                                held.absent === "undefined" &&
                                lacked(
                                    members(from).filter(isLayout),
                                    copy.name,
                                )
                              ? heldKey(held.value)
                              : given,
                    );
                }
                // A literal lacking the field reads it undefined.
                const decidedKinds = withAbsent(
                    kinds,
                    lacked(members(root).filter(isLayout), name),
                );
                const [kind] = decidedKinds;
                const decided =
                    held.length === 0 &&
                    decidedKinds.size === 1 &&
                    kind &&
                    heldFields.has(kind)
                        ? kind
                        : "value";
                if (decided === "value")
                    storeKinds.set(key, [
                        ...kinds,
                        ...(held.length > 0 ? ["an allocation"] : []),
                    ]);
                if (fieldKinds.get(key) !== decided) {
                    fieldKinds.set(key, decided);
                    changed = true;
                }
            }
    }

    for (const root of roots)
        structFields.set(
            root,
            fieldNames(members(root).filter(isLayout)).map(
                (name): NativeField => {
                    const each = { name };
                    const kind = fieldKinds.get(`${root.id}.${each.name}`)!;
                    if (kind === "value")
                        return {
                            name: each.name,
                            kind,
                            stores:
                                storeKinds.get(`${root.id}.${each.name}`) ?? [],
                        };
                    if (kind !== "group")
                        return {
                            name: each.name,
                            kind: "held",
                            representation: heldFields.get(kind)!,
                        };
                    const held = slotsOf(root, each.name).flatMap((slot) => [
                        ...slot.values,
                    ]);
                    return {
                        name: each.name,
                        kind,
                        group: find(held.find(isCandidate)!),
                    };
                },
            ),
        );

    // A tuple's fields: a native group where every allocation at its index
    // belongs to one native group, else the one primitive/handle kind every
    // store gives (optional where a literal lacks the index), else dynamic.
    for (const [root, layout] of tuples) {
        const arrays = members(root).filter(isArraySite);
        structFields.set(
            layout,
            layout.fields.map((each, index): NativeField => {
                const held = arrays.flatMap((site) => [
                    ...(site.slots?.get(index)?.values ?? []),
                ]);
                const lackedIndex = arrays.some(
                    (site) => tupleStores.get(site)!.length <= index,
                );
                const native = held.find(isCandidate);
                if (
                    !lackedIndex &&
                    native &&
                    groups.has(native) &&
                    held.every(
                        (value) =>
                            isCandidate(value) &&
                            groups.get(value) === groups.get(native),
                    )
                )
                    return {
                        name: each.name,
                        kind: "group",
                        group: find(native),
                    };
                const stores = [
                    ...arrays.flatMap(
                        (site) => tupleStores.get(site)![index] ?? [],
                    ),
                    ...tupleWrites
                        .filter(
                            ([site, at]) => at === index && find(site) === root,
                        )
                        .map(([, , value]) => value),
                ];
                const kinds = new Set(stores.map(storeKey));
                const decided = withAbsent(kinds, lackedIndex);
                const [kind] = decided;
                return held.length === 0 &&
                    decided.size === 1 &&
                    kind &&
                    heldFields.has(kind)
                    ? {
                          name: each.name,
                          kind: "held",
                          representation: heldFields.get(kind)!,
                      }
                    : {
                          name: each.name,
                          kind: "value",
                          stores: [
                              ...kinds,
                              ...(held.length > 0 ? ["an allocation"] : []),
                          ],
                      };
            }),
        );
    }

    return structFields;
}
