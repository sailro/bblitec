/** The iterator of a program's own object: its steps, and its `return()` where the iteration leaves it before its end. */
let closed = 0;
const upTo = (limit: number, failing = -1): Iterable<number> => ({
    [Symbol.iterator]() {
        let i = 0;
        return {
            next() {
                if (i === failing) throw new Error("next");
                return i < limit ? { value: i++, done: false } : { value: 0, done: true };
            },
            return() {
                closed++;
                return { value: 0, done: true };
            },
        };
    },
});
/** The same held dynamically: a key only the run time names. */
const dynamic = (limit: number, failing = -1): Iterable<number> => {
    const made = upTo(limit, failing);
    if (Math.random() > 2) Object.defineProperty(made, String(made), { value: 1 });
    return made;
};
const said = (run: () => void): string => {
    try {
        run();
        return "ran";
    } catch (error) {
        return error instanceof TypeError ? "TypeError" : (error as Error).message;
    }
};
for (const make of [upTo, dynamic]) {
    for (const v of make(9)) if (v > 2) break;
    console.log("break", closed);
    const first = (): number => { for (const v of make(9)) return v; return -1; };
    console.log("return", first(), closed);
    console.log(said(() => { for (const v of make(9)) throw new Error(`body ${v}`); }), closed);
    const [a] = make(9);
    const [x, y, z] = make(2);
    const [...all] = make(2);
    console.log("destructured", a, x, y, z, all.length, closed);
    for (const v of make(2)) console.log(v);
    console.log("ended", closed);
    console.log(said(() => { for (const v of make(9, 1)) console.log(v); }), closed);
    outer: for (const p of make(3)) for (const q of make(3)) { if (q === 1) continue outer; if (p === 1) break outer; }
    console.log("nested", closed);
    console.log(new Set(make(3)).size, [...make(4)].join(), Array.from(make(2), (v) => v * 2).join(), Math.max(...make(3)), closed);
    console.log(said(() => { Array.from(make(3), () => { throw new Error("project"); }); }), closed);
    function* delegating() { yield* make(5); }
    for (const v of delegating()) if (v === 1) break;
    console.log("delegated", closed);
}
const throwing: Iterable<number> = { [Symbol.iterator]() { return { next() { return { value: 1, done: false }; }, return(): never { throw new Error("return"); } }; } };
console.log(said(() => { for (const _v of throwing) break; }), said(() => { for (const _v of throwing) throw new Error("wins"); }));
const primitive: Iterable<number> = { [Symbol.iterator]() { return { next() { return { value: 1, done: false }; }, return() { return 1 as unknown as IteratorResult<number>; } }; } };
console.log(said(() => { for (const _v of primitive) break; }));
const without: Iterable<number> = { [Symbol.iterator]() { return { next() { return { value: 1, done: false }; } }; } };
console.log(said(() => { for (const _v of without) break; }));
const stepless: Iterable<number> = { [Symbol.iterator]() { return { next() { return 1 as unknown as IteratorResult<number>; }, return() { closed = -1; return { value: 0, done: true }; } }; } };
console.log(said(() => { for (const _v of stepless) break; }), closed);
interface Row { n: number }
const rows: Row[] = [{ n: 1 }, { n: 2 }];
const given: Iterable<Row> = { [Symbol.iterator]() { let i = 0; return { next() { return i < rows.length ? { value: rows[i++]!, done: false } : { value: rows[0]!, done: true }; } }; } };
for (const row of given) row.n *= 10;
console.log(rows.map((row) => row.n).join());
const itself = { i: 0, next() { return { value: this.i++, done: this.i > 3 }; }, [Symbol.iterator]() { return this; } };
for (const v of itself) console.log(v);
export {};
