function read(kind: number, n: number): Uint8Array | Uint16Array | Uint32Array {
    if (kind === 0) return new Uint8Array(n).fill(3);
    if (kind === 1) return new Uint16Array(n).fill(300);
    return new Uint32Array(n).fill(70000);
}
const sum = (values: ArrayLike<number>): number => {
    let t = 0;
    for (let i = 0; i < values.length; i++) t += values[i]!;
    return t;
};
for (let k = 0; k < 3; k++) {
    const wide: Uint32Array = new Uint32Array(read(k, 4));
    wide[0] = 1;
    console.log(k, sum(wide), wide.length, wide.byteLength);
}
const parsed = JSON.parse('[1, 2.5, "3"]') as number[];
const floats = new Float32Array(parsed);
console.log(floats.length, floats[1], floats[2]);
const anything: unknown = [4, 5];
const doubles = new Float64Array(anything as number[]);
console.log(sum(doubles));
const set = new Set([1, 2, 3]);
console.log(
    sum(new Float32Array([...set])),
    new Uint8Array(new Uint8Array([1, 2, 3]).buffer).length,
);

export {};
