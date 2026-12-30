// A document's list the program also holds as an array of its type is edited in place through either name.
interface Row {
    id: number;
}
interface Doc {
    list: number[];
    names: string[];
    rows: Row[];
}
const read = (): [unknown, Doc] => {
    const raw: unknown = JSON.parse(
        '{"list":[1,2,4,3],"names":["a","b","c"],"rows":[{"id":1},{"id":2},{"id":3}]}',
    );
    return [raw, raw as Doc];
};
interface Loose {
    list: unknown[];
    names: unknown[];
    rows: unknown[];
}
const edits: [string, (list: unknown[]) => unknown][] = [
    ["copyWithin", (list) => list.copyWithin(0, 1)],
    ["copyWithin, backwards", (list) => list.copyWithin(1, 0)],
    ["copyWithin, a part", (list) => list.copyWithin(0, -1)],
    ["reverse", (list) => list.reverse()],
    ["fill", (list) => list.fill(list[0], 1)],
    ["sort", (list) => list.sort()],
    ["store", (list) => (list[0] = list[2])],
];
for (const [name, edit] of edits) {
    const [raw, doc] = read();
    const { list, names, rows } = doc;
    list[1] = 7;
    names[0] = "z";
    rows[0]!.id = 9;
    const loose = raw as Loose;
    console.log(name, edit(loose.list) === loose.list);
    edit(loose.names);
    if (name !== "sort") edit(loose.rows);
    console.log(list.join(), names.join(), rows.map((row) => row.id).join());
    console.log(JSON.stringify(raw));
    list.copyWithin(0, 2);
    names.reverse();
    rows.fill(rows[2]!, 0, 2);
    rows[1]!.id = 5;
    console.log(loose.list.join(), loose.names.join(), JSON.stringify(raw));
    console.log(loose.rows[0] === loose.rows[2], rows[0] === rows[1]);
}
export {};
