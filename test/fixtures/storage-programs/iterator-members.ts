/** `Symbol.iterator` names one member, whether a type declares it, a program gives it or the library has it. */
declare const brand: unique symbol;
interface Listed extends Iterable<number> {
    readonly id: string;
    readonly length: number;
    readonly [Symbol.toStringTag]: string;
    readonly [brand]: true;
}
type Named = Record<string | symbol, unknown>;
// Of a type that names more than the object has.
const listed = { id: "a" } as Listed;
const looped = {
    id: "b",
    length: 2,
    *[Symbol.iterator](): Generator<number> {
        yield 1;
        yield 2;
    },
} as Partial<Listed> as Listed;
const objects: unknown[] = [listed, looped];
for (const each of objects) {
    const any = each as Named;
    console.log(Object.keys(any).join(), JSON.stringify(each), "length" in any);
    for (const key in any) console.log(key, String(any[key]));
    console.log(typeof any[Symbol.iterator], Symbol.iterator in any);
}
for (const value of looped) console.log(value);
console.log([...looped].join(), listed[Symbol.iterator] === undefined);
console.log(looped[Symbol.iterator] === looped[Symbol.iterator]);
const detached = looped[Symbol.iterator];
console.log([...{ [Symbol.iterator]: detached }].join());
const key: symbol = Symbol.iterator;
console.log(objects.map((each) => typeof (each as Named)[key]).join());

// The library's iterables.
const numbers = [1, 2];
console.log(typeof numbers[Symbol.iterator], typeof "x"[Symbol.iterator]);
const shared: unknown[] = [
    numbers,
    new Set([3]),
    new Map([[4, "four"]]),
    "a𝄞",
    new Uint8Array([5]),
    numbers.values(),
    (function* () {
        yield 6;
    })(),
];
for (const each of shared) {
    const source = each as Iterable<unknown>;
    const make = source[Symbol.iterator];
    const iterator = make.call(source);
    console.log(typeof make, make === source[Symbol.iterator]);
    console.log(JSON.stringify(iterator.next()), iterator === each);
    console.log(JSON.stringify([...source]));
}
for (const each of [5, true, { id: 1 }, () => 1, Symbol("s"), new WeakMap()])
    console.log(
        typeof (each as unknown as Named)[Symbol.iterator],
        typeof each === "object" && Symbol.iterator in each,
    );
function passed(..._values: number[]): unknown {
    return arguments;
}
const given = passed(7, 8) as Iterable<number>;
const values: unknown = numbers;
console.log(
    given[Symbol.iterator] ===
        (values as Iterable<number>)[Symbol.iterator],
    [...given].join(),
);
try {
    (undefined as unknown as Iterable<number>)[Symbol.iterator]();
} catch (error) {
    console.log((error as Error).name);
}
const weak: unknown = new WeakMap();
const target = {};
const remade = new (weak as { constructor: WeakMapConstructor }).constructor([
    [target, 9],
]);
console.log(remade.get(target), Symbol.iterator in (weak as object));
