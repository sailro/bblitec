interface Terrain {
    slope(): number;
    band: string;
}
const terrain: Terrain = { slope: () => 3, band: "low" };
let spans = [1, 2];
interface Deps extends Terrain {
    readonly spans: readonly number[];
    now: () => number;
}
const make =
    (deps: Deps): (() => string) =>
    () =>
        `${deps.spans.length}:${deps.slope()}:${deps.band}:${deps.now()}`;
const show = make({
    now: () => 7,
    get spans() {
        return spans;
    },
    ...terrain,
});
console.log(show());
spans = [...spans, 3];
console.log(show());
const over: { a: number; b: number } = { a: 5, b: 6 };
let n = 0;
const both = {
    get a() {
        n++;
        return 1;
    },
    c: 3,
    ...over,
};
console.log(both.a, both.b, both.c, n);

export {};
