interface Camera {
    alpha: number;
    pivot?: [number, number, number];
    tags?: string[];
    on?: boolean[];
}
const finite = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value);
function camera(value: unknown): Camera | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return undefined;
    const raw = value as Record<string, unknown>;
    const pivot = raw.pivot;
    const tags = raw.tags;
    const on = raw.on;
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
        ...(Array.isArray(tags) ? { tags: [tags[0] as string, "z"] } : {}),
        ...(Array.isArray(on) ? { on: [on[0] as boolean] } : {}),
    };
}
const colors: [number, number, number][] = [
    [1, 2, 3],
    [4, 5, 6],
];
const all = [
    camera(
        JSON.parse('{"alpha":1,"pivot":[1.5,2,3],"tags":["a"],"on":[true]}'),
    ),
    camera(JSON.parse('{"alpha":2,"pivot":[1,"x",3]}')),
    camera(JSON.parse("[]")),
];
let sum = 0;
for (const c of all)
    for (const p of [c?.pivot ?? [0, 0, 1], ...colors])
        sum += p[0]! * p[1]! + p[2]!;
console.log(sum, JSON.stringify(all), all[0]?.tags?.join(), all[0]?.on?.[0]);
export {};

export {};
