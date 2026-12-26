// Numbers read and stored in an array or a typed array, whichever a function is given.
type Numbers = number[] | Float64Array | Float32Array;
function put(out: Numbers, offset: number, x: number, y: number): void {
    out[offset] = x;
    out[offset + 1] = y;
    out[offset]! += 0.5;
}
function sum(values: Numbers): number {
    let total = 0;
    for (let i = 0; i < values.length; i++) total += values[i]!;
    return total;
}
const list: number[] = [1];
const wide = new Float64Array(3);
const narrow = new Float32Array(3);
for (const out of [list, wide, narrow] as Numbers[]) {
    put(out, 0, 0.1, 0.2);
    put(out, 1, 0.3, 0.7);
    console.log(out.length, out[0], out[1], out[7], sum(out));
}
put(list, 4, 1, 2);
put(wide, 2, 5, 6);
console.log(list.length, list[4], list[5], wide.join(), narrow[2]);
console.log(sum(list.slice(0, 2)), sum(wide), sum(narrow));
function first(values: Numbers): string {
    const value = values[0];
    return value === undefined ? "none" : value.toFixed(2);
}
console.log(first([]), first([2]), first(narrow), first(new Float64Array(0)));
