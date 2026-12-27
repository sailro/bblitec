interface Opt {
    id: number;
    a?: number;
    b?: string;
    c?: boolean;
}
const fill = (o: Opt, first: boolean): Opt => {
    if (first) {
        o.b = "b";
        o.a = 1;
    } else {
        o.a = 2;
        o.b = "bb";
    }
    return o;
};
console.log(
    JSON.stringify(fill({ id: 1 }, true)),
    JSON.stringify(fill({ id: 2 }, false)),
    Object.keys(fill({ id: 3 }, true)).join(),
);
interface One {
    id: number;
    tail?: number;
}
const one: One = { id: 5 };
one.tail = 6;
console.log(
    JSON.stringify(one),
    Object.entries(one)
        .map(([k, v]) => `${k}=${v}`)
        .join(),
);

export {};
