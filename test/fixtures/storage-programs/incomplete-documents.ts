interface Row { id: number; tags: string[]; by: Record<string, number>; n?: number }
const rows = (JSON.parse('[{"id":1,"tags":["a"],"by":{"x":1}},{"id":2},{"id":3,"tags":4,"by":7},{"id":4,"tags":null,"by":null}]') as Row[]);
const fix = (value: unknown): string => {
    const raw = value as Record<string, unknown>;
    return `${typeof raw.tags} ${Array.isArray(raw.tags)} ${typeof raw.by} ${raw.by === null} ${raw.tags === undefined}`;
};
for (const r of rows) console.log(r.id, fix(r));
for (const r of rows) if (!Array.isArray((r as unknown as { tags: unknown }).tags)) { r.tags = []; r.by = { y: r.id }; }
rows[1]!.tags.push("late");
for (const r of rows) console.log(r.id, fix(r), r.tags.length, Object.keys(r.by).join());
console.log(JSON.stringify(rows));
