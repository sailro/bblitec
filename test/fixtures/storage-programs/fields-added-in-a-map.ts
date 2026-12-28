// A field no literal gives, written on a record a map holds.
type Deco = { s: "window"; windowId: number; slot: number } | { s: "whs"; h: number };
interface Saved { kind: string; x: number; z: number; deco?: Deco; hidden?: boolean }
const saved = (kind: string, x: number, z: number): Saved => ({ kind, x, z });
const fixture = (placed = false, kind = "table") => {
    const id = kind === "table" ? 1 : 17;
    const records = new Map<number, Saved>([
        [2, saved("logs", 1, 1)],
        ...(placed ? kind === "table" ? [[1, saved("table", 0, 0)] as const, [id, saved("furnace", 4, 0)] as const] : [[id, saved(kind, 0, 0)] as const] : []),
    ]);
    const installed = (): number => [...records.values()].filter((each) => each.deco?.s === "window").length;
    return { records, installed };
};
const f = fixture();
f.records.set(90, saved("flowerpots", 7, 3));
f.records.set(91, { ...saved("pots", 5, 0), deco: { s: "whs", h: 202 } });
console.log(f.installed(), f.records.size);
f.records.get(90)!.deco = { s: "window", windowId: 1, slot: 0 };
console.log(f.installed(), JSON.stringify(f.records.get(90)), JSON.stringify([...f.records]));
