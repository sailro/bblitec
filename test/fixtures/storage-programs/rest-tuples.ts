type Vec = { x: number; z: number };
let measured = 0;
const measure = <Args extends unknown[], Result>(
    label: string,
    work: (...args: Args) => Result,
): ((...args: Args) => Result) => {
    if (label === "raw") return work;
    return (...args: Args): Result => {
        try {
            return work(...args);
        } finally {
            measured++;
            console.log("ran", label);
        }
    };
};
const place = measure(
    "place",
    (at: Vec, size: number): string => `${at.x + size}:${at.z}`,
);
const erase = measure("raw", (id: number): boolean => id > 2);
const nothing = measure("nothing", () => {
    console.log("none");
});
console.log(place({ x: 1, z: 2 }, 3), erase(3), nothing(), measured);
const ctrl = {
    rebuild(force: boolean, scale = 2, ...more: number[]): string {
        return `${force} ${scale} ${more.length}`;
    },
    mark(a?: number, b?: string): string {
        return `${a ?? "no"} ${b ?? "nob"}`;
    },
};
const rebuild = (...args: Parameters<typeof ctrl.rebuild>): string =>
    ctrl.rebuild(...args);
const mark = (...a: Parameters<typeof ctrl.mark>): string => ctrl.mark(...a);
console.log(
    rebuild(true),
    rebuild(false, 5, 1, 2),
    mark(),
    mark(4),
    mark(4, "x"),
);
const clear = (
    rows: readonly number[],
    ...[a, b, sag]: [Vec, Vec, number]
): number => rows.length + a.x + b.z + sag;
const read = {
    isClear: (...args: [Vec, Vec, number]) => clear([1, 2], ...args),
};
console.log(read.isClear({ x: 10, z: 0 }, { x: 0, z: 20 }, 0.5));
const later =
    (...args: [number, string]): (() => string) =>
    () =>
        `${args[0]}${args[1]}`;
console.log(later(4, "th")());
const byId =
    <Id extends string, Args extends unknown[], Result>(
        prefix: string,
        work: (id: Id, ...args: Args) => Result,
    ): ((id: Id, ...args: Args) => Result) =>
    (id: Id, ...args: Args): Result => {
        console.log(prefix + id);
        return work(id, ...args);
    };
const move = byId("tower:", (id: "a" | "b", to: Vec) => {
    to.x += 1;
    return `${id}${to.x}`;
});
console.log(move("b", { x: 5, z: 5 }));
const all = (...args: [number, number]): number => {
    let t = 0;
    for (const each of args) t += each;
    return t + args.length;
};
console.log(all(3, 4));

export {};
