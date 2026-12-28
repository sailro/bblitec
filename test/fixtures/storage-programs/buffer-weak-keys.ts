/** Weak collections keyed by an ArrayBuffer find it through every view of it. */
const buffer = new ArrayBuffer(8);
const bytes = new Uint8Array(buffer);
const floats = new Float32Array(buffer);
const map = new WeakMap<object, number>();
map.set(buffer, 1);
const set = new WeakSet<object>();
set.add(bytes.buffer);
console.log(map.get(bytes.buffer), map.get(floats.buffer), map.has(new ArrayBuffer(8)), set.has(buffer), bytes.buffer === buffer);
map.set(floats.buffer, 2);
console.log(map.get(buffer), map.has(bytes), map.delete(bytes.buffer), map.has(buffer));
map.set(bytes, 3);
console.log(map.get(bytes), map.has(buffer), map.has(floats));
const empty = new ArrayBuffer(0);
map.set(empty, 4);
console.log(map.get(empty), map.has(new ArrayBuffer(0)), map.get(new Uint8Array(empty).buffer));
export {};
