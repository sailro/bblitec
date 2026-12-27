const xs: number[] = [1, 2];
const more: { p?: number[] } = Math.random() > 2 ? {} : { p: xs };
const ys = [xs[0] as number, more.p?.[1] as number];
const zs = [[3, 4], ys];
const o: { n?: number } = Math.random() > 2 ? {} : { n: 5 };
const ws = [o.n as number, 1];
let sum = 0;
for (const z of [...zs, ws]) sum += z[0]! + z[1]!;
console.log(sum, JSON.stringify([ys, zs, ws]));
export {};

export {};
