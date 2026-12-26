interface Row { id?: string; n: number | null }
const rows: Row[] = [{ id: "m", n: 3 }, { n: null }, { id: "b", n: 20 }, { id: "z", n: 1 }];
const ids = rows.filter((r) => r.n !== 1).map((r) => r.id);
console.log(ids.sort().join(","), ids.length, ids[2] === undefined);
const nums = rows.map((r) => r.n);
console.log(nums.sort().join(","), nums.length);
const names: (string | null)[] = rows.map((r) => r.id ?? null);
console.log(JSON.stringify(names.sort()), JSON.stringify([...names].sort((a, b) => (a ?? "") < (b ?? "") ? -1 : 1)));
export {};
