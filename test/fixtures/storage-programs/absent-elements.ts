// An element read past the end of an array that holds several kinds is undefined where the read may be.
interface Side {
    side: number;
    a0: number;
    a1: number;
}

function equal(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++)
            if (!equal(a[i], b[i])) return false;
        return true;
    }
    if (typeof a === "object" && typeof b === "object" && a && b) {
        const one = a as Record<string, unknown>;
        const other = b as Record<string, unknown>;
        return Object.keys(one).every((key) => equal(one[key], other[key]));
    }
    return false;
}

function union(openings: readonly Side[]): Side[] {
    const out: Side[] = [];
    for (const each of openings) {
        const last = out[out.length - 1];
        if (last && last.side === each.side)
            last.a1 = Math.max(last.a1, each.a1);
        else out.push({ side: each.side, a0: each.a0, a1: each.a1 });
    }
    return out;
}

const sides = union([
    { side: 1, a0: 0, a1: 2 },
    { side: 1, a0: 1, a1: 3 },
    { side: 2, a0: 1, a1: 3 },
]);
console.log(
    sides.map(({ side, a1 }) => `${side}:${a1}`).join(" "),
    equal(sides, [
        { side: 1, a0: 0, a1: 3 },
        { side: 2, a0: 1, a1: 3 },
    ]),
    equal([1, 2], [1, 2]),
);
const lists: Side[][] = [sides];
const none: unknown = lists[3];
console.log(none === undefined, sides[7] === undefined, lists.length);
