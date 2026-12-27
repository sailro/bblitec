type Rgb = [number, number, number];
interface Roof { side: number; u: number }
interface Win { x: number; s?: number; tint?: Rgb; glass?: Rgb; roof?: Roof }
interface Save { v: number; windows?: Win[] }
const PALETTE: readonly Rgb[] = [[1, 0.5, 0.25], [0.2, 0.3, 0.4]];
const tintOf = (i: number): Rgb => {
    const c = PALETTE[i % PALETTE.length]!;
    return [c[0], c[1], c[2]];
};
const migrate = (d: Save): Win[] =>
    (d.windows ?? []).flatMap((w) => {
        const n = { ...w };
        const s = Math.max(0.5, w.s ?? 1);
        if (Math.abs(s - 1) <= 1e-9) delete n.s;
        else n.s = s;
        if (n.x < 0) return [];
        return [{ ...n, x: n.x + 1 }];
    });
function copyRow<T extends object>(row: T): T {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
        out[key] = Array.isArray(value) ? [...value] : value !== null && typeof value === "object" ? { ...value } : value;
    }
    return out as T;
}
const text = JSON.stringify({ v: 1, windows: [
    { x: 1, s: 2, tint: [0.1, 0.2, 0.3], roof: { side: 1, u: 0.5 } },
    { x: -1 },
    { x: 3, s: 1, glass: [0.9, 0.8, 0.7] },
] });
const rows = migrate(JSON.parse(text) as Save);
rows.push({ x: 9, tint: tintOf(0), glass: tintOf(1), roof: { side: 2, u: 1 } });
const live: Win = { ...rows[0]! };
live.tint = tintOf(1);
rows.push(live);
const copy = copyRow(rows[0]!);
copy.x += 100;
copy.tint![0] = 5;
rows.push(copy);
rows.push({ ...copyRow(rows[1]!), x: 77 });
const roof = copyRow<Roof>({ side: 3, u: 2 });
roof.u = 7;
rows[1]!.roof = roof;
let sum = 0;
for (const r of rows) {
    const [a, b, c] = r.tint ?? [1, 1, 1];
    sum += a * 1 + b * 10 + c * 100;
    if (r.glass) sum += r.glass[0];
    if (r.roof) sum += r.roof.side * r.roof.u;
    console.log(r.x, r.s, r.tint?.length, Array.isArray(r.glass), r.roof?.side);
}
console.log(sum.toFixed(4), JSON.stringify(rows));
