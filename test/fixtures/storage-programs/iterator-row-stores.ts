// A row an object literal's iterator gives takes a field its literal leaves
// out, whatever stores it, and is the row the program holds elsewhere.
{
    interface Row { id: string; label?: string; n?: number }
    const source = {
        rows: [{ id: "p" }, { id: "q" }] as Row[],
        *[Symbol.iterator](): Generator<Row> { yield* this.rows; },
    };
    for (const row of source) { row.label = "L" + row.id; row.n = row.id.length; }
    console.log(JSON.stringify(source.rows));
}
{
    interface Row { id: string; label?: string }
    const rows: Iterable<Row> = {
        [Symbol.iterator]() {
            let at = 0;
            const held: Row[] = [{ id: "p" }, { id: "q" }];
            return { next: () => (at < held.length ? { value: held[at++]!, done: false } : { value: undefined, done: true }) };
        },
    };
    for (const row of rows) { row.label = "L" + row.id; console.log(JSON.stringify(row), "label" in row); }
    const [first] = rows;
    first!.label = "f";
    console.log(JSON.stringify(first));
}
{
    interface Row { id: string; label?: string; n?: number; child?: Row | undefined; tags?: string[] }
    const rows: Row[] = [{ id: "g" }, { id: "h" }];
    const each: Iterable<Row> = { [Symbol.iterator]: () => rows[Symbol.iterator]() };
    const show = (): void => console.log(JSON.stringify(rows), "n" in rows[0]!, Object.keys(rows[1]!).join());
    for (const row of each) { row.label ??= "n"; row.n = (row.n ?? 1) + 1; }
    show();
    for (const row of each) { delete row.label; [row.label, row.n] = ["t", 3]; row.n!++; }
    show();
    for (const row of each) { row.child = { id: row.id + "c" }; row.tags = [row.id]; row.tags.push("z"); }
    show();
    for (const row of each) { row.child!.label = "deep"; row.child = undefined; }
    show();
}
{
    interface Row { id: string; label?: string }
    const rows: Row[] = [{ id: "a" }];
    const each: Iterable<Row> = { [Symbol.iterator]: () => rows.values() };
    for (const row of each) (row as unknown as { extra: number }).extra = 1;
    console.log(JSON.stringify(rows));
}
{
    interface Row { id: string; label?: string }
    const rows: Row[] = [{ id: "a" }];
    const each: Iterable<Row> = { [Symbol.iterator]: () => rows.values() };
    for (const row of each) Object.assign(row, { label: "assigned" });
    console.log(JSON.stringify(rows), rows[0]!.label);
}
{
    interface Row { id: string; label?: string }
    const rows: Row[] = [{ id: "a" }];
    const each: Iterable<Row> = { [Symbol.iterator]: () => rows.values() };
    const key = ["la", "bel"].join("") as "label" | "id";
    for (const row of each) row[key] = "keyed";
    console.log(JSON.stringify(rows), rows[0]!.label);
}
{
    interface Row { id: string; label?: string | undefined }
    const rows: Row[] = [{ id: "a" }, { id: "b" }];
    const each = { [Symbol.iterator]: () => rows.values() };
    for (const row of each) row.label = row.id;
    const copies = [...each].map((row) => ({ ...row }));
    for (const row of new Set(each)) row.label += "s";
    const [head, ...rest] = each;
    head!.label = "head";
    rest[0]!.label = undefined;
    console.log(JSON.stringify(rows), JSON.stringify(copies), Object.keys(rows[1]!).join());
    for (const row of Array.from(each)) row.label = "from";
    const mapped = Array.from(each, (row) => { row.label += row.id; return row; });
    const like = Array.from({ length: 2, 0: rows[1]!, 1: rows[0]! });
    like[0]!.label = "like";
    console.log(JSON.stringify(rows), mapped[1] === rows[1], like[0] === rows[1]);
    console.log(new AggregateError({ *[Symbol.iterator]() { yield 1; yield 2; } }, "m").errors.length);
}
