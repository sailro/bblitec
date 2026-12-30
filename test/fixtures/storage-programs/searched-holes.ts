// `includes` finds undefined in an empty slot; `indexOf` and `lastIndexOf` pass over holes.
// Numbers and strings.
{
    const a: number[] = [1];
    a[2] = 3;
    const u = undefined as unknown as number;
    console.log(a.includes(u), a.indexOf(u), a.lastIndexOf(u), a.lastIndexOf(3), a.lastIndexOf(9), a.lastIndexOf(1, -2), a.lastIndexOf(1, 5));
    const s: string[] = ["a", "b", "a"];
    console.log(s.lastIndexOf("a"), s.lastIndexOf("a", 1), s.lastIndexOf("a", -5), s.lastIndexOf("c"), s.lastIndexOf("a", undefined));
    const n = [NaN, 1];
    console.log(n.includes(NaN), n.indexOf(NaN), n.lastIndexOf(NaN));
}
// A present list.
{
    const a: number[] = [1];
    a[2] = 3;
    const b: number[] = [1, 2];
    console.log(a.includes(undefined as unknown as number), b.includes(undefined as unknown as number));
}
// Lists that say they hold undefined.
{
    const a: (number | undefined)[] = [1];
    a[2] = 3;
    const b: string[] = ["x"];
    b[2] = "y";
    console.log(a.includes(undefined), a.indexOf(undefined), (b as (string | undefined)[]).includes(undefined), (b as (string | undefined)[]).indexOf(undefined), (b as (string | undefined)[]).lastIndexOf(undefined));
}
// Objects, nulls, copies and unions.
{
    const o: { v: number }[] = [{ v: 1 }];
    o[2] = { v: 3 };
    const u = undefined as unknown as { v: number };
    console.log(o.includes(u), o.indexOf(u), o.lastIndexOf(u), o.includes(o[0]!), o.indexOf(o[2]!), o.lastIndexOf(o[2]!));
    const n: (number | null)[] = [1, 2];
    console.log(n.includes(null), n.indexOf(null), n.indexOf(2), n.includes(2, 2), n.indexOf(1, 1), n.indexOf(2, -1));
    const m: (number | null)[] = [1, null, 2];
    m[4] = 3;
    console.log(m.includes(null), m.indexOf(null), m.lastIndexOf(null), m.includes(undefined as unknown as null), m.indexOf(undefined as unknown as null));
    const c: (number | undefined)[] = [...[1, 2]];
    c[4] = 1;
    const d = [...c];
    console.log(c.indexOf(undefined), d.indexOf(undefined), d.lastIndexOf(undefined), d.includes(undefined), c.includes(undefined, 4));
    const s: (number | string)[] = [1, "a"];
    s[3] = 2;
    console.log(s.includes(undefined as unknown as string), s.includes("a"), s.indexOf(2), s.lastIndexOf("a"), s.lastIndexOf("a", 0));
}
// Values known as they run.
{
    const m: (number | null)[] = [1, null, 2];
    m[4] = 3;
    const pick = (k: number): number | null | undefined => (k === 0 ? null : k === 1 ? undefined : k);
    console.log(m.includes(pick(0) as null), m.indexOf(pick(0) as null), m.includes(pick(1) as null), m.indexOf(pick(1) as null), m.indexOf(pick(2) as null), m.lastIndexOf(pick(3) as null));
    const s: ({ v: number } | null)[] = [{ v: 1 }, null];
    s[3] = null;
    const seek = (k: number): { v: number } | null | undefined => (k === 0 ? null : k === 1 ? undefined : s[0]);
    console.log(s.includes(seek(0) as null), s.indexOf(seek(0) as null), s.lastIndexOf(seek(0) as null), s.includes(seek(1) as null), s.indexOf(seek(1) as null), s.indexOf(seek(2) as null));
}
