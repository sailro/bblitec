/** `throw` and `return` on async generators and through their delegates; a synchronous generator closed during its `finally`. */
const lines: string[] = [];
const log = (text: string): void => { lines.push(text); };
function ticks(name: string, count: number): void { let p = Promise.resolve(); for (let i = 1; i <= count; i++) p = p.then(() => log(name + " " + i)); }
function watch(name: string, step: Promise<IteratorResult<unknown, unknown>>): void {
    step.then((r) => log(name + " " + String(r.value) + "/" + String(r.done)), (e: unknown) => log(name + " threw " + (e as Error).message));
}
async function flush(title: string): Promise<void> { await new Promise<void>((resolve) => { setTimeout(() => resolve(), 0); }); console.log(title + ": " + lines.join(", ")); lines.length = 0; }
async function* catching(): AsyncGenerator<unknown> { for (let i = 0; i < 4; i++) { try { yield i; } catch (e) { log("caught " + (e as Error).message); yield "after"; } finally { log("finally " + i); } } }
async function* around(): AsyncGenerator<unknown> { yield* catching(); log("around end"); }
function steps(name: string): Iterable<unknown> {
    let count = 0;
    return { [Symbol.iterator](): Iterator<unknown> { return {
        next(): IteratorResult<unknown> { count++; log(name + " next " + count); if (count === 4) throw new Error("next broke"); return { value: Promise.resolve(count), done: false }; },
        return(value?: unknown): IteratorResult<unknown> { log(name + " return " + String(value)); return { value: "R:" + String(value), done: true }; },
    }; } };
}
async function* overSteps(name: string): AsyncGenerator<unknown> { try { yield* steps(name); } catch (e) { log("outer caught " + (e as Error).message); } }
async function* overArray(): AsyncGenerator<unknown> { try { yield* [1, 2]; } catch (e) { log("outer caught " + (e as Error).name); } yield "z"; }
async function* self(): AsyncGenerator<unknown> { log("self queues"); watch("inner", me.next()); yield "first"; yield "second"; }
let me: AsyncGenerator<unknown> = self();
function* syncFinal(): Generator<unknown> { try { yield 1; } finally { yield "fin"; } }
function* syncOverride(): Generator<unknown> { try { yield 1; } finally { return; } }
function shown(r: IteratorResult<unknown, unknown>): string { return String(r.value) + "/" + String(r.done); }
async function main(): Promise<void> {
    let it = catching(); watch("a", it.next()); watch("t", it.throw(new Error("one"))); watch("b", it.next()); watch("c", it.next()); ticks("t", 12); await flush("throw");
    it = catching(); watch("t", it.throw(new Error("early"))); watch("a", it.next()); watch("t2", it.throw(new Error("late"))); ticks("t", 5); await flush("throw unstarted");
    it = around(); watch("a", it.next()); watch("t", it.throw(new Error("one"))); watch("b", it.next()); watch("r", it.return("R")); watch("c", it.next()); ticks("t", 24); await flush("throw through");
    it = overSteps("s"); for (let i = 0; i < 5; i++) watch("n" + i, it.next()); ticks("t", 16); await flush("steps");
    it = overSteps("s"); watch("a", it.next()); watch("r", it.return("X")); watch("b", it.next()); ticks("t", 16); await flush("steps return");
    it = overArray(); watch("a", it.next()); watch("r", it.return("R")); watch("b", it.next()); ticks("t", 14); await flush("array return");
    watch("outer", me.next()); watch("next", me.next()); ticks("t", 8); await flush("self");
    ticks("t", 16); try { for await (const v of steps("f")) log("for " + String(v)); } catch (e) { log("loop threw " + (e as Error).message); } await flush("sync throws");
    ticks("t", 16); for await (const v of steps("f")) { log("for " + String(v)); break; } log("end"); await flush("sync break");
    const g = syncFinal(); console.log(shown(g.next()), shown(g.return("R")), shown(g.next()), shown(g.next()));
    const h = syncOverride(); console.log(shown(h.next()), shown(h.return("R")), shown(h.return("S")));
    const k = syncFinal(); console.log(shown(k.return("early")), shown(k.next()));
}
void main();
