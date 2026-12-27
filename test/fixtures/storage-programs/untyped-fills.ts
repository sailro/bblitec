// Arrays `new Array(length)` makes without a type: what fills them, and the holes they keep.
type D = { name: string; v?: number | readonly number[] };
const id = (): D[] => [
    { name: "a", v: new Array(4).fill(0) },
    { name: "b", v: [1, 2, 3, 4] },
];
const holes = new Array(3);
holes[1] = 5;
console.log(holes[0] === undefined, holes[1], holes[2], holes.length);
const nulls = new Array(3).fill(null);
console.log(nulls[0] === null, nulls[1] === undefined);
nulls[2] = 7;
console.log(nulls.map((x) => (x === null ? "n" : String(x))).join());
const partial = new Array(4).fill(1, 1, 3);
console.log(partial[0] === undefined, partial[1], partial[3] === undefined);
const later = new Array(2);
later.fill(9);
console.log(later[0] + later[1]);
const strs = new Array(2).fill("x");
console.log(strs.join("-"));
for (const d of id())
    console.log(d.name, typeof d.v === "object" ? d.v[3] : d.v);
const lengthOnly = [...new Array(3)].map((_, i) => i * 2);
console.log(lengthOnly.join());
const wrapped = (new Array(2) as unknown[]).fill(3);
console.log(wrapped[0], wrapped.length);
const seen: string[] = [];
for (const x of new Array(2)) seen.push(String(x));
console.log(seen.join());
// Those whose place says what they hold.
interface P {
    x: number;
    y: number;
}
const count = [1, 2, 3].length;
const owners: (P | null)[] = new Array(count).fill(null);
owners[1] = { x: 1, y: 2 };
console.log(owners.map((o) => (o ? o.x + o.y : "none")).join());
const names: string[] = new Array(count);
for (let i = 0; i < count; i++) names[i] = "n" + i;
console.log(names.join());
const first: number[] = new Array(count).fill(0);
const alias: unknown = first;
first.push(7);
console.log(first.length, first === alias);
const cast = new Array(count).fill(0) as number[];
cast[2]! += 5;
console.log(cast.reduce((a, b) => a + b, 0));
let gait: (P | undefined)[] = new Array(count).fill(undefined);
gait[0] = owners[1] ?? undefined;
console.log(gait.filter((g) => g !== undefined).length);
gait = [];
const grid: number[][] = new Array(2);
grid[0] = [1];
grid[1] = [2, 3];
console.log(grid.map((g) => g.length).join());
const data = JSON.parse('{"list":[1,2]}') as { list: number[] };
let either: number[] = new Array(2).fill(1);
if (count > 2) either = data.list;
console.log(either.join());
