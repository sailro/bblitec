interface Snap {
    matrices: Float32Array;
    alive: Uint8Array;
    extra?: Float32Array;
}
const saved = JSON.parse('{"d":[1,2,3],"any":{"m":5}}') as {
    d: number[];
    any: unknown;
};
function mk(n: number): Float32Array {
    const a = new Float32Array(n);
    a[0] = n;
    return a;
}
const bag: Record<string, unknown> = { a: mk(3), b: mk(4) };
const got = bag["a"] as Float32Array;
const pick: Float32Array = saved.d.length > 2 ? got : mk(9);
pick[1] = 7;
console.log(got[1], pick.length, pick === got, (bag.a as Float32Array)[1]);
const snap: Snap = { matrices: pick, alive: new Uint8Array(2) };
function sum(m: Float32Array): number {
    let t = 0;
    for (let i = 0; i < m.length; i++) t += m[i]!;
    return t;
}
console.log(sum(snap.matrices), sum(mk(2)), sum(bag["b"] as Float32Array));
const holder: { m: Float32Array | null } = { m: null };
holder.m = bag["b"] as Float32Array;
holder.m = holder.m ?? mk(1);
holder.m[2] = 2;
console.log(sum(holder.m), (bag.b as Float32Array)[2]);

export {};
