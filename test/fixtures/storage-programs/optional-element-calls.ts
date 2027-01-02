// A function an optional chain reaches by its index, or by a key its type
// lists, is called where the chain finds it, its arguments left unread where not.
type Movement = readonly [update: (ms: number) => void, dispose: () => void];
function attach(name: string, enabled: () => boolean): Movement {
    let total = 0;
    const reset = (): void => {
        total = 0;
    };
    return [
        (ms) => {
            if (!enabled()) return reset();
            total += ms;
            console.log(name, total);
        },
        () => {
            reset();
            console.log("disposed", total);
        },
    ];
}
let evaluated = 0;
const next = (): number => ++evaluated;
let disposed = false;
let movement: Movement | null = null;
const tick = (): void => movement?.[0](next());
const dispose = (): void => {
    movement?.[1]();
    disposed = true;
};
tick();
console.log("skipped", evaluated);
movement = attach("moved", () => !disposed);
tick();
tick();
dispose();
tick();
movement = null;
dispose();
console.log(evaluated);

interface Held {
    pair?: readonly [(n: number) => string, string];
    rows: ((n: number) => string)[];
}
const held = (full: boolean): Held | undefined =>
    full
        ? { pair: [(n) => `pair ${n}`, "x"], rows: [(n) => `row ${n}`] }
        : undefined;
for (const full of [true, false]) {
    const at = held(full);
    console.log(at?.pair?.[0](1), at?.rows[0]!(2), at?.rows[1]?.(3));
    const index = full ? 0 : 1;
    console.log(at?.rows[index]!(4), at?.pair?.[1]?.length);
}

const byKind = {
    a: (n: number) => `a${n}`,
    b: (n: number) => `b${n}`,
};
const table = (full: boolean): typeof byKind | undefined =>
    full ? byKind : undefined;
for (const kind of ["a", "b"] as const)
    console.log(table(kind === "a")?.[kind](5));

class Counter {
    count = 1;
    readonly calls = [
        function (this: unknown, n: number): string {
            return `${Array.isArray(this)} ${n}`;
        },
    ];
}
const counter = (full: boolean): Counter | undefined =>
    full ? new Counter() : undefined;
console.log(counter(true)?.calls[0]!(6), counter(false)?.calls[0]!(7));

// A list read past the elements its literal gives calls none of them.
const only: ((n: number) => string)[] = [(n) => `only ${n}`];
const absent = only[2];
console.log(only[0]?.(1), only[1]?.(2), absent?.(3));
