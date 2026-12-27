interface Fern {
    x: number;
    z: number;
    s?: number;
}
interface Vill {
    x: number;
    z: number;
    id: number;
    nm?: string;
}
interface Save {
    ferns?: Fern[];
    vills?: Vill[];
    n: number;
    tags?: string[];
    pos?: { x: number; z: number };
}
const rows = (save: Save, key: string): Record<string, unknown>[] | null => {
    const value = (save as unknown as Record<string, unknown>)[key];
    return Array.isArray(value) ? (value as Record<string, unknown>[]) : null;
};
function drop(
    save: Save,
    key: string,
    reject: (row: unknown) => boolean,
): number {
    const list = rows(save, key);
    if (!list) return 0;
    const kept: unknown[] = [];
    for (const row of list) if (!reject(row)) kept.push(row);
    const gone = list.length - kept.length;
    if (gone > 0) (save as unknown as Record<string, unknown>)[key] = kept;
    return gone;
}
const full = { x: 1, z: 2, s: 3, extra: "e" };
const ferns: Fern[] = [full, { x: 5, z: 6 }];
const save: Save = {
    ferns,
    vills: [
        { x: 0, z: 0, id: 1, nm: "a" },
        { x: 9, z: 9, id: 2 },
    ],
    n: 3,
    tags: ["a", "b"],
    pos: full,
};
const at = (row: unknown): number => (row as { x: number }).x;
console.log(
    drop(save, "ferns", (r) => at(r) === 5),
    drop(save, "vills", (r) => at(r) === 9),
    drop(save, "tags", (r) => r === "a"),
    drop(save, "none", () => true),
);
console.log(
    save.ferns![0]!.s,
    save.vills![0]!.nm,
    save.tags!.join(),
    save.ferns![0] === full,
    JSON.stringify(save),
);
for (const key of ["ferns", "vills"])
    for (const row of rows(save, key) ?? []) {
        row.x = 7;
        delete row.nm;
    }
console.log(JSON.stringify(save), full.x);
(save as unknown as Record<string, unknown>)["po" + "s"] = { x: 4, z: 4 };
console.log(save.pos!.x);

export {};
