/**
 * Whole programs whose operands write, throw, await, count their reads or
 * give a temporary: what the generated C++ evaluates in another order, twice
 * or past its lifetime prints something else than Node.
 */
export const operandOrderTraps: ReadonlyMap<string, string> = new Map([
    // Arguments, operands and compound writes that read what another one writes.
    [
        "order",
        `const log: string[] = [];
const say = (name: string, value: number): number => { log.push(name); return value; };
let counter = 0;
const bump = (): number => ++counter;
interface Box { a: number; b: number; label?: string; inner?: { v: number } }
class Cell { #v = 1; get v(): number { log.push("get v"); return this.#v++; } set v(x: number) { log.push(\`set v \${x}\`); this.#v = x; } }
function sum3(a: number, b: number, c: number): string { return \`\${a}|\${b}|\${c}\`; }
function run(): void {
    const cell = new Cell();
    console.log(sum3(cell.v, cell.v, cell.v));
    console.log(sum3(counter, bump(), counter));
    console.log(sum3(say("x", 1), say("y", 2), say("z", 3)), log.join());
    const box: Box = { b: say("b", 2), a: say("a", 1) };
    console.log(box.a, box.b, Object.keys(box).join(), log.slice(-2).join());
    let local = 5;
    console.log(sum3(local, (local = 7), local++), local);
    cell.v += say("rhs", 10);
    console.log(cell.v, log.slice(-5).join());
    const arr = [1, 2, 3];
    let i = 0;
    arr[i++] = arr[i++]! + i;
    console.log(arr.join(), i);
    arr[i] ??= say("never", 9);
    console.log(arr.join(), log.at(-1));
    const text = \`\${bump()}-\${counter}-\${bump()}\`;
    console.log(text);
    const moved = [bump(), ...arr, counter, ...[bump()]];
    console.log(moved.join());
}
run();`,
    ],
    // An operand that throws, or an absent value, before or after one that writes.
    [
        "throws",
        `const log: string[] = [];
interface Node1 { next?: Node1; value: number; f?: (n: number) => number }
const boom = (name: string): number => { throw new Error(name); };
const say = (name: string): number => { log.push(name); return log.length; };
const attempt = (what: string, f: () => unknown): void => {
    try { console.log(what, String(f())); } catch (error) { console.log(what, (error as Error).name, (error as Error).name !== "Error" ? "" : (error as Error).message.slice(0, 12), log.splice(0).join()); }
};
function add(a: number, b: number): number { return a + b; }
const holder: { node: Node1 | undefined; other: Node1 | null } = { node: undefined, other: null };
attempt("first", () => add(boom("one"), boom("two")));
attempt("write then throw", () => add(say("w"), boom("three")));
attempt("throw then write", () => add(boom("four"), say("w")));
attempt("absent then write", () => add(holder.node!.value, say("late")));
attempt("write then absent", () => add(say("early"), holder.other!.value));
attempt("both", () => add(holder.node!.value, boom("five")));
attempt("literal", () => ({ value: boom("six"), next: { value: say("no") } }));
attempt("chain", () => holder.node?.next!.value);
attempt("chain call", () => holder.node?.f?.(say("no")));
attempt("coalesce", () => holder.node ?? boom("seven"));
attempt("and", () => holder.other && boom("no"));
attempt("tdz", () => { const read = () => later; const v = add(say("tdz"), read()); const later = 1; return v + later; });
attempt("tdz order", () => { const go = () => add(later, say("no")); const v = go(); const later = 1; return v + later; });
attempt("compound", () => { const n: Node1 = { value: 1 }; n.value += boom("eight"); return n.value; });
attempt("compound absent", () => { holder.node!.value += say("no"); return 0; });
attempt("statement", () => { say("s1"), boom("nine"), say("s2"); });
attempt("return", () => { return add(say("r"), boom("ten")); });
attempt("template", () => \`\${say("t")}\${boom("eleven")}\${say("u")}\`);`,
    ],
    // Optional chains, fallbacks and short circuits, on getters and calls that count.
    [
        "chains",
        `const log: string[] = [];
interface Leaf { value: number; name?: string; run?: (n: number) => string; list?: number[] }
class Tree { leaf: Leaf | undefined; other: Leaf | null = null; calls = 0; get got(): Leaf | undefined { this.calls++; return this.leaf; } take(): Leaf | null { this.calls++; return this.other; } }
const tree = new Tree();
const note = (n: number): number => { log.push(\`n\${n}\`); return n; };
function show(when: string): void {
    console.log(when, tree.leaf?.value, tree.other?.value, tree.got?.name, tree.take()?.name ?? "none", tree.calls);
    tree.leaf?.run?.(note(1));
    tree.other?.list?.push(note(2));
    const length: number | undefined = tree.leaf?.list?.length;
    const text = tree.leaf?.name ?? tree.other?.name ?? "neither";
    const either = tree.leaf || tree.other;
    const both = tree.leaf && tree.other;
    console.log(length, text, either?.value, both === undefined, both === null, both?.value, log.join());
    const chosen: string = tree.leaf ? (tree.leaf.name ?? "unnamed") : tree.other ? "other" : "no";
    const maybe: string | undefined = tree.got ? tree.got.name : undefined;
    console.log(chosen, maybe, tree.calls);
}
show("empty");
tree.leaf = { value: 0, name: "", run: (n) => { log.push(\`run\${n}\`); tree.leaf = undefined; return "x"; } };
show("leaf");
tree.leaf = { value: 3, list: [1, 2] };
tree.other = { value: 4, name: "o", list: [] };
show("both");
function pick(n: number): string | undefined { return n > 1 ? \`p\${n}\` : n > 0 ? "" : undefined; }
function first(n: number): string { return pick(n) || pick(n + 1) || "last"; }
function second(n: number): string { return pick(n) ?? "absent"; }
console.log(first(0), first(1), first(-1), second(0), second(1), second(2), JSON.stringify(second(1)));
let slot: string | null = null;
function fill(): string { slot ??= pick(5) ?? "z"; return slot; }
console.log(fill(), fill(), slot);
let total: number | undefined;
total ??= note(7); total ||= note(8); total &&= note(9); console.log(total, log.length);`,
    ],
    // References into temporaries, callbacks replaced while they run.
    [
        "lifetime",
        `// References to temporaries, callbacks replacing what they are called through, values moved.
interface Item { name: string; tags: string[]; done?: () => void }
class Bag { items: Item[] = []; handler: ((s: string) => string) | undefined; make(n: string): Item { return { tags: [n, n + n], name: n }; } }
const bag = new Bag();
function tagsOf(n: string): string[] { return bag.make(n).tags; }
function build(): void {
    let captured = "c";
    let count = 0;
    bag.handler = (s) => { bag.handler = undefined; count++; captured += s; return \`\${captured}/\${count}\`; };
    console.log(bag.handler?.("1"), bag.handler?.("2"), captured, count);
    bag.handler = (s) => { const again = captured; bag.handler = (t) => \`\${again}:\${t}\`; captured = "new"; return again + s; };
    console.log(bag.handler("x"), bag.handler("y"));
    const name = tagsOf("ab")[1] ?? "none";
    const label = bag.items.at(0)?.tags.at(0);
    const item = bag.items.find((each) => each.name === "zz") ?? bag.make("made");
    console.log(name, label, item.name, item.tags.join());
    bag.items.push(item, { name: "z", tags: [...item.tags, ...tagsOf("q")] });
    const last = bag.items.at(-1);
    const joined = (last?.tags ?? []).join("+");
    bag.items = [];
    console.log(last?.name, joined, item.tags.length);
    const copy = { ...item, name: "copy" };
    copy.tags = [...copy.tags, "more"];
    console.log(item.tags.length, copy.tags.length, copy.name, item.name);
    const table = new Map<string, string[]>([["k", ["v"]]]);
    const got = table.get("k") ?? [];
    table.clear();
    got.push("w");
    console.log(got.join(), table.get("k")?.length);
    let s = "abcdefghijklmnopqrstuvwxyz0123456789";
    const kept = s || "no";
    s = s.length > 3 ? s.slice(1) : "short";
    const swapped = [s, (s = "changed"), s];
    console.log(kept, swapped.join());
}
build();`,
    ],
    // A method that replaces the object it is called on, whose captures it goes on reading.
    [
        "replaced",
        `interface Item { x: number; name: string }
let log = "";
function makeLookup(count: number, names: string[]) {
    const items: Item[] = [];
    for (let i = 0; i < count; i++) items.push({ x: i, name: names[i] ?? "none" });
    const entryAt = (index: number): Item | undefined => {
        lookup = makeLookup(1, ["other"]);
        holder.now = lookup;
        const junk = [1, 2, 3].map((n) => "junk" + n + index);
        log += junk.length;
        return items[index];
    };
    const nameAt = (index: number): string => (entryAt(index)?.name ?? "absent") + items.length + names.join();
    return { nameAt, size: () => items.length };
}
let lookup = makeLookup(3, ["first name longer than fifteen", "b", "c"]);
const holder: { now: { nameAt: (index: number) => string; size: () => number } } = { now: lookup };
console.log(lookup.nameAt(0), lookup.size());
console.log(lookup.nameAt(0), lookup.size());
holder.now = lookup = makeLookup(2, ["p", "q"]);
console.log(holder.now.nameAt(1), holder.now.nameAt(1), log);`,
    ],
    // Values read where they are stored: a key tested, an optional of an optional, a closure held in a field, a member of an absent object.
    [
        "stored",
        `interface Mark { at?: number; label?: string }
interface Tool { name: string; mark: Mark; close: (n: number) => string; note?: number[] }
interface Panel { size?: number[] | null }
interface Cell { value: number; twin?: Cell | null; unset?: number }
const log: string[] = [];
const attempt = (what: string, f: () => unknown): void => {
    try { console.log(what, String(f())); } catch (error) { console.log(what, (error as Error).name, (error as Error).message.slice(0, 24), log.splice(0).join()); }
};
function makeTool(name: string, marks: string[]): Tool {
    let closed = 0;
    let last = "none";
    return {
        name,
        mark: name === "a" ? { at: 1 } : {},
        close: (n) => {
            closed += n;
            const before = last;
            tools.now = makeTool(name + "+", ["new"]);
            const junk = [1, 2, 3].map((each) => "junk" + each + name);
            last = marks.join("/") + junk.length;
            return \`\${name} \${closed} \${before} \${last} \${marks.length}\`;
        },
    };
}
function has(mark: Mark): string { return \`\${"at" in mark}\${"label" in mark}\`; }
const tools: { now: Tool } = { now: makeTool("a", ["a marker longer than fifteen"]) };
const first = tools.now;
console.log(has(tools.now.mark), "at" in tools.now.mark, "label" in first.mark);
console.log(tools.now.close(1), tools.now.name, first.close(2));
console.log(tools.now.close(3), has(tools.now.mark));
first.mark.label = undefined;
console.log(has(first.mark), "at" in makeTool("z", []).mark);
function sized(panel: Panel, size: number[] | undefined): string {
    const taken: number[] | null | undefined = panel.size;
    panel.size = size;
    const given: number[] | null | undefined = size;
    const kept: Panel = { size: given };
    kept.size?.push(9);
    return \`\${taken === null ? "null" : taken?.join() ?? "none"} \${given?.length ?? "no"} \${panel.size?.join() ?? "none"}\`;
}
const panel: Panel = { size: null };
console.log(sized(panel, [1, 2]), sized(panel, undefined), sized(panel, [3]), panel.size?.length);
function unset(cell: Cell | undefined): number | undefined { return cell!.unset; }
function parts(cell: { a: number; b: string } | undefined): string { return Object.entries(cell!).map(([key, value]) => key + value).join(); }
attempt("unset", () => unset({ value: 1 }));
attempt("unset of none", () => unset(undefined));
attempt("entries", () => parts({ a: 1, b: "x" }));
attempt("entries of none", () => parts(undefined));
attempt("in none", () => "at" in (undefined as unknown as Mark));`,
    ],
    // Accessors after a spread, whose keys V8 makes last.
    [
        "accessors",
        `const s: { a: number; q?: boolean } = { a: 1 };
const keys = (o: object): void => console.log(Object.keys(o).join());
keys({ ...s, get twice() { return this.a * 2; }, last: 2 });
keys({ get twice() { return 2; }, last: 2 });
keys({ ...s, get x() { return 1; }, b: 0, set x(v) {}, c: 1, get y() { return 1; } });
keys({ ...s, get x() { return 1; }, b: 0, ...{ q: 1 }, get y() { return 1; }, c: 1 });
keys({ ...s, get x() { return 1; }, b: 0, ["k"]: 1, get y() { return 1; }, c: 1 });
keys({ z: 0, ...s, get x() { return 1; }, b: 0 });
keys({ ...s, get x() { return 1; }, m() {}, b: 0 });
const given = { ...s, get twice() { return this.a * 2; }, last: 2 };
given.a = 4;
console.log(given.twice, JSON.stringify(given), JSON.stringify({ ...given, get own() { return 1; }, end: 1 }));`,
    ],
    // Operands around an await.
    [
        "awaits",
        `const log: string[] = [];
const later = async <T>(value: T, name: string): Promise<T> => { log.push(\`start \${name}\`); await Promise.resolve(); log.push(\`end \${name}\`); return value; };
let state = 1;
function join(a: number, b: number, c: number): string { return \`\${a},\${b},\${c}\`; }
async function run(flag: boolean): Promise<string> {
    const text = join(await later(state, "a"), state, 3);
    state = 5;
    const chosen = flag ? await later("yes", "f") : "no";
    const value: string | undefined = flag ? undefined : "set";
    const other = (await later(value, "v")) ?? "fallback";
    try { await later(1, "t"); if (flag) throw new Error("x"); return \`\${text} \${chosen} \${other}\`; }
    catch (error) { return \`\${(error as Error).message} \${text} \${chosen} \${other}\`; }
    finally { log.push("finally"); }
}
async function result(): Promise<string | undefined> { const o: { s?: string } = {}; return o.s ?? (state > 3 ? "big" : undefined); }
void (async () => {
    console.log(await run(true)); console.log(await run(false)); console.log(await result());
    const pending = later(2, "p"); state = 9; const got = join(state, await pending, state);
    console.log(got, log.length, log.join());
})();`,
    ],
    // Null, undefined and falsy values, and what is read of them.
    [
        "values",
        `type Shape = { kind: "a"; n: number } | { kind: "b"; s: string };
type Mixed = string | number | null | undefined;
const mixed = (n: number): Mixed => (n === 0 ? null : n === 1 ? undefined : n === 2 ? "two" : n);
function describe(m: Mixed): string { const kept = m ?? "nullish"; return \`\${typeof m} \${m === null} \${m === undefined} \${m == null} \${kept} \${m ? "t" : "f"}\`; }
for (let i = 0; i < 4; i++) console.log(describe(mixed(i)));
interface Opt { a?: number | null; b?: string | null; c?: boolean; d?: Shape | null }
function read(o: Opt): string {
    const a = o.a ?? -1; const b = o.b || "empty"; const c = o.c && "yes"; const d = o.d ?? { kind: "a" as const, n: 1 };
    const both = o.a === null ? "null" : o.a === undefined ? "undef" : "num";
    return [a, b, String(c), d.kind, both, typeof o.a, typeof o.b, o.b === o.b, o.a == null].join();
}
console.log(read({})); console.log(read({ a: null, b: null, c: false, d: null })); console.log(read({ a: 0, b: "", c: true, d: { kind: "b", s: "x" } })); console.log(read({ a: NaN, b: "s" }));
const keyed: Record<string, number> = { x: 1 };
function at(k: string): number { return keyed[k] ?? 0; }
keyed.y = at("x") + at("z"); delete keyed.x; console.log(JSON.stringify(keyed), "x" in keyed, keyed.x ?? "gone");
const parsed = JSON.parse('{"a":null,"b":2,"c":"s"}') as { a: null | number; b: number; c?: string; d?: string };
console.log(parsed.a ?? "none", parsed.b === 2, parsed.c === "s", parsed.d === undefined, parsed.d ?? "d");
let n = 3; const list = [n > 2 ? "big" : "small", n-- > 2 ? \`\${n}\` : "x", n ? "t" : "f"]; console.log(list.join(), n);
const nested = n > 5 ? "a" : n > 1 ? (n === 2 ? "two" : "more") : "c"; console.log(nested);
const big: bigint = n ? 5n : 6n; console.log(big, (n ? undefined : 1) ?? "u");`,
    ],
    // Array, object and dictionary literals whose parts write or throw.
    [
        "literals",
        `const log: string[] = [];
const note = (name: string): number => { log.push(name); return log.length; };
const boom = (name: string): number => { throw new Error(name); };
const attempt = (what: string, f: () => unknown): void => {
    try { console.log(what, JSON.stringify(f()), log.splice(0).join()); } catch (error) { console.log(what, (error as Error).name, log.splice(0).join()); }
};
class Live { #n = 0; get n(): number { log.push("get n"); return ++this.#n; } }
const live = new Live();
const source: { a: number; b?: string } = { a: 1 };
const list = [1, 2];
const grow = (): number => { list.push(9); return list.length; };
attempt("spread then grow", () => [...list, grow(), ...list, grow()]);
attempt("spread throws last", () => [note("a"), ...list, boom("x"), note("never")]);
attempt("spread converted", () => { const wide: (number | string)[] = [...list, "s", ...["t"], note("w")]; return wide; });
attempt("spread set", () => { const set = new Set([3, 1, 3]); const all = [...set, 7, ...set]; set.clear(); return all; });
attempt("spread keys", () => { const map = new Map([["k", 1], ["l", 2]]); return [...map.keys(), "end", ...map.keys()]; });
attempt("object spread", () => { const made = { ...source, a: live.n, b: "x" + live.n }; source.a = 5; return [made, { ...source, ...made }, source]; });
attempt("object throws", () => ({ ...source, a: note("in"), b: boom("y"), c: note("no") }));
attempt("accessor", () => { const o = { ...source, get twice() { return this.a * 2; }, last: note("last") }; o.a = 4; return [o.twice, Object.keys(o)]; });
const table = (): Record<string, number> => ({ one: note("one"), two: note("two"), three: list.length });
attempt("dictionary", () => { const t = table(); t["four"] = grow(); return t; });
attempt("dictionary throws", () => { const t: Record<string, number> = { one: note("one"), two: boom("z"), three: note("no") }; return t; });
let seen = 1;
attempt("callback", () => list.map((each) => each + seen).concat([seen = 3]).map((each) => each * seen));
attempt("callback receiver", () => { const got = (seen = 10, list).map((each) => each + seen); return got; });
attempt("digits", () => { let n = 1.005; const text = n.toFixed(1) + (n = 2).toFixed(2) + n.toPrecision(3) + n.toString(2); return text; });
attempt("digits throw", () => { const wrong = 101; return note("w").toFixed(1) + (1).toFixed(wrong) + note("no"); });
attempt("fallbacks", () => { const zero = Number("0"); const nan = Number("x"); return [Math.max(zero, 0) || 7, nan * 1 || 8, (nan, -0) || 9, Math.abs(-3) || 1]; });
const maybe = (n: number): string | undefined => (n > 0 ? "s".repeat(n) : undefined);
attempt("texts", () => [maybe(0) ?? "short", maybe(20) ?? "short", maybe(0) ?? "a text longer than a string holds in itself", maybe(0) ?? "é".repeat(1)]);
attempt("values", () => { const point = { x: 1, y: 2 }; const all = Object.values(point); point.x = 8; return [all, Object.values(point)]; });
attempt("frozen", () => { const f = Object.freeze({ ...source, z: note("z") }); return [Object.isFrozen(f), f.z]; });
const parsed = JSON.parse('{"n":1,"s":"a","t":true,"z":null}') as { n: number; s: string; t: boolean; z: null | number };
attempt("json", () => [parsed.n === 1, parsed.n === 2, parsed.s === "a", parsed.t === true, parsed.z === 0, parsed.n !== 1, parsed.s === "b"]);
class Point { constructor(readonly x: number, readonly y = note("default")) { log.push(\`made \${x}\`); } }
attempt("construct", () => [new Point(note("p")), new Point(note("q"), note("r")), new Point(new Point(1, 2).y)]);
attempt("construct throws", () => new Point(note("p"), boom("c")));`,
    ],
]);
