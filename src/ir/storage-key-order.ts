import {
    isJsonSite,
    isLayout,
    keyOrder,
    spreadBranches,
    type Allocation,
} from "./storage-types.js";
import {
    type IrExpression,
    type IrLayout,
    isCopy,
    leavesOut,
} from "./model.js";

/** A key is `sure` where every object the literal makes has it. */
type MadeKeys = readonly { readonly name: string; readonly sure: boolean }[];

/**
 * The keys each literal's objects are made with, in the order they are: a
 * spread's are those of the objects it copies. Undefined where only the run
 * time tells the order.
 */
export function createMadeKeys({
    literals,
    holds,
    lacking,
    spreadSurelySets,
    isRead,
}: {
    readonly literals: readonly (IrExpression & {
        readonly kind: "object-members";
    })[];
    readonly holds: (value: IrExpression) => readonly Allocation[];
    /** The fields a store may add to a layout's objects once made. */
    readonly lacking: (layout: IrLayout) => readonly string[];
    readonly spreadSurelySets: (value: IrExpression, name: string) => boolean;
    /** Whether a layout's objects may be read from data, whose keys are the data's own. */
    readonly isRead: (layout: IrLayout) => boolean;
}): (layout: IrLayout) => MadeKeys | undefined {
    const byLayout = new Map(literals.map((each) => [each.layout, each]));
    const known = new Map<IrLayout, MadeKeys | undefined>();
    // A literal copying objects it made itself adds no key by them.
    const making = new Set<IrLayout>();
    /** The literals still being made whose keys the current one's copies left out. */
    let unmade = new Set<IrLayout>();
    /** The keys found while others were being made, and those they left out. */
    const partial = new Map<
        IrLayout,
        { readonly keys: MadeKeys; readonly unmade: ReadonlySet<IrLayout> }
    >();
    const make = (layout: IrLayout): MadeKeys | undefined => {
        if (isRead(layout)) return undefined;
        const literal = byLayout.get(layout);
        if (!literal)
            return layout.fields.map(({ name }) => ({ name, sure: true }));
        const keys = new Map<string, boolean>();
        for (const member of literal.members) {
            if (member.kind === "keyed") return undefined;
            if (!isCopy(member)) {
                const { name } = layout.fields[member.field]!;
                // The key keeps the place an earlier spread gave it, if any.
                if (keys.get(name) === false) return undefined;
                keys.set(name, true);
                continue;
            }
            const lists: string[][] = [];
            for (const source of new Set(
                spreadBranches(member.value).flatMap(holds),
            )) {
                // A document's own order.
                if (isJsonSite(source)) return undefined;
                if (!isLayout(source)) continue;
                if (making.has(source)) {
                    unmade.add(source);
                    continue;
                }
                const copied = madeKeys(source);
                if (!copied) return undefined;
                const names = copied.map((each) => each.name);
                lists.push(
                    [
                        ...names,
                        ...lacking(source).filter(
                            (name) => !names.includes(name),
                        ),
                    ].filter((name) => !leavesOut(member, name)),
                );
            }
            const { order, conflict } = keyOrder(lists);
            if (conflict || order.some((name) => keys.get(name) === false))
                return undefined;
            for (const name of order)
                if (!keys.has(name))
                    keys.set(name, spreadSurelySets(member.value, name));
        }
        return [...keys].map(([name, sure]) => ({ name, sure }));
    };
    const madeKeys = (layout: IrLayout): MadeKeys | undefined => {
        if (known.has(layout)) return known.get(layout);
        const found = partial.get(layout);
        if (found) {
            // What it left out is made since: the order of both is not told.
            if (![...found.unmade].every((each) => making.has(each)))
                return undefined;
            for (const each of found.unmade) unmade.add(each);
            return found.keys;
        }
        const enclosing = unmade;
        unmade = new Set();
        making.add(layout);
        const keys = make(layout);
        making.delete(layout);
        unmade.delete(layout);
        if (!keys || unmade.size === 0) known.set(layout, keys);
        else {
            partial.set(layout, { keys, unmade });
            for (const each of unmade) enclosing.add(each);
        }
        unmade = enclosing;
        if (making.size === 0) partial.clear();
        return keys;
    };
    return madeKeys;
}
