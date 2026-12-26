// Parsed JSON merged over typed defaults by a function that says nothing of either.
interface Settings {
    trees: { count: number; fade: { inner: number; outer: number } };
    names: string[];
    sizes: Record<string, { scale: number; widen?: number }>;
    tint: [number, number, number];
    label: string;
    night: boolean;
}
const DEFAULTS: Settings = {
    trees: { count: 3, fade: { inner: 18, outer: 36 } },
    names: ["oak", "elm"],
    sizes: { small: { scale: 0.7 }, huge: { scale: 2, widen: 1.15 } },
    tint: [1, 0.5, 0.25],
    label: "glade",
    night: false,
};
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
function deepMerge<T>(base: T, source: unknown): T {
    if (!isPlainObject(base) || !isPlainObject(source))
        return source === undefined ? base : (source as T);
    const out: Record<string, unknown> = {
        ...(base as unknown as Record<string, unknown>),
    };
    for (const key of Object.keys(source))
        out[key] = isPlainObject(out[key])
            ? deepMerge(out[key], source[key])
            : source[key];
    return out as unknown as T;
}
function load(text: string): Settings {
    const merged = deepMerge(DEFAULTS, JSON.parse(text));
    return {
        ...merged,
        trees: { ...merged.trees, count: Math.max(merged.trees.count, 2) },
    };
}
const describe = (settings: Settings): string => {
    const { trees, sizes, tint, names } = settings;
    const scales = Object.entries(sizes).map(
        ([name, { scale, widen }]) => `${name}:${scale * (widen ?? 1)}`,
    );
    return [
        trees.count + 1,
        trees.fade.inner * 2,
        trees.fade.outer / 2,
        names.join("+"),
        scales.join("+"),
        tint[0] + tint[1] + tint[2],
        settings.label.length,
        settings.night ? "night" : "day",
    ].join(" ");
};
console.log(describe(load("{}")));
console.log(
    describe(
        load(
            '{"trees":{"count":1,"fade":{"outer":40}},"sizes":{"small":{"widen":2},"tall":{"scale":5}},"names":["ash"]}',
        ),
    ),
);
console.log(describe(load('{"tint":[2,2,2],"label":"moor","night":true}')));
const kept = load('{"trees":{"fade":{"inner":1}}}');
console.log(JSON.stringify(kept), Object.keys(kept).join());
console.log(JSON.stringify(DEFAULTS));
export {};
