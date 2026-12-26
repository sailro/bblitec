/** Library operations whose callbacks change what they run over. */
{
const a = [1, 2];
console.log(JSON.stringify(a.flatMap((x) => { if (x === 1) a.push(3); return [x]; })), a.length);
}
{
const a = [1, 2];
console.log([...Uint8Array.from(a, (x) => { a[1] = 7; return x; })].join(","));
console.log([...Uint8Array.from({ length: 3 }, (_, i) => i * 2)].join(","));
const like: ArrayLike<number> = { length: 2, 0: 4, 1: 5 };
console.log([...Float32Array.from(like, (x) => x + 1)].join(","));
}
{
const lists: number[][] = [[1, 2], [3], []];
console.log(lists.flat().join(","));
const names = new Set<string>(["a", "bb"]);
console.log(Float32Array.from(lists[0]!, (x) => x * 2).join(","), Uint8Array.from([5, 6]).length);
console.log(Float32Array.from({ length: 3 }, (_, i) => i * 0.5).join(","));
console.log(Uint16Array.from(new Float32Array([1.5, 2.5]), (v) => v + 1).join(","));
console.log(Uint8Array.from(names, (n) => n.length).join(","));
const a = [1, 2];
console.log(Uint8Array.from(a, (x, i) => { a[1] = 7; a.push(1); return x + i; }).join(","));
}
{
function sum(seed: number): number {
    const o = { add: (s: number, x: number) => s + x };
    return [1, 2].reduce(o.add, seed);
}
console.log(sum(5));
}
