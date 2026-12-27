// A view of another typed array's elements answers every operation as an array of its own does.
function attempt(name: string, work: () => unknown): void {
    let out: string;
    try {
        out = JSON.stringify(work()) ?? "undefined";
    } catch (error) {
        out = "THROWS " + (error as Error).message;
    }
    console.log(name, out);
}
const base = new Uint32Array([9, 5, 3, 7, 1, 8]);
const sub = base.subarray(1, 5);
const fl = new Float32Array([1.5, -2, 0.25, 4]);
const fs = fl.subarray(1);
attempt("set", () => [...new Set(sub)]);
attempt("spread", () => [...sub]);
attempt("from", () => Array.from(sub));
attempt("fromMap", () => Array.from(sub, (x) => x * 2));
attempt("copy", () => [...new Uint32Array(sub)]);
attempt("copyF", () => [...new Float32Array(sub)]);
attempt("setInto", () => {
    const t = new Uint32Array(6);
    t.set(sub, 1);
    return [...t];
});
attempt("setView", () => {
    const t = new Uint32Array(6);
    t.subarray(2).set(sub);
    return [...t];
});
attempt("slice", () => [...sub.slice(1, 3)]);
attempt("subsub", () => [...sub.subarray(1, 3)]);
attempt("join", () => sub.join("-"));
attempt("map", () => [...sub.map((x) => x + 1)]);
attempt("filter", () => [...sub.filter((x) => x > 3)]);
attempt("reduce", () => sub.reduce((a, b) => a + b, 0));
attempt("some", () => [
    sub.some((x) => x > 7),
    sub.every((x) => x > 0),
    sub.find((x) => x < 4),
    sub.findIndex((x) => x < 4),
]);
attempt("each", () => {
    let n = 0;
    sub.forEach((x) => {
        n += x;
    });
    return n;
});
attempt("of", () => {
    let n = 0;
    for (const x of sub) n += x;
    return n;
});
attempt("max", () => [Math.max(...sub), Math.min(...fs), Math.hypot(...fs)]);
attempt("fill", () => {
    const t = new Uint32Array(4);
    t.subarray(1, 3).fill(6);
    return [...t];
});
attempt("sort", () => {
    const t = new Uint32Array(sub);
    t.subarray(1).sort();
    return [...t];
});
attempt("reverse", () => {
    const t = new Uint32Array(sub);
    t.subarray(1).reverse();
    return [...t];
});
attempt("copyWithin", () => {
    const t = new Uint32Array(sub);
    t.subarray(1).copyWithin(0, 1);
    return [...t];
});
attempt("json", () => JSON.stringify(sub));
attempt("clone", () => [...structuredClone(sub)]);
attempt("bytes", () =>
    [...new Uint8Array(sub.buffer, sub.byteOffset, sub.byteLength)].slice(0, 5),
);
attempt("concat", () => [0].concat(...sub, ...fs));
attempt("push", () => {
    const a: number[] = [];
    a.push(...sub);
    return a;
});
attempt("map2", () => [
    ...new Map([...sub].map((x, i) => [x, i] as const)).keys(),
]);
attempt("tostring", () => String(sub));
attempt("eq", () => sub.every((x, i) => x === base[i + 1]));
attempt("fromF", () => [...Float32Array.from(fs), ...Int32Array.from(sub)]);
attempt("sortBy", () => {
    const t = new Uint32Array(sub);
    t.subarray(1).sort((a, b) => b - a);
    return [...t];
});
attempt("sortNaN", () => {
    const t = new Float32Array([2, NaN, 0, -0, -1]);
    t.sort();
    return [Object.is(t[1], -0), Object.is(t[2], 0), String(t)];
});
const open: Untyped = Math.random() > 2 ? 3 : new Int16Array([4, -2, 3]);
attempt("open", () => [String(open), `${open}`, open + ""]);
/** What `JSON.parse` gives: a value of any type. */
type Untyped = ReturnType<typeof JSON.parse>;
