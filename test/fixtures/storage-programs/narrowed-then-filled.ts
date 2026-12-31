// A variable narrowed to one kind of value, or to none, which another function then gives another.
{
    let r: string | undefined;
    const set = (): void => {
        r = "filled";
    };
    r = undefined;
    set();
    console.log(
        r,
        r === undefined,
        r ?? "d",
        `${r}`,
        typeof r,
        JSON.stringify({ r }),
        [r].length,
    );
    let z: { v: number } | null = null;
    const fill = (): void => {
        z = { v: 4 };
    };
    fill();
    console.log(z === null, JSON.stringify(z));
    function found(list: number[]): string {
        let hit: number | undefined;
        let last: { n: number } | null = null;
        list.forEach((x) => {
            if (x > 1) {
                hit = x;
                last = { n: x };
            }
        });
        return (
            String(hit) +
            (hit ?? "none") +
            (last === null) +
            JSON.stringify(last)
        );
    }
    console.log(found([1, 2, 3]), found([1]));
    let k: "a" | "b" = "a";
    const flip = (): void => {
        k = "b";
    };
    flip();
    console.log(k, (k as string) === "b", k.length);
    let u: string | number = "text";
    const num = (): void => {
        u = 7;
    };
    num();
    console.log(u, typeof u, String(u), `${u}`, JSON.stringify([u]));
    let f = false;
    const on = (): void => {
        f = true;
    };
    f = false;
    on();
    console.log(f, f ? "on" : "off", !f);
    if (f) console.log("set");
    else console.log("unset");
}
{
    let k: "a" | "b" = "a";
    const flip = (): void => {
        k = "b";
    };
    flip();
    console.log(k, (k as string) === "b", k.length);
    let f = false;
    const on = (): void => {
        f = true;
    };
    f = false;
    on();
    console.log(f, f ? "on" : "off", !f);
    if (f) console.log("set");
    else console.log("unset");
    switch (k) {
        case "a":
            console.log("A");
            break;
        default:
            console.log("other");
    }
}
{
    class A {
        x = 1;
        hi(): string {
            return "A";
        }
    }
    class B {
        y = 2;
        hi(): string {
            return "B";
        }
    }
    let s: A | B = new A();
    const sw = (): void => {
        s = new B();
    };
    sw();
    console.log(s.hi(), s instanceof A, s instanceof B);
}
{
    class A {
        x = 1;
        tag = "a";
        hi(): string {
            return "A" + this.x;
        }
    }
    class B {
        y = 2;
        tag = "b";
        hi(): string {
            return "B" + this.y;
        }
    }
    let s: A | B = new A();
    const sw = (): void => {
        s = new B();
    };
    sw();
    console.log(
        s.tag,
        s.hi(),
        s.hi().length,
        s instanceof B,
        JSON.stringify(s),
    );
    let m: A | B | null = new A();
    const mw = (): void => {
        m = new B();
    };
    const none = (): void => {
        m = null;
    };
    mw();
    console.log(m.tag, m.hi());
    m = new A();
    none();
    console.log(m === null, m?.tag);
    type S = { kind: "c"; r: number } | { kind: "q"; w: number };
    let sh: S = { kind: "c", r: 1 };
    const sq = (): void => {
        sh = { kind: "q", w: 2 };
    };
    sq();
    console.log(sh.kind, JSON.stringify(sh));
    let v: string | number[] = "text";
    const vw = (): void => {
        v = [1, 2];
    };
    vw();
    console.log(v.length, String(v));
}
