/** Values a program asserts present (`x!`), which nothing checks: an absent one goes on as undefined. */
interface Save { id: number; visits?: number; name?: string; tint?: number | null }
const saves = new Map<number, Save>([[1, { id: 1 }], [2, { id: 2, visits: 5, name: "b", tint: null }]]);
let calls = 0;
const store = { get: (id: number): Save | undefined => { calls++; return saves.get(id); } };
for (const id of [1, 2]) {
    if (store.get(id)!.visits! >= 4) console.log("many", id);
    console.log(store.get(id)!.visits! + 1, store.get(id)!.visits! < 4, -store.get(id)!.visits!, Math.max(0, store.get(id)!.visits!), `${store.get(id)!.visits!}`);
    console.log(store.get(id)!.visits! === 5, store.get(id)!.tint! * 2, store.get(id)!.visits! | 0, (store.get(id)!.visits! as number) > 1 ? "y" : "n");
}
console.log(calls);
const list = [1, 2], typed = new Float32Array([3, 4]), rows: { v?: number }[] = [{ v: 1 }, {}];
let sum = 0;
for (let i = 0; i < 3; i++) { sum = list[i]! * 2 + typed[i]!; console.log(sum, list[i]! > 1, rows[i % 2]!.v! > 0, Math.min(list[i]!, 1), `${list[i]!}`, !typed[i]!); }
const wide = rows[1]!.v! || 7, twice = rows[1]!.v! + rows[0]!.v!;
console.log(wide, twice, rows[1]!.v! !== 3, rows[1]!.v! !== rows[1]!.v!);
