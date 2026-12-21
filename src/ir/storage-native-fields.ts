import type ts from "typescript";
import { typedArrayClassElementCpp } from "../compiler/data-types/typed-arrays.js";
import { libraryName } from "../compiler/symbols.js";
import { unionMembers } from "../compiler/type-facts.js";
import {
    type IrExpression,
    type IrLayout,
    type IrRepresentation,
    type IrStored,
    unview,
} from "./model.js";
import {
    DATA_VIEW,
    constantIndex,
    isArraySite,
    isLayout,
    isMapSite,
    isTypedSite,
    mapMethodCall,
    representationOf,
    unboxed,
    type Allocation,
    type ArraySite,
    type ElementSite,
    type FlowNode,
    type NativeElement,
    type NativeField,
} from "./storage-types.js";

/** A spread's copy into a literal's field slot, and whether a member of the literal sets it too. */
export interface SpreadCopy {
    readonly object: IrExpression;
    readonly name: string;
    readonly set: boolean;
}

function isPrimitiveRepresentation(
    held: IrRepresentation,
): held is { readonly kind: "number" | "string" | "boolean" | "bigint" } {
    return (
        held.kind === "number" ||
        held.kind === "string" ||
        held.kind === "boolean" ||
        held.kind === "bigint"
    );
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
    readonly nodes: { get(key: IrExpression): FlowNode | undefined };
    readonly fields: ReadonlyMap<string, FlowNode>;
    readonly groups: ReadonlyMap<Allocation, Allocation>;
    readonly elements: ReadonlyMap<ElementSite, NativeElement>;
    readonly tuples: ReadonlyMap<ArraySite, IrLayout>;
    readonly placeStores: ReadonlyMap<FlowNode, readonly IrExpression[]>;
    readonly spreadCopies: ReadonlyMap<FlowNode, readonly SpreadCopy[]>;
    readonly tupleStores: ReadonlyMap<ArraySite, readonly IrExpression[][]>;
    readonly tupleWrites: readonly [ArraySite, number, IrExpression][];
    readonly untrackedPlaces: ReadonlySet<FlowNode>;
    readonly variantPlaces: ReadonlySet<FlowNode>;
    readonly representation: (value: IrStored) => IrRepresentation;
    readonly isCandidate: (value: Allocation) => boolean;
    readonly find: (value: Allocation) => Allocation;
    readonly holds: (value: IrExpression) => readonly Allocation[];
    readonly members: (root: Allocation) => readonly Allocation[];
    readonly fieldNames: (layouts: readonly IrLayout[]) => string[];
    readonly lacked: (layouts: readonly IrLayout[], name: string) => boolean;
}

export interface ProvenOptionalPrimitiveContext {
    readonly checker: ts.TypeChecker;
    readonly bakedVideos: boolean;
    readonly nodes: { get(key: IrExpression): FlowNode | undefined };
    readonly untrackedPlaces: ReadonlySet<FlowNode>;
    readonly variantPlaces: ReadonlySet<FlowNode>;
    readonly holds: (expr: IrExpression) => readonly Allocation[];
    readonly groups: ReadonlyMap<Allocation, Allocation>;
    readonly elements: ReadonlyMap<ElementSite, NativeElement>;
    readonly tuples: ReadonlyMap<ArraySite, IrLayout>;
    readonly representation?: (value: IrStored) => IrRepresentation;
    readonly isNeverSetField?: (
        read: IrExpression & { kind: "property" },
    ) => boolean;
}

function elementMatchesPrimitive(
    elem: NativeElement | undefined,
    primKind: "number" | "string" | "boolean" | "bigint",
): boolean {
    if (elem?.kind !== "held") return false;
    const r = elem.representation;
    return (
        r.kind === primKind ||
        (r.kind === "optional" &&
            r.absent === "undefined" &&
            r.value.kind === primKind)
    );
}

/**
 * Whether `read` (already unwrapped through views) is proven to yield ONLY
 * `primKind | undefined` at run time (never `null` or arbitrary JS values):
 * - numeric element read of a tracked native ArraySite with element kind
 *   `primKind` or `optional<undefined, primKind>`, or of a native TypedArray, or
 * - `Map.prototype.get` on a tracked native MapSite with value kind
 *   `primKind` or `optional<undefined, primKind>`.
 */
