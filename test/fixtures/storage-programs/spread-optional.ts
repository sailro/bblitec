interface Row {
    id?: number;
    x: number;
    name?: string;
    at?: { u: number };
}
function plain<T>(base: T): T {
    const out: Record<string, unknown> = {
        ...(base as unknown as Record<string, unknown>),
    };
    out["at"] = { u: 1 };
    return out as unknown as T;
}
const merged: Row = plain<Row>({ x: 0, name: "base" });
console.log(Object.keys(merged).join(), JSON.stringify(merged));
const copy = { ...merged, id: 3 };
console.log(Object.keys(copy).join(), JSON.stringify(copy));
const other: Row = { name: "z", x: 1 };
console.log(JSON.stringify({ ...other, id: 4 }));

export {};
