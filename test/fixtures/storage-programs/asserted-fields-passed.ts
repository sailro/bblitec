// A field an asserted object lacks passes on as undefined, an object or a function.
interface In { a: number } interface T { x: In; y: In; f: () => void; g: () => void }
const use = (v: In, w: boolean): string => (w ? String(v.a) : "none");
const t = { x: { a: 1 }, f: () => { console.log("f"); } } as unknown as T;
const u: T = { x: { a: 2 }, y: { a: 3 }, f: () => {}, g: () => { console.log("g"); } };
console.log(use(t.x, true), use(t.y, false), use(u.y, true));
const run = (g: () => void, w: boolean): void => { if (w) g(); else console.log("skipped"); };
run(u.g, true); run(t.f, true);
run(t.g, false);
