interface Seam {
    at: number;
    name?: string;
}
const seams: Seam[] = [{ at: 1, name: "a" }, { at: 2 }, { at: 3, name: "c" }];
const kept: (() => string)[] = [];
for (const [index, seam] of seams.entries()) {
    if (seam.at === 2) continue;
    kept.push(() => `${index}:${seam.name}`);
    if (seams.length < 5) seams.push({ at: seam.at * 10 });
}
console.log(kept.map((each) => each()).join(), seams.length);
const pairs: [number, Seam][] = [];
for (const pair of seams.entries()) pairs.push(pair);
pairs[0]![0] = 9;
console.log(pairs.map(([n, { at }]) => n + at).join());
const rows = [
    ["x", "y"],
    ["z", null],
];
let found = "";
outer: for (const [r, row] of rows.entries())
    for (const [c, cell] of row.entries()) {
        if (cell === "y") continue outer;
        if (cell === null) break outer;
        found += `${r}${c}${cell} `;
    }
console.log(found);
const first = (list: readonly number[], wanted: number): number => {
    for (const [i, value] of list.entries()) if (value === wanted) return i;
    return -1;
};
console.log(first([4, 5, 6], 6), first([], 1));
const mixed = (none: boolean): string => {
    let text = "";
    for (const [i, each] of (none ? [null] : seams).entries())
        text += `${i}${each ? each.at : "-"}`;
    return text;
};
console.log(mixed(true), mixed(false));
function* counted(list: string[]): Generator<string> {
    for (const [i, each] of list.entries()) yield each.repeat(i + 1);
}
console.log([...counted(["p", "q"])].join());
const iterator = ["m", "n"].entries();
iterator.next();
for (const [i, each] of iterator) console.log(i, each);
export {};
