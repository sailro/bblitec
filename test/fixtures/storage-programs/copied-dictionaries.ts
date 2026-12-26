// Dictionaries made of the entries of others, and the rest of one destructured.
const a: Record<string, number> = { x: 1, y: 2 };
const k = ["p", "q"][a.x! - 1]!;
const b: Record<string, number> = { ...a, [k]: 5 };
const c: Record<string, number> = { ...b, z: 7, ...(a.x === 1 ? { w: 9 } : {}) };
const d: Record<string, number> = { ...(JSON.parse('{"m":3}') as Record<string, number>) };
const f = (o: { readonly [n: string]: number }): Record<string, number> => ({ ...o });
const { x, ...rest } = c;
const g: Record<string, number> = rest;
let s = 0;
for (const n of Object.keys(c)) s += c[n]!;
console.log(b.p, c.q, c.z, c.w, d.m, f(c).y, x, g.x, g.w, s, JSON.stringify([a, b, c, d, f(d), g]));
export {};
