/** Objects whose own keys, their order or their values only a run tells. */
{
const row = { a: 1, b: 2 };
delete (row as Partial<typeof row>).a;
row.a = 3;
console.log(Object.keys(row).join(","), JSON.stringify(row));
}
{
const rows = [{ a: 1, b: 2 }, { b: 3, a: 4 }];
for (const row of rows) console.log(Object.values(row).join(","), Object.keys(row).join(","), JSON.stringify(row));
}
{
const pair = [{ "a\0b": 1, c: 1 }, { a: 1, b: 2, c: 3 }];
for (const row of pair) console.log(Object.keys(row).length, JSON.stringify(row));
}
{
let n = 0;
const o: { x?: number } = {};
Object.defineProperty(o, "x", { value: 1, enumerable: true, writable: ++n > 0 });
console.log(n, o.x);
}
{
type R = { x: number[] | null; y: number[] | null };
function copy(r: R): R {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(r)) out[k] = v === null ? [] : v;
    return out as R;
}
const c = copy({ x: null, y: [1] });
console.log(JSON.stringify(c));
}
{
class Source { get n(): number { return 1; } }
const held = new Source();
const source = { get n() { return 1; }, k: 2 };
const other = { m: 2 };
function make(a: number | undefined, b?: number) {
    const one = (a ?? b) ?? 4;
    const result = { ...source, ...other, q: (b ?? a) ?? 5 };
    const two = (b ?? a) ?? 3;
    return `${one} ${two} ${result.n} ${result.m} ${result.k} ${result.q} ${held.n}`;
}
console.log(make(1), make(undefined, 2), make(undefined));
}
