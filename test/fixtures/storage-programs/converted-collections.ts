/** A collection, a promise or another built-in's object as text. */
const map = new Map<string, number>();
const set = new Set([1]);
const weak = new WeakMap<object, number>();
const promise = Promise.resolve(1);
const plain = { a: 1 };
console.log(`${map}`, String(set), "" + weak, `${promise}`, `${plain}`, "" + map, String(promise), String(new WeakSet()));
const values: unknown[] = [map, set, weak, promise, plain, new ArrayBuffer(1), new Map(), new Set(), map.keys()];
for (const value of values.slice(0, 8)) console.log(`${value}`, "" + value, String(value), [value].join());
const held: unknown = { "[object Map]": 1 };
console.log((values[0] as PropertyKey) in (held as object), Object.hasOwn(held as object, values[0] as PropertyKey));
export {};
