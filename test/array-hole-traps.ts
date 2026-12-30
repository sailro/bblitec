/**
 * Programs that store past the end of `rows`, or of an array they give it,
 * after something a proof that its slots are full could overlook: what is
 * evaluated between, what a library operation runs, what another name or
 * another call of a function changes.
 */
const HOLE_TRAPS: Readonly<Record<string, string>> = {
    "other list's length grows (push)": `
const others: number[] = [1];
const row = rows[others.length];
others.push(1, 2, 3, 4);
if (row) rows[others.length] = r(9);`,
    "other list's length grows (call)": `
const others: number[] = [1];
const more = (): void => { others.push(1, 2, 3, 4); };
const row = rows[others.length];
more();
if (row) rows[others.length] = r(9);`,
    "map callback lengthens its receiver": `
const xs = [1, 2];
rows = xs.map((x) => { if (xs.length < 9) xs.push(x); return r(x); });
rows[xs.length] = r(5);`,
    "spread then push": `
const xs = [1, 2];
const all = [...xs, xs.push(5), xs.push(6)];
rows = all.map((x) => r(x));
rows[xs.length + 3] = r(5);`,
    "spread then push, direct": `
const xs = [r(1)];
const grow = (): Row => { xs.push(r(5), r(6), r(7)); return r(8); };
rows = [...xs, grow()];
rows[xs.length + 1] = r(5);`,
    "new Array(n).fill moved n": `
let n = 2;
const next = (): Row => { n += 5; return r(n); };
rows = new Array<Row>(n).fill(next());
rows[n] = r(5);`,
    "new Array(n).fill.map moved n": `
let n = 2;
rows = new Array<number>(n).fill(0).map(() => r(n++));
rows[n + 0] = r(5);
rows[n + 1] = r(6);`,
    "find visits past a shortened end": `
const fixed = [r(1), r(2), r(3)];
fixed.find((row, i) => { if (i === 2) fixed[i] = r(9); else fixed.length = 0; return false; });
rows = fixed;`,
    "callback named calls itself": `
const fixed = [r(1), r(2), r(3)];
fixed.forEach(function again(row, i): void { if (i < 3) again(row, 9); else if (i === 9) fixed[i] = row; });
rows = fixed;`,
    "break through a finally that shortens": `
for (;;) { try { if (rows[2]) break; } finally { rows.length = 0; } }
rows[2] = r(4);`,
    "continue through a finally that shortens": `
let k = 0; let was = false;
while (k++ < 2) {
    if (was) { rows[2] = r(7); break; }
    was = true;
    try { if (rows[2]) continue; } finally { rows.length = 0; }
}`,
    "labeled break through a finally": `
out: { try { if (rows[2]) break out; } finally { rows.length = 0; } }
rows[2] = r(4);`,
    "own length compared then push": `
const n = rows.length;
if (rows.length <= n) { rows.push(r(4)); rows[rows.length + 1] = r(6); }`,
    "own length stored twice": `
rows[rows.length] = r(4);
rows[rows.length + 1] = r(5);`,
    "alias length": `
const b = rows;
if (b.length <= rows.length) { rows[b.length] = r(4); rows[b.length + 1] = r(5); }`,
    "default parameter gives another index": `
let n = 0;
const idx = (k = n++ * 4): number => k;
if (rows[idx()]) rows[idx()] = r(9);`,
    "default parameter gives another list": `
const lists = [[r(1), r(2), r(3)], [] as Row[]];
let n = 0;
const all = (list = lists[n++]!): Row[] => list;
if (all()[2]) all()[2] = r(5);
rows = lists[1]!;`,
    "toString in a template": `
class Cut { toString(): string { rows.length = 0; return "c"; } }
const c = new Cut();
if (rows[2]) { const s = \`\${c}\`; rows[2] = r(s.length); }`,
    "generator run by Array.from": `
function* gen(): Generator<number> { rows.length = 0; yield 1; }
const it = gen();
rows.push(r(1), r(1), r(1));
if (rows[2]) { const a = Array.from(it); rows[2] = r(a.length); }`,
    "generator run by new Set": `
function* gen(): Generator<number> { rows.length = 0; yield 1; }
const it = gen();
if (rows[2]) { const a = new Set(it); rows[2] = r(a.size); }`,
    "generator run by a spread argument": `
function* gen(): Generator<number> { rows.length = 0; yield 1; }
const it = gen();
if (rows[2]) { const a = Math.max(...it); rows[2] = r(a); }`,
    "generator run by destructuring": `
function* gen(): Generator<number> { rows.length = 0; yield 1; }
const it = gen();
if (rows[2]) { const [a] = it; rows[2] = r(a ?? 0); }`,
    "field initializer without constructor": `
class C { n = cut(); }
if (rows[2]) { const c = new C(); rows[2] = r(c.n); }`,
    "base constructor": `
class A { n: number; constructor() { this.n = cut(); } }
class B extends A {}
if (rows[2]) { const c = new B(); rows[2] = r(c.n); }`,
    "base field": `
class A { n = cut(); }
class B extends A { m = 2; }
if (rows[2]) { const c = new B(); rows[2] = r(c.n); }`,
    "static getter": `
class S { static get n(): number { return cut(); } }
if (rows[2]) { const n = S.n; rows[2] = r(n); }`,
    "getter run by an object spread": `
const lit = { get n(): number { return cut(); } };
if (rows[2]) { const c = { ...lit }; rows[2] = r(c.n); }`,
    "getter run by Object.values": `
const lit = { get n(): number { return cut(); } };
if (rows[2]) { const c = Object.values(lit); rows[2] = r(c.length); }`,
    "getter run by JSON.stringify": `
const lit = { get n(): number { return cut(); } };
if (rows[2]) { const c = JSON.stringify(lit); rows[2] = r(c.length); }`,
    "getter run by Object.assign": `
const lit = { get n(): number { return cut(); } };
if (rows[2]) { const c = Object.assign({ m: 1 }, lit); rows[2] = r(c.m); }`,
    "getter run by destructuring": `
const lit = { get n(): number { return cut(); } };
if (rows[2]) { const { n } = lit; rows[2] = r(n); }`,
    toJSON: `
const lit = { toJSON(): string { rows.length = 0; return "x"; } };
if (rows[2]) { const c = JSON.stringify(lit); rows[2] = r(c.length); }`,
    "getter through an optional chain": `
const lit: { readonly n: number } | undefined = { get n(): number { return cut(); } };
if (rows[2]) { const n = lit?.n ?? 0; rows[2] = r(n); }`,
    "closure of another this": `
class Grid {
    rows: Row[] = [];
    back(at: number): () => void { return () => { this.rows.length = at; }; }
    tried(other: Grid): void {
        const at = this.rows.length;
        this.rows.push(r(4));
        run(other.back(at));
    }
}
const run = (each: () => void): void => { each(); };
const a = new Grid(); const b = new Grid();
a.rows.push(r(1), r(2)); a.tried(b);
rows = b.rows;`,
    "method given as a closure": `
const run = (each: () => void): void => { each(); };
class Grid {
    rows: Row[] = [];
    tried(other: Grid): void {
        const at = this.rows.length;
        run(function (): void { other.rows.length = at; });
    }
}
const a = new Grid(); const b = new Grid();
a.rows.push(r(1), r(2)); a.tried(b);
rows = b.rows;`,
    "closure of an earlier call": `
let kept: (() => void) | undefined;
const run = (each: () => void): void => { each(); };
const step = (n: number): void => {
    const at = rows.length;
    const back = (): void => { rows.length = at; };
    if (!kept) kept = back;
    run(back);
};
step(1); rows.length = 1; kept!();`,
    "recursion changes the list": `
const step = (deep: number): void => {
    const row = rows[2];
    if (deep > 0) { step(deep - 1); rows.length = 0; return; }
    if (row) rows[2] = row;
};
const twice = (deep: number): void => { if (rows[2]) { if (deep) { step(1); twice(0); } rows[2] = r(1); } };
twice(1);`,
    "setter that moves": `
class Box { #at = 0; get at(): number { return this.#at; } set at(v: number) { this.#at = v * 4; } }
const box = new Box();
box.at = 1;
if (rows[1]) rows[box.at] = r(1);`,
    "setter that moves, stored length": `
class Box { at0 = 0; get at(): number { return this.at0; } set at(v: number) { this.at0 = v * 4; } }
const box = new Box();
const n = rows.length;
box.at = n;
rows[box.at] = r(1);`,
    "assignment inside the index": `
let at = 1;
if (rows[at]) rows[(at = 6)] = r(1);`,
    "assignment inside the value": `
let at = 1;
if (rows[at]) { rows[at] = r((at = 6)); rows[at] = r(2); }`,
    "update twice": `
let at = 1;
if (rows[at]) { rows[at++] = r(at++); rows[at++] = r(3); rows[at] = r(4); }`,
    "list replaced in the object": `
let at = 1;
const swap = (): Row[] => (rows = []);
if (rows[at]) swap()[at] = r(1);`,
    "logical assignment": `
let at: number | undefined;
at ??= 6;
if (rows[1]) rows[at] = r(1);`,
    "or gives another element": `
const row = rows[7] ?? r(1);
if (row) rows[7] = row;`,
    "local given again under a condition": `
let row: Row | undefined = rows[7];
if (!row) row = r(2);
if (row) rows[7] = row;`,
    "switch falls through a shortening": `
const kind: number = rows.length;
if (rows[2]) switch (kind) { case 3: rows.length = 0; case 4: rows[2] = r(1); }`,
    "shortened in a loop's update": `
for (let i = 2; i > 0; rows.length = 0, i--) if (i === 1) rows[1] = r(1); else if (rows[2]) rows[1] = r(2);`,
    "shortened in a test": `
if (rows[2] && cut()) rows[2] = r(1);`,
    "shortened between and": `
const n = 2;
if (n < rows.length && (rows.pop(), true) && (rows.pop(), true)) rows[n] = r(1);`,
    "conditional shortens on one side": `
const c = rows.length > 1;
if (rows[2]) { const v = c ? cut() : 2; rows[2] = r(v); }`,
    "list held by another name shortened": `
const b = rows;
if (rows[2]) { b.pop(); b.pop(); rows[2] = r(1); }`,
    "list held in an object shortened": `
const box = { list: rows };
if (rows[2]) { box.list.splice(0); rows[2] = r(1); }`,
    "splice that adds fewer": `
if (rows[2]) { rows.splice(0, 3, r(1)); rows[2] = r(1); }`,
    "sort callback shortens": `
const xs = [2, 1];
if (rows[2]) { xs.sort((a, b) => { rows.length = 0; return a - b; }); rows[2] = r(1); }`,
    awaited: `
const go = async (): Promise<void> => {
    if (rows[2]) { await Promise.resolve(); rows[2] = r(1); }
};
const p = go(); rows.length = 0; await p;`,
    "for-of body shortened by the generator": `
function* gen(): Generator<number> { yield 1; rows.length = 0; yield 2; }
let had = false;
for (const x of gen()) { if (x === 2) { if (had) rows[2] = r(1); } else had = rows[2] !== undefined; }`,
    "held test of a constant index in a loop": `
for (let i = 0; i < 2; i++) {
    const before = rows[2];
    const there = before !== undefined;
    if (i === 0) { rows.length = 0; }
    if (there) rows[2] = r(1);
}`,
    "fraction then below": `
const xs: number[] = [];
let j = 5; j -= 1;
if (rows.length < j) rows[j] = r(1);`,
    "not less, of a value that may be NaN": `
const n = Number("x");
if (!(n > rows.length)) { const m = n || 9; if (!(n > rows.length)) rows[m] = r(1); }`,
    delete: `
if (rows[1]) delete rows[1];`,
    "callback of Array.from cuts": `
if (rows[2]) { const a = Array.from({ length: 2 }, () => cut()); rows[2] = r(a.length); }`,
    "replace callback cuts": `
if (rows[2]) { const a = "ab".replace(/a/, () => \`\${cut()}\`); rows[2] = r(a.length); }`,
    "callback held in an object given": `
interface Hooks { done(): void }
const call = (hooks: Hooks): void => { hooks.done(); };
if (rows[2]) { call({ done: () => { rows.length = 0; } }); rows[2] = r(1); }`,
    "bound closure": `
const f = cut.bind(undefined);
if (rows[2]) { f(); rows[2] = r(1); }`,
    "throw caught after a shortening in an argument": `
const bad = (n: number): never => { throw new Error(String(n)); };
if (rows[2]) { try { bad(cut()); } catch { rows[2] = r(1); } }`,
    "return in a finally's try": `
const go = (): void => { if (rows[2]) { try { cut(); return; } finally { rows[2] = r(1); } } };
go();`,
    "const, past the end": `
const fixed = [r(1), r(2)]; fixed[3] = r(3); rows = fixed;`,
    "const, at the end": `
const fixed = [r(1), r(2)]; fixed[2] = r(3); rows = fixed;`,
    "const, popped through call": `
const fixed = [r(1), r(2), r(3)]; Array.prototype.pop.call(fixed); Array.prototype.pop.call(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, popped through a bound method": `
const fixed = [r(1), r(2), r(3)]; const pop = fixed.pop.bind(fixed); pop(); pop(); fixed[3] = r(3); rows = fixed;`,
    "const, popped through Reflect.apply": `
const fixed = [r(1), r(2), r(3)]; Reflect.apply(fixed.pop, fixed, []); Reflect.apply(fixed.pop, fixed, []); fixed[3] = r(3); rows = fixed;`,
    "const, spliced through apply": `
const fixed = [r(1), r(2), r(3)]; Array.prototype.splice.apply(fixed, [0, 2]); fixed[3] = r(3); rows = fixed;`,
    "const, pop taken by destructuring": `
const fixed = [r(1), r(2), r(3)]; const { pop } = fixed; pop.call(fixed); pop.call(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, pop by a computed name": `
const fixed = [r(1), r(2), r(3)]; const name = "pop" as const; fixed[name](); fixed[name](); fixed[3] = r(3); rows = fixed;`,
    "const, pop by a name chosen at run time": `
const fixed = [r(1), r(2), r(3)]; const names = ["pop", "shift"] as const; for (const name of names) fixed[name](); fixed[3] = r(3); rows = fixed;`,
    "const, pop read by a name chosen at run time": `
const fixed = [r(1), r(2), r(3)]; const names = ["pop", "shift"] as const; for (const name of names) { const cut = fixed[name]; cut.call(fixed); } fixed[3] = r(3); rows = fixed;`,
    "const, pop held in a table": `
const fixed = [r(1), r(2), r(3)]; const table = { cut: fixed.splice }; table.cut.call(fixed, 0, 2); fixed[3] = r(3); rows = fixed;`,
    "const, pop of an unknown value": `
const fixed = [r(1), r(2), r(3)]; const any: any = fixed; any.pop(); any.pop(); fixed[3] = r(3); rows = fixed;`,
    "const, pop through a function of any": `
const fixed = [r(1), r(2), r(3)]; const less = (list: any): void => { list.pop(); }; less(fixed); less(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, pop through a generic": `
const fixed = [r(1), r(2), r(3)]; const less = <T,>(list: T[]): void => { list.pop(); }; less(fixed); less(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, pop through an interface": `
interface Stack<T> { pop(): T | undefined } const fixed = [r(1), r(2), r(3)]; const stack: Stack<Row> = fixed; stack.pop(); stack.pop(); fixed[3] = r(3); rows = fixed;`,
    "const, pop after JSON": `
const fixed = JSON.parse('[{"id":1},{"id":2},{"id":3}]') as Row[]; fixed.pop(); fixed.pop(); fixed[3] = r(3); rows = fixed;`,
    "const, pop in a class": `
class Stack { constructor(readonly list: Row[]) {} cut(): void { this.list.pop(); } } const fixed = [r(1), r(2), r(3)]; const stack = new Stack(fixed); stack.cut(); stack.cut(); fixed[3] = r(3); rows = fixed;`,
    "const, pop through a Map": `
const fixed = [r(1), r(2), r(3)]; const by = new Map([[1, fixed]]); by.get(1)!.pop(); by.get(1)!.pop(); fixed[3] = r(3); rows = fixed;`,
    "const, length by a string key": `
const fixed = [r(1), r(2), r(3)]; fixed["length"] = 1; fixed[3] = r(3); rows = fixed;`,
    "const, length by a held key": `
const fixed = [r(1), r(2), r(3)]; const key = "length" as const; fixed[key] = 1; fixed[3] = r(3); rows = fixed;`,
    "const, length destructured into": `
const fixed = [r(1), r(2), r(3)]; [fixed.length] = [1]; fixed[3] = r(3); rows = fixed;`,
    "const, length destructured into, object": `
const fixed = [r(1), r(2), r(3)]; ({ n: fixed.length } = { n: 1 }); fixed[3] = r(3); rows = fixed;`,
    "const, length a loop's target": `
const fixed = [r(1), r(2), r(3)]; for (fixed.length of [2, 1]) ; fixed[3] = r(3); rows = fixed;`,
    "const, length grown by +=": `
const fixed = [r(1), r(2)]; fixed.length += 2; rows = fixed;`,
    "const, length grown by ++": `
const fixed = [r(1), r(2)]; fixed.length++; rows = fixed;`,
    "const, length less by --": `
const fixed = [r(1), r(2), r(3)]; fixed.length--; fixed.length--; fixed[3] = r(3); rows = fixed;`,
    "const, length by &&=": `
const fixed = [r(1), r(2), r(3)]; fixed.length &&= 1; fixed[3] = r(3); rows = fixed;`,
    "const, length by Reflect.set": `
const fixed = [r(1), r(2), r(3)]; Reflect.set(fixed, "length", 1); fixed[3] = r(3); rows = fixed;`,
    "const, length by defineProperty": `
const fixed = [r(1), r(2), r(3)]; Object.defineProperty(fixed, "length", { value: 1 }); fixed[3] = r(3); rows = fixed;`,
    "const, length by assign": `
const fixed = [r(1), r(2), r(3)]; Object.assign(fixed, { length: 1 }); fixed[3] = r(3); rows = fixed;`,
    "const, element by assign": `
const fixed = [r(1), r(2)]; Object.assign(fixed, { 4: r(4) }); rows = fixed;`,
    "element destructured into": `
const fixed = [r(1), r(2)]; [fixed[4]] = [r(4)]; rows = fixed;`,
    "element destructured into, object": `
const fixed = [r(1), r(2)]; ({ a: fixed[4] } = { a: r(4) }); rows = fixed;`,
    "element destructured into, rest": `
const lists: Row[][] = [[r(1)]]; [, ...lists[3]!] = [r(4), r(5)] as never; rows = lists as never;`,
    "element a loop's target": `
const fixed = [r(1), r(2)]; for (fixed[4] of [r(4)]) ; rows = fixed;`,
    "element by a string key": `
const fixed = [r(1), r(2)]; const key = "4"; (fixed as unknown as Record<string, Row>)[key] = r(4); rows = fixed;`,
    "element by a key of another": `
const fixed = [r(1)]; const other = [1, 2, 3, 4]; for (const key in other) if (key === "3") fixed[key as unknown as number] = r(4); rows = fixed;`,
    "deleted in a frozen name": `
const fixed = [r(1), r(2)]; delete fixed["1" as unknown as number]; rows = fixed;`,
    "deleted by Reflect": `
const fixed = [r(1), r(2)]; Reflect.deleteProperty(fixed, 0); rows = fixed;`,
    "var of an earlier turn, length": `
const lists = [[r(1), r(2), r(3), r(4)], [r(1)]]; for (var i = 0; i < 2; i++) { var list = lists[i]!; if (i === 1) list[n!] = r(9); var n: number | undefined = list.length; } rows = lists[1]!;`,
    "var of an earlier turn, made": `
for (var i = 3; i > 0; i -= 2) { if (i === 1) { } var m = i; var made = new Array<Row>(m).fill(r(0)); } rows = made!; rows[3] = r(2);`,
    "var made before its length": `
const all: Row[][] = []; for (let i = 0; i < 2; i++) { var size = i === 0 ? 1 : 5; if (i === 1) list2![size] = r(7); var list2: Row[] | undefined = new Array<Row>(size).fill(r(0)); all.push(list2); } rows = all[0]!;`,
    "const of another turn through a closure": `
const back: ((at: number) => void)[] = []; const all: Row[][] = []; for (const size of [1, 4]) { const list = new Array<Row>(size).fill(r(0)); all.push(list); back.push((at) => { list[at] = r(8); }); } back[0]!(3); rows = all[0]!;`,
    "const length of an outer call": `
const all: Row[][] = []; const go = (deep: number, size: number, given?: Row[]): void => { const list = new Array<Row>(size).fill(r(0)); all.push(list); if (deep > 0) go(deep - 1, 1, list); if (given) list[given.length] = r(5); }; go(1, 4); rows = all[1]!;`,
    "loop to its length, counted in the body": `
const fixed = [r(1), r(2)]; for (let i = 0; i < fixed.length; i++) { i += 3; fixed[i] = r(4); break; } rows = fixed;`,
    "loop to its length, stepped by two": `
const fixed = [r(1), r(2), r(3)]; let last = (): void => {}; for (let i = 0; i < fixed.length; i++, i++) { last = () => { fixed[i + 1] = r(4); }; } last(); last = () => {}; rows = fixed;`,
    "loop index used after it": `
const fixed = [r(1), r(2)]; let i = 0; for (; i < fixed.length; i++, i++) ; fixed[i + 1] = r(4); rows = fixed;`,
    "loop index stepped by two, used in the update": `
const fixed = [r(1), r(2), r(3)]; for (let i = 0; i < fixed.length; i++, i++, fixed.length < 6 && (fixed[i] = r(4))) ; rows = fixed;`,
    "loop to the length of another list": `
const fixed = [r(1)]; const other = [1, 2, 3, 4]; for (let i = 0; i < other.length; i++) if (i === 3) fixed[i] = r(4); rows = fixed;`,
    "loop to a length read before the array is another": `
let fixed = [r(1), r(2), r(3), r(4)]; const was = fixed; for (let i = 0; i < was.length; i++) { if (i === 2) fixed = [r(0)]; if (i === 3) fixed[i] = r(4); } rows = fixed;`,
    "counted down from its length, then up": `
const fixed = [r(1), r(2)]; let i = fixed.length; i--; i++; i++; fixed[i] = r(4); rows = fixed;`,
    "counted down from another": `
const fixed = [r(1)]; const other = [1, 2, 3, 4]; let i = other.length - 1; i--; fixed[i] = r(4); rows = fixed;`,
    "a constant less a negative": `
const fixed = [r(1), r(2)]; fixed[fixed.length - -2] = r(4); rows = fixed;`,
    "a length plus one": `
const fixed = [r(1), r(2)]; fixed[fixed.length + 1] = r(4); rows = fixed;`,
    "at the length of a shorter copy": `
const fixed = [r(1), r(2), r(3)]; const less = fixed.slice(0, 1); less[fixed.length] = r(4); rows = less;`,
    "at the made length of a cut": `
const n = 4; const made = new Array<Row>(n).fill(r(1)); const less = made.slice(2); less[n] = r(4); rows = less;`,
    "filled in part": `
rows = new Array<Row>(4).fill(r(1), 1);`,
    "filled from an end": `
rows = new Array<Row>(4).fill(r(1), 0, 2);`,
    "never filled": `
rows = new Array<Row>(3);`,
    "called Array": `
rows = Array(3) as Row[];`,
    "Array.from of a length": `
rows = Array.from({ length: 3 }) as Row[];`,
    "a copy of holes": `
const made = new Array<Row>(3); made[1] = r(1); rows = made.slice();`,
    "holes joined": `
const made = new Array<Row>(3); rows = [r(1)].concat(made);`,
    "holes reversed": `
const made = new Array<Row>(3); made[1] = r(1); rows = made.reverse();`,
    "holes sorted": `
const made = new Array<Row>(3); made[2] = r(1); rows = made.sort((a, b) => a.id - b.id);`,
    "holes mapped": `
const made = new Array<Row>(3); made[2] = r(1); rows = made.map((x) => x);`,
    "holes spliced out": `
const made = new Array<Row>(3); made[2] = r(1); rows = made.splice(0, 2);`,
    "holes copied within": `
const made = [r(1), r(2), r(3)]; made.length = 5; made.copyWithin(0, 3); rows = made;`,
    "holes cloned": `
const made = new Array<Row>(3); made[2] = r(1); rows = structuredClone(made);`,
    "holes through a frozen list": `
const made = new Array<Row>(3); made[2] = r(1); rows = Object.freeze(made) as Row[];`,
    "holes through a field": `
const box = { list: [r(1)] }; box.list[4] = r(4); rows = box.list;`,
    "holes through a Map": `
const by = new Map<string, Row[]>([["a", [r(1)]]]); by.get("a")![3] = r(2); rows = by.get("a")!;`,
    "holes through a callback": `
const lists = [[r(1)], [r(2)]]; lists.forEach((list, i) => { list[i * 3] = r(4); }); rows = lists[1]!;`,
    "holes of a rest": `
const rest = (...given: Row[]): Row[] => given; const list = rest(r(1)); list[3] = r(2); rows = list;`,
    "holes of a split's kind": `
const list = Array.of(r(1), r(2)); list[4] = r(2); rows = list;`,
    "holes of a filtered list": `
const list = [r(1), r(2)].filter((x) => x.id > 1); list[2] = r(2); rows = list;`,
    "holes at a constant in a filtered list": `
const list = [r(1), r(2), r(3)].filter((x) => x.id > 2); list[2] = r(2); rows = list;`,
    "holes at a constant in a spread": `
const none: Row[] = []; const list = [...none, r(1)]; list[2] = r(2); rows = list;`,
    "holes in a literal grown": `
const list: Row[] = []; list.push(r(1)); list[1] = r(1); list[3] = r(2); rows = list;`,
    "literal at its own end, twice": `
const list: Row[] = []; const put = (at: number): void => { list[at] = r(at); }; put(0); put(2); rows = list;`,
    "a literal's constant in a loop": `
const make = (): Row[] => []; const list = make(); list[1] = r(1); rows = list;`,
    "a length held, of a list cut by a callback": `
const fixed = [r(1), r(2), r(3)]; const n = fixed.length; [1].forEach(() => { fixed.length = 0; }); fixed[n] = r(1); rows = fixed;`,
    "a list given as arguments": `
const go = (list: Row[], at: number): void => { list[at] = r(1); }; const fixed = [r(1)]; go(fixed, 3); rows = fixed;`,
    "unsigned index": `
const fixed = [r(1), r(2)]; fixed[fixed.length >>> 0 | 4] = r(1); rows = fixed;`,
    "const, popped by a name of any": `
const fixed = [r(1), r(2), r(3)]; const any: any = fixed; const name: string = "pop"; any[name](); any[name](); fixed[3] = r(3); rows = fixed;`,
    "const, popped by a key of a type parameter": `
const fixed = [r(1), r(2), r(3)]; const named = <T, K extends keyof T>(of: T, key: K): T[K] => of[key]; const pop = named(fixed, "pop"); pop.call(fixed); pop.call(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, popped by a joined name": `
const fixed = [r(1), r(2), r(3)]; const name = ["p", "op"].join("") as "pop"; const pop = fixed[name]; pop.call(fixed); pop.call(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, popped by an own field of that name": `
const fixed = [r(1), r(2), r(3)]; const tools = { shift: fixed.pop.bind(fixed) }; tools.shift(); tools.shift(); fixed[3] = r(3); rows = fixed;`,
    "const, popped by one of two functions": `
const fixed = [r(1), r(2), r(3)]; function step(this: Row[]): Row | undefined { return this[0]; } const run = fixed.length > 1 ? fixed.pop : step; run.call(fixed); run.call(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, popped by an unknown asserted a function": `
const fixed = [r(1), r(2), r(3)]; const none: Row[] = []; const at = (of: object, key: string): unknown => (of as Record<string, unknown>)[key]; const run = at(none, "pop") as () => void; run.call(fixed); run.call(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, popped by an unknown found a function": `
const fixed = [r(1), r(2), r(3)]; const found: unknown = (fixed as unknown as Record<string, unknown>)["pop"]; if (typeof found === "function") { found.call(fixed); found.call(fixed); } fixed[3] = r(3); rows = fixed;`,
    "const, popped by a callback given its this": `
const fixed = [r(1), r(2), r(3)]; [1, 2].forEach(fixed.pop, fixed); fixed[3] = r(3); rows = fixed;`,
    "const, popped by a call called": `
const fixed = [r(1), r(2), r(3)]; const { pop } = fixed; const go = pop.call.bind(pop) as (list: Row[]) => void; go(fixed); go(fixed); fixed[3] = r(3); rows = fixed;`,
    "const, popped by a held method of a tool": `
const fixed = [r(1), r(2), r(3)]; const tool = { run: fixed.pop }; tool.run.apply(fixed, []); tool.run.apply(fixed, []); fixed[3] = r(3); rows = fixed;`,
    "const, shortened through a property of unknown data": `
const fixed = [r(1), r(2), r(3)]; const keep = JSON.parse("{}"); keep.list = fixed; keep.list.pop(); keep.list.pop(); fixed[3] = r(3); rows = fixed;`,
    "const, popped on a property of unknown data": `
const fixed = [r(1), r(2), r(3)]; const keep = JSON.parse("{}"); keep.list = fixed; const { pop } = fixed; pop.call(keep.list); pop.call(keep.list); fixed[3] = r(3); rows = fixed;`,
    "const, shortened once awaited": `
const fixed = [r(1), r(2), r(3)]; const got: any = await Promise.resolve(fixed); got.length = 0; fixed[3] = r(3); rows = fixed;`,
    "this: pop.call": `
const pop = rows.pop; pop.call(rows); pop.call(rows);
rows[2] = r(1);`,
    "this: splice.apply through a table": `
const m = { take: Array.prototype.splice as (this: Row[], a: number, b: number) => Row[] }; m.take.apply(rows, [0, 2]);
rows[2] = r(1);`,
    "this: Reflect.apply": `
Reflect.apply(Array.prototype.shift, rows, []); Reflect.apply(Array.prototype.shift, rows, []);
rows[2] = r(1);`,
    "this: bound twice": `
const f = rows.pop.bind(rows); const g = f.bind(null); g(); g();
rows[2] = r(1);`,
    "this: bind given to a list": `
const fs = [rows.pop.bind(rows)]; fs[0]!(); fs[0]!();
rows[2] = r(1);`,
    "this: forEach's thisArg": `
[1, 2].forEach(Array.prototype.pop as never, rows);
rows[2] = r(1);`,
    "this: call.call": `
(Function.prototype.call as Function).call(rows.pop, rows); (Function.prototype.call as Function).call(rows.pop, rows);
rows[2] = r(1);`,
    "this: own method pops this": `
const o = { cut(this: Row[]) { this.pop(); this.pop(); } }; o.cut.call(rows);
rows[2] = r(1);`,
    "this: own method on the array": `
(rows as unknown as { cut: () => void }).cut = function (this: Row[]) { this.length = 0; }; (rows as unknown as { cut: () => void }).cut();
rows[2] = r(1);`,
    "this: held in unknown": `
const u: unknown = rows; (u as Row[]).length = 0;
rows[2] = r(1);`,
    "this: chosen method": `
const pick = (n: number) => n > 0 ? rows.pop : rows.shift; pick(1).call(rows); pick(-1).call(rows);
rows[2] = r(1);`,
    "this: keyed method": `
const k = ['po', 'p'].join('') as 'pop'; rows[k](); rows[k]();
rows[2] = r(1);`,
    "this: destructured": `
const { pop } = rows; pop.apply(rows); pop.apply(rows);
rows[2] = r(1);`,
    "this: subclass": `
class L extends Array<Row> { cut() { this.length = 0; } } const l = new L(); l.push(r(1), r(2), r(3)); rows = l; l.cut();
rows[2] = r(1);`,
    "this: given to any": `
const f: any = (x: any) => { x.length = 0; }; f(rows);
rows[2] = r(1);`,
    "this: returned by a getter": `
const o = { get list() { return rows; } }; o.list.length = 0;
rows[2] = r(1);`,
    "this: super method": `
class A { cut(x: Row[]) { x.length = 0; } } class B extends A { cut(x: Row[]) { super.cut(x); } } new B().cut(rows);
rows[2] = r(1);`,
    "this: spread to call": `
const args = [rows] as [Row[]]; rows.pop.call(...args); rows.pop.call(...args);
rows[2] = r(1);`,
    "a hole in a literal": `
rows = [r(1), , r(3)] as Row[];`,
};

/** What every trap starts from. */
const TRAP_START = `const r = (id: number): Row => ({ id });
let rows: Row[] = [r(1), r(2), r(3)];
const cut = (): number => { rows.length = 0; return 1; };`;

/** Each trap by its name, a block of its own where `Row` is declared. */
export const holeTraps: ReadonlyMap<string, string> = new Map(
    Object.entries(HOLE_TRAPS).map(([name, body]) => [
        name,
        `${TRAP_START}\n${body.trim()}`,
    ]),
);
