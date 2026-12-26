// The length of an array of the program's own is written through a place that says nothing of it.
interface Harness {
    readonly runs: number[][];
    readonly merge: ((keep: number) => void) | undefined;
}

const stub =
    (runs: number[][]) =>
    (index: number): void => {
        const keep = runs[index]!;
        const merged = [...keep, ...runs[index + 1]!];
        keep.length = 0;
        for (const value of merged) keep.push(value);
        runs.splice(index + 1, 1);
    };

const runs = [[1, 2], [3], [4, 5]];
const harness: Harness = { runs, merge: stub(runs) };
harness.merge?.(0);
const loose: unknown = harness.runs;
if (Array.isArray(loose)) {
    const first: unknown = loose[0];
    if (Array.isArray(first)) first.length = 2;
}
console.log(JSON.stringify(runs));
