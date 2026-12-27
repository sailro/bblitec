interface Row {
    id?: number;
    x: number;
    name?: string;
    at?: { u: number };
}
const parsed = JSON.parse(
    '{"rows":[{"x":1,"id":7,"at":{"u":3}},{"x":2,"name":"b"}]}',
) as { rows: Row[] };
const items = parsed.rows.map((item) => ({ ...item, id: 1 }));
items[0]!.at!.u = 42;
console.log(parsed.rows[0]!.at!.u, items[0]!.at === parsed.rows[0]!.at);

export {};
