function multiply(
    out: Float32Array,
    a: ArrayLike<number>,
    b: ArrayLike<number>,
): Float32Array {
    for (let c = 0; c < 4; c++) {
        const b0 = b[c * 4]!,
            b1 = b[c * 4 + 1]!;
        out[c * 4] = a[0]! * b0 + a[4]! * b1;
    }
    return out;
}
const write = (
    out: { [index: number]: number },
    offset: number,
    matrix: ArrayLike<number>,
    x: number,
): void => {
    out[offset] = matrix[offset]! * x;
    out[offset + 1] = matrix.length;
};
const sum = (values: Float32Array | readonly number[]): number => {
    let t = 0;
    for (let i = 0; i < values.length; i++) t += values[i]!;
    return t;
};
const both = (values: ArrayLike<number>): number =>
    sum(Array.from(values)) + values[0]!;
const f = new Float32Array(16).fill(1.5);
const plain = Array.from({ length: 16 }, (_, i) => i);
const out = new Float32Array(16);
console.log(
    sum(multiply(out, f, plain)),
    sum(multiply(out, plain, f)),
    sum(multiply(out, f, f)),
    sum(plain),
);
write(out, 2, plain, 3);
write(plain, 1, out, 2);
write(plain, 4, plain, 2);
console.log(out.join(), plain.join(), both(f), both(plain));
const maybe = (values: ArrayLike<number> | null): number =>
    values ? values.length : -1;
console.log(maybe(null), maybe(f), maybe(plain));
const kind = (values: Float32Array | number[]): string =>
    Array.isArray(values)
        ? `array ${values.push(9)}`
        : `typed ${values.byteLength}`;
console.log(kind(f), kind(plain), plain.length);
const apply = [
    write,
    (
        o: { [index: number]: number },
        n: number,
        m: ArrayLike<number>,
        x: number,
    ) => {
        o[n] = m[0]! - x;
    },
];
for (const each of apply) each(plain, 0, f, 2);
console.log(plain[0], plain[1]);
const total = (rows: readonly ArrayLike<number>[]): number =>
    rows.reduce((n, row) => n + both(row), 0);
console.log(total([f, plain]));

export {};
