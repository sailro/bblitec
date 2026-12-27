interface D {
    t: number;
    k?: string;
}
function eq(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) return true;
    if (
        typeof a !== "object" ||
        typeof b !== "object" ||
        a === null ||
        b === null
    )
        return false;
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return false;
        for (let i = 0; i < a.length; i++) if (!eq(a[i], b[i])) return false;
        return true;
    }
    const x = a as Record<string, unknown>,
        y = b as Record<string, unknown>;
    for (const k of Object.keys(b)) if (!eq(x[k], y[k])) return false;
    return true;
}
const doors: D[] = [{ t: 3 }, { t: 4, k: "a" }, { t: 5 }];
const some = [doors[1], doors[2]];
const copy = [...some];
const [removed] = copy.splice(0, 1);
const rest = copy.slice(0, 1),
    kept = some.filter((d) => d !== undefined && d.t > 4),
    known = some.filter((d): d is D => d !== undefined);
console.log(
    removed?.t,
    rest[0]?.t,
    kept[0]?.t,
    known[0]!.t,
    copy.length,
    eq(some, [doors[1], doors[9]]),
    eq(copy, rest),
);
