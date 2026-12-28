/** A collection, a promise or another built-in's object as text. */
const map = new Map<string, number>();
const set = new Set([1]);
const weak = new WeakMap<object, number>();
const promise = Promise.resolve(1);
const plain = { a: 1 };
console.log(`${map}`, String(set), "" + weak, `${promise}`, `${plain}`, "" + map, String(promise), String(new WeakSet()));
const values: any[] = [map, set, weak, promise, plain, new ArrayBuffer(1), new Map(), new Set(), map.keys()];
for (const value of values.slice(0, 8)) console.log(`${value}`, "" + value, String(value), [value].join());
const keyed: Record<string, number> = {};
keyed[map as any] = 1;
console.log(Object.keys(keyed).join());
export {};
