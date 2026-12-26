// The new array of a filter, a slice or a concat holds its elements as its
// own type says, each converted as it is taken from the array it copies.
interface Edge {
    id: number;
    next: Edge | null;
}
const edges = (count: number): (Edge | undefined)[] => {
    const out: (Edge | undefined)[] = [];
    for (let i = 0; i < count; i++)
        out.push(i % 3 === 1 ? undefined : { id: i, next: null });
    return out;
};
const ids = (list: readonly Edge[]): string => list.map((e) => e.id).join();

// A guard's filter holds what the guard says.
const sparse = edges(7);
const present: Edge[] = sparse.filter((e): e is Edge => e !== undefined);
present[0]!.id = 40;
console.log(ids(present), sparse[0]!.id, sparse.length);

// The callback sees the length the call starts with, the elements it
// replaces, and none it removes.
const visited: number[] = [];
const changing = edges(6);
const kept: Edge[] = changing.filter((e, index): e is Edge => {
    visited.push(index);
    if (index === 0) {
        changing[2] = { id: 20, next: null };
        changing.push({ id: 60, next: null });
    }
    if (index === 3) changing.length = 5;
    return e !== undefined;
});
console.log(ids(kept), visited.join(), changing.length);

// An element kept is the one the callback was given, not what it stored.
const swapped = edges(3);
const before: Edge[] = swapped.filter((e, index): e is Edge => {
    swapped[index] = undefined;
    return e !== undefined;
});
console.log(ids(before), swapped.every((e) => e === undefined));

// An optional list's filter.
const maybe = (list: (Edge | undefined)[] | undefined): Edge[] =>
    list?.filter((e): e is Edge => e !== undefined) ?? [];
console.log(ids(maybe(edges(4))), maybe(undefined).length);

// Copies of more kinds of elements than their source.
const numbers = [1, 2, 3, 4];
const mixed: (number | string)[] = numbers.slice(-3, -1);
mixed.push("end");
console.log(mixed.join(), numbers.length);
const joined: (Edge | null)[] = present.concat(edges(1) as Edge[]);
joined.push(null);
console.log(joined.map((e) => e?.id ?? "none").join(), present.length);
const wide: (Edge | null)[] = present.slice(1);
wide.push(null);
wide[0]!.id = 50;
console.log(wide.map((e) => e?.id ?? "none").join(), present[1]!.id);
const none: (Edge | null)[] = present.slice(2, 1);
none.push(null);
console.log(none.length, present.slice(9).length);

export {};
