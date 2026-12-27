interface Box {
    v: number;
    name?: string;
}
let calls = 0;
const pick = (n: number): ((b: Box) => number) =>
    n === 0
        ? (b) => b.v
        : n === 1
          ? (b) => (b.name ? b.v * 2 : 0)
          : (b) => {
                calls++;
                return b.v + calls;
            };
const label = (n: number): ((b: Box) => string | undefined) =>
    n === 0 ? (b) => b.name : () => "x";
let sum = 0;
for (let i = 0; i < 3; i++)
    for (const b of [{ v: 1 }, { v: 2, name: "n" }]) sum += pick(i)(b);
console.log(
    sum,
    label(0)({ v: 1 }),
    label(0)({ v: 1, name: "q" }),
    label(1)({ v: 1 }),
);
const lie = (n: number): ((xs: number[]) => number) =>
    n === 0 ? (xs) => xs[5] as number : (xs) => xs.length;
console.log(lie(0)([1]), lie(1)([1]));
export {};

export {};
