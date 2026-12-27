type C = "produced" | "blessed";
interface Save {
    p?: number[];
    b?: number[];
}
const FIELD: Readonly<Record<C, keyof Save>> = { produced: "p", blessed: "b" };
const channels: Record<C, Set<number>> = {
    produced: new Set<number>(),
    blessed: new Set<number>(),
};
function save(): Save {
    const out: Save = {};
    for (const c of ["produced", "blessed"] as const) {
        const ids = [...channels[c]].sort((a, b) => a - b);
        if (ids.length > 0) out[FIELD[c]] = ids;
    }
    return out;
}
function restore(save: Save | undefined | null): void {
    for (const c of ["produced", "blessed"] as const) {
        const set = channels[c];
        set.clear();
        const rows = save?.[FIELD[c]];
        if (!Array.isArray(rows)) continue;
        for (const id of rows) if (Number.isSafeInteger(id)) set.add(id);
    }
}
restore({ p: [1, 2.5, 3], b: "nope" as never });
console.log(JSON.stringify(save()));
restore({ b: [4] });
console.log(JSON.stringify(save()));
restore(save());
restore(undefined);
console.log(channels.blessed.size);
