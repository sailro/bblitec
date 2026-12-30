// `new Array(n)` and `Array(n)` make holes, whatever the elements are.
// By the kind of element.
{
    const n: number[] = new Array(3);
    console.log(n.length, n[0] === undefined, 0 in n, n.join("-"), JSON.stringify(n), Object.keys(n).length);
    const s = new Array<string>(2);
    console.log(s.length, s[0] === undefined, 0 in s, s.join("-"), JSON.stringify(s));
    const b = new Array<boolean>(2);
    console.log(b.length, b[0] === undefined, 0 in b, JSON.stringify(b));
    const g = new Array<bigint>(2);
    console.log(g.length, g[0] === undefined, 0 in g, g.join("-"));
    const r = new Array<number[]>(2);
    console.log(r.length, r[0] === undefined, 0 in r, JSON.stringify(r));
    const o = new Array<{ a: number }>(2);
    console.log(o.length, o[0] === undefined, 0 in o, JSON.stringify(o));
    const m = Array<number>(3);
    console.log(m.length, m[0] === undefined, 0 in m, m.map((x) => x + 1).length, [...m].length, m.fill(0).join());
    let count = 0;
    new Array<number>(4).forEach(() => { count++; });
    console.log(count, new Array<number>(2).concat([1]).length, Array.from(new Array<number>(2), (_, i) => i).join());
    const k: number[] = new Array(3);
    for (let i = 0; i < 3; i++) k[i] = i;
    console.log(k.join(), JSON.stringify(k), k.reduce((x, y) => x + y, 0));
}
// Filled later, in part or not at all.
{
    const c: number[] = new Array(3);
    c[1] = 5;
    c[0]! += 1;
    console.log(c.join(), c[2]! + 1, String(c[2]));
    const grid: number[][] = Array.from({ length: 2 }, () => new Array(2));
    console.log(JSON.stringify(grid));
    const t: (string | null)[] = new Array(2);
    console.log(t[0] === null, t[0] === undefined, JSON.stringify(t));
}
// Copied, mapped, spread and filled.
{
    let count = 0;
    new Array<number>(4).forEach(() => { count++; });
    console.log(count, new Array<number>(2).concat([1]).length, Array.from(new Array<number>(2), (_, i) => i).join());
    const g = [1, 2, 3].map((v) => (v > 1 ? v : undefined)) as number[];
    console.log([...g].length);
}

// An element asserted present of an array made of holes gives the undefined
// it finds to a local, a parameter, a field and a result.
const labels: string[] = new Array(3);
labels[2] = "z";
const suffixed = (text: string): string => text + "!";
const labelAt = (index: number): string => labels[index]!;
class Tag {
    text: string;
    constructor(text: string) {
        this.text = text;
    }
}
let latest = "a";
for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!;
    const copy = label;
    latest = copy;
    if (!label) console.log("none", label === undefined, String(label));
    else console.log(label, latest);
    console.log(suffixed(labels[i]!), labelAt(i) === undefined, copy + "x");
    const field = { text: labels[i]! };
    const tag = new Tag(labels[i]!);
    console.log(field, field.text === undefined, tag.text === undefined);
    const chosen = i < 2 ? labels[i]! : "last";
    console.log(`${chosen}`, latest === "z");
}
const lit: boolean[] = new Array(3);
lit[0] = true;
let score = 0;
for (let i = 0; i < 3; i++) {
    const on = lit[i]!;
    if (on) score++;
    else score += 10;
}
console.log(score, lit);
const amounts: number[] = new Array(3);
amounts[1] = 4;
for (let i = 0; i < 3; i++) {
    const amount = amounts[i]!;
    if (amount === undefined) amounts[i] = i * 2;
    else console.log(amount);
}
const table: number[][] = new Array(3);
for (let i = 0; i < 3; i++) {
    let row = table[i]!;
    if (!row) {
        row = [];
        table[i] = row;
    }
    row.push(i);
}
console.log(amounts, table);
