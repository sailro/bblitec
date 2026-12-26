interface Rec {
    id: number;
    name: string;
    tags: string[];
}
interface Store {
    values(): Iterable<Rec>;
    keys(): IterableIterator<number>;
    entries(): IterableIterator<[number, Rec]>;
    add(r: Rec): void;
}
function store(): Store {
    const records = new Map<number, Rec>();
    return {
        values: () => records.values(),
        keys: () => records.keys(),
        entries: () => records.entries(),
        add(r) {
            records.set(r.id, r);
        },
    };
}
const s = store();
s.add({ id: 1, name: "a", tags: ["x"] });
s.add({ id: 2, name: "b", tags: [] });
let total = 0;
for (const r of s.values()) {
    r.id += 10;
    r.tags.push("n");
    total += r.id;
}
console.log(
    total,
    [...s.values()].map((r) => r.name + r.id + r.tags.join()).join(";"),
);
for (const k of s.keys()) console.log(k);
for (const [k, r] of s.entries()) console.log(k, r.name, r.tags.length);
const copy = new Map(s.entries());
console.log(copy.get(1)?.id, copy.size);
const list = Array.from(s.values(), (r) => r.id);
console.log(list.join());
const it = s.keys();
const one = it.next();
console.log(one.done, one.value);
function* gen(n: number): Generator<Rec> {
    for (let i = 0; i < n; i++)
        yield { id: i, name: "g" + i, tags: [String(i)] };
}
for (const g of gen(3)) {
    g.id++;
    console.log(g.id, g.name, g.tags[0]);
}
const set = new Set<Rec>(gen(2));
for (const g of set) console.log(g.name);
const names = new Set(["p", "q"]);
const iter = names.values();
console.log([...iter].join());
function first<T>(items: Iterable<T>): T | undefined {
    for (const x of items) return x;
    return undefined;
}
console.log(first(s.values())?.name, first([5, 6]), first(names));

export {};
