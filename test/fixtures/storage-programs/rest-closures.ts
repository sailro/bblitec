interface Point { x: number; z: number }
const finite = (...values: readonly number[]): boolean => values.every(Number.isFinite);
const total = (label: string, ...points: Point[]): string => { let x = 0; for (const p of points) { x += p.x; p.z++; } return `${label}${x}/${points.length}`; };
function outer(limit: number): void {
    const clear = (...spans: readonly { from: number; to: number }[]): boolean => spans.every((s) => s.to - s.from < limit);
    console.log(clear({ from: 0, to: 1 }, { from: 2, to: 9 }), clear(), clear({ from: 1, to: 2 }));
}
console.log(finite(1, 2, 3), finite(1, NaN), finite());
const a: Point = { x: 1, z: 1 }, b: Point = { x: 2, z: 2 };
console.log(total("t", a, b), total("n"), a.z, b.z);
outer(4);
// Spread into the list, with others beside.
const list = [4, 5, Infinity];
console.log(finite(...list), finite(1, ...list.slice(0, 2)), total("s", ...[a, b], a), a.z);
// Two closures of one type, one with a list.
const either = Math.random() > 2 ? finite : (first?: number): boolean => first === 7;
console.log(either(7, 8), either(8));
// Given as a callback, and wrapped.
function timed<Args extends unknown[], R>(label: string, work: (...args: Args) => R): (...args: Args) => R { return (...args: Args): R => { console.log("start", label, args.length); return work(...args); }; }
const place = timed("place", (x: number, z: number, kind?: string) => `${x},${z},${kind ?? "-"}`);
console.log(place(1, 2), place(3, 4, "oak"));
const single = timed("one", (p: Point) => p.x * 2);
console.log(single(b));
console.log([1, 2].map((v) => finite(v, v / 0)).join());
const hooks: { log?: (...parts: string[]) => void } = {};
hooks.log?.("never"); hooks.log = (...parts) => console.log(parts.join("+")); hooks.log("a", "b"); hooks.log();
