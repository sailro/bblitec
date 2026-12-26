const bridge = (): { ask(): Promise<boolean> } | null =>
    (globalThis as { nope?: { ask(): Promise<boolean> } }).nope ?? null;
const enabled = async (): Promise<boolean> => {
    const b = bridge();
    if (!b) return false;
    try {
        return await b.ask();
    } catch {
        return false;
    }
};
const measured = <T>(work: () => T): T => {
    const rows: number[] | undefined = undefined as number[] | undefined;
    if (!rows) return work();
    const at = 1;
    try {
        return work();
    } finally {
        rows.push(at);
    }
};
void enabled().then((v) => console.log("enabled", v));
console.log(measured(() => 5));
interface Cap {
    depth?: number;
    height?: number;
    variants?: string[];
    tint?: number[];
}
const build = (cap: Cap): number =>
    (cap.depth ?? 1) + (cap.variants?.length ?? 0);
const run: { capstone?: Cap } = { capstone: { depth: 2, tint: [1] } };
if (run.capstone)
    console.log(
        build({ ...run.capstone, variants: run.capstone.variants ?? ["a"] }),
    );
const rows = (
    items: { id: number }[],
    current: number | (() => number),
    refresh?: (() => void)[],
): number => {
    const hidden: number[] = [];
    const sync = (): void => {
        for (const each of items) if (each.id > 1) hidden.push(each.id);
    };
    sync();
    if (typeof current === "function" && refresh)
        refresh.push(() => {
            sync();
        });
    return hidden.length;
};
console.log(rows([{ id: 1 }, { id: 2 }], 4));

export {};
