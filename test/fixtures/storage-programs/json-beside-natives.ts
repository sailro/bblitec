interface Camera {
    alpha: number;
    pivot?: [number, number, number];
}
const finite = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);
function camera(value: unknown): Camera | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return undefined;
    const raw = value as Record<string, unknown>;
    const pivot = raw.pivot;
    return {
        alpha: raw.alpha as number,
        ...(Array.isArray(pivot) && pivot.length === 3 && pivot.every(finite)
            ? {
                  pivot: [
                      pivot[0] as number,
                      pivot[1] as number,
                      pivot[2] as number,
                  ],
              }
            : {}),
    };
}
const colors: [number, number, number][] = [
    [1, 2, 3],
    [4, 5, 6],
];
const live: Camera = { alpha: 4, pivot: colors[0]! };
const all = [
    camera(JSON.parse('{"alpha":1,"pivot":[1.5,2,3]}')),
    camera(live),
    camera(camera(live)),
];
let sum = 0;
for (const c of all)
    for (const p of [c?.pivot ?? [0, 0, 1], ...colors])
        sum += p[0]! * p[1]! + p[2]!;
console.log(sum, JSON.stringify(all));
export {};

export {};
