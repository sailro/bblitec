/** A `flatMap` callback gives a list, a value alone, or either: what it gives alone is held as in a list of one. */
interface HostId {
    kind: "house" | "tower";
    id: number;
}
interface Geometry {
    host: { kind: "tower"; id: number };
    radius: number;
    roof?: { baseY: number };
}
interface Tower {
    id?: number;
    radius: number;
}

const towers: Tower[] = [
    { id: 3, radius: 2 },
    { radius: 9 },
    { id: 5, radius: 1.5 },
    { id: 7, radius: 4 },
];
const geometryOf = (id: number): Geometry | null => {
    const tower = towers.find((each) => each.id === id);
    if (!tower || id === 7) return null;
    return {
        host: { kind: "tower", id },
        radius: tower.radius,
        ...(id === 5 ? { roof: { baseY: 3 } } : {}),
    };
};
const resolver = (options: {
    towers: () => readonly Geometry[];
    resolve: (host: HostId) => { slot: number } | null;
}) => ({
    surfaces(): string[] {
        const found: string[] = [];
        for (const tower of options.towers()) {
            const handle = options.resolve(tower.host);
            if (handle)
                found.push(
                    `${tower.host.kind}${handle.slot}:${tower.radius}:${tower.roof?.baseY ?? "flat"}`,
                );
        }
        return found;
    },
});
const slots = new Map<number, { slot: number }>([
    [3, { slot: 30 }],
    [5, { slot: 50 }],
]);
const surfaces = resolver({
    towers: () =>
        towers.flatMap((tower) =>
            tower.id === undefined ? [] : (geometryOf(tower.id) ?? []),
        ),
    resolve: (host) => slots.get(host.id) ?? null,
});
console.log(surfaces.surfaces().join(" "));

// Statements that return a list, a value, or nothing of a kind.
const walked = towers.flatMap((tower, index) => {
    if (tower.id === undefined) return [];
    if (index > 2) return [tower, { id: 8, radius: 0 }];
    return tower;
});
console.log(walked.map(({ id, radius }) => `${id}/${radius}`).join(" "));

// Values alone, as `map` gives them, and a stored absence.
console.log(towers.flatMap((tower) => tower.radius).join(" "));
const ids = towers.flatMap((tower) => (tower.radius > 3 ? null : [tower.id]));
console.log(ids.length, ids.map((id) => String(id)).join(" "));
let calls = 0;
const once = (id: number): string | undefined => {
    calls++;
    return id > 3 ? `t${id}` : undefined;
};
console.log(
    towers.flatMap((tower) => once(tower.id ?? 0) ?? []).join(" "),
    calls,
);

// Lists of the mapper's elements, put where the elements may be absent.
const splitRun = (run: readonly number[]): (readonly number[])[] =>
    run.length < 3 ? [run] : [run.slice(0, 2), run.slice(2)];
const closureOf = (
    runs: readonly (readonly number[])[],
): { runs: readonly (readonly number[] | null)[] } => ({
    runs: runs.flatMap((run) => splitRun(run)),
});
const closed = closureOf([[1, 2, 3], [4]]);
const slotted: { runs: readonly (readonly number[] | null)[] } = {
    runs: [null, [9]],
};
for (const { runs } of [closed, slotted])
    console.log(
        runs.map((run) => (run === null ? "-" : run.join("+"))).join(" "),
    );
