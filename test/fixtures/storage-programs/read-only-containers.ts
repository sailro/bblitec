{
interface Marks { fast?: Uint32Array | null; seen?: Set<number> | undefined }
function sum(values: Float32Array, active: Uint32Array | undefined, marks: Uint32Array | null, seen: Set<number> | null, names: Map<string, number> | undefined): number {
    let total = 0;
    const count = active ? active.length : values.length;
    for (let i = 0; i < count; i++) {
        const at = active ? active[i]! : i;
        if (!active || (marks ? marks[at] === 7 : seen!.has(at))) total += values[at]!;
    }
    return total + (names && names.has("a") ? names.get("a")! : 0) + (seen === null ? 0 : seen.size);
}
const values = new Float32Array([1, 2, 3, 4]), marks: Marks = { fast: new Uint32Array([7, 0, 7, 7]), seen: new Set([1]) };
function through(options: Marks): number {
    const fast = options.fast;
    let total = 0;
    for (let i = 0; i < 4; i++) total += fast ? fast[i]! : -1;
    return total;
}
const active = new Uint32Array([0, 1, 3]);
console.log(sum(values, undefined, null, null, undefined), sum(values, active, marks.fast!, null, new Map([["a", 10]])), sum(values, active, null, marks.seen!, undefined));
console.log(through(marks), through({ fast: null }), through({}));
/** Stores that change what a parameter was read from. */
const held: { list?: number[] | undefined; marks: Uint32Array | null } = { list: [1, 2, 3], marks: new Uint32Array([5]) };
function drop(list: number[] | undefined, marks: Uint32Array | null): string { held.list = undefined; held.marks = null; return `${list ? list.length : "none"} ${marks ? marks[0] : "none"} ${held.list === undefined}`; }
console.log(drop(held.list, held.marks), drop(held.list, held.marks));
}
export {};
