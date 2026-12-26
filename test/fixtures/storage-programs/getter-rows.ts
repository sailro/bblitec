class Node2 {
    constructor(
        readonly id: number,
        public next: Node2 | null,
    ) {}
    get twice(): number {
        return this.id * 2;
    }
    sum(): number {
        return this.id + (this.next?.sum() ?? 0);
    }
}
type Item = { kind: "a"; v: number } | { kind: "b"; w: string; v: number };
const rows: unknown[] = [];
const items: Item[] = [
    { kind: "a", v: 1 },
    { kind: "b", w: "x", v: 2 },
];
const nodes: unknown[] = [];
nodes.push(new Node2(4, new Node2(5, null)));
rows.push(items[0], items[1], JSON.parse('{"kind":"a","v":8}'));
const lists: (Float32Array | number[])[] = [
    new Float32Array([1, 2.5]),
    [3, 4, 5],
];
const any: unknown[] = [...lists];
const at = (list: ArrayLike<number>, i: number): number => list[i] ?? -1;
for (const list of any)
    console.log(
        at(list as ArrayLike<number>, 1),
        at(list as ArrayLike<number>, 2),
        (list as ArrayLike<number>).length,
    );
for (const row of rows) {
    const item = row as Item;
    console.log(item.v, item.kind);
    if (item.kind === "b") console.log(item.w.toUpperCase());
}
const n = nodes[0] as Node2;
console.log(n.twice, n.id, n.next!.id, n.next!.next, n.sum());
try {
    console.log((rows[9] as Item).v);
} catch (e) {
    console.log(e instanceof TypeError);
}
export {};

export {};
