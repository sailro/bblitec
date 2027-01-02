// A variable a test or an assignment narrows, which another function then empties.
{
    let g: string | undefined,
        n: number | undefined,
        l: number[] | undefined,
        o: { v: number; w?: string } | null = null,
        h: (() => number) | undefined;
    const clear = (): void => {
        g = undefined;
        n = undefined;
        l = undefined;
        o = null;
        h = undefined;
    };
    const fill = (): void => {
        g = "a";
        n = 2;
        l = [1, 2];
        o = { v: 1 };
        h = () => 3;
    };
    const again = (): string => {
        g = "x";
        n = 1;
        l = [4];
        o = { v: 5 };
        h = () => 6;
        clear();
        return `${n + 1} ${n * 2} ${n < 3} ${-n} ${g + "!"} ${Math.max(n ?? 7, 1)}`;
    };
    console.log(again());
    const spread = (): string => {
        l = [4];
        o = { v: 5 };
        clear();
        return JSON.stringify({ ...o, k: 1 });
    };
    console.log(spread());
    const kept = (): string => {
        g = "x";
        clear();
        const q = g;
        const r: string | undefined = g;
        return `${q} ${r} ${r === undefined} ${r ?? "none"}`;
    };
    console.log(kept());
    const args = (): string => {
        g = "x";
        n = 1;
        clear();
        const at = (s?: string, k: number | undefined = 9): string =>
            `${s} ${k}`;
        return at(g, n) + at(g);
    };
    console.log(args());
    const pass = (): string | undefined => {
        g = "x";
        clear();
        return g;
    };
    console.log(pass(), pass() === undefined);
    const arms = (b: boolean): unknown => {
        g = "x";
        clear();
        return b ? g : "no";
    };
    console.log(arms(true), arms(false));
    const last = (): void => {
        g = "x";
        clear();
        let s: string | undefined = "y";
        s = g;
        console.log(s, (s = g) === undefined);
        s += "z";
        console.log(s);
    };
    last();
    const inLoop = (): string => {
        let out = "";
        g = "x";
        for (let i = 0; i < 3 && g; i++) {
            out += g;
            if (i === 1) clear();
            out += g;
        }
        return out;
    };
    console.log(inLoop());
    const called = (): string => {
        fill();
        clear();
        return `${h?.()} ${l?.length} ${l?.[0]} ${o?.v} ${o?.w}`;
    };
    console.log(called());
    const filled = (): string => {
        g = undefined;
        n = undefined;
        l = undefined;
        o = null;
        h = undefined;
        fill();
        return `${g} ${n} ${JSON.stringify(l)} ${JSON.stringify(o)} ${typeof h}`;
    };
    console.log(filled());
    const mixed = (): string => {
        fill();
        const before = [g, n];
        clear();
        const after = [g, n];
        return JSON.stringify([before, after]);
    };
    console.log(mixed());
    const map = new Map<string, string | undefined>();
    g = "x";
    clear();
    map.set("k", g);
    console.log(map.has("k"), map.get("k"), map.size);
    g = "x";
    clear();
    switch (g) {
        case "x":
            console.log("x");
            break;
        case undefined:
            console.log("absent");
            break;
        default:
            console.log("other");
    }
    async function waits(): Promise<string> {
        g = "x";
        await null;
        return `${g}`;
    }
    const waiting = waits();
    g = undefined;
    void waiting.then((s) => {
        console.log(s, g);
    });
}
{
    let g: string | undefined;
    let n: { v: number } | null = { v: 1 };
    let k: number | undefined;
    const clear = (): void => {
        g = undefined;
        n = null;
        k = undefined;
    };
    const again = (): void => {
        g = "text";
        n = { v: 1 };
        k = 4;
    };
    g = "a";
    k = 1;
    n = { v: 9 };
    clear();
    console.log(
        JSON.stringify({ g, n, k }),
        JSON.stringify([g, n, k]),
        JSON.stringify({ o: { g }, l: [k] }),
        [g].length,
        [n, n].length,
        { g }.g === undefined,
    );
    again();
    console.log(
        JSON.stringify({ g, n, k }),
        JSON.stringify([g, n, k]),
        JSON.stringify({ o: { g }, l: [k] }),
        [g].length,
    );
    g = "b";
    n = { v: 2 };
    k = 2;
    const held = (clear(), { g, n, k });
    console.log(
        JSON.stringify(held),
        held.g === undefined,
        held.n === null,
        held.k ?? "none",
        Object.keys(held).join(),
    );
    g = "c";
    const list = (clear(), [g, "end"]);
    console.log(
        list.length,
        list[0] === undefined,
        list.join("-"),
        JSON.stringify(list),
    );
}
