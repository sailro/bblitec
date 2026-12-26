interface House {
    id: number;
    rooms: { w: number }[];
}
interface Animal {
    id: number;
    name: string;
    kin: number[];
}
function byId<T extends { id: number }>(
    items: readonly T[],
    id: number,
): T | undefined {
    for (const item of items) if (item.id === id) return item;
    return undefined;
}
function renumber<T extends { id: number }>(
    items: readonly T[],
    first: number,
): T[] {
    let next = first;
    return items.map((item): T => ({ ...item, id: next++ }));
}
const last = <T>(items: readonly T[]): T | undefined => items[items.length - 1];
function group<T, K extends string>(
    items: readonly T[],
    key: (item: T) => K,
): Map<K, T[]> {
    const out = new Map<K, T[]>();
    const slot = <V>(map: Map<K, V[]>, at: K): V[] => {
        let list = map.get(at);
        if (!list) {
            list = [];
            map.set(at, list);
        }
        return list;
    };
    for (const item of items) slot(out, key(item)).push(item);
    return out;
}
function depth<T>(value: T, left: number, seen: T[] = []): T[] {
    seen.push(value);
    return left === 0 ? seen : depth(value, left - 1, seen);
}
const houses: House[] = [
    { id: 4, rooms: [{ w: 2 }, { w: 3 }] },
    { id: 7, rooms: [] },
];
const animals: Animal[] = [
    { id: 4, name: "Miu", kin: [1, 2] },
    { id: 9, name: "Rex", kin: [] },
];
const h2 = renumber(houses, 10),
    a2 = renumber(animals, 20);
h2[0]!.rooms.push({ w: 9 });
a2[1]!.kin.push(5);
console.log(
    byId(h2, 11)?.rooms.length,
    byId(a2, 21)?.name,
    byId(a2, 3) === undefined,
    last(h2)!.rooms.length,
    last(a2)!.kin[0],
    last([3, 4]),
    last(["x"]),
);
let sum = 0;
for (const [key, list] of group(animals, (a) => (a.id > 5 ? "big" : "small")))
    for (const a of list) sum += a.kin.length * 10 + key.length;
for (const [key, list] of group(houses, (h) =>
    h.rooms.length ? "full" : "empty",
))
    for (const h of list) sum += h.rooms.length * 100 + key.length;
console.log(
    sum,
    depth(houses[0]!, 2).length,
    depth(5, 3).reduce((a, b) => a + b, 0),
    depth("ab", 1).join(),
);
const pickers = [byId];
console.log(pickers.length, JSON.stringify(h2), JSON.stringify(a2));

export {};
