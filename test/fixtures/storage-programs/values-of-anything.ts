interface Tint {
    seq: number;
    rgb: [number, number, number];
}
interface Course {
    seq: number;
    v: number;
}
const digest = (value: unknown): string => {
    if (Array.isArray(value)) {
        let out = "[";
        for (let i = 0; i < value.length; i++) out += digest(value[i]);
        return out + "]";
    }
    if (value !== null && typeof value === "object") {
        let out = "{";
        for (const k in value as Record<string, unknown>)
            out += k + digest((value as Record<string, unknown>)[k]);
        return out + "}";
    }
    return String(value);
};
const parts = (sections: Record<string, readonly unknown[]>): string[] =>
    Object.keys(sections).map((key) => key + digest(sections[key]));
const tints: Tint[] = [{ seq: 1, rgb: [1, 2, 3] }];
const rails: number[] = [4, 5];
const courses: Course[] = [{ seq: 2, v: 7 }];
const runs: number[][] = [[0, 1, 2, 3]];
console.log(
    parts({
        bridges: [tints, rails],
        stairs: [courses, tints],
        walls: [runs, rails, courses],
    }).join("|"),
);
const pair = (): [number[], Course[]] => [rails.slice(), courses];
const [numbers, rows] = pair();
let sum = 0;
for (const n of numbers) sum += n;
for (const row of rows) sum += row.v * 10;
for (const run of runs)
    for (let i = 0; i < run.length; i++) sum += run[i]! * 100;
console.log(sum, rails[0]! + 1, runs[0]![2]! * 2, tints[0]!.rgb[2]);
const mixedLists = [rails, courses];
console.log(mixedLists.length, mixedLists.map((list) => list.length).join());
for (const list of mixedLists) console.log(JSON.stringify(list));

export {};
