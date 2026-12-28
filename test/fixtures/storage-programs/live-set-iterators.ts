/** What a native set's `values`, `keys` and `entries` see of members added and deleted while they run. */
const set = new Set<number>([1, 2, 3]);
const seen: number[] = [];
for (const x of set.values()) { seen.push(x); if (x === 1) { set.delete(2); set.add(4); } }
for (const x of set.keys()) { seen.push(x); if (x === 4) set.add(5); }
console.log(seen.join());
const values = set.values();
const keys = set.keys();
const entries = set.entries();
set.add(9);
set.delete(1);
console.log([...values].join(), [...keys].join(), [...entries].map(([a, b]) => a + b).join());
const names = new Set<string>(["a", "b"]);
const it = names.values();
console.log(it.next().value, names.delete("b"), names.add("c").size, it.next().value, it.next().done);
interface Row { n: number }
const rows = new Set<Row>([{ n: 1 }]);
for (const row of rows.values()) { if (row.n < 4) rows.add({ n: row.n + 1 }); row.n *= 10; }
console.log([...rows].map((row) => row.n).join());
const cleared = new Set<number>([1, 2]);
for (const x of cleared.values()) { console.log(x); if (x === 1) { cleared.clear(); cleared.add(7); } }
export {};
