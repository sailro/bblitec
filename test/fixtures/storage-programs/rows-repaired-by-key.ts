interface Door {
    id: number;
    tint?: number;
}
interface Lamp {
    id: number;
    lit: boolean;
    at?: { x: number };
}
interface Save {
    doors: Door[];
    lamps: Lamp[];
    n: number;
}
function restore(source: object, row: object): void {
    const fields = source as Record<string, unknown>;
    for (const key of Object.keys(fields))
        if (!Object.hasOwn(row, key)) delete fields[key];
    Object.assign(source, row);
}
const rows = (save: Save, key: string): Record<string, unknown>[] =>
    (save as unknown as Record<string, unknown>)[key] as Record<
        string,
        unknown
    >[];
function drop(save: Save, key: string, id: number): number {
    const list = rows(save, key);
    const kept: unknown[] = [];
    for (const row of list) if (row.id !== id) kept.push(row);
    if (kept.length < list.length)
        (save as unknown as Record<string, unknown>)[key] = kept;
    return list.length - kept.length;
}
function count(value: unknown): number {
    if (Array.isArray(value))
        return value.reduce((n: number, each) => n + count(each), 0);
    if (value === null || typeof value !== "object") return 1;
    let n = 0;
    for (const each of Object.values(value)) n += count(each);
    return n;
}
const save: Save = {
    doors: [{ id: 1, tint: 4 }, { id: 2 }],
    lamps: [
        { id: 1, lit: true, at: { x: 3 } },
        { id: 5, lit: false },
    ],
    n: 3,
};
const door = save.doors[0]!,
    was = { ...door };
door.id = 9;
delete door.tint;
restore(door, was);
const lamp = save.lamps[1]!,
    dark = { ...lamp };
lamp.at = { x: 8 };
lamp.lit = true;
restore(lamp, dark);
console.log(
    JSON.stringify(save),
    count(save),
    count(door),
    count([lamp, 3]),
    "at" in lamp,
);
console.log(
    drop(save, "doors", 2),
    drop(save, "lamps", 1),
    drop(save, "lamps", 77),
    save.doors.length,
    save.lamps[0]!.lit,
    JSON.stringify(save),
);
for (const key of ["doors", "lamps"])
    console.log(key, drop(save, key, 1), rows(save, key).length);

export {};