export function isProvenOptionalPrimitive(
    ctx: ProvenOptionalPrimitiveContext,
    expr: IrExpression,
    primKind: "number" | "string" | "boolean" | "bigint",
): boolean {
    const read = unview(expr);
    if (read.kind === "constant" && read.value === undefined) return true;
    if (ctx.representation) {
        const rep = ctx.representation(expr);
        if (rep.kind === primKind) return true;
        if (
            rep.kind === "optional" &&
            rep.absent === "undefined" &&
            rep.value.kind === primKind
        )
            return true;
    }
    if (read.kind === "conditional")
        return (
            isProvenOptionalPrimitive(ctx, read.then, primKind) &&
            isProvenOptionalPrimitive(ctx, read.otherwise, primKind)
        );
    if (read.kind === "logical")
        return (
            isProvenOptionalPrimitive(ctx, read.left, primKind) &&
            isProvenOptionalPrimitive(ctx, read.right, primKind)
        );
    if (read.kind === "sequence")
        return (
            read.expressions.length > 0 &&
            isProvenOptionalPrimitive(
                ctx,
                read.expressions[read.expressions.length - 1]!,
                primKind,
            )
        );
    if (read.kind === "property" && ctx.isNeverSetField?.(read)) return true;
    if (read.kind === "element") {
        if (
            constantIndex(read.index) === undefined &&
            representationOf(ctx.checker, read.index.type, ctx.bakedVideos)
                .kind !== "number"
        )
            return false;
        if (primKind === "number") {
            const objMembers = unionMembers(read.object.type);
            if (
                objMembers.length > 0 &&
                objMembers.every(
                    (member) =>
                        typedArrayClassElementCpp(libraryName(member) ?? "") !==
                        undefined,
                )
            )
                return true;
        }
        const objNode = ctx.nodes.get(read.object);
        if (
            objNode &&
            (ctx.untrackedPlaces.has(objNode) || ctx.variantPlaces.has(objNode))
        )
            return false;
        const containers = ctx.holds(read.object);
        if (containers.length === 0) return false;
        return containers.every((c) => {
            const root = ctx.groups.get(c);
            if (!root) return false;
            if (isArraySite(c)) {
                const arrayRoot = root as ArraySite;
                if (ctx.tuples.has(arrayRoot)) return false;
                return elementMatchesPrimitive(
                    ctx.elements.get(arrayRoot),
                    primKind,
                );
            }
            if (isTypedSite(c) && c.type !== DATA_VIEW) {
                const isBigInt =
                    c.type === "BigInt64Array" || c.type === "BigUint64Array";
                return isBigInt
                    ? primKind === "bigint"
                    : primKind === "number";
            }
            return false;
        });
    }
    if (read.kind === "call") {
        const map = mapMethodCall(read);
        if (!map || map.name !== "get" || map.weak) return false;
        const recvNode = ctx.nodes.get(map.receiver);
        if (
            recvNode &&
            (ctx.untrackedPlaces.has(recvNode) ||
                ctx.variantPlaces.has(recvNode))
        )
            return false;
        const containers = ctx.holds(map.receiver);
        if (containers.length === 0) return false;
        return containers.every((c) => {
            if (!isMapSite(c) || c.weak) return false;
            const root = ctx.groups.get(c);
            if (!root) return false;
            return elementMatchesPrimitive(
                ctx.elements.get(root as ElementSite),
                primKind,
            );
        });
    }
    return false;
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

    /** The field key of a native tuple's element `index`, `object` one native tuple. */
    const nativeTupleKey = (
        object: IrExpression,
        index: number,
    ): string | undefined => {
        const roots = new Set(
            holds(object).map((held) =>
                isArraySite(held) && groups.has(held) ? find(held) : undefined,
            ),
        );
        const [root] = roots;
        if (roots.size !== 1 || !root || !isArraySite(root)) return undefined;
        const layout = tuples.get(root);
        return layout && index >= 0 && index < layout.fields.length
            ? `${layout.id}.${index}`
            : undefined;
    };

    const nativeRead = (store: IrExpression): string | undefined => {
        const read = unview(store);
        if (read.kind === "property")
            return nativeFieldKey(read.object, read.name);
        if (read.kind === "element") {
            const index = constantIndex(read.index);
            return index !== undefined
                ? nativeTupleKey(read.object, index)
                : undefined;
        }
        return undefined;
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

    const fieldKinds = new Map<string, string>();
    // What a dynamic field's stores give (`IrStorage.report`).
    const storeKinds = new Map<string, readonly string[]>();

    const provenCtx: ProvenOptionalPrimitiveContext = {
        checker,
        bakedVideos,
        nodes,
        untrackedPlaces,
        variantPlaces,
        holds,
        groups,
        elements,
        tuples,
        representation,
        isNeverSetField: (prop) => {
            const source = nativeFieldKey(prop.object, prop.name);
            return (
                source !== undefined &&
                fieldKinds.get(source) === "absent:undefined"
            );
        },
    };
    const provenOptionalPrimitive = (
        read: IrExpression,
        primKind: "number" | "string" | "boolean" | "bigint",
    ): boolean => isProvenOptionalPrimitive(provenCtx, read, primKind);

    // A store's key, a null or undefined constant's its absent value.
    // Promote a dynamic store to `optional<undefined, P>` ONLY when its
    // underlying (unviewed) expression has static type `P` or `P | undefined`
    // AND is proven to yield only `P | undefined` at run time (native array or
    // typed-array element read, or native Map.get). Arbitrary dynamic objects
    // (such as `JSON.parse(...) as Options` or `raw as number`) stay `"dynamic"`
    // so runtime `null` or wrong-type values never crash `unbox_optional`.
    const storeKey = (store: IrExpression): string => {
        const read = unview(store);
        if (
            read.kind === "constant" &&
            (read.value === null || read.value === undefined)
        )
            return `absent:${read.value === null ? "null" : "undefined"}`;
        const rep = representation(store);
        if (rep.kind === "dynamic") {
            const typed = representationOf(checker, read.type, bakedVideos);
            const candidate =
                typed.kind === "optional" && typed.absent === "undefined"
                    ? typed.value
                    : typed;
            if (
                isPrimitiveRepresentation(candidate) &&
                provenOptionalPrimitive(read, candidate.kind)
            )
                return heldKey({
                    kind: "optional",
                    value: candidate,
                    absent: "undefined",
                });
        }
        return heldKey(rep);
    };

    // The keys of a field's stores, one absent value among them (a store
    // of one, a literal lacking the field, or an optional store's absent tag)
    // making a primitive optional. Distinct absent tags (`null` vs `undefined`)
    // never merge and degrade to `"dynamic"`.
    const withAbsent = (
        kinds: ReadonlySet<string>,
        lacking: boolean,
    ): ReadonlySet<string> => {
        const absents = new Set<string>();
        if (lacking) absents.add("undefined");
        for (const each of kinds) {
            if (each.startsWith("absent:"))
                absents.add(each.slice("absent:".length));
            else {
                const held = heldFields.get(each);
                if (held?.kind === "optional") absents.add(held.absent);
            }
        }
        if (absents.size === 0) return kinds;
        const [absent] = absents;
        const value = absent! as "null" | "undefined";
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

    const resolveStoreKey = (store: IrExpression): string => {
        const source = nativeRead(store);
        return source !== undefined
            ? (fieldKinds.get(source) ??
                  heldKey(representationOf(checker, store.type, bakedVideos)))
            : storeKey(store);
    };
    const roots = [...new Set(groups.values())].filter(isLayout);
    const tupleEntries = [...tuples].map(([root, layout]) => {
        const arrays = members(root).filter(isArraySite);
        return {
            root,
            layout,
            arrays,
            slots: layout.fields.map((each, index) => ({
                name: each.name,
                key: `${layout.id}.${index}`,
                held: arrays.flatMap((site) => [
                    ...(site.slots?.get(index)?.values ?? []),
                ]),
                lackedIndex: arrays.some(
                    (site) => tupleStores.get(site)!.length <= index,
                ),
                stores: [
                    ...arrays.flatMap(
                        (site) => tupleStores.get(site)![index] ?? [],
                    ),
                    ...tupleWrites
                        .filter(
                            ([site, at]) => at === index && find(site) === root,
                        )
                        .map(([, , value]) => value),
                ],
            })),
        };
    });
    const layoutsByRoot = new Map<IrLayout, IrLayout[]>();
    const fieldNamesByRoot = new Map<IrLayout, readonly string[]>();
    const fieldNameSetByRoot = new Map<IrLayout, ReadonlySet<string>>();
    const literalOnlyByRoot = new Map<IrLayout, boolean>();
    const layoutFieldSet = new Map<IrLayout, ReadonlySet<string>>();
    for (const root of roots) {
        const groupLayouts = members(root).filter(isLayout);
        const names = fieldNames(groupLayouts);
        layoutsByRoot.set(root, groupLayouts);
        fieldNamesByRoot.set(root, names);
        fieldNameSetByRoot.set(root, new Set(names));
        literalOnlyByRoot.set(
            root,
            groupLayouts.length > 0 &&
                groupLayouts.every((layout) => layout.kind === "literal"),
        );
        for (const layout of groupLayouts)
            if (!layoutFieldSet.has(layout))
                layoutFieldSet.set(
                    layout,
                    new Set(layout.fields.map((f) => f.name)),
                );
    }
    for (let changed = true; changed;) {
        changed = false;
        for (const root of roots) {
            const groupLayouts = layoutsByRoot.get(root)!;
            const literalOnly = literalOnlyByRoot.get(root)!;
            for (const name of fieldNamesByRoot.get(root)!) {
                const each = { name };
                const key = `${root.id}.${each.name}`;
                if (fieldKinds.get(key) === "value") continue;
                const slots = slotsOf(root, each.name);
                const held = slots.flatMap((slot) => [...slot.values]);
                const native = held.find(isCandidate);
                if (native && groups.has(native)) {
                    if (fieldKinds.get(key) !== "group") {
                        fieldKinds.set(key, "group");
                        changed = true;
                    }
                    continue;
                }
                const kinds = new Set(
                    slots
                        .flatMap((slot) => placeStores.get(slot) ?? [])
                        .map(resolveStoreKey),
                );
                // A spread's copy gives its object's field's kind; of a
                // field its literals lack, which copies only where set,
                // its set kind where a member sets the field anyway.
                // Defer resolution when a spread source has not been visited
                // yet so iteration order never poisons a target to `"value"`.
                let deferred = false;
                for (const copy of slots.flatMap(
                    (slot) => spreadCopies.get(slot) ?? [],
                )) {
                    const copyHeld = holds(copy.object);
                    const fromRoots = new Set<IrLayout>();
                    let hasDynamicSource = false;
                    for (const heldAlloc of copyHeld) {
                        if (isLayout(heldAlloc) && groups.has(heldAlloc)) {
                            const foundRoot = find(heldAlloc);
                            if (isLayout(foundRoot)) fromRoots.add(foundRoot);
                            else hasDynamicSource = true;
                        } else {
                            hasDynamicSource = true;
                        }
                    }
                    if (hasDynamicSource) {
                        kinds.add("dynamic");
                        continue;
                    }
                    for (const from of fromRoots) {
                        if (!fieldNameSetByRoot.get(from)?.has(copy.name))
                            continue;
                        const fromLayouts = layoutsByRoot.get(from)!;
                        // A field that every layout of `from` omits and no store,
                        // spread, or allocation ever writes (`neverSet` in
                        // `storage.ts`) is skipped by spread emission, so it never
                        // copies into this slot.
                        if (
                            fromLayouts.every(
                                (layout) =>
                                    !layoutFieldSet
                                        .get(layout)
                                        ?.has(copy.name),
                            ) &&
                            slotsOf(from, copy.name).every(
                                (slot) =>
                                    slot.values.length === 0 &&
                                    (placeStores.get(slot)?.length ?? 0) === 0 &&
                                    (spreadCopies.get(slot)?.length ?? 0) === 0,
                            )
                        )
                            continue;
                        const source = `${from.id}.${copy.name}`;
                        const given = fieldKinds.get(source);
                        if (given === undefined) {
                            deferred = true;
                            continue;
                        }
                        const heldGiven = heldFields.get(given);
                        kinds.add(
                            copy.set &&
                                heldGiven?.kind === "optional" &&
                                heldGiven.absent === "undefined" &&
                                lacked(fromLayouts, copy.name)
                                ? heldKey(heldGiven.value)
                                : given,
                        );
                    }
                }
                // A literal lacking the field reads it undefined.
                const isLacked = lacked(groupLayouts, name);
                const decidedKinds = withAbsent(kinds, isLacked);
                const [kind] = decidedKinds;
                const isNeverSet =
                    held.length === 0 &&
                    decidedKinds.size === 0 &&
                    kinds.size === 0 &&
                    !deferred &&
                    isLacked &&
                    literalOnly;
                const decided = isNeverSet
                    ? "absent:undefined"
                    : held.length === 0 &&
                        decidedKinds.size === 1 &&
                        kind &&
                        heldFields.has(kind)
                      ? kind
                      : "value";
                if (decided === "value")
                    storeKinds.set(key, [
                        ...kinds,
                        ...(held.length > 0 ? ["an allocation"] : []),
                        ...(deferred ? ["a spread copy"] : []),
                    ]);
                if (deferred && decided === "value") continue;
                if (fieldKinds.get(key) !== decided) {
                    fieldKinds.set(key, decided);
                    changed = true;
                }
            }
        }
        // Tuple slots participate in the same fixed-point loop so reads of
        // native struct/tuple fields (including self-element reads) stay typed.
        for (const entry of tupleEntries)
            for (const slot of entry.slots) {
                if (fieldKinds.get(slot.key) === "value") continue;
                const native = slot.held.find(isCandidate);
                if (
                    !slot.lackedIndex &&
                    native &&
                    groups.has(native) &&
                    slot.held.every(
                        (value) =>
                            isCandidate(value) &&
                            groups.get(value) === groups.get(native),
                    )
                ) {
                    if (fieldKinds.get(slot.key) !== "group") {
                        fieldKinds.set(slot.key, "group");
                        changed = true;
                    }
                    continue;
                }
                const kinds = new Set(slot.stores.map(resolveStoreKey));
                const decidedKinds = withAbsent(kinds, slot.lackedIndex);
                const [kind] = decidedKinds;
                const decided =
                    slot.held.length === 0 &&
                    decidedKinds.size === 1 &&
                    kind &&
                    heldFields.has(kind)
                        ? kind
                        : "value";
                if (decided === "value")
                    storeKinds.set(slot.key, [
                        ...kinds,
                        ...(slot.held.length > 0 ? ["an allocation"] : []),
                    ]);
                if (fieldKinds.get(slot.key) !== decided) {
                    fieldKinds.set(slot.key, decided);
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
                    const key = `${root.id}.${each.name}`;
                    const kind = fieldKinds.get(key) ?? "value";
                    if (kind === "value" || kind === "absent:undefined")
                        return {
                            name: each.name,
                            kind: "value",
                            stores: storeKinds.get(key) ?? [],
                            ...(kind === "absent:undefined"
                                ? { neverSet: true as const }
                                : {}),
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

    // A tuple's fields: resolved alongside struct fields above.
    for (const entry of tupleEntries)
        structFields.set(
            entry.layout,
            entry.slots.map((slot): NativeField => {
                const kind = fieldKinds.get(slot.key) ?? "value";
                if (kind === "value")
                    return {
                        name: slot.name,
                        kind,
                        stores: storeKinds.get(slot.key) ?? [],
                    };
                if (kind !== "group")
                    return {
                        name: slot.name,
                        kind: "held",
                        representation: heldFields.get(kind)!,
                    };
                return {
                    name: slot.name,
                    kind,
                    group: find(slot.held.find(isCandidate)!),
                };
            }),
        );

    return structFields;
}
