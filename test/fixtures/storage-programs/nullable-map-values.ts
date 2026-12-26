type Tint = [number, number, number];
interface Row {
    key: string;
    tint: Tint | null;
    other?: Tint;
}
const tints = new Map<string, Tint>();
const rows: Row[] = [
    { key: "a", tint: [1, 2, 3] },
    { key: "b", tint: null },
    { key: "c", tint: [4, 5, 6], other: [7, 8, 9] },
];
for (const row of rows) if (row.tint) tints.set(row.key, row.tint);
const put = (key: string, tint: Tint | null): void => {
    if (tint) tints.set(key, [tint[0], tint[1], tint[2]]);
    else tints.delete(key);
};
put("d", rows[0]!.tint);
put("a", null);
const read = (key: string): Tint | undefined => tints.get(key);
const kept = tints.get("c") ?? null;
const gone = tints.get("zz") ?? undefined;
const old = tints.get("d");
if (old) tints.set("e", old);
const swap = tints.get("e")!;
swap[0] = 11;
console.log(
    read("a") === undefined,
    read("c")?.[1],
    kept?.[0],
    gone === undefined,
    tints.size,
    tints.get("d")![0],
    [...tints].map(([k, t]) => k + t.join("-")).join(),
);
const nullable = new Map<string, Tint | null>();
nullable.set("x", null);
nullable.set("y", rows[2]!.other ?? null);
console.log(
    nullable.get("x") === null,
    nullable.get("w") === undefined,
    nullable.get("y")?.[2],
    nullable.get("x") ?? "none",
);

export {};
