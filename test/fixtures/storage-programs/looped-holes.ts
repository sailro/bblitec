// A loop, a callback and a search are given undefined for an empty slot.
// Entries, values and searches, by the kind of element.
{
    const a: string[] = ["a"];
    a[2] = "c";
    for (const [i, x] of a.entries()) console.log(i, x === undefined, x);
    for (const x of a) console.log(x === undefined, typeof x);
    console.log(a.find((x) => x === undefined), a.findIndex((x) => x === undefined), a.find((x) => typeof x === "undefined"), a.findIndex((x) => !x));
    const b: boolean[] = [true];
    b[2] = false;
    for (const [i, x] of b.entries()) console.log(i, x === undefined, x);
    console.log(b.find((x) => x === undefined), b.findIndex((x) => x === undefined), b.findIndex((x) => x === false));
    const o: { v: number }[] = [{ v: 1 }];
    o[2] = { v: 3 };
    for (const [i, x] of o.entries()) console.log(i, x === undefined, x?.v);
    console.log(o.find((x) => x === undefined), o.findIndex((x) => x === undefined), o.findIndex((x) => x?.v === 3));
    const r: number[][] = [[1]];
    r[2] = [3];
    for (const [i, x] of r.entries()) console.log(i, x === undefined, x?.length);
    console.log(r.find((x) => x === undefined), r.findIndex((x) => x === undefined));
}
// Entries of numbers.
{
    const a: number[] = [1];
    a[2] = 3;
    const seen: string[] = [];
    for (const [i, x] of a.entries()) seen.push(`${i}${x}`);
    for (const e of a.entries()) seen.push(String(e[1] === undefined));
    for (const v of a.values()) seen.push(String(v === undefined));
    for (const v of [...a.values()]) seen.push(String(v));
    for (const v of [...a.entries()]) seen.push(String(v[1]));
    a.forEach((x, i) => seen.push(`${i}${x}`));
    console.log(seen.join());
}
// Lists.
{
    const r: number[][] = [[1]];
    r[2] = [3];
    for (const [i, x] of r.entries()) console.log(i, x === undefined, x?.length);
}
// A list searched.
{
    const r: number[][] = [[1]];
    r[2] = [3];
    console.log(r.find((x) => x === undefined), r.findIndex((x) => x === undefined));
}
// The undefined elements a copy makes of holes, and holes passed over.
{
    const a: number[] = [1];
    a[2] = 3;
    const d = [...a];
    const seen: string[] = [];
    d.forEach((x, i) => seen.push(`${i}:${x}:${x === undefined}`));
    const e = d.map((x) => (x === undefined ? "none" : `n${x}`));
    const f = a.map((x) => (x === undefined ? "none" : `n${x}`));
    console.log(seen.join(), e.join(), f.join(), d.filter((x) => x === undefined).length, a.filter((x) => x === undefined).length);
    console.log(d.some((x) => x === undefined), a.some((x) => x === undefined), d.every((x) => x !== undefined), a.every((x) => x !== undefined));
    console.log(d.reduce((sum, x) => sum + (x === undefined ? 10 : x), 0), a.reduce((sum, x) => sum + (x === undefined ? 10 : x), 0));
    for (const x of a.slice(1)) console.log(x, x === undefined);
    for (const x of a.concat([4])) console.log(x ?? "gap");
    for (const x of a.map((y) => y * 2)) console.log(typeof x);
}
// Tests of truth.
{
    const list: { name: string }[] = [];
    list[1] = { name: "b" };
    let first: { name: string } | undefined;
    for (const x of list) if (x) first ??= x;
    console.log(first?.name, list.find((x) => !x), list.find((x) => x?.name === "b")?.name);
    const flags = new Array<boolean>(3).fill(false);
    flags[5] = true;
    let falsy = 0;
    for (const x of flags) if (!x) falsy++;
    console.log(falsy, flags.map((x) => String(x)).join());
}
// A search of numbers.
{
    const a: number[] = [1];
    a[2] = 3;
    console.log(a.find((x) => x === undefined), a.findIndex((x) => x === undefined));
    console.log(a.find((x) => x === 3), a.findIndex((x) => x === 3), a.findIndex((x) => x > 1));
}
