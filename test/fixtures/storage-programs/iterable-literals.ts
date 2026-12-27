// Literals with an iterator of their own: no listed key, but one a copy takes.
const box = { a: 1, *[Symbol.iterator]() { yield 5; yield 6; }, b: 2 };
const copy = { ...box, c: 3 };
console.log(Object.keys(box).join(), JSON.stringify(box), [...box].join());
for (const key in box) console.log(key);
console.log(Object.keys(copy).join(), [...copy].join(), copy.a + copy.c);
const held = { a: 1, *[Symbol.iterator]() { yield 5; yield 6; }, b: 2 };
if (Math.random() > 2) Object.defineProperty(held, String(held), { value: 1 });
console.log(Object.keys(held).join(), JSON.stringify(held), [...held].join());
for (const k in held) console.log(k);
console.log(Object.keys({ ...held }).join(), [...{ ...held }].join(), Symbol.iterator in held);
export {};
