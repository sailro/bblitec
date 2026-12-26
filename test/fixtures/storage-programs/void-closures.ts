// Closures held together of which some give nothing.
let acc = 0;
const say: (() => void)[] = [() => { acc += 1; }, () => { acc += 2; }];
function last(at: number): void { return say[at % 2]!(); }
for (let i = 0; i < 4; i++) { const r = last(i); console.log(acc, String(r)); }
const mixed: ((x: number) => unknown)[] = [(x) => { acc += x; }, (x) => x * 2, () => null];
for (const m of mixed) console.log(String(m(3)));
const kept: ((x: number) => number | undefined)[] = [(x) => x, () => undefined];
for (const k of kept) console.log(k(5) ?? "none");
const nulls: ((x: number) => number | null)[] = [(x) => x, () => null];
for (const k of nulls) console.log(k(5) === null, k(1));
const dropped: ((x: number) => number | null)[] = [(x) => (acc += x), () => null];
for (const k of dropped) k(5);
console.log(acc);
