{
const held: { list: number[] | null; marks: Uint8Array | null; n: number } = { list: [1, 2, 3], marks: new Uint8Array(2), n: 1 };
function drop(): void { held.list = null; held.marks = null; }
console.log(held.list?.length, held.marks?.length); drop(); console.log(held.list?.length, held.marks?.length);
}
{
interface H { list?: number[] | undefined; n: number }
class Keeper { held: H = { list: [1, 2, 3], n: 1 }; drop(): void { this.held.list = undefined; } }
const k = new Keeper();
const see = (list: number[] | undefined) => list ? list.length : -1;
console.log(see(k.held.list)); k.drop(); console.log(see(k.held.list));
}
{
const pair: [number[] | null, number] = [[1, 2], 3];
function clear(): void { pair[0] = null; }
console.log(pair[0]?.length); clear(); console.log(pair[0]?.length ?? "none");
const lists: (number[] | null)[] = [[1], [2, 3]];
function wipe(at: number): void { lists[at] = null; }
console.log(lists.map((l) => l?.length ?? -1).join()); wipe(0); console.log(lists.map((l) => l?.length ?? -1).join());
const byName = new Map<string, number[] | undefined>([["a", [1]]]);
byName.set("b", undefined); console.log(byName.get("b")?.length ?? "no", byName.has("b"), byName.get("a")?.length);
const table: Record<string, Uint8Array | null> = { a: new Uint8Array(3) };
function reset(k: string): void { table[k] = null; }
console.log(table["a"]?.length); reset("a"); console.log(table["a"] === null);
}
{
interface H { list?: number[] | undefined; tag: string | null; marks: Uint8Array | null }
const make = (): H => ({ list: [1, 2], tag: "x", marks: new Uint8Array(2) });
const say = (h: H) => console.log(h.list?.length ?? "none", h.tag, h.marks === null, h.marks?.length ?? "none", JSON.stringify({ list: h.list, tag: h.tag }));
const a = { list: [1, 2], tag: "x", marks: new Uint8Array(2) } as H, none: { list?: number[] | undefined; marks: Uint8Array | null } = { marks: null };
({ list: a.list, marks: a.marks } = none); say(a);
const b: H = { list: [1], tag: "b", marks: new Uint8Array(1) }; Object.assign(b, { list: undefined, marks: null }); say(b);
const c: H = { list: [1], tag: "c", marks: new Uint8Array(1) }; delete c.list; say(c);
const d: H = { ...make(), list: undefined }; say(d);
const e: { list: number[] | null } = { list: [3] }; const [first = null] = [] as (number[] | null)[]; e.list = first; console.log(e.list === null);
class K { list: number[] | null = [1]; readonly inner = { seen: new Set<number>([1]) as Set<number> | null }; }
const k = new K(); k.inner.seen = null; console.log(k.list!.length, k.inner.seen === null); k.list = null; console.log(k.list === null);
}
{
const g: { list: number[] | undefined } = { list: [3] }; function no(): (number[] | undefined)[] { return []; } const [x] = no(); g.list = x; console.log(g.list === undefined); [g.list] = no(); console.log(g.list === undefined); [g.list = [4]] = no(); console.log(g.list!.length); 
}
export {};
