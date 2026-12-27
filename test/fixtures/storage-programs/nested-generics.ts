interface H {
    id: number;
    w: number[];
}
interface A {
    id: number;
    n: string;
}
function outer<T extends { id: number }>(
    items: T[],
    k: number,
): { rows: T[]; ids: number[] } {
    const shift = <U extends { id: number }>(row: U): U => ({
        ...row,
        id: row.id + k * items.length,
    });
    const twice = <U>(row: U, f: (x: U) => U): U => f(f(row));
    const rows = items.map(shift).map((row) => twice(row, shift));
    const ids = [{ id: 1, z: 2 }].map(shift).map((x) => x.id);
    return { rows, ids };
}
const h: H[] = [{ id: 1, w: [1, 2] }],
    a: A[] = [
        { id: 5, n: "x" },
        { id: 6, n: "y" },
    ];
console.log(
    JSON.stringify(outer(h, 2)),
    JSON.stringify(outer(a, 3)),
    outer(h, 5).rows[0]!.w.length,
    outer(a, 1).rows[1]!.n,
);
function nest<T>(v: T, d: number): unknown {
    return d === 0 ? v : nest([v], d - 1);
}
console.log(JSON.stringify(nest(3, 4)), JSON.stringify(nest("a", 2)));

export {};
