// `Object.prototype`'s functions, called on natively held and dynamic values.
class Point {
    x = 1;
    y = 2;
}
const tag = (value: unknown): string => Object.prototype.toString.call(value);
const values: unknown[] = [
    [1],
    ["a", null],
    new Point(),
    { a: 1 },
    new Map([["a", 1]]),
    new Set([1]),
    new WeakMap(),
    new Uint8Array(2),
    new Float32Array(1),
    new ArrayBuffer(4),
    new Date(0),
    /a/,
    new Error("e"),
    new TypeError("t"),
    Promise.resolve(1),
    Symbol("s"),
    10n,
    () => 1,
    "text",
    1,
    true,
    null,
    undefined,
];
for (const value of values) console.log(tag(value));
console.log(Object.prototype.toString.call([1]), Object.prototype === Object.prototype);

const point: unknown = new Point();
const numbers: number[] = [3, 4];
const described: Record<string, number> = { shown: 1 };
Object.defineProperty(described, "hidden", { value: 2, enumerable: false });
const enumerable = Object.prototype.propertyIsEnumerable;
console.log(
    enumerable.call(point, "x"),
    enumerable.call(point, "z"),
    enumerable.call(numbers, "0"),
    enumerable.call(numbers, "length"),
    enumerable.call(described, "shown"),
    enumerable.call(described, "hidden"),
    Object.prototype.hasOwnProperty.call(described, "hidden"),
);
