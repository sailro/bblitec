// An `await` past an optional link, a short circuit or a branch runs only where its place is reached.
const log: string[] = [];
const w = <T>(v: T, s: string): Promise<T> => {
    log.push(">" + s);
    return Promise.resolve().then(() => {
        log.push("<" + s);
        return v;
    });
};
const say = (s: string): number => {
    log.push(s);
    return log.length;
};
const show = (...of: unknown[]): void => {
    console.log(JSON.stringify(of), log.splice(0).join());
};
interface S {
    n: number;
    next?: S | undefined;
    f: (a: number, b?: number) => string;
    list: number[];
    rows?: Record<string, S>;
    run?: (a: number) => S | undefined;
    hit(a: number): void;
}
const mk = (n: number): S => ({
    n,
    f: (a, b) => `${n}:${a}:${b}`,
    list: [n],
    hit(a) {
        log.push("hit" + a + this.n);
    },
});
let st = mk(1);
let maybe: ((a: number) => number) | undefined;
let total = 1;
async function calls(): Promise<void> {
    show(st.next?.f(await w(1, "never")));
    show(st.next?.list[await w(0, "never")]);
    show(st.next?.list?.[await w(0, "never")]);
    show(st.rows?.[await w("a", "never")]?.n);
    show(maybe?.(await w(1, "never")));
    show(st.run?.(await w(1, "never"))?.f(await w(2, "never")));
    st.next?.hit(await w(1, "never"));
    show(st.next?.next?.f(say("no"), await w(1, "never")).length);
    st.next = mk(2);
    st.rows = { a: mk(3) };
    maybe = (a) => a + 1;
    st.run = (a) => (a > 1 ? mk(a) : undefined);
    show(st.next?.f(await w(1, "a")));
    show(st.next?.list[await w(0, "b")], st.next?.list?.[await w(0, "c")]);
    show(st.rows?.[await w("a", "d")]?.n, st.rows?.[await w("b", "e")]?.n);
    show(maybe?.(await w(1, "f")));
    show(st.run?.(await w(1, "g"))?.f(await w(2, "never")));
    show(st.run?.(await w(2, "h"))?.f(await w(3, "i")).length);
    st.next?.hit(await w(4, "j"));
    show((await w(st.next, "k"))?.f(await w(5, "l"), say("m")));
    show(st.next?.next?.f(await w(1, "never")) ?? (await w("d", "n")));
    show(
        st.next?.f(((st.next = undefined), await w(6, "o"))),
        st.next === undefined,
    );
}
const both = (a: unknown, b: unknown): string => String(a) + String(b);
async function nested(on: boolean, name: string | undefined): Promise<void> {
    show(both(on && (await w(1, "and")), say("after")));
    show(both(say("first"), on || (await w(2, "or"))));
    show(
        both(say("first"), name ?? (await w("none", "nullish"))),
        name?.length,
    );
    show(
        both(
            on ? await w("then", "then") : await w("else", "else"),
            say("after"),
        ),
    );
    show(
        both(
            on ? both(name, await w(1, "deep")) : 0,
            on && (name ?? ((await w("", "x")) || (await w("y", "y")))),
        ),
    );
    show([say("one"), on && (await w(3, "el")), say("two")]);
    show(`${say("one")}${on ? await w("t", "tpl") : "f"}${say("two")}`);
    show((say("seq"), await w(4, "value")), (await w(5, "five"), say("last")));
}
async function stores(): Promise<void> {
    const o: { a?: number; b: number; s: string } = { b: 1, s: "x" };
    show((o.a ??= await w(1, "set")), o.a);
    show((o.a ??= await w(2, "never")), o.a);
    show((o.b &&= await w(0, "and")), o.b);
    show((o.b &&= await w(9, "never")), o.b);
    show((o.b ||= await w(7, "or")), o.b);
    show((o.b ||= await w(8, "never")), o.b);
    const adding = [1, 2, 3].map(async (each) => {
        total += await w(each, "add" + each);
    });
    await Promise.all(adding);
    show(total);
    const slow = (async () => {
        o.b += await w(10, "field");
        o.s += await w("y", "text");
    })();
    o.b = 100;
    o.s = "z";
    await slow;
    show(o.b, o.s);
    let l = 1;
    const grow = (async () => {
        l = l + (await w(1, "local"));
    })();
    l = 50;
    await grow;
    show(l);
}
async function loops(): Promise<void> {
    let i = 0;
    do {
        log.push("body" + i);
    } while (i++ < 2 && (await w(true, "test")));
    show(i);
    for (let k = 0; k < 2; k += await w(1, "step")) log.push("k" + k);
    show();
    const o = { f: (a: number): string => "old" + a };
    show(o.f(((o.f = (a) => "new" + a), await w(1, "arg"))));
    try {
        show(st.next?.f(await Promise.reject(new Error("no"))));
        show((undefined as S | undefined)!.f(await w(1, "x")));
    } catch (e) {
        show((e as Error).name);
    }
}
void (async () => {
    await calls();
    await nested(true, undefined);
    await nested(false, "n");
    await stores();
    await loops();
})();
