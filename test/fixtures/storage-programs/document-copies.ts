// Rows of a parsed document a generic function copies: each keeps the fields the row's own type names.
interface Row {
    id: number;
    tower: number;
    angle: number;
}
type Numbered<T> = Omit<T, "id"> & { readonly id: number };
function renumber<T extends { readonly id?: unknown }>(
    rows: readonly T[],
): Numbered<T>[] {
    const numbered = rows.map(({ id, ...row }, at) => ({
        ...row,
        id: id === undefined ? 0 : at + 10,
    }));
    return numbered as unknown as Numbered<T>[];
}
function withoutId<T extends { id?: unknown }>(rows: readonly T[]): object[] {
    return rows.map((each) => {
        const { id, ...row } = each;
        return id === undefined ? each : row;
    });
}
const saved = '[{"id":3,"tower":1,"angle":2},{"tower":4,"angle":5}]';
const loaded = renumber(JSON.parse(saved) as Row[]);
const live = renumber([{ id: 1, tower: 6, angle: 7 }]);
console.log(JSON.stringify(loaded), loaded[1]!.tower + loaded[0]!.angle);
console.log(JSON.stringify(live), live[0]!.tower);
console.log(JSON.stringify(withoutId(JSON.parse(saved) as Row[])));
