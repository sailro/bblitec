// Lists of primitives given defaults (`x ?? y`, `x || y`, `x!`): only what may stay absent holds it.
interface Opts {
    gain?: number;
    offset?: readonly [number, number];
    label?: string;
    at?: { x: number };
}
interface Uniform {
    name: string;
    value?: number | readonly number[];
}
const decls = (opts: Opts): Uniform[] => [
    {
        name: "surface",
        value: [
            opts.gain ?? 1,
            opts.offset?.[0] ?? 0,
            opts.offset?.[1] ?? 0,
            0,
        ],
    },
    { name: "one", value: opts.gain ?? 2 },
    { name: "at", value: opts.at ? [opts.at.x, opts.gain || 7] : [0, 0] },
];
for (const d of [
    ...decls({}),
    ...decls({ gain: 0, offset: [3, 4], at: { x: 5 } }),
])
    console.log(d.name, typeof d.value === "object" ? d.value.join() : d.value);
const run = [1, 2, 3, 4];
const merged: number[] = [];
for (let i = 0; i < run.length; i += 2) merged.push(run[i]!, run[i + 1]!);
merged.push(...run.slice(2));
console.log(
    merged.join(),
    merged.reduce((a, b) => a + b, 0),
);
const texts = (opts: Opts): string[] => [
    opts.label ?? "none",
    opts.label || "empty",
];
console.log(
    texts({}).join(),
    texts({ label: "" }).join(),
    texts({ label: "a" }).join(),
);
const kept = (opts: Opts): (number | undefined)[] => [
    opts.gain,
    opts.gain ?? undefined,
];
console.log(
    kept({})
        .map((v) => String(v))
        .join(),
    kept({ gain: 3 })
        .map((v) => String(v))
        .join(),
);
const both = (n: number | null | undefined): (number | null)[] => [
    n ?? null,
    n && n + 1 ? n : 0,
];
console.log(both(null).join("|"), both(undefined).join("|"), both(4).join("|"));
const first: (Opts | null)[] = [
    run.length > 9 ? { gain: 1 } : null,
    { gain: 2 },
];
const present = [first[0] ?? { gain: 8 }, first[1]!];
console.log(present.map((o) => o.gain).join());
