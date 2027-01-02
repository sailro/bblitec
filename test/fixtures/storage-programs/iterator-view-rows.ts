// The rows a view's own generator or container iterator gives, read and
// written by every form that iterates it, followed or not.
interface Row { id: string; tint?: [number, number, number] | null; label?: string; n?: number }
const lists = new Map<string, Row[]>();
lists.set("a", [{ id: "p", tint: [1, 2, 3] }, { id: "q", tint: null }]);
lists.set("bb", [{ id: "r" }]);
const show = (): void => console.log(JSON.stringify([...lists]));
const entries = function* (): IterableIterator<[string, readonly Row[]]> { for (const [key, list] of lists) yield [key, Object.freeze([...list])]; };
const values = function* (): IterableIterator<Row> { for (const list of lists.values()) yield* list; };
const view = Object.freeze({
    get size() { return lists.size; },
    get(key: string) { return lists.get(key); },
    has(key: string) { return lists.has(key); },
    entries,
    [Symbol.iterator]: entries,
}) as unknown as ReadonlyMap<string, readonly Row[]>;
const rows = { [Symbol.iterator]: values };
const firsts = { [Symbol.iterator]: () => lists.get("a")!.values() };
{
    let sum = 0;
    for (const [key, list] of view) for (const row of list) if (row.tint) sum += row.tint[0] + key.length;
    console.log(sum, view.size, view.has("a"), view.get("bb")!.length, view.get("z"));
}
for (const [key, list] of view) for (const row of list) row.label = key + row.id;
show();
for (const row of rows) { row.n = (row.n ?? 0) + 1; row.tint ??= [row.n, 0, 0]; row.tint[1] += 5; }
show();
{
    const [head, ...rest] = rows;
    head!.label = "head"; rest[0]!.tint = null; delete rest[1]!.label;
    const all = [...rows], from = Array.from(rows), set = new Set(rows), mapped = Array.from(rows, (row) => { row.n!++; return row.id; });
    console.log(all[0] === head, from[1] === rest[0], set.has(rest[1]!), mapped.join());
    const map = new Map(view);
    map.get("a")![1]!.label = "map";
    show();
}
{
    const made = Object.fromEntries(view as Iterable<[string, readonly Row[]]>);
    made["bb"]![0]!.label = "entries";
    const again = new Map<string, Row>([...rows].map((row): [string, Row] => [row.id, row]));
    again.get("r")!.n = -1;
    show();
}
for (const row of firsts) row.tint = [7, 8, 9];
show();
{
    const loose = firsts as unknown as Iterable<Record<string, unknown>>;
    for (const row of loose) row["label"] = "loose";
    const steps = rows[Symbol.iterator]();
    const step = steps.next();
    if (!step.done) step.value.label = "step";
    const held: unknown = rows;
    for (const row of held as Iterable<{ tint: unknown; extra?: number }>) { row.tint = "text"; row.extra = 2; }
    show();
}
{
    // A view chosen as it runs, and one whose generator delegates to another.
    const nested = { *[Symbol.iterator](): Generator<Row> { yield* rows; yield { id: "own", n: 5 }; } };
    for (const each of [rows, nested]) { let n = 0; for (const row of each) { n += row.n ?? 0; row.label = "chosen"; } console.log(n); }
    for (const row of lists.size > 1 ? nested : rows) row.id += "!";
    show();
    void Promise.all({ *[Symbol.iterator]() { for (const row of rows) yield Promise.resolve(row); } }).then((all) => { all[0]!.label = "all"; show(); });
}
