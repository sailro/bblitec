interface Save {
    cx: number;
    cz: number;
    yaw: number;
    name: string;
    tint?: [number, number, number];
    tier: { roof: number };
}
interface Rec {
    save: Save;
    seq: number;
}
const matrix = new Float32Array(16);
const preview = (rec: Rec): Readonly<Save> => {
    const at = (lane: number, fallback: number): number =>
        matrix[15] === 1 ? matrix[lane]! : fallback;
    const view = { ...rec.save } as Save;
    Object.defineProperties(view, {
        cx: {
            enumerable: true,
            configurable: false,
            get: () => at(12, rec.save.cx),
        },
        cz: {
            enumerable: true,
            configurable: false,
            get: () => at(14, rec.save.cz),
        },
    });
    return Object.freeze(view);
};
const recs: Rec[] = [];
for (let i = 0; i < 3; i++)
    recs.push({
        seq: i,
        save: {
            cx: i,
            cz: i * 2,
            yaw: 0.5,
            name: `h${i}`,
            tier: { roof: i },
            ...(i > 0 ? { tint: [i, 1, 2] as [number, number, number] } : {}),
        },
    });
const live = (rec: Rec, drag: boolean): Readonly<Save> =>
    drag ? preview(rec) : rec.save;
const show = (save: Readonly<Save>): string =>
    `${save.cx},${save.cz},${save.yaw},${save.name},${save.tint?.[0]},${save.tier.roof}`;
const held = live(recs[1]!, true);
console.log(show(held), show(live(recs[2]!, false)));
matrix[15] = 1;
matrix[12] = 7.5;
matrix[14] = -3;
console.log(show(held), show(live(recs[2]!, false)));
const copy: Save = { ...held };
matrix[12] = 99;
console.log(copy.cx, held.cx, Object.keys(held).join(), JSON.stringify(held));
copy.cx = 5;
console.log(copy.cx, copy.tier === held.tier, "cx" in held);
export {};

export {};
