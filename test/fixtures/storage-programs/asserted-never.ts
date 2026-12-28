// A value asserted to be never is of the type its place asks for, a literal, a list or a local.
interface V { id: number; name: string; animal: { x: number; y: number; tick: number } }
const refresh = (from: { sample(i: number, out: number[]): number }, list: readonly V[], id: number, out: number[]): V | undefined => {
    const v = list.find((each) => each.id === id);
    if (!v) return undefined;
    v.animal.tick = from.sample(id, out);
    v.animal.x = out[0]!;
    return v;
};
const animal = { x: 1, tick: -1 };
const v = { id: 7, animal };
const got = refresh({ sample: (_i: number, out: number[]) => { out[0] = 11; } } as never, [v] as never, 7, []);
console.log(got === (v as unknown), animal.x, animal.tick === undefined, refresh({ sample: () => 4 }, [{ id: 1, name: "a", animal: { x: 0, y: 0, tick: 0 } }], 1, [5])?.animal.tick);
type Anchor = { s: "window"; host: "house" | "tower"; slot: number } | { s: "whs"; h: number } | { s: "tower"; ti: number };
const rides = (a: Anchor, host: "house" | "tower"): boolean => {
    switch (a.s) {
        case "window": return a.host === host;
        case "whs": return a.h % 2 === (host === "house" ? 1 : 0);
        case "tower": return false;
        default: return false;
    }
};
console.log(rides({ s: "window", host: "house", slot: 1 }, "house"), rides({ s: "whs", h: 3 }, "house"), rides({ s: "tower", ti: 1 }, "tower"));
console.log(rides({ s: "future-shelf" } as never, "house"), rides({ s: "window", host: "tower" } as never, "tower"));
