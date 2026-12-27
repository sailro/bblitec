interface P {
    x: number;
    z: number;
}
const maybe = (n: number): P | undefined =>
    n > 5 ? undefined : { x: n, z: n };
const list: (P | undefined)[] = [maybe(1), maybe(7), maybe(2)];
const plain: P[] = [
    { x: 5, z: 5 },
    { x: 6, z: 6 },
];
const show = (rows: readonly (P | undefined)[]): string =>
    rows.map((p) => p?.x ?? "-").join();
const pick = (all: boolean): readonly (P | undefined)[] =>
    all ? list : plain.slice(1);
console.log(show(pick(true)), show(pick(false)));
const both = (all: boolean): readonly (P | undefined)[] =>
    all ? list : [...plain.slice(0, 1), ...plain, { x: 1, z: 1 }];
console.log(show(both(true)), show(both(false)));
const present = (rows: readonly P[]): string => rows.map((p) => p.x).join();
const sure = list.filter((p): p is P => p !== undefined);
const again: P[] = [...sure.slice(1), ...sure.slice(0, 1)];
again.push({ ...again[0]! });
console.log(
    present(again),
    present(sure.concat(plain)),
    present(plain.concat(again.slice(-1))),
    present(plain),
);
const turned = plain.slice().reverse();
turned.pop();
console.log(present(turned), show([undefined, ...plain.slice(1)]));

export {};
