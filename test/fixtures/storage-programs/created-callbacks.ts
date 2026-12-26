interface R {
    id: number;
    w: number[];
}
const rows: R[] = [
    { id: 3, w: [1] },
    { id: 1, w: [2, 3] },
    { id: 2, w: [] },
];
class Order {
    asc = 1;
    readonly less = (a: R, b: R): number => (a.id - b.id) * this.asc;
    sorted(list: R[]): R[] {
        return [...list].sort(this.less);
    }
}
function run(pred: (r: R) => boolean, list = rows): number {
    return list.filter(pred).length;
}
function outer(k: number): string {
    const by = (r: R): number => r.id * k;
    const at = (r: R, i: number): string => `${r.id}:${i * k}`;
    const add = (s: number, r: R): number => s + r.id * k;
    const each = (r: R): void => {
        r.w.push(k);
    };
    rows.forEach(each);
    return (
        rows.map(by).join() +
        rows.map(at).join() +
        rows.reduce(add, 0) +
        rows.some(big) +
        rows.find(big)?.id +
        rows.findIndex(big)
    );
}
function big(r: R): boolean {
    return r.id > 2;
}
const o = new Order();
console.log(
    o.sorted(rows).map(idOf).join(),
    run(big),
    run((r) => r.id < 3),
    outer(4),
    rows[0]!.w.length,
);
o.asc = -1;
console.log(
    o.sorted(rows).map(idOf).map(twice).join(),
    Array.from(new Set([3, 4]), twice).join(),
);
function idOf(r: R): number {
    return r.id;
}
function twice(n: number): number {
    return n * 2;
}
console.log(
    [1, NaN].every(Number.isFinite),
    [0, 1, 2].filter(Boolean).length,
    ["1", "x"].map(Number).join(),
    [1, 2].map(String).join("-"),
    ["10", "10", "10"].map(parseInt).join(),
    [[1], 2].filter(Array.isArray).length,
    [1.5, 2.5].map(Math.floor).join(),
);
let pick: (r: R) => boolean = big;
const flip = (): void => {
    pick = (r) => r.id < 3;
};
console.log(rows.filter(pick).length);
flip();
console.log(rows.filter(pick).length);
const table: Record<string, (r: R) => number> = {
    a: idOf,
    b: (r) => r.w.length,
};
for (const key of Object.keys(table)) console.log(rows.map(table[key]!).join());
const maybe: R[] | undefined = rows.length > 5 ? undefined : rows;
console.log(
    maybe?.map(idOf).length,
    maybe?.filter(o.sorted(rows).length ? big : (r) => r.id === 9).length,
);
const seen: string[] = [];
const note = (v: number, k: string): void => {
    seen.push(k + v);
};
new Map([
    ["a", 1],
    ["b", 2],
]).forEach(note);
new Set([5]).forEach((n) => seen.push(String(n)));
console.log(seen.join());
const wide = (n: number, i = 7): number => n + i;
const narrow: (n: number) => number = wide;
console.log([10, 20].map(narrow).join(), [10, 20].map(wide).join());
const asyncs = [1, 2].map(later);
async function later(n: number): Promise<number> {
    await null;
    return n * 3;
}
void Promise.all(asyncs).then((all) => console.log(all.join()));

export {};
