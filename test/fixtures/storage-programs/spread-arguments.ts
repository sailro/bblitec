// A spread of as many values as only the run time knows gives any parameter past it any of them.
type Row = readonly (string | undefined)[];

function each<T extends readonly unknown[]>(
    rows: readonly T[],
    run: (...row: T) => void,
): void {
    const given = run as (...row: readonly unknown[]) => void;
    for (const row of rows) given(...(row as readonly unknown[]));
}

each(
    [
        ["unnamed", [undefined, undefined]],
        ["one", ["brick", "brick"]],
    ] as [string, Row][],
    (name, keys) => {
        const seats = keys.map((_, index) => index);
        keys.forEach((key, index) => {
            console.log(name, key ?? "none", seats[index]! + index);
        });
    },
);

function last(first: number, ...rest: { at: () => number }[]): number {
    return first + rest.reduce((sum, each) => sum + each.at(), 0);
}
const places = [1, 2, 3].map((at) => ({ at: () => at }));
console.log(last(10, ...places, { at: () => 100 }));

const order: string[] = [];
const say = (word: string): string => {
    order.push(word);
    return word;
};
function* words(): Generator<string> {
    yield say("b");
    yield say("c");
}
function join(separator: string, ...parts: string[]): string {
    return parts.join(separator);
}
const loose: unknown[] = ["x", "y"];
console.log(
    join(say("-"), say("a"), ...words(), say("d")),
    join("+", ...new Set(["p", "q", "p"]), ...(loose as string[])),
    join("/", ...[]) === "",
    order.join(""),
);
