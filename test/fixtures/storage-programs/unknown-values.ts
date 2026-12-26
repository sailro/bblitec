interface P {
    id: number;
    tags: string[];
}
const bag: Record<string, unknown> = {};
const ps: P[] = [
    { id: 1, tags: ["a"] },
    { id: 2, tags: [] },
];
bag["ps"] = ps;
const cache = new WeakMap<object, unknown>();
const key = {};
cache.set(key, ps);
const got = bag["ps"] as P[];
const seen = cache.get(key) as P[];
const big = got.filter((p) => p.id > 1);
big[0]!.tags.push("z");
console.log(ps[1]!.tags.join(), big.length, big[0] === ps[1]);
const rows = seen.map((p) => ({ n: p.id * 2, p }));
rows.push({ n: 9, p: ps[0]! });
let t = 0;
for (const r of rows) {
    t += r.n;
    r.p.id++;
}
console.log(t, ps[0]!.id, ps[1]!.id);
const flat = seen.flatMap((p) => p.tags);
console.log(flat.join());
const some = seen.slice(0, 1).concat([{ id: 7, tags: [] }]);
console.log(some.map((p) => p.id).join());
const names = Object.values(bag).length,
    ents = Object.entries(bag)
        .map(([k]) => k)
        .join();
console.log(names, ents);
const doc = JSON.parse('{"l":[{"id":4,"tags":["q"]}]}') as { l: P[] };
const up = doc.l.map((p) => ({ ...p, id: p.id + 1 }));
up.push({ id: 0, tags: [] });
console.log(up.map((u) => u.id + u.tags.join()).join());
const el = Array.from(got, (p) => p.tags.length);
console.log(el.reduce((a, b) => a + b, 0));
const sorted = got.slice().sort((a, b) => b.id - a.id);
console.log(sorted[0]!.id, got[0]!.id);

export {};
