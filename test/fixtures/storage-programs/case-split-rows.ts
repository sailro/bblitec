type Tone = [number, number, number];
interface Fish {
    name: string;
    clips?: { normal?: string[]; fast?: string[] };
}
interface Config {
    hill: { tone: Tone; strength: number };
    fish: Fish[];
    bands: { u: number }[];
}
interface Uniform {
    name: string;
    defaultValue: number | readonly number[];
}
const isPlain = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
class AnyOf {
    constructor(readonly options: readonly unknown[]) {}
}
function unify(values: readonly unknown[]): unknown {
    const flat: unknown[] = [];
    for (const v of values) {
        if (v instanceof AnyOf) flat.push(...v.options);
        else if (v !== undefined) flat.push(v);
    }
    if (flat.length < 2) return flat[0];
    const objects = flat.filter(isPlain);
    const arrays = flat.filter(Array.isArray) as unknown[][];
    const others = flat.filter((v) => !isPlain(v) && !Array.isArray(v));
    const branches: unknown[] = [];
    if (objects.length > 0) {
        const merged: Record<string, unknown> = {};
        for (const key of new Set(objects.flatMap((o) => Object.keys(o))))
            merged[key] = unify(
                objects.filter((o) => key in o).map((o) => o[key]),
            );
        branches.push(merged);
    }
    if (arrays.length > 0) branches.push(arrays.flat());
    if (others.length > 0) branches.push(others[0]);
    return branches.length === 1 ? branches[0] : new AnyOf(branches);
}
const walk = (
    value: unknown,
    base: unknown,
    path: string,
    out: string[],
): string[] => {
    if (Array.isArray(value) && Array.isArray(base)) {
        const schema = unify(base);
        value.forEach((v, i) => walk(v, schema, `${path}[${i}]`, out));
    } else if (isPlain(value) && isPlain(base))
        for (const key of Object.keys(value)) {
            if (key in base) walk(value[key], base[key], `${path}.${key}`, out);
            else out.push(`${path}.${key}`);
        }
    return out;
};
const merge = <T>(base: T, over: unknown): T => {
    if (!isPlain(base) || !isPlain(over))
        return (over === undefined ? base : over) as T;
    const made: Record<string, unknown> = { ...base };
    for (const key of Object.keys(over))
        made[key] = isPlain(over[key])
            ? merge((made[key] ?? {}) as Record<string, unknown>, over[key])
            : over[key];
    return made as T;
};
const defaults: Config = {
    hill: { tone: [1, 2, 3], strength: 0.5 },
    fish: [{ name: "a", clips: { normal: ["n"] } }, { name: "b" }],
    bands: [{ u: 1 }, { u: 2 }],
};
const given: unknown = JSON.parse(
    '{"hill":{"tone":[4,5,6],"odd":1},"fish":[{"name":"c","clips":{"fast":["f"],"slow":[]}}]}',
);
console.log(walk(given, defaults, "$", []).join());
const config = merge(defaults, given);
const uniforms = (tone: Tone | undefined, strength: number): Uniform[] => [
    { name: "hill", defaultValue: [...(tone ?? [0, 0, 0]), strength] },
    { name: "sky", defaultValue: [0.5, 0.25, 0.125] },
    { name: "one", defaultValue: 1 },
];
let sum = 0;
for (const c of [defaults, config])
    for (const { name, defaultValue } of uniforms(
        c.hill.tone,
        c.hill.strength,
    )) {
        if (typeof defaultValue === "number") sum += defaultValue;
        else for (const n of defaultValue) sum += n;
        console.log(name, sum);
    }
console.log(
    config.fish.map((f) => `${f.name}:${f.clips?.fast?.join() ?? "-"}`).join(),
    config.bands.length,
);

export {};
