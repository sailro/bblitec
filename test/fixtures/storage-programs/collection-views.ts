// A read-only view standing for a Map: its getter, its methods and its iterator.
interface Slit { id: number; s: number; h: number }
function make(): { readonly slits: ReadonlyMap<string, readonly Slit[]>; add(key: string, slit: Slit): void } {
    const slits = new Map<string, Slit[]>();
    const slitEntries = function* (): IterableIterator<[string, readonly Slit[]]> {
        for (const [key, list] of slits) yield [key, Object.freeze([...list])];
    };
    const slitValues = function* (): IterableIterator<readonly Slit[]> {
        for (const list of slits.values()) yield Object.freeze([...list]);
    };
    const slitView = Object.freeze({
        get size() { return slits.size; },
        get(key: string) {
            const list = slits.get(key);
            return list ? Object.freeze([...list]) : undefined;
        },
        has(key: string) { return slits.has(key); },
        keys() { return slits.keys(); },
        values: slitValues,
        entries: slitEntries,
        forEach(callback: (value: readonly Slit[], key: string, map: ReadonlyMap<string, readonly Slit[]>) => void, thisArg?: unknown) {
            for (const [key, list] of slits) callback.call(thisArg, Object.freeze([...list]), key, slitView as unknown as ReadonlyMap<string, readonly Slit[]>);
        },
        [Symbol.iterator]: slitEntries,
    }) as unknown as ReadonlyMap<string, readonly Slit[]>;
    return { slits: slitView, add(key, slit) { const list = slits.get(key) ?? []; list.push(slit); slits.set(key, list); } };
}
const made = make();
const view = made.slits;
made.add("a", { id: 1, s: 2, h: 3 });
made.add("a", { id: 2, s: 5, h: 1 });
made.add("b", { id: 3, s: 7, h: 4 });
const at = (key: string, index: number): Slit | null => view.get(key)?.[index] ?? null;
console.log(at("a", 1)?.s, at("b", 0)?.h, at("c", 0));
let total = 0;
for (const [key, list] of view) for (const slit of list) total += slit.s * key.length;
view.forEach((list, key) => { total += list.length + key.length; });
console.log(view.get("a")?.length, [...view].map(([key]) => key).join());
console.log(total, view.size, view.has("a"), [...view.keys()].join(), [...view.values()].length);
export {};
