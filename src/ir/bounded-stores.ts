/**
 * The element stores whose index is at most the length of their array, where
 * nothing shortens it: a store at the length grows an array by its element,
 * and leaves no slot empty before it. An index is so
 * - counted by a loop to that length (`for (let i = 0; i < xs.length; i++)`),
 *   or to the one the array was made of (`new Array(n).fill(0)`),
 * - counted down from it, or
 * - the length itself, or one before it.
 */
import {
    unview,
    type IrExpression,
    type IrLocal,
    type IrProgram,
} from "./model.js";
import { constantIndex, filledWhole } from "./storage-types.js";
import { walker, walkFunction } from "./walk.js";

/** What a loop's test says each local is below, in its body. */
type Bounds = ReadonlyMap<IrLocal, readonly IrExpression[]>;

/** The comparisons `test` is true only with. */
function conjuncts(test: IrExpression): readonly IrExpression[] {
    const read = unview(test);
    return read.kind === "logical" && read.operator === "&&"
        ? [...conjuncts(read.left), ...conjuncts(read.right)]
        : [read];
}

/** Whether both are one local, which nothing reassigns. */
function sameLocal(left: IrExpression, right: IrExpression): boolean {
    const [a, b] = [unview(left), unview(right)];
    return (
        a.kind === "local" &&
        b.kind === "local" &&
        a.local === b.local &&
        !a.local.reassigned
    );
}

/** The indices of the stores (`IrPlace.index`) at most their array's length. */
export function boundedStores(program: IrProgram): ReadonlySet<IrExpression> {
    const declared = new Map<IrLocal, IrExpression>();
    const writes = new Map<IrLocal, IrExpression[]>();
    for (const fn of program.functions)
        walkFunction(
            fn,
            (value) => {
                if (value.kind !== "assign" && value.kind !== "update") return;
                const { target } = value;
                if (target.kind !== "local") return;
                const known = writes.get(target.local);
                if (known) known.push(value);
                else writes.set(target.local, [value]);
            },
            (statement) => {
                if (statement.kind === "declare" && statement.initializer)
                    declared.set(statement.local, statement.initializer);
            },
        );
    /** What a local nothing reassigns is declared as. */
    const constantOf = (value: IrExpression): IrExpression | undefined => {
        const read = unview(value);
        return read.kind === "local" && !read.local.reassigned
            ? declared.get(read.local)
            : undefined;
    };
    const isLength = (value: IrExpression, array: IrExpression): boolean => {
        const read = unview(value);
        if (read.kind === "property")
            return read.name === "length" && sameLocal(read.object, array);
        const constant = constantOf(read);
        if (constant && isLength(constant, array)) return true;
        const length = madeLength(array);
        return (
            length !== undefined &&
            (sameLocal(length, read) ||
                (constantIndex(length) !== undefined &&
                    constantIndex(length) === constantIndex(read)))
        );
    };
    /** `n` of an array declared as `new Array(n).fill(value)`. */
    const madeLength = (array: IrExpression): IrExpression | undefined => {
        const made = constantOf(array);
        const filled = made && unview(made);
        if (filled?.kind !== "call" || filled.callee.kind !== "intrinsic")
            return undefined;
        const { receiver } = filled.callee;
        const site = receiver && unview(receiver);
        return site?.kind === "new-intrinsic" &&
            site.name === "Array" &&
            site.arguments.length === 1 &&
            filledWhole(site.node)
            ? site.arguments[0]!.value
            : undefined;
    };
    /** Whether `local` only counts down from where it is declared. */
    const countsDown = (local: IrLocal): boolean =>
        (writes.get(local) ?? []).every(
            (write) => write.kind === "update" && write.operator === "--",
        );
    const within = (
        index: IrExpression,
        array: IrExpression,
        bounds: Bounds,
    ): boolean => {
        const read = unview(index);
        if (isLength(read, array)) return true;
        if (read.kind === "binary")
            return (
                read.operator === "-" &&
                constantIndex(read.right) !== undefined &&
                within(read.left, array, bounds)
            );
        if (read.kind !== "local") return false;
        if (bounds.get(read.local)?.some((bound) => isLength(bound, array)))
            return true;
        const from = declared.get(read.local);
        return (
            from !== undefined &&
            countsDown(read.local) &&
            within(from, array, new Map())
        );
    };
    /** The locals a loop's test bounds, which its update alone counts, past the bound by one at most. */
    const boundsOf = (
        test: IrExpression,
        update: IrExpression | undefined,
        outer: Bounds,
    ): Bounds => {
        const counted = new Set<IrExpression>();
        if (update)
            walker((value) => {
                if (value.kind === "update" && value.operator === "++")
                    counted.add(value);
            }).expression(update);
        const bounds = new Map(outer);
        for (const each of conjuncts(test)) {
            if (each.kind !== "binary" || each.operator !== "<") continue;
            const left = unview(each.left);
            if (
                left.kind === "local" &&
                (writes.get(left.local) ?? []).every((write) =>
                    counted.has(write),
                )
            )
                bounds.set(left.local, [
                    ...(bounds.get(left.local) ?? []),
                    each.right,
                ]);
        }
        return bounds;
    };
    const bounded = new Set<IrExpression>();
    const store =
        (bounds: Bounds) =>
        (value: IrExpression): void => {
            if (value.kind !== "assign" && value.kind !== "update") return;
            const { target } = value;
            if (
                target.kind === "element" &&
                !bounded.has(target.index) &&
                within(target.index, target.object, bounds)
            )
                bounded.add(target.index);
        };
    for (const fn of program.functions) {
        const loop =
            (outer: Bounds) =>
            (
                statement: Parameters<
                    NonNullable<Parameters<typeof walker>[1]>
                >[0],
            ): void => {
                if (
                    statement.kind !== "loop" ||
                    !statement.test ||
                    statement.testAfter
                )
                    return;
                const bounds = boundsOf(
                    statement.test,
                    statement.update,
                    outer,
                );
                if (bounds.size > outer.size)
                    walker(store(bounds), loop(bounds)).block(statement.body);
            };
        walkFunction(fn, store(new Map()), loop(new Map()));
    }
    return bounded;
}
