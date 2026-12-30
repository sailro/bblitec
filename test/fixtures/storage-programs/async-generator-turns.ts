/** The turns an async generator settles its requests in: awaited yields, queued `next` and `return`, `for await`. */
const lines: string[] = [];
const log = (text: string): void => { lines.push(text); };
function ticks(name: string, count: number): Promise<void> {
    let p = Promise.resolve();
    for (let i = 1; i <= count; i++) p = p.then(() => log(name + " " + i));
    return p;
}
function shown(step: IteratorResult<unknown, unknown>): string { return String(step.value) + "/" + String(step.done); }
function watch(name: string, step: Promise<IteratorResult<unknown, unknown>>): void {
    step.then((r) => log(name + " " + shown(r)), (e: unknown) => log(name + " threw " + (e instanceof Error ? e.message : String(e))));
}
async function flush(title: string): Promise<void> {
    await new Promise<void>((resolve) => { setTimeout(() => resolve(), 0); });
    console.log(title + ": " + lines.join(", "));
    lines.length = 0;
}
async function* plain(): AsyncGenerator<unknown> { log("body"); yield 1; log("after 1"); yield 2; log("after 2"); }
async function* promised(): AsyncGenerator<unknown> {
    yield Promise.resolve("p");
    try { yield Promise.reject(new Error("rejected yield")); } catch (e) { log("caught " + (e as Error).message); }
    yield new Promise<string>((resolve) => { setTimeout(() => resolve("late"), 0); });
    yield undefined; yield null; yield NaN;
}
async function* finals(): AsyncGenerator<unknown> { try { yield 1; yield 2; } finally { log("cleanup"); yield "in finally"; await null; log("cleaned"); } }
async function* overrides(): AsyncGenerator<unknown> { try { yield 1; } finally { return; } }
async function* catches(): AsyncGenerator<unknown> { while (true) { try { yield 1; } catch (e) { log("in gen " + (e as Error).message); yield "handled"; } } }
async function* fails(): AsyncGenerator<unknown> { yield 1; throw new Error("broke"); }
async function main(): Promise<void> {
    let it = plain(); log("called"); watch("a", it.next()); log("sync"); void ticks("t", 6); await flush("one next");
    it = plain(); watch("a", it.next()); watch("b", it.next()); watch("c", it.next()); watch("d", it.next()); void ticks("t", 8); await flush("queued");
    it = plain(); watch("a", it.next()); watch("r", it.return("R")); watch("c", it.next()); void ticks("t", 8); await flush("queued return");
    it = plain(); watch("r", it.return(Promise.resolve("R"))); watch("b", it.next()); void ticks("t", 6); await flush("return unstarted");
    it = plain(); watch("r", it.return(Promise.reject(new Error("bad return")))); watch("b", it.next()); void ticks("t", 6); await flush("return rejected unstarted");
    it = plain(); await it.next(); await it.next(); await it.next(); lines.length = 0;
    watch("n", it.next()); watch("r", it.return("X")); watch("n2", it.next()); void ticks("t", 6); await flush("completed");
    it = promised(); for (let i = 0; i < 6; i++) watch("p" + i, it.next()); void ticks("t", 12); await flush("promised"); await flush("promised late");
    it = finals(); await it.next(); lines.length = 0; watch("r", it.return("R")); watch("n", it.next()); watch("m", it.next()); void ticks("t", 10); await flush("finally");
    it = overrides(); await it.next(); watch("r", it.return("R")); void ticks("t", 6); await flush("overrides");
    it = catches(); await it.next(); watch("r", it.return(Promise.reject(new Error("thrown in")))); watch("n", it.next()); void ticks("t", 6); await flush("catches");
    it = fails(); watch("a", it.next()); watch("b", it.next()); watch("c", it.next()); void ticks("t", 6); await flush("fails");
    void ticks("t", 14); for await (const v of plain()) log("for " + String(v)); log("loop end"); await flush("for await");
    void ticks("t", 14); for await (const v of finals()) { log("for " + String(v)); break; } log("loop end"); await flush("for await break");
    void ticks("t", 14); for await (const v of [1, Promise.resolve(2)]) log("for " + String(v)); log("loop end"); await flush("for await sync");
    const held = plain(); const step = held.next(); console.log((await step) === (await step), step === held.next());
}
void main();
