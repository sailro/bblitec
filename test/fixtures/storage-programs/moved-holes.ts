// `copyWithin` moves the holes of an array as holes: none is a property of it, and every reader finds each where Node does.
interface P {
    v: number;
}
const slots = (list: readonly unknown[]): string => {
    let text = "";
    for (let at = 0; at < list.length; at++)
        text += at in list ? "x" : ".";
    return text;
};
// The kinds of element, each array with holes beside one without.
{
    const a: number[] = [1, 2];
    a[4] = 5;
    a[6] = 7;
    console.log(slots(a), a.hasOwnProperty(1), a.hasOwnProperty(2), 2 in a, 4 in a, 7 in a, "length" in a);
    console.log(a.copyWithin(0, 1, 5) === a, slots(a), a.length);
    console.log(a.hasOwnProperty(0), a.hasOwnProperty(1), a.propertyIsEnumerable(1), a.propertyIsEnumerable(3), Object.hasOwn(a, 1), Object.hasOwn(a, 3), Object.keys(a).join());
    for (const x of a) console.log(x === undefined, x);
    for (const [at, x] of a.entries()) console.log(at, x === undefined, x);
    a.copyWithin(2, 0);
    console.log(slots(a), a.map((x) => x + 1).length, a.join(), a.indexOf(5), a.filter(() => true).join());
    a.copyWithin(-3, -7, -4);
    console.log(slots(a), a.join(), a[3] === undefined, a.reduce((sum, x) => sum + x, 0));
    a.copyWithin(1, 0, 1);
    a[0] = 9;
    console.log(slots(a), a.join());

    const full = [1, 2, 3, 4, 5, 6, 7];
    console.log(slots(full), full.hasOwnProperty(6), full.hasOwnProperty(7), 6 in full, 7 in full);
    console.log(full.copyWithin(0, 1, 5) === full, slots(full), full.join());
    for (const x of full) console.log(x === undefined, x);
    for (const [at, x] of full.entries()) console.log(at, x);
    full.copyWithin(2, 0);
    console.log(full.join(), full.map((x) => x + 1).join(), full.indexOf(5));
}
{
    const s = ["a", "b"];
    s[3] = "d";
    s.copyWithin(0, 2);
    console.log(slots(s), s.join("-"), s.hasOwnProperty(0), 0 in s, s.hasOwnProperty(1));
    for (const x of s) console.log(x === undefined, x);
    for (const [at, x] of s.entries()) console.log(at, x ?? "none");
    const full = ["a", "b", "c", "d"];
    full.copyWithin(0, 2);
    console.log(slots(full), full.join("-"), full.hasOwnProperty(0), 4 in full);
    for (const [at, x] of full.entries()) console.log(at, x);
}
{
    const b = [true];
    b[3] = false;
    b.copyWithin(1, 0, 2);
    console.log(slots(b), b.join(), b.hasOwnProperty(1), b.hasOwnProperty(2));
    for (const [at, x] of b.entries()) console.log(at, x === undefined, x);
    const full = [true, false, true];
    full.copyWithin(1, 0);
    console.log(slots(full), full.join());
}
{
    const o: P[] = [{ v: 1 }, { v: 2 }];
    o[4] = { v: 5 };
    o.copyWithin(0, 1, 4);
    console.log(slots(o), o[0]!.v, o[1] === undefined, 1 in o, o.hasOwnProperty(1), o[4]!.v);
    for (const x of o) console.log(x === undefined, x?.v);
    for (const [at, x] of o.entries()) console.log(at, x?.v);
    o.copyWithin(3, 4);
    o[3]!.v = 8;
    console.log(slots(o), o[4]!.v, o.findIndex((x) => x === undefined));
    const full: P[] = [{ v: 1 }, { v: 2 }, { v: 3 }];
    full.copyWithin(0, 1);
    full[2]!.v = 6;
    console.log(slots(full), full.map((x) => x.v).join(), full[1] === full[2]);
}
{
    const rows: number[][] = [[1]];
    rows[2] = [3];
    rows.copyWithin(0, 1);
    console.log(slots(rows), rows[1]!.length, rows[0] === undefined, rows.hasOwnProperty(0));
    for (const [at, x] of rows.entries()) console.log(at, x?.join());
    const mixed: (number | string | undefined)[] = [1, undefined];
    mixed[3] = "d";
    mixed.copyWithin(0, 1, 3);
    console.log(slots(mixed), mixed.hasOwnProperty(0), mixed.hasOwnProperty(1), mixed.length);
    const any: unknown[] = [1, undefined];
    any[3] = "d";
    any.copyWithin(0, 1, 3);
    console.log(slots(any), any.hasOwnProperty(0), any.hasOwnProperty(1), JSON.stringify(any));
}
// The undefined a copy makes of a hole is an element, and moves as one.
{
    const a = [1];
    a[2] = 3;
    const copy = [...a];
    copy.length = 5;
    copy.copyWithin(3, 0, 2);
    console.log(slots(copy), copy.hasOwnProperty(1), copy.hasOwnProperty(4), copy.map((x) => x === undefined));
}
// `Array.from`, an array's own iterator and `arguments` read a hole as undefined.
{
    const a = [1];
    a[2] = 3;
    a.copyWithin(1, 1, 3);
    a.copyWithin(0, 1);
    const from = Array.from(a);
    console.log(slots(a), slots(from), from.map((x) => x === undefined));
    console.log(Array.from(a, (x) => x === undefined).join(), slots(Array.from(a.keys())));
    const steps = a[Symbol.iterator]();
    for (let step = steps.next(); !step.done; step = steps.next())
        console.log(step.value === undefined, step.value);
    function count(..._: (number | undefined)[]): string {
        return `${arguments.length} ${slots(Array.from(arguments))} ${0 in arguments} ${3 in arguments} ${arguments[1] === undefined} ${arguments[2]}`;
    }
    console.log(count(...a), count(...[1, 2, 3].copyWithin(0, 1)));
}
// Holes read as unknown, through every call that lists an object's own properties.
{
    const a = [1];
    a[3] = 4;
    const seen: unknown = a.copyWithin(0, 2);
    console.log(slots(seen as unknown[]), Object.keys(seen as object).join(), (seen as object).hasOwnProperty(0), (seen as object).hasOwnProperty("3"));
    console.log(Object.values(seen as object).join(), JSON.stringify(Object.entries(seen as object)));
    for (const x of seen as unknown[]) console.log(x);
    const keyed: unknown = [1, 2, 3];
    for (const key of Object.keys(keyed as object)) console.log(key);
    const bits = [1];
    bits[2] = 3;
    const view: unknown = bits;
    for (const key of Object.keys(view as object)) console.log(key);
}
export {};
