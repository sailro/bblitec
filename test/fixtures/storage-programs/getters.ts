interface Counter {
    readonly count: number;
    readonly last: { v: number } | null;
    bump(by: number): void;
}
function counter(start: number): Counter {
    let n = start;
    let last: { v: number } | null = null;
    return {
        get count() {
            return n;
        },
        get last() {
            return last;
        },
        bump(by) {
            n += by;
            last = { v: by };
        },
    };
}
const c = counter(3);
c.bump(4);
c.bump(5);
console.log(c.count, c.last?.v, c.last === c.last);
// Two makers of one interface.
function fixed(v: number): Counter {
    return {
        get count() {
            return v;
        },
        get last() {
            return { v };
        },
        bump() {},
    };
}
const all: Counter[] = [counter(1), fixed(9)];
for (const each of all) {
    each.bump(2);
    console.log(each.count, each.last?.v ?? "none");
}
// Held in an unknown place, enumerated, tested.
const any: unknown = fixed(7);
console.log(
    (any as Counter).count,
    "count" in (any as object),
    "size" in (any as object),
);
const plain = {
    get sum() {
        return 6;
    },
    other: 2,
};
console.log(
    plain.sum + plain.other,
    Object.keys(plain).join(),
    JSON.stringify({ ...plain }),
);
// Overridden by a spread, and spread itself.
const over = {
    get a() {
        return 1;
    },
    ...{ a: 2 },
};
console.log(over.a);
const only = {
    get a() {
        return 1;
    },
    b: 3,
};
console.log(only.a, only.b, { ...only }.a);
// Data beside a getter of the same name.
const mixed: { k: number }[] = [
    {
        get k() {
            return 5;
        },
    },
    { k: 6 },
];
console.log(mixed.map((m) => m.k).join());
// Optional receiver and a getter reading another's.
function maybe(on: boolean): Counter | undefined {
    return on ? counter(40) : undefined;
}
console.log(maybe(true)?.count, maybe(false)?.count);
const base = counter(100);
const outer = {
    get twice() {
        return base.count * 2;
    },
};
base.bump(1);
console.log(outer.twice);
const { count, last } = base;
console.log(count, last?.v);

export {};
