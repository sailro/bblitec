// A search whose callback shrinks the array goes on to the length it started with, the slots gone undefined.
const seen: string[] = [];
const numbers = [1, 2, 3, 4];
console.log(
    numbers.find((x, i) => {
        seen.push(`${i}:${x}`);
        numbers.length = 1;
        return false;
    }),
    seen.splice(0).join(),
);
const popped = [1, 2, 3, 4];
console.log(
    popped.findIndex((x, i) => {
        seen.push(`${i}:${x}`);
        popped.pop();
        return x === undefined;
    }),
    seen.splice(0).join(),
);
const names = ["a", "b", "c"];
console.log(
    names.findIndex((x, i) => {
        seen.push(`${i}:${x}`);
        names.pop();
        return x === undefined;
    }),
    seen.splice(0).join(),
);
const flags = [true, false, true];
console.log(
    flags.findIndex((x) => {
        flags.pop();
        return x === undefined;
    }),
);
const objects = [{ v: 1 }, { v: 2 }, { v: 3 }];
console.log(
    objects.findIndex((x) => {
        objects.pop();
        return x === undefined;
    }),
    objects.length,
);
// The other methods pass over the slots gone.
const kept = ["x", "y", "z"];
console.log(
    kept.filter((x) => {
        kept.length = 1;
        return x !== undefined;
    }).length,
    kept.length,
);
const mapped = [1, 2, 3];
console.log(
    mapped.map((x) => {
        mapped.length = 1;
        return x;
    }).length,
    mapped.some((x) => x === undefined),
);
// A search that reads its number as one takes the undefined as NaN.
const sums = [5, 6, 7];
let total = 0;
console.log(
    sums.find((x) => {
        total += x;
        sums.length = 1;
        return x > 9;
    }),
    total,
);
