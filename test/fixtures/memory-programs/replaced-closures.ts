// Closures whose holder another function clears, empties or replaces while they run.
const log: string[] = [];
interface Item { name: string }
function data(tag: string): string[] {
    return [tag + "-a-string-too-long-for-the-small-buffer", tag + "-another-string-too-long-for-the-small-buffer"];
}
function item(tag: string): Item {
    return { name: tag + "-an-object-name-too-long-for-the-small-buffer" };
}
// Fills what a freed capture leaves.
function churn(): number {
    let sum = 0;
    for (let i = 0; i < 64; i++) sum += data("churn" + i).length + item("churn" + i).name.length;
    return sum;
}
function make(tag: string, close: () => void): () => string {
    const words = data(tag), kept = item(tag), label = tag + "-a-label-too-long-for-the-small-buffer";
    return () => {
        close();
        churn();
        return words.join("+") + "|" + kept.name + "|" + label;
    };
}
function makeCounted(tag: string, close: () => void): (count: number) => Item | undefined {
    const words = data(tag), kept = item(tag);
    return (count) => {
        close();
        churn();
        return count > 5 ? undefined : { name: words[count]! + kept.name };
    };
}

// A variable another function clears, called with and without `?.`.
let onDone: (() => string) | null = null;
const clearDone = (): void => { onDone = null; };
onDone = make("optional", clearDone);
log.push(onDone?.() ?? "none", String(onDone));
onDone = make("direct", clearDone);
log.push(onDone(), String(onDone));
let counted: ((count: number) => Item | undefined) | undefined = makeCounted("chain", () => { counted = undefined; });
log.push(counted?.(1)?.name ?? "none", String(counted));

// A field, of an object and of a class instance, also private.
const holder: { cb: (() => string) | undefined } = { cb: undefined };
holder.cb = make("field", () => { holder.cb = undefined; });
log.push(holder.cb?.() ?? "none", String(holder.cb));
class Emitter {
    cb: (() => string) | undefined;
    #hidden: (() => string) | undefined;
    fire(): string {
        this.cb = make("this", () => { this.cb = undefined; });
        this.#hidden = make("private", () => this.clear());
        return (this.cb?.() ?? "none") + (this.#hidden?.() ?? "none");
    }
    clear(): void { this.cb = undefined; this.#hidden = undefined; }
    empty(): boolean { return this.cb === undefined && this.#hidden === undefined; }
}
const emitter = new Emitter();
log.push(emitter.fire(), String(emitter.empty()));

// An object whose method's closure is dropped with it.
interface Api { run(): string }
function makeApi(tag: string, close: () => void): Api { return { run: make(tag, close) }; }
let api: Api | null = makeApi("api", () => { api = null; });
log.push(api.run(), String(api));
api = makeApi("api-optional", () => { api = null; });
log.push(api?.run() ?? "none", String(api));

// An element of an array, a map and a set emptied by the call.
const list: (() => string)[] = [];
list.push(make("element", () => { list.length = 0; }));
log.push(list[0]!(), String(list.length));
list.push(make("shifted", () => { list.shift(); }));
log.push(list[0]?.() ?? "none", String(list.length));
list.push(make("popped", () => { list.length = 0; }));
log.push(list.pop()!(), String(list.length));
for (let i = 0; i < 3; i++) list.push(make("each" + i, () => { list.splice(0, 1); }));
for (const cb of list) log.push(cb());
log.push(String(list.length));
list.length = 0;
list.push(make("callback", () => { list.length = 0; }));
list.forEach((cb) => { log.push(cb()); });
const handlers = new Map<number, () => string>();
handlers.set(1, make("map", () => { handlers.delete(1); }));
log.push(handlers.get(1)!(), String(handlers.size));
handlers.set(2, make("map-optional", () => { handlers.clear(); }));
log.push(handlers.get(2)?.() ?? "none", String(handlers.size));
handlers.set(3, make("map-each", () => { handlers.clear(); }));
for (const [, cb] of handlers) log.push(cb());
handlers.set(4, make("map-foreach", () => { handlers.delete(4); }));
handlers.forEach((cb) => { log.push(cb()); });
const once = new Set<() => string>();
once.add(make("set", () => { once.clear(); }));
for (const cb of once) log.push(cb());
log.push(String(once.size));

// Through a parameter, a local variable a closure clears, and a nested closure.
function invoke(cb: () => string): string { return cb() + cb(); }
onDone = make("argument", clearDone);
log.push(invoke(onDone), String(onDone));
function local(): string {
    let cb: (() => string) | undefined;
    cb = make("local", () => { cb = undefined; });
    return (cb?.() ?? "none") + String(cb);
}
log.push(local());
function makeOuter(tag: string, close: () => void): () => string {
    const inner = make(tag + "-inner", close), own = item(tag);
    return () => inner() + own.name;
}
onDone = makeOuter("nested", clearDone);
log.push(onDone?.() ?? "none", String(onDone));

// After an `await` and a `yield` in the body.
let later: (() => Promise<string>) | undefined;
function makeLater(tag: string): () => Promise<string> {
    const words = data(tag), kept = item(tag);
    return async () => {
        const first = words[0]!;
        await null;
        churn();
        return first + words[1]! + kept.name;
    };
}
let walk: (() => Generator<string>) | undefined;
function makeWalk(tag: string): () => Generator<string> {
    const words = data(tag), kept = item(tag);
    return function* () {
        for (const word of words) { yield word; churn(); }
        yield kept.name;
    };
}
walk = makeWalk("generator");
const steps = walk();
log.push(steps.next().value as string);
walk = undefined;
churn();
for (const word of steps) log.push(word);
async function main(): Promise<void> {
    later = makeLater("await");
    const pending = later?.();
    later = undefined;
    churn();
    log.push((await pending) ?? "none");
    setTimeout(() => { log.push(local()); console.log(log.join("\n")); }, 0);
}
void main();
