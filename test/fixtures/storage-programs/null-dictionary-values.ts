{
const table: Record<string, Uint8Array | null | undefined> = { a: new Uint8Array(3), b: null }; const k = "ab"; for (const c of k) { const v = table[c]; console.log(v === null, v === undefined, v ? v.length : -1); } 
}
{
const table: Record<string, number[] | null | undefined> = { a: [1], b: null }; for (const c of "abz") { const v = table[c]; console.log(v === null, v === undefined, v ? v.length : -1); } 
}
{
class Box { constructor(readonly n: number) {} }
const boxes: Record<string, Box | null | undefined> = { a: new Box(1), b: null };
for (const c of "abz") { const v = boxes[c]; console.log(v === null, v === undefined, v ? v.n : -1); }
const nums: Record<string, number | null | undefined> = { a: 1, b: null };
for (const c of "abz") { const v = nums[c]; console.log(v === null, v === undefined, v); }
const objs: Record<string, { n: number } | null | undefined> = { a: { n: 1 }, b: null };
for (const c of "abz") { const v = objs[c]; console.log(v === null, v === undefined, v?.n ?? "none"); }
const maps: Record<string, Map<string, number> | null | undefined> = { a: new Map([["x", 1]]), b: null };
for (const c of "abz") { const v = maps[c]; console.log(v === null, v === undefined, v?.get("x") ?? "none"); }
console.log(JSON.stringify(objs), Object.values(maps).filter((m) => m === null).length, Object.entries(objs).map(([k, v]) => k + String(v === null)).join());
}
{
    const lists: Record<string, number[] | null> = { a: [1, 2], b: null };
    lists.a = null;
    lists.c = [3];
    for (const key of "abc") {
        const list = lists[key]!;
        console.log(list === null, list?.length ?? "none");
    }
}
export {};
