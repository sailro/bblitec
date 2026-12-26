interface Save {
    cx: number;
    cz: number;
    yaw: number;
    name: string;
    tint: number | null;
    label?: string;
    tier: { roof: number; wall: string };
    points: number[];
}
const make = (cx: number, name: string): Save => ({
    cx,
    cz: cx * 2,
    yaw: 0.5,
    name,
    tint: cx > 2 ? cx : null,
    tier: { roof: cx + 1, wall: `w${cx}` },
    points: [cx, cx + 1, cx + 2],
});
const live = (save: Save, at: () => number): Save =>
    new Proxy(save, {
        get(target, key) {
            if (key === "cx") return at() + target.cx;
            return target[key as keyof Save];
        },
    });
const saves: Save[] = [make(1, "a"), make(3, "b")];
saves.push(live(saves[0]!, () => 100));
saves.push(JSON.parse(JSON.stringify(make(5, "json"))) as Save);
saves[1]!.label = "tagged";
let sum = 0;
for (const save of saves) {
    const x = save.cx;
    const t = save.tint ?? -1;
    sum +=
        x * save.cz +
        save.yaw +
        t +
        save.tier.roof +
        save.points[1]! +
        save.points.length;
    console.log(
        x,
        t,
        save.name,
        save.name.length,
        save.label,
        save.tier.wall,
        save.points[2],
        save.points[7],
    );
    if (save.label === "tagged") console.log("tagged", save.label.length);
}
console.log(sum);
saves[0]!.cx = 9;
saves[0]!.points[1] = 42;
saves[0]!.tier.roof = 7;
console.log(
    saves[2]!.cx,
    saves[2]!.points[1],
    saves[2]!.tier.roof,
    saves[0]!.tier === saves[2]!.tier,
);
export {};

export {};
