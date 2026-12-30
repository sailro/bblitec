/** `yield*` in an async generator: its delegate's steps, its closing, and what a `return` passes on. */
const lines: string[] = [];
const log = (text: string): void => { lines.push(text); };
function ticks(name: string, count: number): void { let p = Promise.resolve(); for (let i = 1; i <= count; i++) p = p.then(() => log(name + " " + i)); }
function watch(name: string, step: Promise<IteratorResult<unknown, unknown>>): void {
    step.then((r) => log(name + " " + String(r.value) + "/" + String(r.done)), (e: unknown) => log(name + " threw " + (e as Error).message));
}
async function flush(title: string): Promise<void> { await new Promise<void>((resolve) => { setTimeout(() => resolve(), 0); }); console.log(title + ": " + lines.join(", ")); lines.length = 0; }
async function* inner(): AsyncGenerator<unknown> { try { yield 1; yield 2; } finally { log("inner closed"); } }
function* sync(): Generator<unknown> { try { yield "s1"; yield Promise.resolve("s2"); yield 3; } finally { log("sync closed"); } }
async function* outer(): AsyncGenerator<unknown> { try { yield* inner(); log("between"); yield* sync(); yield* ["x", Promise.resolve("y")]; yield* "ab"; } finally { log("outer closed"); } }
async function* bad(): AsyncGenerator<unknown> { try { yield* [Promise.reject(new Error("element"))]; } catch (e) { log("caught " + (e as Error).message); } yield "on"; }
async function* stubborn(): AsyncGenerator<unknown> { try { yield 1; } finally { yield "kept"; } }
async function* around(): AsyncGenerator<unknown> { yield* stubborn(); log("never"); }
async function main(): Promise<void> {
    let it = outer(); for (let i = 0; i < 10; i++) watch("n" + i, it.next()); ticks("t", 40); await flush("all");
    it = outer(); watch("a", it.next()); watch("r", it.return("R")); watch("b", it.next()); ticks("t", 20); await flush("return in inner");
    it = outer(); for (let i = 0; i < 3; i++) watch("n" + i, it.next()); watch("r", it.return(Promise.resolve("R"))); ticks("t", 24); await flush("return in sync");
    it = bad(); watch("a", it.next()); watch("b", it.next()); ticks("t", 12); await flush("bad");
    it = around(); watch("a", it.next()); watch("r", it.return("R")); watch("n", it.next()); watch("m", it.next()); ticks("t", 20); await flush("stubborn");
    ticks("t", 30); for await (const v of outer()) { log("for " + String(v)); if (v === "s2") break; } log("end"); await flush("for await");
}
void main();
