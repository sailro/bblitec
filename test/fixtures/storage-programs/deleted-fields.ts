interface App {
    seed?: number;
    patternSeed?: number;
    frame?: { x: number };
}
interface Tower extends App {
    x: number;
    roof?: { kind: string; fit?: number };
    windows: number[];
}
interface House extends App {
    cx: number;
    tint?: [number, number, number];
}
const finite = (v: unknown): v is number =>
    typeof v === "number" && Number.isFinite(v);
function sanitize<T extends App>(record: T): T {
    const clean = { ...record };
    if (!finite(clean.seed)) delete clean.seed;
    if (!finite(clean.patternSeed)) delete clean.patternSeed;
    if (!clean.frame) delete clean.frame;
    return clean;
}
const towers: Tower[] = [
    { x: 1, windows: [1], seed: NaN, roof: { kind: "dome", fit: 2 } },
    { x: 2, windows: [], seed: 5, patternSeed: 6, frame: { x: 1 } },
];
const houses: House[] = [
    { cx: 3, tint: [1, 2, 3], seed: 9 },
    { cx: 4, patternSeed: Infinity },
];
const t2 = towers.map(sanitize);
const h2 = houses.map((h) => sanitize(h));
for (const t of t2)
    console.log(
        JSON.stringify(t),
        Object.keys(t).join(),
        "seed" in t,
        t.roof?.kind,
        t.windows.length,
    );
for (const h of h2)
    console.log(JSON.stringify(h), h.tint?.[1], h.seed, "patternSeed" in h);
const plain = t2.map((window) => {
    const authored = { ...window };
    if (authored.roof) delete authored.roof.fit;
    if (authored.x > 1) delete authored.roof;
    else authored.seed = 11;
    return authored;
});
console.log(JSON.stringify(plain), JSON.stringify(t2));
delete t2[0]!.roof;
console.log(t2[0]!.roof === undefined, "roof" in t2[0]!, t2[0]!.x);
export {};

export {};
