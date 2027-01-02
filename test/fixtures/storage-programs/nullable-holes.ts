// A hole of an array whose elements may be null is undefined, not null.
// Of an array no null is stored in.
{
    const a: (number | null)[] = [1];
    a[2] = 3;
    console.log(a[1] === undefined, a[1] === null, a[1] !== undefined, a[1] == null, a[9] === undefined, a[0] === undefined, typeof a[1], a.length);
}
// The same, through a local.
{
    const a: (number | null)[] = [1];
    a[2] = 3;
    const x = a[1];
    console.log(x === undefined, x === null, typeof x, x ?? "none", a[1] ?? 7, a[1]?.toFixed(1), `${a[1]}`, JSON.stringify([a[1]]));
}
// Numbers and null.
{
    const a: (number | null)[] = [1, null];
    a[3] = 3;
    const x = a[2];
    console.log(a[2] === undefined, a[2] === null, a[1] === null, a[1] === undefined, a[2] == null, typeof a[2], typeof a[1], a[2] ?? 7);
    console.log(x === undefined, x === null, typeof x);
}
// Strings and null.
{
    const a: (string | null)[] = ["a", null];
    a[3] = "d";
    const x = a[2];
    console.log(a[2] === undefined, a[2] === null, a[1] === null, a[1] === undefined, a[2] == null, typeof a[2], typeof a[1], a[2] ?? "z");
    console.log(x === undefined, x === null, typeof x);
    for (const e of a) console.log(e === undefined, e === null, e);
}
// Booleans and null.
{
    const a: (boolean | null)[] = [true, null];
    a[3] = false;
    const x = a[2];
    console.log(a[2] === undefined, a[2] === null, a[1] === null, a[1] === undefined, a[2] == null, typeof a[2], typeof a[1], a[2] ?? true);
    console.log(x === undefined, x === null, typeof x);
    for (const [i, e] of a.entries()) console.log(i, e === undefined, e === null, e);
}
// Objects and null.
{
    const a: ({ v: number } | null)[] = [{ v: 1 }, null];
    a[3] = { v: 2 };
    const x = a[2];
    console.log(a[2] === undefined, a[2] === null, a[1] === null, a[1] === undefined, a[2] == null, typeof a[2], typeof a[1], a[2] ?? "z");
    console.log(x === undefined, x === null, typeof x);
    for (const e of a) console.log(e === undefined, e === null);
    console.log(a.find((e) => e === undefined), a.findIndex((e) => e === undefined), a.findIndex((e) => e === null));
}
// Lists and null.
{
    const a: (number[] | null)[] = [[1], null];
    a[3] = [2];
    const x = a[2];
    console.log(a[2] === undefined, a[2] === null, a[1] === null, a[1] === undefined, a[2] == null, typeof a[2], typeof a[1]);
    console.log(x === undefined, x === null, typeof x);
    for (const e of a) console.log(e === undefined, e === null);
}
