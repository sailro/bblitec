// A store past an array's end leaves holes: undefined where they are read,
// no element where a construct tells the two apart.
interface Point {
    x: number;
}

const numbers: number[] = [1];
numbers[3] = 4;
const at = (index: number): number | undefined => numbers[index];
console.log(numbers.length, numbers[1] === undefined, at(1), at(3), at(9));
console.log(numbers[1] ?? "none", numbers[1]?.toFixed(1), String(numbers[2]));
console.log(1 in numbers, 3 in numbers, Object.keys(numbers).join());
for (const key in numbers) console.log("key", key);
console.log(numbers.join("-"), String(numbers), JSON.stringify({ numbers }));
console.log(numbers);

const texts: string[] = ["x"];
texts[2] = "z";
console.log(texts.length, texts[1] === undefined, texts[1]?.length, texts[1] ?? "none", texts.join());
const flags: boolean[] = [true];
flags[2] = true;
console.log(flags.length, flags[1] === undefined, flags[1] ?? "none", JSON.stringify(flags));
const big: bigint[] = [1n];
big[2] = 2n;
console.log(big.length, big[1] === undefined, String(big[1]), big.join());
const rows: number[][] = [[1]];
rows[2] = [4];
console.log(rows.length, rows[1] === undefined, rows[1]?.length, JSON.stringify(rows), rows.flat().join());
const points: Point[] = [];
points[1] = { x: 4 };
console.log(points.length, points[0] === undefined, points[0]?.x, points[1]?.x, 0 in points);
const maybe: (Point | null)[] = [null];
maybe[2] = { x: 1 };
console.log(maybe[1] === undefined, maybe[1] === null, maybe[0] === null, typeof maybe[1], JSON.stringify(maybe));

// The callbacks that skip a hole, and those given undefined for it.
const seen: string[] = [];
numbers.forEach((value, index) => seen.push(`${index}:${value}`));
console.log(seen.join(), numbers.reduce((total, value) => total + value, 0));
console.log(numbers.filter(() => true).length, numbers.some((value) => value === undefined), numbers.every((value) => value > 0));
const doubled = numbers.map((value) => value * 2);
console.log(doubled.length, 1 in doubled, doubled.join());
console.log(numbers.find((value) => !(value > 0)), numbers.findIndex((value) => !(value > 0)));
console.log(numbers.indexOf(4), numbers.includes(4), numbers.lastIndexOf(1));

// Spread and for...of give undefined.
const spread = [...numbers];
console.log(spread.length, spread[1] === undefined, 1 in spread, 1 in numbers.slice(), 1 in numbers.concat([5]));
let missing = 0;
for (const value of numbers as (number | undefined)[]) if (value === undefined) missing++;
console.log(missing, Math.max(...numbers), new Float32Array(numbers).join());
const [first, second = 5, , last] = numbers;
console.log(first, second, last);

// The array's own movement keeps its holes; a store fills one.
const moved: number[] = [3];
moved[2] = 1;
moved[4] = 2;
moved.reverse();
console.log(JSON.stringify(moved), Object.keys(moved).join());
moved.sort((a, b) => a - b);
console.log(JSON.stringify(moved), Object.keys(moved).join());
moved.unshift(9);
console.log(moved.pop(), moved.shift(), moved.length, Object.keys(moved).join());
console.log(moved.splice(2, 2, 7).length, JSON.stringify(moved));
moved.length = 6;
console.log(moved.length, 5 in moved, moved[5] === undefined);
moved.fill(0);
console.log(moved.join());

// An operator takes a hole as undefined, so as NaN.
const counts: number[] = [];
counts[4] = 1;
counts[0]! += 1;
counts[1]!++;
counts[2] ??= 5;
counts[3] ||= 6;
console.log(counts.join(), Object.keys(counts).join());

// One filled from its last index down, and one in order.
const down: number[] = [];
for (let i = 4; i >= 0; i--) down[i] = i;
const up: number[] = [];
for (let i = 0; i < 3; i++) up[i] = i;
const sized: number[] = new Array(3);
sized[2] = 1;
sized[0] = 2;
sized[1] = 3;
console.log(down.join(), up.join(), sized.join(), Object.keys(down).length);
