// A literal spreading rows held dynamically: parsed ones, literals and boxed ones.
interface Row {
    id?: number;
    x: number;
    name?: string;
    at?: { u: number };
    tags?: string[];
}
function renumber<T extends { id?: number }>(
    input: readonly T[],
    floor = 1,
): { items: (T & { id: number })[]; next: number } {
    let next = floor;
    const used = new Set<number>();
    const items = input.map((item) => {
        let id = item.id;
        if (!Number.isSafeInteger(id) || id! <= 0 || used.has(id!)) id = next++;
        used.add(id!);
        return { ...item, id: id! };
    });
    return { items, next };
}
function merge<T>(base: T, src: unknown): T {
    if (
        typeof base !== "object" ||
        base === null ||
        typeof src !== "object" ||
        src === null ||
        Array.isArray(src)
    )
        return src === undefined ? base : (src as T);
    const out: Record<string, unknown> = {
        ...(base as unknown as Record<string, unknown>),
    };
    for (const key of Object.keys(src))
        out[key] = merge(out[key], (src as Record<string, unknown>)[key]);
    return out as unknown as T;
}
const parsed = JSON.parse(
    '{"rows":[{"x":1,"id":7,"at":{"u":3}},{"x":2,"name":"b","tags":["p","q"]},{"id":7,"x":4}]}',
) as { rows: Row[] };
const own: Row[] = [{ x: 9 }, { id: 2, x: 8, name: "own", at: { u: 5 } }];
const merged: Row = merge<Row>(
    { x: 0, name: "base" },
    JSON.parse('{"x":6,"at":{"u":11}}'),
);
const all: Row[] = [...parsed.rows, ...own, merged];
const { items, next } = renumber(all);
console.log(next, JSON.stringify(items));
for (const item of items)
    console.log(
        Object.keys(item).join(),
        item.id,
        item.x + 1,
        item.name ?? "-",
        item.at?.u ?? -1,
        item.tags?.length ?? 0,
        "name" in item,
    );
items[0]!.at!.u = 42;
console.log(parsed.rows[0]!.at!.u, items[4]!.at === own[1]!.at);
const { at: _dropped, ...rest } = items[1]!;
console.log(
    JSON.stringify({ ...rest, x: 5 }),
    JSON.stringify({ x: 1, ...(rest as Partial<Row>) }),
);

export {};
