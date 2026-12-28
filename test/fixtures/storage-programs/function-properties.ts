/** `in`, `delete` and `Object.defineProperty` of functions held as unknown values. */
function declared() { return 1; }
declared.extra = 3 as number | undefined;
class Made { static count = 1; static make() { return new Made(); } }
const arrow = (a: number, b: number) => a + b;
async function later() {}
function* steps() { yield 1; }
const values: object[] = [declared, arrow, Made, later, steps];
for (const value of values)
    console.log(["foo", "name", "length", "call", "apply", "bind", "toString", "hasOwnProperty", "constructor", "extra", "count", "make"].filter((key) => key in value).join());
const f = declared as unknown as Record<string, unknown>;
console.log(delete f.extra, f.extra, "extra" in f, Object.keys(f).length, delete f.missing);
const c = Made as unknown as Record<string, unknown>;
console.log("prototype" in c, Object.hasOwn(c, "make"), Object.hasOwn(f, "name"), Object.hasOwn(f, "call"));
c.added = 5;
console.log(delete c.added, c.added, "added" in c);
Object.defineProperty(f, "k", { value: 4, configurable: true });
console.log(f.k, Object.keys(f).length, "k" in f, delete f.k, f.k);
const g = arrow as unknown as Record<string, unknown>;
Object.defineProperty(g, "k", { value: 4, enumerable: true, writable: true });
g.k = (g.k as number) + 1;
console.log(g.k, Object.keys(g).join());
Object.defineProperty(g, "got", { get() { return this === g; }, configurable: true });
Object.defineProperty(g, "put", { set(value: unknown) { (this as Record<string, unknown>).kept = value; }, configurable: true });
g.put = 8;
console.log(g.got, delete g.got, g.got, g.kept, delete g.kept, delete g.put);
const refused = (run: () => unknown): string => { "use strict"; try { return String(run()); } catch (error) { return (error as Error).name; } };
console.log(refused(() => delete g.k), g.k, refused(() => Object.defineProperty(g, "k", { value: 1, enumerable: false })));
Object.defineProperties(g, { a: { value: 1 }, b: { value: 2, enumerable: true } });
console.log(g.a, g.b, Object.keys(g).join());
Object.freeze(g);
console.log(refused(() => Object.defineProperty(g, "late", { value: 1 })), refused(() => delete g.b));
export {};
