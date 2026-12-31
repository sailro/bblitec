// A call finds its receiver and its method before its arguments await.
const log: string[] = [];
const w = <T>(v: T, s: string): Promise<T> => {
    log.push(">" + s);
    return Promise.resolve().then(() => {
        log.push("<" + s);
        return v;
    });
};
const show = (...of: unknown[]): void => {
    console.log(JSON.stringify(of), log.splice(0).join());
};
class Box {
    constructor(public n: number) {}
    put(a: number): string {
        return "p" + a + this.n;
    }
    on = (a: number): string => "on" + a;
    opt?: (a: number) => string;
    self: ((a: number) => string) | undefined;
}
let none: Box | undefined;
let nil: Box | null = null;
const some = new Box(1);
const pick = (o: Box | undefined): Box | undefined => o;
const rec: Record<string, Box> = { z: new Box(9) };
const list: Box[] = [];
const m = new Map<string, Box>();
const t = async (f: () => Promise<unknown>): Promise<void> => {
    try {
        show(await f());
    } catch (e) {
        show((e as Error).name);
    }
};
void (async () => {
    await t(async () => pick(none)!.put(await w(1, "asserted")));
    await t(async () => rec["k"]!.put(await w(1, "key")));
    await t(async () => list[0]!.put(await w(1, "index")));
    await t(async () => m.get("k")!.put(await w(1, "map")));
    await t(async () => m.get("k")?.put(await w(1, "never")));
    await t(async () => rec["k"]?.put(await w(1, "never")) ?? "none");
    await t(async () => some.opt?.(await w(1, "never")));
    some.opt = (a) => "opt" + a;
    some.self = some.put;
    await t(async () => some.opt?.(await w(1, "opt")));
    await t(async () =>
        some.self?.(((some.self = undefined), await w(2, "self"))),
    );
    await t(async () => some.self?.(await w(2, "never")));
    await t(
        async () => some.put(await w(3, "put")) + some.on(await w(4, "on")),
    );
    const key = "put" as "put" | "on";
    await t(async () => some[key]?.(await w(5, "keyed")));
    await t(async () =>
        (some as Box | undefined)
            ?.[key]?.(await w(6, "keyed2"))
            .concat(await w("!", "tail")),
    );
    const arr: number[] | undefined = some.n > 5 ? [1] : undefined;
    await t(async () => arr?.push(await w(1, "never")));
    const real: number[] | undefined = some.n > 0 ? [1] : undefined;
    await t(async () => [real?.push(await w(1, "push")), real?.join()]);
    await t(async () =>
        nil?.put((await w(1, "never")) + (await w(2, "never"))),
    );
    await t(async () => (none ?? pick(some))?.put(await w(7, "either")));
    const text = some.n > 0 ? "abc" : undefined;
    await t(async () => text?.slice(await w(1, "slice")).toUpperCase());
    await t(async () => typeof pick(undefined)?.put(await w(1, "never")));
    await t(async () => {
        const s = new Set<number | undefined>();
        s.add(rec["x"]?.n ?? (await w(1, "in")));
        return [...s];
    });
    if (!pick(none)?.put(await w(1, "never"))) show("tested");
    for (const c of pick(some)?.put(await w(8, "loop")) ?? "") log.push(c);
    show(await pick(some)?.put(await w(9, "awaited")), {
        a: pick(none)?.put(await w(1, "never")),
        b: pick(some)?.put(await w(1, "b")),
    });
    switch (pick(some)?.put(await w(1, "sw"))) {
        case "p11":
            show("case");
            break;
        default:
            show("default");
    }
    let last: string | undefined = "x";
    last = pick(none)?.put(await w(1, "never"));
    show(last === undefined);
    nil = some;
    show(nil?.put(await w(1, "nil")));
})();
