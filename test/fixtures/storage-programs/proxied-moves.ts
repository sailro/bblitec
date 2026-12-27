interface House {
    cx: number;
    cz: number;
    yaw: number;
    tint?: [number, number, number];
    name: string;
    doors: { u: number }[];
}
interface Rec {
    seq: number;
    save: House;
    live: { x: number; yaw: number } | null;
}
const views = new WeakMap<House, Readonly<House>>();
const notes = new WeakMap<Readonly<House>, string>();
const viewOf = (rec: Rec): Readonly<House> => {
    const known = views.get(rec.save);
    if (known) return known;
    const view = new Proxy(rec.save, {
        get(target, key) {
            if (key === "cx") return rec.live ? rec.live.x : target.cx;
            if (key === "yaw") return (rec.live?.yaw ?? target.yaw) + 0.5;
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
    views.set(rec.save, view);
    return view;
};
const recs: Rec[] = [
    {
        seq: 1,
        save: { cx: 1, cz: 2, yaw: 3, name: "a", doors: [{ u: 1 }] },
        live: null,
    },
    {
        seq: 2,
        save: { cx: 4, cz: 5, yaw: 6, name: "b", tint: [1, 2, 3], doors: [] },
        live: { x: 40, yaw: 60 },
    },
];
const describe = (h: Readonly<House> | undefined): string =>
    `${h?.name} ${h?.cx} ${h?.cz} ${h?.yaw} ${h?.tint?.[1]} ${h?.doors.length}`;
const moved = (h: Readonly<House>, by: number): House => ({
    ...h,
    cz: h.cz + by,
});
const held: { house: Readonly<House>; n: number }[] = [];
for (const rec of recs) {
    held.push(
        { house: viewOf(rec), n: rec.seq },
        { house: rec.save, n: -rec.seq },
    );
    notes.set(viewOf(rec), `note ${rec.seq}`);
}
for (const { house, n } of held) {
    console.log(n, describe(house), notes.get(house) ?? "none");
    console.log(
        JSON.stringify(moved(house, 10)),
        Object.keys(moved(house, 1)).join(),
    );
}
recs[0]!.live = { x: -1, yaw: -2 };
recs[0]!.save.name = "renamed";
recs[0]!.save.tint = [9, 8, 7];
recs[1]!.live = null;
delete recs[1]!.save.tint;
for (const { house } of held) console.log(describe(house));
console.log(
    describe(undefined),
    viewOf(recs[0]!) === held[0]!.house,
    held[0]!.house === recs[0]!.save,
);
const { cx, name, doors } = held[2]!.house;
console.log(cx, name, doors.length);
const pick = (n: number) => held.find((h) => h.n === n)?.house;
console.log(pick(1)?.cx, pick(1)?.name, pick(7)?.name, pick(-1)?.cx);
export {};

export {};
