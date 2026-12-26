interface P {
    x: number;
    z: number;
}
const none = (n: number): P | null => (n > 5 ? null : { x: n, z: n });
let last: P | null = none(9);
console.log(last === null);
const maybe = (n: number): P | undefined =>
    n > 5 ? undefined : { x: n, z: n };
const list: (P | undefined)[] = [maybe(1), maybe(7), maybe(2)];
last = list[0] ?? null;
const plain: P[] = [
    { x: 5, z: 5 },
    { x: 6, z: 6 },
];
const show = (rows: readonly (P | undefined)[]): string =>
    rows.map((p) => p?.x ?? "-").join();
const pick = (all: boolean): readonly (P | undefined)[] =>
    all ? list : plain.slice(1);
console.log(show(pick(true)), show(pick(false)), last?.x);
const both = (all: boolean): readonly (P | undefined)[] =>
    all ? list : [...plain.slice(0, 1), ...plain, { x: 1, z: 1 }];
console.log(show(both(true)), show(both(false)));
const sure = list.filter((p): p is P => p !== undefined);
const again: P[] = [...sure.slice(1), ...sure.slice(0, 1)];
again.push({ ...again[0]! });
console.log(
    show(again),
    show(sure.concat(plain)),
    show(plain.concat(again.slice(-1))),
    show(plain),
);
const pair = (all: boolean): (number | null)[] =>
    all ? [1, null] : [3, 4].slice(1);
console.log(pair(true).join(), pair(false).join());

export {};
