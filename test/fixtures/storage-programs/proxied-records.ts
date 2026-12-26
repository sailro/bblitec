interface House {
    cx: number;
    cz: number;
    yaw: number;
    tint?: [number, number, number];
    doors: { u: number }[];
}
interface Rec {
    seq: number;
    save: House;
}
const views = new Map<number, Readonly<House>>();
const live = new Float32Array([5, 6]);
const viewOf = (rec: Rec): Readonly<House> => {
    let view = views.get(rec.seq);
    if (view) return view;
    view = new Proxy(rec.save, {
        get(target, key) {
            if (key === "cx") return live[0]! + target.cx;
            if (key === "cz") return live[1]!;
            return target[key as keyof House];
        },
        set() {
            return false;
        },
        deleteProperty() {
            return false;
        },
        defineProperty() {
            return false;
        },
    }) as Readonly<House>;
    views.set(rec.seq, view);
    return view;
};
const rec: Rec = { seq: 1, save: { cx: 1, cz: 2, yaw: 3, doors: [{ u: 1 }] } };
const v = viewOf(rec);
live[0] = 10;
console.log(
    v.cx,
    v.cz,
    v.yaw,
    v.doors.length,
    v.doors[0]!.u,
    v.tint,
    viewOf(rec) === v,
);
const area = (h: Readonly<House>): number => h.cx * h.cz + h.doors.length;
console.log(area(v), area(rec.save));
rec.save.doors.push({ u: 4 });
console.log(v.doors.map((d) => d.u).join());
const merge = <T>(base: T, src: unknown): T => {
    const out: Record<string, unknown> = {
        ...(base as unknown as Record<string, unknown>),
    };
    for (const k of Object.keys(src as object))
        out[k] = (src as Record<string, unknown>)[k];
    return out as T;
};
const merged = merge({ a: { n: 1 }, list: [1, 2] }, { list: [3] });
console.log(
    merged.a.n,
    merged.list[0],
    Object.keys({
        ...(merged.list as unknown as Record<string, unknown>),
    }).join(),
);
type Ref = { kind: "a"; i: number } | { kind: "b"; key: string };
const target = (on: number): Ref | null =>
    on === 0 ? null : on === 1 ? { kind: "a", i: 1 } : { kind: "b", key: "k" };
const withPoint = (on: number): (Ref & { point: number[] }) | null => {
    const t = target(on);
    return t && { ...t, point: [on] };
};
for (const n of [0, 1, 2]) {
    const w = withPoint(n);
    console.log(w ? (w.kind === "a" ? w.i : w.key) : "none", w?.point.length);
}

export {};
